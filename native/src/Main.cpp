#include "Apple.hpp"
#include "Automation.hpp"
#include "FrameView.hpp"
#include "Game.hpp"
#include "GroundRules.hpp"
#include "Optics.hpp"
#include "Overlay.hpp"
#include "Platform.hpp"
#include "Projection.hpp"
#include "Render.hpp"
#include "Sky.hpp"
#include "Tiles.hpp"
#include "WebRoads.hpp"
#include <chrono>
#include <cstdlib>
#include <mach-o/dyld.h>

using namespace tokyo;
namespace {
fs::path resourceFolder() {
    uint32_t size = 0;
    _NSGetExecutablePath(nullptr, &size);
    vector<char> path(size);
    if (_NSGetExecutablePath(path.data(), &size))
        throw std::runtime_error("App path");
    return fs::canonical(path.data()).parent_path().parent_path() / "Resources";
}
// The far traffic's lights (farLights.ts), 遠 and 近 against なし on the same frame, without the HUD.
// At night (21:15) from 150 m above the car looking north, the band under the horizon is brighter with
// them, more at 遠 than at 近. They are not there by day, on the ground within NEAR_FADE of the player,
// through the wall of a building in front of the eye, or on the pillar and the instruments of a car lifted
// clear of the buildings, though the windscreen shows them.
// Along a two-way road the left half goes away and is red, the right half comes and is white (keeping
// left, 道路交通法 第17条), and rain's haze takes most of what a clear night lets through. Half a slot
// later the left half's lights have gone up the picture, away, and the right half's down, nearer.
// Without the bloom and the lens flare, which would carry a light seen elsewhere onto those.
void verifyFarLights(Renderer& renderer, const City& city, const Scene& scene, Game& game) {
    const auto began = std::chrono::steady_clock::now();
    const int full = far::modeIndex("full"), simple = far::modeIndex("simple"), off = far::modeIndex("off");
    if (full < 0 || simple < 0 || off < 0)
        throw std::runtime_error("The far lights' row lost an option");
    const auto prefs = game.prefs;
    const int camera = game.camera;
    game.prefs.graphics = withItem(game.prefs.graphics, "bloom", "off");
    game.prefs.lensFlare = optics::flareIndex("off");
    struct View {
        F3 eye, at;
        float fov = 50;
    };
    constexpr int clear = 0, rain = 2; // Preferences::weather
    uint64_t slots = 0;
    // Without a view: from the driver's seat, the car and its camera 150 m up. gone: the slots gone by.
    auto shot = [&](float hour, int mode, const std::optional<View>& view, int weather = clear,
                    double gone = 0) {
        game.prefs.clock = hour;
        game.prefs.weather = weather;
        game.prefs.farLights = mode;
        auto frame = game.frame();
        frame.far.phase = far::phaseOf({gone, gone});
        if (view) {
            frameView(frame, city, 960, 600,
                      {{"view",
                        {{"eye", geodetic(view->eye)}, {"lookAt", geodetic(view->at)}, {"fov", view->fov}}}});
        } else {
            constexpr float lift = 150;
            frame.car.height += lift;
            frame.camera.eye.y += lift;
            frame.camera.target.y += lift;
        }
        auto image = renderer.draw(scene, city, frame, 960, 600, nullptr, true);
        slots = renderer.captureStats().farLightSlots;
        return image;
    };
    constexpr float night = 21.25f, day = 13;
    // Pixels that differ at all, in a rectangle.
    const auto changed = [](const Picture& a, const Picture& b, std::array<double, 4> rect) {
        int count = 0;
        for (int y = int(rect[1] * a.height); y < int(rect[3] * a.height); ++y)
            for (int x = int(rect[0] * a.width); x < int(rect[2] * a.width); ++x) {
                const size_t i = (size_t(y) * a.width + x) * 4;
                count += std::equal(a.rgba.begin() + i, a.rgba.begin() + i + 3, b.rgba.begin() + i) ? 0 : 1;
            }
        return count;
    };
    // The right pillar where the horizon passes behind it, and the instruments.
    const std::array<double, 4> whole{0, 0, 1, 1}, pillar{.78, .44, .82, .5}, dash{.38, .62, .62, .82};
    const tokyo::Point car = game.driver.car.p;
    const float ground = city.surfaceHeight(car);
    const tokyo::Point north = car + tokyo::Point{0, -2000};
    const View over{xyz(car, ground + 150), xyz(north, city.surfaceHeight(north))};
    const auto lit = shot(night, full, over);
    const auto fullSlots = slots;
    const auto near = shot(night, simple, over), dark = shot(night, off, over);
    const auto offSlots = slots;
    // Under the horizon, over the drawn city's edge.
    const std::array<double, 4> band{0, .44, 1, .54};
    const auto bright = measure(lit, band, .5), dimmer = measure(near, band, .5),
               plain = measure(dark, band, .5);
    const double gain = bright.meanLuma - plain.meanLuma, nearGain = dimmer.meanLuma - plain.meanLuma;
    const double brightGain = bright.shareAbove - plain.shareAbove;
    // The same band in the rain: the haze's share, on lamps out to 8 km.
    const auto wet = measure(shot(night, full, over, rain), band, .5),
               wetPlain = measure(shot(night, off, over, rain), band, .5);
    const double rainShare = (wet.meanLuma - wetPlain.meanLuma) / std::max(gain, 1e-6);
    // Down the middle of a two-way street of two lanes each way that runs straight north-north-east 0.9
    // to 1.6 km from the eye (farlights.jsonl looks at it from the same place). A long lens, so the two
    // halves are apart. Why not a street found among the slots: this is the only one long and straight
    // enough from inside the city drawn, and a search would hide its loss (knowledge/far-lights.md).
    const tokyo::Point here = project(139.764151, 35.677605), there = project(139.767025, 35.6903);
    const View along{xyz(here, city.surfaceHeight(here) + 200), xyz(there, city.surfaceHeight(there)), 12};
    const auto streetLit = shot(night, full, along), streetDark = shot(night, off, along);
    // What the lights add to each channel in a rectangle.
    const auto added = [&](std::array<double, 4> rect) {
        auto rgb = measure(streetLit, rect, 0).meanRgb;
        const auto unlit = measure(streetDark, rect, 0).meanRgb;
        for (size_t c = 0; c < 3; ++c)
            rgb[c] -= unlit[c];
        return rgb;
    };
    const std::array<double, 4> away{.47, .42, .5, .78}, towards{.5, .42, .53, .78};
    const auto leaving = added(away), coming = added(towards);
    const auto whiteness = [](const std::array<double, 3>& rgb) { return rgb[2] / std::max(rgb[0], 1e-6); };
    const double leftWhite = whiteness(leaving), rightWhite = whiteness(coming);
    // The rows the lights of a rectangle go down the picture in half a slot (negative: up): the shift
    // under which the light added to each row fits best. Why not the change of the mean: the ends' fade
    // and the cars' numbers change it too, by as much with the cars standing still.
    const auto streetLater = shot(night, full, along, clear, .5);
    const auto flowed = [&](std::array<double, 4> rect) {
        const auto rows = [&](const Picture& lit) {
            vector<double> light;
            for (int y = int(rect[1] * lit.height); y < int(rect[3] * lit.height); ++y) {
                const std::array<double, 4> row{rect[0], double(y) / lit.height, rect[2],
                                                double(y + 1) / lit.height};
                light.push_back(measure(lit, row, 0).meanLuma - measure(streetDark, row, 0).meanLuma);
            }
            return light;
        };
        const auto before = rows(streetLit), after = rows(streetLater);
        constexpr int reach = 12;
        int best = 0;
        double least = std::numeric_limits<double>::max();
        for (int shift = -reach; shift <= reach; ++shift) {
            double apart = 0;
            for (int y = reach; y < int(before.size()) - reach; ++y)
                apart += std::pow(after[size_t(y + shift)] - before[size_t(y)], 2);
            if (apart < least) {
                least = apart;
                best = shift;
            }
        }
        return best;
    };
    const int leftFlow = flowed(away), rightFlow = flowed(towards);
    const int dayChange = changed(shot(day, full, over), shot(day, off, over), whole);
    // Straight down from 400 m: the picture's corners are some 350 m from the car.
    const View down{xyz(car, ground + 400), xyz(car, ground)};
    const int nearChange = changed(shot(night, full, down), shot(night, off, down), whole);
    // A tall building's wall filling the middle of the picture, from 25 m before it, 1.6 m up.
    const Building* tower = nullptr;
    for (const auto& building : city.buildings) {
        const tokyo::Point middle = (building.box.lo + building.box.hi) * .5f;
        const bool taller = !tower || building.top - building.bottom > tower->top - tower->bottom;
        if (distance(middle, car) < 300 && taller && !building.canopy && !building.open)
            tower = &building;
    }
    if (!tower)
        throw std::runtime_error("No building near the car to hide the far lights behind");
    const tokyo::Point middle = (tower->box.lo + tower->box.hi) * .5f;
    const tokyo::Point foot = middle + tokyo::Point{0, distance(tower->box.lo, tower->box.hi) * .5f + 25};
    // Level, so the horizon where the lights lie crosses the rectangle behind the wall.
    const F3 stand = xyz(foot, city.surfaceHeight(foot) + 1.6f);
    const View wall{stand, xyz(middle, stand.y)};
    const std::array<double, 4> facade{.4, .4, .6, .6};
    const int wallChange = changed(shot(night, full, wall), shot(night, off, wall), facade);
    game.camera = 1;
    const auto seatLit = shot(night, full, {}), seatDark = shot(night, off, {});
    const int seatChange = changed(seatLit, seatDark, pillar) + changed(seatLit, seatDark, dash);
    const int screenChange = changed(seatLit, seatDark, whole);
    game.camera = camera;
    game.prefs = prefs;
    const auto elapsed = std::chrono::steady_clock::now() - began;
    log("far_lights_verified",
        {{"slots", fullSlots},
         {"farGain", gain},
         {"farNearGain", nearGain},
         {"farBrightGain", brightGain},
         {"farRainShare", rainShare},
         {"farLeftWhiteness", leftWhite},
         {"farRightWhiteness", rightWhite},
         {"farLeftFlow", leftFlow},
         {"farRightFlow", rightFlow},
         {"farDayChanged", dayChange},
         {"farGroundChanged", nearChange},
         {"farWallChanged", wallChange},
         {"farSeatChanged", seatChange},
         {"farWindscreenChanged", screenChange},
         {"backend", renderer.backend()},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count()}});
    const bool drawn = fullSlots > 0 && offSlots == 0;
    if (!drawn)
        throw std::runtime_error("The far lights must be drawn at night at 遠 and not at なし");
    // Round what was measured (0.035, 0.10 and 0.43 of 遠 at 近), on both sides: a lamp drawn under its
    // least size left 0.001 of the band, a car in every slot 0.088 (knowledge/far-lights.md).
    const bool level = gain >= .02 && gain <= .05 && brightGain >= .03;
    const bool shorter = nearGain >= .2 * gain && nearGain <= .8 * gain;
    if (!level || !shorter)
        throw std::runtime_error("The far lights are too faint or too bright under the horizon at night");
    const bool sides = leaving[0] >= .005 && coming[0] >= .005;
    if (!sides || leftWhite >= .7 * rightWhite)
        throw std::runtime_error("The far lights must be red on the left of the road and white on the right");
    if (leftFlow >= 0 || rightFlow <= 0)
        throw std::runtime_error("The far lights must go away on the left of the road and come on the right");
    // Round the 0.44 measured. Without the haze the rain's darker picture gains more from them than the
    // clear one (1.15), and with too thick a haze next to nothing.
    if (rainShare < .2 || rainShare > .7)
        throw std::runtime_error("The rain's haze must dim the far lights and not put them out");
    const bool hidden = nearChange == 0 && wallChange == 0 && seatChange == 0 && screenChange > 0;
    if (dayChange != 0 || !hidden)
        throw std::runtime_error("The far lights show by day, near the player, through a wall or on the "
                                 "cabin, or not through the windscreen");
}
// The ground to the horizon (farGround.ts) and the thin haze over it, on the made-up ring, against the same
// frame without either: from 150 m above the car looking south-east over land and sea. By day the ground
// 2 to 8 km off stands darker than the old fog that was there, at night it glows warm where the sky's blue
// showed; at its end it meets the sky without a line; and it is neither under the wheels, where the
// city has its own ground, nor on the cabin. Without the lights, the bloom and the flare.
void verifyFarGround(Renderer& renderer, const City& city, const Scene& scene, const Catalog& catalog,
                     Game& game) {
    const auto began = std::chrono::steady_clock::now();
    const auto prefs = game.prefs;
    const int camera = game.camera;
    game.prefs.graphics = withItem(game.prefs.graphics, "bloom", "off");
    game.prefs.lensFlare = optics::flareIndex("off");
    game.prefs.farLights = far::modeIndex("off");
    const Scene wide(city, catalog, renderer.materials(), Scene::Usage::Render,
                     far::patternGround(city.center));
    const tokyo::Point car = game.driver.car.p, ahead = car + tokyo::Point{1400, 1400};
    const float ground = city.surfaceHeight(car);
    struct View {
        F3 eye, at;
    };
    uint64_t tiles = 0;
    // Without a view: from the driver's seat, lifted clear of the buildings.
    auto shot = [&](const Scene& drawn, float hour, const std::optional<View>& view) {
        game.prefs.clock = hour;
        game.prefs.weather = 0;
        auto frame = game.frame();
        if (view) {
            frameView(
                frame, city, 960, 600,
                {{"view", {{"eye", geodetic(view->eye)}, {"lookAt", geodetic(view->at)}, {"fov", 50}}}});
        } else {
            constexpr float lift = 150;
            frame.car.height += lift;
            frame.camera.eye.y += lift;
            frame.camera.target.y += lift;
        }
        auto image = renderer.draw(drawn, city, frame, 960, 600, nullptr, true);
        tiles = renderer.captureStats().farGroundTiles;
        return image;
    };
    constexpr float night = 21.25f, day = 13;
    const View over{xyz(car, ground + 150), xyz(ahead, city.surfaceHeight(ahead))};
    const View down{xyz(car, ground + 40), xyz(car, ground)};
    const auto pictures = [&](const Scene& drawn) {
        renderer.setScene(drawn);
        std::array<Picture, 4> out{
            shot(drawn, day, over), shot(drawn, night, over), shot(drawn, day, down), {}};
        game.camera = 1;
        out[3] = shot(drawn, day, std::nullopt);
        game.camera = camera;
        return out;
    };
    const auto with = pictures(wide);
    const auto drawnTiles = tiles;
    const auto without = pictures(scene);
    const auto bareTiles = tiles;
    // The horizon is 4.3° over the middle of a 50° picture (v 0.419). The ground 2 to 8 km off; and a
    // sliver on either side of the ground's end, some 40 km off and 0.4° under the horizon.
    const std::array<double, 4> land{0, .44, 1, .49}, under{0, .428, 1, .432}, above{0, .419, 1, .423};
    const std::array<double, 4> whole{0, 0, 1, 1}, dash{.38, .62, .62, .82};
    const double dayLuma = measure(with[0], land, 0).meanLuma,
                 fogLuma = measure(without[0], land, 0).meanLuma;
    const auto warmth = [&](const Picture& image) {
        const auto rgb = measure(image, land, 0).meanRgb;
        return rgb[0] / std::max(rgb[2], 1e-6);
    };
    const double glow = warmth(with[1]), sky = warmth(without[1]);
    const double nightLuma = measure(with[1], land, 0).meanLuma;
    const auto step = [&](const Picture& image) {
        return std::abs(measure(image, under, 0).meanLuma - measure(image, above, 0).meanLuma);
    };
    const double dayStep = step(with[0]), nightStep = step(with[1]);
    const double wheelsApart =
        std::abs(measure(with[2], whole, 0).meanLuma - measure(without[2], whole, 0).meanLuma);
    const auto differs = [](const Picture& a, const Picture& b, std::array<double, 4> rect) {
        int count = 0;
        for (int y = int(rect[1] * a.height); y < int(rect[3] * a.height); ++y)
            for (int x = int(rect[0] * a.width); x < int(rect[2] * a.width); ++x) {
                const size_t i = (size_t(y) * a.width + x) * 4;
                count += std::equal(a.rgba.begin() + i, a.rgba.begin() + i + 3, b.rgba.begin() + i) ? 0 : 1;
            }
        return count;
    };
    const int dashChange = differs(with[3], without[3], dash),
              screenChange = differs(with[3], without[3], whole);
    game.camera = camera;
    game.prefs = prefs;
    const auto elapsed = std::chrono::steady_clock::now() - began;
    log("far_ground_verified",
        {{"tiles", drawnTiles},
         {"groundDayLuma", dayLuma},
         {"groundFogLuma", fogLuma},
         {"groundWarmth", glow},
         {"groundSkyWarmth", sky},
         {"groundNightLuma", nightLuma},
         {"groundDayStep", dayStep},
         {"groundNightStep", nightStep},
         {"groundWheelsApart", wheelsApart},
         {"groundSeatChanged", dashChange},
         {"groundWindscreenChanged", screenChange},
         {"backend", renderer.backend()},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count()}});
    const bool drawn = drawnTiles == uint64_t(wide.farGround->tiles()) && bareTiles == 0;
    if (!drawn)
        throw std::runtime_error("The far ground must be drawn whole with a ring and not at all without");
    // Round what was measured: 0.11 darker by day, warmth 0.73 against the sky's 0.57 and luma 0.31 at
    // night (under the Web's own glow 0.49).
    const bool standsOut = fogLuma - dayLuma >= .05 && fogLuma - dayLuma <= .25;
    const bool glows = glow - sky >= .08 && nightLuma >= .2 && nightLuma <= .4;
    if (!standsOut || !glows)
        throw std::runtime_error("The far ground is lost in the haze by day, or its glow at night is out of "
                                 "range");
    const bool meetsSky = dayStep <= .012 && nightStep <= .016;
    if (!meetsSky)
        throw std::runtime_error("The far ground's end shows as a line against the sky");
    // 0.014 apart by the haze alone: the old fog left on the city makes it 0, the hole filled 0.04.
    const bool keepsOwn = wheelsApart >= .005 && wheelsApart <= .03 && dashChange == 0 && screenChange > 0;
    if (!keepsOwn)
        throw std::runtime_error("The far ground covers the city's own ground or the cabin, does not show "
                                 "through the windscreen, or the city keeps the old fog under it");
}
// The far skyline (buildings.ts's coarse tiles under facade.ts's farFacadeMaterial) on the made-up towers 3
// to 7 km north-west, over the made-up ring, against the same ring without them, from 150 m above the car.
// By day the towers stand out of the haze, more at their tops than at their feet, where the haze is
// thicker; at night their windows light them, at the level of the same tower drawn as the city's own; and
// they are drawn with the ring and not at all without it. Without the lights, the bloom and the flare.
void verifyFarSkyline(Renderer& renderer, const City& city, const Scene& scene, const Catalog& catalog,
                      Game& game) {
    const auto began = std::chrono::steady_clock::now();
    const auto prefs = game.prefs;
    game.prefs.graphics = withItem(game.prefs.graphics, "bloom", "off");
    game.prefs.lensFlare = optics::flareIndex("off");
    game.prefs.farLights = far::modeIndex("off");
    const auto ring = far::patternGround(city.center);
    const auto towers = far::patternSkyline(city.center);
    const Scene with(city, catalog, renderer.materials(), Scene::Usage::Render, ring, towers);
    const Scene without(city, catalog, renderer.materials(), Scene::Usage::Render, ring);
    const Scene bare(city, catalog, renderer.materials(), Scene::Usage::Render, nullptr, towers);
    const tokyo::Point car = game.driver.car.p, aim = car + tokyo::Point{-1400, -1400};
    const F3 eye = xyz(car, city.surfaceHeight(car) + 150), at = xyz(aim, city.surfaceHeight(aim));
    uint64_t tiles = 0;
    const auto shotAt = [&](const Scene& drawn, float hour, F3 from, F3 to, float fov, int width,
                            int height) {
        renderer.setScene(drawn);
        game.prefs.clock = hour;
        game.prefs.weather = 0;
        auto frame = game.frame();
        frameView(frame, city, width, height,
                  {{"view", {{"eye", geodetic(from)}, {"lookAt", geodetic(to)}, {"fov", fov}}}});
        auto image = renderer.draw(drawn, city, frame, width, height, nullptr, true);
        tiles = renderer.captureStats().farSkylineTiles;
        return image;
    };
    const auto shot = [&](const Scene& drawn, float hour) {
        return shotAt(drawn, hour, eye, at, 50, 960, 600);
    };
    constexpr float night = 21.25f, day = 13;
    const auto dayWith = shot(with, day);
    const auto drawnTiles = tiles;
    const auto nightWith = shot(with, night);
    const auto dayWithout = shot(without, day);
    const auto nightWithout = shot(without, night);
    constexpr float late = 3.5f;
    const auto lateWith = shot(with, late), lateWithout = shot(without, late);
    shot(bare, day);
    const auto bareTiles = tiles;
    const auto luma = [](const Picture& image, size_t i) {
        return (.2126 * image.rgba[i] + .7152 * image.rgba[i + 1] + .0722 * image.rgba[i + 2]) / 255;
    };
    // The pixels the towers change, their rows, and how much they change.
    struct Change {
        int pixels = 0, top = 1 << 30, bottom = -1;
        double contrast = 0, upper = 0, lower = 0, litLuma = 0, darkLuma = 0, red = 0, blue = 0;
    };
    const auto changed = [&](const Picture& a, const Picture& b) {
        Change c;
        vector<std::pair<int, double>> rows;
        for (int y = 0; y < a.height; ++y)
            for (int x = 0; x < a.width; ++x) {
                const size_t i = (size_t(y) * size_t(a.width) + size_t(x)) * 4;
                const int apart = std::abs(a.rgba[i] - b.rgba[i]) + std::abs(a.rgba[i + 1] - b.rgba[i + 1]) +
                                  std::abs(a.rgba[i + 2] - b.rgba[i + 2]);
                if (apart < 6)
                    continue;
                const double d = std::abs(luma(a, i) - luma(b, i));
                rows.emplace_back(y, d);
                c.pixels++;
                c.top = std::min(c.top, y);
                c.bottom = std::max(c.bottom, y);
                c.contrast += d;
                c.litLuma += luma(a, i);
                c.darkLuma += luma(b, i);
                c.red += a.rgba[i];
                c.blue += a.rgba[i + 2];
            }
        if (!c.pixels)
            return c;
        // Their upper and lower quarters by row: the towers' tops and feet.
        const int span = std::max(1, c.bottom - c.top);
        int upper = 0, lower = 0;
        for (const auto& [y, d] : rows) {
            const double at = double(y - c.top) / span;
            if (at < .25) {
                c.upper += d;
                ++upper;
            } else if (at > .75) {
                c.lower += d;
                ++lower;
            }
        }
        c.upper /= std::max(upper, 1);
        c.lower /= std::max(lower, 1);
        c.contrast /= c.pixels;
        c.litLuma /= c.pixels;
        c.darkLuma /= c.pixels;
        return c;
    };
    const auto byDay = changed(dayWith, dayWithout), atNight = changed(nightWith, nightWithout);
    // The light the towers' windows add at night, per pixel of the picture, back through the gamma and the
    // film curve (Drive.metal film): close in (8°, 960 × 600: a pane some 4 pixels, lit pane by pane) and the
    // same view at an eighth of the size (a storey under a pixel, lit as its share). As the panes average to
    // their storey's share and the storeys to the building's, both add the same light; the towers' edges,
    // whole pixels at the one and parts at the other, count in it by their area.
    const auto exposed = [](int value) {
        const double y = std::min(std::pow(value / 255., 2.2), .999);
        const double a = 2.51 - 2.43 * y, b = .03 - .59 * y, c = -.14 * y;
        return (-b + std::sqrt(b * b - 4 * a * c)) / (2 * a);
    };
    const auto added = [&](const Picture& with, const Picture& without) {
        double sum = 0;
        for (size_t i = 0; i + 3 < with.rgba.size(); i += 4) {
            const auto light = [&](const Picture& p) {
                return .2126 * exposed(p.rgba[i]) + .7152 * exposed(p.rgba[i + 1]) +
                       .0722 * exposed(p.rgba[i + 2]);
            };
            sum += light(with) - light(without);
        }
        return sum / double(with.width * with.height);
    };
    // patternSkyline's second tower (3.5 km north-west, 120 m tall at least), aimed at 150 m T.P. through a
    // point half way, as a view's lookAt is to lie within the loaded region (frameView).
    const tokyo::Point tower = city.center + tokyo::Point{-2450, -2450};
    const F3 towerAt = eye + (xyz(tower, 150) - eye) * .5f;
    // The light a scene's windows add in a view: the change it makes from 3:30 to 21:15 against the same view
    // without it. Why not its change at 21:15 alone: a quiet building's dark wall in the haze takes off more
    // than its few lit windows add, and that is its draw, not its windows.
    const auto windowsOf = [&](const Scene& drawn, F3 to, float fov, int width, int height) {
        const auto view = [&](const Scene& s, float hour) {
            return shotAt(s, hour, eye, to, fov, width, height);
        };
        return added(view(drawn, night), view(without, night)) -
               added(view(drawn, late), view(without, late));
    };
    const auto paned = windowsOf(with, towerAt, 8, 960, 600);
    const auto storeyed = windowsOf(with, towerAt, 8, 120, 75);
    const double paneToShare = paned / std::max(storeyed, 1e-9);
    // The same over the 50° view, per pixel the towers change.
    const double nightAdded = (added(nightWith, nightWithout) - added(lateWith, lateWithout)) *
                              double(nightWith.width * nightWith.height) / std::max(atNight.pixels, 1);
    // The same made-up tower (patternSkyline's second) 1.2 km north-west, as the city's own building and on
    // the far skyline, the light its windows add as above. (1) As the city's, filling a narrow view (2.9°,
    // 960 × 600: a pane some 32 pixels, the window mask's 2nd mip level), at a quarter of the size (a pane 8
    // pixels, the mask's 4th level) and an eighth (a pane 4 pixels, its 5th level, where it was being lost):
    // the same panes lit, the panes' fade not yet begun (NEAR_WINDOWS), so the same light. Why not smaller:
    // there the panes go over to their share, and this tower's draws light more of them than its share. (2)
    // Whole in a 120 × 75 view, a storey and a pane under a pixel, each copy at its share: near and far
    // alike. Why not near against far at 960 × 600: their panes are lit by draws of their own, the city's by
    // the pane and the far skyline's by the storey (as the Web's), and on 17 storeys the draws alone set the
    // two 1.4 times apart.
    const tokyo::Point place = car + tokyo::Point{-850, -850};
    const auto copy = far::patternTower(city.center, 1, place);
    City twin = city;
    twin.buildings.push_back(copy);
    const Scene nearOne(twin, catalog, renderer.materials(), Scene::Usage::Render, ring);
    const Scene farOne(city, catalog, renderer.materials(), Scene::Usage::Render, ring,
                       far::skylineOf(city.center, {copy}));
    const F3 middleAt = eye + (xyz(place, copy.bottom + 60) - eye) * .5f;
    const double nearWhole = windowsOf(nearOne, middleAt, 2.9f, 960, 600),
                 nearQuarter = windowsOf(nearOne, middleAt, 2.9f, 240, 150),
                 nearSmall = windowsOf(nearOne, middleAt, 2.9f, 120, 75);
    const double quarterKept = nearQuarter / std::max(nearWhole, 1e-9),
                 nearKept = nearSmall / std::max(nearWhole, 1e-9);
    const float tall = copy.top - copy.bottom;
    const F3 wholeAt = eye + (xyz(place, copy.bottom + tall * .5f) - eye) * .5f;
    const float wholeFov = 2 * std::atan(.65f * tall / distance(place, car)) * 180 / float(M_PI);
    const double nearAll = windowsOf(nearOne, wholeAt, wholeFov, 120, 75),
                 farAll = windowsOf(farOne, wholeAt, wholeFov, 120, 75);
    const double nearToFar = nearAll / std::max(farAll, 1e-9);
    const double warmth = atNight.red / std::max(atNight.blue, 1.);
    game.prefs = prefs;
    renderer.setScene(scene);
    const auto elapsed = std::chrono::steady_clock::now() - began;
    log("far_skyline_verified",
        {{"tiles", drawnTiles},
         {"skylineDayPixels", byDay.pixels},
         {"skylineDayContrast", byDay.contrast},
         {"skylineTopContrast", byDay.upper},
         {"skylineFootContrast", byDay.lower},
         {"skylineNightPixels", atNight.pixels},
         {"skylineNightLuma", atNight.litLuma},
         {"skylineNightSkyLuma", atNight.darkLuma},
         {"skylineNightWarmth", warmth},
         {"skylinePanedLight", paned},
         {"skylineStoreyedLight", storeyed},
         {"skylinePaneToShare", paneToShare},
         {"skylineNightAdded", nightAdded},
         {"skylineNearWholeLight", nearWhole},
         {"skylineNearQuarterLight", nearQuarter},
         {"skylineNearSmallLight", nearSmall},
         {"skylineNearQuarterKept", quarterKept},
         {"skylineNearKept", nearKept},
         {"skylineNearAllLight", nearAll},
         {"skylineFarAllLight", farAll},
         {"skylineNearToFar", nearToFar},
         {"backend", renderer.backend()},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count()}});
    const bool drawn = drawnTiles == uint64_t(towers->tiles.size()) && bareTiles == 0;
    if (!drawn)
        throw std::runtime_error("The far skyline must be drawn with the far ground and not without it");
    // Round the 2,703 pixels and 0.084 measured; the feet 0.035 against the tops' 0.112.
    const bool outlined = byDay.pixels >= 1000 && byDay.contrast >= .04;
    const bool sinks = byDay.lower < byDay.upper;
    if (!outlined || !sinks)
        throw std::runtime_error("The far skyline is lost in the haze by day, or its feet stand out of it");
    // Their windows light the towers: half the 0.021 measured per pixel they change. This asks only whether
    // they are lit; their level is asked of the near copy below. Why not whether the towers stand above the
    // air behind them (0.015 asked till their draws were floored): a quiet tower's dark wall in the haze
    // takes off more than its few lit windows add, and the made-up towers' draws fell so (0.316 against
    // the air's 0.319).
    const bool lit = atNight.pixels >= 100 && nightAdded >= .01;
    if (!lit)
        throw std::runtime_error("The far skyline's windows are not lit at night");
    const bool even = storeyed > 0 && paneToShare > .8 && paneToShare < 1.25;
    if (!even)
        throw std::runtime_error(
            "The far skyline's windows add other light pane by pane than as their share");
    // Why: the city's windows once went dark with the mask's mip levels (to 3 % of their light at an eighth
    // of the size) while the far ones kept their mean, and the far towers stood twice as bright as the walls
    // before them (knowledge/far-skyline.md).
    const bool kept =
        nearWhole > 0 && quarterKept > .8 && quarterKept < 1.25 && nearKept > .8 && nearKept < 1.25;
    if (!kept)
        throw std::runtime_error("The city's windows add other light as their wall shrinks on the screen");
    const bool meets = farAll > 0 && nearToFar > .85 && nearToFar < 1.15;
    if (!meets)
        throw std::runtime_error("A tower's windows add other light on the far skyline than in the city");
}
// The aerial photo on the city's ground (Ground.hpp, Drive.metal GROUND_PHOTO), its made-up pattern straight
// down from 600 m over the chunk under the start at noon. Where the ground shows the photo (the pixels the
// pattern changed), red grows to the east and green to the south as the pattern's do, so a flip or a turn of
// the window would show; and the picture is not the one without it. Points of the chunk are found in the
// picture through the camera's projection and the chunk's own Mercator corners, not the shader's mapping.
void verifyGround(Renderer& renderer, const City& city, const Scene& scene, Game& game) {
    const auto began = std::chrono::steady_clock::now();
    const Tile chunk = Tile::at(game.driver.car.p, rules::ground::terrainZoom);
    const tokyo::Point middle = chunk.point(.5, .5);
    const float ground = city.terrainHeight(middle);
    constexpr int width = 960, height = 600;
    auto frame = game.frame();
    frame.hour = 13;
    frame.rain = 0;
    frame.effects.lensFlare = optics::flareIndex("off");
    frame.camera = {xyz(middle, ground + 600), xyz(middle, ground), 70};
    ground::Layer layer;
    const int sharpest = rules::ground::maxZoom[ground::drawnView];
    const auto settle = [&](ground::Style style) {
        return settleGround(renderer, layer, nullptr, middle, style, sharpest, 0);
    };
    settle(ground::Style::None);
    renderer.draw(scene, city, frame, width, height, nullptr, true);
    // The work of a frame: Metal 4's executions, the direct path's draws; the reflections' cube adds its six
    // faces' to a frame that draws it again.
    const auto work = [&] { return renderer.captureStats().executions + renderer.captureStats().draws; };
    const auto plain = renderer.draw(scene, city, frame, width, height, nullptr, true);
    const auto plainWork = work();
    const auto shown = settle(ground::Style::Pattern);
    const auto laid = renderer.draw(scene, city, frame, width, height, nullptr, true);
    const auto laidWork = work();
    // Photo without a stream asks for nothing and counts nothing, the pattern still drawn until it comes.
    const auto unfetched = settle(ground::Style::Photo);
    settle(ground::Style::None);
    const Projection lens(frame.camera, width, height);
    struct Side {
        double sum = 0;
        int count = 0;
        double mean() const { return count ? sum / count : 0; }
    };
    Side east, west, south, north;
    int changed = 0;
    for (int j = 1; j < 20; ++j)
        for (int i = 1; i < 20; ++i) {
            const double u = i / 20., v = j / 20.;
            const auto place = chunk.point(u, v);
            const auto seen = lens.image(xyz(place, city.terrainHeight(place)));
            if (!seen.inFrame())
                continue;
            const size_t at = (size_t(seen.uv.y * height) * width + size_t(seen.uv.x * width)) * 4;
            const bool photo = std::abs(int(laid.rgba[at]) - int(plain.rgba[at])) > 3 ||
                               std::abs(int(laid.rgba[at + 1]) - int(plain.rgba[at + 1])) > 3;
            if (!photo)
                continue;
            ++changed;
            const double red = laid.rgba[at], green = laid.rgba[at + 1];
            auto& across = u > .6 ? east : west;
            auto& down = v > .6 ? south : north;
            if (u > .6 || u < .4) {
                across.sum += red;
                ++across.count;
            }
            if (v > .6 || v < .4) {
                down.sum += green;
                ++down.count;
            }
        }
    const double plainLuma = measure(plain, {0, 0, 1, 1}, 0).meanLuma,
                 laidLuma = measure(laid, {0, 0, 1, 1}, 0).meanLuma;
    const auto elapsed = std::chrono::steady_clock::now() - began;
    log("ground_verified",
        {{"chunks", shown.chunks},
         {"samples", changed},
         {"eastRed", east.mean()},
         {"westRed", west.mean()},
         {"southGreen", south.mean()},
         {"northGreen", north.mean()},
         {"plainLuma", plainLuma},
         {"laidLuma", laidLuma},
         {"plainWork", plainWork},
         {"laidWork", laidWork},
         {"backend", renderer.backend()},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count()}});
    const bool enough = shown.chunks == ground::slots && east.count >= 20 && west.count >= 20 &&
                        south.count >= 20 && north.count >= 20;
    const bool oriented = east.mean() > west.mean() + 20 && south.mean() > north.mean() + 20;
    const bool drawn = std::abs(laidLuma - plainLuma) > .002;
    // The cube drawn with the paving is drawn again with the pattern, though nothing else changed.
    const bool reflected = laidWork > plainWork;
    const bool idle = unfetched.chunks == 0 && unfetched.tiles == 0;
    if (!enough || !oriented || !drawn || !reflected || !idle)
        throw std::runtime_error(
            "The aerial photo's pattern is missing, flipped or turned on the ground, its "
            "reflections stale, or a photo counted without a stream");
}
int verify(const Catalog& catalog) {
    Renderer renderer(catalog);
    City city(catalog, {});
    Scene scene(city, catalog, renderer.materials());
    renderer.setScene(scene);
    Game game(catalog, city);
    Overlay ui;
    game.action(Action::Start);
    const auto hud = renderer.hud(ui, game, 960, 600);
    const int high = optics::bloomIndex("high"), off = optics::bloomIndex("off");
    if (high < 0 || off < 0)
        throw std::runtime_error("The bloom row lost its high or off option");
    const int flareOn = optics::flareIndex("on"), flareOff = optics::flareIndex("off");
    if (flareOn < 0 || flareOff < 0)
        throw std::runtime_error("The lens flare row lost its on or off option");
    auto picture = [&](int hour, bool sky, int bloom, const Hud* overlay) {
        auto frame = game.frame();
        frame.hour = hour;
        frame.effects.bloom = bloom;
        // The bloom's own share: the lamps' ghosts are measured below, on their own.
        frame.effects.lensFlare = flareOff;
        if (sky)
            frame.camera = {F3{0, 820, 0}, F3{0, 864, 9}, 60};
        return renderer.draw(scene, city, frame, 960, 600, overlay, true);
    };
    auto capture = [&](int hour, bool sky) {
        auto image = picture(hour, sky, game.prefs.bloom(), &hud);
        if (!image)
            throw std::runtime_error("Empty Metal frame");
        int64_t sum = 0;
        unsigned high = 0, low = 255;
        for (size_t i = 0; i < image.rgba.size(); i += 4) {
            const unsigned value = image.rgba[i + 1];
            high = std::max(high, value);
            low = std::min(low, value);
            sum += value;
            if (image.rgba[i + 3] != 255)
                throw std::runtime_error("Unresolved Metal pixels");
        }
        if (high - low < 100)
            throw std::runtime_error("Monochrome frame");
        return double(sum) / (image.width * image.height);
    };
    const auto noon = capture(13, false), night = capture(23, false);
    const auto skyNoon = capture(13, true), skyNight = capture(23, true);
    log("frame_metrics", {{"noon", noon}, {"night", night}, {"skyNoon", skyNoon}, {"skyNight", skyNight}});
    if (noon - night < 4 || skyNoon - skyNight < 65)
        throw std::runtime_error("Day/night contrast missing");
    // The bloom only brightens, and only where light is far above the sky: something at night, next
    // to nothing by day with the sun out of the picture. Without the HUD, which would hide the change.
    auto gain = [&](int hour) {
        const auto lit = picture(hour, false, high, nullptr), plain = picture(hour, false, off, nullptr);
        return measure(lit, {0, 0, 1, 1}, 0).meanLuma - measure(plain, {0, 0, 1, 1}, 0).meanLuma;
    };
    const double nightGain = gain(23), dayGain = gain(13);
    // The blur (motionBlur.ts) on one frame at 33 m/s, strong against off: the picture's edges lose
    // detail while the vanishing point keeps its own, and from the driver's seat the street through
    // the side windows smears while the instruments keep every edge. By day, so there is texture.
    // Why detail and not mean luma: a smear moves light about without changing its mean, so a blur
    // that reached the vanishing point or the instruments kept their mean within 1/255 (a 40 px
    // smear over the instruments halved their detail and moved the mean by 0.02/255).
    const int strong = optics::blurIndex("strong"), still = optics::blurIndex("off");
    if (strong < 0 || still < 0)
        throw std::runtime_error("The blur row lost its strong or off option");
    struct Moving {
        Picture image;
        std::optional<F2> focus;
    };
    auto moving = [&](int camera, int blur, float speed = 33, float yawRate = 0) {
        game.camera = camera;
        auto frame = game.frame();
        frame.hour = 13;
        frame.speed = speed;
        frame.yawRate = yawRate;
        frame.blurOn = true;
        frame.effects.motionBlur = blur;
        return Moving{renderer.draw(scene, city, frame, 960, 600, nullptr, true),
                      optics::blurFor(frame, 960, 600).focus};
    };
    const auto chaseBlur = moving(0, strong), chaseSharp = moving(0, still);
    const auto seatBlur = moving(1, strong), seatSharp = moving(1, still);
    // Standing and turning at 2 rad/s (0.024 of the width, under SWING_MAX): only the sideways
    // smear is drawn, so a lost swing (in opticsFor or the shader) shows here and nowhere else.
    constexpr float turn = 2;
    const auto chaseTurn = moving(0, strong, 0, turn), chaseStill = moving(0, still, 0, turn);
    const auto seatTurn = moving(1, strong, 0, turn), seatStill = moving(1, still, 0, turn);
    game.camera = 0;
    if (!chaseBlur.focus || !seatBlur.focus)
        throw std::runtime_error("The vanishing point ahead is out of the chase or seat view");
    const auto detail = [](const Picture& image, std::array<double, 4> rect) {
        return measure(image, rect, 0).detail;
    };
    using Rect = std::array<double, 4>;
    // Detail without the blur over detail with it, summed over the rectangles.
    const auto smear = [&](const Moving& sharp, const Moving& blurred, std::initializer_list<Rect> rects) {
        double before = 0, after = 0;
        for (const auto& rect : rects) {
            before += detail(sharp.image, rect);
            after += detail(blurred.image, rect);
        }
        return before / std::max(after, 1e-6);
    };
    const Rect left{0, .3, .15, .7}, right{.85, .3, 1, .7};
    const double edgeRatio = smear(chaseSharp, chaseBlur, {left, right});
    const auto f = *chaseBlur.focus;
    const Rect around{f.x - .04, f.y - .04, f.x + .04, f.y + .04};
    const double focusKept = 1 / smear(chaseSharp, chaseBlur, {around});
    const Rect dash{.38, .62, .62, .82};
    const double dashKept = 1 / smear(seatSharp, seatBlur, {dash});
    // The street through the glass on either side, clear of the pillar, the mirrors and the wipers.
    const Rect leftWindow{.02, .3, .14, .45}, rightWindow{.64, .08, .8, .35};
    const double seatEdgeRatio = smear(seatSharp, seatBlur, {leftWindow, rightWindow});
    // The sideways smear is the same across the picture (motionBlur.ts adds it without the falloff),
    // so the vanishing point itself loses detail while the instruments keep theirs.
    const double turnFocusRatio = smear(chaseStill, chaseTurn, {around});
    const double turnDashKept = 1 / smear(seatStill, seatTurn, {dash});
    // The lens flare (lensFlare.ts), あり against なし on the same frame, without the HUD. In the
    // morning (7:00, the sun 18° up in the east-southeast) from 150 m above the car with the sun at the
    // upper left: the probe sees the disc whole and the ghost across the centre brightens the picture.
    // From the foot of the tallest building near the car, looking at the sun through it: the probe sees
    // nothing and nothing is drawn. With the sun behind the eye, nothing changes; from the driver's seat
    // facing the sun the instruments do not change. At night the lamps' ghosts add light, by day none.
    struct SunShot {
        Picture image;
        double seen = 0;
        optics::Flare flare;
    };
    constexpr int fw = 960, fh = 600;
    constexpr float morning = 7, flareFov = 50;
    const F3 sun = daylightAt(morning).sun;
    auto sunShot = [&](F3 eye, F3 look, int flare, float settle = 1) {
        auto frame = game.frame();
        frame.hour = morning;
        frame.effects.lensFlare = flare;
        frame.flareSettle = settle;
        frameView(frame, city, fw, fh,
                  {{"view",
                    {{"eye", geodetic(eye)}, {"lookAt", geodetic(eye + look * 1000.f)}, {"fov", flareFov}}}});
        SunShot shot{renderer.draw(scene, city, frame, fw, fh, nullptr, true), 0,
                     optics::flareFor(frame, fw, fh)};
        shot.seen = renderer.captureReport()["optics"]["flare"]["sunSeen"].get<double>();
        return shot;
    };
    // The largest change of any channel between two pictures (1/255 steps), over a rectangle.
    const auto change = [](const Picture& a, const Picture& b, std::array<double, 4> rect) {
        const int x0 = int(rect[0] * a.width), x1 = int(rect[2] * a.width), y0 = int(rect[1] * a.height),
                  y1 = int(rect[3] * a.height);
        int largest = 0;
        for (int y = y0; y < y1; ++y)
            for (int x = x0; x < x1; ++x)
                for (int c = 0; c < 3; ++c) {
                    const size_t i = (size_t(y) * a.width + x) * 4 + c;
                    largest = std::max(largest, std::abs(int(a.rgba[i]) - int(b.rgba[i])));
                }
        return largest;
    };
    const std::array<double, 4> whole{0, 0, 1, 1};
    const tokyo::Point car = game.driver.car.p;
    const F3 above = xyz(car, city.surfaceHeight(car) + 150);
    const auto past = optics::facingSunAt(sun, {.3f, .3f}, flareFov, float(fw) / fh);
    const auto openOn = sunShot(above, past, flareOn), openOff = sunShot(above, past, flareOff);
    // The ghost at −0.55 of the way to the sun (the large hexagon), across the centre from it.
    const auto ghostAt = [&](float at) {
        const F2 s = *openOn.flare.sun - F2{.5f, .5f};
        return F2{.5f, .5f} + s * at;
    };
    const F2 ghost = ghostAt(-.55f);
    const std::array<double, 4> ghostRect{ghost.x - .03, ghost.y - .03, ghost.x + .03, ghost.y + .03};
    const double flareGain =
        measure(openOn.image, ghostRect, 0).meanLuma - measure(openOff.image, ghostRect, 0).meanLuma;
    // The tallest building within 300 m of the car, the eye 25 m beyond it from the sun, 1.6 m up.
    const Building* tower = nullptr;
    for (const auto& building : city.buildings) {
        const tokyo::Point middle = (building.box.lo + building.box.hi) * .5f;
        const bool near = distance(middle, car) < 300;
        const bool taller = !tower || building.top - building.bottom > tower->top - tower->bottom;
        if (near && taller && !building.canopy && !building.open)
            tower = &building;
    }
    if (!tower || tower->top - tower->bottom < 30)
        throw std::runtime_error("No building of 30 m near the car to hide the sun behind");
    const tokyo::Point middle = (tower->box.lo + tower->box.hi) * .5f;
    const tokyo::Point away = unit(tokyo::Point{-sun.x, -sun.z});
    const float reach = distance(tower->box.lo, tower->box.hi) * .5f + 25;
    const tokyo::Point foot = middle + away * reach;
    const F3 low = xyz(foot, city.surfaceHeight(foot) + 1.6f);
    const auto toSun = optics::facingSunAt(sun, {.5f, .5f}, flareFov, float(fw) / fh);
    const auto hiddenOn = sunShot(low, toSun, flareOn), hiddenOff = sunShot(low, toSun, flareOff);
    const F3 backward = simd_normalize(F3{-sun.x, .1f, -sun.z});
    const auto behindOn = sunShot(above, backward, flareOn), behindOff = sunShot(above, backward, flareOff);
    // The reading settles over frames (lensFlare.ts SETTLE_S): after the open sun read whole, one frame
    // at 60 Hz of the sun behind the tower (a pole crossing it) keeps most of the reading and still
    // draws the flare. Both readings come from the GPU's 1 × 1, so the blend and its order across
    // command buffers are what this checks.
    const auto reopened = sunShot(above, past, flareOn);
    const float blinkStep = optics::flareSettle(1.f / 60);
    const auto blinkOn = sunShot(low, toSun, flareOn, blinkStep);
    const double blinkExpected = reopened.seen * (1 - blinkStep) + hiddenOn.seen * blinkStep;
    const int blinkChange = change(blinkOn.image, hiddenOff.image, whole);
    // Swapping the scene in (the region rebuilt every few hundred metres while driving) keeps the
    // reading: after the open sun read whole, the same scene set again and one 60 Hz frame of the same
    // open sun still reads it whole, so the flare does not dim at each swap.
    (void)sunShot(above, past, flareOn);
    renderer.setScene(scene);
    const auto swapped = sunShot(above, past, flareOn, blinkStep);
    // From the driver's seat, the car turned to face the sun and lifted 150 m with its eye, clear of
    // the buildings: the sun is seen through the windscreen, so the flare is drawn on the street while
    // the instruments stay as they are (the Web draws the interior after the flare).
    const float yaw = game.driver.car.yaw;
    game.driver.car.yaw = yawOf(tokyo::Point{sun.x, sun.z});
    game.camera = 1;
    auto seat = [&](int flare) {
        auto frame = game.frame();
        frame.hour = morning;
        frame.effects.lensFlare = flare;
        constexpr float lift = 150;
        frame.car.height += lift;
        frame.camera.eye.y += lift;
        frame.camera.target.y += lift;
        auto image = renderer.draw(scene, city, frame, fw, fh, nullptr, true);
        return SunShot{std::move(image), renderer.captureReport()["optics"]["flare"]["sunSeen"].get<double>(),
                       optics::flareFor(frame, fw, fh)};
    };
    const auto seatOn = seat(flareOn), seatOff = seat(flareOff);
    game.camera = 0;
    game.driver.car.yaw = yaw;
    const int seatChange = change(seatOn.image, seatOff.image, dash);
    const int seatStreetChange = change(seatOn.image, seatOff.image, whole);
    // The lamps' ghosts: at night (21:15) from the chase view, by day (13:00) with the sun out of view.
    auto lamps = [&](float hour, int flare) {
        auto frame = game.frame();
        frame.hour = hour;
        frame.effects.lensFlare = flare;
        return SunShot{renderer.draw(scene, city, frame, fw, fh, nullptr, true), 0,
                       optics::flareFor(frame, fw, fh)};
    };
    const auto nightOn = lamps(21.25f, flareOn), nightOff = lamps(21.25f, flareOff);
    const auto dayOn = lamps(13, flareOn), dayOff = lamps(13, flareOff);
    const double ghostNightGain =
        measure(nightOn.image, whole, 0).meanLuma - measure(nightOff.image, whole, 0).meanLuma;
    const int ghostDayChange = change(dayOn.image, dayOff.image, whole);
    const int ghostNightChange = change(nightOn.image, nightOff.image, whole);
    // The lamps' ghosts from the driver's seat at night: on the street, never on the instruments.
    game.camera = 1;
    const auto nightSeatOn = lamps(21.25f, flareOn), nightSeatOff = lamps(21.25f, flareOff);
    game.camera = 0;
    const int ghostSeatChange = change(nightSeatOn.image, nightSeatOff.image, dash);
    // Facing the lit wall of the tower at night from across the street: a wall is no point of light,
    // so it makes no ghost (bloom.ts isolate).
    auto wallShot = [&](int flare) {
        auto frame = game.frame();
        frame.hour = 21.25f;
        frame.effects.lensFlare = flare;
        const F3 eye = xyz(foot, city.surfaceHeight(foot) + 1.6f);
        const F3 at = xyz(middle, city.surfaceHeight(middle) + (tower->top - tower->bottom) * .4f);
        frameView(frame, city, fw, fh,
                  {{"view", {{"eye", geodetic(eye)}, {"lookAt", geodetic(at)}, {"fov", flareFov}}}});
        return renderer.draw(scene, city, frame, fw, fh, nullptr, true);
    };
    const int ghostWallChange = change(wallShot(flareOn), wallShot(flareOff), whole);
    log("optics_verified", {{"nightGain", nightGain},
                            {"dayGain", dayGain},
                            {"blurEdgeRatio", edgeRatio},
                            {"blurSeatEdgeRatio", seatEdgeRatio},
                            {"blurFocusKept", focusKept},
                            {"blurDashKept", dashKept},
                            {"blurTurnFocusRatio", turnFocusRatio},
                            {"blurTurnDashKept", turnDashKept},
                            {"flareSeen", openOn.seen},
                            {"flareHidden", hiddenOn.seen},
                            {"flareGain", flareGain},
                            {"flareHiddenChange", change(hiddenOn.image, hiddenOff.image, whole)},
                            {"flareBehindChange", change(behindOn.image, behindOff.image, whole)},
                            {"flareBlinkSeen", blinkOn.seen},
                            {"flareBlinkExpected", blinkExpected},
                            {"flareBlinkChange", blinkChange},
                            {"flareSwapSeen", swapped.seen},
                            {"flareSeatSeen", seatOn.seen},
                            {"flareSeatChange", seatChange},
                            {"flareSeatStreetChange", seatStreetChange},
                            {"ghostNightGain", ghostNightGain},
                            {"ghostDayChange", ghostDayChange},
                            {"ghostNightChange", ghostNightChange},
                            {"ghostSeatChange", ghostSeatChange},
                            {"ghostWallChange", ghostWallChange},
                            {"backend", renderer.backend()}});
    const bool brightens = nightGain > 0 && nightGain < .05;
    const bool quietByDay = std::abs(dayGain) <= 1. / 255;
    if (!brightens || !quietByDay)
        throw std::runtime_error("Bloom out of range at night or by day");
    const bool smearsEdges = edgeRatio >= 1.15 && seatEdgeRatio >= 1.15;
    const bool keepsFocus = focusKept >= .97;
    const bool keepsInstruments = dashKept >= .97 && turnDashKept >= .97;
    const bool smearsTurn = turnFocusRatio >= 1.15;
    if (!smearsEdges || !keepsFocus || !keepsInstruments || !smearsTurn)
        throw std::runtime_error("Motion blur out of range at the edges, the vanishing point, the "
                                 "instruments or in a turn");
    const bool sunInView = openOn.flare.inView && hiddenOn.flare.inView && !behindOn.flare.inView;
    if (!sunInView)
        throw std::runtime_error("The flare's views lost the sun, or the view behind kept it");
    const bool seesSun = openOn.seen >= .9 && flareGain >= .004;
    const bool hidesSun = hiddenOn.seen <= .05 && change(hiddenOn.image, hiddenOff.image, whole) <= 1;
    const bool quietBehind = change(behindOn.image, behindOff.image, whole) == 0;
    if (!seesSun || !hidesSun || !quietBehind)
        throw std::runtime_error("Lens flare out of range for an open sun, a sun behind a building or "
                                 "a sun behind the eye");
    const bool settles =
        reopened.seen >= .9 && std::abs(blinkOn.seen - blinkExpected) <= .03 && blinkChange > 1;
    if (!settles)
        throw std::runtime_error("The sun's reading did not settle over frames: a frame of a hidden sun "
                                 "took the flare away or the blend lost the last reading");
    const bool keptAcrossSwap = swapped.seen >= .9;
    if (!keptAcrossSwap)
        throw std::runtime_error("Setting the scene again dropped the sun's reading: the flare would dim "
                                 "at every region swapped in while driving");
    const bool keepsCabin =
        seatOn.flare.inView && seatOn.seen >= .5 && seatStreetChange > 1 && seatChange <= 1;
    // Measured 12 steps at night, 0 on the instruments and 2 before the wall (a window's corner); with
    // the isolation bypassed the wall's ghost reached 13 and the night's mean gain 13 times as much,
    // and without the street mask the ghosts reached the instruments by 7.
    const bool ghostsAtNight =
        nightOn.flare.ghosts > 0 && ghostNightChange >= 4 && dayOn.flare.ghosts == 0 && ghostDayChange == 0;
    const bool ghostsOnlyFromPoints = ghostWallChange <= 4 && ghostNightGain < 3e-4;
    const bool ghostsOffCabin = nightSeatOn.flare.ghosts > 0 && ghostSeatChange <= 1;
    if (!keepsCabin || !ghostsAtNight || !ghostsOnlyFromPoints || !ghostsOffCabin)
        throw std::runtime_error(
            "Lens flare drawn on the instruments, or the lamps' ghosts missing, drawn for "
            "a lit wall or on the instruments");
    verifyFarLights(renderer, city, scene, game);
    verifyFarGround(renderer, city, scene, catalog, game);
    verifyFarSkyline(renderer, city, scene, catalog, game);
    verifyGround(renderer, city, scene, game);
    renderer.wait();
    log("metal_verified", {{"noon", noon},
                           {"night", night},
                           {"msaa", renderer.sampleCount()},
                           {"device", renderer.deviceName()}});
    return 0;
}
int preview(const Catalog& catalog, const fs::path& folder, bool online) {
    Renderer renderer(catalog);
    Survey data;
    std::shared_ptr<const far::FarGround> ground;
    if (online) {
        Stream stream(catalog, folder / "tiles");
        data = stream.load({});
        ground = stream.far({});
        if (!data.online())
            throw std::runtime_error("No tiles");
    }
    City city(catalog, {}, std::move(data));
    Game game(catalog, city);
    game.action(Action::Start);
    for (int i = 0; i < 210; i++)
        game.update(1.f / 60);
    log("traffic_tested", {{"cars", game.traffic.cars.size()}, {"pedestrians", game.traffic.people.size()}});
    Scene scene(city, catalog, renderer.materials(), Scene::Usage::Render, ground);
    renderer.setScene(scene);
    Overlay overlay;
    for (const string look :
         {"day", "night", "rain", "seat", "aerial", "title", "map", "nav", "settings", "help"}) {
        game.prefs.moment = look == "night" ? 3 : look == "rain" ? 2 : 1;
        game.prefs.weather = look == "rain" ? 2 : 0;
        game.setScreen(look == "title"      ? Screen::Title
                       : look == "map"      ? Screen::Map
                       : look == "help"     ? Screen::Help
                       : look == "settings" ? Screen::Settings
                                            : Screen::Road);
        if (look == "map")
            game.setQuery("銀座");
        if (look == "nav") {
            game.guideTo(catalog.starts[1]);
            game.noticeTime = 0;
        }
        game.camera = look == "seat" ? 1 : look == "aerial" ? 3 : 0;
        auto frame = game.frame();
        const auto hud = renderer.hud(overlay, game, fullHD.width, fullHD.height);
        const auto image = renderer.draw(scene, city, frame, fullHD.width, fullHD.height, &hud, true);
        if (!image)
            throw std::runtime_error("GPU readback");
        writeImage(folder / (look + ".png"), image);
        log("captured", {{"path", (folder / (look + ".png")).string()},
                         {"width", image.width},
                         {"height", image.height},
                         {"gameTime", game.seconds}});
    }
    return 0;
}
} // namespace
int run(int argc, char** argv) {
    argc = web::takeOption(argc, argv);
    const fs::path resources = resourceFolder();
    const string option = argc > 1 ? argv[1] : "";
    if (option == "--api" || option == "--cli" || option == "--script" || option == "--serve" ||
        option == "--replay" || option == "--help" || option == "-h")
        return runCommands(resources, {argv + 1, size_t(argc - 1)});
    if (option == "--check-schema") {
        Schemas schemas(resources / "schemas");
        if (argc == 4)
            return schemas.checkFile(argv[2], argv[3]);
        if (argc != 2)
            throw std::runtime_error("Usage: --check-schema [request|response|log|benchmark FILE]");
        schemas.test();
        return 0;
    }
    const bool interactive = option.empty() || option == "--offline" || option.starts_with("-psn_");
    const auto* home = std::getenv("HOME");
    fs::path logs = ".qa/logs";
    if (interactive)
        logs = home ? fs::path(home) / "Library/Logs/dev.kexi.tokyo-open-drive" : fs::path{};
    Trace::begin(logs, resources,
                 interactive                ? "desktop"
                 : option.starts_with("--") ? option.substr(2)
                                            : "invalid");
    Catalog catalog(resources);
    if (option == "--compare-renderers")
        return compareRenderers(catalog, {argv + 2, size_t(argc - 2)});
    if (option == "--benchmark")
        return benchmark(catalog, {argv + 2, size_t(argc - 2)});
    if (option == "--measure-drive" && argc == 4)
        return measureDrive(catalog, std::stof(argv[2]), argv[3]);
    if (option == "--check-ane")
        return sky::test(catalog);
    if (option == "--check")
        return verify(catalog);
    if (argc == 3 && (option == "--preview" || option == "--preview-offline"))
        return preview(catalog, argv[2], option == "--preview");
    if (!interactive && option != "--smoke")
        throw std::invalid_argument("Unknown or incomplete command " + option);
    return desktop(catalog, option == "--smoke", option == "--offline");
}
int main(int argc, char** argv) {
    const auto pool = autoreleasePool();
    int status = 1;
    try {
        status = run(argc, argv);
    } catch (const std::exception& e) {
        log("app_failed", {{"reason", e.what()}});
    }
    Trace::end(status);
    return status;
}
