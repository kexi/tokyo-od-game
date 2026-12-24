#include "SignalLaw.hpp"
#include <algorithm>
#include <array>

namespace tokyo {
namespace {
// The side the autopilot shows for a turn: the check's side, and right for a slight right too (as
// autoDriver.ts laneSignal does; harmless where none is needed).
int pilotTurnSide(Turn turn) {
    return turn == Turn::SlightRight ? 1 : signalSide(turn);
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

namespace {
bool straight(float degrees) {
    return turnClass(degrees) == Turn::Straight;
}
// turnOnto (junctionTurn.ts): a left turn onto another street stays one however sharp.
Turn turnOnto(float degrees) {
    const Turn turn = turnClass(degrees);
    const bool sharpLeft = turn == Turn::Uturn && degrees > 0;
    return sharpLeft ? Turn::Left : turn;
}
// reachOf (junctionTurn.ts): how far from the junction `j` a bend still belongs to it.
float extentOf(float half, float other) {
    return half + other + 2 * body::OWN_HALF;
}
float reachOf(const PathBend& j, const PathBend& bend) {
    return std::min(extentOf(j.half, bend.half), bend.at > j.at ? law::turnJudgedM : law::turnWatchM);
}
} // namespace

vector<JunctionTurn> junctionTurns(std::span<const PathBend> bends) {
    // The junctions, with what each bends by at its node and what is added to it from around.
    struct Junction {
        const PathBend* bend;
        float own, added = 0;
        bool bending;
        float degrees() const {
            const bool against = own * added < 0 && !straight(own) && !straight(own + added);
            return against ? own : own + added;
        }
    };
    vector<Junction> junctions;
    for (const auto& bend : bends)
        if (bend.node >= 0)
            junctions.push_back({&bend, bend.degrees, 0, !straight(bend.degrees)});
    // The junction nearest to `bend` that it belongs to, of those that bend or of all.
    const auto ownerOf = [&](const PathBend& bend, bool bendingOnly) {
        Junction* owner = nullptr;
        for (auto& j : junctions) {
            if (bendingOnly && !j.bending)
                continue;
            const float gap = std::abs(bend.at - j.bend->at);
            const bool nearer = !owner || gap < std::abs(bend.at - owner->bend->at);
            if (nearer && gap <= reachOf(*j.bend, bend))
                owner = &j;
        }
        return owner;
    };
    for (const auto& bend : bends) {
        const auto self = std::find_if(junctions.begin(), junctions.end(),
                                       [&](const Junction& j) { return j.bend == &bend; });
        const bool isJunction = self != junctions.end();
        if (isJunction && self->bending)
            continue;
        auto* owner = ownerOf(bend, true);
        if (!owner && !isJunction)
            owner = ownerOf(bend, false);
        if (!owner)
            continue;
        owner->added += bend.degrees;
        if (isJunction)
            self->own = 0;
    }
    vector<JunctionTurn> turns;
    vector<size_t> turning;
    for (const auto& j : junctions) {
        if (!straight(j.degrees()))
            turning.push_back(turns.size());
        turns.push_back({j.bend->at, j.bend->node, j.degrees(), turnOnto(j.degrees()), false});
    }
    for (size_t i = 0; i < turning.size();) {
        const auto& first = junctions[turning[i]];
        float total = first.degrees();
        bool oneWay = true;
        size_t end = i + 1;
        for (; end < turning.size(); ++end) {
            const auto& next = junctions[turning[end]];
            const bool sameWay = next.degrees() * total > 0;
            const float reach = sameWay ? law::turnJudgedM : reachOf(*first.bend, *next.bend);
            if (next.bend->at - first.bend->at > reach)
                break;
            total += next.degrees();
            oneWay &= sameWay;
        }
        if (end > i + 1) {
            turns[turning[i]].degrees = total;
            turns[turning[i]].turn = turnOnto(total);
        }
        for (size_t k = i + 1; k < end; ++k) {
            auto& turn = turns[turning[k]];
            turn.continued = true;
            if (!oneWay) {
                turn.degrees = 0;
                turn.turn = Turn::Straight;
            }
        }
        i = end;
    }
    return turns;
}

vector<PathBend> bendsAlong(const Graph& graph, std::span<const Step> steps) {
    vector<PathBend> bends;
    float at = 0;
    for (size_t i = 0; i < steps.size(); ++i) {
        const auto& road = graph.roads[size_t(steps[i].edge)];
        if (i > 0) {
            const Step from = steps[i - 1];
            const auto& in = graph.roads[size_t(from.edge)];
            const int node = in.endNode(from.sign);
            const auto& joint = graph.nodes[size_t(node)];
            // Back along the same street: round to the right.
            const bool back = from.edge == steps[i].edge;
            const float degrees =
                back ? -180.f : turnDegrees(in.direction(from.sign), road.direction(steps[i].sign));
            const bool junction = joint.junction();
            const float half = junction ? joint.radius : std::max(in.width, road.width) * .5f;
            bends.push_back({at, degrees, half, junction ? node : -1});
        }
        at += road.length();
    }
    return bends;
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

namespace {
struct Street {
    int chain = -1, way = 1;
};
bool known(const Graph& graph, int chain) {
    return chain >= 0 && size_t(chain) < graph.chainSpans.size();
}
int endNode(const Graph& graph, int chain, int way) {
    const auto& span = graph.chainSpans[size_t(chain)];
    return way > 0 ? span.last : span.first;
}
int startNode(const Graph& graph, int chain, int way) {
    return endNode(graph, chain, -way);
}
float lengthOf(const Graph& graph, int chain) {
    return graph.chainSpans[size_t(chain)].length;
}
bool junctionAt(const Graph& graph, int node) {
    return node >= 0 && graph.nodes[size_t(node)].junction();
}
// The pieces of a street driven the way `way`.
void appendSteps(const Graph& graph, int chain, int way, vector<Step>& steps) {
    const auto& roads = graph.chainSpans[size_t(chain)].roads;
    for (size_t k = 0; k < roads.size(); ++k) {
        const int edge = way > 0 ? roads[k] : roads[roads.size() - 1 - k];
        steps.push_back({edge, way * graph.chainOf(edge).sign});
    }
}
vector<JunctionTurn> turnsDriven(const Graph& graph, const vector<SignalLaw::Leg>& trail) {
    vector<Step> steps;
    for (const auto& leg : trail)
        appendSteps(graph, leg.chain, leg.way, steps);
    return junctionTurns(bendsAlong(graph, steps));
}
// linkBetween (junctionTurn.ts): a street from node `from` to node `to` too short to run along between two
// junctions of one crossing.
Street linkBetween(const Graph& graph, int from, int to) {
    if (from < 0 || to < 0)
        return {};
    const float reach = extentOf(graph.nodes[size_t(from)].radius, graph.nodes[size_t(to)].radius);
    for (const auto out : graph.nodes[size_t(from)].out) {
        const int chain = graph.chainOf(out.edge).chain, way = graph.chainWay(out.edge, out.sign);
        const bool link =
            known(graph, chain) && endNode(graph, chain, way) == to && lengthOf(graph, chain) <= reach;
        if (link)
            return {chain, way};
    }
    return {};
}
SignalLaw::Leg legOn(const Graph& graph, Street street, float reached) {
    vector<Step> steps;
    appendSteps(graph, street.chain, street.way, steps);
    float left = lengthOf(graph, street.chain) * .5f;
    for (const auto step : steps) {
        const auto& road = graph.roads[size_t(step.edge)];
        const bool within = left <= road.length() || step == steps.back();
        if (within) {
            const Point along = road.direction(step.sign);
            return {street.chain, street.way, reached, road.start(step.sign) + along * left, along};
        }
        left -= road.length();
    }
    return {street.chain, street.way, reached, {}, {}};
}
} // namespace

int SignalLaw::legOf(int chain, int way) const {
    for (size_t k = trail.size(); k-- > 0;)
        if (trail[k].chain == chain && trail[k].way == way)
            return int(k);
    return -1;
}

void SignalLaw::cutTo(size_t legs) {
    std::erase_if(watches, [&](const Watch& watch) {
        return watch.chain >= 0 && legOf(watch.chain, watch.way) >= int(legs);
    });
    trail.resize(std::min(legs, trail.size()));
}

bool SignalLaw::attach(const Graph& graph, int chain, int way, float run, float seconds) {
    const int start = startNode(graph, chain, way);
    const auto trim = [&] {
        float behind = 0;
        for (size_t k = trail.size() - 1; k-- > 0;) {
            if (behind > law::trailM) {
                trail.erase(trail.begin(), trail.begin() + std::ptrdiff_t(k + 1));
                return;
            }
            behind += lengthOf(graph, trail[k].chain);
        }
    };
    for (size_t k = trail.size(); k-- > 0;) {
        if (endNode(graph, trail[k].chain, trail[k].way) != start)
            continue;
        cutTo(k + 1);
        trail.push_back(legOn(graph, {chain, way}, 0));
        trim();
        return true;
    }
    for (size_t k = trail.size(); k-- > 0;) {
        const auto link = linkBetween(graph, endNode(graph, trail[k].chain, trail[k].way), start);
        if (link.chain < 0)
            continue;
        cutTo(k + 1);
        const float since = watches.empty() ? seconds : watches.back().since;
        trail.push_back(legOn(graph, link, lengthOf(graph, link.chain)));
        if (junctionAt(graph, start) && start >= 0)
            watches.push_back(
                {trail.back().along, graph.nodes[size_t(start)].p, since, link.chain, link.way});
        trail.push_back(legOn(graph, {chain, way}, 0));
        trim();
        return true;
    }
    const bool beside =
        !trail.empty() && endNode(graph, trail.back().chain, trail.back().way) == endNode(graph, chain, way);
    if (beside)
        return false;
    const bool sameStray = stray && stray->chain == chain && stray->way == way;
    if (!sameStray)
        stray = Stray{chain, way, run};
    const bool driven = run - stray->from > 2 * body::OWN_HALF;
    if (!trail.empty() && !driven)
        return false;
    // Only the oldest: the heading against its approach is the whole of the way turned since.
    if (watches.size() > 1)
        watches.resize(1);
    for (auto& watch : watches)
        watch.chain = -1;
    trail.assign(1, legOn(graph, {chain, way}, 0));
    return true;
}

bool SignalLaw::follow(const Graph& graph, int chain, int way, float run, float seconds) {
    const bool onLast = !trail.empty() && trail.back().chain == chain && trail.back().way == way;
    if (!onLast && !attach(graph, chain, way, run, seconds))
        return false;
    stray.reset();
    trail.back().reached = std::max(trail.back().reached, run);
    return true;
}

bool SignalLaw::leftBy(const Graph& graph, int i) const {
    const size_t next = size_t(i + 1);
    if (next >= trail.size())
        return false;
    const bool further = trail.size() > next + 1;
    const auto& out = trail[next];
    const auto& first = graph.chainSpans[size_t(out.chain)].roads;
    const auto& road = graph.roads[size_t(out.way > 0 ? first.front() : first.back())];
    const int node = startNode(graph, out.chain, out.way);
    const float extent = extentOf(node >= 0 ? graph.nodes[size_t(node)].radius : 0.f, road.width * .5f);
    return further || out.reached >= std::min({extent, law::turnWatchM, lengthOf(graph, out.chain) - 1});
}

void SignalLaw::settle(const Graph& graph, const Watch& watch, const SignalSample& sample) {
    const int i = legOf(watch.chain, watch.way);
    const bool last = i >= 0 && size_t(i + 2) == trail.size();
    if (!last)
        return;
    const auto read = trail.back();
    // The piece of a street under `p`, how far its middle lies, and how far its way lies off the nose.
    struct Under {
        float gap, half, offNose;
    };
    const auto under = [&](Street street) {
        Under found{std::numeric_limits<float>::max(), 0, 180};
        vector<Step> steps;
        appendSteps(graph, street.chain, street.way, steps);
        for (const auto step : steps) {
            const auto& road = graph.roads[size_t(step.edge)];
            const float gap = distance(sample.p, nearest(sample.p, road.a, road.b));
            if (gap < found.gap)
                found = {gap, road.width * .5f,
                         std::abs(turnDegrees(road.direction(step.sign), sample.facing))};
        }
        return found;
    };
    Street best{read.chain, read.way};
    float offNose = under(best).offNose;
    const int node = endNode(graph, watch.chain, watch.way);
    for (const auto out : graph.nodes[size_t(node)].out) {
        const Street arm{graph.chainOf(out.edge).chain, graph.chainWay(out.edge, out.sign)};
        if (!known(graph, arm.chain))
            continue;
        const auto found = under(arm);
        const bool better = found.gap < found.half && found.offNose < offNose;
        if (!better)
            continue;
        best = arm;
        offNose = found.offNose;
    }
    const bool same = best.chain == read.chain && best.way == read.way;
    if (!same)
        trail.back() = legOn(graph, best, read.reached);
}

bool SignalLaw::undecided(const Graph& graph, const Watch& watch, Point p) const {
    const int i = legOf(watch.chain, watch.way);
    const bool entered = i >= 0 && size_t(i + 1) < trail.size();
    if (!entered)
        return false;
    float metres = 0;
    for (size_t k = size_t(i + 1); k < trail.size(); ++k)
        metres += lengthOf(graph, trail[k].chain);
    const int node = endNode(graph, trail.back().chain, trail.back().way);
    return metres <= law::turnJudgedM && junctionAt(graph, node) &&
           distance(p, graph.nodes[size_t(node)].p) <= law::turnJudgedM;
}

TurnJudged SignalLaw::judge(const Graph& graph, const Watch& watch, const SignalSample& sample) const {
    const float gap = distance(sample.p, watch.node);
    const int i = legOf(watch.chain, watch.way);
    const bool streetKnown = i >= 0 && leftBy(graph, i);
    if (!streetKnown) {
        const float degrees = turnDegrees(watch.in, sample.facing);
        const Turn turn = turnClass(degrees);
        return {turn, signalSide(turn), degrees, watch.since, watch.node, gap};
    }
    const int node = endNode(graph, watch.chain, watch.way);
    const auto turns = turnsDriven(graph, trail);
    for (size_t k = turns.size(); k-- > 0;) {
        const auto& turn = turns[k];
        if (turn.node != node)
            continue;
        const Turn made = turn.continued ? Turn::Straight : turn.turn;
        return {made, signalSide(made), turn.degrees, watch.since, watch.node, gap};
    }
    return {Turn::Straight, 0, 0, watch.since, watch.node, gap};
}

void SignalLaw::changeSurvey(const Graph& graph) {
    laneHeld.reset();
    stray.reset();
    const auto old = trail;
    bool whole = true;
    for (auto& leg : trail) {
        const auto m = graph.locate(leg.middle, law::sameStreetM, leg.along);
        const Point way = m ? graph.roads[size_t(m.step.edge)].direction() : Point{};
        const float align = dot(way, leg.along);
        const bool found = m && std::abs(align) > law::turnWatchAlign;
        if (!found) {
            whole = false;
            break;
        }
        const auto link = graph.chainOf(m.step.edge);
        leg.chain = link.chain;
        leg.way = link.sign * (align > 0 ? 1 : -1);
        const bool joined = &leg == &trail.front() || endNode(graph, (&leg)[-1].chain, (&leg)[-1].way) ==
                                                          startNode(graph, leg.chain, leg.way);
        whole &= known(graph, leg.chain) && joined;
        if (!whole)
            break;
    }
    for (auto& watch : watches) {
        int k = int(old.size()) - 1;
        while (k >= 0 && (old[size_t(k)].chain != watch.chain || old[size_t(k)].way != watch.way))
            --k;
        const bool kept = whole && k >= 0;
        watch.chain = kept ? trail[size_t(k)].chain : -1;
        watch.way = kept ? trail[size_t(k)].way : 1;
    }
    if (!whole)
        trail.clear();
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
    const auto link = m ? graph.chainOf(m.step.edge) : Graph::ChainLink{};
    const bool running = road && std::abs(align) > law::turnWatchAlign && known(graph, link.chain);
    if (running) {
        const int way = link.sign * travel;
        const float into = m.step.sign > 0 ? m.along : road->length() - m.along;
        const float at = link.start + (link.sign > 0 ? into : road->length() - into);
        const float length = lengthOf(graph, link.chain);
        const bool driven = follow(graph, link.chain, way, way > 0 ? at : length - at, sample.seconds);
        // A junction is watched from TURN_WATCH_M before its node, while the car runs along the street.
        // Why along the street to the junction, not to the end of the piece: on the last piece before a
        // junction, 1 m long, the watch began only there, and a side street that met the main line at 45°
        // just before it began it first (押上: straight on was judged a left turn 25 m on).
        const float toEnd = dir > 0 ? road->length() - m.along : m.along;
        const bool watched = !driven || std::any_of(watches.begin(), watches.end(), [&](const Watch& watch) {
            return watch.chain == link.chain && watch.way == way;
        });
        const auto ahead =
            watched ? std::nullopt : junctionAhead(graph, {m.step.edge, travel}, toEnd, law::turnWatchM);
        if (ahead)
            watches.push_back(
                {along * float(dir), graph.nodes[ahead->node].p, sample.seconds, link.chain, way});
    }
    for (size_t k = 0; k < watches.size();) {
        const auto watch = watches[k];
        const bool past = distance(sample.p, watch.node) > law::turnJudgedM;
        if (!past || undecided(graph, watch, sample.p)) {
            ++k;
            continue;
        }
        settle(graph, watch, sample);
        events.turns.push_back(judge(graph, watch, sample));
        watches.erase(watches.begin() + std::ptrdiff_t(k));
    }
    const auto counted = count(graph, sample);
    if (counted)
        events.lane = change(graph, *counted, m.side);
    laneHeld = counted;
    return events;
}

bool SignalLaw::turning(const Graph& graph, const SignalSample& sample) const {
    const auto& m = sample.road;
    if (!m)
        return false;
    const Point along = graph.roads[m.step.edge].direction(m.step.sign);
    const Point roadAlong = along * (dot(sample.facing, along) >= 0 ? 1.f : -1.f);
    return std::any_of(watches.begin(), watches.end(), [&](const Watch& watch) {
        return distance(sample.p, watch.node) <= law::turnJudgedM &&
               turnClass(watch.in, roadAlong) != Turn::Straight;
    });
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

// Each junction the route goes through, with the turn the 合図 check judges there: the rule it reads the
// streets driven by (junctionTurns), on the route's. Why not the replay alone: the path bends a few metres
// before a node that ends a short piece of road, below the watch's alignment there, while the car, which
// cuts the bend later, starts the watch on that piece (八重洲二丁目: the replay watched the crossing street
// and found no turn, the car was judged 106° left).
vector<RouteTurn> routeTurns(const Graph& graph, const Route& route) {
    vector<RouteTurn> turns;
    vector<Step> steps;
    for (size_t i = 1; i < route.path.size(); ++i) {
        const Step a = route.source[i - 1], b = route.source[i];
        const bool joins = a && b && a.edge != b.edge;
        if (!joins)
            continue;
        if (steps.empty() || steps.back() != a)
            steps.push_back(a);
        steps.push_back(b);
        const auto& in = graph.roads[a.edge];
        const int node = in.endNode(a.sign);
        if (!graph.nodes[node].junction())
            continue;
        const Point p = graph.nodes[node].p;
        const float at = route.project(p, route.at[i] - law::turnJudgedM, route.at[i] + law::turnJudgedM);
        float out = at;
        while (out < route.length() && distance(route.sample(out), p) <= law::turnJudgedM)
            out += 1;
        const bool reached = distance(route.sample(out), p) > law::turnJudgedM;
        const auto& onward = graph.roads[b.edge];
        const float nodeDegrees = turnDegrees(in.direction(a.sign), onward.direction(b.sign));
        const bool expressway = in.deck || onward.deck;
        turns.push_back({at, out, node, 0, Turn::Straight, nodeDegrees, reached, expressway});
    }
    const auto judged = junctionTurns(bendsAlong(graph, steps));
    for (size_t k = 0; k < std::min(turns.size(), judged.size()); ++k) {
        turns[k].degrees = judged[k].degrees;
        turns[k].turn = judged[k].turn;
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
        const int side = pilotTurnSide(turn.turn);
        if (side)
            spans.push_back(
                {turn.at - law::signalBeforeM, turn.judgedAt, turn.at, side, SignalSpan::Turning});
    }
}
// Two turns to opposite sides whose junctions lie within TURN_JUDGED_M of each other (a right turn into a
// street and a left turn out of it 23 m on, 銀座四丁目): the first one's side shows up to its own node and
// the next one's from there, as autoDriver.ts laneSignal signals the maneuver ahead. Why not until the first
// is judged: its side stayed on through the second turn, which was given its own only when it was over.
void endAtNextTurn(vector<SignalSpan>& spans) {
    for (auto& span : spans) {
        const bool cut = std::any_of(spans.begin(), spans.end(), [&](const SignalSpan& next) {
            const bool turns = span.cause == SignalSpan::Turning && next.cause == SignalSpan::Turning;
            return turns && next.side != span.side && next.at > span.at + 1 && next.at < span.to;
        });
        if (cut)
            span.to = span.at;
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
        for (const auto& turn : events.turns) {
            const int side = pilotTurnSide(turn.turn);
            const float node = route.project(turn.node, s - 2 * law::turnJudgedM - law::turnWatchM, s);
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
    endAtNextTurn(spans);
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
