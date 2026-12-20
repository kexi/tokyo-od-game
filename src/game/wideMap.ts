import type { AreaIndex } from "../geo/areas";
import { haversineMeters } from "../geo/ellipsoid";
import { getLocale, t } from "../i18n";
import { distanceText, renderPlaceList } from "./placePicker";
import {
  drawPin,
  FOUND_ZOOM,
  fromScreen,
  nearestSpot,
  SEARCH_LIMIT,
  TileMapView,
  toScreen,
  type View,
} from "./tileMap";
import { searchPlaces, type Place } from "./warp";

/**
 * 広域地図 (the user asked for it, 2026-12-14: 「広域でマップ見られる機能」): the whole of the 23
 * wards on GSI's 標準地図 during play, where the small map (minimap.ts) shows 600 m. It opens on the
 * car, north up, the game paused under it (main.ts), with the カーナビ route, the destination, 自宅
 * and the spots (stations, landmarks, the 都市高速's entrances; the open-data spots once zoomed in).
 * A tap or the search picks a place, which can then be made the destination (目的地) or gone to
 * (移動) — the same two things the 目的地 and 移動 dialogs do, chosen on a map instead of a list.
 */

/** A dot on the map that a tap can pick, drawn from zoom `minZoom` on. */
export type WideSpot = Place & { color: string; r: number; minZoom: number };

/** Opens this far out the first time (z13: about 20 m a pixel, a ward or two on a laptop screen). */
const OPEN_ZOOM = 13;

/**
 * The dots' colour, radius (CSS px) and the zoom they are drawn from: the landmarks from the widest
 * view, the stations and the 都市高速's entrances from z12, the open-data spots only zoomed in, in
 * their category's colour (`other.color` for a category without one).
 */
export const WIDE_SPOT_STYLE = {
  landmark: { color: "#e8590c", r: 6, minZoom: 10 },
  station: { color: "#1c7ed6", r: 4, minZoom: 12 },
  entrance: { color: "#2f9e44", r: 5, minZoom: 12 },
  other: { color: "#868e96", r: 4, minZoom: 15 },
} as const;

/** The カーナビ route: a white casing under the blue line, widths in CSS px. */
const ROUTE_CASING = { color: "#fff", width: 8 } as const;
const ROUTE_LINE = { color: "#3d8bff", width: 5 } as const;
/** The destination's badge. */
const TARGET_BADGE = "#ffe14d";
/** 自宅's badge. */
const HOME_BADGE = "#fff";
/** A badge's size and its dark ring (CSS px). */
const BADGE = { r: 13, ring: "#222", width: 2 } as const;
/** The white ring round each spot's dot (CSS px). */
const SPOT_RING = { color: "#fff", width: 1.5 } as const;
/** The car's mark: a white disc (`fill` at `fillAlpha`) ringed in red, a red arrow inside. */
const CAR_MARK = { r: 15, fill: "#fff", fillAlpha: 0.9, color: "#e03131", width: 2 } as const;

/** The spots drawn (and so tappable) at the view's zoom. */
export const spotsAtZoom = (spots: readonly WideSpot[], zoom: number): WideSpot[] =>
  spots.filter((s) => zoom >= s.minZoom);

/** The spot drawn nearest a tap at (x, y), or null: only the ones drawn at this zoom. */
export const spotAt = (v: View, spots: readonly WideSpot[], x: number, y: number): WideSpot | null =>
  nearestSpot(v, spotsAtZoom(spots, v.zoom), x, y);

export type WideMapDeps = {
  dialog: HTMLDialogElement;
  canvas: HTMLCanvasElement;
  query: HTMLInputElement;
  results: HTMLElement;
  chosen: HTMLElement;
  here: HTMLButtonElement;
  zoomIn: HTMLButtonElement;
  zoomOut: HTMLButtonElement;
  setDestination: HTMLButtonElement;
  warp: HTMLButtonElement;
  areas: AreaIndex | null;
  /** The car (or the walker): where, and its heading (radians clockwise from north). */
  car: () => { lat: number; lon: number; heading: number };
  /** The カーナビ route ahead, empty for none. */
  route: () => ReadonlyArray<{ lat: number; lon: number }>;
  /** The destination now, if any. */
  target: () => { lat: number; lon: number } | null;
  home: () => { lat: number; lon: number } | null;
  /** The dots (built on opening, in the language in force). */
  spots: () => WideSpot[];
  /** What the search looks through (the 移動 dialog's places). */
  searchable: () => Place[];
  /** The ward and town of a place, for a tap on no spot. */
  nameAt: (lat: number, lon: number) => string | null;
  /** Whether a tapped place can be gone to (a town of areas.json: the 23 wards, 千葉市中央区). */
  canGo: (lat: number, lon: number) => boolean;
  onDestination: (place: Place) => void;
  onWarp: (place: Place) => void;
};

export class WideMap {
  private readonly map: TileMapView;
  private chosen: Place | null = null;
  private spots: WideSpot[] = [];
  private searchable: Place[] = [];

  constructor(private readonly d: WideMapDeps) {
    this.map = new TileMapView({
      canvas: d.canvas,
      areas: d.areas,
      isShown: () => d.dialog.open,
      // Moved onto the car on opening (open).
      start: { lat: 35.68, lon: 139.76, zoom: OPEN_ZOOM },
      overlay: (ctx, v) => this.drawMarks(ctx, v),
      onTap: (x, y) => this.tap(x, y),
    });
    this.wire();
  }

  get isOpen(): boolean {
    return this.d.dialog.open;
  }

  /** Opens on the car, at the zoom it was last left at; nothing chosen. */
  open(): void {
    this.spots = this.d.spots();
    this.searchable = this.d.searchable();
    this.chosen = null;
    this.d.query.value = "";
    this.showResults([]);
    const car = this.d.car();
    this.map.centre(car.lat, car.lon);
    this.d.dialog.showModal();
    this.showChosen();
    // The map takes the keys (arrows, + and -), not the search box.
    this.d.canvas.focus();
    this.map.requestDraw();
  }

  private wire(): void {
    const { query, here, zoomIn, zoomOut, setDestination, warp, dialog } = this.d;
    zoomIn.addEventListener("click", () => this.map.zoomBy(1));
    zoomOut.addEventListener("click", () => this.map.zoomBy(-1));
    here.addEventListener("click", () => {
      const car = this.d.car();
      this.map.centre(car.lat, car.lon);
    });
    query.addEventListener("input", () => this.search());
    query.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      const first = searchPlaces(this.searchable, query.value, 1)[0];
      if (first) this.choose(first, true);
    });
    setDestination.addEventListener("click", () => {
      const place = this.chosen;
      if (!place) return;
      dialog.close();
      this.d.onDestination(place);
    });
    warp.addEventListener("click", () => {
      const place = this.chosen;
      if (!place) return;
      dialog.close();
      this.d.onWarp(place);
    });
    dialog.addEventListener("close", () => this.map.release());
  }

  private search(): void {
    const q = this.d.query.value;
    this.showResults(q.trim() ? searchPlaces(this.searchable, q, SEARCH_LIMIT) : []);
  }

  private showResults(found: Place[]): void {
    const { results } = this.d;
    const separator = getLocale() === "en" ? " · " : "・";
    renderPlaceList(results, found, (p) => this.choose(p, true), { separator, from: this.d.car() });
    results.hidden = found.length === 0;
  }

  /** Chooses a place; from the search, the map goes there too. */
  private choose(place: Place, isFound: boolean): void {
    this.chosen = place;
    if (isFound) {
      this.map.centre(place.lat, place.lon, Math.max(this.map.view.zoom, FOUND_ZOOM));
      this.d.query.blur();
      this.showResults([]);
    }
    this.showChosen();
    this.map.requestDraw();
  }

  private tap(x: number, y: number): void {
    const view = this.map.view;
    const spot = spotAt(view, this.spots, x, y);
    if (spot) return this.choose(spot, false);
    const { lat, lon } = fromScreen(view, x, y);
    if (!this.d.canGo(lat, lon)) {
      this.chosen = null;
      this.showChosen(t("wideMap.outside"));
      this.map.requestDraw();
      return;
    }
    const name = this.d.nameAt(lat, lon) ?? t("wideMap.picked");
    this.choose({ name, kind: t("wideMap.kind.point"), lat, lon }, false);
  }

  private showChosen(message?: string): void {
    const { chosen, setDestination, warp } = this.d;
    const place = this.chosen;
    if (message) chosen.textContent = message;
    else if (!place) chosen.textContent = t("wideMap.hint");
    else {
      const car = this.d.car();
      const far = distanceText(haversineMeters(car.lat, car.lon, place.lat, place.lon));
      chosen.textContent = t("wideMap.chosen", { place: place.name, far });
    }
    setDestination.disabled = place === null;
    warp.disabled = place === null;
  }

  /** The route, the spots, 自宅, the destination, the chosen place and the car, in that order. */
  private drawMarks(ctx: CanvasRenderingContext2D, v: View): void {
    const isIn = (p: { x: number; y: number }, r: number) =>
      p.x >= -r && p.y >= -r && p.x <= v.w + r && p.y <= v.h + r;
    const route = this.d.route();
    if (route.length > 1) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      route.forEach((g, i) => {
        const p = toScreen(v, g.lat, g.lon);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = ROUTE_CASING.color;
      ctx.lineWidth = ROUTE_CASING.width;
      ctx.stroke();
      ctx.strokeStyle = ROUTE_LINE.color;
      ctx.lineWidth = ROUTE_LINE.width;
      ctx.stroke();
      ctx.restore();
    }
    for (const s of spotsAtZoom(this.spots, v.zoom)) {
      const p = toScreen(v, s.lat, s.lon);
      if (!isIn(p, s.r)) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.lineWidth = SPOT_RING.width;
      ctx.strokeStyle = SPOT_RING.color;
      ctx.stroke();
    }
    const home = this.d.home();
    if (home) drawBadge(ctx, toScreen(v, home.lat, home.lon), "🏠", HOME_BADGE);
    const target = this.d.target();
    if (target) drawBadge(ctx, toScreen(v, target.lat, target.lon), "🏁", TARGET_BADGE);
    if (this.chosen) drawPin(ctx, toScreen(v, this.chosen.lat, this.chosen.lon));
    const car = this.d.car();
    drawCar(ctx, toScreen(v, car.lat, car.lon), car.heading);
  }
}

/** A round badge with an emoji: 自宅, the destination. */
function drawBadge(
  ctx: CanvasRenderingContext2D,
  p: { x: number; y: number },
  mark: string,
  fill: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, BADGE.r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = BADGE.width;
  ctx.strokeStyle = BADGE.ring;
  ctx.stroke();
  ctx.font = "15px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(mark, p.x, p.y + 1);
  ctx.restore();
}

/** The car: a red arrow pointing the way it heads, in a white ring, as the small map draws it. */
function drawCar(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, heading: number): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.arc(0, 0, CAR_MARK.r, 0, Math.PI * 2);
  // White at fillAlpha, as rgba(255,255,255,0.9) was: the alpha is named for the Mac to read.
  ctx.globalAlpha = CAR_MARK.fillAlpha;
  ctx.fillStyle = CAR_MARK.fill;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = CAR_MARK.width;
  ctx.strokeStyle = CAR_MARK.color;
  ctx.stroke();
  ctx.rotate(heading);
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(8, 8);
  ctx.lineTo(0, 3);
  ctx.lineTo(-8, 8);
  ctx.closePath();
  ctx.fillStyle = CAR_MARK.color;
  ctx.fill();
  ctx.restore();
}
