import { describe, expect, it } from "vitest";
import { setLocale } from "../src/i18n";
import { gitRelease, jstDay } from "../src/release";
import { releaseText } from "../src/releaseLabel";

const git = (answers: Record<string, string>) => (_command: string, args: readonly string[]) => {
  const answer = answers[args[0]];
  if (answer === undefined) throw new Error("not a git repository");
  return answer;
};

describe("release (version line on the title screen)", () => {
  it("dates a release by the commit's day in Japan", () => {
    expect(jstDay("2026-12-19T09:30:00+09:00")).toBe("2026-12-19");
    // 15:30 UTC is already the next day in Tokyo.
    expect(jstDay("2026-12-18T15:30:00Z")).toBe("2026-12-19");
    expect(jstDay("2026-12-18T14:59:59Z")).toBe("2026-12-18");
    expect(jstDay("not a date")).toBe("");
  });

  it("reads the commit and its date from git", () => {
    const run = git({ "rev-parse": "9e4e935\n", log: "2026-12-19T00:30:35Z\n" });
    expect(gitRelease(run, "1.1.0")).toEqual({ version: "1.1.0", commit: "9e4e935", date: "2026-12-19" });
  });

  it("still names the version without git", () => {
    expect(gitRelease(git({}), "1.1.0")).toEqual({ version: "1.1.0", commit: "nogit", date: "" });
  });

  it("writes the line in each language, without a date when there is none", () => {
    const release = { version: "1.1.0", commit: "9e4e935", date: "2026-12-19" };
    setLocale("ja");
    expect(releaseText(release)).toBe("バージョン 1.1.0（9e4e935）・2026-12-19 リリース");
    expect(releaseText({ ...release, date: "" })).toBe("バージョン 1.1.0（9e4e935）");
    setLocale("en");
    expect(releaseText(release)).toBe("Version 1.1.0 (9e4e935) · released 2026-12-19");
    setLocale("zh");
    expect(releaseText(release)).toBe("版本 1.1.0（9e4e935）· 2026-12-19 发布");
    setLocale("ja");
  });
});
