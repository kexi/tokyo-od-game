#pragma once
#include "Collision.hpp"
#include "Core.hpp"

namespace tokyo {
struct City;
struct Catalog;
namespace kerbside {
struct Part {
    const char *id, *model;
    float width, depth, height, range;
    std::span<const unsigned> tints;
    // Whether a car strikes it on the Web (kerbside.ts SOLID).
    bool collides;
};
struct Shares {
    float vending, bikes, car, plants, aircon, garbage, nobori, board, postbox;
};
struct Item {
    const Part* part;
    Point p, front;
    float y;
    unsigned tint;
    float stretch = 1;
    float rise = 0, apron = 0;
    bool onApron(Point point) const;
    Point baseCenter() const { return p + front * (apron * .5f); }
    float baseDepth() const { return part->depth + apron; }
    float width() const { return part->width * stretch; }
    bool overhead() const;
    bool solid() const;
    Struck struckAs() const;
    std::array<Point, 4> corners() const;
};
void alignFrontages(City& city);
void furnish(City& city, const Catalog& catalog);
} // namespace kerbside
} // namespace tokyo
