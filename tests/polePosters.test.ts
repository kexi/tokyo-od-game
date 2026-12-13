import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Scene, Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import {
  PAPER_DESIGNS,
  PLATE_DESIGNS,
  POSTER_ART,
  POSTER_ART_PATH,
  POSTER_SHEET,
  POSTER_SHEET_PATH,
} from "../src/world/polePosterArt";
import {
  paperGeometry,
  plateGeometry,
  poleRadiusAt,
  PolePosters,
  posterSlots,
  type PosterSlot,
} from "../src/world/polePosters";
import * as assumptions from "../src/world/posterAssumptions";
import { POLE_SPEC } from "../src/world/utilityPoleSpec";

const ROOT = join(import.meta.dirname, "..");
const SEEDS = Array.from({ length: 20000 }, (_, i) => ((i * 7919) % 1_000_003) / 1_000_003);
const ALL = SEEDS.map((seed) => posterSlots(seed));
const { paper: PAPER, plate: PLATE } = assumptions.POSTER_SIZE.value;

const share = (pick: (slots: PosterSlot[]) => boolean) => ALL.filter(pick).length / ALL.length;
const isFlyer = (s: PosterSlot) => s.form === "paper" && PAPER_DESIGNS[s.layer].kind !== "remnant";

describe("which poles carry what (posterSlots)", () => {
  it("gives a pole the same posters every time (from its seed alone)", () => {
    for (const seed of SEEDS.slice(0, 500)) expect(posterSlots(seed)).toEqual(posterSlots(seed));
  });

  it("puts flyers, remnants and plates on about the assumed shares of poles", () => {
    expect(share((s) => s.some(isFlyer))).toBeCloseTo(assumptions.FLYER_SHARE.value, 1);
    expect(
      share((s) => s.some((p) => p.form === "paper" && PAPER_DESIGNS[p.layer].kind === "remnant")),
    ).toBeCloseTo(assumptions.REMNANT_SHARE.value, 1);
    expect(share((s) => s.some((p) => p.form === "plate"))).toBeCloseTo(assumptions.PLATE_SHARE.value, 1);
    // Most poles stay bare.
    expect(share((s) => s.length === 0)).toBeGreaterThan(0.45);
  });

  it("never puts more than three whole flyers on one pole, and uses every design", () => {
    for (const slots of ALL) expect(slots.filter(isFlyer).length).toBeLessThanOrEqual(3);
    const paperUsed = new Set(
      ALL.flat()
        .filter((s) => s.form === "paper")
        .map((s) => s.layer),
    );
    const plateUsed = new Set(
      ALL.flat()
        .filter((s) => s.form === "plate")
        .map((s) => s.layer),
    );
    expect(paperUsed.size).toBe(PAPER_DESIGNS.length);
    expect(plateUsed.size).toBe(PLATE_DESIGNS.length);
  });

  it("hangs plates of scripture most often", () => {
    const plates = ALL.flat().filter((s) => s.form === "plate");
    const scripture = plates.filter((s) => PLATE_DESIGNS[s.layer].kind === "scripture").length;
    expect(scripture / plates.length).toBeCloseTo(assumptions.PLATE_WEIGHTS.value.scripture, 1);
  });
});

describe("where on the pole", () => {
  const { band, steps } = POLE_SPEC;
  it("keeps every flyer wholly above the striped sleeve and under the step bolts, or wholly on the sleeve", () => {
    for (const s of ALL.flat().filter((p) => p.form === "paper")) {
      const top = s.bottom + PAPER.height;
      const isAbove = s.bottom >= band.to && top < steps.from;
      const isOn = s.bottom >= band.from && top <= band.to;
      expect(isAbove || isOn, `${s.bottom}–${top}`).toBe(true);
    }
  });

  it("lays paper on the surface, not inside it: off the concrete or the sleeve at its lowest (widest) point", () => {
    for (const s of ALL.flat().filter((p) => p.form === "paper")) {
      const isOnSleeve = s.bottom < band.to;
      const surface = poleRadiusAt(s.bottom) + (isOnSleeve ? band.pad : 0);
      expect(s.radius).toBeGreaterThan(surface);
      // And no further out than a few sheets' thickness.
      expect(s.radius - surface).toBeLessThan(0.01);
    }
  });

  it("lays each sheet over the ones already up at its heights, so no two share a depth", () => {
    let overlaps = 0;
    for (const slots of ALL) {
      const sheets = slots.filter((s) => s.form === "paper");
      for (let i = 1; i < sheets.length; i++)
        for (let j = 0; j < i; j++) {
          const [a, b] = [sheets[j], sheets[i]];
          const isOverlapping = b.bottom < a.bottom + PAPER.height && a.bottom < b.bottom + PAPER.height;
          if (!isOverlapping) continue;
          overlaps++;
          expect(b.radius - a.radius).toBeGreaterThan(0.001);
        }
    }
    expect(overlaps).toBeGreaterThan(100);
  });

  it("turns plates to the street or the houses only, clear of the step bolts that stick out along the street", () => {
    for (const s of ALL.flat().filter((p) => p.form === "plate")) {
      const isStraight = Math.abs(Math.sin(s.yaw)) < 1e-9;
      expect(isStraight).toBe(true);
      // Its half width lies inside the pole's radius where the bolts begin: a bolt can't pass through it.
      expect(PLATE.width / 2).toBeLessThan(poleRadiusAt(s.bottom + PLATE.height));
      expect(s.radius).toBeGreaterThan(poleRadiusAt(s.bottom));
    }
  });
});

describe("the artwork", () => {
  const designs = [...PAPER_DESIGNS, ...PLATE_DESIGNS];
  const texts = designs.flatMap((d) => d.lines.map((l) => ({ id: d.id, text: l.text })));

  it("prints only telephone numbers that cannot be dialled (the local number after the area code begins with 0)", () => {
    const numbers = texts.flatMap(({ id, text }) =>
      [...text.matchAll(/(\d{2,4})-(\d{2,4})-(\d{4})/g)].map((m) => ({ id, m })),
    );
    expect(numbers.length).toBeGreaterThan(10);
    for (const { id, m } of numbers) {
      expect(m[1].startsWith("0"), id).toBe(true);
      expect(m[2].startsWith("0"), `${id}: ${m[0]}`).toBe(true);
    }
    // No digits run on in another form (0120…, 090…) that the pattern above would miss.
    for (const { id, text } of texts)
      expect(text.replace(/\d{2,4}-\d{2,4}-\d{4}/g, ""), id).not.toMatch(/\d{5,}/);
  });

  it("names no company, address or website", () => {
    for (const { id, text } of texts)
      expect(text, id).not.toMatch(/株式会社|有限会社|㈱|㈲|合同会社|www|http|\.com|\.jp|@|丁目|番地/);
  });

  it("has unique ids, and each form's designs fill its sheet", () => {
    expect(new Set(designs.map((d) => d.id)).size).toBe(designs.length);
    expect(PAPER_DESIGNS.every((d) => d.form === "paper")).toBe(true);
    expect(PLATE_DESIGNS.every((d) => d.form === "plate")).toBe(true);
    expect(PAPER_DESIGNS.length).toBe(POSTER_SHEET.paper.columns * POSTER_SHEET.paper.rows);
    expect(PLATE_DESIGNS.length).toBe(POSTER_SHEET.plate.columns * POSTER_SHEET.plate.rows);
  });

  it("matches the JSON the drawing script reads, and the sheet is the size the game cuts it at", () => {
    const json = JSON.parse(readFileSync(join(ROOT, POSTER_ART_PATH), "utf8")) as unknown;
    expect(json).toEqual(JSON.parse(JSON.stringify(POSTER_ART)));
    const png = readFileSync(join(ROOT, POSTER_SHEET_PATH));
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    const { paper, plate } = POSTER_SHEET;
    expect(width).toBe(Math.max(paper.columns * paper.face[0], plate.columns * plate.face[0]));
    expect(height).toBe(paper.rows * paper.face[1] + plate.rows * plate.face[1]);
    // RGBA (colour type 6): the torn flyers are cut out by the alpha.
    expect(png[25]).toBe(6);
  });

  it("keeps the face's shape: A4-ish flyers on 2:3 faces, plates on 1:3", () => {
    const { paper, plate } = POSTER_SHEET;
    expect(PAPER.width / PAPER.height).toBeCloseTo(paper.face[0] / paper.face[1], 5);
    expect(PLATE.width / PLATE.height).toBeCloseTo(plate.face[0] / plate.face[1], 5);
  });

  it("says of every assumption that it is unverified, and why", () => {
    for (const [name, entry] of Object.entries(assumptions)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(20);
    }
  });
});

describe("the shapes", () => {
  it("faces the flyer outwards: normals point away from the axis and triangles wind counter-clockwise from outside", () => {
    const g = paperGeometry();
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const index = g.index!;
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(p, index.getX(i));
      b.fromBufferAttribute(p, index.getX(i + 1));
      c.fromBufferAttribute(p, index.getX(i + 2));
      const face = b.clone().sub(a).cross(c.clone().sub(a));
      const out = new Vector3().fromBufferAttribute(n, index.getX(i));
      expect(face.dot(out)).toBeGreaterThan(0);
    }
    for (let i = 0; i < p.count; i++) {
      const radial = new Vector3(p.getX(i), 0, p.getZ(i));
      expect(radial.length()).toBeCloseTo(1, 6);
      expect(new Vector3(n.getX(i), n.getY(i), n.getZ(i)).dot(radial)).toBeCloseTo(1, 6);
    }
  });

  it("wraps the flyer about a fifth of the way round, its face reading left to right from outside", () => {
    const g = paperGeometry();
    const p = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    let [minU, maxU] = [Infinity, -Infinity];
    for (let i = 0; i < p.count; i++) {
      // u grows with +X seen from +Z (outside).
      if (uv.getX(i) === 0) minU = p.getX(i);
      if (uv.getX(i) === 1) maxU = p.getX(i);
    }
    expect(maxU).toBeGreaterThan(minU);
    const arc = 2 * Math.asin(maxU);
    expect(arc / (2 * Math.PI)).toBeGreaterThan(0.15);
    expect(arc / (2 * Math.PI)).toBeLessThan(0.25);
  });

  it("gives the plate its artwork on the front face only", () => {
    const g = plateGeometry();
    const n = g.getAttribute("normal");
    const part = g.getAttribute("posterPart");
    for (let i = 0; i < n.count; i++) expect(part.getX(i)).toBe(n.getZ(i) > 0.5 ? 0 : 1);
  });
});

const seedWith = (pick: (s: PosterSlot[]) => boolean) => SEEDS.find((seed) => pick(posterSlots(seed)))!;

describe("PolePosters", () => {
  it("draws what the poles carry, and nothing with ?posters=off", () => {
    const busy = seedWith((s) => s.some((p) => p.form === "plate") && s.some((p) => p.form === "paper"));
    const expected = posterSlots(busy);
    const posters = new PolePosters(new Scene());
    posters.begin();
    posters.add(10, 2, -5, 0.3, busy);
    posters.add(
      40,
      2,
      -5,
      0.3,
      seedWith((s) => s.length === 0),
    );
    posters.end(false);
    expect(posters.counts).toEqual({
      paper: expected.filter((s) => s.form === "paper").length,
      plate: expected.filter((s) => s.form === "plate").length,
    });
    const off = new PolePosters(new Scene(), true);
    off.begin();
    off.add(10, 2, -5, 0.3, busy);
    off.end(false);
    expect(off.counts).toEqual({ paper: 0, plate: 0 });
    off.setShown(true, true);
    expect(off.stats().drawCalls).toBe(0);
  });

  it("keeps one stand-in each underground while prewarming, and shows nothing before the artwork arrives", () => {
    const posters = new PolePosters(new Scene());
    posters.begin();
    posters.end(true);
    posters.setShown(true, true);
    expect(posters.stats().drawCalls).toBe(2);
    posters.setShown(true, false);
    expect(posters.stats().drawCalls).toBe(0);
  });

  it("stops at its capacity instead of writing past it", () => {
    const busy = seedWith((s) => s.filter((p) => p.form === "paper").length >= 3);
    const posters = new PolePosters(new Scene());
    posters.begin();
    for (let i = 0; i < 1000; i++) posters.add(i, 0, 0, 0, busy);
    posters.end(false);
    expect(posters.counts.paper).toBe(1536);
  });
});
