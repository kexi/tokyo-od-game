import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderCredits } from "../src/game/credits";
import {
  LEAST_HEIGHT_M,
  readSurvey,
  SAME_TREE_M,
  tilesOf,
  TREES_CSV_SHA256,
} from "../scripts/streetTreeSurvey";
import {
  decodeTrees,
  encodeTrees,
  TREE_RECORD_BYTES,
  treeTileKey,
  treeTilesAround,
  type SurveyedTree,
  type TreeMeta,
} from "../src/world/streetTreeData";
import { treeKindOf } from "../src/world/streetTreeKinds";

const ROOT = join(import.meta.dirname, "..");
const DIR = join(ROOT, "public", "data", "trees");
const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as TreeMeta;
const bytesOf = (key: string): ArrayBuffer => new Uint8Array(readFileSync(join(DIR, `${key}.bin`))).buffer;
const metres = (a: SurveyedTree, b: SurveyedTree) =>
  Math.hypot((a.lon - b.lon) * 90_430, (a.lat - b.lat) * 110_950);

describe("the tiles' format", () => {
  const tree: SurveyedTree = {
    lon: 139.72058,
    lat: 35.67244,
    species: 300,
    height: 25.4,
    spread: 10,
    girth: 2.28,
  };
  const key = treeTileKey(tree.lat, tree.lon);

  it("gives a tree back to 3 cm, with its species and its size to the step of each", () => {
    const bytes = encodeTrees(key, [tree, tree]);
    expect(bytes.byteLength).toBe(2 * TREE_RECORD_BYTES);
    const [back] = decodeTrees(key, bytes.buffer);
    expect(metres(back, tree)).toBeLessThan(0.05);
    expect(back.species).toBe(300);
    expect(back.height).toBeCloseTo(25.4, 5);
    expect(back.spread).toBeCloseTo(10, 5);
    expect(back.girth).toBeCloseTo(2.28, 5);
  });

  it("refuses a file cut short", () => {
    const bytes = encodeTrees(key, [tree]);
    expect(() => decodeTrees(key, bytes.buffer.slice(0, 7))).toThrow(/whole number/);
  });

  it("asks for the tiles under the whole road network, not only the one the player is in", () => {
    // At a z14 corner the 3 × 3 z16 tiles reach into four z14 tiles.
    const [x, y] = treeTileKey(35.67, 139.72).split("-").map(Number);
    const lon = ((x + 0.02) / 2 ** 14) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * (y + 0.02)) / 2 ** 14;
    const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
    expect(treeTilesAround(lat, lon).toSorted()).toEqual(
      [`${x - 1}-${y - 1}`, `${x - 1}-${y}`, `${x}-${y - 1}`, `${x}-${y}`].toSorted(),
    );
  });
});

describe("reading the survey (a slice of the real table)", () => {
  const { species, trees, counts } = readSurvey(
    readFileSync(join(ROOT, "tests/fixtures/street-trees.csv"), "utf8"),
  );

  it("takes the 高木 and leaves out the 中木 and what is under 2 m", () => {
    expect(counts).toMatchObject({ rows: 82, medium: 5, low: 2, outside: 0 });
    expect(trees.length + counts.doubled).toBe(82 - 5 - 2);
    expect(species).toEqual(["イチョウ", "ケヤキ"]);
    expect(Math.min(...trees.map((t) => t.height))).toBeGreaterThanOrEqual(LEAST_HEIGHT_M);
  });

  it("reads 幹周(cm) as metres, and the columns by their names", () => {
    const tall = trees.find((t) => t.lon === 139.72055 && t.lat === 35.672514);
    expect(tall).toMatchObject({ height: 26.5, spread: 10.5, girth: 2.47, species: 0 });
  });

  it("keeps the tallest of rows that stand on one another", () => {
    const row = (height: number, lon: number) =>
      `ケヤキ,高木,${height},5,100,港区,主要地方道,1,a,b,${lon},35.67`;
    const header = "樹種,区分,樹高(m),枝張(m),幹周(cm）,行政区,種別,整理番号,路線名,通称道路名,経度,緯度";
    const out = readSurvey([header, row(4, 139.7), row(9, 139.700003), row(6, 139.70002)].join("\n"));
    expect(out.counts.doubled).toBe(1);
    expect(out.trees.map((t) => t.height).toSorted((a, b) => a - b)).toEqual([6, 9]);
  });

  it("stops where a column is gone", () => {
    expect(() => readSurvey("樹種,区分\nケヤキ,高木")).toThrow(/no column/);
  });
});

describe("public/data/trees as shipped", () => {
  const all = meta.tiles.flatMap((key) => decodeTrees(key, bytesOf(key)).map((t) => ({ ...t, key })));

  it("lists exactly the tiles there are, and as many trees as they hold", () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".bin"));
    expect(files.map((f) => f.slice(0, -4)).toSorted()).toEqual(meta.tiles.toSorted());
    expect(all.length).toBe(meta.trees);
    expect(meta.trees).toBeGreaterThan(80_000);
  });

  it("has every tree in the tile it is filed under, of a species the index names", () => {
    for (const t of all) {
      // On a tile's edge the last bit may fall to the next tile.
      const isFiled =
        treeTileKey(t.lat, t.lon) === t.key || treeTileKey(t.lat - 1e-7, t.lon + 1e-7) === t.key;
      if (!isFiled) expect.fail(`${t.key}: ${t.lat}, ${t.lon}`);
      if (meta.species[t.species] === undefined) expect.fail(`no species ${t.species}`);
    }
  });

  it("has the イチョウ並木 of 外苑 (都道414号), some 60 of them 20 m and taller", () => {
    const row = all.filter(
      (t) => t.lat > 35.6724 && t.lat < 35.6752 && t.lon > 139.719 && t.lon < 139.722 && t.height >= 20,
    );
    expect(row.length).toBeGreaterThan(50);
    expect(row.every((t) => meta.species[t.species] === "イチョウ")).toBe(true);
  });

  it("gives 98 % of the trees a kind of their own in the species table", () => {
    const known = all.filter((t) => treeKindOf(meta.species[t.species]).known).length;
    expect(known / all.length).toBeGreaterThan(0.98);
  });

  it("holds no two trees on one another", () => {
    const tile = decodeTrees("14551-6452", bytesOf("14551-6452"));
    for (let i = 0; i < tile.length; i++)
      for (let j = i + 1; j < tile.length; j++)
        // Three centimetres of the format's own step.
        if (metres(tile[i], tile[j]) < SAME_TREE_M - 0.06) expect.fail(`${i} and ${j}`);
  });

  it("says where it is from and under what licence, beside the data and in the game's credits", () => {
    expect(meta.source).toMatchObject({
      publisher: "東京都・建設局",
      license: "CC BY 4.0",
      sha256: TREES_CSV_SHA256,
    });
    const licence = readFileSync(join(DIR, "LICENSE.txt"), "utf8");
    for (const part of ["都道の街路樹", "東京都・建設局", "CC BY 4.0", meta.source.url])
      expect(licence).toContain(part);
    vi.stubGlobal("location", { href: "http://localhost/" });
    const credits = renderCredits([]);
    vi.unstubAllGlobals();
    for (const part of ["都道の街路樹", "東京都・建設局", meta.source.url, "加工して作成"])
      expect(credits).toContain(part);
  });

  it("is what the script makes of the file it names (where the file has been fetched)", () => {
    const csv = join(ROOT, ".cache", "street-trees", "tokyo_gairoju.csv");
    if (!existsSync(csv)) return;
    const bytes = readFileSync(csv);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(TREES_CSV_SHA256);
    const { species, trees } = readSurvey(new TextDecoder("shift_jis").decode(bytes));
    expect(species).toEqual(meta.species);
    for (const [key, list] of tilesOf(trees))
      expect(Buffer.from(encodeTrees(key, list)).equals(readFileSync(join(DIR, `${key}.bin`))), key).toBe(
        true,
      );
  });
});
