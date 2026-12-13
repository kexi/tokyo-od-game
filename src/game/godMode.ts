import type { ViolationKind } from "./traffic";

/**
 * ゴッドモード (設定 › 遊び方, off by default): drive without the police. While it is on, a violation
 * the checks find is waived instead of booked (main.ts `book`): no record, no points or 反則金, no
 * stamp, no patrol that sees it, no pursuit, no passer-by's post. The オービス does not fire, the
 * 駐車監視員 leaves the car alone, and after a ひき逃げ the ambulance still comes for the victim but
 * no patrol car follows. The rules still judge the driving: the notice log says what was waived,
 * once per offence (the cooldown the check asked for), so the player still learns from it.
 *
 * Turned on only while the police are not dealing with the player (pursuitEscalation.isEnforcing):
 * a chase, a roadside stop or an arrest under way goes on to its end, as 移動 waits for it.
 */
export class GodMode {
  on = false;
  private readonly quietUntil = new Map<ViolationKind, number>();

  /**
   * A violation found at `now` (game ms) while on: true when its notice is due (the first of the
   * offence), false while the same kind was waived within `cooldownMs` — the cooldown the check
   * gives TrafficLaw.commit, so one offence is one line, not one per frame.
   */
  waive(kind: ViolationKind, now: number, cooldownMs = 8000): boolean {
    const until = this.quietUntil.get(kind) ?? 0;
    if (now < until) return false;
    this.quietUntil.set(kind, now + cooldownMs);
    return true;
  }
}
