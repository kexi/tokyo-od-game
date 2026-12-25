#pragma once
#include "City.hpp"
#include "StreetLaw.hpp"
#include <span>

namespace tokyo {
// The furthest Graph::trace starts bending into a piece before its node.
inline constexpr float bendTrimM = 16;
// isRightward (src/game/drivePath.ts): a turn the right lane is taken for, LANE_PREPARE before it.
bool rightward(Turn turn);
// Whether laneUse.ts takes the right lane before `turn` as 右折の準備 (its /right|uturn/i).
bool preparesRight(Turn turn);
// Whether busLane.ts takes the leftmost lane before `turn` as 左折の準備 (its /left/i).
bool preparesLeft(Turn turn);

// The lanes a route keeps (drivePath.ts laneFor and planLanes, without the レーン案内 of 進行方向別通行区分
// and the expressway's diverges, which this build has no data for): the leftmost (第20条第1項), the
// rightmost from LANE_PREPARE before a turn to the right on a road of two lanes or more that way
// (第34条第2項: あらかじめその前から), changed at LANE_SLOPE, and never across the yellow line of a
// 進路変更禁止 stretch (第26条の2第3項): such a stretch is driven in one lane, moved into before it.
struct LanePlan {
    // Along one step of the route: how far along the centrelines from the route's start (as trace
    // measures its legs) and the lane there, 0 the leftmost, fractional while moving across. The lane
    // is linear between knots.
    struct Knot {
        float s, lane;
    };
    // One list for each step traced, empty for a step trace leaves out (no length).
    vector<vector<Knot>> steps;
    // The steps whose end the lanes cannot pass (drivePath.ts planLanes' `blocked`): a turn approached in a
    // lane a yellow lane line holds the car in, other than the lane that turn is taken from, so its curve
    // would cross the line; or a joint at the end of the line that lane does not go on over, the next road
    // starting over another lane of it. The move is from that step to the next.
    vector<size_t> blocked;
    // With planLanes' `leftmostTo`, the index of the first step past the stretch whose turns `blocked` is
    // worked out for (the step after the first turn past the walled one; the steps' count if none).
    size_t leftmostEnd = 0;
    // With `leftmostTo`: the car sets off in a lane other than the kerb lane inside a yellow lane line, or
    // within the room a move to the kerb lane takes before one, so the route drawn from the kerb lane has it
    // cross the line at once.
    bool crossesAtStart = false;
    // Some lane is other than the leftmost somewhere: without, trace draws the route as before.
    bool moves = false;
    // Where the lanes are held in the rightmost lane of a two-way road of two lanes or more off a
    // 進路変更禁止 stretch's yellow line: in the room before it (the room the widest move across its first
    // street takes, drivePath.ts planLanes' needWidest), or kept on past it up to the next turn with no room
    // to move across between as drivePath.ts reckons it (under need + TURN_ROOM; not where only this build's
    // `lands` keeps it), each step's piece once. That room can reach back past RIGHT_TURN_PREP_M of a
    // turn to the right (a one-way avenue of six lanes after one of two each way, 148 m before its yellow
    // lines: check-mac-trips 168 from the seventh departure), and the lane wanted at the stretch's end,
    // carried back by where it lies, can be the right lane with a left turn ahead (257 from the sixth).
    vector<RoadSpan> rightHeld;
    // Where the lanes keep out of the leftmost lane of a 路線バス等専用通行帯 or 優先通行帯 in force at the
    // plan's `busLanesAt` (in lane 1, and the room the move into it takes before one), each step's piece
    // once.
    vector<RoadSpan> busHeld;
    float laneAt(size_t step, float s) const;
};
// The plan for `steps` from `start` along the first to `end` along the last, as Graph::trace lays
// them out, given the junctions the route turns at (routeTurns on the route traced without a plan)
// and the lane the car is in where it starts (fractional across a lane line). With `leftmostTo` (an index
// into `steps`), the route is drawn in the leftmost lane of every road (Guidance::planDrive's fallback where
// the planned lanes meet a wall on that step) and only `blocked` and `crossesAtStart` are worked out,
// `blocked` for the turns up to and through the first at or past the end of that step (and the turn at the
// end of a yellow lane line that turn leads into).
// With `busLanesAt`, the lanes keep out of the leftmost lane of a road of two lanes or more that way where a
// 路線バス等専用通行帯 (1112) or 優先通行帯 (24) holds at that moment, but within LEFT_TURN_PREP_M of a turn
// to the left (busLane.ts isTurningLeftSoon): the autopilot's own plan (Guidance::planDrive), which the Web's
// drivePath.ts does not have.
LanePlan planLanes(const Graph& graph, const vector<Step>& steps, float start, float end,
                   std::span<const RouteTurn> turns, float startLane, std::optional<size_t> leftmostTo = {},
                   std::optional<RuleClock> busLanesAt = {});
// The offset (left of the road's centre line along `sign`) trace() drives the leftmost lane at
// (Navigation.cpp).
float drivingOffset(const Road& road, int sign);
// The sideways offset (left of the road's centre line along `sign`) of a fractional `lane`, the
// leftmost at `leftmost` (Navigation.cpp drivingOffset, which keeps narrow streets apart).
float laneOffsetAt(const Road& road, int sign, float lane, float leftmost);
// The lane `side` (left of the road's centre line along `sign`) lies in, fractional, within the road's
// lanes that way; 0 on a road of one lane.
float laneAtSide(const Road& road, int sign, float side);

// 通行帯違反 (src/rules/street/laneUse.ts, 第20条第1項): in the right lane of a two-way road of two lanes or
// more each way, at speed and along it, neither getting ready for a turn to the right (the route's next
// turn RIGHT_TURN_PREP_M or less ahead) nor kept there by a 進路変更禁止 yellow line
// (nor held there by the lane plan off one, Route::rightHeld, nor off a bus lane, Route::busHeld).
struct LaneUseSample {
    // The road as checkRules locates it (none off the carriageway), the car's heading and speed along
    // its forward axis, game seconds.
    Match road{};
    Point facing;
    float kmh = 0, now = 0;
    // The route being followed and how far along it the car is; none without a route.
    const Route* route = nullptr;
    float routeAt = 0;
    // The pieces the autopilot's route keeps out of a bus lane in force (Route::busHeld), while the pilot
    // drives it; none by hand.
    const vector<RoadSpan>* busHeld = nullptr;
};
class LaneUseLaw {
  public:
    // Each look past LANE_USE_HELD_MS in that lane; Game::book keeps one per cooldown.
    bool step(const Graph& graph, const LaneUseSample& sample);
    void reset() {
        timer.reset();
        rightLane = false;
    }
    // How long the condition has held at `now`, in seconds.
    float heldFor(float now) const { return timer.heldFor(now); }
    // Whether the condition held at the last look but for the speed. check-mac-trips measures how far the car
    // goes while it holds: the time alone starts again at every stop (a red light), and at a cruise faster
    // than 10 km/h it is no measure of what a slower one would be booked for.
    bool inRightLane() const { return rightLane; }

  private:
    HeldTimer timer;
    bool rightLane = false;
};

// 路線バス等専用通行帯 (src/rules/street/busLane.ts, JARTIC 1112, 第20条の2第1項) and 優先通行帯
// (busPriority.ts, JARTIC 24, 第20条の2第2項). The car is in the leftmost lane of a road of two lanes or more
// its way, along it, where `code` holds at `at` for that way (busLane.ts inBusLane: a one-sided row covers
// the way whose left kerb it is on). Why not a road of one lane a side: whether its only lane is the bus lane
// is not something the data says.
bool inBusLane(const Graph& graph, const Match& m, Point facing, int code, RuleClock at);
// 左折の準備 (busLane.ts isTurningLeftSoon): the end of the street ahead (the b2 chain, the Web's Segment)
// within JUNCTION_M, or the route's next turn within LEFT_TURN_PREP_M and to the left.
bool turningLeftSoon(const Graph& graph, const Match& m, Point p, Point facing, const Route* route,
                     float routeAt);
// Where the 専用通行帯 rule counts the car whatever its speed: in the leftmost lane of a 1112 in force
// (inBusLane) and not 左折の準備. BusLaneLaw judges with it, and the autopilot keeps to BUS_LANE_MIN_KMH
// there (Game::pilot), so the two cannot read the place apart.
bool countedInBusLane(const Graph& graph, const Match& m, Point p, Point facing, RuleClock at,
                      const Route* route, float routeAt);
// A bus of the traffic (busPriority.ts: every traffic bus is a 路線バス等): its centre and heading.
struct BusSeen {
    Point p, forward;
};
// Where the 優先通行帯 rule counts the car whatever its speed: in the leftmost lane of a 24 in force
// (inBusLane), not 左折の準備, with a bus of `buses` behind it in its line (busBehind). BusLaneLaw judges
// with it, and the autopilot keeps to BUS_PRIORITY_MIN_KMH there (Game::keepOutOfBusLane), as
// countedInBusLane.
bool countedInBusPriority(const Graph& graph, const Match& m, Point p, Point facing, RuleClock at,
                          const Route* route, float routeAt, std::span<const BusSeen> buses);
// One look of the two rules: the road as checkRules locates it (none off the carriageway), the car's centre,
// heading and speed along its forward axis (km/h), game seconds, the moment the 規制 are read at, and the
// route being followed with how far along it the car is (none without a route).
struct BusLaneSample {
    Match road{};
    Point p, facing;
    float kmh = 0, now = 0;
    RuleClock at{};
    const Route* route = nullptr;
    float routeAt = 0;
};
class BusLaneLaw {
  public:
    // busLane: in the 専用通行帯 above BUS_LANE_MIN_KMH for over BUS_LANE_HELD_MS, other than 左折の準備.
    // busPriority: in the 優先通行帯 above BUS_PRIORITY_MIN_KMH, other than 左折の準備, with a bus going the
    // same way (BUS_SAME_WAY) behind within BUS_BEHIND_M and IN_LINE_M of the car's line, for over
    // MOVE_OUT_MS. Each look past them; Game::book keeps one per cooldown.
    struct Events {
        bool busLane = false, busPriority = false;
    };
    Events step(const Graph& graph, const BusLaneSample& sample, std::span<const BusSeen> buses);
    void reset() {
        lane.reset();
        priority.reset();
    }
    // How long the 専用通行帯's condition has held at `now`; 0 while it does not.
    float laneHeldFor(float now) const { return lane.heldFor(now); }
    // How long the 優先通行帯's condition has held at `now`; 0 while it does not.
    float priorityHeldFor(float now) const { return priority.heldFor(now); }

  private:
    HeldTimer lane, priority;
};
// Whether a bus of `buses` is behind the car in its line as busPriority.ts busBehind reads it.
bool busBehind(Point car, Point facing, std::span<const BusSeen> buses);
} // namespace tokyo
