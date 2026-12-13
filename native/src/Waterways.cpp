#include "Waterways.hpp"
#include "City.hpp"
#include "Clip.hpp"
#include <earcut.hpp>
#include <numeric>

namespace tokyo {
namespace {
bool covers(const Waterways::Footprint& face, Point p) {
    for (size_t i = 0; i < 3; ++i)
        if (cross(face[(i + 1) % 3] - face[i], p - face[i]) > 0)
            return false;
    return true;
}
bool apart(const Box& a, const Box& b) {
    return a.lo.x >= b.hi.x || a.hi.x <= b.lo.x || a.lo.z >= b.hi.z || a.hi.z <= b.lo.z;
}
void triangulate(Waterways& water, const Polygon& body, int basin) {
    vector<vector<std::array<double, 2>>> contour;
    Ring points;
    for (const auto& ring : body.rings) {
        auto& line = contour.emplace_back();
        for (auto p : ring) {
            points.push_back(p);
            line.push_back({p.x, p.z});
        }
    }
    const auto ids = mapbox::earcut<uint32_t>(contour);
    for (size_t i = 0; i < ids.size(); i += 3) {
        Waterways::Footprint tri{points[ids[i]], points[ids[i + 1]], points[ids[i + 2]]};
        const float area = cross(tri[1] - tri[0], tri[2] - tri[0]);
        if (std::abs(area) < .00001f)
            continue;
        if (area > 0)
            std::swap(tri[1], tri[2]);
        Box box;
        for (auto p : tri)
            box.add(p);
        water.index.add(int(water.patches.size()), box.lo, box.hi);
        water.patches.push_back({tri, box, basin});
    }
}
} // namespace

int Waterways::basin(Point p) const {
    int hit = -1;
    index.visit(p, 0, [&](int id) {
        const auto& f = patches[id];
        if (hit < 0 && f.box.contains(p) && covers(f.points, p))
            hit = f.basin;
    });
    return hit;
}
std::optional<float> Waterways::level(Point p) const {
    const int id = basin(p);
    if (id < 0)
        return {};
    return levels[id];
}

void Waterways::build(const City& city) {
    using namespace rules;
    *this = Waterways{};
    vector<const Polygon*> bodies;
    for (const auto& body : city.polygons) {
        if (body.kind != Feature::Water || body.rings.empty())
            continue;
        triangulate(*this, body, int(bodies.size()));
        bodies.push_back(&body);
    }
    // Tile boundaries can bisect a canal. Join its level across the seam
    // and never turn both halves of the tile boundary into retaining walls.
    vector<int> connected(bodies.size());
    std::iota(connected.begin(), connected.end(), 0);
    auto root = [&](int i) {
        while (i != connected[i]) {
            connected[i] = connected[connected[i]];
            i = connected[i];
        }
        return i;
    };
    for (size_t id = 0; id < bodies.size(); ++id) {
        for (const auto& ring : bodies[id]->rings) {
            for (size_t i = 0; i < ring.size(); ++i) {
                const auto a = ring[i], b = ring[(i + 1) % ring.size()];
                const float len = distance(a, b);
                if (len < .01f)
                    continue;
                const auto normal = left(unit(b - a));
                const int n = std::max(1, int(std::ceil(len / SHORE_STEP)));
                for (int j = 0; j < n; ++j) {
                    const auto x = mix(a, b, float(j) / n), y = mix(a, b, float(j + 1) / n);
                    const auto mid = (x + y) * .5f;
                    const int pos = basin(mid + normal * .19f), neg = basin(mid - normal * .19f);
                    if (pos >= 0 && neg >= 0) {
                        connected[root(pos)] = root(neg);
                        continue;
                    }
                    if (pos < 0 && neg < 0)
                        continue;
                    banks.push_back({x, y, pos < 0 ? normal : -normal, int(id)});
                }
            }
        }
    }
    levels.resize(bodies.size(), TK_MEAN);
    vector<vector<float>> samples(bodies.size());
    for (auto& edge : banks) {
        const auto mid = (edge.a + edge.b) * .5f;
        auto& heights = samples[root(edge.basin)];
        for (int d = SAMPLE_STEP; d <= SAMPLE_RADIUS; d += SAMPLE_STEP) {
            const auto q = mid + edge.out * float(d);
            if (basin(q) < 0)
                heights.push_back(city.ground(q));
        }
    }
    for (size_t i = 0; i < samples.size(); ++i) {
        auto& heights = samples[i];
        if (heights.empty())
            continue;
        const auto low = heights.begin() + heights.size() / 10;
        std::nth_element(heights.begin(), low, heights.end());
        // With only the PNG survey, the tidal lowlands use the same mean
        // as the Web fallback. A high or below-sea-level bank can be locked.
        const bool tidal = *low >= 0 && *low < LOWLAND;
        levels[i] = tidal ? TK_MEAN : *low - 1.5f;
    }
    for (size_t i = 0; i < levels.size(); ++i)
        levels[i] = levels[root(int(i))];
}

bool Waterways::clip(const Footprint& tri, vector<Ring>& land) const {
    if (patches.empty())
        return false;
    Box bounds;
    for (const auto p : tri)
        bounds.add(p);
    const auto center = bounds.center();
    const auto extent = bounds.hi - center;
    vector<int> applied;
    bool clipped = false, finished = false;
    index.visit(center, std::max(extent.x, extent.z) + .001f, [&](int i) {
        if (finished)
            return;
        const auto& f = patches[i];
        if (apart(f.box, bounds))
            return;
        if (std::all_of(tri.begin(), tri.end(), [&](Point p) { return covers(f.points, p); })) {
            land.clear();
            clipped = finished = true;
            return;
        }
        for (size_t k = 0; k < 3; ++k) {
            const auto a = f.points[k], d = f.points[(k + 1) % 3] - a;
            const bool outside =
                std::all_of(tri.begin(), tri.end(), [&](Point p) { return cross(d, p - a) >= 0; });
            if (outside)
                return;
        }
        // A long triangle can occupy more than one spatial grid cell.
        if (std::find(applied.begin(), applied.end(), i) != applied.end())
            return;
        applied.push_back(i);
        if (!clipped && land.empty())
            land.emplace_back(tri.begin(), tri.end());
        cutOut(land, f.points);
        clipped = true;
        finished = land.empty();
    });
    return clipped;
}
} // namespace tokyo
