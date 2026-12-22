#pragma once
// 画質: the settings of graphics.ts (GraphicsSettings and its pure functions) over the rows the Mac
// draws with (GraphicsRules.cmake). No Metal here: the Game, the API and the tests share it.
#include "Data.hpp"
#include "GraphicsRules.hpp"
#include "Resolution.hpp"
#include <array>
#include <cstdint>
#include <optional>
#include <string_view>

namespace tokyo {
struct GraphicsSettings {
    // Each row's option, an index into graphics::items[i].options.
    std::array<uint8_t, graphics::itemCount> choice{};
    // The preset every row matches (graphics.ts matchingPreset), an index into graphics::presets, or
    // -1 for カスタム. Worked out rather than stored: 解像度 differs between every two presets, so no
    // two presets can match the same settings.
    int preset() const;
    // The row's value ("1.5"), or "" for a key that is not a row on the Mac.
    std::string_view value(std::string_view key) const;
    bool operator==(const GraphicsSettings&) const = default;
};
// The row of a key, or -1.
int graphicsItem(std::string_view key);
// The preset of an id ("high"), or -1.
int graphicsPreset(std::string_view id);
// A fresh Mac's settings: 高.
GraphicsSettings defaultGraphics();
// The settings with a preset applied (graphics.ts withPreset).
GraphicsSettings withPreset(int preset);
// One row changed (graphics.ts withItem); an unknown key or value leaves the settings as they were.
GraphicsSettings withItem(GraphicsSettings s, std::string_view key, std::string_view value);
// The row's next option, back to the first after the last: the 設定 row's click.
GraphicsSettings nextOption(GraphicsSettings s, std::string_view key);
// The next preset in graphics.ts's order (最高 → 高 → 中 → 低 → 最高), カスタム going to the first: the
// 画質 screen's プリセット cell. カスタム is never chosen, as the Web's select has it disabled.
GraphicsSettings nextPreset(const GraphicsSettings& s);
// Whether going from `loaded` (the launch's settings) to `now` changed a row that only takes effect
// on the next launch (graphics.ts needsReload).
bool needsRestart(const GraphicsSettings& loaded, const GraphicsSettings& now);
// Stored settings, each row checked against its options (graphics.ts parseGraphics): an unknown row
// value takes the stored preset's. Without a stored object, a save from before the presets brings its
// three-step quality (720p, 1080p, 1620p) as the resolution.
GraphicsSettings parseGraphics(const Json& raw, std::optional<int> legacyQuality = {});
// The Web's tod.graphics shape: {"preset":"high","resolution":"1.5"}, カスタム as "custom".
Json toJson(const GraphicsSettings& s);
// The rows that differ, comma-separated ("resolution"), or "" when none does.
std::string changedRows(const GraphicsSettings& before, const GraphicsSettings& after);
// The drawable's pixel budget the resolution row gives (fitWindow keeps the window's aspect).
Resolution renderTarget(const GraphicsSettings& s);
// The preset's name, カスタム when none matches.
std::string presetName(const GraphicsSettings& s);
// The 画質 screen's value of a row (an index into graphics::items): the option's name, and for the
// resolution the lines after it ("高  1080p", "高精細  1620p"), as the names say no pixels.
std::string optionName(const GraphicsSettings& s, int item);
// The 設定 row's value: the preset's name (or カスタム) and the lines of the resolution, "高  1080p".
std::string graphicsSummary(const GraphicsSettings& s);
} // namespace tokyo
