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
// `street` holds the signals, signs, lamps and guide boards already planned. A street gets the same
// stations, seeds and equipment whatever the centre, the closures or the PLATEAU fit of the City it is
// planned in; the fit carries the feet along with the drawn road, and PLATEAU's 車道部, read only round
// the centre, moves a foot out behind its edge rather than taking it away. Whether a station takes a
// pole still follows what the City has planned round its centre: the posts and crossings slide a pole
// along its street (its seed stays), and the buildings and kerb cuts decide whether a foot is free, so a
// City rebuilt round another centre can gain or lose the odd pole, most of them where it first reads
// PLATEAU's 車道部 and the foot moved out behind it meets a building (knowledge/utility-poles.md).
Plan plan(const City& city, const StreetPlan& street, float radius);
// Plans the poles of `city` into city.street, each a post of kind "utilityPole" (so the kerbside and
// the street trees keep off it and the street audit sees it) and a wall round its foot, and logs
// utility_poles_placed.
void install(City& city, float radius);
} // namespace poles
} // namespace tokyo
