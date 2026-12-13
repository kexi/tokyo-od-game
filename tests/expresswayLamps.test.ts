import RAPIER from "@dimforge/rapier3d-compat";
import { Object3D, Scene } from "../src/gpu";
import { beforeAll, describe, expect, it } from "vitest";
import { PARAPET_WIDTH } from "../src/expressway/assumptions";
import { LocalFrame } from "../src/geo/frame";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import {
  deckLampSpec,
  isUnderDeck,
  lightDepth,
  placeDeckLamps,
  placeLamps,
  StreetLights,
} from "../src/world/streetLights";

beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const M_LON = 1 / 110_950 / Math.cos((35.68 * Math.PI) / 180);
const M_LAT = 1 / 110_950;
const at = (x: number, z: number) => [139.76 + x * M_LON, 35.68 - z * M_LAT];
const DECK_Y = 9;

/** A one-way deck along z = `z` from x0 to x1 (cars going +x), `width` m between the parapets. */
const deck = (width: number, z = 0, x0 = 0, x1 = 400, xid = "R:0"): RoadLine => ({
  coords: [...at(x0, z), ...at(x1, z)],
  width,
  oneway: 1,
  kind: "highway",
  source: "osm",
  cls: "expressway",
  structure: "viaduct",
  level: 1,
  xid,
});
const street: RoadLine = { coords: [...at(0, 40), ...at(400, 40)], width: 9, oneway: 0, kind: "local" };

/** The graph with every deck's surface at its `heights` entry (by xid), DECK_Y by default. */
const graphOf = (lines: RoadLine[], heights: Record<string, number> = {}) => {
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments)
    if (seg.line.xid) seg.elev = seg.pts.map(() => heights[seg.line.xid!] ?? DECK_Y);
  graph.ground = () => 0;
  return graph;
};

describe("deckLampSpec: the expressway's lighting class", () => {
  it("lights every deck but a tunnel, 10 m high every 35 m (S ≤ 3.5 H), and no street", () => {
    const spec = deckLampSpec(deck(7))!;
    expect(spec).toMatchObject({ name: "expressway", height: 10, spacing: 35, arrangement: "one-side" });
    expect(spec.spacing).toBeLessThanOrEqual(3.5 * spec.height);
    expect(deckLampSpec({ ...deck(7), structure: "cut" })?.name).toBe("expressway");
    expect(deckLampSpec({ ...deck(7), structure: "tunnel", level: -1 })).toBeNull();
    expect(deckLampSpec(street)).toBeNull();
  });

  it("picks the arrangement by width against the height, as the streets'", () => {
    expect(deckLampSpec(deck(10))!.arrangement).toBe("one-side");
    expect(deckLampSpec(deck(13))!.arrangement).toBe("staggered");
    expect(deckLampSpec(deck(16))!.arrangement).toBe("opposite");
  });
});

describe("placeDeckLamps", () => {
  it("stands a two-lane deck's poles on its left 壁高欄 every 35 m, the arms over the lanes", () => {
    const lamps = placeDeckLamps(graphOf([deck(7), street]));
    expect(lamps.length).toBe(Math.round(400 / 35));
    const xs = lamps.map((l) => l.x).toSorted((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(400 / Math.round(400 / 35), 0);
    for (const l of lamps) {
      // Going +x (east), the left is the north: −z in the local frame.
      expect(l.z).toBeCloseTo(-(3.5 + PARAPET_WIDTH.value / 2), 1);
      expect(Math.sign(l.az)).toBe(1);
      expect(l.deckY).toBe(DECK_Y);
      expect(l.overhead).toEqual({ foot: [], head: [] });
    }
  });

  it("puts the one-sided lamps on the left of the way the cars go, whichever way the points run", () => {
    const against: RoadLine = { ...deck(7), oneway: -1 };
    for (const l of placeDeckLamps(graphOf([against]))) expect(l.z).toBeGreaterThan(0);
  });

  it("pairs a four-lane deck's lamps across it", () => {
    const lamps = placeDeckLamps(graphOf([deck(16)]));
    const north = lamps.filter((l) => l.z < 0);
    const south = lamps.filter((l) => l.z > 0);
    expect(north.length).toBe(south.length);
    expect(north.length).toBeGreaterThan(5);
  });

  it("stands no pole in the lanes of a deck beside it at the same level (a merge)", () => {
    // Two decks edge to edge (7 m each, centres 7 m apart): no parapet between them.
    const lamps = placeDeckLamps(graphOf([deck(7, 0), deck(7, -7, 0, 400, "R:1")]));
    // R:1 lies north of R:0 (local z −10.5 … −3.5): R:0's left parapet is in its lanes.
    for (const l of lamps) expect(Math.abs(l.z + 7) < 3.5 || Math.abs(l.z) < 3.5).toBe(false);
    expect(lamps.length).toBeGreaterThan(5);
  });

  it("keeps a deck crossing over in the lamp's overhead, and leaves the lamp out, but not its own deck", () => {
    const over = { ...deck(9, 0, 150, 250, "R:1"), coords: [...at(200, -60), ...at(200, 60)] };
    const lamps = placeDeckLamps(graphOf([deck(7), over], { "R:1": DECK_Y + 8 }));
    const under = lamps.filter((l) => l.deckY === DECK_Y && Math.abs(l.x - 200) < 4);
    const open = lamps.filter((l) => l.deckY === DECK_Y && Math.abs(l.x - 200) > 20);
    expect(open.length).toBeGreaterThan(5);
    for (const l of open) expect(isUnderDeck(l.overhead, l.deckY!, l.spec.height)).toBe(false);
    expect(under.length).toBeGreaterThan(0);
    for (const l of under) expect(isUnderDeck(l.overhead, l.deckY!, l.spec.height)).toBe(true);
  });

  it("is apart from the streets' lamps (placeLamps gives the decks none)", () => {
    const graph = graphOf([deck(7), street]);
    expect(placeLamps(graph).every((l) => l.deckY === undefined)).toBe(true);
    expect(placeLamps(graph).some((l) => Math.abs(l.z) < 6)).toBe(false);
  });

  it("lights its own deck and not the street under the viaduct", () => {
    const [lamp] = placeDeckLamps(graphOf([deck(7)]));
    // The light's height over the deck is the lamp's; the street under is DECK_Y further down.
    expect(lightDepth(lamp)).toBeGreaterThan(lamp.spec.height);
    expect(lightDepth(lamp)).toBeLessThan(lamp.spec.height + DECK_Y);
    expect(lightDepth({ spec: lamp.spec })).toBe(0);
  });
});

describe("StreetLights with a deck's lamps", () => {
  it("lights them on the deck, builds no pole collider there, and leaves them out of the ground's feet", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const lights = new StreetLights(new Scene(), world, {
      groundAt: () => 0,
      isOpen: () => true,
      isCut: () => true,
      control: { approaches: [], state: () => "green" },
      traffic: { forEachCar: () => {} },
      player: { object: new Object3D(), headlights: [] },
    });
    try {
      lights.rebuild(graphOf([deck(7)]));
      const internals = lights as unknown as {
        lamps: Array<{ ground: number | null; hidden: boolean; collider: unknown; deckY?: number }>;
        live: Uint8Array;
      };
      const decks = internals.lamps.filter((l) => l.deckY !== undefined);
      expect(decks.length).toBe(Math.round(400 / 35));
      for (const l of decks) {
        // On the deck, whatever the ground and a cut's hole under it say.
        expect(l.ground).toBe(DECK_Y);
        expect(l.hidden).toBe(false);
        expect(l.collider).toBeNull();
      }
      expect(internals.live.every((v) => v === 1)).toBe(true);
      expect(lights.feet()).toEqual([]);
    } finally {
      lights.rebuild(null);
      world.free();
    }
  });
});
