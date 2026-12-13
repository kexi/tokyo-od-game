import { describe, expect, it } from "vitest";
import { screenshotFileName } from "../src/game/screenshot";

describe("screenshotFileName", () => {
  it("names the picture by the local date and time", () => {
    expect(screenshotFileName(new Date(2026, 11, 13, 9, 5, 7))).toBe("tokyo-open-drive-20261213-090507.png");
  });

  it("sorts in the order the pictures were taken", () => {
    const names = [new Date(2026, 0, 2, 23, 59, 59), new Date(2026, 9, 1, 0, 0, 0)].map(screenshotFileName);
    expect([...names].sort()).toEqual(names);
  });
});
