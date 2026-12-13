import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { chromeForTestingPaths } from "../scripts/qa/browser.mjs";

const APP = "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});
const place = (home: string, path: string) => {
  mkdirSync(dirname(join(home, path)), { recursive: true });
  writeFileSync(join(home, path), "");
};

it("finds Chrome for Testing in Puppeteer's and Playwright's caches, newest build first", () => {
  const home = mkdtempSync(join(tmpdir(), "qa-home-"));
  homes.push(home);
  place(home, `.cache/puppeteer/chrome/mac_arm-99.0.1/chrome-mac-arm64/${APP}`);
  place(home, `.cache/puppeteer/chrome/mac_arm-131.0.6778.85/chrome-mac-arm64/${APP}`);
  place(home, `Library/Caches/ms-playwright/chromium-998/chrome-mac/${APP}`);
  place(home, `Library/Caches/ms-playwright/chromium-1150/chrome-mac-arm64/${APP}`);
  // A Playwright folder of another browser, and a build without the app: neither is a Chrome.
  mkdirSync(join(home, "Library/Caches/ms-playwright/webkit-2000"), { recursive: true });
  mkdirSync(join(home, ".cache/puppeteer/chrome/mac_arm-140.0/chrome-mac-arm64"), { recursive: true });
  const found = chromeForTestingPaths(home).filter((p) => p.startsWith(home));
  expect(
    found.map((p) =>
      p
        .slice(home.length + 1)
        .split("/")
        .slice(0, -4)
        .join("/"),
    ),
  ).toEqual([
    ".cache/puppeteer/chrome/mac_arm-131.0.6778.85/chrome-mac-arm64",
    ".cache/puppeteer/chrome/mac_arm-99.0.1/chrome-mac-arm64",
    "Library/Caches/ms-playwright/chromium-1150/chrome-mac-arm64",
    "Library/Caches/ms-playwright/chromium-998/chrome-mac",
  ]);
});

it("finds none in a home without them", () => {
  const home = mkdtempSync(join(tmpdir(), "qa-home-"));
  homes.push(home);
  expect(chromeForTestingPaths(home).filter((p) => p.startsWith(home))).toEqual([]);
});
