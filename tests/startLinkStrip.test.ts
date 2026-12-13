import { afterEach, describe, expect, it, vi } from "vitest";
import { readStart, takeStartOutOfUrl } from "../src/game/startPoint";

/**
 * A `?start=lat,lon` the page is opened with (a shared link) starts the game there and is then taken
 * out of the address bar (けいさん, 2026-12-13); a reload of the tab still starts there.
 */
const FALLBACK = { lat: 35.681236, lon: 139.767128, yaw: 0, label: () => "" };

/** readStart and then the address bar cleaned, as main.ts does on load. */
const load = (fallback = FALLBACK) => {
  const start = readStart(fallback, []);
  takeStartOutOfUrl();
  return start;
};

/** location, history, sessionStorage and the navigation's type, as a page load sees them. */
function page(search: string, navType: "navigate" | "reload", store = new Map<string, string>()) {
  const bar = { pathname: "/tokyo-od-game/", search, hash: "", replaced: [] as string[] };
  vi.stubGlobal("location", bar);
  vi.stubGlobal("history", {
    state: null,
    replaceState: (_s: unknown, _t: string, url: string) => {
      bar.replaced.push(url);
      bar.search = url.slice(bar.pathname.length);
    },
  });
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("performance", { getEntriesByType: () => [{ type: navType }] });
  return { bar, store };
}

afterEach(() => vi.unstubAllGlobals());

describe("?start=lat,lon out of the address bar", () => {
  it("starts at the link's place and leaves every other parameter as it was", () => {
    const { bar } = page("?seed=7&start=35.67197,139.74457&expressway", "navigate");
    const start = load();
    expect(start).toMatchObject({ lat: 35.67197, lon: 139.74457 });
    expect(bar.search).toBe("?seed=7&expressway");
    expect(bar.replaced).toEqual(["/tokyo-od-game/?seed=7&expressway"]);
  });

  it("leaves a bare address with nothing after it", () => {
    const { bar } = page("?start=35.67197,139.74457", "navigate");
    load();
    expect(bar.search).toBe("");
  });

  it("starts at the same place again on a reload of that tab", () => {
    const { store } = page("?start=35.67197,139.74457", "navigate");
    load();
    page("", "reload", store);
    expect(load()).toMatchObject({ lat: 35.67197, lon: 139.74457 });
  });

  it("does not on a fresh visit to the bare address in that tab", () => {
    const { store } = page("?start=35.67197,139.74457", "navigate");
    load();
    page("", "navigate", store);
    expect(load()).toMatchObject({ lat: FALLBACK.lat, lon: FALLBACK.lon });
  });

  it("keeps ?start=here, which holds no place", () => {
    const { bar } = page("?start=here", "navigate");
    load();
    expect(bar.search).toBe("?start=here");
    expect(bar.replaced).toEqual([]);
  });
});
