import RAPIER from "@dimforge/rapier3d-compat";
import { Matrix4, Scene, Vector3 } from "../src/gpu";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FrameWork } from "../src/game/frameWork";
import { SerialWork } from "../src/game/serialWork";
import { LocalFrame } from "../src/geo/frame";
import type { DemStore } from "../src/world/dem";
import { KERB, Pavements, type PavementPolygon } from "../src/world/pavements";
import { PavingOrder } from "../src/world/pavingOrder";
import type { Tide } from "../src/world/tide";
import { WaterLayer } from "../src/world/water";

beforeAll(() => RAPIER.init());
afterEach(() => vi.unstubAllGlobals());

/**
 * The paving of a road load goes up after the bridge decks of the same load (PavingOrder), whichever
 * of the two chains main.ts's refreshRoads starts reaches the road queue first.
 */
describe("PavingOrder", () => {
  it("holds paving that arrives before its load's decks and hands it back when they are placed (the start at SPAWN)", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.arrive(1, "paving 1", false)).toBe("held");
    expect(order.decksPlaced(1)).toEqual({ kind: "build", paving: "paving 1" });
    // The install and the load end: nothing is built twice.
    expect(order.buildEnded()).toBeNull();
    expect(order.streetsEnded(1)).toBeNull();
  });

  it("builds paving that arrives after its load's decks at once", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.decksPlaced(1)).toBeNull();
    expect(order.arrive(1, "paving 1", false)).toBe("afterDecks");
  });

  it("builds paving ahead of the decks while the car waits for its street, and asks for a check once they land", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.arrive(1, "paving 1", true)).toBe("beforeDecks");
    expect(order.decksPlaced(1)).toEqual({ kind: "check" });
  });

  it("asks nothing when the same load's decks are placed again (a recenter's install, places.json's rebuild)", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.arrive(1, "paving 1", true)).toBe("beforeDecks");
    expect(order.decksPlaced(1)).toEqual({ kind: "check" });
    expect(order.decksPlaced(1)).toBeNull();
    order.begin(2);
    expect(order.arrive(2, "paving 2", false)).toBe("held");
    expect(order.decksPlaced(2)).toEqual({ kind: "build", paving: "paving 2" });
    expect(order.decksPlaced(2)).toBeNull();
  });

  it("lets held paving go without decks once nothing will lay them (a failed build), and checks it if they land later", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.arrive(1, "paving 1", false)).toBe("held");
    expect(order.buildEnded()).toBeNull();
    expect(order.streetsEnded(1)).toBe("paving 1");
    // A later build of the same tiles (places.json's) lays the decks after all: the paving is checked.
    order.buildStarted();
    expect(order.decksPlaced(1)).toEqual({ kind: "check" });
    expect(order.buildEnded()).toBeNull();
  });

  it("builds paving that arrives after its load's streets ended without decks at once, and checks it if they land", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.buildEnded()).toBeNull();
    expect(order.streetsEnded(1)).toBeNull();
    expect(order.arrive(1, "paving 1", false)).toBe("beforeDecks");
    order.buildStarted();
    expect(order.decksPlaced(1)).toEqual({ kind: "check" });
  });

  it("keeps held paving while a recenter that made the load's build stale is still to install", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted(); // refreshRoads' build
    order.buildStarted(); // a recenter starts: the first build turns stale
    expect(order.arrive(1, "paving 1", false)).toBe("held");
    expect(order.buildEnded()).toBeNull();
    expect(order.streetsEnded(1)).toBeNull();
    // The recenter's install lays the load's decks.
    expect(order.decksPlaced(1)).toEqual({ kind: "build", paving: "paving 1" });
    expect(order.buildEnded()).toBeNull();
  });

  it("drops paving held for a load that a newer load replaced, and older decks do not release the newer paving", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    expect(order.arrive(1, "paving 1", false)).toBe("held");
    order.begin(2);
    // A recenter installs the tiles of load 1 while load 2's are still read.
    expect(order.decksPlaced(1)).toBeNull();
    expect(order.arrive(2, "paving 2", false)).toBe("held");
    expect(order.decksPlaced(1)).toBeNull();
    expect(order.buildEnded()).toBeNull();
    expect(order.decksPlaced(2)).toEqual({ kind: "build", paving: "paving 2" });
  });

  it("asks nothing of decks placed before any load's tiles were read (a recenter right after the start)", () => {
    const order = new PavingOrder<string>();
    expect(order.decksPlaced(0)).toBeNull();
  });

  it("ignores the end of a load that a newer one replaced (a 移動 during a load)", () => {
    const order = new PavingOrder<string>();
    order.begin(1);
    order.buildStarted();
    order.begin(2);
    expect(order.arrive(2, "paving 2", false)).toBe("held");
    // The first load's build and chain end after the second began: its decks are still to come.
    expect(order.buildEnded()).toBeNull();
    expect(order.streetsEnded(1)).toBeNull();
    order.buildStarted();
    expect(order.decksPlaced(2)).toEqual({ kind: "build", paving: "paving 2" });
  });
});

const frame = new LocalFrame(35.68, 139.76, 40);
/** A square of paving in lon/lat, from local (x, z) with sides `size` m. */
const square = (x: number, z: number, size: number): PavementPolygon => ({
  kind: "sidewalk",
  rings: [
    [
      [x, z],
      [x + size, z],
      [x + size, z + size],
      [x, z + size],
    ].flatMap(([px, pz]) => {
      const g = frame.toGeodetic(new Vector3(px, 0, pz));
      return [g.lon, g.lat];
    }),
  ],
});
const fakeCanvas = () =>
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ({ fillRect: () => {} }) }),
  });
const topOf = (world: RAPIER.World, x: number, z: number) => {
  world.step();
  const hit = world.castRay(new RAPIER.Ray({ x, y: 20, z }, { x: 0, y: -1, z: 0 }), 40, true);
  return hit ? 20 - hit.timeOfImpact : null;
};

/**
 * main.ts's wiring in the small: the paving's job and the install's job on one SerialWork, the
 * install laying a bridge deck over a riverbed (groundY answers the deck once it is placed).
 */
async function loadWith(hold: boolean) {
  fakeCanvas();
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const RIVERBED = -2;
  const DECK = 3;
  let deck: number | null = null;
  const pavements = new Pavements(scene, world, () => deck ?? RIVERBED);
  const queue = new SerialWork();
  const order = new PavingOrder<PavementPolygon[]>();
  const lay = (polys: PavementPolygon[]) =>
    pavements.rebuildAsync(polys, frame, new FrameWork(4, async () => {}));
  order.begin(1);
  order.buildStarted();
  // The paving's tiles reach the queue first, as at SPAWN.
  const paving = queue.run(async () => {
    const polys = [square(0, 0, 10)];
    const arrival = hold ? order.arrive(1, polys, false) : "afterDecks";
    if (arrival !== "held") await lay(polys);
  });
  const install = queue.run(async () => {
    deck = DECK; // water.setRoadsAsync
    const next = order.decksPlaced(1);
    if (next?.kind === "build") void queue.run(() => lay(next.paving));
  });
  await Promise.all([paving, install]);
  order.buildEnded();
  order.streetsEnded(1);
  await queue.run(async () => {});
  const top = topOf(world, 5, 5);
  pavements.clear();
  world.free();
  return { top, deckTop: DECK + KERB, riverbedTop: RIVERBED + KERB };
}

/**
 * main.ts's wiring when the next load's tiles arrive during an install: a recenter builds load 1's
 * tiles; before its install reaches the water step, load 2 begins and its tiles arrive (roadDataLoad
 * turns 2), and load 2's paving queues behind the install. Load 2's graph has a bridge that load 1's
 * has not (x 20–30). `takeLoadAtStart`: the install tells PavingOrder the load taken when its build
 * started (main.ts now); otherwise the load the tiles are at by the water step (main.ts before).
 */
async function nextLoadDuringInstall(takeLoadAtStart: boolean) {
  fakeCanvas();
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const RIVERBED = -2;
  const DECK = 3;
  /** The bridges whose decks are placed, as [x0, x1] (each 10 m wide in z from 0). */
  let decks: Array<[number, number]> = [];
  const groundY = (x: number) => (decks.some(([x0, x1]) => x >= x0 && x <= x1) ? DECK : RIVERBED);
  const pavements = new Pavements(scene, world, (x) => groundY(x));
  const queue = new SerialWork();
  const order = new PavingOrder<PavementPolygon[]>();
  const lay = (polys: PavementPolygon[]) =>
    pavements.rebuildAsync(polys, frame, new FrameWork(4, async () => {}));
  const jobs: Promise<unknown>[] = [];
  let dataLoad = 0;
  const install = (graphDecks: Array<[number, number]>, load: number, beforeWater = () => {}) =>
    queue.run(async () => {
      beforeWater();
      decks = graphDecks; // water.setRoadsAsync
      const next = order.decksPlaced(takeLoadAtStart ? load : dataLoad);
      if (next?.kind === "build") jobs.push(queue.run(() => lay(next.paving)));
    });
  const arrive = (load: number, polys: PavementPolygon[]) =>
    queue.run(async () => {
      const arrival = order.arrive(load, polys, false);
      if (arrival !== "held") await lay(polys);
    });
  // Load 1: its streets and decks are in, its chain has ended.
  order.begin(1);
  dataLoad = 1;
  order.buildStarted();
  await install([[0, 10]], 1);
  order.buildEnded();
  order.streetsEnded(1);
  // A recenter builds load 1's tiles; load 2's tiles and paving arrive before its water step.
  order.buildStarted();
  const recenterLoad = dataLoad;
  const paving2 = [square(20, 0, 10)];
  await install([[0, 10]], recenterLoad, () => {
    order.begin(2);
    dataLoad = 2;
    order.buildStarted();
    jobs.push(arrive(2, paving2));
  });
  order.buildEnded();
  // Load 2's install lays its own bridge too.
  await install(
    [
      [0, 10],
      [20, 30],
    ],
    2,
  );
  order.buildEnded();
  order.streetsEnded(2);
  await Promise.all(jobs);
  await queue.run(async () => {});
  const top = topOf(world, 25, 5);
  pavements.clear();
  world.free();
  return { top, deckTop: DECK + KERB, riverbedTop: RIVERBED + KERB };
}

describe("paving and the bridge decks of its load, on one road queue", () => {
  it("lays paving that arrives before its load's decks on the decks, where laid on arrival it stays at the riverbed", async () => {
    const held = await loadWith(true);
    expect(held.top).toBeCloseTo(held.deckTop, 4);
    const unheld = await loadWith(false);
    expect(unheld.top).toBeCloseTo(unheld.riverbedTop, 4);
  });

  it("lays the next load's paving on its own new bridge when its tiles arrive during an install of the previous load's, where told the load at the water step it stays at the riverbed", async () => {
    const taken = await nextLoadDuringInstall(true);
    expect(taken.top).toBeCloseTo(taken.deckTop, 4);
    const live = await nextLoadDuringInstall(false);
    expect(live.top).toBeCloseTo(live.riverbedTop, 4);
  });
});

/** A WaterLayer with one deck span along +x from x = 0 to 20, 5 m either side of the centre line. */
function waterWithSpan() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false })),
  );
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const dem = { ellipsoidal: (_lat: number, _lon: number, h: number) => h } as DemStore;
  const water = new WaterLayer(new Scene(), world, dem, { meanLevel: 0 } as Tide, frame);
  const seg = {};
  const graph = {
    sample: (_seg: unknown, s: number, pos: Vector3, dir: Vector3) => {
      pos.set(s, 0, 0);
      dir.set(1, 0, 0);
      return { pos, dir };
    },
  };
  const internal = water as unknown as {
    graph: unknown;
    spans: Array<{
      seg: unknown;
      s0: number;
      s1: number;
      heights: number[];
      half: number;
      open: [boolean, boolean];
    }>;
    deckToCurrent: Matrix4;
  };
  internal.graph = graph;
  internal.spans = [
    { seg, s0: 0, s1: 20, heights: Array.from({ length: 11 }, () => 3), half: 5, open: [false, false] },
  ];
  return { water, world, internal };
}
const countDeckPoints = (water: WaterLayer, test: (x: number, z: number) => boolean) =>
  new FrameWork(4, async () => {}).run(water.deckPointSteps(test));

describe("deck points on the paving (WaterLayer.deckPointSteps)", () => {
  const count = countDeckPoints;

  it("counts the deck's points on the paving every 2 m along and across, none where the paving is beside it", async () => {
    const { water, world } = waterWithSpan();
    try {
      expect(water.deckSpans).toBe(1);
      // s = 10 … 20 (6 stations) × t = −5, −3, −1, 1, 3, 5.
      expect(await count(water, (x) => x >= 10)).toBe(36);
      expect(await count(water, (_x, z) => z > 6)).toBe(0);
    } finally {
      water.dispose();
      world.free();
    }
  });

  it("reads the points in the current frame after the origin moved", async () => {
    const { water, world, internal } = waterWithSpan();
    try {
      internal.deckToCurrent.makeTranslation(100, 0, 0);
      expect(await count(water, (x) => x >= 110)).toBe(36);
      expect(await count(water, (x) => x < 100)).toBe(0);
    } finally {
      water.dispose();
      world.free();
    }
  });
});
