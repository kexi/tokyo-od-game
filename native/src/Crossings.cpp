#include "City.hpp"

namespace tokyo {
namespace {
bool visibleStreet(const Road& r) {
    return r.layer() == 0 && !r.tunnel && !r.underground;
}
// The native graph subdivides long lines for streaming and for the terrain
// profile. The web rule about segment ends refers to actual street ends.
bool atEnd(const Graph& g, const Road& r, Point p) {
    for (int id : {r.from, r.to}) {
        const auto& node = g.nodes[id];
        if (distance(node.p, p) >= rules::CROSSWALK_END)
            continue;
        if (node.out.size() != 2)
            return true;
        const auto a = node.out[0], b = node.out[1];
        const bool corner = dot(g.roads[a.edge].direction(a.sign), g.roads[b.edge].direction(b.sign)) > -.7f;
        if (corner)
            return true;
    }
    return false;
}
// The centreline of a divided street can be 10 m off the surveyed centre
// of a long crossing. An uninterrupted, level PLATEAU road with an island
// is stronger evidence of the full width than a single narrow road ribbon.
bool onPavement(const City& city, const Crossing& raw) {
    const auto p = raw.center();
    const float h = city.surfaceHeight(p);
    const int steps = std::max(6, int(std::ceil(distance(raw.a, raw.b))));
    int roads = 0, gaps = 0;
    for (int i = 0; i < steps; ++i) {
        const auto q = mix(raw.a, raw.b, (i + .5f) / steps);
        const auto kind = city.surfaceAt(q);
        const bool road = kind == Feature::Carriageway || kind == Feature::Junction;
        const bool off = !road && kind != Feature::Walk && kind != Feature::Island;
        const bool cut =
            std::abs(city.surfaceHeight(q) - h) > 1.1f || city.nearCut(q) || city.inBuilding(q, h);
        if (cut || (off && ++gaps > 1))
            return false;
        roads += int(road);
    }
    return roads >= steps * .6f;
}
float reachKerb(const City& city, Point p, Point d, float half) {
    float end = half;
    const auto next = [&](float reach) { return city.surfaceAt(p + d * reach); };
    while (end > 1.5f && city.onSidewalk(p + d * end))
        end -= rules::SCAN_STEP;
    const int scans = int(std::ceil((half + 5 - end) / rules::SCAN_STEP));
    for (int i = 0; i < scans; ++i) {
        const float t = end + i * rules::SCAN_STEP;
        const auto surface = next(t);
        if (surface == Feature::Walk || surface == Feature::Island)
            return t - .5f * rules::SCAN_STEP;
        const bool asphalt = surface == Feature::Carriageway || surface == Feature::Junction;
        if (!asphalt)
            break;
    }
    return end;
}
// Sample the outside edge of the last stripe across its breadth. A
// survey endpoint may be beyond a diagonal kerb or on an unmapped lot.
float supported(const City& city, Point centre, Point d, float end) {
    constexpr float step = rules::SCAN_STEP;
    for (int i = 0; i <= 10; ++i) {
        const float reach = end - i * step;
        if (reach < 1.5f)
            break;
        bool complete = true;
        for (int k = -3; k <= 3; ++k) {
            const auto p = centre + d * (reach - .42f) + left(d) * (k * Crossing::halfBreadth / 4);
            const auto area = city.surfaceAt(p);
            const bool paved = area == Feature::Carriageway || area == Feature::Junction ||
                               area == Feature::Island || area == Feature::Walk;
            if (paved || city.roadGap(p) <= .3f)
                continue;
            complete = false;
            break;
        }
        if (complete)
            return reach;
    }
    return end;
}
bool atGrade(const City& city, const Crossing& raw) {
    const auto p = raw.center();
    const auto h = city.surfaceHeight(p);
    const auto half = distance(p, raw.a);
    // Without an owning street a polygon over an embankment can belong to
    // the deck above. A descending ramp may still be flanked by parapets.
    const bool uncertainHeight =
        std::abs(h - city.terrainHeight(p)) > .8f || std::abs(h - city.ground(p)) > 1.1f;
    if (uncertainHeight)
        return false;
    bool separated = false;
    city.graph.edges.visit(p, half + 9, [&](int i) {
        const auto& road = city.graph.roads[i];
        if (!road.deck || separated)
            return;
        const auto q = nearest(p, road.a, road.b);
        const auto edge = nearest(q, raw.a, raw.b);
        const auto foot = nearest(edge, road.a, road.b);
        const bool intersects = distance(edge, foot) < .5f * road.width + Crossing::halfBreadth;
        separated = intersects && std::abs(road.height(foot) - h) < rules::clearance;
    });
    return !separated;
}
std::optional<Crossing> match(const Graph& g, const Crossing& raw, const City* city) {
    const auto p = raw.center(), across = raw.direction();
    const float half = distance(raw.a, raw.b) * .5f;
    const bool paved = city && onPavement(*city, raw);
    int best = -1;
    float score = 1e6f;
    g.edges.visit(p, rules::CROSSWALK_SNAP, [&](int i) {
        const auto& r = g.roads[i];
        if (!visibleStreet(r))
            return;
        const auto dir = r.direction(), q = nearest(p, r.a, r.b);
        const float alignment = std::abs(dot(dir, across)), gap = distance(p, q);
        const bool misses = alignment >= rules::CROSSWALK_DOT || gap > rules::CROSSWALK_SNAP ||
                            gap > half + 1 || std::abs(dot(q - p, dir)) > (paved ? 1.8f : .15f);
        if (misses || (!paved && atEnd(g, r, q)))
            return;
        const float cost = gap + alignment * 4;
        if (cost >= score)
            return;
        best = i;
        score = cost;
    });
    if (best < 0) {
        // Small streets can be missing from the vector centreline layer.
        // A complete, level carriageway is independent corroboration. Do not
        // attach the line to a perpendicular street or to an elevated deck.
        if (!paved || city->roadGap(p) < .5f || !atGrade(*city, raw))
            return {};
        const auto a = supported(*city, p, -across, reachKerb(*city, p, -across, half));
        const auto b = supported(*city, p, across, reachKerb(*city, p, across, half));
        return Crossing{p - across * a, p + across * b};
    }
    const auto& road = g.roads[best];
    const auto q = nearest(p, road.a, road.b), n = left(road.direction());
    const auto axis = dot(n, across) < 0 ? -n : n;
    if (paved && road.elevation == 0) {
        // A survey can follow two differently angled approaches. Keep the
        // measured normal where a further rotation would miss the median.
        const auto d = dot(across, axis) > .98f ? across : axis;
        const float a = supported(*city, p, -d, reachKerb(*city, p, -d, half));
        const float b = supported(*city, p, d, reachKerb(*city, p, d, half));
        return Crossing{p - d * a, p + d * b, -1, best};
    }
    float high = road.width * .5f, low = -high;
    // One JARTIC line can cross two separately mapped carriageways.
    // Only extend across a parallel road actually intersected by that line.
    g.edges.visit(p, half + 1, [&](int i) {
        const auto& r = g.roads[i];
        const float along = dot(q - r.a, r.direction());
        const bool parallel = i != best && visibleStreet(r) && r.elevation == road.elevation &&
                              std::abs(dot(axis, r.direction())) < .25f && along >= 0 &&
                              along <= r.length() && std::abs(r.height(q) - road.height(q)) < 1;
        if (!parallel)
            return;
        const float offset = dot(r.a - q, left(r.direction())) / dot(axis, left(r.direction()));
        const bool sameWalk = std::abs(dot(q - p, axis) + offset) <= half + 1 &&
                              std::abs(offset) <= (r.width + road.width) * .5f + 7;
        if (!sameWalk)
            return;
        low = std::min(low, offset - r.width * .5f);
        high = std::max(high, offset + r.width * .5f);
    });
    if (city) {
        const auto centre = q + axis * ((low + high) * .5f);
        const float radius = (high - low) * .5f;
        const auto reach = [&](Point out) {
            const float at = city->kerbAcross(centre, out, radius, 0, 0, 0);
            return road.elevation ? std::min(at, road.envelope() * .5f) : std::min(at, radius);
        };
        return Crossing{centre - axis * reach(-axis), centre + axis * reach(axis), -1, best};
    }
    return Crossing{q + axis * low, q + axis * high, -1, best};
}
} // namespace
vector<Crossing> Graph::matchCrossings(std::span<const Crossing> raw, const City* city) const {
    vector<Crossing> result;
    Grid seen(12);
    for (const auto& source : raw) {
        const auto c = match(*this, source, city);
        if (!c)
            continue;
        const auto p = c->center();
        bool duplicate = false;
        seen.visit(p, rules::CROSSWALK_APART, [&](int i) {
            const auto& other = result[i];
            const bool same = std::abs(dot(other.direction(), c->direction())) > .9f &&
                              distance(p, other.center()) < rules::CROSSWALK_APART;
            duplicate |= same;
        });
        if (duplicate)
            continue;
        seen.add(int(result.size()), p, p);
        result.push_back(*c);
    }
    return result;
}
} // namespace tokyo
