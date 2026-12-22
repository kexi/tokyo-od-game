import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DataArrayTexture,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  Object3D,
  SRGBColorSpace,
  type Scene,
} from "../gpu";
import { attribute, max, mix, step, texture, uv, vec3, vec4 } from "../gpu/shader";
import { MeshStandardNodeMaterial } from "../gpu";
import sheetUrl from "../../assets/poles/textures/posters.png?url";
import { QUALITY } from "../device";
import { warn } from "../log";
import {
  PAPER_DESIGNS,
  PLATE_DESIGNS,
  POSTER_SHEET,
  type PosterDesign,
  type PosterForm,
} from "./polePosterArt";
import {
  FLYER_SHARE,
  FLYERS_PER_POLE,
  PLATE_SHARE,
  PLATE_WEIGHTS,
  POSTER_HEIGHTS,
  POSTER_SIZE,
  REMNANT_SHARE,
} from "./posterAssumptions";
import { bleached, weatheredColour } from "./streetWear";
import { POLE_SPEC } from "./utilityPoleSpec";

/**
 * 貼り紙 and はり札 on the 電柱: the dubious flyers (即日融資, 土地買います, 不用品回収 …) taped round the
 * poles of the back streets, the scripture plates wired to them, and the tape and scraps of the ones
 * torn off. Which pole carries what is decided from the pole's own seed (where it stands on the
 * earth), so a pole keeps its flyers however the frame moves. The artwork: polePosterArt.ts. See
 * knowledge/pole-posters.md.
 *
 * How it is drawn: two InstancedMeshes, one of a curved strip that hugs the pole (the flyers) and one
 * of a thin box (the plates), each face a layer of a texture array picked per instance, so every
 * poster in sight is two draw calls. They are refilled with the poles' near parts (utilityPoles.ts
 * refreshInstances), only within POSTER_REACH: an A4 sheet is about a pixel wide at 110 m. Torn ones are
 * cut out by the artwork's alpha. No shadows cast (they lie on the pole), no colliders.
 */

/** One poster on a pole, in the pole's frame (+Z towards the carriageway, as the 腕金). */
export type PosterSlot = {
  form: PosterForm;
  /** The face: the layer of its form's texture array (index into PAPER_DESIGNS or PLATE_DESIGNS). */
  layer: number;
  /** Turn about the pole from +Z (rad). */
  yaw: number;
  /** Height of the lower edge above the ground (m). */
  bottom: number;
  /** Distance of the face from the pole's axis (m): the paper's radius, the plate's back. */
  radius: number;
};

/** How far from the camera posters are drawn, by the 電柱 quality (m). */
export const POSTER_REACH = { full: 80, simple: 40 } as const;

/** Paper laid over paper on the same pole steps out by this (m): one sheet never shares a depth with another. */
const LAYER_STEP = 0.0015;
/** Paper's gap to the concrete or the sleeve (m). */
const PAPER_GAP = 0.002;
/** The flyer's arc about the pole's axis (rad): its width over the radius of the sleeve's top. */
const PAPER_ARC = POSTER_SIZE.value.paper.width / 0.17;
/** Room for instances: poles in near reach (NEAR_CAPACITY in utilityPoles.ts) × what one carries. */
const PAPER_CAPACITY = 1536;
const PLATE_CAPACITY = 256;
const LAYER = "posterLayer";
const PART = "posterPart";
const UNDERGROUND = new Matrix4().makeTranslation(0, -60, 0);

/** The concrete's radius at height y (the 1/75 taper, utilityPoleSpec.ts). */
export function poleRadiusAt(y: number): number {
  const { radiusGround, radiusTop, height } = POLE_SPEC;
  return radiusGround - ((radiusGround - radiusTop) * y) / height;
}

/** Whether a sheet from `bottom` to `top` lies on the striped sleeve (on a pole that has one). */
function isOnBand(bottom: number, top: number, hasBand: boolean): boolean {
  const { band } = POLE_SPEC;
  return hasBand && bottom < band.to && top > band.from;
}

/** A number in [0, 1) from the pole's seed and a salt. */
export function seedUnit(seed: number, salt: number): number {
  let h = (Math.floor(seed * 1e9) ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const indicesOf = (designs: readonly PosterDesign[], pick: (d: PosterDesign) => boolean) =>
  designs.flatMap((d, i) => (pick(d) ? [i] : []));
const FLYERS = indicesOf(PAPER_DESIGNS, (d) => d.kind !== "remnant");
const REMNANTS = indicesOf(PAPER_DESIGNS, (d) => d.kind === "remnant");
const PLATES_BY_KIND = {
  scripture: indicesOf(PLATE_DESIGNS, (d) => d.kind === "scripture"),
  ad: indicesOf(PLATE_DESIGNS, (d) => d.kind === "ad"),
  notice: indicesOf(PLATE_DESIGNS, (d) => d.kind === "notice"),
};

const between = ([lo, hi]: readonly [number, number], t: number) => lo + (hi - lo) * t;

/**
 * What one pole carries, from its seed (PoleSite.seed). Pure: the same seed gives the same posters.
 * Flyers go above the striped sleeve (under the first step bolt) or on it; the remnant goes where a
 * flyer would; a plate hangs facing the street or the houses (the step bolts stick out along the street
 * above 2.6 m). `hasBand`: the pole carries the 電柱標識板 (PoleSite.band); a sheet there sits on it,
 * elsewhere on the bare concrete.
 */
export function posterSlots(seed: number, hasBand = true): PosterSlot[] {
  const slots: PosterSlot[] = [];
  const heights = POSTER_HEIGHTS.value;
  const paperHeight = POSTER_SIZE.value.paper.height;
  const addPaper = (layer: number, salt: number) => {
    const isOnSleeve = seedUnit(seed, salt) < heights.onBandShare;
    const bottom = between(isOnSleeve ? heights.onBand : heights.aboveBand, seedUnit(seed, salt + 1));
    const top = bottom + paperHeight;
    const base = poleRadiusAt(bottom) + (isOnBand(bottom, top, hasBand) ? POLE_SPEC.band.pad : 0);
    // Over every sheet already up at these heights (whichever way it faces).
    const under = slots
      .filter((s) => s.form === "paper" && s.bottom < top && s.bottom + paperHeight > bottom)
      .reduce((out, s) => Math.max(out, s.radius + LAYER_STEP), 0);
    slots.push({
      form: "paper",
      layer,
      yaw: (seedUnit(seed, salt + 2) * 2 - 1) * Math.PI,
      bottom,
      radius: Math.max(base + PAPER_GAP, under),
    });
  };
  if (seedUnit(seed, 1) < REMNANT_SHARE.value) {
    const pick = REMNANTS[Math.floor(seedUnit(seed, 2) * REMNANTS.length)];
    addPaper(pick, 10);
  }
  if (seedUnit(seed, 3) < FLYER_SHARE.value) {
    const u = seedUnit(seed, 4);
    const n = 1 + FLYERS_PER_POLE.value.findIndex((share) => u < share);
    for (let k = 0; k < n; k++) {
      const pick = FLYERS[Math.floor(seedUnit(seed, 20 + k) * FLYERS.length)];
      addPaper(pick, 30 + k * 5);
    }
  }
  if (seedUnit(seed, 5) < PLATE_SHARE.value) {
    const w = PLATE_WEIGHTS.value;
    const u = seedUnit(seed, 6) * (w.scripture + w.ad + w.notice);
    const kind = u < w.scripture ? "scripture" : u < w.scripture + w.ad ? "ad" : "notice";
    const list = PLATES_BY_KIND[kind];
    const bottom = between(heights.plate, seedUnit(seed, 7));
    slots.push({
      form: "plate",
      layer: list[Math.floor(seedUnit(seed, 8) * list.length)],
      yaw: seedUnit(seed, 9) < 0.7 ? 0 : Math.PI,
      bottom,
      radius:
        poleRadiusAt(bottom) +
        (isOnBand(bottom, bottom + 0.01, hasBand) ? POLE_SPEC.band.pad : 0) +
        POSTER_SIZE.value.plate.standoff,
    });
  }
  return slots;
}

/** The flyer: an arc of the unit cylinder about +Y, y 0…1, facing out; scaled by (radius, height, radius). */
export function paperGeometry(segments = 8): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const theta = (u - 0.5) * PAPER_ARC;
    const [s, c] = [Math.sin(theta), Math.cos(theta)];
    for (const y of [0, 1]) {
      positions.push(s, y, c);
      normals.push(s, 0, c);
      uvs.push(u, y);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) {
    const [a, b, c, d] = [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 3];
    // Counter-clockwise seen from outside (+Z at the middle).
    index.push(a, c, b, b, c, d);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

/** The plate: a thin box from y 0 up, its face (+Z) the artwork, the rest bare metal (posterPart 1). */
export function plateGeometry(): BufferGeometry {
  const { width, height, thickness } = POSTER_SIZE.value.plate;
  const box = new BoxGeometry(width, height, thickness).translate(0, height / 2, thickness / 2);
  const normals = box.getAttribute("normal");
  const part = Float32Array.from({ length: normals.count }, (_, i) => (normals.getZ(i) > 0.5 ? 0 : 1));
  box.setAttribute(PART, new BufferAttribute(part, 1));
  return box;
}

export class PolePosters {
  /** Debug switch (window.__game.utilityPoles.posters.enabled): off hides them. */
  enabled = true;
  private readonly paper: InstancedMesh;
  private readonly plate: InstancedMesh;
  private readonly paperLayers: InstancedBufferAttribute;
  private readonly plateLayers: InstancedBufferAttribute;
  private readonly tmp = new Object3D();
  private readonly offset = new Matrix4();
  private hasArt = false;
  private readonly loading: Promise<void>;
  private nPaper = 0;
  private nPlate = 0;

  constructor(
    scene: Scene,
    /** ?posters=off (or the poles off): nothing is loaded or drawn. */
    private readonly isOff = false,
  ) {
    const art = posterTextures();
    const paper = paperGeometry();
    // On the geometry before anything can draw it: a pipeline built without the attribute keeps a
    // constant 0 for it for good (signFaceMaterial.ts attachFaceLayers).
    this.paperLayers = new InstancedBufferAttribute(new Float32Array(PAPER_CAPACITY), 1);
    paper.setAttribute(LAYER, this.paperLayers);
    this.paper = new InstancedMesh(paper, paperMaterial(art.paper), PAPER_CAPACITY);
    const plate = plateGeometry();
    this.plateLayers = new InstancedBufferAttribute(new Float32Array(PLATE_CAPACITY), 1);
    plate.setAttribute(LAYER, this.plateLayers);
    this.plate = new InstancedMesh(plate, plateMaterial(art.plate), PLATE_CAPACITY);
    for (const mesh of [this.paper, this.plate]) {
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false; // instances stand all round the camera
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
    this.loading = isOff
      ? Promise.resolve()
      : art.load().then(
          () => {
            this.hasArt = true;
          },
          // White sheets would be worse than none: hasArt stays false.
          (error: unknown) => warn("pole_posters_texture_failed", { error: String(error) }),
        );
  }

  /** Resolves once the artwork has loaded (or failed to). */
  ready(): Promise<void> {
    return this.loading;
  }

  /** Posters drawn now, for tests and the console. */
  get counts(): { paper: number; plate: number } {
    return { paper: this.nPaper, plate: this.nPlate };
  }

  /** Start a refill. */
  begin(): void {
    this.nPaper = 0;
    this.nPlate = 0;
  }

  /** The posters of one pole standing at (x, ground, z), its +Z turned `yaw` about +Y. */
  add(x: number, ground: number, z: number, yaw: number, seed: number, hasBand = true): void {
    if (this.isOff) return;
    const o = this.tmp;
    for (const slot of posterSlots(seed, hasBand)) {
      const turn = yaw + slot.yaw;
      if (slot.form === "paper") {
        if (this.nPaper >= PAPER_CAPACITY) continue;
        o.position.set(x, ground + slot.bottom, z);
        o.rotation.set(0, turn, 0);
        o.scale.set(slot.radius, POSTER_SIZE.value.paper.height, slot.radius);
        o.updateMatrix();
        this.paper.setMatrixAt(this.nPaper, o.matrix);
        this.paperLayers.setX(this.nPaper++, slot.layer);
        continue;
      }
      if (this.nPlate >= PLATE_CAPACITY) continue;
      o.position.set(x, ground + slot.bottom, z);
      o.rotation.set(0, turn, 0);
      o.scale.setScalar(1);
      o.updateMatrix();
      o.matrix.multiply(this.offset.makeTranslation(0, 0, slot.radius));
      this.plate.setMatrixAt(this.nPlate, o.matrix);
      this.plateLayers.setX(this.nPlate++, slot.layer);
    }
  }

  /** End a refill: upload what was added (one stand-in underground each while prewarming). */
  end(isPrewarming: boolean): void {
    const finish = (mesh: InstancedMesh, layers: InstancedBufferAttribute, n: number) => {
      const isStandIn = n === 0 && isPrewarming;
      if (isStandIn) {
        mesh.setMatrixAt(0, UNDERGROUND);
        layers.setX(0, 0);
      }
      mesh.count = isStandIn ? 1 : n;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
      layers.clearUpdateRanges();
      layers.addUpdateRange(0, mesh.count);
      layers.needsUpdate = true;
    };
    finish(this.paper, this.paperLayers, this.nPaper);
    finish(this.plate, this.plateLayers, this.nPlate);
  }

  /** Shown with the poles (and while prewarming, so precompile builds the pipelines). */
  setShown(isShown: boolean, isPrewarming = false): void {
    const isDrawn = !this.isOff && this.enabled && (isPrewarming || (isShown && this.hasArt));
    this.paper.visible = isDrawn && this.paper.count > 0;
    this.plate.visible = isDrawn && this.plate.count > 0;
  }

  /** Draw calls and triangles shown now (UtilityPoles.stats). */
  stats(): { drawCalls: number; triangles: number } {
    let drawCalls = 0;
    let triangles = 0;
    for (const mesh of [this.paper, this.plate]) {
      if (!mesh.visible || mesh.count === 0) continue;
      const index = mesh.geometry.index;
      const tris = (index ? index.count : mesh.geometry.getAttribute("position").count) / 3;
      drawCalls++;
      triangles += tris * mesh.count;
    }
    return { drawCalls, triangles };
  }
}

/** Paper: the face as it is, cut out where it is torn (alpha), matte. */
function paperMaterial(art: DataArrayTexture): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  const layer = attribute<"float">(LAYER, "float");
  // The layers hold premultiplied colour (posterTextures): dividing the filtered colour by the filtered
  // alpha gives the paper's own colour at a torn edge, not one darkened by the empty texels beside it.
  const t = texture(art, uv()).depth(layer.add(0.5).toInt());
  // Paper in the rain: bleached by the sun, stained where the water ran under it.
  const print = bleached(t.rgb.div(max(t.a, 0.01)), 0.65);
  m.colorNode = vec4(weatheredColour(print, { dirt: 1.1, rust: 0, splash: false }), t.a);
  m.alphaTest = 0.5;
  return m;
}

/** Plate: the face on the front, galvanised grey round the edges and on the back. */
function plateMaterial(art: DataArrayTexture): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.15 });
  const layer = attribute<"float">(LAYER, "float");
  const part = attribute<"float">(PART, "float");
  // Kept by a factor, not picked by select(): the face's implicit LOD must be sampled in uniform
  // control flow (knowledge/webgpu-migration.md 落とし穴).
  const isFace = step(part, 0.5);
  const shown = texture(art, uv()).depth(layer.add(0.5).toInt()).rgb;
  const metal = mix(vec3(0.42, 0.43, 0.44), bleached(shown, 0.5), isFace);
  m.colorNode = weatheredColour(metal, { dirt: 0.9, rust: 0.4, splash: false });
  return m;
}

/**
 * The sheet cut into two texture arrays (a layer a face): the flyers' and the plates'. Made empty
 * at once (the flyers see-through), filled when the PNG arrives. Why premultiplied: the canvas keeps
 * no colour under a fully see-through pixel (it reads back as black), so the mips and the bilinear
 * filter would darken every torn edge; premultiplied, black there is right.
 */
function posterTextures(): { paper: DataArrayTexture; plate: DataArrayTexture; load(): Promise<void> } {
  // Phones get half the resolution.
  const scale = QUALITY.isMobile ? 0.5 : 1;
  const make = (layout: { face: readonly [number, number]; columns: number; rows: number }, fill: number) => {
    const width = layout.face[0] * scale;
    const height = layout.face[1] * scale;
    const layers = layout.columns * layout.rows;
    const data = new Uint8Array(width * height * 4 * layers).fill(fill);
    const tex = new DataArrayTexture(data, width, height, layers);
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = QUALITY.isMobile ? 2 : 8;
    tex.needsUpdate = true;
    return { tex, data, width, height, layers, layout };
  };
  const paper = make(POSTER_SHEET.paper, 0);
  const plate = make(POSTER_SHEET.plate, 255);
  const paperRows = POSTER_SHEET.paper.rows * POSTER_SHEET.paper.face[1];
  const load = async () => {
    const image = new Image();
    image.src = sheetUrl;
    await image.decode();
    for (const [array, top] of [
      [paper, 0],
      [plate, paperRows],
    ] as const) {
      const { width, height, layers, layout, data, tex } = array;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext("2d", { willReadFrequently: true });
      if (!g) throw new Error("2D canvas unavailable");
      for (let layer = 0; layer < layers; layer++) {
        const sx = (layer % layout.columns) * layout.face[0];
        const sy = top + Math.floor(layer / layout.columns) * layout.face[1];
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, width, height);
        // Canvas rows run top-down, texture rows bottom-up.
        g.setTransform(1, 0, 0, -1, 0, height);
        g.drawImage(image, sx, sy, layout.face[0], layout.face[1], 0, 0, width, height);
        const pixels = g.getImageData(0, 0, width, height).data;
        // Premultiplied (paperMaterial divides it back out after filtering); the plates are opaque.
        for (let i = 0; i < pixels.length; i += 4) {
          const a = pixels[i + 3] / 255;
          pixels[i] = Math.round(pixels[i] * a);
          pixels[i + 1] = Math.round(pixels[i + 1] * a);
          pixels[i + 2] = Math.round(pixels[i + 2] * a);
        }
        data.set(pixels, layer * width * height * 4);
      }
      tex.needsUpdate = true;
    }
  };
  return { paper: paper.tex, plate: plate.tex, load };
}
