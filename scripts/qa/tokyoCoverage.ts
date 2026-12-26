// A QA statistic only. No Google coordinates, panorama identifiers or images are retained.
import { pathToFileURL } from "node:url";
import { LocalFrame } from "../../src/geo/frame.ts";
import { readKey, outdoor } from "./streetViewCoverage.ts";
import { readStations, bearing, elevation, spread, type Station } from "./tokyoViews.ts";

function distribution(values: number[]) {
  const none = !values.length;
  if (none) return null;
  values.sort((a, b) => a - b);
  const percentile = (p: number) => Math.round(values[Math.ceil(p * values.length) - 1] * 100) / 100;
  return { median: percentile(0.5), p90: percentile(0.9), max: percentile(1) };
}
export async function compareCameras(sites: Station[], key: string, request: typeof fetch) {
  const distance: number[] = [],
    yaw: number[] = [],
    pitch: number[] = [];
  let undefinedYaw = 0;
  const queue = sites.values();
  let stopped = false;
  async function compare() {
    for (const { eye, target, rise } of queue) {
      if (stopped) return;
      const frame = new LocalFrame(eye.lat, eye.lon, 0);
      const aim = frame.toLocal(target.lat, target.lon, 0);
      await outdoor([eye.lat, eye.lon].join(","), key, request, (point) => {
        const valid = point && Number.isFinite(point.lat) && Number.isFinite(point.lng);
        if (!valid) throw new Error("Missing or invalid outdoor metadata");
        const offset = frame.toLocal(point.lat, point.lng, 0);
        const dx = aim.x - offset.x,
          dz = aim.z - offset.z;
        const range = Math.hypot(dx, dz);
        distance.push(Math.hypot(offset.x, offset.z));
        // Bearing is singular if the pano is at the target.
        const atTarget = range < 0.1;
        if (atTarget) undefinedYaw++;
        else yaw.push(spread(bearing(aim.x, aim.z), bearing(dx, dz)));
        pitch.push(Math.abs(elevation(rise, Math.hypot(aim.x, aim.z)) - elevation(rise, range)));
      });
    }
  }
  // Both workers share an iterator. Don't let a second request drain the
  // remaining queue after a failed credential or quota check.
  const worker = () =>
    compare().catch((error: unknown) => {
      stopped = true;
      throw error;
    });
  await Promise.all([worker(), worker()]);
  return {
    sites: sites.length,
    available: distance.length,
    missing: sites.length - distance.length,
    offsetM: distribution(distance),
    headingDifferenceDeg: distribution(yaw),
    pitchDifferenceDeg: distribution(pitch),
    undefinedYaw,
    headingOver10: yaw.filter((d) => d > 10).length,
    pitchOver5: pitch.filter((d) => d > 5).length,
  };
}
const main = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (main) process.stdout.write(JSON.stringify(await compareCameras(readStations(), readKey(), fetch)) + "\n");
