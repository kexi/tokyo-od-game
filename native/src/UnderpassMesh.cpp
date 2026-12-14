#include "Geometry.hpp"

namespace tokyo {
namespace {
constexpr F3 up{0, 1, 0};
const auto stone = rgb(0x929590), steel = rgb(0x727c7f), kerb = rgb(0xd1d0c8);

void fence(Mesh& mesh, F3 a, F3 b, Point out, float distance) {
    const auto n = xyz(out);
    mesh.quad(a - up * .2f, b - up * .2f, b + up * .35f, a + up * .35f, stone, Concrete, n);
    const auto u = a - n * .31f, v = b - n * .31f;
    mesh.quad(u - up * .2f, v - up * .2f, v + up * .35f, u + up * .35f, stone, Concrete, -n);
    mesh.quad(u + up * .35f, v + up * .35f, b + up * .35f, a + up * .35f, kerb, Concrete, up);
    mesh.quad(a - up * .2f, u - up * .2f, u + up * .35f, a + up * .35f, stone, Concrete);
    mesh.quad(b - up * .2f, v - up * .2f, v + up * .35f, b + up * .35f, stone, Concrete);
    const auto middle = (a + b) * .5f;
    const auto dir = unit(Point{b.x - a.x, b.z - a.z});
    for (float h : {.59f, .91f}) {
        const auto offset = up * h - n * .12f;
        mesh.pole(a + offset, b + offset, h < .8f ? .035f : .052f, kerb, Rail, 6);
    }
    if (distance > 390)
        return;
    const auto count = std::max(1, int(std::ceil(simd_distance(a, b) / 2.5f)));
    for (int j = 0; j < count; ++j) {
        const auto p = a + (b - a) * (float(j) / count) - n * .18f;
        mesh.box(p + up * .34f, dir, .09f, .62f, .11f, steel, Rail);
    }
    mesh.box(middle + up * .56f - n * .09f, dir, .045f, .075f, .28f, rgb(0xef942a), PaintLine);
}

void sideWall(Mesh& mesh, const Road& r, Point a, Point b, Point out, float distance) {
    const auto lo = xyz(a, r.y0 - .1f), hi = xyz(b, r.y1 - .1f);
    const auto topA = xyz(a, r.rim0), topB = xyz(b, r.rim1);
    const auto n = xyz(out);
    mesh.quad(lo, hi, topB, topA, rgb(r.underground ? 0x545858 : 0x979892), Concrete, n);
    const auto strip = [&](float base, float height, F4 color) {
        const auto u = lo + up * base + n * .018f, v = hi + up * base + n * .018f;
        mesh.quad(u, v, v + up * height, u + up * height, color, Concrete, n);
    };
    strip(.12f, .52f, rgb(0x767979));
    strip(.64f, .09f, rgb(0xd4d3c6));
    if (!r.underground)
        fence(mesh, topA, topB, out, distance);
    const bool nearby = distance < 460;
    if (!nearby)
        return;
    const int count = std::max(1, int(std::ceil(r.length() / 4.f)));
    for (int i = 0; i < count; ++i) {
        const float f = float(i) / count;
        const auto foot = lo + (hi - lo) * f + n * .008f;
        const auto rim = topA + (topB - topA) * f + n * .008f;
        if (rim.y - foot.y < .75f)
            continue;
        const auto v = xyz(r.direction()) * .016f;
        mesh.quad(foot - v, foot + v, rim + v, rim - v, rgb(0x616666), Concrete, n);
    }
    if (r.underground) {
        const auto d = xyz(r.direction()) * std::min(1.6f, r.length() * .4f);
        const auto p = (lo + hi) * .5f + n * .058f + up * 3.69f;
        mesh.quad(p - d, p + d, p + d + up * .17f, p - d + up * .17f, rgb(0xffe4c2), RoadLight, n);
    }
}
} // namespace

void drawUnderpass(Mesh& mesh, const City& city, const Road& r, int asphalt, float distance) {
    const auto [a, b, c, d] = city.cutOutline(r);
    const auto l = left(r.direction());
    const auto normal = simd_normalize(up - xyz(r.direction()) * ((r.y1 - r.y0) / r.length()));
    auto strip = [&](float u, float v, float y, F4 color, uint32_t kind) {
        mesh.quad(xyz(mix(a, b, u), r.y0 + y), xyz(mix(a, b, v), r.y0 + y), xyz(mix(d, c, v), r.y1 + y),
                  xyz(mix(d, c, u), r.y1 + y), color, kind, normal, kind == Asphalt ? asphalt : 0);
    };
    strip(0, 1, r.pavementLift(), rgb(r.underground ? 0x65686b : 0x808387), Asphalt);
    const int lanes = std::max(1, r.forward + r.backward);
    for (int i = 0; i <= lanes; ++i) {
        const bool median = i == r.forward && r.backward && i > 0;
        const float f = .035f + .93f * i / lanes;
        const float half = (median ? .13f : .065f) / r.width;
        strip(f - half, f + half, .04f, rgb(median ? 0xf2ae34 : 0xe4e4db), PaintLine);
    }
    sideWall(mesh, r, a, d, -l, distance);
    sideWall(mesh, r, b, c, l, distance);
    if (!r.underground)
        return;
    const auto topA = xyz(a, r.rim0 - .58f), topB = xyz(b, r.rim0 - .58f);
    const auto topC = xyz(c, r.rim1 - .58f), topD = xyz(d, r.rim1 - .58f);
    mesh.quad(topA, topB, topC, topD, rgb(0x49494b), Concrete, -up);
    for (int sign : {1, -1}) {
        const auto& n = city.graph.nodes[r.endNode(sign)];
        const bool portal = std::any_of(n.out.begin(), n.out.end(),
                                        [&](Step step) { return !city.graph.roads[step.edge].underground; });
        if (!portal)
            continue;
        const auto u = sign == 1 ? topC : topA, v = sign == 1 ? topD : topB;
        mesh.quad(u, v, v + up * .58f, u + up * .58f, stone, Concrete, xyz(r.direction(sign)));
        fence(mesh, u + up * .58f, v + up * .58f, r.direction(sign), distance);
    }
}
} // namespace tokyo
