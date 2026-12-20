// The 駅前広場 of the play regions' railway stations, for their light at night (src/world/stationLight.ts):
// OpenStreetMap's areas near a station with a plaza (amenity=bus_station, amenity=taxi, place=square,
// highway=pedestrian areas, area:highway=pedestrian, public_transport=station / railway=station
// outlines), and, where a station's bus stops cluster, their outline (the bus bays of a plaza OSM maps
// no area of, 千葉駅東口). Written to public/data/station-plazas.json (format: PlazaFile in
// src/world/stationPlazaAreas.ts), one row per line.
//
// Rules (all in stationPlazaAreas.ts, with the tests): the stations and their class are
// destinations.json's (stationTier; subway-only stops have none); an area counts within the class's
// radius of the station's point (STATION_PLAZA, the first version's circles) and is cut to it; areas
// below the street (isBelowStreet: layer < 0, levels below ground, indoor, underground, tunnels) and
// smaller than MIN_PLAZA_AREA_M2 are left out; an area near two stations is the brighter one's.
// Holes (inner rings) are dropped: the game lights each area's box (fitBox), not its rings.
//
// Why one list file and not z14 tiles like landuse and woods: a few hundred small rings (~100 kB)
// that the game wants all at once for the nearest boxes round the camera, with no async tile
// loading; regionData.ts's writeItemsFile keeps it region-aware all the same (--region <id> replaces
// that region's rows by their `at` and leaves the others' byte for byte).
//
// Reads the Kanto extract already on disk (.cache/osm/kanto-latest.osm.pbf; OSM_FILE=<path.osm.pbf>
// for another) and public/data/destinations.json. It does not download.
// Usage: pnpm exec tsx scripts/station-plazas.ts [--region <id>] (just make-station-plazas)
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expandDestinations, type DestinationFile } from "../src/game/destinations.ts";
import { log } from "../src/log.ts";
import {
  busBayOutlines,
  clipToCircle,
  isBelowStreet,
  isStationStop,
  mergeCloseAreas,
  MIN_PLAZA_AREA_M2,
  plazaKind,
  ringAreaXZ,
  STATION_PLAZA,
  stationTier,
  type FlatXZ,
  type PlazaKind,
  type PlazaRow,
  type StationTier,
} from "../src/world/stationPlazaAreas.ts";
import { joinRings, M_PER_DEG_LAT, M_PER_DEG_LON, simplify } from "./osmRings.ts";
import {
  readNodeCoords,
  readRelations,
  readReplicationTimestamp,
  readTaggedNodes,
  readWays,
  readWaysById,
} from "./osm-pbf.ts";
import { regionRun, writeItemsFile } from "./regionData.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "public", "data", "station-plazas.json");
const LICENSE_OUT = join(ROOT, "public", "data", "station-plazas.LICENSE.txt");
const DESTINATIONS = join(ROOT, "public", "data", "destinations.json");
const OSM_CACHE = join(ROOT, ".cache", "osm", "kanto-latest.osm.pbf");
const OSM_EXTRACT = "https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf";
const RUN = regionRun();
/** Points closer than this (m) to the line through their neighbours are dropped. */
const SIMPLIFY_M = 1;
/** 6 decimals: about 0.1 m. */
const round = (v: number) => Math.round(v * 1e6) / 1e6;

type Station = { name: string; lat: number; lon: number; tier: StationTier };

const isArea = (t: Record<string, string>) => plazaKind(t) !== null;

const LUX_ORDER: Record<StationTier, number> = { terminal: 3, major: 2, general: 1 };

/** A station's local metres (x east, z north) of a lon/lat point, and back. */
const toXY = (s: Station, lon: number, lat: number): [number, number] => [
  (lon - s.lon) * M_PER_DEG_LON,
  (lat - s.lat) * M_PER_DEG_LAT,
];
const toLL = (s: Station, x: number, z: number): [number, number] => [
  round(s.lon + x / M_PER_DEG_LON),
  round(s.lat + z / M_PER_DEG_LAT),
];

/** The ring's middle (mean of its points), [lon, lat]. */
function middle(ring: number[]): [number, number] {
  let [x, y] = [0, 0];
  const n = ring.length / 2;
  for (let i = 0; i < ring.length; i += 2) [x, y] = [x + ring[i], y + ring[i + 1]];
  return [round(x / n), round(y / n)];
}

/**
 * The best station's cut of a closed lon/lat ring: the brightest class whose radius reaches it, then
 * the larger cut part, then the nearer point. Null when no cut is MIN_PLAZA_AREA_M2.
 */
function cutForStation(
  ring: number[],
  stations: readonly Station[],
): { station: Station; ring: FlatXZ; area: number } | null {
  let best: { station: Station; ring: FlatXZ; area: number; d: number } | null = null;
  for (const s of stations) {
    const r = STATION_PLAZA.value[s.tier].radius;
    const xy: FlatXZ = [];
    for (let i = 0; i < ring.length; i += 2) xy.push(...toXY(s, ring[i], ring[i + 1]));
    // Quick reject by the ring's box against the circle's.
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < xy.length; i += 2)
      [minX, minZ, maxX, maxZ] = [
        Math.min(minX, xy[i]),
        Math.min(minZ, xy[i + 1]),
        Math.max(maxX, xy[i]),
        Math.max(maxZ, xy[i + 1]),
      ];
    const isFar = minX > r || maxX < -r || minZ > r || maxZ < -r;
    if (isFar) continue;
    const cut = clipToCircle(xy, 0, 0, r);
    const area = cut.length >= 6 ? ringAreaXZ(cut) : 0;
    if (area < MIN_PLAZA_AREA_M2) continue;
    const d = Math.hypot((minX + maxX) / 2, (minZ + maxZ) / 2);
    const isBetter =
      !best ||
      LUX_ORDER[s.tier] > LUX_ORDER[best.station.tier] ||
      (LUX_ORDER[s.tier] === LUX_ORDER[best.station.tier] &&
        (area > best.area + 1 || (Math.abs(area - best.area) <= 1 && d < best.d)));
    if (isBetter) best = { station: s, ring: cut, area, d };
  }
  return best;
}

const compareRows = (a: PlazaRow, b: PlazaRow) =>
  a.station.localeCompare(b.station) || a.id.localeCompare(b.id, "en", { numeric: true });

async function main(): Promise<void> {
  const started = Date.now();
  const path = process.env.OSM_FILE ?? OSM_CACHE;
  const file = new Uint8Array(await readFile(path));
  const extract = readReplicationTimestamp(file);
  const destinations = JSON.parse(await readFile(DESTINATIONS, "utf8")) as DestinationFile;
  const stations: Station[] = expandDestinations(destinations).flatMap((d) => {
    const tier = d.kind === "station" ? stationTier(d.note) : null;
    const isOurs = tier !== null && RUN.isIn(d.lon, d.lat);
    return isOurs ? [{ name: d.name, lat: d.lat, lon: d.lon, tier }] : [];
  });

  const ways = readWays(file, isArea).filter((w) => w.refs.length >= 4 && w.refs[0] === w.refs.at(-1));
  const relations = readRelations(file, (t) => t.type === "multipolygon" && isArea(t));
  const memberIds = new Set<number>();
  for (const r of relations) for (const m of r.members) if (m.type === "way") memberIds.add(m.ref);
  const members = new Map(readWaysById(file, memberIds).map((w) => [w.id, w.refs]));
  const stops = readTaggedNodes(
    file,
    (t) => t.highway === "bus_stop" || (t.public_transport === "platform" && t.bus === "yes"),
  );
  const nodeIds = new Set<number>();
  for (const w of ways) for (const id of w.refs) nodeIds.add(id);
  for (const refs of members.values()) for (const id of refs) nodeIds.add(id);
  const coords = readNodeCoords(file, nodeIds);
  const toLine = (refs: number[]): number[] | null => {
    const out: number[] = [];
    for (const id of refs) {
      const c = coords.get(id);
      if (!c) return null;
      out.push(c[0], c[1]);
    }
    return out;
  };

  // unplaced: no station's radius holds MIN_PLAZA_AREA_M2 of it (most of the region's areas, far from any station).
  const counts = { areas: 0, belowStreet: 0, small: 0, unplaced: 0, broken: 0, busBays: 0, merged: 0 };
  const rows: PlazaRow[] = [];
  const keep = (id: string, kind: PlazaKind, ring: number[]) => {
    const simple = simplify(ring, SIMPLIFY_M);
    if (!simple) {
      counts.small++;
      return;
    }
    const best = cutForStation(simple, stations);
    if (!best) {
      counts.unplaced++;
      return;
    }
    const ll: number[] = [];
    for (let i = 0; i < best.ring.length; i += 2)
      ll.push(...toLL(best.station, best.ring[i], best.ring[i + 1]));
    rows.push({ id, kind, station: best.station.name, tier: best.station.tier, at: middle(ll), ring: ll });
    counts.areas++;
  };
  for (const w of ways) {
    const kind = plazaKind(w.tags) as PlazaKind;
    if (isBelowStreet(w.tags)) {
      counts.belowStreet++;
      continue;
    }
    const ring = toLine(w.refs);
    if (!ring) {
      counts.broken++;
      continue;
    }
    keep(`way/${w.id}`, kind, ring);
  }
  for (const r of relations) {
    const kind = plazaKind(r.tags) as PlazaKind;
    if (isBelowStreet(r.tags)) {
      counts.belowStreet++;
      continue;
    }
    const outers = joinRings(
      r.members
        .filter((m) => m.type === "way" && (m.role === "outer" || m.role === ""))
        .map((m) => members.get(m.ref) ?? []),
    )
      .map(toLine)
      .filter((ring): ring is number[] => ring !== null);
    if (outers.length === 0) counts.broken++;
    outers.forEach((ring, k) =>
      keep(outers.length > 1 ? `relation/${r.id}:${k}` : `relation/${r.id}`, kind, ring),
    );
  }

  // The bus bays: each station's own stops (named after it) clustered within its radius.
  const streetStops = stops.filter((n) => !isBelowStreet(n.tags) && (n.tags.name ?? "") !== "");
  for (const s of stations) {
    const r = STATION_PLAZA.value[s.tier].radius;
    const own: FlatXZ = [];
    for (const n of streetStops) {
      const isOwn = isStationStop(n.tags.name, s.name);
      if (!isOwn) continue;
      const [x, z] = toXY(s, n.lon, n.lat);
      if (Math.hypot(x, z) <= r) own.push(x, z);
    }
    busBayOutlines(own).forEach((hull, k) => {
      const cut = clipToCircle(hull, 0, 0, r);
      if (cut.length < 6) return;
      const ll: number[] = [];
      for (let i = 0; i < cut.length; i += 2) ll.push(...toLL(s, cut[i], cut[i + 1]));
      rows.push({
        id: `bays/${s.name}/${k}`,
        kind: "bus_bays",
        station: s.name,
        tier: s.tier,
        at: middle(ll),
        ring: ll,
      });
      counts.busBays++;
    });
  }

  // A station's pieces lit as one where their box grows little (mergeCloseAreas): the shader reads
  // the nearest MAX_PLAZAS boxes, and a plaza mapped as many pieces would leave part of it dark.
  const byStation = new Map<string, PlazaRow[]>();
  for (const row of rows) byStation.set(row.station, [...(byStation.get(row.station) ?? []), row]);
  const merged: PlazaRow[] = [];
  for (const own of byStation.values()) {
    const s = stations.find((st) => st.name === own[0].station) as Station;
    const rings = own.map((row) => {
      const xy: FlatXZ = [];
      for (let i = 0; i < row.ring.length; i += 2) xy.push(...toXY(s, row.ring[i], row.ring[i + 1]));
      return xy;
    });
    for (const { members: group, ring } of mergeCloseAreas(rings)) {
      if (group.length === 1) {
        merged.push(own[group[0]]);
        continue;
      }
      const largest = group.reduce((a, b) => (ringAreaXZ(rings[b]) > ringAreaXZ(rings[a]) ? b : a));
      const ll: number[] = [];
      for (let i = 0; i < ring.length; i += 2) ll.push(...toLL(s, ring[i], ring[i + 1]));
      merged.push({
        id: group.map((m) => own[m].id).join("+"),
        kind: own[largest].kind,
        station: s.name,
        tier: s.tier,
        at: middle(ll),
        ring: ll,
      });
      counts.merged += group.length - 1;
    }
  }
  rows.length = 0;
  rows.push(...merged);
  rows.sort(compareRows);
  const fetchedAt = await stat(path).then((st) => st.mtime.toISOString());
  const body = {
    source:
      "© OpenStreetMap contributors（ODbL 1.0）。Geofabrik の関東抽出（kanto-latest.osm.pbf）から遊べる範囲（23 区・千葉市中央区）の駅前広場の面（バスターミナル・タクシー乗り場・広場・歩行者の面・駅の輪郭）と駅のバス停のまとまりの輪郭を、駅の半径で切って抽出（scripts/station-plazas.ts）",
    extract,
    items: rows,
  };
  const written = await writeItemsFile(OUT, body, RUN, (row) => row.at, { extract, fetchedAt }, compareRows);
  await writeFile(LICENSE_OUT, LICENSE);

  const lit = new Set(written.map((row) => row.station));
  const hubs = stations.filter((s) => s.tier !== "general");
  const kinds: Record<string, number> = {};
  for (const row of rows) kinds[row.kind] = (kinds[row.kind] ?? 0) + 1;
  log("station_plazas_written", {
    file: OUT,
    regions: RUN.regions.map((r) => r.id),
    rows: rows.length,
    stations: stations.length,
    stationsLit: stations.filter((s) => lit.has(s.name)).length,
    kinds,
    ...counts,
    hubsDark: hubs.filter((s) => !lit.has(s.name)).map((s) => s.name),
    durationS: Math.round((Date.now() - started) / 1000),
  });
}

const LICENSE = `The plaza outlines in station-plazas.json are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source extract: ${OSM_EXTRACT} (Geofabrik), the time in the file's "extract". Within the play regions
(the 23 wards and 千葉市中央区, src/geo/playArea.ts), near the railway stations of destinations.json:
the closed ways and multipolygon relations tagged amenity=bus_station, amenity=taxi, place=square,
highway=pedestrian with area=yes, area:highway=pedestrian, public_transport=station or railway=station
that are not below the street (layer, level, location, indoor, tunnel), cut to a circle round the
station and simplified to ${SIMPLIFY_M} m (outer rings only), and the outlines of clusters of the
station's bus stops (highway=bus_stop, public_transport=platform with bus=yes, named after the station).
See scripts/station-plazas.ts and src/world/stationPlazaAreas.ts for the exact rules.
Coordinates are rounded to 6 decimals.
`;

await main();
