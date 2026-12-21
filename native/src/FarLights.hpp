#pragma once
#include "Core.hpp"
#include "FarLightRules.hpp"
#include <functional>
#include <optional>
#include <span>
#include <string_view>

// The far traffic's lights without the GPU (src/world/farLightsPlan.ts, farLightsData.ts and the hour's
// traffic of trafficVolume.ts): which lanes carry them, the places (slots) the cars pass through, how many
// of them the hour fills and how fast they go; and the shader's arithmetic, here for the tests and the
// drawing (Drive.metal farLight). Every lane is cut into places SLOT_M long, counted from the road's start,
// so the same car stands in the same place whatever centre the slots were laid around.
namespace tokyo::far {
namespace rule = rules::far;

// The flows, in the order of the shader's `flow` (farLightsPlan.ts FLOW).
enum Flow : int { Street = 0, Expressway = 1 };

// From vertex `at` on: the lanes along the coordinates and against them, and the OSM layer.
struct RoadSection {
    int at = 0, forward = 0, backward = 0, layer = 0;
    bool operator==(const RoadSection&) const = default;
};
// One road of data/farlights/roads.json: OSM ways joined end to end, a one-way road's coordinates the
// way it is driven. `cls`: 0 一般国道, 1 主要地方道, 2 一般都道府県道.
struct Road {
    int cls = 0;
    bool oneway = false;
    vector<double> coords; // lon, lat, … (degrees)
    vector<RoadSection> sections;
    bool operator==(const Road&) const = default;
};
// The file's row [class, one-way, deltas in FAR_ROAD_UNIT, sections] (farLightsData.ts encodeFarRoad).
struct RoadRow {
    int cls = 0;
    bool oneway = false;
    vector<long long> deltas;
    vector<int> sections;
};
RoadRow encodeRoad(const Road& road);
Road decodeRoad(const RoadRow& row);
// The rows of a roads file of this version; none for another (the caller says why).
std::optional<vector<Road>> readRoads(int version, const vector<RoadRow>& rows);

// Vertices from `at` on: lanes along the line and against it, and metres over the ground.
struct PathSection {
    int at = 0, forward = 0, backward = 0;
    float lift = 0;
    bool operator==(const PathSection&) const = default;
};
struct LightPath {
    // Its number among the paths: the cars' hashes start from it. Streets take 0 … n − 1 and the decks
    // follow, though the decks come first in the list (so a short buffer drops a street, not a deck).
    int id = 0;
    Flow flow = Street;
    bool oneway = false;
    vector<double> coords; // lon, lat, …
    vector<double> cum;    // metres from the start at each vertex
    // Road surface at each vertex (T.P. m); empty where it lies on the ground.
    vector<float> heights;
    vector<PathSection> sections;
    std::array<double, 4> box{}; // west, south, east, north (degrees)
    bool operator==(const LightPath&) const = default;
};
vector<LightPath> streetPaths(const vector<Road>& roads);

// An expressway chunk as far as the lights need it (data/expressway/*.json).
struct DeckChunk {
    string run, cls, structure;
    int k = 0, lanes = 0;
    vector<double> stations; // STATION_STRIDE values a station
};
// The decks' paths, numbered from `firstId`: each run's chunks in order of k, cut where k skips or the
// road goes underground (ramps, tunnels and cuts are left out). Runs are one-way, along their stations.
vector<LightPath> deckPaths(const vector<DeckChunk>& chunks, int firstId);

// The hour's traffic over the busiest hour's (0–1): linear between the whole hours, each standing at h:00.
float volumeAtHour(float hour);
struct LaneFlow {
    float kmh = 0, perKm = 0;
};
// Mean speed and cars per kilometre of lane at a share (0–1) of the busiest hour's traffic.
LaneFlow flowAt(Flow kind, float share);
struct Stream {
    float fill = 0, mps = 0;
};
// Share of a lane's slots that hold a car at a clock hour (JST, 0–24), and the speed (m/s).
Stream streamAt(Flow kind, float hour);

struct SlotCount {
    int slots = 0, dropped = 0, unplaced = 0;
    // Paths whose box reaches within `reach` of the centre (the ones whose places were looked at).
    int paths = 0;
};
// The drawn ground at a point: its height (T.P. m) and the share of the far ground's carpet it is raised by
// over that (FarGround::raisedAt; 0 on the city's own ground, whose height alone converts).
struct Standing {
    float height = 0, raised = 0;
    Standing(float h, float share = 0) : height(h), raised(share) {}
};
// The ground there, or none where it is not loaded.
using GroundAt = std::function<std::optional<Standing>(Point)>;
// The lanes' slots within `reach` metres of `centre`, SLOT_FLOATS floats each (p0, p1, p2 in the city's
// metres, then seed, slot, ends, kind), written into `out` until it is full (the rest counted as dropped).
SlotCount laySlots(std::span<const LightPath> paths, Geo centre, double reach, const GroundAt& ground,
                   std::span<float> out);
// How far left of the line lane `i` runs (m): one-way from the left edge inwards, two-way left of the
// centre line (道路交通法 第17条).
float laneLeft(bool oneway, int lanes, int i);

// The lights laid out for a scene: once round its centre, out to the full reach and the room the Web
// leaves for the player to move before it lays them again.
struct Layout {
    vector<float> slots;
    SlotCount count;
    Point centre{};
    // The reach whose lights the slots hold with the player REBUILD_M from the centre.
    float reach = 0;
    int slotCount() const { return count.slots; }
};
Layout layAround(std::span<const LightPath> paths, Point centre, const GroundAt& ground);

// What a frame needs to run the streams (Frame::far): the phases, the fill of each flow, how lit they
// are, how far they reach and where the player is.
struct FarFrame {
    // street: phase, wraps; expressway: phase, wraps (farLights.ts uniforms.phase).
    std::array<float, 4> phase{};
    std::array<float, 2> fill{};
    float lit = 0, reach = 0;
    Point player{};
    bool operator==(const FarFrame&) const = default;
};
// 画質 › 遠くの車の光（夜）: an option by its index in rule::modes (the default's for an index out of it),
// and the option's index by name, or -1.
inline constexpr int modeCount = int(std::size(rule::modes));
const rule::Mode& mode(int index);
int modeIndex(std::string_view name);
// How lit the lights are (0–1) at the Web's night factor, under rain or not (farLights.ts update).
float litAt(float night, bool raining);
// The slots gone by since the start, per flow, after `dt` seconds at the hour (farLights.ts stream).
// Double: near CAR_CYCLE a float's step is about a thirteenth of a night tick's advance, which it would
// round.
void advance(std::array<double, 2>& gone, float hour, float dt);
std::array<float, 4> phaseOf(const std::array<double, 2>& gone);

// The shader's arithmetic (farLightsPlan.ts), for the tests and the drawing.
int carNumber(int slot, int wraps);
float hash01(uint32_t seed);
// pick 0 the car's jitter, 1 whether it is on the road at this hour, 2 its look.
float carHash(int seed, int car, int pick);
float onRoad(float fill, float h);
struct Facing {
    float head = 0, tail = 0;
};
Facing facing(float cos);
struct PointSize {
    float px = 0, dim = 0;
};
PointSize pointSize(float px);

// The haze the lights shine through (atmosphere.ts, environment.ts), in the Web's terms: extinction at
// the ground (1/m), scale height and ground height (m).
struct Haze {
    float extinction = 0, height = 1, ground = 0;
};
// The Web's haze settled in that weather. Why not its easing over WEATHER_TURN_S: a Mac capture is one
// frame, which would show the last weather's.
Haze hazeFor(bool raining);
// The share of a light's radiance that comes through it from `away` metres off, `rise` above an eye at
// `eyeHeight`.
float lightThrough(const Haze& haze, float eyeHeight, float rise, float away);
// Its optical depth on the way (atmosphere.ts opticalDepth).
float opticalDepth(const Haze& haze, float eyeHeight, float rise, float away);
// atmosphere.ts hazeCover: how much of the haze's colour covers a surface behind that depth, for the linear
// floor's factor and the surface's brightness over the haze's (Drive.metal hazed's curve, for the tests).
float hazeCover(float depth, float floorFactor, float brightness);

// How far the lights are drawn (m from the player): the setting's reach, but no farther than the slots
// were laid (farLights.ts update). The Mac's scene stays round its old centre while its next one is
// late or failed, and the player drives on towards the slots' edge.
float drawnReach(const Layout& layout, const FarFrame& frame);
// The slots a frame draws: all or, unlit or without reach, none.
int drawnSlots(const Layout& layout, const FarFrame& frame);
} // namespace tokyo::far
