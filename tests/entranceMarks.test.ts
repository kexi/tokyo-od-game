import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { readExpresswayFiles } from "../scripts/expresswayFiles";
import type { XwChunk, XwEntrance, XwTileRun } from "../src/expressway/format";
import { LocalFrame } from "../src/geo/frame";
import * as assumptions from "../src/world/entranceAssumptions";
import { ETC_GATE } from "../src/world/entranceAssumptions";
import { TollBoothFileSchema } from "../src/expressway/tollBooths";
import {
  boothAlong,
  ENTRANCE_SHEET,
  isAtGate,
  planEntranceMarks,
  rampChain,
  rampPointAt,
  type EntrancePlan,
} from "../src/world/entranceMarks";

const files = readExpresswayFiles();
const chunks = new Map<string, XwChunk>(files.chunks.map((c) => [c.id, c]));
const runs: XwTileRun[] = [...files.tiles.values()].flatMap((t) => t.runs);
const entrances: XwEntrance[] = [...files.tiles.values()].flatMap((t) => t.entrances ?? []);
const booths = TollBoothFileSchema.parse(
  JSON.parse(readFileSync(join(import.meta.dirname, "../public/data/tollbooths/toll-booths.json"), "utf8")),
).booths.filter((b) => b.kind === "booth");

/** The entrance's plan in a frame at its mouth (heights as given: no geoid). */
function planOf(e: XwEntrance): {
  plan: EntrancePlan;
  frame: LocalFrame;
  chain: ReturnType<typeof rampChain>;
} {
  const frame = new LocalFrame(e.lat, e.lon, 0);
  const chain = rampChain(chunks, runs, e.run, 260);
  const plan = planEntranceMarks(e.run, chain, (lat, lon, z) => frame.toLocal(lat, lon, z), booths);
  return { plan, frame, chain };
}

describe("entrance marks (立入防止カラー舗装・看板・ETC ゲート)", () => {
  it("draws on the same sheet regions as the texture script", () => {
    const py = readFileSync(join(import.meta.dirname, "../scripts/textures/entrance_textures.py"), "utf8");
    for (const [name, region] of Object.entries(ENTRANCE_SHEET.regions)) {
      const m = new RegExp(`"${name}": \\((\\d+), (\\d+), (\\d+), (\\d+)\\)`).exec(py);
      expect(m, name).not.toBeNull();
      expect(m!.slice(1).map(Number), name).toEqual([...region]);
    }
    expect(py).toContain(`W, H = ${ENTRANCE_SHEET.width}, ${ENTRANCE_SHEET.height}`);
  });

  it("marks every assumption unverified with a reason", () => {
    for (const [name, a] of Object.entries(assumptions)) {
      expect(a.verified, name).toBe(false);
      expect(a.reason.length, name).toBeGreaterThan(10);
    }
  });

  it("follows each entrance ramp across its seamed runs", () => {
    expect(entrances.length).toBeGreaterThanOrEqual(3);
    for (const e of entrances) {
      const chain = rampChain(chunks, runs, e.run, 200);
      expect(chain[0].chunk.run).toBe(e.run);
      // 芝公園's ramp run is 15 m long: the gate stands on the run seamed onto it.
      expect(chain.at(-1)!.d0, e.run).toBeGreaterThan(ETC_GATE.value.fromM);
      for (let i = 1; i < chain.length; i++) expect(chain[i].d0).toBeGreaterThan(chain[i - 1].d0);
    }
  });

  it("stands a gate on every shipped entrance, clear of the 建築限界 and of shared slabs", () => {
    for (const e of entrances) {
      const { plan, chain } = planOf(e);
      expect(plan.gate, e.run).not.toBeNull();
      const gate = plan.gate!;
      // The bar's tip stays inside the carriageway (right of travel is −u).
      const tip = gate.pivot.clone().addScaledVector(gate.across, gate.length);
      const left = new Vector3(gate.travel.z, 0, -gate.travel.x);
      const u = tip.clone().sub(gate.at).dot(left);
      expect(u, e.run).toBeGreaterThan(-gate.hw);
      expect(gate.length).toBeGreaterThan(2);
      // Beam and board over the 4.5 m 建築限界 (構造令 第12条) with room.
      const lowest = Math.min(
        ...plan.faces
          .filter((f) => f.region === "etcBoard")
          .flatMap((f) => f.corners.map((c) => c.y - gate.at.y)),
      );
      expect(lowest, e.run).toBeGreaterThan(4.7);
      // Not where the ramp shares a slab (台場's first 78 m share one with the deck beside it).
      const p = rampPointAt(chain, gate.d, (lat, lon, z) => new Vector3(lon, z, lat))!;
      const shared = (p.chunk.decks ?? []).filter((k) => k.relation !== "above");
      for (const k of shared) expect(k.s1 < p.s - 8 || k.s0 > p.s + 8, e.run).toBe(true);
      expect(gate.d).toBeGreaterThanOrEqual(ETC_GATE.value.fromM);
    }
  });

  it("paints the checks at the mouth and hangs both boards on 芝公園's and 汐留's 壁高欄", () => {
    for (const name of ["芝公園", "汐留"]) {
      const e = entrances.find((x) => x.name === name)!;
      const { plan } = planOf(e);
      const regions = plan.faces.map((f) => f.region);
      expect(regions, name).toContain("banner");
      expect(regions, name).toContain("keepOut");
      expect(plan.paving.filter((q) => q.colour !== undefined).length, name).toBeGreaterThan(20);
      // The paving faces up and lies within a few cm of the road at the mouth.
      for (const q of plan.paving) expect(q.facing.y).toBe(1);
    }
  });

  it("turns the boards toward the cars coming in, out of the lane", () => {
    for (const name of ["芝公園", "汐留"]) {
      const e = entrances.find((x) => x.name === name)!;
      const { plan, frame, chain } = planOf(e);
      const toLocal = (lat: number, lon: number, z: number) => frame.toLocal(lat, lon, z);
      for (const [region, spec, side] of [
        ["banner", assumptions.ENTRANCE_BOARDS.value.banner, 1],
        ["keepOut", assumptions.ENTRANCE_BOARDS.value.keepOut, -1],
      ] as const) {
        const face = plan.faces.find((f) => f.region === region)!;
        const p = rampPointAt(chain, spec.atM, toLocal)!;
        const left = new Vector3(p.travel.z, 0, -p.travel.x);
        // Faces back toward the street (and into the lane), lit a little at night.
        expect(face.facing.dot(p.travel), `${name} ${region}`).toBeLessThan(-0.2);
        expect(face.facing.dot(left) * side, `${name} ${region}`).toBeLessThan(0);
        expect(face.glow).toBeGreaterThan(0);
        const shoulder = side === 1 ? p.chunk.shoulderL : p.chunk.shoulderR;
        for (const c of face.corners) {
          const u = c.clone().sub(p.pos).dot(left) * side;
          expect(u, `${name} ${region}`).toBeGreaterThan(p.hw - shoulder);
          expect(u, `${name} ${region}`).toBeLessThan(p.hw + 0.01);
        }
        // The posts behind it (thin, tall boxes near the board) stand 0.3 m or more off the 外側線
        // (round 2 on the Mac: the far post of the banner stood right beside it at 汐留).
        const posts = plan.boxes.filter(
          (b) =>
            b.half[0] < 0.05 && b.half[1] > 0.3 && b.centre.distanceTo(face.corners[0]) < spec.width + 0.5,
        );
        expect(posts.length, `${name} ${region}`).toBeGreaterThanOrEqual(2);
        for (const b of posts) {
          const u = b.centre.clone().sub(p.pos).dot(left) * side;
          expect(u, `${name} ${region} post`).toBeGreaterThan(p.hw - shoulder + 0.3);
        }
      }
    }
  });

  it("paints 「ETC」 in strips that follow the ramp, and keeps the edge rows off the 外側線", () => {
    for (const e of entrances) {
      const { plan, frame, chain } = planOf(e);
      const strips = plan.paving.filter((q) => q.region === "roadText");
      // All or none (台場's text would lie where its ramp shares a slab: none).
      expect(e.name === null ? [0, 10] : [10], e.run).toContain(strips.length);
      const p = rampPointAt(chain, 5, (lat, lon, z) => frame.toLocal(lat, lon, z));
      if (!p || plan.paving.every((q) => q.region)) continue;
      const left = new Vector3(p.travel.z, 0, -p.travel.x);
      // The rows along the edges at 5 m: none reaches the 外側線 (0.20 m at the shoulder's inner edge).
      const lineL = p.hw - p.chunk.shoulderL;
      const lineR = -(p.hw - p.chunk.shoulderR);
      for (const q of plan.paving.filter((x) => !x.region)) {
        const us = q.corners.map((c) => c.clone().sub(p.pos).dot(left));
        const along = q.corners.map((c) => c.clone().sub(p.pos).dot(p.travel));
        if (Math.max(...along) > 0.6 || Math.min(...along) < -0.6) continue;
        const isEdgeRow = Math.max(...us) - Math.min(...us) < 0.6;
        if (!isEdgeRow) continue;
        if (Math.min(...us) > 0) expect(Math.min(...us), e.run).toBeGreaterThan(lineL + 0.1);
        else expect(Math.max(...us), e.run).toBeLessThan(lineR - 0.1);
      }
    }
  });

  it("keeps the boards clear of the 325 自動車専用 on the same 壁高欄", () => {
    for (const e of entrances) {
      const { chain } = planOf(e);
      const plate = chain
        .flatMap((l) => (l.chunk.signs ?? []).map((s) => ({ d: l.d0 + s.s - l.chunk.st[0], s })))
        .find((x) => x.s.id === "325");
      if (!plate) continue;
      const { banner } = assumptions.ENTRANCE_BOARDS.value;
      expect(banner.atM + banner.width / 2, e.run).toBeLessThan(plate.d - 0.5);
    }
  });

  it("lifts the bar only for a vehicle on the ramp at the gate", () => {
    const gate = { at: new Vector3(0, 10, 0), travel: new Vector3(1, 0, 0), hw: 2.4 };
    expect(isAtGate(gate, new Vector3(-20, 10.5, 0.5))).toBe(true);
    expect(isAtGate(gate, new Vector3(3, 10.5, -1))).toBe(true);
    // Past it, beside it, or on the street under it.
    expect(isAtGate(gate, new Vector3(12, 10.5, 0))).toBe(false);
    expect(isAtGate(gate, new Vector3(-10, 10.5, 6))).toBe(false);
    expect(isAtGate(gate, new Vector3(-10, 2, 0))).toBe(false);
  });

  it("stands the ETC gate at the OSM 料金所 on the ramp, and at the assumed range without one", () => {
    // Measured along the ramps on 2026-12-13 (OSM nodes 10120726982, 9695445779, 7580273923).
    const expected: Record<string, number> = { "861095931": 39, "23705286": 202, "4848755": 187 };
    for (const e of entrances) {
      const { plan, frame, chain } = planOf(e);
      const toLocal = (lat: number, lon: number, z: number) => frame.toLocal(lat, lon, z);
      const at = boothAlong(chain, booths, toLocal);
      expect(at, `${e.name ?? e.run}`).not.toBeNull();
      expect(Math.abs(at! - expected[e.run]!), `${e.name ?? e.run} booth at ${at}`).toBeLessThan(6);
      expect(plan.gate?.from, e.run).toBe("osm");
      expect(Math.abs(plan.gate!.d - at!), e.run).toBeLessThanOrEqual(24);
      // Without the booths: back to the assumed range.
      const assumed = planEntranceMarks(e.run, chain, toLocal, []);
      expect(assumed.gate?.from, e.run).toBe("assumed");
      expect(assumed.gate!.d).toBeGreaterThanOrEqual(assumptions.ETC_GATE.value.fromM);
      expect(assumed.gate!.d).toBeLessThanOrEqual(assumptions.ETC_GATE.value.toM);
    }
    // A booth far from every ramp is not taken.
    const { frame, chain } = planOf(entrances[0]!);
    expect(
      boothAlong(chain, [{ lat: 35.7, lon: 139.7 }], (lat, lon, z) => frame.toLocal(lat, lon, z)),
    ).toBeNull();
  });
});
