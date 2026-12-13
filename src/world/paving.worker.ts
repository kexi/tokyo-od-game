import { serveJobs } from "../workers/serveJobs";
import { buildPaving, pieceBuffers, type PavingDone, type PavingRequest } from "./pavingJob";

serveJobs<PavingRequest, PavingDone>((request) => {
  const start = performance.now();
  const pieces = buildPaving(request);
  return { done: { pieces, computeMs: performance.now() - start }, transfer: pieceBuffers(pieces) };
});
