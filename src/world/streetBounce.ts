import {
  type Camera,
  type DirectionalLight,
  HalfFloatType,
  type HemisphereLight,
  type Node,
  NoBlending,
  NodeMaterial,
  type Object3D,
  OrthographicCamera,
  QuadMesh,
  RenderTarget,
  type Texture,
  type TextureNode,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from "../gpu";
import {
  abs,
  atan,
  clamp,
  cos,
  cross,
  DepthNode,
  dot,
  float,
  floor,
  Fn,
  If,
  int,
  length,
  Loop,
  max,
  min,
  mix,
  normalize,
  pow,
  screenSize,
  screenUV,
  select,
  sin,
  smoothstep,
  sunVisibility,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS } from "../device";
import { HALF_MAX } from "../render/shaderMath";
import type { StreetPass } from "../render/frame";
import { sceneExposure } from "../render/toneMap";
import { shiningNode, SUN_OVER_SKY } from "./contactShade";
import { averageOffsets, fromMarch, metresAhead, offsetNode, SKY_DEPTH } from "./viewDepth";

/**
 * 照り返し (indirect light at the scale of a street): the materials light every surface with the whole
 * sky and an even, sunlit ground, wherever it stands. Between buildings less of the sky is seen, and in
 * its place the walls opposite and the road, warm where the sun is on them (AGENTS.md 画質の目標).
 *
 * How: whatever casts a shadow is drawn from straight above into a map of heights round the camera, now
 * and then. A street pass then looks, for each pixel, in a few directions over that map: how high
 * the town stands there, and whether the sun is on it (the sun's shadow map). The light the material
 * gave the pixel is multiplied by what arrives over what it assumed, colour by colour; no material
 * has to know. A place with nothing round it keeps exactly the light it had.
 *
 * Why not the seaside scene's probes (a grid of voxels lit in turns): they are for one place that never
 * changes; here the town streams in as the car moves, and the map of heights is right as soon as the
 * town is drawn. Why not the screen's own pixels as the light's source (SSGI): the sunny wall that lights
 * a street in the shade is mostly behind the camera or out of the picture.
 */

/** Half the map's side (m), and its pixels a side: 1 m each. */
export const MAP_REACH = 256;
const MAP_SIZE = 512;
/** How high over the camera the map is drawn from, and how deep it reaches (m). */
const MAP_ABOVE = 400;
const MAP_DEPTH = 700;
/** The map is drawn again once the camera has moved this far (m) from its middle, or after this long (ms). */
const MOVED = 12;
const STALE_MS = 700;
/** Where the light is worked out: whole to the first (m from the map's middle), none from the second. */
const FADE_FROM = 150;
const FADE_TO = 235;
/** Directions a pixel looks in and places along each. The nearest and the furthest (m). */
const DIRECTIONS = 4;
const STEPS = 8;
const NEAREST = 1.5;
const FURTHEST = 110;
/** How far off its wall a pixel starts to look: more than the map's pixel, or it would find its own wall. */
const OFF_WALL = 1.6;
/** A roof this far (m) over a pixel is something it stands under: a deck, a canopy, a tree. */
const UNDER = 2.5;
/** From a deck's top, which the map has, to its underside. **Assumption**. */
const DECK_THICKNESS = 1.5;
/** How much light façades and streets give back. **Look values**, near concrete's and asphalt's. */
export const WALL_ALBEDO = 0.42;
export const GROUND_ALBEDO = 0.2;
/** What the walls and streets of the town get of the sky themselves, on average. **Look value**. */
const TOWN_SKY = 0.5;
/** The light is changed by no more than this, up or down. */
const LEAST = 0.4;
const MOST = 2;
/** Picture pixels per pixel of the march: the light is smooth, its edges come from the depth. */
const DIVISOR = 4;

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/**
 * The light a surface gets, over a level surface's under the whole sky, from the directions of one compass
 * bearing between two elevations (radians): cosine-weighted; the sum over n bearings is to be times 2/n.
 * `along` and `up`: the surface's facing, along the bearing and upwards.
 */
export function bandLight(along: number, up: number, from: number, to: number): number {
  const tilt = Math.atan2(up, along);
  const a = Math.min(Math.max(from, tilt - Math.PI / 2), Math.PI / 2);
  const b = Math.max(Math.min(to, tilt + Math.PI / 2), a);
  const flat = (b - a) / 2 + (Math.sin(2 * b) - Math.sin(2 * a)) / 4;
  return along * flat + (up * (Math.sin(b) ** 2 - Math.sin(a) ** 2)) / 2;
}

/** bandLight in the shader. */
function bandNode(along: F, up: F, from: F, to: F): F {
  const tilt = atan(up, along).toVar();
  const a = clamp(max(from, tilt.sub(Math.PI / 2)), -Math.PI / 2, Math.PI / 2).toVar();
  const b = max(min(to, tilt.add(Math.PI / 2)), a).toVar();
  const flat = b
    .sub(a)
    .mul(0.5)
    .add(
      sin(b.mul(2))
        .sub(sin(a.mul(2)))
        .mul(0.25),
    );
  const [sa, sb] = [sin(a).toVar(), sin(b).toVar()];
  return along.mul(flat).add(up.mul(sb.mul(sb).sub(sa.mul(sa))).mul(0.5));
}

function quadMaterial(name: string, fragment: V4): NodeMaterial {
  const m = new NodeMaterial();
  m.name = `street-bounce-${name}`;
  m.fragmentNode = fragment;
  m.blending = NoBlending;
  m.depthTest = false;
  m.depthWrite = false;
  m.fog = false;
  return m;
}
const lightTarget = () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });

export type BounceLights = {
  sun: DirectionalLight;
  sky: HemisphereLight;
  /** 1 by day to 0 at night: the lamps' light is in the picture too, and is not the sky's to take. */
  day: number;
  /** The height (m) of the street the player is on. */
  street: number;
};

export class StreetBounce implements StreetPass {
  readonly name = "street-bounce";
  readonly readsDepth = true;
  private camera: Camera | null = null;
  private lights: BounceLights | null = null;
  private readonly size = new Vector2();
  private readonly above = new OrthographicCamera(-MAP_REACH, MAP_REACH, MAP_REACH, -MAP_REACH, 1, MAP_DEPTH);
  private readonly map = new RenderTarget(MAP_SIZE, MAP_SIZE, { readsDepth: true });
  private drawnAt = -Infinity;
  private readonly raw = lightTarget();
  private readonly even = lightTarget();
  private readonly smooth = lightTarget();
  private readonly depth: DepthNode;
  private readonly heights: DepthNode;
  private readonly eye = uniform(new Vector3());
  private readonly right = uniform(new Vector3());
  private readonly up = uniform(new Vector3());
  private readonly back = uniform(new Vector3());
  /** Half the view's width and height one metre ahead. */
  private readonly spread = uniform(new Vector2(1, 1));
  private readonly lens = uniform(new Vector2(0, 1));
  private readonly divisor = uniform(DIVISOR);
  /** The map: its middle (x, z), the height of its depth 0, and metres per unit of depth. */
  private readonly place = uniform(new Vector4());
  private readonly toSun = uniform(new Vector3(0, 1, 0));
  /** The sun's light on a surface square to it over the sky's on a level one, by colour. */
  private readonly sunlight = uniform(new Vector3());
  private readonly day = uniform(0);
  private readonly exposure = uniform(1);
  private readonly street = uniform(0);
  private readonly rawTexture = texture(this.raw.texture);
  private readonly evenTexture = texture(this.even.texture);
  private readonly smoothTexture = texture(this.smooth.texture);
  private readonly marchQuad: QuadMesh;
  private readonly evenQuad: QuadMesh;
  private readonly smoothQuad: QuadMesh;

  constructor(
    private readonly renderer: WebGPURenderer,
    street: RenderTarget,
    /** What stands in the town: whatever of it casts a shadow is in the map. */
    private readonly town: Object3D,
  ) {
    this.depth = new DepthNode(street);
    this.heights = new DepthNode(this.map);
    this.marchQuad = new QuadMesh(quadMaterial("march", this.buildMarch()));
    this.marchQuad.receiveShadow = true;
    // Twice, the second time further apart: a wall's one look at the sun is there or not, and over
    // sixteen pixels alone the steps between such looks showed as squares.
    this.evenQuad = new QuadMesh(quadMaterial("even", Fn(() => averageOffsets(this.rawTexture))() as V4));
    this.smoothQuad = new QuadMesh(
      quadMaterial("smooth", Fn(() => averageOffsets(this.evenTexture, 4))() as V4),
    );
  }

  /** What each pixel's light was multiplied by in the last frame, and in alpha how deep it lay (m). */
  get target(): RenderTarget {
    return this.smooth;
  }

  /** This frame's lights and the camera the street is about to be drawn with. */
  update(camera: Camera, lights: BounceLights): void {
    this.camera = camera;
    this.lights = lights;
  }

  /** Nothing at night, nor without the sun's shadow map: a wall in the shade would shine as in the sun. */
  isActive(): boolean {
    const isOn = GRAPHICS.settings.streetBounce !== "off" && GRAPHICS.settings.shadows !== "off";
    return isOn && this.camera !== null && this.lights !== null && this.lights.day > 0;
  }

  async precompile(): Promise<void> {
    const r = this.renderer;
    r.setRenderTarget(this.raw);
    const march = r.compileAsync(this.marchQuad, this.marchQuad.camera);
    r.setRenderTarget(this.even);
    const even = r.compileAsync(this.evenQuad, this.evenQuad.camera);
    r.setRenderTarget(this.smooth);
    await Promise.all([march, even, r.compileAsync(this.smoothQuad, this.smoothQuad.camera)]);
  }

  prepare(_street: Texture): void {
    if (!this.camera || !this.lights) return;
    const r = this.renderer;
    r.getDrawingBufferSize(this.size);
    const width = Math.max(1, Math.ceil(this.size.x / DIVISOR));
    const height = Math.max(1, Math.ceil(this.size.y / DIVISOR));
    this.raw.setSize(width, height);
    this.even.setSize(width, height);
    this.smooth.setSize(width, height);
    this.placeCamera(this.camera);
    this.placeLights(this.lights);
    this.exposure.value = sceneExposure(r);
    this.drawMap(performance.now());
    this.marchQuad.sun = this.lights.sun;
    r.setRenderTarget(this.raw);
    this.marchQuad.render(r);
    r.setRenderTarget(this.even);
    this.evenQuad.render(r);
    r.setRenderTarget(this.smooth);
    this.smoothQuad.render(r);
  }

  /** The town from above, when the camera has gone on or the town may have changed. */
  private drawMap(now: number): void {
    const { x, y, z } = this.eye.value;
    const at = this.place.value;
    const hasMoved = Math.hypot(x - at.x, z - at.y) > MOVED;
    if (!hasMoved && now - this.drawnAt < STALE_MS) return;
    this.drawnAt = now;
    // By whole pixels of the map: walls keep their pixels from one map to the next.
    const pixel = (2 * MAP_REACH) / MAP_SIZE;
    const [middleX, middleZ] = [Math.round(x / pixel) * pixel, Math.round(z / pixel) * pixel];
    const top = y + MAP_ABOVE;
    this.above.position.set(middleX, top, middleZ);
    this.above.up.set(0, 0, -1);
    this.above.lookAt(new Vector3(middleX, top - 1, middleZ));
    this.above.updateMatrixWorld();
    // Depth is 1 at the near plane and 0 at the far one, evenly between them (orthographic).
    at.set(middleX, middleZ, top - MAP_DEPTH, MAP_DEPTH - this.above.near);
    this.renderer.renderCasters(this.town, this.above, this.map);
  }

  private placeCamera(camera: Camera): void {
    const world = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    this.right.value.set(world[0], world[1], world[2]);
    this.up.value.set(world[4], world[5], world[6]);
    this.back.value.set(world[8], world[9], world[10]);
    this.eye.value.set(world[12], world[13], world[14]);
    this.spread.value.set(1 / p[0], 1 / p[5]);
    this.lens.value.set(p[10], p[14]);
  }

  private placeLights({ sun, sky, day, street }: BounceLights): void {
    this.toSun.value.copy(sun.position).sub(sun.target.position).normalize();
    const over = (s: number, k: number) =>
      (SUN_OVER_SKY * s * sun.intensity) / Math.max(k * sky.intensity, 1e-4);
    const { color: c } = sun;
    this.sunlight.value.set(over(c.r, sky.color.r), over(c.g, sky.color.g), over(c.b, sky.color.b));
    this.day.value = day;
    this.street.value = street;
  }

  /** The street in the light that arrives. */
  build(street: TextureNode): V4 {
    return Fn(() => {
      const base = street.sample(screenUV).toVar();
      const here = metresAhead(this.depth.load(floor(screenUV.mul(screenSize))), this.lens).toVar();
      // A signal shines as brightly between buildings as in the open.
      const shining = shiningNode(base.rgb as V3, this.exposure);
      const change = mix(fromMarch(this.smoothTexture, here, this.divisor), vec3(1), shining);
      return vec4(min(base.rgb.mul(change), vec3(HALF_MAX)), base.a);
    })() as V4;
  }

  /** The place (view space, m) of what the picture shows at a whole pixel of the march. */
  private placeAt(pixel: V2): V3 {
    const full = clamp(pixel, vec2(0, 0), screenSize.sub(1)).mul(this.divisor).toVar();
    const ahead = metresAhead(this.depth.load(full), this.lens).toVar();
    const uv = full.add(0.5).div(screenSize.mul(this.divisor));
    const across = vec2(uv.x.mul(2).sub(1), uv.y.mul(-2).add(1)).mul(this.spread);
    return vec3(across.mul(ahead), ahead.negate()).toVar() as V3;
  }

  private inWorld(v: V3): V3 {
    return this.right.mul(v.x).add(this.up.mul(v.y)).add(this.back.mul(v.z)) as V3;
  }

  /** How high (m) the town stands at a place; far below the street where nothing does. */
  private heightAt(at: V2): F {
    const pixel = at
      .sub(this.place.xy)
      .div(2 * MAP_REACH)
      .add(0.5)
      .mul(MAP_SIZE);
    return this.heights
      .load(clamp(floor(pixel), 0, MAP_SIZE - 1))
      .mul(this.place.w)
      .add(this.place.z);
  }

  private buildMarch(): V4 {
    return Fn(() => {
      const pixel = floor(screenUV.mul(screenSize)).toVar();
      const seen = this.placeAt(pixel);
      const ahead = seen.z.negate().toVar();
      const change = vec3(1).toVar();
      const world = this.eye.add(this.inWorld(seen)).toVar();
      const away = length(world.xz.sub(this.place.xy));
      const share = smoothstep(FADE_FROM, FADE_TO, away).oneMinus().mul(this.day).toVar();
      If(share.greaterThan(0).and(ahead.lessThan(SKY_DEPTH * 0.5)), () => {
        const facing = this.inWorld(this.facing(pixel, seen)).toVar() as V3;
        change.assign(mix(vec3(1), this.arrives(pixel, world as V3, facing), share));
      });
      return vec4(change, ahead);
    })() as V4;
  }

  /** The way a surface faces (view space), as contactShade.ts reads it. */
  private facing(pixel: V2, here: V3): V3 {
    const slope = (dx: number, dy: number) => {
      const after = this.placeAt(pixel.add(vec2(dx, dy)) as V2)
        .sub(here)
        .toVar();
      const before = here.sub(this.placeAt(pixel.sub(vec2(dx, dy)) as V2)).toVar();
      const isBeforeNone = dot(before, before).lessThan(1e-12);
      const isAfterNone = dot(after, after).lessThan(1e-12);
      const isAfter = isBeforeNone.or(isAfterNone.not().and(abs(after.z).lessThan(abs(before.z))));
      return select(isAfter, after, before).toVar();
    };
    return normalize(cross(slope(0, 1), slope(1, 0))) as V3;
  }

  /** The light that arrives at a place over the light its material was given, by colour. */
  private arrives(pixel: V2, world: V3, facing: V3): V3 {
    const offset = offsetNode(pixel).toVar();
    const along = offset.mul(7).fract().toVar();
    // Off its wall; on the ground, where it is.
    const from = world.xz.add(facing.xz.mul(OFF_WALL)).toVar() as V2;
    const height = world.y.add(0.2).toVar();
    const levelSun = max(this.toSun.y, 0).toVar();
    // What the materials take the ground for: all of it under the whole sky and in the sun.
    const plain = this.sunlight.mul(levelSun).add(1).mul(GROUND_ALBEDO).toVar();
    const got = vec3(0).toVar();
    const given = vec3(0).toVar();
    const roof = this.heightAt(from).toVar();
    Loop({ start: int(0), end: int(DIRECTIONS), type: "int", condition: "<" }, ({ i }) => {
      const bearing = i
        .toFloat()
        .add(offset)
        .mul((2 * Math.PI) / DIRECTIONS)
        .toVar();
      const way = vec2(cos(bearing), sin(bearing)).toVar() as V2;
      const turned = dot(facing.xz, way).toVar();
      // The town's skyline that way, where it stands, and the edge of what the place is under.
      const skyline = float(0).toVar();
      const wall = float(FURTHEST).toVar();
      const isUnder = roof.greaterThan(height.add(UNDER)).toVar();
      const ceiling = select(isUnder, float(0), float(Math.PI / 2)).toVar();
      const cover = roof.toVar();
      Loop({ start: int(0), end: int(STEPS), type: "int", condition: "<" }, ({ i: k }) => {
        const t = k.toFloat().add(along).div(STEPS);
        const distance = pow(float(FURTHEST / NEAREST), t)
          .mul(NEAREST)
          .toVar();
        const top = this.heightAt(from.add(way.mul(distance)) as V2).toVar();
        const isOut = top.lessThan(height.add(UNDER)).toVar();
        If(isUnder.and(isOut), () => {
          ceiling.assign(atan(max(cover.sub(DECK_THICKNESS).sub(height), 0.3).div(distance)));
          isUnder.assign(isOut.not());
        });
        If(isUnder, () => {
          cover.assign(top);
        });
        const rise = atan(top.sub(height).div(distance)).toVar();
        If(isUnder.not().and(rise.greaterThan(skyline)), () => {
          skyline.assign(rise);
          wall.assign(distance);
        });
      });
      const open = min(skyline, ceiling).toVar();
      // The wall there: half way up what shows of it, a little before it, in the sun or not.
      const half = height.add(wall.mul(skyline.mul(0.5).min(1.2)));
      const wallAt = from.add(way.mul(max(wall.sub(OFF_WALL), 0.5))).toVar();
      const wallSun = max(dot(way, this.toSun.xz).negate(), 0).mul(
        sunVisibility(vec3(wallAt.x, half, wallAt.y)),
      );
      const wallLight = this.sunlight.mul(wallSun).add(TOWN_SKY).mul(WALL_ALBEDO);
      // The street before it, as far off as the place is high over it.
      const reach = min(wall.mul(0.5), max(height.sub(this.street), 1).mul(along.add(0.5)));
      const groundAt = from.add(way.mul(reach)).toVar();
      const groundSun = levelSun.mul(sunVisibility(vec3(groundAt.x, this.street.add(0.4), groundAt.y)));
      // With nothing round it the street has the whole sky, as the materials take it.
      const groundSky = mix(1, TOWN_SKY, smoothstep(0, 0.35, skyline));
      const groundLight = this.sunlight.mul(groundSun).add(groundSky).mul(GROUND_ALBEDO);
      const above = bandNode(turned, facing.y, open, ceiling);
      const walls = bandNode(turned, facing.y, float(0), open);
      const below = bandNode(turned, facing.y, float(-Math.PI / 2), float(0)).toVar();
      const under = bandNode(turned, facing.y, ceiling, float(Math.PI / 2));
      got.addAssign(vec3(above).add(wallLight.mul(walls)).add(groundLight.mul(below)));
      got.addAssign(groundLight.mul(under).mul(WALL_ALBEDO));
      given.addAssign(vec3(bandNode(turned, facing.y, float(0), float(Math.PI / 2))).add(plain.mul(below)));
    });
    const scale = 2 / DIRECTIONS;
    // The sun's own light on the place, which is as the material gave it.
    const sunAt = world.add(facing.mul(0.12));
    const direct = this.sunlight
      .mul(max(dot(facing, this.toSun), 0))
      .mul(sunVisibility(sunAt))
      .toVar();
    const change = direct.add(got.mul(scale)).div(max(direct.add(given.mul(scale)), vec3(1e-3)));
    return clamp(change, vec3(LEAST), vec3(MOST)) as V3;
  }
}
