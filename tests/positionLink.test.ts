import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatLatLon,
  HERE_RADIUS_M,
  keepOut,
  PositionLink,
  shouldWriteStart,
  startValue,
  URL_MIN_MS,
  withoutStart,
  withStart,
  writeClipboard,
  type WriteInput,
} from "../src/game/positionLink";
import { listedStart, readStart, sessionHere, unlistedStart } from "../src/game/startPoint";
import type { Home } from "../src/game/warp";
import { setLocale } from "../src/i18n";

const TOKYO = { lat: 35.681236, lon: 139.767128 };
/** About `m` metres north of `p` (1° of latitude ≈ 111.2 km). */
const north = (p: { lat: number; lon: number }, m: number) => ({ lat: p.lat + m / 111_195, lon: p.lon });
/** A PositionLink with 設定 › 緯度・経度 on (off by default). */
const shownLink = (...args: ConstructorParameters<typeof PositionLink>): PositionLink => {
  const link = new PositionLink(...args);
  link.setShown(true);
  return link;
};
/** A start at `p` that is not the browser's own position. */
const startAt = (p: { lat: number; lon: number }) => ({ ...p, yaw: 0, label: () => "" });

describe("the place as text", () => {
  it("shows latitude and longitude to 5 decimals (about 1 m), with a space on the HUD", () => {
    expect(formatLatLon(35.681236, 139.767128)).toBe("35.68124, 139.76713");
    expect(formatLatLon(35.6, 139.7)).toBe("35.60000, 139.70000");
  });

  it("writes ?start= and the copy as lat,lon without a space, which readStart reads back", () => {
    const value = startValue(35.681236, 139.767128);
    expect(value).toBe("35.68124,139.76713");
    vi.stubGlobal("location", { search: `?start=${value}` });
    const start = readStart({ ...TOKYO, yaw: 0, label: () => "" }, []);
    vi.unstubAllGlobals();
    expect([start.lat, start.lon]).toEqual([35.68124, 139.76713]);
    expect(start.here).toBeUndefined();
  });
});

describe("withStart: the address bar's other parameters", () => {
  it("replaces start and leaves every other pair as it was, bare flags and encodings included", () => {
    const search = "?seed=7&expressway&start=35.6%2C139.7&weather=rain&q=a%20b";
    expect(withStart(search, "35.68124,139.76712")).toBe(
      "?seed=7&expressway&start=35.68124,139.76712&weather=rain&q=a%20b",
    );
  });

  it("adds start at the end when there is none, and makes a query of an empty one", () => {
    expect(withStart("?time=night&traffic=full", "35.1,139.2")).toBe(
      "?time=night&traffic=full&start=35.1,139.2",
    );
    expect(withStart("", "35.1,139.2")).toBe("?start=35.1,139.2");
    expect(withStart("?", "35.1,139.2")).toBe("?start=35.1,139.2");
  });

  it("replaces start=here, and keeps one start where there were several (the first is the one read)", () => {
    expect(withStart("?start=here&seed=1", "35.1,139.2")).toBe("?start=35.1,139.2&seed=1");
    expect(withStart("?start=1,2&seed=1&start=3,4", "35.1,139.2")).toBe("?start=35.1,139.2&seed=1");
  });

  it("does not take a parameter that only begins with start for it", () => {
    expect(withStart("?startle=1&restart=2", "35.1,139.2")).toBe("?startle=1&restart=2&start=35.1,139.2");
  });
});

describe("shouldWriteStart: when the address bar takes the place", () => {
  const base: WriteInput = {
    pos: TOKYO,
    now: 10_000,
    last: { ...TOKYO, at: 5_000 },
    landed: false,
    startedHere: false,
    hasWarped: false,
    avoid: [],
  };

  it("writes at once when nothing was written yet on this page", () => {
    expect(shouldWriteStart({ ...base, last: null })).toBe(true);
  });

  it("waits for 20 m from the last place written", () => {
    expect(shouldWriteStart({ ...base, pos: north(TOKYO, 19) })).toBe(false);
    expect(shouldWriteStart({ ...base, pos: north(TOKYO, 21) })).toBe(true);
  });

  it("waits a second after the last write, however far the car went", () => {
    const last = { ...TOKYO, at: base.now - URL_MIN_MS + 1 };
    expect(shouldWriteStart({ ...base, pos: north(TOKYO, 500), last })).toBe(false);
    expect(
      shouldWriteStart({ ...base, pos: north(TOKYO, 500), last: { ...last, at: base.now - URL_MIN_MS } }),
    ).toBe(true);
  });

  it("writes at once after a warp has put the car down, even a moment after the last write", () => {
    const last = { ...TOKYO, at: base.now - 10 };
    expect(shouldWriteStart({ ...base, last, landed: true, hasWarped: true })).toBe(true);
  });

  it("never writes the browser's own position: nothing before a warp in a session started there", () => {
    const here = TOKYO;
    const held = { ...base, last: null, startedHere: true, avoid: [here] };
    expect(shouldWriteStart(held)).toBe(false);
    expect(shouldWriteStart({ ...held, pos: north(here, 5000) })).toBe(false);
  });

  it("writes after a warp has taken the car away from it, and nothing within the radius (a warp home)", () => {
    const here = TOKYO;
    const away = north(here, HERE_RADIUS_M + 50);
    const near = north(here, HERE_RADIUS_M - 50);
    const warped = { ...base, last: null, landed: true, startedHere: true, hasWarped: true, avoid: [here] };
    expect(shouldWriteStart({ ...warped, pos: away })).toBe(true);
    expect(shouldWriteStart({ ...warped, pos: near })).toBe(false);
  });

  it("keeps out of every place listed, in a session not started there too (a reload, another day)", () => {
    const browserAt = TOKYO;
    const home = north(TOKYO, 3000);
    const avoid = [browserAt, home];
    // Driven 20 m and a second after the last write: due anywhere but near those places.
    const driven = { ...base, last: { ...north(TOKYO, 5000), at: 0 }, avoid };
    expect(shouldWriteStart({ ...driven, pos: north(TOKYO, 6000) })).toBe(true);
    expect(shouldWriteStart({ ...driven, pos: north(browserAt, 900) })).toBe(false);
    expect(shouldWriteStart({ ...driven, pos: north(home, -900) })).toBe(false);
    // Landing there writes nothing either.
    expect(shouldWriteStart({ ...driven, pos: home, landed: true, hasWarped: true })).toBe(false);
  });
});

describe("keepOut: the places the address bar never takes a place near", () => {
  const start = { ...TOKYO, yaw: 0, label: () => "" };
  const far = north(TOKYO, 8000);

  it("is the browser's position the tab holds, the start when it is that position, and a home marked near it", () => {
    const home: Home = { ...far, nearHere: true };
    expect(keepOut({ ...start, here: true }, TOKYO, home)).toEqual([TOKYO, TOKYO, far]);
    expect(keepOut(start, TOKYO, null)).toEqual([TOKYO]);
    expect(keepOut(start, null, home)).toEqual([far]);
  });

  it("is empty with no position held and a home without the mark (a home chosen elsewhere)", () => {
    expect(keepOut(start, null, { ...far })).toEqual([]);
    expect(keepOut(start, null, { ...far, label: "千代田区 丸の内" })).toEqual([]);
  });
});

describe("writeClipboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is true when the write goes through, false when refused or when there is no clipboard (plain http)", async () => {
    const writes: string[] = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void writes.push(t) } });
    expect(await writeClipboard("35.1,139.2")).toBe(true);
    expect(writes).toEqual(["35.1,139.2"]);
    vi.stubGlobal("navigator", {
      clipboard: { writeText: () => Promise.reject(new Error("NotAllowedError")) },
    });
    expect(await writeClipboard("35.1,139.2")).toBe(false);
    vi.stubGlobal("navigator", {});
    expect(await writeClipboard("35.1,139.2")).toBe(false);
  });
});

/** Just enough of the HUD's button: its text (writes counted), its click listener and blur(). */
class FakeLine {
  hidden = false;
  blurred = 0;
  textWrites = 0;
  private text = "—";
  private click: (() => void) | null = null;
  get textContent(): string {
    return this.text;
  }
  set textContent(value: string) {
    this.textWrites++;
    this.text = value;
  }
  addEventListener(_type: string, fn: () => void) {
    this.click = fn;
  }
  blur() {
    this.blurred++;
  }
  press() {
    this.click?.();
  }
}

/** location + history that replaceState changes, with what was asked of them. */
function fakeAddressBar(search: string) {
  const bar = { pathname: "/tokyo-od-game/", search, hash: "#x", replaced: [] as string[], pushed: 0 };
  vi.stubGlobal("location", bar);
  vi.stubGlobal("history", {
    state: { kept: true },
    replaceState: (state: unknown, _title: string, url: string) => {
      expect(state).toEqual({ kept: true });
      bar.replaced.push(url);
      bar.search = url.slice(bar.pathname.length, url.indexOf("#"));
    },
    pushState: () => bar.pushed++,
  });
  return bar;
}

describe("withoutStart: taking ?start= back out", () => {
  it("drops every start pair and leaves the rest byte for byte", () => {
    expect(withoutStart("?seed=7&expressway&start=35.6,139.7&q=a%20b&start=1,2")).toBe(
      "?seed=7&expressway&q=a%20b",
    );
    expect(withoutStart("?start=35.6,139.7")).toBe("");
    expect(withoutStart("")).toBe("");
  });
});

describe("PositionLink: the HUD line and the address bar together", () => {
  const toasts: { text: string; color?: string }[] = [];
  const toast = (text: string, color?: string) => void toasts.push({ text, color });
  const start = { ...TOKYO, yaw: 0, label: () => "" };

  beforeEach(() => {
    toasts.length = 0;
    setLocale("ja");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is off by default: the line hidden and blank, nothing written to the address bar", () => {
    const bar = fakeAddressBar("?seed=1&start=35.6,139.7");
    const line = new FakeLine();
    const link = new PositionLink(line as unknown as HTMLElement, start, toast, null);
    expect(line.hidden).toBe(true);
    link.update(TOKYO.lat, TOKYO.lon, 0, true, null);
    link.landedFromWarp();
    link.update(TOKYO.lat, TOKYO.lon, 5000, true, null);
    expect(line.textWrites).toBe(0);
    expect(bar.replaced).toEqual([]);
    expect(bar.search).toBe("?seed=1&start=35.6,139.7");
  });

  it("turned on shows the line and writes at once; turned off hides it and takes back only what it wrote", () => {
    const bar = fakeAddressBar("?seed=1&start=35.6,139.7");
    const line = new FakeLine();
    const link = new PositionLink(line as unknown as HTMLElement, start, toast, null);
    link.setShown(false);
    expect(bar.replaced).toEqual([]);
    link.setShown(true);
    expect(line.hidden).toBe(false);
    link.update(TOKYO.lat, TOKYO.lon, 100, true, null);
    expect(line.textContent).toBe("35.68124, 139.76713");
    expect(bar.search).toBe("?seed=1&start=35.68124,139.76713");
    link.setShown(false);
    expect(line.hidden).toBe(true);
    expect(bar.search).toBe("?seed=1");
    const p = north(TOKYO, 500);
    link.update(p.lat, p.lon, 9000, true, null);
    expect(bar.search).toBe("?seed=1");

    // Opened with a ?start= and turned off before anything was written: that start stays.
    const opened = fakeAddressBar("?start=35.6,139.7");
    const other = shownLink(new FakeLine() as unknown as HTMLElement, start, toast, null);
    other.setShown(false);
    expect(opened.replaced).toEqual([]);
  });

  it("refreshes the HUD a few times a second, not every frame, and writes its text only when it changes", () => {
    fakeAddressBar("?seed=1");
    const line = new FakeLine();
    const link = shownLink(line as unknown as HTMLElement, start, toast, null);
    for (let frame = 0; frame < 60; frame++)
      link.update(TOKYO.lat, TOKYO.lon + frame * 1e-7, frame * 16.7, false, null);
    // 1 s of frames: the line was due at 0, 250.5, 501, 751.5 ms, and the place moved < 1 m in all.
    expect(line.textWrites).toBe(1);
    expect(line.textContent).toBe("35.68124, 139.76713");
  });

  it("writes ?start= with replaceState only once the car is down, keeps the rest of the URL, never pushes", () => {
    const bar = fakeAddressBar("?seed=1&expressway&start=35.6,139.7");
    const link = shownLink(new FakeLine() as unknown as HTMLElement, start, toast, null);
    link.update(TOKYO.lat, TOKYO.lon, 0, false, null);
    expect(bar.replaced).toEqual([]);
    link.update(TOKYO.lat, TOKYO.lon, 100, true, null);
    expect(bar.replaced).toEqual(["/tokyo-od-game/?seed=1&expressway&start=35.68124,139.76713#x"]);
    const p = north(TOKYO, 30);
    link.update(p.lat, p.lon, 600, true, null);
    expect(bar.replaced).toHaveLength(1);
    link.update(p.lat, p.lon, 1100, true, null);
    expect(bar.replaced).toHaveLength(2);
    expect(bar.search).toBe(`?seed=1&expressway&start=${startValue(p.lat, p.lon)}`);
    expect(bar.pushed).toBe(0);
  });

  it("writes at once where a warp put the car down", () => {
    const bar = fakeAddressBar("");
    const link = shownLink(new FakeLine() as unknown as HTMLElement, start, toast, null);
    link.update(TOKYO.lat, TOKYO.lon, 0, true, null);
    link.landedFromWarp();
    const tower = { lat: 35.658581, lon: 139.745433 };
    link.update(tower.lat, tower.lon, 50, false, null);
    expect(bar.replaced).toHaveLength(1);
    link.update(tower.lat, tower.lon, 60, true, null);
    expect(bar.search).toBe("?start=35.65858,139.74543");
  });

  it("leaves ?start=here alone in a session started at the browser's position until a warp takes the car away", () => {
    const bar = fakeAddressBar("?start=here&seed=3");
    const line = new FakeLine();
    const link = shownLink(line as unknown as HTMLElement, { ...start, here: true }, toast, TOKYO);
    const drove = north(TOKYO, 3000);
    link.update(drove.lat, drove.lon, 5000, true, null);
    expect(bar.replaced).toEqual([]);
    // The HUD still shows it: the player sees where they are.
    expect(line.textContent).toBe(formatLatLon(drove.lat, drove.lon));
    // A warp home lands within the radius: still nothing.
    link.landedFromWarp();
    link.update(TOKYO.lat, TOKYO.lon, 6000, true, null);
    expect(bar.replaced).toEqual([]);
    const far = north(TOKYO, 5000);
    link.landedFromWarp();
    link.update(far.lat, far.lon, 7000, true, null);
    expect(bar.search).toBe(`?start=${startValue(far.lat, far.lon)}&seed=3`);
  });

  it("never writes near the home a here session chose, after a reload at a written URL or on another day", () => {
    // 新宿駅 as the browser's own position; the first drive puts the car (and 自宅) 118 m from it.
    const here = { lat: 35.6896, lon: 139.7006 };
    const carAtStart = { lat: 35.68995, lon: 139.70183 };
    const tower = { lat: 35.658581, lon: 139.745433 };
    const bar = fakeAddressBar("?start=here&seed=3");
    const line = new FakeLine() as unknown as HTMLElement;
    // 1. The here session: 自宅 is marked, and nothing is written there.
    const hereSession = shownLink(line, { ...here, yaw: 0, label: () => "", here: true }, toast, here);
    const home = hereSession.homeToKeep(carAtStart, null);
    expect(home.nearHere).toBe(true);
    hereSession.update(carAtStart.lat, carAtStart.lon, 1000, true, home);
    expect(bar.replaced).toEqual([]);
    // 2. A warp far from it writes the tower, as designed.
    hereSession.landedFromWarp();
    hereSession.update(tower.lat, tower.lon, 2000, true, home);
    expect(bar.search).toBe("?start=35.65858,139.74543&seed=3");
    // 3. That URL loaded again in the same tab (sessionStorage still holds the position), 自宅へ移動.
    const reloaded = shownLink(line, { ...tower, yaw: 0, label: () => "" }, toast, here);
    reloaded.update(tower.lat, tower.lon, 100, true, home);
    reloaded.landedFromWarp();
    reloaded.update(home.lat, home.lon, 5000, true, home);
    expect(bar.search).toBe("?start=35.65858,139.74543&seed=3");
    // 4. Another day: no position held, the default start, 自宅へ移動 again; then driven 1.1 km off.
    const nextDay = shownLink(line, { ...TOKYO, yaw: 0, label: () => "" }, toast, null);
    nextDay.update(TOKYO.lat, TOKYO.lon, 100, true, home);
    expect(bar.search).toBe(`?start=${startValue(TOKYO.lat, TOKYO.lon)}&seed=3`);
    nextDay.landedFromWarp();
    nextDay.update(home.lat, home.lon, 5000, true, home);
    expect(bar.search).toBe(`?start=${startValue(TOKYO.lat, TOKYO.lon)}&seed=3`);
    const off = north(home, HERE_RADIUS_M + 100);
    nextDay.update(off.lat, off.lon, 9000, true, home);
    expect(bar.search).toBe(`?start=${startValue(off.lat, off.lon)}&seed=3`);
    expect(bar.pushed).toBe(0);
  });

  it("marks a home chosen near the browser's position or near the marked home it replaces, and only those", () => {
    const here = TOKYO;
    const line = new FakeLine() as unknown as HTMLElement;
    const holding = shownLink(line, { ...north(TOKYO, 9000), yaw: 0, label: () => "" }, toast, here);
    const plain = shownLink(line, { ...north(TOKYO, 9000), yaw: 0, label: () => "" }, toast, null);
    const nearHere = north(here, 300);
    const across = north(here, 6000);
    expect(holding.homeToKeep({ ...nearHere, label: "千代田区" }, null)).toEqual({
      ...nearHere,
      label: "千代田区",
      nearHere: true,
    });
    // A home judged far says so (false), so it is not taken for one saved before the mark existed.
    expect(holding.homeToKeep(across, null)).toEqual({ ...across, nearHere: false });
    // Another day (no position held): chosen again beside the marked home, the mark stays…
    const marked: Home = { ...nearHere, nearHere: true };
    expect(plain.homeToKeep(north(nearHere, 200), marked).nearHere).toBe(true);
    // …chosen across town, it goes (and a stale mark on the new place is not carried over).
    expect(plain.homeToKeep({ ...across, nearHere: true }, marked)).toEqual({ ...across, nearHere: false });
    expect(plain.homeToKeep(north(nearHere, 200), { ...nearHere })).toEqual({
      ...north(nearHere, 200),
      nearHere: false,
    });
  });

  it("marks a home saved before the mark existed when a tab holding the position near it loads it, and keeps it out on later days", () => {
    // Set by the first drive of an old ?start=here session at 新宿駅: no nearHere in tod.home.
    const legacy: Home = { lat: 35.68995, lon: 139.70183 };
    const tower = { lat: 35.658581, lon: 139.745433 };
    const line = new FakeLine() as unknown as HTMLElement;
    // A tab with no position held, the last start chosen not 現在地: nothing changes, the same object.
    const plain = shownLink(line, startAt(TOKYO), toast, null);
    expect(plain.savedHome(legacy, null)).toBe(legacy);
    expect(plain.savedHome(legacy, "35.65858,139.74543")).toBe(legacy);
    expect(plain.savedHome(null, "here")).toBeNull();
    // A tab holding a position 990 m from it marks it; a home across town is left as it was.
    const holding = shownLink(line, startAt(tower), toast, north(legacy, -990));
    const marked = holding.savedHome(legacy, null);
    expect(marked).toEqual({ ...legacy, nearHere: true });
    expect(holding.savedHome({ ...tower }, null)).toEqual(tower);
    // Marked, it keeps the mark with no position held, and 自宅へ移動 on another day writes nothing.
    expect(plain.savedHome(marked, null)).toBe(marked);
    const bar = fakeAddressBar("?seed=1");
    plain.update(TOKYO.lat, TOKYO.lon, 100, true, marked);
    plain.landedFromWarp();
    const landing = north(legacy, 15);
    plain.update(landing.lat, landing.lon, 5000, true, marked);
    expect(bar.search).toBe(`?seed=1&start=${startValue(TOKYO.lat, TOKYO.lon)}`);
  });

  it("marks an old home when 現在地 was the last start chosen, also on a day the tab holds no position, and leaves a home judged far alone", () => {
    // tod.home of an old ?start=here session at 新宿駅 (no nearHere); tod.start still "here".
    const legacy: Home = { lat: 35.68995, lon: 139.70183 };
    const line = new FakeLine() as unknown as HTMLElement;
    // The position is gone (another day): readStart fell back to 東京駅, and nothing is held.
    const nextDay = shownLink(line, startAt(TOKYO), toast, null);
    const marked = nextDay.savedHome(legacy, "here");
    expect(marked).toEqual({ ...legacy, nearHere: true });
    // Whatever the tab holds: a position far from it (a 現在地 at work) does not keep it unmarked.
    const atWork = shownLink(line, startAt(TOKYO), toast, north(legacy, 8000));
    expect(atWork.savedHome(legacy, "here")).toEqual({ ...legacy, nearHere: true });
    // A home this version judged far (false) is not marked again for "here"…
    const judgedFar: Home = { ...legacy, nearHere: false };
    expect(nextDay.savedHome(judgedFar, "here")).toBe(judgedFar);
    // …but is when a tab holding the position near it loads it, as an unmarked one would be.
    const holding = shownLink(line, startAt(TOKYO), toast, north(legacy, -500));
    expect(holding.savedHome(judgedFar, null)).toEqual({ ...legacy, nearHere: true });
    // Marked, 自宅へ移動 on that day lands 15 m from it and the address bar keeps 東京駅.
    const bar = fakeAddressBar("?seed=20261207");
    nextDay.update(TOKYO.lat, TOKYO.lon, 100, true, marked);
    nextDay.landedFromWarp();
    const landing = north(legacy, 15);
    nextDay.update(landing.lat, landing.lon, 5000, true, marked);
    expect(bar.search).toBe(`?seed=20261207&start=${startValue(TOKYO.lat, TOKYO.lon)}`);
  });

  it("copies the place shown as lat,lon, lets go of the focus, and says so; says when the clipboard refuses", async () => {
    fakeAddressBar("");
    const writes: string[] = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void writes.push(t) } });
    const line = new FakeLine();
    const link = shownLink(line as unknown as HTMLElement, start, toast, null);
    link.update(TOKYO.lat, TOKYO.lon, 0, false, null);
    line.press();
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    expect(line.blurred).toBe(1);
    expect(writes).toEqual(["35.68124,139.76713"]);
    expect(toasts[0].text).toBe("緯度・経度をコピーしました: 35.68124,139.76713");

    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    setLocale("en");
    expect(await link.copy()).toBe(false);
    expect(toasts[1].text).toBe("Couldn't copy (the clipboard isn't allowed): 35.68124,139.76713");
    setLocale("zh");
    vi.stubGlobal("navigator", {});
    await link.copy();
    expect(toasts[2].text).toBe("无法复制（剪贴板未获允许）：35.68124,139.76713");
  });

  it("copies nothing before the HUD has shown a place", async () => {
    fakeAddressBar("");
    const link = shownLink(new FakeLine() as unknown as HTMLElement, start, toast, null);
    expect(await link.copy()).toBe(false);
    expect(toasts).toEqual([]);
  });
});

describe("unlistedStart: the start picker after a reload at a written ?start=", () => {
  const current = { lat: 35.68193, lon: 139.76573 };
  const listed = ["", "here", "35.658581,139.745433"];

  it("takes a written place that rounds onto a listed station for that station, as readStart does", () => {
    // 東京タワー written to 5 decimals: readStart names it the tower (within 1e-5°), so the list must too.
    const written = "35.65858,139.74543";
    expect(unlistedStart(written, { lat: 35.65858, lon: 139.74543 }, listed)).toBeNull();
    expect(listedStart(written, listed)).toBe("35.658581,139.745433");
    expect(listedStart("35.65860,139.74543", listed)).toBeNull();
    expect(listedStart("here", listed)).toBe("here");
    expect(listedStart("", listed)).toBe("");
  });

  it("gives the place its own entry when no entry has the value readStart took", () => {
    expect(unlistedStart("35.68193,139.76573", current, listed)).toEqual(current);
  });

  it("gives none to a listed entry, to here, to the default, or to a place readStart refused", () => {
    expect(unlistedStart("35.658581,139.745433", { lat: 35.658581, lon: 139.745433 }, listed)).toBeNull();
    expect(unlistedStart("here", current, listed)).toBeNull();
    expect(unlistedStart("", current, listed)).toBeNull();
    // Out of the 23 wards: readStart fell back to the default place, so `current` is elsewhere.
    expect(unlistedStart("34.0,135.0", current, listed)).toBeNull();
  });
});

describe("readStart marks the browser's own position", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sessionHere gives the position the tab holds whatever the URL asks, and null when none or outside", () => {
    vi.stubGlobal("location", { search: "?start=35.65858,139.74543" });
    vi.stubGlobal("sessionStorage", { getItem: () => JSON.stringify({ lat: 35.69, lon: 139.7 }) });
    expect(sessionHere()).toEqual({ lat: 35.69, lon: 139.7 });
    vi.stubGlobal("sessionStorage", { getItem: () => JSON.stringify({ lat: 34.0, lon: 135.0 }) });
    expect(sessionHere()).toBeNull();
    vi.stubGlobal("sessionStorage", { getItem: () => "{broken" });
    expect(sessionHere()).toBeNull();
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
    });
    expect(sessionHere()).toBeNull();
  });

  it("sets here only for ?start=here with a stored position", () => {
    const fallback = { ...TOKYO, yaw: 1, label: () => "" };
    vi.stubGlobal("location", { search: "?start=here" });
    vi.stubGlobal("sessionStorage", {
      getItem: () => JSON.stringify({ lat: 35.69, lon: 139.7 }),
    });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    const here = readStart(fallback, []);
    expect({ lat: here.lat, lon: here.lon, here: here.here }).toEqual({ lat: 35.69, lon: 139.7, here: true });
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    expect(readStart(fallback, []).here).toBeUndefined();
  });
});
