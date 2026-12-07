import { afterEach, expect, it, vi } from "vitest";
import { DemCompute, type DemRequest } from "../src/world/demCompute";
import { fillBlanks, parseDemText, smoothGround, type BlankSources } from "../src/world/demData";

class WorkerStub extends EventTarget {
  requests: DemRequest[] = [];
  // As a Worker's: whatever is listed to transfer is detached from the page.
  postMessage(request: DemRequest, transfer: Transferable[] = []): void {
    this.requests.push(structuredClone(request, { transfer }));
  }
  terminate = vi.fn();
  reply(index: number): void {
    const request = this.requests[index];
    // As dem.worker.ts's: a fill sends back its tile and counts, not the bed the build reads.
    const done =
      request.kind === "fill"
        ? withoutBed(request.data, request.sources)
        : {
            data: request.kind === "smooth" ? smoothGround(request.data) : parseDemText(request.text),
            counts: null,
          };
    this.dispatchEvent(new MessageEvent("message", { data: { id: request.id, ...done } }));
  }
}
/** What the game takes of a fill (demData.ts fillBlanks): the tile and its counts. */
function withoutBed(data: Float32Array, sources: BlankSources) {
  const { data: filled, counts } = fillBlanks(data, sources);
  return { data: filled, counts };
}
const source = () => Float32Array.from({ length: 256 * 256 }, (_, i) => Math.sin(i) * 20);
/** A tile with blanks, one a text edition fills and some it leaves to the neighbours. */
const holed = () => source().map((v, i) => (i % 97 === 0 || (i > 3000 && i < 3040) ? Number.NaN : v));
const sources = (): BlankSources => ({
  surveyed: Float32Array.from({ length: 256 * 256 }, (_, i) => (i % 2 === 0 ? Number.NaN : 1.5)),
  coarse: new Float32Array(256 * 256).fill(9),
  quarter: [1, 0],
});
afterEach(() => vi.unstubAllGlobals());

it("matches concurrent replies to their tiles and retains the input for a fallback", async () => {
  const worker = new WorkerStub();
  const compute = new DemCompute(() => worker as unknown as Worker);
  const data = source();
  const ground = compute.smooth(data);
  const surveyed = compute.parse("1.5,e,0\n-3,4");
  const given = sources();
  const filled = compute.fill(holed(), given);
  worker.reply(2);
  worker.reply(1);
  expect(await surveyed).toEqual(parseDemText("1.5,e,0\n-3,4"));
  worker.reply(0);
  expect(await ground).toEqual(smoothGround(data));
  expect(await filled).toEqual(withoutBed(holed(), sources()));
  expect(data).toHaveLength(256 * 256);
  expect(data).toEqual(source());
  // The text edition the water's levels read stays the page's, as it was.
  expect(given).toEqual(sources());
});

it.each(["constructor", "runtime", "messageerror", "postMessage"])(
  "keeps exact elevations and yields rendering after a %s failure",
  async (failure) => {
    const frames = vi.fn((callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(performance.now()));
      return 1;
    });
    vi.stubGlobal("requestAnimationFrame", frames);
    const worker = new WorkerStub();
    const compute = new DemCompute(() => {
      if (failure === "constructor") throw new Error("unavailable");
      return worker as unknown as Worker;
    });
    if (failure === "postMessage")
      vi.spyOn(worker, "postMessage").mockImplementation(() => {
        throw new Error("clone failed");
      });
    const data = source();
    const ground = compute.smooth(data);
    const surveyed = compute.parse("1,e\n2,3");
    const filled = compute.fill(holed(), sources());
    if (failure === "runtime")
      worker.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { message: "crashed" }));
    if (failure === "messageerror") worker.dispatchEvent(new MessageEvent("messageerror"));
    expect(await ground).toEqual(smoothGround(data));
    expect(await surveyed).toEqual(parseDemText("1,e\n2,3"));
    expect(await filled).toEqual(withoutBed(holed(), sources()));
    expect(await compute.parse("5")).toEqual(parseDemText("5"));
    expect(frames).toHaveBeenCalled();
  },
);
