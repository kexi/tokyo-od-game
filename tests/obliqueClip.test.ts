import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Plane, Vector3, Vector4 } from "../src/gpu";
import { clipNearTo } from "../src/render/obliqueClip";

/** A water mirror's camera: 10 m below the water (y = 0), looking up the reflected view. */
function mirrorCamera() {
  const camera = new PerspectiveCamera(60, 1.5, 0.5, 1800);
  camera.position.set(0, -10, 0);
  camera.lookAt(0, 5, -60);
  camera.updateMatrixWorld();
  return camera;
}

describe("oblique near plane using WebGPU reverse depth", () => {
  it("clips at the water and keeps what is above it", () => {
    const camera = mirrorCamera();
    const plain = camera.projectionMatrix.clone();
    const water = new Plane(new Vector3(0, 1, 0), 0).applyMatrix4(camera.matrixWorldInverse);
    clipNearTo(
      camera.projectionMatrix,
      new Vector4(water.normal.x, water.normal.y, water.normal.z, water.constant),
    );
    for (const p of [new Vector3(0, 3, -40), new Vector3(5, 20, -300), new Vector3(-8, 1, -1200)]) {
      const q = p.project(camera);
      expect(q.z).toBeGreaterThanOrEqual(0);
      expect(q.z).toBeLessThanOrEqual(1);
    }
    for (const p of [new Vector3(0, -5, -20), new Vector3(2, -1, -60)]) {
      expect(p.project(camera).z).toBeGreaterThan(1);
    }
    expect(new Vector3(0, 0, -30).project(camera).z).toBeCloseTo(1, 6);
    const e = camera.projectionMatrix.elements;
    const p = plain.elements;
    for (const i of [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15]) expect(e[i]).toBe(p[i]);
  });

  it("leaves a finite projection when the entire frustum is on the rejected side", () => {
    const projection = mirrorCamera().projectionMatrix;
    const before = projection.clone();
    clipNearTo(projection, new Vector4(0, 0, -1, -1801));
    expect(projection.elements).toEqual(before.elements);
  });
});
