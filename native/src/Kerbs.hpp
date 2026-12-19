#pragma once
#include "Core.hpp"
#include "StreetRules.hpp"

namespace tokyo {
struct City;
struct CrossingMouth {
    Point center, across;
    float reach;
    std::array<float, 2> begins, flat;
    // A planned sidewalk's end has no crossing: it is lowered like one, without tactile blocks.
    bool tactile = true;
    bool contains(Point p, float radius) const;
    float height(Point p) const;
};

struct TactileBlock {
    Point center, outward;
    bool bars;
    std::array<Point, 4> corners() const;
};

class Kerbs {
    vector<CrossingMouth> mouths;
    Grid grid{32};

  public:
    // The junction asphalt sits highest. Its crossing paint must stay below the waiting strip.
    static constexpr float roadLift = .035f;
    Kerbs() = default;
    explicit Kerbs(const City& city);
    bool clear(Point p, float radius) const;
    float height(Point p) const;
    vector<Ring> split(const Ring& piece) const;
    vector<TactileBlock> blocks(const City& city) const;
    const auto& crossings() const { return mouths; }
};
} // namespace tokyo
