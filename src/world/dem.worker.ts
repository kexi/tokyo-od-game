import { serveJobs } from "../workers/serveJobs";
import type { DemDone, DemRequest } from "./demCompute";
import { fillBlanks, parseDemText, smoothGround } from "./demData";

function run(request: DemRequest): DemDone {
  const isFill = request.kind === "fill";
  if (isFill) return fillBlanks(request.data, request.sources);
  const isSmooth = request.kind === "smooth";
  return { data: isSmooth ? smoothGround(request.data) : parseDemText(request.text), counts: null };
}

serveJobs<DemRequest, DemDone>((request) => {
  const done = run(request);
  return { done, transfer: [done.data.buffer] };
});
