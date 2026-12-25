#include "Tilt.hpp"
#include "Checks.hpp"
#include "Data.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include "Overlay.hpp"
#include "PadMotion.hpp"
#include "Runtime.hpp"
#include "Wording.hpp"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <numbers>
#include <unistd.h>

namespace tokyo::tilt {
namespace {
constexpr double RAD = std::numbers::pi / 180;
const Vec3 flat{0, 0, 1}, still{};
bool near(double a, double b, double within) {
    return std::abs(a - b) < within;
}
// Gravity in a pad held flat and turned right (the right hand down) by `theta`.
Vec3 turned(double theta) {
    return {0, std::sin(theta), std::cos(theta)};
}

// Case by case what tests/procon.test.ts guarantees of tilt.ts.
void checkFilter() {
    require(wheelAxis(flat) == Vec3{1, 0, 0}, "held flat, the wheel turns about the pad's forward axis");
    require(near(wheelAxis({1, 0, 0})[2], -1, 1e-2), "held upright, about the axis out of its face");
    require(wheelAxis({0, 1, 0}) == Vec3{1, 0, 0},
            "held on its side there is no wheel to turn: the forward axis stands in");
    require(near(gravityRoll(turned(20 * RAD), flat, {1, 0, 0}) / RAD, 20, 1e-6) &&
                near(gravityRoll(turned(-35 * RAD), flat, {1, 0, 0}) / RAD, -35, 1e-6),
            "the right hand down is a positive angle, the left hand down a negative one");
    {
        Estimator tilt;
        require(!tilt.calibrated(), "there is no centre before the first reading");
        tilt.update({flat, still}, .01);
        for (int i = 0; i < 500; ++i)
            tilt.update({turned(30 * RAD), still}, .01);
        require(tilt.calibrated() && near(tilt.roll() / RAD, 30, .5),
                "held still at a tilt, the angle settles on the accelerometer's");
    }
    {
        Estimator tilt;
        const double rate = std::numbers::pi / 2;
        double theta = 0;
        tilt.update({turned(0), still}, .005);
        for (int i = 0; i < 80; ++i) {
            theta += rate * .005;
            tilt.update({turned(theta), {rate, 0, 0}}, .005);
        }
        require(near(tilt.roll() / RAD, 36, .5), "a quick turn is followed from the gyro at once");
    }
    {
        Estimator tilt;
        for (int i = 0; i < 6000; ++i)
            tilt.update({flat, {.03, 0, 0}}, .01);
        require(std::abs(tilt.roll() / RAD) < 1,
                "a biased gyro does not turn the wheel of a pad that lies still");
    }
    {
        Estimator tilt;
        tilt.update({flat, still}, .01);
        for (int i = 0; i < 10; ++i)
            tilt.update({{0, 2.5, 1}, still}, .01);
        require(std::abs(tilt.roll() / RAD) < .5, "a jolt of the hands far from 1 g does not turn the wheel");
    }
    {
        Estimator tilt;
        for (int i = 0; i < 100; ++i)
            tilt.update({turned(0), still}, .01);
        for (int i = 0; i < 100; ++i)
            tilt.update({turned(30 * RAD), still}, .01);
        const double before = tilt.roll();
        for (int i = 0; i < 100; ++i)
            tilt.update({{0, .02, .01}, still}, .01);
        require(near(tilt.roll(), before, 1e-9),
                "in free fall, with no gravity to read, the angle stays where the gyro has it");
    }
    {
        Estimator tilt;
        for (int i = 0; i < 300; ++i)
            tilt.update({turned(.5), still}, .01);
        tilt.calibrate();
        tilt.update({turned(.5), still}, .01);
        require(near(tilt.roll(), 0, 1e-6), "中央を合わせる makes how the pad is held the centre");
    }
    require(near(steer(1 * RAD, 60), 0, 1e-9) && near(steer(60 * RAD, 60), -1, 1e-9) &&
                steer(90 * RAD, 60) == -1 && steer(-30 * RAD, 60) > .45 && steer(30 * RAD, 60, true) > .45,
            "a right turn steers right, full at the set tilt, straight inside the dead band, or inverted");
}

void checkWheel() {
    Wheel wheel;
    require(!wheel.live(), "nothing steers before the first reading");
    wheel.follow(Motion{flat, still}, .01);
    require(wheel.live(), "a reading makes the wheel live");
    for (int i = 0; i < 300; ++i)
        wheel.follow(Motion{turned(30 * RAD), still}, .01);
    wheel.follow(std::nullopt, GYRO_FRESH_MS / 1000 * .9);
    require(wheel.live(), "a moment without a new reading does not let go of the wheel");
    wheel.follow(std::nullopt, GYRO_FRESH_MS / 1000 * .2);
    require(!wheel.live(), "a pad silent for GYRO_FRESH_MS stops steering");
    wheel.follow(Motion{turned(30 * RAD), still}, .01);
    require(wheel.live() && near(wheel.roll() / RAD, 30, .5),
            "one that reports again goes on from the centre it had");
    wheel.drop();
    require(!wheel.live(), "a pad that went away does not steer");
    wheel.follow(Motion{turned(30 * RAD), still}, .01);
    require(near(wheel.roll(), 0, 1e-9), "the next pad's centre is how it is held then");

    wheel.drop();
    wheel.follow(Motion{still, {.1, 0, 0}}, .01);
    require(!wheel.live(), "a reading without gravity is no centre");
    wheel.follow(Motion{flat, still}, .01);
    for (int i = 0; i < 300; ++i)
        wheel.follow(Motion{turned(30 * RAD), still}, .01);
    require(near(wheel.roll() / RAD, 30, .5), "the first with gravity is, and the tilt from it is felt");
    wheel.follow(Motion{still, {.1, 0, 0}}, .01);
    require(wheel.live(), "once centred, a pad in free fall goes on steering from its gyro");
    wheel.follow(std::nullopt, (GYRO_FRESH_MS + READOUT_FRESH_MS) / 2000);
    require(!wheel.live() && wheel.live(READOUT_FRESH_MS),
            "the page shows the last angle a little longer than it steers, as the Web's does");

    Sieve sieve;
    require(!sieve.pass({}), "sensors that have not started, all zeros, give no reading");
    require(sieve.pass({flat, still}) && !sieve.pass({flat, still}), "a reading is new once");
    require(sieve.pass({flat, {0, 0, .001}}) && sieve.pass({turned(.001), {0, 0, .001}}),
            "one that differs in either sensor is new");
    require(!sieve.pass({}) && !sieve.pass({turned(.001), {0, 0, .001}}),
            "the one left from before the sensors stopped is not new when they start again");

    require(turnOf(.4f, -.7f, 1) == .4f, "the stick goes over the tilt and the keys while it is pushed");
    require(turnOf(0, -.7f, 1) == -.7f, "a tilted pad goes over the keys");
    require(turnOf(0, 0.f, 1) == 1 && turnOf(0, std::nullopt, 1) == 1 && turnOf(0, std::nullopt, 0) == 0,
            "a level pad, or none, leaves the keys as they are");
}

// The framework's two frames, for a pad really turned: what the sensors would give, written in SDL's axes
// (x right, y up, z back, an accelerometer's +1 g up) and taken back through SDL's own conversion.
Motion reported(double theta, double rate) {
    const Vec3 up{-std::sin(theta), std::cos(theta), 0}, spin{0, 0, -rate};
    return padMotion({-up[0], -up[1], -up[2]}, {spin[0], -spin[2], spin[1]});
}
void checkFramework() {
    const auto level = reported(0, 0);
    require(level.accel == flat && level.gyro == still, "a pad flat on a table reads 1 g up out of its face");
    const auto right = reported(20 * RAD, 1.5);
    require(
        near(right.accel[1], std::sin(20 * RAD), 1e-9) && near(right.accel[2], std::cos(20 * RAD), 1e-9) &&
            right.gyro == Vec3{1.5, 0, 0},
        "a pad turned right reads as the Web's does: gravity to its left, turning about its forward axis");
    Estimator tilt;
    tilt.update(reported(0, 0), .01);
    for (int i = 1; i <= 40; ++i)
        tilt.update(reported(i * .01, 1), .01);
    require(near(tilt.roll(), .4, .005),
            "the two sensors agree on which way the pad turned: neither pulls the other back");

    // A controller made by the framework itself, whose readings can be set: the calls and the structures
    // they return, without a controller attached.
    using cocoa::send;
    const auto pool = autoreleasePool();
    struct Triple {
        double x, y, z;
    };
    const auto pad = send(cocoa::type("GCController"), "controllerWithExtendedGamepad");
    require(pad, "the framework makes a controller to set readings on");
    const auto sensors = send(pad, "motion");
    require(sensors, "its motion can be read");
    send<void>(sensors, "setAcceleration:", Triple{.25, -.5, .75});
    send<void>(sensors, "setRotationRate:", Triple{1, 2, 3});
    const auto read = readMotion(sensors);
    require(read.accel == Vec3{.75, .25, .5} && read.gyro == Vec3{2, -1, 3},
            "GCMotion's six numbers arrive in the pad's axes");

    const LogCapture logs;
    PadMotion motion;
    auto reading = motion.read(nullptr, true);
    require(!reading.changed && !reading.sample && !motion.connected(),
            "without a controller nothing is read");
    reading = motion.read(pad, true);
    require(reading.changed && motion.connected() && !motion.category().empty(),
            "a new controller is told, with its kind");
    // The framework's own says it has no rotation rate, as a pad without motion sensors does.
    require(!motion.available() && !reading.sample,
            "a controller without a gyro gives no reading, so nothing of it steers");
    require(!motion.read(pad, true).changed, "the same controller is told once");
    require(motion.read(nullptr, true).changed && !motion.connected() && motion.category().empty(),
            "a controller that went away is told and forgotten");
    require(logs.rows("pad_connected").size() == 1 && logs.rows("pad_disconnected").size() == 1 &&
                logs.rows("pad_sensors").empty(),
            "the log has its coming and going, and no sensors switched on for a pad without them");
}

void hold(Game& game, double theta, double seconds) {
    for (int i = 0; i < int(seconds * 100); ++i)
        game.gyro.follow(Motion{turned(theta), still}, .01);
}
void checkGame(const Catalog& catalog) {
    const City city = straightRoad();
    Game game(catalog, city);
    require(!game.prefs.gyro.enabled, "ジャイロ操作 is off until it is asked for");
    game.setScreen(Screen::Road);
    hold(game, 0, .1);
    hold(game, 30 * RAD, 3);
    require(!game.gyroTurn(), "while it is off, a tilted pad asks for nothing");
    const LogCapture logs;
    game.action(Action::Gyro);
    require(game.prefs.gyro.enabled, "its cell switches it on");
    hold(game, 30 * RAD, 1);
    require(game.gyroTurn() == 0.f, "switched on, how the pad is held is the centre");
    hold(game, 60 * RAD, 3);
    require(game.gyroTurn() && *game.gyroTurn() < -.45f, "the right hand down steers right");
    game.walking = true;
    require(!game.gyroTurn(), "on foot the tilt turns nothing");
    game.walking = false;
    game.automatic = true;
    hold(game, 40 * RAD, 3);
    require(game.gyroTurn() == 0.f, "a pad resting a little off level leaves the autopilot the wheel");
    hold(game, 60 * RAD, 3);
    require(game.gyroTurn() && *game.gyroTurn() < -.45f, "a wide turn takes it back, as the Web's does");
    game.automatic = false;
    game.gyro.follow(std::nullopt, 1);
    require(!game.gyroTurn(), "a pad that stopped reporting asks for nothing");
    game.action(Action::Gyro);
    require(logs.rows("gyro_changed").size() == 2 && logs.rows("gyro_centred").size() == 1,
            "both switches are logged, the centring once with the first");

    for (int i = 0; i < 40; ++i)
        game.action(Action::GyroRange);
    require(game.prefs.gyro.rangeDeg == RANGE_DEG[1], "the full-lock tilt widens to the Web's widest");
    game.action(Action::GyroRange, 1);
    require(game.prefs.gyro.rangeDeg == RANGE_DEG[1] - RANGE_STEP_DEG, "and narrows by the Web's step");
    game.action(Action::GyroInvert);
    require(game.prefs.gyro.invert, "its cell inverts the tilt");
}
void checkSaved(const Catalog& catalog) {
    const City city = straightRoad();
    const auto file = fs::temp_directory_path() / ("tokyo-tilt-" + std::to_string(::getpid()) + ".json");
    Game game(catalog, city);
    const Settings chosen{45, true, true};
    game.setGyro(chosen);
    game.save(file);
    const auto restored = [&](const Json& gyro) {
        auto saved = readJson(file);
        saved["gyro"] = gyro;
        std::ofstream(file) << saved.dump();
        Game other(catalog, city);
        other.restore(file);
        return other.prefs.gyro;
    };
    require(restored(readJson(file).at("gyro")) == chosen, "drive.json keeps ジャイロ操作");
    require(restored({{"enabled", true}, {"rangeDeg", 900}, {"invert", "yes"}}) ==
                Settings{RANGE_DEG[1], true, defaultInvert},
            "a field a save has wrong falls back alone, the tilt to the range's end");
    require(restored("on") == Settings{} && restored(nullptr) == Settings{},
            "a save without it, or with something else there, has the defaults");
    fs::remove(file);
}
void checkPage(const Catalog& catalog) {
    const City city = straightRoad();
    Game game(catalog, city);
    Overlay ui;
    const auto press = [&](Action action, int option = 0) {
        for (const auto& b : ui.regions())
            if (b.action == action && b.option == option)
                return ui.activate(game, (b.bounds.x + b.bounds.w / 2) / ui.canvas().w,
                                   (b.bounds.y + b.bounds.h / 2) / ui.canvas().h);
        return false;
    };
    for (const auto& [width, height] : {std::pair{1920, 1080}, std::pair{1100, 860}, std::pair{2560, 1080}}) {
        game.prefs.gyro = {};
        game.environment.padMotion = false;
        game.setScreen(Screen::Title);
        game.action(Action::Settings);
        ui.draw(game, width, height);
        require(press(Action::Controller) && game.screen == Screen::Controller,
                "設定's コントローラー cell opens its page");
        ui.draw(game, width, height);
        require(!press(Action::GyroCentre), "without a pad there is nothing to centre");
        game.environment.padName = "Test Pad";
        game.environment.padCategory = "Gamepad";
        game.environment.padMotion = true;
        ui.draw(game, width, height);
        const auto& buttons = ui.regions();
        const auto canvas = ui.canvas();
        for (size_t i = 0; i < buttons.size(); ++i) {
            const auto& a = buttons[i].bounds;
            require(a.x >= 0 && a.y >= 0 && a.x + a.w <= canvas.w && a.y + a.h <= canvas.h,
                    "every button of the page fits the virtual canvas");
            for (size_t j = i + 1; j < buttons.size(); ++j) {
                const auto& b = buttons[j].bounds;
                const bool isOver = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
                require(!isOver, "no two buttons of the page overlap");
            }
        }
        require(press(Action::Gyro) && game.prefs.gyro.enabled, "its first cell switches ジャイロ操作 on");
        require(press(Action::GyroRange, 0) && game.prefs.gyro.rangeDeg == defaultRangeDeg + RANGE_STEP_DEG &&
                    press(Action::GyroRange, 1) && game.prefs.gyro.rangeDeg == defaultRangeDeg,
                "＋ and − move the full-lock tilt by a step");
        require(press(Action::GyroInvert) && game.prefs.gyro.invert, "the next cell inverts it");
        require(press(Action::GyroCentre), "a pad with sensors can be centred");
        game.action(Action::Back);
        require(game.screen == Screen::Settings, "戻る on the page goes back to 設定");
    }
    const string none = words::pad_none;
    require(!none.empty() && none.find("ブラウザ") == string::npos,
            "the line for no controller says nothing of browsers");
}
} // namespace
} // namespace tokyo::tilt

void checkTilt(const tokyo::Catalog& catalog) {
    using namespace tokyo::tilt;
    checkFilter();
    checkWheel();
    checkFramework();
    checkGame(catalog);
    checkSaved(catalog);
    checkPage(catalog);
}
