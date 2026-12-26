import type { RoofSide } from "./rooftopPlan";
import { STATION_BANDS, STATION_COLUMN_BAYS, STATION_COLUMN_SHARE } from "./stationFacade";

export type StationTrim = "canopy" | "beam" | "pilaster" | "transom" | "mullion" | "flashing";

type Attach = (
  kind: StationTrim,
  along: number,
  bottom: number,
  out: number,
  width: number,
  height: number,
  depth: number,
  colour: number,
) => void;

const ALUMINIUM = 0xb9bfc0;
const FRAME = 0x656f75;
const SHADOW_GAP = 0x343c41;

/**
 * Cantilevered trim on the measured station wall. The bus bays used for light include roads,
 * so neither freestanding columns nor a shelter can safely be put at their edges. Even on an
 * elevated station the pilasters stop at the wall's foot. Depths are assumed, in metres.
 */
export function addStationRelief(
  side: RoofSide,
  top: number,
  bay: number,
  divisions: (step: number, margin: number) => number[],
  add: Attach,
) {
  const { length, dx, dz } = side;
  const { plinth, transom, concourseTop, fasciaTop, signTop, glassFoot, module } = STATION_BANDS.value;
  const mid = length / 2;
  const width = length - 0.2;
  // The shader paints a column *after* each 9.6 m joint in city coordinates. On the
  // opposite wall the same strip runs backwards. Its width also grows on the diagonal.
  const slope = Math.abs(dz) > Math.abs(dx) ? dz : dx;
  const pitch = bay * STATION_COLUMN_BAYS;
  const postW = (pitch * STATION_COLUMN_SHARE) / Math.abs(slope);
  const posts = divisions(pitch, 0)
    .map((joint) => joint + (Math.sign(slope) * postW) / 2)
    .filter((at) => at - postW / 2 >= 0.08 && at + postW / 2 <= length - 0.08);
  for (const at of posts) {
    add("pilaster", at, 0, 0.1, postW, concourseTop, 0.32, ALUMINIUM);
    add("pilaster", at, 0, 0.13, postW + 0.06, plinth, 0.38, FRAME);
    add("pilaster", at, concourseTop - 0.34, 0.17, postW, 0.34, 0.46, FRAME);
  }
  add("transom", mid, transom - 0.05, 0.055, width, 0.1, 0.22, FRAME);
  add("flashing", mid, plinth - 0.08, 0.04, width, 0.08, 0.2, ALUMINIUM);

  // Leave the sign band above the fascia clear. At returns and short recesses only
  // the head flashing projects, so deep canopies do not cut through the inner corner.
  const hasCanopy = length >= 6 && side.turnA > 0 && side.turnB > 0;
  if (hasCanopy) {
    const depth = Math.min(1.2, length * 0.14);
    add("canopy", mid, concourseTop, depth / 2 - 0.04, width, 0.18, depth + 0.08, FRAME);
    add("canopy", mid, concourseTop - 0.04, depth - 0.04, width, 0.37, 0.12, SHADOW_GAP);
    add("canopy", mid, concourseTop + 0.27, depth - 0.02, width, 0.08, 0.16, ALUMINIUM);
    for (const at of divisions(bay, 0.26)) {
      add("beam", at, concourseTop - 0.17, depth * 0.45, 0.1, 0.19, depth + 0.02, FRAME);
      add("beam", at, concourseTop - 0.2, depth * 0.45, 0.18, 0.035, depth + 0.02, ALUMINIUM);
    }
  }
  add("flashing", mid, fasciaTop - 0.12, 0.08, width, 0.12, 0.29, ALUMINIUM);
  const upper = signTop + glassFoot;
  for (const at of divisions(bay / 2, 0.17)) {
    const behindPost = posts.some((p) => Math.abs(p - at) <= postW / 2 + 0.05);
    if (!behindPost) add("mullion", at, plinth, 0.027, 0.067, concourseTop - plinth, 0.17, FRAME);
    const hasUpperGlass = top > upper + 0.1;
    if (hasUpperGlass) add("mullion", at, upper, 0.05, 0.075, top - upper, 0.22, FRAME);
  }
  for (let y = upper; y < top; y += module) {
    add("flashing", mid, y - 0.2, 0.055, width, 0.15, 0.23, SHADOW_GAP);
    add("flashing", mid, y - 0.08, 0.095, width, 0.08, 0.31, ALUMINIUM);
  }
}
