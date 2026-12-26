import type { VehicleSpec } from "./masses";
import rules from "./vehicleRules.json";

/**
 * A held brake selects reverse after a stop. A driving program can request
 * the brake alone (true) or reverse for a planned manoeuvre (false).
 */
export type DriveInput = {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  brakeOnly?: boolean;
};

export const MAX_STEER = rules.maxSteer;
export const WHEELBASE = rules.wheelbase;
// The game's off-throttle slowing (engine braking and rolling), kept as it was tuned: a linear
// damping of the chassis and a light brake on all wheels. On the throttle the engine force makes
// up the damping, so the car accelerates by its power and the real air drag (see driveForce).
export const LINEAR_DAMPING = rules.linearDamping;
const ROLLING = rules.rolling; // m/s², the light brake with no pedal
/** Steering lock at a speed (m/s): less at speed keeps highway driving stable. */
export const steerLimit = (speed: number) => MAX_STEER / (1 + Math.abs(speed) / rules.steerSpeed);
const G = rules.gravity;
const DRIVELINE = rules.driveline; // share of the power that reaches the road (assumed)
// Below this the drive is limited by torque and grip rather than power (assumed: first gear's
// full power comes in around 36 km/h).
const POWER_FROM = rules.powerFrom;
const AIR = rules.airDensity; // kg/m³
const REVERSE_ACCEL = rules.reverseAccel; // m/s², reverse gear at full pedal
const HANDBRAKE = 1.5; // rear wheel force relative to the service brake
// Gameplay tuning: with snow the same traction budget must constrain launch, cornering
// and braking. Avoid counting wet grip a second time if the weather changes mid-frame.
const SNOW_GRIP_LOSS = 0.48;
const TOP_SPEED = rules.topSpeedKmh / 3.6; // m/s — Tokyo streets, not a racetrack
const FADE = rules.powerFade; // the engine fades out over the last 15 % below top speed

/**
 * Engine force (N, all driven wheels) at full throttle and a forward speed: grip-limited at a launch,
 * power-limited from POWER_FROM on, less the air drag; plus what makes up the chassis' damping.
 */
export function driveForce(spec: VehicleSpec, kg: number, speed: number, grip = 1): number {
  const v = Math.max(0, speed);
  const traction = spec.launchG * G * kg * grip;
  const power = (spec.powerKw * 1000 * DRIVELINE) / Math.max(v, POWER_FROM);
  const drag = 0.5 * AIR * spec.cdA * v * v;
  const fade = Math.min(1, Math.max(0, (TOP_SPEED - v) / (TOP_SPEED * FADE)));
  return Math.max(0, Math.min(traction, power) - drag) * fade + kg * LINEAR_DAMPING * v;
}

/** Shared by a dynamic chassis and the same car outside the loaded ground. */
export class DriveControls {
  private held = 0;
  reversing = false;
  braking = false;
  steer = 0;
  grip = 1;
  /** Net engine force at the driven axle (N), brake deceleration per axle (m/s²). */
  force = 0;
  frontBrake = 0;
  rearBrake = 0;

  reset(): void {
    this.held = this.steer = this.force = this.frontBrake = this.rearBrake = 0;
    this.reversing = this.braking = false;
  }

  update(
    input: DriveInput,
    dt: number,
    spec: VehicleSpec,
    kg: number,
    v: number,
    still: boolean,
    wetness: number,
    snowCover = 0,
  ): void {
    const { throttle, brake, handbrake, brakeOnly } = input;
    const wetLoss = rules.wetGripLoss * Math.min(1, Math.max(0, wetness));
    const snowLoss = SNOW_GRIP_LOSS * Math.min(1, Math.max(0, snowCover));
    this.grip = 1 - Math.max(wetLoss, snowLoss);
    const canReverse = throttle === 0 && !handbrake && !brakeOnly;
    const heldAtRest = canReverse && still && brake > 0.1;
    this.held = heldAtRest ? Math.min(rules.reverseDelay, this.held + dt) : 0;
    // A car pushed backwards has not selected reverse. Automatic recovery
    // already stops before changing direction and may pulse the pedal.
    const request = brakeOnly === false && brake > 0 && v <= 0.05;
    const keepReverse = this.reversing && (brake > 0 || v < -0.01);
    this.reversing = canReverse && (request || keepReverse || this.held >= rules.reverseDelay);
    const backing = this.reversing && brake > 0;
    const againstReverse = throttle > 0 && v < -0.05;
    this.braking = handbrake || (brake > 0 && !backing) || againstReverse;
    const drive = throttle > 0 && !this.braking;
    const reverse = Math.max(0, Math.min(REVERSE_ACCEL * brake, (rules.reverseSpeed + v) / dt));
    this.force = backing ? -kg * reverse : drive ? throttle * driveForce(spec, kg, v, this.grip) : 0;

    // Body damping already contributes to deceleration. Leave room for a
    // steering response when a driver brakes hard into a bend.
    const traction = rules.dryGrip * this.grip;
    const damping = LINEAR_DAMPING * Math.abs(v);
    const wheel = input.steer * steerLimit(v);
    const lateral = Math.min(traction * 0.45, (Math.abs(Math.tan(wheel)) * v * v) / WHEELBASE);
    const available = Math.sqrt(Math.max(0, traction * traction - lateral * lateral));
    const budget = Math.max(0, available - damping);
    const pedal = Math.min(spec.brake * this.grip, budget);
    const rolling = throttle === 0 && brake === 0 ? ROLLING : 0;
    const demand = againstReverse ? Math.max(throttle, brake) : brake;
    this.frontBrake = backing ? 0 : Math.min(budget, Math.max(rolling, pedal * demand));
    const rear = handbrake ? Math.max(this.frontBrake, pedal * HANDBRAKE) : this.frontBrake;
    this.rearBrake = Math.min(2 * budget - this.frontBrake, rear);

    const longitudinal = Math.abs(this.force / kg) - damping - (this.frontBrake + this.rearBrake) / 2;
    const corner = Math.sqrt(Math.max(0, traction * traction - longitudinal * longitudinal));
    const speed = Math.abs(v) + Math.max(0, longitudinal * dt);
    const lock = Math.atan2(corner * WHEELBASE, speed * speed);
    const target = Math.min(lock, Math.max(-lock, wheel));
    // The road wheels follow the driver's wheel at steerResponse (/s): the same rule as the Mac
    // version's Vehicle.cpp reads from vehicleRules.json.
    const angle = this.steer + (target - this.steer) * (1 - Math.exp(-rules.steerResponse * dt));
    this.steer = Math.min(lock, Math.max(-lock, angle));
  }
}
