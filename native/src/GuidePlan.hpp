#pragma once
#include "Core.hpp"
#include "StreetRules.hpp"
#include <functional>

namespace tokyo {
struct City;
struct Catalog;
struct Road;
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
    bool hasStreetName() const {
        return rank > 0 && (name.ja.ends_with("通り") || name.ja.ends_with("街道") ||
                            name.ja.ends_with("大通") || name.ja.ends_with("新道"));
    }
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
constexpr size_t guidePages = 24, guidesPerPage = 2, extraMapPages = 8;
// The most 103-A・104 a City stands (EntranceBoards.hpp), one page each: the data has three entrances.
constexpr size_t entrancePages = 6;
constexpr size_t signPages = guidePages + entrancePages + extraMapPages;
constexpr size_t sheetCount(size_t guides) {
    return (guides + guidesPerPage - 1) / guidesPerPage;
}
using PoleCheck = std::function<bool(Point, float)>;
// Where a guide sign's pole stands beside `p` on the axis of `road`, `out` across to the driver's left:
// GUIDE_POLE_KERB behind the surveyed kerb, or behind the road's width where none is surveyed.
struct KerbFoot {
    Point p;
    float base = 0;
    // From the kerb line to the pole.
    float setback = 0;
    bool kerb = false;
};
std::optional<KerbFoot> kerbFoot(const City& city, const Road& road, Point p, Point out);
// The ground a post stands on at `p`, a drawn 歩道's top included.
float footHeight(const City& city, Point p);
vector<GuideBoard> planGuides(const City& city, const Catalog& catalog, const PoleCheck& clear);
} // namespace tokyo
