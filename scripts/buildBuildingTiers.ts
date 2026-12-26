/**
 * Input: paired terminal PLATEAU b3dm cache files named lod1-*.b3dm and
 * lod2-*.b3dm. Only their building IDs and measured geometry are used.
 * LOD2 material images and intermediate, incomplete wall tiles stay out.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { ecefToGeodetic } from "../src/geo/ellipsoid";
import { LocalFrame } from "../src/geo/frame";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { Matrix4, Vector3 } from "../src/gpu/math";
import { idSeed } from "../src/world/buildingRecords";
import { isOverRoof, roofShapeSteps, roofSides, type RoofShape } from "../src/world/rooftopPlan";
import type { TowerTier } from "../src/world/buildingTiers";

type Batch = { gml_id: string[]; "bldg:class"?: string[]; "bldg:usage"?: string[] };
type Primitive = {
  extensions: {
    KHR_draco_mesh_compression: {
      bufferView: number;
      attributes: { POSITION: number; _BATCHID: number };
    };
  };
};
type Document = {
  extensions: { CESIUM_RTC: { center: [number, number, number] } };
  nodes: { translation?: number[]; rotation?: number[]; matrix?: number[]; scale?: number[] }[];
  meshes: { primitives: Primitive[] }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
};
type Candidate = { frame: LocalFrame; shape: RoofShape; faces: Vector3[][] };

const directory = process.argv[2];
const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});

function* primitives(file: string) {
  const bytes = readFileSync(join(directory, file));
  const batch = 28 + bytes.readUInt32LE(12) + bytes.readUInt32LE(16);
  const end = batch + bytes.readUInt32LE(20);
  const table: Batch = JSON.parse(bytes.toString("utf8", batch, end));
  const glb = end + bytes.readUInt32LE(24);
  const data = glb + 20 + bytes.readUInt32LE(glb + 12);
  const doc: Document = JSON.parse(bytes.toString("utf8", glb + 20, data));
  const hasTransform = doc.nodes.some((n) => n.translation || n.rotation || n.scale || n.matrix);
  if (hasTransform || !doc.extensions?.CESIUM_RTC) throw new Error(`Unsupported local frame in ${file}`);
  const [x, y, z] = doc.extensions.CESIUM_RTC.center;
  const ecef = new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationX(Math.PI / 2));
  for (const mesh of doc.meshes)
    for (const primitive of mesh.primitives) {
      const compressed = primitive.extensions.KHR_draco_mesh_compression;
      const { POSITION, _BATCHID: feature } = compressed.attributes;
      const view = doc.bufferViews[compressed.bufferView];
      const offset = data + 8 + (view.byteOffset ?? 0);
      const decoded = decodeDraco(draco, {
        data: bytes.subarray(offset, offset + view.byteLength),
        attributes: { POSITION, feature },
      });
      const pos = decoded.attributes.POSITION;
      const idAt = (i: number) => Math.round(decoded.attributes.feature[i]);
      const at = (i: number) => new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(ecef);
      yield { table, idAt, at, index: decoded.indices, count: pos.length / 3 };
    }
}

function collectBuildings(files: string[]) {
  const blocks = new Map<string, Candidate>();
  const duplicate = new Set<string>();
  for (const file of files)
    for (const { table, idAt, at, index, count } of primitives(file)) {
      const p = at(0);
      const { lat, lon } = ecefToGeodetic(p.x, p.y, p.z);
      const frame = new LocalFrame(lat, lon, 0);
      const roofs = roofShapeSteps(
        {
          count,
          idAt,
          index,
          at: (i, v) => {
            const point = at(i).applyMatrix4(frame.ecefToLocal);
            v[0] = point.x;
            v[1] = point.y;
            v[2] = point.z;
          },
        },
        () => true,
      );
      let result = roofs.next();
      while (!result.done) result = roofs.next();
      for (const shape of result.value) {
        const id = shape.id;
        const key = table.gml_id[id];
        const excluded =
          !key ||
          shape.y - shape.base < 38 ||
          shape.area < 750 ||
          table["bldg:class"]?.[id]?.includes("無壁舎") ||
          table["bldg:usage"]?.[id] === "運輸倉庫施設";
        if (excluded || !roofSides(shape.edges)) continue;
        if (blocks.has(key)) duplicate.add(key);
        blocks.set(key, { shape, frame, faces: [] });
      }
    }
  for (const key of duplicate) blocks.delete(key);
  return blocks;
}

function gatherTops(files: string[], blocks: Map<string, Candidate>) {
  for (const file of files)
    for (const { table, idAt, at, index } of primitives(file)) {
      const byId = table.gml_id.map((key) => blocks.get(key));
      for (let i = 0; i < index.length; i += 3) {
        const block = byId[idAt(index[i])];
        if (!block) continue;
        const map = (n: number) => at(n).applyMatrix4(block.frame.ecefToLocal);
        block.faces.push([map(index[i]), map(index[i + 1]), map(index[i + 2])]);
      }
    }
}

function levelsOf(faces: Vector3[][]) {
  const floors: { y: number; area: number }[] = [];
  let bottom = Infinity,
    top = -Infinity;
  for (const [a, b, c] of faces) {
    const low = Math.min(a.y, b.y, c.y),
      high = Math.max(a.y, b.y, c.y);
    bottom = Math.min(bottom, low);
    top = Math.max(top, high);
    const area = ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)) / 2;
    const horizontal = area > 0.005 && high - low <= 0.35;
    if (horizontal) floors.push({ y: (a.y + b.y + c.y) / 3, area });
  }
  const levels: typeof floors = [];
  for (const floor of floors.toSorted((a, b) => a.y - b.y)) {
    const last = levels.at(-1);
    const adjacent = last && floor.y - last.y <= 0.35;
    if (!adjacent) {
      levels.push(floor);
      continue;
    }
    last.y = (last.y * last.area + floor.y * floor.area) / (last.area + floor.area);
    last.area += floor.area;
  }
  return { bottom, top, levels };
}

// Clip the measured mesh at the podium. Discarding whole triangles below
// the cut would open every tall wall running from the ground to the crown.
function clipWall(face: Vector3[], bottom: number) {
  const polygon: Vector3[] = [];
  for (let i = 0; i < 3; i++) {
    const a = face[i],
      b = face[(i + 1) % 3];
    const above = a.y >= bottom;
    if (above) polygon.push(a);
    const crossing = above !== b.y >= bottom;
    if (crossing) polygon.push(a.clone().lerp(b, (bottom - a.y) / (b.y - a.y)));
  }
  return polygon;
}

function extract(key: string, { frame, shape, faces }: Candidate, bank: number[]): TowerTier | undefined {
  const { base, area, edges } = shape;
  const { bottom, top, levels } = levelsOf(faces);
  const coverage = levels.reduce((sum, l) => sum + l.area, 0) / area;
  const complete = Math.abs(bottom - base) <= 1 && top - base >= 60 && coverage >= 0.78 && coverage <= 1.3;
  if (!complete) return;
  // Require both a sizeable terrace and a sizeable upper floor. A little
  // plant room or aerial on an otherwise plain roof is not a setback.
  const terrace = levels.find((l) => l.y >= base + 16 && l.y < shape.y + 2 && l.area >= area * 0.09);
  if (!terrace || !levels.some((l) => l.y >= terrace.y + 9 && l.area >= area * 0.075)) return;
  const podium = base + Math.round((terrace.y - base - 0.42) * 100) / 100;
  const xs = edges.filter((_, i) => i % 2 === 0),
    zs = edges.filter((_, i) => i % 2 === 1);
  const bounds = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as const;
  const mx = (bounds[0] + bounds[2]) / 2,
    mz = (bounds[1] + bounds[3]) / 2;
  const coords: number[] = [];
  let anchored = false;
  const normal = new Vector3();
  for (const face of faces) {
    const polygon = clipWall(face, podium);
    for (let n = 2; n < polygon.length; n++) {
      const tri = [polygon[0], polygon[n - 1], polygon[n]];
      const [a, b, c] = tri.map(
        (p) =>
          new Vector3(
            Math.round((p.x - mx) * 100),
            Math.round((p.y - base) * 100),
            Math.round((p.z - mz) * 100),
          ),
      );
      const collapsed = normal.crossVectors(b.clone().sub(a), c.clone().sub(a)).lengthSq() === 0;
      if (collapsed) continue;
      for (const p of tri) {
        const inBox =
          p.x >= bounds[0] - 2 && p.x <= bounds[2] + 2 && p.z >= bounds[1] - 2 && p.z <= bounds[3] + 2;
        if (!inBox) return;
        anchored ||= Math.abs(p.y - podium) < 0.01;
      }
      coords.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  }
  const tooLarge = coords.length > 9 * 8000 || coords.some((v) => Math.abs(v) > 32767);
  if (tooLarge || !anchored || !isOverRoof(edges, mx, mz)) return;
  const offset = bank.length;
  for (const v of coords) bank.push(v);
  const { lat, lon, h } = frame.origin;
  return {
    seed: idSeed(key),
    frame: [lat, lon, h],
    box: [bounds[0], base, bounds[1], bounds[2], shape.y, bounds[3]],
    podium,
    top,
    offset,
    size: coords.length,
  };
}

const files = readdirSync(directory)
  .toSorted()
  .filter((f) => f.endsWith(".b3dm"));
const blocks = collectBuildings(files.filter((f) => f.startsWith("lod1-")));
gatherTops(
  files.filter((f) => f.startsWith("lod2-")),
  blocks,
);
const bank: number[] = [];
const entries: TowerTier[] = [];
for (const [key, block] of blocks) {
  const record = extract(key, block, bank);
  if (record) entries.push(record);
}
if (!entries.length) throw new Error("No matching PLATEAU terminal tiles with qualifying roof levels");
const out = "public/data/plateau/";
writeFileSync(out + "tiers.bin", Int16Array.from(bank));
writeFileSync(out + "tiers.json", JSON.stringify(entries, null, 2) + "\n");
process.stdout.write(
  JSON.stringify({
    candidates: blocks.size,
    buildings: entries.length,
    triangles: bank.length / 9,
    bytes: bank.length * 2,
  }) + "\n",
);
