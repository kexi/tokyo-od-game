#pragma once
#include "City.hpp"
#include "FarGround.hpp"
#include "FarLightRules.hpp"
#include "Tileset.hpp"
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>

// The far skyline (buildings.ts's second TilesRenderer): the same PLATEAU LOD1 tileset as the town's, read
// only to its coarse levels (each municipality's largest buildings) out to SKYLINE_RADIUS, as walls and
// roofs without colliders or shadows, under the simplified façade (facade.ts farFacadeMaterial: Drive.metal
// farFacade). Without the GPU: what is fetched, kept and drawn.
namespace tokyo::far {
// pruneTree (buildings.ts): keeps a tileset's tree, in place, to its coarse levels. A tile with content
// stops as soon as a child is finer than `minError`; a tile without (a group) drops children with content
// finer than `minError`, or than `firstMinError` for the first content under it.
void pruneTree(Json& tile, float minError = rules::far::SKYLINE_MIN_ERROR,
               float firstMinError = rules::far::SKYLINE_FIRST_MIN_ERROR, bool hasContentAbove = false);

// The frame the Mac refines the coarse levels for: 1080 rows at the camera's default 56° (Camera::fov).
// Why not the frame's own as the Web's (TilesRenderer, every frame): the Mac picks the tiles once a fetch,
// off the render thread, and draws them from every view till the next.
inline constexpr float screenRows = 1080, screenFov = cameraFov;
// A tile's error in pixels of that frame at a distance (m): TilesRenderer's geometricError / (distance ·
// 2 tan(fov / 2) / rows).
float screenError(float geometricError, float distance);

struct SkylineFile {
    string url;
    tileset::Transform matrix = tileset::identity;
    float error = 0, distance = 0;
};
// What a tile's ancestors hand the walk (traverseFunctions.js): the error of the nearest one it may stop at,
// and whether its parent refines by ADD, with that parent's error.
struct Ancestry {
    float conditional = std::numeric_limits<float>::infinity();
    bool parentAdds = false;
    float parentError = 0;
};
// Walks a (pruned) municipality's tileset from its root as TilesRenderer would round `centre`: a tile whose
// region lies beyond SKYLINE_RADIUS is left, and so is one under an ADD parent whose error there already
// meets SKYLINE_ERROR_TARGET; one is refined while its screen error passes the target, and passed through
// whatever its error where it is at least as coarse as `conditional` (unconditionallyRefine: 港区's root and
// one child share 453.677 m); the content where the walk stops is kept, but for a passed-through tile's,
// and an ADD tile's on the way down.
void coarseFiles(const Json& root, const string& base, Point centre, vector<SkylineFile>& out,
                 const Ancestry& above = {});

// FarFacadeVertex in Drive.metal, field for field. `layer` is the façade style's (district::textures) until
// the renderer puts its atlas layer there; `storey` counts the façade's storeys from the building's foot;
// `code` is the use (district::Use) plus .5 on a shop front, −1 on a roof.
struct SkylineVertex {
    float x, y, z, nx, ny, nz, r, g, b, layer, storey, code;
};
static_assert(sizeof(SkylineVertex) == 48);
// A building's indices in its tile's list, and its box.
struct SkylineBuilding {
    Box box;
    uint32_t first = 0, count = 0;
};
struct SkylineTile {
    string url;
    vector<SkylineVertex> vertices;
    vector<uint32_t> indices;
    vector<SkylineBuilding> buildings;
    size_t bytes() const;
};
// The walls and roofs of a tile's buildings, coloured as the city colours them (Geometry.cpp building);
// a building where `cut` says (a landmark's site) is left out, as the town leaves it.
SkylineTile skylineTile(string url, const vector<Building>& buildings, const std::function<bool(Point)>& cut);

struct FarSkyline {
    // Where it was gathered round, its tiles nearest first, and those chosen that could not be had.
    Point centre;
    vector<std::shared_ptr<const SkylineTile>> tiles;
    int skipped = 0;
    // As the far ground's ring (FarGround::STAY_M): fetched again a kilometre on.
    static constexpr float STAY_M = FarGround::STAY_M;
    bool serves(Point p) const { return distance(p, centre) <= STAY_M; }
    size_t buildings() const;
    size_t vertices() const;
    size_t triangles() const;
    size_t bytes() const;
};

// The tiles kept between fetches, least recently used out first past `limit` bytes (buildings.ts
// FAR_CACHE's maxBytes). A tile a skyline still holds lives on with it.
class SkylineCache {
  public:
    explicit SkylineCache(size_t limit = size_t(rules::far::SKYLINE_CACHE_MB) * 1024 * 1024) : limit(limit) {}
    std::shared_ptr<const SkylineTile> find(const string& url);
    void put(std::shared_ptr<const SkylineTile> tile);
    size_t bytes() const;
    size_t size() const;

  private:
    struct Entry {
        std::shared_ptr<const SkylineTile> tile;
        uint64_t age;
    };
    mutable std::mutex mutex;
    std::map<string, Entry> items;
    size_t limit, held = 0;
    uint64_t age = 0;
};

// A tileset's tree, pruned, or null where it is not to be had (a recording without it, a failure).
using TreeOf = std::function<std::shared_ptr<const Json>(const string& url)>;
struct SkylinePlan {
    vector<SkylineFile> files;
    // The municipalities within reach, and those of them not to be had that would draw: one whose pointer
    // already meets the screen error where it lies (its root left under the ADD pointer) is not counted.
    int wards = 0, wardsMissing = 0, rootsMissing = 0;
};
// The coarse tiles round `centre`: each root's (prefecture's) municipalities within SKYLINE_RADIUS, nearest
// first, walked by coarseFiles; their files nearest first. `joinedError` and `joinedAdds` are the geometric
// error and refinement of the root joining the prefectures (data/plateau/tileset.json), the walk's first
// ancestor it may stop at.
SkylinePlan planSkyline(Point centre, const vector<string>& roots, const TreeOf& tree, float joinedError,
                        bool joinedAdds);

// The indices a scene draws: of every building but those the city stands one of its own on (that near copy
// wins, with its windows and its cuts under the decks), into the skyline's vertices laid tile after tile.
vector<uint32_t> shownIndices(const FarSkyline& skyline, const std::function<bool(Point)>& nearCovers);

// A made-up skyline for the renderers' checks, which run without the network: towers 3 to 7 km north-west
// of `centre` (away from patternGround's bay), 120 to 420 m tall, offices and homes, on its hills.
std::shared_ptr<const FarSkyline> patternSkyline(Point centre);
// The made-up skyline's tower `i` (0 to 8), on its own place or standing at `at` instead, its shape, record
// and the hills' height under its own place kept: the checks draw it as the city's own building as well.
Building patternTower(Point centre, int i, std::optional<Point> at = std::nullopt);
// A skyline of the given buildings as one tile (as patternSkyline's), round `centre`.
std::shared_ptr<const FarSkyline> skylineOf(Point centre, const vector<Building>& buildings);
} // namespace tokyo::far
