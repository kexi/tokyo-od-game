// The story panels' pictures (StoryArt.cpp, B8). Apart from Pursuit.cpp: Canvas.hpp brings CoreGraphics,
// whose Point and the canvas's End would be ambiguous under that file's using-directives.
#include "StoryArt.hpp"
#include "Checks.hpp"
#include "Licence.hpp"
#include <algorithm>
#include <cstdlib>
#include <string>
#include <vector>

namespace {
using Pixels = std::vector<uint8_t>;
constexpr int width = int(tokyo::story::artW), height = int(tokyo::story::artH);
Pixels drawn(tokyo::pursuit::Art art, float progress, const tokyo::pursuit::StoryWords& words) {
    Pixels pixels(size_t(width) * size_t(height) * 4, 0);
    tokyo::Canvas paint(width, height, 1, pixels.data(), size_t(width) * 4);
    tokyo::story::drawPanel(paint, art, progress, words);
    return pixels;
}
// Pixels a step of 16 or more in some channel off the one to their left: a shape's edge. The sky's and the
// vignette's gradients alone change by a level or two a pixel, so a picture of nothing else has none.
size_t edges(const Pixels& pixels) {
    size_t found = 0;
    for (size_t i = 4; i < pixels.size(); i += 4) {
        const bool rowStart = i / 4 % size_t(width) == 0;
        if (rowStart)
            continue;
        bool step = false;
        for (size_t c = 0; c < 3; ++c)
            step = step || std::abs(int(pixels[i + c]) - int(pixels[i + c - 4])) >= 16;
        found += step ? 1 : 0;
    }
    return found;
}
} // namespace

// Every picture covers its canvas and shows shapes over its sky, no two are the same, the words of the case
// are in those that carry them, and a picture changes through its panel exactly when framesOf says it does
// (the HUD keeps one drawing of the others for the whole panel).
void checkStoryArt() {
    using namespace tokyo::pursuit;
    using namespace tokyo::pursuit::rules;
    using tokyo::decideSanction;
    StoryWords words;
    words.charges = {"信号無視（赤色等）（道路交通法 第7条）", "公務執行妨害（刑法 第95条第1項）"};
    words.place = "中央区 銀座";
    words.stamp = stampOf(decideSanction(int(SUSPENSION_REVOKE[0]), 0), int(SUSPENSION_REVOKE[0]));
    const auto check = [](bool ok, Art art, const char* what) {
        require(ok, (std::string("the picture ") + artName(art) + " " + what).c_str());
    };
    std::vector<Pixels> all;
    for (int a = int(Art::arrested); a <= int(Art::warrant); ++a) {
        const auto art = Art(a);
        auto pixels = drawn(art, 0, words);
        bool covered = true;
        for (size_t i = 3; i < pixels.size(); i += 4)
            covered = covered && pixels[i] == 255;
        check(covered, art, "covers its canvas");
        check(edges(pixels) > 1000, art, "shows shapes over its sky");
        check(std::ranges::find(all, pixels) == all.end(), art, "is like no other");
        const bool moves = tokyo::story::framesOf(art) > 1;
        // Half a blink's step past the first, and the panel's end: a lamp on again there is off here.
        const float second = 1.5f / float(tokyo::story::framesOf(art));
        const bool changed =
            drawn(art, std::min(second, 1.f), words) != pixels || drawn(art, 1, words) != pixels;
        check(changed == moves, art, "changes through its panel exactly when framesOf says so");
        const bool carriesWords = art == Art::redTicket || art == Art::warrant || art == Art::licence ||
                                  art == Art::tvNews || art == Art::plate;
        check((drawn(art, 0, {}) != pixels) == carriesWords, art, "carries the case's words, or none");
        all.push_back(std::move(pixels));
    }
}
