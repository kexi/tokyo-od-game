import { LocalFrame } from "../src/geo/frame";
import { isShopOpen, SHOP_KINDS, signboardRule, USAGES, ZONES, zoneCode } from "../src/world/districtRules";
import { hash, SIGNBOARD_DRAWS } from "../src/world/facadeData";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { hasRoadside, usesGroundSurface } from "../src/world/roadClass";
import { SIGNBOARD_CLEARANCE } from "../src/world/signboardAssumptions";
import {
  faceOf,
  hoursShift,
  kindsOf,
  panelsOf,
  planColumns,
  SignSurroundings,
  wholeWalls,
  type SignObstacle,
  type Wall,
  type WireLine,
} from "../src/world/signboardPlan";
import { SIGNBOARD_SHOPS } from "../src/world/signboardShops";

/**
 * What the Web's 袖看板 rules and planner give, for the Mac edition's unit checks to compare with
 * (native/tests/Signboards.cpp reads tests/fixtures/signboards.json): the rule of each building
 * (districtRules.ts signboardRule), the fronts of a few wall sets (wholeWalls), the columns planned on a
 * few streets with their posts, wires and paving (planColumns), the signs of a column (panelsOf), the
 * shops (faceOf), their hours (hoursShift, isShopOpen) and the shops' kinds. Written by
 * scripts/signboardFixture.ts; tests/signboards.test.ts holds the file to what this gives now, so a change
 * to the Web's rules shows up as a stale fixture and not as a silent drift.
 */

const LAT0 = 35.694;
const LON0 = 139.703;
const frame = new LocalFrame(LAT0, LON0, 40);
const M_LAT = 1 / 110_950;
const M_LON = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));

/** A street through points x east, z south (m, the local frame). */
const street = (pts: Array<[number, number]>, width: number, over: Partial<RoadLine> = {}): RoadLine => ({
  coords: pts.flatMap(([x, z]) => [LON0 + x * M_LON, LAT0 - z * M_LAT]),
  width,
  oneway: 0,
  kind: "local",
  ...over,
});

/** The walls of a box x0…x1 × z0…z1 (z south), each with its outward side to (b − a) × up. */
const box = (x0: number, x1: number, z0: number, z1: number): Wall[] => [
  { ax: x1, az: z0, bx: x0, bz: z0 },
  { ax: x1, az: z1, bx: x1, bz: z0 },
  { ax: x0, az: z1, bx: x1, bz: z1 },
  { ax: x0, az: z0, bx: x0, bz: z1 },
];
/** A box's front (its north wall) cut into `pieces` straight pieces, as LOD1 cuts it at a neighbour. */
const cutBox = (x0: number, x1: number, z0: number, z1: number, pieces: number): Wall[] => {
  const [, east, south, west] = box(x0, x1, z0, z1);
  const front: Wall[] = Array.from({ length: pieces }, (_, i) => ({
    ax: x1 - ((x1 - x0) * i) / pieces,
    az: z0,
    bx: x1 - ((x1 - x0) * (i + 1)) / pieces,
    bz: z0,
  }));
  return [east, ...front, west, south];
};

type Rect = { x0: number; x1: number; z0: number; z1: number };
type Building = { seed: number; columns: number; zone: string; walls: Wall[] };
type Scene = {
  lines: RoadLine[];
  obstacles?: SignObstacle[];
  wires?: WireLine[];
  paving?: Rect[];
  buildings: Building[];
};

const { furniture, signal } = SIGNBOARD_CLEARANCE.value;
const SHOPPING = "商業地域";

/** The streets, posts, wires, paving and buildings the planner is asked about. */
const SCENES: Record<string, Scene> = {
  // A street 8 m wide; buildings 0.5 m, 1 m, 2.5 m and 3.5 m behind its edge, the last facing none.
  straight: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        8,
      ),
    ],
    buildings: [
      { seed: 12345, columns: 1, zone: SHOPPING, walls: box(-60, -50, 4.5, 16) },
      { seed: 777, columns: 2, zone: SHOPPING, walls: box(-40, -24, 5, 17) },
      { seed: 4242, columns: 2, zone: "近隣商業地域", walls: box(0, 10, 6.5, 18) },
      { seed: 99, columns: 1, zone: SHOPPING, walls: box(30, 40, 7.5, 20) },
      // North of the street, its walls listed the other way round.
      { seed: 31337, columns: 2, zone: "", walls: box(-10, 6, -18, -4.8).toReversed() },
      // A wall inside the 幅員 by 0.5 m: less than 0.5 m of sign is left.
      { seed: 2024, columns: 1, zone: SHOPPING, walls: box(60, 72, 3.5, 15) },
    ],
  },
  // A 12 m street meeting a 6 m one: the wider first; a building reaching 2 m into the side street.
  corner: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        12,
      ),
      street(
        [
          [0, -120],
          [0, 120],
        ],
        6,
      ),
    ],
    buildings: [
      { seed: 5150, columns: 2, zone: SHOPPING, walls: box(4, 18, 7, 22) },
      { seed: 8080, columns: 1, zone: SHOPPING, walls: box(-20, -4, -24, -7) },
      { seed: 6006, columns: 2, zone: SHOPPING, walls: box(1, 14, -20, -6.5) },
    ],
  },
  // Posts and a signal by the corners, a wire along the street.
  posts: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        9,
      ),
    ],
    obstacles: [
      { x: -49.55, z: 4.4, clear: furniture },
      { x: -40.4, z: 4.4, clear: furniture },
      { x: -10, z: 4.2, clear: signal },
      { x: 20.4, z: 4.2, clear: furniture },
      { x: 86, z: 4.2, clear: signal },
    ],
    wires: [{ ax: 40, az: 4.4, bx: 62, bz: 4.4 }],
    buildings: [
      { seed: 1111, columns: 1, zone: SHOPPING, walls: box(-50, -40, 5, 16) },
      { seed: 2222, columns: 2, zone: SHOPPING, walls: box(-14, -2, 5, 18) },
      { seed: 3333, columns: 1, zone: SHOPPING, walls: box(20, 30, 5, 15) },
      { seed: 4444, columns: 2, zone: SHOPPING, walls: box(50, 70, 5, 19) },
      { seed: 5555, columns: 1, zone: SHOPPING, walls: box(84, 96, 5, 16) },
    ],
  },
  // A wall 5 m behind the 幅員's edge with a 歩道 drawn before it, another with none, and a building
  // between that street and an alley 2.5 m wide behind it.
  paved: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        9,
      ),
      street(
        [
          [-120, 30],
          [120, 30],
        ],
        2.5,
      ),
    ],
    paving: [{ x0: -120, x1: 120, z0: 4.5, z1: 9.1 }],
    buildings: [
      { seed: 9001, columns: 1, zone: SHOPPING, walls: box(-50, -38, 9.5, 20) },
      { seed: 9002, columns: 2, zone: SHOPPING, walls: box(10, 24, 9.5, 28.2) },
      { seed: 9003, columns: 1, zone: SHOPPING, walls: box(60, 70, -14, -9.5) },
    ],
  },
  // A side street ending at the main street through a building's corner: the corner's sign would reach 1 m
  // and more into its carriageway, the building's walls face only the main street.
  sideways: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        10,
      ),
      street(
        [
          [6, -40],
          [6, -5],
        ],
        6,
      ),
    ],
    buildings: [{ seed: 6116, columns: 2, zone: SHOPPING, walls: box(4, 20, -22, -6) }],
  },
  // The same side street marked a bridge (GSI's 橋 on the ground): no wall faces it, but its carriageway
  // still keeps the corner's sign out.
  bridgeSide: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        10,
      ),
      street(
        [
          [6, -40],
          [6, -5],
        ],
        6,
        { bridge: true },
      ),
    ],
    buildings: [{ seed: 6116, columns: 2, zone: SHOPPING, walls: box(4, 20, -22, -6) }],
  },
  // And marked a tunnel: its carriageway keeps the sign out all the same (carriagewaysAt).
  tunnelSide: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        10,
      ),
      street(
        [
          [6, -40],
          [6, -5],
        ],
        6,
        { tunnel: true },
      ),
    ],
    buildings: [{ seed: 6116, columns: 2, zone: SHOPPING, walls: box(4, 20, -22, -6) }],
  },
  // A front cut in three, and a bridge and a tunnel no sign hangs over.
  pieces: {
    lines: [
      street(
        [
          [-120, 0],
          [120, 0],
        ],
        10,
      ),
      street(
        [
          [-120, 60],
          [120, 60],
        ],
        10,
        { bridge: true },
      ),
      street(
        [
          [-120, -60],
          [120, -60],
        ],
        10,
        { tunnel: true },
      ),
    ],
    buildings: [
      { seed: 7070, columns: 2, zone: SHOPPING, walls: cutBox(-30, -6, 5.5, 20, 3) },
      { seed: 7071, columns: 1, zone: SHOPPING, walls: box(0, 12, 65.5, 80) },
      { seed: 7072, columns: 1, zone: SHOPPING, walls: box(0, 12, -80, -65.5) },
    ],
  },
};

/** Wall sets for wholeWalls: a front in three pieces, a bend past 5°, a ring given in a shuffled order. */
const WALL_SETS: Record<string, Wall[]> = {
  pieces: cutBox(0, 30, 0, 12, 3),
  bend: [
    { ax: 0, az: 0, bx: 10, bz: 0 },
    { ax: 10, az: 0, bx: 20, bz: 0.5 },
    { ax: 20, az: 0.5, bx: 30, bz: 3 },
    { ax: 30, az: 3, bx: 30, bz: 15 },
    { ax: 30, az: 15, bx: 0, bz: 15 },
    { ax: 0, az: 15, bx: 0, bz: 0 },
  ],
  shuffled: (() => {
    const walls = cutBox(5, 25, 2, 14, 2);
    return [walls[2], walls[4], walls[0], walls[3], walls[1]];
  })(),
};

const round = (v: number) => Math.round(v * 1e6) / 1e6;
const wallOf = (w: Wall) => [round(w.ax), round(w.az), round(w.bx), round(w.bz)];

/** A building's own numbers, the same on every run (draws from 0x5167). */
function* draws(seed: number): Generator<number> {
  for (let k = 0; ; k++) yield hash(seed, k);
}

export function signboardFixture() {
  const random = draws(0x5167)[Symbol.iterator]();
  const next = () => random.next().value as number;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const usages = USAGES.filter((u) => u !== "駅舎");
  // Half the zones commercial and the heights mostly in range, so that most buildings reach the draw.
  const zones = [
    ...ZONES,
    ...Array.from({ length: ZONES.length }, (_, i) => (i % 2 ? SHOPPING : "近隣商業地域")),
  ];
  const rules = Array.from({ length: 320 }, () => {
    const usage = pick(usages);
    const zone = pick(zones);
    const shopFront = next() < 0.9;
    const storeyM = pick([3, 3.2, 3.5, 3.8, 4.2]);
    const tallM = Math.round((6 + next() * 44) * 10) / 10;
    const seed = Math.floor(next() * 4294967296) >>> 0;
    const facts = { usage: USAGES.indexOf(usage), zone: ZONES.indexOf(zone), storeys: 0, tallM };
    const rule = signboardRule(
      facts,
      { style: 0, use: 0, shopFront, storeyM },
      hash(seed, SIGNBOARD_DRAWS.carried),
      hash(seed, SIGNBOARD_DRAWS.second),
    );
    return { usage, zone, shopFront, storeyM, tallM, seed, rule };
  });
  const fronts = Object.fromEntries(
    Object.entries(WALL_SETS).map(([name, walls]) => [
      name,
      { walls: walls.map(wallOf), fronts: wholeWalls(walls).map(wallOf) },
    ]),
  );
  const plans = Object.entries(SCENES).map(([name, scene]) => {
    const graph = new RoadGraph(scene.lines, frame);
    const isPaving = (x: number, z: number) =>
      (scene.paving ?? []).some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
    const around = new SignSurroundings(graph, scene.obstacles ?? [], scene.wires ?? [], isPaving);
    return {
      name,
      streets: graph.segments.map((seg) => ({
        points: seg.pts.map((p) => [round(p.x), round(p.z)]),
        width: seg.line.width,
        // A wall may face it (signboardPlan.ts isSignStreet), and a sign's tip keeps out of its carriageway
        // (carriagewaysAt): a ground street marked a bridge or a tunnel is the second and not the first.
        front: hasRoadside(seg.line) && seg.line.bridge !== true && seg.line.tunnel !== true,
        carriageway: usesGroundSurface(seg.line),
      })),
      obstacles: scene.obstacles ?? [],
      wires: scene.wires ?? [],
      paving: scene.paving ?? [],
      buildings: scene.buildings.map((b) => {
        const zone = zoneCode(b.zone);
        const plan = planColumns({ seed: b.seed, columns: b.columns, zone, walls: b.walls }, around);
        return {
          seed: b.seed,
          columns: b.columns,
          zone: b.zone,
          walls: b.walls.map(wallOf),
          planned: plan.columns.map((c) => [
            round(c.x),
            round(c.z),
            round(c.ox),
            round(c.oz),
            round(c.width),
          ]),
          skip: plan.skip,
        };
      }),
    };
  });
  const panels = Array.from({ length: 80 }, () => {
    const zone = pick(ZONES);
    const building = {
      seed: Math.floor(next() * 4294967296) >>> 0,
      panels: pick([1, 2, 4, 7]),
      storeyM: pick([3, 3.3, 3.6, 4]),
      tallM: Math.round((9 + next() * 50) * 10) / 10,
      zone: ZONES.indexOf(zone),
    };
    const column = pick([0, 1]);
    const base = Math.round((next() * 6 - 1) * 100) / 100;
    const ground = Math.round((base + next() * 3 - 1.5) * 100) / 100;
    const signs = panelsOf(building, column, base, ground).map((p) => ({
      storey: p.storey,
      bottom: round(p.bottom),
      top: round(p.top),
      face: faceOf(building, column, p.storey, SIGNBOARD_SHOPS),
      shift: round(hoursShift(building.seed, column, p.storey)),
    }));
    return { ...building, zone, column, base, ground, signs };
  });
  const hours = Array.from({ length: 60 }, () => {
    const kind = Math.floor(next() * SHOP_KINDS.length);
    const hour = pick([0, 3, 7.5, 8.75, 9.2, 11, 13, 17.45, 18.1, 20.3, 21.25, 23.4, 24.9]);
    const dayOff = next() < 0.3;
    const shift = round(next() - 0.5);
    return { kind, hour, dayOff, shift, open: isShopOpen(kind, hour, dayOff, shift) };
  });
  return {
    rules,
    fronts,
    plans,
    panels,
    hours,
    shopKinds: SHOP_KINDS.map((k) => k.name),
    faces: kindsOf(SIGNBOARD_SHOPS),
  };
}

/** Repository path of the file. */
export const SIGNBOARD_FIXTURE_PATH = "tests/fixtures/signboards.json";
