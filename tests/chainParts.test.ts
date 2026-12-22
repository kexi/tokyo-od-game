import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cellUv } from "../src/world/chainGeometry";
import { bandRuns, type ChainParts, dice, PART_NODES, writePlace } from "../src/world/chainParts";
import { CHAIN_IDS, CHAIN_SHEET, type ChainSpot } from "../src/world/chainSpotsData";
import { canopyParts, type BoxPart, poleParts } from "../src/world/chainSpotsPlan";

const spot = (chain: ChainSpot["chain"], lat = 35.68, lon = 139.76): ChainSpot => ({
  chain,
  lat,
  lon,
  outline: null,
});

/** Stand-ins for the glb: each node one triangle on the sheet, a unit wide, and one of worn stuff. */
const models: ChainParts = new Map(
  PART_NODES.map((name) => {
    const face = {
      pos: [-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0],
      nor: [0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 1, 1, 1, 0.5, 0],
      idx: [0, 1, 2],
      colour: [1, 1, 1] as [number, number, number],
    };
    return [
      name,
      [
        { ...face, mat: name === "Window" ? "Pane" : "Band", isWorn: false },
        { ...face, mat: "WornPost", isWorn: true },
      ],
    ];
  }),
);

describe("the chains' models", () => {
  const file = readFileSync(new URL("../public/models/chain_parts.glb", import.meta.url));
  const json = JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12)));

  it("have every node the game asks for, and no picture of their own", () => {
    const names = (json.nodes as { name: string }[]).map((n) => n.name);
    for (const name of PART_NODES) expect(names).toContain(name);
    expect(json.images ?? []).toHaveLength(0);
  });

  it("lie on cells that neither meet each other nor the chains' rows", () => {
    const { art, panel, white, width, row } = CHAIN_SHEET;
    const cells = Object.values(art);
    for (const c of cells) {
      expect(c.x).toBeGreaterThanOrEqual(panel.x + panel.w);
      expect(c.x + c.w).toBeLessThanOrEqual(width);
      expect(c.y + c.h).toBeLessThanOrEqual(row * CHAIN_IDS.length);
      for (const o of [...cells, white]) {
        const isApart = o.x >= c.x + c.w || c.x >= o.x + o.w || o.y >= c.y + c.h || c.y >= o.y + o.h;
        expect(o === c || isApart).toBe(true);
      }
    }
  });
});

describe("a lit box's picture", () => {
  it.each([3.5, 5, 6.5, 8, 10, 22])("covers a box %d m long, end to end", (wide) => {
    const runs = bandRuns(wide, 0.85);
    expect(runs[0].from).toBeCloseTo(-wide / 2);
    expect(runs.at(-1)!.to).toBeCloseTo(wide / 2);
    for (let i = 1; i < runs.length; i++) expect(runs[i].from).toBeCloseTo(runs[i - 1].to);
    for (const { u } of runs) {
      expect(u[0]).toBeGreaterThanOrEqual(0);
      expect(u[1]).toBeLessThanOrEqual(1);
    }
  });

  it("keeps the lettering in shape: a tenth pressed at most", () => {
    for (let wide = 3.5; wide <= 22; wide += 0.5)
      for (const { from, to, u } of bandRuns(wide, 0.85).filter((r) => r.u[1] - r.u[0] > 0.1)) {
        const drawn = (to - from) / (u[1] - u[0]) / (0.85 * 8);
        expect(drawn).toBeGreaterThan(0.89);
        expect(drawn).toBeLessThan(1.01);
      }
  });
});

describe("a place from the models", () => {
  const front: BoxPart = {
    x: 5,
    y: 2,
    z: -3,
    w: 7.5,
    h: 2.53,
    d: 0.04,
    fx: 0,
    fz: 1,
    colour: 0,
    front: "strip",
    glow: 1,
    role: "window",
  };
  const bounds = (pos: Float32Array, axis: number) => {
    const v = Array.from(pos).filter((_, i) => i % 3 === axis);
    return [Math.min(...v), Math.max(...v)];
  };

  it("is the same whenever it is written, and another store of the chain is another shop", () => {
    const a = writePlace([front], spot("conv_blue"), models);
    expect(writePlace([front], spot("conv_blue"), models)).toEqual(a);
    const others = [1, 2, 3, 4].map((k) => writePlace([front], spot("conv_blue", 35.68 + k / 1000), models));
    expect(others.some((o) => !o.sheet.uvs.every((v, i) => v === a.sheet.uvs[i]))).toBe(true);
  });

  it("stands on the street side of its box and keeps to its width", () => {
    const { sheet, worn } = writePlace([front], spot("conv_blue"), models);
    const [x0, x1] = bounds(worn.pos, 0);
    expect(x0).toBeGreaterThanOrEqual(5 - 3.75 - 1e-6);
    expect(x1).toBeLessThanOrEqual(5 + 3.75 + 1e-6);
    // Three numbers each of place and way, two of the picture, one each of the light and the gloss.
    const count = sheet.glow.length;
    expect([sheet.pos, sheet.nor, sheet.col].map((a) => a.length)).toEqual([count * 3, count * 3, count * 3]);
    expect(Math.max(...sheet.idx)).toBeLessThan(count);
  });

  it("shows a chain's own band round its canopy and nothing of its neighbours' rows", () => {
    const parts = canopyParts("fuel_blue", { x: 0, z: 0, tx: 1, tz: 0, length: 14, depth: 9 }, 0);
    const { sheet } = writePlace([parts[0]], spot("fuel_blue"), models);
    const [u0, v0, u1, v1] = cellUv("band", CHAIN_IDS.indexOf("fuel_blue"));
    for (let i = 0; i < sheet.uvs.length; i += 2) {
      const [u, v] = [sheet.uvs[i], sheet.uvs[i + 1]];
      const isBand = u >= u0 - 1e-6 && u <= u1 + 1e-6 && v >= v0 - 1e-6 && v <= v1 + 1e-6;
      const isPlain = u > 0.93 && v > 0.93;
      expect(isBand || isPlain).toBe(true);
    }
  });

  it("draws a pole sign once, not its face and its panel again", () => {
    const parts = poleParts("park_yellow", 0, 0, 0, 1, 0, "park");
    const { worn } = writePlace(parts, spot("park_yellow"), models);
    // One stand-in triangle for the sign, one for the pay machine.
    expect(worn.idx).toHaveLength(6);
  });

  it("rolls numbers from 0 to 1", () => {
    const roll = dice({ lat: 35.68, lon: 139.76 });
    for (let i = 0; i < 200; i++) {
      const v = roll();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
