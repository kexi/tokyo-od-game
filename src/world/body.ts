import {
  type BufferGeometry,
  type Material,
  Mesh,
  type Object3D,
  Quaternion,
  Sphere,
  Vector3,
  Vector4,
} from "../gpu";
import {
  attribute,
  cameraViewMatrix,
  cross,
  float,
  int,
  mix,
  modelWorldMatrix,
  type Node,
  normalize,
  positionLocal,
  raw,
  uniformArray,
  varying,
  vec4,
} from "../gpu/shader";

/**
 * People made of one skin (scripts/blender/body.py) and bent by their joints. The joints are the plain
 * nodes the poses have always turned (human.ts HumanModel: shoulders, elbows, hips, knees, and now the ankles); a
 * vertex's second UV says which joint bends it and how far (0…1) it goes along with that joint's
 * lower part.
 *
 * A vertex is turned about its joint by that share of the joint's own turn. Why not a mix of two matrices, the
 * usual skinning: halfway round a bend it pulls the skin in toward the joint, and a knee at 110° (a
 * cyclist's, someone sitting) closes to a pinch. A turn keeps its distance, so the limb keeps its girth.
 */

/** Right, left of each: the order of body.py's joint numbers. */
export type BodyJoints = {
  arms: readonly [Object3D, Object3D];
  forearms: readonly [Object3D, Object3D];
  legs: readonly [Object3D, Object3D];
  shins: readonly [Object3D, Object3D];
  feet: readonly [Object3D, Object3D];
};
const JOINTS = 10;
/** The joint a joint hangs from: elbows from shoulders, knees from hips, ankles from knees. */
const PARENT = [-1, -1, 0, 1, -1, -1, 4, 5, 6, 7] as const;
/** Per joint: the turn above it, the turn below it, where it is, where it was modelled. */
const ROWS = 4;

const local = new Vector3();

/** One person's joints as the shader reads them, worked out again only when one of them has turned. */
export class BodyPose {
  readonly values = Array.from({ length: JOINTS * ROWS }, () => new Vector4(0, 0, 0, 1));
  private readonly joints: readonly Object3D[];
  private readonly turns = Array.from({ length: JOINTS }, () => new Quaternion());
  private readonly places = Array.from({ length: JOINTS }, () => new Vector3());
  /** The joints' own turns `values` was made from. */
  private readonly seen = new Float64Array(JOINTS * 4).fill(Number.NaN);

  constructor({ arms, forearms, legs, shins, feet }: BodyJoints) {
    this.joints = [...arms, ...forearms, ...legs, ...shins, ...feet];
    const rest = this.places.map(() => new Vector3());
    for (const [k, joint] of this.joints.entries()) {
      rest[k].copy(joint.position);
      if (PARENT[k] >= 0) rest[k].add(rest[PARENT[k]]);
      this.values[k * ROWS + 3].set(rest[k].x, rest[k].y, rest[k].z, 0);
    }
  }

  private hasTurned(): boolean {
    let turned = false;
    for (let k = 0; k < JOINTS; k++) {
      const q = this.joints[k].quaternion;
      const { seen } = this;
      const at = k * 4;
      if (seen[at] === q.x && seen[at + 1] === q.y && seen[at + 2] === q.z && seen[at + 3] === q.w) continue;
      seen[at] = q.x;
      seen[at + 1] = q.y;
      seen[at + 2] = q.z;
      seen[at + 3] = q.w;
      turned = true;
    }
    return turned;
  }

  update(): Vector4[] {
    if (!this.hasTurned()) return this.values;
    for (let k = 0; k < JOINTS; k++) {
      const joint = this.joints[k];
      const above = PARENT[k];
      const turn = this.turns[k].copy(joint.quaternion);
      const place = this.places[k].copy(joint.position);
      const row = k * ROWS;
      if (above >= 0) {
        turn.premultiply(this.turns[above]);
        place.copy(local.copy(joint.position).applyQuaternion(this.turns[above])).add(this.places[above]);
        this.values[row].copy(this.turns[above]);
      }
      // The same turn has two quaternions; the mix needs the one on the upper part's side.
      const upper = this.values[row];
      const facing = upper.x * turn.x + upper.y * turn.y + upper.z * turn.z + upper.w * turn.w;
      const sign = facing < 0 ? -1 : 1;
      this.values[row + 1].set(sign * turn.x, sign * turn.y, sign * turn.z, sign * turn.w);
      this.values[row + 2].set(place.x, place.y, place.z, 0);
    }
    return this.values;
  }
}

/** What a mesh needs of a pose: the rows for the shader. */
type Posed = { update(): Vector4[] };

/** A part of a person that bends: the geometry and material are shared, the pose is the person's. */
export class BodyMesh extends Mesh {
  constructor(
    geometry: BufferGeometry,
    material: Material | Material[],
    readonly pose: Posed,
  ) {
    super(geometry, material);
  }

  /** The copy keeps the pose of this moment (a replay's stand-ins, main.ts playReplay). */
  override clone(recursive = true): BodyMesh {
    const still = this.pose.update().map((v) => v.clone());
    const copy = new BodyMesh(this.geometry, this.material, { update: () => still });
    return this.copyTo(copy, recursive);
  }
}

const REST = Array.from({ length: JOINTS * ROWS }, () => new Vector4(0, 0, 0, 1));
const posed = uniformArray(REST, "vec4").onObjectUpdate((mesh) =>
  mesh instanceof BodyMesh ? mesh.pose.update() : REST,
);

const bend = attribute("uv1", "vec2");
const row = int(bend.x.add(0.5)).mul(ROWS);
const turn = normalize(mix(posed.element(row), posed.element(row.add(1)), bend.y));
/** `v` turned by the quaternion `q`. */
const turned = (v: Node, q: Node): Node => {
  const twice = cross(q.xyz, v).mul(2);
  return v.add(twice.mul(q.w)).add(cross(q.xyz, twice));
};
const bentPosition = turned(positionLocal.sub(posed.element(row.add(3)).xyz), turn).add(
  posed.element(row.add(2)).xyz,
);
const bentNormal = varying(
  modelWorldMatrix.mul(vec4(turned(raw("vec3", "input.normal"), turn), float(0))).xyz,
);

const bentMaterials = new WeakMap<Material, Material>();
/**
 * A loaded material that bends its mesh; clones of it (the tints) bend too. Why not the material itself: the
 * hands and the head are one material in the file, and the head does not bend.
 */
function bent(m: Material): Material {
  let copy = bentMaterials.get(m);
  if (!copy) {
    copy = m.clone();
    copy.positionNode = bentPosition;
    copy.normalNode = normalize(cameraViewMatrix.mul(vec4(bentNormal, float(0))).xyz);
    bentMaterials.set(m, copy);
  }
  return copy;
}

/** Nobody reaches further than this from the middle of the body, whatever the pose. */
const REACH = new Sphere(new Vector3(0, 0.9, 0), 1.25);

/** Readies a loaded body (one skin, several materials) to be shared by everyone who wears it. */
export function prepareBody(body: Object3D): void {
  body.traverse((m) => {
    if (!(m instanceof Mesh)) return;
    if (!m.geometry.getAttribute("uv1")) throw new Error(`${body.name} does not say how it bends`);
    m.geometry.boundingSphere = REACH.clone();
    m.material = bent(m.material as Material);
  });
}

/** Puts a loaded body on a person: its meshes, in `pose`, under `parent`. */
export function wearBody(
  body: Object3D,
  parent: Object3D,
  pose: BodyPose,
  dye: (m: Material) => Material = (m) => m,
): void {
  body.traverse((m) => {
    if (!(m instanceof Mesh)) return;
    const worn = new BodyMesh(m.geometry, dye(m.material as Material), pose);
    worn.name = m.name;
    worn.castShadow = m.castShadow;
    worn.userData.shared = true; // template geometry: never dispose per person
    parent.add(worn);
  });
}
