#pragma once
#include "City.hpp"
#include "Data.hpp"
#include <chrono>
#include <functional>

namespace tokyo {
// A point over an elevated deck's whole width with the height of the girder's soffit under it and of its
// road (src/world/deckCuts.ts).
struct DeckCut {
    Point p;
    float soffit = 0, road = 0;
};
// The points of one chunk: across the deck out past the 壁高欄, every CUT_STEP_M or closer along it. On an
// embankment, which is walled down to the ground, the soffit is no higher than the ground. None on a
// tunnel or a cut: the buildings over it stand on the ground (expresswayDeck.ts announceCuts).
vector<DeckCut> deckCutPoints(const Json& chunk);

// What stands into the elevated decks is cut down below them (src/world/buildingCut.ts).
class DeckCuts {
    vector<DeckCut> points;
    Grid cells{32};

  public:
    // What finding the points took, for the log (City.cpp architecture).
    std::chrono::steady_clock::duration spent{};
    // The points of a chunk that `within` takes.
    void add(const Json& chunk, const std::function<bool(Point)>& within);
    size_t size() const { return points.size(); }
    // The points within `reach` of `p` (buildings.ts decksNear): what the rooftops judge their parts by.
    vector<DeckCut> near(Point p, float reach) const;
    // Lowers a building whose roof covers a point of a deck and rises above its soffit to
    // CLEARANCE_M under the lowest such soffit, walls and roof alike, and tells whether it did. One
    // whose lowest point clears the deck's road by 4.5 m spans it and is left, and so is a
    // building with no surveyed faces (City.cpp extrude).
    bool lower(Building& building) const;
};
} // namespace tokyo
