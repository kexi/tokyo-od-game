import { afterEach, describe, expect, it, vi } from "vitest";
import { GSI, TERRAIN_ZOOM } from "../src/config";
import { Geoid } from "../src/geo/geoid";
import { onLogLine } from "../src/log";
import { DemStore } from "../src/world/dem";
import {
  BANK_RIM,
  BLANK_REACH,
  cornerFoot,
  fillBlanks,
  footGround,
  parseDemText,
  smoothGround,
  SURFACE_DROP,
  type BlankSources,
} from "../src/world/demData";

const SIZE = 256;
const at = (i: number, j: number) => j * SIZE + i;
/** A surveyed field (T.P. m) with no blank: a slope and a ripple, negative in a corner. */
const field = () =>
  Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
    const i = k % SIZE;
    const j = (k - i) / SIZE;
    return 4 + 0.02 * i - 0.03 * j + Math.sin(i * 0.9 + j * 0.4) * 0.5;
  });
const blanked = (src: Float32Array, isBlank: (i: number, j: number) => boolean) =>
  src.map((v, k) => (isBlank(k % SIZE, Math.floor(k / SIZE)) ? Number.NaN : v));
const none = (quarter: readonly [number, number] = [0, 0]): BlankSources => ({
  surveyed: null,
  coarse: null,
  quarter,
});
const bits = (a: Float32Array) => Array.from(new Uint32Array(a.buffer, a.byteOffset, a.length));

describe("filling the DEM5A PNG's blanks (fillBlanks)", () => {
  it("takes DEM5B where both DEM5A editions are blank (千葉港's quays), and never over the text edition or where DEM5B is blank", () => {
    // A 3.8 m quay blank in both DEM5A editions; DEM5B reads it 3.79 m, and leaves its west half blank (water).
    const png = blanked(
      new Float32Array(SIZE * SIZE).fill(3.8),
      (i, j) => i >= 40 && i < 60 && j >= 100 && j < 110,
    );
    const surveyed = new Float32Array(SIZE * SIZE).fill(Number.NaN);
    surveyed[at(59, 109)] = 4.2;
    const photo = Float32Array.from({ length: SIZE * SIZE }, (_, k) => (k % SIZE < 50 ? Number.NaN : 3.79));
    const { data, counts } = fillBlanks(png, { surveyed, coarse: null, photo, quarter: [0, 0] });
    expect(data[at(55, 105)]).toBeCloseTo(3.79, 5);
    // The text edition (the laser survey) stays first.
    expect(data[at(59, 109)]).toBeCloseTo(4.2, 5);
    // DEM5B blank: the banks carried in, as without DEM5B.
    expect(data[at(45, 105)]).toBeCloseTo(3.8, 5);
    expect(counts.photo).toBe(99);
    expect(counts.surveyed).toBe(1);
  });

  it("fills a blank from the text edition where it reads land (not SURFACE_DROP under the banks)", () => {
    const png = blanked(field(), (i, j) => i >= 40 && i < 60 && j >= 100 && j < 130);
    const surveyed = Float32Array.from({ length: SIZE * SIZE }, (_, k) => 7 + (k % 13) * 0.01);
    const { data, counts } = fillBlanks(png, { surveyed, coarse: null, quarter: [0, 0] });
    expect(data[at(40, 100)]).toBe(surveyed[at(40, 100)]);
    expect(data[at(59, 129)]).toBe(surveyed[at(59, 129)]);
    expect(counts).toEqual({ blank: 600, surveyed: 600, bank: 0, near: 0, coarse: 0, zero: 0, photo: 0 });
  });

  it("takes the banks' heights carried in where the text edition reads the water's surface", () => {
    // A 4 m bank with a channel 9 pixels wide, blank in the PNG. The text edition reads the river's
    // surface (0.15 m) in the north half, and land just within SURFACE_DROP of the bank in the south.
    const png = blanked(new Float32Array(SIZE * SIZE).fill(4), (i) => i >= 100 && i < 109);
    const landBeside = 4 - SURFACE_DROP + 0.01;
    const surveyed = Float32Array.from({ length: SIZE * SIZE }, (_, k) =>
      k < 128 * SIZE ? 0.15 : landBeside,
    );
    const { data, counts } = fillBlanks(png, { surveyed, coarse: null, quarter: [0, 0] });
    expect(data[at(104, 60)]).toBeCloseTo(4, 5);
    expect(data[at(100, 0)]).toBeCloseTo(4, 5);
    expect(data[at(104, 200)]).toBe(surveyed[at(104, 200)]);
    expect(counts).toEqual({
      blank: 9 * SIZE,
      surveyed: 9 * 128,
      bank: 9 * 128,
      near: 0,
      coarse: 0,
      zero: 0,
      photo: 0,
    });
  });

  it("carries the banks from behind the water's edge, which the survey pulls down, and keeps the edge", () => {
    // A 4 m bank whose 2 pixels next to a 9-pixel channel read 1 m (the survey's edge, pulled toward
    // the water). The text edition reads the surface (0.15 m) in the north half, and is blank south.
    const isChannel = (i: number) => i >= 100 && i < 109;
    const isEdge = (i: number) => (i >= 100 - BANK_RIM && i < 100) || (i >= 109 && i < 109 + BANK_RIM);
    const png = Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
      const i = k % SIZE;
      return isChannel(i) ? Number.NaN : isEdge(i) ? 1 : 4;
    });
    const surveyed = Float32Array.from({ length: SIZE * SIZE }, (_, k) =>
      k < 128 * SIZE ? 0.15 : Number.NaN,
    );
    const { data, counts } = fillBlanks(png, { surveyed, coarse: null, quarter: [0, 0] });
    expect(data[at(104, 60)]).toBeCloseTo(4, 5);
    expect(data[at(104, 200)]).toBeCloseTo(4, 5);
    expect(data[at(99, 60)]).toBe(1);
    expect(counts).toEqual({
      blank: 9 * SIZE,
      surveyed: 0,
      bank: 9 * 128,
      near: 9 * 128,
      coarse: 0,
      zero: 0,
      photo: 0,
    });
  });

  it("judges land against the heights carried from the edge itself: land beside the water keeps its survey", () => {
    // p1's case: land the PNG blanks beside the moat, 3.2 m in the text edition, next to surveyed
    // pixels of 3.3 m with a 4.5 m rise behind them; carried from behind the edge it would read as water.
    const png = Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
      const i = k % SIZE;
      return i >= 100 && i < 109 ? Number.NaN : Math.abs(i - 104) <= 4 + BANK_RIM ? 3.3 : 4.5;
    });
    const surveyed = new Float32Array(SIZE * SIZE).fill(3.2);
    const { data, counts } = fillBlanks(png, { surveyed, coarse: null, quarter: [0, 0] });
    expect(data[at(104, 60)]).toBe(surveyed[0]);
    expect(counts.surveyed).toBe(9 * SIZE);
    expect(counts.bank).toBe(0);
  });

  it("carries the edge's own heights into every blank of a tile whose text edition could not be read", () => {
    // The same land as p1's above, with no text edition: nothing tells it from water, and the 4.5 m
    // behind the edge would raise it; the edge's 3.3 m is carried instead.
    const png = Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
      const i = k % SIZE;
      return i >= 100 && i < 109 ? Number.NaN : Math.abs(i - 104) <= 4 + BANK_RIM ? 3.3 : 4.5;
    });
    const { data, counts } = fillBlanks(png, none());
    expect(data[at(104, 60)]).toBeCloseTo(3.3, 5);
    expect(counts.near).toBe(9 * SIZE);
  });

  it("takes the text edition's surface past the banks' reach (mid-river), never DEM10B before it", () => {
    // Banks only at the west and east edges: the middle of the channel is past BLANK_REACH of both.
    const png = blanked(new Float32Array(SIZE * SIZE).fill(4), (i) => i > 0 && i < SIZE - 1);
    const surveyed = new Float32Array(SIZE * SIZE).fill(0.15);
    const coarse = new Float32Array(SIZE * SIZE).fill(9);
    const { data, counts } = fillBlanks(png, { surveyed, coarse, quarter: [0, 0] });
    expect(data[at(BLANK_REACH, 10)]).toBeCloseTo(4, 5);
    expect(data[at(BLANK_REACH + 1, 10)]).toBe(surveyed[0]);
    expect(data[at(128, 10)]).toBe(surveyed[0]);
    expect(counts.bank).toBe(2 * BLANK_REACH * SIZE);
    expect(counts.surveyed).toBe((SIZE - 2 - 2 * BLANK_REACH) * SIZE);
    expect(counts.coarse).toBe(0);
  });

  it("never replaces a pixel the PNG has, whatever the text edition says there", () => {
    const src = field();
    const png = blanked(src, (i, j) => (i + j) % 7 === 0);
    const surveyed = new Float32Array(SIZE * SIZE).fill(99);
    const { data } = fillBlanks(png, {
      surveyed,
      coarse: new Float32Array(SIZE * SIZE).fill(55),
      quarter: [1, 1],
    });
    for (let k = 0; k < png.length; k++) {
      const isSurveyed = !Number.isNaN(png[k]);
      expect(data[k]).toBe(isSurveyed ? png[k] : 99);
    }
  });

  it("gives a blank the text edition leaves blank too the heights carried from behind the water's edge", () => {
    // A 6 m field with one blank whose ring of pixels within BANK_RIM reads 2 m (the edge).
    const png = Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
      const i = k % SIZE;
      const j = (k - i) / SIZE;
      const d = Math.max(Math.abs(i - 120), Math.abs(j - 80));
      return d === 0 ? Number.NaN : d <= BANK_RIM ? 2 : 6;
    });
    const surveyed = new Float32Array(SIZE * SIZE).fill(Number.NaN);
    const { data, counts } = fillBlanks(png, { surveyed, coarse: null, quarter: [0, 0] });
    expect(data[at(120, 80)]).toBeCloseTo(6, 5);
    expect(counts).toEqual({ blank: 1, surveyed: 0, bank: 0, near: 1, coarse: 0, zero: 0, photo: 0 });
  });

  it("spreads ring by ring from the edge where nothing lies behind it: a blank does not read a neighbour filled in the same ring", () => {
    // Surveyed only in the two west columns (all within BANK_RIM of the blanks): the edge's own heights
    // are carried. Column 2 reads only column 1 in the first ring, column 3 only column 2's new values.
    const png = blanked(field(), (i) => i >= 2);
    const { data } = fillBlanks(png, none());
    const j = 50;
    const first = (jj: number) => (png[at(1, jj - 1)] + png[at(1, jj)] + png[at(1, jj + 1)]) / 3;
    expect(data[at(2, j)]).toBeCloseTo(first(j), 5);
    expect(data[at(3, j)]).toBeCloseTo((first(j - 1) + first(j) + first(j + 1)) / 3, 5);
  });

  it("reaches BLANK_REACH pixels from the survey, past it takes DEM10B's quarter, and 0 where that is blank", () => {
    // Surveyed only along the west edge (3 m); DEM10B (z14) holds its column number, blank in its top row.
    const png = blanked(new Float32Array(SIZE * SIZE).fill(3), (i) => i > 0);
    const coarse = Float32Array.from({ length: SIZE * SIZE }, (_, k) => (k < SIZE ? Number.NaN : k % SIZE));
    const { data, counts } = fillBlanks(png, { surveyed: null, coarse, quarter: [1, 0] });
    expect(data[at(BLANK_REACH, 50)]).toBeCloseTo(3, 5);
    expect(data[at(BLANK_REACH + 1, 50)]).toBe(128 + ((BLANK_REACH + 1) >> 1));
    expect(data[at(255, 255)]).toBe(128 + (255 >> 1));
    // The quarter's top row is DEM10B's row 0, blank there: sea level.
    expect(data[at(200, 0)]).toBe(0);
    expect(data[at(200, 1)]).toBe(0);
    expect(data[at(200, 2)]).toBe(128 + 100);
    expect(counts.near).toBe(BLANK_REACH * SIZE);
    expect(counts.zero).toBe(2 * (SIZE - 1 - BLANK_REACH));
    expect(counts.coarse).toBe((SIZE - 2) * (SIZE - 1 - BLANK_REACH));
    expect(counts.blank).toBe(counts.near + counts.coarse + counts.zero);
  });

  it("comes back bit for bit, and smooths to the same ground, for a tile with no blank", () => {
    const png = field();
    const sources: BlankSources = {
      surveyed: new Float32Array(SIZE * SIZE).fill(42),
      coarse: new Float32Array(SIZE * SIZE).fill(17),
      quarter: [1, 0],
    };
    const { data, counts } = fillBlanks(png, sources);
    expect(bits(data)).toEqual(bits(png));
    expect(bits(smoothGround(data))).toEqual(bits(smoothGround(png)));
    expect(counts).toEqual({ blank: 0, surveyed: 0, bank: 0, near: 0, coarse: 0, zero: 0, photo: 0 });
  });
});

describe("the survey a pier's foot reaches down to where the fill or the water's edge lifts the ground (FilledTile.bed, footGround, cornerFoot)", () => {
  it("is the text edition's value at a blank (the water's surface or land), sea level where both editions are blank, the PNG's own at the water's edge", () => {
    // A 4 m bank with a channel 9 pixels wide, blank in the PNG. The text edition reads the river's
    // surface (−0.5 m) in rows 0–99, land within SURFACE_DROP of the bank in rows 100–199, nothing below.
    const png = blanked(new Float32Array(SIZE * SIZE).fill(4), (i) => i >= 100 && i < 109);
    const landBeside = 4 - SURFACE_DROP + 0.01;
    const surveyed = Float32Array.from({ length: SIZE * SIZE }, (_, k) => {
      const j = Math.floor(k / SIZE);
      return j < 100 ? -0.5 : j < 200 ? landBeside : Number.NaN;
    });
    const { data, bed } = fillBlanks(png, { surveyed, coarse: null, quarter: [0, 0] });
    expect(data[at(104, 50)]).toBeCloseTo(4, 5);
    expect(bed[at(104, 50)]).toBe(surveyed[at(104, 50)]);
    expect(bed[at(104, 150)]).toBe(surveyed[at(104, 150)]);
    expect(data[at(104, 230)]).toBeCloseTo(4, 5);
    expect(bed[at(104, 230)]).toBe(0);
    // The banks within BANK_RIM of the channel keep their own survey; behind them, none.
    expect(bed[at(100 - BANK_RIM, 50)]).toBe(4);
    expect(bed[at(108 + BANK_RIM, 230)]).toBe(4);
    expect(bed[at(99 - BANK_RIM, 50)]).toBeNaN();
  });

  it("is none at the blanks of a tile whose text edition could not be read, and where DEM10B or 0 fills; mid-river it is the surveyed surface", () => {
    const channel = blanked(new Float32Array(SIZE * SIZE).fill(4), (i) => i >= 100 && i < 109);
    const lost = fillBlanks(channel, none()).bed;
    expect(lost[at(104, 50)]).toBeNaN();
    expect(lost[at(99, 50)]).toBe(4);
    // Banks only at the west and east edges: mid-river takes the text edition's surface itself.
    const wide = blanked(new Float32Array(SIZE * SIZE).fill(4), (i) => i > 0 && i < SIZE - 1);
    const surveyed = new Float32Array(SIZE * SIZE).fill(0.15);
    const { bed } = fillBlanks(wide, { surveyed, coarse: null, quarter: [0, 0] });
    expect(bed[at(BLANK_REACH, 10)]).toBe(surveyed[0]);
    expect(bed[at(128, 10)]).toBe(surveyed[0]);
    // Surveyed only along the west edge, a text edition blank there: DEM10B past the reach, then 0.
    const edge = blanked(new Float32Array(SIZE * SIZE).fill(3), (i) => i > 0);
    const coarse = Float32Array.from({ length: SIZE * SIZE }, (_, k) => (k < SIZE ? Number.NaN : 9));
    const text = new Float32Array(SIZE * SIZE).fill(Number.NaN);
    const far = fillBlanks(edge, { surveyed: text, coarse, quarter: [0, 0] });
    expect(far.bed[at(BLANK_REACH, 50)]).toBe(0);
    expect(far.data[at(200, 50)]).toBe(9);
    expect(far.bed[at(200, 50)]).toBeNaN();
    expect(far.data[at(200, 0)]).toBe(0);
    expect(far.bed[at(200, 0)]).toBeNaN();
  });

  it("is none anywhere in a tile with no blank", () => {
    const sources: BlankSources = {
      surveyed: new Float32Array(SIZE * SIZE).fill(1),
      coarse: null,
      quarter: [0, 0],
    };
    expect(fillBlanks(field(), sources).bed.every((v) => Number.isNaN(v))).toBe(true);
  });

  it("footGround takes the bed where it lies under the ground drawn there and the ground everywhere else", () => {
    const ground = field();
    const bed = new Float32Array(SIZE * SIZE).fill(Number.NaN);
    bed[at(10, 10)] = -0.5;
    bed[at(20, 20)] = 99;
    const foot = footGround(ground, bed);
    expect(foot[at(10, 10)]).toBe(-0.5);
    expect(foot[at(20, 20)]).toBe(ground[at(20, 20)]);
    bed[at(10, 10)] = Number.NaN;
    bed[at(20, 20)] = Number.NaN;
    expect(bits(foot.map((v, k) => (k === at(10, 10) ? ground[k] : v)))).toEqual(bits(ground));
  });

  it("cornerFoot stands a pier on the lowest foot of its four pixels where one has a bed, else on the ground bilinear", () => {
    // A pier a quarter of a pixel from three bank pixels (5.5 m) and the water's (bed −0.58 m).
    const ground = [5.5, 5.5, 5.5, 5.4] as const;
    const wet = [5.5, 5.5, 5.5, -0.58] as const;
    expect(cornerFoot(ground, wet, 0.25, 0.25)).toBe(-0.58);
    const drawn = (5.5 * 0.75 + 5.5 * 0.25) * 0.75 + (5.5 * 0.75 + 5.4 * 0.25) * 0.25;
    expect(cornerFoot(ground, ground, 0.25, 0.25)).toBe(drawn);
    // A foot is never above the ground drawn there.
    expect(cornerFoot([1, 1, 1, 1], [0.5, 9, 9, 9], 0.5, 0.5)).toBe(0.5);
    expect(cornerFoot([1, 1, 1, 1], [1, 1, 1, 1], 0.5, 0.5)).toBe(1);
  });
});

/** GSI's elevation PNG encoding (src/geo/tiles.ts decodeGsiDem, inverted): RGBA, NaN as 2^23. */
function encode(tile: Float32Array): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let k = 0; k < tile.length; k++) {
    const v = tile[k];
    const isBlank = Number.isNaN(v);
    const cm = Math.round(v * 100);
    const x = isBlank ? 2 ** 23 : cm < 0 ? cm + 2 ** 24 : cm;
    rgba.set([x >> 16, (x >> 8) & 255, x & 255, 255], k * 4);
  }
  return rgba;
}
const text = (tile: Float32Array) => {
  const rows: string[] = [];
  for (let j = 0; j < SIZE; j++) {
    const cells: string[] = [];
    for (let i = 0; i < SIZE; i++) {
      const v = tile[at(i, j)];
      cells.push(Number.isNaN(v) ? "e" : v.toFixed(2));
    }
    rows.push(cells.join(","));
  }
  return rows.join("\n");
};
/** What the PNG's 0.01 m steps make of a value (the store decodes the PNG, the test compares). */
const centimetres = (tile: Float32Array) =>
  tile.map((v) => (Number.isNaN(v) ? v : Math.round(v * 100) * 0.01));

/**
 * DemStore with GSI behind stubs: the PNG editions through fetch → createImageBitmap → OffscreenCanvas
 * (the blob carries the URL, the canvas answers that URL's pixels), the text edition through fetch.
 */
function stubGsi(tiles: Map<string, Uint8ClampedArray | string | Error>): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    const tile = tiles.get(url);
    if (tile instanceof Error) throw tile;
    if (tile === undefined) return new Response(null, { status: 404 });
    return new Response(typeof tile === "string" ? tile : url);
  });
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => ({ url: await blob.text(), close() {} }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      private url = "";
      getContext() {
        return {
          drawImage: (bitmap: { url: string }) => (this.url = bitmap.url),
          getImageData: () => ({ data: tiles.get(this.url) as Uint8ClampedArray }),
        };
      }
    },
  );
  // No Worker in Node: DemCompute runs the same filters on the page, a frame at a time.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    queueMicrotask(() => callback(performance.now()));
    return 1;
  });
  return asked;
}

describe("DemStore fills a tile's blanks before smoothing it", () => {
  afterEach(() => vi.unstubAllGlobals());
  const [x, y] = [29105, 12902];
  const z = TERRAIN_ZOOM;
  const src = centimetres(field());
  const png = blanked(src, (i, j) => i >= 70 && i < 80 && j >= 195 && j < 210);
  // Land just under the PNG's in the west columns, the river's surface 1.25 m under it east of them,
  // and blank in the south-east corner.
  const survey = blanked(
    src.map((v, k) => v - (k % SIZE < 73 ? 0.1 : 1.25)),
    (i, j) => i >= 76 && j >= 205,
  );
  const coarse = new Float32Array(SIZE * SIZE).fill(10.4);
  const quarter = [x & 1, y & 1] as const;

  it("from the text edition's land, the banks under its water, the neighbours where it is blank, and logs where each came from", async () => {
    const asked = stubGsi(
      new Map<string, Uint8ClampedArray | string | Error>([
        [GSI.dem5a(z, x, y), encode(png)],
        [GSI.dem5aText(z, x, y), text(survey)],
        [GSI.dem10(z - 1, x >> 1, y >> 1), encode(coarse)],
      ]),
    );
    const lines: Array<Record<string, unknown>> = [];
    const stop = onLogLine((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
    const tile = await new DemStore(new Geoid(null)).load(x, y);
    stop();
    const expected = fillBlanks(png, { surveyed: parseDemText(text(survey)), coarse, quarter });
    expect(bits(tile)).toEqual(bits(smoothGround(expected.data)));
    expect(expected.counts.surveyed).toBeGreaterThan(0);
    expect(expected.counts.bank).toBeGreaterThan(0);
    expect(expected.counts.near).toBeGreaterThan(0);
    expect(asked).toContain(GSI.dem5aText(z, x, y));
    const filled = lines.find((l) => l.event === "dem_blanks_filled");
    expect(filled).toMatchObject({ key: `${x}/${y}`, pixels: expected.counts, hasText: true });
  });

  it("from the surveyed neighbours when the text edition cannot be read", async () => {
    stubGsi(
      new Map<string, Uint8ClampedArray | string | Error>([
        [GSI.dem5a(z, x, y), encode(png)],
        [GSI.dem5aText(z, x, y), new Error("network")],
        [GSI.dem10(z - 1, x >> 1, y >> 1), encode(coarse)],
      ]),
    );
    const tile = await new DemStore(new Geoid(null)).load(x, y);
    const expected = fillBlanks(png, { surveyed: null, coarse, quarter });
    expect(expected.counts.near).toBe(expected.counts.blank);
    expect(bits(tile)).toEqual(bits(smoothGround(expected.data)));
  });

  it("forgets a text edition it could not read (warning with the tile), and asks again next time", async () => {
    const tiles = new Map<string, Uint8ClampedArray | string | Error>([
      [GSI.dem5aText(z, x, y), new Error("network")],
    ]);
    const asked = stubGsi(tiles);
    const lines: Array<Record<string, unknown>> = [];
    const stop = onLogLine((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
    const store = new DemStore(new Geoid(null));
    expect(await store.loadSurveyed(x, y)).toBeNull();
    tiles.set(GSI.dem5aText(z, x, y), text(survey));
    expect(await store.loadSurveyed(x, y)).toEqual(parseDemText(text(survey)));
    stop();
    expect(asked.filter((u) => u === GSI.dem5aText(z, x, y))).toHaveLength(2);
    expect(lines.find((l) => l.event === "dem_text_failed")).toMatchObject({ key: `${x}/${y}` });
  });

  it("remembers that GSI has no text edition of a tile (404), without a warning", async () => {
    const asked = stubGsi(new Map());
    const lines: Array<Record<string, unknown>> = [];
    const stop = onLogLine((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
    const store = new DemStore(new Geoid(null));
    expect(await store.loadSurveyed(x, y)).toBeNull();
    expect(await store.loadSurveyed(x, y)).toBeNull();
    stop();
    expect(asked).toEqual([GSI.dem5aText(z, x, y)]);
    expect(lines.some((l) => l.event === "dem_text_failed")).toBe(false);
  });

  it("asks for neither the text edition nor DEM10B for a tile with no blank, and smooths it as it came", async () => {
    const asked = stubGsi(
      new Map<string, Uint8ClampedArray | string | Error>([[GSI.dem5a(z, x, y), encode(src)]]),
    );
    const tile = await new DemStore(new Geoid(null)).load(x, y);
    expect(asked).toEqual([GSI.dem5a(z, x, y)]);
    expect(bits(tile)).toEqual(bits(smoothGround(src)));
  });
});
