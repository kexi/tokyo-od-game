import {
  type Node,
  NoBlending,
  NodeMaterial,
  NoColorSpace,
  QuadMesh,
  RenderTarget,
  type Texture,
  type WebGPURenderer,
} from "../gpu";
import {
  clamp,
  dot,
  float,
  Fn,
  log2,
  max,
  screenSize,
  screenUV,
  texture,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS } from "../device";
import { warn } from "../log";
import type { FrameReader } from "../render/frame";

/**
 * 明るさの自動調整 (auto exposure): the picture's exposure follows how bright the street in it is, as a
 * camera's does, so that a street in the shade of its buildings is not left dark (AGENTS.md 画質の目標).
 *
 * The exposure for the hour and the weather stays skyLight.ts's; this moves it by some stops. The street
 * (without the car's interior) is read as a small picture of log luminance, and what comes back from
 * the GPU a few frames later is averaged here, without its darkest and brightest parts: the sky and the
 * lamps are not what the eye wants to see into. Nothing feeds back: what is measured is the light before
 * the exposure.
 *
 * By day only. The night's pictures were set lamp by lamp, and a dark street is right there.
 */

/** The picture read: its size, and the taps across a pixel of it, each way. */
const WIDTH = 32;
const HEIGHT = 18;
const TAPS = 4;
/** log2 of the luminance is stored as 0–1 from here, over this many stops. */
const DARKEST = -12;
const STOPS = 20;
/** The shares of the pixels left out, the darkest and the brightest (the sky). */
const DARK_SHARE = 0.1;
const BRIGHT_SHARE = 0.35;
/**
 * How bright the street is to come out (exposed luminance): between the two the exposure stays as it
 * is. Look values: a sunny open street's own at the bright end; the dark end so that a street in the
 * shade comes out about as bright as it did before the bounce light took the sky off it. (One key of
 * 0.14 lifted shaded streets of 丸の内 a quarter above that, and a rainy day lost its gloom.)
 */
export const DARK_KEY = 0.095;
export const BRIGHT_KEY = 0.14;
/** How much of the difference is made up: all of it would make every street alike. Look value. */
const FOLLOWS = 0.6;
/**
 * The exposure moves by no more than this many stops, down and up. At +1.2 the unlit lamps of a signal
 * against the evening sky turned brown and its red stood out less, and a rainy day lost its gloom.
 */
export const LEAST_STOPS = -0.35;
export const MOST_STOPS = 1;
/** How fast it moves (s, to 63 %): the eye takes a glare quickly and the dark slowly. */
const DOWN_S = 0.5;
const UP_S = 1.4;
// At low readback rates the short history would include an old street. In that case let
// the existing exposure adaptation alone follow the new picture.
const MAX_READING_GAP_S = 0.1;

// The reduction runs synchronously when the GPU readback completes. No per-picture allocation.
const bins = new Uint32Array(256);

/** The street's luminance from its picture's bytes (red: the log of it), without its extremes; null for none. */
export function streetLuminance(bytes: Uint8Array): number | null {
  const count = Math.ceil(bytes.length / 4);
  const empty = count === 0;
  if (empty) return null;
  bins.fill(0);
  for (let i = 0; i < bytes.length; i += 4) bins[bytes[i]!]++;
  const first = Math.floor(count * DARK_SHARE);
  const end = Math.ceil(count * (1 - BRIGHT_SHARE));
  // Only the overlap with [first, end) counts, even when many pixels share a boundary value.
  let rank = 0,
    sum = 0;
  for (let v = 0; v < bins.length && rank < end; v++) {
    const next = rank + bins[v]!;
    const kept = Math.max(0, Math.min(next, end) - Math.max(rank, first));
    sum += kept * v;
    rank = next;
  }
  const mean = sum / (end - first);
  return 2 ** ((mean / 255) * STOPS + DARKEST);
}

/** The stops to add to the exposure `base` for a street of this luminance; `day`: 1 by day, 0 at night. */
export function stopsFor(luminance: number, base: number, day: number): number {
  const shown = Math.max(luminance * base, 1e-6);
  const key = Math.min(Math.max(shown, DARK_KEY), BRIGHT_KEY);
  const apart = Math.log2(key / shown) * FOLLOWS;
  return Math.min(Math.max(apart, LEAST_STOPS), MOST_STOPS) * day;
}

export class AutoExposure implements FrameReader {
  readonly name = "auto-exposure";
  private readonly target = new RenderTarget(WIDTH, HEIGHT, { depthBuffer: false });
  private readonly frame = texture(this.target.texture);
  private readonly quad: QuadMesh;
  private pending: "idle" | "reading" | "discard" = "idle";
  private readonly recent = new Float64Array(3);
  private sinceReading = 0;
  private luminance: number | null = null;
  private stops: number | null = null;

  constructor(private readonly renderer: WebGPURenderer) {
    this.target.texture.colorSpace = NoColorSpace;
    const m = new NodeMaterial();
    m.name = "auto-exposure";
    m.fragmentNode = this.build();
    m.blending = NoBlending;
    m.depthTest = false;
    m.depthWrite = false;
    m.fog = false;
    this.quad = new QuadMesh(m);
  }

  isActive(): boolean {
    return GRAPHICS.settings.autoExposure !== "off";
  }

  /** The stops to add this frame, `dt` seconds after the last. */
  update(dt: number, base: number, day: number): number {
    if (!this.isActive()) {
      const inFlight = this.pending === "reading";
      if (inFlight) this.pending = "discard";
      this.stops = this.luminance = null;
      return 0;
    }
    this.sinceReading += dt;
    if (this.luminance === null) return 0;
    const wanted = stopsFor(this.luminance, base, day);
    // At once for the first picture: a game does not start with the eyes adapting.
    if (this.stops === null) this.stops = wanted;
    const share = 1 - Math.exp(-dt / (wanted < this.stops ? DOWN_S : UP_S));
    this.stops += (wanted - this.stops) * share;
    return this.stops;
  }

  /** The current reading, for tests and the console. */
  get state(): { luminance: number | null; stops: number | null } {
    return { luminance: this.luminance, stops: this.stops };
  }

  async precompile(): Promise<void> {
    this.renderer.setRenderTarget(this.target);
    await this.renderer.compileAsync(this.quad, this.quad.camera);
  }

  /** The street, unless a reading is still on its way. */
  read(street: Texture): void {
    const busy = this.pending !== "idle";
    if (busy) return;
    const r = this.renderer;
    this.frame.value = street;
    r.setRenderTarget(this.target);
    this.quad.render(r);
    this.pending = "reading";
    r.readRenderTargetPixelsAsync(this.target, 0, 0, WIDTH, HEIGHT)
      .then((bytes) => {
        const discard = this.pending === "discard" || !this.isActive();
        if (discard) return;
        const sample = streetLuminance(bytes as Uint8Array);
        const valid = sample !== null;
        if (valid) this.record(sample);
      })
      .catch((error: unknown) => warn("auto_exposure_read_failed", { error: String(error) }))
      .finally(() => {
        this.pending = "idle";
      });
  }

  /** Reusing a glare for several frames would let it through the filter and the faster downward
   * adaptation would keep the street dim. Advance this history only on completed readings. */
  private record(sample: number): void {
    const fresh = this.luminance === null || this.sinceReading > MAX_READING_GAP_S;
    if (fresh) this.recent.fill(sample);
    const [a, b, c] = this.recent;
    // Keep the middle two of four. Their geometric mean is their mean in stops. A single
    // flash drops out and alternating bright/dark readings have a stable midpoint.
    const left = Math.max(Math.min(a, b), Math.min(c, sample));
    const right = Math.min(Math.max(a, b), Math.max(c, sample));
    this.luminance = Math.sqrt(left * right);
    this.recent[0] = b;
    this.recent[1] = c;
    this.recent[2] = sample;
    this.sinceReading = 0;
  }

  /** The mean of the log luminance over each pixel's part of the street. */
  private build(): Node<"vec4"> {
    return Fn(() => {
      const corner = screenUV.sub(vec2(0.5, 0.5).div(screenSize));
      const step = vec2(1, 1).div(screenSize.mul(TAPS));
      const sum = float(0).toVar();
      for (let y = 0; y < TAPS; y++)
        for (let x = 0; x < TAPS; x++) {
          const at = corner.add(step.mul(vec2(x + 0.5, y + 0.5)));
          const light = this.frame.sample(at).level(float(0)).rgb;
          sum.addAssign(log2(max(dot(light, vec3(0.2126, 0.7152, 0.0722)), 2 ** DARKEST)));
        }
      const v = clamp(
        sum
          .div(TAPS * TAPS)
          .sub(DARKEST)
          .div(STOPS),
        0,
        1,
      );
      return vec4(v, v, v, 1);
    })() as Node<"vec4">;
  }
}
