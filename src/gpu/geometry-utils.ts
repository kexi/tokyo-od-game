import type { BufferGeometry } from "./geometry";

/** The bytes of a geometry's arrays (an interleaved buffer once), as three's BufferGeometryUtils counts. */
export function estimateBytesUsed(geometry: BufferGeometry): number {
  let bytes = 0;
  const seen = new Set<ArrayBufferView>();
  for (const attribute of Object.values(geometry.attributes)) {
    if (seen.has(attribute.array)) continue;
    seen.add(attribute.array);
    bytes += attribute.array.byteLength;
  }
  const index = geometry.index;
  if (index) bytes += index.array.byteLength;
  return bytes;
}
