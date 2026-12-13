import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DATA_SIZES,
  looksMetered,
  rangeText,
  remember,
  SESSION_KEY,
  shouldAsk,
  SKIP_KEY,
} from "../src/dataNotice";

/** A Storage stand-in: a Map, or one that throws as a blocked one does. */
const store = (entries: Record<string, string> = {}) => {
  const m = new Map(Object.entries(entries));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const blocked = {
  getItem: (): string | null => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("SecurityError");
  },
};

describe("データ量のお知らせ (src/dataNotice.ts)", () => {
  it("asks a new player, and not again in the tab once they said yes", () => {
    const local = store();
    const session = store();
    expect(shouldAsk(local, session)).toBe(true);
    remember(local, session, false);
    expect(session.m.get(SESSION_KEY)).toBe("ok");
    expect(local.m.has(SKIP_KEY)).toBe(false);
    expect(shouldAsk(local, session)).toBe(false);
    // A new tab (an empty sessionStorage) asks again.
    expect(shouldAsk(local, store())).toBe(true);
  });

  it("never asks again once 次回から表示しない was ticked", () => {
    const local = store();
    remember(local, store(), true);
    expect(local.m.get(SKIP_KEY)).toBe("skip");
    expect(shouldAsk(local, store())).toBe(false);
  });

  it("asks when storage is blocked or missing (the safe side)", () => {
    expect(shouldAsk(blocked, blocked)).toBe(true);
    expect(shouldAsk(null, null)).toBe(true);
    expect(() => remember(blocked, blocked, true)).not.toThrow();
  });

  it("reads mobile data and data saver as metered, and an unknown line as not", () => {
    expect(looksMetered({ type: "cellular" })).toBe(true);
    expect(looksMetered({ type: "wifi", saveData: true })).toBe(true);
    expect(looksMetered({ type: "wifi", saveData: false })).toBe(false);
    expect(looksMetered({ effectiveType: "4g" })).toBe(false);
    expect(looksMetered(undefined)).toBe(false);
  });

  it("says the measured ranges loosely, never under what was measured", () => {
    expect(rangeText(DATA_SIZES.desktop)).toEqual({ key: "dataNotice.rangeGb", min: "0.9", max: "1.6" });
    expect(rangeText(DATA_SIZES.phone)).toEqual({ key: "dataNotice.rangeMb", min: "250", max: "600" });
    expect(rangeText({ min: 1000, max: 1000 })).toEqual({
      key: "dataNotice.rangeGb",
      min: "1.0",
      max: "1.0",
    });
    expect(rangeText({ min: 51, max: 99 })).toEqual({ key: "dataNotice.rangeMb", min: "50", max: "100" });
    for (const { min, max } of Object.values(DATA_SIZES)) expect(0 < min && min <= max).toBe(true);
  });

  it("loads the game only through start.ts, which asks first", () => {
    const root = join(import.meta.dirname, "..");
    const html = readFileSync(join(root, "index.html"), "utf8");
    const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    expect(scripts).toContain("./src/start.ts");
    expect(scripts).not.toContain("./src/main.ts");
    const start = readFileSync(join(root, "src/start.ts"), "utf8");
    // main is imported dynamically after the answer, never statically (a static import is fetched with the page).
    expect(start).not.toMatch(/^import[^;]*["']\.\/main["']/m);
    expect(start.indexOf("await confirmDataUse()")).toBeLessThan(start.indexOf('import("./main")'));
    for (const id of [
      "data-notice",
      "data-notice-ok",
      "data-notice-cancel",
      "data-notice-never",
      "data-notice-reopen",
    ])
      expect(html).toContain(`id="${id}"`);
  });
});
