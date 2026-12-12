import { SHOP_KINDS } from "./districtRules";

/**
 * The 袖看板's artwork: one invented shop per face. The trade is a common noun (居酒屋, 歯科 …), the name
 * is made up for this game; no real company, shop, logo or chain (AGENTS.md). Checked by
 * tests/signboards.test.ts against a list of real chains; that no single small shop somewhere has one of
 * the names is not checked (knowledge/signboards.md). The one definition: scripts/signboardShops.ts writes it
 * to assets/signboards/shops.json for scripts/textures/signboard_textures.py, which draws face n of
 * the sheet from entry n, and the game reads the opening hours' kind from here.
 */
export type ShopKindName = (typeof SHOP_KINDS)[number]["name"];
/**
 * How a face is laid out: `column` the name down the whole face with the trade across the top,
 * `band` the trade down a narrow strip beside it, `badge` a round mark of the trade's first letter
 * over the name.
 */
export type SignLayout = "column" | "band" | "badge";
export type SignboardShop = {
  trade: string;
  name: string;
  kind: ShopKindName;
  /** Ground, lettering and accent (sRGB hex). */
  ground: string;
  ink: string;
  accent: string;
  layout: SignLayout;
};

const shop = (
  kind: ShopKindName,
  trade: string,
  name: string,
  [ground, ink, accent]: readonly [string, string, string],
  layout: SignLayout,
): SignboardShop => ({ trade, name, kind, ground, ink, accent, layout });

/** Colour sets by trade: warm for food, dark for bars, white and cool for clinics and schools. */
const RED = ["#b3201c", "#fff6e6", "#f3c344"] as const;
const DARK_RED = ["#5e1413", "#ffe9c4", "#d9a441"] as const;
const CREAM = ["#f6ead0", "#3a2416", "#a8321e"] as const;
const YELLOW = ["#f2bf1d", "#1e1a17", "#b3201c"] as const;
const BLACK = ["#17161a", "#f4e7cd", "#c03a2b"] as const;
const INDIGO = ["#1c2f5c", "#fbf7ea", "#d8b25a"] as const;
const GREEN = ["#1d5a3a", "#fdfaf0", "#d9c25a"] as const;
const BROWN = ["#4a2f1f", "#f5e6cb", "#c98f4e"] as const;
const WHITE_RED = ["#faf8f3", "#b3201c", "#b3201c"] as const;
const WHITE_BLUE = ["#f7fafb", "#1b5aa6", "#1b5aa6"] as const;
const WHITE_GREEN = ["#f6faf4", "#1f7a4c", "#1f7a4c"] as const;
const WHITE_BLACK = ["#f8f6f1", "#232021", "#8a6d3b"] as const;
const SKY = ["#1f86c4", "#ffffff", "#f7e27a"] as const;
const ORANGE = ["#e2701a", "#fffaf0", "#3c2212"] as const;
const PLUM = ["#54204e", "#fbe9f4", "#e59ac0"] as const;
const NAVY = ["#11203a", "#dfeaf7", "#6db7e0"] as const;
const PINK = ["#f4d7df", "#6b2038", "#b8456a"] as const;
const TEAL = ["#0f6f78", "#f4fbfa", "#f2c572"] as const;

export const SIGNBOARD_SHOPS: readonly SignboardShop[] = [
  shop("food", "居酒屋", "ほろ月夜", RED, "column"),
  shop("food", "焼鳥", "鶏ごよみ", BLACK, "badge"),
  shop("food", "らーめん", "麺屋ひなた星", YELLOW, "column"),
  shop("food", "焼肉", "炙り玄牛", DARK_RED, "band"),
  shop("food", "寿司", "汐まり", INDIGO, "badge"),
  shop("food", "手打そば", "霧ヶ根庵", CREAM, "column"),
  shop("food", "天ぷら", "ころも月", WHITE_BLACK, "band"),
  shop("food", "中華料理", "福鈴楼", RED, "band"),
  shop("food", "餃子", "つつみ八福", ORANGE, "badge"),
  shop("food", "カレー", "スパイス青鳩", YELLOW, "band"),
  shop("food", "とんかつ", "かつ楽日", CREAM, "badge"),
  shop("food", "お好み焼", "てこまる堂", ORANGE, "column"),
  shop("food", "もつ鍋", "湯けむり蔵六", DARK_RED, "column"),
  shop("food", "洋食", "キッチンまめつぐみ", GREEN, "band"),
  shop("food", "串揚げ", "くしひかり", RED, "badge"),
  shop("food", "うどん", "白糸こむぎ", INDIGO, "band"),
  shop("food", "韓国料理", "ソルバラム亭", TEAL, "column"),
  shop("food", "海鮮料理", "いさな丸", NAVY, "column"),
  shop("bar", "バー", "ネムノキ通信", BLACK, "band"),
  shop("bar", "スナック", "さざなみ草", PLUM, "column"),
  shop("bar", "ワイン酒場", "ルナホロウ", DARK_RED, "band"),
  shop("bar", "カラオケ", "うたかた座", PLUM, "badge"),
  shop("bar", "ダーツ", "青い矢羽根", NAVY, "badge"),
  shop("cafe", "喫茶", "珈琲琥珀鳥", BROWN, "band"),
  shop("cafe", "カフェ", "もみじば時間", CREAM, "band"),
  shop("cafe", "甘味処", "みつ豆ことり", PINK, "column"),
  shop("cafe", "紅茶専門", "茶葉りんどう", GREEN, "column"),
  shop("retail", "古着", "ミドリノハコ", GREEN, "badge"),
  shop("retail", "靴修理", "あしおと工房", BROWN, "column"),
  shop("retail", "メガネ", "ひとみの灯", WHITE_BLUE, "badge"),
  shop("retail", "楽器", "音羽根楽器", NAVY, "column"),
  shop("retail", "古書", "栞ヶ丘書房", CREAM, "column"),
  shop("retail", "画材", "いろは雲画材", WHITE_RED, "band"),
  shop("retail", "時計", "トキノワ", WHITE_BLACK, "badge"),
  shop("retail", "くすり", "ひなげし野薬局", WHITE_GREEN, "column"),
  shop("service", "歯科", "しろくじら歯科", WHITE_BLUE, "column"),
  shop("service", "整体", "雲の手ほぐし処", WHITE_GREEN, "band"),
  shop("service", "学習塾", "ふくろう星学舎", YELLOW, "badge"),
  shop("service", "英会話", "リンガハーバー", SKY, "column"),
  shop("service", "美容室", "髪いろことり", PINK, "band"),
  shop("service", "ネイル", "つめいろ工房", PINK, "badge"),
  shop("service", "不動産", "風見灯不動産", WHITE_GREEN, "badge"),
  shop("service", "眼科", "とうめい雲眼科", SKY, "band"),
  shop("service", "内科", "ゆきうさぎ内科", WHITE_RED, "column"),
  shop("service", "はり灸", "月の輪堂", WHITE_BLACK, "column"),
  shop("service", "占い", "星読みアルミラ", PLUM, "band"),
  shop("service", "ヨガ", "かすみ舟ヨガ", TEAL, "band"),
  shop("service", "写真館", "光画舎こだま", BLACK, "column"),
];

/** The drawn sheet: faces in rows, each FACE px, top-left first (signboard_textures.py). */
export const SIGNBOARD_SHEET = { columns: 8, rows: 6, face: [128, 384] } as const;

export const SIGNBOARD_SHOPS_PATH = "assets/signboards/shops.json";
/** What the JSON holds (the Python script reads it whole). */
export const SIGNBOARD_ART = { sheet: SIGNBOARD_SHEET, shops: SIGNBOARD_SHOPS } as const;
