import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Texture,
  Vector3,
} from "../src/gpu";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import { GRAPHICS } from "../src/device";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { PROP_GROUPS } from "../src/physics/groups";
import { ALWAYS } from "../src/time/ruleTime";
import { carriagewayWidth, streetSection } from "../src/world/laneChange";
import { riderLine } from "../src/world/pedestrians";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { SidewalkNetwork } from "../src/world/sidewalks";
import {
  ADDED_SPACING,
  CROWN_CLEAR,
  MOVE_OUT_MOST,
  SIGHT,
  STREET_TREE_ASSUMPTIONS,
  TREE_CLEARANCE,
  TRUNK_FROM_KERB,
  WALKERS_CLEAR,
} from "../src/world/streetTreeAssumptions";
import type { SurveyedTree, TreeSurvey } from "../src/world/streetTreeData";
import { TREE_FORMS, treeKindOf } from "../src/world/streetTreeKinds";
import {
  heightUnderDecks,
  planStreetTrees,
  sightLines,
  treeScale,
  walkersLine,
  walkersWithoutPavement,
  type TreeInput,
} from "../src/world/streetTreePlan";
import { dayOfYear, leavesOn, OWN_DAYS, TOKYO_PHENOLOGY } from "../src/world/streetTreeSeason";
import {
  PIT_NODE,
  TREE_MARKS,
  TREE_SPEC,
  TREE_SPEC_PATH,
  TREE_PIT,
  treeNode,
} from "../src/world/streetTreeSpec";
import { packTree, StreetTrees, TREE_LOD, type StreetTreeDeps } from "../src/world/streetTrees";
import { STREET_LIFT_M } from "../src/world/terrainSurface";

const ROOT = join(import.meta.dirname, "..");
const LAT0 = 35.668;
const LON0 = 139.708;
const M_LAT = 1 / 110_950;
const M_LON = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
const frame = new LocalFrame(LAT0, LON0, 40);
/** A street through points in metres east and north of the origin. */
const street = (pts: Array<[number, number]>, width: number, more: Partial<RoadLine> = {}): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [LON0 + x * M_LON, LAT0 + y * M_LAT]),
  width,
  oneway: 0,
  kind: "prefectural",
  ...more,
});
const along = (width: number, more: Partial<RoadLine> = {}) =>
  street(
    [
      [0, 0],
      [400, 0],
    ],
    width,
    more,
  );
const SPECIES = ["イチョウ", "ケヤキ", "シュロ"];
/** A surveyed tree `east`, `north` metres from the origin. */
const tree = (east: number, north: number, more: Partial<SurveyedTree> = {}): SurveyedTree => ({
  lon: LON0 + east * M_LON,
  lat: LAT0 + north * M_LAT,
  species: 0,
  height: 10,
  spread: 3,
  girth: 1,
  ...more,
});
const surveyOf = (...trees: SurveyedTree[]): TreeSurvey => ({
  trees,
  species: SPECIES,
  covers: () => true,
});
const input = (survey: TreeSurvey | null, more: Partial<TreeInput> = {}): TreeInput => ({
  frame,
  survey,
  isCarriageway: () => false,
  ...more,
});
/** North of the street in the local frame: −z. */
const north = (site: { z: number }) => -site.z;

describe("where the surveyed trees stand", () => {
  const graph = new RoadGraph([along(22)], frame);
  const half = carriagewayWidth(graph.segments[0]) / 2;

  it("leaves a tree on the pavement where it was measured", () => {
    const { trees, moved } = planStreetTrees(graph, input(surveyOf(tree(100, half + 2))));
    expect(trees).toHaveLength(1);
    expect(moved).toBe(0);
    expect(north(trees[0])).toBeCloseTo(half + 2, 1);
    expect(trees[0]).toMatchObject({ isSurveyed: true, height: 10, spread: 3 });
  });

  it("takes the 幅員's outer part for the pavement, as the game's lanes do", () => {
    expect(half).toBeLessThan(11);
    const { trees, skipped } = planStreetTrees(graph, input(surveyOf(tree(100, half + 1))));
    expect(skipped.carriageway).toBe(0);
    expect(north(trees[0])).toBeLessThan(11);
  });

  it("sets a tree in the lanes out to the kerb on its own side, trunk and all", () => {
    for (const side of [1, -1]) {
      const { trees, moved } = planStreetTrees(graph, input(surveyOf(tree(100, side * (half - 2)))));
      expect(moved).toBe(1);
      expect(north(trees[0]) * side).toBeGreaterThanOrEqual(half + TRUNK_FROM_KERB.value - 0.01);
      expect(north(trees[0]) * side).toBeLessThan(half + TRUNK_FROM_KERB.value + 0.3);
    }
  });

  it("clears the cars by the trunk's own thickness", () => {
    const thick = { height: 20, spread: 11, girth: 3.4 };
    const { trees } = planStreetTrees(graph, input(surveyOf(tree(100, half - 1, thick))));
    expect(trees[0].radius).toBeGreaterThan(0.45);
    expect(north(trees[0]) - trees[0].radius).toBeGreaterThanOrEqual(half + 0.24);
  });

  it("keeps a tree of a 中央分離帯 the game's street has, and leaves it out where it has none", () => {
    const { trees, skipped } = planStreetTrees(graph, input(surveyOf(tree(100, 0.5))));
    expect(trees).toHaveLength(0);
    expect(skipped.carriageway).toBe(1);
    const divided = new RoadGraph([along(30)], frame);
    const seg = divided.segments[0];
    const section = streetSection(seg);
    seg.section = { ...section, median: 3, carriageway: section.carriageway + 3 };
    const kept = planStreetTrees(divided, input(surveyOf(tree(100, 0.3))));
    expect(kept.trees).toHaveLength(1);
    expect(north(kept.trees[0])).toBeCloseTo(0.3, 1);
  });

  it("keeps out of the corner where two streets' 幅員 cross: a car turning left cuts it", () => {
    const cross = (width: number) =>
      new RoadGraph(
        [
          street(
            [
              [0, 0],
              [200, 0],
              [400, 0],
            ],
            22,
          ),
          street(
            [
              [200, -200],
              [200, 0],
              [200, 200],
            ],
            width,
          ),
        ],
        frame,
      );
    // On the pavement of both, between the lanes' edges and the 幅員's.
    const corner = tree(200 - 10, 10);
    const { trees, skipped } = planStreetTrees(cross(22), input(surveyOf(corner)));
    expect(trees.length + skipped.corner).toBe(1);
    for (const t of trees) expect(Math.abs(t.x - 200)).toBeGreaterThan(11.7);
    expect(planStreetTrees(cross(4.3), input(surveyOf(corner))).trees).toHaveLength(1);
  });

  it("keeps off PLATEAU's carriageway too, and moves no farther than a survey may be out", () => {
    // PLATEAU's asphalt reaches 1.5 m past the lanes: the tree goes to its edge.
    const wide = (_x: number, z: number) => Math.abs(z) < half + 1.5;
    const near = planStreetTrees(graph, input(surveyOf(tree(100, half + 1)), { isCarriageway: wide }));
    expect(north(near.trees[0])).toBeGreaterThanOrEqual(half + 1.5 + TRUNK_FROM_KERB.value - 0.01);
    // 10 m of it: that is another place.
    const { guessed } = MOVE_OUT_MOST.value;
    const square = (_x: number, z: number) => Math.abs(z) < half + guessed + 4;
    const far = planStreetTrees(graph, input(surveyOf(tree(100, half + 1)), { isCarriageway: square }));
    expect(far.skipped.carriageway).toBe(1);
  });

  it("makes way along the street for a post, a signal, a parked car and a crosswalk", () => {
    const at = { x: 100, z: -(half + 2) };
    const clear = TREE_CLEARANCE.value;
    const seg = graph.segments[0];
    const cases: Array<[Partial<TreeInput>, number]> = [
      [{ posts: [at] }, clear.post],
      [{ signals: [{ x: at.x + 3, z: at.z }] }, clear.signal],
      [{ parked: [{ x: at.x + 1, z: at.z }] }, clear.parked],
    ];
    for (const [more, room] of cases) {
      const { trees } = planStreetTrees(graph, input(surveyOf(tree(100, half + 2)), more));
      const [thing] = Object.values(more)[0] as Array<{ x: number; z: number }>;
      expect(trees).toHaveLength(1);
      expect(Math.hypot(trees[0].x - thing.x, trees[0].z - thing.z)).toBeGreaterThanOrEqual(room - 0.02);
      expect(Math.abs(trees[0].x - at.x)).toBeLessThan(3.1);
    }
    const walk = { seg, s: 98, pos: { x: 98, z: 0 } };
    const { trees } = planStreetTrees(graph, input(surveyOf(tree(100, half + 2)), { crosswalks: [walk] }));
    expect(trees[0].x - 98).toBeGreaterThanOrEqual(clear.crosswalk - 0.1);
  });

  it("leaves it out where there is no way to make", () => {
    const posts = [-4, -2, 0, 2, 4].map((d) => ({ x: 100 + d, z: -(half + 2) }));
    const { trees, skipped } = planStreetTrees(graph, input(surveyOf(tree(100, half + 2)), { posts }));
    expect(trees).toHaveLength(0);
    expect(skipped.post).toBe(1);
  });

  it("has no model for a palm, and nothing at all without the survey", () => {
    expect(planStreetTrees(graph, input(surveyOf(tree(100, half + 2, { species: 2 })))).skipped.noModel).toBe(
      1,
    );
    const national = new RoadGraph([along(22, { kind: "national" })], frame);
    expect(planStreetTrees(national, input(null)).trees).toHaveLength(0);
  });
});

describe("what the drivers must see past them", () => {
  const graph = new RoadGraph([along(22)], frame);
  const seg = graph.segments[0];
  const half = carriagewayWidth(seg) / 2;
  /** A tree on the left of a car driving east is north of it, and so is the sign. */
  const sign = { pos: { x: 120, z: -(half + 3) }, travel: { x: 1, z: 0 }, y: 2.6 };

  it("looks at a sign's plate from the lane beside it and at a signal's head from every few metres", () => {
    const plates = sightLines(graph, [], [sign]);
    expect(Math.max(...plates.map((l) => l.to.x - l.from.x))).toBeCloseTo(SIGHT.value.sign, 0);
    for (const { from } of plates) {
      expect(north(from)).toBeGreaterThan(0);
      expect(north(from)).toBeLessThan(half);
    }
    const heads = sightLines(graph, [{ seg, dir: -1, at: 100, head: { x: 290, z: 2 } }], []);
    // Driving west: the line at 100 m of the way is at x = 300, the eyes east of it, south of the middle.
    expect(Math.min(...heads.map((l) => l.from.x))).toBeGreaterThan(299);
    expect(Math.max(...heads.map((l) => l.from.x))).toBeCloseTo(300 + SIGHT.value.signal, 0);
    for (const { from } of heads) expect(north(from)).toBeLessThan(0);
  });

  it("takes the lower branches off a tall tree before a sign, up over the line of sight", () => {
    const sights = sightLines(graph, [], [sign]);
    const tall = surveyOf(tree(117, half + 2, { height: 12, spread: 5 }));
    const before = planStreetTrees(graph, input(tall)).trees[0];
    const { trees, pruned } = planStreetTrees(graph, input(tall, { sights }));
    expect(before.lift).toBeCloseTo(CROWN_CLEAR.value.pavement, 5);
    expect(pruned).toBe(1);
    // The plate's own height and the room over it at most.
    expect(trees[0].lift).toBeGreaterThan(before.lift);
    expect(trees[0].lift).toBeLessThanOrEqual(2.6 + SIGHT.value.room + 1e-6);
  });

  it("leaves out a low one it could not see over, and lets one beyond the sign be", () => {
    const sights = sightLines(graph, [], [sign]);
    const low = { height: 4, spread: 3 };
    const { trees, skipped, surveyed } = planStreetTrees(
      graph,
      input(surveyOf(tree(117, half + 2, low), tree(140, half + 2, low)), { sights }),
    );
    expect(skipped.sight).toBe(1);
    expect(surveyed).toBe(1);
    expect(trees.map((t) => Math.round(t.x))).toEqual([140]);
  });

  it("does not prune for what is seen over the lanes, where the crowns are kept high anyway", () => {
    const sights = [{ from: { x: 60, z: 0 }, to: { x: 115, z: -1 }, toY: 5.2 }];
    const wide = surveyOf(tree(90, half + 1, { height: 12, spread: 12 }));
    expect(planStreetTrees(graph, input(wide, { sights })).pruned).toBe(0);
  });

  it("knows where the lanes begin from each tree", () => {
    const { trees } = planStreetTrees(graph, input(surveyOf(tree(100, half + 2), tree(100, -(half + 1)))));
    const [a, b] = trees;
    expect(Math.abs(a.kerb!.d - 2)).toBeLessThan(0.3);
    expect(a.kerb!.z).toBeCloseTo(1, 2);
    expect(Math.abs(b.kerb!.d - 1)).toBeLessThan(0.3);
    expect(b.kerb!.z).toBeCloseTo(-1, 2);
  });
});

describe("the rows added where the survey has none", () => {
  const rows = (more: Partial<RoadLine>, width = 22, survey = surveyOf()) =>
    planStreetTrees(new RoadGraph([along(width, more)], frame), input(survey));

  it("stand along both sides of a 国道 at an even spacing, outside the lanes", () => {
    const graph = new RoadGraph([along(22, { kind: "national" })], frame);
    const { trees, added } = planStreetTrees(graph, input(surveyOf()));
    expect(added).toBe(trees.length);
    const half = carriagewayWidth(graph.segments[0]) / 2;
    for (const side of [1, -1]) {
      const row = trees.filter((t) => t.side === side).toSorted((a, b) => a.x - b.x);
      expect(row.length).toBeGreaterThan(40);
      for (const t of row) expect(Math.abs(t.z)).toBeGreaterThan(half + TRUNK_FROM_KERB.value);
      const gaps = row.slice(1).map((t, i) => t.x - row[i].x);
      for (const gap of gaps) expect(gap).toBeCloseTo(ADDED_SPACING.value, 0);
    }
    expect(new Set(trees.map((t) => t.kind.leaf)).size).toBe(1);
  });

  it("keep to the pavement the section takes off a wide 幅員, not to the edge of few lanes", () => {
    // One lane each way as far as anybody says: its carriageway is 7.5 m of the 25.
    const { trees } = rows({ kind: "national" }, 25);
    expect(trees.length).toBeGreaterThan(0);
    for (const t of trees) expect(Math.abs(t.z)).toBeGreaterThan(25 / 2 - 3.5);
  });

  it("are not added on a 都道, which the survey covers, nor on a narrow street, a bridge or a tunnel", () => {
    expect(rows({ kind: "prefectural" }).added).toBe(0);
    expect(rows({ kind: "local" }, 9).added).toBe(0);
    expect(rows({ kind: "national", bridge: true }).added).toBe(0);
    expect(rows({ kind: "national", tunnel: true }).added).toBe(0);
  });

  it("are added on a 県道 outside the wards, where nobody surveyed", () => {
    const graph = new RoadGraph([along(22, { kind: "prefectural", width: 22 })], frame);
    const beyond = { ...surveyOf(), covers: () => false };
    // Some have trees and some not, street by street (ADDED_SHARE): by enough streets, some do.
    const some = Array.from({ length: 12 }, (_, i) => {
      const line = street([[i * 900, 0], [i * 900 + 100, 0]], 22); // prettier-ignore
      return planStreetTrees(new RoadGraph([line], frame), input(beyond)).added;
    });
    expect(some.some((n) => n > 0)).toBe(true);
    expect(planStreetTrees(graph, input(surveyOf())).added).toBe(0);
  });

  it("stop short of a surveyed tree and of the corners of a junction", () => {
    const lines = [
      street(
        [
          [0, 0],
          [200, 0],
          [400, 0],
        ],
        22,
        { kind: "national" },
      ),
      street(
        [
          [200, -200],
          [200, 0],
          [200, 200],
        ],
        22,
      ),
    ];
    const graph = new RoadGraph(lines, frame);
    const { trees } = planStreetTrees(graph, input(surveyOf(tree(60, 10))));
    const own = trees.find((t) => t.isSurveyed)!;
    for (const t of trees.filter((o) => !o.isSurveyed)) {
      expect(Math.hypot(t.x - own.x, t.z - own.z)).toBeGreaterThan(13.9);
      expect(Math.abs(t.x - 200)).toBeGreaterThan(11 + 7.9);
    }
  });
});

describe("the same trees everywhere the game's origin goes", () => {
  it("plans the same trees, seeds and sizes from another origin", () => {
    const lines = [along(22, { kind: "national" }), street([[0, 60], [400, 70]], 25)]; // prettier-ignore
    const survey = surveyOf(tree(50, 75), tree(120, 56), tree(200, 62), tree(300, 80));
    const other = new LocalFrame(LAT0 + 0.004, LON0 - 0.006, 40);
    const a = planStreetTrees(new RoadGraph(lines, frame), input(survey));
    const b = planStreetTrees(new RoadGraph(lines, other), { ...input(survey), frame: other });
    expect(b.trees).toHaveLength(a.trees.length);
    a.trees.forEach((t, i) => {
      const u = b.trees[i];
      expect(u.kind).toEqual(t.kind);
      expect(u.seed).toBe(t.seed);
      expect(u.height).toBe(t.height);
      const p = frame.toGeodetic(new Vector3(t.x, 0, t.z));
      const q = other.toGeodetic(new Vector3(u.x, 0, u.z));
      expect(Math.hypot((p.lon - q.lon) / M_LON, (p.lat - q.lat) / M_LAT)).toBeLessThan(0.3);
    });
  });
});

describe("under a viaduct", () => {
  const site = (foot: number[], crown: number[]) => ({ height: 10, overhead: { foot, crown } });

  it("cuts a tree beside it to pass below the girders, or leaves it out where too little is left", () => {
    expect(heightUnderDecks(site([], []), 0)).toBe(10);
    const under = heightUnderDecks(site([], [10]), 0)!;
    expect(under).toBeLessThan(10 - 2.2);
    expect(under).toBeGreaterThan(5.5);
    expect(heightUnderDecks(site([], [6]), 0)).toBeNull();
  });

  it("has none with its trunk under the deck, however high", () => {
    expect(heightUnderDecks(site([20], [20]), 0)).toBeNull();
  });

  it("pays no heed to a tunnel under it or a deck far above its crown", () => {
    expect(heightUnderDecks(site([-8], [-8]), 0)).toBe(10);
    expect(heightUnderDecks(site([], [20]), 0)).toBe(10);
  });
});

describe("the year", () => {
  const on = (kind: Parameters<typeof leavesOn>[0], [m, d]: readonly [number, number], look = 0) =>
    leavesOn(kind, dayOfYear(m, d), look);
  /** The mean over many trees: each has its own days. */
  const mean = (kind: Parameters<typeof leavesOn>[0], date: readonly [number, number]) => {
    const n = 200;
    const sum = { share: 0, r: 0, g: 0, b: 0 };
    for (let i = 0; i < n; i++) {
      const { share, colour } = on(kind, date, i / n);
      sum.share += share / n;
      sum.r += colour.r / n;
      sum.g += colour.g / n;
      sum.b += colour.b / n;
    }
    return sum;
  };

  it("turns いちょう yellow on the 気象庁's 黄葉日 and has some 80 % down on its 落葉日", () => {
    const yellow = mean("ginkgo", TOKYO_PHENOLOGY.ginkgoYellow);
    expect(yellow.share).toBeGreaterThan(0.75);
    expect(yellow.r).toBeGreaterThan(yellow.g);
    expect(yellow.g).toBeGreaterThan(yellow.b * 4);
    const fallen = mean("ginkgo", TOKYO_PHENOLOGY.ginkgoFallen).share;
    expect(fallen).toBeGreaterThan(0.1);
    expect(fallen).toBeLessThan(0.35);
  });

  it("reddens the maples' kin by かえで's 紅葉日 and has some 80 % down on its 落葉日", () => {
    const red = mean("red", TOKYO_PHENOLOGY.mapleRed);
    expect(red.r).toBeGreaterThan(red.g * 2);
    expect(mean("red", TOKYO_PHENOLOGY.mapleFallen).share).toBeCloseTo(0.2, 0);
  });

  it("has the cherries in full pink flower on the 満開日, hardly any on the 開花日, green in June", () => {
    expect(mean("cherry", TOKYO_PHENOLOGY.cherryOpens).share).toBeLessThan(0.4);
    const full = mean("cherry", TOKYO_PHENOLOGY.cherryFull);
    expect(full.share).toBeGreaterThan(0.75);
    expect(full.r).toBeGreaterThan(0.6);
    expect(full.b).toBeGreaterThan(0.5);
    const june = mean("cherry", [6, 15]);
    expect(june.g).toBeGreaterThan(june.r);
  });

  it("leaves the deciduous bare in late January and the evergreen in leaf all year", () => {
    for (const kind of [
      "ginkgo",
      "zelkova",
      "plane",
      "red",
      "yellow",
      "dogwood",
      "cherry",
      "magnolia",
      "crape",
      "willow",
    ] as const)
      // prettier-ignore
      expect(mean(kind, [1, 25]).share, kind).toBe(0);
    for (const kind of ["evergreen", "camphor", "conifer"] as const)
      for (let m = 1; m <= 12; m++) expect(mean(kind, [m, 15]).share, kind).toBeGreaterThan(0.8);
  });

  it("goes over the new year and from day to day without a jump", () => {
    for (const kind of ["ginkgo", "plane", "evergreen", "cherry"] as const)
      for (let day = 0; day < 365; day++) {
        const a = leavesOn(kind, day, 0.4);
        const b = leavesOn(kind, (day + 1) % 365, 0.4);
        expect(Math.abs(a.share - b.share), `${kind} day ${day}`).toBeLessThan(0.15);
      }
  });

  it("gives each tree its own days, no more than a few apart, and the same again", () => {
    const shares = [0.1, 0.3, 0.5, 0.7, 0.9].map((look) => on("ginkgo", [11, 30], look).share);
    expect(new Set(shares).size).toBeGreaterThan(2);
    expect(OWN_DAYS).toBeLessThanOrEqual(7);
    expect(on("ginkgo", [11, 30], 0.3).share).toBe(shares[1]);
  });
});

describe("the species", () => {
  it("reads the usual street trees for what they are, as the surveyors spell them", () => {
    const of = (name: string) => treeKindOf(name).kind;
    expect(of("イチョウ")).toEqual({ form: "cone", leaf: "ginkgo" });
    expect(of("ケヤキ")).toEqual({ form: "vase", leaf: "zelkova" });
    expect(of("ハナミズキ")).toEqual({ form: "small", leaf: "dogwood" });
    expect(of("サクラ")?.leaf).toBe("cherry");
    expect(of("シダレザクラ")).toEqual({ form: "weeping", leaf: "cherry" });
    // Names that hold another species' name.
    expect(of("常緑ヤマボウシ")?.leaf).toBe("evergreen");
    expect(of("ナツツバキ")?.leaf).toBe("yellow");
    expect(of("ツバキ")?.leaf).toBe("evergreen");
    expect(of("シデコブシ")?.leaf).toBe("magnolia");
    expect(of("モミジバフウウ")?.leaf).toBe("red");
    expect(of("シラカシ")?.leaf).toBe("evergreen");
    expect(of("シュロ")).toBeNull();
    expect(treeKindOf("見たことのない木")).toMatchObject({ known: false });
  });
});

describe("the walkers without a pavement", () => {
  it("walk within the band the trees leave them, whatever room there is beside the 幅員", () => {
    const graph = new RoadGraph([along(16)], frame);
    const { inside, beyond } = walkersWithoutPavement(graph.segments[0]);
    for (const open of [10, 9.2, 8.7, 8]) {
      const net = new SidewalkNetwork(
        graph,
        [],
        () => null,
        (_x, z) => Math.abs(z) < open,
      );
      for (let id = 0; id < 20; id++) {
        const { lateral } = net.attach(new Vector3(200, 0, -9), id)!;
        expect(lateral).toBeGreaterThanOrEqual(inside - 1e-9);
        expect(lateral).toBeLessThanOrEqual(beyond + 1e-9);
      }
    }
  });
});

describe("the walkers' line", () => {
  it("is the one SidewalkNetwork has them walk, where PLATEAU maps the pavement", () => {
    const graph = new RoadGraph([along(16)], frame);
    for (const [from, to] of [
      [5, 8.5],
      [4.2, 6.1],
      [6, 7.2],
    ]) {
      const isPaving = (_x: number, z: number) => Math.abs(z) >= from && Math.abs(z) <= to;
      const seg = graph.segments[0];
      const net = new SidewalkNetwork(graph, [], () => null, () => true, isPaving); // prettier-ignore
      const walk = net.attach(new Vector3(200, 0, -from - 1), 3)!;
      const own = walkersLine(graph, isPaving, seg, walk.side)!;
      expect(Math.abs(walk.lateral - own)).toBeLessThanOrEqual(0.301);
    }
  });
});

// ---------- in the world ----------

/** A stand-in for the glb: every node one triangle with the two sets of UVs. */
const model = async () => {
  const root = new Group();
  const material = new MeshStandardMaterial({ map: new Texture() });
  const levels = TREE_FORMS.flatMap((form) => ([0, 1, 2] as const).map((lod) => treeNode(form, lod)));
  for (const name of [...levels, PIT_NODE]) {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(6), 2));
    g.setAttribute("uv1", new BufferAttribute(new Float32Array(6), 2));
    g.setIndex([0, 1, 2]);
    const mesh = new Mesh(g, material);
    mesh.name = name;
    root.add(mesh);
  }
  return root;
};

describe("the trees in the world", () => {
  beforeAll(async () => RAPIER.init());
  const settings = GRAPHICS.settings;
  afterEach(() => {
    GRAPHICS.settings = settings;
  });
  const set = (streetTrees: "full" | "simple" | "off") => {
    GRAPHICS.settings = { ...settings, streetTrees };
  };

  const world = async (
    deps: Partial<StreetTreeDeps> = {},
    survey = surveyOf(tree(100, 12), tree(108, 12)),
  ) => {
    const scene = new Scene();
    const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const trees = new StreetTrees(scene, physics, {
      groundAt: () => 2,
      isOpen: () => true,
      isCut: () => false,
      isPaving: () => false,
      pavingCount: () => 0,
      isByBusStop: () => false,
      day: () => dayOfYear(7, 1),
      model,
      ...deps,
    });
    await trees.ready();
    const graph = new RoadGraph([along(22)], frame);
    await trees.rebuildAsync(graph, input(survey), new FrameWork());
    const camera = new PerspectiveCamera();
    camera.position.set(100, 4, 0);
    const step = (now: number) => trees.update(camera, now, 3, 0);
    const drawn = () =>
      scene.children.filter(
        (o): o is InstancedMesh => o instanceof InstancedMesh && o.visible && o.count > 0,
      );
    return { scene, physics, trees, graph, camera, step, drawn };
  };

  it("makes the trunk alone solid, a cylinder the accident judge takes for a post", async () => {
    set("full");
    const { physics, trees } = await world();
    const found: RAPIER.Collider[] = [];
    physics.colliders.forEach((c) => found.push(c));
    expect(found).toHaveLength(2);
    for (const c of found) {
      expect(c.shape).toBeInstanceOf(RAPIER.Cylinder);
      // Never past the bark that is drawn.
      const { radius } = c.shape as RAPIER.Cylinder;
      const { across } = treeScale({ form: "cone", leaf: "ginkgo" }, 10, 3);
      expect(radius).toBeLessThanOrEqual(TREE_SPEC.cone.trunk * across + 1e-6);
      expect(radius).toBeGreaterThan(0.1);
      expect(c.collisionGroups()).toBe(PROP_GROUPS);
      // Its foot on the asphalt the street's outer part is drawn as, its head over the cars' roofs.
      const half = (c.shape as RAPIER.Cylinder).halfHeight;
      const foot = 2 + (Math.abs(c.translation().z) < 11 ? STREET_LIFT_M : 0);
      expect(c.translation().y - half).toBeCloseTo(foot, 3);
      expect(half).toBe(1.5);
    }
    expect(trees.count).toBe(2);
  });

  it("draws near, middle and far by the distance, one call a form and level", async () => {
    set("full");
    const { near, middle, far } = TREE_LOD.full;
    const survey = surveyOf(tree(100, 12), tree(100 + near + 5, 12), tree(100 + middle + 5, 12));
    const { trees, step, drawn } = await world({}, survey);
    step(10_000);
    expect(trees.stats()).toMatchObject({ instances: [1, 1, 1], pits: 2 });
    expect(drawn()).toHaveLength(4);
    expect(far).toBeGreaterThan(middle);
  });

  it("keeps a large ginkgo's rotated and scaled roots inside the soil throughout the near range", async () => {
    set("full");
    const survey = surveyOf(tree(100, 12, { height: 22, spread: 10.5, girth: 1.9 }));
    const { physics, camera, step, drawn } = await world({}, survey);
    try {
      step(10_000);
      const treeMesh = drawn().find((m) => m.castShadow)!;
      const pit = drawn().find((m) => !m.castShadow)!;
      const treeMatrix = new Matrix4();
      const pitMatrix = new Matrix4();
      treeMesh.getMatrixAt(0, treeMatrix);
      pit.getMatrixAt(0, pitMatrix);
      const intoSoil = pitMatrix.clone().invert().multiply(treeMatrix);
      const pos = treeMesh.geometry.getAttribute("position");
      for (let i = pos.count - 25; i < pos.count; i++) {
        const tip = new Vector3().fromBufferAttribute(pos, i).applyMatrix4(intoSoil);
        expect(Math.hypot(tip.x, tip.z)).toBeLessThan(TREE_PIT.side / 2 - TREE_PIT.kerb);
      }
      camera.position.x += TREE_LOD.full.near + 2;
      step(20_000);
      const middle = new Matrix4();
      expect(pit.count).toBe(1);
      pit.getMatrixAt(0, middle);
      expect(middle.elements).toEqual(pitMatrix.elements);
    } finally {
      physics.free();
    }
  });

  it("keeps the trunk but omits an enlarged kerb that would extend into the traffic lane", async () => {
    set("full");
    const half = carriagewayWidth(new RoadGraph([along(22)], frame).segments[0]) / 2;
    const survey = surveyOf(tree(100, half + 0.85, { height: 22, spread: 10.5, girth: 1.9 }));
    const { physics, trees, step } = await world({}, survey);
    try {
      step(10_000);
      expect(trees.sites()[0].kerb!.d).toBeLessThan(1);
      expect(trees.stats()).toMatchObject({ instances: [1, 0, 0], pits: 0 });
    } finally {
      physics.free();
    }
  });

  it("gives only the near meshes a root flare, on the same bark tile and within the tree budget", async ({
    onTestFinished,
  }) => {
    set("full");
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
    const loader = new GLTFLoader().setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
    const root = (await loader.parseAsync(readFileSync(join(ROOT, "public/models/street_trees.glb")))).scene;
    const { physics, scene } = await world({ model: async () => root });
    try {
      const instances = scene.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh);
      for (const form of TREE_FORMS) {
        const source = (root.getObjectByName(treeNode(form, 0)) as Mesh).geometry;
        const start = source.getAttribute("position").count;
        const near = instances.find(
          (o) => o.geometry.getAttribute("position").count === start + 25,
        )!.geometry;
        expect(near.index!.count / 3).toBeLessThan(520);
        expect(near.index!.count - source.index!.count).toBe(60);
        const uv = near.getAttribute("uv");
        const marks = near.getAttribute("uv1");
        const pos = near.getAttribute("position");
        for (let i = start; i < pos.count; i++) {
          expect(marks.getX(i)).toBe(0);
          expect(Math.floor(uv.getX(i) * 4)).toBe(2);
          expect(Math.floor(uv.getY(i) * 4)).toBe(2);
          expect(Math.hypot(pos.getX(i), pos.getZ(i))).toBeLessThan(TREE_PIT.side / 2 - TREE_PIT.kerb);
        }
        for (const lod of [1, 2] as const) {
          const other = (root.getObjectByName(treeNode(form, lod)) as Mesh).geometry;
          expect(instances.some((o) => o.geometry.index === other.index)).toBe(true);
        }
      }
    } finally {
      physics.free();
    }
  });

  it("casts shadows as far as the sun's map reaches, and none on 近", async () => {
    set("full");
    const { step, drawn, trees } = await world({}, surveyOf(tree(100, 12), tree(180, 12), tree(380, 12)));
    step(10_000);
    expect(trees.stats().instances).toEqual([1, 1, 1]);
    // Near and middle; not the far one nor the pits.
    expect(drawn().filter((m) => m.castShadow)).toHaveLength(2);
    expect(TREE_LOD.full.middle).toBeGreaterThan(140);
    set("simple");
    step(11_000);
    expect(drawn().filter((m) => m.castShadow)).toHaveLength(0);
  });

  it("never makes a mesh while driving: a full level hands its trees on to the coarser one", async () => {
    set("full");
    const many = Array.from({ length: 130 }, (_, i) =>
      tree(70 + (i % 65) * 0.95, 12 + Math.floor(i / 65) * 2),
    );
    const { scene, step, trees } = await world({}, surveyOf(...many));
    const before = [...scene.children];
    step(10_000);
    expect(trees.stats().instances[0]).toBe(96);
    expect(trees.stats().instances[1]).toBeGreaterThan(0);
    expect(scene.children).toEqual(before);
  });

  it("packs each tree's prune and sway where the shader unpacks them", async () => {
    set("full");
    const { trees, step, drawn } = await world({}, surveyOf(tree(100, 8)));
    step(10_000);
    const [site] = trees.sites();
    const mesh = drawn().find((m) => m.castShadow)!;
    const packed = mesh.geometry.getAttribute("treeWood").getW(0);
    // Ten metres tall: pruned up over the lanes, which the thousand says.
    expect((Math.floor(packed) - 1000) / 10).toBeCloseTo(site.lift, 1);
    expect(Math.floor(packTree({ ...site, stands: 5 })) / 10).toBeCloseTo(site.lift, 1);
    expect(packed % 1).toBeCloseTo(site.seed * 0.99, 4);
    const kerb = mesh.geometry.getAttribute("treeKerb");
    // Where the lanes begin, as the shader measures it: at `d` from the trunk towards them.
    const { x, z, d } = site.kerb!;
    const edge = { x: site.x + x * d, z: site.z + z * d };
    expect(edge.x * kerb.getX(0) + edge.z * kerb.getY(0) - kerb.getZ(0)).toBeCloseTo(0, 3);
    expect(kerb.getW(0)).toBeCloseTo(site.ground!, 5);
  });

  it("keeps a wood's trees through a new network, with no planting pit, out of what blocks them", async () => {
    set("full");
    const blocked = (x: number) => Math.abs(x - 140) < 1;
    const { trees, step, graph } = await world({ isWoodBlocked: (x) => blocked(x) });
    const [street] = trees.sites();
    const site = (x: number, z: number) => ({
      ...street,
      x,
      z,
      isWood: true,
      isSurveyed: false,
      seg: null,
      kerb: null,
      lift: 0,
      isOnStreet: false,
      overhead: { foot: [], crown: [] },
    });
    await trees.setWoodsAsync([site(120, -40), site(130, -40), site(140, -40)], new FrameWork());
    step(10_000);
    // Two street trees and the two woods' trees not blocked, but pits for the street trees alone.
    expect(trees.count).toBe(4);
    expect(trees.stats().pits).toBe(2);
    // A new network (the car went on) plants its street trees anew and leaves the woods' as they are.
    await trees.rebuildAsync(graph, input(surveyOf(tree(100, 12))), new FrameWork());
    step(20_000);
    expect(trees.count).toBe(3);
    expect(trees.sites().filter((t) => t.isWood)).toHaveLength(3);
  });

  it("stands the street trees again before the woods' many trees round the camera", async () => {
    set("full");
    let hasLoaded = false;
    const { trees, step } = await world({ isByBusStop: (x) => hasLoaded && Math.abs(x - 100) < 4 });
    const [street] = trees.sites();
    const woods = Array.from({ length: 4000 }, (_, i) => ({
      ...street,
      x: 60 + (i % 80),
      z: -30 - Math.floor(i / 80),
      isWood: true,
      seg: null,
      kerb: null,
      lift: 0,
      isOnStreet: false,
      overhead: { foot: [], crown: [] },
    }));
    await trees.setWoodsAsync(woods, new FrameWork());
    step(10_000);
    hasLoaded = true;
    // One frame's slice: the bus stop's tree is hidden in it though 4,000 woods' trees wait their turn.
    step(20_000);
    expect(trees.sites().filter((t) => !t.isWood && t.isHidden)).toHaveLength(1);
  });

  it("hides a tree at a bus stop once the bus network has loaded", async () => {
    set("full");
    let hasLoaded = false;
    const { trees, step } = await world({ isByBusStop: (x) => hasLoaded && Math.abs(x - 100) < 4 });
    step(10_000);
    expect(trees.count).toBe(2);
    hasLoaded = true;
    step(20_000);
    expect(trees.count).toBe(1);
  });

  it("tells the kerbside where its trunks are, as they are planted, hidden and turned off", async () => {
    set("full");
    let isOpen = true;
    const told: Array<{ spots: number[]; trunks: number }> = [];
    const { trees, step } = await world({
      isOpen: () => isOpen,
      // By then the trunks are there to ask for.
      onChange: (spots) =>
        told.push({
          spots: spots.map((s) => Math.round(s.x)),
          trunks: trees.trunksNear(104, -12, 10).length,
        }),
    });
    step(10_000);
    expect(told.map((t) => t.trunks)).toEqual([2]);
    expect(new Set(told[0].spots)).toEqual(new Set([100, 108]));
    step(10_100);
    expect(told).toHaveLength(1);
    isOpen = false;
    step(20_000);
    expect(told.map((t) => t.trunks)).toEqual([2, 0]);
    isOpen = true;
    step(30_000);
    set("off");
    step(31_000);
    expect(told.map((t) => t.trunks)).toEqual([2, 0, 2, 0]);
  });

  it("drops a plan whose network has gone, and keeps the trees that stand", async () => {
    set("full");
    const { trees, graph } = await world();
    await trees.rebuildAsync(graph, input(surveyOf(tree(50, 12))), new FrameWork(), () => false);
    expect(trees.count).toBe(2);
  });

  it("takes everything down when turned off, the trunks too, and stands them up again", async () => {
    set("full");
    const { physics, step, drawn } = await world();
    step(10_000);
    set("off");
    step(11_000);
    expect(drawn()).toHaveLength(0);
    expect(physics.colliders.len()).toBe(0);
    set("simple");
    step(12_000);
    expect(drawn().length).toBeGreaterThan(0);
    expect(physics.colliders.len()).toBe(2);
  });

  it("keeps one of every level underground while the pipelines are built, and none after", async () => {
    set("off");
    const { trees, step, drawn } = await world();
    trees.setPrewarm(true);
    expect(drawn()).toHaveLength(TREE_FORMS.length * 3 + 1);
    trees.setPrewarm(false);
    step(10_000);
    expect(drawn()).toHaveLength(0);
  });

  it("hides a tree on an expressway deck's footprint once the deck is in, before the plan knows it", async () => {
    // A ramp's mouth at grade: its surface level with the ground, which the open-ground ray takes for ground.
    set("full");
    let isDeckIn = false;
    const isUnderDeck = (x: number, _z: number, g: number) => isDeckIn && Math.abs(x - 100) < 4 && g >= 0;
    const { trees, physics, step } = await world({ isUnderDeck });
    step(10_000);
    expect(trees.count).toBe(2);
    isDeckIn = true;
    step(20_000);
    expect(trees.count).toBe(1);
    expect(physics.colliders.len()).toBe(1);
  });

  it("hides a tree whose place turns out to be inside a building", async () => {
    set("full");
    let isOpen = true;
    const { trees, physics, step } = await world({ isOpen: () => isOpen });
    step(10_000);
    expect(trees.count).toBe(2);
    isOpen = false;
    step(20_000);
    expect(trees.count).toBe(0);
    expect(physics.colliders.len()).toBe(0);
  });

  it("sets a trunk off the line the people walk, once the pavement is there", async () => {
    set("full");
    const edge = 8;
    let count = 0;
    const isPaving = (_x: number, z: number) => count > 0 && Math.abs(z) >= edge && Math.abs(z) <= edge + 4;
    const { trees, graph, step, drawn } = await world(
      { isPaving, pavingCount: () => count },
      surveyOf(tree(100, edge + 1.2)),
    );
    const [site] = trees.sites();
    count = 1;
    step(20_000);
    const line = walkersLine(graph, isPaving, graph.segments[0], site.side)!;
    expect(Math.abs(Math.abs(site.z) - line)).toBeGreaterThanOrEqual(
      WALKERS_CLEAR.value + site.radius - 0.01,
    );
    expect(isPaving(site.x, site.z)).toBe(true);
    expect(trees.count).toBe(1);
    // The kerb its crown is pruned by stays where it was: the lanes did not move.
    expect(Math.hypot(site.x - site.planned.x, site.z - site.planned.y)).toBeGreaterThan(0.1);
    const kerb = drawn()
      .find((m) => m.castShadow)!
      .geometry.getAttribute("treeKerb");
    const lanes = carriagewayWidth(graph.segments[0]) / 2;
    const middle = 200 * kerb.getX(0) - kerb.getZ(0);
    expect(Math.abs(Math.abs(middle) - lanes)).toBeLessThan(0.3);
  });

  it("stands a new network's trees by the camera as they belong before it shows them", async () => {
    set("full");
    const { trees, graph, step, physics } = await world({ isOpen: (x) => x < 104 });
    step(10_000);
    expect(trees.count).toBe(1);
    await trees.rebuildAsync(graph, input(surveyOf(tree(100, 12), tree(108, 12))), new FrameWork());
    expect(trees.count).toBe(1);
    expect(physics.colliders.len()).toBe(1);
  });

  it("moves trees and trunks with the origin", async () => {
    set("full");
    const { trees, physics, step } = await world({}, surveyOf(tree(100, 8), tree(108, -8)));
    step(10_000);
    const before = trees.sites().map(({ x, z, ground }) => new Vector3(x, ground!, z));
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.01);
    const kerbs = trees.sites().map(({ kerb }) => new Vector3(kerb!.x, 0, kerb!.z));
    const move = new Matrix4().compose(new Vector3(-500, 1.5, 300), turn, new Vector3(1, 1, 1));
    trees.reanchor(move, turn);
    const feet: Vector3[] = [];
    physics.colliders.forEach((c) =>
      feet.push(new Vector3(c.translation().x, c.translation().y - 1.5, c.translation().z)),
    );
    trees.sites().forEach((site, i) => {
      const to = before[i].clone().applyMatrix4(move);
      expect(new Vector3(site.x, site.ground!, site.z).distanceTo(to)).toBeLessThan(1e-3);
      expect(Math.min(...feet.map((f) => f.distanceTo(to)))).toBeLessThan(2e-2);
      const way = new Vector3(site.kerb!.x, 0, site.kerb!.z);
      expect(way.distanceTo(kerbs[i].applyQuaternion(turn))).toBeLessThan(1e-6);
      // Where it was planned goes along: the next settle puts it back there.
      const planned = new Vector3(site.planned.x, site.ground!, site.planned.y);
      expect(planned.distanceTo(to)).toBeLessThan(1e-3);
    });
  });

  it("leaves room for the bicycles where they may use the pavement", async () => {
    set("full");
    const edge = 11.5;
    const isPaving = (_x: number, z: number) => Math.abs(z) >= edge && Math.abs(z) <= edge + 5;
    const { trees, graph, step } = await world({ isPaving }, surveyOf(tree(100, edge + 0.8)));
    graph.segments[0].rules.push({ code: 81, time: ALWAYS });
    step(20_000);
    const [site] = trees.sites();
    const line = walkersLine(graph, isPaving, graph.segments[0], site.side)!;
    const rider = riderLine(graph.segments[0], line);
    // The riders' line and the walkers' are both clear of the bark, by half a bicycle and half a person.
    expect(rider).toBeLessThan(line);
    expect(Math.abs(Math.abs(site.z) - rider) - site.radius).toBeGreaterThan(0.3);
    expect(Math.abs(Math.abs(site.z) - line) - site.radius).toBeGreaterThan(0.55);
  });

  it("plants nothing without a model", async () => {
    set("full");
    const failing = async () => {
      throw new Error("404");
    };
    const { trees, physics, step, drawn } = await world({ model: failing });
    step(10_000);
    expect(drawn()).toHaveLength(0);
    expect(physics.colliders.len()).toBe(0);
    expect(trees.stats().drawCalls).toBe(0);
  });
});

describe("the model", () => {
  const glb = readFileSync(join(ROOT, "public/models/street_trees.glb"));
  const gltf = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8")) as {
    nodes: Array<{ name: string; mesh?: number; extras?: Record<string, unknown> }>;
    meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number }> }>;
    accessors: Array<{ count: number; min?: number[]; max?: number[] }>;
    materials: unknown[];
  };
  const spec = readFileSync(join(ROOT, TREE_SPEC_PATH));
  const meshOf = (name: string) => gltf.meshes[gltf.nodes.find((n) => n.name === name)!.mesh!].primitives;

  it("was built from the sizes the game scales by", () => {
    expect(JSON.parse(spec.toString())).toEqual({ forms: TREE_SPEC, pit: TREE_PIT, marks: TREE_MARKS });
    const root = gltf.nodes.find((n) => n.name === "StreetTrees");
    expect(root?.extras?.specSha256).toBe(createHash("sha256").update(spec).digest("hex"));
  });

  it("has every form at three levels, each one draw call with the marks of its leaves", () => {
    expect(gltf.materials).toHaveLength(1);
    for (const form of TREE_FORMS)
      for (const lod of [0, 1, 2] as const) {
        const primitives = meshOf(treeNode(form, lod));
        expect(primitives).toHaveLength(1);
        expect(Object.keys(primitives[0].attributes)).toEqual(
          expect.arrayContaining(["POSITION", "NORMAL", "TEXCOORD_0", "TEXCOORD_1"]),
        );
        const triangles = gltf.accessors[primitives[0].indices].count / 3;
        expect(triangles).toBeLessThan([520, 160, 20][lod]);
      }
  });

  it("stands as tall and as wide as it says, so that a scaled tree has the survey's size", () => {
    for (const form of TREE_FORMS) {
      const { min, max } = gltf.accessors[meshOf(treeNode(form, 0))[0].attributes.POSITION];
      const { height, spread } = TREE_SPEC[form];
      expect(max![1] / height, `${form} height`).toBeGreaterThan(0.9);
      expect(max![1] / height, `${form} height`).toBeLessThan(1.15);
      expect((max![0] - min![0]) / spread, `${form} spread`).toBeGreaterThan(0.85);
      expect((max![0] - min![0]) / spread, `${form} spread`).toBeLessThan(1.35);
    }
  });

  it("is stretched within limits", () => {
    const thin = treeScale({ form: "cone", leaf: "ginkgo" }, 20, 1);
    expect(thin.across / thin.up).toBeCloseTo(0.6, 5);
    const usual = treeScale({ form: "cone", leaf: "ginkgo" }, 10, 3.6);
    expect(usual).toEqual({ across: 1, up: 1 });
  });
});

describe("the assumptions", () => {
  it("say of themselves that they are, and why", () => {
    expect(Object.keys(STREET_TREE_ASSUMPTIONS).length).toBeGreaterThan(15);
    for (const [name, a] of Object.entries(STREET_TREE_ASSUMPTIONS)) {
      expect(a.verified, name).toBe(false);
      expect(a.reason.length, name).toBeGreaterThan(15);
    }
  });
});
