#include "Photo.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include "Overlay.hpp"
#include "PhotoDevelop.hpp"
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
// The bytes of base64 text (the fixture's pixels).
Bytes fromBase64(const std::string& text) {
    const std::string_view digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    Bytes bytes;
    unsigned held = 0;
    int bits = 0;
    for (const char c : text) {
        const auto digit = digits.find(c);
        if (digit == std::string_view::npos)
            break;
        held = held << 6 | unsigned(digit);
        bits += 6;
        if (bits < 8)
            continue;
        bits -= 8;
        bytes.push_back(uint8_t(held >> bits));
    }
    return bytes;
}
// The fixture's frame (tests/photoFixture.ts): byte i of its rows from the bottom one up is
// base + i · 37 mod span, here from the top row down as a frame read back is.
Picture patterned(int width, int height, int base, int span) {
    Picture p{width, height, Bytes(size_t(width) * size_t(height) * 4)};
    const size_t row = size_t(width) * 4;
    for (size_t i = 0; i < p.rgba.size(); ++i)
        p.rgba[(size_t(height) - 1 - i / row) * row + i % row] =
            uint8_t(size_t(base) + i * 37 % size_t(span));
    return p;
}
Picture flat(int width, int height, uint8_t shade) {
    Picture p{width, height, Bytes(size_t(width) * size_t(height) * 4, shade)};
    for (size_t i = 3; i < p.rgba.size(); i += 4)
        p.rgba[i] = 255;
    return p;
}
int channel(const Picture& p, int x, int y, size_t c = 0) {
    return p.rgba[(size_t(y) * size_t(p.width) + size_t(x)) * 4 + c];
}
double mean(const Picture& p, size_t c) {
    double sum = 0;
    for (size_t i = c; i < p.rgba.size(); i += 4)
        sum += p.rgba[i];
    return sum / double(p.rgba.size() / 4);
}
// How far neighbours along the rows are apart, summed: what softening takes away.
double detail(const Picture& p) {
    double sum = 0;
    for (int y = 0; y < p.height; ++y)
        for (int x = 1; x < p.width; ++x)
            sum += std::abs(channel(p, x, y) - channel(p, x - 1, y));
    return sum;
}
photo::Look lookFrom(const Json& row) {
    photo::Look look;
    look.exposure = row.at("exposure");
    look.warmth = row.at("warmth");
    look.noise = row.at("noise");
    look.tilt = row.at("tilt");
    look.barrel = row.at("barrel");
    look.seed = row.at("seed");
    return look;
}
// Both editions develop the same photo from the same frame (tests/photoDevelop.test.ts holds the file to
// the Web's side).
void checkDevelopedAsWeb() {
    std::ifstream file(fs::path(TOKYO_SOURCE_DIR) / "tests/fixtures/photoDevelop.json");
    const auto cases = Json::parse(file).at("cases");
    require(cases.size() >= 7, "the fixture holds the Web's photos");
    for (const auto& row : cases) {
        const std::string name = row.at("name");
        const int w = row.at("w"), h = row.at("h"), tolerance = row.at("tolerance");
        const auto& source = row.at("source");
        const auto frame = patterned(row.at("rw"), row.at("rh"), source.at("base"), source.at("span"));
        const auto look = lookFrom(row.at("look"));
        const auto expected = fromBase64(row.at("rgb"));
        const auto photo = photo::develop(frame, w, h, look);
        const auto& rgba = photo.picture.rgba;
        require(expected.size() == size_t(w) * size_t(h) * 3 && rgba.size() == size_t(w) * size_t(h) * 4,
                ("the photo " + name + " is of the Web\'s size").c_str());
        int apart = 0;
        bool opaque = true;
        for (size_t i = 0; i < rgba.size(); ++i) {
            if (i % 4 == 3)
                opaque = opaque && rgba[i] == 255;
            else
                apart = std::max(apart, std::abs(int(rgba[i]) - int(expected[i / 4 * 3 + i % 4])));
        }
        require(apart <= tolerance, ("the photo " + name + " is the Web\'s to " + std::to_string(tolerance) +
                                     " a channel, not " + std::to_string(apart))
                                        .c_str());
        require(opaque, ("the photo " + name + " is opaque whatever the frame's alpha").c_str());
        require(photo.seedAfter == row.at("seedAfter").get<std::uint32_t>(),
                ("the grain of " + name + " ends in the Web's random state").c_str());

        Bytes sliced(rgba.size());
        std::uint32_t seed = look.seed;
        for (int y = 0; y < h; y += 10)
            seed = photo::developRows(frame, w, h, look, sliced, y, std::min(h, y + 10), seed);
        require(sliced == rgba && seed == photo.seedAfter,
                ("the photo " + name + " is the same developed ten rows at a time").c_str());
    }
}
void checkTone() {
    photo::Look look;
    look.noise = .5;
    const auto dark = photo::toneOf(flat(96, 54, 5), look), middle = photo::toneOf(flat(96, 54, 60), look),
               bright = photo::toneOf(flat(96, 54, 240), look);
    require(dark.automatic == photo::autoExposure::most && bright.automatic == photo::autoExposure::least,
            "the auto exposure stops at the Web's limits in the dark and in the glare");
    require(middle.automatic < dark.automatic && middle.automatic > bright.automatic &&
                std::abs(middle.automatic * middle.mean - photo::autoExposure::target) < 1e-9,
            "between them it brings the frame's mean to its target");
    require(dark.grain > middle.grain && middle.grain > bright.grain && bright.grain > 0 &&
                photo::toneOf(flat(96, 54, 5), {}).grain == 0,
            "the more a frame is lifted the grainier it gets, and never without noise");

    const auto grey = flat(96, 54, 100);
    look = {};
    const auto neutral = photo::develop(grey, 64, 36, look).picture;
    look.warmth = .08;
    const auto warm = photo::develop(grey, 64, 36, look).picture;
    require(mean(warm, 0) > mean(neutral, 0) + 2 && mean(warm, 2) < mean(neutral, 2) - 2 &&
                mean(warm, 1) == mean(neutral, 1),
            "warmth takes the red up and the blue down");
    bool falls = true;
    for (const auto& [x, y] : {std::pair{0, 0}, {63, 0}, {0, 35}, {63, 35}})
        falls = falls && channel(neutral, x, y) < channel(neutral, 32, 18) * 8 / 10;
    require(falls, "the four corners are darker than the middle");
}
// Places outside the frame read its edge: a rolled picture that did not fill the photo would drag the edge
// into wedges at the corners. An edge of its own shade shows them.
void checkRolledCorners() {
    constexpr int w = 96, h = 54;
    auto edged = flat(w, h, 60);
    for (int y = 0; y < h; ++y)
        for (int x = 0; x < w; ++x) {
            const bool isInside = x >= 2 && x < w - 2 && y >= 2 && y < h - 2;
            for (size_t c = 0; c < 3 && !isInside; ++c)
                edged.rgba[(size_t(y) * w + size_t(x)) * 4 + c] = 240;
        }
    const auto edgeShown = [&](double tilt) {
        photo::Look look;
        look.tilt = tilt;
        const auto photo = photo::develop(edged, 64, 36, look).picture;
        const int middle = channel(photo, 32, 18);
        int shown = 0;
        for (int y = 0; y < photo.height; ++y)
            for (int x = 0; x < photo.width; ++x)
                shown += channel(photo, x, y) > middle * 5 / 4;
        return shown;
    };
    const int level = edgeShown(0);
    require(level > 0, "the level photo shows the frame's edge");
    for (const double tilt : {.3, -.3})
        require(edgeShown(tilt) * 5 < level,
                "a rolled frame fills the photo: its edge is not dragged into the corners");
}
// The frame's top is the photo's top, and a positive tilt turns the picture clockwise.
void checkUpright() {
    auto frame = flat(96, 54, 40);
    for (int y = 0; y < 27; ++y)
        for (int x = 0; x < 96 * 4; ++x)
            frame.rgba[(size_t(y) * 96 * 4) + size_t(x)] = 200;
    const auto level = photo::develop(frame, 64, 36, {}).picture;
    require(channel(level, 32, 4) > channel(level, 32, 31) + 60, "the sky is at the top of the photo");
    photo::Look look;
    look.tilt = .2;
    const auto rolled = photo::develop(frame, 64, 36, look).picture;
    // The sky reaches further down on the right.
    require(channel(rolled, 59, 18) > channel(rolled, 4, 18) + 60,
            "a positive tilt turns the picture clockwise");
}
void checkFinish() {
    const auto busy = speckled(320, 180);
    photo::Look look;
    look.blur = 1.2;
    auto soft = busy;
    photo::finishPhoto(soft, look);
    require(soft.width == 320 && soft.height == 180 && detail(soft) < detail(busy) * .6 &&
                std::abs(mean(soft, 0) - mean(busy, 0)) <= 2,
            "softness takes the detail and leaves the brightness");

    auto line = flat(64, 36, 0);
    for (int y = 0; y < 36; ++y)
        for (size_t c = 0; c < 3; ++c)
            line.rgba[(size_t(y) * 64 + 32) * 4 + c] = 255;
    look = {};
    look.streak = 3;
    auto panned = line;
    photo::finishPhoto(panned, look);
    const int left = channel(panned, 29, 18), right = channel(panned, 35, 18),
              middle = channel(panned, 32, 18);
    // The first ghost, 0.3 to the right, leaves 0.7 of the line; the second, of that picture, leaves 0.7 of
    // both and lays 0.3 of both to the left. Of the picture before it would leave 125 and 77.
    require(std::abs(middle - 148) <= 2 && std::abs(left - 54) <= 2 && std::abs(right - 54) <= 2 &&
                channel(panned, 30, 18) == 0 && channel(panned, 36, 18) == 0,
            "a pan leaves a faint line at each side of a line");
    look.streak = photo::streak::least;
    auto still = line;
    photo::finishPhoto(still, look);
    require(still.rgba == line.rgba, "a streak of half a pixel is none");

    const auto scene = flat(640, 360, 120);
    auto stamped = scene;
    look = {};
    photo::finishPhoto(stamped, look);
    require(stamped.rgba == scene.rgba, "with nothing to finish not a pixel changes");
    look.stamp = "2026/12/19 21:04:11  43km/h";
    photo::finishPhoto(stamped, look);
    int lit = 0, inked = 0, outside = 0, lowest = 0;
    for (int y = 0; y < 360; ++y)
        for (int x = 0; x < 640; ++x) {
            const int shade = channel(stamped, x, y);
            const bool isChanged = shade != 120, isInBox = x >= 9 && x < 300 && y >= 325 && y < 352;
            lit += shade > 235;
            inked += shade < 40;
            outside += isChanged && !isInBox;
            lowest = isChanged ? y : lowest;
        }
    require(lit > 300 && inked > 300 && outside == 0,
            ("the stamp is light letters with a dark edge at the lower left, and nothing else changes: " +
             std::to_string(lit) + " light, " + std::to_string(inked) + " dark, " + std::to_string(outside) +
             " outside")
                .c_str());
    require(lowest >= 340, "the stamp stands near the bottom edge");
}
void checkPhotoSizes() {
    for (const auto* aspect : {"16:9", "4:3", "9:16"}) {
        const auto size = photo::photoSize(aspect);
        const std::string_view name = aspect;
        const auto colon = name.find(':');
        const int across = std::stoi(std::string(name.substr(0, colon))),
                  down = std::stoi(std::string(name.substr(colon + 1)));
        require(size.width * down == size.height * across && std::max(size.width, size.height) == 640 &&
                    size.frameWidth * size.height == size.frameHeight * size.width &&
                    size.frameWidth > size.width,
                "a photo is 640 px on its long side in its aspect, of a larger frame of the same shape");
    }
    bool refused = false;
    try {
        photo::photoSize("1:1");
    } catch (const std::invalid_argument&) {
        refused = true;
    }
    require(refused, "an aspect the Web has not is refused");
}
} // namespace

void checkPhoto(const Catalog& catalog) {
    const auto folder = fs::temp_directory_path() / ("tokyo-photo-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    checkNames(folder);
    checkDarkroom(folder);
    checkDevelopedAsWeb();
    checkTone();
    checkRolledCorners();
    checkUpright();
    checkFinish();
    checkPhotoSizes();
    const City city(catalog, {}, {});
    checkTold(catalog, city);
    checkFlash(catalog, city);
}
