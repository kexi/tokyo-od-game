import { describe, expect, it } from "vitest";
import { START_STATIONS, wardGroups } from "../src/game/startPoint";
import { ja } from "../src/i18n/ja";
import { en } from "../src/i18n/en";
import { zh } from "../src/i18n/zh";

describe("the start menu's stations of the other play regions", () => {
  const stations = [
    { name: "東京", ward: "千代田区", lat: 35.68, lon: 139.76 },
    { name: "大手町", ward: "千代田区", lat: 35.686, lon: 139.766 },
    { name: "押上", ward: "墨田区", lat: 35.71, lon: 139.81 },
    ...START_STATIONS,
  ];

  it("leaves 千葉駅 out of the ward groups (it is listed at the top level)", () => {
    const groups = wardGroups(stations);
    expect(groups.map((g) => g.ward)).not.toContain("千葉市中央区");
    expect(groups.flatMap((g) => g.list.map((s) => s.name))).not.toContain("千葉駅");
  });

  it("keeps the 23 wards' groups in Japanese order with their stations by name", () => {
    const groups = wardGroups(stations);
    expect(groups).toEqual([
      { ward: "千代田区", list: [stations[1], stations[0]] },
      { ward: "墨田区", list: [stations[2]] },
    ]);
  });

  it("names each top-level station in every language", () => {
    for (const s of START_STATIONS) {
      for (const messages of [ja, en, zh]) expect(messages[s.key]).toBeTruthy();
    }
    expect(START_STATIONS.map((s) => s.name)).toContain("千葉駅");
  });
});
