import { z } from "zod";
import { warn } from "../log";

/**
 * The game's made-up chains of convenience stores, coin car parks and filling stations, and the file
 * of where they stand (public/data/chainspots.json, written by scripts/chain-spots.ts from the
 * OpenStreetMap places of the real chains). Each made-up chain borrows only the colour scheme of the
 * kind of shop it stands in for: the names are invented, and no real name, mark or logo is drawn
 * (AGENTS.md). Knowledge: knowledge/chain-spots.md.
 */

export type ChainKind = "conv" | "park" | "fuel";

export type Chain = {
  kind: ChainKind;
  /** The made-up name, as written on the sign (Japanese and the Latin line under it). */
  name: string;
  latin: string;
  /** Colours of the band, top to bottom stripes, and the lettering (#rrggbb). */
  ground: string;
  stripes: readonly string[];
  ink: string;
};

export const CHAINS = {
  /** Green and blue stripes on white. */
  conv_green: {
    kind: "conv",
    name: "まちかどマート",
    latin: "MACHIKADO MART",
    ground: "#ffffff",
    stripes: ["#27a24a", "#ffffff", "#1d6dc2"],
    ink: "#1f8a42",
  },
  /** White lettering on blue. */
  conv_blue: {
    kind: "conv",
    name: "あおぞらストア",
    latin: "AOZORA STORE",
    ground: "#1b67c4",
    stripes: ["#ffffff"],
    ink: "#ffffff",
  },
  /** Orange, green and red stripes on white. */
  conv_stripe: {
    kind: "conv",
    name: "ひだまりマート",
    latin: "HIDAMARI MART",
    ground: "#ffffff",
    stripes: ["#f08a1c", "#10955a", "#d8262f"],
    ink: "#10955a",
  },
  /** Black lettering on yellow. */
  park_yellow: {
    kind: "park",
    name: "パークポケット",
    latin: "PARK POCKET 24",
    ground: "#ffd400",
    stripes: ["#1a1a1a"],
    ink: "#1a1a1a",
  },
  /** White on red-orange. */
  fuel_red: {
    kind: "fuel",
    name: "ヒノデ石油",
    latin: "HINODE",
    ground: "#e8410f",
    stripes: ["#f7941d"],
    ink: "#ffffff",
  },
  /** White on blue with a red line. */
  fuel_blue: {
    kind: "fuel",
    name: "ソラ石油",
    latin: "SORA OIL",
    ground: "#1d4f9f",
    stripes: ["#e03c31"],
    ink: "#ffffff",
  },
  /** Navy lettering on white with a red line. */
  fuel_navy: {
    kind: "fuel",
    name: "ミナト石油",
    latin: "MINATO",
    ground: "#ffffff",
    stripes: ["#1c2e6e", "#e2231a"],
    ink: "#1c2e6e",
  },
  /** The other brands' stations: white on green. */
  fuel_plain: {
    kind: "fuel",
    name: "みどり石油",
    latin: "MIDORI",
    ground: "#2c8a55",
    stripes: ["#ffffff"],
    ink: "#ffffff",
  },
} as const satisfies Record<string, Chain>;

export type ChainId = keyof typeof CHAINS;
export const CHAIN_IDS = Object.keys(CHAINS) as ChainId[];

/**
 * The sheet of artwork (assets/chainspots/textures/chainspots.png, just make-chain-spot-textures):
 * a row of ROW px a chain, in CHAIN_IDS order. In each row: the band (BAND, 8:1) over the second
 * strip (a store's window, a car park's rules, a station's prices), then the square pole face and
 * the price or "空" panel. A white block in the corner serves the plain parts.
 */
export const CHAIN_SHEET = {
  width: 2048,
  row: 256,
  band: { x: 0, y: 0, w: 1024, h: 128 },
  strip: { x: 0, y: 128, w: 1024, h: 128 },
  pole: { x: 1024, y: 0, w: 256, h: 256 },
  panel: { x: 1280, y: 0, w: 256, h: 256 },
  /** In the first row. */
  white: { x: 1920, y: 0, w: 128, h: 128 },
  /**
   * Beside the rows, in the sheet's own pixels: what every chain has alike. Read by the drawing and by
   * scripts/blender/chain_parts.py, whose parts lie on these cells.
   */
  art: {
    // Six looks through a store's window (1.6 × 2.5 m of it each), and its sliding doors.
    bay0: { x: 1536, y: 128, w: 256, h: 320 },
    bay1: { x: 1792, y: 128, w: 256, h: 320 },
    bay2: { x: 1536, y: 448, w: 256, h: 320 },
    bay3: { x: 1792, y: 448, w: 256, h: 320 },
    bay4: { x: 1536, y: 768, w: 256, h: 320 },
    bay5: { x: 1792, y: 768, w: 256, h: 320 },
    door: { x: 1536, y: 1088, w: 256, h: 320 },
    pump: { x: 1792, y: 1088, w: 256, h: 320 },
    pay: { x: 1536, y: 1408, w: 160, h: 416 },
    posterA: { x: 1696, y: 1408, w: 176, h: 256 },
    posterB: { x: 1872, y: 1408, w: 176, h: 256 },
    rules: { x: 1696, y: 1664, w: 352, h: 160 },
    bins: { x: 1696, y: 1824, w: 352, h: 224 },
  },
} as const;

/** [chain, lat, lon, outline (dm east, dm north of the point) or null]. */
export const ChainRowSchema = z.tuple([
  z.enum(CHAIN_IDS as [ChainId, ...ChainId[]]),
  z.number(),
  z.number(),
  z.array(z.number().int()).nullable(),
]);
export const ChainFileSchema = z.object({
  source: z.string(),
  generatedAt: z.string(),
  items: z.array(ChainRowSchema),
});
export type ChainFile = z.infer<typeof ChainFileSchema>;

export type ChainSpot = {
  chain: ChainId;
  lat: number;
  lon: number;
  /** The lot's or the station's outline in metres east (x) and north (y) of the point. */
  outline: Array<[number, number]> | null;
};

export function expandChainSpots(file: ChainFile): ChainSpot[] {
  return file.items.map(([chain, lat, lon, ring]) => ({
    chain,
    lat,
    lon,
    outline: ring
      ? Array.from({ length: ring.length / 2 }, (_, i): [number, number] => [
          ring[i * 2] / 10,
          ring[i * 2 + 1] / 10,
        ])
      : null,
  }));
}

/** The places, or null when the file is missing or malformed. */
export async function loadChainSpots(): Promise<ChainSpot[] | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/chainspots.json`);
    if (!res.ok) return null;
    return expandChainSpots(ChainFileSchema.parse(await res.json()));
  } catch (error) {
    warn("data_load_failed", { file: "chainspots.json", error: String(error) });
    return null;
  }
}

/** Where scripts/chainSpotArt.ts writes what the texture script draws from. */
export const CHAIN_ART_PATH = "assets/chainspots/chains.json";

/** What scripts/textures/chain_spot_textures.py reads: the sheet's layout and the chains in row order. */
export const CHAIN_ART = {
  sheet: CHAIN_SHEET,
  chains: CHAIN_IDS.map((id) => ({ id, ...CHAINS[id] })),
};
