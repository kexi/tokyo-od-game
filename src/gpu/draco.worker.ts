import { decodeDraco, type DracoModule, type CompressedMesh } from "./decodeDraco";

async function init(path: string): Promise<DracoModule> {
  const wrapper = new URL("draco_decoder_gltf_nodejs.js", path).href;
  const { default: createDecoder } = await import(/* @vite-ignore */ wrapper);
  return createDecoder({ locateFile: (file: string) => new URL(file, path).href });
}

let moduleReady: Promise<DracoModule> | undefined;
self.addEventListener("message", async ({ data }: MessageEvent<CompressedMesh & { path: string }>) => {
  try {
    moduleReady ??= init(data.path);
    const result = decodeDraco(await moduleReady, data);
    const transfer = [result.indices.buffer, ...Object.values(result.attributes).map((attr) => attr.buffer)];
    self.postMessage({ result }, { transfer });
  } catch (error) {
    self.postMessage({ error: String(error) }, { transfer: [] });
  }
});
