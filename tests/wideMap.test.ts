import { describe, expect, it } from "vitest";
import { actionFor, keyFor } from "../src/game/input";
import { toScreen, type View } from "../src/game/tileMap";
import { spotAt, spotsAtZoom, type WideSpot } from "../src/game/wideMap";

const spot = (name: string, lat: number, lon: number, minZoom: number): WideSpot => ({
  name,
  kind: "test",
  lat,
  lon,
  color: "#000",
  r: 4,
  minZoom,
});

describe("広域地図", () => {
  const station = spot("東京", 35.68124, 139.76712, 12);
  const cafe = spot("喫茶店", 35.6813, 139.7672, 15);
  const tower = spot("東京タワー", 35.65858, 139.74543, 10);
  const spots = [station, cafe, tower];

  it("draws the open-data spots only once zoomed in, the landmarks from the widest view", () => {
    expect(spotsAtZoom(spots, 10)).toEqual([tower]);
    expect(spotsAtZoom(spots, 13)).toEqual([station, tower]);
    expect(spotsAtZoom(spots, 15)).toEqual(spots);
  });

  it("picks on a tap only a dot that is drawn at the zoom", () => {
    const far: View = { lat: 35.68, lon: 139.76, zoom: 13, w: 800, h: 600 };
    const at = toScreen(far, cafe.lat, cafe.lon);
    // The café is not drawn at z13: the station beside it is picked.
    expect(spotAt(far, spots, at.x, at.y)).toBe(station);
    const near: View = { ...far, lat: cafe.lat, lon: cafe.lon, zoom: 18 };
    const close = toScreen(near, cafe.lat, cafe.lon);
    expect(spotAt(near, spots, close.x, close.y)).toBe(cafe);
    // Nowhere near a dot: nothing.
    expect(spotAt(far, spots, 5, 5)).toBeNull();
  });

  it("opens with Shift+O, the small map's key, in both layouts", () => {
    for (const layout of ["wasd", "ccd"] as const) {
      expect(actionFor(layout, "KeyO", true, false)).toBe("wideMap");
      expect(actionFor(layout, "KeyO", false, false)).toBe("minimap");
      expect(keyFor(layout, "wideMap")).toBe("Shift+O");
    }
  });
});
