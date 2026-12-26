import { DataTexture, LinearFilter, Vector4 } from "../gpu";
import { uniform, renderGroup } from "../gpu/shader";
import { WHEEL_LAYOUT } from "../physics/carBody";
import { carriagewayWidth, laneCentreOffset } from "./laneChange";
import type { RoadGraph, Segment } from "./roads";

// A rolling 96 m square. Ground and elevated carriageways have separate paths (R/G).
// B and A hold fresh tread and its premultiplied elevation, to keep it on one deck.
const SIZE = 768,
  PIXELS = 8;
export const SPAN = SIZE / PIXELS;
export const ELEVATION_SPAN = 160,
  DATUM = 60;
type Point = { x: number; y: number; z: number };
type Wheels = readonly (readonly [number, number])[];
type Pose = Point & { yaw: number; step: number };
const STRIDE = SIZE * 4;
export const trackOrigin = uniform(new Vector4()).setGroup(renderGroup);
export const trackMap = new DataTexture(new Uint8Array(4), 1, 1);
trackMap.minFilter = LinearFilter;
trackMap.magFilter = LinearFilter;

export function laneTracks(segment: Segment) {
  const single = segment.oneway === 0 && carriagewayWidth(segment) < 5.5;
  const centres: number[] = [];
  if (single) centres.push(0);
  else
    for (let i = 0; i < segment.lanes; i++) {
      const d = laneCentreOffset(segment, i);
      centres.push(d);
      const both = segment.oneway === 0;
      if (both) centres.push(-d);
    }
  return centres.flatMap((c) => [c - WHEEL_LAYOUT[1][0], c + WHEEL_LAYOUT[1][0]]);
}
type End = { segment: Segment; dir: number };
const eligibleEnd = (e: End) =>
  !e.segment.line.tunnel && !e.segment.closed && (!e.segment.oneway || e.dir === e.segment.oneway);
const pointAt = (graph: RoadGraph, { segment, dir }: End, d: number) => {
  const { pos, dir: forward } = graph.sample(segment, dir > 0 ? d : segment.length - d);
  return { pos, forward: forward.multiplyScalar(dir) };
};
function turnLane({ segment }: End, left: boolean) {
  const middle = segment.oneway === 0 && carriagewayWidth(segment) < 5.5;
  if (middle) return 0;
  return laneCentreOffset(segment, left ? 0 : Math.max(segment.lanes - 1, 0));
}
/** Join the in- and outbound lanes by tangents on the same level. The paired
 * tracks bend with the tangent, so the outside wheel travels farther. */
export function turnPrints(graph: RoadGraph, entry: End, exit: End) {
  const a = entry.segment,
    b = exit.segment;
  const invalid = a === b || !!a.elev !== !!b.elev || !eligibleEnd(entry) || !eligibleEnd(exit);
  if (invalid) return [];
  const reach = Math.min(
    17,
    0.46 * a.length,
    0.46 * b.length,
    4.5 + Math.max(carriagewayWidth(a), carriagewayWidth(b)) * 0.54,
  );
  const tooShort = reach < 4;
  if (tooShort) return [];
  const from = pointAt(graph, entry, a.length - reach),
    to = pointAt(graph, exit, reach);
  const u = from.forward,
    v = to.forward;
  const sharp = Math.abs(u.dot(v)) > 0.72;
  if (sharp) return [];
  const left = u.z * v.x > u.x * v.z;
  const p = turnLane(entry, left),
    q = turnLane(exit, left);
  const ax = from.pos.x + u.z * p,
    az = from.pos.z - u.x * p;
  const bx = to.pos.x + v.z * q,
    bz = to.pos.z - v.x * q;
  const handle = 0.395 * Math.hypot(ax - bx, az - bz);
  const cx = ax + u.x * handle,
    cz = az + u.z * handle,
    dx = bx - v.x * handle,
    dz = bz - v.z * handle;
  const pair = [-WHEEL_LAYOUT[1][0], WHEEL_LAYOUT[1][0]].map((offset) => {
    const path = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16,
        s = 1 - t;
      const evalCurve = (p0: number, p1: number, p2: number, p3: number) =>
        s * s * s * p0 + 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t * p3;
      const tangent = (p0: number, p1: number, p2: number, p3: number) =>
        s * s * (p1 - p0) + 2 * s * t * (p2 - p1) + t * t * (p3 - p2);
      const x = tangent(ax, cx, dx, bx),
        z = tangent(az, cz, dz, bz),
        d = offset / (Math.hypot(x, z) || 1);
      path.push({ x: evalCurve(ax, cx, dx, bx) + z * d, z: evalCurve(az, cz, dz, bz) - x * d });
    }
    return path;
  });
  return pair;
}
export class SnowTracks {
  readonly pixels = new Uint8Array(SIZE * STRIDE);
  x = Infinity;
  z = Infinity;
  step = 0;
  private graph: RoadGraph | null = null;
  private last = new WeakMap<object, Pose>();
  private thaw = 0;
  private elapsed = 0;
  private dirty = false;
  private data: Uint8Array | null = null;
  private stamp(px: number, pz: number, channel: number, level: number, pressureScale: number) {
    const live = channel === 2;
    const radius = live ? 1.7 : 4.8 + pressureScale * 1.8;
    const x0 = Math.max(0, Math.floor(px - radius)),
      x1 = Math.min(SIZE - 1, Math.ceil(px + radius));
    const z0 = Math.max(0, Math.floor(pz - radius)),
      z1 = Math.min(SIZE - 1, Math.ceil(pz + radius));
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - px) ** 2 + (z - pz) ** 2;
        // Repeated passes push slush out beyond the contact patch. A single new print stays narrow.
        const falloff = 1 - d2 / (radius * radius);
        const pressure = live ? Math.min(1, falloff * 1.7) : falloff / (1 + d2 * 0.17);
        const i = (z * SIZE + x) * 4 + channel;
        const v = Math.round(pressure * (live ? 255 : 218 * pressureScale));
        const stronger = v > this.pixels[i];
        if (!stronger) continue;
        this.pixels[i] = v;
        if (live) this.pixels[i + 1] = Math.round(level * v);
        this.dirty = true;
      }
  }
  private stroke(
    x: number,
    z: number,
    bx: number,
    bz: number,
    channel: number,
    level = 0,
    pressureScale = 1,
  ) {
    const dx = bx - x,
      dz = bz - z;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) * PIXELS));
    for (let k = 0; k <= steps; k++) {
      const px = (x - this.x + (dx * k) / steps) * PIXELS - 0.5,
        pz = (z - this.z + (dz * k) / steps) * PIXELS - 0.5;
      const inBounds = px >= -8 && px <= SIZE + 8 && pz >= -8 && pz <= SIZE + 8;
      if (inBounds) this.stamp(px, pz, channel, level, pressureScale);
    }
  }
  private lanes(graph: RoadGraph) {
    const junctions = new Set<number>();
    for (const segment of graph.segments) {
      const { pts, line } = segment;
      if (line.tunnel) continue;
      const margin = line.width + 2;
      let tracks: number[] | undefined;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1],
          b = pts[i];
        const outside =
          Math.min(a.x, b.x) > this.x + SPAN + margin ||
          Math.max(a.x, b.x) < this.x - margin ||
          Math.min(a.z, b.z) > this.z + SPAN + margin ||
          Math.max(a.z, b.z) < this.z - margin;
        if (outside) continue;
        junctions.add(segment.from);
        junctions.add(segment.to);
        tracks ??= laneTracks(segment);
        const dx = b.x - a.x,
          dz = b.z - a.z,
          length = Math.hypot(dx, dz) || 1;
        for (const [index, offset] of tracks.entries()) {
          const x = (dz * offset) / length,
            z = (-dx * offset) / length;
          // The two wheels share a lane's traffic. A rarely used outside lane
          // retains more of the pack than the main through route.
          const pair = Math.floor(index / 2);
          const pressure = 0.8 + 0.21 * Math.cos(pair * 2.4 + segment.lanes * 0.9);
          this.stroke(a.x + x, a.z + z, b.x + x, b.z + z, segment.elev ? 1 : 0, 0, pressure);
        }
      }
    }
    for (const node of junctions) {
      const ids = graph.nodes.get(node) ?? [];
      const junction = ids.length >= 3 && ids.length <= 6;
      if (!junction) continue;
      const sample = graph.segments[ids[0]];
      const point = sample.from === node ? sample.pts[0] : sample.pts.at(-1)!;
      const far =
        Math.max(Math.abs(point.x - this.x - SPAN / 2), Math.abs(point.z - this.z - SPAN / 2)) >
        SPAN / 2 + 16;
      if (far) continue;
      for (const i of ids)
        for (const j of ids) {
          const a = graph.segments[i],
            b = graph.segments[j];
          const paths = turnPrints(
            graph,
            { segment: a, dir: a.from === node ? -1 : 1 },
            { segment: b, dir: b.from === node ? 1 : -1 },
          );
          for (const path of paths)
            for (let k = 1; k < path.length; k++) {
              const s = path[k - 1],
                e = path[k];
              this.stroke(s.x, s.z, e.x, e.z, a.elev ? 1 : 0, 0, 0.91);
            }
        }
    }
  }
  private move(x: number, z: number) {
    const dx = Math.round((x - this.x) * PIXELS),
      dz = Math.round((z - this.z) * PIXELS);
    const old = this.pixels;
    this.data ??= new Uint8Array(old.length);
    const shifted = this.data;
    shifted.fill(0);
    // Copy only the live pair. Recompute the road paths when the road graph is replaced.
    for (let row = Math.max(-dz, 0); row < Math.min(SIZE, SIZE - dz); row++) {
      for (let col = Math.max(-dx, 0); col < Math.min(SIZE, SIZE - dx); col++) {
        const to = row * STRIDE + col * 4,
          from = to + dz * STRIDE + dx * 4;
        shifted[to + 2] = old[from + 2];
        shifted[to + 3] = old[from + 3];
      }
    }
    old.set(shifted);
    this.x = x;
    this.z = z;
    this.dirty = true;
  }
  /** The physical hubs follow the same pose in reverse. A warp or a skipped car must never join two paths. */
  trace(key: object, p: Point, yaw: number, wheels: Wheels = WHEEL_LAYOUT) {
    const outside =
      Math.abs(p.x - this.x - SPAN / 2) > SPAN / 2 + 4 || Math.abs(p.z - this.z - SPAN / 2) > SPAN / 2 + 4;
    if (outside) return;
    const old = this.last.get(key);
    this.last.set(key, { x: p.x, y: p.y, z: p.z, yaw, step: this.step });
    if (!old) return;
    const distance = Math.hypot(old.x - p.x, old.z - p.z);
    const discontinuous =
      old.step !== this.step - 1 || distance > 8 || distance < 0.001 || Math.abs(old.y - p.y) > 1.8;
    if (discontinuous) return;
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      oc = Math.cos(old.yaw),
      os = Math.sin(old.yaw);
    const level = Math.min(1, Math.max(0, (p.y + DATUM) / ELEVATION_SPAN));
    for (const [x, z] of wheels) {
      this.stroke(
        old.x + x * oc + z * os,
        old.z - x * os + z * oc,
        p.x + x * c + z * s,
        p.z - x * s + z * c,
        2,
        level,
      );
    }
  }
  begin(dt: number, focus: Point, graph: RoadGraph | null, falling: boolean) {
    this.elapsed += dt;
    const move = Math.abs(focus.x - this.x - SPAN / 2) > 10 || Math.abs(focus.z - this.z - SPAN / 2) > 10;
    const skip = !move && graph === this.graph && this.elapsed < 1 / 15;
    if (skip) return false;
    this.step++;
    if (falling) this.thaw += this.elapsed;
    this.elapsed = 0;
    const refresh = move || this.graph !== graph;
    if (refresh) {
      this.move(Math.round(focus.x) - SPAN / 2, Math.round(focus.z) - SPAN / 2);
      this.graph = graph;
      if (graph) this.lanes(graph);
    }
    const refill = this.thaw >= 2;
    if (refill) {
      this.thaw = 0;
      for (let i = 2; i < this.pixels.length; i += 4) {
        const b = this.pixels[i];
        if (!b) continue;
        const next = Math.max(0, b - 8);
        this.pixels[i] = next;
        this.pixels[i + 1] = Math.round((this.pixels[i + 1] * next) / b);
        this.dirty = true;
      }
    }
    return true;
  }
  publish() {
    if (!this.dirty) return;
    this.dirty = false;
    trackMap.image = { width: SIZE, height: SIZE, data: this.pixels };
    trackMap.needsUpdate = true;
    trackOrigin.value.set(this.x, this.z, 1 / SPAN, 1);
  }
}
let current: SnowTracks | undefined;
export function resetTracks() {
  current = undefined;
  trackOrigin.value.w = 0;
}
export function wheelPrints(
  dt: number,
  camera: Point,
  graph: RoadGraph | null,
  cover: number,
  falling: boolean,
  draw: (tracks: SnowTracks) => void,
) {
  const melted = cover <= 0;
  if (melted) {
    if (current) resetTracks();
    return;
  }
  current ??= new SnowTracks();
  const ready = current.begin(dt, camera, graph, falling);
  if (!ready) return;
  draw(current);
  current.publish();
}
