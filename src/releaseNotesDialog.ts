import { getLocale, onLocaleChange, t } from "./i18n";
import { RELEASE } from "./release";
import { type Inline, type NoteBlock, notesIn, type ReleaseNote } from "./releaseNotes";

/**
 * リリースノート: the dialog the title screen's 更新内容 opens (releaseNotesButton.ts), every
 * version newest first, in the player's language (中文 reads the English notes; there are none in
 * Chinese). Loaded only when opened, so the notes are not in the title screen's first scripts.
 */
const FILES = import.meta.glob<string>("../release-notes/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

function inline(parts: readonly Inline[]): Node[] {
  return parts.map((part) => {
    if (part.href) {
      const a = document.createElement("a");
      a.href = part.href;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = part.text;
      return a;
    }
    if (part.strong || part.code) {
      const el = document.createElement(part.strong ? "strong" : "code");
      el.textContent = part.text;
      return el;
    }
    return document.createTextNode(part.text);
  });
}

function block(b: NoteBlock): HTMLElement {
  if (b.kind === "list") {
    const ul = document.createElement("ul");
    for (const item of b.items) {
      const li = document.createElement("li");
      li.append(...inline(item));
      ul.append(li);
    }
    return ul;
  }
  const el = document.createElement(b.kind === "heading" ? "h4" : "p");
  el.append(...inline(b.text));
  return el;
}

function section(note: ReleaseNote): HTMLElement {
  const el = document.createElement("section");
  const head = document.createElement("h3");
  head.textContent = t("releaseNotes.version", { version: note.version, date: note.date });
  if (note.version === RELEASE.version) {
    el.classList.add("current");
    const mark = document.createElement("span");
    mark.className = "release-notes-current";
    mark.textContent = t("releaseNotes.current");
    head.append(mark);
  }
  el.append(head, ...note.blocks.map(block));
  return el;
}

function render(dialog: HTMLDialogElement): void {
  const locale = getLocale();
  const { notes, fallback } = notesIn(FILES, locale === "ja" ? "ja" : "en");
  const body = dialog.querySelector<HTMLElement>("#release-notes-body");
  const other = dialog.querySelector<HTMLElement>("#release-notes-other");
  if (other) other.hidden = locale !== "zh" && fallback.length === 0;
  body?.replaceChildren(...notes.map(section));
}

let bound = false;

/** Open the dialog (index.html's #release-notes) at the top, the newest version first. */
export function openReleaseNotes(): void {
  const dialog = document.querySelector<HTMLDialogElement>("#release-notes");
  if (!dialog) return;
  if (!bound) {
    bound = true;
    onLocaleChange(() => {
      if (dialog.open) render(dialog);
    });
  }
  render(dialog);
  dialog.showModal();
  dialog.scrollTop = 0;
}
