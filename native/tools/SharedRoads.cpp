// The streets of one place laid twice from the same saved tiles: by this app's own City, and by the web
// game's road computation (scripts/sharedRoads/entry.ts) run in the system's JavaScriptCore. Both sets
// of roads and what each took go into one JSON file, which scripts/sharedRoads/compare.py measures.
// A developer's tool: the app neither links JavaScriptCore nor reads the bundle.
//
// shared-roads RESOURCES TILES BUNDLE.js LAT LON OUT.json [--fetch] [--runs N] [--expressway]
//
// Why City.cpp is included and not only linked: its road step (streets, joinFeet) has no name outside
// that file, and timing it from here leaves the app's sources as they are. The library's own copy of the
// file is then never pulled out of the archive.
#include "../src/City.cpp" // NOLINT(bugprone-suspicious-include)
#include "../src/WebRoads.hpp"

#include "../src/Fetch.hpp"
#include "../src/Geometry.hpp"
#include "../src/RoadPaint.hpp"
#include "../src/Tiles.hpp"
#include <JavaScriptCore/JavaScript.h>
#include <fstream>
#include <mach/mach.h>
#include <sys/resource.h>
#include <thread>

using namespace tokyo;

namespace {
constexpr auto gsiRoads = "https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/";
constexpr auto plateauAssets = "https://assets.cms.plateau.reearth.io/assets/";
// The moment both sides are asked at: City's default, a Monday at noon.
constexpr int noon = 720, monday = 1;

using Watch = std::chrono::steady_clock;
double msSince(Watch::time_point start) {
    return std::chrono::duration<double, std::milli>(Watch::now() - start).count();
}

// This process's memory as Activity Monitor counts it.
uint64_t footprint() {
    task_vm_info_data_t info{};
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    const auto status = task_info(mach_task_self(), TASK_VM_INFO, task_info_t(&info), &count);
    return status == KERN_SUCCESS ? info.phys_footprint : 0;
}
// The highest footprint while it lives, asked every millisecond.
class PeakWatch {
    std::atomic<uint64_t> peak{footprint()};
    std::atomic<bool> done{false};
    std::thread thread{[this] {
        while (!done) {
            peak = std::max(peak.load(), footprint());
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
    }};

  public:
    PeakWatch() = default;
    ~PeakWatch() {
        done = true;
        thread.join();
    }
    PeakWatch(const PeakWatch&) = delete;
    PeakWatch& operator=(const PeakWatch&) = delete;
    uint64_t bytes() const { return std::max(peak.load(), footprint()); }
};

class Script {
    JSGlobalContextRef context = JSGlobalContextCreate(nullptr);

    static JSValueRef clock(JSContextRef ctx, JSObjectRef, JSObjectRef, size_t, const JSValueRef[],
                            JSValueRef*) {
        static const auto start = Watch::now();
        return JSValueMakeNumber(ctx, msSince(start));
    }
    void check(JSValueRef error) const {
        if (!error)
            return;
        throw std::runtime_error("JavaScript: " + text(error));
    }

  public:
    Script() {
        auto* performance = JSObjectMake(context, nullptr, nullptr);
        set(performance, "now", JSObjectMakeFunctionWithCallback(context, nullptr, clock));
        set(JSContextGetGlobalObject(context), "performance", performance);
    }
    ~Script() { JSGlobalContextRelease(context); }
    Script(const Script&) = delete;
    Script& operator=(const Script&) = delete;

    string text(JSValueRef value) const {
        auto* copy = JSValueToStringCopy(context, value, nullptr);
        if (!copy)
            return "(no text)";
        string out(JSStringGetMaximumUTF8CStringSize(copy), '\0');
        out.resize(JSStringGetUTF8CString(copy, out.data(), out.size()) - 1);
        JSStringRelease(copy);
        return out;
    }
    JSValueRef run(const string& source) const {
        auto* code = JSStringCreateWithUTF8CString(source.c_str());
        JSValueRef error = nullptr;
        auto* result = JSEvaluateScript(context, code, nullptr, nullptr, 1, &error);
        JSStringRelease(code);
        check(error);
        return result;
    }
    JSValueRef call(const char* name, JSValueRef argument) const {
        auto* function = JSValueToObject(context, run(name), nullptr);
        JSValueRef error = nullptr;
        auto* result = JSObjectCallAsFunction(context, function, nullptr, 1, &argument, &error);
        check(error);
        return result;
    }
    JSObjectRef object() const { return JSObjectMake(context, nullptr, nullptr); }
    // Filled in place. Why not from a vector of values: the collector does not look for them on the heap.
    JSObjectRef array() const { return JSObjectMakeArray(context, 0, nullptr, nullptr); }
    void push(JSObjectRef array, unsigned index, JSValueRef value) const {
        JSObjectSetPropertyAtIndex(context, array, index, value, nullptr);
    }
    JSValueRef number(double v) const { return JSValueMakeNumber(context, v); }
    JSValueRef boolean(bool v) const { return JSValueMakeBoolean(context, v); }
    JSValueRef string_(const string& s) const {
        auto* copy = JSStringCreateWithUTF8CString(s.c_str());
        auto* value = JSValueMakeString(context, copy);
        JSStringRelease(copy);
        return value;
    }
    // The bytes themselves, not a copy: they must outlive the context.
    JSValueRef buffer(const Bytes& bytes) const {
        // A tile outside a ward's data is empty, and a buffer needs an address all the same.
        static uint8_t nothing = 0;
        auto* data = bytes.empty() ? &nothing : const_cast<uint8_t*>(bytes.data());
        return JSObjectMakeArrayBufferWithBytesNoCopy(
            context, data, bytes.size(), [](void*, void*) {}, nullptr, nullptr);
    }
    void set(JSObjectRef target, const char* name, JSValueRef value) const {
        auto* key = JSStringCreateWithUTF8CString(name);
        JSObjectSetProperty(context, target, key, value, kJSPropertyAttributeNone, nullptr);
        JSStringRelease(key);
    }
};

struct RoadTile {
    Tile tile;
    int lod = 0; // 0 GSI, else PLATEAU's
    string ward, url;
    Bytes bytes;
};
struct TextFile {
    string dir, key, text;
};
string readText(const fs::path& file) {
    const auto bytes = readBytes(file);
    return {bytes.begin(), bytes.end()};
}

// What the web game would load round the place (main.ts refreshRoads), from the saved tiles.
struct Inputs {
    double lat, lon;
    vector<string> wards;
    vector<RoadTile> tiles;
    vector<TextFile> regulations, expressway;

    Inputs(const Script& script, const fs::path& data, Fetch& fetch, double atLat, double atLon)
        : lat(atLat), lon(atLon) {
        auto* request = script.object();
        script.set(request, "op", script.string_("sources"));
        script.set(request, "lat", script.number(lat));
        script.set(request, "lon", script.number(lon));
        script.set(request, "areas", script.string_(readText(data / "areas.json")));
        const auto sources = Json::parse(script.text(script.call("sharedRoads", request)));
        wards = sources.at("wards").get<vector<string>>();
        for (const auto& row : sources.at("gsi")) {
            const Tile tile{row.at("x"), row.at("y")};
            tiles.push_back({tile, 0, "", gsiRoads + tile.url() + ".pbf", {}});
        }
        for (const auto& row : sources.at("tran")) {
            const Tile tile{row.at("x"), row.at("y")};
            tiles.push_back({tile,
                             row.at("lod"),
                             row.at("ward"),
                             plateauAssets + row.at("path").get<string>() + "/" + tile.url() + ".mvt",
                             {}});
        }
        for (auto& tile : tiles)
            tile.bytes = fetch.get(tile.url);
        // RegulationTiles.around: the z14 tiles over the nine z16 ones, in a fixed order.
        std::set<string> keys;
        for (const auto& t : tiles)
            keys.insert(Tile{t.tile.x / 4, t.tile.y / 4, 14}.key());
        const auto listed = [&](const string& dir) {
            const auto tilesOf = readJson(data / dir / "meta.json").at("tiles").get<vector<string>>();
            return std::set<string>(tilesOf.begin(), tilesOf.end());
        };
        for (const auto* dir : {"regs", "signals", "junctions", "footbridges", "turnlanes", "roadlanes"}) {
            const auto known = listed(dir);
            for (const auto& key : keys)
                if (known.contains(key))
                    regulations.push_back({dir, key, readText(data / dir / (key + ".json"))});
        }
        const auto decks = listed("expressway");
        const auto middle = Tile::at(project(lon, lat), 14);
        for (int j = -1; j <= 1; ++j)
            for (int i = -1; i <= 1; ++i) {
                const auto key = middle.offset(i, j).key();
                if (decks.contains(key))
                    expressway.push_back(
                        {"expressway", key, readText(data / "expressway" / (key + ".json"))});
            }
    }
    JSObjectRef request(const Script& script, bool withExpressway, bool detail) const {
        auto* out = script.object();
        auto* clock = script.object();
        script.set(clock, "minutes", script.number(noon));
        script.set(clock, "weekday", script.number(monday));
        script.set(clock, "holiday", script.boolean(false));
        script.set(clock, "prevWeekday", script.number(monday - 1));
        script.set(clock, "prevHoliday", script.boolean(false));
        auto *gsi = script.array(), *tran = script.array(), *regs = script.array(), *decks = script.array();
        unsigned roads = 0, areas = 0, files = 0, chunks = 0;
        for (const auto& t : tiles) {
            auto* row = script.object();
            script.set(row, "x", script.number(t.tile.x));
            script.set(row, "y", script.number(t.tile.y));
            script.set(row, "bytes", script.buffer(t.bytes));
            script.set(row, "lod", script.number(t.lod));
            const bool isRoad = t.lod == 0;
            script.push(isRoad ? gsi : tran, isRoad ? roads++ : areas++, row);
        }
        for (const auto& f : regulations) {
            auto* row = script.object();
            script.set(row, "dir", script.string_(f.dir));
            script.set(row, "text", script.string_(f.text));
            script.push(regs, files++, row);
        }
        if (withExpressway)
            for (const auto& f : expressway)
                script.push(decks, chunks++, script.string_(f.text));
        script.set(out, "op", script.string_("compute"));
        script.set(out, "lat", script.number(lat));
        script.set(out, "lon", script.number(lon));
        script.set(out, "h", script.number(40));
        script.set(out, "clock", clock);
        script.set(out, "gsi", gsi);
        script.set(out, "tran", tran);
        script.set(out, "regs", regs);
        script.set(out, "expressway", decks);
        script.set(out, "detail", script.boolean(detail));
        return out;
    }
};

struct WebRun {
    Json marks, result;
};
WebRun runWeb(const Script& script, const Inputs& inputs, bool withExpressway, bool detail) {
    const auto start = Watch::now();
    auto* request = inputs.request(script, withExpressway, detail);
    const double passMs = msSince(start);
    const auto called = Watch::now();
    auto* reply = script.call("sharedRoads", request);
    const double callMs = msSince(called);
    const auto returned = Watch::now();
    const auto text = script.text(reply);
    const double copyMs = msSince(returned);
    const auto parsing = Watch::now();
    const auto line = text.find('\n');
    WebRun run{Json::parse(text.substr(0, line)), Json::parse(text.begin() + long(line) + 1, text.end())};
    run.marks["passMs"] = passMs;
    run.marks["callMs"] = callMs;
    run.marks["copyMs"] = copyMs;
    run.marks["parseMs"] = msSince(parsing);
    run.marks["totalMs"] = msSince(start);
    run.marks["textBytes"] = text.size();
    return run;
}

// How long 50 million trips round a small loop take: some 30 ms with the JIT and 430 ms in the interpreter
// alone (M2 Max), so which of the two ran is read off it.
double loopMs(const Script& script) {
    const auto start = Watch::now();
    script.run("(()=>{let x=0;for(let i=0;i<5e7;i++)x=(x+i*3)|0;return x})()");
    return msSince(start);
}

Json measureWeb(const string& bundle, const Inputs& inputs, int runs, bool withExpressway, Json& result) {
    Json out;
    const auto before = footprint();
    const PeakWatch watch;
    const auto began = Watch::now();
    const Script script;
    out["contextMs"] = msSince(began);
    const auto loading = Watch::now();
    script.run(bundle);
    out["loadBundleMs"] = msSince(loading);
    out["first"] = runWeb(script, inputs, withExpressway, false).marks;
    out["peakExtraFirstBytes"] = int64_t(watch.bytes()) - int64_t(before);
    out["warm"] = Json::array();
    for (int i = 0; i < runs; ++i)
        out["warm"].push_back(runWeb(script, inputs, withExpressway, false).marks);
    out["peakExtraBytes"] = int64_t(watch.bytes()) - int64_t(before);
    out["loopMs"] = loopMs(script);
    result = runWeb(script, inputs, withExpressway, true).result;
    return out;
}

// The City's own steps up to the graph, in its order (City::City), each timed. `nine`: the streets of the
// web's nine tiles alone, where the app reads a ring more.
Json timeRoadStep(const Catalog& catalog, tokyo::Point c, const Survey& survey, bool nine, size_t& roads) {
    City city;
    city.center = c;
    city.survey = survey;
    if (nine) {
        const auto middle = Tile::at(c);
        std::erase_if(city.survey.blocks, [&](const auto& block) {
            return std::max(std::abs(block->tile.x - middle.x), std::abs(block->tile.y - middle.y)) > 1;
        });
    }
    Json out;
    auto start = Watch::now();
    const auto lap = [&](const char* name) {
        out[name] = msSince(start);
        start = Watch::now();
    };
    Sources source(c, noon, monday);
    const auto tile = Tile::at(c, 14);
    for (int j = -1; j <= 1; ++j)
        for (int i = -1; i <= 1; ++i)
            loadLocalTile(catalog, tile.offset(i, j), source, city);
    lap("localTilesMs");
    streets(city, source);
    lap("streetsMs");
    city.water.build(city);
    removeViaductPavement(city, source.segments);
    lap("waterMs");
    joinFeet(city, source.segments);
    lap("joinRampsMs");
    city.graph.build(std::move(source.segments), city.polygons);
    lap("graphMs");
    roads = city.graph.roads.size();
    return out;
}

// The lines Geometry.cpp paints along a street (roadway's rule, `line` and the lanes under it), as
// offsets left of a → b and metres along. checkPaint holds their sum to the mesh's own.
Json linesOf(const City& city, const Road& r) {
    Json out = Json::array();
    const auto middle = (r.a + r.b) * .5f;
    const bool drawn = !r.deck && !r.connector && !r.underpass && distance(city.center, middle) <= 740;
    if (!drawn)
        return out;
    const auto& from = city.graph.nodes[size_t(r.from)];
    const auto& to = city.graph.nodes[size_t(r.to)];
    const auto start = streetCorner(city.graph, r, r.from), finish = streetCorner(city.graph, r, r.to);
    const auto d = r.direction();
    const float len = r.length();
    const float gapA = from.markingInset(r.trimStart), gapB = to.markingInset(r.trimEnd);
    const auto line = [&](const char* kind, float x, float begin, float end, float width, bool yellow,
                          bool dashed) {
        if (gapA == 0)
            begin = std::max(begin, start.trim(x));
        if (gapB == 0)
            end = std::min(end, len - finish.trim(x));
        while (end > begin && city.junctionGap(r.a + d * begin) < .12f)
            begin += .25f;
        while (end > begin && city.junctionGap(r.a + d * end) < .12f)
            end -= .25f;
        if (end <= begin + .05f)
            return;
        out.push_back({{"kind", kind},
                       {"offset", x},
                       {"from", begin},
                       {"to", end},
                       {"width", width},
                       {"yellow", yellow},
                       {"dashed", dashed}});
    };
    if (r.width >= 4.6f)
        for (const int side : {-1, 1})
            line("edge", side * r.laneSpan() * .5f, gapA, len - gapB, Road::edgeLineWidth, false, false);
    const int lanes = r.forward + r.backward;
    if (r.width < 5.9f || lanes < 2)
        return out;
    for (int i = 1; i < lanes; ++i) {
        const float offset = r.laneBoundary(i);
        const bool centre = r.forward == i;
        const bool divided = centre && r.median > 0;
        if (divided) {
            // The median's two lines: what the web calls the edge lines along the 中央帯.
            for (const float x : {offset, offset - r.median})
                line("median", x, gapA, len - gapB, .12f, false, false);
            continue;
        }
        const bool solid = centre || r.noChange;
        if (solid) {
            const bool yellow = centre ? r.noOvertake : r.noChange;
            line(centre ? "centre" : "lane", offset, gapA, len - gapB, .16f, yellow, false);
            continue;
        }
        const float phase = std::fmod(dot(r.a, d), 10.f);
        for (int dash = -1; float(dash) * 10.f - phase < len; ++dash) {
            const float s = float(dash) * 10.f - phase;
            line("lane", offset, std::max(gapA, s), std::min(len - gapB, s + 5), .14f, false, true);
        }
    }
    return out;
}

// The metres of paint in the scene's own mesh, by the strips' widths (cm): each line is one quad.
Json meshPaint(const City& city, const Catalog& catalog) {
    const Materials materials;
    const Scene scene(city, catalog, materials, Scene::Usage::Inspect);
    std::map<int, double> metres;
    for (const auto& chunk : scene.chunks) {
        const auto& v = chunk.mesh.vertices;
        for (size_t i = 0; i + 3 < v.size(); ++i) {
            const bool quad = v[i].kind == PaintLine && v[i + 3].kind == PaintLine;
            if (!quad)
                continue;
            const tokyo::Point left{v[i].p.x, v[i].p.z}, right{v[i + 1].p.x, v[i + 1].p.z},
                ahead{v[i + 2].p.x, v[i + 2].p.z};
            metres[int(std::lround(distance(left, right) * 100))] += distance(right, ahead);
            i += 3;
        }
    }
    Json out = Json::object();
    for (const auto& [width, length] : metres)
        if (width == 12 || width == 14 || width == 16)
            out[std::to_string(width)] = length;
    return out;
}

Json nativeRoads(const City& city) {
    Json roads = Json::array(), nodes = Json::array();
    for (size_t i = 0; i < city.graph.roads.size(); ++i) {
        const auto& r = city.graph.roads[i];
        roads.push_back({{"a", {r.a.x, r.a.z}},
                         {"b", {r.b.x, r.b.z}},
                         {"from", r.from},
                         {"to", r.to},
                         {"chain", city.graph.chainLinks[i].chain},
                         {"width", r.width},
                         {"surveyWidth", r.surveyWidth},
                         {"laneSpan", r.laneSpan()},
                         {"median", r.median},
                         {"forward", r.forward},
                         {"backward", r.backward},
                         {"estimatedLanes", r.estimatedLanes},
                         {"fitted", r.fitted},
                         {"fitShift", r.fitShift},
                         {"name", r.name},
                         {"deck", r.deck},
                         {"connector", r.connector},
                         {"bridge", r.bridge},
                         {"elevation", r.elevation},
                         {"tunnel", r.tunnel},
                         {"underpass", r.underpass},
                         {"underground", r.underground},
                         {"closed", r.closed()},
                         {"noOvertake", r.noOvertake},
                         {"noChange", r.noChange},
                         {"y", {r.y0, r.y1}},
                         {"lines", linesOf(city, r)}});
    }
    for (const auto& n : city.graph.nodes)
        nodes.push_back({{"p", {n.p.x, n.p.z}},
                         {"degree", n.out.size()},
                         {"radius", n.radius},
                         {"adjustment", {n.adjustment.x, n.adjustment.z}}});
    return {{"roads", std::move(roads)}, {"nodes", std::move(nodes)}};
}

Json measureNative(const Catalog& catalog, Stream& stream, const Inputs& inputs, int runs, Json& result) {
    const auto c = project(inputs.lon, inputs.lat);
    Json out;
    const auto loading = Watch::now();
    const Survey survey = stream.load(c);
    out["firstSurveyMs"] = msSince(loading);
    out["vectorTiles"] = Json::array();
    for (const auto& block : survey.blocks)
        out["vectorTiles"].push_back(block->tile.key());
    const auto online = survey.online();
    if (!online)
        throw std::runtime_error("No saved streets here");
    // The same nine GSI tiles and their LOD2 roads as the web decodes, in this app's own decoder.
    for (int i = 0; i <= runs; ++i) {
        const auto start = Watch::now();
        size_t features = 0;
        for (const auto& t : inputs.tiles)
            if (t.lod != 1)
                features += decodeVectorTile(t.tile, t.bytes).features.size();
        out["decode"].push_back({{"ms", msSince(start)}, {"features", features}});
    }
    size_t roads = 0;
    for (int i = 0; i <= runs; ++i) {
        out["roadStep"].push_back(timeRoadStep(catalog, c, survey, false, roads));
        size_t fewer = 0;
        out["roadStepNine"].push_back(timeRoadStep(catalog, c, survey, true, fewer));
    }
    std::optional<City> city;
    for (int i = 0; i <= runs; ++i) {
        Survey copy = survey;
        const auto start = Watch::now();
        city.emplace(catalog, c, std::move(copy), noon, monday);
        out["cityMs"].push_back(msSince(start));
    }
    const bool same = roads == city->graph.roads.size();
    if (!same)
        throw std::runtime_error("The timed road step is not the City's");
    result = nativeRoads(*city);
    result["meshPaint"] = meshPaint(*city, catalog);
    return out;
}

double machineLoad() {
    double load[1] = {};
    return getloadavg(load, 1) == 1 ? load[0] : -1;
}
} // namespace

int main(int argc, char** argv) {
    // The native streets are what it compares the web's with.
    web::enable(false);
    const vector<string> args(argv + 1, argv + argc);
    const bool complete = args.size() >= 6;
    if (!complete) {
        std::cerr << "shared-roads RESOURCES TILES BUNDLE.js LAT LON OUT.json [--fetch] [--runs N] "
                     "[--expressway]\n";
        return 2;
    }
    bool live = false, expressway = false;
    int runs = 5;
    for (size_t i = 6; i < args.size(); ++i) {
        live |= args[i] == "--fetch";
        expressway |= args[i] == "--expressway";
        if (args[i] == "--runs" && i + 1 < args.size())
            runs = std::stoi(args[++i]);
    }
    try {
        const fs::path root = args[0], tiles = args[1];
        const double lat = std::stod(args[3]), lon = std::stod(args[4]);
        const auto bundle = readText(args[2]);
        Fetch fetch(tiles, !live);
        Json out;
        out["loadBefore"] = machineLoad();
        // Its own context, gone before the measured one starts.
        const auto inputs = [&] {
            const Script script;
            script.run(bundle);
            return Inputs(script, root / "data", fetch, lat, lon);
        }();
        // First, so its memory is not hidden in what the City has freed.
        out["webTimes"] = measureWeb(bundle, inputs, runs, false, out["web"]);
        if (expressway) {
            Json ignored;
            out["webExpresswayTimes"] = measureWeb(bundle, inputs, runs, true, ignored);
        }
        const Catalog catalog(root);
        Stream stream(catalog, tiles, !live);
        out["nativeTimes"] = measureNative(catalog, stream, inputs, runs, out["native"]);
        out["loadAfter"] = machineLoad();
        const auto c = project(lon, lat);
        out["centre"] = {{"lat", lat}, {"lon", lon}, {"x", c.x}, {"z", c.z}};
        out["wards"] = inputs.wards;
        for (const auto& t : inputs.tiles)
            out["tiles"].push_back({{"tile", t.tile.key()},
                                    {"lod", t.lod},
                                    {"ward", t.ward},
                                    {"file", fetch.snapshot(t.url).filename().string()},
                                    {"bytes", t.bytes.size()}});
        for (const auto& f : inputs.regulations)
            out["dataTiles"].push_back(f.dir + "/" + f.key);
        std::ofstream(args[5]) << out.dump() << '\n';
    } catch (const std::exception& e) {
        std::cerr << "shared-roads: " << e.what() << '\n';
        return 1;
    }
    return 0;
}
