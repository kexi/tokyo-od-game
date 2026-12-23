#pragma once
#include "Clock.hpp"
#include "Core.hpp"
#include "Data.hpp"
#include <array>
#include <cstdint>
#include <string_view>

// 速度違反自動取締装置 (オービス): the OSM speed cameras of police.json (`orbis`, built by the Web's
// scripts/orbis.ts) stood on the City's streets facing the direction they enforce, their 予告看板 up the
// road, and the camera line a car is tested against (the Web's src/world/orbis.ts). Pure: reads the City's
// graph.
namespace tokyo {
struct City;
struct Road;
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
    // On a street at ground level (roadClass.ts hasRoadside), among the street furniture; not on a deck.
    bool roadside = true;
};

// What orbis.glb's root `Orbis` carries for laying the parts out (scripts/blender/orbis.py): the beam's
// height over the pole's foot, the walkway's top over the beam, the railing posts' spacing, and where the
// pole device's lane unit hangs on its post (right of travel, up, back towards the traffic).
struct Kit {
    float beamY = 0, deckTop = 0, postSpacing = 0;
    std::array<float, 3> poleUnit{};
    // The strobe window's centre in the lane unit's frame (orbis.ts lensCentre: the StrobeLens mesh's
    // bounds), where the glow goes; the Catalog reads it from the model's accessor (not the root's extras).
    std::array<float, 3> lensCentre{};
    // The same of the 可搬式 unit's window (portable_orbis.glb's PortableLens, in PortableUnit's frame).
    std::array<float, 3> portableLensCentre{};
};
// The Kit from the root node's extras; throws when one is missing (the model would be drawn wrong).
Kit readKit(const Json& extras);
// The parts of orbis.glb the City stands (Assets.cpp imports each as the model of modelName).
// Portable: the 可搬式 unit (portable_orbis.glb's PortableUnit: tripod, head, strobe housing, case).
enum class Part { Pole, Beam, Post, Unit, PolePost, Sign, Portable };
inline constexpr size_t partCount = 7;
const char* modelName(Part part);
// The strobe window's model: drawn apart from the parts, an instance a lane in its own colour (Scene).
inline constexpr const char* lensModel = "OrbisLens";
// The 可搬式 unit's window (portable_orbis.glb's PortableLens), drawn as the fixed ones'.
inline constexpr const char* portableLensModel = "PortableOrbisLens";
// One part stood: its foot at `p` and height `y`, its model's +Z back at the traffic coming along `travel`
// and +X across the road to the right of it, stretched `length` times along +X (the beam).
struct Piece {
    Part part = Part::Pole;
    Point p, travel;
    float y = 0, length = 1;
};
// A strobe window: the lane unit's pose (Piece's convention) of lane `lane` of site `site`, an index into
// Plan::fixed, then Plan::portable past its end (as the Web's lensOf; Plan::site finds it).
struct Strobe {
    Point p, travel;
    float y = 0;
    size_t site = 0;
    int lane = 0;
    // Where its glow is drawn (orbis.ts flash): the kit's lensCentre GLOW_FORWARD in front of the window.
    Point glow;
    float glowY = 0;
    // A 可搬式 unit's window (portableLensModel), not a lane unit's.
    bool portable = false;
};
// A post standing on the ground: a gantry's pole, a pole device's post, a 予告看板's or a 可搬式 unit's
// tripod. `site` is its device's index as Strobe's (Plan::fixed, then Plan::portable), none for a sign.
// `roadside`: on a street (a deck's stand among no street furniture).
struct Post {
    Point p, travel;
    float foot = 0, top = 0, radius = 0;
    std::optional<size_t> site;
    bool sign = false, roadside = true;
};
struct Layout {
    vector<Piece> pieces;
    vector<Strobe> strobes;
    vector<Post> posts;
};
// The 予告看板 whose foot at the kerb stood in the lanes of a street at grade: moved along the road off them,
// or left out where no step is clear (planWarnings).
struct SignFeet {
    int moved = 0, dropped = 0;
};
struct Plan {
    vector<Site> fixed, portable;
    // The game day the 可搬式 units were placed for; none, no units (a City built with no day).
    std::optional<Date> day;
    vector<Warning> warnings;
    // Devices within reach left out: on a viaduct, or with no road of their class near.
    int elevated = 0, unmatched = 0;
    SignFeet signFeet;
    // How long plan took, which orbis_placed adds to placeUnits' time.
    std::int64_t plannedUs = 0;
    // The parts, strobes and posts of `fixed`, `portable` and `warnings` (layout), once the City has its
    // surfaces.
    Layout layout;
    // The device of a Strobe's or a Post's `site`: fixed[index], else portable[index − fixed.size()]; none
    // past both.
    const Site* site(size_t index) const;
};
// The fixed devices on the City's graph within `reach` of its centre (orbis.ts planSites).
vector<Site> planSites(const City& city, std::span<const Entry> entries, float reach);
// The 予告看板 of OSM's points (orbis.ts planWarnings without walkUpstream): only the points for a placed
// device's directions, all of a device beyond reach, none for a device within reach that matched no road.
// A street sign whose foot comes within LANE_CLEAR of a lane at grade moves along its road to the nearest
// clear step of CLEAR_STEPS, or is left out (Mac only; counted in `feet`).
vector<Warning> planWarnings(const City& city, std::span<const Entry> entries, std::span<const Site> sites,
                             float reach, SignFeet* feet = nullptr);
// FNV-1a over the key's bytes, then MurmurHash3's finaliser (portableOrbis.ts hash32). The keys are ASCII, so
// the bytes are the Web's charCodeAt.
std::uint32_t hash32(std::string_view text);
// hash32 / 2^32, in [0, 1) (portableOrbis.ts unitOf).
double unitOf(std::string_view text);
// A unit's id from its cell's key (portableOrbis.ts portableId): negative, apart from the OSM node ids of the
// fixed devices, so their cool-downs never meet. The fixture holds the Web's (checkPortableHash).
std::int64_t portableId(std::string_view key);
// A one-way that holds round the clock (portableOrbis.ts onewayAllDay): +1 along a → b, −1 against, 0 for a
// two-way road and for a one-way of some hours only (Road::timedOneWay), which this City may have been built
// in.
int onewayAllDay(const Road& road);
// A street a 可搬式 unit may stand on (portableOrbis.ts isPortableStreet, a piece at a time): neither 国道
// nor 都道 (guideClass), on the ground and not a bridge or a tunnel, not closed round the clock, its surveyed
// width within PORTABLE's and its limit at most maxLimit. The street's length is the planner's (its chain).
bool isPortableStreet(const Road& road);
// The 可搬式 units of `day` on the City's streets (portableOrbis.ts planPortable): the cells of the fixed
// lon/lat grid wholly inside the streets at grade (less PORTABLE.edge), each with a unit when the day's hash
// says so (more often by a 小学校 of `schools`), on the nearest residential street to the cell's drawn point
// (posted 30, statutory 30, a zone's limit and a 小学校 near counting as nearer), PORTABLE.clear from either
// end of its chain, at the left kerb of the way it takes, stepped along PORTABLE_STEPS out of other streets,
// junctions, buildings, crossings' heads, kerbs' 渡り口 and POST_APART_M of the City's street posts and of
// `devicePosts` (the fixed devices' and signs' feet, placeUnits).
// Which cell and where in it are the Web's to the bit; the street is this City's (knowledge/mac-orbis.md).
vector<Site> planPortable(const City& city, Date day, std::span<const Point> schools,
                          std::span<const Point> devicePosts = {});
// Both, with the counts of what was left out. No 可搬式 units: placeUnits adds them once the street's posts
// stand.
Plan plan(const City& city, std::span<const Entry> entries, float reach);
// The 可搬式 units of `day` into City::orbis (none for no day), then logs orbis_placed for the whole plan.
// After the street's posts and the 電柱 have stood (City's constructor), which the tripods step off
// (planPortable) as they do the plan's devices and signs laid out with `kit`; before install.
void placeUnits(City& city, std::optional<Date> day, std::span<const Point> schools, const Kit& kit);
// The gantry's beam from its pole to half a metre past the far lane (orbis.ts build): kerb + POLE_OUT −
// (laneEdge − lanes × laneWidth − BEAM_PAST).
float beamLength(const Site& site);
// The lateral (left of travel) of lane k's centre (orbis.ts laneCentre).
float laneCentre(const Site& site, int lane);
// Where every part of the plan's fixed devices and signs stands (orbis.ts build): the gantry's pole at the
// kerb + POLE_OUT, its beam across to beamLength, the walkway's posts every postSpacing and one by the far
// end, a second pole at the far kerb of a one-way carriageway past PORTAL_SPAN, a lane unit over each lane's
// centre; a pole device's post at kerb + POLE_POST_OUT with its unit at the kit's poleUnit; each sign's post;
// each 可搬式 unit at its stand, lifted onto the kerb where that is a 歩道 (main.ts kerbAt), with its window
// and a post of PORTABLE_HEIGHT. Feet stand on the City's surface on a street and on the deck's plane on the
// expressway.
Layout layout(const City& city, const Plan& plan, const Kit& kit);
// Stands the plan's devices, units and signs in the City (after the street posts and the 電柱, before what
// keeps off them): City::orbis.layout from `kit`, every roadside post appended to the street's posts as
// orbisPole or orbisSign, a unit's tripod as orbisPortable after them (the shop signs, kerbside and trees
// keep off those), and an octagon of walls round every post (src/world/orbis.ts colliders) but one whose top
// reaches into what City::ceiling finds over it, and a roadside one within LANE_CLEAR of a lane. Logs
// orbis_stood.
void install(City& city, const Kit& kit);
// The lane (0 by the kerb) whose part of the camera line the move prev → cur crosses in the enforced
// direction, none going the other way, not crossing, jumping (a warp) or crossing sideways, or outside the
// lanes covered.
std::optional<int> crossing(const Site& site, Point prev, Point cur);
// The lane photographed at `kmh`: crossing, at least `threshold` km/h over the limit.
std::optional<int> photographs(const Site& site, Point prev, Point cur, float kmh);

// A lane's strobe firing (orbis.ts flash): the device's id, the lane and how far through FLASH_MS it is,
// 0 to below 1. Why the id and not an index: a City built again while it flashes keeps the same devices
// under other indices.
struct Flash {
    std::int64_t site = 0;
    int lane = 0;
    float t = 0;
};
// A colour of linear RGB (0..1 each).
using Linear = std::array<float, 3>;
// 0xRRGGBB as linear RGB, by the 2.2 power the strobe window's resting tint already takes (Assets.cpp
// lightTint), so the end of a flash meets the window at rest.
Linear linear(unsigned colour);
// The window's colour at `t` of its flash (orbis.ts update): LENS_WHITE for the first FLASH_WHITE, then
// LENS_RED fading to LENS_REST (lerped in linear RGB, as three's Color.lerp); LENS_REST from 1 on.
Linear strobeColour(float t);
// The glow's colour and opacity at `t` (orbis.ts update's sprite material): white at full opacity for the
// first FLASH_WHITE, then red fading out; none from 1 on.
struct Glow {
    Linear colour{};
    float opacity = 0;
};
Glow glowAt(float t);
// The glow's sprite across, in metres: the fixed devices' and the smaller 可搬式 one's (orbis.ts lensOf).
float glowSize(Kind kind);
// The screen's red-white burst `since` seconds after a photo (style.css .orbis-flash): its opacity from
// SCREEN_FLASH_FROM to SCREEN_FLASH_TO over SCREEN_FLASH_S along CSS's ease-out; 0 outside it.
float screenFlashOpacity(float since);
} // namespace orbis
} // namespace tokyo
