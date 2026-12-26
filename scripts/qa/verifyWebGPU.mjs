import { createServer } from "vite";

// A shader compilation can take several seconds. A hot reload while a GPU check
// holds its targets invalidates both the JS execution context and the measurements.
const server = await createServer({
  server: { host: "localhost", port: 5277, hmr: false, watch: null },
  cacheDir: ".qa/vite-no-hmr",
});
try {
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("WebGPU 検証用の URL がありません。");
  process.env.QA_URL = url;
  await import("./webgpu.mjs");
} finally {
  await server.close();
}
