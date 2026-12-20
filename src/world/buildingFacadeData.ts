import {
  BufferAttribute,
  Float16BufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Vector3,
  type TypedArray,
} from "../gpu";
import { type FeetInput, type FeetOutput, runFeet } from "./buildingFeet";
import type { BuildingRecords } from "./buildingRecords";
import { facadeAttributeSteps } from "./facadeData";
import { signWallSteps, type SignCandidate, type SignWalls } from "./signWalls";

export type BuildingAttribute = {
  array: TypedArray;
  itemSize: number;
  normalized: boolean;
  count: number;
  stride: number;
  offset: number;
  interleaved: boolean;
  halfFloat: boolean;
};
export type BuildingFacadeInput = {
  position: BuildingAttribute;
  ids: BuildingAttribute | null;
  matrix: number[];
  /** The tile's building records by feature id (the district rules read them), or none. */
  records: BuildingRecords | null;
  /** The triangles' vertices, for the walls the 袖看板 hang on. Absent or null: a mesh without an index. */
  index?: Uint16Array | Uint32Array | null;
  /** The ground the feet rule takes the walls down to (buildingFeet.ts). Absent or null: the rule is off. */
  feet?: FeetInput | null;
};
export type BuildingFacadeData = {
  ecef: Float32Array;
  facade: Float32Array;
  /** The walls of the buildings that carry 袖看板 (signWalls.ts), or null when none does. */
  signs: SignWalls | null;
  /** What the feet rule did (buildingFeet.ts): the vertices to move on the main thread. Absent or null: it was off. */
  feet?: FeetOutput | null;
};

function attribute(input: BuildingAttribute): BufferAttribute | InterleavedBufferAttribute {
  const { array, itemSize, normalized, stride, offset } = input;
  if (input.interleaved)
    return new InterleavedBufferAttribute(new InterleavedBuffer(array, stride), itemSize, offset, normalized);
  if (input.halfFloat) return new Float16BufferAttribute(array, itemSize, normalized);
  return new BufferAttribute(array, itemSize, normalized);
}

/** Reads normalized and interleaved attributes through the same Three getters as the original. */
export function* buildingFacadeSteps(input: BuildingFacadeInput): Generator<void, BuildingFacadeData> {
  const position = attribute(input.position);
  const ids = input.ids ? attribute(input.ids) : null;
  const matrix = new Matrix4().fromArray(input.matrix);
  const vertex = new Vector3();
  const world = new Float64Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const isChunkStart = i % 4096 === 0;
    if (isChunkStart) yield;
    vertex.fromBufferAttribute(position, i).applyMatrix4(matrix);
    world[i * 3] = vertex.x;
    world[i * 3 + 1] = vertex.y;
    world[i * 3 + 2] = vertex.z;
  }
  // The façade is decided from the vertices as PLATEAU has them (its base, storeys, the tile's seed).
  const plain = Float32Array.from(world);
  // Then the walls down to the drawn ground: the ECEF copy (the landmark cut) and the main thread's
  // geometry get the lowered ones, the façade only how far each vertex went. Why not yielding inside:
  // it is one pass and a read every few metres of wall; only the fallback (no worker) runs it here.
  yield;
  const featureIds = ids && input.feet ? new Int32Array(position.count) : null;
  if (ids && featureIds) for (let i = 0; i < position.count; i++) featureIds[i] = Math.round(ids.getX(i));
  const index = input.index ?? null;
  const feet =
    input.feet && featureIds ? runFeet(world, featureIds, index, matrix.clone().invert(), input.feet) : null;
  yield;
  const isMoved = feet !== null && feet.moved.length > 0;
  const ecef = isMoved ? Float32Array.from(world) : plain;
  const sunk = isMoved ? new Float32Array(position.count) : null;
  if (sunk && feet?.feet && featureIds) for (const i of feet.moved) sunk[i] = feet.feet[featureIds[i]];
  const candidates: SignCandidate[] = [];
  const facade = yield* facadeAttributeSteps(
    position.count,
    plain,
    ids ? (i) => ids.getX(i) : null,
    input.records,
    candidates,
    sunk,
  );
  if (!ids) return { ecef, facade, signs: null, feet };
  const signs = yield* signWallSteps(
    position.count,
    (i, into) => {
      vertex.fromBufferAttribute(position, i).applyMatrix4(matrix);
      into[0] = vertex.x;
      into[1] = vertex.y;
      into[2] = vertex.z;
    },
    (i) => Math.round(ids.getX(i)),
    // The vertices as PLATEAU has them (the position attribute, not `world`): the signs stand on the
    // storeys the façade draws from PLATEAU's base, not on the skirt.
    input.index ?? null,
    candidates,
  );
  return { ecef, facade, signs, feet };
}

export function computeBuildingFacade(input: BuildingFacadeInput): BuildingFacadeData {
  const steps = buildingFacadeSteps(input);
  for (;;) {
    const result = steps.next();
    if (result.done) return result.value;
  }
}
