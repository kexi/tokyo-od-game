import { serveJobs } from "../workers/serveJobs";
import { computeTerrain } from "./terrainData";
import type { TerrainDone, TerrainRequest } from "./terrainCompute";

serveJobs<TerrainRequest, TerrainDone>(({ input }) => {
  const start = performance.now();
  const data = computeTerrain(input);
  return {
    done: { data, computeMs: performance.now() - start },
    transfer: [data.positions.buffer, data.uvs.buffer, data.indices.buffer, data.normals.buffer],
  };
});
