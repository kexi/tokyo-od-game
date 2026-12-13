#pragma once
#include "Core.hpp"
#include "StreetRules.hpp"
#include <functional>

namespace tokyo {
struct City;
struct Catalog;
struct GuideName {
    string ja, en;
};
struct GuidePlace {
    GuideName name;
    Point p;
    int rank;
    string refs;
};
struct GuideRoad {
    GuideName name;
    int rank;
    string refs;
    Ring path;
};
struct GuideDestination {
    Point p, dir;
    GuideName names;
    string ref;
};
struct GuideNetwork {
    vector<GuideRoad> roads;
    vector<GuideDestination> mapped;
    vector<GuidePlace> crossings;
};
struct GuideExit {
    float angle;
    GuideName name, second, street;
    string shield;
};
struct GuideBoard {
    static constexpr float width = 4.8f, height = 2.4f;
    static constexpr float poleHeight = rules::OVERHEAD_BOTTOM + height + .3f;
    static constexpr float offset = rules::guidePoleRadius + rules::BOARD_GAP + width * .5f;
    Point pole, travel, axis, target;
    float base, before, setback;
    bool kerb;
    vector<GuideExit> exits;
    Point center() const { return pole - left(travel) * offset; }
};
constexpr size_t guidePages = 24, guidesPerPage = 2;
using PoleCheck = std::function<bool(Point, float)>;
vector<GuideBoard> planGuides(const City& city, const Catalog& catalog, const PoleCheck& clear);
} // namespace tokyo
