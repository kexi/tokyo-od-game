import type { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CAR_HALF } from "../../physics/carBody";
import {
  crosswalkAhead,
  CROSSWALK_HALF_M,
  isCrossingAllowed,
  walkersToLetBy,
  type CrosswalkAhead,
  type CrosswalkWalker,
} from "../../world/crosswalkYield";
import type { Crossing } from "../../world/regulations";
import type { TrafficControl } from "../../world/trafficControl";
import { halfOf, violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Crosswalks this near the car (m) are watched: more than it needs to stop from 60 km/h. */
const WATCH_M = 60;
/** Only driving onto it faster than this (km/h) is not letting someone by. */
export const CROSSWALK_MIN_KMH = 3;
/**
 * The driver could have stopped for them: from where they were first a walker to let by, the car had
 * REACTION_S and this braking (m/s²) to stop short of the stripes. Someone who came to the kerb
 * right in front of the car is not booked. Game thresholds, not the law's.
 */
const REACTION_S = 0.75;
const BRAKE_MS2 = 4;
/** Stood still (below this, km/h) this long (ms) short of the stripes, with them still waiting: they let the car go. */
const STOOD_KMH = 1;
const WAVED_ON_MS = 2000;
/** A stop this long ago (ms) and with the nose this near the stripes (m) is 第38条第2項's 一時停止. */
const STOPPED_MS = 10_000;
const STOPPED_M = 10;
/** A vehicle whose front is this near before the stripes (m) stands 「その手前の直前で」 (第38条第2項). */
const JUST_BEFORE_M = 5;
/** Standing: slower than this (m/s) for this long (ms), so one just pulling up beside the car is none. */
const STANDING_MPS = 0.3;
const STANDING_MS = 1500;
/** Beside the car: between these far across (m, centre to centre). */
const BESIDE_MIN_M = 1.2;
const BESIDE_MAX_M = 6;
/** A walker crossing where no crosswalk is marked (第38条の2) is cut off within this (m) of the car's side. */
const CUT_OFF_M = 1.5;
const CUT_OFF_KMH = 10;
/** ... and only this near a junction (m): 「交差点又はその直近で」. */
const JUNCTION_M = 15;
/** One of these is booked at most once in this long (game ms). */
export const CROSSWALK_COOLDOWN_MS = 10_000;

type Watch = {
  /** From the car's nose to the stripes' near edge at the last step (m). */
  toEdge: number;
  /** The walkers the car had room to stop for. */
  fair: Set<object>;
  /** Those still waiting after the car had stood for them: they let it go, until they step out. */
  wavedOn: Set<object>;
  /** Since when the car has stood short of the stripes (null: moving). */
  stoodSince: number | null;
  /** When it last stood there. */
  stoodAt: number;
};

/**
 * 横断歩行者等妨害等 (JARTIC 85 横断歩道, 第38条第1項・第2項, 第38条の2), judged the step the car's nose
 * comes onto the stripes:
 * - 第1項: someone is crossing, or waiting to cross, and the car could have stopped for them
 *   (crosswalkYield.ts walkersToLetBy, the autopilot's reading too).
 * - 第2項: past a vehicle standing at the crosswalk (its front on the stripes or just before them)
 *   without the car's own 一時停止 first. Not where the walk light forbids crossing.
 * And at a junction with no crosswalk marked, cutting off someone crossing (第38条の2). 第38条第3項
 * (passing a moving vehicle in the 30 m before) is overtake.ts's, which knows a pass from an 追越し.
 */
export class CrosswalkRule implements Rule {
  readonly id = "crosswalk";
  readonly kinds = ["pedestrianCrossing"] as const;
  private readonly watched = new Map<Crossing, Watch>();
  private standing = new Map<object, number>();
  /** Along the car's nose to each walker crossing at the last step (m), for 第38条の2. */
  private ahead = new Map<object, number>();

  constructor(private readonly control: Pick<TrafficControl, "pedLight">) {}

  step(ctx: RuleContext, out: RuleEvent[]): void {
    if (ctx.onDeck || ctx.prev === null || ctx.jumped) {
      this.forget();
      return;
    }
    this.noteStanding(ctx);
    const seen = new Set<Crossing>();
    for (const crossing of ctx.applied?.crossings ?? []) {
      if (Math.hypot(crossing.pos.x - ctx.car.x, crossing.pos.z - ctx.car.z) > WATCH_M) continue;
      const at = crosswalkAhead(ctx.graph, crossing, ctx.car, ctx.forward);
      if (!at) continue;
      seen.add(crossing);
      this.watch(ctx, at, out);
    }
    for (const c of this.watched.keys()) if (!seen.has(c)) this.watched.delete(c);
    this.unmarked(ctx, out);
  }

  jump(): void {
    this.forget();
  }

  stop(): void {
    this.forget();
  }

  private forget(): void {
    this.watched.clear();
    this.standing.clear();
    this.ahead.clear();
  }

  private watch(ctx: RuleContext, at: CrosswalkAhead, out: RuleEvent[]): void {
    const { now } = ctx;
    const toEdge = at.toMiddle - CROSSWALK_HALF_M - CAR_HALF.z;
    const known = this.watched.get(at.crossing);
    const w: Watch = known ?? {
      toEdge,
      fair: new Set(),
      wavedOn: new Set(),
      stoodSince: null,
      stoodAt: -Infinity,
    };
    this.watched.set(at.crossing, w);
    const light = this.control.pedLight(at.crossing.seg, at.crossing.pos);
    const isShort = toEdge > 0;
    if (isShort) {
      const isStanding = Math.abs(ctx.kmh) < STOOD_KMH && toEdge < STOPPED_M;
      w.stoodSince = isStanding ? (w.stoodSince ?? now) : null;
      if (isStanding) w.stoodAt = now;
    }
    const atCrosswalk = walkersToLetBy(at, ctx.walkers, light);
    const hasStoodForThem = w.stoodSince !== null && now - w.stoodSince >= WAVED_ON_MS;
    if (hasStoodForThem) for (const p of atCrosswalk) if (p.state === "waiting") w.wavedOn.add(p.key);
    const toLetBy = atCrosswalk.filter((p) => p.state === "crossing" || !w.wavedOn.has(p.key));
    const v = Math.max(0, ctx.kmh / 3.6);
    const canStop = toEdge >= v * REACTION_S + (v * v) / (2 * BRAKE_MS2);
    // Before the crossing below: a car stood at the stripes has room 0 and speed 0, so it can stop.
    if (isShort && canStop) for (const p of toLetBy) w.fair.add(p.key);
    const isEntering = known !== undefined && w.toEdge > 0 && !isShort && ctx.kmh > CROSSWALK_MIN_KMH;
    w.toEdge = toEdge;
    if (!isEntering) return;
    const cutOff = toLetBy.find((p) => w.fair.has(p.key));
    if (cutOff) {
      out.push(this.book(cutOff));
      return;
    }
    if (!isCrossingAllowed(light) || now - w.stoodAt < STOPPED_MS) return;
    if (ctx.others.some((o) => this.standsAt(ctx, at, o)))
      out.push(
        violation(
          VIOLATIONS.pedestrianCrossing,
          CROSSWALK_COOLDOWN_MS,
          inJapanese("violationDetail.crosswalkPassStopped"),
        ),
      );
  }

  private book(p: CrosswalkWalker): RuleEvent {
    const key =
      p.state === "crossing" ? "violationDetail.crosswalkCrossing" : "violationDetail.crosswalkWaiting";
    return violation(VIOLATIONS.pedestrianCrossing, CROSSWALK_COOLDOWN_MS, inJapanese(key));
  }

  /** A vehicle going the car's way that stands with its front on the stripes or just before them, beside the car. */
  private standsAt(ctx: RuleContext, at: CrosswalkAhead, o: RuleContext["others"][number]): boolean {
    const since = this.standing.get(o.key);
    if (since === undefined || ctx.now - since < STANDING_MS) return false;
    if (o.forward.dot(at.travel) < 0.7) return false;
    const dx = o.position.x - at.crossing.pos.x;
    const dz = o.position.z - at.crossing.pos.z;
    const front = dx * at.travel.x + dz * at.travel.z + halfOf(o);
    const across = Math.abs(dx * at.left.x + dz * at.left.z - at.carLeft);
    const isAtStripes = front >= -CROSSWALK_HALF_M - JUST_BEFORE_M && front <= CROSSWALK_HALF_M;
    return isAtStripes && across > BESIDE_MIN_M && across < BESIDE_MAX_M;
  }

  private noteStanding(ctx: RuleContext): void {
    const next = new Map<object, number>();
    for (const o of ctx.others)
      if (Math.abs(o.speed) < STANDING_MPS) next.set(o.key, this.standing.get(o.key) ?? ctx.now);
    this.standing = next;
  }

  /** 第38条の2: past the front of someone crossing at a junction where no crosswalk is marked. */
  private unmarked(ctx: RuleContext, out: RuleEvent[]): void {
    const next = new Map<object, number>();
    for (const p of ctx.walkers) {
      if (p.state !== "crossing") continue;
      const dx = p.position.x - ctx.car.x;
      const dz = p.position.z - ctx.car.z;
      const along = dx * ctx.forward.x + dz * ctx.forward.z - CAR_HALF.z;
      next.set(p.key, along);
      const was = this.ahead.get(p.key);
      const isReached = was !== undefined && was > 0 && along <= 0;
      if (!isReached || ctx.kmh <= CUT_OFF_KMH) continue;
      // Left of the car (+): (forward.z, −forward.x).
      const across = dx * ctx.forward.z - dz * ctx.forward.x;
      const goingLeft = p.forward.x * ctx.forward.z - p.forward.z * ctx.forward.x;
      const isTowardCar = across * goingLeft < 0;
      const isCutOff = isTowardCar && Math.abs(across) - CAR_HALF.x < CUT_OFF_M;
      if (!isCutOff || !this.isUnmarkedCrossing(ctx, p.position)) continue;
      out.push(
        violation(
          VIOLATIONS.pedestrianCrossing,
          CROSSWALK_COOLDOWN_MS,
          inJapanese("violationDetail.crossingUnmarked"),
        ),
      );
    }
    this.ahead = next;
  }

  private isUnmarkedCrossing(ctx: RuleContext, at: Vector3): boolean {
    const { road, graph } = ctx;
    if (!road) return false;
    const near = (p: Vector3, m: number) => Math.hypot(p.x - at.x, p.z - at.z) < m;
    const isAtJunction = [
      [road.seg.from, road.seg.pts[0]] as const,
      [road.seg.to, road.seg.pts[road.seg.pts.length - 1]] as const,
    ].some(([node, pos]) => (graph.nodes.get(node)?.length ?? 0) >= 3 && near(pos, JUNCTION_M));
    if (!isAtJunction) return false;
    // At a signal's walk light the crossing is the light's, marked or not.
    if (this.control.pedLight(road.seg, at) !== null) return false;
    return !(ctx.applied?.crossings ?? []).some((c) => near(c.pos, c.seg.line.width / 2 + 5));
  }
}
