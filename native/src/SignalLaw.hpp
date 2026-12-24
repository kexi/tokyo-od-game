#pragma once
#include "City.hpp"
#include "LawRules.hpp"
#include <optional>
#include <span>

namespace tokyo {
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
// A bend along the streets driven (src/game/junctionTurn.ts PathBend): at a junction, or inside a street.
struct PathBend {
    // Distance along the streets, + left, and half the widest carriageway there.
    float at = 0, degrees = 0, half = 0;
    // The junction's node; -1 inside a street.
    int node = -1;
};
// What the car does at one junction of the streets driven (junctionTurn.ts JunctionTurn). `continued`: part
// of the turn begun at a junction before it, which is judged there and only once.
struct JunctionTurn {
    float at = 0;
    int node = -1;
    float degrees = 0;
    Turn turn = Turn::Straight;
    bool continued = false;
};
// The turn at each junction along `bends` (in order along the streets), by the streets it comes in and goes
// out on (junctionTurn.ts junctionTurns, which says why not by the car's heading).
vector<JunctionTurn> junctionTurns(std::span<const PathBend> bends);
// Every bend along `steps`, measured from the start of the first.
vector<PathBend> bendsAlong(const Graph& graph, std::span<const Step> steps);
// The piece of the same street that `step` goes on to (the other road at a node of two), if any.
Step onward(const Graph& graph, Step step);

// laneChangeSide's "the same segment" (the Web build's held.seg === now.seg): `held` and `now` (a road
// and the way the car goes along it, its lanes counted as `…Counting` gives them) are the same piece,
// or pieces of one chain the same way with their lanes laid out alike. Where the lanes change (one
// added or dropped, the street widened) the lane is counted afresh, as on a new segment.
bool sameSegment(const Graph& graph, Step held, int heldCounting, Step now, int nowCounting);
// The lane under `m` as laneCountedIn counts it: the road's own lanes from the left of the way the car
// faces. travel: the road and the way the car goes along it; counting: the sign whose lanes are
// counted (the road's own on a one-way street); align: facing · the located step's direction.
struct CountedLane {
    Step travel;
    int counting, lane;
    float align;
};
CountedLane countedLane(const Graph& graph, const Match& m, Point facing);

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
// A turn at a junction, judged TURN_JUDGED_M past the junction's node: its class and the indicator it needs.
struct TurnJudged {
    Turn turn;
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
    vector<TurnJudged> turns;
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
    // A street driven, junction to junction (Graph::chainOf, the Web build's segment): the way along its
    // chain, how far along it the car has run, and a place on it to find it by on a new survey.
    struct Leg {
        int chain, way;
        float reached;
        Point middle, along;
    };
    // A junction the car is going through: the approach's direction, the node, when the watch began (20 m
    // before the node), and the approach (chain -1 where the streets driven are not known).
    struct Watch {
        Point in, node;
        float since;
        int chain, way;
    };
    // laneHeld: the lane counted last, on an edge driven one way (sign: the way the car went along it;
    // counting: the sign whose lanes were counted, the road's own on a one-way street).
    struct HeldLane {
        int edge, sign, lane, counting;
    };
    SignalEvents step(const Graph& graph, const SignalSample& sample);
    // A jump (LAW_JUMP_M), a respawn or a new day: the junction and the lane are somewhere else.
    void reset() {
        trail.clear();
        watches.clear();
        stray.reset();
        laneHeld.reset();
    }
    // A new survey numbers the edges and the chains again: the lane is counted afresh, and the streets
    // driven are found on it by where they lie (junctionTurn.ts JunctionTurns.rebind).
    void changeSurvey(const Graph& graph);
    // isInTurn (signalOmission.ts): within TURN_JUDGED_M of a watched junction's node, on a road that leaves
    // its approach other than straight on. Read after step, as main.ts reads it.
    bool turning(const Graph& graph, const SignalSample& sample) const;
    // The side of the lane change the check would count if it looked at `sample` next (0: none), its
    // watch and lane as they are now.
    int crossing(const Graph& graph, const SignalSample& sample) const;

  private:
    // The lane counted at `sample` (laneCountedIn), none where no lane is counted.
    std::optional<HeldLane> count(const Graph& graph, const SignalSample& sample) const;
    // A move from the lane held to `now` (laneChangeSide); `side`: the offset to record.
    std::optional<LaneChanged> change(const Graph& graph, const HeldLane& now, float side) const;
    // JunctionTurns (junctionTurn.ts): the car runs along `chain`, the way `way`, `run` metres from where it
    // came onto it, so the trail goes on; `attach` puts a street on it after the one it goes on from.
    // False: the street is not taken as driven (yet).
    bool follow(const Graph& graph, int chain, int way, float run, float seconds);
    bool attach(const Graph& graph, int chain, int way, float run, float seconds);
    void cutTo(size_t legs);
    int legOf(int chain, int way) const;
    // Whether the car has left the junction leg `i` ends at along a known street.
    bool leftBy(const Graph& graph, int i) const;
    // Of the streets that leave the junction behind, the one the car runs along (junctionTurn.ts settle).
    void settle(const Graph& graph, const Watch& watch, const SignalSample& sample);
    // Whether the car is still in a junction the turn at `watch` may go on through.
    bool undecided(const Graph& graph, const Watch& watch, Point p) const;
    TurnJudged judge(const Graph& graph, const Watch& watch, const SignalSample& sample) const;
    // A street the last one does not lead to, and how far along it the car was first read on it.
    struct Stray {
        int chain, way;
        float from;
    };
    vector<Leg> trail;
    std::optional<Stray> stray;
    vector<Watch> watches;
    std::optional<HeldLane> laneHeld;
};

// One look of the rules that compare it with an earlier look on the same street (the Web build's
// segment, here the road's chain): the road under the car as checkRules locates it (none off the
// carriageway), the car's nose, its speed along it (km/h, negative reversing, as main.ts passes
// vehicle.speedKmh()) and the 合図 check's isInTurn.
struct SegmentSample {
    Match road{};
    Point facing;
    float kmh = 0, seconds = 0;
    bool turning = false, jumped = false;
    // The moment the 規制 are read at.
    RuleClock at{};
};
struct SegmentEvents {
    bool laneChange = false, uturn = false;
};
// 進路変更禁止 (src/rules/street/laneChange.ts) and 転回禁止 (uturn.ts). Each reports at the look it
// finds the move; Game::book keeps one per cooldown.
class SegmentLaw {
  public:
    SegmentEvents step(const Graph& graph, const SegmentSample& sample);
    // A new survey numbers the chains afresh, and a respawn is somewhere else.
    void reset() {
        track.reset();
        heading.reset();
    }

  private:
    // laneChange: the lane held on a street marked yellow between its lanes, cleared wherever the
    // rule does not count (another street, slow, across it, in a turn) and on a jump.
    bool changedLane(const Graph& graph, const SegmentSample& sample);
    // uturn: the way along the chain last read, and when; cleared on a road of another chain.
    bool turnedBack(const Graph& graph, const SegmentSample& sample);
    std::optional<CountedLane> track;
    struct Heading {
        int chain, way;
        float at;
    };
    std::optional<Heading> heading;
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
// Each junction of three roads or more `route` goes through, with the turn the 合図 check judges there
// (junctionTurns on the route's streets).
vector<RouteTurn> routeTurns(const Graph& graph, const Route& route);
// Route::laneTurns (the junctions Graph::plan's lane plan was given), each where `route` passes its node: the
// class the plan read, the place (`at`, `judgedAt`) on this route, matched to routeTurns on it in order. A
// turn past the end of `route` (City::prepareArrival ended it short of the node) is put that far past the
// end.
vector<RouteTurn> laneTurnsOn(const Graph& graph, const Route& route);
// The indicator the autopilot shows at `at` along its route (autoDriver.ts steerFor): a turn's; else
// a merge's, unless past its node a move across shows its own side; else `drift` (a move across to
// the path, ignored in a turn); else a lane change's.
int pilotSide(const vector<SignalSpan>& spans, float at, int drift);
// The SignalLaw sample of a point on `route` (moved `aside` metres to its left), located as
// checkRules locates the car.
SignalSample routeSample(const Graph& graph, const Route& route, float at, float kmh, float seconds,
                         float aside = 0);
} // namespace tokyo
