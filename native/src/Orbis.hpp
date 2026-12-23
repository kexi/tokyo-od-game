#pragma once
#include "Core.hpp"
#include "Data.hpp"
#include <cstdint>

// 速度違反自動取締装置 (オービス): the OSM speed cameras of police.json (`orbis`, built by the Web's
// scripts/orbis.ts) stood on the City's streets facing the direction they enforce, their 予告看板 up the
// road, and the camera line a car is tested against (the Web's src/world/orbis.ts). Pure: reads the City's
// graph.
namespace tokyo {
struct City;
namespace orbis {
// A 予告看板 point of the data: where it stands, the travel there, how far before the device and the travel
// at the device it warns of (police.json's [lon, lat, bearing, before, deviceBearing]).
struct Sign {
    Point p, travel;
    float before = 0;
    Point deviceTravel;
};
// A device of police.json (orbisData.ts OrbisEntry). The id is OSM's node id, past 2^31.
struct Entry {
    std::int64_t id = 0;
    Point p;
    double lat = 0, lon = 0;
    // The enforced travel (a unit vector), none when the data does not know it (both directions).
    std::optional<Point> travel;
    // On the 都市高速 (OSM motorway / motorway_link: orbisData.ts isExpresswayClass), on a viaduct.
    bool expressway = false, elevated = false;
    string road, name, origin;
    vector<Sign> signs;
};
// police.json's `orbis`, keeping what parseOrbis keeps: objects with a numeric lon and lat and a signs array.
vector<Entry> parse(const Json& orbis);
// The travel along a bearing (degrees clockwise from north): bearingVector of orbis.ts, which points the
// same way as heading(π − bearing).
Point bearingTravel(double degrees);
// The compass bearing (0..360) of a travel, as the API writes bearings.
double bearingOf(Point travel);

enum class Kind { Gantry, Pole, Portable };
const char* kindName(Kind kind);
// Where a device stands and what it covers (orbis.ts OrbisSite). `edge` and `sign` are the graph's road and
// the way along it the device enforces; `along` is from that road's start the way of `sign`.
struct Site {
    std::int64_t id = 0;
    Kind kind = Kind::Pole;
    int edge = -1, sign = 1;
    float along = 0;
    // The centreline point of the camera line, and the unit travel it enforces.
    Point line, travel;
    int lanes = 1, layer = 0, limit = 0, threshold = 0;
    // Lateral (left of travel) of the kerb, of the left edge line the lanes are counted from, and their
    // width.
    float kerb = 0, laneEdge = 0, laneWidth = 0;
    // Height of the camera line: the deck's own on the expressway, the surface's on a street.
    float y = 0;
    bool expressway = false, oneway = false;
    // Where a 可搬式 unit's tripod stands (none for the fixed devices).
    std::optional<Point> stand;
    string origin;
};
// A 予告看板 placed on the road: at the left kerb `before` metres up the road of device `id`, facing
// `travel`.
struct Warning {
    Point p, travel;
    float y = 0, before = 0;
    std::int64_t id = 0;
};
struct Plan {
    vector<Site> fixed, portable;
    vector<Warning> warnings;
    // Devices within reach left out: on a viaduct, or with no road of their class near.
    int elevated = 0, unmatched = 0;
};
// The fixed devices on the City's graph within `reach` of its centre (orbis.ts planSites).
vector<Site> planSites(const City& city, std::span<const Entry> entries, float reach);
// The 予告看板 of OSM's points (orbis.ts planWarnings without walkUpstream): only the points for a placed
// device's directions, all of a device beyond reach, none for a device within reach that matched no road.
vector<Warning> planWarnings(const City& city, std::span<const Entry> entries, std::span<const Site> sites,
                             float reach);
// Both, with the counts of what was left out.
Plan plan(const City& city, std::span<const Entry> entries, float reach);
// The lane (0 by the kerb) whose part of the camera line the move prev → cur crosses in the enforced
// direction, none going the other way, not crossing, jumping (a warp) or crossing sideways, or outside the
// lanes covered.
std::optional<int> crossing(const Site& site, Point prev, Point cur);
// The lane photographed at `kmh`: crossing, at least `threshold` km/h over the limit.
std::optional<int> photographs(const Site& site, Point prev, Point cur, float kmh);
} // namespace orbis
} // namespace tokyo
