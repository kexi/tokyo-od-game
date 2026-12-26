import { BoxGeometry, type BufferGeometry, CylinderGeometry, Quaternion, Vector3 } from "../gpu";

type Point = [number, number, number];

/** Small solids cut from a 2048-pixel-wide sheet of street materials, in their parent model’s frame. */
export class Fittings<K extends string> {
  readonly pieces: BufferGeometry[] = [];

  constructor(
    private readonly centres: Record<K, [number, number]>,
    private readonly rows = 1024,
    private readonly prepare?: (cell: K, g: BufferGeometry) => void,
  ) {}

  private add(cell: K, g: BufferGeometry, at: Point) {
    const [u, v] = this.centres[cell];
    const uv = g.getAttribute("uv");
    // Neighbouring buttons and screws take different patches, with a margin for the mip levels.
    const i = this.pieces.length;
    const x = u + ((i * 17) % 33) - 16;
    const y = v + ((i * 7) % 21) - 10;
    for (let j = 0; j < uv.count; j++)
      uv.setXY(j, (x + (uv.getX(j) - 0.5) * 32) / 2048, (y + (uv.getY(j) - 0.5) * 24) / this.rows);
    this.prepare?.(cell, g);
    this.pieces.push(g.translate(...at));
  }

  box(cell: K, at: Point, size: Point, tilt = 0) {
    const g = new BoxGeometry(...size);
    const isTilted = tilt !== 0;
    if (isTilted) g.rotateX(tilt);
    this.add(cell, g, at);
  }

  rod(cell: K, a: Point, b: Point, r: number, sides = 6) {
    const axis = new Vector3(...b).sub(new Vector3(...a));
    const g = new CylinderGeometry(r, r, axis.length(), sides);
    g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize()));
    this.add(cell, g, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
  }
}
