#pragma once
#include "Core.hpp"
#include <condition_variable>
#include <ctime>
#include <deque>
#include <mutex>
#include <optional>
#include <set>
#include <thread>

namespace tokyo {
struct Game;
namespace photo {
// The screenshot's file name at a local time (screenshot.ts screenshotFileName).
string fileName(const std::tm& local);
// 「スクリーンショットを保存しました（<file>）」 (toast.screenshot).
string toast(const string& file);
// The shutter's white over the screen with `left` seconds of it to go, 0 once it is over.
float flashOpacity(float left);
} // namespace photo

// Pictures encoded and written off the draw loop, one after another on one thread (the Web's Darkroom,
// src/game/darkroom.ts): the player's screenshot and the screen of a violation. The loop hands over the
// pixels it read back and takes what became of them on a later frame. Everything but the work itself is
// called from one thread, the loop's.
class Darkroom {
  public:
    struct Job {
        Picture picture;
        // The same picture under each name (one frame's records share it): a .jpg at `quality`, else a PNG.
        vector<fs::path> paths;
        // Stretched over this first, unless 0.
        int width = 0, height = 0;
        float quality = 1;
        // The keys of the records whose screen it is, one a path; none for the player's screenshot.
        vector<string> records;
        // What the loop spent drawing it and reading it back, and the game's seconds then: handed through.
        std::int64_t drawUs = 0;
        float gameTime = 0;
    };
    struct Done {
        vector<fs::path> paths;
        // How many of them were written: all, or those before the one `reason` tells of.
        size_t written = 0;
        string reason;
        int width = 0, height = 0;
        size_t bytes = 0;
        vector<string> records;
        std::int64_t drawUs = 0, encodeUs = 0;
        float gameTime = 0;
        bool ok() const { return written == paths.size(); }
    };
    Darkroom() = default;
    Darkroom(const Darkroom&) = delete;
    Darkroom& operator=(const Darkroom&) = delete;
    // Writes what it was handed before it goes, so the last picture before the app quits is kept.
    ~Darkroom();
    // The first name for this second in `folder` that neither the disk nor a picture still waiting has: a
    // second one in the same second gets _2, up to _9 (then it throws). Why not -2: '-' sorts before the '.'
    // of the first one's extension, and the pictures would not list in the order they were taken; '_' sorts
    // after it. The Web leaves a clash to the browser, which numbers the download itself.
    fs::path reserve(const fs::path& folder, const std::tm& local);
    void save(Job job);
    // What was finished since, without waiting.
    vector<Done> drain();
    // The same once everything handed over is done.
    vector<Done> finish();

  private:
    void work();
    std::mutex lock;
    std::condition_variable wake, rest;
    std::deque<Job> jobs;
    vector<Done> results;
    // reserve()'s names until drain() hands their pictures back (then the disk has them, or never will).
    std::set<fs::path> reserved;
    bool working = false, closing = false;
    std::thread thread;
};

// What became of a picture, told on the loop's thread: a violation's screen marks its records
// (Game::keptShot) and is logged; the player's screenshot gets its toast and its log line. Whether the
// shutter flashes now: a saved screenshot, unless `still` (視差効果を減らす, as the Web's
// prefers-reduced-motion).
bool tellPicture(Game& game, const Darkroom::Done& done, bool still);
} // namespace tokyo
