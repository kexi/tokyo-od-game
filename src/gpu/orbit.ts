import { MathUtils, Vector2, Vector3 } from "./math";
import type { PerspectiveCamera } from "./scene";

/** Model inspector controls. A freshly loaded model supplies its own target and eye position. */
export class OrbitControls {
  readonly target = new Vector3();
  private readonly pointers = new Map<number, Vector2>();
  private readonly eye = new Vector3(Infinity, Infinity, Infinity);
  private readonly centre = new Vector3();

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly canvas: HTMLCanvasElement,
  ) {
    canvas.style.touchAction = "none";
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    canvas.addEventListener("pointerdown", (event) => {
      // Shift-click places a review pin. A small finger motion must not displace the hit point.
      const placingPin = event.shiftKey && event.button === 0;
      if (placingPin) return;
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic input in QA and already-released pointers cannot take capture.
      }
      this.pointers.set(event.pointerId, new Vector2(event.clientX, event.clientY));
    });
    const release = (event: PointerEvent) => this.pointers.delete(event.pointerId);
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("lostpointercapture", release);
    canvas.addEventListener("pointermove", (event) => this.drag(event));
    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
        this.zoom(Math.exp(event.deltaY * unit * 0.001));
      },
      { passive: false },
    );
  }

  update(): void {
    const unchanged = this.eye.equals(this.camera.position) && this.centre.equals(this.target);
    if (unchanged) return;
    this.eye.copy(this.camera.position);
    this.centre.copy(this.target);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  private drag(event: PointerEvent): void {
    const before = this.pointers.get(event.pointerId);
    if (!before) return;
    const after = new Vector2(event.clientX, event.clientY);
    const dx = after.x - before.x,
      dy = after.y - before.y;
    this.pointers.set(event.pointerId, after);
    const twoFingers = this.pointers.size === 2;
    if (twoFingers) {
      const [a, b] = this.pointers.values();
      const other = after === a ? b : a;
      const oldGap = before.distanceTo(other),
        newGap = after.distanceTo(other);
      const canPinch = oldGap > 1 && newGap > 1;
      if (canPinch) this.zoom(oldGap / newGap);
      this.pan(dx / 2, dy / 2);
      return;
    }
    const single = this.pointers.size === 1;
    if (!single) return;
    const panning = (event.buttons & 2) !== 0;
    const zooming = (event.buttons & 4) !== 0;
    if (panning) this.pan(dx, dy);
    else if (zooming) this.zoom(Math.exp(dy * 0.01));
    else this.rotate(dx, dy);
  }

  private rotate(dx: number, dy: number): void {
    const offset = this.camera.position.clone().sub(this.target);
    const radius = offset.length();
    const radians = (2 * Math.PI) / Math.max(1, this.canvas.clientHeight);
    const yaw = Math.atan2(offset.x, offset.z) - dx * radians;
    const pitch = Math.atan2(offset.y, Math.hypot(offset.x, offset.z)) + dy * radians;
    // Stop slightly short of the poles to keep the horizontal orbit direction defined.
    const limit = Math.PI / 2 - 0.001;
    const latitude = MathUtils.clamp(pitch, -limit, limit);
    const horizontal = radius * Math.cos(latitude);
    this.camera.position
      .set(horizontal * Math.sin(yaw), radius * Math.sin(latitude), horizontal * Math.cos(yaw))
      .add(this.target);
    this.update();
  }

  private pan(dx: number, dy: number): void {
    const camera = this.camera;
    const distance = camera.position.distanceTo(this.target);
    const units =
      (2 * distance * Math.tan(MathUtils.degToRad(camera.fov) / 2)) /
      (camera.zoom * Math.max(1, this.canvas.clientHeight));
    const shift = new Vector3(-dx, dy, 0).multiplyScalar(units).applyQuaternion(camera.quaternion);
    camera.position.add(shift);
    this.target.add(shift);
    this.update();
  }

  private zoom(factor: number): void {
    const { position, near, far } = this.camera;
    const offset = position.clone().sub(this.target);
    const radius = MathUtils.clamp(offset.length() * factor, 2 * near, 0.95 * far);
    position.copy(this.target).add(offset.setLength(radius));
    this.update();
  }
}
