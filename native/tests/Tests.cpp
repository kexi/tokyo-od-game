#include "Automation.hpp"
#include "BuildingRecords.hpp"
#include "Cabin.hpp"
#include "CabinRules.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Closures.hpp"
#include "Expressway.hpp"
#include "ExpresswayMesh.hpp"
#include "FacadeRules.hpp"
#include "Fetch.hpp"
#include "FrameView.hpp"
#include "Game.hpp"
#include "GuideArt.hpp"
#include "Kerbs.hpp"
#include "KerbsideRules.hpp"
#include "LaneClearance.hpp"
#include "Link.hpp"
#include "LogCapture.hpp"
#include "Models.hpp"
#include "Optics.hpp"
#include "Overlay.hpp"
#include "Platform.hpp"
#include "Projection.hpp"
#include "ReleaseNotes.hpp"
#include "Resolution.hpp"
#include "RoadPaint.hpp"
#include "SanctionRules.hpp"
#include "Schemas.hpp"
#include "Seasons.hpp"
#include "StampRules.hpp"
#include "StreetRules.hpp"
#include "TicketForm.hpp"
#include "TicketRules.hpp"
#include "Tiles.hpp"
#include "Tileset.hpp"
#include "Violations.hpp"
#include "WebRoads.hpp"
#include "Wording.hpp"
#include <fstream>
#include <unistd.h>

using namespace tokyo;
namespace {
void checkClosures() {
    require(std::size(rules::restrictions) == 4, "each restriction has a sign from the registry");
    Closures closures;
    closures.add(2, false, {{0, 0}, {38, 0}, {102, 0}});
    closures.add(4, false, {{0, 15}, {10, 15}});
    require(closures.restriction({5, 5}, {105, 5}) == 2 && closures.restriction({55, -3}, {22, -3}) == 2,
            "parallel line votes survive direction changes");
    require(!closures.restriction({0, 7}, {50, 7}) && !closures.restriction({23, -7}, {23, 7}),
            "parallel paths outside the matching radius and crossing roads stay open");
    require(closures.restriction({0, 15}, {8, 15}) == 4 && !closures.restriction({0, 15}, {50, 15}),
            "a short line cannot close an entire long road with a single vote");
    Closures district;
    district.add(1, true, {{10, 10}, {80, 10}, {80, 85}, {10, 85}});
    district.add(3, true, {{0, 0}, {3000, 0}, {3000, 3000}, {0, 3000}});
    require(district.restriction({20, 20}, {66, 20}) == 1, "area restrictions close interior streets");
    require(!district.restriction({20, 18}, {66, 18}) && !district.restriction({110, 20}, {120, 20}),
            "boundary roads and implausibly large polygons cannot close traffic");
}
void checkRoadFragments() {
    const Tile tile{58211, 25808, 16};
    const auto west = tileWaterRing(tile, {{.8f, .25f}, {1.2f, .25f}, {1.2f, .75f}, {.8f, .75f}});
    const auto east =
        tileWaterRing(tile.offset(1, 0), {{-.2f, .25f}, {.2f, .25f}, {.2f, .75f}, {-.2f, .75f}});
    require(west.size() == 4 && east.size() == 4 && distance(west[1], east[0]) < .001f &&
                distance(west[2], east[3]) < .001f && distance(west[1], tile.point(1, .25)) < .001f,
            "buffered water outlines join on the tile boundary without double coverage");
    require(tileWaterRing(tile, {{1.1f, -.1f}, {1.2f, .5f}, {1.1f, 1.1f}}).empty(),
            "neighbours own water entirely outside the current tile");
    const vector<Ring> buffered{{{.90f, .4f}, {1.10f, .6f}, {1.15f, .8f}, {.85f, .8f}},
                                {{1.f, .1f}, {1.f, .2f}},
                                {{.2f, -.1f}, {.3f, -.1f}}};
    const auto clipped = roadFragments(tile, buffered);
    const vector<Ring> neighbour{{{-.10f, .4f}, {.10f, .6f}, {.15f, .8f}, {-.15f, .8f}}};
    const auto other = roadFragments(tile.offset(1, 0), neighbour);
    require(clipped.size() == 2 && other.size() == 1 && other.front().size() == 4,
            "leaving and reentering a tile produces two fragments with no spurious edge");
    require(distance(clipped.front().back(), other.front().front()) < .001f &&
                distance(clipped.back().front(), other.front().back()) < .001f,
            "buffered copies on adjacent tiles meet at the same projected points");
}
void checkDesktopFrames() {
    require(desktopFrame(true, false, true) == DesktopFrame::PaintOnly,
            "an unfocused launch paints the title without advancing the game");
    require(desktopFrame(true, false, false) == DesktopFrame::Idle,
            "a background window sleeps after its pending frame was submitted");
    for (const bool pending : {false, true})
        require(desktopFrame(true, false, pending, true) == DesktopFrame::Load,
                "a window behind another one goes on loading and shows it, without advancing the game");
    require(desktopFrame(true, true, false, true) == DesktopFrame::Animate &&
                desktopFrame(false, false, true, true) == DesktopFrame::Idle,
            "loading changes nothing for a focused window or a hidden one");
    for (const bool pending : {false, true}) {
        require(desktopFrame(true, true, pending) == DesktopFrame::Animate,
                "a focused window advances and draws even if the title was already shown");
        for (const bool focused : {false, true})
            require(desktopFrame(false, focused, pending) == DesktopFrame::Idle,
                    "hidden or minimized windows keep their pending frame until visible");
    }
    constexpr unsigned long click = 1, release = 2, move = 5, keyDown = 10, keyUp = 11;
    for (const auto kind : {click, keyDown}) {
        require(bringsForward(true, false, kind), "a click or a key in a window behind brings it forward");
        require(!bringsForward(true, true, kind) && !bringsForward(false, false, kind),
                "a window already in front, or another window's event, leaves the focus alone");
    }
    for (const auto kind : {release, move, keyUp})
        require(!bringsForward(true, false, kind),
                "passing the pointer over a window behind does not take the focus");
}
void checkSizes() {
    require(fitWindow(960, 540) == Resolution{1920, 1080} && fitWindow(1312, 738) == fullHD,
            "desktop and test windows start in full HD independently of their point size");
    require(fitWindow(1440, 900) == Resolution{1728, 1080} && fitWindow(1200, 500) == Resolution{1920, 800},
            "full screen and window resizing preserve aspect ratio");
    require(fitWindow(1280, 720, resolutionFor(100)) == Resolution{1280, 720} &&
                fitWindow(1280, 720, resolutionFor(225)) == Resolution{2880, 1620} &&
                fitWindow(1440, 900, resolutionFor(75)) == Resolution{864, 540},
            "the quality setting can override the default pixel budget, keeping the window's aspect");
}
void checkOptics(const fs::path& root) {
    using namespace optics;
    const auto close = [](float a, float b, float tolerance = 1e-4f) { return std::abs(a - b) <= tolerance; };
    const auto day = bloomSettings(0, 0), night = bloomSettings(1, 0), wet = bloomSettings(1, 1);
    require(close(day.threshold, 9) && close(day.strength, .04f),
            "by day only light far above the sky blooms, and faintly");
    require(close(night.threshold, .55f) && close(night.strength, .3f),
            "at night the threshold drops below lamps, signals and headlamps");
    require(close(wet.strength, .405f), "wet air spreads the night's bloom further");
    require(close(bloomSettings(.425f, 0).threshold, std::sqrt(9.f * .55f), 1e-3f),
            "dusk is halfway between day and night in stops, not in radiance");
    // The Mac's own radiances, exposed as the resolve exposes them. If the shader changes one of
    // these, the calibration in knowledge/sky-light-and-bloom.md no longer holds: measure again.
    const string shader = [&] {
        const auto bytes = readBytes(root / "Drive.metal");
        return string(bytes.begin(), bytes.end());
    }();
    for (const char* anchor :
         {"float3(1.13,1.13,1.09),g.sun.w)*(1.25",
          "sunTint*(.15*pow(mu,6.)+1.6*pow(mu,165.)+disc*sunDisc*smoothstep(sunDiscEdge.x,sunDiscEdge.y,mu))",
          "constant float3 sunTint=float3(1,.76,.52);", "constant float sunDisc=16.;",
          "horizon=mix(float3(.036,.048,.083)", "float3(1.,.96,.79)*(.07+v.lights.x*5.)",
          "float3(1.,.014,.004)*(.17+.45*night+v.lights.y*3.8)", "g.sky.y*(.91+.68*(1.-g.sun.w)",
          "c*(curve/max(bright,1e-4))*o.scale*street(s.a)"})
        require(shader.find(anchor) != string::npos,
                "the bloom's calibration matches the shader's radiances");
    const float dayExposure = .91f, nightExposure = .91f + .68f;
    require(bloomShare(1.4f * dayExposure, day.threshold) == 0, "the brightest day cloud does not bloom");
    require(bloomShare(17.75f * dayExposure, day.threshold) > .3f, "the sun's disc blooms by day");
    require(bloomShare(.083f * nightExposure, night.threshold) == 0,
            "the night sky's horizon does not bloom");
    require(bloomShare(5.07f * nightExposure, night.threshold) > .5f, "a dipped headlamp blooms at night");
    require(bloomShare(1e5f, day.threshold) < bloomShare(40, day.threshold),
            "the sun's disc brings no more than the cap into the chain");

    require(chainLevel(1920, 1080, 0) == Size{960, 540} && chainLevel(1920, 1080, 4) == Size{60, 34},
            "the chain runs from half the frame to 1/32");
    for (int level = 0; level < chainLevels; ++level) {
        const auto odd = chainLevel(1001, 607, level), tiny = chainLevel(1, 1, level);
        require(odd.width >= 1 && odd.height >= 1 && tiny == Size{1, 1},
                "every level keeps at least a texel");
    }
    int chained = 0;
    for (int i = 0; i < bloomModeCount; ++i) {
        const auto& mode = bloomMode(i);
        const bool off = mode.levels == 0;
        if (off) {
            require(postPasses(mode, false) == 2 && postPasses(mode, true) == 2 && ghostLevel(mode) < 0,
                    "with the bloom off only the sun's probe and the compose run, and no lamps' ghosts");
            continue;
        }
        ++chained;
        const int first = firstLevel(mode);
        require((chainFirst << first) == mode.first && first + mode.levels <= chainLevels,
                "each mode's levels are a run of the one allocated chain");
        require(postPasses(mode, false) == 2 * mode.levels + 1 &&
                    postPasses(mode, true) == 2 * mode.levels + 2,
                "the sun's probe, a prefilter, a down and an up per level pair, the isolation when there are "
                "lamps' ghosts, the compose");
    }
    require(chained == 2 && bloomIndex("low") >= 0 && firstLevel(bloomMode(bloomIndex("low"))) == 1 &&
                bloomMode(bloomIndex("low")).levels == 4,
            "low starts at a quarter with four levels");
    require(bloomMode(rules::optics::defaultBloom).name == string("high") && bloomIndex("ultra") < 0,
            "the Web's high preset is the default");
    // bloom.ts levels[min(GHOST_LEVEL, levels − 1)] of each mode's own run: 1/8 for 高, 1/16 for 低.
    const auto& highMode = bloomMode(bloomIndex("high"));
    const auto& lowMode = bloomMode(bloomIndex("low"));
    require(ghostLevel(highMode) == 2 && ghostLevel(lowMode) == 3 &&
                chainFirst << ghostLevel(highMode) == 8 && chainFirst << ghostLevel(lowMode) == 16,
            "the lamps' ghosts mirror the 1/8 level at 高 and the 1/16 level at 低");
    require(ghostLevelFrom(firstLevel(highMode)) == 2 && ghostLevelFrom(firstLevel(lowMode)) == 3 &&
                ghostLevelFrom(chainLevels) < 0,
            "the compose finds the ghost level of the mode that starts at its first level");

    Frame frame;
    frame.hour = 21.25f;
    frame.effects.bloom = bloomIndex("high");
    const auto lit = opticsFor(frame, 1920, 1080);
    frame.effects.bloom = bloomIndex("off");
    const auto plain = opticsFor(frame, 1920, 1080);
    require(close(lit.knee.x, .55f) && close(lit.knee.y, .55f * .65f) && close(lit.knee.z, .55f * .7f) &&
                close(lit.knee.w, 1 / (4 * .55f * .35f), 1e-3f) && close(lit.strength, .3f) &&
                lit.cap == 40 && lit.halfMax == 65000,
            "the night's parameters reach the shader as the Web computes them");
    require(plain.strength == 0 && plain.knee.x == lit.knee.x, "off adds nothing but keeps the threshold");
    // The calibration (Optics.cpp): a braking tail lamp, exposed at 7.03 on the Mac, brings into the
    // chain about 1.3 above the threshold, near the Web's braking lamp (1.92 − 0.55 = 1.37), not 6.48.
    const float brake = (.17f + .45f + 3.8f) * nightExposure;
    const float carried = lit.scale * bloomShare(brake, night.threshold) * brake;
    require(lit.scale > 0 && lit.scale < 1 && plain.scale == lit.scale && carried > 1 && carried < 1.5f,
            "the chain carries a braking tail lamp's light above the threshold scaled to the Web's lamps");

    Picture picture{4, 2, Bytes(4 * 2 * 4, 0)};
    for (size_t i = 0; i < 4; ++i)
        for (size_t c = 0; c < 3; ++c)
            picture.rgba[i * 4 + c] = i % 2 ? 255 : 0;
    const auto stripes = measure(picture, {0, 0, 1, .5}, .5);
    const auto flat = measure(picture, {0, .5, 1, 1}, .5);
    require(stripes.pixels == 4 && close(float(stripes.meanLuma), .5f) && close(float(stripes.detail), 1) &&
                close(float(stripes.shareAbove), .5f),
            "a measure counts the bright half and the sharpness of alternating pixels");
    require(flat.pixels == 4 && flat.maxLuma == 0 && flat.detail == 0 && flat.shareAbove == 0,
            "a measure of a black row is dark and flat");
}
void checkBlur() {
    using namespace optics;
    namespace b = rules::optics::blur;
    const auto close = [](float a, float c, float tolerance = 1e-5f) { return std::abs(a - c) <= tolerance; };
    const float strong = blurMode(blurIndex("strong")).strength,
                light = blurMode(blurIndex("light")).strength;
    require(strong == 1 && close(light, .55f) && blurMode(blurIndex("off")).strength == 0 &&
                blurMode(rules::optics::defaultBlur).name == string("light") && blurIndex("medium") < 0,
            "the blur row is the Web's: strong, light and off, light by default (PRESETS.high)");
    const F2 ahead{.5f, .52f};
    const auto town = blur(40, 0, ahead, strong, true);
    require(!town.active && town.radial == 0 && town.swing == 0, "at 40 km/h nothing smears");
    const auto full = blur(140, 0, ahead, strong, true);
    require(full.active && close(full.radial, .13f) && full.focus && close(full.focus->y, .52f),
            "at 140 km/h the strong blur smears 0.13 of the way to the vanishing point");
    const auto middle = blur(90, 0, ahead, light, true);
    require(close(middle.radial, std::pow(.5f, 1.3f) * .13f * .55f) && close(middle.radial, .029f, 5e-4f),
            "at 90 km/h the light blur smears 0.5^1.3 × 0.13 × 0.55 = 0.029");
    require(close(blur(140, 100, ahead, strong, true).swing, .03f) &&
                close(blur(140, -100, ahead, light, true).swing, -.03f * .55f),
            "the sideways smear is held within 0.03 × the strength either way");
    const auto turning = blur(20, .5f, ahead, strong, true);
    require(turning.active && turning.radial == 0 && close(turning.swing, .5f * .012f),
            "turning in town smears sideways only");
    const auto aside = blur(140, 0, std::nullopt, strong, true);
    require(aside.active && close(aside.radial, .13f * .4f) && !aside.focus,
            "with the vanishing point out of view the smear is 0.4 of it, around the centre");
    require(!blur(140, 1, ahead, strong, false).active && blur(140, 1, ahead, strong, false).radial == 0,
            "nothing smears where the Web stops the blur");
    require(!blur(140, 1, ahead, 0, true).active, "なし smears nothing");

    float swing = 0, again = 0;
    for (int i = 0; i < 120; ++i) {
        swing = followSwing(swing, .5f, 1.f / 120);
        again = followSwing(again, .5f, 1.f / 120);
    }
    require(std::abs(swing - .5f) <= .5f * 1e-3f && swing == again,
            "the swing reaches a steady 0.5 rad/s turn within 0.1 % in a second, the same every time");

    const Camera level{{0, 1.5f, 0}, {0, 1.5f, 10}, 60};
    Pose car;
    const auto point = vanishingPoint(level, car, 1920, 1080);
    require(point && close(point->x, .5f) && point->y > .5f && point->y < .51f,
            "300 m ahead and 1 m up is just below the centre of a level view from 1.5 m");
    Pose back = car, side = car;
    back.yaw = pi;
    side.yaw = 1.2f;
    require(!vanishingPoint(level, back, 1920, 1080) && !vanishingPoint(level, side, 1920, 1080),
            "the vanishing point behind the eye or far off to the side is out of view");

    Frame frame;
    frame.camera = level;
    frame.car = car;
    frame.speed = 140 / 3.6f;
    frame.blurOn = true;
    frame.effects.motionBlur = blurIndex("strong");
    const auto lens = opticsFor(frame, 1920, 1080);
    require(lens.motion.y == b::TAPS && close(lens.motion.x, 16 / 9.f) && lens.motion.z == b::SHARP_WITHIN &&
                lens.motion.w == b::FULL_FROM && close(lens.blur.z, .13f) && close(lens.blur.x, .5f),
            "the blur's focus, strength, taps and falloff reach the shader as motionBlur.ts computes them");
    frame.speed = 0;
    frame.yawRate = 1;
    const auto turn = opticsFor(frame, 1920, 1080);
    require(turn.motion.y == b::TAPS && turn.blur.z == 0 && close(turn.blur.w, b::SWING_PER_RAD * strong),
            "standing and turning at 1 rad/s the shader gets the sideways smear alone, SWING_PER_RAD × 強");
    frame.effects.motionBlur = blurIndex("light");
    require(close(opticsFor(frame, 1920, 1080).blur.w, b::SWING_PER_RAD * light),
            "the sideways smear scales with the setting's strength");
    frame.effects.motionBlur = blurIndex("strong");
    frame.speed = 140 / 3.6f;
    frame.blurOn = false;
    const auto stopped = opticsFor(frame, 1920, 1080);
    require(stopped.motion.y == 0 && stopped.blur.z == 0 && stopped.blur.w == 0,
            "a frame that may not blur draws no taps");
    const auto report = describe(full);
    require(report["active"] == true && report["focus"].size() == 2 && describe(aside)["focus"].is_null(),
            "the API reports the focus, or null when it is out of view");
}
// The lens flare (lensFlare.ts) and the lamps' ghosts (bloom.ts), as tests/lensFlare.test.ts and
// tests/bloomGhosts.test.ts check them on the Web.
void checkFlare() {
    using namespace optics;
    namespace fl = rules::optics::flare;
    namespace gh = rules::optics::ghosts;
    const auto close = [](float a, float b, float tolerance = 1e-5f) { return std::abs(a - b) <= tolerance; };
    require(flareModeCount == 2 && flareIndex("on") >= 0 && flareIndex("off") >= 0 &&
                flareIndex("high") < 0 && flareMode(rules::optics::defaultFlare).name == string("on") &&
                flareOn(flareIndex("on")) && !flareOn(flareIndex("off")),
            "the レンズフレア row is the Web's: あり and なし, あり by default (PRESETS.high)");

    // Looking north (−z) from 2 m, as the Web's test camera, at 60° and 16:9.
    const Camera north{{10, 2, -5}, {10, 2, -100}, 60};
    const auto ahead = sunOnScreen(F3{0, 0, -1}, north, 1600, 900);
    require(ahead.inView && close(ahead.uv.x, .5f) && close(ahead.uv.y, .5f),
            "the sun straight ahead is at the centre of the picture");
    const auto high = sunOnScreen(simd_normalize(F3{0, .3f, -1}), north, 1600, 900);
    const auto right = sunOnScreen(simd_normalize(F3{.3f, 0, -1}), north, 1600, 900);
    require(high.inView && high.uv.y < .5f && right.uv.x > .5f,
            "a higher sun is above the centre (uv from the top left), one to the east right of it");
    for (const F3 direction : {F3{0, 0, 1}, simd_normalize(F3{0, .2f, 1}), simd_normalize(F3{0, 1, -.2f}),
                               simd_normalize(F3{1, 0, -.1f})})
        require(!sunOnScreen(direction, north, 1600, 900).inView,
                "a sun behind the eye or outside the picture is not in view");

    require(flareStrength(0, 40, 0) == 0 && flareStrength(1, 40, 0) == 1 &&
                close(flareStrength(.5f, 40, 0), .5f),
            "the flare follows what the probe saw: none for a hidden sun, full for a clear one");
    require(flareStrength(1, 2, 0) == 1 && flareStrength(1, -.5f, 0) == 0 && flareStrength(1, .5f, 0) > 0 &&
                flareStrength(1, .5f, 0) < 1,
            "the flare is whole from 2° up and gone as the disc sinks to −0.5°");
    require(flareStrength(1, 40, .15f) == 1 && flareStrength(1, 40, .6f) == 0 && flareStrength(1, 40, 1) == 0,
            "cloud takes the flare away from 0.15 and fully by 0.6, before the deck closes");

    require(
        std::any_of(std::begin(fl::GHOSTS), std::end(fl::GHOSTS), [](const auto& g) { return g.at > 0; }) &&
            std::any_of(std::begin(fl::GHOSTS), std::end(fl::GHOSTS), [](const auto& g) { return g.at < 0; }),
        "the ghosts lie on the line through the centre on both sides of it");
    int hexes = 0;
    for (const auto& ghost : fl::GHOSTS) {
        require(std::abs(ghost.at - 1) > .2f && ghost.radius > 0 && ghost.radius < .3f && ghost.gain > 0,
                "no ghost sits on the sun, each is smaller than a third of the picture and lit");
        hexes += ghost.hex ? 1 : 0;
    }
    require(hexes == 3, "three of the seven ghosts are the aperture's hexagon (every row read whole)");

    // The probe's ring is inside the Mac's disc where it is whole (Drive.metal sunDiscEdge): changing
    // the disc in the sky shader without the probe fails here.
    const float core = std::acos(rules::optics::sky::SUN_DISC_FULL_COS);
    require(fl::PROBE_RADIUS * fl::TAP_RING < core && close(fl::PROBE_RADIUS * fl::TAP_RING, .0039f) &&
                close(core, .00447f, 1e-4f),
            "the probe's taps (0.0039 rad) fall inside the sky's whole disc (0.0045 rad)");
    // 10.07: a high-beam headlamp, .07 + 2 × 5 in Drive.metal (the anchor in checkOptics holds it).
    require(rules::optics::sky::SUN_DISC * rules::optics::sky::DISC_DIM_SHARE > 10.07f &&
                rules::optics::sky::DISC_DIM_SHARE < rules::optics::sky::DISC_BRIGHT_SHARE &&
                rules::optics::sky::DISC_BRIGHT_SHARE < 1,
            "the probe's dim threshold (a share of Drive.metal's disc) is above a high-beam headlamp, "
            "and its bright one within the disc");

    // The reading settles as lensFlare.ts's visibility does (min(1, dt / SETTLE_S)).
    require(flareSettle(0) == 0 && flareSettle(fl::SETTLE_S) == 1 && flareSettle(1) == 1 &&
                close(flareSettle(1.f / 60), 1.f / 60 / fl::SETTLE_S),
            "no time keeps the reading, SETTLE_S or more takes the raw one, a frame moves dt / SETTLE_S");
    const auto settled = [](float hz, float seconds, float from, float to) {
        float value = from;
        for (int i = 0; i < int(std::lround(seconds * hz)); ++i)
            value += (to - value) * flareSettle(1 / hz);
        return value;
    };
    require(settled(60, 1.f / 60, 1, 0) >= .75f && settled(60, 1.f / 60, 1, 0) < .85f,
            "a pole hiding the sun for one frame at 60 Hz dims the flare by about a fifth, not away");
    require(std::abs(settled(60, .25f, 0, 1) - settled(120, .25f, 0, 1)) < .01f &&
                settled(60, .25f, 0, 1) > .95f && settled(144, .25f, 0, 1) > .95f,
            "the sun coming out settles alike at 60, 120 and 144 Hz, nearly whole in a quarter second");

    for (const auto& tap : gh::LAMP_GHOST_TAPS)
        require(tap.scale < 0 && std::abs(tap.scale) <= 1.4f,
                "a lamp's ghost is turned through the centre and at most 1.4 times as large");

    // The morning sun (7:00) from a level camera facing it: in view, cap 1, no lamps' ghosts by day.
    const auto morning = daylightAt(7);
    const Camera facing{{0, 2, 0}, F3{0, 2, 0} + morning.sun, 50};
    const auto clear =
        flare(morning.sun, morning.elevation, 0, 1 - morning.day, facing, 1920, 1080, true, true);
    require(clear.inView && clear.sun && close(clear.sun->x, .5f) && close(clear.sun->y, .5f) &&
                clear.cap == 1 && clear.ghosts == 0,
            "the morning sun ahead is in view at the centre, whole, with no lamps' ghosts");
    const float ry = std::tan(fl::PROBE_RADIUS) / std::tan(25 * float(rad)) * .5f;
    require(close(clear.ring.y, ry * fl::TAP_RING) && close(clear.ring.x, ry * fl::TAP_RING * 1080 / 1920),
            "the probe's ring is TAP_RING of its radius, in the picture's height and width");
    require(!flare(morning.sun, morning.elevation, 0, 0, facing, 1920, 1080, false, true).inView,
            "with レンズフレア なし the sun is not measured");
    require(!flare(morning.sun, fl::MEASURE_FROM - .5f, 0, 0, facing, 1920, 1080, true, true).inView &&
                flare(morning.sun, fl::MEASURE_FROM + .5f, 0, 0, facing, 1920, 1080, true, true).inView,
            "the sun is measured only above MEASURE_FROM (lensFlare.ts)");
    require(flare(morning.sun, morning.elevation, 1, 0, facing, 1920, 1080, true, true).cap == 0,
            "rain takes the flare away");
    const auto night = flare(morning.sun, -40, 0, 1, facing, 1920, 1080, true, true);
    require(close(night.ghosts, fl::LAMP_GHOSTS) && night.cap == 0 && !night.inView,
            "at night the lamps' ghosts are LAMP_GHOSTS and the sun gives no flare");
    require(flare(morning.sun, -40, 0, 1, facing, 1920, 1080, true, false).ghosts == 0 &&
                flare(morning.sun, -40, 0, 1, facing, 1920, 1080, false, true).ghosts == 0,
            "no lamps' ghosts without the bloom's chain or with the flare off");
    require(
        close(flare(morning.sun, -40, 0, .6f, facing, 1920, 1080, true, true).ghosts, fl::LAMP_GHOSTS * .5f),
        "the ghosts come in between the night factors 0.3 and 0.9 (half at 0.6)");

    const auto look = facingSunAt(morning.sun, F2{.3f, .3f}, 50, 16 / 9.f);
    const Camera past{{0, 150, 0}, F3{0, 150, 0} + look, 50};
    const auto placed = flare(morning.sun, morning.elevation, 0, 0, past, 1920, 1080, true, true);
    require(placed.inView && placed.sun && std::abs(placed.sun->x - .3f) < .02f &&
                std::abs(placed.sun->y - .3f) < .02f,
            "a view turned past the sun puts it near the uv it was aimed at");

    Frame frame;
    frame.hour = 7;
    frame.camera = facing;
    const auto lens = opticsFor(frame, 1920, 1080);
    require(lens.flare.x == 1 && lens.flare.y == 1 && lens.flare.w == fl::TAP_COUNT &&
                close(lens.sun.x, .5f) && lens.halo.x == fl::HALO_RADIUS && lens.burst.w == fl::BURST_GAIN &&
                lens.shape.w == fl::GHOST_GAIN && lens.ghostPlace[3].x == fl::GHOSTS[3].at &&
                lens.ghostPlace[3].z == fl::GHOSTS[3].gain && lens.ghostPlace[3].w == 1 &&
                lens.ghostTint[6].y == fl::GHOSTS[6].tint[1] &&
                lens.lampTaps[1].x == gh::LAMP_GHOST_TAPS[1].scale && lens.isolation.w == gh::GHOST_FADE,
            "the flare's place, strength and tables reach the shader as lensFlare.ts and bloom.ts have them");
    require(lens.settle.x == 1 && lens.settle.y == fl::DRAW_FROM && lens.settle.z == fl::EXPOSURE_FLOOR,
            "a frame of its own takes the raw reading, drawn from DRAW_FROM over EXPOSURE_FLOOR");
    frame.flareSettle = .25f;
    require(opticsFor(frame, 1920, 1080).settle.x == .25f, "the frame's settling reaches the shader");
    frame.effects.lensFlare = flareIndex("off");
    const auto off = opticsFor(frame, 1920, 1080);
    require(off.flare.x == 0 && off.flare.z == 0, "なし measures no sun and draws no lamps' ghosts");
    const auto report = describe(clear);
    require(report["inView"] == true && report["sunUv"].size() == 2 && report["cap"] == 1 &&
                describe(night)["sunUv"].is_null(),
            "the API reports the sun's place, or null when it is out of view");
}
void checkProjection() {
    const Projection view(Camera{{0, 3, 0}, {0, 3, -1}, 90}, 1920, 1080);
    const auto center = view.image({0, 3, -1});
    const auto right = view.image({1, 3, -1});
    require(center.inFrame() && center.uv.x == .5f && center.uv.y == .5f && right.inFrame() &&
                std::abs(right.uv.x - .78125f) < 1e-5f,
            "vertical field of view preserves the aspect ratio");
    require(!view.image({0, 3, .2f}).inFrame() && !view.image({0, 3, -.04f}).inFrame() &&
                !view.image({2, 3, -1}).inFrame(),
            "behind, near and off-screen probes are excluded");
    const Projection plan(Camera{{0, 30, 0}, {0, 0, 0}, 60}, 800, 600);
    const auto north = plan.image({0, 0, -1});
    require(north.inFrame() && north.uv.x == .5f && north.uv.y < .5f && plan.image({1, 0, 0}).uv.x > .5f,
            "north is up and east is right under a vertical camera");
    // Leaning the camera's up 10 degrees about the line of sight turns the picture of a point on
    // the right by the same angle, measured in the image plane (the aspect ratio taken out).
    const float lean = 10 * float(rad);
    const F3 leaningUp = transform(rotate(lean, F3{0, 0, -1}), F3{0, 1, 0});
    const Projection leaning(Camera{{0, 3, 0}, {0, 3, -1}, 90, leaningUp}, 1920, 1080);
    const auto turned = leaning.image({1, 3, -1});
    const float across = (turned.uv.x - .5f) / (.5f * leaning.sx),
                up = (.5f - turned.uv.y) / (.5f * leaning.sy);
    require(turned.inFrame() && std::abs(std::atan2(up, across) - lean) < 1e-5f &&
                std::abs(std::hypot(across, up) - 1) < 1e-5f,
            "a leaning up vector turns the picture about its centre by the same angle");
}
void checkView(const City& city) {
    Frame frame{};
    frame.wipers = 1;
    frame.cockpit = frame.headlights = true;
    frame.destination = Point{7, 5};
    frame.car.lights = {1, 1, 1, 1};
    frame.blurOn = true;
    const Json eye = {{"lon", startLon}, {"lat", startLat}, {"h", 10}};
    const Json target = {{"lon", startLon}, {"lat", startLat}};
    const Json request = {
        {"view", {{"eye", eye}, {"lookAt", target}}},
        {"probes", Json::array({{{"id", "ground"}, {"point", target}}, {{"id", "eye"}, {"point", eye}}})}};
    const auto result = frameView(frame, city, 1920, 1080, request);
    require(!frame.cockpit && !frame.headlights && !frame.showCar && !frame.wipers && !frame.destination &&
                simd_length_squared(frame.car.lights) == 0,
            "a survey camera hides the driver and all attached lights");
    require(!frame.blurOn, "a capture's own view does not blur, as the Web stops the blur for photos");
    require(result["eye"]["ref"] == "tp" && std::abs(frame.camera.eye.y - city.ground({}) - 10) < .001f &&
                result["probes"][0]["pixel"] == Json::array({960, 540}) &&
                result["probes"][1]["pixel"].is_null(),
            "relative heights are resolved to absolute metres before a round-trip");
    const auto again = frameView(
        frame, city, 1920, 1080,
        {{"view", {{"eye", result["eye"]}, {"lookAt", result["lookAt"]}}}, {"probes", request["probes"]}});
    require(result == again, "reusing absolute camera coordinates reproduces the same projection");
    // A hair off plumb Projection falls back to a fixed east axis, which leaves top pointing a hair
    // south or north of the sight; either way the picture has north up and no lean.
    for (const float south : {.0005f, -.0005f, 0.f}) {
        Frame plumb{};
        plumb.camera = {{0, 100, 0}, {0, 0, south}, 50};
        require(frameView(plumb, city, 1920, 1080, Json::object())["rollDeg"] == 0,
                "a camera looking straight down reads level, never a half turn");
    }
}
void checkCabinLayout(const fs::path& root) {
    const auto cabin = readCabin(root);
    const auto bytes = readBytes(root / "models/cockpit.glb");
    const Glb model(bytes);
    const float ground =
        model.doc.at("nodes").at(model.find("DriverEye")).at("extras").at("height_above_ground_m");
    require(simd_distance(cabin.eye, F3{-.37f, .351f, -.073f}) < .001f &&
                std::abs(physics::rideHeight + cabin.eye.y - ground) < .002f,
            "the driver's eye is cockpit.glb's DriverEye, 1.211 m above the road at the ride height");
    const auto& glass = cabin.glass;
    require(std::abs(glass.size.x - 1.472f) < 1e-4f && std::abs(glass.size.y - .8371f) < 1e-4f &&
                std::abs(simd_length(glass.normal) - 1) < .001f &&
                std::abs(simd_dot(glass.u, glass.v)) < .001f,
            "the windshield's frame comes from its extras");
    // Where Drive.metal drew the glass by hand before it read the model: a re-export that moves the
    // windshield shows here, not as drops floating off the pane.
    require(simd_distance(glass.origin, F3{.7359f, .1618f, .9465f}) < 1e-3f &&
                simd_distance(glass.u, F3{-1, 0, 0}) < 1e-3f &&
                simd_distance(glass.v, F3{0, .4525f, -.8917f}) < 1e-3f,
            "the windshield's corner and axes match the glass the rain shader draws on");
    const auto& right = cabin.blades[0];
    require(std::abs(right.sweepDeg - 82) < 1e-4f && std::abs(right.parkDeg - 3.52f) < 1e-4f &&
                std::abs(right.rIn - .145f) < 1e-4f && std::abs(right.rOut - .795f) < 1e-4f &&
                cabin.blades[1].sweepDeg == 84,
            "the wiper blades are read right then left, as rainGlass.ts lists them");
    require(simd_distance(right.pivotUv * glass.size, F2{1.401f, -.0281f}) < 1e-3f &&
                simd_distance(cabin.blades[1].pivotUv * glass.size, F2{.746f, -.024f}) < 1e-3f,
            "the wiper pivots are fractions of the glass, metres only once scaled by its size");
    require(std::abs(simd_length(cabin.mirrorNormal) - 1) < .01f && cabin.mirrorCentre.y > cabin.eye.y &&
                simd_dot(cabin.mirrorNormal, cabin.eye - cabin.mirrorCentre) > 0,
            "the rear-view mirror sits above the eye and faces it");
}
// The swing of the arms over `seconds` from parked, one sample per 1/120 s tick.
vector<float> wiperSwings(int mode, float seconds, Driver driver = {}) {
    constexpr float dt = 1.f / Game::frequency;
    driver.wipers = mode;
    vector<float> swings;
    for (int tick = 0; tick < int(seconds * Game::frequency); ++tick) {
        driver.advanceWipers(dt);
        swings.push_back(driver.wiperSwing());
    }
    return swings;
}
// A swing this small is parked: the sample at the phase's wrap lands a hair either side of 0.
constexpr float wiperParked = 1e-3f;
// After the first sweep's peak: the tick it comes back down (LO and HI go straight on, never
// exactly 0) and the tick the next sweep leaves.
struct Sweep {
    int down = -1, next = -1;
    float peak = 0;
};
Sweep firstSweep(const vector<float>& swings) {
    constexpr float parked = wiperParked;
    Sweep sweep;
    for (size_t i = 0; i < swings.size(); ++i) {
        sweep.peak = std::max(sweep.peak, swings[i]);
        const bool pastTop = sweep.peak > .999f;
        const bool comesDown = pastTop && sweep.down < 0 && swings[i] < parked;
        if (comesDown)
            sweep.down = int(i);
        const bool leavesAgain = sweep.down >= 0 && swings[i] >= parked;
        if (leavesAgain) {
            sweep.next = int(i);
            break;
        }
    }
    return sweep;
}
void checkWipers() {
    constexpr int hz = Game::frequency;
    // The float phase may wrap a tick early or late, so the periods allow one tick either way.
    const auto lo = firstSweep(wiperSwings(Driver::wiperLow, 3));
    const auto hi = firstSweep(wiperSwings(3, 3));
    require(std::abs(lo.next - hz * 3 / 2) <= 1 && std::abs(hi.next - hz) <= 1,
            "LO sweeps up to the top and back in 1.5 s and HI in 1.0 s, then go straight on");
    const auto intermittent = wiperSwings(Driver::wiperIntermittent, 12);
    const auto sweep = firstSweep(intermittent);
    // The sample at `down` ends the sweep a hair above 0 (t a few 1e-7 short of 1); the rest after it
    // is exactly parked, as the clamped sin(π) gives.
    const bool restsParked = sweep.next > sweep.down + 1 &&
                             std::all_of(intermittent.begin() + sweep.down + 1,
                                         intermittent.begin() + sweep.next, [](float s) { return s == 0; });
    require(std::abs(sweep.down - hz * 3 / 2) <= 1 && restsParked && std::abs(sweep.next - hz * 11 / 2) <= 1,
            "間欠 makes one 1.5 s LO sweep, rests parked for 4 s and starts again 5.5 s after the first");
    Driver midway;
    midway.wipers = Driver::wiperLow;
    for (int tick = 0; tick < hz / 2; ++tick)
        midway.advanceWipers(1.f / hz);
    require(midway.wiperSwing() > .8f, "half a second into LO the arms are high on the glass");
    const auto stopping = wiperSwings(0, 6, midway);
    const auto parked = std::find(stopping.begin(), stopping.end(), 0.f);
    const bool staysParked = std::all_of(parked, stopping.end(), [](float s) { return s == 0; });
    require(parked - stopping.begin() < hz && staysParked,
            "switched off mid-sweep, the arms finish the sweep within a second and then stay parked");
    for (int mode = 0; mode < Driver::wiperModes; ++mode)
        for (const float swing : wiperSwings(mode, 12))
            require(swing >= 0 && swing <= 1, "the swing stays between parked (0) and the top (1)");
}
void checkGlassRules(const fs::path& root) {
    const auto layout = readCabin(root);
    const auto close = [](float a, float b) { return std::abs(a - b) < 1e-4f; };
    require(close(layout.glass.size.x, cabin::GLASS_W) && close(layout.glass.size.y, cabin::GLASS_H),
            "cockpit.glb's windshield is the size rainGlass.ts gives the glass");
    for (size_t i = 0; i < layout.blades.size(); ++i) {
        const auto& model = layout.blades[i];
        const auto& rules = cabin::WIPER_BLADES[i];
        require(close(model.pivotUv.x, rules.pivotU) && close(model.pivotUv.y, rules.pivotV) &&
                    close(model.parkDeg, rules.parkDeg) && close(model.sweepDeg, rules.sweepDeg) &&
                    close(model.rIn, rules.rIn) && close(model.rOut, rules.rOut),
                "each wiper's pivot, park, sweep and blade span in the model match rainGlass.ts's table");
    }
    Frame frame{};
    frame.car.p = {1840, -2630};
    frame.car.height = 3.5f;
    frame.car.yaw = .7f;
    // The shader's intersection, done on the CPU: where the line from the eye towards a point lands.
    const auto onGlass = [](const GlassUniforms& pane, F3 ray) {
        const F3 corner = xyz(pane.origin), normal = xyz(pane.normal);
        const F3 offset = ray * (simd_dot(normal, corner) / simd_dot(normal, ray)) - corner;
        return F2{simd_dot(offset, xyz(pane.axisU)), simd_dot(offset, xyz(pane.axisV))};
    };
    const F3 middle =
        layout.glass.origin + layout.glass.u * cabin::GLASS_W * .3f + layout.glass.v * cabin::GLASS_H * .6f;
    std::array<GlassUniforms, 2> panes{};
    for (size_t lean = 0; lean < panes.size(); ++lean) {
        frame.car.pitch = lean ? .03f : 0;
        const Mat body = frame.car.body();
        frame.camera.eye = transform(body, layout.eye);
        const auto pane = panes[lean] = glassUniforms(frame, layout);
        const F3 u = xyz(pane.axisU), v = xyz(pane.axisV), n = xyz(pane.normal);
        require(close(simd_length(u), 1) && close(simd_length(v), 1) && close(simd_length(n), 1) &&
                    std::abs(simd_dot(u, v)) < 1e-3f && std::abs(simd_dot(u, n)) < 1e-3f &&
                    std::abs(simd_dot(v, n)) < 1e-3f,
                "the glass's u, v and outward normal reach the shader as unit, square axes");
        require(simd_distance(xyz(pane.origin) + frame.camera.eye, transform(body, layout.glass.origin)) <
                    2e-3f,
                "the corner is passed from the eye, the windshield's corner on the leaning body");
        const F3 ray = transform(body, middle) - frame.camera.eye;
        require(simd_distance(onGlass(pane, ray), F2{cabin::GLASS_W * .3f, cabin::GLASS_H * .6f}) < 1e-3f,
                "a line of sight through a point on the windshield lands on that point's glass coordinates");
    }
    const float turned = std::acos(std::min(1.f, simd_dot(xyz(panes[0].normal), xyz(panes[1].normal))));
    require(std::abs(turned - .03f) < 1e-3f && panes[1].normal.y < panes[0].normal.y,
            "a nose-down pitch of 0.03 rad leans the glass's normal by the same 0.03 rad");
    const auto& right = cabin::WIPER_BLADES[0];
    frame.sweep = 0;
    const auto parked = glassUniforms(frame, layout);
    frame.sweep = 1;
    const auto top = glassUniforms(frame, layout);
    require(close(parked.angles.x, right.parkDeg * float(rad)) && close(parked.angles.y, parked.angles.x) &&
                close(top.angles.y - top.angles.x, right.sweepDeg * float(rad)) &&
                close(top.pivots.x, right.pivotU * cabin::GLASS_W) && close(top.spans.y, right.rOut),
            "the blades sit at their park angle at rest and one full sweep past it at the top");
}
void checkRainRate() {
    Preferences prefs;
    Weather live;
    prefs.weather = 2;
    const float steady = prefs.rainMmH(live);
    prefs.weather = 1;
    const float drizzle = prefs.rainMmH(live);
    prefs.weather = 0;
    const float clear = prefs.rainMmH(live);
    require(steady == cabin::STEADY_RAIN_MM_H && steady == 8 && std::abs(drizzle - 2.88f) < 1e-5f &&
                clear == 0,
            "雨 is the Web's steady 8 mm/h, 小雨 0.36 of it (2.88 mm/h) and 晴れ dry");
    prefs.weather = 3;
    live = {.5f, 20, 0, true};
    const float measured = prefs.rainMmH(live);
    live.valid = false;
    const float missing = prefs.rainMmH(live);
    require(std::abs(measured - 3) < 1e-5f && missing == 0,
            "アメダス turns a 0.5 mm ten-minute total into 3 mm/h and reads dry without a report");
}
// The stalk reaches the picture through the game, not only through Driver on its own: the tick
// moves the arms, the frame hands their swing to both renderers (compare-renderers cannot see arms
// that never move), and the weather key, reset and links set the stalk as the Mac does.
void checkWiperWiring(Game& game) {
    game.camera = 1;
    const auto run = [&](float seconds) {
        for (int step = 0; step < int(seconds * 60); ++step)
            game.update(1.f / 60);
    };
    game.driver.wipers = Driver::wiperLow;
    run(.75f);
    const auto sweeping = game.frame();
    require(sweeping.sweep > .99f && sweeping.wipers == Driver::wiperLow,
            "0.75 s of play on LO puts the frame's arms at the top of the sweep, with the stalk at LO");
    game.driver.wipers = 0;
    run(1);
    const auto stopped = game.frame();
    require(stopped.sweep == 0 && stopped.wipers == 0,
            "switched off in play, the frame's arms are parked again within a second");
    game.prefs.weather = 0;
    game.driver.wipers = 3;
    game.action(Action::Weather);
    require(game.prefs.weather == 1 && game.driver.wipers == Driver::wiperLow,
            "the weather key turning 晴れ to 小雨 sets the wipers to LO, whatever they were");
    while (game.prefs.weather != 0)
        game.action(Action::Weather);
    require(game.driver.wipers == 0, "the weather key coming back round to 晴れ switches the wipers off");
    game.driver.wipers = 3;
    game.action(Action::Reset);
    require(game.driver.wipers == 3,
            "going back to the road keeps the wiper stalk where it was, as the Web does");
}
void checkCockpitCamera(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.action(Action::Start);
    game.camera = 1;
    auto& car = game.driver.car;
    // The spawn road's grade or bank would tilt the body; level it to compare with the old eye.
    car.pitch = car.roll = 0;
    const auto level = game.frame();
    const Point ahead = heading(car.yaw);
    const F3 fixedEye = xyz(car.p - left(ahead) * .37f - ahead * .07305f, car.height + 1.21125f);
    const F3 sight = simd_normalize(level.camera.target - level.camera.eye);
    require(
        level.cockpit && simd_distance(level.camera.eye, fixedEye) < .001f &&
            std::abs(sight.y + 1.55f / std::hypot(16.f, 1.55f)) < 1e-5f &&
            simd_distance(level.camera.up, F3{0, 1, 0}) < 1e-6f,
        "on a level body the seat keeps the old fixed eye, the 1.55 m in 16 m look-down and the world's up");
    const auto body = [&] {
        return simd_mul(pose(car.p, car.height + physics::rideHeight, car.yaw), car.tilt());
    };
    // The seat's look-down, turned by the mouse or the rear glance about the body's own +Y and then
    // carried by the body: the lean enters once, with no level-eye pitch nudge left over.
    const F3 seated = simd_normalize(F3{0, -1.55f / 16, 1});
    const auto expectedSight = [&](float turn) {
        return xyz(simd_mul(simd_mul(body(), yaw(turn)), extend(seated, 0)));
    };
    struct Lean {
        float roll, pitch, orbit;
        bool rear;
    };
    for (const Lean lean : {Lean{.05f, .03f, 0, false}, Lean{0, -.03f, 0, false},
                            Lean{.05f, .03f, .4f, false}, Lean{.05f, .03f, 0, true}}) {
        car.roll = lean.roll;
        car.pitch = lean.pitch;
        game.orbit = lean.orbit;
        game.keys.reverseView = lean.rear;
        const auto leaning = game.frame();
        const Mat tilted = body();
        const F3 look = simd_normalize(leaning.camera.target - leaning.camera.eye);
        require(simd_distance(leaning.camera.eye, transform(tilted, game.cabin.eye)) < 1e-4f &&
                    simd_distance(leaning.camera.up, xyz(tilted.columns[1])) < 1e-6f,
                "the eye and the picture's up ride the same body matrix as the cockpit model");
        require(
            simd_distance(look, expectedSight(lean.orbit + (lean.rear ? pi : 0))) < 1e-5f &&
                std::abs(simd_dot(look, xyz(tilted.columns[1])) - seated.y) < 1e-5f,
            "the line of sight is the seat's look-down, turned by the glance and carried once by the body");
        require(leaning.cockpit == !lean.rear && leaning.showCar == !lean.rear,
                "looking back hides the cockpit, as the old seat did");
    }
    game.orbit = 0;
    game.keys.reverseView = false;
    game.prefs.weather = 1;
    const auto drizzle = game.frame();
    const float stated = game.prefs.rainMmH(game.environment.weather);
    game.prefs.weather = 0;
    require(std::abs(drizzle.rainMmH - stated) < 1e-6f && drizzle.rainMmH > 0 && game.frame().rainMmH == 0,
            "the frame hands the glass the same mm/h as state.rainMmH, and none when it is dry");
    car.roll = 0;
    car.pitch = -.03f;
    const auto squat = game.frame();
    require(simd_normalize(squat.camera.target - squat.camera.eye).y > sight.y + .02f,
            "a nose-up body under acceleration lifts the view");
    car.pitch = 0;
    car.roll = .05f;
    auto rolled = game.frame();
    const auto view = frameView(rolled, city, 1920, 1080, Json::object());
    const float degrees = view["rollDeg"];
    require(degrees > 2.8f && degrees < 2.95f,
            "rollDeg reports the body's roll in degrees, positive with the camera's left side up");
    // With no pitch, turning the sight about the body's +Y mirrors the roll's lean exactly.
    game.keys.reverseView = true;
    auto behind = game.frame();
    const float backwards = frameView(behind, city, 1920, 1080, Json::object())["rollDeg"];
    require(backwards < 0 && std::abs(backwards + degrees) < 1e-3f,
            "looking back from a rolled seat leans the picture the other way by the same angle");
    game.keys.reverseView = false;
    const Json survey = {{"view",
                          {{"eye", {{"lon", startLon}, {"lat", startLat}, {"h", 10}}},
                           {"lookAt", {{"lon", startLon + .0002}, {"lat", startLat}}}}}};
    require(frameView(rolled, city, 1920, 1080, survey)["rollDeg"] == 0,
            "a survey camera taken from a leaning seat is level again");
    game.camera = 0;
    auto chase = game.frame();
    require(chase.camera.up.x == 0 && chase.camera.up.y == 1 && chase.camera.up.z == 0 &&
                frameView(chase, city, 1920, 1080, Json::object())["rollDeg"] == 0,
            "the chase camera keeps the world's up even while the body rolls");
    checkWiperWiring(game);
}
void checkModels(const fs::path& root) {
    size_t total = 0;
    for (const auto& entry : fs::directory_iterator(root / "models")) {
        if (entry.path().extension() != ".glb")
            continue;
        const auto data = readBytes(entry.path());
        Glb model(data);
        for (const auto& mesh : model.doc.at("meshes"))
            for (const auto& part : mesh.at("primitives")) {
                const auto decoded = model.decode(part);
                require(!decoded.vertices.empty() && !decoded.indices.empty(), "model geometry");
                total += decoded.indices.size() / 3;
            }
    }
    log("models_tested", {{"triangles", total}});
}
void checkControls() {
    Driver driver;
    for (int i = 0; i < 1200; ++i)
        driver.advance({1}, 1.f / 120, 0);
    require(driver.speed > 21 && driver.speed <= 110.f / 3.6f, "power-limited acceleration");
    require(driver.car.p.z > 115 && driver.car.p.x == 0, "forward axis and acceleration");
    for (int i = 0; i < 600; ++i)
        driver.advance({0, 0, 0, true}, 1.f / 120, 0);
    require(driver.speed == 0, "parking brake never reverses");
    for (int i = 0; i < 120; ++i)
        driver.advance({0, 1}, 1.f / 120, 0);
    require(driver.speed < -1, "holding S engages reverse at rest");
    require(speedTicket(0, false).points == 0 && speedTicket(29, false).points == 3 &&
                speedTicket(30, false).points == 6 && speedTicket(30, true).points == 3,
            "in-game speed bands");
    const Stop approach{{0, 0}, {0, 1}, 7, 0, false};
    require(approach.covers({1.75f, 0}) && approach.covers({-1.75f, 0}),
            "both approach lanes obey one light");
    require(!approach.covers({3.48f, 0}) && !approach.covers({-4, 0}),
            "an adjacent road does not pick up the stop line");
    Signal signal{{}, {0, 1}, 0};
    require(signal.lamp({0, 1}, 15) == Lamp::Green && signal.lamp({1, 0}, 15) == Lamp::Red &&
                signal.lamp({0, 1}, 21) == Lamp::Yellow && signal.lamp({0, 1}, 24) == Lamp::Red,
            "crossing lights");
    require(signal.walk({0, 1}, 10) == WalkLight::Go && signal.walk({0, 1}, 16) == WalkLight::Flash &&
                signal.walkLeft({0, 1}, 16) == 0 && signal.walk({0, 1}, 21) == WalkLight::Stop,
            "pedestrian clearance");
    signal.scramble = true;
    for (int i = 0; i < signal.cycle(); i++) {
        const bool cross = signal.walk({1, 1}, i) != WalkLight::Stop;
        if (cross)
            require(signal.lamp({1, 0}, i) == Lamp::Red && signal.lamp({0, 1}, i) == Lamp::Red,
                    "scramble keeps vehicle traffic at red through the entire walk");
    }
}
void checkSidewalkPlan() {
    const auto street = [](Point a, Point b, float width, int guideClass = 3) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = width;
        r.guideClass = guideClass;
        r.limit = 30;
        return r;
    };
    const auto city = [](vector<Road> roads) {
        auto out = std::make_unique<City>();
        out->graph.build(std::move(roads));
        return out;
    };
    Box all;
    all.add({-1000, -1000});
    all.add({1000, 1000});
    auto plain = city({street({-50, 0}, {0, 0}, 9), street({0, 0}, {50, 0}, 9)});
    const auto summary = planSidewalks(*plain, all);
    require(std::abs(summary.metres - 200) < .5f && plain->onSidewalk({10, 5.5f}) &&
                plain->onSidewalk({10, -5.5f}) && !plain->onSidewalk({10, 7}) && !plain->onSidewalk({10, 3}),
            "an unsurveyed carriageway of 5.5 m or more gets a 2 m sidewalk on both sides");
    const Kerbs ends(*plain);
    require(std::abs(ends.height({49, 5.5f}) - rules::CROSSWALK_STEP) < .001f &&
                std::abs(ends.height({20, 5.5f}) - rules::KERB) < .001f && ends.blocks(*plain).empty(),
            "a planned sidewalk's end drops to the crossing step without tactile blocks");
    require(plain->sidewalkBack({10, 6.5f}, {12, 6.5f}) && !plain->sidewalkBack({10, 4.5f}, {12, 4.5f}),
            "only the back of a planned sidewalk meets the ground without a kerb");
    require(plain->sidewalkBack({50, 4.5f}, {50, 6.5f}) && plain->sidewalkBack({-50, 6.5f}, {-50, 4.5f}),
            "nor do its ends");
    auto narrow = city({street({-50, 0}, {50, 0}, 4.3f)});
    require(planSidewalks(*narrow, all).pieces == 0, "a back street under 5.5 m gets no sidewalk");
    auto national = city({street({-50, 0}, {50, 0}, 9, 0)});
    planSidewalks(*national, all);
    require(national->onSidewalk({10, 7.5f}) && !national->onSidewalk({10, 8.2f}),
            "a national or metropolitan road gets 3.5 m");
    auto fittedRoad = street({-50, 0}, {50, 0}, 9);
    fittedRoad.fitted = true;
    auto fitted = city({fittedRoad});
    require(planSidewalks(*fitted, all).pieces == 0,
            "a street fitted to PLATEAU keeps only its surveyed sidewalks");
    auto surveyed = city({street({-50, 0}, {50, 0}, 9)});
    const Ring walk{{-60, 5}, {60, 5}, {60, 8}, {-60, 8}};
    surveyed->surfaces.add(int(surveyed->polygons.size()), walk[0], walk[2]);
    surveyed->polygons.push_back({Feature::Walk, {walk}});
    require(std::abs(planSidewalks(*surveyed, all).metres - 100) < .5f && surveyed->onSidewalk({10, -5.5f}),
            "the side with PLATEAU's sidewalk is left to PLATEAU");
    auto divided = city({street({-50, 0}, {50, 0}, 9), street({-50, 14}, {50, 14}, 9)});
    planSidewalks(*divided, all);
    require(!divided->onSidewalk({10, 5.5f}) && !divided->onSidewalk({10, 8.5f}) &&
                divided->onSidewalk({10, -5.5f}) && divided->onSidewalk({10, 19.5f}),
            "a side facing another carriageway alongside is a median, not a sidewalk");
    auto mouth = city({street({-50, 0}, {50, 0}, 9), street({0, 10}, {0, 60}, 6)});
    planSidewalks(*mouth, all);
    require(mouth->onSidewalk({0, 5.5f}) && mouth->onSidewalk({1, 5.5f}),
            "a side street ending just past the sidewalk does not cut it");
    auto junction =
        city({street({-50, 0}, {0, 0}, 9), street({0, 0}, {50, 0}, 9), street({0, 0}, {0, 50}, 9)});
    planSidewalks(*junction, all);
    require(!junction->onSidewalk({-5, 5.5f}) && junction->onSidewalk({-12, 5.5f}),
            "a planned sidewalk stops at the junction clearance");
    require(std::abs(Kerbs(*junction).height({-7, 5.5f}) - rules::CROSSWALK_STEP) < .001f,
            "its end at the junction is lowered like a crossing's");
    Box away;
    away.add({500, 500});
    away.add({600, 600});
    auto outside = city({street({-50, 0}, {50, 0}, 9)});
    require(planSidewalks(*outside, away).pieces == 0, "no sidewalk is planned outside the surveyed tiles");
}
void checkJunctions() {
    auto avenue = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 8;
        r.limit = 40;
        return r;
    };
    Graph graph;
    graph.build({avenue({0, 100}, {0, 0}), avenue({0, 0}, {100, 0})});
    const auto& in = graph.roads[0];
    const auto& out = graph.roads[1];
    auto a = streetCorner(graph, in, in.to), b = streetCorner(graph, out, out.from);
    require(a.trim(-2) == 2 && b.trim(-2) == 2 && !a.trim(2) && !b.trim(2),
            "only the inside paint of a right turn stops at the intersection of the two lines");
    graph.build({avenue({0, 4}, {}), avenue({}, {12, 0})});
    auto tiny = streetCorner(graph, graph.roads[0], graph.roads[0].to);
    require(tiny.trim(-3.5f) == 2, "a single bend cannot erase more than half a short segment");
    graph.build({avenue({0, 90}, {}), avenue({}, {20, 40})});
    require(!streetCorner(graph, graph.roads[0], graph.roads[0].to).trim(-2),
            "a sharp fork does not trigger bend trimming");
    const vector<SignalSite> sites = {{{0, 0}, 0}, {{15, 0}, 0}};
    vector<Crossing> walks = {{{-9, -4}, {-9, 4}}};
    const Ring lines = {{-14, 1.75f}};
    graph.build({avenue({-70, 0}, {-4, 0}), avenue({-4, 0}, {0, 0}), avenue({0, 0}, {15, 0}),
                 avenue({15, 0}, {70, 0}), avenue({0, 0}, {0, -60}), avenue({15, 0}, {15, 60})});
    walks = graph.matchCrossings(walks);
    graph.controls(sites, {}, walks, lines);
    require(graph.signals.size() == 1 && walks[0].signal == 0,
            "two junctions and a crossing share a controller");
    require(graph.stops.size() == 4, "only the four external entries have lights");
    for (const auto& stop : graph.stops) {
        require(stop.signal == 0 && stop.width == 3.5f, "the line covers just the approaching lane");
        if (stop.dir.x > .95f)
            require(stop.line.x <= -13, "stop line is upstream of the crosswalk across fragments");
    }
    for (int i = 0; i < 90; i++) {
        const auto& light = graph.signals.front();
        require(light.lamp({0, 1}, i) != Lamp::Green || light.lamp({1, 0}, i) == Lamp::Red,
                "crossing vehicles cannot have green together");
    }
}
// リリースノート from the bundle's release-notes/ (ReleaseNotes.hpp): newest first, the running version
// marked, Markdown marks gone, every line within the screen's width.
void checkReleaseNotes(const Catalog& catalog, const fs::path& root) {
    using notes::Kind;
    require(notes::plain("a **b** `c` [d](https://x.example) e") == "a b c d e", "notes lose their marks");
    const auto lines =
        notes::noteLines("9.0.0", "---\ndate: 2030-01-02\n---\n\nIntro\nmore\n\n### New\n\n- one\n", 62);
    require(lines.size() == 4 && lines[0].kind == Kind::Version &&
                lines[0].text == "バージョン 9.0.0・2030-01-02",
            "a note's title is its version and date");
    require(lines[1].kind == Kind::Text && lines[1].text == "Intro more", "a paragraph joins its lines");
    require(lines[2].kind == Kind::Heading && lines[3].kind == Kind::Item, "headings and items");
    require(notes::noteLines("9.0.0", "no front matter", 62).empty(), "a note without a date is skipped");
    const auto wrapped = notes::noteLines(
        "9.0.0", "---\ndate: 2030-01-02\n---\n- " + string(40, 'x') + " " + string(40, 'y') + "\n", 30);
    require(wrapped.size() == 3 && !wrapped[1].continued && wrapped[2].continued, "a long item wraps");
    std::ifstream release(root / "release.txt");
    string version;
    std::getline(release, version);
    require(!catalog.notes.empty() && catalog.notes[0].kind == Kind::Version, "release notes in the bundle");
    require(catalog.notes[0].text.find(version + "・") != string::npos &&
                catalog.notes[0].text.find("今のバージョン") != string::npos,
            "the running version's notes come first, marked");
}
void checkBlankTerrain() {
    constexpr float blank = std::numeric_limits<float>::quiet_NaN();
    DEM dem{Tile::at({}, 15), vector<float>(256 * 256, blank)};
    const int origin = 128 * 256 + 80;
    dem.samples[origin] = 3;
    dem.samples[origin + 4] = 7;
    dem.samples[0] = 0;
    dem.samples[1] = -1.5f;
    dem.fillBlanks();
    require(dem.samples[origin + 2] == 5 && dem.samples[origin - 1] == 3 && dem.samples[origin + 5] == 7,
            "blank DEM rings fill simultaneously from both banks");
    require(dem.samples[origin + 4 + rules::BLANK_REACH] == 7 &&
                dem.samples[origin + 5 + rules::BLANK_REACH] == 0,
            "filling stops short of carrying a shore across open water");
    require(dem.samples[0] == 0 && dem.samples[1] == -1.5f && dem.samples[255] == 0,
            "surveyed zero and negative elevations survive without wrapping across tile edges");
}

void checkPropertyTables() {
    namespace d = district;
    const auto primitive = Json::parse(R"({"attributes":{"_FEATURE_ID_0":3},
        "extensions":{"EXT_mesh_features":{"featureIds":[{"attribute":1,"propertyTable":0},
                                                        {"attribute":0,"propertyTable":1}]}}})");
    const string text = "住宅工場";
    const string missing = "工場";
    Json doc = Json::parse(R"({
        "extensions":{"EXT_structural_metadata":{
            "schema":{"classes":{"tower":{"properties": {
                "bldg:usage":{"type":"STRING","noData":"工場"},
                "bldg:storeysAboveGround":{"type":"SCALAR","componentType":"INT8","noData":-128}
            }}}},
            "propertyTables":[{},{"class":"tower","count":2,"properties":{
                "bldg:usage":{"values":0,"stringOffsets":1},
                "bldg:storeysAboveGround":{"values":2}
            }}]}},
        "bufferViews":[{"byteLength":12},{"byteOffset":12,"byteLength":12},
                       {"byteOffset":24,"byteLength":2}]
    })");
    string source = doc.dump();
    while (source.size() % 4)
        source += ' ';
    Bytes bytes;
    auto word = [&](uint32_t n) {
        for (unsigned shift = 0; shift < 32; shift += 8)
            bytes.push_back(uint8_t(n >> shift));
    };
    word(0x46546c67);
    word(2);
    word(uint32_t(28 + source.size() + 28));
    word(uint32_t(source.size()));
    word(0x4e4f534a);
    bytes.insert(bytes.end(), source.begin(), source.end());
    word(28);
    word(0x004e4942);
    bytes.insert(bytes.end(), text.begin(), text.end());
    word(0);
    word(uint32_t(text.size() - missing.size()));
    word(uint32_t(text.size()));
    bytes.insert(bytes.end(), {8, 128, 0, 0});
    Glb model(bytes);
    const auto table = d::buildingColumns(model, primitive);
    Building b;
    d::readRecord(b, table, 0);
    require(b.record.storeys == 8 && b.record.usage && d::select(b.record, 24, 0, 0).use == d::Use::home,
            "the feature id selects its own table and UTF-8 byte offsets");
    d::readRecord(b, table, 1);
    require(!b.record.storeys && !b.record.usage && table.at(d::usageKey)[1].is_null(),
            "GLB numeric and string noData markers are missing values");
    auto noIds = primitive;
    noIds["attributes"].clear();
    require(d::buildingColumns(model, noIds).is_null(),
            "a mesh without attribute zero never assumes the first record");
    bytes[bytes.size() - 8] = 127;
    auto partial = d::buildingColumns(model, primitive);
    require(!partial.contains(d::usageKey) && partial.at(d::storeysKey)[0] == 8,
            "a bad string range cannot read another property or discard an intact floor count");
    model.doc["bufferViews"][2]["byteOffset"] = 500;
    require(!d::buildingColumns(model, primitive).contains(d::storeysKey),
            "bad optional buffer ranges are ignored");
}
void checkDistrictRules() {
    namespace d = district;
    const Json batch = {
        {d::usageKey, {" 業務施設 ", "店舗等併用共同住宅", "工場", "宿泊施設", "住宅", "不明", nullptr}},
        {d::zoneKey, {"商業地域", "田園住居地域", "準工業地域", "第1種低層住居専用地域", "商業地域", "未知"}},
        {d::storeysKey, {5, 8, 1, 1.5, -128, 301, nullptr}},
        {d::idKey, {"bldg_8", "東京🗼", nullptr}},
        {d::classKey, {"普通建物", "堅ろう建物", "無壁舎"}}};
    Building b;
    const auto view = [&](size_t id, float height, double style, double shop) {
        d::readRecord(b, batch, id);
        return d::select(b.record, height, style, shop);
    };
    const auto office = view(0, 20, 0, .59);
    require(!b.canopy && b.record.seed == 1600009889u && office.use == d::Use::office &&
                office.style == d::office_tile && office.storeyM == 4 && office.shopFront &&
                !view(0, 20, 0, .6).shopFront,
            "a commercial office uses the official tile and the commercial threshold");
    const auto mixed = view(1, 20, .74, .999);
    require(b.record.seed == 205848561u && mixed.use == d::Use::home && mixed.style == d::apartment_balcony &&
                mixed.shopFront && mixed.storeyM == 2.8f && !view(1, 4, 0, .2).shopFront,
            "shop-houses can carry flats above a shop in a quiet zone unless the building is a stand-in");
    const auto factory = view(2, 5.8f, .8, 0);
    require(b.canopy && !b.record.seed && factory.style == d::metal_panel && factory.use == d::Use::works &&
                !factory.shopFront && factory.storeyM == 4.6f,
            "a tall single floor is clamped and a factory stays industrial");
    const auto hotel = view(3, 41, .99, 0);
    require(!b.canopy && hotel.use == d::Use::home && !hotel.shopFront && b.record.storeys == 0 &&
                hotel.storeyM == 3.5f,
            "a hotel in a quiet zone keeps residential lighting and no shop");
    require(!view(4, 10, 0, 0).shopFront && !b.record.storeys,
            "a house keeps its entrance even in a commercial area");
    require(view(5, 25, .1, .2399).shopFront && b.record.storeys == 255 && !view(5, 25, .1, .24).shopFront &&
                view(6, 25, .1, .24).storeyM == 3.5f && view(220, 18, .91, 0).style == d::apartment_small,
            "missing and unknown fields use the height table and a credible storey fallback");
    require(view(0, 205, .7, .7).storeyM == 3.5f && view(0, 7, .7, .7).storeyM == 3.5f,
            "an implausible height per storey never stretches the facade");
    const auto week = d::lighting(21, false);
    const auto rest = d::lighting(21, true);
    require(week.windows[0].share == 77 && rest.windows[0].share == 23 && week.windows[1].share == 184 &&
                rest.windows[1].share == 184 && week.windows[1].correlation == 0 &&
                week.windows[0].correlation == 166 && rest.shops == week.shops &&
                d::lighting(23.5f, false).shops == d::lighting(-.5f, false).shops &&
                std::abs(d::lighting(23.5f, false).shops - .18f) < 1e-5f,
            "office and residential lighting follow their respective hours, including across midnight");
}
void checkShortFacades() {
    Building building;
    const Ring outline{{0, 0}, {3, 0}, {3, .094f}, {4, .094f}, {4, 3}, {0, 3}};
    for (size_t i = 0; i < outline.size(); ++i) {
        const auto a = outline[i], b = outline[(i + 1) % outline.size()];
        building.box.add(a);
        addPlateauFace(building, {{a, b, b}, {0, 0, 7}});
        addPlateauFace(building, {{b, a, a}, {7, 7, 0}});
    }
    require(building.walls.size() == outline.size(),
            "the lower edges of a PLATEAU wall include its short returns");
    require(building.covers({2, .047f}) && !building.covers({3.5f, .047f}) && building.covers({3.5f, .15f}),
            "a narrow facade step keeps the interior and the kerb on opposite sides");
}
void checkLeaningFacades() {
    // A 20 × 12 m block 7 m high whose walls lean 4 cm out at the top (台東区's PLATEAU), under a gable
    // roof whose ridge runs along x 3 m over the eaves.
    Building building;
    const Ring base{{0, 0}, {20, 0}, {20, 12}, {0, 12}};
    const Ring eaves{{-.04f, -.04f}, {20.04f, -.04f}, {20.04f, 12.04f}, {-.04f, 12.04f}};
    for (size_t i = 0; i < base.size(); ++i) {
        const size_t j = (i + 1) % base.size();
        building.box.add(eaves[i]);
        addPlateauFace(building, {{base[i], base[j], eaves[j]}, {0, 0, 7}});
        addPlateauFace(building, {{eaves[j], eaves[i], base[i]}, {7, 7, 0}});
    }
    const Point ridgeA{-.04f, 6}, ridgeB{20.04f, 6};
    addPlateauFace(building, {{eaves[0], eaves[1], ridgeB}, {7, 7, 10}});
    addPlateauFace(building, {{ridgeB, ridgeA, eaves[0]}, {10, 10, 7}});
    addPlateauFace(building, {{eaves[2], eaves[3], ridgeA}, {7, 7, 10}});
    addPlateauFace(building, {{ridgeA, ridgeB, eaves[2]}, {10, 10, 7}});
    require(building.walls.size() == base.size(),
            "a PLATEAU wall that leans a few cm keeps its lower edge, and a pitched roof's eave none");
    require(building.covers({10, 6}) && !building.covers({10, -.5f}),
            "a block of leaning walls holds its inside and leaves the pavement out");
    const auto ridge = building.roofAt({10, 6}), eave = building.roofAt({10, 1.5f});
    require(ridge && std::abs(*ridge - 10) < .01f && eave &&
                std::abs(*eave - (7 + 3 * 1.54f / 6.04f)) < .01f && !building.roofAt({10, -.5f}),
            "the roof over a point is the height of the face drawn over it, none off the block");
    building.walls.clear();
    require(building.roofAt({10, 6}).has_value() && !building.covers({10, 6}),
            "the roof over a point is read from the faces, with no walls to read an outline from");
}
void checkOpenStructures() {
    Road street;
    street.a = {43, -20};
    street.b = {43, 20};
    street.width = 8;
    street.surveyWidth = 9;
    street.y0 = street.y1 = 2;
    Graph g;
    g.build({street});
    Building building;
    building.box = {{-65, -4}, {55, 4}};
    building.top = 12;
    building.bottom = 2;
    const Ring outline = {{-65, -4}, {55, -4}, {55, 4}, {-65, 4}};
    for (size_t i = 0; i < outline.size(); ++i)
        building.walls.emplace_back(outline[i], outline[(i + 1) % outline.size()]);
    building.faces.push_back({{outline[0], outline[1], outline[0]}, {2, 2, 12}});
    require(!openOverStreet(building, g), "a normal building keeps its walls");
    building.canopy = true;
    building.top = 7;
    require(!openOverStreet(building, g), "a low canopy does not make a passage");
    building.top = 12;
    Graph other;
    street.a.x = street.b.x = 68;
    other.build({street});
    require(!openOverStreet(building, other), "a street nearby alone cannot open a canopy");
    // The PLATEAU fit draws the same street 14 m to the west, under the roof.
    const Point shift{-14, 0};
    for (auto& node : other.nodes) {
        node.p += shift;
        node.adjustment = shift;
    }
    other.edges = Grid(48);
    other.roads[0].a += shift;
    other.roads[0].b += shift;
    other.edges.add(0, other.roads[0].a, other.roads[0].b);
    other.fit.maxShift = 14;
    require(!openOverStreet(building, other), "nor one that only the fit of its drawing brings under it");
    require(openOverStreet(building, g), "a real street crossing near the far end opens the roof");
    require(building.open && building.bottom == 11 && building.faces[0].y[0] == building.bottom &&
                building.faces[0].y[2] == building.top,
            "visual geometry follows the clear opening");
    require(building.covers({43, 1}) && !building.covers({43, 5}), "clearance follows the actual footprint");
}
void checkLaneCounts() {
    Road road;
    resolveLanes(road, 25, {0, 5, 3, 2, 0, 12});
    require(road.forward == 3 && road.backward == 3, "a total JARTIC count does not mean five per direction");
    resolveLanes(road, 34, {0, -1, 3, 3, 0, 13});
    require(road.forward == 3 && road.backward == 3 && road.median == 2.75f,
            "opposed one-way surveys share a divided carriageway");
    require(road.laneOffset(1, 2) > road.median * .5f && road.laneOffset(-1, 2) > road.median * .5f,
            "neither inside lane occupies the median");
    resolveLanes(road, 9, {-1, 2, 1, 1, 0, 0});
    require(road.forward == 0 && road.backward == 2 && road.median == 0,
            "signed one-way overrides mapped traffic");
    resolveLanes(road, 9, {0, -1, 4, 4, 0, 0});
    require(road.forward == 1 && road.backward == 1,
            "a nearby avenue cannot put eight lanes on a narrow street");
    resolveLanes(road, 9, {-1, -1, 0, 0, 0, 0});
    require(road.estimatedLanes && road.forward == 0 && road.backward == 1,
            "a missing lane count is distinguishable");
    require(!road.timedOneWay, "a one-way of rows round the clock is not of some hours");
    resolveLanes(road, 9, {.direction = 1, .timedOneWay = true});
    require(road.backward == 0 && road.timedOneWay, "a one-way of rows of some hours is marked so");
    resolveLanes(road, 9, {.direction = 0, .timedOneWay = true});
    require(road.forward > 0 && road.backward > 0 && !road.timedOneWay,
            "a two-way road is never a one-way of some hours");
}
void checkStreetFit() {
    auto street = [](float x, float width = 9) {
        Road r;
        r.a = {x, 0};
        r.b = {x, 32};
        r.y0 = 3;
        r.y1 = 4;
        r.width = width;
        return r;
    };
    auto area = [](Feature::Kind kind, float a, float b, float end = 34) {
        return Polygon{kind, {{{a, -1}, {b, -1}, {b, end}, {a, end}}}};
    };
    auto fit = [](vector<Road> streets, vector<Polygon> areas) {
        Graph graph;
        graph.build(std::move(streets), areas);
        return graph;
    };
    const auto offset = area(Feature::Carriageway, -1.5f, 5.5f);
    auto graph = fit({street(0)}, {offset});
    const auto& r = graph.roads.front();
    require(graph.fit.matched == 1 && graph.fit.shifted == 1, "the surveyed street moves");
    require(r.fitShift > 1.75f && r.fitShift < 2.1f && r.width == 7,
            "a two metre bias and seven metre width");
    require(r.a == graph.nodes[r.from].p && r.b == graph.nodes[r.to].p && r.y0 == 3 && r.y1 == 4,
            "the graph stays connected and keeps its measured levels");
    require(graph.locate({2, 16}, .4f).gap < .4f, "the spatial lookup moves with the carriageway");
    auto bridge = street(0);
    bridge.bridge = true;
    require(fit({bridge}, {offset}).fit.matched == 0, "a surface survey cannot move a bridge");
    require(fit({street(0)}, {offset, area(Feature::Junction, -9, 9)}).fit.matched == 0,
            "junctions do not set widths");
    require(fit({street(0)}, {area(Feature::Carriageway, 1, 6, 10)}).fit.matched == 0,
            "insufficient coverage");
    require(fit({street(0)}, {area(Feature::Carriageway, 4.6f, 7.5f)}).fit.matched == 0, "excessive shift");
    auto split = area(Feature::Carriageway, -5, 5);
    split.rings.push_back({{-.5f, -.5f}, {-.5f, 33}, {.5f, 33}, {.5f, -.5f}});
    const auto divided =
        fit({street(0, 10)}, {split, area(Feature::Island, -.5f, .5f), area(Feature::Island, 5, 6)});
    const auto& lanes = divided.roads.front();
    require(lanes.median == 1 && lanes.width == 10 && lanes.laneOffset(1) > 2,
            "an inner hole is a median only when an island joins two carriageways");
    const auto adjacent = fit({street(0, 12), street(9, 12)}, {area(Feature::Carriageway, -4.5f, 13.5f)});
    for (const auto& piece : adjacent.roads)
        require(piece.fitted && piece.width < 9.5f && piece.fitShift == 0,
                "parallel streets divide the survey");
    auto leg = street(0);
    leg.a.z = -10;
    leg.b.z = 0;
    leg.y0 = leg.y1 = 3;
    leg.bridge = true;
    const auto anchored = fit({street(0), leg}, {offset});
    const auto& moved = anchored.roads.front();
    require(moved.a.x == 0 && moved.b.x > 1 && moved.b.x < 1.68f, "bridge anchor and three degree taper");
    const auto narrow = fit({street(0)}, {area(Feature::Carriageway, -2, 2)});
    require(narrow.roads[0].forward == 1 && narrow.roads[0].backward == 1 &&
                narrow.roads[0].laneWidth() >= 2.75f,
            "a narrow measurement keeps the recorded lanes");
}
void checkCrossingFit() {
    const auto street = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 8;
        r.limit = 40;
        return r;
    };
    Graph graph;
    auto upper = street({-28, 3}, {28, 3});
    upper.deck = true;
    upper.y0 = upper.y1 = 8;
    auto lower = street({-28, 25}, {28, 25});
    lower.underpass = lower.tunnel = true;
    lower.y0 = lower.y1 = -6;
    vector<Crossing> marks = {
        {{-2, -2}, {2, 9}}, {{1, 7}, {1, -1}}, {{6, 1}, {16, 1}}, {{7, 21}, {7, 29}}, {{29, -5}, {29, 5}}};
    graph.build({street({-30, 0}, {0, 0}), street({0, 0}, {30, 0}), upper, lower});
    marks = graph.matchCrossings(marks);
    require(marks.size() == 1 && marks.front().edge >= 0,
            "one crossing survives a split, duplication, deck, bore and a parallel measurement");
    const auto& c = marks.front();
    require(c.a == Point{0, -4} && c.b == Point{0, 4},
            "the surveyed midpoint along a street determines a kerb-to-kerb normal");
    graph.build({street({-6, -25}, {-6, 25}), street({6, -25}, {6, 25}), street({17, -25}, {17, 25})});
    const vector<Crossing> source{{{-11, 0}, {10, 0}}};
    const auto pair = graph.matchCrossings(source);
    require(pair.size() == 1 && pair[0].a == Point{-10, 0} && pair[0].b == Point{10, 0},
            "a crossing can serve two divided carriageways without spilling into a frontage lane");
}
void checkExpressway(const fs::path& root) {
    using namespace rules;
    const auto dir = root / "data" / "expressway";
    const auto meta = readJson(dir / "meta.json");
    size_t profiles = 0, pieces = 0, supported = 0, postedOnly = 0;
    float worst = 0;
    for (const auto& entry : fs::directory_iterator(dir)) {
        const auto& file = entry.path();
        const auto stem = file.stem().string();
        if (file.extension() != ".json" || stem.find('-') == string::npos)
            continue;
        const auto tile = readJson(file);
        for (const auto& chunk : tile.at("chunks")) {
            const auto& st = chunk.at("st");
            vector<DeckPier> piers;
            vector<Road> roads;
            DeckIndex index;
            DeckCuts cuts;
            loadDecks({{"chunks", Json::array({chunk})}}, pairAt(st, ST_lon), roads, piers, index, cuts);
            require(index.chunks.size() == 1 && index.chunks[0].id == chunk.at("id").get<string>(),
                    "a chunk is registered once by its id");
            const auto& indexed = index.chunks[0];
            require(std::all_of(roads.begin(), roads.end(),
                                [&](const Road& r) {
                                    return r.chunk == 0 && r.station >= indexed.s0 - .01 &&
                                           r.station + r.stationSpan <= indexed.s1 + .01;
                                }),
                    "every deck piece names its chunk and lies within the chunk's stations");
            require(piers.size() * PIER_STRIDE == chunk.at("piers").size(),
                    "each compiled pier has one location on the deck");
            const auto run = std::stoll(chunk.at("run").get<string>());
            require(
                std::all_of(roads.begin(), roads.end(), [&](const Road& r) { return r.run == run && run; }),
                "every piece of a chunk keeps its expressway run, which tells a merge from a lane change");
            // expresswayRoads.ts limitOf: posted, else maxspeed, else the statutory limit.
            const auto tag = [&](const char* key) {
                const auto value = chunk.find(key);
                return value != chunk.end() && value->is_number() ? value->get<int>() : 0;
            };
            const int posted = tag("posted"), maxspeed = tag("maxspeed");
            const int limit = posted ? posted : maxspeed ? maxspeed : int(law::statutoryLimitKmh);
            postedOnly += posted && !maxspeed;
            require(std::all_of(roads.begin(), roads.end(), [&](const Road& r) { return r.limit == limit; }),
                    "a deck takes the posted speed of its chunk before the OSM maxspeed, as the plates show");
            supported += piers.size();
            for (const auto& pier : piers)
                require(pier.top > pier.bottom && pier.across > 0,
                        "a pier joins the surveyed ground to the underside");
            size_t next = 0;
            for (size_t i = STATION_STRIDE; i < st.size(); i += STATION_STRIDE) {
                const size_t a = i - STATION_STRIDE;
                const float h = st[i].get<float>() - st[a].get<float>();
                const DeckProfile profile{h, st.at(a + ST_z), st.at(i + ST_z), st.at(a + ST_grade),
                                          st.at(i + ST_grade)};
                const int n = profile.pieces();
                require(profile.deviation(n) <= SURFACE_TOLERANCE_M,
                        "every vertical curve stays within the surface budget");
                ++profiles;
                for (int j = 0; j < n; ++j) {
                    const auto& r = roads.at(next++);
                    require(r.deck && r.girder == chunk.at("girder").get<float>(),
                            "each station uses its own girder depth");
                    require(r.stationSpan > 0 &&
                                r.rim0 == mix(st.at(a + ST_ground).get<float>(),
                                              st.at(i + ST_ground).get<float>(), float(j) / n),
                            "the surveyed roof cover and lamp station survive each profile split");
                    for (int k = 0; k <= 16; ++k) {
                        const float t = k / 16.f;
                        const float dz = std::abs(profile.height((j + t) / n) - mix(r.y0, r.y1, t));
                        worst = std::max(worst, dz);
                    }
                    ++pieces;
                }
            }
            require(next == roads.size(), "driving and drawing use the same surface cuts");
        }
    }
    require(profiles > 0 && supported == meta.at("counts").at("piers"),
            "all shipped expressway tiles were read");
    require(postedOnly > 0,
            "the shipped decks include chunks posted with no maxspeed, so the order is tested");
    log("deck_profiles_tested",
        {{"profiles", profiles}, {"pieces", pieces}, {"piers", supported}, {"maxErrorM", worst}});
    require(worst <= SURFACE_TOLERANCE_M,
            "a rendered chord follows the compiled vertical curve to one centimetre");
}
void checkStreetBridges() {
    auto street = [](Point a, Point b, int level = 0) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 8;
        r.limit = 40;
        r.elevation = level;
        r.bridge = level > 0;
        r.y0 = r.y1 = a.x > 0 ? 5 : 4;
        return r;
    };
    vector<Road> ground{street({-60, 0}, {-20, 0}), street({20, 0}, {60, 0}), street({0, -24}, {0, 0}),
                        street({0, 0}, {0, 24})};
    const vector<Road> pieces{street({-20, 0}, {0, 0}, 1), street({20, 0}, {0, 0}, 2),
                              street({20, 0}, {0, 0}, 2), street({45, -8}, {45, 8}, 1)};
    const auto height = [](Point p) { return p.x <= -20 ? 4.f : p.x >= 20 ? 5.f : -2.f; };
    const auto connected = streetBridges(pieces, ground, height);
    require(connected.size() == 2 && connected[0].landA && connected[1].landB &&
                connected[0].b == connected[1].a && connected[0].elevation == connected[1].elevation,
            "opposite tile directions form one span with two landings and no duplicate or unsupported decks");
    require(connected[0].y0 == 4 && connected[0].y1 == 4.5f && connected[1].y0 == 4.5f &&
                connected[1].y1 == 5,
            "a bridge follows its banks rather than the DEM sample of the trench below");
    const auto incomplete = streetBridges(pieces, std::span(ground).first(1), height);
    require(incomplete.empty(), "one bank cannot establish the other end of a raised span");
    auto fork = pieces;
    fork.push_back(street({0, 0}, {0, 20}, 2));
    auto banks = ground;
    banks.push_back(street({0, 20}, {0, 35}));
    const auto joined = streetBridges(fork, banks, [&](Point p) { return p.z > 10 ? 6.f : height(p); });
    require(joined.size() == 3 && joined[0].y1 == 5.f && joined[1].y0 == 5.f && joined[2].y0 == 5.f,
            "all three branches of a raised intersection meet above the trench");
    ground.insert(ground.end(), connected.begin(), connected.end());
    Graph graph;
    graph.build(ground);
    const auto m = graph.locate({-3, 0}, 5, {1, 0}, 4.5f, false);
    require(m && graph.roads[m.step.edge].elevation > 0, "a bridge is part of the street graph");
    const auto& deck = graph.roads[m.step.edge];
    const auto& middle = graph.nodes[deck.endNode(m.step.sign)];
    require(middle.out.size() == 2 && graph.roads[middle.out[0].edge].bridge &&
                graph.roads[middle.out[1].edge].bridge,
            "a plan crossing does not permit turning onto the street beneath the bridge");
    const auto route = graph.plan({-50, 0}, {1, 0}, {50, 0}, 4);
    require(!route.empty() && route.length() > 90 && route.length() < 110,
            "routing crosses a raised street from bank to bank");
}
void checkRoadHorizon() {
    const auto origin = Tile::at({});
    for (Point p : {Point{}, origin.point(.001, .001), origin.point(.999, .999), origin.point(.5, .5)}) {
        const auto ring = outerRoadTiles(p);
        const auto middle = Tile::at(p);
        std::set<string> tiles;
        for (int x = -1; x <= 1; ++x)
            for (int y = -1; y <= 1; ++y)
                tiles.insert(middle.offset(x, y).key());
        for (const auto& tile : ring)
            require(tiles.insert(tile.key()).second, "no duplicate downloads in the outer ring");
        for (int i = 0; i < 360; ++i) {
            const auto edge = Tile::at(p + heading(i * rad) * roadHorizon);
            require(tiles.contains(edge.key()), "the driving horizon is independent of tile boundaries");
        }
    }
}
void checkRouteChoice() {
    auto street = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 4;
        r.backward = 0;
        r.limit = 40;
        return r;
    };
    auto avenue = street({0, 0}, {0, 200});
    avenue.width = 34;
    avenue.median = 5;
    avenue.forward = avenue.backward = 3;
    const auto car = avenue.lanePoint(1, 25);
    const Point south{0, 1};
    Graph g;
    auto nearby = street({car.x + 2, 0}, {car.x + 2, 30});
    auto upper = street({car.x, 0}, {car.x, 48});
    upper.y0 = upper.y1 = 7;
    upper.deck = true;
    g.build({avenue, nearby, upper});
    auto route = g.plan(car, south, avenue.lanePoint(1, 170));
    require(route.length() > 140 && route.steps.front() == Step{0, 1} && route.path.front() == car,
            "refreshing the graph finds the current lane under a flyover and beside a service road");
    require(g.follow(car, south, 115).length() > 114, "lane following also stays on the avenue");
    require(g.follow(car, south, 115, 7).length() < 25, "the flyover stays separate at its own height");

    auto trench = street({0, 0}, {0, 60});
    trench.deck = trench.underground = true;
    trench.width = 9;
    auto frontage = street({3, 0}, {3, 100});
    frontage.y0 = frontage.y1 = .4f;
    g.build({frontage, trench});
    const Point beside{3, 15};
    const auto supported = g.locate(beside, 8, south, 0, false, 1);
    const auto onStreet = g.locate(beside, 8, south, .4f, false, 0);
    const auto pastEnd = g.locate({3, 61}, 8, south, 0, false, 1);
    require(supported && g.roads[supported.step.edge].deck && onStreet && !g.roads[onStreet.step.edge].deck,
            "parallel streets cannot steal a car while both levels still support the wheels");
    require(pastEnd && !g.roads[pastEnd.step.edge].deck, "the previous level no longer wins after its end");
    const auto retained = g.follow(beside, south, 75, 0, false, 1);
    require(!retained.empty() && g.roads[retained.steps.front().edge].deck && retained.length() < 50,
            "replanning at an open cut starts on the same level as the car");

    g.build({street({0, 0}, {0, 140}), street({0, 140}, {240, 140}), street({240, 140}, {240, 80}),
             street({240, 80}, {8, 80})});
    route = g.plan({0, 10}, south, {8, 80});
    require(route.length() == 70 && route.steps.size() == 1, "an eight metre walk beats a 600 m detour");
    route = g.plan({0, 10}, south, {40, 80});
    require(route.length() > 500 && distance(route.path.back(), {40, 80}) < .1f,
            "a distant parallel street still needs the detour");
    require(g.plan({0, 10}, -south, {0, 90}).empty(), "a one-way route cannot start in reverse");

    g.build({street({0, 0}, {0, 200}), street({0, 200}, {220, 200}), street({220, 200}, {220, 216}),
             street({220, 216}, {0, 216})});
    const auto partial = g.plan({0, 10}, south, {0, 1200});
    require(partial.steps.size() == 1 && partial.length() == 190,
            "an incomplete survey avoids a 456 m diversion for 16 m of apparent progress");
    const auto final = g.plan({0, 10}, south, {0, 365});
    require(final.steps.size() == 4 && distance(final.path.back(), {0, 365}) < 150,
            "the same diversion is useful once the final approach is in reach");
}
void checkThroughRoads() {
    auto oneWay = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 4;
        r.backward = 0;
        r.limit = 30;
        return r;
    };
    Graph g;
    g.build({oneWay({-40, 0}, {0, 0}), oneWay({0, 0}, {20, 0}), oneWay({20, 0}, {50, 0}),
             oneWay({0, 0}, {0, 40}), oneWay({0, 40}, {-40, 40}), oneWay({-40, 40}, {-40, 0})});
    const auto ambient = g.follow({-30, 0}, {1, 0}, 350, 0, true);
    require(ambient.length() > 275, "ambient traffic keeps circulating past a multi-edge cul-de-sac");
    for (const auto& p : ambient.path)
        require(p.x < 1, "through traffic turns before entering a dead end");
    require(g.follow({10, 0}, {1, 0}, 50, 0, true).empty(), "no ambient spawn in a dead end");
    require(g.follow({10, 0}, {1, 0}, 50).length() > 35, "a destination may still be on a dead end");
}
void checkFrontWidth() {
    const Point forward{0, 1};
    Traffic::Driver agent;
    const auto sedan = agent.dimensions();
    require(sedan.widthBeyond(forward, forward) == 0 && sedan.widthBeyond(-forward, forward) == 0 &&
                std::abs(sedan.widthBeyond({1, 0}, forward) - (sedan.halfLength - .95f)) < 1e-5f,
            "a parallel car adds no width in either direction and a crossing car shows its length");
    agent.pose.model = "truck10t";
    const auto truck = agent.dimensions();
    require(truck.halfLength == 6 && truck.halfWidth == 1.245f,
            "a large truck uses its full length allowance and its model width");
    agent.pose.model = "bus";
    const auto bus = agent.dimensions();
    const float angle = 6 * rad;
    require(std::abs(bus.widthBeyond(forward, forward) - .295f) < 1e-5f &&
                std::abs(bus.widthBeyond(heading(angle), forward) -
                         (5.25f * std::sin(angle) + 1.245f * std::cos(angle) - .95f)) < 1e-5f,
            "the rear corner of a bus six degrees off the lane reaches into the path");
    // Match the four departures in frontBodyWidth.test.ts, using the native
    // longitudinal controller and the contact check at every physics tick.
    const auto depart = [&](float across, float yaw, float kmh, bool lead) {
        Traffic traffic;
        auto& other = traffic.cars.emplace_back();
        other.pose.model = "bus";
        other.pose.p = {across, 12};
        other.pose.yaw = yaw;
        other.speed = kmh / 3.6f;
        Driver self;
        float peak = 0;
        bool picked = false;
        constexpr float dt = 1.f / 120;
        for (int tick = 0; tick < 1800; ++tick) {
            const float limit = traffic.safeSpeed(self.car, self.speed, 2.16f);
            picked |= limit < 99;
            self.follow(std::min(13.f, limit), 0, dt, 0);
            peak = std::max(peak, self.speed);
            other.pose.p += heading(yaw) * (dt * other.speed);
            require(!traffic.collision(self.car), "a departure behind a bus never crosses its body");
        }
        require(picked == lead, "the moving bus constrains speed only as it enters our path");
        require(lead ? self.car.p.z > 20 : peak * 3.6f > 40,
                "following continues while a separated adjacent lane permits passing");
    };
    depart(1.95f, 0, 10.5f, true);
    depart(2.1f, angle, 3, true);
    depart(-2.1f, -angle, 3, true);
    depart(3.25f, 0, 10.5f, false);

    Traffic queued;
    auto& other = queued.cars.emplace_back();
    other.pose.model = "bus";
    other.parked = true;
    other.pose.p = {2.1f, 7.3f};
    const Pose car;
    require(queued.collision(car) && queued.safeSpeed(car, 0, 2.16f) == 0,
            "the squared-off rear of a stopped bus cannot disappear between contact samples");
    other.pose.p.x = 2.18f;
    require(!queued.collision(car), "a narrow but positive side clearance stays clear");
    // At a curved merge a car that has almost stopped stays off the current
    // heading. Its observed pose still covers the driver's path beyond the bend.
    other.pose.model = "traffic";
    other.parked = false;
    other.pose.p = {4, 10};
    other.pose.yaw = -.65f;
    other.guide.route.append({16, 10});
    other.guide.route.append({24, 16});
    Guidance bend;
    bend.route.append({0, 0});
    bend.route.append({0, 3});
    bend.route.append({4, 12});
    bend.route.append({5, 26});
    for (const float speed : {0.f, .12f}) {
        other.speed = speed;
        require(queued.safeSpeed(car, 7, 2.16f) > 50 && queued.safeSpeed(car, 7, 2.16f, nullptr, &bend) < 7,
                "observed stopped and creeping vehicles remain visible around the bend");
    }
    other.pose.p = {0, 7};
    other.pose.height = 5;
    require(!queued.collision(car) && queued.safeSpeed(car, 5, 2.16f) > 50,
            "vehicles on separate decks do not impose a speed limit even when their footprints overlap");
}
void checkOpposingTraffic(const City& city) {
    Traffic traffic;
    traffic.replenish = 60;
    traffic.cars.resize(2);
    auto& turning = traffic.cars[0];
    auto& through = traffic.cars[1];
    const auto drive = [&](Traffic::Driver& driver, int id, float speed, const vector<Point>& path) {
        driver.id = id;
        driver.speed = speed;
        for (auto p : path)
            driver.guide.route.append(p);
        driver.pose.p = path.front();
        driver.pose.yaw = yawOf(driver.guide.direction());
    };
    drive(turning, 3, 6, {{3.4f, 0}, {3.4f, 6}, {2.7f, 10}, {1.5f, 14}, {-.6f, 17}, {-5, 20}, {-40, 20}});
    drive(through, 8, 10, {{0, 32}, {0, -40}});
    const auto safe = [&](const Traffic::Driver& driver) {
        return traffic.safeSpeed(driver.pose, driver.speed, driver.dimensions().halfLength, &driver);
    };
    require(safe(turning) < 10 && safe(through) > 50,
            "a right turn waits for oncoming traffic before the headings intersect");
    through.pose.height = 5;
    require(safe(turning) > 50, "a projected turn ignores vehicles above the intersection");
    through.pose.height = 0;
    Pose observer;
    observer.p = {100, 80};
    for (int tick = 0; tick < 120 * 9; ++tick) {
        traffic.tick(city, {observer, 0}, tick / 120.f, 1.f / 120);
        const auto a = heading(turning.pose.yaw), b = heading(through.pose.yaw);
        const auto apart = [&](Point axis) {
            const auto space = turning.dimensions().reach(a, axis) + through.dimensions().reach(b, axis);
            return std::abs(dot(turning.pose.p - through.pose.p, axis)) >= space;
        };
        require(apart(a) || apart(b) || apart(left(a)) || apart(left(b)),
                "neither body crosses the other's footprint during the turn");
    }
    require(turning.pose.p.x < -8 && through.pose.p.z < -8, "both vehicles clear the crossing");
}
void checkOpposingTurns(const City& city) {
    Traffic traffic;
    traffic.replenish = 120;
    Guidance guide;
    guide.route.append({0, 0});
    guide.route.append({45, 0});
    Pose player;
    player.yaw = yawOf({1, 0});
    auto& car = traffic.cars.emplace_back();
    car.id = 47;
    car.pose.p = {14, 3};
    car.pose.yaw = yawOf({-22, -14});
    car.guide.route.append(car.pose.p);
    car.guide.route.append({-8, -11});
    const auto safe = [&](float speed = 7) {
        return traffic.safeSpeed(player, speed, 2.16f, nullptr, &guide);
    };
    require(safe() < 7 && !traffic.collision(player),
            "a stationary driver on the opposite arc is visible before we enter their path");
    car.pose.height = 5;
    require(safe() > 50, "separate bridges with intersecting paths do not force a stop");
    car.pose.height = 0;
    player.p = {3, 0};
    guide.along = 3;
    require(safe(0) < .1f && !traffic.collision(player),
            "the player waits outside the arc even while both cars are stopped");
    traffic.tick(city, {player, 0}, 0, 1.f / 30, &guide);
    require(car.speed > 0, "the car with priority can leave the shared area");
    car.pose.p = {5, .5f};
    car.pose.height = 0;
    const auto hit = traffic.collision(player);
    require(hit && hit->id == car.id && !hit->person && hit->position == car.pose.p,
            "the contact log identifies the same vehicle as inspection");
}
void checkLinkParsing() {
    const auto ok = [](std::string_view url) {
        const auto r = parseLink(url);
        if (!r.link)
            throw std::runtime_error("link refused: " + string(url) + " (" + r.error + ")");
        return *r.link;
    };
    const auto refused = [](std::string_view url) { return parseLink(url).error; };
    const auto open = ok("tokyo-open-drive://");
    require(open.kind == Link::Kind::Open && !open.at && open.query.empty(),
            "a bare link only opens the app");
    require(ok("Tokyo-Open-Drive://open/").kind == Link::Kind::Open, "scheme and action ignore case");
    const auto start = ok("tokyo-open-drive://start?lat=35.6717&lon=139.765&name=%E9%8A%80%E5%BA%A7");
    require(start.kind == Link::Kind::Start && start.at && std::abs(start.at->lat - 35.6717) < 1e-9 &&
                std::abs(start.at->lon - 139.765) < 1e-9 && start.name == "銀座",
            "start at a lat/lon with a percent-encoded name");
    const auto web = ok("tokyo-open-drive://?start=35.6717,139.765&seed=4&poles=off");
    require(web.kind == Link::Kind::Start && web.at && web.at->lon == 139.765,
            "the Web edition's ?start= share link works with the host swapped, other keys ignored");
    require(ok("tokyo-open-drive://start?at=35.68,139.76").at->lat == 35.68, "at=lat,lon");
    const auto route = ok("tokyo-open-drive://route?q=%E6%9D%B1%E4%BA%AC+%E9%A7%85&time=night&weather=rain");
    require(route.kind == Link::Kind::Route && route.query == "東京 駅" && route.moment == 3 &&
                route.weather == 2,
            "route by search with time and weather");
    require(ok("tokyo-open-drive://open?time=now").moment == 4, "time alone just changes the clock");
    require(ok("tokyo-open-drive://open?q=銀座").kind == Link::Kind::Start, "a place on open means start");
    require(refused("https://example.com/?start=35.68,139.76") == "scheme", "other schemes");
    require(refused("tokyo-open-drive://capture?path=/tmp/x") == "action", "unknown actions are refused");
    require(refused("tokyo-open-drive://start") == "no_place", "start needs a place");
    require(refused("tokyo-open-drive://start?lat=35.68") == "half_position", "lat needs lon");
    require(refused("tokyo-open-drive://start?lat=35.68&lon=139.76&q=x") == "two_places", "one place only");
    require(refused("tokyo-open-drive://route?start=35.68,139.76") == "start_in_route",
            "start is not a route");
    require(refused("tokyo-open-drive://start?at=48.85,2.35") == "position", "far from Tokyo");
    require(refused("tokyo-open-drive://start?at=nan,139.7") == "position" &&
                refused("tokyo-open-drive://start?at=1e400,139.7") == "position" &&
                refused("tokyo-open-drive://start?at=%2035.68,139.76") == "position",
            "only plain finite numbers");
    require(refused("tokyo-open-drive://start?q=%E9%8A") == "query", "broken UTF-8");
    require(refused("tokyo-open-drive://start?q=a%0Ab") == "query", "control characters");
    require(refused("tokyo-open-drive://start?q=%ZZ") == "bad_escape", "bad escapes");
    require(refused("tokyo-open-drive://route?q=x&time=noon") == "time", "unknown time");
    require(refused("tokyo-open-drive://start?q=" + string(linkMaxBytes, 'a')) == "too_long", "long links");
}
void checkClock() {
    require(parseDate("2026-06-15") == fixedDate && parseDate("2028-02-29") == Date{2028, 2, 29},
            "a day written YYYY-MM-DD reads as that day, leap days included");
    for (const auto* text :
         {"2026-02-29", "2026-02-30", "2026-13-01", "2026-6-15", "2026-06-15T00", "abcd-ef-gh"})
        require(!parseDate(text), "a day that is not in the calendar or not written YYYY-MM-DD is refused");
    require(formatDate({2027, 1, 5}) == "2027-01-05", "dates are written back zero-padded");
    require(weekdayOf(fixedDate) == 1 && weekdayOf({2026, 12, 19}) == 6 && weekdayOf({2026, 12, 25}) == 5,
            "weekdays count from Sunday 0, and the fixed API day is a Monday");
    require(addDays({2026, 12, 31}, 1) == Date{2027, 1, 1} &&
                addDays({2028, 2, 28}, 1) == Date{2028, 2, 29} &&
                addDays(fixedDate, -15) == Date{2026, 5, 31},
            "adding days crosses months, years and leap days");
    require(onWeekday(fixedDate, 0) == Date{2026, 6, 14} && onWeekday(fixedDate, 6) == Date{2026, 6, 20} &&
                onWeekday(fixedDate, 1) == fixedDate,
            "a weekday alone picks that day of the same Sunday-to-Saturday week");
    const std::time_t midnight = 1781449200; // 2026-06-14T15:00:00Z
    require(tokyoDate(midnight) == fixedDate && tokyoDate(midnight - 1) == Date{2026, 6, 14} &&
                tokyoHour(midnight) == 0 && tokyoHour(midnight + 5400) == 1.5f,
            "the desktop's day and hour are Japan's, which turn at 15:00 UTC");
    require(momentOf(fixedDate, 24).hour == 0 && momentOf(fixedDate, -1).hour == 23 &&
                momentOf(fixedDate, 23.9999f).minutes() == 1439 &&
                momentOf(fixedDate, 18.2f).minutes() == 1092,
            "an hour wraps into the day and its minute stays inside the regulation windows");

    const auto near = [](float a, float b) { return std::abs(a - b) < .01f; };
    require(daylightAt(13).day == 1 && daylightAt(13).lowSun == 0 && daylightAt(21.25f).day == 0 &&
                near(daylightAt(7).lowSun, .34f) && near(daylightAt(17.45f).lowSun, .634f),
            "the four presets keep the light they were tuned with");
    for (int quarter = 0; quarter < 96; ++quarter) {
        const float h = quarter * .25f;
        const auto a = daylightAt(h), b = daylightAt(h + .25f);
        const float turn = std::acos(clamp(simd_dot(a.sun, b.sun), -1.f, 1.f)) / float(rad);
        require(std::abs(a.day - b.day) <= .3f && std::abs(a.lowSun - b.lowSun) <= .35f && turn < 15,
                "daylight, the low sun and the sun's direction change smoothly at any hour, never jumping");
    }
    require(std::abs(daylightAt(24).day - daylightAt(0).day) < 1e-4f &&
                simd_distance(daylightAt(24).sun, daylightAt(0).sun) < 1e-4f,
            "the sky at 24:00 is the sky at 0:00");
    require(lampsLit(3, 0) && lampsLit(18.2f, 0) && !lampsLit(13, 0) && !lampsLit(17.45f, 0) &&
                lampsLit(13, .36f),
            "lamps come on when the sun is about 1.3 degrees down, as the Web judges, or in the rain");
    require(lampsLit(5.9f, 0) && !lampsLit(5.95f, 0) && !lampsLit(18.05f, 0) && lampsLit(18.1f, 0),
            "the player's and the traffic's lamps share one edge at dawn and one at dusk");
}
// The same guarantees as the Web's tests/streetTrees.test.ts "the year" and "the species".
void checkSeasons() {
    using season::Leaf;
    namespace phenology = rules::trees::phenology;
    const auto on = [](Leaf kind, rules::trees::Day date, float look = 0) {
        return season::leavesOn(kind, season::dayOfYear(date.month, date.day), look);
    };
    // The mean over many trees: each has its own days.
    const auto mean = [&](Leaf kind, rules::trees::Day date) {
        constexpr int n = 200;
        season::Leaves sum{{0, 0, 0}, 0};
        for (int i = 0; i < n; ++i) {
            const auto leaves = on(kind, date, float(i) / n);
            sum.share += leaves.share / n;
            sum.colour += leaves.colour / float(n);
        }
        return sum;
    };
    require(season::dayOfYear(1, 1) == 0 && season::dayOfYear(12, 31) == 364 &&
                season::dayOfYear(2, 29) == season::dayOfYear(3, 1) && season::dayOfYear(fixedDate) == 165,
            "days of the year count from 1 January in a year without 29 February, which is 1 March");
    const auto yellow = mean(Leaf::ginkgo, phenology::ginkgoYellow);
    require(yellow.share > .75f && yellow.colour.x > yellow.colour.y && yellow.colour.y > yellow.colour.z * 4,
            "いちょう is yellow and in leaf on the 気象庁's 黄葉日");
    const float fallen = mean(Leaf::ginkgo, phenology::ginkgoFallen).share;
    require(fallen > .1f && fallen < .35f, "いちょう has some 80 % of its leaves down on its 落葉日");
    const auto red = mean(Leaf::red, phenology::mapleRed);
    require(red.colour.x > red.colour.y * 2, "the maples' kin are red by かえで's 紅葉日");
    require(std::abs(mean(Leaf::red, phenology::mapleFallen).share - .2f) < .05f,
            "the maples' kin have some 80 % of their leaves down on its 落葉日");
    const auto full = mean(Leaf::cherry, phenology::cherryFull);
    require(mean(Leaf::cherry, phenology::cherryOpens).share < .4f && full.share > .75f &&
                full.colour.x > .6f && full.colour.z > .5f,
            "the cherries are hardly in flower on the 開花日 and in full pink flower on the 満開日");
    const auto june = mean(Leaf::cherry, {6, 15});
    require(june.colour.y > june.colour.x, "the cherries are green in June");
    for (const auto kind : {Leaf::ginkgo, Leaf::zelkova, Leaf::plane, Leaf::red, Leaf::yellow, Leaf::dogwood,
                            Leaf::cherry, Leaf::magnolia, Leaf::crape, Leaf::willow})
        require(mean(kind, {1, 25}).share == 0, "every deciduous kind is bare in late January");
    for (const auto kind : {Leaf::evergreen, Leaf::camphor, Leaf::conifer})
        for (int month = 1; month <= 12; ++month)
            require(mean(kind, {month, 15}).share > .8f, "the evergreen kinds are in leaf all year");
    for (const auto kind : {Leaf::ginkgo, Leaf::plane, Leaf::evergreen, Leaf::cherry})
        for (int day = 0; day < rules::trees::year; ++day) {
            const auto a = season::leavesOn(kind, float(day), .4f);
            const auto b = season::leavesOn(kind, float((day + 1) % rules::trees::year), .4f);
            require(std::abs(a.share - b.share) < .15f,
                    "the leaves go from day to day and over the new year without a jump");
        }
    std::set<float> shares;
    for (const float look : {.1f, .3f, .5f, .7f, .9f})
        shares.insert(on(Leaf::ginkgo, {11, 30}, look).share);
    require(shares.size() > 2 && rules::trees::ownDays <= 7 &&
                on(Leaf::ginkgo, {11, 30}, .3f).share == on(Leaf::ginkgo, {11, 30}, .3f).share,
            "each tree turns on its own days, a few apart at most, and the same again for the same tree");
    require(season::hexOf(season::linearOf(0xe8b51e)) == "#e8b51e" && season::hexOf({0, 0, 0}) == "#000000",
            "a colour read as the Web's setHex is written back as its getHexString");
}
void checkTreeKinds(const Catalog& catalog) {
    using season::Form;
    using season::Leaf;
    const auto of = [](const char* name) { return season::treeKindOf(name).kind; };
    const auto leafOf = [&](const char* name) { return of(name).value_or(season::TreeKind{}).leaf; };
    require(of("イチョウ") == season::TreeKind{Form::cone, Leaf::ginkgo} &&
                of("ケヤキ") == season::TreeKind{Form::vase, Leaf::zelkova} &&
                of("ハナミズキ") == season::TreeKind{Form::small, Leaf::dogwood} &&
                leafOf("サクラ") == Leaf::cherry &&
                of("シダレザクラ") == season::TreeKind{Form::weeping, Leaf::cherry},
            "the usual street trees read for what they are, as the surveyors spell them");
    require(leafOf("常緑ヤマボウシ") == Leaf::evergreen && leafOf("ナツツバキ") == Leaf::yellow &&
                leafOf("ツバキ") == Leaf::evergreen && leafOf("シデコブシ") == Leaf::magnolia &&
                leafOf("モミジバフウウ") == Leaf::red && leafOf("シラカシ") == Leaf::evergreen,
            "a name that holds another species' name reads as its own row, the first that matches");
    const auto palm = season::treeKindOf("シュロ");
    const auto stranger = season::treeKindOf("見たことのない木");
    require(!palm.kind && palm.known && !stranger.known && stranger.kind &&
                stranger.kind->leaf == rules::trees::otherLeaf &&
                stranger.kind->form == rules::trees::otherForm,
            "a palm has no model, and a species without a row takes the table's OTHER");
    const auto meta = readJson(catalog.root / "data/trees/meta.json").at("species");
    require(!meta.empty() && catalog.treeKinds.size() == meta.size(),
            "every species of the bundled survey has its kind, by its number in the tiles");
    for (size_t i = 0; i < meta.size(); ++i)
        require(catalog.treeKinds[i] == season::treeKindOf(meta[i].get<string>()).kind,
                "the catalog keeps each species' kind as the table gives it");
    double total = 0;
    for (const auto& added : rules::trees::addedSpecies)
        total += added.weight;
    require(season::addedKind(0) == of(rules::trees::addedSpecies[0].species) &&
                season::addedKind(.9999f) == of(std::rbegin(rules::trees::addedSpecies)->species) &&
                season::addedKind(float(rules::trees::addedSpecies[0].weight / total) + 1e-4f) ==
                    of(rules::trees::addedSpecies[1].species),
            "an added row's species is drawn by the survey's weights, in the table's order");
    const auto scale = [](Form form, float height, float spread) {
        const auto [across, up] = season::treeScale(form, height, spread);
        return std::pair{across, up};
    };
    require(scale(Form::cone, 10, 3.6f) == std::pair{1.f, 1.f} &&
                scale(Form::vase, 6, 3.5f) == std::pair{.5f, .5f} &&
                scale(Form::cone, 10, 50) == std::pair{float(rules::trees::stretchMost), 1.f} &&
                scale(Form::cone, 10, .1f) == std::pair{float(rules::trees::stretchLeast), 1.f},
            "a crown is scaled up by the tree's height and across by its spread, within STRETCH of up");
    require(season::treeNode(Form::cone, 0) == "Cone0" && season::treeNode(Form::weeping, 2) == "Weeping2",
            "a crown's model is named as the Web's treeNode names the glb's nodes");
    // The Web's textSeed of the same texts (node, streetTreePlan.ts's formula), a surrogate pair too.
    const auto near = [](double a, double b) { return std::abs(a - b) < 1e-12; };
    require(near(season::textSeed("local:17461,5466:species"), 0.66158804600127041) &&
                near(season::textSeed("national:17457,5467:species"), 0.35444066138006747) &&
                near(season::textSeed("晴海通り:species"), 0.70920340390875936) &&
                near(season::textSeed("𠮷野:species"), 0.63941815099678934),
            "a street's key hashes to the Web's number, Japanese and past the basic plane included");
    const auto station = project(139.7671, 35.6812);
    require(season::addedStreet(station, 3) == "local:17471,5489" &&
                season::addedStreet(station, 0) == "national:17471,5489" &&
                season::addedStreet(station, 1) == "prefectural:17471,5489",
            "an unnamed street is keyed by its GSI kind and the Web's neighbourhood cell");
}
void checkGameClock(const Catalog& catalog, City& city) {
    Game game(catalog, city);
    const auto start = game.moment();
    require(start.date == fixedDate && start.weekday == 1 && start.hour == 13 && start.minutes() == 780,
            "a new game plays the 昼 preset of Monday 2026-06-15 unless the desktop sets today");
    require(game.frame().day == 165,
            "a new game's frame carries the fixed day, 15 June, to the street trees");
    game.prefs.clock = 3;
    require(game.moment().hour == 3 && game.moment().minutes() == 180,
            "an hour set through the API is the clock");
    game.prefs.clock = 24;
    require(game.moment().hour == 0 && game.moment().date == fixedDate, "24:00 is midnight of the same day");
    game.action(Action::Time);
    require(!game.prefs.clock && game.prefs.moment == 2 && game.moment().hour == 17.45f,
            "choosing a preset drops the set hour");
    game.firstDay = {2026, 12, 31};
    game.action(Action::NextDay);
    require(game.days == 0 && game.screen == Screen::DayEnd, "1 日の終わり comes before the date moves on");
    game.action(Action::NextDay);
    const auto next = game.moment();
    require(game.days == 1 && next.date == Date{2027, 1, 1} && next.weekday == 5 && next.hour == 17.45f,
            "ending the day moves to the next date, across the year, and keeps the chosen hour");
    require(game.frame().day == 0, "the frame's day of the year follows the game's date");
    require(City(catalog, {}, {}, 780, 0).dayOff && !City(catalog, {}, {}, 780, 1).dayOff,
            "the weekday the moment passes decides the city's day off");
}
void checkClockApi(const Catalog& catalog) {
    Automation app(catalog, {});
    const auto send = [&](const char* line) { return app.process(line); };
    const auto now = [](const Json& r) { return r.at("state"); };
    const auto first = send(R"({"op":"state"})");
    require(now(first).at("date") == "2026-06-15" && now(first).at("weekday") == 1 &&
                now(first).at("hour") == 13,
            "the API plays Monday 2026-06-15 at 13:00 unless told otherwise");
    const auto night = send(R"({"op":"configure","hour":3})");
    require(night.at("ok") == true && now(night).at("hour") == 3 && now(night).at("date") == "2026-06-15" &&
                now(night).at("driver").at("headlights") == true,
            "configure hour sets any hour of the same day, and the lamps follow it");
    const auto dusk = send(R"({"op":"configure","time":"dusk"})");
    require(now(dusk).at("hour") == 17.45, "a preset after an hour wins");
    const auto late = send(R"({"op":"configure","hour":18.2})");
    require(now(late).at("hour") == 18.2, "an hour after a preset wins");
    const auto both = send(R"({"op":"configure","time":"day","hour":9})");
    require(both.at("ok") == false && both.at("error").at("code") == "invalid_value" &&
                now(both).at("hour") == 18.2,
            "time and hour in one request are refused and change nothing");
    const auto midnight = send(R"({"op":"configure","hour":24})");
    require(now(midnight).at("hour") == 0 && now(midnight).at("date") == "2026-06-15",
            "24 is midnight of the same day");
    const auto christmas = send(R"({"op":"configure","date":"2026-12-25"})");
    require(now(christmas).at("date") == "2026-12-25" && now(christmas).at("weekday") == 5,
            "the weekday follows the configured date");
    const auto saturday = send(R"({"op":"configure","weekday":6})");
    require(now(saturday).at("date") == "2026-12-26" && now(saturday).at("weekday") == 6,
            "a weekday alone moves the day within its week, so date and weekday never disagree");
    const auto missing = send(R"({"op":"configure","date":"2026-02-30"})");
    require(missing.at("ok") == false && missing.at("error").at("code") == "invalid_value" &&
                now(missing).at("date") == "2026-12-26",
            "a day that is not in the calendar is refused and changes nothing");
    const auto dated = send(R"({"op":"configure","date":"2026-06-15","weekday":3})");
    require(dated.at("ok") == true && now(dated).at("date") == "2026-06-15" && now(dated).at("weekday") == 1,
            "beside a date the weekday comes from the date, whatever weekday says");
    const auto shape = send(R"({"op":"configure","date":"2026-6-15"})");
    require(shape.at("ok") == false && shape.at("error").at("code") == "invalid_request",
            "the schema asks for YYYY-MM-DD");
    send(R"({"op":"configure","date":"2026-12-31","hour":9.5})");
    const auto dayEnd = send(R"({"op":"action","name":"newDay"})");
    require(now(dayEnd).at("screen") == "dayEnd" && now(dayEnd).at("date") == "2026-12-31",
            "newDay first shows 1 日の終わり on the same date");
    const auto next = send(R"({"op":"action","name":"newDay"})");
    require(next.at("ok") == true && now(next).at("date") == "2027-01-01" && now(next).at("weekday") == 5 &&
                now(next).at("hour") == 9.5,
            "ending the day through the API moves to the next date across the year");
}
// One day of a JMA tide table as the Web's tests/water.test.ts writes it: 24 heights of 3 columns,
// the year, month and day of 2 columns, the station, then 14 high and low waters of 4.
string tideLine(int yy, int mm, int dd, const std::array<int, 24>& cm) {
    string line;
    char cell[8];
    for (const int v : cm) {
        std::snprintf(cell, sizeof cell, "%3d", v);
        line += cell;
    }
    std::snprintf(cell, sizeof cell, "%2d%2d%2d", yy, mm, dd);
    line += cell;
    line += "TK";
    for (int i = 0; i < 14; ++i)
        line += "9999";
    return line;
}
string tideText(int days, int yy = 26, std::function<int(int, int)> height = {}) {
    string text;
    for (int d = 0; d < days; ++d) {
        std::array<int, 24> cm{};
        for (int h = 0; h < 24; ++h)
            cm[h] = height ? height(d, h) : 100 + h;
        text += tideLine(yy, 1, 1 + d % 28, cm) + "\n";
    }
    return text;
}
void checkTide() {
    using namespace tide;
    require(std::abs(DATUM - -1.141f) < 1e-6f && std::abs(AMPLITUDE - .911f) < 1e-5f,
            "the datum and the spring high water above the mean come from tide.ts");
    require(tableUrl(2026) == "https://www.data.jma.go.jp/kaiyou/data/db/tide/suisan/txt/2026/TK.txt",
            "a year's table is fetched from tide.ts's URL with that year in it");
    const auto table = parseTable(tideText(365));
    require(table && table->year == 2026 && table->hourly.size() == 365 * 24 &&
                std::abs(table->hourly[5] - (1.05f + DATUM)) < 1e-5f,
            "a year of lines reads as T.P. metres per hour, cm above the datum, and the year");
    require(parseTable(tideText(366, 28)) && parseTable(tideText(366, 28))->hourly.size() == 366 * 24,
            "a leap year's 366 days are all read");
    require(!parseTable(tideText(364)), "fewer than 365 days is not a year's table");
    string shortLines;
    for (int d = 0; d < 365; ++d)
        shortLines += tideText(1).substr(0, 79) + "\n";
    require(!parseTable(shortLines), "lines shorter than a day's 80 columns are not days");
    auto letters = tideText(365);
    const size_t lineBytes = tideText(1).size();
    letters[lineBytes * 2 + 10] = 'x';
    require(!parseTable(letters), "a column that is not a number refuses the table");
    auto blank = tideText(365);
    blank.replace(3, 3, "   ");
    require(!parseTable(blank), "a blank column is a hole in the table, not a height at the datum");
    const auto signs = parseTable(tideText(365, 26, [](int, int h) { return h == 0 ? -5 : 100; }));
    require(signs && std::abs(signs->hourly[0] - (-.05f + DATUM)) < 1e-5f,
            "a height below the datum reads with its sign, as Number() reads it");
    const auto empty = readTable("", 2026);
    const auto other = readTable(tideText(365, 27), 2026);
    const auto broken = readTable("not a table", 2026);
    const auto good = readTable(tideText(365), 2026);
    require(std::get_if<string>(&empty) && std::get<string>(empty) == "not published" &&
                std::get_if<string>(&other) && std::get<string>(other) == "table of 2027" &&
                std::get_if<string>(&broken) && std::get<string>(broken) == "unreadable table" &&
                std::get_if<Table>(&good),
            "a 404's empty body, another year's table and unreadable text are failures with a reason");
    // 2026-01-01 00:30 JST is 2025-12-31 15:30 UTC.
    require(hourOfYear(std::time_t(1767195000)) == HourOfYear{2026, .5},
            "the hours of the year are counted from 1 January 00:00 in Japan");
    require(hourOfYear(momentOf({2026, 3, 1}, 6.5f)) == HourOfYear{2026, (31 + 28) * 24 + 6.5},
            "the game's moment is already the day and hour in Japan");
    Tides tides;
    require(tides.at({2026, 100}) == 0 && tides.wanted(2026) == 2026 && !tides.has(2026),
            "without the year's table the tide is the mean, and that year is wanted");
    tides.set(2025, std::nullopt);
    require(tides.at({2025, 100}) == 0 && !tides.wanted(2025) && !tides.has(2025),
            "a year that failed stays at the mean and is not asked for again");
    const int hoursInYear = 365 * 24;
    Table ramp{2026, {}};
    for (int i = 0; i < hoursInYear; ++i)
        ramp.hourly.push_back(float(i % 2));
    tides.set(2026, std::move(ramp));
    require(!tides.wanted(2026) && tides.has(2026), "a loaded year is not asked for again");
    require(std::abs(tides.at({2026, 2.25}) - (.25f - rules::TK_MEAN)) < 1e-5f &&
                std::abs(tides.at({2026, 3.25}) - (.75f - rules::TK_MEAN)) < 1e-5f,
            "between two hours the tide is their linear blend, above the mean level");
    require(std::abs(tides.at({2026, hoursInYear - .5}) - (1 - rules::TK_MEAN)) < 1e-5f &&
                std::abs(tides.at({2026, hoursInYear + 30.}) - (1 - rules::TK_MEAN)) < 1e-5f &&
                std::abs(tides.at({2026, -3.}) - (0 - rules::TK_MEAN)) < 1e-5f,
            "past the last hour the tide holds the final sample and never reads outside the table");
}
void checkGameTide(const Catalog& catalog, City& city) {
    Game game(catalog, city);
    require(game.tideNow() == 0 && game.frame().tide == 0,
            "without a table or a set tide the water is at the mean level");
    const auto year = game.moment().date.year;
    tide::Table flood{year, vector<float>(366 * 24, rules::TK_MEAN + .5f)};
    Live live;
    live.tideYear = year;
    live.tide = std::move(flood);
    game.setLive(std::move(live));
    require(std::abs(game.tideNow() - .5f) < 1e-5f && !game.tides.wanted(year),
            "the desktop's fetched table gives the tide at the game's moment and is kept");
    game.tideOverride = .9f;
    require(game.tideNow() == .9f && game.frame().tide == .9f, "a set tide is the frame's tide");
}
void checkTideApi(const Catalog& catalog) {
    Automation app(catalog, {});
    const auto send = [&](const char* line) { return app.process(line); };
    const auto water = [](const Json& r) { return r.at("state").at("water"); };
    const auto first = send(R"({"op":"state"})");
    require(water(first).at("tideM") == 0 && water(first).at("source") == "mean",
            "the API never downloads the tide table, so its water is at the mean level");
    const auto high = send(R"({"op":"configure","tideM":0.9})");
    require(high.at("ok") == true && water(high).at("tideM") == .9 && water(high).at("source") == "fixed",
            "configure tideM holds the tide");
    const auto beyond = send(R"({"op":"configure","tideM":2})");
    require(beyond.at("ok") == false && beyond.at("error").at("code") == "invalid_request" &&
                water(beyond).at("tideM") == .9,
            "a tide beyond 1.5 m is refused by the schema and changes nothing");
    const auto mean = send(R"({"op":"configure","tideM":null})");
    require(water(mean).at("tideM") == 0 && water(mean).at("source") == "mean", "null hands the tide back");
    send(R"({"op":"configure","tideM":-0.6})");
    const auto again = send(R"({"op":"reset"})");
    const auto fresh = send(R"({"op":"state"})");
    require(again.at("ok") == true && water(fresh).at("tideM") == 0 && water(fresh).at("source") == "mean",
            "reset drops a set tide");
}
void checkLinks(const Catalog& catalog, City& city) {
    checkLinkParsing();
    const auto link = [](std::string_view url) { return *parseLink(url).link; };
    Game game(catalog, city);
    require(game.openLink(link("tokyo-open-drive://start?at=35.6717,139.765&name=Ginza")) == "start" &&
                game.screen == Screen::Title && game.relocation && game.relocation->name == "Ginza" &&
                distance(game.home.p, project(139.765, 35.6717)) < .01f,
            "a start link on the title moves the start and stays on the title");
    require(game.openLink(link("tokyo-open-drive://start?at=35.9,139.9")) == "outside" &&
                game.home.name == "Ginza",
            "a start outside the 23 wards is refused and keeps the last start");
    require(game.openLink(link("tokyo-open-drive://route?q=Tokyo")) == "route" && game.playing() &&
                game.mission,
            "a route link from the title starts driving and guides");
    require(game.openLink(link("tokyo-open-drive://route?q=zzzz-no-such-place")) == "no_match" &&
                game.mission,
            "an unknown place keeps the current guidance");
    game.action(Action::Pause);
    require(game.openLink(link("tokyo-open-drive://?start=35.6812,139.7671&time=night")) == "start" &&
                game.playing() && !game.mission && game.prefs.moment == 3 && game.refresh,
            "a start link while paused warps there, drops the route and sets the time");
    require(game.openLink(link("tokyo-open-drive://?start=35.6812,139.7671&weather=rain")) == "start" &&
                game.prefs.weather == 2 && game.driver.wipers == Driver::wiperLow,
            "a start link that says rain warps there with the wipers on LO, not switched off by the warp");
    require(game.openLink(link("tokyo-open-drive://?weather=clear")) == "open" && game.prefs.weather == 0 &&
                game.driver.wipers == 0,
            "a link that says clear switches the wipers off");
}
void checkSettings(const Catalog& catalog, City& city) {
    Game game(catalog, city);
    const auto file = fs::temp_directory_path() / ("tokyo-bloom-" + std::to_string(::getpid()) + ".json");
    // 光のにじみ and フロントガラスの雨粒 are rows of the 画質 now (graphics.ts's bloom and rainGlass).
    auto rowOf = [](const Game& g, const char* key) { return string(g.prefs.graphics.value(key)); };
    auto reload = [&](const Json& save) {
        std::ofstream(file) << save.dump();
        Game restored(catalog, city);
        restored.restore(file);
        return restored;
    };
    for (int i = 0; i < optics::bloomModeCount; ++i) {
        game.prefs.graphics = withItem(defaultGraphics(), "bloom", optics::bloomMode(i).name);
        game.save(file);
        Game restored(catalog, city);
        restored.restore(file);
        require(restored.prefs.bloom() == i, "each 光のにじみ setting survives drive.json");
        require(!readJson(file).contains("bloom"), "the save keeps 光のにじみ in its graphics object alone");
    }
    // A save from before the row joined the 画質 kept it at the top level, beside a graphics object
    // without it: the player's choice comes back rather than the preset's.
    const Json older = {{"version", 1},
                        {"graphics", {{"preset", "high"}, {"resolution", "1.5"}}},
                        {"bloom", "low"},
                        {"rainGlass", false}};
    const auto migrated = reload(older);
    require(rowOf(migrated, "bloom") == "low" && !migrated.prefs.rainGlass(),
            "an earlier save's 光のにじみ and フロントガラスの雨粒 come back from their old keys");
    require(migrated.prefs.graphics.preset() < 0, "and read カスタム on 高, whose rows they differ from");
    auto both = older;
    both["graphics"]["bloom"] = "off";
    both["graphics"]["rainGlass"] = "on";
    const auto inside = reload(both);
    require(rowOf(inside, "bloom") == "off" && inside.prefs.rainGlass(),
            "the graphics object's row wins over an old key left beside it");
    const auto oldest = reload(Json{{"version", 1}});
    require(oldest.prefs.graphics == defaultGraphics() && oldest.prefs.rainGlass(),
            "a save from before either setting gets the default preset's, the drops on");
    const auto lowSave = reload(Json{{"version", 1}, {"graphics", {{"preset", "low"}}}});
    require(rowOf(lowSave, "bloom") == "off" && !lowSave.prefs.rainGlass(),
            "without an old key the stored preset decides them (低: no bloom, no drops)");
    fs::remove(file);
    game.prefs.graphics = defaultGraphics();
    for (int i = 0; i < optics::bloomModeCount; ++i)
        game.action(Action::Bloom);
    require(game.prefs.graphics == defaultGraphics(), "the setting cycles through every option and back");
    game.action(Action::Bloom);
    require(rowOf(game, "bloom") == "low" && game.prefs.graphics.preset() < 0,
            "Action::Bloom steps the 画質's row, so the preset reads カスタム");
    game.prefs.graphics = defaultGraphics();
    const auto blurFile = fs::temp_directory_path() / ("tokyo-blur-" + std::to_string(::getpid()) + ".json");
    for (int i = 0; i < optics::blurModeCount; ++i) {
        game.prefs.motionBlur = i;
        game.save(blurFile);
        Game restored(catalog, city);
        restored.prefs.motionBlur = (i + 1) % optics::blurModeCount;
        restored.restore(blurFile);
        require(restored.prefs.motionBlur == i, "each ブラー setting survives drive.json");
    }
    auto blurSaved = readJson(blurFile);
    blurSaved.erase("motionBlur");
    std::ofstream(blurFile) << blurSaved.dump();
    Game olderBlur(catalog, city);
    olderBlur.prefs.motionBlur = optics::blurIndex("off");
    olderBlur.restore(blurFile);
    require(olderBlur.prefs.motionBlur == rules::optics::defaultBlur,
            "a save from before the ブラー setting gets the default");
    fs::remove(blurFile);
    game.prefs.motionBlur = rules::optics::defaultBlur;
    for (int i = 0; i < optics::blurModeCount; ++i)
        game.action(Action::Blur);
    require(game.prefs.motionBlur == rules::optics::defaultBlur,
            "the ブラー setting cycles through every option and back");
    const auto flareFile =
        fs::temp_directory_path() / ("tokyo-flare-" + std::to_string(::getpid()) + ".json");
    for (int i = 0; i < optics::flareModeCount; ++i) {
        game.prefs.lensFlare = i;
        game.save(flareFile);
        Game restored(catalog, city);
        restored.prefs.lensFlare = (i + 1) % optics::flareModeCount;
        restored.restore(flareFile);
        require(restored.prefs.lensFlare == i, "each レンズフレア setting survives drive.json");
    }
    auto flareSaved = readJson(flareFile);
    flareSaved.erase("lensFlare");
    std::ofstream(flareFile) << flareSaved.dump();
    Game olderFlare(catalog, city);
    olderFlare.prefs.lensFlare = optics::flareIndex("off");
    olderFlare.restore(flareFile);
    require(olderFlare.prefs.lensFlare == rules::optics::defaultFlare,
            "a save from before the レンズフレア setting gets the default");
    fs::remove(flareFile);
    game.prefs.lensFlare = rules::optics::defaultFlare;
    for (int i = 0; i < optics::flareModeCount; ++i)
        game.action(Action::Flare);
    require(game.prefs.lensFlare == rules::optics::defaultFlare,
            "the レンズフレア setting cycles through every option and back");
    const auto farFile = fs::temp_directory_path() / ("tokyo-far-" + std::to_string(::getpid()) + ".json");
    for (int i = 0; i < far::modeCount; ++i) {
        game.prefs.farLights = i;
        game.save(farFile);
        Game restored(catalog, city);
        restored.prefs.farLights = (i + 1) % far::modeCount;
        restored.restore(farFile);
        require(restored.prefs.farLights == i, "each 遠くの車の光 setting survives drive.json");
    }
    auto farSaved = readJson(farFile);
    farSaved.erase("farLights");
    std::ofstream(farFile) << farSaved.dump();
    Game olderFar(catalog, city);
    olderFar.prefs.farLights = far::modeIndex("off");
    olderFar.restore(farFile);
    require(olderFar.prefs.farLights == far::rule::defaultMode,
            "a save from before the 遠くの車の光 setting gets the default");
    fs::remove(farFile);
    game.prefs.farLights = far::rule::defaultMode;
    for (int i = 0; i < far::modeCount; ++i)
        game.action(Action::FarLights);
    require(game.prefs.farLights == far::rule::defaultMode,
            "the 遠くの車の光 setting cycles through every option and back");

    game.setScreen(Screen::Settings);
    Overlay ui;
    for (const auto& [width, height] : {std::pair{1920, 1080}, std::pair{1100, 860}, std::pair{2560, 1080}}) {
        ui.draw(game, width, height);
        const auto& buttons = ui.regions();
        const auto canvas = ui.canvas();
        const bool listed = std::any_of(buttons.begin(), buttons.end(), [](const Button& b) {
            return b.action == Action::Bloom || b.action == Action::RainGlass;
        });
        require(!listed, "光のにじみ and フロントガラスの雨粒 are on the 画質 screen, not twice on 設定");
        const bool blurListed = std::any_of(buttons.begin(), buttons.end(),
                                            [](const Button& b) { return b.action == Action::Blur; });
        require(blurListed, "the settings screen offers ブラー");
        const bool flareListed = std::any_of(buttons.begin(), buttons.end(),
                                             [](const Button& b) { return b.action == Action::Flare; });
        require(flareListed, "the settings screen offers レンズフレア");
        for (size_t i = 0; i < buttons.size(); ++i) {
            const auto& a = buttons[i].bounds;
            require(a.x >= 0 && a.y >= 0 && a.x + a.w <= canvas.w && a.y + a.h <= canvas.h,
                    "every settings cell fits the 860-high virtual canvas");
            for (size_t j = i + 1; j < buttons.size(); ++j) {
                const auto& b = buttons[j].bounds;
                const bool overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
                require(!overlap, "no two settings cells overlap");
            }
        }
    }
}
// The view's turn rate the blur's sideways smear reads (Game::followView).
// The far traffic's lights' plan (tests/farLights.test.ts, the same guarantees on the Mac's metres).
namespace farcheck {
namespace rule = rules::far;
constexpr Geo origin{139.75, 35.65};
// A point `east`, `north` metres from origin, as the Web's tests place it (lon, lat).
std::array<double, 2> at(double east, double north) {
    return {origin.lon + east / (rule::LON_M * std::cos(origin.lat * rad)), origin.lat + north / rule::LAT_M};
}
far::Road road(bool oneway = true, vector<double> coords = {}, vector<far::RoadSection> sections = {}) {
    if (coords.empty()) {
        const auto a = at(0, 1000), b = at(1000, 1000);
        coords = {a[0], a[1], b[0], b[1]};
    }
    if (sections.empty())
        sections = {{0, 2, 0, 0}};
    return {0, oneway, std::move(coords), std::move(sections)};
}
struct Slot {
    std::array<F3, 3> p;
    int seed = 0, slot = 0, ends = 0;
    float kind = 0;
};
struct Laid {
    vector<Slot> slots;
    far::SlotCount count;
};
// Slots relative to origin's place, so the checks read as the Web's (its frame's origin is there).
Laid lay(const vector<far::LightPath>& paths, double reach = 8000, const far::GroundAt& ground = {},
         size_t capacity = size_t(rule::MAX_SLOTS_full), Geo centre = origin) {
    vector<float> out(capacity * rule::SLOT_FLOATS);
    const auto onGround = ground ? ground : far::GroundAt([](Point) { return std::optional(0.f); });
    Laid laid{{}, far::laySlots(paths, centre, reach, onGround, out)};
    const Point o = project(origin.lon, origin.lat);
    for (int i = 0; i < laid.count.slots; ++i) {
        const float* s = out.data() + size_t(i) * rule::SLOT_FLOATS;
        Slot slot;
        for (int j = 0; j < 3; ++j)
            slot.p[size_t(j)] = F3{s[j * 3] - o.x, s[j * 3 + 1], s[j * 3 + 2] - o.z};
        slot.seed = int(s[rule::SLOT_seed]);
        slot.slot = int(s[rule::SLOT_slot]);
        slot.ends = int(s[rule::SLOT_ends]);
        slot.kind = s[rule::SLOT_kind];
        laid.slots.push_back(slot);
    }
    return laid;
}
bool near(double a, double b, double within) {
    return std::abs(a - b) <= within;
}
} // namespace farcheck

void checkFarLights(const Catalog& catalog) {
    using namespace farcheck;
    // The roads file: its version, every row, the deltas there and back, the 幹線 it is said to hold.
    const auto file = readJson(catalog.root / "data/farlights/roads.json");
    vector<far::RoadRow> rows;
    for (const auto& r : file.at("roads"))
        rows.push_back({r.at(0).get<int>(), r.at(1).get<int>() == 1, r.at(2).get<vector<long long>>(),
                        r.at(3).get<vector<int>>()});
    const auto roads = far::readRoads(file.at("version").get<int>(), rows);
    require(roads && roads->size() == rows.size() && roads->size() > 900,
            "far lights: every road of roads.json reads at this version");
    require(!far::readRoads(rule::FAR_ROADS_VERSION + 1, rows),
            "far lights: another version of the file reads as none");
    for (size_t i = 0; i < 50; ++i) {
        const auto row = far::encodeRoad((*roads)[i]);
        require(row.deltas == rows[i].deltas && row.sections == rows[i].sections &&
                    far::decodeRoad(row) == (*roads)[i],
                "far lights: a road comes through the file's deltas unchanged");
    }
    const auto streets = far::streetPaths(*roads);
    double km = 0;
    std::set<int> classes;
    bool narrowSecondary = false;
    for (size_t i = 0; i < roads->size(); ++i) {
        km += streets[i].cum.back() / 1000;
        classes.insert((*roads)[i].cls);
        for (const auto& s : (*roads)[i].sections)
            narrowSecondary |= (*roads)[i].cls == 2 && std::max(s.forward, s.backward) < 2;
    }
    require(
        km > 1500 && classes == std::set<int>{0, 1, 2} && !narrowSecondary,
        "far lights: the roads are the 幹線, 国道・主要地方道 and the 都道 of two lanes or more each way");

    {
        const auto line = road();
        const auto kept = far::streetPaths(
            {{}, line, {0, true, {139.7, 35.6}, line.sections}, {0, true, line.coords, {}}, line});
        require(
            kept.size() == 2 && kept[0].id == 0 && kept[1].id == 1,
            "far lights: a road without a line or lanes is left out, and the rest number on without gaps");
    }

    // The decks: the 本線 in the open, at their stations' own heights, numbered after the streets.
    const auto& paths = catalog.farPaths();
    const int deckCount = int(paths.size() - streets.size());
    require(deckCount > 0 && paths.back() == streets.back() && paths.front().id == int(streets.size()),
            "far lights: the decks come first in the list and are numbered after the streets");
    vector<far::DeckChunk> chunks;
    double litKm = 0;
    for (const auto& entry : fs::directory_iterator(catalog.root / "data/expressway")) {
        const auto name = entry.path().filename().string();
        const bool tile = !name.empty() && std::isdigit(static_cast<unsigned char>(name[0]));
        if (!tile)
            continue;
        const auto tileJson = readJson(entry.path());
        for (const auto& c : tileJson.at("chunks")) {
            chunks.push_back({c.at("run").get<string>(), c.at("cls").get<string>(),
                              c.at("structure").get<string>(), c.at("k").get<int>(), c.at("lanes").get<int>(),
                              c.at("st").get<vector<double>>()});
            const auto& d = chunks.back();
            const bool lit = d.cls != "ramp" && d.structure != "tunnel" && d.structure != "cut";
            if (lit)
                litKm += (d.stations[d.stations.size() - rules::STATION_STRIDE] - d.stations[0]) / 1000;
        }
    }
    const auto decks = far::deckPaths(chunks, 1000);
    double deckKm = 0;
    std::set<int> ids;
    bool decksOneWay = true;
    for (const auto& d : decks) {
        deckKm += d.cum.back() / 1000;
        ids.insert(d.id);
        decksOneWay &= d.oneway && d.heights.size() == d.cum.size();
    }
    require(near(deckKm, litKm, .5) && decksOneWay && ids.size() == decks.size(),
            "far lights: the decks' paths are the 本線 in the open (no ramp, tunnel or cut), one-way, each "
            "at its height");
    std::reverse(chunks.begin(), chunks.end());
    require(far::deckPaths(chunks, 1000) == decks,
            "far lights: the decks keep their numbers whatever order the tiles came in");

    // Lanes and ways.
    const auto oneWay = lay(far::streetPaths({road()}));
    bool alongLine = true;
    std::set<int> laneRows;
    for (const auto& s : oneWay.slots) {
        // The Mac's metres east are 0.1 % longer than the Web's LON_M·cos the slots are counted in.
        alongLine &= near(s.p[1].x - s.p[0].x, rule::SLOT_M, .1);
        laneRows.insert(int(std::lround(s.p[0].z * 100)));
    }
    require(oneWay.slots.size() > 60 && alongLine && laneRows.size() > 1 &&
                near(far::laneLeft(true, 2, 0) - far::laneLeft(true, 2, 1), rule::LANE_M, 1e-5),
            "far lights: a one-way road's lanes run side by side along its line, the way it is driven");
    const auto twoWay = lay(far::streetPaths({road(false, {}, {{0, 1, 1, 0}})}));
    const float middle =
        project(origin.lon, origin.lat + 1000 / rule::LAT_M).z - project(origin.lon, origin.lat).z;
    int eastbound = 0, westbound = 0;
    bool keptLeft = true;
    for (const auto& s : twoWay.slots) {
        const bool east = s.p[1].x > s.p[0].x;
        eastbound += east;
        westbound += !east;
        // North is −z: eastbound on the north side, westbound on the south (第17条).
        const float off = east ? middle - s.p[0].z : s.p[0].z - middle;
        keptLeft &= near(off, rule::LANE_M / 2, .05);
    }
    require(eastbound > 30 && westbound == eastbound && keptLeft,
            "far lights: a two-way road keeps left, eastbound on the north side and westbound on the south");
    require(far::facing(1).head == 1 && far::facing(1).tail == 0 && far::facing(-1).head == 0 &&
                far::facing(-1).tail == 1 && far::facing(0).head == 0 && far::facing(0).tail == 0,
            "far lights: white to an eye the car drives towards, red to one it leaves, neither broadside");
    {
        const auto a = at(0, 1000), b = at(0, 2000);
        const auto north = lay(far::streetPaths({road(false, {a[0], a[1], b[0], b[1]}, {{0, 1, 1, 0}})}));
        bool redLeft = !north.slots.empty();
        for (const auto& s : north.slots) {
            const F3 way = simd_normalize(s.p[1] - s.p[0]);
            const auto shown = far::facing(simd_dot(way, simd_normalize(-s.p[0])));
            const bool leftHalf = s.p[0].x < 0;
            redLeft &= (shown.tail > shown.head) == leftHalf;
        }
        require(redLeft,
                "far lights: from south of a two-way road running north, its left half goes away red");
    }
    // Heights: on the ground, a bridge over it by its layer, a deck at its own height.
    const far::GroundAt twelve = [](Point) { return std::optional(12.f); };
    const auto street = lay(far::streetPaths({road()}), 8000, twelve);
    const auto bridge = lay(far::streetPaths({road(true, {}, {{0, 1, 0, 1}})}), 8000, twelve);
    require(near(street.slots.at(0).p[0].y, 12 + rule::LAMP_HEIGHT, 1e-4) &&
                near(bridge.slots.at(0).p[0].y, 12 + rule::LAYER_HEIGHT + rule::LAMP_HEIGHT, 1e-4) &&
                street.slots[0].kind == 0,
            "far lights: a street stands on the ground, a bridge its layer over it, and nothing raises it");
    {
        const auto deck = lay(decks, 8000, twelve);
        bool ownHeight = deck.slots.size() > 500;
        for (const auto& s : deck.slots)
            ownHeight &= s.kind == float(rule::EXPRESSWAY_KIND) || s.kind == 0;
        const auto& first = decks.front();
        const auto one =
            lay({first}, 1e7, twelve, size_t(rule::MAX_SLOTS_full), {first.coords[0], first.coords[1]});
        ownHeight &=
            !one.slots.empty() && near(one.slots[0].p[0].y, first.heights[0] + rule::LAMP_HEIGHT, .5);
        require(ownHeight, "far lights: a deck's lights stand at its stations' height, not the ground's");
    }
    // Reach, missing ground, the buffer.
    {
        const auto a = at(-20000, 500), b = at(20000, 500);
        const auto paths1 = far::streetPaths({road(true, {a[0], a[1], b[0], b[1]})});
        const auto laid = lay(paths1, 3000);
        float farthest = 0;
        for (const auto& s : laid.slots)
            farthest = std::max(farthest, std::hypot(s.p[0].x, s.p[0].z));
        const auto none = lay(paths1, 3000, [](Point) { return std::optional<float>(); });
        require(!laid.slots.empty() && farthest <= 3010 && none.slots.empty() && none.count.unplaced > 200,
                "far lights: nothing is laid beyond the reach, and places without ground are counted");
    }
    {
        int mostFull = 0, mostSimple = 0, droppedAny = 0;
        vector<float> out(size_t(rule::MAX_SLOTS_full) * 2 * rule::SLOT_FLOATS);
        const far::GroundAt flat = [](Point) { return std::optional(0.f); };
        // The Web's grid over the wards: 35.56–35.8 N and 139.6–139.88 E every 0.04°.
        for (int row = 0; row < 7; ++row)
            for (int column = 0; column < 8; ++column) {
                const double lat = 35.56 + row * .04, lon = 139.6 + column * .04;
                const auto full =
                    far::laySlots(paths, {lon, lat}, rule::REACH_M::full + rule::REBUILD_M, flat, out);
                const auto simple =
                    far::laySlots(paths, {lon, lat}, rule::REACH_M::simple + rule::REBUILD_M, flat, out);
                mostFull = std::max(mostFull, full.slots);
                mostSimple = std::max(mostSimple, simple.slots);
                droppedAny += full.dropped + simple.dropped;
            }
        require(droppedAny == 0 && mostFull < rule::MAX_SLOTS_full && mostSimple < rule::MAX_SLOTS_simple &&
                    mostFull > rule::MAX_SLOTS_full / 2,
                "far lights: MAX_SLOTS holds the slots wherever the player is in the wards");
    }
    {
        const auto small = lay(far::streetPaths({road()}), 8000, {}, 10);
        require(small.count.slots == 10 && small.count.dropped > 0,
                "far lights: a short buffer counts what does not fit instead of writing past its end");
    }
    // The streams: cars handed on, kept in order, the hour's fill.
    const auto standing = [](int seed, int slot, double gone) {
        const int car = far::carNumber(slot, int(std::floor(gone)) % rule::CAR_CYCLE);
        return std::pair{car, slot + std::fmod(gone, 1.) + far::carHash(seed, car, 0) * rule::JITTER};
    };
    for (const double gone : {0.999999, 17.999999, 4095.999999}) {
        const auto before = standing(48, 100, gone), after = standing(48, 101, gone + 2e-6);
        require(after.first == before.first && near(after.second, before.second, 1e-4),
                "far lights: a car is handed on from slot to slot without a jump");
    }
    for (int slot = 0; slot < 400; ++slot) {
        const double a = standing(7, slot, 3.4).second - slot;
        require(
            a >= 0 && a < 2 && standing(7, slot + 1, 3.4).second > standing(7, slot, 3.4).second,
            "far lights: every car stays within its slot's two pieces, and a lane's cars keep their order");
    }
    for (const auto kind : {far::Street, far::Expressway}) {
        const auto evening = far::streamAt(kind, 19.5f), midnight = far::streamAt(kind, .5f),
                   peak = far::streamAt(kind, 17);
        require(
            evening.fill > midnight.fill * 2 && peak.fill > evening.fill && peak.fill <= 1 &&
                peak.mps < evening.mps && evening.mps < midnight.mps,
            "far lights: the road fills as the hour does, 19:30 more than midnight, 17時台 most and slowest");
    }
    require(near(far::streamAt(far::Street, 19.5f).fill, .432, .001) &&
                near(far::streamAt(far::Street, .5f).fill, .149, .001) &&
                near(far::streamAt(far::Street, 21.25f).fill, .267, .001) &&
                near(far::streamAt(far::Expressway, 21.25f).fill, .345, .001) &&
                far::flowAt(far::Street, 0).perKm == 0,
            "far lights: the census's hours give the Web's fill (19:30 0.432, 0:30 0.149, 21:15 0.267 and "
            "0.345)");
    {
        const float fill = far::streamAt(far::Expressway, 19.5f).fill;
        double sum = 0;
        for (int car = 0; car < rule::CAR_CYCLE; ++car)
            sum += far::onRoad(fill, far::carHash(3, car, 1));
        const float h = far::carHash(3, 12, 1);
        require(near(sum / rule::CAR_CYCLE, fill, .05) && far::onRoad(.9f, h) >= far::onRoad(.5f, h) &&
                    far::onRoad(0, h) == 0,
                "far lights: about the fill's share of the cars is on the road, the same ones as the hour "
                "goes on");
    }
    {
        const auto here = lay(streets, 4000);
        const auto there =
            lay(streets, 4000, {}, size_t(rule::MAX_SLOTS_full), {origin.lon, origin.lat + .005});
        std::map<std::pair<int, int>, F3> places;
        for (const auto& s : there.slots)
            places[{s.seed, s.slot}] = s.p[0];
        size_t shared = 0;
        bool same = true;
        for (const auto& s : here.slots) {
            const auto found = places.find({s.seed, s.slot});
            if (found == places.end())
                continue;
            ++shared;
            same &= simd_distance(found->second, s.p[0]) < .01f;
        }
        require(shared > here.slots.size() / 2 && same,
                "far lights: laid from another centre, the same cars stand in the same places");
    }
    {
        const auto a = at(0, 1000), b = at(500, 1000), c = at(1000, 1000);
        const auto narrowing = lay(far::streetPaths(
            {road(true, {a[0], a[1], b[0], b[1], c[0], c[1]}, {{0, 2, 0, 0}, {1, 1, 0, 0}})}));
        std::map<int, vector<Slot>> lanes;
        for (const auto& s : narrowing.slots)
            lanes[s.seed].push_back(s);
        bool marked = lanes.size() == 2;
        for (auto& [seed, lane] : lanes) {
            std::sort(lane.begin(), lane.end(), [](const auto& x, const auto& y) { return x.slot < y.slot; });
            marked &= (lane.front().ends & rule::ENDS_first) && (lane.back().ends & rule::ENDS_last);
            for (size_t i = 1; i + 1 < lane.size(); ++i)
                marked &= lane[i].ends == 0;
        }
        require(marked,
                "far lights: a lane's first and last slots are marked for the lights to come and go there");
    }
    require(far::pointSize(4).px == 4 && far::pointSize(4).dim == 1 &&
                far::pointSize(.05f).px == rule::POINT::minPx &&
                far::pointSize(.05f).dim == rule::POINT::leastDim &&
                near(far::pointSize(rule::POINT::minPx / 2).dim, .5, 1e-6),
            "far lights: never drawn under 1.3 px in radius, dimmed by the radius's share down to 0.1");
    require(near(far::hash01(0), .0302000, 1e-7) && near(far::hash01(1), .6591631, 1e-7) &&
                near(far::hash01(12345), .9545696, 1e-7),
            "far lights: hash01 is the Web's PCG (three's TSL hash) to seven places");
    const auto night = daylightAt(21.25f).night, noon = daylightAt(13).night;
    require(far::litAt(night, false) == 1 && far::litAt(noon, false) == 0 && far::litAt(noon, true) == 0,
            "far lights: lit at 21:15, out at 13:00 and out in the rain at 13:00 (its darkness under "
            "DARK_BAND.from)");
    // At dusk: just inside the band, where the rain's darkness neither fills it nor falls short.
    const float dusk = rule::DARK_BAND::from + .01f;
    const float fair = far::litAt(dusk, false), wet = far::litAt(dusk, true);
    require(fair > 0 && wet > fair && wet < 1,
            "far lights: at dusk they are half up, and rain has them on sooner");
}
// The ground to the horizon (tests/farCity.test.ts and the Mac's own flat world): the ring, its heights and
// sea, the triangles read back, the carpet, the curve, the haze over it and the lights on it.
void checkFarGround(const Catalog& catalog, const City& city) {
    using namespace farcheck;
    using far::FarGround;
    constexpr int size = 256;
    const float sea = std::numeric_limits<float>::quiet_NaN();
    const auto tileOf = [&](auto value) {
        vector<float> samples;
        for (int j = 0; j < size; ++j)
            for (int i = 0; i < size; ++i)
                samples.push_back(value(i, j));
        return samples;
    };
    {
        const auto west = tileOf([](int i, int) { return float(i) * .1f; });
        const auto east = tileOf([](int i, int) { return 25.6f + float(i) * .1f; });
        bool meets = true;
        for (const double y : {0., 37.5, 128., 255.})
            meets &=
                near(far::sampleDem(west, 256, y, &east).height, far::sampleDem(east, 0, y).height, 1e-4);
        require(meets, "far ground: a tile's edge reads its neighbour's first pixel, so they meet");
        const auto bay = tileOf([&](int i, int) { return i < 128 ? 4.f : sea; });
        const auto wet = far::sampleDem(bay, 200, 100), dry = far::sampleDem(bay, 20, 100);
        require(wet.height == rule::SEA_LEVEL && wet.sea == 1 && dry.height == 4 && dry.sea == 0,
                "far ground: no height is the sea, at SEA_LEVEL");
    }
    const Point centre = project(139.586, 35.75);
    const Tile middle = Tile::at(centre, rule::GROUND_ZOOM);
    require(far::heightTiles(middle).size() == 36 && far::photoTiles(middle).size() == 25,
            "far ground: 25 tiles, their heights with the east and south neighbours' 36");
    require(far::hazeReach() > 31000 && far::hazeReach() > float(rule::REACH_M::full),
            "far ground: the haze's floor ends past 31 km, beyond the lights' reach");
    // Every tile its own height at each pixel, so a wrong neighbour shows as a step.
    const auto plain = [&](Tile tile) {
        return tileOf([&](int i, int j) {
            const auto p = tile.point(double(i) / size, double(j) / size) - centre;
            return p.x > 6000 && p.z > 2000 ? sea : 20 + p.x * .001f - p.z * .002f;
        });
    };
    std::map<string, vector<float>> tiles;
    for (const auto& tile : far::heightTiles(middle))
        tiles[tile.key()] = plain(tile);
    const auto heights = [&](Tile tile) {
        const auto it = tiles.find(tile.key());
        return it == tiles.end() ? nullptr : &it->second;
    };
    const auto noPhoto = [](Tile) { return Picture{}; };
    const auto ground = far::buildFarGround(middle, heights, noPhoto);
    require(ground && ground->triangles() == 25u * 32 * 32 * 2 && ground->photos == 0 &&
                ground->photo.rgba.front() == ground->photo.rgba[1] && ground->photo.rgba.front() == 118,
            "far ground: 25 tiles of 32 by 32 cells, the Web's grey land where a photo is missing");
    {
        // Each photo its own shade, the last tile's missing.
        const auto own = far::photoTiles(middle);
        const auto shaded = far::buildFarGround(middle, heights, [&](Tile tile) {
            const auto index = std::find(own.begin(), own.end(), tile) - own.begin();
            return index == 24 ? Picture{}
                               : Picture{size, size, Bytes(size_t(size) * size * 4, uint8_t(index * 5))};
        });
        bool placed = shaded && shaded->photos == 24 && shaded->photo.width == 5 * size;
        for (int i = 0; placed && i < 25; ++i) {
            const size_t x = size_t(i % 5) * size, y = size_t(i / 5) * size;
            const auto shade = [&](size_t px, size_t py) {
                return shaded->photo.rgba[((y + py) * shaded->photo.width + x + px) * 4];
            };
            const int expected = i == 24 ? 118 : i * 5;
            placed &= shade(0, 0) == expected && shade(size - 1, size - 1) == expected;
        }
        require(placed, "far ground: the photos lie side by side in one picture as their tiles do");
    }
    {
        std::map<std::pair<long, long>, float> seen;
        bool whole = true;
        for (const auto& v : ground->vertices) {
            const auto [it, added] = seen.try_emplace({std::lround(v.x), std::lround(v.z)}, v.y);
            whole &= added || it->second == v.y;
        }
        require(whole && seen.size() == size_t(FarGround::line) * FarGround::line,
                "far ground: tiles share their edges' vertices, height and all, so no crack opens");
    }
    // Read back inside a triangle of either half: the plane the fragments are drawn on.
    {
        bool reads = true;
        for (size_t i = 0; i < ground->indices.size(); i += 6111) {
            const size_t t = i - i % 3;
            const auto &a = ground->vertices[ground->indices[t]],
                       &b = ground->vertices[ground->indices[t + 1]],
                       &c = ground->vertices[ground->indices[t + 2]];
            const Point inside{a.x * .5f + b.x * .3f + c.x * .2f, a.z * .5f + b.z * .3f + c.z * .2f};
            const auto height = ground->heightAt(inside);
            reads &= height && near(*height, a.y * .5f + b.y * .3f + c.y * .2f, .02);
        }
        require(reads, "far ground: heightAt is the drawn triangles' own height");
        require(!ground->heightAt(centre + Point{90000, 0}), "far ground: none beyond the ring");
    }
    require(ground->raisedAt(centre + Point{0, -1000}, centre) == 0 &&
                near(ground->raisedAt(centre + Point{0, -4000}, centre), 1, 1e-4) &&
                ground->raisedAt(centre + Point{12000, 9000}, centre) == 0 &&
                near(ground->drawnAt(centre + Point{0, -4000}, centre),
                     *ground->heightAt(centre + Point{0, -4000}) + rule::CARPET, 1e-3),
            "far ground: the land is up by CARPET past the city's buildings, the sea and the city are not");
    require(near(far::curveDrop(18000), 18000. * 18000 / (2 * rule::EARTH_M), .01) &&
                near(far::curveDrop(18000), 25.4, .1),
            "far ground: 18 km off it lies some 25 m under the eye's level, d²/2R");
    {
        // The middle tile's west edge at its middle height; a place `out` metres past it.
        const auto past = [&](float out) { return middle.point(0, .5) - Point{out, 0}; };
        require(ground->serves(past(-10)) && ground->serves(past(900)) && !ground->serves(past(1200)) &&
                    !ground->serves(past(14000)),
                "far ground: a car that crosses a tile's edge and back keeps its ring, one that goes on gets "
                "the next");
    }
    tiles.erase(middle.offset(2, -1).key());
    require(!far::buildFarGround(middle, heights, noPhoto),
            "far ground: without one of its own tiles there is none, not one with a hole");
    require(decodeFarTerrain({}).size() == size_t(size) * size && std::isnan(decodeFarTerrain({}).front()),
            "far ground: a tile the server does not have is open sea");
    // The city's own ground: the far one leaves exactly its cells empty, which hold all of its buildings'
    // surroundings to 1,336 m.
    {
        bool exact = true;
        for (int x = -1900; x <= 1900; x += 61)
            for (int z = -1900; z <= 1900; z += 61) {
                const Point p = centre + Point{float(x), float(z)};
                const auto cell = far::NearGround::cellOf(centre, p);
                const float gap = std::hypot(float(cell.x) * 144, float(cell.z) * 144);
                exact &= far::NearGround::covers(centre, p) == (gap <= 1540);
                exact &= length(p - centre) > 1336 || far::NearGround::covers(centre, p);
            }
        require(exact, "far ground: it starts where the city's own cells end");
    }
    // The haze (tests/farCity.test.ts): Beer–Lambert over a dark wall, a light that keeps 4 % through any
    // depth, all haze at the end; and the clear day's 25 km covers a kilometre by some 15 %.
    {
        bool beer = true;
        for (const float depth : {.1f, 1.f, 3.f, 8.f})
            beer &= near(far::hazeCover(depth, 0, .5f), 1 - std::exp(-depth), 1e-6);
        require(beer && 1 - far::hazeCover(7.4f, 0, 1.3f / .11f) > rule::LIGHT_FLOOR * .99f &&
                    far::hazeCover(7.4f, 1, 20) == 1,
                "far ground: the haze covers as the Web's does, dark walls whole and lights but for 4 %");
        const auto clear = far::hazeFor(false), rain = far::hazeFor(true);
        const float kilometre = far::hazeCover(far::opticalDepth(clear, 0, 0, 1000), 0, .5f);
        const float wet = far::hazeCover(far::opticalDepth(rain, 0, 0, 1000), 0, .5f);
        require(near(kilometre, 1 - std::exp(-3.912 / 25), 1e-4) && wet > 3 * kilometre && wet < .7f,
                "far ground: a clear kilometre is covered by a seventh, a rainy one by over half");
    }
    // The lights over the raised ground (tests/farLights.test.ts): a street goes up with it, a low deck by
    // what the ground would stand over it, a high one not at all, and none over the city's own ground.
    {
        const auto liftOf = [&](float deckOver, float raised) {
            auto path = far::streetPaths({road()}).front();
            path.heights.assign(path.cum.size(), 10.f);
            const auto laid =
                lay({path}, 8000, [&](Point) { return std::optional(far::Standing{10 - deckOver, raised}); });
            return laid.slots.at(0).p[0].y - 10 - rule::LAMP_HEIGHT;
        };
        const auto street =
            lay(far::streetPaths({road()}), 8000, [](Point) { return std::optional(far::Standing{12, 1}); });
        require(near(street.slots.at(0).p[0].y, 12 + rule::CARPET + rule::LAMP_HEIGHT, 1e-4) &&
                    near(liftOf(8, 1), rule::CARPET - 8, 1e-4) && near(liftOf(40, 1), 0, 1e-4) &&
                    near(liftOf(8, 0), 0, 1e-4) && near(liftOf(-5, 0), 0, 1e-4),
                "far ground: its lights stand on it, a low deck's over it and a high deck's at their own");
    }
    // The shader's numbers: what the culling's 256-byte views leave room for, and the air they name.
    require(far::airIndex(false, true) == 0 && far::airIndex(true, false) == 1 &&
                far::airIndex(true, true) == 2 &&
                far::shaderPrefix().find("#define AIR_RAIN float4(") != string::npos,
            "far ground: the old fog without it, the thin air of the weather with it");
    // A scene round it: its lights lie on it, and the city's ground closes on it with a rim.
    {
        const auto around = far::patternGround(city.center);
        const auto materials = Assets(catalog).textures;
        const Scene bare(city, catalog, materials, Scene::Usage::Render),
            wide(city, catalog, materials, Scene::Usage::Render, around);
        const auto& slots = wide.farLights.slots;
        int onGround = 0, over = 0;
        for (size_t i = 0; i < slots.size(); i += size_t(rule::SLOT_FLOATS)) {
            const Point p{slots[i], slots[i + 2]};
            const bool street = slots[i + rule::SLOT_kind] == 0;
            if (!street || far::NearGround::covers(city.center, p))
                continue;
            ++over;
            const float above = slots[i + 1] - around->drawnAt(p, city.center) - rule::LAMP_HEIGHT;
            // The lane lies metres beside the line whose height it takes; a bridge its layer over that.
            onGround += above > -.5f ? 1 : 0;
        }
        require(over > 1000 && onGround > over * 99 / 100,
                "far ground: the scene's street lights beyond the city stand on it, not in it");
        size_t bareTriangles = 0, wideTriangles = 0;
        for (const auto& chunk : bare.chunks)
            bareTriangles += chunk.mesh.indices.size();
        for (const auto& chunk : wide.chunks)
            wideTriangles += chunk.mesh.indices.size();
        require(wideTriangles > bareTriangles && !bare.farGround && wide.farGround == around,
                "far ground: with it the city closes on it and draws every building loaded");
    }
}
// A tile of a tileset as the Web's farCity.test.ts writes one: its error, children and a model or none.
Json skylineNode(float error, vector<Json> children = {}, const char* uri = "data/x.b3dm") {
    Json t = {{"geometricError", error}, {"children", Json::array()}};
    if (uri)
        t["content"] = {{"uri", uri}};
    for (auto& c : children)
        t["children"].push_back(std::move(c));
    return t;
}
vector<float> skylineContents(const Json& t) {
    vector<float> out;
    const bool model = t.contains("content") && t.at("content").value("uri", "").ends_with(".b3dm");
    if (model)
        out.push_back(t.at("geometricError").get<float>());
    for (const auto& c : arrayOf(t, "children")) {
        const auto below = skylineContents(c);
        out.insert(out.end(), below.begin(), below.end());
    }
    return out;
}
// The far skyline keeps each municipality to its coarse levels (buildings.ts pruneTree, the Web's own cases
// from farCity.test.ts): 港区's root and its coarser children, nothing finer than the minimum error, and
// none of 台東区, whose first content is already the full detail. The walk follows the Web's TilesRenderer
// (traverseFunctions.js): it refines past the screen error, passes through a tile as coarse as the nearest
// ancestor it may stop at (港区's root and a child share 453.677 m) without drawing it, and reads nothing
// beyond the radius.
void checkSkylinePrune() {
    const auto minato = [] {
        return skylineNode(
            454, {skylineNode(408, {skylineNode(250, {skylineNode(0)}), skylineNode(120, {skylineNode(0)})}),
                  skylineNode(247, {skylineNode(160, {skylineNode(0)}), skylineNode(170, {skylineNode(0)})}),
                  skylineNode(236, {skylineNode(67, {skylineNode(0)})}),
                  skylineNode(454, {skylineNode(222, {skylineNode(0)})})});
    };
    auto kept = minato();
    far::pruneTree(kept, 150);
    auto errors = skylineContents(kept);
    std::sort(errors.rbegin(), errors.rend());
    require(errors == vector<float>{454, 454, 408, 247, 236, 222, 170, 160},
            "far skyline: 港区 keeps its root and the children no finer than 150 m");
    auto coarsest = minato();
    far::pruneTree(coarsest, 200);
    const auto least = skylineContents(coarsest);
    require(*std::min_element(least.begin(), least.end()) >= 200, "far skyline: 200 m keeps nothing finer");
    auto taito = skylineNode(
        1e30f,
        {skylineNode(1e30f, {skylineNode(64, {skylineNode(16)}), skylineNode(32, {skylineNode(16)})},
                     nullptr)},
        nullptr);
    far::pruneTree(taito);
    require(skylineContents(taito).empty(), "far skyline: 台東区's full detail is left out");
    // A region round a place `metres` east of the origin, 200 m across.
    const auto region = [](float east) {
        const auto lo = unproject({east - 100, 100}), hi = unproject({east + 100, -100});
        return Json{{"region", {lo.lon * rad, lo.lat * rad, hi.lon * rad, hi.lat * rad, 0, 100}}};
    };
    const std::function<Json(Json, float)> placed = [&](Json tile, float east) {
        tile["boundingVolume"] = region(east);
        for (auto& c : tile["children"])
            c = placed(c, east);
        return tile;
    };
    const auto walked = [](const Json& root) {
        vector<far::SkylineFile> files;
        far::coarseFiles(root, "https://example.invalid/", {}, files);
        vector<float> out(files.size());
        std::transform(files.begin(), files.end(), out.begin(), [](const auto& f) { return f.error; });
        return out;
    };
    // 15 km off a 454 m tile is 31 px, under the 40 px target: it stops there, a child as coarse or not, as
    // the Web's TilesRenderer stops (traverseFunctions.js canTraverse looks at the tile's own error only).
    const auto far15 = 15000.f;
    require(walked(placed(skylineNode(454, {skylineNode(300)}), far15)) == vector<float>{454},
            "far skyline: a tile under the screen error stops the walk");
    require(walked(placed(skylineNode(454, {skylineNode(454), skylineNode(300)}), far15)) ==
                vector<float>{454},
            "far skyline: a child as coarse as its parent does not refine a parent under the screen error");
    require(walked(placed(skylineNode(454, {skylineNode(300)}), 0)) == vector<float>{300},
            "far skyline: round the place the finer level replaces the coarser");
    // Round the place a child as coarse as its parent is passed through (unconditionallyRefine): as a leaf it
    // is not drawn, and its own children are refined past it whatever their distance.
    require(walked(placed(skylineNode(454, {skylineNode(454), skylineNode(300)}), 0)) == vector<float>{300},
            "far skyline: an as-coarse leaf is passed through and not drawn");
    require(walked(placed(skylineNode(454, {skylineNode(454, {skylineNode(222)}), skylineNode(300)}), 0)) ==
                vector<float>{222, 300},
            "far skyline: under an as-coarse tile the finer level is drawn");
    // A group without content stops under the target as a model does, so 15 km off it draws nothing.
    require(walked(placed(skylineNode(454, {skylineNode(300)}, nullptr), far15)).empty(),
            "far skyline: a group under the screen error draws nothing");
    // A ward's root answers to the joined root (planSkyline's `conditional`): as coarse as it, it is passed.
    {
        vector<far::SkylineFile> files;
        far::coarseFiles(placed(skylineNode(454, {skylineNode(300)}), far15), "https://example.invalid/", {},
                         files, {.conditional = 454});
        require(files.size() == 1 && files[0].error == 300,
                "far skyline: a root as coarse as the joined root is passed through");
    }
    // Under an ADD parent (a ward's root under its pointer, 500 m) the tile is left where the parent already
    // meets the target there: 15 km off 500 m is 34 px (traverseFunctions.js markUsedTiles), 5 km off 101 px.
    // A ward's root says REPLACE itself, as PLATEAU's do: it would inherit the pointer's ADD otherwise.
    auto ward = skylineNode(454, {skylineNode(300)});
    ward["refine"] = "REPLACE";
    const auto underPointer = [&](float east) {
        vector<far::SkylineFile> files;
        far::coarseFiles(placed(ward, east), "https://example.invalid/", {}, files,
                         {.parentAdds = true, .parentError = 500});
        return files.size();
    };
    require(underPointer(far15) == 0 && underPointer(5000) == 1,
            "far skyline: a ward's root is left where its ADD pointer meets the screen error");
    require(walked(placed(skylineNode(454, {skylineNode(300)}), rules::far::SKYLINE_RADIUS + 1000)).empty(),
            "far skyline: nothing beyond the radius");
    // planSkyline over PLATEAU's shape: the joined root (50 km, ADD), a prefecture's root (50 km, no refine)
    // and its pointers to the wards' tilesets (500 m, no refine), each ward's root saying REPLACE but one.
    // The prefecture's root is passed for the joined root, the pointers inherit its ADD, and their 500 m is
    // the parent a ward's root answers to: the ward at 5 km is drawn, the one at 15 km read and not drawn.
    // The ADD ward at 3 km draws its root and the tile under it that inherits its ADD on the way down.
    {
        const string host = "https://example.invalid/";
        const auto pointer = [&](float east, const string& name) {
            return Json{{"boundingVolume", region(east)},
                        {"geometricError", 500},
                        {"content", {{"uri", host + name + "/tileset.json"}}}};
        };
        Json prefecture = {{"root",
                            {{"geometricError", 50000},
                             {"children",
                              {pointer(5000, "five"), pointer(15000, "fifteen"), pointer(3000, "three"),
                               pointer(16000, "absent"), pointer(4000, "missing")}}}}};
        auto replaced = skylineNode(454, {skylineNode(300, {}, "five.b3dm")}, "five-root.b3dm");
        replaced["refine"] = "REPLACE";
        auto beyond = skylineNode(454, {skylineNode(300, {}, "fifteen.b3dm")}, "fifteen-root.b3dm");
        beyond["refine"] = "REPLACE";
        auto added =
            skylineNode(454, {skylineNode(300, {skylineNode(200, {}, "three-leaf.b3dm")}, "three-mid.b3dm")},
                        "three-root.b3dm");
        added["refine"] = "ADD";
        const std::map<string, Json> trees = {
            {host + "tokyo.json", prefecture},
            {host + "five/tileset.json", Json{{"root", placed(replaced, 5000)}}},
            {host + "fifteen/tileset.json", Json{{"root", placed(beyond, 15000)}}},
            {host + "three/tileset.json", Json{{"root", placed(added, 3000)}}}};
        vector<string> asked;
        const far::TreeOf tree = [&](const string& url) -> std::shared_ptr<const Json> {
            asked.push_back(url);
            const auto found = trees.find(url);
            return found == trees.end() ? nullptr : std::make_shared<const Json>(found->second);
        };
        const auto plan = far::planSkyline({}, {host + "tokyo.json"}, tree, 50000, true);
        vector<string> drawn(plan.files.size());
        std::transform(plan.files.begin(), plan.files.end(), drawn.begin(),
                       [](const far::SkylineFile& f) { return f.url.substr(f.url.rfind('/') + 1); });
        require(
            drawn == vector<string>{"three-leaf.b3dm", "three-mid.b3dm", "three-root.b3dm", "five.b3dm"},
            "far skyline: the near wards drawn nearest first, an ADD ward's tiles on the way down too, and "
            "none of the ward whose pointer already meets the screen error");
        const bool readBeyond =
            std::find(asked.begin(), asked.end(), host + "fifteen/tileset.json") != asked.end();
        require(readBeyond, "far skyline: a ward's tileset is read where its pointer is used, as the Web's");
        // Of the two wards not to be had, the one 4 km off would draw; the one 16 km off would draw nothing.
        require(plan.wards == 5 && plan.wardsMissing == 1 && plan.rootsMissing == 0,
                "far skyline: only a missing ward that would draw counts as missing");
    }
}
// A recording made before the far skyline (without a municipality's tileset) has none, says so once and is
// not asked again round the same place; one whose tiles are missing passes them over and counts them.
void checkSkylineReplay(const Catalog& catalog) {
    const auto folder = fs::temp_directory_path() / ("far-skyline-" + Trace::id());
    fs::create_directories(folder);
    const auto tokyo =
        tileset::link(readJson(catalog.root / "data/plateau/tileset.json").at("root").at("children").at(0));
    const string ward = "https://assets.cms.plateau.reearth.io/assets/test/13101/tileset.json";
    const auto lo = unproject({-300, 300}), hi = unproject({300, -300});
    const Json box = {{"region", {lo.lon * rad, lo.lat * rad, hi.lon * rad, hi.lat * rad, 0, 100}}};
    const Json root = {
        {"root",
         {{"geometricError", 1e5},
          {"children", {{{"boundingVolume", box}, {"geometricError", 1e4}, {"content", {{"uri", ward}}}}}}}}};
    Json municipality = {
        {"root",
         skylineNode(400, {skylineNode(300, {}, "a.b3dm"), skylineNode(300, {}, "b.b3dm")}, nullptr)}};
    municipality["root"]["boundingVolume"] = box;
    for (auto& c : municipality["root"]["children"])
        c["boundingVolume"] = box;
    const auto save = [&](const string& url, const Json& json) {
        const Fetch names(folder);
        std::ofstream(names.snapshot(url), std::ios::binary) << json.dump();
    };
    save(tokyo, root);
    {
        LogCapture logs;
        Stream replay(catalog, folder, true);
        require(!replay.skyline({}) && replay.skylineCurrent({}) && !replay.skyline({}) &&
                    !replay.skylineHeld({}),
                "far skyline: none from a recording without its municipalities, not asked again there");
        const auto skipped = logs.rows("far_skyline_skipped");
        require(skipped.size() == 1 && skipped[0].at("reason") == "not_recorded" &&
                    skipped[0].at("wardsSkipped") == 1,
                "far skyline: a recording without it says so once");
    }
    save(ward, municipality);
    {
        LogCapture logs;
        Stream replay(catalog, folder, true);
        require(!replay.skyline({}) && !replay.skylineCurrent({}), "far skyline: none without a tile of it");
        const auto skipped = logs.rows("far_skyline_skipped");
        require(skipped.size() == 1 && skipped[0].at("reason") == "fetch_failed" &&
                    skipped[0].at("tilesSkipped") == 2 && skipped[0].at("wards") == 1,
                "far skyline: tiles a recording lacks are passed over and counted");
    }
    fs::remove_all(folder);
}
// The far skyline's tiles stay within the cache's bytes however long the player stands or drives to and
// fro: standing, nothing is built again; driving between two places, the least recently used go first and
// neither the tiles kept nor their bytes grow (buildings.ts FAR_CACHE, farMemory.test.ts). A skyline keeps
// the tiles it holds even once the cache let them go. Its scene leaves out the buildings the city has a
// copy of, and the tile leaves out a landmark's site and stands the walls on each roof's outline.
void checkSkylineMemory() {
    const auto tileAt = [](const string& url) {
        Building b;
        b.bottom = 0;
        b.top = 60;
        const std::array<Point, 3> c{Point{0, 0}, Point{30, 0}, Point{0, 30}};
        for (auto p : c)
            b.box.add(p);
        for (int i = 0; i < 40; ++i)
            b.faces.push_back({c, {0, float(i), 60}});
        return std::make_shared<const far::SkylineTile>(far::skylineTile(url, {b}, nullptr));
    };
    // The longest name's: a tile's bytes count its name.
    const size_t each = tileAt("tile-00")->bytes();
    far::SkylineCache cache(each * 10);
    int built = 0;
    const auto gather = [&](int first) {
        vector<std::shared_ptr<const far::SkylineTile>> held;
        for (int i = first; i < first + 6; ++i) {
            const auto url = "tile-" + std::to_string(i);
            auto tile = cache.find(url);
            if (!tile) {
                tile = tileAt(url);
                cache.put(tile);
                ++built;
            }
            held.push_back(tile);
        }
        return held;
    };
    for (int f = 0; f < 3000; ++f)
        gather(0);
    require(built == 6 && cache.size() == 6 && cache.bytes() <= 6 * each,
            "far skyline: standing, its tiles are built once");
    size_t most = 0, mostTiles = 0;
    vector<std::shared_ptr<const far::SkylineTile>> last;
    for (int f = 0; f < 6000; ++f) {
        last = gather(f / 300 % 2 ? 4 : 0);
        most = std::max(most, cache.bytes());
        mostTiles = std::max(mostTiles, cache.size());
    }
    require(most <= each * 10 && mostTiles <= 10,
            "far skyline: driving to and fro, the cache stays within its bytes");
    require(std::all_of(last.begin(), last.end(), [](const auto& t) { return t && !t->vertices.empty(); }),
            "far skyline: a skyline keeps its tiles");
    far::FarSkyline skyline;
    skyline.tiles = {tileAt("a"), tileAt("b")};
    const auto all = far::shownIndices(skyline, nullptr);
    const auto some = far::shownIndices(skyline, [](Point) { return false; });
    require(all.size() == skyline.triangles() * 3 && some == all && all.back() < skyline.vertices(),
            "far skyline: every building is drawn where the city has none");
    require(far::shownIndices(skyline, [](Point) { return true; }).empty(),
            "far skyline: a building the city draws is not drawn again far");
    // A tower's coarse copy as PLATEAU has some: its roof and one wall of four.
    Building tower;
    tower.top = 100;
    tower.box.add({0, 0});
    tower.box.add({10, 10});
    tower.faces.push_back({{Point{0, 0}, Point{10, 0}, Point{10, 10}}, {100, 100, 100}});
    tower.faces.push_back({{Point{0, 0}, Point{10, 10}, Point{0, 10}}, {100, 100, 100}});
    tower.faces.push_back({{Point{0, 0}, Point{10, 0}, Point{10, 0}}, {0, 0, 100}});
    const auto drawn = far::skylineTile("t", {tower}, nullptr);
    const bool roofFirst =
        drawn.vertices.size() == 30 && drawn.vertices[0].code < 0 && drawn.vertices[0].ny > .99f;
    int walls = 0, outward = 0;
    for (size_t i = 6; i < drawn.vertices.size(); i += 3) {
        const auto& v = drawn.vertices[i];
        walls += v.code >= 0 && std::abs(v.ny) < 1e-3f ? 1 : 0;
        outward += v.nx * (v.x - 5) + v.nz * (v.z - 5) > 0 ? 1 : 0;
    }
    require(
        roofFirst && walls == 8 && outward == 8,
        "far skyline: the walls stand on the roof's outline, all four facing out, whatever the tile gave");
    // The same with a floor under it, as some tiles have: the floor neither draws nor hides the walls.
    auto floored = tower;
    floored.faces.push_back({{Point{0, 0}, Point{10, 10}, Point{10, 0}}, {0, 0, 0}});
    floored.faces.push_back({{Point{0, 0}, Point{0, 10}, Point{10, 10}}, {0, 0, 0}});
    require(far::skylineTile("t", {floored}, nullptr).vertices.size() == 30,
            "far skyline: a floor at the foot leaves the walls standing and is not drawn");
    require(far::skylineTile("t", {tower}, [](Point) { return true; }).buildings.empty(),
            "far skyline: a landmark's site is left out");
}
// A recording made before the far ground still loads its city, and is drawn without it.
void checkFarStreamReplay(const Catalog& catalog) {
    const auto folder = fs::temp_directory_path() / ("far-ground-" + Trace::id());
    fs::create_directories(folder);
    Stream replay(catalog, folder, true);
    require(!replay.far({}) && !replay.far({}) && !replay.farHeld({}) && !replay.farCurrent({}),
            "far ground: none from a recording without its tiles");
    fs::remove_all(folder);
}
// A recording with the ring's tiles is drawn with it: the addresses read from config.ts, the GSI's height
// PNG and the photo decoded, a tile with neither (a 404 is saved as no bytes) sea with the Web's grey, and
// the ring kept while the place stays within FarGround::STAY_M of its middle tile, by the API's far() as
// by the desktop's farCurrent().
void checkFarStreamRing(const Catalog& catalog) {
    namespace rule = rules::far;
    const auto folder = fs::temp_directory_path() / ("far-ring-" + Trace::id());
    const Point centre{};
    const auto middle = Tile::at(centre, rule::GROUND_ZOOM);
    const auto sea = middle.offset(far::FarGround::ring, far::FarGround::ring);
    {
        const Fetch names(folder);
        const auto save = [&](const string& url, const Picture& picture) {
            const auto file = names.snapshot(url);
            if (picture) {
                writeImage(file, picture);
                return;
            }
            std::ofstream{file, std::ios::binary};
        };
        // 12.34 m as the GSI writes it: 1234 cm in the RGB's 24 bits.
        Picture height{256, 256, Bytes(size_t(256) * 256 * 4)}, photo = height;
        for (size_t i = 0; i < height.rgba.size(); i += 4) {
            const std::array<uint8_t, 4> cm{0, 4, 210, 255}, grey{120, 120, 120, 255};
            std::copy(cm.begin(), cm.end(), height.rgba.begin() + std::ptrdiff_t(i));
            std::copy(grey.begin(), grey.end(), photo.rgba.begin() + std::ptrdiff_t(i));
        }
        for (const auto& tile : far::heightTiles(middle))
            save(string(rule::DEM_URL) + tile.url() + rule::DEM_TYPE, tile == sea ? Picture{} : height);
        for (const auto& tile : far::photoTiles(middle))
            save(string(rule::PHOTO_URL) + tile.url() + rule::PHOTO_TYPE, tile == sea ? Picture{} : photo);
    }
    Stream replay(catalog, folder, true);
    const auto ring = replay.far(centre);
    const auto standing = ring ? ring->heightAt(middle.point(.5, .5)) : std::nullopt;
    require(ring && ring->tiles() == 25 && ring->photos == 24 && ring->middle == middle && standing &&
                std::abs(*standing - 12.34f) < 1e-3f && replay.far(centre) == ring,
            "far ground: a recording's 25 height tiles and 24 photos make the ring, fetched once");
    // Just inside and just outside the margin east of the middle tile, the next tile over either way.
    const double width = far::tileWidth(rule::GROUND_ZOOM);
    const auto east = [&](float metres) { return middle.point(1 + double(metres) / width, .5); };
    const auto inside = east(far::FarGround::STAY_M - 100), outside = east(far::FarGround::STAY_M + 100);
    require(replay.farCurrent(inside) && replay.far(inside) == ring && !replay.farCurrent(outside) &&
                replay.farHeld(outside) == ring,
            "far ground: the ring is kept to STAY_M past its middle tile, and held a tile further");
    fs::remove_all(folder);
}
// The streams' phase is the game's, not the renderer's: the same ticks move the same cars, and they stand
// still while the lights are out. The scene's layout round the start holds thousands of slots.
void checkFarStream(const Catalog& catalog, const City& city) {
    constexpr float dt = 1.f / Game::frequency;
    Game game(catalog, city), twin(catalog, city);
    for (auto* g : {&game, &twin}) {
        g->action(Action::Start);
        g->prefs.clock = 21.25f;
        g->prefs.weather = 0;
    }
    const auto started = game.ticks;
    for (int i = 0; i < Game::frequency * 2; ++i) {
        game.update(dt);
        twin.update(dt);
    }
    const auto frame = game.frame();
    require(game.farGone == twin.farGone && game.farGone[0] > 0 && frame.far == twin.frame().far &&
                frame.far.lit == 1 && frame.far.reach == rules::far::REACH_M::full,
            "far lights: the same ticks at night move the streams the same way, and the frame carries them");
    // The ticks run at 21:15's street pace: mps · seconds / SLOT_M slots.
    const double seconds = double(game.ticks - started) / Game::frequency;
    const double expected = double(far::streamAt(far::Street, 21.25f).mps) * seconds / rules::far::SLOT_M;
    require(seconds > 1 && std::abs(game.farGone[0] - expected) < 1e-6,
            "far lights: the street stream runs at the hour's pace");
    game.prefs.clock = 13;
    const auto still = game.farGone;
    for (int i = 0; i < Game::frequency; ++i)
        game.update(dt);
    require(game.farGone == still && game.frame().far.lit == 0, "far lights: by day the streams stand still");
    const auto layout = far::layAround(catalog.farPaths(), city.center,
                                       [&](Point p) { return std::optional(city.ground(p)); });
    require(layout.count.slots >= 5000 && layout.count.slots <= rules::far::MAX_SLOTS_full &&
                layout.count.dropped == 0 &&
                layout.slots.size() == size_t(layout.count.slots) * rules::far::SLOT_FLOATS,
            "far lights: round Tokyo Station 5,000 to MAX_SLOTS.full slots are laid and none dropped");
    // The setting: 近 draws to its own reach, なし none and stands the streams still (farLights.ts update).
    game.prefs.clock = 21.25f;
    game.prefs.farLights = far::modeIndex("simple");
    require(game.farLights().reach == rules::far::REACH_M::simple && game.farLights().lit == 1,
            "far lights: 近 draws them to REACH_M.simple");
    game.prefs.farLights = far::modeIndex("off");
    const auto held = game.farGone;
    game.update(dt);
    require(game.farLights().lit == 0 && game.farGone == held &&
                far::drawnSlots(layout, game.farLights()) == 0,
            "far lights: なし lights none, draws none and stands the streams still");
    // Past the room the slots leave, the reach shrinks with them rather than ending in a cut edge.
    auto going = frame.far;
    const auto reachAt = [&](float metres) {
        going.player = layout.centre + Point{metres, 0};
        return far::drawnReach(layout, going);
    };
    const float room = rules::far::REBUILD_M, whole = rules::far::REACH_M::full;
    require(reachAt(0) == whole && reachAt(room) == whole &&
                std::abs(reachAt(room + 300) - (whole - 300)) < .1f &&
                far::drawnSlots(layout, going) == layout.slotCount() && reachAt(whole + room + 10) == 0 &&
                far::drawnSlots(layout, going) == 0,
            "far lights: they reach no farther than their slots when the player has driven past REBUILD_M");
    // What the shader is given: the frame's streams and the Web's values.
    going.player = {3, 4};
    const auto u = far::uniformsFor(layout, going, false, false);
    require(u.phase.w == going.phase[3] && u.flow.y == going.fill[1] && u.flow.z == 1 && u.flow.w > 0 &&
                u.near.x == 3 && u.near.y == 4 && u.near.z == rules::far::NEAR_FADE::from &&
                u.glare.z == rules::far::LAMP_RADIANCE::head && u.red.w == rules::far::LEAST_SHOWN &&
                u.point.x == rules::far::POINT::minPx && u.haze.w == rules::far::LIGHT_FLOOR &&
                u.cars.x == unsigned(rules::far::CAR_CYCLE) && u.pcg.x == rules::far::PCG_MULTIPLIER,
            "far lights: the shader gets the frame's streams and farLightsAssumptions.ts's values");
}
// atmosphere.ts lightThrough on the Web's typical nights: from a car's eye 0.80 of a light comes through
// 1.5 km of clear air and 0.48 through 5 km, rain takes more, a ray up out of the haze loses less than a
// level one, and LIGHT_FLOOR is left however far.
void checkFarHaze() {
    const auto clear = far::hazeFor(false), rain = far::hazeFor(true);
    const auto through = [](const far::Haze& haze, float away, float rise = 0) {
        return far::lightThrough(haze, 1.2f, rise, away);
    };
    require(std::abs(through(clear, 1500) - .80f) <= .02f && std::abs(through(clear, 5000) - .48f) <= .03f,
            "far lights: a clear night lets 0.80 of a light through 1.5 km and 0.48 through 5 km");
    require(through(rain, 1500) < through(clear, 1500) && through(clear, 5000, 500) > through(clear, 5000),
            "far lights: rain dims them, and a ray that climbs out of the haze is dimmed less");
    require(through(rain, 60000) >= rules::far::LIGHT_FLOOR - 1e-4f && through(clear, 0) == 1,
            "far lights: LIGHT_FLOOR is left at any distance, all of it at none");
    // The series near level and the quotient meet at LEVEL_RISE.
    const float edge = rules::far::LEVEL_RISE * clear.height;
    require(std::abs(through(clear, 3000, edge * .99f) - through(clear, 3000, edge * 1.01f)) < 1e-3f,
            "far lights: the haze has no step where a ray leaves the level");
}
void checkViewSwing(const Catalog& catalog, City& city) {
    constexpr float dt = 1.f / Game::frequency;
    auto turning = [&](Game& game, int ticks) {
        for (int i = 0; i < ticks; ++i) {
            game.orbit += .5f * dt;
            game.update(dt);
        }
    };
    Game game(catalog, city), twin(catalog, city);
    game.action(Action::Start);
    twin.action(Action::Start);
    turning(game, Game::frequency);
    turning(twin, Game::frequency);
    require(std::abs(game.viewSwing - .5f) <= .5f * 1e-3f,
            "a view turning at 0.5 rad/s for a second reads 0.5 rad/s within 0.1 %");
    require(game.viewSwing == twin.viewSwing, "the same ticks give the same turn rate");
    const auto frame = game.frame();
    require(frame.yawRate == game.viewSwing && frame.blurOn,
            "at the wheel the frame carries the turn and may blur");
    game.action(Action::Camera);
    require(game.frame().yawRate == 0, "the frame drawn right after a camera switch carries no turn");
    game.update(dt);
    require(game.viewSwing == 0, "switching the camera is a cut, not a turn");
    turning(game, Game::frequency / 2);
    game.keys.reverseView = true;
    require(game.frame().yawRate == 0, "the frame drawn right after turning to the rear carries no turn");
    game.update(dt);
    require(game.viewSwing == 0, "the rear view's half turn is a cut, not a turn");
    game.keys.reverseView = false;
    game.update(dt);
    game.settleView();
    turning(game, Game::frequency / 2);
    require(game.viewSwing > .4f, "the turn rate builds again after a cut");
    game.action(Action::ResetView);
    game.update(dt);
    require(game.viewSwing == 0, "putting the orbit back (resetView) is a cut, not a turn");
    turning(game, Game::frequency / 2);
    game.reset(game.position(), game.direction());
    require(game.viewSwing == 0, "a reset starts the turn rate afresh");
    for (int i = 0; i < 40; ++i)
        game.update(dt * 4);
    game.action(Action::Replay);
    require(game.screen == Screen::Replay && !game.frame().blurOn, "a replay does not blur");
    game.setScreen(Screen::Road);
    game.action(Action::Door);
    require(game.walking && !game.frame().blurOn, "on foot the view does not blur");
}
void checkPlay(const Catalog& catalog, City& city) {
    // The synthetic intersection at (0, 20) cuts through a Tokyo Station
    // wall in the survey. Only the two specified vehicles occupy this test.
    const City intersection;
    checkOpposingTraffic(intersection);
    checkOpposingTurns(intersection);
    Game game(catalog, city);
    require(game.screen == Screen::Title, "title on launch");
    require(!game.traffic.cars.empty() && !game.traffic.people.empty(), "populated city");
    game.action(Action::Start);
    game.action(Action::Nav);
    game.setQuery("Tokyo");
    require(game.rows() > 0, "destination search");
    game.action(Action::Accept);
    require(game.mission.has_value() && game.playing(), "destination selection");
    game.action(Action::CancelRoute);
    game.action(Action::Mission);
    require(game.mission && game.leftTime() >= 90 && game.leftTime() <= 240, "timed local mission");
    game.action(Action::CancelRoute);
    game.action(Action::Door);
    require(game.walking && !game.driver.engine, "leave car");
    game.action(Action::Door);
    require(!game.walking, "return to car");
    game.action(Action::Engine);
    game.action(Action::Belt);
    game.action(Action::Traffic);
    const Point start = game.position();
    game.keys.throttle = 1;
    for (int i = 0; i < 120; ++i)
        game.update(1.f / 60);
    require(game.driver.speed > 6 && distance(start, game.position()) > 5, "key-down moves the car");
    game.action(Action::Pause);
    const auto p = game.position();
    game.update(.1f);
    require(p == game.position() && !game.keys.manual(), "pause freezes and releases input");
    game.action(Action::Resume);
    game.action(Action::Replay);
    require(game.screen == Screen::Replay && game.frame().clock < game.seconds,
            "replay starts from earlier state");
    game.action(Action::Back);
    game.action(Action::Reset);
    game.action(Action::Pilot);
    require(game.automatic && !game.guide.route.empty(), "road-following mode");
    for (int i = 0; i < 600; ++i)
        game.update(1.f / 60);
    log("pilot_tested", {{"at", game.seconds},
                         {"travel", distance(p, game.position())},
                         {"speed", game.driver.speed},
                         {"pilot", game.automatic},
                         {"tickets", game.tickets.size()}});
    require(game.tickets.empty(), "no traffic violations on test drive");
    game.keys.brake = 1;
    game.update(.034f);
    require(!game.automatic, "driver overrides automatic mode");
}
void checkRoadPaint() {
    // Crossing next to a grid boundary with another road directly below.
    Mesh road, markings;
    const auto point = [](float x, float z, float offset) {
        return F3{x, 2.f + x * .03f + z * .02f + offset, z};
    };
    for (float level : {-6.f, 0.f, 8.f})
        road.quad(point(6, 7, level), point(15, 7, level), point(15, 17, level), point(6, 17, level),
                  rgb(0x808080), Asphalt, {0, 1, 0});
    RoadPaint paint;
    paint.add(road);
    paint.stripe(markings, {10, 12}, {18, 12}, .45f, rgb(0xffffff), 2.6f);
    float area = 0;
    for (const auto& v : markings.vertices) {
        const auto p = v.p;
        require(p.x >= 9.999f && p.x <= 15.001f && std::abs(p.z - 12) <= .2251f,
                "road paint ends exactly at the asphalt boundary");
        require(std::abs(p.y - point(p.x, p.z, .019f).y) < .0001f,
                "a zebra stripe follows the road slope on the correct layer");
    }
    for (size_t i = 0; i < markings.indices.size(); i += 3) {
        const auto a = markings.vertices[markings.indices[i]].p;
        const auto b = markings.vertices[markings.indices[i + 1]].p;
        const auto c = markings.vertices[markings.indices[i + 2]].p;
        area += std::abs(simd_cross(b - a, c - a).y) * .5f;
    }
    require(std::abs(area - 5 * .45f) < .001f, "no duplication or gaps between projected fragments");

    Mesh terrain, border, reversed;
    const F3 a{-5, 2.85f, -7}, b{38, 2.85f, -7}, c{8, 2.85f, 48};
    terrain.tri(a, b, c, rgb(0x808080), Pavement);
    reversed.tri(c, b, a, rgb(0x808080), Pavement);
    border.tri(a, F3{-20, 2.85f, -6}, F3{-12, 2.85f, 5}, rgb(0x808080), Pavement);
    std::array<Mesh*, 2> cells{&terrain, &border};
    paint.clearTerrain(cells);
    const auto expected = point(6, 7, -.045f).y;
    for (const auto& vertex : terrain.vertices)
        require(std::abs(vertex.p.y - expected) < .001f,
                "an interior road cuts under the terrain even with all three grid corners outside");
    require(border.vertices[0].p.y == terrain.vertices[0].p.y && border.vertices[1].p.y == 2.85f,
            "a duplicated border vertex stays joined without moving unrelated ground");
    cells = {&reversed, &terrain};
    paint.clearTerrain(std::span(cells).first(1));
    require(std::abs(reversed.vertices[0].p.y - expected) < .001f,
            "reversing terrain winding preserves its road clearance");
}
void checkUnderpass(City& city) {
    constexpr Point origin{9200, 8200};
    city.center = origin;
    city.cuts = Grid(32);
    city.roadBeds = Grid(14);
    city.obstacles = Grid(30);
    city.openCuts = city.coveredCuts = 0;
    const auto bank = [=](Point p) {
        const auto q = p - origin;
        const bool deep = std::abs(q.x) < 6 && std::abs(q.z) >= 30 && std::abs(q.z) <= 60;
        return deep ? -2.f : 4.f;
    };
    vector<Road> roads;
    for (int i = -16; i < 16; ++i) {
        auto& r = roads.emplace_back();
        r.a = origin + Point{0, i * 10.f};
        r.b = r.a + Point{0, 10};
        r.y0 = bank(r.a);
        r.y1 = bank(r.b);
        r.tunnel = i >= -3 && i < 3;
        r.limit = 40;
        r.width = r.surveyWidth = 4.3f;
    }
    auto flat = roads;
    fitUnderpasses(flat, {}, [](Point) { return 3.f; });
    require(std::none_of(flat.begin(), flat.end(), [](const Road& r) { return r.underpass; }),
            "a tunnel tag without a measured depression does not invent a cut");
    auto surface = roads.front();
    surface.a = origin + Point{-60, 0};
    surface.b = origin + Point{60, 0};
    surface.width = surface.surveyWidth = 10;
    roads.push_back(surface);
    const vector<RoadEdge> edges{{origin + Point{-6.5f, -100}, origin + Point{-6.5f, -30}},
                                 {origin + Point{6.5f, -100}, origin + Point{6.5f, -30}},
                                 {origin + Point{-6.5f, 30}, origin + Point{-6.5f, 100}},
                                 {origin + Point{6.5f, 30}, origin + Point{6.5f, 100}}};
    fitUnderpasses(roads, edges, bank);
    for (const auto& r : roads) {
        if (r.underground)
            require(std::abs(r.width - 12.6f) < .01f && r.forward == 2 && r.backward == 2,
                    "the hidden section carries the four lanes measured at the portals");
        if (r.underpass)
            require(std::abs(r.y1 - r.y0) <= r.length() * underpassGrade + .002f,
                    "the approach does not climb the DEM roof");
    }
    city.graph.build(std::move(roads));
    city.indexRoadSurfaces();
    const auto edge = origin + Point{27, 4.8f};
    require(std::abs(city.surfaceHeight(edge) - 4.f) < .001f,
            "the ground at a carriageway edge follows the transverse profile of the street");
    const auto bankPoint = origin + Point{27, 14};
    require(std::abs(city.surfaceHeight(bankPoint) - city.ground(bankPoint)) < .001f,
            "terrain beyond a shoulder keeps its original DEM elevation");
    require(city.openCuts >= 6 && city.coveredCuts == 6, "the same road can be open, covered and open again");
    require(city.roadHeight(origin, 4) > 3.9f && city.roadHeight(origin, -2) < -1.9f,
            "two independent road levels share the same map coordinates");
    for (const auto& edge : city.graph.roads)
        if (edge.underpass)
            require(std::abs(edge.y1 - edge.y0) <= edge.length() * underpassGrade + .002f,
                    "snapping the approach to a street preserves the grade envelope");
    int feet = 0;
    for (const auto& r : city.graph.roads) {
        if (!r.underpass)
            continue;
        const auto strip = city.cutOutline(r);
        for (int dir : {-1, 1}) {
            for (auto link : city.graph.nodes[r.endNode(dir)].out) {
                const auto& approach = city.graph.roads[link.edge];
                if (approach.layer() != 0)
                    continue;
                ++feet;
                const auto left = dir > 0 ? strip[3] : strip[0];
                const auto right = dir > 0 ? strip[2] : strip[1];
                require(std::abs(distance(left, right) - approach.width) < .01f,
                        "the kerbs of a bank end exactly on the approaching road");
            }
        }
    }
    require(feet == 2, "the two ends meet a street");
    const auto p = origin + Point{0, -45};
    require(city.nearCut(p) && !city.nearCut(origin) && city.surfaceHeight(p) > 3.9f,
            "a roof covers only the bore");
    require(!city.nearCut(origin + Point{0, -29}) && city.nearCut(origin + Point{0, -31}),
            "a road opening ends at the portal, without a round cap on the roof");
    for (int side : {-1, 1}) {
        const Point travel{0, float(side)};
        const auto start = city.spawn(p, travel, -1, true);
        require(start && city.graph.roads[start.step.edge].underpass &&
                    dot(city.graph.roads[start.step.edge].direction(start.step.sign), travel) > .99f,
                "a requested bearing places the player on the correct lower carriageway");
    }
    require(!city.spawn(p, {0, 1}, 1, true),
            "an absent expressway does not silently switch to a surface street");
    const auto floor = city.graph.locate(p, 10, {0, 1}, -2, false);
    const auto& road = city.graph.roads[floor.step.edge];
    require(road.underpass && road.width > 12 && road.width < 13, "two road edges determine the opening");
    require(!city.collision(p, {0, 1}, -2) && city.blocked(p + Point{6.3f, 0}, -2, .3f),
            "only the bank stops a vehicle in the cutting");
    auto lowerRoute = city.graph.follow(road.lanePoint(1, 5), {0, 1}, 96, -2);
    const auto crossingStep = lowerRoute.stepAt(45);
    require(lowerRoute.length() > 80 && crossingStep && city.graph.roads[crossingStep.edge].underground,
            "route samples retain the actual road through a grade-separated crossing");
    const auto above = lowerRoute.sample(45);
    const auto id = int(city.graph.stops.size());
    city.graph.stops.push_back({above, {0, 1}, 5, -1, true});
    city.graph.stopGrid.add(id, above, above);
    Guidance guidance;
    guidance.install(city, std::move(lowerRoute));
    require(guidance.lines.empty(), "a stop on the lid is ignored in the bore");
    Route groundRoute;
    groundRoute.append(above - Point{0, 12});
    groundRoute.append(above + Point{0, 12});
    guidance.install(city, std::move(groundRoute));
    require(guidance.lines.size() == 1, "surface guidance still sees the same stop");
    vector<Ring> spans;
    require(city.clipGround({p, p + Point{1, 1}, p + Point{-1, 1}}, spans) && spans.empty(),
            "no terrain triangle roofs over the cutting");
    require(city.clipGround({p + Point{-20, -4}, p + Point{20, -4}, p + Point{0, 4}}, spans) &&
                !spans.empty(),
            "a triangle crossing a bank keeps the terrain beside it");
    float area = 0;
    for (const auto& poly : spans) {
        for (size_t i = 2; i < poly.size(); ++i)
            area += std::abs(cross(poly[i] - poly[0], poly[i - 1] - poly[0])) * .5f;
    }
    require(std::abs(area - 2 * 4 * (20 - 6.3f) * (20 - 6.3f) / 20) < .1f,
            "the clipped area agrees with the two triangular sides");
}
void checkBore(City& city) {
    using namespace rules;
    const Point origin{8100, 8800};
    city.center = origin;
    city.cuts = Grid(32);
    city.roadBeds = Grid(14);
    city.obstacles = Grid(30);
    city.openCuts = city.coveredCuts = 0;
    auto ground = std::make_shared<DEM>();
    ground->tile = Tile::at(origin, 15);
    ground->samples.assign(256 * 256, 3.f);
    city.survey.terrain = {ground};
    Road bore;
    bore.a = origin;
    bore.b = origin + Point{0, 20};
    bore.width = 8;
    bore.deck = bore.underground = bore.tunnel = true;
    bore.rim0 = HOLE_COVER_M - 2;
    bore.rim1 = HOLE_COVER_M + 2;
    bore.station = 5;
    bore.stationSpan = 20;
    Road street;
    street.a = origin + Point{-8, 15};
    street.b = origin + Point{8, 15};
    street.width = 6;
    street.y0 = street.y1 = 3;
    city.graph.build({bore, street});
    city.indexRoadSurfaces();
    const auto open = origin + Point{0, 9}, deep = origin + Point{0, 15};
    require(city.tunnelRoof(deep, 1.5f) == TUNNEL_INNER_HEIGHT_M && !city.tunnelRoof(deep, HOLE_COVER_M) &&
                !city.tunnelRoof(origin - Point{0, 2}, 1.5f),
            "the camera is sheltered in the bore, not on its roof or before the portal");
    require(city.nearCut(open) && !city.nearCut(origin + Point{0, 11}),
            "the portal opening ends at the interpolated cover threshold, not at a station");
    require(
        city.terrainHeight(deep) >= HOLE_COVER_M && city.graph.roads.back().height(deep) >= HOLE_COVER_M,
        "both the surveyed street and its terrain clear the tunnel roof when a DEM sees the street below");
    vector<Ring> pieces;
    require(city.clipGround({open, open + Point{1, -1}, open + Point{-1, -1}}, pieces) && pieces.empty(),
            "no stroke of ground is left in the open half of the station");
    require(city.clipGround({deep, deep + Point{1, 1}, deep + Point{-1, 1}}, pieces) && pieces.size() == 1,
            "the same station preserves a whole triangle above the closed roof");
    Mesh mesh;
    const auto& r = city.graph.roads.front();
    const auto side = left(r.direction());
    drawDeck(mesh, city, r, side, side, 0, 0);
    float lit = 0;
    for (size_t i = 0; i < mesh.indices.size(); i += 3) {
        const auto& a = mesh.vertices[mesh.indices[i]];
        if (a.kind != RoadLight)
            continue;
        const auto b = mesh.vertices[mesh.indices[i + 1]].p, c = mesh.vertices[mesh.indices[i + 2]].p;
        require(a.p.y >= clearance && a.p.y < TUNNEL_INNER_HEIGHT_M && a.color.w < -1,
                "daytime fixtures sit beneath the ceiling and above the clearance envelope");
        lit += simd_length(simd_cross(b - a.p, c - a.p)) * .5f;
    }
    const float metres = 3 * TUNNEL_LAMP_LENGTH + 1;
    require(std::abs(lit - 2 * .3f * metres) < .02f,
            "each row includes the partial fixture that continues after the station boundary");
}
void checkRainCover(City& city) {
    const Point p{22100, 15700};
    city.viaducts = Grid(32);
    city.streetDecks = Grid(20);
    city.spans = Grid(32);
    city.cuts = Grid(32);
    city.roofs = Grid(40);
    Road deck;
    deck.a = p - Point{0, 18};
    deck.b = p + Point{0, 18};
    deck.deck = deck.bridge = true;
    deck.girder = 2;
    deck.width = 12;
    deck.y0 = deck.y1 = 12;
    Road street = deck;
    street.deck = false;
    street.waterDeck = true;
    street.y0 = street.y1 = 5;
    city.graph.build({deck, street});
    city.indexRoadSurfaces();
    const Point edge = p + Point{6 + rules::PARAPET_WIDTH, 0};
    require(city.rainCover(p, 6) == 1 && !city.tunnelRoof(p, 6) && city.rainCover(p, 13) == 0,
            "the upper deck shelters a camera on the lower bridge without triggering tunnel lighting");
    require(city.rainCover(edge - Point{1, 0}, 6) == 1 && city.rainCover(edge + Point{1, 0}, 6) == 0 &&
                std::abs(city.rainCover(edge, 6) - .5f) < .002f,
            "rain resumes progressively past the edge");
    city.viaducts = Grid(32);
    require(city.rainCover(p, 1) == 1 && city.rainCover(p, 6) == 0,
            "a raised street only shelters the space below");
    city.spans.add(int(city.rails.size()), deck.a, deck.b);
    city.rails.push_back({deck.a, deck.b, 12, 12});
    require(city.rainCover(p, 6) == 1 && city.rainCover(p + Point{4, 0}, 6) == 0,
            "a narrow railway shelters the camera only under its span");
}
void checkPaving(const City& city, Point origin) {
    const auto& kerbs = city.kerbs;
    require(kerbs.crossings().size() == 1, "one cutting spans a crossing with a refuge");
    const auto& mouth = kerbs.crossings().front();
    const float east = mouth.center.x - origin.x + mouth.begins[0];
    const float west = mouth.center.x - origin.x - mouth.begins[1];
    require(std::abs(east - 15) < .02f && std::abs(west + 15) < .02f,
            "the two cut-downs follow the surveyed kerbs");
    const auto at = [&](float along) { return kerbs.height(origin + Point{15.5f, along}); };
    require(at(0) == .02f && at(2) == .02f && std::abs(at(3) - .07f) < 1e-5f && at(4.7f) == .15f &&
                kerbs.height(origin) == .02f,
            "the waiting strip and island are lowered and meet a five percent slope");
    const auto blocks = kerbs.blocks(city);
    const auto bars =
        std::count_if(blocks.begin(), blocks.end(), [](const auto& block) { return block.bars; });
    require(blocks.size() == 36 && bars == 8, "each end has two rows of seven studs and a four-block guide");
    for (const auto& block : blocks) {
        for (const auto p : block.corners())
            require(city.onSidewalk(p), "all corners of every tactile block are on paving");
        const float y = city.walkingHeight(block.center, false) - city.surfaceHeight(block.center);
        require(std::abs(y - Kerbs::roadLift - rules::CROSSWALK_STEP - rules::TACTILE_LIFT) < .001f,
                "walker feet meet the lowered walkway and warning blocks");
    }
    const auto line = kerbs.split({origin + Point{15, -9}, origin + Point{15, 9}});
    float len = 0;
    for (const auto& segment : line) {
        require(segment.size() == 2, "splitting the kerb must leave line segments");
        len += distance(segment.front(), segment.back());
        const auto a = segment.front(), b = segment.back();
        require(std::abs(kerbs.height((a + b) * .5f) - (kerbs.height(a) + kerbs.height(b)) * .5f) < .0002f,
                "a piece of kerbstone never bridges over the waiting strip");
    }
    require(std::abs(len - 18) < .002f && line.size() == 5,
            "a flat, two ramps and two full-height kerbs cover the edge");
}
void checkRampPieces(const Kerbs& kerbs, Point origin) {
    // The crossing runs through this triangle. Sampling only its corners would miss both ramps.
    const Ring triangle{origin + Point{-26, -15}, origin + Point{28, -15}, origin + Point{0, 22}};
    const auto pieces = kerbs.split(triangle);
    float area = 0;
    for (const auto& polygon : pieces) {
        require(polygon.size() >= 3, "all ramp pieces have area");
        for (size_t j = 2; j < polygon.size(); ++j) {
            const auto a = polygon[0], b = polygon[j - 1], c = polygon[j];
            const float expected = (kerbs.height(a) + kerbs.height(b) + kerbs.height(c)) / 3;
            const auto p = a + ((b - a) + (c - a)) / 3.f;
            require(std::abs(kerbs.height(p) - expected) < .00025f,
                    "interpolating a ramp respects the lower envelope");
            area += std::abs(cross(b - a, c - a)) * .5f;
        }
    }
    require(std::abs(area - 54 * 37 * .5f) < .1f, "pavement partition has no missing or duplicated area");
}
void checkWalkways(City& city) {
    // The crosswalk survey stops short of the kerbs and spans two carriageways.
    const Point origin{9500, 5000};
    city.center = origin;
    city.junctions = Grid(40);
    city.obstacles = Grid(30);
    city.surfaces = Grid(24);
    auto road = [&](float x) {
        Road r;
        r.a = origin + Point{x, -40};
        r.b = origin + Point{x, 40};
        r.width = 10;
        r.limit = 30;
        return r;
    };
    auto add = [&](float from, float to, Feature::Kind kind) {
        Ring ring{origin + Point{from, -10}, origin + Point{to, -10}, origin + Point{to, 10},
                  origin + Point{from, 10}};
        city.surfaces.add(int(city.polygons.size()), ring.front(), ring[2]);
        city.polygons.push_back({kind, {std::move(ring)}});
    };
    city.graph.build({road(-9), road(9)});
    city.graph.signals.push_back({origin, {0, 1}, 0});
    add(-19, -15, Feature::Walk);
    add(15, 19, Feature::Walk);
    add(-15, 15, Feature::Carriageway);
    const vector<Crossing> measured{{origin + Point{-11, 0}, origin + Point{11, 0}}};
    city.crossings = city.graph.matchCrossings(measured, &city);
    require(city.crossings.size() == 1 &&
                std::abs(distance(city.crossings.front().a, city.crossings.front().b) - 30) < .3f,
            "a continuous surveyed carriageway reaches the kerbs even when paint endpoints are inset");
    city.crossings.front().signal = 0;
    city.buildWalkways();
    require(city.walkLegs.empty(),
            "an overlong crossing has no walkers stuck waiting for an impossible phase");
    add(-2, 2, Feature::Island);
    const Point out{1, 0};
    const Kerbs kerbs(city);
    checkPaving(city, origin);
    checkRampPieces(kerbs, origin);
    city.crossings.push_back(city.crossings.front());
    require(Kerbs(city).blocks(city).size() == 36, "coincident crossing data cannot double up tiles");
    city.crossings.back() = {origin + Point{-1, -12}, origin + Point{4, 15}, 0};
    checkRampPieces(Kerbs(city), origin);
    city.crossings.pop_back();
    const float sign = city.kerbAcross(origin, out, 13, 12, rules::SIGN_KERB, rules::POST_KERB_LEAST);
    require(std::abs(sign - 15.7f) < .025f,
            "a post sits behind the actual kerb even when the mapped width misses it by two metres");
    const float noWalk = city.kerbAcross(origin, out, 7, 6, rules::SETBACK, rules::SETBACK_LEAST);
    require(std::abs(noWalk - 7.6f) < .01f, "a distant pavement cannot steal a lamp from another road");
    add(23, 25.1f, Feature::Walk);
    const auto narrow =
        city.kerbAcross(origin + Point{20, 0}, out, 3.4f, 2.6f, rules::SETBACK, rules::SETBACK_LEAST);
    require(std::abs(narrow - 3.48f) < .03f, "a narrow pavement keeps 1.5 m behind the lamp foot");
    const bool blocked = !kerbs.clear(origin + Point{13.5f, 1}, .11f);
    require(blocked && kerbs.clear(origin + Point{13.5f, 3}, .11f),
            "the waiting strip beyond the painted crossing stays clear on both sides");
    city.buildWalkways();
    require(city.walkLegs.size() == 2 && city.walkLegs[0].b == city.walkLegs[1].a,
            "a refuge splits the crossing into two usable legs");
    for (const auto& leg : city.walkLegs) {
        require(city.onSidewalk(leg.a) && city.onSidewalk(leg.b) && city.roadGap(leg.a) > .5f &&
                    city.roadGap(leg.b) > .5f,
                "waiting pedestrians clear both directions of traffic");
        require(distance(leg.a, leg.b) / leg.minimumSpeed <
                    city.graph.signals[0].walkDuration(unit(leg.a - leg.b)),
                "the slowest walker has a phase long enough to finish");
    }
    Route r;
    r.append(origin + Point{10, -32});
    r.append(origin + Point{10, 0});
    city.prepareArrival(r, origin + Point{10, 0});
    require(!r.empty() && city.crossingGap(r.path.back()) > 3 && r.length() >= 21 && r.length() < 32,
            "the approach stops short of the crossing within the arrival circle");
}
void checkGuides(City& city, const Catalog& catalog) {
    const Point origin{17000, 5000};
    const auto p = [&](float x, float z) { return origin + Point{x, z}; };
    city.center = origin;
    city.surfaces = Grid(24);
    city.roadBeds = Grid(14);
    city.streetDecks = Grid(20);
    city.viaducts = Grid(32);
    city.cuts = Grid(32);
    city.crossings.clear();
    city.signage = {};
    const auto road = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 18;
        r.limit = 40;
        r.forward = r.backward = 2;
        return r;
    };
    auto& graph = city.graph;
    graph.build({road(p(0, 180), origin), road(origin, p(0, -180)), road(origin, p(-180, 0)),
                 road(origin, p(180, 0))});
    graph.signals.push_back({origin, {0, -1}, 0});
    graph.nodes[graph.roads[0].to].signal = 0;
    graph.stops.push_back({p(-3.5f, 10), {0, -1}, 7, 0, false, origin, 7, {0, 1}});
    const Ring walk{p(-12, 14), p(-7.5f, 14), p(-7.5f, 170), p(-12, 170)};
    city.surfaces.add(int(city.polygons.size()), walk[0], walk[2]);
    city.polygons.push_back({Feature::Walk, {walk}});
    city.signage.roads = {{{"", ""}, 0, "1", {p(0, 180), p(0, -180)}},
                          {{"東西通り", "East-West"}, 1, "12", {p(-180, 0), p(180, 0)}}};
    city.signage.mapped = {{origin, {0, -1}, {"上野;大手町", "Ueno;Otemachi"}, "1"},
                           {origin, {-1, 0}, {"半蔵門", "Hanzomon"}, ""},
                           {origin, {1, 0}, {"日本橋", "Nihonbashi"}, ""}};
    const auto clear = [](Point, float) { return true; };
    auto boards = planGuides(city, catalog, clear);
    require(boards.size() == 1 && boards[0].exits.size() == 3,
            "an arterial approach gets its three legal exits");
    const auto& board = boards.front();
    require(board.kerb && distance(board.pole, p(-8.4f, 65)) < .025f && std::abs(board.setback - .9f) < .025f,
            "guide pole is setback from the surveyed kerb, even when the road width disagrees");
    require(board.exits[0].name.ja == "上野" && board.exits[0].second.en == "Otemachi" &&
                board.exits[0].shield == "N1",
            "an explicit destination wins and the national route number stays on the arrow");
    auto pages = paintGuides(boards);
    require(
        pages.size() == 1 && pages.front().size() == 512 * 512 * 4 &&
            std::equal(pages[0].begin(), pages[0].begin() + 512 * 256 * 4, pages[0].begin() + 512 * 256 * 4),
        "an unpaired board has an opaque duplicate across the last mip seam");
    const auto map = paintAreaMap(city, catalog, origin);
    const auto nextMap = paintAreaMap(city, catalog, p(80, 0));
    const auto centerPixel = 4 * (274 * 512 + 256);
    require(map.size() == 512 * 512 * 4 && map[centerPixel] > 190 && map[centerPixel + 1] < 80 &&
                map[centerPixel + 2] < 80 && map[centerPixel + 3] == 255 && map != nextMap,
            "area maps mark their own location and the street grid moves with the board");
    require(sheetCount(0) == 0 && sheetCount(3) == 2 &&
                sheetCount(guidePages * guidesPerPage) + 8 <= signPages,
            "map sheets leave the last half-used road sign intact");
    const auto moved =
        planGuides(city, catalog, [&](Point point, float) { return distance(point, board.pole) > 5; });
    require(moved.size() == 1 && std::abs(moved[0].pole.z - origin.z - 55) < .03f,
            "an occupied site tries the next surveyed position");
    graph.roads[2].forward = 0;
    const auto oneWay = planGuides(city, catalog, clear);
    require(oneWay.size() == 1 && oneWay[0].exits.size() == 2 &&
                std::none_of(oneWay[0].exits.begin(), oneWay[0].exits.end(),
                             [](const auto& e) { return e.angle > 30; }),
            "a one-way inflow cannot be advertised as a left turn");
    require(planGuides(city, catalog, [](Point, float) { return false; }).empty(),
            "a board is omitted if all its pole sites are occupied");
}
void checkSignalBases(City& city, const Catalog& catalog) {
    const Point origin{17800, 5000};
    const auto p = [&](float x, float z) { return origin + Point{x, z}; };
    city.center = origin;
    city.surfaces = Grid(24);
    city.junctions = Grid(40);
    city.crossings.clear();
    city.kerbs = {};
    city.signage = {};
    Road road;
    road.a = p(0, -80);
    road.b = p(0, 80);
    road.width = 7;
    road.forward = road.backward = 1;
    city.graph.build({road});
    city.graph.signals.push_back({origin, {0, 1}, 0});
    city.graph.stops.push_back({p(0, -8), {0, 1}, 3.25f, 0, false, origin, 8, {0, 1}});
    const auto addSurface = [&](Feature::Kind kind, const Ring& points) {
        city.surfaces.add(int(city.polygons.size()), points[0], points[2]);
        city.polygons.push_back({kind, {points}});
    };
    addSurface(Feature::Junction, {p(-50, -50), p(50, -50), p(50, 50), p(-50, 50)});
    const auto square = planStreet(city, catalog);
    require(square.signalIslands.size() == 1 && square.heads.size() == 1 &&
                distance(square.signalIslands[0], square.heads[0].base) < .01f &&
                city.roadGap(square.heads[0].base) >= StreetPlan::islandRadius + .6f,
            "a broad paved square gets a raised signal base clear of the full lane width");
    addSurface(Feature::Walk, {p(5, -25), p(8, -25), p(8, 30), p(5, 30)});
    const auto curb = planStreet(city, catalog);
    require(curb.signalIslands.empty() && curb.heads.size() == 1 && city.onSidewalk(curb.heads[0].base),
            "an available pavement on either side takes priority over building a signal island");
    // The 電柱 are planned first, from what the hour leaves alone; a post keeps off them (City.cpp).
    poles::Plan utility;
    poles::Site pole;
    pole.p = curb.heads[0].base;
    utility.poles.push_back(pole);
    const auto aside = planStreet(city, catalog, utility);
    require(aside.heads.size() == 1 &&
                distance(aside.heads[0].base, pole.p) >= poles::FURNITURE_CLEARANCE - 1e-3f &&
                aside.utility.poles.size() == 1 && aside.utility.poles[0].p == pole.p,
            "a signal pole keeps FURNITURE_CLEARANCE off a 電柱 on its spot, which the plan carries on");
}
void checkKerbside(City& city, const Catalog& catalog) {
    const Point origin{22000, 4000};
    const auto p = [&](float x, float z) { return origin + Point{x, z}; };
    city.center = origin;
    city.survey = {};
    city.signage = {};
    city.graph = {};
    city.junctions = Grid(40);
    city.cuts = Grid(32);
    city.streetDecks = Grid(20);
    city.roadBeds = Grid(14);
    city.buildingGrid = Grid(35);
    city.surfaces = Grid(24);
    city.buildings.clear();
    city.trees.clear();
    city.crossings.clear();
    city.buildWalkways();
    Road main;
    main.a = p(-245, 0);
    main.b = p(245, 0);
    main.width = 8;
    main.limit = 30;
    main.name = "商店街";
    city.graph.build({main});
    for (int side : {-1, 1}) {
        const Ring outline{p(-225, 9 * side), p(225, 9 * side), p(225, 19 * side), p(-225, 19 * side)};
        auto& b = city.buildings.emplace_back();
        b.top = 11;
        for (size_t i = 0; i < outline.size(); ++i) {
            b.box.add(outline[i]);
            b.walls.emplace_back(outline[i], outline[(i + 1) % outline.size()]);
        }
        city.buildingGrid.add(int(city.buildings.size()) - 1, b.box.lo, b.box.hi);
    }
    const auto furnish = [&] {
        city.furniture.clear();
        city.obstacles = Grid(30);
        city.walls.clear();
        for (const auto& b : city.buildings)
            for (const auto& [a, c] : b.walls)
                city.addWall(a, c, -1, b.top);
        kerbside::furnish(city, catalog);
    };
    city.street = {};
    furnish();
    const auto expected = city.furniture;
    require(!expected.empty(), "a street with room between the walls and the road receives shopfronts");
    for (const auto& item : expected) {
        for (const auto c : item.corners())
            require(!city.inBuilding(c, item.y) && city.roadGap(c) > 0,
                    "the whole footprint fits off the road and outside the building");
        const auto edge = item.corners().front();
        if (item.solid())
            require(city.blocked(edge, item.y, .05f),
                    "a solid object's footprint participates in collision tests");
    }
    const auto struck = [](const kerbside::Part& part) {
        return kerbside::Item{&part, {}, {0, 1}}.struckAs();
    };
    require(struck(kerbside::fence) == Struck::Post && struck(kerbside::postbox) == Struck::Post &&
                struck(kerbside::kei) == Struck::Building,
            "a car strikes a guard fence or a post box as a post, a parked car as a wall");
    for (const auto* part :
         {&kerbside::pot, &kerbside::planter, &kerbside::noboriA, &kerbside::noboriB, &kerbside::standBoard})
        require(struck(*part) == Struck::Ground,
                "a pot, a planter, a flag or a board, which a car runs over on the Web, is no accident");
    const kerbside::Item rack{&kerbside::bikeRack, {}, {0, 1}}, bike{&kerbside::bike, {}, {0, 1}};
    require(!rack.solid() && bike.solid() && bike.struckAs() == Struck::Post,
            "a bicycle rack is struck as the bicycles in it, each a post");
    int trodden = 0;
    for (const auto& item : expected) {
        const bool counted = item.part->collides || !item.solid();
        if (counted)
            continue;
        ++trodden;
        const auto c = item.corners();
        require(std::any_of(city.walls.begin(), city.walls.end(),
                            [&](const auto& wall) {
                                return wall.a == c[0] && wall.b == c[1] && wall.what == Struck::Ground;
                            }),
                "what the Web's car runs over still stops this one, by walls that are not counted");
    }
    require(trodden > 0, "the street has pots, flags or boards to check");
    const auto postWalls = std::count_if(city.walls.begin(), city.walls.end(),
                                         [](const auto& wall) { return wall.what == Struck::Post; });
    const auto thinItems = std::count_if(expected.begin(), expected.end(), [](const auto& item) {
        return item.solid() && item.struckAs() == Struck::Post;
    });
    require(postWalls == 4 * thinItems && thinItems > 0,
            "the four walls of each thin object, and no building's, are struck as a post");
    std::reverse(city.buildings.begin(), city.buildings.end());
    city.buildingGrid = Grid(35);
    for (size_t i = 0; i < city.buildings.size(); ++i) {
        const auto& box = city.buildings[i].box;
        city.buildingGrid.add(int(i), box.lo, box.hi);
    }
    furnish();
    require(std::equal(expected.begin(), expected.end(), city.furniture.begin(), city.furniture.end(),
                       [](const auto& a, const auto& b) {
                           return a.p == b.p && a.front == b.front && a.part == b.part && a.tint == b.tint;
                       }),
            "survey arrival order does not change the shopfronts or their colours");
    const auto occupied = expected.front().p;
    city.street.posts.push_back({occupied, {0, 1}, 0, 3, "noEntry"});
    city.street.feet.add(0, occupied, occupied);
    furnish();
    for (const auto& item : city.furniture)
        require(distance(item.p, occupied) >=
                    rules::POST_FOOT_M + .5f * std::hypot(item.width(), item.part->depth),
                "decorations cannot displace a traffic control");
    const Ring walk{p(-18, 5), p(18, 5), p(18, 7), p(-18, 7)};
    city.surfaces.add(int(city.polygons.size()), walk[0], walk[2]);
    city.polygons.push_back({Feature::Walk, {walk}});
    const auto unit = [&](Point q) {
        return kerbside::Item{&kerbside::aircon, q, {0, -1}, city.walkingHeight(q, false), 0xffffff};
    };
    city.furniture = {unit(p(0, 7.85f)), unit(p(4, 8.4f)), unit(p(4, 7.5f)), unit(p(12, 12))};
    kerbside::alignFrontages(city);
    const auto& machine = city.furniture.front();
    const auto level = city.walkingHeight(p(0, 6.9f), false);
    require(machine.rise > .14f && std::abs(machine.y - level) < .002f &&
                std::abs(city.walkingHeight(p(0, 7.25f), false) - level) < .002f,
            "the shopfront plinth and the player share the sidewalk level across a bare gap");
    require(city.furniture[1].rise == 0 && city.furniture[2].rise > 0 && city.furniture[3].rise == 0 &&
                city.walkingHeight(p(2, 7.25f), false) < level - .14f,
            "another object, an unrelated lot or a long setback cannot inherit the sidewalk level");
}
void checkPassingClearance() {
    Graph graph;
    auto& road = graph.roads.emplace_back();
    road.a = {0, 0};
    road.b = {0, 70};
    road.width = road.surveyWidth = 4.3f;
    const auto path = [&](int sign) { return graph.trace({Step{0, sign}}, 0, road.length()); };
    const auto outward = path(1), inbound = path(-1);
    const Point a = outward.sample(30), b = inbound.sample(40);
    require(distance(a, b) >= 2.04f && std::abs(a.x) + .95f < road.width * .5f &&
                std::abs(b.x) + .95f < road.width * .5f && road.laneOffset(1) < 1,
            "opposing paths on a 4.3 m street clear both kerbs and each other without moving lane paint");
    Traffic traffic;
    auto& other = traffic.cars.emplace_back();
    other.pose.p = inbound.sample(23);
    other.pose.yaw = pi;
    other.guide.route = inbound;
    other.guide.along = 23;
    other.speed = 4;
    Pose car;
    car.p = a;
    Guidance pilot;
    pilot.route = outward;
    pilot.along = 30;
    require(traffic.safeSpeed(car, 4, 2.16f, nullptr, &pilot) > 4,
            "two passenger cars can pass on straight paved approaches");
    other.pose.model = "bus";
    require(traffic.safeSpeed(car, 7, 2.16f, nullptr, &pilot) < 7,
            "a wide oncoming vehicle still occupies the narrow road");
    road.backward = 0;
    require(path(1).sample(30).x == 0, "a narrow one-way street keeps its single driving line");
    road.backward = 1;
    road.width = 3.65f;
    require(path(1).sample(30) == road.lanePoint(1, 30), "a single-file road cannot acquire a passing bay");
    road.width = 4.3f;
    road.deck = true;
    require(path(1).sample(30) == road.lanePoint(1, 30), "a deck does not inherit a surface shoulder");
}
void checkLaneClearance(City& city) {
    city.walls.clear();
    city.obstacles = Grid(30);
    Road road;
    road.a = {0, 0};
    road.b = {0, 110};
    road.width = 7.5f;
    city.graph.roads = {road};
    const auto point = [&](float z) { return road.lanePoint(1, z); };
    const auto step = Step{0, 1};
    Route original;
    original.steps.push_back(step);
    original.append(point(0), step);
    original.append(point(110), step);
    city.addWall(point(50) + Point{.82f, 0}, point(58) + Point{.82f, 0}, -1, 9);
    auto route = original;
    fitLaneClearance(city, route, playerBody);
    require(route.steps == original.steps && route.path.front() == original.path.front() &&
                route.path.back() == original.path.back() && route.length() < 110.1f,
            "a curbside adjustment keeps the itinerary, endpoints and a bounded extra distance");
    require(city.collision(point(54), {0, 1}, 0) && route.sample(54).x < point(54).x - .3f,
            "a wall clipping the nominal lane produces a lateral correction on the path");
    Route departure;
    departure.steps.push_back(step);
    departure.append(point(35), step);
    departure.append(point(100), step);
    require(clearDeparture(city, departure, playerBody),
            "a departure that fits after the pilot's lateral adjustment remains available");
    for (int tick = 0; tick * .2f < route.length(); ++tick) {
        const float s = tick * .2f;
        const auto p = route.sample(s);
        const auto dir = unit(route.sample(s + 1) - route.sample(s - 1));
        require(route.stepAt(s) == step && p.x >= playerBody.halfWidth && p.x <= point(0).x + .001f &&
                    std::abs(dir.x) < .075f && !city.collision(p, dir, 0),
                "the approach and departure clear the wall smoothly inside the same lane");
    }
    city.graph.roads[0].deck = true;
    auto deck = original;
    fitLaneClearance(city, deck, playerBody);
    require(deck.path == original.path, "a street obstacle cannot deflect a flyover");
    city.graph.roads[0].deck = false;
    city.addWall(point(50) - Point{.84f, 0}, point(58) - Point{.84f, 0}, -1, 9);
    auto narrow = original;
    fitLaneClearance(city, narrow, playerBody);
    require(narrow.path == original.path,
            "a passage narrower than the car cannot cause an adjacent lane excursion");
    require(!clearDeparture(city, departure, playerBody),
            "a clear starting point cannot hide a lane blocked fifteen metres ahead");
    city.obstacles = Grid(30);
    city.walls.clear();
    city.addWall(point(45), point(65), 5, 20);
    auto clear = original;
    fitLaneClearance(city, clear, playerBody);
    require(clear.path == original.path, "an overhead passage leaves a clear route byte-for-byte unchanged");
    require(clearDeparture(city, departure, playerBody), "an overhead passage does not block a departure");
}
void checkKerbAhead(City& city) {
    // The kerb from tests/kerbAhead.test.ts closes in by 1.06 m over 24 m.
    Road road;
    road.a = {0, 0};
    road.b = {0, -600};
    road.limit = 60;
    resolveLanes(road, 12, {.direction = 1});
    auto& graph = city.graph;
    graph.build({road});
    city.surfaces = Grid(24);
    city.surfaces.add(int(city.polygons.size()), {-6, -600}, {0, 0});
    city.polygons.push_back(
        {Feature::Walk, {{{-6, 0}, {-1.52f, 0}, {-1.52f, -200}, {-.46f, -224}, {-.46f, -600}, {-6, -600}}}});
    Guidance guide;
    guide.install(city, graph.trace({{0, 1}}, 20, 590));
    Driver driver;
    driver.car.p = guide.route.path.front();
    driver.car.yaw = pi;
    driver.speed = 50 / 3.6f;
    float least = 100;
    for (int step = 0; step < 25 * 120 && -driver.car.p.z < 320; ++step) {
        guide.along = guide.route.project(driver.car.p, guide.along - 3, guide.along + 12);
        driver.follow(50 / 3.6f, driver.steerTowards(guide), 1.f / 120, 0);
        const float kerb = mix(1.52f, .46f, saturate((-driver.car.p.z - 200) / 24));
        least = std::min(least, kerb + driver.car.p.x - playerBody.halfWidth);
    }
    require(-driver.car.p.z > 300 && least > .3f, "the body clears a narrowing kerb by 30 cm at 50 km/h");
    city.surfaces = Grid(24);
    city.polygons.pop_back();
}
void checkEntryYield(City& city) {
    const Point origin{23100, 4190};
    const auto road = [&](Point a, Point b, float survey) {
        Road r;
        r.a = origin + a;
        r.b = origin + b;
        r.width = std::min(survey, 7.5f);
        r.surveyWidth = survey;
        r.limit = 40;
        return r;
    };
    auto& graph = city.graph;
    graph.build({road({0, 100}, {0, 3}, 4.3f), road({0, 3}, {}, 4.3f), road({}, {0, -120}, 4.3f),
                 road({}, {120, 0}, 32.5f), road({}, {-120, 0}, 32.5f)});
    const auto crossCar = [&](float from) {
        Pose car;
        car.p = origin + Point{from, from > 0 ? -1.8f : 1.8f};
        car.yaw = from > 0 ? -pi * .5f : pi * .5f;
        return car;
    };
    Traffic traffic;
    traffic.cars.resize(2);
    auto& driver = traffic.cars.front();
    auto& other = traffic.cars.back();
    const auto install = [&](int exit) {
        driver.guide.install(city, graph.trace({{0, 1}, {1, 1}, {exit, 1}}, 80, 90));
        driver.pose.p = driver.guide.route.path.front();
        driver.pose.yaw = pi;
    };
    const auto limit = [&](const Pose& car, float speed = 40 / 3.6f) {
        return traffic.junctionSpeed(graph, driver, car, speed);
    };
    driver.speed = 8;
    for (const int exit : {2, 3, 4}) {
        install(exit);
        const auto& entries = driver.guide.entries;
        require(entries.size() == 1 && std::abs(entries.front().edge - 3.75f) < .01f &&
                    entries.front().waitAt < 17,
                "priority uses the survey width, but the wait point is before the final three-metre piece");
        for (const float from : {-40.f, 40.f}) {
            const auto player = crossCar(from);
            const bool expected = exit != 4 || from > 0;
            require((limit(player) < 100) == expected,
                    "a left turn only yields to the new direction, through and right yield to both");
            other.pose = player;
            other.speed = 40 / 3.6f;
            require((limit(player, 0) < 100) == expected,
                    "traffic vehicles on the crossing road get the same priority as the player");
            other.speed = 0;
        }
    }
    install(2);
    auto away = crossCar(40);
    away.yaw += pi;
    auto raised = crossCar(-40);
    raised.height += 6;
    require(limit(away) == 100 && limit(raised) == 100 && limit(crossCar(150)) == 100 &&
                limit(crossCar(40), 0) == 100 && limit(crossCar(40), 2) == 100,
            "departing, separated, distant, stopped or late arrivals do not hold an entry");
    driver.guide.along = driver.guide.entries.front().waitAt;
    require(limit(crossCar(10)) == 100, "a vehicle already entering must clear the junction");
    graph.nodes[graph.roads[1].to].signal = 0;
    install(2);
    require(driver.guide.entries.empty(), "a signal controls its own junction");

    graph.nodes[graph.roads[1].to].signal = -1;
    graph.roads[3].surveyWidth = graph.roads[4].surveyWidth = 4.3f;
    graph.roads[3].width = graph.roads[4].width = 4.3f;
    install(2);
    require(driver.guide.entries.empty(), "an equal-width crossing has no wide-road priority");
    graph.stops.push_back({driver.pose.p + Point{0, -3}, {0, -1}, 4.3f, -1, true, origin});
    driver.guide.lines = {{3, 0}};
    driver.speed = 0;
    traffic.replenish = 10;
    const auto incoming = crossCar(20);
    for (int i = 0; i < 75; ++i)
        traffic.tick(city, {incoming, 40 / 3.6f}, i / 30.f, 1 / 30.f);
    require(driver.guide.along == 0 && driver.speed == 0,
            "the elapsed stop interval cannot release a car into crossing traffic");
    auto behind = incoming;
    behind.p = driver.pose.p + Point{0, 10};
    behind.yaw = driver.pose.yaw;
    require(limit(behind) == 100 && limit(incoming, 0) == 100,
            "a follower and a standing player do not extend the stop");
    traffic.tick(city, {away, 40 / 3.6f}, 2.5f, 1 / 30.f);
    require(driver.speed > 0, "the traffic car departs once the player has passed");
}
void checkRightTurn(City& city) {
    Route arc;
    for (Point p : Ring{{-2.25f, 4},
                        {-2, 2},
                        {-1, 0},
                        {.5f, -1.5f},
                        {2.5f, -2.25f},
                        {6, -2.25f},
                        {10, -2.25f},
                        {14, -2.25f}})
        arc.append(p);
    const auto crosses = [&](Point p, Point direction, float speed = 4.f) {
        return crossesTurn(arc, 0, arc.length(), p, direction, speed);
    };
    const float h = std::sqrt(.5f);
    require(crosses({-10, -2.25f}, {1, 0}) && crosses({6.75f - 4.5f * h, -6.75f + 4.5f * h}, {h, h}),
            "a side street or an opposing left turn can cross our exit");
    require(!crosses({9, -2.25f}, {1, 0}) && !crosses({4, -6}, {h, h}, 0) && !crosses({2.25f, 8}, {0, 1}),
            "an aligned leader, a stopped vehicle or one moving away cannot lock a turn");
    require(crosses({10, -15}, {0, 1}) && !crosses({10, -40}, {0, 1}),
            "only a vehicle within the forecast horizon can hold a turn");

    const Point origin{23100, 4190};
    const auto at = [&](float east, float north) { return origin + Point{east, -north}; };
    const auto road = [&](float x1, float z1, float x2, float z2, float width) {
        Road r;
        r.a = at(x1, z1);
        r.b = at(x2, z2);
        r.width = width;
        r.limit = 40;
        return r;
    };
    city.center = origin;
    city.survey = {};
    city.roadBeds = Grid(14);
    city.streetDecks = Grid(20);
    city.cuts = Grid(32);
    city.junctions = Grid(40);
    city.graph.build(
        {road(0, -160, 0, 0, 20), road(0, 0, 0, 200, 20), road(-120, 0, 0, 0, 5), road(0, 0, 120, 0, 5)});
    // Same three gaps as rightTurnAcross.test.ts, with no access to the other drivers' plans.
    for (const int lead : {14, 16, 18}) {
        Traffic traffic;
        traffic.cars.resize(2);
        auto& through = traffic.cars[0];
        auto& side = traffic.cars[1];
        through.pose.yaw = 0;
        through.speed = 8;
        side.pose.yaw = pi * .5f;
        side.speed = 15 / 3.6f;
        Guidance guide;
        guide.install(city, city.graph.trace({{0, 1}, {3, 1}}, 145, 90));
        require(guide.turns.size() == 1, "the crossing is a single right turn");
        Driver self;
        self.car.p = guide.route.path.front();
        self.car.yaw = pi;
        bool stood = false;
        std::optional<float> departure;
        float nearestCar = 1e5f;
        constexpr float dt = 1.f / 120;
        for (int tick = 0; tick < 120 * 40 && guide.remaining() >= .7f; ++tick) {
            const float t = tick * dt;
            through.pose.p = at(2.5f, 48 - 8 * t);
            side.pose.p = at(-lead + (t - 6) * side.speed, 1.25f);
            guide.along = guide.route.project(self.car.p, guide.along - 3, guide.along + 12);
            const auto turn = self.steerTowards(guide);
            const float safe = traffic.safeSpeed(self.car, self.speed, 2.16f, nullptr, &guide);
            self.follow(std::min(guide.speedFor(city, t, self.speed, 2.16f, dt), safe), turn, dt, 0);
            const bool waiting = distance(self.car.p, origin) < 12 && self.speed < .1f;
            stood |= waiting;
            const bool movedOff = stood && !departure && self.speed > 1;
            if (movedOff)
                departure = side.pose.p.x - origin.x;
            nearestCar = std::min(nearestCar, distance(self.car.p, side.pose.p));
            require(!traffic.collision(self.car), "a right turn must clear both crossing vehicles");
        }
        require(departure && *departure > 0 && nearestCar > 6 && guide.remaining() < 1,
                "at Miharabashi the car waits for both directions, then completes the turn");
    }
}
void checkTerraces(City& city) {
    const Point origin{19800, 8200};
    city.center = origin;
    city.cuts = Grid(32);
    city.roadBeds = Grid(14);
    city.terraces = Grid(12);
    city.retaining.clear();
    city.crossings.clear();
    city.kerbs = {};
    city.survey = {};
    city.water = {};
    const auto street = [&](float x, float height) {
        Road road;
        road.a = origin + Point{x, -18};
        road.b = origin + Point{x, 18};
        road.y0 = road.y1 = height;
        road.width = 6;
        return road;
    };
    city.graph.build({street(-5, 2), street(5, 6), street(15, 6)});
    city.indexRoadSurfaces();
    const auto west = city.terrainHeight(origin - Point{.01f, 0});
    const auto east = city.terrainHeight(origin + Point{.01f, 0});
    require(std::abs(east - west) < .1f && west > 2 && east < 6,
            "opposite shoulders have no height jump at the nearest-road boundary");
    city.buildRetainingWalls();
    require(!city.retaining.empty(), "two parallel streets at different levels need a retaining face");
    for (const auto& [a, b] : city.retaining) {
        const auto mid = (a.face + b.face) * .5f;
        const auto walk = (a.edge + b.edge + b.face) / 3.f;
        const auto height = (a.upper + b.upper * 2) / 3.f;
        require(mid.x < origin.x + 2 && city.roadGap(mid) >= .4f && city.blocked(mid, 2, .15f),
                "only the steep side has a collision barrier and it leaves the lanes clear");
        require(std::abs(city.walkingHeight(walk, false) - height) < .01f,
                "the upper walkway follows the same triangle as its visible cap");
    }
}
// The tidal water and its shore walls (12d): which basins take the tide, the spring high water the
// walls clear, the wet band up to the tide line, and the share each water vertex carries to the shader.
void checkTidalWater(City& city, const Catalog& catalog, const Materials& materials, Point center) {
    auto& water = city.water;
    const auto at = [&](float x, float z) { return center + Point{x, z}; };
    for (size_t i = 0; i < water.levels.size(); ++i)
        require(water.tide(int(i)) == 1 && water.high(int(i)) == rules::TK_MEAN + tide::AMPLITUDE,
                "a basin between lowland banks takes the whole tide and its high water is the spring tide's");
    require(water.tide(water.basin(at(-8, 0))) == water.tide(water.basin(at(22, 0))),
            "two halves of a canal split at a tile seam take the same share of the tide");
    const auto low = water.face(0, .3f);
    require(low.top == water.high(0) + rules::WALL_CLEAR && low.wet == low.top &&
                low.bottom == rules::TK_MEAN - rules::WALL_DEPTH,
            "on a low bank the wall stands to the high water's clearance and is wet to its top");
    const auto tall = water.face(0, 5);
    require(std::abs(tall.top - 4.86f) < 1e-4f && tall.wet == water.high(0) + rules::WET_LINE,
            "under a high bank the wall meets the ground and is wet only up to the tide line");
    const auto onWater = water.nearby(at(-8, 0), 5), onIsland = water.nearby(at(-5, 0), 5);
    require(onWater && onWater->distance == 0 && onIsland && std::abs(onIsland->distance - 2) < 1e-3f &&
                !water.nearby(at(-30, 0), 10) &&
                std::abs(water.nearby(at(-30, 0), 25)->distance - 20) < 1e-3f,
            "the nearest water is 0 m away on it, and the distance to its edge from the land");

    // A survey of banks 10 m high: the water is held 1.5 m under them and does not take the tide.
    const auto saved = city.survey;
    city.survey.terrain = {
        std::make_shared<const DEM>(DEM{Tile::at(center, 15), vector<float>(256 * 256, 10)})};
    water.build(city);
    for (size_t i = 0; i < water.levels.size(); ++i)
        require(water.tide(int(i)) == 0 && water.levels[i] == 8.5f && water.high(int(i)) == water.levels[i],
                "a basin held by high banks takes none of the tide and its high water is its level");
    city.survey = saved;
    water.build(city);

    // Pretend the second box is held, to see each water vertex carry its own basin's share.
    const int held = water.basin(at(22, 0));
    require(held != water.basin(at(-8, 0)), "the two boxes are separate basins");
    water.tides[size_t(held)] = 0;
    const Scene scene(city, catalog, materials, Scene::Usage::Inspect);
    int tidalVertices = 0, heldVertices = 0;
    struct Seen {
        float y;
        bool wet;
    };
    std::map<std::pair<int, int>, vector<Seen>> walls;
    const auto key = [](F3 p) { return std::pair{int(std::round(p.x * 100)), int(std::round(p.z * 100))}; };
    const auto wet = rgb(rules::WALL_WET, -.5f);
    for (const auto& chunk : scene.chunks) {
        const auto& mesh = chunk.mesh;
        for (size_t i = 0; i + 2 < mesh.indices.size(); i += 3) {
            const auto& first = mesh.vertices[mesh.indices[i]];
            if (first.kind != Water)
                continue;
            F3 middle{};
            for (size_t k = 0; k < 3; ++k)
                middle += mesh.vertices[mesh.indices[i + k]].p / 3.f;
            const int basin = water.basin({middle.x, middle.z});
            if (basin < 0)
                continue;
            const bool isHeld = basin == held;
            for (size_t k = 0; k < 3; ++k)
                require(mesh.vertices[mesh.indices[i + k]].color.w == (isHeld ? 0.f : 1.f),
                        "a water vertex carries its basin's share of the tide, 0 for held water");
            ++(isHeld ? heldVertices : tidalVertices);
        }
        for (const auto& v : mesh.vertices) {
            const bool face =
                v.kind == Concrete && v.color.w == -.5f && distance({v.p.x, v.p.z}, at(10, 0)) < 40;
            if (face)
                walls[key(v.p)].push_back({v.p.y, simd_equal(v.color, wet)});
        }
    }
    require(tidalVertices > 0 && heldVertices > 0, "both boxes are drawn as water");
    // Why skip the corners the two boxes share: both basins' walls end on that point.
    std::map<std::pair<int, int>, std::set<int>> owners;
    for (const auto& bank : water.banks)
        for (const auto end : {bank.a, bank.b})
            owners[key(xyz(end, 0))].insert(bank.basin);
    int checked = 0;
    bool concreteShows = false;
    for (const auto& bank : water.banks) {
        if (owners[key(xyz(bank.a, 0))].size() > 1)
            continue;
        const auto f = water.face(bank.basin, city.terrainHeight(bank.a));
        const auto it = walls.find(key(xyz(bank.a, 0)));
        require(it != walls.end(), "every shore point has its wall face");
        bool bottom = false, line = false, top = false;
        for (const auto& seen : it->second) {
            bottom |= seen.wet && std::abs(seen.y - f.bottom) < 1e-4f;
            line |= seen.wet && std::abs(seen.y - f.wet) < 1e-4f;
            top |= std::abs(seen.y - f.top) < 1e-4f && !seen.wet;
            concreteShows |= !seen.wet && seen.y > f.wet + 1e-4f;
            require(seen.y >= f.bottom - 1e-4f && seen.y <= f.top + 1e-4f, "the face spans bottom to top");
        }
        require(bottom && line && top,
                "a wall face is wet from below the low water to the tide line, then concrete to its top");
        const bool isHeld = bank.basin == held;
        require(f.top >= water.high(bank.basin) + rules::WALL_CLEAR - 1e-4f &&
                    f.wet == std::min(f.top, water.high(bank.basin) + rules::WET_LINE) &&
                    (isHeld ? f.wet < f.top : f.wet == f.top),
                "the wall clears its basin's high water, held or tidal");
        ++checked;
    }
    require(checked > 10 && concreteShows, "the held box's walls show concrete above the wet band");
    water.tides[size_t(held)] = 1;
}
void checkWater(City& city, const Catalog& catalog, const Materials& materials) {
    const Point center{23600, 3000};
    city.center = center;
    city.survey = {};
    city.water = {};
    city.cuts = Grid(32);
    city.streetDecks = Grid(20);
    city.roadBeds = Grid(14);
    city.openCuts = 0;
    const auto at = [&](float x, float z) { return center + Point{x, z}; };
    const auto box = [&](float x, float z, float w, float d) {
        return Ring{at(x, z), at(x + w, z), at(x + w, z + d), at(x, z + d)};
    };
    city.polygons = {{Feature::Water, {box(-10, -10, 20, 20), box(-7, -2, 4, 4)}},
                     {Feature::Water, {box(10, -10, 20, 20)}}};
    auto& water = city.water;
    water.build(city);
    require(!water.level(at(-5, 0)) && !water.level(at(32, 0)) && water.level(at(-8, 0)) == rules::TK_MEAN &&
                water.level(at(-8, 0)) == water.level(at(22, 0)),
            "water polygon holes and shared levels survive a tile seam");
    checkTidalWater(city, catalog, materials, center);
    float perimeter = 0;
    for (const auto& edge : water.banks)
        perimeter += distance(edge.a, edge.b);
    require(std::abs(perimeter - 136) < .01f, "the island has banks and the shared tile boundary has none");
    const auto lowBank = water.bankHeight(at(-11, 0), -1);
    const float tidalCrest = water.high(water.basin(at(-8, 0))) + rules::WALL_CLEAR;
    require(lowBank >= tidalCrest - 1e-4f && water.bankHeight(at(-11, 0), 8) == 8 &&
                water.bankHeight(at(-30, 0), -1) == -1,
            "a channel-bed pixel on land is raised clear of the spring high water without lowering a high "
            "bank or modifying inland terrain");
    for (const auto& bank : water.banks)
        require(std::min(bank.topA, bank.topB) >= water.high(bank.basin) + rules::WALL_CLEAR - 1e-4f,
                "a tidal bank's crest stands clear of the spring high water, as its wall's top does");
    for (const auto& a : water.banks) {
        const auto width = Waterways::Shore::capWidth;
        require(std::abs(dot(a.backA - a.a, a.out) - width) < .002f &&
                    std::abs(dot(a.backB - a.b, a.out) - width) < .002f &&
                    dot(a.backB - a.backA, a.b - a.a) > 0,
                "the coping retains its width round the island and on both sides of the tile join");
        for (const auto& b : water.banks)
            if (distance(a.b, b.a) < .001f)
                require(a.topB == b.topA && a.backB == b.backA,
                        "a joint shares the entire landward edge including the top of the embankment");
    }
    const auto landArea = [&](Waterways::Footprint triangle) {
        vector<Ring> faces;
        require(water.clip(triangle, faces), "terrain ends at the channel");
        double area = 0;
        for (const auto& face : faces)
            for (size_t j = 2; j < face.size(); ++j)
                area += .5 * std::abs(cross(face[j - 1] - face[0], face[j] - face[0]));
        return area;
    };
    const auto frame = box(-15, -15, 50, 30);
    const double area = landArea({frame[0], frame[1], frame[2]}) + landArea({frame[0], frame[2], frame[3]});
    require(std::abs(area - (1500 - 800 + 16)) < .07,
            "clipping conserves the exact area of the shore and island");
    Road highway;
    highway.a = at(-20, 5);
    highway.b = at(40, 5);
    highway.width = 8;
    highway.y0 = highway.y1 = 12;
    highway.deck = true;
    Road crossing;
    crossing.a = at(0, -20);
    crossing.b = at(0, 20);
    crossing.width = 12;
    city.polygons.push_back({Feature::Island, {box(-8, 5, 35, .7f)}});
    city.polygons.push_back({Feature::Island, {box(0, -9, .7f, 18)}});
    city.polygons.push_back({Feature::Island, {box(-8, 20, 35, .7f)}});
    city.polygons.push_back({Feature::Carriageway, {box(-8, 5, 35, 5.5f)}});
    removeViaductPavement(city, std::array{highway, crossing});
    require(city.polygons.size() == 4 && city.polygons[2].rings[0][0].z == at(0, -9).z,
            "only the median and carriageway following the overhead motorway are suppressed");
    city.polygons.push_back({Feature::Island, {box(-8, 5, 35, .7f)}});
    auto parallel = highway;
    parallel.deck = false;
    parallel.y0 = parallel.y1 = 3;
    removeViaductPavement(city, std::array{highway, parallel});
    require(city.polygons.size() == 5, "a parallel street bridge retains its own median");
    const auto crossingPieces = [&] {
        vector<Road> pieces;
        for (int x = -50; x < 70; x += 10) {
            auto& road = pieces.emplace_back();
            road.a = at(x, 5);
            road.b = at(x + 10, 5);
            if (x == 40) {
                road.elevation = 1;
                road.bridge = road.landA = road.landB = true;
            }
            road.width = 7;
            road.limit = 40;
        }
        return pieces;
    };
    // The same crossing over held water (no tide): the deck keeps to the level's clearance, not the tide's.
    const auto shares = water.tides;
    std::fill(water.tides.begin(), water.tides.end(), 0.f);
    city.graph.build(crossingPieces());
    fitRiverCrossings(city);
    int heldDecks = 0;
    for (const auto& r : city.graph.roads) {
        const auto mid = (r.a + r.b) * .5f;
        const int basin = water.basin(mid);
        if (!r.waterDeck || basin < 0)
            continue;
        ++heldDecks;
        require(std::abs(r.height(mid) - (water.levels[size_t(basin)] + rules::DECK_CLEARANCE)) < 1e-3f,
                "a deck over held water clears its level by DECK_CLEARANCE and is not raised by the tide");
    }
    require(heldDecks >= 2, "the held crossing has deck pieces over the water");
    water.tides = shares;
    city.graph.build(crossingPieces());
    fitRiverCrossings(city);
    city.indexRoadSurfaces();
    const auto& roads = city.graph.roads;
    int decks = 0, tidalDecks = 0;
    for (size_t i = 0; i < roads.size(); ++i) {
        const auto& r = roads[i];
        if (i > 0)
            require(std::abs(r.y0 - roads[i - 1].y1) < 1e-4,
                    "water crossings do not step at survey boundaries");
        require(std::abs(r.y1 - r.y0) <= r.length() * rules::BANK_RAMP + .0001f,
                "approach rises within ramp grade");
        if (!r.waterDeck)
            continue;
        ++decks;
        const auto mid = (r.a + r.b) * .5f;
        const float level = r.height(mid);
        require(level >= rules::TK_MEAN + rules::DECK_CLEARANCE - .001f && r.form() == RoadForm::Bridge,
                "the street clears water even with no elevation tag");
        const int basin = water.basin(mid);
        tidalDecks += basin >= 0;
        require(basin < 0 || (water.tide(basin) == 1 &&
                              level >= rules::TK_MEAN + tide::AMPLITUDE + rules::DECK_CLEARANCE - .001f),
                "a deck over tidal water clears the spring high water by DECK_CLEARANCE");
        require(std::abs(city.surfaceHeight(mid + Point{0, 4}) - level) < .001f,
                "a bridge sidewalk shares the deck height");
    }
    require(decks >= 4 && tidalDecks >= 2 && !roads.front().waterDeck && !roads.back().waterDeck,
            "the river crossing ends at the banks");
    require(std::abs(deckProfile(3, 5, 0, 100, 50) - 4.6f) < 1e-4 && deckProfile(3, 5, 0, 100, 0) == 3,
            "deck camber leaves both bank heights intact");
}
// The street trees' vertices carry what Drive.metal folds by (Assets.cpp treeMark): a leaf card's turn
// to fall, wood and the fine twigs apart, and a grey the season colours, near and far alike.
void checkTreeModels(const Assets& assets) {
    for (size_t form = 0; form < std::size(rules::trees::formNames); ++form)
        for (const int level : {0, 2}) {
            int leaves = 0, wood = 0, twigs = 0;
            bool grey = true;
            for (const auto& vertex :
                 assets.models.at(season::treeNode(season::Form(form), level)).vertices) {
                if (vertex.kind != Foliage)
                    continue;
                const float w = vertex.color.w;
                const bool leaf = w >= .02f && w <= 1;
                leaves += leaf;
                wood += w == -1;
                twigs += w == -2;
                if (leaf)
                    grey &= vertex.color.x == vertex.color.y && vertex.color.y == vertex.color.z;
            }
            require(leaves > 0 && wood > 0 && twigs > 0,
                    "every crown, near and far, has leaf cards, wood and fine twigs told apart");
            require(grey, "a leaf card's ground is a grey, so the season's colour is not muddied");
        }
}
// A tree's instance carries its leaves of the day (objectsFor): bare いちょう with its fine twigs in late
// January, full and green in June, yellow on its 黄葉日; other things are drawn as they were placed.
void checkTreeDress(const Scene& scene, const City& city, const Materials& materials) {
    const auto ginkgo = season::treeKindOf("イチョウ").kind;
    const Placement* tree = nullptr;
    for (const auto& prop : scene.props)
        if (!tree && prop.tree == ginkgo)
            tree = &prop;
    require(tree, "the start has a planted いちょう");
    const Placement* other = nullptr;
    for (const auto& prop : scene.props) {
        const bool near = !prop.tree && distance(prop.p, tree->p) < 60 && prop.range > 80;
        if (!other && near)
            other = &prop;
    }
    require(other, "the start has something other than a tree by the いちょう");
    Frame frame;
    frame.showCar = false;
    frame.camera.eye = xyz(tree->p, 1.6f);
    const auto find = [](const Instances& objects, const string& model,
                         const Placement& prop) -> const Object* {
        for (const auto& [key, group] : objects) {
            if (key != model)
                continue;
            for (const auto& object : group)
                if (simd_equal(object.transform, prop.object.transform))
                    return &object;
        }
        return nullptr;
    };
    // One renderer slot's dresses, kept from day to day as a slot keeps them.
    TreeDresses kept;
    const auto on = [&](int month, int day) {
        frame.day = season::dayOfYear(month, day);
        Instances objects, cached;
        objectsFor(objects, scene, city, frame, materials);
        objectsFor(cached, scene, city, frame, materials, &kept);
        const auto* dressedTree = find(objects, tree->model, *tree);
        const auto* plain = find(objects, other->modelAt(frame.hour), *other);
        require(dressedTree && plain, "the いちょう and its neighbour are drawn");
        const auto* keptTree = find(cached, tree->model, *tree);
        require(keptTree && simd_equal(keptTree->tint, dressedTree->tint) &&
                    simd_equal(keptTree->lights, dressedTree->lights),
                "a renderer's kept dresses follow the day as a tree dressed afresh does");
        require(simd_equal(plain->tint, other->object.tint) &&
                    simd_equal(plain->lights, other->object.lights),
                "what is not a tree keeps the tint and the lights it was placed with");
        return *dressedTree;
    };
    const auto january = on(1, 25);
    require(january.tint.w == 0 && january.lights.x == 0,
            "いちょう is bare in late January and shows its fine twigs");
    const auto june = on(6, 15);
    require(june.tint.w >= .95f && june.lights.x == 1,
            "いちょう is in full leaf in June, its fine twigs hidden");
    const auto yellow = on(11, 23);
    require(yellow.tint.x > yellow.tint.y && yellow.tint.y > yellow.tint.z,
            "いちょう is yellow on its 黄葉日");
    const auto again = on(11, 23);
    require(simd_equal(again.tint, yellow.tint) && simd_equal(again.lights, yellow.lights),
            "the same scene and day dress a tree the same each time");
}
// The survey's species reach the planted trees through City::trees, and a species with no model is
// left out where the same tree would otherwise stand (Builder::trees).
void checkTreePlanting(City& city, const Catalog& catalog, const Materials& materials) {
    const auto unnamed = season::treeKindOf("").kind;
    for (const auto& tree : city.trees) {
        const bool named = size_t(tree.species) < catalog.treeKinds.size();
        require(tree.kind == (named ? catalog.treeKinds[size_t(tree.species)] : unnamed),
                "each surveyed tree takes the kind of its species' number in the tiles");
    }
    // Any prop, not only a tree's: a tree planted without its kind must still count as standing.
    const auto propAt = [](const Scene& scene, Point p) -> const Placement* {
        for (const auto& prop : scene.props) {
            const bool there = distance(prop.p, p) < .01f;
            if (there)
                return &prop;
        }
        return nullptr;
    };
    // Why only trees with no other surveyed tree within 3 m: a neighbour left out as too close
    // could otherwise stand where the tree under test was.
    const auto alone = [&](size_t i) {
        for (size_t j = 0; j < city.trees.size(); ++j) {
            const bool near = j != i && distance(city.trees[j].p, city.trees[i].p) < 3;
            if (near)
                return false;
        }
        return true;
    };
    const auto ginkgo = season::treeKindOf("イチョウ").kind;
    const Scene before(city, catalog, materials, Scene::Usage::Inspect);
    std::optional<size_t> palm, turned;
    int planted = 0;
    float lowestLook = 1, highestLook = 0;
    for (size_t i = 0; i < city.trees.size(); ++i) {
        const auto* placed = propAt(before, city.trees[i].p);
        if (!placed || !placed->tree || !alone(i))
            continue;
        ++planted;
        require(placed->tree == city.trees[i].kind,
                "a planted surveyed tree carries its own species' kind into the scene");
        require(placed->model == season::treeNode(placed->tree->form, 0) ||
                    placed->model == season::treeNode(placed->tree->form, 2),
                "a planted tree stands in its species' crown, near or far");
        require(placed->look == random01(seedAt(city.trees[i].p)),
                "a planted tree's own number (look) is the one its place gives, as its yaw is");
        lowestLook = std::min(lowestLook, placed->look);
        highestLook = std::max(highestLook, placed->look);
        if (!palm)
            palm = i;
        else if (!turned && city.trees[i].kind != ginkgo)
            turned = i;
    }
    require(palm && turned && planted > 20, "the start has planted surveyed trees of more than one kind");
    checkTreeDress(before, city, materials);
    // An added row takes one species a street: every piece of a street of one name, or with none of
    // one GSI kind in one neighbourhood (the Web's addedRow key), plants the same kind.
    struct Street {
        std::set<std::pair<int, int>> kinds;
        std::set<int> pieces;
    };
    std::map<string, Street> streets;
    for (const auto& prop : before.props) {
        if (prop.row < 0)
            continue;
        const auto& road = city.graph.roads[size_t(prop.row)];
        const string key = road.name.empty()
                               ? "unnamed " + season::addedStreet((road.a + road.b) * .5f, road.guideClass)
                               : road.name;
        streets[key].kinds.insert({int(prop.tree->form), int(prop.tree->leaf)});
        streets[key].pieces.insert(prop.row);
    }
    int namedStreets = 0, unnamedStreets = 0;
    for (const auto& [key, street] : streets) {
        if (street.kinds.size() != 1)
            std::fprintf(stderr, "added row of several species: %s\n", key.c_str());
        require(street.kinds.size() == 1, "every piece of one street's added row is of one species");
        const bool several = street.pieces.size() >= 2;
        if (several)
            ++(key.starts_with("unnamed ") ? unnamedStreets : namedStreets);
    }
    require(namedStreets >= 3 && unnamedStreets >= 1,
            "the start has added rows on several pieces of named and of unnamed streets to compare");
    require(highestLook - lowestLook > .5f, "the planted trees' own numbers differ from tree to tree");
    const auto saved = city.trees;
    city.trees[*palm].kind = std::nullopt;
    city.trees[*turned].kind = ginkgo;
    const Scene after(city, catalog, materials, Scene::Usage::Inspect);
    city.trees = saved;
    require(after.treesWithoutModel == before.treesWithoutModel + 1 && !propAt(after, saved[*palm].p),
            "a tree of a species with no model is left out where it was planted before, and counted");
    const auto* changed = propAt(after, saved[*turned].p);
    require(changed && changed->tree == ginkgo,
            "a tree's kind in City::trees is the kind its Placement carries");
}
// PLATEAU's ellipsoidal heights come down by the geoid of data/geoid.json, as the Web's geoid.ts:
// 東京駅 36.6 m, 千葉駅 34.8 m (EGM2008, the grid's bilinear mean), not one Tokyo constant (36.9 m)
// that sank 千葉市中央区's buildings 2 m into the DEM.
void checkGeoid(const fs::path& root) {
    const auto geoid = Geoid::read(root / "data" / "geoid.json");
    const double tokyo = geoid.undulation(35.681236, 139.767125);
    const double chiba = geoid.undulation(35.613734, 140.112533);
    require(std::abs(tokyo - 36.61) < .05 && std::abs(chiba - 34.83) < .05,
            "the geoid grid gives 東京駅 36.6 m and 千葉駅 34.8 m");
    require(std::abs(Geoid{}.undulation(35.6, 140.1) - rules::GEOID_FALLBACK) < 1e-6,
            "without the grid the undulation is the Web's GEOID_FALLBACK");
    const double edge = geoid.undulation(geoid.lat0 + geoid.dLat * (geoid.nLat - 1) + 1, geoid.lon0 - 1);
    require(std::abs(edge - geoid.values[size_t(geoid.nLat - 1) * size_t(geoid.nLon)]) < 1e-9,
            "outside the grid the undulation is the nearest corner's, as geoid.ts clamps");
}
// 行政処分 and 1 日の終わり (② 02-2): sanctions.ts decideSanction's table, the day end's two steps, the
// course, the days served, the save, the wording filled and the buttons drawn.
void checkSanctions(const Catalog& catalog, const City& city) {
    using enum Sanction::Kind;
    const auto is = [](Sanction s, Sanction::Kind kind, int days, int shortened = 0, int years = 0) {
        return s.kind == kind && s.days == days && s.shortened == shortened && s.years == years;
    };
    require(is(decideSanction(5, 0), None, 0) && is(decideSanction(6, 0), Suspension, 30, 29) &&
                is(decideSanction(9, 0), Suspension, 60, 30) &&
                is(decideSanction(12, 0), Suspension, 90, 45) &&
                is(decideSanction(15, 0), Revocation, 0, 0, 1),
            "without 前歴 6, 9 and 12 points suspend for 30, 60 and 90 days and 15 revoke for a year");
    require(
        is(decideSanction(4, 1), Suspension, 60, 30) && is(decideSanction(10, 1), Revocation, 0, 0, 2) &&
            is(decideSanction(4, 2), Suspension, 150, 70) && is(decideSanction(5, 2), Revocation, 0, 0, 3) &&
            is(decideSanction(3, 3), Suspension, 150, 70) && is(decideSanction(4, 3), Revocation, 0, 0, 3),
        "前歴 lowers the thresholds and lengthens the 欠格期間 up to 3 years");
    require(is(decideSanction(3, 7), Suspension, 150, 70) && is(decideSanction(4, 7), Revocation, 0, 0, 3),
            "any 前歴 past 3 is judged as 3");
    require(fill("{a} と {b}、{a}", {{"a", "x"}, {"b", "y"}}) == "x と y、x" && daysText(29) == "29 日" &&
                yenText(12000) == "12,000 円",
            "fill replaces every {name}, as i18n.t does, and the days and yen are written as the Web's");
    const auto filledWords = {sanctionText(decideSanction(6, 0), 6, 0, false),
                              sanctionText(decideSanction(15, 0), 15, 0, false),
                              sanctionText(decideSanction(6, 0), 6, 0, true)};
    bool whole = true;
    for (const auto& text : filledWords)
        whole = whole && !text.empty() && text.find('{') == string::npos;
    for (const auto& row : dayRows(1234, 2, 2, 0, 9000, 6, 1))
        whole = whole && row.value.find('{') == string::npos;
    require(whole, "every {name} of the loaded wording is filled");
    const auto rows = dayRows(1234, 2, 2, 0, 9000, 6, 1);
    require(rows.size() == 4 && rows[0].value == "1.2 km" &&
                rows[1].value == "2 件（検挙 2 件・未検挙 0 件）" && rows[2].value == "9,000 円" &&
                rows[3].value == "6 点（前歴 1 回）",
            "今日の記録 reads as the Web's #day-stats, every ticket 検挙");
    require(sanctionText(decideSanction(6, 0), 6, 0, false)
                    .starts_with("免許停止 30 日（累積 6 点・前歴 0 回）") &&
                sanctionText(Sanction{Suspension, 1, 0, 0}, 6, 0, true) ==
                    "講習を受けました。免許停止は 1 日になりました。",
            "the suspension and the course read as ja.ts dayEnd.suspension and dayEnd.courseTaken");
    require(licenceLine(5, 0, 0, true).empty() && licenceLine(5, 0, 0, false) == "安全運転を続けましょう" &&
                licenceLine(4, 1, 0, true) == "免許停止の対象" && licenceLine(4, 1, 0, false) == "免許停止" &&
                licenceLine(10, 1, 0, true) == "免許取消の対象" &&
                licenceLine(10, 1, 0, false) == "免許取消" &&
                licenceLine(0, 1, 29, true) == "免許停止中　あと 29 日" &&
                licenceLine(20, 1, 29, false) == "免許停止中　あと 29 日",
            "the HUD's plate and 走行記録's line follow the table with 前歴 and give the days left while "
            "suspended");

    // 6 points: 1 日の終わり, then 翌日へ carries the suspension out and serves its first day.
    const auto dayAt = [&](int points, bool course) {
        auto game = std::make_unique<Game>(catalog, city);
        game->record.points = points;
        game->action(Action::NextDay);
        if (course)
            game->action(Action::Course);
        return game;
    };
    {
        LogCapture logs;
        auto game = dayAt(6, false);
        require(game->screen == Screen::DayEnd && is(game->pending, Suspension, 30, 29) && game->days == 0,
                "ending the day at 6 points shows 1 日の終わり with a 30-day suspension pending");
        game->action(Action::Back);
        game->action(Action::Pause);
        require(game->screen == Screen::DayEnd, "neither Esc nor a pause leaves 1 日の終わり");
        game->action(Action::NextDay);
        require(game->screen == Screen::Title && game->record.suspendedDays == 29 &&
                    game->record.prior == 1 && game->record.points == 0 && !game->pending.any() &&
                    game->days == 1,
                "翌日へ carries out the suspension, serves one day of it and clears the points");
        const auto ended = logs.rows("day_end");
        const auto carried = logs.rows("sanction");
        require(ended.size() == 1 && ended[0].at("points") == 6 && ended[0].at("sanction") == "suspension" &&
                    carried.size() == 1 && carried[0].at("suspendedDays") == 30 &&
                    carried[0].at("course") == false && carried[0].at("prior") == 1,
                "day_end and sanction are logged with the Web's fields");
        for (int i = 0; i < 31; ++i) {
            game->action(Action::NextDay);
            game->action(Action::NextDay);
        }
        require(game->record.suspendedDays == 0 && game->record.prior == 1,
                "a day of suspension is served each day and the count stops at 0");
    }
    {
        LogCapture logs;
        auto game = dayAt(6, true);
        require(is(game->pending, Suspension, 1, 0) && game->courseTaken,
                "the course takes 29 days off the 30");
        game->action(Action::Course);
        require(game->pending.days == 1, "the course is taken once");
        game->action(Action::NextDay);
        require(game->record.suspendedDays == 0 && game->record.prior == 1 && game->record.points == 0,
                "a 1-day suspension after the course is served by the next day");
        const auto carried = logs.rows("sanction");
        require(carried.size() == 1 && carried[0].at("course") == true && carried[0].at("suspendedDays") == 1,
                "sanction logs the course taken and the 1 day it left (the Mac's, not the Web's false)");
    }
    {
        // 反則金など is the day's caught tickets': the fines of earlier days stay in record.fines alone, and
        // a record nobody caught counts as 未検挙 with no 反則金 (main.ts endDay).
        Game game(catalog, city);
        game.record.fines = 50000;
        for (const int fine : {9000, 6000, 7000}) {
            game.tickets.push_back(Ticket{});
            game.tickets.back().fine = fine;
            game.tickets.back().status = fine == 7000 ? Ticket::Status::Uncaught : Ticket::Status::Caught;
        }
        const auto rows = game.dayRecord();
        require(rows[1].value == "3 件（検挙 2 件・未検挙 1 件）" && rows[2].value == "15,000 円",
                "今日の記録 counts today's tickets, caught and not, and sums the caught ones' fines");
    }
    {
        auto game = dayAt(5, false);
        require(game->screen == Screen::DayEnd && !game->pending.any(), "5 points bring no 処分");
        game->action(Action::Course);
        require(!game->courseTaken, "without a suspension there is no course to take");
        game->action(Action::NextDay);
        require(game->record.points == 5 && game->record.prior == 0,
                "points below a 処分 carry over to the next day");
    }
    {
        auto game = dayAt(15, false);
        require(is(game->pending, Revocation, 0, 0, 1), "15 points revoke the licence for a year");
        game->action(Action::NextDay);
        require(game->record.suspendedDays == 364, "a revocation keeps the car out of reach for 365 days");
    }

    // The buttons of 1 日の終わり: 翌日へ always, the course with a suspension only, disabled once taken.
    const auto buttonsOn = [&](const Game& game) {
        Overlay ui;
        ui.draw(game, 1920, 1080);
        std::map<Action, int> count;
        for (const auto& b : ui.regions())
            ++count[b.action];
        return count;
    };
    {
        auto suspension = dayAt(6, false);
        auto drawn = buttonsOn(*suspension);
        require(drawn[Action::NextDay] == 1 && drawn[Action::Course] == 1 && drawn[Action::Back] == 0,
                "a suspension offers the course and 翌日へ, and no 戻る");
        suspension->action(Action::Course);
        drawn = buttonsOn(*suspension);
        require(drawn[Action::NextDay] == 1 && drawn[Action::Course] == 0,
                "once taken the course cannot be pressed");
        const auto none = dayAt(5, false);
        drawn = buttonsOn(*none);
        require(drawn[Action::NextDay] == 1 && drawn[Action::Course] == 0, "without a 処分 only 翌日へ");
    }

    // day_end_drawn: once each time 1 日の終わり opens, not at each of its 30 Hz redraws, and again for the
    // next one though no time has passed between them.
    {
        LogCapture logs;
        Game game(catalog, city);
        game.record.points = 6;
        Overlay ui;
        game.action(Action::NextDay);
        ui.draw(game, 1920, 1080);
        ui.draw(game, 1920, 1080);
        game.action(Action::NextDay);
        ui.draw(game, 1920, 1080);
        game.action(Action::NextDay);
        ui.draw(game, 1920, 1080);
        const auto drawn = logs.rows("day_end_drawn");
        require(drawn.size() == 2 && drawn[0].at("sanction") == "suspension" &&
                    drawn[1].at("sanction") == "none" && drawn[0].contains("durationUs"),
                "day_end_drawn is logged once per day end, with its 処分 and the time it took");
    }

    // A double click on 今日の運転を終える: its second half lands on 1 日の終わり's 翌日へ, laid where that
    // button was, and must not carry the 処分 out before the page is read.
    {
        Game game(catalog, city);
        game.action(Action::Start);
        game.record.points = 6;
        game.action(Action::Stats);
        Overlay ui;
        ui.draw(game, 1920, 1080);
        const auto canvas = ui.canvas();
        const auto at = [&](Action action) {
            const auto& buttons = ui.regions();
            const auto b = std::find_if(buttons.begin(), buttons.end(),
                                        [&](const Button& button) { return button.action == action; });
            require(b != buttons.end(), "the button is drawn");
            return std::pair{b->bounds.midX() / canvas.w, b->bounds.midY() / canvas.h};
        };
        const auto [u, v] = at(Action::NextDay);
        ui.activate(game, u, v);
        require(game.screen == Screen::DayEnd, "今日の運転を終える opens 1 日の終わり");
        ui.activate(game, u, v);
        ui.draw(game, 1920, 1080);
        const auto [nextU, nextV] = at(Action::NextDay);
        ui.activate(game, nextU, nextV);
        require(game.screen == Screen::DayEnd && game.pending.any() && game.record.prior == 0,
                "a click right after it opens, on the old buttons or the new, carries nothing out");
        game.update(Game::dayEndSettleS + .1f);
        ui.draw(game, 1920, 1080);
        const auto [courseU, courseV] = at(Action::Course);
        ui.activate(game, courseU, courseV);
        ui.activate(game, nextU, nextV);
        require(game.screen == Screen::Title && game.record.prior == 1 && game.record.suspendedDays == 0,
                "once settled its buttons are pressed: the course, then 翌日へ");
    }

    // A suspended driver: told at 発進, and asked twice before getting in.
    {
        Game game(catalog, city);
        game.record.suspendedDays = 29;
        game.action(Action::Start);
        require(game.notice == "免許停止中（あと 29 日）。今日はタクシーか歩きで出かけましょう",
                "発進 while suspended tells toast.suspendedToday");
        game.walking = true;
        game.foot = game.driver.car.p + Point{1, 0};
        game.action(Action::Door);
        require(game.walking && game.notice.starts_with("免許停止中です（あと 29 日）") &&
                    game.notice.ends_with("もう一度 Q"),
                "the first press warns of 無免許運転 with the door's key and leaves the driver outside");
        game.action(Action::Door);
        require(!game.walking, "a second press within the warning gets in");
        game.walking = true;
        game.notice.clear();
        game.menuTime += sanction::suspendedAskS + .1f;
        game.action(Action::Door);
        require(game.walking && game.notice.starts_with("免許停止中です（あと 29 日）"),
                "past the warning's time the next press is warned again");
    }

    // Saved and restored: 前歴 and the days left; a save from before them reads none.
    {
        const auto folder = fs::temp_directory_path() / ("tod-sanction-" + std::to_string(::getpid()));
        fs::remove_all(folder);
        fs::create_directories(folder);
        const auto path = folder / "drive.json";
        Game before(catalog, city);
        before.record.prior = 2;
        before.record.suspendedDays = 88;
        before.record.points = 3;
        before.save(path);
        Game after(catalog, city);
        after.restore(path);
        require(after.record.prior == 2 && after.record.suspendedDays == 88 && after.record.points == 3,
                "前歴 and the days of suspension come back from the save");
        std::ofstream(path) << R"({"version": 1, "points": 4})";
        Game old(catalog, city);
        old.record.prior = 9;
        old.restore(path);
        require(old.record.points == 4 && old.record.prior == 0 && old.record.suspendedDays == 0,
                "a save from before the 行政処分 has no 前歴 and no suspension");
        fs::remove_all(folder);
    }
}
// 違反の記録 and 運転のヒント (violationReview.ts, violationStore.ts, drivingTips.ts): the record a booking
// keeps, its lines, the history on disk, the tips and the page over 走行記録 and 1 日の終わり.
void checkRecords(const Catalog& catalog, const City& city) {
    require(recordClock(momentOf({2026, 12, 19}, 13.f)) == "12/19(土) 13:00" &&
                recordClock(momentOf({2026, 6, 15}, 7.5f)) == "6/15(月) 07:30",
            "a record's clock is main.ts clockLabel's M/D(曜) HH:MM of the game's moment");
    require(recordKey(1781496000833, 7) == "001781496000833-0007",
            "the key pads savedAt to 15 and the serial to 4");
    require(momentMs(momentOf({2026, 6, 15}, 13.f)) == 1781496000000,
            "the moment's ms count from JST midnight");

    // Booked while driving: a key, the run, caught on the spot; the keys grow with each booking, their
    // serial the ledger's id.
    const auto bookPhone = [](Game& game) {
        game.setScreen(Screen::Road);
        game.driver.speed = 5;
        game.action(Action::Phone);
        game.action(Action::Back);
        game.seconds += 100;
    };
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        bookPhone(game);
        bookPhone(game);
        require(game.tickets.size() == 2 && game.historyDirty, "two uses of the phone book two records");
        // Copies: 翌日へ below empties the tickets.
        const auto first = game.tickets[0];
        const auto second = game.tickets[1];
        require(first.key < second.key && first.key.ends_with("-0001") && second.key.ends_with("-0002") &&
                    first.id == 1 && second.id == 2 && first.status == Ticket::Status::Caught &&
                    first.by == Ticket::Detector::Spot && first.session == Trace::id() &&
                    first.clock == "6/15(月) 13:00" && first.savedAt == momentMs(game.moment()) + 0 &&
                    second.savedAt == first.savedAt + 100'000,
                "a booking keeps a growing key on the ledger's id, the run, the game's clock and savedAt");
        game.action(Action::NextDay);
        game.action(Action::NextDay);
        require(game.tickets.empty() && game.history.size() == 2 && game.history[1].key == second.key,
                "翌日へ moves the day's tickets into the history");
        bookPhone(game);
        const auto all = game.records();
        require(all.size() == 3 && all[2].key.ends_with("-0003") && all[0].key == first.key,
                "the next day's records follow the history, numbered on");
    }

    // The lines of a card.
    require(speedLine(42.4f, 0, false) == "42 km/h" &&
                speedLine(42.6f, 30, true) == "43 km/h（規制速度 30 km/h）" &&
                speedLine(61, 60, false) == "61 km/h（法定速度 60 km/h）",
            "the speed reads against the posted or the statutory limit, alone without one");
    // The status line is the ledger's statusText (Pursuit.cpp checks the uncaught and the notice).
    Ticket line = charge(law::Kind::safeDriving);
    line.status = Ticket::Status::Caught;
    line.by = Ticket::Detector::Accident;
    require(statusText(line) == "検挙（事故の処理）", "caught at an accident names the police who attended");
    line.by = Ticket::Detector::Spot;
    require(statusText(line) == "検挙（現認）", "caught on the spot reads 現認");
    require(articleLine(charge(law::Kind::phone)) ==
                    "道路交通法 第71条第5号の5・違反点数 3 点・反則金 18,000 円" &&
                articleLine(charge(law::Kind::seatBelt)).ends_with("反則金 0 円") &&
                articleLine(charge(law::Kind::hitAndRun)).ends_with("罰金（刑事手続）"),
            "the article line gives the 反則金, 0 円 too, or the criminal fine");

    // 運転のヒント.
    const auto tipOf = [](const char* kind) {
        for (const auto& tip : record::tips)
            if (string(tip.kind) == kind)
                return string(tip.text);
        return string();
    };
    require(!tipOf("speed").empty() && tipFor("speed") == tipOf("speed") &&
                tipFor("railStop2") == tipOf("railStop") && tipFor("seatBelt") == record::tipDefault,
            "tipFor takes the kind, then the kind without its digits, then tips.default");
    const auto ticketOf = [](law::Kind kind) {
        Ticket t;
        t.kind = kind;
        return t;
    };
    const auto advice =
        adviceFor({ticketOf(law::Kind::phone), ticketOf(law::Kind::speed), ticketOf(law::Kind::speed)});
    require(advice.size() == 2 && advice[0] == tipOf("speed") && advice[1] == tipOf("phone"),
            "adviceFor puts the most frequent kind first");
    const auto tied = adviceFor({ticketOf(law::Kind::phone), ticketOf(law::Kind::speed)});
    require(tied.size() == 2 && tied[0] == tipOf("phone"), "kinds as frequent keep the order they came in");

    // The history on disk. Its events come from the desktop alone (the API never loads or saves), so each
    // is checked against the log schema here.
    const Schemas schemas(catalog.root / "schemas");
    const auto valid = [&](const LogCapture& logs, const char* event) {
        const auto rows = logs.rows(event);
        bool all = !rows.empty();
        for (const auto& row : rows)
            all = all && schemas.error("log", row).empty();
        return all;
    };
    const auto folder = fs::temp_directory_path() / ("tod-records-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    fs::create_directories(folder);
    const auto path = folder / "violations.json";
    {
        vector<Ticket> saved;
        for (int i = 0; i < 3; ++i) {
            auto t =
                i == 0 ? speedTicket(25, false) : charge(i == 1 ? law::Kind::phone : law::Kind::hitAndRun);
            t.id = i + 1;
            t.key = recordKey(1000 + i, i + 1);
            t.savedAt = 1000 + i;
            t.session = "run-a";
            t.seconds = 12.5f + float(i);
            t.speedKmh = 30.25f;
            t.clock = "6/15(月) 13:00";
            t.place = "千代田区丸の内二丁目 日比谷通り";
            t.lat = 35.68;
            t.lon = 139.76;
            t.limit = i == 2 ? 0 : 40;
            t.limitPosted = i == 0;
            t.status = i == 0   ? Ticket::Status::Caught
                       : i == 1 ? Ticket::Status::Notice
                                : Ticket::Status::Uncaught;
            t.by = i == 0   ? Ticket::Detector::Accident
                   : i == 1 ? Ticket::Detector::Parking
                            : Ticket::Detector::None;
            t.procedure = i == 2 ? "逃げた" : "";
            // Taken into the third record's points, by the ledger's id as Game::absorb leaves it.
            t.absorbedBy = i == 0 ? 3 : 0;
            saved.push_back(t);
        }
        LogCapture logs;
        require(ViolationStore::save(path, saved), "the history is written");
        const auto loaded = ViolationStore::load(path).records;
        bool same = loaded.size() == saved.size();
        for (size_t i = 0; same && i < saved.size(); ++i) {
            const auto& a = saved[i];
            const auto& b = loaded[i];
            same = a.name == b.name && a.points == b.points && a.fine == b.fine && a.seconds == b.seconds &&
                   a.speedKmh == b.speedKmh && a.kind == b.kind && a.article == b.article &&
                   a.detail == b.detail && a.criminal == b.criminal && a.key == b.key && b.id == 0 &&
                   a.session == b.session && a.clock == b.clock && a.place == b.place &&
                   a.procedure == b.procedure && b.absorbedBy == 0 &&
                   b.absorbedByKey == (i == 0 ? saved[2].key : "") && a.savedAt == b.savedAt &&
                   a.lat == b.lat && a.lon == b.lon && a.limit == b.limit && a.status == b.status &&
                   a.by == b.by && a.limitPosted == b.limitPosted;
        }
        require(same, "every field of a record comes back from the history, absorbedBy as the absorbing "
                      "record's key and no ledger id");
        // A later launch writes the loaded link back as it read it.
        require(ViolationStore::save(path, loaded) &&
                    readJson(path).at("records").at(0).at("absorbedBy") == saved[2].key,
                "an earlier launch's absorbedBy is written back unchanged");
        const auto read = logs.rows("violations_loaded");
        require(read.size() == 1 && read[0].at("records") == 3 && read[0].at("skippedRecords") == 0 &&
                    valid(logs, "violations_loaded") && valid(logs, "violations_saved"),
                "violations_loaded counts what was read, and both events are the schema's");
    }
    {
        vector<Ticket> many;
        for (int i = 0; i <= record::keep; ++i) {
            auto t = charge(law::Kind::phone);
            t.savedAt = i;
            t.key = recordKey(i, i);
            many.push_back(t);
        }
        ViolationStore::save(path, many);
        const auto kept = ViolationStore::load(path).records;
        require(int(kept.size()) == record::keep && kept.front().savedAt == 1 &&
                    kept.back().savedAt == record::keep,
                "past KEEP the oldest record goes");
    }
    {
        auto file = readJson(path);
        file["records"][0]["kind"] = "noSuchViolation";
        file["records"][1]["points"] = "three";
        const auto unknown = file["records"][0];
        const auto mistyped = file["records"][1];
        std::ofstream(path) << file.dump();
        LogCapture logs;
        const auto kept = ViolationStore::load(path);
        require(int(kept.records.size()) == record::keep - 2 && kept.unread.size() == 2 &&
                    logs.rows("violations_loaded").at(0).at("skippedRecords") == 2,
                "a record of an unknown kind or a field of the wrong type is left out, the rest still read");
        // Through the desktop's calls: read at launch, nothing written until a record is booked, then the
        // rows it could not read go back into the file as they were.
        Game game(catalog, city);
        game.prefs.rules = true;
        game.loadHistory(path);
        const auto untouched = fs::last_write_time(path);
        require(!game.keepHistory(path) && fs::last_write_time(path) == untouched,
                "with no record booked since the launch the history is not written");
        bookPhone(game);
        require(game.keepHistory(path) && !game.historyDirty,
                "a record booked is written, and the flag goes");
        const auto rows = readJson(path).at("records");
        const bool unknownKept = std::find(rows.begin(), rows.end(), unknown) != rows.end();
        const bool mistypedKept = std::find(rows.begin(), rows.end(), mistyped) != rows.end();
        require(int(rows.size()) == record::keep + 1 && unknownKept && mistypedKept &&
                    rows.back().at("id") == game.tickets.back().key &&
                    logs.rows("violations_saved").back().at("unreadableRecords") == 2 &&
                    valid(logs, "violations_saved"),
                "the rows this build cannot read are written back unchanged beside the new record");
    }
    {
        // A record booked in one launch is an earlier run's in the next (its session another launch's).
        fs::remove(path);
        Game first(catalog, city);
        first.prefs.rules = true;
        first.loadHistory(path);
        bookPhone(first);
        require(first.keepHistory(path), "the first launch writes its record");
        auto file = readJson(path);
        file["records"][0]["session"] = "an earlier launch";
        std::ofstream(path) << file.dump();
        const auto written = fs::last_write_time(path);
        Game next(catalog, city);
        next.loadHistory(path);
        const auto all = next.records();
        require(all.size() == 1 && all[0].key == first.tickets[0].key && fromEarlierRuns(all) == 1 &&
                    !next.keepHistory(path) && fs::last_write_time(path) == written,
                "the next launch lists the earlier launch's record as an earlier run's, and writes nothing");
    }
    {
        // The ledger changing a record after it was booked is written too: 刑事 and 吸収 (traffic.ts
        // toCriminal and absorb), the saved absorbedBy the absorbing record's key.
        fs::remove(path);
        Game game(catalog, city);
        game.prefs.rules = true;
        const int crash = game.commit(charge(law::Kind::safeDriving), 0);
        game.seconds += 100;
        const int injury = game.commit(injuryTicket(30), 0);
        require(crash > 0 && injury > 0 && game.keepHistory(path) && !game.historyDirty,
                "two records booked are written");
        require(game.toCriminal(crash, "逃げた") && game.historyDirty,
                "the ledger taking a record out of the 反則金 procedure marks the history to be written");
        require(game.keepHistory(path), "the record out of the 反則金 procedure is written");
        const std::array absorbed{crash};
        game.absorb(absorbed, injury);
        require(game.historyDirty && game.keepHistory(path), "a record absorbed is written");
        const auto rows = readJson(path).at("records");
        const auto row =
            std::ranges::find_if(rows, [&](const Json& r) { return r.at("id") == game.ticket(crash)->key; });
        require(row != rows.end() && row->at("procedure") == "逃げた" &&
                    row->at("absorbedBy") == game.ticket(injury)->key,
                "the saved record keeps its procedure and points at the absorbing record by its key");
        // A record saved before the ledger named its detectors reads as caught on the spot.
        auto old = recordJson(*game.ticket(injury));
        old["status"] = "caught";
        old.erase("by");
        const auto read = recordFrom(old);
        require(read && read->by == Ticket::Detector::Spot, "a caught record saved without by reads as spot");
        // The Web's criminal case (fine: null) reads as criminal with no fine; an id of another shape is
        // one this build cannot read.
        auto webCriminal = recordJson(*game.ticket(injury));
        webCriminal["fine"] = nullptr;
        webCriminal["criminal"] = false;
        const auto criminal = recordFrom(webCriminal);
        require(criminal && criminal->criminal && criminal->fine == 0,
                "a saved fine of null reads as a criminal case without a 反則金");
        auto oddKey = recordJson(*game.ticket(injury));
        oddKey["id"] = "x";
        auto shortSerial = recordJson(*game.ticket(injury));
        shortSerial["id"] = "001781496001400-002";
        require(!recordFrom(oddKey) && !recordFrom(shortSerial),
                "a record whose id is not a key (15 digits, -, 4 or more) is left unread");
    }
    {
        // The ledger catching a record (cite) or sending its notice (noticeTicket) after it was saved is
        // written too, with its status and who caught it.
        fs::remove(path);
        Game game(catalog, city);
        game.prefs.rules = true;
        const int caught = game.commit(charge(law::Kind::phone), 0);
        game.seconds += 100;
        const int noticed = game.commit(charge(law::Kind::seatBelt), 0);
        require(caught > 0 && noticed > 0 && game.keepHistory(path) && !game.historyDirty,
                "two uncaught records are written");
        const auto rowOf = [&](int id) {
            const auto rows = readJson(path).at("records");
            const auto row =
                std::ranges::find_if(rows, [&](const Json& r) { return r.at("id") == game.ticket(id)->key; });
            return row == rows.end() ? Json() : *row;
        };
        require(rowOf(caught).at("status") == "uncaught" && !rowOf(caught).contains("by"),
                "a record committed alone is saved uncaught, caught by nobody");
        game.cite(caught, Ticket::Detector::Patrol);
        require(game.historyDirty && game.keepHistory(path), "a record caught after it was saved is written");
        require(rowOf(caught).at("status") == "caught" && rowOf(caught).at("by") == "patrol",
                "the saved record says it was caught and by whom");
        game.noticeTicket(noticed, Ticket::Detector::Patrol);
        require(game.historyDirty && game.keepHistory(path),
                "a notice sent after the record was saved is written");
        require(rowOf(noticed).at("status") == "notice" && rowOf(noticed).at("by") == "patrol",
                "the saved record says its notice comes, and who photographed it");
    }
    {
        // A file this build cannot read whole is moved aside, its bytes kept, and never written over.
        const auto asides = [&] {
            vector<fs::path> found;
            for (const auto& entry : fs::directory_iterator(folder))
                if (entry.path().filename().string().starts_with("violations.json.unreadable-"))
                    found.push_back(entry.path());
            return found;
        };
        const auto bytesOf = [](const fs::path& file) {
            std::ifstream in(file);
            return string(std::istreambuf_iterator<char>(in), {});
        };
        const string later = R"({"version": 2, "records": [{"id": "x", "kind": "speed", "shape": "new"}]})";
        std::ofstream(path) << later;
        LogCapture logs;
        Game game(catalog, city);
        game.prefs.rules = true;
        game.loadHistory(path);
        bookPhone(game);
        require(game.history.empty() && game.keepHistory(path) && asides().size() == 1 &&
                    bytesOf(asides()[0]) == later && readJson(path).at("records").size() == 1,
                "a later version's file is moved aside unchanged and the history starts afresh beside it");
        const auto moved = logs.rows("violations_unreadable");
        require(moved.size() == 1 && moved[0].at("movedTo") == asides()[0].filename().string() &&
                    valid(logs, "violations_unreadable"),
                "violations_unreadable names the file the history was moved aside to");
        const string cut = "{\"version\": 1, \"records\": [";
        std::ofstream(path) << cut;
        const auto broken = ViolationStore::load(path);
        const bool cutKept = std::ranges::any_of(asides(), [&](const auto& f) { return bytesOf(f) == cut; });
        require(broken.records.empty() && !broken.blocked && !fs::exists(path) && asides().size() == 2 &&
                    cutKept,
                "a broken file starts the history afresh and is kept aside, not thrown");
        // Where it cannot be moved (a folder it may not write in), it stays, and this run writes nothing.
        std::ofstream(path) << cut;
        fs::permissions(folder, fs::perms::owner_write, fs::perm_options::remove);
        Game stuck(catalog, city);
        stuck.prefs.rules = true;
        stuck.loadHistory(path);
        bookPhone(stuck);
        const bool wrote = stuck.keepHistory(path);
        fs::permissions(folder, fs::perms::owner_write, fs::perm_options::add);
        require(stuck.historyBlocked && !wrote && bytesOf(path) == cut,
                "an unreadable file that cannot be moved aside is never written over");
    }
    {
        const auto empty = folder / "none";
        fs::create_directories(empty);
        require(!ViolationStore::save({}, {charge(law::Kind::phone)}) &&
                    ViolationStore::load({}).records.empty() && fs::is_empty(empty),
                "with no place the history writes and reads nothing");
        LogCapture logs;
        std::ofstream(folder / "blocked") << "a file where the folder would be";
        require(!ViolationStore::save(folder / "blocked" / "violations.json", {charge(law::Kind::phone)}) &&
                    logs.rows("violations_save_failed").size() == 1 && valid(logs, "violations_save_failed"),
                "a history that cannot be written is logged and the game goes on");
    }
    fs::remove_all(folder);

    // The page: opened on its last page, one record a step, back to where it was opened.
    const auto withRecords = [&](int count) {
        auto game = std::make_unique<Game>(catalog, city);
        for (int i = 0; i < count; ++i) {
            auto t = charge(i % 2 ? law::Kind::phone : law::Kind::seatBelt);
            t.session = "earlier";
            t.key = recordKey(i, i + 1);
            game->history.push_back(t);
        }
        return game;
    };
    {
        auto game = withRecords(5);
        game->action(Action::Stats);
        game->action(Action::Review);
        require(game->screen == Screen::Review && game->reviewFrom == Screen::Record && game->selected == 3,
                "違反の記録 opens over 走行記録 on its last page");
        game->action(Action::Up);
        game->action(Action::Down);
        game->action(Action::Down);
        require(game->selected == 3, "↑ ↓ step one record and stop at the last page");
        game->action(Action::Back);
        require(game->screen == Screen::Record, "戻る goes back to 走行記録");
    }
    // Over 1 日の終わり: the modal stays, its 処分 pending; back from the record it is not logged again.
    {
        LogCapture logs;
        auto game = withRecords(1);
        game->record.points = 6;
        Overlay ui;
        game->action(Action::NextDay);
        ui.draw(*game, 1920, 1080);
        std::map<Action, int> buttons;
        for (const auto& b : ui.regions())
            ++buttons[b.action];
        require(buttons[Action::Review] == 1 && buttons[Action::NextDay] == 1,
                "1 日の終わり offers 違反の記録を見る beside 翌日へ");
        game->action(Action::Review);
        require(game->screen == Screen::Review && game->dayEndOpen(), "違反の記録 opens over 1 日の終わり");
        ui.draw(*game, 1920, 1080);
        ui.draw(*game, 1920, 1080);
        for (const auto act : {Action::Help, Action::Warp, Action::Title, Action::NextDay, Action::Settings})
            game->action(act);
        require(game->screen == Screen::Review, "over 1 日の終わり the record takes none of the other pages");
        Link link;
        require(game->openLink(link) == "busy", "a link waits until 1 日の終わり is left");
        game->action(Action::Back);
        ui.draw(*game, 1920, 1080);
        require(game->screen == Screen::DayEnd && game->pending.any() && game->record.prior == 0,
                "back from the record 1 日の終わり is up again, its 処分 still pending");
        const auto drawn = logs.rows("review_drawn");
        require(logs.rows("day_end_drawn").size() == 1 && drawn.size() == 1 && drawn[0].at("records") == 1 &&
                    valid(logs, "review_drawn"),
                "review_drawn once for the opening, and the day end not logged again on the way back");
        require(game->advice() == vector<string>{words::dayEnd_clean},
                "a day without a ticket is advised with dayEnd.clean");
    }
    // The worst 1 日の終わり: a suspension with its course and a tip for every kind of the law; its buttons
    // stay on the 1100 × 860 canvas, and the API still has every tip.
    {
        Game game(catalog, city);
        game.record.points = 6;
        for (const auto& spec : law::table)
            game.tickets.push_back(charge(spec.kind));
        game.action(Action::NextDay);
        Overlay ui;
        ui.draw(game, 1100, 860);
        const auto canvas = ui.canvas();
        bool inside = true;
        for (const auto& b : ui.regions())
            inside = inside && b.bounds.y >= 0 && b.bounds.y + b.bounds.h <= canvas.h;
        require(inside && game.advice().size() > 10,
                "with every tip 1 日の終わり keeps its buttons on the page");
    }
    // The page drawn: two cards with records, the empty line without, and 走行記録's way in.
    {
        auto game = withRecords(0);
        game->action(Action::Stats);
        Overlay ui;
        ui.draw(*game, 1920, 1080);
        int review = 0;
        for (const auto& b : ui.regions())
            review += b.action == Action::Review;
        require(review == 1, "走行記録 has 違反の記録を見る");
        game->action(Action::Review);
        ui.draw(*game, 1920, 1080);
        const bool backOnly = ui.regions().size() == 1 && ui.regions()[0].action == Action::Back;
        require(backOnly && game->rows() == 0, "with no record the page has its 戻る alone");
        game->tickets.push_back(charge(law::Kind::phone));
        game->tickets.back().session = Trace::id();
        require(
            fromEarlierRuns(game->records()) == 0 &&
                reviewSummary(1, 0, 3, 18000) ==
                    "今回 1 件・違反点数 3 点・反則金など 18,000 円（普通車の基準によるゲーム内の参考値）",
            "this run's records are not counted as earlier ones, and the summary reads as "
            "dialog.reviewSummary");
    }
}
// 違反の瞬間の画面 and リプレイで見る (② 02-4).
void checkViolationMoment(const Catalog& catalog, const City& city) {
    const auto folder = fs::temp_directory_path() / ("tokyo-shots-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    fs::create_directories(folder);
    // A 480 × 270 picture, red on the left half and blue on the right.
    const auto halves = [](int width, int height) {
        Picture p{width, height, Bytes(size_t(width) * size_t(height) * 4)};
        for (int y = 0; y < height; ++y)
            for (int x = 0; x < width; ++x) {
                auto* px = &p.rgba[(size_t(y) * size_t(width) + size_t(x)) * 4];
                const bool left = x < width / 2;
                px[0] = left ? 230 : 20;
                px[1] = 20;
                px[2] = left ? 20 : 230;
                px[3] = 255;
            }
        return p;
    };
    const auto keepJpeg = [](const fs::path& file, const Picture& image, float quality) {
        writeWhole(file, encodeImage(image, true, quality));
    };
    const auto picture = halves(record::shotWidth, record::shotHeight);
    keepJpeg(folder / "q.jpg", picture, record::shotQuality);
    keepJpeg(folder / "full.jpg", picture, 1);
    const auto back = decodeImage(readBytes(folder / "q.jpg"));
    const auto at = [&](int x, int y) {
        return &back.rgba[(size_t(y) * size_t(back.width) + size_t(x)) * 4];
    };
    const auto near = [](const uint8_t* px, int r, int g, int b) {
        return std::abs(px[0] - r) < 24 && std::abs(px[1] - g) < 24 && std::abs(px[2] - b) < 24;
    };
    require(back.width == record::shotWidth && back.height == record::shotHeight &&
                near(at(120, 135), 230, 20, 20) && near(at(360, 135), 20, 20, 230) &&
                fs::file_size(folder / "q.jpg") < fs::file_size(folder / "full.jpg") &&
                !fs::exists(folder / "q.jpg.tmp"),
            "a shot is a JPEG of its size and colours, smaller at the Web's quality than at 1");
    const auto shrunk = scaledImage(halves(1920, 1080), record::shotWidth, record::shotHeight);
    require(shrunk.width == record::shotWidth && shrunk.height == record::shotHeight &&
                shrunk.rgba[(135 * size_t(record::shotWidth) + 100) * 4] > 200,
            "the frame is stretched to the shot's size, as the Web's grab");

    // The recording: a record booked while driving is replayable from 6 s before it, until it leaves the 24
    // s.
    const auto drive = [](Game& game, float s) {
        for (int i = 0; i < int(s * Game::frequency); ++i)
            game.update(1.f / Game::frequency);
    };
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.driver.belt = true;
        game.action(Action::Start);
        drive(game, 10);
        require(game.shotsDue.empty(), "with no folder for the pictures no shot is asked for");
        game.shotFolder = folder / "shots";
        game.driver.speed = 5;
        game.action(Action::Phone);
        game.action(Action::Back);
        require(game.tickets.size() == 1 && game.shotsDue == vector<string>{game.tickets[0].key},
                "a record booked asks the next frame for its shot");
        game.shotsDue.clear();
        drive(game, 2);
        const auto booked = game.tickets[0];
        const auto from = game.replayFrame(booked);
        const auto& recording = game.recording();
        require(game.replayable(booked) && from && *from > 0 &&
                    recording[*from].clock >= booked.seconds - record::replayLeadMs / 1000.f &&
                    recording[*from - 1].clock < booked.seconds - record::replayLeadMs / 1000.f,
                "the record's moment is in the recording, and its replay starts 6 s before it");
        auto earlier = booked;
        earlier.session = "an earlier launch";
        auto early = booked;
        early.seconds = recording.front().clock + 1;
        require(!game.replayable(earlier) && game.replayFrame(early) == size_t(0),
                "an earlier run's record is not replayable, and none starts before the recording");
        game.action(Action::Stats);
        game.action(Action::Review);
        game.action(Action::ReplayRecord, 0);
        const auto shown = game.frame();
        require(game.screen == Screen::Replay && shown.clock == recording[*from].clock,
                "リプレイで見る shows the recording from that frame");
        game.action(Action::Back);
        require(game.screen == Screen::Road, "back from the replay goes to the road");
        // Straight from the title (the API's review, no 走行記録 between) with the road the page before:
        // not offered either, and 戻る lands on the title.
        game.action(Action::Title);
        game.action(Action::Review);
        game.action(Action::ReplayRecord, 0);
        const bool refused = game.screen == Screen::Review && !game.replayable(game.tickets[0]);
        game.action(Action::Back);
        require(refused && game.screen == Screen::Title,
                "a record opened straight from the title is not replayable, and 戻る returns to the title");
        // From the title (タイトルへ keeps the recording): not offered, so 戻る cannot reach the road
        // unstarted.
        game.action(Action::Title);
        game.action(Action::Stats);
        game.action(Action::Review);
        game.action(Action::ReplayRecord, 0);
        require(game.screen == Screen::Review && !game.replayable(game.tickets[0]),
                "a record opened on the title is not replayable");
        game.action(Action::Back);
        game.action(Action::Back);
        game.action(Action::Start);
        // Over 1 日の終わり: not offered, and the action leaves the modal up.
        game.action(Action::NextDay);
        game.action(Action::Review);
        game.action(Action::ReplayRecord, 0);
        require(game.screen == Screen::Review && game.dayEndOpen() && !game.replayable(game.tickets[0]),
                "over 1 日の終わり a record is not replayable");
        game.action(Action::Back);
        game.action(Action::NextDay);
        require(game.recording().empty(), "a new day starts its recording afresh");
        game.action(Action::Start);
        drive(game, 30);
        require(!game.replayable(game.records().back()),
                "past the recording's 24 s the record is not replayable");
        game.action(Action::Stats);
        game.action(Action::Review);
        game.action(Action::ReplayRecord, 0);
        require(game.screen == Screen::Review, "a record out of the recording opens no replay");
        require(replayGoneLine() == "記録が残っていません（直近 24 秒のみ）",
                "the button says the Mac's 24 s, not the Web's 5 minutes");
    }
    // Straight from the road after a page on the title: the page before does not make the road the title.
    // The belt's record, booked with no page opened (the phone's opens one, which sets what lies under it).
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.driver.belt = false;
        game.action(Action::Stats);
        game.action(Action::Back);
        game.action(Action::Start);
        drive(game, 10);
        game.driver.speed = 5;
        drive(game, 2);
        game.action(Action::Review);
        const bool offered = game.screen == Screen::Review && game.tickets.size() == 1 && !game.onTitle() &&
                             game.replayable(game.tickets[0]);
        game.action(Action::ReplayRecord, 0);
        require(offered && game.screen == Screen::Replay,
                "a record opened straight from the road after a page on the title is replayable");
    }
    // The recording takes a frame every frequency / replayHz ticks, so its 240 frames span the 24 s the
    // button names. And a record booked at any tick (`seconds` as it stands, with no tick after it) is in
    // the recording, over a minute of ticks: every phase between two frames, at clocks whose floats round
    // differently.
    {
        Game game(catalog, city);
        game.prefs.traffic = false;
        game.action(Action::Start);
        Ticket now;
        now.session = Trace::id();
        int missed = 0;
        for (int i = 0; i < 60 * Game::frequency; ++i) {
            game.update(1.f / Game::frequency);
            now.seconds = game.seconds;
            missed += !game.replayable(now) || !game.replayFrame(now);
        }
        require(missed == 0, "a record booked at any tick is replayable with no tick after it");
        const auto& recording = game.recording();
        const float step = 1.f / Game::replayHz, tick = 1.f / Game::frequency;
        bool even = recording.size() == size_t(Game::replayFrames);
        for (size_t i = 1; i < recording.size(); ++i)
            even = even && std::abs(recording[i].clock - recording[i - 1].clock - step) < tick / 2;
        require(even, "the recording keeps a frame every 1 / replayHz s, replayFrames of them");
    }
    // Booked at any tick between two frames and opened with no tick after it (the phone's page stops the
    // world, and its 走行記録 leads to 違反の記録): the record is replayable, and its replay opens. Then it
    // stays so for the 24 s, and not past them.
    for (int offset = 0; offset <= Game::frequency / Game::replayHz; ++offset) {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.driver.belt = true;
        game.action(Action::Start);
        drive(game, 2);
        for (int i = 0; i < offset; ++i)
            game.update(1.f / Game::frequency);
        game.driver.speed = 5;
        game.action(Action::Phone);
        game.action(Action::Review);
        const bool booked = game.tickets.size() == 1 && game.replayable(game.tickets[0]);
        game.action(Action::ReplayRecord, 0);
        require(booked && game.screen == Screen::Replay,
                ("a record booked at tick " + std::to_string(offset) +
                 " past a frame is replayable with no tick after it")
                    .c_str());
        game.action(Action::Back);
        drive(game, 23.5f);
        const bool kept = game.replayable(game.tickets[0]);
        drive(game, 1);
        require(kept && !game.replayable(game.tickets[0]),
                "a record stays replayable for the recording's 24 s and no longer");
    }
    // The desktop's picture, once kept, marks the record (on the road, or moved to history by 翌日へ
    // before the frame was drawn: 1 日の終わり covers it), so 違反の記録 draws it without a restart.
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.driver.belt = true;
        game.shotFolder = folder / "shots";
        game.action(Action::Start);
        drive(game, 2);
        game.driver.speed = 5;
        game.action(Action::Phone);
        game.action(Action::Back);
        const auto key = game.tickets.at(0).key;
        const bool before = game.tickets[0].snapshot;
        game.keptShot(key);
        require(!before && game.tickets[0].snapshot, "a kept picture marks the day's record");
        game.tickets[0].snapshot = false;
        game.action(Action::NextDay);
        game.action(Action::NextDay);
        const bool moved = game.tickets.empty() && !game.history.empty() && game.history.back().key == key &&
                           !game.history.back().snapshot;
        game.keptShot(key);
        require(moved && game.history.back().snapshot, "a kept picture marks the record moved to history");
    }

    // The pictures on disk: read back by their files, dropped with the records past KEEP, others' kept.
    {
        const auto path = folder / "violations.json";
        const auto shots = shotsBeside(path);
        fs::create_directories(shots);
        vector<Ticket> many;
        for (int i = 0; i <= record::keep; ++i) {
            auto t = charge(law::Kind::phone);
            t.savedAt = i;
            t.key = recordKey(i, i + 1);
            t.snapshot = i == 0 || i == record::keep;
            many.push_back(t);
        }
        keepJpeg(shots / (many.front().key + ".jpg"), picture, record::shotQuality);
        keepJpeg(shots / (many.back().key + ".jpg"), picture, record::shotQuality);
        keepJpeg(shots / "another-build.jpg", picture, record::shotQuality);
        require(ViolationStore::save(path, many) && !fs::exists(shots / (many.front().key + ".jpg")) &&
                    fs::exists(shots / (many.back().key + ".jpg")) && fs::exists(shots / "another-build.jpg"),
                "the record past KEEP goes with its picture; the other pictures stay");
        Game game(catalog, city);
        game.loadHistory(path);
        require(game.shotFolder == shots && game.history.back().snapshot && !game.history.front().snapshot,
                "a record has its picture when its file is there");

        // 違反の記録 draws the picture in the card's frame, else 画面なし.
        const size_t pitch = 1920 * 4;
        const auto redPixels = [&](Game& g) {
            Overlay ui;
            vector<uint8_t> pixels(pitch * 1080);
            ui.draw(g, 1920, 1080, false, pixels.data(), pitch);
            int count = 0;
            for (size_t i = 0; i < pixels.size(); i += 4)
                count += pixels[i] > 190 && pixels[i + 1] < 70 && pixels[i + 2] < 70;
            return count;
        };
        game.action(Action::Stats);
        game.action(Action::Review);
        const int shown = redPixels(game);
        game.history.back().snapshot = false;
        const int none = redPixels(game);
        require(shown > 20000 && none < 100, "a card with a picture draws it where 画面なし would be");
    }
    fs::remove_all(folder);
}
// 判子 (stamp.ts, style.css): the Web's names, places, slam, fade and thud, the menu clock it runs on,
// the face it is set in, and that it is drawn over the page.
void checkStamps(const Catalog& catalog, const City& city) {
    require(
        shortLabel("信号無視（赤色等）") == "信号無視" && shortLabel("右折禁止違反") == "右折禁止違反" &&
            shortLabel(" 通行区分（左側）違反（逆走） ") == "通行区分違反" &&
            shortLabel("免許（仮") == "免許（仮",
        "shortLabel drops each bracketed qualifier and trims, an unclosed bracket kept as /（.*?）/g does");
    require(grouped(12000) == "12,000" && grouped(900) == "900" && grouped(1234567) == "1,234,567",
            "the 放置違反金's sum is written with thousands separators, as toLocaleString");
    const auto place = [](int n, float dx, float dy, float angle) {
        const auto p = stampPlace(n);
        return p.dx == dx && p.dy == dy && p.angleDeg == angle;
    };
    require(place(0, -110, -60, -14) && place(1, 27, 29, -13) && place(2, -56, -2, -12),
            "successive seals land where the Web's land (stamp.ts stampPlace)");
    const auto near = [](float a, float b) { return std::abs(a - b) < .01f; };
    const auto at = [](float age, bool severe = false) { return stampPose(age, severe); };
    require(near(at(0).scale, 2.6f) && near(at(0).opacity, 0),
            "a seal starts large and unseen (stamp-slam 0 %)");
    require(near(at(.112f).scale, .94f) && near(at(.112f).opacity, 1),
            "it reaches the paper at 35 % of the 0.32 s slam, a little small and whole");
    require(near(at(.32f).scale, 1) && near(at(.32f).opacity, .92f), "it rests at its size and at 0.92");
    require(near(at(2.2f).opacity, .92f) && at(2.6f).opacity < .92f && at(2.6f).opacity > 0 &&
                at(3).opacity == 0 && at(2.99f).opacity < .05f,
            "a seal fades from 2.2 s and is gone at 3 s");
    require(near(at(3.6f, true).opacity, .92f) && at(4, true).opacity < .92f && at(4.4f, true).opacity == 0,
            "a severe seal stays to 3.6 s and is gone at 4.4 s");
    require(stampPose(0, false, true).scale == 1 && stampPose(0, false, true).opacity == 1 &&
                stampPose(2.6f, false, true).opacity < 1,
            "with reduced motion a seal appears at once and still fades");
    require(stampShake(-.01f) == Point{} && stampShake(.22f) == Point{} && near(stampShake(.055f).x, 3) &&
                near(stampShake(.055f).z, 4) && near(stampShake(.11f).x, -3),
            "the view shakes through the stamp-shake keyframes for 0.22 s after the landing");
    float loud = 0, loudSevere = 0;
    bool finite = true;
    for (int i = 0; i < 12000; ++i) {
        const float t = float(i) / 48000, normal = stampThud(t, false, 0), severe = stampThud(t, true, 0);
        finite =
            finite && std::isfinite(normal) && std::isfinite(severe) && std::isfinite(stampThud(t, true, 1));
        loud = std::max(loud, std::abs(normal));
        loudSevere = std::max(loudSevere, std::abs(severe));
    }
    require(finite && loudSevere > loud && loud > .3f && loud <= .6f,
            "the thud is finite and a severe one strikes harder (gain 0.9 against 0.6)");
    require(stampThud(.25f, true, 1) == 0 && stampThud(.3f, false, 1) == 0 && stampThud(-.01f, false, 1) == 0,
            "the thud is silent from the oscillator's stop at 0.25 s");

    Game game(catalog, city);
    game.screen = Screen::Paused;
    game.stamp(stampRules::violationWord, "信号無視");
    game.stamp(stampRules::parkingTagWord, stampRules::noParkingWord);
    require(game.stamps.size() == 2 && game.stampCount == 2 && game.stamps[0].main == "信号無視" &&
                game.stamps[0].sub.empty() && game.stamps[1].main == "確認標章" &&
                game.stamps[1].sub == "駐車禁止場所" && game.stamps[1].index == 1,
            "a violation is stamped with its own name alone; any other seal keeps its small line");
    for (int i = 0; i < 29; ++i)
        game.update(.1f);
    require(game.stamps.size() == 2, "the seals stay until their 3 s are up");
    for (int i = 0; i < 2; ++i)
        game.update(.1f);
    require(game.stamps.empty() && game.stampCount == 2,
            "paused, the menu clock still carries the seals to their end and removes them");

    require(sealFontName() == "HiraMinProN-W6", "the seal is set in ヒラギノ明朝 W6");
    require(
        !resolvedFontName("TokyoOpenDrive-NoSuchFace").empty() &&
            resolvedFontName("TokyoOpenDrive-NoSuchFace") != "TokyoOpenDrive-NoSuchFace",
        "CoreText substitutes a face it does not have, so the resolved name is what tells the seal's face");

    // Drawn over the page: a road with the HUD off draws nothing else in red.
    game.screen = Screen::Road;
    game.prefs.hud = false;
    constexpr int width = 1100, height = 860;
    vector<uint8_t> pixels(size_t(width) * height * 4);
    const auto reds = [&] {
        Overlay ui;
        ui.draw(game, width, height, false, pixels.data(), size_t(width) * 4);
        int count = 0;
        for (int y = height / 2 - 250; y < height / 2 + 250; ++y)
            for (int x = width / 2 - 350; x < width / 2 + 350; ++x) {
                const auto* p = &pixels[(size_t(y) * width + x) * 4];
                count += p[3] > 100 && p[0] > 120 && p[1] < 60 && p[2] < 60;
            }
        return count;
    };
    require(reds() == 0, "without a seal no red is drawn there");
    game.stamp(stampRules::violationWord, "信号無視");
    game.stamps.back().born -= 1;
    require(reds() > 1500, "a resting seal draws its red frame and word around the centre");

    // Another game's seal under the same number, drawn by the same Overlay (the API's reset makes a new
    // Game and keeps the Overlay): it shows its own words, as an Overlay that never saw the first.
    Game other(catalog, city);
    other.screen = Screen::Road;
    other.prefs.hud = false;
    other.stamp(stampRules::violationWord, "携帯電話使用等");
    other.stamps.back().born = game.stamps.back().born;
    other.stamps.back().index = game.stamps.back().index;
    other.menuTime = game.menuTime;
    const size_t pitch = size_t(width) * 4;
    vector<uint8_t> first(pixels.size()), kept(pixels.size()), fresh(pixels.size());
    Overlay shared;
    shared.draw(game, width, height, false, first.data(), pitch);
    shared.draw(other, width, height, false, kept.data(), pitch);
    Overlay unseen;
    unseen.draw(other, width, height, false, fresh.data(), pitch);
    require(kept == fresh && kept != first,
            "a seal is drawn from its own picture, not one kept for another seal of the same number");
}
// 交通切符 (② 02-5): the sheet built from the records as ticketForm.ts renders it, the form drawn, and the
// ways to it (the 出頭 and 違反の記録's 切符を見る).
void checkTicketForm(const Catalog& catalog, const City& city) {
    const auto caught = [](law::Kind kind, int serial) {
        auto t = charge(kind);
        t.status = Ticket::Status::Caught;
        t.by = Ticket::Detector::Spot;
        t.key = recordKey(1781496000000 + serial, serial);
        t.clock = "6/15(月) 13:00";
        t.place = "千代田区丸の内二丁目";
        return t;
    };
    const auto checkedCodes = [](const TicketSheet& sheet) {
        vector<string> codes;
        for (const auto& row : sheet.rows)
            if (row.checked)
                codes.push_back(row.code);
        return codes;
    };
    const auto phone = caught(law::Kind::phone, 1);
    const auto& phoneSpec = lawSpec(law::Kind::phone);
    const vector<Ticket> phoneOnly{phone};
    const auto blue = buildTicket(phoneOnly);
    require(!blue.red && checkedCodes(blue) == vector<string>{"06"} && blue.totalPoints == phoneSpec.points &&
                blue.totalFine == phoneSpec.fine && blue.number.starts_with("第 青-") &&
                blue.rows.size() == 14,
            "one 携帯電話 makes a 青切符 ticking row 06 alone, with its points and 反則金 as the totals");
    require(blue.clock == "6/15(月) 13:00" && blue.noticeDate == "6/15(月)" && blue.place == phone.place &&
                blue.appearancePlace == ticket::defaults::appearancePlaceBlue && blue.items.size() == 1 &&
                blue.items[0].fine == phoneSpec.fine,
            "違反日時 and 違反場所 are the first record's, 告知日 the clock before its space");
    require(buildTicket(phoneOnly).number == blue.number &&
                buildTicket(vector<Ticket>{caught(law::Kind::phone, 2)}).number != blue.number,
            "the 告知番号 is the same for the same records and another for another record");

    // A criminal 速度超過 beside a 携帯電話: a 赤切符, no total 反則金, the speed beside row 01.
    // 速度超過 is not of the law table (its points and fine depend on how far over): made as the speed check
    // books it.
    auto speeding = caught(law::Kind::phone, 3);
    speeding.kind = law::Kind::speed;
    speeding.article = "道路交通法 第22条";
    speeding.detail.clear();
    speeding.name = "速度超過（35km/h超過）";
    speeding.criminal = true;
    speeding.fine = 0;
    speeding.points = 6;
    speeding.speedKmh = 85.4f;
    speeding.limit = 50;
    speeding.limitPosted = true;
    const auto red = buildTicket(vector<Ticket>{speeding, phone});
    require(red.red && !red.totalFine && red.totalPoints == 6 + phoneSpec.points &&
                red.number.starts_with("第 赤-") && checkedCodes(red) == vector<string>{"01", "06"} &&
                red.rows[0].note == "85 km/h（50km/h制限：35km/h超過）" && !red.items[0].fine &&
                red.items[1].fine == phoneSpec.fine &&
                red.appearancePlace == ticket::defaults::appearancePlaceRed,
            "a criminal record makes it a 赤切符 without a total 反則金, its speed against the limit beside "
            "row 01");
    speeding.limit = 0;
    require(buildTicket(vector<Ticket>{speeding}).rows[0].note == "85 km/h（法定：25km/h超過）",
            "with no limit known the speed is measured against the 法定 60 km/h");

    auto flashing = caught(law::Kind::signalFlashing, 4);
    const auto flashingOnly = buildTicket(vector<Ticket>{flashing});
    const auto both = buildTicket(vector<Ticket>{flashing, caught(law::Kind::signal, 5)});
    require(
        flashingOnly.rows[1].label == "信号無視（点滅）" && both.rows[1].label == "信号無視（赤色等）" &&
            checkedCodes(flashingOnly) == vector<string>{"02"},
        "row 02 reads 信号無視（点滅） when every record it ticks is one, and the 点滅 is not also その他");
    const auto horn = buildTicket(vector<Ticket>{caught(law::Kind::hornMisuse, 6)});
    require(checkedCodes(horn) == vector<string>{"99"}, "a kind no row lists ticks その他 (99)");

    // Every kind of the law in one row at most, the rest in その他.
    std::map<string, int> rowsListing;
    for (const auto& row : ticket::rows)
        for (const auto kind : row.kinds)
            ++rowsListing[string(kind)];
    bool once = true;
    for (const auto& [kind, count] : rowsListing)
        once = once && count == 1;
    vector<string> kinds{"speed"};
    for (const auto& spec : law::table)
        kinds.push_back(lawKey(spec.kind));
    bool placed = true;
    for (const auto& kind : kinds) {
        const auto code = rowCode(kind);
        placed = placed && !code.empty() && (rowsListing.contains(kind) == (code != "99"));
    }
    require(once && placed, "no kind is in two rows, and every kind of the law lands in one row");
    // And the other way: a kind spelt wrong in TICKET_ROWS would tick no record and leave its own to その他.
    bool known = true;
    for (const auto& row : ticket::rows) {
        for (const auto kind : row.kinds)
            known = known && (kind == "speed" || lawKind(kind).has_value());
        const bool sole = !row.soleKind.empty();
        if (sole)
            known = known && !row.soleLabel.empty() &&
                    std::ranges::find(row.kinds, row.soleKind) != row.kinds.end();
    }
    require(known, "every kind a row lists is a kind of the law, and a row's soleKind is one of its own");

    // Who gets 切符を見る: caught, and not the owner's 放置違反金.
    auto order = caught(law::Kind::parking, 7);
    order.by = Ticket::Detector::Parking;
    order.points = 0;
    auto open = phone;
    open.status = Ticket::Status::Uncaught;
    require(ticketable(phone) && !ticketable(order) && !ticketable(open),
            "a caught record has its ticket; an uncaught one and the 放置違反金 have none");

    // The form drawn: the paper's colour away from its highlight, a start for each of its 5 parts.
    const auto drawn = layTicket(blue);
    const auto drawnRed = layTicket(red);
    const auto inOrder = [](const TicketLayout& l) {
        return l.parts.size() == 5 && std::is_sorted(l.parts.begin(), l.parts.end()) &&
               l.parts.front() == 0 && l.parts.back() < l.h && l.w == ticketPaperWidth;
    };
    require(
        inOrder(drawn) && inOrder(drawnRed) && drawn.h > 600 && drawnRed.h > 600,
        "the form is laid out whole on the Web dialog's width, with a start for each of its parts in order");
    // Where ↑ ↓ stop, for a short form and one of many records, in either window.
    vector<Ticket> many;
    many.reserve(40);
    // Enough lines that the 明細 alone is taller than the window, so stops are put between two parts.
    for (int i = 0; i < 40; ++i)
        many.push_back(caught(i % 2 ? law::Kind::phone : law::Kind::seatBelt, 40 + i));
    const auto drawnMany = layTicket(buildTicket(many));
    const auto stepsWell = [](const TicketLayout& l, float window) {
        const auto stops = ticketStops(l, window);
        bool apart = stops.front() == 0 && stops.back() == std::max(0.f, l.h - window);
        for (size_t i = 1; i < stops.size(); ++i)
            apart = apart && stops[i] - stops[i - 1] >= 1 && stops[i] - stops[i - 1] <= window - 48 + .01f;
        return apart;
    };
    bool stepped = true;
    for (const bool held : {false, true})
        for (const auto* l : {&drawn, &drawnRed, &drawnMany})
            stepped = stepped && stepsWell(*l, ticketWindowHeight(held));
    // The places the parts alone would give, to tell the stops put between them.
    const auto partPlaces = [](const TicketLayout& l, float window) {
        const float reach = std::max(0.f, l.h - window);
        std::set<float> places{reach};
        for (const float part : l.parts)
            places.insert(std::clamp(part - 8, 0.f, reach));
        return places.size();
    };
    const float heldWindow = ticketWindowHeight(true);
    require(
        stepped && ticketStops(drawnMany, heldWindow).size() > partPlaces(drawnMany, heldWindow),
        "each stop is below the last, none further on than the window shows, the last at the paper's foot");
    const auto paperAt = [&](const Game& game, Overlay& ui) {
        vector<uint8_t> pixels(1100 * 860 * 4);
        ui.draw(game, 1100, 860, false, pixels.data(), 1100 * 4);
        // Inside the paper's right margin, near the top of the window onto it.
        const size_t at = (size_t(150) * 1100 + 964) * 4;
        return (unsigned(pixels[at]) << 16) | (unsigned(pixels[at + 1]) << 8) | unsigned(pixels[at + 2]);
    };
    const auto near = [](unsigned a, unsigned b) {
        for (int shift : {16, 8, 0})
            if (std::abs(int((a >> shift) & 255) - int((b >> shift) & 255)) > 6)
                return false;
        return true;
    };

    // The 出頭: the record's 青切符 to be taken; neither Esc nor a pause leaves it, 切符を受け取る does.
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.setScreen(Screen::Road);
        game.penalty = law::Kind::parking;
        game.setScreen(Screen::Parking);
        game.action(Action::Appear);
        require(game.screen == Screen::Ticket && game.ticketView.mustAccept &&
                    game.ticketView.records.size() == 1 &&
                    game.ticketView.records[0].kind == law::Kind::parking &&
                    game.ticketView.from == Screen::Road,
                "coming forward opens the record's 交通切符, to be taken");
        Overlay ui;
        const auto colour = paperAt(game, ui);
        std::map<Action, int> buttons;
        for (const auto& b : ui.regions())
            ++buttons[b.action];
        require(near(colour, ticket::style::paperBlue) && buttons[Action::Accept] == 1 &&
                    buttons[Action::Back] == 0,
                "the 青切符 is on its blue paper with 切符を受け取る alone");
        Link link;
        require(game.openLink(link) == "busy", "a link waits until the ticket is taken");
        game.action(Action::Back);
        game.action(Action::Pause);
        game.action(Action::Title);
        require(game.screen == Screen::Ticket,
                "neither Esc, a pause nor the title leaves the ticket to be taken");
        // Each ↓ moves the window down the paper and the screen with it, until the paper's foot; ↑ from
        // there moves it back at once.
        const auto screenAt = [&] {
            vector<uint8_t> pixels(1100 * 860 * 4);
            ui.draw(game, 1100, 860, false, pixels.data(), 1100 * 4);
            return pixels;
        };
        const int stops = int(game.ticketView.stops.size());
        auto shown = screenAt();
        bool moved = stops > 1 && screenAt() == shown;
        for (int i = 1; i < stops; ++i) {
            const float before = game.ticketView.stops[size_t(game.ticketView.part)];
            game.action(Action::Down);
            auto now = screenAt();
            moved = moved && game.ticketView.part == i && game.ticketView.stops[size_t(i)] > before &&
                    now != shown;
            shown = std::move(now);
        }
        game.action(Action::Down);
        const bool stayed = game.ticketView.part == stops - 1 && screenAt() == shown;
        game.action(Action::Up);
        moved = moved && stayed && game.ticketView.part == stops - 2 && screenAt() != shown;
        require(moved, "every ↓ moves the form on screen until its foot, and ↑ from there moves it back");
        game.action(Action::Accept);
        require(game.screen == Screen::Road && game.ticketView.records.empty() && !game.ticketView.mustAccept,
                "切符を受け取る goes back to the road");
    }
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.setScreen(Screen::Road);
        game.penalty = law::Kind::parking;
        game.setScreen(Screen::Parking);
        game.action(Action::Pay);
        require(game.screen == Screen::Road && game.ticketView.records.empty() && game.tickets.size() == 1,
                "the 放置違反金 is an order to the owner, with no ticket");
        game.action(Action::Review);
        game.action(Action::ViewTicket, 0);
        require(game.screen == Screen::Review, "nor does 違反の記録 offer one for it");
    }
    // 違反の記録's 切符を見る: the record's form, 戻る back to the page it was opened from.
    {
        Game game(catalog, city);
        for (int i = 0; i < 4; ++i)
            game.history.push_back(caught(i % 2 ? law::Kind::phone : law::Kind::seatBelt, 10 + i));
        game.history.push_back(speeding);
        game.action(Action::Stats);
        game.action(Action::Review);
        game.action(Action::Up);
        const int page = game.selected;
        game.action(Action::ViewTicket, 4);
        require(game.screen == Screen::Ticket && !game.ticketView.mustAccept &&
                    game.ticketView.records.size() == 1 && game.ticketView.records[0].criminal,
                "切符を見る opens the record's form, not to be taken");
        Overlay ui;
        require(near(paperAt(game, ui), ticket::style::paperRed),
                "the criminal record's 赤切符 is on its red paper");
        game.action(Action::Pause);
        require(game.screen == Screen::Review && game.selected == page && game.reviewFrom == Screen::Record,
                "Esc goes back to 違反の記録 on the page it was opened from");
        game.action(Action::ViewTicket, 99);
        require(game.screen == Screen::Review, "a record that is not there opens nothing");
        game.action(Action::Back);
        game.record.points = 6;
        game.action(Action::NextDay);
        game.action(Action::Review);
        game.action(Action::ViewTicket, 0);
        require(game.screen == Screen::Review && game.dayEndOpen() && !game.ticketOffered(game.records()[0]),
                "over 1 日の終わり the record offers and opens no ticket, its 処分 still pending");
    }
    // The roadside's ticket (Game::issueTicket): the ledger's uncaught records, cited as caught by the one
    // who stopped the car once it is taken, and not before.
    {
        Game game(catalog, city);
        game.prefs.rules = true;
        game.setScreen(Screen::Road);
        const int a = game.commit(charge(law::Kind::phone), 0);
        const int b = game.commit(charge(law::Kind::seatBelt), 0);
        const int before = game.record.points;
        const int unknown[] = {9999};
        require(a > 0 && b > 0 && !game.issueTicket(unknown, true, Ticket::Detector::Patrol) &&
                    game.screen == Screen::Road,
                "records not in the ledger open no ticket");
        const int ids[] = {a, b};
        require(game.issueTicket(ids, true, Ticket::Detector::Patrol) && game.screen == Screen::Ticket &&
                    game.ticketView.records.size() == 2 &&
                    buildTicket(game.ticketView.records).totalPoints ==
                        lawSpec(law::Kind::phone).points + lawSpec(law::Kind::seatBelt).points &&
                    game.ticket(a)->status == Ticket::Status::Uncaught,
                "the roadside's ticket lists the records with their points, still uncaught while it is up");
        game.action(Action::Back);
        require(game.screen == Screen::Ticket, "Esc does not leave the roadside's ticket");
        game.action(Action::Accept);
        const auto* first = game.ticket(a);
        const auto* second = game.ticket(b);
        require(game.screen == Screen::Road && first->status == Ticket::Status::Caught &&
                    second->status == Ticket::Status::Caught && first->by == Ticket::Detector::Patrol &&
                    second->by == Ticket::Detector::Patrol &&
                    game.record.points ==
                        before + lawSpec(law::Kind::phone).points + lawSpec(law::Kind::seatBelt).points,
                "taking it cites both records as the patrol's, their points counted");
    }
}
void checkCity(const Catalog& catalog, Survey survey, const Materials& materials) {
    City city(catalog, {}, std::move(survey));
    const auto match = city.spawn({});
    require(bool(match), "car starts on a road");
    const auto& road = city.graph.roads[match.step.edge];
    const Point dir = road.direction(match.step.sign);
    const auto route = city.graph.follow(match.p, dir, 455, road.height(match.p));
    log("spawn_tested", {{"x", match.p.x},
                         {"z", match.p.z},
                         {"road", road.name},
                         {"yaw", yawOf(dir)},
                         {"width", road.width},
                         {"distance", route.length()},
                         {"y", road.height(match.p)},
                         {"town", city.district}});
    require(!city.collision(match.p, dir, road.height(match.p)), "spawn avoids walls");
    require(match.gap < 65, "spawn near Tokyo Station");
    require(!route.empty(), "connected lane at spawn");
    checkTreePlanting(city, catalog, materials);
    checkView(city);
    checkSettings(catalog, city);
    checkViewSwing(catalog, city);
    checkFarStream(catalog, city);
    checkFarGround(catalog, city);
    checkCockpitCamera(catalog, city);
    checkPlay(catalog, city);
    checkStamps(catalog, city);
    checkSanctions(catalog, city);
    checkRecords(catalog, city);
    checkViolationMoment(catalog, city);
    checkTicketForm(catalog, city);
    checkLinks(catalog, city);
    checkGameClock(catalog, city);
    checkGameTide(catalog, city);
    checkStartMap(catalog, city);
    checkArrival(catalog, city);
    checkWideMap(catalog, city);
    for (const auto& step : route.steps)
        require(city.graph.roads[step.edge].lanes(step.sign) > 0, "route respects one-way lanes");
    for (int i = 1; i < 5; ++i) {
        const auto route = city.graph.plan(match.p, dir, catalog.starts[i].p, road.height(match.p));
        if (route.empty())
            continue;
        log("route_tested", {{"name", catalog.starts[i].name},
                             {"length", route.length()},
                             {"remaining", distance(route.path.back(), catalog.starts[i].p)}});
    }
    checkWalkways(city);
    checkUnderpass(city);
    checkGuides(city, catalog);
    checkSignalBases(city, catalog);
    checkBore(city);
    checkKerbside(city, catalog);
    checkTerraces(city);
    checkWater(city, catalog, materials);
    checkLaneClearance(city);
    checkKerbAhead(city);
    checkRightTurn(city);
    checkEntryYield(city);
    checkRainCover(city);
}
} // namespace
int main(int argc, char** argv) try {
    argc = web::takeOption(argc, argv);
    if (argc < 2)
        return 1;
    const fs::path root = argv[1];
    const bool trips = argc >= 4 && string(argv[2]) == "--check-pilot-trips";
    const bool tripods = argc >= 4 && string(argv[2]) == "--check-portable-lanes";
    const bool wardens = argc >= 4 && string(argv[2]) == "--check-wardens";
    const string option = argc == 3 ? argv[2] : "";
    const bool sweep = option == "--measure-physics";
    const bool offline = option == "--measure-offline-routes";
    // The session opens before the catalog, as in Main.cpp: loading it already logs (tree_species_read,
    // expressway_spots_read), and a log that a later step checks must start with session_start under the
    // bundle's build. Why not keep the plain test run out of the session: Trace::begin refuses earlier
    // events, and only this run reaches CI, so it is what holds the order in place.
    const bool measuring = sweep || offline;
    const string mode = trips       ? "check-pilot-trips"
                        : tripods   ? "check-portable-lanes"
                        : wardens   ? "check-wardens"
                        : measuring ? option.substr(2)
                                    : "native-tests";
    Trace::begin({}, root, mode);
    const Catalog catalog(root);
    if (trips) {
        // The 6th argument is the hour where it reads whole as a number (check-mac-trips passes it, empty
        // for 13:00), and the trips' file after it; otherwise it is the trips' file. Why not one place for
        // each: the hour came on the bus-lane branch and the file on main, both as the 6th, and either way
        // of calling it is in knowledge/.
        const char* sixth = argc >= 7 ? argv[6] : "";
        char* end = nullptr;
        const float parsed = std::strtof(sixth, &end);
        const bool isHour = *sixth != '\0' && end != sixth && *end == '\0';
        const bool isFileSixth = *sixth != '\0' && !isHour;
        const char* tripsFile = isFileSixth ? sixth : argc >= 8 ? argv[7] : "";
        checkPilotTrips(catalog, argv[3], argc >= 5 ? std::atoi(argv[4]) : 80,
                        argc >= 6 ? std::atoi(argv[5]) : 1,
                        isHour ? std::optional<float>(parsed) : std::nullopt, tripsFile);
        Trace::end(0);
        return 0;
    }
    if (tripods) {
        checkPortableLanes(catalog, argv[3], argc >= 5 ? std::atoi(argv[4]) : 365);
        Trace::end(0);
        return 0;
    }
    if (wardens) {
        checkWardenWays(catalog, argv[3]);
        Trace::end(0);
        return 0;
    }
    // The 駐車監視員's checks alone, for working on them.
    if (option == "--check-wardens") {
        checkWardens(catalog);
        checkWardenModels(Assets(catalog));
        Trace::end(0);
        return 0;
    }
    // The rooftops' checks alone, for working on them (the whole run takes minutes).
    if (option == "--check-rooftops") {
        checkRooftops(catalog, Assets(catalog));
        Trace::end(0);
        return 0;
    }
    // The hour's cars, people and bicycles alone, for working on them.
    if (option == "--check-demand") {
        checkStreetDemand(catalog);
        Trace::end(0);
        return 0;
    }
    // 事故対応 and ひき逃げ alone, for working on them.
    if (option == "--check-hit-and-run") {
        checkHitAndRun(catalog);
        Trace::end(0);
        return 0;
    }
    // The 合図, lane and section rules' checks alone (Signals.cpp), for working on them.
    if (option == "--check-signals") {
        checkSignals(catalog);
        Trace::end(0);
        return 0;
    }
    // The screenshot's checks alone (Photo.cpp), for working on them.
    if (option == "--check-photo") {
        checkPhoto(catalog);
        Trace::end(0);
        return 0;
    }
    // The police's checks alone (the rules, the units, the pursuit and the stop), for working on them.
    if (option == "--check-pursuit") {
        checkPursuit(catalog);
        Trace::end(0);
        return 0;
    }
    // The web's streets' checks alone, for working on them.
    if (option == "--check-web-streets") {
        checkWebStreets(catalog);
        Trace::end(0);
        return 0;
    }
    // Stage 3's checks alone (the helicopter, the 検問, their drawing and the rotor), for working on them.
    if (option == "--check-stage-three") {
        checkStageThree(catalog);
        checkStageThreeModels(catalog, Assets(catalog));
        Trace::end(0);
        return 0;
    }
    // The オービス' checks alone (the fixed devices and the 可搬式 units), for working on them.
    if (option == "--check-orbis") {
        checkOrbis(catalog);
        checkOrbisModels(catalog, Assets(catalog));
        Trace::end(0);
        return 0;
    }
    // ミラーの飾り's checks alone, for working on them.
    if (option == "--check-charm") {
        checkCharm(catalog);
        checkCharmDrawing(catalog, Assets(catalog));
        Trace::end(0);
        return 0;
    }
    // ジャイロ操作's checks alone, for working on them.
    if (option == "--check-tilt") {
        checkTilt(catalog);
        Trace::end(0);
        return 0;
    }
    // The 袖看板's checks alone, for working on them.
    if (option == "--check-signboards") {
        checkSignboards(catalog, Assets(catalog));
        Trace::end(0);
        return 0;
    }
    if (measuring) {
        if (offline)
            measureOfflineRoutes(catalog);
        else
            measurePhysics(catalog);
        Trace::end(0);
        return 0;
    }
    require(catalog.town({}) != nullptr, "Tokyo Station has an address");
    require(catalog.places.size() > 6000, "open data and destinations");
    require(!catalog.search({}, "Tokyo", true).empty(), "search by English station name");
    require(catalog.landmarks.size() >= 13, "all landmarks");
    require(Tile::at({}) == Tile{58211, 25806, 16}, "GSI tile at Tokyo Station");
    checkAtlas(catalog);
    checkDesktopFrames();
    checkClock();
    checkSeasons();
    checkTide();
    checkStreetDemand(catalog);
    checkReleaseNotes(catalog, root);
    checkTreeKinds(catalog);
    checkGeoid(root);
    checkSizes();
    checkGraphics(catalog);
    checkToolbar(catalog);
    checkOptics(root);
    checkBlur();
    checkFlare();
    checkFarLights(catalog);
    checkFarStreamReplay(catalog);
    checkFarStreamRing(catalog);
    checkGround(catalog);
    checkSkylinePrune();
    checkSkylineReplay(catalog);
    checkSkylineMemory();
    checkFarHaze();
    checkProjection();
    checkClosures();
    checkRoadFragments();
    checkRoadPaint();
    checkModels(root);
    checkCabinLayout(root);
    checkGlassRules(root);
    checkWipers();
    checkRainRate();
    checkRainGlass();
    checkPursuit(catalog);
    checkHitAndRun(catalog);
    checkWardens(catalog);
    checkStageThree(catalog);
    checkOrbis(catalog);
    checkPhoto(catalog);
    checkGlassWiring(catalog);
    checkCharm(catalog);
    checkTilt(catalog);
    // Once for the run: the street-tree check builds scenes of the city further down.
    const Assets assets(catalog);
    checkCharmDrawing(catalog, assets);
    checkStageThreeModels(catalog, assets);
    checkWardenModels(assets);
    checkOrbisModels(catalog, assets);
    checkTreeModels(assets);
    checkGroundSurface(catalog, assets.textures);
    {
        Placement display{};
        for (const string model : {"GoodsFruit", "GoodsWagon"}) {
            display.model = model;
            require(display.modelAt(9.99f) == "GoodsCovered" && display.modelAt(10) == model &&
                        display.modelAt(19.99f) == model && display.modelAt(20) == "GoodsCovered" &&
                        !assets.models.at(display.modelAt(21.25f)).vertices.empty(),
                    "retail stands switch between stocked and covered at the shared opening hours");
        }
        display.model = "Vending";
        require(display.modelAt(23) == "Vending", "the retail schedule never hides a vending machine");
        const auto facade = assets.textures.find("office_glass");
        const auto& paint = assets.images.at(facade).rgba;
        bool opaque = false, transparent = false;
        for (size_t i = 3; i < paint.size(); i += 4) {
            opaque |= paint[i] > 215;
            transparent |= paint[i] < 96;
        }
        require(facade && opaque && transparent && !assets.textures.find("office_glass_mask"),
                "an opaque wall carries the window mask in the facade texture itself");
        Mesh mounted;
        mountAreaMap(mounted, assets.textures.areaBoard, matrix_identity_float4x4, 753);
        int face = 0;
        for (const auto& v : mounted.vertices) {
            if (v.kind != Sign) {
                require(v.texture != 753, "area map frame retains the shared Blender texture");
                continue;
            }
            ++face;
            require(v.texture == 753 && (v.uv.x > .5f) == (v.p.x > 0) && (v.uv.y < .5f) == (v.p.y > 1.35f),
                    "map reads from left to right with north at the top");
        }
        require(face == 4, "the board has one mapped face");
    }
    checkControls();
    checkPhysics(catalog);
    checkSignals(catalog);
    checkThroughRoads();
    checkRoadHorizon();
    checkStreetBridges();
    checkExpressway(root);
    checkCrossingFit();
    checkRouteChoice();
    checkStreetFit();
    checkWebStreets(catalog);
    checkLaneCounts();
    checkOpenStructures();
    checkPropertyTables();
    checkFrontWidth();
    checkPassingClearance();
    checkDistrictRules();
    checkShortFacades();
    checkLeaningFacades();
    checkBlankTerrain();
    checkJunctions();
    checkSidewalkPlan();
    checkPoles();
    checkPoleCity(catalog);
    checkChainSpots(catalog, assets);
    checkRooftops(catalog, assets);
    checkSignboards(catalog, assets);
    checkExpresswaySpots(catalog);
    checkExpresswayWarp(catalog);
    checkRampJoin(catalog);
    checkDeckCuts(catalog);
    checkEntrance(catalog, assets);
    checkEntranceBoards(catalog, assets);
    checkCity(catalog, {}, assets.textures);
    checkClockApi(catalog);
    checkTideApi(catalog);
    if (argc >= 3) {
        const fs::path path = argv[2];
        auto block = decodeVectorTile(Tile::at({}), readBytes(path / "station.pbf"));
        auto buildings = decodePlateau(readBytes(path / "station.b3dm"));
        float lowest = 999, highest = -999;
        Point nearest{90000, 90000};
        for (const auto& b : buildings) {
            lowest = std::min(lowest, b.bottom);
            highest = std::max(highest, b.top);
            if (length(b.box.center()) < length(nearest))
                nearest = b.box.center();
        }
        log("decoded_station", {{"features", block.features.size()},
                                {"buildings", buildings.size()},
                                {"min", lowest},
                                {"max", highest},
                                {"nearest", length(nearest)}});
        require(block.features.size() > 20 && buildings.size() > 150, "real GSI and PLATEAU content");
        require(std::count_if(
                    buildings.begin(), buildings.end(),
                    [](const auto& b) { return b.record.seed && b.record.usage && b.record.storeys; }) > 45,
                "the station batch table resolves usage, id and storeys by feature");
        require(lowest > -20 && lowest < 15 && highest > 90 && length(nearest) < 150, "ECEF and geoid");
        if (argc >= 4) {
            Stream stream(catalog, path / "tiles");
            auto world = stream.load({}, true);
            require(world.buildingCount() > 100 && world.online() && !world.terrain.empty(), "live 3D data");
            checkCity(catalog, std::move(world), assets.textures);
            if (argc >= 5) {
                Stream feeds(catalog);
                const auto data = feeds.live();
                require(data.weather.valid, "Tokyo AMeDAS observations");
                log("live_update", {{"weather", data.weather.valid}, {"buses", data.buses.size()}});
            }
        }
    }
    log("native_tests_passed");
    Trace::end(0);
    return 0;
} catch (const std::exception& e) {
    log("native_test_failed", {{"message", e.what()}});
    Trace::end(1);
    return 1;
}
