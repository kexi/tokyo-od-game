#include "Expressway.hpp"
#include "LawRules.hpp"
#include <optional>

namespace tokyo {
namespace {
using namespace rules;
static_assert(ST_lat == ST_lon + 1 && PIER_STRIDE == 2);
struct Station {
    Point p;
    float s, height, grade, ground;
};
Station readStation(const Json& data, size_t i) {
    return {pairAt(data, i + ST_lon), data.at(i + ST_s), data.at(i + ST_z), data.at(i + ST_grade),
            data.at(i + ST_ground)};
}
Road section(const Json& chunk) {
    Road r;
    r.forward = chunk.at("lanes");
    r.backward = 0;
    r.width = r.forward * chunk.at("laneWidth").get<float>() + chunk.at("shoulderL").get<float>() +
              chunk.at("shoulderR").get<float>();
    r.name = "都市高速";
    if (chunk.at("name").is_string())
        r.name += " " + chunk.at("name").get<string>();
    // expresswayRoads.ts limitOf: the posted speed (the plates' value), else the chunk's own OSM tag,
    // else the statutory limit (roads.ts estimatedLimit). Why not maxspeed first: most chunks carry
    // a posted 40 or 50 with no maxspeed, and read as 60 the car was held to a limit no plate shows.
    const auto limitTag = [&](const char* key) -> std::optional<int> {
        const auto value = chunk.find(key);
        const bool tagged = value != chunk.end() && value->is_number();
        if (!tagged)
            return std::nullopt;
        return value->get<int>();
    };
    r.limit = limitTag("posted").value_or(limitTag("maxspeed").value_or(int(law::statutoryLimitKmh)));
    r.posted = true;
    r.deck = true;
    const auto& structure = chunk.at("structure");
    r.bridge = structure == "viaduct";
    r.embankment = structure == "embankment";
    r.underground = structure == "tunnel" || structure == "cut";
    r.tunnel = structure == "tunnel";
    r.girder = chunk.at("girder");
    // The run tells a merge from a lane change (SignalLaw.cpp addMerges).
    const auto run = chunk.find("run");
    const bool hasRun = run != chunk.end() && run->is_string();
    if (hasRun)
        r.run = std::stoll(run->get<string>());
    return r;
}
} // namespace
// The height and piece count follow expressway/profile.ts. Cutting the
// collision ribbon differently from the rendered deck causes wheel bounce.
float DeckProfile::height(float t) const {
    const float dz = last - first;
    const float correction = (length * grade0 - dz) * (1 - t) - (length * grade1 - dz) * t;
    return mix(first, last, t) + t * (1 - t) * correction;
}
double DeckProfile::deviation(int count) const {
    const double h = 1. / count;
    const double a = double(length) * grade0 - (last - first);
    const double b = double(length) * grade1 - (last - first);
    const double cubic = (a + b) * h * h * h;
    double worst = 0;
    for (int i = 0; i < count; ++i) {
        // In the local coordinate u the deviation is C u³ + B u² -
        // (B+C) u. Both endpoints are zero. Fixed samples can miss the
        // extremum on an S-curve by enough to exceed the 1 cm budget.
        const double square = 3 * i * cubic - (2 * a + b) * h * h;
        const auto sample = [&](double u) {
            if (u <= 0 || u >= 1)
                return;
            const double value = u * (u - 1) * (cubic * (u + 1) + square);
            worst = std::max(worst, std::abs(value));
        };
        if (std::abs(cubic) < 1e-12) {
            sample(.5);
            continue;
        }
        const double root = std::sqrt(square * square + 3 * cubic * (square + cubic));
        sample((-square + root) / (3 * cubic));
        sample((-square - root) / (3 * cubic));
    }
    return worst;
}
int DeckProfile::pieces() const {
    constexpr auto tolerance = SURFACE_TOLERANCE_M - .00001;
    const double gap = deviation(1);
    int count = clamp(int(std::ceil(std::sqrt(gap / tolerance))), 1, SURFACE_MAX_PIECES);
    while (count < SURFACE_MAX_PIECES && deviation(count) > tolerance)
        ++count;
    return count;
}
void loadDecks(const Json& tile, Point center, vector<Road>& roads, vector<DeckPier>& piers, DeckIndex& index,
               DeckCuts& cuts) {
    const auto registered = index.add(tile);
    const auto inReach = [&](Point p) {
        const auto local = p - center;
        return std::abs(local.x) < City::radius + 240 && std::abs(local.z) < City::radius + 240;
    };
    size_t order = 0;
    for (const auto& chunk : tile.at("chunks")) {
        const int indexed = registered.at(order++);
        const auto& points = chunk.at("st");
        const auto& supports = chunk.at("piers");
        const bool invalid = points.size() % STATION_STRIDE || supports.size() % PIER_STRIDE;
        if (invalid)
            throw std::runtime_error("Invalid expressway station or pier record");
        auto base = section(chunk);
        base.chunk = indexed;
        cuts.add(chunk, inReach);
        const float across = (base.width + 2 * PARAPET_WIDTH) * GIRDER_BOTTOM_SHARE * 2 * PIER_ACROSS_SHARE;
        for (size_t i = STATION_STRIDE; i < points.size(); i += STATION_STRIDE) {
            const auto a = readStation(points, i - STATION_STRIDE), b = readStation(points, i);
            const float span = b.s - a.s;
            const bool skip = !inReach(a.p) || distance(a.p, b.p) < .1f || span <= 0;
            if (skip)
                continue;
            const DeckProfile profile{span, a.height, b.height, a.grade, b.grade};
            const int pieces = profile.pieces();
            for (int j = 0; j < pieces; ++j) {
                const float t = float(j) / pieces, u = float(j + 1) / pieces;
                auto& r = roads.emplace_back(base);
                r.a = mix(a.p, b.p, t);
                r.b = mix(a.p, b.p, u);
                r.y0 = profile.height(t);
                r.y1 = profile.height(u);
                r.rim0 = mix(a.ground, b.ground, t);
                r.rim1 = mix(a.ground, b.ground, u);
                r.station = mix(a.s, b.s, t);
                r.stationSpan = mix(a.s, b.s, u) - r.station;
            }
            for (size_t j = 0; j < supports.size(); j += PIER_STRIDE) {
                const float s = supports.at(j);
                const bool last = i + STATION_STRIDE == points.size();
                const bool within = s >= a.s && (s < b.s || (last && s <= b.s));
                if (!within)
                    continue;
                const float t = (s - a.s) / span;
                const float bottom = supports.at(j + 1).get<float>() - PIER_FOOT;
                const float top = profile.height(t) - base.girder + .05f;
                if (top - bottom < .5f)
                    continue;
                piers.push_back({mix(a.p, b.p, t), unit(b.p - a.p), bottom, top, across});
            }
        }
    }
}
void City::buildDeckPiers(std::span<const DeckPier> candidates) {
    Grid seen(10);
    for (auto pier : candidates) {
        const auto p = pier.p;
        const float half = pier.across * .5f, front = PIER_ALONG * .5f;
        const auto side = left(pier.dir);
        const auto across = side * half, along = pier.dir * front;
        const float radius = length(across + along);
        // The same crossing can be in neighbouring streamed tiles. Only a
        // complete, unoccupied footprint gets both a mesh and a collider.
        const bool clear = crossingGap(p) > radius + .35f && !nearCut(p, radius) &&
                           !blocked(p, pier.bottom + PIER_FOOT, radius) &&
                           !inBuilding(p, pier.bottom + PIER_FOOT);
        if (!clear)
            continue;
        bool conflict = false;
        seen.visit(p, radius + 5, [&](int i) {
            const auto& other = deckPiers[i];
            const bool close =
                distance(other.p, p) < std::min(PIER_ALONG, (other.across + pier.across) * .5f);
            conflict |= close;
        });
        graph.edges.visit(p, radius + 22, [&](int i) {
            const auto& r = graph.roads[i];
            const auto q = nearest(p, r.a, r.b);
            const auto h = r.height(q);
            const bool clearHeight = h >= pier.top || h + rules::clearance < pier.bottom;
            if (clearHeight || conflict)
                return;
            const float gap = distance(q, p);
            const auto n = unit(p - q);
            const float extent = std::abs(dot(n, across)) + std::abs(dot(n, along));
            conflict |= gap < r.laneSpan() * .5f + extent + .32f;
        });
        const std::array<Point, 4> corners{p + along + across, p - along + across, p - along - across,
                                           p + along - across};
        for (const auto q : corners) {
            const auto area = surfaceAt(q);
            const bool road = area == Feature::Carriageway || area == Feature::Junction;
            conflict |= road || inBuilding(q, pier.bottom + PIER_FOOT);
        }
        if (conflict)
            continue;
        pier.bottom = std::min(pier.bottom, terrainHeight(p) - PIER_FOOT);
        seen.add(int(deckPiers.size()), p, p);
        deckPiers.push_back(pier);
        for (size_t i = 0; i < corners.size(); ++i)
            addWall(corners[i], corners[(i + 1) % corners.size()], pier.bottom, pier.top);
    }
}
} // namespace tokyo
