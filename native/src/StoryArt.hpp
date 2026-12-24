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
// panel goes (translate and scale) and clipped to it. `progress` (0–1 through the panel) blinks its lamps
// and moves what moves in it. The Web's slow push-in is not drawn here but by pushIn.
void drawPanel(Canvas& paint, pursuit::Art art, float progress, const pursuit::StoryWords& words);
// How much larger the picture is pasted at `progress` (storyArt.ts drawPanel's zoom about its centre). Why
// at the paste: most pictures change in nothing else, so one drawing serves the whole panel. The vignette
// grows with it, which the Web's does not: 3.5 % at the panel's end.
inline float pushIn(float progress) {
    return 1 + .035f * progress;
}
// How many different pictures `art` shows through a panel: 1 for one that stands still, the blinks of one
// whose lamp or grain steps, and movingFrames for one that moves all the time.
inline constexpr int movingFrames = 60;
int framesOf(pursuit::Art art);
} // namespace tokyo::story
