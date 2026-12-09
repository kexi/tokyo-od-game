// The roadway riders, headless (PR B1, design .qa/realism-design/bicycles-strollers.md §3.12,
// knowledge/bicycles-and-strollers.md「車道の自転車（B1）」). Opens the game at Ginza 4-chome and checks:
//
// 1. day (?time=day, then the clock moved to 8:00 of the next day, the riders' busiest hour): over
//    --seconds at least one rider appears (bicycle_spawned; the result also has the most on the road at
//    once, watch.maxRiders) and the riders on the road follow the target; no rider stands in view 60 s
//    or more away from its dead-end halt; every frame, each traffic car alongside a rider going its way is measured body to body
//    (the least gap and the speed then, frames under 1 m above 30 km/h, overlaps); then --chases
//    times the player's car is put 40 m behind a rider on its lane (back along the rider's road
//    where it is that far along it) and the autopilot driven 250 m on past it, measured the same way
//    (and autopilot_rider_pass; at least one frame alongside, or the check fails; not carried out
//    where no chase had the autopilot moving up behind its rider on a street of 5.5 m or more for
//    CHASE_CHANCE_S). No accident with a bicycle, no overlap, no uncaught_error, no
//    log_schema_invalid, no traffic car behind one rider 30 s or more (read every frame, and from
//    traffic_kerb_follow). The yields, the step-outs and why riders left are reported.
//    The autopilot's passes (side_pass_crossed with autopilot: true, PR L1) book no sidePassing; how
//    many it went past centre past centre under 3 m off is reported (result.day.sidePass), not checked.
// 2. full (?traffic=full): no rider (window.__game.bicycles is null, no bicycle_spawned).
// 3. off (?riders=off): no roadway rider, no pavement rider, no stroller.
// 4. close (PR L1, 第18条第3項): the player's car, not the autopilot, put 10 m behind a riding rider
//    and 1.67 m right of it (centres; a 0.45 m gap) and pushed straight on at 45 km/h past it, up to
//    --attempts riders: a crossing under 1 m above 30 km/h (side_pass_crossed offence) is booked as
//    sidePassing (violation_booked, law.state.log); waived where the hour's target is 0. No
//    uncaught_error, no log_schema_invalid.
// 6. narrow (PR B3): the day phase's run and checks at --narrow-start (高円寺南二丁目, streets under
//    5.5 m about), and at least one rider on a street under 5.5 m (bicycle_spawned's widthM). Both day
//    and narrow also check every frame that no rider's body touches anyone on foot (box against their
//    0.28 m body and their stroller's centre; result.<phase>.watch.walkers) and that no traffic car
//    coming the other way overlaps a rider beside it (watch.oncoming), and report the riders' ways by
//    people on foot (bicycle_walker), the riders that stopped filling the target
//    (bicycle_slot_freed) and anyone on foot a rider took on already inside its stopping room
//    (watch.lateTakes, beside the contact check). "Riders follow the target" counts the riders
//    filling it (counted()). In both, each episode a car-beside-a-rider check counts (an overlap; a
//    car going the rider's way under 1 m above 30 km/h) is written frame by frame from half a second
//    before it: the car's time since it appeared, both bodies' put-backs, whether each is in view, the
//    car's pass decision and both lateral positions (watch.incidents; the check's line shows the
//    first counted frame).
// 5. hit (PR B2, design §3.5; on a page of its own, as the day phase books no bicycle accident): at
//    8:00, the player's car put 10 m behind a riding rider on its line and held at 35 km/h into it
//    for up to 3 s (up to 3 riders until one is hit). Checks: exactly one `accident` line with a
//    bicycle, kind pedestrian, otherKind bicycle and onBicycle (a second one would be the blow booked
//    twice); exactly one roadway_cyclist_injured and bicycle_released (casualty); the rider is off
//    the road; a hurt person lies with the bike lying beside (mode down); the emergency has an
//    incident for them; no uncaught_error, no log_schema_invalid.
//
// Run: pnpm exec tsx scripts/qa/bicycles.ts [--phases day,full,off,close,hit,narrow] [--seconds 120] [--chases 6]
//        [--start 35.6717,139.7650] [--narrow-start 35.7004,139.6512] [--hour 8] [--weather clear|rain]
//        [--out result.json] [--base http://localhost:5173/tokyo-od-game/] [--cdp-port N]
//      (just check-bicycles; a dev server). Writes .qa/bicycles/<out>; exit 1 on a failed check.
//      --hour 3 (target 0) waives the "appears", the chase and the close checks.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { freePort } from "./ports.ts";

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const phases = (flag("phases") ?? "day,full,off,close,hit,narrow").split(",");
/** Riders the close phase tries the player's own pass on (it stops at the first booked). */
const attempts = Number(flag("attempts") ?? 5);
const seconds = Number(flag("seconds") ?? 120);
const chases = Number(flag("chases") ?? 6);
const start = flag("start") ?? "35.6717,139.7650";
/** Where the narrow phase runs (PR B3): 高円寺南二丁目, its streets mostly under 5.5 m. */
const narrowStart = flag("narrow-start") ?? "35.7004,139.6512";
/**
 * The headless Chrome's DevTools port (one at a time: the phases run one after another); absent, a
 * free one (freePort). Given, runs keep to the port band their machine set aside for them.
 */
const cdpPort = flag("cdp-port");
const port = async () => (cdpPort ? Number(cdpPort) : await freePort());
/** The hour of the next day the clock is moved to in the day phase (8: the riders' busiest). */
const hour = Number(flag("hour") ?? 8);
const weather = flag("weather") ?? "clear";
const out = flag("out") ?? "result.json";
const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
const ROOT = join(import.meta.dirname, "..", "..");

type Line = { event: string; level: string; [k: string]: unknown };
type Pass = {
  alongside: number;
  least: number | null;
  leastKmh: number | null;
  under1Over30: number;
  overlaps: number;
};
/** People on foot near the riders: the frames any was within 3 m of a rider's body, the least gap, contacts. */
type Walkers = {
  near: number;
  least: number | null;
  contactFrames: number;
  worst: { riderId: number; segId: number; gap: number; state: string } | null;
};
type Watch = {
  walkers: Walkers;
  /** Traffic cars coming the other way beside a rider (B3's riders go out toward them round people on foot). */
  oncoming: Pass;
  frames: number;
  riderFrames: number;
  maxRiders: number;
  traffic: Pass;
  autopilot: Pass;
  /**
   * The longest a rider stood in view (s) and where (any rider; and one not standing at its dead-end
   * halt, which only a red light or a queue holds), and the frames some rider yielded or stepped out.
   */
  maxStandInView: number;
  maxStandInViewNotDeadEnd: number;
  worstStand: { riderId: number; segId: number; standS: number; atDeadEnd: boolean } | null;
  /** Frames with a traffic car going a rider's way within 40 m of it (how often one could pass). */
  nearFrames: number;
  yieldingFrames: number;
  steppedOutFrames: number;
  /**
   * Someone on foot a rider took on already inside the room it needs to stop at ROADWAY_RIDER_ACCEL's
   * 2.0 m/s² (its halt for them under v²/4): how many times, and the first (PR B3). Why: the Ginza
   * seg 959 contact was a person put on the rider's line 6.4 m ahead of it (Pedestrians.fill), which
   * only a frame-by-frame trail showed; reported, not checked.
   */
  lateTakes: { count: number; first: { riderId: number; segId: number; kmh: number; haltM: number } | null };
  /**
   * The frames a check counts against a car beside a rider (an overlap; for a car going the rider's
   * way also under 1 m above 30 km/h), each episode with the half second before it (PR B3). Why: a
   * narrow run with 30 overlap frames (−0.40 m at 19.8 km/h) could not be told apart afterwards
   * between a car put beside the rider as it appeared, a rider put back on its lane by the car, and a
   * pass gone wrong (Fable's round 4 review).
   */
  incidents: Incident[];
  /**
   * A rider within 0.1 m of someone on foot (PR B3, round 8): the nearest person to it every frame
   * from 150 frames before to 90 after, both of them as the riders' and the crowd's own records say
   * (walkerTrailRow). Why: a narrow run touched someone (−0.02 m) and the bicycle_walker lines alone
   * could not say how (the round-7 review).
   */
  walkerIncidents: Array<{
    riderId: number;
    personId: number | null;
    frames: Array<Record<string, unknown>>;
  }>;
  /**
   * The longest a rider stood (s of the traffic's clock) waiting for someone to get across its way
   * (phase across), seen or not, and with whom; and the riders taken off while waiting so (how long
   * they had waited). Why (the round-7 review): a rider stood 63 s and for good in view short of
   * someone held at a kerb, and the in-view 60 s check let the 63 s through.
   */
  acrossStand: {
    longestS: number;
    worst: Record<string, unknown> | null;
    takenOff: Array<{ riderId: number; waitedS: number }>;
  };
  /**
   * The longest a traffic car followed one rider (s of the traffic's clock, its kerbLog.follow), read
   * every frame, and which. Why (the round-8 review's nit):
   * traffic_kerb_follow is written at 10 s and every 30 s after, so a check of its largest followS
   * against 30 failed only a follow that reached 40 s.
   */
  follow: { longestS: number; worst: Record<string, unknown> | null };
  /** Seconds the chase going on now (window.__chase) had the autopilot up behind its rider (chaseChance). */
  chase: { riderId: number; chanceS: number } | null;
};
/** One car and one rider, from half a second before the first counted frame to half a second after the last. */
type Incident = {
  /** traffic: going the rider's way (watch.traffic); oncoming: coming the other way (watch.oncoming). */
  tag: "traffic" | "oncoming";
  kind: "overlap" | "under1Over30";
  carId: number;
  riderId: number;
  /** Frames counted against it, and the frames written (the counted ones and those round them). */
  counted: number;
  frames: Snapshot[];
};
/** One frame of an incident (rounded to 0.01): see WATCH's snapshot(). */
type Snapshot = {
  t: number;
  bad: boolean;
  gap: number;
  ahead: number;
  car: Record<string, unknown> & { sinceAppearS: number | null; sincePutBackS: number | null; seen: boolean };
  rider: Record<string, unknown> & { sincePutBackS: number | null; seen: boolean };
};

/**
 * A pass above 30 km/h counts as under 1 m (under1Over30) below PASS_GAP_M less PASS_TRACK_M: what a
 * car's steering misses its planned line by. The traffic plans those passes at exactly 1.0 m
 * (kerbPass), and a 10 t truck that planned 1.0 m went by 0.97–0.99 m off, its body 0.01–0.03 rad off
 * the rider's (narrow run 6 of the round-7 review). Why not 1 m flat: the check then failed on a plan
 * landing on the line, not on a pass planned too near.
 */
const PASS_GAP_M = 1;
const PASS_TRACK_M = 0.05;
/**
 * A rider taken off for standing (bicycle_released `blocked`, after ROADWAY_STAND_RELEASE_S unseen)
 * while it waited for someone to get across (acrossStand) had its wait cut short, not ended: it counts
 * as 30 s once it waited this long (s) of it. Why not any: one that stood at a light first and waited
 * for the walkers crossing in front of it for its last seconds stood for the light.
 */
const ACROSS_CUT_S = 25;
/** The longest a rider may stand waiting for someone to get across its way (s). */
const ACROSS_MAX_S = 30;

/**
 * Page-side: the autopilot off (its key, A or J by the layout, as the player turns it off) and the
 * player's car put beyond the kerb of the road it stands on, on the side it is on (as the narrow
 * scene's): 4 m out, or 6, 9 or 13 m or across, or round the car up to 40 m off, where that spot is
 * not PARK_CLEAR_M outside the carriageway of the road nearest it (the clearest of them where none
 * is). Why round the car too: at 高円寺南 every spot beyond the kerb of the 4.3 m street of the first
 * narrow chase (seg 1550) lay 10 m or more inside a wide road's carriageway (6.7 m or more for the
 * fourth chase's, seg 510). Why (the round-7 review): a chase's car stood on its
 * lane where the autopilot stopped, a rider stood 30 s behind it 6 m off and a traffic car behind that
 * rider 35.3 s, and the check of 30 s failed on the QA's own car. Why clear of every road (round 10):
 * at 高円寺南, after a chase of a rider on a 25 m road, 4 m beyond the kerb of the road nearest the car
 * (seg 1297) lay on another road (seg 1306): a traffic car at 42.5 km/h hit the parked car there and
 * shoved it into a rider standing on it, and the narrow phase booked an accident with a bicycle.
 */
const PARK_CLEAR_M = 1.5;
const PARK_OFF_KERB = `(() => {
  const G = window.__game;
  for (const code of ["KeyA", "KeyJ"]) {
    if (!G.getAutopilot()) break;
    window.dispatchEvent(new KeyboardEvent("keydown", { code }));
    window.dispatchEvent(new KeyboardEvent("keyup", { code }));
  }
  const g = G.traffic.graph;
  const p = G.vehicle.position();
  const hit = g ? g.nearest(p, 40) : null;
  if (!hit) return { parked: false, autopilot: !!G.getAutopilot() };
  const smp = g.sample(hit.seg, hit.s);
  const off = new (G.camera.position.constructor)(p.x - smp.pos.x, 0, p.z - smp.pos.z);
  if (off.length() < 0.1) off.set(smp.dir.z, 0, -smp.dir.x);
  off.normalize();
  // How far (m) a spot is outside the carriageway of the road nearest it (30 m: none that near).
  const clearOf = (at) => {
    const near = g.nearest(at, 30);
    if (!near) return 30;
    const on = g.sample(near.seg, near.s).pos;
    return Math.hypot(on.x - at.x, on.z - at.z) - near.seg.line.width / 2;
  };
  // The first spot clear by PARK_CLEAR_M, else the clearest of them all: beyond its road's kerb, then
  // round the car 10–40 m off in 16 directions.
  let stand = null, clear = -Infinity;
  const tryAt = (at) => {
    const c = clearOf(at);
    const isBetter = clear < ${PARK_CLEAR_M} && c > clear;
    if (isBetter) { stand = at; clear = c; }
  };
  for (const out of [4, 6, 9, 13]) {
    for (const side of [1, -1]) tryAt(smp.pos.clone().addScaledVector(off, side * (hit.seg.line.width / 2 + out)));
  }
  for (const r of [10, 15, 22, 30, 40]) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      tryAt(new (G.camera.position.constructor)(p.x + Math.sin(a) * r, p.y, p.z + Math.cos(a) * r));
    }
  }
  G.vehicle.teleport(stand.setY(p.y), Math.atan2(smp.dir.x, smp.dir.z));
  return { parked: true, seg: hit.seg.id, clearM: Math.round(clear * 100) / 100, autopilot: !!G.getAutopilot() };
})()`;

/**
 * A chase has given the autopilot its chance to come alongside its rider (chaseChance) once it has
 * driven over CHASE_MOVING_MPS within CHASE_UP_M behind that rider, its way, for CHASE_CHANCE_S in
 * all. Why (the round-8 review's nit): of two chases one stood 25 s of its 30 at a red as the rider
 * rode off, and the other's autopilot gave up 0.24 s after the car was put 12.5 m off its lane (the
 * rider had just turned a corner), and the check failed with no chance to measure anything.
 */
const CHASE_UP_M = 20;
const CHASE_MOVING_MPS = 2;
const CHASE_CHANCE_S = 1;

/**
 * Page-side: every frame, each traffic car (TrafficAI.cars, read for the QA only) and the player's car
 * under the autopilot alongside a rider going its way: the gap between the bodies (their boxes: the
 * car's model length and width, 0.92 m half wide for a low car; BICYCLE_BOX for the rider) and its speed.
 */
const WATCH = `(() => {
  const G = window.__game;
  const pass = () => ({ alongside: 0, least: null, leastKmh: null, under1Over30: 0, overlaps: 0 });
  const UNDER_M = ${PASS_GAP_M - PASS_TRACK_M};
  const st = { frames: 0, riderFrames: 0, maxRiders: 0, traffic: pass(), autopilot: pass(), oncoming: pass(),
    walkers: { near: 0, least: null, contactFrames: 0, worst: null },
    maxStandInView: 0, maxStandInViewNotDeadEnd: 0, worstStand: null, yieldingFrames: 0, steppedOutFrames: 0, nearFrames: 0,
    lateTakes: { count: 0, first: null }, incidents: [], walkerIncidents: [],
    acrossStand: { longestS: 0, worst: null, takenOff: [] }, follow: { longestS: 0, worst: null }, chase: null };
  let lastClock = null;
  const takenOn = new Map();
  // The walkers' incidents (walkerIncidents): each rider's last WALKER_PRE_ROLL rows, and the ones being written.
  const WALKER_PRE_ROLL = 150, WALKER_AFTER = 90, WALKER_INCIDENTS = 6;
  const walkerRows = new Map();
  const walkerWriting = new Map();
  // Since when (the traffic's clock) each rider has stood waiting for someone to get across (acrossStand).
  const acrossSince = new Map();
  // The incidents' records: when the watch first saw each car (null: on the road when it began), the
  // last half second of each car and rider near each other, and the episodes being written.
  const PRE_ROLL = 30, INCIDENTS = 8, INCIDENT_FRAMES = 150;
  const appearedAt = new Map();
  const preRoll = new Map();
  const writing = new Map();
  const rd = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const lateral = (car) => {
    const g = G.traffic.graph;
    if (!g || !car) return null;
    const on = g.nearestOn(car.seg, car.object.position);
    return rd(car.dir === 1 ? on.lateral : -on.lateral);
  };
  // The gap between the bodies (m; − overlapping): the rider's box (BICYCLE_BOX: 0.925 m half long,
  // 0.3 m half wide) and the car's at (x, z) on its heading, by separating axes (as the tests' boxGap).
  // Why not across the rider's heading less the half widths: with the two 20–60° apart (counted up to
  // 60°) it read bodies 0.3–0.6 m apart as overlapping (−0.39 m, the round-5 review).
  const boxGap = (r, x, z, yaw, half, halfWidth) => {
    let best = -Infinity;
    for (const t of [r.yaw, r.yaw + Math.PI / 2, yaw, yaw + Math.PI / 2]) {
      const ax = Math.sin(t), az = Math.cos(t);
      const ext = (oy, h, w) => Math.abs(Math.sin(oy) * ax + Math.cos(oy) * az) * h + Math.abs(Math.cos(oy) * ax - Math.sin(oy) * az) * w;
      best = Math.max(best, Math.abs((x - r.x) * ax + (z - r.z) * az) - ext(r.yaw, 0.925, 0.3) - ext(yaw, half, halfWidth));
    }
    return best;
  };
  const sinceTraffic = (at) => (at === null || at === undefined ? null : rd(G.traffic.time - at));
  // TrafficAI's cars and Bicycles' riders are read for the QA only (their pilots, turns and memories).
  const snapshot = (r, c, gap, ahead, bad) => {
    const inner = (G.bicycles.riders ?? []).find((x) => x.id === r.id);
    const rc = inner?.car;
    const last = c.kerb?.last?.decision;
    const latch = c.kerb?.latch?.decision;
    const born = appearedAt.get(c.id);
    const now = performance.now() / 1000;
    return {
      t: rd(now), bad, gap: rd(gap), ahead: rd(ahead),
      car: { id: c.id, kind: c.vehicle?.kind ?? "car", seg: c.seg.id, widthM: c.seg.line.width, s: rd(c.s), len: rd(c.seg.length),
        lat: lateral(c), kmh: rd(c.speed * 3.6), yaw: rd(c.yaw), sinceAppearS: born === null || born === undefined ? null : rd(now - born),
        sincePutBackS: sinceTraffic(c.putBackAt), sinceShoveS: sinceTraffic(c.shovedAt), seen: G.traffic.isSeen(c.object.position),
        pass: last ? [last.action, last.reason ?? null, rd(last.shift), rd(last.gap), last.crossesCentre ?? null] : null,
        latch: latch ? latch.action : null, shift: rd(c.kerb?.shift), look: rd(c.lookGap),
        turn: c.turn ? [c.turn.from.id, c.turn.to.id, c.turn.path ? 1 : 0] : null, turned: c.turned ? [c.turned.from.id, c.turned.to.id] : null,
        next: c.route[0]?.seg.id ?? null },
      rider: { id: r.id, carId: rc?.id ?? null, seg: r.segId, widthM: r.widthM, s: rd(rc?.s), len: rd(rc?.seg.length), lat: lateral(rc),
        kmh: rd(r.speed * 3.6), yaw: rd(r.yaw), extraLeft: rd(r.extraLeft), sincePutBackS: sinceTraffic(rc?.putBackAt),
        seen: G.traffic.isSeen(new V(r.x, r.y, r.z)), yielding: r.yielding, standS: rd(r.standS), next: rc?.route[0]?.seg.id ?? null,
        // Its own stages (the round-7 review's day seg 1030 could not be told apart without them): walking
        // its bike across, out round a parked car, getting by someone on foot.
        walksAcross: inner?.pilot.walksAcross ?? null, stepOut: inner?.stepOut ? (inner.stepOut.wasHeld ? "held" : "out") : null, walker: r.walker },
    };
  };
  // Every frame for a car beside a rider (tag as the check that counts it): kept for half a second;
  // at a counted frame (an overlap; for "traffic" also under 1 m above 30 km/h) an episode opens with
  // that half second and writes each frame until half a second after its last counted one.
  const record = (tag, r, c) => {
    const p = c.object.position;
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    const dx = p.x - r.x, dz = p.z - r.z;
    const ahead = dx * fx + dz * fz;
    const gap = boxGap(r, p.x, p.z, c.yaw, c.half, c.vehicle ? c.vehicle.width / 2 : 0.92);
    const key = tag + "/" + c.id + "/" + r.id;
    const isNear = Math.abs(ahead) < c.half + RIDER_HALF + 3 && gap < 1.5;
    if (!isNear) {
      preRoll.delete(key);
      writing.delete(key);
      return;
    }
    const isAlongside = Math.abs(ahead) < c.half + RIDER_HALF;
    const kmh = c.speed * 3.6;
    const kind = !isAlongside ? null : gap < 0 ? "overlap" : tag === "traffic" && gap < UNDER_M - 1e-9 && kmh > 30 + 1e-6 ? "under1Over30" : null;
    const snap = snapshot(r, c, gap, ahead, kind !== null);
    const open = writing.get(key);
    if (open) {
      if (open.frames.length < INCIDENT_FRAMES) open.frames.push(snap);
      if (kind !== null) { open.counted++; open.quiet = 0; }
      else if (++open.quiet > PRE_ROLL) writing.delete(key);
      return;
    }
    const kept = preRoll.get(key) ?? [];
    kept.push(snap);
    if (kept.length > PRE_ROLL) kept.shift();
    preRoll.set(key, kept);
    if (kind === null || st.incidents.length >= INCIDENTS) return;
    const incident = { tag, kind, carId: c.id, riderId: r.id, counted: 1, frames: kept.slice() };
    st.incidents.push(incident);
    // The episode's own counters stay off the record (quiet: frames since its last counted one).
    writing.set(key, Object.defineProperty(incident, "quiet", { value: 0, writable: true, enumerable: false }));
    preRoll.delete(key);
  };
  // A rider's body (BICYCLE_BOX: 0.925 m half long, 0.3 m half wide) to a person's (0.28 m) on the ground.
  const bodyGap = (r, q) => {
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    const dx = q.x - r.x, dz = q.z - r.z;
    const along = Math.abs(dx * fx + dz * fz) - RIDER_HALF, across = Math.abs(dx * fz - dz * fx) - 0.3;
    const inside = along < 0 && across < 0;
    return (inside ? Math.max(along, across) : Math.hypot(Math.max(0, along), Math.max(0, across))) - 0.28;
  };
  const note = (acc, gap, kmh) => {
    acc.alongside++;
    if (acc.least === null || gap < acc.least) { acc.least = gap; acc.leastKmh = kmh; }
    if (gap < UNDER_M - 1e-9 && kmh > 30 + 1e-6) acc.under1Over30++;
    if (gap < 0) acc.overlaps++;
  };
  const V = G.camera.position.constructor;
  const RIDER_HALF = 0.925;
  const measure = (acc, r, x, y, z, yaw, half, halfWidth, kmh) => {
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    if (Math.sin(yaw) * fx + Math.cos(yaw) * fz < 0.5 || Math.abs(y - r.y) > 3) return;
    alongside(acc, r, x, z, yaw, half, halfWidth, kmh);
  };
  const alongside = (acc, r, x, z, yaw, half, halfWidth, kmh) => {
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    const dx = x - r.x, dz = z - r.z;
    const ahead = dx * fx + dz * fz;
    const across = Math.abs(dx * fz - dz * fx);
    if (Math.abs(ahead) >= half + RIDER_HALF || across > 6) return;
    note(acc, boxGap(r, x, z, yaw, half, halfWidth), kmh);
  };
  // Someone on foot as the crowd keeps them (Pedestrians' records, read for the QA only), by the key a
  // rider holds for them (their position, their stroller's centre or a bike's end: walkersOf).
  const personOf = (key) => {
    if (key === null) return null;
    const q = G.pedestrians.list.find((x) => x.object.position === key || x.stroller?.centre === key || (x.bike?.ends ?? []).includes(key));
    if (!q) return "not in the crowd";
    const w = q.walk;
    return { id: q.profile?.id ?? null, x: rd(q.object.position.x), z: rd(q.object.position.z), state: q.state, speed: rd(q.speed), head: rd(q.heading),
      stillS: rd(q.stillS ?? 0), light: q.isWaitingForLight ?? null, toCross: q.isWaitingToCross ?? null, riderWaitS: rd(q.riderWaitS ?? 0), blocked: rd(q.blocked),
      walk: w ? { seg: w.seg?.id ?? null, segW: w.seg?.line?.width ?? null, s: rd(w.s), side: w.side, dir: w.dir, leg: w.leg ? { i: w.leg.i, n: w.leg.points.length, crossTo: w.leg.crossTo } : null } : null };
  };
  // One frame of a rider and the person nearest it (walkerIncidents): the box gap, the rider's heading
  // off its road's (rel, rad, + left), both across its road (m left of its centreline the way it rides),
  // the gap byWalker reads across the road (their left − its body's − 0.25 − 0.3), and the person.
  const walkerTrailRow = (r, rc, inner, q, gap) => {
    const g = G.traffic.graph;
    const at = q.object.position;
    const sgn = rc.dir === 1 ? 1 : -1;
    const onR = g.nearestOn(rc.seg, rc.object.position);
    const onP = g.nearestOn(rc.seg, at);
    const way = g.sample(rc.seg, onR.s).dir;
    const rel = r.yaw - Math.atan2(way.x * sgn, way.z * sgn);
    const latR = sgn * onR.lateral, latP = sgn * onP.lateral;
    const pilot = inner?.pilot;
    return { t: rd(performance.now() / 1000), gap: rd(gap), latGap: rd(latP - latR - 0.55),
      rider: { id: r.id, seg: r.segId, widthM: r.widthM, s: rd(rc.s), len: rd(rc.seg.length), kmh: rd(r.speed * 3.6), yaw: rd(r.yaw),
        rel: rd(Math.atan2(Math.sin(rel), Math.cos(rel))), lat: rd(latR), extraLeft: rd(r.extraLeft), phase: r.walker,
        halt: rd(Math.min(999, pilot?.halt ?? 999)), walksAcross: pilot?.walksAcross ?? null, capKmh: rd(Math.min(99, (pilot?.capMps ?? 99) * 3.6)),
        turn: rc.turn ? [rc.turn.from.id, rc.turn.to.id, rc.turn.path ? rc.turn.path.kind ?? 1 : 0] : null, seen: G.traffic.isSeen(new V(r.x, r.y, r.z)) },
      person: { id: q.profile?.id ?? null, x: rd(at.x), z: rd(at.z), lat: rd(latP), ahead: rd((onP.s - onR.s) * sgn), state: q.state, head: rd(q.heading),
        stillS: rd(q.stillS ?? 0), riderWaitS: rd(q.riderWaitS ?? 0), light: q.isWaitingForLight ?? null, toCross: q.isWaitingToCross ?? null,
        leg: q.walk?.leg ? 1 : 0, seg: q.walk?.seg?.id ?? null, stroller: !!q.stroller, bike: !!q.bike } };
  };
  const tick = () => {
    st.frames++;
    const seenAt = st.frames === 1 ? null : performance.now() / 1000;
    for (const c of G.traffic.cars) if (!appearedAt.has(c.id)) appearedAt.set(c.id, seenAt);
    const B = G.bicycles;
    if (B) {
      const riders = B.list();
      st.maxRiders = Math.max(st.maxRiders, riders.length);
      if (riders.length > 0) st.riderFrames++;
      if (riders.some((r) => r.yielding)) st.yieldingFrames++;
      if (riders.some((r) => r.steppedOut)) st.steppedOutFrames++;
      let isNear = false;
      for (const r of riders) {
        for (const c of G.traffic.cars) {
          if (c.kerbRider || !c.alive) continue;
          const p = c.object.position;
          const isSameWay = Math.sin(c.yaw) * Math.sin(r.yaw) + Math.cos(c.yaw) * Math.cos(r.yaw) > 0.5;
          if (isSameWay && Math.hypot(p.x - r.x, p.z - r.z) < 40) isNear = true;
          measure(st.traffic, r, p.x, p.y, p.z, c.yaw, c.half, c.vehicle ? c.vehicle.width / 2 : 0.92, c.speed * 3.6);
          const isOncoming = Math.sin(c.yaw) * Math.sin(r.yaw) + Math.cos(c.yaw) * Math.cos(r.yaw) < -0.5;
          if (isOncoming && Math.abs(p.y - r.y) <= 3)
            alongside(st.oncoming, r, p.x, p.z, c.yaw, c.half, c.vehicle ? c.vehicle.width / 2 : 0.92, c.speed * 3.6);
          // As measure() takes a car going the rider's way (its heading by the rider's, not the car's).
          const isMeasured = Math.sin(c.yaw) * Math.sin(r.yaw) + Math.cos(c.yaw) * Math.cos(r.yaw) >= 0.5;
          const isLevel = Math.abs(p.y - r.y) <= 3;
          if (isMeasured && isLevel) record("traffic", r, c);
          if (isOncoming && isLevel) record("oncoming", r, c);
        }
        let isTouching = false;
        for (const q of G.pedestrians.list) {
          const points = [q.object.position, ...(q.stroller ? [q.stroller.centre] : [])];
          for (const at of points) {
            if (Math.abs(at.y - r.y) > 3) continue;
            const gap = bodyGap(r, at);
            if (gap >= 3) continue;
            st.walkers.near++;
            if (st.walkers.least === null || gap < st.walkers.least) {
              st.walkers.least = gap;
              st.walkers.worst = { riderId: r.id, segId: r.segId, gap: Math.round(gap * 100) / 100, state: q.state };
            }
            if (gap < 0) isTouching = true;
          }
        }
        if (isTouching) st.walkers.contactFrames++;
        // B.riders is read for the QA only (the rider's pilot and the person it is getting by).
        const inner = (B.riders ?? []).find((x) => x.id === r.id);
        const rc = inner?.car;
        // The nearest person within 6 m and both of them, frame by frame (walkerIncidents).
        let nq = null, ng = Infinity;
        for (const q of G.pedestrians.list) {
          const at = q.object.position;
          if (Math.abs(at.y - r.y) > 3) continue;
          const gap = bodyGap(r, at);
          if (gap < ng) { ng = gap; nq = q; }
        }
        if (nq && ng < 6 && rc) {
          const row = walkerTrailRow(r, rc, inner, nq, ng);
          const rows = walkerRows.get(r.id) ?? [];
          walkerRows.set(r.id, rows);
          rows.push(row);
          if (rows.length > WALKER_PRE_ROLL) rows.shift();
          const open = walkerWriting.get(r.id);
          if (open) {
            open.frames.push(row);
            if (--open.left <= 0) walkerWriting.delete(r.id);
          } else if (ng < 0.1 && st.walkerIncidents.length < WALKER_INCIDENTS) {
            const incident = { riderId: r.id, personId: nq.profile?.id ?? null, frames: rows.slice() };
            st.walkerIncidents.push(incident);
            walkerWriting.set(r.id, { frames: incident.frames, left: WALKER_AFTER });
          }
        } else {
          walkerRows.delete(r.id);
          walkerWriting.delete(r.id);
        }
        // Waiting for someone to get across its way, standing (acrossStand), seen or not.
        const clock = G.traffic.time;
        const isWaitingAcross = r.walker === "across" && r.speed < 0.3;
        if (isWaitingAcross) {
          const wait = acrossSince.get(r.id) ?? { since: clock, last: clock };
          wait.last = clock;
          acrossSince.set(r.id, wait);
          const waited = clock - wait.since;
          if (waited > st.acrossStand.longestS) {
            const isOther = st.acrossStand.worst?.riderId !== r.id;
            st.acrossStand.longestS = waited;
            if (isOther || st.frames % 30 === 0)
              st.acrossStand.worst = { riderId: r.id, segId: r.segId, widthM: r.widthM, waitedS: rd(waited), x: rd(r.x), z: rd(r.z),
                seen: G.traffic.isSeen(new V(r.x, r.y, r.z)), aheadM: rd(inner?.walker?.ahead ?? null), person: personOf(inner?.walker?.key ?? null) };
          }
        } else {
          acrossSince.delete(r.id);
        }
        const key = inner?.walker?.key ?? null;
        const isNewTake = key !== null && takenOn.get(r.id) !== key;
        takenOn.set(r.id, key);
        const halt = inner?.pilot.halt ?? Infinity;
        const isLate = isNewTake && Number.isFinite(halt) && r.speed > 1 && halt < (r.speed * r.speed) / 4;
        if (isLate) {
          st.lateTakes.count++;
          st.lateTakes.first ??= { riderId: r.id, segId: r.segId, kmh: Math.round(r.speed * 36) / 10, haltM: Math.round(halt * 100) / 100 };
        }
        if (G.getAutopilot()) {
          const p = G.vehicle.position();
          measure(st.autopilot, r, p.x, p.y, p.z, G.vehicle.yaw(), 2.25, 0.92, G.vehicle.forwardSpeed() * 3.6);
        }
        const isSeen = G.traffic.isSeen(new V(r.x, r.y, r.z));
        if (isSeen && !r.atDeadEnd) st.maxStandInViewNotDeadEnd = Math.max(st.maxStandInViewNotDeadEnd, r.standS);
        if (isSeen && r.standS > st.maxStandInView) {
          st.maxStandInView = r.standS;
          st.worstStand = { riderId: r.id, segId: r.segId, standS: r.standS, atDeadEnd: r.atDeadEnd };
        }
      }
      if (isNear) st.nearFrames++;
      for (const [id, wait] of acrossSince) {
        const isGone = !riders.some((r) => r.id === id);
        if (!isGone) continue;
        st.acrossStand.takenOff.push({ riderId: id, waitedS: rd(wait.last - wait.since) });
        acrossSince.delete(id);
      }
      // Each traffic car following one of the riders (its kerbLog.follow, read for the QA only): how
      // long, every frame (traffic_kerb_follow is written at 10 s and every 30 s after).
      const now = G.traffic.time;
      const dt = lastClock === null ? 0 : Math.max(0, now - lastClock);
      lastClock = now;
      const riderCars = new Map((B.riders ?? []).map((x) => [x.car?.id, x]));
      for (const c of G.traffic.cars) {
        const f = c.kerbLog?.follow;
        const inner = f ? riderCars.get(f.riderId) : undefined;
        const rc = inner?.car;
        const followS = f ? now - f.since : 0;
        if (!f || !rc || !c.alive || followS <= st.follow.longestS) continue;
        st.follow.longestS = followS;
        st.follow.worst = { carId: c.id, riderId: inner.id, segId: rc.seg.id, widthM: rc.seg.line.width, followS: rd(followS),
          reason: c.kerb?.last?.decision?.reason ?? null, seen: G.traffic.isSeen(rc.object.position) };
      }
      // The chase going on (window.__chase, set as the player's car is put behind its rider): the
      // seconds the autopilot drove on up behind that rider its way (CHASE_UP_M, chaseChance).
      const chase = window.__chase ?? null;
      const chased = chase ? riders.find((x) => x.id === chase.riderId) : undefined;
      if (chase && chased && G.getAutopilot()) {
        const p = G.vehicle.position();
        const fx = Math.sin(chased.yaw), fz = Math.cos(chased.yaw);
        const dx = p.x - chased.x, dz = p.z - chased.z;
        const ahead = dx * fx + dz * fz;
        const isSameWay = Math.sin(G.vehicle.yaw()) * fx + Math.cos(G.vehicle.yaw()) * fz > 0.5;
        const isUp = isSameWay && ahead > -${CHASE_UP_M} && ahead < 2.25 + RIDER_HALF && Math.abs(dx * fz - dz * fx) < 6;
        if (isUp && G.vehicle.forwardSpeed() > ${CHASE_MOVING_MPS}) chase.chanceS += dt;
      }
      st.chase = chase;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__bikeWatch = st;
  return true;
})()`;

/**
 * The narrow phase's 高円寺南 scene (PR B3, the round-5 review): the narrow run that failed one time in
 * eleven had its riders appear on seg 1555, 2708, 1528, 1391 and 2214, and rider 5 rode out of the
 * 4.3 m seg 2037 by a left turn onto the 25 m seg 1717 as a traffic saloon came along seg 1718 the
 * same way at 27–38 km/h, which went by it 0.3 m off. Each trial puts a rider SCENE_RIDER_BACK_M short
 * of that junction (on seg 2214 when it leads into seg 2037, else on seg 2037), its way on set to the
 * failing rider's, and a saloon of the traffic's SCENE_TRIALS[i] m up seg 1718 at SCENE_KMH (the
 * player's car standing off the far kerb); then watches them for SCENE_TRIAL_S. The watch's own
 * checks count the frames as in the rest of the phase. While the scene runs no one on foot is about
 * it: the crowd is held at 0 and everyone walking within SCENE_CLEAR_M of the junction or the rider's
 * spot is taken off, at the setup and every frame after (given back its crowd once the scene is
 * over). Each trial's rider is taken off as it ends, and the riders' target set back. A trial whose street had a car on it or someone on foot by the rider's spot still, whose
 * saloon the traffic held short of the junction (a queue there) or whose rider went is set up again
 * (3 tries); one that never ran its course counts as not run, and without the meeting trials
 * (SCENE_MEETS) the scene's check says it was not carried out rather than failed.
 * Why clear the people (the round-6 review): the crowd fills 30–180 m from the player's car, which the
 * first trial stands by the junction, so the rider's spot about 45 m off had someone within 10 m from
 * the second trial on: the trials of 50 and 65 m never ran in three runs, and the check failed for it.
 * The segment ids come from the order the tiles were built in that run, and another run numbers them
 * otherwise (seg 2037 was a 2.5 m street in the first try of this scene): where those ids are not
 * that junction, the scene takes the junction of its kind nearest where the phase began (a two-way
 * street the riders ride under 5.5 m and 25 m or longer meeting a road of 20 m or more running
 * through, 40 m of it or more before the junction with no stop line on it, a left turn onto it, no
 * signal for the street), and says which in its record.
 */
const SCENE_SEGS = { rider: 2214, out: 2037, onto: 1717, car: 1718 } as const;
const SCENE_RIDER_BACK_M = 25;
const SCENE_KMH = 32;
const SCENE_TRIALS = [20, 35, 50, 65];
/** The trials where the saloon meets the rider at the junction (20 and 35 m: it is by first). */
const SCENE_MEETS = [50, 65];
const SCENE_TRIAL_S = 20;
/** People walking within this (m) of the scene's junction or the rider's spot are taken off while it runs. */
const SCENE_CLEAR_M = 60;

/** One trial of the scene, page-side (TrafficAI's cars and Bicycles' riders read and set for the QA only). */
const SCENE_SETUP = (carBackM: number, startAt: { x: number; z: number }) => `(() => {
  const G = window.__game;
  const T = G.traffic, B = G.bicycles, g = T.graph;
  const S = ${JSON.stringify(SCENE_SEGS)};
  const seg = (id) => g.segments.find((x) => x.id === id) ?? null;
  const shared = (p, q) => [p.from, p.to].find((n) => n === q.from || n === q.to);
  // A road's way out of / into a node, unit, on the ground (x east, z south).
  const wayAt = (x, node, isOut) => {
    const atFrom = x.from === node;
    const smp = g.sample(x, atFrom ? Math.min(2, x.length) : Math.max(0, x.length - 2));
    const base = g.sample(x, atFrom ? 0 : x.length).pos;
    const d = smp.pos.clone().sub(base).setY(0).normalize();
    return isOut ? d : d.negate();
  };
  const isSignalled = (x, dir) => !!G.control?.nextStop(x, dir, 0, (ap) => ap.kind === "signal" && ap.site === "junction");
  const deflection = (p, q) => Math.atan2(p.z * q.x - p.x * q.z, p.x * q.x + p.z * q.z);
  // The junction by the failing run's ids, if they are it: else the nearest of its kind.
  const byIds = (() => {
    const [a0, b0, onto0, from0] = [S.rider, S.out, S.onto, S.car].map(seg);
    if (!b0 || !onto0 || !from0) return null;
    const node0 = shared(b0, onto0);
    const isIt = node0 !== undefined && (from0.from === node0 || from0.to === node0) && b0.line.width >= 4 && b0.line.width < 5.5 && onto0.line.width >= 20;
    return isIt ? { a: a0, b: b0, onto: onto0, from: from0, node: node0, how: "ids" } : null;
  })();
  const nearest = (() => {
    let best = null;
    for (const [node, ids] of g.nodes) {
      const here = ids.map((id) => g.segments[id]).filter(Boolean);
      for (const b1 of here) {
        // A street the riders ride (4.3 m; not the 2.5 m and 3 m ones, ridesOn) under 5.5 m.
        const isStreet = b1.line.width >= 4 && b1.line.width < 5.5 && b1.oneway === 0 && b1.length >= 25;
        if (!isStreet || isSignalled(b1, b1.to === node ? 1 : -1)) continue;
        const inWay = wayAt(b1, node, false);
        for (const onto1 of here) {
          if (onto1 === b1 || onto1.line.width < 20) continue;
          const turn = deflection(inWay, wayAt(onto1, node, true));
          if (turn < Math.PI / 4 || turn > (3 * Math.PI) / 4) continue;
          const from1 = here.find((x) => x !== b1 && x !== onto1 && x.line.width === onto1.line.width && x.length >= 40 && wayAt(x, node, false).dot(wayAt(onto1, node, true)) > 0.8);
          // No signal, stop sign nor crossing's light holding the saloon on its way to the junction.
          if (!from1 || G.control?.nextStop(from1, from1.to === node ? 1 : -1, 0)) continue;
          const p = g.sample(b1, b1.to === node ? b1.length : 0).pos;
          const d = Math.hypot(p.x - ${startAt.x}, p.z - ${startAt.z});
          if (!best || d < best.d) best = { a: null, b: b1, onto: onto1, from: from1, node, d, how: "nearest of its kind" };
        }
      }
    }
    return best;
  })();
  const J = byIds ?? nearest;
  if (!J) return { ok: false, why: "no such junction on the graph" };
  const { b, onto, from, node } = J;
  const a = J.a;
  const nodeAt = g.sample(b, b.to === node ? b.length : 0).pos.clone();
  const ontoOut = wayAt(onto, node, true);
  const outHalf = b.line.width / 2;
  const ontoHalf = onto.line.width / 2;
  const bDir = b.to === node ? 1 : -1;
  const ontoDir = onto.from === node ? 1 : -1;
  const fromDir = from.to === node ? 1 : -1;
  const ab = a ? shared(a, b) : undefined;
  const isOnA = a !== null && ab !== undefined && ab !== node && a.length > 1;
  const aDir = isOnA ? (a.to === ab ? 1 : -1) : bDir;
  const riderSeg = isOnA ? a : b;
  const back = ${SCENE_RIDER_BACK_M};
  const s = isOnA ? Math.max(0, riderSeg.length - Math.max(1, back - b.length)) : Math.max(0, b.length - back);
  // Not onto a street a car is on or about to leave: placed by hand, the rider would appear in its way
  // (no rider appears within 10 m of a car of its own accord).
  const spot = g.sample(riderSeg, aDir === 1 ? s : riderSeg.length - s).pos;
  const isBusy = T.cars.some((c) => c.kerbRider === null && (c.seg === b || c.seg === riderSeg || c.object.position.distanceTo(spot) < 25));
  if (isBusy) return { ok: false, why: "a car on the street" };
  // No one on foot about the scene (SCENE_CLEAR_M; Pedestrians.remove, read for the QA only): the crowd
  // held at 0 adds no one, and the tick takes off anyone walking in later (a crowd target set anew on
  // the minute fills a frame before the tick holds it at 0 again).
  window.__sceneCrowd ??= G.pedestrians.crowd;
  const clearOf = () => {
    const P = G.pedestrians;
    P.crowd = 0;
    for (let i = P.list.length - 1; i >= 0; i--) {
      const q = P.list[i];
      const at = q.object.position;
      const isAbout = [spot, nodeAt].some((c) => Math.hypot(at.x - c.x, at.z - c.z) < ${SCENE_CLEAR_M});
      if (q.state === "walk" && isAbout) P.remove(i);
    }
  };
  clearOf();
  // Nor by someone on foot still (one standing, talking or hurt is not taken off): put 0.5 m from a
  // person walking its way, a rider stood in them (−0.56 m, 21 frames) while no rider appears within
  // 6 m of anyone of its own accord.
  const isByPeople = G.pedestrians.list.some((q) => q.object.position.distanceTo(spot) < 10);
  if (isByPeople) return { ok: false, why: "someone on foot by the spot" };
  const id = B.place(riderSeg, aDir, s);
  const inner = id === null ? null : B.riders.find((x) => x.id === id);
  if (!inner) return { ok: false, why: "no rider placed" };
  // Its pilot's graph first: a pilot drops its answers on a graph new to it (BicyclePilot.next), and the
  // answers set before its first question were gone (the round-6 review's nit).
  inner.pilot.graph = g;
  if (isOnA) inner.pilot.answers.set(a.id + "/" + aDir, { seg: b, dir: bDir });
  inner.pilot.answers.set(b.id + "/" + bDir, { seg: onto, dir: ontoDir });
  // The saloon: along seg 1718 into seg 1717, then the straightest way on (its pilot's).
  const dirAt = (x, d, atEnd) => {
    const smp = g.sample(x, (d === 1) === atEnd ? x.length : 0);
    return d === 1 ? smp.dir.clone() : smp.dir.clone().negate();
  };
  const pilot = {
    next: (_g, last, endNode, options) => {
      if (last.seg === from) return { seg: onto, dir: ontoDir };
      const end = dirAt(last.seg, last.dir, true);
      let best = null;
      for (const o of options) {
        const d = o.from === endNode ? 1 : -1;
        const k = dirAt(o, d, false).dot(end);
        if (!best || k > best.k) best = { k, step: { seg: o, dir: d } };
      }
      return best?.step ?? null;
    },
    cruise: () => ${SCENE_KMH} / 3.6,
    haltAhead: () => Infinity,
    shiftAt: () => 0,
  };
  const template = T.cars.find((c) => !c.pilot && !c.vehicle)?.object;
  const Group = T.cars[0]?.object.constructor;
  const object = template ? template.clone() : new Group();
  const car = T.adopt({ kind: "patrol", seg: from, dir: fromDir, s: Math.max(0, from.length - ${carBackM}), speed: ${SCENE_KMH} / 3.6, pilot, loadSeed: 7,
    vehicle: { object, kind: "patrol", length: 4.5, width: 1.84, height: 1.5, wheels: [], beacons: [[], []], lamps: new Map() } });
  if (!car) return { ok: false, why: "no car adopted" };
  // The rider counts toward the target, so the owner keeps it (one over the target, the farthest
  // unseen goes); the player's car stands across the wide road from the street, off its far kerb
  // (4 m beyond the carriageway, 10 m short of the junction on the saloon's side), so neither leaves
  // for being far and nothing of the scene's way is blocked. Why not behind the rider on its street:
  // on a street of 25–55 m it stood at its far end in the way of a traffic car turning in, which then
  // met the rider; nor where the phase began: the junction was 600 m off and the rider went.
  const targetBefore = B.target;
  B.target = Math.max(B.target, B.count());
  const inWay = wayAt(b, node, false);
  const stand = nodeAt.clone().addScaledVector(inWay, onto.line.width / 2 + 4).addScaledVector(ontoOut, -(b.line.width / 2 + 10));
  G.vehicle.teleport(stand.setY(nodeAt.y + 0.9), Math.atan2(ontoOut.x, ontoOut.z));
  const st = { riderId: id, carId: car.id, targetBefore, least: null, leastKmh: null, under1Over30: 0, carLowestNearKmh: null, riderOnto: false, carPast: false, riderStoodS: 0, carSlowest: null };
  const box = (x, z, yaw, h, w) => ({ x, z, yaw, h, w });
  const gap = (p, q) => {
    let best = -Infinity;
    for (const t of [p.yaw, p.yaw + Math.PI / 2, q.yaw, q.yaw + Math.PI / 2]) {
      const ax = Math.sin(t), az = Math.cos(t);
      const ext = (o) => Math.abs(Math.sin(o.yaw) * ax + Math.cos(o.yaw) * az) * o.h + Math.abs(Math.cos(o.yaw) * ax - Math.sin(o.yaw) * az) * o.w;
      best = Math.max(best, Math.abs((q.x - p.x) * ax + (q.z - p.z) * az) - ext(p) - ext(q));
    }
    return best;
  };
  let last = performance.now();
  const tick = () => {
    if (window.__scene !== st) return;
    clearOf();
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    const rv = B.list().find((x) => x.id === id);
    // Placed by the traffic's update (adopt() leaves its object at the origin until then).
    const isPlaced = Number.isFinite(car.rear.x) && car.object.position.lengthSq() > 1e-6;
    if (rv && car.alive !== false && isPlaced) {
      const kmh = car.speed * 3.6;
      const p = car.object.position;
      const d = gap(box(rv.x, rv.z, rv.yaw, 0.925, 0.3), box(p.x, p.z, car.yaw, car.half, 0.92));
      if (st.least === null || d < st.least) { st.least = d; st.leastKmh = kmh; }
      // What the saloon's look had when it went slowest (what held it, if anything did).
      if (st.carSlowest === null || kmh < st.carSlowest.kmh) {
        const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
        const aheadOf = (q) => ({ along: (q.x - p.x) * fx + (q.z - p.z) * fz, across: Math.abs((q.x - p.x) * fz - (q.z - p.z) * fx) });
        let near = null;
        for (const o of T.cars) {
          if (o === car) continue;
          const w = aheadOf(o.object.position);
          if (w.along > 0 && w.along < 20 && w.across < 3 && (!near || w.along < near.along)) near = { along: w.along, across: w.across, kind: o.vehicle?.kind ?? "car", kmh: o.speed * 3.6, rider: o.kerbRider !== null };
        }
        const pv = aheadOf(G.vehicle.position());
        st.carSlowest = { kmh, look: car.lookGap, seg: car.seg.id, toNode: Math.hypot(p.x - nodeAt.x, p.z - nodeAt.z), near, player: { along: pv.along, across: pv.across } };
      }
      if (d < 1 - 1e-9 && kmh > 30 + 1e-6) st.under1Over30++;
      if (Math.hypot(p.x - nodeAt.x, p.z - nodeAt.z) < 30) st.carLowestNearKmh = Math.min(st.carLowestNearKmh ?? Infinity, kmh);
      // By where they are (a new graph renumbers the roads): out on the road past the street's mouth,
      // within its carriageway; the saloon past the junction.
      const rOut = (rv.x - nodeAt.x) * ontoOut.x + (rv.z - nodeAt.z) * ontoOut.z;
      const rAcross = Math.abs((rv.x - nodeAt.x) * ontoOut.z - (rv.z - nodeAt.z) * ontoOut.x);
      if (rOut > outHalf + 2 && rAcross < ontoHalf) st.riderOnto = true;
      if ((p.x - nodeAt.x) * ontoOut.x + (p.z - nodeAt.z) * ontoOut.z > 5) st.carPast = true;
      if (rv.speed < 0.3) st.riderStoodS += dt;
    }
    requestAnimationFrame(tick);
  };
  window.__scene = st;
  window.__sceneCar = car;
  requestAnimationFrame(tick);
  return { ok: true, junction: J.how, segs: { rider: riderSeg.id, out: b.id, onto: onto.id, car: from.id }, widths: [b.line.width, onto.line.width],
    at: [Math.round(nodeAt.x), Math.round(nodeAt.z)], carFromM: Math.min(${carBackM}, from.length) };
})()`;

/** Ends a trial: its record (rounded), and the saloon taken off the road. */
const SCENE_END = `(() => {
  const st = window.__scene;
  window.__scene = null;
  if (window.__sceneCar) window.__game.traffic.release(window.__sceneCar);
  window.__sceneCar = null;
  // The trial's rider off too (Bicycles.takeOff, as clear() does), and the target as it was: left on,
  // the riders put there by hand gathered round the scene's junction, and one standing by the stub of
  // its 30 m road at a dead end was driven into by a traffic car going into the stub (round 7).
  const B = window.__game.bicycles;
  const at = st ? B.riders.findIndex((x) => x.id === st.riderId) : -1;
  if (at >= 0) B.takeOff(at, "cleared", null);
  if (st) B.target = st.targetBefore;
  const rd = (v) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const slow = st?.carSlowest;
  return st ? { ...st, least: rd(st.least), leastKmh: rd(st.leastKmh), carLowestNearKmh: rd(st.carLowestNearKmh), riderStoodS: rd(st.riderStoodS),
    carSlowest: slow ? { kmh: rd(slow.kmh), look: rd(slow.look), seg: slow.seg, toNode: rd(slow.toNode),
      near: slow.near ? { ...slow.near, along: rd(slow.near.along), across: rd(slow.near.across), kmh: rd(slow.near.kmh) } : null,
      player: { along: rd(slow.player.along), across: rd(slow.player.across) } } : null } : null;
})()`;

/** Page-side: the riders now, without their scene objects. */
const RIDERS = `(window.__game.bicycles?.list() ?? []).map(({ object, ...r }) => r)`;

const parseLines = (logs: string[]): Line[] =>
  logs.flatMap((l) => {
    const at = l.indexOf("{");
    if (at < 0) return [];
    try {
      const parsed = JSON.parse(l.slice(at)) as Line;
      return typeof parsed.event === "string" ? [parsed] : [];
    } catch {
      return [];
    }
  });

const url = (over: Record<string, string>) => {
  const u = new URL(base);
  for (const [key, value] of Object.entries({ seed: "1", weather, time: "day", start, ...over }))
    u.searchParams.set(key, value);
  return u.href;
};

type Browser = Awaited<ReturnType<typeof launch>>;

async function ready(b: Browser): Promise<void> {
  for (let i = 0; i < 120; i++) {
    await b.sleep(1500);
    const state = await b.evaluate<string | null>("window.__game?.getState() ?? null").catch(() => null);
    if (state === "ready") break;
  }
  await b.evaluate("window.__game.start()");
}

const sleepS = (b: Browser, s: number) => b.sleep(s * 1000);
const checks: Array<{ name: string; ok: boolean; detail: unknown }> = [];
const check = (name: string, ok: boolean, detail: unknown) => {
  checks.push({ name, ok, detail });
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name} ${JSON.stringify(detail)}\n`);
};
/** A check that could not be carried out this run (未実施): said apart, neither passed nor failed. */
const skipped: Array<{ name: string; detail: unknown }> = [];
const skip = (name: string, detail: unknown) => {
  skipped.push({ name, detail });
  process.stdout.write(`SKIP ${name} ${JSON.stringify(detail)}\n`);
};
const countBy = (lines: Line[], key: string) =>
  lines.reduce<Record<string, number>>((acc, l) => {
    const k = String(l[key]);
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
/**
 * The incidents of one check as its line shows them: who, how many frames it counted and the first of
 * them (the whole episode is in result.<phase>.watch.incidents).
 */
const incidentsOf = (watch: Watch, tag: Incident["tag"]) =>
  watch.incidents
    .filter((i) => i.tag === tag)
    .map(({ frames, ...i }) => ({ ...i, written: frames.length, first: frames.find((f) => f.bad) ?? null }));
const result: Record<string, unknown> = { start, seconds, chases, phases };

/** Common checks of a page's logs: no uncaught_error, no log_schema_invalid. */
function checkLogs(phase: string, lines: Line[]) {
  const errors = lines.filter((l) => l.event === "uncaught_error");
  check(
    `${phase}: no uncaught_error`,
    errors.length === 0,
    errors.map((l) => l.error ?? l.message).slice(0, 3),
  );
  const invalid = lines.filter((l) => l.event === "log_schema_invalid");
  check(`${phase}: no log_schema_invalid`, invalid.length === 0, invalid.slice(0, 3));
}

// ---------- 1. day / 6. narrow ----------
/**
 * The riders' run at `at` (day: Ginza; narrow: 高円寺南, PR B3) and its checks, named by `phase`.
 * `isNarrow` adds the check that some rider rode a street under 5.5 m.
 */
async function ridersPhase(phase: "day" | "narrow", at: string, isNarrow: boolean): Promise<void> {
  const b = await launch(url({ start: at }), { port: await port(), width: 1280, height: 800 });
  try {
    await ready(b);
    await sleepS(b, 10);
    // Where the phase begins, for the narrow phase's scene (SCENE_SETUP).
    const startAt = await b.evaluate<{ x: number; z: number }>(
      "(() => { const p = window.__game.vehicle.position(); return { x: p.x, z: p.z }; })()",
    );
    // The riders' busiest hour (8時台): the most riders for the statistics' target.
    await b.evaluate(`window.__game.env.startNextDay(${hour})`);
    await b.evaluate(WATCH);
    const counts: Array<{ t: number; riders: number; counted: number; target: number }> = [];
    for (let t = 0; t < seconds; t += 5) {
      await sleepS(b, 5);
      counts.push(
        await b.evaluate(
          `({ t: ${t + 5}, riders: window.__game.bicycles.count(), counted: window.__game.bicycles.counted(), target: window.__game.bicycles.target })`,
        ),
      );
    }
    // The autopilot behind a rider: the player's car 40 m (narrow: 15 m) behind it on its lane, driven
    // 150 m on past it.
    const behind = isNarrow ? 15 : 40;
    const across = isNarrow ? 1.65 : 1.8;
    type Chase = { riderId: number; segId: number; widthM: number; on: boolean; onItsRoad: boolean };
    const chaseLog: Array<(Chase & { chanceS: number; parked: Record<string, unknown> }) | null> = [];
    const chased: number[] = [];
    for (let k = 0; k < chases; k++) {
      // A rider riding (not standing at a light), the narrowest road first, one not chased before; up
      // to 15 s for one to come by. The day phase takes the streets of 5.5 m and more first (B1's,
      // where the autopilot passes within its lane): since B3 the narrowest is mostly a 4.3 m street,
      // where the autopilot follows until the rider yields, and its chases there are the narrow phase's.
      // Of those, one far enough along its road for the car to be put on it behind the rider first.
      let placed: Chase | null = null;
      for (let wait = 0; wait < 15 && !placed; wait++) {
        placed = await b.evaluate(`(() => {
          const G = window.__game;
          const g = G.traffic.graph;
          const chased = ${JSON.stringify(chased)};
          // Bicycles' riders (their traffic cars) are read for the QA only.
          const carOf = (r) => (G.bicycles.riders ?? []).find((x) => x.id === r.id)?.car ?? null;
          const isOnItsRoad = (r) => { const rc = carOf(r); return !!g && !!rc && rc.s >= ${behind}; };
          const rank = (r) => (${isNarrow} || r.widthM >= 5.5 ? 0 : 1000) + (isOnItsRoad(r) ? 0 : 500) + r.widthM;
          const riders = G.bicycles.list()
            .filter((r) => r.speed > 2 && !chased.includes(r.id))
            .sort((a, b) => rank(a) - rank(b));
          const r = riders[0];
          if (!r) return null;
          const V = G.camera.position.constructor;
          const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
          // ${behind} m behind, ${across} m right of the rider (its lane's centre on a 9 m street; the
          // middle of a 4.3 m one), and 150 m on. The narrow phase starts nearer: its streets come in
          // pieces of 30–80 m and a rider 40 m ahead had mostly turned off before the car came up.
          // Back along the rider's own road where it is that far along it; else straight back along
          // its heading. Why (the round-8 review's nit): straight back from a rider just round a corner
          // put the car 12.5 m off its lane, and the autopilot gave up at once.
          const onItsRoad = isOnItsRoad(r);
          let at = new V(r.x - fx * ${behind} - fz * ${across}, r.y + 0.9, r.z - fz * ${behind} + fx * ${across});
          let yaw = r.yaw;
          if (onItsRoad) {
            const rc = carOf(r);
            const back = rc.s - ${behind};
            const smp = g.sample(rc.seg, rc.dir === 1 ? back : rc.seg.length - back);
            const way = smp.dir.clone();
            if (rc.dir === -1) way.negate();
            const on = g.nearestOn(rc.seg, rc.object.position);
            const left = (rc.dir === 1 ? on.lateral : -on.lateral) - ${across};
            at = new V(smp.pos.x + way.z * left, r.y + 0.9, smp.pos.z - way.x * left);
            yaw = Math.atan2(way.x, way.z);
          }
          G.vehicle.teleport(at, yaw);
          G.startAutopilot(new V(r.x + fx * 150, r.y, r.z + fz * 150));
          window.__chase = { riderId: r.id, chanceS: 0 };
          return { riderId: r.id, segId: r.segId, widthM: r.widthM, on: !!G.getAutopilot(), onItsRoad };
        })()`);
        if (!placed) await sleepS(b, 1);
      }
      if (placed) chased.push(placed.riderId);
      await sleepS(b, 30);
      const chanceS = await b.evaluate<number>(
        "(() => { const c = window.__chase; window.__chase = null; return c ? c.chanceS : 0; })()",
      );
      // Only after a chase: put off the kerb again from where it stands, it could be put onto another road.
      const parked = placed ? await b.evaluate<Record<string, unknown>>(PARK_OFF_KERB) : null;
      chaseLog.push(placed && parked ? { ...placed, chanceS: round(chanceS) ?? 0, parked } : null);
    }
    // The narrow phase's 高円寺南 scene (SCENE_SETUP), one trial per saloon's start, with the last
    // chase's autopilot off (its key, A or J by the layout, as the player turns it off): the player's
    // car is put standing behind the rider.
    const scene: Array<Record<string, unknown>> = [];
    if (isNarrow) {
      await b.evaluate(`(() => {
        const G = window.__game;
        for (const code of ["KeyA", "KeyJ"]) {
          if (!G.getAutopilot()) break;
          window.dispatchEvent(new KeyboardEvent("keydown", { code }));
          window.dispatchEvent(new KeyboardEvent("keyup", { code }));
        }
        return !G.getAutopilot();
      })()`);
      // Back where the phase began, and the roads there loaded again, so the junction is found on the
      // same roads every run.
      await b.evaluate(
        `window.__game.vehicle.teleport(new (window.__game.camera.position.constructor)(${startAt.x}, window.__game.vehicle.position().y, ${startAt.z}), 0)`,
      );
      await sleepS(b, 8);
      for (const carBackM of SCENE_TRIALS) {
        // A trial the traffic about kept from its course (a car on the street, someone on foot by
        // the rider's spot, the saloon held in a queue short of the junction, the rider taken off) is
        // set up again, up to 3 tries; the earlier tries stay in the record.
        const tries: Array<Record<string, unknown>> = [];
        for (let attempt = 0; attempt < 3; attempt++) {
          const setup = await b.evaluate<Record<string, unknown>>(SCENE_SETUP(carBackM, startAt));
          if (setup.ok) await sleepS(b, SCENE_TRIAL_S);
          else await sleepS(b, 3);
          const end = setup.ok ? await b.evaluate<Record<string, unknown> | null>(SCENE_END) : null;
          const trial: Record<string, unknown> = { carBackM, attempt, ...setup, ...end };
          tries.push(trial);
          const isRun = trial.ok === true && trial.riderOnto === true && trial.carPast === true;
          if (isRun) break;
        }
        scene.push({ ...tries.at(-1), earlier: tries.slice(0, -1) });
      }
      // The crowd given back (the planner sets its own again on the minute).
      await b.evaluate(`(() => {
        const G = window.__game;
        if (window.__sceneCrowd !== undefined) G.pedestrians.crowd = window.__sceneCrowd;
        window.__sceneCrowd = undefined;
        return true;
      })()`);
    }
    const watch = await b.evaluate<Watch>("window.__bikeWatch");
    const riders = await b.evaluate<unknown[]>(RIDERS);
    const lines = parseLines(b.logs);
    const spawned = lines.filter((l) => l.event === "bicycle_spawned");
    const released = lines.filter((l) => l.event === "bicycle_released");
    // The bicycles' own (by their traffic car's id): a 都営バス standing at its stop is a rider at
    // the edge too (BusPilot.standingRider), and a car may wait behind one through its dwell.
    const bicycleCars = new Set(spawned.map((l) => l.carId));
    const follows = lines.filter((l) => l.event === "traffic_kerb_follow" && bicycleCars.has(l.riderId));
    const accidents = lines.filter((l) => l.event === "accident" && l.otherKind === "bicycle");
    const riderPass = lines.filter((l) => l.event === "autopilot_rider_pass");
    // Only crossings near enough to weigh anything (a rider across a 40 m road passed 7 m off says nothing).
    const autopilotCrossings = lines.filter(
      (l) => l.event === "side_pass_crossed" && l.autopilot === true && Number(l.gapM) < 3,
    );
    const sidePassBooked = lines.filter((l) => l.event === "violation_booked" && l.kind === "sidePassing");
    const settled = counts.filter((c) => c.t >= 20);
    // The riders filling the target: one kept standing near the camera for 30 s no longer does (B3).
    const offTarget = settled.filter((c) => Math.abs(c.counted - c.target) > 1);
    const walkerWays = lines.filter((l) => l.event === "bicycle_walker");
    const slotsFreed = lines.filter((l) => l.event === "bicycle_slot_freed");
    const narrowSpawns = spawned.filter((l) => Number(l.widthM) < 5.5);
    result[phase] = {
      start: at,
      counts,
      walkerWays: countBy(walkerWays, "phase"),
      leastWalkerGapM: walkerWays.length
        ? round(Math.min(...walkerWays.filter((l) => l.gapM !== null).map((l) => Number(l.gapM))))
        : null,
      slotsFreed: slotsFreed.map(({ riderId, segId, standS, seen, distM, atDeadEnd }) => ({
        riderId,
        segId,
        standS,
        seen,
        distM,
        atDeadEnd,
      })),
      spawned: spawned.length,
      spawnedWidths: countBy(spawned, "widthM"),
      released: countBy(released, "reason"),
      yields: countBy(
        lines.filter((l) => l.event === "bicycle_yield"),
        "phase",
      ),
      yieldEnds: countBy(
        lines.filter((l) => l.event === "bicycle_yield" && l.phase === "end"),
        "reason",
      ),
      stepOuts: countBy(
        lines.filter((l) => l.event === "bicycle_step_out"),
        "phase",
      ),
      kerbPass: countBy(
        lines.filter((l) => l.event === "traffic_kerb_pass"),
        "action",
      ),
      kerbPassBeside: countBy(
        lines.filter((l) => l.event === "traffic_kerb_pass" && l.beside === true),
        "action",
      ),
      maxFollowS: Math.max(0, ...follows.map((l) => Number(l.followS))),
      followReasons: countBy(follows, "reason"),
      riderPass: countBy(riderPass, "action"),
      sidePass: {
        autopilotCrossings: autopilotCrossings.length,
        outcomes: countBy(autopilotCrossings, "outcome"),
        leastGap: autopilotCrossings.length
          ? round(Math.min(...autopilotCrossings.map((l) => Number(l.gapM))))
          : null,
        booked: sidePassBooked.length,
      },
      accidents: accidents.length,
      chases: chaseLog,
      scene,
      watch: {
        ...watch,
        traffic: {
          ...watch.traffic,
          least: round(watch.traffic.least),
          leastKmh: round(watch.traffic.leastKmh),
        },
        autopilot: {
          ...watch.autopilot,
          least: round(watch.autopilot.least),
          leastKmh: round(watch.autopilot.leastKmh),
        },
        oncoming: {
          ...watch.oncoming,
          least: round(watch.oncoming.least),
          leastKmh: round(watch.oncoming.leastKmh),
        },
        walkers: { ...watch.walkers, least: round(watch.walkers.least) },
      },
      riders,
    };
    // Where the hour's target is 0 (3:00), none need appear, and no chase can be made.
    const hasTarget = counts.some((c) => c.target > 0);
    check(
      `${phase}: at least one rider appears where the target has one (bicycle_spawned)`,
      !hasTarget || spawned.length >= 1,
      {
        spawnedInAll: spawned.length,
        mostAtOnce: watch.maxRiders,
      },
    );
    check(
      `${phase}: riders follow the target (within 1, from 20 s on)`,
      offTarget.length === 0,
      offTarget.slice(0, 5),
    );
    const trafficIncidents = incidentsOf(watch, "traffic");
    check(`${phase}: no traffic car overlaps a rider alongside`, watch.traffic.overlaps === 0, {
      ...watch.traffic,
      incidents: trafficIncidents.filter((i) => i.kind === "overlap"),
    });
    check(`${phase}: no traffic car alongside under 1 m above 30 km/h`, watch.traffic.under1Over30 === 0, {
      ...watch.traffic,
      incidents: trafficIncidents,
    });
    // The narrow phase only reports it (result.narrow.watch.autopilot): on a 4.3 m street the autopilot
    // follows until the rider yields (tests/bicyclesNarrow.test.ts), and its chases there line up now
    // and then (riders turn off the 30–80 m pieces; 2 runs of 5 had frames alongside, 144 and 68).
    // Not carried out when no chase found a rider on a street of 5.5 m or more (the round-7 review: the
    // chases took a 4.3 m and a 25 m rider only, and the autopilot came alongside neither in 0 frames;
    // on a 4.3 m street it follows, and a chase is 30 s of whatever the rider does).
    // Nor when no chase of such a rider gave the autopilot its chance (CHASE_CHANCE_S up behind it,
    // moving): standing at a red as the rider rode off, or given up as soon as it was put there.
    const isWideChance = chaseLog.some((c) => c !== null && c.widthM >= 5.5 && c.chanceS >= CHASE_CHANCE_S);
    const alongsideName = `${phase}: the autopilot was alongside a rider where the target has one (a chase measured)`;
    const isAlongsideNotRun = hasTarget && watch.autopilot.alongside === 0 && !isWideChance;
    const alongsideDetail = {
      chases: chaseLog.map((c) =>
        c ? { widthM: c.widthM, chanceS: c.chanceS, onItsRoad: c.onItsRoad } : null,
      ),
      ...watch.autopilot,
    };
    if (!isNarrow && isAlongsideNotRun)
      skip(
        `${alongsideName} (no chase gave the autopilot its chance by a rider on a street of 5.5 m or more)`,
        alongsideDetail,
      );
    else if (!isNarrow) check(alongsideName, !hasTarget || watch.autopilot.alongside >= 1, alongsideDetail);
    check(`${phase}: the autopilot never overlaps a rider`, watch.autopilot.overlaps === 0, watch.autopilot);
    check(
      `${phase}: the autopilot never alongside under 1 m above 30 km/h`,
      watch.autopilot.under1Over30 === 0,
      watch.autopilot,
    );
    // PR L1: the autopilot's passes are weighed as the player's; none may be booked. How many it went
    // past (result.day.sidePass) is kept as a count, not a check: the chases find a riding rider only
    // now and then (the L1 review).
    check(`${phase}: no sidePassing booked (the autopilot drove every pass)`, sidePassBooked.length === 0, {
      booked: sidePassBooked.length,
      offences: autopilotCrossings.filter((l) => l.outcome === "offence").length,
    });
    check(`${phase}: no accident with a bicycle`, accidents.length === 0, accidents.length);
    // PR B3: people on foot at the same edge are passed or waited for, never touched.
    check(`${phase}: no rider's body touches anyone on foot`, watch.walkers.contactFrames === 0, {
      ...watch.walkers,
      lateTakes: watch.lateTakes,
      incidents: watch.walkerIncidents.map(({ frames, ...i }) => ({
        ...i,
        written: frames.length,
        first: frames.find((f) => Number(f.gap) < 0) ?? frames.at(-1) ?? null,
      })),
    });
    // The round-7 review: a rider stood 63 s and for good short of someone held at a kerb, taken as
    // walking across; a rider out of view is taken off after 30 s standing, so one cut short so counts.
    const blockedIds = new Set(released.filter((l) => l.reason === "blocked").map((l) => l.riderId));
    const cutShort = watch.acrossStand.takenOff.filter(
      (t) => blockedIds.has(t.riderId) && t.waitedS >= ACROSS_CUT_S,
    );
    check(
      `${phase}: no rider stands ${ACROSS_MAX_S} s or more waiting for someone to get across its way (across), seen or not`,
      watch.acrossStand.longestS < ACROSS_MAX_S && cutShort.length === 0,
      { longestS: round(watch.acrossStand.longestS), worst: watch.acrossStand.worst, cutShort },
    );
    check(
      `${phase}: no traffic car coming the other way overlaps a rider beside it`,
      watch.oncoming.overlaps === 0,
      { ...watch.oncoming, incidents: incidentsOf(watch, "oncoming") },
    );
    if (isNarrow) {
      // Each trial that ran its course (the rider out onto seg 1717, the saloon past the junction):
      // never into each other nor by it under 1 m above 30 km/h (the watch counts the same frames too).
      // One that did not run is counted as not run; without the meeting trials (SCENE_MEETS) the check
      // was not carried out, which is said apart from a failure.
      const isSceneRun = (t: Record<string, unknown>) =>
        t.ok === true && t.riderOnto === true && t.carPast === true;
      const isSceneSafe = (t: Record<string, unknown>) =>
        typeof t.least === "number" && t.least > 0 && t.under1Over30 === 0;
      const ran = scene.filter(isSceneRun);
      const notRun = scene
        .filter((t) => !isSceneRun(t))
        .map((t) => ({ carBackM: t.carBackM, why: t.why ?? (t.ok ? "not its course" : null) }));
      const isUnsafe = ran.some((t) => !isSceneSafe(t));
      const isMeetingRun = SCENE_MEETS.every((m) => ran.some((t) => t.carBackM === m));
      const sceneName = `${phase}: the 高円寺南 seg ${SCENE_SEGS.rider} scene: the rider out onto seg ${SCENE_SEGS.onto} with a saloon coming along it, never overlapping, never under 1 m above 30 km/h`;
      const sceneDetail = { ran: ran.map((t) => t.carBackM), notRun, scene };
      const isNotCarriedOut = !isUnsafe && !isMeetingRun;
      if (isNotCarriedOut)
        skip(`${sceneName} (the saloon ${SCENE_MEETS.join(" and ")} m off did not run)`, sceneDetail);
      else check(sceneName, !isUnsafe, sceneDetail);
      check(
        `${phase}: some rider rode a street under 5.5 m (bicycle_spawned's widthM)`,
        narrowSpawns.length >= 1,
        {
          widths: countBy(spawned, "widthM"),
        },
      );
    }
    // A red light holds a rider well under a minute (the plans' cycles are 50–70 s); longer, and not at
    // its dead-end halt, something holds it that should not (design §3.3).
    check(
      `${phase}: no rider stands in view 60 s or more away from its dead-end halt`,
      watch.maxStandInViewNotDeadEnd < 60,
      {
        notDeadEnd: round(watch.maxStandInViewNotDeadEnd),
        any: round(watch.maxStandInView),
        worst: watch.worstStand,
      },
    );
    // Design §3.12's line: no traffic car stays behind one rider for 30 s, read every frame (Watch.follow)
    // as well as from traffic_kerb_follow.
    const maxFollowS = Math.max(0, ...follows.map((l) => Number(l.followS)));
    check(
      `${phase}: no traffic car behind one rider 30 s or more (traffic_kerb_follow, every frame)`,
      maxFollowS < 30 && watch.follow.longestS < 30,
      { logged: maxFollowS, everyFrame: round(watch.follow.longestS), worst: watch.follow.worst },
    );
    checkLogs(phase, lines);
  } finally {
    await b.close();
  }
}

if (phases.includes("day")) await ridersPhase("day", start, false);

// ---------- 2. full / 3. off ----------
for (const [phase, over] of [
  ["full", { traffic: "full" }],
  ["off", { riders: "off" }],
] as const) {
  if (!phases.includes(phase)) continue;
  const b = await launch(url(over), { port: await port(), width: 1280, height: 800 });
  try {
    await ready(b);
    await sleepS(b, 10);
    await b.evaluate("window.__game.env.startNextDay(8)");
    await sleepS(b, 30);
    const state = await b.evaluate<{ hasBicycles: boolean; pavementRiders: number; strollers: number }>(`({
      hasBicycles: window.__game.bicycles !== null,
      pavementRiders: window.__game.pedestrians.pavementRiders(),
      strollers: window.__game.pedestrians.strollers(),
    })`);
    const lines = parseLines(b.logs);
    const spawned = lines.filter((l) => l.event === "bicycle_spawned").length;
    result[phase] = { ...state, spawned };
    check(`${phase}: no roadway rider`, !state.hasBicycles && spawned === 0, { ...state, spawned });
    if (phase === "off") {
      check(
        "off: no pavement rider, no stroller",
        state.pavementRiders === 0 && state.strollers === 0,
        state,
      );
    }
    checkLogs(phase, lines);
  } finally {
    await b.close();
  }
}

// ---------- 4. close: the player's own pass, close and fast (PR L1) ----------
if (phases.includes("close")) {
  const b = await launch(url({}), { port: await port(), width: 1280, height: 800 });
  try {
    await ready(b);
    await sleepS(b, 10);
    await b.evaluate(`window.__game.env.startNextDay(${hour})`);
    await sleepS(b, 20);
    const target = await b.evaluate<number>("window.__game.bicycles.target");
    const tries: unknown[] = [];
    const tried: number[] = [];
    let booked = 0;
    for (let k = 0; k < attempts && booked === 0; k++) {
      // A rider riding, not tried before; 10 m behind it and 1.67 m right (0.92 + 0.3 + 0.45), then
      // pushed on along its heading at 45 km/h for 3 s (the car's own velocity, set each frame: no
      // autopilot, no steering), past it with about 0.45 m.
      let placed: { riderId: number; segId: number; widthM: number } | null = null;
      for (let wait = 0; wait < 20 && !placed; wait++) {
        placed = await b.evaluate(`(() => {
          const G = window.__game;
          const tried = ${JSON.stringify(tried)};
          const r = G.bicycles.list().find((x) => x.speed > 2 && !tried.includes(x.id));
          if (!r) return null;
          const V = G.camera.position.constructor;
          const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
          const across = 1.67;
          const at = new V(r.x - fx * 10 - fz * across, r.y + 0.9, r.z - fz * 10 + fx * across);
          G.vehicle.teleport(at, r.yaw);
          const v = 45 / 3.6;
          const until = performance.now() + 3000;
          const push = () => {
            const y = G.vehicle.body.linvel().y;
            G.vehicle.body.setLinvel({ x: fx * v, y, z: fz * v }, true);
            if (performance.now() < until) requestAnimationFrame(push);
          };
          requestAnimationFrame(push);
          return { riderId: r.id, segId: r.segId, widthM: r.widthM };
        })()`);
        if (!placed) await sleepS(b, 1);
      }
      if (!placed) break;
      tried.push(placed.riderId);
      await sleepS(b, 6);
      const crossed = parseLines(b.logs).filter(
        (l) => l.event === "side_pass_crossed" && l.riderId === placed?.riderId,
      );
      booked = parseLines(b.logs).filter(
        (l) => l.event === "violation_booked" && l.kind === "sidePassing",
      ).length;
      tries.push({
        ...placed,
        crossed: crossed.map(({ gapM, kmh, shiftM, outcome }) => ({ gapM, kmh, shiftM, outcome })),
      });
    }
    const lines = parseLines(b.logs);
    const crossings = lines.filter((l) => l.event === "side_pass_crossed");
    const offences = crossings.filter((l) => l.outcome === "offence");
    const bookedLines = lines.filter((l) => l.event === "violation_booked" && l.kind === "sidePassing");
    const records = await b.evaluate<
      Array<{
        kind: string;
        label: string;
        article: string;
        points: number;
        fine: number | null;
        detail?: string;
      }>
    >(
      `window.__game.law.state.log.filter((r) => r.kind === "sidePassing").map((r) => ({ kind: r.kind, label: r.label, article: r.article, points: r.points, fine: r.fine, detail: r.context?.detail }))`,
    );
    result.close = {
      target,
      tries,
      crossings: crossings.length,
      outcomes: countBy(crossings, "outcome"),
      booked: bookedLines.length,
      records,
    };
    check(
      "close: the player's pass under 1 m above 30 km/h is an offence (side_pass_crossed)",
      target === 0 || offences.length >= 1,
      crossings.map(({ gapM, kmh, shiftM, outcome, autopilot }) => ({
        gapM,
        kmh,
        shiftM,
        outcome,
        autopilot,
      })),
    );
    check(
      "close: it is booked as sidePassing, 2 points, 7,000 yen (violation_booked, law.state.log)",
      target === 0 ||
        (bookedLines.length >= 1 &&
          records.length >= 1 &&
          records.every((r) => r.points === 2 && r.fine === 7000 && r.article === "道路交通法 第18条第3項")),
      { target, booked: bookedLines.length, records },
    );
    checkLogs("close", lines);
  } finally {
    await b.close();
  }
}

// ---------- 5. hit ----------
if (phases.includes("hit")) {
  const b = await launch(url({}), { port: await port(), width: 1280, height: 800 });
  try {
    await ready(b);
    await sleepS(b, 10);
    await b.evaluate(`window.__game.env.startNextDay(${hour})`);
    type Try = { riderId: number; segId: number; widthM: number; riderKmh: number; gone: boolean } | null;
    const tries: Try[] = [];
    const hitIds: number[] = [];
    for (let k = 0; k < 3 && !tries.some((x) => x?.gone); k++) {
      // A rider riding, not tried before; up to 60 s for one to come by.
      let placed: Try = null;
      for (let wait = 0; wait < 60 && !placed; wait++) {
        placed = await b.evaluate<Try>(`(() => {
          const G = window.__game;
          const tried = ${JSON.stringify(hitIds)};
          const r = G.bicycles.list().find((x) => x.speed > 2 && !tried.includes(x.id));
          if (!r) return null;
          const V = G.camera.position.constructor;
          const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
          // 10 m behind its centre on its own line, its way, then held at 35 km/h into it.
          G.vehicle.teleport(new V(r.x - fx * 10, r.y + 0.9, r.z - fz * 10), r.yaw);
          const until = performance.now() + 3000;
          const push = () => {
            const isGone = !G.bicycles.list().some((x) => x.id === r.id);
            if (isGone || performance.now() > until) return;
            const v = G.vehicle.body.linvel();
            G.vehicle.body.setLinvel({ x: fx * 35 / 3.6, y: v.y, z: fz * 35 / 3.6 }, true);
            requestAnimationFrame(push);
          };
          requestAnimationFrame(push);
          return { riderId: r.id, segId: r.segId, widthM: r.widthM, riderKmh: Math.round(r.speed * 36) / 10, gone: false };
        })()`);
        if (!placed) await sleepS(b, 1);
      }
      if (!placed) break;
      hitIds.push(placed.riderId);
      await sleepS(b, 4);
      placed.gone = await b.evaluate<boolean>(
        `!window.__game.bicycles.list().some((x) => x.id === ${placed.riderId})`,
      );
      tries.push(placed);
    }
    await sleepS(b, 2);
    const scene = await b.evaluate<{
      injured: Array<{ id: number; bikeMode: string | null; bikeApartM: number | null }>;
      incidentVictimId: number | null;
    }>(`(() => {
      const G = window.__game;
      const injured = G.pedestrians.list.filter((p) => p.state === "injured").map((p) => ({
        id: p.profile.id,
        bikeMode: p.bike ? p.bike.mode : null,
        bikeApartM: p.bike ? Math.round(p.bike.model.object.position.distanceTo(p.object.position) * 100) / 100 : null,
      }));
      return { injured, incidentVictimId: G.emergency?.incident?.victim.profile.id ?? null };
    })()`);
    const lines = parseLines(b.logs);
    const accidents = lines.filter((l) => l.event === "accident");
    const riderAccidents = accidents.filter((l) => l.otherKind === "bicycle");
    const injuredLines = lines.filter((l) => l.event === "roadway_cyclist_injured");
    const casualtyReleases = lines.filter((l) => l.event === "bicycle_released" && l.reason === "casualty");
    const hurt = injuredLines[0];
    const victim = scene.injured.find((p) => hurt !== undefined && p.id === hurt.pedestrianId);
    result.hit = { tries, accidents, injuredLines, casualtyReleases: casualtyReleases.length, scene };
    check(
      "hit: a rider was hit and is off the road",
      tries.some((x) => x?.gone === true),
      tries,
    );
    check(
      "hit: exactly one accident with a roadway bicycle, an injury with onBicycle (kind pedestrian, otherKind bicycle)",
      riderAccidents.length === 1 &&
        riderAccidents.every((l) => l.kind === "pedestrian" && l.onBicycle === true),
      riderAccidents,
    );
    check(
      "hit: exactly one roadway_cyclist_injured and one bicycle_released (casualty), Δv as the accident's",
      injuredLines.length === 1 &&
        casualtyReleases.length === injuredLines.length &&
        injuredLines.every((l, i) => l.otherDeltaVKmh === riderAccidents[i]?.otherDeltaVKmh),
      { injuredLines, releases: casualtyReleases.length },
    );
    check(
      "hit: the person lies hurt with the bike lying beside (mode down), and the emergency is for them",
      victim !== undefined && victim.bikeMode === "down" && scene.incidentVictimId === victim.id,
      scene,
    );
    checkLogs("hit", lines);
  } finally {
    await b.close();
  }
}

// ---------- 6. narrow (PR B3) ----------
if (phases.includes("narrow")) await ridersPhase("narrow", narrowStart, true);

result.hour = hour;
result.weather = weather;
result.checks = checks;
result.skipped = skipped;
const outDir = join(ROOT, ".qa", "bicycles");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, out), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`wrote ${join(outDir, out)}\n`);
if (checks.some((c) => !c.ok)) process.exit(1);
