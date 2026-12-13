#pragma once
#include "Core.hpp"
namespace tokyo {
struct City;
struct Road;
struct Waterways {
    using Footprint = std::array<Point, 3>;
    struct Patch {
        Footprint points;
        Box box;
        int basin;
    };
    struct Shore {
        static constexpr float capWidth = .42f;
        Point a, b, out;
        int basin;
        float topA = 0, topB = 0;
        Point backA{}, backB{};
    };
    Grid index{24};
    Grid shores{16};
    vector<Patch> patches;
    vector<Shore> banks;
    vector<float> levels;
    void build(const City& city);
    int basin(Point p) const;
    std::optional<float> level(Point p) const;
    float bankHeight(Point p, float source) const;
    bool clip(const Footprint& triangle, vector<Ring>& land) const;
};
float deckProfile(float bankA, float bankB, float water, float length, float along);
void removeViaductPavement(City& city, std::span<const Road> roads);
void fitRiverCrossings(City& city);
} // namespace tokyo
