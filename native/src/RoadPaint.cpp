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
void RoadPaint::clearTerrain(std::span<Mesh*> terrain) {
    // A road can cross a coarse DEM triangle without touching any corner.
    // Both elevations are affine, so their largest difference is at one
    // of the vertices of their exact overlap in the xz plane.
    const auto key = [](F3 p) { return packedKey(int(std::round(p.x * 100)), int(std::round(p.z * 100))); };
    std::unordered_map<uint64_t, float> drops;
    for (const auto* mesh : terrain) {
        for (size_t k = 0; k + 2 < mesh->indices.size(); k += 3) {
            const auto at = [&](int j) { return mesh->vertices[mesh->indices[k + j]].p; };
            const auto a = at(0), b = at(1), c = at(2);
            const auto normal = simd_cross(b - a, c - a);
            const bool vertical = std::abs(normal.y) < .0001f;
            if (vertical)
                continue;
            const auto grad = normal / normal.y;
            const auto lo = simd_min(a, simd_min(b, c)), hi = simd_max(a, simd_max(b, c));
            const float radius = .5f * std::max(hi.x - lo.x, hi.z - lo.z);
            const auto mid = (hi + lo) * .5f;
            const auto outer = [&](F3 d) { return F3{-d.z, 0, d.x} * (normal.y > 0 ? 1.f : -1.f); };
            const auto ab = outer(b - a), bc = outer(c - b), ca = outer(a - c);
            float drop = 0;
            ++stamp;
            index.visit({mid.x, mid.z}, radius, [&](int i) {
                auto& road = patches[i];
                if (road.visit == stamp)
                    return;
                road.visit = stamp;
                const auto minimum = simd_min(road.a, simd_min(road.b, road.c));
                const auto maximum = simd_max(road.a, simd_max(road.b, road.c));
                const bool clear = minimum.y > hi.y + .05f || maximum.y < lo.y - 1.35f || maximum.x < lo.x ||
                                   minimum.x > hi.x || maximum.z < lo.z || minimum.z > hi.z;
                if (clear)
                    return;
                const Footprint tri{{road.a - a, road.b - a, road.c - a}, 3};
                const auto overlap = tri.clip(ab, 0).clip(bc, simd_dot(bc, b - a)).clip(ca, 0);
                for (size_t j = 0; j < overlap.size; ++j) {
                    const float delta = -simd_dot(grad, overlap.points[j]) + .045f;
                    const bool atGrade = delta > drop && delta < 1.35f;
                    if (atGrade)
                        drop = delta;
                }
            });
            if (drop <= 0)
                continue;
            for (const auto p : {a, b, c}) {
                auto& largest = drops[key(p)];
                largest = std::max(largest, drop);
            }
        }
    }
    // Adjacent grid cells duplicate their border vertices. Lower them by
    // the same amount or the correction itself opens a crack.
    if (drops.empty())
        return;
    for (auto* mesh : terrain)
        for (auto& v : mesh->vertices) {
            const auto found = drops.find(key(v.p));
            if (found != drops.end())
                v.p.y -= found->second;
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
