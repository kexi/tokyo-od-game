import {
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  Vector3,
  type Object3D,
} from "../gpu";

/** Coordinates of the embossed metal in scripts/textures/heavy_wear.py (v runs upwards there). */
const VENTS = {
  truck10t: { count: 7, depth: 0.016, vertical: false },
  truck8t: { count: 5, depth: 0.014, vertical: false },
  ambulance: { count: 5, depth: 0.007, vertical: false },
  bus: { count: 34, depth: 0.009, vertical: true },
};
type Vent = (typeof VENTS)[keyof typeof VENTS];
type Point = { x: number; y: number; z: number; u: number; v: number };

/** Split a face along a crease, keeping the curved contour and the texture coordinates on both sides. */
function split(face: Point[], axis: "u" | "v", edge: number): Point[][] {
  const low: Point[] = [],
    high: Point[] = [];
  let a = face[face.length - 1];
  for (const b of face) {
    const crossed = (a[axis] - edge) * (b[axis] - edge) < 0;
    if (crossed) {
      const t = (edge - a[axis]) / (b[axis] - a[axis]);
      const at = (key: keyof Point) => a[key] + t * (b[key] - a[key]);
      const point = { x: at("x"), y: at("y"), z: at("z"), u: at("u"), v: at("v") };
      point[axis] = edge;
      low.push(point);
      high.push(point);
    }
    const below = b[axis] <= edge,
      above = b[axis] >= edge;
    if (below) low.push(b);
    if (above) high.push(b);
    a = b;
  }
  return low.length >= 3 && high.length >= 3 ? [low, high] : [face];
}

/** Fold the original sheet instead of floating straight bars over a curved nose. */
function louvres(source: BufferGeometry, { count, depth, vertical }: Vent): BufferGeometry {
  const { position, uv } = source.attributes;
  const index = source.index;
  const incomplete = !index || !position || !uv;
  if (incomplete) return source;
  const positions: number[] = [],
    texels: number[] = [],
    indices: number[] = [];
  const read = (i: number): Point => ({
    x: position.getX(i),
    y: position.getY(i),
    z: position.getZ(i),
    u: uv.getX(i),
    v: 1 - uv.getY(i),
  });
  const axis = vertical ? "u" : "v",
    along = vertical ? "v" : "u";
  const start = vertical ? 0.42 : 0.3;
  const edges = Array.from({ length: count }, (_, n) =>
    [start, start + 0.1, 0.9, 0.99].map((p) => (n + p) / count),
  ).flat();
  for (let k = 0; k < index.count; k += 3) {
    const tri = [read(index.getX(k)), read(index.getX(k + 1)), read(index.getX(k + 2))];
    // Return to the frame at both ends so the reveal is closed from the side.
    const bands = split(tri, along, 0.065).flatMap((face) => split(face, along, 0.935));
    for (const band of bands) {
      const low = Math.min(...band.map((p) => p[axis])),
        high = Math.max(...band.map((p) => p[axis]));
      let rest = band;
      for (const edge of edges) {
        const interior = edge > low && edge < high;
        if (!interior) continue;
        const [lower, upper] = split(rest, axis, edge);
        if (!upper) continue;
        append(lower);
        rest = upper;
      }
      append(rest);
    }
  }
  function append(face: Point[]) {
    const first = positions.length / 3;
    for (const p of face) {
      const cycle = p[axis] * count;
      const t = cycle - Math.floor(cycle);
      const blade = Math.max(0, Math.min((t - start) / 0.1, 1 - (t - start - 0.1) * 0.45, (0.99 - t) / 0.11));
      const end = Math.max(0, Math.min(1, (Math.min(p[along], 1 - p[along]) - 0.035) / 0.03));
      positions.push(p.x, p.y, p.z + Math.sign(p.z) * depth * blade * end);
      texels.push(p.u, 1 - p.v);
    }
    for (let i = 2; i < face.length; i++) indices.push(first, first + i - 1, first + i);
  }
  const geometry = new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(positions, 3))
    .setAttribute("uv", new Float32BufferAttribute(texels, 2))
    .setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Give the lens a rounded lip within its actual aperture. Projecting a rectangle onto a
 * wraparound light would leave gaps at the corners and cross the brake/indicator divide. */
function crown(source: BufferGeometry): BufferGeometry {
  const { position, normal, uv } = source.attributes;
  const idx = source.index;
  const incomplete = !idx || !position || !normal || !uv;
  if (incomplete) return source;
  const points = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i),
  );
  const normals = points.map((_, i) => new Vector3().fromBufferAttribute(normal, i));
  const texels = [...uv.toFloat32()];
  const rim = new Map<number, { a: Vector3; delta: Vector3; scale: number }>();
  const mids = new Map<number, number>();
  const refine = idx.count < 3 * 200;
  function edge(a: number, b: number) {
    const key = Math.min(a, b) * position.count + Math.max(a, b);
    const shared = rim.delete(key);
    if (!shared) {
      const delta = points[b].clone().sub(points[a]);
      rim.set(key, { a: points[a], delta, scale: 1 / (delta.lengthSq() || 1) });
    }
    if (!refine) return a;
    const mid = mids.get(key);
    if (mid !== undefined) return mid;
    const i = points.length;
    points.push(points[a].clone().lerp(points[b], 0.5));
    normals.push(normals[a].clone().lerp(normals[b], 0.5).normalize());
    texels.push((uv.getX(a) + uv.getX(b)) / 2, (uv.getY(a) + uv.getY(b)) / 2);
    mids.set(key, i);
    return i;
  }
  const indices: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i),
      b = idx.getX(i + 1),
      c = idx.getX(i + 2);
    const ab = edge(a, b),
      bc = edge(b, c),
      ca = edge(c, a);
    if (refine) indices.push(a, ab, ca, ab, b, bc, bc, c, ca, ab, bc, ca);
    else indices.push(a, b, c);
  }
  const closed = rim.size === 0;
  if (closed) return source;
  const span = 0.042,
    depth = 0.003;
  const positions: number[] = [],
    directions: number[] = [];
  const d = new Vector3(),
    gradient = new Vector3();
  for (const [i, p] of points.entries()) {
    let nearest = span;
    gradient.set(0, 0, 0);
    for (const { a, delta, scale } of rim.values()) {
      d.copy(p).sub(a);
      d.addScaledVector(delta, -Math.max(0, Math.min(1, d.dot(delta) * scale)));
      const closer = d.lengthSq() < nearest * nearest;
      if (!closer) continue;
      nearest = d.length();
      gradient.copy(d);
    }
    const n = normals[i],
      t = nearest / span;
    const offset = nearest < 1e-6 ? 0 : depth * t * (2 - t);
    positions.push(p.x + offset * n.x, p.y + offset * n.y, p.z + offset * n.z);
    const inside = offset > 0;
    if (inside) n.addScaledVector(gradient.normalize(), (-2 * depth * (1 - t)) / span).normalize();
    directions.push(n.x, n.y, n.z);
  }
  return new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(positions, 3))
    .setAttribute("normal", new Float32BufferAttribute(directions, 3))
    .setAttribute("uv", new Float32BufferAttribute(texels, 2))
    .setIndex(indices);
}

/** The moulded prisms beneath an optically smooth cover. Mip levels smooth out the flutes at a distance. */
function lensPrisms() {
  const width = 256,
    height = 128;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = ((x + 0.5) % 8) / 4 - 1,
        v = ((y + 0.5) % 16) / 8 - 1;
      const dx = u * (0.2 - 0.09 * v * v),
        dy = v * (0.12 - 0.05 * u * u);
      const scale = 127 / Math.hypot(dx, dy, 1);
      const i = (width * y + x) * 4;
      data[i] = Math.round(127.5 + scale * dx);
      data[i + 1] = Math.round(127.5 + scale * dy);
      data[i + 2] = Math.round(127.5 + scale);
      data[i + 3] = 255;
    }
  }
  const normal = new DataTexture(data, width, height);
  normal.wrapS = normal.wrapT = RepeatWrapping;
  normal.generateMipmaps = true;
  normal.anisotropy = 4;
  return normal;
}

const lenses = /^(HeadLamp|TailLamp|Indicator[LR]|Reverse|MarkerLamp|PedalReflector|Reflector|Beacon[LR])$/;
let prisms: DataTexture | undefined;
const originals = new WeakMap<BufferGeometry, BufferGeometry>();

/** Once per loaded vehicle, before cloning its materials for the individually switched lights. */
export function detailVehicle(scene: Object3D, kind: string): void {
  const vent = VENTS[kind as keyof typeof VENTS];
  scene.traverse((part) => {
    const standard = part instanceof Mesh && part.material instanceof MeshStandardMaterial;
    if (!standard) return;
    const m = part.material as MeshStandardMaterial;
    const optical = lenses.test(m.name) && !m.normalMap && part.geometry.hasAttribute("uv");
    if (optical) {
      m.normalMap = prisms ??= lensPrisms();
      m.clearcoat = Math.max(m.clearcoat, 0.55);
      m.clearcoatRoughness = 0.08;
    }
    const grille = vent && m.name === (vent.vertical ? "Louvre" : "Grille");
    const lamp = m.name === "HeadLamp" || m.name === "TailLamp";
    const detailed = grille || lamp;
    if (!detailed) return;
    const original = part.geometry;
    const near = grille ? louvres(original, vent) : crown(original);
    const unchanged = near === original;
    if (unchanged) return;
    originals.set(near, original);
    part.geometry = near;
  });
}

/** Distant traffic reuses the original mesh. No duplicate draws, extra nodes or per-frame traversal. */
export function vehicleDetailAt(part: Mesh) {
  const near = part.geometry;
  const far = originals.get(near);
  if (!far) return;
  return (distanceM: number) => {
    part.geometry = distanceM < 32 ? near : far;
  };
}
