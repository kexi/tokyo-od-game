#include "Kerbs.hpp"

namespace tokyo {
bool CrossingMouth::contains(Point p, float radius) const {
    const auto delta = p - center;
    const float half = rules::CROSSWALK_DEPTH * .5f + rules::MOUTH_SIDE_M;
    return std::abs(dot(delta, across)) < reach + radius &&
           std::abs(dot(delta, left(across))) < half + radius;
}
Kerbs::Kerbs(const City& c) : city(c) {
    for (const auto& crossing : city.crossings) {
        const auto p = crossing.center();
        if (squared(p - city.center) > 650 * 650)
            continue;
        const auto side = crossing.direction();
        const auto half = distance(crossing.a, crossing.b) * .5f;
        const auto width = std::max({half, across(p, side, half, 0, 0, 0), across(p, -side, half, 0, 0, 0)});
        const float reach = width + rules::MOUTH_REACH_M;
        const Point extent{reach + 5, reach + 5};
        grid.add(int(mouths.size()), p - extent, p + extent);
        mouths.push_back({p, side, reach});
    }
}
float Kerbs::across(Point center, Point out, float halfWidth, float laneEdge, float setback,
                    float least) const {
    const auto on = [&](float d) { return city.onSidewalk(center + out * d); };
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
} // namespace tokyo
