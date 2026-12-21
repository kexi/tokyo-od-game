import { isInForce } from "../world/regulations";
import type { RuleContext } from "./types";

/**
 * JARTIC 共通規制種別コード (交通規制情報 拡張版 K 2.1 仕様書 表 4) the rules read from `seg.rules`.
 * Only the section rules (scripts/regulations.ts SECTION_CODES); 一方通行, 最高速度, 通行禁止 and
 * 指定方向外進行禁止 reach the segment as fields of their own (oneway, limit, closures, turnRules).
 */
export const JARTIC = {
  noStopping: 65,
  noParking: 115,
  noVehicleCrossing: 50,
  noUturn: 51,
  noOvertake: 53,
  slow: 61,
  busPriority: 24,
  horn: 77,
  busLane: 1112,
} as const;

/** A section rule with this code applies to the car's segment now (時間帯・曜日 included). */
export function ruleInForce(ctx: RuleContext, code: number): boolean {
  const { road, clock } = ctx;
  return road !== null && road.seg.rules.some((r) => r.code === code && isInForce(r, clock));
}
