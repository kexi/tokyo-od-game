import {
  AdditiveBlending,
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  type Scene,
  Vector2,
  Vector4,
} from "../gpu";
import { MeshBasicNodeMaterial, type Node } from "../gpu";
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  distance,
  dot,
  float,
  fract,
  hash,
  length,
  max,
  min,
  mix,
  mod,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  saturate,
  screenSize,
  select,
  smoothstep,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS, QUALITY } from "../device";
import type { XwTile } from "../expressway/format";
import { FrameWork } from "../game/frameWork";
import type { LocalFrame } from "../geo/frame";
import { log, warn } from "../log";
import { lightThrough } from "./atmosphere";
import { CARPET_RAMP } from "./farGround";
import {
  DARK_BAND,
  GLARE_RADIUS,
  JITTER,
  LAMP_LOOK,
  LAMP_RADIANCE,
  NEAR_FADE,
  POINT,
  PULL,
  REACH_M,
  SLOT_M,
} from "./farLightsAssumptions";
import { type FarRoadsFile, readFarRoads } from "./farLightsData";
import {
  CAR_CYCLE,
  deckPaths,
  ENDS,
  EXPRESSWAY_KIND,
  FACING_EDGE,
  FILL_STEEPNESS,
  FLOW,
  type GroundAt,
  type LightPath,
  SLOT_FLOATS,
  SLOT_INFO,
  slotSteps,
  streamAt,
  streetPaths,
} from "./farLightsPlan";
import { darkness } from "./streetLights";

/**
 * The far traffic at night: streams of white headlamps and red tail lamps on the 幹線 and the 都市高速
 * from where the traffic AI's cars end (600 m) out to 8 km. Only lights: no cars, no bodies,
 * nothing the traffic, the rules or the collisions know of (knowledge/far-lights.md).
 *
 * One draw call: a quad per slot (farLightsPlan.ts), InstancedBufferGeometry. The vertex shader finds
 * which car is in the slot now, where along it, whether the hour has it on the road, and which end of
 * it faces the eye; the page writes a few uniforms a frame. The slots are laid out again, a few
 * milliseconds a frame, when the player has gone REBUILD_M or the ground drawn has changed; the cars
 * stay where they were, as both the places and the cars' numbers are counted from the roads' starts.
 *
 * Why quads and not Points: WebGPU draws points one pixel wide, whatever their size.
 * Why not more AI cars: each looks, steers and has a body; its cost is per car and frame on the page.
 * Why not a light per lamp pair: beyond 500 m the two are under 2 pixels apart.
 */

/** Gone this far from the last layout's centre (m), the slots are laid out again. */
export const REBUILD_M = 600;
/** The ground drawn must have stood still this long (s) before they are, while it loads. */
const GROUND_STILL_S = 1.5;
/** Page time the layout takes per frame (ms). */
const LAYOUT_BUDGET_MS = 2;
/** Most slots by 画質 (52 bytes each): over the most found anywhere in the wards (tests/farLights.test.ts). */
export const MAX_SLOTS = { full: 72_000, simple: 30_000 } as const;
/** The lights' share of their reach over which they go out. */
const FAR_FADE = 0.85;
/** A light showing less than this share of itself is not drawn: its quad has no size. */
const LEAST_SHOWN = 0.002;

export type FarLightsDeps = {
  frame: LocalFrame;
  ground: GroundAt;
  /** A value that changes with the ground drawn (Terrain.shownGroundStamp). */
  groundStamp: () => string;
  ellipsoidal: (lat: number, lon: number, orthometric: number) => number;
  /** public/data's URL base. */
  base: string;
  /** The decks' tiles, where the game has the expressway (?expressway); null: no decks to light. */
  decks: (() => Promise<XwTile[] | null>) | null;
  /** ?farlights=off: never drawn nor loaded (the A/B of the pictures and the frames). */
  isOff: boolean;
};

type EnvLike = { nightFactor: number; isRaining(): boolean; shownNow(): Date };

/** Interleaved slot buffer: attribute name → offset and size (SLOT_FLOATS in all). */
const LAYOUT = { slotP0: [0, 3], slotP1: [3, 3], slotP2: [6, 3], slotInfo: [SLOT_INFO.seed, 4] } as const;

export class FarLights {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly uniforms = {
    /** Per flow: the phase (0–1) and the whole slots gone by (mod CAR_CYCLE): (street φ, wraps, expressway φ, wraps). */
    phase: uniform(new Vector4()),
    /** Per flow: the share of slots with a car. */
    fill: uniform(new Vector2()),
    /** The player's place (local x, z). */
    player: uniform(new Vector2()),
    /** x: how far on the lights are (0–1); y: their reach (m). */
    lit: uniform(new Vector2(0, 1)),
  };
  /** Slots gone by since the start, per flow (the phase is its fraction). */
  private readonly gone = [0, 0];
  private buffer: InstancedInterleavedBuffer;
  /** The frame the slots' coordinates are in. */
  private laidIn: LocalFrame;
  private frame: LocalFrame;
  private paths: LightPath[] | null = null;
  private loading: Promise<void> | null = null;
  private laying = false;
  /** What the slots were laid out for, to tell when they are stale. */
  private laid: { lat: number; lon: number; stamp: string; reach: number } | null = null;
  private stamp = "";
  private stampAge = 0;
  private isPrewarming = false;
  private isShown = true;

  constructor(
    scene: Scene,
    private readonly deps: FarLightsDeps,
  ) {
    this.frame = deps.frame;
    this.laidIn = deps.frame;
    this.buffer = slotBuffer(1);
    this.mesh = new Mesh(slotGeometry(this.buffer), this.material());
    this.mesh.name = "far-lights";
    this.mesh.matrixAutoUpdate = false;
    // The slots reach round the player on every side; the shader drops what does not show.
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
    this.mesh.geometry.instanceCount = 0;
    scene.add(this.mesh);
  }

  /** Lights drawn now, for the console and the checks. */
  get stats(): { slots: number; lit: number; isLaying: boolean; fill: number[] } {
    const fill = this.uniforms.fill.value;
    return {
      slots: this.mesh.geometry.instanceCount,
      lit: this.uniforms.lit.value.x,
      isLaying: this.laying,
      fill: [fill.x, fill.y],
    };
  }

  /** Shown or not, whatever the hour (the checks' A/B in one page). */
  setShown(on: boolean): void {
    this.isShown = on;
  }

  /** Drawn once with nothing lit while the loading screen builds the pipelines. */
  setPrewarm(on: boolean): void {
    const isNeeded = on && !this.deps.isOff;
    this.isPrewarming = isNeeded;
    this.mesh.visible = isNeeded;
    const isEmpty = this.mesh.geometry.instanceCount === 0;
    if (isNeeded && isEmpty) this.mesh.geometry.instanceCount = 1;
    if (!on && this.laid === null) this.mesh.geometry.instanceCount = 0;
  }

  setFrame(frame: LocalFrame): void {
    this.frame = frame;
    this.place();
  }

  /** Per frame: the game's step (s), the player's place (local and geodetic) and the environment. */
  update(dt: number, player: { x: number; z: number }, lat: number, lon: number, env: EnvLike): void {
    const setting = GRAPHICS.settings.farLights;
    const isOff = this.deps.isOff || setting === "off";
    const dark = darkness(env.nightFactor, env.isRaining());
    const lit = isOff
      ? 0
      : Math.min(
          1,
          Math.max(0, (dark - DARK_BAND.value.from) / (DARK_BAND.value.full - DARK_BAND.value.from)),
        );
    const u = this.uniforms;
    u.lit.value.x = lit;
    if (!this.isPrewarming) this.mesh.visible = lit > 0 && this.isShown && this.laid !== null;
    if (lit === 0) return;
    const reach = setting === "full" ? REACH_M.value.full : REACH_M.value.simple;
    // No farther than is laid out: a longer reach comes in with its slots.
    u.lit.value.y = Math.min(reach, this.laid?.reach ?? reach);
    u.player.value.set(player.x, player.z);
    this.stream(dt, env.shownNow());
    this.keepLaid(dt, lat, lon, reach);
  }

  /** The cars' pace and number at the hour; the phase is summed, so a change of pace moves nobody. */
  private stream(dt: number, now: Date): void {
    const hour = (((now.getTime() / 3_600_000 + 9) % 24) + 24) % 24;
    const u = this.uniforms;
    const street = streamAt(FLOW.street, hour);
    const expressway = streamAt(FLOW.expressway, hour);
    u.fill.value.set(street.fill, expressway.fill);
    for (const [flow, { mps }] of [street, expressway].entries())
      this.gone[flow] = (this.gone[flow] + (mps * dt) / SLOT_M.value) % CAR_CYCLE;
    const [s, x] = this.gone;
    u.phase.value.set(s % 1, Math.floor(s), x % 1, Math.floor(x));
  }

  /** Lay the slots out again where they are stale and the ground has come to rest. */
  private keepLaid(dt: number, lat: number, lon: number, reach: number): void {
    const stamp = this.deps.groundStamp();
    const isStill = stamp === this.stamp;
    this.stampAge = isStill ? this.stampAge + dt : 0;
    this.stamp = stamp;
    this.loading ??= this.load();
    const { paths, laid } = this;
    if (!paths || this.laying) return;
    const isAway = laid !== null && metresBetween(laid, { lat, lon }) > REBUILD_M;
    const isStale = laid === null || isAway || laid.stamp !== stamp || laid.reach !== reach;
    const isReady = this.stampAge >= GROUND_STILL_S;
    if (!isStale || !isReady) return;
    this.laying = true;
    void this.lay(paths, { lat, lon, stamp, reach })
      .catch((failure: unknown) => {
        // Not tried again: it would fail every frame the same way. What is laid stays.
        this.paths = null;
        warn("far_lights_failed", { error: String(failure) });
      })
      .finally(() => {
        this.laying = false;
      });
  }

  private async load(): Promise<void> {
    try {
      const res = await fetch(`${this.deps.base}data/farlights/roads.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const roads = readFarRoads((await res.json()) as FarRoadsFile);
      if (!roads) throw new Error("another version of the file");
      const streets = streetPaths(roads);
      const tiles = this.deps.decks ? await this.deps.decks() : null;
      // The decks first: should the buffer ever be short, a street goes without rather than they.
      this.paths = [...(tiles ? deckPaths(tiles, streets.length) : []), ...streets];
    } catch (failure) {
      warn("far_lights_failed", { error: String(failure) });
    }
  }

  private async lay(paths: LightPath[], at: NonNullable<FarLights["laid"]>): Promise<void> {
    const frame = this.frame;
    const isFull = at.reach > REACH_M.value.simple;
    const out = new Float32Array((isFull ? MAX_SLOTS.full : MAX_SLOTS.simple) * SLOT_FLOATS);
    const work = new FrameWork(LAYOUT_BUDGET_MS);
    const count = await work.run(
      slotSteps({
        paths,
        frame,
        centre: at,
        // Past the reach by what the player may go before the next layout.
        reach: at.reach + REBUILD_M,
        ground: this.deps.ground,
        ellipsoidal: this.deps.ellipsoidal,
        out,
      }),
    );
    this.show(out, count.slots, frame);
    this.laid = at;
    log("far_lights_laid", {
      ...count,
      reachM: at.reach,
      cpuMs: Math.round(work.cpuMs * 10) / 10,
      maxSliceMs: Math.round(work.maxSliceMs * 10) / 10,
    });
  }

  /** Put a finished layout on the mesh: the buffer grows when it must and is written over else. */
  private show(slots: Float32Array, count: number, frame: LocalFrame): void {
    const needed = count * SLOT_FLOATS;
    const isTooSmall = needed > this.buffer.array.length;
    if (isTooSmall) {
      // An eighth over, so the next places seldom need another. Why not MAX_SLOTS at once: 3.7 MB of
      // the GPU's that few places fill (the layout's own array is that long, but let go at once).
      this.buffer = slotBuffer(Math.ceil(count * 1.125));
      const old = this.mesh.geometry;
      this.mesh.geometry = slotGeometry(this.buffer);
      old.dispose();
    }
    (this.buffer.array as Float32Array).set(slots.subarray(0, needed));
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, needed);
    this.buffer.needsUpdate = true;
    this.mesh.geometry.instanceCount = count;
    this.laidIn = frame;
    this.place();
  }

  private place(): void {
    this.frame.transformFrom(this.laidIn, this.mesh.matrix);
    this.mesh.matrixWorldNeedsUpdate = true;
  }

  private material(): MeshBasicNodeMaterial {
    const m = new MeshBasicNodeMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    m.name = "far-lights";
    // Both sides in one pass: three would draw a transparent two-sided material twice (the quads face
    // the eye, but a mirror's camera turns them over).
    m.forceSinglePass = true;
    // The haze takes its share of the light in the shader (lightThrough) and adds none of its own.
    m.fog = false;
    const { clip, radiance, corner } = this.lights();
    m.vertexNode = clip;
    // A soft disc, 1 at the middle and 0 at the rim.
    const r2 = dot(corner, corner);
    const disc = saturate(r2.oneMinus());
    m.colorNode = radiance.mul(disc.mul(disc));
    return m;
  }

  /** The vertex stage (the plan's arithmetic, farLightsPlan.ts): where the quad's corner is and what it shines. */
  private lights(): { clip: Node<"vec4">; radiance: Node<"vec3">; corner: Node<"vec2"> } {
    const u = this.uniforms;
    const info = attribute<"vec4">("slotInfo", "vec4");
    const seed = info.x;
    const slot = info.y;
    const ends = info.z;
    const kind = info.w;
    const isExpressway = kind.greaterThan(EXPRESSWAY_KIND - 0.5);
    const raiseInFull = mod(kind, EXPRESSWAY_KIND);
    const isLastSlot = ends.greaterThan(ENDS.last - 0.5);
    const isFirstSlot = mod(ends, 2).greaterThan(0.5);
    const phase = select(isExpressway, u.phase.z, u.phase.x);
    const wraps = select(isExpressway, u.phase.w, u.phase.y);
    const fill = select(isExpressway, u.fill.y, u.fill.x);

    // Which car: whole numbers kept apart from the hash's multiplications, which are in uint.
    const car = mod(slot.sub(wraps).add(CAR_CYCLE), CAR_CYCLE);
    const number = seed.toUint().mul(CAR_CYCLE).add(car.add(0.5).toUint()).mul(3);
    const jitter = hash(number).mul(JITTER.value);
    const here = saturate(fill.sub(hash(number.add(1))).mul(FILL_STEEPNESS));
    const look = hash(number.add(2));

    // Where: along the lane's two pieces from the slot's start.
    const s = phase.add(jitter);
    const p0 = attribute<"vec3">("slotP0", "vec3");
    const p1 = attribute<"vec3">("slotP1", "vec3");
    const p2 = attribute<"vec3">("slotP2", "vec3");
    const isOnFirst = s.lessThan(1);
    const from = select(isOnFirst, p0, p1);
    const to = select(isOnFirst, p1, p2);
    const local = mix(from, to, fract(s));
    const way = normalize(modelWorldMatrix.mul(vec4(to.sub(from), 0)).xyz);
    const placed = modelWorldMatrix.mul(vec4(local, 1)).xyz;
    const fromPlayer = distance(placed.xz, u.player);
    // The far ground is raised over the low city by its own shader: up with it (farGround.ts).
    const raise = smoothstep(
      float(QUALITY.buildingLoadRadius),
      float(QUALITY.buildingLoadRadius + CARPET_RAMP),
      fromPlayer,
    ).mul(raiseInFull);
    const world = placed.add(vec3(0, raise, 0));

    // What it shows: the end towards the eye.
    const ray = world.sub(cameraPosition);
    const away = length(ray);
    const cos = dot(way, ray.div(max(away, 1e-3))).negate();
    const head = smoothstep(0, FACING_EDGE, cos);
    const tail = smoothstep(0, FACING_EDGE, cos.negate());
    const isHead = cos.greaterThan(0);
    const glare = GLARE_RADIUS.value;
    const radius = select(isHead, float(glare.head), float(glare.tail));
    // Halogen to LED, and one car brighter than the next.
    const lamps = LAMP_LOOK.value;
    const white = mix(vec3(...lamps.warm), vec3(...lamps.cool), look);
    const red = vec3(...lamps.red);
    const bright = LAMP_RADIANCE.value;
    const shine = white.mul(head.mul(bright.head)).add(red.mul(tail.mul(bright.tail)));

    // How much: in at the near end, out at the reach and at the lanes' ends, through the haze.
    // Near: from the player, whose AI cars it takes over from, and from the eye (a camera sent off).
    const near = min(fromPlayer, away);
    const nearFade = smoothstep(float(NEAR_FADE.value.from), float(NEAR_FADE.value.to), near);
    const farFade = smoothstep(u.lit.y.mul(FAR_FADE), u.lit.y, fromPlayer).oneMinus();
    const endFade = select(isFirstSlot, phase, float(1)).mul(select(isLastSlot, phase.oneMinus(), float(1)));
    const shown = here.mul(nearFade).mul(farFade).mul(endFade).mul(u.lit.x);

    // How big: never under a pixel or so, dimmed by what it was widened.
    const pull = PULL.value;
    const pulled = float(1).sub(
      max(float(pull.leastM), away.mul(pull.share)).div(max(away, pull.leastM * 2)),
    );
    const view = cameraViewMatrix.mul(vec4(cameraPosition.add(ray.mul(pulled)), 1)).xyz;
    const depth = max(view.z.negate(), 1e-3);
    // Pixels per metre at the pulled point, where the glare is as much smaller.
    const perMetre = cameraProjectionMatrix
      .mul(vec4(0, 1, 0, 0))
      .y.mul(screenSize.y)
      .mul(0.5)
      .div(depth);
    const px = radius.mul(pulled).mul(perMetre);
    const drawnPx = max(px, POINT.value.minPx);
    const dim = max(px.div(drawnPx), POINT.value.leastDim);
    // Nothing to show: no size, so no pixel is shaded.
    const isDrawn = shown.mul(head.add(tail)).greaterThan(LEAST_SHOWN);
    const size = select(isDrawn, drawnPx.div(perMetre), float(0));
    const corner = positionGeometry.xy;
    const clip = cameraProjectionMatrix.mul(vec4(view.add(vec3(corner.mul(size), 0)), 1));
    const variety = mix(float(lamps.dimmest), float(lamps.brightest), look);
    const radiance = varying(shine.mul(shown).mul(dim).mul(variety).mul(lightThrough(ray)));
    return { clip, radiance, corner: varying(vec2(corner)) };
  }
}

const metresBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
  Math.hypot((a.lat - b.lat) * 110_950, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/**
 * Static usage (the default), though it is written again at each layout. Why not DynamicDrawUsage:
 * three's renderer sends such a buffer to the GPU every frame, changed or not: 3 MB a frame, which
 * cost 1.3 ms on WebGPU and 3–6 ms on WebGL 2 (knowledge/far-lights.md).
 */
const slotBuffer = (slots: number): InstancedInterleavedBuffer =>
  new InstancedInterleavedBuffer(new Float32Array(slots * SLOT_FLOATS), SLOT_FLOATS, 1);

/** A quad, −1 … 1, and the slots as its instances. */
function slotGeometry(buffer: InstancedInterleavedBuffer): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  const corners = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  geometry.setAttribute("position", new BufferAttribute(corners, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  for (const [name, [offset, size]] of Object.entries(LAYOUT))
    geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
  return geometry;
}
