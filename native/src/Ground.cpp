#include "Ground.hpp"
#include "Data.hpp"
#include "FarGround.hpp"
#include "GroundRules.hpp"
#include "Tiles.hpp"
#include <chrono>

namespace tokyo::ground {
namespace rule = rules::ground;
namespace {
constexpr int tileSide = 256;
// Chunks a degree of longitude.
constexpr double chunksPerDegree = double(1 << rule::terrainZoom) / 360;
// project()'s metres a degree of longitude at a latitude.
double metresPerDegree(double lat) {
    return 111319.490793 * std::cos(lat * rad) / std::sqrt(1 - 0.00669438 * std::pow(std::sin(lat * rad), 2));
}
// project()'s z of a latitude, and back, in double (project() itself rounds to float).
double zOf(double lat) {
    return -(lat - startLat) * 110946.0;
}
double latOf(double z) {
    return startLat - z / 110946.0;
}
// The latitude of a Mercator tile row of terrainZoom (fractional).
double latOfRow(double row) {
    return std::atan(std::sinh(std::numbers::pi * (1 - 2 * row / double(1 << rule::terrainZoom)))) / rad;
}
int64_t since(std::chrono::steady_clock::time_point began) {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
        .count();
}
} // namespace

std::string_view name(Style style) {
    switch (style) {
    case Style::Photo:
        return "photo";
    case Style::Plateau:
        return "plateau";
    case Style::Pattern:
        return "pattern";
    case Style::None:
        break;
    }
    return "none";
}
std::optional<Style> styleNamed(std::string_view text) {
    for (const auto style : {Style::None, Style::Photo, Style::Plateau, Style::Pattern})
        if (name(style) == text)
            return style;
    return std::nullopt;
}

int Window::slot(Tile chunk) const {
    const int dx = chunk.x - origin.x, dy = chunk.y - origin.y;
    const bool inside = chunk.zoom == origin.zoom && dx >= 0 && dy >= 0 && dx < span && dy < span;
    return inside ? dy * span + dx : -1;
}
Window plan(Point eye, int maxZoom) {
    Window window;
    window.origin = Tile::at(eye, rule::terrainZoom).offset(-reach, -reach);
    for (int i = 0; i < slots; ++i) {
        const int dx = i % span, dy = i / span;
        const int ring = std::max(std::abs(dx - reach), std::abs(dy - reach));
        const int zoom = std::min(maxZoom, rule::terrainZoom + rule::ringZoom[std::min(ring, 2)]);
        window.wants[size_t(i)] = {window.origin.offset(dx, dy), ring, zoom};
    }
    return window;
}
bool needsImagery(int have, Style haveStyle, int want, Style style) {
    return have < want || have > want + rule::keepSharper || haveStyle != style;
}
string url(Style style, Tile tile) {
    switch (style) {
    case Style::Photo:
        return rule::photoPrefix + tile.url() + rule::photoSuffix;
    case Style::Plateau:
        return rule::orthoPrefix + tile.url() + rule::orthoSuffix;
    case Style::None:
    case Style::Pattern:
        break;
    }
    return {};
}
int tilesAcross(int zoom) {
    return 1 << std::max(0, zoom - rule::terrainZoom);
}
vector<Tile> children(Tile chunk, int zoom) {
    const int n = tilesAcross(zoom);
    vector<Tile> tiles;
    tiles.reserve(size_t(n) * size_t(n));
    for (int j = 0; j < n; ++j)
        for (int i = 0; i < n; ++i)
            tiles.push_back({chunk.x * n + i, chunk.y * n + j, std::max(zoom, rule::terrainZoom)});
    return tiles;
}

Mapping mapping(Tile origin) {
    // The window's north edge, middle and south edge, in Mercator rows and in project()'s z.
    const double north = origin.y, middle = origin.y + span / 2., south = origin.y + span;
    const double zn = zOf(latOfRow(north)), zc = zOf(latOfRow(middle)), zs = zOf(latOfRow(south));
    // k across the window: its value at the middle and its slope between the edges. Why not a derivative
    // through project(): it rounds to float, and a small step's difference is all rounding.
    const double k0 = metresPerDegree(latOf(zc));
    const double k1 = (metresPerDegree(latOf(zs)) - metresPerDegree(latOf(zn))) / (zs - zn);
    const double westLon = double(origin.x) / double(1 << rule::terrainZoom) * 360 - 180;
    // y = a + b·d + c·d² through (zn − zc, 0), (0, span / 2), (zs − zc, span).
    const double a = span / 2., d1 = zn - zc, d2 = zs - zc;
    const double r1 = (0 - a) / d1, r2 = (span - a) / d2;
    const double c = (r2 - r1) / (d2 - d1), b = r1 - c * d1;
    return {{float(k0), float(k1), float(westLon - startLon), float(chunksPerDegree)},
            {float(zc), float(a), float(b), float(c)}};
}
std::array<float, 2> locate(const Mapping& m, Point p) {
    const float dz = p.z - m.v[0];
    return {(p.x / (m.u[0] + m.u[1] * dz) - m.u[2]) * m.u[3], m.v[1] + dz * (m.v[2] + m.v[3] * dz)};
}

Image compose(std::span<const Bytes> tiles, int n) {
    Image image;
    image.tiles = int(tiles.size());
    image.picture =
        tileMosaic(tiles, n, tileSide, {rule::backing[0], rule::backing[1], rule::backing[2]}, image.missing);
    return image;
}
vector<Picture> mipChain(Picture picture) {
    vector<Picture> levels;
    levels.push_back(std::move(picture));
    while (levels.back().width > 1 || levels.back().height > 1)
        levels.push_back(far::halved(levels.back()));
    return levels;
}
Picture pattern(Tile chunk, int zoom) {
    const int side = tileSide * tilesAcross(zoom);
    Picture picture{side, side, Bytes(size_t(side) * size_t(side) * 4)};
    const uint8_t parity = (chunk.x + chunk.y) % 2 ? 200 : 40;
    for (int y = 0; y < side; ++y)
        for (int x = 0; x < side; ++x) {
            auto* px = &picture.rgba[(size_t(y) * size_t(side) + size_t(x)) * 4];
            px[0] = uint8_t(x * 255 / (side - 1));
            px[1] = uint8_t(y * 255 / (side - 1));
            px[2] = parity;
            px[3] = 255;
        }
    return picture;
}

Result loadPattern(const Request& request) {
    const int n = tilesAcross(request.zoom);
    return {request, mipChain(pattern(request.chunk, request.zoom)), n * n, 0, nullptr};
}
Result load(Stream& stream, const Request& request) {
    const auto began = std::chrono::steady_clock::now();
    const bool fetches = request.style == Style::Photo || request.style == Style::Plateau;
    Result result{request, {}, 0, 0, nullptr};
    if (request.style == Style::Pattern)
        result = loadPattern(request);
    if (fetches) {
        const auto tiles = children(request.chunk, request.zoom);
        const auto bytes = stream.photos(request.style, tiles);
        auto image = compose(bytes, tilesAcross(request.zoom));
        result.tiles = image.tiles;
        result.missing = image.missing;
        if (image.missing < image.tiles)
            result.levels = mipChain(std::move(image.picture));
    }
    const Json where = {{"style", name(request.style)},
                        {"zoom", request.zoom},
                        {"x", request.chunk.x},
                        {"y", request.chunk.y},
                        {"durationUs", 0}};
    if (result.failed()) {
        auto values = where;
        values["reason"] = fetches ? "no_tiles" : "no_style";
        values["durationUs"] = since(began);
        log("imagery_failed", values);
        return result;
    }
    size_t held = 0;
    for (const auto& level : result.levels)
        held += level.rgba.size();
    auto values = where;
    values["tiles"] = result.tiles;
    values["missing"] = result.missing;
    values["bytes"] = held;
    values["durationUs"] = since(began);
    log("imagery_loaded", values);
    return result;
}

Layer::Slot* Layer::find(Tile chunk) {
    const int i = plan_.slot(chunk);
    const bool held = placed && i >= 0;
    return held ? &slots_[size_t(i)] : nullptr;
}
vector<Request> Layer::update(Point eye, Style style, int maxZoom, double now, bool ask) {
    const auto next = plan(eye, maxZoom);
    const bool moved = !placed || !(next.origin == plan_.origin);
    if (moved) {
        // The chunks still in the window keep what they hold, in their new slots; the rest are dropped.
        std::array<Slot, slots> kept{};
        for (int i = 0; i < slots; ++i) {
            const auto chunk = next.wants[size_t(i)].chunk;
            Slot* old = find(chunk);
            kept[size_t(i)] = old ? std::move(*old) : Slot{};
            kept[size_t(i)].chunk = chunk;
        }
        slots_ = std::move(kept);
        ++revision;
    }
    plan_ = next;
    placed = true;
    if (style != current) {
        current = style;
        ++revision;
    }
    const bool asksNothing = style == Style::None || !ask;
    if (asksNothing)
        return {};
    std::array<int, slots> order{};
    for (int i = 0; i < slots; ++i)
        order[size_t(i)] = i;
    std::stable_sort(order.begin(), order.end(),
                     [&](int a, int b) { return plan_.wants[size_t(a)].ring < plan_.wants[size_t(b)].ring; });
    // Why not reserve: the desktop comes here every frame, and once the photos are in nothing is asked for,
    // so reserving first would allocate and free on every such frame.
    vector<Request> requests;
    for (const int i : order) {
        auto& slot = slots_[size_t(i)];
        const auto& want = plan_.wants[size_t(i)];
        const Request request{want.chunk, want.zoom, style};
        const bool waiting = now < slot.waitUntil && request == slot.failed;
        if (slot.loading || waiting || !needsImagery(slot.zoom, slot.style, want.zoom, style))
            continue;
        slot.loading = true;
        requests.push_back(request);
    }
    return requests;
}
bool Layer::accept(Result result, double now) {
    Slot* slot = find(result.request.chunk);
    if (!slot)
        return false;
    slot->loading = false;
    const bool stale = result.request.style != current;
    if (stale)
        return false;
    if (result.failed()) {
        slot->failed = result.request;
        slot->waitUntil = now + retryAfter;
        return false;
    }
    slot->handle = result.handle ? std::move(result.handle)
                                 : Handle(std::make_shared<const vector<Picture>>(std::move(result.levels)));
    slot->zoom = result.request.zoom;
    slot->style = result.request.style;
    slot->tiles = result.tiles;
    slot->missing = result.missing;
    ++revision;
    return true;
}
void Layer::release(const Request& request) {
    if (Slot* slot = find(request.chunk))
        slot->loading = false;
}
Snapshot Layer::snapshot() const {
    Snapshot shot;
    shot.origin = plan_.origin;
    shot.revision = revision;
    if (current == Style::None)
        return shot;
    for (int i = 0; i < slots; ++i) {
        const auto& slot = slots_[size_t(i)];
        if (!slot.handle)
            continue;
        shot.handles[size_t(i)] = slot.handle;
        // Drawn until the new style's comes, but not counted: the counts say what of the style asked for
        // came, so a switch whose fetches all fail does not read as loaded.
        if (slot.style != current)
            continue;
        ++shot.chunks;
        shot.tiles += slot.tiles;
        shot.missing += slot.missing;
    }
    return shot;
}

Loader::Loader(Fetch fetch, Upload upload)
    : fetch(std::move(fetch)), upload(std::move(upload)),
      worker([this, origin = Trace::current()] { work(origin); }) {
}
Loader::~Loader() {
    stop();
    worker.join();
}
void Loader::stop() {
    {
        const std::scoped_lock held(lock);
        stopping = true;
        queue.clear();
    }
    wake.notify_all();
}
void Loader::submit(std::span<const Request> requests) {
    if (requests.empty())
        return;
    {
        const std::scoped_lock held(lock);
        queue.insert(queue.end(), requests.begin(), requests.end());
    }
    wake.notify_one();
}
void Loader::aim(Tile chunk) {
    const std::scoped_lock held(lock);
    centre = chunk;
}
vector<Request> Loader::drop(const std::function<bool(const Request&)>& keep) {
    const std::scoped_lock held(lock);
    vector<Request> dropped;
    std::erase_if(queue, [&](const Request& request) {
        const bool unwanted = !keep(request);
        if (unwanted)
            dropped.push_back(request);
        return unwanted;
    });
    return dropped;
}
vector<Result> Loader::take() {
    const std::scoped_lock held(lock);
    return std::exchange(done, {});
}
bool Loader::busy() const {
    const std::scoped_lock held(lock);
    return working || !queue.empty() || !done.empty();
}
void Loader::work(Trace origin) {
    for (;;) {
        Request next;
        {
            std::unique_lock held(lock);
            wake.wait(held, [&] { return stopping || !queue.empty(); });
            if (stopping)
                return;
            const auto rings = [&](const Request& r) {
                return std::max(std::abs(r.chunk.x - centre.x), std::abs(r.chunk.y - centre.y));
            };
            const auto nearest =
                std::min_element(queue.begin(), queue.end(),
                                 [&](const Request& a, const Request& b) { return rings(a) < rings(b); });
            next = *nearest;
            queue.erase(nearest);
            working = true;
        }
        const TraceSpan span("imagery", {}, origin);
        const auto began = std::chrono::steady_clock::now();
        Result result{next, {}, 0, 0, nullptr};
        try {
            result = fetch(next);
            if (!result.failed()) {
                const auto uploading = std::chrono::steady_clock::now();
                result.handle = upload(result.levels);
                result.uploadUs = since(uploading);
                // The texture holds them now: some 22 MB for a z18 chunk, not kept twice.
                result.levels = {};
            }
        } catch (const std::exception& e) {
            result = Result{next, {}, 0, 0, nullptr};
            const bool cancelled = [&] {
                const std::scoped_lock held(lock);
                return stopping;
            }();
            if (!cancelled)
                log("imagery_failed", {{"reason", e.what()},
                                       {"style", name(next.style)},
                                       {"zoom", next.zoom},
                                       {"x", next.chunk.x},
                                       {"y", next.chunk.y},
                                       {"durationUs", since(began)}});
        }
        const std::scoped_lock held(lock);
        working = false;
        if (!stopping)
            done.push_back(std::move(result));
    }
}

Feed::Feed(Layer& layer, Loader& loader, Show show) : layer(layer), loader(loader), show(std::move(show)) {
}
Snapshot Feed::advance(Point eye, Style style, bool fetching, int maxZoom, double now) {
    for (auto& result : loader.take()) {
        uploadUs += result.uploadUs;
        layer.accept(std::move(result), now);
    }
    // Before the drop: a request the drop gives back is released after this update, so its chunk is asked
    // for on the next frame. Why not drop first: the layer would still count the dropped chunks as loading
    // in this update and ask for nothing new until the next frame anyway.
    const auto requests = layer.update(eye, style, maxZoom, now, fetching);
    // One reference captured, not three: a lambda holding fetching, style and window (24 bytes) does not fit
    // libc++'s std::function small buffer, so every frame would allocate even with nothing queued.
    const struct {
        bool fetching;
        Style style;
        const Window& window;
    } wanted{fetching, style, layer.window()};
    const auto unwanted = loader.drop([&wanted](const Request& request) {
        return wanted.fetching && request.style == wanted.style && wanted.window.slot(request.chunk) >= 0;
    });
    for (const auto& request : unwanted)
        layer.release(request);
    loader.aim(layer.window().centre());
    const bool starts = !requests.empty() && !began;
    if (starts) {
        began = std::chrono::steady_clock::now();
        asked = 0;
        uploadUs = 0;
    }
    loader.submit(requests);
    asked += int(requests.size());
    auto shot = layer.snapshot();
    const bool changed = shot.revision != shown;
    if (changed) {
        shown = shot.revision;
        show(shot);
    }
    const bool settled = began && !loader.busy();
    if (!settled)
        return shot;
    log("ground_streamed", {{"style", name(style)},
                            {"chunks", shot.chunks},
                            {"tiles", shot.tiles},
                            {"missing", shot.missing},
                            {"asked", asked},
                            {"uploadUs", uploadUs},
                            {"durationUs", since(*began)}});
    began.reset();
    return shot;
}
} // namespace tokyo::ground
