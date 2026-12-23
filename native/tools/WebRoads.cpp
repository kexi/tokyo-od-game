// What the web's road computation (src/WebRoads.cpp) takes in memory and time, run after run as
// a drive asks for it: the process's phys_footprint before, at its highest and after each run, and some
// seconds after the last. A developer's tool (just measure-web-roads).
//
// web-roads RESOURCES TILES LAT LON [RUNS]
// web-roads RESOURCES TILES LAT LON --graph OUT.json [--no-web-roads]    the City's roads and nodes there
//
// TOKYO_WEB_ROADS_KEEP=1 keeps one JavaScriptCore context for every run, TOKYO_WEB_ROADS_COLLECT=1 collects
// the garbage between the steps.
#include "../src/WebRoads.hpp"
#include "../src/Fetch.hpp"
#include "../src/Tiles.hpp"
#include <atomic>
#include <chrono>
#include <iostream>
#include <nlohmann/json.hpp>
#include <thread>

using namespace tokyo;

namespace {
nlohmann::json graphOf(const Catalog& catalog, const fs::path& tiles, tokyo::Point centre) {
    Stream stream(catalog, tiles, true);
    const City city(catalog, centre, stream.load(centre), 780, 1);
    auto roads = nlohmann::json::array(), nodes = nlohmann::json::array(), stops = nlohmann::json::array();
    // Where each lane's middle lies on a pavement or an island, as the audit counts it (Automation.cpp
    // auditRoads): [sign, lane, metres along, 1 an island].
    const auto onWalk = [&](const Road& r) {
        auto out = nlohmann::json::array();
        const int parts = std::max(1, int(std::ceil(r.length() / 2)));
        for (int i = 0; i < parts; ++i)
            for (const int sign : {-1, 1})
                for (int lane = 0; lane < r.lanes(sign); ++lane) {
                    const float along = (float(i) + .5f) / float(parts) * r.length();
                    const auto at = city.surfaceAt(r.lanePoint(sign, along, lane));
                    if (at == Feature::Walk || at == Feature::Island)
                        out.push_back({sign, lane, along, at == Feature::Island ? 1 : 0});
                }
        return out;
    };
    for (const auto& r : city.graph.roads)
        roads.push_back({{"walk", r.layer() == 0 && !r.bridge ? onWalk(r) : nlohmann::json::array()},
                         {"paint", r.paintWidth},
                         {"shift", r.fitShift},
                         {"a", {r.a.x, r.a.z}},
                         {"b", {r.b.x, r.b.z}},
                         {"y", {r.y0, r.y1}},
                         {"nodes", {r.from, r.to}},
                         {"width", r.width},
                         {"survey", r.surveyWidth},
                         {"span", r.laneSpan()},
                         {"median", r.median},
                         {"forward", r.forward},
                         {"backward", r.backward},
                         {"web", r.web},
                         {"at", {r.webFrom, r.webTo}},
                         {"layer", r.layer()},
                         {"elevation", r.elevation},
                         {"bridge", r.bridge},
                         {"tunnel", r.tunnel},
                         {"covered", r.underground},
                         {"connector", r.connector},
                         {"closed", r.closed()},
                         {"name", r.name}});
    for (const auto& n : city.graph.nodes)
        nodes.push_back(
            {{"p", {n.p.x, n.p.z}}, {"degree", n.out.size()}, {"radius", n.radius}, {"signal", n.signal}});
    for (const auto& s : city.graph.stops)
        stops.push_back({{"p", {s.line.x, s.line.z}},
                         {"dir", {s.dir.x, s.dir.z}},
                         {"width", s.width},
                         {"signal", s.signal},
                         {"mandatory", s.mandatory},
                         {"junction", {s.junction.x, s.junction.z}},
                         {"approach", {s.approach.edge, s.approach.sign}}});
    // The signals with the start of their cycle and the way of their main phase.
    auto signals = nlohmann::json::array();
    for (const auto& s : city.graph.signals)
        signals.push_back({{"p", {s.p.x, s.p.z}}, {"axis", {s.axis.x, s.axis.z}}, {"offset", s.offset}});
    return {{"centre", {centre.x, centre.z}},
            {"signals", std::move(signals)},
            {"roads", std::move(roads)},
            {"nodes", std::move(nodes)},
            {"stops", std::move(stops)}};
}
} // namespace

int main(int argc, char** argv) try {
    argc = web::takeOption(argc, argv);
    if (argc < 5) {
        std::cerr << "web-roads RESOURCES TILES LAT LON [RUNS]\n";
        return 2;
    }
    const Catalog catalog(argv[1]);
    const bool isGraph = argc > 6 && string(argv[5]) == "--graph";
    if (isGraph) {
        const auto centre = project(std::stod(argv[4]), std::stod(argv[3]));
        std::ofstream(argv[6]) << graphOf(catalog, argv[2], centre).dump() << '\n';
        return 0;
    }
    Fetch fetch(argv[2], true);
    const auto first = Tile::at(project(std::stod(argv[4]), std::stod(argv[3])));
    const int runs = argc > 5 ? std::stoi(argv[5]) : 6;
    web::Engine engine(catalog);
    const auto wait = [](int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); };
    const auto megabytes = [](uint64_t bytes) { return double(bytes) / 1e6; };
    std::cout << nlohmann::json{{"event", "start"}, {"footprintMB", megabytes(web::footprint())}}.dump()
              << '\n';
    for (int i = 0; i < runs; ++i) {
        // Back and forth over three tiles, as a drive does.
        const auto middle = first.offset(i % 3 - 1, 0);
        vector<web::Engine::Source> sources;
        const auto add = [&](Tile tile, int lod, const string& url) {
            const bool isKept = fs::exists(fetch.snapshot(url));
            sources.push_back({tile, lod, std::make_shared<const Bytes>(isKept ? fetch.get(url) : Bytes{})});
        };
        for (const auto tile : web::tilesRound(middle))
            add(tile, 0, "https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/" + tile.url() + ".pbf");
        for (const auto& w : engine.wanted(middle))
            add(w.tile, w.lod, "https://assets.cms.plateau.reearth.io/assets/" + w.path);
        const auto before = web::footprint();
        std::atomic<uint64_t> peak{before}, most{web::resident()};
        std::atomic<bool> done{false};
        std::thread watch([&] {
            while (!done) {
                peak = std::max(peak.load(), web::footprint());
                most = std::max(most.load(), web::resident());
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
        });
        const auto began = std::chrono::steady_clock::now();
        size_t streets = 0;
        {
            const auto run = web::launch([&] { return engine.run(middle, sources); });
            streets = run.get()->streets.size();
        }
        const double ms =
            std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - began).count();
        done = true;
        watch.join();
        const auto after = web::footprint();
        wait(1500);
        std::cout << nlohmann::json{{"event", "run"},
                                    {"streets", streets},
                                    {"ms", ms},
                                    {"beforeMB", megabytes(before)},
                                    {"peakMB", megabytes(peak)},
                                    {"afterMB", megabytes(after)},
                                    {"residentPeakMB", megabytes(most)},
                                    {"residentAfter1500msMB", megabytes(web::resident())},
                                    {"after1500msMB", megabytes(web::footprint())}}
                         .dump()
                  << std::endl;
    }
    wait(10'000);
    std::cout << nlohmann::json{{"event", "end"},
                                {"after10sMB", megabytes(web::footprint())},
                                {"residentMB", megabytes(web::resident())}}
                     .dump()
              << '\n';
    return 0;
} catch (const std::exception& e) {
    std::cerr << "web-roads: " << e.what() << '\n';
    return 1;
}
