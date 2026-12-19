#pragma once
#include "Geometry.hpp"
#include "OpticsRules.hpp"
#include <algorithm>
#include <cstddef>
#include <string_view>

namespace tokyo {
namespace optics {
using rules::optics::BloomMode;
inline constexpr int bloomModeCount = int(std::size(rules::optics::bloomModes));
// The chain is allocated once for every 画質 (bloom.ts MODES: 1/2 down to 1/32 today) so a change
// never reallocates or rebinds it. Its first divisor and length follow MODES, so a change there
// resizes the textures and Metal 4's tables with it instead of reading past them.
consteval int smallestFirst() {
    int first = 0;
    for (const auto& mode : rules::optics::bloomModes) {
        const bool smaller = mode.levels > 0 && (first == 0 || mode.first < first);
        first = smaller ? mode.first : first;
    }
    return first;
}
inline constexpr int chainFirst = smallestFirst();
// The chain level a mode's prefilter writes: its MODES divisor in halvings from chainFirst.
constexpr int levelOf(int divisor) {
    int level = 0;
    while ((chainFirst << level) < divisor)
        ++level;
    return level;
}
consteval int chainLength() {
    int length = 0;
    for (const auto& mode : rules::optics::bloomModes)
        length = mode.levels > 0 ? std::max(length, levelOf(mode.first) + mode.levels) : length;
    return length;
}
inline constexpr int chainLevels = chainLength();
consteval bool modesShareTheChain() {
    const bool chained = chainFirst > 0 && chainLevels > 0;
    if (!chained)
        return false;
    for (const auto& mode : rules::optics::bloomModes) {
        const bool stray = mode.levels > 0 && (chainFirst << levelOf(mode.first)) != mode.first;
        if (stray)
            return false;
    }
    return true;
}
static_assert(modesShareTheChain(),
              "every chained 画質 must start a power of two below the smallest divisor");

// How far the sun is above the horizon as the scene's light: 1 by day, 0 at night (Uniforms.sun.w).
float daylight(float hour);
struct BloomSettings {
    float threshold = 0, strength = 0;
};
// bloom.ts bloomSettings: night is 1 − daylight, overcast the frame's rain.
BloomSettings bloomSettings(float night, float overcast);
// bloom.ts bloomShare: what a pixel of exposed brightness b brings into the chain, as a share of itself.
float bloomShare(float exposed, float threshold);
const BloomMode& bloomMode(int index);
// The option's index in the 画質 row, or -1 if no option has that name.
int bloomIndex(std::string_view name);
struct Size {
    int width = 0, height = 0;
    bool operator==(const Size&) const = default;
};
// Level 0 is 1/chainFirst of the frame, each next one half again (bloom.ts fit), at least a texel.
Size chainLevel(int width, int height, int level);
// The chain level the prefilter writes for a mode (its MODES divisor): 0 for 1/2, 1 for 1/4.
int firstLevel(const BloomMode& mode);
// The full-screen passes between the city and the resolve: the chain and the compose, which always runs.
int postPasses(const BloomMode& mode);
} // namespace optics

// The compose and chain passes' parameters: the MSL struct Optics in Drive.metal, field for field.
struct OpticsUniforms {
    F4 knee{};          // threshold, threshold − knee, 2·knee, 1 / (4·knee)
    float strength = 0; // 0 when 画質 › 光のにじみ is なし
    float cap = 0;      // bloom.ts CAP
    float halfMax = 0;  // shaderMath.ts HALF_MAX
    float scale = 1;    // the share of the light above the threshold the chain carries (Optics.cpp)
};
static_assert(sizeof(OpticsUniforms) == 32 && offsetof(OpticsUniforms, strength) == 16 &&
              offsetof(OpticsUniforms, cap) == 20 && offsetof(OpticsUniforms, halfMax) == 24 &&
              offsetof(OpticsUniforms, scale) == 28);
OpticsUniforms opticsFor(const Frame& frame);

// Statistics of a rectangle of an 8-bit picture (display values), for the capture's measure.
struct Measure {
    size_t pixels = 0;
    double meanLuma = 0, maxLuma = 0, detail = 0, shareAbove = 0;
    std::array<double, 3> meanRgb{};
};
// rect is u0, v0, u1, v1 in 0–1. above compares a pixel's brightest channel (the bloom's measure).
Measure measure(const Picture& image, std::array<double, 4> rect, double above);
} // namespace tokyo
