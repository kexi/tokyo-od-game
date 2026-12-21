#pragma once
#include "City.hpp"
#include "Data.hpp"
#include "DeckCuts.hpp"

namespace tokyo {
struct DeckProfile {
    float length, first, last, grade0, grade1;
    float height(float t) const;
    double deviation(int count) const;
    int pieces() const;
};
// Cuts the tile's chunks into deck pieces and registers each chunk once in `index`; every piece keeps
// its chunk's index (Road::chunk). The points of the raised decks within the city's reach go to `cuts`.
void loadDecks(const Json& tile, Point center, vector<Road>& roads, vector<DeckPier>& piers, DeckIndex& index,
               DeckCuts& cuts);
} // namespace tokyo
