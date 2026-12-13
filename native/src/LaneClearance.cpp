#include "LaneClearance.hpp"
#include "Traffic.hpp"

namespace tokyo {
namespace {
struct Inset {
    float at, shift;
};
// Allow the lateral controller to finish the shift before the front corner
// arrives. The thresholds here are modelling choices, not road standards.
constexpr float transition = 15.f;
constexpr float gap = .30f;
constexpr float sampleSpacing = .8f;

float constrained(const Road& road, int sign, Point p, float width, float target) {
    // Only an undivided, one-lane street has no neighbouring lane to cross.
    const bool single = road.forward + road.backward == 1;
    const float span = single ? road.width : road.laneWidth(sign);
    const float room = span * .5f - width - .06f;
    if (room <= 0)
        return 0;
    const float offset = dot(p - road.start(sign), left(road.direction(sign))) - road.laneOffset(sign);
    if (std::abs(offset) > room)
        return 0;
    return clamp(target, -room - offset, room - offset);
}

vector<Inset> findInsets(const City& city, const Route& route, VehicleBody body) {
    vector<Inset> insets;
    const float target = body.halfWidth + gap;
    for (size_t i = 1; i < route.path.size(); ++i) {
        const auto step = route.source[i];
        if (!step)
            continue;
        const auto& road = city.graph.roads[step.edge];
        const auto dir = road.direction(step.sign);
        const Point a = route.path[i - 1], b = route.path[i];
        const bool straight = road.layer() == 0 && dot(unit(b - a), dir) > .98f;
        if (!straight)
            continue;
        const auto side = left(dir);
        const int count = std::max(1, int(std::ceil(distance(a, b) / sampleSpacing)));
        for (int j = 0; j < count; ++j) {
            const float t = (float(j) + .5f) / count;
            const auto p = mix(a, b, t);
            const float y = road.height(p) + .06f;
            const auto clear = [&](Point center) {
                return !city.blocked(center, y, target) && !city.onSidewalk(center + side * target) &&
                       !city.onSidewalk(center - side * target);
            };
            if (clear(p))
                continue;
            // At a general obstruction the driver must still stop.
            float best = 0;
            for (int k = 1; k <= 8 && !best; k++) {
                for (const float sign : {-1.f, 1.f}) {
                    const auto shift = constrained(road, step.sign, p, body.halfWidth, sign * .1f * k);
                    if (!shift || !clear(p + side * shift))
                        continue;
                    best = shift;
                    break;
                }
            }
            if (best)
                insets.push_back({mix(route.at[i - 1], route.at[i], t), best});
        }
    }
    return insets;
}
} // namespace

void fitLaneClearance(const City& city, Route& route, VehicleBody body) {
    const auto insets = findInsets(city, route, body);
    if (insets.empty())
        return;
    const auto flat = body.halfLength + 3.5f;
    const auto reach = flat + transition;
    Route corrected;
    corrected.steps = route.steps;
    corrected.append(route.path.front(), route.source.front());
    size_t first = 0;
    for (size_t i = 1; i < route.path.size(); ++i) {
        const auto step = route.source[i];
        const float start = route.at[i - 1], end = route.at[i];
        while (first < insets.size() && insets[first].at < start - reach)
            ++first;
        const bool near = step && first < insets.size() && insets[first].at <= end + reach;
        if (!near) {
            corrected.append(route.path[i], step);
            continue;
        }
        const auto& road = city.graph.roads[step.edge];
        const auto side = left(road.direction(step.sign));
        const int count = std::max(1, int(std::ceil((end - start) / 1.5f)));
        for (int j = 1; j <= count; ++j) {
            const float t = float(j) / count;
            const auto at = mix(start, end, t);
            auto p = mix(route.path[i - 1], route.path[i], t);
            float lo = 0, hi = 0;
            for (size_t k = first; k < insets.size() && insets[k].at <= at + reach; ++k) {
                const float f = saturate((reach - std::abs(insets[k].at - at)) / transition);
                const float delta = insets[k].shift * f * f * (3 - 2 * f);
                lo = std::min(lo, delta);
                hi = std::max(hi, delta);
            }
            const auto shift = constrained(road, step.sign, p, body.halfWidth, lo + hi);
            const auto candidate = p + side * shift;
            const bool safe = road.layer() == 0 && at < route.length() && shift != 0 &&
                              !city.onSidewalk(candidate + side * std::copysign(body.halfWidth, shift)) &&
                              !city.blocked(candidate, road.height(p) + .06f, body.halfWidth + .04f);
            corrected.append(safe ? candidate : p, step);
        }
    }
    route = std::move(corrected);
}

bool clearDeparture(const City& city, Route route, VehicleBody body) {
    // A clear spawn pose alone can put the driver immediately in front of a
    // facade. Use the same within-lane correction as the pilot before ranking it.
    fitLaneClearance(city, route, body);
    const float horizon = std::min(35.f, route.length());
    for (int sample = 1; .5f * sample < horizon; ++sample) {
        const float s = .5f * sample;
        const auto step = route.stepAt(s);
        if (!step)
            continue;
        const auto p = route.sample(s);
        const auto dir = unit(route.sample(s + 1) - route.sample(s - 1));
        const float y = city.graph.roads[step.edge].height(p) + .058f;
        const bool obstructed = city.collision(p, dir, y, body.halfWidth, body.halfLength);
        if (obstructed)
            return false;
    }
    return true;
}
} // namespace tokyo
