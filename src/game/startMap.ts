import { GSI } from "../config";
import type { AreaIndex } from "../geo/areas";
import { getLocale, t, type MessageKey } from "../i18n";
import { OPERATOR_KEY } from "./roadNames";
import { fitCanvas } from "./navMap";
import { renderPlaceList } from "./placePicker";
import { searchPlaces, type Place } from "./warp";

/**
 * スタート地点を地図で選ぶ (the user asked for it, 2026-12-13): a flat map of GSI's 標準地図 on the
 * start screen, the area the game can be played in (東京 23 区, areas.json) left bright and the rest
 * dimmed with the wards' outline drawn, the spots of the start picker as dots, and a search over
 * them, the open-data spots and every town (町丁). A tap picks a place (a dot within reach of the
 * finger picks that spot); 「ここからスタート」 reloads at it as the picker does (startPoint.ts
 * startAt). Nothing but GSI's tiles is fetched: the search is over the game's own data.
 *
 * Why a hand-made map and not a map library: one view with pan, pinch and wheel zoom is all it
 * needs, and a dependency would be the biggest part of the start screen.
 */

/** A place the map can start at: `value` is what the start picker takes (startPoint.ts). */
export type MapSpot = Place & { value: string; marker?: MarkerKind };
export type MarkerKind = "default" | "landmark" | "entrance" | "station";

const TILE = 256;
/** 標準地図 has tiles from z5 to z18; the map is not zoomed out past the 23 wards. */
const MIN_ZOOM = 10;
const MAX_ZOOM = 18;
/** The level the wards' outline is built at, relative to ORIGIN: small numbers for Path2D's floats. */
const REF_Z = 12;
const ORIGIN = { lat: 35.68, lon: 139.76 };
/** The map's middle is kept within this box (the 23 wards and a margin). */
const PAN_BOX = { minLat: 35.45, maxLat: 35.87, minLon: 139.5, maxLon: 139.98 };
/** A tap within this many CSS px of a dot picks that spot. */
const SNAP_PX = 18;
/** A press that moves less than this is a tap. */
const TAP_SLOP_PX = 8;
const TILE_CACHE = 400;

/** Web Mercator, in pixels of the whole world at zoom `z` (256-px tiles; fractional z allowed). */
export const worldX = (lon: number, z: number): number => ((lon + 180) / 360) * TILE * 2 ** z;
export function worldY(lat: number, z: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
}
export const lonAt = (x: number, z: number): number => (x / (TILE * 2 ** z)) * 360 - 180;
export function latAt(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / (TILE * 2 ** z);
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

export type View = { lat: number; lon: number; zoom: number; w: number; h: number };
export type TileDraw = { z: number; x: number; y: number; dx: number; dy: number; size: number };

/** The tiles covering the view: the level nearest its zoom, scaled to fit, with where each goes. */
export function tilesInView(v: View): TileDraw[] {
  const z = Math.min(MAX_ZOOM, Math.max(0, Math.round(v.zoom)));
  const scale = 2 ** (v.zoom - z);
  const left = worldX(v.lon, z) - v.w / 2 / scale;
  const top = worldY(v.lat, z) - v.h / 2 / scale;
  const right = left + v.w / scale;
  const bottom = top + v.h / scale;
  const last = 2 ** z - 1;
  const out: TileDraw[] = [];
  for (let y = Math.max(0, Math.floor(top / TILE)); y <= Math.min(last, Math.floor(bottom / TILE)); y++)
    for (let x = Math.max(0, Math.floor(left / TILE)); x <= Math.min(last, Math.floor(right / TILE)); x++)
      out.push({ z, x, y, dx: (x * TILE - left) * scale, dy: (y * TILE - top) * scale, size: TILE * scale });
  return out;
}

/** Screen position (CSS px from the canvas's top left) of a place in the view. */
export function toScreen(v: View, lat: number, lon: number): { x: number; y: number } {
  return {
    x: v.w / 2 + worldX(lon, v.zoom) - worldX(v.lon, v.zoom),
    y: v.h / 2 + worldY(lat, v.zoom) - worldY(v.lat, v.zoom),
  };
}

/** The place under a screen position. */
export function fromScreen(v: View, x: number, y: number): { lat: number; lon: number } {
  return {
    lat: latAt(worldY(v.lat, v.zoom) + y - v.h / 2, v.zoom),
    lon: lonAt(worldX(v.lon, v.zoom) + x - v.w / 2, v.zoom),
  };
}

/** The view zoomed by `dz` with the place under (x, y) kept there (a wheel's or a pinch's point). */
export function zoomAround(v: View, x: number, y: number, dz: number): View {
  const at = fromScreen(v, x, y);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom + dz));
  const lat = latAt(worldY(at.lat, zoom) - (y - v.h / 2), zoom);
  const lon = lonAt(worldX(at.lon, zoom) - (x - v.w / 2), zoom);
  return clampView({ ...v, zoom, lat, lon });
}

/** The view moved by (dx, dy) CSS px (dragged that way: the map follows the finger). */
export function panBy(v: View, dx: number, dy: number): View {
  const lat = latAt(worldY(v.lat, v.zoom) - dy, v.zoom);
  const lon = lonAt(worldX(v.lon, v.zoom) - dx, v.zoom);
  return clampView({ ...v, lat, lon });
}

const clampView = (v: View): View => ({
  ...v,
  lat: Math.min(PAN_BOX.maxLat, Math.max(PAN_BOX.minLat, v.lat)),
  lon: Math.min(PAN_BOX.maxLon, Math.max(PAN_BOX.minLon, v.lon)),
});

/** The picker value of a place that is no listed spot: 5 decimals (about 1 m) as ?start= has it. */
export const pointValue = (lat: number, lon: number): string => `${lat.toFixed(5)},${lon.toFixed(5)}`;

/** The spot drawn nearest (x, y), within `reach` CSS px; else null. */
export function nearestSpot<T extends { lat: number; lon: number }>(
  v: View,
  spots: readonly T[],
  x: number,
  y: number,
  reach = SNAP_PX,
): T | null {
  let best: T | null = null;
  let bestD = reach * reach;
  for (const s of spots) {
    const p = toScreen(v, s.lat, s.lon);
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d <= bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

const cornerKey = (x: number, y: number) => `${x},${y}`;
const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * The outline of the union of the towns' rings (1e-5° integers, x = lon, y = lat): the edges only
 * one town has, chained into closed rings. A border two towns share is in both of them and drops out,
 * so ~200,000 corners become ~10,000. Filled even-odd, as rings of the area's edge and its holes.
 */
export function areaOutline(rings: Iterable<Int32Array>): Int32Array[] {
  const count = new Map<string, number>();
  for (const r of rings) {
    const n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = cornerKey(r[2 * i], r[2 * i + 1]);
      const b = cornerKey(r[2 * j], r[2 * j + 1]);
      if (a === b) continue;
      const k = edgeKey(a, b);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  // Edges an odd number of towns have: every corner then has an even number of them, so walking
  // unused edges from a corner comes back to it.
  const next = new Map<string, string[]>();
  for (const [k, c] of count) {
    if (c % 2 === 0) continue;
    const [a, b] = k.split("|");
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  const used = new Set<string>();
  const out: Int32Array[] = [];
  for (const [start, ends] of next) {
    for (const first of ends) {
      if (used.has(edgeKey(start, first))) continue;
      const ring: number[] = [];
      let at = start;
      let to: string | undefined = first;
      while (to !== undefined) {
        used.add(edgeKey(at, to));
        const [x, y] = at.split(",").map(Number);
        ring.push(x, y);
        at = to;
        if (at === start) break;
        to = (next.get(at) ?? []).find((b) => !used.has(edgeKey(at, b)));
      }
      if (ring.length >= 6) out.push(Int32Array.from(ring));
    }
  }
  return out;
}

/**
 * The start picker's spots as the map draws them: the default start, the towers, the 都市高速's
 * entrances, the stations. `value` is each one's entry in the picker (startPoint.ts), so starting
 * at it names it as choosing it there does.
 */
export function startSpots(o: {
  home: { lat: number; lon: number };
  landmarks: ReadonlyArray<{ name: string; key: MessageKey; ward: string; lat: number; lon: number }>;
  entrances: ReadonlyArray<{ name: string; lat: number; lon: number }>;
  stations: ReadonlyArray<{ name: string; ward: string; lat: number; lon: number }>;
}): MapSpot[] {
  const entranceKind = t("warp.kind.xwEntrance", { operator: t(OPERATOR_KEY) });
  return [
    {
      name: t("start.default"),
      kind: t("startMap.kind.default"),
      lat: o.home.lat,
      lon: o.home.lon,
      value: "",
      marker: "default",
    },
    ...o.landmarks.map((l) => ({
      name: t(l.key),
      aka: l.name,
      kind: t("warp.kind.landmark"),
      ward: l.ward,
      lat: l.lat,
      lon: l.lon,
      value: `${l.lat},${l.lon}`,
      marker: "landmark" as const,
    })),
    ...o.entrances.map((e) => ({
      name: e.name,
      kind: entranceKind,
      lat: e.lat,
      lon: e.lon,
      value: `${e.lat},${e.lon}`,
      marker: "entrance" as const,
    })),
    ...o.stations.map((s) => ({
      name: s.name,
      kind: t("startMap.kind.station"),
      ward: s.ward,
      lat: s.lat,
      lon: s.lon,
      value: `${s.lat},${s.lon}`,
      marker: "station" as const,
    })),
  ];
}

/** Found by the search only: the open-data spots (kind = their category's name) and the towns. */
export function searchOnlySpots(
  spots: ReadonlyArray<{ name: string; kind: string; ward: string; lat: number; lon: number }>,
  towns: ReadonlyArray<{ ward: string; town: string; lat: number; lon: number }>,
): MapSpot[] {
  return [
    ...spots.map((p) => ({ ...p, value: pointValue(p.lat, p.lon) })),
    ...towns.map((w) => ({
      name: w.town,
      kind: t("startMap.kind.town"),
      ward: w.ward,
      lat: w.lat,
      lon: w.lon,
      value: pointValue(w.lat, w.lon),
    })),
  ];
}

const MARKER_STYLE: Record<MarkerKind, { r: number; fill: string }> = {
  default: { r: 6, fill: "#e8590c" },
  landmark: { r: 6, fill: "#e8590c" },
  entrance: { r: 6, fill: "#2f9e44" },
  station: { r: 4, fill: "#1c7ed6" },
};

type Chosen = { lat: number; lon: number; value: string; label: string };

export type StartMapDeps = {
  dialog: HTMLDialogElement;
  canvas: HTMLCanvasElement;
  query: HTMLInputElement;
  results: HTMLElement;
  chosen: HTMLElement;
  go: HTMLButtonElement;
  zoomIn: HTMLButtonElement;
  zoomOut: HTMLButtonElement;
  /** The start picker's spots, drawn as dots (built on opening, in the language in force). */
  spots: () => MapSpot[];
  /** Found by the search only: the open-data spots, the towns. */
  extra: () => MapSpot[];
  areas: AreaIndex | null;
  /** The ward and town of a place, for a tap that is on no spot. */
  nameAt: (lat: number, lon: number) => string | null;
  /** Whether a place can be started at (in the 23 wards). */
  canStart: (lat: number, lon: number) => boolean;
  /** Where the game starts now: the map opens there with it chosen. */
  current: { lat: number; lon: number; value: string; label: () => string };
  onStart: (value: string) => void;
};

/** The start screen's map: opened by 「地図から選ぶ」 (main.ts). */
export class StartMap {
  private view: View;
  private chosen: Chosen | null;
  private readonly tiles = new Map<string, HTMLImageElement | "failed">();
  private outline: Path2D | null = null;
  private spots: MapSpot[] = [];
  private searchable: MapSpot[] = [];
  private frame = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; at: number; moved: boolean } | null = null;

  constructor(private readonly d: StartMapDeps) {
    const { current } = d;
    this.view = { lat: current.lat, lon: current.lon, zoom: 14, w: 0, h: 0 };
    this.chosen = { lat: current.lat, lon: current.lon, value: current.value, label: current.label() };
    this.wire();
  }

  open(): void {
    this.spots = this.d.spots();
    this.searchable = [...this.spots, ...this.d.extra()];
    this.d.query.value = "";
    this.showResults([]);
    this.d.dialog.showModal();
    this.showChosen();
    this.requestDraw();
  }

  private wire(): void {
    const { canvas, query, go, zoomIn, zoomOut, dialog } = this.d;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      this.pointers.set(e.pointerId, p);
      // A second finger makes it a pinch, never a tap.
      this.press = this.pointers.size === 1 ? { ...p, at: performance.now(), moved: false } : null;
    });
    canvas.addEventListener("pointermove", (e) => {
      const before = this.pointers.get(e.pointerId);
      if (!before) return;
      const now = local(e);
      if (this.pointers.size === 1) {
        if (this.press && Math.hypot(now.x - this.press.x, now.y - this.press.y) > TAP_SLOP_PX)
          this.press.moved = true;
        if (!this.press || this.press.moved) this.view = panBy(this.view, now.x - before.x, now.y - before.y);
      } else if (this.pointers.size === 2) {
        const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          const d0 = Math.hypot(before.x - other.x, before.y - other.y);
          const d1 = Math.hypot(now.x - other.x, now.y - other.y);
          const mid0 = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
          const mid1 = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
          if (d0 > 0 && d1 > 0) this.view = zoomAround(this.view, mid0.x, mid0.y, Math.log2(d1 / d0));
          this.view = panBy(this.view, mid1.x - mid0.x, mid1.y - mid0.y);
        }
      }
      this.pointers.set(e.pointerId, now);
      this.requestDraw();
    });
    const release = (e: PointerEvent, isTap: boolean) => {
      if (!this.pointers.delete(e.pointerId)) return;
      const press = this.press;
      this.press = null;
      const isQuick = press !== null && performance.now() - press.at < 800;
      if (isTap && press && !press.moved && isQuick && this.pointers.size === 0) this.tap(press.x, press.y);
    };
    canvas.addEventListener("pointerup", (e) => release(e, true));
    canvas.addEventListener("pointercancel", (e) => release(e, false));
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const p = local(e);
        const dz = Math.max(-0.5, Math.min(0.5, -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.002)));
        this.view = zoomAround(this.view, p.x, p.y, dz);
        this.requestDraw();
      },
      { passive: false },
    );
    // Keys on the focused map: arrows move it, + and - zoom.
    canvas.addEventListener("keydown", (e) => {
      const step = 80;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [step, 0],
        ArrowRight: [-step, 0],
        ArrowUp: [0, step],
        ArrowDown: [0, -step],
      };
      const move = moves[e.key];
      if (move) this.view = panBy(this.view, ...move);
      else if (e.key === "+" || e.key === "=") this.zoomBy(1);
      else if (e.key === "-") this.zoomBy(-1);
      else return;
      e.preventDefault();
      this.requestDraw();
    });
    zoomIn.addEventListener("click", () => this.zoomBy(1));
    zoomOut.addEventListener("click", () => this.zoomBy(-1));
    query.addEventListener("input", () => this.search());
    query.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      const first = searchPlaces(this.searchable, query.value, 1)[0] as MapSpot | undefined;
      if (first) this.choose(first, true);
    });
    go.addEventListener("click", () => {
      if (this.chosen) this.d.onStart(this.chosen.value);
    });
    new ResizeObserver(() => this.requestDraw()).observe(canvas);
    dialog.addEventListener("close", () => this.pointers.clear());
  }

  private zoomBy(dz: number): void {
    this.view = zoomAround(this.view, this.view.w / 2, this.view.h / 2, dz);
    this.requestDraw();
  }

  private search(): void {
    const q = this.d.query.value;
    this.showResults(q.trim() ? (searchPlaces(this.searchable, q, 8) as MapSpot[]) : []);
  }

  private showResults(found: MapSpot[]): void {
    const { results } = this.d;
    const separator = getLocale() === "en" ? " · " : "・";
    renderPlaceList(results, found, (p) => this.choose(p as MapSpot, true), { separator });
    results.hidden = found.length === 0;
  }

  /** Chooses a spot; from the search, the map goes there too. */
  private choose(spot: MapSpot, isFound: boolean): void {
    this.chosen = { lat: spot.lat, lon: spot.lon, value: spot.value, label: spot.name };
    if (isFound) {
      this.view = clampView({
        ...this.view,
        lat: spot.lat,
        lon: spot.lon,
        zoom: Math.max(this.view.zoom, 15),
      });
      this.d.query.blur();
      this.showResults([]);
    }
    this.showChosen();
    this.requestDraw();
  }

  private tap(x: number, y: number): void {
    const spot = nearestSpot(this.view, this.spots, x, y);
    if (spot) return this.choose(spot, false);
    const { lat, lon } = fromScreen(this.view, x, y);
    if (!this.d.canStart(lat, lon)) {
      this.chosen = null;
      this.showChosen(t("startMap.outside"));
      this.requestDraw();
      return;
    }
    const label = this.d.nameAt(lat, lon) ?? t("start.picked");
    this.chosen = { lat, lon, value: pointValue(lat, lon), label };
    this.showChosen();
    this.requestDraw();
  }

  private showChosen(message?: string): void {
    const { chosen, go } = this.d;
    chosen.textContent =
      message ?? (this.chosen ? t("startMap.chosen", { place: this.chosen.label }) : t("startMap.hint"));
    go.disabled = this.chosen === null;
  }

  private requestDraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    if (!this.d.dialog.open) return;
    const fit = fitCanvas(this.d.canvas);
    if (!fit) return;
    const { ctx, w, h } = fit;
    this.view = { ...this.view, w, h };
    const v = this.view;
    ctx.fillStyle = "#e9e7e2";
    ctx.fillRect(0, 0, w, h);
    for (const tile of tilesInView(v)) this.drawTile(ctx, tile);
    this.drawArea(ctx, v);
    for (const s of this.spots) {
      const { r, fill } = MARKER_STYLE[s.marker ?? "station"];
      const p = toScreen(v, s.lat, s.lon);
      if (p.x < -r || p.y < -r || p.x > w + r || p.y > h + r) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
    if (this.chosen) drawPin(ctx, toScreen(v, this.chosen.lat, this.chosen.lon));
  }

  /** A tile, or while it loads the part of a coarser one already here that covers it. */
  private drawTile(ctx: CanvasRenderingContext2D, tile: TileDraw): void {
    const img = this.tile(tile.z, tile.x, tile.y, true);
    if (img) return ctx.drawImage(img, tile.dx, tile.dy, tile.size, tile.size);
    for (let up = 1; up <= 4 && tile.z - up >= 0; up++) {
      const parent = this.tile(tile.z - up, tile.x >> up, tile.y >> up, false);
      if (!parent) continue;
      const part = TILE / 2 ** up;
      const sx = (tile.x - ((tile.x >> up) << up)) * part;
      const sy = (tile.y - ((tile.y >> up) << up)) * part;
      ctx.drawImage(parent, sx, sy, part, part, tile.dx, tile.dy, tile.size, tile.size);
      return;
    }
  }

  /** A loaded tile, or null (asked for when `load`; drawn again once it comes). */
  private tile(z: number, x: number, y: number, load: boolean): HTMLImageElement | null {
    const key = `${z}/${x}/${y}`;
    const have = this.tiles.get(key);
    if (have === "failed") return null;
    if (have) return have.complete && have.naturalWidth > 0 ? have : null;
    if (!load) return null;
    const img = new Image();
    img.decoding = "async";
    img.addEventListener("load", () => this.requestDraw());
    img.addEventListener("error", () => this.tiles.set(key, "failed"));
    img.src = GSI.std(z, x, y);
    this.tiles.set(key, img);
    // Oldest first out (a Map keeps the order they were asked for).
    if (this.tiles.size > TILE_CACHE) {
      const oldest = this.tiles.keys().next().value;
      if (oldest !== undefined) this.tiles.delete(oldest);
    }
    return null;
  }

  /** Outside the 23 wards dimmed, and their edge drawn. */
  private drawArea(ctx: CanvasRenderingContext2D, v: View): void {
    const path = this.areaPath();
    if (!path) return;
    const k = 2 ** (v.zoom - REF_Z);
    ctx.save();
    ctx.translate(
      v.w / 2 - (worldX(v.lon, REF_Z) - worldX(ORIGIN.lon, REF_Z)) * k,
      v.h / 2 - (worldY(v.lat, REF_Z) - worldY(ORIGIN.lat, REF_Z)) * k,
    );
    ctx.scale(k, k);
    const outside = new Path2D();
    const far = 1e5;
    outside.rect(-far, -far, 2 * far, 2 * far);
    outside.addPath(path);
    ctx.fillStyle = "rgba(20, 26, 38, 0.45)";
    // Even-odd: the big rectangle less the wards (oxlint takes CanvasRenderingContext2D.fill for Array#fill).
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type
    ctx.fill(outside, "evenodd");
    ctx.lineWidth = 2.5 / k;
    ctx.strokeStyle = "#e8590c";
    ctx.stroke(path);
    ctx.restore();
  }

  private areaPath(): Path2D | null {
    if (this.outline) return this.outline;
    const { areas } = this.d;
    if (!areas) return null;
    const rings: Int32Array[] = [];
    areas.forEachRing((_, ring) => rings.push(ring));
    const ox = worldX(ORIGIN.lon, REF_Z);
    const oy = worldY(ORIGIN.lat, REF_Z);
    const path = new Path2D();
    for (const ring of areaOutline(rings)) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = worldX(ring[i] / 1e5, REF_Z) - ox;
        const y = worldY(ring[i + 1] / 1e5, REF_Z) - oy;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      path.closePath();
    }
    this.outline = path;
    return path;
  }
}

/** The chosen place: a red pin whose point is on it. */
function drawPin(ctx: CanvasRenderingContext2D, p: { x: number; y: number }): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-4, -12, -11, -16, -11, -24);
  ctx.arc(0, -24, 11, Math.PI, 0);
  ctx.bezierCurveTo(11, -16, 4, -12, 0, 0);
  ctx.closePath();
  ctx.fillStyle = "#e03131";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -24, 4, 0, Math.PI * 2);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.restore();
}
