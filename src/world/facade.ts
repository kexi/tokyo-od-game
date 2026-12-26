import type { BuildingRecords } from "./buildingRecords";
import {
  SHOP_KINDS,
  SHUTTER_SHARE,
  USES,
  shopOpenShare,
  USE_OF_STYLE,
  type WindowUse,
} from "./districtRules";
import { FACADE_SHOP_BIT, FACADE_USE_BITS, S, STYLES, facadeAttributeSteps } from "./facadeData";
import { blindSlats, detailSashes, facadeFinish, finishColour, panelJoints } from "./facadeFinish";
import { sidingBehindUnits } from "./wallAircon";
import {
  BufferAttribute,
  DataArrayTexture,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  SRGBColorSpace,
  type BufferGeometry,
  MeshStandardNodeMaterial,
  PhysicalLightingModel,
  type Node,
  type NodeBuilder,
  type TextureNode,
} from "../gpu";
import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  If,
  int,
  length,
  log2,
  materialMetalness,
  materialRoughness,
  max,
  min,
  mix,
  mod,
  modelViewMatrix,
  normalize,
  normalView,
  normalWorldGeometry,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  property,
  renderGroup,
  round,
  select,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS, QUALITY } from "../device";
import type { LocalFrame } from "../geo/frame";
import { jstHour } from "../geo/sun";
import type { GraphicsSettings } from "../graphics";
import { byIndex, hash12 } from "../render/shaderMath";
import { gameClock, tokyoDate } from "./ruleTime";
import { PRINT, firstByTrade, printSheet, trades } from "./shopPrint";
import { cityOrigin, cityEast, citySouth, anchorCity } from "./cityOrigin";
import { relief, weatheredColour } from "./streetWear";
import { lampLight, lampSpill, wallNightLuxNode } from "./nightSpill";
import { PLAZA_FLOOR_LIT_LUX, plazaLuxNode } from "./stationLight";
import {
  STATION_BANDS,
  STATION_COLUMN_BAYS,
  STATION_COLUMN_SHARE,
  STATION_FASCIA,
  STATION_GLASS,
  STATION_GLASS_SHARE,
  STATION_HOURS,
  STATION_PANEL,
  STATION_SIGN,
  STATION_SIGN_BAR,
  STATION_SIGN_BAYS,
  STATION_SIGN_SPAN,
} from "./stationFacade";

/**
 * A flat roof's albedo (linear), from the darker to the lighter end by the building's tint: concrete,
 * waterproofing sheet and gravel, mid to dark grey. Why not 0.46–0.58 as before: from above (the
 * overhead views, a castle's top floor) the roofs were the brightest surfaces in the frame, as light
 * as the white walls, where photos of 千葉 and 東京 show them darker than the streets' buildings
 * (look-dev review 2026-12-19, round 1 of scripts/qa/views/chiba.json).
 */
const ROOF_DARK = [0.24, 0.245, 0.25] as const;
const ROOF_LIGHT = [0.4, 0.395, 0.38] as const;

/**
 * Textured façades for untextured PLATEAU LOD1 buildings. Eight wall styles drawn by
 * scripts/textures/building_textures.py (each tile = 12.8 m × 14 m: four 3.2 m bays × four
 * 3.5 m storeys) are packed into one texture array, colour in RGB and the window mask in A.
 * Each building gets a style, the use behind its windows and whether its first storey is a row of
 * shops from its PLATEAU record and height (districtRules.ts), and storeys counted from its own base
 * (vertex attribute `facade`, computed when a tile loads; facadeData.ts packs it).
 *
 * All in the one façade material (a MeshStandardNodeMaterial compiled to WGSL; no extra draw calls or
 * geometry): windows lit by the hour and the building's use, each with its own lamp colour, blind
 * or curtain; a fake room behind each lit window near the camera (interior mapping, not on
 * phones); glass that reflects the sky; walls darker where they meet the street; and wet walls
 * with rain streaks.
 *
 * The horizontal pattern is computed from world position, which changes whenever the floating
 * origin is re-anchored. Adding the origin's offset modulo PERIOD keeps it glued to the city;
 * PERIOD is a multiple of the 12.8 m tile so the wrap is invisible.
 */
const PERIOD = 576; // = 12.8 × 45
const TILE_W = 12.8;
const TILE_H = 14.0;
/** Bays (one window each) in PERIOD: window ids wrap with it so re-anchoring keeps the lights. */
const BAYS_PER_PERIOD = (PERIOD / TILE_W) * 4;
/**
 * The far skyline's windows at night: a building's share of lit storeys is the hour's share for its use
 * times its own draw plus `spread`, at most `most` (the near façade's spread and most as well); storeys are
 * drawn lit or not until they shrink from `fadeFrom` to `fadeTo` of a pixel, then the share itself; and
 * `glass` of the lamp comes through (the near façade's far glow). Named, plain numbers: the Mac edition
 * reads all but `glass`, as its far windows take its near panes' mean (native/FarLightRules.cmake).
 */
export const FAR_WINDOWS = {
  spread: 0.45,
  most: 0.97,
  fadeFrom: 0.3,
  fadeTo: 0.8,
  glass: 0.4,
} as const;
/**
 * The near façade's windows go over to their average (one lamp, the share lit) while from `fadeFrom` to
 * `fadeTo` windows (a quarter of the façade tile across) or storeys come to a pixel: from a window or a
 * storey 4 pixels wide to one 1.25. The Mac edition reads them (native/FarLightRules.cmake).
 */
export const NEAR_WINDOWS = {
  fadeFrom: 0.25,
  fadeTo: 0.8,
} as const;

/**
 * 画質 › 夜の窓 flat: every lit window's one colour (linear) and its gain before exposure. Exported for
 * the Mac (native/FarLightRules.cmake), which takes the colour's hue.
 */
export const FLAT_WINDOWS = {
  colour: [1.0, 0.78, 0.45],
  gain: 1.2,
} as const;

export type { WindowUse } from "./districtRules";

/**
 * Share of a use's windows lit at each JST hour (index 0–23) on a working day; linear in between.
 * Offices follow the usual office lighting schedule (most lit 9–17 h, then falling through the
 * evening: about a third at 21 h, a tenth by 23 h, cleaners and night work after), stretched an
 * hour later for Tokyo's overtime; homes peak 19–22 h and empty out as people go to bed around
 * midnight; 雑居ビル (eateries, bars, clinics) stay busy late; shops close 20–22 h except
 * convenience stores and the like (about a tenth all night); warehouses and works keep day hours.
 * These are modelling assumptions (see knowledge/building-facade-shader.md), not survey data.
 */
const LIT_BY_HOUR: Record<WindowUse, number[]> = {
  // 0     1     2     3     4     5     6     7     8     9    10    11
  // 12   13    14    15    16    17    18    19    20    21    22    23
  office: [
    0.06, 0.05, 0.04, 0.04, 0.04, 0.05, 0.08, 0.25, 0.6, 0.85, 0.9, 0.9, 0.86, 0.9, 0.9, 0.9, 0.88, 0.8, 0.66,
    0.52, 0.4, 0.3, 0.19, 0.11,
  ],
  home: [
    0.24, 0.13, 0.07, 0.05, 0.05, 0.1, 0.3, 0.42, 0.28, 0.16, 0.13, 0.13, 0.15, 0.13, 0.13, 0.15, 0.24, 0.42,
    0.6, 0.7, 0.74, 0.72, 0.62, 0.43,
  ],
  mixed: [
    0.26, 0.18, 0.1, 0.06, 0.04, 0.04, 0.06, 0.15, 0.35, 0.6, 0.7, 0.72, 0.72, 0.72, 0.72, 0.72, 0.72, 0.74,
    0.75, 0.72, 0.68, 0.6, 0.5, 0.38,
  ],
  shop: [
    0.12, 0.1, 0.1, 0.1, 0.1, 0.1, 0.14, 0.28, 0.5, 0.72, 0.9, 0.92, 0.92, 0.92, 0.92, 0.92, 0.92, 0.92, 0.92,
    0.9, 0.84, 0.62, 0.42, 0.24,
  ],
  works: [
    0.05, 0.05, 0.05, 0.05, 0.05, 0.06, 0.1, 0.3, 0.7, 0.8, 0.8, 0.8, 0.75, 0.8, 0.8, 0.8, 0.78, 0.6, 0.36,
    0.2, 0.12, 0.08, 0.06, 0.05,
  ],
  // A station building's floors above the concourse: the station mall (駅ナカ・駅ビル, about 10–21 h,
  // restaurant floors to 23 h), its offices and back rooms lit from the first train, a few all night.
  station: [
    0.28, 0.12, 0.08, 0.08, 0.1, 0.25, 0.45, 0.6, 0.7, 0.78, 0.82, 0.82, 0.82, 0.82, 0.82, 0.82, 0.82, 0.8,
    0.78, 0.76, 0.72, 0.66, 0.55, 0.4,
  ],
};
/** Saturdays, Sundays and 祝日: a few offices and works still have people in. */
const DAY_OFF_FACTOR: Record<WindowUse, number> = {
  office: 0.3,
  home: 1,
  mixed: 1,
  shop: 1,
  works: 0.4,
  station: 1,
};
/**
 * Chance a window follows its whole floor rather than itself: an office tenant lights a floor
 * at once; a block of flats is one household per window.
 */
export const FLOOR_CORRELATION: Record<WindowUse, number> = {
  office: 0.65,
  home: 0,
  mixed: 0.5,
  shop: 0.7,
  works: 0.8,
  station: 0.8,
};

/** Share (0–1) of a use's windows lit at a JST hour (0–24, fractional). */
export function litShare(use: WindowUse, hour: number, isDayOff = false): number {
  const table = LIT_BY_HOUR[use];
  const h = ((hour % 24) + 24) % 24;
  const i = Math.floor(h);
  const share = table[i] + (table[(i + 1) % 24] - table[i]) * (h - i);
  return share * (isDayOff ? DAY_OFF_FACTOR[use] : 1);
}

const fround = Math.fround;
const fract32 = (v: number) => fround(v - Math.floor(v));

/** The shader's facadeHash (Dave Hoskins' hash12) in float32 arithmetic: 0 ≤ h < 1. */
export function facadeHash(x: number, y: number): number {
  let px = fract32(fround(x) * fround(0.1031));
  let py = fract32(fround(y) * fround(0.1031));
  let pz = px;
  const d = fround(
    fround(px * fround(py + 33.33)) + fround(py * fround(pz + 33.33)) + fround(pz * fround(px + 33.33)),
  );
  px = fround(px + d);
  py = fround(py + d);
  pz = fround(pz + d);
  return fract32(fround(fround(px + py) * pz));
}

/**
 * The value a window's lights are judged by (lit when below its share), as the shader computes
 * it: bay `cellX` and storey `cellY` on wall `face` (1–4) of the building with `tint` and `layer`.
 */
export function windowPick(
  cellX: number,
  cellY: number,
  face: number,
  tint: number,
  layer: number,
  correlation: number,
): number {
  const wx = fround((((cellX % BAYS_PER_PERIOD) + BAYS_PER_PERIOD) % BAYS_PER_PERIOD) + face * 211);
  const wy = fround(cellY + fround(tint * 977) + layer * 17);
  const isFloorWide = facadeHash(wx + 41.7, wy + 5.3) < correlation;
  return isFloorWide ? facadeHash(cellY + 0.5, fround(tint * 313) + face) : facadeHash(wx, wy);
}

const IMAGES = import.meta.glob<string>("../../assets/buildings/textures/facade_*.{jpg,png}", {
  eager: true,
  query: "?url",
  import: "default",
});

/**
 * What the façade shader reads, set from the CPU (`value`). The scalars are uniforms in the
 * shared render group: one upload per render reaches every façade material.
 */
export const facadeUniforms = {
  uNight: uniform(0).setGroup(renderGroup),
  uOrigin: cityOrigin,
  uFacadeTex: { value: null as DataArrayTexture | null },
  /** Lit share per window use (USES order). */
  uLitShare: { value: Array.from({ length: USES.length }, () => 0) },
  uWet: uniform(0).setGroup(renderGroup),
  /** Seconds, for the television flicker. */
  uTime: uniform(0).setGroup(renderGroup),
  /** JST hour (0–24), for the shops' opening hours. */
  uHour: uniform(0).setGroup(renderGroup),
  /** 1 on Saturdays, Sundays and 祝日 (some shops close). */
  uDayOff: uniform(0).setGroup(renderGroup),
};

const JST_MS = 9 * 3600_000;
const DAY_MS = 86_400_000;
let dayKey = Number.NaN;
let isDayOff = false;

/** Per-frame: lit shares for the game's hour and day, the street wetness (0–1) and the time. */
export function updateFacadeClock(date: Date, wetness: number, seconds: number): void {
  // How: 祝日 only change at midnight (JST), so the calendar is looked up once per day.
  const key = Math.floor((date.getTime() + JST_MS) / DAY_MS);
  const isNewDay = key !== dayKey;
  if (isNewDay) {
    dayKey = key;
    const { y, m, d } = tokyoDate(date);
    const clock = gameClock(y, m, d, 0);
    isDayOff = clock.weekday === 0 || clock.weekday === 6 || clock.holiday;
  }
  const hour = jstHour(date);
  const shares = facadeUniforms.uLitShare.value;
  for (const [i, use] of USES.entries()) shares[i] = litShare(use, hour, isDayOff);
  // Shops by their opening hours (the near shop fronts' own), for the far skyline's first storeys.
  shares[USES.indexOf("shop")] = shopOpenShare(hour, isDayOff);
  facadeUniforms.uHour.value = hour;
  facadeUniforms.uDayOff.value = isDayOff ? 1 : 0;
  // 画質 › 雨の路面 なし: dry walls too.
  const isWetShown = GRAPHICS.settings.wetRoads !== "off";
  facadeUniforms.uWet.value = isWetShown ? wetness : 0;
  facadeUniforms.uTime.value = seconds;
}

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${url}`));
    img.src = url;
  });

/** Packs every style's colour (RGB) and window mask (A) into one texture array. */
export async function loadFacadeTextures(): Promise<void> {
  // The colours are drawn at 1024 × 1120 (49 MB with mipmaps); phones get a quarter of that each way (3 MB).
  const scale = QUALITY.isMobile ? 0.5 : 2;
  const width = 512 * scale;
  const height = 560 * scale;
  const layers = STYLES.length + (detailedWalls ? 1 : 0);
  const data = new Uint8Array(width * height * 4 * layers);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("2D canvas unavailable");
  const pixels = async (file: string) => {
    const url = IMAGES[`../../assets/buildings/textures/${file}`];
    if (!url) throw new Error(`missing façade texture ${file}`);
    g.clearRect(0, 0, width, height);
    g.drawImage(await loadImage(url), 0, 0, width, height);
    return g.getImageData(0, 0, width, height).data;
  };
  for (const [layer, style] of STYLES.entries()) {
    const [color, mask] = [await pixels(`facade_${style}.jpg`), await pixels(`facade_${style}_mask.png`)];
    const hasPhysicalUnits = detailedWalls && layer === S.apartment_small;
    if (hasPhysicalUnits) {
      sidingBehindUnits(color, width, height);
      detailSashes(color, mask, width, height);
    }
    const base = layer * width * height * 4;
    for (let y = 0; y < height; y++) {
      // Canvas rows run top-down; texture rows bottom-up (v = 0 is the building's base).
      const src = (height - 1 - y) * width * 4;
      const dst = base + y * width * 4;
      for (let x = 0; x < width * 4; x += 4) {
        data[dst + x] = color[src + x];
        data[dst + x + 1] = color[src + x + 1];
        data[dst + x + 2] = color[src + x + 2];
        data[dst + x + 3] = mask[src + x];
      }
    }
  }
  if (detailedWalls) data.set(printSheet(g), width * height * 4 * STYLES.length);
  const tex = new DataArrayTexture(data, width, height, layers);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = QUALITY.isMobile ? 2 : 8;
  tex.needsUpdate = true;
  facadeUniforms.uFacadeTex.value = tex;
  if (facadeTexNode) facadeTexNode.value = tex;
}

/** Per-vertex style/use/shop and height for the synchronous far-skyline path. */
export function addFacadeAttribute(
  geometry: BufferGeometry,
  ecef: Float32Array,
  idAt: ((vertex: number) => number) | null,
  records: BuildingRecords | null = null,
): void {
  const steps = facadeAttributeSteps(geometry.getAttribute("position").count, ecef, idAt, records);
  for (;;) {
    const result = steps.next();
    if (result.done) {
      geometry.setAttribute("facade", new BufferAttribute(result.value, 2));
      return;
    }
  }
}

export function setFacadeOrigin(frame: LocalFrame): void {
  anchorCity(frame, PERIOD);
}

// ---------- the façade shader ----------

/**
 * 画質 › 夜の窓: flat = the original single colour on a fixed 40 % of windows, lit = per-window
 * hours, colours and blinds, rooms = lit plus interior mapping near the camera. Each is its own node
 * graph (nothing of what is off is compiled, e.g. on phones), shared by every façade material.
 */
type WindowsMode = GraphicsSettings["windows"];

const aFacade = attribute<"vec2">("facade", "vec2");
const finish = facadeFinish(aFacade.x);
const litShareNode = uniformArray<"float">(facadeUniforms.uLitShare.value, "float").setGroup(renderGroup);
let facadeTexNode: TextureNode | null = null;

/**
 * The hour's lit share for a window use (USES index held in a float), as a chain of selects over
 * the uniform's elements.
 * Why not litShareNode.element(int(use)): with `use` decoded from the attribute (a select of
 * floats) three 0.186 emitted the index as an f32, which WGSL rejects ("index must be of type
 * 'i32' or 'u32'"), and the far skyline's pipeline failed to build.
 */
function litShareOf(use: Node<"float">): Node<"float"> {
  let out: Node<"float"> = litShareNode.element(int(USES.length - 1));
  for (let i = USES.length - 2; i >= 0; i--)
    out = select(use.lessThan(i + 0.5), litShareNode.element(int(i)), out);
  return out;
}

/** The texture array node, made on first use (after loadFacadeTextures, which main.ts awaits). */
function facadeTexture(): TextureNode {
  facadeTexNode ??= texture(facadeUniforms.uFacadeTex.value ?? placeholderTexture());
  return facadeTexNode;
}

/** One texel per layer, with the real array's sampler, for a façade drawn before the textures load. */
function placeholderTexture(): DataArrayTexture {
  const layers = STYLES.length + (detailedWalls ? 1 : 0);
  const tex = new DataArrayTexture(new Uint8Array(4 * layers).fill(160), 1, 1, layers);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// What the colour stage works out about this fragment and the later stages (roughness, normal,
// emissive, ambient occlusion) read: shader-wide variables, assigned once per fragment.
const fWall = property("float", "facadeWall");
const fWindow = property("float", "facadeWindow");
const fLit = property("float", "facadeLit"); // 0/1 near, the building's lit share where windows are sub-pixel
const fClear = property("float", "facadeClear"); // 1 = clear glass, 0 = blind or curtain behind it
const fCurtain = property("float", "facadeCurtainWall");
const fStreak = property("float", "facadeStreak");
const fAO = property("float", "facadeAO");
const fFar = property("float", "facadeFar");
const fRoomX = property("float", "facadeRoomX");
const fRoomCells = property("float", "facadeRoomCells");
const fRoomDepth = property("float", "facadeRoomDepth");
const fRoomKind = property("float", "facadeRoomKind"); // 1 = office or shop (ceiling panels, desks), 0 = home
const fCellUv = property("vec2", "facadeCellUv");
const fPane = property("vec2", "facadePane");
const fTangent = property("vec3", "facadeTangent");
const fLamp = property("vec3", "facadeLamp");
const fBlindGlow = property("vec3", "facadeBlindGlow");
const fGlow = property("vec3", "facadeGlow");
const fRoomSeed = property("vec4", "facadeRoomSeed");
const fShop = property("float", "facadeShop"); // 1 on a shop front's first storey
const fShopOpen = property("float", "facadeShopOpen"); // that shop unit is open now
const fTrade = property("float", "frontageTrade");
const fShopK = property("float", "facadeShopK"); // its lamps' colour temperature (lampColour's k)
const fTrim = property("float", "facadeTrim"); // exposed aluminium or steel on an entrance
const fRelief = property("vec3", "facadeRelief"); // perturbed normal in view space, before the alpha cut
const fFinish = property("vec4", "facadeFinish"); // roughness and metalness of the wall, then its glass
const detailedWalls = !QUALITY.isMobile;
export const physicalPanels = uniform(0).setGroup(renderGroup);
const fSign = property("vec3", "facadeSign"); // its sign panel's backlight (night)
const fSpill = property("float", "facadeSpill"); // the street lamps' illuminance (lx) on this wall (nightSpill.ts)

// Use behind each style (office 0, home 1, mixed 2, shop 3, works 4) and how much its windows go by floor.
const USE_INDEX = USE_OF_STYLE.map((u) => USES.indexOf(u));
const CORRELATION = USES.map((u) => FLOOR_CORRELATION[u]);
const SHOP = USES.indexOf("shop");
const STATION = USES.indexOf("station");

/**
 * Each use's mean lamp colour (lampColour's k) and its windows' radiance before exposure (USES
 * order): above 1 so the bloom picks up lit windows, shops brightest. A station's floors: the mall's
 * and offices' white light, a little under a shop's show window.
 */
const USE_K_MEAN = [0.81, 0.45, 0.55, 0.82, 0.9, 0.8];
const USE_POWER = [2.4, 1.7, 2.0, 3.6, 2.0, 1.4];

/** Bays (3.2 m) a shop unit spans: 6.4 m frontages, a pillar between neighbours. */
const SHOP_BAYS = 2;
/** SHOP_KINDS' shares summed, the thresholds a unit's random number is counted against. */
const SHOP_THRESHOLDS = SHOP_KINDS.slice(0, -1).map((_, i) =>
  SHOP_KINDS.slice(0, i + 1).reduce((n, kind) => n + kind.share, 0),
);
/**
 * Sign panels: plain colour bands, no lettering (no real or made-up shop names). Linear albedo:
 * white, cream, red, navy, green, orange, black, yellow.
 */
const SIGN_COLOURS: ReadonlyArray<readonly [number, number, number]> = [
  [0.85, 0.85, 0.83],
  [0.88, 0.82, 0.66],
  [0.62, 0.1, 0.08],
  [0.08, 0.14, 0.32],
  [0.1, 0.36, 0.2],
  [0.82, 0.42, 0.08],
  [0.07, 0.07, 0.08],
  [0.82, 0.68, 0.12],
];
/**
 * A shop front's first storey, from its foot (fractions of the storey, 3.5 m in the texture's
 * storeys): a plinth, the show window to 70 % (2.4 m), a fascia with the sign panel, wall above.
 */
const SHOP_ROWS = { plinth: 0.04, glassTop: 0.7, fascia: [0.72, 0.94], panel: [0.75, 0.91] } as const;
/** The sign panel's share of the storey (its rows × its 84 % of the unit's width). */
const PANEL_SHARE = (SHOP_ROWS.panel[1] - SHOP_ROWS.panel[0]) * 0.84;

/**
 * Assumed dimensions on the 6.4 × 3.5 m shop texture. The pair of doors meets on the centre
 * mullion. Why in metres here: the two coordinates have different scales, even at a square pixel.
 */
export const SHOP_ENTRY = {
  leaf: [0.8, 1.02],
  frame: 0.064,
  centre: 0.0768,
  transom: 2.13,
  kick: 0.28,
  pull: { x: 0.14, bottom: 0.77, top: 1.37, diameter: 0.036 },
  fade: [0.035, 0.09],
} as const;

const trimCoverage = (distance: Node<"float">, halfPixel: Node<"float">) =>
  smoothstep(halfPixel.negate(), halfPixel, distance).oneMinus();

/**
 * Closer than about a pixel per jamb, add the head rail and jambs, kick plates and brushed pulls.
 * The shoulder of the fascia shades the top of the glass. The metal masks the room's light as
 * well as its reflections. A shutter hides all of it. No derivatives inside the branch.
 */
function shopEntrance(
  ux: Node<"float">,
  fy: Node<"float">,
  fw: Node<"vec2">,
  seed: Node<"float">,
  colour: Node<"vec3">,
  glass: Node<"float">,
): void {
  const { leaf, frame, transom, kick, pull, fade } = SHOP_ENTRY;
  const pixel = fw.mul(vec2(TILE_W / 4, TILE_H / 4));
  const footprint = max(pixel.x, pixel.y);
  const visible = fShop.greaterThan(0.5).and(glass.greaterThan(0)).and(footprint.lessThan(fade[1]));
  If(visible, () => {
    const x = abs(ux.sub(0.5)).mul((TILE_W / 4) * SHOP_BAYS);
    const y = fy.mul(TILE_H / 4);
    const half = max(pixel.mul(0.5), vec2(0.001));
    const jamb = x.sub(mix(leaf[0], leaf[1], seed));
    const vertical = trimCoverage(abs(jamb).sub(frame / 2), half.x);
    const head = trimCoverage(abs(y.sub(transom)).sub(frame / 2), half.y);
    const plate = trimCoverage(jamb, half.x).mul(trimCoverage(y.sub(kick), half.y));
    const rails = max(vertical, max(head, plate));
    const grip = trimCoverage(abs(x.sub(pull.x)).sub(pull.diameter / 2), half.x)
      .mul(trimCoverage(max(y.sub(pull.top), float(pull.bottom).sub(y)), half.y))
      .mul(smoothstep(pull.diameter * 0.5, pull.diameter * 1.5, pixel.x).oneMinus());
    const near = smoothstep(fade[0], fade[1], footprint).oneMinus();
    fTrim.assign(max(rails, grip).mul(near));
    const aluminium = mix(vec3(0.08, 0.085, 0.09), vec3(0.37, 0.38, 0.4), seed);
    const metal = mix(aluminium, vec3(0.62, 0.6, 0.56), grip);
    const shade = smoothstep(SHOP_ROWS.glassTop - 0.12, SHOP_ROWS.glassTop, fy)
      .mul(near)
      .mul(0.42);
    colour.assign(mix(colour, metal, fTrim).mul(shade.oneMinus()));
    glass.mulAssign(fTrim.oneMinus());
  });
}

/**
 * The first storey of a building with a shop front (its `facade` code's shop bit): a row of shop
 * units with a show window, a sign band and, out of hours, a shutter. Sets fShop, fShopOpen, fShopK
 * and fSign, and returns the colour there (`wall` elsewhere and on the pillars) and whether the
 * fragment is clear shop glass. Opening hours are SHOP_KINDS' (districtRules.ts isShopOpen, the same
 * arithmetic), by the unit's kind and its own ±30 min.
 * How: straight-line code on every wall fragment (no texture read, a few hashes); `fw` is the cell
 * derivative taken in uniform control flow, used to drop the thin pillars, mullions, plinth and
 * shutter ribs as each falls under a pixel and to average the rows once the storey is a few pixels
 * tall (no sparkle down the street).
 */
function business(unitF: Node<"float">, face: Node<"float">, tint: Node<"float">, layer: Node<"float">) {
  // Unit ids wrap with PERIOD as the window ids do (re-anchoring keeps a shop's hours and sign).
  const sid = vec2(
    mod(floor(unitF), BAYS_PER_PERIOD / SHOP_BAYS).add(face.mul(211)),
    tint.mul(577).add(layer.mul(13)),
  );
  const r = hash12(sid.add(vec2(3.1, 7.7))).toVar();
  const shift = hash12(sid.add(vec2(11.3, 1.9))).sub(0.5);
  let counted: Node<"float"> = float(0);
  for (const threshold of SHOP_THRESHOLDS) counted = counted.add(step(threshold, r));
  const kind = counted.toVar();
  const byKind = (values: number[]) => byIndex(kind, values);
  const opens = byKind(SHOP_KINDS.map((k) => k.opens)).add(shift);
  const closes = byKind(SHOP_KINDS.map((k) => k.closes)).add(shift);
  const isAlwaysOpen = byKind(SHOP_KINDS.map((k) => (k.closes - k.opens >= 24 ? 1 : 0)));
  const isClosedToday = byKind(SHOP_KINDS.map((k) => (k.closedOnDaysOff ? 1 : 0))).mul(
    facadeUniforms.uDayOff,
  );
  const hour = facadeUniforms.uHour;
  const h = select(hour.lessThan(opens), hour.add(24), hour);
  const inHours = step(opens, h).mul(step(closes, h).oneMinus());
  const open = max(isAlwaysOpen, inHours.mul(isClosedToday.oneMinus())).toVar();
  return { kind, r, open, byKind, unitF };
}

function shopLabel({ byKind, r, unitF }: ReturnType<typeof business>) {
  // Alternate between disjoint sets of names. The wrap is an even number of shopfronts,
  // so a change of city origin cannot switch sets, even for shops at a negative coordinate.
  const side = mod(floor(unitF), 2).toVar();
  const n = byKind(trades.map((t) => t.length));
  const choices = floor(n.add(1).sub(side).mul(0.5));
  const name = floor(fract(r.mul(71.9)).mul(choices))
    .mul(2)
    .add(side);
  return byKind(firstByTrade).add(name);
}

/** The same trade, lettering and opening hours as the shop behind this lightbox.
 * The geometry gives the panel its own span even at a clipped end bay. */
export function lightboxMaterial() {
  const material = new MeshStandardNodeMaterial({ roughness: 0.42, metalness: 0.07 });
  const glow = property("vec3", "fasciaLighting");
  material.colorNode = Fn(() => {
    const info = attribute<"vec4">("shopId", "vec4");
    const unit = business(info.x, info.y, info.z, info.w);
    const index = shopLabel(unit).toVar();
    const coord = uv();
    const x = mod(index, 2)
      .mul(PRINT.sign)
      .add(coord.x.mul(PRINT.sign - 6))
      .add(3);
    const y = floor(index.div(2))
      .mul(PRINT.row)
      .add(coord.y.oneMinus().mul(PRINT.row - 6))
      .add(3);
    const ink = facadeTexture()
      .sample(vec2(x.div(PRINT.width), y.div(PRINT.height)))
      .depth(float(STYLES.length))
      .rgb.toVar();
    const front = attribute<"float">("printFace", "float");
    const edge = min(coord, coord.oneMinus());
    const mask = front.mul(step(0.009, edge.x)).mul(step(0.048, edge.y));
    // Diffusing film transmits less light through a broad white face. Keep the
    // coloured ink distinct from the paper in wet-night bloom.
    const white = smoothstep(0.5, 0.95, dot(ink, vec3(0.2126, 0.7152, 0.0722)));
    glow.assign(
      ink
        .mul(mask)
        .mul(unit.open)
        .mul(facadeUniforms.uNight)
        .mul(float(1.42).sub(white.mul(0.48))),
    );
    return mix(vec3(0.065, 0.077, 0.084), ink, mask);
  }, "vec3")();
  material.emissiveNode = glow;
  return material;
}

function shopFront(
  isBand: Node<"bool">,
  cellF: Node<"vec2">,
  fw: Node<"vec2">,
  face: Node<"float">,
  tint: Node<"float">,
  layer: Node<"float">,
  wall: Node<"vec3">,
): { colour: Node<"vec3">; glass: Node<"float"> } {
  fShop.assign(select(isBand, float(1), float(0)));
  const unitF = cellF.x.div(SHOP_BAYS);
  const ux = fract(unitF).toVar();
  const fy = cellF.y;
  const { kind, r, open, byKind } = business(unitF, face, tint, layer);
  fShopOpen.assign(open);
  fTrade.assign(kind);
  fShopK.assign(byKind(SHOP_KINDS.map((k) => k.kelvin)));
  const isShutter = open
    .oneMinus()
    .mul(step(fract(r.mul(7.31)), SHUTTER_SHARE))
    .toVar();

  // Each detail goes as its own width falls under a pixel (fw: cells, 3.2 m across and 3.5 m up, a
  // pixel): the 7.7 cm mullion first, then the 32 cm pillars and the 14 cm plinth.
  const pillar = float(0.05).mul(smoothstep(0.05, 0.15, fw.x).oneMinus());
  const isPillar = max(step(ux, pillar), step(pillar.oneMinus(), ux));
  const isGlassRow = step(SHOP_ROWS.plinth, fy).mul(step(fy, SHOP_ROWS.glassTop));
  const isGlass = isGlassRow.mul(isPillar.oneMinus()).toVar();
  const isPlinth = step(fy, SHOP_ROWS.plinth)
    .mul(isPillar.oneMinus())
    .mul(smoothstep(0.02, 0.06, fw.y).oneMinus());
  const mullion = float(SHOP_ENTRY.centre / (2 * SHOP_BAYS * (TILE_W / 4))).mul(
    smoothstep(0.012, 0.03, fw.x).oneMinus(),
  );
  const isMullion = isGlass.mul(isShutter.oneMinus()).mul(step(abs(ux.sub(0.5)), mullion));
  const isFascia = step(SHOP_ROWS.fascia[0], fy).mul(step(fy, SHOP_ROWS.fascia[1]));
  const isPanel = isFascia
    .mul(step(0.08, ux))
    .mul(step(ux, 0.92))
    .mul(step(SHOP_ROWS.panel[0], fy))
    .mul(step(fy, SHOP_ROWS.panel[1]))
    .toVar();
  const signIndex = floor(fract(r.mul(13.7)).mul(SIGN_COLOURS.length));
  const bySign = (channel: number) =>
    byIndex(
      signIndex,
      SIGN_COLOURS.map((c) => c[channel]),
    );
  const sign = vec3(bySign(0), bySign(1), bySign(2)).toVar();
  // The underside of a wraparound shop front reverses the reading direction on two faces.
  // Use an explicit mip in the panel branch: neighbouring fragments may be on different signs.
  const sx = select(face.equal(1).or(face.equal(4)), ux.oneMinus(), ux).toVar();
  const pixel = max(fw.x.mul(3.2), fw.y.mul(3.5)).toVar();
  const print = (x: Node<"float">, y: Node<"float">, density: number) =>
    facadeTexture()
      .sample(vec2(x.div(PRINT.width), y.div(PRINT.height)))
      .depth(float(STYLES.length))
      .level(clamp(log2(max(pixel.mul(density), 1)), 0, 2.5)).rgb;
  // A separate lightbox can straddle two texture cells. The backing board must not
  // show a second truncated name between the lightbox and the glass below it.
  const backing = detailedWalls
    ? mix(float(1), smoothstep(86, 108, length(positionWorld.sub(cameraPosition))), physicalPanels).toVar()
    : float(1);
  if (detailedWalls) {
    If(isBand.and(isPanel.greaterThan(0.5)).and(pixel.lessThan(0.15)).and(backing.greaterThan(0)), () => {
      const index = shopLabel({ r, byKind, open, kind, unitF });
      const x = mod(index, 2)
        .mul(PRINT.sign)
        .add(sx.sub(0.08).mul((PRINT.sign - 6) / 0.84))
        .add(3);
      const y = floor(index.div(2))
        .mul(PRINT.row)
        .add(
          float(SHOP_ROWS.panel[1])
            .sub(fy)
            .mul((PRINT.row - 6) / (SHOP_ROWS.panel[1] - SHOP_ROWS.panel[0])),
        )
        .add(3);
      const ink = print(x, y, 78);
      sign.assign(mix(ink, sign, smoothstep(0.074, 0.15, pixel)));
    });
    sign.assign(mix(vec3(0.08, 0.082, 0.089), sign, backing));
  }
  // Shutter slats 10 cm apart (35 a storey), evened out once under a pixel.
  const ribs = mix(step(0.5, fract(cellF.y.mul(35))), 0.5, smoothstep(0.2, 0.6, fw.y.mul(35)));
  const shutter = vec3(0.4, 0.41, 0.42).mul(ribs.mul(0.2).add(0.8));
  const front = select(isShutter.greaterThan(0.5), shutter, vec3(0.2, 0.21, 0.22)).toVar();
  let colour: Node<"vec3"> = select(isGlass.greaterThan(0.5), front, wall);
  colour = select(isMullion.add(isPlinth).greaterThan(0.5), vec3(0.1, 0.1, 0.11), colour);
  colour = select(isFascia.greaterThan(0.5), wall.mul(0.55), colour);
  colour = select(isPanel.greaterThan(0.5), sign, colour);
  // Backlit signs while the shop is open, brighter than its windows' flat glow.
  const signGlow = sign.mul(open).mul(1.6).mul(backing);
  const glass = isGlass.mul(isShutter.oneMinus()).mul(isMullion.oneMinus()).toVar();
  colour = colour.toVar();
  fTrim.assign(float(0));
  if (detailedWalls) {
    shopEntrance(ux, fy, fw, r, colour, glass);
    const paperX = sx.sub(select(fract(r.mul(17)).lessThan(0.5), float(0.756), float(0.16))).div(0.084);
    const paperY = float(0.51).sub(fy).div(0.215);
    const onPaper = min(min(paperX, paperY), min(paperX.oneMinus(), paperY.oneMinus())).greaterThan(0);
    If(
      isBand.and(onPaper).and(glass.greaterThan(0.5)).and(pixel.lessThan(0.056)).and(r.greaterThan(0.07)),
      () => {
        const ink = print(paperX.mul(120).add(900), kind.mul(PRINT.poster).add(paperY.mul(168)).add(4), 218);
        const coverage = smoothstep(0.024, 0.056, pixel).oneMinus().mul(0.92);
        colour.assign(mix(colour, ink, coverage));
        glass.mulAssign(coverage.oneMinus());
      },
    );
  }
  // Once the storey is a few pixels tall its rows are under a pixel: each takes its share of the
  // storey instead (window 66 %, fascia 22 %, panel 13 %), so the band does not shimmer down the street.
  const far = smoothstep(0.08, 0.25, fw.y).toVar();
  const average = front
    .mul(0.66)
    .add(wall.mul(0.55 * 0.22))
    .add(sign.mul(PANEL_SHARE));
  fSign.assign(select(isBand, mix(signGlow.mul(isPanel), signGlow.mul(PANEL_SHARE), far), vec3(0, 0, 0)));
  const glassShare = mix(glass, isShutter.oneMinus().mul(0.66), far);
  return {
    colour: select(isBand, mix(colour, average, far), wall),
    glass: select(isBand, glassShare, float(0)),
  };
}

const SB = STATION_BANDS.value;
/** A station concourse's lamps against a shop window's (USE_POWER's shop). */
const STATION_CONCOURSE_LAMP = 0.6;
const linear = (c: readonly [number, number, number]) => vec3(c[0], c[1], c[2]);
/** Metres of a panel joint, of a mullion, of the storey's transom (the panels: 1.6 m × 0.875 m). */
const PANEL_W_BAYS = 0.5;
const PANEL_H_M = TILE_H / 16;
const JOINT_M = 0.025;
const MULLION_M = 0.12;
const TRANSOM_M = 0.1;

/** Fraction of a pixel covered by the nearest station frame. Fading by the width of the
 * metal erases all the vertical lines across a plaza, long before the panes run together.
 * Use the intersection of the pixel and strip, then fade by the pitch of the frames. */
function stationFrame(phase: Node<"float">, pitch: number, width: number, pixel: Node<"float">) {
  const distance = abs(fract(phase.add(0.5)).sub(0.5)).mul(pitch);
  const overlap = pixel.add(width).mul(0.5).sub(distance);
  return clamp(min(overlap, width).div(pixel), 0, 1).mul(smoothstep(pitch * 0.48, pitch, pixel).oneMinus());
}

/**
 * A station building's wall (its use is `station`, districtRules.ts): from its foot, the glazed
 * concourse with columns every 9.6 m and a transom at the doors' head, the canopy's dark fascia, a
 * solid panel band with a sign every 64 m (a dark panel and a light bar, no lettering or mark), then
 * curtain-wall glass bands between aluminium panels, two storeys a module (stationFacade.ts, all
 * assumed). The concourse is open from the first train to the last (STATION_HOURS): it is lit as a
 * show window (fShop, fShopOpen, fShopK) and its sign glows (fSign) while it is open.
 * Returns the colour, the glass share (fWindow), whether the glass is the mirror curtain wall and
 * whether this is the concourse's glass (lit by the hours rather than the floors' share).
 * How: straight-line code like shopFront, no texture read; `h` is metres (the station rule draws
 * the texture's 3.5 m storeys); the joints, mullions and columns go as they fall under a pixel and
 * the bands average to the wall's mean once a storey is a few pixels tall.
 * Why not a ninth texture layer: the façade code holds eight styles (facadeData.ts), and the bands
 * hang from the building's foot (the concourse, the sign) where the texture's 14 m tile repeats.
 */
function stationFront(
  isStation: Node<"bool">,
  h: Node<"float">,
  cellF: Node<"vec2">,
  fw: Node<"vec2">,
  tint: Node<"float">,
): { colour: Node<"vec3">; glass: Node<"float">; curtain: Node<"float">; concourse: Node<"bool"> } {
  const fwM = fw.y.mul(TILE_H / 4).toVar(); // metres a pixel, up the wall
  const fwBays = fw.x.toVar(); // bays (3.2 m) a pixel, along it
  const r = hash12(vec2(tint.mul(733), 5.3));
  const glassShare = mix(float(STATION_GLASS_SHARE[0]), float(STATION_GLASS_SHARE[1]), r).toVar();
  const panel = linear(STATION_PANEL).mul(tint.mul(0.16).add(0.92)).toVar();
  const glassRgb = linear(STATION_GLASS);
  const frame = vec3(0.28, 0.29, 0.3);

  // Panel joints (1.6 m × 0.875 m) and the wider frame at each structural bay.
  const pixel = max(fwBays.mul(TILE_W / 4), 0.001).toVar();
  const phase = cellF.x.div(PANEL_W_BAYS).toVar();
  const pitch = (PANEL_W_BAYS * TILE_W) / 4;
  const mainFrame = stationFrame(
    cellF.x.div(STATION_COLUMN_BAYS),
    (STATION_COLUMN_BAYS * TILE_W) / 4,
    0.24,
    pixel,
  ).toVar();
  const uy = fract(h.div(PANEL_H_M));
  const jointX = stationFrame(phase, pitch, JOINT_M, pixel);
  const jointY = float(JOINT_M / PANEL_H_M).mul(smoothstep(0.015, 0.04, fwM).oneMinus());
  const isJoint = max(jointX, step(uy, jointY));
  const panelled = mix(panel, panel.mul(0.52), max(isJoint, mainFrame.mul(step(SB.signTop, h))));

  // The concourse: glass between columns, mullions every 1.6 m, the doors' transom.
  const isConcourse = step(0, h).mul(step(h, SB.concourseTop)).toVar();
  const column = float(STATION_COLUMN_SHARE).mul(smoothstep(0.08, 0.25, fwBays).oneMinus());
  const isColumn = step(fract(cellF.x.div(STATION_COLUMN_BAYS)), column);
  const isMullion = stationFrame(phase, pitch, MULLION_M, pixel).toVar();
  const transom = float(TRANSOM_M / 2).mul(smoothstep(0.03, 0.08, fwM).oneMinus());
  const isTransom = step(abs(h.sub(SB.transom)), transom);
  const isPlinth = step(h, SB.plinth);
  const concourseGlass = isConcourse
    .mul(isPlinth.oneMinus())
    .mul(isColumn.oneMinus())
    .mul(max(isMullion, isTransom).oneMinus())
    .toVar();

  // The canopy's fascia and the sign band over it.
  const isFascia = step(SB.concourseTop, h).mul(step(h, SB.fasciaTop));
  const isSignBand = step(SB.fasciaTop, h).mul(step(h, SB.signTop));
  const us = fract(cellF.x.div(STATION_SIGN_BAYS));
  const isSign = isSignBand
    .mul(step(STATION_SIGN_SPAN[0], us))
    .mul(step(us, STATION_SIGN_SPAN[1]))
    .mul(step(SB.sign[0], h))
    .mul(step(h, SB.sign[1]))
    .toVar();
  const isBar = isSign
    .mul(step(STATION_SIGN_SPAN[0] + 0.04, us))
    .mul(step(us, STATION_SIGN_SPAN[1] - 0.04))
    .mul(step(SB.signBar[0], h))
    .mul(step(h, SB.signBar[1]))
    .toVar();

  // Above: two storeys a module, glass from its foot for the building's share, panels the rest.
  const m = fract(h.sub(SB.signTop).div(SB.module));
  const foot = SB.glassFoot / SB.module;
  const isAbove = step(SB.signTop, h);
  const isGlassBand = isAbove.mul(step(foot, m)).mul(step(m, glassShare.add(foot)));
  const isStoreyLine = step(abs(fract(h.div(TILE_H / 4).add(0.5)).sub(0.5)), transom.div(TILE_H / 4));
  const upperGlass = isGlassBand.mul(max(mainFrame, max(isMullion, isStoreyLine)).oneMinus()).toVar();

  let colour: Node<"vec3"> = panelled;
  colour = select(isConcourse.mul(isPlinth).greaterThan(0.5), linear(STATION_FASCIA), colour);
  colour = select(isConcourse.mul(isColumn).greaterThan(0.5), panel, colour);
  colour = select(
    isConcourse.mul(isColumn.oneMinus()).mul(isPlinth.oneMinus()).greaterThan(0.5),
    frame,
    colour,
  );
  colour = mix(colour, vec3(0.16, 0.17, 0.18), concourseGlass);
  colour = select(isFascia.greaterThan(0.5), linear(STATION_FASCIA), colour);
  colour = select(isSign.greaterThan(0.5), linear(STATION_SIGN), colour);
  colour = select(isBar.greaterThan(0.5), linear(STATION_SIGN_BAR), colour);
  colour = select(isGlassBand.greaterThan(0.5), frame, colour);
  colour = mix(colour, glassRgb, upperGlass);

  // Far: the wall's mean (panels and the building's glass share), the glass as a share.
  const far = smoothstep(0.25, 0.6, fw.y).toVar();
  const mean = mix(panel, glassRgb, glassShare.mul(0.85));
  const glass = mix(concourseGlass.add(upperGlass), glassShare.mul(0.85), far);

  // Open from the first train to the last (the same arithmetic as stationFacade.ts isStationOpen).
  const hour = facadeUniforms.uHour;
  const { opens, closes } = STATION_HOURS.value;
  const hh = select(hour.lessThan(opens), hour.add(24), hour);
  const open = step(opens, hh).mul(step(closes, hh).oneMinus()).toVar();
  const isLobby = isStation.and(concourseGlass.greaterThan(0.5)).and(far.lessThan(0.5));
  fShop.assign(select(isLobby, float(1), fShop));
  fTrade.assign(select(isLobby, float(-1), fTrade));
  fShopOpen.assign(select(isLobby, open, fShopOpen));
  fShopK.assign(select(isLobby, float(0.78), fShopK));
  const signGlow = linear(STATION_SIGN_BAR).mul(isBar).mul(open).mul(1.5);
  fSign.assign(select(isStation, mix(signGlow, vec3(0, 0, 0), far), fSign));
  return {
    colour: mix(colour, mean, far),
    glass,
    curtain: max(upperGlass, far),
    concourse: isLobby,
  };
}

/**
 * Lamp colour by colour temperature, k: 0 = 2700 K, .25 = 3500 K, .5 = 4000 K, .75 = 5000 K,
 * 1 = 6500 K. Blackbody in linear sRGB, white-balanced a third of the way to 4000 K (as the eye
 * or a camera at night sees it, so 電球色 reads amber, not orange).
 */
function lampColour(k: Node<"float">): Node<"vec3"> {
  const s = k.mul(4);
  let c = mix(vec3(1.0, 0.49, 0.14), vec3(1.0, 0.668, 0.365), clamp(s, 0, 1));
  c = mix(c, vec3(1.0, 0.763, 0.532), clamp(s.sub(1), 0, 1));
  c = mix(c, vec3(1.0, 0.92, 0.885), clamp(s.sub(2), 0, 1));
  return mix(c, vec3(0.72, 0.78, 1.0), clamp(s.sub(3), 0, 1));
}

/**
 * Interior mapping (van Dongen 2008): the eye ray carries on behind the glass into a box room
 * (room width × 3.5 m × depth) and takes the colour of the back wall, side wall, ceiling or floor
 * it reaches first, unless a furniture card standing part-way in is in front. p: entry point
 * (0..1 across and up), d: ray direction in room units (z into the room), size: width and depth
 * in metres. Returns radiance relative to the lamp.
 * How: every face is shaded and the hit one selected (no branches: the caller already skips
 * windows without a room, and WGSL keeps it straight-line code).
 */
function interior(
  p: Node<"vec2">,
  ray: Node<"vec3">,
  seed: Node<"vec4">,
  isOffice: Node<"float">,
  size: Node<"vec2">,
): Node<"vec3"> {
  const nudge = mix(vec2(-1e-4, -1e-4), vec2(1e-4, 1e-4), step(vec2(0, 0), ray.xy));
  const d = vec3(ray.xy.add(nudge), ray.z);
  const o = vec3(p, 0);
  const t3 = step(vec3(0, 0, 0), d)
    .sub(o)
    .div(d);
  const t = min(min(t3.x, t3.y), t3.z);
  const h = o.add(d.mul(t));
  const wallColour = mix(vec3(0.55, 0.52, 0.47), vec3(0.82, 0.81, 0.78), seed.x);
  const isOfficeRoom = isOffice.greaterThan(0.5);
  // Lit from the ceiling: the back wall brightest at the top, the side walls in shade, the floor
  // dim, the ceiling dark between its lamps (they shine down).
  const back = wallColour.mul(h.y.mul(h.y).mul(0.6).add(0.22));
  const side = wallColour.mul(h.y.mul(0.32).add(0.1)).mul(h.z.mul(0.5).oneMinus());
  // Rows of light panels in offices, one round light in a home, each with a soft halo.
  const m = h.xz.mul(size);
  const officeCell = abs(fract(m.div(vec2(1.8, 2.4))).sub(0.5)).mul(vec2(1.8, 2.4));
  const cellM = select(isOfficeRoom, officeCell, abs(m.sub(size.mul(vec2(0.5, 0.45)))));
  const r = select(isOfficeRoom, max(cellM.x.sub(0.3), cellM.y.sub(0.55)), length(cellM).sub(0.28));
  const panel = step(0, r).oneMinus();
  const ceiling = vec3(0.1, 0.1, 0.1)
    .add(vec3(0.35, 0.35, 0.35).mul(exp(max(r, 0).mul(-3))))
    .add(vec3(3.2, 3.2, 3.2).mul(panel));
  // Floor: wood in homes, grey carpet in offices, a pool of light under the lamp.
  const wood = mix(vec3(0.42, 0.28, 0.16), vec3(0.55, 0.5, 0.42), seed.y);
  const floorColour = select(isOfficeRoom, vec3(0.3, 0.31, 0.33), wood);
  const floorLit = floorColour.mul(float(0.45).sub(length(h.xz.sub(vec2(0.5, 0.45))).mul(0.35)));
  const room = select(
    t.equal(t3.z),
    back,
    select(t.equal(t3.x), side, select(d.y.greaterThan(0), ceiling, floorLit)),
  );
  // Furniture: desks with monitors in an office, a sofa back in a home, seen against the room.
  const tc = seed.z.mul(0.35).add(0.3).div(d.z);
  const q = p.add(d.xy.mul(tc));
  const top = select(isOfficeRoom, float(0.215), seed.w.mul(0.08).add(0.24));
  const x0 = select(isOfficeRoom, float(0.04), seed.w.mul(0.3).add(0.1));
  const x1 = select(isOfficeRoom, float(0.96), x0.add(0.3).add(seed.y.mul(0.3)));
  const isAcross = step(x0, q.x).mul(step(q.x, x1));
  const isMonitor = isOffice
    .mul(step(abs(fract(q.x.mul(size.x).div(1.6)).sub(0.5)), 0.15))
    .mul(step(q.y, top.add(0.13)));
  const isBody = isAcross.mul(max(step(q.y, top), isMonitor));
  const body = vec3(0.05, 0.048, 0.045).add(
    wallColour
      .mul(0.35)
      .mul(smoothstep(top.sub(0.03), top, q.y))
      .mul(isMonitor.mul(step(top, q.y)).oneMinus()),
  );
  const seen = select(tc.lessThan(t).and(isBody.greaterThan(0.5)), body, room).toVar();
  // A display case in front of the counter, with a passage on either side of the door.
  // Project onto its own plane: the stock moves past the back counter as the eye moves.
  if (detailedWalls) {
    If(fShop.greaterThan(0.5), () => {
      const depth = seed.x.mul(0.13).add(0.1).div(d.z).toVar();
      const shopUV = p.add(d.xy.mul(depth)).toVar();
      const half = abs(shopUV.x.sub(0.5));
      const cafe = fTrade.equal(4);
      const dining = fTrade.equal(1).or(cafe);
      const bar = fTrade.equal(2);
      const service = fTrade.equal(5).or(fTrade.lessThan(0));
      // A row of pendant shades sits closer to the window than the rear wall.
      If(dining.or(bar).and(depth.lessThan(t)), () => {
        const x = abs(fract(shopUV.x.mul(5)).sub(0.5));
        const v = shopUV.y.sub(seed.x.mul(0.085).add(0.525)).toVar();
        const cone = x
          .lessThan(float(0.152).sub(v.mul(1.9)))
          .and(v.greaterThan(0))
          .and(v.lessThan(0.059));
        const cord = x.lessThan(0.005).and(v.greaterThan(0.055));
        const shade = select(v.lessThan(0.008), vec3(1.58, 1.1, 0.54), vec3(0.14, 0.083, 0.05));
        seen.assign(select(cone.or(cord), shade, seen));
      });
      const shelfTop = select(dining.or(service), float(0.3), seed.w.mul(0.21).add(0.36));
      const onCase = depth
        .lessThan(t)
        .and(half.greaterThan(0.15))
        .and(half.lessThan(0.46))
        .and(shopUV.y.lessThan(shelfTop))
        .and(shopUV.y.greaterThan(0.015));
      If(onCase, () => {
        const rows = select(bar, float(3), floor(seed.x.mul(3)).add(3));
        const shelf = shopUV.y.div(shelfTop).mul(rows).toVar();
        const col = shopUV.x.mul(floor(seed.y.mul(14)).add(25)).toVar();
        const code = hash12(vec2(floor(col), floor(shelf)).add(seed.zw)).toVar();
        const across = abs(fract(col).sub(0.5));
        const vertical = fract(shelf).toVar();
        const boxH = code.mul(0.4).add(0.49);
        const card = mix(vec3(0.73, 0.22, 0.08), vec3(0.13, 0.34, 0.39), fract(code.mul(4.7)));
        const label = smoothstep(0.1, 0.12, vertical).mul(smoothstep(0.2, 0.23, vertical).oneMinus());
        const box = mix(card, vec3(0.91, 0.84, 0.69), label)
          .mul(float(0.85).sub(across.mul(0.6)))
          .mul(code.mul(0.6).add(0.52));
        const neck = smoothstep(0.52, 0.73, vertical.div(boxH));
        const width = select(bar, float(0.33).sub(neck.mul(0.21)), float(0.435));
        const stocked = vertical.lessThan(boxH).and(across.lessThan(width)).and(code.greaterThan(0.12));
        const backing = mix(vec3(0.064, 0.049, 0.041), vec3(0.4, 0.31, 0.23), vertical.mul(vertical));
        const trim = select(vertical.lessThan(0.05), vec3(0.78, 0.75, 0.62), vec3(0.12, 0.085, 0.063));
        const display = select(vertical.lessThan(0.105), trim, select(stocked, box, backing));
        const upright = abs(fract(half.mul(6.45)).sub(0.5)).greaterThan(0.484);
        const casework = select(upright, vec3(0.1, 0.085, 0.075), display);
        // Leave the counter open underneath, with two backrests, a lit menu
        // board on a stand and visible gaps through to the room.
        const seat = abs(fract(shopUV.x.mul(8)).sub(0.5));
        const desk = shopUV.y.greaterThan(0.218).and(shopUV.y.lessThan(0.242));
        const chair = shopUV.y.lessThan(0.208).and(shopUV.y.greaterThan(0.104)).and(seat.lessThan(0.35));
        const legs = shopUV.y.lessThan(0.115).and(abs(seat.sub(0.28)).lessThan(0.025));
        const menu = abs(half.sub(0.377)).lessThan(0.028).and(shopUV.y.greaterThan(0.24));
        const paper = select(
          fract(shopUV.y.mul(84)).lessThan(0.2),
          vec3(0.2, 0.1, 0.07),
          vec3(0.81, 0.65, 0.47),
        );
        const counterWood = mix(vec3(0.11, 0.043, 0.02), vec3(0.29, 0.145, 0.055), seed.w);
        const cushion = select(service, vec3(0.071, 0.156, 0.16), counterWood.mul(0.52));
        const seating = select(legs.or(chair), cushion, seen);
        const counter = select(menu, paper, select(desk, counterWood, seating));
        seen.assign(select(dining.or(service), counter, casework));
      });
    });
  }
  return seen.mul(h.z.mul(0.55).oneMinus());
}

/**
 * A wall or roof as the years left it (streetWear.ts): the pictures' own wear comes back every four storeys, this
 * goes by where the wall stands, and each building has been cleaned longer or shorter ago.
 * How: two texture reads. Not on phones.
 */
function aged(
  built: Node<"vec3">,
  tint: Node<"float">,
  layer: Node<"float">,
  isShop: Node<"bool">,
  isStation: Node<"bool">,
): Node<"vec3"> {
  // Why not a hash of the tint: it is interpolated over the wall, and a hash takes its last bits for noise.
  const neglect = fract(tint.mul(7.3)).mul(1.1).add(0.6);
  // Curtain walls and stations are cleaned; so is a shop's front, most days.
  const isKept = layer.equal(S.office_glass).or(isStation).or(isShop);
  const dirt = select(fWall.greaterThan(0.5), neglect.mul(select(isKept, float(0.35), float(1))), float(1.7));
  const isIron = layer.equal(S.metal_panel).and(isStation.not()).and(fWall.greaterThan(0.5));
  // A shop's shutters rust at their slats, whatever the wall over them is.
  const rust = select(isIron, neglect.mul(0.45), select(isShop, float(0.25), float(0)));
  return weatheredColour(built, { dirt, rust, splash: aFacade.y });
}

/**
 * Surface gradient bump mapping. In metres: depress mortar and dark seams by up to 12 mm,
 * set the glass behind the frame and raise the door hardware. Ignore the brightness of the
 * room behind a pane. The gradient is applied to the solid edge only, leaving glass reflections
 * flat. Derivatives belong here, before the material's alpha discard.
 */
function wallRelief(luma: Node<"float">, fw: Node<"vec2">, recess: Node<"float">): Node<"vec3"> {
  const height = mix(luma.mul(0.012).sub(recess), -0.018, fWindow).add(fTrim.mul(0.012));
  const pixel = fw.mul(vec2(TILE_W / 4, TILE_H / 4));
  const detail = smoothstep(0.04, 0.12, max(pixel.x, pixel.y)).oneMinus();
  return normalize(mix(normalView, relief(normalView, height), detail.mul(fWall).mul(fWindow.oneMinus())));
}

/**
 * Wall colour, which window this is and how it is lit, ground contact and rain: the colour stage,
 * which also fills the façade variables for the later stages.
 */
function surface(isLit: boolean): Node<"vec4"> {
  // The shadow pass never builds this graph: the façade is opaque with no alpha test, so its shadow
  // shader writes depth alone (src/gpu/program.ts).
  return Fn(() => {
    const fp = vec3(dot(positionWorld, cityEast), positionWorld.y, dot(positionWorld, citySouth))
      .add(facadeUniforms.uOrigin)
      .toVar();
    const fn = normalWorldGeometry;
    fWall.assign(step(0.6, abs(fn.y)).oneMinus());
    // The building's code (facadeData.ts packFacade): style, use + 1 (0: the style's), shop front.
    const code = floor(aFacade.x).toVar();
    const layer = mod(code, FACADE_USE_BITS).toVar();
    const useCode = mod(floor(code.div(FACADE_USE_BITS)), FACADE_USE_BITS);
    const use = select(useCode.lessThan(0.5), byIndex(layer, USE_INDEX), useCode.sub(1)).toVar();
    const hasShopFront = code.greaterThan(FACADE_SHOP_BIT - 0.5);
    const tint = fract(aFacade.x).toVar();
    const faceX = dot(fn, cityEast).toVar();
    const faceZ = dot(fn, citySouth).toVar();
    const isAlongZ = abs(faceX).greaterThan(abs(faceZ));
    // Along the wall: world x or z (whichever the wall runs along); up: height above the base.
    const along = select(isAlongZ, fp.z, fp.x).toVar();
    fTangent.assign(select(isAlongZ, vec3(0, 0, 1), vec3(1, 0, 0)));
    const facadeUV = vec2(along.div(TILE_W), aFacade.y.div(TILE_H));
    // Only the texture changes phase. The real fins, balcony rails and lightboxes use cellF.
    const tex = facadeTexture().sample(facadeUV.add(finish.pattern.xy)).depth(layer).toVar();
    // One window per bay and storey: 4 × 4 per tile. Ids wrap with PERIOD (see the top of the file).
    const cellF = facadeUV.mul(4).toVar();
    const cell = floor(cellF).toVar();
    fCellUv.assign(cellF.sub(cell));
    const face = select(
      isAlongZ,
      select(faceX.greaterThan(0), float(1), float(2)),
      select(faceZ.greaterThan(0), float(3), float(4)),
    ).toVar();
    // Each pane keeps its reflection as the floating origin wraps by a whole city period.
    const paneNumber = mod(floor(cellF.x.mul(4)), BAYS_PER_PERIOD * 4);
    const faceSeed = face.mul(211).add(round(finish.pattern.w.mul(1024)));
    fPane.assign(vec2(paneNumber, cell.y.add(faceSeed)));
    // Where a window or a shop's detail is under a pixel, its average instead (no sparkle).
    // How: the derivative is taken here, in uniform control flow (WGSL requires it).
    const fw = fwidth(cellF).toVar();
    // The first storey of a shop front: show windows, sign band, shutters (every 夜の窓 setting).
    // Only storey 0: the skirt the feet rule adds under a building (buildingFeet.ts) reads as storeys
    // below it (y < 0), and repeating the shop band there put a fascia at pavement level.
    const isFirstStorey = cell.y.lessThan(0.5).and(cell.y.greaterThan(-0.5));
    const isBand = hasShopFront.and(isFirstStorey).and(fWall.greaterThan(0.5));
    const shop = shopFront(isBand, cellF, fw, face, tint, layer, tex.rgb);
    // A station building's walls: its own bands over the texture (stationFront; never a shop front).
    const isStationWall = use.equal(STATION).and(fWall.greaterThan(0.5)).toVar();
    const station = stationFront(isStationWall, aFacade.y, cellF, fw, tint);
    const standard = fWall.greaterThan(0.5).and(isBand.not()).and(isStationWall.not()).toVar();
    const wallRgb = select(isStationWall, station.colour, shop.colour).toVar();
    fWindow.assign(
      select(
        isStationWall,
        station.glass,
        select(isBand, shop.glass, fWall.mul(smoothstep(0.4, 0.6, tex.a))),
      ),
    );
    // Curtain walls (office_glass, a station's glass bands) are mirror glass; a shop window is not.
    fCurtain.assign(
      select(
        isStationWall,
        station.curtain,
        select(layer.lessThan(0.5).and(isBand.not()), float(1), float(0)),
      ),
    );
    // Painted steel, anodised mullions and stone weather differently. Shop aluminium and
    // the station's custom bands continue to use their own glass and trim.
    const clad = layer.equal(S.office_glass).or(layer.equal(S.metal_panel));
    const polish = finish.glass.w;
    const rough = select(clad, mix(0.64, 0.32, polish), mix(0.9, 0.62, polish));
    const metal = select(clad, mix(0.21, 0.52, polish), materialMetalness);
    const glassRough = mix(0.16, 0.057, polish);
    const glassMetal = mix(mix(0.05, 0.16, polish), mix(0.46, 0.77, polish), fCurtain);
    fFinish.assign(
      select(
        standard,
        vec4(rough, metal, glassRough, glassMetal),
        vec4(
          materialRoughness,
          materialMetalness,
          mix(0.07, 0.04, fCurtain),
          mix(materialMetalness, 0.65, fCurtain),
        ),
      ),
    );
    // What is lit as a shop's window: a shop front's first storey, a station's concourse.
    const isLitBand = isBand.or(station.concourse).toVar();
    // Blinds and curtains drawn in the texture (light-coloured; not on curtain walls, whose light
    // panes are reflections, nor in a show window): glass by day, a flat glow at night.
    const luma = dot(wallRgb, vec3(0.2126, 0.7152, 0.0722)).toVar();
    if (detailedWalls) {
      const panelled = clad.or(layer.equal(S.office_concrete)).or(layer.equal(S.office_tile));
      const drawPanels = standard.and(panelled).and(fWindow.lessThan(0.02));
      const recess = panelJoints(drawPanels, fCellUv, fw, finish, wallRgb);
      fRelief.assign(wallRelief(luma, fw, recess));
    }
    // Round a station's plaza the ground storey is lit through the evening (its concourse,
    // entrances and the shops facing it, stationLight.ts PLAZA_FLOOR_LIT_LUX), as a show window.
    const isPlazaFloor = isFirstStorey
      .and(fWall.greaterThan(0.5))
      .and(isBand.not())
      // A station's concourse is lit by the station's hours (stationFront), its sign band is not a window.
      .and(isStationWall.not())
      .and(plazaLuxNode().greaterThanEqual(PLAZA_FLOOR_LIT_LUX))
      // Only while the lamps are on (nothing by day, nothing with streetLights.enabled = false).
      .and(lampLight.x.greaterThan(0))
      .toVar();
    const isUnblinded = fCurtain.greaterThan(0.5).or(isLitBand).or(isPlazaFloor).or(isStationWall);
    const baked = select(isUnblinded, float(0), smoothstep(0.16, 0.34, luma)).toVar();
    fClear.assign(baked.oneMinus());
    if (isLit) {
      const wid = vec2(
        mod(cell.x, BAYS_PER_PERIOD).add(face.mul(211)),
        cell.y.add(tint.mul(977)).add(layer.mul(17)),
      );
      const building = hash12(vec2(tint.mul(531), layer.add(7))).toVar();
      const kind = select(isLitBand.or(isPlazaFloor), float(SHOP), use).toVar();
      const isKind = (name: WindowUse) => kind.equal(USES.indexOf(name));
      // Busier and quieter buildings around the hour's share; a tenant lights a whole floor at once.
      const share = clamp(litShareOf(kind).mul(building.add(FAR_WINDOWS.spread)), 0, FAR_WINDOWS.most);
      const isFloorWide = hash12(wid.add(vec2(41.7, 5.3))).lessThan(byIndex(kind, CORRELATION));
      const pick = select(isFloorWide, hash12(vec2(cell.y.add(0.5), tint.mul(313).add(face))), hash12(wid));
      fFar.assign(smoothstep(NEAR_WINDOWS.fadeFrom, NEAR_WINDOWS.fadeTo, max(fw.x, fw.y)));
      // A shop is lit while it is open (its unit spans two bays: no sparkle to average away).
      fLit.assign(
        select(isLitBand, fShopOpen, select(isPlazaFloor, float(1), mix(step(pick, share), share, fFar))),
      );

      // The room behind: open-plan offices span the tile, shops two bays, homes one.
      fRoomKind.assign(byIndex(kind, [1, 0, 0, 1, 0, 1]));
      fRoomCells.assign(byIndex(kind, [4, 1, 1, 2, 1, 4]));
      fRoomDepth.assign(
        select(
          isKind("office"),
          building.mul(4).add(9),
          select(isKind("shop"), float(8), building.mul(2).add(4.5)),
        ),
      );
      const roomF = cellF.x.div(fRoomCells).toVar();
      fRoomX.assign(fract(roomF));
      const rid = vec2(mod(floor(roomF), BAYS_PER_PERIOD).add(face.mul(211)), wid.y);
      fRoomSeed.assign(
        vec4(
          hash12(rid.add(vec2(13.1, 3.7))),
          hash12(rid.add(vec2(27.3, 9.1))),
          hash12(vec2(wid.x.add(7.9), cell.y.add(faceSeed).add(21.5))),
          hash12(rid.add(vec2(3.3, 17.7))),
        ),
      );
      const hk = fRoomSeed.x;
      const hb = fRoomSeed.y;
      const hc = fRoomSeed.z;
      // Colour temperature: offices 4500–6500 K; homes mix 電球色 (2700 K) with 昼白色/昼光色 ceiling
      // lights; shops bright white; 雑居ビル anything. Far away, the use's average.
      const homeK = select(
        hk.lessThan(0.45),
        hk.mul(0.1),
        select(hk.lessThan(0.75), hk.mul(0.3).add(0.45), hk.mul(0.15).add(0.85)),
      );
      const k = select(
        isKind("office"),
        hk.mul(0.38).add(0.62),
        select(
          isKind("home"),
          homeK,
          select(
            isKind("shop"),
            fShopK.add(hk.sub(0.5).mul(0.12)),
            select(
              isKind("works"),
              hk.mul(0.2).add(0.8),
              select(isKind("station"), hk.mul(0.25).add(0.65), hk.mul(0.8).add(0.15)),
            ),
          ),
        ),
      );
      const kMean = byIndex(kind, USE_K_MEAN);
      // Linear radiance before exposure: above 1 so the bloom picks up lit windows, shops brightest.
      const power = byIndex(kind, USE_POWER);
      // A station's concourse: a whole storey of glass along the plaza, a little under a shop's window
      // (at a shop's 3.6 it was one white band at night, 2026-12-20).
      const lamp = lampColour(mix(k, kMean, fFar))
        .mul(power)
        .mul(select(station.concourse, float(STATION_CONCOURSE_LAMP), float(1)))
        .mul(mix(hb.mul(0.8).add(0.6), 1, fFar));
      // A few homes are lit only by a television: blue, cutting between shots a few times a second.
      const isTv = isKind("home").and(hc.lessThan(0.07)).and(fFar.lessThan(0.5));
      const tvCut = hash12(vec2(floor(facadeUniforms.uTime.mul(2.7).add(hb.mul(50))), hc.mul(113)));
      fLamp.assign(select(isTv, vec3(0.42, 0.58, 1.0).mul(tvCut.mul(0.55).add(0.35)), lamp));

      // Blinds and curtains lowered on some windows: they glow flat, without the room behind.
      const officeBlind = select(
        hc.greaterThan(mix(0.54, 0.86, finish.pattern.w)),
        fract(hc.mul(7)).mul(0.5).add(0.31),
        float(2),
      );
      const homeBlind = select(
        hc.greaterThan(0.62),
        float(0),
        select(hc.greaterThan(0.4), fract(hc.mul(11)).mul(0.5).add(0.35), float(2)),
      );
      const mixedBlind = select(hc.greaterThan(0.75), float(0), float(2));
      const blindLine = select(
        isKind("office"),
        officeBlind,
        select(isKind("home"), homeBlind, select(isKind("mixed"), mixedBlind, float(2))),
      );
      const lowered = step(blindLine, fCellUv.y);
      fClear.mulAssign(lowered.oneMinus());
      const cloth = select(
        isKind("home"),
        mix(vec3(1.0, 0.8, 0.58), vec3(0.95, 0.95, 0.95), step(0.85, hc)),
        vec3(0.9, 0.9, 0.9),
      );
      const slats = select(isKind("office"), blindSlats(cellF.y, fw.y, finish), float(1));
      if (detailedWalls) {
        // A daytime blind shows through the same glass that transmits its glow at night.
        const draw = select(
          standard.and(isKind("office")),
          lowered.mul(fWindow).mul(fFar.oneMinus()),
          float(0),
        );
        const clothDay = mix(vec3(0.29, 0.32, 0.34), vec3(0.39, 0.345, 0.27), finish.pattern.w);
        wallRgb.assign(mix(wallRgb, clothDay.mul(slats), draw.mul(0.56)));
      }
      // Brighter towards the lamps at the top; drawn blinds keep their slats from the texture.
      const drawnSlats = mix(float(1), smoothstep(0.16, 0.5, luma).mul(0.6).add(0.55), baked);
      fBlindGlow.assign(
        fLamp.mul(0.5).mul(cloth).mul(slats).mul(drawnSlats).mul(fCellUv.y.mul(0.5).add(0.65)),
      );
      fGlow.assign(mix(fBlindGlow, fLamp.mul(0.4), fClear));
    } else {
      const flatLit = step(0.6, hash12(cell.add(vec2(layer.mul(17), tint.mul(97)))));
      fLit.assign(select(isLitBand, fShopOpen, select(isPlazaFloor, float(1), flatLit)));
    }

    const roof = mix(vec3(...ROOF_DARK), vec3(...ROOF_LIGHT), tint);
    const isWall = fWall.greaterThan(0.5);
    // The building's brightness tint on its walls (not on its shops' glass, shutters and signs).
    // A station's panels carry the tint already (stationFront).
    const tinted = select(isBand.or(isStationWall), float(1), tint.mul(0.24).add(0.88));
    // The sky-line pass uses the raw coverage in the smallest mip, not the sharp near mask.
    const coverage = mix(fWindow, tex.a, smoothstep(0.08, 0.34, max(fw.x, fw.y)));
    const finished = select(standard, finishColour(wallRgb, coverage, finish), wallRgb);
    const built = select(isWall, finished.mul(tinted), roof).toVar();
    const colour = (
      QUALITY.isMobile ? built : mix(aged(built, tint, layer, isBand, isStationWall), built, fWindow)
    ).toVar();
    // Clear glass is dark by day (the room behind); its brightness comes from the reflection.
    colour.mulAssign(fWindow.mul(fClear).mul(0.45).oneMinus());

    // Ground contact: less sky and bounce light near the street (≈2.5 m) and down the street
    // canyon, plus splash grime. Why not SSAO: it needs a depth pre-pass over the whole scene.
    const h = aFacade.y;
    const contact = mix(0.35, 1, smoothstep(0, 2.6, h)).mul(mix(0.8, 1, smoothstep(0, 30, h)));
    // Less on a shop front: its glass and shutters face the lit street (the full 65 % made them mud).
    const shopContact = select(isLitBand, max(contact, 0.75), contact);
    fAO.assign(select(isWall, shopContact, float(1)));
    // The street lamps' light on the wall, brightest at its foot; more on a shop front while the
    // shops are open (the hour's share: the unit's own state is only known on its first storey).
    // Roofs: none (the lamps are cut-off, below most roofs). Added after the contact shadow
    // (FacadeLightingModel), which dims the sky's light, not the street's. Round a station, its
    // plaza's light on the ground floor where that is brighter (stationLight.ts).
    const shopsOpen = select(hasShopFront, litShareNode.element(int(SHOP)), float(0));
    fSpill.assign(select(isWall, wallNightLuxNode(h, shopsOpen), float(0)));
    colour.mulAssign(select(isWall, mix(0.82, 1, smoothstep(0, 1, h)), float(1)));

    // Rain streaks: water runs off each sill in 25 cm columns for 0.5–2 m; faint stains when dry.
    const sillsUp = cellF.y.sub(0.19);
    const below = fract(sillsUp).oneMinus();
    const colF = along.mul(4);
    const hs = hash12(
      vec2(mod(floor(colF), BAYS_PER_PERIOD * 4), floor(sillsUp).add(face.mul(13)).add(tint.mul(41))),
    ).toVar();
    const streakLen = fract(hs.mul(7.31)).mul(0.45).add(0.15);
    const lane = smoothstep(0.15, 0.6, abs(fract(colF).mul(2).sub(1)).oneMinus());
    fStreak.assign(
      fWall
        .mul(fWindow.oneMinus())
        .mul(step(0.55, hs))
        .mul(lane)
        .mul(clamp(below.div(streakLen).oneMinus(), 0, 1)),
    );
    // Wet: concrete, tile and brick darken (water fills the pores); metal panels much less.
    const porous = select(layer.equal(S.metal_panel), float(0.4), float(1));
    const wet = facadeUniforms.uWet.mul(fWindow.oneMinus()).mul(porous);
    colour.mulAssign(
      float(1)
        .sub(wet.mul(fStreak.mul(0.25).add(0.32)))
        .sub(fStreak.mul(0.08)),
    );
    return vec4(colour, 1);
  })();
}

// Wet walls are glossier; glass is smooth; curtain walls are coated (mirror-like, tinted).
const facadeRoughness = mix(
  mix(mix(fFinish.x, 0.29, fTrim), 0.32, facadeUniforms.uWet.mul(fWall).mul(fStreak.mul(0.45).add(0.55))),
  fFinish.z,
  fWindow,
);
const facadeMetalness = mix(mix(fFinish.y, 0.78, fTrim), fFinish.w, fWindow);

/**
 * Curtain-wall panes are each tilted a little (as real ones are), which breaks the reflection up.
 * Read in the normal stage, where normalView is the geometry's normal (in view space).
 */
const facadeNormal = Fn(() => {
  const isPane = fWindow.mul(fCurtain).greaterThan(0.5);
  const tilt = vec2(hash12(fPane.add(0.37)), hash12(fPane.add(vec2(5.1, 2.9)))).sub(0.5);
  const across = normalize(cameraViewMatrix.mul(vec4(fTangent, 0)).xyz);
  const up = normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz);
  const tilted = normalize(normalView.add(across.mul(tilt.x).add(up.mul(tilt.y)).mul(0.035)));
  return select(isPane, tilted, detailedWalls ? fRelief : normalView);
})();

/** Share of an open shop's night glow that shows through its window by day (also the Mac's shop fronts). */
export const SHOP_DAY_SHOWN = 0.12;

/**
 * Lit windows: the room behind near the camera, the flat glow further away, less what the glass
 * reflects (Fresnel). Lights are on by day too, but only nearby rooms show against daylight.
 */
function emission(mode: WindowsMode): Node<"vec3"> {
  const night = facadeUniforms.uNight;
  const signs = fSign.mul(night);
  if (mode === "flat") {
    const [r, g, b] = FLAT_WINDOWS.colour;
    return vec3(r, g, b).mul(fWindow).mul(fLit).mul(night).mul(FLAT_WINDOWS.gain).add(signs);
  }
  return Fn(() => {
    const nv = clamp(dot(normalView, positionViewDirection), 0, 1);
    const f0 = select(fCurtain.greaterThan(0.5), float(0.2), float(0.04));
    const fresnel = f0.add(f0.oneMinus().mul(pow(nv.oneMinus(), 5)));
    const glow = fGlow.toVar();
    let near: Node<"float"> = float(0);
    if (mode === "rooms") {
      const eye = positionWorld.sub(cameraPosition).toVar();
      const dist = length(eye).toVar();
      const nearby = smoothstep(70, 140, dist).oneMinus().mul(fFar.oneMinus()).toVar();
      near = nearby;
      const isRoom = nearby
        .greaterThan(0)
        .and(fLit.greaterThan(0))
        .and(fWindow.greaterThan(0))
        .and(fClear.greaterThan(0));
      // How: a real branch, so windows without a room skip the box; nothing in it takes derivatives.
      If(isRoom, () => {
        const e = eye.div(dist);
        const size = vec2(fRoomCells.mul(TILE_W / 4), fRoomDepth);
        const ray = vec3(
          dot(e, fTangent).div(size.x),
          e.y.div(TILE_H / 4),
          max(dot(e, normalWorldGeometry).negate(), 0.05).div(size.y),
        );
        const room = interior(vec2(fRoomX, fCellUv.y), ray, fRoomSeed, fRoomKind, size).mul(fLamp);
        glow.assign(mix(glow, mix(fBlindGlow, room, fClear), nearby));
      });
    }
    // By day an open shop's lit inside still shows through its window (offices' only near by).
    const dayShown = max(near.mul(0.08), fShop.mul(SHOP_DAY_SHOWN));
    const shown = night.add(night.oneMinus().mul(dayShown));
    return glow.mul(fWindow).mul(fLit).mul(shown).mul(fresnel.oneMinus()).add(signs);
  })();
}

type FacadeNodes = Pick<
  MeshStandardNodeMaterial,
  "colorNode" | "roughnessNode" | "metalnessNode" | "normalNode" | "emissiveNode"
>;
const graphs = new Map<WindowsMode, FacadeNodes>();

/** The node graph for a 夜の窓 setting, built once and shared by every façade material. */
function facadeNodes(mode: WindowsMode): FacadeNodes {
  let nodes = graphs.get(mode);
  if (nodes) return nodes;
  nodes = {
    colorNode: surface(mode !== "flat"),
    roughnessNode: facadeRoughness,
    metalnessNode: facadeMetalness,
    normalNode: facadeNormal,
    emissiveNode: emission(mode),
  };
  graphs.set(mode, nodes);
  return nodes;
}

/** Ground contact darkens the sky and bounce light (not the sun); then the street lamps' spill. */
class FacadeLightingModel extends PhysicalLightingModel {
  override ambientOcclusion(builder: NodeBuilder): void {
    super.ambientOcclusion(builder);
    const light = (builder.context as { reflectedLight: ReflectedLight }).reflectedLight;
    light.indirectDiffuse.mulAssign(fAO);
    light.indirectSpecular.mulAssign(mix(1, fAO, 0.6));
    light.indirectDiffuse.addAssign(lampSpill(fSpill));
  }
}
type ReflectedLight = Record<"indirectDiffuse" | "indirectSpecular", Node<"vec3">>;

/** A PLATEAU wall: the façade nodes for the current 夜の窓 and the ground-contact lighting. */
class FacadeMaterial extends MeshStandardNodeMaterial {
  windows: WindowsMode;

  constructor(windows: WindowsMode) {
    super({ color: 0xffffff, roughness: 0.85, metalness: 0.05 });
    this.windows = windows;
    Object.assign(this, facadeNodes(windows));
  }

  /** Switches the node graph (rebuilt on the next draw; one shared pipeline per setting). */
  setWindows(windows: WindowsMode): void {
    const isSame = windows === this.windows;
    if (isSame) return;
    this.windows = windows;
    Object.assign(this, facadeNodes(windows));
    this.needsUpdate = true;
  }

  override setupLightingModel(): PhysicalLightingModel {
    return new FacadeLightingModel();
  }

  override customProgramCacheKey(): string {
    return `${super.customProgramCacheKey()}:plateau-facade-${this.windows}`;
  }
}

/** Live façade materials, switched when 夜の窓 changes. */
const materials = new Set<FacadeMaterial>();
GRAPHICS.onChange((settings) => {
  for (const material of materials) material.setWindows(settings.windows);
});

/** A new façade material for a PLATEAU tile mesh (one per mesh; they share their pipelines). */
export function facadeMaterial(): MeshStandardNodeMaterial {
  const material = new FacadeMaterial(GRAPHICS.settings.windows);
  materials.add(material);
  material.addEventListener("dispose", () => materials.delete(material));
  return material;
}

// ---------- the far skyline's façade ----------

/**
 * How much deeper (as a share of the distance) the far skyline draws than it is: a building the
 * streamed tiles also hold is the same triangles in both, and the near copy, with its windows and
 * rooms, must win the depth test. Along the eye's ray, so nothing moves on the screen: 0.1 % is
 * 1 m at 1 km and 10 m at 10 km, far less than the gaps between towers.
 */
export const FAR_DEPTH_PUSH = 1.001;
/** Metres per storey on the far skyline (the façade's 3.5 m storeys). */
const FAR_STOREY = TILE_H / 4;
let farMaterial: MeshStandardNodeMaterial | null = null;

/**
 * The façade's simplified form for the far skyline (buildings.ts, PLATEAU's coarse tiles beyond the
 * streamed ones): no texture lookups per window, no rooms, no rain. Each wall takes its style's
 * average colour and window share from the last mip of the façade textures; at night each storey is
 * lit or not by the hour's share for the style's use (litShare, the same table and per-building
 * spread as near), averaged once storeys are under a pixel. One material for every far tile.
 */
export function farFacadeMaterial(): MeshStandardNodeMaterial {
  if (farMaterial) return farMaterial;
  const m = new MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0.05 });
  m.name = "far-facade";
  const code = floor(aFacade.x);
  const layer = mod(code, FACADE_USE_BITS);
  const useCode = mod(floor(code.div(FACADE_USE_BITS)), FACADE_USE_BITS);
  const kind = select(useCode.lessThan(0.5), byIndex(layer, USE_INDEX), useCode.sub(1));
  const tint = fract(aFacade.x);
  const isWall = step(0.6, abs(normalWorldGeometry.y)).oneMinus();
  // How: the smallest mip of the style's tile is its average (colour, and the window mask in A).
  const mean = facadeTexture().sample(vec2(0.5, 0.5)).level(float(12)).depth(layer);
  const roof = mix(vec3(...ROOF_DARK), vec3(...ROOF_LIGHT), tint);
  // A station building: the near walls' mean (stationFront's far colour at the middle glass share).
  const isStation = step(abs(kind.sub(STATION)), 0.5);
  const stationShare = (STATION_GLASS_SHARE[0] + STATION_GLASS_SHARE[1]) * 0.5 * 0.85;
  const stationMean = mix(
    linear(STATION_PANEL).mul(tint.mul(0.16).add(0.92)),
    linear(STATION_GLASS),
    stationShare,
  );
  const finished = finishColour(mean.rgb, mean.a, finish);
  const wallMean = mix(finished.mul(tint.mul(0.24).add(0.88)), stationMean, isStation);
  const windowShare = mix(mean.a, float(stationShare), isStation);
  m.colorNode = mix(roof, wallMean, isWall);
  const storey = aFacade.y.div(FAR_STOREY);
  const building = hash12(vec2(tint.mul(531), layer.add(7)));
  const share = clamp(litShareOf(kind).mul(building.add(FAR_WINDOWS.spread)), 0, FAR_WINDOWS.most);
  const pick = hash12(vec2(floor(storey).add(0.5), tint.mul(313)));
  // Storeys under a pixel: the share itself (no sparkle on towers 10 km off).
  const isFar = smoothstep(FAR_WINDOWS.fadeFrom, FAR_WINDOWS.fadeTo, fwidth(storey));
  const lit = mix(step(pick, share), share, isFar);
  const lamp = lampColour(byIndex(kind, USE_K_MEAN)).mul(byIndex(kind, USE_POWER));
  // A shop front's first storey: the shops' share of the hour, through glass on most of it (the
  // near façade's show windows are 2.4 m of a 3.5 m storey).
  // Not once storeys are under a pixel (the row would shimmer): the windows' average then.
  const hasShopFront = step(FACADE_SHOP_BIT - 0.5, code);
  // Round a station's plaza every ground storey, lit through the evening (as near).
  const isPlazaFloor = step(PLAZA_FLOOR_LIT_LUX, plazaLuxNode()).mul(step(1e-6, lampLight.x));
  const isShopStorey = max(hasShopFront, isPlazaFloor)
    .mul(step(storey, 1))
    // Not on the skirt under a lowered base (y < 0, buildingFeet.ts).
    .mul(step(0, storey))
    .mul(isFar.oneMinus());
  const shops = lampColour(float(0.7))
    .mul(3.6)
    .mul(max(litShareNode.element(int(SHOP)), isPlazaFloor))
    .mul(0.6);
  // As the near façade's far glow: 0.4 of the lamp through clear glass, on the window share.
  const windows = mix(lamp.mul(windowShare).mul(lit), shops, isShopStorey);
  // The street lamps' light on the walls' feet, as near (nightSpill.ts): an emission of the lit
  // albedo, as the far skyline has no lighting model of its own (diffuse is declared before it).
  const shopsOpen = step(FACADE_SHOP_BIT - 0.5, code).mul(litShareNode.element(int(SHOP)));
  const spill = lampSpill(wallNightLuxNode(aFacade.y, shopsOpen)).mul(isWall);
  m.emissiveNode = windows.mul(FAR_WINDOWS.glass).mul(isWall).mul(facadeUniforms.uNight).add(spill);
  m.vertexNode = cameraProjectionMatrix.mul(
    vec4(modelViewMatrix.mul(vec4(positionLocal, 1)).xyz.mul(FAR_DEPTH_PUSH), 1),
  );
  farMaterial = m;
  return m;
}
