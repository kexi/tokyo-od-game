import {
  DataTexture,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  type BufferGeometry,
  type Object3D,
} from "../gpu";

/** A diagonal twill. The fibres catch the light differently across a run of three threads. */
function twill() {
  const side = 256;
  const pixels = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const over = ((x >> 2) + (y >> 2)) % 4 < 3;
      const thread = (over ? x : y) % 4;
      const crown = thread === 1 || thread === 2;
      const grain = ((x * 37 + y * 19 + x * y) & 15) - 8;
      const i = (y * side + x) * 4;
      pixels[i + 1] = (crown ? (over ? 216 : 231) : 247) + grain;
      pixels[i + 3] = 255;
    }
  }
  const cloth = new DataTexture(pixels, side, side);
  cloth.wrapS = cloth.wrapT = RepeatWrapping;
  cloth.generateMipmaps = true;
  return cloth;
}

/** Soft gathers around the elbows and knees of the body in its rest pose (human.ts PIVOTS).
 * Move matching points on both sides of a UV seam identically. Only the cloth moves, and the
 * rig's joint ids, weights, hands and shoes keep their original positions and contact points.
 */
function gathers(geometry: BufferGeometry) {
  const { position, normal, uv1 } = geometry.attributes;
  const rigged = position && normal && uv1;
  if (!rigged) return;
  for (let i = 0; i < position.count; i++) {
    const joint = Math.round(uv1.getX(i));
    const elbow = joint === 2 || joint === 3;
    const knee = joint === 6 || joint === 7;
    const bends = elbow || knee;
    if (!bends) continue;
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    const side = joint % 2 === 0 ? -1 : 1;
    const dx = x - side * (elbow ? 0.185 : 0.095),
      dz = z - (elbow ? 0 : 0.012);
    const radius = Math.hypot(dx, dz);
    const reach = elbow ? 0.06 : 0.08;
    const t = (y - (elbow ? 1.13 : 0.44) + dx * side * 0.16) / reach;
    const inBend = Math.abs(t) < 1 && radius > 0.005;
    if (!inBend) continue;
    const angle = 2 * Math.PI * t,
      edge = 1 - t * t;
    const amplitude = elbow ? 0.0024 : 0.0035;
    const offset = amplitude * edge * edge * Math.cos(angle);
    const slope =
      (-amplitude * edge * (4 * t * Math.cos(angle) + 2 * Math.PI * edge * Math.sin(angle))) / reach;
    position.setXYZ(i, x + (dx / radius) * offset, y, z + (dz / radius) * offset);
    const nx = normal.getX(i),
      nz = normal.getZ(i);
    const correction = (slope * (nx * dx + nz * dz)) / radius;
    const xx = nx - 0.16 * side * correction,
      yy = normal.getY(i) - correction;
    const len = Math.hypot(xx, yy, nz) || 1;
    normal.setXYZ(i, xx / len, yy / len, nz / len);
  }
}

const CLOTH = /^(Shirt|Knit|Jacket|Pants|Breeches|Skirt|Bag|Vest|RiderJacket|RiderPants)$/;
let weave: DataTexture | undefined;

export function clothRoughness() {
  return (weave ??= twill());
}

/** Prepare only the template, before any per-person tint or bending material is cloned. */
export function detailClothing(scene: Object3D) {
  const prepared = new Set<BufferGeometry>();
  scene.traverse((part) => {
    const clothed =
      part instanceof Mesh && part.material instanceof MeshStandardMaterial && CLOTH.test(part.material.name);
    if (!clothed) return;
    const fabric = part.material as MeshStandardMaterial;
    fabric.roughnessMap ??= clothRoughness();
    const firstUse = !prepared.has(part.geometry);
    if (!firstUse) return;
    prepared.add(part.geometry);
    gathers(part.geometry);
  });
}
