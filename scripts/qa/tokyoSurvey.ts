import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { haversineMeters } from "../../src/geo/ellipsoid.ts";
import { isCompleteRun } from "./runRecord.ts";
import {
  bearing,
  elevation,
  spread,
  readStations,
  tableFor,
  TOKYO_DIR,
  TOKYO_TABLES,
  type Station,
} from "./tokyoViews.ts";
import { shotKeys } from "./viewTable.ts";

type Lens = {
  geo: { lat: number; lon: number };
  forward: { x: number; y: number; z: number };
  fovDeg: number;
  isPlaced: boolean;
};
type Capture = {
  shot: string;
  table: string;
  round: number;
  image: string;
  scene: { camera: Lens; weather: string };
  settled: { isSettled: boolean; quiet?: { quiet: boolean } };
  look: { moment: string };
  view: { id: string; note: string };
};
export type Table = (typeof TOKYO_TABLES)[number];
/** Maps URLs use the horizontal field of view. The game stores the vertical one. */
export function streetViewLink(
  {
    lat,
    lon,
    heading,
    pitch,
    fov,
  }: { lat: number; lon: number; heading: number; pitch: number; fov: number },
  { width, height }: { width: number; height: number },
) {
  const horizontal = (Math.atan(Math.tan((fov * Math.PI) / 360) * (width / height)) * 360) / Math.PI;
  const params = new URLSearchParams({
    api: "1",
    map_action: "pano",
    viewpoint: lat.toFixed(7) + "," + lon.toFixed(7),
    heading: heading.toFixed(4),
    pitch: pitch.toFixed(4),
    fov: Math.min(100, Math.max(10, horizontal)).toFixed(4),
  });
  return "https://www.google.com/maps/@?" + params;
}

export function cameraError(station: Station, camera: Lens) {
  const { x, y, z } = camera.forward;
  const heading = bearing(x, z),
    pitch = elevation(y, Math.hypot(x, z));
  const offset = haversineMeters(station.eye.lat, station.eye.lon, camera.geo.lat, camera.geo.lon);
  return {
    heading,
    pitch,
    offset,
    yawDelta: spread(heading, station.heading),
    pitchDelta: Math.abs(pitch - station.pitch),
  };
}
export function rounds(name: Table) {
  const dir = join(TOKYO_DIR, "../views", name);
  return (existsSync(dir) ? readdirSync(dir) : [])
    .filter((d) => /^round-\d+$/.test(d) && existsSync(join(dir, d, "run.json")))
    .toSorted();
}
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
export function checkRound(name: Table, round: number, sites: Station[]) {
  const folder = join(TOKYO_DIR, "../views", name, "round-" + String(round).padStart(2, "0"));
  const table = tableFor(name, sites);
  const expected = shotKeys(table);
  const run = json(join(folder, "run.json"));
  const invalid =
    !isCompleteRun(run, expected) ||
    run.table !== name ||
    run.round !== round ||
    run.shots.length !== expected.length;
  if (invalid) throw new Error("Incomplete camera survey " + folder);
  const eyes = new Map(sites.map((s) => [s.sector + "--" + s.id, s]));
  const rows = expected.map((key) => {
    const point = eyes.get(key)!;
    const c: Capture = json(join(folder, key + ".json"));
    const camera = c.scene.camera;
    const aligned =
      c.shot === key &&
      c.table === name &&
      c.round === round &&
      c.image === key + ".jpg" &&
      c.view.note === point.building &&
      c.view.id === point.id &&
      c.scene.weather === table.defaults.weather &&
      c.look.moment === table.defaults.moment &&
      camera.isPlaced &&
      camera.fovDeg === table.defaults.fov &&
      c.settled.isSettled &&
      c.settled.quiet?.quiet &&
      statSync(join(folder, c.image)).size > 2000;
    if (!aligned) throw new Error("Mismatched capture " + key);
    return { key, ...cameraError(point, camera) };
  });
  const metrics = [
    { name: "position", max: 0.08, unit: "m", value: Math.max(...rows.map((r) => r.offset)) },
    { name: "bearing", max: 0.1, unit: "deg", value: Math.max(...rows.map((r) => r.yawDelta)) },
    { name: "pitch", max: 0.1, unit: "deg", value: Math.max(...rows.map((r) => r.pitchDelta)) },
  ];
  const bad = metrics.some((m) => !Number.isFinite(m.value) || m.value > m.max);
  if (bad) throw new Error("Camera mismatch " + JSON.stringify(metrics));
  return { name, round, sites: rows.length, metrics, rows };
}
const main = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (main) {
  const sites = readStations();
  for (const name of TOKYO_TABLES) {
    const folders = rounds(name);
    if (!folders.length) throw new Error("No round for " + name);
    for (const folder of folders) {
      const { metrics, round, sites: count } = checkRound(name, Number(folder.slice(6)), sites);
      process.stdout.write(JSON.stringify({ name, round, count, metrics }) + "\n");
    }
  }
}
