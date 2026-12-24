#pragma once
// The illustrations of the story panels (src/game/storyArt.ts drawPanel and its DRAW table): flat shapes
// on a canvas of ART_W × ART_H, faceless people, no real place, emblem or organisation's name. The shapes
// are code on the Web, not a table, so they are written again here with the function each came from
// (knowledge/mac-police.md); the canvas's size, the channel and every word come from the Web at build
// time (PursuitRules.cmake).
#include "Canvas.hpp"
#include "Pursuit.hpp"

namespace tokyo::story {
inline constexpr float artW = pursuit::rules::ART_W, artH = pursuit::rules::ART_H;
// One panel on `paint` in the panel's own units (0..artW, 0..artH): the caller has put that box where the
// panel goes (translate and scale) and clipped to it. `progress` (0–1 through the panel) moves it a little,
// a slow push-in, and blinks its lamps.
void drawPanel(Canvas& paint, pursuit::Art art, float progress, const pursuit::StoryWords& words);
} // namespace tokyo::story
