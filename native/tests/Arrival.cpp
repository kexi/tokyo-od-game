#include "Arrival.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "Overlay.hpp"

using namespace tokyo;
using arrival::Cover;
using arrival::Kind;
using arrival::Load;
using arrival::Progress;
using arrival::Stage;

namespace {
constexpr float frame = 1.f / 30;
void checkProgress() {
    Progress progress;
    progress.begin(Stage::Roads, 4);
    require(progress.load().share == 0, "a stage begins with nothing done");
    progress.finish();
    require(progress.load().stage == Stage::Roads && progress.load().share == .25f,
            "one job of four is a quarter of its stage");
    progress.begin(Stage::Town);
    require(progress.load().stage == Stage::Town && progress.load().share == 0,
            "a stage whose jobs are not counted yet shows none done");
    progress.finish();
    require(progress.load().share == 0, "a job without a count does not divide by zero");
    require(arrival::overall({Stage::Roads, 1}) == arrival::overall({Stage::Town, 0}) &&
                arrival::overall({Stage::Town, 1}) == arrival::overall({Stage::Install, 0}) &&
                arrival::overall({Stage::Install, 1}) == 1,
            "the bar's stages join up and end full");
}
void checkCover() {
    Cover cover;
    cover.step(frame, true, {Stage::Town, .5f});
    const float before = cover.progress;
    cover.step(frame, true, {Stage::Roads, 0});
    require(cover.progress == before, "the bar never goes back, even when a load begins again");
    for (int i = 0; i < 3000; ++i)
        require(cover.step(frame, true, {Stage::Install, .5f}) && cover.opaque() && !cover.finished(),
                "the screen stays while the streets are not in");
    for (int i = 0; i < Cover::settleFrames; ++i)
        require(cover.step(frame, false, {}) && cover.opaque() && cover.opacity() == 1,
                "the first frames of the new streets are drawn under the screen");
    require(cover.progress == 1 && cover.finished(), "the bar is full once the streets are in");
    int fading = 0;
    float last = 1;
    while (cover.step(frame, false, {})) {
        require(!cover.opaque() && cover.opacity() < last, "then the screen fades");
        last = cover.opacity();
        require(++fading < 60, "the fade ends");
    }
    require(fading > 0, "the fade takes more than a frame");

    Cover still;
    still.still = true;
    for (int i = 0; i < Cover::settleFrames; ++i)
        require(still.step(frame, false, {}), "Reduce Motion keeps the settling frames");
    require(!still.step(frame, false, {}), "Reduce Motion lifts at once, without the fade");

    Cover warp;
    warp.kind = Kind::Warp;
    warp.place = "銀座";
    require(warp.title().starts_with("銀座") && warp.title().find("{place}") == std::string::npos,
            "a warp's screen names the place");
}
} // namespace
void checkArrival(const Catalog& catalog, const City& city) {
    checkProgress();
    checkCover();

    Game game(catalog, city);
    game.action(Action::Start);
    auto& shown = game.environment.arrival;
    shown = Cover{};
    const auto camera = game.camera;
    const auto ticks = game.ticks;
    game.keys.throttle = 1;
    game.update(.1f);
    game.action(Action::Camera);
    game.action(Action::Nav);
    require(game.ticks == ticks && game.camera == camera && game.playing(),
            "under the loading screen the car is held and no key acts");
    Overlay ui;
    for (const auto& [width, height] : {std::pair{1920, 1080}, std::pair{1100, 860}, std::pair{2560, 1080}}) {
        ui.draw(game, width, height);
        require(ui.regions().empty(), "nothing under the loading screen takes a click");
    }
    game.action(Action::Pause);
    require(game.screen == Screen::Paused, "losing the focus still pauses the drive under the screen");
    game.action(Action::Pause);
    require(game.screen == Screen::Paused, "a second pause under the screen does not let the car go");
    while (shown->step(frame, false, {}) && shown->opaque()) {
    }
    require(!game.covered(), "the fading screen lets the keys through");
    ui.draw(game, 1920, 1080);
    require(!ui.regions().empty(), "the page under the fading screen can be clicked");
    game.action(Action::Pause);
    shown.reset();
    game.keys.throttle = 0;
    game.update(.1f);
    require(game.playing() && game.ticks > ticks, "the drive goes on after the screen");

    shown = Cover{};
    shown->kind = Kind::Warp;
    game.beginWarp(game.home, "locations");
    game.relocation = game.home;
    game.action(Action::Back);
    require(game.playing() && !game.relocation && shown->cancelled,
            "Esc gives up a warp and leaves the car where it was");
    require(!game.warpSpan, "a warp given up has no landing left to log");
    shown = Cover{};
    game.beginWarp(game.home, "locations");
    game.relocation = game.home;
    game.action(Action::Back);
    require(game.screen == Screen::Title && game.relocation && game.warpSpan,
            "Esc under a start goes back to the title, which goes on loading the place");
}
