import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Along the 歩道 for more than this (m): driving on it, not a wheel put up on the kerb. */
export const SIDEWALK_RUN_M = 10;
/** Only faster than this (km/h). */
export const SIDEWALK_MIN_KMH = 5;
/** Only running along the nearest street: |forward · street| above this. Across it is going in or out. */
const ALIGN = 0.8;
/** That street is within this far (m) of the car. */
const STREET_M = 20;
/** Off the pavement or slow for longer than this (ms), the run starts again. */
const BREAK_MS = 1000;
/** One 歩道の通行 is booked at most once in this long (game ms). */
export const SIDEWALK_COOLDOWN_MS = 20_000;

/**
 * 通行区分違反 on a 歩道 (第17条第1項: 「車両は、歩道又は路側帯…と車道の区別のある道路においては、車道を
 * 通行しなければならない」): along the pavement for more than 10 m. Going across it into or out of a
 * place off the road (its ただし書, after a stop: 第2項) runs across the street and is not looked at.
 * ctx.onPavement is false wherever a carriageway covers the car: PLATEAU's 歩道 and GSI's streets
 * overlap in places (道路の形のルール S4), and a car in its lane there is not on the 歩道.
 */
export class SidewalkDrivingRule implements Rule {
  readonly id = "sidewalkDriving";
  readonly kinds = ["sidewalkDriving"] as const;
  private run = 0;
  private lastOn = -Infinity;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { now, car, prev, graph, kmh } = ctx;
    if (prev === null || ctx.jumped || ctx.onDeck) {
      this.run = 0;
      return;
    }
    if (ctx.onPavement && Math.abs(kmh) > SIDEWALK_MIN_KMH) {
      const street = graph.nearest(car, STREET_M);
      const align = street ? Math.abs(ctx.forward.dot(street.dir)) : 0;
      if (align > ALIGN) {
        this.run += Math.hypot(car.x - prev.x, car.z - prev.z);
        this.lastOn = now;
      }
    }
    if (now - this.lastOn > BREAK_MS) this.run = 0;
    if (this.run <= SIDEWALK_RUN_M) return;
    this.run = 0;
    out.push(
      violation(
        VIOLATIONS.sidewalkDriving,
        SIDEWALK_COOLDOWN_MS,
        inJapanese("violationDetail.sidewalkDriving"),
      ),
    );
  }

  jump(): void {
    this.run = 0;
  }

  stop(): void {
    this.run = 0;
  }
}
