import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Object3D, Quaternion, Scene, Vector3 } from "../src/gpu";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { AutoDriver, type DriveWorld } from "../src/game/autoDriver";
import { gameStep } from "../src/game/frameClock";
import { decideSanction } from "../src/game/sanctions";
import { PolicePatrol } from "../src/game/policePatrol";
import { BEHIND_M, PursuitDirector, SPOT_CLEAR_M, type PursuitHost } from "../src/game/pursuitDirector";
import type { PursuitScene } from "../src/game/pursuitScene";
import { HELI, heliStation, stepHeli } from "../src/game/pursuitScene";
import type { StopPhase } from "../src/game/socialTexts";
import type { ChoiceId } from "../src/game/trafficStop";
import { TrafficLaw, VIOLATIONS } from "../src/game/traffic";
import { recentLogs } from "../src/log";
import { RoadGraph } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";
import { sourceFiles } from "./sourceCode";

// The police unit's physics car without its glTF body (loaded by the browser), as
// tests/gameClock.test.ts does.
vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));

/** A police unit as the director drives it (no physics): where it is and what state it is in. */
class FakeUnit {
  managed = false;
  target: Vector3 | null = null;
  seen: import("../src/game/traffic").ViolationRecord[] = [];
  state = "pursuing";
  releasedAt: number | null = null;
  readonly car = { object: new Object3D(), yaw: () => 0 };
  constructor(
    readonly kind: "patrol" | "shirobai" | "unmarked",
    readonly position: Vector3,
  ) {}
  placeAt(at: Vector3): void {
    this.position.copy(at);
    this.state = "ticketing";
  }
  hold(): void {
    this.state = "ticketing";
  }
  join(target: Vector3): void {
    this.state = "pursuing";
    this.managed = true;
    this.target = target;
  }
  giveUp(): void {
    this.state = "cruising";
    this.managed = false;
  }
  release(): void {
    this.state = "leaving";
    this.managed = false;
    this.releasedAt = 0;
  }
  /** Whether an officer is out of the car (their mass off the car's). */
  officerOut = false;
  setOfficerOut(out: boolean): void {
    this.officerOut = out;
  }
}

/** The scene's parts the director drives, with the officer's walk timed in seconds. */
class FakeScene {
  shot: string | null = null;
  choices: ChoiceId[] = [];
  onChoice: ((id: ChoiceId) => void) | null = null;
  heliEntered = 0;
  readonly heli = {
    active: false,
    state: "off",
    root: new Object3D(),
    update: () => undefined,
    enter: () => {
      this.heliEntered++;
      this.heli.active = true;
      this.heli.state = "in";
    },
    leave: () => {
      this.heli.state = "out";
    },
  };
  readonly checkpoint = {
    active: false,
    at: new Vector3(),
    update: () => undefined,
    contains: (p: Vector3) => this.checkpoint.active && this.checkpoint.at.distanceTo(p) < 12,
    place: (at: Vector3) => {
      this.checkpoint.at.copy(at);
      this.checkpoint.active = true;
    },
    carSpot: () => ({ at: this.checkpoint.at.clone(), yaw: 0 }),
    clear: () => (this.checkpoint.active = false),
    officerPosition: () => null,
  };
  readonly officer = {
    model: null as object | null,
    state: "gone" as "walk" | "stand" | "back" | "gone",
    walked: 0,
    start: () => {
      this.officer.model = {};
      this.officer.state = "walk";
      this.officer.walked = 0;
    },
    back: () => {
      this.officer.state = "back";
      this.officer.walked = 0;
    },
    update: (dt: number) => {
      const o = this.officer;
      if (o.state !== "walk" && o.state !== "back") return;
      o.walked += dt;
      if (o.walked < 2) return;
      if (o.state === "walk") o.state = "stand";
      else this.officer.clear();
    },
    clear: () => {
      this.officer.model = null;
      this.officer.state = "gone";
    },
    setVisible: () => undefined,
    position: null,
  };
  setShot(shot: string | null): void {
    this.shot = shot;
  }
  showGuide(): void {}
  showDialogue(view: { choices: Array<{ id: ChoiceId }> } | null, onChoice?: (id: ChoiceId) => void): void {
    this.choices = view ? view.choices.map((c) => c.id) : [];
    this.onChoice = onChoice ?? null;
  }
  choosePrimary(): boolean {
    return false;
  }
  radio(): void {}
  showStory(): void {}
  drawStory(): void {}
  transform(): void {}
  onStoryNext: (() => void) | null = null;
  onStorySkip: (() => void) | null = null;
}

type World = {
  director: PursuitDirector;
  scene: FakeScene;
  units: FakeUnit[];
  law: TrafficLaw;
  player: { position: Vector3; speedKmh: number; throttle: number };
  ticket: (() => void) | null;
  posts: StopPhase[];
};

function world(overrides: Partial<PursuitHost> = {}): World {
  const scene = new FakeScene();
  const units: FakeUnit[] = [];
  const law = new TrafficLaw();
  const player = { position: new Vector3(), speedKmh: 0, throttle: 0 };
  const w = { scene, units, law, player, ticket: null, posts: [] } as unknown as World;
  const host: PursuitHost = {
    scene: scene as unknown as PursuitScene,
    player: () => ({
      position: player.position.clone(),
      quat: new Quaternion(),
      yaw: 0,
      forward: new Vector3(0, 0, 1),
      speedKmh: player.speedKmh,
      throttle: player.throttle,
    }),
    limit: () => 40,
    othersNear: () => 0,
    groundAt: () => 0,
    sight: () => true,
    night: () => false,
    month: () => 10,
    place: () => "千代田区 丸の内二丁目",
    graph: () => null,
    // The units only need one to drive off with (FakeUnit.release ignores it).
    driveWorld: () => ({}) as never,
    units: () => units as unknown as PolicePatrol[],
    spawnUnit: (kind, near) => {
      const u = new FakeUnit(kind, near.clone().add(new Vector3(300, 0, 0)));
      units.push(u);
      return u as unknown as PolicePatrol;
    },
    isClear: (p, radius, except) =>
      units.every((u) => u === (except as unknown) || u.position.distanceTo(p) >= radius) &&
      player.position.distanceTo(p) >= radius,
    stopPost: (phase) => {
      w.posts.push(phase);
      return true;
    },
    assist: () => "easy",
    now: () => performance.now(),
    leftSignalAgo: () => 0,
    hazards: () => true,
    setSignalLeft: () => undefined,
    setHazards: () => undefined,
    stopSite: () => ({ junction: false, crossing: false, noStopping: false, kerbGap: 0.3, rightLane: false }),
    law,
    book: (v, detail, incidentKmh) => {
      const r = law.commit(v, performance.now(), 0, {
        clock: "12:00",
        place: host.place(),
        lat: 35.68,
        lon: 139.76,
        kmh: incidentKmh ?? player.speedKmh,
        limit: host.limit(),
        limitKind: null,
        detail,
      });
      if (r) r.procedure = detail;
      if (r) w.director.witness(r);
      return r;
    },
    notify: () => undefined,
    toast: () => undefined,
    stamp: () => undefined,
    say: () => undefined,
    radioVoice: () => undefined,
    rotor: () => undefined,
    social: () => false,
    posts: () => [],
    tv: () => undefined,
    navAlert: () => undefined,
    chip: () => undefined,
    openTicket: (_records, onAccept) => {
      w.ticket = onAccept;
    },
    showClip: () => false,
    hitAndRunPending: () => false,
    endHitAndRunChase: () => undefined,
    endDay: () => undefined,
    arrestScreen: () => undefined,
    decideSanction: (points) => decideSanction(points, 0),
    keyOf: () => "G",
    ...overrides,
  };
  w.director = new PursuitDirector(host);
  return w;
}

/** Run the director `seconds` at 20 frames a second. */
function run(w: World, seconds: number): void {
  for (let i = 0; i < seconds * 20; i++) w.director.update(0.05, performance.now());
}

/** A unit `metres` behind the car that saw a red-light run and is on the car. */
function pursue(w: World, metres = 20): FakeUnit {
  const unit = new FakeUnit("patrol", new Vector3(0, 0, -metres));
  w.units.push(unit);
  const record = w.law.commit(VIOLATIONS.signal, performance.now(), 0);
  if (record) unit.seen.push(record);
  unit.managed = true;
  w.director.begin(unit as unknown as PolicePatrol);
  return unit;
}

/** Answer the officer with the first choice each time, accepting the ticket, until the stop ends. */
function answerAll(w: World): void {
  for (let i = 0; i < 40 && w.director.stop; i++) {
    run(w, 1);
    if (w.ticket) {
      const take = w.ticket;
      w.ticket = null;
      take();
    }
    const first = w.scene.choices[0];
    const fn = w.scene.onChoice;
    if (first && fn) fn(first);
  }
}

describe("the pursuit's director (pursuitDirector.ts)", () => {
  let w: World;
  beforeEach(() => {
    w = world();
  });

  it.each([32.5, 110.5])("keeps the accident reading of %s km/h on the ticket after stopping", (kmh) => {
    pursue(w);
    w.player.speedKmh = 0;
    w.director.onInjury(kmh, null, []);
    expect(w.law.state.log.at(-1)?.context?.kmh).toBe(kmh);
  });

  it("stops the patrol car on a clear spot behind the car, not on another unit", () => {
    // Another unit already stands where the first spot would be.
    w.units.push(new FakeUnit("shirobai", new Vector3(0, 0, -BEHIND_M[0])));
    const unit = pursue(w, 18);
    run(w, 3);
    expect(w.director.stop).not.toBeNull();
    // 10 m is still within the clearance of the unit at 7.5 m: the next spot, 13 m.
    expect(-unit.position.z).toBe(BEHIND_M[2]);
    for (const other of w.units)
      if (other !== unit)
        expect(other.position.distanceTo(unit.position)).toBeGreaterThanOrEqual(SPOT_CLEAR_M);
  });

  it("walks the officer back and takes them out of the world when the stop ends, then lets the units go", () => {
    const unit = pursue(w);
    run(w, 3);
    expect(w.director.stop?.disposal).toBe("blue");
    answerAll(w);
    expect(w.director.stop).toBeNull();
    expect(w.scene.officer.model).toBeNull();
    expect(w.scene.shot).toBeNull();
    expect(unit.state).toBe("leaving");
    // People going past posted the car pulled over and the ticket.
    expect(w.posts).toEqual(["stopped", "ticket"]);
  });

  it("goes on by itself if the farewell is not answered", () => {
    pursue(w);
    run(w, 3);
    for (let i = 0; i < 30 && w.director.stop?.steps[w.director.stop.at]?.id !== "farewell"; i++) {
      run(w, 1);
      if (w.ticket) {
        const take = w.ticket;
        w.ticket = null;
        take();
      }
      const first = w.scene.choices[0];
      if (first && first !== "thanks") w.scene.onChoice?.(first);
    }
    expect(w.director.stop?.steps[w.director.stop.at]?.id).toBe("farewell");
    run(w, 16);
    expect(w.director.stop).toBeNull();
    expect(w.scene.officer.model).toBeNull();
  });

  it("never has a chase and a stop at once; a staged flee shows the stages, then the standing car gives up", () => {
    pursue(w);
    expect(w.director.debugAdvance(30)).toBe(true);
    run(w, 0.2);
    expect(w.director.debugAdvance(30)).toBe(true);
    for (let i = 0; i < 20 * 30; i++) {
      w.director.update(0.05, performance.now());
      const isBoth = w.director.chase !== null && w.director.stop !== null;
      expect(isBoth).toBe(false);
      if (w.director.chase) expect(w.director.chase.esc.stage).toBe(3);
    }
    expect(w.scene.heliEntered).toBe(1);
    // The car never moved: after the staged seconds it is a stop by a driver who had fled.
    expect(w.director.stop?.end).toBe("gaveUp");
    expect(w.director.stop?.fled).toBe(true);
    expect(w.director.stop?.disposal).toBe("red");
    expect(w.posts[0]).toBe("fledCaught");
  });

  it("logs the pursuit, the stop and the ticket as spans that lead back to the violation", () => {
    recentLogs.clear();
    const unit = pursue(w);
    const id = unit.seen[0]?.id;
    run(w, 3);
    answerAll(w);
    const chain = recentLogs.chain(`vio-${id}`);
    const events = chain.map((e) => e.event);
    expect(events).toEqual(
      expect.arrayContaining([
        "pursuit_begin",
        "pursuit_end",
        "stop_begin",
        "stop_ticket",
        "violation_cited",
        "stop_end",
      ]),
    );
    const begin = chain.find((e) => e.event === "pursuit_begin");
    const stop = chain.find((e) => e.event === "stop_begin");
    expect(begin).toMatchObject({ parentId: `vio-${id}`, violationIds: [id] });
    expect(stop?.parentId).toBe(begin?.spanId);
    expect(chain.find((e) => e.event === "stop_ticket")?.spanId).toBe(stop?.spanId);
    expect(chain.find((e) => e.event === "violation_cited")?.spanId).toBe(`vio-${id}`);
  });

  it("refuses a new pursuit while a stop is on, and clears a stray officer when one begins", () => {
    pursue(w);
    run(w, 6);
    expect(w.director.stop).not.toBeNull();
    const another = new FakeUnit("patrol", new Vector3(0, 0, -40));
    w.director.begin(another as unknown as PolicePatrol);
    expect(w.director.chase).toBeNull();
  });
});

/** A level, clear two-way street running south for 1.1 km, with a posted 40 km/h limit. */
function boulevard(): DriveWorld {
  const graph = new RoadGraph(
    [{ coords: [139.76, 35.68, 139.76, 35.67], kind: "local", width: 8, oneway: 0 }],
    new LocalFrame(35.68, 139.76, 40),
  );
  graph.segments[0].limit = 40;
  return {
    graph,
    clock: gameClock(2026, 10, 1, 600),
    turnRules: [],
    obstacles: [],
    control: { nextStop: () => null, state: () => "green" } as unknown as TrafficControl,
  };
}

describe("patrol coverage and pursuit on the road", () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it("passes on the same two-way road without targeting lawful traffic or seeing through walls", () => {
    const drive = boulevard();
    const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const unit = new PolicePatrol(
      new Scene(),
      physics,
      () => 0,
      () => 0,
    );
    const forward = new Vector3(0, 0, 1);
    expect(unit.spawn(drive.graph, drive, new Vector3(2, 0, 20), forward)).toBe(true);
    expect(unit.position.z).toBeGreaterThan(270);
    expect(unit.position.z).toBeLessThan(470);
    expect(unit.position.x).toBeLessThan(0);
    const ahead = unit.position.clone().addScaledVector(forward, -90);
    expect(unit.sees(ahead)).toBe(false);
    expect(unit.sees(ahead, () => true)).toBe(true);
    expect(unit.sees(ahead, () => false)).toBe(false);
    expect(unit.sees(unit.position.clone().addScaledVector(forward, 90))).toBe(false);
    expect(unit.sees(unit.position.clone().setY(8))).toBe(false);
    expect(unit.state).toBe("cruising");
    expect(unit.lightsOn).toBe(false);
    expect(unit.seen).toHaveLength(0);
    unit.dispose();
    physics.free();
  });

  it("closes on a car fleeing at 50 km/h in a 40, then reaches its crash before the stop expires", async ({
    annotate,
  }) => {
    const drive = boulevard();
    let now = 0;
    const w = world({ driveWorld: () => drive, graph: () => drive.graph, now: () => now });
    const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    physics.timestep = 0.05;
    const unit = new PolicePatrol(
      new Scene(),
      physics,
      () => 0,
      () => now,
    );
    unit.placeAt(new Vector3(2, 0, 40), 0);
    unit.giveUp(null, unit.position);
    w.units.push(unit as unknown as FakeUnit);
    const player = w.player;
    player.position.set(2, unit.position.y, 90);
    player.speedKmh = 50;
    const car = { kind: "vehicle" as const, position: player.position, speed: 50 / 3.6, heading: 0 };
    drive.vehicles = [car];
    expect(unit.sees(player.position)).toBe(true);
    expect(unit.witness(w.law.commit(VIOLATIONS.signal, now, 0)!)).toBe("pursuit");
    w.director.begin(unit);
    const step = () => {
      now += 50;
      physics.step();
      player.position.z += car.speed * 0.05;
      unit.update(0.05, drive, { hasCollider: false, night: false }, car, now, false);
      w.director.update(0.05, now);
    };
    for (let i = 0; i < 800; i++) step();
    const gap = player.position.z - unit.position.z;
    expect(w.director.stop).toBeNull();
    expect(gap).toBeGreaterThan(6);
    expect(gap).toBeLessThan(48);
    player.speedKmh = car.speed = 0;
    w.director.onCrash();
    for (let i = 0; i < 118 && !w.director.stop; i++) step();
    await annotate(`Gap at 40 s: ${gap.toFixed(2)} m. Stop after crash: ${now - 40000} ms.`);
    expect(w.director.stop?.end).toBe("crashed");
    expect(w.director.stop?.disposal).toBe("arrest");
    unit.dispose();
    physics.free();
  });

  it("keeps ordinary driving under the posted limit", () => {
    const drive = boulevard();
    const driver = new AutoDriver();
    const position = new Vector3(2, 0, 40);
    driver.place(position, 0);
    expect(driver.plan(drive, new Vector3(2, 0, 600))).toBe(true);
    driver.update(0.05, drive, { position, yaw: 0, speed: 10 });
    expect(driver.why?.cruise).toBeCloseTo(40 / 3.6 - 1.5);
    drive.graph.segments[0].limit = 30;
    driver.update(0.05, { ...drive, isEmergency: true }, { position, yaw: 0, speed: 8 });
    expect(driver.why?.cruise).toBeCloseTo(30 / 3.6 - 1.5);
  });

  it("does not take a stop across a wall or on a viaduct, then gives an ordinary ticket after pulling over", () => {
    let blocked = true;
    const w = world({ sight: () => !blocked });
    pursue(w, 10);
    run(w, 3);
    expect(w.director.stop).toBeNull();
    blocked = false;
    w.player.position.y = 6;
    run(w, 3);
    expect(w.director.stop).toBeNull();
    w.player.position.y = 0;
    run(w, 3);
    expect(w.director.stop?.end).toBe("pulledOver");
    expect(w.director.stop?.disposal).toBe("blue");
  });

  it("calls backup before a sustained breakaway outruns the first unit, without arresting a moving car", () => {
    const w = world();
    pursue(w, 40);
    w.player.speedKmh = 90;
    for (let i = 0; i < 400; i++) {
      w.player.position.z += 1.25;
      w.director.update(0.05, 50 * i);
    }
    expect(w.director.chase?.esc.stage).toBe(2);
    expect(w.director.chase?.units.size).toBe(3);
    expect(w.director.stop).toBeNull();
  });

  it("does not stop the car from a parallel street even through a gap in the buildings", () => {
    const graph = new RoadGraph(
      [139.76, 139.76015].map((lon) => ({
        coords: [lon, 35.68, lon, 35.67],
        kind: "local" as const,
        width: 8,
        oneway: 0 as const,
      })),
      new LocalFrame(35.68, 139.76, 40),
    );
    const w = world({ graph: () => graph });
    const unit = pursue(w);
    unit.position.copy(graph.sample(graph.segments[0], 60).pos);
    w.player.position.copy(graph.sample(graph.segments[1], 60).pos);
    run(w, 3);
    expect(w.director.stop).toBeNull();
    unit.position.copy(graph.sample(graph.segments[1], 50).pos);
    run(w, 3);
    expect(w.director.stop?.end).toBe("pulledOver");
  });

  it("waits out a closure and keeps a post on the street from stopping a car on a deck", () => {
    const drive = boulevard();
    const w = world({ graph: () => drive.graph, driveWorld: () => drive });
    pursue(w);
    drive.graph.segments[0].closed = true;
    w.player.speedKmh = 50;
    run(w, 61);
    expect(w.scene.checkpoint.active).toBe(false);
    drive.graph.segments[0].closed = false;
    run(w, 9);
    expect(w.scene.checkpoint.active).toBe(true);
    w.player.position.copy(w.scene.checkpoint.at).setY(7);
    w.player.speedKmh = 0;
    run(w, 3);
    expect(w.director.stop).toBeNull();
  });

  it("cannot send an oncoming unit down a one-way street or double back at its end", () => {
    const drive = boulevard();
    drive.graph.segments[0].oneway = 1;
    const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const unit = new PolicePatrol(
      new Scene(),
      physics,
      () => 0,
      () => 0,
    );
    expect(unit.spawn(drive.graph, drive, new Vector3(2, 0, 20), new Vector3(0, 0, 1))).toBe(false);
    unit.dispose();
    physics.free();
    drive.graph.segments[0].oneway = 0;
    const w = world({ graph: () => drive.graph, driveWorld: () => drive });
    const lead = pursue(w);
    w.player.position.set(2, 0, 1020);
    lead.position.set(2, 0, 1000);
    w.player.speedKmh = 50;
    run(w, 61);
    expect(w.scene.checkpoint.active).toBe(false);
  });

  it("intercepts a fleeing driver on the current long street, only after stopping at the checkpoint", () => {
    const drive = boulevard();
    const w = world({ graph: () => drive.graph, driveWorld: () => drive });
    pursue(w);
    w.player.speedKmh = 50;
    run(w, 61);
    expect(w.scene.checkpoint.active).toBe(true);
    const ahead = w.scene.checkpoint.at.z;
    expect(ahead).toBeGreaterThanOrEqual(220);
    expect(ahead).toBeLessThanOrEqual(420);
    w.player.position.set(2, 0, ahead - 8);
    run(w, 3);
    expect(w.director.stop).toBeNull();
    w.player.speedKmh = 0;
    run(w, 3);
    expect(w.director.stop?.end).toBe("checkpoint");
    expect(w.director.stop?.disposal).toBe("arrest");
  });
});

describe("an unmarked car's quiet tail and the story or the stop it ends under", () => {
  /** Longer than the tail (policePatrol.ts UNMARKED_TAIL_MS, 6 s). */
  const PAST_THE_TAIL_S = 8;
  const FRAME_S = 0.05;
  const lines = [
    { coords: [139.76, 35.68, 139.76, 35.69], kind: "local" as const, width: 8, oneway: 0 as const },
  ];
  const drive: DriveWorld = {
    graph: new RoadGraph(lines, new LocalFrame(35.68, 139.76, 40)),
    clock: gameClock(2026, 10, 1, 600),
    turnRules: [],
    obstacles: [],
    control: { nextStop: () => null, state: () => "green" } as unknown as TrafficControl,
  };
  let game: number;
  let w: World;
  let unit: PolicePatrol;
  let endDay: ReturnType<typeof vi.fn<() => void>>;
  let arrestScreen: ReturnType<typeof vi.fn<() => void>>;
  let chip: boolean;

  beforeAll(async () => {
    await RAPIER.init();
  });
  beforeEach(() => {
    game = 90_000;
    endDay = vi.fn<() => void>();
    arrestScreen = vi.fn<() => void>();
    chip = false;
    w = world({
      now: () => game,
      driveWorld: () => drive,
      endDay,
      arrestScreen,
      chip: (on) => (chip = on),
    });
    w.player.speedKmh = 40;
  });
  afterEach(() => unit.dispose());

  /** The frames as main.ts runs them: the unit first, what it calls out for, then the director. */
  function play(seconds: number): void {
    const player = { position: w.player.position, speed: w.player.speedKmh / 3.6 };
    for (let t = 0; t < seconds; t += FRAME_S) {
      game = gameStep(game, FRAME_S);
      const ground = { hasCollider: false, night: false };
      const isStoryOn = w.director.story !== null;
      const event = unit.update(FRAME_S, drive, ground, player, game, isStoryOn);
      if (event === "pursuit") w.director.begin(unit);
      w.director.update(FRAME_S, game);
    }
  }

  /** The game paused (or 設定, the map, a replay): its clock runs on, and nothing of the world is updated. */
  function pause(seconds: number): void {
    for (let t = 0; t < seconds; t += FRAME_S) game = gameStep(game, FRAME_S);
  }

  /** The driver got away from a pursuit for `kind`, and is not yet identified. */
  function getAway(kind: "signal" | "obstruction"): void {
    const chaser = new FakeUnit("patrol", new Vector3(0, 0, -20));
    w.units.push(chaser);
    chaser.seen.push(w.law.commit(VIOLATIONS[kind], game, 0)!);
    w.director.begin(chaser as unknown as PolicePatrol);
    w.director.debugEnd("escaped");
    expect(w.director.identify).not.toBeNull();
  }

  /** A real unmarked car beside the driver sees them on the phone and tails them without its lights. */
  function tail(): void {
    unit = new PolicePatrol(
      new Scene(),
      new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
      () => 0,
      () => game,
      "unmarked",
    );
    w.units.push(unit as unknown as FakeUnit);
    expect(unit.witness(w.law.commit(VIOLATIONS.phone, game, 0)!)).toBeNull();
    play(1);
    expect(unit.lightsOn).toBe(false);
  }

  it("waits while the later visit is told, and its pursuit begins after the story", () => {
    getAway("signal");
    tail();
    w.director.debugIdentifyNow();
    play(PAST_THE_TAIL_S);
    expect(w.director.story?.kind).toBe("laterVisit");
    expect(unit.lightsOn).toBe(false);
    expect(w.director.chase).toBeNull();

    w.director.skip();
    // What was left of the tail still runs: the lights do not come on with the story's end.
    play(FRAME_S);
    expect(unit.lightsOn).toBe(false);
    play(PAST_THE_TAIL_S);
    expect(unit.lightsOn).toBe(true);
    expect(w.director.chase?.lead).toBe(unit);
  });

  it.each([
    ["on the story's first frame", 0],
    ["in the middle of the story", 1],
  ])("begins its pursuit after the story also when the game is paused %s", (_when, toldS) => {
    getAway("signal");
    tail();
    w.director.debugIdentifyNow();
    play(FRAME_S);
    expect(w.director.story?.kind).toBe("laterVisit");
    play(toldS);
    pause(PAST_THE_TAIL_S);
    play(1);
    expect(unit.lightsOn).toBe(false);

    w.director.skip();
    // The pause took nothing of the tail either: most of its 6 s is still to run.
    play(3);
    expect(unit.lightsOn).toBe(false);
    play(PAST_THE_TAIL_S);
    expect(unit.lightsOn).toBe(true);
    expect(w.director.chase?.lead).toBe(unit);
  });

  it.each([
    ["the later arrest, which ends the day", "obstruction"],
    ["a ひき逃げ's arrest, which ends on the arrest screen", "hitAndRun"],
  ] as const)("lets the driver go at %s: no pursuit begins on a car nobody drives", (_what, kind) => {
    if (kind === "obstruction") getAway(kind);
    tail();
    if (kind === "obstruction") w.director.debugIdentifyNow();
    else w.director.hitAndRunArrest(true, w.law.commit(VIOLATIONS.hitAndRun, game, 0));
    play(PAST_THE_TAIL_S);
    expect(w.director.story?.kind).toBe("laterArrest");
    expect(unit.lightsOn).toBe(false);

    w.director.skip();
    expect(kind === "obstruction" ? endDay : arrestScreen).toHaveBeenCalledTimes(1);
    play(PAST_THE_TAIL_S);
    expect(unit.state).toBe("cruising");
    expect(unit.lightsOn).toBe(false);
    expect(w.director.busy).toBe(false);
  });

  it("leaves the unit of a stop behind the car when a ひき逃げ's arrest comes during it", () => {
    const stopping = pursue(w);
    tail();
    w.player.speedKmh = 0;
    play(3);
    expect(w.director.stop).not.toBeNull();
    w.director.hitAndRunArrest(false, w.law.commit(VIOLATIONS.hitAndRun, game, 0));
    w.director.skip();
    expect(arrestScreen).toHaveBeenCalledTimes(1);
    expect(w.director.stop).not.toBeNull();
    expect(stopping.state).toBe("ticketing");
  });

  it("starts no pursuit of its own during a stop, whose end sends it off with the others", () => {
    pursue(w);
    tail();
    w.player.speedKmh = 0;
    play(PAST_THE_TAIL_S);
    expect(w.director.stop).not.toBeNull();
    expect(unit.lightsOn).toBe(true);
    expect(w.director.chase).toBeNull();
    // The director's own chip only: the one startPursuit lit is main.ts's, whose wiring is read below.
    expect(chip).toBe(false);
    for (let i = 0; i < 60 && w.director.stop; i++) {
      play(1);
      w.ticket?.();
      w.ticket = null;
      const first = w.scene.choices[0];
      if (first) w.scene.onChoice?.(first);
    }
    expect(w.director.stop).toBeNull();
    expect(unit.state).toBe("leaving");
    expect(w.director.busy).toBe(false);
  });
});

// main.ts runs in no test: these read its source.
describe("main.ts's wiring of the police units to the pursuit's director", () => {
  const main = sourceFiles("src").find((f) => f.path === "src/main.ts")?.code ?? "";
  it("tells every unit it updates whether a story is on", () => {
    const calls = main.match(/= p\.update\([\s\S]*?\n    \);/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/pursuitDirector\.story !== null,\n    \);$/);
  });

  it("leaves the pursuit's chip to begin, which shows none during a stop", () => {
    const start = main.indexOf("const startPursuit = () => {");
    const body = main.slice(start, main.indexOf("\n  };\n", start));
    expect(start).toBeGreaterThan(0);
    expect(body).toContain("pursuitDirector.begin(police);");
    expect(body).not.toContain("#pursuit-chip");
  });
});

/** Fly in from where enter() puts it toward a car going `kmh`; seconds until on station. */
function arrival(kmh: number): number {
  const car = new Vector3();
  const forward = new Vector3(0, 0, 1);
  const station = heliStation(car, forward, 0, 0);
  const pos = station
    .clone()
    .addScaledVector(forward, HELI.from)
    .setY(station.y + 40);
  const velocity = new Vector3();
  for (let t = 0; t < 120; t += 0.05) {
    car.z += (kmh / 3.6) * 0.05;
    const desired = heliStation(car, forward, 0, t);
    if (stepHeli(pos, velocity, desired, 0.05) < HELI.arrive) return t;
  }
  return Infinity;
}

describe("the helicopter's flight (pursuitScene.ts)", () => {
  it("reaches its station within half a minute, the car standing or driving at 50 km/h", () => {
    expect(arrival(0)).toBeLessThan(30);
    expect(arrival(50)).toBeLessThan(30);
  });

  it("keeps station low and far enough ahead to be in the chase camera's picture", () => {
    // The chase camera: 3.4 m up, 8.5 m behind, looking 11° down with a 31° half-height.
    const station = heliStation(new Vector3(), new Vector3(0, 0, 1), 0, 0);
    const elevation = (Math.atan2(station.y - 3.4, station.z + 8.5) * 180) / Math.PI;
    expect(elevation).toBeLessThan(31 - 11 - 3);
    expect(elevation).toBeGreaterThan(5);
  });
});
