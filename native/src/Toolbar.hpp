#pragma once
#include "Overlay.hpp"
#include <span>

namespace tokyo {
// A toolbar button: the Web's entry (toolbar.ts ITEMS through ToolbarRules.cmake) and the Mac action it
// runs.
struct Tool {
    const char* id;    // the Web's action name, as the API reports the button
    const char* label; // on the button (ja.ts toolbar.*)
    const char* title; // the tooltip (ja.ts toolbarTitle.*, or the label)
    Action action;
    bool wide; // shown on wide screens only (.wide-only)
};
// The entries of ITEMS the Mac has an action for, in the Web's order.
std::span<const Tool> tools();
// The ids of ITEMS the Mac shows no button for (no action of its own to run).
vector<std::string_view> toolsWithoutAction();
struct ToolCell {
    Tool tool;
    Rect bounds;
};
struct ToolbarLayout {
    bool wide = false;
    vector<ToolCell> cells;
};
// Where the buttons go on the HUD's logical w × h: down the right edge, between the score's plates and
// the speedometer, in the Web's columns and order (row by row). Every button (wide) where the Web's wide
// columns fit there, which the HUD's 1100 × 860 or more always leaves room for. On foot without 乗降's own
// button 自動運転's cell is 乗降, as the bottom buttons the toolbar replaces had it.
ToolbarLayout toolbarLayout(float w, float h, bool walking = false);
// Whether the HUD draws the toolbar now: on the road with the HUD and the toolbar on, hidden from the
// driver's seat (the view keeps the windshield clear, as it does for the bottom buttons), under an opaque
// loading screen and under a story's panel.
bool toolbarVisible(const Game& game);
// Whether a button's switch is on (自動運転, the lamps, the indicators, 消音, the small map, …), drawn lit.
bool toolbarActive(const Game& game, Action action);
// The tooltip: "title (key)" as labelToolbar writes the button's title, or the title alone.
string toolTip(const Tool& tool, bool ccd);
} // namespace tokyo
