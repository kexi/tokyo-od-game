// The renderer alone (src/gpu), on a made-up street that needs no city data: the main-thread time of
// one driver's-seat frame, its GPU time, the WebGPU calls it makes, and the frame's pixels.
// The frame is the game's (render/frame.ts, src/game/cockpit.ts): a mirror, the sun's shadow map, the
// world, a street pass, the wipers, the copy for the glass, the interior, the glass and the present.
// Why made up: PLATEAU's tiles and the traffic differ from run to run, so two versions of the renderer
// never draw the same thing in the game; here a second server's frame can be compared pixel by pixel.
//
//   just measure-web-renderer
//   QA_BASELINE=http://localhost:5174/tokyo-od-game/ just measure-web-renderer
//
// QA_BASELINE: a dev server of the tree to compare with. The two are measured in turn (A B B A), each
// in a Chrome of its own, and the frames are compared. QA_FRAMES: frames measured per run (120).
// QA_SIZE: the canvas, "1280x800" by default; a software GPU wants less.
// QA_PROFILE=1: also the functions the main thread spent its time in (slows the frame a little).
// Output: .qa/perf/<time>-renderer/report.json, and the summary as one JSON line on stdout.
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { servedBuild } from "./servedBuild.ts";

const url = process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/";
const baseline = process.env.QA_BASELINE ?? null;
const frames = Number(process.env.QA_FRAMES ?? 120);
const [width, height] = (process.env.QA_SIZE ?? "1280x800").split("x").map(Number);
const profiled = process.env.QA_PROFILE === "1";
const port = Number(process.env.QA_PORT ?? 9376);

/** Page-side, before the page's scripts: counts every WebGPU call and offers timestamp queries. */
function countCalls() {
  const counts = {};
  window.__gpuCalls = counts;
  window.__gpuFaults = [];
  const wrap = (proto, names, prefix = "") => {
    for (const name of names) {
      const native = proto[name];
      proto[name] = function (...args) {
        const key = prefix + name;
        counts[key] = (counts[key] ?? 0) + 1;
        return native.apply(this, args);
      };
    }
  };
  wrap(GPURenderPassEncoder.prototype, [
    "setPipeline",
    "setBindGroup",
    "setVertexBuffer",
    "setIndexBuffer",
    "draw",
    "drawIndexed",
  ]);
  wrap(GPUDevice.prototype, ["createBindGroup", "createCommandEncoder"]);
  wrap(GPUQueue.prototype, ["submit", "writeBuffer"]);
  const begin = GPUCommandEncoder.prototype.beginRenderPass;
  GPUCommandEncoder.prototype.beginRenderPass = function (d) {
    counts.beginRenderPass = (counts.beginRenderPass ?? 0) + 1;
    // What a tile-based GPU (Apple, phones) moves between its tile memory and main memory.
    for (const a of [...d.colorAttachments, d.depthStencilAttachment]) {
      if (!a) continue;
      if ((a.loadOp ?? a.depthLoadOp) === "load") counts.loads = (counts.loads ?? 0) + 1;
      if ((a.storeOp ?? a.depthStoreOp) === "store") counts.stores = (counts.stores ?? 0) + 1;
    }
    return begin.call(this, d);
  };
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (...args) {
    const device = await request.apply(this, args);
    device.addEventListener("uncapturederror", (e) => {
      if (window.__gpuFaults.length < 4) window.__gpuFaults.push(e.error.message);
    });
    return device;
  };
}

/** Page-side (an older tree has no KEEP_*: its renderer keeps everything): builds the street, draws it `frames` times and returns the numbers and the picture. */
async function measure({ frames, width, height }) {
  const g = await import("./src/gpu/index.ts");
  const { sceneTarget, FrameComposer, drawShadowsOf, holdShadows } = await import("./src/render/frame.ts");
  const { withSceneMatrices } = await import("./src/render/sceneMatrices.ts");
  const { StreetMaterial } = await import("./src/world/streetLights.ts");
  const { facadeMaterial } = await import("./src/world/facade.ts");
  const { readPixels } = await import("./src/render/renderer.ts");
  const { texture } = await import("./src/gpu/shader.ts");
  const INTERIOR = 1;
  const OUTSIDE = 2;
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const r = new g.WebGPURenderer({ canvas: document.createElement("canvas"), antialias: true });
  await r.init();
  r.setSize(width, height);
  r.shadowMap.enabled = true;
  const composer = new FrameComposer(r);
  const scene = new g.Scene();
  scene.background = new g.Color(0x8fb4d8);
  const camera = new g.PerspectiveCamera(62, width / height, 0.5, 4000);
  camera.position.set(0, 1.4, 0);
  const near = new g.PerspectiveCamera(62, width / height, 0.02, 30);
  const mirror = new g.PerspectiveCamera(30, 2.5, 0.5, 600);
  mirror.position.set(0.4, 1.5, 0);
  mirror.lookAt(new g.Vector3(0.4, 1.3, 50));
  const mirrorTarget = sceneTarget(r, 256, 100);

  const sun = new g.DirectionalLight(0xffffff, 3);
  sun.position.set(-60, 90, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, near: 1, far: 400 });
  sun.shadow.camera.updateProjectionMatrix();
  drawShadowsOf(sun);
  scene.add(sun, sun.target, new g.HemisphereLight(0xbfd8ff, 0x555044, 0.6));
  for (let i = 0; i < 6; i++) {
    const lamp = new g.PointLight(0xffd9a0, 40, 30, 2);
    lamp.position.set(i % 2 ? 6 : -6, 6, -i * 20);
    scene.add(lamp);
  }

  const box = new g.BoxGeometry(1, 1, 1);
  // A geometry of its own per building, as a PLATEAU tile has.
  const walls = Array.from({ length: 6 }, () => facadeMaterial());
  const place = (o, x, y, z, sx, sy, sz) => {
    o.position.set(x, y, z);
    o.scale.set(sx, sy, sz);
    o.castShadow = o.receiveShadow = true;
    return o;
  };
  const facadeAttributes = (geometry) => {
    const count = geometry.attributes.position.count;
    const data = new Float32Array(count * 4);
    for (let i = 0; i < data.length; i++) data[i] = [0.3, 12, 20, 1][i % 4];
    geometry.setAttribute("facade", new g.BufferAttribute(data, 4));
    return geometry;
  };
  for (let i = 0; i < 300; i++) {
    const side = i % 2 ? 1 : -1;
    const h = 8 + random() * 30;
    const geometry = facadeAttributes(new g.BoxGeometry(1, 1, 1));
    const row = Math.floor(i / 2);
    scene.add(
      place(new g.Mesh(geometry, walls[i % 6]), side * (16 + (row % 3) * 14), h / 2, -row * 4, 11, h, 11),
    );
  }
  const road = new StreetMaterial("concrete");
  scene.add(place(new g.Mesh(box, road), 0, -0.5, -300, 400, 1, 1200));
  // Street furniture: small static groups, three levels deep, few materials, shared geometry.
  const paints = Array.from(
    { length: 24 },
    () => new g.MeshStandardMaterial({ color: Math.floor(random() * 0xffffff), roughness: random() }),
  );
  for (let i = 0; i < 400; i++) {
    const group = new g.Group();
    const side = i % 2 ? 1 : -1;
    group.position.set(side * (7 + random() * 2), 0, -random() * 500);
    const post = place(new g.Mesh(box, paints[i % 24]), 0, 1.5, 0, 0.12, 3, 0.12);
    const arm = new g.Group();
    arm.position.y = 3;
    arm.add(place(new g.Mesh(box, paints[(i * 5) % 24]), 0, 0, 0, 0.7, 0.7, 0.05));
    arm.add(place(new g.Mesh(box, paints[(i * 7) % 24]), 0, -0.6, 0, 0.7, 0.3, 0.05));
    group.add(post, arm);
    scene.add(group);
  }
  for (let i = 0; i < 40; i++) {
    const many = new g.InstancedMesh(box, paints[i % 24], 60);
    const m = new g.Matrix4();
    for (let k = 0; k < 60; k++) {
      m.makeScale(0.4, 0.4, 0.4).setPosition((random() - 0.5) * 30, 0.2, -i * 12 - random() * 12);
      many.setMatrixAt(k, m);
    }
    many.castShadow = true;
    scene.add(many);
  }
  const cars = [];
  for (let i = 0; i < 60; i++) {
    const car = new g.Group();
    car.position.set(i % 2 ? 2 : -2, 0, 10 - i * 7);
    car.add(place(new g.Mesh(box, paints[i % 24]), 0, 0.8, 0, 1.7, 1, 4));
    for (let k = 0; k < 6; k++)
      car.add(place(new g.Mesh(box, paints[(i + k) % 24]), k % 2 ? 0.8 : -0.8, 0.3, k - 2.5, 0.2, 0.6, 0.6));
    scene.add(car);
    cars.push(car);
  }
  const cabin = new g.Group();
  scene.add(cabin);
  const seat = (layer, x, y, z, s, material) => {
    const m = place(new g.Mesh(box, material), x, y, z, s, s, s);
    m.layers.set(layer);
    cabin.add(m);
    return m;
  };
  for (let i = 0; i < 80; i++)
    seat(
      INTERIOR,
      (random() - 0.5) * 1.4,
      0.7 + random() * 0.25,
      -0.6 - random() * 0.3,
      0.08,
      paints[i % 24],
    );
  const mirrorFace = new g.MeshBasicMaterial({ map: mirrorTarget.texture });
  seat(INTERIOR, 0.4, 1.6, -0.7, 0.15, mirrorFace);
  for (let i = 0; i < 4; i++) seat(OUTSIDE, -0.5 + i * 0.3, 1.1, -1, 0.04, paints[i]);
  scene.traverse((o) => {
    if (!o.isLight) return;
    o.layers.enable(INTERIOR);
    o.layers.enable(OUTSIDE);
  });
  composer.streetPasses.push({ name: "bench", isActive: () => true, build: (street) => street });
  const glass = new g.Scene();
  const refracted = texture(new g.Texture());
  const pane = new g.NodeMaterial();
  pane.fragmentNode = refracted;
  pane.transparent = true;
  pane.depthWrite = false;
  const paneMesh = new g.Mesh(box, pane);
  paneMesh.position.set(0.5, 1.4, -1.2);
  paneMesh.scale.set(0.3, 0.3, 0.01);
  glass.add(paneMesh);

  const draw = (n) => {
    camera.position.z = -n * 0.2;
    camera.rotation.y = Math.sin(n / 40) * 0.1;
    cabin.position.set(0, 0, camera.position.z);
    cabin.rotation.y = camera.rotation.y;
    for (const [i, car] of cars.entries()) car.position.z = 10 - i * 7 - n * (i % 2 ? 0.1 : 0.3);
    camera.updateMatrixWorld();
    withSceneMatrices(scene, () => {
      near.position.copy(camera.position);
      near.quaternion.copy(camera.quaternion);
      near.updateMatrixWorld();
      mirror.position.z = camera.position.z;
      mirror.updateMatrixWorld();
      cabin.visible = false;
      r.setRenderTarget(mirrorTarget);
      holdShadows(() => r.render(scene, mirror, g.KEEP_PICTURE));
      cabin.visible = true;
      composer.begin();
      composer.drawWorld(scene, camera);
      composer.street();
      near.layers.set(OUTSIDE);
      composer.drawOver(scene, near, false, g.KEEP_SAMPLES);
      near.layers.set(INTERIOR);
      refracted.value = composer.copyForGlass();
      composer.drawOver(scene, near);
      near.layers.enableAll();
      composer.drawOver(glass, near, true, g.KEEP_PICTURE);
    });
    composer.present();
  };
  const settled = () => r.device.queue.onSubmittedWorkDone();
  const pixelsAt = async (n) => {
    draw(n);
    const image = composer.toDisplay(composer.target.texture, width, height);
    const bytes = await readPixels(r, image, width, height);
    let text = "";
    for (let i = 0; i < bytes.length; i += 32768)
      text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  };
  // Pipelines first: what is measured is the frame a driver sees, not the first one.
  for (let n = 0; n < 20; n++) draw(n);
  await settled();
  const cpu = [];
  const gpu = [];
  const before = { ...window.__gpuCalls };
  for (let n = 0; n < frames; n++) {
    const start = performance.now();
    draw(n);
    const submitted = performance.now();
    await settled();
    cpu.push(submitted - start);
    gpu.push(performance.now() - submitted);
  }
  const calls = {};
  for (const [name, n] of Object.entries(window.__gpuCalls))
    calls[name] = Math.round(((n - (before[name] ?? 0)) / frames) * 10) / 10;
  const pictures = [];
  for (const n of [0, 37, 90]) pictures.push(await pixelsAt(n));
  window.__pictures = pictures;
  const middle = (a) => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)];
  return {
    cpuMs: middle(cpu),
    cpuP95: cpu.toSorted((x, y) => x - y)[Math.floor(cpu.length * 0.95)],
    afterSubmitMs: middle(gpu),
    calls,
    pictureLengths: pictures.map((p) => p.length),
    faults: window.__gpuFaults,
  };
}

/**
 * A long string of the page, in pieces. Why not in one reply: three frames of 1280 × 800 are 16 MB,
 * and under Node 26 (macOS, 2026-12-22) the DevTools connection failed there; under Node 24, or with
 * a 640 × 400 canvas, it did not. Taken for a limit on a message's length, not confirmed.
 */
async function readText(browser, name, length) {
  const PIECE = 1 << 20;
  let text = "";
  for (let at = 0; at < length; at += PIECE)
    text += await browser.evaluate(`${name}.slice(${at}, ${at + PIECE})`);
  return text;
}

async function run(base) {
  const page = new URL("assets.html", base).href;
  const browser = await launch(page, { preload: `(${countCalls.toString()})()`, port, width, height });
  try {
    await browser.sleep(1500);
    if (profiled) {
      await browser.send("Profiler.enable");
      await browser.send("Profiler.setSamplingInterval", { interval: 200 });
      await browser.send("Profiler.start");
    }
    const result = await browser.evaluate(
      `(${measure.toString()})(${JSON.stringify({ frames, width, height })})`,
    );
    if (!result) throw new Error("the renderer page failed: " + browser.logs.join("\n"));
    if (result.faults.length > 0) throw new Error("WebGPU errors: " + result.faults.join("\n"));
    result.pictures = [];
    for (const [i, length] of result.pictureLengths.entries())
      result.pictures.push(await readText(browser, `window.__pictures[${i}]`, length));
    if (profiled) result.selfMs = selfTimes((await browser.send("Profiler.stop")).result.profile);
    return result;
  } finally {
    await browser.close();
  }
}

/** The functions the page spent most time in, themselves (ms over the whole run, building included). */
function selfTimes({ nodes, samples, timeDeltas }) {
  const names = new Map(
    nodes.map((n) => [n.id, `${n.callFrame.functionName}:${n.callFrame.lineNumber + 1}`]),
  );
  const total = {};
  for (const [i, id] of samples.entries()) {
    const name = names.get(id);
    total[name] = (total[name] ?? 0) + timeDeltas[i] / 1000;
  }
  const top = Object.entries(total).toSorted((a, b) => b[1] - a[1]);
  return Object.fromEntries(top.slice(0, 40).map(([name, ms]) => [name, Math.round(ms)]));
}

function difference(a, b) {
  const x = Buffer.from(a, "base64");
  const y = Buffer.from(b, "base64");
  let changed = 0;
  let max = 0;
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(x[i] - y[i]);
    if (d > 0) changed++;
    max = Math.max(max, d);
  }
  return { values: x.length, changed, max };
}

const order = baseline ? [baseline, url, url, baseline] : [url];
const runs = [];
for (const base of order) runs.push({ base, ...(await run(base)) });
const mean = (list, key) => list.reduce((s, x) => s + x[key], 0) / list.length;
const summary = (base) => {
  const own = runs.filter((x) => x.base === base);
  return {
    cpuMs: +mean(own, "cpuMs").toFixed(2),
    cpuP95: +mean(own, "cpuP95").toFixed(2),
    afterSubmitMs: +mean(own, "afterSubmitMs").toFixed(2),
    calls: own[0].calls,
    selfMs: own[0].selfMs,
  };
};
const report = {
  host: { cpu: cpus()[0]?.model, load: loadavg() },
  frames,
  size: [width, height],
  now: { build: await servedBuild(url), ...summary(url) },
};
if (baseline) {
  report.baseline = { build: await servedBuild(baseline), ...summary(baseline) };
  report.pixels = runs[0].pictures.map((p, i) => difference(p, runs[1].pictures[i]));
}
const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-renderer");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(JSON.stringify({ report: join(out, "report.json"), ...report }) + "\n");
