/**
 * How a person's legs move as they walk and run: the foot's path is given (the heel comes down, the sole lies
 * still on the ground, the heel rises over the ball of the foot, the leg swings through) and the hip
 * and knee follow from it. Why not angles from a curve, as it was: a curve that looks right slides the
 * foot over the ground, and the knee snaps where the curve has a corner.
 *
 * Lengths are figure.py's figure in metres (1.76 m tall), before the person's height.
 */
const THIGH = 0.42;
const SHIN = 0.355;
/** The knee stands this far ahead of the hip, the ankle this far behind the knee (straight legs). */
const KNEE_AHEAD = 0.012;
const ANKLE_BACK = 0.016;
export const HIP_HEIGHT = 0.86;
const ANKLE_HEIGHT = 0.085;
/** From the ankle to the heel and to the ball of the foot, along the sole. */
const HEEL = 0.077;
const BALL = 0.1;
/** The ground's point under a rising heel rolls on this much further, to the toes. */
const ROLL = 0.055;

const EASE = 0.012;

const TURN = 2 * Math.PI;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Metres from one step of a foot to its next at `speed` (m/s), for a person of the figure's height. */
export function strideLength(speed: number): number {
  return speed < 1.3 ? 0.72 + 0.41 * speed : Math.min(2.6, 1.253 + 0.42 * (speed - 1.3));
}

/** How far the phase (radians, a stride per 2π) goes on for each metre walked. */
export const phasePerMetre = (speed: number): number => TURN / strideLength(speed);

/** 0 walking … 1 running. */
export const runShare = (speed: number): number => clamp01((speed - 1.9) / 1.6);

/** A foot in the body's frame: the ankle, and the sole's pitch (toes up positive, radians). */
export type Foot = { ahead: number; up: number; pitch: number };
export type Leg = { thigh: number; shin: number; foot: number };

/** The share of a stride a foot is on the ground. */
const stanceOf = (run: number) => mix(0.61, 0.31, run);

/** The ankle over a sole pitched about its heel (toes up) or its ball (heel up), that point at `contact`. */
function pivoted(contact: number, pitch: number, out: Foot): Foot {
  const s = Math.sin(pitch);
  const c = Math.cos(pitch);
  const roll = pitch > 0 ? 0 : ROLL * smooth(0, 0.55, -pitch);
  const arm = pitch > 0 ? HEEL : -(BALL + roll);
  out.ahead = contact + roll + arm * c - ANKLE_HEIGHT * s;
  out.up = arm * s + ANKLE_HEIGHT * c;
  out.pitch = pitch;
  return out;
}

const lift: Foot = { ahead: 0, up: 0, pitch: 0 };
const land: Foot = { ahead: 0, up: 0, pitch: 0 };

/** Where the foot is at `t` of its stride (0: the heel comes down), the ground going back by `stride`. */
export function footAt(t: number, stride: number, run: number, out: Foot): Foot {
  const stance = stanceOf(run);
  // The sole lies under the hip before the middle of the stance.
  const under = stance * mix(0.42, 0.38, run);
  const landing = mix(0.3, 0.08, run);
  const leaving = mix(-0.88, -0.95, run);
  const onGround = (at: number, foot: Foot): Foot => {
    const flat = stride * (under - at);
    const down = landing * (1 - smooth(0, 0.16, at / stance));
    if (down > 0) return pivoted(flat - HEEL, down, foot);
    return pivoted(flat + BALL, leaving * smooth(0.56, 1.08, at / stance), foot);
  };
  if (t < stance) return onGround(t, out);
  const s = (t - stance) / (1 - stance);
  onGround(stance, lift);
  onGround(0, land);
  // Off the ground and on to it at the ground's own speed.
  const speed = -stride * (1 - stance);
  const s2 = s * s;
  const s3 = s2 * s;
  const from = 2 * s3 - 3 * s2 + 1;
  out.ahead = from * lift.ahead + (1 - from) * land.ahead + speed * (s3 - 2 * s2 + s) + speed * (s3 - s2);
  // The heel goes on up behind, then the foot passes low under the body.
  const kick = Math.sin(Math.PI * Math.min(1, s * mix(1.25, 1.1, run))) ** 2;
  out.up = mix(lift.up, land.up, smooth(0, 0.8, s)) + mix(0.05, 0.22, run) * kick;
  out.pitch = mix(lift.pitch, land.pitch, smooth(-0.05, 0.95, s));
  return out;
}

/** How far the hips are above (+) or below their height standing, at `t` of either leg's stride (a longer
 * one takes them lower). */
export function hipRise(t: number, run: number, stride: number): number {
  const beat = 2 * TURN * t;
  // Walking they are lowest with both feet down and highest over the standing leg; running, the
  // other way round: lowest over the bent leg, highest in the air.
  const walking = -0.018 - 0.0185 * Math.cos(beat - 0.3) - 0.1 * Math.max(0, stride - 1.2);
  const running = -0.05 - 0.03 * Math.cos(beat - 4.1);
  return mix(walking, running, run);
}

/** The joints that put the ankle at `foot` with the hip `rise` off its standing height. */
export function solveLeg(foot: Foot, rise: number, out: Leg): Leg {
  const a = Math.hypot(THIGH, KNEE_AHEAD);
  const b = Math.hypot(SHIN, ANKLE_BACK);
  const down = HIP_HEIGHT + rise - foot.up;
  // The last centimetre of a leg's length costs the knee ever more of its turn: it is given up
  // gradually, or the knee would snap straight.
  const spare = a + b - Math.hypot(foot.ahead, down);
  const kept = spare > EASE ? spare : EASE * Math.exp((spare - EASE) / EASE);
  const reach = Math.max(0.2, a + b - kept);
  const forward = Math.atan2(foot.ahead, down);
  const atHip = Math.acos(clamp01((a * a + reach * reach - b * b) / (2 * a * reach)));
  const knee = Math.PI - Math.acos(Math.max(-1, (a * a + b * b - reach * reach) / (2 * a * b)));
  // A positive turn takes a hanging limb back. The two small angles are the straight leg's own.
  out.thigh = -(forward + atHip) + Math.atan2(KNEE_AHEAD, THIGH);
  out.shin = knee - Math.atan2(KNEE_AHEAD, THIGH) - Math.atan2(ANKLE_BACK, SHIN);
  out.foot = -foot.pitch - out.thigh - out.shin;
  return out;
}
