import { RELEASE } from "./release";

/** The last version whose notes the player saw (or that was current on their first visit). */
export const SEEN_KEY = "tod.seenVersion";

/**
 * Whether 更新内容 is marked as new: only for a returning player on a version they have not
 * opened the notes of. A first visit just remembers the version, so a new player is not told
 * that everything is new.
 */
export function isNewToPlayer(seen: string | null, version: string): boolean {
  return seen !== null && seen !== version;
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function remember(version: string): void {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {
    // Private mode or storage off: the mark just comes back next time.
  }
}

/**
 * Wires every `[data-release-notes]` button (the title screen's 更新内容, next to the version):
 * opens the notes (loaded on the first click), marked while this version's notes are unread.
 */
export function bindReleaseNotesButtons(root: ParentNode = document): void {
  const buttons = [...root.querySelectorAll<HTMLButtonElement>("[data-release-notes]")];
  if (buttons.length === 0) return;
  const { version } = RELEASE;
  const seen = readSeen();
  if (seen === null) remember(version);
  const fresh = isNewToPlayer(seen, version);
  for (const button of buttons) {
    button.classList.toggle("is-new", fresh);
    button.addEventListener("click", () => {
      for (const b of buttons) b.classList.remove("is-new");
      remember(version);
      void import("./releaseNotesDialog").then((m) => m.openReleaseNotes());
    });
  }
}
