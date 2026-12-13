import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROBE_SHOWN, probeSees } from "../src/game/witnessShot";
import { defaultGraphics, PRESETS } from "../src/graphics";
import { table } from "../src/render/grade";
import { GRADE_LUT_PATH, GRADE_SIZE, gradeColour, gradeContrast, gradeCube } from "../src/render/gradeLook";
import { aces, agx } from "./toneMaps";

type Rgb = [number, number, number];
const file = readFileSync(join(import.meta.dirname, "..", GRADE_LUT_PATH), "utf8");
const points = file
  .split("\n")
  .filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l))
  .map((l) => l.split(" ").map(Number) as Rgb);

const encode = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** The table read as the GPU's trilinear filter reads it (0…1 in and out). */
function look(c: readonly number[]): Rgb {
  const n = GRADE_SIZE;
  const at = c.map((x) => Math.min(Math.max(x, 0), 1) * (n - 1));
  const low = at.map((x) => Math.min(Math.floor(x), n - 2));
  const t = at.map((x, i) => x - low[i]);
  const out: Rgb = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const d = [k & 1, (k >> 1) & 1, (k >> 2) & 1];
    const w = d.reduce((s, on, i) => s * (on ? t[i] : 1 - t[i]), 1);
    const p = points[low[0] + d[0] + n * (low[1] + d[1]) + n * n * (low[2] + d[2])];
    for (let i = 0; i < 3; i++) out[i] += w * p[i];
  }
  return out;
}
const shown = (hex: number): Rgb => [(hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
/** How far the table moves a colour, in display steps. */
const moved = (c: readonly number[]) => Math.max(...look(c).map((x, i) => Math.abs(x - c[i]) * 255));

describe("the colour table after the tone map (assets/grade/street.cube)", () => {
  it("is what its definition draws (just make-grade-lut)", () => {
    expect(points).toHaveLength(GRADE_SIZE ** 3);
    expect(file).toBe(gradeCube());
  });

  it("keeps black, the middle grey and white, and adds contrast between them", () => {
    for (const x of [0, 0.5, 1]) expect(moved([x, x, x])).toBeLessThan(0.1);
    expect(gradeContrast(0.25)).toBeLessThan(0.25 - 0.03);
    expect(gradeContrast(0.75)).toBeGreaterThan(0.75 + 0.03);
  });

  it("never turns a brighter grey darker by more than a quarter of a display step (no visible bands)", () => {
    for (let i = 1; i <= 255; i++) {
      const [a, b] = [look([i - 1, i - 1, i - 1].map((x) => x / 255)), look([i, i, i].map((x) => x / 255))];
      for (let k = 0; k < 3; k++) expect(b[k]).toBeGreaterThan(a[k] - 0.25 / 255);
    }
  });

  it("gives AgX's greys the brightness ACES shows them at, so the exposures stay as they were set", () => {
    for (const radiance of [0.02, 0.05, 0.1, 0.18, 0.35, 0.7, 1, 1.5, 2.5, 5.4]) {
      const grey = agx([radiance, radiance, radiance], 1).map(encode);
      const [want] = aces([radiance, radiance, radiance], 1).map(encode);
      expect(Math.abs(look(grey)[1] - want) * 255).toBeLessThan(6);
    }
  });

  it("leaves the statute's lamps as they are: red, amber, green, the crossing's red, the オービス", () => {
    for (const hex of [0xff2a1a, 0xffc21a, 0x19e6b4, 0xff3a24, 0xff3020]) {
      expect(gradeColour(shown(hex))).toEqual(shown(hex));
      // Through the table's straight lines between its points too.
      expect(moved(shown(hex))).toBeLessThan(2);
    }
  });

  it("leaves the witness's probe colour recognisable (the phone's photo goes through it too)", () => {
    const pixel = [...look(PROBE_SHOWN.map((x) => x / 255)).map((x) => Math.round(x * 255)), 255];
    expect(probeSees(new Uint8Array(Array.from({ length: 64 * 36 }, () => pixel).flat()))).toBe(true);
  });

  it("is on the GPU as a 3D texture before the file is in (the picture was black without it)", () => {
    expect(table.version).toBeGreaterThan(0);
    expect(table.image.width).toBe(GRADE_SIZE);
  });

  it("is off in 低 and on a phone, on above", () => {
    expect([PRESETS.ultra, PRESETS.high, PRESETS.medium, PRESETS.low].map((p) => p.grading)).toEqual([
      "on",
      "on",
      "on",
      "off",
    ]);
    expect(defaultGraphics(true).grading).toBe("off");
  });
});
