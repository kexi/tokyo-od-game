#include "Data.hpp"
#include "Fetch.hpp"
#include "StreetRules.hpp"
#include "Tiles.hpp"
#include "Tileset.hpp"
#include "WebRoads.hpp"
#include <atomic>
#include <chrono>
#include <map>
#include <thread>
#include <unordered_set>

namespace tokyo {
namespace {
constexpr auto gsi = "https://cyberjapandata.gsi.go.jp/xyz/";
constexpr auto plateau = "https://assets.cms.plateau.reearth.io/assets/";
using tileset::combined;
using tileset::gapToTile;
using tileset::identity;
using tileset::link;
using tileset::regionBox;
using tileset::Transform;
template <class T> class Memory {
    struct Entry {
        std::shared_ptr<const T> data;
        uint64_t age;
    };
    std::map<string, Entry> items;
    std::mutex mutex;
    uint64_t age = 0;
    size_t limit;

  public:
    explicit Memory(size_t n) : limit(n) {}
    template <class F> std::shared_ptr<const T> get(const string& key, F loader) {
        {
            std::lock_guard guard(mutex);
            auto it = items.find(key);
            if (it != items.end()) {
                it->second.age = ++age;
                return it->second.data;
            }
        }
        auto data = std::make_shared<T>(loader());
        std::lock_guard guard(mutex);
        items[key] = {data, ++age};
        if (items.size() > limit) {
            auto old = std::min_element(items.begin(), items.end(),
                                        [](auto& a, auto& b) { return a.second.age < b.second.age; });
            items.erase(old);
        }
        return data;
    }
};
struct File {
    float distance;
    string url;
    Transform matrix = identity;
};
// How near a municipality or a prefecture's gate the car must be for its buildings (m).
constexpr float buildingReach = 1420;
// One prefecture's PLATEAU LOD1 root, as the Web's joined root lists it (public/data/plateau/
// tileset.json, config.ts PLATEAU_SOURCES): Tokyo always, the others only near one of their
// municipalities (the root's `extras.gate`, the Web's GatedSphereRegion).
struct Prefecture {
    string url;
    vector<Box> gates;
    bool gated = false;
};
vector<Prefecture> prefectures(const fs::path& file) {
    vector<Prefecture> out;
    const auto root = readJson(file);
    for (const auto& child : arrayOf(root.at("root"), "children")) {
        Prefecture p{link(child), {}, false};
        if (!p.url.ends_with(".json"))
            continue;
        if (child.contains("extras") && child.at("extras").contains("gate")) {
            p.gated = true;
            for (const auto& region : child.at("extras").at("gate"))
                if (region.size() >= 4)
                    p.gates.push_back(regionBox(region));
        }
        out.push_back(std::move(p));
    }
    if (out.empty())
        throw std::runtime_error("No PLATEAU prefecture in data/plateau/tileset.json");
    return out;
}
void leaves(const Json& node, const string& base, Point p, Transform parent, vector<File>& out,
            int depth = 0) {
    const auto dist = gapToTile(node, p);
    if (dist > buildingReach || depth > 32)
        return;
    const auto transform = combined(parent, node);
    const auto& children = arrayOf(node, "children");
    const auto uri = link(node);
    const bool additive = node.value("refine", "") == "ADD";
    if (children.empty() || additive) {
        const auto url = uri.starts_with("https://") ? uri : base + uri;
        const bool model = uri.ends_with(".b3dm") || uri.ends_with(".glb");
        if (model && url.starts_with(plateau))
            out.push_back({dist, url, transform});
    }
    for (const auto& child : children)
        leaves(child, base, p, transform, out, depth + 1);
}

using Job = std::function<void()>;
void process(const vector<Job>& jobs, const std::atomic_bool& stop, arrival::Progress* progress,
             size_t lanes = 5) {
    std::atomic<size_t> next = 0;
    auto worker = [&, origin = Trace::current()]() {
        const TraceSpan span("tiles", {}, origin);
        while (!stop) {
            const size_t i = next.fetch_add(1);
            if (i >= jobs.size())
                return;
            try {
                jobs[i]();
            } catch (const std::exception& e) {
                if (!stop)
                    log("tile_skipped", {{"reason", e.what()}});
            }
            // A tile that failed is done too: nothing more will come of it.
            if (progress)
                progress->finish();
        }
    };
    vector<std::thread> threads;
    for (size_t i = 1; i < std::min(lanes, jobs.size()); ++i)
        threads.emplace_back(worker);
    worker();
    for (auto& t : threads)
        t.join();
}
} // namespace

struct Stream::Cache {
    const Catalog& catalog;
    Fetch fetch;
    std::atomic<bool>& missing = fetch.missing;
    std::atomic<bool>& stop = fetch.stop;
    Memory<Json> indexes{24};
    Memory<Block> blocks{110};
    Memory<DEM> terrain{32};
    Memory<vector<Building>> buildings{52};
    std::map<string, string> streets;
    vector<Prefecture> roots;
    // The joined root's geometric error and refinement: the far skyline's walk answers to them
    // (far::planSkyline).
    float joinedError;
    bool joinedAdds;
    Geoid geoid;
    // The far ground's own: a tile of it a recording lacks must not mark the survey incomplete, and its
    // ring is held apart from the survey's memories. `farGate` has one fetch at a time; `farHeld` and the
    // ring a replay was found without are read while one runs.
    Fetch farFetch;
    std::mutex farGate, farMutex;
    std::shared_ptr<const far::FarGround> farHeld;
    std::optional<Tile> farUnrecorded;
    // The far skyline's: a fetch, the municipalities' trees pruned to their coarse levels (the town's
    // `indexes` keeps them whole), the tiles by bytes, and where a recording was found without it. One
    // gathering at a time (`skylineGate`); `skylineHeld` is read while one runs.
    Fetch skylineFetch;
    Memory<Json> coarse{96};
    far::SkylineCache skylineTiles;
    std::mutex skylineGate, skylineMutex;
    std::shared_ptr<const far::FarSkyline> skylineHeld;
    std::optional<Point> skylineUnrecorded;
    // The aerial photo's: a fetch whose missing tiles mark nothing, and the tiles' compressed bytes by
    // address (some 30 KB each). Why not on disk: the Web neither bundles nor redistributes GSI's tiles
    // (credits.gsi), and the game keeps what it fetched in RAM.
    Fetch photoFetch;
    Memory<Bytes> photoBytes{1024};
    // The web's streets, by the middle z16 tile: they are the same for every centre in it and
    // at every hour. `roadBytes` keeps the GSI and PLATEAU road tiles as they came, which the script reads
    // for itself, so none is fetched twice. `laying`: the runs under way or done, a failed one until the
    // next survey asks again.
    using Laid = std::shared_ptr<const web::Network>;
    std::unique_ptr<web::Engine> webEngine;
    Fetch webFetch;
    Memory<Bytes> roadBytes{160};
    std::mutex webMutex;
    std::map<string, std::shared_future<Laid>> laying;
    vector<string> laidOrder;
    Cache(const Catalog& source, fs::path folder, bool readOnly)
        : catalog(source), fetch(folder, readOnly),
          roots(prefectures(catalog.root / "data/plateau/tileset.json")),
          joinedError(readJson(catalog.root / "data/plateau/tileset.json")
                          .at("root")
                          .value("geometricError", std::numeric_limits<float>::infinity())),
          joinedAdds(readJson(catalog.root / "data/plateau/tileset.json").at("root").value("refine", "") ==
                     "ADD"),
          geoid(Geoid::read(catalog.root / "data/geoid.json")), farFetch(folder, readOnly),
          skylineFetch(folder, readOnly), photoFetch(folder, readOnly),
          webFetch(std::move(folder), readOnly) {
        auto areas = readJson(catalog.root / "data/areas.json");
        std::ifstream file(catalog.root / "pavements.txt");
        for (const auto& ward : areas.at("wards")) {
            string path;
            if (!std::getline(file, path))
                break;
            streets[ward.get<string>()] = path;
        }
    }
    ~Cache() {
        // The runs read the catalog and this cache's tiles.
        for (const auto& [key, run] : laying)
            run.wait();
    }
    Cache(const Cache&) = delete;
    Cache& operator=(const Cache&) = delete;
    Bytes download(const string& url) {
        const bool isRoadTile = web::enabled() && (url.ends_with(".pbf") || url.ends_with(".mvt"));
        return isRoadTile ? *roadBytes.get(url, [&] { return fetch.get(url); }) : fetch.get(url);
    }
    // Starts the web's streets of the tile unless they are under way or done. Never throws: a survey does
    // without them.
    std::shared_future<Laid> layWeb(Tile middle) {
        const std::lock_guard guard(webMutex);
        const auto key = middle.key();
        const auto known = laying.find(key);
        if (known != laying.end()) {
            const bool isDone = known->second.wait_for(std::chrono::seconds(0)) == std::future_status::ready;
            if (!isDone || known->second.get())
                return known->second;
            laying.erase(known);
            std::erase(laidOrder, key);
        }
        try {
            if (!webEngine)
                webEngine = std::make_unique<web::Engine>(catalog);
            const auto run =
                web::launch([this, middle, origin = Trace::current()] { return webStreets(middle, origin); });
            laying[key] = run;
            laidOrder.push_back(key);
            // A drive crosses a tile every few hundred metres, and one kept is a few megabytes.
            constexpr size_t keptTiles = 6;
            for (size_t i = 0; laidOrder.size() > keptTiles && i < laidOrder.size();) {
                const auto old = laying.find(laidOrder[i]);
                const bool isDone =
                    old->second.wait_for(std::chrono::seconds(0)) == std::future_status::ready;
                if (!isDone) {
                    ++i;
                    continue;
                }
                laying.erase(old);
                laidOrder.erase(laidOrder.begin() + long(i));
            }
            return run;
        } catch (const std::exception& e) {
            log("web_roads_failed", {{"tile", middle.url()}, {"reason", e.what()}});
            return {};
        }
    }
    Laid webStreets(Tile middle, Trace origin) noexcept {
        const TraceSpan span("web_roads", {}, origin);
        try {
            vector<web::Engine::Source> sources;
            vector<string> urls;
            for (const auto tile : web::tilesRound(middle)) {
                sources.push_back({tile, 0, nullptr});
                urls.push_back(string(gsi) + "experimental_bvmap/" + tile.url() + ".pbf");
            }
            for (const auto& w : webEngine->wanted(middle)) {
                sources.push_back({w.tile, w.lod, nullptr});
                urls.push_back(plateau + w.path);
            }
            std::atomic<int> absent = 0;
            vector<Job> jobs;
            jobs.reserve(sources.size());
            for (size_t i = 0; i < sources.size(); ++i)
                jobs.push_back([&, i] {
                    auto& source = sources[i];
                    const bool isStreets = source.lod == 0;
                    // Its own fetch: a PLATEAU tile a recording lacks must not mark the survey incomplete.
                    const bool unrecorded = webFetch.readOnly && !fs::exists(webFetch.snapshot(urls[i]));
                    if (!unrecorded)
                        try {
                            source.bytes = roadBytes.get(urls[i], [&] { return webFetch.get(urls[i]); });
                        } catch (const std::exception&) {
                        }
                    if (!source.bytes && !isStreets) {
                        ++absent;
                        source.bytes = std::make_shared<Bytes>();
                    }
                });
            process(jobs, stop, nullptr);
            if (stop)
                throw std::runtime_error("cancelled");
            for (const auto& s : sources)
                if (!s.bytes)
                    throw std::runtime_error("missing GSI tile " + s.tile.url());
            if (absent)
                log("web_roads_tiles_absent", {{"tile", middle.url()}, {"tilesSkipped", absent.load()}});
            return webEngine->run(middle, sources);
        } catch (const std::exception& e) {
            log("web_roads_failed", {{"tile", middle.url()}, {"reason", e.what()}});
            return nullptr;
        }
    }
    // The streets once they are in, or none after the time a survey waits for them. A late run is used by
    // the next survey round there.
    Laid awaitWeb(const std::shared_future<Laid>& run, Tile middle) {
        if (!run.valid())
            return nullptr;
        // A replay waits longer, so what it lays does not hang on the machine's load.
        const auto* asked = std::getenv("TOKYO_WEB_ROADS_TIMEOUT_MS");
        const auto limit = std::chrono::milliseconds(asked            ? std::atoi(asked)
                                                     : fetch.readOnly ? 120'000
                                                                      : 12'000);
        const auto began = std::chrono::steady_clock::now();
        const bool isIn = run.wait_for(limit) == std::future_status::ready;
        const auto waited =
            std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
                .count();
        if (!isIn) {
            log("web_roads_failed", {{"tile", middle.url()}, {"reason", "timeout"}});
            return nullptr;
        }
        log("web_roads_waited", {{"tile", middle.url()}, {"durationUs", waited}});
        return run.get();
    }
    vector<File> nearby(Point p) {
        vector<File> wards, files;
        for (const auto& prefecture : this->roots) {
            const bool isNear = !prefecture.gated ||
                                std::any_of(prefecture.gates.begin(), prefecture.gates.end(),
                                            [&](const Box& gate) { return gate.gap(p) < buildingReach; });
            if (!isNear)
                continue;
            // A replay recorded before the Mac read the other prefectures has no root of theirs: they
            // are left out there, as the pole ring's unsaved tiles are, so such a recording still loads.
            const bool unsaved =
                prefecture.gated && fetch.readOnly && !fs::exists(fetch.snapshot(prefecture.url));
            if (unsaved)
                continue;
            try {
                const auto root =
                    indexes.get(prefecture.url, [&] { return Json::parse(download(prefecture.url)); });
                for (const auto& ward : root->at("root").at("children")) {
                    const auto gap = gapToTile(ward, p);
                    auto path = link(ward);
                    if (gap < buildingReach && path.starts_with(plateau) && path.ends_with(".json"))
                        wards.push_back({gap, path});
                }
            } catch (const std::exception& e) {
                // Why Tokyo's failure still ends the load: it was the only root before, and its
                // failure has always meant plateau_failed for the whole survey.
                if (!prefecture.gated)
                    throw;
                log("ward_failed", {{"reason", e.what()}});
            }
        }
        auto byDistance = [](const File& a, const File& b) {
            return std::tie(a.distance, a.url) < std::tie(b.distance, b.url);
        };
        std::sort(wards.begin(), wards.end(), byDistance);
        for (const auto& root : wards) {
            if (stop)
                break;
            try {
                auto ward = indexes.get(root.url, [&] { return Json::parse(download(root.url)); });
                const auto base = root.url.substr(0, root.url.rfind('/') + 1);
                leaves(ward->at("root"), base, p, identity, files);
            } catch (const std::exception& e) {
                log("ward_failed", {{"reason", e.what()}});
            }
        }
        std::sort(files.begin(), files.end(), byDistance);
        if (files.size() > 24)
            files.resize(24);
        return files;
    }
};
Stream::Stream(const Catalog& catalog, fs::path replayFolder, bool readOnly)
    : cache(std::make_unique<Cache>(catalog, std::move(replayFolder), readOnly)) {
}
Stream::~Stream() = default;
void Stream::prepareStreets(Point center) {
    const bool lays = web::enabled() && !cache->stop;
    if (lays)
        cache->layWeb(Tile::at(center));
}
void Stream::cancel() {
    cache->stop = true;
    cache->farFetch.stop = true;
    cache->skylineFetch.stop = true;
    cache->photoFetch.stop = true;
    cache->webFetch.stop = true;
}

namespace {
// The photo's requests at once, on top of the survey's five. Why not more: a chunk under the car is 64 tiles
// of z18, and the GSI and PLATEAU's servers are asked for them while a town may be loading.
constexpr size_t photoLanes = 4;
} // namespace
vector<Bytes> Stream::photos(ground::Style style, std::span<const Tile> tiles) {
    auto& c = *cache;
    auto& fetch = c.photoFetch;
    vector<Bytes> out(tiles.size());
    vector<Job> jobs;
    jobs.reserve(tiles.size());
    for (size_t i = 0; i < tiles.size(); ++i)
        jobs.push_back([&, i] {
            const auto address = ground::url(style, tiles[i]);
            // A recording without the tile has none, as a 404. Why not let the fetch throw: it would count
            // as a missing tile of the recording.
            const bool unrecorded = fetch.readOnly && !fs::exists(fetch.snapshot(address));
            if (address.empty() || unrecorded)
                return;
            try {
                // A 404 or 403 comes back as no bytes and is kept; a time-out or an HTTP error throws out of
                // the loader, so it is not kept and a later request tries again.
                out[i] = *c.photoBytes.get(address, [&] { return fetch.get(address); });
            } catch (const std::exception&) {
                // None: the chunk's backing shows there (terrain.ts loadImagery catches each tile alike).
            }
        });
    process(jobs, fetch.stop, nullptr, photoLanes);
    if (fetch.stop)
        throw std::runtime_error("cancelled");
    return out;
}

namespace {
struct FarTiles {
    vector<Tile> tiles;
    vector<vector<float>> heights;
    const vector<float>* find(Tile tile) const {
        const auto it = std::find(tiles.begin(), tiles.end(), tile);
        const auto i = size_t(it - tiles.begin());
        return it == tiles.end() || heights[i].empty() ? nullptr : &heights[i];
    }
};
string farUrl(const char* layer, Tile tile, const char* type) {
    return layer + tile.url() + type;
}
} // namespace
std::shared_ptr<const far::FarGround> Stream::farHeld(Point center) const {
    auto& c = *cache;
    const auto middle = Tile::at(center, rules::far::GROUND_ZOOM);
    const std::lock_guard guard(c.farMutex);
    if (!c.farHeld)
        return nullptr;
    const auto held = c.farHeld->middle;
    // A tile off the middle the ring still reaches a tile's width (16 km) every way. Why not the ring's
    // edge tiles too: the world's end would come into sight there.
    const bool covers = std::abs(held.x - middle.x) <= 1 && std::abs(held.y - middle.y) <= 1;
    return covers ? c.farHeld : nullptr;
}
bool Stream::farCurrent(Point center) const {
    const std::lock_guard guard(cache->farMutex);
    return cache->farHeld && cache->farHeld->serves(center);
}
std::shared_ptr<const far::FarGround> Stream::far(Point center) {
    namespace rule = rules::far;
    auto& c = *cache;
    const auto middle = Tile::at(center, rule::GROUND_ZOOM);
    const std::lock_guard one(c.farGate);
    {
        const std::lock_guard guard(c.farMutex);
        // The same margin as farCurrent's: the API's captures and the desktop keep a ring alike.
        const bool held = c.farHeld && c.farHeld->serves(center);
        if (held)
            return c.farHeld;
    }
    if (c.farUnrecorded == middle)
        return nullptr;
    const auto began = std::chrono::steady_clock::now();
    const auto since = [&] {
        return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    };
    auto& fetch = c.farFetch;
    const auto photoTiles = far::photoTiles(middle);
    FarTiles dem{far::heightTiles(middle), {}};
    dem.heights.resize(dem.tiles.size());
    vector<Picture> photos(photoTiles.size());
    if (fetch.readOnly) {
        const auto lost = std::count_if(photoTiles.begin(), photoTiles.end(), [&](Tile tile) {
            return !fs::exists(fetch.snapshot(farUrl(rule::DEM_URL, tile, rule::DEM_TYPE)));
        });
        if (lost) {
            // Once a ring: every capture of a recording made before the far ground would say it again.
            c.farUnrecorded = middle;
            log("far_ground_skipped",
                {{"reason", "not_recorded"}, {"tilesFailed", lost}, {"durationUs", since()}});
            return nullptr;
        }
    }
    // A height tile of the ring that fails ends the fetch: the ground is drawn whole or not at all, and
    // offline every one of them would wait for its time-out.
    std::atomic<int> failed = 0, photosFailed = 0;
    vector<Job> jobs;
    jobs.reserve(dem.tiles.size() + photoTiles.size());
    for (size_t i = 0; i < dem.tiles.size(); ++i)
        jobs.push_back([&, i] {
            if (failed)
                return;
            const auto tile = dem.tiles[i];
            const bool own = std::find(photoTiles.begin(), photoTiles.end(), tile) != photoTiles.end();
            try {
                dem.heights[i] = decodeFarTerrain(fetch.get(farUrl(rule::DEM_URL, tile, rule::DEM_TYPE)));
            } catch (const std::exception&) {
                failed += own ? 1 : 0;
            }
        });
    for (size_t i = 0; i < photoTiles.size(); ++i)
        jobs.push_back([&, i] {
            if (failed)
                return;
            try {
                const auto bytes = fetch.get(farUrl(rule::PHOTO_URL, photoTiles[i], rule::PHOTO_TYPE));
                if (!bytes.empty())
                    photos[i] = decodeImage(bytes);
            } catch (const std::exception&) {
                ++photosFailed;
            }
        });
    // The Web's tiles at once. Why not the survey's five: a ring fetched while a town loads would ask the
    // GSI for ten at a time, and the ring is never waited for.
    process(jobs, fetch.stop, nullptr, size_t(rule::GROUND_LOADS));
    if (fetch.stop)
        return nullptr;
    const auto photoOf = [&](Tile tile) {
        const auto it = std::find(photoTiles.begin(), photoTiles.end(), tile);
        return std::move(photos[size_t(it - photoTiles.begin())]);
    };
    const auto ground = far::buildFarGround(middle, [&](Tile tile) { return dem.find(tile); }, photoOf);
    if (!ground) {
        log("far_ground_skipped",
            {{"reason", "fetch_failed"}, {"tilesFailed", failed.load()}, {"durationUs", since()}});
        return nullptr;
    }
    log("far_ground_ready", {{"tiles", ground->tiles()},
                             {"triangles", ground->triangles()},
                             {"bytes", ground->bytes()},
                             {"photosFailed", photosFailed.load()},
                             {"durationUs", since()}});
    const std::lock_guard guard(c.farMutex);
    c.farHeld = ground;
    return ground;
}

namespace {
// How far from where it was gathered a skyline is still good enough for a town loading meanwhile: its tiles
// reach SKYLINE_RADIUS, and a few kilometres off it lacks only the finer levels round the new place.
constexpr float SKYLINE_HELD_M = 4000;
} // namespace
std::shared_ptr<const far::FarSkyline> Stream::skylineHeld(Point center) const {
    const std::lock_guard guard(cache->skylineMutex);
    const auto& held = cache->skylineHeld;
    const bool near = held && distance(held->centre, center) <= SKYLINE_HELD_M;
    return near ? held : nullptr;
}
bool Stream::skylineCurrent(Point center) const {
    const auto& c = *cache;
    const std::lock_guard guard(cache->skylineMutex);
    const bool unrecorded =
        c.skylineUnrecorded && distance(*c.skylineUnrecorded, center) <= far::FarSkyline::STAY_M;
    return unrecorded || (c.skylineHeld && c.skylineHeld->serves(center));
}
std::shared_ptr<const far::FarSkyline> Stream::skyline(Point center) {
    auto& c = *cache;
    const std::lock_guard one(c.skylineGate);
    {
        const std::lock_guard guard(c.skylineMutex);
        const bool held = c.skylineHeld && c.skylineHeld->serves(center);
        if (held)
            return c.skylineHeld;
        const bool unrecorded =
            c.skylineUnrecorded && distance(*c.skylineUnrecorded, center) <= far::FarSkyline::STAY_M;
        if (unrecorded)
            return nullptr;
    }
    const auto began = std::chrono::steady_clock::now();
    const auto since = [&] {
        return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    };
    auto& fetch = c.skylineFetch;
    const auto recorded = [&](const string& url) {
        return !fetch.readOnly || fs::exists(fetch.snapshot(url));
    };
    // The prefectures the town reads (Cache::nearby): Tokyo always, another near one of its gates.
    vector<string> roots;
    for (const auto& prefecture : c.roots) {
        const bool isNear = !prefecture.gated ||
                            std::any_of(prefecture.gates.begin(), prefecture.gates.end(),
                                        [&](const Box& gate) { return gate.gap(center) < buildingReach; });
        const bool unsaved = prefecture.gated && !recorded(prefecture.url);
        if (isNear && !unsaved)
            roots.push_back(prefecture.url);
    }
    const auto tree = [&](const string& url) -> std::shared_ptr<const Json> {
        // The prefectures' roots, and the municipalities' tilesets the town would read (Cache::nearby).
        const bool known =
            url.starts_with(plateau) || std::find(roots.begin(), roots.end(), url) != roots.end();
        if (!known || !recorded(url) || fetch.stop)
            return nullptr;
        try {
            return c.coarse.get(url, [&] {
                auto json = Json::parse(fetch.get(url));
                far::pruneTree(json.at("root"));
                return json;
            });
        } catch (const std::exception& e) {
            log("ward_failed", {{"reason", e.what()}});
            return nullptr;
        }
    };
    const auto plan = far::planSkyline(center, roots, tree, c.joinedError, c.joinedAdds);
    const bool unrecorded = fetch.readOnly && (plan.wardsMissing > 0 || plan.rootsMissing > 0);
    if (unrecorded) {
        // Once a place: every capture of a recording made before the far skyline would say it again.
        const std::lock_guard guard(c.skylineMutex);
        c.skylineUnrecorded = center;
        log("far_skyline_skipped", {{"reason", "not_recorded"},
                                    {"wards", plan.wards},
                                    {"wardsSkipped", plan.wardsMissing + plan.rootsMissing},
                                    {"tilesSkipped", 0},
                                    {"durationUs", since()}});
        return nullptr;
    }
    vector<std::shared_ptr<const far::SkylineTile>> tiles(plan.files.size());
    std::atomic<int> skipped = 0;
    vector<Job> jobs;
    jobs.reserve(plan.files.size());
    const auto cut = [&](Point p) { return landmarkSite(c.catalog, p, 12); };
    for (size_t i = 0; i < plan.files.size(); ++i)
        jobs.push_back([&, i] {
            const auto& file = plan.files[i];
            tiles[i] = c.skylineTiles.find(file.url);
            if (tiles[i])
                return;
            // A tile the recording lacks is passed over and counted: the rest still stands.
            if (!recorded(file.url)) {
                ++skipped;
                return;
            }
            try {
                const auto buildings = decodePlateau(fetch.get(file.url), file.matrix, c.geoid);
                auto tile =
                    std::make_shared<const far::SkylineTile>(far::skylineTile(file.url, buildings, cut));
                c.skylineTiles.put(tile);
                tiles[i] = std::move(tile);
            } catch (const std::exception&) {
                ++skipped;
            }
        });
    // The far ground's requests at once (MAX_CONCURRENT_LOADS). Why not the survey's five: a town loading
    // meanwhile (a recentring every 240 m) would ask the same servers for ten, and the skyline is never
    // waited for.
    process(jobs, fetch.stop, nullptr, size_t(rules::far::GROUND_LOADS));
    if (fetch.stop)
        return nullptr;
    std::erase_if(tiles, [](const auto& tile) { return !tile || tile->buildings.empty(); });
    if (tiles.empty()) {
        log("far_skyline_skipped", {{"reason", plan.files.empty() ? "no_tiles" : "fetch_failed"},
                                    {"wards", plan.wards},
                                    {"wardsSkipped", plan.wardsMissing + plan.rootsMissing},
                                    {"tilesSkipped", skipped.load()},
                                    {"durationUs", since()}});
        return nullptr;
    }
    auto skyline = std::make_shared<far::FarSkyline>();
    skyline->centre = center;
    skyline->tiles = std::move(tiles);
    skyline->skipped = skipped;
    log("far_skyline_ready", {{"tiles", skyline->tiles.size()},
                              {"buildings", skyline->buildings()},
                              {"triangles", skyline->triangles()},
                              {"bytes", skyline->bytes()},
                              {"cacheBytes", c.skylineTiles.bytes()},
                              {"wards", plan.wards},
                              {"wardsSkipped", plan.wardsMissing + plan.rootsMissing},
                              {"tilesSkipped", skyline->skipped},
                              {"durationUs", since()}});
    const std::lock_guard guard(c.skylineMutex);
    c.skylineHeld = skyline;
    return skyline;
}

vector<Tile> outerRoadTiles(Point center) {
    const auto middle = Tile::at(center);
    vector<Tile> tiles;
    for (int y = -3; y <= 3; ++y)
        for (int x = -3; x <= 3; ++x) {
            const bool inner = std::abs(x) <= 1 && std::abs(y) <= 1;
            if (inner)
                continue;
            const auto tile = middle.offset(x, y);
            Box bounds;
            bounds.add(tile.point());
            bounds.add(tile.point(1, 1));
            const bool nearby = bounds.gap(center) <= roadHorizon;
            if (nearby)
                tiles.push_back(tile);
        }
    return tiles;
}

Survey Stream::load(Point center, bool buildings, arrival::Progress* progress) {
    Survey out;
    vector<Job> jobs;
    auto& c = *cache;
    c.missing = false;
    auto addBlock = [&](Tile tile, string url) {
        const size_t i = out.blocks.size();
        out.blocks.emplace_back();
        jobs.push_back([&, i, tile, url] {
            out.blocks[i] = c.blocks.get(url, [&] {
                auto data = c.download(url);
                return decodeVectorTile(tile, data);
            });
        });
    };
    for (int k = 0; k < 9; ++k) {
        const int x = k % 3 - 1, y = k / 3 - 1;
        const auto small = Tile::at(center).offset(x, y);
        addBlock(small, string(gsi) + "experimental_bvmap/" + small.url() + ".pbf");
        const auto big = Tile::at(center, 15).offset(x, y);
        out.terrain.emplace_back();
        jobs.push_back([&, k, big] {
            out.terrain[k] = c.terrain.get(big.key(), [&] {
                return decodeTerrain(big, c.download(string(gsi) + "dem5a_png/" + big.url() + ".png"));
            });
        });
    }
    // Keep the transition between road surveys outside the next recentering
    // boundary. Only the inner nine tiles need the detailed sidewalk polygons.
    const auto middle = Tile::at(center);
    for (const auto& tile : outerRoadTiles(center))
        addBlock(tile, string(gsi) + "experimental_bvmap/" + tile.url() + ".pbf");
    if (progress)
        progress->begin(arrival::Stage::Roads, int(jobs.size()));
    process(jobs, c.stop, progress);
    std::erase(out.terrain, nullptr);
    std::erase_if(out.blocks, [](const auto& ptr) { return !ptr || ptr->features.empty(); });
    jobs.clear();
    // Beside the town's buildings, which take about as long.
    std::shared_future<Cache::Laid> webStreets;
    const bool wantsWeb = web::enabled() && !c.stop && !out.blocks.empty();
    if (wantsWeb)
        webStreets = c.layWeb(middle);
    if (buildings && !c.stop && !out.blocks.empty()) {
        vector<File> files;
        // The wards' indexes come first, uncounted: how many buildings there are is not known yet.
        if (progress)
            progress->begin(arrival::Stage::Town);
        try {
            files = c.nearby(center);
        } catch (const std::exception& e) {
            log("plateau_failed", {{"reason", e.what()}});
        }
        for (const auto& file : files) {
            const size_t i = out.models.size();
            out.models.emplace_back();
            jobs.push_back([&, i, file] {
                out.models[i] = c.buildings.get(
                    file.url, [&] { return decodePlateau(c.download(file.url), file.matrix, c.geoid); });
            });
        }
        const size_t firstRoad = out.blocks.size();
        vector<std::shared_ptr<const Block>> ring;
        vector<Job> ringJobs;
        for (const auto& block : vector(out.blocks)) {
            const auto t = block->tile;
            const int reach = std::max(std::abs(t.x - middle.x), std::abs(t.y - middle.y));
            if (reach > 2)
                continue;
            std::set<string> wards;
            for (float x : {.12f, .5f, .88f})
                for (float y : {.12f, .5f, .88f}) {
                    const auto town = c.catalog.town(t.point(x, y));
                    if (town && c.streets.contains(town->ward))
                        wards.insert(town->ward);
                }
            for (const auto& ward : wards) {
                const auto url = string(plateau) + c.streets.at(ward) + "/" + t.url() + ".mvt";
                if (reach <= 1) {
                    addBlock(t, url);
                    continue;
                }
                // The ring the poles alone read. Why not mark a snapshot recorded before it incomplete:
                // every QA recipe's saved tiles would stop loading; without it the outer poles stand
                // where the City's own surfaces put them, as before (knowledge/utility-poles.md).
                const bool unsaved = c.fetch.readOnly && !fs::exists(c.fetch.snapshot(url));
                if (unsaved)
                    continue;
                const size_t i = ring.size();
                ring.emplace_back();
                ringJobs.push_back([&, i, t, url] {
                    ring[i] = c.blocks.get(url, [&] { return decodeVectorTile(t, c.download(url)); });
                });
            }
        }
        for (auto& job : ringJobs)
            jobs.push_back(std::move(job));
        if (progress)
            progress->begin(arrival::Stage::Town, int(jobs.size()));
        process(jobs, c.stop, progress);
        for (size_t i = firstRoad; i < out.blocks.size(); ++i)
            if (out.blocks[i] && !out.blocks[i]->features.empty())
                out.poleRoads.push_back(out.blocks[i]);
        for (const auto& block : ring)
            if (block && !block->features.empty())
                out.poleRoads.push_back(block);
        std::erase(out.models, nullptr);
        std::erase_if(out.blocks, [](const auto& ptr) { return !ptr || ptr->features.empty(); });
    }
    if (wantsWeb)
        out.web = c.awaitWeb(webStreets, middle);
    if (c.missing)
        throw std::runtime_error("Incomplete --tiles snapshot. Record with --live --tiles first.");
    log("survey_loaded", {{"vectors", out.blocks.size()},
                          {"poleRoads", out.poleRoads.size()},
                          {"dem", out.terrain.size()},
                          {"models", out.models.size()},
                          {"buildings", out.buildingCount()}});
    return out;
}

Live Stream::live(int tideYear) {
    Live out;
    // First and on its own: a failed table must neither stop the weather and the buses nor be
    // retried every 90 s, so whatever happens the year comes back with the answer.
    if (tideYear) {
        out.tideYear = tideYear;
        string reason;
        try {
            const auto bytes = cache->download(tide::tableUrl(tideYear));
            auto read =
                tide::readTable({reinterpret_cast<const char*>(bytes.data()), bytes.size()}, tideYear);
            if (auto* table = std::get_if<tide::Table>(&read))
                out.tide = std::move(*table);
            else
                reason = std::get<string>(read);
        } catch (const std::exception& e) {
            reason = e.what();
        }
        if (out.tide)
            log("tide_table_loaded", {{"year", tideYear}, {"hours", out.tide->hourly.size()}});
        else
            log("tide_table_failed", {{"year", tideYear}, {"reason", reason}});
    }
    try {
        const auto data = cache->download(rules::latestTime);
        string stamp;
        for (auto c : data)
            if (c >= '0' && c <= '9' && stamp.size() < 14)
                stamp.push_back(char(c));
        if (stamp.size() != 14)
            throw std::runtime_error("AMeDAS observation time not available");
        const auto map = cache->download(rules::weatherMap + stamp + ".json");
        if (map.empty())
            throw std::runtime_error("AMeDAS observation map not available at " + stamp);
        {
            const auto observations = Json::parse(map);
            const auto& station = observations.at(rules::tokyoStation);
            auto value = [&](const char* name) {
                const auto& a = arrayOf(station, name);
                return !a.empty() && a[0].is_number() ? a[0].get<float>() : 0.f;
            };
            out.weather = {value("precipitation10m"), value("temp"), value("wind"), true};
        }
    } catch (const std::exception& e) {
        log("amedas_failed", {{"reason", e.what()}});
    }
    try {
        const auto bus = Json::parse(cache->download(rules::toeiBus));
        const auto& stops = cache->catalog.busStops;
        for (const auto& item : bus) {
            auto lookup = [&](const char* key) -> std::optional<Point> {
                if (!item.contains(key) || !item.at(key).is_string())
                    return {};
                auto name = item.at(key).get<string>();
                const auto end = name.rfind('.');
                if (end == string::npos || end == 0)
                    return {};
                const auto begin = name.rfind('.', end - 1);
                if (begin == string::npos)
                    return {};
                auto stop = name.substr(begin + 1, end - begin - 1), pole = name.substr(end + 1);
                if (stop.size() > 4 || pole.size() > 2)
                    return {};
                name = string(4 - stop.size(), '0') + stop + "-" + string(2 - pole.size(), '0') + pole;
                auto it = stops.find(name);
                if (it == stops.end())
                    return {};
                return it->second;
            };
            const auto a = lookup("odpt:fromBusstopPole"), b = lookup("odpt:toBusstopPole");
            if (a && b)
                out.buses.push_back({*a, yawOf(*b - *a)});
        }
    } catch (const std::exception& e) {
        log("odpt_failed", {{"reason", e.what()}});
    }
    return out;
}
} // namespace tokyo
