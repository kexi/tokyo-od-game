import { type BufferAttribute, BufferGeometry, InstancedBufferGeometry } from "./geometry";
import { InstancedMesh, type Mesh } from "./scene";

type Slot = {
  source: BufferAttribute;
  array: BufferAttribute["array"];
  version: number;
  buffer: GPUBuffer;
  count: number;
};

const triangleIndex = Symbol("triangles");
const wireIndex = Symbol("wire");
type Slots = Map<string | symbol, Slot>;

function lines(source: BufferAttribute, indexed: boolean): Uint32Array {
  const count = Math.floor(source.count / 3);
  const data = new Uint32Array(count * 6);
  const tri = indexed ? source.array : null;
  for (let i = 0; i < count; i++) {
    const a = tri?.[3 * i] ?? 3 * i;
    const b = tri?.[3 * i + 1] ?? 3 * i + 1;
    const c = tri?.[3 * i + 2] ?? 3 * i + 2;
    data[6 * i] = data[6 * i + 5] = a;
    data[6 * i + 1] = data[6 * i + 2] = b;
    data[6 * i + 3] = data[6 * i + 4] = c;
  }
  return data;
}

/**
 * A device keeps one set of buffers per geometry, plus instance data per batch.
 * A road batch can disappear while another still references the same lamp geometry.
 */
export class Vertices {
  private readonly owners = new WeakMap<EventTarget, Slots>();
  private liveGeometries = 0;
  /** What the pass being encoded has bound: neighbours in the draw order often share a geometry. */
  private readonly bound: GPUBuffer[] = [];
  private boundIndex: GPUBuffer | null = null;
  private readonly collected = new FinalizationRegistry(() => this.liveGeometries--);

  constructor(private readonly device: GPUDevice) {}

  get geometries(): number {
    return this.liveGeometries;
  }

  private slots(owner: EventTarget): Slots {
    const previous = this.owners.get(owner);
    if (previous) return previous;
    const slots: Slots = new Map();
    this.owners.set(owner, slots);
    const isGeometry = owner instanceof BufferGeometry;
    if (isGeometry) {
      this.liveGeometries++;
      this.collected.register(owner, undefined, owner);
    }
    owner.addEventListener(
      "dispose",
      () => {
        for (const { buffer } of slots.values()) buffer.destroy();
        if (isGeometry) {
          this.collected.unregister(owner);
          this.liveGeometries--;
        }
        this.owners.delete(owner);
      },
      { once: true },
    );
    return slots;
  }

  private upload(slots: Slots, key: string | symbol, source: BufferAttribute, indexed = false): Slot {
    const old = slots.get(key);
    const unchanged =
      old && old.source === source && old.array === source.array && old.version === source.version;
    if (unchanged) return old;
    const wire = key === wireIndex;
    const index = wire || key === triangleIndex;
    // A 32-bit index also allows a single changed triangle to be uploaded on a four-byte boundary.
    const values = wire
      ? lines(source, indexed)
      : index
        ? source.array instanceof Uint32Array
          ? source.array
          : new Uint32Array(source.array)
        : source.toFloat32();

    const size = Math.max(4, values.byteLength);
    const reuse = old && old.buffer.size === size;
    const buffer = reuse
      ? old.buffer
      : this.device.createBuffer({
          label: String(key),
          size,
          usage: (index ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX) | GPUBufferUsage.COPY_DST,
        });
    if (!reuse) old?.buffer.destroy();

    // The saved ranges describe only the latest update, and address the source, not expanded edges.
    const partial =
      reuse &&
      !wire &&
      old.source === source &&
      old.array === source.array &&
      old.version + 1 === source.version &&
      source.updateRanges.length > 0;
    if (partial) {
      for (const { start, count } of source.updateRanges) {
        const offset = start * 4;
        this.device.queue.writeBuffer(buffer, offset, values.buffer, values.byteOffset + offset, 4 * count);
      }
    } else {
      this.device.queue.writeBuffer(buffer, 0, values.buffer, values.byteOffset, values.byteLength);
    }
    if (!wire) source.clearUpdateRanges();
    const slot = { source, array: source.array, version: source.version, buffer, count: values.length };
    slots.set(key, slot);
    return slot;
  }

  /** A new pass has nothing bound. */
  begin() {
    this.bound.length = 0;
    this.boundIndex = null;
  }

  bind(pass: GPURenderPassEncoder, mesh: Mesh, names: readonly string[], wireframe: boolean) {
    const geometry = mesh.geometry;
    const slots = this.slots(geometry);
    const batch = mesh instanceof InstancedMesh ? mesh : null;
    let instances =
      batch?.count ?? (geometry instanceof InstancedBufferGeometry ? geometry.instanceCount : 1);
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const instance = batch && (name === "instanceMatrix" || name === "instanceColor");
      const attr = instance ? batch[name] : geometry.attributes[name];
      if (!attr) throw new Error(`Missing vertex attribute ${name} on ${mesh.name}`);
      const perInstance = attr.isInstancedBufferAttribute;
      if (perInstance) instances = Math.min(instances, attr.count);
      const target = instance ? this.slots(batch) : slots;
      const { buffer } = this.upload(target, name, attr);
      if (this.bound[i] === buffer) continue;
      pass.setVertexBuffer(i, buffer);
      this.bound[i] = buffer;
    }
    const index = geometry.index;
    const indexed = wireframe || index !== null;
    if (!indexed) return { indexed, count: geometry.attributes.position.count, instances };
    const source = index ?? geometry.attributes.position;
    const slot = this.upload(slots, wireframe ? wireIndex : triangleIndex, source, index !== null);
    if (this.boundIndex !== slot.buffer) {
      pass.setIndexBuffer(slot.buffer, "uint32");
      this.boundIndex = slot.buffer;
    }
    return { indexed, count: slot.count, instances };
  }
}
