import RAPIER from "@dimforge/rapier3d-compat";
import { BoxGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it } from "vitest";
import { GIRDER_DEPTH } from "../src/expressway/assumptions";
import { LocalFrame } from "../src/geo/frame";
import { CrosswalkMouths, MOUTH_REACH_M, MOUTH_SIDE_M, mouthOf } from "../src/world/crosswalkMouths";
import { DeckOverhead } from "../src/world/deckOverhead";
import { KerbLine } from "../src/world/kerbLine";
import { clearSpot, spotAround } from "../src/world/trafficControl";
import { CROSSWALK_DEPTH } from "../src/world/streetAssumptions";
import type { RoadGraph, Segment } from "../src/world/roads";
import {
  clashesOf,
  collidersKey,
  HIDE_PANEL_SHARE,
  hidesInBuilding,
  partOf,
  postPart,
  signClashReport,
  tagClashRole,
} from "../src/world/signClash/gather";
import { buildingProbe, carriagewayDepth, deckSlabs } from "../src/world/signClash/probes";
import {
  checkSignClashes,
  countByRule,
  partClass,
  samplePoints,
  SIGN_CLASH_RULES,
  type ClashPart,
} from "../src/world/signClash/rules";

beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 0);

/** An axis-aligned box part from its min and max corners. */
const box = (
  role: string,
  min: [number, number, number],
  max: [number, number, number],
  family: ClashPart["family"] = "plate",
  sign = "0",
): ClashPart => ({
  sign,
  family,
  role,
  cls: partClass(role),
  centre: { x: (min[0] + max[0]) / 2, y: (min[1] + max[1]) / 2, z: (min[2] + max[2]) / 2 },
  half: [
    { x: (max[0] - min[0]) / 2, y: 0, z: 0 },
    { x: 0, y: (max[1] - min[1]) / 2, z: 0 },
    { x: 0, y: 0, z: (max[2] - min[2]) / 2 },
  ],
});

/** A deck over x ∈ [−5, 5] (all z): road surface at 8 m, girder 2 m deep. */
const slabsAt = (x: number) => (Math.abs(x) <= 5 ? [{ top: 8, bottom: 6 }] : []);
/** slabsAt's deck over a lower one (surface at 3 m, girder 2 m). */
const twoDecksAt = (x: number) => [...slabsAt(x), { top: 3, bottom: 1 }];
/** A building filling x ∈ [10, 20], z ∈ [−10, 10], up to 30 m. */
const isInBuilding = (x: number, y: number, z: number) =>
  x > 10 && x < 20 && Math.abs(z) < 10 && y > 0 && y < 30;

describe("the rule table", () => {
  it("has the eight rules, one per obstacle and part class", () => {
    expect(SIGN_CLASH_RULES.map((r) => r.id)).toEqual(["X1", "X2", "X3", "X4", "X5", "X6", "X7", "X8"]);
    const pairs = new Set(SIGN_CLASH_RULES.map((r) => `${r.obstacle}/${r.cls}`));
    expect(pairs.size).toBe(8);
  });

  it("calls posts, poles and gantry legs supports and the rest panels", () => {
    for (const role of ["post", "pole", "boardPost", "gantryLeg"]) expect(partClass(role)).toBe("support");
    for (const role of ["plate", "back", "board", "arm", "band", "truss"])
      expect(partClass(role)).toBe("panel");
  });
});

describe("samplePoints", () => {
  it("keeps a thin plate's points on its mid-plane, inside the box", () => {
    const points = samplePoints(box("plate", [0, 2, 0], [0.8, 2.8, 0.01]));
    expect(points.length).toBeGreaterThan(9);
    for (const p of points) {
      expect(p.z).toBeCloseTo(0.005, 6);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(0.8);
    }
  });

  it("caps a long part's points", () => {
    expect(samplePoints(box("truss", [0, 0, 0], [40, 2, 2])).length).toBeLessThanOrEqual(600);
  });
});

describe("X1・X2: the decks", () => {
  it("finds a post standing up into a deck, by how far it reaches into the slab", () => {
    const [v] = checkSignClashes({ parts: [box("post", [0, 0, 0], [0.06, 7, 0.06])], world: { slabsAt } });
    expect(v.rule).toBe("X1");
    expect(v.value).toBeGreaterThan(0.8);
    expect(v.value).toBeLessThanOrEqual(1);
  });

  it("finds a plate in the slab, and counts a post through the whole slab at its depth", () => {
    const found = checkSignClashes({
      parts: [
        box("post", [0, 0, 0], [0.06, 12, 0.06], "plate", "a"),
        box("plate", [0, 6.5, 0], [0.6, 7.1, 0.01], "plate", "a"),
      ],
      world: { slabsAt },
    });
    expect(found.map((v) => v.rule)).toEqual(["X1", "X2"]);
    expect(found[0].value).toBeGreaterThan(1.7);
  });

  it("judges a deck's plate whose deck is known against the other decks alone", () => {
    // A plate on a lower deck (surface at 3 m) whose top reaches the slab of slabsAt (6–8 m).
    const plate = { ...box("post", [0, 3, 0], [0.06, 7, 0.06], "deck", "under-ramp"), standsOn: 3 };
    const [v] = checkSignClashes({ parts: [plate], world: { slabsAt: twoDecksAt } });
    expect(v.rule).toBe("X1");
    const low = { ...box("post", [0, 3, 0], [0.06, 5, 0.06], "deck", "clear"), standsOn: 3 };
    expect(checkSignClashes({ parts: [low], world: { slabsAt: twoDecksAt } })).toEqual([]);
  });

  it("leaves a post under the deck, one beside it and the deck's own signs alone", () => {
    const found = checkSignClashes({
      parts: [
        box("post", [0, 0, 0], [0.06, 5.5, 0.06]),
        box("post", [6, 0, 0], [6.06, 12, 0.06], "plate", "beside"),
        box("post", [0, 8, 0], [0.06, 10, 0.06], "deck", "on-deck"),
        box("gantryLeg", [0, 5, 0], [0.3, 9, 0.3], "deck", "hung"),
      ],
      world: { slabsAt },
    });
    expect(found).toEqual([]);
  });
});

describe("X3・X4: the buildings", () => {
  it("finds a post standing inside a building and a board reaching into one", () => {
    const found = checkSignClashes({
      parts: [
        box("pole", [12, 0, 0], [12.3, 6, 0.3], "guide", "1"),
        box("board", [9, 5, 0], [11, 7, 0.02], "guide", "2"),
      ],
      world: { isInBuilding },
    });
    expect(found.map((v) => [v.rule, v.sign])).toEqual([
      ["X3", "1"],
      ["X4", "2"],
    ]);
    expect(found[0].value).toBe(1);
    expect(found[1].value).toBeGreaterThan(0.3);
    expect(found[1].value).toBeLessThan(0.7);
  });

  it("keeps one violation per sign and rule, its worst part", () => {
    const found = checkSignClashes({
      parts: [box("plate", [9.5, 2, 0], [10.5, 3, 0.01]), box("back", [9.5, 2, 0], [12, 3, 0.01])],
      world: { isInBuilding },
    });
    expect(found).toHaveLength(1);
    expect(found[0].role).toBe("back");
  });

  it("finds nothing without a probe", () => {
    const parts = [box("pole", [12, 0, 0], [12.3, 6, 0.3])];
    expect(checkSignClashes({ parts, world: {} })).toEqual([]);
    expect(countByRule([])).toEqual({ X1: 0, X2: 0, X3: 0, X4: 0, X5: 0, X6: 0, X7: 0, X8: 0 });
  });
});

/** A crosswalk at the origin across a 10 m street running along x. */
const mouths = new CrosswalkMouths([mouthOf(0, 0, 1, 0, 10)]);
const HALF_ALONG = CROSSWALK_DEPTH.value / 2 + MOUTH_SIDE_M.value;
const HALF_ACROSS = 5 + MOUTH_REACH_M.value;

describe("CrosswalkMouths", () => {
  it("covers the crosswalk and the pavement behind each kerb, by depth along the street", () => {
    expect(mouths.into(0, 0).depth).toBeCloseTo(HALF_ALONG);
    expect(mouths.into(1, 6).depth).toBeCloseTo(HALF_ALONG - 1);
    expect(mouths.into(0, -(HALF_ACROSS - 0.1)).depth).toBeGreaterThan(0);
    expect(mouths.isClear(0, HALF_ACROSS + 0.1)).toBe(true);
    expect(mouths.isClear(HALF_ALONG + 0.1, 6)).toBe(true);
    expect(mouths.isClear(HALF_ALONG + 0.1, 6, 0.13)).toBe(false);
    expect(CrosswalkMouths.none.isClear(0, 0)).toBe(true);
  });

  it("steps a spot along the street just out, to the nearer side or the preferred one", () => {
    const nearer = mouths.stepOut(0.8, 6, 0.1, { x: -1, z: 0 });
    expect(nearer?.x).toBeCloseTo(HALF_ALONG + 0.1 + 0.05);
    expect(nearer?.z).toBe(6);
    const middle = mouths.stepOut(0, 6, 0.1, { x: -1, z: 0 });
    expect(middle?.x).toBeCloseTo(-(HALF_ALONG + 0.1 + 0.05));
    expect(mouths.stepOut(9, 6, 0.1, { x: 1, z: 0 })).toEqual({ x: 9, z: 6 });
  });
});

const mouthDepth = (x: number, z: number) => mouths.into(x, z).depth;

describe("X5: the crosswalks' mouths", () => {
  it("finds a signal pole and a sign post standing where walkers step off", () => {
    const parts = [
      box("pole", [0.87, 0, 6], [1.13, 6, 6.26], "signal", "3"),
      box("post", [-0.03, 0, -5.73], [0.03, 3, -5.67], "plate", "8"),
    ];
    const found = checkSignClashes({ parts, world: { mouthDepth } });
    expect(found.map((f) => [f.rule, f.family, f.sign])).toEqual([
      ["X5", "plate", "8"],
      ["X5", "signal", "3"],
    ]);
    expect(found[1].value).toBeCloseTo(HALF_ALONG - 0.89, 1);
  });

  it("leaves poles past the mouth, plates (a panel) and the decks' signs alone", () => {
    const parts = [
      box("pole", [HALF_ALONG + 0.05, 0, 6], [HALF_ALONG + 0.31, 6, 6.26], "signal"),
      box("pole", [0, 0, HALF_ACROSS + 0.1], [0.26, 6, HALF_ACROSS + 0.36], "signal"),
      box("plate", [-0.3, 2, 6], [0.3, 2.6, 6.02]),
      box("post", [0, 8, 0], [0.06, 10, 0.06], "deck"),
    ];
    expect(checkSignClashes({ parts, world: { mouthDepth } })).toEqual([]);
  });
});

/** A street along x, `width` m of 幅員 with its middle at `z`. */
const streetAlong = (z: number, width: number, extra: object = {}) =>
  ({ id: z, elev: null, line: { width, tunnel: false, ...extra } }) as unknown as Segment;
/** Those streets as X6 asks a graph. */
const streetsOf = (...segs: Segment[]) => {
  const distTo = (s: Segment, p: Vector3) => Math.abs(p.z - s.id);
  return {
    carriagewaysAt: (p: Vector3) =>
      segs.filter((s) => distTo(s, p) < s.line.width / 2).map((seg) => ({ seg, dist: distTo(seg, p) })),
    nearestOn: (s: Segment, p: Vector3) => ({ s: 0, lateral: 0, dist: distTo(s, p) }),
  } as unknown as RoadGraph;
};

describe("X6: the carriageways", () => {
  const roadDepth = carriagewayDepth(streetsOf(streetAlong(0, 10)), KerbLine.none);

  it("finds every kind of post on the lanes by how far it is in from the edge", () => {
    const parts = [
      postPart("signal", "1", "pole", { x: 0, y: 0, z: 2 }, 0.1, 6),
      postPart("utility", "2", "pole", { x: 5, y: 0, z: 4 }, 0.15, 12),
      postPart("tree", "3", "trunk", { x: 9, y: 0, z: -4.5 }, 0.15, 8),
      box("item", [12, 0, 4], [13, 1.8, 6], "kerbside", "vending-4"),
    ];
    const found = checkSignClashes({ parts, world: { roadDepth } });
    expect(found.map((f) => [f.rule, f.family, f.sign])).toEqual(
      expect.arrayContaining([
        ["X6", "signal", "1"],
        ["X6", "utility", "2"],
        ["X6", "tree", "3"],
        ["X6", "kerbside", "vending-4"],
      ]),
    );
    expect(found).toHaveLength(4);
    expect(found.find((f) => f.family === "signal")?.value).toBeCloseTo(3);
  });

  it("leaves posts on the pavement or at the very edge, plates over the lanes and the decks' signs alone", () => {
    const parts = [
      postPart("utility", "1", "pole", { x: 0, y: 0, z: 5.3 }, 0.15, 12),
      postPart("utility", "2", "pole", { x: 5, y: 0, z: 5.08 }, 0.15, 12),
      box("plate", [-0.3, 5, 0], [0.3, 5.6, 0.02]),
      box("post", [0, 8, 0], [0.06, 10, 0.06], "deck"),
    ];
    expect(checkSignClashes({ parts, world: { roadDepth } })).toEqual([]);
  });

  it("does not take the street in a tunnel under a post for a carriageway", () => {
    const depth = carriagewayDepth(streetsOf(streetAlong(0, 10, { tunnel: true })), KerbLine.none);
    expect(depth(0, 0)).toBe(0);
  });

  it("counts only the lanes where paving is drawn over the 幅員", () => {
    const street = streetAlong(0, 16);
    const onPaving = new KerbLine((_x, z) => Math.abs(z) > 6.5);
    const plain = carriagewayDepth(streetsOf(street), KerbLine.none);
    const paved = carriagewayDepth(streetsOf(street), onPaving);
    expect(plain(0, 7)).toBeCloseTo(1);
    expect(paved(0, 7)).toBeLessThan(plain(0, 7));
  });
});

describe("X6 on PLATEAU's carriageway drawn", () => {
  const street = streetsOf(streetAlong(0, 10));

  it("counts a post on the asphalt drawn past the 幅員, by how far it is from the edge", () => {
    const wide = new KerbLine(
      (_x, z) => Math.abs(z) > 9,
      (_x, z) => Math.abs(z) <= 9,
    );
    const depth = carriagewayDepth(street, wide);
    expect(depth(0, 6)).toBeCloseTo(3, 0);
    expect(depth(0, 9.5)).toBe(0);
  });

  it("leaves a 電柱 in the 路側帯 drawn as asphalt alone (a street with no 歩道)", () => {
    const toTheWalls = new KerbLine(
      () => false,
      (_x, z) => Math.abs(z) <= 6.5,
    );
    const depth = carriagewayDepth(street, toTheWalls);
    expect(depth(0, 5.6)).toBe(0);
    expect(depth(0, 4)).toBeGreaterThan(0);
  });

  it("does not count a post on an island in the asphalt, though the 幅員 covers it", () => {
    // A 中央分離帯 2 m wide along the middle of the street.
    const divided = new KerbLine(
      () => false,
      (_x, z) => Math.abs(z) > 1 && Math.abs(z) <= 5,
    );
    const depth = carriagewayDepth(street, divided);
    expect(depth(0, 0)).toBe(0);
    expect(depth(0, 3)).toBeCloseTo(2, 0);
    // With none drawn there, the 幅員 says it is in the carriageway.
    expect(carriagewayDepth(street, KerbLine.none)(0, 0)).toBeCloseTo(5);
  });
});

describe("X7 and X8: the railway's viaducts", () => {
  it("finds a tree and a 電柱 through the deck, and a plate in it", () => {
    const parts = [
      postPart("tree", "1", "trunk", { x: 0, y: 0, z: 0 }, 0.2, 9),
      postPart("utility", "2", "pole", { x: 2, y: 0, z: 0 }, 0.15, 12),
      postPart("lamp", "3", "pole", { x: 3, y: 0, z: 0 }, 0.1, 5),
      box("plate", [-0.3, 6.5, 0], [0.3, 7.1, 0.02], "plate", "4"),
    ];
    const found = checkSignClashes({ parts, world: { railSlabsAt: slabsAt } });
    expect(found.map((f) => `${f.rule}/${f.sign}`).sort()).toEqual(["X7/1", "X7/2", "X8/4"]);
  });
});

describe("signClashReport", () => {
  it("counts the things of every family and joins the rules' findings", () => {
    const report = signClashReport({
      parts: [
        postPart("utility", "1", "pole", { x: 0, y: 0, z: 0 }, 0.15, 12),
        postPart("tree", "1", "trunk", { x: 0, y: 0, z: 20 }, 0.2, 5),
      ],
      decks: null,
      colliders: [],
      world: new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
      mouths: null,
      streets: { graph: streetsOf(streetAlong(0, 10)), kerb: KerbLine.none },
      railSlabsAt: slabsAt,
      frame,
      focus: new Vector3(),
      radius: 200,
    });
    expect(report.checked.signs).toMatchObject({ utility: 1, tree: 1, kerbside: 0, plate: 0 });
    const counts = Object.fromEntries(report.rules.map((r) => [r.id, r.count]));
    expect(counts).toMatchObject({ X5: 0, X6: 1, X7: 1, X8: 0 });
  });
});

/** A closed box as a Rapier trimesh (12 triangles). */
function boxTrimesh(world: RAPIER.World, min: [number, number, number], max: [number, number, number]) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const v = new Float32Array([
    x0,
    y0,
    z0,
    x1,
    y0,
    z0,
    x1,
    y1,
    z0,
    x0,
    y1,
    z0,
    x0,
    y0,
    z1,
    x1,
    y0,
    z1,
    x1,
    y1,
    z1,
    x0,
    y1,
    z1,
  ]);
  const i = new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6,
    5,
  ]);
  return world.createCollider(RAPIER.ColliderDesc.trimesh(v, i));
}

describe("buildingProbe", () => {
  it("tells inside from outside by the crossings above, per collider", () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const tower = boxTrimesh(world, [0, 0, 0], [10, 30, 10]);
    // The same building again (a parent tile and its child both standing): still inside.
    const twin = boxTrimesh(world, [0, 0, 0], [10, 30, 10]);
    // An overhang: a slab over the street at 5–6 m.
    const overhang = boxTrimesh(world, [12, 5, 0], [16, 6, 10]);
    // Terrain (not a building): never counted.
    const ground = boxTrimesh(world, [-50, -2, -50], [50, 0.001, 50]);
    world.step();
    const isIn = buildingProbe(world, [tower, twin, overhang]);
    expect(isIn(5, 10, 5)).toBe(true);
    expect(isIn(5, 31, 5)).toBe(false);
    expect(isIn(-1, 10, 5)).toBe(false);
    expect(isIn(14, 3, 5)).toBe(false);
    expect(isIn(14, 5.5, 5)).toBe(true);
    expect(isIn(30, 0.5, 5)).toBe(false);
    expect(ground.handle).not.toBe(tower.handle);
  });
});

describe("partOf", () => {
  it("turns an instance into its box through the instance's matrix, and skips a hidden one", () => {
    const mesh = tagClashRole(
      new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 2),
      "post",
    );
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    mesh.setMatrixAt(0, new Matrix4().compose(new Vector3(3, 2, 1), turn, new Vector3(0.1, 4, 2)));
    mesh.setMatrixAt(1, new Matrix4().makeScale(0, 0, 0));
    const part = partOf(mesh, 0, "plate", "7");
    expect(part?.cls).toBe("support");
    expect(part?.centre).toEqual({ x: 3, y: 2, z: 1 });
    // The x half (0.05) turned onto −z, the z half (1) onto +x.
    expect(part?.half[0].z).toBeCloseTo(-0.05, 6);
    expect(part?.half[1].y).toBeCloseTo(2, 6);
    expect(part?.half[2].x).toBeCloseTo(1, 6);
    expect(partOf(mesh, 1, "plate", "7")).toBeNull();
    const untagged = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 1);
    expect(partOf(untagged, 0, "plate", "7")).toBeNull();
  });
});

/** A straight deck along x from −50 to 50 at height y, 10 m wide. */
const deckSeg = (structure: "viaduct" | "tunnel", y: number) =>
  ({
    line: { width: 10, structure, level: structure === "viaduct" ? 1 : -1, coords: [], kind: "highway" },
    pts: [new Vector3(-50, y, 0), new Vector3(50, y, 0)],
    elev: [y, y],
  }) as unknown as Segment;

describe("clashesOf", () => {
  it("judges the parts a column's instances draw, and nothing once they are hidden", () => {
    const post = tagClashRole(
      new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 1),
      "post",
    );
    // A 7 m post from the ground at x = 0, up into the deck of slabsAt (6–8 m).
    post.setMatrixAt(
      0,
      new Matrix4().compose(new Vector3(0, 3.5, 0), new Quaternion(), new Vector3(0.06, 7, 0.06)),
    );
    const refs = [[post, 0]] as const;
    expect(clashesOf(refs, "plate", { slabsAt }).map((v) => v.rule)).toEqual(["X1"]);
    expect(clashesOf(refs, "deck", { slabsAt })).toEqual([]);
    post.setMatrixAt(0, new Matrix4().makeScale(0, 0, 0));
    expect(clashesOf(refs, "plate", { slabsAt })).toEqual([]);
  });

  it("keys the building colliders by which stand", () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const a = boxTrimesh(world, [0, 0, 0], [1, 1, 1]);
    const b = boxTrimesh(world, [2, 0, 0], [3, 1, 1]);
    expect(collidersKey([a, b])).toBe(collidersKey([b, a]));
    expect(collidersKey([a])).not.toBe(collidersKey([a, b]));
  });
});

describe("hidesInBuilding", () => {
  it("hides a post in a building and a plate mostly in a wall, keeps a plate whose edge alone is", () => {
    const at = { x: 0, y: 0, z: 0 };
    const v = (rule: "X3" | "X4", value: number) => ({
      rule,
      family: "plate" as const,
      sign: "",
      role: "plate",
      at,
      value,
    });
    expect(hidesInBuilding([v("X3", 0.05)])).toBe(true);
    expect(hidesInBuilding([v("X4", HIDE_PANEL_SHARE)])).toBe(true);
    expect(hidesInBuilding([v("X4", 0.4)])).toBe(false);
    expect(hidesInBuilding([])).toBe(false);
  });
});

describe("deckSlabs", () => {
  it("hangs a viaduct's slab GIRDER_DEPTH under its surface, and leaves a tunnel out", () => {
    const viaduct = deckSeg("viaduct", 12);
    const tunnel = deckSeg("tunnel", -10);
    const graph = {
      segments: [viaduct, tunnel],
      nearestOn: (_: Segment, p: Vector3) => ({ dist: Math.abs(p.z), s: p.x + 50 }),
      surfaceY: (s: Segment) => s.elev?.[0] ?? null,
    } as unknown as RoadGraph;
    const slabs = deckSlabs(new DeckOverhead(graph));
    expect(slabs(0, 0)).toEqual([{ top: 12, bottom: 12 - GIRDER_DEPTH.value }]);
    expect(slabs(0, 5.4)).toHaveLength(1);
    expect(slabs(0, 6)).toEqual([]);
  });
});

/** A building whose wall runs along x = 3 (it fills x > 3). */
const isInWall = (p: Vector3) => p.x > 3;

describe("clearSpot (signal poles)", () => {
  it("takes the first spot off the carriageways and out of every crosswalk's mouth", () => {
    // The carriageway is z ∈ (−5, 5); the crosswalk's mouth at x = 0 covers the corner spot.
    const graph = {
      carriagewaysAt: (p: Vector3) => (Math.abs(p.z) < 5 ? [{}] : []),
    } as unknown as RoadGraph;
    const corner = new Vector3(0.5, 0, 6.2);
    const past = new Vector3(4, 0, 6.2);
    expect(clearSpot(graph, [new Vector3(0, 0, 0), corner, past], mouths)).toBe(past);
    expect(clearSpot(graph, [new Vector3(0, 0, 0), corner], mouths)).toBe(corner);
    expect(clearSpot(graph, [corner, past])).toBe(corner);
    expect(clearSpot(graph, [new Vector3(0, 0, 0)], mouths)).toBeNull();
  });

  it("keeps out of buildings first: a spot at a crosswalk's end before one in a wall", () => {
    const graph = {
      carriagewaysAt: (p: Vector3) => (Math.abs(p.z) < 5 ? [{}] : []),
    } as unknown as RoadGraph;
    const corner = new Vector3(0.5, 0, 6.2);
    const back = new Vector3(-3, 0, 6.2);
    const past = new Vector3(4, 0, 6.2);
    expect(clearSpot(graph, [corner, past, back], mouths, KerbLine.none, isInWall)).toBe(back);
    expect(clearSpot(graph, [corner, past], mouths, KerbLine.none, isInWall)).toBe(corner);
    expect(clearSpot(graph, [past], mouths, KerbLine.none, () => true)).toBe(past);
  });
});

describe("spotAround (signal poles with no clear spot along their street)", () => {
  // Carriageways everywhere but z > 6.
  const graph = {
    carriagewaysAt: (p: Vector3) => (p.z < 6 ? [{}] : []),
  } as unknown as RoadGraph;
  const corner = new Vector3(20, 0, 2);
  const anywhere = () => true;

  it("takes the nearest ring's spot off every carriageway", () => {
    const spot = spotAround(graph, corner, anywhere);
    expect(spot).not.toBeNull();
    expect(spot!.z).toBeGreaterThanOrEqual(6);
    expect(spot!.distanceTo(corner)).toBeLessThanOrEqual(5);
  });

  it("goes a ring further out rather than into a crosswalk's mouth or a building", () => {
    const isIn = (p: Vector3) => p.distanceTo(corner) < 5.5;
    const spot = spotAround(graph, corner, anywhere, CrosswalkMouths.none, KerbLine.none, isIn);
    expect(spot!.distanceTo(corner)).toBeCloseTo(6);
    // Every clear spot in a building: still off the lanes.
    const walled = spotAround(graph, corner, anywhere, CrosswalkMouths.none, KerbLine.none, () => true);
    expect(walled!.z).toBeGreaterThanOrEqual(6);
  });

  it("goes past the asphalt drawn beyond the 幅員, and onto the paving first", () => {
    const kerb = new KerbLine(
      (x, z) => z > 9 && x > 20,
      (_x, z) => z <= 9,
    );
    const spot = spotAround(graph, corner, anywhere, CrosswalkMouths.none, kerb);
    expect(spot!.z).toBeGreaterThan(9);
    expect(spot!.x).toBeGreaterThan(20);
    // Asphalt as far as it looks: still off the 幅員.
    const paved = new KerbLine(
      () => false,
      () => true,
    );
    expect(spotAround(graph, corner, anywhere, CrosswalkMouths.none, paved)!.z).toBeGreaterThanOrEqual(6);
  });

  it("keeps to the arm's reach, and gives up (null) with every spot on the lanes", () => {
    expect(spotAround(graph, corner, (p) => p.distanceTo(corner) < 3)).toBeNull();
    expect(spotAround(graph, new Vector3(20, 0, -20), anywhere)).toBeNull();
  });
});
