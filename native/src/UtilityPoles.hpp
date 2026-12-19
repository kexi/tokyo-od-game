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
};

struct Plan {
    vector<Site> poles;
    // The graph nodes at the start and the end of each street the poles stand along.
    vector<std::array<int, 2>> ends;
    std::array<int, size_t(Skip::Count)> skipped{};
    int count(Skip why) const { return skipped[size_t(why)]; }
};

// round(length / spacing) stations spread evenly (streetLights.ts stations()).
vector<float> stations(float length, float spacing);
// The same number, the end at a junction's corner taking its pole right at the corner's edge
// (utilityPoles.ts poleStations()).
vector<float> poleStations(float length, float spacing, float fromReach, float toReach);
// The poles of every street that comes within `radius` of the City's centre, a whole street at a time.
// `street` holds the signals, signs, lamps and guide boards already planned. A street gets the same
// stations, seeds and equipment whatever the centre, the closures or the PLATEAU fit of the City it is
// planned in; the fit carries the feet along with the drawn road. Whether a station takes a pole still
// follows what the City has loaded round its centre: the posts and crossings slide a pole along its
// street (its seed stays), and the PLATEAU road surfaces (the inner nine tiles) and buildings decide
// whether a foot is free, so a City rebuilt round another centre can gain or lose poles where only one
// of the two holds them (knowledge/utility-poles.md).
Plan plan(const City& city, const StreetPlan& street, float radius);
} // namespace poles
} // namespace tokyo
