#pragma once
#include "LoadingRules.hpp"
#include <algorithm>
#include <mutex>
#include <string>

// How far a load has got, and the screen over the world until it is in (the Web's arrival.ts and
// arrivalScreen.ts). Nothing here touches the world or draws: Platform.cpp feeds it, Overlay draws it.
namespace tokyo::arrival {
// Renderer: only at launch. Roads, Town: Stream::load. Install: the City, its Scene and their upload.
enum class Stage { Renderer, Roads, Town, Install };
struct Load {
    Stage stage = Stage::Roads;
    // Of this stage's jobs, how many are done (0..1).
    float share = 0;
};
// Written by the loading threads, read by the window each frame. Why a mutex and not three atomics: a
// new stage read with the last one's counts would show it done, and the bar never goes back.
class Progress {
    mutable std::mutex mutex;
    Stage stage = Stage::Roads;
    int done = 0, total = 0;

  public:
    void begin(Stage next, int jobs = 0) {
        const std::lock_guard guard(mutex);
        stage = next;
        done = 0;
        total = jobs;
    }
    void finish() {
        const std::lock_guard guard(mutex);
        ++done;
    }
    Load load() const {
        const std::lock_guard guard(mutex);
        const float share = total > 0 ? std::min(1.f, float(done) / float(total)) : 0.f;
        return {stage, share};
    }
};
// The bar's share of a region's load. Measured on a cold start (2026-12-20, M2 Max): the survey
// 11.7 s, City and Scene 1.9 s; cached, 5.1 s and 0.7 s. Launch has a bar of its own (launchShare).
constexpr float overall(Load load) {
    switch (load.stage) {
    case Stage::Renderer:
        return 0;
    case Stage::Roads:
        return .35f * load.share;
    case Stage::Town:
        return .35f + .5f * load.share;
    case Stage::Install:
        return .85f + .15f * load.share;
    }
    return 0;
}
// Launch: the renderer (1.2-1.8 s) and then the bundled streets (0.5-2.3 s), whose jobs are counted.
constexpr float launchShare(Load load) {
    return load.stage == Stage::Install ? .55f + .45f * load.share : .1f;
}
constexpr const char* describe(Stage stage) {
    switch (stage) {
    case Stage::Renderer:
        return text::loading_renderer;
    case Stage::Roads:
        return text::arrival_stage_roads;
    case Stage::Town:
        return text::arrival_stage_town;
    case Stage::Install:
        return text::arrival_stage_install;
    }
    return "";
}

enum class Kind { Start, Warp };
// The screen over a start or a warp: opaque while it waits and for the first frames of the new
// streets (the long ones), then it fades.
struct Cover {
    static constexpr int settleFrames = 4;
    // When the screen says that Esc gives up: most loads are over by about then.
    static constexpr float hintSeconds = 5;
    static constexpr float fadeSeconds = FADE_MS / 1000.f, timeout = ARRIVAL_TIMEOUT_MS / 1000.f;
    // Where to, as the title says it; empty for a start whose place is already the city's. First: after
    // the 4-byte kind it pads the Cover by 8 bytes, and they push Game's 16-byte members out of line.
    std::string place;
    Kind kind = Kind::Start;
    // Reduce Motion: no fade and a still ring, as the Web with prefers-reduced-motion.
    bool still = false;
    // The player gave the trip up (Game::giveUpArrival).
    bool cancelled = false;
    Load load;
    float clock = 0, progress = 0;

    // One frame: `waiting` while the streets are not in. False once the screen is gone.
    bool step(float dt, bool waiting, Load now) {
        clock += dt;
        const bool holds = waiting && settled == 0;
        if (holds) {
            load = now;
            progress = std::max(progress, overall(now));
            return true;
        }
        progress = 1;
        const bool settling = settled < settleFrames;
        if (settling) {
            ++settled;
            return true;
        }
        faded += dt;
        return !still && faded < fadeSeconds;
    }
    // The world underneath is held and takes no keys until the screen starts to fade.
    bool opaque() const { return faded == 0; }
    // The streets came in, or it gave up on them.
    bool finished() const { return settled > 0; }
    bool offersWayOut() const { return clock >= hintSeconds && !finished(); }
    float opacity() const { return std::clamp(1 - faded / fadeSeconds, 0.f, 1.f); }
    std::string title() const {
        if (kind == Kind::Start)
            return text::arrival_start;
        std::string words = text::arrival_warp;
        const std::string slot = "{place}";
        const auto at = words.find(slot);
        return at == std::string::npos ? words : words.replace(at, slot.size(), place);
    }

  private:
    int settled = 0;
    float faded = 0;
};
} // namespace tokyo::arrival
