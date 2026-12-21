#pragma once
#include "EntranceBoards.hpp"
#include "GuidePlan.hpp"
#include "UtilityPoles.hpp"
#include <map>

namespace tokyo {
struct SignalModel {
    struct Lens {
        float x, y, z;
        unsigned color;
    };
    std::array<Lens, 3> lenses{};
    float height = 0, scale = 1, offset = 0, hang = 0;
};
struct StreetAssets {
    explicit StreetAssets(const fs::path& root);
    SignalModel vehicle, walking;
    std::map<string, string, std::less<>> faces;
};
struct StreetPost {
    Point p, facing;
    float foot, top;
    string kind;
};
struct StreetSign {
    Point p, dir;
    float y, size;
    string face;
};
struct SignalSitePlan {
    Point base, center, dir;
    float y;
    int controller, source;
    bool pedestrian;
};
struct StreetPlan {
    static constexpr float islandRadius = .7f;
    // The 歩行者用信号 stand by the 横断歩道 this near the City's centre, the nearest end of the posts'
    // reaches (the vehicles' signals end at 490 m, the signs and lamps at 510).
    static constexpr float walkHeadReach = 440;
    vector<Point> signalIslands;
    vector<StreetPost> posts;
    vector<StreetSign> signs;
    vector<SignalSitePlan> heads;
    vector<GuideBoard> guides;
    // The 103-A・104 before the 都市高速's entrances.
    vector<entrance::StreetBoard> entranceBoards;
    // The 電柱, planned before every post above, which keeps off them, and stood after them, before
    // the kerbside (City.cpp). Pole i stands as posts[utilityFrom + i] once poles::install() has run.
    poles::Plan utility;
    size_t utilityFrom = 0;
    Grid feet{8};
    bool free(Point p, float radius) const;
};
// The signals, signs, lamps and guide boards round the City's centre, each kept off the `utility`
// poles, which the plan carries on.
StreetPlan planStreet(const City& city, const Catalog& catalog, poles::Plan utility = {});
} // namespace tokyo
