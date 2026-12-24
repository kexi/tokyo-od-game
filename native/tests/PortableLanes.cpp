#include "Checks.hpp"
#include "City.hpp"
#include "Clock.hpp"
#include "Orbis.hpp"
#include "StreetRules.hpp"
#include "Tiles.hpp"
#include <iostream>
#include <set>
#include <tuple>

using namespace tokyo;
namespace fs = std::filesystem;

namespace {
// The road whose lanes come nearest `p` (City::roadGap's measure), for telling why a tripod stands there.
struct Nearest {
    int edge = -1;
    float gap = 100;
};
Nearest nearestLanes(const City& city, Point p) {
    Nearest out;
    city.graph.edges.visit(p, 21, [&](int id) {
        const auto& road = city.graph.roads[size_t(id)];
        if (road.layer() != 0 || road.underground)
            return;
        const float gap = distance(p, nearest(p, road.a, road.b)) - road.laneSpan() * .5f;
        if (gap < out.gap)
            out = {id, gap};
    });
    return out;
}
} // namespace

// Every 可搬式 unit of `days` game days from 2026-01-01 on the saved surveys of every departure, as the
// desktop's City places them (planPortable after the street's posts, with the fixed devices' and signs' feet
// of layout): none may stand in a lane or nearer one than LANE_CLEAR, the street audit's margin for a post
// (Automation.cpp auditStreet). Each one that does is a line naming the road whose lanes it is in.
void checkPortableLanes(const Catalog& catalog, const fs::path& tiles, int days) {
    Stream stream(catalog, tiles, true);
    size_t units = 0, inLanes = 0, nearLanes = 0, cities = 0;
    std::set<std::tuple<size_t, long, long>> places;
    float least = 100;
    for (size_t si = 0; si < catalog.starts.size(); ++si) {
        const auto& start = catalog.starts[si];
        Survey data = stream.load(start.p);
        if (!data.online())
            continue;
        const City city(catalog, start.p, std::move(data), 780, 1);
        ++cities;
        std::vector<Point> devicePosts;
        for (const auto& post : orbis::layout(city, city.orbis, orbis::Kit{}).posts)
            if (post.roadside)
                devicePosts.push_back(post.p);
        for (int d = 0; d < days; ++d) {
            const Date day = addDays({2026, 1, 1}, d);
            for (const auto& unit : orbis::planPortable(city, day, catalog.schools, devicePosts)) {
                ++units;
                const Point p = *unit.stand;
                const float gap = city.roadGap(p);
                least = std::min(least, gap);
                const bool isNear = gap < rules::LANE_CLEAR;
                if (!isNear)
                    continue;
                ++nearLanes;
                inLanes += size_t(gap < 0);
                places.insert({si, std::lround(p.x * 10), std::lround(p.z * 10)});
                const auto hit = nearestLanes(city, p);
                const auto& road = city.graph.roads[size_t(hit.edge)];
                const auto& own = city.graph.roads[size_t(unit.edge)];
                const Geo geo = unproject(p);
                std::cout << Json{{"event", "portable_lanes_unit"},
                                  {"start", si},
                                  {"day", formatDate(day)},
                                  {"id", unit.id},
                                  {"lat", geo.lat},
                                  {"lon", geo.lon},
                                  {"gapM", gap},
                                  {"ownEdge", unit.edge},
                                  {"ownWidthM", own.width},
                                  {"edge", hit.edge},
                                  {"sameChain",
                                   city.graph.chainOf(hit.edge).chain == city.graph.chainOf(unit.edge).chain},
                                  {"widthM", road.width},
                                  {"laneSpanM", road.laneSpan()},
                                  {"centreM", distance(p, nearest(p, road.a, road.b))},
                                  {"bridge", road.bridge},
                                  {"tunnel", road.tunnel},
                                  {"elevation", road.elevation},
                                  {"web", road.web},
                                  {"ownWeb", own.web}}
                                 .dump()
                          << '\n';
            }
        }
    }
    std::cout << Json{{"event", "portable_lanes_checked"},
                      {"cities", cities},
                      {"days", days},
                      {"units", units},
                      {"nearLanes", nearLanes},
                      {"inLanes", inLanes},
                      {"places", places.size()},
                      {"leastGapM", least}}
                     .dump()
              << '\n';
    require(cities > 0, "the saved surveys hold a departure's city");
    require(units > 0, "the days put 可搬式 units on the saved cities");
    require(nearLanes == 0, "no 可搬式 tripod stands in a lane or within LANE_CLEAR of one");
}
