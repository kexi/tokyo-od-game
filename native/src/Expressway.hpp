#pragma once
#include "City.hpp"
#include "Data.hpp"

namespace tokyo {
struct DeckProfile {
    float length, first, last, grade0, grade1;
    float height(float t) const;
    double deviation(int count) const;
    int pieces() const;
};
void loadDecks(const Json& tile, Point center, vector<Road>& roads, vector<DeckPier>& piers);
} // namespace tokyo
