import { sourceFiles } from "./sourceCode";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  error,
  log,
  LogRing,
  newSpan,
  recentLogs,
  setLogSink,
  setLogValidation,
  spanOf,
  traceId,
  warn,
  type LogEntry,
} from "../src/log";
import { BASE_KEYS, entrySchema, LOG_EVENTS, type LogEventName, type LogFields } from "../src/logEvents";
import { postSpan, type SocialPost } from "../src/game/social";
import { SESSION, TrafficLaw, VIOLATIONS, violationSpan } from "../src/game/traffic";

/**
 * One line of every event, as a call site would write it. The mapped type makes a new event in
 * logEvents.ts fail typecheck here until it has a sample, so every schema is parsed at least once.
 */
const SAMPLES: { [E in LogEventName]: LogFields<E> } = {
  log_schema_invalid: { invalidEvent: "accident", issues: [{ path: "speedKmh", message: "Required" }] },
  log_ship_dropped: { lines: 40 },
  session_start: {
    path: "/tokyo-od-game/",
    params: { start: "35.68,139.76" },
    seed: 12345,
    seeded: false,
    reproUrl: "http://localhost:5173/tokyo-od-game/?start=35.68%2C139.76&seed=12345",
    mode: "development",
    language: "ja",
    viewport: { width: 1600, height: 900, dpr: 2 },
  },
  drive_started: {
    time: "day",
    weather: "auto",
    raining: false,
    startLat: 35.68,
    startLon: 139.76,
    assist: "easy",
    graphicsPreset: "high",
    reproUrl: "http://localhost:5173/tokyo-od-game/?seed=12345&start=35.68%2C139.76&time=day&weather=clear",
  },
  uncaught_error: {
    source: "window_error",
    message: "x is undefined",
    stack: "TypeError: x is undefined\n    at tick (http://localhost:5173/tokyo-od-game/src/main.ts:10:5)",
    frames: [
      { fn: "tick", file: "/tokyo-od-game/src/main.ts", line: 10, column: 5, original: "src/main.ts:12:3" },
    ],
    spans: [{ spanId: "pursuit-2", parentId: "vio-x", lastEvent: "pursuit_stage" }],
    state: { mode: "car", lat: 35.68, lon: 139.76, backend: "webgpu", activeSpans: ["pursuit-2"] },
    recent: [{ ts: "2026-10-05T04:00:00.000Z", level: "info", event: "pursuit_stage", spanId: "pursuit-2" }],
    suppressed: 0,
  },
  phone_town_chosen: {
    kind: "android",
    town: "low",
    reason: "demoted",
    param: null,
    crashed: true,
    demotedNow: true,
  },
  game_started: {},
  title_reload: {},
  data_loaded: { pois: 2310, geoid: true },
  data_load_failed: { file: "pois.json", error: "TypeError: Failed to fetch" },
  renderer_ready: { backend: "WebGPU", depth: "reversed", samples: 4 },
  gpu_device_lost: { reason: null, error: "device lost" },
  pipelines_compiled: { durationMs: 1840 },
  pipelines_skipped: { setting: "off" },
  precompile_failed: { error: "Error: x" },
  prewarm_failed: { error: "Error: x" },
  controls_changed: {
    layout: "wasd",
    assist: "easy",
    seatUpM: 0,
    seatBackM: 0,
    volume: 0.8,
    minimap: true,
    minimapNorthUp: false,
    nav: true,
    charm: "none",
  },
  pad_connected: {
    padId: "057e-2009",
    name: "Pro Controller",
    mapping: "standard",
    family: "nintendo",
    source: "api",
  },
  pad_disconnected: { padId: "057e-2009" },
  pad_profile_changed: {
    padId: "057e-2009",
    changedBindings: 2,
    gyro: true,
    rumble: true,
    steerDeadzone: 0.1,
    throttleButton: 7,
  },
  procon_hid_connected: { name: "Pro Controller", usb: false, reportBytes: 48 },
  procon_hid_disconnected: {},
  procon_hid_failed: { step: "open", error: "NotAllowedError: x" },
  perf_phase: { phase: "violation.total", durationMs: 3.4, blocking: true },
  i18n_missing: { locale: "en", key: "toast.found" },
  speech_no_voice: { lang: "zh-CN", voices: 0 },
  avatar_studio_failed: { error: "Error: x" },
  checkpoint_model_failed: { error: "Error: x" },
  heli_model_failed: { error: "Error: x" },
  cockpit_load_failed: { error: "Error: x" },
  darkroom_failed: { error: "x" },
  road_worker_failed: { error: "x" },
  dem_worker_failed: { error: "x" },
  water_worker_failed: { error: "x" },
  water_masks_prepared: {
    backend: "worker",
    x: 10,
    y: 20,
    size: 512,
    computeMs: 20,
    durationMs: 23,
    bytes: 524288,
  },
  road_network_failed: { error: "x" },
  road_network_prepared: {
    backend: "worker",
    segments: 100,
    computeMs: 100,
    restoreMs: 1,
    sendMs: 1,
    durationMs: 105,
  },
  darkroom_grab_failed: { error: "Error: x" },
  guide_fonts_failed: { error: "Error: x" },
  guide_signs_load_failed: { error: "Error: x" },
  guide_board_invalid: { kind: "105-A", issues: [{ path: "rows", message: "Too small" }] },
  landmarks_load_failed: { error: "Error: x" },
  landmark_model_failed: { path: "models/tokyo_tower.glb", error: "Error: x" },
  landmark_entry_invalid: { index: 3, landmarkId: "rainbow_bridge", error: "footprint: too small" },
  landmark_deck_levels_invalid: { landmarkId: "rainbow_bridge", error: "version: expected 1" },
  landmark_near_node_missing: { path: "models/tokyo_tower.glb", node: "TokyoTower_Near" },
  mirror_charms_load_failed: { error: "Error: x" },
  officer_model_failed: { kind: "police", error: "Error: x" },
  bicycle_model_failed: { error: "Error: bicycle.glb has no SportBike" },
  orbis_load_failed: { error: "Error: x" },
  portable_orbis_load_failed: { error: "Error: x" },
  smartphone_load_failed: { error: "Error: x" },
  stroller_load_failed: { error: "Error: stroller.glb has no Stroller" },
  vehicle_model_failed: { kind: "bus", error: "Error: x" },
  llm_enable_failed: { error: "Error: x" },
  llm_reply_failed: { error: "Error: x" },
  tts_init_failed: { error: "wasm" },
  tts_synth_failed: { locale: "en", id: 1, error: "synthesis failed" },
  amedas_fetch_failed: { error: "Error: x" },
  odpt_poll_failed: { error: "Error: x" },
  tide_table_failed: { year: 2026, error: "Error: x" },
  water_levels_failed: { error: "Error: x" },
  screen_grab_failed: { error: "Error: x" },
  pavement_tile_failed: { key: "13101", error: "Error: x" },
  regulation_tile_failed: { path: "regs/14550-6450.json", error: "Error: x" },
  road_tile_failed: { key: "14/14550/6450", error: "Error: x" },
  route_tile_failed: { key: "14/14550/6450", error: "Error: x" },
  water_tile_failed: { key: "14/14550/6450", error: "Error: x" },
  road_network_built: {
    durationMs: 900,
    cpuMs: 240,
    maxSliceMs: 4,
    yields: 60,
    segments: 4210,
    oneway: 380,
    posted: 900,
    signals: 120,
    rightArrows: 6,
    stops: 40,
    crossings: 300,
    signs: 210,
  },
  pavements_built: {
    wards: ["千代田区"],
    polygons: 812,
    order: "afterDecks",
    deckSpans: 64,
    sinceArrivalMs: 6200,
    durationMs: 6400,
    cpuMs: 520,
    maxSliceMs: 5.8,
    yields: 140,
  },
  pavements_deck_check: { deckSpans: 64, onPaving: 410, rebuilt: true, outcome: "rebuild" },
  pavements_failed: { step: "deckCheck", error: "Error: x" },
  ground_cuts_relaid: { holes: 2, pavements: 812 },
  ground_cuts_relay_failed: { error: "Error: x" },
  road_sections: { segments: 1189, byBasis: { jartic: 415, osm: 180, width: 594 }, asymmetric: 12 },
  pavement_over_lanes: { checked: 900, under: 40 },
  frame_recentered: { lat: 35.68124, lon: 139.76712 },
  guide_signs_placed: {
    signs: 12,
    advance: 3,
    direction: 1,
    confirm: 2,
    overhead: 5,
    routed: 9,
    mapped: 40,
    durationMs: 18,
  },
  street_lights_placed: {
    lamps: 600,
    sodium: 40,
    underDeck: 12,
    byClass: { arterial: 100, main: 200, street: 150, residential: 100, lane: 50 },
    signals: 80,
    durationMs: 22,
  },
  orbis_placed: {
    sites: [{ siteId: 3, kind: "gantry", lanes: 2, limitKmh: 60 }],
    signs: 2,
    portable: [{ at: [35.66, 139.65], bearingDeg: null, limitKmh: 30, key: "grid" }],
  },
  closure_area_implausible: { areaKm2: 317.2, maxKm2: 5, kind: 1, at: [139.65, 35.64] },
  closures_implausible_share: { closed: 300, streets: 900, maxShare: 0.2 },
  road_level_mismatch: { count: 1, examples: [{ level: 1, structure: "ground", xid: "c1:0" }] },
  ramp_unattached: { run: "207111988", end: "start", reachM: 15 },
  street_cut_at_expressway: {
    chunk: "405795846:0",
    s: 145.6,
    at: [35.629794, 139.781498],
    lengthM: 31.4,
    angleDeg: 74,
    widthM: 16,
    overGroundM: -0.16,
    kind: "cut",
    tunnel: true,
  },
  road_surface_unknown: { hits: 3, segments: 900 },
  expressway_graph_joined: { segments: 60, chunks: 58, rampEndsJoined: 3 },
  expressway_building_crossed: { lat: 35.65342, lon: 139.75022, xid: "207111988:0" },
  expressway_cuts_failed: { chunks: 4, error: "TypeError: x is undefined" },
  vehicle_hold_changed: {
    frozen: true,
    terrainReady: true,
    deckReady: false,
    warping: false,
    lat: 35.6535,
    lon: 139.7502,
  },
  car_respawned: { reason: "adrift", lat: 35.6555, lon: 139.7603, onDeck: false, kmh: 47.4 },
  car_put_back: { reason: "reset", lat: 35.6555, lon: 139.7603, onDeck: true, kmh: 0 },
  expressway_car_stalled: {
    lat: 35.6536,
    lon: 139.7508,
    xid: "207111988:2",
    frozen: false,
    deckReady: true,
    carFrozen: true,
    incident: true,
    pursuit: true,
    touching: { buildings: 0, other: 2 },
    stillMs: 3100,
  },
  buildings_cut_above_deck: { reason: "decks", features: 3, meshes: 2, points: 4200 },
  expressway_chunk_failed: { chunk: "24402611:3", error: "TypeError: x" },
  expressway_hold_expired: { chunks: ["24402611:3"], heldMs: 5000 },
  xw_data_served: { dir: "/tmp/xw/r1-cs-48dc699", metaSha256: "ab12" },
  expressway_merge_skipped: {
    chunk: "4853798:0",
    with: "45021976",
    reason: "level_apart",
    s0: 198.2,
    s1: 202.2,
    maxDzM: 0.21,
  },
  expressway_bore_opening: {
    chunk: "4854085:10",
    opened: [{ with: "4848757", side: "left", s0: 2302.4, s1: 2398.3, tipM: 11.2 }],
    noPartner: ["4853044"],
    sideMismatch: [],
  },
  expressway_divider_built: {
    chunk: "24402125:0",
    with: "24402611",
    s0: 94.1,
    s1: 192.6,
    minWidthM: 0.27,
    maxDropM: 5.9,
  },
  expressway_bare_drops_counted: {
    dir: "public/data/expressway",
    out: ".qa/expressway/bare-drops-expressway.jsonl",
    against: null,
    points: 0,
    pairs: 0,
    added: 0,
    gone: 0,
    addedAt: [],
  },
  expressway_nose_step_built: {
    chunk: "45021972:3",
    with: "4848762",
    s0: 642.2,
    s1: 650.2,
    maxDzM: 0.16,
    minGapM: 0.03,
  },
  expressway_drive_checked: {
    label: "entry",
    seconds: 40,
    distanceM: 650,
    chunks: ["207111988:0", "24402611:20"],
    frames: 2400,
    deckFrames: 2300,
    maxAbsDyM: 0.08,
    maxAbsVyMs: 0.4,
    rmsAyMs2: 0.6,
    maxAbsAyMs2: 4.2,
    maxShortfallKmh: 2.5,
    maxLaneOffM: 0.4,
    maxDyAt: "24402611:20",
    maxLaneOffAt: "207111988:0",
    maxShortfallAt: null,
    fell: false,
    endsOnDeck: true,
    invalid: null,
  },
  expressway_route_driven: {
    label: "shibakoen-shiodome",
    seconds: 180,
    distanceM: 2900,
    runs: ["207111988", "24402611", "24402125"],
    links: ["merge 207111988→24402611 left", "diverge 24402611→24402125 left"],
    calls: ["enter", "exit"],
    violations: [],
    maxAbsDyM: 0.1,
    fell: false,
    arrived: true,
    gaveUp: null,
    yieldedS: 2.5,
  },
  expressway_traffic_seen: { cars: 30, onDeck: 6, onRamps: 1, merged: 2, diverged: 1 },
  nav_spoken: { text: "およそ300メートル先、芝公園出口です。斜め左方向です。" },
  trip_started: { target: "東京タワー", distanceM: 2400 },
  destination_set: { name: "浅草寺", distanceKm: 5.1 },
  poi_collected: { poiId: 12, category: "library", ward: "千代田区" },
  accident: {
    kind: "vehicle",
    speedKmh: 19,
    otherKind: "patrol",
    otherRef: 41,
    carDeltaVKmh: 30.1,
    otherDeltaVKmh: 22.8,
    deltaVFrom: "velocities",
    otherKmhBefore: 0.1,
  },
  pedestrian_bump: { carKmh: 0.2, otherDeltaVKmh: 4.8 },
  stroller_pusher_injured: { pedestrianId: 41, otherDeltaVKmh: 7.6, otherMassKg: 79 },
  pavement_cyclist_injured: { pedestrianId: 12, wasRiding: true, otherDeltaVKmh: 7.4, otherMassKg: 82 },
  roadway_cyclist_injured: {
    riderId: 3,
    carId: 41,
    pedestrianId: 52811,
    segId: 1203,
    riderKmh: 14.2,
    extraLeftM: 0,
    steppedOut: false,
    yielding: false,
    otherDeltaVKmh: 9.8,
    otherMassKg: 81,
    movedRightAgoS: 12.4,
    rearGapAtMoveM: 31.5,
    rearKmhAtMove: 38.2,
  },
  incident_jump: { jumpM: 1200, awayM: 1236 },
  incident_resumed: { heldMs: 42000 },
  lane_turn_disallowed: { lanes: ["left", "straight+right"], lane: 0, turn: "right", source: "osm" },
  signal_crossing_held: { approachId: 12, allowed: ["right", "uturn"] },
  signal_crossing_resolved: { approachId: 12, outcome: "violation", movement: "through", heldMs: 2400 },
  signal_button_pressed: { controllerId: 3812043211 },
  signal_plan_switched: { controllerId: 42, template: "nightFlash", isNight: true },
  signal_crossings_skipped: { outside: 6, noCrosswalk: 2, nearJunction: 1, noRoom: 0 },
  route_lane_blocked: { turns: 1, attempt: 0, replanned: true },
  autopilot_on: { cruising: true, routeM: 1200 },
  autopilot_off: {},
  autopilot_gave_up: { why: "stuck" },
  autopilot_lost_lane: {
    why: "pavement",
    lat: 35.686162,
    lon: 139.761341,
    gameMs: 287000,
    segId: 1234,
    lane: 1,
    lanes: 2,
    offM: 0.4,
    yawErrorDeg: 3,
    speedMs: 4.1,
    onPavement: true,
    offPath: false,
    misaligned: false,
  },
  autopilot_front_pick: {
    phase: "changed",
    gameMs: 132030,
    staleTicks: 0,
    mode: "drive",
    lostWhy: null,
    lat: 35.684922,
    lon: 139.76481,
    speedMs: 15.57,
    pathOffM: 0.4,
    ownM: 0.2,
    bandM: 1.7,
    slantPerM: -0.087,
    headingSlantPerM: -0.105,
    driftPerM: -0.087,
    pickedRef: 41,
    candidates: [
      {
        ref: 41,
        source: "patrol",
        kind: "vehicle",
        aheadM: 7.2,
        lateralM: 0.9,
        fromOwnM: 0.7,
        straightM: 7.3,
        stoppedForS: 2.37,
        picked: true,
      },
      {
        ref: 7,
        source: "parked",
        kind: "parked",
        aheadM: 30.5,
        lateralM: 5.1,
        fromOwnM: 4.9,
        straightM: 31,
        stoppedForS: null,
        picked: false,
      },
    ],
    dropped: [{ ref: 12, source: "traffic", aheadM: 18.4, acrossM: -1.2, why: "offPath" }],
  },
  autopilot_stop_trace: {
    phase: "still",
    stillS: 3.02,
    gameMs: 251234,
    mode: "drive",
    lostWhy: null,
    lat: 35.663022,
    lon: 139.762367,
    speedMs: 0,
    why: {
      want: 0,
      cruise: 11.4,
      block: 2.9,
      blockBy: "stop",
      stop: {
        kind: "signal",
        dist: 6.1,
        action: "stop",
        onward: true,
        light: "red",
        controller: 12,
        cycleS: 120,
      },
      front: null,
      verdict: "clear",
      follow: null,
      junction: null,
      merge: null,
      yieldingAtMerge: false,
      signallingOff: false,
      pass: null,
    },
    ahead: { along: 7.4, across: -0.3, speedMs: 0, headingDeg: 2, kind: "vehicle" },
  },
  taxi_no_route: { to: "東京駅" },
  taxi_ride: { fareYen: 1500, distanceM: 3200, slowS: 40 },
  warp_start: { to: "渋谷駅", lat: 35.658, lon: 139.7016 },
  warp_landed: { to: "渋谷駅", durationMs: 4200 },
  day_end: { distanceM: 12000, violations: 3, caught: 1, notices: 1, points: 2, sanction: "none" },
  sanction: { kind: "suspension", suspendedDays: 30, course: true, prior: 1 },
  violation_booked: {
    violationId: "000001759650000000-0001",
    kind: "signal",
    status: "uncaught",
    points: 2,
    totalPoints: 0,
    place: "千代田区 丸の内二丁目",
    lat: 35.68,
    lon: 139.76,
    speedKmh: 38,
    limitKmh: 40,
    detail: undefined,
    signal: { leftAgoMs: null, rightAgoMs: 7300, fromNodeM: 25.2, watchedMs: 15400 },
  },
  vehicle_bump: {
    ownKmh: 0.1,
    speedAfterKmh: 11,
    ownDeltaVKmh: 10.7,
    otherDeltaVKmh: 10.5,
    otherMassKg: 1481,
  },
  traffic_contact: {
    carId: 41,
    segId: 490,
    sM: 27.2,
    carKmh: 23.3,
    ownKmh: 0.1,
    ownDeltaVKmh: 10.7,
    otherDeltaVKmh: 10.5,
    bearingDeg: -176,
    lookGapM: 4.5,
    firstSeenM: 4.5,
    firstSeenKmh: 25.4,
    sincePutBackS: null,
    isAccident: true,
  },
  crowd_target_changed: {
    target: 12,
    people: 40,
    town: "杉並区 高円寺南二丁目",
    residentsPerKm2: 22529,
    daytimePerKm2: 25713,
    clockH: 3,
    dayWeight: 0,
    activity: 0.26,
    raining: false,
    crowdScale: 1.4,
    isLegacy: false,
  },
  street_life_changed: {
    strollerShare: 0.027,
    strollerShareOffStreet: 0.04,
    strollerMax: 3,
    strollers: 1,
    pavementBikeShare: 0.2,
    pavementBikeMax: 4,
    pavementBikes: 1,
    pavementRiders: 1,
    town: "杉並区 高円寺南二丁目",
    clockH: 10.5,
    raining: false,
  },
  traffic_target_changed: {
    target: 9,
    maxCars: 34,
    volume: 0.26,
    clockH: 3,
    heavyPct: 31,
    busPct: 0,
    cars: 14,
  },
  traffic_car_put_back_held: { carId: 8, segId: 479, sM: 4.6, offLaneM: 8.1, playerDistM: 31.3 },
  traffic_kerb_pass: {
    carId: 12,
    riderId: 40,
    segId: 1203,
    action: "pass",
    reason: null,
    gapM: 1,
    shiftM: 0.45,
    capKmh: null,
    crossesCentre: false,
    beside: false,
  },
  traffic_kerb_follow: {
    carId: 12,
    riderId: 40,
    segId: 1203,
    followS: 10,
    reason: "oncoming",
    widthM: 4.3,
  },
  bicycle_target_changed: {
    target: 3,
    bicycles: 1,
    maxCars: 34,
    shape: 1,
    clockH: 8,
    raining: false,
    scale: 1,
  },
  bicycle_spawned: { riderId: 1, carId: 40, segId: 1203, variant: "city", cruiseKmh: 14.6, widthM: 9 },
  bicycle_released: { riderId: 1, segId: 1203, reason: "unseen", distM: 462 },
  bicycle_yield: { riderId: 1, segId: 1203, followedS: 8.1, phase: "end", reason: "passed" },
  bicycle_step_out: { riderId: 1, segId: 1203, phase: "held" },
  autopilot_rider_pass: {
    action: "pass",
    reason: null,
    gapM: 1,
    shiftM: 0.45,
    capKmh: null,
    beside: true,
  },
  side_pass_crossed: {
    riderId: 3,
    gapM: 0.42,
    kmh: 41.5,
    shiftM: 0,
    windowS: 3.1,
    outcome: "offence",
    autopilot: false,
  },
  traffic_car_put_back: {
    carId: 41,
    segId: 479,
    sM: 21.3,
    segLengthM: 22.1,
    offLaneM: 8.1,
    isSeen: false,
    playerDistM: 31.2,
    nextSegId: 480,
    turnDeg: 92.5,
    nextOffM: 1.4,
    sinceGraphS: 64.2,
    sinceShoveS: null,
  },
  violation_cited: { violationId: "x", kind: "signal", by: "patrol", via: "spot", points: 2, totalPoints: 2 },
  violation_noticed: { violationId: "x", kind: "speed", by: "orbis" },
  replay_clip_saved: { violationId: "x", samples: 100 },
  orbis_fired: { siteId: 3, kind: "gantry", lane: 1, speedKmh: 95, limitKmh: 60, violationId: null },
  social_filmed: { kind: "signal", filmers: 2, witnesses: 9 },
  social_post: { postId: 7, kind: "signal", witnesses: 9, reach: 1200 },
  witness_shot: {
    postId: 7,
    account: "a12",
    device: "phone",
    view: "side",
    focalMm: 26,
    aspect: "9:16",
    distanceM: 18,
    probes: 3,
  },
  witness_shot_failed: { postId: 7, error: "Error: x" },
  social_reported: { postId: 7, kind: "signal", reposts: 12000 },
  social_praise: { kind: "crosswalk" },
  social_video_played: { postId: 7, camera: "witness" },
  social_stop_post: { postId: 9, phase: "ticket", reach: 300 },
  patrol_pursuit: { unitKind: "patrol", violationIds: ["x"] },
  patrol_ticket: { unitKind: "patrol", kinds: ["signal"], violationIds: ["x"], totalPoints: 2 },
  patrol_lost: { unitKind: "unmarked", violationIds: ["x"] },
  pursuit_begin: { unitKind: "patrol", article67: false, violationIds: ["x"] },
  pursuit_dangerous_injury: { item: 4, points: 45, violationId: "x" },
  pursuit_unit_hit: { unitKind: "patrol", deliberate: false, speedKmh: 20 },
  pursuit_overlap: { stop: true, story: false },
  pursuit_fleeing: {},
  pursuit_stage: { stage: 2 },
  pursuit_checkpoint: { aheadM: 320 },
  pursuit_end: { end: "stopped", fled: false, stage: 1, records: 1, violationIds: ["x"] },
  pursuit_criminal: { why: "procedure.fled", kinds: ["signal"], violationIds: ["x"] },
  pursuit_identified: { kind: "laterNotice" },
  stop_begin: { end: "stopped", disposal: "blue", safe: true, issues: [], violationIds: ["x"] },
  stop_ticket: { disposal: "blue", kinds: ["signal"], violationIds: ["x"], totalPoints: 2 },
  stop_end: { disposal: "blue" },
  story_begin: { kind: "arrest", panels: 5 },
  fetch_retry: { url: "https://example.org/a.csv", attempt: 2, error: "Error: HTTP 503" },
  cache_hit: { file: ".cache/osm.pbf", ageH: 20 },
  download: { url: "https://example.org/a.zip" },
  source_parsed: { url: "https://example.org/a.csv", rows: 120, kept: 100, skipped: 20 },
  licence_verified: { dataset: "t000001", license: "CC-BY-4.0", note: null },
  poi_dropped_ward_mismatch: { name: "某図書館", stated: "港区", located: "品川区" },
  pois_written: { total: 2000, counts: { library: 200 }, wards: { 千代田区: 80 } },
  areas_written: { towns: 3100 },
  areas_daytime_joined: {
    towns: 3141,
    joined: 3125,
    missing: 5,
    unmatched: 11,
    missingNames: ["108 木場4丁目"],
    unmatchedNames: ["101 三崎町1丁目"],
  },
  geoid_written: { points: 400, minM: 36.1, maxM: 37.2 },
  jartic_download: { month: "202609", link: "https://example.org/jartic.zip" },
  jartic_parsed: {
    counts: { "1": 10 },
    skipped: { "113": { variable: 3 } },
    closureSkipped: { area: 1 },
    tiles: 900,
  },
  jartic_closure_skipped: {
    reason: "area",
    key: "k1",
    code: "1",
    areaKm2: 317.2,
    maxKm2: 5,
    vertices: 400,
    at: [139.65, 35.64],
  },
  osm_parsed: {
    police: 102,
    orbis: 25,
    centres: ["府中"],
    signals: 15000,
    named: 3000,
    footbridges: 400,
    stairs: 800,
    turnlanes: 2000,
  },
  signal_tags_counted: {
    extract: "2026-10-03T20:20:50Z",
    nodes: 37000,
    byKind: { "signal/atJunction": 13000 },
    byTag: { "button_operated=yes": 588 },
    midBlock: { nodes: 400 },
  },
  osm_layer_unchanged: { layer: "junctions", tiles: 380 },
  osm_road_lanes: {
    ways: 40000,
    tiles: 120,
    lanes: 30000,
    forwardBackward: 5000,
    width: 3000,
    oneway: 12000,
  },
  police_written: { stations: 102, orbis: 25, bySource: { osm: 25 } },
  osm_loaded: { bytes: 400_000_000 },
  ways_read: { roads: 1000, dests: 300, nodes: 90000 },
  places_located: { placed: 300, stations: 120, missing: ["某"], via: { 新宿: "signal" } },
  guide_signs_written: { tiles: 900, roads: 1000, dests: 300, places: 300, chars: 2400 },
  plateau_root_written: {
    file: "public/data/plateau/tileset.json",
    sources: ["13", "14", "11", "12"],
    gates: { "14": 33, "11": 58, "12": 6 },
    bytes: 2047,
  },
  plateau_root_checked: {
    code: "14",
    name: "神奈川県",
    url: "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/14-bldg-lod1-latest/tileset.json",
    status: 200,
    cors: "*",
    geometricError: 50000,
    regionDeg: [138.9743, 35.1678, 139.8356, 35.6724],
    children: 33,
    codes: ["14100", "14130"],
    problems: [],
    ok: true,
  },
  sign_law_table_written: {
    file: "assets/signs/law-table.json",
    revision: "335M50004002003_20260901_508M60000802003",
    signs: 237,
  },
  sign_mounts_written: { file: ".qa/signs/mounts.json", plates: 30 },
  sign_registry_written: {
    files: ["assets/signs/registry.json", "assets/signs/catalog.json", "assets/signs/game.json"],
    signs: 244,
    drawn: 155,
    lanes: 141,
  },
  signal_heads_written: { file: "assets/signals/heads.json", heads: 5 },
  sign_lanes_unrendered: { lanes: "l-t-t-t-t-t-t-r", count: 8 },
  sign_aux_undrawn: { sign: "502", lines: ["7:30-9", "土・日・休日を除く"] },
  sign_faces_unmounted: { faces: 2, posts: 120 },
  sign_mounts_resolved: { posts: 120, double: 4, shared: 9, faces: 150 },
  sign_columns_hidden: { single: 3, doubleFirst: 0, doubleSecond: 2, doubleWhole: 0, posts: 120 },
  sign_member_unloaded: { role: "boardPost", glb: "guide_signs", node: "GuidePost" },
  sign_face_pool_ready: { pool: "small", size: 256, layers: 112, backend: "webgpu", mb: 39.1 },
  sign_face_upload_fallback: { pool: "plates", reason: "backend.device is missing" },
  sign_face_layers_short: { pool: "small", wanted: 130, capacity: 111 },
  sign_face_load_failed: { pool: "large", key: "327-4", error: "TypeError: Failed to fetch" },
  sign_faces_built: { pool: "plates", artworks: 41, meshes: 14, instances: 3252 },
  osm_read: { nodes: 1, ways: 2, relations: 3, coords: 4 },
  destinations_written: {
    file: "public/data/destinations.json",
    items: 4183,
    counts: { station: 490 },
    featured: [],
    movedIntoWards: 3,
    brandQids: [],
    durationS: 40,
    rssMb: 900,
  },
  moved_into_wards: { list: ["葛西臨海公園"] },
  water_stations: { all: 200, levelStations: 120, wards: 60 },
  station_page_unreadable: { code: "101", name: "某橋" },
  levels_missing: { day: "20261001" },
  water_levels_written: { file: "public/data/water-levels.json", gauges: 60, tidal: 12, bay: { tp: 0.1 } },
  traffic_volume_written: {
    file: "src/world/trafficVolumeTable.ts",
    sections: 76,
    sections12h: 41,
    peakHour: 17,
    minVolume: 0.26,
    minVolumeMixed12h: 0.05,
  },
  bicycle_volume_written: {
    file: "src/world/bicycleVolumeTable.ts",
    intersections: 91,
    stations: 52,
    wholeDisagrees: ["703", "712", "807", "818", "4001"],
    carInflowDisagrees: ["509", "6001"],
    sections: 11,
    fourWheel12h: 4215630,
    motorbike12h: 266703,
    roadwayBicycle12h: 95315,
    pavementBicycle12h: 288734,
    roadwayPerCarPct: 2.26,
    roadwaySharePct: 24.8,
    sectionRoadwayPerCarPct: 6.95,
    bicycleTracks: 2,
    bicycleTrack12h: 7540,
  },
  bus_hours_counted: {
    feedVersion: "20261202_030911",
    sha256: "c6885c87824e38b7e49f7214fcf77f6e0129736ece11b19fee41e839d51ed479",
    services: 20,
    trips: 15046,
    firstDeparture: "05:02",
    lastArrival: "23:39",
    starts: Array(24).fill(0),
    running: Array(24).fill(0),
  },
  crowd_hour_sampled: {
    phase: "night",
    elapsedS: 3,
    clock: "21:33",
    target: 17,
    people: 21,
    town: "中央区 銀座四丁目",
    density: 1695,
    dayDensity: 116142,
    crowdScale: 1.4,
    raining: false,
    strollers: 0,
    strollersOffStreet: 0,
    offStreet: 2,
    strollerShare: 0,
    strollerShareOffStreet: 0,
    pavementBikes: 0,
    pavementRiders: 0,
    pavementRidersOn81: 0,
    on81: 3,
    pavementBikeShare: 0.159,
    pavementBikeMax: 2,
  },
  toei_bus_gtfs_read: {
    feedVersion: "20261203_030901",
    sha256: "094f11edbbbd2e51961473cf8c8122e25bd16ae3f98067a5ba39521d95ceaa1d",
    trips: 58983,
    tripsWithoutShape: 86,
    shapes: 748,
    shapesOutside: 67,
    tripsOutside: 3000,
    stopTimes: 1110349,
  },
  toei_bus_data_written: {
    feedVersion: "20261203_030901",
    patterns: 681,
    profiles: 7600,
    trips: 55000,
    poles: 3500,
    routes: 120,
    services: 60,
    stopsFar: 5,
    stretchesTooFast: 0,
    bytes: { "meta.json": 400, "network.json": 900000, "timetable.json": 700000 },
    gzipBytes: { "meta.json": 300, "network.json": 300000, "timetable.json": 150000 },
  },
  toei_bus_stop_far: { patternId: "08501-1", stopId: "0636-06", stopIndex: 4, distM: 62.5 },
  transit_source_changed: {
    source: "live",
    reason: "feed_fresh",
    buses: 640,
    joined: 630,
    byPattern: 10,
    dropped: 4,
    stale: 42,
    feedAgeS: 31,
    clockH: 9,
  },
  transit_feed_mismatch: { buses: 686, joined: 300, byPattern: 20, dropped: 330, stale: 36, share: 0.508 },
  transit_calendar_expired: { ymd: 20291204, calendarEnd: 20291203 },
  transit_clock_jump: { kind: "hour_turn", fromH: 8, toH: 9, leapS: 3600, kept: 5, detached: 1 },
  transit_data_loaded: { feedVersion: "20261204_030818", patterns: 691, profiles: 8367, services: 60 },
  transit_data_failed: { error: "Error: network.json: HTTP 404" },
  transit_bus_appeared: {
    busId: "b3",
    tripId: "08501-1-09-170-0756",
    patternId: "08501-1",
    source: "timetable",
    phase: "running",
    m: 1840,
    backM: 40,
    distM: 212,
  },
  transit_bus_left: {
    busId: "b3",
    tripId: "08501-1-09-170-0756",
    reason: "out_of_sight",
    distM: 470,
    stops: 2,
  },
  transit_bus_stop: {
    busId: "b3",
    stopId: "0636-06",
    stopIndex: 7,
    kind: "stop",
    dwellS: 13.4,
    holdS: 21.5,
    yieldS: 0,
    errM: -84,
    doorOffM: 0.18,
    shiftM: 2.1,
    kerbGapM: 0.41,
    queued: false,
  },
  transit_route_lost: { busId: "b3", patternId: "08501-1", atM: 4015, segId: 812, loop: false },
  transit_buses_checked: {
    phases: ["preset", "clock", "live"],
    checks: 11,
    failed: [],
    out: ".qa/transit-buses/result.json",
    seconds: 540,
  },
  transit_route_bridged: { busId: "b3", patternId: "08501-1", atM: 2210, landM: 2290, pathM: 104, steps: 3 },
  transit_route_cover: { streets: 2140, onRoute: 312, shapes: 96, edges: 1830 },
  toei_bus_too_fast: {
    patternId: "04001-3",
    fromStopId: "2364-01",
    toStopId: "2365-01",
    stopIndex: 12,
    gapM: 3894,
    scheduledS: 120,
    speedKmh: 77.9,
    trips: 40,
  },
  toei_bus_route_matched: {
    patterns: 691,
    clock: "weekday-08",
    outwardEnds: { terminus: 120, edge: 1300, lost: 30, stalled: 0 },
    matchedShare: 0.947,
    windows: 2400,
    windowsUnmeasured: 12,
    measuredM: 3_200_000,
    matchedM: 3_050_000,
    bridgedM: 20_000,
    coveredShare: 0.959,
    verdict: "pass",
    byClassM: { "no-street": 40_000, "road-not-followed": 60_000 },
    lost: 310,
    bridges: 1200,
    exitP50Us: 40,
    exitP99Us: 600,
    out: ".qa/toei-bus-match/result.json",
    seconds: 600,
  },
  traffic_hour_sampled: {
    phase: "jump3",
    elapsedS: 3,
    clock: "03:03",
    cars: 9,
    adopted: 2,
    target: 9,
    kinds: { car: 6, truck10t: 1, bus: 1, truck8t: 1, motorbike: 1, taxi: 1 },
  },
  expressway_tile_failed: { key: "14552-6451", error: "Error: HTTP 404" },
  expressway_tile_run_mismatch: { key: "14552-6453", run: "24402611" },
  expressway_decks_built: {
    chunks: 40,
    built: 12,
    dropped: 3,
    colliders: 9,
    collidersBuilt: 4,
    collidersDropped: 1,
    cpuMs: 30.5,
    maxSliceMs: 3.9,
    sliceP50Ms: 1.2,
    sliceP90Ms: 3.1,
    bodyMsMax: 0.8,
    durationMs: 420,
  },
  expressway_osm_read: { ways: 13000, universeWays: 1900, nodes: 110000, junctions: 900 },
  expressway_planned: {
    chains: 700,
    runs: 600,
    wanted: 20,
    needed: 35,
    crossings: 300,
    belowRuns: 40,
    belowDeferred: 12,
    untiedStations: 30,
    untiedStationsNeeded: 2,
  },
  expressway_feet_cut: { cut: 5, merged: 1, along: 1, kept: 0, deferred: 1, runs: 31, needed: 31 },
  expressway_extract_checked: {
    timestamp: "2026-10-03T20:20:50Z",
    expected: "2026-10-03T20:20:50Z",
    sha256: "0".repeat(64),
    pinned: true,
    accepted: false,
    decisions: "all",
  },
  expressway_extract_pinned: {
    file: ".cache/osm/kanto-20261003T202050Z.osm.pbf",
    timestamp: "2026-10-03T20:20:50Z",
    sha256: "0".repeat(64),
  },
  expressway_scope_chosen: { main: 86, ramps: 263, belowRuns: 18, prunedBelow: true },
  expressway_outside_ground_measured: {
    dir: ".cache/expressway-area/r1-pruned-cut",
    out: ".qa/expressway/outside-ground-r1-pruned-cut.json",
    outsideKm: 110.2,
    dem5aKm: 108.1,
    dem10bKm: 2.1,
    uncachedKm: 0,
    noPlateauKm: 12.4,
  },
  expressway_district_sizes_measured: {
    dir: ".cache/expressway-area/r1-pruned-cut",
    out: ".qa/expressway/district-sizes-r1-pruned-cut.json",
    stages: [{ districts: "central", tiles: 60, gzipBytes: 620000, maxGzipBytes: 60872 }],
  },
  expressway_reports_gzip_unlike: {
    a: "p7c9-pruned",
    b: "r1-pruned-cut",
    aEnv: null,
    bEnv: "v24.22.2 zlib 1.3.1",
    rows: 12,
  },
  expressway_budget_over: {
    label: "r9",
    totalGzipMaxBytes: 1600000,
    tileGzipMaxBytes: 72000,
    totalGzipBytes: 1700000,
    maxTileGzipBytes: 61700,
    maxTile: "14553-6451",
    ok: false,
  },
  expressway_end_wall_built: {
    chunk: "45068170:0",
    end: "end",
    widthM: 8.1,
    heightM: 1.45,
    loweredM: 2.1,
    noneM: 0.4,
    boxes: 12,
    yieldedM: 0.2,
    yieldTo: ["756785283"],
    yieldPastDzM: 0.134,
    yieldFootDzM: 0.152,
  },
  expressway_end_wall_skipped: { chunk: "224864773:1", end: "end", reason: "hidden" },
  expressway_end_walls_probed: {
    dir: "public/data/expressway",
    out: ".qa/expressway/end-walls-expressway.json",
    walls: 7,
    wallMisses: 0,
    poking: 0,
    pokingLevel: 0,
    readsPart: 0,
    pokingOffEndWalls: 0,
    pokingRaw: 2,
    deepPoints: 0,
    uncountedFarthestEndM: 0.45,
    openM: 0,
    lowered: 1,
    covered: 0,
    hidden: 0,
    tunnel: 0,
    hiddenMisses: 0,
    onwardsBoxed: 0,
    onwardsSeen: 0,
    onwardOverWidth: 0,
    mouths: 0,
    mouthsBroken: 0,
  },
  expressway_ends_counted: {
    dir: "public/data/expressway",
    out: ".qa/expressway/ends-expressway.json",
    districts: null,
    walls: 7,
    mainOpen: 3,
    mainOpenByStructure: { viaduct: 0, embankment: 2, cut: 1, tunnel: 0 },
    mainPortal: 4,
    mainGround: 1,
    rampOpen: 0,
    rampPortal: 0,
    withJunctionChild: 0,
    tunnel: 0,
    missing: [],
    extra: [],
    asBuiltDiffer: [],
  },
  expressway_districts_picked: { districts: ["central"], runs: 300, chunks: 1600 },
  expressway_districts_compared: { written: 690, mismatched: 0, mismatchedIds: [] },
  expressway_scope_probed: {
    out: ".qa/expressway/scope-probe-pruned-keep.json",
    below: "pruned",
    runBorders: "keep",
    mainRuns: 86,
    rampRuns: 290,
    cuts: 12,
    cutShippedKm: 19.8,
    operatorRefCuts: 0,
    sandwichedKm: 1.2,
    addedRamps: 27,
    addedRampKm: 14.5,
    lostRamps: 0,
    droppedRamps: 25,
    droppedWithFoot: 0,
    danglingV2: 0,
    mixedRuns: 3,
    missingRefs: ["E1", "K1"],
    boxBorderRuns: ["156344609", "28127113"],
  },
  expressway_objective_chosen: {
    objective: "v2",
    gradeChange: 1,
    reachM: 150,
    reachBelowM: 300,
    targetScale: 1,
  },
  expressway_report_written: {
    file: ".qa/expressway/ship.report.json",
    plannedRuns: 349,
    writtenRuns: 300,
    closedRuns: 49,
    unconverged: 0,
    retried: 0,
    bytes: 20000,
  },
  expressway_reports_compared: {
    a: "ship-before",
    b: "ship-after",
    fields: 180,
    changed: 12,
    added: 1,
    removed: 0,
    runsAdded: 2,
    runsRemoved: 0,
    blocksChanged: 3,
    blocksAdded: 0,
    blocksRemoved: 0,
  },
  expressway_ramps_shifted: { maxM: 3, chains: 52, dropped: ["c123"] },
  expressway_overlap_shapes: {
    label: "p4-base-pruned",
    byKind: { "parallel-ramp": { joinedFromSame: { pairs: 56, stations: 666 } } },
    joinedStations: 757,
    tracked: { base: "p4-base-pruned", pairs: 56, stillNotAllowed: 25 },
  },
  expressway_blocks_planned: {
    quietFactor: 1.5,
    quietMinM: 300,
    anchors: 60,
    pieces: 890,
    blocks: 260,
    neededBlocks: 40,
    routeGroups: 30,
    neededRuns: 330,
  },
  expressway_heights_compared: {
    a: ".cache/expressway-area/ship-pruned-joint",
    b: ".cache/expressway-area/ship-pruned-k1.5",
    runs: 267,
    onlyA: 0,
    onlyB: 1,
    all: { stations: 40000, p50: 0.001, p90: 0.02, p99: 0.3, max: 1.2 },
    nearAnchors: { stations: 3000, p50: 0.01, p90: 0.1, p99: 0.5, max: 1.2 },
    elsewhere: { stations: 37000, p50: 0.001, p90: 0.01, p99: 0.2, max: 0.9 },
    top: [{ run: "24402611", maxDzM: 1.2, s: 2210.5, nearAnchor: true }],
  },
  expressway_ledger_read: {
    file: "public/data/expressway/ledger.json",
    cases: 90,
    allowed: 87,
    notAllowed: 0,
  },
  expressway_ledger_updated: {
    dir: "public/data/expressway",
    seed: null,
    cases: 90,
    added: 0,
    unchanged: 90,
    reopened: 0,
    statuses: { new: 0, accepted: 85, open: 5, wontfix: 0, gone: 0 },
    byRule: 30,
    seamProbes: 3646,
    boreOpenings: { opened: 0, noPartner: 0, sideMismatch: 0, wallRays: 0, wallHits: 0 },
    budget: true,
    bytes: 60000,
    reallowed: 0,
  },
  expressway_chunks_compared: {
    a: "/tmp/default-v5",
    b: "public/data/expressway",
    chunksA: 268,
    chunksB: 268,
    same: 268,
    differ: 0,
    onlyA: 0,
    onlyB: 0,
    differIds: [],
    onlyAIds: [],
    onlyBIds: [],
  },
  expressway_terrain_probed: {
    dir: "p7b-default",
    chunks: 64,
    structures: { embankment: 33, cut: 12, viaduct: 19 },
    points: 182000,
    terrainOut: 0,
    drawnOut: 0,
    colliderOut: 0,
    streetOut: 0,
    endTerrainOut: 12,
    endStreetOut: 0,
    maxOverM: 0,
    streetMaxOverM: 0,
    terrainChunks: [],
    streetChunks: [
      {
        chunk: "5213324:1",
        structure: "embankment",
        points: 3,
        maxOverM: 0.12,
        s: 812.4,
        lat: 35.64,
        lon: 139.75,
      },
    ],
    endChunks: [
      {
        chunk: "4848755:0",
        structure: "embankment",
        points: 12,
        maxOverM: 0.38,
        s: 1,
        lat: 35.63,
        lon: 139.78,
      },
    ],
    wallTopOut: 0,
    wallFootOut: 0,
    wallMaxOverM: 0,
    wallChunks: [],
    streetCrossings: { cut: 7, under: 5, end: 4, along: 9 },
    wideCuts: 1,
    streetCuts: [
      {
        chunk: "405795846:0",
        s: 145.6,
        widthM: 16,
        angleDeg: 89,
        overGroundM: -0.15,
        tunnel: true,
        lat: 35.63,
        lon: 139.78,
      },
    ],
    streetsUnder: [],
    streetTiles: 30,
    durationMs: 5200,
  },
  expressway_feet_probed: {
    dir: "p7c2-gen1",
    feet: 11,
    groundRunFeet: 6,
    skippedForMissingTiles: 0,
    joined: { atGrade: 1, street: 8, inside: 1, unattached: 1 },
    violations: 1,
    violating: [{ run: "45068171", end: "end", rule: "beside-deck", out: -2.53, left: -7.02 }],
    unattachedFeet: [{ run: "203832842", end: "end" }],
    maxLegDeg: 45,
    steepFeet: [{ run: "861095931", end: "start", deg: 52, legM: 12.3, streetWidthM: 25 }],
    durationMs: 900,
  },
  expressway_lanes_probed: {
    dir: "public/data/expressway",
    places: 1,
    max: 8,
    skippedForMissingTiles: 0,
    list: [{ chunk: "4848755:0", s0: 36.5, s1: 87.1, lengthM: 50, streetM: 4.3, nearestM: 0 }],
    durationMs: 900,
  },
  expressway_hole_lanes_measured: {
    dir: "public/data/expressway",
    runs: 1,
    lanes: 14,
    longestM: 68,
    skippedForMissingTiles: 0,
    byRun: [{ run: "737538573", lanes: 14, longestM: 68 }],
  },
  street_same_road_measured: {
    dir: "public/data/expressway",
    skippedForMissingTiles: 0,
    lines: 2,
    alphaM: 63,
    extendedM: 1.3,
    piecesLeft: 1,
    leftInBandNotFoot: 0,
    leftAtFoot: 1,
    byClass: { "1": 1, "2": 1 },
    byThrough: { "dead-end": 2 },
    byEnds: { "line-end/site-end": 2 },
    wholeAlong: 1,
    partAlong: 1,
    fragmentsMismatch: 0,
    islands: 0,
    keptByVerdict: { partial: 1 },
  },
  street_same_road_islands_counted: {
    dir: "r1b-pruned-cut-central",
    missingTiles: 0,
    windows: 121,
    edge: { count: 448, lengthM: 671442 },
    inside: { count: 655, lengthM: 358255 },
    insideClass0Only: { count: 240, lengthM: 39026 },
    madeByRule: { count: 1, lengthM: 123 },
    madeByRuleAt: ["35.63715,139.71841"],
  },
  street_same_road_stability_measured: {
    dir: "public/data/expressway",
    missingTiles: 0,
    windows: 120,
    lines: 18,
    alphaLines: 1,
    differOutsideBand: 0,
    alphaDifferOutsideBand: 0,
    differInBandOnly: 0,
  },
  street_bands_measured: {
    dir: "public/data/expressway",
    groups: 14,
    siteChunks: 49,
    skippedChunksForMissingTiles: 0,
    groupsWithoutRegulations: 0,
    segments: 18,
    totalLengthM: 512,
    byClass: { clear: 2, A: 8, "A'": 0, B1: 5, B2: 0, B3: 0, C: 3 },
    lengthByClass: { clear: 33, A: 187, "A'": 0, B1: 134, B2: 0, B3: 0, C: 158 },
    fewerLanes: 3,
    widened: 5,
    edgeOnPavement: 0,
    jumps: 15,
    jumpsGrown: 8,
    jumpMostBeforeM: 9.53,
    jumpMostAfterM: 8.21,
    withPavement: 10,
    footNear: 1,
    piersOverLanes: 34,
    twoNodes: 1903,
    twoNodesWithStop: 6,
    twoNodesWithCrossing: 0,
    twoNodesWithSignal: 27,
    durationMs: 4091,
  },
  expressway_reports_unlike: { a: "ship/pruned/2026-10-03T20:20:50Z", b: "ship/all/2026-10-03T20:20:50Z" },
  expressway_dem_ready: { tiles: 12, fetched: 0 },
  expressway_objects_read: { roads: 400, rails: 12 },
  expressway_solved: {
    components: 1,
    largestRuns: 54,
    largestVariables: 3290,
    solves: 5,
    iterations: 249,
    qpMs: 3548,
    unconverged: 0,
    retried: 0,
    durationS: 6.4,
  },
  expressway_diagnostic: {
    run: "24039738",
    kind: "vertical_fallback",
    detail: "specialGrade V60",
    allowed: true,
  },
  expressway_signs_placed: { chunks: 12, boards: 9, plates: 4, gantries: 6, girders: 0, barriers: 7 },
  expressway_signs_failed: { error: "guide_signs.glb: 404" },
  entrance_board_placed: { run: "207111988", kind: "104", before: 150, sightClear: true },
  entrance_board_unplaced: { run: "207111988", kind: "104", reason: "street_turns_or_ends" },
  expressway_sign_invalid: { chunk: "24402611:7", id: "110-B", s: 2202.4 },
  expressway_signs_planned: { signs: 18, byId: { "110-B": 2, "323": 3 }, entrances: 1, unplaced: 0 },
  expressway_sign_unplaced: { run: "24402611", id: "110-B", reason: "no_free_distance" },
  expressway_structure_missing: { landmarkId: "rainbow_bridge", hasEntry: true },
  expressway_structure_built: {
    deck: "rainbow_bridge:upper:forward",
    run: "4848762",
    osmM: 1.621,
    planM: 0.0064,
    zM: 0.0032,
  },
  expressway_written: {
    range: "hamazakibashi,rainbow",
    tiles: 2,
    runs: 20,
    chunks: 40,
    stations: 3000,
    bytes: 200000,
    diagnostics: 3,
    unsolved: 0,
    closedMain: 0,
    closedRamps: 0,
    durationS: 60,
  },
  debug_camera_placed: { lat: 35.68043, lon: 139.76424, fovDeg: 50, isGroundReady: true },
  debug_bicycle_placed: {
    bicycleId: "city",
    variant: "city",
    lat: 35.7004,
    lon: 139.6512,
    headingDeg: 90,
    crankDeg: 0,
    isFootDown: false,
    isLit: false,
  },
  debug_target_missing: { kind: "landmark", targetId: "tokyo_towr" },
  views_session_loaded: { viewTable: "signals", start: "35.68043,139.76424", views: 3, loadS: 42.5 },
  views_shot: {
    viewTable: "signals",
    viewId: "marunouchi-arrow-driver-30",
    file: ".qa/views/signals/round-01/marunouchi-arrow-driver-30.jpg",
    targetId: "812",
    isInView: true,
    offCentre: 0.02,
  },
  views_shot_failed: { viewTable: "signals", viewId: "far-junction", error: "no signal near the start" },
  views_done: { viewTable: "signals", round: 1, shots: 3, failed: 0, outDir: ".qa/views/signals/round-01" },
  guide_boards_dumped: { place: "marunouchi", plans: 48, durationMs: 17440 },
  guide_boards_no_baseline: { place: "hibiya", against: "before" },
  guide_boards_compared: { label: "after", against: "before", changed: 0 },
  review_round_checked: {
    viewTable: "signals",
    round: 3,
    newBlocking: 0,
    gone: 2,
    openCritical: 0,
    verdict: "converged",
    reason: "2 rounds without a new Critical/Warning",
  },
};

/** What the logger wrote while `fn` ran, oldest first. */
function captured(fn: () => void): LogEntry[] {
  const lines: LogEntry[] = [];
  setLogSink((_level, line) => lines.push(JSON.parse(line) as LogEntry));
  try {
    fn();
  } finally {
    setLogSink(() => {});
  }
  return lines;
}

describe("the event registry (logEvents.ts)", () => {
  const names = Object.keys(LOG_EVENTS) as LogEventName[];

  it("has a sample for every event that its schema accepts", () => {
    expect(Object.keys(SAMPLES).toSorted()).toEqual(names.toSorted());
    for (const name of names) {
      const parsed = LOG_EVENTS[name].fields.safeParse(SAMPLES[name]);
      expect(parsed.success, `${name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
    }
  });

  it("names events in snake_case and fields in camelCase, never with a line's own keys", () => {
    for (const name of names) {
      expect(name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
      for (const field of Object.keys(LOG_EVENTS[name].fields.shape)) {
        expect(field, `${name}.${field}`).toMatch(/^[a-z][a-zA-Z0-9]*$/);
        expect(BASE_KEYS as readonly string[], `${name}.${field}`).not.toContain(field);
      }
    }
  });

  it("writes lines that parse as base keys plus the event's fields", () => {
    const lines = captured(() => {
      for (const name of names) {
        const level = LOG_EVENTS[name].level;
        const write = level === "info" ? log : level === "warn" ? warn : error;
        (write as (e: string, f: object, s?: object) => void)(name, SAMPLES[name], newSpan("test"));
      }
    });
    expect(lines.map((l) => l.event)).toEqual(names);
    for (const line of lines) {
      const parsed = entrySchema(line.event as LogEventName).safeParse(line);
      expect(parsed.success, `${line.event}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(line.traceId).toBe(traceId);
    }
  });
});

describe("the logger (log.ts)", () => {
  beforeEach(() => setLogValidation("all"));
  afterEach(() => setLogValidation("all"));

  it("takes only registered events with their own fields, at their own level (typecheck)", () => {
    const lines = captured(() => {
      // @ts-expect-error: not an event in logEvents.ts
      log("no_such_event", {});
      // @ts-expect-error: a field the event does not have (the old `kmh`)
      log("accident", { kind: "car", speedKmh: 30, kmh: 30 });
      // @ts-expect-error: a required field left out
      log("accident", { kind: "car" });
      // @ts-expect-error: a field of the wrong type
      log("accident", { kind: "car", speedKmh: "30" });
      // @ts-expect-error: a warn event written with log()
      log("road_tile_failed", { key: "k", error: "e" });
      // @ts-expect-error: an info event written with warn()
      warn("accident", { kind: "car", speedKmh: 30 });
    });
    // At run time each of them is still written, and reported once.
    const invalid = lines.filter((l) => l.event === "log_schema_invalid");
    expect(invalid.map((l) => l.invalidEvent)).toEqual([
      "no_such_event",
      "accident",
      "accident",
      "accident",
      "road_tile_failed",
      "accident",
    ]);
    expect(JSON.stringify(invalid[0].issues)).toContain("unknown event");
    expect(JSON.stringify(invalid[1].issues)).toContain("kmh");
    expect(JSON.stringify(invalid[2].issues)).toContain("speedKmh");
    expect(JSON.stringify(invalid[4].issues)).toContain("warn event");
  });

  it("reports an invalid line with the span of the line, and never throws", () => {
    const span = newSpan("warp");
    const lines = captured(() => {
      expect(() => log("warp_landed", { to: 3 } as never, span)).not.toThrow();
    });
    const report = lines.find((l) => l.event === "log_schema_invalid");
    expect(report?.level).toBe("warn");
    expect(report?.spanId).toBe(span.spanId);
    expect(report?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "to" }),
        expect.objectContaining({ path: "durationMs" }),
      ]),
    );
  });

  it("checks only the first line of each event in production mode", () => {
    setLogValidation("first");
    const lines = captured(() => {
      log("accident", { kind: "car", speedKmh: 30, otherKind: "vehicle" });
      log("accident", { kind: "car" } as never);
      log("pursuit_stage", {} as never);
    });
    expect(lines.filter((l) => l.event === "log_schema_invalid").map((l) => l.invalidEvent)).toEqual([
      "pursuit_stage",
    ]);
  });

  it("uses the page's session as the trace, so a saved violation finds its lines", () => {
    expect(SESSION).toBe(traceId);
  });
});

describe("spans", () => {
  it("number new spans within the trace and keep their parent", () => {
    const parent = newSpan("pursuit");
    const child = newSpan("stop", parent);
    expect(parent.spanId).toMatch(/^pursuit-\d+$/);
    expect(child).toEqual({ spanId: expect.stringMatching(/^stop-\d+$/), parentId: parent.spanId });
    expect(spanOf("post", 7, parent)).toEqual({ spanId: "post-7", parentId: parent.spanId });
  });

  it("follow a violation through its notice, the post, the shot and a pursuit (recentLogs.chain)", () => {
    recentLogs.clear();
    const law = new TrafficLaw();
    const record = law.commit(VIOLATIONS.signal, 1000, 0);
    if (!record?.id) throw new Error("commit gives an id");
    const vio = violationSpan(record);
    expect(vio).toEqual({ spanId: `vio-${record.id}` });
    const post = { id: 41, record } as unknown as SocialPost;
    const unrelated = newSpan("warp");
    captured(() => {
      log(
        "violation_booked",
        {
          violationId: record.id ?? "",
          kind: record.kind,
          status: record.status,
          points: 2,
          totalPoints: 0,
          speedKmh: 40,
        },
        vio,
      );
      log("warp_start", { to: "渋谷", lat: 35.6, lon: 139.7 }, unrelated);
      log("social_post", { postId: post.id, kind: record.kind, witnesses: 3, reach: 100 }, postSpan(post));
      log(
        "witness_shot",
        {
          postId: post.id,
          account: "a",
          device: "phone",
          view: "side",
          focalMm: 26,
          aspect: "9:16",
          distanceM: 9,
          probes: 1,
        },
        postSpan(post),
      );
      const pursuit = newSpan("pursuit", vio);
      log(
        "pursuit_begin",
        { unitKind: "patrol", article67: false, violationIds: [record.id ?? ""] },
        pursuit,
      );
      log(
        "stop_begin",
        { end: "stopped", disposal: "blue", safe: true, issues: [], violationIds: [] },
        newSpan("stop", pursuit),
      );
      law.cite(record, "patrol");
    });
    const chain = recentLogs.chain(vio?.spanId ?? "");
    expect(chain.map((e) => e.event)).toEqual([
      "violation_booked",
      "social_post",
      "witness_shot",
      "pursuit_begin",
      "stop_begin",
      "violation_cited",
    ]);
    expect(chain.find((e) => e.event === "witness_shot")?.parentId).toBe(vio?.spanId);
    expect(chain.find((e) => e.event === "violation_cited")).toMatchObject({
      violationId: record.id,
      by: "patrol",
      via: "spot",
    });
  });
});

/** A line at 2026-10-05 00:00:<n>Z. */
const entry = (n: number, event = "accident", spanId?: string): LogEntry => ({
  ts: new Date(Date.UTC(2026, 9, 5, 0, 0, n)).toISOString(),
  level: "info",
  event,
  traceId: "t",
  build: "b",
  ...(spanId ? { spanId } : {}),
  n,
});

describe("the ring of recent lines (LogRing)", () => {
  it("keeps only the last `capacity` lines, oldest first", () => {
    const ring = new LogRing(3);
    for (let n = 1; n <= 5; n++) ring.push(entry(n));
    expect(ring.size).toBe(3);
    expect(ring.all().map((e) => e.n)).toEqual([3, 4, 5]);
    ring.clear();
    expect(ring.all()).toEqual([]);
  });

  it("filters by event (name, list or pattern), span, time and a limit, and writes JSON lines", () => {
    const ring = new LogRing(10);
    ring.push(entry(1, "pursuit_begin", "pursuit-1"));
    ring.push(entry(2, "pursuit_stage", "pursuit-1"));
    ring.push(entry(3, "warp_start", "warp-2"));
    ring.push(entry(4, "pursuit_end", "pursuit-1"));
    expect(ring.query({ event: "warp_start" }).map((e) => e.n)).toEqual([3]);
    expect(ring.query({ event: /^pursuit_/ }).map((e) => e.n)).toEqual([1, 2, 4]);
    expect(ring.query({ event: ["pursuit_begin", "warp_start"] }).map((e) => e.n)).toEqual([1, 3]);
    expect(ring.query({ spanId: "pursuit-1", limit: 2 }).map((e) => e.n)).toEqual([2, 4]);
    expect(ring.query({ since: entry(3).ts }).map((e) => e.n)).toEqual([3, 4]);
    const lines = ring.jsonl(ring.query({ spanId: "warp-2" })).split("\n");
    expect(lines.map((l) => (JSON.parse(l) as LogEntry).event)).toEqual(["warp_start"]);
  });
});

// ---------- the sources ----------

// Comments out (a `console.log` in a doc comment is not a call).
const FILES = sourceFiles("src", "scripts");

describe("the call sites (src/ and scripts/)", () => {
  it("write through the logger, not console.* (only the logger's own sink may)", () => {
    const ALLOWED = new Set(["src/log.ts"]);
    const offenders = FILES.filter(
      (f) => !ALLOWED.has(f.path) && /\bconsole\.(log|info|warn|error|debug)\b/.test(f.code),
    ).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("name only registered events in log() / warn() / error()", () => {
    const known = new Set(Object.keys(LOG_EVENTS));
    const unknown: string[] = [];
    for (const f of FILES) {
      for (const m of f.code.matchAll(/(?<![\w.])(log|warn|error|logError)\(\s*"([^"]+)"/g))
        if (!known.has(m[2])) unknown.push(`${f.path}: ${m[2]}`);
    }
    expect(unknown).toEqual([]);
  });

  it("do not keep a logger of their own (a local `const log = (event, …) =>`)", () => {
    const local = FILES.filter((f) => /\bconst (log|warn)\s*=\s*\(\s*event\b/.test(f.code)).map(
      (f) => f.path,
    );
    expect(local).toEqual([]);
  });
});
