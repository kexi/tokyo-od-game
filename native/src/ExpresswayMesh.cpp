#include "ExpresswayMesh.hpp"
#include "RoadPaint.hpp"

namespace tokyo {
void drawPier(Mesh& mesh, const DeckPier& pier) {
    const float h = pier.top - pier.bottom;
    const float cap = std::min(.72f, h * .28f);
    const auto base = xyz(pier.p, pier.bottom);
    const auto seat = xyz(pier.p, pier.top - cap);
    mesh.box(base, pier.dir, pier.across, h - cap, rules::PIER_ALONG, rgb(0xb5b3aa), Concrete);
    mesh.box(seat, pier.dir, pier.across + .16f, cap * .68f, rules::PIER_ALONG + .18f, rgb(0x9a9a90),
             Concrete);
    mesh.box(seat + F3{0, cap * .68f, 0}, pier.dir, pier.across * .83f, cap * .32f, rules::PIER_ALONG * .9f,
             rgb(0x545d60), Matte);
}
// The phase in the opaque vertex's spare alpha channel follows the station,
// so a tile boundary never needs a new row of point lights or another pass.
void tunnelLighting(Mesh& mesh, size_t first, const Road& r) {
    using namespace rules;
    for (size_t i = first; i < mesh.vertices.size(); ++i) {
        auto& v = mesh.vertices[i];
        const float t = fraction({v.p.x, v.p.z}, r.a, r.b);
        const float s = r.station + r.stationSpan * t;
        v.color.w = -2.f - (s - .5f * TUNNEL_LAMP_LENGTH) / TUNNEL_PITCH;
        if (v.kind == Concrete)
            v.uv = F2{s, v.p.y - mix(r.y0, r.y1, t)};
    }
}
namespace {
using namespace rules;
// Whether a deck's end at `node` is a mouth: a street or a ramp's connector goes on from it.
bool meetsStreet(const City& city, int node) {
    const auto& legs = city.graph.nodes[size_t(node)].out;
    return std::any_of(legs.begin(), legs.end(), [&](Step s) {
        const auto& leg = city.graph.roads[size_t(s.edge)];
        return leg.layer() == 0 || leg.connector;
    });
}
// The top of a cutting's wall over the deck's surface `y` at its station `p`: over the ground beside it.
// `across` is the unit across the deck there, which leans where two pieces meet.
float cutWallTop(const City& city, const Road& road, Point p, Point across, float side, float ground,
                 float y) {
    const float edge = road.width * .5f * side;
    for (const float offset : {0.f, CUT_THICKNESS, CUT_THICKNESS + 1.f})
        ground = std::max(ground, city.terrainHeight(p + across * (edge + side * offset)));
    return std::max(PARAPET_HEIGHT, ground - y + CUT_ABOVE);
}
// The part of a deck's length its parapets stand on, as shares from its start.
struct ParapetSpan {
    float start = 0, end = 1;
};
// At a ramp foot, the last station lies on the crossing street's axis. The slab continues to it, but a
// parapet there would span a live lane.
ParapetSpan parapetSpan(const City& city, const Road& road) {
    const float outer = road.width * .5f + (road.deck ? PARAPET_WIDTH : .3f);
    const auto l = left(road.direction());
    const auto trim = [&](int node, int sign) {
        const bool opens = road.deck && meetsStreet(city, node);
        if (!opens)
            return 0.f;
        const int pieces = std::max(1, int(std::ceil(road.length() / .25f)));
        for (int i = 0; i < pieces; ++i) {
            const float t = float(i) / float(pieces);
            const auto p = mix(road.start(sign), road.end(sign), t);
            const auto freeOfStreet = [&](Point q) {
                const auto site = city.surfaceAt(q);
                const bool paved = site == Feature::Carriageway || site == Feature::Junction;
                return !paved && city.roadGap(q) > .45f;
            };
            const bool clear = freeOfStreet(p) && freeOfStreet(p + l * outer) && freeOfStreet(p - l * outer);
            if (clear)
                return t;
        }
        return 1.f;
    };
    return {trim(road.from, 1), 1 - trim(road.to, -1)};
}
void drawBore(Mesh& mesh, const City& city, const Road& road, Point l0, Point l1, float ya, float yb) {
    constexpr F3 up{0, 1, 0};
    const auto d = road.direction();
    constexpr float h = TUNNEL_INNER_HEIGHT_M, roof = h + TUNNEL_SLAB;
    constexpr float curb = TUNNEL_CURB;
    const float half = road.width * .5f;
    const float walk = half + TUNNEL_WALK, outer = walk + TUNNEL_WALL;
    auto at = [&](float t, float x, float y) {
        return xyz(mix(road.a + l0 * x, road.b + l1 * x, t), mix(ya, yb, t) + y);
    };
    const auto outside = rgb(0xa5a599);
    auto section = [&](float x0, float h0, float x1, float h1, F3 n, F4 tint, bool lit = true) {
        const auto first = mesh.vertices.size();
        mesh.quad(at(0, x0, h0), at(1, x0, h0), at(1, x1, h1), at(0, x1, h1), tint, Concrete, n);
        if (lit)
            tunnelLighting(mesh, first, road);
    };
    for (float side : {-1.f, 1.f}) {
        const auto n = xyz(left(d) * side);
        const auto edge = half * side;
        if (!road.tunnel) {
            const float out = (half + CUT_THICKNESS) * side;
            const float a = cutWallTop(city, road, road.a, l0, side, road.rim0, ya),
                        b = cutWallTop(city, road, road.b, l1, side, road.rim1, yb);
            const auto first = mesh.vertices.size();
            mesh.quad(at(0, edge, 0), at(1, edge, 0), at(1, edge, b), at(0, edge, a), rgb(0xb9bab3, -.5f),
                      Concrete, -n);
            for (size_t i = first; i < mesh.vertices.size(); ++i) {
                auto& v = mesh.vertices[i];
                const bool last = i == first + 1 || i == first + 2;
                v.uv = F2{last ? road.station + road.stationSpan : road.station, v.p.y - (last ? yb : ya)};
            }
            mesh.quad(at(0, edge, a), at(1, edge, b), at(1, out, b), at(0, out, a), rgb(0xcecdc1), Concrete,
                      up);
            mesh.quad(at(0, out, -DECK_SLAB_M), at(1, out, -DECK_SLAB_M), at(1, out, b), at(0, out, a),
                      outside, Concrete, n);
            section(edge - .01f * side, .08f, edge - .01f * side, .23f, -n, rgb(0x686b68), false);
            // Nothing goes on from the wall at a ramp's mouth: its end is seen.
            for (const bool last : {false, true}) {
                if (!meetsStreet(city, last ? road.to : road.from))
                    continue;
                const float t = last ? 1.f : 0.f, height = last ? b : a;
                mesh.quad(at(t, edge, -DECK_SLAB_M), at(t, out, -DECK_SLAB_M), at(t, out, height),
                          at(t, edge, height), rgb(0xcecdc1), Concrete, xyz(last ? d : -d));
            }
            continue;
        }
        const float inner = walk * side, out = outer * side;
        section(edge, 0, edge, curb, -n, rgb(0xaaa89b));
        section(edge, curb, inner, curb, up, rgb(0x938e83));
        section(inner, curb, inner, h, -n, rgb(0xd8d7ca));
        section(out, -DECK_SLAB_M, out, roof, n, outside, false);
        const float rail = inner - side * .10f;
        section(rail, h - .18f, rail, h, -n, rgb(0x585951));
        section(rail, h - .18f, inner, h - .18f, -up, rgb(0x353935));
        section(inner - side * .025f, h - .47f, inner - side * .025f, h - .37f, -n, rgb(0x535659));
        section(inner - side * .022f, h - .60f, inner - side * .022f, h - .56f, -n, rgb(0x696d69));
        // Clip at each end of the segment instead of dropping a fixture that
        // straddles one of the short pieces used for the vertical profile.
        constexpr float pitch = TUNNEL_PITCH;
        const float start = road.station, end = start + road.stationSpan;
        const int stop = int(std::ceil(end / pitch));
        for (int i = int(std::floor(start / pitch)); i < stop; ++i) {
            const float s = i * pitch;
            const float a = std::max(s, start), b = std::min(end, s + TUNNEL_LAMP_LENGTH);
            if (b - a < .001f)
                continue;
            const float left = (a - start) / road.stationSpan, right = (b - start) / road.stationSpan;
            const float x0 = inner - side * .5f, x1 = inner - side * .2f;
            const auto first = mesh.vertices.size();
            mesh.quad(at(left, x0, h - .04f), at(left, x1, h - .04f), at(right, x1, h - .04f),
                      at(right, x0, h - .04f), rgb(0xffedca), RoadLight, -up);
            tunnelLighting(mesh, first, road);
        }
    }
    if (!road.tunnel)
        return;
    section(-walk, h, walk, h, -up, rgb(0x70736d));
    section(-outer, roof, outer, roof, up, outside, false);
    for (int end : {0, 1}) {
        const auto& links = city.graph.nodes[end ? road.to : road.from].out;
        const bool interior = std::any_of(links.begin(), links.end(), [&](Step s) {
            const auto& other = city.graph.roads[s.edge];
            return &other != &road && other.deck && other.tunnel;
        });
        if (interior)
            continue;
        const auto face = xyz(end ? d : -d);
        const float top = std::max(roof, end ? road.rim1 - yb : road.rim0 - ya) + HEAD_OVER_GROUND_M;
        auto panel = [&](float x0, float x1, float bottom, float height, F4 tint) {
            mesh.quad(at(end, x0, bottom), at(end, x1, bottom), at(end, x1, height), at(end, x0, height),
                      tint, Concrete, face);
        };
        panel(-walk, walk, h, top, rgb(0xb5b4a9));
        for (float side : {-1.f, 1.f}) {
            panel(walk * side, (outer + HEAD_SIDE) * side, -DECK_SLAB_M, top, outside);
            panel(half * side, walk * side, 0, curb, rgb(0x939689));
        }
    }
}
} // namespace
std::optional<float> wallTop(const City& city, const Road& road, float t, float side) {
    if (road.tunnel)
        return {};
    if (!road.underground) {
        const auto [start, end] = parapetSpan(city, road);
        const bool stands = start < end && t >= start && t <= end;
        return stands ? std::optional(PARAPET_HEIGHT) : std::nullopt;
    }
    const auto across = [&](int node) { return streetCorner(city.graph, road, node).across; };
    const float lift = road.pavementLift();
    return mix(cutWallTop(city, road, road.a, across(road.from), side, road.rim0, road.y0 + lift),
               cutWallTop(city, road, road.b, across(road.to), side, road.rim1, road.y1 + lift), t);
}
void drawDeck(Mesh& mesh, const City& city, const Road& road, Point l0, Point l1, float ya, float yb) {
    constexpr F3 up{0, 1, 0};
    using namespace rules;
    if (road.deck && road.underground) {
        drawBore(mesh, city, road, l0, l1, ya, yb);
        return;
    }
    const float half = road.width * .5f;
    const auto d = road.direction();
    const auto l = left(d);
    const float wall = road.deck ? PARAPET_WIDTH : .3f;
    const float outer = half + wall;
    const float girder = road.deck ? std::max(DECK_SLAB_M, road.girder) : .5f;
    const float bottom = road.bridge && road.deck ? outer * GIRDER_BOTTOM_SHARE : outer;
    const auto concrete = rgb(0xb5b6af), lip = rgb(0xc4c3b9), steel = rgb(0x617b7d);
    // Both vertical edges use the actual station heights. A horizontal box
    // at the midpoint of an incline would leave gaps at every joint.
    auto section = [&](float x0, float h0, float x1, float h1, F3 normal, F4 colour,
                       Surface surface = Concrete) {
        mesh.quad(xyz(road.a + l0 * x0, ya + h0), xyz(road.b + l1 * x0, yb + h0),
                  xyz(road.b + l1 * x1, yb + h1), xyz(road.a + l0 * x1, ya + h1), colour, surface, normal);
    };
    const bool opensA = road.deck && meetsStreet(city, road.from),
               opensB = road.deck && meetsStreet(city, road.to);
    const auto [start, end] = parapetSpan(city, road);
    for (float side : {-1.f, 1.f}) {
        const auto n = xyz(l * side);
        const float edge = half * side, out = outer * side, foot = bottom * side;
        section(out, 0, out, -DECK_SLAB_M, n, concrete);
        if (start < end) {
            const auto crown = up * PARAPET_HEIGHT;
            const auto at = [&](float x, float t) {
                return xyz(mix(road.a + l0 * x, road.b + l1 * x, t), mix(ya, yb, t));
            };
            const auto a = at(edge, start), b = at(edge, end), c = at(out, start), e = at(out, end);
            mesh.quad(a, b, b + crown, a + crown, concrete, Concrete, -n);
            mesh.quad(a + crown, b + crown, e + crown, c + crown, lip, Concrete, up);
            mesh.quad(c, e, e + crown, c + crown, concrete, Concrete, n);
            // Nothing goes on from a parapet at the mouth: its end is seen.
            if (opensA)
                mesh.quad(a, c, c + crown, a + crown, concrete, Concrete, -xyz(d));
            if (opensB)
                mesh.quad(b, e, e + crown, b + crown, concrete, Concrete, xyz(d));
        }
        if (road.embankment) {
            const auto p = road.a + l0 * out, q = road.b + l1 * out;
            mesh.quad(xyz(p, ya - DECK_SLAB_M), xyz(q, yb - DECK_SLAB_M),
                      xyz(q, std::min(yb - girder, city.terrainHeight(q) - .6f)),
                      xyz(p, std::min(ya - girder, city.terrainHeight(p) - .6f)), rgb(0xaaa796), Concrete, n);
            continue;
        }
        if (bottom < outer)
            section(out, -DECK_SLAB_M, foot, -DECK_SLAB_M, -up, rgb(0x878c88));
        if (girder > DECK_SLAB_M) {
            section(foot, -DECK_SLAB_M, foot, -girder, n, steel, Matte);
            section(foot, -girder + .12f, foot + side * .14f, -girder + .12f, up, steel, Matte);
            section(foot + side * .14f, -girder + .12f, foot + side * .14f, -girder, n, rgb(0x405254), Matte);
        }
        const float marker = road.station + std::fmod(20.f - std::fmod(road.station, 20.f), 20.f);
        const float offset = marker - road.station;
        if (road.deck && offset >= road.length() * start && offset < road.length() * end) {
            const float t = offset / road.length();
            const auto p = mix(road.a + l0 * edge, road.b + l1 * edge, t);
            const auto at = xyz(p, mix(ya, yb, t) + .74f) - n * .02f;
            mesh.box(at, d, .045f, .12f, .22f, side > 0 ? rgb(0xffbe51) : rgb(0xeee9d6), PaintLine);
        }
    }
    const float flange = bottom + (girder > DECK_SLAB_M ? .14f : 0.f);
    section(-flange, -girder, flange, -girder, -up, rgb(0x596968), Matte);
}
} // namespace tokyo
