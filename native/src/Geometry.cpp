#include "Geometry.hpp"
#include "EntranceRules.hpp"
#include "ExpresswayMesh.hpp"
#include "FacadeRules.hpp"
#include "GuideArt.hpp"
#include "Kerbs.hpp"
#include "KerbsideRules.hpp"
#include "OrbisRules.hpp"
#include "PolePosters.hpp"
#include "RoadPaint.hpp"
#include "Sky.hpp"
#include "WebRoads.hpp"
#include <atomic>
#include <earcut.hpp>
#include <unordered_map>
#include <unordered_set>

namespace tokyo {
namespace {
constexpr F3 up{0, 1, 0};
F3 normalOf(F3 a, F3 b, F3 c, F3 n) {
    if (simd_length_squared(n) > 0)
        return n;
    const F3 cross = simd_cross(b - a, c - a);
    return simd_length_squared(cross) < 1e-12f ? up : simd_normalize(cross);
}
bool facadeSurface(uint32_t kind) {
    return kind == Wall || kind == ShopWall || kind == ResidentialWall;
}
F2 coords(F3 p, uint32_t kind, F3 n) {
    if (facadeSurface(kind)) {
        const Point u = unit({n.z, -n.x});
        return {(p.x * u.x + p.z * u.z) / 12.8f, -p.y / 14.f};
    }
    // The city's ground (Terrain) is paved as the sidewalks are, under its aerial photo.
    const bool paved = kind == Pavement || kind == Terrain;
    const float spacing = kind == Asphalt ? 5.6f : (paved ? 3.8f : 8.f);
    return {p.x / spacing, p.z / spacing};
}
bool planar(uint32_t kind) {
    return kind == Asphalt || kind == Pavement || kind == Terrain || kind == Grass || kind == Roof ||
           kind == Water || facadeSurface(kind);
}
auto flattened(const vector<Ring>& rings) {
    vector<vector<std::array<float, 2>>> data;
    for (const auto& ring : rings) {
        auto& contour = data.emplace_back();
        for (auto p : ring)
            contour.push_back({p.x, p.z});
    }
    return mapbox::earcut<uint32_t>(data);
}
bool emitGroundCuts(Mesh& mesh, const City& city, Point a, Point b, Point c,
                    const std::function<float(Point)>& y, F4 color, uint32_t kind, uint32_t texture,
                    bool cutWater = false) {
    vector<Ring> visible;
    const bool cut = city.clipGround({a, b, c}, visible);
    if (cut && visible.empty())
        return true;
    const bool wet = cutWater && city.water.clip({a, b, c}, visible);
    if (!cut && !wet)
        return false;
    if (visible.empty())
        return true;
    const float base = y(a), deltaB = y(b) - base, deltaC = y(c) - base;
    const float area = cross(b - a, c - a);
    auto pos = [&](Point p) {
        if (!wet || std::abs(area) < .00001f)
            return xyz(p, y(p));
        const float h = base + (deltaB * cross(p - a, c - a) + deltaC * cross(b - a, p - a)) / area;
        return xyz(p, h);
    };
    for (const auto& ring : visible)
        for (size_t i = 2; i < ring.size(); ++i)
            mesh.tri(pos(ring[0]), pos(ring[i - 1]), pos(ring[i]), color, kind, up, texture);
    return true;
}
bool cutPavement(Mesh& mesh, const City& city, Point a, Point b, Point c, F4 color, int texture) {
    const auto area = cross(b - a, c - a);
    const bool degenerate = std::abs(area) < .00001f;
    if (degenerate)
        return false;
    const auto pieces = city.kerbs.split({a, b, c});
    if (pieces.empty())
        return false;
    const float base = city.surfaceHeight(a), db = city.surfaceHeight(b) - base,
                dc = city.surfaceHeight(c) - base;
    // Re-sampling the DEM on just one side of a shared edge can leave a crack.
    const auto elevation = [&](Point p) {
        const float terrain = base + (db * cross(p - a, c - a) + dc * cross(b - a, p - a)) / area;
        return terrain + Kerbs::roadLift + city.kerbs.height(p);
    };
    const auto vertex = [&](Point p) { return xyz(p, elevation(p)); };
    for (const auto& face : pieces) {
        for (size_t i = 2; i < face.size(); ++i) {
            const auto p = face[0], q = face[i - 1], r = face[i];
            const bool clipped =
                city.openCuts && emitGroundCuts(mesh, city, p, q, r, elevation, color, Pavement, texture);
            if (!clipped)
                mesh.tri(vertex(p), vertex(q), vertex(r), color, Pavement, up, texture);
        }
    }
    return true;
}
void polygon(Mesh& mesh, const vector<Ring>& rings, const std::function<float(Point)>& y, F4 tint,
             uint32_t kind, int texture = 0, const City* clip = nullptr) {
    if (rings.empty() || rings.front().size() < 3)
        return;
    const auto triangles = flattened(rings);
    const auto start = uint32_t(mesh.vertices.size());
    auto add = [&](Point p) {
        const auto v = xyz(p, y(p));
        mesh.vertices.push_back({v, up, tint, coords(v, kind, up), kind, uint32_t(texture)});
    };
    for (const auto& ring : rings)
        for (auto p : ring)
            add(p);
    const auto point = [&](uint32_t i) {
        const auto v = mesh.vertices[i].p;
        return Point{v.x, v.z};
    };
    const auto emit = [&](uint32_t a, uint32_t b, uint32_t c) {
        const bool cut =
            kind == Pavement && clip && cutPavement(mesh, *clip, point(a), point(b), point(c), tint, texture);
        if (cut)
            return;
        const bool clipped = clip && emitGroundCuts(mesh, *clip, point(a), point(b), point(c), y, tint, kind,
                                                    texture, kind == Asphalt);
        if (!clipped)
            mesh.indices.insert(mesh.indices.end(), {a, b, c});
    };
    // A single survey triangle can span both levels of a hillside. Only
    // the shared edge may decide whether to sample it, or a crack opens.
    std::unordered_map<uint64_t, uint32_t> centres;
    const auto priority = [&](Point p, Point q) {
        const auto mid = (p + q) * .5f;
        float limit = 2.5f + .034f * distance(mid, clip->center);
        for (const auto pole : clip->street.signalIslands)
            limit = std::min(limit, .85f + .16f * distance(mid, pole));
        return squared(p - q) / (limit * limit);
    };
    const auto refine = [&](auto&& self, uint32_t a, uint32_t b, uint32_t c) -> void {
        const auto pa = point(a), pb = point(b), pc = point(c);
        const float ab = priority(pa, pb), bc = priority(pb, pc), ca = priority(pc, pa);
        const float longest = std::max({ab, bc, ca});
        if (longest <= 1.f)
            return emit(a, b, c);
        const auto split = [&](uint32_t u, uint32_t v, uint32_t opposite) {
            const auto mid = (point(u) + point(v)) * .5f;
            const auto key = packedKey(int(std::min(u, v)), int(std::max(u, v)));
            const auto [it, fresh] = centres.try_emplace(key, uint32_t(mesh.vertices.size()));
            if (fresh)
                add(mid);
            const auto m = it->second;
            self(self, u, m, opposite);
            self(self, m, v, opposite);
        };
        if (ab == longest)
            return split(a, b, c);
        if (bc == longest)
            return split(b, c, a);
        split(c, a, b);
    };
    for (size_t k = 0; k < triangles.size(); k += 3) {
        const auto a = start + triangles[k], b = start + triangles[k + 1], c = start + triangles[k + 2];
        if (clip && kind == Asphalt)
            refine(refine, a, b, c);
        else
            emit(a, b, c);
    }
}
void disc(Mesh& mesh, const City& city, Point center, float y, float radius, int sides, F4 tint,
          uint32_t kind, int texture) {
    const auto p = xyz(center, y);
    const bool open = city.openCuts && city.nearCut(center, radius);
    for (int i = 0; i < sides; i++) {
        const auto a = center + heading(2 * pi * i / sides) * radius;
        const auto b = center + heading(2 * pi * (i + 1) / sides) * radius;
        if (open && emitGroundCuts(mesh, city, center, a, b, [=](Point) { return y; }, tint, kind, texture))
            continue;
        mesh.tri(p, xyz(a, y), xyz(b, y), tint, kind, up, texture);
    }
}
} // namespace

void Mesh::tri(F3 a, F3 b, F3 c, F4 tint, uint32_t kind, F3 normal, uint32_t texture) {
    const uint32_t i = uint32_t(vertices.size());
    normal = normalOf(a, b, c, normal);
    for (auto p : {a, b, c})
        vertices.push_back({p, normal, tint, coords(p, kind, normal), kind, texture});
    indices.insert(indices.end(), {i, i + 1, i + 2});
}
void Mesh::quad(F3 a, F3 b, F3 c, F3 d, F4 tint, uint32_t kind, F3 normal, uint32_t texture, F2 uvScale) {
    const uint32_t i = uint32_t(vertices.size());
    normal = normalOf(a, b, c, normal);
    const F2 coord[] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
    int j = 0;
    for (auto p : {a, b, c, d}) {
        const F2 uv = planar(kind) ? coords(p, kind, normal) : (coord[j] * uvScale);
        vertices.push_back({p, normal, tint, uv, kind, texture});
        ++j;
    }
    indices.insert(indices.end(), {i, i + 1, i + 2, i + 2, i + 3, i});
}
void Mesh::box(F3 base, Point forward, float w, float h, float len, F4 tint, uint32_t kind) {
    const auto f = xyz(forward), l = xyz(left(forward)), dy = up * h;
    const F3 a = base + f * (len * .5f) + l * (w * .5f), b = a - l * w, c = b - f * len, d = c + l * w;
    quad(a, b, b + dy, a + dy, tint, kind, f);
    quad(b, c, c + dy, b + dy, tint, kind, -l);
    quad(c, d, d + dy, c + dy, tint, kind, -f);
    quad(d, a, a + dy, d + dy, tint, kind, l);
    quad(a + dy, b + dy, c + dy, d + dy, tint, kind, up);
    quad(d, c, b, a, tint, kind, -up);
}
void Mesh::pole(F3 a, F3 b, float radius, F4 tint, uint32_t kind, int sides) {
    const auto axis = simd_normalize(b - a);
    const auto u = simd_normalize(simd_cross(axis, std::abs(axis.y) < .9f ? up : F3{1, 0, 0}));
    const auto v = simd_cross(axis, u);
    auto radial = [&](float n) {
        return (u * std::cos(n * 2 * pi / sides) + v * std::sin(n * 2 * pi / sides)) * radius;
    };
    for (int i = 0; i < sides; ++i) {
        auto x = radial(i), y = radial(i + 1);
        quad(a + x, a + y, b + y, b + x, tint, kind, simd_normalize(x + y));
    }
}
void Mesh::strip(Point a, Point b, float ya, float yb, float w, F4 tint, uint32_t type, uint32_t texture) {
    const auto l = left(unit(b - a)) * (w * .5f);
    quad(xyz(a + l, ya), xyz(a - l, ya), xyz(b - l, yb), xyz(b + l, yb), tint, type, up, texture);
}

void Mesh::wire(F3 a, F3 b, float radius, float sag, F4 tint, int pieces) {
    const auto base = uint32_t(vertices.size());
    const F3 d = b - a;
    for (int k = 0; k <= pieces; ++k) {
        const float t = float(k) / float(pieces);
        const F3 p = a + d * t - F3{0, 4 * sag * t * (1 - t), 0};
        // The chord plus the slope of the sag.
        const F3 tangent = simd_normalize(F3{d.x, d.y - 4 * sag * (1 - 2 * t), d.z});
        for (const float side : {-1.f, 1.f})
            vertices.push_back({p, tangent, tint, F2{side * radius, 0}, Wire, 0});
    }
    for (int k = 0; k < pieces; ++k) {
        const uint32_t i = base + uint32_t(k) * 2;
        indices.insert(indices.end(), {i, i + 1, i + 2, i + 1, i + 3, i + 2});
    }
}

namespace {
class Builder {
    Scene& scene;
    const City& city;
    const Catalog& catalog;
    const Materials& tex;
    std::map<std::tuple<int, int, int>, int> cells;
    static constexpr int surveyRange = 1350;
    // With the far ground round it, the city's own is drawn from however far a camera is sent: the far
    // ground leaves its place empty (NearGround). Without it, the haze hides it past this as before.
    const int terrainRange;
    int asphalt, paving;
    const Kerbs& kerbs;
    Mesh& cell(Point p, int range = 800) {
        const int x = int(std::floor(p.x / 144)), z = int(std::floor(p.z / 144));
        auto [it, added] = cells.try_emplace({x, z, range}, int(scene.chunks.size()));
        if (added)
            scene.chunks.push_back({{}, Point{x * 144.f + 72, z * 144.f + 72}, 170.f, float(range)});
        return scene.chunks[it->second].mesh;
    }
    void prop(const string& name, Mat m, Point p, float radius, float range, F4 tint = rgb(0xffffff),
              float from = 0) {
        // Why not `from` by position: Placement's members after `range` grow with other items (the
        // trees' season), and a brace list would hand `from` to whichever comes next.
        auto& placed = scene.props.emplace_back(
            Placement{.model = name, .object = {m, tint}, .p = p, .radius = radius, .range = range});
        placed.from = from;
    }
    // A planned sidewalk's back meets the land behind it (官民境界), not a carriageway: the paving
    // slopes down to the ground there instead of standing on a kerb.
    void backSlope(Mesh& mesh, Point a, Point b, Point inward) const {
        constexpr float reach = 1.2f;
        const auto top = [&](Point x) {
            return xyz(x, city.surfaceHeight(x) + Kerbs::roadLift + kerbs.height(x));
        };
        const auto low = [&](Point x) {
            const auto out = x - inward * reach;
            return xyz(out, fillHeight(out) - (city.survey.terrain.empty() ? .036f : .27f));
        };
        const auto v = top(a), w = top(b);
        const auto vo = low(a), wo = low(b);
        const auto normal = simd_normalize(simd_cross(wo - w, v - w));
        mesh.quad(w, v, vo, wo, rgb(0xb6b2a7), Pavement, normal.y < 0 ? -normal : normal, uint32_t(paving));
    }
    void kerbstones(Mesh& mesh, const Ring& ring) const {
        float along = 0;
        for (size_t i = 0; i < ring.size(); ++i) {
            const auto a = ring[i], b = ring[(i + 1) % ring.size()];
            const float len = distance(a, b);
            const float before = along;
            along += len;
            const auto mid = (a + b) * .5f;
            const bool far = distance(mid, city.center) > 705;
            if (len < .005f || city.nearCut(mid))
                continue;
            auto normal = left(unit(b - a));
            const bool plus = city.onSidewalk(mid + normal * .04f);
            const bool minus = city.onSidewalk(mid - normal * .04f);
            const bool shared = plus && minus;
            if (shared)
                continue;
            if (!plus)
                normal = -normal;
            if (city.sidewalkBack(a, b)) {
                backSlope(mesh, a, b, normal);
                continue;
            }
            const float ya = city.surfaceHeight(a), yb = city.surfaceHeight(b);
            auto draw = [&](Point p, Point q) {
                const float width = distance(p, q);
                if (width < .002f)
                    return;
                const auto height = [&](Point x) {
                    return mix(ya, yb, fraction(x, a, b)) + Kerbs::roadLift + kerbs.height(x);
                };
                const auto v = xyz(p, height(p)), w = xyz(q, height(q));
                const float u = (before + distance(a, p)) / rules::KERB_LENGTH;
                const F2 span{width / rules::KERB_LENGTH, 1};
                const auto first = mesh.vertices.size();
                mesh.quad(v, w, w - up * .42f, v - up * .42f, rgb(0xbebbb4), Kerbstone, -xyz(normal), 0,
                          span);
                if (!far) {
                    const auto inner = [&](Point x, F3 top) {
                        const auto y = x + normal * rules::KERB_WIDTH;
                        return xyz(y, top.y + kerbs.height(y) - kerbs.height(x));
                    };
                    const auto lift = up * rules::KERB_TOP_LIFT;
                    mesh.quad(v + lift, w + lift, inner(q, w) + lift, inner(p, v) + lift, rgb(0xccc9c0),
                              Kerbstone, up, 0, span);
                }
                for (size_t j = first; j < mesh.vertices.size(); ++j)
                    mesh.vertices[j].uv.x += u;
            };
            const auto parts = kerbs.split({a, b});
            if (parts.empty())
                draw(a, b);
            for (const auto& part : parts)
                draw(part.front(), part.back());
        }
    }
    void tactilePaving() {
        const auto tiles = kerbs.blocks(city);
        if (tiles.empty())
            return;
        RoadPaint surface;
        for (const auto& chunk : scene.chunks) {
            const bool local =
                chunk.range == surveyRange && distance(chunk.center, city.center) < 670 + chunk.radius;
            if (local)
                surface.add(chunk.mesh, Pavement);
        }
        for (const auto& tile : tiles) {
            const auto p = tile.center;
            const auto d = tile.outward * (rules::TACTILE_BLOCK * .5f);
            auto& mesh = cell(p, 205);
            const auto kind = tile.bars ? TactileBars : TactileDots;
            const bool placed = surface.stripe(mesh, p - d, p + d, rules::TACTILE_BLOCK, rgb(0xeac047),
                                               city.surfaceHeight(p), kind);
            if (placed)
                scene.tactile.push_back(tile);
        }
    }
    void waterways() {
        for (const auto& patch : city.water.patches) {
            const auto& [a, b, c] = patch.points;
            const float y = city.water.levels[patch.basin];
            // The colour's w is the basin's share of the tide, which Drive.metal's tidal() raises the
            // surface by; explicit, since rgb() would leave a held basin at 1 and move it too.
            cell(patch.box.center(), surveyRange)
                .tri(xyz(a, y), xyz(b, y), xyz(c, y), rgb(0x487479, city.water.tide(patch.basin)), Water, up);
        }
        for (const auto& shore : city.water.banks) {
            const float water = city.water.levels[shore.basin];
            const auto a = shore.a, b = shore.b;
            auto& mesh = cell((a + b) * .5f, surveyRange);
            const auto fa = city.water.face(shore.basin, city.terrainHeight(a));
            const auto fb = city.water.face(shore.basin, city.terrainHeight(b));
            const auto u = xyz(a, fa.top), v = xyz(b, fb.top);
            const auto normal = -xyz(shore.out);
            const auto panels = std::max(1.f, std::round(distance(a, b) / 3.f));
            // Wet up to the tide line, then from the wet colour at that line to concrete at the top, as
            // the Web's two quads share the line's vertices. -.5 keeps the formwork on both (Drive.metal),
            // and uv.y is the height over the mean water on both so the panels run on across the line.
            const auto face = [&](float lowA, float lowB, F4 lower, float highA, float highB, F4 upper) {
                const auto start = mesh.vertices.size();
                mesh.quad(xyz(a, lowA), xyz(b, lowB), xyz(b, highB), xyz(a, highA), lower, Concrete, normal);
                mesh.vertices[start].uv = {0, lowA - water};
                mesh.vertices[start + 1].uv = {panels * 4, lowB - water};
                mesh.vertices[start + 2].uv = {panels * 4, highB - water};
                mesh.vertices[start + 3].uv = {0, highA - water};
                mesh.vertices[start + 2].color = mesh.vertices[start + 3].color = upper;
            };
            const auto wet = rgb(rules::WALL_WET, -.5f);
            face(fa.bottom, fb.bottom, wet, fa.wet, fb.wet, wet);
            face(fa.wet, fb.wet, wet, fa.top, fb.top, rgb(0x898884, -.5f));
            const auto x = xyz(shore.backA, u.y), y = xyz(shore.backB, v.y);
            mesh.quad(u, v, y, x, rgb(0xaaa89f), Concrete, up);
            mesh.quad(x, y, y - up, x - up, rgb(0x898983), Concrete, -normal);
        }
    }
    void retainingWalls() {
        std::unordered_set<uint64_t> posts;
        for (const auto& [a, b] : city.retaining) {
            auto& mesh = cell((a.face + b.face) * .5f, 760);
            const auto out = unit(a.face - a.edge + b.face - b.edge);
            const auto outer = xyz(out);
            const auto u = xyz(a.face, a.upper), v = xyz(b.face, b.upper);
            const auto x = xyz(a.edge, a.upper), y = xyz(b.edge, b.upper);
            const auto bottom = std::min(a.lower, b.lower) - .65f;
            const auto stone = rgb(0xb6b5aa);
            const auto steel = rgb(0x858f91);
            mesh.quad(x, y, v, u, rgb(0xcac8bf), Pavement, up, paving);
            mesh.quad(x - up * .48f, y - up * .48f, y, x, stone, Concrete, -outer);
            mesh.quad(xyz(a.face, bottom), xyz(b.face, bottom), v, u, rgb(0xb6b5aa, -.5f), Concrete, outer, 0,
                      F2{distance(a.face, b.face), a.upper - bottom});
            const auto cap = up * .13f;
            mesh.quad(u, v, v + cap, u + cap, stone, Concrete, outer);
            mesh.quad(u + cap, v + cap, v + cap - outer * .26f, u + cap - outer * .26f, stone, Concrete, up);
            const auto support = [&](const auto& end) {
                const auto p = end.face;
                const auto key = packedKey(int(std::round(p.x * 100)), int(std::round(p.z * 100)));
                const auto base = xyz(p - unit(p - end.edge) * .13f, end.upper);
                if (posts.insert(key).second)
                    mesh.pole(base, base + up * .97f, .042f, steel, Matte, 5);
                return base;
            };
            const auto post = support(a), next = support(b);
            for (float h : {.46f, .73f, .97f})
                mesh.pole(post + up * h, next + up * h, .036f, steel, Matte, 5);
        }
    }
    float fillHeight(Point p) const {
        const float ground = city.terrainHeight(p);
        float best = 36, fill = ground;
        // Only the infill under the street ribbons is cut back. The upper
        // street and the horizontal cap keep their surveyed elevations.
        city.terraces.visit(p, 0, [&](int i) {
            const auto& [a, b] = city.retaining[i];
            const float t = fraction(p, a.face, b.face);
            const auto face = mix(a.face, b.face, t);
            const auto edge = mix(a.edge, b.edge, t);
            const auto d2 = squared(p - face);
            if (d2 >= best || dot(p - edge, unit(face - edge)) < -1.8f)
                return;
            best = d2;
            const auto low = mix(a.lower, b.lower, t);
            fill = std::min(ground, mix(low, ground, saturate((d2 - 16) / 20)));
        });
        return fill;
    }
    // The step between the city's ground and the far one where the first ends: the coarse heights (a point
    // every 500 m) miss the fine ones by metres in the hills, and the sky showed through the slit. Lit as
    // ground (normal up), so it reads as the slope it stands for, not as a wall.
    template <class Ground> void farRim(const Ground& ground) {
        using far::NearGround;
        constexpr int cuts = 8, span = NearGround::span;
        // Under the lower of the two, for the Earth's curve the far ground alone is given.
        constexpr float below = 1;
        const Point neighbours[] = {{-1, 0}, {1, 0}, {0, -1}, {0, 1}};
        for (int z = -span; z <= span; ++z)
            for (int x = -span; x <= span; ++x) {
                if (!NearGround::holds({x, z}))
                    continue;
                const auto origin = city.center + Point{x * NearGround::cell, z * NearGround::cell};
                auto& mesh = cell(origin, terrainRange);
                for (const auto toward : neighbours) {
                    const bool inner = NearGround::holds({x + int(toward.x), z + int(toward.z)});
                    if (inner)
                        continue;
                    const Point along{std::abs(toward.z), std::abs(toward.x)};
                    const auto from =
                        origin + Point{std::max(0.f, toward.x), std::max(0.f, toward.z)} * NearGround::cell;
                    const auto place = [&](int i) { return from + along * (NearGround::cell * i / cuts); };
                    for (int i = 0; i < cuts; ++i) {
                        const auto a = place(i), b = place(i + 1);
                        const float nearA = ground(a), nearB = ground(b);
                        const float farA = scene.farGround->drawnAt(a, city.center),
                                    farB = scene.farGround->drawnAt(b, city.center);
                        mesh.quad(xyz(a, std::min(nearA, farA) - below),
                                  xyz(b, std::min(nearB, farB) - below), xyz(b, std::max(nearB, farB)),
                                  xyz(a, std::max(nearA, farA)), rgb(0xb6b2a7), Pavement, up,
                                  uint32_t(paving));
                    }
                }
            }
    }
    void terrain() {
        const Point center = city.center;
        const auto ground = [&](Point p) {
            return fillHeight(p) - (city.survey.terrain.empty() ? .036f : .27f);
        };
        auto divisions = [](int x, int z) {
            const auto gap = length(Point{x * far::NearGround::cell, z * far::NearGround::cell});
            return gap < 340 ? 48 : gap < 700 ? 24 : 8;
        };
        constexpr float side = far::NearGround::cell;
        constexpr int span = far::NearGround::span;
        for (int z = -span; z <= span; z++)
            for (int x = -span; x <= span; x++) {
                if (!far::NearGround::holds({x, z}))
                    continue;
                const auto origin = center + Point{x * side, z * side};
                auto& mesh = cell(origin, terrainRange);
                const int cuts = divisions(x, z);
                const float step = side / cuts;
                // A fine tile's boundary vertices must lie on the coarser tile's
                // straight edges. Sampling the DEM at a midpoint would leave cracks.
                auto vertexHeight = [&](int i, int j, Point p) {
                    const bool edgeX = i == 0 || i == cuts, edgeZ = j == 0 || j == cuts;
                    if (edgeX == edgeZ)
                        return ground(p);
                    const int neighbour =
                        edgeX ? divisions(x + (i ? 1 : -1), z) : divisions(x, z + (j ? 1 : -1));
                    if (neighbour >= cuts)
                        return ground(p);
                    const int stride = cuts / neighbour, offset = (edgeX ? j : i) % stride;
                    if (!offset)
                        return ground(p);
                    const Point axis = edgeX ? Point{0, step} : Point{step, 0};
                    const auto a = p - axis * offset;
                    return mix(ground(a), ground(a + axis * stride), float(offset) / stride);
                };
                const auto base = uint32_t(mesh.vertices.size());
                for (int j = 0; j <= cuts; j++)
                    for (int i = 0; i <= cuts; i++) {
                        const auto p = origin + Point{step * i, step * j};
                        const auto v = xyz(p, vertexHeight(i, j, p));
                        // Terrain, not Pavement: the aerial photo goes on the ground's top alone
                        // (terrain.ts), not on the sidewalks, the retaining walls' tops or the slopes behind
                        // a sidewalk.
                        mesh.vertices.push_back(
                            {v, up, rgb(0xb6b2a7), coords(v, Terrain, up), Terrain, uint32_t(paving)});
                    }
                // Clipping appends extra vertices, so finish the regular grid before
                // deriving its indices from (i,j).
                for (int j = 1; j <= cuts; ++j)
                    for (int i = 1; i <= cuts; ++i) {
                        const auto p = origin + Point{step * i, step * j};
                        const uint32_t c = base + j * (cuts + 1) + i;
                        const uint32_t a = c - cuts - 2;
                        const bool near =
                            !city.water.patches.empty() || (city.openCuts && city.nearCut(p, 1.5f * step));
                        if (!near) {
                            mesh.indices.insert(mesh.indices.end(), {a, a + 1, c, c, c - 1, a});
                            continue;
                        }
                        const auto corner = p - Point{step, step};
                        if (!emitGroundCuts(mesh, city, corner, p - Point{0, step}, p, ground, rgb(0xb6b2a7),
                                            Terrain, paving, true))
                            mesh.indices.insert(mesh.indices.end(), {a, a + 1, c});
                        if (!emitGroundCuts(mesh, city, p, p - Point{step, 0}, corner, ground, rgb(0xb6b2a7),
                                            Terrain, paving, true))
                            mesh.indices.insert(mesh.indices.end(), {c, c - 1, a});
                    }
            }
        if (scene.farGround)
            farRim(ground);
        for (const auto& poly : city.polygons) {
            if (poly.rings.empty() || poly.rings[0].size() < 2)
                continue;
            if (poly.kind == Feature::Water)
                continue;
            const auto p = bounds(poly.rings[0]).center();
            auto& mesh = cell(p, surveyRange);
            if (poly.kind == Feature::Carriageway || poly.kind == Feature::Junction) {
                const auto surface = [&](Point a) { return fillHeight(a) - .04f; };
                polygon(mesh, poly.rings, surface, rgb(0x838688), Asphalt, asphalt, &city);
            } else if (poly.kind == Feature::Walk || poly.kind == Feature::Island) {
                auto elevation = [&](Point a) {
                    return city.surfaceHeight(a) + Kerbs::roadLift + kerbs.height(a);
                };
                polygon(mesh, poly.rings, elevation, rgb(0xd2cdc4), Pavement, paving, &city);
                for (const auto& ring : poly.rings)
                    kerbstones(mesh, ring);
            } else if (poly.kind == Feature::Park) {
                polygon(
                    mesh, poly.rings, [&](Point a) { return city.ground(a) - .12f; }, rgb(0xb2cc88), Grass,
                    tex.find("grass"));
            }
        }
    }

    void railway() {
        const auto concrete = rgb(0x918e86), steel = rgb(0x516666), rim = rgb(0x879596);
        for (const auto& span : city.rails) {
            const Point middle = (span.a + span.b) * .5f;
            const float gap = distance(middle, city.center);
            auto& mesh = cell(middle, 1150);
            const auto d = unit(span.b - span.a), l = left(d);
            const auto a = span.a - d * .07f, b = span.b + d * .07f;
            auto strip = [&](float side, float height, float width, F4 tint, uint32_t kind) {
                mesh.strip(a + l * side, b + l * side, span.y0 + height, span.y1 + height, width, tint, kind);
            };
            auto face = [&](float side, float low, float high, F4 tint, uint32_t kind) {
                const auto u = xyz(a + l * side, span.y0), v = xyz(b + l * side, span.y1);
                mesh.quad(u + up * low, v + up * low, v + up * high, u + up * high, tint, kind,
                          xyz(l * (side > 0 ? 1.f : -1.f)));
            };
            constexpr float edge = RailSpan::halfWidth, low = -RailSpan::depth;
            strip(0, 0, 2 * edge, rgb(0x534f47), Concrete);
            const auto x = xyz(a, span.y0 + low), y = xyz(b, span.y1 + low), n = xyz(l * edge);
            mesh.quad(x - n, x + n, y + n, y - n, rgb(0x79786e), Concrete, -up);
            for (int side : {-1, 1}) {
                const float offset = side * edge;
                face(offset, low, .17f, steel, Rail);
                strip(offset, .17f, .2f, rim, Rail);
                strip(offset, low, .2f, rim, Rail);
                const bool simple = gap > 580;
                if (simple)
                    continue;
                face(side * .76f, low - .28f, low, rgb(0x425050), Rail);
                strip(side * .76f, low - .28f, .33f, steel, Rail);
                strip(side * .62f, .13f, .11f, rim, Rail);
                face(side * .62f, 0, .13f, steel, Rail);
                const int count = std::max(1, int(std::ceil(distance(a, b) / 3)));
                for (int i = 0; i < count; ++i) {
                    const auto p = mix(a, b, (i + .5f) / count) + l * offset;
                    const auto h = span.height(p);
                    mesh.box(xyz(p, h + low + .015f), d, .11f, .17f - low, .105f, rim, Rail);
                }
            }
            const bool close = gap < 235;
            if (!close)
                continue;
            const int pieces = std::max(1, int(std::ceil(distance(a, b) / 1.05f)));
            for (int i = 0; i < pieces; ++i) {
                const auto p = mix(a, b, (i + .5f) / pieces);
                const float y = span.height(p);
                mesh.box(xyz(p, y - .01f), d, 2.5f, .10f, .21f, rgb(0x73695b), Concrete);
                if (i % 3 == 0)
                    mesh.box(xyz(p, y + low - .19f), d, 3.86f, .2f, .16f, steel, Rail);
            }
        }
        for (const auto& pier : city.piers) {
            auto& mesh = cell(pier.p, 1150);
            mesh.box(xyz(pier.p, pier.bottom), pier.dir, 1.38f, pier.top - pier.bottom, 1.42f, concrete,
                     Concrete);
            mesh.box(xyz(pier.p, pier.top - .95f), pier.dir, 3.92f, .98f, 1.96f, rgb(0x848179), Concrete);
            mesh.box(xyz(pier.p, pier.top - .99f), pier.dir, 3.95f, .12f, 2.01f, rgb(0x5e625f), Concrete);
        }
    }
    void building(const Building& b) {
        const Point p = b.box.center();
        const float height = b.top - b.bottom;
        const uint32_t seed = seedAt(p);
        // Over the far ground the air is thin, and the low blocks left out past 700 m bared a ring of open
        // ground before it: every building loaded is drawn then, from anywhere up to the next recentring.
        const int least = scene.farGround ? int(City::radius + 300) : 700;
        const int range = height > 48 ? 2250 : std::max(least, height > 22 ? 1200 : 700);
        if (distance(p, city.center) > range + 440)
            return;
        auto& mesh = cell(p, range);
        const auto face = district::facade(b);
        const bool plain = face.use == district::Use::home || face.use == district::Use::works;
        const auto wall = face.shopFront ? ShopWall : (plain ? ResidentialWall : Wall);
        const auto firstVertex = mesh.vertices.size();
        const auto texture = tex.find(district::textures[face.style]);
        const auto shade = district::wallTone(seed);
        // The shader normalizes ground-floor parallax by the fractional storey height.
        F4 tone = {shade[0], shade[1], shade[2], float(face.use) + .1f * face.storeyM};
        const auto roofColor = rgb(district::roofColour);
        if (!b.faces.empty()) {
            for (const auto& tri : b.faces) {
                const auto a = xyz(tri.p[0], tri.y[0]), c = xyz(tri.p[2], tri.y[2]),
                           v = xyz(tri.p[1], tri.y[1]);
                auto normal = normalOf(a, v, c, {});
                if (b.open) {
                    const bool bottom = std::max({a.y, v.y, c.y}) <= b.bottom + .01f;
                    const auto outward = bottom ? -up : normal;
                    mesh.tri(a, v, c, rgb(bottom ? 0x817e72 : 0xadb0ad), Concrete, outward);
                    continue;
                }
                const bool roof = std::abs(normal.y) > district::roofSlope;
                if (!roof && simd_dot(normal, a - xyz(p, a.y)) < 0)
                    normal = -normal;
                if (roof && normal.y < 0)
                    normal = -normal;
                mesh.tri(a, v, c, roof ? roofColor : tone, roof ? Roof : wall, normal, roof ? 0 : texture);
            }
        } else {
            Ring ring;
            for (const auto& [a, c] : b.walls) {
                const Point n = left(unit(c - a));
                const F3 normal = xyz(dot(a - p, n) > 0 ? n : -n);
                mesh.quad(xyz(a, b.bottom), xyz(c, b.bottom), xyz(c, b.top), xyz(a, b.top), tone, wall,
                          normal, texture);
                ring.push_back(a);
            }
            polygon(mesh, {ring}, [&](Point) { return b.top; }, roofColor, Roof);
        }
        // The texture repeats every four floors. Anchor its first floor to this
        // building so a balcony cannot start half-way through the pavement.
        for (size_t i = firstVertex; i < mesh.vertices.size(); ++i) {
            auto& v = mesh.vertices[i];
            if (facadeSurface(v.kind))
                v.uv.y = (b.bottom - v.p.y) / (4.f * face.storeyM);
        }
    }

    // The City's rooftop parts as instances, a batch a part and a cell (Scene::rooftops).
    void rooftops() {
        std::map<std::tuple<int, int, int>, size_t> batches;
        for (const auto& item : city.rooftops) {
            if (item.hidden)
                continue;
            const auto& part = rooftop::spec(item.part);
            const int x = int(std::floor(item.p.x / 144)), z = int(std::floor(item.p.z / 144));
            const auto [it, added] = batches.try_emplace({x, z, int(item.part)}, scene.rooftops.size());
            if (added)
                scene.rooftops.push_back({item.part,
                                          rooftop::modelOf(part),
                                          Point{x * 144.f + 72, z * 144.f + 72},
                                          0,
                                          float(part.reach),
                                          {}});
            auto& batch = scene.rooftops[it->second];
            // X along the part's long side, Y up, Z its front (rooftops.ts itemMatrix).
            const auto [ux, uz] = item.along;
            const auto [sx, sy, sz] = std::array{item.scale.x, item.scale.y, item.scale.z};
            Mat m = matrix_identity_float4x4;
            m.columns[0] = F4{ux * sx, 0, uz * sx, 0};
            m.columns[1] = F4{0, sy, 0, 0};
            m.columns[2] = F4{-uz * sz, 0, ux * sz, 0};
            m.columns[3] = F4{item.p.x, item.y, item.p.z, 1};
            // Painted walls differ from building to building, the makers' cabinets hardly do; every part
            // is worn by its building's own draw (rooftops.ts shadeOf). The Web scales its linear colour by
            // the wear; the tint here is in the encoded space the shader opens by pow 2.2.
            const double wear = rooftop::random(item.seed, int(rooftop::WEAR_DRAW));
            const double worn = rooftop::WORN_least + rooftop::WORN_range * wear;
            const double pick = rooftop::random(item.seed, int(rooftop::SHADE_DRAW));
            const auto shade = part.painted
                                   ? rgb(rooftop::SHADES[size_t(pick * double(std::size(rooftop::SHADES)))])
                                   : rgb(0xffffff);
            const float dim = float(std::pow(worn, 1 / 2.2));
            batch.objects.push_back({m, F4{shade.x * dim, shade.y * dim, shade.z * dim, 1}});
            const float reach = distance(item.p, batch.center) + .5f * float(part.x) * item.scale.x;
            batch.radius = std::max(batch.radius, reach);
        }
    }

    void signFace(const StreetSign& sign) {
        const auto& [p, dir, y, size, face] = sign;
        const int texture = tex.find(face);
        auto& mesh = cell(p, 250);
        const auto top = xyz(p, y + 2.72f);
        mesh.pole(xyz(p, y - .2f), top, .041f, rgb(0xaeb5bb), Matte, 7);
        const auto half = xyz(left(dir)) * (size * .5f);
        const F3 vertical = up * (size * .5f);
        const auto origin = top - xyz(dir) * .075f;
        mesh.quad(origin + half + vertical, origin - half + vertical, origin - half - vertical,
                  origin + half - vertical, rgb(0xffffff), Sign, -xyz(dir), texture);
    }
    void lamp(const StreetPost& post) {
        const auto foot = post.p, n = -post.facing;
        const float h = post.foot;
        auto& mesh = cell(foot, 930);
        const auto top = xyz(foot, h + 8.3f);
        const auto arm = top - xyz(n) * 2.15f + up * .58f;
        mesh.pole(xyz(foot, h - .28f), top, .077f, rgb(0x747d83));
        mesh.pole(top, arm, .055f, rgb(0x70787c));
        mesh.box(arm - up * .14f, n, .42f, .14f, 1.05f, rgb(0x65696d), Matte);
        mesh.box(arm - up * .17f, n, .34f, .037f, .85f, rgb(0xffefcd), RoadLight);
        scene.lamps.push_back(extend(arm, 1));
    }
    void trafficHead(const SignalSitePlan& head) {
        const auto& [base, center, d, y, controller, source, ped] = head;
        const auto& mount = ped ? tex.walking : tex.vehicle;
        const auto scale = mount.scale;
        const auto transform = resize(pose(center, y, yawOf(-d)), scale, scale, scale);
        prop(ped ? "pedSignal" : "signal", transform, center, 1.5f, 420);
        scene.signals.push_back({transform, base, d, controller, source, ped});
        if (ped)
            return;
        const auto l = left(d);
        const auto arm = dot(base - center, l);
        const auto top = y + mount.hang;
        auto& mesh = cell(base, 420);
        mesh.pole(xyz(base, top), xyz(base - l * arm, top), .068f, rgb(0x787f80));
        mesh.pole(xyz(base, top - .64f), xyz(base - l * (arm * .65f), top - .08f), .036f, rgb(0x7c8385));
    }
    void streetFixtures() {
        for (const auto& post : city.street.posts) {
            if (post.kind == "streetLight")
                lamp(post);
            if (post.kind != "walkSignal" && post.kind != "signal")
                continue;
            const auto h = post.top - post.foot;
            prop("pole", resize(pose(post.p, post.foot - .25f, 0), 1, h + .25f, 1), post.p, h, 420);
        }
        for (const auto& head : city.street.heads)
            trafficHead(head);
        for (const auto& sign : city.street.signs)
            signFace(sign);
        for (size_t i = 0; i < city.street.guides.size(); ++i) {
            const auto& board = city.street.guides[i];
            mountGuide(cell(board.center(), 510), scene, tex, board, i);
        }
        // Their pages follow the 108's (Scene::prepareLighting).
        const auto page = tex.firstGuide + uint32_t(sheetCount(city.street.guides.size()));
        for (size_t i = 0; i < city.street.entranceBoards.size(); ++i) {
            const auto& board = city.street.entranceBoards[i];
            entrance::mountBoard(cell(board.center(), entrance::StreetBoard::range), scene, tex, board,
                                 page + uint32_t(i));
        }
    }
    // The オービス and their 予告看板 as City::orbis laid them out (orbis.ts build), drawn as far as the
    // guide boards. One model at a time, as the 電柱 (objectsFor finds a model's group once per run). The
    // strobe windows are not props: objectsFor gives each its own colour.
    void orbisDevices() {
        const auto& pieces = city.orbis.layout.pieces;
        for (size_t part = 0; part < orbis::partCount; ++part)
            for (const auto& piece : pieces) {
                if (piece.part != orbis::Part(part))
                    continue;
                const auto m = resize(facingTraffic(piece.p, piece.y, piece.travel), piece.length, 1, 1);
                prop(orbis::modelName(piece.part), m, piece.p, orbis::rules::GANTRY_HEIGHT + piece.length,
                     510);
            }
    }
    // 電柱 (src/world/utilityPoles.ts): within LOD_near of the eye the pole with its band, transformer
    // and closure where it carries them, beyond it the far model alone, with no band (POLE_LOD.full).
    // Why not bake the far poles into the chunks: they would overlap the near parts at every distance
    // and lose their arms. The far ones reach the planned radius plus the recentring, so a pole planned
    // at the edge still shows from the last centre before the next. One model at a time, all the poles
    // through: objectsFor finds a model's group once per run of props. Why not each pole's parts
    // together: every prop would then start a new run and search the map again.
    void utilityPoles() {
        using namespace poles;
        const auto& sites = city.street.utility.poles;
        vector<Mat> poses;
        poses.reserve(sites.size());
        for (const auto& site : sites)
            poses.push_back(pose(site.p, site.foot, yawOf(site.toRoad)));
        const auto each = [&](const string& model, float range, float from, auto carries) {
            for (size_t i = 0; i < sites.size(); ++i)
                if (carries(sites[i]))
                    prop(model, poses[i], sites[i].p, height, range, rgb(0xffffff), from);
        };
        each(farModel, PLAN_RADIUS + recentreDistance, LOD_near, [](const Site&) { return true; });
        each("utilityPole", LOD_near, 0, [](const Site&) { return true; });
        each("utilityPoleBand", LOD_near, 0, [](const Site& s) { return s.band != Band::None; });
        each("utilityPoleTransformer", LOD_near, 0, [](const Site& s) { return s.transformer; });
        each("utilityPoleClosure", LOD_near, 0, [](const Site& s) { return s.closure; });
    }
    // The 貼り紙 and はり札 (polePosters.ts): baked into the chunks of their poles, drawn within
    // POSTER_REACH, as the guide boards' faces. Why not the Web's instances refilled round the camera:
    // a pole carries at most five, and the chunks need no attribute of their own. A chunk shows while
    // the eye is within its range and radius of its centre, so a poster can show up to some 250 m off,
    // where its mipmap is a dot (knowledge/pole-posters.md). Only the poles within that reach of a
    // centre the City may still be drawn round: no eye comes nearer the others before the next City.
    void polePosters() {
        using namespace poles;
        const auto began = std::chrono::steady_clock::now();
        std::array<uint32_t, paperFaces> paper{};
        std::array<uint32_t, plateFaces> plate{};
        for (int i = 0; i < paperFaces; ++i)
            paper[size_t(i)] = uint32_t(tex.find(layerName(PosterForm::Paper, i)));
        for (int i = 0; i < plateFaces; ++i)
            plate[size_t(i)] = uint32_t(tex.find(layerName(PosterForm::Plate, i)));
        int carrying = 0, papers = 0, plates = 0;
        for (const auto& site : city.street.utility.poles) {
            const bool beyond = distance(site.p, city.center) > POSTER_REACH_full + recentreDistance;
            if (beyond)
                continue;
            const auto slots = posterSlots(site.seed, site.band != Band::None);
            if (slots.empty())
                continue;
            ++carrying;
            auto& mesh = cell(site.p, int(POSTER_REACH_full));
            for (const auto& slot : slots) {
                const bool isPaper = slot.form == PosterForm::Paper;
                papers += int(isPaper);
                plates += int(!isPaper);
                const auto texture = isPaper ? paper[size_t(slot.layer)] : plate[size_t(slot.layer)];
                addPoster(mesh, pose(site.p, site.foot + slot.bottom, yawOf(site.toRoad) + slot.yaw), slot,
                          texture);
            }
        }
        log("pole_posters_drawn", {{"poles", carrying},
                                   {"papers", papers},
                                   {"plates", plates},
                                   {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                      std::chrono::steady_clock::now() - began)
                                                      .count()}});
    }
    // The wires (utilityPoles.ts buildTile): every span's into the chunk of its middle, drawn within
    // LOD_wires, and the 引込線 into their pole's, within LOD_drops. Why not the spans and lines farther
    // from the City's centre than those reaches and the recentring: no eye sees them before the City
    // is rebuilt round a nearer centre.
    void wires() {
        using namespace poles;
        const auto& plan = city.street.utility;
        const auto colour = rgb(WIRE_COLOUR);
        const auto draw = [&](Mesh& mesh, const poles::Wire& w) {
            mesh.wire(xyz(w.a, w.ya), xyz(w.b, w.yb), w.radius, w.sag, colour, WIRE_PIECES);
        };
        for (const auto& span : plan.spans) {
            const Point mid = (plan.poles[size_t(span.a)].p + plan.poles[size_t(span.b)].p) * .5f;
            if (distance(mid, city.center) > LOD_wires + recentreDistance + MAX_SPAN)
                continue;
            auto& mesh = cell(mid, int(LOD_wires));
            for (const auto& w : wiresOf(plan, span))
                draw(mesh, w);
        }
        for (const auto& drop : plan.drops) {
            const Point at = plan.poles[size_t(drop.pole)].p;
            if (distance(at, city.center) > LOD_drops + recentreDistance)
                continue;
            draw(cell(at, int(LOD_drops)), wireOf(plan, drop));
        }
    }
    void streetDeck(Mesh& mesh, const Road& r, Point l0, Point l1, float ya, float yb) const {
        const float half = r.deckSpan() * .5f;
        const auto steel = rgb(0x667480), stone = rgb(0xa4a49e);
        const float depth = r.waterDeck ? rules::DECK_DEPTH : .89f;
        const auto leftEdge = xyz(l0 * half), rightEdge = xyz(l1 * half);
        const auto baseA = xyz(r.a, ya - depth), baseB = xyz(r.b, yb - depth);
        mesh.quad(baseA - leftEdge, baseA + leftEdge, baseB + rightEdge, baseB - rightEdge, stone, Concrete,
                  -up);
        for (int sign : {-1, 1}) {
            const auto a = r.a + l0 * (sign * half), b = r.b + l1 * (sign * half);
            const auto x = xyz(a, ya), z = xyz(b, yb), out = xyz(left(r.direction()) * sign);
            const auto face = [&](float low, float high, F4 tint) {
                mesh.quad(x + up * low, z + up * low, z + up * high, x + up * high, tint, Concrete, out);
            };
            face(-depth, -.72f, steel);
            face(-.72f, -.24f, rgb(0x657071));
            face(-.24f, .01f, stone);
            const int bays = std::max(1, int(std::ceil(distance(a, b) / 1.9f)));
            bool previous = false;
            for (int k = 0; k < bays; ++k) {
                const float from = float(k) / bays, to = float(k + 1) / bays;
                const auto p = mix(a, b, (from + to) * .5f);
                // A guard rail follows the outer edge, past the pavement.
                // Never wall off the zebra crossing or a branch on the deck.
                const bool gap = city.junctionGap(p) < .6f || city.roadGap(p) < .25f;
                if (gap) {
                    previous = false;
                    continue;
                }
                const auto u = x + (z - x) * from - out * .13f, v = x + (z - x) * to - out * .13f;
                auto post = [&](F3 foot) { mesh.pole(foot, foot + up * 1.21f, .047f, steel, Matte, 6); };
                if (!previous)
                    post(u);
                post(v);
                for (const float h : {.4f, .77f, 1.19f}) {
                    const auto delta = up * h;
                    mesh.pole(u + delta, v + delta, h > 1 ? .048f : .028f, rgb(0x88939a), Matte, 6);
                }
                previous = true;
            }
        }
    }
    // The web's own lines (planMarkings) on a piece of its street, open where the web leaves them open. Why
    // not cut back at the junctions as the native lines are: the plan stops them there already, and its
    // dashes are counted from the line's own beginning. What the web's streets do not know still cuts them:
    // a ramp's connector, and the native stop lines and crossings, which are placed on their own (trimStart).
    template <class Paint> void webLines(const Road& r, F4 white, F4 yellow, Paint paint) const {
        const auto& street = city.survey.web->streets[size_t(r.web)];
        const float len = r.length(), span = r.webTo - r.webFrom;
        if (len < .05f || span < .05f)
            return;
        const auto cutBack = [&](int id) {
            const auto& node = city.graph.nodes[size_t(id)];
            const bool meetsRamp = std::any_of(node.out.begin(), node.out.end(), [&](Step step) {
                return city.graph.roads[size_t(step.edge)].connector;
            });
            return meetsRamp ? node.markingInset(0) : 0.f;
        };
        const float first = std::max(cutBack(r.from), r.trimStart),
                    last = len - std::max(cutBack(r.to), r.trimEnd);
        const bool isOneWay = !r.forward || !r.backward;
        vector<web::Line> lines(street.linesFor(isOneWay));
        for (size_t i = 0, count = lines.size(); i < count; ++i) {
            const float x = lines[i].offset;
            // A divider that opened round an island since parts the centre line in two.
            const bool isParted = std::abs(x) < .05f && r.webSpan > 0 && r.webMedian <= 0 && r.median > 0;
            lines[i].offset = isParted ? r.median * .5f : r.webLine(x);
            if (!isParted)
                continue;
            auto other = lines[i];
            other.offset = -other.offset;
            lines.push_back(other);
        }
        for (const auto& line : lines) {
            const auto tint = line.yellow ? yellow : white;
            // One painted stretch, in metres along the street: what is left of it beside the gaps, a scrap
            // under 0.1 m dropped as the web drops it (roadSurface.ts ribbon), and of that this piece's part.
            const auto stretch = [&](float from, float to) {
                vector<std::array<float, 2>> open{{from, to}};
                for (const auto& gap : street.gaps) {
                    vector<std::array<float, 2>> rest;
                    for (const auto [a, b] : open) {
                        rest.push_back({a, std::min(b, gap[0])});
                        rest.push_back({std::max(a, gap[1]), b});
                    }
                    std::erase_if(rest, [](const auto& e) { return e[1] - e[0] < .1f; });
                    open = std::move(rest);
                }
                for (const auto [a, b] : open)
                    paint(line.offset, std::max(first, (std::max(a, r.webFrom) - r.webFrom) / span * len),
                          std::min(last, (std::min(b, r.webTo) - r.webFrom) / span * len), line.width, tint);
            };
            if (line.dash <= 0) {
                stretch(line.from, line.to);
                continue;
            }
            const float pitch = line.dash + line.gap;
            const float before = std::max(0.f, std::floor((r.webFrom - line.from) / pitch));
            for (float s = line.from + before * pitch; s + 1 < line.to && s < r.webTo; s += pitch)
                stretch(s, std::min(line.to, s + line.dash));
        }
    }
    void roadway(const Road& r) {
        const Point p = (r.a + r.b) * .5f;
        const float dist = distance(city.center, p);
        if (dist > City::drawnRoads)
            return;
        auto& mesh = cell(p, r.deck ? 1500 : 930);
        if (r.underpass) {
            drawUnderpass(mesh, city, r, asphalt, dist);
            return;
        }
        const auto d = r.direction();
        const auto& graph = city.graph;
        const auto& from = graph.nodes[r.from];
        const auto& to = graph.nodes[r.to];
        const float len = r.length(), half = r.width * .5f;
        const auto base = rgb(0x838688);
        const auto white = rgb(0xe7e5da), yellow = rgb(0xf6a01c);
        const float lift = r.pavementLift();
        const auto normal = simd_normalize(up - xyz(d) * ((r.y1 - r.y0) / len));
        const auto start = streetCorner(graph, r, r.from), finish = streetCorner(graph, r, r.to);
        const Point l0 = start.across, l1 = finish.across;
        // A connector rises to the deck's own pavement at its foot: 3 cm lower, the mouth showed a bright
        // gap under the deck's end.
        const auto liftAt = [&](bool lands) { return r.connector && !lands ? Road::deckLift : lift; };
        const float ya = r.y0 + liftAt(r.landA), yb = r.y1 + liftAt(r.landB);
        const bool exposed =
            r.layer() == 0 && !r.bridge && city.openCuts && city.nearCut(p, half + len * .5f + 1);
        // The survey ribbon and the junction fan also cross the median.
        // Clipping only the DEM and PLATEAU leaves an asphalt lid above the cut.
        const auto cut = [&](Point a, Point b, Point c, Point e, float h, F4 tint, uint32_t kind,
                             int texture) {
            if (!exposed)
                return false;
            const auto height = [&](Point q) { return r.height(q) + lift + h; };
            auto tri = [&](Point u, Point v, Point w) {
                if (!emitGroundCuts(mesh, city, u, v, w, height, tint, kind, texture))
                    mesh.tri(xyz(u, height(u)), xyz(v, height(v)), xyz(w, height(w)), tint, kind, normal,
                             texture);
            };
            tri(a, b, c);
            tri(c, e, a);
            return true;
        };
        auto strip = [&](float center, float w, float h, F4 tint, uint32_t kind, int texture = 0) {
            if (cut(r.a + l0 * (center + w * .5f), r.a + l0 * (center - w * .5f),
                    r.b + l1 * (center - w * .5f), r.b + l1 * (center + w * .5f), h, tint, kind, texture))
                return;
            const auto first = mesh.vertices.size();
            mesh.quad(xyz(r.a + l0 * (center + w * .5f), ya + h), xyz(r.a + l0 * (center - w * .5f), ya + h),
                      xyz(r.b + l1 * (center - w * .5f), yb + h), xyz(r.b + l1 * (center + w * .5f), yb + h),
                      tint, kind, normal, texture);
            if (r.deck && r.tunnel)
                tunnelLighting(mesh, first, r);
        };
        const bool elevatedStreet = r.raisedStreet();
        strip(0, elevatedStreet ? r.deckSpan() : r.width, 0, base, Asphalt, asphalt);
        // A ramp's connector is pavement on the ground, unmarked: it crosses the street's own lanes.
        if (r.connector)
            return;
        if (elevatedStreet) {
            streetDeck(mesh, r, l0, l1, ya, yb);
        } else if (r.deck || r.bridge) {
            drawDeck(mesh, city, r, l0, l1, ya, yb);
        }
        if (dist > 740)
            return;
        const float gapA = from.markingInset(r.trimStart);
        const float gapB = to.markingInset(r.trimEnd);
        // A line `x` left of the centre line from `begin` to `end` metres along the piece.
        const auto paint = [&](float x, float begin, float end, float w, F4 tint) {
            if (end <= begin + .05f)
                return;
            const auto a = mix(r.a + l0 * x, r.b + l1 * x, begin / len),
                       b = mix(r.a + l0 * x, r.b + l1 * x, end / len);
            const auto n = left(unit(b - a)) * (.5f * w);
            if (cut(a + n, a - n, b - n, b + n, Road::lineLift, tint, PaintLine, 0))
                return;
            const auto first = mesh.vertices.size();
            mesh.strip(a, b, mix(ya, yb, begin / len) + Road::lineLift,
                       mix(ya, yb, end / len) + Road::lineLift, w, tint, PaintLine);
            if (r.deck && r.tunnel)
                tunnelLighting(mesh, first, r);
        };
        if (r.web >= 0) {
            webLines(r, white, yellow, paint);
            for (int side : {-1, 1}) {
                // Only where the asphalt ends there: the web's 車道 can be narrower than PLATEAU's, and the
                // gutter ran down the middle of 昭和通り.
                const auto beyond = city.surfaceAt(p + left(d) * (side * (half + .4f)));
                const bool isPaved = beyond == Feature::Carriageway || beyond == Feature::Junction;
                if (r.width >= 4.6f && !isPaved && !from.junction() && !to.junction() &&
                    city.junctionGap(p) > 1)
                    strip((half - .115f) * side, .22f, .004f, rgb(0x949692), Concrete);
            }
            return;
        }
        auto line = [&](float x, float begin, float end, float w, F4 tint) {
            if (!r.deck) {
                if (gapA == 0)
                    begin = std::max(begin, start.trim(x));
                if (gapB == 0)
                    end = std::min(end, len - finish.trim(x));
                while (end > begin && city.junctionGap(r.a + d * begin) < .12f)
                    begin += .25f;
                while (end > begin && city.junctionGap(r.a + d * end) < .12f)
                    end -= .25f;
            }
            paint(x, begin, end, w, tint);
        };
        if (r.width >= 4.6f)
            for (int side : {-1, 1}) {
                const float offset = side * (r.deck ? half - Road::edgeLineInset : r.laneSpan() * .5f);
                line(offset, gapA, len - gapB, Road::edgeLineWidth, white);
                if (!r.deck && !from.junction() && !to.junction() && city.junctionGap(p) > 1)
                    strip((half - .115f) * side, .22f, .004f, rgb(0x949692), Concrete);
            }
        const int lanes = r.forward + r.backward;
        if (r.width >= 5.9f && lanes >= 2)
            for (int i = 1; i < lanes; ++i) {
                const float offset = r.laneBoundary(i);
                const bool center = r.forward == i;
                if (center && r.median > 0) {
                    for (float edge : {offset, offset - r.median})
                        line(edge, gapA, len - gapB, .12f, white);
                    continue;
                }
                if (center || r.noChange)
                    line(offset, gapA, len - gapB, .16f,
                         (center ? r.noOvertake : r.noChange) ? yellow : white);
                else {
                    const float phase = std::fmod(r.deck ? r.station : dot(r.a, d), 10.f);
                    for (int dash = -1; dash * 10.f - phase < len; ++dash) {
                        const float s = dash * 10.f - phase;
                        line(offset, std::max(gapA, s), std::min(len - gapB, s + 5), .14f, white);
                    }
                }
            }
    }
    // The marks at the 都市高速's entrances (Entrance.cpp), in the decks' own cells. The checks and 「ETC」
    // are paint, lit and wetted as the lines beside them; the boards take a sign's light at night.
    void entranceMarks() {
        for (const auto& plan : city.entrances) {
            for (const auto& slab : plan.slabs)
                cell(slab.foot.p, 1500)
                    .box(xyz(slab.foot.p, slab.foot.y), slab.forward, slab.across, slab.up, slab.along,
                         rgb(slab.colour), Matte);
            for (const auto& face : plan.paving)
                markFace(face, PaintLine);
            for (const auto& face : plan.faces)
                markFace(face, Sign);
        }
    }
    void markFace(const entrance::Face& face, Surface surface) {
        const auto& [bottomLeft, bottomRight, topRight, topLeft] = face.corners;
        auto& mesh = cell(bottomLeft.p, 1500);
        const auto at = [](const entrance::Spot& s) { return xyz(s.p, s.y); };
        const bool level = length(face.facing) == 0;
        const int texture = face.picture ? tex.find(entrance::layerName(*face.picture)) : 0;
        mesh.quad(at(topLeft), at(topRight), at(bottomRight), at(bottomLeft), rgb(face.colour), surface,
                  level ? up : xyz(face.facing), uint32_t(texture));
        // A texel inside the layer's edge: the sampler repeats, and would bring in the far side.
        constexpr float inset = 1.f / 512;
        const auto inside = [](float share) { return mix(inset, 1 - inset, share); };
        const std::array<F2, 4> uv{
            {{0, 1 - face.to}, {1, 1 - face.to}, {1, 1 - face.from}, {0, 1 - face.from}}};
        for (size_t i = 0; i < uv.size(); ++i)
            mesh.vertices[mesh.vertices.size() - uv.size() + i].uv = {inside(uv[i].x), inside(uv[i].y)};
    }
    void junctions() {
        for (const auto& n : city.graph.nodes) {
            if (n.out.empty() || distance(n.p, city.center) > 900)
                continue;
            const auto& r = city.graph.roads[n.out[0].edge];
            if (r.layer() != 0)
                continue;
            if (n.junction() || n.out.size() == 1)
                disc(cell(n.p, 930), city, n.p, r.height(n.p) + Kerbs::roadLift, n.radius, 18, rgb(0x838688),
                     Asphalt, asphalt);
        }
        RoadPaint paint;
        for (const auto& chunk : scene.chunks)
            if (distance(chunk.center, city.center) < 670 + chunk.radius)
                paint.add(chunk.mesh);
        vector<Mesh*> terrain;
        for (auto& chunk : scene.chunks)
            if (chunk.range == terrainRange && distance(chunk.center, city.center) < 750 + chunk.radius)
                terrain.push_back(&chunk.mesh);
        paint.clearTerrain(terrain);
        for (const auto& crossing : city.crossings) {
            const auto a = crossing.a, b = crossing.b;
            const Point p = (a + b) * .5f;
            if (distance(p, city.center) > 640)
                continue;
            auto& mesh = cell(p, 630);
            const float len = distance(a, b);
            const auto across = unit(b - a), dir = left(across);
            const auto h =
                crossing.edge >= 0 ? city.graph.roads[crossing.edge].height(p) : city.surfaceHeight(p);
            const int count = std::max(1, int(len / .9f));
            for (int i = 0; i < count; i++) {
                const auto mid = p + across * ((i - (count - 1) * .5f) * .9f);
                paint.stripe(mesh, mid - dir * Crossing::halfBreadth, mid + dir * Crossing::halfBreadth, .45f,
                             rgb(0xe8e6de), h);
            }
        }
        for (size_t id = 0; id < city.graph.stops.size(); ++id) {
            const auto& stop = city.graph.stops[id];
            if (distance(stop.line, city.center) > 490)
                continue;
            const auto p = stop.line, d = stop.dir, l = left(d);
            const auto m = city.graph.locate(p, 18, d);
            if (!m)
                continue;
            auto& mesh = cell(p, 470);
            const float h = city.surfaceHeight(p);
            const auto extent = l * std::max(.75f, stop.width * .5f - .32f);
            paint.stripe(mesh, p - extent, p + extent, .38f, rgb(0xe9e5dc), h);
        }
    }
    void kerbItems() {
        vector<const kerbside::Item*> maps;
        for (const auto& item : city.furniture) {
            if (item.part == &kerbside::mapBoard) {
                maps.push_back(&item);
                continue;
            }
            const auto& part = *item.part;
            if (item.rise > 0) {
                auto& slab = cell(item.p, int(part.range));
                const float depth = item.rise + .18f;
                slab.box(xyz(item.baseCenter(), item.y - depth - .003f), item.front, item.width(), depth,
                         item.baseDepth(), rgb(0xbcbab3), Concrete);
            }
            const float lift = item.part == &kerbside::sedan ? .86f : 0.f;
            auto model = pose(item.p, item.y + lift, yawOf(item.front));
            if (item.stretch != 1)
                model = resize(model, item.stretch, 1, 1);
            const string name = item.part == &kerbside::sedan ? "traffic" : part.model;
            const float radius = std::max({item.width(), part.height, part.depth});
            prop(name, model, item.p, radius, part.range, rgb(item.tint));
            if (item.part != &kerbside::vending)
                continue;
            const bool alternate = (seedAt(item.p) & 1) != 0;
            prop(alternate ? "VendingDisplayA" : "VendingDisplayB", model, item.p, radius, part.range);
            const auto light = item.p + item.front * (part.depth * .5f + .24f);
            scene.lamps.push_back(extend(xyz(light, item.y + 1.24f), .13f));
        }
        std::stable_sort(maps.begin(), maps.end(), [&](const auto* a, const auto* b) {
            return squared(a->p - city.center) < squared(b->p - city.center);
        });
        const auto reserved = sheetCount(city.street.guides.size()) + city.street.entranceBoards.size();
        for (const auto* item : maps) {
            const auto model = pose(item->p, item->y, yawOf(item->front));
            const auto index = reserved + scene.mapSites.size();
            const auto& part = *item->part;
            if (index >= signPages || tex.areaBoard.empty()) {
                prop(part.model, model, item->p, part.height, part.range);
                continue;
            }
            scene.mapSites.push_back(item->p);
            mountAreaMap(cell(item->p, int(part.range)), tex.areaBoard, model,
                         tex.firstGuide + uint32_t(index));
        }
    }
    // One face of a chain's part: centre `c`, normal `n`, its right `a` (unit, square to n), half sizes
    // along a and along n × a (up on the sides). An art face shows its cell of the chain's page, lit at
    // night by `glow` (LitSign); a plain one the part's colour.
    void chainFace(Mesh& mesh, F3 c, F3 n, F3 a, float ha, float hb, chain::Cell cell, uint32_t page,
                   F4 plain, float glow) const {
        const F3 b = simd_cross(n, a);
        const F3 bl = c - a * ha - b * hb, br = c + a * ha - b * hb, tr = c + a * ha + b * hb,
                 tl = c - a * ha + b * hb;
        const bool art = cell != chain::Cell::none && page != 0;
        const bool lit = art || glow > 0;
        const F4 tint = lit ? F4{1, 1, 1, glow * chain::NIGHT_LIGHT} : plain;
        mesh.quad(bl, br, tr, tl, tint, lit ? LitSign : Matte, n, art ? page : 0);
        if (art)
            mapFace(mesh, chain::cellUv(cell));
    }
    // The last quad shows the rectangle `uv` (u0, v0 at the top left, u1, v1 at the bottom right) of its
    // page. The page's v runs down: the rectangle's bottom row at the face's bottom, its left at the face's
    // left seen from the front, so the lettering reads left to right (chainSpots.ts cellUv, v up).
    static void mapFace(Mesh& mesh, const std::array<float, 4>& rect) {
        const auto [u0, v0, u1, v1] = rect;
        const std::array<F2, 4> uv{{{u0, v1}, {u1, v1}, {u1, v0}, {u0, v0}}};
        for (size_t i = 0; i < uv.size(); ++i)
            mesh.vertices[mesh.vertices.size() - uv.size() + i].uv = uv[i];
    }
    // The made-up chains' fronts, signs and canopies, each part a box of six faces (chainSpots.ts box).
    void chainSpots() {
        for (const auto& spot : city.chainSpots) {
            const auto page = uint32_t(tex.find("chain:" + std::to_string(spot.chain)));
            for (const auto& part : spot.parts) {
                auto& mesh = cell(part.p, int(chain::DRAW_REACH_pc));
                // Right of a face looking at it: up × front.
                const F3 f = xyz(unit(part.front)), r{f.z, 0, -f.x};
                const F3 centre = xyz(part.p, part.y + part.h * .5f);
                const F4 plain = rgb(part.colour);
                const auto face = [&](F3 c, F3 n, F3 a, float ha, float hb, chain::Cell art) {
                    const bool drawn = art != chain::Cell::none && page != 0;
                    chainFace(mesh, c, n, a, ha, hb, drawn ? art : chain::Cell::none, page, plain,
                              drawn ? part.glow : 0.f);
                };
                const float w = part.w * .5f, h = part.h * .5f, d = part.d * .5f;
                // Front and back (the back's right is the front's left), then the right and left sides.
                face(centre + f * d, f, r, w, h, part.face);
                face(centre - f * d, -f, -r, w, h, part.back);
                face(centre + r * w, r, -f, d, h, part.sides);
                face(centre - r * w, -r, f, d, h, part.sides);
                // The top, and the under side: a canopy's lamps.
                chainFace(mesh, centre + up * h, up, r, w, d, chain::Cell::none, 0, plain, 0);
                chainFace(mesh, centre - up * h, -up, r, w, d, chain::Cell::none, 0, plain, part.underGlow);
            }
        }
    }
    // The 袖看板 (signboards.ts signGeometry): each a box out from the wall's gap, its two faces along the
    // wall its shop's art, lit from inside at night while the shop is open at the City's hour, and a grey
    // casing round them; two dark arms back to the wall. Baked into the static chunks, as the chains' art:
    // the face's page is a vertex's. Why not the Web's one instanced mesh refilled round the camera: the Mac
    // builds the whole scene with each City, and the hour with it (a change of hour builds the City again),
    // so nothing in a sign moves between builds.
    void signboards() {
        using namespace signboard;
        const auto began = std::chrono::steady_clock::now();
        const auto& shops = catalog.signShops;
        // The Web's colours are linear; the Mac's vertex colours are encoded and the shader opens them
        // (knowledge/rooftops.md).
        const auto encoded = [](float r, float g, float b) {
            return F4{std::pow(r, 1 / 2.2f), std::pow(g, 1 / 2.2f), std::pow(b, 1 / 2.2f), 1};
        };
        const F4 casing = encoded(CASING_r, CASING_g, CASING_b);
        const F4 armColour = encoded(ARM_COLOUR_r, ARM_COLOUR_g, ARM_COLOUR_b);
        const float gap = float(SIGNBOARD_SIZE_wallGap), half = float(SIGNBOARD_SIZE_thickness) / 2;
        // How far an arm reaches back from its start in the box, as a share of the sign's width: past the
        // narrowest sign's gap (signGeometry's `arm`).
        const float armShare = float(SIGNBOARD_SIZE_wallGap / SIGNBOARD_SIZE_minWidth) + ARM_past;
        int drawn = 0, lit = 0;
        size_t vertices = 0;
        for (const auto& panel : city.signboards) {
            const auto page = uint32_t(std::max(0, tex.find(pageName(pageOf(shops, panel.face)))));
            if (page == 0)
                continue;
            const float w = panel.width, h = panel.top - panel.bottom;
            const F3 o = xyz(panel.out), along{-o.z, 0, o.x};
            const F3 centre = xyz(panel.p, panel.bottom + h / 2) + o * (gap + w / 2);
            auto& mesh = cell({centre.x, centre.z}, int(DRAW_REACH));
            const auto before = mesh.vertices.size();
            const F4 light{1, 1, 1, panel.lit ? GLOW : 0.f};
            const auto uv = faceUv(shops, panel.face);
            // The faces along the wall, seen from either way along the street: out from the wall is to the
            // right of the one and to the left of the other, so both read left to right.
            mesh.quad(centre + along * half - o * (w / 2) - up * (h / 2),
                      centre + along * half + o * (w / 2) - up * (h / 2),
                      centre + along * half + o * (w / 2) + up * (h / 2),
                      centre + along * half - o * (w / 2) + up * (h / 2), light, LitSign, along, page);
            mapFace(mesh, uv);
            mesh.quad(centre - along * half + o * (w / 2) - up * (h / 2),
                      centre - along * half - o * (w / 2) - up * (h / 2),
                      centre - along * half - o * (w / 2) + up * (h / 2),
                      centre - along * half + o * (w / 2) + up * (h / 2), light, LitSign, -along, page);
            mapFace(mesh, uv);
            // The casing: the end over the street, the end at the wall, the top and the bottom.
            for (const float s : {1.f, -1.f}) {
                const F3 end = centre + o * (s * w / 2);
                mesh.quad(end - along * half - up * (h / 2), end + along * half - up * (h / 2),
                          end + along * half + up * (h / 2), end - along * half + up * (h / 2), casing, Matte,
                          o * s);
                const F3 cap = centre + up * (s * h / 2);
                mesh.quad(cap - o * (w / 2) - along * half, cap + o * (w / 2) - along * half,
                          cap + o * (w / 2) + along * half, cap - o * (w / 2) + along * half, casing, Matte,
                          up * s);
            }
            // The arms, from ARM_into of the width inside the box back to the wall. Why not on into the wall
            // as the Web's: one unit mesh is scaled to every sign there, so a wide sign's arm runs on out of
            // sight; baked a sign at a time, each stops at its wall. Into the chunks of ARM_REACH: a few
            // centimetres across, they are under a pixel past it, and they hold most of a sign's vertices.
            auto& near = cell(panel.p, ARM_REACH);
            const auto nearBefore = near.vertices.size();
            const float from = std::max(0.f, gap + (ARM_into - armShare) * w), to = gap + ARM_into * w;
            for (const float at : ARM_HEIGHTS) {
                const float tall = ARM_tall * h;
                const F3 base =
                    xyz(panel.p + panel.out * ((from + to) / 2), panel.bottom + at * h - tall / 2);
                near.box(base, panel.out, ARM_deep, tall, to - from, armColour, Matte);
            }
            vertices += mesh.vertices.size() - before + near.vertices.size() - nearBefore;
            ++drawn;
            lit += int(panel.lit);
        }
        if (city.signboards.empty())
            return;
        log("signboards_drawn", {{"signsDrawn", drawn},
                                 {"signsLitDrawn", lit},
                                 {"signVertices", vertices},
                                 {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                    std::chrono::steady_clock::now() - began)
                                                    .count()}});
    }
    void trees() {
        Grid seen(10);
        Ring planted;
        auto place = [&](Point p, float height, float crown, std::optional<season::TreeKind> kind,
                         int row = -1) {
            const auto key = seedAt(p);
            if (distance(p, city.center) > furnitureRadius)
                return;
            // Palms and bamboo have no model; the Web leaves them out too (streetTreeKinds.ts).
            if (!kind) {
                ++scene.treesWithoutModel;
                return;
            }
            auto match = city.graph.locate(p, 22);
            if (!match)
                return;
            const auto& road = city.graph.roads[match.step.edge];
            const auto surface = city.surfaceAt(p);
            const bool exposed = surface == Feature::Carriageway || surface == Feature::Junction ||
                                 surface == Feature::Water || city.nearCut(p, 2.25f);
            if (exposed || city.roadGap(p) < .5f)
                return;
            const bool overhead = city.ceiling(p, crown * .4f) < city.surfaceHeight(p) + height;
            if (overhead || road.layer() != 0 || match.gap < road.width * .5f + .13f ||
                city.blocked(p, city.surfaceHeight(p), .25f) || !city.street.free(p, 1.85f))
                return;
            // The species' crown, scaled to the tree's own height and spread as the Web does.
            const auto [across, up] = season::treeScale(kind->form, height, crown);
            const float drawn = float(rules::trees::formSpecs[size_t(kind->form)].spread) * across;
            // A crown can cover the outer edge even if the trunk leaves the
            // centre clear. The visible width narrows towards the driver.
            const auto hides = [&](const auto& board, float width) {
                const auto target = board.center();
                const auto eye = target - board.travel * 36;
                const auto closest = nearest(p, target, eye);
                const float cone = mix(width * .5f, .75f, fraction(p, target, eye));
                return distance(p, closest) < drawn * .6f + cone;
            };
            const bool hidesBoard =
                std::ranges::any_of(city.street.guides,
                                    [&](const auto& board) { return hides(board, board.width); }) ||
                std::ranges::any_of(city.street.entranceBoards,
                                    [&](const auto& board) { return hides(board, board.size.width); });
            if (hidesBoard)
                return;
            bool busy = false;
            seen.visit(p, 3, [&](int i) { busy |= distance(planted[i], p) < 3; });
            if (busy)
                return;
            seen.add(int(planted.size()), p, p);
            planted.push_back(p);
            auto m = resize(pose(p, city.surfaceHeight(p) + .03f, random01(key) * 6.28f), across, up, across);
            // White: objectsFor dresses each tree in its leaves of the day.
            prop(season::treeNode(kind->form, distance(p, city.center) < 345 ? 0 : 2), m, p, height, 560);
            // The Web turns a tree's yaw and its own days on one number (streetTrees.ts).
            scene.props.back().tree = kind;
            scene.props.back().look = random01(key);
            scene.props.back().row = row;
            ++scene.trees;
        };
        for (const auto& tree : city.trees) {
            const float height = tree.height > 0 ? tree.height : 8;
            const float spread = tree.crown > 0 ? tree.crown : height * float(rules::trees::spreadPerHeight);
            place(tree.p, height, spread, tree.kind);
        }
        for (size_t id = 0; id < city.graph.roads.size(); ++id) {
            const auto& road = city.graph.roads[id];
            if (road.layer() != 0 || road.width < 6.0f || distance(road.a, city.center) > 590 ||
                road.length() < 8)
                continue;
            if (city.graph.nodes[road.from].junction() || city.graph.nodes[road.to].junction())
                continue;
            // One species a street, as the Web's addedRow: by its name where it has one, else by
            // its kind and the neighbourhood, for an unnamed street is cut at every junction. Why
            // not by the Web's PLATEAU route: the native graph does not keep it; the name stands
            // in for it in the same key.
            const auto middle = (road.a + road.b) * .5f;
            const string street =
                road.name.empty() ? season::addedStreet(middle, road.guideClass) : road.name;
            const auto added = season::addedRow(season::textSeed(street + ":species"));
            if (!added.kind)
                continue;
            for (int side : {-1, 1}) {
                const auto p = middle + left(road.direction()) * (side * (road.width * .5f + 1.38f));
                if (seedAt(p) % 3 == 0)
                    continue;
                // The species' median size, a tree ADDED_SIZE of it (streetTreePlan.ts). Why not the
                // Web's seed of the street and its station: the native graph numbers stations otherwise.
                const float size = float(rules::trees::addedSizeLeast) +
                                   float(rules::trees::addedSizeRange) * random01(seedAt(p));
                place(p, added.height * size, added.spread * size, added.kind, int(id));
            }
        }
    }

  public:
    Builder(Scene& output, const City& c, const Catalog& locations, const Materials& materials)
        : scene(output), city(c), catalog(locations), tex(materials),
          terrainRange(output.farGround ? int(far::hazeReach()) : 1700), asphalt(tex.find("asphalt")),
          paving(tex.find("paving")), kerbs(c.kerbs) {}
    void build() {
        terrain();
        waterways();
        retainingWalls();
        tactilePaving();
        railway();
        for (const auto& pier : city.deckPiers)
            drawPier(cell(pier.p, 1500), pier);
        for (const auto& b : city.buildings)
            building(b);
        streetFixtures();
        orbisDevices();
        utilityPoles();
        polePosters();
        wires();
        for (const auto& r : city.graph.roads)
            roadway(r);
        entranceMarks();
        junctions();
        kerbItems();
        chainSpots();
        signboards();
        rooftops();
        trees();
        for (const auto& l : catalog.landmarks) {
            const auto p = l.location.p;
            if (distance(p, city.center) > std::max(2450.f, l.height * 55))
                continue;
            const auto h = city.survey.terrain.empty() ? 0.f : l.base;
            prop(l.model, pose(p, h, l.yaw), p, l.height + 180, std::max(2450.f, l.height * 55));
        }
        std::erase_if(scene.chunks, [](const auto& chunk) { return chunk.mesh.empty(); });
        // A shoreline or rail deck can span several grid cells even though
        // its centroid belongs to just one. Never clip it to a nominal cell.
        for (auto& chunk : scene.chunks) {
            float reach = chunk.radius * chunk.radius;
            for (const auto& v : chunk.mesh.vertices)
                reach = std::max(reach, squared(Point{v.p.x, v.p.z} - chunk.center));
            chunk.radius = std::sqrt(reach);
        }
    }
};
} // namespace
void Scene::prepareLighting(const City& city, const Catalog& catalog) {
    if (!coverage.empty())
        return;
    // Align samples to the same world grid after every streamed region swap.
    skyCenter =
        Point{std::round(city.center.x / sky::cell), std::round(city.center.z / sky::cell)} * sky::cell;
    guideImages = paintGuides(city.street.guides);
    for (const auto& board : city.street.entranceBoards)
        guideImages.push_back(entrance::paintBoard(board.text));
    for (const auto site : mapSites)
        guideImages.push_back(paintAreaMap(city, catalog, site));
    coverage = sky::coverage(city, catalog, skyCenter);
    // Here, not in the constructor: the API may build an Inspect scene first and light it for a capture
    // later, and both ways end here once.
    const auto ground = [&](Point p) -> std::optional<far::Standing> {
        const bool own = !farGround || far::NearGround::covers(city.center, p);
        if (own)
            return city.ground(p);
        // Its own triangles, coarse as they are: a light set by the finer heights would hang over them or
        // under them.
        const auto height = farGround->heightAt(p);
        if (!height)
            return std::nullopt;
        return far::Standing{*height, farGround->raisedAt(p, city.center)};
    };
    farLights = far::layAround(catalog.farPaths(), city.center, ground);
}
Scene::Scene(const City& city, const Catalog& catalog, const Materials& materials, Usage usage,
             std::shared_ptr<const far::FarGround> ground, std::shared_ptr<const far::FarSkyline> skyline)
    : farGround(std::move(ground)) {
    static std::atomic<uint64_t> built{0};
    serial = ++built;
    Builder(*this, city, catalog, materials).build();
    if (farGround && skyline) {
        const auto began = std::chrono::steady_clock::now();
        farSkyline = std::move(skyline);
        // The city's own copy of a building wins: drawn with its windows, and cut under a deck where the
        // far one would come up through it (the Web cuts the far tiles' decks as well: buildings.ts
        // cutDecks). Why not leave both to FAR_DEPTH_PUSH as the Web: the Mac has no cuts for the far copy.
        farSkylineShown = far::shownIndices(*farSkyline, [&](Point p) {
            bool covered = false;
            city.buildingGrid.visit(p, 0,
                                    [&](int i) { covered = covered || city.buildings[size_t(i)].covers(p); });
            return covered;
        });
        log("far_skyline_shown", {{"tiles", farSkyline->tiles.size()},
                                  {"triangles", farSkylineShown.size() / 3},
                                  {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                     std::chrono::steady_clock::now() - began)
                                                     .count()}});
    }
    if (usage == Usage::Render)
        prepareLighting(city, catalog);
    size_t triangles = 0;
    for (const auto& c : chunks)
        triangles += c.mesh.indices.size() / 3;
    log("scene_ready", {{"chunks", chunks.size()},
                        {"triangles", triangles},
                        {"props", props.size()},
                        {"treesPlanted", trees},
                        {"treesWithoutModel", treesWithoutModel},
                        {"guideBoards", city.street.guides.size()}});
}
} // namespace tokyo
