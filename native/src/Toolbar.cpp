#include "Toolbar.hpp"
#include "Keys.hpp"
#include "ToolbarRules.hpp"
#include <algorithm>

namespace tokyo {
namespace {
// The Web's button → the Mac's action, by the Web's id. Why not by name: the names do not mean the
// same. The Web's mission opens 目的地を選ぶ, which is the Mac's Nav (目的地を検索, M); the Mac's
// Mission starts a mission at once. The Web's ground switches the ground's photo, the Mac's Ground the
// 標高 line (2 / F2), so its label and tooltip say so. A label or title left null is the Web's.
struct MacTool {
    std::string_view id;
    Action action;
    const char* label = nullptr;
    const char* title = nullptr;
};
constexpr MacTool macTools[] = {
    {"mission", Action::Nav, nullptr, "目的地を検索（駅名・スポット・地図・ミッション）"},
    {"autopilot", Action::Pilot},
    {"warp", Action::Warp},
    {"wideMap", Action::WideMap},
    {"taxi", Action::Taxi},
    {"replay", Action::Replay},
    {"weather", Action::Weather},
    {"ground", Action::Ground, "標高", "標高の表示を切り替える"},
    {"camera", Action::Camera},
    {"screenshot", Action::Capture},
    {"mute", Action::Sound},
    {"help", Action::Help},
    {"settings", Action::Settings},
    {"credits", Action::Credits},
    {"title", Action::Title},
    {"door", Action::Door},
    {"talk", Action::Talk},
    {"phone", Action::Phone},
    {"indicatorLeft", Action::IndicatorsL},
    {"indicatorRight", Action::IndicatorsR},
    {"hazard", Action::Hazard},
    {"lights", Action::Lights},
    {"highBeam", Action::Beam},
    {"wipers", Action::Wipers},
    {"belt", Action::Belt},
    {"minimap", Action::MiniMap},
    {"time", Action::Time},
    {"pause", Action::Pause},
    {"reset", Action::Reset},
};
// The HUD's margin on the right: the weather and score plates end 28 from the edge (Overlay driving()).
constexpr float rightMargin = 28;
// Under the 免許停止の対象 plate (its bottom at 168), with the plates' own 11–12 between them. Why not
// the Web's bottom right: the Mac's speedometer sits there, and its click region reaches 250 up.
constexpr float top = 168 + 12;
const MacTool* macTool(std::string_view id) {
    for (const auto& tool : macTools)
        if (tool.id == id)
            return &tool;
    return nullptr;
}
const Tool& doorTool() {
    const auto all = tools();
    const auto door =
        std::find_if(all.begin(), all.end(), [](const Tool& t) { return t.action == Action::Door; });
    return *door;
}
} // namespace

std::span<const Tool> tools() {
    static const vector<Tool> list = [] {
        vector<Tool> out;
        for (const auto& web : toolbar::webTools) {
            const auto* mac = macTool(web.id);
            if (!mac)
                continue;
            out.push_back({web.id, mac->label ? mac->label : web.label, mac->title ? mac->title : web.title,
                           mac->action, web.wide});
        }
        return out;
    }();
    return list;
}
vector<std::string_view> toolsWithoutAction() {
    vector<std::string_view> out;
    for (const auto& web : toolbar::webTools)
        if (!macTool(web.id))
            out.emplace_back(web.id);
    return out;
}
ToolbarLayout toolbarLayout(float w, float h, bool walking) {
    ToolbarLayout out;
    out.wide = w >= toolbar::wideWidth && h >= toolbar::wideHeight;
    const int columns = out.wide ? toolbar::wideColumns : toolbar::columns;
    const float cellW = toolbar::buttonWidth, cellH = toolbar::buttonHeight, gap = toolbar::gap;
    const float left = w - rightMargin - float(columns) * cellW - float(columns - 1) * gap;
    int index = 0;
    for (const auto& tool : tools()) {
        const bool hidden = tool.wide && !out.wide;
        if (hidden)
            continue;
        const bool onFoot = walking && tool.action == Action::Pilot;
        const int column = index % columns, row = index / columns;
        out.cells.push_back(
            {onFoot ? doorTool() : tool,
             {left + float(column) * (cellW + gap), top + float(row) * (cellH + gap), cellW, cellH}});
        ++index;
    }
    return out;
}
bool toolbarVisible(const Game& game) {
    const bool driverSeat = game.camera == 1 && !game.walking;
    return game.playing() && game.prefs.hud && game.prefs.toolbar && !driverSeat;
}
bool toolbarActive(const Game& game, Action action) {
    const auto& driver = game.driver;
    switch (action) {
    case Action::Pilot:
        return game.automatic;
    case Action::Hazard:
        return driver.hazards;
    case Action::IndicatorsL:
        return !driver.hazards && driver.indicator < 0;
    case Action::IndicatorsR:
        return !driver.hazards && driver.indicator > 0;
    case Action::Lights:
        // Lit, whether by the switch or the automatic lamps (Driver::updateLights).
        return driver.car.lights.x > 0;
    case Action::Beam:
        return driver.high;
    case Action::Wipers:
        return driver.wipers > 0;
    case Action::Belt:
        return driver.belt;
    case Action::Sound:
        return game.prefs.muted;
    case Action::MiniMap:
        return game.prefs.map;
    case Action::Ground:
        return game.showGround;
    default:
        return false;
    }
}
string toolTip(const Tool& tool, bool ccd) {
    const auto key = keyCap(tool.action, ccd);
    if (key.empty())
        return tool.title;
    return string(tool.title) + " (" + string(key) + ")";
}
} // namespace tokyo
