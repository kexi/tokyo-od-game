// The web game's road computation behind one global function, for a bare JavaScriptCore context (the
// Mac's --web-roads prototype, native/src/WebRoads.cpp, op "streets", and its developer tool
// native/tools/SharedRoads.cpp, op "compute"; `just compare-shared-roads`). It only wires the
// game's own modules together: the tiles are decoded by roadTiles.ts and pavements.ts, the network is
// computeRoadNetwork's and the lines are planMarkings', so what comes out is what the web game lays.
//
// The context has no fetch, no DOM and no import.meta: the host passes the tiles' bytes in and a
// `performance.now`, and gets one JSON text back. Why text and not objects: the host reads it with the
// parser it already has, and the cost of crossing over is measured as it would be paid.
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { STATION_STRIDE, type XwChunk, type XwTile, type XwTileRun } from "../../src/expressway/format";
import { haversine } from "../../src/expressway/geo";
import { AreaIndex, type AreaFile } from "../../src/geo/areas";
import { LocalFrame } from "../../src/geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../../src/geo/tiles";
import { Vector3 } from "../../src/gpu/math";
import { isAllDay, type GameClock } from "../../src/time/ruleTime";
import { expresswayRoadInput } from "../../src/world/expresswayRoads";
import {
  decodeLod1Tile,
  decodeTranTile,
  uniquePolygons,
  WARD_TILES,
  WARD_TILES_LOD1,
  type RoadAreaPolygon,
} from "../../src/world/pavements";
import { carriagewayWidth } from "../../src/world/laneChange";
import type { RegulationData } from "../../src/world/regulations";
import { isExpressway } from "../../src/world/roadClass";
import type { RoadLine } from "../../src/world/roads";
import { gapsOf, planMarkings, type MarkingPlan } from "../../src/world/roadMarkings";
import {
  computeRoadNetwork,
  restoreRoadNetwork,
  type RoadNetworkInput,
} from "../../src/world/roadNetworkData";
import { ROAD_TILE_ZOOM, roadLinesOfTile } from "../../src/world/roadTiles";
import { stitchTileSeams } from "../../src/world/tileSeams";

/** Which PLATEAU and GSI tiles the game would ask for round a point (main.ts refreshRoads). */
type SourcesRequest = { op: "sources"; lat: number; lon: number; areas: string };
type TileBytes = { x: number; y: number; bytes: ArrayBuffer };
type ComputeRequest = {
  op: "compute";
  lat: number;
  lon: number;
  /** The frame's ellipsoidal height; it moves no point by more than a millimetre here. */
  h: number;
  clock: GameClock;
  gsi: TileBytes[];
  /** PLATEAU's road tiles, ward by ward, LOD2 (`lod: 2`) and LOD1. */
  tran: Array<TileBytes & { lod: 1 | 2 }>;
  /** Regulation files as text: `dir` is regs, signals, junctions, … (RegulationTiles.around). */
  regs: Array<{ dir: string; text: string }>;
  /** Expressway tiles as text; empty leaves the expressway out. */
  expressway: string[];
  /** Also give each point's lon / lat and the raw GSI centrelines, for the comparison only. */
  detail: boolean;
};
/** The streets round a middle z16 tile for the Mac app: nothing in the answer depends on the hour. */
type StreetsRequest = Pick<ComputeRequest, "gsi" | "tran" | "regs"> & {
  op: "streets";
  x: number;
  y: number;
  /** Collects the garbage at once (the host's JSGarbageCollect), where the memory is to be kept down. */
  collect?: () => void;
};
/** The folders of PLATEAU's road tiles by ward, by LOD. */
type FoldersRequest = { op: "folders" };
type Request = SourcesRequest | ComputeRequest | StreetsRequest | FoldersRequest;

/** main.ts asks for the wards within this box round the point. */
const WARD_BOX = { lon: 0.012, lat: 0.01 } as const;
/** expresswayDeck.ts GRAPH_RADIUS_M. Copied: that module needs the renderer. */
const GRAPH_RADIUS_M = 1300;

const around = (lat: number, lon: number): Array<{ x: number; y: number }> => {
  const cx = Math.floor(lonToTileX(lon, ROAD_TILE_ZOOM));
  const cy = Math.floor(latToTileY(lat, ROAD_TILE_ZOOM));
  return [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ({ x: cx + dx, y: cy + dy })));
};

function sources({ lat, lon, areas }: SourcesRequest) {
  const index = new AreaIndex(JSON.parse(areas) as AreaFile);
  const { lon: dLon, lat: dLat } = WARD_BOX;
  const wards = index.wardsIn(lon - dLon, lat - dLat, lon + dLon, lat + dLat);
  const tiles = around(lat, lon);
  const tran = ([2, 1] as const).flatMap((lod) =>
    wards.flatMap((ward) => {
      const path = (lod === 1 ? WARD_TILES_LOD1 : WARD_TILES)[ward];
      return path ? tiles.map(({ x, y }) => ({ lod, ward, x, y, path })) : [];
    }),
  );
  return { wards, gsi: tiles, tran };
}

const vectorTile = (bytes: ArrayBuffer) => new VectorTile(new Pbf(new Uint8Array(bytes)));

/** RoadTiles.around's lines: each tile's own, and those a tile edge cut joined again. */
const linesOf = (gsi: TileBytes[]): RoadLine[] =>
  stitchTileSeams(
    gsi.flatMap(({ x, y, bytes }) => (bytes.byteLength > 0 ? roadLinesOfTile(vectorTile(bytes), x, y) : [])),
  );
const areasOf = (tran: ComputeRequest["tran"], lod: 1 | 2): RoadAreaPolygon[] =>
  uniquePolygons(
    tran
      .filter((t) => t.lod === lod && t.bytes.byteLength > 0)
      .flatMap(({ x, y, bytes }) => {
        const tile = vectorTile(bytes);
        return lod === 1 ? decodeLod1Tile(tile, x, y) : decodeTranTile(tile, x, y).roads;
      }),
  );

const emptyRegulations = (): RegulationData => ({
  speed: [],
  speedZone: [],
  oneway: [],
  crosswalk: [],
  stopLine: [],
  stopSign: [],
  sections: [],
  turns: [],
  closures: [],
  noOvertake: [],
  lanes: [],
  noLaneChange: [],
  laneArrows: [],
  signals: [],
  junctions: [],
  footbridges: [],
  turnlanes: [],
  roadlanes: [],
});

/** RegulationTiles.around's merge: each record once, as a line crossing a tile edge is in both. */
function regulationsOf(files: ComputeRequest["regs"]): RegulationData {
  const out = emptyRegulations() as Record<string, unknown[]>;
  const seen = new Map<string, Set<string>>();
  const add = (kind: string, items: unknown[]) => {
    const listed = seen.get(kind) ?? new Set<string>();
    seen.set(kind, listed);
    for (const item of items) {
      const key = JSON.stringify(item);
      if (listed.has(key)) continue;
      listed.add(key);
      out[kind].push(item);
    }
  };
  for (const { dir, text } of files) {
    const data = JSON.parse(text) as unknown;
    const isJartic = dir === "regs";
    if (isJartic)
      for (const [kind, items] of Object.entries(data as Record<string, unknown[]>)) add(kind, items);
    else add(dir, data as unknown[]);
  }
  return out as unknown as RegulationData;
}

/** ExpresswayDecks.roadInput's selection: the chunks of the tiles within GRAPH_RADIUS_M. */
function expresswayOf(texts: string[], lat: number, lon: number) {
  const chunks = new Map<string, XwChunk>();
  const runs = new Map<string, XwTileRun>();
  for (const text of texts) {
    const tile = JSON.parse(text) as XwTile;
    for (const run of tile.runs) if (!runs.has(run.id)) runs.set(run.id, run);
    for (const chunk of tile.chunks) if (!chunks.has(chunk.id)) chunks.set(chunk.id, chunk);
  }
  const isNear = ({ st }: XwChunk) => {
    const last = st.length - STATION_STRIDE;
    for (let i = 0; i < st.length; i += STATION_STRIDE * 4)
      if (haversine(lon, lat, st[i + 1], st[i + 2]) <= GRAPH_RADIUS_M) return true;
    return haversine(lon, lat, st[last + 1], st[last + 2]) <= GRAPH_RADIUS_M;
  };
  return expresswayRoadInput([...chunks.values()].filter(isNear), [...runs.values()], ellipsoidalOf);
}
// Why a constant and not the geoid grid: the heights change nothing this tool times or compares.
const GEOID_M = 36.7;
const ellipsoidalOf = (_lat: number, _lon: number, orthometric: number) => orthometric + GEOID_M;

/** Every GSI road centreline of the tiles with its codes, to say why a street is on one side only. */
function centrelinesOf(gsi: TileBytes[]) {
  return gsi.flatMap(({ x, y, bytes }) => {
    const layer = vectorTile(bytes).layers.road;
    if (!layer) return [];
    return Array.from({ length: layer.length }, (_, i) => layer.feature(i))
      .filter((f) => f.type === 2 && Math.floor(Number(f.properties.ftCode) / 100) === 27)
      .map((f) => {
        const { ftCode, rdCtg, lvOrder, motorway, rnkWidth, Width } = f.properties;
        const extent = layer.extent;
        const rings = f
          .loadGeometry()
          .map((ring) =>
            ring.map((p) => [
              tileXToLon(x + p.x / extent, ROAD_TILE_ZOOM),
              tileYToLat(y + p.y / extent, ROAD_TILE_ZOOM),
            ]),
          );
        return { ftCode, rdCtg, lvOrder, motorway, rnkWidth, width: Width, rings };
      });
  });
}

type SegmentPlan = MarkingPlan & { gaps: Array<[number, number]> };

function compute(request: ComputeRequest) {
  const { lat, lon, h, clock, gsi, tran, regs, expressway, detail } = request;
  const marks: Record<string, number> = {};
  let last = performance.now();
  const lap = (name: string) => {
    const now = performance.now();
    marks[name] = now - last;
    last = now;
  };

  const lines = linesOf(gsi);
  lap("decodeGsiMs");
  const roadAreas = [...areasOf(tran, 2), ...areasOf(tran, 1)];
  lap("decodePlateauMs");
  const regulations = regulationsOf(regs);
  const hasExpressway = expressway.length > 0;
  const xw = hasExpressway ? expresswayOf(expressway, lat, lon) : null;
  lap("parseJsonMs");

  const origin = { lat, lon, h };
  const input: RoadNetworkInput = {
    lines,
    regs: regulations,
    origin,
    ...(xw ? { expressway: xw } : {}),
    ...(roadAreas.length > 0 ? { roadAreas } : {}),
  };
  const data = computeRoadNetwork(input);
  lap("computeMs");

  // As the page takes the worker's reply and lays the lines (main.ts installRoadNetwork).
  const frame = new LocalFrame(lat, lon, h);
  const { graph, applied } = restoreRoadNetwork(data, frame);
  graph.setClock(clock);
  const plans = graph.segments.map((seg): SegmentPlan => ({
    ...planMarkings(graph, seg, applied),
    gaps: gapsOf(graph, seg, applied?.crossings ?? []),
  }));
  lap("plansMs");

  // `pieces` is the graph's own search index: whoever reads this text builds their own.
  const { pieces: _, nodes, segments, ...rest } = data.graph;
  const now = graph.segments.map(({ oneway, closed }) => ({ oneway, closed }));
  const at = new Vector3();
  const geodetic = (p: readonly [number, number, number]) => {
    const { lon: x, lat: y } = frame.toGeodetic(at.set(...p));
    return [x, y];
  };
  const out = {
    network: { ...data, graph: { ...rest, segments, nodes: [...nodes] } },
    now,
    plans,
    ...(detail ? { lonLat: segments.map((s) => s.pts.map(geodetic)), centrelines: centrelinesOf(gsi) } : {}),
    input: { lines: lines.length, roadAreas: roadAreas.length },
  };
  const text = JSON.stringify(out);
  lap("stringifyMs");
  return { marks, text };
}

/** Degrees to 1e-8 (a millimetre) and metres to a millimetre: shorter text, and no reader sees finer. */
const deg = (v: number) => Math.round(v * 1e8) / 1e8;
const mm = (v: number) => Math.round(v * 1e3) / 1e3;
const KINDS = { highway: 3, national: 0, prefectural: 1, local: 2, narrow: 2 } as const;
/** [kind, offset, from, to, isYellow, width, dash, gap] of a painted line (roadMarkings.ts MarkingLine). */
const wireLine = (l: MarkingPlan["lines"][number]) => [
  l.kind,
  mm(l.offset),
  mm(l.from),
  mm(l.to),
  l.colour === "yellow" ? 1 : 0,
  l.width,
  l.dash?.length ?? 0,
  l.dash?.gap ?? 0,
];

/**
 * The streets as the Mac's Road pieces need them (native/src/WebRoads.cpp): the laid centreline and the
 * GSI line it came from, the section, the one-way rule with its hours, and the painted lines with the rule
 * in force and without it. Why both plans: the app builds its city again every five game minutes, and only
 * the one-way in force changes which lines there are. Why GSI's 高速道路 lines are taken out first: the Mac
 * keeps its own expressway, and the web drops them too once its expressway is joined in (joinExpressway).
 */
function streetsRound({ x, y, gsi, tran, regs, collect }: StreetsRequest) {
  const marks: Record<string, number> = {};
  let last = performance.now();
  const lap = (name: string) => {
    const now = performance.now();
    marks[name] = now - last;
    last = now;
  };
  const lat = tileYToLat(y + 0.5, ROAD_TILE_ZOOM);
  const lon = tileXToLon(x + 0.5, ROAD_TILE_ZOOM);
  const origin = { lat, lon, h: GEOID_M };
  const lines = linesOf(gsi).filter((line) => !isExpressway(line));
  const network = (() => {
    const roadAreas = [...areasOf(tran, 2), ...areasOf(tran, 1)];
    lap("decodeMs");
    collect?.();
    const areas = roadAreas.length > 0 ? { roadAreas } : {};
    return computeRoadNetwork({ lines, regs: regulationsOf(regs), origin, ...areas });
  })();
  lap("computeMs");
  collect?.();
  const frame = new LocalFrame(lat, lon, GEOID_M);
  const { graph, applied } = restoreRoadNetwork(network, frame);
  const at = new Vector3();
  const streets = graph.segments.map((seg) => {
    const { line, onewayRule: rule, section } = seg;
    const always = rule !== null && isAllDay(rule.time);
    const plan = (oneway: 0 | 1 | -1) => {
      seg.oneway = oneway;
      return planMarkings(graph, seg, applied).lines.map(wireLine);
    };
    const pts = seg.pts.flatMap((p) => {
      const g = frame.toGeodetic(at.copy(p));
      return [deg(g.lon), deg(g.lat)];
    });
    return {
      pts,
      cum: seg.cum.map(mm),
      gsi: line.coords.map(deg),
      nodes: [seg.from, seg.to],
      width: line.width,
      kind: KINDS[line.kind],
      bridge: line.bridge ?? false,
      tunnel: line.tunnel ?? false,
      lanes: seg.lanes,
      section: section
        ? [section.carriageway, section.shoulderL, section.shoulderR, section.median]
        : [carriagewayWidth(seg), 0, 0, 0],
      ...(rule ? { oneway: rule.dir, time: [rule.time.on, rule.time.off] } : {}),
      noOvertake: seg.noOvertake,
      noLaneChange: seg.noLaneChange,
      ...(seg.plateau ? { shift: mm(seg.plateau.shift), lod: seg.plateau.source === "lod1" ? 1 : 2 } : {}),
      lines: plan(rule?.dir ?? 0),
      ...(rule && !always ? { linesBothWays: plan(0) } : {}),
      gaps: gapsOf(graph, seg, applied?.crossings ?? []).map((g) => g.map(mm)),
    };
  });
  lap("plansMs");
  const text = JSON.stringify({ streets });
  lap("stringifyMs");
  return { marks, text };
}

/**
 * The one entry. "sources" answers with the tiles to pass, "compute" and "streets" with
 * `{"marks":…}\n{…}`: the timings are on their own line, as the network's text is finished before the
 * time it took is known.
 */
function sharedRoads(request: Request): string {
  const isSources = request.op === "sources";
  if (isSources) return JSON.stringify(sources(request));
  if (request.op === "folders") return JSON.stringify({ lod1: WARD_TILES_LOD1, lod2: WARD_TILES });
  const { marks, text } = request.op === "streets" ? streetsRound(request) : compute(request);
  return `${JSON.stringify(marks)}\n${text}`;
}
(globalThis as { sharedRoads?: typeof sharedRoads }).sharedRoads = sharedRoads;
