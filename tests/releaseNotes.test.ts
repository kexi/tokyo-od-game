import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isNewToPlayer } from "../src/releaseNotesButton";
import { compareVersions, notePath, notesIn, parseInline, parseNote, releaseBody } from "../src/releaseNotes";

const root = join(import.meta.dirname, "..");
const dir = join(root, "release-notes");
const files: Record<string, string> = Object.fromEntries(
  readdirSync(dir).map((name) => [`../release-notes/${name}`, readFileSync(join(dir, name), "utf8")]),
);
const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;

describe("release-notes/ (the notes the game, the Mac app and the GitHub Release read)", () => {
  it("holds only <version>.ja.md / <version>.en.md, both languages for every version", () => {
    const names = Object.keys(files).map((p) => p.split("/").pop() ?? "");
    for (const name of names) expect(notePath(name), name).not.toBeNull();
    const versions = new Set(names.map((n) => notePath(n)?.version));
    for (const v of versions) {
      expect(names, `${v} in Japanese`).toContain(`${v}.ja.md`);
      expect(names, `${v} in English`).toContain(`${v}.en.md`);
    }
  });

  it("has a note for package.json's version, so every release comes with one", () => {
    expect(Object.keys(files)).toContain(`../release-notes/${version}.ja.md`);
    expect(Object.keys(files)).toContain(`../release-notes/${version}.en.md`);
  });

  it("parses every note: a date, something to say, the same date in both languages", () => {
    const ja = notesIn(files, "ja");
    const en = notesIn(files, "en");
    expect(ja.fallback).toEqual([]);
    expect(en.fallback).toEqual([]);
    expect(ja.notes.map((n) => n.version)).toEqual(en.notes.map((n) => n.version));
    for (const [i, note] of ja.notes.entries()) {
      expect(note.date, note.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(note.date, note.version).toBe(en.notes[i].date);
      expect(note.blocks.length, note.version).toBeGreaterThan(0);
    }
  });

  it("lists the newest version first and dates never go backwards", () => {
    const { notes } = notesIn(files, "ja");
    expect(notes[0].version).toBe(version);
    for (let i = 1; i < notes.length; i++) expect(notes[i - 1].date >= notes[i].date).toBe(true);
  });
});

describe("the note format", () => {
  it("reads headings, paragraphs, lists and wrapped items", () => {
    const note = parseNote(
      "1.4.0",
      "---\ndate: 2027-01-02\n---\n\nIntro line\ncontinued.\n\n### New\n\n- one\n  more\n- **two**\n",
    );
    expect(note).toEqual({
      version: "1.4.0",
      date: "2027-01-02",
      blocks: [
        { kind: "paragraph", text: [{ text: "Intro line continued." }] },
        { kind: "heading", text: [{ text: "New" }] },
        {
          kind: "list",
          items: [[{ text: "one" }, { text: " " }, { text: "more" }], [{ text: "two", strong: true }]],
        },
      ],
    });
  });

  it("keeps strong, code and https links, and leaves other links as text", () => {
    expect(parseInline("a **b** `c` [d](https://x.example) [e](javascript:x) f")).toEqual([
      { text: "a " },
      { text: "b", strong: true },
      { text: " " },
      { text: "c", code: true },
      { text: " " },
      { text: "d", href: "https://x.example" },
      { text: " " },
      { text: "e" },
      { text: " f" },
    ]);
  });

  it("refuses a note without a date or with a version that is not X.Y.Z", () => {
    expect(() => parseNote("1.4.0", "no front matter")).toThrow();
    expect(() => parseNote("1.4.0", "---\ntitle: x\n---\nbody")).toThrow();
    expect(() => parseNote("v1.4", "---\ndate: 2027-01-02\n---\nbody")).toThrow();
  });

  it("orders versions by number, not by text", () => {
    expect(["1.9.0", "1.10.0", "1.3.1", "2.0.0"].sort(compareVersions)).toEqual([
      "2.0.0",
      "1.10.0",
      "1.9.0",
      "1.3.1",
    ]);
  });

  it("falls back to the other language for a version written in one only", () => {
    const one = { "../release-notes/1.4.0.ja.md": "---\ndate: 2027-01-02\n---\n日本語だけ" };
    const { notes, fallback } = notesIn(one, "en");
    expect(fallback).toEqual(["1.4.0"]);
    expect(notes[0].blocks).toEqual([{ kind: "paragraph", text: [{ text: "日本語だけ" }] }]);
  });
});

describe("the GitHub Release's text (just release-notes)", () => {
  it("joins the Japanese note, the play and compare links, and the English note", () => {
    const body = releaseBody(
      "1.4.0",
      { ja: "---\ndate: 2027-01-02\n---\n\n日本語\n", en: "---\ndate: 2027-01-02\n---\n\nEnglish\n" },
      "1.3.1",
    );
    expect(body).toBe(
      "日本語\n\n▶ **ブラウザで遊ぶ:** https://kexi.github.io/tokyo-od-game/\n\n" +
        "全ての変更は [v1.3.1...v1.4.0](https://github.com/kexi/tokyo-od-game/compare/v1.3.1...v1.4.0) を見てください。" +
        "\n\n---\n\nEnglish\n",
    );
  });
});

describe("更新内容's mark", () => {
  it("marks a version the player has not read the notes of, but not on a first visit", () => {
    expect(isNewToPlayer(null, "1.4.0")).toBe(false);
    expect(isNewToPlayer("1.4.0", "1.4.0")).toBe(false);
    expect(isNewToPlayer("1.3.1", "1.4.0")).toBe(true);
  });
});
