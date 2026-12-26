import {
  Box3,
  BoxGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Object3D,
} from "../gpu";
import { weathered } from "./streetWear";

/** Distance beyond the model's own footprint, rather than from the centre of a long bridge. */
const DETAIL_RANGE_M = 185;

type Panel = {
  w: number;
  h: number;
  /** Positions in metres of a repeating detail on the existing image, clipped to this wall. */
  bays: (perTile: number, phase?: number) => number[];
  floors: (perTile: number, phase?: number) => number[];
  hasDoor: (x: number, y: number, width: number, height: number) => boolean;
  /** Centre x/y, width, height and projection in metres, on this panel. */
  bar: (x: number, y: number, width: number, height: number, depth: number) => void;
};
type Profile = { colour: number; metal?: boolean; fit: (panel: Panel) => void };

/**
 * The pitches and phases follow the drawings in scripts/textures (landmark_textures,
 * tower_area_textures, major_building_textures, port_tower_textures and chiba_castle_textures).
 * Projections are modelling assumptions. Using the GLB's own UVs keeps the fins off lit panes
 * on a clipped bay, a corner and the two sides of a setback alike.
 */
const profiles: Readonly<Record<string, Profile>> = {
  Day_TT_FootTown: {
    colour: 0x79513d,
    metal: true,
    fit({ w, h, bays, floors, bar }) {
      for (const x of bays(4)) bar(x, h / 2, 0.085, h, 0.095);
      for (const y of floors(5, 0.02)) bar(w / 2, y, w, 0.16, 0.23);
      bar(w / 2, 3.73, w, 0.18, 0.75);
    },
  },
  Day_TS_Glass: { colour: 0x675446, fit: sash },
  Day_TS_GlassLit: { colour: 0x675446, fit: sash },
  Day_ZJ_Lattice: {
    colour: 0x943e29,
    fit({ w, h, bar }) {
      const n = Math.round(w / 0.23);
      for (let i = 1; i < n; i++) bar((w * i) / n, h / 2, 0.048, h, 0.078);
      for (const row of [0.13, 0.76]) bar(w / 2, row * h, w, 0.082, 0.096);
    },
  },
  Day_HS_Facade: {
    colour: 0xd8dce0,
    metal: true,
    fit({ w, h, bays, floors, bar }) {
      for (const x of bays(8, 0.035)) bar(x, h / 2, 0.19, h, 0.21);
      for (const y of floors(8, 0.07)) bar(w / 2, y, w, 0.15, 0.12);
    },
  },
  Day_HE_Facade: {
    colour: 0xd3cebf,
    fit({ w, h, bays, floors, bar }) {
      for (const x of bays(8, 0.04)) bar(x, h / 2, 0.17, h, 0.28);
      for (const y of floors(8, 0.15)) bar(w / 2, y, w, 0.12, 0.15);
    },
  },
  Day_NH_Facade: {
    colour: 0xc9c0ac,
    fit({ w, h, bays, floors, bar }) {
      for (const x of bays(8, 0.04)) bar(x, h / 2, 0.26, h, 0.18);
      for (const y of floors(4, 0.48)) bar(w / 2, y, w, 0.11, 0.34);
    },
  },
  Day_RB_Glass: {
    colour: 0xa5afb4,
    metal: true,
    fit({ w, h, bar }) {
      // The bridge's lift glazing has no image. Fit to the measured opening.
      for (let y = 0.25; y < h; y += 3.5) bar(w / 2, y, w, 0.15, 0.16);
      for (const u of [0.04, 0.5, 0.96]) bar(w * u, h / 2, 0.105, h, 0.115);
    },
  },
  Day_TC_Facade: {
    colour: 0x928e8a,
    fit({ w, h, bays, floors, bar }) {
      for (const x of bays(4, 0.047)) bar(x, h / 2, 0.29, h, 0.27);
      for (const y of floors(4, 0.357)) bar(w / 2, y, w, 0.125, 0.15);
    },
  },
  Day_DT_Wing: {
    colour: 0xe0d6c8,
    fit({ w, bays, floors, bar }) {
      for (const y of floors(1, 5.7 / 20.9)) {
        for (const x of bays(1)) {
          bar(x, y + 6.25, 1.08, 12.5, 0.21);
          bar(x, y + 12.2, 1.32, 0.56, 0.34);
        }
        bar(w / 2, y - 0.2, w, 0.4, 0.38);
        bar(w / 2, y + 12.9, w, 0.8, 0.56);
        bar(w / 2, y + 13.34, w, 0.1, 0.67);
      }
    },
  },
  Day_BS_Glass: {
    colour: 0x969ea4,
    metal: true,
    fit({ w, h, bays, floors, bar }) {
      for (const x of bays(4, 0.027)) bar(x, h / 2, 0.08, h, 0.13);
      for (const y of floors(2, 0.015)) bar(w / 2, y, w, 0.065, 0.088);
    },
  },
  Day_ST_Louver: {
    colour: 0xb68456,
    fit({ w, h, bays, bar }) {
      // One projecting post per 13 cedar slats. The texture carries the thin slats between.
      for (const x of bays(1, 0.026)) bar(x, h / 2, 0.105, h, 0.145);
      bar(w / 2, 0.06, w, 0.12, 0.18);
    },
  },
  Day_PT_Glass: { colour: 0x44515e, metal: true, fit: (panel) => portGlass(panel, 8) },
  Day_PT_Obs: { colour: 0x37404c, metal: true, fit: (panel) => portGlass(panel, 3) },
  Day_CC_Wall: {
    colour: 0xd8d8d0,
    fit({ bays, floors, hasDoor, bar }) {
      for (const x of bays(1, 0.5)) {
        for (const y of floors(1, 1.95 / 4)) {
          const blocked = hasDoor(x, y, 1.96, 1.2);
          if (blocked) continue;
          for (let k = -4; k <= 4; k++) bar(x + k * 0.2, y, 0.09, 1, 0.085);
          bar(x, y - 0.55, 1.96, 0.1, 0.155);
          bar(x, y + 0.54, 1.96, 0.08, 0.12);
        }
      }
    },
  },
  Day_CC_Door: {
    colour: 0x56483e,
    fit({ w, h, bar }) {
      for (const x of [0.055, w / 2, w - 0.055]) bar(x, h / 2, 0.11, h, 0.085);
      bar(w / 2, h - 0.075, w, 0.15, 0.21);
      for (const y of [0.15, h * 0.72]) bar(w / 2, y, w, 0.1, 0.072);
    },
  },
};

function sash({ w, h, bar }: Panel) {
  bar(w / 2, 0.045, w, 0.09, 0.16);
  bar(w / 2, h * 0.68, w, 0.053, 0.072);
  bar(w / 2, h / 2, 0.046, h, 0.064);
}

function portGlass({ w, h, bays, floors, bar }: Panel, rows: number) {
  for (const x of bays(11)) bar(x, h / 2, 0.038, h, 0.049);
  for (const y of floors(rows)) bar(w / 2, y, w, 0.072, 0.071);
}

/** Texture repeats can start mid-tile or run backwards. Keep a corrupt UV from making unbounded geometry. */
function grid(start: number, end: number, span: number) {
  return (perTile: number, phase = 0) => {
    const from = start * perTile - phase;
    const to = end * perTile - phase;
    const cells = Math.abs(to - from);
    const invalid = !Number.isFinite(cells) || cells < 1e-5 || cells > 256;
    if (invalid) return [];
    const lines = [];
    for (let n = Math.ceil(Math.min(from, to)); n <= Math.max(from, to); n++)
      lines.push((span * (n - from)) / (to - from));
    return lines;
  };
}

/**
 * The GLBs split each panel at one diagonal. Take the triangle with the lower horizontal
 * edge, once, whatever the index order. Skip inclined and triangular sheets. The UV is
 * glTF's (v down), while a panel's y grows upwards. Transform the ribs as children of
 * the source mesh so the artist's pivots and the city's moving origin apply unchanged.
 */
function fitPanels(mesh: Mesh, profile: Profile, doors: Box3[]): Matrix4[] {
  const { position: p, normal, uv } = mesh.geometry.attributes;
  const ids = mesh.geometry.index?.array;
  const out: Matrix4[] = [];
  const incomplete = !ids || !uv || !normal;
  if (incomplete) return out;
  for (let i = 0; i < ids.length; i += 3) {
    const [a, b, c] = [ids[i], ids[i + 1], ids[i + 2]].toSorted((j, k) => p.getY(j) - p.getY(k));
    const x = p.getX(a),
      y = p.getY(a),
      z = p.getZ(a);
    const dx = p.getX(b) - x,
      dz = p.getZ(b) - z;
    const w = Math.hypot(dx, dz);
    let h = p.getY(c) - y;
    const notPanel = w < 0.4 || h < 0.55 || p.getY(b) - y > 0.035 || Math.abs(normal.getY(a)) > 0.02;
    if (notPanel) continue;
    const topOverCorner = [a, b].some(
      (k) => Math.hypot(p.getX(k) - p.getX(c), p.getZ(k) - p.getZ(c)) < 0.045,
    );
    // On an arched gate opening the two sides can have opposite triangulations.
    // Stop both grilles at the spring line, even when c lies on the arch itself.
    const arch = profile === profiles.Day_ZJ_Lattice && uv.getX(a) === uv.getX(b);
    if (arch) {
      for (let j = 0; j < p.count; j++) {
        const above = p.getY(j) - y;
        const vertical = above > 0.1 && Math.hypot(p.getX(j) - x, p.getZ(j) - z) < 0.045;
        if (vertical) h = Math.min(h, above);
      }
    }
    const unsupported = !topOverCorner && !arch;
    if (unsupported) continue;
    const side = Math.sign(dx * normal.getZ(a) - dz * normal.getX(a));
    const nx = (-side * dz) / w,
      nz = (side * dx) / w;
    const degenerate = side === 0;
    if (degenerate) continue;
    profile.fit({
      w,
      h,
      bays: grid(uv.getX(a), uv.getX(b), w),
      floors: grid(1 - uv.getY(a), 1 - uv.getY(c), h),
      hasDoor(cx, cy, width, height) {
        const centre = new Vector3(x + (dx * cx) / w, y + cy, z + (dz * cx) / w);
        const extent = new Vector3(
          (Math.abs(dx) * width) / (2 * w) + 0.2,
          height / 2,
          (Math.abs(dz) * width) / (2 * w) + 0.2,
        );
        const box = new Box3(centre.clone().sub(extent), centre.add(extent));
        return doors.some((door) => door.intersectsBox(box));
      },
      bar(cx, cy, width, height, depth) {
        const left = Math.max(0, cx - width / 2),
          right = Math.min(w, cx + width / 2);
        const bottom = Math.max(0, cy - height / 2),
          top = Math.min(h, cy + height / 2);
        const clipped = right - left < 0.015 || top - bottom < 0.015;
        if (clipped) return;
        const t = (left + right) / (2 * w);
        const matrix = new Matrix4().makeBasis(
          { x: nz, y: 0, z: -nx },
          { x: 0, y: 1, z: 0 },
          { x: nx, y: 0, z: nz },
        );
        matrix.scale({ x: right - left, y: top - bottom, z: depth });
        matrix.setPosition(
          x + dx * t + (nx * depth) / 2,
          y + (bottom + top) / 2,
          z + dz * t + (nz * depth) / 2,
        );
        out.push(matrix);
      },
    });
  }
  return out;
}

/** The Skytree tapers from a triangle towards a circle. Follow the actual column edges of
 * the lower lattice (integer u), so the posts lean and turn with each 12.5 m section. */
function towerPosts(mesh: Mesh): Matrix4[] {
  const { position, uv } = mesh.geometry.attributes;
  const index = mesh.geometry.index?.array;
  const out: Matrix4[] = [];
  const incomplete = !index || !uv;
  if (incomplete) return out;
  const up = new Vector3(0, 1, 0);
  const seen = new Set<string>();
  for (let i = 0; i < index.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = index[i + j],
        b = index[i + ((j + 1) % 3)];
      const u = uv.getX(a);
      const risingPost =
        Math.abs(u - Math.round(u)) < 0.005 &&
        Math.abs(u - uv.getX(b)) < 0.005 &&
        position.getY(b) - position.getY(a) > 1;
      if (!risingPost) continue;
      const foot = new Vector3().fromBufferAttribute(position, a);
      const key = [foot.x, foot.y, foot.z].map((m) => Math.round(m * 10)).join("/");
      const duplicate = seen.has(key);
      if (duplicate) continue;
      seen.add(key);
      const delta = new Vector3().fromBufferAttribute(position, b).sub(foot);
      const centre = foot.addScaledVector(delta, 0.5);
      const diameter = 1.18 - 0.003 * centre.y;
      const scale = new Vector3(diameter, delta.length() + 0.04, diameter);
      out.push(
        new Matrix4().compose(centre, new Quaternion().setFromUnitVectors(up, delta.normalize()), scale),
      );
    }
  }
  return out;
}

export type LandmarkDetail = { mesh: InstancedMesh; range: number };

/** At most one additional instanced draw per material. Only the surviving near node is fitted. */
export function fitLandmarkDetails(near: Object3D): LandmarkDetail[] {
  const details: LandmarkDetail[] = [];
  const parts: Mesh[] = [];
  near.traverse((o) => {
    const original = o instanceof Mesh && !(o instanceof InstancedMesh);
    if (original) parts.push(o);
  });
  // The castle's entrance is a separate sheet laid over a continuous wall. Exclude
  // an entire window where it meets that door rather than cutting individual bars.
  const doors = parts
    .filter((part) => !Array.isArray(part.material) && part.material.name === "Day_CC_Door")
    .map((part) => new Box3().setFromBufferAttribute(part.geometry.attributes.position));
  for (const part of parts) {
    const material = part.material;
    const multiple = Array.isArray(material);
    if (multiple) continue;
    const name = material.name;
    const tower = name === "Day_SK_LatticeLow";
    const profile = profiles[name];
    const eligible = tower || !!profile;
    if (!eligible) continue;
    const matrices = tower ? towerPosts(part) : fitPanels(part, profile, doors);
    const empty = matrices.length === 0;
    if (empty) continue;
    const metal = tower || profile.metal;
    const finish = new MeshStandardMaterial({
      color: tower ? 0xd7e3e6 : profile.colour,
      roughness: metal ? 0.38 : 0.79,
      metalness: metal ? 0.42 : 0.025,
    });
    finish.name = `${name}_Trim`;
    weathered(finish, { dirt: metal ? 0.46 : 0.8, rust: 0, splash: false });
    const geometry = tower ? new CylinderGeometry(0.5, 0.5, 1, 10) : new BoxGeometry();
    const mesh = new InstancedMesh(geometry, finish, matrices.length);
    mesh.name = finish.name;
    mesh.userData.dayMaterial = finish;
    mesh.visible = false;
    let radius = 0;
    matrices.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      radius = Math.max(radius, Math.hypot(matrix.elements[12], matrix.elements[14]));
    });
    part.add(mesh);
    details.push({ mesh, range: radius + DETAIL_RANGE_M });
  }
  return details;
}
