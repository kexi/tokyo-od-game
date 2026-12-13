import * as i18n from "../i18n";
import { FADE_MS, type ArrivalKind, type ArrivalView } from "./arrival";

/**
 * The loading screen after a 移動 or スタート (index.html dialog#arrival; when it lifts: arrival.ts).
 *
 * A modal dialog: the keys and the pad already drop everything while a `dialog:modal` is open
 * (input.ts, gamepad.ts), so pause, 設定, 移動, R and the camera need no gate of their own, and the top
 * layer covers the HUD, the touch controls and the toasts. Why not a section like the title's
 * #loading: each of those would need its own check, and a key forgotten would act under the screen.
 */
export class ArrivalScreen {
  /** Whether the screen should be up: a close it did not ask for opens it again. */
  private isWanted = false;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the stage line, the town's % and the bar last showed, to touch the page only on a change. */
  private shownStage = "";
  private shownPercent = "";
  private shownWidth = "";

  /**
   * `stage` is a live region read out as the stage changes; `percent`, beside it, is not (aria-hidden):
   * the town's % changes every frame or two, and each change was read out.
   */
  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly title: HTMLElement,
    private readonly stage: HTMLElement,
    private readonly percent: HTMLElement,
    private readonly bar: HTMLElement,
  ) {
    // Esc, or a pad's 閉じる through requestClose: the screen stays until the world is ready (as the
    // parking dialog does).
    dialog.addEventListener("cancel", (e) => e.preventDefault());
    // Esc's keydown itself, before the dialog acts on it: a second Esc with no gesture between closes a
    // modal without a cancel in Chrome, and the screen was down for a frame (HUD and the last place
    // seen) before the close below put it back (review r2: 6 of 24 closes caught down).
    window.addEventListener(
      "keydown",
      (e) => {
        const isEscapeUnder = e.key === "Escape" && this.isWanted;
        if (isEscapeUnder) e.preventDefault();
      },
      { capture: true },
    );
    // A close nobody here asked for (a pad's close() where requestClose is missing): straight back up.
    dialog.addEventListener("close", () => {
      if (this.isWanted) this.dialog.showModal();
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  /** Up for `kind` to `label` (a warp's place), the bar empty; a fade in progress is called off. */
  open(kind: ArrivalKind, label: string): void {
    this.isWanted = true;
    this.cancelFade();
    i18n.bindText(this.title, () =>
      kind === "start" ? i18n.t("arrival.start") : i18n.t("arrival.warp", { place: label }),
    );
    this.shownStage = "";
    this.shownPercent = "";
    this.shownWidth = "";
    this.percent.textContent = "";
    this.bar.style.width = "0%";
    if (!this.dialog.open) this.dialog.showModal();
  }

  show(view: ArrivalView): void {
    const isNewStage = view.stage !== this.shownStage;
    if (isNewStage) {
      this.shownStage = view.stage;
      i18n.bindText(this.stage, () => i18n.t(`arrival.stage.${view.stage}`));
    }
    const percent = view.stage === "town" ? `${view.townPercent}%` : "";
    const isNewPercent = percent !== this.shownPercent;
    if (isNewPercent) {
      this.shownPercent = percent;
      this.percent.textContent = percent;
    }
    const width = `${Math.round(view.progress * 100)}%`;
    const isNewWidth = width !== this.shownWidth;
    if (!isNewWidth) return;
    this.shownWidth = width;
    this.bar.style.width = width;
  }

  /**
   * Fade out, close, then `onClosed`; at once with prefers-reduced-motion, or without `isFading` (the
   * 20 s cap). Why not fade at the cap: the frames are long when it is hit (the new town's first draw),
   * the fade's timer ran 0.2 s late behind them, and the screen promised gone by 20 s + the fade was
   * still up at 20.37 s.
   */
  lift(onClosed: () => void, isFading = true): void {
    this.isWanted = false;
    this.bar.style.width = "100%";
    const isReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const close = () => {
      this.fadeTimer = null;
      this.dialog.classList.remove("lifting");
      this.dialog.close();
      onClosed();
    };
    const isAtOnce = isReduced || !isFading;
    if (isAtOnce) return close();
    this.dialog.classList.add("lifting");
    this.fadeTimer = setTimeout(close, FADE_MS);
  }

  private cancelFade(): void {
    if (this.fadeTimer !== null) clearTimeout(this.fadeTimer);
    this.fadeTimer = null;
    this.dialog.classList.remove("lifting");
  }
}
