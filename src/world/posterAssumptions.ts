import type { Assumption } from "../expressway/assumptions";

/**
 * Values the 電柱's 貼り紙 and はり札 (polePosters.ts) need, in the form of src/expressway/assumptions.ts:
 * every entry says `verified: false` and why it is what it is (tests/polePosters.test.ts checks). No
 * survey counts the flyers on Tokyo's poles; these are what the streets look like, not a measurement.
 * Sources and what was looked for are in knowledge/pole-posters.md.
 */

/** Share of poles carrying at least one flyer (an advertisement or a notice) still whole. */
export const FLYER_SHARE: Assumption<number> = {
  value: 0.28,
  verified: false,
  reason:
    "未確認。電柱のはり紙の本数を数えた統計は見つからない。都は毎年「道路内の電柱等に放置された捨て看板、はり紙、はり札」を集中的に除却する（共同除却キャンペーン）ので、貼られてはがされる繰り返しの中で、住宅街の柱の 3〜4 本に 1 本に何か貼ってある見た目にした",
};

/** How many whole flyers a pole carries once it carries any: the cumulative shares of 1, 2 and 3. */
export const FLYERS_PER_POLE: Assumption<readonly number[]> = {
  value: [0.62, 0.9, 1],
  verified: false,
  reason: "未確認。1 枚が多く、同じ柱に重ねて貼られることもある（2 枚 28 %、3 枚 10 %）見た目の仮定",
};

/** Share of poles with what is left of a torn-off flyer (tape and a ragged scrap). */
export const REMNANT_SHARE: Assumption<number> = {
  value: 0.22,
  verified: false,
  reason:
    "未確認。除却やはがし取りの後に残るテープと紙片。黄黒の巻き（ビラ貼り防止）の上にもよく残る。見た目の仮定",
};

/** Share of poles with a plate wired to them (scripture, 土地売ります, 不法投棄 notices). */
export const PLATE_SHARE: Assumption<number> = {
  value: 0.05,
  verified: false,
  reason:
    "未確認。はり札は紙より少なく、針金で長く残る。20 本に 1 本ほどの見た目の仮定。うち聖書の言葉の板を 6 割にした（PLATE_WEIGHTS）",
};

/** Relative weights of the kinds of plate. */
export const PLATE_WEIGHTS: Assumption<{ scripture: number; ad: number; notice: number }> = {
  value: { scripture: 0.6, ad: 0.25, notice: 0.15 },
  verified: false,
  reason:
    "未確認。電柱のはり札でよく見るのは聖書の言葉の黒地・黄地の板。広告の板と注意の板はその次。見た目の仮定",
};

/**
 * Sizes (m). A flyer is A4 (210 × 297 mm, JIS P 0138) rounded to 2:3; the plate's size is not
 * known and is a guess at the long tin plates (1:3).
 */
export const POSTER_SIZE: Assumption<{
  paper: { width: number; height: number };
  plate: { width: number; height: number; thickness: number; standoff: number };
}> = {
  value: {
    paper: { width: 0.2, height: 0.3 },
    plate: { width: 0.2, height: 0.6, thickness: 0.003, standoff: 0.012 },
  },
  verified: false,
  reason:
    "未確認。チラシは A4（JIS P 0138 の 210 × 297 mm）を図柄の 2:3 に丸めた。はり札の寸法の資料は見つからず、縦長の板を 0.2 × 0.6 m（1:3）と置いた。板は針金で柱から 12 mm 浮く",
};

/**
 * Heights (m above the ground) a flyer's lower edge is put at: above the striped sleeve (below the
 * first step bolt), or on the sleeve within a hand's reach; and the plate's.
 */
export const POSTER_HEIGHTS: Assumption<{
  aboveBand: readonly [number, number];
  onBand: readonly [number, number];
  onBandShare: number;
  plate: readonly [number, number];
}> = {
  value: { aboveBand: [2.03, 2.22], onBand: [1.25, 1.65], onBandShare: 0.4, plate: [1.85, 2.05] },
  verified: false,
  reason:
    "未確認。はり紙は人の手の届く 1.2〜2.5 m に貼られる。巻き（0.3〜2.0 m）の上端より上か巻きの上かに分け、上端は足場ボルト（2.6 m から）の下に収めた。板は目の高さより少し上",
};
