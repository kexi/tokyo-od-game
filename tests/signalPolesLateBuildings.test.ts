import RAPIER from "@dimforge/rapier3d-compat";
import { BufferGeometry, MeshBasicMaterial, Scene } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { AppliedRegulations } from "../src/world/regulations";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { UNTAGGED, type SignalRecord, type SignalTags } from "../src/signals/osmTags";
import type { SignalKit } from "../src/world/signalModels";
import { TrafficControl } from "../src/world/trafficControl";

// The kit stands in for signals.glb: the placement under test is the game's, not the model's.
const part = () => [{ geometry: new BufferGeometry(), material: new MeshBasicMaterial() }];
const kit = {
  head: part(),
  headRightArrow: part(),
  pedHead: part(),
  pole: part(),
  arm: part(),
  buttonBox: part(),
  lamp: new BufferGeometry(),
  arrowLamp: new BufferGeometry(),
  pedLamp: new BufferGeometry(),
  waitLamp: new BufferGeometry(),
  lens: new MeshBasicMaterial(),
  pedStop: new MeshBasicMaterial(),
  pedGo: new MeshBasicMaterial(),
  waitLens: new MeshBasicMaterial(),
} as unknown as SignalKit;
vi.mock("../src/world/signalModels", async (original) => ({
  ...(await original<typeof import("../src/world/signalModels")>()),
  signalKit: () => kit,
}));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
/** A road from (x0, y0) to (x1, y1), metres east and north of the origin. */
const road = (x0: number, y0: number, x1: number, y1: number, width = 12): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width,
  oneway: 0,
  kind: "local",
});
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const MID_BLOCK: SignalTags = { ...UNTAGGED, midBlock: true, crossing: true, awayFromJunction: true };

describe("signal poles in buildings that came after them (main.ts checkPoleWalls)", () => {
  it("counts the poles near the new buildings that stand in one, none away from them, and places them again round it", () => {
    const scene = new Scene();
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const walls: RAPIER.Collider[] = [];
    try {
      const control = new TrafficControl(
        scene,
        () => 0,
        world,
        () => walls,
      );
      const graph = new RoadGraph([road(-150, 0, 150, 0)], frame);
      const hit = graph.nearest(at(0, 0), 5);
      if (!hit) throw new Error("no segment there");
      const crossing = { seg: hit.seg, s: hit.s, pos: graph.sample(hit.seg, hit.s).pos.clone() };
      const regs: AppliedRegulations = {
        crossings: [crossing],
        signs: [],
        turnRules: [],
        stopLines: [],
        stopSigns: [],
        signals: [crossing.pos.clone()],
        junctionNames: [],
        footbridges: [],
        laneUse: [],
        hasMarkings: false,
      };
      const records: SignalRecord[] = [{ lon: 139.76, lat: 35.68, tags: { ...MID_BLOCK, button: true } }];
      control.rebuild(graph, regs, records);
      expect(control.standingPoles.length).toBeGreaterThan(0);
      const [pole] = control.standingPoles;
      const area = [{ centre: pole.pos.clone(), radius: 30 }];
      expect(control.polesInBuildings(area)).toEqual([]);
      // A building came over the pole after it was placed.
      walls.push(
        world.createCollider(RAPIER.ColliderDesc.cuboid(1, 10, 1).setTranslation(pole.pos.x, 10, pole.pos.z)),
      );
      world.step();
      expect(control.polesInBuildings(area).length).toBeGreaterThanOrEqual(1);
      // Not looked at where no building came.
      const far = [{ centre: pole.pos.clone().setX(pole.pos.x + 500), radius: 30 }];
      expect(control.polesInBuildings(far)).toEqual([]);
      // Placed again (main.ts replacePoles): round the building, for the same approaches and plans.
      const approaches = control.approaches;
      const poles = control.standingPoles.length;
      const drawn = () => scene.children.filter((c) => c.visible).length;
      const before = drawn();
      expect(before).toBeGreaterThan(0);
      const steps = control.rebuildModels(graph, regs);
      steps.next();
      // The old ones stay drawn while the steps run over the frames.
      expect(drawn()).toBe(before);
      for (const _ of steps) {
        /* run the rest */
      }
      world.step();
      expect(control.approaches).toBe(approaches);
      expect(control.standingPoles.length).toBe(poles);
      expect(control.polesInBuildings(area)).toEqual([]);
    } finally {
      world.free();
    }
  });
});
