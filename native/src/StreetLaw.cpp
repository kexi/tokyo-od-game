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

StreetSample streetSample(const Graph& graph, const Match& m, Point facing, float kmh, float now) {
    StreetSample sample;
    sample.kmh = kmh;
    sample.now = now;
    if (!m)
        return sample;
    const auto& road = graph.roads[m.step.edge];
    sample.limit = road.limit;
    sample.alignment = dot(facing, road.direction(m.step.sign));
    sample.side = m.side;
    sample.lineWidth = road.envelope();
    sample.oneWay = (road.forward > 0) != (road.backward > 0);
    sample.twoWay = road.forward > 0 && road.backward > 0;
    sample.closed = road.closed();
    sample.slow = road.slow;
    const int ahead = road.endNode(m.step.sign), behind = road.endNode(-m.step.sign);
    const bool junctionAhead = ahead >= 0 && graph.nodes[ahead].junction() &&
                               road.length() - m.along < graph.nodes[ahead].radius + 3;
    const bool junctionBehind =
        behind >= 0 && graph.nodes[behind].junction() && m.along < road.width * .5f + 3;
    sample.nearJunction = junctionAhead || junctionBehind;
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
    const bool isOnClosed = s.closed && s.kmh > law::closedRoadMinKmh;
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

void StreetLaw::reset() {
    over.reset();
    against.reset();
    closed.reset();
    right.reset();
    fast.reset();
}
} // namespace tokyo
