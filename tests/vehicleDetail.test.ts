import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  Camera,
  DataTexture,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Scene,
  Vector3,
  type Object3D,
} from "../src/gpu";
import { program } from "../src/gpu/program";
import { UniformLayout } from "../src/gpu/shader";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import { detailVehicle, vehicleDetailAt } from "../src/game/vehicleDetail";
import { detailClothing } from "../src/world/clothDetail";
import { detailCabin } from "../src/game/cabinDetail";
import { wearCabin } from "../src/game/cabinWear";
import { MonorailTrains } from "../src/world/monorailTrains";
import { MONORAIL_CAR, MONORAIL_HANG } from "../src/world/railViaductAssumptions";
import { detailCharms, detailPhone, detailStroller } from "../src/world/personalDetail";
import { chainParts } from "../src/world/chainParts";
import { CHAIN_IDS, CHAIN_SHEET } from "../src/world/chainSpotsData";
import { FRONT_WHEEL_RADIUS, REAR_WHEEL_RADIUS } from "../src/world/strollerModel";
import { wearCharms, wearPhone, wearStroller } from "../src/world/propWear";

const loader = new GLTFLoader();
beforeAll(async () => {
  const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
  loader.setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
});
afterAll(() => vi.unstubAllGlobals());
const load = (name: string) => loader.parseAsync(readFileSync("public/models/" + name + ".glb"));
function parts(scene: Object3D) {
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    const mesh = o instanceof Mesh;
    if (mesh) meshes.push(o);
  });
  return meshes;
}

const byMaterial = (root: Object3D, name: string) =>
  parts(root).find((m) => (m.material as MeshStandardMaterial).name === name)!;
const triangles = (root: Object3D) => parts(root).reduce((n, p) => n + p.geometry.index!.count / 3, 0);

describe("the swinging and hand-held models", () => {
  it("keeps both charm attachment loops intact and the brocade inside its 10 mm thick body", async () => {
    const { scene, materials } = await load("mirror_charms");
    const before = parts(scene);
    const loops = ["CharmLoop", "OmamoriCord", "CharmFur"].map((name) => byMaterial(scene, name).geometry);
    const cloth = byMaterial(scene, "OmamoriBrocade");
    const old = cloth.geometry;
    const tri = triangles(scene);
    detailCharms(scene);
    wearCharms(materials);
    expect(parts(scene)).toHaveLength(before.length);
    expect(triangles(scene) - tri).toBeLessThan(650);
    for (const [i, name] of ["CharmLoop", "OmamoriCord", "CharmFur"].entries())
      expect(byMaterial(scene, name).geometry).toBe(loops[i]);
    expect(cloth.geometry.index!.count).toBe(old.index!.count * 4);
    cloth.geometry.computeBoundingBox();
    const box = cloth.geometry.boundingBox!;
    expect(box.max.z).toBeGreaterThan(0.00451);
    expect(box.max.z).toBeLessThan(0.005);
    expect(box.min.z).toBeGreaterThan(-0.005);
    expect((cloth.material as MeshStandardMaterial).roughnessMap).toBeInstanceOf(DataTexture);
    expect(byMaterial(scene, "CharmScarf").geometry.attributes.position.count).toBeGreaterThan(160);
    expect(materials.find((m) => m.name === "CharmFur")?.normalMap).toBeTruthy();
  });

  it("leaves the phone flash and live display alone and keeps the two lenses inside their rings", async () => {
    const { scene, materials } = await load("smartphone");
    const before = parts(scene);
    const screen = byMaterial(scene, "PhoneScreen").geometry;
    const light = byMaterial(scene, "PhoneFlash").geometry;
    const lens = byMaterial(scene, "PhoneLens");
    const prior = lens.geometry;
    const tri = triangles(scene);
    detailPhone(scene);
    wearPhone(materials);
    expect(parts(scene)).toHaveLength(before.length);
    expect(triangles(scene) - tri).toBeLessThan(400);
    expect(byMaterial(scene, "PhoneScreen").geometry).toBe(screen);
    expect(byMaterial(scene, "PhoneFlash").geometry).toBe(light);
    const { normal, position, color } = lens.geometry.attributes;
    expect(position.count).toBeGreaterThan(prior.attributes.position.count);
    expect(color.count).toBe(position.count);
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      const radial = Math.hypot(
        position.getX(i) - 0.02175,
        Math.min(Math.abs(y - 0.059), Math.abs(y - 0.0465)),
      );
      const inside = radial <= 0.00441 && position.getZ(i) >= -0.00633 && normal.getZ(i) < -0.9;
      if (!inside) throw new Error("Invalid lens profile");
    }
    expect(byMaterial(scene.clone(true), "PhoneLens").geometry).toBe(lens.geometry);
  });

  it("retains the handle, child, hinges, pivot hierarchy, tread radii and common geometry of stroller clones", async () => {
    const { scene, materials } = await load("stroller");
    const before = parts(scene).map((mesh) => ({ mesh, geometry: mesh.geometry }));
    const pivots = new Map<Object3D, { position: Vector3; parent: Object3D | null }>();
    scene.traverse((p) => pivots.set(p, { position: p.position.clone(), parent: p.parent }));
    const tri = triangles(scene);
    detailStroller(scene);
    for (const m of materials) wearStroller(m, 0);
    expect(parts(scene)).toHaveLength(before.length);
    expect(triangles(scene) - tri).toBeLessThan(1800);
    for (const [part, saved] of pivots) {
      expect(part.parent).toBe(saved.parent);
      expect(part.position).toEqual(saved.position);
    }
    const copy = scene.clone(true);
    const changed = before.filter(({ mesh, geometry }) => mesh.geometry !== geometry);
    expect(changed).toHaveLength(5);
    const canopy = byMaterial(scene.getObjectByName("StrollerCanopy")!, "StrollerFabric");
    expect(changed.some(({ mesh }) => mesh === canopy)).toBe(true);
    for (const { mesh, geometry } of changed) {
      const wheel = mesh !== canopy;
      if (!wheel) continue;
      expect(copy.getObjectByName(mesh.name)).toBeInstanceOf(Mesh);
      expect((copy.getObjectByName(mesh.name) as Mesh).geometry).toBe(mesh.geometry);
      const front = mesh.name.startsWith("StrollerFront");
      const radius = front ? FRONT_WHEEL_RADIUS : REAR_WHEEL_RADIUS;
      const { position, uv } = mesh.geometry.attributes;
      let maxRadius = 0;
      for (let i = 0; i < position.count; i++) {
        const distance = Math.hypot(position.getY(i), position.getZ(i));
        maxRadius = Math.max(maxRadius, distance);
        const hub = i >= geometry.attributes.position.count;
        const onTread = hub && (distance >= radius * 0.65 || uv.getX(i) >= 0.5);
        if (onTread) throw new Error("Spoke on the tread");
      }
      expect(maxRadius).toBeCloseTo(radius, 4);
    }
  });

  it("projects relief keys onto the same pay machine and mirrored fuel pump sheet cells", async () => {
    const { scene } = await load("chain_parts");
    const fittings = chainParts(scene);
    const modified = [...fittings.entries()].filter(([, faces]) => faces.some((f) => f.mat === "Trim"));
    expect(modified.map(([name]) => name)).toEqual([
      "Window",
      "Door",
      "Bins",
      "PayMachine",
      "Pillar",
      "Pump",
      "CanopyLamp",
    ]);
    for (const [name, kind, count] of [
      ["PayMachine", "pay", 14],
      ["Pump", "pump", 6],
    ] as const) {
      const cell = CHAIN_SHEET.art[kind];
      const keys = fittings.get(name)!.filter((p) => p.mat === "Art" && p.idx.length > 12);
      expect(keys).toHaveLength(count);
      for (const key of keys) {
        expect(key.idx.length / 3).toBeLessThan(30);
        const sides = new Set<number>();
        for (let i = 0; i < key.pos.length / 3; i++) {
          const u = key.uvs[2 * i] * CHAIN_SHEET.width;
          const v = key.uvs[2 * i + 1] * CHAIN_SHEET.row * CHAIN_IDS.length;
          const inside = u > cell.x && u < cell.x + cell.w && v > cell.y && v < cell.y + cell.h;
          if (!inside) throw new Error("Key left its texture cell");
          const side = Math.sign(key.pos[3 * i + 2]);
          const faceWidth = kind === "pay" ? 0.505 : 0.85;
          const uOfFace = cell.x + 1 + (0.5 + (side * key.pos[3 * i]) / faceWidth) * (cell.w - 2);
          const mirrored = Math.abs(u - uOfFace) > 0.001;
          if (mirrored) throw new Error("Key label reversed");
          sides.add(side);
        }
        expect(sides.size).toBe(1);
      }
    }
  });
});

describe("vehicle and clothing detail on the shipped models", () => {
  it("sews the moving leather rim without a second transparent layer or changes to the instruments", async () => {
    const { scene, materials } = await load("cockpit");
    const wheel = scene.getObjectByName("SteeringWheel")!;
    const meshes = parts(scene);
    const rim = parts(wheel).find((m) => (m.material as MeshStandardMaterial).name === "RimLeather")!;
    const original = rim.geometry;
    const rest = meshes.filter((mesh) => mesh !== rim).map((mesh) => ({ mesh, geometry: mesh.geometry }));
    const lamps = materials
      .filter((m) => m.name.startsWith("Lamp_"))
      .map((m) => ({ m, value: m.emissiveIntensity }));
    const leather = rim.material as MeshStandardMaterial;
    leather.transparent = true;
    leather.opacity = 0.6;
    leather.depthWrite = false;
    detailCabin(scene);
    wearCabin(scene);
    expect(parts(scene)).toHaveLength(meshes.length);
    expect(parts(wheel)).toContain(rim);
    for (const { mesh, geometry } of rest) expect(mesh.geometry).toBe(geometry);
    expect(lamps.length).toBeGreaterThan(0);
    for (const { m, value } of lamps) {
      expect(m.emissiveIntensity).toBe(value);
      expect(m.normalMap).toBeNull();
    }
    const m = rim.material as MeshStandardMaterial;
    expect(m.opacity).toBe(0.6);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(m.map).toBe(leather.map);
    expect(m.normalMap).toBeInstanceOf(DataTexture);
    expect(m.normalMap?.generateMipmaps).toBe(true);
    expect(materials.find((part) => part.name === "Seat")?.roughnessMap).toBeInstanceOf(DataTexture);
    const { names } = program(rim, m, "mesh", null, false, new UniformLayout());
    expect(names).toContain("color");
    const { position, normal, uv, color } = rim.geometry.attributes;
    expect(position.count).toBeGreaterThan(original.attributes.position.count);
    expect(uv.count).toEqual(position.count);
    expect(color.count).toEqual(position.count);
    const stitches = Array.from({ length: position.count }, (_, i) => i).filter((i) => color.getX(i) > 1.5);
    expect(stitches.length).toBeGreaterThan(200);
    for (const i of stitches) {
      const p = new Vector3().fromBufferAttribute(position, i);
      const n = new Vector3().fromBufferAttribute(normal, i);
      const radius = Math.hypot(p.x, p.y);
      const onInside = radius > 0.164 && radius < 0.171 && Math.abs(p.z) < 0.008;
      const inverted = n.dot(p) >= 0;
      if (!onInside || inverted) throw new Error("Stitch outside the inner lip or inverted");
    }
  });

  it("keeps suspended fittings inside the clearance envelope and both moving batches in step", async () => {
    const { scene } = await load("monorail_car");
    const world = new Scene();
    const trains = new MonorailTrains(world, async () => scene);
    await trains.ready();
    const batches = parts(world);
    expect(batches).toHaveLength(2);
    const body = world.getObjectByName("monorail-body") as InstancedMesh;
    const glass = world.getObjectByName("monorail-glass") as InstancedMesh;
    const originalCount = (name: string) =>
      parts(scene.getObjectByName(name)!).reduce((n, p) => n + p.geometry.attributes.position.count, 0);
    expect(glass.geometry.attributes.position.count).toBe(originalCount("Glass"));
    const { position, finish } = body.geometry.attributes;
    const original = originalCount("Body");
    expect(position.count).toBeGreaterThan(original);
    expect(finish.count).toBe(position.count);
    const shader = program(
      body,
      body.material as MeshStandardMaterial,
      "mesh",
      null,
      false,
      new UniformLayout(),
    );
    expect(shader.names).toContain("finish");
    expect(shader.names).toContain("instanceMatrix");
    const car = MONORAIL_CAR.value;
    let lowest = 0,
      widest = 0,
      front = 0,
      metal = 0;
    for (let i = original; i < position.count; i++) {
      lowest = Math.min(lowest, position.getY(i));
      widest = Math.max(widest, Math.abs(position.getX(i)));
      front = Math.max(front, position.getZ(i));
      metal = Math.max(metal, finish.getY(i));
    }
    expect(lowest).toBeGreaterThan(-MONORAIL_HANG.value);
    expect(widest * 2).toBeLessThanOrEqual(car.maxWidth);
    expect(front).toBeLessThan(car.bodyLength / 2 + 0.03);
    expect(metal).toBeGreaterThan(0.6);
    const x = Array.from({ length: 101 }, (_, i) => 5 * i - 250);
    trains.setTracks([{ n: x.length, x, z: x.map(() => 0), soffit: x.map(() => 11) }], () => false, 0, {
      x: 0,
      z: 0,
    });
    trains.update(new Camera(), 0.1);
    expect(body.count).toBe(2);
    expect(glass.count).toBe(body.count);
    expect(glass.instanceMatrix.array).toEqual(body.instanceMatrix.array);
    trains.dispose();
  });

  it.each(["bus", "truck8t", "truck10t", "ambulance"])(
    "%s folds a recessed grille in place, shared by close copies only",
    async (kind) => {
      const { scene } = await load(kind);
      const meshes = parts(scene);
      const vent = meshes.find(
        (m) => (m.material as MeshStandardMaterial).name === (kind === "bus" ? "Louvre" : "Grille"),
      )!;
      const flat = vent.geometry;
      detailVehicle(scene, kind);
      const near = vent.geometry;
      expect(parts(scene)).toHaveLength(meshes.length);
      expect(near.index!.count).toBeGreaterThan(flat.index!.count);
      expect(near.index!.count / 3).toBeLessThan(5000);
      const { position, normal, uv } = near.attributes;
      expect(uv.count).toBe(position.count);
      const smooth = Array.from({ length: normal.count }, (_, i) =>
        Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)),
      );
      expect(Math.min(...smooth)).toBeGreaterThan(0.99);
      const clone = vent.clone();
      const change = vehicleDetailAt(clone)!;
      change(50);
      expect(clone.geometry).toBe(flat);
      expect(vent.geometry).toBe(near);
      change(8);
      expect(clone.geometry).toBe(near);
    },
  );

  it.each([
    "car",
    "bus",
    "ambulance",
    "truck8t",
    "truck10t",
    "police_patrol",
    "police_unmarked",
    "motorbike",
    "police_shirobai",
    "bicycle",
  ])("%s adds moulded optics without overwriting the lamp images or emission", async (kind) => {
    const { scene, materials } = await load(kind);
    const lamp = materials.find((m) => m.name === "HeadLamp")!;
    const apertures = parts(scene)
      .filter((mesh) => mesh.material === lamp)
      .map((mesh) => ({ mesh, original: mesh.geometry }));
    const { map, emissiveMap, emissiveIntensity } = lamp;
    detailVehicle(scene, kind);
    expect(lamp.map).toBe(map);
    expect(lamp.emissiveMap).toBe(emissiveMap);
    expect(lamp.emissiveIntensity).toBe(emissiveIntensity);
    expect(lamp.normalMap).toBeInstanceOf(DataTexture);
    expect(lamp.normalMap?.generateMipmaps).toBe(true);
    expect(lamp.clone().normalMap).toBe(lamp.normalMap);
    let bulge = 0;
    for (const { mesh, original } of apertures) {
      const p = original.attributes.position;
      const q = mesh.geometry.attributes.position;
      // A small lens may have only perimeter vertices in the original. Its crown is in
      // the new midpoints, which must remain within 3 mm of their original edge as well.
      const vertices = Array.from({ length: p.count }, (_, i) => new Vector3().fromBufferAttribute(p, i));
      const points = vertices.slice();
      const refined = q.count > p.count;
      if (refined) {
        const idx = original.index!;
        const edges = new Set<string>();
        for (let i = 0; i < idx.count; i++) {
          const a = idx.getX(i),
            b = idx.getX(i % 3 === 2 ? i - 2 : i + 1);
          const key = [Math.min(a, b), Math.max(a, b)].join(",");
          const first = !edges.has(key);
          if (first) points.push(vertices[a].clone().lerp(vertices[b], 0.5));
          edges.add(key);
        }
      }
      expect(points).toHaveLength(q.count);
      for (const [i, point] of points.entries()) {
        const delta = point.distanceTo(new Vector3().fromBufferAttribute(q, i));
        bulge = Math.max(bulge, delta);
      }
    }
    expect(bulge).toBeGreaterThan(0.0001);
    expect(bulge).toBeLessThan(0.00301);
    expect(materials.find((m) => m.name === "Glass")?.normalMap).not.toBe(lamp.normalMap);
  });

  it.each(["human", "police", "police_rider", "motorbike", "police_shirobai"])(
    "%s keeps skin, joints and soles fixed under its textured cloth",
    async (kind) => {
      const { scene, materials } = await load(kind);
      const before = parts(scene).map((mesh) => ({ mesh, copy: mesh.geometry.clone() }));
      detailClothing(scene);
      const fabric = materials.filter((m) => m.roughnessMap instanceof DataTexture);
      expect(fabric.length).toBeGreaterThan(0);
      let displacement = 0;
      for (const { mesh, copy } of before) {
        const { position, uv1 } = mesh.geometry.attributes;
        expect(uv1?.array).toEqual(copy.attributes.uv1?.array);
        const movable = uv1 && fabric.includes(mesh.material as MeshStandardMaterial);
        for (let i = 0; i < position.count; i++) {
          const p = copy.attributes.position;
          const delta = Math.hypot(
            position.getX(i) - p.getX(i),
            position.getY(i) - p.getY(i),
            position.getZ(i) - p.getZ(i),
          );
          const shifted = !movable && delta > 0;
          if (shifted) throw new Error("Non-cloth part moved");
          displacement = Math.max(displacement, delta);
        }
      }
      const articulated = !["motorbike", "police_shirobai"].includes(kind);
      if (articulated) expect(displacement).toBeGreaterThan(0.001);
      expect(displacement).toBeLessThan(0.00351);
    },
  );
});
