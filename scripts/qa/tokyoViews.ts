// Camera stations come only from the same public roads and footprints as the game.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LocalFrame } from "../../src/geo/frame.ts";
import { Vector3 } from "../../src/gpu/math.ts";
import { RoadTiles } from "../../src/world/roadTiles.ts";
import type { RoadLine } from "../../src/world/roads.ts";
import { parseViewTable } from "./viewTable.ts";

export const TOKYO_DIR = join(import.meta.dirname, "../../.qa/tokyo500");
export const TOKYO_TABLES = ["tokyo-west", "tokyo-east"] as const;
export const COUNT = 500;
const EYE = 2.5;
const RADIUS = 455;
const DEG = Math.PI / 180;
type XZ = { x: number; z: number };
type Position = { lat: number; lon: number };
export type Footprint = {
  key: string;
  type?: string;
  origin: [number, number, number];
  shape: { edges: number[]; area: number };
  facts: { tallM: number };
};
type Wall = { a: XZ; b: XZ; length: number; building: Footprint };
type Hit = XZ & { d: number; wall: Wall; score: number };
const distance = (a: XZ, b: XZ) => Math.hypot(a.x - b.x, a.z - b.z);
const short = (x: number) => Number(x.toFixed(7));
export const bearing = (x: number, z: number) => (Math.atan2(x, -z) / DEG + 360) % 360;
export const elevation = (rise: number, range: number) => Math.atan2(rise, range) / DEG;
export const spread = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
export type Station = {
  id: string;
  sector: string;
  start: [number, number];
  eye: Position;
  target: Position;
  rise: number;
  range: number;
  building: string;
  height: number;
  heading: number;
  pitch: number;
};
function wallsOf(buildings: Footprint[]) {
  const walls: Wall[] = [];
  for (const building of buildings) {
    const { edges } = building.shape;
    for (let i = 0; i + 3 < edges.length; i += 4) {
      const a = { x: edges[i], z: edges[i + 1] },
        b = { x: edges[i + 2], z: edges[i + 3] };
      walls.push({ a, b, length: distance(a, b), building });
    }
  }
  return walls;
}

// Test the full wall segments, including walls too small to be good subjects.
export function sight(eye: XZ, walls: Wall[], direction: number): Hit | undefined {
  const dx = Math.sin(direction),
    dz = -Math.cos(direction);
  let limit = 94,
    hit: Hit | undefined;
  for (const wall of walls) {
    const { a, b, length, building } = wall;
    const wx = b.x - a.x,
      wz = b.z - a.z,
      rx = a.x - eye.x,
      rz = a.z - eye.z;
    const det = dx * wz - dz * wx;
    const parallel = Math.abs(det) < 1e-7;
    if (parallel) continue;
    const d = (rx * wz - rz * wx) / det,
      f = (rx * dz - rz * dx) / det;
    const missed = d < 0 || d >= limit || f < 0 || f > 1;
    if (missed) continue;
    limit = d;
    const suitable = d >= 9 && length > 2.3 && building.shape.area >= 50 && building.facts.tallM >= 4;
    const incidence = Math.abs(det) / length;
    const score = 1.8 * incidence + Math.min(1, length / 14) + Math.min(f, 1 - f) - Math.abs(d - 30) * 0.018;
    hit = suitable ? { x: eye.x + d * dx, z: eye.z + d * dz, d, wall, score } : undefined;
  }
  return hit;
}
function outside(eye: XZ, walls: Wall[]) {
  const inside = new Set<string>();
  for (const { a, b, building } of walls) {
    const intersects =
      a.z > eye.z !== b.z > eye.z && eye.x < a.x + ((eye.z - a.z) * (b.x - a.x)) / (b.z - a.z);
    if (!intersects) continue;
    if (inside.has(building.key)) inside.delete(building.key);
    else inside.add(building.key);
  }
  return !inside.size;
}

function roadSamples(roads: RoadLine[], frame: LocalFrame, centre: XZ) {
  const samples: XZ[] = [];
  for (const road of roads) {
    const skip = road.bridge || road.tunnel || road.level || road.width < 4;
    if (skip) continue;
    const p = road.coords;
    for (let i = 2; i < p.length; i += 2) {
      const a = frame.toLocal(p[i - 1], p[i - 2], 40),
        b = frame.toLocal(p[i + 1], p[i], 40);
      const n = Math.ceil(distance(a, b) / 3.6);
      for (let k = 0; k < n; k++) {
        const eye = a.clone().lerp(b, (k + 0.5) / n);
        const inRange = distance(eye, centre) <= RADIUS;
        if (inRange) samples.push({ x: eye.x, z: eye.z });
      }
    }
  }
  return samples;
}

export function survey(buildings: Footprint[], roads: RoadLine[], count = COUNT): Station[] {
  const frame = new LocalFrame(...buildings[0].origin);
  const centre = frame.toLocal(35.681236, 139.767125, 40);
  const geo = ({ x, z }: XZ): Position => {
    const { lat, lon } = frame.toGeodetic(new Vector3(x, 0, z));
    return { lat: short(lat), lon: short(lon) };
  };
  const walls = wallsOf(buildings.filter((b) => !b.type?.includes("無壁舎")));
  const candidates = roadSamples(roads, frame, centre).map((eye) => ({ eye, nearest: Infinity }));
  const selected: Station[] = [];
  const visited = new Map<string, number>();
  // Farthest-point sampling gives side streets space without repeating a camera at a junction.
  while (selected.length < count) {
    const next = candidates.reduce((best, c) => (c.nearest > best.nearest ? c : best));
    const exhausted = next.nearest < 6;
    if (exhausted) throw new Error("Not enough separated ground-level viewpoints");
    next.nearest = -1;
    const { eye } = next;
    const buried = !outside(eye, walls);
    if (buried) continue;
    const local = walls.filter(({ a, b, length }) => distance(a, eye) < 94 + length || distance(b, eye) < 94);
    const choices: Hit[] = [];
    for (let k = 0; k < 36; k++) {
      const hit = sight(eye, local, (10 * k + selected.length * 137.508) * DEG);
      if (hit) choices.push(hit);
    }
    const score = (h: Hit) => h.score - 2.7 * Math.log1p(visited.get(h.wall.building.key) ?? 0);
    const aim = choices.toSorted((a, b) => score(b) - score(a))[0];
    if (!aim) continue;
    const { key, facts } = aim.wall.building;
    visited.set(key, 1 + (visited.get(key) ?? 0));
    const rise = Math.min(facts.tallM * 0.28, aim.d * 0.31, 14);
    const col = Math.round((eye.x - centre.x) / 320),
      row = Math.round((eye.z - centre.z) / 320);
    const start = geo({ x: centre.x + col * 320, z: centre.z + row * 320 });
    selected.push({
      id: "p" + String(1 + selected.length).padStart(3, "0"),
      sector: "s" + (col + 1) + (row + 1),
      eye: geo(eye),
      target: geo(aim),
      start: [start.lat, start.lon],
      rise,
      range: aim.d,
      heading: bearing(aim.x - eye.x, aim.z - eye.z),
      pitch: elevation(rise, aim.d),
      height: facts.tallM,
      building: key,
    });
    for (const c of candidates) c.nearest = Math.min(c.nearest, distance(eye, c.eye));
  }
  return selected;
}
export function tableFor(name: (typeof TOKYO_TABLES)[number], sites: Station[]) {
  const sectors = new Map<string, Station[]>();
  for (const site of sites) {
    const group = sectors.get(site.sector) ?? [];
    group.push(site);
    sectors.set(site.sector, group);
  }
  return parseViewTable({
    name,
    description: "東京駅周辺の道路から実際の建物外周を向く。地上2.5m、北から時計回り。",
    defaults: {
      moment: "2026-12-19T11:00:00+09:00",
      time: "day",
      weather: "clear",
      seed: 20261219,
      quietS: 0.65,
      hide: ["traffic", "pedestrians"],
      width: 1152,
      height: 648,
      fov: 54,
    },
    sessions: [...sectors]
      .toSorted(([a], [b]) => Number(b.endsWith("1")) - Number(a.endsWith("1")) || b.localeCompare(a))
      .filter(([id]) => (id[1] === "0" || id === "s10" || id === "s11") === (name === "tokyo-west"))
      .map(([id, group]) => ({
        id,
        start: group[0].start,
        views: group
          .toSorted((a, b) => a.heading - b.heading)
          .map((site) => ({
            id: site.id,
            camera: "free",
            eye: { ...site.eye, h: EYE },
            lookAt: { ...site.target, h: EYE + site.rise },
            note: site.building,
          })),
      })),
  });
}
export function readStations(): Station[] {
  const rows: Station[] = JSON.parse(readFileSync(join(TOKYO_DIR, "sites.json"), "utf8"));
  const valid =
    rows.length === COUNT && new Set(rows.map((p) => [p.eye.lat, p.eye.lon].join(","))).size === COUNT;
  if (!valid) throw new Error("Expected 500 distinct locations");
  return rows;
}
const main = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (main) {
  mkdirSync(TOKYO_DIR, { recursive: true });
  const records = JSON.parse(readFileSync(join(TOKYO_DIR, "../tokyo-geometry/facades.json"), "utf8"));
  const roads = await new RoadTiles().around(35.681236, 139.767125);
  const sites = survey(records, roads);
  const tables = TOKYO_TABLES.map((name) => tableFor(name, sites));
  writeFileSync(join(TOKYO_DIR, "sites.json"), JSON.stringify(sites, null, 2) + "\n");
  process.stdout.write(
    JSON.stringify({
      sites: sites.length,
      buildings: new Set(sites.map((s) => s.building)).size,
      groups: tables.flatMap((t) => t.sessions.map((s) => [s.id, s.views.length])),
    }) + "\n",
  );
}
