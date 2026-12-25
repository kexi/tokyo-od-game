#include "LaneClearance.hpp"
#include "LanePlan.hpp"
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
    // From the centre of the lane the route is in (the lane plan can put it in any of them), not the
    // leftmost's: a route in the right lane is otherwise read as out of its lane and never moved aside.
    const float side = dot(p - road.start(sign), left(road.direction(sign)));
    const float lane = std::round(laneAtSide(road, sign, side));
    const float offset = side - laneOffsetAt(road, sign, lane, road.laneOffset(sign));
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
    corrected.laneBlocked = route.laneBlocked;
    corrected.leftmostEnd = route.leftmostEnd;
    corrected.laneTurns = route.laneTurns;
    corrected.rightHeld = route.rightHeld;
    corrected.busHeld = route.busHeld;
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

namespace {
struct Barrier {
    float at;
    Step step;
};
std::optional<Barrier> firstBarrier(const City& city, const Route& route, VehicleBody body, float horizon,
                                    const Pose* parked = nullptr) {
    const float end = std::min(horizon, route.length());
    if (end <= 0 || (city.walls.empty() && !parked))
        return {};
    BodySweep sweep(route.path.front(), route.tangent(0), 0, body);
    const int count = int(std::ceil(end / sampleSpacing));
    for (int i = 0; i < count; ++i) {
        const float start = sampleSpacing * i, finish = std::min(end, sampleSpacing * (i + 1));
        const auto step = route.stepAt((start + finish) * .5f);
        sweep.destination = route.sample(finish);
        sweep.finish = route.tangent(finish);
        if (step) {
            const auto& road = city.graph.roads[step.edge];
            sweep.height = road.height(sweep.origin) + road.pavementLift();
            sweep.rise = road.height(sweep.destination) + road.pavementLift() - sweep.height;
            auto hit = sweep.walls(city);
            if (parked) {
                const auto vehicle = sweep.vehicle(*parked, playerBody);
                const bool closer = vehicle && (!hit || vehicle->fraction < hit->fraction);
                if (closer)
                    hit = vehicle;
            }
            if (hit) {
                const float at = mix(start, finish, hit->fraction);
                const auto front = at + dot(hit->arm, route.tangent(at));
                return Barrier{at, route.stepAt(front)};
            }
        }
        sweep.origin = sweep.destination;
        sweep.start = sweep.finish;
    }
    return {};
}

// A new survey can arrive halfway around a turn. Its route starts at
// the lane centre even when the car is still entering that lane. Keep
// the end of the curve only if it rejoins this very first road. Indices
// of the previous graph have no meaning after a survey replacement.
void finishTurn(const City& city, Route& path, const Guidance& prior, const Pose& car) {
    const bool missing = path.empty() || prior.route.empty();
    if (missing)
        return;
    const float offset = distance(path.path.front(), car.p);
    const auto step = path.stepAt(0);
    const bool displaced = step && offset > .4f && offset < 4.5f;
    if (!displaced)
        return;
    const auto& road = city.graph.roads[step.edge];
    const auto& old = prior.route;
    const float at = old.project(car.p, prior.along - 3, prior.along + 10);
    const bool following = distance(car.p, old.sample(at)) < .4f &&
                           dot(heading(car.yaw), old.tangent(at)) > .85f &&
                           std::abs(road.height(car.p) - car.height) < 1.6f;
    if (!following)
        return;
    Route joined;
    const auto forward = road.direction(step.sign);
    for (int i = 0; i <= 25; ++i) {
        const float s = at + i * sampleSpacing;
        const auto p = old.sample(s);
        const float side = dot(p - road.a, left(forward));
        const float margin = playerBody.reach(old.tangent(s), left(forward));
        const bool same = s < old.length() && std::abs(side) + margin <= road.width * .5f &&
                          (!road.lanes(-step.sign) || side >= margin) && dot(old.tangent(s), forward) > .6f;
        if (!same)
            return;
        joined.append(p, step);
        const float t = dot(p - path.path.front(), forward);
        const bool meets = t >= 6 && t < path.length() && path.stepAt(t) == step &&
                           distance(p, path.sample(t)) < .08f && dot(old.tangent(s), path.tangent(t)) > .997f;
        if (!meets)
            continue;
        const bool blocked = firstBarrier(city, joined, playerBody, joined.length()).has_value();
        if (blocked)
            return;
        joined.steps = std::move(path.steps);
        joined.laneBlocked = path.laneBlocked;
        joined.leftmostEnd = path.leftmostEnd;
        joined.laneTurns = std::move(path.laneTurns);
        joined.rightHeld = std::move(path.rightHeld);
        joined.busHeld = std::move(path.busHeld);
        const auto next = std::upper_bound(path.at.begin(), path.at.end(), t);
        for (size_t j = next - path.at.begin(); j < path.at.size(); ++j)
            joined.append(path.path[j], path.source[j]);
        path = std::move(joined);
        return;
    }
}
} // namespace

bool clearDeparture(const City& city, Route route, VehicleBody body) {
    // A clear spawn pose alone can put the driver immediately in front of a
    // facade. Use the same within-lane correction as the pilot before ranking it.
    fitLaneClearance(city, route, body);
    return !firstBarrier(city, route, body, 35.f);
}

Step Guidance::checkBarriers(const City& city, VehicleBody body, const Pose* parked) {
    blockedAt.reset();
    const auto barrier = firstBarrier(city, route, body, route.length(), parked);
    if (!barrier)
        return {};
    blockedAt = barrier->at;
    return barrier->step;
}

void Guidance::planDrive(const City& city, const Pose& car, int layer, std::optional<RouteGoal> goal,
                         const Pose* parked) {
    const Point d = heading(car.yaw);
    const auto& graph = city.graph;
    // The player's game clock where the caller set one (Game::replan): its plan keeps out of the bus lanes in
    // force then (RouteLanes::busLanesAt). Kept here, as each try below starts from a Guidance of its own.
    const auto clock = rulesAt;
    vector<Step> blocked;
    // The graph can extend well beyond the loaded buildings. Recheck with
    // fresh edge indices whenever the city is replaced.
    constexpr int retries = 4;
    float maxGap = 0;
    for (int attempt = 0; attempt <= retries; ++attempt) {
        const bool first = attempt == 0;
        // The route around the same blocked steps, across the lanes as `lanes` says; empty where it ends
        // farther from the goal than the first.
        const auto attemptRoute = [&](RouteLanes lanes) {
            lanes.busLanesAt = clock;
            auto path = goal ? graph.plan(car.p, d, *goal, car.height, layer, blocked, lanes)
                             : graph.follow(car.p, d, 720, car.height, false, layer, lanes.busLanesAt);
            const bool endsOnStreet = goal && !goal->onDeck;
            if (endsOnStreet)
                city.prepareArrival(path, goal->p);
            const float gap = goal && !path.empty() ? distance(path.path.back(), goal->p) : 0;
            // A partial route ending before a wall is not a successful detour.
            const bool isPlain = first && !lanes.leftmostTo;
            if (isPlain)
                maxGap = std::max(Route::arrivalRadius, gap);
            else if (path.empty() || gap > maxGap)
                return std::optional<Guidance>{};
            if (first)
                finishTurn(city, path, *this, car);
            std::optional<Guidance> candidate{Guidance{}};
            candidate->rulesAt = clock;
            candidate->install(city, std::move(path));
            return candidate;
        };
        auto candidate = attemptRoute({});
        if (!candidate)
            break;
        const auto step = candidate->checkBarriers(city, playerBody, parked);
        if (!candidate->blockedAt) {
            *this = std::move(*candidate);
            return;
        }
        // Where the planned lanes meet a wall (the right lane drawn into a kerb or a post before a right
        // turn), the same route in the leftmost lanes, before blocking the step: blocking it gave up a road
        // the car could drive, for a detour that went round and back (measure-offline-routes 2-1, 2-3, 2-6
        // from 東京タワー, 3,690 m down to 972 m, b9). Why not only the stretch by the wall out of the plan:
        // the plan is drawn over whole roads (LanePlan.cpp), and the plan's right lanes met walls again
        // further on (LanePlan.cpp). Why not without the plan at all: the right lane before a right turn
        // is the Web's (drivePath.ts); the route is planned again in the planned lanes past the turn after
        // the wall (Route::leftmostEnd). Graph::plan plans it again round a turn up to there that a yellow
        // lane line leaves out of the kerb lane's reach; with no way round (laneBlocked) the step is blocked
        // and a way round sought as before. Why not take that route: it turns right from the kerb lane
        // (Graph::trace only sets the curve off past the line's end), or crosses a line at a joint or at once
        // from the lane the car sets off in (LanePlan::crossesAtStart), which trace does not draw round.
        if (goal) {
            auto leftmost = attemptRoute({true, step});
            if (leftmost)
                leftmost->checkBarriers(city, playerBody, parked);
            const bool clear = leftmost && !leftmost->blockedAt && !leftmost->route.laneBlocked;
            if (clear) {
                *this = std::move(*leftmost);
                return;
            }
        }
        if (first)
            *this = std::move(*candidate);
        const bool fixedStart = !route.steps.empty() && step == route.steps.front();
        if (!goal || !step || fixedStart)
            break;
        blocked.push_back(step);
    }
}
} // namespace tokyo
