#include "SignalLaw.hpp"
#include <algorithm>
#include <array>

namespace tokyo {
namespace {
// The autopilot also signals a turn whose angle lies this close (degrees) inside a band that needs
// none: the car runs a little off its path and the check measures its own heading. Why not the bands
// alone: a 20° bend left by the path read 23° from the car and was booked. It is a margin of this
// build's steering, not a threshold of the rule, so it is not read from TS.
constexpr float turnMarginDegrees = 6;
// The side the autopilot shows for a turn of `degrees`: the check's side, a slight right too (as
// autoDriver.ts laneSignal does; harmless where none is needed), and within the margin of a band.
int pilotTurnSide(float degrees) {
    const bool uturn = std::abs(degrees) > law::uturnDegrees;
    if (uturn)
        return 1;
    const float slight = law::slightDegrees - turnMarginDegrees;
    if (degrees > slight)
        return -1;
    return degrees < -slight ? 1 : 0;
}
// sideOf (src/world/laneLinks.ts): where `branch` (a point on it) lies from the trunk arriving with
// `sign`, -1 left, 1 right.
int sideOf(const Road& trunk, int sign, Point branch) {
    const float lateral = dot(branch - trunk.start(sign), left(trunk.direction(sign)));
    return lateral >= 0 ? -1 : 1;
}
} // namespace

float turnDegrees(Point in, Point out) {
    return std::atan2(dot(left(in), out), dot(in, out)) / rad;
}
Turn turnClass(float degrees) {
    if (std::abs(degrees) > law::uturnDegrees)
        return Turn::Uturn;
    if (degrees > law::turnDegrees)
        return Turn::Left;
    if (degrees > law::slightDegrees)
        return Turn::SlightLeft;
    if (degrees < -law::turnDegrees)
        return Turn::Right;
    if (degrees < -law::slightDegrees)
        return Turn::SlightRight;
    return Turn::Straight;
}
int signalSide(Turn turn) {
    const bool leftward = turn == Turn::Left || turn == Turn::SlightLeft;
    if (leftward)
        return -1;
    const bool rightward = turn == Turn::Right || turn == Turn::Uturn;
    return rightward ? 1 : 0;
}
int laneOf(const Road& road, int sign, float side) {
    const int n = road.lanes(sign);
    if (n <= 0)
        return -1;
    const float half = road.laneWidth(sign) * .5f;
    const bool beyondKerb = side > road.laneOffset(sign, 0) + half;
    if (beyondKerb)
        return -1;
    const bool overCentre = side < road.laneOffset(sign, n - 1) - half;
    if (overCentre)
        return n;
    int best = 0;
    for (int lane = 1; lane < n; ++lane)
        if (std::abs(side - road.laneOffset(sign, lane)) < std::abs(side - road.laneOffset(sign, best)))
            best = lane;
    return best;
}

SignalEvents SignalLaw::step(const Graph& graph, const SignalSample& sample) {
    SignalEvents events;
    if (sample.jumped)
        reset();
    const auto& m = sample.road;
    const Road* road = m ? &graph.roads[m.step.edge] : nullptr;
    const Point along = road ? road->direction(m.step.sign) : Point{};
    const float align = dot(sample.facing, along);
    // The way the car goes along the road (main.ts: dir from the sign of align). Why not m.step.sign
    // alone: locate gives a one-way street its own direction whichever way the car faces, and going
    // against it the junction behind was watched and judged a U-turn 25 m on.
    const int dir = align > 0 ? 1 : -1;
    const int travel = m.step.sign * dir;
    // A junction is watched from TURN_WATCH_M before its node, while the car runs along the street.
    const bool watching = road && std::abs(align) > law::turnWatchAlign;
    if (watching && !turnWatch) {
        const int node = road->endNode(travel);
        const float toNode = dir > 0 ? road->length() - m.along : m.along;
        const bool junction = graph.nodes[node].junction();
        if (junction && toNode < law::turnWatchM)
            turnWatch = Watch{along * float(dir), graph.nodes[node].p, sample.seconds};
    }
    const bool judged = turnWatch && distance(sample.p, turnWatch->node) > law::turnJudgedM;
    if (judged) {
        const float degrees = turnDegrees(turnWatch->in, sample.facing);
        events.turn = TurnJudged{signalSide(turnClass(degrees)), degrees, turnWatch->since, turnWatch->node,
                                 distance(sample.p, turnWatch->node)};
        turnWatch.reset();
    }
    // isInTurn: within TURN_JUDGED_M of the node on a street that leaves the approach other than
    // straight on (a slight bend to the right too), no lane is counted.
    const Point roadAlong = along * (align >= 0 ? 1.f : -1.f);
    const bool turning = road && turnWatch && distance(sample.p, turnWatch->node) <= law::turnJudgedM &&
                         turnClass(turnWatch->in, roadAlong) != Turn::Straight;
    std::optional<HeldLane> counted;
    const bool counting = road && sample.kmh > law::laneCountKmh && !turning &&
                          road->lanes(m.step.sign) >= 2 && std::abs(align) > law::laneAlong;
    // laneCountedIn: the road's own lanes, counted from the left of the way the car goes (lateral *
    // sign(align)). Why not the lanes of `travel`: against a one-way street there are none, and the
    // Web build counts that street's lanes mirrored.
    if (counting)
        counted = HeldLane{m.step.edge, travel, laneOf(*road, m.step.sign, m.side * float(dir))};
    // laneChangeSide: on the same road the same way, from one of its lanes to another.
    const auto isLane = [&](int lane) { return lane >= 0 && lane < road->lanes(m.step.sign); };
    const bool changed = counted && laneHeld && laneHeld->edge == counted->edge &&
                         laneHeld->sign == counted->sign && laneHeld->lane != counted->lane &&
                         isLane(laneHeld->lane) && isLane(counted->lane);
    if (changed)
        events.lane = LaneChanged{counted->lane < laneHeld->lane ? -1 : 1, laneHeld->lane, counted->lane,
                                  counted->edge, m.side};
    laneHeld = counted;
    return events;
}

SignalSample routeSample(const Graph& graph, const Route& route, float at, float kmh, float seconds) {
    const Point p = route.sample(at);
    const Point facing = route.tangent(at);
    const auto step = route.stepAt(at);
    const Road* under = step ? &graph.roads[step.edge] : nullptr;
    const float y = under ? under->height(p) + under->pavementLift() : 0.f;
    const int layer = under ? under->layer() : 0;
    SignalSample sample{p, facing, {}, kmh, seconds, false};
    const auto m = graph.locate(p, lawLocateM, facing, y, false, layer);
    const bool onRoad = m && m.gap <= graph.roads[m.step.edge].width * .5f + lawRoadMarginM;
    if (onRoad)
        sample.road = m;
    return sample;
}

namespace {
// Each junction the route goes through, judged as a watch begun on the road that arrives there would
// judge it: that road's direction against the route's 25 m past the node. Why not the replay alone:
// the path bends a few metres before a node that ends a short piece of road, below the watch's
// alignment there, while the car, which cuts the bend later, starts the watch on that piece (八重洲二丁目:
// the replay watched the crossing street and found no turn, the car was judged 106° left).
void addJunctions(const Graph& graph, const Route& route, float along, vector<SignalSpan>& spans) {
    int last = -1;
    for (size_t i = 1; i < route.path.size(); ++i) {
        const Step a = route.source[i - 1], b = route.source[i];
        const bool joins = a && b && a.edge != b.edge;
        if (!joins)
            continue;
        const auto& in = graph.roads[a.edge];
        const int node = in.endNode(a.sign);
        const bool junction = graph.nodes[node].junction() && node != last;
        if (!junction)
            continue;
        last = node;
        const Point p = graph.nodes[node].p;
        const float at = route.project(p, route.at[i] - law::turnJudgedM, route.at[i] + law::turnJudgedM);
        float out = at;
        while (out < route.length() && distance(route.sample(out), p) <= law::turnJudgedM)
            out += 1;
        const bool reached = distance(route.sample(out), p) > law::turnJudgedM;
        if (!reached || out < along)
            continue;
        const int side = pilotTurnSide(turnDegrees(in.direction(a.sign), route.tangent(out)));
        if (side)
            spans.push_back({at - law::signalBeforeM, out, at, side, SignalSpan::Turning});
    }
}
// 合流 (laneLinks.ts buildLaneLinks isMerge): the route leaves one expressway run for another at a
// node where that run also arrives (the trunk) and its own run goes on no further.
void addMerges(const Graph& graph, const Route& route, float along, vector<SignalSpan>& spans) {
    for (size_t i = 1; i < route.path.size(); ++i) {
        const Step a = route.source[i - 1], b = route.source[i];
        const bool joins = a && b && a.edge != b.edge;
        if (!joins)
            continue;
        const auto& from = graph.roads[a.edge];
        const auto& into = graph.roads[b.edge];
        const bool runs = from.run && into.run && from.run != into.run;
        const int node = from.endNode(a.sign);
        const bool atNode = node == (b.sign > 0 ? into.from : into.to);
        if (!runs || !atNode)
            continue;
        std::optional<Step> fed;
        bool continued = false;
        for (const auto out : graph.nodes[node].out) {
            const auto& r = graph.roads[out.edge];
            const bool arrives = out.edge != a.edge && r.lanes(-out.sign) > 0 && r.run == into.run;
            if (arrives && !fed)
                fed = Step{out.edge, -out.sign};
            continued |= out.edge != b.edge && r.lanes(out.sign) > 0 && r.run == from.run;
        }
        const bool merge = fed && !continued;
        if (!merge)
            continue;
        const auto& n = graph.nodes[node];
        const float at = route.project(n.p, route.at[i] - 30, route.at[i] + 30);
        if (at + law::mergeSignalPastM < along)
            continue;
        // The ramp's centreline MEASURE_M before the node, as sideOf samples the branch.
        const float back = std::max(0.f, at - law::sideMeasureM);
        const auto under = route.stepAt(back);
        const auto& ramp = under ? graph.roads[under.edge] : from;
        const Point branch = nearest(route.sample(back), ramp.a, ramp.b);
        const int rampSide = sideOf(graph.roads[fed->edge], fed->sign, branch);
        spans.push_back(
            {at - law::mergeSignalM, at + law::mergeSignalPastM, at, -rampSide, SignalSpan::Merging});
    }
}
} // namespace

vector<SignalSpan> previewSignals(const Graph& graph, const Route& route, SignalLaw law, float along) {
    vector<SignalSpan> spans;
    if (route.empty())
        return spans;
    // A speed that counts lanes: a lane change at any speed is signalled, as it may be counted.
    const float kmh = law::laneCountKmh + 1;
    const float start = std::max(0.f, along);
    const int count = int(route.length() - start);
    for (int k = 0; k <= count; ++k) {
        const float s = start + float(k);
        const auto sample = routeSample(graph, route, s, kmh, s);
        const auto events = law.step(graph, sample);
        if (events.turn) {
            const int side = pilotTurnSide(events.turn->degrees);
            const float node =
                route.project(events.turn->node, s - 2 * law::turnJudgedM - law::turnWatchM, s);
            if (side)
                spans.push_back({node - law::signalBeforeM, s, node, side, SignalSpan::Turning});
        }
        if (events.lane) {
            const auto& road = graph.roads[sample.road.step.edge];
            const float lead = std::max(law::signalBeforeM, law::signalLeadS * float(road.limit) / 3.6f);
            spans.push_back({s - lead, s + law::laneCrossingM, s, events.lane->side, SignalSpan::Changing});
        }
    }
    // After the replay's: where the two disagree on a stretch, the replay measured as the check does.
    addJunctions(graph, route, along, spans);
    addMerges(graph, route, along, spans);
    return spans;
}

int pilotSide(const vector<SignalSpan>& spans, float at, int drift) {
    std::array<const SignalSpan*, 3> covering{};
    for (const auto& span : spans) {
        const bool covers = span.from <= at && at <= span.to;
        auto& first = covering[span.cause];
        if (covers && !first)
            first = &span;
    }
    const auto* turn = covering[SignalSpan::Turning];
    if (turn)
        return turn->side;
    const auto* change = covering[SignalSpan::Changing];
    const int across = drift ? drift : change ? change->side : 0;
    const auto* merge = covering[SignalSpan::Merging];
    const bool movingOnPastNode = merge && at > merge->at && across;
    if (merge && !movingOnPastNode)
        return merge->side;
    return across;
}
} // namespace tokyo
