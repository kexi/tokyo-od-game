import { developRows, type Look } from "../src/game/photoDevelop";

/**
 * What developRows (src/game/photoDevelop.ts) makes of a few frames, for the Mac edition's unit checks to
 * compare with (native/tests/Photo.cpp reads tests/fixtures/photoDevelop.json). Written by
 * scripts/photoFixture.ts; tests/photoDevelop.test.ts holds the file to what this gives now, so a change
 * to the developing shows up as a stale fixture and not as two editions apart.
 *
 * The frames are formulas and not pixels in the file: byte i (rows bottom-up, RGBA) is
 * base + (i · 37) mod span, the alpha bytes too, which developing must not read.
 */

export const PHOTO_FIXTURE_PATH = "tests/fixtures/photoDevelop.json";

const RAMP = { base: 0, span: 251 };
/** So dark, and so bright, that the auto exposure stops at its limits. */
const DARK = { base: 0, span: 23 };
const BRIGHT = { base: 200, span: 51 };

const PLAIN: Look = {
  exposure: 1,
  warmth: 0,
  noise: 0,
  tilt: 0,
  barrel: 0,
  blur: 0,
  streak: 0,
  seed: 0,
  stamp: null,
};

/**
 * `tolerance`: how far a channel may be from the Web's. 0 where the arithmetic is IEEE's own, the same
 * everywhere; 1 where a cosine or a power is in it, whose last bit each library rounds its own way.
 */
const CASES = [
  { name: "plain", source: RAMP, look: PLAIN, tolerance: 0 },
  {
    name: "warm and grainy",
    source: RAMP,
    look: { ...PLAIN, exposure: 1.13, warmth: 0.06, noise: 0.5, seed: 7919 },
    tolerance: 0,
  },
  { name: "dark", source: DARK, look: { ...PLAIN, noise: 0.35, seed: 4_294_967_295 }, tolerance: 0 },
  { name: "bright", source: BRIGHT, look: { ...PLAIN, noise: 0.35, seed: 12 }, tolerance: 0 },
  {
    name: "wide lens, tilted",
    source: RAMP,
    look: { ...PLAIN, exposure: 1.05, warmth: 0.04, noise: 0.5, tilt: 0.03, barrel: 0.08, seed: 7919 * 3 },
    tolerance: 1,
  },
  {
    name: "upright, tilted the other way",
    source: RAMP,
    upright: true,
    look: { ...PLAIN, warmth: -0.05, noise: 0.2, tilt: -0.07, seed: 7919 * 4 },
    tolerance: 1,
  },
  {
    name: "dashcam",
    source: RAMP,
    look: { ...PLAIN, exposure: 0.97, noise: 0.4, tilt: 0.008, barrel: 0.22, seed: 7919 * 5 },
    tolerance: 1,
  },
];

export function photoFixture() {
  const cases = CASES.map(({ name, source, upright, look, tolerance }) => {
    const [rw, rh, w, h] = upright ? [54, 96, 36, 64] : [96, 54, 64, 36];
    const src = new Uint8Array(rw * rh * 4).map((_, i) => source.base + ((i * 37) % source.span));
    const out = new Uint8ClampedArray(w * h * 4);
    const seedAfter = developRows(src, rw, rh, w, h, look, out);
    // Without the alpha: a photo is opaque, which both editions check on their own.
    const rgb = out.filter((_, i) => i % 4 !== 3);
    return {
      name,
      source,
      rw,
      rh,
      w,
      h,
      look,
      tolerance,
      seedAfter,
      rgb: Buffer.from(rgb).toString("base64"),
    };
  });
  return { cases };
}
