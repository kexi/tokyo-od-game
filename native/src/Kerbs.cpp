#include "Kerbs.hpp"
#include "City.hpp"

namespace tokyo {
bool CrossingMouth::contains(Point p, float radius) const {
    const auto delta = p - center;
    const float half = rules::CROSSWALK_DEPTH * .5f + rules::MOUTH_SIDE_M;
    if (!tactile && dot(delta, across) < -radius)
        return false;
    return std::abs(dot(delta, across)) < reach + radius &&
           std::abs(dot(delta, left(across))) < half + radius;
}
Kerbs::Kerbs(const City& city) {
    for (const auto& crossing : city.crossings) {
        const auto p = crossing.center();
        if (squared(p - city.center) > 650 * 650)
            continue;
        const auto side = crossing.direction();
        const auto half = distance(crossing.a, crossing.b) * .5f;
        const float right = city.kerbAcross(p, side, half, 0, 0, 0);
        const float left = city.kerbAcross(p, -side, half, 0, 0, 0);
        const auto width = std::max({half, right, left});
        const float reach = width + rules::MOUTH_REACH_M;
        const float maxRadius =
            width + rules::CUT_DOWN_FLAT + 2 * (rules::KERB - rules::CROSSWALK_STEP) / rules::PAVEMENT_GRADE;
        const Point extent{maxRadius, maxRadius};
        grid.add(int(mouths.size()), p - extent, p + extent);
        mouths.push_back(
            {p,
             side,
             reach,
             {right, left},
             {std::max(half, right) + rules::CUT_DOWN_FLAT, std::max(half, left) + rules::CUT_DOWN_FLAT}});
    }
    // The end of a planned sidewalk: where it stops at a junction, a side street or a building it
    // drops to the crossing step like a crossing's end (第9条) instead of ending in a raised block.
    // Only its own side is lowered. An end that runs on into paving at kerb height (the next
    // street's plan, PLATEAU's 歩道) is no end; paving a crossing has already lowered is.
    constexpr float none = -100;
    for (const auto& end : city.sidewalkEnds) {
        if (squared(end.center - city.center) > 650 * 650)
            continue;
        const auto beyond = end.center + end.out * (end.edge + end.width * .5f) + end.away * .6f;
        if (city.onSidewalk(beyond) && height(beyond) > rules::KERB - .001f)
            continue;
        const float reach = end.edge + end.width + rules::MOUTH_REACH_M;
        const float maxRadius =
            reach + rules::CUT_DOWN_FLAT + 2 * (rules::KERB - rules::CROSSWALK_STEP) / rules::PAVEMENT_GRADE;
        const Point extent{maxRadius, maxRadius};
        grid.add(int(mouths.size()), end.center - extent, end.center + extent);
        mouths.push_back(
            {end.center, end.out, reach, {end.edge, none}, {end.edge + rules::CUT_DOWN_FLAT, none}, false});
    }
}
float City::kerbAcross(Point start, Point out, float halfWidth, float laneEdge, float setback,
                       float least) const {
    const auto on = [&](float d) { return onSidewalk(start + out * d); };
    constexpr float step = rules::SCAN_STEP;
    auto edge = [&](float hi, bool into) {
        float lo = hi - step;
        for (int i = 0; i < 4; ++i) {
            const auto mid = (lo + hi) * .5f;
            if (on(mid) == into)
                hi = mid;
            else
                lo = mid;
        }
        return hi;
    };
    const auto fallback = halfWidth + setback;
    const float from =
        std::max(0.f, std::min(halfWidth, laneEdge > 0 ? laneEdge : halfWidth) - rules::SCAN_INSIDE);
    // Starting on an island does not count as finding the kerb.
    bool previous = true;
    const int steps = int((halfWidth + rules::REACH_OUT - from) / step);
    for (int i = 0; i <= steps; ++i) {
        const float d = from + i * step;
        const bool paved = on(d);
        const bool enters = paved && !previous;
        previous = paved;
        if (!enters)
            continue;
        const float begin = edge(d, true);
        if (setback == 0)
            return begin;
        const auto need = setback + rules::WALK_CLEAR + rules::FOOT;
        float end = begin + need;
        const int probes = int(std::ceil(need / step));
        for (int j = 1; j <= probes; ++j) {
            const float q = begin + j * step;
            if (on(q))
                continue;
            end = edge(q, false);
            break;
        }
        const float offset = clamp(end - begin - rules::WALK_CLEAR - rules::FOOT, least, setback);
        const float at = std::max(begin + offset, laneEdge + rules::LANE_CLEAR);
        return at < end && on(at) ? at : fallback;
    }
    return fallback;
}
bool Kerbs::clear(Point p, float radius) const {
    bool clear = true;
    grid.visit(p, 0, [&](int index) {
        if (mouths[index].contains(p, radius))
            clear = false;
    });
    return clear;
}
namespace {
struct Plane {
    Point origin{}, slope{};
    float base = rules::KERB;
    float at(Point p) const { return base + dot(slope, p - origin); }
};
using Planes = std::array<Plane, 5>;
Planes planes(const CrossingMouth& m) {
    const auto across = m.across, along = left(across);
    auto ramp = [&](Point axis, float bound) {
        return Plane{m.center, axis * rules::PAVEMENT_GRADE,
                     rules::CROSSWALK_STEP - bound * rules::PAVEMENT_GRADE};
    };
    return {Plane{m.center, {}, rules::CROSSWALK_STEP}, ramp(along, Crossing::halfBreadth),
            ramp(-along, Crossing::halfBreadth), ramp(across, m.flat[0]), ramp(-across, m.flat[1])};
}

struct Face {
    Ring ring;
    Plane height;
};

// Clip both the paving and its exposed edges with the very same two planes.
// Retain a <= b, returning a > b. Insert shared vertices only on a real crossing.
Ring clip(Ring& ring, const Plane& a, const Plane& b) {
    constexpr float tolerance = .00001f;
    const auto side = [&](Point p) {
        const float d = a.at(p) - b.at(p);
        return std::abs(d) < tolerance ? 0.f : d;
    };
    bool lower = false, higher = false;
    for (auto p : ring) {
        lower |= side(p) < 0;
        higher |= side(p) > 0;
    }
    if (!higher)
        return {};
    if (!lower)
        return std::exchange(ring, {});
    Ring keep, outside;
    const bool line = ring.size() == 2;
    auto previous = line ? ring.front() : ring.back();
    float u = side(previous);
    for (auto p : ring) {
        const float v = side(p);
        const bool crosses = (u > 0 && v < 0) || (u < 0 && v > 0);
        if (crosses) {
            const auto joint = mix(previous, p, u / (u - v));
            keep.push_back(joint);
            outside.push_back(joint);
        }
        if (v <= 0)
            keep.push_back(p);
        if (v >= 0)
            outside.push_back(p);
        previous = p;
        u = v;
    }
    ring = std::move(keep);
    return outside;
}

// One crossing takes the maximum of its flat and four slopes. Where crossings
// overlap, keep the lower surface. Subdividing by length would also split all
// the level triangles and make the same junction much more expensive to build.
void lower(Face face, const Planes& cut, vector<Face>& out) {
    auto& polygon = face.ring;
    for (const auto& plane : cut) {
        const bool beyond = std::all_of(polygon.begin(), polygon.end(),
                                        [&](Point p) { return plane.at(p) >= face.height.at(p) - .00001f; });
        if (beyond) {
            out.push_back(std::move(face));
            return;
        }
    }
    for (const auto& plane : cut) {
        auto unchanged = clip(polygon, plane, face.height);
        if (!unchanged.empty())
            out.push_back({std::move(unchanged), face.height});
        if (polygon.empty())
            return;
    }
    for (const auto& plane : cut) {
        auto part = polygon;
        for (const auto& other : cut) {
            if (&plane == &other)
                continue;
            auto lower = clip(part, other, plane);
            const bool tied = lower.empty() && &other < &plane &&
                              std::all_of(
                                  part.begin(), part.end(),
                                  [&](Point p) { return std::abs(plane.at(p) - other.at(p)) < .00001f; });
            if (tied) {
                part.clear();
                break;
            }
            if (part.empty())
                break;
        }
        if (!part.empty())
            out.push_back({std::move(part), plane});
    }
}
} // namespace

float CrossingMouth::height(Point p) const {
    const auto d = p - center;
    const float x = dot(d, across);
    const float step = std::max(
        {0.f, std::abs(dot(d, left(across))) - Crossing::halfBreadth, std::abs(x) - flat[x >= 0 ? 0 : 1]});
    return std::min(rules::KERB, rules::CROSSWALK_STEP + step * rules::PAVEMENT_GRADE);
}
float Kerbs::height(Point p) const {
    float h = rules::KERB;
    grid.visit(p, 0, [&](int id) { h = std::min(h, mouths[id].height(p)); });
    return h;
}
vector<Ring> Kerbs::split(const Ring& piece) const {
    const bool valid = piece.size() >= 2;
    if (!valid)
        return {};
    const auto box = bounds(piece);
    const auto center = box.center();
    const float radius = distance(center, box.lo);
    vector<int> candidates;
    constexpr float slope = (rules::KERB - rules::CROSSWALK_STEP) / rules::PAVEMENT_GRADE;
    grid.visit(center, radius, [&](int id) {
        const auto& m = mouths[id];
        const auto d = center - m.center;
        const float x = dot(d, m.across);
        const bool overlaps = std::abs(x) < radius + m.flat[x >= 0 ? 0 : 1] + slope &&
                              std::abs(dot(d, left(m.across))) < radius + Crossing::halfBreadth + slope;
        if (overlaps)
            candidates.push_back(id);
    });
    if (candidates.empty())
        return {};
    std::sort(candidates.begin(), candidates.end());
    candidates.erase(std::unique(candidates.begin(), candidates.end()), candidates.end());
    vector<Face> faces{{piece, {}}}, next;
    for (int id : candidates) {
        const auto cut = planes(mouths[id]);
        next.clear();
        for (auto& face : faces)
            lower(std::move(face), cut, next);
        faces.swap(next);
    }
    vector<Ring> result;
    if (faces.size() <= 1)
        return result;
    for (auto& face : faces)
        result.push_back(std::move(face.ring));
    return result;
}

std::array<Point, 4> TactileBlock::corners() const {
    constexpr float half = rules::TACTILE_BLOCK * .5f;
    const auto u = left(outward) * half, v = outward * half;
    return {center - u - v, center + u - v, center + u + v, center - u + v};
}
vector<TactileBlock> Kerbs::blocks(const City& city) const {
    constexpr float block = rules::TACTILE_BLOCK;
    constexpr int along = int(rules::TACTILE_HALF_WIDTH / block - .5f + .0001f);
    vector<vector<TactileBlock>> ends;
    for (const auto& mouth : mouths) {
        if (!mouth.tactile)
            continue;
        for (int sign : {1, -1}) {
            const auto out = mouth.across * sign;
            const float from = mouth.begins[sign > 0 ? 0 : 1] + rules::TACTILE_SETBACK;
            auto& end = ends.emplace_back();
            for (int row = 0; row < rules::TACTILE_ROWS + rules::TACTILE_GUIDE; ++row) {
                const bool bars = row >= rules::TACTILE_ROWS;
                const int extent = bars ? 0 : along;
                for (int col = -extent; col <= extent; ++col) {
                    const auto p =
                        mouth.center + out * (from + (row + .5f) * block) + left(out) * (col * block);
                    const TactileBlock tile{p, out, bars};
                    const auto corners = tile.corners();
                    const bool paved = std::all_of(corners.begin(), corners.end(),
                                                   [&](Point q) { return city.onSidewalk(q); });
                    if (paved && !city.nearCut(p, block) && !city.inBuilding(p, city.surfaceHeight(p)))
                        end.push_back(tile);
                }
            }
        }
    }
    std::stable_sort(ends.begin(), ends.end(),
                     [](const auto& a, const auto& b) { return a.size() > b.size(); });
    Grid laid(1);
    vector<TactileBlock> blocks;
    for (const auto& end : ends) {
        const bool fragment = end.size() < rules::TACTILE_END_LEAST;
        if (fragment)
            break;
        // A corner gets one complete end. Partial leftovers read as detached tiles.
        bool occupied = false;
        for (const auto& tile : end)
            laid.visit(tile.center, block * 2, [&](int i) {
                occupied |= squared(blocks[i].center - tile.center) < 2 * block * block;
            });
        if (occupied)
            continue;
        for (const auto& tile : end) {
            laid.add(int(blocks.size()), tile.center, tile.center);
            blocks.push_back(tile);
        }
    }
    return blocks;
}
} // namespace tokyo
