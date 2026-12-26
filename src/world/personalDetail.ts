import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  mergeGeometries,
  type Object3D,
} from "../gpu";
import { clothRoughness } from "./clothDetail";

type Point = [number, number, number];

/** Subdivide a fabric panel once without moving its node, changing UV seams or
 * making a separate layer visible through the back of a double-sided hood. */
function pad(source: BufferGeometry, drape: (x: number, y: number, z: number) => Point) {
  const { position, uv } = source.attributes;
  const idx = source.index;
  const incomplete = !idx || !uv;
  if (incomplete) return source;
  const points = [...position.toFloat32()];
  const texels = [...uv.toFloat32()];
  const faces: number[] = [];
  const mids = new Map<number, number>();
  function mid(a: number, b: number) {
    const key = Math.min(a, b) * position.count + Math.max(a, b);
    const seen = mids.get(key);
    if (seen !== undefined) return seen;
    const vertex = points.length / 3;
    mids.set(key, vertex);
    for (let k = 0; k < 3; k++) points.push((points[3 * a + k] + points[3 * b + k]) / 2);
    for (let k = 0; k < 2; k++) texels.push((texels[2 * a + k] + texels[2 * b + k]) / 2);
    return vertex;
  }
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i),
      b = idx.getX(i + 1),
      c = idx.getX(i + 2);
    const ab = mid(a, b),
      bc = mid(b, c),
      ca = mid(c, a);
    faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  const shaped = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) shaped.set(drape(points[i], points[i + 1], points[i + 2]), i);
  const panel = new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(shaped, 3))
    .setAttribute("uv", new Float32BufferAttribute(texels, 2))
    .setIndex(faces);
  panel.computeVertexNormals();
  return panel;
}

/** A short ribbed scarf end within the existing 16 mm radius of the swinging bear. */
function scarf(source: BufferGeometry) {
  const tail = new BoxGeometry(0.0046, 0.0108, 0.0018).rotateZ(0.23).translate(0.0058, -0.037, 0.0123);
  const pieces = [source, tail];
  for (let i = -1; i <= 1; i++) {
    pieces.push(
      new CylinderGeometry(0.00048, 0.0004, 0.0028, 5)
        .rotateZ(0.23)
        .translate(0.00725 + i * 0.00145, -0.0431 + i * 0.00033, 0.0123),
    );
  }
  return mergeGeometries(pieces);
}

/** Only the soft surfaces change. The loop and knot are the attachment points of the physics rig. */
export function detailCharms(root: Object3D) {
  root.traverse((part) => {
    const drawable = part instanceof Mesh && part.material instanceof MeshStandardMaterial;
    if (!drawable) return;
    const m = part.material as MeshStandardMaterial;
    const knitted = m.name === "CharmScarf";
    const pouch = m.name === "OmamoriBrocade";
    const textile = knitted || pouch;
    if (!textile) return;
    m.roughnessMap ??= clothRoughness();
    if (knitted) {
      part.geometry = scarf(part.geometry);
      return;
    }
    // The pouch has 0.5 mm to spare inside its 10 mm thick box. Keep the outline and
    // folded shoulders as they are, rounding only the broad faces over the insert.
    part.geometry = pad(part.geometry, (x, y, z) => {
      const free = Math.max(0, 1 - (x / 0.016) ** 2) * Math.max(0, 1 - ((y + 0.046) / 0.027) ** 2);
      return [x, y, z * (1 + 0.09 * free)];
    });
  });
}

/** The two 12-sided camera glasses at the back of smartphone.glb. Keep the aperture
 * boundary in its metal ring and the flash and emissive display in their own meshes. */
function cameraGlass() {
  const xyz: number[] = [],
    rgb: number[] = [],
    faces: number[] = [];
  for (const y of [0.059, 0.0465]) {
    const centre = xyz.length / 3;
    xyz.push(0.02175, y, -0.00632);
    rgb.push(0.35, 0.4, 0.5);
    // The raised coatings around the pupil catch a blue-green reflection.
    const profile = [
      [0.00165, -0.00629, 0.5],
      [0.0022, -0.00626, 3.1],
      [0.0039, -0.00614, 1.35],
      [0.0044, -0.0061, 0.7],
    ];
    for (const [r, z, light] of profile) {
      const start = xyz.length / 3;
      for (let i = 0; i < 12; i++) {
        const angle = (Math.PI * i) / 6;
        xyz.push(0.02175 + r * Math.cos(angle), y + r * Math.sin(angle), z);
        rgb.push(light * 0.7, light * 1.4, light);
        const a = start + i,
          b = start + ((i + 1) % 12);
        const inner = start === centre + 1;
        if (inner) faces.push(centre, b, a);
        else faces.push(a - 12, b, a, b - 12, b, a - 12);
      }
    }
  }
  const glass = new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(xyz, 3))
    .setAttribute("color", new Float32BufferAttribute(rgb, 3))
    .setIndex(faces);
  glass.computeVertexNormals();
  return glass;
}

export function detailPhone(root: Object3D) {
  root.traverse((part) => {
    const drawable = part instanceof Mesh && part.material instanceof MeshStandardMaterial;
    if (!drawable) return;
    const m = part.material as MeshStandardMaterial;
    const lens = m.name === "PhoneLens";
    if (lens) {
      part.geometry = cameraGlass();
      m.vertexColors = true;
      m.clearcoat = 0.65;
      m.clearcoatRoughness = 0.08;
    }
    const bezel = m.name === "PhoneGlass";
    if (!bezel) return;
    // The bottom edge of the case, clear of the buttons on its sides.
    const port = new BoxGeometry(0.0088, 0.0005, 0.0027).translate(0, -0.0736, 0);
    const vents = Array.from({ length: 8 }, (_, i) =>
      new CylinderGeometry(0.00069, 0.00069, 0.00042, 6).translate(
        (i < 4 ? -1 : 1) * (0.011 + 0.0023 * (i % 4)),
        -0.07355,
        0,
      ),
    );
    part.geometry = mergeGeometries([part.geometry, port, ...vents]);
  });
}

/** The printed hubs of stroller_wheel.png occupy the left half of the texture.
 * Use that same projection for the five raised ribs and axle cap. Never extend the tread. */
function hub(source: BufferGeometry) {
  // Both halves of a front caster share one pivot. The extreme X coordinates
  // are the two exposed sides, leaving room for the fork between the tyres.
  const tread = source.attributes.position;
  let wheelRadius = 0,
    face = 0;
  for (let i = 0; i < tread.count; i++) {
    wheelRadius = Math.max(wheelRadius, Math.hypot(tread.getY(i), tread.getZ(i)));
    face = Math.max(face, Math.abs(tread.getX(i)));
  }
  const radius = wheelRadius * 0.8;
  const empty = radius === 0;
  if (empty) return source;
  const parts: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const angle = (Math.PI * 2 * i) / 5;
      parts.push(
        new BoxGeometry(0.003, 0.5 * radius, 0.115 * radius)
          .translate(side * (face + 0.00075), -0.455 * radius, 0)
          .rotateX(angle),
      );
    }
    parts.push(
      new CylinderGeometry(0.25 * radius, 0.27 * radius, 0.004, 12)
        .rotateZ((-side * Math.PI) / 2)
        .translate(side * (face + 0.0015), 0, 0),
    );
  }
  for (const p of parts) {
    const { position, uv } = p.attributes;
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, 0.25 + (0.194 * position.getZ(i)) / radius, 0.5 - (0.3875 * position.getY(i)) / radius);
    }
  }
  return mergeGeometries([source, ...parts]);
}

export function detailStroller(root: Object3D) {
  root.traverse((part) => {
    const drawable = part instanceof Mesh && part.material instanceof MeshStandardMaterial;
    if (!drawable) return;
    const m = part.material as MeshStandardMaterial;
    const wheel = m.name === "StrollerWheel";
    if (wheel) {
      part.geometry = hub(part.geometry);
      return;
    }
    const cloth = m.name === "StrollerFabric";
    if (!cloth) return;
    m.roughnessMap ??= clothRoughness();
    const canopy = part.parent?.name === "StrollerCanopy";
    if (!canopy) return;
    // The three fabric panels run from -15° to 88° around the local hinge axis.
    part.geometry = pad(part.geometry, (x, y, z) => {
      const phi = (Math.atan2(z, y) * 180) / Math.PI;
      const angle = Math.max(0, Math.min(1, (phi + 15) / 103));
      const fall = 1 - 0.016 * Math.sin(3 * Math.PI * angle) ** 2;
      return [x, y * fall, z * fall];
    });
  });
}
