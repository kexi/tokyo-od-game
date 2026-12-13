import { bindText, setI18nText, t } from "./i18n";
import { log } from "./log";

/**
 * The data notice before anything large is downloaded (knowledge/data-notice.md): the game streams
 * the 3D town (PLATEAU), the GSI map and aerial photo tiles, and its own bundle is a few MB: a
 * first start on a computer took about 1–1.6 GB before the car moved (DATA_SIZES), and every new
 * place more. A player on a metered line (mobile data,
 * tethering, a capped plan) is told the sizes and asked first; nothing of the game (main.ts and all
 * it imports) is fetched until they say yes (src/start.ts imports it only then).
 *
 * Asked once per tab (a reload to change 画質 or the start place does not ask again), and never
 * again once 「次回から表示しない」 was ticked.
 */

/**
 * What a first start downloads before the car moves, in MB on the wire (compressed), lowest and
 * highest of five start places (新宿・浅草・池袋・渋谷・東京駅), from scripts/qa/measure-download.ts on
 * the published game with an empty cache, 2026-12-13 (knowledge/data-notice.md has the runs). Almost
 * all of it is PLATEAU's buildings, the near town and the far skyline; the game's own files are about
 * 20 MB. A phone (its 画質 and lighter town) takes far less. The split before and after スタート moves
 * with the line's speed, so only the whole is said. Driving on to new places adds more.
 */
export const DATA_SIZES = {
  desktop: { min: 958, max: 1566 },
  phone: { min: 255, max: 594 },
} as const;

/** localStorage: "skip" once 「次回から表示しない」 was ticked. */
export const SKIP_KEY = "tod.dataNotice";
/** sessionStorage: "ok" once this tab said yes (reloads in the same tab do not ask again). */
export const SESSION_KEY = "tod.dataNotice";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Whether to ask: not when this tab said yes already or the player said never to. */
export function shouldAsk(local: Store | null, session: Store | null): boolean {
  const read = (store: Store | null, key: string) => {
    try {
      return store?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const isSkipped = read(local, SKIP_KEY) === "skip";
  const isAnswered = read(session, SESSION_KEY) === "ok";
  return !isSkipped && !isAnswered;
}

/** Remembers the yes for the tab, and for good when `isForever` (the box ticked). */
export function remember(local: Store | null, session: Store | null, isForever: boolean): void {
  try {
    session?.setItem(SESSION_KEY, "ok");
    if (isForever) local?.setItem(SKIP_KEY, "skip");
  } catch {
    // Storage blocked (a private window): asked again on the next load, which is the safe side.
  }
}

/** navigator.connection where the browser has it (Chrome on Android; not Safari or Firefox). */
type Connection = { type?: string; saveData?: boolean; effectiveType?: string };

/**
 * The line looks metered: a phone network, or data saver on. Only a hint: most browsers say
 * nothing, and a phone's Wi-Fi tethered to another phone reads as Wi-Fi. The notice shows for
 * everyone either way; this adds the red line.
 */
export function looksMetered(connection: Connection | undefined): boolean {
  if (!connection) return false;
  const isCellular = connection.type === "cellular";
  return isCellular || connection.saveData === true;
}

function storage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return typeof window === "undefined" ? null : window[kind];
  } catch {
    return null;
  }
}

/**
 * A range said loosely and never smaller than measured: in GB to 0.1 once it reaches 1,000 MB
 * (0.9〜1.6 GB), else in MB to 50 (250〜600 MB); the low end rounded down, the high end up.
 */
export function rangeText(range: { min: number; max: number }): {
  key: "dataNotice.rangeGb" | "dataNotice.rangeMb";
  min: string;
  max: string;
} {
  if (range.max >= 1000) {
    const gb = (mb: number, round: (x: number) => number) => (round(mb / 100) / 10).toFixed(1);
    return { key: "dataNotice.rangeGb", min: gb(range.min, Math.floor), max: gb(range.max, Math.ceil) };
  }
  const mb = (v: number, round: (x: number) => number) => String(round(v / 50) * 50);
  return { key: "dataNotice.rangeMb", min: mb(range.min, Math.floor), max: mb(range.max, Math.ceil) };
}
const size = (range: { min: number; max: number }) => {
  const { key, min, max } = rangeText(range);
  return t(key, { min, max });
};

/**
 * Resolves once the player agrees to the download (at once when not asked). The title screen stays
 * up behind the dialog with its line saying it waits; やめる leaves the page as it is with a button
 * to ask again, so nothing is fetched until a yes.
 */
export function confirmDataUse(doc: Document = document): Promise<void> {
  const local = storage("localStorage");
  const session = storage("sessionStorage");
  if (!shouldAsk(local, session)) return Promise.resolve();
  const dialog = doc.querySelector<HTMLDialogElement>("#data-notice");
  // A page without the dialog (an old cached index.html with a new script) goes on as before.
  if (!dialog) return Promise.resolve();
  const status = doc.querySelector("#loading-status");
  const reopen = doc.querySelector<HTMLButtonElement>("#data-notice-reopen");
  const ok = doc.querySelector<HTMLButtonElement>("#data-notice-ok");
  const cancel = doc.querySelector<HTMLButtonElement>("#data-notice-cancel");
  const never = doc.querySelector<HTMLInputElement>("#data-notice-never");
  const metered = doc.querySelector<HTMLElement>("#data-notice-metered");
  const sizes: Array<[string, () => string]> = [
    ["#data-notice-desktop-size", () => size(DATA_SIZES.desktop)],
    ["#data-notice-phone-size", () => size(DATA_SIZES.phone)],
  ];
  for (const [sel, render] of sizes) {
    const el = doc.querySelector(sel);
    if (el) bindText(el, render);
  }
  const connection = (navigator as Navigator & { connection?: Connection }).connection;
  const isMetered = looksMetered(connection);
  if (metered) metered.hidden = !isMetered;

  return new Promise((resolve) => {
    const ask = () => {
      if (status) setI18nText(status, "dataNotice.waiting");
      if (reopen) reopen.hidden = true;
      dialog.showModal();
      ok?.focus();
    };
    const decline = () => {
      if (dialog.open) dialog.close();
      if (status) setI18nText(status, "dataNotice.declined");
      if (reopen) reopen.hidden = false;
      log("data_notice_answered", { accepted: false, forever: false, metered: isMetered });
    };
    ok?.addEventListener("click", () => {
      const isForever = never?.checked === true;
      remember(local, session, isForever);
      dialog.close();
      if (reopen) reopen.hidden = true;
      if (status) setI18nText(status, "loading.data");
      log("data_notice_answered", { accepted: true, forever: isForever, metered: isMetered });
      resolve();
    });
    cancel?.addEventListener("click", decline);
    // Esc closes a modal dialog by itself (its cancel event): the same as やめる.
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      decline();
    });
    reopen?.addEventListener("click", ask);
    ask();
  });
}
