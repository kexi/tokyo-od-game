import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Vector4,
} from "../src/gpu";
import { program } from "../src/gpu/program";
import { UniformLayout } from "../src/gpu/shader";
import { BodyMesh, BodyPose, prepareBody, wearBody } from "../src/world/body";
import { createJoints } from "../src/world/human";

/** What the vertex shader does with a pose (body.ts bentPosition), in numbers. */
function bend(values: Vector4[], joint: number, share: number, p: Vector3): Vector3 {
  const [above, below, place, rest] = values.slice(joint * 4, joint * 4 + 4);
  const q = new Quaternion(
    above.x + (below.x - above.x) * share,
    above.y + (below.y - above.y) * share,
    above.z + (below.z - above.z) * share,
    above.w + (below.w - above.w) * share,
  );
  const length = Math.hypot(q.x, q.y, q.z, q.w);
  q.set(q.x / length, q.y / length, q.z / length, q.w / length);
  return p
    .clone()
    .sub(new Vector3(rest.x, rest.y, rest.z))
    .applyQuaternion(q)
    .add(new Vector3(place.x, place.y, place.z));
}

/** The same point carried by the joint's own node, as a rigid part hung from it. */
function carried(joint: Group, rest: Vector3, p: Vector3, root: Group): Vector3 {
  root.updateMatrixWorld(true);
  return p.clone().sub(rest).applyMatrix4(joint.matrixWorld);
}

const LEFT = 1;
function bentArm() {
  const j = createJoints();
  j.arms[LEFT].rotation.set(-0.9, 0.2, 0.3);
  j.forearms[LEFT].rotation.set(-1.4, 0, 0);
  return { ...j, pose: new BodyPose(j) };
}
const ELBOW_AT = new Vector3(0.185, 1.13, 0);

describe("a body bent by its joints (world/body.ts)", () => {
  it("leaves the skin where it was modelled while the joints are straight", () => {
    const pose = new BodyPose(createJoints());
    const p = new Vector3(0.2, 1.1, 0.03);
    for (let joint = 0; joint < 10; joint++)
      for (const share of [0, 0.4, 1])
        expect(bend(pose.update(), joint, share, p).distanceTo(p)).toBeLessThan(1e-9);
  });

  it("carries the skin past a joint exactly as the node hung there", () => {
    const { pose, body, forearms } = bentArm();
    const hand = new Vector3(0.18, 0.82, 0.01);
    const bent = bend(pose.update(), 2 + LEFT, 1, hand);
    expect(bent.distanceTo(carried(forearms[LEFT], ELBOW_AT, hand, body))).toBeLessThan(1e-9);
  });

  it("joins the upper arm's skin to the forearm's with no gap, whichever joint bends it", () => {
    const { pose } = bentArm();
    // Between the shoulder and the elbow all of the shoulder's turn is none of the elbow's.
    const p = new Vector3(0.22, 1.2, 0.02);
    const values = pose.update();
    expect(bend(values, LEFT, 1, p).distanceTo(bend(values, 2 + LEFT, 0, p))).toBeLessThan(1e-9);
  });

  it("keeps the limb's girth through the bend", () => {
    const { pose } = bentArm();
    const values = pose.update();
    const middle = new Vector3(values[14].x, values[14].y, values[14].z);
    for (const share of [0.25, 0.5, 0.75]) {
      const skin = bend(values, 2 + LEFT, share, new Vector3(0.185 + 0.043, 1.13, 0));
      expect(skin.distanceTo(middle)).toBeCloseTo(0.043, 6);
    }
  });

  it("works the pose out again when a joint turns, and a copy keeps the pose it was made in", () => {
    const j = createJoints();
    const pose = new BodyPose(j);
    const worn = new BodyMesh(new BufferGeometry(), new MeshStandardMaterial(), pose);
    const copy = worn.clone();
    const foot = new Vector3(0.095, 0.02, 0.1);
    j.shins[LEFT].rotation.x = 1;
    expect(bend(pose.update(), 6 + LEFT, 1, foot).distanceTo(foot)).toBeGreaterThan(0.2);
    expect(bend(copy.pose.update(), 6 + LEFT, 1, foot).distanceTo(foot)).toBeLessThan(1e-9);
  });

  it("gives the hands a material of their own: the head shares theirs and does not bend", () => {
    const skin = new MeshStandardMaterial();
    const geometry = new BufferGeometry();
    for (const [name, size] of [
      ["position", 3],
      ["normal", 3],
      ["uv", 2],
      ["uv1", 2],
    ] as const)
      geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * size), size));
    const template = new Mesh(geometry, skin);
    prepareBody(template);
    const body = new Group();
    wearBody(template, body, new BodyPose(createJoints()));
    const worn = body.children[0] as BodyMesh;
    expect(skin.positionNode).toBeNull();
    // Drawn and in the shadow map it stands the same way: both passes read the joints.
    for (const kind of ["mesh", "shadow"] as const) {
      const { code, names } = program(
        worn,
        worn.material as MeshStandardMaterial,
        kind,
        null,
        false,
        new UniformLayout(),
      );
      expect(names, kind).toContain("uv1");
      expect(code, kind).toContain("cross(");
    }
  });
});

/** The node names of a .glb with their materials' count. */
function bodiesOf(file: string) {
  const bytes = readFileSync(join(import.meta.dirname, "../public/models", file));
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")) as {
    nodes: Array<{ name: string; mesh?: number }>;
    meshes: Array<{ primitives: Array<{ attributes: Record<string, number> }> }>;
    accessors: Array<{ max?: number[]; min?: number[]; count: number }>;
  };
}

describe("the bodies in the models", () => {
  it.each(["human.glb", "police.glb", "police_rider.glb"])("say in %s how every vertex bends", (file) => {
    const json = bodiesOf(file);
    const bodies = json.nodes.filter((n) => /^(Upper|Lower)/.test(n.name) && !/Arm/.test(n.name));
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    for (const n of bodies)
      for (const p of json.meshes[n.mesh!].primitives)
        expect(p.attributes, n.name).toHaveProperty("TEXCOORD_1");
  });
});
