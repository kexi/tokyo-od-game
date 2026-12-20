import { Vector2, type Node, type TextureNode } from "../gpu";
import { float, length, screenUV, smoothstep, uniform, vec2, vec4 } from "../gpu/shader";
import type { StreetPass } from "../render/frame";

/**
 * ブラー: the speed and the turn blurred, as the eye and a camera see them. A street pass of the
 * frame (render/frame.ts): it smears the street as the main camera drew it, before the wiper arms
 * and the interior are drawn over it, so the dashboard moving with the eye stays sharp.
 * - Speed: each pixel is averaged along the line to the vanishing point ahead, more the farther it
 *   is from it and the faster the car, so the road rushes past at the edges and stays sharp ahead.
 * - Turning: a sideways smear in proportion to how fast the view swings.
 * Why not a velocity buffer (true per-object motion blur): it needs every material to write motion
 * vectors; why not an afterimage (frame feedback): it trails the whole frame and reads as lag
 * rather than speed. The frame is linear HDR here, so a street light smears into a bright streak.
 */
export type BlurLevel = "strong" | "light" | "off";

export const STRENGTH: Record<BlurLevel, number> = { strong: 1, light: 0.55, off: 0 };
export const TAPS = 10;
/** Below this speed nothing smears toward the vanishing point (km/h)… */
export const FROM_KMH = 40;
/** …and this many km/h above it the smear is full. */
export const RAMP_KMH = 100;
/** The smear grows as the ramp to this power (gently at first)… */
export const RADIAL_CURVE = 1.3;
/** …up to this share of the way to the vanishing point (at strong). */
export const RADIAL_MAX = 0.13;
/** How fast the swing follows the view's turn (1/s): a time constant of 1/8 s. */
export const SWING_FOLLOW = 8;
/** The sideways smear per rad/s of the view's turn (screen uv)… */
export const SWING_PER_RAD = 0.012;
/** …held within this either way (at strong). */
export const SWING_MAX = 0.03;
/** Below both of these nothing is drawn (the pass is skipped). */
export const STILL_RADIAL = 0.002;
export const STILL_SWING = 0.0015;
/** The radial smear's share when the vanishing point is out of the view (around the centre instead). */
export const OFF_VIEW_RADIAL = 0.4;
/** Sharp within this distance of the vanishing point, full from this one (aspect-corrected uv). */
export const SHARP_WITHIN = 0.12;
export const FULL_FROM = 0.62;
/** The vanishing point: this far ahead of the car, this high above it (m)… */
export const AHEAD_M = 300;
export const AHEAD_UP_M = 1;
/** …and in the view while within this of the picture's centre in NDC (a little past the edges). */
export const IN_VIEW_NDC = 1.2;

export type BlurView = {
  /** The car's speed. */
  kmh: number;
  /** The vanishing point ahead in screen uv (origin top left), null when it is behind the view. */
  focus: Vector2 | null;
  /** How fast the view turns (rad/s). */
  yawRate: number;
  dt: number;
  /** Whether to blur at all this frame (in the car, not on a phone). */
  isOn: boolean;
};

export class MotionBlur implements StreetPass {
  readonly name = "motion-blur";
  level: BlurLevel = "light";
  private readonly focus = uniform(new Vector2(0.5, 0.5));
  private readonly radial = uniform(0);
  private readonly swing = uniform(new Vector2());
  private readonly aspect = uniform(1);
  private swingSmoothed = 0;
  private isOn = false;

  /** The view this frame (before the frame is drawn). */
  update(view: BlurView, width: number, height: number): void {
    const strength = STRENGTH[this.level];
    const speed = Math.max(0, Math.min(1, (Math.abs(view.kmh) - FROM_KMH) / RAMP_KMH));
    this.swingSmoothed += (view.yawRate - this.swingSmoothed) * Math.min(1, view.dt * SWING_FOLLOW);
    const swing = Math.max(-SWING_MAX, Math.min(SWING_MAX, this.swingSmoothed * SWING_PER_RAD)) * strength;
    const radial = Math.pow(speed, RADIAL_CURVE) * RADIAL_MAX * strength;
    const isStill = radial < STILL_RADIAL && Math.abs(swing) < STILL_SWING;
    this.isOn = view.isOn && !isStill;
    if (!this.isOn) return;
    this.focus.value.copy(view.focus ?? new Vector2(0.5, 0.5));
    this.radial.value = view.focus ? radial : radial * OFF_VIEW_RADIAL;
    this.swing.value.set(swing, 0);
    this.aspect.value = width / Math.max(1, height);
  }

  /** No blur until the next update (views that do not blur: the loading screen, a replay). */
  stop(): void {
    this.isOn = false;
  }

  isActive(): boolean {
    return this.isOn;
  }

  build(street: TextureNode): Node<"vec4"> {
    const toFocus = this.focus.sub(screenUV);
    // Sharp around the focus, full at the edges (aspect-corrected distance).
    const far = smoothstep(SHARP_WITHIN, FULL_FROM, length(toFocus.mul(vec2(this.aspect, 1))));
    const step = toFocus.mul(this.radial).mul(far).add(this.swing).div(TAPS);
    // How: the taps unrolled at build time, nearer ones weighted more (a tail behind each pixel).
    let sum: Node<"vec4"> = vec4(0, 0, 0, 0);
    let weights = 0;
    for (let i = 0; i < TAPS; i++) {
      const w = 1 - i / TAPS;
      sum = sum.add(street.sample(screenUV.add(step.mul(float(i)))).mul(w));
      weights += w;
    }
    return sum.div(weights);
  }
}
