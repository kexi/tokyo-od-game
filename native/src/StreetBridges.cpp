#include "City.hpp"

namespace tokyo {
namespace {
struct End {
    Point p;
    bool bank = false;
    vector<int> links;
    float height = 0;
};
struct Span {
    int road, a, b;
    int other(int node) const { return node == a ? b : a; }
};
} // namespace

vector<Road> streetBridges(std::span<const Road> raised, std::span<const Road> atGrade,
                           const std::function<float(Point)>& height) {
    if (raised.empty())
        return {};
    Grid grid(4);
    vector<End> ends;
    vector<Span> spans;
    auto node = [&](Point p) {
        int found = -1;
        float best = .55f;
        grid.visit(p, best, [&](int i) {
            const auto d = distance(p, ends[i].p);
            if (d >= best)
                return;
            best = d;
            found = i;
        });
        if (found >= 0)
            return found;
        const int id = int(ends.size());
        ends.push_back({p, false, {}});
        grid.add(id, p, p);
        return id;
    };
    std::set<uint64_t> seen;
    for (size_t i = 0; i < raised.size(); ++i) {
        const auto& road = raised[i];
        const int a = node(road.a), b = node(road.b);
        const bool duplicate = a == b || !seen.insert(packedKey(std::min(a, b), std::max(a, b))).second;
        if (duplicate)
            continue;
        for (int id : {a, b})
            ends[id].links.push_back(int(spans.size()));
        spans.push_back({int(i), a, b});
    }
    // A road passing under a deck can touch its centre in the map. Require
    // actual endpoints in both data sets, not proximity to a road segment.
    for (const auto& r : atGrade) {
        const bool street = !r.tunnel && !r.deck && !r.underpass;
        if (!street)
            continue;
        for (const auto p : {r.a, r.b})
            grid.visit(p, 1.f, [&](int i) {
                const bool touches = distance(p, ends[i].p) < 1.f && ends[i].links.size() == 1;
                if (touches)
                    ends[i].bank = true;
            });
    }
    vector<Road> result;
    vector<bool> visited(ends.size()), used(spans.size());
    for (size_t i = 0; i < ends.size(); ++i) {
        const bool start = ends[i].bank && !visited[i];
        if (!start)
            continue;
        vector<int> nodes{int(i)}, interior;
        vector<Span> path;
        int level = 1;
        bool missing = false;
        double sum = 0;
        visited[i] = true;
        for (size_t j = 0; j < nodes.size(); ++j) {
            const int index = nodes[j];
            auto& current = ends[index];
            if (current.bank) {
                current.height = height(current.p);
                sum += current.height;
            } else {
                missing |= current.links.size() == 1;
                interior.push_back(index);
            }
            for (auto edge : current.links) {
                if (used[edge])
                    continue;
                used[edge] = true;
                const auto& span = spans[edge];
                const int next = span.other(index);
                path.push_back({span.road, index, next});
                level = std::max(level, raised[span.road].elevation);
                if (visited[next])
                    continue;
                visited[next] = true;
                nodes.push_back(next);
            }
        }
        const size_t banks = nodes.size() - interior.size();
        const bool complete = !missing && banks >= 2;
        if (!complete)
            continue;
        // Inverse-length weights interpolate a straight span by arclength
        // and give a junction with three or more banks a shared height.
        // A DEM sample between the banks may be the channel 6 m below.
        for (auto id : interior)
            ends[id].height = float(sum / banks);
        for (int pass = 0; pass < 1024; ++pass) {
            float largest = 0;
            for (auto id : interior) {
                auto& point = ends[id];
                double total = 0, weight = 0;
                for (auto edge : point.links) {
                    const auto& other = ends[spans[edge].other(id)];
                    const double w = 1. / distance(point.p, other.p);
                    total += w * other.height;
                    weight += w;
                }
                const float value = float(total / weight);
                largest = std::max(largest, std::abs(point.height - value));
                point.height = value;
            }
            const bool stable = largest < .00001f;
            if (stable)
                break;
        }
        for (const auto& link : path) {
            const auto& a = ends[link.a];
            const auto& b = ends[link.b];
            auto& road = result.emplace_back(raised[link.road]);
            road.a = a.p;
            road.b = b.p;
            road.elevation = level;
            road.landA = a.bank;
            road.landB = b.bank;
            road.y0 = a.height;
            road.y1 = b.height;
        }
    }
    return result;
}

float City::surfaceHeight(Point p) const {
    const float terrain = terrainHeight(p);
    float span = terrain, nearestAxis = 1e6f;
    streetDecks.visit(p, 0, [&](int i) {
        const auto& r = graph.roads[i];
        const auto q = nearest(p, r.a, r.b);
        const float d = distance(p, q);
        const bool over = d < nearestAxis && d < r.envelope() * .5f + 2.f;
        if (!over)
            return;
        nearestAxis = d;
        span = r.height(q);
    });
    return span;
}
} // namespace tokyo
