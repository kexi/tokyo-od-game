#include "Overtake.hpp"
#include <algorithm>
#include <limits>

namespace tokyo {
namespace {
constexpr float never = -std::numeric_limits<float>::infinity();
// A car on a deck above the street or on the street below a deck is no car passed. Why not flat, as the
// Web compares them (overtake.ts setY(0)): this build's traffic also runs on the expressway decks, right
// over the street's lanes, and the autopilot below can draw level with one. 2.25 m is the
// level the traffic's own spacing tells cars apart by (Traffic::safeSpeed: more than it is another level,
// as here). Why not a name shared with Traffic: its copies of the number (TrafficSpacing.cpp, Traffic.cpp,
// Driving.cpp) do not agree on the boundary (<, <= and >), and settling that is the traffic's own change.
constexpr float sameLevelM = 2.25f;
} // namespace

OvertakeEvents OvertakeLaw::step(const Graph& graph, const OvertakeSample& s,
                                 std::span<const Traffic::Driver> others) {
    OvertakeEvents events;
    if (s.jumped)
        jump();
    const float now = s.seconds;
    if (s.road) {
        const auto& road = graph.roads[size_t(s.road.step.edge)];
        const bool twoWay = road.forward > 0 && road.backward > 0;
        // Against the road's own direction, as the Web build's align is against the segment's.
        const float align = dot(s.facing, road.direction());
        // Left of the centre line along the located step; the car goes along that step or against it.
        const float side = leftOfCentreLine(road, s.road);
        const float travel = dot(s.facing, road.direction(s.road.step.sign));
        const bool isAlong = twoWay && std::abs(align) > law::overtakeAlign;
        if (isAlong)
            offsets.push_back({now, travel < 0 ? -side : side});
    }
    std::erase_if(offsets, [&](const Offset& o) { return now - o.at > law::overtakeWindowMs / 1000; });
    events.centreLine = settle(now);
    const Point leftward = left(s.facing);
    std::unordered_map<int, Seen> kept;
    for (const auto& other : others) {
        const Point forward = heading(other.pose.yaw);
        const bool isLight = other.pose.model == "bicycle";
        const bool isSameWay = dot(forward, s.facing) > law::overtakeAlign;
        const bool isMoving = other.speed > law::overtakeMovingMps;
        const bool isSameLevel = std::abs(other.pose.height - s.height) <= sameLevelM;
        // Left out of `kept`: a car that stops counting is forgotten (overtake.ts seen.delete).
        if (isLight || !isSameWay || !isMoving || !isSameLevel)
            continue;
        const Point rel = other.pose.p - s.p;
        const float along = dot(rel, s.facing), side = dot(rel, leftward);
        const auto found = seen.find(other.id);
        Seen record = found != seen.end() ? found->second : Seen{never, along};
        const bool isBehindIt =
            along > 0 && along < law::overtakeBehindM && std::abs(side) < law::overtakeInLineM;
        if (isBehindIt)
            record.behindAt = now;
        const bool isDrawnLevel = record.along > 0 && along <= 0 && std::abs(side) < law::overtakeBesideM;
        const bool hasPulledOut = now - record.behindAt < law::overtakeWindowMs / 1000;
        if (isDrawnLevel && hasPulledOut) {
            judge(graph, s, record.behindAt, events);
            record.behindAt = never;
        }
        record.along = along;
        kept[other.id] = record;
    }
    seen = std::move(kept);
    return events;
}

vector<int> OvertakeLaw::passable(float now) const {
    vector<int> ids;
    for (const auto& [id, record] : seen) {
        const bool recent = now - record.behindAt < law::overtakeWindowMs / 1000;
        if (recent && record.along > 0)
            ids.push_back(id);
    }
    return ids;
}

void OvertakeLaw::judge(const Graph& graph, const OvertakeSample& s, float since, OvertakeEvents& events) {
    if (!s.road)
        return;
    const auto& road = graph.roads[size_t(s.road.step.edge)];
    if (road.inForce(rules::noOvertakeCode, s.at)) {
        events.overtake = true;
        return;
    }
    const bool twoWay = road.forward > 0 && road.backward > 0;
    const bool isYellowLine = road.noOvertake && twoWay;
    // No look on a two-way road since then leaves it at infinity, as Math.min() of none is.
    float leastLeft = std::numeric_limits<float>::infinity();
    for (const auto& o : offsets)
        if (o.at >= since)
            leastLeft = std::min(leastLeft, o.left);
    const bool isOverLine = isYellowLine && leastLeft < law::carHalfWidth;
    if (isOverLine && !pending)
        pending = Pending{since, s.seconds};
}

bool OvertakeLaw::settle(float now) {
    if (!pending)
        return false;
    const bool isLatestNow = !offsets.empty() && offsets.back().at == now;
    const bool isBack = isLatestNow && offsets.back().left >= law::carHalfWidth;
    const bool isLong = now - pending->at > law::keepLeftHeldS + law::overtakeSettleAfterMs / 1000;
    if (!isBack && !isLong)
        return false;
    const float since = pending->since;
    pending.reset();
    // Well over the line for longer than the 右側通行 check waits: it has booked the same 第17条第4項.
    float longest = 0;
    std::optional<float> start;
    for (const auto& o : offsets) {
        if (o.at < since)
            continue;
        const bool isWellOver = o.left < law::keepLeftOverM;
        if (!isWellOver) {
            start.reset();
            continue;
        }
        if (!start)
            start = o.at;
        longest = std::max(longest, o.at - *start);
    }
    const bool isKeepLeftsCase = longest > law::keepLeftHeldS;
    return !isKeepLeftsCase;
}
} // namespace tokyo
