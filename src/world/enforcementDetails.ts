import {
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  mergeGeometries,
  type Object3D,
} from "../gpu";

type Point = [number, number, number];
const sides = [-1, 1];
const quarter = Math.PI / 2;

// Coverage and roughness of the protective layer over the original surface. The zinc, rubber,
// cast-metal joints and fabric covers keep their worn base finish.
const coatings: Record<string, [number, number]> = {
  CameraGlass: [0.47, 0.06],
  Housing: [0.14, 0.31],
  ConeRed: [0.17, 0.26],
  BarYellow: [0.28, 0.17],
  SearchBody: [0.12, 0.25],
};

/** The fittings are artistic estimates in metres, in the shipped nodes' frames (+Y up, +Z
 * forward). Merge before cloning or instancing. A separate batch would lose the parent pivot,
 * the worn finish or the road instance's visibility. Never merge into a lamp or printed face. */
function fit(root: Object3D, node: string, parts: Record<string, BufferGeometry[]>) {
  root.getObjectByName(node)?.traverse((mesh) => {
    const plain = mesh instanceof Mesh && mesh.material instanceof MeshStandardMaterial;
    if (!plain) return;
    const material = mesh.material as MeshStandardMaterial;
    const coat = coatings[material.name];
    if (coat) [material.clearcoat, material.clearcoatRoughness] = coat;
    const pieces = parts[material.name];
    if (pieces) mesh.geometry = mergeGeometries([mesh.geometry, ...pieces]);
  });
}

function rod(a: Point, b: Point, radius: number, end = radius, segments = 8) {
  const axis = new Vector3(...b).sub(new Vector3(...a));
  const centre = new Vector3(...a).addScaledVector(axis, 0.5);
  const length = axis.length();
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
  return new CylinderGeometry(end, radius, length, segments)
    .applyQuaternion(q)
    .translate(centre.x, centre.y, centre.z);
}

function dome(centre: Point, radii: Point) {
  return new SphereGeometry(1, 16, 8).applyMatrix4(new Matrix4().makeScale(...radii).setPosition(...centre));
}

/** A hollow turned rim along +Z. The front chamfer and the shaded inside wall need distinct
 * normals. A stack of capped cylinders would obscure the glass at grazing angles. */
function rim(radius: number, bore: number, depth: number, count = 16) {
  const bevel = Math.min(depth, radius - bore) * 0.35;
  const section = [
    [radius, 0],
    [radius, depth - bevel],
    [radius - bevel, depth],
    [bore + bevel, depth],
    [bore, depth - bevel],
    [bore, 0],
    [radius, 0],
  ];
  const positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  for (let i = 1; i < section.length; i++) {
    const [a, z] = section[i - 1],
      [b, end] = section[i];
    const length = Math.hypot(b - a, end - z);
    const radial = (end - z) / length;
    for (let j = 0; j <= count; j++) {
      const angle = (j * 2 * Math.PI) / count;
      const x = Math.cos(angle),
        y = Math.sin(angle);
      const k = positions.length / 3;
      positions.push(a * x, a * y, z, b * x, b * y, end);
      for (const v of [0, 1]) {
        normals.push(x * radial, y * radial, (a - b) / length);
        uv.push(j / count, (i - 1 + v) / (section.length - 1));
      }
      const hasPrevious = j > 0;
      if (hasPrevious) indices.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  }
  return new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(positions, 3))
    .setAttribute("normal", new Float32BufferAttribute(normals, 3))
    .setAttribute("uv", new Float32BufferAttribute(uv, 2))
    .setIndex(indices);
}

/** A recessed objective with a rubber barrel, metal locking ring and curved cover glass.
 * Its centre is on the camera window, separate from the adjacent flash aperture. */
function objective(frame: Matrix4, at: Point, radius: number) {
  const place = (g: BufferGeometry) => g.translate(...at).applyMatrix4(frame);
  return {
    HousingDark: [place(rim(radius, radius * 0.7, radius * 0.58, 24))],
    CameraGlass: [place(dome([0, 0, 0], [radius * 0.83, radius * 0.83, radius * 0.32]))],
    ring: place(rim(radius * 1.045, radius * 0.95, radius * 0.105, 24).translate(0, 0, radius * 0.32)),
  };
}

export function detailOrbis(scene: Object3D) {
  const tilt = Number(scene.getObjectByName("Orbis")?.userData.cameraTilt ?? 12);
  const head = new Matrix4().makeRotationX((tilt * Math.PI) / 180).setPosition(-0.27, 0.43, 0);
  const { HousingDark, CameraGlass, ring } = objective(head, [0, 0.01, 0.312], 0.088);
  const zinc = [ring];
  for (const s of sides) {
    // Trunnions and their two inclined supports run outside the camera body below the lid.
    const x = -0.27 + s * 0.257;
    zinc.push(
      rod([x - s * 0.019, 0.37, 0], [x + s * 0.011, 0.37, 0], 0.062, 0.053, 16),
      rod([x - s * 0.053, 0.028, 0], [x - s * 0.009, 0.37, 0], 0.029, 0.018),
    );
    HousingDark.push(rod([x + s * 0.01, 0.37, 0], [x + s * 0.013, 0.37, 0], 0.032, 0.029, 6));
    for (const t of sides) {
      const u = s * 0.178,
        v = 0.01 + t * 0.137;
      zinc.push(rod([u, v, 0.317], [u, v, 0.326], 0.006).applyMatrix4(head));
    }
  }
  // Sealed gland and flexible lead at the back of the flash case.
  zinc.push(rod([0.3, 0.36, -0.22], [0.3, 0.36, -0.267], 0.043, 0.031, 12));
  HousingDark.push(
    rod([0.3, 0.36, -0.26], [0.3, 0.315, -0.32], 0.018),
    rod([0.3, 0.32, -0.32], [0.3, 0.146, -0.318], 0.018),
    rod([0.3, 0.15, -0.318], [0.3, 0.023, -0.186], 0.018),
  );
  fit(scene, "LaneUnit", { HousingDark, CameraGlass, Galvanized: zinc });

  // A service conduit from the pole to the cabinet, and clips for the cable riser.
  fit(scene, "GantryPole", {
    Galvanized: [
      rod([-0.36, 0.54, 0], [-0.19, 0.54, 0], 0.033),
      rod([-0.34, 0.54, 0], [-0.302, 0.54, 0], 0.054, 0.05, 12),
      ...[0.54, 1.55, 2.8, 4.3, 5.36].map((y) => rod([-0.19, y, 0], [-0.19, y + 0.041, 0], 0.039)),
    ],
    HousingDark: [rod([-0.62, 0.79, -0.212], [-0.62, 0.79, -0.232], 0.087, 0.074, 20)],
    Housing: [rod([-0.62, 0.796, -0.23], [-0.62, 0.796, -0.247], 0.069, 0.058, 20)],
  });
  // Only continuous runs belong on the beam. That node stretches along X to the road width,
  // while the cable saddles repeat with the walkway posts at their original diameter.
  fit(scene, "GantryBeam", {
    Galvanized: [-0.159, -0.219].map((z) => rod([0, 0.814, z], [1, 0.814, z], 0.019)),
  });
  fit(scene, "GantryPost", {
    Galvanized: [
      rod([0, 0.787, -0.24], [0, 0.787, -0.137], 0.014),
      rod([0, 0.787, -0.24], [0, 0.928, -0.223], 0.012),
      ...sides.map((s) => rod([0, 0.057, s * 0.31], [0, -0.031, s * 0.047], 0.017)),
    ],
  });
  fit(scene, "PolePost", {
    Galvanized: [1.73, 2.68, 3.63, 4.56].map((y) => rod([0, y, 0], [0, y + 0.03, 0], 0.12, 0.12, 16)),
    HousingDark: [1.15, 1.55].map((y) => rod([-0.321, y, -0.169], [-0.321, y + 0.06, -0.169], 0.013)),
  });
  fit(scene, "WarningSign", {
    Galvanized: [
      rod([0, 5.29, -0.033], [0.82, 5.95, -0.062], 0.027),
      ...[5.09, 5.7].map((y) => rod([0.74, y, -0.049], [2.46, y, -0.049], 0.018)),
    ],
  });
}

const leg = (t: number): Point => [0, 0.03 + t * 1.03, 0.44 - t * 0.39];

export function detailPortableOrbis(scene: Object3D) {
  const yaw = Number(scene.getObjectByName("PortableOrbis")?.userData.headYaw ?? 10);
  const head = new Matrix4().makeRotationY((yaw * Math.PI) / 180).setPosition(0, 1.36, 0);
  const { HousingDark, CameraGlass, ring } = objective(head, [-0.11, 0.02, 0.176], 0.059);
  const aluminium = [ring, rod([-0.24, 0.313, -0.37], [-0.24, 0.332, -0.37], 0.024, 0.02, 6)];
  const rubber = [rod([-0.24, 0.328, -0.37], [-0.234, 0.329, -0.36], 0.015, 0.01)];
  // Hinged collars and flared boots follow each leg, never the swivel of the measuring head.
  for (let i = 0; i < 3; i++) {
    const turn = new Matrix4().makeRotationY((i * 2 * Math.PI) / 3);
    rubber.push(rod(leg(0.022), leg(0.09), 0.025, 0.017, 12).applyMatrix4(turn));
    aluminium.push(
      rod(leg(0.579), leg(0.622), 0.027, 0.026, 12).applyMatrix4(turn),
      rod([-0.032, 0.65, 0.206], [0.032, 0.65, 0.206], 0.009).applyMatrix4(turn),
      rod([-0.03, 1.01, 0.069], [0.03, 1.01, 0.069], 0.016).applyMatrix4(turn),
    );
    const u = -0.14 + i * 0.05;
    HousingDark.push(rod([u, -0.07, -0.19], [u, -0.07, -0.196], 0.01, 0.009).applyMatrix4(head));
  }
  // Graduated pan wheel with three radial grips.
  const TripodMetal = [rod([0, 1.111, 0], [0, 1.141, 0], 0.076, 0.083, 24)];
  for (let i = 0; i < 12; i++) {
    const angle = (i * 2 * Math.PI) / 12;
    const grip = i % 4 === 0;
    const r = grip ? 0.097 : 0.081;
    const radial = (d: number): Point => [Math.sin(angle) * d, 1.126, Math.cos(angle) * d];
    aluminium.push(rod(radial(0.074), radial(r), grip ? 0.009 : 0.004));
  }
  fit(scene, "PortableUnit", { HousingDark, CameraGlass, CaseAlu: aluminium, Rubber: rubber, TripodMetal });
}

export function detailCheckpoint(scene: Object3D) {
  const base = [];
  for (const s of sides) {
    for (const t of sides) {
      const x = 0.144 * s,
        z = 0.144 * t;
      base.push(
        rod([x, 0.038, z], [x, 0.048, z], 0.023, 0.019, 12),
        rod([x, 0.045, z], [x * 0.68, 0.045, z * 0.68], 0.008),
      );
    }
  }
  fit(scene, "Cone", {
    ConeBase: base,
    ConeRed: [rim(0.143, 0.129, 0.017, 32).rotateX(-quarter).translate(0, 0.05, 0)],
  });
  // Keep the telescopic coupling within the bar's two original end caps.
  fit(scene, "ConeBar", {
    BarBlack: sides.map((s) => rod([s * 0.022, 0, 0], [s * 0.053, 0, 0], 0.025, 0.023, 16)),
    BarYellow: [rod([-0.023, 0, 0], [0.023, 0, 0], 0.026, 0.026, 16)],
  });
  fit(scene, "Baton", {
    BatonGrip: [
      rod([0, 0.002, 0], [0, 0.013, 0], 0.022, 0.023, 16),
      rim(0.023, 0.0175, 0.009).rotateX(-quarter).translate(0, 0.159, 0),
      ...sides.map((s) => rod([s * 0.008, 0.116, 0.018], [s * 0.008, 0.134, 0.018], 0.003)),
    ],
  });
  // The warning lens flashes as one piece. A separate, open wire guard leaves its dome visible.
  const guard = [
    rim(0.06, 0.053, 0.009, 24).rotateX(-quarter).translate(0, 1.004, 0),
    rod([0, 0.075, 0], [0, 0.17, 0], 0.036, 0.018, 16),
    rod([0.035, 0.485, 0], [0.049, 0.485, 0], 0.017, 0.016, 12),
  ];
  for (let i = 0; i < 6; i++) {
    const turn = new Matrix4().makeRotationY((i * 2 * Math.PI) / 6);
    guard.push(
      rod([0, 0.9, 0.072], [0, 0.986, 0.07], 0.0035).applyMatrix4(turn),
      rod([0, 0.984, 0.07], [0, 1.009, 0.057], 0.0035).applyMatrix4(turn),
      rod([0, 0.054, 0.123], [0, 0.08, 0.028], 0.007).applyMatrix4(turn),
    );
  }
  fit(scene, "Lamp", { LampStand: guard });
  const hinges = [];
  for (const side of sides) {
    hinges.push(
      rod([side * 0.291, 0.873, 0], [side * 0.316, 0.873, 0], 0.028, 0.024, 16),
      rod([side * 0.295, 0.051, -0.172], [side * 0.23, 0.81, -0.039], 0.009),
    );
  }
  fit(scene, "Sign", { SignFrame: hinges });
}

/** The two window belts lie on the same superellipse sections as the helicopter's cabin.
 * Straight vertical frames would stand away from the glass at the shoulders. */
function cabinSeals(side: number) {
  const seals = [];
  function edge(z: number, v: number): Point {
    const taper = Math.max(0, (z - 1.35) / 1.2);
    const x = (1.15 - 0.03 * taper) * Math.pow(1 - v ** 2.6, 1 / 2.6);
    return [side * x, 0.55 + (1 + v) * (0.875 - 0.02 * taper), z];
  }
  for (const [back, front] of [
    [0, 1.25],
    [1.35, 2.55],
  ]) {
    for (const v of [0.18, 0.8]) seals.push(rod(edge(back, v), edge(front, v), 0.021));
    for (const z of [back, front]) {
      seals.push(rod(edge(z, 0.18), edge(z, 0.62), 0.021), rod(edge(z, 0.62), edge(z, 0.8), 0.021));
    }
  }
  return seals;
}

export function detailPoliceHeli(scene: Object3D) {
  const trim = [],
    metal = [];
  for (const s of sides) {
    trim.push(...cabinSeals(s));
    // Stowed flotation packs inside the skids. Belts wrap the curved covers below the door step.
    const x = s * 1.17;
    for (const z of [-0.75, 0.75]) {
      trim.push(rod([x, 0.18, z - 0.59], [x, 0.18, z + 0.59], 0.104, 0.104, 16));
      for (const end of sides) {
        trim.push(dome([x, 0.18, z + end * 0.59], [0.104, 0.104, 0.138]));
        metal.push(
          rod([x, 0.18, z + end * 0.43], [x, 0.18, z + end * 0.47], 0.109, 0.109, 16),
          rod([x, 0.152, z + end * 0.45], [s * 1.22, 0.05, z + end * 0.45], 0.03),
        );
      }
    }
    // Mount the two nose instruments to the curved belly, keeping the lamp's gimbal free.
    const at = s > 0 ? 3.05 : 2.9;
    const centre = s > 0 ? 0.6 : -0.62;
    metal.push(rod([centre, s > 0 ? 0.51 : 0.573, at], [centre, 0.79, at], 0.061, 0.114, 16));
    trim.push(dome([centre, 0.641, at], [0.161, 0.092, 0.241]));
  }
  metal.push(
    rim(0.084, 0.07, 0.024, 20).translate(0.6, 0.37, 3.194),
    rim(0.04, 0.033, 0.018).translate(0.53, 0.278, 3.177),
  );
  fit(scene, "Body", { Trim: trim, Skid: metal });

  const cuffs = [],
    links = [];
  for (let i = 0; i < 5; i++) {
    const turn = new Matrix4().makeRotationY((i * 2 * Math.PI) / 5);
    cuffs.push(rod([0, 0, 0.36], [0, 0, 0.56], 0.112, 0.091, 12).applyMatrix4(turn));
    links.push(
      rod([0, 0, 0.327], [0.14, -0.024, 0.36], 0.037).applyMatrix4(turn),
      rod([0, -0.09, 0.488], [0, 0.108, 0.488], 0.037, 0.038, 6).applyMatrix4(turn),
    );
  }
  fit(scene, "MainRotor", { Trim: cuffs, Skid: links });
  const tail = [];
  for (let i = 0; i < 4; i++) {
    const turn = new Matrix4().makeRotationX(i * quarter);
    tail.push(
      rod([0, 0.07, 0], [0, 0.215, 0], 0.052, 0.037, 10).applyMatrix4(turn),
      rod([0.05, 0.069, 0], [0.02, 0.22, 0.047], 0.009).applyMatrix4(turn),
    );
  }
  fit(scene, "TailRotor", { Trim: tail });
  fit(scene, "Searchlight", {
    SearchBody: [-0.157, -0.109, -0.061, -0.013].map((z) =>
      rim(0.167 + z * 0.08, 0.128, 0.017, 24).translate(0, 0, z),
    ),
  });
}
