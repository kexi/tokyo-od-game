#include "Data.hpp"
#include "StreetRules.hpp"
#include "Tiles.hpp"
#include <atomic>
#include <curl/curl.h>
#include <map>
#include <thread>
#include <unordered_set>

namespace tokyo {
namespace {
constexpr auto gsi = "https://cyberjapandata.gsi.go.jp/xyz/";
constexpr auto plateau = "https://assets.cms.plateau.reearth.io/assets/";
using Transform = std::array<double, 16>;
constexpr Transform identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
Transform combined(Transform m, const Json& item) {
    const auto& array = arrayOf(item, "transform");
    if (array.size() != 16)
        return m;
    const auto local = array.get<Transform>();
    Transform next{};
    for (int i = 0; i < 16; i++)
        for (int k = 0; k < 4; k++)
            next[i] += m[4 * k + i % 4] * local[4 * (i / 4) + k];
    return next;
}
size_t collect(char* data, size_t size, size_t count, void* context) {
    auto& bytes = *static_cast<Bytes*>(context);
    const auto n = size * count;
    if (n > 28 * 1024 * 1024 - bytes.size())
        return 0;
    try {
        bytes.insert(bytes.end(), data, data + n);
    } catch (...) {
        return 0;
    }
    return n;
}
int cancelled(void* c, curl_off_t, curl_off_t, curl_off_t, curl_off_t) {
    return static_cast<std::atomic_bool*>(c)->load();
}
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
float gapToTile(const Json& node, Point p) {
    if (!node.contains("boundingVolume"))
        return 0;
    const auto& region = arrayOf(node.at("boundingVolume"), "region");
    if (region.size() < 4)
        return 0;
    Box box;
    box.add(project(region[0].get<double>() / rad, region[1].get<double>() / rad));
    box.add(project(region[2].get<double>() / rad, region[3].get<double>() / rad));
    return box.gap(p);
}
string link(const Json& node) {
    if (!node.contains("content"))
        return "";
    const auto& item = node.at("content");
    return item.value("uri", item.value("url", ""));
}
void leaves(const Json& node, const string& base, Point p, Transform parent, vector<File>& out,
            int depth = 0) {
    const auto dist = gapToTile(node, p);
    if (dist > 1420 || depth > 32)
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
void process(const vector<Job>& jobs, const std::atomic_bool& stop) {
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
        }
    };
    vector<std::thread> threads;
    for (size_t i = 1; i < std::min<size_t>(5, jobs.size()); ++i)
        threads.emplace_back(worker);
    worker();
    for (auto& t : threads)
        t.join();
}
} // namespace

struct Stream::Cache {
    const Catalog& catalog;
    fs::path replayFolder;
    bool readOnly = false;
    std::atomic<bool> missing{false};
    std::atomic_bool stop = false;
    Memory<Json> indexes{24};
    Memory<Block> blocks{110};
    Memory<DEM> terrain{32};
    Memory<vector<Building>> buildings{52};
    std::map<string, string> streets;
    explicit Cache(const Catalog& source) : catalog(source) {
        auto areas = readJson(catalog.root / "data/areas.json");
        std::ifstream file(catalog.root / "pavements.txt");
        for (const auto& ward : areas.at("wards")) {
            string path;
            if (!std::getline(file, path))
                break;
            streets[ward.get<string>()] = path;
        }
    }
    Bytes download(const string& url) {
        if (stop)
            throw std::runtime_error("cancelled");
        // Only a QA run freezes a response. The desktop game keeps survey data in RAM.
        fs::path snapshot;
        if (!replayFolder.empty()) {
            uint64_t hash = 14695981039346656037ULL;
            for (unsigned char ch : url)
                hash = (hash ^ ch) * 1099511628211ULL;
            snapshot = replayFolder / std::to_string(hash);
            if (fs::exists(snapshot))
                return readBytes(snapshot);
            if (readOnly) {
                missing = true;
                throw std::runtime_error("Missing tile " + snapshot.filename().string());
            }
        }
        using Curl = std::unique_ptr<CURL, decltype(&curl_easy_cleanup)>;
        Curl curl(curl_easy_init(), curl_easy_cleanup);
        if (!curl)
            throw std::runtime_error("curl init");
        Bytes bytes;
        auto handle = curl.get();
        curl_easy_setopt(handle, CURLOPT_URL, url.c_str());
        curl_easy_setopt(handle, CURLOPT_CONNECTTIMEOUT_MS, 3000L);
        curl_easy_setopt(handle, CURLOPT_TIMEOUT_MS, 11000L);
        curl_easy_setopt(handle, CURLOPT_NOSIGNAL, 1L);
        curl_easy_setopt(handle, CURLOPT_ACCEPT_ENCODING, "");
        curl_easy_setopt(handle, CURLOPT_USERAGENT,
                         "TokyoOpenDrive/0.1 (macOS; https://github.com/kexi/tokyo-od-game)");
        curl_easy_setopt(handle, CURLOPT_WRITEFUNCTION, collect);
        curl_easy_setopt(handle, CURLOPT_WRITEDATA, &bytes);
        curl_easy_setopt(handle, CURLOPT_XFERINFOFUNCTION, cancelled);
        curl_easy_setopt(handle, CURLOPT_XFERINFODATA, &stop);
        curl_easy_setopt(handle, CURLOPT_NOPROGRESS, 0L);
        const auto code = curl_easy_perform(handle);
        long status = 0;
        curl_easy_getinfo(handle, CURLINFO_RESPONSE_CODE, &status);
        if (code != CURLE_OK)
            throw std::runtime_error(curl_easy_strerror(code));
        if (status == 404 || status == 403)
            bytes.clear();
        else if (status != 200)
            throw std::runtime_error("HTTP " + std::to_string(status));
        if (!snapshot.empty()) {
            std::ofstream file(snapshot, std::ios::binary);
            file.write(reinterpret_cast<const char*>(bytes.data()), bytes.size());
        }
        return bytes;
    }
    vector<File> nearby(Point p) {
        vector<File> roots, files;
        const string url =
            "https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/13-bldg-lod1-latest/tileset.json";
        auto tokyo = indexes.get(url, [&] { return Json::parse(download(url)); });
        for (const auto& ward : tokyo->at("root").at("children")) {
            const auto gap = gapToTile(ward, p);
            auto path = link(ward);
            if (gap < 1420 && path.starts_with(plateau) && path.ends_with(".json"))
                roots.push_back({gap, path});
        }
        auto byDistance = [](const File& a, const File& b) {
            return std::tie(a.distance, a.url) < std::tie(b.distance, b.url);
        };
        std::sort(roots.begin(), roots.end(), byDistance);
        for (const auto& root : roots) {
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
    : cache(std::make_unique<Cache>(catalog)) {
    cache->replayFolder = std::move(replayFolder);
    cache->readOnly = readOnly;
    if (readOnly && !fs::is_directory(cache->replayFolder))
        throw std::runtime_error("Missing tile directory");
    if (!readOnly && !cache->replayFolder.empty())
        fs::create_directories(cache->replayFolder);
    static const auto status = curl_global_init(CURL_GLOBAL_DEFAULT);
    if (status != CURLE_OK)
        throw std::runtime_error("curl global init");
}
Stream::~Stream() = default;
void Stream::cancel() {
    cache->stop = true;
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

Survey Stream::load(Point center, bool buildings) {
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
    process(jobs, c.stop);
    std::erase(out.terrain, nullptr);
    std::erase_if(out.blocks, [](const auto& ptr) { return !ptr || ptr->features.empty(); });
    jobs.clear();
    if (buildings && !c.stop && !out.blocks.empty()) {
        vector<File> files;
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
                    file.url, [&] { return decodePlateau(c.download(file.url), file.matrix); });
            });
        }
        for (const auto& block : vector(out.blocks)) {
            const auto t = block->tile;
            const bool outer = std::abs(t.x - middle.x) > 1 || std::abs(t.y - middle.y) > 1;
            if (outer)
                continue;
            std::set<string> wards;
            for (float x : {.12f, .5f, .88f})
                for (float y : {.12f, .5f, .88f}) {
                    const auto town = c.catalog.town(t.point(x, y));
                    if (town && c.streets.contains(town->ward))
                        wards.insert(town->ward);
                }
            for (const auto& ward : wards)
                addBlock(t, string(plateau) + c.streets.at(ward) + "/" + t.url() + ".mvt");
        }
        process(jobs, c.stop);
        std::erase(out.models, nullptr);
        std::erase_if(out.blocks, [](const auto& ptr) { return !ptr || ptr->features.empty(); });
    }
    if (c.missing)
        throw std::runtime_error("Incomplete --tiles snapshot. Record with --live --tiles first.");
    log("survey_loaded", {{"vectors", out.blocks.size()},
                          {"dem", out.terrain.size()},
                          {"models", out.models.size()},
                          {"buildings", out.buildingCount()}});
    return out;
}

Live Stream::live() {
    Live out;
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
        auto net = readJson(cache->catalog.root / "data/toei-bus/network.json");
        std::map<string, Point> stops;
        for (const auto& a : net.at("poles"))
            stops[a[0].get<string>()] = project(a[2], a[1]);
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
