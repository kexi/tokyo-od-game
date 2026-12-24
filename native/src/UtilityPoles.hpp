#pragma once
#include "Core.hpp"
#include "PoleRules.hpp"

// 電柱 along Tokyo's residential streets (knowledge/utility-poles.md, Web: src/world/utilityPoles.ts):
// one side of every ground street that is neither an arterial (国道・都道 or a GSI 幅員 of
// ARTERIAL_FROM and more) nor in a district undergrounded as a whole, every POLE_SPACING just behind
// the road edge, clear of the junctions' corners, the crossings, the other street furniture, the
// buildings and the decks overhead.
namespace tokyo {
struct City;
struct Road;
struct StreetPlan;
namespace poles {
// Why a station got no pole: the Web planner's seven reasons, and the two the Web edition settles
// only after the buildings and the decks stream in (a pole hidden in a building or under a viaduct),
// which the Mac edition knows when it plans.
enum class Skip {
    Arterial,
    District,
    Bridge,
    Carriageway,
    Corner,
    Clearance,
    Crosswalk,
    Building,
    Deck,
    Count
};
// Why a pole carries the yellow-and-black 電柱標識板 (BAND_RULE), or None for a plain grey pole.
enum class Band { None, Corner, Narrow, Bend, Other };

// How far round the City's centre the poles are planned (m): the street trees' reach (Geometry.cpp),
// the farthest any street furniture is planned. Why not the Web edition's far poles to 1,400 m: the Mac
// edition builds the whole City at once (City.cpp), and the near poles end at LOD_near anyway.
inline constexpr float PLAN_RADIUS = furnitureRadius;
// The far model: drawn beyond LOD_near alone, and like the Web edition's far poles casting no shadow
// (utilityPoles.ts makeMeshes), so the renderers leave it out of the sun's pass.
inline constexpr const char* farModel = "utilityPoleFar";
// How deep the shaft goes on into the ground (scripts/blender/utility_pole.py), so a sloping pavement
// never shows its end; the wall round it starts as deep (install()).
inline constexpr float SUNK = .3f;

struct Site {
    // The pole's axis on the ground, and the unit vector from it towards the carriageway (the 腕金).
    Point p, toRoad;
    // The ground under it, half the street's GSI 幅員, and the station along its street (m).
    float foot = 0, half = 0, s = 0;
    // The street (an index into Plan::ends) and its side: +1 left of the street's fixed direction.
    int chain = -1, side = 1;
    // From where the station lies on the earth, not from the City's centre or the graph's numbering.
    uint32_t seed = 0;
    bool transformer = false, closure = false;
    Band band = Band::None;
    // How far behind the GSI-based edge PLATEAU's 車道部 moved the foot (m, offRoadway), and which of
    // SHIFTS along the street it took: what a City rebuilt round another centre may undo.
    float pushed = 0;
    int shift = 0;
    // The carriageway the foot stands beside, as the poles measure it (poleWidth): a 引込線 across the
    // street looks for a wall beyond its far edge.
    float width = 0;
};
// Wires hang between two poles (indices into Plan::poles): along a street or round a junction's
// corner and across it (utilityPoles.ts spanSteps). `crossing` when the two lie on opposite sides of a
// carriageway the span passes over.
struct Span {
    int a = -1, b = -1;
    bool crossing = false;
};
// A 引込線 from a pole to a wall behind it or across the street: where on the wall it ends (the ground
// there plus DROP_LINE.behind or .across).
struct Drop {
    int pole = -1;
    Point to;
    float top = 0;
    bool across = false;
};
enum class WireClass { High, Low, Comm, Drop };
// Where a wire is held in the pole's frame: `y` up from its foot, `z` along toRoad from its axis.
struct Hold {
    WireClass cls;
    float y, z;
};
// One wire in the world: from (a, ya) to (b, yb), sagging `sag` at its middle (a parabola).
struct Wire {
    WireClass cls;
    Point a, b;
    float ya, yb, radius, sag;
};
// A wire's run in plan between two poles (utilityPoles.ts WireRun).
struct WireRun {
    Point a, b;
};
// A station that took no pole: where its unshifted foot would stand on the GSI-based edge, its seed,
// why (the first reason over the shifts), and how far PLATEAU's 車道部 had moved the foot that met it.
struct Bare {
    Point p;
    uint32_t seed = 0;
    Skip why = Skip::Clearance;
    float pushed = 0;
};

struct Plan {
    vector<Site> poles;
    // The stations of the streets walked one by one that took no pole. A street dropped whole (an
    // arterial, a district's, a bridge) counts in `skipped` alone.
    vector<Bare> bare;
    // The graph nodes at the start and the end of each street the poles stand along.
    vector<std::array<int, 2>> ends;
    std::array<int, size_t(Skip::Count)> skipped{};
    // The spans the wires hang in, and the 引込線, both for the whole plan.
    vector<Span> spans;
    vector<Drop> drops;
    // How long plan() took, for utility_poles_placed.
    int64_t durationUs = 0;
    int count(Skip why) const { return skipped[size_t(why)]; }
};

// Within one of the districts whose wires all went underground (POLE_FREE_DISTRICTS).
bool inDistrict(Point p);
// A 国道・都道 or a street of ARTERIAL_FROM and more, whose wires the Web planner leaves underground.
bool arterial(const Road& road);
// The names the log and the street audit give a band and a reason.
const char* name(Band band);
const char* name(Skip why);
// round(length / spacing) stations spread evenly (streetLights.ts stations()).
vector<float> stations(float length, float spacing);
// The same number, the end at a junction's corner taking its pole right at the corner's edge
// (utilityPoles.ts poleStations()).
vector<float> poleStations(float length, float spacing, float fromReach, float toReach);
// The poles of every street that comes within `radius` of the City's centre, a whole street at a time.
// `street` holds the posts a pole keeps FURNITURE_CLEARANCE off, as the Web planner's `furniture`. The
// City passes none: its posts follow the hour (closures, one-way and stops), so they are planned after
// the poles and keep off them instead (StreetPlan.cpp freePost, knowledge/utility-poles.md). A street
// gets the same stations, seeds and equipment whatever the centre, the hour or the PLATEAU fit of the
// City it is planned in; the fit carries the feet along with the drawn road, and PLATEAU's 車道部, read
// from the 5×5 road tiles round the centre (City::surveyedRoadway), moves a foot out behind its edge
// rather than taking it away. Whether a station takes a pole still follows what the City has round its
// centre: the buildings, kerb cuts and crossings decide whether a foot is free, so a City rebuilt round
// another centre can gain or lose the odd pole, and its fit, made over the inner nine tiles alone, can
// carry a foot a few decimetres along with the road it draws (knowledge/utility-poles.md).
Plan plan(const City& city, const StreetPlan& street, float radius);
// Every wire's hold on a pole (utilityPoles.ts wireHolds("full")): three 高圧 on the 腕金, three 低圧
// and two 通信 on their racks.
vector<Hold> wireHolds();
// Each wire's run in plan, one a span for every distance from the axis a class is held at (to 0.1 m):
// where the wires lie over the street, for the furniture that must keep under or off them.
vector<WireRun> wireRuns(const Plan& plan);
// Height below the chord at `t` of a span `length` long sagging `ratio` of it (a parabola).
float sagAt(float t, float length, float ratio = SAG_RATIO);
// The lowest point of a wire from height ya to yb over a span `length` long.
float lowestOfSpan(float ya, float yb, float length, float ratio = SAG_RATIO);
// The span's wires: the three 高圧 paired by where they lie across the span, so two poles facing each
// other across the street do not cross them, then the 低圧 and the 通信 hold for hold.
vector<Wire> wiresOf(const Plan& plan, const Span& span);
vector<Wire> wiresBetween(const Site& a, const Site& b);
// The least height of the wires over the ground under them (City::surfaceHeight), at CLEARANCE_STEPS
// pieces of each: of them all and where, and of the power lines (高圧 and 低圧) alone. Eight pieces take
// the middle, where the sag is deepest, and are 5.6 m apart at most, about the DEM's sample (4.8 m at
// z15). Why not 16: twice the plan's time for ground the DEM does not resolve.
inline constexpr int CLEARANCE_STEPS = 8;
// The audit looks at four times the pieces (1.4 m apart at most). Why not the plan's eight: the audit
// would then see only the points the plan already kept over 5 m, and a crest between them would pass.
inline constexpr int AUDIT_CLEARANCE_STEPS = 32;
struct Clearance {
    float lowest = 1e6f, power = 1e6f;
    Point at;
};
Clearance clearanceOf(const City& city, const vector<Wire>& wires, int steps = CLEARANCE_STEPS);
// The 引込線 from the lowest 低圧 hold to its wall.
Wire wireOf(const Plan& plan, const Drop& drop);
// How many of the plan's poles no span reaches.
int unwired(const Plan& plan);
// Stands the poles planStreet() took into city.street (its `utility`): each a post of kind "utilityPole"
// (so the kerbside and the street trees keep off it and the street audit sees it) and a wall round its
// foot, and logs utility_poles_placed.
void install(City& city);
} // namespace poles
} // namespace tokyo
