#include "LanePlan.hpp"
#include "LawRules.hpp"
#include "SignalLaw.hpp"
#include <algorithm>
#include <cmath>

namespace tokyo {
bool rightward(Turn turn) {
    switch (turn) {
    case Turn::Straight:
        return law::straightRightward;
    case Turn::SlightLeft:
        return law::slightLeftRightward;
    case Turn::Left:
        return law::leftRightward;
    case Turn::SlightRight:
        return law::slightRightRightward;
    case Turn::Right:
        return law::rightRightward;
    case Turn::Uturn:
        return law::uturnRightward;
    }
    return false;
}
bool preparesRight(Turn turn) {
    switch (turn) {
    case Turn::Straight:
        return law::straightPrepared;
    case Turn::SlightLeft:
        return law::slightLeftPrepared;
    case Turn::Left:
        return law::leftPrepared;
    case Turn::SlightRight:
        return law::slightRightPrepared;
    case Turn::Right:
        return law::rightPrepared;
    case Turn::Uturn:
        return law::uturnPrepared;
    }
    return false;
}

float LanePlan::laneAt(size_t step, float s) const {
    const bool planned = step < steps.size() && !steps[step].empty();
    if (!planned)
        return 0;
    const auto& knots = steps[step];
    if (s <= knots.front().s)
        return knots.front().lane;
    if (s >= knots.back().s)
        return knots.back().lane;
    const auto next =
        std::upper_bound(knots.begin(), knots.end(), s, [](float d, const Knot& knot) { return d < knot.s; });
    const auto& b = *next;
    const auto& a = *(next - 1);
    const float span = b.s - a.s;
    return span > 0 ? mix(a.lane, b.lane, (s - a.s) / span) : b.lane;
}

float laneOffsetAt(const Road& road, int sign, float lane, float leftmost) {
    const bool kerbLane = lane <= 0;
    if (kerbLane)
        return leftmost;
    const int below = int(std::floor(lane));
    const float t = lane - float(below);
    const float from = below == 0 ? leftmost : road.laneOffset(sign, below);
    const bool onLane = t <= 0;
    if (onLane)
        return from;
    return mix(from, road.laneOffset(sign, below + 1), t);
}

float laneAtSide(const Road& road, int sign, float side) {
    const int lanes = road.lanes(sign);
    if (lanes < 2)
        return 0;
    // The lane centres lie laneWidth apart from the leftmost's (Road::laneOffset), divided or not.
    return clamp((road.laneOffset(sign, 0) - side) / road.laneWidth(sign), 0.f, float(lanes - 1));
}

namespace {
// The plan is worked out on points this far apart along each step (and at both its ends). Why not the
// trace's own points: a straight street is one road of hundreds of metres, a point at each end only.
constexpr float sampleM = 1;
// A lane value this close to its neighbours' line adds no knot.
constexpr float knotTolerance = 1e-4f;
// planLanes keeps a lane inside the painted lines this far (drivePath.ts laneBand's margin), a quarter
// of a narrow lane at most.
constexpr float bandMarginM = .5f;

struct Sample {
    size_t step;
    float s;
    int lanes;
    float width;
    bool banned, deck;
};
// A turn (not straight on) at the node a step ends at.
struct Turning {
    size_t step;
    float s;
    Turn turn;
    bool expressway;
};
} // namespace

LanePlan planLanes(const Graph& graph, const vector<Step>& steps, float start, float end,
                   std::span<const RouteTurn> turns, float startLane) {
    LanePlan plan;
    plan.steps.resize(steps.size());
    // The legs as Graph::trace lays them out: the first from `start`, the last to `end`, one without
    // length left out.
    vector<float> legStart(steps.size()), legEnd(steps.size());
    float total = 0;
    for (size_t i = 0; i < steps.size(); ++i) {
        const auto& road = graph.roads[steps[i].edge];
        const float from = i ? 0 : start, to = i + 1 == steps.size() ? end : road.length();
        legStart[i] = total;
        total += std::max(0.f, to - from);
        legEnd[i] = total;
    }
    // Each turn at the end of the step that arrives at its node, in order along the route.
    vector<Turning> maneuvers;
    size_t searchFrom = 0;
    for (const auto& turn : turns) {
        if (turn.turn == Turn::Straight)
            continue;
        for (size_t i = searchFrom; i + 1 < steps.size(); ++i) {
            const bool arrives = graph.roads[steps[i].edge].endNode(steps[i].sign) == turn.node;
            if (!arrives)
                continue;
            maneuvers.push_back({i, legEnd[i], turn.turn, turn.expressway});
            searchFrom = i + 1;
            break;
        }
    }
    vector<Sample> samples;
    for (size_t i = 0; i < steps.size(); ++i) {
        const float length = legEnd[i] - legStart[i];
        if (length <= 0)
            continue;
        const auto& road = graph.roads[steps[i].edge];
        const int lanes = std::max(1, road.lanes(steps[i].sign));
        const bool banned = road.noChange && lanes >= 2;
        const int count = std::max(1, int(std::ceil(length / sampleM)));
        for (int k = 0; k <= count; ++k)
            samples.push_back({i, legStart[i] + length * float(k) / float(count), lanes,
                               road.laneWidth(steps[i].sign), banned, road.deck});
    }
    if (samples.empty())
        return plan;
    const size_t n = samples.size();
    // The first turn at or after the end of `step`.
    const auto turnFrom = [&](size_t step) -> const Turning* {
        for (const auto& m : maneuvers)
            if (m.step >= step)
                return &m;
        return nullptr;
    };
    // The turn at the node sample j ends its step at (none unless j is its step's last point): a turn
    // on a step without length between belongs to the one before.
    vector<const Turning*> turnAt(n, nullptr);
    for (size_t j = 0; j < n; ++j) {
        const bool last = j + 1 == n || samples[j + 1].step != samples[j].step;
        if (!last)
            continue;
        const size_t upTo = j + 1 < n ? samples[j + 1].step : steps.size();
        for (const auto& m : maneuvers)
            if (m.step >= samples[j].step && m.step < upTo)
                turnAt[j] = &m;
    }
    // laneFor: the leftmost lane, or the rightmost LANE_PREPARE before a turn to the right.
    vector<int> want(n, 0);
    for (size_t j = 0; j < n; ++j) {
        const auto& sample = samples[j];
        const auto* next = turnFrom(sample.step);
        const bool prepares = next && rightward(next->turn) && !next->expressway && !sample.deck &&
                              sample.lanes >= 2 && next->s - sample.s < law::lanePrepareM;
        want[j] = prepares ? sample.lanes - 1 : 0;
    }
    // planLanes: the lane each point is held in (-1: the plain plan), and the points of a stretch.
    vector<int> forced(n, -1);
    vector<char> held(n, 0);
    const int firstLane = int(std::lround(clamp(startLane, 0.f, float(samples[0].lanes - 1))));
    forced[0] = firstLane;
    const auto laneAt = [&](size_t j) {
        const int lane = forced[j] >= 0 ? forced[j] : want[j];
        return std::clamp(lane, 0, samples[j].lanes - 1);
    };
    // The metres a change of `lanes` lanes takes on the street of sample j.
    const auto changeM = [&](size_t j, int lanes) {
        return float(std::abs(lanes)) * samples[j].width / law::laneSlope;
    };
    struct Hold {
        size_t a, b;
    };
    vector<Hold> holds;
    for (size_t j = 0; j < n; ++j) {
        if (!samples[j].banned)
            continue;
        const bool continued = !holds.empty() && holds.back().b + 1 == j && !turnAt[j - 1];
        if (continued)
            holds.back().b = j;
        else
            holds.push_back({j, j});
    }
    // At a joint sample j ends its step at, where the route goes on about straight into the next road
    // (no turn, or a slight one, at the node): the two roads. None elsewhere.
    struct Joint {
        const Road& in;
        int inSign;
        const Road& out;
        int outSign;
    };
    const auto jointAt = [&](size_t j) -> std::optional<Joint> {
        const auto* turn = turnAt[j];
        const bool goesOn = !turn || turn->turn == Turn::SlightLeft || turn->turn == Turn::SlightRight;
        const bool joint = j + 1 < n && samples[j + 1].step != samples[j].step;
        if (!goesOn || !joint)
            return std::nullopt;
        const Step inStep = steps[samples[j].step], outStep = steps[samples[j + 1].step];
        return Joint{graph.roads[inStep.edge], inStep.sign, graph.roads[outStep.edge], outStep.sign};
    };
    // Whether `lane` of the approach lies over one of the next road's lanes at the joint, so that the
    // car can go on in it and change lanes later.
    const auto goesOnIn = [&](size_t j, int lane) {
        const auto joint = jointAt(j);
        if (!joint)
            return true;
        const auto& [in, inSign, out, outSign] = *joint;
        const float offset = laneOffsetAt(in, inSign, float(lane), drivingOffset(in, inSign));
        const Point p = in.end(inSign) + left(in.direction(inSign)) * offset;
        const int onto = laneOf(out, outSign, dot(p - out.start(outSign), left(out.direction(outSign))));
        return onto >= 0 && onto < out.lanes(outSign);
    };
    // The lane of the approach that the lane planned on the next road starts in, where it starts over
    // one of the approach's lanes. A one-way street of five lanes that goes on as an alley of one in
    // line with its middle lane (岩本町, check-mac-trips) is left from that lane: from the kerb lane the
    // path moved across the yellow lines at the joint.
    const auto landing = [&](size_t j) -> std::optional<int> {
        const auto joint = jointAt(j);
        if (!joint)
            return std::nullopt;
        const auto& [in, inSign, out, outSign] = *joint;
        const float offset = laneOffsetAt(out, outSign, float(want[j + 1]), drivingOffset(out, outSign));
        const Point start = out.start(outSign) + left(out.direction(outSign)) * offset;
        const int lane = laneOf(in, inSign, dot(start - in.start(inSign), left(in.direction(inSign))));
        const bool over = lane >= 0 && lane < in.lanes(inSign);
        return over ? std::optional(lane) : std::nullopt;
    };
    // The route distance before which the lanes are settled (the last stretch's end).
    float anchor = 0;
    for (const auto& [a, b] : holds) {
        const int planned = want[b];
        const auto* nextTurn = turnFrom(samples[b].step);
        const Turning* turnBefore = nullptr;
        for (const auto& m : maneuvers)
            if (m.step < samples[a].step && m.s > anchor)
                turnBefore = &m;
        const Turning* entry = a > 0 ? turnAt[a - 1] : nullptr;
        const int count = samples[a].lanes;
        // Room before it for the widest change on its first street, from the last turn or stretch. Why
        // the widest and not the change at hand: the plain plan may already be moving over just before
        // the stretch, so the lane there is not the one the car is settled in.
        const float needWidest = changeM(a, count - 1) + law::banLeadM;
        const float zoneFrom = std::max(turnBefore ? turnBefore->s : anchor, samples[a].s - needWidest);
        size_t zone = a;
        if (a > 0) {
            zone = 1;
            while (zone < a && samples[zone].s < zoneFrom)
                ++zone;
        }
        // Turned into, the lane the curve reaches first: from the centre line after a right turn, from
        // the kerb after a left one, so any other would cross the yellow lines on the way.
        std::optional<int> turnedInto;
        if (entry) {
            const bool fromCentre = entry->turn == Turn::Right || entry->turn == Turn::Uturn;
            turnedInto = fromCentre ? count - 1 : entry->turn == Turn::Left ? 0 : planned;
        }
        const int arrive = turnedInto ? *turnedInto : a == 0 ? firstLane : laneAt(zone > 0 ? zone - 1 : 0);
        // Where the lane it arrives in does not go on into the road after the stretch (a narrower one),
        // the lane that does is the one wanted at its end: there is no changing after it.
        const auto landed = goesOnIn(b, arrive) ? std::nullopt : landing(b);
        const bool lands = landed.has_value();
        const int exitWant = lands ? *landed : planned;
        const float need = changeM(a, exitWant - arrive) + law::banLeadM;
        const float roomAfter = (nextTurn ? nextTurn->s : total) - samples[b].s - law::turnRoomM;
        const bool isRoomBefore = a > 0 && !entry && (turnBefore || samples[a].s - need >= anchor);
        const bool isKept = exitWant == arrive || (!lands && roomAfter >= need);
        const int lane = isKept || !isRoomBefore ? arrive : exitWant;
        const bool isStuck = !isKept && !isRoomBefore;
        if (isStuck) {
            // Kept up to the next turn: no change between the yellow line and the junction either.
            const float until = nextTurn ? nextTurn->s : total;
            for (size_t j = b + 1; j < n && samples[j].s < until; ++j) {
                forced[j] = arrive;
                held[j] = 1;
            }
        }
        // In that lane from the start of the approach, so any change is over before the yellow line.
        if (!entry)
            for (size_t j = zone; j < a; ++j)
                forced[j] = lane;
        for (size_t j = a; j <= b; ++j) {
            forced[j] = lane;
            held[j] = 1;
        }
        anchor = samples[b].s;
    }
    // Within the painted lines of the lane a point is held in (drivePath.ts laneBand), in lanes.
    const auto inBand = [&](size_t j, float value) {
        const float top = float(samples[j].lanes - 1);
        value = clamp(value, 0.f, top);
        if (!held[j])
            return value;
        const float lane = float(laneAt(j));
        const float margin = std::min(bandMarginM, samples[j].width * .25f) / samples[j].width;
        return clamp(value, std::max(0.f, lane - .5f + margin), std::min(top, lane + .5f - margin));
    };
    // drivePath: eased at LANE_SLOPE forward from where the plan changes (a turn's curve ends in the
    // lane planned after it), then backward so the car is in the lane each turn starts from.
    const auto slope = [&](size_t j) { return law::laneSlope / std::max(.5f, samples[j].width); };
    vector<float> lane(n);
    float value = clamp(startLane, 0.f, float(samples[0].lanes - 1));
    for (size_t j = 0; j < n; ++j) {
        const float target = float(laneAt(j));
        const bool throughTurn = j > 0 && turnAt[j - 1];
        if (throughTurn)
            value = target;
        else if (j > 0) {
            const float ease = slope(j) * (samples[j].s - samples[j - 1].s);
            value = clamp(target, value - ease, value + ease);
        }
        value = inBand(j, value);
        lane[j] = value;
    }
    std::optional<float> next;
    float nextS = 0;
    for (size_t k = n; k-- > 0;) {
        if (turnAt[k]) {
            next = float(laneAt(k));
            nextS = samples[k].s;
        }
        float v = lane[k];
        if (next) {
            const float ease = slope(k) * (nextS - samples[k].s);
            v = inBand(k, clamp(v, *next - ease, *next + ease));
        }
        lane[k] = v;
        next = v;
        nextS = samples[k].s;
    }
    // The knots of each step, leaving out a point on the line between its neighbours.
    for (size_t j = 0; j < n; ++j) {
        plan.moves |= std::abs(lane[j]) > knotTolerance;
        auto& knots = plan.steps[samples[j].step];
        const bool last = j + 1 == n || samples[j + 1].step != samples[j].step;
        const bool between = knots.size() >= 1 && !last;
        if (between) {
            const auto& before = knots.back();
            const float span = samples[j + 1].s - before.s;
            const float line =
                span > 0 ? mix(before.lane, lane[j + 1], (samples[j].s - before.s) / span) : lane[j + 1];
            const bool straight = std::abs(line - lane[j]) < knotTolerance;
            if (straight)
                continue;
        }
        knots.push_back({samples[j].s, lane[j]});
    }
    return plan;
}

bool LaneUseLaw::step(const Graph& graph, const LaneUseSample& sample) {
    const auto& m = sample.road;
    if (!m) {
        timer.reset();
        return false;
    }
    const auto& road = graph.roads[m.step.edge];
    const auto counted = countedLane(graph, m, sample.facing);
    const int lanes = road.lanes(counted.counting);
    const bool twoWay = road.forward > 0 && road.backward > 0;
    const bool judged = lanes >= 2 && twoWay && sample.kmh > law::laneUseMinKmh &&
                        std::abs(counted.align) > law::laneUseAlign;
    if (!judged) {
        timer.reset();
        return false;
    }
    // The route's next turn ahead, whichever way it goes (laneUse.ts: the first maneuver past routeAt).
    const RouteTurn* ahead = nullptr;
    if (sample.route) {
        for (const auto& turn : sample.route->turns) {
            const bool beyond = turn.turn != Turn::Straight && turn.at > sample.routeAt;
            if (!beyond)
                continue;
            ahead = &turn;
            break;
        }
    }
    const bool isPreparingRight =
        ahead && ahead->at - sample.routeAt < law::rightTurnPrepM && preparesRight(ahead->turn);
    // isLaneChangeBanned: kept in the lane by a yellow lane line (第26条の2第3項).
    const bool banned = road.noChange && lanes >= 2;
    const bool isRightLane = counted.lane == lanes - 1 && !isPreparingRight && !banned;
    return timer.held(isRightLane, sample.now, law::laneUseHeldMs / 1000);
}
} // namespace tokyo
