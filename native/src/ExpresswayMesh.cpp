#include "ExpresswayMesh.hpp"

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
void drawDeck(Mesh& mesh, const City& city, const Road& road, Point l0, Point l1, float ya, float yb) {
    constexpr F3 up{0, 1, 0};
    using namespace rules;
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
    // At a ramp foot, the last station lies on the crossing street's axis.
    // The slab continues to it, but a parapet there would span a live lane.
    const auto trim = [&](int node, int sign) {
        if (!road.deck || road.underground)
            return 0.f;
        const auto& legs = city.graph.nodes[node].out;
        const bool surface = std::any_of(legs.begin(), legs.end(),
                                         [&](Step s) { return city.graph.roads[s.edge].layer() == 0; });
        if (!surface)
            return 0.f;
        const int pieces = std::max(1, int(std::ceil(road.length() / .25f)));
        for (int i = 0; i < pieces; ++i) {
            const float t = float(i) / pieces;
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
    const float start = trim(road.from, 1), end = 1 - trim(road.to, -1);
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
            if (start > 0)
                mesh.quad(a, c, c + crown, a + crown, concrete, Concrete, -xyz(d));
            if (end < 1)
                mesh.quad(b, e, e + crown, b + crown, concrete, Concrete, xyz(d));
        }
        if (road.underground) {
            const float ha =
                road.tunnel ? 6.2f
                            : std::max(PARAPET_HEIGHT, city.terrainHeight(road.a + l0 * out) - ya + .05f);
            const float hb =
                road.tunnel ? 6.2f
                            : std::max(PARAPET_HEIGHT, city.terrainHeight(road.b + l1 * out) - yb + .05f);
            mesh.quad(xyz(road.a + l0 * edge, ya + PARAPET_HEIGHT),
                      xyz(road.b + l1 * edge, yb + PARAPET_HEIGHT), xyz(road.b + l1 * edge, yb + hb),
                      xyz(road.a + l0 * edge, ya + ha), rgb(0x9d9283), Concrete, -n);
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
    if (road.tunnel)
        section(-half, 6.2f, half, 6.2f, -up, rgb(0x716859));
}
} // namespace tokyo
