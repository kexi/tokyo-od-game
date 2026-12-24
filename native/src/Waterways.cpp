#include "Waterways.hpp"
#include "City.hpp"
#include "Clip.hpp"
#include "Tide.hpp"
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
                    const auto x = mix(a, b, float(j) / n);
                    const auto y = j + 1 == n ? b : mix(a, b, float(j + 1) / n);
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
    // Water with no land in sight is the sea, tidal (waterGeometry.ts: isSea).
    levels.resize(bodies.size(), TK_MEAN);
    tides.resize(bodies.size(), 1);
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
        tides[i] = tidal ? 1.f : 0.f;
    }
    for (size_t i = 0; i < levels.size(); ++i) {
        levels[i] = levels[root(int(i))];
        tides[i] = tides[root(int(i))];
    }
    // The nearest DEM pixel can be the channel bed. Sample the landward
    // strip instead, without carrying an opposite bank across a narrow canal.
    // The crest stands clear of the spring high water, as the shore wall's top (face) does: the
    // ground at the wall then meets the wall's top. Why not the mean water + .45 alone: at high tide
    // that bank lies 0.46 m under the water (Web: max(crest + 0.03, high + WALL_CLEAR)).
    const auto lowestCrest = [&](int basin) {
        return std::max(levels[size_t(basin)] + .45f, high(basin) + WALL_CLEAR);
    };
    vector<float> crest;
    for (const auto& bank : banks) {
        const auto mid = (bank.a + bank.b) * .5f;
        const float water = levels[bank.basin];
        float h = lowestCrest(bank.basin);
        for (int d = 3; d <= BANK_REACH + SHORE_STEP; d += 3) {
            const auto p = mid + bank.out * float(d);
            if (basin(p) >= 0)
                break;
            // A high inland street is only an upper bound on the bank.
            h = std::max(h, city.ground(p) - d * BANK_RAMP);
        }
        constexpr Point pad{BANK_REACH, BANK_REACH};
        Box bounds;
        bounds.add(bank.a);
        bounds.add(bank.b);
        shores.add(int(crest.size()), bounds.lo - pad, bounds.hi + pad);
        crest.push_back(std::min(h, water + LOWLAND + .75f));
    }
    const auto smooth = [&](Point p, const Shore& bank) {
        float total = 0, height = 0;
        shores.visit(p, 0, [&](int i) {
            const auto& other = banks[i];
            const float d = distance(p, (other.a + other.b) * .5f);
            if (d >= BANK_REACH || dot(bank.out, other.out) < .15f)
                return;
            const float weight = (BANK_REACH - d) * distance(other.a, other.b);
            total += weight;
            height += weight * crest[i];
        });
        return total > 0 ? height / total : lowestCrest(bank.basin);
    };
    // Share the two ends of a panel, including the corner where its
    // landward normal turns. A difference here leaves a visible slit.
    const auto key = [](Point p) {
        return packedKey(int(std::round(p.x * 100)), int(std::round(p.z * 100)));
    };
    struct Joint {
        Point back, normal{};
        float height, reach = 2 * Shore::capWidth;
    };
    std::unordered_map<uint64_t, Joint> corners;
    for (const auto& bank : banks)
        for (const auto end : {bank.a, bank.b}) {
            const auto height = smooth(end, bank);
            auto& joint = corners.try_emplace(key(end), Joint{end, {}, height}).first->second;
            joint.height = std::max(joint.height, height);
            joint.normal += bank.out;
        }
    // Intersect adjacent offsets along the bisector. Short or very sharp
    // bends share a shorter miter so the landward face cannot turn inside out.
    for (auto& [_, joint] : corners)
        joint.normal = unit(joint.normal);
    for (const auto& bank : banks) {
        const auto edge = bank.b - bank.a;
        for (const auto end : {bank.a, bank.b}) {
            auto& joint = corners.at(key(end));
            const float across = dot(joint.normal, bank.out);
            const float along = std::abs(dot(joint.normal, unit(edge)));
            const float width = across > 0 ? Shore::capWidth / across : 0.f;
            joint.reach = std::min({joint.reach, width, .45f * length(edge) / std::max(.001f, along)});
        }
    }
    for (auto& [_, joint] : corners)
        joint.back += joint.normal * joint.reach;
    for (auto& bank : banks) {
        const auto& a = corners.at(key(bank.a));
        const auto& b = corners.at(key(bank.b));
        bank.topA = a.height;
        bank.topB = b.height;
        bank.backA = a.back;
        bank.backB = b.back;
    }
}

float Waterways::high(int id) const {
    return levels[size_t(id)] + tides[size_t(id)] * tide::AMPLITUDE;
}
Waterways::Face Waterways::face(int id, float ground) const {
    // Why no longer the former floor of 8 cm over the mean water: the high-water clearance is above
    // it for every basin (a held basin's high water is its level), as the Web's max(crest, high).
    const float high = this->high(id), top = std::max(high + rules::WALL_CLEAR, ground - .14f);
    return {levels[size_t(id)] - rules::WALL_DEPTH, std::min(top, high + rules::WET_LINE), top};
}
std::optional<Waterways::Nearest> Waterways::nearby(Point p, float radius) const {
    std::optional<Nearest> best;
    index.visit(p, radius, [&](int i) {
        const auto& f = patches[size_t(i)];
        Point at = p;
        float d = 0;
        if (!covers(f.points, p)) {
            d = 1e9f;
            for (size_t k = 0; k < 3; ++k) {
                const auto q = nearest(p, f.points[k], f.points[(k + 1) % 3]);
                const bool nearer = distance(p, q) < d;
                if (nearer) {
                    d = distance(p, q);
                    at = q;
                }
            }
        }
        const bool closer = d <= radius && (!best || d < best->distance);
        if (closer)
            best = Nearest{f.basin, at, d};
    });
    return best;
}

float Waterways::bankHeight(Point p, float source) const {
    float height = source;
    shores.visit(p, 0, [&](int i) {
        const auto& bank = banks[i];
        const float t = fraction(p, bank.a, bank.b);
        const auto delta = p - mix(bank.a, bank.b, t);
        const float d = length(delta);
        if (d >= rules::BANK_REACH || dot(delta, bank.out) < -3.f)
            return;
        const float blend = saturate((rules::BANK_REACH - d) / 4.f);
        const float y = mix(bank.topA, bank.topB, t);
        height = std::max(height, mix(source, y, blend * blend * (3 - 2 * blend)));
    });
    return height;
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
