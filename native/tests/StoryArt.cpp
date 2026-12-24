// The story panels' pictures (StoryArt.cpp, B8). Apart from Pursuit.cpp: Canvas.hpp brings CoreGraphics,
// whose Point and the canvas's End would be ambiguous under that file's using-directives.
#include "StoryArt.hpp"
#include "Checks.hpp"
#include "Licence.hpp"
#include <algorithm>
#include <string>
#include <vector>

// Every picture is drawn without failing, and fills its canvas with more than one colour (an offscreen
// Canvas of ART_W × ART_H at the start and the end of the panel).
void checkStoryArt() {
    using namespace tokyo::pursuit;
    using namespace tokyo::pursuit::rules;
    using tokyo::Canvas;
    using tokyo::decideSanction;
    const int width = int(tokyo::story::artW), height = int(tokyo::story::artH);
    StoryWords words;
    words.charges = {"信号無視（赤色等）（道路交通法 第7条）", "公務執行妨害（刑法 第95条第1項）"};
    words.place = "中央区 銀座";
    words.stamp = stampOf(decideSanction(int(SUSPENSION_REVOKE[0]), 0), int(SUSPENSION_REVOKE[0]));
    for (int a = int(Art::arrested); a <= int(Art::warrant); ++a) {
        const auto art = Art(a);
        for (const float progress : {0.f, 1.f}) {
            std::vector<uint8_t> pixels(size_t(width) * size_t(height) * 4, 0);
            {
                Canvas paint(width, height, 1, pixels.data(), size_t(width) * 4);
                tokyo::story::drawPanel(paint, art, progress, words);
            }
            size_t painted = 0;
            std::vector<uint32_t> seen;
            for (size_t i = 0; i < pixels.size(); i += 4) {
                painted += pixels[i + 3] > 0 ? 1 : 0;
                const uint32_t colour =
                    uint32_t(pixels[i]) << 16 | uint32_t(pixels[i + 1]) << 8 | pixels[i + 2];
                if (i % (4 * 97) == 0 && std::ranges::find(seen, colour) == seen.end() && seen.size() < 64)
                    seen.push_back(colour);
            }
            require(
                painted == pixels.size() / 4 && seen.size() > 4,
                (std::string("the ") + artName(art) + " picture covers its canvas with a picture").c_str());
        }
    }
}
