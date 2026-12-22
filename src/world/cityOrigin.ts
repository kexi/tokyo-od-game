import { Vector3 } from "../gpu";
import { renderGroup, uniform } from "../gpu/shader";

/**
 * Where the floating origin lies in the city (m, east / up / south, modulo 576): added to a world position it
 * gives a place that stays the same when the origin is re-anchored. Set by facade.ts setFacadeOrigin.
 * A file of its own because both the façades and the weather laid over everything (streetWear.ts) read it, and
 * the façades take that weather too.
 */
export const cityOrigin = uniform(new Vector3()).setGroup(renderGroup);
