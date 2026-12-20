import { CHIBA_CHUO_WARD, inPlayRegions } from "../geo/playArea";
import { bindText, onLocaleChange, setI18nText, t, type MessageKey } from "../i18n";
import { OPERATOR_KEY } from "./roadNames";
import { formatLatLon, withoutStart } from "./positionLink";
import { savedStart, saveStart } from "./titlePrefs";

/**
 * Where the game starts: the default (東京駅 丸の内), a station chosen on the start screen
 * (`?start=lat,lon`), or the browser's position (`?start=here`). The position itself is kept in
 * sessionStorage, not the URL, so a shared or bookmarked link never carries it. A `?start=lat,lon`
 * the page is opened with is read and then taken out of the address bar (takeStartOutOfUrl).
 *
 * While playing with 設定 › 緯度・経度 on (off by default), positionLink.ts keeps `?start=` at the
 * player's current place (so a reload starts there); 移動 › この場所を共有 hands a `?start=` link on
 * after a warning (placeShare.ts). It keeps the promise above: a session started at `here` writes nothing until a warp has
 * taken the car away, and no session writes a place within 1 km (positionLink.ts HERE_RADIUS_M) of
 * the browser's position this tab holds (sessionHere below, whatever the page's own ?start=) or of a
 * home chosen within 1 km of it (warp.ts Home.nearHere, kept across sessions: 自宅 is set where the
 * first drive starts, so a warp home on another day would land on the player's own street). A home
 * saved before that mark existed takes it once a tab holding the position near it loads the game,
 * or on any load while `here` is the start chosen last (titlePrefs.ts tod.start; PositionLink.savedHome).
 * The one gap left: a player who chose it near their position with an older version, then chose
 * another start in the picker and has not loaded the game in a tab holding the position since.
 *
 * `label` is a function so the name follows a language switch: our own names are i18n keys, a
 * station keeps its name as the data has it (Japanese; place names are phase 2 of the i18n).
 */
export type StartPoint = {
  lat: number;
  lon: number;
  yaw: number;
  label: () => string;
  /** Set when lat/lon are the browser's own position (?start=here): never to be put in a URL. */
  here?: true;
  /**
   * An expressway entrance (START_ENTRANCES): its warp spot's name. The drive starts with a 移動 to
   * that spot (main.ts), so the car stands on the street before the ramp as from the 移動 list.
   */
  entrance?: string;
};
export type Station = { name: string; ward: string; lat: number; lon: number };

/**
 * Landmarks to start beside, at the tower itself: the car is put on the nearest street around it
 * (main.ts placeOnStreet), as with a station. `name` as the landmark data has it; `key` is the
 * name shown, in the language in force (the towers have well-known English and Chinese names,
 * unlike most stations).
 */
export const START_LANDMARKS: ReadonlyArray<Station & { key: MessageKey }> = [
  { name: "東京タワー", key: "start.towerTokyo", ward: "港区", lat: 35.658581, lon: 139.745433 },
  { name: "東京スカイツリー", key: "start.towerSkytree", ward: "墨田区", lat: 35.710063, lon: 139.8107 },
];

/**
 * Stations of the other play regions (geo/playArea.ts) to start at, listed with the open-data ones:
 * those are 都営交通's (pois.json), none outside the 23 wards. 千葉駅 (けいさん asked for 千葉駅 and
 * 千葉市中央区, 2026-12-19): the JR station's node in OpenStreetMap (railway=station, name=千葉).
 * The car is put on the nearest street, as at any station (main.ts placeOnStreet). The start menu
 * lists them at the top level after the towers (`key`: the name shown, in the language in force),
 * not in a ward's group among the 23 wards' (けいさん could not find 千葉 there, 2026-12-21); the
 * start map's search still finds them with the stations.
 */
export const START_STATIONS: ReadonlyArray<Station & { key: MessageKey }> = [
  { name: "千葉駅", key: "start.chibaStation", ward: CHIBA_CHUO_WARD, lat: 35.613734, lon: 140.112533 },
];

/**
 * The 都市高速's entrances to start at (the user asked for them, 2026-12-13): the ramp's foot as
 * the published decks record it (public/data/expressway, a tile's `entrances`), and the warp spot's
 * name (expresswayWarp.ts: the entrance's name with 入口). Only with the decks drawn (expresswayFlag.ts).
 * tests/startEntrances.test.ts holds each one to the data. 台場's entrance has no name in the data,
 * so none is made up for it.
 */
export const START_ENTRANCES: ReadonlyArray<{ name: string; lat: number; lon: number }> = [
  { name: "汐留入口", lat: 35.6632505, lon: 139.7627599 },
  { name: "芝公園入口", lat: 35.6534112, lon: 139.7498822 },
];

const HERE_KEY = "tokyo-od-game:start-here";
/** In the boxes of the play regions (the 23 wards, 千葉市中央区: geo/playArea.ts), as the data pipelines. */
export const inBounds = inPlayRegions;

/**
 * The `?start=lat,lon` this tab was opened with (a shared link, a reproduction, a pick on the start
 * screen), kept in sessionStorage once it is taken out of the address bar: a reload of the tab still
 * starts there (linkStart). Only a reload: the address typed again or opened from a bookmark starts
 * where the start screen was left, as any visit does.
 */
const LINK_KEY = "tokyo-od-game:start-link";

const isLatLonValue = (value: string): boolean => {
  const parts = value.split(",");
  return parts.length === 2 && parts.every((p) => p.trim() !== "" && Number.isFinite(Number(p)));
};

function keepLinkStart(value: string): void {
  try {
    sessionStorage.setItem(LINK_KEY, value);
  } catch {
    // storage blocked: a reload falls back to the start chosen last
  }
}

function linkStart(): string | null {
  const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type !== "reload") return null;
  try {
    return sessionStorage.getItem(LINK_KEY);
  } catch {
    return null;
  }
}

/**
 * Takes a `?start=lat,lon` out of the address bar once readStart and the start picker have read it
 * (けいさん, 2026-12-13: no coordinates left in the URL), and keeps it for this tab instead
 * (LINK_KEY), so a reload still starts there. Every other pair stays as it was, byte for byte
 * (positionLink.ts withoutStart). `?start=here` holds no place and stays. 設定 › 緯度・経度 on still
 * writes ?start= while driving (positionLink.ts), by the player's choice.
 */
export function takeStartOutOfUrl(): void {
  const value = new URLSearchParams(location.search).get("start");
  if (value === null || !isLatLonValue(value)) return;
  keepLinkStart(value);
  try {
    const search = withoutStart(location.search);
    history.replaceState(history.state, "", `${location.pathname}${search}${location.hash}`);
  } catch {
    // replaceState refused (Safari's rate limit): the URL keeps it, the start is the same
  }
}

/**
 * The start asked for: the URL's ?start= (a link, a reproduction), else on a reload the one this
 * tab was opened with (taken out of the URL, takeStartOutOfUrl), else the one chosen last time.
 */
export function askedStart(): string {
  return new URLSearchParams(location.search).get("start") ?? linkStart() ?? savedStart() ?? "";
}

/**
 * The browser's own position this tab was given for `?start=here` (sessionStorage, in a play region),
 * whatever the page's ?start= is now; else null. The tab keeps it across reloads, so a page reloaded
 * at a written `?start=lat,lon` still knows which place never to write (positionLink.ts).
 */
export function sessionHere(): { lat: number; lon: number } | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(HERE_KEY) ?? "null") as {
      lat: number;
      lon: number;
    } | null;
    const isUsable = saved !== null && inBounds(saved.lat, saved.lon);
    return isUsable ? { lat: saved.lat, lon: saved.lon } : null;
  } catch {
    // storage blocked or corrupt: no position known
    return null;
  }
}

/** Within 1e-5° on both axes: the tolerance by which a ?start= is taken as a listed station. */
const isSamePoint = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;

/**
 * Names a place that is no listed spot (one chosen on the start map, startMap.ts): its ward and town
 * (areas.json), or null outside them or before they load.
 */
export type NameAt = (lat: number, lon: number) => string | null;

export function readStart(
  fallback: StartPoint,
  stations: Station[],
  entrances: ReadonlyArray<{ name: string; lat: number; lon: number }> = [],
  nameAt: NameAt = () => null,
): StartPoint {
  const raw = askedStart();
  if (!raw) return fallback;
  if (raw === "here") {
    const saved = sessionHere();
    if (!saved) return fallback;
    return { ...saved, yaw: fallback.yaw, label: () => t("start.here"), here: true };
  }
  const [lat, lon] = raw.split(",").map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inBounds(lat, lon)) return fallback;
  const isAt = (s: { lat: number; lon: number }) => isSamePoint(s, { lat, lon });
  const entrance = entrances.find(isAt);
  if (entrance) return { lat, lon, yaw: fallback.yaw, label: () => entrance.name, entrance: entrance.name };
  const landmark = START_LANDMARKS.find(isAt);
  if (landmark) return { lat, lon, yaw: fallback.yaw, label: () => t(landmark.key) };
  const station = stations.find(isAt);
  // Station names in the data already end in 駅. Any other place: the town it is in (a place picked on
  // the map), else 指定地点.
  const near = station ? null : nameAt(lat, lon);
  const label = station
    ? () => station.name
    : near
      ? () => t("start.pickedNear", { place: near })
      : () => t("start.picked");
  return { lat, lon, yaw: fallback.yaw, label };
}

/**
 * The picker's entry for the asked start `param`: the entry of that value, else the station or
 * landmark readStart takes it for (within 1e-5°, so a written 5-decimal place that rounds onto a
 * station selects that station, as the note under the picker names it); else null.
 */
export function listedStart(param: string, listed: readonly string[]): string | null {
  if (listed.includes(param)) return param;
  const [lat, lon] = param.split(",").map(Number);
  const isPoint = Number.isFinite(lat) && Number.isFinite(lon);
  if (!isPoint) return null;
  return (
    listed.find((value) => {
      const [vLat, vLon] = value.split(",").map(Number);
      const isListedPoint = Number.isFinite(vLat) && Number.isFinite(vLon);
      return isListedPoint && isSamePoint({ lat: vLat, lon: vLon }, { lat, lon });
    }) ?? null
  );
}

/**
 * The asked start `param` when it is a lat,lon that readStart took (`current` is there) and no
 * entry of the picker stands for it (`listed`, listedStart); else null.
 */
export function unlistedStart(
  param: string,
  current: { lat: number; lon: number },
  listed: readonly string[],
): { lat: number; lon: number } | null {
  if (listedStart(param, listed) !== null) return null;
  const [lat, lon] = param.split(",").map(Number);
  const isTaken = lat === current.lat && lon === current.lon;
  return isTaken ? { lat, lon } : null;
}

/** The picker's group of entrances, with the operator's name from the name layer's key (roadNames.ts OPERATOR_KEY). */
const entrancesLabel = () => t("start.expresswayEntrances", { operator: t(OPERATOR_KEY) });

/** Reload the page starting at `value` ("" = default, "here", or "lat,lon"). */
export function startAt(value: string): void {
  saveStart(value);
  // This tab's start from now on, for a reload too (linkStart): the link it was opened with is done.
  keepLinkStart(value);
  const url = new URL(location.href);
  if (value) url.searchParams.set("start", value);
  else url.searchParams.delete("start");
  location.assign(url);
}

/**
 * The start menu's ward groups: the stations by ward (wards in Japanese order, stations by name),
 * without those listed at the top level (START_STATIONS: 千葉駅).
 */
export function wardGroups(stations: ReadonlyArray<Station>): Array<{ ward: string; list: Station[] }> {
  const isTopLevel = (st: Station) => START_STATIONS.some((r) => r.lat === st.lat && r.lon === st.lon);
  const byWard = new Map<string, Station[]>();
  for (const st of stations) {
    if (isTopLevel(st)) continue;
    byWard.set(st.ward, [...(byWard.get(st.ward) ?? []), st]);
  }
  return [...byWard.keys()]
    .toSorted((a, b) => a.localeCompare(b, "ja"))
    .map((ward) => ({
      ward,
      list: (byWard.get(ward) ?? []).toSorted((a, b) => a.name.localeCompare(b.name, "ja")),
    }));
}

/** Fills the start-screen picker; choosing an entry reloads the page at that place. */
export function initStartPicker(
  select: HTMLSelectElement,
  note: HTMLElement,
  stations: Station[],
  current: StartPoint,
  entrances: ReadonlyArray<{ name: string; lat: number; lon: number }> = [],
  nameAt: NameAt = () => null,
): void {
  const option = (value: string, text: string, parent: HTMLElement = select) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = text;
    parent.append(o);
    return o;
  };
  setI18nText(option("", ""), "start.defaultOption");
  setI18nText(option("here", ""), "start.hereOption");
  for (const l of START_LANDMARKS) setI18nText(option(`${l.lat},${l.lon}`, ""), l.key);
  for (const r of START_STATIONS) setI18nText(option(`${r.lat},${r.lon}`, ""), r.key);
  if (entrances.length > 0) {
    const group = document.createElement("optgroup");
    group.label = entrancesLabel();
    onLocaleChange(() => (group.label = entrancesLabel()));
    for (const e of entrances) option(`${e.lat},${e.lon}`, e.name, group);
    select.append(group);
  }
  for (const { ward, list } of wardGroups(stations)) {
    const group = document.createElement("optgroup");
    group.label = ward;
    for (const s of list) option(`${s.lat},${s.lon}`, s.name, group);
    select.append(group);
  }
  const param = askedStart();
  // A place of the address bar's own (positionLink.ts keeps ?start= at the car, so every reload has
  // one) gets an entry: selecting the default instead would show the wrong start, and choosing the
  // default, already selected, would fire no change.
  const listed = [...select.options].map((o) => o.value);
  const unlisted = unlistedStart(param, current, listed);
  if (unlisted) {
    const o = document.createElement("option");
    o.value = param;
    // The town it is in when known (a place picked on the map), else its latitude and longitude.
    const near = nameAt(unlisted.lat, unlisted.lon);
    bindText(o, () => t("start.pickedOption", { place: near ?? formatLatLon(unlisted.lat, unlisted.lon) }));
    select.options[0].after(o);
  }
  // Put back when finding the browser's position fails (the param itself may name no entry).
  const initial = unlisted ? param : (listedStart(param, listed) ?? "");
  select.value = initial;
  bindText(note, () => t("start.current", { place: current.label() }));

  select.addEventListener("change", () => {
    if (select.value !== "here") {
      startAt(select.value);
      return;
    }
    if (!("geolocation" in navigator)) {
      bindText(note, () => t("start.noGeolocation"));
      return;
    }
    bindText(note, () => t("start.locating"));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!inBounds(coords.latitude, coords.longitude)) {
          bindText(note, () => t("start.outside"));
          select.value = initial;
          return;
        }
        try {
          sessionStorage.setItem(HERE_KEY, JSON.stringify({ lat: coords.latitude, lon: coords.longitude }));
        } catch {
          bindText(note, () => t("start.noStorage"));
          return;
        }
        startAt("here");
      },
      (error) => {
        const isDenied = error.code === error.PERMISSION_DENIED;
        bindText(note, () => t(isDenied ? "start.denied" : "start.failed"));
        select.value = initial;
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
    );
  });
}
