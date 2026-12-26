import {
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  mergeGeometries,
  type BufferGeometry,
  type Camera,
  type Object3D,
  type Scene,
} from "../gpu";
import { attribute, positionGeometry, varying } from "../gpu/shader";
import { GLTFLoader } from "../gpu/gltf";
import { log, warn } from "../log";
import { sharedDraco } from "../render/draco";
import { retireObject } from "../render/retire";
import {
  buildRoutes,
  carPoses,
  nearestOn,
  reseat,
  seedTrains,
  setLength,
  stepTrain,
  timetablePhase,
  trainPoint,
  type Route,
  type RouteTrack,
  type Train,
} from "./monorailTrainPlan";
import { weathered } from "./streetWear";
import { trainFinish, trainFittings } from "./monorailDetail";
import { MONORAIL_BOGIE, MONORAIL_CAR, MONORAIL_SERVICE } from "./railViaductAssumptions";

/**
 * The 懸垂式 monorail's trains (千葉都市モノレール): 2-car sets of public/models/monorail_car.glb
 * (scripts/blender/monorail_car.py) hanging under the girders railViaducts.ts draws, running on a
 * simple timetable (monorailTrainPlan.ts: a set every headway on each track, stopping at the drawn
 * stations). Drawn as two InstancedMeshes (the painted body, the glass), only the cars within
 * MONORAIL_SERVICE.near of the camera.
 *
 * Why not TrafficAI's vehicles (the buses and cars): they run on the road graph; the monorail runs on
 * the viaduct plan's tracks, which only railViaducts.ts has, and needs no lanes, signals or yielding.
 *
 * Floating origin: the routes are in the frame of the build they came from; the group carries the
 * build frame → current frame transform (as railViaducts.ts moves its mesh), and a rebuild puts the
 * trains back on the new routes where they were (reseat).
 */

const svc = MONORAIL_SERVICE.value;
const CAR = MONORAIL_CAR.value.length;
const BOGIE = MONORAIL_BOGIE.value;
/** Cars drawn at most (a set is 2): far more than the loaded 3×3 tiles hold at the headway. */
const MOST_CARS = 48;
/** A frame step longer than this (s) is taken as this: a paused tab does not fling the trains on. */
const MOST_STEP = 1;
const UNDERGROUND = new Matrix4().makeTranslation(0, -200, 0);

async function loadCarModel(): Promise<Object3D> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/monorail_car.glb`);
  return gltf.scene;
}

/** A node's meshes as one geometry, each material's colour on its vertices (one draw call). */
function paintedGeometry(source: Object3D): BufferGeometry {
  const pieces: BufferGeometry[] = [];
  source.updateMatrixWorld(true);
  source.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const geometry = (o.geometry as BufferGeometry).clone();
    for (const name of Object.keys(geometry.attributes))
      if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
    geometry.applyMatrix4(o.matrixWorld);
    const { color, roughness, metalness } = o.material as MeshStandardMaterial;
    pieces.push(trainFinish(geometry, color, roughness, metalness));
  });
  const body = source.name === "Body";
  if (body) pieces.push(...trainFittings());
  return mergeGeometries(pieces);
}

export type ShownTrain = { x: number; z: number; ux: number; uz: number; v: number; dwell: number };

export class MonorailTrains {
  private readonly group = new Group();
  private meshes: InstancedMesh[] = [];
  private readonly loading: Promise<void>;
  private routes: Route[] = [];
  private trains: Train[] = [];
  /** Seconds until the next set enters each route. */
  private untilNext: number[] = [];
  private isPrewarming = false;
  /** Build frame → current frame (the group's transform), and back. */
  private readonly toCurrent = new Matrix4();
  private readonly fromCurrent = new Matrix4();
  private readonly eye = new Vector3();
  private readonly m = new Matrix4();
  private readonly f = new Vector3();
  private readonly up = new Vector3();
  private readonly left = new Vector3();

  constructor(
    scene: Scene,
    private readonly loadModel: () => Promise<Object3D> = loadCarModel,
  ) {
    this.group.name = "monorail-trains";
    scene.add(this.group);
    this.loading = this.load().catch((error: unknown) =>
      warn("monorail_model_failed", { error: String(error) }),
    );
  }

  private async load(): Promise<void> {
    const model = await this.loadModel();
    const body = model.getObjectByName("Body");
    const glass = model.getObjectByName("Glass");
    if (!body || !glass) throw new Error("monorail_car.glb has no Body or Glass");
    const parts: Array<[Object3D, MeshStandardMaterial]> = [
      [body, new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 })],
      // The glass is open faces from both sides (the car's inside is not modelled).
      [
        glass,
        new MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0, side: DoubleSide }),
      ],
    ];
    const finish = attribute<"vec2">("finish", "vec2");
    parts[0][1].roughnessNode = finish.x;
    parts[0][1].metalnessNode = finish.y;
    // It moves: the dirt is its own, not the place's.
    weathered(parts[0][1], { dirt: 0.7, rust: 0, splash: false, on: varying(positionGeometry) });
    for (const [node, material] of parts) {
      const mesh = new InstancedMesh(paintedGeometry(node), material, MOST_CARS);
      mesh.name = `monorail-${node.name.toLowerCase()}`;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false; // the cars are spread along the line round the camera
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  /** Resolves once the model has loaded (or failed to: no trains are drawn then). */
  ready(): Promise<void> {
    return this.loading;
  }

  /** Around precompile (main.ts): one car underground so its pipelines are built. */
  setPrewarm(on: boolean): void {
    this.isPrewarming = on;
    if (!on) return;
    for (const mesh of this.meshes) {
      mesh.setMatrixAt(0, UNDERGROUND);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = 1;
      mesh.visible = true;
    }
  }

  /**
   * New routes from a build of the viaducts (its frame is the current one): the trains there are put
   * back on them where they were; a route no train was put back on gets its timetable's trains.
   * `hold` (build frame): a set is held still with its middle on the line nearest it (a QA shot).
   */
  setTracks(
    tracks: readonly RouteTrack[],
    isStation: (x: number, z: number) => boolean,
    clockMs: number,
    hold: { x: number; z: number } | null = null,
  ): void {
    const shown = this.shown();
    this.toCurrent.identity();
    this.fromCurrent.identity();
    this.group.position.set(0, 0, 0);
    this.group.quaternion.set(0, 0, 0, 1);
    this.group.scale.set(1, 1, 1);
    this.routes = buildRoutes(tracks, isStation);
    const carried = reseat(shown, this.routes, CAR);
    const clock = clockMs / 1000;
    const hasTrain = new Set(carried.map((t) => t.route));
    const seeded = this.routes.flatMap((r, k) => (hasTrain.has(k) ? [] : seedTrains(r, k, clock, svc, CAR)));
    this.trains = [...carried, ...seeded];
    this.untilNext = this.routes.map((r) => svc.headway - timetablePhase(r, clock, svc));
    const heldOff = hold ? this.placeHeld(hold.x, hold.z) : null;
    log("monorail_trains_placed", {
      routes: this.routes.length,
      carried: carried.length,
      seeded: seeded.length,
      stops: this.routes.reduce((sum, r) => sum + r.stops.length, 0),
      heldOff: heldOff === null ? null : Math.round(heldOff * 10) / 10,
    });
  }

  /** The trains' fronts and headings in the current frame (to carry them over a rebuild). */
  private shown(): ShownTrain[] {
    const p = new Vector3();
    const u = new Vector3();
    return this.trains
      .filter((t) => !t.held)
      .map((t) => {
        const q = trainPoint(t, this.routes[t.route]);
        p.set(q.x, 0, q.z).applyMatrix4(this.toCurrent);
        u.set(q.ux, 0, q.uz).transformDirection(this.toCurrent);
        return { x: p.x, z: p.z, ux: u.x, uz: u.z, v: t.v, dwell: t.dwell };
      });
  }

  /** Hold a set with its middle on the line nearest (x, z); returns how far off the line that was. */
  private placeHeld(x: number, z: number): number | null {
    let pick: { route: number; at: number; off: number } | null = null;
    this.routes.forEach((r, k) => {
      const q = nearestOn(r, x, z);
      if (!pick || q.off < pick.off) pick = { route: k, at: q.at, off: q.off };
    });
    if (!pick) return null;
    const { route, at, off } = pick;
    const r = this.routes[route];
    const travelled = r.dir === 1 ? at : r.length - at;
    // Its middle there; the other trains on that route keep clear of it.
    const d = travelled + CAR;
    this.trains = this.trains.filter((t) => t.route !== route || Math.abs(t.d - d) > setLength(CAR) * 3);
    this.trains.push({ route, d, v: 0, dwell: 0, next: r.stops.length, held: true });
    return off;
  }

  /** The local frame moved (floating origin): `matrix` maps the previous frame to the new one. */
  setFrame(matrix: Matrix4): void {
    this.toCurrent.premultiply(matrix);
    this.fromCurrent.copy(this.toCurrent).invert();
    this.group.applyMatrix4(matrix);
  }

  /**
   * Move the trains on by the frame's dt (s) and draw them. Why the frame's dt and not the game
   * clock's step: the clock runs GAME_TIME_SCALE (60×) in the presets, and the sets would run at
   * 60 times their speed; the clock only sets the timetable's phase when trains are placed.
   */
  update(camera: Camera, dt: number): void {
    if (this.meshes.length === 0 || this.isPrewarming) return;
    // No monorail loaded (all of Tokyo): nothing to step or upload.
    const isEmpty = this.routes.length === 0 && this.meshes[0].count === 0;
    if (isEmpty) return;
    this.step(Math.max(0, Math.min(MOST_STEP, dt)));
    this.draw(camera);
  }

  private step(dt: number): void {
    if (dt === 0) return;
    for (const t of this.trains) stepTrain(t, this.routes[t.route], dt, svc, CAR);
    this.trains = this.trains.filter((t) => t.d <= this.routes[t.route].length + setLength(CAR));
    this.untilNext = this.untilNext.map((left, k) => {
      const next = left - dt;
      if (next > 0) return next;
      if (this.routes[k].runs) this.trains.push({ route: k, d: 0, v: svc.cruise, dwell: 0, next: 0 });
      return next + svc.headway;
    });
  }

  private draw(camera: Camera): void {
    this.eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this.fromCurrent);
    let count = 0;
    const near2 = svc.near * svc.near;
    for (const t of this.trains) {
      const r = this.routes[t.route];
      for (const pose of carPoses(t, r, CAR, BOGIE)) {
        if (count >= MOST_CARS) break;
        const isFar = (pose.x - this.eye.x) ** 2 + (pose.z - this.eye.z) ** 2 > near2;
        if (isFar) continue;
        // Model: +Z the cab, +Y up, +X the car's left. Left = up × forward, up = forward × left.
        this.f.set(pose.fx, pose.fy, pose.fz);
        this.left.set(pose.fz, 0, -pose.fx).normalize();
        this.up.crossVectors(this.f, this.left);
        this.m.makeBasis(this.left, this.up, this.f).setPosition(pose.x, pose.y, pose.z);
        for (const mesh of this.meshes) mesh.setMatrixAt(count, this.m);
        count++;
      }
    }
    const wasEmpty = this.meshes[0].count === 0;
    if (count === 0 && wasEmpty) return;
    for (const mesh of this.meshes) {
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, Math.max(1, count) * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    retireObject(this.group);
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as MeshStandardMaterial).dispose();
    }
    this.meshes = [];
  }
}
