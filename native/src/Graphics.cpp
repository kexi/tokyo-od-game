#include "Graphics.hpp"

namespace tokyo {
namespace {
using graphics::items;
using graphics::presets;

int optionOf(int item, std::string_view value) {
    const auto& options = items[item].options;
    for (size_t i = 0; i < options.size(); ++i)
        if (options[i].value == value)
            return int(i);
    return -1;
}
// "1.5" → 150: the resolution row's factor in hundredths, read by hand.
// Why not std::stod: it reads the decimal point of the C locale the process happens to run in.
int hundredths(std::string_view text) {
    int whole = 0, fraction = 0, digits = 0;
    bool afterPoint = false;
    for (const char c : text) {
        if (c == '.') {
            afterPoint = true;
            continue;
        }
        const bool isDigit = c >= '0' && c <= '9';
        if (!isDigit)
            return 100;
        if (!afterPoint)
            whole = whole * 10 + (c - '0');
        else if (digits < 2) {
            fraction = fraction * 10 + (c - '0');
            ++digits;
        }
    }
    for (; digits < 2; ++digits)
        fraction *= 10;
    return whole * 100 + fraction;
}
} // namespace

int graphicsItem(std::string_view key) {
    for (int i = 0; i < graphics::itemCount; ++i)
        if (items[i].key == key)
            return i;
    return -1;
}
int graphicsPreset(std::string_view id) {
    for (int i = 0; i < graphics::presetCount; ++i)
        if (presets[i].id == id)
            return i;
    return -1;
}
int GraphicsSettings::preset() const {
    for (int p = 0; p < graphics::presetCount; ++p) {
        bool matches = true;
        for (int i = 0; i < graphics::itemCount; ++i)
            matches = matches && items[i].options[choice[i]].value == std::string_view(presets[p].values[i]);
        if (matches)
            return p;
    }
    return -1;
}
std::string_view GraphicsSettings::value(std::string_view key) const {
    const int i = graphicsItem(key);
    if (i < 0)
        return {};
    return items[i].options[choice[i]].value;
}
GraphicsSettings withPreset(int preset) {
    GraphicsSettings s;
    const bool isPreset = preset >= 0 && preset < graphics::presetCount;
    if (!isPreset)
        return s;
    // GraphicsRules.cmake stops the configure when a preset's value is not an option of its row.
    for (int i = 0; i < graphics::itemCount; ++i)
        s.choice[i] = uint8_t(optionOf(i, presets[preset].values[i]));
    return s;
}
GraphicsSettings defaultGraphics() {
    // Why not graphicsPreset("high") here: a preset renamed in graphics.ts would give -1 and the first
    // option, 1620p, without a word; GraphicsRules.cmake stops the configure instead (macDefaultPreset).
    return withPreset(graphics::defaultPreset);
}
GraphicsSettings withItem(GraphicsSettings s, std::string_view key, std::string_view value) {
    const int item = graphicsItem(key);
    if (item < 0)
        return s;
    const int option = optionOf(item, value);
    if (option < 0)
        return s;
    s.choice[item] = uint8_t(option);
    return s;
}
GraphicsSettings nextOption(GraphicsSettings s, std::string_view key) {
    const int item = graphicsItem(key);
    if (item < 0)
        return s;
    s.choice[item] = uint8_t((s.choice[item] + 1) % items[item].options.size());
    return s;
}
GraphicsSettings nextPreset(const GraphicsSettings& s) {
    const int now = s.preset();
    return withPreset(now < 0 ? 0 : (now + 1) % graphics::presetCount);
}
bool needsRestart(const GraphicsSettings& loaded, const GraphicsSettings& now) {
    for (int i = 0; i < graphics::itemCount; ++i)
        if (items[i].restart && loaded.choice[i] != now.choice[i])
            return true;
    return false;
}
GraphicsSettings parseGraphics(const Json& raw, std::optional<int> legacyQuality) {
    auto s = defaultGraphics();
    if (!raw.is_object()) {
        // The Mac's three steps before the presets, each kept at its pixels: 1620p is the Mac's own row.
        constexpr const char* legacy[] = {"1", "1.5", "2.25"};
        const bool isLegacy = legacyQuality && *legacyQuality >= 0 && *legacyQuality < int(std::size(legacy));
        return isLegacy ? withItem(s, "resolution", legacy[*legacyQuality]) : s;
    }
    // A row added since these were stored takes the stored preset's value, as graphics.ts does: from
    // the default, a Mac on 低 would get the new row at 高's and read カスタム.
    const auto preset = raw.find("preset");
    const bool hasPreset = preset != raw.end() && preset->is_string();
    const int stored = hasPreset ? graphicsPreset(preset->get<string>()) : -1;
    if (stored >= 0)
        s = withPreset(stored);
    for (const auto& item : items) {
        const auto value = raw.find(item.key);
        const bool isText = value != raw.end() && value->is_string();
        if (isText)
            s = withItem(s, item.key, value->get<string>());
    }
    return s;
}
Json toJson(const GraphicsSettings& s) {
    const int preset = s.preset();
    Json out = {{"preset", preset < 0 ? "custom" : presets[preset].id}};
    for (int i = 0; i < graphics::itemCount; ++i)
        out[items[i].key] = items[i].options[s.choice[i]].value;
    return out;
}
std::string changedRows(const GraphicsSettings& before, const GraphicsSettings& after) {
    std::string rows;
    for (int i = 0; i < graphics::itemCount; ++i) {
        if (before.choice[i] == after.choice[i])
            continue;
        if (!rows.empty())
            rows += ',';
        rows += items[i].key;
    }
    return rows;
}
Resolution renderTarget(const GraphicsSettings& s) {
    return resolutionFor(hundredths(s.value("resolution")));
}
int shadowMapSize(const GraphicsSettings& s) {
    const auto value = s.value("shadows");
    // GraphicsRules.cmake stops the configure on a value that is neither digits nor off.
    int size = 0;
    for (const char c : value) {
        const bool isDigit = c >= '0' && c <= '9';
        if (!isDigit)
            return 0;
        size = size * 10 + (c - '0');
    }
    return size;
}
bool antialiasOn(const GraphicsSettings& s) {
    return s.value("antialias") != "off";
}
bool rainGlassOn(const GraphicsSettings& s) {
    return s.value("rainGlass") != "off";
}
TrafficDensity trafficDensity(const GraphicsSettings& s) {
    const auto value = s.value("traffic");
    const auto& base = graphics::trafficSteps[graphics::trafficBase];
    // GraphicsRules.cmake stops the configure on an option without a step, so the loop always finds one.
    for (const auto& step : graphics::trafficSteps) {
        if (step.value != value)
            continue;
        return {float(step.maxAiCars) / float(base.maxAiCars), step.crowdScale / base.crowdScale};
    }
    return {};
}
int surfaceLevel(const GraphicsSettings& s, std::string_view key) {
    const auto value = s.value(key);
    auto levelIn = [&](std::span<const char* const> names) {
        for (size_t i = 0; i < names.size(); ++i)
            if (value == names[i])
                return int(i);
        return -1;
    };
    if (key == "reflections")
        return levelIn(graphics::reflectionsLevels);
    if (key == "windows")
        return levelIn(graphics::windowsLevels);
    if (key == "wetRoads")
        return levelIn(graphics::wetRoadsLevels);
    return -1;
}
GraphicsSettings storedGraphics(const Json& save) {
    if (!save.is_object())
        return defaultGraphics();
    // Before the presets a save had "quality" (0–2) for the resolution alone.
    const auto legacy = save.find("quality");
    const bool hasLegacy = legacy != save.end() && legacy->is_number_integer();
    const auto found = save.find("graphics");
    const Json stored = found != save.end() ? *found : Json();
    auto s = parseGraphics(stored, hasLegacy ? std::optional{legacy->get<int>()} : std::nullopt);
    auto holds = [&](const char* key) { return stored.is_object() && stored.contains(key); };
    // 光のにじみ and フロントガラスの雨粒 were settings of their own before they joined the 画質. Why not
    // let the preset decide them: a player who had switched the drops off would get them back.
    const auto bloom = save.find("bloom");
    const bool hasBloom = !holds("bloom") && bloom != save.end() && bloom->is_string();
    if (hasBloom)
        s = withItem(s, "bloom", bloom->get<string>());
    const auto glass = save.find("rainGlass");
    const bool hasGlass = !holds("rainGlass") && glass != save.end() && glass->is_boolean();
    if (hasGlass)
        s = withItem(s, "rainGlass", glass->get<bool>() ? "on" : "off");
    return s;
}
GraphicsSettings savedGraphics(const fs::path& path) {
    std::error_code error;
    const bool readable = !path.empty() && fs::exists(path, error);
    if (!readable)
        return defaultGraphics();
    // Why not report a broken save here: Game::restore reads the same file right after and says so.
    try {
        const auto dict = readJson(path);
        return dict.value("version", 0) == 1 ? storedGraphics(dict) : defaultGraphics();
    } catch (const std::exception&) {
        return defaultGraphics();
    }
}
std::string presetName(const GraphicsSettings& s) {
    const int preset = s.preset();
    return preset < 0 ? graphics::customLabel : presets[preset].label;
}
std::string optionName(const GraphicsSettings& s, int item) {
    const bool isItem = item >= 0 && item < graphics::itemCount;
    if (!isItem)
        return {};
    const std::string name = items[item].options[s.choice[item]].label;
    const bool isResolution = std::string_view(items[item].key) == "resolution";
    if (!isResolution)
        return name;
    return name + "  " + std::to_string(renderTarget(s).height) + "p";
}
std::string graphicsSummary(const GraphicsSettings& s) {
    return presetName(s) + "  " + std::to_string(renderTarget(s).height) + "p";
}
} // namespace tokyo
