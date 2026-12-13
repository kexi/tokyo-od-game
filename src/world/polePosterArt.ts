/**
 * The artwork of the 貼り紙 and はり札 on the 電柱 (polePosters.ts): the dubious flyers taped to the
 * poles of Tokyo's back streets (即日融資, 土地買います, 不用品回収 …), the tin plates of scripture
 * wired to them, the odd lost-cat notice, and what is left when one is torn off. Every text is a
 * common phrase of the genre; no business, group, person, logo or URL is named, and every telephone
 * number is one that cannot be dialled: a local number after an area code never begins with 0 in
 * the Japanese numbering plan (電気通信番号規則), so 03-0xxx-xxxx reaches no one (tests/polePosters.test.ts
 * checks the form). See knowledge/pole-posters.md.
 *
 * The one definition: scripts/polePosterArt.ts writes it to assets/poles/posters.json for
 * scripts/textures/pole_poster_textures.py, which draws face n of each sheet from design n, and the
 * game reads the sheet's layout and the designs' kinds from here.
 */

/** `paper` a flyer taped round the pole (A4, 2:3, lettered across); `plate` a flat sign wired to it (1:3, lettered down). */
export type PosterForm = "paper" | "plate";

/**
 * What a design is, for how often it is chosen: `ad` a dubious advertisement, `scripture` a plate of
 * scripture, `notice` a neighbour's or the ward's notice, `remnant` what is left of a torn-off flyer.
 */
export type PosterKind = "ad" | "scripture" | "notice" | "remnant";

/** One line of lettering: its share of the face's height, colours (sRGB hex), and a band behind it. */
export type PosterLine = { text: string; size: number; ink: string; band?: string };

/**
 * Extra drawing: `cat` a cat's silhouette, `stripes` a yellow-and-black hazard edge, `torn` the
 * paper torn away below a ragged line (transparent), `tape` only tape and shreds left, `rust`
 * rust streaks over a tin plate, `frame` a ruled border.
 */
export type PosterDecor = "cat" | "stripes" | "torn" | "tape" | "rust" | "frame";

export type PosterDesign = {
  id: string;
  form: PosterForm;
  kind: PosterKind;
  ground: string;
  lines: readonly PosterLine[];
  decor: readonly PosterDecor[];
};

const line = (text: string, size: number, ink: string, band?: string): PosterLine =>
  band ? { text, size, ink, band } : { text, size, ink };

const paper = (
  id: string,
  kind: PosterKind,
  ground: string,
  lines: readonly PosterLine[],
  decor: readonly PosterDecor[] = [],
): PosterDesign => ({ id, form: "paper", kind, ground, lines, decor });

const plate = (
  id: string,
  kind: PosterKind,
  ground: string,
  lines: readonly PosterLine[],
  decor: readonly PosterDecor[] = [],
): PosterDesign => ({ id, form: "plate", kind, ground, lines, decor });

const RED = "#c81d1d";
const BLACK = "#1b1a1a";
const WHITE = "#fbfaf4";
const BLUE = "#1c4fa0";
const YELLOW = "#f4d21a";

/** The flyers (the paper sheet, in face order). */
export const PAPER_DESIGNS: readonly PosterDesign[] = [
  paper("loan-yellow", "ad", "#f6e04c", [
    line("即日融資", 0.2, RED),
    line("他社で断られた方", 0.075, BLACK),
    line("ご相談ください", 0.075, BLACK),
    line("審査なし・電話一本", 0.08, WHITE, RED),
    line("TEL 03-0472-1186", 0.07, BLACK),
  ]),
  paper("loan-pink", "ad", "#f6b9cb", [
    line("お金", 0.17, RED),
    line("貸します", 0.13, BLACK),
    line("主婦・年金の方OK", 0.07, BLACK),
    line("即日 ご融資", 0.09, WHITE, RED),
    line("TEL 03-0118-5520", 0.07, BLACK),
  ]),
  paper(
    "house-buy",
    "ad",
    WHITE,
    [
      line("家・土地", 0.15, BLUE),
      line("買います", 0.15, RED),
      line("現金・即決", 0.08, WHITE, BLUE),
      line("空き家・古家・相続", 0.07, BLACK),
      line("TEL 03-0623-4471", 0.07, BLACK),
    ],
    ["frame"],
  ),
  paper("junk", "ad", "#2f8a40", [
    line("不用品", 0.15, WHITE),
    line("無料回収", 0.15, YELLOW),
    line("冷蔵庫・テレビ・自転車", 0.065, WHITE),
    line("1点からOK", 0.08, BLACK, YELLOW),
    line("TEL 03-0915-3307", 0.07, WHITE),
  ]),
  paper(
    "lost-cat",
    "notice",
    WHITE,
    [
      line("探しています", 0.13, BLACK),
      line("茶トラ・オス・7さい", 0.07, BLACK),
      line("見かけた方はご連絡を", 0.065, RED),
      line("TEL 03-0251-7739", 0.07, BLACK),
    ],
    ["cat"],
  ),
  paper("job", "ad", "#f39a22", [
    line("高収入", 0.19, WHITE),
    line("日払いOK", 0.11, BLACK),
    line("寮完備・即入居", 0.08, WHITE, BLACK),
    line("未経験歓迎", 0.08, BLACK),
    line("TEL 03-0388-6142", 0.07, BLACK),
  ]),
  paper("gold", "ad", "#18171a", [
    line("金・プラチナ", 0.13, "#e2b84a"),
    line("高価買取", 0.16, WHITE),
    line("切手・古銭・ブランド", 0.065, "#e2b84a"),
    line("出張査定 無料", 0.08, BLACK, "#e2b84a"),
    line("TEL 03-0764-2093", 0.07, WHITE),
  ]),
  paper(
    "piano",
    "ad",
    WHITE,
    [
      line("ピアノ", 0.18, RED),
      line("買います", 0.14, BLACK),
      line("古くても弾かなくてもOK", 0.06, BLACK),
      line("TEL 03-0539-8814", 0.07, RED),
    ],
    ["frame"],
  ),
  paper(
    "demolition",
    "ad",
    "#fbf3c4",
    [
      line("解体工事", 0.17, BLACK),
      line("格安・見積無料", 0.09, RED),
      line("ブロック塀・物置・空き家", 0.06, BLACK),
      line("TEL 03-0846-1275", 0.07, BLACK),
    ],
    ["stripes"],
  ),
  paper("knee", "ad", "#e7dcf2", [
    line("ひざの痛みが", 0.1, "#4b2a6e"),
    line("消えた!?", 0.17, RED),
    line("体験談多数・薬を使わない", 0.06, BLACK),
    line("お試し 500円", 0.09, WHITE, "#4b2a6e"),
    line("TEL 03-0187-4426", 0.07, BLACK),
  ]),
  paper("water", "ad", "#1d74c6", [
    line("水のトラブル", 0.12, WHITE),
    line("24時間365日", 0.11, YELLOW),
    line("トイレ・つまり・水もれ", 0.065, WHITE),
    line("基本料金 980円〜", 0.08, BLACK, YELLOW),
    line("TEL 03-0420-9931", 0.07, WHITE),
  ]),
  paper("psychic", "ad", "#2a1838", [
    line("霊視・お祓い", 0.13, "#e8c6ff"),
    line("その悩み", 0.1, WHITE),
    line("先祖の因縁かも", 0.09, "#ffdf6b"),
    line("初回 鑑定無料", 0.08, BLACK, "#e8c6ff"),
    line("TEL 03-0656-3318", 0.07, WHITE),
  ]),
  paper("hoarder", "ad", "#fff36a", [
    line("ゴミ屋敷", 0.16, BLACK),
    line("片付けます", 0.12, RED),
    line("秘密厳守・即日対応", 0.075, BLACK),
    line("TEL 03-0972-5104", 0.07, BLACK),
  ]),
  paper("phone-buy", "ad", WHITE, [
    line("スマホ・携帯", 0.12, BLACK),
    line("買取", 0.2, RED),
    line("画面割れ・水没OK", 0.075, BLACK),
    line("TEL 03-0333-0812", 0.07, BLACK),
  ]),
  paper(
    "torn-loan",
    "remnant",
    "#f6e04c",
    [line("即日融資", 0.2, RED), line("他社で断られた方", 0.075, BLACK)],
    ["torn"],
  ),
  paper("tape", "remnant", WHITE, [], ["tape"]),
];

/** The tin and plastic plates (the plate sheet, in face order); lettered down the face. */
export const PLATE_DESIGNS: readonly PosterDesign[] = [
  plate("repent", "scripture", "#141414", [
    line("悔い改めよ", 0.5, YELLOW),
    line("天国は近づいた", 0.32, WHITE),
    line("聖書", 0.08, WHITE),
  ]),
  plate("judgement", "scripture", YELLOW, [line("死後さばきにあう", 0.68, BLACK), line("聖書", 0.08, RED)]),
  plate("love", "scripture", "#141414", [line("神は愛である", 0.56, WHITE), line("聖書", 0.08, YELLOW)]),
  plate("return", "scripture", YELLOW, [
    line("キリストは", 0.36, BLACK),
    line("再び来る", 0.32, RED),
    line("聖書", 0.08, BLACK),
  ]),
  plate(
    "repent-rust",
    "scripture",
    "#141414",
    [line("悔い改めよ", 0.5, YELLOW), line("天国は近づいた", 0.32, WHITE), line("聖書", 0.08, WHITE)],
    ["rust"],
  ),
  plate(
    "land-sale",
    "ad",
    WHITE,
    [line("土地売ります", 0.56, BLUE), line("03-0213-5567", 0.3, RED)],
    ["frame"],
  ),
  plate("gold-plate", "ad", "#c81d1d", [line("金買います", 0.6, WHITE), line("出張", 0.16, YELLOW)]),
  plate("dumping", "notice", WHITE, [line("不法投棄は犯罪です", 0.82, RED)], ["frame"]),
];

/** How the sheet is laid out: the paper faces in rows, then the plates in one row under them. */
export const POSTER_SHEET = {
  paper: { face: [256, 384] as const, columns: 4, rows: 4 },
  plate: { face: [128, 384] as const, columns: 8, rows: 1 },
};

/** Repository paths: the JSON the drawing script reads, and the sheet it writes. */
export const POSTER_ART_PATH = "assets/poles/posters.json";
export const POSTER_SHEET_PATH = "assets/poles/textures/posters.png";

/** What the drawing script reads. */
export const POSTER_ART = { sheet: POSTER_SHEET, paper: PAPER_DESIGNS, plate: PLATE_DESIGNS };
