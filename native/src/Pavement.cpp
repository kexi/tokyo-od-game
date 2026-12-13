#include "KerbLayout.hpp"
#include <tuple>

namespace tokyo::kerbside {
namespace {
bool eligible(const Road& road, Point center) {
    const bool local = distance(center, nearest(center, road.a, road.b)) < Layout::range;
    return local && road.layer() == 0 && !road.bridge && !road.tunnel && !road.closed();
}
bool wide(const Road& road) {
    return road.width >= WIDE_ROAD || road.guideClass <= 1;
}
struct Spot {
    Point center, out;
    const Road& road;
    Point edge() const { return center + out * (road.width * .5f); }
    unsigned seed() const { return seedAt(edge()); }
};
bool closeTo(const Ring& points, Point p, float reach) {
    return std::any_of(points.begin(), points.end(), [&](Point q) { return squared(p - q) < reach * reach; });
}
bool offCorner(const City& city, const Spot& spot, float extent) {
    const float gap = CORNER_GAP + extent;
    const auto& r = spot.road;
    for (int side : {1, -1}) {
        const auto& node = city.graph.nodes[r.endNode(side)];
        if (node.junction() && distance(spot.center, node.p) < node.radius + gap)
            return false;
    }
    return city.junctionGap(spot.edge()) >= gap && city.crossingGap(spot.edge()) >= gap;
}
struct Strip {
    Point a, b, out;
    float depth;
    Point at(float inset) const { return (a + b) * .5f + out * inset; }
};
// Follow both surveyed kerb ends. A wide pavement at the centre can
// narrow to a ramp or a side street before the end of a rack.
std::optional<Strip> pavement(const City& city, const Spot& spot, float span, float required, float limit) {
    const auto& road = spot.road;
    const auto along = left(spot.out);
    const auto extent = along * (span * .5f);
    const auto edge = [&](Point p) {
        const float offset = city.kerbAcross(p, spot.out, road.width * .5f, road.laneSpan() * .5f, 0, 0);
        return p + spot.out * offset;
    };
    const auto a = edge(spot.center - extent), b = edge(spot.center + extent);
    if (std::abs(dot(b - a, spot.out)) > .3f)
        return {};
    const auto out = -left(unit(b - a));
    const int alongCount = std::max(2, int(std::ceil(span)));
    float depth = limit;
    const auto paved = [&](Point p) { return city.surfaceAt(p) == Feature::Walk; };
    for (int i = 0; i <= alongCount; ++i) {
        const auto kerb = mix(a, b, float(i) / alongCount);
        for (int j = 0; j <= int(std::ceil(required / .32f)); ++j) {
            const float d = std::min(required, .10f + j * .32f);
            if (!paved(kerb + out * d))
                return {};
        }
        const int steps = int(std::ceil((depth - required) * 10));
        for (int j = 1; j <= steps; ++j) {
            const float d = std::min(depth, required + j * .1f);
            if (paved(kerb + out * d))
                continue;
            depth = required + (j - 1) * .1f;
            break;
        }
    }
    return Strip{a, b, out, depth};
}
void station(Layout& layout, Point station, const Part& part) {
    const bool taxi = &part == &taxiSign;
    const float reach = taxi ? TAXI_STAND_within : MAP_BOARDS_within;
    const auto& city = layout.city;
    const auto& graph = city.graph;
    struct Candidate {
        int distance, index;
        Point p, out;
        unsigned key;
    };
    vector<Candidate> choices;
    std::set<int> seen;
    graph.edges.visit(station, reach + 24, [&](int i) {
        if (!seen.insert(i).second)
            return;
        const auto& r = graph.roads[i];
        if (!eligible(r, city.center) || (taxi && !wide(r)))
            return;
        const int count = int(r.length() / STATION_TRIES_step);
        const auto dir = r.direction();
        for (int j = 0; j < count; ++j) {
            const auto center = (r.a + r.b) * .5f + dir * ((j - .5f * (count - 1)) * STATION_TRIES_step);
            for (int side : {-1, 1}) {
                const Spot spot{center, left(dir) * side, r};
                const float d = distance(spot.edge(), station);
                if (d > reach || !offCorner(city, spot, taxi ? 0 : part.width * .5f))
                    continue;
                choices.push_back({int(std::round(d * 10)), i, center, spot.out, spot.seed()});
            }
        }
    });
    std::sort(choices.begin(), choices.end(), [](const Candidate& a, const Candidate& b) {
        return std::tie(a.distance, a.key) < std::tie(b.distance, b.key);
    });
    std::optional<Point> first;
    const bool second = !taxi && random01(seedAt(station)) < MAP_BOARDS_second;
    for (size_t i = 0; i < std::min<size_t>(STATION_TRIES_most, choices.size()); ++i) {
        const auto& c = choices[i];
        const Spot spot{c.p, c.out, graph.roads[c.index]};
        const float minDepth = taxi ? PASSAGE : PASSAGE + .1f + part.depth;
        const auto strip = pavement(city, spot, taxi ? 1.5f : part.width, minDepth, BIKE_RACK_back);
        if (!strip)
            continue;
        const auto p = strip->at(taxi ? TAXI_STAND_inset : strip->depth - .10f - part.depth * .5f);
        if (distance(p, station) > reach || closeTo(layout.stops, p, BUS_GAP) ||
            (first && distance(p, *first) < MAP_BOARDS_apart))
            continue;
        const auto front = taxi ? left(-strip->out) : -strip->out;
        const auto item = layout.object(part, p, front, c.key);
        if (!layout.fits(item))
            continue;
        layout.install(item);
        if (first || !second)
            return;
        first = p;
    }
}
void rack(Layout& layout, const Spot& spot) {
    const auto seed = spot.seed();
    const auto& city = layout.city;
    if (random01(seed) >= BIKE_RACK_share || !offCorner(city, spot, bikeRack.width * .5f))
        return;
    const auto strip = pavement(city, spot, bikeRack.width, BIKE_RACK_pavement, BIKE_RACK_back);
    if (!strip)
        return;
    const auto front = -strip->out;
    const auto center = strip->at(strip->depth - .02f - bikeRack.depth * .5f);
    if (closeTo(layout.stops, center, BUS_GAP + bikeRack.width * .5f))
        return;
    const auto base = layout.object(bikeRack, center, front, seed);
    if (!layout.fits(base))
        return;
    vector<Item> group{base};
    for (int i = 0; i < rack_bikes; ++i) {
        if (random01(seed + 10 + i) >= BIKE_RACK_filled)
            continue;
        const auto p = center + left(front) * ((i - .5f * (rack_bikes - 1)) * rack_pitch);
        const auto dir = heading(yawOf(front) + pi - rack_turn);
        const auto item = layout.object(bike, p, dir, hash32(seed + 30 + i));
        if (!layout.fits(item))
            return;
        group.push_back(item);
    }
    // Bikes and hoops deliberately share a footprint. Test the group
    // against its neighbours before making any of its sites unavailable.
    for (const auto& item : group)
        layout.install(item);
}
void fenceLine(Layout& layout, const Road& road, int travel, int side, const Ring& ranks) {
    const auto& city = layout.city;
    const auto& node = city.graph.nodes[road.endNode(-travel)];
    if (!node.junction())
        return;
    const bool controlled = node.signal >= 0 || city.crossingGap(node.p) < node.radius + CROSSED_WITHIN;
    if (!controlled)
        return;
    const auto& far = city.graph.nodes[road.endNode(travel)];
    const float end = road.length() - (far.junction() ? far.radius + FENCE_mouth : 0);
    const auto dir = road.direction(travel), out = left(dir) * side;
    const float first = node.radius + 1.2f + FENCE_mouth + FENCE_pitch * .5f;
    const float last = std::min(end, node.radius + FENCE_reach) - FENCE_pitch * .5f;
    vector<Item> row;
    const auto finish = [&] {
        if (row.size() >= FENCE_least)
            for (const auto& part : row)
                layout.install(part);
        row.clear();
    };
    for (int i = 0; first + i * FENCE_pitch <= last; ++i) {
        const auto p = road.start(travel) + dir * (first + i * FENCE_pitch);
        const Spot spot{p, out, road};
        const auto strip = pavement(city, spot, FENCE_pitch, FENCE_pavement, FENCE_pavement);
        if (!strip) {
            finish();
            continue;
        }
        const auto center = strip->at(FENCE_inset);
        const bool busy = closeTo(layout.stops, center, FENCE_busStop) ||
                          closeTo(ranks, center, TAXI_STAND_fence) ||
                          city.crossingGap(center) < FENCE_crosswalk;
        const auto item = layout.object(fence, center, -strip->out, spot.seed());
        if (busy || !layout.fits(item)) {
            finish();
            continue;
        }
        if (!row.empty()) {
            const auto& lastPanel = row.back();
            const auto a = lastPanel.p + left(lastPanel.front) * (side * FENCE_pitch * .5f);
            const auto b = item.p - left(item.front) * (side * FENCE_pitch * .5f);
            const bool discontinuity = distance(a, b) > .08f || std::abs(lastPanel.y - item.y) > .1f;
            if (discontinuity)
                finish();
        }
        row.push_back(item);
    }
    finish();
}
} // namespace
void Layout::stationFacilities() {
    if (stations.empty())
        return;
    for (const auto p : stations) {
        station(*this, p, taxiSign);
        station(*this, p, mapBoard);
    }
    for (const auto& road : city.graph.roads) {
        if (!eligible(road, city.center))
            continue;
        const auto along = road.direction();
        const int count = int(road.length() / BIKE_RACK_spacing);
        for (int i = 0; i < count; ++i) {
            const auto p = (road.a + road.b) * .5f + along * ((i - .5f * (count - 1)) * BIKE_RACK_spacing);
            const auto gap = stationDistance(p);
            if (gap < BIKE_RACK_from || gap > BIKE_RACK_to)
                continue;
            for (int side : {-1, 1})
                rack(*this, {p, left(along) * side, road});
        }
    }
}
void Layout::guardRails() {
    Ring ranks;
    for (const auto& item : city.furniture)
        if (item.part == &taxiSign)
            ranks.push_back(item.p);
    for (const auto& road : city.graph.roads) {
        if (!wide(road) || !eligible(road, city.center))
            continue;
        for (int travel : {1, -1})
            for (int side : {1, -1})
                fenceLine(*this, road, travel, side, ranks);
    }
}
} // namespace tokyo::kerbside
