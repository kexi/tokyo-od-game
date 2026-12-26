/**
 * The light of Tokyo's sky as a function of the sun's elevation and the cloud: direct sun, skylight,
 * the city's glow at night, the haze colour, exposure. Pure numbers (no renderer), so the curves are
 * tested on their own (tests/skyLight.test.ts) and Environment only copies them into lights.
 *
 * Colours are linear RGB radiances (what Color.setRGB takes). The clear sky itself and the sunlit
 * haze are not here: airModel.ts computes them from the air, and skyShown() says how bright they are
 * shown.
 */
export type Rgb = { r: number; g: number; b: number };

export type LightBalance = {
  /** Direct sunlight: tint (max channel 1) and DirectionalLight intensity; 0 once the sun has set. */
  sunColor: Rgb;
  sunIntensity: number;
  /** Moonlight (a fixed high direction) fading in after dusk. */
  moonIntensity: number;
  /** HemisphereLight: the sky's and the ground's colour and its intensity. */
  hemiSky: Rgb;
  hemiGround: Rgb;
  hemiIntensity: number;
  /** scene.environmentIntensity for the sky's own environment map. */
  envIntensity: number;
  exposure: number;
  /**
   * The haze's light that is not the clear sky's (linear radiance): the city's glow at night, the
   * rain's grey. airModel.ts airlight is added to it.
   */
  fog: Rgb;
  /** Night: the city's light scattered back by the air, radiance at the horizon (linear). */
  glow: Rgb;
  /** Stars, 0–1: clear nights only. */
  stars: number;
  /** Rain: radiance of the cloud deck at the zenith (linear). */
  deck: Rgb;
  /** Environment map: tint of the ground and the blocks, times the horizon's own brightness. */
  ground: Rgb;
  /** Environment map: the ground's own radiance under the clear sun, on top of that (in the map's units). */
  sunlitGround: Rgb;
};

const DEG = Math.PI / 180;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** GLSL smoothstep. */
export const smoothstep = (x: number, edge0: number, edge1: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => ({
  r: mix(a.r, b.r, t),
  g: mix(a.g, b.g, t),
  b: mix(a.b, b.b, t),
});
const scale = (c: Rgb, k: number): Rgb => ({ r: c.r * k, g: c.g * k, b: c.b * k });

/** sRGB transfer function, one channel (display → linear). */
export const srgbToLinear = (v: number): number =>
  v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);

/** A 0xRRGGBB sRGB colour in linear RGB, as `new Color(hex)` stores it. */
export const hex = (h: number): Rgb => ({
  r: srgbToLinear(((h >> 16) & 255) / 255),
  g: srgbToLinear(((h >> 8) & 255) / 255),
  b: srgbToLinear((h & 255) / 255),
});

/** 1 at deep night, 0 in full daylight, smooth through civil twilight (sun +2° … −8°). */
export const nightFactorAt = (elevation: number): number => smoothstep(-elevation, -2, 8);

/**
 * How dark (nightFactorAt) it is when a car's automatic lamps come on: the sun about 1.3° below
 * the horizon. Rain turns them on at any hour. The Mac app reads this value (native/SkyRules.cmake).
 */
export const LAMPS_NIGHT = 0.25;

/**
 * Relative optical air mass towards the sun (Kasten & Young 1989): 1 overhead, ~5.6 at 10°, ~38 on
 * the horizon. Below −1° the sun is gone, so it is held there.
 */
export function airMass(elevation: number): number {
  const h = Math.max(elevation, -1);
  return 1 / (Math.sin(h * DEG) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
}

// Optical depth of the air at the Preetham sky's primaries (680, 550, 450 nm): Rayleigh after
// Bodhaine et al. (0.008569 λ⁻⁴ (1 + 0.0113 λ⁻² + 0.00013 λ⁻⁴), λ in µm) and a light urban aerosol
// (Ångström β = 0.04, α = 1.3).
const WAVELENGTHS = [0.68, 0.55, 0.45];
const TAU = WAVELENGTHS.map(
  (l) => 0.008569 * l ** -4 * (1 + 0.0113 * l ** -2 + 0.00013 * l ** -4) + 0.04 * l ** -1.3,
);
/**
 * Below 1 the eye's (and a camera's) adaptation: the transmitted colour and brightness are raised
 * to this power. With 1 the sun at 3° is a deep red at a twentieth of noon's light, which is what a
 * spectrometer sees but not what a photo of a sunset shows.
 */
const ADAPTATION = 0.6;

function transmitted(elevation: number): [number, number, number] {
  const m = airMass(elevation);
  // White-balanced to the sun overhead (air mass 1): noon reads white, the low sun warm.
  const t = TAU.map((tau) => Math.exp(-tau * (m - 1) * ADAPTATION));
  return [t[0], t[1], t[2]];
}

/** Colour of direct sunlight at an elevation, normalised to its brightest channel. */
export function sunTint(elevation: number): Rgb {
  const [r, g, b] = transmitted(elevation);
  const m = Math.max(r, g, b);
  return { r: r / m, g: g / m, b: b / m };
}

/** Luminance of direct sunlight relative to the sun overhead, adapted (0 – 1). */
export function sunLuminance(elevation: number): number {
  const [r, g, b] = transmitted(elevation);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Direct sun against skylight on a clear day: the sun times `sun`, the sky's light (the hemisphere
 * and the environment map) times `sky`, both faded out with the cloud (a raining deck keeps the
 * old balance, where the light is the sky's anyway).
 *
 * Measured (2026-12-20, scripts/qa/views/chiba.json reference.day, 12-19 11:00, sun ~30°, the same
 * asphalt either side of a cast shadow's edge, linear luminance of the frame): sunlit / shadow 1.9–2.0
 * (display 1.3–1.4) against open shade in the reference photos of 2–5, 4.9 (display 2.0) at a kerb's
 * shadow in the February photo of 千葉駅東口 (one strip); the shade was also too bright and too blue.
 * The sky had been counted twice over (a hemisphere light and the sky's own environment map, each
 * about the sky's light). With sun ×1.7 and sky ×0.5 the same patches read 4.9–5.1 (display
 * 1.9–2.2; ref-fujimi 3.9–4.5), but the frames fell 10–33 % (the shade halved, the sunlit road
 * −3–5 %), so the clear day's exposure is ×1.15: sunlit / shadow asphalt at 千葉駅東口 then show
 * 115 / 52 against the photo's 111 / 55 (knowledge/chiba-lookdev.md, knowledge/sky-light-and-bloom.md).
 * The exposure is not on the decision card: it is the re-balance the brief asked for when the whole
 * frame shifts. Why not sun ×1.8: 1.7 already reaches the top of the photos' range. Why not a larger
 * exposure: December's sky,
 * which the light gains leave as it was, clips more (千葉駅東口 2.8 → 6.6 % of the frame at 1.15).
 */
export const DAYLIGHT_BALANCE = {
  sun: 1.7,
  sky: 0.5,
  /** The clear day's exposure: with the shade halved the frames fell 10–33 %; this lifts them back. */
  exposure: 1.15,
  decidedBy:
    "けいさん (decision card 「日なたと影の明るさの差を、写真に近づけますか?」 → 「写真に近づける」, sun ×1.6–1.8, sky ×0.5)",
  decidedAt: "2026-12-20",
} as const;

/**
 * Direct sun as a DirectionalLight intensity: 2.85 × DAYLIGHT_BALANCE.sun (4.8) at Tokyo's October
 * noon (~50°) on a clear day. The square root of the luminance keeps a warm key light at sunset
 * (photos expose for it), and the disc sinks between +1.5° and −0.8° (refraction lifts it about
 * half a degree).
 */
export function sunIntensity(elevation: number, overcast: number): number {
  const disc = smoothstep(elevation, -0.8, 1.5);
  const clear = 2.85 * Math.sqrt(sunLuminance(elevation)) * disc;
  // Cloud takes the direct beam; what is left is the bright patch of the deck around the sun (as
  // before the rebalance: the gain fades out with the cloud).
  return clear * mix(DAYLIGHT_BALANCE.sun, 1, overcast) * mix(1, 0.32, overcast);
}

/**
 * Skylight on the ground relative to noon, adapted: diffuse illuminance grows roughly as sin(h)^0.6
 * with the sun's elevation and falls about a hundredfold through civil twilight (0 … −6°); the eye
 * takes a third of the exponent by day (0.2) and the square root through twilight.
 */
export function skylight(elevation: number): number {
  const high = Math.pow(Math.max(Math.sin(Math.max(elevation, 0.5) * DEG), 0), 0.2);
  const atNoon = Math.pow(Math.sin(50 * DEG), 0.2);
  const day = Math.min(1.05, high / atNoon);
  // Twilight: the log of the light falls linearly from +0.5° to −6°.
  const below = Math.pow(10, (Math.min(elevation, 0.5) - 0.5) / 6.5);
  return day * Math.min(1, below);
}

/**
 * How bright the clear sky and the sunlit haze are shown, against the true sky of a 50° sun: skylight()'s
 * curve by day, times HIGH_SUN_SKY while the sun is high; after sunset a third as steep in the
 * exponent, for the sky is then the brightest thing there is and what a camera is exposed for (falling as
 * skylight() does, the blue hour came out black).
 */
export function skyShown(elevation: number): number {
  const high = mix(1, HIGH_SUN_SKY, smoothstep(elevation, 4, 25));
  const isDay = elevation >= 0.5;
  return isDay ? skylight(elevation) * high : skylight(0.5) * Math.pow(10, (elevation - 0.5) / 20);
}
/**
 * A look, not a measurement: with the sky in its true proportion to the sunlit street (1), the frame
 * exposed for the street shows a leaden sky; the photos of 千葉 have it pale and near white by the
 * horizon.
 */
const HIGH_SUN_SKY = 1.6;
/**
 * The clear sky's share left as the night comes: gone at −10°, a little after the night factor is whole
 * (−8°), so the last blue lies under the first of the city's glow.
 */
export const skyLeft = (elevation: number): number => 1 - smoothstep(-elevation, 3, 10);
/**
 * The clear sky's colours are shown this much purer: AgX pales everything it shows, and the blue most.
 */
export const SKY_SATURATION = 1.3;
/**
 * A low sun's colours in the air: that much purer, and their ratios to this power. A look between the
 * air's own (1.3 and 1: the haze before the sun a salmon red under a yellow sky, in 丸の内 at 3°) and the
 * full adaptation of the street's sun (ADAPTATION: the evening's orange gone).
 */
export const WARM_SATURATION = 1.15;
export const WARM_POWER = 0.8;

// Palette (sRGB hex as Color stores it, so the noon values are exactly the old ones).
const SKY_NOON = hex(0xbfd9ff);
const SKY_LOW = hex(0x86a8f0); // the blue of the sky away from a low sun: the shade turns blue
const SKY_TWILIGHT = hex(0x4c62b4);
const SKY_NIGHT = hex(0x5a544e); // the city's own light, grey-orange
const SKY_RAIN = hex(0xc4cfdc);
const GROUND_DAY = hex(0x4a4036);
const GROUND_NIGHT = hex(0x2e2824);
const GROUND_RAIN = hex(0x45484c);
const RAIN_TINT = { r: 0.86, g: 0.92, b: 1 }; // the sun's patch through the deck: cool, colourless

/** The share of the sun's light the city's ground sends back up (streets and roofs, a part in shade). */
const GROUND_BOUNCE = 0.2;

/**
 * The haze's radiance under a raining deck by day. The clear day's is the air's own (airModel.ts), where
 * a table by the sun's elevation stood before.
 */
const FOG_RAIN = hex(0x9aa3ab);

/**
 * Tokyo's sky glow (linear radiance at the horizon; overhead about a fifth of it): LED and sodium
 * light scattered back by the air, grey-orange. Clouds reflect it down: under a deck the whole sky
 * glows nearly as bright as a clear night's horizon, some four times its zenith.
 */
export const GLOW_CLEAR: Rgb = { r: 0.08, g: 0.062, b: 0.05 };
export const GLOW_CLOUD: Rgb = { r: 0.095, g: 0.076, b: 0.062 };

/**
 * The whole balance for a sun elevation (degrees) and a cloud cover, 0 (clear) – 1 (raining deck).
 * At noon on a clear day: sun 4.8, hemisphere 0.75 of 0xbfd9ff over 0x4a4036, environment map
 * 0.81, exposure 1.15 (the old 2.8 / 1.5 / – / 1 rebalanced by DAYLIGHT_BALANCE).
 */
export function lightBalance(elevation: number, overcast: number, snowCover = 0): LightBalance {
  const night = nightFactorAt(elevation);
  const cloud = clamp01(overcast);
  // 1 while the sun is low (golden hour), 0 from about 25° up.
  const low = 1 - smoothstep(elevation, 4, 25);
  const twilight = smoothstep(elevation, -9, -2.5) * (1 - smoothstep(elevation, -0.5, 2.5));

  const sunColor = mixRgb(sunTint(elevation), RAIN_TINT, cloud * 0.85);

  const sky = skylight(elevation);
  const lowSky = mixRgb(SKY_NOON, SKY_LOW, low);
  const duskSky = mixRgb(lowSky, SKY_TWILIGHT, smoothstep(-elevation, -1, 5));
  const clearSky = mixRgb(duskSky, SKY_NIGHT, night);
  const hemiSky = mixRgb(clearSky, mixRgb(SKY_RAIN, SKY_NIGHT, night), cloud);
  // The ground bounces the sun: warm while it is low.
  const groundDay = mixRgb(GROUND_DAY, hex(0x5a4232), low * (1 - night));
  const groundBase = mixRgb(mixRgb(groundDay, GROUND_RAIN, cloud), GROUND_NIGHT, night);
  // At night the local lamps supply the return. Daylight on snow also reaches
  // the underside of overhangs in overcast weather, when no sun disc is visible.
  const snow = clamp01(snowCover) * (1 - night);
  const hemiGround = mixRgb(groundBase, scale(hemiSky, 0.48), snow);
  // Daylight down to the night floor (0.45: street level at night is lit by the city, not the sky).
  // Overcast diffuses the sun's share into the sky: brighter, flatter ambient by day.
  const dayAmbient = 1.5 * sky * mix(1, 1.12, cloud) * mix(DAYLIGHT_BALANCE.sky, 1, cloud);
  const hemiIntensity = mix(dayAmbient, 0.45, night);

  // The eye opens up as the light goes: +0.25 for a low sun, more through twilight; 0.8 at night,
  // where the lamps and the bloom carry the scene.
  const dayExposure = mix(1, 0.95, cloud) + 0.25 * low * (1 - 0.6 * cloud) + 0.15 * twilight;
  const exposure = mix(dayExposure * mix(DAYLIGHT_BALANCE.exposure, 1, cloud), 0.8, night);
  const glow = mixRgb(GLOW_CLEAR, GLOW_CLOUD, cloud);
  // At night the haze is the glow itself (the sky at the horizon: the glow and a little haze).
  const glowFog = scale(glow, 1.15);
  const fogRain = mixRgb(scale(FOG_RAIN, Math.max(0.25, sky)), glowFog, night);
  const fog = mixRgb(scale(glowFog, night), fogRain, cloud);

  // The clear day's share times DAYLIGHT_BALANCE.sky; the deck's and the night's are left, whose
  // reflections are the sky's own brightness at ~1. Why it grows with the sun's height: the light in
  // the shade is held to what it was with Preetham's sky, on which that share was decided, and that
  // sky grew about as sin(h) where the shown one (skyShown) stays the same. Still the map's true
  // brightness at most (knowledge/atmosphere.md).
  const sun = sunIntensity(elevation, cloud);
  const sinSun = Math.sin((Math.max(0, elevation) * Math.PI) / 180);
  const highEnv = Math.max(0.8, 1.05 * (1 + 2.1 * (sinSun - 0.51)));
  const envIntensity = mix(mix(mix(highEnv, 0.7, low) * DAYLIGHT_BALANCE.sky, 0.9, cloud), 1, night);
  const reflectance = mix(GROUND_BOUNCE, 0.48, snow);
  const sunlit = ((reflectance * sinSun * sun) / Math.PI / envIntensity) * (1 - cloud);
  const groundTint = mixRgb(
    mixRgb({ r: 1, g: 0.93, b: 0.85 }, { r: 1, g: 0.8, b: 0.62 }, low),
    { r: 1, g: 0.85, b: 0.7 },
    night,
  );

  return {
    sunColor,
    sunIntensity: sun,
    moonIntensity: 0.3 * smoothstep(-elevation, 4, 9) * mix(1, 0.35, cloud),
    hemiSky,
    hemiGround,
    hemiIntensity,
    envIntensity,
    exposure,
    fog,
    glow: scale(glow, night),
    stars: night * (1 - smoothstep(cloud, 0.05, 0.4)),
    // The deck's zenith radiance by day (display ~0.6 grey); at night only the city lights it.
    deck: scale(mixRgb({ r: 0.26, g: 0.27, b: 0.295 }, { r: 0, g: 0, b: 0 }, night), Math.max(0.05, sky)),
    // Concrete and asphalt (~0.4 of the horizon's light), warmer under a low sun or the city's lamps.
    ground: scale(groundTint, 0.4),
    sunlitGround: scale(
      { r: groundTint.r * sunColor.r, g: groundTint.g * sunColor.g, b: groundTint.b * sunColor.b },
      sunlit,
    ),
  };
}
