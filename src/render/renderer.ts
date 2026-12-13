import { WebGPURenderer, type RenderTarget } from "../gpu";
import { log } from "../log";
import { TONE_MAP, TONE_MAPS } from "./toneMap";

/** In reversed depth the larger value wins. Paint must be biased towards 1. */
export const towardEye = Math.abs;

export async function createRenderer(
  canvas: HTMLCanvasElement,
  quality: { antialias: boolean; pixelRatio: number; shadows: boolean },
  unsupported: string,
) {
  const renderer = new WebGPURenderer({ canvas, antialias: quality.antialias });
  try {
    await renderer.init();
  } catch (cause) {
    throw new Error(unsupported, { cause });
  }
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = TONE_MAPS[TONE_MAP].three;
  renderer.shadowMap.enabled = quality.shadows;
  const info = { backend: "webgpu", depth: "reversed", label: "graphics.runningWebgpu" } as const;
  log("renderer_ready", {
    backend: info.backend,
    depth: info.depth,
    samples: renderer.samples,
    toneMap: TONE_MAP,
  });
  return { renderer, info };
}

/** The darkroom consumes tightly packed RGBA pixels starting at the bottom left. */
export async function readPixels(
  renderer: WebGPURenderer,
  target: RenderTarget,
  width: number,
  height: number,
) {
  const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
  const row = width * 4;
  const out = new Uint8Array(raw.length);
  for (let y = 0; y < height; y++) out.set(raw.subarray(y * row, (y + 1) * row), (height - y - 1) * row);
  return out;
}
