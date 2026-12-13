import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { XwMeta, XwTile } from "../src/expressway/format";
import { expresswaySpots } from "../src/game/expresswayWarp";
import { listedStart, readStart, START_ENTRANCES } from "../src/game/startPoint";

// The published decks (public/data/expressway), as the game reads them.
const DIR = join(__dirname, "../public/data/expressway");
const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as XwMeta;
const tiles = meta.tiles.map((key) => JSON.parse(readFileSync(join(DIR, `${key}.json`), "utf8")) as XwTile);
const fallback = { lat: 35.681236, lon: 139.767128, yaw: 0, label: () => "東京駅" };

describe("START_ENTRANCES: the expressway entrances on the start screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are each a warp spot of the published decks with its ramp's foot, at that foot", () => {
    const spots = expresswaySpots(tiles);
    for (const entrance of START_ENTRANCES) {
      const spot = spots.find((s) => s.name === entrance.name);
      expect(spot?.role, entrance.name).toBe("entrance");
      expect(spot?.approach, entrance.name).toBeDefined();
      expect(spot!.approach!.lat).toBeCloseTo(entrance.lat, 6);
      expect(spot!.approach!.lon).toBeCloseTo(entrance.lon, 6);
    }
  });

  it("offers every named entrance of the data", () => {
    const named = expresswaySpots(tiles).filter((s) => s.role === "entrance" && s.approach);
    expect(START_ENTRANCES.map((e) => e.name).toSorted()).toEqual(named.map((s) => s.name).toSorted());
  });

  it("reads ?start= at an entrance back as that entrance, named as its spot", () => {
    const [shiodome] = START_ENTRANCES;
    vi.stubGlobal("location", { search: `?start=${shiodome.lat},${shiodome.lon}` });
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    const start = readStart(fallback, [], START_ENTRANCES);
    expect(start.entrance).toBe("汐留入口");
    expect(start.label()).toBe("汐留入口");
    expect([start.lat, start.lon]).toEqual([shiodome.lat, shiodome.lon]);
    const listed = START_ENTRANCES.map((e) => `${e.lat},${e.lon}`);
    expect(listedStart(`${shiodome.lat},${shiodome.lon}`, listed)).toBe(listed[0]);
  });

  it("is a plain picked place with the decks off (no entrances passed)", () => {
    const [shiodome] = START_ENTRANCES;
    vi.stubGlobal("location", { search: `?start=${shiodome.lat},${shiodome.lon}` });
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    const start = readStart(fallback, []);
    expect(start.entrance).toBeUndefined();
    expect([start.lat, start.lon]).toEqual([shiodome.lat, shiodome.lon]);
  });
});
