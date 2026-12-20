import { serveJobs } from "../workers/serveJobs";
import { computeBuildingFacade } from "./buildingFacadeData";
import { feetBuffers } from "./buildingFeet";
import type { BuildingFacadeDone, BuildingFacadeRequest } from "./buildingFacadeCompute";
import { signWallBuffers } from "./signWalls";

serveJobs<BuildingFacadeRequest, BuildingFacadeDone>(({ input }) => {
  const start = performance.now();
  const data = computeBuildingFacade(input);
  return {
    done: { data, computeMs: performance.now() - start },
    transfer: [
      data.ecef.buffer,
      data.facade.buffer,
      ...(data.signs ? signWallBuffers(data.signs) : []),
      ...feetBuffers(data.feet),
    ],
  };
});
