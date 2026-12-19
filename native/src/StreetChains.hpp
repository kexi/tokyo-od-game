#pragma once
#include "Core.hpp"
#include <functional>

namespace tokyo {
struct Graph;
struct Road;

// One street between junctions. The graph cuts every surveyed line into short pieces (City.cpp,
// 18 m), so a rule that walks a street (a planned 歩道, a line of 電柱) follows the pieces joined at a
// node of two roads: the roads in order, the nodes they pass (first … last) and the drawn polyline.
struct Chain {
    vector<int> roads, nodes;
    Ring points;
    vector<float> at;
    int first = -1, last = -1;
    float length() const { return at.back(); }
    Point sample(float s) const {
        s = clamp(s, 0.f, length());
        const auto i = size_t(std::upper_bound(at.begin(), at.end(), s) - at.begin());
        const size_t j = std::clamp<size_t>(i, 1, points.size() - 1);
        const float span = std::max(at[j] - at[j - 1], 1e-6f);
        return mix(points[j - 1], points[j], (s - at[j - 1]) / span);
    }
    // A central difference keeps the strip's two edges smooth through the bends between pieces.
    Point direction(float s) const {
        const float a = std::max(0.f, s - 1), b = std::min(length(), s + 1);
        return unit(sample(b) - sample(a));
    }
};

// The chains of the roads `street` admits, each joined across a node of exactly two roads where
// `same` holds for the road and the next. A chain starts wherever the walk back from the lowest
// numbered road stops, so its direction follows the graph's numbering (UtilityPoles.cpp fixes one).
vector<Chain> chains(const Graph& graph, const std::function<bool(const Road&)>& street,
                     const std::function<bool(const Road&, const Road&)>& same);
} // namespace tokyo
