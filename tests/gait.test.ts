import { describe, expect, it } from "vitest";
import { Group, Vector3 } from "../src/gpu";
import { phasePerMetre, runShare, strideLength } from "../src/world/gait";
import { animateHuman, createJoints, type HumanModel, UMBRELLA } from "../src/world/human";

/** A person's joints without the clothes (no glb loader in Node). */
function figure(height = 1): HumanModel {
  const joints = createJoints();
  const root = new Group();
  root.add(joints.body);
  root.scale.setScalar(height);
  return { root, ...joints, umbrella: new Group() };
}

/** The heel's and the ball's points on the sole of foot `k`, in the world. */
function sole(h: HumanModel, k: 0 | 1): { heel: Vector3; ball: Vector3 } {
  h.root.updateMatrixWorld(true);
  const at = (z: number) => new Vector3(0, -0.085, z).applyMatrix4(h.feet![k].matrixWorld);
  return { heel: at(-0.077), ball: at(0.1) };
}

/** Walks `h` on at `speed`, calling `see` every hundredth of a stride. */
function walk(h: HumanModel, speed: number, strides: number, see: (step: number) => void): void {
  const step = strideLength(speed) / 100;
  let phase = 0;
  for (let i = 0; i < strides * 100; i++) {
    phase += step * phasePerMetre(speed);
    h.root.position.z += step;
    animateHuman(h, phase, speed, false);
    see(i);
  }
}

describe("walking and running (world/gait.ts)", () => {
  it.each([0.6, 1.3, 1.6, 2.5, 4])("puts no foot through the ground or up in the air at %s m/s", (speed) => {
    const h = figure();
    let lowest = Infinity;
    let highest = 0;
    walk(h, speed, 2, () => {
      const points = [0, 1].flatMap((k) => Object.values(sole(h, k as 0 | 1)));
      const low = Math.min(...points.map((p) => p.y));
      lowest = Math.min(lowest, low);
      highest = Math.max(highest, low);
    });
    // The leg's last centimetre is given up gradually (gait.ts EASE), and a runner is off the ground
    // between steps.
    expect(lowest).toBeGreaterThan(-0.012);
    expect(highest).toBeLessThan(0.025 + 0.16 * runShare(speed));
  });

  it.each([0.6, 1.3, 1.6])("keeps the standing foot still on the ground at %s m/s", (speed) => {
    const h = figure();
    // The middle of a stance: the sole flat, the leg over it.
    let flat = 0;
    let worst = 0;
    let before: Vector3 | null = null;
    walk(h, speed, 2, () => {
      const { heel, ball } = sole(h, 0);
      const isFlat = Math.max(Math.abs(heel.y), Math.abs(ball.y)) < 0.004;
      if (isFlat && before) worst = Math.max(worst, Math.abs(ball.z - before.z));
      before = isFlat ? ball : null;
      flat += Number(isFlat);
    });
    expect(flat).toBeGreaterThan(30);
    expect(worst).toBeLessThan(0.0025);
  });

  it("keeps a tall and a short person's feet still too", () => {
    for (const height of [0.88, 1.08]) {
      const h = figure(height);
      let worst = 0;
      let before: Vector3 | null = null;
      walk(h, 1.3, 1, () => {
        const { heel, ball } = sole(h, 0);
        const isFlat = Math.max(Math.abs(heel.y), Math.abs(ball.y)) < 0.004;
        if (isFlat && before) worst = Math.max(worst, Math.abs(ball.z - before.z));
        before = isFlat ? ball : null;
      });
      expect(worst, `${height}`).toBeLessThan(0.0025);
    }
  });

  it.each([1.3, 4])("turns no joint in a jerk at %s m/s", (speed) => {
    const h = figure();
    const joints = () =>
      [...h.legs, ...h.shins, ...h.feet!, ...h.arms, ...h.forearms].map((o) => o.rotation.x);
    let before = joints();
    walk(h, speed, 2, (i) => {
      const now = joints();
      // From a stand the walk is taken up over ten frames; then no joint turns 14° in 1 % of a stride.
      if (i > 12) for (const [k, a] of now.entries()) expect(Math.abs(a - before[k])).toBeLessThan(0.25);
      before = now;
    });
  });

  it("goes from a walk to a stand through the stance between, not at once", () => {
    const h = figure();
    walk(h, 1.3, 1, () => {});
    const phase = Math.PI / 2;
    animateHuman(h, phase, 1.3, false);
    const walking = h.legs[0].rotation.x;
    animateHuman(h, phase, 0, false);
    const first = h.legs[0].rotation.x;
    for (let i = 0; i < 12; i++) animateHuman(h, phase, 0, false);
    expect(Math.abs(first)).toBeGreaterThan(Math.abs(walking) * 0.8);
    expect(Math.abs(h.legs[0].rotation.x)).toBeLessThan(1e-9);
    expect(h.body.position.length()).toBeLessThan(1e-9);
  });
});

describe("an umbrella (world/human.ts)", () => {
  it("stays in the hand, its canopy over the head, through a stride", () => {
    const h = { ...figure(), splay: 0.06 };
    h.umbrella.position.copy(UMBRELLA.at);
    h.umbrella.rotation.copy(UMBRELLA.lean);
    h.body.add(h.umbrella);
    for (let phase = 0; phase < 6.3; phase += 0.7) {
      animateHuman(h, phase, 1.3, true);
      h.root.updateMatrixWorld(true);
      const hand = new Vector3(0, -0.315, 0).applyMatrix4(h.forearms[0].matrixWorld);
      const grip = new Vector3(0, 1.43, 0).applyMatrix4(h.umbrella.matrixWorld);
      expect(hand.distanceTo(grip)).toBeLessThan(0.035);
      const hub = new Vector3(0, 2.1, 0).applyMatrix4(h.umbrella.matrixWorld);
      expect(Math.hypot(hub.x, hub.z)).toBeLessThan(0.2);
      expect(hub.y).toBeGreaterThan(1.9);
    }
  });
});
