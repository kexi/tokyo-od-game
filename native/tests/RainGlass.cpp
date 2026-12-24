#include "RainGlass.hpp"
#include "Cabin.hpp"
#include "CabinRules.hpp"
#include "Checks.hpp"
#include "Data.hpp"
#include "Game.hpp"
#include <chrono>
#include <cmath>
#include <numbers>
#include <unistd.h>

using namespace tokyo;
namespace {
constexpr double degree = std::numbers::pi / 180;
// The same guarantees and bounds as tests/rainGlass.test.ts, case by case.
const std::array<double, 2> parked{rain::WIPER_BLADES[0].parkDeg * degree,
                                   rain::WIPER_BLADES[1].parkDeg* degree};
RainEnv still(double speed = 0) {
    return {0, speed, parked};
}
// Frames dt apart while the summed time is short of `seconds`, as the vitest's float loop counts
// them. A while loop, not a for over a double: the static analyser rejects float loop counters.
void run(RainSim& sim, double seconds, const RainEnv& env, double dt = 1. / 60) {
    double t = 0;
    while (t < seconds - 1e-9) {
        sim.step(dt, env);
        t += dt;
    }
}
// Where a 4 mm drop has slid to after a second of frames dt apart.
double slidAfterOneSecond(double dt) {
    RainSim sim(rain::MAX_DROPS, 6);
    sim.add(.7, .7, 4.0e-3);
    run(sim, 1, still(), dt);
    return sim.y[0];
}
// A point on the glass at radius r from blade b's pivot, arm angle phi.
std::array<double, 2> onBlade(size_t b, double r, double phi) {
    const auto& blade = rain::WIPER_BLADES[b];
    const double ox = blade.pivotU * rain::GLASS_W, oy = blade.pivotV * rain::GLASS_H;
    return {ox - std::cos(phi) * r, oy + std::sin(phi) * r};
}
bool closeTo(double value, double expected, int digits) {
    // vitest's toBeCloseTo(expected, digits).
    return std::abs(value - expected) < std::pow(10., -digits) / 2;
}
bool anyNear(const RainSim& sim, std::array<double, 2> p) {
    for (int i = 0; i < sim.count; ++i)
        if (std::hypot(sim.x[size_t(i)] - p[0], sim.y[size_t(i)] - p[1]) < 1e-3)
            return true;
    return false;
}
// The blades through whole strokes (up and back), LO speed, for this long.
void wipe(RainSim& sim, double seconds, double rainMmH) {
    constexpr double period = 1.5;
    double t = 0;
    while (t < seconds - 1e-9) {
        const double swing = std::sin((std::fmod(t, period) / period) * std::numbers::pi);
        RainEnv env{rainMmH, 0, {}};
        for (size_t b = 0; b < env.blades.size(); ++b)
            env.blades[b] = parked[b] + swing * rain::WIPER_BLADES[b].sweepDeg * degree;
        sim.step(1. / 60, env);
        t += 1. / 60;
    }
}

void checkDropPhysics() {
    {
        RainSim sim(rain::MAX_DROPS, 3);
        sim.add(.5, .4, 1.0e-3);
        sim.add(.5015, .4, .8e-3);
        sim.add(.9, .3, 1.2e-3); // far away: stays separate
        const double before = sim.dropVolume();
        // One physics step (in rain, so nothing evaporates).
        sim.step(1. / 120, {1e-9, 0, parked});
        const double merged = std::cbrt(1.0e-9 + .8e-3 * .8e-3 * .8e-3);
        bool found = false;
        for (int i = 0; i < sim.count; ++i)
            found = found || std::abs(sim.a[size_t(i)] - merged) < 1e-9;
        require(sim.count == 2 && std::abs(sim.dropVolume() - before) / before < 1e-12 && found,
                "touching drops merge into one with the summed volume, a far one stays apart");
    }
    {
        RainSim sim(rain::MAX_DROPS, 4);
        sim.add(.3, .6, 1.0e-3);
        sim.add(1.1, .6, 4.5e-3);
        run(sim, 1, still());
        int small = -1, large = -1;
        for (int i = 0; i < sim.count; ++i) {
            if (small < 0 && sim.a[size_t(i)] < 2e-3)
                small = i;
            if (large < 0 && sim.a[size_t(i)] > 4e-3)
                large = i;
        }
        require(slideRadius() > 2e-3 && slideRadius() < 3e-3 && small >= 0 && large >= 0 &&
                    closeTo(sim.y[size_t(small)], .6, 9) && sim.y[size_t(large)] < .6 - .02,
                "a 1 mm drop holds on a standing car's glass and a 4.5 mm one slides past 2-3 mm of contact");
    }
    {
        RainSim town(rain::MAX_DROPS, 5);
        town.add(.7, .3, 2.0e-3);
        run(town, 1, still(40 / 3.6));
        RainSim highway(rain::MAX_DROPS, 5);
        highway.add(.7, .3, 2.0e-3);
        run(highway, 1, still(100 / 3.6));
        require(closeTo(town.y[0], .3, 9) && highway.y[0] > .3 + .05,
                "the airflow carries a 2 mm drop up the glass at 100 km/h but not at 40 km/h");
    }
    require(closeTo(slidAfterOneSecond(1. / 30), slidAfterOneSecond(1. / 144), 6),
            "a sliding drop ends up in the same place at 30 and 144 frames a second");
    {
        RainSim sim(rain::MAX_DROPS, 7);
        sim.add(.7, .75, 5.0e-3);
        run(sim, 1.5, still());
        int tiny = 0;
        for (int i = 0; i < sim.count; ++i)
            tiny += sim.a[size_t(i)] < 1.5e-3;
        require(sim.count > 3 && tiny > 2, "a sliding 5 mm drop leaves a trail of tiny droplets");
    }
    {
        RainSim sim(rain::MAX_DROPS, 8);
        const auto& blade = rain::WIPER_BLADES[0];
        const auto inside = onBlade(0, .5, 40 * degree);
        const auto beyond = onBlade(0, blade.rOut + .04, 40 * degree);
        sim.add(inside[0], inside[1], 1.2e-3);
        sim.add(beyond[0], beyond[1], 1.2e-3);
        // One up-stroke of the driver's-side blade, the other one parked.
        for (int k = 1; k <= 30; ++k)
            sim.step(1. / 60, {0, 0, {parked[0] + blade.sweepDeg * degree * k / 30, parked[1]}});
        require(!anyNear(sim, inside) && anyNear(sim, beyond),
                "a blade clears the band it sweeps and leaves the drop 4 cm past its tip");
    }
    {
        RainSim sim(300, 9);
        int most = 0;
        for (const double speed : {0., 30.}) {
            double t = 0;
            while (t < 10) {
                sim.step(1. / 60, {50, speed, parked});
                most = std::max(most, sim.count);
                t += 1. / 60;
            }
        }
        require(most == 300, "a 50 mm/h downpour fills the glass to its cap of drops and never past it");
    }
    {
        const auto standing = rainFlux(8, 0);
        const auto driving = rainFlux(8, 80 / 3.6);
        require(driving.drops > standing.drops * 2.5 && driving.microRate > standing.microRate * 2.5 &&
                    rainFlux(0, 20).drops == 0,
                "driving into 8 mm/h at 80 km/h puts over 2.5 times the standing rain on the glass");
    }
    {
        RainSim sim(rain::MAX_DROPS, 10);
        run(sim, 2, still(20));
        require(sim.isDry(), "the glass stays dry when it is not raining");
    }
    {
        RainSim sim(rain::MAX_DROPS, 11);
        run(sim, 3, {8, 0, parked});
        double minX = 9, maxX = -9, minY = 9, maxY = -9;
        for (int i = 0; i < sim.count; ++i) {
            minX = std::min(minX, sim.x[size_t(i)]);
            maxX = std::max(maxX, sim.x[size_t(i)]);
            minY = std::min(minY, sim.y[size_t(i)]);
            maxY = std::max(maxY, sim.y[size_t(i)]);
        }
        require(minX < rain::GLASS_W * .1 && maxX > rain::GLASS_W * .9 && minY < rain::GLASS_H * .1 &&
                    maxY > rain::GLASS_H * .9,
                "three seconds of 8 mm/h land drops within a tenth of every edge of the glass");
    }
}

void checkWiperFilm() {
    {
        RainSim sim(rain::MAX_DROPS, 12);
        wipe(sim, 3, 0);
        require(sim.mostFilm() == 0 && sim.isDry(), "blades wiping dry glass leave no film");
    }
    {
        RainSim sim(rain::MAX_DROPS, 13);
        // Mid-stroke: the band the blade has just swept.
        wipe(sim, 9.75, 4);
        require(sim.mostFilm() > .9, "wiping in 4 mm/h leaves a full film once the glass has wetted");
    }
    {
        RainSim sim(rain::MAX_DROPS, 14);
        wipe(sim, 6, 4);
        wipe(sim, 30, 0);
        require(sim.mostFilm() == 0, "the streaks die out within 30 s of wiping after the rain stops");
    }
}

void checkSequences() {
    // Expected values from the Web's mulberry32 and hash2 under node, times 2^32.
    Mulberry32 one(1);
    const bool sameOne = one.bits() == 2693262067u && one.bits() == 11749833u && one.bits() == 2265367787u;
    Mulberry32 glass(rain::GLASS_SEED);
    const bool sameGlass = glass.bits() == 2437421698u && glass.bits() == 1143429385u;
    require(sameOne && sameGlass, "mulberry32 draws the Web's sequence for seed 1 and the windshield's seed");
    constexpr double scale = 4294967296.;
    require(hash2(0, 0) == 0 && hash2(1, 2) * scale == 3792824159. && hash2(-3, 7) * scale == 133181471. &&
                hash2(123456, -98765) * scale == 3289968924.,
            "hash2 gives the Web's values, negative cells included");
}

void checkPackedDrops() {
    RainSim sim(rain::MAX_DROPS, 15);
    const double slow = rain::RUNNING_SPEED / 2, fast = rain::TAIL_SPEED * 2, medium = rain::TAIL_SPEED / 2;
    sim.add(.2, .3, .1e-3, 0, slow);
    sim.add(.6, .3, 2e-3, 0, -fast);
    sim.add(1.0, .3, 2e-3, medium, 0);
    std::array<DropInstance, 2> room{};
    require(packDrops(sim, room) == 2, "packDrops fills no more instances than it is given room for");
    std::array<DropInstance, 3> out{};
    require(packDrops(sim, out) == 3, "packDrops hands over every drop");
    const auto near = [](float value, double expected) { return std::abs(value - expected) < 1e-6; };
    require(near(out[0].radius, rain::MIN_DRAWN) && near(out[0].stretch, 1) && out[0].dx == 0 &&
                out[0].dy == 0,
            "a tiny drop is drawn at least MIN_DRAWN across, and one slower than RUNNING_SPEED is round");
    require(near(out[1].radius, 2e-3 * rain::DRAW_SCALE) && near(out[1].stretch, 1 + rain::TAIL_MAX) &&
                near(out[1].dy, -1) && near(out[1].dx, 0),
            "a fast drop is drawn DRAW_SCALE times its size, its tail capped at TAIL_MAX, pointing where it "
            "runs");
    require(near(out[2].stretch, 1 + medium / rain::TAIL_SPEED) && near(out[2].dx, 1),
            "a slower running drop's tail grows with its speed over TAIL_SPEED");
}

// A field's version names that field alone in the process: the renderer's per-frame slots upload
// the field only when the version they hold differs, so two glasses must never share one.
void checkFieldVersions() {
    RainSim first = windshieldRain();
    RainSim second = windshieldRain();
    require(first.fieldVersion != second.fieldVersion,
            "two new glasses do not start at the same field version");
    const RainEnv shower{8, 0, parked};
    const auto beforeStep = first.fieldVersion;
    run(first, 1, shower);
    require(first.fieldVersion != beforeStep, "a field that changed has a new version");
    // The setting off and on again (Game::rainOnGlass) or a new Game makes the glass again and steps
    // it as long: the old glass's versions at the same step must not come back.
    const auto old = first.fieldVersion;
    first = windshieldRain();
    run(first, 1, shower);
    run(second, 1, shower);
    require(first.fieldVersion != old && second.fieldVersion != old &&
                first.fieldVersion != second.fieldVersion,
            "a glass made again and stepped as long never reaches a version another glass has had");
}

// The glass shader's constants reach Drive.metal as rainGlass.ts writes them.
void checkShaderConstants() {
    const std::string_view prefix = rain::glassShaderPrefix;
    for (const char* line :
         {"#define N_WATER 1.333\n", "#define CONTACT_DEG 60\n", "#define MICRO_CELL 3.2e-3\n",
          "#define GLASS_W 1.472\n", "#define GLASS_H 0.8371\n"})
        require(prefix.find(line) != std::string_view::npos,
                "the glass shader is given rainGlass.ts's refractive index, contact angle, fine-droplet cell "
                "and glass size");
    require(rain::DROP_TEXELS_W == 2048 && rain::DROP_TEXELS_H == 1152,
            "the drops' texture is the Web's desktop size");
}

// Eight mm/h at 40 km/h with the blades on LO, a minute of ticks: what the glass adds to a long
// rainy route (just check-mac-weather) when no GPU draws it. Logged, not asserted.
void measureRainGlass() {
    RainSim sim = windshieldRain();
    Driver driver;
    driver.wipers = Driver::wiperLow;
    constexpr int steps = 60 * Game::frequency;
    constexpr double speed = 40 / 3.6, rainMmH = 8;
    const auto began = std::chrono::steady_clock::now();
    for (int i = 0; i < steps; ++i) {
        driver.advanceWipers(1.f / Game::frequency);
        const auto angles = bladeAngles(driver.wiperSwing());
        sim.step(1. / Game::frequency, {rainMmH, speed, {angles[0], angles[1]}});
    }
    const auto elapsed =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    log("rain_glass_measured", {{"steps", steps},
                                {"rainMmH", rainMmH},
                                {"speed", speed},
                                {"drops", sim.count},
                                {"durationUs", elapsed}});
}
} // namespace

void checkRainGlass() {
    static_assert(rain::STEP == 1. / Game::frequency, "the glass steps once per game tick");
    checkSequences();
    checkDropPhysics();
    checkWiperFilm();
    checkPackedDrops();
    checkFieldVersions();
    checkShaderConstants();
    measureRainGlass();
}

void checkGlassWiring(const Catalog& catalog) {
    const City city = straightRoad();
    // Ten seconds of play in the rain, seen from `camera` (1 is the driver's seat) with `wipers` on.
    const auto rainyRun = [&](Game& game, int camera = 1, int wipers = 0) {
        game.setScreen(Screen::Road);
        game.prefs.traffic = false;
        game.prefs.weather = 2;
        game.camera = camera;
        game.driver.wipers = wipers;
        for (int frame = 0; frame < 600; ++frame)
            game.update(1.f / 60);
    };
    Game game(catalog, city);
    rainyRun(game);
    require(
        game.glassRain.count > 0 && !game.glassRain.isDry() && game.frame().glass == &game.glassRain,
        "ten seconds of play in the rain from the driver's seat put drops on the glass, lent to the frame");
    require(game.glassRain.mostFilm() == 0, "with the wipers off no blade lays a film");
    Game again(catalog, city);
    rainyRun(again);
    require(again.glassRain.count == game.glassRain.count &&
                again.glassRain.dropVolume() == game.glassRain.dropVolume() &&
                again.glassRain.fieldBytes == game.glassRain.fieldBytes,
            "the same ten seconds played twice leave the same drops and field (replays match)");
    Game wiping(catalog, city);
    rainyRun(wiping, 1, Driver::wiperLow);
    require(wiping.glassRain.mostFilm() > .5,
            "the wiper switch reaches the glass through the game: LO in the rain lays a film where it wipes");
    Game chase(catalog, city);
    rainyRun(chase, 0);
    require(chase.glassRain.isDry() && chase.glassRain.count == 0,
            "outside the driver's seat the glass is not stepped, as the Web's cockpit steps it only there");
    require(glassWet(game.frame()), "a wet glass seen from the driver's seat is drawn");
    require(!glassWet(chase.frame()), "a dry glass costs the renderer nothing");
    game.camera = 0;
    require(!glassWet(game.frame()), "the chase view does not draw the windshield's water");
    game.camera = 1;
    game.keys.reverseView = true;
    require(!glassWet(game.frame()), "looking back from the seat does not draw it either");
    game.keys.reverseView = false;
    // The settings row and the API's action "rainGlass" flip the setting, and drive.json keeps it.
    Game toggled(catalog, city);
    const bool before = toggled.prefs.rainGlass();
    toggled.action(Action::RainGlass);
    require(toggled.prefs.rainGlass() == !before, "Action::RainGlass flips フロントガラスの雨粒");
    const auto file =
        fs::temp_directory_path() / ("tokyo-rain-glass-" + std::to_string(::getpid()) + ".json");
    toggled.save(file);
    Game restored(catalog, city);
    restored.restore(file);
    fs::remove(file);
    require(restored.prefs.rainGlass() == !before, "the flipped setting survives drive.json");
    toggled.action(Action::RainGlass);
    require(toggled.prefs.rainGlass() == before, "a second Action::RainGlass switches it back");
    require(actions.at("rainGlass") == Action::RainGlass, "the API names the action rainGlass");
    game.prefs.graphics = withItem(game.prefs.graphics, "rainGlass", "off");
    game.update(1.f / Game::frequency);
    require(game.glassRain.isDry() && game.glassRain.count == 0 && game.frame().glass == nullptr,
            "switching the drops off dries the glass on the next tick and lends the frame none");
}
