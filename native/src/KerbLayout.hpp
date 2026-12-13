#pragma once
#include "City.hpp"
#include "KerbsideRules.hpp"

namespace tokyo::kerbside {
class Layout {
    Grid occupied{8}, crossings{16}, trees{10}, walking{14};

  public:
    static constexpr float range = 590;
    City& city;
    Ring stations, stops;
    Layout(City& region, const Catalog& data);
    bool clear(Point p, float margin) const;
    bool fits(const Item& item) const;
    void install(Item item);
    Item object(const Part& part, Point p, Point front, unsigned seed, float stretch = 1) const;
    float stationDistance(Point p) const;
    void stationFacilities();
    void guardRails();
};
} // namespace tokyo::kerbside
