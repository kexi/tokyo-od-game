#pragma once
#include "Core.hpp"
#include "SignboardRules.hpp"
#include <functional>
#include <optional>
#include <span>
#include <string_view>

// 袖看板 (knowledge/signboards.md, Web: districtRules.ts signboardRule, signboardPlan.ts, signboards.ts):
// the tall signs standing out over the street from the walls of 雑居ビル and shops, one a storey. Which
// buildings carry them comes from the façade's own record and draws (the same seed as the Web's, so the
// same building carries the same signs); where they hang from the streets, posts, wires and decks round
// them. Why the whole plan once a City and not the Web's few buildings a frame round the camera: the Mac
// builds the whole City at once (City.cpp), and again on every move of recentreDistance and every change
// of the hour, so whether a shop is open is the City's hour, baked in.
namespace tokyo {
struct City;
struct Catalog;
struct Building;
struct Road;
namespace signboard {
// The columns and signs a building carries (districtRules.ts SignboardRule).
struct Rule {
    int columns = 0, panels = 0;
};
// What the rule reads (BuildingFacts and the façade it got): the 用途 and 用途地域 as their labels (empty
// for none), whether its first storey is a shop, its storey's height and its height over its foot.
struct Facts {
    std::string_view usage, zone;
    bool shopFront = false;
    double storeyM = 0, tallM = 0;
};
Rule rule(const Facts& facts, double rSign, double rSecond);
// A building's facts from its record and its façade (district::facade).
Facts factsOf(const Building& building);
// Its rule, with its own draws (SIGNBOARD_DRAWS); none for a building without a gml:id of its own
// (record.seed 0): the Web's facadeData leaves those out, as their signs could not be the same every load.
Rule rule(const Building& building);

// A wall's foot in the City's frame, ordered so that (b − a) turned (−dz, dx) points out of the building.
struct Wall {
    Point a, b;
};
// The walls of a building in that order: each wall's outward side from Building::covers on its two sides
// (Kerbside.cpp frontage). None when they do not close into rings (the Web's signWalls isClosed: a corner
// met by as many walls out as in), as the Web leaves such a building out.
std::optional<vector<Wall>> outwardWalls(const Building& building);
// The walls with the pieces of one straight front joined (signboardPlan.ts wholeWalls).
vector<Wall> wholeWalls(std::span<const Wall> walls);

// A street near a point (one of the Web's Segments, the City's chains): the nearest point on it, how far,
// and its GSI 幅員.
struct Street {
    Point on;
    float dist = 0, width = 0;
};
struct Obstacle {
    Point p;
    float clear = 0;
};
struct WireLine {
    Point a, b;
};
// Why a building got fewer columns than its rule asked for (signboardPlan.ts SignSkip), in SIGN_SKIPS' order.
enum class Skip { none, noStreet, narrow, carriageway, furniture, wires, deck, Count };
const char* name(Skip why);

// Which streets the planner asks for. `front`: those a building's walls may face (signboardPlan.ts
// isSignStreet: on the ground with a roadside, not marked a bridge or a tunnel). `carriageway`: every street
// whose carriageway a sign's tip keeps out of (RoadGraph.carriagewaysAt, usesGroundSurface): a ground street
// marked a bridge or a tunnel is one, as GSI's 橋・トンネル codes leave a line on the ground (roadClass.ts
// structureOf), and a sign over its 幅員 hangs over its cars all the same.
enum class StreetUse { front, carriageway };
// The City's roads each use reads: a street of GSI's level 0 off the expressway, and for `front` one not
// marked a bridge, a tunnel or under the ground either.
bool isFrontStreet(const Road& road);
bool isCarriageway(const Road& road);

// What the planner reads round a building (SignSurroundings): the streets, the posts and wires to keep
// clear of, the paving drawn and the decks overhead. The City's reads its roads and posts (Signboards.cpp);
// the checks pass a stand-in.
class Surroundings {
  public:
    Surroundings(vector<Obstacle> obstacles, vector<WireLine> wires);
    virtual ~Surroundings() = default;
    // The ground streets of `use` whose 幅員 plus `margin` covers `p` (RoadGraph.carriagewaysAt), each with
    // its nearest point to `p`, in the order of their numbers.
    virtual vector<Street> streets(Point p, float margin, StreetUse use) const = 0;
    // On paving drawn (KerbLine.isPaving).
    virtual bool isPaving(Point) const { return false; }
    // A deck over `p` (DeckOverhead.surfacesOver within DECK_REACH).
    virtual bool isUnderDeck(Point) const { return false; }
    // A post stands nearer the sign from `a` to `b` than it keeps clear.
    bool isCrowded(Point a, Point b) const;
    // Wires pass over or within SIGNBOARD_CLEARANCE.wire beside the sign.
    bool isWired(Point a, Point b) const;

  private:
    vector<Obstacle> obstacles;
    vector<WireLine> wires;
    Grid points{16}, lines{16};
};
double distanceToSegment(Point p, Point a, Point b);
double segmentsApart(Point a, Point b, Point c, Point d);

// A wall that faces a street (signboardPlan.ts StreetWall).
struct StreetWall {
    Wall wall;
    float length = 0;
    Point out;
    float setback = 0, road = 0;
    bool paved = false;
};
vector<StreetWall> streetWalls(std::span<const Wall> walls, const Surroundings& around);
// How far a wall at `wallAt` stands back from the outer edge of the 歩道 drawn before it (pavedSetback);
// infinity where none begins near or it stops short of the street.
double pavedSetback(Point wallAt, Point roadAt, double toRoad, double byWidth,
                    const std::function<bool(Point)>& isPaving);

// A column of signs: where its frame meets the wall, the unit vector out over the street, its signs' width.
struct Column {
    Point p, out;
    float width = 0;
};
struct Columns {
    vector<Column> columns;
    Skip skip = Skip::none;
};
// The building's columns (planColumns). `cutDown`: it stands under a deck and is cut down to its soffit
// (DeckCuts.cpp), so it carries none, as the Web's buildingCut.
Columns planColumns(uint32_t seed, int wanted, std::span<const Wall> walls, const Surroundings& around,
                    bool cutDown = false);

// One sign of a column: its storey (1 the second floor), its lower and upper edges.
struct Storey {
    int storey = 0;
    double bottom = 0, top = 0;
};
// The signs of a column between the building's foot `base` and its top, none lower than 4.5 m over the
// ground under its tip (`street`) or over the 条例's height (panelsOf). `zone` an index of ZONES.
vector<Storey> panelsOf(uint32_t seed, int panels, double storeyM, double tallM, int zone, int column,
                        double base, double street);
// The face (an index of the shops) of a storey's sign, none twice on a building (faceOf). `kinds`: each
// face's kind, an index of shopKinds.
int faceOf(uint32_t seed, int zone, int column, int storey, std::span<const int> kinds);
// The shop's own shift (h) on its kind's hours (hoursShift).
double hoursShift(uint32_t seed, int column, int storey);

// The shops' faces (assets/signboards/shops.json): each one's kind (an index of shopKinds) and the sheet's
// layout. Empty when the file is missing or broken, or names a kind the rules do not have.
struct Shops {
    vector<int> kinds;
    int columns = 0, rows = 0, faceWidth = 0, faceHeight = 0;
};
Shops readShops(const fs::path& file);

// The faces' pages of the image array (Assets.cpp, Geometry.cpp signboards): PAGE_SIDE px square, as many
// faces at full size side by side as fit, in the shops' order, each from the page's top (v 0) down. Why not
// a layer a face as the Web's (and the pole posters'): 48 layers of 512 px are about 67 MB for faces 128 px
// across; four to a page are 12 layers, about 17 MB. Why not the sheet's 8 × 6 in a layer: a face would be
// squeezed to 64 × 85 px. The faces are opaque, so the filter only mixes a neighbour's colour in along the
// edge they share at the far mip levels, where the whole face is a few pixels.
inline constexpr int PAGE_SIDE = 512;
int facesPerPage(const Shops& shops);
int pageCount(const Shops& shops);
string pageName(int page);
// A face's page and its rectangle on it (x, y from the top left, width, height in px).
int pageOf(const Shops& shops, int face);
std::array<int, 4> faceRect(const Shops& shops, int face);
// Its texture coordinates (u0, v0 at the top left, u1, v1 at the bottom right), the chains' UV_INSET texels
// in (the same pages of a few faces, filtered alike).
std::array<float, 4> faceUv(const Shops& shops, int face);
// A page cut from the sheet (assets/signboards/textures/signboards.png at full size): its faces, and every
// row under them the faces' bottom row again, so the mip chain does not pull white into a face's foot.
// Throws when the sheet is not the size shops.json lays out or a face does not fit a page.
Picture page(const Picture& sheet, const Shops& shops, int page);
// How far a sign's arms are drawn (m), the Mac's own: the signs to DRAW_REACH as the Web's, but an arm, a
// few centimetres across (ARM), is under a pixel of a 1080-row view past about 100 m, and holds two thirds
// of a sign's vertices. The Web's arms go with their sign, as one instanced mesh draws both.
inline constexpr int ARM_REACH = 120;

// A building the rule gave signs round the City's centre, and what the plan made of it.
struct Site {
    uint32_t building = 0, seed = 0;
    Point p;
    Rule rule;
    int columns = 0, hidden = 0;
    Skip skip = Skip::none;
};
// One sign in the City: its column's foot on the wall, out over the street, the sign's width out from
// SIGNBOARD_SIZE.wallGap, its lower and upper edges, its face and shop and whether that is open at the City's
// hour; its building (an index of City::buildings and Site) and where in it.
struct Panel {
    Point p, out;
    float width = 0, bottom = 0, top = 0;
    // Its face (an index of Shops::kinds) and its shop's kind (an index of shopKinds).
    int face = 0, kind = 0;
    bool lit = false;
    uint32_t building = 0, seed = 0;
    uint8_t column = 0, storey = 0;
    // Its tip (the far edge of the sign from the wall).
    Point tip() const;
};
// The buildings are planned within this of the City's centre (m): the drawing reach (SIGNBOARD_LOD.full)
// round a camera up to the City's move away (recentreDistance and the 84 m look ahead, Platform.cpp), as
// the rooftops'. The 電柱 and their wires are planned out to furnitureRadius, past it; the signals', signs'
// and lamps' posts only out to 490–510 m (StreetPlan.cpp), so a sign in the ring past them keeps off no
// post and may move or go when the City is built again round another centre (knowledge/signboards.md).
inline constexpr float PLAN_RADIUS = float(DRAW_REACH) + recentreDistance + 92;
// Plans every building in reach: city.signSites and city.signboards; logs signboards_placed. Offline
// (no record seeds) none carries any, as the Web's.
void plan(City& city, const Catalog& catalog);
void plan(City& city, const Shops& shops, float radius = PLAN_RADIUS);
} // namespace signboard
} // namespace tokyo
