/**
 * Release notes: what changed in each version, written once in release-notes/<version>.<lang>.md
 * and read by the game (the title screen's 更新内容), the macOS app (native/src/ReleaseNotes.cpp)
 * and the GitHub Release (scripts/releaseNotes.ts). knowledge/release-version.md.
 *
 * A note is a small Markdown subset, so all three can read it without a Markdown library:
 * front matter with `date: YYYY-MM-DD`, then paragraphs, `###` headings, `- ` lists, and inside
 * a line `**strong**`, `` `code` `` and `[text](https://…)`. Anything else stays plain text.
 *
 * Pure parts here; releaseNotesDialog.ts draws them.
 */

export type NoteLocale = "ja" | "en";

export type Inline = { text: string; strong?: true; code?: true; href?: string };

export type NoteBlock =
  | { kind: "heading"; text: Inline[] }
  | { kind: "paragraph"; text: Inline[] }
  | { kind: "list"; items: Inline[][] };

export type ReleaseNote = { version: string; date: string; blocks: NoteBlock[] };

const VERSION = /^\d+\.\d+\.\d+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** `**strong**`, `` `code` `` or `[text](url)`, whichever comes first. */
const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** The pieces of one line: plain text, strong, code and links (only https links; others stay text). */
export function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  const plain = (text: string) => {
    if (text) out.push({ text });
  };
  let at = 0;
  for (const m of line.matchAll(INLINE)) {
    plain(line.slice(at, m.index));
    if (m[1] !== undefined) out.push({ text: m[1], strong: true });
    else if (m[2] !== undefined) out.push({ text: m[2], code: true });
    else if (m[4].startsWith("https://")) out.push({ text: m[3], href: m[4] });
    else plain(m[3]);
    at = m.index + m[0].length;
  }
  plain(line.slice(at));
  return out;
}

/** The front matter's date and the body after it; throws when the note has no date. */
function splitFrontMatter(source: string): { date: string; body: string } {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") throw new Error("release note without front matter");
  const end = lines.indexOf("---", 1);
  if (end < 0) throw new Error("release note front matter is not closed");
  let date = "";
  for (const line of lines.slice(1, end)) {
    const m = /^date:\s*(\S+)\s*$/.exec(line);
    if (m) date = m[1];
  }
  if (!DAY.test(date)) throw new Error(`release note date "${date}" is not YYYY-MM-DD`);
  return { date, body: lines.slice(end + 1).join("\n") };
}

/** One note file (release-notes/<version>.<lang>.md). */
export function parseNote(version: string, source: string): ReleaseNote {
  if (!VERSION.test(version)) throw new Error(`release note version "${version}" is not X.Y.Z`);
  const { date, body } = splitFrontMatter(source);
  const blocks: NoteBlock[] = [];
  // What is open: the lines of a paragraph, or the items of a list (never both).
  const open: { paragraph: string[]; list: Inline[][] | null } = { paragraph: [], list: null };
  const flush = () => {
    if (open.paragraph.length)
      blocks.push({ kind: "paragraph", text: parseInline(open.paragraph.join(" ")) });
    if (open.list) blocks.push({ kind: "list", items: open.list });
    open.paragraph = [];
    open.list = null;
  };
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (heading) {
      flush();
      blocks.push({ kind: "heading", text: parseInline(heading[1]) });
    } else if (item) {
      if (open.paragraph.length) flush();
      (open.list ??= []).push(parseInline(item[1]));
    } else if (open.list && raw.startsWith(" ")) {
      // A wrapped list item: an indented line continues the item above it.
      open.list[open.list.length - 1].push({ text: " " }, ...parseInline(line));
    } else {
      if (open.list) flush();
      open.paragraph.push(line);
    }
  }
  flush();
  return { version, date, blocks };
}

/** Newer first: 1.10.0 before 1.9.0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
  return 0;
}

/** `<version>` and `<lang>` of a note's path (any folder), or null for another file. */
export function notePath(path: string): { version: string; locale: NoteLocale } | null {
  const m = /(?:^|\/)(\d+\.\d+\.\d+)\.(ja|en)\.md$/.exec(path);
  return m ? { version: m[1], locale: m[2] as NoteLocale } : null;
}

/**
 * The notes in one language, newest first, from note files by path. A version without a note in
 * that language falls back to the other one (`fallback` says which versions did).
 */
export function notesIn(
  files: Readonly<Record<string, string>>,
  locale: NoteLocale,
): { notes: ReleaseNote[]; fallback: string[] } {
  const byVersion = new Map<string, Partial<Record<NoteLocale, string>>>();
  for (const [path, source] of Object.entries(files)) {
    const at = notePath(path);
    if (!at) continue;
    const entry = byVersion.get(at.version) ?? {};
    entry[at.locale] = source;
    byVersion.set(at.version, entry);
  }
  const other: NoteLocale = locale === "ja" ? "en" : "ja";
  const notes: ReleaseNote[] = [];
  const fallback: string[] = [];
  for (const [version, sources] of byVersion) {
    const source = sources[locale] ?? sources[other];
    if (source === undefined) continue;
    if (sources[locale] === undefined) fallback.push(version);
    notes.push(parseNote(version, source));
  }
  notes.sort((a, b) => compareVersions(a.version, b.version));
  return { notes, fallback: fallback.sort(compareVersions) };
}

/** A note's text after its front matter, as written (for the GitHub Release). */
export function noteBody(source: string): string {
  return splitFrontMatter(source).body.trim();
}

const PLAY_URL = "https://kexi.github.io/tokyo-od-game/";
const REPO_URL = "https://github.com/kexi/tokyo-od-game";

/**
 * The GitHub Release's text for `version`: the Japanese note, the play link and the compare link
 * from the version before, then the English note (scripts/releaseNotes.ts, `just release-notes`).
 */
export function releaseBody(
  version: string,
  sources: { ja: string; en: string },
  previous: string | null,
): string {
  parseNote(version, sources.ja);
  parseNote(version, sources.en);
  const compare = previous
    ? `\n\n全ての変更は [v${previous}...v${version}](${REPO_URL}/compare/v${previous}...v${version}) を見てください。`
    : "";
  return `${noteBody(sources.ja)}\n\n▶ **ブラウザで遊ぶ:** ${PLAY_URL}${compare}\n\n---\n\n${noteBody(sources.en)}\n`;
}
