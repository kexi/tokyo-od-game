import { serveJobs } from "../workers/serveJobs";
import type { WaterMaskDone, WaterMaskRequest } from "./waterCompute";
import { waterMaskSteps } from "./waterMasks";

serveJobs<WaterMaskRequest, WaterMaskDone>(({ polygons, x, y, size }) => {
  const start = performance.now();
  const steps = waterMaskSteps(polygons, x, y, size);
  for (;;) {
    const result = steps.next();
    if (!result.done) continue;
    const masks = result.value;
    return {
      done: { masks, computeMs: performance.now() - start },
      transfer: [masks.raster.buffer, masks.cut.buffer],
    };
  }
});
