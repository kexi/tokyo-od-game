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
    switch (turn) {
    case Turn::Straight:
        return law::straightSide;
    case Turn::SlightLeft:
        return law::slightLeftSide;
    case Turn::Left:
        return law::leftSide;
    case Turn::SlightRight:
        return law::slightRightSide;
    case Turn::Right:
        return law::rightSide;
    case Turn::Uturn:
        return law::uturnSide;
    }
    return 0;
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

Step onward(const Graph& graph, Step step) {
    const auto& node = graph.nodes[graph.roads[step.edge].endNode(step.sign)];
    const bool through = node.out.size() == 2;
    if (!through)
        return {};
    const Step next = node.out[0].edge == step.edge ? node.out[1] : node.out[0];
    const bool loop = next.edge == step.edge;
    return loop ? Step{} : next;
}
std::optional<JunctionAhead> junctionAhead(const Graph& graph, Step step, float toEnd, float reach) {
    float metres = toEnd;
    // Pieces are 0.5 m or longer (Navigation.cpp split), so this many reach any junction in range.
    const int pieces = int(reach / .5f) + 2;
    for (int k = 0; k < pieces && metres < reach; ++k) {
        const int node = graph.roads[step.edge].endNode(step.sign);
        if (graph.nodes[node].junction())
            return JunctionAhead{node, metres};
        step = onward(graph, step);
        if (!step)
            return std::nullopt;
        metres += graph.roads[step.edge].length();
    }
    return std::nullopt;
}

namespace {
// Counted lanes stay comparable from one piece to the next of a street where its lanes are laid out
// alike: the same number, width and place. Where they change (a lane added or dropped, the street
// widened) the lane is counted afresh, as main.ts counts afresh on a new segment. Why a tolerance:
// the fitted widths of neighbouring pieces differ by centimetres, under which no car changes lanes.
constexpr float sameLaneM = .05f;
bool alike(const Road& a, int signA, const Road& b, int signB) {
    const bool count = a.lanes(signA) == b.lanes(signB);
    const bool width = std::abs(a.laneWidth(signA) - b.laneWidth(signB)) < sameLaneM;
    const bool place = std::abs(a.laneOffset(signA, 0) - b.laneOffset(signB, 0)) < sameLaneM;
    return count && width && place;
}
} // namespace

bool sameSegment(const Graph& graph, Step held, int heldCounting, Step now, int nowCounting) {
    const bool samePiece = held == now;
    if (samePiece)
        return true;
    const bool sameChain = graph.chainOf(held.edge).chain == graph.chainOf(now.edge).chain;
    const bool sameWay = graph.chainWay(held.edge, held.sign) == graph.chainWay(now.edge, now.sign);
    // Why the chain rather than only the next piece (as b0 compared): it is the Web build's unit, the
    // segment, and it holds without assuming that two looks fall on neighbouring pieces.
    return sameChain && sameWay &&
           alike(graph.roads[held.edge], heldCounting, graph.roads[now.edge], nowCounting);
}

namespace {
// laneChangeSide's "the same segment" for the lanes the 合図 check holds.
bool sameStreet(const Graph& graph, const SignalLaw::HeldLane& held, const SignalLaw::HeldLane& now) {
    return sameSegment(graph, {held.edge, held.sign}, held.counting, {now.edge, now.sign}, now.counting);
}
} // namespace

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
    // Why along the street to the junction, not to the end of the piece: on the last piece before a
    // junction, 1 m long, the watch began only there, and a side street that met the main line at 45°
    // just before it began it first (押上: straight on was judged a left turn 25 m on).
    const bool watching = road && std::abs(align) > law::turnWatchAlign;
    if (watching && !turnWatch) {
        const float toEnd = dir > 0 ? road->length() - m.along : m.along;
        const auto ahead = junctionAhead(graph, {m.step.edge, travel}, toEnd, law::turnWatchM);
        if (ahead)
            turnWatch = Watch{along * float(dir), graph.nodes[ahead->node].p, sample.seconds};
    }
    const bool judged = turnWatch && distance(sample.p, turnWatch->node) > law::turnJudgedM;
    if (judged) {
        const float degrees = turnDegrees(turnWatch->in, sample.facing);
        events.turn = TurnJudged{signalSide(turnClass(degrees)), degrees, turnWatch->since, turnWatch->node,
                                 distance(sample.p, turnWatch->node)};
        turnWatch.reset();
    }
    const auto counted = count(graph, sample);
    if (counted)
        events.lane = change(graph, *counted, m.side);
    laneHeld = counted;
    return events;
}

bool SignalLaw::turning(const Graph& graph, const SignalSample& sample) const {
    const auto& m = sample.road;
    if (!m || !turnWatch)
        return false;
    const Point along = graph.roads[m.step.edge].direction(m.step.sign);
    const Point roadAlong = along * (dot(sample.facing, along) >= 0 ? 1.f : -1.f);
    return distance(sample.p, turnWatch->node) <= law::turnJudgedM &&
           turnClass(turnWatch->in, roadAlong) != Turn::Straight;
}

CountedLane countedLane(const Graph& graph, const Match& m, Point facing) {
    const auto& road = graph.roads[m.step.edge];
    const float align = dot(facing, road.direction(m.step.sign));
    const int dir = align > 0 ? 1 : -1;
    // laneCountedIn: the road's own lanes, counted from the left of the way the car goes (lateral *
    // sign(align)). Why not the lanes of `travel`: against a one-way street there are none, and the
    // Web build counts that street's lanes mirrored.
    return {
        {m.step.edge, m.step.sign * dir}, m.step.sign, laneOf(road, m.step.sign, m.side * float(dir)), align};
}

std::optional<SignalLaw::HeldLane> SignalLaw::count(const Graph& graph, const SignalSample& sample) const {
    const auto& m = sample.road;
    if (!m)
        return std::nullopt;
    const auto& road = graph.roads[m.step.edge];
    const auto lane = countedLane(graph, m, sample.facing);
    // isInTurn: within TURN_JUDGED_M of the node on a street that leaves the approach other than
    // straight on (a slight bend to the right too), no lane is counted.
    const bool runsAlong = sample.route || std::abs(lane.align) > law::laneAlong;
    const bool counting = sample.kmh > law::laneCountKmh && !turning(graph, sample) &&
                          road.lanes(m.step.sign) >= 2 && runsAlong;
    if (!counting)
        return std::nullopt;
    return HeldLane{lane.travel.edge, lane.travel.sign, lane.lane, lane.counting};
}

std::optional<LaneChanged> SignalLaw::change(const Graph& graph, const HeldLane& now, float side) const {
    // laneChangeSide: on the same street the same way, from one of its lanes to another.
    const int lanes = graph.roads[now.edge].lanes(now.counting);
    const auto isLane = [&](int lane) { return lane >= 0 && lane < lanes; };
    const bool changed = laneHeld && sameStreet(graph, *laneHeld, now) && laneHeld->lane != now.lane &&
                         isLane(laneHeld->lane) && isLane(now.lane);
    if (!changed)
        return std::nullopt;
    return LaneChanged{now.lane < laneHeld->lane ? -1 : 1, laneHeld->lane, now.lane, now.edge, side};
}

int SignalLaw::crossing(const Graph& graph, const SignalSample& sample) const {
    const auto counted = count(graph, sample);
    const auto changed = counted ? change(graph, *counted, sample.road.side) : std::nullopt;
    return changed ? changed->side : 0;
}

SegmentEvents SegmentLaw::step(const Graph& graph, const SegmentSample& sample) {
    if (sample.jumped)
        track.reset();
    return {changedLane(graph, sample), turnedBack(graph, sample)};
}

bool SegmentLaw::changedLane(const Graph& graph, const SegmentSample& sample) {
    const auto& m = sample.road;
    const Road* road = m ? &graph.roads[m.step.edge] : nullptr;
    // isLaneChangeBanned (src/world/laneChange.ts): yellow between the lanes, two or more of them.
    const bool banned = road && road->noChange && road->lanes(m.step.sign) >= 2;
    if (!banned) {
        track.reset();
        return false;
    }
    const auto now = countedLane(graph, m, sample.facing);
    const bool counting =
        sample.kmh > law::laneChangeMinKmh && std::abs(now.align) > law::laneChangeAlign && !sample.turning;
    if (!counting) {
        track.reset();
        return false;
    }
    // From lane to lane only: coming in over the edge or the centre line (a turn's curve, a street
    // that widens) crosses no yellow lane line.
    const int lanes = road->lanes(now.counting);
    const auto isLane = [&](int lane) { return lane >= 0 && lane < lanes; };
    const bool changed = track &&
                         sameSegment(graph, track->travel, track->counting, now.travel, now.counting) &&
                         track->lane != now.lane && isLane(track->lane) && isLane(now.lane);
    track = now;
    return changed;
}

bool SegmentLaw::turnedBack(const Graph& graph, const SegmentSample& sample) {
    const auto& m = sample.road;
    const bool otherStreet = heading && m && graph.chainOf(m.step.edge).chain != heading->chain;
    if (otherStreet)
        heading.reset();
    if (!m)
        return false;
    const auto& road = graph.roads[m.step.edge];
    // Against the road's own direction, as the Web build's align is against the segment's. Why not
    // the located step's: on a two-way road locate picks the step the car faces along, so the
    // alignment against it stays positive through a U-turn.
    const float align = dot(sample.facing, road.direction());
    const bool reading = std::abs(align) > law::uturnAlign && sample.kmh > law::uturnMinKmh;
    if (!reading)
        return false;
    const int chain = graph.chainOf(m.step.edge).chain;
    const int way = graph.chainWay(m.step.edge, align > 0 ? 1 : -1);
    const bool flipped = heading && heading->chain == chain && heading->way != way &&
                         sample.seconds - heading->at < law::uturnWithinMs / 1000;
    heading = Heading{chain, way, sample.seconds};
    return flipped && road.inForce(rules::noUturnCode, sample.at);
}

SignalSample routeSample(const Graph& graph, const Route& route, float at, float kmh, float seconds,
                         float aside) {
    const Point facing = route.tangent(at);
    const Point p = route.sample(at) + left(facing) * aside;
    const auto step = route.stepAt(at);
    const Road* under = step ? &graph.roads[step.edge] : nullptr;
    const float y = under ? under->height(p) + under->pavementLift() : 0.f;
    const int layer = under ? under->layer() : 0;
    SignalSample sample{p, facing, {}, kmh, seconds, false, true};
    const auto m = graph.locate(p, lawLocateM, facing, y, false, layer);
    const bool onRoad = m && m.gap <= graph.roads[m.step.edge].width * .5f + lawRoadMarginM;
    if (onRoad)
        sample.road = m;
    return sample;
}

// Each junction the route goes through, judged as a watch begun on the road that arrives there would
// judge it: that road's direction against the route's 25 m past the node. Why not the replay alone:
// the path bends a few metres before a node that ends a short piece of road, below the watch's
// alignment there, while the car, which cuts the bend later, starts the watch on that piece (八重洲二丁目:
// the replay watched the crossing street and found no turn, the car was judged 106° left).
vector<RouteTurn> routeTurns(const Graph& graph, const Route& route) {
    vector<RouteTurn> turns;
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
        const auto& onward = graph.roads[b.edge];
        const float nodeDegrees = turnDegrees(in.direction(a.sign), onward.direction(b.sign));
        const float degrees = reached ? turnDegrees(in.direction(a.sign), route.tangent(out)) : nodeDegrees;
        const bool expressway = in.deck || onward.deck;
        turns.push_back({at, out, node, degrees, turnClass(degrees), nodeDegrees, reached, expressway});
    }
    return turns;
}

vector<RouteTurn> laneTurnsOn(const Graph& graph, const Route& route) {
    if (!route.laneTurns)
        return {};
    const auto driven = routeTurns(graph, route);
    vector<RouteTurn> turns;
    size_t next = 0;
    for (auto turn : *route.laneTurns) {
        // In order, not by node alone: a route can pass one node twice (a way round a banned turn).
        auto found = driven.begin() + std::ptrdiff_t(next);
        while (found != driven.end() && found->node != turn.node)
            ++found;
        const bool isOnRoute = found != driven.end();
        const Point p = graph.nodes[turn.node].p;
        if (isOnRoute) {
            turn.at = found->at;
            turn.judgedAt = found->judgedAt;
            next = size_t(found - driven.begin()) + 1;
        } else if (!route.empty()) {
            // Past the end: as far beyond it as the node. Why not drop the turn: the plan's right lane leads
            // up to the end for it, and the check would book that lane as 通行帯違反 with no turn ahead.
            const float judgedPast = turn.judgedAt - turn.at;
            const bool isPast = next == driven.size();
            turn.at = isPast ? route.length() + distance(route.path.back(), p) : route.project(p);
            turn.judgedAt = turn.at + judgedPast;
        }
        turns.push_back(turn);
    }
    return turns;
}

namespace {
void addJunctions(const Graph& graph, const Route& route, float along, vector<SignalSpan>& spans) {
    for (const auto& turn : routeTurns(graph, route)) {
        if (!turn.judged || turn.judgedAt < along)
            continue;
        const int side = pilotTurnSide(turn.degrees);
        if (side) {
            spans.push_back(
                {turn.at - law::signalBeforeM, turn.judgedAt, turn.at, side, SignalSpan::Turning});
            continue;
        }
        // A turn at the node that the route has undone by TURN_JUDGED_M past it (a right turn into a wide
        // street and straight away left out of it: 銀座四丁目, 127° right then 111° left 23 m on). The
        // route reads straight on there, while the car, still rounding the first turn, is judged on it
        // (95.7° right) and was booked. autoDriver.ts laneSignal signals each maneuver, classified at its
        // node, from SIGNAL_BEFORE before it, so the node's own side is shown up to the node, ahead of the
        // next turn's span (the nearer node's span takes precedence, and of one node's the earlier in the
        // list, pilotSide). Why only turns of
        // TURN_DEGREES or more at the node: a slight kink straightened out is driven as the route reads.
        const Turn atNode = turnClass(turn.nodeDegrees);
        const bool undone = atNode == Turn::Left || atNode == Turn::Right || atNode == Turn::Uturn;
        if (undone)
            spans.insert(spans.begin(), {turn.at - law::signalBeforeM, turn.at, turn.at, signalSide(atNode),
                                         SignalSpan::Turning});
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

namespace {
// The piece and the lane a sample lies in, as the check counts it (-1: no road).
std::pair<int, int> laneUnder(const Graph& graph, const SignalSample& sample) {
    const auto& m = sample.road;
    if (!m)
        return {-1, 0};
    const auto& road = graph.roads[m.step.edge];
    const float dir = dot(sample.facing, road.direction(m.step.sign)) > 0 ? 1.f : -1.f;
    return {m.step.edge, laneOf(road, m.step.sign, m.side * dir)};
}
// The replay looks every metre of the route, and every 5 cm of a metre over which the piece or the
// lane under the route changes. Why finer there: the check looks every tick (5–14 cm), and the path
// eases across a seam where the lanes change within a metre of it (西新宿: a lane line crossed 0.3 m
// before the seam was never looked at, and the car was booked there). Why not 5 cm everywhere: a
// replay of a 5 km route would take tens of milliseconds at a survey swap.
constexpr float replayStepM = 1, replayFineM = .05f;
// The lanes are also counted MOVING_ACROSS_M to either side of the route: the car runs that close
// to it before its offset is signalled as a move across (pilotIndicator), and where the route passes
// a lane line by less (at a seam it may cross right on the seam) the car crosses or not by its own
// error (a car 6 cm right of the route was in the other lane for 0.3 m and was booked).
constexpr std::array<float, 3> replayAside{0, law::movingAcrossM, -law::movingAcrossM};
} // namespace

vector<SignalSpan> previewSignals(const Graph& graph, const Route& route, SignalLaw law, float along) {
    vector<SignalSpan> spans;
    if (route.empty())
        return spans;
    // A speed that counts lanes: a lane change at any speed is signalled, as it may be counted.
    const float kmh = law::laneCountKmh + 1;
    const float start = std::max(0.f, along), end = route.length();
    // The check on the route itself judges turns and counts lanes; its copies to either side only
    // count lanes.
    std::array<SignalLaw, 3> laws{law, law, law};
    using Samples = std::array<SignalSample, 3>;
    const auto sampleAt = [&](float s) {
        Samples samples;
        for (size_t k = 0; k < laws.size(); ++k)
            samples[k] = routeSample(graph, route, s, kmh, s, replayAside[k]);
        return samples;
    };
    const auto changesLane = [&](const Samples& a, const Samples& b) {
        bool changes = false;
        for (size_t k = 0; k < a.size(); ++k)
            changes |= laneUnder(graph, a[k]) != laneUnder(graph, b[k]);
        return changes;
    };
    const auto addLane = [&](float s, const SignalSample& sample, const LaneChanged& lane) {
        const auto& road = graph.roads[sample.road.step.edge];
        const float lead = std::max(law::signalBeforeM, law::signalLeadS * float(road.limit) / 3.6f);
        spans.push_back({s - lead, s + law::laneCrossingM, s, lane.side, SignalSpan::Changing});
    };
    const auto look = [&](float s, const Samples& samples) {
        for (size_t k = 1; k < laws.size(); ++k) {
            const auto aside = laws[k].step(graph, samples[k]);
            if (aside.lane)
                addLane(s, samples[k], *aside.lane);
        }
        const auto& sample = samples[0];
        const auto events = laws[0].step(graph, sample);
        if (events.turn) {
            const int side = pilotTurnSide(events.turn->degrees);
            const float node =
                route.project(events.turn->node, s - 2 * law::turnJudgedM - law::turnWatchM, s);
            if (side)
                spans.push_back({node - law::signalBeforeM, s, node, side, SignalSpan::Turning});
        }
        if (events.lane)
            addLane(s, sample, *events.lane);
    };
    auto previous = sampleAt(start);
    look(start, previous);
    for (float s = start; s < end;) {
        const float next = std::min(end, s + replayStepM);
        const auto samples = sampleAt(next);
        const int fine = changesLane(previous, samples) ? int((next - s) / replayFineM) : 0;
        for (int k = 1; k < fine; ++k) {
            const float f = s + float(k) * replayFineM;
            look(f, sampleAt(f));
        }
        look(next, samples);
        previous = samples;
        s = next;
    }
    // After the replay's: where the two disagree on a stretch, the replay measured as the check does.
    addJunctions(graph, route, along, spans);
    addMerges(graph, route, along, spans);
    return spans;
}

namespace {
// Where the route crosses a lane line inside a turn's span, the lane change's side shows from this
// far before the crossing to this far after it (metres along the route), the turn's before and after.
// The route keeps the leftmost lane, so where a lane is added on the left before a right turn it moves
// left, and the check counts that move against the left indicator while the right one was on
// (check-mac-trips: booked 0.3 m into the wider piece). Why not leave the turn first, as autoDriver.ts
// laneSignal does: the Web build's lane plan takes the turn's lane and never moves the other way before it.
// Why these lengths: the car crosses where the route does within a few metres (the ease at a seam is 4–8 m
// long), and the turn's side, shown over the rest of its span, is still seen while its junction is
// watched. They are margins of this build's path, not thresholds of the rule.
constexpr float crossingBeforeM = 10, crossingAfterM = 5;

// Of two lane changes whose spans cover `at`, the one to signal (plannedLaneChange: the crossing
// ahead first, then the one behind): the next crossing, else the last one passed. Why not the first
// span: a street fitted 18 m, 11 m, then 18 m wide moves the route right at one seam and left at the
// next 34 m on, and the right change's 35 m after its crossing hid the left one.
bool comesFirst(const SignalSpan& span, const SignalSpan& than, float at) {
    const bool ahead = span.at >= at, thanAhead = than.at >= at;
    if (ahead != thanAhead)
        return ahead;
    return ahead ? span.at < than.at : span.at > than.at;
}

// Two turns' nodes this close along the route are one junction, found by both the replay and
// addJunctions: the earlier in the list (the replay, measured as the check does) is shown. Why not compare
// node ids: the replay's turn carries the node's point only, and both are its projection on the route,
// apart by rounding, while two junctions of one route lie metres apart.
constexpr float sameNodeM = 1;

// Of two turns whose spans cover the same point, the one to signal (autoDriver.ts laneSignal: the first
// maneuver along the route): the nearer node, shown until it is judged, then the next. Why not the first
// in the list: addJunctions' spans follow the replay's, and where the replay found the right turn 22 m
// past a left one but not the left (its path cut the bend a lane further in), the right indicator was on
// through the left turn and booked as 左折の合図なし (check-mac-trips 161 to 240, departure 5, trip 183).
bool turnsFirst(const SignalSpan& span, const SignalSpan& than) {
    return span.at < than.at - sameNodeM;
}
} // namespace

int pilotSide(const vector<SignalSpan>& spans, float at, int drift) {
    std::array<const SignalSpan*, 3> covering{};
    const SignalSpan* crossing = nullptr;
    for (const auto& span : spans) {
        const bool covers = span.from <= at && at <= span.to;
        auto& first = covering[span.cause];
        const bool laterChange =
            covers && first && span.cause == SignalSpan::Changing && comesFirst(span, *first, at);
        const bool nearerTurn =
            covers && first && span.cause == SignalSpan::Turning && turnsFirst(span, *first);
        if ((covers && !first) || laterChange || nearerTurn)
            first = &span;
        const bool aroundCrossing = span.cause == SignalSpan::Changing && span.at - crossingBeforeM <= at &&
                                    at <= span.at + crossingAfterM;
        if (aroundCrossing && !crossing)
            crossing = &span;
    }
    const auto* turn = covering[SignalSpan::Turning];
    const bool crossingInTurn = turn && crossing && turn->from <= crossing->at && crossing->at <= turn->to;
    if (crossingInTurn)
        return crossing->side;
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
