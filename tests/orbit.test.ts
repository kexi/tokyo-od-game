import { describe, expect, it } from "vitest";
import { Vector3 } from "../src/gpu/math";
import { OrbitControls } from "../src/gpu/orbit";
import { PerspectiveCamera } from "../src/gpu/scene";

const inspector = () => {
  const canvas = Object.assign(new EventTarget(), {
    style: { touchAction: "" },
    clientHeight: 400,
    setPointerCapture() {},
  });
  const camera = new PerspectiveCamera(90, 1, 0.01, 100);
  camera.position.z = 10;
  const controls = new OrbitControls(camera, canvas as unknown as HTMLCanvasElement);
  controls.update();
  const pointer = (type: string, id: number, x: number, y: number, buttons = 1, shiftKey = false) => {
    const event = Object.assign(new Event(type), {
      pointerId: id,
      clientX: x,
      clientY: y,
      buttons,
      button: buttons === 2 ? 2 : 0,
      shiftKey,
    });
    canvas.dispatchEvent(event);
  };
  const wheel = (deltaY: number) =>
    canvas.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), { deltaMode: 0, deltaY }));
  return { camera, controls, pointer, wheel };
};

describe("asset inspector", () => {
  it("orbits around the displayed model, preserving distance and pointing at its centre", () => {
    const { camera, controls, pointer } = inspector();
    controls.target.set(2, 3, 4);
    camera.position.set(2, 3, 14);
    controls.update();
    pointer("pointerdown", 1, 50, 50);
    pointer("pointermove", 1, 150, 50);
    expect(camera.position.distanceTo(new Vector3(-8, 3, 4))).toBeLessThan(1e-8);
    const centre = controls.target.clone().project(camera);
    expect(Math.hypot(centre.x, centre.y)).toBeLessThan(1e-8);
    pointer("pointercancel", 1, 150, 50);
    pointer("pointermove", 1, 250, 50);
    expect(camera.position.x).toBeCloseTo(-8);
  });
  it("pans in the view plane on right drag and reserves shift-click for review pins", () => {
    const { camera, controls, pointer } = inspector();
    pointer("pointerdown", 1, 50, 50, 1, true);
    pointer("pointermove", 1, 55, 55, 1, true);
    expect(camera.position).toEqual(new Vector3(0, 0, 10));
    pointer("pointerdown", 2, 50, 50, 2);
    pointer("pointermove", 2, 150, 100, 2);
    expect(controls.target.x).toBeCloseTo(-5);
    expect(controls.target.y).toBeCloseTo(2.5);
    expect(camera.position.clone().sub(controls.target)).toEqual(new Vector3(0, 0, 10));
  });
  it("handles two-finger zoom and keeps the target within the depth interval on wheel input", () => {
    const { camera, controls, pointer, wheel } = inspector();
    pointer("pointerdown", 1, 50, 50);
    pointer("pointerdown", 2, 100, 50);
    pointer("pointermove", 2, 150, 50);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(5);
    expect(wheel(-1e4)).toBe(false);
    expect(camera.position.distanceTo(controls.target)).toBeGreaterThan(camera.near);
    wheel(2e4);
    expect(camera.position.distanceTo(controls.target)).toBeLessThan(camera.far);
  });
});
