/**
 * Whether the page draws the expressway's decks (src/world/expresswayDeck.ts), from its query.
 *
 * On unless `?expressway=off` (or `0`, `false`), like the other `=off` switches of main.ts (poles,
 * kerbside, farlights): the user asked to ride the 都市高速 from the plain page (2026-12-13, 移動
 * lists its entrances only with the decks). `?expressway=bank` also tilts them by the compiled
 * superelevation; `?expressway`, `=1` and anything else are the plain decks, as before.
 */
export type ExpresswayMode = "flat" | "bank";

const OFF_VALUES = new Set(["off", "0", "false"]);

export function expresswayMode(search: string): ExpresswayMode | null {
  const value = new URLSearchParams(search).get("expressway");
  if (value === null) return "flat";
  const normalized = value.trim().toLowerCase();
  if (OFF_VALUES.has(normalized)) return null;
  return normalized === "bank" ? "bank" : "flat";
}
