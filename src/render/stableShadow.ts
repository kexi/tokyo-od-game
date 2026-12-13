import { type DirectionalLight, type LightShadow, type Material, VSMShadowMap } from "three";
import { type NodeMaterial, type Renderer, ShadowNode } from "three/webgpu";
import { nodeObject } from "three/tsl";

type ShadowDraw = ReturnType<ShadowNode["getShadowRenderObjectFunction"]>;
type ShadowEntry = {
  material: NodeMaterial;
  version: number;
};

/**
 * A directional light's shadow node that draws each caster with a shadow material of its own source
 * material (a copy of three's shadow material), instead of three's one shared override whose
 * alphaTest and side every draw rewrites (so its version, and getMaterialCacheKey, changed on every
 * draw). How the copies live and go:
 * - by source in a WeakMap, so the cache itself never keeps a source alive; once a source is
 *   collected, a FinalizationRegistry lets go of its copy, and `copies` (the copies alive, which
 *   disposeShadowMaterial must reach) drops it. A copy lives as long as its source does: on today's
 *   main a retired car's cloned lamp materials stay alive (retireObject does not dispose them), so
 *   the number of copies does not level off until that owner side is fixed;
 * - when the source is disposed, its copy is disposed after the event (a microtask);
 * - disposeShadowMaterial (the shadow's reset) disposes every copy and starts a new generation, so
 *   a later dispose event of an old source does nothing.
 * Why not a Map (as first written): it held every source material ever drawn, and its copy, for
 * the session (the review of #147). Why not have each owner dispose its materials (vehicles, people,
 * police, phones): the cache should not decide the lifetime of materials it does not own, and one
 * owner missed would leak again.
 */
export class StableShadowNode extends ShadowNode {
  private materials = new WeakMap<Material, ShadowEntry>();
  private readonly copies = new Set<NodeMaterial>();
  private generation = 0;
  private readonly collected = new FinalizationRegistry<NodeMaterial>((copy) => this.release(copy));
  private readonly draws = new WeakMap<ShadowDraw, ShadowDraw>();

  constructor(private readonly sourceLight: DirectionalLight) {
    super(sourceLight, sourceLight.shadow);
  }

  override getShadowRenderObjectFunction(
    renderer: Renderer,
    shadow: LightShadow = this.sourceLight.shadow,
  ): ShadowDraw {
    const draw = super.getShadowRenderObjectFunction(renderer, shadow);
    const cached = this.draws.get(draw);
    const isCached = cached !== undefined;
    if (isCached) return cached;

    const shadowType = renderer.shadowMap.type;
    const stableDraw: ShadowDraw = (...args) => {
      const [object, scene, , , source] = args;
      const isShadowCaster = object.castShadow || (object.receiveShadow && shadowType === VSMShadowMap);
      const usesOverride = isShadowCaster && source.allowOverride;
      if (!usesOverride) return draw(...args);

      const previous = scene.overrideMaterial;
      scene.overrideMaterial = this.materialFor(source);
      try {
        draw(...args);
      } finally {
        scene.overrideMaterial = previous;
      }
    };
    this.draws.set(draw, stableDraw);
    return stableDraw;
  }

  /** How many per-source copies are alive (QA: on a long drive with traffic it must level off). */
  copyCount(): number {
    return this.copies.size;
  }

  override disposeShadowMaterial(): void {
    this.generation++;
    for (const copy of this.copies) copy.dispose();
    this.copies.clear();
    this.materials = new WeakMap();
    super.disposeShadowMaterial();
  }

  /** Let go of a copy whose source was disposed or collected; a copy already let go of is left alone. */
  private release(copy: NodeMaterial): void {
    const isHeld = this.copies.delete(copy);
    if (!isHeld) return;
    copy.dispose();
  }

  private materialFor(source: Material): NodeMaterial {
    const existing = this.materials.get(source);
    const isKnown = existing !== undefined;
    if (isKnown) {
      const isSourceChanged = existing.version !== source.version;
      if (isSourceChanged) {
        existing.material.needsUpdate = true;
        existing.version = source.version;
      }
      return existing.material;
    }

    // Sharing one override makes alpha-tested and opaque draws toggle its version every frame.
    // Per-source overrides keep Three's shadow nodes, side and displacement handling intact.
    const material = super.getShadowMaterial().clone();
    (material as NodeMaterial & { isShadowPassMaterial: boolean }).isShadowPassMaterial = true;
    const generation = this.generation;
    const entry: ShadowEntry = { material, version: source.version };
    const dispose = () => {
      source.removeEventListener("dispose", dispose);
      const isCurrent = generation === this.generation;
      if (!isCurrent) return;
      this.materials.delete(source);
      this.collected.unregister(entry);
      // Three also releases render objects on source disposal. Disposing the override during
      // that event would invoke the same release twice from its copied listener list.
      queueMicrotask(() => this.release(material));
    };
    this.materials.set(source, entry);
    this.copies.add(material);
    this.collected.register(source, material, entry);
    source.addEventListener("dispose", dispose);
    return material;
  }
}

export function useStableShadows(light: DirectionalLight): void {
  light.shadow.shadowNode = nodeObject(new StableShadowNode(light));
}
