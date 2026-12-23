import type { MessageKey } from "./i18n";

/**
 * 画質: each graphics feature on its own setting, and the 最高 / 高 / 中 / 低 presets that set them
 * all. Remembered in this browser; phones start on 低, computers on 高. Most settings take effect
 * at once (the renderer, the shaders and the passes read them every frame or on change); the
 * ones that size what is loaded (view distance, traffic, anti-aliasing) and シェーダーの事前作成
 * (whether the loading screen builds the pipelines) on the next load.
 */
export type GraphicsPreset = "ultra" | "high" | "medium" | "low";

export type GraphicsSettings = {
  preset: GraphicsPreset | "custom";
  /** Pixel ratio cap (×devicePixelRatio, never above it). */
  resolution: "0.75" | "1" | "1.5" | "2";
  /** The sun's shadow map size, "off" for none. */
  shadows: "off" | "1024" | "2048" | "4096";
  motionBlur: "off" | "light" | "strong";
  /** Glow around bright lights (lamps, lit windows, signals, the low sun). */
  bloom: "off" | "low" | "high";
  /** The sun's ghosts, halo and starburst when it is seen (and the lamps' ghosts at night). */
  lensFlare: "off" | "on";
  /** フィルムの質感: colour fringes, darker corners, grain and the red glow round bright lights (render/lens.ts). */
  film: "off" | "on";
  /** 隙間の陰: the skylight kept off under cars, along walls, between things (contactShade.ts). */
  contactShade: "off" | "low" | "high";
  /** 照り返し: less sky between buildings, and the light of sunny walls and roads in the shade (streetBounce.ts). */
  streetBounce: "off" | "on";
  /** 明るさの自動調整: the exposure follows how bright the street in the picture is, by day (autoExposure.ts). */
  autoExposure: "off" | "on";
  /** Shafts of sunlight between the buildings, lamps glowing in the haze and rain (streetAir.ts). */
  streetAir: "off" | "low" | "high";
  /** 色調整: on = the AgX tone map and its colour table, off = ACES alone (render/toneMap.ts). */
  grading: "off" | "on";
  /** 街の映り込み: the street itself in wet roads, glass and paint, where the picture shows it (streetMirror.ts). */
  streetMirror: "off" | "low" | "high";
  /** The sky in reflections (car paint, glass, wet roads): off = a fixed studio light. */
  reflections: "off" | "low" | "high";
  /** Night windows: one flat colour, lit with variety, or rooms behind them (interior mapping). */
  windows: "flat" | "lit" | "rooms";
  /** 遠くの車の光 at night (farLights.ts): out to 8 km, to 3.5 km, or none. */
  farLights: "full" | "simple" | "off";
  /** Wet roads in rain: off, darker and glossy, or with puddles and ripples. */
  wetRoads: "off" | "simple" | "full";
  /** Pools of light from the nearest street lights. */
  streetLights: "0" | "8" | "16" | "32";
  /** 路肩の自販機・止めた自転車・駐車車両 (kerbside.ts): drawn far, only near by, or none. */
  kerbside: "full" | "simple" | "off";
  /**
   * 電柱と電線: full = every wire and the house 引込線, drawn far; simple = fewer wires, nearer
   * (the poles themselves and their colliders stay: what the car can hit does not change).
   */
  utilityPoles: "full" | "simple";
  /** 袖看板 (the lit signs standing out from shops' walls): drawn far, only near by, or none. */
  signboards: "full" | "simple" | "off";
  /** Drops running on the windscreen (driver's seat). */
  rainGlass: "off" | "on";
  /** 街路樹 (streetTrees.ts): drawn far with shadows, only near by, or none (their trunks are not solid then). */
  streetTrees: "full" | "simple" | "off";
  /** How far the ground, imagery and buildings are loaded. */
  viewDistance: "near" | "medium" | "far";
  /** 屋上の設備 (塔屋, 室外機, 給水タンク …): drawn far, only near by and without 手すり, or none. */
  rooftops: "full" | "simple" | "off";
  /** Cars on the roads and people on the pavements. */
  traffic: "few" | "normal" | "many";
  antialias: "off" | "on";
  /**
   * シェーダーの事前作成: on = the loading screen waits while main.ts's precompile builds the
   * pipelines of the town, the traffic, the driver's seat, the passes and the witnesses; off = play
   * starts without it, and each material's pipeline is built in the frame it is first drawn.
   */
  shaderPrebuild: "on" | "off";
};

export type GraphicsKey = Exclude<keyof GraphicsSettings, "preset">;
/**
 * The items the presets leave alone: シェーダーの事前作成 is not a quality level (a wait the player
 * would rather skip), so a preset keeps it.
 */
export type NonPresetKey = "shaderPrebuild";
/** The items the presets set. */
export type PresetKey = Exclude<GraphicsKey, NonPresetKey>;

/**
 * シェーダーの事前作成 for a fresh browser, computer and phone alike: build first, as the game always
 * did. One constant, so the default can be changed once the two are measured against each other.
 */
export const SHADER_PREBUILD_DEFAULT: GraphicsSettings["shaderPrebuild"] = "on";

/** Labels are i18n keys (src/i18n/ja.ts): the panel shows them in the language in force. */
type Option = { value: string; label: MessageKey };
export type GraphicsItem = {
  key: GraphicsKey;
  label: MessageKey;
  options: Option[];
  onReload?: boolean;
  /** false: not part of the presets (choosing a preset keeps it, changing it keeps the preset). */
  inPreset?: false;
};

/** The 設定 screen's rows, in order. */
export const GRAPHICS_ITEMS: GraphicsItem[] = [
  {
    key: "resolution",
    label: "graphics.resolution",
    options: [
      { value: "2", label: "graphics.resolution2" },
      { value: "1.5", label: "graphics.resolution15" },
      { value: "1", label: "graphics.resolution1" },
      { value: "0.75", label: "graphics.resolution075" },
    ],
  },
  {
    key: "shadows",
    label: "graphics.shadows",
    options: [
      { value: "4096", label: "graphics.ultra" },
      { value: "2048", label: "graphics.high" },
      { value: "1024", label: "graphics.medium" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "streetMirror",
    label: "graphics.streetMirror",
    options: [
      { value: "high", label: "graphics.high" },
      { value: "low", label: "graphics.low" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "reflections",
    label: "graphics.reflections",
    options: [
      { value: "high", label: "graphics.high" },
      { value: "low", label: "graphics.low" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "contactShade",
    label: "graphics.contactShade",
    options: [
      { value: "high", label: "graphics.high" },
      { value: "low", label: "graphics.low" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "streetBounce",
    label: "graphics.streetBounce",
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "autoExposure",
    label: "graphics.autoExposure",
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "streetAir",
    label: "graphics.streetAir",
    options: [
      { value: "high", label: "graphics.high" },
      { value: "low", label: "graphics.low" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "bloom",
    label: "graphics.bloom",
    options: [
      { value: "high", label: "graphics.high" },
      { value: "low", label: "graphics.low" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "lensFlare",
    label: "graphics.lensFlare",
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "film",
    label: "graphics.film",
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "grading",
    label: "graphics.grading",
    onReload: true,
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "motionBlur",
    label: "graphics.motionBlur",
    options: [
      { value: "strong", label: "graphics.strong" },
      { value: "light", label: "graphics.weak" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "windows",
    label: "graphics.windows",
    options: [
      { value: "rooms", label: "graphics.windowsRooms" },
      { value: "lit", label: "graphics.windowsLit" },
      { value: "flat", label: "graphics.windowsFlat" },
    ],
  },
  {
    key: "farLights",
    label: "graphics.farLights",
    options: [
      { value: "full", label: "graphics.far" },
      { value: "simple", label: "graphics.near" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "wetRoads",
    label: "graphics.wetRoads",
    options: [
      { value: "full", label: "graphics.wetRoadsFull" },
      { value: "simple", label: "graphics.wetRoadsSimple" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "streetLights",
    label: "graphics.streetLights",
    options: [
      { value: "32", label: "graphics.many" },
      { value: "16", label: "graphics.medium" },
      { value: "8", label: "graphics.few" },
      { value: "0", label: "graphics.off" },
    ],
  },
  {
    key: "kerbside",
    label: "graphics.kerbside",
    options: [
      { value: "full", label: "graphics.far" },
      { value: "simple", label: "graphics.near" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "utilityPoles",
    label: "graphics.utilityPoles",
    options: [
      { value: "full", label: "graphics.utilityPolesFull" },
      { value: "simple", label: "graphics.utilityPolesSimple" },
    ],
  },
  {
    key: "signboards",
    label: "graphics.signboards",
    options: [
      { value: "full", label: "graphics.far" },
      { value: "simple", label: "graphics.near" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "rainGlass",
    label: "graphics.rainGlass",
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "streetTrees",
    label: "graphics.streetTrees",
    options: [
      { value: "full", label: "graphics.far" },
      { value: "simple", label: "graphics.near" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "viewDistance",
    label: "graphics.viewDistance",
    onReload: true,
    options: [
      { value: "far", label: "graphics.far" },
      { value: "medium", label: "graphics.medium" },
      { value: "near", label: "graphics.near" },
    ],
  },
  {
    key: "rooftops",
    label: "graphics.rooftops",
    options: [
      { value: "full", label: "graphics.far" },
      { value: "simple", label: "graphics.near" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "traffic",
    label: "graphics.traffic",
    onReload: true,
    options: [
      { value: "many", label: "graphics.many" },
      { value: "normal", label: "graphics.normal" },
      { value: "few", label: "graphics.few" },
    ],
  },
  {
    key: "antialias",
    label: "graphics.antialias",
    onReload: true,
    options: [
      { value: "on", label: "graphics.on" },
      { value: "off", label: "graphics.off" },
    ],
  },
  {
    key: "shaderPrebuild",
    label: "graphics.shaderPrebuild",
    onReload: true,
    inPreset: false,
    options: [
      { value: "on", label: "graphics.shaderPrebuildOn" },
      { value: "off", label: "graphics.shaderPrebuildOff" },
    ],
  },
];

/** The rows the presets set. */
export const PRESET_ITEMS = GRAPHICS_ITEMS.filter(
  (i): i is GraphicsItem & { key: PresetKey } => i.inPreset !== false,
);

export const PRESET_LABEL: Record<GraphicsPreset | "custom", MessageKey> = {
  ultra: "graphics.ultra",
  high: "graphics.high",
  medium: "graphics.medium",
  low: "graphics.low",
  custom: "graphics.custom",
};

/** 高 is the computer's default: what the game drew before the presets, plus the new effects. */
export const PRESETS: Record<GraphicsPreset, Pick<GraphicsSettings, PresetKey>> = {
  ultra: {
    resolution: "2",
    shadows: "4096",
    motionBlur: "light",
    bloom: "high",
    contactShade: "high",
    streetBounce: "on",
    autoExposure: "on",
    streetAir: "high",
    lensFlare: "on",
    film: "on",
    grading: "on",
    streetMirror: "high",
    reflections: "high",
    windows: "rooms",
    farLights: "full",
    wetRoads: "full",
    kerbside: "full",
    streetLights: "32",
    utilityPoles: "full",
    signboards: "full",
    rainGlass: "on",
    streetTrees: "full",
    viewDistance: "far",
    traffic: "many",
    rooftops: "full",
    antialias: "on",
  },
  high: {
    resolution: "1.5",
    shadows: "2048",
    motionBlur: "light",
    bloom: "high",
    contactShade: "high",
    streetBounce: "on",
    autoExposure: "on",
    streetAir: "high",
    lensFlare: "on",
    film: "on",
    grading: "on",
    streetMirror: "low",
    reflections: "high",
    windows: "rooms",
    farLights: "full",
    wetRoads: "full",
    kerbside: "full",
    streetLights: "16",
    utilityPoles: "full",
    signboards: "full",
    rainGlass: "on",
    streetTrees: "full",
    viewDistance: "medium",
    traffic: "normal",
    rooftops: "full",
    antialias: "on",
  },
  medium: {
    resolution: "1",
    shadows: "1024",
    motionBlur: "light",
    bloom: "low",
    contactShade: "low",
    streetBounce: "off",
    autoExposure: "on",
    streetAir: "low",
    lensFlare: "off",
    film: "on",
    grading: "on",
    streetMirror: "off",
    reflections: "low",
    windows: "lit",
    farLights: "full",
    wetRoads: "simple",
    kerbside: "full",
    streetLights: "8",
    utilityPoles: "full",
    signboards: "full",
    rainGlass: "on",
    streetTrees: "full",
    viewDistance: "medium",
    traffic: "normal",
    rooftops: "full",
    antialias: "on",
  },
  low: {
    resolution: "0.75",
    shadows: "off",
    motionBlur: "off",
    bloom: "off",
    contactShade: "off",
    streetBounce: "off",
    autoExposure: "off",
    streetAir: "off",
    lensFlare: "off",
    film: "off",
    grading: "off",
    streetMirror: "off",
    reflections: "off",
    windows: "flat",
    farLights: "simple",
    wetRoads: "simple",
    kerbside: "simple",
    streetLights: "0",
    utilityPoles: "simple",
    signboards: "simple",
    rainGlass: "off",
    streetTrees: "simple",
    viewDistance: "near",
    traffic: "few",
    rooftops: "simple",
    antialias: "off",
  },
};

const STORE_KEY = "tod.graphics";

/** What the presets leave alone, as a fresh browser has it. */
export const NON_PRESET: Pick<GraphicsSettings, NonPresetKey> = {
  shaderPrebuild: SHADER_PREBUILD_DEFAULT,
};

/**
 * The items outside the presets as they are in `s`, every key of NON_PRESET.
 * Why not name them here one by one (as an earlier version did): a second item outside the
 * presets was then reset by every preset until someone remembered this line.
 */
function nonPresetOf(s: GraphicsSettings): Pick<GraphicsSettings, NonPresetKey> {
  const keys = Object.keys(NON_PRESET) as NonPresetKey[];
  return Object.fromEntries(keys.map((k) => [k, s[k]])) as Pick<GraphicsSettings, NonPresetKey>;
}

/**
 * A fresh browser's settings: 最高 on a desktop (the game is made to be seen that way, and the title
 * screen's 画質 is one click away), 低 on a phone, whose mid-range GPU would not keep up.
 */
export function defaultGraphics(isMobile: boolean): GraphicsSettings {
  const preset: GraphicsPreset = isMobile ? "low" : "ultra";
  return { preset, ...NON_PRESET, ...PRESETS[preset] };
}

/** The settings with a preset applied; the items outside the presets stay as they were in `from`. */
export function withPreset(preset: GraphicsPreset, from?: GraphicsSettings): GraphicsSettings {
  const kept = from ? nonPresetOf(from) : NON_PRESET;
  return { preset, ...kept, ...PRESETS[preset] };
}

/** One item changed: the preset becomes the one it now matches, or カスタム. */
export function withItem(s: GraphicsSettings, key: GraphicsKey, value: string): GraphicsSettings {
  const item = GRAPHICS_ITEMS.find((i) => i.key === key);
  const isKnown = item?.options.some((o) => o.value === value) ?? false;
  if (!isKnown) return s;
  const next = { ...s, [key]: value } as GraphicsSettings;
  return { ...next, preset: matchingPreset(next) };
}

/**
 * Whether going from `loaded` to `now` changed an item that only takes effect on the next load (the
 * 設定 screen then offers 再読み込み, the title's preset reloads at once).
 */
export function needsReload(loaded: GraphicsSettings, now: GraphicsSettings): boolean {
  return GRAPHICS_ITEMS.some((i) => i.onReload === true && now[i.key] !== loaded[i.key]);
}

function matchingPreset(s: GraphicsSettings): GraphicsPreset | "custom" {
  const names = Object.keys(PRESETS) as GraphicsPreset[];
  const match = names.find((p) => PRESET_ITEMS.every((i) => PRESETS[p][i.key] === s[i.key]));
  return match ?? "custom";
}

/** Stored settings, each item checked against its options (anything unknown: the default's). */
export function parseGraphics(raw: unknown, isMobile: boolean): GraphicsSettings {
  const base = defaultGraphics(isMobile);
  if (typeof raw !== "object" || raw === null) return base;
  // An item added since these were stored takes the stored preset's value: from the default, a computer
  // on 低 would get a new item at 最高's, and its preset would read カスタム.
  const preset = (raw as Record<string, unknown>).preset;
  const isPreset = typeof preset === "string" && Object.hasOwn(PRESETS, preset);
  let s = isPreset ? withPreset(preset as GraphicsPreset, base) : base;
  for (const item of GRAPHICS_ITEMS) {
    const value = (raw as Record<string, unknown>)[item.key];
    if (typeof value === "string") s = withItem(s, item.key, value);
  }
  return s;
}

export function loadGraphics(isMobile: boolean): GraphicsSettings {
  try {
    return parseGraphics(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"), isMobile);
  } catch {
    // Storage blocked (private window, previews): the defaults.
    return defaultGraphics(isMobile);
  }
}

export function saveGraphics(s: GraphicsSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    // Not remembered when storage is blocked; the choice still applies now.
  }
}

/**
 * The settings in force, for everything that draws: read `settings` each frame or listen with
 * `onChange`. One instance (`GRAPHICS` in device.ts).
 */
export class Graphics {
  private listeners: Array<(s: GraphicsSettings) => void> = [];

  constructor(public settings: GraphicsSettings) {}

  onChange(fn: (s: GraphicsSettings) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  set(next: GraphicsSettings): void {
    this.settings = next;
    saveGraphics(next);
    for (const l of this.listeners) l(next);
  }
}
