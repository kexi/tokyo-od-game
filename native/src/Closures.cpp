#include "Closures.hpp"
#include "Data.hpp"
#include "StreetRules.hpp"

namespace tokyo {
namespace {
double areaKm2(const Ring& ring) {
    double twice = 0;
    for (size_t i = 2; i < ring.size(); ++i)
        twice += cross(ring[i - 1] - ring.front(), ring[i] - ring.front());
    return std::abs(twice) / 2e6;
}
bool interior(Point p, const Ring& ring) {
    if (!inside(p, ring))
        return false;
    auto a = ring.back();
    for (auto b : ring) {
        if (distance(p, nearest(p, a, b)) <= rules::AREA_EDGE)
            return false;
        a = b;
    }
    return true;
}
} // namespace
void Closures::add(int kind, bool area, Ring data) {
    if (data.size() < 2)
        return;
    if (area) {
        const double area = areaKm2(data);
        const bool oversized = area > rules::MAX_CLOSURE_AREA_KM2;
        if (oversized) {
            log("closure_area_implausible", {{"areaKm2", area},
                                             {"maxKm2", rules::MAX_CLOSURE_AREA_KM2},
                                             {"closureKind", kind},
                                             {"x", data.front().x},
                                             {"z", data.front().z}});
            return;
        }
        if (area <= 0)
            return;
        const auto box = bounds(data);
        zones.push_back({std::move(data), box, kind});
        return;
    }
    const int owner = nextId++;
    for (size_t i = 1; i < data.size(); ++i) {
        const auto a = data[i - 1], b = data[i];
        if (squared(b - a) < .01f)
            continue;
        grid.add(int(lines.size()), a, b);
        lines.push_back({a, b, kind, owner});
    }
}
int Closures::restriction(Point a, Point b) const {
    const auto dir = unit(b - a);
    const float parallel = std::cos(rules::REGULATION_DEGREES * rad);
    constexpr float reach = rules::MATCH_DIST;
    const int count = distance(a, b) < 20 ? 1 : 3;
    // A single point can lie inside two adjacent restrictions. Only multiple
    // samples voting for the same record should close a longer street.
    std::array<int, 3> owners{-1, -1, -1};
    for (int i = 0; i < count; ++i) {
        const auto p = mix(a, b, count == 1 ? .5f : .2f + .3f * i);
        float best = reach;
        const Section* hit = nullptr;
        grid.visit(p, reach, [&](int id) {
            const auto& s = lines[id];
            const float gap = distance(p, nearest(p, s.a, s.b));
            if (gap >= best || std::abs(dot(unit(s.b - s.a), dir)) <= parallel)
                return;
            best = gap;
            hit = &s;
        });
        if (!hit)
            continue;
        owners[i] = hit->owner;
        if (std::count(owners.begin(), owners.end(), hit->owner) > count / 2)
            return hit->kind;
    }
    for (const auto& zone : zones) {
        const bool nearby = zone.box.contains((a + b) * .5f, distance(a, b) * .3f);
        if (!nearby)
            continue;
        int votes = 0;
        for (int i = 0; i < count; ++i) {
            const auto p = mix(a, b, count == 1 ? .5f : .2f + .3f * i);
            const bool insideZone = zone.box.contains(p, -rules::AREA_EDGE) && interior(p, zone.ring);
            votes += int(insideZone);
        }
        if (votes > count / 2)
            return zone.kind;
    }
    return 0;
}
} // namespace tokyo
