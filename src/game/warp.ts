import type { EntranceEnd } from "./expresswayWarp";

/**
 * 移動（どこへでも）: the places the car can be sent to — home, the game's spots (stations and the
 * open-data POIs), landmarks, police stations, the licence centres (for 出頭) and the expressway's
 * entrances, exits and routes — and the search over their names, plus where home is, remembered
 * in this browser.
 */
export type Place = {
  name: string;
  kind: string;
  lat: number;
  lon: number;
  ward?: string;
  /** Other names it is found by, not shown: the English name, an official name, a station's lines. */
  aka?: string;
  /**
   * An expressway spot (?expressway, expresswayWarp.ts): the deck chunk the car is put on, in its
   * left lane facing the way it runs, instead of the nearest street.
   */
  xid?: string;
  /**
   * An expressway entrance's ramp foot (expresswayWarp.ts XwWarpSpot.approach): the car is put on the
   * street before it, facing it, and the deck chunk `xid` is only the fallback.
   */
  approach?: EntranceEnd;
};

/** Fold widths and case (ＪＲ → jr) so typing on a phone keyboard or a PC finds the same names. */
const fold = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** Added to a name not starting with the first word: it goes after every one that does. */
const NOT_PREFIX = 1000;

/**
 * Places whose name (or ward) contains every word of the query: names starting with it first,
 * then shorter names (the station rather than the shop named after it).
 */
export function searchPlaces(places: readonly Place[], query: string, limit = 20): Place[] {
  const words = query.split(/\s+/).map(fold).filter(Boolean);
  if (words.length === 0) return [];
  const scored: Array<{ p: Place; score: number }> = [];
  for (const p of places) {
    const name = fold(p.name);
    const hay = `${name}${fold(p.ward ?? "")}${fold(p.kind)}${fold(p.aka ?? "")}`;
    const isMatch = words.every((w) => hay.includes(w));
    if (!isMatch) continue;
    const isPrefix = name.startsWith(words[0]);
    scored.push({ p, score: (isPrefix ? 0 : NOT_PREFIX) + name.length });
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((s) => s.p);
}

const HOME_KEY = "tod.home";

export type Home = {
  lat: number;
  lon: number;
  label?: string;
  /**
   * true: chosen within positionLink.ts HERE_RADIUS_M of the browser's own position (?start=here),
   * so probably the player's own street: the address bar is never given a place near it, in any
   * session. false: judged by this version and not near it. Missing: saved before the mark existed
   * (PositionLink.savedHome marks it). Why not true or missing only: a home judged far would look
   * like an old one, and marking old homes of a player who chose 現在地 would mark it every time.
   */
  nearHere?: boolean;
};

export function loadHome(): Home | null {
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_KEY) ?? "null") as Home | null;
    const isValid = saved !== null && Number.isFinite(saved.lat) && Number.isFinite(saved.lon);
    return isValid ? saved : null;
  } catch {
    // Storage blocked: home is chosen again this session.
    return null;
  }
}

export function saveHome(home: Home): void {
  try {
    localStorage.setItem(HOME_KEY, JSON.stringify(home));
  } catch {
    // Not remembered when storage is blocked; home still holds for this session.
  }
}
