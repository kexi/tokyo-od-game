#include "City.hpp"

namespace tokyo {
bool Building::covers(Point p) const {
    const bool outside = !box.contains(p);
    if (outside)
        return false;
    bool inside = false;
    for (const auto& [a, b] : walls) {
        const bool spans = (a.z > p.z) != (b.z > p.z);
        const bool crosses = spans && p.x < a.x + (b.x - a.x) * (p.z - a.z) / (b.z - a.z);
        inside ^= crosses;
    }
    return inside;
}

bool openOverStreet(Building& building, const Graph& graph) {
    const bool eligible = building.canopy && !building.walls.empty() && !building.open &&
                          building.top - building.bottom >= rules::clearance + rules::OPEN_SLAB;
    if (!eligible)
        return false;
    const auto& box = building.box;
    float street = -1e6f;
    // A station roof may cross a street far away from its bounding-box centre.
    // Test the real outline and the heights along the covered part of the street.
    graph.edges.visit(box.center(), length(box.hi - box.lo) * .5f + .1f, [&](int id) {
        const auto& r = graph.roads[id];
        const bool onGround = r.surveyWidth > 0 && !r.bridge && !r.deck && !r.underground;
        if (!onGround)
            return;
        const Point u = r.b - r.a;
        for (auto p : {r.a, r.b})
            if (building.covers(p))
                street = std::max(street, r.height(p));
        for (const auto& [a, b] : building.walls) {
            const Point v = b - a;
            const float denominator = cross(u, v);
            const bool parallel = std::abs(denominator) < 1e-5f;
            if (parallel)
                continue;
            const float t = cross(a - r.a, v) / denominator, s = cross(a - r.a, u) / denominator;
            const bool meets = t >= 0 && t <= 1 && s >= 0 && s <= 1;
            if (meets)
                street = std::max(street, mix(r.y0, r.y1, t));
        }
    });
    const float underside = building.top - rules::OPEN_SLAB;
    const bool clear = street > -1e6f && underside - street >= rules::clearance;
    if (!clear)
        return false;
    building.open = true;
    building.bottom = underside;
    for (auto& face : building.faces)
        for (auto& y : face.y)
            y = std::max(y, underside);
    return true;
}

void City::buildRailway() {
    // The map supplies the elevated alignment, not the deck elevation. A local
    // envelope keeps the slab above a street even if the DEM drops underneath it.
    auto level = [&](Point p) {
        float surface = ground(p);
        graph.edges.visit(p, 16, [&](int i) {
            const auto& road = graph.roads[i];
            const bool close =
                !road.deck && !road.underground &&
                distance(p, nearest(p, road.a, road.b)) < road.width * .5f + RailSpan::halfWidth + 3.f;
            if (close)
                surface = std::max(surface, road.height(p));
        });
        return surface + rules::clearance + RailSpan::depth + .7f;
    };
    Grid placed(16);
    auto support = [&](Point p, Point d, float y) {
        const auto site = surfaceAt(p);
        const bool street = site == Feature::Carriageway || site == Feature::Junction ||
                            site == Feature::Walk || roadGap(p) < 2.05f || junctionGap(p) < 2;
        if (street)
            return;
        const float base = ground(p) - .48f;
        const bool tooShort = y < base + 3 || blocked(p, base + .5f, 1.3f);
        if (tooShort)
            return;
        bool near = false;
        placed.visit(p, 7, [&](int i) { near |= distance(p, piers[i].p) < 7; });
        if (near)
            return;
        placed.add(int(piers.size()), p, p);
        piers.push_back({p, d, base, y - RailSpan::depth});
        const auto l = left(d);
        for (int sign : {-1, 1}) {
            const auto edge = p + l * (sign * .69f);
            addWall(edge - d * .71f, edge + d * .71f, base, y);
            const auto end = p + d * (sign * .71f);
            addWall(end - l * .69f, end + l * .69f, base, y);
        }
    };
    for (const auto& area : polygons) {
        const bool overhead = area.kind == Feature::Track;
        if (!overhead)
            continue;
        for (const auto& ring : area.rings)
            for (size_t i = 1; i < ring.size(); ++i) {
                const auto start = ring[i - 1], finish = ring[i];
                const float len = distance(start, finish);
                const bool nearby =
                    len > .18f && len < 1800 && distance(center, nearest(center, start, finish)) < 1150;
                if (!nearby)
                    continue;
                const int pieces = std::max(1, int(std::ceil(len / 14)));
                Point a = start;
                float y0 = level(a);
                for (int k = 1; k <= pieces; ++k) {
                    const Point b = mix(start, finish, float(k) / pieces);
                    const float y1 = level(b);
                    spans.add(int(rails.size()), a, b);
                    rails.push_back({a, b, y0, y1});
                    support((a + b) * .5f, unit(b - a), (y0 + y1) * .5f);
                    a = b;
                    y0 = y1;
                }
            }
    }
}

float City::ceiling(Point p, float margin) const {
    float ceiling = 1e6f;
    viaducts.visit(p, margin, [&](int i) {
        const auto& road = graph.roads[i];
        const auto q = nearest(p, road.a, road.b);
        const bool over = distance(p, q) < road.width * .5f + rules::PARAPET_WIDTH + margin;
        if (over)
            ceiling = std::min(ceiling, road.height(q) - road.girder);
    });
    spans.visit(p, RailSpan::halfWidth + margin, [&](int i) {
        const auto& rail = rails[i];
        const bool over = distance(p, nearest(p, rail.a, rail.b)) < RailSpan::halfWidth + margin;
        if (over)
            ceiling = std::min(ceiling, rail.height(p) - RailSpan::depth);
    });
    roofs.visit(p, margin, [&](int i) {
        const auto& b = buildings[i];
        if (b.covers(p))
            ceiling = std::min(ceiling, b.bottom);
    });
    return ceiling;
}
} // namespace tokyo
