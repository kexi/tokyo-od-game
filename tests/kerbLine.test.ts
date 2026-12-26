import { describe, expect, it } from "vitest";
import { Vector3 } from "../src/gpu";
import { LocalFrame } from "../src/geo/frame";
import { SIGN_KERB } from "../src/signs/mountAssumptions";
import { CrosswalkMouths, crosswalkMouthsOf, mouthOf } from "../src/world/crosswalkMouths";
import { KerbLine } from "../src/world/kerbLine";
import { carriagewayWidth } from "../src/world/laneChange";
import { SIGN, type AppliedRegulations } from "../src/world/regulations";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gatherPosts } from "../src/world/signs";
import { guidePoleSpot, KERB_GAP } from "../src/world/guidePlan";
import { clearSpot } from "../src/world/trafficControl";
import { placeLamps } from "../src/world/streetLights";

const frame = new LocalFrame(35.68, 139.76, 40);
const M_LON = 1 / 110_950 / Math.cos((35.68 * Math.PI) / 180);

/** East–west street along lat 35.68 from x0 to x1 metres east of the origin (left = north = −z). */
const street = (x0: number, x1: number, width: number): RoadLine => ({
  coords: [139.76 + x0 * M_LON, 35.68, 139.76 + x1 * M_LON, 35.68],
  width,
  oneway: 0,
  kind: "local",
});

/** A 16 m 幅員 that takes a 歩道 in: its lanes, and a 歩道 from `from` to `to` m out on both sides. */
const setUp = (from: (lanes: number) => number, width = 4) => {
  const graph = new RoadGraph([street(0, 400, 16)], frame);
  const seg = graph.segments[0];
  const lanes = carriagewayWidth(seg) / 2;
  const kerbAt = from(lanes);
  const kerb = new KerbLine((_x, z) => Math.abs(z) >= kerbAt && Math.abs(z) <= kerbAt + width);
  return { graph, seg, lanes, kerbAt, kerb };
};

describe("the kerb drawn (KerbLine, W7)", () => {
  it("puts a thing kerbM behind where the 歩道 drawn begins, inside the 幅員 that takes it in", () => {
    const { graph, seg, lanes, kerbAt, kerb } = setUp((h) => h + 0.1);
    expect(kerbAt).toBeLessThan(8 - 1);
    const { pos, dir } = graph.sample(seg, 200);
    for (const side of [1, -1] as const) {
      const at = kerb.across(seg, pos, dir, side, 8 + 0.6, 0.6);
      expect(at).toBeCloseTo(kerbAt + 0.6, 1);
      expect(at).toBeGreaterThan(lanes);
    }
  });

  it("keeps the spot where no 歩道 begins near it, or the 歩道 is narrower than kerbM", () => {
    const graph = new RoadGraph([street(0, 400, 16)], frame);
    const seg = graph.segments[0];
    const { pos, dir } = graph.sample(seg, 200);
    expect(KerbLine.none.across(seg, pos, dir, 1, 8.7, 0.7)).toBe(8.7);
    // A 歩道 farther than 3 m past the 幅員's kerb is another's (a plaza).
    const far = new KerbLine((_x, z) => Math.abs(z) >= 12);
    expect(far.across(seg, pos, dir, 1, 8.7, 0.7)).toBe(8.7);
    const narrow = setUp((h) => h + 0.1, 0.4);
    expect(narrow.kerb.across(narrow.seg, pos, dir, 1, 8.7, 0.7)).toBe(8.7);
  });

  it("stands a thing nearer the kerb, down to `least`, on a 歩道 too narrow to leave 1.5 m behind it", () => {
    const { graph, seg, kerbAt, kerb } = setUp((h) => h + 0.1, 2);
    const { pos, dir } = graph.sample(seg, 200);
    const at = kerb.across(seg, pos, dir, 1, 8.6, 0.6, 0.25);
    expect(at - kerbAt).toBeLessThan(0.6);
    expect(at - kerbAt).toBeGreaterThanOrEqual(0.25 - 1e-9);
    // Wide enough: kerbM as asked.
    const wide = setUp((h) => h + 0.1, 3);
    expect(wide.kerb.across(seg, pos, dir, 1, 8.6, 0.6, 0.25) - wide.kerbAt).toBeCloseTo(0.6, 1);
  });

  it("reads a narrow 歩道's far edge to centimetres (a 2.1 m one is not taken for 2.25 m)", () => {
    const { graph, seg, kerbAt, kerb } = setUp((h) => h + 0.1, 2.1);
    const { pos, dir } = graph.sample(seg, 200);
    const set = kerb.across(seg, pos, dir, 1, 8.6, 0.6, 0.25) - kerbAt;
    expect(set).toBeCloseTo(2.1 - 1.5 - 0.12, 1);
  });

  it("reaches a 横断歩道's mouth past the kerb drawn where it lies past the 幅員's edge", () => {
    const { graph, seg, kerbAt } = setUp(() => 9.5, 4);
    const far = new KerbLine((_x, z) => Math.abs(z) >= 10.5 && Math.abs(z) <= 14);
    const crossing = { seg, s: 200, pos: graph.sample(seg, 200).pos.clone() };
    const plain = crosswalkMouthsOf(graph, [crossing]);
    const drawn = crosswalkMouthsOf(graph, [crossing], far);
    expect(kerbAt).toBe(9.5);
    expect(plain.list[0].halfAcross).toBeCloseTo(8 + 3, 6);
    expect(drawn.list[0].halfAcross).toBeCloseTo(10.5 + 3, 1);
  });

  it("moves a thing standing on the asphalt drawn before a 歩道 out onto it", () => {
    const { graph, seg, kerb } = setUp(() => 9.5);
    const { pos, dir } = graph.sample(seg, 200);
    expect(kerb.across(seg, pos, dir, -1, 8.7, 0.7)).toBeCloseTo(10.2, 1);
  });

  it("never moves a thing onto the lanes where the 歩道 drawn starts on them", () => {
    const { graph, seg, lanes, kerb } = setUp((h) => h - 0.5);
    const { pos, dir } = graph.sample(seg, 200);
    expect(kerb.across(seg, pos, dir, 1, 8.6, 0.1)).toBeGreaterThanOrEqual(lanes + 0.3 - 1e-9);
  });

  it("moves a placed foot across the street only, and the same Vector3 when it stays", () => {
    const { graph, seg, kerbAt, kerb } = setUp((h) => h + 0.1);
    const foot = new Vector3(200, 0, -(8 + 0.7));
    const moved = kerb.moveFoot(graph, seg, 200, foot, 0.7);
    expect(moved.x).toBeCloseTo(200, 2);
    expect(moved.z).toBeCloseTo(-(kerbAt + 0.7), 1);
    expect(KerbLine.none.moveFoot(graph, seg, 200, foot, 0.7)).toBe(foot);
  });

  it("takes only the lanes for the road on paving drawn, the whole 幅員 off it", () => {
    const { graph, lanes, kerbAt, kerb } = setUp((h) => h + 0.1);
    const onPaving = new Vector3(200, 0, kerbAt + 0.6);
    expect(onPaving.z).toBeLessThan(8);
    expect(kerb.inRoad(graph, onPaving, 0.3)).toBe(false);
    expect(KerbLine.none.inRoad(graph, onPaving, 0.3)).toBe(true);
    expect(kerb.inRoad(graph, new Vector3(200, 0, lanes - 0.5), 0.3)).toBe(true);
  });
});

const islandFixture = () => {
  const { graph, seg } = setUp(() => 12);
  const { pos, dir } = graph.sample(seg, 200);
  const foot = pos.clone().add(new Vector3(0, 0, -(8 + SIGN_KERB.value)));
  const island = (x: number, z: number) =>
    x >= foot.x + 1.2 && x <= foot.x + 3.8 && z <= foot.z - 1 && z >= foot.z - 4;
  const kerb = new KerbLine(island, () => true);
  const regs: AppliedRegulations = {
    crossings: [],
    signs: [SIGN.noParking, SIGN.noStopping].map((type) => ({
      type,
      value: 0,
      pos: foot.clone(),
      travel: dir.clone(),
      seg,
      s: 200,
      dir: 1,
    })),
    turnRules: [],
    stopLines: [],
    stopSigns: [],
    signals: [],
    junctionNames: [],
    footbridges: [],
    laneUse: [],
    hasMarkings: false,
  };
  return { graph, kerb, regs, foot, dir };
};

describe("a kerb round a tapered corner, off the asphalt drawn", () => {
  it("keeps a post's stack, faces and regulation points when the perpendicular misses the island", () => {
    const { graph, regs, kerb, foot, dir } = islandFixture();
    const original = gatherPosts(graph, regs, []);
    const moved = gatherPosts(graph, regs, [], kerb);
    expect(moved).toHaveLength(1);
    expect(moved[0].plates).toEqual(original[0].plates);
    expect(moved[0].plates).toHaveLength(2);
    expect(moved[0].travel).toEqual(dir);
    expect(kerb.isPaving(moved[0].pos.x, moved[0].pos.z)).toBe(true);
    expect(moved[0].pos.x - foot.x).toBeCloseTo(2);
    expect(moved[0].pos.z - foot.z).toBeCloseTo(-2);
    expect(regs.signs.every((s) => s.pos.equals(foot))).toBe(true);
  });

  it("leaves room for a signal pole and keeps a stop plate by its line", () => {
    const { graph, regs, kerb, foot, dir } = islandFixture();
    const [first] = gatherPosts(graph, regs, [], kerb);
    const pole = { pos: first.pos, travel: dir, armY: 5, kerbM: 0.5, minBottomM: 0 };
    const [next] = gatherPosts(graph, regs, [], kerb, [pole]);
    expect(kerb.isPaving(next.pos.x, next.pos.z)).toBe(true);
    expect(next.pos.distanceTo(pole.pos)).toBeGreaterThanOrEqual(0.6);
    const stop = { ...regs, signs: [{ ...regs.signs[0], type: SIGN.stop }] };
    expect(gatherPosts(graph, stop, [], kerb)[0].pos).toEqual(foot);
  });

  it("keeps the post when the only paving is in a crosswalk mouth", () => {
    const { graph, regs, kerb, foot } = islandFixture();
    const seg = graph.segments[0];
    const s = 203.5;
    const signs = regs.signs.map((sign) => ({ ...sign, travel: sign.travel.clone().multiplyScalar(-1) }));
    const crossings = [{ seg, s, pos: graph.sample(seg, s).pos.clone() }];
    const mouths = crosswalkMouthsOf(graph, crossings, kerb);
    const [usual] = gatherPosts(graph, { ...regs, signs }, [], kerb);
    expect(mouths.isClear(usual.pos.x, usual.pos.z, 0.35)).toBe(false);
    const [clear] = gatherPosts(graph, { ...regs, signs, crossings }, [], kerb);
    expect(clear.plates).toEqual(usual.plates);
    expect(clear.pos).toEqual(foot);
  });

  it("won't move to unknown land, to an island too narrow for the foot or past the arm's reach", () => {
    const { graph, regs, kerb, foot } = islandFixture();
    const bare = new KerbLine(
      () => false,
      () => true,
    );
    const thin = new KerbLine(
      (x, z) => kerb.isPaving(x, z) && x < foot.x + 2,
      () => true,
    );
    for (const line of [bare, thin, kerb.withoutAsphalt()])
      expect(gatherPosts(graph, regs, [], line)[0].pos).toEqual(foot);
    const head = foot.clone().add(new Vector3(0, 0, 11));
    expect(kerb.nearbyPaving(graph, foot, 0.5, (p) => p.distanceTo(head) <= 12)).toBeNull();
  });

  it("won't cross a narrow street to use the opposite kerb, even if the destination is clear", () => {
    const graph = new RoadGraph([street(0, 400, 4.3)], frame);
    const foot = new Vector3(200, 0, -2.75);
    const kerb = new KerbLine(
      (_x, z) => z >= 2.2,
      () => true,
    );
    const opposite = new Vector3(200, 0, 2.75);
    expect(kerb.inRoad(graph, opposite, 0.3)).toBe(false);
    expect(kerb.nearbyPaving(graph, foot, 0.5, () => true, 6)).toBeNull();
  });
});

const asphalt = (_x: number, z: number) => Math.abs(z) < 12;

describe("street lamps and sign posts behind the kerb drawn", () => {
  it("stand the lamps SETBACK behind the kerb drawn, not 2–3 m into the 歩道", () => {
    const { graph, kerbAt, kerb } = setUp((h) => h + 0.1);
    const before = placeLamps(graph);
    const after = placeLamps(graph, { kerb });
    expect(after.length).toBe(before.length);
    for (const l of before) expect(Math.abs(l.z)).toBeCloseTo(8.6, 1);
    for (const l of after) expect(Math.abs(l.z)).toBeCloseTo(kerbAt + 0.6, 1);
    // The arm still reaches over the street.
    for (const l of after) expect(Math.sign(l.az)).toBe(-Math.sign(l.z));
  });

  it("keep the lamps out of a 横断歩道's mouth", () => {
    const graph = new RoadGraph([street(0, 400, 16)], frame);
    const all = placeLamps(graph);
    const mouths = new CrosswalkMouths(all.map((l) => mouthOf(l.x, 0, 1, 0, 16)));
    // Stepped along the street to just past each mouth (crosswalkMouths.ts stepOut), not dropped.
    const placed = placeLamps(graph, { mouths });
    expect(placed.length).toBeGreaterThan(0);
    for (const l of placed) expect(mouths.isClear(l.x, l.z, 0.15)).toBe(true);
  });

  it("stand a sign's post SIGN_KERB behind the kerb drawn", () => {
    const { graph, seg, kerbAt, kerb } = setUp((h) => h + 0.1);
    const { pos, dir } = graph.sample(seg, 200);
    const foot = pos.clone().add(new Vector3(dir.z, 0, -dir.x).multiplyScalar(8 + SIGN_KERB.value));
    const regs: AppliedRegulations = {
      crossings: [],
      signs: [{ type: SIGN.noParking, value: 0, pos: foot, travel: dir.clone(), seg, s: 200, dir: 1 }],
      turnRules: [],
      stopLines: [],
      stopSigns: [],
      signals: [],
      junctionNames: [],
      footbridges: [],
      laneUse: [],
      hasMarkings: false,
    };
    const [before] = gatherPosts(graph, regs, []);
    expect(before.pos.z).toBeCloseTo(-(8 + SIGN_KERB.value), 1);
    const [after] = gatherPosts(graph, regs, [], kerb);
    expect(after.pos.z).toBeCloseTo(-(kerbAt + SIGN_KERB.value), 1);
    expect(after.pos.x).toBeCloseTo(before.pos.x, 2);
  });

  it("keep two sign posts for opposite traffic apart, not on the same spot", () => {
    const { graph, seg, kerb } = setUp((h) => h + 0.1);
    const { pos, dir } = graph.sample(seg, 200);
    const foot = pos.clone().add(new Vector3(dir.z, 0, -dir.x).multiplyScalar(8 + SIGN_KERB.value));
    const regs: AppliedRegulations = {
      crossings: [],
      signs: [
        { type: SIGN.noParking, value: 0, pos: foot, travel: dir.clone(), seg, s: 200, dir: 1 },
        {
          type: SIGN.noParking,
          value: 0,
          pos: foot.clone(),
          travel: dir.clone().negate(),
          seg,
          s: 200,
          dir: -1,
        },
      ],
      turnRules: [],
      stopLines: [],
      stopSigns: [],
      signals: [],
      junctionNames: [],
      footbridges: [],
      laneUse: [],
      hasMarkings: false,
    };
    const posts = gatherPosts(graph, regs, [], kerb);
    expect(posts.length).toBe(2);
    expect(posts[0].pos.distanceTo(posts[1].pos)).toBeGreaterThanOrEqual(0.6 - 1e-6);
    expect(posts[1].pos.z).toBeCloseTo(posts[0].pos.z, 3);
  });

  it("stand a guide sign's pole KERB_GAP behind the kerb drawn, not 2–3 m into the 歩道", () => {
    const { graph, seg, lanes, kerbAt, kerb } = setUp((h) => h + 0.1);
    const { pos, dir } = graph.sample(seg, 200);
    const before = guidePoleSpot(graph, seg, 200, pos, dir);
    expect(before!.z).toBeCloseTo(-(8 + KERB_GAP), 1);
    const after = guidePoleSpot(graph, seg, 200, pos, dir, kerb);
    expect(after).not.toBeNull();
    expect(after!.z).toBeCloseTo(-(kerbAt + KERB_GAP), 1);
    expect(Math.abs(after!.z)).toBeGreaterThan(lanes);
  });

  it("step a signal pole off the asphalt drawn onto the 歩道 past it, never onto unknown land", () => {
    const graph = new RoadGraph([street(0, 400, 16)], frame);
    const seg = graph.segments[0];
    const { pos, dir } = graph.sample(seg, 200);
    // PLATEAU 車道部 drawn 4 m past the 幅員's edge (8 m), its 歩道 from 12 m to 16 m: past the
    // kerb scan's reach (wanted − kerbM + 3 = 11 m), so only the asphalt step finds it.
    const withPaving = new KerbLine((_x, z) => Math.abs(z) >= 12 && Math.abs(z) <= 16, asphalt);
    expect(withPaving.across(seg, pos, dir, 1, 8 + 1.2, 1.2, 0.5)).toBeCloseTo(9.2, 5);
    const stepped = withPaving.across(seg, pos, dir, 1, 8 + 1.2, 1.2, 0.5, true);
    expect(stepped).toBeCloseTo(12.5, 1);
    // No 歩道 past the asphalt: the pole stays (the land past it may be a building's).
    const bare = new KerbLine(() => false, asphalt);
    expect(bare.across(seg, pos, dir, 1, 8 + 1.2, 1.2, 0.5, true)).toBeCloseTo(9.2, 5);
    // Off the asphalt already: kept.
    const narrow = new KerbLine(
      () => false,
      (_x, z) => Math.abs(z) < 8,
    );
    expect(narrow.across(seg, pos, dir, 1, 8.5, 0.3, 0.3, true)).toBeCloseTo(8.5, 5);
    // Without the asphalt known (a moved pole's arm grew too long): by the paving alone.
    expect(withPaving.withoutAsphalt().across(seg, pos, dir, 1, 8 + 1.2, 1.2, 0.5, true)).toBeCloseTo(9.2, 5);
    expect(KerbLine.none.withoutAsphalt()).toBe(KerbLine.none);
  });

  it("let clearSpot take a spot on the 歩道 drawn over one on the asphalt drawn", () => {
    const graph = new RoadGraph([street(0, 400, 16)], frame);
    const kerb = new KerbLine(
      (_x, z) => Math.abs(z) >= 10,
      (_x, z) => Math.abs(z) < 10,
    );
    const onAsphalt = new Vector3(200, 0, -9.2);
    const onPaving = new Vector3(200, 0, -10.5);
    expect(clearSpot(graph, [onAsphalt, onPaving], undefined, kerb)).toBe(onPaving);
    // Without paving among the candidates the first stands, as before.
    expect(clearSpot(graph, [onAsphalt], undefined, kerb)).toBe(onAsphalt);
    expect(clearSpot(graph, [onAsphalt, onPaving])).toBe(onAsphalt);
  });

  it("let a signal pole stand on the 歩道 drawn inside the 幅員 (clearSpot), never on the lanes", () => {
    const { graph, lanes, kerbAt, kerb } = setUp((h) => h + 0.1);
    const onPaving = new Vector3(200, 0, -(kerbAt + 1.2));
    const onLanes = new Vector3(200, 0, -(lanes - 0.5));
    expect(clearSpot(graph, [onPaving])).toBeNull();
    expect(clearSpot(graph, [onLanes, onPaving], undefined, kerb)).toBe(onPaving);
  });
});
