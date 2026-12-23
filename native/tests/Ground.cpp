// The aerial photo on the city's ground without the GPU (Ground.hpp): the rules read from the Web, the
// 5 × 5 window and its zooms, the shader's mapping, the composed picture and its levels, the chunks' state
// and the stream's photo fetch.
#include "Ground.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Data.hpp"
#include "FarGround.hpp"
#include "Fetch.hpp"
#include "Game.hpp"
#include "Geometry.hpp"
#include "GroundRules.hpp"
#include "Keys.hpp"
#include "LogCapture.hpp"
#include "Overlay.hpp"
#include "Tiles.hpp"
#include <atomic>
#include <chrono>

using namespace tokyo;
using ground::Layer;
using ground::Request;
using ground::Result;
using ground::Style;

namespace {
namespace rule = rules::ground;
constexpr int z15 = rule::terrainZoom;
Point at(double lat, double lon) {
    return project(lon, lat);
}
// A picture filled with one colour, a white 16 × 16 mark in its top-left corner.
Picture marked(int side, std::array<uint8_t, 4> colour) {
    Picture picture{side, side, Bytes(size_t(side) * size_t(side) * 4)};
    for (int y = 0; y < side; ++y)
        for (int x = 0; x < side; ++x) {
            const bool mark = x < 16 && y < 16;
            auto* px = &picture.rgba[(size_t(y) * size_t(side) + size_t(x)) * 4];
            for (int c = 0; c < 4; ++c)
                px[c] = mark ? 255 : colour[size_t(c)];
        }
    return picture;
}
Bytes encoded(const Picture& picture, const fs::path& folder, const string& name) {
    const auto file = folder / name;
    writeImage(file, picture);
    return readBytes(file);
}
std::array<int, 4> pixel(const Picture& picture, int x, int y) {
    const auto* px = &picture.rgba[(size_t(y) * size_t(picture.width) + size_t(x)) * 4];
    return {px[0], px[1], px[2], px[3]};
}
bool near(std::array<int, 4> a, std::array<int, 4> b, int by = 1) {
    for (size_t c = 0; c < 4; ++c)
        if (std::abs(a[c] - b[c]) > by)
            return false;
    return true;
}
const std::array<int, 4> backing{rule::backing[0], rule::backing[1], rule::backing[2], 255};

// The rules come from the Web whole: the two styles' addresses, z18 / z17 / z16 by ring, the grey under a
// failed tile, the anisotropy, the zooms of each 描画距離 and the toast's two sentences.
void checkRules() {
    const Tile tile{232845, 103227, 18};
    const auto photo = ground::url(Style::Photo, tile), ortho = ground::url(Style::Plateau, tile);
    require(photo.starts_with("https://") && photo.ends_with("/seamlessphoto/18/232845/103227.jpg"),
            "ground: the photo is GSI's seamless photo, z/x/y.jpg");
    require(ortho.starts_with("https://") && ortho.ends_with("/plateau-ortho-2023/18/232845/103227.png"),
            "ground: the orthophoto is PLATEAU's of 2023, z/x/y.png");
    require(ground::url(Style::None, tile).empty() && ground::url(Style::Pattern, tile).empty(),
            "ground: none and the pattern have no address");
    require(z15 + rule::ringZoom[0] == 18 && z15 + rule::ringZoom[1] == 17 && z15 + rule::ringZoom[2] == 16,
            "ground: z18 under the car, z17 next ring, z16 beyond");
    require(rule::keepSharper == 1 && rule::anisotropy == 8,
            "ground: one level sharper is kept; 8× anisotropy");
    require(backing == std::array<int, 4>{0x5d, 0x6b, 0x6e, 255}, "ground: a failed tile leaves #5d6b6e");
    require(rule::maxZoom[0] == 17 && rule::maxZoom[1] == 18 && rule::maxZoom[2] == 18,
            "ground: 描画距離 低 stops at z17, 中 and 高 at z18");
    const std::string_view photoToast = rule::photoToast, orthoToast = rule::orthoToast;
    require(photoToast.starts_with("地面") && photoToast.find("地理院") != string::npos &&
                orthoToast.starts_with("地面") && orthoToast.find("PLATEAU") != string::npos,
            "ground: the toast names the style switched to");
    for (const auto style : {Style::None, Style::Photo, Style::Plateau, Style::Pattern})
        require(ground::styleNamed(ground::name(style)) == style, "ground: each style's API name reads back");
    require(!ground::styleNamed("std"), "ground: 標準地図 is no style (config.ts GroundStyle)");
}

// The window is the 5 × 5 round the eye's chunk, z18 in the middle, z17 round it and z16 at its edge,
// capped by the 描画距離's zoom.
void checkPlan() {
    const Point eye = at(35.6812, 139.7671);
    const auto window = ground::plan(eye, 18);
    require(window.centre() == Tile::at(eye, z15) && window.wants[12].chunk == window.centre(),
            "ground: the window's middle slot is the eye's chunk");
    int counts[19] = {};
    for (const auto& want : window.wants)
        ++counts[want.zoom];
    require(window.wants[12].zoom == 18 && counts[18] == 1 && counts[17] == 8 && counts[16] == 16,
            "ground: one z18, eight z17 and sixteen z16");
    for (int i = 0; i < ground::slots; ++i)
        require(window.slot(window.wants[size_t(i)].chunk) == i, "ground: a chunk finds its own slot");
    require(window.slot(window.origin.offset(-1, 0)) < 0 && window.slot(window.origin.offset(0, 5)) < 0,
            "ground: a chunk outside the window has no slot");
    require(ground::plan(eye, 17).wants[12].zoom == 17 && ground::plan(eye, 17).wants[0].zoom == 16,
            "ground: 描画距離 低's z17 caps the middle, the edge keeps z16");
    const auto tiles = ground::children(window.centre(), 17);
    require(tiles.size() == 16 && tiles[0] == Tile{window.centre().x * 4, window.centre().y * 4, 17} &&
                tiles[1].x == tiles[0].x + 1 && tiles[4].y == tiles[0].y + 1,
            "ground: a chunk's tiles run row by row from the north-west");
}

// Wherever the eye is over a chunk (its corners and middle), at the four corners and the middle of the 23
// wards, and wherever the city's centre has drifted from it (centreDrift, any of eight ways), all the ground
// the city draws round that centre (groundHalf along x and z) is on the window.
void checkReach() {
    require(ground::groundHalf == 1584 && ground::groundHalf + ground::centreDrift < 1983,
            "ground: the city's ground and the centre's drift stay inside two chunks");
    const std::array<std::array<double, 2>, 5> places{
        {{35.82, 139.56}, {35.82, 139.92}, {35.52, 139.56}, {35.52, 139.92}, {35.68, 139.76}}};
    for (const auto& [lat, lon] : places) {
        const auto chunk = Tile::at(at(lat, lon), z15);
        for (const auto& [u, v] : std::array<std::array<double, 2>, 5>{
                 {{.001, .001}, {.999, .001}, {.001, .999}, {.999, .999}, {.5, .5}}}) {
            const Point eye = chunk.point(u, v);
            const auto window = ground::plan(eye, 18);
            for (int k = 0; k < 8; ++k) {
                const auto drift = heading(float(k) * pi / 4);
                // The drift's own length along each axis, so the eight ways reach centreDrift along x or z.
                const float scale = ground::centreDrift / std::max(std::abs(drift.x), std::abs(drift.z));
                const Point centre = eye + drift * scale;
                // The square's edges every 99 m, its corners included (2 · 1584 is 32 steps).
                for (int step = 0; step <= 32; ++step) {
                    const float t = -ground::groundHalf + float(step) * ground::groundHalf / 16;
                    for (const Point p :
                         {centre + Point{t, -ground::groundHalf}, centre + Point{t, ground::groundHalf},
                          centre + Point{-ground::groundHalf, t}, centre + Point{ground::groundHalf, t}})
                        require(window.slot(Tile::at(p, z15)) >= 0,
                                "ground: the city's ground lies on the window");
                }
            }
        }
    }
}

// Each 25 chunks' corners, middles and quarters, put through the shader's float arithmetic, land within a
// quarter of a z18 pixel (some 12 cm) of where the Mercator tiles put them, near Tokyo Station and at the
// wards' far ends alike.
void checkMapping() {
    const double tolerance = 1. / (4 * 256 * 8);
    const std::array<std::array<double, 2>, 5> places{{{35.6812, 139.7671},
                                                       {35.7487, 139.5627},
                                                       {35.6840, 139.9180},
                                                       {35.8170, 139.7860},
                                                       {35.5300, 139.7600}}};
    double worst = 0;
    for (const auto& [lat, lon] : places) {
        const auto window = ground::plan(at(lat, lon), 18);
        const auto m = ground::mapping(window.origin);
        for (int j = 0; j < ground::span; ++j)
            for (int i = 0; i < ground::span; ++i)
                for (const double u : {0., .25, .5, .75, 1.})
                    for (const double v : {0., .25, .5, .75, 1.}) {
                        const auto c = ground::locate(m, window.origin.offset(i, j).point(u, v));
                        worst = std::max({worst, std::abs(c[0] - (i + u)), std::abs(c[1] - (j + v))});
                    }
    }
    require(worst < tolerance, "ground: the mapping finds a place within a quarter of a z18 pixel");
}

// The composed picture: the north-west tile at its top left, the next east beside it, the next row below,
// each upright; a tile with no bytes or that does not decode leaves the backing and is counted, and a
// transparent tile shows the backing through.
void checkCompose(const fs::path& folder) {
    const std::array<std::array<uint8_t, 4>, 4> colours{
        {{200, 30, 30, 255}, {30, 200, 30, 255}, {30, 30, 200, 255}, {200, 200, 30, 255}}};
    vector<Bytes> tiles;
    tiles.reserve(colours.size());
    for (size_t k = 0; k < colours.size(); ++k)
        tiles.push_back(encoded(marked(256, colours[k]), folder, "tile" + std::to_string(k) + ".png"));
    const auto image = ground::compose(tiles, 2);
    require(image.picture.width == 512 && image.tiles == 4 && image.missing == 0,
            "ground: four tiles make one 512² picture");
    for (int k = 0; k < 4; ++k) {
        const int x = (k % 2) * 256, y = (k / 2) * 256;
        const auto& c = colours[size_t(k)];
        require(near(pixel(image.picture, x + 128, y + 128), {c[0], c[1], c[2], c[3]}),
                "ground: tile i + j·n lies at column i, row j from the top left");
        require(near(pixel(image.picture, x + 4, y + 4), {255, 255, 255, 255}) &&
                    near(pixel(image.picture, x + 4, y + 250), {c[0], c[1], c[2], c[3]}),
                "ground: each tile is drawn upright, its top row at the top");
    }

    Picture clear{256, 256, Bytes(size_t(256) * 256 * 4, 0)};
    const vector<Bytes> holes{{}, Bytes{1, 2, 3, 4, 5}, tiles[1], encoded(clear, folder, "clear.png")};
    const auto holed = ground::compose(holes, 2);
    require(holed.missing == 2 && holed.tiles == 4, "ground: no bytes and broken bytes count as missing");
    require(near(pixel(holed.picture, 100, 100), backing) && near(pixel(holed.picture, 356, 100), backing) &&
                near(pixel(holed.picture, 100, 356), {30, 200, 30, 255}),
            "ground: a missing tile leaves the backing #5d6b6e");
    require(near(pixel(holed.picture, 356, 356), backing), "ground: a transparent tile shows the backing");
}

// The levels: 2048² down to 1 × 1 in 12, each the linear-light mean of 2 × 2 of the one before (black and
// white make sRGB 188, not 128), as the far ground's photos.
void checkMips() {
    const auto levels = ground::mipChain(ground::pattern({0, 0, z15}, 18));
    require(levels.size() == 12 && levels.front().width == 2048 && levels.back().width == 1 &&
                levels.back().height == 1,
            "ground: a z18 chunk has 12 levels down to 1 × 1");
    for (size_t i = 1; i < levels.size(); ++i)
        require(levels[i].width == levels[i - 1].width / 2, "ground: each level is half the one before");
    require(levels[1].rgba == far::halved(levels[0]).rgba && levels[11].rgba == far::halved(levels[10]).rgba,
            "ground: each level is the one before halved");
    const Picture board{2, 2, {0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255}};
    const auto mean = ground::mipChain(board);
    require(mean.size() == 2 && near(pixel(mean[1], 0, 0), {188, 188, 188, 255}),
            "ground: the levels average in linear light");
}

// The made-up pattern tells east from west, south from north and one chunk from the next.
void checkPattern() {
    const Tile chunk{29105, 12903, z15};
    const auto picture = ground::pattern(chunk, 16);
    require(picture.width == 512 && pixel(picture, 400, 100)[0] > pixel(picture, 100, 100)[0] &&
                pixel(picture, 100, 400)[1] > pixel(picture, 100, 100)[1] &&
                pixel(picture, 100, 400)[0] == pixel(picture, 100, 100)[0],
            "ground: the pattern's red grows to the east and its green to the south");
    require(pixel(picture, 0, 0)[2] != pixel(ground::pattern(chunk.offset(1, 0), 16), 0, 0)[2],
            "ground: neighbouring chunks differ in blue");
}

Result fetched(const Request& request, int missing = 0) {
    const int n = ground::tilesAcross(request.zoom);
    Result result{request, {}, n * n, missing, nullptr};
    if (missing < n * n)
        result.levels = {Picture{1, 1, {1, 2, 3, 255}}};
    return result;
}
std::optional<Request> requestFor(const vector<Request>& requests, Tile chunk) {
    for (const auto& request : requests)
        if (request.chunk == chunk)
            return request;
    return std::nullopt;
}

// The chunks' state, the Web's imageryZoom / imageryStyle / imageryLoading.
void checkLayer() {
    const Point eye = at(35.6812, 139.7671);
    const auto window = ground::plan(eye, 18);
    const auto middle = window.centre();
    // Width of a chunk east–west at the eye (m).
    const float chunkWidth = distance(middle.point(0, .5), middle.point(1, .5));
    const auto east = [&](int chunks) { return eye + Point{chunkWidth * float(chunks), 0}; };
    Layer layer;
    auto requests = layer.update(eye, Style::Pattern, 18, 0);
    require(requests.size() == 25 && requests[0].chunk == middle && requests[0].zoom == 18,
            "ground: every chunk is asked for, the eye's first");
    require(
        std::all_of(requests.begin() + 1, requests.begin() + 9,
                    [](const Request& r) { return r.zoom == 17; }) &&
            std::all_of(requests.begin() + 9, requests.end(), [](const Request& r) { return r.zoom == 16; }),
        "ground: the nearer ring is asked for before the further");
    require(layer.update(eye, Style::Pattern, 18, 0).empty(),
            "ground: a chunk loading is not asked for again");
    require(layer.snapshot().chunks == 0, "ground: nothing is drawn before a chunk comes");

    const auto first = ground::loadPattern(requests[0]);
    const auto before = layer.snapshot().revision;
    require(layer.accept(first, 0), "ground: a chunk that came is drawn");
    const auto shot = layer.snapshot();
    require(shot.chunks == 1 && shot.tiles == 64 && shot.missing == 0 && shot.handles[12] &&
                shot.revision > before && shot.origin == window.origin,
            "ground: the snapshot holds the eye's chunk, its 64 tiles");
    const auto held = shot.handles[12];

    // Another style: the old photo stays until the new one comes; one of the old style coming late is
    // dropped.
    requests = layer.update(eye, Style::Photo, 18, 1);
    const auto photo = requestFor(requests, middle);
    require(
        requests.size() == 1 && photo && photo->style == Style::Photo && photo->zoom == 18,
        "ground: switched, a chunk drawn is asked for in the new style; those loading wait for their load");
    require(layer.snapshot().handles[12] == held,
            "ground: the old style's photo is drawn until the new one comes");
    require(layer.snapshot().chunks == 0 && layer.snapshot().tiles == 0,
            "ground: a chunk still showing the old style is not counted as the new style's");
    const auto below = middle.offset(0, 1);
    require(!layer.accept(fetched({below, 17, Style::Pattern}), 1) && !layer.snapshot().handles[17],
            "ground: a chunk of the style switched from is dropped");
    requests = layer.update(eye, Style::Photo, 18, 1);
    const auto again = requestFor(requests, below);
    require(requests.size() == 1 && again && again->style == Style::Photo,
            "ground: a dropped chunk is asked for in the new style");
    // A load given up (cancelled) frees its chunk to be asked for again.
    layer.release({window.origin, 16, Style::Pattern});
    const auto freed = requestFor(layer.update(eye, Style::Photo, 18, 1), window.origin);
    require(freed && freed->style == Style::Photo, "ground: a released chunk is asked for again");

    // Not a tile came: nothing changes, and the chunk waits a minute.
    require(!layer.accept(fetched(*photo, 64), 2) && layer.snapshot().handles[12] == held,
            "ground: a chunk with no tile keeps what it showed");
    require(!requestFor(layer.update(eye, Style::Photo, 18, 2 + Layer::retryAfter - 1), middle),
            "ground: a chunk with no tile is not asked for again within a minute");
    const auto retry = requestFor(layer.update(eye, Style::Photo, 18, 2 + Layer::retryAfter + 1), middle);
    require(retry && *retry == *photo, "ground: a minute on, it is asked for again");
    require(layer.accept(fetched(*retry, 10), 70) && layer.snapshot().handles[12] != held &&
                layer.snapshot().missing == 10,
            "ground: a chunk with some tiles is drawn, the rest counted missing");
    const auto z18 = layer.snapshot().handles[12];

    // One chunk east: the z18 chunk is one ring out and kept; two east, it falls to z16.
    requests = layer.update(east(1), Style::Photo, 18, 71);
    auto moved = layer.snapshot();
    require(moved.origin == window.origin.offset(1, 0) && moved.handles[11] == z18,
            "ground: a chunk keeps its photo in its slot as the window moves");
    require(!requestFor(requests, middle), "ground: a z18 photo one ring out is kept (one level sharper)");
    require(!layer.accept(fetched({window.origin, 16, Style::Photo}), 71),
            "ground: a chunk the window has left is dropped");
    requests = layer.update(east(2), Style::Photo, 18, 72);
    const auto coarser = requestFor(requests, middle);
    require(coarser && coarser->zoom == 16, "ground: two rings out the z18 photo is fetched again at z16");

    // None: nothing drawn, nothing asked for; back to the photo, what was held shows again.
    require(layer.update(east(2), Style::None, 18, 73).empty() && layer.snapshot().chunks == 0,
            "ground: none draws and fetches nothing");
    layer.update(east(2), Style::Photo, 18, 74);
    require(layer.snapshot().handles[10] == z18, "ground: switched back, the photos held show again");
}

// The stream's photos from a recording: a tile saved under its address's snapshot comes back, one not saved
// is none without an error, and a chunk with one of its four tiles is drawn with three missing.
void checkPhotoStream(const Catalog& catalog, const fs::path& folder) {
    const auto recording = folder / "tiles";
    fs::create_directories(recording);
    const Tile chunk = Tile::at({}, z15);
    const auto tiles = ground::children(chunk, 16);
    const auto saved = encoded(marked(256, {90, 120, 60, 255}), folder, "saved.png");
    {
        const Fetch names(recording);
        std::ofstream file(names.snapshot(ground::url(Style::Photo, tiles[0])), std::ios::binary);
        file.write(reinterpret_cast<const char*>(saved.data()), std::streamsize(saved.size()));
    }
    Stream stream(catalog, recording, true);
    const auto bytes = stream.photos(Style::Photo, tiles);
    require(bytes.size() == 4 && bytes[0] == saved && bytes[1].empty() && bytes[3].empty(),
            "ground: a recorded photo comes back and an unrecorded one is none");
    const auto none = stream.photos(Style::Pattern, tiles);
    require(std::all_of(none.begin(), none.end(), [](const Bytes& b) { return b.empty(); }),
            "ground: the pattern fetches nothing");
    const auto result = ground::load(stream, {chunk, 16, Style::Photo});
    require(!result.failed() && result.tiles == 4 && result.missing == 3 && result.levels.size() == 10 &&
                near(pixel(result.levels[0], 128, 128), {90, 120, 60, 255}) &&
                near(pixel(result.levels[0], 384, 128), backing),
            "ground: a chunk is composed of the tiles to be had, the backing for the rest");
    require(ground::load(stream, {chunk, 16, Style::Plateau}).failed(),
            "ground: a chunk not a tile of which was recorded fails");
    stream.cancel();
    bool threw = false;
    try {
        stream.photos(Style::Photo, tiles);
    } catch (const std::exception&) {
        threw = true;
    }
    require(threw, "ground: a cancelled stream throws rather than give empty photos");
}

// A fetch a check holds back: each request it is given waits for open(), and is noted in the order taken.
struct Gate {
    std::mutex lock;
    std::condition_variable moved;
    bool opened = false;
    vector<Request> taken;
    std::atomic<int> started = 0;
    Result fetch(const Request& request) {
        std::unique_lock held(lock);
        taken.push_back(request);
        ++started;
        moved.notify_all();
        moved.wait(held, [&] { return opened; });
        return {request, {Picture{1, 1, Bytes(4, 200)}}, 1, 0, nullptr};
    }
    void open() {
        const std::scoped_lock held(lock);
        opened = true;
        moved.notify_all();
    }
    // Holds the next requests back again.
    void close() {
        const std::scoped_lock held(lock);
        opened = false;
    }
    // Waits until the worker has begun `count` fetches.
    void await(int count) {
        std::unique_lock held(lock);
        moved.wait_for(held, std::chrono::seconds(5), [&] { return started >= count; });
    }
    vector<Request> seen() {
        const std::scoped_lock held(lock);
        return taken;
    }
};
// A made-up texture: what it was made of, as Renderer::prepareGround's handle.
ground::Handle fakeTexture(std::span<const Picture> levels) {
    require(!levels.empty(), "ground: the loader makes a texture of a chunk's levels, never of none");
    return std::make_shared<const int>(levels.front().width);
}
// Waits until the loader has `count` results.
vector<Result> collect(ground::Loader& loader, size_t count) {
    vector<Result> results;
    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (results.size() < count && std::chrono::steady_clock::now() < until) {
        auto more = loader.take();
        std::move(more.begin(), more.end(), std::back_inserter(results));
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return results;
}

// The desktop's fetches in the background (Loader): the queued request nearest the window's middle goes
// first, whatever order it was queued in; a chunk keeps its old photo until its new one is handed over; a
// result of the style switched from is not drawn and a queued one is given back; a fetch that throws comes
// back as a failure rather than leave its chunk loading; and the loader stops without fetching what is
// still queued.
void checkLoader() {
    const Point eye = at(35.6812, 139.7671);
    const auto window = ground::plan(eye, 18);
    const auto middle = window.centre();
    {
        Gate gate;
        ground::Loader loader([&](const Request& r) { return gate.fetch(r); }, fakeTexture);
        loader.aim(middle);
        const Request blocker{middle.offset(-2, -2), 16, Style::Photo};
        loader.submit(std::span(&blocker, 1));
        gate.await(1);
        const vector<Request> queued = {{middle.offset(2, 0), 16, Style::Photo},
                                        {middle.offset(0, -1), 17, Style::Photo},
                                        {middle, 18, Style::Photo}};
        loader.submit(queued);
        require(loader.busy(), "ground: the loader is busy while a fetch is under way");
        gate.open();
        const auto results = collect(loader, 4);
        require(results.size() == 4 && gate.taken.size() == 4 && gate.taken[1] == queued[2] &&
                    gate.taken[2] == queued[1] && gate.taken[3] == queued[0],
                "ground: the queued request nearest the window's middle is fetched first");
        require(std::all_of(results.begin(), results.end(),
                            [](const Result& r) { return r.handle && r.levels.empty() && !r.failed(); }),
                "ground: a result comes with its texture, its levels let go, and does not read as a failure");
        require(!loader.busy() && loader.take().empty(), "ground: idle once every request is done");
    }
    {
        // The old photo stays until the new one comes, and the style switched from is not drawn.
        Layer layer;
        for (auto& request : layer.update(eye, Style::Photo, 18, 0)) {
            auto result = ground::loadPattern(request);
            result.request.style = Style::Photo;
            layer.accept(std::move(result), 0);
        }
        const auto old = layer.snapshot().handles[12];
        Gate gate;
        ground::Loader loader([&](const Request& r) { return gate.fetch(r); }, fakeTexture);
        loader.aim(middle);
        const auto ortho = layer.update(eye, Style::Plateau, 18, 1);
        require(ortho.size() == 25 && ortho[0].chunk == middle,
                "ground: a switch asks for every chunk again");
        loader.submit(ortho);
        gate.await(1);
        require(layer.snapshot().handles[12] == old,
                "ground: while the new style loads the old photo is drawn");
        // Back to the photo before any came: the queued orthophotos are given back, the one under way
        // dropped.
        layer.update(eye, Style::Photo, 18, 2);
        const auto given = loader.drop([](const Request& r) { return r.style == Style::Photo; });
        require(given.size() == 24 && std::all_of(given.begin(), given.end(),
                                                  [](const Request& r) { return r.style == Style::Plateau; }),
                "ground: the queued requests of the style switched from are given back, not fetched");
        for (const auto& request : given)
            layer.release(request);
        gate.open();
        auto late = collect(loader, 1);
        require(late.size() == 1 && late[0].request.style == Style::Plateau &&
                    !layer.accept(std::move(late[0]), 3) && layer.snapshot().handles[12] == old,
                "ground: a chunk of the style switched from that comes late is not drawn");
    }
    {
        // A fetch or a texture that throws comes back as a failure, and the next request is still fetched.
        int calls = 0;
        ground::Loader loader(
            [&](const Request& r) -> Result {
                if (++calls == 1)
                    throw std::runtime_error("HTTP 500");
                return {r, {Picture{1, 1, Bytes(4, 0)}}, 1, 0, nullptr};
            },
            fakeTexture);
        const vector<Request> two = {{middle, 18, Style::Photo}, {middle.offset(1, 0), 17, Style::Photo}};
        loader.aim(middle);
        loader.submit(two);
        const auto results = collect(loader, 2);
        require(results.size() == 2 && results[0].failed() && !results[1].failed(),
                "ground: a fetch that throws comes back failed, so its chunk waits a minute rather than load "
                "forever");
    }
    {
        // Stopping waits for the fetch under way alone, not the ones queued behind it.
        std::atomic<int> fetched = 0;
        const auto began = std::chrono::steady_clock::now();
        {
            ground::Loader loader(
                [&](const Request& r) -> Result {
                    ++fetched;
                    std::this_thread::sleep_for(std::chrono::milliseconds(40));
                    return {r, {Picture{1, 1, Bytes(4, 0)}}, 1, 0, nullptr};
                },
                fakeTexture);
            vector<Request> many;
            many.reserve(ground::slots);
            for (int i = 0; i < ground::slots; ++i)
                many.push_back(window.wants[size_t(i)].chunk == middle
                                   ? Request{middle, 18, Style::Photo}
                                   : Request{window.wants[size_t(i)].chunk, 16, Style::Photo});
            loader.submit(many);
            const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(5);
            while (fetched == 0 && std::chrono::steady_clock::now() < until)
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        const auto spent = std::chrono::steady_clock::now() - began;
        // Loose bounds: other builds may be running beside the check.
        require(fetched >= 1 && fetched < ground::slots && spent < std::chrono::seconds(2),
                "ground: the loader stops without fetching the chunks still queued");
    }
}

// Steps the feed a frame at a time, as the desktop's loop, until it draws every chunk of the window (or
// 5 s go by); returns the last snapshot.
ground::Snapshot stepUntilDrawn(ground::Feed& feed, Point eye, Style style, double now) {
    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    auto shot = feed.advance(eye, style, true, 18, now);
    while (shot.chunks < ground::slots && std::chrono::steady_clock::now() < until) {
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
        shot = feed.advance(eye, style, true, 18, now);
    }
    return shot;
}
size_t ofStyle(const vector<Request>& requests, Style style) {
    return size_t(
        std::count_if(requests.begin(), requests.end(), [&](const Request& r) { return r.style == style; }));
}
bool allDrawn(const ground::Snapshot& shot) {
    return std::all_of(shot.handles.begin(), shot.handles.end(),
                       [](const ground::Handle& h) { return bool(h); });
}

// The desktop's frames (Feed, the steps the window's loop takes every loading frame): every chunk of the
// window is fetched once and handed to the renderer, and the spell is logged once; with the fetches off
// nothing is asked for, and once they are back every chunk is; a request given back (the fetches turned off
// with it queued, the style switched, the window moved on) is not fetched and its chunk is asked for again;
// and a chunk shows its old photo until its new one comes.
void checkFeed() {
    const Point eye = at(35.6812, 139.7671);
    const auto none = [](const ground::Snapshot&) {};
    {
        const LogCapture logs;
        int shown = 0;
        ground::Snapshot last;
        {
            Gate gate;
            gate.open();
            Layer layer;
            ground::Loader loader([&](const Request& r) { return gate.fetch(r); },
                                  [](std::span<const Picture> levels) {
                                      std::this_thread::sleep_for(std::chrono::milliseconds(1));
                                      return fakeTexture(levels);
                                  });
            ground::Feed feed(layer, loader, [&](const ground::Snapshot& shot) {
                ++shown;
                last = shot;
            });
            const auto shot = stepUntilDrawn(feed, eye, Style::Photo, 0);
            require(shot.chunks == ground::slots && allDrawn(shot) && last.revision == shot.revision &&
                        last.handles == shot.handles,
                    "ground: on the desktop every chunk of the window is fetched and handed to the renderer");
            const int before = shown;
            for (int i = 0; i < 5; ++i)
                feed.advance(eye, Style::Photo, true, 18, 0);
            require(shown == before && gate.seen().size() == ground::slots,
                    "ground: each chunk is asked for once, and the renderer is not handed the same again");
        }
        const auto streamed = logs.rows("ground_streamed");
        require(streamed.size() == 1 && streamed[0]["style"] == "photo" &&
                    streamed[0]["chunks"] == ground::slots && streamed[0]["asked"] == ground::slots &&
                    streamed[0]["uploadUs"].get<int64_t>() >= 25000,
                "ground: the spell of loading is logged once, with what it drew and the textures' time");
    }
    {
        const LogCapture logs;
        Gate gate;
        gate.open();
        Layer layer;
        ground::Loader loader([&](const Request& r) { return gate.fetch(r); }, fakeTexture);
        ground::Feed feed(layer, loader, none);
        for (int i = 0; i < 20; ++i)
            feed.advance(eye, Style::Photo, false, 18, i);
        feed.advance(eye, Style::Plateau, false, 18, 20);
        require(gate.seen().empty() && !loader.busy() && logs.rows("ground_streamed").empty(),
                "ground: with the fetches off nothing is asked for, a switch of style neither");
        const auto shot = stepUntilDrawn(feed, eye, Style::Plateau, 21);
        require(shot.chunks == ground::slots && gate.seen().size() == ground::slots &&
                    ofStyle(gate.seen(), Style::Plateau) == ground::slots,
                "ground: once the fetches are back every chunk is asked for, in the style switched to");
    }
    {
        // The fetches turned off with the window queued: the queued requests are given back, not fetched,
        // and asked for again once the fetches are back.
        Gate gate;
        Layer layer;
        ground::Loader loader([&](const Request& r) { return gate.fetch(r); }, fakeTexture);
        ground::Feed feed(layer, loader, none);
        feed.advance(eye, Style::Photo, true, 18, 0);
        gate.await(1);
        feed.advance(eye, Style::Photo, false, 18, 1);
        gate.open();
        const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(5);
        auto off = feed.advance(eye, Style::Photo, false, 18, 2);
        while (loader.busy() && std::chrono::steady_clock::now() < until) {
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
            off = feed.advance(eye, Style::Photo, false, 18, 2);
        }
        require(gate.seen().size() == 1 && off.chunks == 1,
                "ground: turned off, the queued requests are given up and only the one under way comes");
        const auto shot = stepUntilDrawn(feed, eye, Style::Photo, 3);
        require(shot.chunks == ground::slots && gate.seen().size() == ground::slots,
                "ground: the requests given up are asked for again once the fetches are back");
    }
    {
        // A switch with the window queued: the style switched from is fetched no further, the new one is
        // asked for every chunk; and switched again, every chunk keeps the photo it shows till its new one.
        Gate gate;
        Layer layer;
        ground::Loader loader([&](const Request& r) { return gate.fetch(r); }, fakeTexture);
        ground::Feed feed(layer, loader, none);
        feed.advance(eye, Style::Photo, true, 18, 0);
        gate.await(1);
        feed.advance(eye, Style::Plateau, true, 18, 1);
        gate.open();
        const auto ortho = stepUntilDrawn(feed, eye, Style::Plateau, 2);
        require(ortho.chunks == ground::slots && ofStyle(gate.seen(), Style::Photo) == 1 &&
                    ofStyle(gate.seen(), Style::Plateau) == ground::slots,
                "ground: the queued requests of the style switched from are not fetched, the new style is");
        gate.close();
        feed.advance(eye, Style::Photo, true, 18, 3);
        gate.await(ground::slots + 2);
        const auto during = feed.advance(eye, Style::Photo, true, 18, 4);
        require(during.handles == ortho.handles && during.chunks == 0,
                "ground: while the new style loads every chunk shows the old photo, not counted as loaded");
        gate.open();
        const auto photo = stepUntilDrawn(feed, eye, Style::Photo, 5);
        bool replaced = photo.chunks == ground::slots;
        for (int i = 0; i < ground::slots; ++i)
            replaced = replaced && photo.handles[size_t(i)] != ortho.handles[size_t(i)];
        require(replaced, "ground: and each is replaced once its new photo comes");
    }
    {
        // The window moved on with its chunks queued: those left behind are not fetched.
        Gate gate;
        Layer layer;
        ground::Loader loader([&](const Request& r) { return gate.fetch(r); }, fakeTexture);
        ground::Feed feed(layer, loader, none);
        feed.advance(eye, Style::Photo, true, 18, 0);
        gate.await(1);
        const Point away{eye.x + 7000, eye.z};
        const auto moved = ground::plan(away, 18);
        feed.advance(away, Style::Photo, true, 18, 1);
        gate.open();
        const auto shot = stepUntilDrawn(feed, away, Style::Photo, 2);
        const auto seen = gate.seen();
        const auto behind = std::count_if(seen.begin(), seen.end(),
                                          [&](const Request& r) { return moved.slot(r.chunk) < 0; });
        require(shot.chunks == ground::slots && shot.origin == moved.origin && behind == 1 &&
                    seen.size() == ground::slots + 1,
                "ground: the chunks the window has left are not fetched, only the one under way");
    }
    {
        // A result waiting to be taken keeps the loader busy, so a background window keeps loading frames.
        std::atomic<bool> made = false;
        ground::Loader loader(
            [](const Request& r) -> Result { return {r, {Picture{1, 1, Bytes(4, 0)}}, 1, 0, nullptr}; },
            [&](std::span<const Picture> levels) {
                made = true;
                return fakeTexture(levels);
            });
        const Request one{ground::plan(eye, 18).centre(), 18, Style::Photo};
        loader.submit(std::span(&one, 1));
        const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(5);
        while (!made && std::chrono::steady_clock::now() < until)
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        require(loader.busy(), "ground: a result not yet taken keeps the loader busy");
        require(loader.take().size() == 1 && !loader.busy(), "ground: and once taken the loader is idle");
    }
    {
        // A fetch that throws after stop() (the stream cancelled on quitting) is not a failure; one that
        // throws otherwise is logged with the time it took.
        const LogCapture logs;
        const Request one{ground::plan(eye, 18).centre(), 18, Style::Photo};
        {
            Gate gate;
            ground::Loader loader(
                [&](const Request& r) -> Result {
                    gate.fetch(r);
                    throw std::runtime_error("cancelled");
                },
                fakeTexture);
            loader.submit(std::span(&one, 1));
            gate.await(1);
            loader.stop();
            gate.open();
        }
        require(logs.rows("imagery_failed").empty(), "ground: quitting mid-fetch logs no imagery_failed");
        {
            ground::Loader loader(
                [](const Request&) -> Result {
                    std::this_thread::sleep_for(std::chrono::milliseconds(5));
                    throw std::runtime_error("HTTP 500");
                },
                fakeTexture);
            loader.submit(std::span(&one, 1));
            collect(loader, 1);
        }
        const auto failed = logs.rows("imagery_failed");
        require(failed.size() == 1 && failed[0]["reason"] == "HTTP 500" &&
                    failed[0]["durationUs"].get<int64_t>() >= 5000,
                "ground: a fetch that throws otherwise is logged imagery_failed with the time it took");
    }
}

// The credits for the photo: 出典 names PLATEAU's orthophoto and the service it comes from, and the driving
// HUD shows index.html #attribution low in the middle, between the small map and the speedometer, while a
// photo is drawn (the town here is the bundled one, not GSI's vector tiles), and not without one.
void checkCredits(const Catalog& catalog) {
    const auto lines = creditLines(catalog);
    require(std::any_of(lines.begin(), lines.end(),
                        [](const string& line) {
                            return line.find(rule::orthoName) != string::npos &&
                                   line.find(rule::service) != string::npos;
                        }),
            "ground: 出典 names PLATEAU's orthophoto and the service it is fetched from");
    const City city = straightRoad();
    Game game(catalog, city);
    game.setScreen(Screen::Road);
    require(!city.survey.online(),
            "ground: the check's town is not GSI's, so only the photo calls for the credit");
    constexpr int width = 1920, height = 1080;
    const size_t pitch = size_t(width) * 4;
    vector<uint8_t> plain(pitch * height), credited(pitch * height);
    const auto draw = [&](vector<uint8_t>& pixels) {
        Overlay ui;
        ui.draw(game, width, height, false, pixels.data(), pitch);
    };
    draw(plain);
    game.environment.groundPhoto = true;
    draw(credited);
    const float scale = float(height) / logicalSize(width, height).h;
    int changed = 0, outside = 0;
    for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) {
            const size_t at = size_t(y) * pitch + size_t(x) * 4;
            const bool differs = !std::equal(plain.begin() + long(at), plain.begin() + long(at) + 4,
                                             credited.begin() + long(at));
            if (!differs)
                continue;
            ++changed;
            const bool inBand = y >= int((logicalSize(width, height).h - 21) * scale) - 1 &&
                                y <= int((logicalSize(width, height).h - 4) * scale) + 1 &&
                                x >= int(260 * scale) && x <= width - int(260 * scale);
            outside += inBand ? 0 : 1;
        }
    require(changed > 0 && outside == 0,
            "ground: with a photo the HUD shows the credit low in the middle, clear of the small map and the "
            "speedometer, and nothing else changes");
}

// The switch on the desktop and over the API (main.ts input.on("ground")): Ground goes photo → orthophoto →
// photo with ja.ts's toast, offline too, and is not saved (terrain.ts keeps no style), so a launch starts on
// the photo; 標高 moved to its own Elevation, which Ground no longer touches; and the keys: 2 / F2 the photo,
// 6 / F6 標高.
void checkGroundSwitch(const Catalog& catalog, const fs::path& folder) {
    const City city = straightRoad();
    Game game(catalog, city);
    game.setScreen(Screen::Road);
    require(game.groundStyle == Style::Photo, "ground: the desktop starts on the photo");
    game.action(Action::Ground);
    require(game.groundStyle == Style::Plateau && game.notice == rule::orthoToast &&
                game.notice == "地面: PLATEAU オルソ画像 2023",
            "ground: 2 switches to PLATEAU's orthophoto with ja.ts's toast");
    game.action(Action::Ground);
    require(game.groundStyle == Style::Photo && game.notice == rule::photoToast &&
                game.notice == "地面: 地理院 全国最新写真",
            "ground: and back to GSI's photo");
    game.groundStyle = Style::None;
    game.action(Action::Ground);
    require(game.groundStyle == Style::Photo, "ground: any other style switches to the photo");
    game.prefs.streaming = false;
    game.streamingOverride.reset();
    game.action(Action::Ground);
    require(!game.streaming() && game.groundStyle == Style::Plateau && game.notice == rule::orthoToast,
            "ground: the switch and its toast work with the fetches off");
    require(!game.showElevation, "ground: the photo's switch leaves 標高 alone");
    game.action(Action::Elevation);
    require(game.showElevation && game.notice == "標高を表示" && game.groundStyle == Style::Plateau,
            "ground: Elevation shows 標高 and leaves the photo alone");
    game.action(Action::Elevation);
    require(!game.showElevation && game.notice == "標高を非表示", "ground: and hides it again");
    const auto path = folder / "drive.json";
    game.save(path);
    Game launched(catalog, city);
    launched.restore(path);
    require(launched.groundStyle == Style::Photo,
            "ground: the style is not saved, a launch starts on the photo");
    require(actions.at("ground") == Action::Ground && actions.at("elevation") == Action::Elevation,
            "ground: the API's ground is the photo's switch and elevation 標高");
    for (const bool ccd : {false, true})
        require(keyAction(19, ccd) == Action::Ground && keyAction(120, ccd) == Action::Ground &&
                    keyAction(22, ccd) == Action::Elevation && keyAction(97, ccd) == Action::Elevation,
                "ground: 2 and F2 switch the photo, 6 and F6 標高, in both layouts");
    require(keyCap(Action::Elevation, false) == "6", "ground: 標高's keycap reads 6, not F6");
}
} // namespace

// The photo goes on the city's ground alone: its top is Terrain, paved and laid out as before (the paving's
// texture and colour, up, uv the world over 3.8 m as the sidewalks'), so with no photo it looks as it did,
// and none of that ground is left Pavement. Offline there are no sidewalks, retaining walls or slopes behind
// a sidewalk (the survey's), which stay Pavement: ground-views.jsonl shows those with the pattern on.
void checkGroundSurface(const Catalog& catalog, const Materials& materials) {
    const City city(catalog, {});
    const Scene scene(city, catalog, materials, Scene::Usage::Inspect);
    const auto paving = uint32_t(materials.find("paving"));
    const F4 ground = rgb(0xb6b2a7);
    const F3 up{0, 1, 0};
    size_t terrain = 0, misplaced = 0, leftPaved = 0;
    for (const auto& chunk : scene.chunks)
        for (const auto& v : chunk.mesh.vertices) {
            const bool groundLike = simd_equal(v.color, ground) && simd_equal(v.normal, up);
            leftPaved += v.kind == Pavement && groundLike ? 1 : 0;
            if (v.kind != Terrain)
                continue;
            ++terrain;
            const bool paved = v.texture == paving && groundLike && std::abs(v.uv.x - v.p.x / 3.8f) < 1e-3f &&
                               std::abs(v.uv.y - v.p.z / 3.8f) < 1e-3f;
            misplaced += paved ? 0 : 1;
        }
    require(terrain > 0 && misplaced == 0,
            "ground: the city's ground is Terrain, paved, up and laid out as the paving was");
    require(leftPaved == 0, "ground: none of the city's ground is left Pavement");
}

void checkGround(const Catalog& catalog) {
    const auto folder = fs::temp_directory_path() / ("ground-" + Trace::id());
    fs::create_directories(folder);
    checkRules();
    checkPlan();
    checkReach();
    checkMapping();
    checkCompose(folder);
    checkMips();
    checkPattern();
    checkLayer();
    checkPhotoStream(catalog, folder);
    checkLoader();
    checkFeed();
    checkCredits(catalog);
    checkGroundSwitch(catalog, folder);
    fs::remove_all(folder);
}
