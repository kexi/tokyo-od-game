import { haversineMeters } from "../geo/ellipsoid";
import { t } from "../i18n";
import type { StartPoint } from "./startPoint";
import type { Home } from "./warp";

/**
 * Where the player is, as latitude and longitude (WGS84): on the HUD's place panel, beside the ward
 * or on a line of its own (#latlon, "35.68124, 139.76712", style.css), copying "lat,lon" when clicked or tapped, and the address bar's
 * `?start=lat,lon`, kept at the current place with history.replaceState so a reload or a shared
 * link starts there (startPoint.ts readStart reads it back).
 *
 * Both only while 設定 › 緯度・経度 is on (controlsHelp.ts ControlPrefs.latlon, off by default):
 * otherwise the line is hidden and the address bar keeps the `?start=` it was opened with, if any.
 *
 * The caller (main.ts) gives the place of the car, the walker or the taxi (focusPos) from the
 * playing branch of its frame loop only, so the title screen, a replay and the pause write nothing.
 */

export type LatLon = { lat: number; lon: number };

/** 1e-5° is 1.1 m north–south and 0.9 m east–west in Tokyo: finer than a car, coarse enough to read. */
const DECIMALS = 5;
/** The HUD line changes at most this often (ms): the digits are read, not watched every frame. */
export const HUD_MIN_MS = 250;
/** The address bar takes a new place only this far from the last one written (m)… */
export const URL_MIN_METRES = 20;
/** …and this long after it (ms). */
export const URL_MIN_MS = 1000;
/**
 * Nothing is written within this distance (m) of the browser's own position (?start=here) while the
 * tab holds it, nor of a home chosen this near it (Home.nearHere), in any session: 自宅 is set where
 * the first drive starts (main.ts), so a warp home would land on the player's own street. An
 * assumption, wide against a coarse fix: the position is asked for with enableHighAccuracy off,
 * often a few hundred metres out.
 */
export const HERE_RADIUS_M = 1000;

/** "35.68124, 139.76712": the HUD's line. */
export const formatLatLon = (lat: number, lon: number): string =>
  `${lat.toFixed(DECIMALS)}, ${lon.toFixed(DECIMALS)}`;

/** "35.68124,139.76712": the value of ?start= and of the copy, as readStart and map apps take it. */
export const startValue = (lat: number, lon: number): string =>
  `${lat.toFixed(DECIMALS)},${lon.toFixed(DECIMALS)}`;

/** `search` without its `start` pairs, every other pair byte for byte; "" when none is left. */
export function withoutStart(search: string): string {
  const pairs = search
    .replace(/^\?/, "")
    .split("&")
    .filter((pair) => pair !== "" && keyOf(pair) !== "start");
  return pairs.length === 0 ? "" : `?${pairs.join("&")}`;
}

/** The name of one `key=value` pair of a query, decoded as URLSearchParams would. */
const keyOf = (pair: string): string => {
  const raw = pair.split("=", 1)[0].replaceAll("+", " ");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

/**
 * `search` (location.search, with or without its "?") with `start=<value>` in place of its first
 * start pair (any later ones dropped, as URLSearchParams.get would never read them), or added at
 * the end. Every other pair stays as it was, byte for byte. Why not URLSearchParams.set: it
 * writes the whole query again, so a bare flag (`?expressway`) comes back as `expressway=` and a
 * comma as `%2C`.
 */
export function withStart(search: string, value: string): string {
  const pairs = search
    .replace(/^\?/, "")
    .split("&")
    .filter((pair) => pair !== "");
  const entry = `start=${value}`;
  const first = pairs.findIndex((pair) => keyOf(pair) === "start");
  if (first < 0) return `?${[...pairs, entry].join("&")}`;
  const kept = pairs.flatMap((pair, i) => (i === first ? [entry] : keyOf(pair) === "start" ? [] : [pair]));
  return `?${kept.join("&")}`;
}

export type WriteInput = {
  /** Where the player is now. */
  pos: LatLon;
  now: number;
  /** The place last written and when, or null before the first write of the page. */
  last: (LatLon & { at: number }) | null;
  /** A warp has put the car down since the last write. */
  landed: boolean;
  /** The session started at the browser's own position (?start=here). */
  startedHere: boolean;
  /** A warp has landed at any time in this session. */
  hasWarped: boolean;
  /** Places never written within HERE_RADIUS_M of (keepOut). */
  avoid: readonly LatLon[];
};

/** Whether `pos` is within HERE_RADIUS_M of any of `places`. */
export const isNearAny = (pos: LatLon, places: readonly LatLon[]): boolean =>
  places.some((p) => haversineMeters(pos.lat, pos.lon, p.lat, p.lon) < HERE_RADIUS_M);

/**
 * The places the address bar never takes a place near: the browser's own position the tab holds
 * (`browserAt`, startPoint.ts sessionHere, also on a page reloaded at a written ?start=), the start
 * when it is that position, and `home` when it was chosen near it (Home.nearHere, from any session).
 */
export function keepOut(start: StartPoint, browserAt: LatLon | null, home: Home | null): LatLon[] {
  const places: LatLon[] = [];
  if (browserAt) places.push(browserAt);
  if (start.here) places.push({ lat: start.lat, lon: start.lon });
  if (home?.nearHere === true) places.push({ lat: home.lat, lon: home.lon });
  return places;
}

/**
 * Whether the address bar takes `pos` now: at once when nothing was written yet or a warp has just
 * put the car down, else once it is URL_MIN_METRES from the last place written and URL_MIN_MS
 * after it. A session started at the browser's own position writes nothing until a warp has
 * landed, and no session writes within HERE_RADIUS_M of a place to avoid (startPoint.ts keeps the
 * promise); near one the address bar keeps the last place written. Distances on latitude and
 * longitude, not the local frame: the frame's origin moves (recenter).
 */
export function shouldWriteStart(input: WriteInput): boolean {
  const { pos, now, last } = input;
  const isHeldForHere = input.startedHere && !input.hasWarped;
  if (isHeldForHere) return false;
  if (isNearAny(pos, input.avoid)) return false;
  if (last === null || input.landed) return true;
  const hasMoved = haversineMeters(pos.lat, pos.lon, last.lat, last.lon) >= URL_MIN_METRES;
  const hasWaited = now - last.at >= URL_MIN_MS;
  return hasMoved && hasWaited;
}

/**
 * Writes `text` to the clipboard; false when it may not. `navigator.clipboard` is missing outside a
 * secure context (the page over plain http from another machine, a phone on the LAN), and its write
 * rejects when the permission is refused: both are the same refusal to the player. Why not the old
 * `document.execCommand("copy")` as a fallback: it is deprecated, and the refusal toast shows the
 * value, so it can still be read off and typed.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The HUD line and the address bar, fed the player's place by update(). */
export class PositionLink {
  private shown: LatLon | null = null;
  private shownAt = -Infinity;
  private last: (LatLon & { at: number }) | null = null;
  private landed = false;
  private hasWarped = false;
  private isOn = false;

  /**
   * `browserAt` is the browser's own position the tab holds (startPoint.ts sessionHere), whatever
   * `start` is: passed in, as startPoint.ts imports this module (formatLatLon).
   */
  constructor(
    private readonly line: HTMLElement,
    private readonly start: StartPoint,
    private readonly toast: (text: string, color?: string) => void,
    private readonly browserAt: LatLon | null,
  ) {
    line.hidden = true;
    line.addEventListener("click", () => {
      // The keys drive the car: a focused button would take Space and Enter as another click
      // (the toolbar's buttons let go of it the same way).
      line.blur();
      void this.copy();
    });
  }

  /**
   * The player's place this frame. `canWrite` is false while the car is not down yet (a warp
   * loading, the car waiting to be put on its street): the place then is not one to start from.
   * `home` is main.ts's, as it stands now (the first drive and 「いまの場所を自宅にする」 change it).
   */
  update(lat: number, lon: number, now: number, canWrite: boolean, home: Home | null): void {
    if (!this.isOn) return;
    const isHudDue = now - this.shownAt >= HUD_MIN_MS;
    if (isHudDue) {
      this.shownAt = now;
      this.shown = { lat, lon };
      const text = formatLatLon(lat, lon);
      if (this.line.textContent !== text) this.line.textContent = text;
    }
    if (!canWrite) return;
    const pos = { lat, lon };
    const isDue = shouldWriteStart({
      pos,
      now,
      last: this.last,
      landed: this.landed,
      startedHere: this.start.here === true,
      hasWarped: this.hasWarped,
      avoid: keepOut(this.start, this.browserAt, home),
    });
    // Used once the car is down, written or not (a landing near the browser's own place is not).
    this.landed = false;
    if (!isDue) return;
    if (this.writeUrl(startValue(lat, lon))) this.last = { ...pos, at: now };
  }

  /**
   * `next` as the home to keep, judged: nearHere true when it lies within HERE_RADIUS_M of a place
   * to avoid (the browser's own position, the home it replaces when that one is marked), else
   * false. Why not keep a mark once set: a home chosen across town is not the player's street, and
   * the address bar would stop following them for 1 km around it.
   */
  homeToKeep(next: Home, current: Home | null): Home {
    const isNear = isNearAny(next, keepOut(this.start, this.browserAt, current));
    return { ...next, nearHere: isNear };
  }

  /**
   * `saved` (warp.ts loadHome) with the mark it should have now; `saved` itself when that changes
   * nothing. `chosenStart` is the start picker's value chosen last (titlePrefs.ts savedStart,
   * kept across days). Marked when it lies near the browser's position this tab holds (a marked
   * home is 0 m from itself), and a home saved before the mark existed also when the last choice
   * was 現在地 (here): its first drive may well have been at the player's own position, and a tab
   * on another day holds none to measure it by. Why not homeToKeep(saved, saved): it would write
   * false on an old home and close it to that later mark. Why not mark every old home: 自宅 is
   * the first drive's street wherever it started, and the address bar would stop following the
   * player for 1 km around each of them. Why not mark a home judged false on 'here': one chosen
   * again across town would be marked on every load.
   */
  savedHome(saved: Home | null, chosenStart: string | null): Home | null {
    if (!saved) return null;
    if (saved.nearHere === true) return saved;
    const isNearHeld = isNearAny(saved, keepOut(this.start, this.browserAt, null));
    const isOldAfterHere = saved.nearHere === undefined && chosenStart === "here";
    const isToMark = isNearHeld || isOldAfterHere;
    if (!isToMark) return saved;
    return { ...saved, nearHere: true };
  }

  /**
   * 設定 › 緯度・経度 on or off. Off hides the line and takes back the `?start=` this page wrote (a
   * `?start=` it was opened with and never replaced stays); on shows the line at the next update
   * and writes the place at once, as at the start.
   */
  setShown(isOn: boolean): void {
    if (isOn === this.isOn) return;
    this.isOn = isOn;
    this.line.hidden = !isOn;
    this.shownAt = -Infinity;
    if (isOn) return;
    this.shown = null;
    if (this.last === null) return;
    this.last = null;
    this.replaceSearch(withoutStart(location.search));
  }

  /** A warp has put the car down: the next place it is put on is written at once. */
  landedFromWarp(): void {
    this.landed = true;
    this.hasWarped = true;
  }

  /** Copies the place shown on the HUD as "lat,lon" and says how it went. */
  async copy(): Promise<boolean> {
    const shown = this.shown;
    if (!shown) return false;
    const text = startValue(shown.lat, shown.lon);
    const isCopied = await writeClipboard(text);
    const key = isCopied ? "toast.latlonCopied" : "toast.latlonRefused";
    this.toast(t(key, { latlon: text }), isCopied ? "#7dff9a" : "#ff6b6b");
    return isCopied;
  }

  /** Puts `start=<value>` in the address bar without a reload or a history entry. */
  private writeUrl(value: string): boolean {
    return this.replaceSearch(withStart(location.search, value));
  }

  /** Puts `search` in the address bar without a reload or a history entry. */
  private replaceSearch(search: string): boolean {
    if (search === location.search) return true;
    try {
      // Why not pushState: Back would step through every 20 m of the drive instead of leaving the page.
      history.replaceState(history.state, "", `${location.pathname}${search}${location.hash}`);
      return true;
    } catch {
      // Safari throws past 100 calls in 30 s (we make at most one a second); the next move retries.
      return false;
    }
  }
}
