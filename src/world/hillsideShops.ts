import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh } from "../gpu";
import { TEXTURE_STOREY_M } from "./districtRules";
import { facadeMaterial } from "./facade";
import type { RoofSide } from "./rooftopPlan";

export type Pavement = (x: number, z: number) => number | null;
export type Frontage = { foot: number; height: number; packed: number };

/** One building can face two streets a storey apart. Keep its roof and colliders in
 * survey coordinates. Only raise a buried shop on the high side of the block. */
export function streetLevel(side: RoofSide, base: number, top: number, floor: number, pavement?: Pavement) {
  if (!pavement) return;
  const { dx, dz, ax, az, length } = side;
  const samples: number[] = [];
  for (const fraction of [0.12, 0.5, 0.88]) {
    const x = ax + dx * length * fraction + dz * 0.65,
      z = az + dz * length * fraction - dx * 0.65;
    const y = pavement(x, z);
    if (y === null) return;
    samples.push(y);
  }
  samples.sort((a, b) => a - b);
  const foot = samples[1];
  const lift = foot - base;
  const buried = lift > 0.8 && lift + 2.85 < top;
  if (!buried) return;
  const lintel = Math.ceil((lift + 2.85) / floor) * floor;
  const height = Math.min(top - 0.05, lintel) - lift;
  return { foot, height: Math.min(height, 4.45) };
}

const LIMIT = 128;

/** Recessed window reveals use the wall shader's own glass, parallax and opening hours.
 * A separate strip avoids moving the original vertices shared with a lower frontage. */
export class HillsideShops {
  private readonly geometry = new BufferGeometry();
  private readonly position = new BufferAttribute(new Float32Array(LIMIT * 12), 3).setUsage(DynamicDrawUsage);
  private readonly normal = new BufferAttribute(new Float32Array(LIMIT * 12), 3).setUsage(DynamicDrawUsage);
  private readonly facade = new BufferAttribute(new Float32Array(LIMIT * 8), 2).setUsage(DynamicDrawUsage);
  readonly mesh = new Mesh(this.geometry, facadeMaterial());
  private count = 0;
  constructor() {
    const indices: number[] = [];
    for (let i = 0; i < LIMIT * 4; i += 4) indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    this.geometry
      .setIndex(indices)
      .setAttribute("position", this.position)
      .setAttribute("normal", this.normal)
      .setAttribute("facade", this.facade);
    this.mesh.name = "hillside-shops";
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  write({ ax, az, dx, dz, length }: RoofSide, { foot, height, packed }: Frontage) {
    if (this.count >= LIMIT) return;
    const start = this.count++ * 4;
    for (let i = 0; i < 4; i++) {
      const at = i % 2 === 0 ? 0.02 : length - 0.02;
      const y = i < 2 ? -0.36 : height;
      this.position.setXYZ(start + i, ax + dx * at + dz * 0.045, foot + y, az + dz * at - dx * 0.045);
      this.normal.setXYZ(start + i, dz, 0, -dx);
      this.facade.setXY(start + i, packed, (y * TEXTURE_STOREY_M) / height);
    }
  }

  finish() {
    this.mesh.visible = this.count > 0;
    this.geometry.setDrawRange(0, this.count * 6);
    for (const attr of [this.position, this.normal, this.facade]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, this.count * 4 * attr.itemSize);
      attr.needsUpdate = this.mesh.visible;
    }
    this.count = 0;
  }
}
