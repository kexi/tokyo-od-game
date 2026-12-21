#include "Optics.hpp"
#include "Clock.hpp"
#include "Projection.hpp"
#include <iomanip>
#include <sstream>

namespace tokyo {
namespace {
namespace r = rules::optics;
namespace b = rules::optics::blur;
namespace fl = rules::optics::flare;
namespace gh = rules::optics::ghosts;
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
int optics::ghostLevel(const BloomMode& mode) {
    const bool chained = mode.levels > 0;
    if (!chained)
        return -1;
    return levelOf(mode.first) + std::min(int(gh::GHOST_LEVEL), mode.levels - 1);
}
int optics::ghostLevelFrom(int first) {
    for (const auto& mode : r::bloomModes) {
        const bool starts = mode.levels > 0 && levelOf(mode.first) == first;
        if (starts)
            return ghostLevel(mode);
    }
    return -1;
}
int optics::postPasses(const BloomMode& mode, bool ghosts) {
    const bool chained = mode.levels > 0;
    // The probe and the compose.
    if (!chained)
        return 2;
    // The probe, one prefilter, a down and an up between each pair of levels, the isolation, the compose.
    return 1 + 1 + 2 * (mode.levels - 1) + (ghosts ? 1 : 0) + 1;
}

const optics::BlurMode& optics::blurMode(int index) {
    const bool known = index >= 0 && index < blurModeCount;
    return r::blurModes[known ? index : r::defaultBlur];
}
int optics::blurIndex(std::string_view name) {
    for (int i = 0; i < blurModeCount; ++i)
        if (name == r::blurModes[i].name)
            return i;
    return -1;
}
float optics::followSwing(float swing, float yawRate, float dt) {
    return swing + (yawRate - swing) * std::min(1.f, dt * b::SWING_FOLLOW);
}
optics::Blur optics::blur(float kmh, float yawRate, std::optional<F2> focus, float strength, bool on) {
    const float speed = saturate((std::abs(kmh) - b::FROM_KMH) / b::RAMP_KMH);
    const float swing = std::clamp(yawRate * b::SWING_PER_RAD, -b::SWING_MAX, b::SWING_MAX) * strength;
    const float radial = std::pow(speed, b::RADIAL_CURVE) * b::RADIAL_MAX * strength;
    const bool still = radial < b::STILL_RADIAL && std::abs(swing) < b::STILL_SWING;
    Blur result;
    result.active = on && !still;
    if (!result.active)
        return result;
    result.focus = focus;
    result.radial = focus ? radial : radial * b::OFF_VIEW_RADIAL;
    result.swing = swing;
    return result;
}
std::optional<F2> optics::vanishingPoint(const Camera& camera, const Pose& car, int width, int height) {
    // Why not car.height + the body's centre as the Web's carPos: at 300 m the 0.5 m makes 0.1°.
    const auto ahead = car.p + heading(car.yaw) * b::AHEAD_M;
    const auto point = Projection(camera, width, height).image(xyz(ahead, car.height + b::AHEAD_UP_M));
    const bool inFront = point.depth >= Projection::nearM;
    if (!inFront)
        return std::nullopt;
    // NDC within ±IN_VIEW_NDC is uv within ±IN_VIEW_NDC / 2 of the centre.
    const F2 offset = point.uv - F2{.5f, .5f};
    const float reach = b::IN_VIEW_NDC * .5f;
    const bool inView = std::abs(offset.x) < reach && std::abs(offset.y) < reach;
    if (!inView)
        return std::nullopt;
    return point.uv;
}
optics::Blur optics::blurFor(const Frame& frame, int width, int height) {
    const auto& mode = blurMode(frame.effects.motionBlur);
    const auto focus =
        frame.blurOn ? vanishingPoint(frame.camera, frame.car, width, height) : std::optional<F2>{};
    return blur(std::abs(frame.speed) * 3.6f, frame.yawRate, focus, mode.strength, frame.blurOn);
}
Json optics::describe(const Blur& blur) {
    const auto round = [](float value) { return std::round(double(value) * 1e6) / 1e6; };
    Json focus = nullptr;
    if (blur.focus)
        focus = {round(blur.focus->x), round(blur.focus->y)};
    return {{"active", blur.active},
            {"radial", round(blur.radial)},
            {"swing", round(blur.swing)},
            {"focus", focus}};
}

const optics::FlareMode& optics::flareMode(int index) {
    const bool known = index >= 0 && index < flareModeCount;
    return r::flareModes[known ? index : r::defaultFlare];
}
int optics::flareIndex(std::string_view name) {
    for (int i = 0; i < flareModeCount; ++i)
        if (name == r::flareModes[i].name)
            return i;
    return -1;
}
bool optics::flareOn(int index) {
    return std::string_view(flareMode(index).name) == "on";
}
float optics::flareSettle(float dt) {
    return std::clamp(dt / fl::SETTLE_S, 0.f, 1.f);
}
float optics::flareStrength(float visibility, float elevation, float overcast) {
    const float up = smoothstep(elevation, fl::DISC_SET, fl::DISC_UP);
    const float clear = 1 - smoothstep(overcast, fl::CLOUD_FROM, fl::CLOUD_FULL);
    return saturate(visibility) * up * clear;
}
optics::SunOnScreen optics::sunOnScreen(F3 direction, const Camera& camera, int width, int height) {
    // A point along it well past the near plane, as lensFlare.ts projects it.
    const auto point =
        Projection(camera, width, height).image(camera.eye + direction * fl::SUN_POINT_DISTANCE);
    const bool inFront = point.depth >= Projection::nearM;
    if (!inFront)
        return {};
    const F2 uv = point.uv;
    const bool inside = uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1;
    return {uv, inside};
}
optics::Flare optics::flare(F3 sun, float elevation, float rain, float night, const Camera& camera, int width,
                            int height, bool on, bool bloomOn) {
    Flare result;
    result.ghosts =
        on && bloomOn ? fl::LAMP_GHOSTS * smoothstep(night, fl::GHOST_NIGHT_FROM, fl::GHOST_NIGHT_FULL) : 0.f;
    result.cap = flareStrength(1, elevation, rain);
    const bool up = elevation > fl::MEASURE_FROM;
    const auto place = sunOnScreen(sun, camera, width, height);
    result.inView = on && up && place.inView;
    if (!result.inView)
        return result;
    result.sun = place.uv;
    // The probe's radius in uv: the vertical field of view spans the picture's height.
    const float ry = std::tan(fl::PROBE_RADIUS) / std::tan(camera.fov * float(rad) * .5f) * .5f;
    const float aspect = float(width) / float(std::max(1, height));
    result.ring = F2{ry / aspect, ry} * fl::TAP_RING;
    return result;
}
optics::Flare optics::flareFor(const Frame& frame, int width, int height) {
    const auto light = daylightAt(frame.hour);
    // Why the bloom's night (1 − daylight) rather than Daylight::night: the ghosts come from the
    // chain, so they appear exactly when the lamps start to bloom.
    return flare(light.sun, light.elevation, frame.rain, 1 - light.day, frame.camera, width, height,
                 flareOn(frame.effects.lensFlare), bloomMode(frame.effects.bloom).levels > 0);
}
F3 optics::facingSunAt(F3 sun, F2 uv, float fov, float aspect) {
    const F3 up{0, 1, 0};
    const float half = std::tan(fov * float(rad) * .5f);
    const float turn = std::atan((.5f - uv.x) * 2 * half * aspect);
    const float lower = std::atan((.5f - uv.y) * 2 * half);
    const F3 level = simd_normalize(F3{sun.x, 0, sun.z});
    const F3 right = simd_cross(level, up);
    const F3 heading = level * std::cos(turn) + right * std::sin(turn);
    const float elevation = std::asin(std::clamp(sun.y, -1.f, 1.f)) - lower;
    return heading * std::cos(elevation) + up * std::sin(elevation);
}
Json optics::describe(const Flare& flare) {
    const auto round = [](float value) { return std::round(double(value) * 1e6) / 1e6; };
    Json sun = nullptr;
    if (flare.sun)
        sun = {round(flare.sun->x), round(flare.sun->y)};
    return {
        {"inView", flare.inView}, {"sunUv", sun}, {"cap", round(flare.cap)}, {"ghosts", round(flare.ghosts)}};
}

OpticsUniforms opticsFor(const Frame& frame, int width, int height) {
    const auto& mode = optics::bloomMode(frame.effects.bloom);
    const auto bloom = optics::bloomSettings(1 - optics::daylight(frame.hour), frame.rain);
    const float knee = bloom.threshold * r::KNEE;
    OpticsUniforms result;
    result.knee = F4{bloom.threshold, bloom.threshold - knee, 2 * knee, .25f / knee};
    result.strength = mode.levels > 0 ? bloom.strength : 0.f;
    result.cap = r::CAP;
    result.halfMax = r::HALF_MAX;
    result.scale = radianceScale;
    const auto blur = optics::blurFor(frame, width, height);
    const F2 focus = blur.focus.value_or(F2{.5f, .5f});
    result.blur = F4{focus.x, focus.y, blur.radial, blur.swing};
    result.motion = F4{float(width) / float(std::max(1, height)), blur.active ? b::TAPS : 0.f,
                       b::SHARP_WITHIN, b::FULL_FROM};
    const auto flare = optics::flareFor(frame, width, height);
    const F2 sun = flare.sun.value_or(F2{.5f, .5f});
    result.sun = F4{sun.x, sun.y, flare.ring.x, flare.ring.y};
    result.flare = F4{flare.inView ? 1.f : 0.f, flare.cap, flare.ghosts, fl::TAP_COUNT};
    result.halo = F4{fl::HALO_RADIUS, fl::HALO_WIDTH, fl::HALO_SPLIT, fl::HALO_GAIN};
    result.burst = F4{fl::BURST_SPIKES, fl::BURST_PHASE, fl::BURST_SHARPNESS, fl::BURST_GAIN};
    result.fine = F4{fl::BURST_FINE, fl::BURST_FINE_PHASE, fl::BURST_FINE_SHARPNESS, fl::BURST_FINE_SHARE};
    result.reach = F4{fl::BURST_CORE, fl::BURST_REACH, fl::HEX_COS, fl::HEX_SIN};
    result.burstTint = F4{fl::BURST_TINT[0], fl::BURST_TINT[1], fl::BURST_TINT[2], 0};
    result.shape = F4{fl::GHOST_SOFT, fl::GHOST_RIM_FROM, fl::GHOST_CENTRE, fl::GHOST_GAIN};
    result.isolation = F4{gh::ISOLATION_STEP, gh::ISOLATION_FROM, gh::ISOLATION_FULL, gh::GHOST_FADE};
    for (size_t i = 0; i < std::size(fl::GHOSTS); ++i) {
        const auto& ghost = fl::GHOSTS[i];
        result.ghostPlace[i] = F4{ghost.at, ghost.radius, ghost.gain, ghost.hex ? 1.f : 0.f};
        result.ghostTint[i] = F4{ghost.tint[0], ghost.tint[1], ghost.tint[2], 0};
    }
    for (size_t i = 0; i < std::size(gh::LAMP_GHOST_TAPS); ++i) {
        const auto& tap = gh::LAMP_GHOST_TAPS[i];
        result.lampTaps[i] = F4{tap.scale, tap.tint[0], tap.tint[1], tap.tint[2]};
    }
    result.settle = F4{std::clamp(frame.flareSettle, 0.f, 1.f), fl::DRAW_FROM, fl::EXPOSURE_FLOOR, 0};
    return result;
}

far::GroundUniforms far::groundUniforms(Point centre) {
    return {F4{centre.x, centre.z, carpetFrom(), carpetFrom() + rule::CARPET_RAMP},
            F4{NearGround::cell, NearGround::reach, curveDrop(1), 0}};
}
string far::shaderPrefix() {
    std::ostringstream out;
    out << rule::groundShaderPrefix << std::setprecision(std::numeric_limits<float>::max_digits10);
    out << "#define FAR_TILE_M float(" << tileWidth(rule::TERRAIN_ZOOM) << ")\n";
    for (const bool raining : {false, true}) {
        const auto haze = hazeFor(raining);
        out << "#define " << (raining ? "AIR_RAIN" : "AIR_CLEAR") << " float4(" << haze.extinction << ", "
            << haze.height << ", " << haze.ground << ", " << hazeReach() << ")\n";
    }
    return out.str();
}
float far::airIndex(bool ground, bool raining) {
    return !ground ? 0.f : raining ? 2.f : 1.f;
}
far::LightUniforms far::uniformsFor(const Layout& layout, const FarFrame& frame, bool raining, bool curved) {
    namespace r = rules::far;
    namespace look = r::LAMP_LOOK;
    const auto haze = hazeFor(raining);
    LightUniforms u;
    u.phase = F4{frame.phase[0], frame.phase[1], frame.phase[2], frame.phase[3]};
    u.flow = F4{frame.fill[Street], frame.fill[Expressway], frame.lit, drawnReach(layout, frame)};
    u.near = F4{frame.player.x, frame.player.z, r::NEAR_FADE::from, r::NEAR_FADE::to};
    u.motion = F4{r::JITTER, 1 / r::FILL_BAND, r::FACING_EDGE, r::FAR_FADE};
    u.glare =
        F4{r::GLARE_RADIUS::head, r::GLARE_RADIUS::tail, r::LAMP_RADIANCE::head, r::LAMP_RADIANCE::tail};
    u.warm = F4{look::warm[0], look::warm[1], look::warm[2], look::dimmest};
    u.cool = F4{look::cool[0], look::cool[1], look::cool[2], look::brightest};
    u.red = F4{look::red[0], look::red[1], look::red[2], r::LEAST_SHOWN};
    u.point = F4{r::POINT::minPx, r::POINT::leastDim, r::PULL::share, r::PULL::leastM};
    u.haze = F4{haze.extinction, haze.height, haze.ground, r::LIGHT_FLOOR};
    u.curve = F4{curved ? curveDrop(1) : 0.f, 0, 0, 0};
    u.cars = simd_uint4{unsigned(r::CAR_CYCLE), unsigned(r::EXPRESSWAY_KIND), unsigned(r::ENDS_first),
                        unsigned(r::ENDS_last)};
    u.pcg = simd_uint4{r::PCG_MULTIPLIER, r::PCG_INCREMENT, r::PCG_WORD, r::PCG_OUT_SHIFT};
    u.shift = simd_uint4{r::PCG_SHIFT, r::PCG_SHIFT_BASE, 0, 0};
    return u;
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
