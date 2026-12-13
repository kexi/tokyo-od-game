import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BufferAttribute,
  BufferGeometry,
  Float16BufferAttribute,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "../src/gpu";
import type { Tile } from "3d-tiles-renderer/core";
import { BuildingFacadeCompute, type BuildingFacadeRequest } from "../src/world/buildingFacadeCompute";
import { computeBuildingFacade } from "../src/world/buildingFacadeData";
import {
  BuildingFacadePlugin,
  BuildingFacadeTally,
  FACADE_SUMMARY_MAX_MS,
} from "../src/world/buildingFacadePlugin";
import { recentLogs } from "../src/log";
import { usageCode } from "../src/world/districtRules";
import { unpackFacade } from "../src/world/facadeData";

class WorkerStub extends EventTarget {
  requests: BuildingFacadeRequest[] = [];
  detached: number[] = [];
  terminate = vi.fn();
  postMessage(request: BuildingFacadeRequest, transfer: Transferable[]): void {
    this.requests.push(structuredClone(request, { transfer }));
    this.detached.push(request.input.position.array.byteLength);
  }
  reply(index: number): void {
    const request = this.requests[index];
    const data = computeBuildingFacade(request.input);
    this.dispatchEvent(new MessageEvent("message", { data: { id: request.id, data, computeMs: 1 } }));
  }
}

function geometry(count = 12): BufferGeometry {
  const value = new BufferGeometry();
  value.setAttribute(
    "position",
    new BufferAttribute(
      Float32Array.from({ length: count * 3 }, (_, i) => (i % 3 === 1 ? i / 3 : Math.sin(i))),
      3,
    ),
  );
  value.setAttribute(
    "_batchid",
    new BufferAttribute(
      Uint16Array.from({ length: count }, (_, i) => i % 3),
      1,
    ),
  );
  return value;
}
const matrix = () => new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(6378137, 3000, -4000);
const frames = () =>
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(performance.now()));
      return 1;
    }),
  );
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Three shop-houses (店舗等併用住宅), 9 m tall in `tall()`: the district rules give each a shop front. */
const shopHouses = () => ({
  records: {
    usage: Uint8Array.from([0, 1, 2].map(() => usageCode("店舗等併用住宅"))),
    zone: new Uint8Array(3),
    storeys: Uint8Array.from([3, 3, 3]),
    seed: Uint32Array.from([11, 22, 33]),
  },
  source: "b3dm" as const,
  counts: { buildings: 3, usage: 3, unknownUsage: 0, storeys: 3 },
  readMs: 0,
});
/** 12 vertices of 3 buildings (batch id i % 3) rising 1 m a vertex up the radial axis of matrix(). */
function tall(): BufferGeometry {
  const value = geometry();
  const position = value.getAttribute("position") as BufferAttribute;
  for (let i = 0; i < 12; i++) position.setY(i, i);
  return value;
}
const isShopFront = (facade: Float32Array) =>
  Array.from({ length: facade.length / 2 }, (_, i) => unpackFacade(facade[i * 2]).shopFront);

describe("building records through the worker", () => {
  it("sends the records to the worker as copies and its façade follows the district rules", async () => {
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const read = shopHouses();
    const pending = compute.prepare(tall(), matrix(), "shops", read);
    expect(worker.requests[0].input.records?.usage).toEqual(read.records.usage);
    expect(read.records.usage).toHaveLength(3); // the originals stay attached
    worker.reply(0);
    expect(isShopFront((await pending).facade).every(Boolean)).toBe(true);
    compute.dispose();
  });

  it("sends the triangles as a copy too (the 袖看板's walls), the drawn index staying attached", async () => {
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const source = tall();
    const index = Uint16Array.from({ length: 12 }, (_, i) => i);
    source.setIndex(new BufferAttribute(index, 1));
    const pending = compute.prepare(source, matrix(), "indexed", shopHouses());
    expect(worker.requests[0].input.index).toEqual(index);
    expect(worker.requests[0].input.index?.buffer).not.toBe(index.buffer);
    expect(source.getIndex()?.array).toHaveLength(12);
    worker.reply(0);
    await pending;
    compute.dispose();
  });

  it("keeps the records for the inline fallback when the worker fails after the send", async () => {
    frames();
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const pending = compute.prepare(tall(), matrix(), "shops", shopHouses());
    worker.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { message: "crashed" }));
    expect(isShopFront((await pending).facade).every(Boolean)).toBe(true);
    compute.dispose();
  });

  it("without records, the same buildings get no shop-house rule (the height rule)", async () => {
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const pending = compute.prepare(tall(), matrix(), "none");
    expect(worker.requests[0].input.records).toBeNull();
    worker.reply(0);
    const facade = (await pending).facade;
    for (let i = 0; i < facade.length / 2; i++)
      expect(unpackFacade(facade[i * 2]).use).toBeGreaterThanOrEqual(0);
    compute.dispose();
  });
});

describe("building worker data ownership", () => {
  it("transfers copies, matches out-of-order replies and keeps render/physics vertex arrays attached", async () => {
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const a = geometry(),
      b = geometry(24);
    const before = a.getAttribute("position").array.slice();
    const first = compute.prepare(a, matrix(), "a"),
      second = compute.prepare(b, matrix(), "b");
    expect(worker.detached).toEqual([0, 0]);
    expect(a.getAttribute("position").array).toEqual(before);
    worker.reply(1);
    expect((await second).facade.length).toBe(48);
    worker.reply(0);
    const result = await first;
    const expected = new Float32Array(before.length);
    const vertex = new Vector3();
    for (let i = 0; i < a.getAttribute("position").count; i++) {
      vertex.fromBufferAttribute(a.getAttribute("position"), i).applyMatrix4(matrix());
      expected.set([vertex.x, vertex.y, vertex.z], i * 3);
    }
    expect(result.ecef).toEqual(expected);
    expect(a.getAttribute("position").array).toEqual(before);
    compute.dispose();
  });

  it.each(["interleaved", "normalized", "float16"])("preserves Three's %s getter semantics", async (kind) => {
    const source = geometry(3);
    const isInterleaved = kind === "interleaved";
    const isNormalized = kind === "normalized";
    if (isInterleaved) {
      const data = new InterleavedBuffer(new Float32Array([1, 2, 3, 0, 4, 5, 6, 1, 7, 8, 9, 1]), 4);
      source.setAttribute("position", new InterleavedBufferAttribute(data, 3, 0));
      source.setAttribute("_batchid", new InterleavedBufferAttribute(data, 1, 3));
    } else if (isNormalized) {
      source.setAttribute(
        "position",
        new BufferAttribute(new Int16Array([-32768, 0, 32767, 10, 100, 1000, -200, 300, 400]), 3, true),
      );
    } else {
      source.setAttribute(
        "position",
        new Float16BufferAttribute(
          new Uint16Array([0x3c00, 0x4000, 0x4200, 0x4400, 0x4500, 0x4600, 0x4700, 0x4800, 0x4880]),
          3,
        ),
      );
    }
    source.setAttribute("_feature_id_0", new BufferAttribute(new Uint8Array([9, 9, 9]), 1));
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const pending = compute.prepare(source, matrix(), kind);
    const request = worker.requests[0].input;
    expect(request.ids!.array).not.toEqual(new Uint8Array([9, 9, 9]));
    worker.reply(0);
    const result = await pending;
    const expected = new Float32Array(9),
      vertex = new Vector3();
    for (let i = 0; i < 3; i++) {
      vertex.fromBufferAttribute(source.getAttribute("position"), i).applyMatrix4(matrix());
      expected.set([vertex.x, vertex.y, vertex.z], i * 3);
    }
    expect(result.ecef).toEqual(expected);
    expect(result.facade).toHaveLength(6);
    compute.dispose();
  });

  it.each(["constructor", "postMessage", "runtime", "messageerror", "reply-error"])(
    "retains exact source data after a %s failure",
    async (failure) => {
      frames();
      const worker = new WorkerStub();
      const compute = new BuildingFacadeCompute(() => {
        const isUnavailable = failure === "constructor";
        if (isUnavailable) throw new Error("unavailable");
        return worker as unknown as Worker;
      });
      const isPostFailure = failure === "postMessage";
      if (isPostFailure)
        vi.spyOn(worker, "postMessage").mockImplementation(() => {
          throw new Error("post failed");
        });
      const source = geometry(10000),
        before = source.getAttribute("position").array.slice();
      const pending = compute.prepare(source, matrix(), "failure");
      const isRuntime = failure === "runtime",
        isMessage = failure === "messageerror",
        isReplyError = failure === "reply-error";
      if (isRuntime)
        worker.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { message: "crashed" }));
      if (isMessage) worker.dispatchEvent(new MessageEvent("messageerror"));
      if (isReplyError)
        worker.dispatchEvent(new MessageEvent("message", { data: { id: 1, error: "failed" } }));
      const result = await pending;
      expect(source.getAttribute("position").array).toEqual(before);
      const again = await compute.prepare(source, matrix(), "future-fallback");
      expect(again).toEqual(result);
      compute.dispose();
    },
  );

  it("times out to the exact fallback and ignores a late worker reply", async () => {
    frames();
    vi.useFakeTimers();
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const pending = compute.prepare(geometry(), matrix(), "timeout");
    await vi.advanceTimersByTimeAsync(30001);
    const result = await pending;
    worker.reply(0);
    expect(result).toEqual(computeBuildingFacade(worker.requests[0].input));
    expect(worker.terminate).toHaveBeenCalledOnce();
    compute.dispose();
  });

  it("rejects waiting and fallback work on disposal and prevents new work", async () => {
    const worker = new WorkerStub();
    const compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const pending = compute.prepare(geometry(), matrix(), "disposed");
    const rejected = expect(pending).rejects.toThrow("disposed");
    compute.dispose();
    await rejected;
    worker.reply(0);
    await expect(compute.prepare(geometry(), matrix(), "later")).rejects.toThrow("disposed");
    const fallback = new BuildingFacadeCompute(() => {
      throw new Error("unavailable");
    });
    const fallbackPending = fallback.prepare(geometry(), matrix(), "fallback-disposed");
    const fallbackRejected = expect(fallbackPending).rejects.toThrow("disposed");
    fallback.dispose();
    await fallbackRejected;
  });

  it("awaits preparation before the tile loads, attaches the façade on load-model and hands ECEF over once", async () => {
    const worker = new WorkerStub(),
      compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const plugin = new BuildingFacadePlugin(compute);
    const model = new Group(),
      mesh = new Mesh(geometry(), new MeshStandardMaterial());
    model.add(mesh);
    model.matrix.copy(matrix());
    model.matrixAutoUpdate = false;
    const pending = plugin.processTileModel(model, { content: { uri: "test.b3dm" } } as Tile);
    worker.reply(0);
    await pending;
    // Still absent when the renderer counts the tile's bytes for its LRU (between the two hooks):
    // the near town's byte budgets were set without the façade attribute.
    expect(mesh.geometry.hasAttribute("facade")).toBe(false);
    const expected = computeBuildingFacade(worker.requests[0].input);
    expect(plugin.attach(mesh)).toEqual(expected.ecef);
    expect(mesh.geometry.getAttribute("facade").array).toEqual(expected.facade);
    expect(mesh.geometry.getAttribute("facade").count).toBe(12);
    expect(() => plugin.attach(mesh)).toThrow("before façade preparation");
    plugin.dispose();
  });

  it("stops a yielding fallback at disposal instead of continuing to consume frames", async () => {
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        callbacks.push(callback);
        return callbacks.length;
      }),
    );
    const compute = new BuildingFacadeCompute(() => {
      throw new Error("unavailable");
    });
    const pending = compute.prepare(geometry(300000), matrix(), "yielding-disposed");
    await Promise.resolve();
    expect(callbacks).toHaveLength(1);
    const rejected = expect(pending).rejects.toThrow("disposed");
    compute.dispose();
    callbacks[0](performance.now());
    await rejected;
    await Promise.resolve();
    expect(callbacks).toHaveLength(1);
  });
});

const prepared = () => recentLogs.query({ event: "building_facade_prepared" });

describe("building façade preparation log", () => {
  it("writes one line for a load's many meshes, once the load is idle, with the sums and maxima", async () => {
    recentLogs.clear();
    const worker = new WorkerStub(),
      compute = new BuildingFacadeCompute(() => worker as unknown as Worker);
    const plugin = new BuildingFacadePlugin(compute);
    const tiles = Array.from({ length: 40 }, (_, i) => {
      const model = new Group();
      model.add(new Mesh(geometry(12 + (i % 3)), new MeshStandardMaterial()));
      return plugin.processTileModel(model, { content: { uri: `t${i}.b3dm` } } as Tile);
    });
    for (let i = 0; i < 40; i++) worker.reply(i);
    await Promise.all(tiles);
    plugin.flush(false, performance.now());
    expect(prepared()).toHaveLength(0);
    plugin.flush(true, performance.now());
    plugin.flush(true, performance.now());
    expect(prepared()).toHaveLength(1);
    const line = prepared()[0];
    expect(line).toMatchObject({ reason: "idle", meshes: 40, inline: 0, computeMs: 40, maxSliceMs: 0 });
    expect(line.vertices).toBe(14 * 12 + 13 * 13 + 13 * 14);
    expect(line.maxWaitMs as number).toBeGreaterThanOrEqual(line.p95WaitMs as number);
    expect(line.waitMs as number).toBeGreaterThanOrEqual(line.maxWaitMs as number);
    plugin.dispose();
  });

  it("writes the sum while the load streams on, every FACADE_SUMMARY_MAX_MS", () => {
    recentLogs.clear();
    const tally = new BuildingFacadeTally();
    const metrics = {
      key: "a",
      backend: "inline" as const,
      vertices: 10,
      computeMs: 3,
      prepareMs: 0.1,
      sendMs: 0,
      mainMs: 3.1,
      durationMs: 9,
      maxSliceMs: 4.2,
      yields: 2,
      source: "b3dm" as const,
      records: { buildings: 20, usage: 15, unknownUsage: 5, storeys: 18 },
      readMs: 0.4,
    };
    tally.flush(false, 500);
    tally.add(metrics);
    tally.flush(false, 1000);
    tally.add({
      ...metrics,
      backend: "worker",
      mainMs: 0.2,
      maxSliceMs: 0,
      yields: 0,
      source: "none",
      records: { buildings: 0, usage: 0, unknownUsage: 0, storeys: 0 },
      readMs: 0,
    });
    tally.flush(false, 1000 + FACADE_SUMMARY_MAX_MS - 1);
    expect(prepared()).toHaveLength(0);
    tally.flush(false, 1000 + FACADE_SUMMARY_MAX_MS);
    expect(prepared()).toHaveLength(1);
    const line = prepared()[0];
    expect(line).toMatchObject({
      reason: "streaming",
      meshes: 2,
      inline: 1,
      maxMainMs: 3.1,
      maxSliceMs: 4.2,
      yields: 2,
      recordsB3dm: 1,
      recordsGlb: 0,
      recordsNone: 1,
      buildings: 20,
      withUsage: 15,
      unknownUsage: 5,
      withStoreys: 18,
    });
    expect(line.mainMs as number).toBeCloseTo(3.3, 9);
    tally.flush(true, 1000 + 2 * FACADE_SUMMARY_MAX_MS);
    expect(prepared()).toHaveLength(1);
  });
});
