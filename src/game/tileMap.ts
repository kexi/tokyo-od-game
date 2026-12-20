import { GSI } from "../config";
import type { AreaIndex } from "../geo/areas";
import { boxAround } from "../geo/playArea";
import { fitCanvas } from "./navMap";

/**
 * A flat map of GSI's 標準地図 on a canvas, with the game's area (東京 23 区 and 千葉市中央区, areas.json) left bright
 * and the rest dimmed behind the wards' orange outline: drag, pinch, wheel and arrow keys move and
 * zoom it, a tap is handed on. Shared by スタート地点を地図で選ぶ (startMap.ts) and 広域地図
 * (wideMap.ts), which draw their own marks over it.
 *
 * Why a hand-made map and not a map library: one view with pan, pinch and wheel zoom is all it
 * needs, and a dependency would be the biggest part of the start screen.
 */

const TILE = 256;
/** 標準地図 has tiles from z5 to z18; the map is not zoomed out past the 23 wards. */
export const MIN_ZOOM = 10;
export const MAX_ZOOM = 18;
/** The level the wards' outline is built at, relative to ORIGIN: small numbers for Path2D's floats. */
const REF_Z = 12;
const ORIGIN = { lat: 35.68, lon: 139.76 };
/**
 * The map's middle is kept within this box: the play regions (playArea.ts) and a margin, the same
 * 0.03° / 0.05° the 23 wards' box had before 千葉市中央区 (35.45–35.87, 139.5–…).
 */
const PAN_BOX = boxAround(0.03, 0.05);
/** A tap within this many CSS px of a dot picks that spot. */
export const SNAP_PX = 18;
/** A press that moves less than this is a tap. */
const TAP_SLOP_PX = 8;
/** …and one let go sooner than this (ms): a longer hold is no tap. */
const TAP_MAX_MS = 800;
const TILE_CACHE = 400;
/** A wheel step zooms by at most this much, and per pixel (deltaMode 0) or per line (1) by these. */
const WHEEL_MAX_STEP = 0.5;
const WHEEL_PER_PIXEL = 0.002;
const WHEEL_PER_LINE = 0.05;
/** An arrow key moves the focused map this many CSS px. */
const KEY_PAN_PX = 80;
/** Under the tiles: what shows before they come, and offline. */
const BACKGROUND = "#e9e7e2";
/** A tile not in yet is drawn from the part of a coarser one at most this many levels up. */
const PARENT_LEVELS = 4;
/** Outside the 23 wards: dimmed with this, behind their edge drawn this wide (CSS px) in this colour. */
const OUTSIDE_SHADE = "rgba(20, 26, 38, 0.45)";
const OUTLINE_WIDTH = 2.5;
const OUTLINE_COLOR = "#e8590c";
/** The chosen place's pin. */
const PIN_COLOR = "#e03131";
/** The white ring round the pin and the spots' dots (and the pin's eye). */
export const MARK_RING = { color: "#fff", width: 2 } as const;
/** Places a search lists (the start map's and 広域地図's), and the zoom a found one is shown at at least. */
export const SEARCH_LIMIT = 8;
export const FOUND_ZOOM = 15;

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

/** The view with its middle kept over the play regions and a margin (PAN_BOX). */
export const clampView = (v: View): View => ({
  ...v,
  lat: Math.min(PAN_BOX.maxLat, Math.max(PAN_BOX.minLat, v.lat)),
  lon: Math.min(PAN_BOX.maxLon, Math.max(PAN_BOX.minLon, v.lon)),
});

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

export type TileMapDeps = {
  canvas: HTMLCanvasElement;
  areas: AreaIndex | null;
  /** Drawn only while this holds (the dialog it is in is open). */
  isShown: () => boolean;
  /** Where the map opens. */
  start: { lat: number; lon: number; zoom: number };
  /** Marks drawn over the tiles and the area, in CSS px of the view. */
  overlay: (ctx: CanvasRenderingContext2D, v: View) => void;
  /** A tap (or a click) at (x, y) CSS px from the canvas's top left. */
  onTap: (x: number, y: number) => void;
};

/** The map itself: its view, the tiles it has fetched and the pointers on it. */
export class TileMapView {
  private v: View;
  private readonly tiles = new Map<string, HTMLImageElement | "failed">();
  private outline: Path2D | null = null;
  private frame = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; at: number; moved: boolean } | null = null;

  constructor(private readonly d: TileMapDeps) {
    this.v = { ...d.start, w: 0, h: 0 };
    this.wire();
  }

  get view(): View {
    return this.v;
  }

  /** Moves the map's middle to a place, zoomed to `zoom` when given. */
  centre(lat: number, lon: number, zoom?: number): void {
    const z = zoom === undefined ? this.v.zoom : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.v = clampView({ ...this.v, lat, lon, zoom: z });
    this.requestDraw();
  }

  zoomBy(dz: number): void {
    this.v = zoomAround(this.v, this.v.w / 2, this.v.h / 2, dz);
    this.requestDraw();
  }

  /** Lets go of the fingers on it (its dialog closed under them). */
  release(): void {
    this.pointers.clear();
    this.press = null;
  }

  requestDraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private wire(): void {
    const { canvas } = this.d;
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
        if (!this.press || this.press.moved) this.v = panBy(this.v, now.x - before.x, now.y - before.y);
      } else if (this.pointers.size === 2) {
        const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          const d0 = Math.hypot(before.x - other.x, before.y - other.y);
          const d1 = Math.hypot(now.x - other.x, now.y - other.y);
          const mid0 = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
          const mid1 = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
          if (d0 > 0 && d1 > 0) this.v = zoomAround(this.v, mid0.x, mid0.y, Math.log2(d1 / d0));
          this.v = panBy(this.v, mid1.x - mid0.x, mid1.y - mid0.y);
        }
      }
      this.pointers.set(e.pointerId, now);
      this.requestDraw();
    });
    const release = (e: PointerEvent, isTap: boolean) => {
      if (!this.pointers.delete(e.pointerId)) return;
      const press = this.press;
      this.press = null;
      const isQuick = press !== null && performance.now() - press.at < TAP_MAX_MS;
      if (isTap && press && !press.moved && isQuick && this.pointers.size === 0)
        this.d.onTap(press.x, press.y);
    };
    canvas.addEventListener("pointerup", (e) => release(e, true));
    canvas.addEventListener("pointercancel", (e) => release(e, false));
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const p = local(e);
        const perStep = e.deltaMode === 1 ? WHEEL_PER_LINE : WHEEL_PER_PIXEL;
        const dz = Math.max(-WHEEL_MAX_STEP, Math.min(WHEEL_MAX_STEP, -e.deltaY * perStep));
        this.v = zoomAround(this.v, p.x, p.y, dz);
        this.requestDraw();
      },
      { passive: false },
    );
    // Keys on the focused map: arrows move it, + and - zoom.
    canvas.addEventListener("keydown", (e) => {
      const step = KEY_PAN_PX;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [step, 0],
        ArrowRight: [-step, 0],
        ArrowUp: [0, step],
        ArrowDown: [0, -step],
      };
      const move = moves[e.key];
      if (move) this.v = panBy(this.v, ...move);
      else if (e.key === "+" || e.key === "=") this.zoomBy(1);
      else if (e.key === "-") this.zoomBy(-1);
      else return;
      e.preventDefault();
      this.requestDraw();
    });
    new ResizeObserver(() => this.requestDraw()).observe(canvas);
  }

  private draw(): void {
    if (!this.d.isShown()) return;
    const fit = fitCanvas(this.d.canvas);
    if (!fit) return;
    const { ctx, w, h } = fit;
    this.v = { ...this.v, w, h };
    const v = this.v;
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, w, h);
    for (const tile of tilesInView(v)) this.drawTile(ctx, tile);
    this.drawArea(ctx, v);
    this.d.overlay(ctx, v);
  }

  /** A tile, or while it loads the part of a coarser one already here that covers it. */
  private drawTile(ctx: CanvasRenderingContext2D, tile: TileDraw): void {
    const img = this.tile(tile.z, tile.x, tile.y, true);
    if (img) return ctx.drawImage(img, tile.dx, tile.dy, tile.size, tile.size);
    for (let up = 1; up <= PARENT_LEVELS && tile.z - up >= 0; up++) {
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
    // Ahead of the game's own streaming (roads, buildings): left at the default, a tile waited 5–25 s
    // behind it and some never came in a minute; asked for first, all 15 came in 2–8 s (Mac, Chrome).
    img.setAttribute("fetchpriority", "high");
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

  /** Outside the play area (the towns of areas.json) dimmed, and its edge drawn. */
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
    ctx.fillStyle = OUTSIDE_SHADE;
    // Even-odd: the big rectangle less the wards (oxlint takes CanvasRenderingContext2D.fill for Array#fill).
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type
    ctx.fill(outside, "evenodd");
    ctx.lineWidth = OUTLINE_WIDTH / k;
    ctx.strokeStyle = OUTLINE_COLOR;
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

/** A red pin whose point is on (x, y): the place chosen. */
export function drawPin(ctx: CanvasRenderingContext2D, p: { x: number; y: number }): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-4, -12, -11, -16, -11, -24);
  ctx.arc(0, -24, 11, Math.PI, 0);
  ctx.bezierCurveTo(11, -16, 4, -12, 0, 0);
  ctx.closePath();
  ctx.fillStyle = PIN_COLOR;
  ctx.fill();
  ctx.lineWidth = MARK_RING.width;
  ctx.strokeStyle = MARK_RING.color;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -24, 4, 0, Math.PI * 2);
  ctx.fillStyle = MARK_RING.color;
  ctx.fill();
  ctx.restore();
}
