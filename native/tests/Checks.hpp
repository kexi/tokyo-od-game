#pragma once
#include <stdexcept>

namespace tokyo {
struct Catalog;
struct City;
} // namespace tokyo

inline void require(bool condition, const char* what) {
    if (!condition)
        throw std::runtime_error(what);
}

void checkPhysics(const tokyo::Catalog& catalog);
void checkCollisions(const tokyo::Catalog& catalog, tokyo::City& city);
tokyo::City straightRoad(float width = 12);

struct BendTrial {
    bool complete = false;
    int ticks = 0;
    float peakError = 0, peakSteerRate = 0;
    double totalError = 0;
};
BendTrial bendTrial(float radius, float speed, float arc, float rain);
