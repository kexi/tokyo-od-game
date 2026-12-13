import { Vector3 } from "../gpu";
import { ODPT } from "../config";
import { QUALITY } from "../device";
// As a namespace: `t` is a common local name here.
import * as i18n from "../i18n";
import { log, warn } from "../log";
import { haversineMeters } from "../geo/ellipsoid";
import type { LocalFrame } from "../geo/frame";
import { TOEI_BUS_DIR, ToeiBusMetaSchema, type ToeiBusNetwork, type ToeiBusTimetable } from "../transit/data";
import {
  busCap,
  evictFor,
  isBarred,
  leaveReason,
  reappearBar,
  shouldReplace,
  splitForReassign,
  SPAWN_MAX_M,
  SPAWN_MIN_M,
  type LeaveReason,
  type ReappearBar,
} from "../transit/fleet";
import {
  isSpawnable,
  TransitLedger,
  type LedgerEntry,
  type LedgerFrame,
  type ShownBus,
} from "../transit/ledger";
import { parseFeed, type LiveFeed } from "../transit/live";
import { BusBody } from "../transit/busBody";
import { isAheadOnLine, type YieldPlayer } from "../transit/busStop";
import { BusPilot, shareOf, type PilotRoute, type PilotWorld } from "../transit/pilot";
import {
  attach,
  chooseExit,
  lineAt,
  nearestOnLine,
  RouteMemo,
  routeLine,
  type Attachment,
  type RouteLine,
} from "../transit/routeMatch";
import { coverShape, routeCover, type CoverShape, type RouteCover } from "../transit/routeCover";
import { buildTripIndex, type TripIndex } from "../transit/tripIndex";
import type { RoadGraph, Segment } from "./roads";
import type { AdoptedCar, TrafficAI } from "./traffic-ai";

/** The ODPT feed is fetched every 30 s of the wall clock (its odpt:frequency), in リアル時刻 only. */
const POLL_MS = 30_000;
/** The ledger runs once a second of the wall clock (design §3.2). */
const TICK_MS = 1_000;
/** Candidates tried for a spawn in one tick (each may walk the route ahead). */
const SPAWN_TRIES = 3;
/**
 * A candidate that could not be placed (in view, too near, its route lost ahead) is not tried again
 * for this long (wall ms), so the nearest few that cannot be placed do not hide the rest.
 */
const SPAWN_RETRY_MS = 5_000;
/**
 * The route ahead walked before a bus is put on the road (m): a loss of the route within it (they
 * happen at fixed places, about every 2–4 km) would stand the bus at a dead end, maybe in view.
 */
const LOOK_AHEAD_M = 300;
/** Junctions walked at most for that look (a long bridge's roads count one each). */
const LOOK_AHEAD_STEPS = 24;
/** A turn sharper than 120° is no option at a junction (TrafficAI's hairpin rule). */
const HAIRPIN_DOT = -0.5;

/** What Transit needs from the game, given once the traffic exists (main.ts). */
export type TransitWiring = {
  traffic: TrafficAI;
  /** The game clock (epoch ms: Environment.nowMs()). */
  clock: () => number;
  isRealTime: () => boolean;
  graph: () => RoadGraph | null;
  isSeen: (p: Vector3) => boolean;
};

/** A 都営バス on the road: TrafficAI's car under its pilot, and the trip it follows. */
type ShownBusState = {
  busId: string;
  /** The ledger entry it follows (a trip_id, or "bus:<id>" for a live bus joined by its pattern). */
  entryId: string | null;
  /** The entry it followed when it appeared (for the logs). */
  tripId: string;
  pattern: number;
  pilot: BusPilot;
  car: AdoptedCar;
  /** Its doors and indicators on the model (null: the model has none, as in the tests). */
  body: BusBody | null;
  /** Where it is (degrees), each frame. */
  lat: number;
  lon: number;
};

/** What nearest() returns as `bus`: the HUD reads `note`. */
export type TransitBus = { id: string; note: string; lat: number; lon: number };

/** A bus as the QA tools read it (scripts/qa/transit-buses.ts). */
export type TransitBusSnapshot = {
  busId: string;
  entryId: string | null;
  patternId: string;
  x: number;
  y: number;
  z: number;
  selfM: number;
  errorM: number | null;
  speed: number;
  calls: number;
  lost: boolean;
  /** Distance to its shape within 60 m of selfM (m), and its heading's cosine to the shape's there. */
  offShapeM: number | null;
  alignment: number | null;
  /** Its heading (rad, as the traffic sets rotation.y). */
  yaw: number;
  /** At a stop (PR F): the doors' share open, the indicator switched on, the stage, the shift (m). */
  doors: number;
  signal: "left" | "right" | null;
  stage: string | null;
  shiftM: number;
};

/**
 * The 都営バス (design toei-bus-gtfs §3.4, knowledge/transit-buses.md): the bundled timetable
 * (public/data/toei-bus, its ledger in src/transit/) and, in リアル時刻, the live ODPT feed tell where
 * each trip is; the trips near the player are driven on the road as TrafficAI's cars (bus.glb) under a
 * BusPilot that follows the trip's pattern and keeps to its reference position. The rest are only in
 * the ledger: the HUD, the minimap and the posts read it.
 *
 * Clocks: the trips' positions follow the bus clock (busClock.ts, from the game clock and the world's
 * `now`), the buses' motion the traffic's dt, the polling and the ledger's tick the wall clock. Nothing
 * here reads a clock of its own (tests/gameClock.test.ts).
 *
 * Why the buses are TrafficAI's cars and not meshes of their own: signals, the look ahead, the body,
 * the mass collisions, the hum, the replays and every reader of the traffic come with them (design
 * §3.3). Why nothing far away is drawn (the old 2,500 m boxes): a bus off the road graph cannot be
 * driven, and a box sliding between poles was the thing this replaces.
 */
export class Transit {
  private frame: LocalFrame;
  private wiring: TransitWiring | null = null;
  private index: TripIndex | null = null;
  private data: "loading" | "running" | "failed" = "loading";
  private ledger: TransitLedger | null = null;
  private feed: LiveFeed | null = null;
  private lastPoll = -Infinity;
  private lastTick = -Infinity;
  private lastSource: LedgerFrame["source"] | null = null;
  private entries: LedgerEntry[] = [];
  private byId = new Map<string, LedgerEntry>();
  private buses: ShownBusState[] = [];
  private serial = 1;
  private readonly memo = new RouteMemo();
  private readonly routes = new WeakMap<RoadGraph, Map<number, PilotRoute>>();
  private readonly pilotWorld: PilotWorld;
  private readonly tmp = new Vector3();
  /** Candidates that could not be placed, and when (wall ms) they may be tried again. */
  private readonly retryAt = new Map<string, number>();
  /** Trips whose bus left, kept from a new bus for a while (fleet.ts reappearBar). */
  private readonly barred = new Map<string, ReappearBar>();
  /** The wall clock (ms) as update() last had it. */
  private wallNow = 0;
  /** The focus (degrees) as update() last had it. */
  private where = { lat: 0, lon: 0 };
  /** The player's car as update() last had it (the start-off protection, busStop.ts mustYield). */
  private player: YieldPlayer | null = null;
  /** Each shape once (a "<shape>~2" pattern shares its shape's line), with its box (routeCover.ts). */
  private shapes: CoverShape[] = [];
  /** The streets the routes run on in the graph it was built for (routeCover.ts). */
  private cover: { graph: RoadGraph; result: RouteCover } | null = null;

  /** The HUD's line about the buses, in the language in force. */
  get status(): string {
    if (this.data === "running") return i18n.t("transit.running", { n: this.entries.length });
    return i18n.t(this.data === "failed" ? "transit.failed" : "transit.loading");
  }

  constructor(
    /** The ground (local y) under a local (x, z), or null where not loaded: main.ts groundY. */
    private readonly groundAt: (x: number, z: number) => number | null,
    frame: LocalFrame,
  ) {
    this.frame = frame;
    this.pilotWorld = {
      graph: () => this.wiring?.graph() ?? null,
      route: (graph, pattern) => this.routeOf(graph, pattern),
      memo: this.memo,
      bridgedPatterns: new Set(),
      player: () => this.player,
      busAhead: (car, withinM) => {
        const at = { x: car.object.position.x, z: car.object.position.z, yaw: car.object.rotation.y };
        return this.buses.some((b) => {
          if (b.car === car) return false;
          const p = b.car.object.position;
          return isAheadOnLine(at, { x: p.x, z: p.z, yaw: b.car.object.rotation.y }, withinM);
        });
      },
    };
    void this.load();
  }

  /** Wires the buses to the traffic and the game's clocks (main.ts, once the traffic exists). */
  attach(wiring: TransitWiring): void {
    this.wiring = wiring;
  }

  setFrame(frame: LocalFrame): void {
    // The routes are kept per graph, and the graph is swapped with the frame (main.ts recenter).
    this.frame = frame;
  }

  /**
   * Whether a 都営バス route runs on `seg` (TrafficAI.noGenericBus, main.ts): no generic route bus
   * appears there. False until the data is loaded and the graph's cover built (update()), and for a
   * road of another graph than the one it was built for.
   */
  carriesRoute(seg: Segment): boolean {
    return this.cover?.result.roads.has(seg) ?? false;
  }

  /**
   * For the QA tools (scripts/qa/transit-buses.ts): the current graph's cover built again, and its
   * counts (null: no graph or no data yet). The page times it; nothing here reads a clock.
   */
  rebuildCover(): { streets: number; onRoute: number; shapes: number; edges: number } | null {
    const graph = this.wiring?.graph() ?? null;
    const isUnready = !graph || !this.index;
    if (isUnready) return null;
    this.cover = null;
    const { result } = this.coverFor(graph);
    return {
      streets: result.streets,
      onRoute: result.roads.size,
      shapes: result.shapes,
      edges: result.edges,
    };
  }

  /** Whether this collider is a bus's (for the accident line: what the car hit). */
  isBusCollider(handle: number): boolean {
    const key = this.wiring?.traffic.keyOf(handle)?.key;
    if (!key) return false;
    return this.buses.some((bus) => bus.car.object === key);
  }

  /** The trips running now (the ledger's entries). */
  count(): number {
    return this.entries.length;
  }

  /** The buses on the road now (TrafficAI's cars under a pilot). */
  shown(): number {
    return this.buses.length;
  }

  positionsNear(lat: number, lon: number, radius: number): Array<{ lat: number; lon: number }> {
    const out: Array<{ lat: number; lon: number }> = [];
    // A box first: the minimap asks about ~800 trips every time it draws.
    const dLat = radius / 110_000;
    const dLon = radius / (110_000 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
    const take = (p: { lat: number; lon: number }) => {
      const isInBox = Math.abs(p.lat - lat) <= dLat && Math.abs(p.lon - lon) <= dLon;
      if (isInBox && haversineMeters(lat, lon, p.lat, p.lon) < radius) out.push({ lat: p.lat, lon: p.lon });
    };
    const shownIds = new Set<string>();
    for (const bus of this.buses) {
      take(bus);
      if (bus.entryId) shownIds.add(bus.entryId);
    }
    for (const entry of this.entries) if (!shownIds.has(entry.id)) take(entry);
    return out;
  }

  nearest(lat: number, lon: number): { bus: TransitBus; distance: number } | null {
    let best: { bus: TransitBus; distance: number } | null = null;
    const consider = (id: string, pattern: number, p: { lat: number; lon: number }) => {
      const d = haversineMeters(lat, lon, p.lat, p.lon);
      const isNearer = !best || d < best.distance;
      if (isNearer) best = { bus: { id, note: this.noteOf(pattern), lat: p.lat, lon: p.lon }, distance: d };
    };
    const shownIds = new Set<string>();
    for (const bus of this.buses) {
      consider(bus.busId, bus.pattern, bus);
      if (bus.entryId) shownIds.add(bus.entryId);
    }
    for (const entry of this.entries) if (!shownIds.has(entry.id)) consider(entry.id, entry.pattern, entry);
    return best;
  }

  /** The buses on the road, for the QA tools. */
  snapshot(): TransitBusSnapshot[] {
    const index = this.index;
    const graph = this.wiring?.graph() ?? null;
    return this.buses.map((bus) => {
      const p = bus.car.object.position;
      // How it lies on its shape near where its pilot thinks it is (null without a graph).
      const line = graph && index ? this.routeOf(graph, bus.pattern).line : null;
      const hit = line ? nearestOnLine(line, p.x, p.z, bus.pilot.selfM - 60, bus.pilot.selfM + 60) : null;
      const tangent = line && hit ? lineAt(line, hit.m) : null;
      const yaw = bus.car.object.rotation.y;
      return {
        busId: bus.busId,
        entryId: bus.entryId,
        patternId: index?.patterns[bus.pattern]?.id ?? "",
        x: p.x,
        y: p.y,
        z: p.z,
        selfM: bus.pilot.selfM,
        errorM: bus.pilot.errorM,
        speed: bus.car.speed,
        calls: bus.pilot.calls.length,
        lost: bus.pilot.lost !== null,
        offShapeM: hit ? hit.dist : null,
        alignment: tangent ? Math.sin(yaw) * tangent.tx + Math.cos(yaw) * tangent.tz : null,
        yaw,
        doors: bus.pilot.look.doors,
        ...pickStop(bus.pilot.stopState),
      };
    });
  }

  /** The trips a bus could be put on now (isSpawnable, within SPAWN_MAX_M), for the QA tools. */
  spawnableNear(): number {
    const shown = this.shownBuses();
    return this.entries.filter(
      (e) =>
        isSpawnable(e, shown) && haversineMeters(this.where.lat, this.where.lon, e.lat, e.lon) <= SPAWN_MAX_M,
    ).length;
  }

  /** The most buses on the road at once (fleet.ts busCap for the traffic setting). */
  cap(): number {
    return busCap(QUALITY.maxAiCars);
  }

  /**
   * Once a frame, after RoadGraph.setClock and before TrafficAI.update (main.ts): the route memo's
   * rules check (RouteMemo.sync must follow setClock), the poll, and once a second the ledger, the
   * reassign after a jump or a change of source, and the buses that leave and appear. Each frame the
   * buses' doors and indicators go on their models. `player` is the player's car (its heading and
   * speed, m/s): a bus about to pull out waits for it (第31条の2, busStop.ts mustYield).
   */
  update(o: {
    wall: number;
    now: number;
    lat: number;
    lon: number;
    focus: Vector3;
    player?: { position: Vector3; forward: Vector3; speed: number };
  }): void {
    const wiring = this.wiring;
    if (!wiring) return;
    this.where = { lat: o.lat, lon: o.lon };
    this.wallNow = o.wall;
    const p = o.player;
    this.player = p
      ? { x: p.position.x, z: p.position.z, fx: p.forward.x, fz: p.forward.z, speed: p.speed }
      : null;
    for (const bus of this.buses) bus.body?.apply(bus.pilot.look);
    const isRealTime = wiring.isRealTime();
    const isPollDue = isRealTime && o.wall - this.lastPoll > POLL_MS;
    if (isPollDue) {
      this.lastPoll = o.wall;
      void this.poll();
    }
    const ledger = this.ledger;
    if (!ledger) return;
    const graph = wiring.graph();
    // Before traffic.update spawns on the new graph (main.ts calls this just before it).
    const isNewGraph = graph !== null && this.cover?.graph !== graph;
    if (isNewGraph) this.coverFor(graph);
    const isRulesChanged = graph !== null && this.memo.sync(graph);
    if (isRulesChanged) for (const bus of this.buses) bus.pilot.dropBridge();
    this.dropLost(o.focus);
    this.placeOnMap();
    const isTick = o.wall - this.lastTick >= TICK_MS;
    if (!isTick) return;
    this.lastTick = o.wall;
    const frame = ledger.update({ gameMs: wiring.clock(), worldMs: o.now, isRealTime }, this.feed);
    this.entries = frame.entries;
    this.byId = new Map(frame.entries.map((e) => [e.id, e]));
    this.reassignAfter(ledger, frame);
    this.refer();
    if (!graph) return;
    this.manage(wiring, graph, o.focus, o.wall);
  }

  // ---------- the data and the feed ----------

  /**
   * The bundled data. Why only meta.json through its zod schema: network.json and timetable.json are
   * the build's output (scripts/toei-bus.ts) checked by tests/toeiBusData.test.ts, and their schemas
   * take about 50 ms at load on top of the index's 35 ms (Node, M2 Max), which a page that loads them
   * after the start would pay in one frame.
   */
  private async load(): Promise<void> {
    try {
      const base = `${import.meta.env.BASE_URL}${TOEI_BUS_DIR}/`;
      const fetchJson = async (name: string): Promise<unknown> => {
        const res = await fetch(`${base}${name}`);
        if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
        return res.json();
      };
      const [metaJson, network, timetable] = await Promise.all([
        fetchJson("meta.json"),
        fetchJson("network.json") as Promise<ToeiBusNetwork>,
        fetchJson("timetable.json") as Promise<ToeiBusTimetable>,
      ]);
      const meta = ToeiBusMetaSchema.parse(metaJson);
      const hasShape = Array.isArray(network?.patterns) && Array.isArray(timetable?.trips);
      if (!hasShape) throw new Error("network.json or timetable.json has no patterns or trips");
      this.index = buildTripIndex(network, timetable);
      const seen = new Set<string>();
      this.shapes = this.index.patterns.flatMap((p) => {
        const isRepeat = seen.has(p.shape);
        seen.add(p.shape);
        return isRepeat ? [] : [coverShape(p.points)];
      });
      this.ledger = new TransitLedger(this.index);
      this.data = "running";
      log("transit_data_loaded", {
        feedVersion: meta.feedVersion,
        patterns: network.patterns.length,
        profiles: timetable.profiles.length,
        services: timetable.services.length,
      });
    } catch (error) {
      this.data = "failed";
      warn("transit_data_failed", { error: String(error) });
    }
  }

  private async poll(): Promise<void> {
    try {
      const res = await fetch(ODPT.toeiBus);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const feed = parseFeed(await res.json());
      // A feed with no dated record says nothing about now: keep the last good one.
      if (feed.dateMs !== null) this.feed = feed;
    } catch (error) {
      warn("odpt_poll_failed", { error: String(error) });
    }
  }

  // ---------- the ledger and the buses ----------

  /**
   * After a jump of the bus clock or a change of source, the buses onto the new entries one to one
   * (TransitLedger.reassign). LedgerFrame has no mark for a change of source: the last one is kept
   * here. A bus whose own entry has no reference just now keeps it (splitForReassign).
   */
  private reassignAfter(ledger: TransitLedger, frame: LedgerFrame): void {
    const isSourceChanged = this.lastSource !== null && this.lastSource !== frame.source;
    this.lastSource = frame.source;
    const isNeeded = frame.jump !== null || isSourceChanged;
    // With no bus shown too: TransitLedger.reassign logs the jump (transit_clock_jump).
    if (!isNeeded) return;
    const shown = this.shownBuses();
    const { asked } = splitForReassign(shown, this.byId);
    const result = ledger.reassign(asked, frame);
    const to = new Map(result.kept.map((k) => [k.busId, k.entryId]));
    const detached = new Set(result.detached);
    for (const bus of this.buses) {
      const id = this.shownId(bus);
      const kept = to.get(id);
      if (kept !== undefined) bus.entryId = kept;
      else if (detached.has(id)) bus.entryId = null;
    }
  }

  /** Each bus's reference from its entry; a bus whose entry is gone is detached. */
  private refer(): void {
    for (const bus of this.buses) {
      const entry = bus.entryId === null ? undefined : this.byId.get(bus.entryId);
      if (!entry) bus.entryId = null;
      bus.pilot.reference = entry ? { m: entry.m, phase: entry.phase } : null;
    }
  }

  private shownId(bus: ShownBusState): string {
    return bus.entryId ?? `detached:${bus.busId}`;
  }

  private shownBuses(): ShownBus[] {
    return this.buses.map((bus) => ({ id: this.shownId(bus), pattern: bus.pattern, m: bus.pilot.selfM }));
  }

  /** The buses the traffic has dropped (a new graph with no road for them): gone already. */
  private dropLost(focus: Vector3): void {
    for (const bus of this.buses.filter((b) => !b.car.alive)) this.leave(bus, "graph", focus);
  }

  private placeOnMap(): void {
    for (const bus of this.buses) {
      const g = this.frame.toGeodetic(bus.car.object.position);
      bus.lat = g.lat;
      bus.lon = g.lon;
    }
  }

  /** Once a tick: the buses that leave or are put back, then new ones for the nearest trips. */
  private manage(wiring: TransitWiring, graph: RoadGraph, focus: Vector3, wall: number): void {
    // A copy: leave() takes buses out of the list as it goes.
    for (const bus of this.buses.slice()) {
      const pos = bus.car.object.position;
      const seen = wiring.isSeen(pos);
      const reason = leaveReason({
        distM: flatDistance(pos, focus),
        seen,
        detached: bus.entryId === null,
        lost: bus.pilot.lost !== null,
        // Not while it calls at a stop: at its terminus it stands TERMINUS_S before it is finished.
        ended: bus.pilot.ended !== null && !bus.pilot.isCalling,
        finished: bus.pilot.finished,
        standing: bus.car.speed < 0.2,
        alive: bus.car.alive,
      });
      if (reason) {
        this.leave(bus, reason, focus);
        continue;
      }
      const entry = bus.entryId === null ? undefined : this.byId.get(bus.entryId);
      const isReplaceable = entry !== undefined && entry.m !== null && !bus.pilot.isCalling;
      if (!isReplaceable) continue;
      // Not beyond where a bus may be put: it would appear there and leave as `far` the next tick.
      const referenceM = haversineMeters(this.where.lat, this.where.lon, entry.lat, entry.lon);
      if (referenceM > SPAWN_MAX_M) continue;
      const referenceSeen = wiring.isSeen(this.lifted(entry.lat, entry.lon));
      const isReplaced = shouldReplace(bus.pilot.errorM, seen, referenceSeen);
      if (!isReplaced) continue;
      this.leave(bus, "replaced", focus);
      this.spawn(wiring, graph, entry, focus);
    }
    const cap = busCap(QUALITY.maxAiCars);
    const shownNow = this.shownBuses();
    for (const [id, bar] of this.barred) if (!isBarred(bar, wall, graph)) this.barred.delete(id);
    const candidates = this.entries
      .filter((e) => isSpawnable(e, shownNow) && !this.barred.has(e.id))
      .map((e) => ({ entry: e, d: haversineMeters(this.where.lat, this.where.lon, e.lat, e.lon) }))
      .filter((c) => c.d <= SPAWN_MAX_M)
      .sort((x, y) => x.d - y.d || (x.entry.id < y.entry.id ? -1 : 1));
    for (const [id, at] of this.retryAt) if (at <= wall) this.retryAt.delete(id);
    let tries = 0;
    for (const { entry, d } of candidates) {
      if (tries >= SPAWN_TRIES) break;
      if (this.retryAt.has(entry.id)) continue;
      // Again against the buses put this tick (two trips of a pattern within 300 m).
      const isStillSpawnable = isSpawnable(entry, this.shownBuses());
      if (!isStillSpawnable) continue;
      tries++;
      const place = this.placeFor(wiring, graph, entry, focus);
      if (!place) {
        this.retryAt.set(entry.id, wall + SPAWN_RETRY_MS);
        continue;
      }
      const isFull = this.buses.length >= cap;
      if (isFull) {
        const fleet = this.buses.map((bus) => ({
          distM: flatDistance(bus.car.object.position, focus),
          seen: wiring.isSeen(bus.car.object.position),
        }));
        const evicted = evictFor(fleet, cap, d);
        if (evicted === null) break;
        this.leave(this.buses[evicted], "cap", focus);
      }
      const isPut = this.put(wiring, entry, place.att, place.back, place.distM);
      // No bus model yet (adopt() puts none without one): try again next tick.
      if (!isPut) break;
    }
  }

  /**
   * A bus for `entry`: on the road at its reference or 40, 80 m before it (25, 50, 80 m before the
   * first stop while the trip waits to leave), where the focus is at least SPAWN_MIN_M away and the
   * camera does not look, and not where the route is lost within LOOK_AHEAD_M.
   */
  private spawn(wiring: TransitWiring, graph: RoadGraph, entry: LedgerEntry, focus: Vector3): boolean {
    const place = this.placeFor(wiring, graph, entry, focus);
    if (!place) return false;
    return this.put(wiring, entry, place.att, place.back, place.distM);
  }

  /** Where a bus for `entry` may be put now (spawn's rules), or null: nowhere. */
  private placeFor(
    wiring: TransitWiring,
    graph: RoadGraph,
    entry: LedgerEntry,
    focus: Vector3,
  ): { att: Attachment; back: number; distM: number } | null {
    if (!this.index || entry.m === null) return null;
    const route = this.routeOf(graph, entry.pattern);
    const backs = entry.phase === "waiting" ? [25, 50, 80] : [0, 40, 80];
    for (const back of backs) {
      const att = attach(graph, route.line, Math.max(0, entry.m - back));
      if (!att) continue;
      const along = att.dir === 1 ? att.s : att.seg.length - att.s;
      const p = this.liftedLocal(graph.sample(att.seg, along).pos);
      const distM = flatDistance(p, focus);
      const isHidden = distM >= SPAWN_MIN_M && distM <= SPAWN_MAX_M && !wiring.isSeen(p);
      if (!isHidden) continue;
      // The places further back lead into the same loss: none.
      const isLostAhead = this.losesWay(graph, route.line, att);
      if (isLostAhead) return null;
      return { att, back, distM };
    }
    return null;
  }

  private put(
    wiring: TransitWiring,
    entry: LedgerEntry,
    att: Attachment,
    back: number,
    distM: number,
  ): boolean {
    const index = this.index;
    if (!index) return false;
    const pattern = index.patterns[entry.pattern];
    const busId = `b${this.serial++}`;
    const pilot = new BusPilot(
      this.pilotWorld,
      {
        busId,
        tripId: entry.id,
        pattern: entry.pattern,
        patternId: pattern.id,
        stopIds: pattern.stops.map((pole) => index.network.poles[pole]?.[0] ?? ""),
        stopM: pattern.stopM,
      },
      att.m,
    );
    pilot.reference = { m: entry.m, phase: entry.phase };
    const isWaiting = entry.phase === "waiting";
    const car = wiring.traffic.adopt({
      kind: "bus",
      seg: att.seg,
      dir: att.dir,
      s: att.s,
      speed: isWaiting ? 0 : 6,
      pilot,
      loadSeed: Math.floor(shareOf(entry.id) * 0x1_0000_0000),
    });
    if (!car) return false;
    pilot.car = car;
    const g = this.frame.toGeodetic(car.object.position);
    this.buses.push({
      busId,
      entryId: entry.id,
      tripId: entry.id,
      pattern: entry.pattern,
      pilot,
      car,
      body: BusBody.bind(car.vehicle),
      lat: g.lat,
      lon: g.lon,
    });
    log("transit_bus_appeared", {
      busId,
      tripId: entry.id,
      patternId: pattern.id,
      source: entry.source,
      phase: entry.phase,
      m: Math.round(att.m),
      backM: back,
      distM: Math.round(distM),
    });
    return true;
  }

  private leave(bus: ShownBusState, reason: LeaveReason, focus: Vector3): void {
    const i = this.buses.indexOf(bus);
    if (i < 0) return;
    this.buses.splice(i, 1);
    this.wiring?.traffic.release(bus.car);
    // Its trip waits before it is given a bus again (fleet.ts REAPPEAR_HOLD_MS): it left out of view
    // where a new bus would leave again.
    const bar = reappearBar(reason, this.wallNow, this.wiring?.graph() ?? null);
    if (bar) for (const id of new Set([bus.tripId, bus.entryId])) if (id) this.barred.set(id, bar);
    log("transit_bus_left", {
      busId: bus.busId,
      tripId: bus.tripId,
      reason,
      distM: Math.round(flatDistance(bus.car.object.position, focus)),
      stops: bus.pilot.calls.length,
    });
  }

  /**
   * Whether the route from `att` is lost, or runs off the loaded roads (edge), within LOOK_AHEAD_M (the matcher's answers, kept in the memo
   * for the bus's own pilot later). The options are the traffic's: the exits less the hairpins.
   */
  private losesWay(graph: RoadGraph, line: RouteLine, att: Attachment): boolean {
    let last = { seg: att.seg, dir: att.dir };
    let atM = att.endM;
    let walked = att.seg.length - att.s;
    for (let steps = 0; walked < LOOK_AHEAD_M && steps < LOOK_AHEAD_STEPS; steps++) {
      const endNode = last.dir === 1 ? last.seg.to : last.seg.from;
      const options = this.optionsAt(graph, last, endNode);
      const known = this.memo.get(graph, line, last, atM);
      const choice = known ?? chooseExit(graph, line, atM, endNode, options, last);
      if (!known) this.memo.set(graph, line, last, atM, choice);
      // The edge too: the bus would stand at the end of the loaded roads (a terminus is its last stop).
      if (choice.kind === "end") return choice.reason !== "terminus";
      for (const step of choice.steps) {
        walked += step.seg.length;
        last = { seg: step.seg, dir: step.dir };
        atM = Math.max(atM, step.endM);
      }
    }
    return false;
  }

  private optionsAt(graph: RoadGraph, last: { seg: Segment; dir: 1 | -1 }, endNode: number): Segment[] {
    const arriving = graph.sample(last.seg, last.dir === 1 ? last.seg.length : 0).dir.clone();
    arriving.multiplyScalar(last.dir);
    return graph.exits(endNode, last.seg.id).filter((seg) => {
      const dir = seg.from === endNode ? 1 : -1;
      const leaving = graph.sample(seg, dir === 1 ? 0 : seg.length).dir;
      return leaving.x * dir * arriving.x + leaving.z * dir * arriving.z > HAIRPIN_DOT;
    });
  }

  /**
   * The streets of `graph` the routes run on, built once a graph (routeCover.ts; under a millisecond
   * at Ginza, knowledge/transit-buses.md). In the frame in force, as routeOf: the graph and the frame
   * are swapped together (main.ts recenter), and a graph's cover is built at its first update.
   */
  private coverFor(graph: RoadGraph): { graph: RoadGraph; result: RouteCover } {
    const known = this.cover;
    const isBuilt = known?.graph === graph;
    if (isBuilt) return known;
    const result = routeCover(graph.segments, this.shapes, this.frame);
    const cover = { graph, result };
    this.cover = cover;
    log("transit_route_cover", {
      streets: result.streets,
      onRoute: result.roads.size,
      shapes: result.shapes,
      edges: result.edges,
    });
    return cover;
  }

  /** The bus stops' posts (標柱: id, lat, lon), null before the bus network has loaded. */
  stopPoles(): ToeiBusNetwork["poles"] | null {
    return this.index?.network.poles ?? null;
  }

  /** The pattern's shape and poles in `graph`'s frame (built once a graph). */
  private routeOf(graph: RoadGraph, pattern: number): PilotRoute {
    let byPattern = this.routes.get(graph);
    if (!byPattern) {
      byPattern = new Map();
      this.routes.set(graph, byPattern);
    }
    const known = byPattern.get(pattern);
    if (known) return known;
    const index = this.index;
    if (!index) throw new Error("transit: a route asked before the data loaded");
    const p = index.patterns[pattern];
    const h = this.frame.origin.h;
    const poles = p.stops.map((pole) => {
      const [, lat, lon] = index.network.poles[pole];
      const v = this.frame.toLocal(lat, lon, h, this.tmp);
      return { x: v.x, z: v.z };
    });
    const route = { line: routeLine(p.points, this.frame), poles };
    byPattern.set(pattern, route);
    return route;
  }

  /** The HUD's line for a bus of `pattern`: the route and where it goes (not bus.glb's LED, design §3.4). */
  private noteOf(pattern: number): string {
    const index = this.index;
    if (!index) return "";
    const p = index.network.patterns[pattern];
    return `${index.network.routes[p.route] ?? ""}→${p.headsign}`;
  }

  /** A point on the ground at (lat, lon), 1.5 m up, in the frame (for the view test). */
  private lifted(lat: number, lon: number): Vector3 {
    return this.liftedLocal(this.frame.toLocal(lat, lon, this.frame.origin.h));
  }

  /**
   * A point on the ground under a local point, 1.5 m up (groundAt; the frame's origin height where
   * it is not loaded). Why not the DEM's height as before: up to 4 m off the drawn ground the buses
   * and the eye see.
   */
  private liftedLocal(p: Vector3): Vector3 {
    const ground = this.groundAt(p.x, p.z);
    if (ground !== null) return new Vector3(p.x, ground + 1.5, p.z);
    const g = this.frame.toGeodetic(p);
    return this.frame.toLocal(g.lat, g.lon, this.frame.origin.h + 1.5);
  }
}

const pickStop = (s: BusPilot["stopState"]) => ({ signal: s.signal, stage: s.stage, shiftM: s.shift });

/** Distance on the ground plane (m). */
function flatDistance(a: Vector3, b: Vector3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
