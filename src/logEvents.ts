import { z } from "zod";

/**
 * Every structured log event the game and the build scripts write, one zod schema per event name
 * (knowledge/logging.md). log.ts types its log()/warn()/error() by this table and checks the fields
 * against it at run time, so a line in the console always has the shape written here.
 *
 * Conventions (the registry test checks the mechanical ones):
 * - event names are snake_case, `<subject>_<what happened>` (`pursuit_stage`, `road_tile_failed`);
 *   one name means one shape: no `event` sub-field that would overwrite the line's own `event`.
 * - fields are camelCase; a quantity carries its unit as a suffix: `Ms` `S` `H` (time), `M` `Km`
 *   (distance), `Kmh` (speed), `Km2`, `Deg`, `Mm` (focal length), `Mb`, `Yen`. Counts are plain
 *   plural nouns (`segments`, `lamps`), ids end in `Id` / `Ids`, a failure's message is `error`.
 * - the line's own keys (ts, level, event, traceId, spanId, parentId) are never event fields.
 *
 * Why not z.enum for kinds (violation kind, unit kind…): the schemas would have to import the game
 * modules that define them (the renderer and the world among them) into the logger, which boot.ts and
 * the Node scripts load first; a string keeps the logger a leaf module. Strict objects still catch
 * a renamed or misspelt field, which is what goes wrong at call sites.
 */

/** |Δz| over a set of stations (scripts/compareExpresswayHeights.ts): how many, percentiles, max (m). */
const heightSpread = z.strictObject({
  stations: z.number().int().nonnegative(),
  p50: z.number().nonnegative(),
  p90: z.number().nonnegative(),
  p99: z.number().nonnegative(),
  max: z.number().nonnegative(),
});

const info = <S extends z.ZodRawShape>(shape: S) => ({
  level: "info" as const,
  fields: z.strictObject(shape),
});
const warning = <S extends z.ZodRawShape>(shape: S) => ({
  level: "warn" as const,
  fields: z.strictObject(shape),
});
const failure = <S extends z.ZodRawShape>(shape: S) => ({
  level: "error" as const,
  fields: z.strictObject(shape),
});

const count = z.number().int().nonnegative();
const milliseconds = z.number().nonnegative();
const counts = z.record(z.string(), count);
/** String(error) of a caught failure ("TypeError: …"). */
const error = z.string();
/** [lat, lon]. */
const latLon = z.array(z.number()).length(2);
const ids = z.array(z.string());
/**
 * A movement at a signal (src/signals/plan.ts Movement). An enum written out here rather than
 * imported: the logger stays a leaf module (see the note above on kinds); the four are fixed by law.
 */
const movement = z.enum(["left", "through", "right", "uturn"]);

/** A failure with nothing more to say than the error. */
const failedWith = <S extends z.ZodRawShape = {}>(extra?: S) => warning({ ...(extra as S), error });

export const LOG_EVENTS = {
  // ---------- the logger itself ----------
  /** A log call whose fields did not match its schema (or an event not in this table). */
  log_schema_invalid: warning({
    invalidEvent: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })),
  }),

  /** The page shipped fewer lines to the dev server than it wrote (its queue was full). */
  log_ship_dropped: warning({ lines: count }),

  // ---------- start-up, reproduction and failures (diagnostics.ts) ----------
  /** The first line of a page load: what it takes to load it again the same way. */
  session_start: info({
    path: z.string(),
    params: z.record(z.string(), z.string()),
    /** Math.random's seed (from ?seed= or drawn now): the same seed, the same random sequence. */
    seed: z.number().int().nonnegative(),
    seeded: z.boolean(),
    reproUrl: z.string(),
    mode: z.string(),
    language: z.string(),
    viewport: z.strictObject({ width: count, height: count, dpr: z.number() }),
  }),
  /** スタート: the drive's own random choices, and the URL that starts the same drive. */
  drive_started: info({
    time: z.string(),
    weather: z.string(),
    raining: z.boolean(),
    startLat: z.number(),
    startLon: z.number(),
    assist: z.string(),
    graphicsPreset: z.string(),
    reproUrl: z.string(),
  }),
  /**
   * A failure nothing handled (window error, unhandled rejection, WebGPU device lost, main() failing),
   * with where it was thrown (frames; `original` is the TypeScript file:line the dev server mapped it
   * to), the spans active around it, the game's state and the lines just before it.
   */
  uncaught_error: failure({
    source: z.enum(["window_error", "unhandled_rejection", "device_lost", "fatal"]),
    message: z.string(),
    stack: z.string().nullable(),
    frames: z.array(
      z.strictObject({
        fn: z.string().optional(),
        file: z.string(),
        line: z.number().int(),
        column: z.number().int(),
        original: z.string().optional(),
      }),
    ),
    spans: z.array(
      z.strictObject({ spanId: z.string(), parentId: z.string().optional(), lastEvent: z.string() }),
    ),
    state: z
      .strictObject({
        mode: z.string().optional(),
        state: z.string().optional(),
        lat: z.number().optional(),
        lon: z.number().optional(),
        gameTime: z.string().optional(),
        timeMode: z.string().optional(),
        weather: z.string().optional(),
        graphicsPreset: z.string().optional(),
        backend: z.string().optional(),
        activeSpans: z.array(z.string()).optional(),
      })
      .nullable(),
    recent: z.array(
      z.strictObject({ ts: z.string(), level: z.string(), event: z.string(), spanId: z.string().optional() }),
    ),
    /** The same failure seen again within 5 s before this line (not each logged). */
    suppressed: count,
  }),

  // ---------- start-up and the page ----------
  /**
   * A phone's near town for this page (device.ts, phoneTownWatch.ts): the kind of phone, the town
   * (`full` / `low`), why (`param` / `default` / `demoted` / `no_storage`), the URL's `?phoneTown=`
   * (null when absent), and whether the page before ended while on screen (a suspected crash).
   */
  phone_town_chosen: info({
    kind: z.string(),
    town: z.string(),
    reason: z.string(),
    param: z.string().nullable(),
    crashed: z.boolean(),
    demotedNow: z.boolean(),
  }),
  game_started: info({}),
  /** 終了: back to the title (the page reloads). */
  title_reload: info({}),
  /**
   * 移動 › この場所を共有: the link was handed on after the warning (game/placeShare.ts), by the
   * share sheet or the clipboard; nearPrivate when the place was within 1 km of 自宅 or the browser's
   * own position. The place itself is never logged.
   */
  place_link_shared: info({ via: z.string(), nearPrivate: z.boolean() }),
  /**
   * src/dataNotice.ts: the player's answer to the data notice before the game downloads anything.
   * `forever`: 「次回から表示しない」 ticked; `metered`: the browser said mobile data or data saver.
   */
  data_notice_answered: info({ accepted: z.boolean(), forever: z.boolean(), metered: z.boolean() }),
  data_loaded: info({ pois: count, geoid: z.boolean() }),
  data_load_failed: failedWith({ file: z.string() }),
  renderer_ready: info({ backend: z.string(), depth: z.string(), samples: count, toneMap: z.string() }),
  gpu_error: warning({ error }),
  /** src/render/grade.ts could not load the colour table: the picture is not graded. */
  grade_lut_failed: failedWith(),
  /** src/world/autoExposure.ts could not read the street's brightness back: the exposure stays as it was. */
  auto_exposure_read_failed: failedWith(),
  gpu_device_lost: warning({ reason: z.string().nullable(), error }),
  pipelines_compiled: info({ durationMs: z.number() }),
  /**
   * 画質 › シェーダーの事前作成 is off: the loading screen let play start without precompile, and
   * each pipeline is built in the frame its material is first drawn (in place of pipelines_compiled).
   */
  pipelines_skipped: info({ setting: z.literal("off") }),
  /** src/world/kerbside.ts could not load public/models/kerbside.glb: the kerbsides stay empty. */
  kerbside_model_failed: failedWith(),
  /** src/world/streetGear.ts could not load public/models/street_gear.glb: plain boxes stand in for the lamps, crossings and umbrellas. */
  street_gear_model_failed: failedWith(),
  /** src/world/chainParts.ts could not load public/models/chain_parts.glb: the chains' places stay plain boxes. */
  chain_parts_model_failed: failedWith(),
  precompile_failed: failedWith(),
  prewarm_failed: failedWith(),
  /** src/world/rooftops.ts could not load public/models/rooftop_parts.glb: the roofs stay bare. */
  rooftop_model_failed: failedWith(),
  /** src/world/monorailTrains.ts could not load public/models/monorail_car.glb: no monorail trains run. */
  monorail_model_failed: failedWith(),
  /** src/world/rooftops.ts could not read a tile's roofs: they stay bare, the rest goes on. */
  rooftop_read_failed: failedWith(),
  /** src/world/streetTrees.ts could not load public/models/street_trees.glb: no trees are drawn. */
  street_trees_model_failed: failedWith(),
  /** The 街路樹 of a road network could not be planned (main.ts plantTrees): the last ones stand. */
  street_trees_failed: failedWith(),
  /** src/world/streetTreeData.ts could not read public/data/trees: the network goes without trees. */
  street_tree_tiles_failed: failedWith(),
  /** public/data/woods (src/world/woodsData.ts) could not be read: the woods' trees stay as they are. */
  woods_tiles_failed: failedWith(),
  /** src/world/utilityPoles.ts could not load public/models/utility_pole.glb: no poles are drawn. */
  utility_poles_model_failed: failedWith(),
  /** The 電柱's 貼り紙 artwork (assets/poles/textures/posters.png) did not load: no posters. */
  pole_posters_texture_failed: failedWith(),
  /** The 都市高速 entrance marks' sheet (assets/expressway/entrance/entrance.png) did not load: no paving, boards or ETC gates. */
  entrance_marks_texture_failed: failedWith(),
  toll_booths_failed: failedWith(),
  /** src/world/signboards.ts could not load assets/signboards/textures/signboards.png: no 袖看板 are drawn. */
  signboard_texture_failed: failedWith(),
  /** src/world/chainSpots.ts could not load assets/chainspots/textures/chainspots.png: the shop fronts stay plain. */
  chain_spots_texture_failed: failedWith(),
  controls_changed: info({
    layout: z.string(),
    assist: z.string(),
    seatUpM: z.number(),
    seatBackM: z.number(),
    volume: z.number(),
    minimap: z.boolean(),
    minimapNorthUp: z.boolean(),
    nav: z.boolean(),
    latlon: z.boolean(),
    charm: z.string(),
    godMode: z.boolean(),
  }),
  // ---------- gamepads and the Pro Controller over WebHID (gamepad.ts, procon.ts) ----------
  /** The pad in use changed (first press, or another pad pressed); `source` api or hid. */
  pad_connected: info({
    padId: z.string(),
    name: z.string(),
    mapping: z.string(),
    family: z.string(),
    source: z.string(),
  }),
  /** The pad in use is gone and none is left. */
  pad_disconnected: info({ padId: z.string() }),
  /** 設定 › コントローラー saved (once per change, not per slider step). */
  pad_profile_changed: info({
    padId: z.string(),
    changedBindings: count,
    gyro: z.boolean(),
    rumble: z.boolean(),
    steerDeadzone: z.number(),
    /** -1: unbound. */
    throttleButton: z.number().int(),
  }),
  /** The Pro Controller opened over WebHID; `reportBytes` its output report size (63 USB, 48 BT). */
  procon_hid_connected: info({ name: z.string(), usb: z.boolean(), reportBytes: count }),
  procon_hid_disconnected: info({}),
  /** A WebHID step failed: restore, request, open, init or rumble. */
  procon_hid_failed: warning({ step: z.string(), error }),
  /** A timed phase over 2 ms (perf.ts, dev builds): `blocking` is main-thread work in one go. */
  perf_phase: info({ phase: z.string(), durationMs: z.number(), blocking: z.boolean() }),
  i18n_missing: warning({ locale: z.string(), key: z.string() }),
  speech_no_voice: warning({ lang: z.string(), voices: count }),

  // ---------- models, data and services that failed to load ----------
  avatar_studio_failed: failedWith(),
  checkpoint_model_failed: failedWith(),
  heli_model_failed: failedWith(),
  cockpit_load_failed: failedWith(),
  darkroom_failed: failedWith(),
  darkroom_grab_failed: failedWith(),
  guide_fonts_failed: failedWith(),
  guide_signs_load_failed: failedWith(),
  /**
   * src/world/guideSigns.ts: a planned 案内標識 whose content fails BoardContentSchema
   * (src/signs/board/content.ts); it is not stood up.
   */
  guide_board_invalid: warning({
    kind: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })),
  }),
  landmarks_load_failed: failedWith(),
  landmark_model_failed: failedWith({ path: z.string() }),
  /** A landmark's deckLevels that do not match src/world/deckLevels.ts (the roads ignore them). */
  landmark_deck_levels_invalid: failedWith({ landmarkId: z.string() }),
  /** A landmarks.json entry that does not match landmarkEntry.ts (left out; the others still load). */
  landmark_entry_invalid: failedWith({ index: count, landmarkId: z.string().nullable() }),
  /** The near file has no node named nodes.near: the whole file is shown, the far node with it. */
  landmark_near_node_missing: warning({ path: z.string(), node: z.string() }),
  mirror_charms_load_failed: failedWith(),
  officer_model_failed: failedWith({ kind: z.string() }),
  /** bicycle.glb did not load or lacks a variant (src/world/bicycleModel.ts): no bicycles. */
  bicycle_model_failed: failedWith(),
  orbis_load_failed: failedWith(),
  portable_orbis_load_failed: failedWith(),
  smartphone_load_failed: failedWith(),
  /** stroller.glb did not load: nobody in the crowd pushes a stroller this session. */
  stroller_load_failed: failedWith(),
  vehicle_model_failed: failedWith({ kind: z.string() }),
  llm_enable_failed: failedWith(),
  llm_reply_failed: failedWith(),
  tts_init_failed: failedWith(),
  /** chibi-tts did not load (no WebAssembly SIMD, Hugging Face unreachable): sanoTTS-jp speaks Japanese. */
  tts_chibi_unavailable: failedWith(),
  /** An on-device voice is ready: which language, and which engine speaks it (chibi-tts, sanotts). */
  tts_ready: info({ locale: z.enum(["ja", "en", "zh"]), engine: z.string() }),
  tts_synth_failed: failedWith({ locale: z.enum(["ja", "en", "zh"]), id: count }),
  amedas_fetch_failed: failedWith(),
  odpt_poll_failed: failedWith(),
  tide_table_failed: failedWith({ year: z.number().int() }),
  water_levels_failed: failedWith(),
  screen_grab_failed: failedWith(),
  pavement_tile_failed: failedWith({ key: z.string() }),
  regulation_tile_failed: failedWith({ path: z.string() }),
  landuse_tile_failed: failedWith({ path: z.string() }),
  /** A 用途地域 tile (public/data/zones, src/world/useDistricts.ts) could not be read: its buildings keep no zone. */
  use_districts_tile_failed: failedWith({ path: z.string() }),
  road_tile_failed: failedWith({ key: z.string() }),
  road_worker_failed: failedWith(),
  dem_worker_failed: failedWith(),
  water_worker_failed: failedWith(),
  /**
   * DEM5A's text edition of a z15 tile (x/y) could not be read (not GSI's 404): that tile's blanks
   * all take the surveyed edge's heights carried in (no land read from the survey), and the next
   * tile or water job to need it asks again.
   */
  dem_text_failed: failedWith({ key: z.string() }),
  /** The terrain Worker failed or timed out: every chunk from then on is prepared on the page, in 4 ms slices. */
  terrain_worker_failed: failedWith(),
  /** The paving Worker (pavingCompute.ts) gave up: the page builds the paving's polygons itself from now on. */
  paving_worker_failed: failedWith(),
  /** A terrain chunk (z15 x/y) could not be built: that chunk stays missing until it is wanted again. */
  terrain_build_failed: failedWith({ key: z.string() }),
  building_worker_failed: failedWith(),
  /**
   * A tile's building records could not be read (buildingRecords.ts): its buildings fall back to
   * the height rule. `source`: the table that failed, b3dm or glb.
   */
  building_records_failed: failedWith({ source: z.enum(["b3dm", "glb"]) }),
  road_network_failed: failedWith(),
  route_tile_failed: failedWith({ key: z.string() }),
  water_tile_failed: failedWith({ key: z.string() }),
  /** A GSI tile's railway lines could not be read: no viaducts from it until the next load. */
  rail_tile_failed: failedWith({ key: z.string() }),
  /** public/data/expressway (meta.json or a tile) could not be loaded: no decks there. */
  expressway_tile_failed: failedWith({ key: z.string() }),
  /**
   * Two tiles carry different summaries of one run (format 6 repeats a run's summary in every tile
   * with a chunk of it): the first read is kept. A broken build, never expected.
   */
  expressway_tile_run_mismatch: warning({ key: z.string(), run: z.string() }),

  // ---------- the world as built ----------
  /**
   * A terrain chunk's mesh (z15 x/y) was prepared off the page's frame (terrainCompute.ts): by the
   * Worker, or after its failure in slices (`inline`). mainMs is the page's own CPU for it: the DEM
   * copy and the send, plus the slices' CPU when inline; durationMs the wait from the request to the
   * reply.
   */
  terrain_chunk_prepared: info({
    key: z.string(),
    backend: z.enum(["worker", "inline"]),
    vertices: count,
    computeMs: z.number(),
    prepareMs: z.number(),
    sendMs: z.number(),
    mainMs: z.number(),
    durationMs: z.number(),
    maxSliceMs: z.number(),
    yields: count,
  }),
  /**
   * The near town's façade preparations (src/world/buildingFacadePlugin.ts) since the last line: one
   * line when its load goes idle (`idle`), or every 10 s while it streams on (`streaming`). `inline`
   * of the `meshes` ran in the yielding fallback, the rest in the worker. Sums and maxima (ms):
   * `computeMs` the computation wherever it ran, `mainMs` this thread's share, `waitMs` each mesh's
   * wait from the request to its answer (the tile holds a parse slot through it).
   */
  building_facade_prepared: info({
    reason: z.enum(["idle", "streaming"]),
    meshes: count,
    inline: count,
    vertices: count,
    computeMs: milliseconds,
    mainMs: milliseconds,
    maxMainMs: milliseconds,
    waitMs: milliseconds,
    p95WaitMs: milliseconds,
    maxWaitMs: milliseconds,
    maxSliceMs: milliseconds,
    yields: count,
    /** Meshes whose building records came from a b3dm batch table, a 3D Tiles 1.1 property table, or none. */
    recordsB3dm: count,
    recordsGlb: count,
    recordsNone: count,
    /** Buildings in those records; with a telling usage, with 不明/その他/none, with a storey count. */
    buildings: count,
    withUsage: count,
    unknownUsage: count,
    withStoreys: count,
    /** Reading the records on the main thread (in mainMs too): the sum and the longest mesh. */
    readMs: milliseconds,
    maxReadMs: milliseconds,
    /**
     * The feet rule (src/world/buildingFeet.ts): the meshes it ran on, its time in the worker (sum,
     * longest mesh; in computeMs too) and on this thread round it (the ground's grids, the moved
     * vertices; not in mainMs), the buildings it read, took down, and left because their ground was
     * not known, and the DEM tiles it waited for and how long (a wait, not CPU).
     */
    feetMeshes: count,
    feetMs: milliseconds,
    maxFeetMs: milliseconds,
    feetMainMs: milliseconds,
    maxFeetMainMs: milliseconds,
    feetChecked: count,
    feetLowered: count,
    feetUnknown: count,
    /** Buildings whose base stands CLEARANCE_HEIGHT or more over the ground (on a viaduct or a deck): left. */
    feetHeld: count,
    feetWaitedTiles: count,
    feetWaitMs: milliseconds,
    /**
     * The street check (buildingFeetMain.ts holdOverStreets) on the meshes with a building lowered
     * 1.5 m or more: how many meshes, its time with the wait for the GSI tiles (ms, a wait mostly),
     * and the buildings held because a street or an elevated railway runs under them.
     */
    feetStreetChecks: count,
    feetStreetMs: milliseconds,
    feetStreetHeld: count,
    /**
     * The main thread's retries of buildings whose ground was not known when their tile was prepared
     * (BuildingFacadePlugin.retryFeetStep): meshes tried, buildings whose ground was then known, of
     * them taken down, and the time (ms).
     */
    feetRetries: count,
    feetRetryKnown: count,
    feetRetryLowered: count,
    feetRetryMs: milliseconds,
  }),
  /** A retry of the feet rule on a shown mesh failed (it is not tried again; its buildings stay as PLATEAU has them). */
  building_feet_retry_failed: failedWith({ key: z.string() }),
  water_masks_prepared: info({
    backend: z.enum(["worker", "inline"]),
    x: z.number().int(),
    y: z.number().int(),
    size: count,
    computeMs: z.number(),
    durationMs: z.number(),
    bytes: count,
  }),
  /**
   * A z15 DEM tile whose PNG had blanks, filled (src/world/demData.ts fillBlanks): `key` x/y, the
   * pixels by where they took their heights from (`blank` in all, then `surveyed` text edition,
   * `bank` the banks' heights where the text edition reads the water's surface, `near` the same
   * where it is blank, `coarse` DEM10B, `zero` sea level), whether the text edition was read (false:
   * every blank took the surveyed edge's heights carried in), and how long after the PNG the text
   * edition and DEM10B arrived (the chunk waits for the later).
   */
  dem_blanks_filled: info({
    key: z.string(),
    pixels: z.strictObject({
      blank: count,
      surveyed: count,
      bank: count,
      near: count,
      coarse: count,
      zero: count,
      photo: count.optional(),
    }),
    hasText: z.boolean(),
    textMs: z.number().nonnegative(),
    coarseMs: z.number().nonnegative(),
  }),
  road_network_prepared: info({
    backend: z.enum(["worker", "inline"]),
    segments: count,
    computeMs: z.number(),
    restoreMs: z.number(),
    sendMs: z.number(),
    durationMs: z.number(),
  }),
  road_network_built: info({
    durationMs: z.number().optional(),
    cpuMs: z.number().optional(),
    maxSliceMs: z.number().optional(),
    yields: count.optional(),
    stagesMs: z.record(z.string(), z.number()).optional(),
    segments: count,
    /**
     * PLATEAU's road areas for the load: fitted to (`fitted`), none in these wards (`none`), a LOD2 tile
     * that failed, so the streets were built on GSI alone (`failed`), or a LOD1 tile that failed, so
     * LOD2 alone was fitted to (`lod1Failed`); and the segments fitted.
     */
    plateau: z.enum(["fitted", "none", "failed", "lod1Failed"]).optional(),
    plateauFitted: count.optional(),
    /** Segments placed by LOD1's whole road (no LOD2 carriageway there), and those given PLATEAU's route. */
    plateauLod1: count.optional(),
    plateauNamed: count.optional(),
    oneway: count,
    posted: count,
    signals: count,
    /** Controllers whose plan has a 右折矢印 step (src/signals/assign.ts). */
    rightArrows: count.optional(),
    /** 単路 (mid-block) crossing controllers, and those of them that are push-button (T3). */
    crossingSignals: count.optional(),
    pushButtons: count.optional(),
    /** Junction controllers by day plan template and by night plan (`night:<template>`) (T4). */
    signalPlans: z.record(z.string(), count).optional(),
    /** Right-turn arrow groups the scramble and 時差式 templates dropped (T4, assign.ts). */
    droppedRightArrows: count.optional(),
    stops: count,
    crossings: count,
    signs: count,
  }),
  /**
   * PLATEAU paving laid for a road load (main.ts, src/world/pavingOrder.ts). `order`: after the
   * load's bridge decks were placed (`afterDecks`), without them while the car waited for its street
   * or once none would come (`beforeDecks`), or again because decks landed under it (`onDecks`).
   * `deckSpans`: deck spans standing as it was laid. `sinceArrivalMs`: from its tiles' arrival in the
   * road queue to the start of this build (the wait for the decks). The rest is the build's
   * FrameWork: wall time, CPU, the longest slice in one frame, and the frames it gave back.
   */
  pavements_built: info({
    wards: z.array(z.string()),
    polygons: count,
    /**
     * Of the polygons laid (with the sidewalk plan's, less those in a cut), how many were taken as
     * the last lay built them (Pavements.reusable) rather than built again.
     */
    reusedPolygons: count.optional(),
    /** Of those built, how many the paving Worker built (pavingCompute.ts); the rest the page did. */
    workerPolygons: count.optional(),
    /** PLATEAU's carriageway, junction and 島 polygons of the load, and the asphalt triangles laid from them. */
    roadAreas: count,
    roadAreaTriangles: count,
    /** `plan`: laid again for the sidewalk plan of streets installed after it (sidewalkPlan.ts). */
    order: z.enum(["afterDecks", "beforeDecks", "onDecks", "plan"]),
    /**
     * The sidewalk plan's 歩道 laid with PLATEAU's (km both sides, by source; pieces), and the time
     * planning took. Absent with no streets of the load yet, or with ?sidewalks=plateau.
     */
    sidewalkPlan: z
      .object({ lod1: z.number(), rule: z.number(), polygons: count, ms: z.number() })
      .optional(),
    deckSpans: count,
    sinceArrivalMs: z.number(),
    durationMs: z.number(),
    cpuMs: z.number(),
    maxSliceMs: z.number(),
    yields: count,
  }),
  /**
   * Bridge decks landed after the paving of their load was laid without them: deck points (every
   * 2 m along and across each span) that lie on the paving, and what came of it (`outcome`): laid again
   * now (`rebuild`, `rebuilt: true`), not at all with none on it (`none`: no bridge under the paving),
   * or left to the cut relay at the end of the load, which lays it again (`relay`).
   */
  pavements_deck_check: info({
    deckSpans: count,
    onPaving: count,
    rebuilt: z.boolean(),
    outcome: z.enum(["rebuild", "none", "relay"]),
  }),
  /**
   * Laying a load's PLATEAU paving failed (main.ts): on its tiles' arrival (`arrival`, the tiles'
   * fetch included), once PavingOrder let it go (`released`), or in the check after its decks
   * landed (`deckCheck`), or laid again with the sidewalk plan of streets installed after it (`plan`).
   */
  pavements_failed: failedWith({ step: z.enum(["arrival", "released", "deckCheck", "plan"]) }),
  /**
   * Signal poles stood in buildings that came after the streets were built (their tiles slower than
   * the streets): the signals and the signs on their poles go up again round the buildings standing
   * now (main.ts replacePoles), the `times`-th time for this streets load.
   */
  signal_poles_replaced: info({
    load: count,
    inBuildings: count,
    /** Poles left in a building after it (no room round them): not counted again. */
    stuck: count,
    times: count,
    durationMs: milliseconds,
    cpuMs: milliseconds,
  }),
  signal_poles_replace_failed: failedWith(),
  /**
   * PLATEAU's tiles failed for a streets load (a CDN slower than TILE_TIMEOUT_MS: the streets went up
   * without PLATEAU's carriageway and 歩道): the same streets are loaded again after `inMs`.
   */
  plateau_retry_scheduled: info({
    load: count,
    attempt: count,
    inMs: z.number(),
    missing: z.enum(["lod2", "lod1"]),
  }),
  /** Paving dropped part way because a 移動 started (main.ts layPaving): the place's own comes next. */
  pavements_dropped: info({
    load: count,
    step: z.enum(["pavements", "roadAreas"]),
    durationMs: z.number(),
    cpuMs: z.number(),
  }),
  /** P9: streets and pavements laid again round expressway holes (cuts, tunnel portals) read later. */
  ground_cuts_relaid: info({ holes: count, pavements: count }),
  ground_cuts_relay_failed: warning({ error: z.string() }),
  /** Street sections after a rebuild: segments by basis, and OSM lanes that differ by direction. */
  road_sections: info({ segments: count, byBasis: counts, asymmetric: count }),
  /** Streets whose lanes reach into PLATEAU's pavement (the 幅員 / pavement assumption to check). */
  pavement_over_lanes: info({ checked: count, under: count }),
  /**
   * Expressway decks built or dropped around the player (expresswayDeck.ts), with their colliders:
   * how many chunks have one, and how many this refresh made and removed.
   */
  expressway_decks_built: info({
    chunks: count,
    built: count,
    dropped: count,
    colliders: count,
    collidersBuilt: count,
    collidersDropped: count,
    cpuMs: z.number(),
    maxSliceMs: z.number(),
    /** Median and 90th percentile of the refresh's slices, and its slowest single body (trimesh). */
    sliceP50Ms: z.number(),
    sliceP90Ms: z.number(),
    bodyMsMax: z.number(),
    durationMs: z.number(),
  }),
  frame_recentered: info({
    lat: z.number(),
    lon: z.number(),
    anchorMs: z.number().optional(),
    stagesMs: z.record(z.string(), z.number()).optional(),
  }),
  /** The 都市高速's signs stood on the decks around the player (src/world/expresswaySigns.ts). */
  expressway_signs_placed: info({
    chunks: count,
    boards: count,
    plates: count,
    gantries: count,
    girders: count,
    barriers: count,
  }),
  /**
   * A 103-A / 104 found no place before an entrance (src/world/entranceBoards.ts): no street at the
   * ramp's ground end, the street across the ramp or one-way against it, or the street turning
   * away / ending within the distance.
   */
  entrance_board_unplaced: warning({ run: z.string(), kind: z.string(), reason: z.string() }),
  /** A 103-A / 104 stood: how far before the entrance, and whether no post stands in its drivers' sight. */
  entrance_board_placed: info({ run: z.string(), kind: z.string(), before: count, sightClear: z.boolean() }),
  /** guide_signs.glb / signs.glb could not be read for the deck signs: none stand. */
  expressway_signs_failed: warning({ error: z.string() }),
  /** A deck sign of the tiles that fails the board schema, or a plate with no artwork: left out. */
  expressway_sign_invalid: warning({ chunk: z.string(), id: z.string(), s: z.number() }),
  guide_signs_placed: info({
    signs: count,
    advance: count,
    /** 105-A〜C 方面、方向及び距離 (src/world/guideRows.ts). */
    direction: count,
    /** 106-A 方面及び距離 (確認標識). */
    confirm: count,
    /** 103-A・104 before the 都市高速's entrances (src/world/entranceBoards.ts). */
    entrance: count.optional(),
    overhead: count,
    routed: count,
    mapped: count,
    durationMs: z.number(),
  }),
  /**
   * The 駅前広場 lit at night (src/world/stationLight.ts, public/data/station-plazas.json): the areas,
   * the stations they belong to, and those stations by class (stationTier: terminals of three
   * operators or more and JR hubs, `terminal`, `major`, JIS 交通量大; the other surface stations,
   * `general`).
   */
  level_crossings_built: info({
    crossings: count,
    signalled: count,
    posts: count,
    arms: count,
    tracks: count,
    noStreet: count,
    noTrack: count,
    noStop: count,
  }),
  station_plazas_set: info({ areas: count, stations: count, terminal: count, major: count, general: count }),
  street_lights_placed: info({
    lamps: count,
    sodium: count,
    /** Lamps left out because an expressway deck passes through their height (isUnderDeck). */
    underDeck: count,
    byClass: counts,
    signals: count,
    durationMs: z.number(),
    /** Of which putting the new lamps in the old ones' place, in one frame (streetLights.ts swapIn). */
    swapMs: z.number(),
  }),
  /**
   * src/world/kerbside.ts laid out the places of the road network: `frontage` places beside the
   * streets (main and minor), `stores` awnings, shutters and goods to try where the main ones' walls are
   * shops', `kerb` places for a car on the carriageway, `works` roadworks on wide roads, `fences` rows of
   * their 歩行者用の柵 by the junctions, `racks` places for a rack of bicycles and `stations` signs and
   * boards to try round the stations, `mirrors` カーブミラー at narrow junctions, and why the carriageway's others take none
   * (`skipped`: narrow, banned, corner, bend, crosswalk, hydrant, bridge).
   * `busStops`: the stops known by then (0: the bus network had not loaded).
   */
  kerbside_planned: info({
    frontage: count,
    stores: count,
    kerb: count,
    works: count,
    fences: count,
    racks: count,
    stations: count,
    mirrors: count,
    busStops: count,
    skipped: counts,
    durationMs: z.number(),
  }),
  /**
   * src/world/kerbside.ts judged the places near the camera, once a road network when it first runs out
   * of them: `judged` places, the `things` standing by kind (vending, bin, bike, kei, sedan; `roadCars`
   * of them on the carriageway; also pot, planter, aircon, garbageNet, garbageBox, noboriA/B, standBoard,
   * postbox, awningRed/Green/Plain, shutter, goodsFruit, goodsWagon, fence,
   * roadworks, bikeRack, taxiSign, mapBoard, mirrorPole, mirrorFace) and the empty ones by reason (`empty`: noWall, farWall, notDrawn,
   * noRoom, blocked, parked, tree, busStop, walkers, crowded). `cpuMs` / `maxSliceMs`: main thread, summed and the longest frame's.
   */
  kerbside_settled: info({
    judged: count,
    things: counts,
    roadCars: count,
    empty: counts,
    cpuMs: z.number(),
    maxSliceMs: z.number(),
  }),
  /**
   * src/world/streetTrees.ts placed the 街路樹 of the road network: `surveyed` of the 都道's survey (of
   * them `moved` out of the carriageway or along from a post) and `added` on the streets it does not
   * cover, `pruned` of both from below for a signal or a sign, those left out by reason (`skipped`:
   * noModel, carriageway, corner, post, signal, parked, crosswalk, near, sight), and `underDeck` left
   * out for a viaduct.
   */
  /** The woods' trees round the camera were planned and stood (src/world/woodTrees.ts, streetTrees.ts setWoods). */
  wood_trees_placed: info({
    areas: count,
    planted: count,
    paths: count,
    skipped: counts,
    durationMs: z.number(),
  }),
  street_trees_placed: info({
    surveyed: count,
    added: count,
    moved: count,
    pruned: count,
    skipped: counts,
    underDeck: count,
    durationMs: z.number(),
  }),
  /**
   * src/world/utilityPoles.ts placed the 電柱 of the road network: `poles` placed (before any is
   * found under a viaduct or inside a building), `spans` between them (of which `crossings` cross a
   * street), and the stations left out, by rule (`skipped`: arterial, district, bridge, carriageway,
   * corner, clearance, crosswalk).
   */
  utility_poles_placed: info({
    poles: count,
    transformers: count,
    closures: count,
    spans: count,
    crossings: count,
    skipped: counts,
    durationMs: z.number(),
  }),
  /**
   * src/world/signboards.ts hung the 袖看板 of the buildings in reach, once a road network: `buildings`
   * the district rules give signs to in the tiles loaded, `placed` those judged so far, the `columns`
   * and `panels` (signs) hung on them, and the buildings with fewer columns than asked for, by the last
   * reason (`skipped`: no-street, narrow, carriageway, furniture, wires, deck). `durationMs`: main
   * thread, summed over the frames.
   */
  /**
   * src/world/chainSpots.ts judged the made-up chains' shop fronts, car park signs and filling stations
   * in reach of a road network (knowledge/chain-spots.md): `spots` in the network's reach, `judged` so
   * far, what was built by form (`front`: band on a wall, `pole`: a standing sign only, `canopy`: a
   * station's roof and pumps), the ones left out by reason, and the main thread's time summed.
   */
  chain_spots_placed: info({
    spots: count,
    judged: count,
    built: counts,
    skipped: counts,
    durationMs: z.number(),
  }),
  signboards_placed: info({
    buildings: count,
    placed: count,
    columns: count,
    panels: count,
    skipped: counts,
    durationMs: z.number(),
  }),
  orbis_placed: info({
    sites: z.array(
      z.strictObject({ siteId: z.number().int(), kind: z.string(), lanes: count, limitKmh: z.number() }),
    ),
    signs: count,
    portable: z.array(
      z.strictObject({
        at: latLon,
        bearingDeg: z.number().nullable(),
        limitKmh: z.number(),
        key: z.string().optional(),
      }),
    ),
  }),
  /**
   * src/world/rooftops.ts read the roofs of the near tiles in reach, at most one line in 30 s: `tiles`
   * held now, `tilesRead` since the last line, the `roofs` in them, how many the camera came near enough
   * to for their things to be `planned`, those `items` by part and how many of them a deck hides. Main
   * thread since the last line: `readMs` / `maxReadMs` reading and planning (summed over the frames, the
   * longest frame's), `maxFillMs` the longest gathering of the instances.
   */
  rooftops_read: info({
    tiles: count,
    tilesRead: count,
    roofs: count,
    planned: count,
    items: counts,
    hidden: count,
    readMs: z.number(),
    maxReadMs: z.number(),
    maxFillMs: z.number(),
  }),
  closure_area_implausible: warning({
    areaKm2: z.number(),
    maxKm2: z.number(),
    /** closures.ts CLOSURE code. */
    kind: z.number().int(),
    at: z.array(z.number()),
  }),
  closures_implausible_share: warning({ closed: count, streets: count, maxShare: z.number() }),
  /**
   * Road lines whose level and structure contradict (a ground line off level 0, a viaduct at or
   * below it; roadClass.ts isLevelInconsistent): kept as given, the data needs fixing.
   */
  road_level_mismatch: warning({
    count,
    examples: z.array(
      z.strictObject({ level: z.number(), structure: z.string(), xid: z.string().nullable() }),
    ),
  }),
  /**
   * An expressway ramp's ground end found no GSI street within `reachM` to join
   * (expresswayRoads.ts joinExpressway): it stays a dead end and routes cannot use it.
   */
  ramp_unattached: warning({ run: z.string(), end: z.enum(["start", "end"]), reachM: z.number() }),
  /**
   * A GSI street taken out where it crosses an expressway embankment or cut at grade (expresswayRoads.ts
   * cutAtSites, P2.7-6 PR 7b): the chunk and run distance it crosses at, where, how much of the street
   * was taken out, the angle and the street's width. A dead end on each side until the compiler makes
   * the crossing a bridge or an underpass.
   */
  street_cut_at_expressway: warning({
    chunk: z.string(),
    s: z.number(),
    at: latLon,
    lengthM: z.number().nonnegative(),
    angleDeg: z.number(),
    widthM: z.number(),
    overGroundM: z.number(),
    /** cut / under: crosses the site; same-road: the street's whole width lies in it (the ramp itself, R1-2b M1). */
    kind: z.enum(["cut", "under", "same-road"]),
    tunnel: z.boolean(),
  }),
  /**
   * A road network was replaced after `hits` nearestOnSurface answers fell back to a ground road
   * whose terrain had not loaded (no height to gate by, roads.ts).
   */
  road_surface_unknown: warning({ hits: count, segments: count }),
  /**
   * The expressway chunks in a new road network (?expressway): its segments, the chunks they
   * come from and the ramp ends joined to a street (expresswayRoads.ts).
   */
  expressway_graph_joined: info({ segments: count, chunks: count, rampEndsJoined: count }),
  /**
   * The railway viaducts round the streets were built (railViaducts.ts): how many tracks, columns and
   * 電化柱 (and the monorail's tracks and piers), how long it took, and what the rules
   * (railViaductPlan.ts RAIL_RULES) found.
   */
  rail_viaducts_built: info({
    tracks: count,
    samples: count,
    columns: count,
    poles: count,
    /** Of the tracks, the 懸垂式 monorail's (railViaductStyles.ts), and its piers (rules M1–M3). */
    monorailTracks: count,
    ms: z.number(),
    columnsOffStreets: count,
    lowOverStreet: count,
    blockedStreet: count,
    steep: count,
    crossings: count,
    crossingsRaised: count,
    crossingsClash: count,
    piers: count,
    portals: count,
    piersOffStreets: count,
    overRail: count,
    underRoof: count,
    crossingsGuessed: count,
    /**
     * The embankments (railEmbankmentPlan.ts, rules E1–E3): ground tracks drawn on one, their drawn
     * samples, those with a retaining wall, outer sides with no room for a wall off the street, places
     * a street crossing the track broke one, and the planning's ms. Absent under ?embankments=off.
     */
    embankmentTracks: count.optional(),
    embankmentSamples: count.optional(),
    wallSamples: count.optional(),
    wallsOffStreets: count.optional(),
    streetGaps: count.optional(),
    /** Samples over the rise left out because ground within reach is over the formation (a cliff's foot). */
    overtopped: count.optional(),
    embankmentMs: z.number().optional(),
  }),
  /**
   * The monorail's trains were put on a build's tracks (monorailTrains.ts): the joined routes, the
   * trains carried over from the last build, those placed by the timetable on routes none was carried
   * to, and the station stops on the routes; with ?monorailAt, how far (m) the held set's point was
   * off the line it was put on.
   */
  monorail_trains_placed: info({
    routes: count,
    carried: count,
    seeded: count,
    stops: count,
    heldOff: z.number().nullable(),
  }),
  /**
   * The car on a deck passed through a PLATEAU building there (buildings are not solid on a deck
   * until P4 cuts them out; this is that list). Once per ~20 m cell.
   */
  expressway_building_crossed: warning({ lat: z.number(), lon: z.number(), xid: z.string().nullable() }),
  /**
   * The buildings could not be told about new decks' cut points (ExpresswayDecks.announceCuts): those
   * decks are still built, but buildings standing into them stay whole.
   */
  expressway_cuts_failed: failure({ chunks: count, error }),
  /**
   * The player's car held (frozen) or let go, with ?expressway: which collider was missing
   * (terrain, a deck near the car: ExpresswayDecks.isReadyNear) or a warp in progress.
   */
  vehicle_hold_changed: info({
    frozen: z.boolean(),
    terrainReady: z.boolean(),
    deckReady: z.boolean(),
    warping: z.boolean(),
    lat: z.number(),
    lon: z.number(),
  }),
  /**
   * The player's car put back by the game itself (main.ts respawnHere): fallen under the ground or
   * adrift in the water (P2.7-5: a car on a deck over a river was put back at 47 km/h). `onDeck`
   * whether the deck check had it on a deck then. A warning: something let the car fall or drift.
   */
  car_respawned: warning({
    reason: z.enum(["underground", "adrift"]),
    lat: z.number(),
    lon: z.number(),
    onDeck: z.boolean(),
    kmh: z.number(),
  }),
  /**
   * The car let go off a street after スタート or a 移動 (main.ts, src/game/streetSpawn.ts): no street
   * within placeOnStreet's 1 km once the place's streets were in (`no_street`), or the streets still
   * not in at the 60 s cap (`cap`). The car stays where the place itself was (`lat`, `lon`).
   * `graph` whether a road network was there at all. A warning: the start was asked to be on a road.
   */
  street_spawn_gave_up: warning({
    reason: z.enum(["no_street", "cap"]),
    waitedMs: count,
    graph: z.boolean(),
    lat: z.number(),
    lon: z.number(),
  }),
  /**
   * placeOnStreet (main.ts) left the car off the deck under it, because that deck runs into an end
   * wall (the expressway's data stops there, R1-1b) `aheadM` on: dead end `run`:`end`. The car goes to
   * the nearest street instead. Info: meant, a start or R before the wall had no way on.
   */
  car_kept_off_dead_end: info({
    run: z.string(),
    end: z.enum(["start", "end"]),
    aheadM: count,
    lat: z.number(),
    lon: z.number(),
  }),
  /**
   * The car stood at an end wall (main.ts noteDeadEnd) and was put on the nearest street (`put`:
   * whether one was found). Info: the way out of a dead end of the expressway's data.
   */
  car_left_dead_end: info({
    run: z.string(),
    end: z.enum(["start", "end"]),
    put: z.boolean(),
    lat: z.number(),
    lon: z.number(),
  }),
  /**
   * The car put back on request: the reset key or a retraining. Info, not a warning: nothing went
   * wrong (PR #71 review). Same fields as car_respawned.
   */
  car_put_back: info({
    reason: z.enum(["reset", "retrained"]),
    lat: z.number(),
    lon: z.number(),
    onDeck: z.boolean(),
    kmh: z.number(),
  }),
  /**
   * The car stood still on a deck for 3 s (main.ts noteDeckStall): held (`frozen`) or touching
   * something (`touching`: the chassis' overlaps, PLATEAU buildings and everything else).
   */
  expressway_car_stalled: warning({
    lat: z.number(),
    lon: z.number(),
    xid: z.string().nullable(),
    frozen: z.boolean(),
    deckReady: z.boolean(),
    /** The car's body disabled by anyone (the hold above, or an arrest's showArrest). */
    carFrozen: z.boolean(),
    /** An accident in progress (EmergencyResponse.incident) and a police pursuit after it. */
    incident: z.boolean(),
    pursuit: z.boolean(),
    touching: z.object({ buildings: count, other: count }),
    stillMs: count,
  }),
  /**
   * PLATEAU buildings cut down below an elevated deck's soffit (buildings.ts cutAboveDecks): at a
   * tile's load (`loaded`) or when new decks became known (`decks`). `features` buildings in
   * `meshes` meshes; `points` the deck's cut points tested.
   */
  buildings_cut_above_deck: info({
    reason: z.enum(["loaded", "decks"]),
    features: count,
    meshes: count,
    points: count,
  }),
  /**
   * A near PLATEAU tile's shaders were built before it was shown (buildings.ts, buildingShaders.ts):
   * `key` the tile's content URI, `meshes` its meshes. `durationMs` is the wait, yields and GPU
   * included (not CPU time), queued behind the tiles prepared before it not included. Written only
   * when it took SHADER_LOG_MIN_MS or more (shaders really built), not for tiles that found them held.
   */
  building_shader_prepared: info({ key: z.string(), meshes: count, durationMs: z.number() }),
  /** The same build failed: the tile is shown anyway and its first draw builds them, as before. */
  building_shader_failed: failedWith({ key: z.string() }),
  /**
   * The near façade's stand-ins (facadeShaderLayouts.ts) could not be built: each tile's own
   * preparation builds its façade, as without them, and the next tile's preparation tries again.
   */
  facade_layouts_failed: failedWith(),
  /**
   * A chunk's deck could not be built (expresswayDeck.ts refresh): it is skipped from then on and
   * no longer holds a car near it.
   */
  expressway_chunk_failed: failedWith({ chunk: z.string() }),
  /**
   * A stretch of a chunk that the compiler made one surface with another run (decks "same") but the
   * deck builder left apart (expresswayMerge.ts): level_apart where |Δz| > MERGE_MAX_DZ. One line per
   * chunk, partner and reason.
   */
  expressway_merge_skipped: info({
    chunk: z.string(),
    with: z.string(),
    reason: z.enum(["level_apart"]),
    s0: z.number(),
    s1: z.number(),
    maxDzM: z.number(),
  }),
  /**
   * A tunnel or cut chunk's openings as built (S7-4a, expresswayMerge.ts openBore): the stretches
   * opened per other run and side (`tipM`: how far past the data's stretch, the other run's
   * carriageway still inside the wall band), the other runs with no loaded chunk (N1: walls kept)
   * and the stretches where the other run lies on the side opposite the data's (walls kept). One
   * line per chunk that has any of them.
   */
  expressway_bore_opening: info({
    chunk: z.string(),
    opened: z.array(
      z.object({
        with: z.string(),
        side: z.enum(["left", "right"]),
        s0: z.number(),
        s1: z.number(),
        tipM: z.number(),
      }),
    ),
    noPartner: z.array(z.string()),
    sideMismatch: z.array(
      z.object({ with: z.string(), side: z.enum(["left", "right"]), s0: z.number(), s1: z.number() }),
    ),
  }),
  /**
   * A chunk's 分離壁 between it and a same-direction deck that has let go of one surface below it
   * (expresswayMerge.ts dividerOf, A1): the s range, the thinnest wall and how far its outer face
   * reaches down. One line per chunk and partner, beside expressway_merge_skipped.
   */
  /**
   * A wall closing a run's end with nothing written going on (expresswayDeck.ts, R1-1b 3.2): the
   * chunk, which end, the wall's width across the road and its height over the slab's bottom.
   */
  expressway_end_wall_built: info({
    chunk: z.string(),
    end: z.enum(["start", "end"]),
    widthM: z.number().nonnegative(),
    heightM: z.number().nonnegative(),
    /** The width whose top another run's deck over it lowered, and the width left without a box (A2). */
    loweredM: z.number().nonnegative(),
    noneM: z.number().nonnegative(),
    boxes: count,
    /** The width left to a road going on past the end, those runs, and the largest height between the roads there (追記 4 D3). */
    yieldedM: z.number().nonnegative(),
    yieldTo: z.array(z.string()),
    yieldPastDzM: z.number().nonnegative(),
    yieldFootDzM: z.number().nonnegative(),
  }),
  /**
   * Such an end left without a wall (R1-1b 3.4): `tunnel` (a tunnel's section, none in the data) or
   * `hidden` (its road shows nothing at the end ring, under another deck: a child ending at its
   * parent's end).
   */
  expressway_end_wall_skipped: info({
    chunk: z.string(),
    end: z.enum(["start", "end"]),
    reason: z.enum(["tunnel", "hidden", "covered"]),
  }),
  expressway_divider_built: info({
    chunk: z.string(),
    with: z.string(),
    s0: z.number(),
    s1: z.number(),
    minWidthM: z.number(),
    maxDropM: z.number(),
  }),
  /**
   * A chunk's nose step over a same-direction deck it has let go of (A1: the lanes' edges closer than
   * DIVIDER_MIN_WIDTH): a wall lower than a 壁高欄 filling the gap between the lanes' edges, as high
   * as the drop past MERGE_MAX_DZ. The s range, the largest height of the step and the narrowest gap.
   * One line per stretch, beside expressway_divider_built.
   */
  expressway_nose_step_built: info({
    chunk: z.string(),
    with: z.string(),
    s0: z.number(),
    s1: z.number(),
    maxDzM: z.number(),
    minGapM: z.number(),
  }),
  /**
   * A chunk near the car has had no collider for longer than the hold allows: the car is let go
   * (isReadyNear), as a missing deck must not freeze the game.
   */
  expressway_hold_expired: warning({ chunks: z.array(z.string()), heldMs: z.number() }),
  /**
   * The dev server answers data/expressway from XW_DATA_DIR's folder, not public/data/expressway
   * (scripts/xwDataServe.ts, R1-5): which folder, and the SHA-256 of its meta.json.
   */
  xw_data_served: info({ dir: z.string(), metaSha256: z.string() }),
  /**
   * A steady-speed drive over the decks (dev hook src/debug/expresswayDrive.ts): the chunks it
   * crossed, the car's height over the surface (dy, from the chassis' ride height), its vertical
   * speed and acceleration, and whether it fell through.
   */
  expressway_drive_checked: info({
    label: z.string(),
    seconds: z.number(),
    distanceM: z.number(),
    chunks: z.array(z.string()),
    frames: count,
    deckFrames: count,
    maxAbsDyM: z.number(),
    maxAbsVyMs: z.number(),
    rmsAyMs2: z.number(),
    maxAbsAyMs2: z.number(),
    maxShortfallKmh: z.number(),
    maxLaneOffM: z.number(),
    maxDyAt: z.string().nullable(),
    maxLaneOffAt: z.string().nullable(),
    maxShortfallAt: z.string().nullable(),
    fell: z.boolean(),
    endsOnDeck: z.boolean(),
    /**
     * Why the drive does not count (null: it does): an incident or a pursuit before it started or
     * when it stopped (the car may have been held by an arrest, not by the deck).
     */
    invalid: z.string().nullable(),
    /**
     * A wall-stop drive's (R1-1b, scripts/qa/deckRoutes.ts "wall"): the end chunk, how far past its
     * end the car's centre came (m, below zero short of it), its top speed, and its height over the
     * deck at the last sample on one.
     */
    wall: z
      .strictObject({
        chunk: z.string(),
        maxPastEndM: z.number(),
        maxKmh: z.number().nonnegative(),
        lastDyM: z.number().nullable(),
      })
      .optional(),
  }),
  /**
   * The autopilot driven over the expressway by the dev hook (debug.expressway.route, P6): the
   * ride's numbers as expressway_drive_checked, and what the route took (the runs in order, the
   * merges and diverges it planned, the navi's expressway calls) and what the law check booked.
   */
  expressway_route_driven: info({
    label: z.string(),
    seconds: z.number(),
    distanceM: z.number(),
    runs: z.array(z.string()),
    links: z.array(z.string()),
    calls: z.array(z.string()),
    violations: z.array(z.string()),
    maxAbsDyM: z.number(),
    fell: z.boolean(),
    arrived: z.boolean(),
    gaveUp: z.string().nullable(),
    yieldedS: z.number(),
  }),
  /** A call the navi says (in the language in force), whether or not the voice is muted. */
  nav_spoken: info({ text: z.string() }),
  /**
   * A traffic car already on the road put back on its lane where it was off it by more than 8 m
   * unseen, or 25 m (traffic-ai.ts drive): its id, segment, place along it and the segment's length
   * (m); how far its centre was off (m); whether that centre was in the camera's view; the spot it
   * is put on to the player's car (m); the road it had chosen next, the turn into it (degrees, left
   * +) and how far its centre was from that road's lane (m); seconds since the graph was swapped
   * and since it last slid from a shove. Nulls: none.
   */
  traffic_car_put_back: info({
    carId: count,
    segId: z.number().int(),
    sM: z.number(),
    segLengthM: z.number(),
    offLaneM: z.number(),
    isSeen: z.boolean(),
    playerDistM: z.number().nullable(),
    nextSegId: z.number().int().nullable(),
    turnDeg: z.number().nullable(),
    nextOffM: z.number().nullable(),
    sinceGraphS: z.number().nullable(),
    sinceShoveS: z.number().nullable(),
  }),
  /**
   * A traffic car head on with another in a single-file street backs out (traffic-ai.ts stepHeadOn): its
   * id, segment, how far it goes back (m), how many cars go back with it (itself counted), whether it met
   * a vehicle outside the traffic (the player's car, the robotaxi, a patrol), and whether it is in view.
   */
  traffic_back_off: info({
    carId: count,
    segId: z.number().int(),
    metres: z.number(),
    cars: count,
    metGuest: z.boolean(),
    isSeen: z.boolean(),
  }),
  /**
   * A put-back held off: the spot the traffic car would land on was within 60 m of the player's car
   * (traffic-ai.ts drive), so it drives on from where it is. Once per car until it is put back or
   * within 8 m of its lane again: its id, segment, place along it (m), how far off it is (m), the
   * spot to the player's car (m; null: no player yet).
   */
  traffic_car_put_back_held: info({
    carId: count,
    segId: z.number().int(),
    sM: z.number(),
    offLaneM: z.number(),
    playerDistM: z.number().nullable(),
  }),
  /**
   * A traffic car's decision on a rider at the left edge changed (traffic-ai.ts kerbLook, kerbPass.ts,
   * design §3.3): the car and the rider (their ids), the rider's segment, free / pass / follow and a
   * follow's reason, the gap between the bodies the decision expects (m, with its shift), the shift
   * right (m), the cap (km/h; null: none), whether it goes across the centre, and whether it is held
   * beside the rider (from the nose at its tail until the rear is 3 m past its front).
   * The rider is a roadway bicycle (riderId is its bicycle_spawned carId) or a 都営バス standing at its
   * stop with its doors open (BusPilot.standingRider; any other riderId: the transit_bus_* lines carry
   * no car id). For a bus, "noRoom" is also a pass needing more than 2 m out, one held back by a
   * road user beside or behind on the right (traffic-ai.ts isRightClear), or one with something
   * standing on its way out past the bus or back to its line (isWayOutBlocked).
   */
  traffic_kerb_pass: info({
    carId: count,
    riderId: count,
    segId: z.number().int(),
    action: z.enum(["free", "pass", "follow"]),
    reason: z.enum(["noRoom", "oncoming", "noOvertake", "leftTurn", "crosswalk"]).nullable(),
    gapM: z.number(),
    shiftM: z.number(),
    capKmh: z.number().nullable(),
    crossesCentre: z.boolean(),
    beside: z.boolean(),
  }),
  /**
   * A traffic car has stayed behind the same rider at the left edge 10 s (and every 30 s after,
   * traffic-ai.ts noteKerb): the ids, the rider's segment, the seconds behind it, why (kerbPass's
   * follow reason, or "moving": a pass it is not out for yet) and the rider's road's carriageway width (m).
   * The rider is a roadway bicycle or a 都営バス standing at its stop, as in traffic_kerb_pass.
   */
  traffic_kerb_follow: info({
    carId: count,
    riderId: count,
    segId: z.number().int(),
    followS: z.number(),
    reason: z.enum(["noRoom", "oncoming", "noOvertake", "leftTurn", "crosswalk", "moving"]),
    widthM: z.number(),
  }),
  /**
   * The roadway riders' target changed (bicycles.ts, bicycleVolume.ts roadwayBicycleTarget): as the
   * game clock turns or the rain starts or stops. The target and the riders on the road now, the
   * graphics' cap on the cars it is taken from, the hour's shape (8時台 = 1), the clock (JST hours), the
   * rain and the scale over the statistics.
   */
  bicycle_target_changed: info({
    target: count,
    bicycles: count,
    maxCars: count,
    shape: z.number(),
    clockH: z.number(),
    raining: z.boolean(),
    scale: z.number(),
  }),
  /**
   * A roadway rider was put on the road (bicycles.ts, TrafficAI.adopt): its number, the traffic car's
   * id (traffic_kerb_pass riderId), its road, the bike, its cruise (km/h) and the road's width (m).
   */
  bicycle_spawned: info({
    riderId: count,
    carId: count,
    segId: z.number().int(),
    variant: z.enum(["city", "sport"]),
    cruiseKmh: z.number(),
    widthM: z.number(),
  }),
  /**
   * A roadway rider was taken off: far (600 m), unseen (450 m out of view), deadEnd (3 s at a road
   * with no way on, out of view), overTarget, lost (a new graph without its road), blocked (30 s
   * standing out of view), cleared, or casualty (the player's car hurt its rider: PR B2,
   * roadway_cyclist_injured); and how far from the focus (m; null: no focus).
   */
  bicycle_released: info({
    riderId: count,
    segId: z.number().int(),
    reason: z.enum(["far", "unseen", "deadEnd", "overTarget", "lost", "blocked", "cleared", "casualty"]),
    distM: count.nullable(),
  }),
  /**
   * A roadway rider began or stopped yielding at the edge (第27条第2項, bicycles.ts): the seconds a car
   * had stayed behind it, and why it ended (passed: nothing within 10 m behind; notPassed: 10 s
   * standing; moved: off the road it stopped on).
   */
  bicycle_yield: info({
    riderId: count,
    segId: z.number().int(),
    followedS: z.number(),
    phase: z.enum(["start", "end"]),
    reason: z.enum(["passed", "notPassed", "moved"]).nullable(),
  }),
  /**
   * A roadway rider came up to a parked car in its way (bicycles.ts): out round it at once (nothing
   * behind, 第26条の2第2項), or held behind it while a car is within 25 m behind (then out).
   */
  bicycle_step_out: info({
    riderId: count,
    segId: z.number().int(),
    phase: z.enum(["held", "out"]),
  }),
  /**
   * A roadway rider took on someone on foot in its way, or got by them another way (PR B3, 第18条第2項,
   * bicycles.ts): out round them (right, at 8 km/h), held short of them (a car behind, too little room
   * by the centre line or an oncoming body), or waiting while they walk across; how far ahead they
   * were (m, centre to centre) and the gap between the bodies it gets by with (m; null: across).
   */
  bicycle_walker: info({
    riderId: count,
    segId: z.number().int(),
    phase: z.enum(["out", "held", "across"]),
    aheadM: z.number(),
    gapM: z.number().nullable(),
  }),
  /**
   * A roadway rider that has stood 30 s but is kept (in view, or within 60 m of the focus) stopped
   * filling the hour's target (PR B3, bicycles.ts noteSlot): how long it had stood (s), whether in
   * view, how far from the focus (m) and whether at its dead-end halt.
   */
  bicycle_slot_freed: info({
    riderId: count,
    segId: z.number().int(),
    standS: count,
    seen: z.boolean(),
    distM: count,
    atDeadEnd: z.boolean(),
  }),
  /**
   * The autopilot's decision on a rider at the left edge changed (main.ts from AutoDriver.riderPass,
   * kerbPass.ts; the robotaxi's driver is its own and not logged): free / pass / follow (none: no
   * rider weighed any more) and a follow's reason, the gap the car expects (m), its
   * shift right (m), the cap (km/h; null: none) and whether it is beside the rider with it held.
   */
  autopilot_rider_pass: info({
    action: z.enum(["free", "pass", "follow", "none"]),
    reason: z.enum(["noRoom", "oncoming", "noOvertake", "leftTurn", "crosswalk"]).nullable(),
    gapM: z.number().nullable(),
    shiftM: z.number().nullable(),
    capKmh: z.number().nullable(),
    beside: z.boolean(),
  }),
  /**
   * The player's car went past a roadway rider going its way, centre past centre (main.ts from
   * sidePassing.ts, 第18条第3項, PR L1): the rider, the gap between the bodies across the car's heading
   * (m), the car's speed (km/h), the rider's own move toward the car inside the window (m) and how far
   * back the window ran (s), what it came to (offence: booked as sidePassing; excused: the rider's move
   * made the gap; repeat: the same rider within 30 s; clear: no offence; leftSide: passed on its left;
   * standing: the rider stood, under 0.3 m/s) and whether the autopilot was driving. Only passes under
   * 3 m across; the gap cut down to cm (never below 0), the speed rounded up to 0.1 km/h.
   */
  side_pass_crossed: info({
    riderId: count,
    gapM: z.number(),
    kmh: z.number(),
    shiftM: z.number(),
    windowS: z.number(),
    outcome: z.enum(["offence", "excused", "repeat", "clear", "leftSide", "standing"]),
    autopilot: z.boolean(),
  }),
  /**
   * The street crowd's target changed (main.ts, crowdVolume.ts): on entering a town, as the game clock
   * turns or the rain starts or stops. The new target and the people walking now, the town's residents'
   * and daytime densities (per km²), the clock (JST hours), the day's weight between them and the
   * hour's activity (both 0–1, from the traffic census), the rain, the graphics' crowdScale, and
   * whether the old resident-only formula is in force (?traffic=full).
   */
  crowd_target_changed: info({
    target: count,
    people: count,
    town: z.string(),
    residentsPerKm2: z.number(),
    daytimePerKm2: z.number(),
    clockH: z.number(),
    dayWeight: z.number(),
    activity: z.number(),
    raining: z.boolean(),
    crowdScale: z.number(),
    isLegacy: z.boolean(),
  }),
  /**
   * The share of the crowd spawned pushing a stroller or riding a pavement bicycle changed (main.ts,
   * strollerShare.ts, bicycleVolume.ts): the stroller share on a pavement walk and off the streets,
   * the most at once, how many push one now; the chance that someone spawned on a JARTIC 81 pavement
   * rides a bicycle (the crowd's own hour and rain divided out), the most at that hour, how many have
   * one now and how many of them ride it; and what it came from.
   */
  street_life_changed: info({
    strollerShare: z.number(),
    strollerShareOffStreet: z.number(),
    strollerMax: count,
    strollers: count,
    pavementBikeShare: z.number(),
    pavementBikeMax: count,
    pavementBikes: count,
    pavementRiders: count,
    town: z.string(),
    clockH: z.number(),
    raining: z.boolean(),
  }),
  /**
   * src/world/farLights.ts laid out the far traffic's lights round the player: `slots` places for a
   * car within `reachM` (`dropped` did not fit the buffer, `unplaced` have no ground loaded yet).
   * `cpuMs` / `maxSliceMs`: main thread, summed and the longest frame's.
   */
  far_lights_laid: info({
    slots: count,
    dropped: count,
    unplaced: count,
    reachM: z.number(),
    cpuMs: z.number(),
    maxSliceMs: z.number(),
  }),
  /** src/world/farLights.ts could not read its roads (public/data/farlights/roads.json) or lay them out: no new lights in the distance. */
  far_lights_failed: failedWith(),
  /**
   * The number of traffic cars the AI keeps on the road changed with the game clock (traffic-ai.ts,
   * trafficVolume.ts): the new target and the cap it is a share of, that share (the busiest hour =
   * 1), the clock (JST hours), the heavy and bus shares of a draw on a road 9 m wide or more (%), and
   * the cars on the road now that the target counts (`cars`: not the adopted ones, TrafficAI.adopt).
   */
  traffic_target_changed: info({
    target: count,
    maxCars: count,
    volume: z.number(),
    clockH: z.number(),
    heavyPct: z.number(),
    busPct: z.number(),
    cars: count,
  }),
  /** Traffic AI cars on the expressway at a moment (debug.expressway.traffic, P6). */
  expressway_traffic_seen: info({
    cars: count,
    onDeck: count,
    onRamps: count,
    merged: count,
    diverged: count,
  }),

  // ---------- driving ----------
  trip_started: info({ target: z.string(), distanceM: z.number() }),
  destination_set: info({ name: z.string(), distanceKm: z.number() }),
  /**
   * A crash: the car's speed, and for a body with a mass the blow by both masses (Δv, energy).
   * `otherKind` who was hit (a traffic car, a kerbside parked car, the robotaxi, a patrol, a bus, a
   * roadway bicycle, a person; else `kind` again); `otherRef` its number in autopilot_front_pick.
   * A roadway bicycle whose rider was hurt (PR B2) is `kind` pedestrian with `otherKind` bicycle; one
   * only touched or nudged (no blow recorded, or the rider's Δv at 3 km/h or under) stays a vehicle
   * accident, as in PR B1. `onBicycle`: the person hurt was riding a bicycle (a roadway rider, or a
   * pavement one on the saddle, pavement_cyclist_injured's wasRiding; someone pushing theirs is a
   * pedestrian, 第2条第3項第2号, and has none). Without a mass
   * record, Δv from the velocities over the frame's steps (`deltaVFrom`: velocities; the other's
   * only for a patrol or the robotaxi, the dynamic cars) and `otherKmhBefore` its speed before them.
   */
  accident: info({
    kind: z.string(),
    speedKmh: z.number(),
    otherKind: z.enum([
      "traffic",
      "parked",
      "robotaxi",
      "patrol",
      "bus",
      "bicycle",
      "pedestrian",
      "vehicle",
      "building",
      "pole",
    ]),
    otherRef: count.optional(),
    otherDeltaVKmh: z.number().optional(),
    carDeltaVKmh: z.number().optional(),
    energyKj: z.number().optional(),
    otherMassKg: z.number().optional(),
    deltaVFrom: z.enum(["mass", "velocities"]).optional(),
    otherKmhBefore: z.number().optional(),
    onBicycle: z.literal(true).optional(),
  }),
  /**
   * A person and the player's car touched but it was not the driver's accident: the car stood
   * (game/pedestrianBlow.ts) or the person's Δv was a nudge. `carKmh` is the car's speed into the blow.
   */
  pedestrian_bump: info({ carKmh: z.number(), otherDeltaVKmh: z.number() }),
  /**
   * The player's car hurt someone pushing a stroller (Pedestrians.knockDown, right before the
   * `accident` line of the same blow, whose otherDeltaVKmh and otherMassKg it repeats with the same
   * rounding, to join on): the hit was on them or on the stroller. The stroller is left
   * standing; no harm to the child is shown.
   */
  stroller_pusher_injured: info({ pedestrianId: count, otherDeltaVKmh: z.number(), otherMassKg: z.number() }),
  /**
   * The player's car hurt someone with a pavement bicycle (Pedestrians.knockDown, right before the
   * `accident` line of the same blow, whose otherDeltaVKmh and otherMassKg it repeats with the same
   * rounding, to join on): riding it (wasRiding) or pushing it. The bike is left lying beside them.
   * An injury accident, as the user decided for a cyclist hit (design §3.5).
   */
  pavement_cyclist_injured: info({
    pedestrianId: count,
    wasRiding: z.boolean(),
    otherDeltaVKmh: z.number(),
    otherMassKg: z.number(),
  }),
  /**
   * The player's car hurt a roadway rider (Bicycles.hurt, PR B2), right before the `accident` line of
   * the same blow, whose otherDeltaVKmh and otherMassKg it repeats with the same rounding: the rider
   * (bicycle_spawned riderId, traffic_contact carId) is taken off the road, the bike left lying, and
   * the person is the hurt pedestrian `pedestrianId` the ambulance comes for. Where it rode: its
   * road, its speed (km/h), how far off its line (extraLeftM, + in to the edge, − out round a parked
   * car), stepped out or yielding. Its last move right (第26条の2第2項: the owner moves it right only
   * with nothing coming within 25 m behind): how long before the blow (s), and the nearest road user
   * going its way behind it then, a standing one too: its front to the rider's rear (m) and its speed
   * (km/h; null: unknown). Nulls: it never moved right, or nothing was within 60 m behind then.
   */
  roadway_cyclist_injured: info({
    riderId: count,
    carId: count,
    pedestrianId: count,
    segId: z.number().int(),
    riderKmh: z.number(),
    extraLeftM: z.number(),
    steppedOut: z.boolean(),
    yielding: z.boolean(),
    otherDeltaVKmh: z.number(),
    otherMassKg: z.number(),
    movedRightAgoS: z.number().nullable(),
    rearGapAtMoveM: z.number().nullable(),
    rearKmhAtMove: z.number().nullable(),
  }),
  /**
   * A vehicle hit the player's car while it stood (game/vehicleBlow.ts: its own speed going in at
   * 1 km/h or under), above the 5 km/h an accident takes: no accident, nothing booked. `ownKmh` the
   * car's own speed going in, `speedAfterKmh` after the steps (the push in it); the blow by both
   * masses where the mass contact recorded it.
   */
  vehicle_bump: info({
    ownKmh: z.number(),
    speedAfterKmh: z.number(),
    ownDeltaVKmh: z.number().optional(),
    otherDeltaVKmh: z.number().optional(),
    otherMassKg: z.number().optional(),
  }),
  /**
   * The player's car began to touch a traffic car (main.ts, judged an accident or not; the 3 s per
   * body of the contact check). The other: its id (TrafficAI), segment, place along it (m) and
   * speed; `ownKmh` the player's car going into the blow; both Δv; `bearingDeg` where the other is
   * seen from the player's heading (ahead 0, left +, behind ±180); its look's gap at its last frame
   * (m); where its look began to take in the player's car without a break, and its speed then;
   * seconds since it was last put back on its lane. Δv only from the mass contact's own record.
   * Nulls: none.
   */
  traffic_contact: info({
    carId: count,
    segId: z.number().int(),
    sM: z.number(),
    carKmh: z.number(),
    ownKmh: z.number(),
    ownDeltaVKmh: z.number().nullable(),
    otherDeltaVKmh: z.number().nullable(),
    bearingDeg: z.number(),
    lookGapM: z.number().nullable(),
    firstSeenM: z.number().nullable(),
    firstSeenKmh: z.number().nullable(),
    sincePutBackS: z.number().nullable(),
    isAccident: z.boolean(),
  }),
  /**
   * A jump (移動, 復帰, debug place) put the player more than 80 m from an open accident scene:
   * leaving and the 119 deadline are held until they are back within 80 m (game/emergency.ts).
   * `jumpM` is the jump, `awayM` the distance from the scene after it.
   */
  incident_jump: info({ jumpM: z.number(), awayM: z.number() }),
  /** Back within 80 m of the scene after a jump: the hold ends; `heldMs` is how long it lasted. */
  incident_resumed: info({ heldMs: z.number() }),
  /**
   * Crossed a signal's stop line while an arrow over red allowed only some movements (`allowed`):
   * the 信号無視 check waits for the arm the car leaves by (src/signals/redLight.ts).
   */
  signal_crossing_held: info({ approachId: count, allowed: z.array(movement) }),
  /**
   * A held crossing decided: `violation` (left by a movement the arrow did not allow; the booking
   * follows), `permitted`, `unconfirmed` (not booked: what the law text read does not settle), or
   * `dropped` (`reason`: backedOut, reset) with `movement` null.
   */
  signal_crossing_resolved: info({
    approachId: count,
    outcome: z.enum(["violation", "permitted", "unconfirmed", "dropped"]),
    movement: movement.nullable(),
    reason: z.enum(["backedOut", "reset"]).optional(),
    heldMs: z.number(),
  }),
  /**
   * A walker pressed a 単路 crossing's 押ボタン and the call was taken; presses while a call waits
   * or while the walk is still to come are not logged.
   */
  signal_button_pressed: info({ controllerId: z.number() }),
  /**
   * A junction controller went into or out of its night plan (夜間点滅, 夜間の押ボタン; T4) as the
   * game's time of day crossed the plan's window: `template` is the plan it runs now.
   */
  signal_plan_switched: info({ controllerId: z.number(), template: z.string(), isNight: z.boolean() }),
  /**
   * 単路 crossings among the OSM records that got no controller, by why (trafficControl.ts): off
   * the road graph's streets (the tiles reach further), no JARTIC 横断歩道 within reach, next to a
   * signalled junction, or no room for a stop line.
   */
  signal_crossings_skipped: info({ outside: count, noCrosswalk: count, nearJunction: count, noRoom: count }),
  /** Left a junction the way its lane does not allow (the booking follows). */
  lane_turn_disallowed: info({
    lanes: z.array(z.string()),
    lane: count,
    turn: z.string(),
    source: z.string(),
  }),
  /**
   * A car route turns where its lane cannot get to without crossing a yellow lane line (進路変更禁止):
   * `turns` such junctions, on try `attempt`; `replanned` when it is planned again without them.
   */
  route_lane_blocked: info({ turns: count, attempt: count, replanned: z.boolean() }),
  route_worker_failed: failedWith(),
  route_plan_discarded: info({ reason: z.enum(["graph", "rules"]) }),
  route_plan_applied: info({ mainMs: milliseconds, found: z.boolean() }),
  route_plan_prepared: info({
    backend: z.enum(["worker", "inline"]),
    segments: count,
    found: z.boolean(),
    computeMs: milliseconds,
    prepareMs: milliseconds,
    restoreMs: milliseconds,
    sendMs: milliseconds,
    durationMs: milliseconds,
  }),
  autopilot_on: info({ cruising: z.boolean(), routeM: z.number() }),
  autopilot_off: info({}),
  autopilot_gave_up: info({ why: z.string() }),
  /**
   * Why the autopilot stood or went (knowledge/autopilot-recovery.md「汐留出口の連結路の足」):
   * `still` once it has stood STILL_LOG_S, `movedOff` as it moves off after that, `accident` at a
   * crash while it drives. `why` is AutoDriver.why (each speed limit, m/s, and what set it; null:
   * none applied); `ahead` the nearest vehicle in front within 30 m (m along and across the car's
   * heading, its speed m/s, its heading against the car's in degrees).
   */
  /**
   * The autopilot found its car off its lane (AutoDriver.offLane, D2 大手町一丁目): `why` the test
   * that held (pavement under it, off the path, misaligned, off every road), the route's segment
   * and lane, `offM` from the driven path, `yawErrorDeg` against the path's heading.
   */
  autopilot_lost_lane: warning({
    why: z.string(),
    lat: z.number(),
    lon: z.number(),
    gameMs: z.number(),
    segId: count,
    lane: z.number().int(),
    lanes: count,
    offM: z.number(),
    yawErrorDeg: z.number(),
    speedMs: z.number(),
    onPavement: z.boolean(),
    offPath: z.boolean(),
    misaligned: z.boolean(),
  }),
  /**
   * The autopilot's car in front changed (`changed`, a fresh pick only), or the last pick at an
   * accident (`accident`; `staleTicks` driver updates since it was made: the offLane hold makes
   * none). The car: `pathOffM` from its driven path, `ownM` its nose across the path (+ left),
   * the band (m) a vehicle has to be within of it, and the slant it swept by (`slantPerM`, across per
   * metre along, + left: the smaller of the heading's `headingSlantPerM` and the nose's drift over the
   * last 8 m `driftPerM` when both point the same way, else 0; D4 v2). Each vehicle placed up to 60 m ahead: its log ref
   * (as accident's otherRef), who it is, along (`aheadM`) and across the path, across from the nose
   * (`fromOwnM`), straight-line distance, seconds stood. `dropped`: near ahead in a straight line
   * (to 60 m, 4 m across the heading) but left out of the look, and why (another level, off the path).
   * Nulls: no car picked, a vehicle with no key or source, stood forever (a parked car).
   */
  autopilot_front_pick: info({
    phase: z.enum(["changed", "accident"]),
    gameMs: z.number(),
    staleTicks: count,
    mode: z.string(),
    lostWhy: z.string().nullable(),
    lat: z.number(),
    lon: z.number(),
    speedMs: z.number(),
    pathOffM: z.number(),
    ownM: z.number(),
    bandM: z.number(),
    slantPerM: z.number(),
    headingSlantPerM: z.number(),
    driftPerM: z.number(),
    pickedRef: count.nullable(),
    candidates: z.array(
      z.strictObject({
        ref: count.nullable(),
        source: z.string().nullable(),
        kind: z.string(),
        aheadM: z.number(),
        lateralM: z.number(),
        fromOwnM: z.number(),
        straightM: z.number(),
        stoppedForS: z.number().nullable(),
        picked: z.boolean(),
      }),
    ),
    dropped: z.array(
      z.strictObject({
        ref: count.nullable(),
        source: z.string().nullable(),
        aheadM: z.number(),
        acrossM: z.number(),
        why: z.enum(["level", "offPath"]),
      }),
    ),
  }),
  autopilot_stop_trace: info({
    phase: z.enum(["still", "movedOff", "accident"]),
    stillS: z.number(),
    /** The game's clock (ms, main.ts gameNow): the signals' phase runs on it. */
    gameMs: z.number(),
    /** The driver's mode (drive, or a manoeuvre: align, uturn, stuck, reroute, pass) and why it left its lane. */
    mode: z.string(),
    lostWhy: z.string().nullable(),
    lat: z.number(),
    lon: z.number(),
    speedMs: z.number(),
    why: z
      .object({
        want: z.number(),
        cruise: z.number(),
        block: z.number().nullable(),
        blockBy: z.enum(["stop", "obstacle"]).nullable(),
        stop: z
          .object({
            kind: z.string(),
            dist: z.number(),
            action: z.string(),
            onward: z.boolean(),
            light: z.string().nullable(),
            controller: z.number().nullable(),
            cycleS: z.number().nullable(),
          })
          .nullable(),
        front: z
          .object({
            gap: z.number(),
            along: z.number(),
            stoppedFor: z.number().nullable(),
            kind: z.string(),
          })
          .nullable(),
        verdict: z.string(),
        follow: z.number().nullable(),
        junction: z.number().nullable(),
        merge: z.number().nullable(),
        yieldingAtMerge: z.boolean(),
        signallingOff: z.boolean(),
        pass: z.string().nullable(),
      })
      .nullable(),
    ahead: z
      .object({
        along: z.number(),
        across: z.number(),
        speedMs: z.number(),
        headingDeg: z.number(),
        kind: z.string(),
      })
      .nullable(),
  }),
  taxi_no_route: info({ to: z.string() }),
  taxi_ride: info({ fareYen: z.number(), distanceM: z.number(), slowS: z.number() }),
  /** Span `warp-<n>`: from the choice to the car standing in the loaded town (warp_landed). */
  warp_start: info({
    to: z.string(),
    lat: z.number(),
    lon: z.number(),
    /** street: the nearest street's left lane; expressway: a deck chunk (`xid`, expresswayWarp.ts). */
    kind: z.enum(["street", "expressway"]).optional(),
    xid: z.string().optional(),
    /** An entrance chosen from the list: its ramp's run, whose foot the car is warped to (expresswayWarp.ts). */
    entranceRun: z.string().optional(),
  }),
  /**
   * Landed: on the street (placeOnStreet follows), or on deck chunk `xid` at (lat, lon) in its left
   * lane, `surfaceY` the deck's surface there (local m; the car stands 0.9 m above it) and `yaw`
   * the chunk's direction (rad).
   */
  warp_landed: info({
    to: z.string(),
    durationMs: z.number(),
    /**
     * Under the loading screen the car went straight onto its street once the place's streets were
     * in, before the town round the place (src/game/arrival.ts waits for the town there).
     */
    streetFirst: z.boolean(),
    kind: z.enum(["street", "expressway"]).optional(),
    xid: z.string().optional(),
    lat: z.number().optional(),
    lon: z.number().optional(),
    surfaceY: z.number().optional(),
    yaw: z.number().optional(),
    /**
     * An entrance chosen from the list (expresswayWarp.ts entranceLanding): approach, on the street
     * before its connector, facing it; connector, on the connector's street end; ramp, on the ramp's
     * deck by its foot; main, on the main line's deck as before (warp_approach_missed).
     */
    landing: z.enum(["approach", "connector", "ramp", "main"]).optional(),
    /** That landing's lane (0: by the left kerb): the rightmost where the way onto the ramp is a right turn. */
    lane: z.number().int().nonnegative().optional(),
  }),
  /**
   * A warp to an entrance whose ramp's foot (`run`) was not in the graph, with neither a street, a
   * connector nor a deck to put the car on, within deckHold.ts WARP_DECK_WAIT_MS: warped again to the
   * main line's deck point (a warp_start of its own; warp_landed `landing: "main"`, or a street and
   * warp_deck_missed).
   */
  warp_approach_missed: warning({ to: z.string(), run: z.string(), durationMs: z.number() }),
  /**
   * A warp to an expressway spot whose chunk (`xid`) had no collider in the graph within
   * deckHold.ts WARP_DECK_WAIT_MS: put on a street instead.
   */
  warp_deck_missed: warning({ to: z.string(), xid: z.string(), durationMs: z.number() }),
  /** The expressway's spots for 移動 (?expressway): the tiles read and the spots named in them. */
  warp_expressway_spots: info({ tiles: count, spots: count }),
  /** Reading or naming the expressway's spots threw (expresswayWarp.ts): no spots, 移動 retries when opened again. */
  warp_expressway_spots_failed: failure({ error }),
  /**
   * Span `arrival-<n>`: the loading screen after a 移動 (`to`: the place, the last one chosen) or
   * スタート (`to`: the start's name) until the drive (src/game/arrival.ts). Shown again on the same
   * span when another 移動 is chosen under it.
   */
  arrival_shown: info({ kind: z.enum(["start", "warp"]), to: z.string() }),
  /**
   * The screen lifts: `durationMs` since it was shown (or sent elsewhere), `gatesMs` since when each
   * gate met at the lift had been met (landed, roadData, town, roadsIdle, onStreet, finish).
   */
  arrival_lifted: info({
    kind: z.enum(["start", "warp"]),
    to: z.string(),
    durationMs: z.number(),
    reason: z.enum(["ready", "town_timeout", "timeout"]),
    gatesMs: z.record(z.string(), z.number()),
  }),
  /** The screen lifted at its 20 s with `missing` still not met. */
  arrival_timeout: warning({
    kind: z.enum(["start", "warp"]),
    to: z.string(),
    durationMs: z.number(),
    missing: z.array(z.string()),
  }),
  day_end: info({
    distanceM: z.number(),
    violations: count,
    caught: count,
    notices: count,
    points: z.number(),
    sanction: z.string(),
  }),
  sanction: info({ kind: z.string(), suspendedDays: z.number(), course: z.boolean(), prior: count }),

  // ---------- a violation and what follows it (span vio-<record id>) ----------
  violation_booked: info({
    violationId: z.string(),
    kind: z.string(),
    status: z.string(),
    points: z.number(),
    totalPoints: z.number(),
    place: z.string().optional(),
    lat: z.number().optional(),
    lon: z.number().optional(),
    speedKmh: z.number().nullable(),
    limitKmh: z.number().nullable().optional(),
    detail: z.string().optional(),
    /**
     * A missed 合図 (signalOmission.ts signalRecord): game ms since each indicator was last on, and
     * for a turn the distance from the junction's node (m) and game ms since its watch began.
     */
    signal: z
      .object({
        leftAgoMs: z.number().nullable(),
        rightAgoMs: z.number().nullable(),
        fromNodeM: z.number().nullable(),
        watchedMs: z.number().nullable(),
      })
      .optional(),
  }),
  /** Caught: the points count now (`via: "post"` for a notice delivered at the end of the day). */
  violation_cited: info({
    violationId: z.string(),
    kind: z.string(),
    by: z.string(),
    via: z.enum(["spot", "post"]),
    points: z.number(),
    totalPoints: z.number(),
  }),
  /** A notice to appear is on its way (orbis, a read plate, a post the police saw). */
  violation_noticed: info({ violationId: z.string(), kind: z.string(), by: z.string() }),
  /** The ±5 s clip of the violation, cut from the recording for the saved history. */
  replay_clip_saved: info({ violationId: z.string(), samples: count }),
  orbis_fired: info({
    siteId: z.number().int(),
    kind: z.string(),
    lane: z.number().int().nullable(),
    speedKmh: z.number(),
    limitKmh: z.number(),
    violationId: z.string().nullable(),
  }),
  social_filmed: info({ kind: z.string(), filmers: count, witnesses: count }),
  /** Span post-<id>, parent the violation: a bystander's post went up. */
  social_post: info({ postId: z.number().int(), kind: z.string(), witnesses: count, reach: z.number() }),
  witness_shot: info({
    postId: z.number().int(),
    account: z.string(),
    device: z.string(),
    view: z.string(),
    focalMm: z.number(),
    aspect: z.string(),
    distanceM: z.number(),
    probes: count,
  }),
  witness_shot_failed: failedWith({ postId: z.number().int() }),
  /** The police saw the post: the violation becomes a notice (violation_noticed by "sns"). */
  social_reported: info({ postId: z.number().int(), kind: z.string(), reposts: count }),
  social_praise: info({ kind: z.string() }),
  social_video_played: info({ postId: z.number().int(), camera: z.string() }),
  /** A passer-by posted the roadside stop (span of the stop). */
  social_stop_post: info({ postId: z.number().int(), phase: z.string(), reach: z.number() }),

  // ---------- the police ----------
  /** A patrol unit lit up for what it saw (span: the violation it saw last). */
  /** ゴッドモード (game/godMode.ts): a violation the checks found was waived, not booked. */
  violation_waived: info({ kind: z.string() }),
  patrol_pursuit: info({ unitKind: z.string().nullable(), violationIds: ids }),
  patrol_ticket: info({
    unitKind: z.string(),
    kinds: z.array(z.string()),
    violationIds: ids,
    totalPoints: z.number(),
  }),
  patrol_lost: info({ unitKind: z.string(), violationIds: ids }),
  /** Span pursuit-<n>, parent the violation the lead unit saw last; every pursuit_* carries it. */
  pursuit_begin: info({ unitKind: z.string(), article67: z.boolean(), violationIds: ids }),
  pursuit_dangerous_injury: info({ item: z.number().int(), points: z.number(), violationId: z.string() }),
  pursuit_unit_hit: info({ unitKind: z.string(), deliberate: z.boolean(), speedKmh: z.number() }),
  pursuit_overlap: info({ stop: z.boolean(), story: z.boolean() }),
  pursuit_fleeing: info({}),
  pursuit_stage: info({ stage: z.number().int() }),
  pursuit_checkpoint: info({ aheadM: z.number() }),
  pursuit_end: info({
    end: z.string(),
    fled: z.boolean(),
    stage: z.number().int(),
    records: count,
    violationIds: ids,
  }),
  pursuit_criminal: info({ why: z.string(), kinds: z.array(z.string()), violationIds: ids }),
  /** After a getaway, the identification came (span: the pursuit's). */
  pursuit_identified: info({ kind: z.string() }),
  /** Span stop-<n>, parent the pursuit: the roadside stop, to stop_end. */
  stop_begin: info({
    end: z.string(),
    disposal: z.string(),
    safe: z.boolean(),
    issues: z.array(z.string()),
    violationIds: ids,
  }),
  stop_ticket: info({
    disposal: z.string(),
    kinds: z.array(z.string()),
    violationIds: ids,
    totalPoints: z.number(),
  }),
  stop_end: info({ disposal: z.string() }),
  /** Span story-<n>, parent the stop or the pursuit: the panels of what came after. */
  story_begin: info({ kind: z.string(), panels: count }),

  // ---------- build scripts (scripts/*.ts) ----------
  fetch_retry: info({ url: z.string(), attempt: count, error }),
  cache_hit: info({ file: z.string(), ageH: z.number() }),
  download: info({ url: z.string() }),
  source_parsed: info({ url: z.string(), rows: count.optional(), kept: count, skipped: count.optional() }),
  licence_verified: info({ dataset: z.string(), license: z.string(), note: z.string().nullable() }),
  poi_dropped_ward_mismatch: info({ name: z.string(), stated: z.string(), located: z.string() }),
  pois_written: info({ total: count, counts, wards: counts }),
  areas_written: info({ towns: count }),
  /**
   * The daytime table (東京都 第11表 町丁・字等別昼間人口) joined to areas.json's towns by ward and name
   * (scripts/daytimePopulation.ts): the distinct towns, those joined with a 昼間人口, those whose row has
   * "-" and those not found (both get the ward's day/night ratio × their residents), with the names of
   * the last two ("<ward code> <normalised name>").
   */
  areas_daytime_joined: info({
    towns: count,
    joined: count,
    missing: count,
    unmatched: count,
    missingNames: ids,
    unmatchedNames: ids,
  }),
  geoid_written: info({ points: count, minM: z.number(), maxM: z.number() }),
  toll_booths_written: info({ out: z.string(), booths: count, gantries: count }),
  jartic_download: info({ month: z.string(), link: z.string(), region: z.string().optional() }),
  jartic_parsed: info({
    counts,
    skipped: z.record(z.string(), counts),
    closureSkipped: counts,
    tiles: count,
  }),
  /** A JARTIC closure area too large to be one (knowledge/traffic-regulations.md): not written. */
  jartic_closure_skipped: warning({
    reason: z.string(),
    key: z.string(),
    code: z.string(),
    areaKm2: z.number(),
    maxKm2: z.number(),
    vertices: count,
    at: z.array(z.number()),
  }),
  /** An OSM tile layer came out byte for byte as committed, so it was left alone (scripts/regulations.ts). */
  osm_layer_unchanged: info({ layer: z.string(), tiles: count }),
  /**
   * One play region's tiles written into a folder that keeps the other regions' (scripts/regionData.ts,
   * a pipeline run with --region): its tiles, its old ones removed, the other regions' kept, and the new tiles left out as nearer another region's box.
   */
  region_tiles_written: info({
    dir: z.string(),
    region: z.string(),
    tiles: count,
    removed: count,
    kept: count,
    leftOut: count,
  }),
  /** One play region's rows of a one-file list replaced (police.json, places.json…, --region runs). */
  region_rows_written: info({ file: z.string(), region: z.string(), rows: count, kept: count }),
  /** scripts/woods.ts wrote public/data/woods. */
  woods_written: info({
    tiles: count,
    areas: count,
    ways: count,
    relations: count,
    small: count,
    outside: count,
    broken: count,
    paths: count,
  }),
  /** scripts/useDistricts.ts: the 用途地域 tiles written, polygons by zone, names not in ZONES. */
  use_districts_written: info({ tiles: count, polygons: counts, unknown: counts }),
  landuse_written: info({
    tiles: count,
    areas: count,
    ways: count,
    relations: count,
    small: count,
    outside: count,
    broken: count,
    byClass: z.record(z.string(), count),
  }),
  osm_parsed: info({
    police: count,
    orbis: count,
    centres: z.array(z.string()),
    signals: count,
    /** Signal records kept and what their OSM tags say (scripts/osm-signals.ts, T3). */
    signalTags: z
      .object({ kept: count, midBlock: count, pushButton: count, sound: count, crossingOnly: count })
      .optional(),
    named: count,
    footbridges: count,
    stairs: count,
    turnlanes: count,
  }),
  /** The census of OSM signal tags in the 23 wards (scripts/signal-tags.ts). */
  signal_tags_counted: info({
    extract: z.string(),
    nodes: count,
    byKind: counts,
    byTag: counts,
    midBlock: counts,
  }),
  /**
   * scripts/far-roads.ts wrote public/data/farlights/roads.json: kilometres of the routes' ways,
   * left out for want of lanes, bridged between laned ones, and kept (roads, their lanes).
   */
  far_roads_written: info({
    routesKm: count,
    untaggedKm: count,
    bridgedKm: count,
    roads: count,
    roadsKm: count,
    laneKm: count,
    points: count,
    bytes: count,
  }),
  /** scripts/regulations.ts: street ways with lanes / width kept for public/data/roadlanes. */
  osm_road_lanes: info({
    ways: count,
    tiles: count,
    lanes: count,
    forwardBackward: count,
    width: count,
    oneway: count,
  }),
  police_written: info({ stations: count, orbis: count, bySource: counts }),
  osm_loaded: info({ bytes: count }),
  ways_read: info({ roads: count, dests: count, nodes: count }),
  places_located: info({
    placed: count,
    stations: count,
    missing: z.array(z.string()),
    via: z.record(z.string(), z.string()),
  }),
  guide_signs_written: info({ tiles: count, roads: count, dests: count, places: count, chars: count }),
  /**
   * scripts/plateauRoot.ts: the root joining the prefectures' PLATEAU tilesets, written; `gates` is
   * how many municipality regions each gated prefecture's gate holds.
   */
  plateau_root_written: info({
    file: z.string(),
    sources: z.array(z.string()),
    gates: counts,
    bytes: count,
  }),
  /**
   * scripts/plateauRoot.ts --check: one prefecture's tileset as the service serves it now. `codes`
   * are its municipalities (5-digit codes from the URIs), `problems` why the check fails (empty: ok).
   */
  plateau_root_checked: info({
    code: z.string(),
    name: z.string(),
    url: z.string(),
    status: count,
    cors: z.string(),
    geometricError: z.number(),
    regionDeg: z.array(z.number()),
    children: count,
    codes: z.array(z.string()),
    problems: z.array(z.string()),
    ok: z.boolean(),
  }),
  /** scripts/sign-law-table.ts: 別表第一 read from e-Gov at the pinned revision. */
  sign_law_table_written: info({ file: z.string(), revision: z.string(), signs: count }),
  /** scripts/signs.ts: the sign definitions written out as registry.json, game.json and catalog.json. */
  sign_registry_written: info({ files: z.array(z.string()), signs: count, drawn: count, lanes: count }),
  /** scripts/qa/signMounts.ts: each plate's mounting for the sign review (.qa/signs/mounts.json). */
  sign_mounts_written: info({ file: z.string(), plates: count }),
  /** scripts/kerbsideSpec.ts wrote the sizes kerbside_parts.py models from. */
  kerbside_spec_written: info({ file: z.string() }),
  /** scripts/signals.ts wrote the signal-head registry signals.py models from. */
  signal_heads_written: info({ file: z.string(), heads: count }),
  /** scripts/rooftopSpec.ts wrote the sizes rooftop_parts.py models from. */
  rooftop_spec_written: info({ file: z.string() }),
  /** scripts/rooftopFixture.ts wrote what the Web's rooftop rules give, for the Mac edition's checks. */
  rooftop_fixture_written: info({ file: z.string() }),
  /** scripts/signboardFixture.ts wrote what the Web's 袖看板 rules give, for the Mac edition's checks. */
  signboard_fixture_written: info({ file: z.string() }),
  /** scripts/photoFixture.ts wrote what the Web's developing of a photo gives, for the Mac edition's checks. */
  photo_fixture_written: info({ file: z.string() }),
  grade_lut_written: info({ file: z.string(), size: count }),
  /**
   * scripts/streetTrees.ts cut the 街路樹 survey into public/data/trees: `rows` read, of them `medium`
   * (中木), `low` (under 2 m), `outside` (the 23 wards) and `doubled` (within 0.8 m of a taller one) left
   * out; `trees` written over `tiles` files, `bytes` in all, of `species` names.
   */
  street_tree_data_written: info({
    rows: count,
    medium: count,
    low: count,
    outside: count,
    doubled: count,
    trees: count,
    tiles: count,
    bytes: count,
    species: count,
  }),
  /** scripts/streetTreeSpec.ts wrote the sizes street_trees.py models from. */
  street_tree_spec_written: info({ file: z.string() }),
  /** scripts/utilityPoleSpec.ts wrote the pole dimensions utility_pole.py models from. */
  utility_pole_spec_written: info({ file: z.string() }),
  /** scripts/signboardShops.ts wrote the invented shops signboard_textures.py draws. */
  signboard_shops_written: info({ file: z.string(), shops: count }),
  /** scripts/chainSpotArt.ts wrote the made-up chains chain_spot_textures.py draws. */
  chain_art_written: info({ file: z.string(), chains: count }),
  /** scripts/polePosterArt.ts wrote the 電柱's 貼り紙 and はり札 pole_poster_textures.py draws. */
  pole_poster_art_written: info({ file: z.string(), paper: count, plate: count }),
  /**
   * src/world/signs.ts: a 進行方向別通行区分 whose lane pattern was not drawn ahead of time (more than
   * the 6 lanes assumedLanes covers, or a turn:lanes value newer than the registry), so no plate is
   * put up. Once per pattern. `lanes` is the render key (src/signs/lanes.ts laneKey).
   */
  sign_lanes_unrendered: warning({ lanes: z.string(), count }),
  /** A 補助標識 whose wording has no face drawn ahead of time (registry.json older than public/data/regs); left off. */
  sign_aux_undrawn: warning({ sign: z.string(), lines: z.array(z.string()) }),
  /**
   * Faces of sign posts left off because their mount had no room for them (src/signs/mount.ts:
   * more than two columns of plates, or a 補助標識 that would hang under the lowest allowed edge).
   */
  sign_faces_unmounted: warning({ faces: count, posts: count }),
  /** src/world/signs.ts: posts stood on a rebuild, how many on two posts or on a signal pole, and their faces. */
  sign_mounts_resolved: info({ posts: count, double: count, shared: count, faces: count }),
  /**
   * src/world/signs.ts: columns of sign posts hidden inside buildings since the last rebuild, by
   * what they belonged to (a single post; the first or second column of a double post, and how many
   * double posts lost both). Logged when an update hides one.
   */
  sign_columns_hidden: info({
    single: count,
    doubleFirst: count,
    doubleSecond: count,
    doubleWhole: count,
    posts: count,
  }),
  /** A mount member role with no part in signs.glb (src/signs/mount.ts MEMBER_NODES), left undrawn; once per role. */
  sign_member_unloaded: warning({ role: z.string(), glb: z.string(), node: z.string() }),
  /**
   * src/world/signFaces.ts: an array texture of sign faces is on the GPU (its layer size, layer
   * count and MB with mipmaps).
   */
  sign_face_pool_ready: info({
    pool: z.string(),
    size: count,
    layers: count,
    mb: z.number(),
  }),
  /**
   * src/world/signFaces.ts: more faces wanted than a pool has layers; the furthest show the stand-in
   * (layer 0). Once per wanted-set size.
   */
  sign_face_layers_short: warning({ pool: z.string(), wanted: count, capacity: count }),
  /** src/world/signFaces.ts: a face's picture could not be decoded (it keeps the stand-in). */
  sign_face_load_failed: warning({ pool: z.string(), key: z.string(), error: z.string() }),
  /**
   * src/world/signs.ts / guideSigns.ts: the faces of a rebuild by pool: distinct artworks wanted,
   * layers in use, and the face meshes (draw calls) they need.
   */
  sign_faces_built: info({ pool: z.string(), artworks: count, meshes: count, instances: count }),
  osm_read: info({ nodes: count, ways: count, relations: count, coords: count }),
  destinations_written: info({
    file: z.string(),
    items: count,
    counts,
    featured: z.array(z.unknown()),
    movedIntoWards: count,
    brandQids: z.array(z.string()),
    durationS: z.number(),
    rssMb: z.number(),
  }),
  /** scripts/chain-spots.ts wrote public/data/chainspots.json: rows by made-up chain, those with an outline. */
  /**
   * scripts/station-plazas.ts wrote public/data/station-plazas.json: the rows by kind, the areas left
   * out (below the street, too small, no station's radius holding enough of them, broken rings), the
   * bus-bay outlines, the pieces merged into another (mergeCloseAreas), and the terminals and JR
   * hubs left with no plaza.
   */
  station_plazas_written: info({
    file: z.string(),
    regions: z.array(z.string()),
    rows: count,
    stations: count,
    stationsLit: count,
    kinds: z.record(z.string(), count),
    areas: count,
    belowStreet: count,
    small: count,
    unplaced: count,
    broken: count,
    busBays: count,
    merged: count,
    hubsDark: z.array(z.string()),
    durationS: z.number(),
  }),
  level_crossings_written: info({
    file: z.string(),
    regions: z.array(z.string()),
    rows: count,
    inFile: count,
    nodes: count,
    noRailway: count,
    noRoad: count,
    tram: count,
    crossings: count,
    tracks: count,
    footCrossings: count,
    classes: z.record(z.string(), count),
    barriers: z.record(z.string(), count),
    durationS: z.number(),
  }),
  chain_spots_written: info({
    file: z.string(),
    items: count,
    counts,
    withOutline: count,
    durationS: z.number(),
  }),
  moved_into_wards: info({ list: z.array(z.string()) }),
  water_stations: info({ all: count, levelStations: count, wards: count }),
  station_page_unreadable: info({ code: z.string(), name: z.string() }),
  levels_missing: info({ day: z.string() }),
  water_levels_written: info({ file: z.string(), gauges: count, tidal: count, bay: z.unknown() }),
  /**
   * scripts/traffic-volume.ts wrote the hourly traffic table (knowledge/traffic-volume-by-hour.md): the
   * sections pooled (general roads observed for 24 hours), the 12-hour ones left out, the busiest
   * hour, the quietest hour's volume (busiest = 1) and what it would be with the 12-hour ones mixed in.
   */
  traffic_volume_written: info({
    file: z.string(),
    sections: count,
    sections12h: count,
    peakHour: z.number().int(),
    minVolume: z.number(),
    minVolumeMixed12h: z.number(),
  }),
  /**
   * scripts/bicycle-volume.ts wrote the bicycle table from 警視庁「交通量統計表」(令和6年調査,
   * knowledge/bicycle-volume.md): the intersections and their police stations, those whose bicycles'
   * 全方向計 is not the inflows' sum (地点番号; the inflows are summed all the same), those where a cars'
   * 流入計 was missing or not its outflow rows' sum (地点番号; the outflows are summed), the road sections, the
   * 12-hour inflow totals (四輪, 二輪, roadway and pavement bicycles), roadway bicycles over four-wheeled
   * (%), the roadway share of the bicycles (%), the sections' roadway bicycles over four-wheeled (%), and the
   * intersections with a 自転車道 count and its 12-hour bicycles (kept apart from roadway and pavement).
   */
  bicycle_volume_written: info({
    file: z.string(),
    intersections: count,
    stations: count,
    wholeDisagrees: z.array(z.string()),
    carInflowDisagrees: z.array(z.string()),
    sections: count,
    fourWheel12h: count,
    motorbike12h: count,
    roadwayBicycle12h: count,
    pavementBicycle12h: count,
    roadwayPerCarPct: z.number(),
    roadwaySharePct: z.number(),
    sectionRoadwayPerCarPct: z.number(),
    bicycleTracks: count,
    bicycleTrack12h: count,
  }),
  /**
   * scripts/checkRoadShape.ts counted one street shape rule (src/world/shapeRules/rules.ts) on the
   * streets built from a folder of tiles: the rule, its Japanese title, the violations and the limit
   * in the rule's unit.
   */
  road_shape_rule: info({
    label: z.string(),
    rule: z.enum([
      "S1",
      "S2",
      "S3",
      "S4",
      "S5",
      "S6",
      "L1",
      "L2",
      "L3",
      "L4",
      "L5",
      "W2",
      "W3",
      "W4",
      "W5",
      "K1",
      "K2",
    ]),
    title: z.string(),
    count,
    /**
     * Of `count`, those found outside the measured tiles (a street running on past their edge): there
     * PLATEAU's 歩道 stops at the tile edge and the plan begins, so W3・W4 count gaps the game, which
     * reads the tiles beyond, does not have.
     */
    outside: count,
    limit: z.number(),
    unit: z.enum(["deg", "m", "m2", "lanes", "share", "percent"]),
  }),
  /**
   * Signs hidden by the sign clash rules (src/world/signClash): `deck` columns or guide signs whose
   * post or plates ran into an expressway deck (X1・X2, once they stand), `building` ones found in a
   * building near the car (X3・X4, every 2 s).
   */
  sign_clashes_hidden: info({
    family: z.enum(["plate", "guide", "deck"]),
    deck: count,
    building: count,
  }),
  /**
   * scripts/qa/signClashes.ts counted one sign clash rule (src/world/signClash/rules.ts) at one place
   * of the running game: the rule, its Japanese title, the violations and the limit in its unit.
   */
  sign_clash_rule: info({
    label: z.string(),
    place: z.string(),
    rule: z.enum(["X1", "X2", "X3", "X4", "X5", "X6", "X7", "X8"]),
    title: z.string(),
    count,
    limit: z.number(),
    unit: z.enum(["m", "share"]),
  }),
  /**
   * scripts/qa/signClashes.ts finished a place: the signs and parts judged (all of them for the decks,
   * those near the car for the buildings), the building colliders standing and the count per rule.
   */
  sign_clashes_checked: info({
    label: z.string(),
    place: z.string(),
    start: latLon,
    parts: count,
    nearParts: count,
    signs: counts,
    nearSigns: counts,
    buildingColliders: count,
    radius: z.number(),
    rules: counts,
    file: z.string(),
  }),
  /** scripts/qa/signClashes.ts could not check a place (the page did not settle, no signs stood). */
  sign_clashes_place_failed: warning({
    label: z.string(),
    place: z.string(),
    reason: z.string(),
  }),
  /**
   * scripts/checkRoadShape.ts finished: the tiles it read (GSI z16 tiles, PLATEAU ward folders and
   * their 歩道部 polygons), the graph's segments, whether regulations were applied, the count per
   * rule, how long the rules took and the JSON file with every violation.
   */
  road_shape_checked: info({
    label: z.string(),
    tilesDir: z.string(),
    gsiTiles: count,
    plateauWards: ids,
    sidewalkPolygons: count,
    roadAreaPolygons: count,
    /** Street segments fitted to PLATEAU's carriageway (0 with --no-fit). */
    fitted: count,
    /** Street segments placed by LOD1's whole road where LOD2 has no carriageway, and those given a route. */
    placedByLod1: count.optional(),
    named: count.optional(),
    /** GSI's 橋・トンネル flags against PLATEAU's section on the same streets (plateauRoads.ts). */
    sections: counts.optional(),
    segments: count,
    regulations: z.boolean(),
    counts,
    /**
     * Sides of the streets of 5.5 m and more (sidewalkRules.ts sidewalkCoverage): the length judged
     * and the length with a 歩道 (km).
     */
    sidewalks: z.object({ judgedKm: z.number(), sidewalkKm: z.number() }).optional(),
    /** The sidewalk plan's 歩道 where PLATEAU draws none (km, both sides), absent with --no-plan. */
    sidewalkPlan: z
      .object({ lod1: z.number(), rule: z.number(), polygons: z.number(), ms: z.number() })
      .optional(),
    checkMs: milliseconds,
    file: z.string(),
  }),
  /**
   * scripts/checkRoadShape.ts estimated what fitting the ground to the streets would do (groundFit.ts,
   * not in the game yet): street samples, vertices moved, how far (m), how many held at the limit,
   * S6 before and after on the fitted ground, and the solve's time (whole area, and per z15 chunk).
   */
  ground_fit_estimated: info({
    label: z.string(),
    samples: count,
    vertices: count,
    clamped: count,
    maxM: z.number().nonnegative(),
    offsetP50: z.number().nonnegative(),
    offsetP90: z.number().nonnegative(),
    offsetMax: z.number().nonnegative(),
    s6Before: count,
    s6After: count,
    chunks: count,
    solveMs: milliseconds,
    chunkMsP50: milliseconds,
    chunkMsMax: milliseconds,
  }),
  /** scripts/makeRoadShapeFixture.ts wrote the PLATEAU 歩道部 fixture of tests/roadShape.test.ts. */
  road_shape_fixture_written: info({ file: z.string(), sources: ids, polygons: count }),
  /**
   * scripts/bus-hours.ts counted the 都営バス weekday trips of a GTFS feed: its version and SHA-256,
   * the weekday services and trips, the earliest first stop time and latest last one (GTFS HH:MM, past
   * 24:00 the next morning), and per clock hour the trips starting and the trips on the road.
   */
  bus_hours_counted: info({
    feedVersion: z.string(),
    sha256: z.string(),
    services: count,
    trips: count,
    firstDeparture: z.string(),
    lastArrival: z.string(),
    starts: z.array(count).length(24),
    running: z.array(count).length(24),
  }),
  /**
   * scripts/toei-bus.ts read a 都営バス GTFS feed (knowledge/toei-bus-gtfs.md): its version and SHA-256,
   * the trips and those dropped (no shape; a shape with no point in the 23 wards), the shapes and
   * those outside, and the stop_times rows.
   */
  toei_bus_gtfs_read: info({
    feedVersion: z.string(),
    sha256: z.string(),
    trips: count,
    tripsWithoutShape: count,
    shapes: count,
    shapesOutside: count,
    tripsOutside: count,
    stopTimes: count,
  }),
  /**
   * scripts/toei-bus.ts wrote public/data/toei-bus: what the files hold, the stops logged as far
   * from their line, and each file's size and gzip size in bytes.
   */
  toei_bus_data_written: info({
    feedVersion: z.string(),
    patterns: count,
    profiles: count,
    trips: count,
    poles: count,
    routes: count,
    services: count,
    stopsFar: count,
    stretchesTooFast: count,
    bytes: counts,
    gzipBytes: counts,
  }),
  /**
   * A stretch between two stops of a 都営バス pattern is longer than its timetable allows
   * (src/transit/data.ts TOO_FAST_KMH): usually a stop placed on the wrong pass of its line. The gap
   * along the line, the fewest scheduled seconds for it, gapM over (those minutes + 1) and the trips.
   */
  toei_bus_too_fast: warning({
    patternId: z.string(),
    fromStopId: z.string(),
    toStopId: z.string(),
    stopIndex: count,
    gapM: z.number().nonnegative(),
    scheduledS: count,
    speedKmh: z.number().nonnegative(),
    trips: count,
  }),
  /** A stop of a 都営バス pattern lies farther than STOP_FAR_M from its shape (scripts/toei-bus.ts). */
  toei_bus_stop_far: warning({
    patternId: z.string(),
    stopId: z.string(),
    stopIndex: count,
    distM: z.number().nonnegative(),
  }),
  /**
   * The 都営バス ledger (src/transit/ledger.ts) follows another source: "live" (the ODPT feed, only in
   * リアル時刻) or "timetable". Why (preset_clock, no_feed, feed_stale, feed_unjoined, feed_fresh), the
   * entries now, the live join's counts (0 without a fresh feed), the feed's age (s, null with none)
   * and the bus clock's hour (JST).
   */
  transit_source_changed: info({
    source: z.enum(["timetable", "live"]),
    // src/transit/ledger.ts SourceReason, written out: the logger stays a leaf module.
    reason: z.enum(["preset_clock", "no_feed", "feed_stale", "feed_unjoined", "feed_fresh"]),
    buses: count,
    joined: count,
    byPattern: count,
    dropped: count,
    stale: count,
    feedAgeS: z.number().nullable(),
    clockH: z.number().int().min(0).max(23),
  }),
  /**
   * More than MISMATCH_SHARE of a fresh ODPT feed's records (stale ones aside) joined neither by trip
   * nor by pattern (src/transit/live.ts): the bundled public/data/toei-bus is likely older than the
   * feed (just make-toei-bus-data). Once a session.
   */
  transit_feed_mismatch: warning({
    buses: count,
    joined: count,
    byPattern: count,
    dropped: count,
    stale: count,
    share: z.number().min(0).max(1),
  }),
  /**
   * The bus clock's service day (YYYYMMDD) is past the bundled calendar's last end date: the ledger
   * picks services by weekday alone (src/transit/calendar.ts). Once a session.
   */
  transit_calendar_expired: warning({
    ymd: z.number().int(),
    calendarEnd: z.number().int(),
  }),
  /**
   * The bus clock jumped and the buses shown were reassigned (src/transit/busClock.ts ClockJumpKind,
   * written out: the logger stays a leaf module): the mode changed, the hour turned at 60x (+1 h),
   * the world clock's minutes wrapped (−1 h, fromH = toH), or other (a preset or 翌朝 chosen, a tab
   * in the background). The hours (JST), the bus clock's step beyond the world clock's (s), the buses
   * that took a trip of their pattern within REASSIGN_M and those left without one.
   */
  transit_clock_jump: info({
    kind: z.enum(["mode_change", "hour_turn", "minute_wrap", "other"]),
    fromH: z.number().int().min(0).max(23),
    toH: z.number().int().min(0).max(23),
    leapS: z.number().int(),
    kept: count,
    detached: count,
  }),
  /**
   * src/world/transit.ts loaded the bundled 都営バス data (public/data/toei-bus): the feed it was made
   * from and what it holds.
   */
  transit_data_loaded: info({
    feedVersion: z.string(),
    patterns: count,
    profiles: count,
    services: count,
  }),
  /** The bundled 都営バス data could not be loaded: no bus runs this session (the HUD says so). */
  transit_data_failed: failedWith(),
  /**
   * A 都営バス was put on the road as a traffic car under its pilot (src/world/transit.ts, design §3.4):
   * its id for the session, the trip it follows, the pattern, the ledger's source and the trip's
   * phase, where along the shape it was put (m), how far before the reference (0, 40, 80; 25, 50, 80
   * before the first stop while the trip waits) and its distance from the focus (m).
   */
  transit_bus_appeared: info({
    busId: z.string(),
    tripId: z.string(),
    patternId: z.string(),
    source: z.enum(["timetable", "live"]),
    phase: z.enum(["waiting", "running", "arrived"]),
    m: count,
    backM: count,
    distM: count,
  }),
  /**
   * A 都営バス left the road (src/transit/fleet.ts LeaveReason, written out: the logger stays a leaf
   * module): the traffic dropped it on a new graph (graph), beyond 600 m (far), beyond 450 m out of
   * view (out_of_sight), at its last stop (terminus), with its route lost ahead (route_lost) or ended
   * at the graph's edge (route_end), with no trip (detached), put back on its reference (replaced) or
   * making room for a nearer trip (cap); its distance from the focus and the stops it called at.
   */
  transit_bus_left: info({
    busId: z.string(),
    tripId: z.string(),
    reason: z.enum([
      "graph",
      "far",
      "out_of_sight",
      "terminus",
      "route_lost",
      "route_end",
      "detached",
      "replaced",
      "cap",
    ]),
    distM: count,
    stops: count,
  }),
  /**
   * A 都営バス called at a stop (src/transit/pilot.ts, design §3.5), written when it pulls out (at the
   * terminus when its 20 s are done): the pole, the stop's index in the pattern and its `kind` (the
   * first stop, one on the way, the terminus), the dwell it took (s, from when it stood until the
   * doors start to close: the 2 s the doors take to open, 0.5 s wait and 1.5 s, count inside it; the
   * 1.5 s closing and the 3 s right signal come on top), the time held for the timetable when early
   * (s, at most 60), the time it waited for the player's car coming up on its right (s; 第31条の2),
   * its reference minus its own position along the shape when it stood (m; null without a
   * reference), the pole's distance ahead of its front door along its heading (m; + the door is
   * short of it) and its left side's distance inside the carriageway's edge (m; null without a
   * graph), both measured 3 s after it stood (it creeps the last few cm first), how far it was to
   * pull in from its lane's centre (m, 0–3) and whether it called short of the pole behind something
   * (`queued`).
   */
  transit_bus_stop: info({
    busId: z.string(),
    stopId: z.string(),
    stopIndex: count,
    kind: z.enum(["first", "stop", "terminus"]),
    dwellS: z.number().nonnegative(),
    holdS: z.number().nonnegative(),
    yieldS: z.number().nonnegative(),
    errM: z.number().int().nullable(),
    doorOffM: z.number(),
    shiftM: z.number().nonnegative(),
    kerbGapM: z.number().nullable(),
    queued: z.boolean(),
  }),
  /**
   * A 都営バス's pilot found no road on along its shape (routeMatch.ts RouteEnd "lost"), or came round
   * to a junction it had left from at the same shape distance (`loop`): the bus stands at the end of
   * its road and leaves out of view. Where along the shape (m) and the road it came by. Once a bus.
   */
  transit_route_lost: warning({
    busId: z.string(),
    patternId: z.string(),
    atM: count,
    segId: count,
    loop: z.boolean(),
  }),
  /**
   * A 都営バス's pilot took a bridge back to its shape (routeMatch.ts RouteLeg bridged): from where
   * along the shape, where it lands (m), the road length (m) and the roads in it. Once a pattern.
   */
  transit_route_bridged: info({
    busId: z.string(),
    patternId: z.string(),
    atM: count,
    landM: count,
    pathM: count,
    steps: count,
  }),
  /**
   * A new road graph's streets that a 都営バス route runs on (src/transit/routeCover.ts): no generic
   * route bus appears on them (TrafficAI.noGenericBus). The streets probed (the expressway's are
   * not), those on a route, and the shapes and their edges near the graph. Once a graph.
   */
  transit_route_cover: info({
    streets: count,
    onRoute: count,
    shapes: count,
    edges: count,
  }),
  /**
   * scripts/qa/transit-buses.ts (just check-transit-buses) ran its phases (preset, clock, live) on the
   * game: how many checks, the names of those that failed, the result file and the wall seconds.
   */
  transit_buses_checked: info({
    phases: z.array(z.string()),
    checks: count,
    failed: z.array(z.string()),
    out: z.string(),
    seconds: count,
  }),
  /**
   * scripts/qa/toei-bus-match.ts walked the 都営バス patterns through the game's street graph with the
   * route matcher (src/transit/routeMatch.ts, knowledge/transit-route-match.md): the clock the
   * regulations were judged at, how the walks out of their windows ended (terminus, edge, lost,
   * stalled), the windows (z16
   * tiles) walked and those with a GSI tile missing, the shape metres measured, matched within the
   * corridor and bridged, the shares covered (bridges in) and matched (corridor only), the verdict of
   * design §3.1 (pass ≥ 0.95,
   * pass-with-gaps ≥ 0.8, stop; unmeasured: no tile), the unmatched metres by class, the losses and
   * bridges, the median
   * and p99 cost of one exit choice (µs), and the file with the details.
   */
  toei_bus_route_matched: info({
    patterns: count,
    clock: z.enum(["off", "weekday-08", "weekday-14"]),
    outwardEnds: counts,
    windows: count,
    windowsUnmeasured: count,
    measuredM: count,
    matchedM: count,
    bridgedM: count,
    coveredShare: z.number().min(0).max(1),
    matchedShare: z.number().min(0).max(1),
    verdict: z.enum(["pass", "pass-with-gaps", "stop", "unmeasured"]),
    byClassM: counts,
    lost: count,
    bridges: count,
    exitP50Us: count,
    exitP99Us: count,
    out: z.string(),
    seconds: count,
  }),
  /**
   * scripts/qa/traffic-hour.ts read the traffic of a page: the phase of the run (the ?time= preset or
   * the hour jumped to), the seconds into it, the game clock (JST HH:MM), the cars the target counts
   * (TrafficAI.counts().generic) and the adopted ones (the 都営バス and the roadway bicycles), the
   * target, and every car by kind (bus, truck10t, truck8t, motorbike, bicycle, taxi, car).
   */
  traffic_hour_sampled: info({
    phase: z.string(),
    elapsedS: count,
    clock: z.string(),
    cars: count,
    adopted: count,
    target: count,
    kinds: counts,
  }),
  /**
   * The street crowd at a moment of scripts/qa/crowd-hour.ts: the phase (the ?time= preset or
   * jump<h>), seconds into it, the clock (JST HH:MM), the crowd's target and the people walking, the
   * town and its residents' and daytime densities (per km²; null before a town is found), crowdScale
   * and the rain.
   */
  crowd_hour_sampled: info({
    phase: z.string(),
    elapsedS: count,
    clock: z.string(),
    target: count,
    people: count,
    town: z.string().nullable(),
    density: z.number().nullable(),
    dayDensity: z.number().nullable(),
    crowdScale: z.number(),
    raining: z.boolean(),
    /** People pushing a stroller now, of them off the streets, and the two shares (null: none set). */
    strollers: count,
    strollersOffStreet: count,
    offStreet: count,
    strollerShare: z.number().nullable(),
    strollerShareOffStreet: z.number().nullable(),
    /**
     * People with a pavement bicycle now, of them riding it, of them on a JARTIC 81 street, the people
     * walking an 81 street (riders included), and the chance and the cap now (null: none set).
     */
    pavementBikes: count,
    pavementRiders: count,
    pavementRidersOn81: count,
    on81: count,
    pavementBikeShare: z.number().nullable(),
    pavementBikeMax: count,
  }),
  // scripts/expressway.ts (the expressway compiler, knowledge/road-redesign-plan.md 4)
  expressway_osm_read: info({ ways: count, universeWays: count, nodes: count, junctions: count }),
  /** belowRuns: tunnels and cuts compiled (P9); belowDeferred: those left for later (below.ts). */
  expressway_planned: info({
    chains: count,
    runs: count,
    wanted: count,
    needed: count,
    crossings: count,
    belowRuns: count,
    belowDeferred: count,
    /**
     * Station pairs (plan.pairs entries) of two main lines touching down at the same place, not held a level apart
     * (compile.ts markSharedTouchdowns): over the whole plan, and among the runs the range needs.
     */
    untiedStations: count,
    untiedStationsNeeded: count,
  }),
  /**
   * S6 PR 7c2 (T, compile.ts cutFeet): the plan made again with the ramps' ground ends cut out of the
   * roads read, over the whole plan: the ends cut, the runs at grade taken into the viaduct beside them
   * (merged: every record with `into`, whatever the viaduct's foot then was), the ends left in a street
   * (foot-along-street), those kept, and the runs and needed runs of the new plan. Each foot once: a
   * taken-in foot is counted as merged only.
   */
  expressway_feet_cut: info({
    cut: count,
    merged: count,
    along: count,
    kept: count,
    deferred: count,
    runs: count,
    needed: count,
  }),
  /**
   * The OSM extract read (src/expressway/extract.ts): its replication timestamp against the pinned
   * one, its SHA-256, and whether a mismatch was let through by --accept-extract. R1-3: the
   * decisions' tables the build applies (`--decisions`, all by default), the first line of a build.
   */
  expressway_extract_checked: info({
    timestamp: z.string().nullable(),
    expected: z.string(),
    sha256: z.string(),
    pinned: z.boolean(),
    accepted: z.boolean(),
    decisions: z.enum(["all", "none", "feet-only", "structures-only"]),
  }),
  /** The pinned extract copied from kanto-latest (extract.ts), once, while that was still it. */
  expressway_extract_pinned: info({ file: z.string(), timestamp: z.string().nullable(), sha256: z.string() }),
  /** --range ship (src/expressway/scope.ts): the main lines and ramps of the shipped scope. */
  expressway_scope_chosen: info({ main: count, ramps: count, belowRuns: count, prunedBelow: z.boolean() }),
  /**
   * The shipped scope read off the plan (scripts/expresswayScopeProbe.ts, R1-1a 2): where the
   * operator's ways end along the shipped main lines (the cuts, the km they take out, those with an
   * operator's route ref on the far side), the unmarked ways between two operated ones, the ramps
   * scope v2 adds and drops against v1, the plan's dangling runs, the main lines whose ways fall in
   * more than one district, the refs the districts' table misses and the C2 runs the yamate box cuts.
   */
  /**
   * The districts of the written runs of a ship build from the plan (scope.ts planDistrictRuns) and
   * from the chunks (districtRunsOf), compared (R1-1a): how many written, how many differ, the first.
   */
  /**
   * What lies under the written stations outside the wards (scripts/expresswayOutsideGround.ts,
   * R1-1a): their km, those where DEM5A has the pixel, where the ground falls to DEM10B, where the
   * DEM tile is not cached, and where no gated PLATEAU prefecture's regions reach (no buildings).
   */
  expressway_outside_ground_measured: info({
    dir: z.string(),
    out: z.string(),
    outsideKm: z.number().nonnegative(),
    dem5aKm: z.number().nonnegative(),
    dem10bKm: z.number().nonnegative(),
    uncachedKm: z.number().nonnegative(),
    noPlateauKm: z.number().nonnegative(),
  }),
  /**
   * The tiles' gzip stage by stage of publishing the districts (scripts/expresswayDistrictSizes.ts,
   * R1-1a, U3): per stage the districts published, the tiles, their gzip total and the largest tile.
   */
  expressway_district_sizes_measured: info({
    dir: z.string(),
    out: z.string(),
    stages: z.array(
      z.strictObject({ districts: z.string(), tiles: count, gzipBytes: count, maxGzipBytes: count }),
    ),
  }),
  /** A --districts build (R1-1a): the stage written and the runs and chunks picked from the whole ship. */
  /**
   * Two scorecards gzipped by another node or zlib, or one without the record (compareExpresswayReports,
   * R1-1a): their gzip rows shown but not counted, and how many.
   */
  expressway_reports_gzip_unlike: warning({
    a: z.string(),
    b: z.string(),
    aEnv: z.string().nullable(),
    bEnv: z.string().nullable(),
    rows: count,
  }),
  /** A scorecard over U3's budget (budget.ts): the caps, the measured gzip, the largest tile. */
  expressway_budget_over: warning({
    label: z.string(),
    totalGzipMaxBytes: count,
    tileGzipMaxBytes: count,
    totalGzipBytes: count,
    maxTileGzipBytes: count,
    maxTile: z.string().nullable(),
    ok: z.boolean(),
  }),
  /**
   * The ends of a data folder with nothing written going on (scripts/expresswayEnds.ts, R1-1b 3.1):
   * the walls, the main lines' open ends by the end chunk's structure, their portals and ground ends,
   * the ramps' open ends and portals, the ends with a junction child at the node, those in a tunnel,
   * and against a scorecard the walls it lists that were not found and those found that it does not.
   */
  expressway_ends_counted: info({
    dir: z.string(),
    out: z.string(),
    districts: z.array(z.string()).nullable(),
    walls: count,
    mainOpen: count,
    mainOpenByStructure: z.record(z.string(), count),
    mainPortal: count,
    mainGround: count,
    rampOpen: count,
    rampPortal: count,
    withJunctionChild: count,
    tunnel: count,
    missing: z.array(z.string()),
    extra: z.array(z.string()),
    /** The ends whose answer from the tiles read when the game first can build them differs from the full one. */
    asBuiltDiffer: z.array(z.string()),
  }),
  /**
   * The end walls of a data folder probed in Node (scripts/expresswayEndWalls.ts, R1-1b): walls built
   * and the level rays at their faces that met nothing, ends skipped as hidden or in a tunnel and the
   * rays there that met nothing, ends going on as another run and those with more than PARAPET_WIDTH
   * of their face uncovered, the scorecard's mouths and those without the parent's wall or with a
   * branch line or ゼブラ painted.
   */
  expressway_end_walls_probed: info({
    dir: z.string(),
    out: z.string(),
    walls: count,
    wallMisses: count,
    /** Walls whose box top stands over another deck's underside over them, those lowered, ends left without one (A3). */
    poking: count,
    /** The same over faces level with this road, and walls where the two reads of a same partner's road part (R1-1b 追記 3 C3). */
    pokingLevel: count,
    readsPart: count,
    /** Walls counted by (b) without the faces inside the other run's own end wall (proposed, not judged). */
    pokingOffEndWalls: count,
    /** Raw (b) (any run's road, the line before 追記 4 D6), points met under − MERGE_MAX_DZ down to − SLAB, the farthest dead end of a run not counted, the widest open gap. */
    pokingRaw: count,
    deepPoints: count,
    uncountedFarthestEndM: z.number().nonnegative(),
    openM: z.number().nonnegative(),
    lowered: count,
    covered: count,
    hidden: count,
    tunnel: count,
    hiddenMisses: count,
    /** Ends going on as another run where the deck boxes the face, and those only looked at (a cut's). */
    onwardsBoxed: count,
    onwardsSeen: count,
    onwardOverWidth: count,
    mouths: count,
    mouthsBroken: count,
  }),
  expressway_districts_picked: info({ districts: z.array(z.string()), runs: count, chunks: count }),
  expressway_districts_compared: info({
    written: count,
    mismatched: count,
    mismatchedIds: z.array(z.string()),
  }),
  expressway_scope_probed: info({
    out: z.string(),
    below: z.string(),
    runBorders: z.string(),
    mainRuns: count,
    rampRuns: count,
    cuts: count,
    cutShippedKm: z.number().nonnegative(),
    operatorRefCuts: count,
    sandwichedKm: z.number().nonnegative(),
    addedRamps: count,
    addedRampKm: z.number().nonnegative(),
    lostRamps: count,
    droppedRamps: count,
    droppedWithFoot: count,
    danglingV2: count,
    mixedRuns: count,
    missingRefs: z.array(z.string()),
    boxBorderRuns: z.array(z.string()),
  }),
  /** The vertical objective of a build (P2.7-3, compile.ts Objective); v2's weights null for v1. */
  expressway_objective_chosen: info({
    objective: z.enum(["v1", "v2"]),
    gradeChange: z.number().nullable(),
    reachM: z.number().nullable(),
    reachBelowM: z.number().nullable(),
    targetScale: z.number().nullable(),
  }),
  /** The scorecard of a build (src/expressway/report.ts), written outside the data folder. */
  expressway_report_written: info({
    file: z.string(),
    plannedRuns: count,
    writtenRuns: count,
    closedRuns: count,
    unconverged: count,
    retried: count,
    bytes: count,
  }),
  /**
   * Two scorecards compared (scripts/compareExpresswayReports.ts): numbers listed, changed (timings
   * never), on one side only, and runs of the range added or removed.
   */
  expressway_reports_compared: info({
    a: z.string(),
    b: z.string(),
    fields: count,
    changed: count,
    added: count,
    removed: count,
    runsAdded: count,
    runsRemoved: count,
    /** Blocks (report partition) whose solution hash differs, and those on one side only. */
    blocksChanged: count,
    blocksAdded: count,
    blocksRemoved: count,
  }),
  /**
   * `--ramp-shift` (S6 PR 4 案 A, compile.ts solveWithRampShift): the cap, how many chains kept their
   * move, and the chains whose move was dropped for making a ramp worse.
   */
  expressway_ramps_shifted: info({ maxM: z.number(), chains: count, dropped: z.array(z.string()) }),
  /**
   * A build's not-allowed overlaps in S6's five shapes (scripts/expresswayOverlapShapes.ts), per kind
   * (parallel-ramp, changeover, other, nose): the pairs and their stations of each shape; the stations
   * of the parallel-ramp pairs joined; and with a base build, its parallel-ramp pairs joined from one
   * surface followed into this one (how many are still not allowed).
   */
  expressway_overlap_shapes: info({
    label: z.string(),
    byKind: z.record(z.string(), z.record(z.string(), z.strictObject({ pairs: count, stations: count }))),
    joinedStations: count,
    tracked: z.strictObject({ base: z.string(), pairs: count, stillNotAllowed: count }).nullable(),
  }),
  /**
   * --partition blocks (src/expressway/blocks.ts, P2.7-2): k and the least quiet margin, anchors and
   * pieces of the whole plan, the blocks the range needs, the route groups and the needed runs.
   */
  expressway_blocks_planned: info({
    quietFactor: z.number(),
    quietMinM: z.number(),
    anchors: count,
    pieces: count,
    blocks: count,
    neededBlocks: count,
    routeGroups: count,
    neededRuns: count,
  }),
  /**
   * Two builds' heights compared (scripts/compareExpresswayHeights.ts): |Δz| of b's stations against
   * a's Hermite surface, over the runs in both, near the anchors of b's report (±Q) and elsewhere,
   * and the runs that moved most.
   */
  expressway_heights_compared: info({
    a: z.string(),
    b: z.string(),
    runs: count,
    onlyA: count,
    onlyB: count,
    all: heightSpread,
    nearAnchors: heightSpread,
    elsewhere: heightSpread,
    top: z.array(
      z.strictObject({ run: z.string(), maxDzM: z.number(), s: z.number(), nearAnchor: z.boolean() }),
    ),
  }),
  /**
   * Two data folders' chunks compared byte for byte (scripts/compareExpresswayChunks.ts, P2.7-4):
   * the chunks of either, those only in one, and the ids (sorted, the first 50) of those that differ.
   */
  expressway_chunks_compared: info({
    a: z.string(),
    b: z.string(),
    chunksA: count,
    chunksB: count,
    same: count,
    differ: count,
    onlyA: count,
    onlyB: count,
    differIds: z.array(z.string()),
    onlyAIds: z.array(z.string()),
    onlyBIds: z.array(z.string()),
  }),
  /**
   * The terrain and the streets probed over the carriageway of a data folder's embankments, cuts and
   * at-grade runs (scripts/expresswayTerrainProbe.ts, P2.7-6 PR 7b): the points where the drawn
   * terrain (or only its collider) or a street's asphalt stands over the road less 2 cm, the worst
   * overM, and the chunks with the most such points (each with its worst point).
   */
  expressway_terrain_probed: info({
    dir: z.string(),
    chunks: count,
    structures: counts,
    points: count,
    terrainOut: count,
    drawnOut: count,
    colliderOut: count,
    streetOut: count,
    endTerrainOut: count,
    endStreetOut: count,
    maxOverM: z.number().nonnegative(),
    streetMaxOverM: z.number().nonnegative(),
    terrainChunks: z.array(
      z.strictObject({
        chunk: z.string(),
        structure: z.string(),
        points: count,
        maxOverM: z.number(),
        s: z.number(),
        lat: z.number(),
        lon: z.number(),
      }),
    ),
    streetChunks: z.array(
      z.strictObject({
        chunk: z.string(),
        structure: z.string(),
        points: count,
        maxOverM: z.number(),
        s: z.number(),
        lat: z.number(),
        lon: z.number(),
      }),
    ),
    endChunks: z.array(
      z.strictObject({
        chunk: z.string(),
        structure: z.string(),
        points: count,
        maxOverM: z.number(),
        s: z.number(),
        lat: z.number(),
        lon: z.number(),
      }),
    ),
    wallTopOut: count,
    wallFootOut: count,
    wallMaxOverM: z.number().nonnegative(),
    wallChunks: z.array(
      z.strictObject({
        chunk: z.string(),
        points: count,
        maxOverM: z.number(),
        s: z.number(),
        kind: z.string(),
      }),
    ),
    streetCrossings: counts,
    wideCuts: count,
    streetCuts: z.array(
      z.strictObject({
        chunk: z.string(),
        s: z.number(),
        widthM: z.number(),
        angleDeg: z.number(),
        overGroundM: z.number(),
        tunnel: z.boolean(),
        lat: z.number(),
        lon: z.number(),
      }),
    ),
    streetsUnder: z.array(
      z.strictObject({
        chunk: z.string(),
        s: z.number(),
        widthM: z.number(),
        angleDeg: z.number(),
        overGroundM: z.number(),
        tunnel: z.boolean(),
        lat: z.number(),
        lon: z.number(),
      }),
    ),
    streetTiles: count,
    durationMs: count,
  }),
  /**
   * The ramps' feet of a data folder joined to the GSI streets as the game joins them (S6 PR 7c1,
   * scripts/expresswayFeetProbe.ts): the ground ends probed and those skipped for a tile not to be
   * had, how each was joined (expresswayRoads.ts F1's rules: atGrade (a), street (b), inside (c),
   * unattached (d)), the feet whose connector breaks rule 1 (enters beside its own deck), rule 2 (its
   * first LEAD_M not straight ahead) or turns back (a street leg over 90° off the heading), each with
   * its point in the foot's (out, left), and the feet whose street leg turns more than 45°.
   */
  expressway_feet_probed: info({
    dir: z.string(),
    feet: count,
    groundRunFeet: count,
    skippedForMissingTiles: count,
    joined: z.strictObject({ atGrade: count, street: count, inside: count, unattached: count }),
    violations: count,
    violating: z.array(
      z.strictObject({
        run: z.string(),
        end: z.enum(["start", "end"]),
        rule: z.enum(["beside-deck", "not-straight", "turns-back"]),
        out: z.number(),
        left: z.number(),
      }),
    ),
    unattachedFeet: z.array(z.strictObject({ run: z.string(), end: z.enum(["start", "end"]) })),
    maxLegDeg: z.number().nonnegative(),
    steepFeet: z.array(
      z.strictObject({
        run: z.string(),
        end: z.enum(["start", "end"]),
        deg: z.number(),
        legM: z.number().nonnegative(),
        streetWidthM: z.number().nonnegative().nullable(),
      }),
    ),
    durationMs: count,
  }),
  /**
   * The street lanes over a cut's site (scripts/expresswayHoleLanes.ts, S6 PR 7c): the runs with
   * such a lane, the lanes, the longest stretch over a site, the cuts skipped for want of GSI's tiles.
   */
  /**
   * The street lanes left over an embankment's slab (scripts/expresswayLanesProbe.ts, S6 PR 7c): the
   * places (a chunk and a street), the most allowed (−1: none, a folder with no ledger), the chunks
   * skipped for want of GSI's tiles.
   */
  expressway_lanes_probed: info({
    dir: z.string(),
    places: count,
    max: z.number().int().min(-1),
    skippedForMissingTiles: count,
    list: z.array(
      z.strictObject({
        chunk: z.string(),
        s0: z.number(),
        s1: z.number(),
        lengthM: z.number().nonnegative(),
        streetM: z.number().nonnegative(),
        nearestM: z.number().nonnegative(),
      }),
    ),
    durationMs: count,
  }),
  expressway_hole_lanes_measured: info({
    dir: z.string(),
    runs: count,
    lanes: count,
    longestM: z.number().nonnegative(),
    skippedForMissingTiles: count,
    byRun: z.array(z.strictObject({ run: z.string(), lanes: count, longestM: z.number().nonnegative() })),
  }),
  /**
   * P2.7 R1-2b PR 1 (scripts/measureSameRoad.ts): the GSI street lines the same-road rule (M1, α)
   * takes out, one a line, as joinExpressway cuts them: how many, how long, by width class, whether
   * taking them out keeps through traffic, how their stretches end, how many run along the site for
   * most of their length, and the pieces left of them inside the band and not at the foot (none is
   * the rule's line, 追記 4 K4 2).
   */
  street_same_road_measured: info({
    dir: z.string(),
    skippedForMissingTiles: count,
    lines: count,
    alphaM: count,
    extendedM: z.number().nonnegative(),
    piecesLeft: count,
    leftInBandNotFoot: count,
    leftAtFoot: count,
    byClass: counts,
    byThrough: counts,
    byEnds: counts,
    wholeAlong: count,
    partAlong: count,
    fragmentsMismatch: count,
    islands: count,
    keptByVerdict: counts,
  }),
  /**
   * P2.7 R1-2b PR 1 (scripts/expresswaySameRoadIslands.ts): the islands of the game's network round
   * the sites (components other than the largest; cut by the window's edge, closed inside it, inside
   * and of class 0 streets only), and those the same-road rule makes (count, length m, where).
   */
  street_same_road_islands_counted: info({
    dir: z.string(),
    missingTiles: count,
    windows: count,
    edge: z.strictObject({ count, lengthM: count }),
    inside: z.strictObject({ count, lengthM: count }),
    insideClass0Only: z.strictObject({ count, lengthM: count }),
    madeByRule: z.strictObject({ count, lengthM: count }),
    madeByRuleAt: z.array(z.string()),
  }),
  /**
   * P2.7 R1-2b PR 1 (scripts/expresswaySameRoadStability.ts): the same-road rule's answers over every
   * window the game builds round the car: how many windows and lines, and how many lines (alpha ones
   * apart) get more than one answer outside the edge band (none is the rule's line) or only in it.
   */
  street_same_road_stability_measured: info({
    dir: z.string(),
    missingTiles: count,
    windows: count,
    lines: count,
    alphaLines: count,
    differOutsideBand: count,
    alphaDifferOutsideBand: count,
    differInBandOnly: count,
  }),
  /**
   * P2.7 R1-2 (scripts/measureStreetBands.ts): the street segments an expressway's site runs along,
   * by R1-2a's class (memo 改訂 1, 3.3: clear, A median, A' room cap, B1 / B2 / B3 / C not given), and the
   * jumps, pavements, feet, piers and two-segment nodes round them.
   */
  street_bands_measured: info({
    dir: z.string(),
    groups: count,
    siteChunks: count,
    skippedChunksForMissingTiles: count,
    groupsWithoutRegulations: count,
    segments: count,
    totalLengthM: count,
    byClass: z.strictObject({
      clear: count,
      A: count,
      "A'": count,
      B1: count,
      B2: count,
      B3: count,
      C: count,
    }),
    lengthByClass: z.strictObject({
      clear: count,
      A: count,
      "A'": count,
      B1: count,
      B2: count,
      B3: count,
      C: count,
    }),
    fewerLanes: count,
    widened: count,
    edgeOnPavement: count,
    jumps: count,
    jumpsGrown: count,
    jumpMostBeforeM: z.number().nonnegative(),
    jumpMostAfterM: z.number().nonnegative(),
    withPavement: count,
    footNear: count,
    piersOverLanes: count,
    twoNodes: count,
    twoNodesWithStop: count,
    twoNodesWithCrossing: count,
    twoNodesWithSignal: count,
    durationMs: count,
  }),
  /**
   * Where RoadGraph.locate answers a car on a deck with another run of a data folder
   * (scripts/expresswayLocateProbe.ts, P2.7 R1-4a-1): the lane-centre points asked, those with no answer,
   * those answered otherwise than main's rule before R1-4a-1 (and of them those where main's answer was on
   * the car's own surface), the answers on the same run /
   * another run on the same surface (and of those, a lower posted limit by the asking deck's class) /
   * another surface, the pairs, where a car can be and cannot be, the mix-ups whose limits differ, and
   * per form of the fix (--forms) what it leaves and the same-surface answers it changes (and of those,
   * the points a car cannot be at: a deck over its road past MERGE_MAX_DZ within the car's height).
   */
  expressway_locate_probed: info({
    dir: z.string(),
    points: count,
    none: count,
    differsFromMain: count,
    sameSurfaceChanged: count,
    sameRun: count,
    sameSurface: count,
    sameSurfaceLowerLimit: z.object({ ownMain: count, ownRamp: count }),
    otherSurface: count,
    otherSurfacePairs: count,
    canBe: count,
    canBePairs: count,
    cannotBe: count,
    limitDiffers: count,
    forms: z
      .record(
        z.string(),
        z.object({ canBeLeft: count, cannotBeLeft: count, sameChanged: count, sameChangedCannotBe: count }),
      )
      .nullable(),
    durationMs: count,
  }),
  /**
   * The drops with no wall at their edge of a data folder (scripts/expresswayBareDrops.ts, A1 test 22):
   * the points, their pairs, and against another list the new and the gone points (the first new ones).
   */
  expressway_bare_drops_counted: info({
    dir: z.string(),
    out: z.string(),
    against: z.string().nullable(),
    points: count,
    pairs: count,
    added: count,
    gone: count,
    addedAt: z.array(z.string()),
  }),
  /**
   * A data folder's ledger written again (scripts/expresswayLedger.ts, P2.7-4): the cases, those new
   * to it, left as they were, sent back to `new` (with a previous decision), per status, accepted by
   * a rule, the seam probes, whether it has a budget, its bytes, the diagnostics re-allowed.
   */
  expressway_ledger_updated: info({
    dir: z.string(),
    seed: z.string().nullable(),
    cases: count,
    added: count,
    unchanged: count,
    reopened: count,
    statuses: z.strictObject({ new: count, accepted: count, open: count, wontfix: count, gone: count }),
    byRule: count,
    seamProbes: count,
    /**
     * The tunnels' and cuts' openings as built (S7-4a, expresswaySeams.ts BoreProbe): stretches
     * opened (by chunk), named runs with no chunk (N1), stretches on the data's wrong side, and the
     * level rays along the opened stretches where both rings round them are open (no 分離壁, not
     * walled again) and those that met a wall of the chunk's own (0 expected).
     */
    boreOpenings: z.strictObject({
      opened: count,
      noPartner: count,
      sideMismatch: count,
      wallRays: count,
      wallHits: count,
    }),
    budget: z.boolean(),
    bytes: count,
    /** report.json diagnostics whose `allowed` the new ledger turned (the file rewritten when > 0). */
    reallowed: count,
  }),
  /** Two scorecards of another range, --below mode or extract: their differences are not the compiler's. */
  expressway_reports_unlike: warning({ a: z.string(), b: z.string() }),
  expressway_dem_ready: info({ tiles: count, fetched: count }),
  expressway_objects_read: info({ roads: count, rails: count }),
  /** The joint vertical QPs (compile.ts solveComponent): components, the largest, solves, time. */
  expressway_solved: info({
    components: count,
    largestRuns: count,
    largestVariables: count,
    solves: count,
    iterations: count,
    qpMs: count,
    unconverged: count,
    /** Solves solved again at a looser dual tolerance after a first try that did not converge. */
    retried: count,
    durationS: z.number(),
  }),
  /** A run the compiler could not satisfy, or satisfied only by a fallback (allowed: in the allowlist). */
  expressway_diagnostic: warning({
    run: z.string(),
    kind: z.string(),
    detail: z.string(),
    allowed: z.boolean(),
  }),
  /** The signs on the decks (src/expressway/signPlan.ts): all, by 別表第一 number, entrances, unplaced. */
  expressway_signs_planned: info({
    signs: count,
    byId: z.record(z.string(), count),
    entrances: count,
    unplaced: count,
  }),
  /** A sign the planner found no place for (on the run, clear of the others and of a deck above). */
  expressway_sign_unplaced: warning({ run: z.string(), id: z.string(), reason: z.string() }),
  /**
   * A structure override's landmark has no deck levels that parse (structures.ts): its bridge is
   * compiled as an ordinary viaduct (設計書 4.6「deckLevels が無ければ通常生成に落として警告」).
   */
  expressway_structure_missing: warning({ landmarkId: z.string(), hasEntry: z.boolean() }),
  /** How each structure deck met its deck levels (the 3 m rule and the compiled deck's distance). */
  expressway_structure_built: info({
    deck: z.string(),
    run: z.string(),
    osmM: z.number(),
    planM: z.number(),
    zM: z.number(),
  }),
  /**
   * The ledger a build decides `allowed` with (P2.7-4): the file (the output folder's as kept, or
   * --ledger; null: none, the rules alone), its cases, and the diagnostics allowed and not.
   */
  expressway_ledger_read: info({
    file: z.string().nullable(),
    cases: count,
    allowed: count,
    notAllowed: count,
  }),
  expressway_written: info({
    range: z.string(),
    tiles: count,
    runs: count,
    chunks: count,
    stations: count,
    bytes: count,
    diagnostics: count,
    unsolved: count,
    /** Runs of the range left out of the tiles (meta.closed), main lines and ramps. */
    closedMain: count,
    closedRamps: count,
    durationS: z.number(),
  }),

  // ---------- the multi-view review (src/debug/viewHooks.ts, scripts/qa/views.ts) ----------
  /** The dev camera was put at a view (window.__game.debug.camera). */
  debug_camera_placed: info({
    lat: z.number(),
    lon: z.number(),
    fovDeg: z.number(),
    isGroundReady: z.boolean(),
  }),
  /** A bicycle (with its rider) put down by a view or by hand (window.__game.debug.targets.find). */
  debug_bicycle_placed: info({
    bicycleId: z.string(),
    variant: z.string(),
    lat: z.number(),
    lon: z.number(),
    headingDeg: z.number(),
    crankDeg: z.number(),
    isFootDown: z.boolean(),
    isLit: z.boolean(),
  }),
  /** A view's target is not in the game (an unknown id, or a renamed private list the hook reads). */
  debug_target_missing: warning({ kind: z.string(), targetId: z.string() }),
  /** A view table's page is loaded and the world streamed in around its start. */
  views_session_loaded: info({ viewTable: z.string(), start: z.string(), views: count, loadS: z.number() }),
  /** One view shot: the picture and its JSON. */
  views_shot: info({
    viewTable: z.string(),
    viewId: z.string(),
    file: z.string(),
    targetId: z.string().nullable(),
    isInView: z.boolean().nullable(),
    offCentre: z.number().nullable(),
  }),
  /** A view could not be shot (its target is not found near its start, or the page failed). */
  views_shot_failed: failedWith({ viewTable: z.string(), viewId: z.string() }),
  /** Every view of a table is shot; the contact sheet and the review template are written. */
  views_done: info({ viewTable: z.string(), round: count, shots: count, failed: count, outDir: z.string() }),
  /**
   * scripts/qa/building-feet.ts: one sample area's feet rule (src/world/buildingFeet.ts) — the
   * buildings within the radius it read, took down (the gap closed, m: p50 / p90 / max; null: none),
   * held (base 4.5 m or more over the ground) and left unknown, those the ground stands over, and how
   * long the page took to settle (s).
   */
  building_feet_area: info({
    area: z.string(),
    settleS: z.number(),
    buildings: count,
    lowered: count,
    held: count,
    unknown: count,
    buried: count,
    gapP50: z.number().nullable(),
    gapP90: z.number().nullable(),
    gapMax: z.number().nullable(),
  }),
  /** scripts/qa/building-feet.ts: an area's page failed (it is left out of the file). */
  building_feet_area_failed: failedWith({ area: z.string() }),
  /** scripts/qa/guideBoards.ts: one place's 案内標識 plans and drawn faces written. */
  guide_boards_dumped: info({
    place: z.string(),
    plans: count,
    durationMs: z.number(),
    /**
     * The BoardFacePool's drawing steps while the place settled (G5 on): how many, the first two
     * (the warm-up) and the rest's median and longest, ms; and FrameWork's longest slice. Absent
     * before G5 and for the fixed boards.
     */
    steps: count.optional(),
    warmupStepMs: z.array(z.number()).optional(),
    steadyMedianStepMs: z.number().optional(),
    steadyMaxStepMs: z.number().optional(),
    maxSliceMs: z.number().optional(),
  }),
  /** scripts/qa/guideBoards.ts: a place has no dump under the label compared against. */
  guide_boards_no_baseline: warning({ place: z.string(), against: z.string() }),
  /** scripts/qa/guideBoards.ts: placements and faces compared with an earlier label (changes: 108 series). */
  guide_boards_compared: info({ label: z.string(), against: z.string(), changed: count }),
  /** A review round compared with the one before (scripts/qa/reviewLoop.ts). */
  review_round_checked: info({
    viewTable: z.string(),
    round: count,
    newBlocking: count,
    gone: count,
    openCritical: count,
    verdict: z.enum(["converged", "continue", "escalate"]),
    reason: z.string(),
  }),
} as const;

export type LogEvents = typeof LOG_EVENTS;
export type LogEventName = keyof LogEvents;
export type LogLevel = "info" | "warn" | "error";
/** The events written at `level` (log() takes the info ones, warn() the warn ones…). */
export type EventsAt<L extends LogLevel> = {
  [E in LogEventName]: LogEvents[E]["level"] extends L ? E : never;
}[LogEventName];
/** What a call site passes for `event` (optional fields may be left out or undefined). */
export type LogFields<E extends LogEventName> = z.input<LogEvents[E]["fields"]>;

/** The line's own keys, around every event's fields. */
export const LogBaseSchema = z.strictObject({
  ts: z.iso.datetime(),
  level: z.enum(["info", "warn", "error"]),
  event: z.string().regex(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/),
  /** The page load (= traffic.ts SESSION, kept on saved violations) or the script run. */
  traceId: z.string().min(1),
  /** The code that wrote the line: `<commit>[+<uncommitted-change hash>]@<version>` (buildLabel.ts). */
  build: z.string().min(1),
  /** The unit of work the event belongs to (`<kind>-<key>`: vio-…, post-…, pursuit-3, warp-2…). */
  spanId: z.string().min(1).optional(),
  /** The span that caused `spanId`'s (a post's violation, a stop's pursuit). */
  parentId: z.string().min(1).optional(),
});
export const BASE_KEYS = Object.keys(LogBaseSchema.shape) as ReadonlyArray<
  keyof z.infer<typeof LogBaseSchema>
>;

/**
 * A whole line of `event` (base keys and its fields): what tests and tools parse a line with.
 * Typed as a plain ZodObject: inferring it over every event makes tsc give up (TS2590) once the
 * event list grows (seen with the signboard and rooftop events together).
 */
export function entrySchema<E extends LogEventName>(event: E): z.ZodObject {
  return LogBaseSchema.extend(LOG_EVENTS[event].fields.shape).extend({ event: z.literal(event) });
}
