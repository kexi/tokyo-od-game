import {
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  type Object3D,
} from "../gpu";
import { clothRoughness } from "../world/clothDetail";

/** Make the thread part of the rim. A second layer of geometry would darken the
 * see-through wheel and would show the stitches on its far side through the leather. */
function sewnRim(source: BufferGeometry) {
  const { position, uv } = source.attributes;
  const index = source.index;
  // cockpit.glb's rim is unwrapped in 72 strips around the wheel, with a separate
  // UV on each side of the join. The 7th of 14 steps round the grip is its seam.
  const spans = 72;
  const knownRim = index && position?.count === (spans + 1) * 14 && uv;
  if (!knownRim) return source;
  const columns = Array.from({ length: spans + 1 }, () => new Map<number, number>());
  const row = (i: number) => Math.round(((1 - uv.getY(i)) * 14) / 0.26);
  for (let i = 0; i < position.count; i++) {
    const col = Math.round((uv.getX(i) * spans) / 4);
    columns[col]?.set(row(i), i);
  }
  const complete = columns.every((c) => c.size === 14 && c.has(6) && c.has(7) && c.has(8));
  if (!complete) return source;
  const original = position.toFloat32();
  const texels = uv.toFloat32();
  const xyz = [...original];
  const st = [...texels];
  const rgb = Array.from({ length: xyz.length }, () => 1);
  const triangles: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const face = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const alongSeam = face.some((v) => row(v) === 7);
    if (!alongSeam) triangles.push(...face);
  }

  // Keep both boundary loops intact. Lace every 15 mm, into the existing groove,
  // following the thumb rests rather than assuming a uniform torus.
  const steps = 6;
  let last: number[] = [];
  for (let i = 0; i <= spans * steps; i++) {
    const col = Math.floor(i / steps);
    const f = (i % steps) / steps;
    const left = columns[col],
      right = columns[Math.min(col + 1, spans)];
    const ring = [left.get(6)!];
    for (let j = 1; j < 8; j++) {
      const v = 6 + j / 4;
      const low = Math.floor(v),
        high = Math.ceil(v);
      const sample = (a: Float32Array, size: number, component: number) => {
        const at = (c: Map<number, number>) => {
          const start = a[c.get(low)! * size + component];
          return start + (a[c.get(high)! * size + component] - start) * (v - low);
        };
        return (1 - f) * at(left) + f * at(right);
      };
      const x = sample(original, 3, 0),
        y = sample(original, 3, 1);
      const spoke = Math.abs(y + 0.012) < 0.03 || (y < 0 && Math.abs(x) < 0.03);
      const thread = spoke ? 0 : Math.max(0, 1 - Math.abs(j - 1 - Math.abs(6 - f * 12)) * 0.75);
      const shoulder = Math.sin(Math.PI * Math.abs(v - 7));
      const rise = 0.00065 * shoulder + 0.00085 * thread;
      const scale = 1 - rise / Math.hypot(x, y);
      const reuse = f === 0 && j === 4;
      const k = reuse ? left.get(7)! : xyz.length / 3;
      xyz[3 * k] = x * scale;
      xyz[3 * k + 1] = y * scale;
      xyz[3 * k + 2] = sample(original, 3, 2);
      st[2 * k] = sample(texels, 2, 0);
      st[2 * k + 1] = sample(texels, 2, 1);
      const hide = j === 4 ? 0.61 : 1;
      rgb[3 * k] = hide + 2.8 * thread;
      rgb[3 * k + 1] = hide + 2.5 * thread;
      rgb[3 * k + 2] = hide + 2.2 * thread;
      ring.push(k);
    }
    ring.push(left.get(8)!);
    const hasPrevious = i > 0;
    if (hasPrevious) {
      for (let k = 0; k < 8; k++) {
        const a = last[k],
          b = ring[k],
          c = ring[k + 1],
          d = last[k + 1];
        const newStart = a !== b,
          newEnd = c !== d;
        if (newStart) triangles.push(a, b, d);
        if (newEnd) triangles.push(b, c, d);
      }
    }
    last = ring;
  }
  const rim = new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(xyz, 3))
    .setAttribute("uv", new Float32BufferAttribute(st, 2))
    .setAttribute("color", new Float32BufferAttribute(rgb, 3))
    .setIndex(triangles);
  rim.computeVertexNormals();
  return rim;
}

/** Pebbled grain with matching gradients across tile edges. */
function grain() {
  const size = 256;
  const heights = new Float32Array(size * size);
  let state = 857;
  for (let i = 0; i < heights.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    heights[i] = state / 4294967296;
  }
  const height = (x: number, y: number) => heights[(y & 255) * size + (x & 255)];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      data[i] = 128 + 55 * (height(x - 1, y) - height(x + 1, y));
      data[i + 1] = 128 + 55 * (height(x, y - 1) - height(x, y + 1));
      data[i + 2] = data[i + 3] = 255;
    }
  }
  const tile = new DataTexture(data, size, size);
  tile.wrapS = tile.wrapT = RepeatWrapping;
  tile.generateMipmaps = true;
  return tile;
}

let pores: DataTexture | undefined;
export function detailCabin(root: Object3D) {
  root.traverse((item) => {
    const textured =
      item instanceof Mesh && item.material instanceof MeshStandardMaterial && item.material.map;
    if (!textured) return;
    const m = item.material as MeshStandardMaterial;
    const wheel = m.name === "RimLeather";
    if (wheel) {
      item.geometry = sewnRim(item.geometry);
      m.vertexColors = item.geometry.hasAttribute("color");
    }
    const fabric = /^(Seat|DoorFabric|Headliner)$/.test(m.name);
    if (fabric) m.roughnessMap ??= clothRoughness();
    const leather = wheel || m.name === "SeatSide";
    const plastic = /^(Dash|DashTrim|DoorTrim|SeatTrim|Grip|Pillar)$/.test(m.name);
    const needsGrain = (leather || plastic) && !m.normalMap;
    if (!needsGrain) return;
    m.normalMap = pores ??= grain();
    const amount = leather ? 0.68 : 0.35;
    m.normalScale.set(amount, amount);
  });
}
