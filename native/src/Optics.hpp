#pragma once
#include "Geometry.hpp"
#include "OpticsRules.hpp"
#include <algorithm>
#include <cstddef>
#include <optional>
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

using rules::optics::BlurMode;
inline constexpr int blurModeCount = int(std::size(rules::optics::blurModes));
const BlurMode& blurMode(int index);
// The option's index in the 画質 row, or -1 if no option has that name.
int blurIndex(std::string_view name);
// motionBlur.ts update's swingSmoothed: one step of the view's turn rate towards yawRate (rad/s).
float followSwing(float swing, float yawRate, float dt);
// What the blur does this frame (motionBlur.ts update). radial and swing are what the shader gets:
// 0 when inactive, radial already × OFF_VIEW_RADIAL when the vanishing point is out of the view.
struct Blur {
    bool active = false;
    float radial = 0;        // the share of the way to the focus each pixel is smeared over
    float swing = 0;         // the sideways smear in screen uv
    std::optional<F2> focus; // the vanishing point in screen uv (origin top left); none when out of view
};
// From the car's speed (km/h), the smoothed turn of the view (rad/s), the vanishing point and the
// 画質 row's strength. on is false where the Web stops the blur (on foot, in a taxi, replays, photos).
Blur blur(float kmh, float yawRate, std::optional<F2> focus, float strength, bool on);
// The point AHEAD_M ahead of the car and AHEAD_UP_M above it in screen uv, if it is in front of the
// eye and within IN_VIEW_NDC of the centre (main.ts).
std::optional<F2> vanishingPoint(const Camera& camera, const Pose& car, int width, int height);
Blur blurFor(const Frame& frame, int width, int height);
// {active, radial, swing, focus: [u, v] or null} as the API reports it (state.optics, capture).
Json describe(const Blur& blur);
} // namespace optics

// The compose, chain and resolve passes' parameters: the MSL struct Optics in Drive.metal, field for field.
struct OpticsUniforms {
    F4 knee{};               // threshold, threshold − knee, 2·knee, 1 / (4·knee)
    float strength = 0;      // 0 when 画質 › 光のにじみ is なし
    float cap = 0;           // bloom.ts CAP
    float halfMax = 0;       // shaderMath.ts HALF_MAX
    float scale = 1;         // the share of the light above the threshold the chain carries (Optics.cpp)
    F4 blur{.5f, .5f, 0, 0}; // the blur's focus u, v (screen uv, top left), radial, swing (optics::Blur)
    F4 motion{1, 0, 0, 0};   // aspect (w / h), taps (0: no blur), sharp within, full from (motionBlur.ts)
};
static_assert(sizeof(OpticsUniforms) == 64 && offsetof(OpticsUniforms, strength) == 16 &&
              offsetof(OpticsUniforms, cap) == 20 && offsetof(OpticsUniforms, halfMax) == 24 &&
              offsetof(OpticsUniforms, scale) == 28 && offsetof(OpticsUniforms, blur) == 32 &&
              offsetof(OpticsUniforms, motion) == 48);
// The frame's parameters at the size it is drawn: the blur's focus and aspect depend on it.
OpticsUniforms opticsFor(const Frame& frame, int width, int height);

// Statistics of a rectangle of an 8-bit picture (display values), for the capture's measure.
struct Measure {
    size_t pixels = 0;
    double meanLuma = 0, maxLuma = 0, detail = 0, shareAbove = 0;
    std::array<double, 3> meanRgb{};
};
// rect is u0, v0, u1, v1 in 0–1. above compares a pixel's brightest channel (the bloom's measure).
Measure measure(const Picture& image, std::array<double, 4> rect, double above);
} // namespace tokyo
