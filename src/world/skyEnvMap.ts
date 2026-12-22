import { HalfFloatType, RenderTarget, RepeatWrapping, type Texture, type WebGPURenderer } from "../gpu";
import { type SkyLook, TokyoSky } from "./skyShader";
import type { SkyView } from "./skyView";

/** What the environment map was drawn for; a new one is drawn when this has moved enough. */
export type EnvState = {
  /** Sun elevation and azimuth (degrees). */
  elevation: number;
  azimuth: number;
  /** Cloud cover, 0–1 (eased by Environment). */
  overcast: number;
};

/** Below this the sun's place no longer shows in the sky (the night is the city's glow). */
const DEEP_NIGHT = -12;

/**
 * Whether the sky has moved enough since `drawn` to draw the environment map again: 1° of sun
 * elevation, 2° of azimuth (while the sun shows at all) or 6% of cloud, times `step`. With the game
 * clock at 60× (GAME_TIME_SCALE) the sun moves ~15° a real minute, so at step 1 that is about one
 * map every 4 s (高; 低's step 3 and 3 s gap: one every 12 s); weather turning over ~25 s gives one
 * every 1.5 s while it lasts.
 */
export function isEnvStale(drawn: EnvState | null, now: EnvState, step = 1): boolean {
  if (!drawn) return true;
  const isBothDeepNight = drawn.elevation < DEEP_NIGHT && now.elevation < DEEP_NIGHT;
  const dAzimuth = Math.abs(((now.azimuth - drawn.azimuth + 540) % 360) - 180);
  const isSunMoved =
    !isBothDeepNight && (Math.abs(now.elevation - drawn.elevation) >= step || dAzimuth >= 2 * step);
  return isSunMoved || Math.abs(now.overcast - drawn.overcast) >= 0.06 * step;
}

/** Reuse one equirectangular HDR sky. Rough surfaces sample successively coarser mip levels. */
export class SkyEnvMap {
  private readonly sky: TokyoSky;
  readonly look: SkyLook;
  private target: RenderTarget | null = null;
  private drawn: EnvState | null = null;
  private drawnAt = -Infinity;
  /** CPU milliseconds of the last draw (issuing the passes; the GPU runs them afterwards). */
  lastCost = 0;
  /** Draws so far (to check the rate in the console). */
  draws = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    readonly size: number,
    view: SkyView,
  ) {
    this.sky = new TokyoSky(view);
    this.look = this.sky.look;
    this.sky.frustumCulled = false;
    // The sun's disc stays out: the DirectionalLight's highlight is the sun on glossy surfaces, and
    // a disc of radiance ~10⁴ would ring through the filtered mips.
    this.sky.showSunDisc.value = 0;
  }

  /** The filtered sky; null until the first draw. */
  get texture(): Texture | null {
    return this.target?.texture ?? null;
  }

  /**
   * Draw again when the sky has moved (isEnvStale with `step`) and at most every `minGapMs`. `sync`
   * copies the game sky's uniforms (sun, clouds, glow) into this sky just before drawing.
   */
  update(now: EnvState, nowMs: number, sync: (sky: TokyoSky) => void, step = 1, minGapMs = 400): boolean {
    const isDue = isEnvStale(this.drawn, now, step) && nowMs - this.drawnAt >= minGapMs;
    if (!isDue) return false;
    const t0 = performance.now();
    sync(this.sky);
    this.target ??= new RenderTarget(this.size * 4, this.size * 2, {
      type: HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
    });
    this.target.texture.wrapS = RepeatWrapping;
    this.renderer.renderEnvironment(this.sky.material, this.target);
    this.lastCost = performance.now() - t0;
    this.drawn = { ...now };
    this.drawnAt = nowMs;
    this.draws++;
    return true;
  }

  dispose(): void {
    this.target?.dispose();
    this.sky.dispose();
  }
}
