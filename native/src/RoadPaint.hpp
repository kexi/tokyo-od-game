#pragma once
#include "Geometry.hpp"

namespace tokyo {
struct StreetCorner {
    Point across;
    float inside = 0, cap = 0;
    float trim(float offset) const { return clamp(inside * offset, 0.f, cap); }
};
StreetCorner streetCorner(const Graph& graph, const Road& road, int node);
// Surveyed polygons, road ribbons and junction fans can all overlap. Project
// onto the actual triangles so the depth test selects the exposed paint.
class RoadPaint {
    struct Patch {
        F3 a, b, c;
        size_t visit = 0;
    };
    vector<Patch> patches;
    Grid index{12};
    size_t stamp = 0;

  public:
    void add(const Mesh& mesh, Surface surface = Asphalt);
    void clearTerrain(std::span<Mesh*> terrain);
    bool stripe(Mesh& target, Point start, Point end, float width, F4 color, float surface,
                Surface material = PaintLine);
};
} // namespace tokyo
