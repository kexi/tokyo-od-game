import { describe, it, expect, vi } from "vitest";
import { bearing, elevation, spread, sight, type Station, type Footprint } from "../scripts/qa/tokyoViews";
import { compareCameras } from "../scripts/qa/tokyoCoverage";
import { cameraError, streetViewLink } from "../scripts/qa/tokyoSurvey";
const site: Station = {
  id: "p001",
  sector: "s00",
  eye: { lat: 35.68, lon: 139.76 },
  start: [35.68, 139.76],
  target: { lat: 35.6801, lon: 139.76 },
  heading: 0,
  pitch: 10,
  range: 11,
  rise: 2,
  building: "sample",
  height: 30,
};
describe("東京駅のカメラ", () => {
  it("opens the game camera in Maps using a horizontal field of view and no credentials", () => {
    const frame = { ...site.eye, heading: 358.9876, pitch: -1.2, fov: 54 };
    const url = new URL(streetViewLink(frame, { width: 1152, height: 648 }));
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/@");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api: "1",
      map_action: "pano",
      viewpoint: "35.6800000,139.7600000",
      heading: "358.9876",
      pitch: "-1.2000",
      fov: "84.3420",
    });
  });
  it("measures compass heading clockwise, pitch up and differences across north", () => {
    expect(
      [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ].map(([x, z]) => bearing(x, z)),
    ).toEqual([0, 90, 180, 270]);
    expect(spread(359, 2)).toEqual(3);
    expect(elevation(2, 2)).toBeCloseTo(45);
    const lens = {
      geo: site.eye,
      forward: { x: 0, y: Math.tan(Math.PI / 18), z: -1 },
      fovDeg: 54,
      isPlaced: true,
    };
    expect(cameraError(site, lens).yawDelta).toBeCloseTo(0);
    expect(cameraError(site, lens).pitchDelta).toBeCloseTo(0);
  });
  it("will not shoot through a wall too small to serve as a target", () => {
    const building: Footprint = {
      key: "sample",
      origin: [0, 0, 0],
      shape: { area: 150, edges: [] },
      facts: { tallM: 30 },
    };
    const wall = (z: number, length: number) => ({
      a: { x: -length / 2, z },
      b: { x: length / 2, z },
      length,
      building,
    });
    const s = { x: 0, z: 0 },
      target = wall(-28, 10),
      hidden = wall(-6, 1);
    expect(sight(s, [target], 0)?.d).toBe(28);
    expect(sight(s, [target, hidden], 0)).toBeUndefined();
    expect(sight(s, [hidden, target], 0)).toBeUndefined();
  });
  it("reports only aggregates, distinguishes misses and ignores an undefined bearing", async () => {
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ status: "OK", pano_id: "discard", location: { lat: 35.68, lng: 139.76 } }),
      )
      .mockResolvedValueOnce(Response.json({ status: "ZERO_RESULTS" }))
      .mockResolvedValueOnce(Response.json({ status: "OK", location: { lat: 35.6801, lng: 139.76 } }));
    const result = await compareCameras([site, site, site], "test", mock);
    expect(result).toMatchObject({
      sites: 3,
      available: 2,
      missing: 1,
      undefinedYaw: 1,
      headingDifferenceDeg: { max: 0 },
    });
    expect(JSON.stringify(result)).not.toMatch(/discard|139.76|35.68|key/);
  });
  it("never forwards a request or malformed metadata containing a secret", async () => {
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ status: "OK", location: { lat: "secret", lng: 0 } }));
    await expect(compareCameras([site], "secret", mock)).rejects.toThrow(/^Street View .*中止しました。$/);
  });
  it("stops both workers when one request is denied", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const mock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("refused"))
      .mockReturnValueOnce(pending)
      .mockImplementation(async () => Response.json({ status: "ZERO_RESULTS" }));
    await expect(compareCameras([site, site, site, site], "test", mock)).rejects.toThrow(/中止/);
    finish(Response.json({ status: "ZERO_RESULTS" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
