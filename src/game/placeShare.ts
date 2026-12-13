import { isNearAny, keepOut, startValue, type LatLon } from "./positionLink";
import type { StartPoint } from "./startPoint";
import type { Home } from "./warp";

/**
 * 移動 › この場所を共有: a link that starts the game where the player is (`?start=lat,lon`, as
 * startPoint.ts readStart takes it), handed on only after a dialog (index.html #share-dialog) says
 * that it carries the real latitude and longitude, to about 1 m: a place shared near one's home is
 * one's home. Near 自宅 or the browser's own position (within positionLink.ts HERE_RADIUS_M) the
 * dialog says so in red as well.
 */

/** The page's own address with `?start=` alone: no seed, time or weather, nothing of the session. */
export const shareUrl = (origin: string, pathname: string, pos: LatLon): string =>
  `${origin}${pathname}?start=${startValue(pos.lat, pos.lon)}`;

/**
 * Whether `pos` is within HERE_RADIUS_M of a place the player may live: the browser's own position
 * this tab holds, the start when it is that position, and 自宅 wherever it was chosen (why not only a
 * home marked nearHere, as the address bar does: a home set by hand anywhere may be the real one).
 */
export function isNearPrivate(
  pos: LatLon,
  start: StartPoint,
  browserAt: LatLon | null,
  home: Home | null,
): boolean {
  const places = keepOut(start, browserAt, null);
  if (home) places.push({ lat: home.lat, lon: home.lon });
  return isNearAny(pos, places);
}

export type ShareResult = "shared" | "copied" | "cancelled" | "refused";

/**
 * Hands `url` on: the system's share sheet where there is one (phones, Safari), else the clipboard.
 * A share sheet the player closes is "cancelled", not a reason to copy behind their back.
 */
export async function handOn(url: string, title: string): Promise<ShareResult> {
  const nav = globalThis.navigator as Navigator | undefined;
  if (typeof nav?.share === "function") {
    try {
      await nav.share({ url, title });
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      // NotAllowedError and the like (no user activation, a desktop without targets): the clipboard.
    }
  }
  const clipboard = nav?.clipboard;
  if (!clipboard) return "refused";
  try {
    await clipboard.writeText(url);
    return "copied";
  } catch {
    return "refused";
  }
}
