// Text for the on-device voices, without the Worker or the page: tts.ts and tts.worker.ts share it.

const DIGITS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/** 0 ≤ n < 1e12 → kanji numerals (e.g. 1250 → 千二百五十). */
export function numberToKanji(n: number): string {
  if (n === 0) return "零";
  const small = (v: number) => {
    let out = "";
    for (const [unit, value] of [
      ["千", 1000],
      ["百", 100],
      ["十", 10],
    ] as const) {
      const d = Math.floor(v / value) % 10;
      if (d > 0) out += (d === 1 ? "" : DIGITS[d]) + unit;
    }
    return out + DIGITS[v % 10];
  };
  let out = "";
  for (const [unit, value] of [
    ["億", 1e8],
    ["万", 1e4],
  ] as const) {
    const part = Math.floor(n / value) % 10000;
    if (part > 0) out += small(part) + unit;
  }
  return out + small(n % 10000);
}

const UNIT_READINGS: Array<[RegExp, string]> = [
  [/km\/h/gi, "キロ"],
  [/km/gi, "キロメートル"],
  [/(\d)\s*m(?![a-z])/gi, "$1メートル"],
  [/°C|℃/g, "度"], // NFKC turns ℃ into °C
  [/%/g, "パーセント"],
  [/〜|~/g, "から"],
];

/**
 * Japanese as chibi-yomi reads it best: unit words (30km/h → 三十キロ) and kanji numerals, which
 * it reads without a guess; Latin words stay, since it reads English words (words.tsv).
 */
export function readableJapanese(text: string): string {
  let s = text.normalize("NFKC");
  for (const [re, rep] of UNIT_READINGS) s = s.replace(re, rep);
  s = s.replace(
    /(\d+)\.(\d+)/g,
    (_, a: string, b: string) =>
      `${numberToKanji(Number(a))}点${[...b].map((d) => (d === "0" ? "零" : DIGITS[Number(d)])).join("")}`,
  );
  return s.replace(/\d+/g, (d) => numberToKanji(Number(d)));
}

/** Make text pronounceable by sanoTTS-jp (the fallback): readableJapanese, then no Latin/emoji. */
export function normalizeForTts(text: string): string {
  let s = readableJapanese(text);
  // Latin words and symbols are dropped silently by the engine; remove them explicitly.
  s = s
    .replace(/[A-Za-z]+/g, "")
    .replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。！？!?「」\s]/gu, "");
  return s.replace(/\s+/g, " ").trim();
}

/** Sentence chunks below the engine's 512-byte input limit. */
export function splitForTts(text: string): string[] {
  const parts = text.match(/[^。！？!?]+[。！？!?]?/g) ?? [];
  const out: string[] = [];
  const encoder = new TextEncoder();
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    let rest = p;
    while (encoder.encode(rest).length > 480) {
      out.push(rest.slice(0, 150));
      rest = rest.slice(150);
    }
    out.push(rest);
  }
  return out;
}
