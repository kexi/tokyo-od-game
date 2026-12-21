import { STATION_STRIDE, ST, type XwChunk, type XwTileRun } from "../expressway/format";

/** A chunk of an entrance ramp and the distance from the mouth at its first station (m). */
export type RampLink = { chunk: XwChunk; d0: number };

/**
 * How close a seamed run's start (its `parentS`) must be to a chunk's last station for the chain to go
 * on in that run (m). Named so the Mac edition reads the same value (native/ExpresswayRules.cmake).
 */
export const SEAM_REACH_M = 1;

/** The run distance of a chunk's last station. */
export const lastS = (c: XwChunk): number => c.st[c.st.length - STATION_STRIDE + ST.s];

/**
 * An entrance ramp's chunks from its ground end up to `maxM` m: the run's chunks through `next`,
 * then the run seamed onto its end (a ramp is cut into runs at a structure's or a level's edge),
 * and so on. Stops at the first chunk not in `chunks` (not read yet).
 */
export function rampChain(
  chunks: ReadonlyMap<string, XwChunk>,
  runs: Iterable<XwTileRun>,
  run: string,
  maxM: number,
): RampLink[] {
  const out: RampLink[] = [];
  const seams = [...runs].filter((r) => r.start.kind === "seam");
  const seen = new Set<string>();
  let id: string | null = `${run}:0`;
  let d = 0;
  while (id !== null && d < maxM && !seen.has(id)) {
    seen.add(id);
    const chunk = chunks.get(id);
    if (!chunk) break;
    const s1 = lastS(chunk);
    out.push({ chunk, d0: d });
    d += s1 - chunk.st[ST.s];
    if (chunk.next) {
      id = chunk.next;
      continue;
    }
    const child = seams.find(
      (r) => r.start.parent === chunk.run && Math.abs((r.start.parentS ?? -1) - s1) < SEAM_REACH_M,
    );
    id = child ? `${child.id}:0` : null;
  }
  return out;
}
