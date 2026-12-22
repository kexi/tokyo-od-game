import { USAGES, ZONES, usageCode, zoneCode, type BuildingFacts } from "../src/world/districtRules";
import {
  planEdging,
  planThings,
  roofRandom,
  roofShapeSteps,
  type RoofItem,
  type RoofMesh,
  type RoofShape,
} from "../src/world/rooftopPlan";
import { rooftopRule } from "../src/world/rooftopRules";

/**
 * What the Web's rooftop rules and planner give for a set of buildings, for the Mac edition's unit
 * checks to compare with (native/tests/Rooftops.cpp reads tests/fixtures/rooftops.json): the rule of each
 * (usage, zone, storeys, height, roof, seed), and the roof's outline and the things planned on a few
 * shapes. Written by scripts/rooftopFixture.ts; tests/rooftops.test.ts holds the file to what this
 * gives now, so a change to the Web's rules shows up as a stale fixture and not as a silent drift.
 */

type Point = [number, number];
const turned = (points: Point[], angle: number, dx = 0, dz = 0): Point[] =>
  points.map(([x, z]) => [
    x * Math.cos(angle) - z * Math.sin(angle) + dx,
    x * Math.sin(angle) + z * Math.cos(angle) + dz,
  ]);
const box = (w: number, d: number): Point[] => [
  [0, 0],
  [w, 0],
  [w, d],
  [0, d],
];
const fan = (ring: Point[]): Point[][] => ring.slice(2).map((_, i) => [ring[0], ring[i + 1], ring[i + 2]]);

/** The shapes, as the LOD1 roof triangles (any winding: the second box is listed clockwise). */
const SHAPES: Record<string, Point[][]> = {
  box: fan(box(18, 12)),
  clockwise: fan(turned(box(26, 15), 0.4, 100, -50).toReversed()),
  wide: fan(box(64, 42)),
  small: fan(box(7, 6)),
  ell: [
    ...fan([
      [0, 0],
      [30, 0],
      [30, 12],
      [12, 12],
      [0, 12],
    ]),
    ...fan([
      [0, 12],
      [12, 12],
      [12, 26],
      [0, 26],
    ]),
  ],
  courtyard: (() => {
    const outer = box(30, 30);
    const inner = box(10, 10).map(([x, z]): Point => [x + 10, z + 10]);
    return [0, 1, 2, 3].flatMap((k) => {
      const n = (k + 1) % 4;
      return [
        [outer[k], outer[n], inner[n]],
        [outer[k], inner[n], inner[k]],
      ];
    });
  })(),
  wedge: fan([
    [0, 0],
    [40, 0],
    [28, 16],
    [4, 16],
  ]),
};

/** A roof as the LOD1 mesh has it: the triangles at `y` and the walls' quads below them. */
function roofOf(triangles: Point[][], y: number): RoofShape {
  const vertices: number[] = [];
  for (const t of triangles) for (const [x, z] of t) vertices.push(x, y, z);
  for (const t of triangles)
    for (let e = 0; e < 3; e++) {
      const [a, b] = [t[e], t[(e + 1) % 3]];
      vertices.push(a[0], 0, a[1], b[0], 0, b[1], b[0], y, b[1]);
    }
  const mesh: RoofMesh = {
    count: vertices.length / 3,
    at: (i, into) => {
      for (let k = 0; k < 3; k++) into[k] = vertices[i * 3 + k];
    },
    idAt: () => 1,
    index: null,
  };
  const steps = roofShapeSteps(mesh, () => true);
  for (;;) {
    const result = steps.next();
    if (result.done) return result.value[0];
  }
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;
const itemOf = ({ part, x, y, z, ux, uz, sx, sy, sz }: RoofItem) => ({
  part,
  at: [x, y, z, ux, uz, sx, sy, sz].map(round),
});

type Facts = { usage: string; zone: string; storeys: number; tallM: number };
const factsOf = ({ usage, zone, storeys, tallM }: Facts): BuildingFacts => ({
  usage: usageCode(usage),
  zone: zoneCode(zone),
  storeys,
  tallM,
});

/** A small generator of the cases, so the file is the same on every run. */
function* draws(seed: number): Generator<number> {
  let h = seed;
  for (;;) {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    yield h / 4294967296;
  }
}

/**
 * The roofs planned, each with every one of PLAN_SEEDS or with its own `seeds`. The last two are seeded
 * so a 高置水槽 stands on the 塔屋 (a stair's head, then a machine room) under a 屋上広告, on the turned
 * box: addTank's branch that moves it over the room and turns it across, which none of PLAN_SEEDS reaches.
 */
const PLANS: Array<{ shape: string; facts: Facts; seeds?: number[] }> = [
  { shape: "box", facts: { usage: "業務施設", zone: "商業地域", storeys: 8, tallM: 30 } },
  { shape: "box", facts: { usage: "共同住宅", zone: "第1種住居地域", storeys: 6, tallM: 18 } },
  { shape: "clockwise", facts: { usage: "商業施設", zone: "商業地域", storeys: 5, tallM: 22 } },
  { shape: "wide", facts: { usage: "業務施設", zone: "商業地域", storeys: 12, tallM: 48 } },
  { shape: "wide", facts: { usage: "工場", zone: "工業地域", storeys: 2, tallM: 9 } },
  { shape: "small", facts: { usage: "店舗等併用住宅", zone: "近隣商業地域", storeys: 4, tallM: 12 } },
  { shape: "ell", facts: { usage: "宿泊施設", zone: "商業地域", storeys: 9, tallM: 32 } },
  { shape: "courtyard", facts: { usage: "", zone: "商業地域", storeys: 0, tallM: 26 } },
  { shape: "wedge", facts: { usage: "商業系複合施設", zone: "近隣商業地域", storeys: 6, tallM: 24 } },
  {
    shape: "clockwise",
    facts: { usage: "商業施設", zone: "商業地域", storeys: 4, tallM: 15.6 },
    seeds: [0x538453d7],
  },
  {
    shape: "clockwise",
    facts: { usage: "商業施設", zone: "商業地域", storeys: 6, tallM: 22.4 },
    seeds: [0x538453d7],
  },
];
const PLAN_SEEDS = [0x1234567, 0x9e3779b9, 0xdeadbeef];

export function rooftopFixture() {
  const random = draws(0x7f1)[Symbol.iterator]();
  const next = () => random.next().value as number;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const usages = USAGES.filter((u) => u !== "駅舎");
  const zones = ZONES;
  const rules = Array.from({ length: 240 }, () => {
    const facts: Facts = {
      usage: pick(usages),
      zone: pick(zones),
      storeys: pick([0, 1, 3, 4, 6, 9, 14, 30]),
      tallM: Math.round((4 + next() * 56) * 10) / 10,
    };
    const roofM2 = Math.round(10 + next() * next() * 6000);
    const seed = Math.floor(next() * 4294967296) >>> 0;
    const rule = rooftopRule(factsOf(facts), roofM2, (k) => roofRandom(seed, k));
    return { ...facts, roofM2, seed, rule };
  });
  const shapes = Object.fromEntries(
    Object.entries(SHAPES).map(([name, triangles]) => {
      const roof = roofOf(triangles, 30);
      return [name, { triangles, area: round(roof.area), edges: roof.edges.length / 4 }];
    }),
  );
  const plans = PLANS.flatMap(({ shape, facts, seeds = PLAN_SEEDS }) =>
    seeds.map((seed) => {
      const roof = roofOf(SHAPES[shape], facts.tallM);
      return {
        shape,
        ...facts,
        seed,
        things: planThings(roof, factsOf(facts), seed).map(itemOf),
        edging: planEdging(roof, factsOf(facts), seed).map(itemOf),
      };
    }),
  );
  return { rules, shapes, plans };
}

/** Repository path of the file. */
export const ROOFTOP_FIXTURE_PATH = "tests/fixtures/rooftops.json";
