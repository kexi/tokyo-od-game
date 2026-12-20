#pragma once
#include "City.hpp"
#include "LawRules.hpp"
#include <optional>

namespace tokyo {
// classifyTurn (src/game/navigation.ts): the class of a move from the approach `in` to `out`.
enum class Turn { Straight, SlightLeft, Left, SlightRight, Right, Uturn };
// The angle from `in` to `out` on the ground, in degrees, + = left.
float turnDegrees(Point in, Point out);
Turn turnClass(float degrees);
inline Turn turnClass(Point in, Point out) {
    return turnClass(turnDegrees(in, out));
}
// turnSignalSide (src/game/signalOmission.ts): the indicator a turn needs, -1 left, 1 right, 0 none.
// A slight bend to the left needs one; straight on and a slight bend to the right need none.
int signalSide(Turn turn);
// laneOfOffset (src/world/laneLinks.ts): the lane under a sideways offset (+ left of the direction
// of `sign`), 0 by the kerb; outside the lanes -1 (beyond the kerb) or lanes(sign) (over the centre).
int laneOf(const Road& road, int sign, float side);
// The junction (a node of three roads or more) that `step` runs to, through the nodes where the
// street only goes on (two roads), and how far along the street it is from `toEnd` before the end
// of `step`; none within `reach`. The Web build's segment runs from junction to junction, and
// main.ts measures toNode along it; this build's roads are straight pieces of 20 m or less.
struct JunctionAhead {
    int node;
    float metres;
};
std::optional<JunctionAhead> junctionAhead(const Graph& graph, Step step, float toEnd, float reach);
// The piece of the same street that `step` goes on to (the other road at a node of two), if any.
Step onward(const Graph& graph, Step step);

// checkRules locates the car within lawLocateM and counts it on a road within its half width plus
// lawRoadMarginM (this build's values; the Web build's onRoad is its own road hit).
inline constexpr float lawLocateM = 21, lawRoadMarginM = .75f;
// One look of the 合図 check (main.ts, every law step): where the car is and the road under it.
struct SignalSample {
    Point p, facing;
    // The road as checkRules locates it; none (edge -1) off the carriageway.
    Match road{};
    float kmh = 0, seconds = 0;
    bool jumped = false;
    // A look along a route ahead (previewSignals): lanes are counted whatever its heading. The route
    // turns across a lane line more steeply than the car that follows it (3.8 m over 8 m at a seam is
    // 25° off the street, the car less), so the route alone would not count what the car is counted.
    bool route = false;
};
// A turn at a junction, judged TURN_JUDGED_M past the junction's node.
struct TurnJudged {
    int side;
    float degrees, since;
    Point node;
    float fromNodeM;
};
// A move from one lane of a road to another, as the 合図 check counts lanes.
struct LaneChanged {
    int side, from, to, edge;
    float sideM;
};
struct SignalEvents {
    std::optional<TurnJudged> turn;
    std::optional<LaneChanged> lane;
};
// What violation 合図不履行 records (signalRecord in src/game/signalOmission.ts).
struct SignalRecord {
    std::optional<float> leftAgoS, rightAgoS, fromNodeM, watchedS, turnDegrees;
    int edge = -1;
    std::optional<int> laneFrom, laneTo;
    float sideM = 0;
};

// 合図 (第53条) as main.ts judges it, apart from the indicators: where the car turned at a junction
// and where it changed lanes. Game::checkSignals weighs each against the indicators; previewSignals
// runs a copy along the route ahead, so the autopilot signals where this check will look.
class SignalLaw {
  public:
    // turnAt: the approach's direction, the node, and when the watch began (20 m before the node).
    struct Watch {
        Point in, node;
        float since;
    };
    // laneHeld: the lane counted last, on an edge driven one way (sign: the way the car went along it;
    // counting: the sign whose lanes were counted, the road's own on a one-way street).
    struct HeldLane {
        int edge, sign, lane, counting;
    };
    SignalEvents step(const Graph& graph, const SignalSample& sample);
    // A jump (LAW_JUMP_M), a respawn or a new day: the junction and the lane are somewhere else.
    void reset() {
        turnWatch.reset();
        laneHeld.reset();
    }
    // A new survey numbers the edges again; the watched node is a position and stays.
    void forgetLane() { laneHeld.reset(); }
    const std::optional<Watch>& watch() const { return turnWatch; }
    // The side of the lane change the check would count if it looked at `sample` next (0: none), its
    // watch and lane as they are now.
    int crossing(const Graph& graph, const SignalSample& sample) const;

  private:
    // The lane counted at `sample` (laneCountedIn), none where no lane is counted.
    std::optional<HeldLane> count(const Graph& graph, const SignalSample& sample) const;
    // A move from the lane held to `now` (laneChangeSide); `side`: the offset to record.
    std::optional<LaneChanged> change(const Graph& graph, const HeldLane& now, float side) const;
    std::optional<Watch> turnWatch;
    std::optional<HeldLane> laneHeld;
};

// Where the autopilot shows an indicator along its route (from, to: metres along the route).
struct SignalSpan {
    // In order of precedence where spans overlap (autoDriver.ts steerFor: the turn, then the merge).
    enum Cause { Turning, Merging, Changing };
    // at: the junction's node, the merge's node, or where the lane changes.
    float from, to, at;
    int side;
    Cause cause;
};
// Run `law` (a copy of the live check) along `route` from `along` to its end, as the car would go
// at a speed that counts lanes, and return where to signal: a turn from SIGNAL_BEFORE before its
// junction until it is judged, a lane change from max(SIGNAL_BEFORE, SIGNAL_LEAD at the limit)
// before it until LANE_CROSSING_M on, and a merge into an expressway main line.
vector<SignalSpan> previewSignals(const Graph& graph, const Route& route, SignalLaw law, float along);
// The indicator the autopilot shows at `at` along its route (autoDriver.ts steerFor): a turn's; else
// a merge's, unless past its node a move across shows its own side; else `drift` (a move across to
// the path, ignored in a turn); else a lane change's.
int pilotSide(const vector<SignalSpan>& spans, float at, int drift);
// The SignalLaw sample of a point on `route` (moved `aside` metres to its left), located as
// checkRules locates the car.
SignalSample routeSample(const Graph& graph, const Route& route, float at, float kmh, float seconds,
                         float aside = 0);
} // namespace tokyo
