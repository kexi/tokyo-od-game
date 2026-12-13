#pragma once
#include "Core.hpp"
namespace tokyo {
// A clockwise convex hole has its interior on the negative cross-product side.
inline void subtract(Ring polygon, std::span<const Point> hole, vector<Ring>& pieces) {
    for (size_t side = 0; side < hole.size() && polygon.size() >= 3; ++side) {
        const auto a = hole[side], d = hole[(side + 1) % hole.size()] - a;
        Ring within, outside;
        Point p = polygon.back();
        float u = cross(d, p - a);
        for (const auto& q : polygon) {
            const float v = cross(d, q - a);
            const bool crosses = (v > 0) != (u > 0);
            if (crosses) {
                const auto point = mix(p, q, u / (u - v));
                within.push_back(point);
                outside.push_back(point);
            }
            (v > 0 ? outside : within).push_back(q);
            u = v;
            p = q;
        }
        if (outside.size() >= 3)
            pieces.push_back(std::move(outside));
        polygon = std::move(within);
    }
}

inline void cutOut(vector<Ring>& visible, std::span<const Point> hole) {
    vector<Ring> output;
    for (auto& ring : visible) {
        bool separate = false;
        for (size_t k = 0; k < hole.size() && !separate; ++k) {
            const auto start = hole[k], d = hole[(k + 1) % hole.size()] - start;
            separate =
                std::all_of(ring.begin(), ring.end(), [&](Point p) { return cross(d, p - start) >= 0; });
        }
        if (separate)
            output.push_back(std::move(ring));
        else
            subtract(std::move(ring), hole, output);
    }
    visible = std::move(output);
}
} // namespace tokyo
