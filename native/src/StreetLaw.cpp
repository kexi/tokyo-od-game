#include "StreetLaw.hpp"

namespace tokyo {
bool HeldTimer::held(bool isOn, float now, float seconds) {
    if (!isOn) {
        since.reset();
        return false;
    }
    if (!since)
        since = now;
    return now - *since > seconds;
}

namespace {
// How far past a junction's radius its reach goes, as the edge-end test below has always measured.
constexpr float junctionMarginM = 3;
// The roads looked through for a junction's node. Why not lawLocateM (21 m): a junction of a 38 m
// avenue has a 19 m radius, and its node can lie 22 m off while the car is still within its reach.
constexpr float junctionLookM = 30;

// Within radius + junctionMarginM of any junction's node on `layer`, whichever road the car is found on.
bool withinJunction(const Graph& graph, Point p, int layer) {
    bool within = false;
    graph.edges.visit(p, junctionLookM, [&](int i) {
        const auto& road = graph.roads[i];
        const bool skip = within || road.layer() != layer;
        if (skip)
            return;
        for (const int n : {road.from, road.to}) {
            if (n < 0)
                continue;
            const auto& node = graph.nodes[n];
            within |= node.junction() && distance(node.p, p) < node.radius + junctionMarginM;
        }
    });
    return within;
}
} // namespace

StreetSample streetSample(const Graph& graph, const Match& m, Point p, Point facing, float kmh, float now,
                          RuleClock at) {
    StreetSample sample;
    sample.kmh = kmh;
    sample.now = now;
    if (!m)
        return sample;
    const auto& road = graph.roads[m.step.edge];
    sample.limit = road.limit;
    sample.alignment = dot(facing, road.direction(m.step.sign));
    // From the painted centre line, as the はみ出し check measures (Overtake.cpp): it leaves out a pass
    // the 右側通行 check has booked, so the two must agree on where the line is.
    sample.side = leftOfCentreLine(road, m);
    sample.lineWidth = road.envelope();
    sample.oneWay = (road.forward > 0) != (road.backward > 0);
    sample.twoWay = road.forward > 0 && road.backward > 0;
    sample.closed = road.closed();
    sample.slow = road.inForce(rules::slowCode, at);
    const int ahead = road.endNode(m.step.sign), behind = road.endNode(-m.step.sign);
    const bool junctionAhead = ahead >= 0 && graph.nodes[ahead].junction() &&
                               road.length() - m.along < graph.nodes[ahead].radius + junctionMarginM;
    const bool junctionBehind =
        behind >= 0 && graph.nodes[behind].junction() && m.along < road.width * .5f + junctionMarginM;
    // Why not the ends of the found road alone: in a wide junction the road found under the car is
    // often a short piece of a street cut twice inside it (有楽町一丁目: the car in the outer lane of a
    // 20 m avenue, 8-17 m off its centre line, was found on the second and third pieces of a closed
    // one-way street, whose ends are no junction), or a street leaving the junction beside the one
    // turned into (a right turn into a 3+3 street whose neighbour forks off 37° away).
    sample.nearJunction = junctionAhead || junctionBehind || withinJunction(graph, p, road.layer());
    return sample;
}

StreetEvents StreetLaw::step(const StreetSample& s) {
    StreetEvents events;
    // 速度超過 (speed.ts): over the limit by more than SPEED_OVER_KMH.
    const bool isOver = s.limit > 0 && s.kmh > float(s.limit) + law::speedOverKmh;
    events.speed = over.held(isOver, s.now, law::speedHeldMs / 1000);
    // 逆走 on a one-way street (oneway.ts).
    const bool isWrongWay =
        !s.nearJunction && s.oneWay && s.kmh > law::onewayMinKmh && s.alignment < -law::onewayAgainstAlign;
    events.noEntry = against.held(isWrongWay, s.now, law::onewayHeldMs / 1000);
    // 通行禁止 (closedRoad.ts): on the street at all, whichever way.
    const bool isOnClosed = !s.nearJunction && s.closed && s.kmh > law::closedRoadMinKmh;
    events.closedRoad = closed.held(isOnClosed, s.now, law::closedRoadHeldMs / 1000);
    // 右側通行 (keepLeft.ts): well right of the centre line of a two-way street.
    const bool isWideTwoWay = s.twoWay && s.lineWidth >= law::keepLeftWidthM;
    const float sideOfTravel = s.alignment < 0 ? -s.side : s.side;
    const bool isRightSide = !s.nearJunction && isWideTwoWay && s.kmh > law::keepLeftMinKmh &&
                             std::abs(s.alignment) > law::keepLeftAlign && sideOfTravel < law::keepLeftOverM;
    events.keepLeft = right.held(isRightSide, s.now, law::keepLeftHeldS);
    // 徐行 (slow.ts).
    const bool isFastWhereSlow = s.slow && s.kmh > law::slowOverKmh;
    events.slow = fast.held(isFastWhereSlow, s.now, law::slowHeldMs / 1000);
    return events;
}

StreetHolds StreetLaw::holds(float now) const {
    return {over.heldFor(now), against.heldFor(now), closed.heldFor(now), right.heldFor(now),
            fast.heldFor(now)};
}

void StreetLaw::reset() {
    over.reset();
    against.reset();
    closed.reset();
    right.reset();
    fast.reset();
}
} // namespace tokyo
