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
// The chain level the lamps' ghosts mirror (bloom.ts: levels[min(GHOST_LEVEL, levels − 1)] of the
// mode's own run): 2 for 高 (1/8), 3 for 低 (1/16). -1 for a mode without a chain.
int ghostLevel(const BloomMode& mode);
// The ghost level of the chained mode whose prefilter writes firstLevel, or -1 if none does.
int ghostLevelFrom(int firstLevel);
// The full-screen passes between the city and the resolve: the sun's probe (always, so the compose
// never reads a stale reading), the chain, the isolation of the lamps' ghosts when there are any, and
// the compose, which always runs.
int postPasses(const BloomMode& mode, bool ghosts);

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

using rules::optics::FlareMode;
inline constexpr int flareModeCount = int(std::size(rules::optics::flareModes));
const FlareMode& flareMode(int index);
// The option's index in the 画質 row, or -1 if no option has that name.
int flareIndex(std::string_view name);
bool flareOn(int index);
// lensFlare.ts update: the share of the way the measured visibility moves towards this frame's reading
// after dt seconds, min(1, dt / SETTLE_S). 0 for no time, 1 from SETTLE_S on.
float flareSettle(float dt);
// lensFlare.ts flareStrength: 0–1 from what the probe saw, the sun's elevation (degrees) and the rain.
float flareStrength(float visibility, float elevation, float overcast);
// lensFlare.ts sunOnScreen: where a direction lands on the picture (uv from the top left), and whether
// it is in front of the eye and within the picture.
struct SunOnScreen {
    F2 uv{};
    bool inView = false;
};
SunOnScreen sunOnScreen(F3 direction, const Camera& camera, int width, int height);
// What the flare does this frame (lensFlare.ts update), from the CPU's values only: how much of the
// sun is seen is measured on the GPU (the sunProbe pass) and multiplies cap there.
struct Flare {
    bool inView = false;   // 画質 あり, the sun above −1° and on the picture: the probe measures it
    std::optional<F2> sun; // the sun in screen uv (origin top left) when in view
    F2 ring{};             // the probe's ring of taps (TAP_RING × the probe's radius) in uv, x and y
    float cap = 0;         // flareStrength(1, elevation, rain): the flare's strength for a sun seen whole
    float ghosts = 0;      // the lamps' ghosts (LAMP_GHOSTS at night); 0 with the flare or the bloom off
};
// From the sun's direction and elevation (degrees), the rain, the night (1 − daylight, as the bloom's),
// the camera and the settings. bloomOn: 光のにじみ has a chain (the lamps' ghosts are drawn from it).
Flare flare(F3 sun, float elevation, float rain, float night, const Camera& camera, int width, int height,
            bool on, bool bloomOn);
Flare flareFor(const Frame& frame, int width, int height);
// {inView, sunUv: [u, v] or null, cap, ghosts} as the API reports it (state.optics, capture).
Json describe(const Flare& flare);
// The direction to look along so that the sun lands near uv (origin top left) in a picture of that
// vertical field of view (degrees) and aspect: the sun's heading turned and its elevation lowered by
// the angles to that uv (the checks' views; the two angles are taken apart, so it is near, not exact).
F3 facingSunAt(F3 sun, F2 uv, float fov, float aspect);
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
    // The lens flare (lensFlare.ts) and the lamps' ghosts (bloom.ts), the tables as rules.
    F4 sun{.5f, .5f, 0, 0}; // the sun's u, v (screen uv, top left), the probe's ring in uv x, y
    F4 flare{};             // in view (0 / 1), cap, the lamps' ghosts, TAP_COUNT
    F4 halo{};              // HALO_RADIUS, HALO_WIDTH, HALO_SPLIT, HALO_GAIN
    F4 burst{};             // BURST_SPIKES, BURST_PHASE, BURST_SHARPNESS, BURST_GAIN
    F4 fine{};              // BURST_FINE, BURST_FINE_PHASE, BURST_FINE_SHARPNESS, BURST_FINE_SHARE
    F4 reach{};             // BURST_CORE, BURST_REACH, HEX_COS, HEX_SIN
    F4 burstTint{};         // BURST_TINT
    F4 shape{};             // GHOST_SOFT, GHOST_RIM_FROM, GHOST_CENTRE, GHOST_GAIN
    F4 isolation{};         // ISOLATION_STEP, ISOLATION_FROM, ISOLATION_FULL, GHOST_FADE
    F4 ghostPlace[7]{};     // GHOSTS: at, radius, gain, hex (0 / 1)
    F4 ghostTint[7]{};      // GHOSTS: tint
    F4 lampTaps[4]{};       // LAMP_GHOST_TAPS: scale, tint
    F4 settle{1, 0, 0, 0};  // Frame::flareSettle, DRAW_FROM, EXPOSURE_FLOOR
};
static_assert(std::size(rules::optics::flare::GHOSTS) == 7 &&
                  std::size(rules::optics::ghosts::LAMP_GHOST_TAPS) == 4,
              "Drive.metal's struct Optics holds 7 ghosts and 4 lamp ghost taps");
static_assert(sizeof(OpticsUniforms) == 512 && offsetof(OpticsUniforms, strength) == 16 &&
              offsetof(OpticsUniforms, cap) == 20 && offsetof(OpticsUniforms, halfMax) == 24 &&
              offsetof(OpticsUniforms, scale) == 28 && offsetof(OpticsUniforms, blur) == 32 &&
              offsetof(OpticsUniforms, motion) == 48 && offsetof(OpticsUniforms, sun) == 64 &&
              offsetof(OpticsUniforms, isolation) == 192 && offsetof(OpticsUniforms, ghostPlace) == 208 &&
              offsetof(OpticsUniforms, ghostTint) == 320 && offsetof(OpticsUniforms, lampTaps) == 432 &&
              offsetof(OpticsUniforms, settle) == 496);
// The frame's parameters at the size it is drawn: the blur's focus and aspect depend on it.
OpticsUniforms opticsFor(const Frame& frame, int width, int height);

namespace far {
// The far lights' shader parameters: the MSL struct FarLights in Drive.metal, field for field. Every
// rule goes through here, so the shader holds no copy of the Web's values.
struct LightUniforms {
    F4 phase{};         // FarFrame::phase
    F4 flow{};          // fill of the streets and the expressways, lit, reach
    F4 near{};          // the player's x and z, NEAR_FADE from and to
    F4 motion{};        // JITTER, 1 / FILL_BAND, FACING_EDGE, FAR_FADE
    F4 glare{};         // GLARE_RADIUS head and tail, LAMP_RADIANCE head and tail
    F4 warm{};          // LAMP_LOOK warm, dimmest
    F4 cool{};          // LAMP_LOOK cool, brightest
    F4 red{};           // LAMP_LOOK red, LEAST_SHOWN
    F4 point{};         // POINT minPx and leastDim, PULL share and leastM
    F4 haze{};          // Haze, LIGHT_FLOOR
    F4 curve{};         // the Earth's: curveDrop a metre off, 0 without the far ground
    simd_uint4 cars{};  // CAR_CYCLE, EXPRESSWAY_KIND, ENDS first and last
    simd_uint4 pcg{};   // PCG_MULTIPLIER, PCG_INCREMENT, PCG_WORD, PCG_OUT_SHIFT
    simd_uint4 shift{}; // PCG_SHIFT, PCG_SHIFT_BASE
};
static_assert(sizeof(LightUniforms) == 224 && offsetof(LightUniforms, glare) == 64 &&
              offsetof(LightUniforms, point) == 128 && offsetof(LightUniforms, cars) == 176);
// The slots go to the shader as laid: SLOT_INFO's places are the MSL struct FarSlot's, field for field.
static_assert(rule::SLOT_FLOATS == 13 && rule::SLOT_seed == 9 && rule::SLOT_slot == 10 &&
              rule::SLOT_ends == 11 && rule::SLOT_kind == 12);
// `curved`: over the far ground, which sinks by the Earth's curve, the lights sink with it.
LightUniforms uniformsFor(const Layout& layout, const FarFrame& frame, bool raining, bool curved);
// The far ground's own shader parameters, FarPlace in Drive.metal field for field (the Web's constants come
// as shaderPrefix's #defines): what of the city's own it leaves empty and rises round.
struct GroundUniforms {
    F4 centre{}; // the city's centre x and z, where the carpet starts and is whole
    F4 own{};    // NearGround's cell and reach, the Earth's curve
};
static_assert(sizeof(GroundUniforms) == 32);
GroundUniforms groundUniforms(Point centre);
// The far ground's and the haze's constants as #defines before Drive.metal: the Web's own
// (groundShaderPrefix), a z15 tile's width for the glow's patches, and the air every lit pixel is seen
// through over the far ground, AIR_CLEAR and AIR_RAIN: hazeFor's extinction, scale height and ground
// height and the reach the linear floor ends at. The very numbers the lights shine through, so a light and
// the ground by it fade alike.
string shaderPrefix();
// Which of them a frame takes (Globals.controls.w): 0 the old thick fog, which hides where the city's own
// ground ends when there is no far one; 1 clear, 2 rain. Why not the numbers in the globals: they are full
// at the 224 bytes that keep the culling's views 256 apart (Cull.metal).
float airIndex(bool ground, bool raining);
} // namespace far

// Statistics of a rectangle of an 8-bit picture (display values), for the capture's measure.
struct Measure {
    size_t pixels = 0;
    double meanLuma = 0, maxLuma = 0, detail = 0, shareAbove = 0;
    std::array<double, 3> meanRgb{};
};
// rect is u0, v0, u1, v1 in 0–1. above compares a pixel's brightest channel (the bloom's measure).
Measure measure(const Picture& image, std::array<double, 4> rect, double above);
} // namespace tokyo
