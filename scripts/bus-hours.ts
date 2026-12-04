// When the 都営バス route buses run on a weekday, from their GTFS feed: the evidence for
// src/world/trafficVolume.ts BUS_FIRST_HOUR (no bus drawn before 6:00) and the bus's flat 6 % through
// the day (knowledge/traffic-volume-by-hour.md). Prints one log line; writes nothing into the repo.
//
// - Weekday = the services whose calendar.txt has monday = 1.
// - Each trip's first and last stop time (stop_times.txt; times past 24:00 are the next morning).
// - starts: trips whose first stop time falls in each clock hour (JST).
// - running: trips on the road at some time in each clock hour (first to last stop time).
//
// Run: pnpm exec tsx scripts/bus-hours.ts   (just count-bus-hours)
//   Downloads ToeiBus-GTFS.zip from ODPT's public API (東京都交通局・公共交通オープンデータ協議会,
//   CC BY 4.0) into .cache/gtfs once; GTFS_ZIP=<zip> reads a copy of your own. The feed changes with
//   each timetable, so its feed_version and SHA-256 are logged rather than pinned.
import { createHash } from "node:crypto";
import { gtfsTable as table, minutesOf, readToeiBusGtfs } from "./gtfs.ts";
import { unzip } from "./shapefile.ts";
import { log } from "../src/log.ts";

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const zip = await readToeiBusGtfs();
const files = unzip(zip);
const weekday = new Set(
  table(files, "calendar.txt").flatMap((r) => (r.monday === "1" ? [r.service_id] : [])),
);
const serviceOf = new Map(table(files, "trips.txt").map((r) => [r.trip_id, r.service_id]));
const first = new Map<string, number>();
const last = new Map<string, number>();
for (const r of table(files, "stop_times.txt")) {
  const isWeekday = weekday.has(serviceOf.get(r.trip_id) ?? "");
  const time = r.departure_time || r.arrival_time;
  if (!isWeekday || !time) continue;
  const m = minutesOf(time);
  first.set(r.trip_id, Math.min(first.get(r.trip_id) ?? Infinity, m));
  last.set(r.trip_id, Math.max(last.get(r.trip_id) ?? -Infinity, m));
}
const starts = Array<number>(24).fill(0);
const running = Array<number>(24).fill(0);
for (const [trip, from] of first) {
  const to = last.get(trip) ?? from;
  starts[Math.floor(from / 60) % 24]++;
  const hours = new Set<number>();
  for (let h = Math.floor(from / 60); h <= Math.floor(to / 60); h++) hours.add(h % 24);
  for (const h of hours) running[h]++;
}
const feedInfo = table(files, "feed_info.txt")[0];
log("bus_hours_counted", {
  feedVersion: feedInfo?.feed_version ?? "",
  sha256: createHash("sha256").update(zip).digest("hex"),
  services: weekday.size,
  trips: first.size,
  firstDeparture: clock(Math.min(...first.values())),
  lastArrival: clock(Math.max(...last.values())),
  starts,
  running,
});
