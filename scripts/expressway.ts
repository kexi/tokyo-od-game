// Build-time expressway compiler (knowledge/road-redesign-plan.md 4): OSM motorway / motorway_link from the Geofabrik Kanto
// extract → plan and vertical alignment within 道路構造令 (src/expressway/) → public/data/expressway/
// <x>-<y>.json (z14 tiles of ≤ 300 m chunks) and meta.json. The ground constraints read GSI DEM
// tiles exactly as the game does (scripts/demTiles.ts), cached under .cache/gsi-dem.
// Run: pnpm exec tsx scripts/expressway.ts [--range hamazakibashi,rainbow,azabudai|all|ship] [--below pruned|all] [--ledger <path>]
//   [--partition components|blocks [--quiet-factor <k>]]
//   [--pbf <path>] [--out <dir>] [--report <path> [--label <name>] [--baseline <path>]] [--accept-extract]
// (--range takes one or more named ranges joined by commas; the default is DEFAULT_RANGES.)
// Structure overrides (src/expressway/structures.ts): the deck levels of the landmarks in
// public/data/landmarks.json (レインボーブリッジ) pin the decks they carry, and the street ways they
// name are compiled too. Build order: landmarks (just make-all-landmark-models) → this script.
// (--out writes somewhere else than public/data/expressway, e.g. to measure --range all.)
// (the OSM extract is the one just fetch-regs caches in .cache/osm; it is downloaded if missing).
// P2.7-1: --range ship builds the shipped scope (src/expressway/scope.ts: the urban expressway over
// the 23 wards and its ramps); --below all compiles every tunnel and cut (no pruneBelow, to measure
// only); --report <path> writes the scorecard (src/expressway/report.ts) there, outside the data
// folder (it has timings), with --label naming it; --baseline <path> also writes it without the
// timings (the committed tests/fixtures/expresswayScorecard.ship.json). The extract is pinned
// (src/expressway/extract.ts): the build reads .cache/osm/kanto-<timestamp>.osm.pbf, copied once
// from kanto-latest.osm.pbf while that is still the pinned extract; another extract stops the
// build unless --accept-extract is given.
// P2.7-2: --partition blocks cuts the main lines at anchors in their quiet stretches and solves block
// by block (src/expressway/blocks.ts; measuring only, like --below all it needs --out), with
// --quiet-factor <k> the anchors' margin (assumptions.BLOCK_QUIET_FACTOR by default). The default,
// --partition components, solves each component in one QP as before.
// P2.7-3: --objective v2 aims the decks at the design ground line and charges grade changes in L1
// (compile.ts Objective), with --grade-change <w> (vertical.ts W_GRADE_CHANGE), --reach <m> and
// --reach-below <m> (assumptions.DESIGN_GROUND_REACH) and --target-scale <k> (W_TARGET × k).
// P2.7-5 made v2 the default; --objective v1 (the objective before it) is for comparing and needs --out.
// P2.7-6 (S6), the default since S6 PR 7c: --structures height (the structures from the solved height),
// --ground compile (the runs at grade, needs height), --touchdown all (every class's pairs coming down
// to the same place let go) and --companions on at --companion-weight 1 (main lines beside each other
// held to one height; the station pairs go to <report>.companions.json). The values before them
// (tags, skip, mains, off) and another weight are for comparing and need --out; `--structures tags`
// alone is the build before PR 7c. S6 PR 4's --ramp-shift <m> and --nose-surface overlap and PR 6's
// --hold-mains on stay measuring only (see knowledge).
// P2.7-4 (format 6): meta.json is the tiles' index; each tile carries its chunks, the summaries of
// their runs and the entrances whose street end lies in it; report.json the build's record (runs,
// diagnostics, closed runs, the solver, the blocks with the dataHash of their chunks). A diagnostic
// is allowed by the rules (allowlist.ts) or by the ledger (ledger.json of the output folder, kept
// across the rebuild, or --ledger <path>), which scripts/expresswayLedger.ts writes.
// P2.7-6 PR 1: --structures height (the default since S6 PR 7c) draws a viaduct-tagged run's stretches
// as viaduct, embankment or cut from its solved height (src/expressway/heightStructures.ts) and names
// "height-structures" in meta's features; --structures tags (comparing, --out) draws them by the tags.
import {
  belowJoinsRefusal,
  type Decisions,
  decisionsRefusal,
  decisionTablesOf,
  districtsRefusal,
  flagFormRefusal,
  portalApproachRefusal,
  shippedFolderRefusal,
} from "./expresswayGuards";
import { scorecardViolationsOf } from "./expresswayScorecardViolations.ts";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { AreaIndex, tokyo23Only, type AreaFile } from "../src/geo/areas.ts";
import {
  checkExtract,
  EXPECTED_EXTRACT_SHA256,
  EXPECTED_EXTRACT_TIMESTAMP,
  pinnedExtractName,
} from "../src/expressway/extract.ts";
import { isAllowed } from "../src/expressway/allowlist.ts";
import { caseContextOf, type Ledger, ledgerVerdict, rampFloorOf } from "../src/expressway/ledger.ts";
import { BLOCK_QUIET_FACTOR, COMPANIONS, HEIGHT_STRUCTURES } from "../src/expressway/assumptions.ts";
import { surfaceAt } from "../src/expressway/profile.ts";
import { buildReport, type PlannedRun, type Report, trackingOf } from "../src/expressway/report.ts";
import { planDistrictRuns, scopeExtent, shipRuns } from "../src/expressway/scope.ts";
import { DEFAULT_RANGES, parseRanges, RANGES } from "../src/expressway/ranges.ts";
import { packTiles } from "../src/expressway/files.ts";
import {
  assignDistricts,
  DISTRICTS,
  type District,
  districtRunsOf,
  districtsOf,
  pickWritten,
} from "../src/expressway/districts.ts";
import type { Structure } from "../src/expressway/structures.ts";
import { DECK_LEVELS_VERSION } from "../src/world/deckLevels.ts";
import {
  type BlockSummary,
  type Plan,
  type CrossObject,
  type FootRecord,
  groundPoints,
  OBJECTIVE_V1,
  OBJECTIVE_V2,
  type Objective,
  mainLineHoles,
  planNetwork,
  portalApproachEnds,
  loweredApproaches,
  unplannedChains,
  untiedPairs,
  solveWithRampShift,
  type CompileResult,
  solvePlan,
} from "../src/expressway/compile.ts";
import {
  CROSS_STRIDE,
  PIER_STRIDE,
  STATION_STRIDE,
  type XwBlockRecord,
  type XwBuildRecord,
  type XwDeferredFoot,
  type XwChunk,
  type XwMeta,
  XW_FEATURES,
  XW_RECORD_VERSION,
  XW_VERSION,
} from "../src/expressway/format.ts";
import { tileKey } from "../src/expressway/geo.ts";
import { planSigns } from "../src/expressway/signPlan.ts";
import { log, warn } from "../src/log.ts";
import { BuildDem } from "./demTiles.ts";
import { DISTRICTS_FILE } from "./expresswayFiles.ts";
import { bordersOf, endsOf, stagesOf } from "./expresswayShipScore.ts";
import { isBay, readExpresswayInput, readStructures, UNIVERSE } from "./expresswayNetwork.ts";
import { readNodeCoords, readNodeCoordsWhere, readReplicationTimestamp, readWays } from "./osm-pbf.ts";

const started = performance.now();
const OUT_DEFAULT = join(import.meta.dirname, "..", "public", "data", "expressway");
const OSM_EXTRACT = "https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf";
const OSM_DIR = join(import.meta.dirname, "..", ".cache", "osm");
/** What just fetch-regs keeps fresh (re-downloaded in place once a week old): never read directly. */
const OSM_LATEST = join(OSM_DIR, "kanto-latest.osm.pbf");
/** The pinned copy the expressway is built from (extract.ts). */
const OSM_PINNED = join(OSM_DIR, pinnedExtractName());
const USER_AGENT = "tokyo-od-game-databuild/0.1 (+https://github.com/kexi/tokyo-od-game)";
const Z = 14;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const hasFile = (path: string) =>
  stat(path).then(
    (s) => s.size > 0,
    () => false,
  );

async function download(path: string): Promise<void> {
  log("download", { url: OSM_EXTRACT });
  const res = await fetch(OSM_EXTRACT, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`${OSM_EXTRACT}: HTTP ${res.status}`);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, new Uint8Array(await res.arrayBuffer()));
}

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Raw and gzip bytes of a file's text (the scorecard's size). */
const sizeOf = (text: string) => ({ raw: Buffer.byteLength(text), gzip: gzipSync(text).length });

/**
 * report.json's blocks (P2.7-4 5.5): each block's runs and the SHA-256 of the JSON of their chunks
 * as written (run id, then k), so the ledger can tell a block that did not change from one that did.
 * Why not the solver's hash: it is of the unrounded solution, which a 1e-12 m wobble changes.
 */
function blockRecords(blocks: ReadonlyArray<BlockSummary>, chunks: ReadonlyArray<XwChunk>): XwBlockRecord[] {
  const byRun = new Map<string, XwChunk[]>();
  for (const c of chunks) byRun.set(c.run, [...(byRun.get(c.run) ?? []), c]);
  return blocks.map((b) => {
    const written = b.members.flatMap((run) => (byRun.get(run) ?? []).toSorted((x, y) => x.k - y.k));
    const text = JSON.stringify(written);
    return { id: b.id, runs: b.members, dataHash: sha256Of(new TextEncoder().encode(text)) };
  });
}

/**
 * The extract to build from: --pbf as given; else the pinned copy, made from kanto-latest (downloaded
 * if missing) when that is still the pinned extract (timestamp and SHA-256). With --accept-extract
 * and no pinned copy, kanto-latest itself. Why copy and not link: fetch-regs rewrites kanto-latest
 * in place, which a link would follow. kanto-latest is never removed (worktrees share .cache/osm).
 */
async function extract(given: string | undefined, accept: boolean): Promise<Uint8Array> {
  if (given) return new Uint8Array(await readFile(given));
  if (await hasFile(OSM_PINNED)) return new Uint8Array(await readFile(OSM_PINNED));
  if (!(await hasFile(OSM_LATEST))) await download(OSM_LATEST);
  const latest = new Uint8Array(await readFile(OSM_LATEST));
  const timestamp = readReplicationTimestamp(latest);
  const isPinned = timestamp === EXPECTED_EXTRACT_TIMESTAMP && sha256Of(latest) === EXPECTED_EXTRACT_SHA256;
  if (!isPinned) {
    const check = checkExtract(timestamp, accept, sha256Of(latest));
    if (!check.ok) throw new Error(`${check.reason} (no ${OSM_PINNED})`);
    return latest;
  }
  const partial = `${OSM_PINNED}.partial`;
  await copyFile(OSM_LATEST, partial);
  await rename(partial, OSM_PINNED);
  log("expressway_extract_pinned", { file: OSM_PINNED, timestamp, sha256: EXPECTED_EXTRACT_SHA256 });
  return latest;
}

const rangeArg = arg("range") ?? DEFAULT_RANGES.join(",");
const { names: rangeNames, boxes: ranges, scope } = parseRanges(arg("range"));
const belowArg = arg("below") ?? "pruned";
const isBelowMode = belowArg === "pruned" || belowArg === "all";
if (!isBelowMode) throw new Error(`unknown --below ${belowArg} (pruned, all)`);
const below = belowArg as "pruned" | "all";
const reportPath = arg("report");
const baselinePath = arg("baseline");
const partitionArg = arg("partition") ?? "components";
const isPartitionMode = partitionArg === "components" || partitionArg === "blocks";
if (!isPartitionMode) throw new Error(`unknown --partition ${partitionArg} (components, blocks)`);
const partitionMode = partitionArg as "components" | "blocks";
const quietFactor = Number(arg("quiet-factor") ?? BLOCK_QUIET_FACTOR.value);
// P2.7-5: v2 is the default (the decks do not follow the DEM's bumps); v1 stays to compare against.
const objectiveArg = arg("objective") ?? "v2";
const isObjectiveKind = objectiveArg === "v1" || objectiveArg === "v2";
if (!isObjectiveKind) throw new Error(`unknown --objective ${objectiveArg} (v1, v2)`);
// S6 PR 7a: --ground-target-scale <k> (the runs at grade's target weight × k) and --ground-band <m> (their
// band) sweep N2 like the v2 weights: measuring only.
const V2_FLAGS = [
  "grade-change",
  "reach",
  "reach-below",
  "target-scale",
  "ground-target-scale",
  "ground-band",
];
const v2Flags = V2_FLAGS.filter((name) => arg(name) !== undefined);
const isV1WithV2Flags = objectiveArg === "v1" && v2Flags.length > 0;
if (isV1WithV2Flags) throw new Error(`--${v2Flags[0]} is for --objective v2`);
/** A v2 weight from its flag, or the assumed one; a flag that is no positive number stops the build. */
const v2Number = (name: string, fallback: number) => {
  const text = arg(name);
  if (text === undefined) return fallback;
  const value = Number(text);
  const isPositive = Number.isFinite(value) && value > 0;
  if (!isPositive) throw new Error(`--${name} ${text}: not a positive number`);
  return value;
};
const objective: Objective =
  objectiveArg === "v1"
    ? OBJECTIVE_V1
    : {
        kind: "v2",
        gradeChange: v2Number("grade-change", OBJECTIVE_V2.gradeChange),
        reachM: {
          viaduct: v2Number("reach", OBJECTIVE_V2.reachM.viaduct),
          below: v2Number("reach-below", OBJECTIVE_V2.reachM.below),
        },
        targetScale: v2Number("target-scale", OBJECTIVE_V2.targetScale),
      };
// P2.7-6 PR 1: --structures height draws a viaduct-tagged run's stretches as viaduct, embankment or
// cut from its solved height (src/expressway/heightStructures.ts), the default since S6 PR 7c; tags
// (the structures by OSM's tags, as before) is for comparing (--out).
const structuresArg = arg("structures") ?? "height";
const isStructuresMode = structuresArg === "tags" || structuresArg === "height";
if (!isStructuresMode) throw new Error(`unknown --structures ${structuresArg} (tags, height)`);
const structuresMode = structuresArg as "tags" | "height";
// S6 PR 2: --ground compile compiles the runs at grade of a chain with a compiled run (needs --structures
// height), the default since S6 PR 7c; skip is for comparing (--out).
// Why the defaults follow --structures: `--structures tags` alone is the build before S6 PR 7c (no runs at
// grade, mains, companions off), so it compares with the old shipped data file for file.
const isHeightDefault = structuresMode === "height";
const groundArg = arg("ground") ?? (isHeightDefault ? "compile" : "skip");
const isGroundModeArg = groundArg === "skip" || groundArg === "compile";
if (!isGroundModeArg) throw new Error(`unknown --ground ${groundArg} (skip, compile)`);
const groundMode = groundArg as "skip" | "compile";
const isGroundWithoutHeight = groundMode === "compile" && structuresMode !== "height";
if (isGroundWithoutHeight) throw new Error("--ground compile needs --structures height");
// S6 PR 3: --touchdown all lets go the pairs of every class coming down to the same place; --companions on
// holds main lines running beside each other to one height at --companion-weight (1 by default). Both
// the default since S6 PR 7c; mains, off and another weight are for comparing (--out).
const touchdownArg = arg("touchdown") ?? (isHeightDefault ? "all" : "mains");
const isTouchdownArg = touchdownArg === "mains" || touchdownArg === "all";
if (!isTouchdownArg) throw new Error(`unknown --touchdown ${touchdownArg} (mains, all)`);
const touchdownMode = touchdownArg as "mains" | "all";
const companionsArg = arg("companions") ?? (isHeightDefault ? "on" : "off");
const isCompanionsArg = companionsArg === "off" || companionsArg === "on";
if (!isCompanionsArg) throw new Error(`unknown --companions ${companionsArg} (off, on)`);
const companionWeight = Number(arg("companion-weight") ?? "1");
const isWeightBad = !(companionWeight > 0);
if (isWeightBad) throw new Error(`--companion-weight must be > 0`);
const isCompanions = companionsArg === "on";
const isCompanionsInBlocks = isCompanions && partitionMode === "blocks";
if (isCompanionsInBlocks) throw new Error("--companions on needs --partition components");
// S6 PR 7a2: --low-span-soffit <m>, the low spans' lowest soffit (LOW_SPAN_SOFFIT_MIN), for a sweep
// (measuring only, with --out; 99 turns the rule off). Only with --structures height.
const lowSpanArg = arg("low-span-soffit");
const lowSpanSoffitM = lowSpanArg === undefined ? null : Number(lowSpanArg);
const isLowSpanBad = lowSpanSoffitM !== null && !(lowSpanSoffitM > 0);
if (isLowSpanBad) throw new Error("--low-span-soffit must be > 0 (m)");
const isLowSpanWithoutHeight = lowSpanSoffitM !== null && structuresMode !== "height";
if (isLowSpanWithoutHeight) throw new Error("--low-span-soffit needs --structures height");
// S6 PR 4: --ramp-shift <m> moves a ramp off the main line it meets where the two overlap apart in height
// (案 A, from a first solve, by m at most); --nose-surface overlap holds two runs that meet at a node one
// surface wherever they overlap (案 B).
const rampShiftArg = arg("ramp-shift");
const rampShiftM = rampShiftArg === undefined ? null : Number(rampShiftArg);
const isRampShiftBad = rampShiftM !== null && !(rampShiftM > 0);
if (isRampShiftBad) throw new Error(`--ramp-shift must be > 0 (m)`);
const noseArg = arg("nose-surface") ?? "nose";
const isNoseArg = noseArg === "nose" || noseArg === "overlap";
if (!isNoseArg) throw new Error(`unknown --nose-surface ${noseArg} (nose, overlap)`);
const noseMode = noseArg as "nose" | "overlap";
const isRampShiftInBlocks = rampShiftM !== null && partitionMode === "blocks";
if (isRampShiftInBlocks) throw new Error("--ramp-shift needs --partition components");
// S6 PR 6: --hold-mains on counts a main line off its own line near a ramp's junction as the ramp's soft
// miss (the ramp steps on before the main line gives way).
const holdArg = arg("hold-mains") ?? "off";
const isHoldArg = holdArg === "off" || holdArg === "on";
if (!isHoldArg) throw new Error(`unknown --hold-mains ${holdArg} (off, on)`);
const holdMode = holdArg as "off" | "on";
const isHoldInBlocks = holdMode === "on" && partitionMode === "blocks";
if (isHoldInBlocks) throw new Error("--hold-mains on needs --partition components");
// R1-1a: --run-borders cut also cuts the runs where the operator's ways end (U10, the far side not
// shipped) and where the district of the ref changes (1 | K1, a seam); measuring only until S7-6.
const runBordersArg = arg("run-borders") ?? "keep";
const isRunBordersArg = runBordersArg === "keep" || runBordersArg === "cut";
if (!isRunBordersArg) throw new Error(`unknown --run-borders ${runBordersArg} (keep, cut)`);
const isRunBordersCut = runBordersArg === "cut";
// R1-1a: --districts central,east,… (a stage: central, + east, + yamate, + outside) writes the shipped
// runs of those districts alone (the districts from the plan, districts.ts districtsOf). The whole ship
// is compiled and its signs planned; the runs are picked just before they are written (review 1 B4),
// so each written chunk is the whole ship's byte for byte (T8).
// S7-3: --below-junctions compile compiles the below runs met at a junction or a loop's seam (defer, the
// default, leaves them out as since P9); measuring only until S7-6.
const belowJoinsArg = arg("below-junctions") ?? "defer";
const belowJoinsReason = belowJoinsRefusal(belowJoinsArg, structuresMode, groundMode, partitionMode);
if (belowJoinsReason) throw new Error(belowJoinsReason);
const isBelowJoinsCompile = belowJoinsArg === "compile";
// S7-2: --portal-approach cut lowers the runs at grade before a tunnel's portal as cuts (off, the
// default, leaves them on the ground's band); measuring only until S7-6.
const portalApproachArg = arg("portal-approach") ?? "off";
const portalApproachReason = portalApproachRefusal(portalApproachArg, belowJoinsArg);
if (portalApproachReason) throw new Error(portalApproachReason);
const isPortalApproachCut = portalApproachArg === "cut";
// R1-3: --decisions all|none|feet-only|structures-only names the decisions' tables applied (all, the
// default, both: footDeferrals.ts and structureDecisions.ts); measuring only, the rows stay through R1.
const decisionsFormReason = flagFormRefusal(process.argv, "decisions");
if (decisionsFormReason) throw new Error(decisionsFormReason);
const decisionsArg = arg("decisions") ?? "all";
const decisionsReason = decisionsRefusal(decisionsArg);
if (decisionsReason) throw new Error(decisionsReason);
const decisionsMode = decisionsArg as Decisions;
const decisionTables = decisionTablesOf(decisionsMode);
const districtsArg = arg("districts");
const districtsReason = districtsRefusal(districtsArg, scope === "ship", isRunBordersCut, DISTRICTS);
if (districtsReason) throw new Error(districtsReason);
const districtsWanted = districtsArg === undefined ? null : new Set(districtsArg.split(","));
// --below all (P2.7-1), blocks (P2.7-2), v1, a sweep of the v2 weights and the structures by height
// (P2.7-6) move the decks: measuring only, never into the shipped folder.
const refusal = shippedFolderRefusal({
  hasOut: arg("out") !== undefined,
  isBelowAll: below === "all",
  isBlocks: partitionMode === "blocks",
  isV1: objective.kind === "v1",
  v2Flags,
  isTags: structuresMode === "tags",
  isGroundSkip: groundMode === "skip",
  isTouchdownMains: touchdownMode === "mains",
  isCompanionsOff: !isCompanions,
  isCompanionWeight: arg("companion-weight") !== undefined,
  isRampShift: rampShiftM !== null,
  isNoseOverlap: noseMode === "overlap",
  isHoldMains: holdMode === "on",
  isLowSpanSweep: lowSpanSoffitM !== null,
  isRunBordersCut,
  isBelowJoinsCompile,
  isPortalApproachCut,
  isDecisionsOff: decisionTables !== null,
});
if (refusal) throw new Error(refusal);
const stagesMs: Record<string, number> = {};
let stageStarted = performance.now();
/** Time since the last stage ended, booked to `name` (the scorecard's stagesMs). */
const endStage = (name: string) => {
  const now = performance.now();
  stagesMs[name] = now - stageStarted;
  stageStarted = now;
};

// 0. Structures: the deck levels the landmark build wrote (scripts/expresswayNetwork.ts readStructures).
// --no-structures builds without them (to compare a bridge pinned to its levels with the plain viaduct).
const structures: Structure[] = await readStructures(!process.argv.includes("--no-structures"));
const OUT = arg("out") ?? OUT_DEFAULT;
const acceptExtract = process.argv.includes("--accept-extract");
const file = await extract(arg("pbf"), acceptExtract);
const timestamp = readReplicationTimestamp(file);
const sha256 = sha256Of(file);
const extractCheck = checkExtract(timestamp, acceptExtract, sha256);
log("expressway_extract_checked", {
  timestamp,
  expected: EXPECTED_EXTRACT_TIMESTAMP,
  sha256,
  pinned: timestamp === EXPECTED_EXTRACT_TIMESTAMP && sha256 === EXPECTED_EXTRACT_SHA256,
  accepted: acceptExtract,
  decisions: decisionsMode,
});
if (!extractCheck.ok) throw new Error(extractCheck.reason);
endStage("extract");

// 1. Motorways of the region, and those of the universe (scripts/expresswayNetwork.ts).
const { net, outsideNodes, phoneOrBay, streetIds } = readExpresswayInput(file, structures);

endStage("osm");

// 2. Plan alignment and what the range depends on. --range ship picks the runs by scope.ts from
// the whole plan; the 23 wards are the e-Stat town polygons the game uses (public/data/areas.json).
const isShip = scope === "ship";
const hasWards = isShip || reportPath !== undefined;
// The 23 wards alone: 千葉市中央区's towns (areas.json since the chiba-chuo play region) are not
// the 都市高速's scope, and would take 京葉道路 into it.
const areas = hasWards
  ? new AreaIndex(
      tokyo23Only(
        JSON.parse(
          await readFile(join(import.meta.dirname, "..", "public", "data", "areas.json"), "utf8"),
        ) as AreaFile,
      ),
    )
  : null;
const inWards = (lon: number, lat: number) => areas?.lookup(lat, lon) != null;
/** The shipped runs (all of them: --districts picks among the written ones, not here). */
const shipWanted = (p: Plan) => shipRuns(p, inWards).all;
const planOptions: Parameters<typeof planNetwork>[4] = {
  pruneBelow: below === "pruned",
  partition: partitionMode,
  quietFactor,
  structures: structuresMode,
  ground: groundMode,
  touchdown: touchdownMode,
  noseSurface: noseMode,
  holdMains: holdMode,
  ...(arg("ground-target-scale") !== undefined
    ? { groundTargetScale: v2Number("ground-target-scale", 1) }
    : {}),
  ...(arg("ground-band") !== undefined ? { groundBandM: v2Number("ground-band", 1.5) } : {}),
  ...(lowSpanSoffitM !== null ? { lowSpanSoffitM } : {}),
  ...(isCompanions ? { companionWeight } : {}),
  ...(isShip ? { wanted: (p) => shipWanted(p) } : {}),
  ...(isRunBordersCut ? { runBorders: "cut" as const } : {}),
  ...(isBelowJoinsCompile ? { belowJoins: "compile" as const } : {}),
  ...(isPortalApproachCut ? { portalApproach: "cut" as const } : {}),
  ...decisionTables,
};
// Planned again with the ramps moved (--ramp-shift) once the first solve says where.
// With --ground compile the plan is made again once the roads are read (S6 PR 7c2, below): the
// expressway_planned, expressway_blocks_planned and expressway_scope_chosen lines here are the first
// plan's; expressway_feet_cut gives the second plan's runs and needed runs.
let plan = planNetwork(net, outsideNodes, ranges, structures, planOptions);
// Asked again of the finished plan (the same set: shipRuns is pure), for the log and the scorecard.
let chosenShip = isShip ? shipRuns(plan, inWards) : null;
if (chosenShip !== null) {
  log("expressway_scope_chosen", {
    main: chosenShip.main.size,
    ramps: chosenShip.ramps.size,
    belowRuns: [...chosenShip.all].filter((id) => plan.runs.get(id)!.below).length,
    prunedBelow: below === "pruned",
  });
}
const part = plan.partition;
if (part) {
  log("expressway_blocks_planned", {
    quietFactor: part.quietFactor,
    quietMinM: part.quietMinM,
    anchors: part.anchors.length,
    pieces: part.pieces.runs.size,
    blocks: part.pieces.components.size,
    neededBlocks: part.neededBlocks.length,
    routeGroups: part.routeGroups.length,
    neededRuns: part.neededRuns.length,
  });
}
let untied = untiedPairs(plan);
log("expressway_planned", {
  chains: plan.chains.size,
  runs: plan.runs.size,
  wanted: plan.wanted.size,
  needed: plan.needed.length,
  crossings: plan.crossings.length,
  belowRuns: [...plan.runs.values()].filter((r) => r.below).length,
  belowDeferred: plan.belowDeferred.length,
  untiedStations: plan.pairs.filter((p) => p.untied).length,
  untiedStationsNeeded: untied.reduce((n, p) => n + p.stations, 0),
});
endStage("plan");

// 3. The ground under the needed runs.
const dem = new BuildDem();
const points = groundPoints(plan);
const demTiles = await dem.prefetch(points);
log("expressway_dem_ready", { tiles: demTiles, fetched: dem.fetched });
endStage("dem");

// 4. Roads and railways at ground level under the needed runs (z16 cells around their stations).
const cellKey = (lon: number, lat: number) => tileKey(lon, lat, 16);
const cells = new Set<string>();
for (const [lon, lat] of points) {
  for (const [dx, dy] of [
    [0, 0],
    [0.004, 0],
    [-0.004, 0],
    [0, 0.0035],
    [0, -0.0035],
  ])
    cells.add(cellKey(lon + dx, lat + dy));
}
const nearCoords = readNodeCoordsWhere(file, (lon, lat) => cells.has(cellKey(lon, lat)));
const isAtGround = (t: Record<string, string>) =>
  (t.bridge ?? "no") === "no" &&
  (t.tunnel ?? "no") === "no" &&
  (Number.parseInt(t.layer ?? "0", 10) || 0) === 0;
const ROAD = /^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$/;
const RAIL = /^(rail|light_rail|subway|narrow_gauge|tram)$/;
const isCrossed = (t: Record<string, string>) =>
  isAtGround(t) && (ROAD.test(t.highway ?? "") || RAIL.test(t.railway ?? ""));
const crossWays = readWays(file, isCrossed, (refs) => refs.some((r) => nearCoords.has(r)));
const missing = new Set(crossWays.flatMap((w) => w.refs).filter((r) => !nearCoords.has(r)));
const farCoords = missing.size > 0 ? readNodeCoords(file, missing) : new Map<number, [number, number]>();
const objects: CrossObject[] = crossWays
  .map((w) => ({
    kind: (RAIL.test(w.tags.railway ?? "") ? "rail" : "road") as CrossObject["kind"],
    id: w.id,
    pts: w.refs.map((r) => nearCoords.get(r) ?? farCoords.get(r)).filter((c): c is [number, number] => !!c),
  }))
  .filter((o) => o.pts.length >= 2)
  .sort((a, b) => a.id - b.id);
log("expressway_objects_read", {
  roads: objects.filter((o) => o.kind === "road").length,
  rails: objects.filter((o) => o.kind === "rail").length,
});
// S6 PR 7c2 (T): planned again with the ramps' ground ends cut out of the roads just read (compile.ts
// cutFeet). Why a second plan: the roads are read around the first plan's runs, and the cut moves the
// run distances every pair and seam is measured from. A cut only shortens runs or leaves one out, so
// the DEM and the roads read for the first plan cover the second.
if (groundMode === "compile") {
  planOptions.feet = objects;
  plan = planNetwork(net, outsideNodes, ranges, structures, planOptions);
  chosenShip = isShip ? shipRuns(plan, inWards) : null;
  untied = untiedPairs(plan);
  await dem.prefetch(groundPoints(plan));
  const feet = plan.feet ?? [];
  // A foot taken into its viaduct counts as merged whatever the viaduct's foot then was (FootRecord.into).
  const tally = (o: string) => feet.filter((f) => f.into === undefined && f.outcome === o).length;
  log("expressway_feet_cut", {
    cut: tally("cut"),
    merged: feet.filter((f) => f.into !== undefined).length,
    along: tally("along"),
    kept: tally("kept"),
    deferred: tally("deferred"),
    runs: plan.runs.size,
    needed: plan.needed.length,
  });
}
endStage("objects");

// 5. Solve and write.
const solveStarted = performance.now();
log("expressway_objective_chosen", {
  objective: objective.kind,
  gradeChange: objective.kind === "v2" ? objective.gradeChange : null,
  reachM: objective.kind === "v2" ? objective.reachM.viaduct : null,
  reachBelowM: objective.kind === "v2" ? objective.reachM.below : null,
  targetScale: objective.kind === "v2" ? objective.targetScale : null,
});
const heightAt = (lon: number, lat: number) => dem.heightAt(lon, lat);
const pierFoot = (lon: number, lat: number) => dem.footAt(lon, lat);
let result: CompileResult;
if (rampShiftM === null) result = solvePlan(plan, heightAt, objects, { objective, pierFoot });
else {
  // 案 A end to end (compile.ts solveWithRampShift): solved on the whole components, the ramps moved, solved
  // again, the moves that made a ramp worse dropped, and the range solved from the last plan.
  const shifted = await solveWithRampShift(
    (rampOffsets) =>
      planNetwork(net, outsideNodes, ranges, structures, {
        ...planOptions,
        rampOffsets,
        rampShiftCapM: rampShiftM,
      }),
    heightAt,
    objects,
    rampShiftM,
    { objective, pierFoot },
    async (p) => {
      await dem.prefetch(groundPoints(p));
    },
  );
  plan = shifted.plan;
  result = shifted.result;
  // The scope and the let-go pairs of the plan the data comes from (PR 4 review W4).
  chosenShip = isShip ? shipRuns(plan, inWards) : null;
  untied = untiedPairs(plan);
  log("expressway_ramps_shifted", {
    maxM: rampShiftM,
    chains: shifted.moved.length,
    dropped: shifted.dropped,
  });
}
log("expressway_solved", {
  ...result.stats,
  qpMs: Math.round(result.stats.qpMs),
  durationS: Math.round((performance.now() - solveStarted) / 100) / 10,
});
endStage("solve");
// 6. Signs (G6): where each stands on the decks and what it says; the entrances for 103・104.
// R1-1a: the districts of the shipped runs, from the plan (districts.ts districtsOf: the main lines by
// their ways' refs, the ramps by the first stage whose scope takes them). The plan is their source: a
// folder's chunks carry the first way's ref alone.
const shipDistricts = isShip ? districtsOf(planDistrictRuns(plan, plan.wanted)) : null;
const isMixedCut = isRunBordersCut && (shipDistricts?.mixed.length ?? 0) > 0;
if (isMixedCut)
  throw new Error(
    `--run-borders cut left main lines of more than one district: ${shipDistricts!.mixed.join(", ")}`,
  );
const signPlan = planSigns({
  chunks: result.chunks,
  runs: result.runs,
  features: result.features,
  net,
  phones: phoneOrBay
    .filter((n) => n.tags.emergency === "phone")
    .map(({ id, lon, lat }) => ({ id, lon, lat })),
  bays: phoneOrBay.filter((n) => isBay(n.tags)).map(({ id, lon, lat }) => ({ id, lon, lat })),
});
for (const chunk of result.chunks) {
  const signs = signPlan.signs.get(chunk.id);
  if (signs) chunk.signs = signs;
  const posted = signPlan.posted.get(chunk.id);
  if (posted !== undefined) chunk.posted = posted;
}
const signCounts: Record<string, number> = {};
for (const list of signPlan.signs.values())
  for (const sign of list) signCounts[sign.id] = (signCounts[sign.id] ?? 0) + 1;
log("expressway_signs_planned", {
  signs: [...signPlan.signs.values()].reduce((n, l) => n + l.length, 0),
  byId: signCounts,
  entrances: signPlan.entrances.length,
  unplaced: signPlan.unplaced.length,
});
for (const u of signPlan.unplaced) warn("expressway_sign_unplaced", u);
endStage("signs");
// --districts: the runs of the stage asked for, picked from what the whole ship compiled and signed.
/** The shipped scope and the closed runs of the whole build, before --districts picks (the scorecard's ends). */
const wholeWanted = new Set(plan.wanted);
const wholeClosed = new Set(result.closed.map((c) => c.run));
if (districtsWanted !== null) {
  const isPicked = (id: string) => districtsWanted.has(shipDistricts!.districts.get(id) ?? "outside");
  const picked = pickWritten({ ...result, entrances: signPlan.entrances }, isPicked);
  result.chunks = picked.chunks;
  result.runs = picked.runs;
  result.closed = picked.closed;
  signPlan.entrances = picked.entrances;
  plan.wanted = new Set([...plan.wanted].filter(isPicked));
  log("expressway_districts_picked", {
    districts: [...districtsWanted].sort(),
    runs: result.runs.length,
    chunks: result.chunks.length,
  });
}
const tiles = packTiles(result.chunks, result.runs, signPlan.entrances, Z);
// The ledger (P2.7-4) mixes what the tool counts with what a review decided: a rebuild must not
// lose it, so it is read before the folder is cleared and written back right after.
const keptLedger = await readFile(join(OUT, "ledger.json"), "utf8").catch(() => null);
// Whether a departure is accepted (P2.7-4 5.8): the rules, or the folder's ledger (--ledger: another
// folder's, e.g. the default data's for a measuring build) where it decided the case within its cap.
const ledgerPath = arg("ledger");
const ledgerText = ledgerPath ? await readFile(ledgerPath, "utf8") : keptLedger;
const ledger = ledgerText === null ? null : (JSON.parse(ledgerText) as Ledger);
const caseContext = caseContextOf(result.runs, untied, result.chunks);
const verdict = ledgerVerdict(caseContext, ledger);
for (const d of result.diagnostics) d.allowed = isAllowed(d, verdict);
log("expressway_ledger_read", {
  file: ledgerPath ?? (keptLedger === null ? null : join(OUT, "ledger.json")),
  cases: ledger?.cases.length ?? 0,
  allowed: result.diagnostics.filter((d) => d.allowed && plan.needed.includes(d.run)).length,
  notAllowed: result.diagnostics.filter((d) => !d.allowed && plan.needed.includes(d.run)).length,
});
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
// Back at once, before anything else is written: a build that fails half-way must not lose it.
if (keptLedger !== null) await writeFile(join(OUT, "ledger.json"), keptLedger);
let bytes = 0;
const tileKeys = [...tiles.keys()];
const tileSizes: Array<{ bytes: number; gzipBytes: number; key: string }> = [];
for (const key of tileKeys) {
  const tile = tiles.get(key)!;
  const text = JSON.stringify(tile);
  const size = Buffer.byteLength(text);
  bytes += size;
  // Why gzip only with --report: the scorecard's budget is the size served compressed, and the
  // default build, which writes no report, need not spend the time.
  tileSizes.push({ bytes: size, gzipBytes: reportPath ? gzipSync(text).length : 0, key });
  await writeFile(join(OUT, `${key}.json`), text);
}
const UNSOLVED = [
  "vertical_unsolved",
  "parent_unsolved",
  "parent_missing",
  "dependency_cycle",
  "partner_unsolved",
];
const isUnsolved = (kind: string) => UNSOLVED.includes(kind);
const meta: XwMeta = {
  version: XW_VERSION,
  // The structures by height only in a height build: the tags' files name "below" alone, as before.
  // S7-3: "below-junctions" only in a build with the flag.
  features: XW_FEATURES.filter(
    (f) =>
      (f !== "height-structures" || structuresMode === "height") &&
      (f !== "below-junctions" || isBelowJoinsCompile),
  ),
  zoom: Z,
  tiles: tileKeys,
  ranges: rangeNames.map((name) => ({ name, ...RANGES[name] })),
  ...(isShip ? { scope: "ship" as const } : {}),
  ...(districtsWanted ? { districts: [...districtsWanted].sort() } : {}),
  structures: structures.map((st) => ({
    id: st.id,
    version: DECK_LEVELS_VERSION,
    decks: st.decks.map((d) => d.id),
  })),
  extract: { url: OSM_EXTRACT, timestamp },
  counts: {
    runs: result.runs.length,
    chunks: result.chunks.length,
    stations: result.chunks.reduce((n, c) => n + c.st.length / STATION_STRIDE, 0),
    piers: result.chunks.reduce((n, c) => n + c.piers.length / PIER_STRIDE, 0),
    crossings: result.chunks.reduce((n, c) => n + c.cross.length / CROSS_STRIDE, 0),
  },
  bytes,
};
const metaText = JSON.stringify(meta);
await writeFile(join(OUT, "meta.json"), metaText);
// R1-1a: a ship folder carries each written run's district from the plan (scripts/expresswayFiles.ts
// districtsOfFiles reads it): the chunks alone cannot tell them (they carry the first way's ref).
// Never in a build of the boxes, whose folder stays as before byte for byte.
if (shipDistricts) {
  const written = Object.fromEntries(
    result.runs
      .map((r) => r.id)
      .sort()
      .map((id) => [id, shipDistricts.districts.get(id) ?? "outside"]),
  );
  await writeFile(join(OUT, DISTRICTS_FILE), JSON.stringify({ version: 1, districts: written }));
}
/** The runs of the range: written, or closed within it (S6 PR 7c: the ledger's cases are theirs alone). */
const inRangeRuns = new Set([...result.runs.map((r) => r.id), ...result.closed.map((c) => c.run)]);
const record: XwBuildRecord = {
  version: XW_RECORD_VERSION,
  objective: objective.kind,
  solver: {
    components: result.stats.components,
    solves: result.stats.solves,
    unconverged: result.stats.unconverged,
    // Only when a solve was retried: a build with none keeps report.json byte for byte as before.
    ...(result.stats.retried > 0 ? { retried: result.stats.retried } : {}),
  },
  ...(plan.ground === "compile" ? { ground: { ...groundSettings(), ...deferredOf(plan.feet ?? []) } } : {}),
  runs: result.runs,
  closed: result.closed,
  // A diagnostic of a run outside the range (solved for its component only) is marked (S6 PR 7c).
  diagnostics: result.diagnostics
    .filter((d) => plan.needed.includes(d.run))
    .map((d) => (inRangeRuns.has(d.run) ? d : { ...d, outside: true as const })),
  untied: untied.map(({ a, b, stations }) => ({ a, b, stations })),
  blocks: blockRecords(result.partition.blocks, result.chunks),
};
const recordText = JSON.stringify(record);
await writeFile(join(OUT, "report.json"), recordText);
await writeFile(
  join(OUT, "LICENSE.txt"),
  `Expressway centrelines, lanes, ref and entrance/exit names in this folder are extracted from
OpenStreetMap and altered (smoothed and resampled).
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database, including the road surface elevations, is made available under the Open Database
License (ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/
Source extract: ${OSM_EXTRACT} (Geofabrik), replication timestamp ${timestamp ?? "unknown"}.
Filters: way["highway"~"^(motorway|motorway_link)$"] within ${JSON.stringify(UNIVERSE)}, and the
node["highway"="motorway_junction"] on them (name, name:en, ref), node["emergency"="phone"] /
emergency bays beside them (placed as the signs 116の4・116の6), and the street ways a structure
names (src/expressway/structures.ts: way ${[...streetIds].sort((a, b) => a - b).join(", ")}, the
Rainbow Bridge's lower floor and its approaches). The operator's name is stripped off route names
and anything still naming it is dropped. Roads and railways at ground level under the viaducts (way["highway"] / way["railway"]
without bridge, tunnel or layer) are read as clearance constraints only and are not in this folder.
Method: scripts/expressway.ts (plan smoothing within 1.5 m of the OSM line, vertical alignment
within 道路構造令, chunks of at most 300 m).
Elevations: 地理院タイル（標高タイル（基盤地図情報数値標高モデル））を加工して作成
(https://maps.gsi.go.jp/development/ichiran.html). They are a vertical alignment designed by this
project with the ground elevation as a constraint — estimates, not surveyed values and not a
product of GSI. The files also carry the ground elevation under each station and pier (the last
value of a station, the second of a pier): 地理院の標高タイルを平滑化（5×5 中央値と 3×3 の重み付き平均）
した値を加工して含む — processed (smoothed) GSI elevation-tile values, offered under the same ODbL,
used by the game to stop girders and piers at the ground.
Files: <x>-<y>.json are z14 tiles (the chunks, the summaries of their runs, the entrances whose
street end lies in the tile); meta.json is the index of the tiles. report.json is the build's record
(the full run summaries, the diagnostics, the closed runs, the solver's counts and a SHA-256 of each
solved block's chunks) and ledger.json the project's ledger of accepted departures (each case counted
from these files, with the review's decision and reason): both are derived from the same data, under
the same licence, for the project's tests and tools; the game reads neither.
`,
);
for (const d of record.diagnostics) warn("expressway_diagnostic", d);
for (const r of record.runs) {
  if (!r.structure) continue;
  const { deck, osmM, planM, zM } = r.structure;
  log("expressway_structure_built", { deck, run: r.id, osmM, planM, zM });
}
log("expressway_written", {
  range: rangeArg,
  tiles: tileKeys.length,
  runs: result.runs.length,
  chunks: result.chunks.length,
  stations: meta.counts.stations,
  bytes,
  diagnostics: record.diagnostics.length,
  unsolved: record.diagnostics.filter((d) => isUnsolved(d.kind)).length,
  closedMain: result.closed.filter((c) => c.cls === "expressway").length,
  closedRamps: result.closed.filter((c) => c.cls === "ramp").length,
  durationS: Math.round((performance.now() - started) / 100) / 10,
});
endStage("write");

/** A written run's surface at run distance s (the chunk holding s), or null when not written. */
let chunksByRun: Map<string, typeof result.chunks> | null = null;
function zOf(run: string, s: number): number | null {
  if (chunksByRun === null) {
    chunksByRun = new Map();
    for (const c of result.chunks) chunksByRun.set(c.run, [...(chunksByRun.get(c.run) ?? []), c]);
  }
  const list = chunksByRun.get(run) ?? [];
  const c = list.find((k) => s >= k.st[0] - 1e-6 && s <= k.st[k.st.length - STATION_STRIDE] + 1e-6);
  return c ? surfaceAt(c.st, s).z : null;
}

/**
 * The ends of the runs at grade that a viaduct or below run seams onto (`open`, S6 PR 3): how far the
 * road stands off the band's centre there, past the band, and the worst.
 */
function openEndsOf(groundRuns: typeof result.runs): NonNullable<NonNullable<Report["ground"]>["openEnds"]> {
  const band = HEIGHT_STRUCTURES.value.ground.bandM;
  // S6 PR 7a (4.3): the ends past the approach cap (the ledger's rule), by what is beyond them.
  const cap = HEIGHT_STRUCTURES.value.ground.approachMaxM;
  const byCause = { climbToViaduct: 0, downToPortal: 0, overPortal: 0, childLow: 0, childUnwritten: 0 };
  const offs: number[] = [];
  // S7-2 (`--portal-approach cut`): a lowered end is off its target by what its approach could not go
  // down (L short, the ground rising to the seam, a grade at its cap): counted apart (`lowered`), so the
  // fields above read the ends at grade as without the flag. Why not left in: 28 lowered ends past the
  // approach cap read as overPortal, the cause of a road standing over the portal, which they are not.
  const lowered = loweredApproaches(plan).byRun;
  const isLoweredEnd = (id: string, atStart: boolean) =>
    (lowered.get(id) ?? []).some((a) => a !== null && a.atStart === atStart);
  const loweredOffs: number[] = [];
  for (const r of groundRuns) {
    const list = result.chunks.filter((c) => c.run === r.id).sort((a, b) => a.k - b.k);
    const isEmpty = list.length === 0;
    if (isEmpty) continue;
    // Off the band's centre: the target line at the end (compile.ts groundTargetOf, S6 PR 7a), not the
    // DEM at the end alone (PR 3 review).
    const line = result.groundTargets.get(r.id);
    if (!line) continue;
    const first = list[0].st;
    const last = list[list.length - 1].st;
    const signedAt = (atStart: boolean) =>
      atStart
        ? first[3] - line.target[0]
        : last[last.length - STATION_STRIDE + 3] - line.target[line.target.length - 1];
    for (const atStart of [true, false]) {
      const e = atStart ? r.start : r.end;
      if (e.kind !== "open") continue;
      const off = signedAt(atStart);
      if (isLoweredEnd(r.id, atStart)) {
        loweredOffs.push(Math.abs(off));
        continue;
      }
      offs.push(Math.abs(off));
      const isOver = Math.abs(off) > cap + 1e-9;
      if (!isOver) continue;
      // The run seamed onto this end (the open end's child), as the ledger's approach reads it.
      const at = atStart ? 0 : r.lengthM;
      const child = result.runs.find((x) =>
        [x.start, x.end].some(
          (q) => q.kind === "seam" && q.parent === r.id && Math.abs((q.parentS ?? -1) - at) <= 1,
        ),
      );
      const isAbove = off > 0;
      const cause =
        child === undefined
          ? "childUnwritten"
          : child.below === true
            ? isAbove
              ? "overPortal"
              : "downToPortal"
            : isAbove
              ? "climbToViaduct"
              : "childLow";
      byCause[cause]++;
    }
  }
  return {
    count: offs.length,
    overBand: offs.filter((d) => d > band + 1e-9).length,
    maxM: Math.round(Math.max(0, ...offs) * 100) / 100,
    overApproach: offs.filter((d) => d > cap + 1e-9).length,
    byCause,
    ...(lowered.size > 0
      ? {
          lowered: {
            count: loweredOffs.length,
            overBand: loweredOffs.filter((d) => d > band + 1e-9).length,
            maxM: Math.round(Math.max(0, ...loweredOffs) * 100) / 100,
            overApproach: loweredOffs.filter((d) => d > cap + 1e-9).length,
          },
        }
      : {}),
  };
}

/** Off each end this far, a run at grade's inside (S6 PR 7a, N2: the scorecard's ground.inner). */
const INNER_OFF_END_M = 100;

/**
 * The scorecard's `ground.inner` (S6 PR 7a, N2): the runs at grade with INNER_OFF_END_M or more inside
 * after that much off each end; per run the median of (road − target line), and of (road − the
 * stations' ground) for `vsGround`.
 */
function innerOf(groundRuns: typeof result.runs): NonNullable<NonNullable<Report["ground"]>["inner"]> {
  const tally = (pick: (z: number, target: number, ground: number) => number) => {
    const medians: number[] = [];
    const all: number[] = [];
    let km = 0;
    for (const r of groundRuns) {
      const line = result.groundTargets.get(r.id);
      if (!line) continue;
      const L = line.stations[line.stations.length - 1];
      const isLong = L - 2 * INNER_OFF_END_M >= INNER_OFF_END_M;
      if (!isLong) continue;
      const offs: number[] = [];
      line.stations.forEach((s, k) => {
        const isInside = s >= INNER_OFF_END_M && L - s >= INNER_OFF_END_M;
        const z = isInside ? zOf(r.id, s) : null;
        if (z !== null) offs.push(pick(z, line.target[k], line.ground[k]));
      });
      if (offs.length === 0) continue;
      offs.sort((a, b) => a - b);
      medians.push(offs[offs.length >> 1]);
      all.push(...offs);
      km += (L - 2 * INNER_OFF_END_M) / 1000;
    }
    all.sort((a, b) => a - b);
    const q = (p: number) =>
      all.length === 0 ? 0 : all[Math.min(all.length - 1, Math.floor(p * all.length))];
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const over = (m: number) => medians.filter((v) => Math.abs(v) > m);
    return {
      runs: medians.length,
      km: Math.round(km * 1000) / 1000,
      over03: over(0.3).length,
      over075: over(0.75).length,
      above: over(0.3).filter((v) => v > 0).length,
      below: over(0.3).filter((v) => v < 0).length,
      p5M: r2(q(0.05)),
      p50M: r2(q(0.5)),
      p95M: r2(q(0.95)),
    };
  };
  return { ...tally((z, t) => z - t), vsGround: tally((z, _t, g) => z - g) };
}

/** The companions' station pairs on runs written both (the ones the scorecard measures). */
function companionPairsWritten(): NonNullable<typeof plan.companions>["list"] {
  return plan.companions!.list.filter((c) => zOf(c.a, c.sa) !== null && zOf(c.b, c.sb) !== null);
}

/**
 * The scorecard's `companions` (S6 PR 3): the station pairs among the written runs and |Δz| there as
 * solved, all of them and those with a row.
 */
function companionsSummary(): NonNullable<Report["companions"]> {
  const { weight } = plan.companions!;
  const step = COMPANIONS.value.stepM;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  // Every station pair beside each other, and those with a row (the tapered ends have none): the bar
  // (p90 ≤ 0.5 m) is the whole's (PR 3 re-review N1: the held ones alone read 0.29 m, the whole 0.55 m).
  const tally = (list: ReturnType<typeof companionPairsWritten>) => {
    const dz = list.map((c) => Math.abs(zOf(c.a, c.sa)! - zOf(c.b, c.sb)!)).sort((a, b) => a - b);
    const at = (q: number) =>
      dz.length === 0 ? 0 : dz[Math.min(dz.length - 1, Math.ceil(q * dz.length) - 1)];
    return {
      pairs: new Set(list.map((c) => `${c.a}|${c.b}`)).size,
      stations: dz.length,
      km: Math.round(((dz.length * step) / 1000) * 1000) / 1000,
      dz: {
        p50M: r2(at(0.5)),
        p90M: r2(at(0.9)),
        maxM: r2(dz[dz.length - 1] ?? 0),
        overDz: dz.filter((d) => d > COMPANIONS.value.dzM + 1e-9).length,
      },
    };
  };
  const all = companionPairsWritten();
  return { weight, ...tally(all), held: tally(all.filter((c) => c.held !== false)) };
}

/**
 * The scorecard's `ground.feet` (S6 PR 7c2): the plan's foot records of the chains with a written run
 * (a dropped run is in no file, its chain's viaduct is).
 */
function feetOf(records: readonly FootRecord[]): NonNullable<NonNullable<Report["ground"]>["feet"]> {
  const chains = new Set(result.runs.map((r) => plan.runs.get(r.id)?.chain.id));
  return records
    .filter((f) => chains.has(f.chain))
    .map(({ run, end, outcome, cutM, leftM, into, mergedM }) => ({
      run,
      end,
      outcome,
      cutM,
      leftM,
      ...(into !== undefined ? { into } : {}),
      ...(mergedM !== undefined ? { mergedM } : {}),
    }));
}

/**
 * The feet of the range left out by a decision (S6 PR 7c, footDeferrals.ts), for the scorecard's and
 * report.json's `ground.deferred`: nothing when none (a build before it keeps its bytes).
 */
function deferredOf(records: readonly FootRecord[]): { deferred?: XwDeferredFoot[] } {
  const list = records
    .filter((f) => f.outcome === "deferred" && f.inRange === true && f.until !== undefined)
    .map((f) => ({ run: f.run, end: f.end, until: f.until! }));
  return list.length === 0 ? {} : { deferred: list };
}

/** The runs at grade's target weight and band as built (S6 PR 7a, the record's and scorecard's). */
function groundSettings(): { targetScale: number; bandM: number } {
  return {
    targetScale: plan.groundTargetScale ?? HEIGHT_STRUCTURES.value.ground.targetScale,
    bandM: plan.groundBandM ?? HEIGHT_STRUCTURES.value.ground.bandM,
  };
}

/**
 * The scorecard's `ground` (any height build, skip or compile, so the holes compare): the runs at grade
 * written, the main line's holes, the roads blocked across them, how far they stand off the ground, and
 * how their main lines follow it (trackingOf over them alone).
 */
function groundSummary(): NonNullable<Report["ground"]> {
  const groundRuns = result.runs.filter((r) => r.ground === true);
  const ids = new Set(groundRuns.map((r) => r.id));
  const written = new Set(result.runs.map((r) => r.id));
  const tracked = trackingOf(
    result.chunks.filter((c) => ids.has(c.run)),
    groundRuns,
    "ground",
  );
  const blocked = result.diagnostics.filter(
    (d) =>
      ids.has(d.run) && d.kind === "crossing_over_or_at_grade" && /crosses the road at grade/.test(d.detail),
  );
  // Crossed on the run, not at its end node (most are a street at a ramp's end, where it meets the
  // street network): those the game must carry over or under (PR 7).
  const isMiddle = (d: (typeof blocked)[number]) => {
    const r = groundRuns.find((x) => x.id === d.run)!;
    const s = Number(/ at ([\d.]+) m/.exec(d.detail)?.[1] ?? 0);
    return s > 1 && r.lengthM - s > 1;
  };
  const off: number[] = [];
  let over3 = 0;
  for (const r of groundRuns) {
    let worst = 0;
    for (const c of result.chunks.filter((k) => k.run === r.id))
      for (let i = 0; i < c.st.length; i += STATION_STRIDE) {
        const d = Math.abs(c.st[i + 3] - c.st[i + 5]);
        off.push(d);
        worst = Math.max(worst, d);
      }
    if (worst > 3) over3++;
  }
  off.sort((a, b) => a - b);
  const p95 = off.length > 0 ? off[Math.min(off.length - 1, Math.ceil(0.95 * off.length) - 1)] : 0;
  return {
    runs: groundRuns.length,
    km: Math.round(groundRuns.reduce((n, r) => n + r.lengthM, 0)) / 1000,
    ...mainLineHoles(plan, written),
    crossingsBlocked: blocked.length,
    crossingsBlockedMiddle: blocked.filter(isMiddle).length,
    betweenTunnels: [...(plan.betweenTunnels ?? [])].sort(),
    ...(plan.belowJunctions
      ? { belowJunctions: plan.belowJunctions.map(({ chains: _chains, ...j }) => j) }
      : {}),
    ...(plan.ground === "compile" ? { settings: groundSettings() } : {}),
    ...(plan.feet ? { feet: feetOf(plan.feet) } : {}),
    ...deferredOf(plan.feet ?? []),
    offGround: {
      p95M: Math.round(p95 * 100) / 100,
      maxM: Math.round((off[off.length - 1] ?? 0) * 100) / 100,
      over3mRuns: over3,
    },
    openEnds: openEndsOf(groundRuns),
    inner: innerOf(groundRuns),
    tracking: {
      runs: tracked.runs,
      km: tracked.km,
      correlation: tracked.correlation,
      shortWaveCorrelation: tracked.shortWaveCorrelation,
      shortWaveStdM: tracked.shortWaveStdM,
      reversalsPerKm: tracked.reversalsPerKm,
    },
  };
}

/**
 * Every planned run's district (districts.ts). The shipped scope from the plan (shipDistricts); any
 * other build's, and the runs of the components outside the scope, as before: a written run from its
 * chunks and ends, one not written from the plan's ref and line (no parents: a closed ramp falls to
 * the nearest main line).
 */
function plannedDistricts(): Map<string, District> {
  const fallback = chunkDistricts();
  if (!shipDistricts) return fallback;
  return new Map([...fallback, ...shipDistricts.districts]);
}

function chunkDistricts(): Map<string, District> {
  const byRun = new Map<string, XwChunk[]>();
  for (const c of result.chunks) byRun.set(c.run, [...(byRun.get(c.run) ?? []), c]);
  const written = districtRunsOf(result.runs, byRun);
  const isWritten = new Set(written.map((r) => r.id));
  const unwritten = plan.needed
    .filter((id) => !isWritten.has(id))
    .map((id) => {
      const rp = plan.runs.get(id)!;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < rp.align.xy.length; i += 2 * 50)
        points.push(rp.plane.toLonLat(rp.align.xy[i], rp.align.xy[i + 1]));
      return { id, cls: rp.cls, ref: rp.ref, parents: [], points };
    });
  return assignDistricts([...written, ...unwritten]);
}

// R1-1a: the districts from the plan (what --districts picks by) against those from the written chunks
// (what the ledger and the data tests read), over every written run of the shipped scope.
if (isShip) {
  const byRun = new Map<string, XwChunk[]>();
  for (const c of result.chunks) byRun.set(c.run, [...(byRun.get(c.run) ?? []), c]);
  const fromChunks = assignDistricts(districtRunsOf(result.runs, byRun));
  const fromPlan = shipDistricts!.districts;
  const mismatched = result.runs.map((r) => r.id).filter((id) => fromChunks.get(id) !== fromPlan.get(id));
  log("expressway_districts_compared", {
    written: result.runs.length,
    mismatched: mismatched.length,
    mismatchedIds: mismatched.slice(0, 20),
  });
}

// 7. The scorecard (P2.7-1): the runs the plan made for the range and the components it needs.
if (reportPath) {
  const planned: PlannedRun[] = plan.needed.map((id) => {
    const rp = plan.runs.get(id)!;
    return { id, cls: rp.cls, lengthM: rp.length, below: rp.below, wanted: plan.wanted.has(id) };
  });
  const byField = Object.fromEntries(
    Object.entries(meta).map(([k, v]) => [k, Buffer.byteLength(JSON.stringify(v) ?? "")]),
  );
  const lengthOf = (ids: Iterable<string>) => [...ids].reduce((n, id) => n + plan.runs.get(id)!.length, 0);
  const reportInput = {
    label: arg("label") ?? basename(OUT),
    range: rangeArg,
    below,
    objective,
    extract: {
      url: OSM_EXTRACT,
      timestamp,
      expected: EXPECTED_EXTRACT_TIMESTAMP,
      accepted: acceptExtract,
      sha256,
    },
    plan: {
      chains: plan.chains.size,
      runs: plan.runs.size,
      components: plan.components.size,
      belowRuns: [...plan.runs.values()].filter((r) => r.below).length,
      belowDeferred: plan.belowDeferred.length,
      untied: { stations: untied.reduce((n, p) => n + p.stations, 0), pairs: untied },
    },
    planned,
    extent: scopeExtent(plan, plan.wanted, inWards),
    rampsOutside: chosenShip
      ? {
          runs: chosenShip.rampsOutside.size,
          km: Math.round(lengthOf(chosenShip.rampsOutside)) / 1000,
        }
      : null,
    violations: scorecardViolationsOf(
      decisionsMode,
      record,
      result.chunks,
      rampFloorOf(ledger),
      structuresMode === "height",
    ),
    structureDecks: meta.structures.flatMap((st) => st.decks),
    runs: result.runs,
    closed: result.closed,
    diagnostics: result.diagnostics,
    chunks: result.chunks,
    tiles: tileSizes,
    // R1-1a: the gzip sizes depend on zlib (the same tiles measured 117,542 and 115,707 bytes on two
    // machines): the scorecard names it, and compareExpresswayReports counts gzip only between equals.
    gzipEnv: { node: process.version, zlib: process.versions.zlib ?? "unknown" },
    ...(isShip
      ? {
          stages: stagesOf(
            {
              chunks: result.chunks,
              runs: result.runs,
              closed: result.closed,
              entrances: signPlan.entrances,
            },
            shipDistricts!.districts,
            inWards,
            Z,
          ),
          borders: bordersOf(plan, new Set(result.runs.map((r) => r.id))),
          ends: endsOf(
            plan,
            new Set(result.runs.map((r) => r.id)),
            wholeWanted,
            chosenShip?.rampsDropped ?? new Map(),
            wholeClosed,
          ),
        }
      : {}),
    meta: { raw: Buffer.byteLength(metaText), gzip: gzipSync(metaText).length, byField },
    record: sizeOf(recordText),
    ledger: keptLedger === null ? null : sizeOf(keptLedger),
    solver: {
      components: result.stats.components,
      largestRuns: result.stats.largestRuns,
      largestVariables: result.stats.largestVariables,
      solves: result.stats.solves,
      iterations: result.stats.iterations,
      unconverged: result.stats.unconverged,
      retried: result.stats.retried,
      qpMs: result.stats.qpMs,
    },
    partition: {
      ...result.partition,
      blocks: result.partition.blocks.map(({ canonical, members: _members, ...b }) => ({
        ...b,
        hash: sha256Of(new TextEncoder().encode(canonical)),
      })),
    },
    stagesMs,
    districts: plannedDistricts(),
    ledgerSummary: ledger?.summary ?? null,
    heightStructures: structuresMode === "height",
    ...(result.heightRules ? { heightRules: result.heightRules } : {}),
    ...(plan.decidedViaducts ? { decidedViaducts: plan.decidedViaducts } : {}),
    // With the structures by height, skip or compile, so the holes compare; tags builds as before.
    ground: structuresMode === "height" ? groundSummary() : null,
    companions: plan.companions ? companionsSummary() : null,
    // S7-1: the scorecard's underground.deferred (the chain is the plan's own bookkeeping).
    belowDeferrals: plan.belowDeferrals.map(({ chain: _chain, ...d }) => d),
    // S7-1 review 2: the approaches from the plan, so one whose below run is not written still counts.
    approachEnds: portalApproachEnds(plan),
    notLowered: loweredApproaches(plan).skipped,
    // S7-3: the chains planNetwork never compiles (no viaduct), with tunnel ways.
    unplanned: unplannedChains(plan),
  };
  const report = buildReport(reportInput);
  await mkdir(dirname(reportPath), { recursive: true });
  const reportText = JSON.stringify(report, null, 1) + "\n";
  await writeFile(reportPath, reportText);
  // The companions' station pairs (about 120 KB in ship) beside the scorecard, not in it (PR 3 review).
  if (plan.companions) {
    const pairs = companionPairsWritten().map((c) => [c.a, c.sa, c.b, c.sb, c.held === false ? 0 : 1]);
    await writeFile(
      reportPath.replace(/(\.report)?\.json$/, "") + ".companions.json",
      JSON.stringify(pairs) + "\n",
    );
  }
  if (baselinePath) {
    await mkdir(dirname(baselinePath), { recursive: true });
    const baseline = buildReport({ ...reportInput, withoutTimings: true });
    await writeFile(baselinePath, JSON.stringify(baseline, null, 1) + "\n");
  }
  const plannedTally = report.runs.planned;
  log("expressway_report_written", {
    file: reportPath,
    plannedRuns: plannedTally.main.runs + plannedTally.ramp.runs + plannedTally.street.runs,
    writtenRuns: result.runs.length,
    closedRuns: result.closed.length,
    unconverged: result.stats.unconverged,
    retried: result.stats.retried,
    bytes: Buffer.byteLength(reportText),
  });
}
