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

bool preparesLeft(Turn turn) {
    switch (turn) {
    case Turn::Straight:
        return law::straightLeftPrepared;
    case Turn::SlightLeft:
        return law::slightLeftLeftPrepared;
    case Turn::Left:
        return law::leftLeftPrepared;
    case Turn::SlightRight:
        return law::slightRightLeftPrepared;
    case Turn::Right:
        return law::rightLeftPrepared;
    case Turn::Uturn:
        return law::uturnLeftPrepared;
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

struct Sample {
    size_t step;
    float s;
    int lanes;
    float width;
    bool banned, deck;
    // A 路線バス等専用通行帯 or 優先通行帯 holds that way at the plan's `busLanesAt` (none without one).
    bool bus = false;
};
// A turn (not straight on) at the node a step ends at.
struct Turning {
    size_t step;
    float s;
    Turn turn;
    bool expressway;
    // The turn is made at the junction after, and the route goes straight over this one.
    bool isAnothers;
};
} // namespace

LanePlan planLanes(const Graph& graph, const vector<Step>& steps, float start, float end,
                   std::span<const RouteTurn> turns, float startLane, std::optional<size_t> leftmostTo,
                   std::optional<RuleClock> busLanesAt) {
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
    // A junction gone straight over, judged as a turn only by the turn at another junction that follows
    // within TURN_JUDGED_M of it (Turning::isAnothers).
    const auto isAnothers = [&](const RouteTurn& turn) {
        const bool isStraight = std::abs(turn.nodeDegrees) < law::slightDegrees;
        return isStraight && std::any_of(turns.begin(), turns.end(), [&](const RouteTurn& next) {
                   const bool follows = next.at > turn.at && next.at - turn.at <= law::turnJudgedM;
                   return follows && std::abs(next.nodeDegrees) >= law::slightDegrees &&
                          next.nodeDegrees * turn.degrees > 0;
               });
    };
    size_t searchFrom = 0;
    for (const auto& turn : turns) {
        // A left turn at the node undone by a right turn soon after is judged straight on, but is still made
        // from the kerb lane: read as none, the right lane held along yellow lines up to it was not marked as
        // one it cannot be made from (晴海通り, start 1 trip 53 of check-mac-trips' recorded list). The Web
        // classifies by the streets at the node (navigation.ts classifyTurn). Why not a right turn so too:
        // the 通行帯違反 check, which reads the turn as judged, would not take the right lane before it as
        // 右折の準備.
        const bool isUndoneLeft = turn.turn == Turn::Straight && turn.nodeDegrees >= law::turnDegrees;
        const auto made = isUndoneLeft ? Turn::Left : turn.turn;
        if (made == Turn::Straight)
            continue;
        for (size_t i = searchFrom; i + 1 < steps.size(); ++i) {
            const bool arrives = graph.roads[steps[i].edge].endNode(steps[i].sign) == turn.node;
            if (!arrives)
                continue;
            maneuvers.push_back({i, legEnd[i], made, turn.expressway, isAnothers(turn)});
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
        const auto busAt = [&](int code) { return road.inForce(code, *busLanesAt, steps[i].sign); };
        const bool bus = busLanesAt && lanes >= 2 && !road.deck &&
                         (busAt(rules::busLaneCode) || busAt(rules::busPriorityCode));
        const int count = std::max(1, int(std::ceil(length / sampleM)));
        for (int k = 0; k <= count; ++k)
            samples.push_back({i, legStart[i] + length * float(k) / float(count), lanes,
                               road.laneWidth(steps[i].sign), banned, road.deck, bus});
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
    vector<char> preparing(n, 0);
    for (size_t j = 0; j < n; ++j) {
        const auto& sample = samples[j];
        const auto* next = turnFrom(sample.step);
        const bool prepares = next && rightward(next->turn) && !next->expressway && !sample.deck &&
                              sample.lanes >= 2 && next->s - sample.s < law::lanePrepareM;
        want[j] = prepares ? sample.lanes - 1 : 0;
        preparing[j] = prepares;
    }
    // The offset (left of the road's axis) of a fractional lane at sample j, and the lane of an offset.
    const auto offsetOf = [&](size_t j, float laneValue) {
        const Step step = steps[samples[j].step];
        const auto& road = graph.roads[step.edge];
        return laneOffsetAt(road, step.sign, laneValue, drivingOffset(road, step.sign));
    };
    const auto laneOfOffset = [&](size_t j, float offset) {
        const Step step = steps[samples[j].step];
        return laneAtSide(graph.roads[step.edge], step.sign, offset);
    };
    // Whether sample j ends its step at a node the route goes on about straight over (within the slight
    // turns' bound of classifyTurn, as trace() draws it), whatever the junction is read as: a corner of the
    // street just past the node is read as a turn at the junction (junctionTurns).
    static const float straightOnCos = std::cos(law::slightDegrees * float(rad));
    const auto straightJoint = [&](size_t j) {
        const bool joint = j + 1 < n && samples[j + 1].step != samples[j].step;
        if (!joint)
            return false;
        const Step in = steps[samples[j].step], out = steps[samples[j + 1].step];
        return dot(graph.roads[in.edge].direction(in.sign), graph.roads[out.edge].direction(out.sign)) >
               straightOnCos;
    };
    // Getting ready for a turn beyond a straight joint, the right lane is the one that goes on into the
    // right lane after it, by where it lies. Why not the rightmost of each road: where a one-way
    // carriageway of four lanes goes on as the two of a divided avenue whose right lane lies over its
    // leftmost (check-mac-trips 83 from the first departure), the path moved into its rightmost and back
    // across all four with the right indicator on, booked as 進路変更の合図なし. drivePath.ts keeps the
    // rightmost of each segment; its segments do not meet off their lanes like this build's surveyed
    // carriageways.
    for (size_t j = n; j-- > 0;) {
        const bool carries = preparing[j] && straightJoint(j) && preparing[j + 1];
        if (!carries)
            continue;
        const Step in = steps[samples[j].step], out = steps[samples[j + 1].step];
        const auto& inRoad = graph.roads[in.edge];
        const auto& outRoad = graph.roads[out.edge];
        const Point start =
            outRoad.start(out.sign) + left(outRoad.direction(out.sign)) * offsetOf(j + 1, float(want[j + 1]));
        const int lane =
            laneOf(inRoad, in.sign, dot(start - inRoad.start(in.sign), left(inRoad.direction(in.sign))));
        const bool over = lane >= 0 && lane < samples[j].lanes;
        if (!over)
            continue;
        for (size_t k = j + 1; k-- > 0 && samples[k].step == samples[j].step;)
            if (preparing[k])
                want[k] = lane;
    }
    // Whether a yellow lane line runs within the bend into the turn at the node sample `node` (bendTrimM
    // before it), so that its curve, drawn from the lane it is approached in, sets off across the line.
    const auto yellowInBend = [&](size_t node) {
        for (size_t k = node; k-- > 0 && samples[node].s - samples[k].s <= bendTrimM;)
            if (samples[k].banned)
                return true;
        return false;
    };
    // The stretches of 進路変更禁止 along the route, each up to the turn it ends at or the end of its line.
    struct Hold {
        size_t a, b;
    };
    vector<Hold> holds;
    for (size_t j = 0; j < n; ++j) {
        if (!samples[j].banned)
            continue;
        // Yellow lines that go on past a junction the route goes straight over are one stretch, held in one
        // lane, though the turn after it is judged there too. As two, the second was entered in the lane a
        // turn there would end in, the rightmost, and the route set off in the kerb lane moved across the
        // lines (外堀通り at あおぎり通り, 13 m between the two nodes in the web's roads, start 0 trip 45 of
        // check-mac-trips). Why not leave such a junction out of the turns altogether: the plan got ready for
        // the turn after it that much later, and three of check-mac-trips' trips from 銀座四丁目 came out
        // worse (one booked, one given up, one long on the right side of its street).
        const bool isTurned = j > 0 && turnAt[j - 1] && !turnAt[j - 1]->isAnothers;
        const bool continued = !holds.empty() && holds.back().b + 1 == j && !isTurned;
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
    // The next road's lane that `lane` of the approach lies over at the joint sample j ends its step at
    // (none off its lanes, or at a turn).
    const auto across = [&](size_t j, int lane) -> std::optional<int> {
        const auto joint = jointAt(j);
        if (!joint)
            return std::nullopt;
        const auto& [in, inSign, out, outSign] = *joint;
        const float offset = laneOffsetAt(in, inSign, float(lane), drivingOffset(in, inSign));
        const Point p = in.end(inSign) + left(in.direction(inSign)) * offset;
        const float side = dot(p - out.start(outSign), left(out.direction(outSign)));
        // Where a divider opens in an avenue, its rightmost lane lies over our half of the divider and goes
        // on as the rightmost lane beside it. Why not as over no lane: 玉川通り, whose four lanes go on
        // yellow about an 8 m divider in the web's roads, was held in the rightmost lane for the 270 m past
        // the lines up to a left turn, and turned left from it (start 4 trip 43 of check-mac-trips' recorded
        // list).
        const bool isOverDivider =
            lane == in.lanes(inSign) - 1 && in.lanes(-inSign) > 0 && side >= 0 && side < out.median * .5f;
        if (isOverDivider)
            return out.lanes(outSign) - 1;
        const int onto = laneOf(out, outSign, side);
        const bool over = onto >= 0 && onto < out.lanes(outSign);
        return over ? std::optional(onto) : std::nullopt;
    };
    // Whether `lane` of the approach lies over one of the next road's lanes at the joint, so that the
    // car can go on in it and change lanes later.
    const auto goesOnIn = [&](size_t j, int lane) { return !jointAt(j) || across(j, lane).has_value(); };
    // The lane of the approach that the lane planned on the next road (or `onto` of it) starts in, where it
    // starts over one of the approach's lanes. A one-way street of five lanes that goes on as an alley of one
    // in line with its middle lane (岩本町, check-mac-trips) is left from that lane: from the kerb lane the
    // path moved across the yellow lines at the joint.
    const auto landing = [&](size_t j, std::optional<int> onto = {}) -> std::optional<int> {
        const auto joint = jointAt(j);
        if (!joint)
            return std::nullopt;
        const auto& [in, inSign, out, outSign] = *joint;
        const int outLane = onto ? *onto : want[j + 1];
        const float offset = laneOffsetAt(out, outSign, float(outLane), drivingOffset(out, outSign));
        const Point start = out.start(outSign) + left(out.direction(outSign)) * offset;
        const int lane = laneOf(in, inSign, dot(start - in.start(inSign), left(in.direction(inSign))));
        const bool over = lane >= 0 && lane < in.lanes(inSign);
        return over ? std::optional(lane) : std::nullopt;
    };
    // The lane at sample `to` that `lane` at sample `from` goes on into by where it lies (drivePath.ts
    // laneBands: laneOfOffset on the next segment), joint by joint, forward or back. Where it lies over no
    // lane of the next road, or the joint is a turn, by its number. Why not by its number everywhere: the
    // kerb lanes of two yellow-lined pieces of one avenue lie 3.25 m apart where it widens (銀座, edge 3710
    // into 3709), and a lane held by its number moved across the line at the joint.
    const auto carryLane = [&](int lane, size_t from, size_t to) {
        for (size_t j = from + 1; j <= to; ++j) {
            const bool joint = samples[j].step != samples[j - 1].step;
            if (!joint)
                continue;
            const auto onto = across(j - 1, lane);
            lane = onto ? *onto : std::clamp(lane, 0, samples[j].lanes - 1);
        }
        for (size_t j = from; j > to; --j) {
            const bool joint = samples[j].step != samples[j - 1].step;
            if (!joint)
                continue;
            const auto back = landing(j - 1, lane);
            lane = back ? *back : std::clamp(lane, 0, samples[j - 1].lanes - 1);
        }
        return lane;
    };
    // The sample ending the first joint within samples a to b that `lane` at a, carried by where it lies,
    // goes on over no lane of the road after (none if it goes on over every one).
    const auto breakIn = [&](int lane, size_t a, size_t b) -> std::optional<size_t> {
        for (size_t j = a + 1; j <= b; ++j) {
            const bool joint = samples[j].step != samples[j - 1].step;
            if (!joint)
                continue;
            const auto onto = across(j - 1, lane);
            if (!onto)
                return j - 1;
            lane = *onto;
        }
        return std::nullopt;
    };
    const int firstLane = int(std::lround(clamp(startLane, 0.f, float(samples[0].lanes - 1))));
    // The metres a change of `lanes` lanes takes on the street of sample j.
    const auto changeM = [&](size_t j, int lanes) {
        return float(std::abs(lanes)) * samples[j].width / law::laneSlope;
    };
    // A step's end the lanes cannot pass is listed once.
    const auto block = [&](size_t step) {
        const bool listed = std::find(plan.blocked.begin(), plan.blocked.end(), step) != plan.blocked.end();
        if (!listed)
            plan.blocked.push_back(step);
    };
    // Whether the stretch ending at sample b, held in `lane` up to its end, ends at a joint that lane does
    // not go on over (the road after is narrower) and it is not the lane that lands on the next road's
    // planned lane: the joint's curve, drawn from that lane into the next road, sets off across the yellow
    // line (秋葉原, edge 5455 into 5473: five lanes going on as one in line with lane 2, set off in the kerb
    // lane 31.7 m before the lines' end). Why not where no lane of the approach lies under that lane: the
    // roads meet off each other's lanes, and which line the curve crosses, if any, is not known.
    const auto isCut = [&](size_t b, int lane) {
        const auto landed = landing(b);
        return !goesOnIn(b, lane) && landed && *landed != lane;
    };
    // Off the leftmost lane of a bus lane in force (`busLanesAt`): lane 1, but within LEFT_TURN_PREP_M of a
    // turn to the left (busLane.ts isTurningLeftSoon, the route's next turn), where the leftmost is
    // 左折の準備; and from the room the move into lane 1 takes before such a road, unless a turn comes
    // between (its curve ends in the lane planned after it, Graph::trace). Why not stay in the leftmost lane
    // as drivePath.ts does: the Web's autopilot is booked there (busLane after 3 s at over 10 km/h), and a
    // drive the autopilot makes stays free of violations. Why not leave lane 1 only for a bus coming up
    // behind on a 優先通行帯, as 第20条の2第2項 asks: a 3 s 合図 and half a lane's move at LANE_SLOPE do not
    // fit in MOVE_OUT_MS below 29 km/h (checkBusPriorityMoveOut), and a bus behind at a red light would book
    // it. Why not the junction within JUNCTION_M as well: being in the leftmost lane there is let off, not
    // asked for, and going straight on through it the car keeps lane 1. Why not on a road of one lane that
    // way: busLane.ts judges none.
    // In the leftmost lanes of the fallback (`leftmostTo`) the right lane before a turn is not drawn, so a
    // bus lane there is kept out of too; but not across a yellow lane line, which the fallback does not plan
    // round (the move would book 進路変更禁止 instead).
    const auto isKerbWanted = [&](size_t j) { return leftmostTo ? !samples[j].banned : want[j] == 0; };
    vector<char> offBus(n, 0);
    const auto leftSoon = [&](size_t j) {
        const auto* next = turnFrom(samples[j].step);
        return next && preparesLeft(next->turn) && next->s - samples[j].s < law::busLeftTurnPrepM;
    };
    for (size_t j = 0; j < n; ++j) {
        const bool keepsOut = samples[j].bus && isKerbWanted(j) && !leftSoon(j);
        if (keepsOut)
            offBus[j] = 1;
    }
    std::optional<float> busFrom;
    for (size_t j = n; j-- > 0;) {
        if (offBus[j]) {
            busFrom = samples[j].s;
            continue;
        }
        if (turnAt[j])
            busFrom.reset();
        const float room = samples[j].width / law::laneSlope;
        const bool leads = busFrom && *busFrom - samples[j].s < room && isKerbWanted(j) &&
                           samples[j].lanes >= 2 && !leftSoon(j);
        if (leads)
            offBus[j] = 1;
    }
    const bool keepsOutOfBus = std::any_of(offBus.begin(), offBus.end(), [](char off) { return off != 0; });
    // The fallback's yellow-lined stretches held in lane 1 off a bus lane (below).
    vector<char> keptOffBus(n, 0);
    // Guidance::planDrive's fallback, drawn in the leftmost lane of every road: the turns up to and through
    // the first past the walled step that a yellow lane line running up to them leaves out of reach of the
    // kerb lane (the curve sets off across the line), and the ends of the stretches there the kerb lane does
    // not go on from. Where that turn leads into a stretch with no room to move across before it, the turn at
    // the stretch's end too: the route is planned again from the kerb lane past the first turn (Game::tick,
    // Route::leftmostEnd), held in it along the yellow lines, so it could not reach a turn to the right at
    // their end either. Why not those further on: a turn far past the wall counted as out of reach gave the
    // route up for a detour though the plan reaches it from the right lane (measure-offline-routes 2-1: the
    // wall 840 m on, that turn 2,392 m on). Why not the plan after the turn in this route, the leftmost lanes
    // before: the plan's right lanes met walls again further on (2-1, five times), each blocking a step for a
    // detour, and the car was handed back against a wall.
    if (leftmostTo) {
        plan.leftmostEnd = steps.size();
        const Turning* first = nullptr;
        for (const auto& m : maneuvers) {
            const bool past = m.step >= *leftmostTo;
            if (!past)
                continue;
            first = &m;
            plan.leftmostEnd = m.step + 1;
            break;
        }
        size_t judgedEnd = plan.leftmostEnd;
        const auto* after = first ? turnFrom(first->step + 1) : nullptr;
        for (const auto& [a, b] : holds) {
            const bool between =
                first && samples[a].step > first->step && (!after || after->step >= samples[a].step);
            // Within the room the widest move takes before the line, the route planned again past the turn
            // cannot leave the kerb lane before it (LanePlan's own `isRoomBefore`); with room, it moves
            // across first (checkLaneFallbackReplan: the line 250 m past the turn).
            const bool entered =
                between && samples[a].s - first->s < changeM(a, samples[a].lanes - 1) + law::banLeadM;
            if (!entered)
                continue;
            judgedEnd = after ? after->step + 1 : steps.size();
            break;
        }
        for (size_t node = 1; node < n; ++node) {
            const size_t j = node - 1;
            const bool isWithin = samples[node].step < judgedEnd;
            const bool isWrong = isWithin && turnAt[node] && want[j] != 0 && yellowInBend(node);
            if (isWrong)
                block(turnAt[node]->step);
        }
        // The kerb lane drawn into the next road's kerb lane, which starts over another lane of the stretch.
        for (const auto& [a, b] : holds) {
            const bool isWithin = samples[b].step < judgedEnd;
            const auto landed = landing(b, 0);
            const bool isCutKerb = landed && *landed != 0;
            if (isWithin && isCutKerb)
                block(samples[b].step);
        }
        // Into or along a stretch, the kerb lanes of two pieces that lie a lane or more apart (銀座, edge
        // 3710 into 3709): the kerb lane drawn on moves across the next piece's yellow line at the joint.
        for (const auto& [a, b] : holds)
            for (size_t j = std::max<size_t>(a, 1); j <= b; ++j) {
                const bool isJoint = samples[j].step != samples[j - 1].step && samples[j].step < judgedEnd;
                if (!isJoint)
                    continue;
                const auto onto = across(j - 1, 0), back = landing(j - 1, 0);
                const bool isKerbShifted = (onto && *onto != 0) || (back && *back != 0);
                if (isKerbShifted)
                    block(samples[j - 1].step);
            }
        // Set off in another lane within the room a move to the kerb lane takes before a yellow lane line (or
        // inside one), the route drawn from the kerb lane has the car move across the line at once.
        const float reach = changeM(0, firstLane) + law::banLeadM;
        for (size_t j = 0; j < n && samples[j].s - samples[0].s <= reach; ++j)
            plan.crossesAtStart |= firstLane != 0 && samples[j].banned;
        if (!keepsOutOfBus)
            return plan;
        // Drawn in the leftmost lane but off the bus lanes in force, from the kerb lane: lane 1 there and
        // nothing else (no right lane before a turn, no lane a yellow line holds). Why not the leftmost lane
        // there too, as the rest of the fallback: the autopilot driving it at 58 km/h along a 専用通行帯
        // (六本木二丁目, measure-offline-routes 2-1, 2-3, 2-6 from 東京タワー) was booked.
        for (size_t j = 0; j < n; ++j) {
            want[j] = offBus[j];
            preparing[j] = 0;
        }
        // A yellow-lined stretch entered off a bus lane in lane 1 (straight on, no turn into it) is kept in
        // the lane it lies over all along: the move back to the kerb lane waits for its end. Why not the kerb
        // lane there as the rest of the fallback: it was moved into inside the stretch, across the line and
        // along the bus lane (the b10 review's built road, booked 進路変更禁止 and 専用通行帯). Entered in
        // the kerb lane, it stays in it (the move out would cross the line).
        for (const auto& [a, b] : holds) {
            const bool entersOffBus = a > 0 && offBus[a - 1] && !turnAt[a - 1];
            if (!entersOffBus)
                continue;
            int carried = want[a - 1];
            for (size_t j = a; j <= b; ++j) {
                carried = carryLane(carried, j - 1, j);
                want[j] = carried;
                keptOffBus[j] = 1;
            }
        }
    } else {
        for (size_t j = 0; j < n; ++j)
            want[j] = offBus[j] ? 1 : want[j];
    }
    // Back off a bus lane for 左折の準備 (within LEFT_TURN_PREP_M of the left turn, `leftSoon`): the kerb
    // lane of the piece the turn is made from, carried back to each piece before by where it lies
    // (carryLane), and eased across their joints by where it lies too (`byNumber`), as the move into the
    // right lane before a turn to the right is (`preparing`). Why not each piece's kerb lane by its number,
    // as drivePath.ts laneFor: where a piece 25 m wide goes on as one 18 m wide whose kerb lane starts over
    // its lane 1 (築地六丁目, edge 4324 into 4325, 7:46), the move from lane 1 into the wide piece's kerb
    // lane crossed its line and the joint's curve into the narrow kerb lane crossed it back, booked
    // 進路変更の合図なし with the left indicator on (check-mac-trips 137 and 139 from the second departure,
    // b10's fourth review). Why only after a piece kept off a bus lane: elsewhere the plan is drivePath.ts's,
    // kerb lane to kerb lane by its number, and the same trips at 13:00 (no bus lane in force there) were
    // booked for nothing.
    vector<char> returning(n, 0);
    for (size_t t = 0; keepsOutOfBus && t < n; ++t) {
        const bool isLeftNode = turnAt[t] && preparesLeft(turnAt[t]->turn);
        if (!isLeftNode)
            continue;
        size_t from = t;
        while (from > 0 && !turnAt[from - 1] && samples[t].s - samples[from - 1].s < law::busLeftTurnPrepM)
            --from;
        const bool isOffBusBefore = from > 0 && offBus[from - 1] && !turnAt[from - 1];
        if (!isOffBusBefore)
            continue;
        for (size_t j = from; j <= t; ++j) {
            const bool isKerb = want[j] == 0 && !offBus[j] && !samples[j].banned && !keptOffBus[j];
            if (!isKerb)
                continue;
            want[j] = carryLane(0, t, j);
            returning[j] = 1;
        }
    }
    const bool busOnly = leftmostTo.has_value();
    // The fallback is drawn from the kerb lane, but from the car's lane where it sets off already off a bus
    // lane (a fallback planned again on the way, in lane 1): from the kerb lane the path would move back and
    // forth.
    const bool setsOffOutOfBus = busOnly && offBus[0];
    const float fromLane = busOnly && !setsOffOutOfBus ? 0.f : startLane;
    // planLanes: the lane each point is held in (-1: the plain plan), and the points of a stretch.
    vector<int> forced(n, -1);
    vector<char> held(n, 0);
    // Points held past a stretch only by this build's `lands` (the lane kept does not go on into the road
    // after, or breaks inside the stretch) with room to move across before the next turn: drivePath.ts keeps
    // none there, so they are left out of `rightHeld` below and 通行帯違反 judges them.
    vector<char> heldPastRoom(n, 0);
    for (size_t j = 0; j < n; ++j)
        held[j] = keptOffBus[j];
    forced[0] = busOnly && !setsOffOutOfBus ? 0 : firstLane;
    const auto laneAt = [&](size_t j) {
        const int lane = forced[j] >= 0 ? forced[j] : want[j];
        return std::clamp(lane, 0, samples[j].lanes - 1);
    };
    // Whether every piece within TURN_JUDGED_M past the node sample `node` ends its step at leaves the
    // approach by more than the slight turns' bound (turnClass), so that the turn is judged all the way
    // there (SignalLaw::turning) and a curve across lanes within its bend counts no lane change
    // (SegmentLaw::changedLane skips the turn). The approach is the way TURN_WATCH_M before the node, where
    // the 合図 check starts watching the junction (its `in`). Why not the step into the node: a street
    // heading south that jogs 13 m east into an avenue heading south is a left turn of 88° at the node and
    // straight on (17°) to the check, which counted the curve's move across the avenue's yellow line
    // (北区王子三丁目, 8:16).
    const auto turnsAway = [&](size_t node) {
        size_t watch = node;
        while (watch > 0 && samples[node].s - samples[watch - 1].s <= law::turnWatchM)
            --watch;
        const Step in = steps[samples[watch].step];
        const Point inDir = graph.roads[in.edge].direction(in.sign);
        for (size_t k = node + 1; k < n && samples[k].s - samples[node].s <= law::turnJudgedM; ++k) {
            const Step out = steps[samples[k].step];
            const bool isStraight = dot(inDir, graph.roads[out.edge].direction(out.sign)) > straightOnCos;
            if (isStraight)
                return false;
        }
        return true;
    };
    // The route distance before which the lanes are settled (the last stretch's end).
    float anchor = 0;
    const vector<Hold> noHolds;
    for (const auto& [a, b] : busOnly ? noHolds : holds) {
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
            // Not the last point of the stretch before, which lies at `anchor` too: that one is held in its
            // own lane up to the end of its line (日比谷通り, 18 m between two stretches whose lanes lie 3 m
            // apart, crossed the line in the first one's last metre, start 0 trip 5 of check-mac-trips).
            while (zone < a && (samples[zone].s < zoneFrom || samples[zone].banned))
                ++zone;
        }
        // Turned into, the lane the curve reaches first: from the centre line after a right turn, from
        // the kerb after a left one, so any other would cross the yellow lines on the way. Turned left (or
        // slightly left) onto a bus lane in force whose lines start at the junction (offBus), lane 1 where
        // the curve gets there while the turn is judged (`turnsAway`), else the turn is planned round and,
        // with no way round, taken into the kerb lane as before (the Web's lane; the pilot crawls along it at
        // BUS_LANE_MIN_KMH, Game::keepOutOfBusLane, and is not booked). Why not the kerb lane always: held
        // along the bus lane for the stretch and the move after it, the pilot was booked (国道246 大橋二丁目,
        // 26 m of lines past a left turn, b10 review). Why not lane 1 always: jogged 13 m east off a street
        // heading south into a one-way avenue of five lanes heading south (88° at the node, 17° from the way
        // 20 m back), the curve moved across the line where the turn is not judged, and was booked
        // 進路変更禁止 (北区王子三丁目, 8:16).
        std::optional<int> turnedInto;
        if (entry) {
            const bool fromCentre = entry->turn == Turn::Right || entry->turn == Turn::Uturn;
            const bool isLeft = entry->turn == Turn::Left;
            const bool isLeftward = isLeft || entry->turn == Turn::SlightLeft;
            const bool intoBus = isLeftward && offBus[a];
            const bool curvesInto = intoBus && turnsAway(a - 1);
            if (intoBus && !curvesInto)
                block(entry->step);
            turnedInto = fromCentre ? count - 1 : curvesInto ? 1 : intoBus || isLeft ? 0 : planned;
        }
        // The lanes below are counted on the stretch's first piece (a) and carried to its last (b) and
        // around it by where they lie (carryLane).
        size_t before = zone > 0 ? zone - 1 : 0;
        // Past a turn the room before the stretch starts at, off a bus lane in force: from the lane the
        // curve ends in (the plan's lane past the turn, Graph::trace), not the lane before the turn carried
        // through it by its number. Why not so after every turn: elsewhere it is b9's reckoning, and the
        // lane the curve ends in before a right turn ahead is the right lane (drivePath.ts laneFor), which
        // would change what the stretches hold. From the kerb lane of the side street the plan kept the
        // car along the bus lane for 40 m of lines from 40 m past a left turn (国道246 大橋二丁目, b10
        // review).
        if (turnBefore && !entry && samples[before].step <= turnBefore->step) {
            size_t past = before;
            while (past < a && samples[past].step <= turnBefore->step)
                ++past;
            const bool curvesOffBus = past < a && offBus[past];
            if (curvesOffBus) {
                zone = past;
                before = past;
            }
        }
        const int arrive = turnedInto ? *turnedInto
                           : a == 0   ? firstLane
                                      : carryLane(laneAt(before), before, a);
        // Where the lane it arrives in does not go on into the road after the stretch (a narrower one),
        // the lane that does is the one wanted at its end: there is no changing after it. So too where it
        // goes on over no lane of a later piece of the stretch (a yellow-lined avenue of four lanes that goes
        // on as one of two in line with its lane 2, the b9 review's built road): the lane wanted at the end,
        // carried back to the first piece by where it lies, is moved into before the yellow line.
        const auto broken = breakIn(arrive, a, b);
        const auto landed = goesOnIn(b, carryLane(arrive, a, b)) ? std::nullopt : landing(b);
        const bool lands = landed.has_value() || broken.has_value();
        const int exitWant = carryLane(landed ? *landed : planned, b, a);
        const float need = changeM(a, exitWant - arrive) + law::banLeadM;
        const float roomAfter = (nextTurn ? nextTurn->s : total) - samples[b].s - law::turnRoomM;
        const bool isRoomBefore = a > 0 && !entry && (turnBefore || samples[a].s - need >= anchor);
        const bool isKept = exitWant == arrive || (!lands && roomAfter >= need);
        int lane = isKept || !isRoomBefore ? arrive : exitWant;
        // Off a bus lane in force, a lane the road before the stretch has none under (it widens at the
        // joint, the stretch's lane 1 lying over the opposing lane): the move into it would be made inside
        // the stretch, across its yellow line, and the kerb lane is the bus lane, so the joint is planned
        // round, and where there is no way round the route keeps the lane it arrives in (the Web's; the
        // pilot crawls along it at BUS_LANE_MIN_KMH, Game::keepOutOfBusLane, and is not booked). Why not for
        // every stretch: elsewhere `isRoomBefore` is b9's, and a lane wanted without a bus lane is the one
        // the curve or the yellow line keeps. The pilot was booked 進路変更禁止 going on from a street of one
        // lane each way into a one-way carriageway of two with lines under 1112 (上馬四丁目, b10 review),
        // none without the row.
        const bool isBusStretch =
            std::any_of(offBus.begin() + std::ptrdiff_t(a), offBus.begin() + std::ptrdiff_t(b) + 1,
                        [](char off) { return off; });
        if (isBusStretch && a > 0 && !entry && lane != arrive) {
            const int approachLane = carryLane(lane, a, a - 1);
            const bool isReachable = carryLane(approachLane, a - 1, a) == lane;
            if (!isReachable) {
                block(samples[a - 1].step);
                lane = arrive;
            }
        }
        const bool isStuck = !isKept && !isRoomBefore;
        const int laneAtEnd = carryLane(lane, a, b);
        if (isCut(b, laneAtEnd))
            block(samples[b].step);
        // Why not plan round a later piece that a lane held with no room to move before the stretch (set off
        // inside it, or within changeM + BAN_LEAD before it) goes on over no lane of, as round a joint at its
        // end (`isCut`): a route planned again from inside a yellow-lined avenue on the way (check-mac-routes
        // 東京タワー → 銀座四丁目) went round off the recorded streets, and 81 to 160 of check-mac-trips
        // arrived once less. Set off so in the kerb lane of the b9 review's built road (60 m and 20 m before
        // the lines too), the route crosses the line at that joint unflagged (a known gap).
        if (isStuck) {
            // Kept up to the next turn: no change between the yellow line and the junction either. Held so
            // with no room after (drivePath.ts's own `isKept`: roomAfter < need), the hold is shorter than
            // need + TURN_ROOM; held for `lands` alone, it can run on to any turn.
            const bool isPastRoom = roomAfter >= need;
            const float until = nextTurn ? nextTurn->s : total;
            int carried = laneAtEnd;
            for (size_t j = b + 1; j < n && samples[j].s < until; ++j) {
                carried = carryLane(carried, j - 1, j);
                forced[j] = carried;
                held[j] = 1;
                heldPastRoom[j] = isPastRoom;
            }
        }
        // In that lane from the start of the approach, so any change is over before the yellow line. These
        // points are this stretch's, whatever an earlier one's hold past it left there.
        int carried = lane;
        for (size_t j = a; !entry && j > zone; --j) {
            carried = carryLane(carried, j, j - 1);
            forced[j - 1] = carried;
            heldPastRoom[j - 1] = 0;
        }
        carried = lane;
        for (size_t j = a; j <= b; ++j) {
            carried = j > a ? carryLane(carried, j - 1, j) : lane;
            forced[j] = carried;
            held[j] = 1;
            heldPastRoom[j] = 0;
        }
        anchor = samples[b].s;
    }
    // Where the stretches hold the car in the rightmost lane of a two-way road of two lanes or more off their
    // yellow lines (`rightHeld`): in the room before one (moved into, or carried back by where it lies from
    // the lane wanted at its end), or kept on past one up to the next turn with no room to move across
    // between (`isStuck` as drivePath.ts has it, under need + TURN_ROOM). Each step's piece once. Why not
    // the hold past one for `lands` alone (`heldPastRoom`): it runs on to the next turn however far, and a
    // one-way avenue of four lanes with yellow lines turned right into that goes on as a two-way road of
    // two each way kept its right lane 1,019 m to a left turn unjudged (the b9 review's 12th round). Why not
    // only before a turn to the right past the stretch (`preparing[b]`, as after the b9 review's 10th round):
    // a two-way avenue of four lanes each way that goes on as a one-way one of four with yellow lines along
    // the same axis, whose lane 1 lies over its rightmost lane, was held there 58 m from the right turn into
    // it with a left turn 303 m on (check-mac-trips 257 from the sixth departure, edges 12667 to 12671), and
    // turned left from the right lane 40 m past a stretch's end (193 from the seventh). Why not keep the car
    // out of that lane instead (hold it only for the move across before the line, or a lane left of it): by
    // the reckoning alone, unrun, it leaves too little room to move across before the line (62 m for four
    // lanes of the six-lane avenue of 168 from the seventh, which takes 140 m), so the turn would be blocked
    // and the route planned round it, and the arrivals and stops would change. Why not the departure's own
    // lane (`forced[0]`): it is where the car is, not a lane the plan takes.
    bool inSpan = false;
    for (size_t j = 1; j < n; ++j) {
        const size_t step = samples[j].step;
        const auto& road = graph.roads[steps[step].edge];
        const bool twoWay = road.forward > 0 && road.backward > 0;
        const bool isRightmost = forced[j] >= 0 && !heldPastRoom[j] && samples[j].lanes >= 2 && twoWay &&
                                 forced[j] == samples[j].lanes - 1 && !samples[j].banned;
        const float along = (step ? 0 : start) + samples[j].s - legStart[step];
        auto& spans = plan.rightHeld;
        const bool extends = inSpan && isRightmost && spans.back().step == steps[step];
        inSpan = isRightmost;
        if (extends)
            spans.back().to = along;
        else if (isRightmost)
            spans.push_back({steps[step], along, along});
    }
    // The pieces kept out of a bus lane (offBus) in lane 1 as planned, each step's piece once. Why not where
    // a stretch holds another lane there: the car is in the lane the yellow line keeps it in, which
    // `rightHeld` and the check's own yellow-line clause answer for.
    bool inBusSpan = false;
    for (size_t j = 0; j < n; ++j) {
        const size_t step = samples[j].step;
        const bool isOffBus = offBus[j] && laneAt(j) == 1;
        const float along = (step ? 0 : start) + samples[j].s - legStart[step];
        auto& spans = plan.busHeld;
        const bool extends = inBusSpan && isOffBus && spans.back().step == steps[step];
        inBusSpan = isOffBus;
        if (extends)
            spans.back().to = along;
        else if (isOffBus)
            spans.push_back({steps[step], along, along});
    }
    // Turns approached in a held lane that does not go their way, judged at the point before the node
    // (drivePath.ts planLanes' approach, which has its レーン案内 too, data this build lacks), where a yellow
    // lane line runs within the bend into the turn. Why not wherever the lane is held, as drivePath.ts: a
    // lane held on from a stretch to the turn after it (no room to change between) is turned from past the
    // end of the line, crossing none, and the routes to 銀座四丁目 of check-mac-routes were planned again
    // round a U-turn 29 m past a line's end, off the roads they were recorded on. Why not where the held lane
    // is the one that lands on the planned lane of the road after a slight turn (`landing`): it was chosen so
    // that the curve goes on into that lane without crossing, though it is not the lane the plain plan wants
    // before the turn.
    for (size_t node = 1; node < n; ++node) {
        // Nor at a junction gone straight over before that turn (Turning::isAnothers): barred there, the
        // route planned again could not go on past the turn either.
        const bool isTurn = turnAt[node] && !turnAt[node]->isAnothers;
        if (!isTurn)
            continue;
        const size_t j = node - 1;
        const int lane = laneAt(j);
        const bool isWrongLane = held[j] && lane != want[j];
        const bool isLanded = landing(node) == std::optional(lane);
        if (isWrongLane && !isLanded && yellowInBend(node))
            block(turnAt[node]->step);
    }
    // Within the painted lines of the lane a point is held in (drivePath.ts laneBand), in lanes.
    const auto inBand = [&](size_t j, float value) {
        const float top = float(samples[j].lanes - 1);
        value = clamp(value, 0.f, top);
        if (!held[j])
            return value;
        const float lane = float(laneAt(j));
        const float margin =
            std::min(law::laneBandMarginM, samples[j].width * law::laneBandMaxShare) / samples[j].width;
        return clamp(value, std::max(0.f, lane - .5f + margin), std::min(top, lane + .5f - margin));
    };
    // drivePath: eased at LANE_SLOPE forward from where the plan changes (a turn's curve ends in the
    // lane planned after it), then backward so the car is in the lane each turn starts from. The offset is
    // eased in metres, as drivePath eases it. Across a joint where the route gets ready for a turn to the
    // right on both sides, a lane goes on by where it lies. Why not by its number there: where a
    // right-turn lane is added at a joint, the right lane of two (1.75 m left of the axis) is lane 1 of
    // three 5.25 m left, and the path swung 3 m left before the turn and back. Elsewhere it goes on by its
    // number, kerb lane to kerb lane. Why not by where it lies everywhere, as drivePath carries its offset:
    // this build's surveyed roads meet off each other's lanes. Where a 進路変更禁止 avenue of six lanes goes
    // on 17 m after its yellow lines as a street of two in line with its lane 2 (晴海,
    // measure-offline-routes), the move across two lanes was pulled back into the stretch and its joint's
    // curve carried it over the yellow line. Out of a stretch the held lane goes on by where it lies only at
    // the stretch's own end joint and only into the lane it lies over (`shift` below), so a move across after
    // it starts past that joint (check-mac-trips 1 to 160, where departure 0's yellow stretch from a divided
    // carriageway into an undivided one was booked so before, book none).
    const auto byNumber = [&](size_t j) {
        const bool joint = samples[j].step != samples[j - 1].step;
        const bool isCarried = (preparing[j - 1] && preparing[j]) || (returning[j - 1] && returning[j]);
        const bool getsReady = isCarried && !held[j - 1] && !held[j];
        return joint && !getsReady;
    };
    // Into, along and out of a stretch, where the held lanes lie over each other (carryLane), the lane goes
    // on by where it lies: the lane counted on the road after is the one before plus `shift`. Why not by its
    // number there: the stretch's lane 1 of five, chosen as the one that lies over the kerb lane of the two
    // after it (秋葉原, edge 5455 into 5468), went on into their lane 1, 4.7 m right, and the path moved
    // across the yellow line just before the joint; and 銀座's kerb lanes lie 3.25 m apart (edge 3710 into
    // 3709).
    vector<int> shift(n, 0);
    for (size_t j = 1; j < n; ++j) {
        const bool isHeldJoint =
            byNumber(j) && !turnAt[j - 1] && forced[j - 1] >= 0 && (held[j - 1] || held[j]);
        if (!isHeldJoint)
            continue;
        const auto onto = across(j - 1, laneAt(j - 1));
        const bool isOver = onto && (forced[j] < 0 || *onto == laneAt(j));
        if (isOver)
            shift[j] = *onto - laneAt(j - 1);
    }
    vector<float> lane(n);
    float offset = offsetOf(0, clamp(fromLane, 0.f, float(samples[0].lanes - 1)));
    for (size_t j = 0; j < n; ++j) {
        const float target = offsetOf(j, float(laneAt(j)));
        const bool throughTurn = j > 0 && turnAt[j - 1];
        if (throughTurn)
            offset = target;
        else if (j > 0) {
            if (byNumber(j))
                offset = offsetOf(j, lane[j - 1] + float(shift[j]));
            const float ease = law::laneSlope * (samples[j].s - samples[j - 1].s);
            offset = clamp(target, offset - ease, offset + ease);
        }
        lane[j] = inBand(j, laneOfOffset(j, offset));
        offset = offsetOf(j, lane[j]);
    }
    std::optional<float> next;
    float nextS = 0;
    for (size_t k = n; k-- > 0;) {
        if (turnAt[k]) {
            next = offsetOf(k, float(laneAt(k)));
            nextS = samples[k].s;
        }
        float v = lane[k];
        const bool numbered = next && !turnAt[k] && k + 1 < n && byNumber(k + 1);
        if (numbered)
            next = offsetOf(k, lane[k + 1] - float(shift[k + 1]));
        if (next) {
            const float ease = law::laneSlope * (nextS - samples[k].s);
            v = inBand(k, laneOfOffset(k, clamp(offsetOf(k, v), *next - ease, *next + ease)));
        }
        lane[k] = v;
        next = offsetOf(k, v);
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
    rightLane = false;
    const auto& m = sample.road;
    if (!m) {
        timer.reset();
        return false;
    }
    const auto& road = graph.roads[m.step.edge];
    const auto counted = countedLane(graph, m, sample.facing);
    const int lanes = road.lanes(counted.counting);
    const bool twoWay = road.forward > 0 && road.backward > 0;
    const bool judgedWay = lanes >= 2 && twoWay && std::abs(counted.align) > law::laneUseAlign;
    if (!judgedWay) {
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
    const bool isTurnNear = ahead && ahead->at - sample.routeAt < law::rightTurnPrepM;
    const bool isPreparingRight = isTurnNear && preparesRight(ahead->turn);
    // Where the lane plan holds the right lane off a 進路変更禁止 stretch's yellow line (Route::rightHeld),
    // whichever way the next turn goes, the right lane is none either. Why not RIGHT_TURN_PREP_M and the
    // turn's way alone, as laneUse.ts: the plan's room before the line (drivePath.ts needWidest) reaches
    // further back, and the lane it lands in at the stretch's end can be the right lane of the two-way road
    // before it with a left turn ahead. The autopilot driving the first at 10 to 12.5 km/h through a green
    // light was booked (check-mac-trips 168 from the seventh departure, 69.3 m), and so was its route driven
    // by hand at 10.3 km/h along the second (257 from the sixth, 64.7 m). The Web has that gap too.
    const bool isHeldRight =
        sample.route && std::any_of(sample.route->rightHeld.begin(), sample.route->rightHeld.end(),
                                    [&](const RoadSpan& span) {
                                        return span.step == m.step && m.along >= span.from &&
                                               m.along <= span.to;
                                    });
    // Where the autopilot's plan keeps out of the leftmost lane of a bus lane in force (Route::busHeld), lane
    // 1 of two is the leftmost the car may keep to. Why not as laneUse.ts, which books it there: on a two-way
    // road of two lanes each way the plan would be booked either way, 通行帯違反 of the 専用通行帯 after 3 s
    // in the leftmost lane or of this rule after 20 s in the right one, and 第20条の2 keeps ordinary cars out
    // of the first. Why only the plan's pieces and not wherever a bus lane holds: by hand the check stays the
    // Web's. Why only while the pilot drives (`busHeld`, not the route's): let go, the route stays until the
    // next plan, and the right lane driven by hand beside the bus lane went unbooked (b10 review).
    const bool isBusHeld =
        sample.busHeld &&
        std::any_of(sample.busHeld->begin(), sample.busHeld->end(), [&](const RoadSpan& span) {
            return span.step == m.step && m.along >= span.from && m.along <= span.to;
        });
    // isLaneChangeBanned: kept in the lane by a yellow lane line (第26条の2第3項).
    const bool banned = road.noChange && lanes >= 2;
    const bool isRightLane =
        counted.lane == lanes - 1 && !isPreparingRight && !isHeldRight && !isBusHeld && !banned;
    rightLane = isRightLane;
    const bool isAtSpeed = sample.kmh > law::laneUseMinKmh;
    if (!isAtSpeed) {
        timer.reset();
        return false;
    }
    return timer.held(isRightLane, sample.now, law::laneUseHeldMs / 1000);
}

bool inBusLane(const Graph& graph, const Match& m, Point facing, int code, RuleClock at) {
    if (!m)
        return false;
    const auto& road = graph.roads[m.step.edge];
    const auto counted = countedLane(graph, m, facing);
    const bool isAlong = std::abs(counted.align) > law::busLaneAlign;
    const bool isWide = road.lanes(counted.counting) >= 2;
    if (!isAlong || !isWide)
        return false;
    const bool isInForce = road.inForce(code, at, counted.travel.sign);
    return isInForce && counted.lane == 0;
}

bool turningLeftSoon(const Graph& graph, const Match& m, Point p, Point facing, const Route* route,
                     float routeAt) {
    if (!m)
        return false;
    const auto& road = graph.roads[m.step.edge];
    const int travel = m.step.sign * (dot(facing, road.direction(m.step.sign)) > 0 ? 1 : -1);
    // To the end of the street ahead: the chain the road is a piece of, the Web's Segment. Why not the road's
    // own end: this build cuts a street into pieces of a few metres at its junctions and bends, so a junction
    // 30 m on would seldom be within reach of the piece under the car. A road of a graph never built has no
    // chain, and its own end is the street's.
    const auto link = graph.chainOf(m.step.edge);
    const auto onChain = graph.onChain(link.chain, p);
    const float toRoadEnd = travel == m.step.sign ? road.length() - m.along : m.along;
    float toNode = toRoadEnd;
    if (onChain) {
        const float length = graph.chainSpans[size_t(link.chain)].length;
        toNode = travel * link.sign > 0 ? length - onChain->along : onChain->along;
    }
    if (toNode < law::busJunctionM)
        return true;
    if (!route)
        return false;
    // The route's next turn ahead, whichever way it goes (busLane.ts: the first maneuver past routeAt).
    for (const auto& turn : route->turns) {
        const bool beyond = turn.turn != Turn::Straight && turn.at > routeAt;
        if (!beyond)
            continue;
        return turn.at - routeAt < law::busLeftTurnPrepM && preparesLeft(turn.turn);
    }
    return false;
}

bool countedInBusLane(const Graph& graph, const Match& m, Point p, Point facing, RuleClock at,
                      const Route* route, float routeAt) {
    const bool isInLane = inBusLane(graph, m, facing, rules::busLaneCode, at);
    if (!isInLane)
        return false;
    return !turningLeftSoon(graph, m, p, facing, route, routeAt);
}

bool countedInBusPriority(const Graph& graph, const Match& m, Point p, Point facing, RuleClock at,
                          const Route* route, float routeAt, std::span<const BusSeen> buses) {
    const bool isInLane = inBusLane(graph, m, facing, rules::busPriorityCode, at);
    if (!isInLane)
        return false;
    const bool isLeftSoon = turningLeftSoon(graph, m, p, facing, route, routeAt);
    if (isLeftSoon)
        return false;
    return busBehind(p, facing, buses);
}

bool busBehind(Point car, Point facing, std::span<const BusSeen> buses) {
    const Point side = left(facing);
    return std::any_of(buses.begin(), buses.end(), [&](const BusSeen& bus) {
        const bool isSameWay = dot(bus.forward, facing) >= law::busSameWay;
        if (!isSameWay)
            return false;
        const Point rel = bus.p - car;
        const float along = dot(rel, facing);
        return along < 0 && along > -law::busBehindM && std::abs(dot(rel, side)) < law::busInLineM;
    });
}

BusLaneLaw::Events BusLaneLaw::step(const Graph& graph, const BusLaneSample& s,
                                    std::span<const BusSeen> buses) {
    const auto& m = s.road;
    const bool isInLane =
        s.kmh > law::busLaneMinKmh && countedInBusLane(graph, m, s.p, s.facing, s.at, s.route, s.routeAt);
    const bool isBusBehind = s.kmh > law::busPriorityMinKmh &&
                             countedInBusPriority(graph, m, s.p, s.facing, s.at, s.route, s.routeAt, buses);
    Events events;
    events.busLane = lane.held(isInLane, s.now, law::busLaneHeldMs / 1000);
    events.busPriority = priority.held(isBusBehind, s.now, law::busMoveOutMs / 1000);
    return events;
}
} // namespace tokyo
