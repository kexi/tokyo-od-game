import { LocalFrame } from "../geo/frame";
import { Vector3 } from "../gpu";
import { renderGroup, uniform } from "../gpu/shader";

/**
 * Where the floating origin lies in the city (m, east / up / south, modulo 576): added to a world position it
 * gives a place that stays the same when the origin is re-anchored. Set by facade.ts setFacadeOrigin.
 * A file of its own because both the façades and the weather laid over everything (streetWear.ts) read it, and
 * the façades take that weather too.
 */
export const cityOrigin = uniform(new Vector3()).setGroup(renderGroup);

/** A single tangent basis for texture coordinates across Tokyo and Chiba. The
 * position still comes from the local frame. Projecting an origin onto its own
 * east axis always gives zero and moves every shop on the next re-anchor. */
const city = new LocalFrame(35.65, 139.85, 0);
export const cityEast = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
export const citySouth = uniform(new Vector3(0, 0, 1)).setGroup(renderGroup);

export function anchorCity(frame: LocalFrame, period: number) {
  const m = city.transformFrom(frame).elements;
  const wrap = (v: number) => ((v % period) + period) % period;
  cityOrigin.value.set(wrap(m[12]), wrap(m[13]), wrap(m[14]));
  cityEast.value.set(m[0], m[4], m[8]);
  citySouth.value.set(m[2], m[6], m[10]);
}

export function cityGrid(y: number) {
  const { x, z } = cityOrigin.value;
  const east = cityEast.value,
    south = citySouth.value;
  return { x: x + y * east.y, z: z + y * south.y, east, south };
}
