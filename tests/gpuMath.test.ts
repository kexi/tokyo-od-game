import { describe, expect, it } from "vitest";
import { Color, Euler, Frustum, Matrix3, Matrix4, Quaternion, Ray, Sphere, Vector3 } from "../src/gpu/math";

const closeMatrices = (a: Matrix4, b: Matrix4) => {
  for (let i = 0; i < 16; i++) expect(a.elements[i]).toBeCloseTo(b.elements[i], 9);
};

describe("camera projections and visibility", () => {
  const near = 0.5,
    far = 40000;
  for (const [name, matrix] of [
    ["perspective", new Matrix4().makePerspective(-0.5, 0.5, 0.5, -0.5, near, far)],
    ["orthographic", new Matrix4().makeOrthographic(-8, 8, 8, -8, near, far)],
  ] as const) {
    it(`maps ${name} camera depth to 1 at near and 0 at far`, () => {
      const depth = (distance: number) => new Vector3(0, 0, -distance).applyMatrix4(matrix).z;
      expect(depth(near)).toBeCloseTo(1, 12);
      expect(depth(far)).toBeCloseTo(0, 12);
      expect(depth(near)).toBeGreaterThan(depth(1));
      expect(depth(1)).toBeGreaterThan(depth(far));
      closeMatrices(matrix.clone().multiply(matrix.clone().invert()), new Matrix4());
    });
    it(`culls both sides of the ${name} depth interval but keeps touching spheres`, () => {
      const f = new Frustum().setFromProjectionMatrix(matrix);
      const visible = (distance: number) => f.intersectsSphere(new Sphere(new Vector3(0, 0, -distance), 0.1));
      expect(visible(near - 0.11)).toBe(false);
      expect(visible(near - 0.09)).toBe(true);
      expect(visible(far + 0.09)).toBe(true);
      expect(visible(far + 0.11)).toBe(false);
    });
  }
});

describe("scene and model transforms", () => {
  it("preserves a mirrored model with nonuniform scale through decomposition", () => {
    const q = new Quaternion().setFromEuler(new Euler(0.1, 2.8, -0.2, "YXZ"));
    const m = new Matrix4().compose(new Vector3(100, -60, 30), q, new Vector3(-1, 2, 3));
    const translation = new Vector3(),
      rotation = new Quaternion(),
      scale = new Vector3();
    m.decompose(translation, rotation, scale);
    closeMatrices(new Matrix4().compose(translation, rotation, scale), m);
    closeMatrices(m.clone().premultiply(m.clone().invert()), new Matrix4());
    expect(m.determinant()).toBeCloseTo(-6, 12);
    const normal = new Vector3(1, 0, 1).applyNormalMatrix(new Matrix3().getNormalMatrix(m));
    const tangent = new Vector3(1, 0, -1).transformDirection(m);
    expect(tangent.dot(normal)).toBeCloseTo(0, 12);
  });
  it("inverts a combined projection and view matrix in place", () => {
    const eye = new Vector3(80, -120, 250);
    const view = new Matrix4()
      .lookAt(eye, new Vector3(-10, 2, -3), new Vector3(0, 1, 0))
      .setPosition(eye)
      .invert();
    const viewProjection = new Matrix4().makePerspective(-2, 3, 2, -1, 1, 1500).multiply(view);
    closeMatrices(viewProjection.clone().invert().multiply(viewProjection), new Matrix4());
  });
  it("keeps model rotations at half turns and gimbal lock in both Euler orders", () => {
    for (const order of ["XYZ", "YXZ"] as const) {
      for (const axis of [
        new Vector3(1, 0, 0),
        new Vector3(0, 1, 0),
        new Vector3(0, 0, 1),
        new Vector3(1, 2, 3).normalize(),
      ]) {
        const q = new Quaternion().setFromAxisAngle(axis, Math.PI);
        const recovered = new Quaternion().setFromRotationMatrix(new Matrix4().makeRotationFromQuaternion(q));
        expect(Math.abs(recovered.dot(q))).toBeCloseTo(1, 12);
      }
      for (const angle of [0.7, -2.5, Math.PI / 2, -Math.PI / 2]) {
        const e = order === "XYZ" ? new Euler(0.8, angle, -1, order) : new Euler(angle, 0.8, -1, order);
        const q = new Quaternion().setFromEuler(e);
        const recovered = new Quaternion().setFromEuler(new Euler().setFromQuaternion(q, order));
        expect(Math.abs(recovered.dot(q))).toBeCloseTo(1, 12);
      }
    }
  });
  it("handles opposite directions without choosing an axis parallel to them", () => {
    for (const from of [new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0)]) {
      const to = from.clone().negate();
      const q = new Quaternion().setFromUnitVectors(from, to);
      expect(from.applyQuaternion(q).distanceTo(to)).toBeCloseTo(0, 12);
    }
  });
  it("picks the front of a triangle and skips back-facing or behind-eye triangles", () => {
    const a = new Vector3(-1, -1, -1),
      b = new Vector3(1, -1, -1),
      c = new Vector3(0, 1, -1);
    const ray = new Ray();
    const out = new Vector3();
    expect(ray.intersectTriangle(a, b, c, true, out)).toEqual(new Vector3(0, 0, -1));
    expect(ray.intersectTriangle(b, a, c, true, out)).toBeNull();
    expect(ray.intersectTriangle(b, a, c, false, out)).toEqual(new Vector3(0, 0, -1));
    ray.direction.z = 1;
    expect(ray.intersectTriangle(a, b, c, false, out)).toBeNull();
  });
  it("round trips sRGB labels and retains unbounded linear radiance", () => {
    const c = new Color("#1f5fbf");
    expect(c.getHexString()).toBe("1f5fbf");
    expect(c.b).toBeCloseTo(0.521, 3);
    expect(new Color(2, 3, 4).clone().toArray()).toEqual([2, 3, 4]);
  });
});
