// People on foot and the cars' bodies (Pedestrians.carBodies, main.ts walkerCarBodies): someone walking
// stands for a car's body just ahead on their way and steps round its corners, as for a roadway rider's
// (PR B3), so they never walk into a car standing on their crossing or the edge of their street, and go
// back after RIDER_WAIT_TURN_S if it stays. Why (the user: "歩行者が車にぶつかってくる"): only the
// player's car coming fast was looked at, so someone walked on into a car standing in their way and
// through it, shoving the player's car (massContacts) and logging a pedestrian_bump.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The real physics car, without its glTF body (loaded by the browser): wheels and lamps only.
vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));
// People built in code (no glb loader in Node), as tests/strollers.test.ts.
vi.mock("../src/world/human", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/world/human")>();
  const { Group: G } = await import("../src/gpu");
  return {
    ...actual,
    createHuman: (_colors: unknown, height = 1) => {
      const root = new G();
      const body = new G();
      root.add(body);
      const limb = () => {
        const upper = new G();
        const lower = new G();
        upper.add(lower);
        body.add(upper);
        return [upper, lower] as const;
      };
      const [armR, foreR] = limb();
      const [armL, foreL] = limb();
      const [legR, shinR] = limb();
      const [legL, shinL] = limb();
      const umbrella = new G();
      umbrella.visible = false;
      root.add(umbrella);
      root.scale.setScalar(height);
      return {
        root,
        body,
        legs: [legR, legL],
        shins: [shinR, shinL],
        arms: [armR, armL],
        forearms: [foreR, foreL],
        umbrella,
      };
    },
  };
});

import { LocalFrame } from "../src/geo/frame";
import { massContactsFor } from "../src/physics/massContacts";
import { ADULT_KG } from "../src/physics/masses";
import { Vehicle } from "../src/physics/vehicle";
import { type Pedestrian, Pedestrians, type RiderBox } from "../src/world/pedestrians";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { SidewalkNetwork, type Walk } from "../src/world/sidewalks";

beforeAll(async () => {
  await RAPIER.init();
});

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
/**
 * One two-way street north, 600 m each way, `width` m wide (under 5.5 m people walk its edges, from
 * 5.5 m on beside its carriageway: sidewalks.ts).
 */
const streetOf = (width: number): RoadLine[] => [
  {
    coords: [139.76, 35.68 - 600 * LAT, 139.76, 35.68 + 600 * LAT],
    width,
    oneway: 0,
    kind: "local",
  },
];
/** A point `x` m east and `y` m north (local frame). */
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const DT = 1 / 60;
const FAR = new Vector3(5000, 0, 5000);
const NORTH = new Vector3(0, 0, 1);

/** The body box of a real Vehicle as main.ts gives it to the crowd (walkerCarBodies). */
const boxOf = (car: Vehicle): RiderBox => {
  const p = car.position();
  return {
    x: p.x,
    z: p.z,
    yaw: car.yaw(),
    half: car.halfLength,
    halfWidth: car.halfWidth,
    speed: Math.abs(car.forwardSpeed()),
  };
};

/**
 * A street with the real crowd on its network, someone on its west side and the player's real car (its
 * driver aboard, braked) in their way, the crowd told of the car's body or not (`seesCar`, false: as
 * before the fix). `along`: a 4.3 m street, they walk its west edge north and the car stands on that
 * line 8 m on. `across`: an 8 m street, they cross it west to east on an unsignalled crossing (a
 * crossing leg) and the car stands in its northbound lane across their way, 2 m back from their line.
 */
function scene(seesCar: boolean, way: "along" | "across" = "along") {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0));
  const contacts = massContactsFor(world);
  const graph = new RoadGraph(streetOf(way === "along" ? 4.3 : 8), frame);
  const net = new SidewalkNetwork(
    graph,
    [],
    () => true,
    () => false,
  );
  const peds = new Pedestrians(
    new Scene(),
    world,
    () => 0,
    () => true,
  );
  peds.crowd = 0;
  peds.trimsToCrowd = false;
  peds.setNetwork(net);
  const inside = peds as unknown as {
    nextId: number;
    spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
  };
  const walk = net.attach(at(-1.5, 0), inside.nextId);
  if (!walk) throw new Error("no street");
  const isDrawnNorth = walk.seg.pts.at(-1)!.z < walk.seg.pts[0].z;
  walk.dir = isDrawnNorth ? 1 : -1;
  const start = net.point(walk.seg, walk.s, walk.side, walk.lateral);
  const north = graph.sample(walk.seg, walk.s).dir.clone().multiplyScalar(walk.dir);
  const isAcross = way === "across";
  // Across: a crossing leg from their kerb to the far one (no signal: they look for the car coming).
  const far = start.clone().setX(-start.x);
  if (isAcross) {
    const next = {
      seg: walk.seg,
      dir: walk.dir,
      side: -walk.side as 1 | -1,
      s: walk.s,
      lateral: walk.lateral,
    };
    walk.leg = {
      points: [start.clone(), far],
      i: 1,
      crossTo: 1,
      crossSeg: walk.seg,
      diagonal: false,
      next,
      pressAt: -1,
    } as unknown as Walk["leg"];
  }
  const heading = isAcross ? Math.atan2(far.x - start.x, far.z - start.z) : Math.atan2(north.x, north.z);
  const p = inside.spawn(start, heading, false, walk);
  p.walk = walk;
  p.speed = 4.7 / 3.6;
  // Along: on their line 8 m on, facing their way (stopped at the street's edge). Across: in the
  // northbound lane (2 m west of the centreline, the street drawn north) across their way.
  const carAt = isAcross ? at(-2, 0).addScaledVector(north, -2) : start.clone().addScaledVector(north, 8);
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(carAt.x, 0.9, carAt.z), Math.atan2(north.x, north.z));
  const held = { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true };
  for (let i = 0; i < 60; i++) {
    car.update(DT, held);
    world.step();
  }
  if (seesCar) peds.carBodies = () => [boxOf(car)];
  /** One frame the game's way round: the car, the physics and the blows, then the crowd. */
  const step = () => {
    car.update(DT, held);
    world.step();
    contacts.afterStep(DT);
    const blows = contacts.takeBlows().filter((b) => b.car === car.chassis && b.body.owner === p);
    // Focus on them (nobody far from the focus is kept); the dodge's car far off.
    peds.update(DT, start, FAR, 0, NORTH);
    return blows.length;
  };
  /** The gap (m) between their body (the capsule's 0.28 m) and the car's box, on the ground plane. */
  const gap = () => {
    const b = boxOf(car);
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    const dx = p.object.position.x - b.x;
    const dz = p.object.position.z - b.z;
    const along = Math.abs(dx * fx + dz * fz) - b.half;
    const across = Math.abs(dx * fz - dz * fx) - b.halfWidth;
    const outside = Math.hypot(Math.max(0, along), Math.max(0, across));
    return (outside > 0 ? outside : Math.max(along, across)) - 0.28;
  };
  return { p, car, step, gap, carStart: car.position() };
}

describe("people on foot and a car's body in their way (Pedestrians.carBodies)", () => {
  it("before the fix: someone walking the edge of a 4.3 m street walks on into the player's car standing there", () => {
    const s = scene(false);
    let least = Infinity;
    let blows = 0;
    for (let i = 0; i < 60 * 12; i++) {
      blows += s.step();
      least = Math.min(least, s.gap());
    }
    // Into the car's body, shoving it (the user's "ぶつかってくる").
    expect(least).toBeLessThan(0);
    expect(blows).toBeGreaterThan(0);
  });

  it("stands short of it, never touching it nor shoving it, then turns back after RIDER_WAIT_TURN_S", () => {
    const s = scene(true);
    let least = Infinity;
    let blows = 0;
    let longestWait = 0;
    let turnedBack = false;
    const heading0 = s.p.heading;
    for (let i = 0; i < 60 * 14; i++) {
      blows += s.step();
      least = Math.min(least, s.gap());
      longestWait = Math.max(longestWait, s.p.riderWaitS ?? 0);
      const isFacingBack = Math.cos(s.p.heading - heading0) < -0.9;
      if (isFacingBack) turnedBack = true;
    }
    expect(blows).toBe(0);
    expect(least).toBeGreaterThan(0.2);
    // Stood for it (the riders read them as standing), as long as for a rider, then went back.
    expect(longestWait).toBeGreaterThan(7);
    expect(turnedBack).toBe(true);
    // The car was never moved by them.
    expect(s.car.position().distanceTo(s.carStart)).toBeLessThan(0.05);
  });

  it("before the fix: someone on an unsignalled crossing walks on into the player's car standing across it", () => {
    const s = scene(false, "across");
    let least = Infinity;
    let blows = 0;
    for (let i = 0; i < 60 * 8; i++) {
      blows += s.step();
      least = Math.min(least, s.gap());
    }
    expect(least).toBeLessThan(0);
    expect(blows).toBeGreaterThan(0);
  });

  it("on an unsignalled crossing: stands short of the car standing across it, never touching it", () => {
    const s = scene(true, "across");
    let least = Infinity;
    let blows = 0;
    let held = 0;
    for (let i = 0; i < 60 * 8; i++) {
      blows += s.step();
      least = Math.min(least, s.gap());
      if ((s.p.riderWaitS ?? 0) > 0) held += DT;
    }
    expect(blows).toBe(0);
    expect(least).toBeGreaterThan(0.2);
    expect(held).toBeGreaterThan(3);
    expect(s.car.position().distanceTo(s.carStart)).toBeLessThan(0.05);
  });

  it("walks on once the car has gone", () => {
    const s = scene(true);
    // Up to it (5.6 m at 1.3 m/s) and standing for it.
    for (let i = 0; i < 60 * 6; i++) s.step();
    expect(s.p.riderWaitS ?? 0).toBeGreaterThan(0);
    // Driven off out of their way (put 40 m east of the street).
    s.car.teleport(at(40, 0).setY(0.9), 0);
    const from = s.p.object.position.clone();
    for (let i = 0; i < 60 * 3; i++) s.step();
    expect(s.p.riderWaitS ?? 0).toBe(0);
    expect(s.p.object.position.distanceTo(from)).toBeGreaterThan(2.5);
  });
});

describe("hopping aside from a car in a street with a wall a step behind (no pavement)", () => {
  it("they stand against the wall until it has gone by, and never run back across its way", () => {
    // Before: at the wall they turned as a wanderer does, still at the hop's 4.5 m/s, into the car's side
    // (西新宿, a 4.3 m street: the autopilot at 25 km/h with 1.3 m between them until they hopped).
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const graph = new RoadGraph(streetOf(4.3), frame);
    const net = new SidewalkNetwork(
      graph,
      [],
      () => true,
      () => false,
    );
    const middle = at(0, 0).x;
    const wall = 2.4;
    for (const side of [-1, 1]) {
      const peds = new Pedestrians(
        new Scene(),
        world,
        (x) => (Math.abs(x - middle) > wall ? null : 0),
        () => true,
      );
      peds.crowd = 0;
      peds.trimsToCrowd = false;
      peds.setNetwork(net);
      const inside = peds as unknown as {
        nextId: number;
        spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
      };
      for (let id = 1; id <= 12; id++) {
        const isHopper = id % 5 !== 0;
        if (!isHopper) continue;
        inside.nextId = id;
        const from = at(side * 1.65, 0);
        const p = inside.spawn(from, 0, false, net.attach(from, id));
        p.speed = 1.3;
        const forward = new Vector3(0, 0, 1);
        const car = new Vector3(middle - side * 0.4, 0, from.z - 9);
        let least = Infinity;
        let hopped = false;
        for (let i = 0; i < 60 * 3; i++) {
          car.z += 7 * DT;
          peds.update(DT, from, car, 7, forward);
          hopped ||= p.state === "dodge";
          const isBeside = Math.abs(p.object.position.z - car.z) < 2.15 + 0.3;
          if (isBeside) least = Math.min(least, (p.object.position.x - car.x) * side);
        }
        expect(hopped, `side ${side}, person ${id}`).toBe(true);
        expect(least, `side ${side}, person ${id}`).toBeGreaterThan(2);
        peds.list.length = 0;
      }
    }
    world.free();
  });
});
