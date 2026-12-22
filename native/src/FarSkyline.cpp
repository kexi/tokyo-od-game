#include "FarSkyline.hpp"
#include "FacadeRules.hpp"

namespace tokyo::far {
namespace {
namespace rule = rules::far;
// A model's address (buildings.ts isRenderable): content that is not another tileset.
bool renderable(const Json& tile) {
    const auto uri = tileset::link(tile);
    return !uri.empty() && !uri.ends_with(".json");
}
float errorOf(const Json& tile) {
    return tile.value("geometricError", 0.f);
}
// A tile's refinement, its own or else its parent's (TilesRendererBase.js preprocessNode).
bool refinesAdd(const Json& tile, bool parentAdds) {
    const auto own = tile.value("refine", "");
    return own.empty() ? parentAdds : own == "ADD";
}
} // namespace

void pruneTree(Json& tile, float minError, float firstMinError, bool hasContentAbove) {
    if (!tile.contains("children") || !tile.at("children").is_array() || tile.at("children").empty())
        return;
    auto& children = tile.at("children");
    const bool hasContent = renderable(tile);
    if (hasContent) {
        const bool hasFiner = std::any_of(children.begin(), children.end(),
                                          [&](const Json& c) { return errorOf(c) < minError; });
        if (hasFiner) {
            children = Json::array();
            return;
        }
    } else {
        const float least = hasContentAbove ? minError : firstMinError;
        Json kept = Json::array();
        for (auto& c : children) {
            const bool coarse = !renderable(c) || errorOf(c) >= least;
            if (coarse)
                kept.push_back(std::move(c));
        }
        children = std::move(kept);
    }
    for (auto& c : children)
        pruneTree(c, minError, firstMinError, hasContentAbove || hasContent);
}

float screenError(float geometricError, float distance) {
    const float perMetre = 2 * std::tan(screenFov * .5f * pi / 180) / screenRows;
    return geometricError / (std::max(distance, 1.f) * perMetre);
}

namespace {
// `conditional` is the error of the nearest ancestor the walk may stop at (traverseFunctions.js
// resetFrameState's nearestConditionalParent): a tile at least as coarse as it, or one pointing at
// another tileset, may not be stopped at, is passed through whatever its screen error, and is not drawn
// where the walk ends on it. Why not refine the parent instead, as the Mac once did: that read a ward
// 13 km off one level finer than the Web and drew the as-coarse leaves the Web never draws.
void walk(const Json& node, const string& base, Point centre, const tileset::Transform& parent,
          const Ancestry& above, vector<SkylineFile>& out, int depth) {
    const float gap = tileset::gapToTile(node, centre);
    const bool beyond = gap > rule::SKYLINE_RADIUS || depth > 32;
    if (beyond)
        return;
    const float error = errorOf(node);
    // markUsedTiles: under an ADD parent a tile is left, with all under it, where the parent's error at
    // the tile's place already meets the target. A ward's root answers to its pointer (500 m) this way,
    // so at 1,080 rows no ward whose root lies past some 12.7 km is drawn, as on the Web.
    const bool parentSuffices =
        above.parentAdds && error > 0 && screenError(above.parentError, gap) <= rule::SKYLINE_ERROR_TARGET;
    if (parentSuffices)
        return;
    const auto transform = tileset::combined(parent, node);
    const auto& children = arrayOf(node, "children");
    const auto uri = tileset::link(node);
    const bool model = renderable(node);
    const bool pointer = !uri.empty() && !model;
    const bool unconditional = pointer || above.conditional <= error;
    // canTraverse: an empty group stops under the target as a model does, and so draws nothing.
    const bool traverses = unconditional || screenError(error, gap) > rule::SKYLINE_ERROR_TARGET;
    const bool leaf = !traverses || children.empty();
    const bool additive = refinesAdd(node, above.parentAdds);
    const bool drawn = model && (additive || (leaf && !unconditional));
    if (drawn)
        out.push_back({uri.starts_with("https://") ? uri : base + uri, transform, error, gap});
    if (leaf)
        return;
    const Ancestry below{unconditional ? above.conditional : error, additive, error};
    for (const auto& child : children)
        walk(child, base, centre, transform, below, out, depth + 1);
}
} // namespace
void coarseFiles(const Json& root, const string& base, Point centre, vector<SkylineFile>& out,
                 const Ancestry& above) {
    walk(root, base, centre, tileset::identity, above, out, 0);
}

size_t SkylineTile::bytes() const {
    return vertices.size() * sizeof(SkylineVertex) + indices.size() * sizeof(uint32_t) +
           buildings.size() * sizeof(SkylineBuilding) + url.size();
}

namespace {
using Corner = std::array<float, 3>;
// A face's unit normal, or none for a sliver.
std::optional<Corner> normalOf(const std::array<Corner, 3>& v) {
    const Corner e1{v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]},
        e2{v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]};
    Corner n{e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]};
    const float size = std::sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    if (size < 1e-6f)
        return std::nullopt;
    for (auto& c : n)
        c /= size;
    return n;
}
// A roof's edge by its two ends to the centimetre, either way round.
using EdgeKey = std::array<int64_t, 4>;
EdgeKey edgeKey(Point a, Point b) {
    const auto at = [](float v) { return int64_t(std::llround(double(v) * 100)); };
    std::array<int64_t, 2> u{at(a.x), at(a.z)}, w{at(b.x), at(b.z)};
    if (w < u)
        std::swap(u, w);
    return {u[0], u[1], w[0], w[1]};
}
struct RoofEdge {
    Point a, b;
    float ya, yb;
    Point inside; // the middle of the roof triangle it bounds
    int count = 0;
};
} // namespace

SkylineTile skylineTile(string url, const vector<Building>& buildings,
                        const std::function<bool(Point)>& cut) {
    SkylineTile tile;
    tile.url = std::move(url);
    // The town's roof colour, sRGB as the city's vertex colours.
    constexpr auto channel = [](int shift) { return float((district::roofColour >> shift) & 255) / 255; };
    constexpr std::array<float, 3> roof{channel(16), channel(8), channel(0)};
    for (const auto& b : buildings) {
        const Point p = b.box.center();
        const bool lost = b.faces.empty() || b.top <= b.bottom || b.open || (cut && cut(p));
        if (lost)
            continue;
        const auto face = district::facade(b);
        const uint32_t seed = seedAt(p);
        const auto tone = district::wallTone(seed);
        const float code = float(face.use) + (face.shopFront ? .5f : 0.f);
        SkylineBuilding out{b.box, uint32_t(tile.indices.size()), 0};
        const auto emit = [&](const std::array<Corner, 3>& v, Corner n, bool isRoof) {
            const auto first = uint32_t(tile.vertices.size());
            const auto& colour = isRoof ? roof : tone;
            for (const auto& q : v)
                tile.vertices.push_back({q[0], q[1], q[2], n[0], n[1], n[2], colour[0], colour[1], colour[2],
                                         float(face.style), (q[1] - b.bottom) / face.storeyM,
                                         isRoof ? -1.f : code});
            tile.indices.insert(tile.indices.end(), {first, first + 1, first + 2});
        };
        std::map<EdgeKey, RoofEdge> outline;
        vector<std::pair<std::array<Corner, 3>, Corner>> walls;
        for (const auto& tri : b.faces) {
            std::array<Corner, 3> v{};
            for (size_t i = 0; i < 3; ++i)
                v[i] = {tri.p[i].x, tri.y[i], tri.p[i].z};
            auto n = normalOf(v);
            if (!n)
                continue;
            // As the city's walls: a roof faces up, a wall out of the building's middle.
            const bool isRoof = std::abs((*n)[1]) > district::roofSlope;
            const Point outward{v[0][0] - p.x, v[0][2] - p.z};
            const bool flips = isRoof ? (*n)[1] < 0 : (*n)[0] * outward.x + (*n)[2] * outward.z < 0;
            if (flips)
                for (auto& c : *n)
                    c = -c;
            if (!isRoof) {
                walls.emplace_back(v, *n);
                continue;
            }
            // A floor at the foot (the city's own buildings keep one for the open ones) is never seen from
            // afar, and in the outline its edges would pair with the roof's and leave no wall standing.
            const bool floor = std::max({tri.y[0], tri.y[1], tri.y[2]}) <= b.bottom + .5f;
            if (floor)
                continue;
            emit(v, *n, true);
            const Point middle = (tri.p[0] + tri.p[1] + tri.p[2]) / 3;
            for (size_t i = 0; i < 3; ++i) {
                const size_t j = (i + 1) % 3;
                auto& edge = outline[edgeKey(tri.p[i], tri.p[j])];
                edge = {tri.p[i], tri.p[j], tri.y[i], tri.y[j], middle, edge.count + 1};
            }
        }
        // The coarse levels' meshes lack walls (東京都庁舎's coarse copy is its roof and two of its four
        // sides): LOD1 is the footprint raised to one height, so the walls stand on the roof's outline,
        // the edges no two of its triangles share. Why not the walls as given, as the Web draws them: from
        // the missing side a tower showed its roof and the inside of its far walls, in shards.
        const bool hasRoof = !outline.empty();
        if (!hasRoof)
            for (const auto& [v, n] : walls)
                emit(v, n, false);
        for (const auto& [key, edge] : outline) {
            const bool inner = edge.count != 1;
            const Point along = edge.b - edge.a;
            if (inner || length(along) < .05f)
                continue;
            Point side = unit(left(along));
            if (dot(side, edge.inside - edge.a) > 0)
                side = -side;
            const Corner n{side.x, 0, side.z};
            const Corner a0{edge.a.x, b.bottom, edge.a.z}, b0{edge.b.x, b.bottom, edge.b.z},
                a1{edge.a.x, edge.ya, edge.a.z}, b1{edge.b.x, edge.yb, edge.b.z};
            emit({a0, b0, b1}, n, false);
            emit({a0, b1, a1}, n, false);
        }
        out.count = uint32_t(tile.indices.size()) - out.first;
        if (out.count)
            tile.buildings.push_back(out);
    }
    return tile;
}

size_t FarSkyline::buildings() const {
    size_t n = 0;
    for (const auto& t : tiles)
        n += t->buildings.size();
    return n;
}
size_t FarSkyline::vertices() const {
    size_t n = 0;
    for (const auto& t : tiles)
        n += t->vertices.size();
    return n;
}
size_t FarSkyline::triangles() const {
    size_t n = 0;
    for (const auto& t : tiles)
        n += t->indices.size() / 3;
    return n;
}
size_t FarSkyline::bytes() const {
    size_t n = 0;
    for (const auto& t : tiles)
        n += t->bytes();
    return n;
}

std::shared_ptr<const SkylineTile> SkylineCache::find(const string& url) {
    const std::lock_guard guard(mutex);
    const auto it = items.find(url);
    if (it == items.end())
        return nullptr;
    it->second.age = ++age;
    return it->second.tile;
}
void SkylineCache::put(std::shared_ptr<const SkylineTile> tile) {
    const std::lock_guard guard(mutex);
    const auto size = tile->bytes();
    auto [it, added] = items.try_emplace(tile->url, Entry{tile, ++age});
    if (!added) {
        held -= it->second.tile->bytes();
        it->second = {std::move(tile), age};
    }
    held += size;
    // The one just put stays even alone over the limit: it is about to be drawn.
    while (held > limit && items.size() > 1) {
        auto old = std::min_element(items.begin(), items.end(),
                                    [](const auto& a, const auto& b) { return a.second.age < b.second.age; });
        held -= old->second.tile->bytes();
        items.erase(old);
    }
}
size_t SkylineCache::bytes() const {
    const std::lock_guard guard(mutex);
    return held;
}
size_t SkylineCache::size() const {
    const std::lock_guard guard(mutex);
    return items.size();
}

SkylinePlan planSkyline(Point centre, const vector<string>& roots, const TreeOf& tree, float joinedError,
                        bool joinedAdds) {
    SkylinePlan plan;
    struct Ward {
        float gap;
        string url;
        Ancestry above;
        bool pointerSuffices; // its pointer meets the target at the pointer's place: its root draws nothing
    };
    vector<Ward> wards;
    for (const auto& url : roots) {
        const auto root = tree(url);
        if (!root) {
            ++plan.rootsMissing;
            continue;
        }
        // The pointers to the municipalities' tilesets are passed through, so a ward's root answers to the
        // prefecture's root, or past it to the joined root where the prefecture's is as coarse (both 50 km).
        const auto& top = root->at("root");
        const float own = errorOf(top);
        const float conditional = joinedError <= own ? joinedError : own;
        // The pointer to a prefecture's tileset inherits the joined root's refinement, its root the
        // pointer's.
        const bool prefectureAdds = refinesAdd(top, joinedAdds);
        for (const auto& ward : arrayOf(top, "children")) {
            const auto path = tileset::link(ward);
            const float gap = tileset::gapToTile(ward, centre);
            const float pointerError = errorOf(ward);
            // As walk's parentSuffices for the pointer itself under the prefecture's root (50 km: never).
            const bool rootSuffices =
                prefectureAdds && pointerError > 0 && screenError(own, gap) <= rule::SKYLINE_ERROR_TARGET;
            const bool within = path.ends_with(".json") && gap <= rule::SKYLINE_RADIUS && !rootSuffices;
            const bool pointerAdds = refinesAdd(ward, prefectureAdds);
            const bool pointerSuffices =
                pointerAdds && screenError(pointerError, gap) <= rule::SKYLINE_ERROR_TARGET;
            if (within)
                wards.push_back({gap, path, {conditional, pointerAdds, pointerError}, pointerSuffices});
        }
    }
    std::sort(wards.begin(), wards.end(),
              [](const Ward& a, const Ward& b) { return std::tie(a.gap, a.url) < std::tie(b.gap, b.url); });
    plan.wards = int(wards.size());
    for (const auto& ward : wards) {
        // Still asked for where its pointer suffices, as the Web's TilesRenderer reads a used pointer's
        // tileset before it leaves the root (markUsedTiles). Why not count it missing there: walk leaves the
        // root, and all under it, where the pointer's error meets the target (its parentSuffices, taken at
        // the pointer's place as the root's is not known), so a recording without it draws the same.
        const auto root = tree(ward.url);
        if (!root) {
            plan.wardsMissing += ward.pointerSuffices ? 0 : 1;
            continue;
        }
        const auto base = ward.url.substr(0, ward.url.rfind('/') + 1);
        coarseFiles(root->at("root"), base, centre, plan.files, ward.above);
    }
    std::stable_sort(plan.files.begin(), plan.files.end(), [](const SkylineFile& a, const SkylineFile& b) {
        return std::tie(a.distance, a.url) < std::tie(b.distance, b.url);
    });
    return plan;
}

vector<uint32_t> shownIndices(const FarSkyline& skyline, const std::function<bool(Point)>& nearCovers) {
    vector<uint32_t> out;
    uint32_t base = 0;
    for (const auto& tile : skyline.tiles) {
        for (const auto& b : tile->buildings) {
            const bool covered = nearCovers && nearCovers(b.box.center());
            if (covered)
                continue;
            for (uint32_t i = b.first; i < b.first + b.count; ++i)
                out.push_back(base + tile->indices[i]);
        }
        base += uint32_t(tile->vertices.size());
    }
    return out;
}

Building patternTower(Point centre, int i, std::optional<Point> at) {
    const float away = 3000 + 500 * float(i), across = 260 * float(i % 3 - 1);
    // North-west: −x is west, −z north.
    const Point own = centre + Point{-away * .7f - across * .7f, -away * .7f + across * .7f};
    const Point p = at.value_or(own);
    const float half = 22 + 6 * float(i % 4), height = 120 + 300 * random01(uint32_t(i) * 977u + 5u);
    // patternGround's hills under it.
    const float foot = 6 + 5 * std::sin((own - centre).x / 1700) * std::cos((own - centre).z / 2300);
    Building b;
    b.bottom = foot;
    b.top = foot + height;
    b.record.seed = uint32_t(i) * 7919u + 13u;
    b.record.storeys = uint8_t(std::min(height / 4, 250.f));
    const std::array<Point, 4> c{p + Point{-half, -half}, p + Point{half, -half}, p + Point{half, half},
                                 p + Point{-half, half}};
    for (auto q : c)
        b.box.add(q);
    for (size_t k = 0; k < 4; ++k) {
        const auto a = c[k], d = c[(k + 1) % 4];
        b.faces.push_back({{a, d, d}, {b.bottom, b.bottom, b.top}});
        b.faces.push_back({{a, d, a}, {b.bottom, b.top, b.top}});
        b.walls.emplace_back(a, d);
    }
    b.faces.push_back({{c[0], c[1], c[2]}, {b.top, b.top, b.top}});
    b.faces.push_back({{c[0], c[2], c[3]}, {b.top, b.top, b.top}});
    return b;
}
std::shared_ptr<const FarSkyline> skylineOf(Point centre, const vector<Building>& buildings) {
    auto skyline = std::make_shared<FarSkyline>();
    skyline->centre = centre;
    skyline->tiles.push_back(std::make_shared<SkylineTile>(skylineTile("pattern", buildings, nullptr)));
    return skyline;
}
std::shared_ptr<const FarSkyline> patternSkyline(Point centre) {
    constexpr int count = 9;
    vector<Building> towers;
    towers.reserve(count);
    for (int i = 0; i < count; ++i)
        towers.push_back(patternTower(centre, i));
    return skylineOf(centre, towers);
}
} // namespace tokyo::far
