import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { cityGrid, anchorCity } from "../src/world/cityOrigin";
import { planFronts } from "../src/world/facadeRelief";
import { usageCode, zoneCode } from "../src/world/districtRules";

const corner = new LocalFrame(35.610069, 140.116925, 11);
const street = new LocalFrame(35.611227, 140.11844, 11);

function identity(from: LocalFrame) {
  const change = from.transformFrom(corner);
  const point = from.toLocal(corner.origin.lat, corner.origin.lon, 11);
  anchorCity(from, 576);
  const grid = cityGrid(point.y + 2.5);
  const edge = [0, 0, 18, 0, 18, 0, 18, 10, 18, 10, 0, 10, 0, 10, 0, 0];
  const e = change.elements;
  const edges = edge.map((_, i) => {
    const x = edge[i & ~1],
      z = edge[i | 1];
    return i % 2 === 0 ? x * e[0] + z * e[8] + point.x : x * e[2] + z * e[10] + point.z;
  });
  const fronts = planFronts(
    {
      shape: { id: 7, edges, base: point.y, y: point.y + 21, area: 180 },
      facts: { usage: usageCode("店舗等併用住宅"), zone: zoneCode("商業地域"), storeys: 6, tallM: 21 },
      seed: 214,
    },
    grid,
  );
  return fronts
    .flatMap((f) => f.panels!.map((p) => [p.face, ((p.unit % 90) + 90) % 90, p.tint, p.layer]))
    .toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
}
describe("shop addresses after moving the local origin", () => {
  it("keeps the same trades around all four corners when a session starts on a different street", () => {
    const day = identity(street),
      night = identity(corner);
    expect(day.length).toBeGreaterThanOrEqual(6);
    expect(day).toEqual(night);
  });
});
