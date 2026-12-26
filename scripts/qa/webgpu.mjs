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

/** Read the linear lens separately from the grade, exposure curve and grain. The
 * centre bright patch should gain detail but a black-to-white edge must not ring. */
async function checkLens() {
  const gpu = await import("./src/gpu/index.ts");
  const { throughLens, advanceFilm } = await import("./src/render/lens.ts");
  const { texture } = await import("./src/gpu/shader.ts");
  const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias: false });
  await r.init();
  const n = 17,
    centre = 8;
  const pixels = new Uint8Array(n * n * 4).fill(128);
  for (let i = 0; i < n * n; i++) pixels[i * 4 + 3] = 0;
  const light = (x, y, value) => pixels.fill(value, 4 * (y * n + x), 4 * (y * n + x) + 3);
  light(centre, centre, 144);
  light(centre - 3, centre, 0);
  light(centre - 2, centre, 255);
  const mat = new gpu.NodeMaterial();
  mat.fragmentNode = throughLens(texture(new gpu.DataTexture(pixels, n, n)));
  mat.blending = gpu.NoBlending;
  mat.depthTest = mat.depthWrite = false;
  const quad = new gpu.QuadMesh(mat);
  const target = new gpu.RenderTarget(n, n, { depthBuffer: false });
  r.setRenderTarget(target);
  const draw = async (on) => {
    advanceFilm(on);
    quad.render(r);
    // Concurrent independent reads exercise the small-buffer pool and row padding.
    const [all, mid] = await Promise.all([
      r.readRenderTargetPixelsAsync(target, 0, 0, n, n),
      r.readRenderTargetPixelsAsync(target, centre, centre, 1, 1),
    ]);
    const at = (x) => all[4 * (centre * n + x)];
    return {
      mid: mid[0],
      alpha: mid[3],
      centre: at(centre),
      corner: all[0],
      dark: at(centre - 3),
      white: at(centre - 2),
    };
  };
  const off = await draw(false),
    on = await draw(true),
    again = await draw(false);
  advanceFilm(true);
  return { off, on, again };
}

async function checkRendering() {
  const gpu = await import("./src/gpu/index.ts");
  const shader = await import("./src/gpu/shader.ts");
  const { readPixels } = await import("./src/render/renderer.ts");
  const { sceneTarget, FrameComposer } = await import("./src/render/frame.ts");
  const { StreetMaterial } = await import("./src/world/streetLights.ts");
  const { ROAD_MATERIALS } = await import("./src/world/roadSurface.ts");
  const { FacadeRelief } = await import("./src/world/facadeRelief.ts");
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
  // These instanced meshes carry extra streams (shop identity, printed face, enamel).
  // Compile their real layouts with both display sampling modes.
  const relief = new FacadeRelief(scene);
  for (const mesh of [relief.mesh, relief.units, relief.panels]) mesh.visible = true;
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
  return { bottom, top, byteLength: bytes.length, objects: scene.children.length };
}

/**
 * The sky's table drawn on the GPU (src/world/skyView.ts) against the same march on the CPU
 * (src/world/airModel.ts skyRadiance): the largest difference over a grid of texels, as a share of the
 * brightest of the three channels there. The two are written twice, and nothing else would notice them
 * drifting apart.
 */
async function checkSky() {
  const gpu = await import("./src/gpu/index.ts");
  const { SkyView, SKY_VIEW } = await import("./src/world/skyView.ts");
  const model = await import("./src/world/airModel.ts");
  const { width, height } = SKY_VIEW;
  const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas") });
  await r.init();
  const view = new SkyView();
  const eye = 200;
  const worst = [];
  for (const [elevation, visibility] of [
    [50, 25_000],
    [8, 10_000],
    [-4, 25_000],
  ]) {
    const air = model.airFor(3.912 / visibility, 1100, 0);
    const table = view.prepare(air);
    const angle = (elevation * Math.PI) / 180;
    const muSun = Math.sin(angle);
    const light = model.SUN_ABOVE_AIR * model.skyAdaptation(elevation);
    view.update(r, air, new gpu.Vector3(Math.cos(angle), muSun, 0), light, eye);
    const bytesPerRow = Math.ceil((width * 8) / 256) * 256;
    const buffer = r.device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = r.device.createCommandEncoder();
    const source = { texture: r.gpuTexture(view.target.texture) };
    encoder.copyTextureToBuffer(source, { buffer, bytesPerRow }, [width, height]);
    r.device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const halves = new Uint16Array(buffer.getMappedRange());
    let most = 0;
    for (let y = 2; y < height; y += 13) {
      for (let x = 2; x < width; x += 17) {
        const azimuth = ((x + 0.5) / width) * Math.PI;
        // The texture's rows run from the top, as screenUV does.
        const up = (((y + 0.5) / height) ** 2 * Math.PI) / 2;
        const c = Math.sin(up) * muSun + Math.cos(up) * Math.cos(angle) * Math.cos(azimuth);
        const sky = model.skyRadiance(air, table, eye, Math.sin(up), muSun, c).light;
        const shown = model.shownColour(sky);
        const wanted = [shown.r * light, shown.g * light, shown.b * light];
        const at = (y * bytesPerRow) / 2 + x * 4;
        for (let i = 0; i < 3; i++) {
          const drawn = gpu.DataUtils.fromHalfFloat(halves[at + i]);
          const off = Math.abs(drawn - wanted[i]) / Math.max(...wanted);
          most = Number.isFinite(off) ? Math.max(most, off) : Infinity;
        }
      }
    }
    buffer.destroy();
    worst.push({ elevation, most: Math.round(most * 1e4) / 1e4 });
  }
  view.dispose();
  return worst;
}

/**
 * The air's sunlight (src/world/streetAir.ts) in the open and under a roof that shades the whole view, on
 * a target of one sample and of four, against the integral it stands for: the largest difference as a
 * share of the open air's light. The whole way is checked: the depth read, the shadow map, the march.
 */
async function checkStreetAir() {
  const gpu = await import("./src/gpu/index.ts");
  const { FrameComposer } = await import("./src/render/frame.ts");
  const { GRAPHICS } = await import("./src/device.ts");
  const { ATMOSPHERE } = await import("./src/world/atmosphere.ts");
  const { hazePhase } = await import("./src/world/airModel.ts");
  const air = await import("./src/world/streetAir.ts");
  const WALL = 60;
  const results = [];
  for (const antialias of [false, true]) {
    const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias });
    await r.init();
    r.setSize(64, 32);
    r.shadowMap.enabled = true;
    const composer = new FrameComposer(r);
    const pass = new air.StreetAir(r, composer.target);
    composer.streetPasses.push(pass);
    const scene = new gpu.Scene();
    const sun = new gpu.DirectionalLight(0xffffff, 3);
    sun.castShadow = true;
    sun.position.set(0, 600, 0);
    sun.shadow.mapSize.set(512, 512);
    Object.assign(sun.shadow.camera, { left: -140, right: 140, top: 140, bottom: -140, near: 10, far: 1500 });
    const box = new gpu.BoxGeometry(1, 1, 1);
    const wall = new gpu.Mesh(box, new gpu.MeshBasicMaterial({ color: 0x000000 }));
    wall.scale.set(400, 400, 1);
    wall.position.z = -WALL - 0.5;
    const roof = new gpu.Mesh(box, wall.material);
    roof.scale.set(270, 1, 270);
    roof.position.y = 100;
    roof.castShadow = true;
    scene.add(sun, sun.target, wall, roof);
    const camera = new gpu.PerspectiveCamera(40, 2, 0.5, 60_000);
    camera.updateMatrixWorld();
    ATMOSPHERE.fogHaze.set(1.4e-4, 1.4e-4, 1.4e-4);
    ATMOSPHERE.fogHazeLight.set(6, 5, 3);
    ATMOSPHERE.fogSun.set(0, 1, 0);
    GRAPHICS.settings.streetAir = "high";
    const extra = air.streetHaze(1.4e-4, air.STREET_VISIBILITY);
    const phase = (1 - air.EVEN_SHARE) * hazePhase(0) + air.EVEN_SHARE / (4 * Math.PI);
    const wanted = (lit) => {
      let sum = 0;
      for (let x = 0.05; x < WALL; x += 0.1)
        sum += air.shaftWeight(lit, extra, air.shaftFade(x)) * Math.exp(-1.4e-4 * (1 + extra) * x) * 0.1;
      return sum * 1.4e-4 * phase * 5;
    };
    const measure = async (lit, street, moment = 0) => {
      roof.visible = !lit;
      pass.update(camera, { sun, hasShadows: true, openness: 1, headlamps: [], street, moment });
      composer.begin();
      composer.drawWorld(scene, camera, true);
      composer.street(true);
      const { width, height, texture } = pass.target;
      const bytesPerRow = Math.ceil((width * 8) / 256) * 256;
      const buffer = r.device.createBuffer({
        size: bytesPerRow * height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = r.device.createCommandEncoder();
      const source = { texture: r.gpuTexture(texture) };
      encoder.copyTextureToBuffer(source, { buffer, bytesPerRow }, [width, height]);
      r.device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const halves = new Uint16Array(buffer.getMappedRange());
      const at = ((height / 2) * bytesPerRow) / 2 + (width / 2) * 4;
      const light = gpu.DataUtils.fromHalfFloat(halves[at + 1]);
      const depth = gpu.DataUtils.fromHalfFloat(halves[at + 3]);
      buffer.destroy();
      return { light, depth };
    };
    for (const lit of [1, 0]) {
      const { light, depth } = await measure(lit);
      results.push({ antialias, lit, off: Math.abs(light - wanted(lit)) / wanted(1), depth });
    }
    // Same depth, sun, and low visibility. Only the layer between the
    // observer and the wall changes. A roof must still cast a volume shadow.
    const fog = 3.912 / 1300;
    ATMOSPHERE.fogHaze.set(fog, fog, fog);
    const ground = (await measure(1, 0)).light;
    const high = (await measure(1, -50)).light;
    const shadow = (await measure(0, 0)).light;
    const drift = (await measure(1, 0, 40000)).light;
    results.push({ antialias, ground, high, shadow, drift });
  }
  return results;
}

/**
 * 隙間の陰 (src/world/contactShade.ts) on a floor along the foot of a wall, without the sun: the share of
 * the skylight left at a few distances (m) from the wall, read from the pass's own target.
 */
async function checkContactShade() {
  const gpu = await import("./src/gpu/index.ts");
  const { FrameComposer } = await import("./src/render/frame.ts");
  const { GRAPHICS } = await import("./src/device.ts");
  const { ContactShade, STRENGTH } = await import("./src/world/contactShade.ts");
  const results = [];
  for (const antialias of [false, true]) {
    const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias });
    await r.init();
    r.setSize(512, 256);
    const composer = new FrameComposer(r);
    const pass = new ContactShade(r, composer.target);
    composer.streetPasses.push(pass);
    const scene = new gpu.Scene();
    const material = new gpu.MeshBasicMaterial({ color: 0x888888 });
    const put = (size, at) => {
      const box = new gpu.Mesh(new gpu.BoxGeometry(...size), material);
      box.position.set(...at);
      scene.add(box);
    };
    put([200, 1, 200], [0, -0.5, 0]);
    put([200, 20, 1], [0, 10, -0.5]);
    // The road's paint, 2.5 cm over the asphalt, and a pole standing 45 cm off the wall.
    put([1.5, 0.0005, 0.15], [-2, 0.025, 3]);
    put([0.3, 9, 0.3], [3, 4.5, 0.6]);
    const camera = new gpu.PerspectiveCamera(40, 2, 0.5, 60_000);
    camera.position.set(0, 3, 9);
    camera.lookAt(0, 0, 2);
    camera.updateMatrixWorld();
    const sun = new gpu.DirectionalLight(0xffffff, 0);
    sun.position.set(0, 600, 0);
    GRAPHICS.settings.contactShade = "high";
    pass.update(camera, { sun, sky: new gpu.HemisphereLight(0xffffff, 0x444444, 1), hasShadows: false });
    composer.begin();
    composer.drawWorld(scene, camera, true);
    composer.street(true);
    const { width, height, texture } = pass.target;
    const bytesPerRow = Math.ceil((width * 8) / 256) * 256;
    const buffer = r.device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = r.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: r.gpuTexture(texture) }, { buffer, bytesPerRow }, [width, height]);
    r.device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const halves = new Uint16Array(buffer.getMappedRange());
    const openAt = (x, y) =>
      1 - (1 - gpu.DataUtils.fromHalfFloat(halves[(y * bytesPerRow) / 2 + x * 4])) / STRENGTH;
    const at = (x, y, z) => {
      const p = new gpu.Vector3(x, y, z).project(camera);
      return openAt(Math.floor(((p.x + 1) / 2) * width), Math.floor(((1 - p.y) / 2) * height));
    };
    const onFloor = (z) => at(0.1, 0, z);
    const foot = onFloor(0.05);
    const near = onFloor(0.5);
    const far = onFloor(2.5);
    // The picture's bottom corner is bare floor: nothing may darken the picture's edge.
    const edge = openAt(0, height - 1);
    // The darkest across the paint and its two edges.
    const paint = Math.min(...Array.from({ length: 60 }, (_, i) => at(-2, 0, 2.8 + i * 0.008)));
    const behindPole = at(2.5, 1.2, 0);
    buffer.destroy();
    results.push({ antialias, foot, near, far, edge, paint, behindPole });
  }
  return results;
}

/** A lit lamp in the shade of its street keeps its light, dim as it is by day; the wall beside it does not. */
async function checkLampsShine() {
  const gpu = await import("./src/gpu/index.ts");
  const { readPixels } = await import("./src/render/renderer.ts");
  const { FrameComposer } = await import("./src/render/frame.ts");
  const { SHINES, UntonemappedBasicMaterial } = await import("./src/render/untonemapped.ts");
  const { GRAPHICS } = await import("./src/device.ts");
  const { ContactShade } = await import("./src/world/contactShade.ts");
  const { StreetBounce } = await import("./src/world/streetBounce.ts");
  const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias: true });
  await r.init();
  r.setSize(256, 128);
  const composer = new FrameComposer(r);
  const scene = new gpu.Scene();
  const put = (size, at, material) => {
    const box = new gpu.Mesh(new gpu.BoxGeometry(...size), material);
    box.position.set(...at);
    box.castShadow = true;
    scene.add(box);
  };
  const wall = new gpu.MeshBasicMaterial({ color: 0x888888 });
  put([200, 1, 200], [0, -0.5, 0], wall);
  put([12, 40, 200], [-9, 20, 0], wall);
  put([12, 40, 200], [9, 20, 0], wall);
  put([6, 40, 1], [0, 20, -4], wall);
  put([0.6, 0.6, 0.1], [0, 1, -3.4], new UntonemappedBasicMaterial({ color: 0x902010, opacity: SHINES }));
  const camera = new gpu.PerspectiveCamera(40, 2, 0.5, 60_000);
  camera.position.set(0, 1, 2);
  camera.lookAt(0, 1, -3);
  camera.updateMatrixWorld();
  const sun = new gpu.DirectionalLight(0xffffff, 0);
  sun.position.set(0, 600, 0);
  const sky = new gpu.HemisphereLight(0xffffff, 0x444444, 1);
  const shade = new ContactShade(r, composer.target);
  const bounce = new StreetBounce(r, composer.target, scene);
  composer.streetPasses.push(bounce, shade);
  const shots = [];
  for (const [streetBounce, contactShade] of [
    ["off", "off"],
    ["on", "high"],
  ]) {
    Object.assign(GRAPHICS.settings, { streetBounce, contactShade });
    shade.update(camera, { sun, sky, hasShadows: false });
    bounce.update(camera, { sun, sky, day: 1, street: 0 });
    composer.begin();
    composer.drawWorld(scene, camera, true);
    composer.street(true);
    const px = await readPixels(r, composer.toDisplay(composer.target.texture, 256, 128), 256, 128);
    const at = (x, y) => Array.from(px.slice((y * 256 + x) * 4, (y * 256 + x) * 4 + 3));
    shots.push({ lamp: at(128, 64), wall: at(158, 64) });
  }
  return shots;
}

/** Isolate ground bounce on a +Z wall. The middle pixel is at (0, 2, -6).
 * The same wall and camera keep the renderer's studio light constant. */
async function checkGroundBounce() {
  const gpu = await import("./src/gpu/index.ts");
  const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias: false });
  await r.init();
  const scene = new gpu.Scene();
  const wall = new gpu.Mesh(
    new gpu.PlaneGeometry(4, 4),
    new gpu.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }),
  );
  wall.position.set(0, 2, -6);
  scene.add(wall);
  const camera = new gpu.PerspectiveCamera(45, 1, 0.1, 20);
  camera.position.y = 2;
  const disk = { x: 0, y: 0, z: -2, radius: 4, r: 0.9, g: 0.25, b: 0.05 };
  const cases = [
    ["off", null],
    ["lit", disk],
    ["cleared", null],
    ["below", { ...disk, y: 4 }],
    ["behind", { ...disk, z: -10 }],
    ["dark", { ...disk, r: 0, g: 0, b: 0 }],
  ];
  const results = [];
  for (const samples of [1, 4]) {
    // Read linear rgba16float before tone mapping and grain. Each copy has just one row.
    const target = new gpu.RenderTarget(17, 17, { type: gpu.HalfFloatType, samples });
    r.setRenderTarget(target);
    const buffer = r.device.createBuffer({
      size: cases.length * 8,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    for (const [i, [, light]] of cases.entries()) {
      if (light) scene.bounce.push(light);
      r.render(scene, camera);
      const encoder = r.device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture: r.gpuTexture(target.texture), origin: [8, 8] },
        { buffer, offset: i * 8 },
        [1, 1],
      );
      r.device.queue.submit([encoder.finish()]);
      scene.bounce.length = 0;
    }
    await buffer.mapAsync(GPUMapMode.READ);
    const halves = new Uint16Array(buffer.getMappedRange());
    const rgb = (i) => Array.from(halves.subarray(4 * i, 4 * i + 3), gpu.DataUtils.fromHalfFloat);
    results.push({ samples, ...Object.fromEntries(cases.map(([name], i) => [name, rgb(i)])) });
    buffer.destroy();
    target.dispose();
  }
  return results;
}

/** A red lamp stands on a floor: a smooth floor shows it in the sky's place, a rough one is left as it was. */
async function checkStreetMirror() {
  const gpu = await import("./src/gpu/index.ts");
  const { vec4 } = await import("./src/gpu/shader.ts");
  const { readPixels } = await import("./src/render/renderer.ts");
  const { FrameComposer } = await import("./src/render/frame.ts");
  const { GRAPHICS } = await import("./src/device.ts");
  const { StreetMirror } = await import("./src/world/streetMirror.ts");
  const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias: true });
  await r.init();
  const [width, height] = [512, 256];
  r.setSize(width, height);
  const composer = new FrameComposer(r);
  const mirror = new StreetMirror(r, composer.target);
  composer.streetPasses.push(mirror);
  const sky = new gpu.RenderTarget(64, 32, {
    type: gpu.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: true,
  });
  const grey = new gpu.NodeMaterial();
  grey.fragmentNode = vec4(0.4, 0.4, 0.4, 1);
  grey.fog = false;
  r.renderEnvironment(grey, sky);
  const scene = new gpu.Scene();
  scene.environment = sky.texture;
  const floor = new gpu.MeshStandardMaterial({ color: 0x101010 });
  const lamp = new gpu.MeshBasicMaterial({ color: new gpu.Color(3, 0, 0) });
  for (const [size, at, material] of [
    [[200, 1, 200], [0, -0.5, 0], floor],
    [[2, 6, 0.5], [0, 3, -6], lamp],
  ]) {
    const box = new gpu.Mesh(new gpu.BoxGeometry(...size), material);
    box.position.set(...at);
    scene.add(box);
  }
  const camera = new gpu.PerspectiveCamera(50, 2, 0.5, 60_000);
  camera.position.set(0, 1.5, 6);
  camera.lookAt(0, 1, -6);
  camera.updateMatrixWorld();
  const shots = {};
  for (const [name, setting, roughness] of [
    ["smoothOff", "off", 0.05],
    ["smooth", "high", 0.05],
    ["wetOff", "off", 0.32],
    ["wet", "high", 0.32],
    ["roughOff", "off", 0.95],
    ["rough", "high", 0.95],
    ["leftOut", "high", 0.05],
  ]) {
    floor.roughness = roughness;
    floor.mirrorsStreet = name !== "leftOut";
    GRAPHICS.settings.streetMirror = setting;
    mirror.update(camera, scene.environment, 1);
    composer.begin();
    composer.drawWorld(scene, camera, true);
    composer.street(true);
    const px = await readPixels(r, composer.toDisplay(composer.target.texture, width, height), width, height);
    const at = (x, z) => {
      const p = new gpu.Vector3(x, 0, z).project(camera);
      // The rows come from the bottom up (readPixels).
      const [column, row] = [Math.floor(((p.x + 1) / 2) * width), Math.floor(((p.y + 1) / 2) * height)];
      return Array.from(px.slice((row * width + column) * 4, (row * width + column) * 4 + 3));
    };
    shots[name] = { before: at(0, -3), aside: at(3.5, -3) };
  }
  return shots;
}

/** Whether a mesh that asks (src/gpu/occlusion.ts) is told that it shows: beside a wall, behind it, half behind it, and beside it again. */
async function checkOcclusion() {
  const gpu = await import("./src/gpu/index.ts");
  const { FrameComposer } = await import("./src/render/frame.ts");
  const results = [];
  for (const antialias of [false, true]) {
    const r = new gpu.WebGPURenderer({ canvas: document.createElement("canvas"), antialias });
    await r.init();
    r.setSize(64, 64);
    const composer = new FrameComposer(r);
    const scene = new gpu.Scene();
    const camera = new gpu.PerspectiveCamera(60, 1, 0.5, 60_000);
    const sight = new gpu.OcclusionQuery();
    sight.camera = camera;
    const material = new gpu.MeshBasicMaterial({ color: 0x3366ff });
    for (const x of [-3, 3]) {
      const water = new gpu.Mesh(new gpu.BoxGeometry(2, 2, 2), material);
      water.position.set(x, 0, -30);
      water.renderOrder = 20;
      water.occlusion = sight;
      scene.add(water);
    }
    // Made after the water and farther along the list: only the order drawn in lets it hide the water.
    const wall = new gpu.Mesh(new gpu.BoxGeometry(12, 12, 1), new gpu.MeshBasicMaterial({ color: 0x888888 }));
    scene.add(wall);
    const seen = [];
    for (const x of [30, 0, 6, 30]) {
      wall.position.set(x, 0, -10);
      for (let i = 0; i < 3; i++) {
        composer.begin();
        composer.drawWorld(scene, camera, true);
        await r.device.queue.onSubmittedWorkDone();
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      seen.push(sight.seen);
    }
    sight.dispose();
    results.push(seen);
  }
  return results;
}

const preload = `(${observeErrors.toString()})()`;
const browser = await launch(new URL("assets.html#models/car.glb", base).href, {
  preload,
  port: Number(process.env.QA_CDP_PORT ?? 9433),
});
async function check(fn) {
  const progress = process.env.QA_GPU_PROGRESS === "1";
  if (progress) process.stderr.write(JSON.stringify({ stage: fn.name, at: new Date().toISOString() }) + "\n");
  try {
    return await browser.evaluate(`(${fn.toString()})()`);
  } catch (error) {
    throw new Error(`WebGPU ${fn.name} failed`, { cause: error });
  }
}
try {
  await browser.sleep(500);
  const hasViewer = await check(waitForViewer);
  assert.ok(hasViewer, "car preview did not load");
  const result = await check(checkRendering);
  assert.ok(result, "browser context closed during WebGPU checks");
  assert.equal(result.byteLength, 37 * 19 * 4);
  assert.ok(result.top[0] > result.top[1] && result.bottom[1] > result.bottom[0], JSON.stringify(result));
  const lens = await check(checkLens);
  assert.deepEqual(lens.off, { mid: 144, alpha: 255, centre: 144, corner: 128, dark: 0, white: 255 });
  assert.deepEqual(lens.again, lens.off);
  assert.ok(
    lens.on.centre > 144 && lens.on.centre <= 158 && lens.on.mid === lens.on.centre,
    JSON.stringify(lens),
  );
  assert.ok(lens.on.dark <= 1 && lens.on.white >= 254 && lens.on.corner < 128, JSON.stringify(lens));
  const sky = await check(checkSky);
  for (const { elevation, most } of sky)
    assert.ok(most < 0.03, `the sky at ${elevation}°: GPU and CPU differ by ${most}`);
  const air = await check(checkStreetAir);
  for (const sample of air) {
    const isMist = "ground" in sample;
    if (isMist) {
      const { ground, high, shadow, drift } = sample;
      assert.ok(ground > high && shadow < high && drift > high && drift !== ground, JSON.stringify(sample));
      continue;
    }
    const { antialias, lit, off, depth } = sample;
    const where = `${lit ? "open" : "shaded"} air, ${antialias ? 4 : 1} samples`;
    assert.ok(off < 0.03, `${where}: GPU and CPU differ by ${off}`);
    assert.ok(Math.abs(depth - 60) < 0.2, `${where}: the wall 60 m off reads ${depth}`);
  }
  const shade = await check(checkContactShade);
  for (const { antialias, ...open } of shade) {
    const { foot, near, far, edge, paint, behindPole } = open;
    const where = `contact shade, ${antialias ? 4 : 1} samples: ${JSON.stringify(open)}`;
    assert.ok(foot < 0.8 && near > foot + 0.1, where);
    assert.ok(far > 0.95 && edge > 0.95, where);
    // Paint is no board lying on the road, and a pole lays no wide band on the wall behind it.
    assert.ok(paint > 0.95 && behindPole > 0.95, where);
  }
  const [plain, shaded] = await check(checkLampsShine);
  const lamps = JSON.stringify({ plain, shaded });
  // The grain moves a pixel by a few steps.
  assert.ok(Math.abs(plain.lamp[0] - shaded.lamp[0]) < 8, `lamp: ${lamps}`);
  assert.ok(shaded.wall[0] < plain.wall[0] - 15, `wall by the lamp: ${lamps}`);
  const mirror = await check(checkStreetMirror);
  const seen = JSON.stringify(mirror);
  const redder = ({ before: [r, g] }) => r - g;
  const apart = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  assert.ok(redder(mirror.smooth) > redder(mirror.smoothOff) + 60, `a lamp in a smooth floor: ${seen}`);
  assert.ok(redder(mirror.wet) > redder(mirror.wetOff) + 20, `a lamp in a wet floor: ${seen}`);
  // The grain moves a pixel by a few steps.
  assert.ok(apart(mirror.rough.before, mirror.roughOff.before) < 8, `a rough floor: ${seen}`);
  assert.ok(
    apart(mirror.leftOut.before, mirror.smoothOff.before) < 8,
    `a floor that mirrors no street: ${seen}`,
  );
  assert.ok(apart(mirror.smooth.aside, mirror.smoothOff.aside) < 8, `the sky beside the lamp: ${seen}`);
  const groundBounce = await check(checkGroundBounce);
  for (const shot of groundBounce) {
    const where = `ground bounce, ${shot.samples} samples: ${JSON.stringify(shot)}`;
    const [red, green, blue] = shot.lit.map((v, i) => v - shot.off[i]);
    assert.ok(red > 0.005 && red > 2 * green && green > 2 * blue && blue >= 0, where);
    for (const name of ["cleared", "below", "behind", "dark"])
      assert.ok(apart(shot[name], shot.off) < 0.001, `${name}: ${where}`);
  }
  const occlusion = await check(checkOcclusion);
  for (const seen of occlusion) assert.deepEqual(seen, [true, false, true, true], "hidden meshes");
  await browser.evaluate(
    `Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="ワイヤーフレーム").click()`,
  );
  await browser.sleep(300);
  assert.deepEqual(await browser.evaluate("window.faults"), []);
  process.stdout.write(
    JSON.stringify({
      ...result,
      lens,
      sky,
      air,
      shade,
      lamps: { plain, shaded },
      mirror,
      groundBounce,
      occlusion,
    }) + "\n",
  );
} finally {
  await browser.close();
}
