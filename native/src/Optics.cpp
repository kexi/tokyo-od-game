#include "Optics.hpp"
#include "Clock.hpp"

namespace tokyo {
namespace {
namespace r = rules::optics;
// The share of the light above the threshold that the chain carries: the Web's lamps against the
// Mac's. The Mac exposes the night 1.59 times and draws its lamps brighter (Drive.metal: a braking
// tail lamp 4.42, a dipped headlamp 5.07, a signal's LED up to 4), so above the night's threshold
// 0.55 a braking tail lamp brings 7.03 − 0.55 = 6.48 where the Web's (2.4 at the night's exposure
// 0.8, carModel.ts) brings 1.92 − 0.55 = 1.37: 0.21. Headlamps (Web 1.4–2.2) come to 0.11–0.22 and
// signals (Web 1.0–1.8 under ACES) to 0.08–0.22. The tail lamp sets it, rounded down to 0.2: its
// red spill is what covered the car's whole back at night (knowledge/sky-light-and-bloom.md, "Mac 版",
// with the share of each kind of light against the Web's). The thresholds and strengths stay the Web's.
// Why not lower the lamps' radiance to the Web's: every night view would need reviewing again.
// Why not one scale per kind of light: the street lamps (≈ the Web's) and the windows (dimmer than
// the Web's) would need the lamps' kinds in the chain; one knob was what was decided.
constexpr float radianceScale = .2f;

float smoothstep(float x, float edge0, float edge1) {
    const float t = saturate((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}
float luma(const uint8_t* p) {
    return (.2126f * p[0] + .7152f * p[1] + .0722f * p[2]) / 255.f;
}
} // namespace

float optics::daylight(float hour) {
    // Why not its own copy of the sun's curve: the scene's light (Uniforms.sun.w) comes from
    // daylightAt, and the bloom's night has to follow the same sky.
    return daylightAt(hour).day;
}
optics::BloomSettings optics::bloomSettings(float night, float overcast) {
    const float n = smoothstep(night, r::NIGHT_FROM, r::NIGHT_FULL);
    return {r::DAY_THRESHOLD * std::pow(r::NIGHT_THRESHOLD / r::DAY_THRESHOLD, n),
            (r::DAY_STRENGTH + (r::NIGHT_STRENGTH - r::DAY_STRENGTH) * n) *
                (1 + r::WET_SPREAD * overcast * n)};
}
float optics::bloomShare(float exposed, float threshold) {
    const float knee = threshold * r::KNEE;
    const float held = std::min(exposed, r::CAP);
    const float soft = std::clamp(held - (threshold - knee), 0.f, 2 * knee);
    const float curve = std::max(soft * soft / (4 * knee), held - threshold);
    return curve / std::max(held, 1e-4f) * (held / std::max(exposed, 1e-4f));
}
const optics::BloomMode& optics::bloomMode(int index) {
    const bool known = index >= 0 && index < bloomModeCount;
    return r::bloomModes[known ? index : r::defaultBloom];
}
int optics::bloomIndex(std::string_view name) {
    for (int i = 0; i < bloomModeCount; ++i)
        if (name == r::bloomModes[i].name)
            return i;
    return -1;
}
optics::Size optics::chainLevel(int width, int height, int level) {
    const double divisor = double(optics::chainFirst << level);
    return {std::max(1, int(std::lround(width / divisor))), std::max(1, int(std::lround(height / divisor)))};
}
int optics::firstLevel(const BloomMode& mode) {
    return levelOf(mode.first);
}
int optics::postPasses(const BloomMode& mode) {
    const bool chained = mode.levels > 0;
    if (!chained)
        return 1;
    // One prefilter, a down and an up between each pair of levels, and the compose.
    return 1 + 2 * (mode.levels - 1) + 1;
}

OpticsUniforms opticsFor(const Frame& frame) {
    const auto& mode = optics::bloomMode(frame.effects.bloom);
    const auto bloom = optics::bloomSettings(1 - optics::daylight(frame.hour), frame.rain);
    const float knee = bloom.threshold * r::KNEE;
    OpticsUniforms result;
    result.knee = F4{bloom.threshold, bloom.threshold - knee, 2 * knee, .25f / knee};
    result.strength = mode.levels > 0 ? bloom.strength : 0.f;
    result.cap = r::CAP;
    result.halfMax = r::HALF_MAX;
    result.scale = radianceScale;
    return result;
}

Measure measure(const Picture& image, std::array<double, 4> rect, double above) {
    Measure result;
    if (!image)
        return result;
    const auto column = [&](double u) {
        return std::clamp(int(std::lround(u * image.width)), 0, image.width);
    };
    const auto row = [&](double v) {
        return std::clamp(int(std::lround(v * image.height)), 0, image.height);
    };
    const int x0 = column(rect[0]), x1 = column(rect[2]), y0 = row(rect[1]), y1 = row(rect[3]);
    const bool empty = x1 <= x0 || y1 <= y0;
    if (empty)
        return result;
    double lumaSum = 0, detailSum = 0;
    size_t pairs = 0, bright = 0;
    std::array<double, 3> rgb{};
    for (int y = y0; y < y1; ++y) {
        const auto* line = image.rgba.data() + size_t(y) * image.width * 4;
        float previous = 0;
        for (int x = x0; x < x1; ++x) {
            const auto* p = line + size_t(x) * 4;
            const float value = luma(p);
            lumaSum += value;
            result.maxLuma = std::max(result.maxLuma, double(value));
            for (size_t c = 0; c < 3; ++c)
                rgb[c] += p[c] / 255.;
            const bool isAbove = above > 0 && std::max({p[0], p[1], p[2]}) / 255. >= above;
            bright += isAbove ? 1 : 0;
            if (x > x0) {
                detailSum += std::abs(value - previous);
                ++pairs;
            }
            previous = value;
        }
    }
    result.pixels = size_t(x1 - x0) * size_t(y1 - y0);
    const double n = double(result.pixels);
    result.meanLuma = lumaSum / n;
    for (size_t c = 0; c < 3; ++c)
        result.meanRgb[c] = rgb[c] / n;
    result.detail = pairs ? detailSum / double(pairs) : 0;
    result.shareAbove = double(bright) / n;
    return result;
}
} // namespace tokyo
