#include "City.hpp"
#include "RoadPaint.hpp"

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

std::optional<float> Building::roofAt(Point p) const {
    if (!box.contains(p))
        return std::nullopt;
    if (faces.empty())
        return covers(p) ? std::optional(top) : std::nullopt;
    std::optional<float> roof;
    for (const auto& tri : faces) {
        const Point u = tri.p[1] - tri.p[0], v = tri.p[2] - tri.p[0], w = p - tri.p[0];
        const float area = cross(u, v);
        // A wall seen from above: no plan to hold a point.
        const bool edgeOn = std::abs(area) < 1e-4f;
        if (edgeOn)
            continue;
        const float s = cross(w, v) / area, t = cross(u, w) / area;
        const bool holds = s >= 0 && t >= 0 && s + t <= 1;
        if (!holds)
            continue;
        const float y = tri.y[0] + (tri.y[1] - tri.y[0]) * s + (tri.y[2] - tri.y[0]) * t;
        roof = std::max(roof.value_or(y), y);
    }
    return roof;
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
    const float reach = length(box.hi - box.lo) * .5f + graph.fit.maxShift + .1f;
    graph.edges.visit(box.center(), reach, [&](int id) {
        const auto& r = graph.roads[id];
        const bool onGround = r.surveyWidth > 0 && !r.bridge && !r.deck && !r.underground;
        if (!onGround)
            return;
        // By the GSI line, as the Web's openOverStreets. Why not the fitted one the street is drawn on: moved
        // 2.9 m into the outline of 汐留入口's 料金所, it raised the roof as a slab in the air over the ramp.
        const Point start = graph.surveyed(r.from), end = graph.surveyed(r.to), u = end - start;
        if (building.covers(start))
            street = std::max(street, r.y0);
        if (building.covers(end))
            street = std::max(street, r.y1);
        for (const auto& [a, b] : building.walls) {
            const Point v = b - a;
            const float denominator = cross(u, v);
            const bool parallel = std::abs(denominator) < 1e-5f;
            if (parallel)
                continue;
            const float t = cross(a - start, v) / denominator, s = cross(a - start, u) / denominator;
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
            addWall(edge - d * .71f, edge + d * .71f, base, y, Struck::Ground);
            const auto end = p + d * (sign * .71f);
            addWall(end - l * .69f, end + l * .69f, base, y, Struck::Ground);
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

float City::rainCover(Point p, float y) const {
    // The lowest ceiling may be below a camera between two decks. Keep looking
    // up, and feather the transition at the drip line as the camera moves.
    constexpr float edge = .85f;
    float cover = 0;
    const auto under = [&](float underside, float margin) {
        const bool above = y < underside;
        if (above)
            cover = std::max(cover, clamp(.5f + margin / (2 * edge), 0.f, 1.f));
    };
    viaducts.visit(p, edge, [&](int i) {
        const auto& r = graph.roads[i];
        const auto q = nearest(p, r.a, r.b);
        under(r.height(q) - r.girder, r.width * .5f + rules::PARAPET_WIDTH - distance(p, q));
    });
    streetDecks.visit(p, edge, [&](int i) {
        const auto& r = graph.roads[i];
        const auto q = nearest(p, r.a, r.b);
        under(r.height(q) - r.girder, r.deckSpan() * .5f - distance(p, q));
    });
    spans.visit(p, RailSpan::halfWidth + edge, [&](int i) {
        const auto& rail = rails[i];
        const auto q = nearest(p, rail.a, rail.b);
        under(rail.height(q) - RailSpan::depth, RailSpan::halfWidth - distance(p, q));
    });
    roofs.visit(p, 0, [&](int i) {
        const auto& b = buildings[i];
        const bool sheltered = y < b.bottom && b.covers(p);
        if (sheltered)
            cover = 1.f;
    });
    return cover;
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

namespace {
std::optional<RetainingWall::End> retainingEnd(const City& city, const Road& road, Point middle,
                                               Point outward) {
    const auto normal = unit(outward);
    const auto edge = middle + outward * (road.width * .5f);
    const auto upper = road.height(middle);
    float lower = upper, span = 14;
    city.roadBeds.visit(edge, 7, [&](int i) {
        const auto& other = city.graph.roads[i];
        const bool parallel = other.layer() == 0 && !other.bridge && !other.tunnel && &other != &road &&
                              std::abs(dot(road.direction(), other.direction())) > .88f;
        if (!parallel)
            return;
        const auto q = nearest(edge, other.a, other.b);
        const float gap = dot(q - edge, normal) - other.width * .5f;
        const float beyond = std::abs(dot(q - edge, other.direction()));
        if (gap < .5f || gap >= span || beyond > 1.5f)
            return;
        span = gap;
        lower = other.height(q);
    });
    // An ordinary verge can absorb the grade. Reserve a concrete face for
    // two stacked streets with too little ground between them.
    if (upper - lower < std::max(1.35f, span * .25f))
        return {};
    const float reach = std::min(5.2f, span * .7f);
    const int steps = int(std::floor((reach - .42f) / .4f));
    for (int i = 0; i <= steps; ++i) {
        const float width = reach - .4f * i;
        const auto face = edge + normal * width;
        const bool clear = city.roadGap(face) >= .45f && !city.nearCut(face, .4f) &&
                           !city.inBuilding(face, upper) && !city.blocked(face, upper, .22f) &&
                           !city.water.level(face) && city.ceiling(face, .2f) > upper + 1.2f;
        if (clear)
            return RetainingWall::End{edge, face, upper + Kerbs::roadLift + rules::KERB, lower};
    }
    return {};
}
} // namespace
void City::buildRetainingWalls() {
    Grid joints(4);
    vector<RetainingWall::End> corners;
    const auto join = [&](RetainingWall::End end) {
        const auto out = unit(end.face - end.edge);
        bool joined = false;
        joints.visit(end.face, .95f, [&](int i) {
            const auto& corner = corners[i];
            const bool matches =
                !joined && distance(corner.face, end.face) < .95f && distance(corner.edge, end.edge) < .85f &&
                std::abs(corner.upper - end.upper) < .15f && dot(out, unit(corner.face - corner.edge)) > .9f;
            if (matches) {
                end = corner;
                joined = true;
            }
        });
        if (!joined) {
            joints.add(int(corners.size()), end.face, end.face);
            corners.push_back(end);
        }
        return end;
    };
    const auto clear = [&](const auto& a, const auto& b) {
        const float span = distance(a.face, b.face);
        if (span < .3f || span > 4)
            return false;
        const int samples = int(std::ceil(span / .35f));
        for (int i = 0; i <= samples; ++i) {
            const auto t = float(i) / samples;
            const auto p = mix(a.face, b.face, t);
            const auto y = mix(a.upper, b.upper, t);
            const bool obstructed = roadGap(p) < .4f || !kerbs.clear(p, .4f) || nearCut(p, .4f) ||
                                    inBuilding(p, y) || blocked(p, y, .25f) || water.level(p);
            if (obstructed)
                return false;
        }
        return true;
    };
    for (const auto& road : graph.roads) {
        const auto mid = (road.a + road.b) * .5f;
        const bool local = road.layer() == 0 && !road.bridge && !road.tunnel &&
                           squared(mid - center) < 640 * 640 && road.length() >= 2;
        if (!local)
            continue;
        const auto a = streetCorner(graph, road, road.from).across;
        const auto b = streetCorner(graph, road, road.to).across;
        const int n = int(std::ceil(road.length() / 2.5f));
        for (int side : {1, -1}) {
            std::optional<RetainingWall::End> previous;
            for (int i = 0; i <= n; ++i) {
                const auto t = float(i) / n;
                auto end = retainingEnd(*this, road, mix(road.a, road.b, t), mix(a, b, t) * side);
                if (end && (i == 0 || i == n))
                    end = join(*end);
                const auto start = previous;
                previous = end;
                if (!start || !end || !clear(*start, *end))
                    continue;
                const auto p = start->face, q = end->face;
                Box box;
                for (const auto v : {start->edge, end->edge, p, q})
                    box.add(v);
                constexpr Point pad{6, 6};
                terraces.add(int(retaining.size()), box.lo - pad, box.hi + pad);
                retaining.push_back({*start, *end});
            }
        }
    }
    for (const auto& [a, b] : retaining)
        addWall(a.face, b.face, std::min(a.lower, b.lower) - .5f, std::max(a.upper, b.upper) + .9f,
                Struck::Ground);
}
std::optional<float> City::terraceHeight(Point p) const {
    std::optional<float> result;
    terraces.visit(p, 0, [&](int i) {
        const auto& [a, b] = retaining[i];
        // The top is the same pair of triangles as in the Metal mesh.
        // Projection onto the road alone loses the outer edge on bends.
        const auto probe = [&](Point v, Point w, Point x, float y0, float y1) {
            const auto det = cross(w - v, x - v);
            if (std::abs(det) < .0001f)
                return;
            const float u = cross(p - v, x - v) / det, t = cross(w - v, p - v) / det;
            if (u >= 0 && t >= 0 && u + t <= 1)
                result = mix(y0, y1, t);
        };
        probe(b.edge, b.face, a.edge, b.upper, a.upper);
        probe(a.edge, a.face, b.face, a.upper, b.upper);
    });
    return result;
}
} // namespace tokyo
