#include "City.hpp"
#include "LanePlan.hpp"
#include "SignalLaw.hpp"

namespace tokyo {
namespace {
// The painted ends may be several metres inside the carriageway in a second survey.
// Walk out along its axis until the entire waiting person clears the running lanes.
std::optional<Point> waitPoint(const City& city, Point origin, Point out) {
    for (int i = 0; i <= 32; ++i) {
        const auto p = origin + out * (.25f * i);
        const auto surface = city.surfaceAt(p);
        const bool walkway = surface == Feature::Walk || surface == Feature::Island;
        const bool uncharted = !surface && i >= 5 && city.junctionGap(p) > .45f;
        if ((!walkway && !uncharted) || city.roadGap(p) < .60f)
            continue;
        const bool clear = !city.nearCut(p, .42f) && !city.blocked(p, city.surfaceHeight(p), .42f);
        if (clear)
            return p;
    }
    return {};
}

Ring refugePoints(const City& city, Point a, Point b) {
    Ring result{a};
    const float length = distance(a, b);
    const auto dir = unit(b - a);
    float begin = -1;
    for (int sample = 1; sample * .5f < length; ++sample) {
        const float along = sample * .5f;
        const auto p = a + dir * along;
        const bool safe = city.surfaceAt(p) == Feature::Island && city.roadGap(p) > .62f &&
                          !city.nearCut(p, .48f) && !city.blocked(p, city.surfaceHeight(p), .48f);
        if (safe) {
            if (begin < 0)
                begin = along;
            continue;
        }
        const bool refuge = begin >= 4 && along - begin >= 1 && length - along >= 4;
        if (refuge)
            result.push_back(a + dir * ((begin + along - .5f) * .5f));
        begin = -1;
    }
    result.push_back(b);
    return result;
}
} // namespace

void City::buildWalkways() {
    walkLegs.clear();
    for (auto& c : crossings) {
        const bool nearby = distance(c.center(), center) < 780;
        if (!nearby)
            continue;
        const auto d = c.direction();
        const auto start = waitPoint(*this, c.a, -d), finish = waitPoint(*this, c.b, d);
        if (!start || !finish)
            continue;
        // Waiting positions can be behind a wide kerb or over an uncharted
        // shoulder, so do not extend the painted footprint to the walkers.
        if (c.signal < 0)
            continue;
        const auto& signal = graph.signals[c.signal];
        const auto seconds = signal.walkDuration(d) - .6f;
        const auto points = refugePoints(*this, *start, *finish);
        for (size_t i = 1; i < points.size(); ++i) {
            const auto a = points[i - 1], b = points[i];
            const float speed = distance(a, b) / seconds;
            // A walker who cannot clear this phase would wait on the kerb forever.
            bool crossesCut = false;
            const float span = distance(a, b);
            for (float t = 0; openCuts && t <= span && !crossesCut; t += .5f)
                crossesCut = nearCut(mix(a, b, t / span), .3f);
            const bool possible = !crossesCut && speed <= 1.72f && span >= 5;
            if (possible)
                walkLegs.push_back({a, b, c.signal, speed});
        }
    }
    kerbs = Kerbs(*this);
}

float City::walkingHeight(Point p, bool crossing) const {
    const auto terrace = terraceHeight(p);
    if (terrace)
        return *terrace;
    const auto base = surfaceHeight(p);
    const auto kind = surfaceAt(p);
    const bool paved = kind == Feature::Walk || kind == Feature::Island;
    if (paved)
        return base + Kerbs::roadLift + kerbs.height(p) + rules::TACTILE_LIFT;
    const bool road = crossing || kind == Feature::Carriageway || kind == Feature::Junction;
    if (road)
        return base + Kerbs::roadLift + rules::CROSSWALK_STEP;
    float h = base - (survey.terrain.empty() ? .032f : .26f);
    aprons.visit(p, 0, [&](int id) {
        const auto& item = furniture[id];
        if (item.onApron(p))
            h = std::max(h, item.y);
    });
    return h;
}

float City::footHeight(Point p) const {
    return walkingHeight(p, roadGap(p) <= 0 || junctionGap(p) <= 0);
}

float City::crossingGap(Point p) const {
    float gap = 100;
    for (const auto& crossing : crossings) {
        const auto centre = nearest(p, crossing.a, crossing.b);
        gap = std::min(gap, distance(p, centre) - Crossing::halfBreadth);
    }
    return gap;
}

namespace {
// Where, from `from` along `route` on, it lies out of the lane it came along a yellow-lined street
// (進路変更禁止) in, to `drift` of the lines: how far the car runs off its path in a curve. A goal a metre or
// two into a side street lies inside the box of the avenue it leaves, short of the avenue's kerb lane: the
// curve of the turn toward it swings from that lane across the line, and the car stopped there without ever
// turning (外堀通り, start 1 trip 50 of check-mac-trips' recorded list). Why not SegmentLaw run along the
// route: it leaves out a path more than LANE_CHANGE_ALIGN's 37° across the street, and the car, turning later
// than its path, was still under that. Why not every stop on a curve: off a yellow line the check books
// nothing, and those stops would all move.
vector<float> offYellowLane(const Graph& graph, const Route& route, float from) {
    constexpr float stride = .5f, drift = .3f;
    struct Held {
        Step step;
        int lane;
    };
    vector<float> off;
    std::optional<Held> held;
    const int count = int((route.length() - from) / stride);
    for (int i = 0; i <= count; ++i) {
        const float s = from + float(i) * stride;
        const auto m = graph.locate(route.sample(s), lawLocateM, route.tangent(s));
        const bool isYellow = m && graph.roads[m.step.edge].noChange;
        if (!isYellow) {
            held.reset();
            continue;
        }
        const auto& road = graph.roads[m.step.edge];
        const bool isSame = held && sameSegment(graph, held->step, held->step.sign, m.step, m.step.sign);
        if (!isSame) {
            held = Held{m.step, laneOf(road, m.step.sign, m.side)};
            continue;
        }
        const bool isInLane = laneOf(road, m.step.sign, m.side - drift) == held->lane &&
                              laneOf(road, m.step.sign, m.side + drift) == held->lane;
        if (!isInLane)
            off.push_back(s);
    }
    return off;
}
} // namespace

void City::prepareArrival(Route& route, Point goal) const {
    const bool local = !route.empty() && distance(route.path.back(), goal) < Route::arrivalRadius;
    if (!local)
        return;
    // The destination pin often sits at the middle of a junction. Stop on the
    // approach if the bonnet or tail would still cover a pedestrian crossing.
    const float total = route.length();
    // A stop up to this far past such a place is still on the same curve.
    constexpr float yellowReach = bendTrimM + 4;
    const auto offLane = offYellowLane(graph, route, std::max(0.f, total - 40 - yellowReach));
    for (int i = 0; i * .5f < std::min(40.f, total - 2); ++i) {
        const float back = i * .5f;
        const float at = total - back;
        const auto p = route.sample(at);
        const bool inside = distance(p, goal) <= Route::arrivalRadius - .5f && junctionGap(p) > 2.45f &&
                            crossingGap(p) > 3.05f;
        if (!inside)
            continue;
        const auto dir = unit(p - route.sample(at - 2));
        const auto m = graph.locate(p, 24, dir);
        if (!m || graph.roads[m.step.edge].inForce(rules::noStoppingCode, graph.rulesAt) || onSidewalk(p))
            continue;
        const bool isAcross = std::any_of(offLane.begin(), offLane.end(),
                                          [&](float s) { return s <= at && s > at - yellowReach; });
        if (isAcross)
            continue;
        if (back == 0)
            return;
        const auto count = size_t(std::lower_bound(route.at.begin(), route.at.end(), at) - route.at.begin());
        const auto step = route.stepAt(at);
        route.at.resize(count);
        route.path.resize(count);
        route.source.resize(count);
        route.append(p, step);
        return;
    }
}
} // namespace tokyo
