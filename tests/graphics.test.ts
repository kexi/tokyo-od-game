import { describe, expect, it } from "vitest";
import {
  defaultGraphics,
  GRAPHICS_ITEMS,
  parseGraphics,
  PRESETS,
  withItem,
  withPreset,
} from "../src/graphics";
import { en } from "../src/i18n/en";
import { ja } from "../src/i18n/ja";
import { zh } from "../src/i18n/zh";

describe("画質", () => {
  it("starts on 高 on a computer and 低 on a phone", () => {
    expect(defaultGraphics(false).preset).toBe("ultra");
    expect(defaultGraphics(true).preset).toBe("low");
  });

  it("gives every preset a valid option for every item it sets", () => {
    for (const preset of Object.values(PRESETS))
      for (const item of GRAPHICS_ITEMS) expect(item.options.map((o) => o.value)).toContain(preset[item.key]);
  });

  it("turns カスタム when an item is changed by hand, and back when it matches a preset again", () => {
    const custom = withItem(withPreset("high"), "bloom", "off");
    expect(custom.preset).toBe("custom");
    expect(custom.bloom).toBe("off");
    expect(withItem(custom, "bloom", "high").preset).toBe("high");
  });

  it("ignores unknown values, stored or chosen", () => {
    expect(withItem(withPreset("medium"), "shadows", "8192").shadows).toBe("1024");
    const parsed = parseGraphics({ shadows: "huge", bloom: "low", resolution: 3 }, false);
    expect(parsed.shadows).toBe(defaultGraphics(false).shadows);
    expect(parsed.bloom).toBe("low");
    expect(parseGraphics(null, true)).toEqual(defaultGraphics(true));
  });

  describe("レンズフレア", () => {
    it("is a row of its own, on or off, right after the bloom", () => {
      const keys = GRAPHICS_ITEMS.map((i) => i.key);
      const row = GRAPHICS_ITEMS.find((i) => i.key === "lensFlare");
      expect(row?.label).toBe("graphics.lensFlare");
      expect([ja["graphics.lensFlare"], en["graphics.lensFlare"], zh["graphics.lensFlare"]]).toEqual([
        "レンズフレア",
        "Lens flare",
        "镜头光晕",
      ]);
      expect(row?.options.map((o) => o.value)).toEqual(["on", "off"]);
      expect(row?.onReload).toBeUndefined();
      expect(keys.indexOf("lensFlare")).toBe(keys.indexOf("bloom") + 1);
    });

    it("is on in 最高 and 高, off in 中 and 低 (and so on a phone)", () => {
      expect(PRESETS.ultra.lensFlare).toBe("on");
      expect(PRESETS.high.lensFlare).toBe("on");
      expect(PRESETS.medium.lensFlare).toBe("off");
      expect(PRESETS.low.lensFlare).toBe("off");
      expect(defaultGraphics(false).lensFlare).toBe("on");
      expect(defaultGraphics(true).lensFlare).toBe("off");
    });

    it("turns 高 into カスタム when switched off, and settings stored before it existed keep 高", () => {
      expect(withItem(withPreset("high"), "lensFlare", "off").preset).toBe("custom");
      const { lensFlare: _, ...before } = withPreset("high");
      const parsed = parseGraphics(before, false);
      expect(parsed.lensFlare).toBe("on");
      expect(parsed.preset).toBe("high");
    });
  });

  it("ignores legacy renderer choices and keeps independent quality settings", () => {
    expect(parseGraphics({ backend: "webgl", bloom: "low" }, false)).toEqual(
      withItem(defaultGraphics(false), "bloom", "low"),
    );
    for (const dict of [ja, en, zh]) expect(dict["graphics.runningWebgpu"]).toBe("WebGPU");
  });
});
