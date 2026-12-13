#pragma once
#include "City.hpp"

namespace tokyo {
struct CrossingMouth {
    Point center, across;
    float reach;
    bool contains(Point p, float radius) const;
};

class Kerbs {
    const City& city;
    vector<CrossingMouth> mouths;
    Grid grid{32};

  public:
    explicit Kerbs(const City& c);
    float across(Point center, Point out, float halfWidth, float laneEdge, float setback, float least) const;
    bool clear(Point p, float radius) const;
};
} // namespace tokyo
