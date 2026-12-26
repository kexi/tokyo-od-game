// The 2025 open 3D Tiles from PLATEAU's Tokyo LOD1 feed. Pin the two child sets:
// a change to -latest must not silently move the building cameras between rounds.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { B3DMLoaderBase } from "3d-tiles-renderer/core";
import { LocalFrame } from "../../src/geo/frame";
import { decodeDraco, type DracoModule } from "../../src/gpu/decodeDraco";
import { GLTFLoader } from "../../src/gpu/gltf";
import { Matrix4, Vector3 } from "../../src/gpu/math";
import { Mesh } from "../../src/gpu/scene";
import { readBuildingRecords, RECORD_KEYS } from "../../src/world/buildingRecords";
import { roofShapeSteps } from "../../src/world/rooftopPlan";

const sources = {
  "13101":
    "https://assets.cms.plateau.reearth.io/assets/3f/e07412-5455-40c0-9f64-2ac43086a209/13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod1/tileset.json",
  "13102":
    "https://assets.cms.plateau.reearth.io/assets/cf/ccca91-acfc-4e01-b114-a56f63c2cd6b/13102_chuo-ku_pref_2025_citygml_1_op_bldg_3dtiles_13102_chuo-ku_lod1/tileset.json",
};
const dir = join(import.meta.dirname, "../../.qa/tokyo-geometry");
const origin = [35.6813763, 139.7660621, 40] as const;
const radiusM = 650;
const frame = new LocalFrame(...origin);
const b3dm = new B3DMLoaderBase();
const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
const loader = new GLTFLoader().setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
const up = new Matrix4().makeRotationX(Math.PI / 2);

type Tile = {
  children?: Tile[];
  content?: { uri: string };
  boundingVolume: { region: number[] };
  transform?: number[];
};

async function cached(url: URL, file: string) {
  const path = join(dir, file);
  if (existsSync(path)) return new Uint8Array(readFileSync(path)).buffer;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const data = await response.arrayBuffer();
  writeFileSync(path, new Uint8Array(data));
  return data;
}

// The parent tiles are simplified mixtures. A complete leaf holds each whole building.
// Conservative metres per radian for the rough cut. Only the exact local test selects rows.
function* leaves(tile: Tile): Generator<string> {
  if (tile.transform) throw new Error("Unexpected transformed tile");
  if (tile.children?.length) {
    for (const child of tile.children) yield* leaves(child);
    return;
  }
  const [w, s, e, n] = tile.boundingVolume.region;
  const [lat, lon] = origin.map((v) => (v * Math.PI) / 180);
  const dx = Math.max(0, lon - e, w - lon) * 5_100_000;
  const dz = Math.max(0, lat - n, s - lat) * 6_300_000;
  const outside = Math.hypot(dx, dz) > radiusM;
  if (outside) return;
  const path = tile.content?.uri;
  const isLeaf = path && /^data\/data\d+\.b3dm$/.test(path);
  if (!isLeaf) throw new Error(`Unexpected leaf ${path}`);
  yield path;
}

async function readTile(file: string, bytes: ArrayBuffer) {
  const { batchTable, featureTable, glbBytes } = b3dm.parse(bytes);
  const { scene } = await loader.parseAsync(glbBytes.slice());
  Object.assign(scene, { batchTable });
  const rtc = featureTable.getData("RTC_CENTER", 1, "FLOAT", "VEC3") as unknown as ArrayLike<number> | null;
  if (rtc) scene.position.add(new Vector3(rtc[0], rtc[1], rtc[2]));
  scene.updateMatrix();
  scene.matrix.multiply(up).decompose(scene.position, scene.quaternion, scene.scale);
  scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    if (o instanceof Mesh) meshes.push(o);
  });
  const column = <T>(key: string) => batchTable.getPropertyArray(key) as unknown as T[];
  const ids = column<string>(RECORD_KEYS.id);
  const names = column<string | null>(RECORD_KEYS.name);
  const usages = column<string | null>(RECORD_KEYS.usage);
  const types = column<string | null>(RECORD_KEYS.class);
  const heights = column<number | null>("bldg:measuredHeight");
  const rows = [];
  for (const mesh of meshes) {
    const { records } = readBuildingRecords(scene, mesh);
    if (!records) throw new Error(`Missing building records in ${file}`);
    const { geometry } = mesh;
    const m = new Matrix4().multiplyMatrices(frame.ecefToLocal, mesh.matrixWorld);
    const position = geometry.getAttribute("position");
    const batch = geometry.getAttribute("_batchid");
    const v = new Vector3();
    const shapes = roofShapeSteps(
      {
        count: position.count,
        index: geometry.getIndex()?.array ?? null,
        at(i, into) {
          v.set(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(m);
          into[0] = v.x;
          into[1] = v.y;
          into[2] = v.z;
        },
        idAt: (i) => Math.round(batch.getX(i)),
      },
      () => true,
    );
    let step = shapes.next();
    while (!step.done) step = shapes.next();
    for (const shape of step.value) {
      const { id, edges } = shape;
      const xs = edges.filter((_, i) => i % 2 === 0);
      const zs = edges.filter((_, i) => i % 2 === 1);
      const x = (Math.min(...xs) + Math.max(...xs)) / 2;
      const z = (Math.min(...zs) + Math.max(...zs)) / 2;
      const distance = Math.hypot(x, z);
      const outside = distance > radiusM;
      if (outside) continue;
      const { lat, lon } = frame.toGeodetic(new Vector3(x, shape.base, z));
      const facts = {
        usage: records.usage[id],
        zone: records.zone[id],
        storeys: records.storeys[id],
        tallM: shape.y - shape.base,
      };
      rows.push({
        key: ids[id],
        file,
        origin,
        shape,
        facts,
        name: names?.[id],
        usage: usages?.[id],
        type: types?.[id],
        measuredHeight: heights?.[id],
        seed: records.seed[id],
        d: +distance.toFixed(1),
        lat: +lat.toFixed(7),
        lon: +lon.toFixed(7),
      });
    }
  }
  return rows;
}

mkdirSync(dir, { recursive: true });
const rows = [];
for (const [code, source] of Object.entries(sources)) {
  const data = await cached(new URL(source), `lod1-${code}.json`);
  const { root }: { root: Tile } = JSON.parse(new TextDecoder().decode(data));
  for (const path of leaves(root)) {
    const file = `lod1-${code}-${basename(path)}`;
    rows.push(...(await readTile(file, await cached(new URL(path, source), file))));
  }
}
rows.sort((a, b) => a.d - b.d || a.key.localeCompare(b.key, "en"));
const invalid =
  rows.length === 0 ||
  new Set(rows.map((row) => row.key)).size !== rows.length ||
  rows.some((row) => !row.key || !Number.isFinite(row.d));
if (invalid) throw new Error("Missing or duplicate PLATEAU building IDs");
writeFileSync(join(dir, "facades.json"), JSON.stringify(rows));
process.stdout.write(JSON.stringify({ buildings: rows.length, radiusM, origin }) + "\n");
