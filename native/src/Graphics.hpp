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
// 車と歩行者の数 as shares of the Mac's own caps (Traffic.cpp): 1 each at the step the caps stand for.
struct TrafficDensity {
    float cars = 1, people = 1;
    bool operator==(const TrafficDensity&) const = default;
};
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
// 影: the sun's shadow map in texels, 0 when off (device.ts: shadows !== "off", shadowMapSize).
int shadowMapSize(const GraphicsSettings& s);
// アンチエイリアス: whether the renderer draws with 4× MSAA (device.ts antialias: g.antialias === "on").
// Read when the renderer is made, so a change waits for the next launch (the row's restart).
bool antialiasOn(const GraphicsSettings& s);
// フロントガラスの雨粒: whether the windshield's drops are simulated and drawn (cockpit.ts).
bool rainGlassOn(const GraphicsSettings& s);
// 車と歩行者の数: the step's maxAiCars and crowdScale (device.ts TRAFFIC) over the Mac's own step's
// (GraphicsRules.cmake macTrafficBase), so 普通 is {1, 1} and spawns as the Mac did before the row.
TrafficDensity trafficDensity(const GraphicsSettings& s);
// 空の映り込み, 夜の窓 and 雨の路面 as the shader's level, 0 the plainest to 2 the fullest
// (GraphicsRules.cmake levels_<key>: off/low/high, flat/lit/rooms, off/simple/full); -1 for a key that is no
// such row.
int surfaceLevel(const GraphicsSettings& s, std::string_view key);
// The 画質 of a whole drive.json: its graphics object (parseGraphics), and for a row that object does
// not hold, the key an earlier Mac saved it under at the top level (bloom, rainGlass) before the row
// joined the 画質, then the stored preset's value. Shared by the launch's restore and savedGraphics,
// which reads the file before the renderer is made.
GraphicsSettings storedGraphics(const Json& save);
// The 画質 of the save at `path` (version 1, as Game::restore reads it), the default without a readable
// one: the desktop makes its renderer, whose アンチエイリアス is fixed, before the save is restored.
GraphicsSettings savedGraphics(const fs::path& path);
// The preset's name, カスタム when none matches.
std::string presetName(const GraphicsSettings& s);
// The 画質 screen's value of a row (an index into graphics::items): the option's name, and for the
// resolution the lines after it ("高  1080p", "高精細  1620p"), as the names say no pixels.
std::string optionName(const GraphicsSettings& s, int item);
// The 設定 row's value: the preset's name (or カスタム) and the lines of the resolution, "高  1080p".
std::string graphicsSummary(const GraphicsSettings& s);
} // namespace tokyo
