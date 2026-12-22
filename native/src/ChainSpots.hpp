#pragma once
#include "ChainSpotRules.hpp"
#include "Core.hpp"

// 架空のチェーンの店先 at the real places of the big chains (public/data/chainspots.json from
// OpenStreetMap, knowledge/chain-spots.md, Web: src/world/chainSpotsPlan.ts and chainSpots.ts): a
// convenience store's band and lit glass on the wall facing its street, else a pole sign at the kerb;
// a coin car park's yellow pole sign and pay machine; a filling station's canopy over its pump islands
// with a price sign at the kerb, else its band on the low building PLATEAU already has there.
// Why the whole plan once a City and not the Web's few places a frame round the camera: the Mac builds
// the whole City, its buildings with it, at once (City.cpp), and builds it again on every move of
// recentreDistance and every change of the hour.
namespace tokyo {
struct City;
struct Catalog;
namespace chain {
enum class Kind { conv, park, fuel };
// The art cells of a chain's row of the sheet (chains.json `sheet`), none for a plain face.
enum class Cell { none, band, strip, pole, panel };
enum class Built { none, front, pole, canopy };
// Why a place got nothing (chainSpotsPlan.ts SkipReason).
enum class Skip { none, noStreet, noGround, far, noRoom, covered, Count };
// What the Mac's foot guard (Probe::fits, Probe::inBuilding) did to a pole sign the Web's rules let
// stand: nothing, moved it to a Mac-only place farther off the street or into the lot, or left none.
enum class Guard { none, moved, dropped };

// A rectangle of the sheet or of a page, in pixels from the top left.
struct Rect {
    int x = 0, y = 0, w = 0, h = 0;
};
// The sheet's layout (chainSpotsData.ts CHAIN_SHEET): a row of `row` px a chain, in the chains' order.
struct Sheet {
    int width = 0, row = 0;
    Rect band, strip, pole, panel;
};
struct Brand {
    string id;
    Kind kind = Kind::conv;
    // The band's ground colour (0xRRGGBB) and its art's light at night (artGlow).
    unsigned ground = 0xffffff;
    float glow = 1;
};
// chains.json: the sheet and the chains in its rows' order. Empty when the file is missing or broken.
struct Chains {
    Sheet sheet;
    vector<Brand> brands;
    int find(const string& id) const;
};
// A row of chainspots.json: its chain (an index into Chains::brands), the OSM point, and the lot's or
// the station's outline in the local frame (empty: none).
struct Site {
    int chain = -1;
    Point p;
    Ring outline;
};
// A box (chainSpotsPlan.ts BoxPart): the middle of its foot `p` at height `y`, `w` across its front's
// right, `h` up, `d` along `front`, which it faces.
struct Part {
    Point p;
    float y = 0, w = 0, h = 0, d = 0;
    Point front{0, 1};
    unsigned colour = 0xffffff;
    Cell face = Cell::none, back = Cell::none, sides = Cell::none;
    float glow = 0, underGlow = 0;
    bool solid = false;
    std::array<Point, 4> corners() const;
};
// The street nearest a point (StreetNear): the nearest point on its centreline, along it (unit), from it
// towards the point (unit, square to `t`), half its GSI 幅員 and the distance to the point.
struct Near {
    Point p, t, n;
    float half = 0, dist = 0;
};
struct WallHit {
    float d = 0;
    Point n;
};
// What the plan reads of the world round a place (ChainProbe). The City's reads its roads, buildings,
// ground and posts (ChainSpots.cpp); the checks pass a stand-in.
struct Probe {
    virtual ~Probe() = default;
    virtual std::optional<Near> street(Point p, float reach) const = 0;
    // On a street's 幅員 (any street): nothing of ours stands there.
    virtual bool isRoad(Point p) const = 0;
    virtual std::optional<float> groundAt(Point p) const = 0;
    // A post already stands near: a street lamp, sign post, signal, guide sign or 電柱.
    virtual bool isCrowded(Point p) const = 0;
    // The first building wall from `from` at height `y` along `dir` within `reach`.
    virtual std::optional<WallHit> wall(Point from, float y, Point dir, float reach) const = 0;
    // A building over `p` higher than `above`.
    virtual bool roofOver(Point p, float above) const = 0;
    // Whether a part cars hit may stand where the plan put it. The Web has no surveyed carriageway, kerb
    // cuts or 歩道 to ask, so it is always true there; the City's keeps the foot off them (ChainSpots.cpp).
    virtual bool fits(const Part&) const { return true; }
    // Whether a sign's face or panel reaches into a building. The Web asks one ray along the face's
    // middle (poleAt's `behind`), which misses a building's corner beside it; the City's overlaps the
    // part's rectangle with the buildings' drawn roofs.
    virtual bool inBuilding(const Part&) const { return false; }
    // Whether a part cars hit stands at a crossing's head: within its stripes' reach plus MOUTH_SIDE_M, in
    // its 渡り口 (Kerbs, MOUTH_REACH_M behind the kerb) with POST_FOOT_M to spare, or where its waiting
    // pedestrians walk (the 電柱's Crosswalk and walkLegs clearance, UtilityPoles.cpp).
    // Asked of the Mac's own places alone (ChainSpots.cpp AWAY_MOST): the Web's sign keeps off neither.
    virtual bool atCrossing(const Part&) const { return false; }
};
struct Plan {
    Built built = Built::none;
    Skip skip = Skip::none;
    vector<Part> parts;
    // From what stands towards its street (unit): where the checks and the street audit look from.
    Point toward;
    Guard guard = Guard::none;
};
// The art's light at night for a ground colour: a white ground lit full drowns its lettering.
float artGlow(unsigned ground);
// What stands at a place (chainSpotsPlan.ts planSpot); `outline` in the local frame, empty for none.
Plan planSpot(const Brand& brand, Point o, const Ring& outline, const Probe& probe);
// The streets a station may face, best first (stationStreets).
vector<Near> stationStreets(Point o, const Ring& outline, const Near& nearest, const Probe& probe);
// A station's canopy laid along its street (CanopyRect): middle, along-street unit, length and depth.
struct CanopyRect {
    Point p, t;
    float length = 0, depth = 0;
};
std::optional<CanopyRect> canopyRect(Point o, const Ring& outline, const Near& s);
vector<Part> poleParts(const Brand& brand, Point p, float g, Point t, Kind kind);
vector<Part> canopyParts(const Brand& brand, const CanopyRect& r, float g);

// A place round the City's centre and what stands there.
struct Spot {
    // Its row of chainspots.json (Catalog::chainSites) and its chain.
    int site = -1, chain = -1;
    Point p;
    Built built = Built::none;
    Skip skip = Skip::none;
    vector<Part> parts;
    Point toward;
    Kind kind = Kind::conv;
    Guard guard = Guard::none;
};
// The places are judged within this of the City's centre (m). Why not the Web's drawing reach plus the
// City's move (700 + 330 m), as the plan first had it: the buildings round the centre come from its
// nearest 24 PLATEAU files (Stream.cpp) and the 電柱 and the kerbside stop at furnitureRadius too, so a
// store judged farther out would find no wall, stand a pole sign instead, and move to its wall when the
// City is built again nearer. Even so only the inner 470 m holds still: a City rebuilt 240 m off kept
// every place within 470 m of both centres alike and changed 2 beyond (a front's width, a front to
// no-room), as the 電柱 do past the inner road tiles and the nearest buildings (knowledge/chain-spots.md).
// Drawn to DRAW_REACH_pc from the camera like the Web's.
inline constexpr float PLAN_RADIUS = furnitureRadius;

Chains readChains(const fs::path& file);
// The rows of chainspots.json whose chain is known and whose outline is whole; the others are logged
// (chain_spot_skipped) and left out. None when the file is missing or broken.
vector<Site> readSites(const fs::path& file, const Chains& chains);
// Judges every site within `radius` of the City's centre, stands the solid parts' walls and keeps the
// result in city.chainSpots; logs chain_spots_placed. Offline (no survey: no buildings, no ground) it
// judges none, as the Web edition waits for the buildings' colliders.
void place(City& city, const Catalog& catalog, float radius = PLAN_RADIUS);
// The same over the given sites and chains, whether or not the City is online (the checks' Cities).
void place(City& city, const vector<Site>& sites, const Chains& chains, float radius);
const char* name(Built built);
const char* name(Skip skip);
const char* name(Kind kind);
const char* name(Guard guard);

// A chain's page of the image array (Assets.cpp): its band over its strip, each squeezed to half its
// width, over its pole face and its panel side by side. Why not the sheet as it is, with the Web's UVs:
// a layer is 512 px square, which would leave the 1024 px band 256 px wide and every chain's cells in
// one layer, the next chain's colours bleeding in at the far mip levels.
inline constexpr int pageSide = 512;
Rect pageRect(Cell cell);
Picture page(const Picture& sheet, const Sheet& layout, int row);
// A cell's texture coordinates on its page (u0, v0 at the top left, u1, v1 at the bottom right), the
// Web's UV_INSET texels in.
std::array<float, 4> cellUv(Cell cell);
} // namespace chain
} // namespace tokyo
