// macOS-only manual QA. The game never imports this module or receives a Maps key.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { panoramaTables } from "./panoramaViews.ts";

export function streetLocations() {
  const unique = new Set<string>();
  for (const table of panoramaTables()) {
    for (const { views } of table.sessions) {
      for (const view of views) {
        const at = view.camera === "pedestrian" ? view.at : undefined;
        if (!at) continue;
        unique.add([at.lat, at.lon].join(","));
      }
    }
  }
  return [...unique];
}

export function readKey() {
  // Passing the value through arguments or the environment exposes it to other processes.
  try {
    const value = execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-s", "dev.kexi.tokyo-od-game.streetview", "-a", "google-maps-api-key", "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (value) return value;
  } catch {
    // Never propagate child-process output or a request URL to logs.
  }
  throw new Error("macOS Keychain で Street View 用の鍵を読み出せません。");
}

type Check = (point?: { lat: number; lng: number }) => void;
export async function outdoor(location: string, key: string, request: typeof fetch, found: Check) {
  // Fixed origin, no redirects and no panorama or location data in the report.
  const url = new URL("https://maps.googleapis.com/maps/api/streetview/metadata");
  url.search = new URLSearchParams({ location, radius: "50", source: "outdoor", key }).toString();
  try {
    const response = await request(url, {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error();
    const { status, location: point } = await response.json();
    if (status === "OK") found(point);
    else if (status !== "ZERO_RESULTS") throw new Error();
  } catch {
    throw new Error("Street View メタデータの照会に失敗しました。残りの照会を中止しました。");
  }
}

export async function coverage(locations: readonly string[], key: string, request: typeof fetch) {
  let available = 0;
  for (const location of locations) await outdoor(location, key, request, () => available++);
  return { sites: locations.length, available, missing: locations.length - available };
}

const main = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (main) {
  const summary = await coverage(streetLocations(), readKey(), fetch);
  process.stdout.write(JSON.stringify(summary) + "\n");
}
