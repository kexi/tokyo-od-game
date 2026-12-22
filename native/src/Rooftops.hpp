#pragma once
#include "Core.hpp"
#include "Models.hpp"
#include "RooftopRules.hpp"
#include <optional>
#include <string_view>

// 屋上の設備 (knowledge/rooftops.md, Web: src/world/rooftopRules.ts, rooftopPlan.ts, rooftops.ts): the 塔屋,
// 室外機, 高置水槽, キュービクル, 冷却塔, 屋上広告の骨組み, 手すり and パラペット on the flat roofs, what a
// building carries from the façade's own record (用途・用途地域・地上階数・高さ) and where it stands from the
// roof's own triangles, both from the building's seed, so the same building carries the same things as
// the Web's. Why the whole plan once a City and not the Web's few roofs a frame round the camera: the Mac
// builds the whole City, its buildings with it, at once (City.cpp), and again on every move of
// recentreDistance and every change of the hour.
namespace tokyo {
struct City;
struct Building;
struct Triangle;
class DeckCuts;
namespace rooftop {
inline constexpr size_t partCount = std::size(PARTS);
inline const PartSpec& spec(Part part) {
    return PARTS[size_t(part)];
}
// The key of a part's model in Assets::models. Why not the glb's node name alone: "Rail" and the like
// would meet the names of other models.
inline string modelOf(const PartSpec& part) {
    return "roof:" + string(part.name);
}
// Whether a model of Assets::models is a rooftop part that casts no shadow (rooftops.ts ROOFTOP_LOD: the
// small 室外機, the 手すり and the パラペット). Why not the Web's second, shadowless mesh beyond 220 m as
// well: the Mac's shadow passes cull by the sun's map themselves.
inline bool shadowless(std::string_view model) {
    constexpr std::string_view prefix = "roof:";
    if (!model.starts_with(prefix))
        return false;
    const auto name = model.substr(prefix.size());
    return std::any_of(std::begin(PARTS), std::end(PARTS),
                       [&](const PartSpec& part) { return part.name == name && !part.shadow; });
}

// What stands on a roof (rooftopRules.ts RooftopRule).
struct Rule {
    enum class Room : unsigned char { none, stair, machine };
    Room room = Room::none;
    int rooms = 0, cooling = 0, acLarge = 0, acSmall = 0;
    bool tank = false, cubicle = false, billboard = false, rail = false, parapet = false;
};
// The facts the rule reads (districtRules.ts BuildingFacts): the 用途 and 用途地域 as their labels (empty
// for none), the recorded 地上階数 (0 for none) and the height over the building's foot.
struct Facts {
    std::string_view usage, zone;
    int storeys = 0;
    double tallM = 0;
};
// A building's k-th own number in [0, 1), the Web's roofRandom (district::draw salted by k + 0x7f1).
double random(uint32_t seed, int k);
Kind kindOf(std::string_view usage, double tallM);
int storeysOf(const Facts& facts);
bool mayCarryRoofSign(double tallM, std::string_view zone);
Rule rule(const Facts& facts, double roofM2, uint32_t seed);

// A roof in the building's own frame (metres from `origin`, in doubles: Point's floats are 0.1 mm apart
// 1.4 km out, and the plan's ties and centimetre corners are finer than the Web's frame needs).
struct Edge {
    double ax, az, bx, bz;
};
struct Shape {
    double y = 0, base = 0, area = 0;
    // Each boundary edge with the roof on its left: (b − a) turned by +90° (−dz, dx) points in.
    vector<Edge> edges;
};
// The roof of a building's faces about `origin` (rooftopPlan.ts roofShapeSteps): the level triangles
// within ROOF_BAND of its top and the edges only one of them has. A building with no faces (a footprint's
// block, offline) has its walls' ring at its top. None for a roof too small or broken to stand on.
std::optional<Shape> roofShape(const Building& building, Point origin);
std::optional<Shape> roofShape(std::span<const Triangle> faces, Point origin);

struct Rect {
    double x, z, ux, uz, hx, hz;
};
bool isOverRoof(std::span<const Edge> edges, double x, double z);
bool isRectOnRoof(std::span<const Edge> edges, const Rect& rect, double margin);
bool areApart(const Rect& a, const Rect& b, double gap);
// One straight side of the roof and how the boundary turns at each end (+ towards the inside).
struct Side {
    double ax, az, length, dx, dz, turnA, turnB;
};
// The roof's sides with one wall's pieces joined (rooftopPlan.ts roofSides); none when a ring does not close.
std::optional<vector<Side>> roofSides(std::span<const Edge> edges);

// A part in the roof's frame: its middle's foot, the unit vector of its long side (+X), its scales.
struct Local {
    Part part;
    double x, y, z, ux, uz, sx, sy, sz;
};
Rect rectOf(const Local& item);
// The 塔屋, the machines and the 屋上広告 (rooftopPlan.ts planThings), and the 手すり and パラペット
// (planEdging); none on a bare roof.
vector<Local> things(const Shape& shape, const Facts& facts, uint32_t seed);
vector<Local> edging(const Shape& shape, const Facts& facts, uint32_t seed);

// A part in the City. `hidden`: it would stand in or under a deck or a railway (rooftops.ts judgeDecks).
struct Item {
    Part part;
    Point p, along;
    float y;
    F3 scale;
    uint32_t seed;
    uint32_t building;
    bool hidden;
};
// The things on the City's roofs within each part's reach of its centre and the City's move on.
void plan(City& city, const DeckCuts& cuts);
// The building's seed (its gml:id's, else its place's: the façade's) and its facts.
uint32_t seedOf(const Building& building);
Facts factsOf(const Building& building);
// Whether something from `foot` up to `top` stands in or under a deck whose soffit and road are given
// (rooftops.ts standsIntoDeck).
bool standsIntoDeck(float soffit, float road, float foot, float top);
} // namespace rooftop
} // namespace tokyo
