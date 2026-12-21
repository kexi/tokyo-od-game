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
    // A shore wall's face (WallSteps in water.ts): from below the low water up to the wet line in
    // the wet colour, then concrete up to the top, which clears the basin's spring high water.
    struct Face {
        float bottom, wet, top;
    };
    // The nearest water within a radius: its basin, its closest point and how far that is (0 on it).
    struct Nearest {
        int basin;
        Point at;
        float distance;
    };
    Grid index{24};
    Grid shores{16};
    vector<Patch> patches;
    vector<Shore> banks;
    vector<float> levels;
    // How much of the tide each basin takes (by the index of levels): 1 for the tidal lowlands and
    // the open water, 0 where the bank set the level (Web: tide in waterGeometry.ts, without the
    // gauges that taper it up the rivers, so only these two values).
    vector<float> tides;
    void build(const City& city);
    int basin(Point p) const;
    std::optional<float> level(Point p) const;
    float tide(int id) const { return tides[size_t(id)]; }
    // The spring high water of a basin: its mean level raised by its share of the tide's amplitude.
    float high(int id) const;
    // A wall on a basin's shore where the drawn ground at the wall's top is `ground`.
    Face face(int id, float ground) const;
    std::optional<Nearest> nearby(Point p, float radius) const;
    float bankHeight(Point p, float source) const;
    bool clip(const Footprint& triangle, vector<Ring>& land) const;
};
float deckProfile(float bankA, float bankB, float water, float length, float along);
void removeViaductPavement(City& city, std::span<const Road> roads);
void fitRiverCrossings(City& city);
} // namespace tokyo
