import { Group, Mesh, MeshStandardMaterial, PointLight, Vector3, type Scene } from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import type { Pedestrian } from "../world/pedestrians";
import type { SpatialAudio } from "./spatialAudio";
import { leftOf, type RoadGraph, type Segment } from "../world/roads";
import { sharedDraco } from "../render/draco";
import { log } from "../log";
import { JUMP_METRES } from "./motion";
import { bodyMirrorsSky } from "./carPaint";
import { detailVehicle } from "./vehicleDetail";
import { createVehicle } from "./vehicleModels";

export type ResponderKind = "ambulance" | "police";
export type IncidentEvent =
  | { type: "hitAndRun" }
  | { type: "notReported" }
  | { type: "arrived"; kind: ResponderKind }
  | { type: "rescued" }
  | { type: "closed" }
  | { type: "arrested"; later: boolean }
  | null;

type Responder = {
  kind: ResponderKind;
  root: Group;
  /** The red lamps' materials, left and right. */
  beacons: MeshStandardMaterial[][];
  light: PointLight;
  path: Vector3[];
  progress: number;
  arrivedAt: number | null;
  /** Sounding (game/spatialAudio.ts places it on the vehicle and shifts it by Doppler). */
  siren: boolean;
};

type Incident = {
  victim: Pedestrian;
  at: Vector3;
  startedAt: number;
  ambulanceCalled: boolean;
  policeCalled: boolean;
  fled: boolean;
  rescued: boolean;
  /** Where the player was last frame (null until the first update sees them). */
  last: Vector3 | null;
  /**
   * Since when the player, put down by a jump more than LEAVE_DISTANCE from the scene, has stayed
   * away: the leaving check and the 119 deadline are held (null: not held).
   */
  jumpedAwaySince: number | null;
  /** Time held so far (ms), left out of the 119 deadline. */
  heldMs: number;
};

export const REPORT_LIMIT_MS = 60_000; // time to call 119 before it counts as leaving the victim
export const LEAVE_DISTANCE = 80; // metres from the scene
const SPEED: Record<ResponderKind, number> = { ambulance: 11, police: 12 }; // m/s
const APPROACH: Record<ResponderKind, number> = { ambulance: 260, police: 320 };
/** The patrol car stops this far short of the scene, behind the ambulance (m). */
const POLICE_SHORT_M = 9;
/**
 * The way in (approachPath): the street within `reachM` of the scene, walked outward over at most
 * `streets` streets at least `widthM` wide, a point every `stepM`, `leftM` left of the axis coming in.
 */
const WAY_IN = { reachM: 60, streets: 24, widthM: 4, stepM: 8, leftM: 2.5 } as const;
/** After it got there: the ambulance leaves with the victim, the police are done with the scene. */
const RESCUE_AFTER_MS = 5000;
const POLICE_DONE_MS = 6000;
/** ひき逃げ: the patrol car this near (m) for this long (s) catches the driver; past IDENTIFIED_AFTER_MS they are identified later. */
const CATCH_M = 8;
/** The called vehicles' two lamps change over this often (ms). */
const RESPONDER_BLINK_MS = 250;
/** The patrol car sets off this far east and as far south of the driver (m). */
const CHASE_FROM_M = 70;
const CATCH_S = 1.5;
const IDENTIFIED_AFTER_MS = 90_000;

/** How the card says a way still to go: in km from `kmFromM`, else to the next `roundM`; in minutes from `minutesFromS`. */
export const EN_ROUTE = { kmFromM: 950, roundM: 10, minutesFromS: 90 } as const;

/** Which of the patrol cars' wear and dirt it has (vehicleModels.ts). */
const PATROL_LOOK = 3;

/**
 * 高規格救急車 modelled in Blender (scripts/blender/ambulance.py → public/models/ambulance.glb)
 * with agy's decals; its BeaconL / BeaconR materials are the two halves of the light bar.
 */
let ambulanceModel: Group | null = null;
export async function loadAmbulanceModel(): Promise<void> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/ambulance.glb`);
  detailVehicle(gltf.scene, "ambulance");
  gltf.scene.traverse((o) => {
    if (o instanceof Mesh) for (const m of [o.material].flat()) bodyMirrorsSky(m);
  });
  ambulanceModel = gltf.scene;
}

/**
 * The ambulance or a black-and-white patrol car, both facing +Z with the ground at y = 0, their red beacons dark.
 * Without the models (the tests) there is only the light.
 */
function createResponder(kind: ResponderKind): Omit<Responder, "path" | "progress" | "arrivedAt" | "siren"> {
  const root = new Group();
  const beacons: MeshStandardMaterial[][] = [[], []];
  if (kind === "ambulance" && ambulanceModel) {
    const model = ambulanceModel.clone(true);
    model.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list as MeshStandardMaterial[]) {
        const side = ["BeaconL", "BeaconR"].indexOf(m.name);
        if (side < 0 || beacons[side].includes(m)) continue;
        m.emissive.setHex(0xff1010);
        beacons[side].push(m);
      }
    });
    root.add(model);
  } else if (kind === "police") {
    const car = createVehicle("patrol", PATROL_LOOK);
    if (car) {
      root.add(car.object);
      beacons.splice(0, 2, ...car.beacons);
    }
  }
  const light = new PointLight(0xff2020, 0, 30, 1.5);
  light.position.set(0, kind === "ambulance" ? 2.75 : 1.75, kind === "ambulance" ? 1.1 : 0);
  root.add(light);
  root.traverse((o) => {
    if (o instanceof Mesh) o.castShadow = true;
  });
  root.visible = false;
  return { kind, root, beacons, light };
}

/**
 * Accident response after hitting a pedestrian (道路交通法 第72条第1項: 救護義務・報告義務).
 * The player phones 119 (ambulance) and 110 (police); both drive in along the road network with
 * sirens and red beacons. Leaving without calling 119 is ひき逃げ; never calling 110 is 報告義務違反.
 */
export class EmergencyResponse {
  incident: Incident | null = null;
  /** ひき逃げ: a patrol car chasing the player who left the victim. */
  pursuit: { startedAt: number; closeFor: number } | null = null;
  private readonly responders: Record<ResponderKind, Responder>;

  constructor(
    scene: Scene,
    private readonly audio: Pick<SpatialAudio, "siren">,
    private readonly groundAt: (x: number, z: number) => number | null,
  ) {
    const make = (kind: ResponderKind): Responder => ({
      ...createResponder(kind),
      path: [],
      progress: 0,
      arrivedAt: null,
      siren: false,
    });
    this.responders = { ambulance: make("ambulance"), police: make("police") };
    for (const r of Object.values(this.responders)) scene.add(r.root);
  }

  get active(): boolean {
    return this.incident !== null;
  }

  start(victim: Pedestrian, now: number): void {
    if (this.incident) return;
    this.incident = {
      victim,
      at: victim.object.position.clone(),
      startedAt: now,
      ambulanceCalled: false,
      policeCalled: false,
      fled: false,
      rescued: false,
      last: null,
      jumpedAwaySince: null,
      heldMs: 0,
    };
  }

  isCalled(kind: ResponderKind): boolean {
    const inc = this.incident;
    return inc ? (kind === "ambulance" ? inc.ambulanceCalled : inc.policeCalled) : false;
  }

  /** The operator has enough information: send the vehicle. */
  dispatch(kind: ResponderKind, graph: RoadGraph | null): boolean {
    const inc = this.incident;
    if (!inc || this.isCalled(kind)) return false;
    if (kind === "ambulance") inc.ambulanceCalled = true;
    else inc.policeCalled = true;
    const r = this.responders[kind];
    r.path = approachPath(graph, inc.at, APPROACH[kind], kind === "police" ? POLICE_SHORT_M : 0);
    r.progress = 0;
    r.arrivedAt = null;
    r.root.visible = true;
    this.startSiren(r);
    return true;
  }

  secondsLeft(now: number): number {
    return this.incident
      ? Math.max(0, Math.ceil((REPORT_LIMIT_MS - this.elapsed(this.incident, now)) / 1000))
      : 0;
  }

  /**
   * Where a called vehicle is and how far it still has to go along its way in (metres, seconds),
   * for the incident panel and the radar; null when it is not on its way (not called, or there).
   */
  enRoute(
    kind: ResponderKind,
  ): { position: Vector3; heading: number; metres: number; seconds: number } | null {
    const r = this.responders[kind];
    if (!this.isCalled(kind) || r.arrivedAt !== null || r.path.length < 2) return null;
    const metres = Math.max(0, pathLength(r.path) - r.progress);
    return {
      position: r.root.position,
      heading: r.root.rotation.y,
      metres,
      seconds: Math.ceil(metres / SPEED[kind]),
    };
  }

  /** The scene of the incident (the victim's place), while one is open. */
  get scene(): Vector3 | null {
    return this.incident?.at ?? null;
  }

  eta(kind: ResponderKind): number | null {
    const r = this.responders[kind];
    if (!this.isCalled(kind) || r.arrivedAt !== null) return null;
    return Math.max(0, Math.ceil((pathLength(r.path) - r.progress) / SPEED[kind]));
  }

  /** Re-anchoring: keep the scene and routes glued to the world. */
  transform(offset: (p: Vector3) => Vector3): void {
    if (!this.incident) return;
    offset(this.incident.at);
    // The player moves with the world: last frame's place too, or the re-anchoring is a jump.
    if (this.incident.last) offset(this.incident.last);
    for (const r of Object.values(this.responders)) {
      for (const p of r.path) offset(p);
      offset(r.root.position);
    }
  }

  update(
    dt: number,
    now: number,
    player: Vector3,
    playerSpeed: number,
    rescue: (p: Pedestrian) => void,
  ): IncidentEvent {
    const chase = this.updatePursuit(dt, now, player, playerSpeed);
    if (chase) return chase;
    const inc = this.incident;
    if (!inc) return null;
    const blink = Math.floor(now / RESPONDER_BLINK_MS) % 2;
    for (const r of Object.values(this.responders)) {
      r.beacons.forEach((side, i) => {
        for (const m of side) m.emissiveIntensity = (i === 0) === (blink === 1) ? 3 : 0.2;
      });
      r.light.intensity = r.root.visible ? (blink ? 25 : 8) : 0;
    }

    const isAway = player.distanceTo(inc.at) > LEAVE_DISTANCE;
    this.followJumps(inc, player, now, isAway);
    // Away by a jump is not leaving (followJumps): neither the distance nor the deadline counts.
    const hasLeft = isAway && inc.jumpedAwaySince === null;
    const isOverdue = this.elapsed(inc, now) > REPORT_LIMIT_MS;
    if (!inc.ambulanceCalled && !inc.fled && (hasLeft || isOverdue)) {
      // A bystander calls instead; the driver is booked for leaving the victim.
      inc.fled = true;
      this.dispatch("ambulance", null);
      this.startPursuit(now, player);
      return { type: "hitAndRun" };
    }

    for (const r of Object.values(this.responders)) {
      // The patrol car is driven by updatePursuit while chasing a fleeing driver.
      const isPursuing = r.kind === "police" && this.pursuit !== null;
      if (!this.isCalled(r.kind) || r.arrivedAt !== null || isPursuing || r.path.length < 2) continue;
      r.progress += SPEED[r.kind] * dt;
      const { pos, dir } = pointAlong(r.path, r.progress);
      const g = this.groundAt(pos.x, pos.z) ?? pos.y;
      r.root.position.set(pos.x, g, pos.z);
      r.root.rotation.set(0, Math.atan2(dir.x, dir.z), 0);
      this.updateSiren(r);
      if (r.progress >= pathLength(r.path)) {
        r.arrivedAt = now;
        this.stopSiren(r);
        return { type: "arrived", kind: r.kind };
      }
    }

    const amb = this.responders.ambulance;
    if (!inc.rescued && amb.arrivedAt !== null && now - amb.arrivedAt > RESCUE_AFTER_MS) {
      inc.rescued = true;
      rescue(inc.victim);
      amb.root.visible = false;
      return { type: "rescued" };
    }
    const pol = this.responders.police;
    const isPoliceDone = pol.arrivedAt !== null && now - pol.arrivedAt > POLICE_DONE_MS;
    if (inc.rescued && (isPoliceDone || hasLeft)) {
      const unreported = !inc.policeCalled;
      this.close();
      return unreported ? { type: "notReported" } : { type: "closed" };
    }
    return null;
  }

  /**
   * Holds the scene while a jump has put the player away from it, and lets it go once they are
   * back within LEAVE_DISTANCE (driving back, or another jump). A frame's move longer than
   * JUMP_METRES (motion.ts) is a jump: 移動, 復帰, a respawn, debug place.
   *
   * Why not close the scene on a jump: every jump (warp, respawn, debug place, start) would have to
   * tell this module, and one missed is the bug again; looking at the moves needs no call site.
   * Why not count only the distance driven: the scene would then follow the player to wherever
   * they were put down, and 80 m driven there would book ひき逃げ at a scene they cannot see.
   */
  private followJumps(inc: Incident, player: Vector3, now: number, isAway: boolean): void {
    const last = inc.last;
    inc.last = player.clone();
    if (!last) return;
    const moveM = Math.hypot(player.x - last.x, player.z - last.z);
    const isJump = moveM > JUMP_METRES;
    const isHeld = inc.jumpedAwaySince !== null;
    if (isJump && isAway && !isHeld) {
      inc.jumpedAwaySince = now;
      log("incident_jump", { jumpM: Math.round(moveM), awayM: Math.round(player.distanceTo(inc.at)) });
      return;
    }
    const isBack = isHeld && !isAway;
    if (!isBack || inc.jumpedAwaySince === null) return;
    const heldMs = now - inc.jumpedAwaySince;
    inc.heldMs += heldMs;
    inc.jumpedAwaySince = null;
    log("incident_resumed", { heldMs: Math.round(heldMs) });
  }

  /** Time since the accident that counts toward the 119 deadline (the held time left out). */
  private elapsed(inc: Incident, now: number): number {
    const heldNow = inc.jumpedAwaySince === null ? 0 : now - inc.jumpedAwaySince;
    return now - inc.startedAt - inc.heldMs - heldNow;
  }

  get chasing(): boolean {
    return this.pursuit !== null;
  }

  /** The pursuit caught the driver another way (pursuitDirector.ts takes the case): stand down. */
  cancelPursuit(): void {
    if (!this.pursuit) return;
    this.pursuit = null;
    this.close();
  }

  /**
   * ゴッドモード (game/godMode.ts): the patrol car does not follow the driver who left. Unlike
   * cancelPursuit the scene stays: the ambulance called for the victim still comes and takes them.
   */
  dropPursuit(): void {
    if (!this.pursuit) return;
    this.pursuit = null;
    const pol = this.responders.police;
    this.stopSiren(pol);
    pol.root.visible = false;
  }

  /** A witness reported the plate: a patrol car comes after the fleeing driver. */
  private startPursuit(now: number, player: Vector3): void {
    const pol = this.responders.police;
    this.pursuit = { startedAt: now, closeFor: 0 };
    if (this.incident) this.incident.policeCalled = true;
    const from = player.clone().add(new Vector3(CHASE_FROM_M, 0, CHASE_FROM_M));
    pol.root.position.copy(from);
    pol.root.visible = true;
    pol.arrivedAt = null;
    pol.path = [];
    this.startSiren(pol);
  }

  private updatePursuit(dt: number, now: number, player: Vector3, playerSpeed: number): IncidentEvent {
    const chase = this.pursuit;
    if (!chase) return null;
    const pol = this.responders.police;
    const to = player.clone().sub(pol.root.position).setY(0);
    const dist = to.length();
    const speed = Math.min(38, Math.max(14, playerSpeed + 6));
    if (dist > 6) {
      to.normalize();
      pol.root.position.addScaledVector(to, Math.min(dist - 5, speed * dt));
      pol.root.rotation.set(0, Math.atan2(to.x, to.z), 0);
    }
    const g = this.groundAt(pol.root.position.x, pol.root.position.z);
    if (g !== null) pol.root.position.y = g;
    this.updateSiren(pol);
    chase.closeFor = dist < CATCH_M ? chase.closeFor + dt : 0;
    const isCaught = chase.closeFor > CATCH_S;
    const isIdentifiedLater = now - chase.startedAt > IDENTIFIED_AFTER_MS;
    if (!isCaught && !isIdentifiedLater) return null;
    this.pursuit = null;
    this.close();
    return { type: "arrested", later: !isCaught };
  }

  private close(): void {
    for (const r of Object.values(this.responders)) {
      this.stopSiren(r);
      r.root.visible = false;
    }
    this.incident = null;
  }

  private startSiren(r: Responder): void {
    r.siren = true;
    this.updateSiren(r);
  }

  /** Asked every frame it moves: the siren rides the vehicle (救急車 ピーポー, パトカー ウー). */
  private updateSiren(r: Responder): void {
    if (!r.siren) return;
    this.audio.siren(r, true, r.root, r.kind);
  }

  private stopSiren(r: Responder): void {
    r.siren = false;
    this.audio.siren(r, false, r.root, r.kind);
  }
}

/** Road route ending at the scene: walk the graph outward, then reverse it. */
function approachPath(graph: RoadGraph | null, scene: Vector3, length: number, stopShort: number): Vector3[] {
  const hit = graph?.nearest(scene, WAY_IN.reachM);
  if (!graph || !hit) return [scene.clone().add(new Vector3(length * 0.5, 0, 0)), scene.clone()];
  const points: Vector3[] = [];
  let seg: Segment = hit.seg;
  let towardsEnd = true;
  let start = hit.s;
  let node = seg.to;
  let total = 0;
  for (let guard = 0; guard < WAY_IN.streets && total < length; guard++) {
    const span = towardsEnd ? seg.length - start : start;
    const steps = Math.max(2, Math.ceil(span / WAY_IN.stepM));
    for (let k = 0; k <= steps; k++) {
      const s = towardsEnd ? start + (span * k) / steps : start - (span * k) / steps;
      points.push(graph.sample(seg, s).pos.clone());
    }
    total += span;
    const exits = graph.exits(node, seg.id).filter((x) => x.line.width >= WAY_IN.widthM);
    if (exits.length === 0) break;
    const next = exits[(guard * 7 + seg.id) % exits.length];
    towardsEnd = next.from === node;
    start = towardsEnd ? 0 : next.length;
    node = towardsEnd ? next.to : next.from;
    seg = next;
  }
  points.reverse();
  const out = points.map((p, i) => {
    const dir = points[Math.min(points.length - 1, i + 1)]
      .clone()
      .sub(points[Math.max(0, i - 1)])
      .setY(0)
      .normalize();
    return p.clone().add(leftOf(dir, WAY_IN.leftM)); // keep left on the way in
  });
  // Police stop a little short of the ambulance.
  if (stopShort > 0 && out.length >= 2) {
    const last = out[out.length - 1];
    const prev = out[out.length - 2];
    out[out.length - 1] = last.clone().add(
      prev
        .clone()
        .sub(last)
        .setLength(Math.min(stopShort, last.distanceTo(prev))),
    );
    return out;
  }
  out.push(scene.clone());
  return out;
}

function pathLength(path: Vector3[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += path[i].distanceTo(path[i - 1]);
  return total;
}

function pointAlong(path: Vector3[], d: number): { pos: Vector3; dir: Vector3 } {
  let rest = d;
  for (let i = 1; i < path.length; i++) {
    const len = path[i].distanceTo(path[i - 1]);
    if (rest <= len || i === path.length - 1) {
      const t = len > 0 ? Math.min(1, rest / len) : 1;
      return {
        pos: path[i - 1].clone().lerp(path[i], t),
        dir: path[i]
          .clone()
          .sub(path[i - 1])
          .setY(0)
          .normalize(),
      };
    }
    rest -= len;
  }
  return { pos: path[0].clone(), dir: new Vector3(0, 0, 1) };
}
