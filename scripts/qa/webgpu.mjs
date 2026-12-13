// Run against serve-dev. GPU validation is asynchronous, so an advancing clock alone
// cannot tell us whether a pipeline was accepted or the frame actually reached the canvas.
import { strict as assert } from "node:assert";
import { launch } from "./browser.mjs";

const base = new URL(process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/");
function observeErrors() {
  window.faults = [];
  if (window.GPUAdapter) {
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await request.apply(this, args);
      device.addEventListener("uncapturederror", (e) => {
        if (window.faults.length < 4) window.faults.push(e.error.message);
      });
      return device;
    };
  }
}
async function waitForViewer() {
  for (let i = 0; i < 300; i++) {
    if (document.querySelector("canvas.view") && document.body.innerText.includes("三角形")) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function checkRendering() {
  const gpu = await import("./src/gpu/index.ts");
  const shader = await import("./src/gpu/shader.ts");
  const { readPixels } = await import("./src/render/renderer.ts");
  const { sceneTarget, FrameComposer } = await import("./src/render/frame.ts");
  const { StreetMaterial } = await import("./src/world/streetLights.ts");
  const { ROAD_MATERIALS } = await import("./src/world/roadSurface.ts");
  const { facadeMaterial, farFacadeMaterial } = await import("./src/world/facade.ts");
  const { createWaterMaterial } = await import("./src/world/waterMaterial.ts");
  const { TokyoSky } = await import("./src/world/skyShader.ts");
  const { atmosphereFog } = await import("./src/world/atmosphere.ts");
  const canvas = document.createElement("canvas");
  const r = new gpu.WebGPURenderer({ canvas, antialias: true });
  await r.init();
  r.setSize(37, 19);
  const camera = new gpu.PerspectiveCamera(70, 37 / 19, 0.1, 50);
  const scene = new gpu.Scene();
  const hdr = sceneTarget(r, 37, 19);
  const composer = new FrameComposer(r);
  const geometry = new gpu.PlaneGeometry(16, 8);
  const pixel = (red) => new gpu.MeshBasicMaterial({ color: red ? 0xff0000 : 0x00ff00 });
  const near = new gpu.Mesh(geometry, pixel(true)),
    far = new gpu.Mesh(geometry, pixel(false));
  near.position.set(0, 4, -2);
  far.position.z = -3;
  scene.add(near, far);
  r.setRenderTarget(hdr);
  r.render(scene, camera);
  const image = composer.toDisplay(hdr.texture, 37, 19);
  const bytes = await readPixels(r, image, 37, 19);
  const bottom = Array.from(bytes.slice(0, 4)),
    top = Array.from(bytes.slice(-4));
  scene.fogNode = atmosphereFog(new gpu.Fog(0xaaaaaa, 10, 40));
  scene.clear();
  scene.add(new TokyoSky());
  const mats = [createWaterMaterial(4), farFacadeMaterial()];
  for (const windows of ["flat", "lit", "rooms"]) {
    const m = facadeMaterial();
    m.setWindows(windows);
    mats.push(m);
  }
  for (const surface of ["asphalt", "paint", "concrete", "paving"]) {
    for (const setting of ["off", "simple", "full"]) {
      const m = new StreetMaterial(surface, { hasStreet: surface === "asphalt" || surface === "paint" });
      m.setWetRoads(setting);
      mats.push(m);
    }
  }
  // The road's asphalt and paint carry their own base graphs (src/world/roadSurface.ts).
  mats.push(...ROAD_MATERIALS);
  for (const m of mats) scene.add(new gpu.Mesh(geometry, m));
  // Vertex colours that a node reads as well (the expressway entrance gates, src/world/entranceMarks.ts).
  const coloured = geometry.clone();
  coloured.setAttribute(
    "color",
    new gpu.BufferAttribute(new Float32Array(coloured.attributes.position.count * 3), 3),
  );
  const gate = new StreetMaterial("concrete", { vertexColors: true });
  gate.emissiveNode = shader.attribute("color", "vec3").mul(0.5);
  scene.add(new gpu.Mesh(coloured, gate));
  for (const setting of ["off", "simple", "full"]) {
    for (const m of ROAD_MATERIALS) m.setWetRoads(setting);
    for (const samples of [1, 4]) {
      r.setRenderTarget(new gpu.RenderTarget(37, 19, { type: gpu.HalfFloatType, samples }));
      await r.compileAsync(scene, camera);
    }
  }
  await r.device.queue.onSubmittedWorkDone();
  return { bottom, top, byteLength: bytes.length, shaders: scene.children.length };
}

const preload = `(${observeErrors.toString()})()`;
const browser = await launch(new URL("assets.html#models/car.glb", base).href, { preload, port: 9433 });
try {
  await browser.sleep(500);
  const hasViewer = await browser.evaluate(`(${waitForViewer.toString()})()`);
  assert.ok(hasViewer, "car preview did not load");
  const result = await browser.evaluate(`(${checkRendering.toString()})()`);
  assert.ok(result, "browser context closed during WebGPU checks");
  assert.equal(result.byteLength, 37 * 19 * 4);
  assert.ok(result.top[0] > result.top[1] && result.bottom[1] > result.bottom[0], JSON.stringify(result));
  await browser.evaluate(
    `Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="ワイヤーフレーム").click()`,
  );
  await browser.sleep(300);
  assert.deepEqual(await browser.evaluate("window.faults"), []);
  process.stdout.write(JSON.stringify(result) + "\n");
} finally {
  await browser.close();
}
