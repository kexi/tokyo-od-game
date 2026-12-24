#include "Toolbar.hpp"
#include "Keys.hpp"
#include "ToolbarRules.hpp"
#include <algorithm>

namespace tokyo {
namespace {
// The Web's button → the Mac's action, by the Web's id. Why not by name: the names do not mean the
// same. The Web's mission opens 目的地を選ぶ, which is the Mac's Nav (目的地を検索, M); the Mac's
// Mission starts a mission at once. A label or title left null is the Web's: ground is the Web's 地面, the
// ground's photo (2 / F2), as the Mac's Ground is since ⑪.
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
    {"ground", Action::Ground},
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
// The speedometer's dial (Overlay gauge(): 108 round h − 143, its shadow 4 lower) reaches this far up.
constexpr float speedometerReach = 143 + 108 + 4;
const MacTool* macTool(std::string_view id) {
    for (const auto& tool : macTools)
        if (tool.id == id)
            return &tool;
    return nullptr;
}
// 乗降's entry, or none if toolbar.ts drops it (then 自動運転 keeps its cell on foot too).
const Tool* doorTool() {
    const auto all = tools();
    const auto door =
        std::find_if(all.begin(), all.end(), [](const Tool& t) { return t.action == Action::Door; });
    return door == all.end() ? nullptr : &*door;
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
    const float cellW = toolbar::buttonWidth, cellH = toolbar::buttonHeight, gap = toolbar::gap;
    const auto leftOf = [&](int columns) {
        return w - rightMargin - float(columns) * cellW - float(columns - 1) * gap;
    };
    const auto wideRows = int((tools().size() + toolbar::wideColumns - 1) / toolbar::wideColumns);
    const float wideBottom = top + float(wideRows) * cellH + float(wideRows - 1) * gap;
    // Every button wherever the wide columns fit between the plates and the speedometer, on the right
    // half. Why not the Web's min-width 1400 / min-height 760: they are CSS px of a page whose HUD keeps
    // its size as the window grows, while the Mac's HUD scales as a whole until 1100 × 860 fits
    // (logicalSize), so in its units the width follows the aspect ratio alone: a MacBook's 16:10 full
    // screen came out at 1376 and lost 14 buttons, a small 16:9 window kept them all.
    out.wide = wideBottom + gap <= h - speedometerReach && leftOf(toolbar::wideColumns) >= w * .5f;
    const int columns = out.wide ? toolbar::wideColumns : toolbar::columns;
    const float left = leftOf(columns);
    // On foot 自動運転's cell is 乗降 where 乗降 has no button of its own, as the bottom buttons had it.
    // Why not always, as the plan's default had it: with every button (every real screen) 乗降 showed
    // twice, 自動運転 was gone and state.toolbar listed the id door twice. The Web swaps nothing on foot,
    // and 自動運転 pressed on foot does nothing there as here (Game::action Pilot).
    const auto* door = doorTool();
    const bool doorShown = door && (out.wide || !door->wide);
    int index = 0;
    for (const auto& tool : tools()) {
        const bool hidden = tool.wide && !out.wide;
        if (hidden)
            continue;
        const bool onFoot = walking && !doorShown && door && tool.action == Action::Pilot;
        const int column = index % columns, row = index / columns;
        out.cells.push_back(
            {onFoot ? *door : tool,
             {left + float(column) * (cellW + gap), top + float(row) * (cellH + gap), cellW, cellH}});
        ++index;
    }
    return out;
}
bool toolbarVisible(const Game& game) {
    const bool driverSeat = game.camera == 1 && !game.walking;
    // Not under an opaque loading screen: render() draws the cover alone, and no button takes a click.
    // Nor under a story's panel, which stands in the HUD's place (Overlay's storyPanel).
    return game.playing() && game.prefs.hud && game.prefs.toolbar && !driverSeat && !game.covered() &&
           !game.police.story;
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
