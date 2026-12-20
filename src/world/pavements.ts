import RAPIER from "@dimforge/rapier3d-compat";
import { FrameWork } from "../game/frameWork";
import { roadGeometrySteps } from "./roadGeometrySteps";
import { updateRoadGeometry } from "./roadGeometry";
import { reanchorBody } from "../physics/reanchor";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Mesh,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Matrix4,
  type Quaternion,
  type Scene,
} from "../gpu";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../geo/tiles";
import { warn } from "../log";
import { StreetMaterial } from "./streetLights";
import { retireObject } from "../render/retire";
import { pavingOnCreases } from "./meshCreases";
import { drawnGridOf, STREET_LIFT_M, type GridOf } from "./terrainSurface";
import { CROSSWALK_STEP, KERB } from "./kerb";
import { cutDownShape, KerbCutDowns } from "./kerbCutDowns";
import type { PavingCompute } from "./pavingCompute";
import { ROAD_AREA_RAISE } from "./ribbon";
import { blockCorners, crossingBlocks, TACTILE_BLOCK, type TactileBlock } from "./tactilePaving";

/**
 * 歩道 from PLATEAU 道路モデル LOD2 (2025, PDL1.0): TrafficArea polygons whose tran:function is
 * 歩道部, plus the raised 島 (traffic islands) of AuxiliaryTrafficArea. Each ward publishes its
 * own MVT (z16, extent 65536, CORS *); LOD2 covers most of 千代田・中央・台東 and parts of the
 * other wards, so outside it the game keeps its plain pavement-less streets.
 * The polygons are drawn as paving raised by a kerb and given a trimesh collider.
 */
const ASSETS = "https://assets.cms.plateau.reearth.io/assets";
export const WARD_TILES: Record<string, string> = {
  千代田区: "70/2b93ce-79cf-4a0d-8601-b94f9d02d893/13101_chiyoda-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  中央区: "08/7afd12-0930-4e50-b82e-8153f0671fb3/13102_chuo-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  港区: "ca/8a14d7-0136-4bba-a7c3-d8034631b70f/13103_minato-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  新宿区: "8d/d50b37-dda9-410d-9200-542c48fe6c8e/13104_shinjuku-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  文京区: "3d/63a07d-af76-4780-8a64-f32edef6379d/13105_bunkyo-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  台東区: "ea/1c5b31-884f-4b3e-b04f-b2637a9857df/13106_taito-ku_city_2025_citygml_1_op_tran_mvt_lod2",
  墨田区: "55/644202-0dbc-4072-ae61-869865d7e460/13107_sumida-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  江東区: "33/cd84fc-f2db-49f3-84f4-32b8977bff3b/13108_koto-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  品川区: "c5/454d00-96db-4835-a886-abe47f8fb7f4/13109_shinagawa-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  目黒区: "eb/00113a-ed50-4ce0-860c-42b3f7965ec3/13110_meguro-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  大田区: "d5/9f3755-3271-44d4-85d0-2da9398df70c/13111_ota-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  世田谷区: "db/f7ed59-bbbd-43e5-9f6f-e185e1ebe68b/13112_setagaya-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  渋谷区: "5d/acf25e-5ef2-454c-8b44-aaab5faeb3f9/13113_shibuya-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  中野区: "12/829a50-f2b0-4fcc-9bf7-4c4be8758ff4/13114_nakano-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  杉並区: "e4/191a01-f3de-41d1-b4d1-718d52ff3722/13115_suginami-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  豊島区: "8c/25b272-188f-4743-bed6-54ef2fe0713f/13116_toshima-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  北区: "23/82a52b-8ef8-4872-8a2c-d259e136fe29/13117_kita-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  荒川区: "86/65d09f-b98e-47bf-87e9-5fac70e1869e/13118_arakawa-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  板橋区: "0e/73c074-767c-4ad8-b834-3b8de56e6af2/13119_itabashi-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  練馬区: "e7/77644e-4000-4a7d-bf3f-883f9346390d/13120_nerima-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  足立区: "9e/b86e17-fe5d-4def-809a-13fac0939420/13121_adachi-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  葛飾区: "0b/0e9894-84a5-44c6-9fa7-71aef41d8aaf/13122_katsushika-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
  江戸川区: "66/a420a9-0992-4546-a076-2b243c1a94f6/13123_edogawa-ku_pref_2025_citygml_1_op_tran_mvt_lod2",
};
/**
 * PLATEAU 道路 LOD1 (MVT, z16, every one of the 23 wards; data catalog 2026-12-10): each road's whole
 * area, pavements included, with its kind (一般国道・都道府県道・都市高速道路・不明), route (gml_name,
 * 「都道407号」) and section (土工区間・交差部・橋梁・高架橋・トンネル…). Read where LOD2 has no
 * carriageway (plateauRoads.ts), and for the route numbers and sections everywhere.
 */
export const WARD_TILES_LOD1: Record<string, string> = {
  千代田区: "4e/ad220e-a70d-45f8-992d-08db81b30feb/13101_chiyoda-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  中央区: "5d/45b7d9-6c1b-48e4-ae23-2773856bc72e/13102_chuo-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  港区: "28/378227-e3b8-4675-919a-45fd0ae14d83/13103_minato-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  新宿区: "08/751798-019e-4e74-b127-fc6d9c7c6aa9/13104_shinjuku-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  文京区: "f9/3ae3c6-ecc9-4c4d-bd5c-e75037b3f794/13105_bunkyo-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  台東区: "94/31fdf5-35b4-492e-9eaa-20ba31b72b35/13106_taito-ku_city_2025_citygml_1_op_tran_mvt_lod1",
  墨田区: "4e/6da0e3-f608-45a3-8ce6-38a44a8301ff/13107_sumida-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  江東区: "5c/8eccf9-dd31-4c23-a81f-0c6f4c16c3b2/13108_koto-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  品川区: "59/ae373b-1639-4d45-b236-387445423032/13109_shinagawa-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  目黒区: "d0/aec455-116e-4dec-be17-de510a406e53/13110_meguro-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  大田区: "75/42d6a4-b5cb-4cec-9fc2-a13d66608bd3/13111_ota-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  世田谷区: "b0/a0080a-ff1f-4900-99ba-891711574fdf/13112_setagaya-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  渋谷区: "a9/127c8d-6901-4ddb-9ee0-29866ac80669/13113_shibuya-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  中野区: "2b/60f4fb-ef8a-4431-a023-c3152da2348c/13114_nakano-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  杉並区: "cf/45fb5b-580f-41af-84bf-527b39d2c8e5/13115_suginami-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  豊島区: "b8/0a885e-ba5c-4201-9b31-0983869268e1/13116_toshima-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  北区: "32/252853-2c3d-4cac-99e2-19a6c49fb17f/13117_kita-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  荒川区: "fb/eceb54-ac93-45b4-bf5d-3bf6bc3ed58e/13118_arakawa-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  板橋区: "c2/a6adc3-08bd-4dc8-bb74-20d92155aa8b/13119_itabashi-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  練馬区: "e8/d1c608-12ad-4f94-ab8f-7534cdc7b0b0/13120_nerima-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  足立区: "85/2ba103-1eb7-42b1-9556-06802cc0e170/13121_adachi-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  葛飾区: "cc/92b4a9-4ac7-49e5-8e9c-c47aa13048b5/13122_katsushika-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  江戸川区: "ac/c3df1e-b5a3-4523-8a13-e9170cb578cb/13123_edogawa-ku_pref_2025_citygml_1_op_tran_mvt_lod1",
  // 千葉市 publishes one file for the whole city (2024, LOD1 only: no 歩道部), under the chiba-chuo
  // play region's ward name (geo/playArea.ts; plain 中央区 is Tokyo's).
  千葉市中央区: "5f/304745-ea76-437d-a06c-3c5ab6693c20/12100_chiba-shi_city_2024_citygml_1_op_tran_mvt_lod1",
};

const ZOOM = 16;
/** How long one PLATEAU tile may take before it counts as failed (ms). */
const TILE_TIMEOUT_MS = 15_000;
/**
 * After a streets load whose PLATEAU tiles failed, how long (ms) before the same streets are loaded
 * again: each try longer, as a CDN that is slow now may stay slow a while. A failed tile leaves the
 * cache (PavementTiles.tile), so a reload asks again only for it. Past the last, it waits for the
 * next load the car's moves bring.
 */
export const PLATEAU_RETRY_MS = [5_000, 20_000, 60_000] as const;

/** The wait before the next reload after `tries` reloads for failed PLATEAU tiles; null to give up. */
export function plateauRetryIn(tries: number): number | null {
  return PLATEAU_RETRY_MS[tries] ?? null;
}

/** Kerb height (kerb.ts). PLATEAU LOD2 has no heights across the road. */
export { KERB };
const EDGE_STEP = 4; // m between vertices along a ring, so the paving follows the terrain

export type PavementKind = "sidewalk" | "island";
/**
 * The cut-downs the paving is drawn with (kerbCutDowns.ts): 2 cm (第9条) over the asphalt as drawn,
 * not over the ground. The asphalt lies STREET_LIFT_M over the ground and PLATEAU's ROAD_AREA_RAISE
 * over that, while KERB counts from the ground, so the law's 2 cm over the ground lay 8–9 cm under
 * the asphalt: where the drawn carriageway reaches over the paving (61 % of the cut-downs' lowered
 * area on 丸の内〜銀座's 25 tiles) the asphalt hid it, and only slivers showed. Over the asphalt a
 * cut-down comes down to 13.2 cm and rises back to KERB in 0.36 m.
 */
export const DRAWN_CUT_DOWN = cutDownShape(STREET_LIFT_M + ROAD_AREA_RAISE + CROSSWALK_STEP);

/** One polygon in lon/lat: outer ring first, then holes; each ring [lon, lat, lon, lat, …]. */
export type PavementPolygon = { kind: PavementKind; rings: number[][] };

/**
 * Polygons with a duplicate dropped: one of the same kind on exactly the same points. Each ward's
 * PLATEAU tiles also hold the roads of the wards beside it, so the wards' tiles of one place repeat
 * them (丸の内's 3 × 3 tiles: 3,918 歩道・島 from 千代田・中央・港, 1,684 apart): every repeat was
 * laid, cut and given a collider again.
 */
export function uniquePolygons<P extends { kind?: string; rings: readonly (readonly number[])[] }>(
  polys: readonly P[],
): P[] {
  const seen = new Set<string>();
  const out: P[] = [];
  for (const p of polys) {
    const key = `${p.kind ?? ""}:${p.rings.map((r) => r.join(",")).join("|")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

export class PavementTiles {
  private readonly cache = new Map<string, Promise<TranTile | null>>();

  /** The 3×3 z16 tiles around a point, from each ward in `wards` that has LOD2 roads. */
  async around(lat: number, lon: number, wards: string[]): Promise<PavementPolygon[]> {
    return uniquePolygons((await this.tilesAround(lat, lon, wards)).flatMap((t) => t?.paving ?? []));
  }

  /**
   * The road areas of the same tiles: LOD2's 車道部・車道交差部・島, and with `withLod1` LOD1's roads too
   * (the street network's build; the asphalt needs LOD2's only, and the paving does not wait for LOD1).
   * Null when a LOD2 tile failed to come, so a build never takes "failed" for "PLATEAU has no road
   * here". A LOD1 tile that failed drops LOD1 alone (`lod1Failed`): the LOD2 fit still stands.
   */
  async roadAreasAround(
    lat: number,
    lon: number,
    wards: string[],
    withLod1 = false,
  ): Promise<{ areas: RoadAreaPolygon[]; lod1Failed: boolean } | null> {
    const lod2 = await this.tilesAround(lat, lon, wards);
    const hasLod2Failed = lod2.some((t) => t === null);
    if (hasLod2Failed) return null;
    const areas = uniquePolygons(lod2.flatMap((t) => t?.roads ?? []));
    if (!withLod1) return { areas, lod1Failed: false };
    const lod1 = await this.tilesAround(lat, lon, wards, "lod1");
    const lod1Failed = lod1.some((t) => t === null);
    const lod1Areas = uniquePolygons(lod1.flatMap((t) => t?.roads ?? []));
    return { areas: lod1Failed ? areas : [...areas, ...lod1Areas], lod1Failed };
  }

  private tilesAround(
    lat: number,
    lon: number,
    wards: string[],
    which: "lod2" | "lod1" = "lod2",
  ): Promise<Array<TranTile | null>> {
    const cx = Math.floor(lonToTileX(lon, ZOOM));
    const cy = Math.floor(latToTileY(lat, ZOOM));
    const jobs: Promise<TranTile | null>[] = [];
    for (const ward of wards) {
      const lod = which === "lod1" ? 1 : 2;
      const base = lod === 1 ? WARD_TILES_LOD1[ward] : WARD_TILES[ward];
      if (!base) continue;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) jobs.push(this.tile(base, cx + dx, cy + dy, lod));
    }
    return Promise.all(jobs);
  }

  private tile(base: string, x: number, y: number, lod: 1 | 2): Promise<TranTile | null> {
    const key = `${base}/${x}/${y}`;
    let p = this.cache.get(key);
    if (!p) {
      p = fetchTile(base, x, y, lod).catch((error: unknown) => {
        warn("pavement_tile_failed", { key, error: String(error) });
        this.cache.delete(key);
        return null;
      });
      this.cache.set(key, p);
    }
    return p;
  }
}

async function fetchTile(base: string, x: number, y: number, lod: 1 | 2): Promise<TranTile> {
  // A tile that hangs would hold up the streets, which now wait for these: give up (a failed tile).
  const res = await fetch(`${ASSETS}/${base}/${ZOOM}/${x}/${y}.mvt`, {
    signal: AbortSignal.timeout(TILE_TIMEOUT_MS),
  });
  // Tiles outside a ward's data are missing (403 from the bucket, or 404).
  if (res.status === 403 || res.status === 404) return { paving: [], roads: [] };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const tile = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
  return lod === 1 ? { paving: [], roads: decodeLod1Tile(tile, x, y) } : decodeTranTile(tile, x, y);
}

/** PLATEAU's road surfaces other than the paving: the carriageway, the junction boxes, the 島. */
export type RoadAreaKind = "carriageway" | "junction" | "island" | "road" | "roadJunction";
/**
 * One road surface polygon in lon/lat: outer ring first, then holes; each ring [lon, lat, …].
 * `road` / `roadJunction` are LOD1's whole road (pavements included) away from and in a junction.
 * `route`: PLATEAU's gml_name (「国道1号」「都道407号」), `section` its 区分 (土工区間, 交差部, 橋梁,
 * 高架橋, トンネル …), where given.
 */
export type RoadAreaPolygon = { kind: RoadAreaKind; rings: number[][]; route?: string; section?: string };
/** One tran tile, decoded once: what is paved (pavements) and what the streets are laid on. */
export type TranTile = { paving: PavementPolygon[]; roads: RoadAreaPolygon[] };

/**
 * Every polygon of a decoded PLATEAU tran MVT tile (z16 x, y) the game reads, each clipped to the
 * tile: 歩道部 and 島 as paving (drawn with kerbs here), and 車道部, 車道交差部 and 島 as road areas
 * (the asphalt and the lanes fitted to it: plateauRoads.ts). One decoder for the game and the Node
 * tools (the shape check, the fixture).
 */
export function decodeTranTile(tile: VectorTile, x: number, y: number, zoom = ZOOM): TranTile {
  const out: TranTile = { paving: [], roads: [] };
  const wanted: Record<string, Record<string, { paving?: PavementKind; road?: RoadAreaKind }>> = {
    TrafficArea: {
      歩道部: { paving: "sidewalk" },
      車道部: { road: "carriageway" },
      車道交差部: { road: "junction" },
    },
    AuxiliaryTrafficArea: { 島: { paving: "island", road: "island" } },
  };
  for (const [layerName, byFunction] of Object.entries(wanted)) {
    const layer = tile.layers[layerName];
    if (!layer) continue;
    const extent = layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const as = byFunction[String(f.properties.tran_function)];
      if (f.type !== 3 || !as) continue;
      for (const rings of polygonsOf(f.loadGeometry(), extent)) {
        const lonLat = rings.map((ring) =>
          ring.flatMap((pt) => [tileXToLon(x + pt.x / extent, zoom), tileYToLat(y + pt.y / extent, zoom)]),
        );
        if (as.paving) out.paving.push({ kind: as.paving, rings: lonLat });
        if (as.road) out.roads.push({ kind: as.road, rings: lonLat, ...namesOf(f.properties) });
      }
    }
  }
  return out;
}

/** The route and section a PLATEAU tran feature carries, where it has them. */
function namesOf(p: Record<string, unknown>): { route?: string; section?: string } {
  const route = typeof p.gml_name === "string" && p.gml_name !== "" ? p.gml_name : undefined;
  const raw = p.uro_RoadStructureAttribute_uro_sectionType;
  const section = typeof raw === "string" && raw !== "" ? raw : undefined;
  return { ...(route ? { route } : {}), ...(section ? { section } : {}) };
}

/**
 * LOD1's roads of a decoded tran MVT tile (layer Road), each clipped to the tile: the whole road,
 * pavements included, as `road` (`roadJunction` where its section is 交差部). The 都市高速道路 are left
 * out: the streets are not fitted to them.
 */
export function decodeLod1Tile(tile: VectorTile, x: number, y: number, zoom = ZOOM): RoadAreaPolygon[] {
  const layer = tile.layers.Road;
  if (!layer) return [];
  const out: RoadAreaPolygon[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const isExpressway = f.properties.tran_function === "都市高速道路";
    if (f.type !== 3 || isExpressway) continue;
    const names = namesOf(f.properties);
    const kind: RoadAreaKind = names.section === "交差部" ? "roadJunction" : "road";
    for (const rings of polygonsOf(f.loadGeometry(), layer.extent))
      out.push({
        kind,
        rings: rings.map((ring) =>
          ring.flatMap((pt) => [
            tileXToLon(x + pt.x / layer.extent, zoom),
            tileYToLat(y + pt.y / layer.extent, zoom),
          ]),
        ),
        ...names,
      });
  }
  return out;
}

type Pt = { x: number; y: number };

/**
 * MVT rings → polygons (outer ring, then holes), each clipped to the tile square so the buffer
 * that neighbouring tiles share is not drawn twice. Outer rings are clockwise in tile space
 * (positive shoelace sum with y down), holes anticlockwise.
 */
export function polygonsOf(rings: Pt[][], extent: number): Pt[][][] {
  const polygons: Pt[][][] = [];
  for (const ring of rings) {
    const clipped = clipToSquare(ring, extent);
    if (clipped.length < 3) continue;
    const isOuter = shoelace(ring) > 0;
    if (isOuter || polygons.length === 0) polygons.push([clipped]);
    else polygons[polygons.length - 1].push(clipped);
  }
  return polygons;
}

const shoelace = (ring: Pt[]) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s;
};

/** Sutherland–Hodgman against [0, extent]². */
function clipToSquare(ring: Pt[], extent: number): Pt[] {
  let pts = ring;
  const edges: Array<[(p: Pt) => boolean, (a: Pt, b: Pt) => Pt]> = [
    [(p) => p.x >= 0, (a, b) => lerpAt(a, b, (0 - a.x) / (b.x - a.x))],
    [(p) => p.x <= extent, (a, b) => lerpAt(a, b, (extent - a.x) / (b.x - a.x))],
    [(p) => p.y >= 0, (a, b) => lerpAt(a, b, (0 - a.y) / (b.y - a.y))],
    [(p) => p.y <= extent, (a, b) => lerpAt(a, b, (extent - a.y) / (b.y - a.y))],
  ];
  for (const [inside, cut] of edges) {
    const next: Pt[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const aIn = inside(a);
      const bIn = inside(b);
      if (aIn) next.push(a);
      if (aIn !== bIn) next.push(cut(a, b));
    }
    pts = next;
    if (pts.length === 0) break;
  }
  // MVT rings repeat the first point at the end; drop it so triangulation sees a clean ring.
  if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop();
  return pts;
}

const lerpAt = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Procedural interlocking paving: 20×10 cm blocks in a running bond, 1 m per texture repeat. */
/**
 * The 歩車道境界ブロック the kerbs are drawn as (knowledge/sidewalk-rules.md 縁石の形, 川崎市 道路標準図):
 * A 種, 150 mm wide on top, 600 mm long. Every ring of the paving gets them, the 民地 side too (its
 * 地先境界ブロック is about as wide).
 */
const KERB_BLOCK = { top: 0.15, length: 0.6 } as const;
/** The kerb tops' lift over the paving (m), off its triangles. */
const KERB_TOP_LIFT = 0.003;
/** v of a kerb face's foot in kerbTexture (its top is 1, the block tops' strip above KERB_TOP_V). */
const KERB_FACE_V = 0;
const KERB_TOP_V = 0.92;
/** A sharp corner's mitre is cut to this many top widths. */
const MITRE_MOST = 2;

/** A ring's edges: each one's normal into the paving (unit x, z), and whether no paving lies past it. */
export type RingEdges = {
  normals: Array<{ x: number; z: number }>;
  open: boolean[];
  /** Where each edge looked for paving past it. */
  probes: Array<{ x: number; z: number }>;
};

/** How far past an edge's middle (m) ringEdges looks for paving beyond it. */
const EDGE_PROBE = 0.05;

/**
 * The edges of a ring (`flat` from `offset`, `n` long): their normals into the paving (the polygon's
 * inside on its outer ring, outside a hole), and which are open, no paving past them (`isPavingAt`):
 * PLATEAU cuts a 歩道 into pieces block by block, and where two meet edge to edge there is no kerb.
 */
export function ringEdges(
  flat: readonly Vector2[],
  offset: number,
  n: number,
  isHole: boolean,
  isPavingAt: (x: number, z: number) => boolean = () => false,
): RingEdges {
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [a, c] = [flat[offset + i], flat[offset + ((i + 1) % n)]];
    area += a.x * c.y - c.x * a.y;
  }
  // Left of the way round on a counter-clockwise (x, z) outer ring is inside.
  const side = (area > 0 ? 1 : -1) * (isHole ? -1 : 1);
  const normals: RingEdges["normals"] = [];
  const open: boolean[] = [];
  const probes: RingEdges["probes"] = [];
  for (let i = 0; i < n; i++) {
    const [a, c] = [flat[offset + i], flat[offset + ((i + 1) % n)]];
    const len = a.distanceTo(c) || 1;
    const nx = (-side * (c.y - a.y)) / len;
    const nz = (side * (c.x - a.x)) / len;
    normals.push({ x: nx, z: nz });
    const probe = { x: (a.x + c.x) / 2 - nx * EDGE_PROBE, z: (a.y + c.y) / 2 - nz * EDGE_PROBE };
    probes.push(probe);
    open.push(!isPavingAt(probe.x, probe.z));
  }
  return { normals, open, probes };
}

/**
 * The tops of a ring's kerb blocks: a strip KERB_BLOCK.top wide inside the paving along its open
 * edges (`flat` from `offset`, at `heights`; `edges` from ringEdges), mitred where two meet and square
 * where the next is shared, KERB_TOP_LIFT over the paving. A piece the mitres would turn over (a
 * sharp corner on a short edge) is left out.
 */
export function kerbTops(
  ring: readonly Vector2[],
  offset: number,
  flat: readonly Vector2[],
  heights: readonly number[],
  edges: RingEdges,
  kerb: { pos: number[]; uv: number[]; idx: number[] },
  /** The paving's height at (x, z) before liftedHeights' lift: ground + kerb. */
  paved: (x: number, z: number) => number,
): void {
  const n = ring.length;
  if (n < 3) return;
  const { normals, open } = edges;
  const w = KERB_BLOCK.top;
  const inner = Array.from({ length: n }, (_, i) => {
    const prev = (i + n - 1) % n;
    const [p, q] = [normals[prev], normals[i]];
    let mx: number;
    let mz: number;
    if (!open[prev] || !open[i]) {
      // Square on: only the open edge's own normal.
      const own = open[i] ? q : p;
      [mx, mz] = [own.x * w, own.z * w];
    } else {
      const dot = p.x * q.x + p.z * q.z;
      [mx, mz] = [((p.x + q.x) / Math.max(1 + dot, 1e-6)) * w, ((p.z + q.z) / Math.max(1 + dot, 1e-6)) * w];
      const most = MITRE_MOST * w;
      const m = Math.hypot(mx, mz);
      if (m > most) [mx, mz] = [(mx / m) * most, (mz / m) * most];
    }
    const v = flat[offset + i];
    return { x: v.x + mx, z: v.y + mz };
  });
  let along = 0;
  for (let i = 0; i < n; i++) {
    const [ia, ic] = [offset + i, offset + ((i + 1) % n)];
    const [a, c] = [flat[ia], flat[ic]];
    const [ai, ci] = [inner[i], inner[(i + 1) % n]];
    const len = a.distanceTo(c);
    const [u0, u1] = [along / KERB_BLOCK.length, (along + len) / KERB_BLOCK.length];
    along += len;
    if (!open[i]) continue;
    const isTurned = (ci.x - ai.x) * (c.x - a.x) + (ci.z - ai.z) * (c.y - a.y) <= 0;
    if (isTurned) continue;
    // The inner corners as high over the paving there as the ring's vertex is over its own (the lift
    // liftedHeights gave it): on a cut-down's ramp the paving rises across the strip.
    const [ya, yc] = [heights[ia] + KERB_TOP_LIFT, heights[ic] + KERB_TOP_LIFT];
    const yai = paved(ai.x, ai.z) + (heights[ia] - paved(a.x, a.y)) + KERB_TOP_LIFT;
    const yci = paved(ci.x, ci.z) + (heights[ic] - paved(c.x, c.y)) + KERB_TOP_LIFT;
    const k0 = kerb.pos.length / 3;
    kerb.pos.push(a.x, ya, a.y, c.x, yc, c.y, ci.x, yci, ci.z, ai.x, yai, ai.z);
    kerb.uv.push(u0, KERB_TOP_V, u1, KERB_TOP_V, u1, 1, u0, 1);
    // Wound to face up (+Y), as the paving's triangles.
    const isUp = (c.y - a.y) * (ci.x - a.x) - (c.x - a.x) * (ci.z - a.y) > 0;
    if (isUp) kerb.idx.push(k0, k0 + 1, k0 + 2, k0, k0 + 2, k0 + 3);
    else kerb.idx.push(k0, k0 + 2, k0 + 1, k0, k0 + 3, k0 + 2);
  }
}

/**
 * The kerb blocks' concrete: one 600 mm block across u (a dark joint at its ends), its face below
 * KERB_TOP_V (darker at the foot, a lit chamfer at the top), its top above.
 */
const KERB_TEXTURE = (() => {
  let tex: CanvasTexture | null = null;
  return () => (tex ??= kerbTexture());
})();

function kerbTexture(): CanvasTexture {
  const w = 128;
  const h = 64;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  // v 1 is the canvas's top row (flipY): the top strip first, then the face down to the foot.
  const topRows = Math.round(h * (1 - KERB_TOP_V));
  ctx.fillStyle = "#c4c0b7";
  ctx.fillRect(0, 0, w, topRows);
  ctx.fillStyle = "#d6d2c9";
  ctx.fillRect(0, topRows, w, 3);
  for (let y = topRows + 3; y < h; y++) {
    const shade = Math.round(178 - ((y - topRows) / (h - topRows)) * 40);
    ctx.fillStyle = `rgb(${shade},${shade - 3},${shade - 9})`;
    ctx.fillRect(0, y, w, 1);
  }
  // The joints between blocks.
  ctx.fillStyle = "#5e5a52";
  ctx.fillRect(0, 0, 2, h);
  ctx.fillRect(w - 2, 0, 2, h);
  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** How far a 誘導用ブロック's top stands over the paving (m): its raised dots and bars, as drawn. */
const TACTILE_LIFT = 0.006;

/**
 * The 横断歩道's 誘導用ブロック (tactilePaving.ts) as quads: those whose four corners lie on the paving
 * (`isPaving`, local x, z), each corner at the paving's height there (ground + the cut-down's kerb)
 * plus TACTILE_LIFT. uv: the left half of tactileTexture for 点状, the right for 線状, v into the 歩道.
 */
/**
 * The fewest of a crossing end's 誘導用ブロック laid (of 14 点状 + 4 線状): fewer fit on the 歩道 only
 * at its edge, where 1–4 lay alone (25 tiles: 54 ends).
 */
const TACTILE_END_LEAST = 5;

export function tactileQuads(
  cuts: KerbCutDowns,
  isPaving: (x: number, z: number) => boolean,
  groundAt: (x: number, z: number) => number | null,
): { pos: number[]; uv: number[]; idx: number[]; blocks: TactileBlock[] } {
  const out = { pos: [] as number[], uv: [] as number[], idx: [] as number[], blocks: [] as TactileBlock[] };
  // Laid blocks by 1 m cell, with their crossing: at a corner two crossings' blocks would lie over
  // each other (a crossing's own lie side by side, TACTILE_BLOCK apart).
  const laid = new Map<string, Array<{ b: TactileBlock; crossing: number }>>();
  const apart = TACTILE_BLOCK * Math.SQRT2;
  const isOverLaid = (b: TactileBlock, crossing: number) => {
    for (let cx = Math.floor(b.x) - 1; cx <= Math.floor(b.x) + 1; cx++)
      for (let cz = Math.floor(b.z) - 1; cz <= Math.floor(b.z) + 1; cz++)
        for (const o of laid.get(`${cx},${cz}`) ?? [])
          if (o.crossing !== crossing && Math.hypot(o.b.x - b.x, o.b.z - b.z) < apart) return true;
    return false;
  };
  // Each end of a crossing (its blocks share a way) as the blocks wholly on paving there, the
  // fullest first: where two ends meet at a corner, the fuller is laid whole and the other left
  // out whole (laid round the first, a few stray blocks were left of it: the Mac's 銀座 corner).
  type End = { crossing: number; blocks: Array<{ b: TactileBlock; corners: Array<[number, number]> }> };
  const ends: End[] = [];
  for (const [crossing, c] of cuts.cuts.entries()) {
    let end: End = { crossing, blocks: [] };
    let way = "";
    for (const b of crossingBlocks(c)) {
      const blockWay = `${b.ax},${b.az}`;
      if (blockWay !== way) {
        end = { crossing, blocks: [] };
        ends.push(end);
        way = blockWay;
      }
      const corners = blockCorners(b);
      if (corners.every(([x, z]) => isPaving(x, z))) end.blocks.push({ b, corners });
    }
  }
  const fullestFirst = ends.toSorted((a, b) => b.blocks.length - a.blocks.length);
  for (const { crossing, blocks } of fullestFirst) {
    // A few blocks left at the 歩道's edge read as strays, not as a crossing's end (Mac: 54 of 843).
    if (blocks.length < TACTILE_END_LEAST) continue;
    if (blocks.some(({ b }) => isOverLaid(b, crossing))) continue;
    for (const { b, corners } of blocks) {
      const heights = corners.map(([x, z]) => groundAt(x, z));
      if (heights.some((h) => h === null)) continue;
      const base = out.pos.length / 3;
      const u0 = b.kind === "dots" ? 0 : 0.5;
      corners.forEach(([x, z], i) => {
        out.pos.push(x, heights[i]! + cuts.kerbAt(x, z) + TACTILE_LIFT, z);
        out.uv.push(u0 + (i === 1 || i === 2 ? 0.5 : 0), i >= 2 ? 1 : 0);
      });
      // Wound to face up (+Y), as the paving's triangles.
      for (const [i, j, k] of [
        [0, 1, 2],
        [0, 2, 3],
      ]) {
        const [pa, pb, pc] = [corners[i], corners[j], corners[k]];
        const isUp = (pb[1] - pa[1]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[1] - pa[1]) > 0;
        out.idx.push(base + i, base + (isUp ? j : k), base + (isUp ? k : j));
      }
      out.blocks.push(b);
      const key = `${Math.floor(b.x)},${Math.floor(b.z)}`;
      laid.set(key, [...(laid.get(key) ?? []), { b, crossing }]);
    }
  }
  return out;
}

/** Whether (x, z) lies on one of the outlines (local rings: outer first, then holes). */
export function onOutlines(outlines: readonly Vector2[][][]): (x: number, z: number) => boolean {
  const grid = new Map<string, number[]>();
  const boxes = outlines.map((rings, id) => {
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of rings[0]) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++)
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
        const list = grid.get(`${cx},${cz}`) ?? [];
        list.push(id);
        grid.set(`${cx},${cz}`, list);
      }
    return { minX, minZ, maxX, maxZ };
  });
  return (x, z) =>
    (grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []).some((id) => {
      const b = boxes[id];
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
      const [outer, ...holes] = outlines[id];
      return inRing(outer, x, z) && !holes.some((h) => inRing(h, x, z));
    });
}

/**
 * 視覚障害者誘導用ブロック's faces, yellow (道路移動等円滑化基準 第34条): the left half 点状 (5 × 5
 * dots, JIS T 9251's least), the right 線状 (4 bars along v, the way to walk).
 */
function tactileTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size * 2;
  canvas.height = size;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  ctx.fillStyle = "#8a7440";
  ctx.fillRect(0, 0, size * 2, size);
  // Each block inside its joint (rects only: the tests' canvas stand-in has nothing else).
  ctx.fillStyle = "#d9a91a";
  ctx.fillRect(2, 2, size - 4, size - 4);
  ctx.fillRect(size + 2, 2, size - 4, size - 4);
  /** A rounded blob: a cross of two rects and a square, its shade offset down-right. */
  const blob = (cx: number, cy: number, r: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.fillRect(cx - r, cy - r * 0.55, 2 * r, 1.1 * r);
    ctx.fillRect(cx - r * 0.55, cy - r, 1.1 * r, 2 * r);
    ctx.fillRect(cx - r * 0.8, cy - r * 0.8, 1.6 * r, 1.6 * r);
  };
  const step = size / 5;
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 5; j++) {
      const [cx, cy] = [(i + 0.5) * step, (j + 0.5) * step];
      blob(cx + 1.5, cy + 1.5, step * 0.3, "#9c7a12");
      blob(cx, cy, step * 0.28, "#f3c63a");
    }
  const bar = size / 4;
  for (let i = 0; i < 4; i++) {
    const x = size + (i + 0.5) * bar;
    ctx.fillStyle = "#9c7a12";
    ctx.fillRect(x - bar * 0.17 + 1.5, size * 0.08, bar * 0.34, size * 0.84);
    ctx.fillStyle = "#f3c63a";
    ctx.fillRect(x - bar * 0.17, size * 0.08, bar * 0.34, size * 0.84);
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function pavingTexture(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  ctx.fillStyle = "#8f8a82";
  ctx.fillRect(0, 0, size, size);
  const bw = size / 5;
  const bh = size / 10;
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let row = 0; row < 10; row++) {
    for (let col = -1; col < 6; col++) {
      const x = col * bw + (row % 2 ? bw / 2 : 0);
      const shade = 150 + Math.floor(rand() * 40);
      ctx.fillStyle = `rgb(${shade},${shade - 4},${shade - 10})`;
      ctx.fillRect(x + 1.5, row * bh + 1.5, bw - 3, bh - 3);
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Raised paving with kerbs for the polygons around the player, plus a point test pedestrians use
 * to find the pavement beside a street.
 */
export class Pavements {
  private localToCurrent = new Matrix4();
  private currentToLocal = new Matrix4();
  private meshes: Mesh[] = [];
  private body: RAPIER.RigidBody | null = null;
  private polygons: Array<{ rings: Vector2[][]; minX: number; minZ: number; maxX: number; maxZ: number }> =
    [];
  private grid = new Map<string, number[]>();
  /** The 横断歩道's cut-downs the laid paving was lowered at (kerbCutDowns.ts), in its frame. */
  private cuts = new KerbCutDowns();
  private readonly materials: Record<PavementKind, StreetMaterial>;
  private readonly kerbMaterial = new StreetMaterial("concrete", { map: KERB_TEXTURE(), roughness: 0.85 });
  /** The kerb blocks' tops, a strip on the paving's edges (kerbTops), on the same texture. */
  private readonly kerbTopMaterial = new StreetMaterial("concrete", { map: KERB_TEXTURE(), roughness: 0.85 });
  /** 視覚障害者誘導用ブロック (tactilePaving.ts): yellow, dots and bars side by side in one texture. */
  private readonly tactileMaterial = new StreetMaterial("paving", { map: tactileTexture(), roughness: 0.7 });

  /**
   * What each polygon built (pieceSteps), kept for the next rebuild in the same frame: the paving is
   * laid 2 to 4 times a load (before its streets, with their plan and cut-downs, on decks, after a
   * cut) and again each 300 m with 2/3 of the same tiles. Only the last committed rebuild's.
   */
  private pieces = new Map<PavementPolygon, PolygonPieces>();
  /**
   * How many polygons the last rebuild took from `pieces`, how many it built, and how many of those
   * the paving Worker built.
   */
  lastBuild = { reused: 0, built: 0, inWorker: 0 };
  /** The paving Worker (pavingCompute.ts): absent, every polygon is built on the page. */
  compute: PavingCompute | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly groundAt: (x: number, z: number) => number | null,
    /**
     * Whether the ground in the box (minX, minZ)–(maxX, maxZ) stays as it reads now (main.ts: no
     * bridge deck there, which comes and goes with the streets). Paving built where it does not is
     * built again each time. Absent: always.
     */
    private readonly isGroundSteady: (
      minX: number,
      minZ: number,
      maxX: number,
      maxZ: number,
    ) => boolean = () => true,
  ) {
    // Wet like the road but less: Tokyo's interlocking paving is mostly permeable (透水性舗装).
    this.materials = {
      sidewalk: new StreetMaterial("paving", { map: pavingTexture(), roughness: 0.9 }),
      // 島 are mostly medians and channelising islands: weathered concrete, darker than paving.
      island: new StreetMaterial("concrete", { color: 0x7d7b76, roughness: 0.95 }),
    };
  }

  get count(): number {
    return this.polygons.length;
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    this.localToCurrent.premultiply(matrix);
    this.currentToLocal.copy(this.localToCurrent).invert();
    for (const mesh of this.meshes) mesh.applyMatrix4(matrix);
    if (this.body) reanchorBody(this.body, matrix, rotation);
  }

  rebuild(polys: PavementPolygon[], frame: LocalFrame, cuts = new KerbCutDowns()): void {
    for (const _ of this.rebuildSteps(polys, frame, () => false, cuts)) {
      /* synchronous compatibility path */
    }
  }

  /**
   * Lay `polys` a slice a frame; false if `isStale` turned true before they went in (nothing changed:
   * the old paving and its collider stay). `cuts`: the 横断歩道's cut-downs (kerbCutDowns.ts) in the
   * frame, where the paving comes down to a 2 cm step.
   */
  rebuildAsync(
    polys: PavementPolygon[],
    frame: LocalFrame,
    work: FrameWork,
    isStale: () => boolean = () => false,
    cuts = new KerbCutDowns(),
  ): Promise<boolean> {
    return work.run(this.rebuildSteps(polys, frame, isStale, cuts));
  }

  private *rebuildSteps(
    polys: PavementPolygon[],
    frame: LocalFrame,
    isStale: () => boolean,
    cuts: KerbCutDowns,
  ): Generator<void | boolean | Promise<unknown>, boolean> {
    const indexedRings: Vector2[][][] = [];
    const gridOf = drawnGridOf(frame);
    // Every polygon's outline first: where two meet edge to edge, neither draws a kerb (ringEdges).
    // A polygon that may be taken as built last time (reusable) has its outline from then.
    const outlines: Vector2[][][] = [];
    const earlier: Array<PolygonPieces | null> = [];
    for (const [n, poly] of polys.entries()) {
      if (n % 200 === 0) yield;
      const pieces = this.reusable(poly, frame, cuts);
      earlier.push(pieces);
      outlines.push(pieces?.outline ?? poly.rings.map((r) => densify(toLocalRing(r, frame), cuts)));
    }
    if (isStale()) return false;
    const drawn = outlines.filter((o) => o[0].length >= 3);
    const isPavingAt = onOutlines(drawn);
    // Taken only with the same edges shared with the paving beside it (no kerb on those).
    const isTaken = (pieces: PolygonPieces | null): pieces is PolygonPieces =>
      pieces !== null &&
      pieces.open.every((o, i) => !isPavingAt(pieces.probes[2 * i], pieces.probes[2 * i + 1]) === (o === 1));
    const due = [...polys.keys()].filter((n) => outlines[n][0].length >= 3 && !isTaken(earlier[n]));
    // Those on ground that stays (no deck) built in the paving Worker meanwhile, when there is one.
    const built = new Map<number, PieceData>();
    const compute = this.compute;
    const offPage = due.filter((n) => this.isSteadyOutline(outlines[n]));
    if (compute && offPage.length >= WORKER_LEAST) {
      // Filled when the Worker answers (null: build them here). The frames go on meanwhile: FrameWork
      // waits for it without a slice spent asking (a loop of yields spun 3 million times in 1.5 s at
      // 銀座, 50–67 ms frames).
      const reply: { pieces?: PieceData[] | null } = {};
      const outlinesOff = offPage.map((n) => outlines[n]);
      yield compute.build(frame, outlinesOff, drawn, cuts).then(
        (pieces) => (reply.pieces = pieces),
        () => (reply.pieces = null),
      );
      if (isStale()) return false;
      const pieces = reply.pieces ?? null;
      if (pieces) for (const [k, n] of offPage.entries()) built.set(n, pieces[k]);
    }
    const kept = new Map<PavementPolygon, PolygonPieces>();
    const laid: PolygonPieces[] = [];
    const counts = { reused: 0, built: 0, inWorker: built.size };
    for (const [n, poly] of polys.entries()) {
      yield;
      if (isStale()) return false;
      const outline = outlines[n];
      if (outline[0].length < 3) continue;
      let pieces = earlier[n];
      if (isTaken(pieces)) counts.reused++;
      else {
        const data =
          built.get(n) ??
          (yield* pieceSteps(outline, gridOf, cuts, isPavingAt, (x, z) => this.groundAt(x, z)));
        pieces = this.piecesOf(poly, outline, frame, cuts, data);
        counts.built++;
      }
      if (pieces.isKept) kept.set(poly, pieces);
      laid.push(pieces);
      indexedRings.push(outline);
    }
    yield;
    const ofKind = (kind: PavementKind) => laid.filter((p) => p.kind === kind).map((p) => p.top);
    const byKind = { sidewalk: joined(ofKind("sidewalk")), island: joined(ofKind("island")) };
    const kerb = joined(laid.map((p) => p.kerb));
    const kerbTop = joined(laid.map((p) => p.kerbTop));
    const collider = joined(laid.map((p) => ({ ...p.collider, uv: NO_UV })));
    // The 横断歩道's 誘導用ブロック, those wholly on the paving, on its top.
    yield;
    const tactile = tactileQuads(cuts, isPavingAt, (x, z) => this.groundAt(x, z));
    const parts: Array<{ geometry: BufferGeometry; material: StreetMaterial }> = [];
    for (const [builder, material] of [
      [byKind.sidewalk, this.materials.sidewalk],
      [byKind.island, this.materials.island],
      [kerb, this.kerbMaterial],
      [kerbTop, this.kerbTopMaterial],
      [tactile, this.tactileMaterial],
    ] as const) {
      const geometry = yield* this.prepareGeometry(builder);
      if (geometry) parts.push({ geometry, material });
    }
    let nextBody: RAPIER.RigidBody | null = null;
    let committed = false;
    try {
      if (collider.idx.length) {
        nextBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setEnabled(false));
        yield* this.colliderSteps(collider.pos, collider.idx, nextBody);
      }
      // Dropped before the swap: the finally removes the new body, the old paving stays whole.
      if (isStale()) return false;
      // Keep the old ground solid during preparation; the new body is disabled until this swap.
      if (this.body) this.world.removeRigidBody(this.body);
      this.body = nextBody;
      this.body?.setEnabled(true);
      committed = true;
      this.localToCurrent.identity();
      this.currentToLocal.identity();
      this.polygons = [];
      this.grid.clear();
      this.cuts = cuts;
      this.pieces = kept;
      this.lastBuild = counts;
      for (const rings of indexedRings) this.index(rings);
      const oldMeshes = this.meshes;
      this.meshes = [];
      for (const { geometry, material } of parts) {
        const mesh =
          oldMeshes.find((m) => m.material === material) ?? new Mesh(new BufferGeometry(), material);
        mesh.geometry = updateRoadGeometry(mesh.geometry, geometry);
        mesh.position.set(0, 0, 0);
        mesh.quaternion.identity();
        mesh.scale.set(1, 1, 1);
        mesh.receiveShadow = true;
        mesh.renderOrder = 3;
        // Named for a pick of the view shooter (scripts/qa/views.ts --pick) to tell it from the streets.
        mesh.name = "pavements";
        this.scene.add(mesh);
        this.meshes.push(mesh);
        yield true;
      }
      for (const mesh of oldMeshes) {
        if (this.meshes.includes(mesh)) continue;
        retireObject(mesh);
        mesh.geometry.dispose();
      }
    } finally {
      if (!committed && nextBody) this.world.removeRigidBody(nextBody);
    }
    return true;
  }

  private *colliderSteps(
    pos: ArrayLike<number>,
    index: ArrayLike<number>,
    body: RAPIER.RigidBody,
  ): Generator<void> {
    let vertices: number[] = [];
    let indices: number[] = [];
    const ids = new Map<number, number>();
    const flush = () => {
      this.world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices)),
        body,
      );
      vertices = [];
      indices = [];
      ids.clear();
    };
    for (let i = 0; i < index.length; i += 3) {
      for (let k = i; k < i + 3; k++) {
        const original = index[k];
        let local = ids.get(original);
        if (local === undefined) {
          local = vertices.length / 3;
          ids.set(original, local);
          vertices.push(pos[original * 3], pos[original * 3 + 1], pos[original * 3 + 2]);
        }
        indices.push(local);
      }
      const full = indices.length >= 6000;
      if (full) {
        flush();
        yield;
      }
    }
    if (indices.length) flush();
  }

  /** Is (x, z) on a pavement polygon? */
  contains(x: number, z: number): boolean {
    const point = new Vector3(x, 0, z).applyMatrix4(this.currentToLocal);
    x = point.x;
    z = point.z;
    for (const i of this.grid.get(cellKey(x, z)) ?? []) {
      const p = this.polygons[i];
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (!inRing(p.rings[0], x, z)) continue;
      if (p.rings.slice(1).some((h) => inRing(h, x, z))) continue;
      return true;
    }
    return false;
  }

  /**
   * The kerb (m) a pavement at (x, z) stands over the ground: KERB, lower in a 横断歩道's cut-down
   * (kerbCutDowns.ts); 0 off the pavements.
   */
  kerbAt(x: number, z: number): number {
    if (!this.contains(x, z)) return 0;
    const point = new Vector3(x, 0, z).applyMatrix4(this.currentToLocal);
    return this.cuts.kerbAt(point.x, point.z);
  }

  clear(): void {
    this.localToCurrent.identity();
    this.currentToLocal.identity();
    for (const m of this.meshes) {
      retireObject(m);
      m.geometry.dispose();
    }
    this.meshes = [];
    if (this.body) this.world.removeRigidBody(this.body);
    this.body = null;
    this.polygons = [];
    this.grid.clear();
    this.cuts = new KerbCutDowns();
    this.pieces.clear();
  }

  /**
   * What `poly` built last time, if it would build the same now: in this frame, with the same
   * cut-downs reaching it, on ground that read whole then and stays (isGroundSteady).
   */
  private reusable(poly: PavementPolygon, frame: LocalFrame, cuts: KerbCutDowns): PolygonPieces | null {
    const p = this.pieces.get(poly);
    if (!p || p.frame !== frame) return null;
    const [minX, minZ, maxX, maxZ] = p.box;
    if (cuts.keyIn(minX - BOX_MARGIN, minZ - BOX_MARGIN, maxX + BOX_MARGIN, maxZ + BOX_MARGIN) !== p.cutKey)
      return null;
    if (!this.isGroundSteady(minX - BOX_MARGIN, minZ - BOX_MARGIN, maxX + BOX_MARGIN, maxZ + BOX_MARGIN))
      return null;
    return p;
  }

  /** Whether the ground round an outline stays (isGroundSteady): no deck there, so the Worker may build it. */
  private isSteadyOutline(outline: Vector2[][]): boolean {
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of outline[0]) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    return this.isGroundSteady(minX - BOX_MARGIN, minZ - BOX_MARGIN, maxX + BOX_MARGIN, maxZ + BOX_MARGIN);
  }

  /** `poly`'s pieces (pieceSteps), with what tells whether they may be taken next time (reusable). */
  private piecesOf(
    poly: PavementPolygon,
    outline: Vector2[][],
    frame: LocalFrame,
    cuts: KerbCutDowns,
    data: PieceData,
  ): PolygonPieces {
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of outline[0]) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    const [x0, z0, x1, z1] = [minX - BOX_MARGIN, minZ - BOX_MARGIN, maxX + BOX_MARGIN, maxZ + BOX_MARGIN];
    return {
      ...data,
      frame,
      box: [minX, minZ, maxX, maxZ],
      cutKey: cuts.keyIn(x0, z0, x1, z1),
      isKept: data.isGroundWhole && this.isGroundSteady(x0, z0, x1, z1),
      kind: poly.kind,
      outline,
    };
  }

  private index(rings: Vector2[][]): void {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const p of rings[0]) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    const id = this.polygons.length;
    this.polygons.push({ rings, minX, minZ, maxX, maxZ });
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++) {
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
        const key = `${cx},${cz}`;
        const list = this.grid.get(key) ?? [];
        list.push(id);
        this.grid.set(key, list);
      }
    }
  }

  private *prepareGeometry(b: Builder | Packed): Generator<void, BufferGeometry | null> {
    if (b.idx.length === 0) return null;
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(b.pos, 3));
    g.setAttribute("uv", new Float32BufferAttribute(b.uv, 2));
    g.setIndex(Array.isArray(b.idx) ? b.idx : new BufferAttribute(b.idx, 1));
    yield* roadGeometrySteps(g);
    return g;
  }
}

/**
 * One polygon's paving top, kerb faces, kerb tops and collider (indices from 0), in the frame of its
 * `outline` (its rings densified with `cuts`), on `groundAt` (a kerb over it). The same on the page and
 * in the paving Worker (pavingCompute.ts).
 */
export function* pieceSteps(
  outline: Vector2[][],
  gridOf: GridOf,
  cuts: KerbCutDowns,
  /** Whether paving lies at (x, z): past an edge, that edge has no kerb (ringEdges). */
  isPavingAt: (x: number, z: number) => boolean,
  groundAt: (x: number, z: number) => number | null,
): Generator<void, PieceData> {
  let isGroundWhole = true;
  const ground = (x: number, z: number) => {
    const g = groundAt(x, z);
    if (g === null) isGroundWhole = false;
    return g ?? 0;
  };
  // Cut along the drawn ground's creases, so the paving lies on it (meshCreases.ts).
  const { rings, pts: flat, tris: onCreases } = pavingOnCreases(outline, gridOf);
  // Finer where a 横断歩道's cut-down bends the paving (its flat meets its ramps).
  const tris = cuts.refine(flat, onCreases);
  // A wide polygon cut to the mesh is thousands of triangles: let the frame end between the two.
  yield;
  const kerbs = flat.map((p) => cuts.kerbAt(p.x, p.y));
  const paved = (x: number, z: number) => ground(x, z) + cuts.kerbAt(x, z);
  const heights = liftedHeights(flat, tris, paved);
  // Top surface.
  const top: Builder = { pos: [], uv: [], idx: [] };
  const kerb: Builder = { pos: [], uv: [], idx: [] };
  const kerbTop: Builder = { pos: [], uv: [], idx: [] };
  const colliderPos: number[] = [];
  const colliderIdx: number[] = [];
  flat.forEach((p, i) => {
    top.pos.push(p.x, heights[i], p.y);
    top.uv.push(p.x, p.y);
    colliderPos.push(p.x, heights[i], p.y);
  });
  for (const [i, j, k] of tris) {
    // Wind each triangle to face up (+Y) whatever order the triangulator returned.
    const [pa, pb, pc] = [flat[i], flat[j], flat[k]];
    const isUp = (pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) > 0;
    const [u, v] = isUp ? [j, k] : [k, j];
    top.idx.push(i, u, v);
    colliderIdx.push(i, u, v);
  }
  // Kerb faces round every ring, from below the road surface up to the paving, in 600 mm blocks
  // (kerbTexture), and the blocks' tops a strip on the paving's edge (kerbTops).
  const probes: number[] = [];
  const open: boolean[] = [];
  let offset = 0;
  for (const [r, ring] of rings.entries()) {
    const edges = ringEdges(flat, offset, ring.length, r > 0, isPavingAt);
    for (const p of edges.probes) probes.push(p.x, p.z);
    open.push(...edges.open);
    kerbTops(ring, offset, flat, heights, edges, kerbTop, (x, z) => paved(x, z));
    let along = 0;
    for (let i = 0; i < ring.length; i++) {
      const ia = offset + i;
      const ic = offset + ((i + 1) % ring.length);
      const a = flat[ia];
      const c = flat[ic];
      const ya = heights[ia];
      const yc = heights[ic];
      const len = a.distanceTo(c);
      const [u0, u1] = [along / KERB_BLOCK.length, (along + len) / KERB_BLOCK.length];
      along += len;
      // No kerb where the next piece of 歩道 goes on beyond the edge.
      if (!edges.open[i]) continue;
      // Down to the street's surface under it (a cut-down's kerb is 2 cm), and 5 cm into it.
      const [ka, kc] = [kerbs[ia], kerbs[ic]];
      const k0 = kerb.pos.length / 3;
      kerb.pos.push(a.x, ya, a.y, c.x, yc, c.y, c.x, yc - kc - 0.05, c.y, a.x, ya - ka - 0.05, a.y);
      kerb.uv.push(u0, KERB_TOP_V, u1, KERB_TOP_V, u1, KERB_FACE_V, u0, KERB_FACE_V);
      kerb.idx.push(k0, k0 + 1, k0 + 2, k0, k0 + 2, k0 + 3, k0, k0 + 2, k0 + 1, k0, k0 + 3, k0 + 2);
      const q = colliderPos.length / 3;
      colliderPos.push(a.x, ya, a.y, c.x, yc, c.y, c.x, yc - kc, c.y, a.x, ya - ka, a.y);
      colliderIdx.push(q, q + 1, q + 2, q, q + 2, q + 3, q, q + 2, q + 1, q, q + 3, q + 2);
    }
    offset += ring.length;
  }
  return {
    top: packed(top),
    kerb: packed(kerb),
    kerbTop: packed(kerbTop),
    collider: { pos: new Float32Array(colliderPos), idx: new Uint32Array(colliderIdx) },
    probes: new Float64Array(probes),
    open: Uint8Array.from(open, (o) => (o ? 1 : 0)),
    isGroundWhole,
  };
}

type Builder = { pos: number[]; uv: number[]; idx: number[] };
export type Packed = { pos: Float32Array; uv: Float32Array; idx: Uint32Array };
/** What one polygon builds (pieceSteps), float32 as the GPU and Rapier take it anyway. */
export type PieceData = {
  top: Packed;
  kerb: Packed;
  kerbTop: Packed;
  collider: { pos: Float32Array; idx: Uint32Array };
  /** Where it looked past each edge for paving beside it (ringEdges: x, z pairs), and 1 if none was there. */
  probes: Float64Array;
  open: Uint8Array;
  /** Every ground height it read was there (none null). */
  isGroundWhole: boolean;
};
/** A polygon's build, kept for the next lay (Pavements.reusable). */
type PolygonPieces = PieceData & {
  frame: LocalFrame;
  /** Its outer ring's box (local x, z). */
  box: [number, number, number, number];
  /** The cut-downs reaching it (KerbCutDowns.keyIn). */
  cutKey: string;
  isKept: boolean;
  kind: PavementKind;
  /** Its rings in the frame, densified. */
  outline: Vector2[][];
};
/**
 * How far round a polygon's box its cut-downs and decks are looked for (m): the kerb tops' inner
 * corners lie inside it, a cut-down's bend on its edge.
 */
const BOX_MARGIN = 1;
/**
 * The fewest polygons to build that go to the paving Worker: a few are built on the page faster than
 * their outlines and ground tiles are copied over.
 */
const WORKER_LEAST = 16;

const packed = (b: Builder): Packed => ({
  pos: new Float32Array(b.pos),
  uv: new Float32Array(b.uv),
  idx: new Uint32Array(b.idx),
});

const NO_UV = new Float32Array(0);

/** The polygons' pieces end to end in one, each one's indices moved past those before it. */
function joined(pieces: readonly Packed[]): Packed {
  let [nPos, nUv, nIdx] = [0, 0, 0];
  for (const p of pieces) [nPos, nUv, nIdx] = [nPos + p.pos.length, nUv + p.uv.length, nIdx + p.idx.length];
  const out: Packed = { pos: new Float32Array(nPos), uv: new Float32Array(nUv), idx: new Uint32Array(nIdx) };
  [nPos, nUv, nIdx] = [0, 0, 0];
  for (const p of pieces) {
    out.pos.set(p.pos, nPos);
    out.uv.set(p.uv, nUv);
    const base = nPos / 3;
    for (let i = 0; i < p.idx.length; i++) out.idx[nIdx + i] = base + p.idx[i];
    [nPos, nUv, nIdx] = [nPos + p.pos.length, nUv + p.uv.length, nIdx + p.idx.length];
  }
  return out;
}

const CELL = 32;
const cellKey = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

/** A lon / lat ring in the frame, as (x, z) in a Vector2. */
/**
 * About how wide a PLATEAU road area is (m), from its area A and outline length P alone (holes
 * subtract their area and add their outline): a long strip of width W has P ≈ 2L, so W ≈ 2A / P;
 * a junction box is nearer a square of side W, P ≈ 4W, so W ≈ 4A / P. What the street lamps'
 * average light picks its lighting class by (streetLights.ts farLuxNode), where the area has no
 * GSI cross-section. Clipping at the tile's edge adds a short side, which barely moves it.
 */
export function roadAreaWidth(rings: readonly Vector2[][], kind: RoadAreaKind): number {
  let area = 0;
  let perimeter = 0;
  for (const ring of rings) {
    let twice = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      twice += a.x * b.y - b.x * a.y;
      perimeter += a.distanceTo(b);
    }
    // The outer ring adds, holes (wound the other way, or not) subtract.
    area += ring === rings[0] ? Math.abs(twice) / 2 : -Math.abs(twice) / 2;
  }
  if (perimeter <= 0 || area <= 0) return 0;
  return ((kind === "junction" ? 4 : 2) * area) / perimeter;
}

/**
 * The width (m) a PLATEAU road area's street lamps go by: the GSI street it belongs to, asked at
 * three points inside it (its centroid, and half way from there to the outline a quarter and three
 * quarters round). Why not roadAreaWidth alone: PLATEAU splits a divided street's carriageway at
 * its median, so each half of 日比谷通り (25 m) read 9–12 m while its junction boxes read 27–30 m,
 * and the average light changed in steps at every junction. A junction takes the widest street
 * through it, a carriageway the middle answer (a side street's piece by a wide road is not lit as
 * the wide road). Without any answer: roadAreaWidth.
 */
export function roadAreaLampWidth(
  rings: readonly Vector2[][],
  kind: RoadAreaKind,
  widthAt: ((x: number, z: number) => number | null) | null,
): number {
  const outer = rings[0];
  if (!widthAt || outer.length < 3) return roadAreaWidth(rings, kind);
  let cx = 0;
  let cy = 0;
  let twice = 0;
  let perimeter = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    const cross = a.x * b.y - b.x * a.y;
    twice += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
    perimeter += a.distanceTo(b);
  }
  if (Math.abs(twice) < 1e-6) return roadAreaWidth(rings, kind);
  cx /= 3 * twice;
  cy /= 3 * twice;
  const round = (t: number): Vector2 => {
    let left = t * perimeter;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i];
      const b = outer[(i + 1) % outer.length];
      const d = a.distanceTo(b);
      if (left <= d) return a.clone().lerp(b, d > 0 ? left / d : 0);
      left -= d;
    }
    return outer[0];
  };
  const widths: number[] = [];
  for (const p of [new Vector2(cx, cy), round(0.25), round(0.75)]) {
    const isCentroid = p.x === cx && p.y === cy;
    const w = isCentroid ? widthAt(p.x, p.y) : widthAt((p.x + cx) / 2, (p.y + cy) / 2);
    if (w !== null && w > 0) widths.push(w);
  }
  if (widths.length === 0) return roadAreaWidth(rings, kind);
  const sorted = widths.toSorted((a, b) => a - b);
  return kind === "junction" ? sorted[sorted.length - 1] : sorted[Math.floor((sorted.length - 1) / 2)];
}

export function toLocalRing(ring: number[], frame: LocalFrame): Vector2[] {
  const out: Vector2[] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const v = frame.toLocal(ring[i + 1], ring[i], frame.origin.h);
    out.push(new Vector2(v.x, v.z));
  }
  return out;
}

/**
 * Vertex heights for a triangulated polygon: ground + kerb at each vertex, then raised wherever
 * the ground inside a long triangle (a wide pavement spans tens of metres between ring
 * vertices) would stand above the interpolated paving, so the road surface never shows through.
 * Shared vertices keep the surface watertight.
 */
export function liftedHeights(
  pts: Vector2[],
  tris: number[][],
  heightAt: (x: number, z: number) => number,
): number[] {
  const h = pts.map((p) => heightAt(p.x, p.y));
  // One pass: every vertex of a short triangle rises by at least that triangle's deficit, and a
  // probe's height is a blend of its vertices', so no probe is left short. Why not a second pass:
  // it never lifted anything (a mutation skipping it passed every test).
  const lift = Array.from({ length: pts.length }, () => 0);
  for (const t of tris) {
    const probes: Array<[number, number, number]> = [
      [1 / 3, 1 / 3, 1 / 3],
      [0.5, 0.5, 0],
      [0, 0.5, 0.5],
      [0.5, 0, 0.5],
    ];
    for (const [k, [wa, wb, wc]] of probes.entries()) {
      const x = pts[t[0]].x * wa + pts[t[1]].x * wb + pts[t[2]].x * wc;
      const z = pts[t[0]].y * wa + pts[t[1]].y * wb + pts[t[2]].y * wc;
      const deficit = heightAt(x, z) - (h[t[0]] * wa + h[t[1]] * wb + h[t[2]] * wc);
      if (deficit > 0) for (const i of t) lift[i] = Math.max(lift[i], deficit);
      // The centre on the ground: a triangle cut to one of the mesh's planes (meshCreases.ts), whose
      // edges add nothing. Why not look at them anyway: they were most of the paving's build.
      const isOnGroundAtCentre = k === 0 && Math.abs(deficit) < 0.001;
      if (isOnGroundAtCentre) break;
    }
  }
  for (let i = 0; i < h.length; i++) h[i] += lift[i];
  return h;
}

/**
 * Extra vertices along long edges so the paving follows the ground: every EDGE_STEP, and where a
 * 横断歩道's cut-down bends the kerb (`cuts`, KerbCutDowns.bendsAt), so the kerb face follows it down.
 */
export function densify(ring: Vector2[], cuts?: KerbCutDowns): Vector2[] {
  const out: Vector2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.floor(a.distanceTo(b) / EDGE_STEP));
    for (let k = 0; k < n; k++) {
      const p = k === 0 ? a : a.clone().lerp(b, k / n);
      out.push(p);
      if (!cuts) continue;
      const q = a.clone().lerp(b, (k + 1) / n);
      for (const t of cuts.bendsAt(p, q)) out.push(p.clone().lerp(q, t));
    }
  }
  return out;
}

function inRing(ring: Vector2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > z !== b.y > z && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
