/**
 * Where the n-th seal lands: scattered around the centre (px) and turned (°), alternating sides so
 * overlapping stamps stay legible. Named so the Mac edition reads the same steps (StampRules.cmake).
 */
export const STAMP_SCATTER = {
  dxStep: 137,
  dxSpan: 220,
  dyStep: 89,
  dySpan: 120,
  angleFrom: -14,
  angleStep: 23,
  angleSpan: 22,
} as const;

/** When a seal lands (the 35 % keyframe of the slam), starts to fade and is gone (ms after stamping). */
export const STAMP_TIMES = {
  landMs: 120,
  fadeMs: 2200,
  fadeSevereMs: 3600,
  goneMs: 3000,
  goneSevereMs: 4400,
} as const;

/**
 * The thud: a sine falling from `startHz` to `endHz` over `sweepS`, its gain falling to `floorGain`
 * over `decayS` and stopped at `stopS`, under a slap of white noise (`noiseS` long, decaying with the
 * power `noisePower`, at `noiseGain`).
 */
export const STAMP_THUD = {
  startHz: 150,
  startHzSevere: 120,
  endHz: 45,
  sweepS: 0.18,
  gain: 0.6,
  gainSevere: 0.9,
  floorGain: 0.001,
  decayS: 0.22,
  stopS: 0.25,
  noiseS: 0.06,
  noisePower: 3,
  noiseGain: 0.35,
} as const;

/** The words main.ts stamps besides a violation's own name. */
export const STAMP_WORDS = {
  violation: "違反",
  parkingTag: "確認標章",
  noStopping: "駐停車禁止場所",
  noParking: "駐車禁止場所",
  parkingFine: "放置違反金",
  yen: "円",
  arrest: "逮捕",
  hitAndRun: "救護義務違反（ひき逃げ）",
  arrestSummons: "出頭要請に応じず",
} as const;

/** The n-th seal's offset from the centre (px) and its angle (°). */
export function stampPlace(n: number): { dx: number; dy: number; angle: number } {
  const s = STAMP_SCATTER;
  return {
    dx: ((n * s.dxStep) % s.dxSpan) - s.dxSpan / 2,
    dy: ((n * s.dyStep) % s.dySpan) - s.dySpan / 2,
    angle: s.angleFrom + ((n * s.angleStep) % s.angleSpan),
  };
}

/**
 * Hanko (判子) stamped on the screen for each violation: a red double-framed seal slams down at
 * a slight angle with a thud, lingers, then fades. Successive stamps land at different spots so
 * a run of offences looks like a sheet stamped over and over.
 */
export class Stamps {
  private count = 0;

  constructor(
    private readonly layer: HTMLElement,
    private readonly audio: () => AudioContext | null,
    private readonly shake: HTMLElement,
  ) {}

  /**
   * `main` is the large word (逮捕, 確認標章 …); `detail` the small line under it. A violation
   * (main 違反) is stamped with its own name instead — 信号無視, 指定通行区分違反 — as the one large
   * word: the generic 違反 said nothing the red seal does not already say. `reading` is what the
   * seal says in the language in force, written small under it (empty in Japanese): the seal
   * itself stays in Japanese, like a hanko, but a player who reads English or Chinese still learns
   * what they did.
   */
  stamp(main: string, detail = "", severe = false, reading = ""): void {
    const isViolation = main === STAMP_WORDS.violation && detail !== "";
    const big = isViolation ? detail : main;
    const small = isViolation ? "" : detail;
    const n = this.count++;
    const el = document.createElement("div");
    el.className = severe ? "stamp severe" : "stamp";
    const { dx, dy, angle } = stampPlace(n);
    el.style.setProperty("--dx", `${dx}px`);
    el.style.setProperty("--dy", `${dy}px`);
    el.style.setProperty("--angle", `${angle}deg`);
    const word = document.createElement("div");
    word.className = "stamp-main";
    word.textContent = big;
    // The CSS shrinks a long name (救護義務違反 …) so it stays on one line inside the frame.
    word.style.setProperty("--len", String([...big].length));
    el.append(word);
    if (small) {
      const sub = document.createElement("div");
      sub.className = "stamp-sub";
      sub.textContent = small;
      el.append(sub);
    }
    if (reading) {
      const line = document.createElement("div");
      line.className = "stamp-reading";
      line.textContent = reading;
      el.append(line);
    }
    this.layer.append(el);
    // The thud lands when the seal reaches the paper (the 35 % keyframe of the slam).
    setTimeout(() => this.thud(severe), STAMP_TIMES.landMs);
    setTimeout(() => {
      this.shake.classList.remove("stamp-shake");
      void this.shake.offsetWidth; // restart the animation
      this.shake.classList.add("stamp-shake");
    }, STAMP_TIMES.landMs);
    setTimeout(() => el.classList.add("fade"), severe ? STAMP_TIMES.fadeSevereMs : STAMP_TIMES.fadeMs);
    setTimeout(() => el.remove(), severe ? STAMP_TIMES.goneSevereMs : STAMP_TIMES.goneMs);
  }

  private thud(severe: boolean): void {
    const ctx = this.audio();
    if (!ctx) return;
    const t = ctx.currentTime;
    const th = STAMP_THUD;
    // Low body of the impact…
    const osc = ctx.createOscillator();
    const body = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(severe ? th.startHzSevere : th.startHz, t);
    osc.frequency.exponentialRampToValueAtTime(th.endHz, t + th.sweepS);
    body.gain.setValueAtTime(severe ? th.gainSevere : th.gain, t);
    body.gain.exponentialRampToValueAtTime(th.floorGain, t + th.decayS);
    osc.connect(body).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + th.stopS);
    // …and the slap of rubber on paper.
    const frames = Math.floor(ctx.sampleRate * th.noiseS);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** th.noisePower;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const slap = ctx.createGain();
    slap.gain.value = th.noiseGain;
    noise.connect(slap).connect(ctx.destination);
    noise.start(t);
  }
}

/** 「信号無視（赤色等）」→「信号無視」: the seal has room for the core name only. */
export function shortLabel(label: string): string {
  return label.replace(/（.*?）/g, "").trim();
}
