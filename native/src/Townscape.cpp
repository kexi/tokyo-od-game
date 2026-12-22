#include "Townscape.hpp"
#include "FrameView.hpp"
#include <map>

namespace tokyo {
namespace {
double tidy(double value) {
    return std::round(value * 1000) / 1000;
}
// What a spot shows from the street: its band, its pole's face or its canopy's front, and how wide.
struct Sight {
    F3 aim;
    float width = 0, reach = 0;
};
std::optional<Sight> sightOf(const chain::Spot& spot) {
    if (spot.parts.empty())
        return std::nullopt;
    const auto& first = spot.parts.front();
    if (spot.built == chain::Built::pole) {
        const auto& face = spot.parts.size() > 1 ? spot.parts[1] : first;
        return Sight{xyz(first.p, face.y + face.h * .5f), face.w, 10};
    }
    if (spot.built == chain::Built::canopy)
        return Sight{xyz(first.p + spot.toward * (first.d * .5f), first.y + first.h * .5f), first.w,
                     first.d * .5f + 14};
    return Sight{xyz(first.p, first.y + first.h * .5f), first.w, std::max(10.f, first.w * 1.1f)};
}
// A sightline from the street or the pavement in front, at eye height, clear of buildings and walls,
// within the area the City has drawn (as the street audit's pole views).
std::optional<Json> viewOf(const City& city, const chain::Spot& spot) {
    const auto sight = sightOf(spot);
    if (!sight)
        return std::nullopt;
    const Point target{sight->aim.x, sight->aim.z};
    // A pole sign's faces look along its street: seen from along it, on the street's side. A front or a
    // canopy is seen from the street in front of it.
    vector<Point> dirs;
    if (spot.built == chain::Built::pole && spot.parts.size() > 1) {
        const float along = yawOf(spot.parts[1].front);
        for (const float turn : {.45f, -.45f, pi + .45f, pi - .45f, .8f, -.8f, pi + .8f, pi - .8f})
            dirs.push_back(heading(along + turn));
        std::stable_sort(dirs.begin(), dirs.end(),
                         [&](Point a, Point b) { return dot(a, spot.toward) > dot(b, spot.toward); });
    } else
        for (const float turn : {0.f, .35f, -.35f, .7f, -.7f})
            dirs.push_back(heading(yawOf(spot.toward) + turn));
    for (const auto dir : dirs) {
        const auto eye = target + dir * sight->reach;
        if (distance(eye, city.center) >= 449)
            continue;
        const float cameraY = city.surfaceHeight(eye) + 1.5f;
        bool visible =
            !city.nearCut(eye, .25f) && city.ceiling(eye, .15f) > cameraY && !city.blocked(eye, cameraY, .6f);
        for (float offset = sight->reach; visible && offset > 1.2f; offset -= .12f) {
            const auto p = target + dir * offset;
            const float y = mix(sight->aim.y, cameraY, offset / sight->reach);
            visible =
                y >= city.surfaceHeight(p) + .04f && !city.inBuilding(p, y) && !city.blocked(p, y, .075f);
        }
        if (visible)
            return Json{{"eye", geodetic(xyz(eye, cameraY))},
                        {"lookAt", geodetic(sight->aim)},
                        {"fov", 49},
                        {"showCar", false}};
    }
    return std::nullopt;
}
Json chainSpots(const City& city, Point center, float radius, size_t limit) {
    vector<std::pair<float, size_t>> nearby;
    std::map<string, int> built{{"front", 0}, {"pole", 0}, {"canopy", 0}};
    std::map<string, int> skipped{
        {"no-street", 0}, {"no-ground", 0}, {"far", 0}, {"no-room", 0}, {"covered", 0}};
    int solids = 0, inLanes = 0, onRoad = 0, inBuilding = 0, inMouth = 0, byPost = 0;
    for (size_t i = 0; i < city.chainSpots.size(); ++i) {
        const auto& spot = city.chainSpots[i];
        const float gap = distance(center, spot.p);
        if (gap > radius)
            continue;
        nearby.emplace_back(gap, i);
        if (spot.built != chain::Built::none)
            ++built[chain::name(spot.built)];
        if (spot.skip != chain::Skip::none)
            ++skipped[chain::name(spot.skip)];
        for (const auto& part : spot.parts) {
            if (!part.solid)
                continue;
            ++solids;
            bool lane = false, road = false, indoors = false, mouth = false;
            const auto check = [&](Point p) {
                const auto kind = city.surfaceAt(p);
                lane |= city.roadGap(p) < 0;
                road |= kind == Feature::Carriageway || kind == Feature::Junction;
                indoors |= city.inBuilding(p, part.y);
                mouth |= !city.kerbs.clear(p, 0);
            };
            check(part.p);
            for (const auto corner : part.corners())
                check(corner);
            inLanes += int(lane);
            onRoad += int(road);
            inBuilding += int(indoors);
            inMouth += int(mouth);
            // A post's foot inside the part (the street audit's postClashes for the kerbside).
            const Point f = unit(part.front);
            bool clash = false;
            city.street.feet.visit(part.p, .5f * std::hypot(part.w, part.d) + .2f, [&](int j) {
                const auto relative = city.street.posts[size_t(j)].p - part.p;
                clash |= std::abs(dot(relative, f)) < .5f * part.d + .08f &&
                         std::abs(cross(relative, f)) < .5f * part.w + .08f;
            });
            byPost += int(clash);
        }
    }
    // A shutter or an awning hung over a chain's store front (Kerbside.cpp mount keeps them off).
    int frontClashes = 0;
    for (const auto& item : city.furniture) {
        const string& kind = item.part->id;
        const bool hung = kind == "shutter" || kind.starts_with("awning");
        if (hung && distance(center, item.p) <= radius && city.chainFront(item.p, item.width() * .5f))
            ++frontClashes;
    }
    std::sort(nearby.begin(), nearby.end());
    auto items = Json::array();
    for (const auto& [gap, i] : nearby) {
        if (items.size() >= limit)
            break;
        const auto& spot = city.chainSpots[i];
        const auto sight = sightOf(spot);
        auto& row = items.emplace_back(Json{{"siteId", spot.site},
                                            {"kind", chain::name(spot.kind)},
                                            {"built", chain::name(spot.built)},
                                            {"skip", chain::name(spot.skip)},
                                            {"distanceM", tidy(gap)},
                                            {"position", geodetic(xyz(spot.p, city.surfaceHeight(spot.p)))},
                                            {"widthM", tidy(sight ? sight->width : 0)},
                                            {"bearing", std::fmod(540. - yawOf(spot.toward) / rad, 360.)}});
        if (const auto view = viewOf(city, spot))
            row["view"] = *view;
    }
    return {{"total", nearby.size()},   {"built", built},
            {"skipped", skipped},       {"solids", solids},
            {"inLanes", inLanes},       {"onRoad", onRoad},
            {"inBuilding", inBuilding}, {"inMouth", inMouth},
            {"postClashes", byPost},    {"frontClashes", frontClashes},
            {"items", std::move(items)}};
}
} // namespace
Json townscapeAudit(const City& city, Point center, float radius, size_t limit) {
    return {{"chainSpots", chainSpots(city, center, radius, limit)}};
}
} // namespace tokyo
