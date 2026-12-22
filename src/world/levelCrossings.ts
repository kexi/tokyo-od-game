import RAPIER from "@dimforge/rapier3d-compat";
import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  type InstancedMesh,
  type Material,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type Scene,
} from "../gpu";
import { positionGeometry, varying, vec3 } from "../gpu/shader";
import { log } from "../log";
import { PROP_GROUPS } from "../physics/groups";
import { reanchorBody } from "../physics/reanchor";
import { UntonemappedBasicMaterial } from "../render/untonemapped";
import { CROSSING_GEAR, CROSSING_LAYOUT } from "./levelCrossingAssumptions";
import type { CrossingState } from "./levelCrossingCycle";
import { pointOn, type PlaceCounts, type PlacedCrossing } from "./levelCrossingPlace";
import { RoadInstances } from "./roadInstances";
import type { RoadGraph } from "./roads";
import { weathered } from "./streetWear";

/**
 * The 踏切's gear and the track either side of the street (the rails in the street itself are the
 * road surface's: roadSurface.ts railCrossingSurface). As a rule, from levelCrossingPlace.ts's
 * placement, for every crossing on the streets round the car, instanced (one draw per part):
 *
 * - G1 At each barrier line, on the left of the traffic approaching it, a 警報機 post: black and yellow,
 *   the 踏切警標 (the yellow and black X) at its top, two red lamps under it facing that traffic
 *   (alternating while the alarm sounds), and on a 第1種 crossing the 遮断機's box with its arm
 *   across the approach (the whole street up to CROSSING_GEAR.armMaxLength; on a wider street the
 *   approach's half, leaving the way out open as wide streets do). 第3種: post, X and lamps; 第4種:
 *   the X alone. Where a signal runs the crossing (`signalled`) there is no gear.
 * - G2 Each track goes on past the street's edge to CROSSING_LAYOUT.trackBeyondRoad: ballast, sleepers
 *   and two rails on the ground. Ground tracks between crossings are not drawn.
 * - G3 Moving parts follow the crossing's cycle (levelCrossingCycle.ts, through `update`): the arms
 *   turn from upright (0) to across the road (1), the lamps alternate. Only crossings whose state
 *   changed are written.
 */

type Gear = {
  crossing: PlacedCrossing;
  /** Instance indices of its lamps (pairs: left, right) and arms. */
  lamps: number[];
  arms: Array<{ index: number; pivot: Vector3; across: Vector3; along: Vector3; length: number }>;
  /** Where its alarm sounds (the middle, 2 m up), for the audio. */
  anchor: Object3D;
  lastKey: string;
};

const LAMP_ON = new Color(3.2, 0.06, 0.03);
const LAMP_OFF = new Color(0.12, 0.02, 0.02);
/** Each lamp of the pair lights this long (s) in turn while the alarm sounds. */
const LAMP_HALF_S = 0.5;
const GAUGE_DEFAULT = 1.067;

/**
 * Yellow and black bands on a canvas `w` × `h`: `count` pairs along its length (the longer side),
 * slanted when `diagonal`. Why a canvas and not a texture's repeat: the game's textures have none.
 */
function stripes(
  colours: [string, string],
  w: number,
  h: number,
  count: number,
  diagonal: boolean,
): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = colours[0];
    g.fillRect(0, 0, w, h);
    g.fillStyle = colours[1];
    const isTall = h > w;
    const long = isTall ? h : w;
    const short = isTall ? w : h;
    const band = long / count / 2;
    const slant = diagonal ? short : 0;
    for (let k = -short; k < long + short; k += band * 2) {
      g.beginPath();
      const quad: Array<[number, number]> = [
        [k, 0],
        [k + band, 0],
        [k + band + slant, short],
        [k + slant, short],
      ];
      quad.forEach(([a, b], n) => {
        const [x, y] = isTall ? [b, a] : [a, b];
        if (n === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.fill();
    }
  }
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** The shared parts (made on first use: the canvases need a document). */
type Kit = {
  post: BufferGeometry;
  board: BufferGeometry;
  lampBox: BufferGeometry;
  lens: BufferGeometry;
  gateBox: BufferGeometry;
  arm: BufferGeometry;
  ballast: BufferGeometry;
  sleeper: BufferGeometry;
  rail: BufferGeometry;
  striped: MeshStandardMaterial;
  crossbuck: MeshStandardMaterial;
  black: MeshStandardMaterial;
  armPaint: MeshStandardMaterial;
  lensMaterial: UntonemappedBasicMaterial;
  stone: MeshStandardMaterial;
  wood: MeshStandardMaterial;
  steel: MeshStandardMaterial;
};

let kit: Kit | null = null;
function kitOf(): Kit {
  if (kit) return kit;
  const g = CROSSING_GEAR.value;
  const post = new CylinderGeometry(0.08, 0.08, g.postHeight, 10);
  post.translate(0, g.postHeight / 2, 0);
  const board = new BoxGeometry(g.crossbuckArm, 0.2, 0.03);
  const lampBox = new BoxGeometry(g.lampSpacing + 0.45, 0.42, 0.18);
  const lens = new CylinderGeometry(0.15, 0.15, 0.02, 16);
  lens.rotateX(Math.PI / 2);
  const gateBox = new BoxGeometry(0.4, 1.1, 0.35);
  gateBox.translate(0, 0.55, 0);
  // The arm: 1 m long from its pivot along +X (scaled to its length), round-ish.
  const arm = new BoxGeometry(1, 0.08, 0.06);
  arm.translate(0.5, 0, 0);
  const ballast = new BoxGeometry(1, 0.3, 1);
  ballast.translate(0, -0.05, 0);
  const sleeper = new BoxGeometry(2.0, 0.14, 0.22);
  sleeper.translate(0, 0.12, 0);
  const rail = new BoxGeometry(0.065, 0.15, 1);
  rail.translate(0, 0.26, 0);
  const tiger = stripes(["#f2c200", "#111111"], 16, 256, 9, true);
  const armStripes = stripes(["#f2c200", "#111111"], 512, 8, 8, false);
  kit = {
    post,
    board,
    lampBox,
    lens,
    gateBox,
    arm,
    ballast,
    sleeper,
    rail,
    striped: new MeshStandardMaterial({ map: tiger, roughness: 0.6 }),
    crossbuck: new MeshStandardMaterial({
      map: stripes(["#f5c400", "#141414"], 128, 32, 3, true),
      roughness: 0.5,
      emissive: new Color(0.08, 0.06, 0),
    }),
    black: new MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6 }),
    armPaint: new MeshStandardMaterial({ map: armStripes, roughness: 0.5 }),
    lensMaterial: new UntonemappedBasicMaterial(),
    stone: new MeshStandardMaterial({ color: 0x77736c, roughness: 1 }),
    wood: new MeshStandardMaterial({ color: 0x8a8580, roughness: 0.9 }),
    steel: new MeshStandardMaterial({ color: 0x9c9a96, roughness: 0.35, metalness: 0.7 }),
  };
  // Iron and timber that trains shake and nobody washes.
  for (const m of [kit.striped, kit.crossbuck, kit.black]) weathered(m, { dirt: 1, rust: 0.55 });
  weathered(kit.steel, { dirt: 0.6, rust: 0.9, splash: false });
  for (const m of [kit.stone, kit.wood]) weathered(m, { dirt: 1.4, rust: 0.4, splash: false });
  // The arm swings: its dirt is its own.
  weathered(kit.armPaint, {
    dirt: 0.9,
    rust: 0.4,
    splash: false,
    on: varying(positionGeometry).mul(vec3(4, 1, 1)),
  });
  return kit;
}

export class LevelCrossings {
  private readonly instances = new RoadInstances();
  private meshes: InstancedMesh[] = [];
  private gear: Gear[] = [];
  private lensMesh: InstancedMesh | null = null;
  private armMesh: InstancedMesh | null = null;
  private body: RAPIER.RigidBody | null = null;
  /** The posts' feet as last stood up, for what keeps clear of them. */
  feet: Vector3[] = [];

  constructor(
    private readonly scene: Scene,
    private readonly groundAt: (x: number, z: number) => number | null,
    private readonly world: RAPIER.World,
  ) {}

  /** Stand the gear and the track ends of `crossings` (placed on `graph`). */
  rebuild(
    graph: RoadGraph,
    crossings: readonly PlacedCrossing[],
    counts: Pick<PlaceCounts, "noStreet" | "noTrack" | "noStop"> = { noStreet: 0, noTrack: 0, noStop: 0 },
  ): void {
    this.clear(true);
    const k = kitOf();
    const g = CROSSING_GEAR.value;
    const { trackBeyondRoad } = CROSSING_LAYOUT.value;
    const ground = (p: Vector3) => this.groundAt(p.x, p.z) ?? 0;
    const up = new Vector3(0, 1, 0);
    const lists = {
      post: [] as Matrix4[],
      board: [] as Matrix4[],
      lampBox: [] as Matrix4[],
      lens: [] as Matrix4[],
      gateBox: [] as Matrix4[],
      arm: [] as Matrix4[],
      ballast: [] as Matrix4[],
      sleeper: [] as Matrix4[],
      rail: [] as Matrix4[],
    };
    /** X across (right of the facing), Y up, Z toward the viewer the part faces. */
    const facing = (toward: Vector3, at: Vector3) => {
      const z = toward.clone().setY(0).normalize();
      const x = new Vector3().crossVectors(up, z).normalize();
      return new Matrix4().makeBasis(x, up, z).setPosition(at);
    };
    const feet: Vector3[] = [];
    for (const c of crossings) {
      const seg = c.seg;
      const half = seg.line.width / 2;
      // G2: the track either side of the street.
      for (const t of c.tracks) {
        const centre = pointOn(graph, seg, t.s, 0);
        const inStreet = half / t.sin + 0.3;
        for (const side of [1, -1]) {
          for (let d = inStreet; d < inStreet + trackBeyondRoad; d += 0.6) {
            const p = centre.clone().addScaledVector(t.dir, side * d);
            p.y = ground(p);
            const m = facing(t.dir, p);
            lists.sleeper.push(m);
          }
          const mid = centre.clone().addScaledVector(t.dir, side * (inStreet + trackBeyondRoad / 2));
          mid.y = ground(mid);
          const basis = facing(t.dir, mid);
          lists.ballast.push(basis.clone().multiply(new Matrix4().makeScale(3, 1, trackBeyondRoad)));
          const across = new Vector3().crossVectors(up, t.dir).normalize();
          for (const r of [1, -1]) {
            const at = mid.clone().addScaledVector(across, (r * GAUGE_DEFAULT) / 2);
            lists.rail.push(facing(t.dir, at).multiply(new Matrix4().makeScale(1, 1, trackBeyondRoad)));
          }
        }
      }
      if (c.signalled) continue;
      // G1: a post at each barrier line, on the left of the traffic coming to it.
      const gear: Gear = {
        crossing: c,
        lamps: [],
        arms: [],
        anchor: new Object3D(),
        lastKey: "",
      };
      gear.anchor.position.copy(c.centre).setY(ground(c.centre) + 2);
      for (const [s, travel] of [
        [c.barrierLo, 1],
        [c.barrierHi, -1],
      ] as const) {
        const along = graph.sample(seg, s).dir.clone().multiplyScalar(travel);
        const lateral = travel * (half + 0.5);
        const foot = pointOn(graph, seg, s, lateral);
        foot.y = ground(foot);
        feet.push(foot);
        const toDriver = along.clone().negate();
        if (c.gear.hasAlarm) lists.post.push(facing(toDriver, foot));
        // The X: two boards at ±35° (a 4th-class crossing: on a short post of the same).
        const xAt = foot.clone().setY(foot.y + (c.gear.hasAlarm ? g.crossbuckHeight : 2.2));
        if (!c.gear.hasAlarm)
          lists.post.push(facing(toDriver, foot).multiply(new Matrix4().makeScale(1, 2.3 / g.postHeight, 1)));
        for (const angle of [0.61, -0.61]) {
          const m = facing(toDriver, xAt.clone().addScaledVector(toDriver, 0.1)).multiply(
            new Matrix4().makeRotationZ(angle),
          );
          lists.board.push(m);
        }
        if (c.gear.hasAlarm) {
          const lampAt = foot
            .clone()
            .setY(foot.y + g.lampHeight)
            .addScaledVector(toDriver, 0.12);
          lists.lampBox.push(facing(toDriver, lampAt));
          const right = new Vector3().crossVectors(up, toDriver).normalize();
          for (const side of [-1, 1]) {
            const lensAt = lampAt
              .clone()
              .addScaledVector(right, (side * g.lampSpacing) / 2)
              .addScaledVector(toDriver, 0.1);
            gear.lamps.push(lists.lens.length);
            lists.lens.push(facing(toDriver, lensAt));
          }
        }
        if (c.gear.hasArms) {
          const box = foot.clone().addScaledVector(along, -0.4);
          lists.gateBox.push(facing(toDriver, box));
          const width = seg.line.width;
          const length = width - 0.6 <= g.armMaxLength ? width - 0.6 : Math.min(g.armMaxLength, width / 2);
          const across = leftOfTravel(along).negate(); // from the left post toward the right
          const pivot = box.clone().setY(box.y + g.armHeight);
          gear.arms.push({ index: lists.arm.length, pivot, across, along, length });
          lists.arm.push(armMatrix(pivot, across, along, length, 0));
        }
      }
      this.gear.push(gear);
    }
    const one = (geometry: BufferGeometry, material: Material, list: Matrix4[], shadow = true) => {
      if (list.length === 0) return null;
      const mesh = this.instances.take(geometry, material, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      this.scene.add(mesh);
      this.meshes.push(mesh);
      return mesh;
    };
    one(k.post, k.striped, lists.post);
    one(k.board, k.crossbuck, lists.board);
    one(k.lampBox, k.black, lists.lampBox);
    one(k.gateBox, k.black, lists.gateBox);
    this.armMesh = one(k.arm, k.armPaint, lists.arm);
    one(k.ballast, k.stone, lists.ballast, false);
    one(k.sleeper, k.wood, lists.sleeper, false);
    one(k.rail, k.steel, lists.rail, false);
    this.lensMesh = one(k.lens, k.lensMaterial, lists.lens, false);
    if (this.lensMesh) for (let i = 0; i < lists.lens.length; i++) this.lensMesh.setColorAt(i, LAMP_OFF);
    this.instances.end();
    this.feet = feet;
    this.addColliders(feet);
    log("level_crossings_built", {
      crossings: crossings.length,
      signalled: crossings.filter((c) => c.signalled).length,
      posts: lists.post.length,
      arms: lists.arm.length,
      tracks: crossings.reduce((n, c) => n + c.tracks.length, 0),
      noStreet: counts.noStreet,
      noTrack: counts.noTrack,
      noStop: counts.noStop,
    });
  }

  /**
   * G3: the arms and lamps for the game's time (`state` of a crossing, trafficControl.ts
   * crossingStateOf), and the alarms sounding now (for the audio), nearest first.
   */
  update(
    seconds: number,
    state: (c: PlacedCrossing) => CrossingState,
  ): Array<{ key: object; anchor: Object3D }> {
    const sounding: Array<{ key: object; anchor: Object3D }> = [];
    let lampsTouched = false;
    let armsTouched = false;
    const flip = Math.floor(seconds / LAMP_HALF_S) % 2;
    for (const gear of this.gear) {
      const st = state(gear.crossing);
      if (st.isAlarm) sounding.push({ key: gear, anchor: gear.anchor });
      const key = `${st.isAlarm ? flip : "x"}:${st.armDown.toFixed(3)}`;
      if (key === gear.lastKey) continue;
      gear.lastKey = key;
      if (this.lensMesh)
        gear.lamps.forEach((index, i) => {
          const isLit = st.isAlarm && i % 2 === flip;
          this.lensMesh?.setColorAt(index, isLit ? LAMP_ON : LAMP_OFF);
          lampsTouched = true;
        });
      if (this.armMesh)
        for (const arm of gear.arms) {
          this.armMesh.setMatrixAt(
            arm.index,
            armMatrix(arm.pivot, arm.across, arm.along, arm.length, st.armDown),
          );
          armsTouched = true;
        }
    }
    if (lampsTouched && this.lensMesh?.instanceColor) this.lensMesh.instanceColor.needsUpdate = true;
    if (armsTouched && this.armMesh) this.armMesh.instanceMatrix.needsUpdate = true;
    return sounding;
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    this.instances.reanchor(matrix);
    for (const g of this.gear) {
      g.anchor.position.applyMatrix4(matrix);
      for (const a of g.arms) {
        a.pivot.applyMatrix4(matrix);
        a.across.applyQuaternion(rotation);
        a.along.applyQuaternion(rotation);
      }
    }
    for (const f of this.feet) f.applyMatrix4(matrix);
    if (this.body) reanchorBody(this.body, matrix, rotation);
  }

  clear(reuse = false): void {
    if (reuse) this.instances.begin();
    else this.instances.clear();
    for (const m of this.meshes) this.scene.remove(m);
    this.meshes = [];
    this.gear = [];
    this.lensMesh = null;
    this.armMesh = null;
    if (this.body) this.world.removeRigidBody(this.body);
    this.body = null;
  }

  /** The posts are solid for cars and people, as the signal poles are; the arms are not. */
  private addColliders(feet: readonly Vector3[]): void {
    if (feet.length === 0) return;
    const h = CROSSING_GEAR.value.postHeight;
    this.body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const p of feet)
      this.world.createCollider(
        RAPIER.ColliderDesc.cylinder(h / 2, 0.12)
          .setTranslation(p.x, p.y + h / 2, p.z)
          .setCollisionGroups(PROP_GROUPS),
        this.body,
      );
  }
}

/** Left of a level travel direction (Japan's kerb side), unit. */
function leftOfTravel(along: Vector3): Vector3 {
  return new Vector3(along.z, 0, -along.x).normalize();
}

const scratch = new Matrix4();
/**
 * The arm at `pivot`: pointing `across` the street when down (1), upright when up (0), turning about
 * the street's way (`along`).
 */
function armMatrix(pivot: Vector3, across: Vector3, along: Vector3, length: number, down: number): Matrix4 {
  const up = new Vector3(0, 1, 0);
  const angle = ((1 - down) * Math.PI) / 2;
  const x = across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
  const z = along.clone().setY(0).normalize();
  const y = new Vector3().crossVectors(z, x).normalize();
  return scratch.clone().makeBasis(x.multiplyScalar(length), y, z).setPosition(pivot);
}
