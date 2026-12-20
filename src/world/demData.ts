const SIZE = 256;

/** GSI elevation text tile: 256 rows of 256 comma-separated metres, "e" where there is no value. */
export function parseDemText(text: string): Float32Array {
  const steps = parseDemTextSteps(text);
  for (;;) {
    const result = steps.next();
    if (result.done) return result.value;
  }
}

export function* parseDemTextSteps(text: string): Generator<void, Float32Array> {
  const out = new Float32Array(SIZE * SIZE).fill(Number.NaN);
  const rows = text.trim().split("\n");
  for (let j = 0; j < Math.min(SIZE, rows.length); j++) {
    yield;
    const cells = rows[j].split(",");
    for (let i = 0; i < Math.min(SIZE, cells.length); i++) {
      const v = cells[i].trim();
      if (v !== "e") out[j * SIZE + i] = Number(v);
    }
  }
  return out;
}

/**
 * How far the PNG's surveyed heights are carried into its blanks (fillBlanks): 16 rings of z15
 * pixels (~62 m in Tokyo), enough to close the PNG's blanks along a moat's or a river's bank from
 * both sides, short of carrying a bank's height across a wide river or out to sea.
 */
export const BLANK_REACH = 16;

/**
 * How far below the banks' heights carried in (m) the text edition's value at a blank must lie to be
 * the water's surface the survey measured rather than land: Tokyo's rivers lie 3–5 m below their
 * banks, while the land the PNG blanks beside the water (p1 by the palace moat) is within 0.2 m of
 * its surveyed neighbours.
 */
export const SURFACE_DROP = 0.5;

/**
 * The PNG's pixels within this many of a blank are its water's edge, which the survey pulls down
 * toward the water (日本橋川 by SPAWN: 0.9–2.0 m beside banks of 4.2 m): the banks' heights carried
 * over a water surface start behind them, so the mesh cell across the bank stays at the bank's top.
 */
export const BANK_RIM = 2;

/** Where a tile's blank pixels took their heights from (fillBlanks), pixel counts. */
export type BlankCounts = {
  /** Blank in the PNG, before the fill (the sum of the rest). */
  blank: number;
  /** From DEM5A's text edition (the survey): land, or water out of the banks' reach. */
  surveyed: number;
  /** The banks' heights carried in, where the text edition reads the water's surface. */
  bank: number;
  /**
   * The same where the text edition is blank too (the sea, 隅田川 at 駒形); in a tile whose text
   * edition could not be read, every blank, from the edge itself.
   */
  near: number;
  /** From DEM10B (z14). */
  coarse: number;
  /** None of them: sea level. */
  zero: number;
  /**
   * From DEM5B (5 m, photogrammetric), where both DEM5A editions are blank: land GSI has not laser-
   * surveyed (千葉港's quays, 中央港 at 35.6043, 140.1005: DEM5B 3.79 m, DEM10B 0.40 m). Optional:
   * counts from before it have none.
   */
  photo?: number;
};

/** What a tile's blanks are filled from, besides the tile's own surveyed pixels. */
export type BlankSources = {
  /** DEM5A's text edition of the same z15 tile (NaN where blank), or null when it could not be read. */
  surveyed: Float32Array | null;
  /** DEM10B's z14 tile over it (NaN where blank), or null. */
  coarse: Float32Array | null;
  /** DEM5B's z15 tile (NaN where blank: water, and land it has not), or null / absent. */
  photo?: Float32Array | null;
  /** The z15 tile's quarter of the z14 tile: (x & 1, y & 1). */
  quarter: readonly [number, number];
};

export type FilledTile = {
  data: Float32Array;
  counts: BlankCounts;
  /**
   * The survey as it was, where the fill or the water's edge lifts the ground drawn over it: how far
   * down a pier's foot reaches (scripts/demTiles.ts BuildDem.footAt; the game drops it). At a blank
   * the text edition's value (land, or the water's surface the banks were carried over), sea level
   * where the banks were carried over a blank of both editions (the sea, 隅田川 at 駒形); at the
   * water's edge (BANK_RIM) the PNG's own value, which the 5×5 median lifts toward the banks. NaN
   * elsewhere, at blanks DEM10B or 0 fills, and at the blanks of a tile whose text edition could not
   * be read (nothing tells water from land there).
   */
  bed: Float32Array;
};

/**
 * DEM5A's PNG edition with its blank pixels filled. How: the PNG's own heights are carried into its
 * blanks ring by ring (the mean of the valued 8-neighbours, BLANK_REACH rings); each blank takes the
 * text edition's value (the same survey: the PNG blanks water and some land beside it) unless that
 * lies SURFACE_DROP below the heights carried in, which is the water's surface; there, and where
 * the text edition is blank too, it takes the banks' heights carried in again from behind the
 * water's edge (BANK_RIM; the edge's own where nothing lies behind it, and everywhere in a tile
 * whose text edition could not be read); where neither edition reaches, DEM10B, then 0. Pixels
 * the PNG has are never replaced, so a tile with no blank comes back bit for bit. Pure: DemStore (in the Worker) and scripts/demTiles.ts BuildDem build the same ground.
 * Why not the text edition's water surface: the mesh cell (~15.5 m) across a bank then slopes down
 * to it, sinking the shore up to 4.8 m and leaving a step beside a bridge's flat deck. Why not carry
 * the banks from the edge itself: the edge is pulled down, and the shore still sank 0.9 m (median of
 * SPAWN's shore pixels against the old fill; 0.2 m from behind the edge). Why not judge land and water
 * by the heights carried from behind the edge too: p1's land, 3.1–3.3 m beside the moat, read as
 * water against them and rose to 3.8 m. Why not the game's water area (the z16 waterarea polygons) to
 * tell water from land: the DEM's water reaches up to 4 pixels past the polygons (日本橋川 at
 * 35.688272,139.76826 read 0.54 m against banks of 3.7–3.9 m with it), and DemStore would wait for
 * the vector tiles. Why not DEM10B first as before: by the palace moat it reads the banks' 10–15 m
 * into blanks whose surveyed neighbours are 3–7 m, and the 5×5 median keeps the 5 m lumps that leaves
 * in the mesh. Why not the text edition for every
 * pixel: the two editions differ by 1 cm or more at 75 % of the pixels both have (up to 6.5 m, a
 * newer survey), so only the blanks are mixed.
 */
export function fillBlanks(png: Float32Array, sources: BlankSources): FilledTile {
  const steps = fillBlanksSteps(png, sources);
  for (;;) {
    const result = steps.next();
    if (result.done) return result.value;
  }
}

/** The fallback fills identically while letting rendering run between rings. */
export function* fillBlanksSteps(png: Float32Array, sources: BlankSources): Generator<void, FilledTile> {
  const counts: BlankCounts = { blank: 0, surveyed: 0, bank: 0, near: 0, coarse: 0, zero: 0, photo: 0 };
  const blanks: number[] = [];
  for (let k = 0; k < png.length; k++) {
    const isBlank = Number.isNaN(png[k]);
    if (isBlank) blanks.push(k);
  }
  counts.blank = blanks.length;
  const near = yield* carryInward(png, blanks, BLANK_REACH);
  const behindEdge = png.slice();
  const edge = edgeOf(png, blanks);
  for (const k of edge) behindEdge[k] = Number.NaN;
  const banks = yield* carryInward(behindEdge, [...blanks, ...edge], BLANK_REACH + BANK_RIM);
  const out = png.slice();
  // Why here and not in a pass of the build's own: it would repeat the classification below; in the
  // game it is one more array beside the four the fill already makes, and is never sent back.
  const bed = new Float32Array(png.length).fill(Number.NaN);
  for (const k of edge) bed[k] = png[k];
  const [qx, qy] = sources.quarter;
  // Without the text edition nothing tells land from water: every blank takes the edge's own
  // heights. Why not the banks from behind the edge there too: p1's land (3.1–3.3 m) rose to 3.76 m
  // and p2 to 7.97 m (bands 3.1–3.5 and 7.0–7.6 m) against 3.24 and 7.33 m from the edge.
  const hasTextEdition = sources.surveyed !== null;
  for (const k of blanks) {
    const survey = sources.surveyed ? sources.surveyed[k] : Number.NaN;
    const carried = near[k];
    const hasSurvey = !Number.isNaN(survey);
    const hasCarried = !Number.isNaN(carried);
    const isWaterSurface = hasSurvey && hasCarried && survey < carried - SURFACE_DROP;
    const isSurveyedLand = hasSurvey && !isWaterSurface;
    if (isSurveyedLand) {
      out[k] = survey;
      bed[k] = survey;
      counts.surveyed++;
      continue;
    }
    // Blank in both DEM5A editions but in DEM5B: land surveyed from the air only (DEM5B leaves water
    // blank, so a value is land). Why before the banks: the quays of 千葉港 have no DEM5A at all, and
    // the banks carried in (or 0) put the ground 3 m under PLATEAU's buildings, which then float.
    // Why not DEM5B before the text edition: DEM5A is the laser survey, the finer of the two.
    const photo = !hasSurvey && sources.photo ? sources.photo[k] : Number.NaN;
    const hasPhoto = !Number.isNaN(photo);
    if (hasPhoto) {
      out[k] = photo;
      bed[k] = photo;
      counts.photo = (counts.photo ?? 0) + 1;
      continue;
    }
    // Not land: the water's surveyed surface, or blank in both editions (the sea, 隅田川 at 駒形).
    const underWater = isWaterSurface ? survey : hasTextEdition ? 0 : Number.NaN;
    const bank = banks[k];
    const hasBank = hasTextEdition && !Number.isNaN(bank);
    if (hasBank) {
      out[k] = bank;
      bed[k] = underWater;
      if (isWaterSurface) counts.bank++;
      else counts.near++;
      continue;
    }
    if (hasCarried) {
      out[k] = carried;
      bed[k] = underWater;
      if (isWaterSurface) counts.bank++;
      else counts.near++;
      continue;
    }
    // Water out of the banks' reach (mid-river): its surveyed surface, as nothing is drawn there.
    if (hasSurvey) {
      out[k] = survey;
      bed[k] = survey;
      counts.surveyed++;
      continue;
    }
    const i = k % SIZE;
    const j = (k - i) / SIZE;
    const coarse = sources.coarse
      ? sources.coarse[(qy * (SIZE / 2) + (j >> 1)) * SIZE + qx * (SIZE / 2) + (i >> 1)]
      : Number.NaN;
    const hasCoarse = !Number.isNaN(coarse);
    out[k] = hasCoarse ? coarse : 0;
    if (hasCoarse) counts.coarse++;
    else counts.zero++;
  }
  return { data: out, counts, bed };
}

/**
 * How far down a pier's foot reaches at each pixel of a smoothed tile (smoothGround of the filled
 * one): its bed (FilledTile.bed) where there is one, never above the ground drawn there, and the
 * ground elsewhere. Why not the smoothed ground alone: over the water it is the banks' heights
 * carried in, and the expressway's piers there hung up to 5 m over the water (台場, 高浜運河); at the
 * water's edge the median lifted it, and two piers by 台場 hung 1.1 and 1.6 m over the water.
 */
export function footGround(smoothed: Float32Array, bed: Float32Array): Float32Array {
  const out = smoothed.slice();
  for (let k = 0; k < out.length; k++) {
    const hasBed = !Number.isNaN(bed[k]);
    if (hasBed) out[k] = Math.min(out[k], bed[k]);
  }
  return out;
}

/**
 * Where a pier's foot stands among the four pixels around it (ground and foot of each, footGround;
 * tx, ty its place between them): where any of them has its foot below its ground, the lowest foot
 * of the four, as a pier is about a pixel wide; else the ground, bilinear as the ground is read.
 * Why not the feet bilinear: a pier in the water at a blank's edge mixes the bed with the bank's
 * pixels, and one still hung 3.8 m over the water (高浜運河, 45554540 s 4550).
 */
export function cornerFoot(
  ground: readonly [number, number, number, number],
  foot: readonly [number, number, number, number],
  tx: number,
  ty: number,
): number {
  const [a, b, c, d] = ground;
  const drawn = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  const hasBed = foot.some((f, i) => f < ground[i]);
  if (!hasBed) return drawn;
  return Math.min(drawn, ...foot);
}

/** The PNG's pixels within BANK_RIM of a blank (Chebyshev distance), the water's edge. */
function edgeOf(png: Float32Array, blanks: readonly number[]): number[] {
  const isNear = new Uint8Array(png.length);
  for (const k of blanks) {
    const i = k % SIZE;
    const j = (k - i) / SIZE;
    for (let jj = Math.max(0, j - BANK_RIM); jj <= Math.min(SIZE - 1, j + BANK_RIM); jj++)
      for (let ii = Math.max(0, i - BANK_RIM); ii <= Math.min(SIZE - 1, i + BANK_RIM); ii++)
        isNear[jj * SIZE + ii] = 1;
  }
  const edge: number[] = [];
  for (let k = 0; k < png.length; k++) {
    const isEdge = isNear[k] === 1 && !Number.isNaN(png[k]);
    if (isEdge) edge.push(k);
  }
  return edge;
}

/**
 * The valued pixels of `seed` carried into the `todo` pixels (NaN in it) ring by ring, `rings` rings
 * (NaN beyond). Every pixel of a ring reads the heights as they were before the ring, so the result
 * does not depend on the order the pixels are visited in.
 */
function* carryInward(
  seed: Float32Array,
  todo: readonly number[],
  rings: number,
): Generator<void, Float32Array> {
  const near = seed.slice();
  let left = todo;
  const ring: number[] = [];
  for (let r = 0; r < rings && left.length > 0; r++) {
    yield;
    ring.length = 0;
    const rest: number[] = [];
    for (const k of left) {
      const i = k % SIZE;
      const j = (k - i) / SIZE;
      let sum = 0;
      let n = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj;
        const isOffRows = jj < 0 || jj >= SIZE;
        if (isOffRows) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const isOffColumns = ii < 0 || ii >= SIZE;
          if (isOffColumns) continue;
          const v = near[jj * SIZE + ii];
          const isBlank = Number.isNaN(v);
          if (isBlank) continue;
          sum += v;
          n++;
        }
      }
      const isOutOfReach = n === 0;
      if (isOutOfReach) rest.push(k);
      else ring.push(k, sum / n);
    }
    const isStuck = ring.length === 0;
    if (isStuck) break;
    for (let p = 0; p < ring.length; p += 2) near[ring[p]] = ring[p + 1];
    left = rest;
  }
  return near;
}

/**
 * DEM5A in the city is laser ground points with buildings removed; where few ground points
 * survive (beside buildings, under elevated roads) the interpolation leaves 1–1.5 m lumps and
 * pits that read as a bumpy pavement in the game. A 5×5 median (~20 m at z15) removes those
 * while keeping real steps such as moat walls and embankments sharp; a 3×3 binomial pass then
 * softens the median's terraces. Why not a plain Gaussian: it would smear the lumps into wider
 * swells and round off the steps.
 */
export function smoothGround(src: Float32Array): Float32Array {
  const steps = smoothGroundSteps(src);
  for (;;) {
    const result = steps.next();
    if (result.done) return result.value;
  }
}

/** The fallback performs the identical filter while letting rendering run between rows. */
export function* smoothGroundSteps(src: Float32Array): Generator<void, Float32Array> {
  const median = new Float32Array(SIZE * SIZE);
  const window = new Float32Array(25);
  for (let y = 0; y < SIZE; y++) {
    yield;
    for (let x = 0; x < SIZE; x++) {
      let n = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = Math.min(SIZE - 1, Math.max(0, y + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const xx = Math.min(SIZE - 1, Math.max(0, x + dx));
          window[n++] = src[yy * SIZE + xx];
        }
      }
      window.sort();
      median[y * SIZE + x] = window[12];
    }
  }
  const out = new Float32Array(SIZE * SIZE);
  const kernel = [1, 2, 1];
  for (let y = 0; y < SIZE; y++) {
    yield;
    for (let x = 0; x < SIZE; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(SIZE - 1, Math.max(0, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(SIZE - 1, Math.max(0, x + dx));
          sum += median[yy * SIZE + xx] * kernel[dx + 1] * kernel[dy + 1];
        }
      }
      out[y * SIZE + x] = sum / 16;
    }
  }
  return out;
}
