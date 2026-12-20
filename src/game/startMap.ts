import type { AreaIndex } from "../geo/areas";
import { getLocale, t, type MessageKey } from "../i18n";
import { OPERATOR_KEY } from "./roadNames";
import { renderPlaceList } from "./placePicker";
import {
  drawPin,
  FOUND_ZOOM,
  fromScreen,
  MARK_RING,
  nearestSpot,
  SEARCH_LIMIT,
  TileMapView,
  toScreen,
  type View,
} from "./tileMap";
import { searchPlaces, type Place } from "./warp";

/**
 * スタート地点を地図で選ぶ (the user asked for it, 2026-12-13): a flat map of GSI's 標準地図 on the
 * start screen, the area the game can be played in (東京 23 区 and 千葉市中央区, areas.json) left bright and the rest
 * dimmed with the wards' outline drawn, the spots of the start picker as dots, and a search over
 * them, the open-data spots and every town (町丁). A tap picks a place (a dot within reach of the
 * finger picks that spot); 「ここからスタート」 reloads at it as the picker does (startPoint.ts
 * startAt). Nothing but GSI's tiles is fetched: the search is over the game's own data. The map
 * itself (tiles, area, pan and zoom) is tileMap.ts, shared with 広域地図 (wideMap.ts).
 */

/** A place the map can start at: `value` is what the start picker takes (startPoint.ts). */
export type MapSpot = Place & { value: string; marker?: MarkerKind };
export type MarkerKind = "default" | "landmark" | "entrance" | "station";

/** The map opens this far in (about 10 m a pixel: the streets round the start). */
const START_ZOOM = 14;

/** The picker value of a place that is no listed spot: 5 decimals (about 1 m) as ?start= has it. */
export const pointValue = (lat: number, lon: number): string => `${lat.toFixed(5)},${lon.toFixed(5)}`;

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
  /** Whether a place can be started at (in a town of areas.json: the 23 wards, 千葉市中央区). */
  canStart: (lat: number, lon: number) => boolean;
  /** Where the game starts now: the map opens there with it chosen. */
  current: { lat: number; lon: number; value: string; label: () => string };
  onStart: (value: string) => void;
};

/** The start screen's map: opened by 「地図から選ぶ」 (main.ts). */
export class StartMap {
  private readonly map: TileMapView;
  private chosen: Chosen | null;
  private spots: MapSpot[] = [];
  private searchable: MapSpot[] = [];

  constructor(private readonly d: StartMapDeps) {
    const { current } = d;
    this.map = new TileMapView({
      canvas: d.canvas,
      areas: d.areas,
      isShown: () => d.dialog.open,
      start: { lat: current.lat, lon: current.lon, zoom: START_ZOOM },
      overlay: (ctx, v) => this.drawMarks(ctx, v),
      onTap: (x, y) => this.tap(x, y),
    });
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
    this.map.requestDraw();
  }

  private wire(): void {
    const { query, go, zoomIn, zoomOut, dialog } = this.d;
    zoomIn.addEventListener("click", () => this.map.zoomBy(1));
    zoomOut.addEventListener("click", () => this.map.zoomBy(-1));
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
    dialog.addEventListener("close", () => this.map.release());
  }

  private search(): void {
    const q = this.d.query.value;
    this.showResults(q.trim() ? (searchPlaces(this.searchable, q, SEARCH_LIMIT) as MapSpot[]) : []);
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
      this.map.centre(spot.lat, spot.lon, Math.max(this.map.view.zoom, FOUND_ZOOM));
      this.d.query.blur();
      this.showResults([]);
    }
    this.showChosen();
    this.map.requestDraw();
  }

  private tap(x: number, y: number): void {
    const view = this.map.view;
    const spot = nearestSpot(view, this.spots, x, y);
    if (spot) return this.choose(spot, false);
    const { lat, lon } = fromScreen(view, x, y);
    if (!this.d.canStart(lat, lon)) {
      this.chosen = null;
      this.showChosen(t("startMap.outside"));
      this.map.requestDraw();
      return;
    }
    const label = this.d.nameAt(lat, lon) ?? t("start.picked");
    this.chosen = { lat, lon, value: pointValue(lat, lon), label };
    this.showChosen();
    this.map.requestDraw();
  }

  private showChosen(message?: string): void {
    const { chosen, go } = this.d;
    chosen.textContent =
      message ?? (this.chosen ? t("startMap.chosen", { place: this.chosen.label }) : t("startMap.hint"));
    go.disabled = this.chosen === null;
  }

  /** The spots' dots and the chosen place's pin. */
  private drawMarks(ctx: CanvasRenderingContext2D, v: View): void {
    for (const s of this.spots) {
      const { r, fill } = MARKER_STYLE[s.marker ?? "station"];
      const p = toScreen(v, s.lat, s.lon);
      if (p.x < -r || p.y < -r || p.x > v.w + r || p.y > v.h + r) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = MARK_RING.width;
      ctx.strokeStyle = MARK_RING.color;
      ctx.stroke();
    }
    if (this.chosen) drawPin(ctx, toScreen(v, this.chosen.lat, this.chosen.lon));
  }
}
