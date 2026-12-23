#include "../src/WebRoads.hpp"
#include "Checks.hpp"
#include "Game.hpp"

using namespace tokyo;

namespace {
constexpr float streetLength = 90;
// A web street of the nine tiles running north, as streetOf reads it, on GSI's line itself.
web::Street straight(float x, bool tunnel = false) {
    web::Street s;
    s.path = s.source = {{x, 0}, {x, streetLength}};
    s.at = {0, streetLength};
    s.width = 25;
    s.carriageway = 17.5f;
    s.lanes = 3;
    s.tunnel = tunnel;
    return s;
}
// Its pieces with ends of their own, not where the native street's are.
vector<Road> piecesOf(const web::Street& s, int id, int& vertices, std::initializer_list<float> stops) {
    vector<Road> out;
    int before = -1;
    for (auto stop = stops.begin(); stop + 1 != stops.end(); ++stop) {
        Road r;
        r.webFrom = *stop;
        r.webTo = *(stop + 1);
        r.a = s.along(r.webFrom);
        r.b = s.along(r.webTo);
        r.web = id;
        r.vertexA = before;
        r.vertexB = stop + 2 == stops.end() ? -1 : vertices++;
        before = r.vertexB;
        r.surveyWidth = s.width;
        r.width = s.carriageway;
        r.forward = r.backward = s.lanes;
        r.paintWidth = 2.75f;
        r.tunnel = s.tunnel;
        r.limit = 40;
        out.push_back(r);
    }
    return out;
}
Polygon band(Feature::Kind kind, float a, float b, float from = -1, float to = streetLength + 1) {
    return {kind, {{{a, from}, {b, from}, {b, to}, {a, to}}}};
}
Feature::Kind under(std::span<const Polygon> areas, Point p) {
    auto found = Feature::Carriageway;
    for (const auto& area : areas)
        if (inside(p, area.rings.front()))
            found = area.kind;
    return found;
}
int lanesOnWalk(const Graph& graph, std::span<const Polygon> areas) {
    int count = 0;
    for (const auto& r : graph.roads)
        for (int metre = 1; float(metre) < r.length(); metre += 2)
            for (const int sign : {1, -1})
                for (int lane = 0; lane < r.lanes(sign); ++lane) {
                    const auto kind = under(areas, r.lanePoint(sign, float(metre), lane));
                    count += int(kind == Feature::Walk || kind == Feature::Island);
                }
    return count;
}
Graph laid(std::span<const Polygon> areas) {
    int vertices = 0;
    Graph graph;
    graph.build(piecesOf(straight(0), 0, vertices, {0, 15, 30, 45, 60, 75, streetLength}), areas);
    return graph;
}

void checkClearStreet() {
    const vector<Polygon> areas{band(Feature::Carriageway, -9, 9), band(Feature::Walk, -13, -9),
                                band(Feature::Walk, 9, 13)};
    for (const auto& r : laid(areas).roads)
        require(r.a.x == 0 && r.b.x == 0 && r.width == 17.5f && r.paintWidth == 2.75f && r.median == 0 &&
                    r.webSpan == 0 && r.webLine(4) == 4,
                "a web street whose lanes touch no pavement stays exactly where the web laid it");
}
void checkPavementAside() {
    // The carriageway lies 1.5 m left of the street's line, and the right kerb lane on the pavement.
    const vector<Polygon> areas{band(Feature::Carriageway, -7.3f, 10.3f), band(Feature::Walk, -11, -7.3f),
                                band(Feature::Walk, 10.3f, 14)};
    const auto graph = laid(areas);
    require(lanesOnWalk(graph, areas) == 0, "a web street moves its lanes off the pavement");
    for (const auto& r : graph.roads) {
        require(std::abs(r.a.x - r.b.x) <= std::tan(rules::SLOPE_DEGREES * rad) * r.length() + .01f,
                "the pieces move aside along a taper, not in steps");
        // Half a car's width beside the kerb lane's middle, on both sides of the street.
        constexpr float body = .92f;
        const auto rightKerb = r.lanePoint(-1, r.length() * .5f), leftKerb = r.lanePoint(1, r.length() * .5f);
        require(rightKerb.x - body > -7.3f && leftKerb.x + body < 10.3f,
                "a car in either kerb lane clears its kerb");
        require(std::abs(r.fitShift) < 1.5f, "the street moves no further than the carriageway's middle");
    }
}
void checkIslandParts() {
    // An island down the middle of a wide carriageway, under both inner lanes.
    const vector<Polygon> areas{band(Feature::Carriageway, -12, 12), band(Feature::Island, -1.6f, 1.6f)};
    const auto graph = laid(areas);
    require(lanesOnWalk(graph, areas) == 0, "a web street's lanes part round an island");
    const auto& first = graph.roads.front();
    require(first.median >= 2 && first.width > 17.5f && first.width <= first.envelope(),
            "the divider opens in the room the carriageway has");
    for (const auto& r : graph.roads)
        require(r.median == first.median && r.paintWidth == first.paintWidth && r.width == first.width,
                "one section runs the whole street, so its lines have no step");
    // The web drew its lines for lanes of 2.75 m with no divider.
    const float lane = first.laneWidth();
    require(std::abs(first.webLine(2.75f) - (first.median * .5f + lane)) < .01f &&
                std::abs(first.webLine(-5.5f) + first.median * .5f + 2 * lane) < .01f &&
                std::abs(first.webLine(8.25f) - first.laneSpan() * .5f) < .01f,
            "each painted line stays between the lanes it parted");
}
void checkSunkTogether() {
    // A tunnel's ramp and the street over it, 0.4 m apart as GSI draws them. The native pieces share their
    // ends; the web's do not.
    web::Network network;
    network.streets = {straight(0, true), straight(.4f)};
    vector<Road> native;
    for (const bool tunnel : {true, false})
        for (int i = 0; i < 6; ++i) {
            Road r;
            r.a = {tunnel ? 0 : .4f, float(i) * 15};
            r.b = {tunnel ? 0 : .4f, float(i + 1) * 15};
            r.tunnel = tunnel;
            r.underpass = i >= 1 && i < 5;
            r.underground = tunnel && i >= 2 && i < 4;
            r.width = r.underpass ? 12.6f : 25;
            r.rim0 = r.rim1 = 4;
            r.y0 = 4 - float(i);
            r.y1 = 4 - float(i + 1);
            native.push_back(r);
        }
    int vertices = 0;
    auto segments = piecesOf(network.streets[0], 0, vertices, {0, 17, 41, 62, streetLength});
    for (auto& r : piecesOf(network.streets[1], 1, vertices, {0, 9, 33, 57, 81, streetLength}))
        segments.push_back(r);
    web::sink(segments, native, network, vertices);
    std::array<float, 2> sunk{}, covered{}, whole{};
    for (const auto& r : segments) {
        const auto id = size_t(r.web);
        const auto middle = (r.a + r.b) * .5f;
        const bool isSunk = middle.z > 15 && middle.z < 75;
        whole[id] += r.length();
        sunk[id] += r.underpass ? r.length() : 0;
        covered[id] += r.underground ? r.length() : 0;
        require(r.underpass == isSunk, "a web street is in the cutting exactly where the native one is");
        if (isSunk)
            require(std::abs(r.y0 - (4 - r.a.z / 15)) < .01f && std::abs(r.y1 - (4 - r.b.z / 15)) < .01f &&
                        r.width == 12.6f && r.forward == 2 && r.median == .55f,
                    "it has the native cutting's depth and width at every end");
    }
    for (const size_t id : {0u, 1u})
        require(std::abs(whole[id] - streetLength) < .01f && std::abs(sunk[id] - 60) < .01f,
                "cutting the pieces at the native ends loses no length");
    require(std::abs(covered[0] - 30) < .01f && covered[1] == 0, "only the tunnel runs under a roof");
}
void checkRoutedLevel(const Catalog& catalog) {
    // Two roads in one cutting, parting one above the other: the pilot's own, not the nearest.
    City city(catalog, {}, {});
    const Point origin{9000, 9000};
    Road low, high;
    low.a = high.a = origin;
    low.b = high.b = origin + Point{0, 60};
    high.a.x += .4f;
    high.b.x += .4f;
    for (auto* r : {&low, &high}) {
        r->width = r->surveyWidth = 12;
        r->underpass = true;
        r->rim0 = r->rim1 = 4;
        r->limit = 40;
    }
    low.y1 = -3;
    high.y1 = 3;
    // As fitted: a level of their own each, so the graph keeps their ends apart past the first.
    city.graph.build({low, high});
    int lower = -1, upper = -1;
    for (size_t i = 0; i < city.graph.roads.size(); ++i)
        (city.graph.roads[i].y1 < city.graph.roads[i].y0 ? lower : upper) = int(i);
    require(lower >= 0 && upper >= 0, "both roads are in the graph");
    const auto drive = [&](int routed) {
        Driver driver;
        driver.layer = -1;
        driver.car.p = origin + Point{.4f, .5f};
        driver.car.yaw = yawOf({0, 1});
        driver.car.height = 0;
        driver.routed = routed;
        for (int step = 0; step < 500; ++step) {
            driver.updateBody(city, 1.f / Game::frequency);
            driver.car.p.z += .1f;
        }
        return driver.car.height;
    };
    require(drive(lower) < -1.5f && drive(upper) > 1.5f,
            "the pilot's car follows its route's road where two part one above the other");
}
} // namespace

void checkWebStreets(const Catalog& catalog) {
    checkClearStreet();
    checkPavementAside();
    checkIslandParts();
    checkSunkTogether();
    checkRoutedLevel(catalog);
}
