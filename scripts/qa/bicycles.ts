// The roadway riders, headless (PR B1, design .qa/realism-design/bicycles-strollers.md §3.12,
// knowledge/bicycles-and-strollers.md「車道の自転車（B1）」). Opens the game at Ginza 4-chome and checks:
//
// 1. day (?time=day, then the clock moved to 8:00 of the next day, the riders' busiest hour): over
//    --seconds at least one rider appears (bicycle_spawned; the result also has the most on the road at
//    once, watch.maxRiders) and the riders on the road follow the target; no rider stands in view 60 s
//    or more away from its dead-end halt; every frame, each traffic car alongside a rider going its way is measured body to body
//    (the least gap and the speed then, frames under 1 m above 30 km/h, overlaps); then --chases
//    times the player's car is put 40 m behind a rider on its lane and the autopilot driven 250 m on
//    past it, measured the same way (and autopilot_rider_pass; at least one frame alongside, or the
//    chases measured nothing and the check fails). No accident with a bicycle, no
//    overlap, no uncaught_error, no log_schema_invalid. The cars that stayed behind one rider
//    (traffic_kerb_follow), the yields, the step-outs and why riders left are reported.
//    The autopilot's passes (side_pass_crossed with autopilot: true, PR L1) book no sidePassing; how
//    many it went past centre past centre under 3 m off is reported (result.day.sidePass), not checked.
// 2. full (?traffic=full): no rider (window.__game.bicycles is null, no bicycle_spawned).
// 3. off (?riders=off): no roadway rider, no pavement rider, no stroller.
// 4. close (PR L1, 第18条第3項): the player's car, not the autopilot, put 10 m behind a riding rider
//    and 1.67 m right of it (centres; a 0.45 m gap) and pushed straight on at 45 km/h past it, up to
//    --attempts riders: a crossing under 1 m above 30 km/h (side_pass_crossed offence) is booked as
//    sidePassing (violation_booked, law.state.log); waived where the hour's target is 0. No
//    uncaught_error, no log_schema_invalid.
// 5. hit (PR B2, design §3.5; on a page of its own, as the day phase books no bicycle accident): at
//    8:00, the player's car put 10 m behind a riding rider on its line and held at 35 km/h into it
//    for up to 3 s (up to 3 riders until one is hit). Checks: exactly one `accident` line with a
//    bicycle, kind pedestrian, otherKind bicycle and onBicycle (a second one would be the blow booked
//    twice); exactly one roadway_cyclist_injured and bicycle_released (casualty); the rider is off
//    the road; a hurt person lies with the bike lying beside (mode down); the emergency has an
//    incident for them; no uncaught_error, no log_schema_invalid.
//
// Run: pnpm exec tsx scripts/qa/bicycles.ts [--phases day,full,off,close,hit] [--seconds 120] [--chases 6]
//        [--start 35.6717,139.7650] [--hour 8] [--weather clear|rain] [--out result.json]
//        [--base http://localhost:5173/tokyo-od-game/]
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
const phases = (flag("phases") ?? "day,full,off,close,hit").split(",");
/** Riders the close phase tries the player's own pass on (it stops at the first booked). */
const attempts = Number(flag("attempts") ?? 5);
const seconds = Number(flag("seconds") ?? 120);
const chases = Number(flag("chases") ?? 6);
const start = flag("start") ?? "35.6717,139.7650";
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
type Watch = {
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
};

/**
 * Page-side: every frame, each traffic car (TrafficAI.cars, read for the QA only) and the player's car
 * under the autopilot alongside a rider going its way: the gap between the bodies across (the car's
 * model width, 0.92 m for a low car; the rider's 0.3 m) and its speed.
 */
const WATCH = `(() => {
  const G = window.__game;
  const pass = () => ({ alongside: 0, least: null, leastKmh: null, under1Over30: 0, overlaps: 0 });
  const st = { frames: 0, riderFrames: 0, maxRiders: 0, traffic: pass(), autopilot: pass(),
    maxStandInView: 0, maxStandInViewNotDeadEnd: 0, worstStand: null, yieldingFrames: 0, steppedOutFrames: 0, nearFrames: 0 };
  const note = (acc, gap, kmh) => {
    acc.alongside++;
    if (acc.least === null || gap < acc.least) { acc.least = gap; acc.leastKmh = kmh; }
    if (gap < 1 - 1e-9 && kmh > 30 + 1e-6) acc.under1Over30++;
    if (gap < 0) acc.overlaps++;
  };
  const V = G.camera.position.constructor;
  const RIDER_HALF = 0.925;
  const measure = (acc, r, x, y, z, yaw, half, halfWidth, kmh) => {
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    if (Math.sin(yaw) * fx + Math.cos(yaw) * fz < 0.5 || Math.abs(y - r.y) > 3) return;
    const dx = x - r.x, dz = z - r.z;
    const ahead = dx * fx + dz * fz;
    const across = Math.abs(dx * fz - dz * fx);
    if (Math.abs(ahead) >= half + RIDER_HALF || across > 6) return;
    note(acc, across - halfWidth - 0.3, kmh);
  };
  const tick = () => {
    st.frames++;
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
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__bikeWatch = st;
  return true;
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
const countBy = (lines: Line[], key: string) =>
  lines.reduce<Record<string, number>>((acc, l) => {
    const k = String(l[key]);
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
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

// ---------- 1. day ----------
if (phases.includes("day")) {
  const b = await launch(url({}), { port: await freePort(), width: 1280, height: 800 });
  try {
    await ready(b);
    await sleepS(b, 10);
    // The riders' busiest hour (8時台): the most riders for the statistics' target.
    await b.evaluate(`window.__game.env.startNextDay(${hour})`);
    await b.evaluate(WATCH);
    const counts: Array<{ t: number; riders: number; target: number }> = [];
    for (let t = 0; t < seconds; t += 5) {
      await sleepS(b, 5);
      counts.push(
        await b.evaluate(
          `({ t: ${t + 5}, riders: window.__game.bicycles.count(), target: window.__game.bicycles.target })`,
        ),
      );
    }
    // The autopilot behind a rider: the player's car 40 m behind it on its lane, driven 250 m past it.
    const chaseLog: unknown[] = [];
    const chased: number[] = [];
    for (let k = 0; k < chases; k++) {
      // A rider riding (not standing at a light), the narrowest road first, one not chased before; up
      // to 15 s for one to come by.
      let placed: { riderId: number; segId: number; widthM: number; on: boolean } | null = null;
      for (let wait = 0; wait < 15 && !placed; wait++) {
        placed = await b.evaluate(`(() => {
          const G = window.__game;
          const chased = ${JSON.stringify(chased)};
          const riders = G.bicycles.list()
            .filter((r) => r.speed > 2 && !chased.includes(r.id))
            .sort((a, b) => a.widthM - b.widthM);
          const r = riders[0];
          if (!r) return null;
          const V = G.camera.position.constructor;
          const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
          // 40 m behind, 1.8 m right of the rider (its lane's centre on a 9 m street), and 150 m on.
          const at = new V(r.x - fx * 40 - fz * 1.8, r.y + 0.9, r.z - fz * 40 + fx * 1.8);
          G.vehicle.teleport(at, r.yaw);
          G.startAutopilot(new V(r.x + fx * 150, r.y, r.z + fz * 150));
          return { riderId: r.id, segId: r.segId, widthM: r.widthM, on: !!G.getAutopilot() };
        })()`);
        if (!placed) await sleepS(b, 1);
      }
      chaseLog.push(placed);
      if (placed) chased.push(placed.riderId);
      await sleepS(b, 30);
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
    const offTarget = settled.filter((c) => Math.abs(c.riders - c.target) > 1);
    result.day = {
      counts,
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
      },
      riders,
    };
    // Where the hour's target is 0 (3:00), none need appear, and no chase can be made.
    const hasTarget = counts.some((c) => c.target > 0);
    check(
      "day: at least one rider appears where the target has one (bicycle_spawned)",
      !hasTarget || spawned.length >= 1,
      {
        spawnedInAll: spawned.length,
        mostAtOnce: watch.maxRiders,
      },
    );
    check(
      "day: riders follow the target (within 1, from 20 s on)",
      offTarget.length === 0,
      offTarget.slice(0, 5),
    );
    check("day: no traffic car overlaps a rider alongside", watch.traffic.overlaps === 0, watch.traffic);
    check(
      "day: no traffic car alongside under 1 m above 30 km/h",
      watch.traffic.under1Over30 === 0,
      watch.traffic,
    );
    check(
      "day: the autopilot was alongside a rider where the target has one (a chase measured)",
      !hasTarget || watch.autopilot.alongside >= 1,
      watch.autopilot,
    );
    check("day: the autopilot never overlaps a rider", watch.autopilot.overlaps === 0, watch.autopilot);
    check(
      "day: the autopilot never alongside under 1 m above 30 km/h",
      watch.autopilot.under1Over30 === 0,
      watch.autopilot,
    );
    // PR L1: the autopilot's passes are weighed as the player's; none may be booked. How many it went
    // past (result.day.sidePass) is kept as a count, not a check: the chases find a riding rider only
    // now and then (the L1 review).
    check("day: no sidePassing booked (the autopilot drove every pass)", sidePassBooked.length === 0, {
      booked: sidePassBooked.length,
      offences: autopilotCrossings.filter((l) => l.outcome === "offence").length,
    });
    check("day: no accident with a bicycle", accidents.length === 0, accidents.length);
    // A red light holds a rider well under a minute (the plans' cycles are 50–70 s); longer, and not at
    // its dead-end halt, something holds it that should not (design §3.3).
    check(
      "day: no rider stands in view 60 s or more away from its dead-end halt",
      watch.maxStandInViewNotDeadEnd < 60,
      {
        notDeadEnd: round(watch.maxStandInViewNotDeadEnd),
        any: round(watch.maxStandInView),
        worst: watch.worstStand,
      },
    );
    // Design §3.12's line: no traffic car stays behind one rider for 30 s.
    const maxFollowS = Math.max(0, ...follows.map((l) => Number(l.followS)));
    check(
      "day: no traffic car behind one rider 30 s or more (traffic_kerb_follow)",
      maxFollowS < 30,
      maxFollowS,
    );
    checkLogs("day", lines);
  } finally {
    await b.close();
  }
}

// ---------- 2. full / 3. off ----------
for (const [phase, over] of [
  ["full", { traffic: "full" }],
  ["off", { riders: "off" }],
] as const) {
  if (!phases.includes(phase)) continue;
  const b = await launch(url(over), { port: await freePort(), width: 1280, height: 800 });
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
  const b = await launch(url({}), { port: await freePort(), width: 1280, height: 800 });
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
  const b = await launch(url({}), { port: await freePort(), width: 1280, height: 800 });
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

result.hour = hour;
result.weather = weather;
result.checks = checks;
const outDir = join(ROOT, ".qa", "bicycles");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, out), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`wrote ${join(outDir, out)}\n`);
if (checks.some((c) => !c.ok)) process.exit(1);
