#pragma once
#include "Geometry.hpp"

namespace tokyo {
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
    void add(const Mesh& mesh);
    void stripe(Mesh& target, Point start, Point end, float width, F4 color, float surface);
};
} // namespace tokyo
