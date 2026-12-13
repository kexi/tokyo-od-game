#include "RoadPaint.hpp"

namespace tokyo {
StreetCorner streetCorner(const Graph& graph, const Road& road, int node) {
    const Point normal = left(road.direction());
    const auto& links = graph.nodes[node].out;
    if (links.size() != 2)
        return {normal};
    const auto step = &graph.roads[links[0].edge] == &road ? links[1] : links[0];
    const auto& next = graph.roads[step.edge];
    const auto inward = road.direction(road.from == node ? 1 : -1);
    const auto following = next.direction(step.sign);
    const float cosine = clamp(dot(inward, following), -1.f, 1.f);
    if (cosine > std::cos(rules::BEND_TRIM_LEAST * rad))
        return {normal};
    // Projection on the other ray gives cot(alpha / 2), signed for the
    // inside edge. A short segment must never fold its own asphalt over.
    const float ratio = dot(normal, following) / (1 - cosine);
    const bool fits =
        std::abs(ratio) * road.width <= road.length() && std::abs(ratio) * next.width <= next.length();
    // Where the asphalt is already mitred the painted line meets it exactly.
    const bool miter = cosine < -.04f && fits;
    if (miter)
        return {normal + inward * ratio};
    const bool trim = cosine > std::cos(rules::BEND_TRIM_ANGLE * rad);
    return {normal, trim ? ratio : 0.f, road.length() * .5f};
}
namespace {
struct Footprint {
    // Each half-plane can add at most one vertex to a convex polygon.
    std::array<F3, 7> points{};
    size_t size = 0;
    Footprint clip(F3 axis, float bound) const {
        Footprint next;
        if (size < 3)
            return next;
        F3 a = points[size - 1];
        float u = simd_dot(axis, a) - bound;
        for (size_t i = 0; i < size; ++i) {
            const F3 b = points[i];
            const float v = simd_dot(axis, b) - bound;
            const bool crosses = (u > 0 && v < 0) || (v > 0 && u < 0);
            if (crosses)
                next.points[next.size++] = a + (b - a) * (u / (u - v));
            if (v <= 0)
                next.points[next.size++] = b;
            a = b;
            u = v;
        }
        return next;
    }
};
} // namespace
void RoadPaint::add(const Mesh& mesh, Surface surface) {
    for (size_t i = 0; i + 2 < mesh.indices.size(); i += 3) {
        const auto& v = mesh.vertices[mesh.indices[i]];
        if (v.kind != surface)
            continue;
        const F3 a = v.p, b = mesh.vertices[mesh.indices[i + 1]].p, c = mesh.vertices[mesh.indices[i + 2]].p;
        const auto lo = simd_min(a, simd_min(b, c)), hi = simd_max(a, simd_max(b, c));
        index.add(int(patches.size()), {lo.x, lo.z}, {hi.x, hi.z});
        patches.push_back({a, b, c});
    }
}
bool RoadPaint::stripe(Mesh& target, Point start, Point end, float width, F4 color, float surface,
                       Surface material) {
    const auto begin = target.vertices.size();
    const auto mid = (start + end) * .5f;
    const auto dir = unit(end - start);
    const auto x = xyz(dir), z = xyz(left(dir));
    const float half = distance(end, start) * .5f, side = width * .5f;
    const auto offset = xyz(mid);
    constexpr F3 up{0, 1, 0};
    ++stamp;
    index.visit(mid, half + side, [&](int id) {
        auto& patch = patches[id];
        if (patch.visit == stamp)
            return;
        patch.visit = stamp;
        const Footprint plane{{patch.a - offset, patch.b - offset, patch.c - offset}, 3};
        const auto polygon = plane.clip(x, half).clip(-x, half).clip(z, side).clip(-z, side);
        if (polygon.size < 3)
            return;
        // This is a ground crossing. Its footprint can also intersect the
        // expressway above or the lower carriageway under a portal.
        const bool otherLevel = std::abs(polygon.points.front().y - surface) > 1.7f;
        if (otherLevel)
            return;
        const auto origin = offset + up * (material == PaintLine ? .019f : rules::TACTILE_LIFT);
        for (size_t i = 2; i < polygon.size; ++i)
            target.tri(polygon.points.front() + origin, polygon.points[i - 1] + origin,
                       polygon.points[i] + origin, color, material, up);
    });
    if (material != PaintLine) {
        // Fragments of one tile can be on several pavement triangles.
        // Keep the dots and bars aligned across those triangle boundaries.
        for (size_t i = begin; i < target.vertices.size(); ++i) {
            auto& vertex = target.vertices[i];
            const auto local = vertex.p - offset;
            vertex.uv = {.5f + simd_dot(local, z) / width, .5f + simd_dot(local, x) / (2 * half)};
        }
    }
    return target.vertices.size() > begin;
}
} // namespace tokyo
