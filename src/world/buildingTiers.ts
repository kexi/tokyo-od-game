import { LocalFrame } from "../geo/frame";
import { BufferAttribute, type BufferGeometry } from "../gpu/geometry";
import { type Matrix4, Vector3 } from "../gpu/math";

/** Indexed in Int16 values. Each nine values are a triangle in centimetres
 * relative to the centre of the LOD1 box in plan, at its surveyed foot. */
export type TowerTier = {
  seed: number;
  frame: [number, number, number];
  box: [number, number, number, number, number, number];
  podium: number;
  top: number;
  offset: number;
  size: number;
};

// The lower shell still gives the near façade its street-facing edges. The
// highest terrace alone may be a rooftop penthouse far behind the street.
type TierState = { vertices: number; indices: number; heights: Map<number, number> };
const states = new WeakMap<BufferGeometry, TierState>();
export const tierState = (geometry: BufferGeometry) => states.get(geometry);

type Match = { record: TowerTier; toSurvey: Matrix4; toMesh: Matrix4; bounds: number[] };

function match(record: TowerTier, world: Matrix4, bank: Int16Array): Match | undefined {
  const { frame, box, podium, top, offset, size } = record;
  const intact =
    offset >= 0 &&
    size > 0 &&
    size % 9 === 0 &&
    offset + size <= bank.length &&
    podium >= box[1] + 15 &&
    podium < top - 8;
  if (!intact) return;
  const toSurvey = new LocalFrame(...frame).ecefToLocal.multiply(world);
  return {
    record,
    toSurvey,
    toMesh: toSurvey.clone().invert(),
    bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
  };
}

/** Called before the façade worker or GPU sees this mesh, with matrixWorld
 * still in ECEF. Bad, changed or simplified tiles keep their original shape. */
export function applyTiers(
  geometry: BufferGeometry,
  world: Matrix4,
  seeds: Uint32Array,
  records: ReadonlyMap<number, TowerTier>,
  bank: Int16Array,
) {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const key = geometry.hasAttribute("_batchid") ? "_batchid" : "_feature_id_0";
  const ids = geometry.getAttribute(key);
  const index = geometry.getIndex();
  const supported =
    position &&
    normal &&
    ids &&
    index &&
    !states.has(geometry) &&
    !geometry.groups.length &&
    Object.keys(geometry.attributes).length === 3;
  if (!supported) return;
  const chosen = new Map<number, Match>();
  for (let id = 0; id < seeds.length; id++) {
    const record = records.get(seeds[id]);
    if (!record) continue;
    const result = match(record, world, bank);
    if (result) chosen.set(id, result);
  }
  if (!chosen.size) return;
  const p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const id = ids.getX(i);
    const candidate = chosen.get(id);
    if (!candidate) continue;
    const { bounds, toSurvey, record } = candidate;
    p.fromBufferAttribute(position, i).applyMatrix4(toSurvey);
    const intermediate = Math.min(Math.abs(p.y - record.box[1]), Math.abs(p.y - record.box[4])) > 0.5;
    if (intermediate) {
      chosen.delete(id);
      continue;
    }
    bounds[0] = Math.min(bounds[0], p.x);
    bounds[1] = Math.min(bounds[1], p.y);
    bounds[2] = Math.min(bounds[2], p.z);
    bounds[3] = Math.max(bounds[3], p.x);
    bounds[4] = Math.max(bounds[4], p.y);
    bounds[5] = Math.max(bounds[5], p.z);
  }
  let extra = 0;
  for (const [id, { bounds, record }] of chosen) {
    // A numeric hash alone cannot distinguish collisions or a changed tile
    // from a later PLATEAU edition. Require the same six surveyed extents.
    const aligned = bounds.every((v, i) => Math.abs(v - record.box[i]) < 0.25);
    if (!aligned) chosen.delete(id);
    else extra += record.size / 3;
  }
  if (!extra) return;
  const count = position.count + extra;
  const points = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const features = new Float32Array(count);
  const indices = new Uint32Array(index.count + extra);
  for (let i = 0; i < index.count; i++) indices[i] = index.getX(i);
  for (let i = 0; i < position.count; i++) {
    const id = ids.getX(i);
    features[i] = id;
    p.fromBufferAttribute(position, i);
    const candidate = chosen.get(id);
    if (candidate) {
      const { toSurvey, toMesh, record } = candidate;
      p.applyMatrix4(toSurvey);
      const upper = p.y > record.box[1] + 1;
      if (upper) p.y = record.podium;
      p.applyMatrix4(toMesh);
    }
    p.toArray(points, i * 3);
    p.fromBufferAttribute(normal, i).toArray(normals, i * 3);
  }
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  const heights = new Map<number, number>();
  let start = position.count;
  for (const [id, { record, toMesh }] of chosen) {
    const { box, top, offset, size } = record;
    heights.set(id, top - box[1]);
    const x = (box[0] + box[3]) / 2,
      z = (box[2] + box[5]) / 2;
    const point = (v: Vector3, i: number) =>
      v.set(x + bank[i] / 100, box[1] + bank[i + 1] / 100, z + bank[i + 2] / 100).applyMatrix4(toMesh);
    for (let i = offset; i < offset + size; i += 9) {
      point(a, i).toArray(points, start * 3);
      point(b, i + 3).toArray(points, start * 3 + 3);
      point(c, i + 6).toArray(points, start * 3 + 6);
      p.crossVectors(b.sub(a), c.sub(a)).normalize();
      for (let j = 0; j < 3; j++, start++) {
        p.toArray(normals, start * 3);
        features[start] = id;
        indices[index.count + start - position.count] = start;
      }
    }
  }
  geometry.setAttribute("position", new BufferAttribute(points, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute(key, new BufferAttribute(features, 1));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.boundingBox = null;
  geometry.boundingSphere = null;
  states.set(geometry, { vertices: position.count, indices: index.count, heights });
}

// Do not fetch the measured geometry in towns without a matching building.
// As with other optional detail, an unavailable file leaves the LOD1 tile intact.
export class BuildingTiers {
  private readonly root = import.meta.env.BASE_URL + "data/plateau/";
  private readonly index = fetch(this.root + "tiers.json")
    .then(async (r) => (r.ok ? ((await r.json()) as TowerTier[]) : []))
    .then((rows) => new Map(rows.map((row) => [row.seed, row])))
    .catch(() => null);
  private bank?: Promise<Int16Array | null>;
  async install(geometry: BufferGeometry, world: Matrix4, seeds: Uint32Array) {
    const records = await this.index;
    const matched = records && seeds.some((id) => records.has(id));
    if (!matched) return;
    const size = Array.from(records.values()).reduce((sum, t) => sum + t.size, 0);
    this.bank ??= fetch(this.root + "tiers.bin?size=" + size)
      .then(async (r) => (r.ok ? new Int16Array(await r.arrayBuffer()) : null))
      .catch(() => null);
    const bank = await this.bank;
    const complete = bank && bank.length === size;
    if (complete) applyTiers(geometry, world, seeds, records, bank);
  }
}
