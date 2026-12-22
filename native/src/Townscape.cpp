#include "Townscape.hpp"
#include "City.hpp"
#include "FrameView.hpp"
#include <map>

namespace tokyo {
namespace {
double tidy(double value) {
    return std::round(value * 1000) / 1000;
}
// Whether a part reaches into a drawn building: a 15 × 15 grid over its foot, each point under a roof
// (Building::roofAt, its faces) higher than the part's foot in a building whose foot is under the
// part's top. Why not City::inBuilding or Building::covers: those ask the outline of the walls Tiles.cpp
// kept, which an audit asking the same outline as the plan once did passed in every building that lost
// its walls (台東区's PLATEAU leans them a few cm). It reads the same faces as the plan's probe does
// (Building::roofAt), but by a grid of points where the plan overlaps the part's rectangle with them:
// a slip in either way of counting shows.
bool inDrawnBuilding(const City& city, const chain::Part& part) {
    constexpr int steps = 15;
    constexpr float tolerance = .05f;
    const Point f = unit(part.front), r{f.z, -f.x};
    for (int i = 0; i < steps; ++i)
        for (int j = 0; j < steps; ++j) {
            const float along = (float(i) + .5f) / steps - .5f, across = (float(j) + .5f) / steps - .5f;
            const Point p = part.p + f * (along * part.d) + r * (across * part.w);
            bool inside = false;
            city.buildingGrid.visit(p, 0, [&](int index) {
                const auto& b = city.buildings[size_t(index)];
                if (inside || b.bottom >= part.y + part.h - tolerance)
                    return;
                const auto roof = b.roofAt(p);
                inside = roof && *roof > part.y + tolerance;
            });
            if (inside)
                return true;
        }
    return false;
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
    int solids = 0, inLanes = 0, onRoad = 0, inWater = 0, inBuilding = 0, inMouth = 0, byPost = 0,
        signsInBuilding = 0, poleSigns = 0, guardMoved = 0, guardDropped = 0;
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
        guardMoved += int(spot.guard == chain::Guard::moved);
        guardDropped += int(spot.guard == chain::Guard::dropped);
        poleSigns += int(std::any_of(spot.parts.begin(), spot.parts.end(),
                                     [](const chain::Part& part) { return part.face == chain::Cell::pole; }));
        for (const auto& part : spot.parts) {
            // A store front's band, glass and skirt and a station's band hang on a wall, their backs on it;
            // the price sign beside a station's band stands free like any pole sign.
            const bool sign = part.face == chain::Cell::pole || part.face == chain::Cell::panel;
            const bool onWall = spot.built == chain::Built::front && !part.solid && !sign;
            const bool indoors = !onWall && inDrawnBuilding(city, part);
            if (!part.solid) {
                signsInBuilding += int(indoors);
                continue;
            }
            ++solids;
            bool lane = false, road = false, water = false, mouth = false;
            const auto check = [&](Point p) {
                const auto kind = city.surfaceAt(p);
                lane |= city.roadGap(p) < 0;
                road |= kind == Feature::Carriageway || kind == Feature::Junction;
                water |= kind == Feature::Water;
                mouth |= !city.kerbs.clear(p, 0);
            };
            check(part.p);
            for (const auto corner : part.corners())
                check(corner);
            inLanes += int(lane);
            onRoad += int(road);
            inWater += int(water);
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
                                            {"guard", chain::name(spot.guard)},
                                            {"distanceM", tidy(gap)},
                                            {"position", geodetic(xyz(spot.p, city.surfaceHeight(spot.p)))},
                                            {"widthM", tidy(sight ? sight->width : 0)},
                                            {"bearing", std::fmod(540. - yawOf(spot.toward) / rad, 360.)}});
        if (const auto view = viewOf(city, spot))
            row["view"] = *view;
    }
    return {{"total", nearby.size()},   {"built", built},           {"skipped", skipped},
            {"poleSigns", poleSigns},   {"guardMoved", guardMoved}, {"guardDropped", guardDropped},
            {"solids", solids},         {"inLanes", inLanes},       {"onRoad", onRoad},
            {"inWater", inWater},       {"inBuilding", inBuilding}, {"signsInBuilding", signsInBuilding},
            {"inMouth", inMouth},       {"postClashes", byPost},    {"frontClashes", frontClashes},
            {"items", std::move(items)}};
}
// A rooftop part's plan rectangle in the City: its middle, its long side's direction and half sizes.
struct RoofRect {
    Point p, u;
    float hx, hz;
};
RoofRect rectOf(const rooftop::Item& item) {
    const auto& part = rooftop::spec(item.part);
    return {item.p, item.along, float(part.x) * item.scale.x * .5f, float(part.z) * item.scale.z * .5f};
}
// Whether `q` lies strictly inside the rectangle (a centimetre in from its sides).
bool covers(const RoofRect& r, Point q) {
    const Point d = q - r.p;
    return std::abs(dot(d, r.u)) < r.hx - .01f && std::abs(cross(r.u, d)) < r.hz - .01f;
}
// Whether two parts' rectangles overlap, by a 9 × 9 grid of points over each tested in the other: not the
// plan's own separating axes (Rooftops.cpp areApart), so a slip in either shows.
bool overlap(const RoofRect& a, const RoofRect& b) {
    const auto into = [](const RoofRect& from, const RoofRect& to) {
        constexpr int n = 8;
        const Point v{-from.u.z, from.u.x};
        for (int i = 0; i <= n; ++i)
            for (int j = 0; j <= n; ++j) {
                const Point q =
                    from.p + from.u * (from.hx * (2.f * i / n - 1)) + v * (from.hz * (2.f * j / n - 1));
                if (covers(to, q))
                    return true;
            }
        return false;
    };
    return into(a, b) || into(b, a);
}
// Whether a part stands in or under a raised road or a railway, by the decks' own roads (City::viaducts,
// their width and girder) and not the cut points the plan judged by (DeckCuts): along its middle line.
bool underDeck(const City& city, const rooftop::Item& item) {
    const auto r = rectOf(item);
    const float foot = item.y, top = item.y + float(rooftop::spec(item.part).y) * item.scale.y;
    const int steps = std::max(1, int(std::ceil(r.hx * 2)));
    bool found = false;
    for (int k = 0; k <= steps && !found; ++k) {
        const Point at = r.p + r.u * (r.hx * (2.f * k / steps - 1));
        city.viaducts.visit(at, 30, [&](int i) {
            const auto& road = city.graph.roads[size_t(i)];
            const auto q = nearest(at, road.a, road.b);
            const bool over = distance(at, q) < road.width * .5f + rules::PARAPET_WIDTH + r.hz;
            const float deck = road.height(q);
            found = found || (over && rooftop::standsIntoDeck(deck - road.girder, deck, foot, top));
        });
        city.spans.visit(at, RailSpan::halfWidth + r.hz, [&](int i) {
            const auto& rail = city.rails[size_t(i)];
            const auto q = nearest(at, rail.a, rail.b);
            const float deck = rail.height(q);
            found = found || (distance(at, q) < RailSpan::halfWidth + r.hz &&
                              rooftop::standsIntoDeck(deck - RailSpan::depth, deck, foot, top));
        });
    }
    return found;
}
// Whether (p, y) is inside a drawn building: under its roof (its faces, Building::roofAt) and over its foot.
bool insideDrawn(const City& city, Point p, float y) {
    bool inside = false;
    city.buildingGrid.visit(p, 0, [&](int index) {
        const auto& b = city.buildings[size_t(index)];
        if (inside || b.bottom >= y)
            return;
        const auto roof = b.roofAt(p);
        inside = roof && *roof > y;
    });
    return inside;
}
// A view from above and aside, as the expressway looks down on a roof: the first eye of a few headings,
// distances and heights round the part's foot that stands in no building and sees it past every roof.
std::optional<Json> roofView(const City& city, const rooftop::Item& item) {
    const F3 foot = xyz(item.p, item.y);
    const float front = yawOf(Point{-item.along.z, item.along.x});
    for (const float rise : {18.f, 30.f})
        for (const float away : {24.f, 36.f})
            for (int k = 0; k < 8; ++k) {
                const Point eye = item.p + heading(front + pi + float(k) * pi / 4) * away;
                const float y = item.y + rise;
                if (distance(eye, city.center) >= 449 || insideDrawn(city, eye, y))
                    continue;
                bool clear = true;
                for (float t = .05f; clear && t < .95f; t += .02f)
                    clear = !insideDrawn(city, mix(eye, item.p, t), mix(y, item.y + .5f, t));
                if (clear)
                    return Json{{"eye", geodetic(xyz(eye, y))},
                                {"lookAt", geodetic(foot)},
                                {"fov", 49},
                                {"showCar", false}};
            }
    return std::nullopt;
}
// The 屋上の設備 round the point: what stands, what the decks hide, and the parts off their roof, on each
// other or in a deck (all 0 when right), with a view of each from above.
Json rooftops(const City& city, Point center, float radius, size_t limit) {
    std::array<int, rooftop::partCount> counts{};
    int hidden = 0, offRoof = 0, overlaps = 0, decks = 0;
    std::map<uint32_t, vector<size_t>> byBuilding;
    vector<std::pair<float, size_t>> nearby;
    for (size_t i = 0; i < city.rooftops.size(); ++i) {
        const auto& item = city.rooftops[i];
        const float gap = distance(center, item.p);
        if (gap > radius)
            continue;
        ++counts[size_t(item.part)];
        nearby.emplace_back(gap, i);
        if (item.hidden) {
            ++hidden;
            continue;
        }
        byBuilding[item.building].push_back(i);
        decks += int(underDeck(city, item));
    }
    for (const auto& [index, parts] : byBuilding) {
        const auto& b = city.buildings[index];
        vector<RoofRect> solid;
        for (const size_t i : parts) {
            const auto& item = city.rooftops[i];
            // A tank on a 塔屋 stands on the 塔屋, not on the roof.
            const bool isOnRoom = item.part == rooftop::Part::tank && item.y > b.top + .05f;
            if (isOnRoom)
                continue;
            offRoof += int(!b.roofAt(item.p));
            const bool isEdging = item.part == rooftop::Part::rail || item.part == rooftop::Part::parapet;
            if (!isEdging)
                solid.push_back(rectOf(item));
        }
        for (size_t a = 0; a < solid.size(); ++a)
            for (size_t c = a + 1; c < solid.size(); ++c)
                overlaps += int(overlap(solid[a], solid[c]));
    }
    // The hidden ones first (what the decks leave out is what a look at the roofs checks), then the nearest.
    std::sort(nearby.begin(), nearby.end(), [&](const auto& a, const auto& b) {
        const bool hiddenA = city.rooftops[a.second].hidden, hiddenB = city.rooftops[b.second].hidden;
        return hiddenA != hiddenB ? hiddenA : a < b;
    });
    auto items = Json::array();
    for (const auto& [gap, i] : nearby) {
        if (items.size() >= limit)
            break;
        const auto& item = city.rooftops[i];
        const auto& part = rooftop::spec(item.part);
        auto& row = items.emplace_back(
            Json{{"part", part.name},
                 {"hidden", item.hidden},
                 {"distanceM", tidy(gap)},
                 {"position", geodetic(xyz(item.p, item.y))},
                 {"sizeM",
                  {tidy(part.x * item.scale.x), tidy(part.y * item.scale.y), tidy(part.z * item.scale.z)}},
                 {"bearing", std::fmod(540. - yawOf(item.along) / rad, 360.)}});
        if (const auto view = roofView(city, item))
            row["view"] = *view;
    }
    Json parts = Json::object();
    for (size_t i = 0; i < rooftop::partCount; ++i)
        parts[string(rooftop::PARTS[i].name)] = counts[i];
    return {{"roofs", byBuilding.size()}, {"parts", parts},       {"hidden", hidden},
            {"offRoof", offRoof},         {"overlaps", overlaps}, {"underDeck", decks},
            {"items", std::move(items)}};
}
} // namespace
Json townscapeAudit(const City& city, Point center, float radius, size_t limit) {
    return {{"chainSpots", chainSpots(city, center, radius, limit)},
            {"rooftops", rooftops(city, center, radius, limit)}};
}
} // namespace tokyo
