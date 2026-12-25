#include "Photo.hpp"
#include "Apple.hpp"
#include "Game.hpp"
#include "Licence.hpp"
#include "PhotoRules.hpp"
#include "Stamp.hpp"
#include "Wording.hpp"
#include <algorithm>
#include <array>
#include <chrono>

namespace tokyo {
namespace photo {
string fileName(const std::tm& local) {
    std::array<char, 32> at{};
    std::strftime(at.data(), at.size(), "%Y%m%d-%H%M%S", &local);
    return string(filePrefix) + at.data() + fileSuffix;
}
string toast(const string& file) {
    return fill(words::toast_screenshot, {{"file", file}});
}
float flashOpacity(float left) {
    if (left <= 0)
        return 0;
    const float gone = std::clamp(1 - left / flashSeconds, 0.f, 1.f);
    // ease-out is cubic-bezier(0, 0, 0.58, 1), a keyword of CSS rather than a value of the sheet.
    return flashFrom * (1 - cubicBezier(gone, 0, 0, .58f, 1));
}
} // namespace photo

Darkroom::~Darkroom() {
    {
        const std::lock_guard hold(lock);
        closing = true;
    }
    wake.notify_all();
    if (thread.joinable())
        thread.join();
}
fs::path Darkroom::reserve(const fs::path& folder, const std::tm& local) {
    const fs::path name = photo::fileName(local);
    for (int i = 1; i <= 9; ++i) {
        const string tail = i > 1 ? "_" + std::to_string(i) : "";
        auto path = folder / (name.stem().string() + tail + name.extension().string());
        std::error_code unread;
        const bool isTaken = reserved.contains(path) || fs::exists(path, unread);
        if (isTaken)
            continue;
        reserved.insert(path);
        return path;
    }
    throw std::runtime_error("Too many screenshots in one second");
}
void Darkroom::save(Job job) {
    {
        const std::lock_guard hold(lock);
        jobs.push_back(std::move(job));
    }
    // Only now: a run that keeps no picture (the checks, most API sessions) has no thread for it.
    if (!thread.joinable())
        thread = std::thread([this] { work(); });
    wake.notify_one();
}
vector<Darkroom::Done> Darkroom::drain() {
    vector<Done> done;
    {
        const std::lock_guard hold(lock);
        done.swap(results);
    }
    for (const auto& d : done)
        for (const auto& path : d.paths)
            reserved.erase(path);
    return done;
}
vector<Darkroom::Done> Darkroom::finish() {
    {
        std::unique_lock hold(lock);
        rest.wait(hold, [this] { return jobs.empty() && !working; });
    }
    return drain();
}
namespace {
Darkroom::Done develop(Darkroom::Job job) {
    const auto pool = autoreleasePool();
    const auto began = std::chrono::steady_clock::now();
    Darkroom::Done done;
    done.records = std::move(job.records);
    done.paths = std::move(job.paths);
    done.drawUs = job.drawUs;
    done.gameTime = job.gameTime;
    try {
        const bool stretched = job.width > 0 && job.height > 0;
        const auto picture =
            stretched ? scaledImage(job.picture, job.width, job.height) : std::move(job.picture);
        done.width = picture.width;
        done.height = picture.height;
        const auto bytes = encodeImage(picture, isJpeg(done.paths.front()), job.quality);
        done.bytes = bytes.size();
        for (const auto& path : done.paths) {
            writeWhole(path, bytes);
            ++done.written;
        }
    } catch (const std::exception& e) {
        done.reason = e.what();
    }
    done.encodeUs =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    return done;
}
} // namespace
void Darkroom::work() {
    std::unique_lock hold(lock);
    while (true) {
        wake.wait(hold, [this] { return closing || !jobs.empty(); });
        // closing with jobs left: they are done first.
        if (jobs.empty())
            return;
        auto job = std::move(jobs.front());
        jobs.pop_front();
        working = true;
        hold.unlock();
        auto done = develop(std::move(job));
        hold.lock();
        results.push_back(std::move(done));
        working = false;
        rest.notify_all();
    }
}

namespace {
void tellShot(Game& game, const Darkroom::Done& done) {
    for (size_t i = 0; i < done.written; ++i)
        game.keptShot(done.records.at(i));
    if (!done.ok()) {
        log("screen_grab_failed", {{"reason", done.reason}});
        return;
    }
    log("violation_shot", {{"records", done.records.size()},
                           {"width", done.width},
                           {"height", done.height},
                           {"bytes", done.bytes},
                           {"drawUs", done.drawUs},
                           {"encodeUs", done.encodeUs},
                           {"durationUs", done.drawUs + done.encodeUs}});
}
} // namespace
bool tellPicture(Game& game, const Darkroom::Done& done, bool still) {
    const bool isShot = !done.records.empty();
    if (isShot) {
        tellShot(game, done);
        return false;
    }
    if (!done.ok()) {
        game.say(words::toast_screenshotFailed, true);
        log("photo_failed", {{"reason", done.reason}});
        return false;
    }
    const auto& path = done.paths.front();
    const string file = path.filename().string();
    game.say(photo::toast(file));
    log("captured", {{"path", path.string()},
                     {"file", file},
                     {"width", done.width},
                     {"height", done.height},
                     {"gameTime", done.gameTime},
                     {"drawUs", done.drawUs},
                     {"encodeUs", done.encodeUs},
                     {"bytes", done.bytes},
                     {"flash", !still}});
    return !still;
}
} // namespace tokyo
