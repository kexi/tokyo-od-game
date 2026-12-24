import { Vector3 } from "../gpu/math";
import { carriagewayWidth } from "../world/laneChange";
import { leftOf, type RoadGraph, type RoadHit } from "../world/roads";
import { OWN_HALF } from "./autoTraffic";
import { classifyTurn, type Step, type Turn } from "./navigation";
import {
  isInTurn,
  TURN_JUDGED_M,
  TURN_WATCH_ALIGN,
  TURN_WATCH_M,
  type TurnWatch,
  turnSignalSide,
} from "./signalOmission";

/**
 * 右左折 (道路交通法 第53条): which way a car turned at a junction, by the street it left on.
 *
 * The turn is the direction the street leaves the junction in against the direction the approach
 * arrives in, not the car's heading 25 m on (as before): a street that goes straight over a side
 * street and curves 39° on its own 18 m further was read as a left turn there, and a driver who
 * rightly signalled the right turn at the next junction was booked (山手通りの手前). Following a
 * curve is no 左折.
 *
 * Why not the heading less the street's own curve: a car swings wide round a sharp left turn, so a
 * 149° left before a 49° right curve came out as 156°, a U-turn. Why not the heading at a shorter
 * distance: the turn's own curve is not over there. The heading is used only where the street the
 * car took is not known (JunctionTurns.judge).
 */

/** A bend along the streets driven: at a junction, or inside a street (a curve, a corner). */
export type PathBend = {
  /** Distance along the streets (m). */
  at: number;
  /** + left. */
  degrees: number;
  /** Half the width of the widest carriageway there (m). */
  half: number;
  /** The junction's node (three streets or more), null inside a street. */
  node: number | null;
};

/** What the car does at one junction of the streets driven. */
export type JunctionTurn = {
  at: number;
  node: number;
  degrees: number;
  turn: Turn;
  /** Part of the turn begun at a junction before it, which is judged there and only once. */
  isContinued: boolean;
};

/** The class of a turn by `degrees` (+ left). */
function turnOf(degrees: number): Turn {
  const ahead = new Vector3(0, 0, -1);
  const rad = (degrees * Math.PI) / 180;
  return classifyTurn(
    ahead,
    ahead
      .clone()
      .multiplyScalar(Math.cos(rad))
      .add(leftOf(ahead, Math.sin(rad))),
  );
}

/**
 * The class of a turn onto another street. A left turn stays one however sharp: a 転回 goes back
 * along the street the car came by, and in left-hand traffic comes round to the right, so beyond
 * classifyTurn's 150° to the left the car still turned left (西新宿, a street folded back by 156°).
 */
function turnOnto(degrees: number): Turn {
  const turn = turnOf(Math.max(-180, Math.min(180, degrees)));
  const isSharpLeft = turn === "uturn" && degrees > 0;
  return isSharpLeft ? "left" : turn;
}

const isStraight = (degrees: number) => turnOf(degrees) === "straight";

/**
 * How far from junction `j` a bend still belongs to it (m along the street): the carriageways that
 * meet reach half their widths into each other (第2条第1項第5号: a junction is the part where the
 * roads cross), and a car does not straighten out within its own length. Never outside the stretch
 * the turn is watched over, 20 m before the node to 25 m past it.
 */
function reachOf(j: PathBend, bend: PathBend): number {
  const extent = j.half + bend.half + 2 * OWN_HALF;
  return Math.min(extent, bend.at > j.at ? TURN_JUDGED_M : TURN_WATCH_M);
}

/** The junction of `among` nearest to `bend` that it belongs to. */
function ownerOf(bend: PathBend, among: readonly PathBend[]): PathBend | null {
  let owner: PathBend | null = null;
  for (const j of among) {
    const gap = Math.abs(bend.at - j.at);
    const isNearer = owner === null || gap < Math.abs(bend.at - owner.at);
    if (isNearer && gap <= reachOf(j, bend)) owner = j;
  }
  return owner;
}

/**
 * The turn at each junction along `bends` (in order along the streets).
 *
 * 1. A junction bends by the streets at its node. A curve or a corner inside a street counts only
 *    within the junction's own reach (reachOf: GSI cuts a corner into pieces of a few metres); past
 *    it, it is the street's. So does a junction gone straight over beside one that bends.
 * 2. Bends the same way at junctions within TURN_JUDGED_M are one turn, judged once at the first (a
 *    wide junction cut in two 45° bends). Bends opposite ways are one only within each other's
 *    reach (a wide street crossed at a slant between two side streets a few metres apart); farther
 *    apart they are two turns, each with its own 合図.
 */
export function junctionTurns(bends: readonly PathBend[]): JunctionTurn[] {
  const junctions = bends.filter((b) => b.node !== null);
  const bending = junctions.filter((j) => !isStraight(j.degrees));
  const own = new Map(junctions.map((j) => [j, j.degrees]));
  const added = new Map(junctions.map((j) => [j, 0]));
  for (const bend of bends) {
    if (bending.includes(bend)) continue;
    const isJunction = bend.node !== null;
    const owner = ownerOf(bend, bending) ?? (isJunction ? bend : ownerOf(bend, junctions));
    if (owner === null || owner === bend) continue;
    added.set(owner, (added.get(owner) ?? 0) + bend.degrees);
    if (isJunction) own.set(bend, 0);
  }
  const degreesAt = (j: PathBend): number => {
    const at = own.get(j) ?? 0;
    const more = added.get(j) ?? 0;
    // A curve the other way beside a turn does not make it less of one, unless it undoes it.
    const isAgainst = at * more < 0 && !isStraight(at) && !isStraight(at + more);
    return isAgainst ? at : at + more;
  };
  const turns = new Map<PathBend, JunctionTurn>();
  const put = (j: PathBend, degrees: number, isContinued: boolean) =>
    turns.set(j, { at: j.at, node: j.node ?? -1, degrees, turn: turnOnto(degrees), isContinued });
  for (const j of junctions) put(j, degreesAt(j), false);
  const turning = junctions.filter((j) => !isStraight(degreesAt(j)));
  for (let i = 0; i < turning.length;) {
    const first = turning[i];
    let total = degreesAt(first);
    let isOneWay = true;
    let end = i + 1;
    for (; end < turning.length; end++) {
      const next = turning[end];
      const degrees = degreesAt(next);
      const isSameWay = degrees * total > 0;
      const reach = isSameWay ? TURN_JUDGED_M : reachOf(first, next);
      if (next.at - first.at > reach) break;
      total += degrees;
      isOneWay &&= isSameWay;
    }
    if (end > i + 1) put(first, total, false);
    for (const next of turning.slice(i + 1, end)) put(next, isOneWay ? degreesAt(next) : 0, true);
    i = end;
  }
  return junctions.flatMap((j) => turns.get(j) ?? []);
}

/** The node a step ends at, and the one it starts from. */
const endOf = (st: Step) => (st.dir === 1 ? st.seg.to : st.seg.from);
const startOf = (st: Step) => (st.dir === 1 ? st.seg.from : st.seg.to);

/** Half the widest carriageway of the streets at `node`. */
function halfAt(graph: RoadGraph, node: number): number {
  const widths = (graph.nodes.get(node) ?? []).map((id) => carriagewayWidth(graph.segments[id]));
  return Math.max(0, ...widths) / 2;
}
const isJunctionNode = (graph: RoadGraph, node: number) => (graph.nodes.get(node)?.length ?? 0) >= 3;

/** Signed angle from `a` to `b` (degrees, + left), as classifyTurn measures it. */
const degreesBetween = (a: Vector3, b: Vector3) =>
  (Math.atan2(leftOf(a, 1).dot(b), a.dot(b)) * 180) / Math.PI;

/** Every bend along `steps`, measured from the start of the first. */
export function bendsAlong(graph: RoadGraph, steps: readonly Step[]): PathBend[] {
  const bends: PathBend[] = [];
  let travelled = 0;
  let into: Vector3 | null = null;
  steps.forEach((st, i) => {
    const pts = st.dir === 1 ? st.seg.pts : st.seg.pts.toReversed();
    const half = carriagewayWidth(st.seg) / 2;
    let at = travelled;
    for (let k = 1; k < pts.length; k++) {
      const piece = pts[k]
        .clone()
        .sub(pts[k - 1])
        .setY(0);
      const length = piece.length();
      if (length < 1e-6) continue;
      const dir = piece.divideScalar(length);
      const isJoint = k === 1 && i > 0;
      if (into && isJoint) {
        const node = startOf(st);
        const isBack = steps[i - 1].seg === st.seg;
        bends.push({
          at,
          // Back along the same street: round to the right.
          degrees: isBack ? -180 : degreesBetween(into, dir),
          half: halfAt(graph, node),
          node: isJunctionNode(graph, node) ? node : null,
        });
      } else if (into) bends.push({ at, degrees: degreesBetween(into, dir), half, node: null });
      into = dir;
      at += length;
    }
    travelled += st.seg.length;
  });
  return bends;
}

/** A junction being gone through: the approach, and its node's id where the streets are known. */
type Watch = TurnWatch & { approach: Step | null };
/** A street driven: how far along it the car has run (m), and a place on it to find it by again. */
type Leg = Step & { reached: number; mid: Vector3; along: Vector3 };
/** A turn made, with the watch whose 合図 it needs (isTurnSignalOmitted). */
export type JudgedTurn = { turn: Turn; watch: TurnWatch };

const legOn = (graph: RoadGraph, st: Step, reached: number): Leg => {
  const { pos, dir } = graph.sample(st.seg, st.seg.length / 2);
  return { ...st, reached, mid: pos, along: dir.multiplyScalar(st.dir) };
};

/** How much of the way driven is kept behind the car (m): more than any turn is looked back over. */
export const TRAIL_M = 100;
/** Two builds of the road network put the same street within this (m). */
export const SAME_STREET_M = 3;

/**
 * The junctions the player's car goes through, each judged once it is TURN_JUDGED_M past (main.ts).
 * It keeps the streets driven, so the turn is read off them by the rule the route's turns are read
 * by (junctionTurns), and every junction has its own watch: with one at a time (as before), a turn
 * 10–25 m past another junction was judged as that junction's.
 */
export class JunctionTurns {
  private graph: RoadGraph | null = null;
  private trail: Leg[] = [];
  private watches: Watch[] = [];
  /** A street the last one does not lead to, and how far along it the car was first read on it. */
  private stray: (Step & { from: number }) | null = null;

  /** The car jumped (LAW_JUMP_M): the junctions it was going through are somewhere else. */
  reset(): void {
    this.trail = [];
    this.watches = [];
    this.stray = null;
  }

  step(graph: RoadGraph, road: RoadHit | null, pos: Vector3, forward: Vector3, now: number): JudgedTurn[] {
    if (this.graph !== graph) this.rebind(graph);
    const align = road ? forward.dot(road.dir) : 0;
    if (road && Math.abs(align) > TURN_WATCH_ALIGN) this.follow(graph, road, align > 0 ? 1 : -1, now);
    const over = this.watches.filter((watch) => {
      const isPast = Math.hypot(pos.x - watch.node.x, pos.z - watch.node.z) > TURN_JUDGED_M;
      return isPast && !this.isUndecided(graph, watch, pos);
    });
    this.watches = this.watches.filter((watch) => !over.includes(watch));
    return over.map((watch) => {
      this.settle(graph, watch, pos, forward);
      return { turn: this.judge(graph, watch, forward), watch };
    });
  }

  /** isInTurn for any junction the car is going through. */
  isInTurn(pos: Vector3, along: Vector3 | null): boolean {
    return this.watches.some((watch) => isInTurn(watch, pos, along));
  }

  /**
   * The way the car went from `approach` for 指定通行区分 (第35条第1項): its turn at the junction, or
   * where it went straight over it, the next one within TURN_JUDGED_M (the second carriageway of a
   * divided street, crossed on the way into a right turn). Null where the streets do not tell.
   */
  movementFrom(approach: Step): Turn | null {
    const { graph } = this;
    const i = this.legOf(approach);
    if (!graph || i < 0 || !this.hasLeftBy(graph, i)) return null;
    const turns = this.turnsDriven(graph);
    const node = endOf(approach);
    const k = turns.findLastIndex((t) => t.node === node);
    if (k < 0) return null;
    const isMadeHere = turns[k].turn !== "straight" || turns[k].isContinued;
    if (isMadeHere) return turns[k].turn;
    const next = turns.slice(k + 1).find((t) => t.turn !== "straight");
    return next && next.at - turns[k].at <= TURN_JUDGED_M ? next.turn : "straight";
  }

  private legOf(step: Step): number {
    return this.trail.findLastIndex((leg) => leg.seg === step.seg && leg.dir === step.dir);
  }

  private turnsDriven(graph: RoadGraph): JunctionTurn[] {
    return junctionTurns(bendsAlong(graph, this.trail));
  }

  /** The car runs along `road` the way `dir`: the trail goes on, and the junction ahead is watched. */
  private follow(graph: RoadGraph, road: RoadHit, dir: 1 | -1, now: number): void {
    const travel: Step = { seg: road.seg, dir };
    const run = dir === 1 ? road.s : road.seg.length - road.s;
    const last = this.trail.at(-1);
    const isOnLast = last?.seg === travel.seg && last.dir === dir;
    if (!isOnLast && !this.attach(graph, travel, run, now)) return;
    this.stray = null;
    const leg = this.trail[this.trail.length - 1];
    leg.reached = Math.max(leg.reached, run);
    const node = endOf(travel);
    const isNear = travel.seg.length - run < TURN_WATCH_M && isJunctionNode(graph, node);
    if (isNear) this.watch(graph, travel, road.dir.clone().multiplyScalar(dir), now);
  }

  private watch(graph: RoadGraph, approach: Step, tIn: Vector3, since: number): void {
    const isWatched = this.watches.some(
      (w) => w.approach?.seg === approach.seg && w.approach.dir === approach.dir,
    );
    if (isWatched) return;
    const { seg, dir } = approach;
    const node = graph.sample(seg, dir === 1 ? seg.length : 0).pos;
    this.watches.push({ approach, tIn, node, since });
  }

  /**
   * Put `travel` on the trail after the street it goes on from. In a junction the nearest street is
   * for a moment one the car does not take: the legs after the one `travel` goes on from are dropped,
   * with their watches. A link too short to run along between two junctions of one crossing is filled
   * in, and its far junction watched since the near one was. A street no known one leads to is not
   * taken as driven (false) until the car has run its own length along it, nor ever one that comes to
   * the junction ahead beside the approach (two streets meeting at a sharp angle lie on each other
   * there); then the trail starts again, and the junctions behind are judged by the heading.
   */
  private attach(graph: RoadGraph, travel: Step, run: number, now: number): boolean {
    const start = startOf(travel);
    const cutTo = (k: number) => {
      const dropped = this.trail.splice(k + 1);
      const isDropped = (st: Step) => dropped.some((d) => d.seg === st.seg && d.dir === st.dir);
      this.watches = this.watches.filter((w) => w.approach === null || !isDropped(w.approach));
    };
    const direct = this.trail.findLastIndex((l) => endOf(l) === start);
    if (direct >= 0) {
      cutTo(direct);
      this.trail.push(legOn(graph, travel, 0));
      this.trim();
      return true;
    }
    for (let k = this.trail.length - 1; k >= 0; k--) {
      const from = endOf(this.trail[k]);
      const link = this.linkBetween(graph, from, start);
      if (!link) continue;
      cutTo(k);
      const since = this.watches.at(-1)?.since ?? now;
      this.trail.push(legOn(graph, link, link.seg.length), legOn(graph, travel, 0));
      if (isJunctionNode(graph, start))
        this.watch(graph, link, this.trail[this.trail.length - 2].along, since);
      this.trim();
      return true;
    }
    const last = this.trail.at(-1);
    const isBeside = last !== undefined && endOf(last) === endOf(travel);
    if (isBeside) return false;
    const isSameStray = this.stray?.seg === travel.seg && this.stray.dir === travel.dir;
    if (!isSameStray) this.stray = { ...travel, from: run };
    const isDriven = this.stray !== null && run - this.stray.from > 2 * OWN_HALF;
    if (last && !isDriven) return false;
    // Only the oldest: the heading against its approach is the whole of the way turned since.
    this.watches = this.watches.slice(0, 1).map((w) => ({ ...w, approach: null }));
    this.trail = [legOn(graph, travel, 0)];
    return true;
  }

  private linkBetween(graph: RoadGraph, from: number, to: number): Step | null {
    const reach = halfAt(graph, from) + halfAt(graph, to) + 2 * OWN_HALF;
    for (const id of graph.nodes.get(from) ?? []) {
      const seg = graph.segments[id];
      const dir = seg.from === from ? 1 : -1;
      const isLink = endOf({ seg, dir }) === to && seg.length <= reach;
      if (isLink) return { seg, dir };
    }
    return null;
  }

  private trim(): void {
    let behind = 0;
    for (let k = this.trail.length - 2; k >= 0; k--) {
      if (behind > TRAIL_M) {
        this.trail.splice(0, k + 1);
        return;
      }
      behind += this.trail[k].seg.length;
    }
  }

  /**
   * Whether the car has left the junction leg `i` ends at along a known street: run along it past the
   * junction's reach, or for TURN_WATCH_M where that is wider.
   */
  private hasLeftBy(graph: RoadGraph, i: number): boolean {
    const out = this.trail[i + 1];
    if (!out) return false;
    const isFurther = this.trail.length > i + 2;
    const half = halfAt(graph, endOf(this.trail[i]));
    const extent = half + carriagewayWidth(out.seg) / 2 + 2 * OWN_HALF;
    return isFurther || out.reached >= Math.min(extent, TURN_WATCH_M, out.seg.length - 1);
  }

  /**
   * Of the streets that leave the junction behind, the one the car runs along: the one read under the
   * car, unless another has the car within its width too and lies more along its nose. Why not the
   * one read alone: that is the nearest centreline, and in the outer lane of a 38 m avenue, going
   * straight on, it is that of a street parting from it at 37°.
   */
  private settle(graph: RoadGraph, watch: Watch, pos: Vector3, forward: Vector3): void {
    const i = watch.approach ? this.legOf(watch.approach) : -1;
    const read = this.trail[i + 1];
    const isLast = i >= 0 && i + 2 === this.trail.length;
    if (!read || !isLast) return;
    const node = endOf(this.trail[i]);
    const offNose = (st: Step) => {
      const { dir } = graph.sample(st.seg, graph.nearestOn(st.seg, pos).s);
      return Math.abs(degreesBetween(dir.multiplyScalar(st.dir), forward));
    };
    let best: Step = read;
    for (const id of graph.nodes.get(node) ?? []) {
      const seg = graph.segments[id];
      const arm: Step = { seg, dir: seg.from === node ? 1 : -1 };
      const isUnder = graph.nearestOn(seg, pos).dist < seg.line.width / 2;
      if (isUnder && offNose(arm) < offNose(best)) best = arm;
    }
    if (best === read) return;
    this.trail.pop();
    this.trail.push(legOn(graph, best, read.reached));
  }

  /**
   * Whether the car is still in a junction that the turn at `watch` may go on through: within
   * TURN_JUDGED_M along the streets, and not left yet.
   */
  private isUndecided(graph: RoadGraph, watch: Watch, pos: Vector3): boolean {
    const i = watch.approach ? this.legOf(watch.approach) : -1;
    const last = this.trail.at(-1);
    if (i < 0 || !last || i === this.trail.length - 1) return false;
    const metres = this.trail.slice(i + 1).reduce((sum, leg) => sum + leg.seg.length, 0);
    const isLinked = metres <= TURN_JUDGED_M && isJunctionNode(graph, endOf(last));
    if (!isLinked) return false;
    const node = graph.sample(last.seg, last.dir === 1 ? last.seg.length : 0).pos;
    return Math.hypot(pos.x - node.x, pos.z - node.z) <= TURN_JUDGED_M;
  }

  private judge(graph: RoadGraph, watch: Watch, forward: Vector3): Turn {
    const i = watch.approach ? this.legOf(watch.approach) : -1;
    const isKnown = i >= 0 && this.hasLeftBy(graph, i);
    if (!isKnown) return classifyTurn(watch.tIn, forward.clone().setY(0).normalize());
    const node = endOf(this.trail[i]);
    const turn = this.turnsDriven(graph).findLast((t) => t.node === node);
    return !turn || turn.isContinued ? "straight" : turn.turn;
  }

  /** The road network was built again: the streets driven, found on the new one by where they lie. */
  private rebind(graph: RoadGraph): void {
    this.graph = graph;
    this.stray = null;
    const found = this.trail.map((leg): Leg | null => {
      const hit = graph.nearest(leg.mid, SAME_STREET_M, (seg) => {
        const { dir } = graph.sample(seg, graph.nearestOn(seg, leg.mid).s);
        return Math.abs(dir.dot(leg.along)) > TURN_WATCH_ALIGN;
      });
      return hit && { ...leg, seg: hit.seg, dir: hit.dir.dot(leg.along) > 0 ? 1 : -1 };
    });
    const isWhole = found.every((leg, k) => {
      const before = k > 0 ? found[k - 1] : null;
      return leg !== null && (k === 0 || (before !== null && endOf(before) === startOf(leg)));
    });
    const old = this.trail;
    this.trail = isWhole ? found.flatMap((leg) => leg ?? []) : [];
    this.watches = this.watches.map((w) => {
      const k = old.findLastIndex((leg) => leg.seg === w.approach?.seg && leg.dir === w.approach.dir);
      return { ...w, approach: this.trail[k] ?? null };
    });
  }
}

/** The side a turn of the route needs a 合図 to (null: none). */
export const signalSideOf = (turn: JunctionTurn) => (turn.isContinued ? null : turnSignalSide(turn.turn));
