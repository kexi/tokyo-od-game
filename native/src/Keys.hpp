#pragma once
#include "Game.hpp"
#include <string_view>

namespace tokyo {
// The keyboard: each key (a macOS virtual key code) with what its keycap reads and the action it
// runs. keyAction (Game.hpp) and keyCap both read this one table, so a button's keycap cannot name a
// key that does something else. Why a table rather than the switch it was: the toolbar and the tests
// need the key of an action, and a switch only answers the other way round.
struct KeyBinding {
    // Which key layout (設定 › キー配置) the key belongs to: both, or only WASD or only 矢印キー (City
    // Car Driving's).
    enum class Layout : uint8_t { Both, Wasd, Ccd };
    // Whether Shift matters: most keys ignore it; O is 広域地図 with Shift (input.ts SHIFT_ACTIONS).
    enum class Shift : uint8_t { Any, With };
    int code;
    const char* cap;
    Action action;
    Layout layout = Layout::Both;
    Shift shift = Shift::Any;
};
// In the order keyCap searches: the number keys before their F-key twins, so a keycap reads 1, 2, 5,
// 8, 9 and 0 as the Web's on a Mac (input.ts keyFor with DIGIT_ACTIONS), 6 (標高, the Mac's own) alike,
// and 広域地図 before ミニマップ on the same O.
inline constexpr KeyBinding keyBindings[] = {
    {36, "Enter", Action::Accept},
    {76, "Enter", Action::Accept},
    {53, "Esc", Action::Back},
    {123, "←", Action::Left},
    {124, "→", Action::Right},
    {125, "↓", Action::Down},
    {126, "↑", Action::Up},
    {0, "A", Action::Pilot, KeyBinding::Layout::Ccd},
    {38, "J", Action::Pilot, KeyBinding::Layout::Wasd},
    {15, "R", Action::Reset},
    {8, "C", Action::Camera},
    {9, "V", Action::PreviousCamera},
    {17, "T", Action::Time},
    {16, "Y", Action::Weather},
    {45, "N", Action::Mission},
    {34, "I", Action::Credits},
    {14, "E", Action::Talk},
    {12, "Q", Action::Door},
    {3, "F", Action::Phone},
    {43, ",", Action::IndicatorsL},
    {47, ".", Action::IndicatorsR},
    {5, "G", Action::Hazard},
    {37, "L", Action::Lights},
    {40, "K", Action::Beam},
    {48, "Tab", Action::Wipers},
    {11, "B", Action::Belt},
    {35, "P", Action::Pause},
    {46, "M", Action::Nav},
    {31, "⇧O", Action::WideMap, KeyBinding::Layout::Both, KeyBinding::Shift::With},
    {31, "O", Action::MiniMap},
    {7, "X", Action::Warp},
    {32, "U", Action::Taxi},
    {18, "1", Action::Help},
    {122, "F1", Action::Help},
    {19, "2", Action::Ground},
    {120, "F2", Action::Ground},
    {22, "6", Action::Elevation},
    {97, "F6", Action::Elevation},
    {23, "5", Action::Replay},
    {96, "F5", Action::Replay},
    {28, "8", Action::Sound},
    {100, "F8", Action::Sound},
    {25, "9", Action::Home},
    {115, "Home", Action::Home},
    {29, "0", Action::Capture},
    {111, "F12", Action::Capture},
    {50, "`", Action::Hud},
};
// What the keycap of an action reads in a layout (the first key of the table that runs it), or "" for
// an action no key runs (設定, タイトル).
std::string_view keyCap(Action action, bool ccd);
} // namespace tokyo
