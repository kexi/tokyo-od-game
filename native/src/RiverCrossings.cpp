#include "City.hpp"
#include <queue>

namespace tokyo {
using namespace rules;
float deckProfile(float bankA, float bankB, float water, float length, float along) {
    const float t = saturate(along / std::max(.01f, length));
    const float camber = std::min(CAMBER_MAX, length * CAMBER_RATE);
    const float straight = mix(bankA, bankB, t) + 4 * camber * t * (1 - t);
    const float ramped = std::min(bankA + BANK_RAMP * along, bankB + BANK_RAMP * (length - along));
    return std::max(straight, std::min(water + DECK_CLEARANCE, ramped));
}
namespace {
struct Bank {
    float height = 0, along = 0;
    bool found = false;
};
bool surfaceLink(const Road& road) {
    // A ground bridge can end on an lvOrder 1 span over a riverside path.
    // Its bank node is shared, so the approach must continue onto that span.
    return !road.deck && !road.underpass && !road.tunnel;
}
bool atStreetLevel(const Road& road) {
    return surfaceLink(road) && road.elevation == 0;
}
struct CrossingSpan {
    int edge;
    float begin, end, water;
};
std::optional<CrossingSpan> wetSpan(const City& city, int edge) {
    const auto& r = city.graph.roads[edge];
    if (!atStreetLevel(r))
        return {};
    const float length = r.length();
    const int n = std::max(1, int(std::ceil(length / DECK_STEP)));
    int first = n + 1, last = -1;
    float high = -1e6f;
    for (int i = 0; i <= n; ++i) {
        const int basin = city.water.basin(mix(r.a, r.b, float(i) / n));
        if (basin < 0)
            continue;
        first = std::min(first, i);
        last = i;
        // The deck clears the spring high water (Web spanFor: high + DECK_CLEARANCE). Why not the
        // mean level: the 1.3 m girder under a deck at mean + DECK_CLEARANCE dips into a spring tide.
        // Held water has no tide, so high(basin) is its level and those decks stay where they were.
        high = std::max(high, city.water.high(basin));
    }
    if (last < 0)
        return {};
    const bool grazes = first > 0 && last < n && length * (last - first) / n < 15;
    if (grazes && !r.bridge)
        return {};
    return CrossingSpan{edge, length * first / n, length * last / n, high};
}
Bank findBank(const City& city, int edge, int sign, float start) {
    const auto& graph = city.graph;
    const auto& original = graph.roads[edge];
    float offset = sign > 0 ? start : original.length() - start;
    Step step{edge, sign};
    float walked = 0, dry = -1;
    Bank bank;
    std::set<int> visited;
    while (step && visited.insert(step.edge).second) {
        const auto& road = graph.roads[step.edge];
        const auto dir = road.direction(step.sign);
        const float length = road.length() - offset;
        const int n = std::max(1, int(std::ceil(length / DECK_STEP)));
        for (int j = 0; j <= n; ++j) {
            const float d = length * j / n;
            const auto p = road.start(step.sign) + dir * (offset + d);
            if (city.water.basin(p) >= 0)
                continue;
            if (dry < 0)
                dry = walked + d;
            if (walked + d > dry + BANK_REACH)
                return bank;
            const float y = city.ground(p);
            if (!bank.found || y > bank.height + BANK_TOL)
                bank = {y, walked + d, true};
        }
        const auto& node = graph.nodes[road.endNode(step.sign)];
        if (bank.found && node.junction())
            break;
        float best = .4f;
        step = {};
        for (auto continuation : node.out) {
            const auto& next = graph.roads[continuation.edge];
            if (visited.contains(continuation.edge) || !atStreetLevel(next))
                continue;
            const float alignment = dot(dir, next.direction(continuation.sign));
            if (alignment > best) {
                best = alignment;
                step = continuation;
            }
        }
        offset = 0;
        walked += length;
    }
    return bank;
}
} // namespace

void removeViaductPavement(City& city, std::span<const Road> roads) {
    if (city.water.patches.empty())
        return;
    // A viaduct's LOD2 carriageways and median can all lack the road name.
    // Never project these onto the river or its banks. Retain the pavement
    // when a parallel street is present, even with a viaduct overhead.
    Grid grid(32);
    for (size_t i = 0; i < roads.size(); ++i) {
        const auto& r = roads[i];
        if (!r.underpass && !r.tunnel && !r.underground)
            grid.add(int(i), r.a, r.b);
    }
    std::erase_if(city.polygons, [&](const Polygon& area) {
        const bool candidate = area.kind == Feature::Island || area.kind == Feature::Carriageway;
        if (!candidate || area.rings.empty())
            return false;
        const auto& ring = area.rings.front();
        float length = 0, elevated = 0, overWater = 0;
        for (size_t i = 0; i < ring.size(); ++i) {
            const auto a = ring[i], b = ring[(i + 1) % ring.size()];
            const float len = distance(a, b);
            length += len;
            if (len < .01f)
                continue;
            const auto dir = unit(b - a);
            const int n = std::max(1, int(std::ceil(len / SHORE_STEP)));
            for (int k = 0; k < n; ++k) {
                const auto p = mix(a, b, (k + .5f) / n);
                bool street = false, deck = false;
                grid.visit(p, 18, [&](int id) {
                    const auto& r = roads[id];
                    const bool parallel = std::abs(dot(r.direction(), dir)) > .90f;
                    if (!parallel || distance(p, nearest(p, r.a, r.b)) > r.width * .5f + 2)
                        return;
                    street |= !r.deck;
                    deck |= r.deck && r.height(p) > city.ground(p) + 2;
                });
                if (!deck || street)
                    continue;
                elevated += len / n;
                if (city.water.basin(p) >= 0)
                    overWater += len / n;
            }
        }
        return elevated > length * .65f && overWater > length * .25f;
    });
}

void fitRiverCrossings(City& city) {
    if (city.water.patches.empty())
        return;
    auto& graph = city.graph;
    vector<CrossingSpan> spans;
    for (size_t i = 0; i < graph.roads.size(); ++i)
        if (auto span = wetSpan(city, int(i)))
            spans.push_back(*span);
    if (spans.empty())
        return;
    vector<float> floor(graph.nodes.size(), -1e6f);
    std::priority_queue<std::pair<float, int>> pending;
    const auto raise = [&](int node, float y) {
        if (floor[node] >= y)
            return;
        floor[node] = y;
        pending.emplace(y, node);
    };
    for (const auto& span : spans) {
        auto& road = graph.roads[span.edge];
        const auto a = findBank(city, span.edge, -1, span.begin);
        const auto b = findBank(city, span.edge, 1, span.end);
        const float minimum = span.water + DECK_CLEARANCE;
        const float left = a.found ? a.height : b.found ? b.height : minimum;
        const float right = b.found ? b.height : left;
        const float start = std::min(0.f, span.begin - a.along);
        const float end = std::max(road.length(), span.end + b.along);
        const float length = end - start;
        road.bridge = road.waterDeck = true;
        const auto level = [&](float d) {
            const auto profile = deckProfile(left, right, span.water, length, d - start);
            return std::max(minimum, profile);
        };
        raise(road.from, std::max(road.y0, level(0)));
        raise(road.to, std::max(road.y1, level(road.length())));
    }
    // Several survey pieces can meet on a bridge. Propagate only the part
    // of the approach that would otherwise step up at their shared node.
    while (!pending.empty()) {
        auto [h, id] = pending.top();
        pending.pop();
        if (h < floor[id])
            continue;
        for (auto step : graph.nodes[id].out) {
            const auto& r = graph.roads[step.edge];
            if (!surfaceLink(r))
                continue;
            const float next = h - BANK_RAMP * r.length();
            const float existing = step.sign > 0 ? r.y1 : r.y0;
            if (next > existing)
                raise(r.endNode(step.sign), next);
        }
    }
    for (auto& r : graph.roads) {
        if (!surfaceLink(r))
            continue;
        r.y0 = std::max(r.y0, floor[r.from]);
        r.y1 = std::max(r.y1, floor[r.to]);
    }
}
} // namespace tokyo
