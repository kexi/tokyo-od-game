// 画質: the settings model (Graphics.hpp) against graphics.ts's own guarantees, and its save.
#include "Checks.hpp"
#include "Data.hpp"
#include "Game.hpp"
#include "Graphics.hpp"
#include <fstream>
#include <unistd.h>

using namespace tokyo;
namespace {
GraphicsSettings preset(const char* id) {
    return withPreset(graphicsPreset(id));
}
// A save holding `json`, read back by a fresh Game.
GraphicsSettings restored(const Catalog& catalog, const City& city, const fs::path& path,
                          const string& json) {
    std::ofstream(path) << json;
    Game game(catalog, city);
    game.restore(path);
    require(game.graphicsLoaded == game.prefs.graphics, "the launch's settings are the ones restored");
    return game.prefs.graphics;
}
} // namespace

void checkGraphics(const Catalog& catalog) {
    const auto standard = defaultGraphics();
    require(standard.preset() == graphicsPreset("high") && renderTarget(standard) == fullHD,
            "a fresh Mac is on 高 and still draws the full HD it drew before the presets");
    require(renderTarget(preset("ultra")) == Resolution{2560, 1440} &&
                renderTarget(preset("medium")) == Resolution{1280, 720} &&
                renderTarget(preset("low")) == Resolution{960, 540},
            "each preset draws at graphics.ts's resolution of 1280 × 720 (2, 1, 0.75)");
    for (int p = 0; p < graphics::presetCount; ++p)
        require(withPreset(p).preset() == p, "every preset reads as itself, none hides another");
    require(toJson(preset("low")) == Json{{"preset", "low"}, {"resolution", "0.75"}},
            "the settings write as the Web's tod.graphics does");

    require(withItem(standard, "resolution", "3") == standard &&
                withItem(standard, "shadows", "off") == standard,
            "an unknown value, or a row the Mac does not draw with, changes nothing");
    const auto sharper = withItem(preset("low"), "resolution", "2");
    require(sharper.preset() == graphicsPreset("ultra"),
            "changing a row takes the preset it now matches (graphics.ts withItem)");
    const auto mac = withItem(standard, "resolution", "2.25");
    require(mac.preset() == -1 && renderTarget(mac) == Resolution{2880, 1620} &&
                toJson(mac).at("preset") == "custom" && graphicsSummary(mac) == "カスタム  1620p",
            "the Mac's 1620p matches no preset and reads カスタム");
    require(graphicsSummary(standard) == "高  1080p", "the 設定 row names the preset and its lines");
    auto cycled = standard;
    for (size_t i = 0; i < graphics::items[0].options.size(); ++i)
        cycled = nextOption(cycled, "resolution");
    require(cycled == standard && nextOption(standard, "resolution") != standard,
            "the 設定 row's click goes through every resolution and back");
    require(!needsRestart(standard, preset("low")) && changedRows(standard, preset("low")) == "resolution" &&
                changedRows(standard, standard).empty(),
            "the resolution applies at once; only the rows that differ are named");

    require(parseGraphics(Json()) == standard && parseGraphics(Json::object()) == standard,
            "nothing stored is the default");
    require(parseGraphics(Json{{"preset", "low"}}) == preset("low"), "a stored preset alone brings its rows");
    require(parseGraphics(Json{{"preset", "low"}, {"resolution", "9"}}) == preset("low") &&
                parseGraphics(Json{{"preset", "nope"}, {"resolution", 1}}) == standard,
            "an unknown stored value takes the stored preset's, an unknown preset the default's");
    require(renderTarget(parseGraphics(Json(), 0)).height == 720 &&
                renderTarget(parseGraphics(Json(), 1)).height == 1080 &&
                renderTarget(parseGraphics(Json(), 2)).height == 1620 && parseGraphics(Json(), 7) == standard,
            "a save from before the presets keeps the pixels of its quality (720p, 1080p, 1620p)");

    // The save and the launch's restore. The API never restores (only the desktop's launch does), so
    // the round trip is held here.
    const City city = straightRoad();
    const auto folder = fs::temp_directory_path() / ("tod-settings-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    fs::create_directories(folder);
    const auto path = folder / "drive.json";
    {
        Game before(catalog, city);
        before.prefs.graphics = mac;
        before.save(path);
        Game after(catalog, city);
        after.restore(path);
        require(after.prefs.graphics == mac && after.graphicsLoaded == mac,
                "the 画質 saved comes back, the Mac's own 1620p included");
        const auto saved = readJson(path);
        require(!saved.contains("quality") && saved.at("graphics") == toJson(mac),
                "the save writes the settings object, not the old quality");
    }
    require(restored(catalog, city, path, R"({"version": 1, "quality": 2})") == mac &&
                restored(catalog, city, path, R"({"version": 1, "quality": 0})").preset() ==
                    graphicsPreset("medium"),
            "an old save's quality becomes the resolution of the same pixels");
    require(restored(catalog, city, path, R"({"version": 1, "quality": 0, "graphics": {"preset": "low"}})") ==
                preset("low"),
            "the settings object wins over a quality left beside it");
    Game game(catalog, city);
    game.action(Action::Quality);
    require(game.prefs.graphics == nextOption(standard, "resolution"),
            "画質 on the 設定 screen steps the resolution");
    fs::remove_all(folder);
}
