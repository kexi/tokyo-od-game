import { afterEach, describe, expect, it, vi } from "vitest";
import { handOn, isNearPrivate, shareUrl } from "../src/game/placeShare";
import { readStart } from "../src/game/startPoint";

const TOKYO = { lat: 35.681236, lon: 139.767128 };
/** About `m` metres north of `p` (1° of latitude ≈ 111.2 km). */
const north = (p: { lat: number; lon: number }, m: number) => ({ lat: p.lat + m / 111_195, lon: p.lon });
const startAt = (p: { lat: number; lon: number }) => ({ ...p, yaw: 0, label: () => "" });

describe("この場所を共有: the link", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the page's address with ?start= alone, which readStart reads back to the place", () => {
    const url = shareUrl("https://kexi.github.io", "/tokyo-od-game/", TOKYO);
    expect(url).toBe("https://kexi.github.io/tokyo-od-game/?start=35.68124,139.76713");
    vi.stubGlobal("location", { search: new URL(url).search });
    const start = readStart(startAt({ lat: 0, lon: 0 }), []);
    expect([start.lat, start.lon]).toEqual([35.68124, 139.76713]);
  });

  it("is near private within 1 km of 自宅 (marked or not) or the browser's position, not elsewhere", () => {
    const home = { ...north(TOKYO, 3000), nearHere: false };
    expect(isNearPrivate(north(home, 900), startAt(TOKYO), null, home)).toBe(true);
    expect(isNearPrivate(north(home, 1200), startAt(TOKYO), null, home)).toBe(false);
    expect(isNearPrivate(north(TOKYO, 500), startAt(TOKYO), TOKYO, null)).toBe(true);
    expect(isNearPrivate(north(TOKYO, 500), { ...startAt(TOKYO), here: true }, null, null)).toBe(true);
    expect(isNearPrivate(north(TOKYO, 500), startAt(TOKYO), null, null)).toBe(false);
  });
});

describe("この場所を共有: handing the link on", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://kexi.github.io/tokyo-od-game/?start=35.68124,139.76713";

  it("uses the share sheet where there is one, and copies nothing when the player closes it", async () => {
    const shared: unknown[] = [];
    const writes: string[] = [];
    const clipboard = { writeText: async (t: string) => void writes.push(t) };
    vi.stubGlobal("navigator", { share: async (d: unknown) => void shared.push(d), clipboard });
    expect(await handOn(url, "t")).toBe("shared");
    expect(shared).toEqual([{ url, title: "t" }]);
    const abort = Object.assign(new Error("closed"), { name: "AbortError" });
    vi.stubGlobal("navigator", { share: () => Promise.reject(abort), clipboard });
    expect(await handOn(url, "t")).toBe("cancelled");
    expect(writes).toEqual([]);
  });

  it("copies when there is no share sheet or it may not open, and says when the clipboard refuses", async () => {
    const writes: string[] = [];
    const clipboard = { writeText: async (t: string) => void writes.push(t) };
    vi.stubGlobal("navigator", { clipboard });
    expect(await handOn(url, "t")).toBe("copied");
    const notAllowed = Object.assign(new Error("no"), { name: "NotAllowedError" });
    vi.stubGlobal("navigator", { share: () => Promise.reject(notAllowed), clipboard });
    expect(await handOn(url, "t")).toBe("copied");
    expect(writes).toEqual([url, url]);
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    expect(await handOn(url, "t")).toBe("refused");
    vi.stubGlobal("navigator", {});
    expect(await handOn(url, "t")).toBe("refused");
  });
});
