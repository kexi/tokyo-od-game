import { SHOP_KINDS } from "./districtRules";
import { SIGNBOARD_SHOPS, type SignboardShop } from "./signboardShops";

// This sheet shares the façade array. Each row of 448 × 42 px signs leaves a strip on the
// right for one poster per trade. No texture switch or billboard draw for a row of shops.
export const PRINT = { width: 1024, height: 1120, sign: 448, row: 42, poster: 176 };
const all: readonly SignboardShop[] = [
  ...SIGNBOARD_SHOPS,
  {
    kind: "convenience",
    trade: "食品・日用品",
    name: "こかげ商店",
    ground: "#faf6e9",
    ink: "#126253",
    accent: "#e78834",
    layout: "band",
  },
  {
    kind: "convenience",
    trade: "街のコンビニ",
    name: "青空小路",
    ground: "#184c81",
    ink: "#fbf8ed",
    accent: "#e49752",
    layout: "column",
  },
];
export const trades = SHOP_KINDS.map((k) => all.filter((s) => s.kind === k.name));
export const firstByTrade = trades.map((_, i) => trades.slice(0, i).flat().length);
const posters = [
  ["毎日入荷", "おむすび", "お弁当・惣菜"],
  ["昼の献立", "日替り膳", "旬の小鉢付"],
  ["おすすめ", "季節の酒", "地酒あります"],
  ["新 入 荷", "特別市", "店内開催中"],
  ["自家製", "焼き菓子", "お持ち帰り"],
  ["お知らせ", "受付中", "ご相談は店内へ"],
];

/** The shop's trade and the hours painted by the shader share the same index. */
export function printSheet(g: CanvasRenderingContext2D): Uint8ClampedArray {
  const { width, height, sign, row, poster } = PRINT;
  g.save();
  g.fillStyle = "#483f3b";
  g.fillRect(0, 0, width, height);
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (const [index, shop] of trades.flat().entries()) {
    const { ground, ink, accent, name, trade, layout } = shop;
    const x = (index % 2) * sign;
    const y = Math.floor(index / 2) * row;
    g.fillStyle = ground;
    g.fillRect(x, y, sign, row);
    g.fillStyle = accent;
    g.fillRect(x + 6, y + 3, sign - 12, 2);
    g.fillRect(x + 6, y + row - 5, sign - 12, 2);
    g.fillRect(x + 137, y + 10, 2, row - 20);
    g.fillStyle = ink;
    g.font = "bold 18px sans-serif";
    g.fillText(trade, x + 76, y + 22, 108);
    g.font = layout === "column" ? "bold 28px serif" : "bold 26px sans-serif";
    g.fillText(Array.from(name).join(" "), x + 268, y + 22, 232);
    g.fillStyle = accent;
    g.beginPath();
    g.arc(x + 411, y + 21, 10, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = ground;
    g.fillRect(x + 405, y + 20, 12, 2);
  }
  for (const [index, [heading, main, foot]] of posters.entries()) {
    const y = index * poster;
    const { ink, ground, accent } = trades[index][0];
    g.fillStyle = ground;
    g.fillRect(896, y, 128, poster);
    g.fillStyle = ink;
    g.fillRect(902, y + 6, 116, 33);
    g.fillRect(902, y + 137, 116, 33);
    g.font = "bold 16px sans-serif";
    g.fillStyle = ground;
    g.fillText(heading, 960, y + 23, 108);
    g.fillText(foot, 960, y + 154, 108);
    g.fillStyle = accent;
    for (const dy of [53, 122]) g.fillRect(909, y + dy, 102, 3);
    g.fillStyle = ink;
    g.font = "bold 34px serif";
    g.fillText(main, 960, y + 90, 109);
  }
  g.restore();
  return g.getImageData(0, 0, width, height).data;
}
