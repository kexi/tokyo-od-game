#include "Photo.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include "Overlay.hpp"
#include "PhotoRules.hpp"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <string>
#include <unistd.h>
#include <vector>

using namespace tokyo;

namespace {
// 2026-12-13 09:05:07 and `later` seconds on, as tests/screenshot.test.ts has it.
std::tm at(int later = 0) {
    std::tm t{};
    t.tm_year = 2026 - 1900;
    t.tm_mon = 11;
    t.tm_mday = 13;
    t.tm_hour = 9;
    t.tm_min = 5;
    t.tm_sec = 7 + later;
    return t;
}
// Colours that no neighbour shares, opaque as a frame read back is.
Picture speckled(int width, int height) {
    Picture p{width, height, Bytes(size_t(width) * size_t(height) * 4)};
    for (size_t i = 0; i < p.rgba.size(); ++i)
        p.rgba[i] = i % 4 == 3 ? 255 : uint8_t((i * 2654435761u) >> 24);
    return p;
}
Darkroom::Job shot(const Picture& picture, fs::path path) {
    Darkroom::Job job;
    job.picture = picture;
    job.paths = {std::move(path)};
    return job;
}
std::vector<std::string> filesIn(const fs::path& folder) {
    std::vector<std::string> names;
    for (const auto& entry : fs::directory_iterator(folder))
        names.push_back(entry.path().filename().string());
    std::ranges::sort(names);
    return names;
}
void checkNames(const fs::path& folder) {
    require(photo::fileName(at()) == "tokyo-open-drive-20261213-090507.png",
            "a screenshot is named by the local date and time, as the Web's");
    const auto toast = photo::toast("tokyo-open-drive-20261213-090507.png");
    require(toast.find("tokyo-open-drive-20261213-090507.png") != std::string::npos &&
                toast.find('{') == std::string::npos,
            "the toast tells the file's name");

    Darkroom darkroom;
    std::vector<std::string> taken;
    taken.reserve(4);
    for (int i = 0; i < 3; ++i)
        taken.push_back(darkroom.reserve(folder, at()).filename().string());
    require(taken == std::vector<std::string>{"tokyo-open-drive-20261213-090507.png",
                                              "tokyo-open-drive-20261213-090507_2.png",
                                              "tokyo-open-drive-20261213-090507_3.png"},
            "screenshots of one second not yet written get names of their own");
    taken.push_back(darkroom.reserve(folder, at(1)).filename().string());
    require(std::ranges::is_sorted(taken), "the names sort in the order the pictures were taken");

    fs::create_directories(folder);
    std::ofstream(folder / photo::fileName(at(2))) << "an earlier run's";
    require(darkroom.reserve(folder, at(2)).filename() == "tokyo-open-drive-20261213-090509_2.png",
            "a file already on the disk is not written over");
    fs::remove_all(folder);
}
void checkDarkroom(const fs::path& folder) {
    const auto picture = speckled(640, 360);
    {
        Darkroom darkroom;
        const auto path = darkroom.reserve(folder, at());
        darkroom.save(shot(picture, path));
        const auto done = darkroom.finish();
        const auto back = decodeImage(readBytes(path));
        require(done.size() == 1 && done[0].ok() && done[0].bytes == fs::file_size(path) &&
                    back.width == 640 && back.height == 360 && back.rgba == picture.rgba,
                "a screenshot is kept to the pixel");
        require(filesIn(folder) == std::vector<std::string>{path.filename().string()},
                "nothing is left beside it");
        require(darkroom.finish().empty(), "a picture is told of once");
    }
    // Two records of one frame share its picture, stretched and at the quality asked.
    {
        Darkroom darkroom;
        auto job = shot(picture, folder / "a.jpg");
        job.paths.push_back(folder / "b.jpg");
        job.width = 160;
        job.height = 90;
        job.quality = .7f;
        darkroom.save(std::move(job));
        const auto done = darkroom.finish();
        const auto back = decodeImage(readBytes(folder / "b.jpg"));
        require(done.at(0).ok() && back.width == 160 && back.height == 90 &&
                    readBytes(folder / "a.jpg") == readBytes(folder / "b.jpg"),
                "one frame's records each keep its picture at the size asked");
    }
    require(encodeImage(picture, true, .3f).size() < encodeImage(picture, true, .95f).size(),
            "a JPEG of a lower quality is smaller");
    // A folder that cannot be made: its parent is a file.
    {
        std::ofstream(folder / "file") << "not a folder";
        Darkroom darkroom;
        darkroom.save(shot(picture, folder / "file" / "x.png"));
        darkroom.save(shot(picture, folder / "after.png"));
        const auto done = darkroom.finish();
        require(done.size() == 2 && !done[0].ok() && !done[0].reason.empty() && done[1].ok(),
                "a picture that cannot be written says why, and the next is still made");
    }
    // The app quits with pictures waiting.
    {
        const auto last = folder / "quit";
        {
            Darkroom darkroom;
            for (int i = 0; i < 4; ++i)
                darkroom.save(shot(picture, last / (std::to_string(i) + ".png")));
        }
        require(filesIn(last) == std::vector<std::string>{"0.png", "1.png", "2.png", "3.png"},
                "the pictures handed over before the app quits are all written");
    }
    fs::remove_all(folder);
}
// What the player is told of each picture.
void checkTold(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    Darkroom::Done saved;
    saved.paths = {fs::path("/pictures") / photo::fileName(at())};
    saved.written = 1;
    saved.width = 1920;
    saved.height = 1080;
    saved.bytes = 12;
    bool flashes = false, flashesStill = true;
    std::vector<Json> lines;
    {
        const LogCapture capture;
        flashes = tellPicture(game, saved, false);
        flashesStill = tellPicture(game, saved, true);
        lines = capture.rows("captured");
    }
    require(flashes && !flashesStill, "a saved screenshot flashes the shutter, unless motion is reduced");
    require(game.notice == photo::toast(photo::fileName(at())) && !game.warn && game.noticeTime > 0,
            "a saved screenshot is told of by its file");
    require(lines.size() == 2 && lines[0]["file"] == photo::fileName(at()) && lines[0]["flash"] == true &&
                lines[1]["flash"] == false,
            "a screenshot is logged once it is written");

    auto lost = saved;
    lost.written = 0;
    lost.reason = "disk full";
    {
        const LogCapture capture;
        flashes = tellPicture(game, lost, false);
        lines = capture.rows("photo_failed");
    }
    require(!flashes && game.warn && game.notice != photo::toast(photo::fileName(at())) &&
                lines.size() == 1 && lines[0]["reason"] == "disk full",
            "a screenshot that could not be written warns the player and never flashes");

    // Of a violation's two records only the first's picture was written.
    game.say("before");
    game.tickets.resize(2);
    game.tickets[0].key = "first";
    game.tickets[1].key = "second";
    Darkroom::Done partly;
    partly.records = {"first", "second"};
    partly.paths = {"/shots/first.jpg", "/shots/second.jpg"};
    partly.written = 1;
    partly.reason = "disk full";
    {
        const LogCapture capture;
        flashes = tellPicture(game, partly, false);
        lines = capture.rows("screen_grab_failed");
    }
    require(
        !flashes && game.notice == "before" && game.tickets[0].snapshot && !game.tickets[1].snapshot &&
            lines.size() == 1,
        "a violation's screen is kept without a toast or a flash, only for the records it was written for");
}
void checkFlash(const Catalog& catalog, const City& city) {
    require(photo::flashOpacity(photo::flashSeconds) == photo::flashFrom && photo::flashOpacity(0) == 0,
            "the flash starts at the Web's opacity and ends clear");
    bool falls = true;
    for (int i = 0; i < 20; ++i)
        falls = falls && photo::flashOpacity(photo::flashSeconds * float(i) / 20) <
                             photo::flashOpacity(photo::flashSeconds * float(i + 1) / 20);
    require(falls, "the flash only fades");

    // The HUD's pixel at the middle of the top edge, where no page of these draws anything opaque white.
    Game game(catalog, city);
    Overlay ui;
    const auto corner = [&] {
        std::vector<uint8_t> pixels(size_t(1920) * 1080 * 4);
        ui.draw(game, 1920, 1080, false, pixels.data(), size_t(1920) * 4);
        const uint8_t* p = &pixels[(size_t(4) * 1920 + 4) * 4];
        return std::vector<int>{p[0], p[1], p[2], p[3]};
    };
    const int alpha = int(std::lround(photo::flashFrom * 255));
    const auto isWhite = [&](const std::vector<int>& p) {
        // Premultiplied: a white of that opacity alone has all four alike.
        return std::ranges::all_of(p, [&](int c) { return std::abs(c - alpha) <= 2; });
    };
    game.setScreen(Screen::Road);
    game.prefs.hud = false;
    const auto clear = corner();
    ui.shutter = photo::flashSeconds;
    const auto lit = corner();
    require(clear == std::vector<int>{0, 0, 0, 0} && isWhite(lit),
            "the shutter whitens the window with the HUD hidden, and nothing does without it");
    game.setScreen(Screen::Paused);
    const auto over = corner();
    ui.shutter = 0;
    const auto under = corner();
    require(over[0] >= alpha - 2 && over[0] > under[0] + 60,
            "the shutter whitens a page that shows no toast too");
}
} // namespace

void checkPhoto(const Catalog& catalog) {
    const auto folder = fs::temp_directory_path() / ("tokyo-photo-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    checkNames(folder);
    checkDarkroom(folder);
    const City city(catalog, {}, {});
    checkTold(catalog, city);
    checkFlash(catalog, city);
}
