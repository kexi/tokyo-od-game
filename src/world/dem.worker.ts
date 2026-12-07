/// <reference lib="webworker" />
import type { DemDone, DemReply, DemRequest } from "./demCompute";
import { fillBlanks, parseDemText, smoothGround } from "./demData";

function run(request: DemRequest): DemDone {
  const isFill = request.kind === "fill";
  if (isFill) return fillBlanks(request.data, request.sources);
  const isSmooth = request.kind === "smooth";
  return { data: isSmooth ? smoothGround(request.data) : parseDemText(request.text), counts: null };
}

self.addEventListener("message", (event: MessageEvent<DemRequest>) => {
  const request = event.data;
  try {
    const { data, counts } = run(request);
    postMessage({ id: request.id, data, counts } satisfies DemReply, [data.buffer]);
  } catch (error) {
    postMessage({ id: request.id, error: String(error) } satisfies DemReply);
  }
});
