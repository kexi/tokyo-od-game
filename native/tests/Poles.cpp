#include "Checks.hpp"
#include "City.hpp"
#include "Collision.hpp"
#include "Geometry.hpp"
#include "PolePosters.hpp"
#include "UtilityPoles.hpp"
#include <memory>
#include <numeric>
#include <set>

// The 電柱 planner (UtilityPoles.cpp) against the rules of the Web edition's tests/utilityPoles.test.ts,
// and the Mac edition's own promise: a City rebuilt round another centre, at another hour or with
// another PLATEAU fit plans the same poles on the streets both hold, where both hold the same posts,
// PLATEAU surfaces and buildings round them (a synthetic City has none of PLATEAU's tile edges).
using namespace tokyo;
namespace {
// 高円寺の住宅街. The projection's origin (Tokyo Station) lies in 丸の内, where no street has poles.
const Point koenji = project(139.65, 35.705);

Road street(Point a, Point b, float width, int guideClass = 3, Point origin = koenji) {
    Road r;
    r.a = origin + a;
    r.b = origin + b;
    r.width = width;
    r.surveyWidth = width;
    r.guideClass = guideClass;
    r.limit = 30;
    return r;
}
std::unique_ptr<City> cityOf(vector<Road> roads, Point center = koenji) {
    auto city = std::make_unique<City>();
    city->center = center;
    city->graph.build(std::move(roads));
    return city;
}
// PLATEAU's 車道部 over `lanes`, as the City draws it (its surfaces) and as the poles read it (the
// survey's 5×5 road tiles, City::surveyedRoadway), or as one of the two alone.
void pave(City& city, const Ring& lanes, bool drawn = true, bool surveyed = true) {
    const auto box = bounds(lanes);
    if (drawn) {
        city.surfaces.add(int(city.polygons.size()), box.lo, box.hi);
        city.polygons.push_back({Feature::Carriageway, {lanes}});
    }
    if (surveyed) {
        city.surveyedRoadGrid.add(int(city.surveyedRoads.size()), box.lo, box.hi);
        city.surveyedRoads.push_back({Feature::Carriageway, {lanes}});
    }
}
poles::Plan planOf(const City& city, float radius = 2000) {
    return poles::plan(city, city.street, radius);
}
vector<poles::Site> byPlace(vector<poles::Site> sites) {
    std::sort(sites.begin(), sites.end(), [](const auto& a, const auto& b) {
        return a.p.x < b.p.x || (a.p.x == b.p.x && a.p.z < b.p.z);
    });
    return sites;
}
bool sameSites(const vector<poles::Site>& a, const vector<poles::Site>& b, Point moved = {}) {
    if (a.size() != b.size())
        return false;
    for (size_t i = 0; i < a.size(); ++i) {
        const auto &x = a[i], &y = b[i];
        const bool same = distance(x.p + moved, y.p) < 1e-3f && std::abs(x.s - y.s) < 1e-3f &&
                          x.seed == y.seed && x.band == y.band && x.transformer == y.transformer &&
                          x.closure == y.closure && x.side == y.side;
        if (!same)
            return false;
    }
    return true;
}
// The same poles in any order: for streets whose poles share an x, where sorting by place would
// follow the float noise of each plan.
bool samePoles(const vector<poles::Site>& a, const vector<poles::Site>& b) {
    if (a.size() != b.size())
        return false;
    return std::all_of(a.begin(), a.end(), [&](const poles::Site& x) {
        return std::any_of(b.begin(), b.end(), [&](const poles::Site& y) { return sameSites({x}, {y}); });
    });
}
bool onAnyCarriageway(const City& city, Point p) {
    return std::any_of(city.graph.roads.begin(), city.graph.roads.end(), [&](const Road& r) {
        return distance(p, nearest(p, r.a, r.b)) < r.width * .5f + poles::radiusGround;
    });
}
// The four arms of a crossroads at 高円寺: an east–west street `ew` m wide and a north–south one `ns`.
vector<Road> crossroads(float arm, float ew, float ns) {
    return {street({-arm, 0}, {0, 0}, ew), street({0, 0}, {arm, 0}, ew), street({0, arm}, {0, 0}, ns),
            street({0, 0}, {0, -arm}, ns)};
}

void checkRules() {
    require(poles::steps_from >= poles::ROAD_OCCUPANCY_stepFrom,
            "the 足場ボルト start no lower than 道路法施行令 第12条 allows");
    require(std::abs(poles::radiusGround - (poles::radiusTop + poles::height / 75 / 2)) < .001f,
            "the pole's foot is its top widened by the 1/75 taper of JIS A 5373");
    require(std::size(poles::districts) >= 1, "the undergrounded districts are read from the Web source");
    require(std::abs(poles::poleStations(100, 30, 6, 0)[0] - 6) < 1e-4f,
            "a junction end takes its pole right at the corner's edge");
    const auto both = poles::poleStations(100, 30, 6, 6);
    require(std::abs(both.front() - 6) < 1e-4f && std::abs(both.back() - 94) < 1e-4f,
            "both junction ends take theirs at the corners' edges");
    for (float length : {20.f, 40.f, 60.f, 100.f, 150.f})
        require(poles::poleStations(length, 30, 6, 6).size() ==
                    size_t(std::max(1.f, std::round(length / 30))),
                "the corner poles add none to the ~30 m stations");
    require(std::abs(poles::poleStations(120, 30, 0, 0)[0] - 15) < 1e-4f,
            "a free end keeps half a spacing, as the street lamps do");
}

void checkStreets() {
    const auto plain = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    const auto sites = byPlace(planOf(*plain).poles);
    require(sites.size() == 10, "a 300 m back street gets a pole every ~30 m");
    const float lateral = 4.3f / 2 + poles::POLE_SETBACK;
    for (size_t i = 0; i < sites.size(); ++i) {
        const auto& site = sites[i];
        require(std::abs(site.p.z - koenji.z - lateral) < .01f,
                "every pole stands on the south side of an east–west street, just behind the road edge");
        require(distance(site.toRoad, {0, -1}) < 1e-3f, "its arm points over the carriageway");
        const bool spaced = i == 0 || std::abs(site.p.x - sites[i - 1].p.x - poles::POLE_SPACING) < .01f;
        require(spaced, "the poles stand one spacing apart");
    }
    const auto reversed = cityOf({street({300, 0}, {0, 0}, 4.3f)});
    require(sameSites(sites, byPlace(planOf(*reversed).poles)),
            "a street whose points run the other way gets the same poles");
    auto pieces = [](bool shuffled) {
        vector<Road> roads{street({0, 0}, {100, 0}, 4.3f), street({100, 0}, {200, 0}, 4.3f),
                           street({200, 0}, {300, 0}, 4.3f)};
        if (shuffled) {
            std::swap(roads[0].a, roads[0].b);
            std::rotate(roads.begin(), roads.begin() + 2, roads.end());
        }
        return planOf(*cityOf(std::move(roads))).poles;
    };
    require(pieces(false).size() == 10 && sameSites(byPlace(pieces(false)), byPlace(pieces(true))),
            "a street cut into pieces in any order and direction gets the same poles");
    // A street that comes back to where it began: a square block's ring of plain joins, and the same
    // loop hung off a lane (a 投げ縄, its two ends at one junction). The graph numbers its pieces in the
    // order they come, so the walk round it may start at any piece and run either way.
    const auto loops = [](bool tail, int turn, bool flipped) {
        vector<Road> roads{street({0, 0}, {100, 0}, 4.3f), street({100, 0}, {100, 100}, 4.3f),
                           street({100, 100}, {0, 100}, 4.3f), street({0, 100}, {0, 0}, 4.3f)};
        if (tail)
            roads.push_back(street({0, -100}, {0, 0}, 4.3f));
        for (size_t i = 0; flipped && i < roads.size(); i += 2)
            std::swap(roads[i].a, roads[i].b);
        std::rotate(roads.begin(), roads.begin() + turn, roads.end());
        return planOf(*cityOf(std::move(roads))).poles;
    };
    for (const bool tail : {false, true}) {
        const auto base = loops(tail, 0, false);
        bool same = !base.empty();
        for (int turn = 0; turn < 4; ++turn)
            for (const bool flipped : {false, true})
                same = same && samePoles(base, loops(tail, turn, flipped));
        require(same, tail ? "a loop off a lane gets the same poles however its pieces are numbered"
                           : "a ring of streets gets the same poles however its pieces are numbered");
    }
    const auto northward = cityOf({street({0, 0}, {0, -300}, 4.3f)});
    const auto west = planOf(*northward).poles;
    require(west.size() == 10 &&
                std::all_of(west.begin(), west.end(),
                            [&](const auto& s) { return std::abs(s.p.x - koenji.x + lateral) < .01f; }),
            "a north–south street has its poles on the west side");

    for (const auto& [width, kind] : {std::pair{9.f, 0}, std::pair{9.f, 1}, std::pair{13.f, 3}}) {
        const auto plan = planOf(*cityOf({street({0, 0}, {300, 0}, width, kind)}));
        require(plan.poles.empty() && plan.count(poles::Skip::Arterial) == 10,
                "国道・都道 and streets 13 m and wider stand without poles (their lines run underground)");
    }
    require(!planOf(*cityOf({street({0, 0}, {300, 0}, 12.9f)})).poles.empty(), "a 12.9 m street has poles");

    const auto marunouchi = cityOf({street({0, 0}, {200, 0}, 6, 3, {})}, {});
    const auto central = planOf(*marunouchi);
    require(central.poles.empty() && central.count(poles::Skip::District) == 7,
            "the narrow streets of 丸の内 stand without poles");
    require(planOf(*cityOf({street({0, 0}, {200, 0}, 6)})).poles.size() == 7,
            "while the same street in 高円寺 has them");
    // A street running north into 丸の内's box from south of it, its middle still outside: the poles
    // south of the box stand, none inside it.
    const Point yurakucho = project(139.765, 35.6705);
    const auto edge = planOf(*cityOf({street({0, 0}, {0, -300}, 4.3f, 3, yurakucho)}, yurakucho));
    require(!edge.poles.empty() && edge.count(poles::Skip::District) > 0 &&
                edge.poles.size() + size_t(edge.count(poles::Skip::District)) == 10 &&
                std::none_of(edge.poles.begin(), edge.poles.end(),
                             [](const auto& s) { return poles::inDistrict(s.p); }),
            "a street whose middle lies outside a district keeps no pole inside it");

    const auto without = [](void (*change)(Road&)) {
        auto road = street({0, 0}, {300, 0}, 4.3f);
        change(road);
        return planOf(*cityOf({road}));
    };
    const auto bridge = without([](Road& r) { r.bridge = true; });
    const auto tunnel = without([](Road& r) { r.tunnel = true; });
    require(bridge.poles.empty() && bridge.count(poles::Skip::Bridge) == 10 && tunnel.poles.empty() &&
                tunnel.count(poles::Skip::Bridge) == 10,
            "a bridge or a tunnel has no poles");
    for (auto change : {+[](Road& r) { r.deck = true; }, +[](Road& r) { r.underpass = true; },
                        +[](Road& r) { r.elevation = 1; }, +[](Road& r) { r.embankment = true; },
                        +[](Road& r) { r.waterDeck = true; }, +[](Road& r) { r.surveyWidth = 0; }}) {
        const auto plan = without(change);
        const int skipped = std::accumulate(plan.skipped.begin(), plan.skipped.end(), 0);
        require(plan.poles.empty() && skipped == 0,
                "a viaduct, a cut, a raised span and a street without a GSI 幅員 are not streets with poles");
    }
}

void checkClearances() {
    auto plain = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    const auto free = byPlace(planOf(*plain).poles);
    const Point post = free[3].p;
    StreetPlan posts;
    posts.feet.add(0, post, post);
    posts.posts.push_back({post, {0, -1}, 0, 3, "sign"});
    const auto moved = poles::plan(*plain, posts, 2000).poles;
    require(moved.size() == free.size(), "a pole moves along the street off a sign post instead of going");
    require(std::all_of(moved.begin(), moved.end(),
                        [&](const auto& s) { return distance(s.p, post) >= poles::FURNITURE_CLEARANCE; }),
            "and keeps 2.5 m from it");
    const auto slid = std::find_if(moved.begin(), moved.end(), [&](const auto& s) {
        return std::abs(std::abs(s.p.x - post.x) - 3) < .01f;
    });
    require(slid != moved.end(), "the first shift is 3 m along the street");
    // The posts are planned only round the City's centre: a rebuilt City may have one where it had none.
    require(slid->seed == free[3].seed && slid->transformer == free[3].transformer &&
                slid->closure == free[3].closure && slid->band == free[3].band,
            "a pole slid off a post keeps the seed, the sleeve and the equipment of its station");

    const Point across = free[6].p;
    plain->walkLegs.push_back({{across.x, koenji.z - 6}, {across.x, koenji.z + 6}, -1, 1});
    const auto walked = planOf(*plain).poles;
    const float walker = poles::radiusGround + pedestrianRadius;
    require(walked.size() == free.size() &&
                std::all_of(walked.begin(), walked.end(),
                            [&](const auto& s) { return std::abs(s.p.x - across.x) >= walker; }),
            "a pole keeps off the line pedestrians cross the street on");
    plain->walkLegs.clear();

    const Point centre = free[5].p;
    plain->crossings.push_back({{centre.x, koenji.z - 2.15f}, {centre.x, koenji.z + 2.15f}});
    const auto crossed = planOf(*plain).poles;
    require(crossed.size() == free.size(), "a pole moves along the street off a 横断歩道 instead of going");
    require(
        std::all_of(crossed.begin(), crossed.end(),
                    [&](const auto& s) { return std::abs(s.p.x - centre.x) >= poles::CROSSWALK_CLEARANCE; }),
        "and keeps 4 m from its centre along the street");
    plain->crossings.clear();

    Building block;
    const float x = free[2].p.x;
    block.box.add({x - 10, koenji.z + 2.3f});
    block.box.add({x + 10, koenji.z + 9});
    const Ring outline{
        {x - 10, koenji.z + 2.3f}, {x + 10, koenji.z + 2.3f}, {x + 10, koenji.z + 9}, {x - 10, koenji.z + 9}};
    for (size_t i = 0; i < outline.size(); ++i)
        block.walls.emplace_back(outline[i], outline[(i + 1) % outline.size()]);
    block.top = 10;
    plain->buildingGrid.add(0, block.box.lo, block.box.hi);
    plain->buildings.push_back(block);
    const auto built = planOf(*plain);
    require(built.poles.size() == free.size() - 1 && built.count(poles::Skip::Building) == 1 &&
                std::none_of(built.poles.begin(), built.poles.end(),
                             [&](const auto& s) { return plain->inBuilding(s.p, 0); }),
            "a station built on all along gets no pole (none is pushed onto the road edge)");
    require(built.bare.size() == 1 && built.bare[0].why == poles::Skip::Building &&
                built.bare[0].seed == free[2].seed && distance(built.bare[0].p, free[2].p) < .01f,
            "the bare station is listed with its seed, its unshifted foot and why it took no pole");

    Road viaduct = street({free[4].p.x - koenji.x, -60}, {free[4].p.x - koenji.x, 60}, 16);
    viaduct.deck = viaduct.bridge = true;
    viaduct.y0 = viaduct.y1 = 9;
    viaduct.girder = 2;
    auto under = cityOf({street({0, 0}, {300, 0}, 4.3f), viaduct});
    under->indexRoadSurfaces();
    const auto decked = planOf(*under);
    require(decked.poles.size() == free.size() - 1 && decked.count(poles::Skip::Deck) == 1,
            "no pole stands under a viaduct");
    viaduct.y0 = viaduct.y1 = 40;
    auto high = cityOf({street({0, 0}, {300, 0}, 4.3f), viaduct});
    high->indexRoadSurfaces();
    const auto overhead = planOf(*high);
    require(overhead.poles.size() == free.size() - 1 && overhead.count(poles::Skip::Deck) == 1,
            "nor under one far above its top: a deck over the foot hides the pole at any height");

    // PLATEAU's 車道部 where the GSI width puts the foot: the measured carriageway is wider than the
    // class's figure. Its edge `reach` m past the foot moves that foot out behind it by POLE_SETBACK,
    // as the Web edition's lamps move out onto a 歩道 (REACH_OUT); one reaching farther takes it away.
    const auto paved = [&](float reach) {
        auto city = cityOf({street({0, 0}, {300, 0}, 4.3f)});
        const Point foot = free[7].p;
        const Ring lanes{{foot.x - 7, foot.z - 1},
                         {foot.x + 7, foot.z - 1},
                         {foot.x + 7, foot.z + reach},
                         {foot.x - 7, foot.z + reach}};
        pave(*city, lanes);
        return city;
    };
    const float lateral = 4.3f / 2 + poles::POLE_SETBACK;
    const auto widened = paved(1);
    const auto pushed = byPlace(planOf(*widened).poles);
    const auto offset = [&](const poles::Site& site) { return site.p.z - koenji.z; };
    require(
        pushed.size() == free.size() &&
            std::abs(offset(pushed[7]) - (lateral + 1 + poles::POLE_SETBACK)) < .05f &&
            std::all_of(pushed.begin(), pushed.end(),
                        [&](const auto& s) {
                            return !widened->surfaceAt(s.p) && pushed[7].seed == free[7].seed &&
                                   (&s == &pushed[7] || std::abs(offset(s) - lateral) < .01f);
                        }),
        "a pole on PLATEAU's carriageway moves out behind its edge, keeping its seed, and the others stay");
    require(std::abs(pushed[7].pushed - (1 + poles::POLE_SETBACK)) < .05f &&
                std::all_of(pushed.begin(), pushed.end(),
                            [&](const auto& s) { return &s == &pushed[7] || s.pushed == 0; }),
            "the plan tells how far PLATEAU's carriageway moved each foot out");
    // The poles read the 車道部 from the survey's 5×5 road tiles alone: one the City draws but the
    // survey lacks moves no foot, one the survey holds beyond the City's drawn nine tiles does.
    const Ring lanes{{free[7].p.x - 7, free[7].p.z - 1},
                     {free[7].p.x + 7, free[7].p.z - 1},
                     {free[7].p.x + 7, free[7].p.z + 1},
                     {free[7].p.x - 7, free[7].p.z + 1}};
    auto drawnOnly = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    pave(*drawnOnly, lanes, true, false);
    auto surveyedOnly = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    pave(*surveyedOnly, lanes, false, true);
    require(sameSites(byPlace(planOf(*drawnOnly).poles), free) &&
                sameSites(byPlace(planOf(*surveyedOnly).poles), pushed),
            "a foot moves out off the 車道部 of the survey's road tiles, not off the City's own surfaces");
    const auto wide = paved(float(rules::REACH_OUT) + 1);
    const auto beyond = planOf(*wide);
    require(beyond.poles.size() == free.size() - 1 && beyond.count(poles::Skip::Carriageway) == 1 &&
                std::none_of(beyond.poles.begin(), beyond.poles.end(),
                             [&](const auto& s) { return wide->surfaceAt(s.p).has_value(); }),
            "no pole stands on PLATEAU's carriageway reaching more than REACH_OUT past the foot");
    require(beyond.bare.size() == 1 && beyond.bare[0].why == poles::Skip::Carriageway &&
                beyond.bare[0].seed == free[7].seed,
            "the station PLATEAU's carriageway took is listed bare with the carriageway as its reason");
}

// The Mac edition's own reasons a foot cannot take a pole (UtilityPoles.cpp blocked()), each alone in
// its city, so each holds without the others. The street audit (Automation.cpp auditStreet) counts a
// post on the carriageway or in a crossing's mouth only once the poles stand in a City, and none in a
// wall or over a cut: these keep the planner itself from putting one there.
void checkFeet() {
    const auto free = byPlace(planOf(*cityOf({street({0, 0}, {300, 0}, 4.3f)})).poles);
    const Point foot = free[4].p;
    const auto plainWith = [](auto change) {
        auto city = cityOf({street({0, 0}, {300, 0}, 4.3f)});
        change(*city);
        return city;
    };

    // A 塀 along the foot line, 16 m long: every shift lands in it.
    const auto walled =
        plainWith([&](City& c) { c.addWall({foot.x - 8, foot.z}, {foot.x + 8, foot.z}, 0, 2); });
    const auto fenced = planOf(*walled);
    require(
        fenced.poles.size() == free.size() - 1 && fenced.count(poles::Skip::Building) == 1 &&
            std::none_of(fenced.poles.begin(), fenced.poles.end(),
                         [&](const auto& s) { return walled->blocked(s.p, s.foot, poles::radiusGround); }),
        "no pole stands in a wall along its foot");

    // An open cut (掘割) beside the street, 16 m of it under the foot line. It meets the street nowhere,
    // has no side walls (its floor is level with the ground) and is no street with poles itself.
    Road cut =
        street({foot.x - koenji.x - 8, foot.z - koenji.z}, {foot.x - koenji.x + 8, foot.z - koenji.z}, 3);
    cut.underpass = true;
    auto dug = cityOf({street({0, 0}, {300, 0}, 4.3f), cut});
    dug->indexRoadSurfaces();
    const auto overCut = planOf(*dug);
    require(overCut.poles.size() == free.size() - 1 && overCut.count(poles::Skip::Building) == 1 &&
                std::none_of(overCut.poles.begin(), overCut.poles.end(),
                             [&](const auto& s) { return dug->nearCut(s.p, poles::radiusGround); }),
            "no pole stands over an open cut beside its street");

    // Two back streets side by side that meet nowhere, so no corner keeps them apart: 4 m off, the first
    // one's feet fall in the other's lanes; 4.65 m off, they miss its road edge by 5 cm and only the
    // pole's girth would reach over its carriageway.
    for (const float apart : {4.f, 4.65f}) {
        const auto pair = cityOf({street({0, 0}, {300, 0}, 4.3f), street({0, apart}, {300, apart}, 4.3f)});
        const auto beside = planOf(*pair);
        require(beside.poles.size() == free.size() && beside.count(poles::Skip::Carriageway) == 10 &&
                    std::none_of(beside.poles.begin(), beside.poles.end(),
                                 [&](const auto& s) { return onAnyCarriageway(*pair, s.p); }),
                "no pole stands on the carriageway of a street beside its own");
        require(std::all_of(beside.poles.begin(), beside.poles.end(),
                            [&](const auto& s) { return pair->roadGap(s.p) >= rules::LANE_CLEAR; }),
                "every pole keeps the audit's LANE_CLEAR from the lanes");
    }

    // A side street's 横断歩道 whose centre lies off this street (so the 4 m along it does not apply).
    // Its stripes come up to 1 m from the foot, where no kerb cut is made (Kerbs cuts them only within
    // 650 m of the centre, the stripes count everywhere); or they stop 2.8 m off it, where its kerb cut
    // still reaches.
    for (const float off : {1.f, 2.8f}) {
        const bool kerbCut = off > 2;
        const auto crossed = plainWith([&](City& c) {
            c.crossings.push_back({{foot.x, foot.z + off}, {foot.x, foot.z + off + 7}});
            if (kerbCut)
                c.kerbs = Kerbs(c);
        });
        const bool stripes = crossed->crossingGap(foot) < rules::MOUTH_SIDE_M;
        const bool lowered = !crossed->kerbs.clear(foot, rules::POST_FOOT_M);
        require(
            stripes != kerbCut && lowered == kerbCut,
            "the near crossing reaches the foot with its stripes alone, the far one with its kerb cut alone");
        const auto moved = planOf(*crossed).poles;
        require(moved.size() == free.size() &&
                    std::all_of(moved.begin(), moved.end(),
                                [&](const auto& s) {
                                    return crossed->crossingGap(s.p) >= rules::MOUTH_SIDE_M &&
                                           crossed->kerbs.clear(s.p, rules::POST_FOOT_M);
                                }) &&
                    std::any_of(moved.begin(), moved.end(),
                                [&](const auto& s) { return std::abs(std::abs(s.p.x - foot.x) - 3) < .01f; }),
                kerbCut ? "a pole moves along the street out of a side street's kerb cut"
                        : "a pole moves along the street off the end of a side street's 横断歩道");
    }
}

void checkJunctions() {
    const auto city = cityOf(crossroads(200, 6, 5));
    const auto plan = planOf(*city);
    require(plan.poles.size() == 4 * 7, "a crossroads adds no pole to the ~30 m stations of its arms");
    for (const auto& site : plan.poles) {
        const auto d = site.p - koenji;
        const bool northSouth = std::abs(d.z) > std::abs(d.x);
        const float along = std::max(std::abs(d.x), std::abs(d.z));
        const float crossingHalf = northSouth ? 3.f : 2.5f;
        require(along >= crossingHalf + poles::CORNER_CLEARANCE,
                "no pole stands within the crossing street's half width plus 3 m of the junction");
        require(!onAnyCarriageway(*city, site.p), "no pole stands on a carriageway");
    }
    // The arms run from the west and the north into the junction and from it to the east and the south,
    // so two of them end their street at the corner and two begin there. Lengths a float cannot hold
    // exactly, and arms a kilometre and more long, put the end station an ulp either side of the edge.
    for (const auto& [ew, ns] : {std::pair{4.3f, 4.3f}, std::pair{6.f, 5.f}, std::pair{9.f, 2.5f}})
        for (float arm : {40.f, 57.3f, 87.3f, 123.45f, 200.f, 251.7f, 333.3f, 399.9f, 1234.5f, 1987.6f}) {
            std::array<float, 4> closest{1e9f, 1e9f, 1e9f, 1e9f};
            for (const auto& site : planOf(*cityOf(crossroads(arm, ew, ns)), 1e5f).poles) {
                const auto d = site.p - koenji;
                const bool northSouth = std::abs(d.z) > std::abs(d.x);
                const int index = northSouth ? (d.z > 0 ? 0 : 1) : (d.x > 0 ? 2 : 3);
                closest[size_t(index)] =
                    std::min(closest[size_t(index)], std::max(std::abs(d.x), std::abs(d.z)));
            }
            // The widest street at the node, its half, the clearance and the margin.
            const float corner = std::max(ew, ns) / 2 + poles::CORNER_CLEARANCE + poles::CORNER_MARGIN;
            require(std::all_of(closest.begin(), closest.end(),
                                [&](float a) { return std::abs(a - corner) < .01f; }),
                    "each arm's end pole stands at the corner's edge, at either end of its street");
        }
    // A sign post on each arm's corner pole and another 3 m further out: the corner pole slides past
    // both, away from the junction, and never into the corner. The arms that end their street at the
    // junction try the corner with their first shift (+3), those that begin there with their second (-3).
    StreetPlan posts;
    for (const auto& site : plan.poles) {
        const auto d = site.p - koenji;
        const bool northSouth = std::abs(d.z) > std::abs(d.x);
        const bool atCorner = std::max(std::abs(d.x), std::abs(d.z)) < 12;
        if (!atCorner)
            continue;
        const Point out = northSouth ? Point{0, d.z > 0 ? 1.f : -1.f} : Point{d.x > 0 ? 1.f : -1.f, 0};
        for (const Point p : {site.p, site.p + out * 3}) {
            posts.feet.add(int(posts.posts.size()), p, p);
            posts.posts.push_back({p, {0, -1}, 0, 3, "sign"});
        }
    }
    const auto slid = poles::plan(*city, posts, 2000).poles;
    require(posts.posts.size() == 8 && slid.size() == plan.poles.size(),
            "a corner pole moves off two sign posts instead of going");
    std::array<float, 4> nearest{1e9f, 1e9f, 1e9f, 1e9f};
    for (const auto& site : slid) {
        const auto d = site.p - koenji;
        const bool northSouth = std::abs(d.z) > std::abs(d.x);
        const float along = std::max(std::abs(d.x), std::abs(d.z));
        require(along >= (northSouth ? 3.f : 2.5f) + poles::CORNER_CLEARANCE,
                "a pole slid off a post never stands within the crossing street's half width plus 3 m");
        const int arm = northSouth ? (d.z > 0 ? 0 : 1) : (d.x > 0 ? 2 : 3);
        nearest[size_t(arm)] = std::min(nearest[size_t(arm)], along);
    }
    const float corner = 3 + poles::CORNER_CLEARANCE + poles::CORNER_MARGIN;
    require(
        std::all_of(nearest.begin(), nearest.end(), [&](float a) { return std::abs(a - corner - 6) < .01f; }),
        "on every arm it slides 6 m away from the junction, past the corner's edge and both posts");

    // A 9 m loop hung off a 2.5 m lane (a 投げ縄): at its junction the loop's corner keeps the lane's
    // half width, as in the Web planner, not that of the loop's own other end.
    const auto hung = planOf(*cityOf({street({0, 0}, {100, 0}, 9), street({100, 0}, {100, 100}, 9),
                                      street({100, 100}, {0, 100}, 9), street({0, 100}, {0, 0}, 9),
                                      street({0, -100}, {0, 0}, 2.5f)}));
    float first = 1e9f, last = 0;
    for (const auto& site : hung.poles) {
        const auto& ends = hung.ends[size_t(site.chain)];
        const bool loop = ends[0] == ends[1];
        if (!loop)
            continue;
        first = std::min(first, site.s);
        last = std::max(last, site.s);
    }
    const float lane = 2.5f / 2 + poles::CORNER_CLEARANCE + poles::CORNER_MARGIN;
    require(std::abs(first - lane) < .01f && std::abs(400 - last - lane) < .01f,
            "a loop's end poles stand at the corner's edge the lane it hangs off sets");

    const auto stubs = planOf(*cityOf(crossroads(24, 6, 5)));
    require(!stubs.poles.empty(), "short arms still get a pole each");
    for (const auto& site : stubs.poles) {
        const auto d = site.p - koenji;
        const float crossingHalf = std::abs(d.z) > std::abs(d.x) ? 3.f : 2.5f;
        require(std::max(std::abs(d.x), std::abs(d.z)) >= crossingHalf + poles::CORNER_CLEARANCE,
                "and keep the corners clear");
    }
}

void checkBands() {
    const auto narrow = planOf(*cityOf({street({0, 0}, {300, 0}, 2.5f)})).poles;
    require(!narrow.empty() && std::all_of(narrow.begin(), narrow.end(),
                                           [](const auto& s) { return s.band == poles::Band::Narrow; }),
            "every pole on a street of the narrowest class (3 m 未満) carries the 電柱標識板");
    const auto corners = planOf(*cityOf(crossroads(200, 6, 6))).poles;
    int byCorner = 0;
    for (const auto& site : corners) {
        if (distance(site.p, koenji) >= 12)
            continue;
        ++byCorner;
        require(site.band == poles::Band::Corner, "the poles at a junction's corners carry it");
    }
    require(byCorner == 4, "each arm has a corner pole");
    const auto bend =
        planOf(*cityOf({street({0, 0}, {135, 0}, 4.3f), street({135, 0}, {135, -165}, 4.3f)})).poles;
    int bent = 0;
    for (const auto& site : bend) {
        const float fromBend = std::abs(site.s - 135);
        if (fromBend <= poles::BAND_RULE_bendSpan)
            bent += int(site.band == poles::Band::Bend);
        else if (fromBend > poles::BAND_RULE_bendSpan + 1)
            require(site.band != poles::Band::Bend,
                    "the poles on the straights either side are not banded for it");
    }
    require(bent == 1, "the pole where the street turns 90° carries it");

    vector<Road> parallel;
    parallel.reserve(30);
    for (int k = 0; k < 30; ++k)
        parallel.push_back(street({0, 40.f * float(k)}, {3000, 40.f * float(k)}, 4.3f));
    const auto many = planOf(*cityOf(std::move(parallel)), 1e5f).poles;
    int other = 0, transformer = 0, closure = 0;
    for (const auto& site : many) {
        require(site.band == poles::Band::None || site.band == poles::Band::Other,
                "a long straight 4.3 m street has no corner, narrow or bend poles");
        other += int(site.band == poles::Band::Other);
        transformer += int(site.transformer);
        closure += int(site.closure);
    }
    const auto share = [&](int n) { return float(n) / float(many.size()); };
    require(many.size() == 3000, "thirty 3 km streets get 100 poles each");
    require(std::abs(share(other) - poles::BAND_RULE_otherShare) < .03f,
            "about BAND_RULE.otherShare of the rest carry it, from the pole's seed");
    require(std::abs(share(transformer) - poles::TRANSFORMER_SHARE) < .05f &&
                std::abs(share(closure) - poles::CLOSURE_SHARE) < .05f,
            "the 柱上変圧器 and the 接続箱 go on their shares of the poles");
}

// The drawn road comes out wider than the GSI class where lane evidence widens it (City.cpp
// streets()). The feet keep off the drawn carriageway by the same measure the planner keeps them off
// any carriageway, so the own street never swallows its own poles.
void checkDrawnWidths() {
    for (const float drawn : {3.8f, 4.3f, 4.4f, 4.5f, 5.f, 6.f}) {
        auto road = street({0, 0}, {300, 0}, 4.3f);
        road.width = drawn;
        const auto city = cityOf({road});
        const auto sites = planOf(*city).poles;
        const float lateral = std::max(4.3f, drawn) / 2 + poles::POLE_SETBACK;
        require(
            sites.size() == 10 && std::all_of(sites.begin(), sites.end(),
                                              [&](const auto& s) {
                                                  return std::abs(s.p.z - koenji.z - lateral) < .01f &&
                                                         !onAnyCarriageway(*city, s.p);
                                              }),
            "a GSI 4.3 m street drawn at any width keeps its ten poles POLE_SETBACK behind the wider edge");
    }
}

void checkRebuilds() {
    // Three streets: one near both centres, one only near the first, one only near the second.
    const auto roads = [](bool rebuilt) {
        vector<Road> list{street({0, 0}, {100, 0}, 4.3f),      street({100, 0}, {200, 0}, 4.3f),
                          street({200, 0}, {300, 0}, 4.3f),    street({-600, 0}, {-600, -300}, 4.3f),
                          street({900, 0}, {900, -150}, 4.3f), street({900, -150}, {900, -300}, 4.3f)};
        if (!rebuilt)
            return list;
        std::swap(list[1].a, list[1].b);
        list[0].closure = 2;
        list[2].fitted = true;
        list[2].originalWidth = list[2].width;
        list[2].width = 3.8f;
        std::reverse(list.begin(), list.end());
        return list;
    };
    const auto ownStreet = [](const poles::Plan& plan) {
        vector<poles::Site> sites;
        for (const auto& site : plan.poles)
            if (std::abs(site.p.z - koenji.z) < 5)
                sites.push_back(site);
        return byPlace(std::move(sites));
    };
    const auto first = planOf(*cityOf(roads(false)), 710);
    const auto second = planOf(*cityOf(roads(true), koenji + Point{240, 0}), 710);
    const auto shared = ownStreet(first);
    require(shared.size() == 10 && first.poles.size() == 20 && second.poles.size() == 20 &&
                std::none_of(first.poles.begin(), first.poles.end(),
                             [](const auto& s) { return s.p.x > koenji.x + 800; }) &&
                std::none_of(second.poles.begin(), second.poles.end(),
                             [](const auto& s) { return s.p.x < koenji.x - 500; }),
            "each centre plans the streets within its radius");
    require(sameSites(shared, ownStreet(second)),
            "a City rebuilt 240 m on, at another hour and with another fit, keeps the poles of the streets "
            "both hold: place, seed, band and equipment");
    const auto spansOf = [&](const poles::Plan& plan) {
        std::set<std::pair<uint32_t, uint32_t>> found;
        for (const auto& span : plan.spans) {
            const auto &a = plan.poles[size_t(span.a)], &b = plan.poles[size_t(span.b)];
            const bool own = std::abs(a.p.z - koenji.z) < 5 && std::abs(b.p.z - koenji.z) < 5;
            if (own)
                found.insert({std::min(a.seed, b.seed), std::max(a.seed, b.seed)});
        }
        return found;
    };
    require(spansOf(first).size() == shared.size() - 1 && spansOf(first) == spansOf(second),
            "and hangs the same spans between them");

    auto fitted = cityOf(roads(false));
    auto& graph = fitted->graph;
    const Point shift{0, .5f};
    for (auto& node : graph.nodes)
        if (std::abs(node.p.z - koenji.z) < 1 && node.p.x > koenji.x - 1 && node.p.x < koenji.x + 301) {
            node.p += shift;
            node.adjustment = shift;
        }
    graph.edges = Grid(48);
    for (size_t i = 0; i < graph.roads.size(); ++i) {
        auto& r = graph.roads[i];
        r.a = graph.nodes[size_t(r.from)].p;
        r.b = graph.nodes[size_t(r.to)].p;
        graph.edges.add(int(i), r.a, r.b);
    }
    require(
        sameSites(shared, ownStreet(planOf(*fitted, 710)), shift),
        "a street the PLATEAU fit moves carries its poles along with the same seeds, bands and equipment");

    // PLATEAU's road tiles reach the street in one City and not in the other (the 5×5 are read round
    // the centre, so a street 992 m off may lie past them): there its 車道部 runs a metre past the GSI
    // foot line, all along.
    auto read = cityOf(roads(false));
    const float foot = 4.3f / 2 + poles::POLE_SETBACK;
    const Point lo{koenji.x - 1, koenji.z - 3}, hi{koenji.x + 301, koenji.z + foot + 1};
    pave(*read, {lo, {hi.x, lo.z}, hi, {lo.x, hi.z}});
    const auto onPlateau = ownStreet(planOf(*read, 710));
    bool kept = onPlateau.size() == shared.size();
    for (size_t i = 0; kept && i < shared.size(); ++i) {
        const auto &a = shared[i], &b = onPlateau[i];
        const float out = b.p.z - a.p.z;
        kept = std::abs(a.p.x - b.p.x) < 1e-3f && std::abs(out - 1 - poles::POLE_SETBACK) < .05f &&
               a.seed == b.seed && a.band == b.band && a.transformer == b.transformer &&
               a.closure == b.closure;
    }
    require(kept,
            "a street PLATEAU's tiles reach keeps every pole, seed and equipment, moved out off its 車道部");
}
// A building `top` m high over the box lo–hi (City::inBuilding reads its walls, City::blocked its grid).
void build(City& city, Point lo, Point hi, float top) {
    Building block;
    block.box.add(lo);
    block.box.add(hi);
    const Ring outline{lo, {hi.x, lo.z}, hi, {lo.x, hi.z}};
    for (size_t i = 0; i < outline.size(); ++i)
        block.walls.emplace_back(outline[i], outline[(i + 1) % outline.size()]);
    block.top = top;
    city.buildingGrid.add(int(city.buildings.size()), lo, hi);
    city.buildings.push_back(block);
}
// The poles the spans join into one line of wires, counted.
size_t groups(const poles::Plan& plan) {
    vector<size_t> parent(plan.poles.size());
    std::iota(parent.begin(), parent.end(), 0);
    const auto find = [&](size_t i) {
        while (parent[i] != i)
            i = parent[i] = parent[parent[i]];
        return i;
    };
    for (const auto& span : plan.spans)
        parent[find(size_t(span.a))] = find(size_t(span.b));
    size_t count = 0;
    for (size_t i = 0; i < parent.size(); ++i)
        count += size_t(find(i) == i);
    return count;
}
// Whether the two segments cross in plan.
bool intersect(Point a, Point b, Point c, Point d) {
    const float d1 = cross(b - a, c - a), d2 = cross(b - a, d - a);
    const float d3 = cross(d - c, a - c), d4 = cross(d - c, b - c);
    return ((d1 > 0) != (d2 > 0)) && ((d3 > 0) != (d4 > 0));
}

// The wires (utilityPoles.ts spanSteps, wireHolds, WireBuilder, addDrops) against the Web edition's
// tests/utilityPoles.test.ts "the wires" and its span rules.
void checkWires() {
    // The heights the law asks of the wires, at their lowest on the longest span.
    const auto holds = poles::wireHolds();
    require(holds.size() == 8, "three 高圧, three 低圧 and two 通信 wires");
    for (const auto& hold : holds) {
        const float low = poles::lowestOfSpan(hold.y, hold.y, poles::MAX_SPAN);
        const bool comm = hold.cls == poles::WireClass::Comm;
        require(low >= (comm ? poles::CROSSING_HEIGHT_comm : poles::CROSSING_HEIGHT_power),
                "on the longest span power keeps 6 m over a road and 通信 5 m at its lowest");
        require(low >= poles::ROAD_OCCUPANCY_wireLowest, "and every wire 5 m over the road along it");
    }
    const auto extreme = [&](poles::WireClass cls, bool top) {
        float found = top ? -1e9f : 1e9f;
        for (const auto& hold : holds)
            if (hold.cls == cls)
                found = top ? std::max(found, hold.y) : std::min(found, hold.y);
        return found;
    };
    using poles::WireClass;
    require(extreme(WireClass::High, false) - extreme(WireClass::Low, true) >=
                    poles::WIRE_SEPARATION_highToLow &&
                extreme(WireClass::Low, false) - extreme(WireClass::Comm, true) >=
                    poles::WIRE_SEPARATION_lowToComm,
            "高圧 hangs above 低圧 above 通信, kept apart as 解釈 第80条 and the 共架 rules ask");
    // A 引込線 across a 12 m street, from the lowest 低圧 hold to the far wall: over the far road edge.
    const float from = poles::low_y[poles::DROP_HOLD], to = poles::DROP_LINE_across;
    const float span = 6 + 6 + poles::POLE_SETBACK + 1, t = (12 + poles::POLE_SETBACK) / span;
    const float overEdge = from + (to - from) * t - 4 * poles::DROP_LINE_sag * t * (1 - t);
    require(overEdge >= poles::CROSSING_HEIGHT_power,
            "a 引込線 across the street hangs no lower over it than the wires along it");

    // The ribbon: each point of the centreline twice, told apart by the sign of the radius.
    Mesh ribbon;
    ribbon.wire({0, 10, 0}, {30, 10, 0}, .007f, .45f, rgb(poles::WIRE_COLOUR), poles::WIRE_PIECES);
    const auto& v = ribbon.vertices;
    bool paired = v.size() == size_t(poles::WIRE_PIECES + 1) * 2 &&
                  ribbon.indices.size() == size_t(poles::WIRE_PIECES) * 6;
    for (size_t i = 0; paired && i + 1 < v.size(); i += 2)
        paired = simd_distance(v[i].p, v[i + 1].p) < 1e-6f && v[i].uv.x < 0 && v[i + 1].uv.x > 0 &&
                 std::abs(std::abs(v[i].uv.x) - .007f) < 1e-6f && std::abs(v[i + 1].uv.x - .007f) < 1e-6f &&
                 std::abs(simd_length(v[i].normal) - 1) < 1e-5f && v[i].kind == Wire && v[i + 1].kind == Wire;
    require(paired, "a wire is (PIECES + 1) × 2 vertices on its centreline, the pair's radius of opposite "
                    "signs, the tangent of unit length");
    require(std::abs(v[size_t(poles::WIRE_PIECES)].p.y - (10 - .45f)) < 1e-4f,
            "and sags its full sag at the middle of the span");

    // Along one street: neighbours in station order, never longer than MAX_SPAN, over no carriageway.
    const auto straight = planOf(*cityOf({street({0, 0}, {300, 0}, 4.3f)}));
    require(straight.spans.size() == straight.poles.size() - 1 && groups(straight) == 1 &&
                std::none_of(straight.spans.begin(), straight.spans.end(),
                             [](const auto& s) { return s.crossing; }),
            "the poles of a street hang one line of wires, neighbour to neighbour, across nothing");
    // Each wire's run in plan from 0.7 m behind the poles' axes to 0.8 m over the road.
    const auto runs = poles::wireRuns(straight);
    float behind = 1e9f, over = -1e9f;
    for (const auto& run : runs) {
        const float held = std::abs(straight.poles[0].p.z - koenji.z) - std::abs(run.a.z - koenji.z);
        behind = std::min(behind, held);
        over = std::max(over, held);
    }
    require(std::abs(behind - *std::min_element(std::begin(poles::high_z), std::end(poles::high_z))) < .05f &&
                std::abs(over - .8f) < .05f && runs.size() == straight.spans.size() * 4,
            "each wire runs in plan from 0.7 m behind the poles to 0.8 m over the road, four lines a span");

    // A crossroads: the end poles of the four arms join across the junction into one line of wires,
    // no span longer than MAX_SPAN and none across a corner plot.
    const auto junctionCity = cityOf(crossroads(200, 6, 5));
    const auto junction = planOf(*junctionCity);
    require(groups(junction) == 1, "the wires go on round the corners and across the junction");
    bool overPlot = false, tooLong = false, crossed = false;
    for (const auto& s : junction.spans) {
        const auto &a = junction.poles[size_t(s.a)], &b = junction.poles[size_t(s.b)];
        tooLong |= distance(a.p, b.p) > poles::MAX_SPAN;
        crossed |= s.crossing;
        if (a.chain == b.chain)
            continue;
        for (int k = 1; k < 10; ++k) {
            const Point p = mix(a.p, b.p, float(k) / 10);
            const bool beside = std::any_of(
                junctionCity->graph.roads.begin(), junctionCity->graph.roads.end(), [&](const Road& r) {
                    return distance(p, nearest(p, r.a, r.b)) <
                           r.width * .5f + poles::POLE_SETBACK + poles::SPAN_ROADSIDE;
                });
            overPlot |= !beside;
        }
    }
    require(!tooLong && !overPlot, "no span is longer than MAX_SPAN, none hangs across a corner plot");
    require(crossed, "and some cross a carriageway at the junction");
    // A crossing span's three 高圧 do not cross each other in plan.
    bool tangled = false;
    for (const auto& s : junction.spans) {
        if (!s.crossing)
            continue;
        vector<poles::Wire> high;
        for (const auto& w : poles::wiresOf(junction, s))
            if (w.cls == poles::WireClass::High)
                high.push_back(w);
        for (size_t i = 0; i < high.size(); ++i)
            for (size_t j = i + 1; j < high.size(); ++j)
                tangled |= intersect(high[i].a, high[i].b, high[j].a, high[j].b);
    }
    require(!tangled, "the 高圧 of a span across the street are paired so they do not cross");

    // An arterial between two side streets: no wire hangs across it.
    const auto split = planOf(*cityOf(
        {street({-200, 0}, {200, 0}, 22, 1), street({0, -200}, {0, 0}, 6), street({0, 0}, {0, 200}, 6)}));
    require(!split.spans.empty() && std::all_of(split.spans.begin(), split.spans.end(),
                                                [&](const auto& s) {
                                                    return (split.poles[size_t(s.a)].p.z > koenji.z) ==
                                                           (split.poles[size_t(s.b)].p.z > koenji.z);
                                                }),
            "no wire hangs across an arterial");

    // A viaduct between two poles: the wires stop either side of it.
    const auto& free = straight.poles;
    const float between = (free[3].p.x + free[4].p.x) * .5f - koenji.x;
    Road viaduct = street({between, -60}, {between, 60}, 6);
    viaduct.deck = viaduct.bridge = true;
    viaduct.y0 = viaduct.y1 = 9;
    viaduct.girder = 2;
    auto under = cityOf({street({0, 0}, {300, 0}, 4.3f), viaduct});
    under->indexRoadSurfaces();
    const auto decked = planOf(*under);
    require(decked.poles.size() == free.size() && decked.spans.size() == free.size() - 2 &&
                std::none_of(decked.spans.begin(), decked.spans.end(),
                             [&](const auto& s) {
                                 const float xa = decked.poles[size_t(s.a)].p.x - koenji.x;
                                 const float xb = decked.poles[size_t(s.b)].p.x - koenji.x;
                                 return std::min(xa, xb) < between && std::max(xa, xb) > between;
                             }),
            "no span hangs under a viaduct");

    // A crest 3 m high between two poles standing on level ground: the wires would come under 5 m over
    // it, so that span is not hung and the rest are.
    auto crested = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    auto dem = std::make_shared<DEM>();
    dem->tile = Tile::at(koenji + Point{between, 0}, 15);
    dem->samples.assign(size_t(256) * 256, 0.f);
    const auto lo = dem->tile.point(), hi = dem->tile.point(1, 1);
    for (int column = 0; column < 256; ++column) {
        const float x = lo.x + (float(column) + .5f) / 256 * (hi.x - lo.x) - koenji.x;
        if (std::abs(x - between) < 3)
            for (int row = 0; row < 256; ++row)
                dem->samples[size_t(row) * 256 + size_t(column)] = 3;
    }
    crested->survey.terrain = {dem};
    const auto overCrest = planOf(*crested);
    require(overCrest.poles.size() == free.size() && overCrest.spans.size() == free.size() - 2,
            "no span hangs where its wires would come under 5 m over the ground between the poles");
    for (const auto& s : overCrest.spans) {
        const auto clear = poles::clearanceOf(*crested, poles::wiresOf(overCrest, s));
        require(clear.lowest >= poles::ROAD_OCCUPANCY_wireLowest, "and the others keep 5 m over it");
    }

    // 引込線: to a wall behind the pole or across the street, fixed DROP_LINE.behind or .across up it;
    // none where no building stands.
    require(straight.drops.empty(), "no 引込線 without a building to take it");
    auto housed = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    for (const float sign : {-1.f, 1.f})
        build(*housed, {koenji.x - 10, koenji.z + sign * 4.5f}, {koenji.x + 310, koenji.z + sign * 16}, 10);
    const auto served = planOf(*housed);
    require(!served.drops.empty() && served.drops.size() <= served.poles.size() * 2,
            "some poles send one or two 引込線 to the houses");
    for (const auto& drop : served.drops) {
        const auto& site = served.poles[size_t(drop.pole)];
        const bool sameSide = (drop.to.z > koenji.z) == (site.p.z > koenji.z);
        const float fixed = drop.top - housed->surfaceHeight(drop.to);
        require(housed->inBuilding(drop.to, drop.top) && sameSide != drop.across &&
                    std::abs(fixed - (drop.across ? poles::DROP_LINE_across : poles::DROP_LINE_behind)) <
                        1e-3f,
                "each ends on a wall behind its pole or across the street, at the height it is fixed at");
        const auto wire = poles::wireOf(served, drop);
        require(std::abs(wire.ya - site.foot - poles::low_y[poles::DROP_HOLD]) < 1e-4f &&
                    wire.sag == poles::DROP_LINE_sag,
                "from the lowest 低圧 hold, sagging DROP_LINE.sag");
    }
}

// The 貼り紙 and はり札 (PolePosters.cpp) against the Web edition's tests/polePosters.test.ts: which
// poles carry what, where on the pole, and the shapes.
void checkPosters() {
    using poles::PosterForm;
    using poles::PosterSlot;
    vector<uint32_t> seeds;
    seeds.reserve(20000);
    for (uint32_t i = 0; i < 20000; ++i)
        seeds.push_back(hash32(i * 7919u + 1));
    vector<vector<PosterSlot>> all;
    all.reserve(seeds.size());
    for (const auto seed : seeds)
        all.push_back(poles::posterSlots(seed, true));
    const auto isFlyer = [](const PosterSlot& s) {
        return s.form == PosterForm::Paper && !poles::isRemnant(s);
    };
    const auto shareOf = [&](auto pick) {
        return float(std::count_if(all.begin(), all.end(), pick)) / float(all.size());
    };
    const auto carries = [](auto pick) {
        return
            [pick](const vector<PosterSlot>& slots) { return std::any_of(slots.begin(), slots.end(), pick); };
    };

    // The same seed gives the same posters, whatever else was drawn before.
    for (size_t i = 0; i < 500; ++i) {
        const auto again = poles::posterSlots(seeds[i], true);
        bool same = again.size() == all[i].size();
        for (size_t k = 0; same && k < again.size(); ++k)
            same = again[k].form == all[i][k].form && again[k].layer == all[i][k].layer &&
                   again[k].yaw == all[i][k].yaw && again[k].bottom == all[i][k].bottom &&
                   again[k].radius == all[i][k].radius;
        require(same, "a pole carries the same posters every time, from its seed alone");
    }

    // The shares the Web assumes (posterAssumptions.ts), within 1.5 points over 20,000 poles, and the
    // poles left bare about the product of the three misses (about half).
    const float flyers = shareOf(carries(isFlyer));
    const float remnants = shareOf(carries([](const PosterSlot& s) { return poles::isRemnant(s); }));
    const float plates = shareOf(carries([](const PosterSlot& s) { return s.form == PosterForm::Plate; }));
    const float bare = shareOf([](const vector<PosterSlot>& s) { return s.empty(); });
    require(std::abs(flyers - poles::FLYER_SHARE) < .015f, "FLYER_SHARE of the poles carry a whole flyer");
    require(std::abs(remnants - poles::REMNANT_SHARE) < .015f, "REMNANT_SHARE of the poles carry a remnant");
    require(std::abs(plates - poles::PLATE_SHARE) < .015f, "PLATE_SHARE of the poles carry a plate");
    const float bareExpected =
        (1 - poles::FLYER_SHARE) * (1 - poles::REMNANT_SHARE) * (1 - poles::PLATE_SHARE);
    require(std::abs(bare - bareExpected) < .015f && bare > .45f, "about half the poles carry nothing");
    // Drawn apart from the pole's equipment: a transformer says nothing of a remnant.
    int withTransformer = 0, remnantWithTransformer = 0;
    for (size_t i = 0; i < seeds.size(); ++i) {
        const bool transformer = random01(seeds[i] + 0x9e3779b9u) < poles::TRANSFORMER_SHARE;
        withTransformer += int(transformer);
        remnantWithTransformer +=
            int(transformer && carries([](const PosterSlot& s) { return poles::isRemnant(s); })(all[i]));
    }
    require(std::abs(float(remnantWithTransformer) / float(withTransformer) - poles::REMNANT_SHARE) < .04f,
            "the posters draw apart from the transformer, the closure, the band and the 引込線");

    // At most three whole flyers on a pole, and every design shows up.
    std::set<int> paperUsed, plateUsed;
    int plateCount = 0, scripture = 0;
    for (const auto& slots : all) {
        require(std::count_if(slots.begin(), slots.end(), isFlyer) <= 3,
                "no pole carries more than three flyers");
        for (const auto& s : slots) {
            (s.form == PosterForm::Paper ? paperUsed : plateUsed).insert(s.layer);
            if (s.form != PosterForm::Plate)
                continue;
            ++plateCount;
            scripture += int(std::string_view(poles::kindOf(s)) == "scripture");
        }
    }
    require(int(paperUsed.size()) == poles::paperFaces && int(plateUsed.size()) == poles::plateFaces,
            "every flyer and every plate of the sheet is used");
    require(std::abs(float(scripture) / float(plateCount) - poles::PLATE_WEIGHTS_scripture) < .05f,
            "plates of scripture hang most often, PLATE_WEIGHTS.scripture of them");

    // Where on the pole: a flyer wholly above the band and under the step bolts, or wholly on the band;
    // just off the concrete or the band, never inside; a sheet over another a LAYER_STEP out.
    const float paperHeight = poles::POSTER_SIZE_paper_height;
    int overlaps = 0;
    for (const bool hasBand : {true, false})
        for (size_t i = 0; i < seeds.size(); ++i) {
            const auto slots = hasBand ? all[i] : poles::posterSlots(seeds[i], false);
            vector<const PosterSlot*> sheets;
            for (const auto& s : slots) {
                if (s.form == PosterForm::Plate) {
                    const bool straight = s.yaw == 0.f || s.yaw == pi;
                    require(straight, "a plate faces the street or the houses only");
                    require(poles::POSTER_SIZE_plate_width / 2 <
                                    poles::poleRadiusAt(s.bottom + poles::POSTER_SIZE_plate_height) &&
                                s.radius > poles::poleRadiusAt(s.bottom),
                            "a plate stays clear of the step bolts and off the concrete");
                    continue;
                }
                const float top = s.bottom + paperHeight;
                const bool above = s.bottom >= poles::band_to && top < poles::steps_from;
                const bool on = s.bottom >= poles::band_from && top <= poles::band_to;
                require(above || on, "a flyer lies wholly above the band under the bolts, or wholly on it");
                const float surface = poles::poleRadiusAt(s.bottom) +
                                      (hasBand && s.bottom < poles::band_to ? poles::band_pad : 0);
                require(s.radius > surface && s.radius - surface < .01f,
                        "paper lies on the concrete or the band, not inside it nor far off it");
                const bool first = sheets.empty();
                if (first)
                    require(std::abs(s.radius - surface - poles::PAPER_GAP) < 1e-6f,
                            "the first sheet keeps PAPER_GAP off the surface, the band's pad only on a "
                            "banded pole");
                for (const auto* under : sheets) {
                    const bool overlapping = s.bottom < under->bottom + paperHeight && under->bottom < top;
                    if (!overlapping)
                        continue;
                    ++overlaps;
                    require(s.radius - under->radius > .001f, "a sheet over another steps LAYER_STEP out");
                }
                sheets.push_back(&s);
            }
        }
    require(overlaps > 100, "enough sheets overlap to tell");

    // The flyer: an arc about the axis facing out, wound counter-clockwise from outside, about a fifth
    // of the way round, u left to right seen from outside and v from the top (Metal's rows run down).
    Mesh paper;
    PosterSlot sheet{PosterForm::Paper, 0, 0, 0, 1};
    poles::addPoster(paper, matrix_identity_float4x4, sheet, 7);
    require(paper.vertices.size() == size_t(2 * (poles::PAPER_SEGMENTS + 1)),
            "the flyer is PAPER_SEGMENTS pieces");
    for (size_t i = 0; i < paper.indices.size(); i += 3) {
        const auto& a = paper.vertices[paper.indices[i]];
        const auto& b = paper.vertices[paper.indices[i + 1]];
        const auto& c = paper.vertices[paper.indices[i + 2]];
        require(simd_dot(simd_cross(b.p - a.p, c.p - a.p), a.normal) > 0,
                "the flyer's triangles wind counter-clockwise seen from outside");
    }
    float minU = 1e6f, maxU = -1e6f, leftX = 0, rightX = 0;
    for (const auto& v : paper.vertices) {
        const F3 radial{v.p.x, 0, v.p.z};
        require(std::abs(simd_length(radial) - 1) < 1e-5f && simd_dot(v.normal, radial) > .9999f,
                "the flyer lies on its radius, its normals out from the axis");
        require(v.kind == Matte && v.texture == 7, "the flyer is matte paper with its face");
        require((v.p.y > .1f) == (v.uv.y < .5f), "v runs from the flyer's top");
        if (v.uv.x < minU) {
            minU = v.uv.x;
            leftX = v.p.x;
        }
        if (v.uv.x > maxU) {
            maxU = v.uv.x;
            rightX = v.p.x;
        }
    }
    require(rightX > leftX, "u grows to the right seen from outside (+Z)");
    const float arc = 2 * std::asin(rightX) / (2 * pi);
    require(arc > .15f && arc < .25f, "the flyer wraps about a fifth of the way round");

    // The plate: the face on the front alone, bare metal elsewhere in the Web's grey brought to the
    // stored colour; its back at the slot's radius.
    Mesh plate;
    poles::addPoster(plate, matrix_identity_float4x4, PosterSlot{PosterForm::Plate, 0, 0, 0, .2f}, 9);
    int faces = 0;
    for (const auto& v : plate.vertices) {
        const bool front = v.normal.z > .5f;
        require(v.texture == (front ? 9u : 0u), "only the plate's front shows its face");
        faces += int(front);
        if (!front)
            require(std::abs(v.color.x - std::pow(poles::PLATE_METAL[0], 1 / 2.2f)) < 1e-5f,
                    "the plate's edges and back are the Web's galvanised grey");
        require(v.p.z >= .2f - 1e-6f && v.p.z <= .2f + poles::POSTER_SIZE_plate_thickness + 1e-6f,
                "the plate stands from its radius out by its thickness");
    }
    require(faces == 4, "one face carries the artwork");

    // In a pole's frame: a flyer turned yaw 0 faces the carriageway, as the arm.
    const Point toRoad = unit(Point{.6f, -.8f});
    Mesh turned;
    poles::addPoster(turned, pose(Point{}, 0, yawOf(toRoad)), sheet, 7);
    const auto& middle = turned.vertices[size_t(poles::PAPER_SEGMENTS)];
    require(distance(Point{middle.normal.x, middle.normal.z}, toRoad) < 1e-4f,
            "a poster's yaw counts from the side facing the carriageway");
}
} // namespace

void checkPoles() {
    checkRules();
    checkStreets();
    checkClearances();
    checkFeet();
    checkDrawnWidths();
    checkJunctions();
    checkBands();
    checkRebuilds();
    checkWires();
    checkPosters();
}

// The poles standing in a City (UtilityPoles.cpp install()): posts the rest of the street keeps off,
// walls a car stops at, and the models drawn near and far (Geometry.cpp utilityPoles()).
void checkPoleCity(const Catalog& catalog) {
    auto city = cityOf({street({0, 0}, {300, 0}, 4.3f)});
    city->indexRoadSurfaces();
    city->street.utility = poles::plan(*city, StreetPlan{}, poles::PLAN_RADIUS);
    poles::install(*city);
    const auto& posts = city->street;
    const auto& sites = posts.utility.poles;
    require(sites.size() == 10 && posts.posts.size() == posts.utilityFrom + sites.size(),
            "every planned pole stands in the City");
    for (size_t i = 0; i < sites.size(); ++i) {
        const auto& post = posts.posts[posts.utilityFrom + i];
        require(post.kind == "utilityPole" && post.p == sites[i].p &&
                    std::abs(post.top - post.foot - poles::height) < 1e-3f && !posts.free(sites[i].p, .5f),
                "each pole is a utilityPole post whose foot the kerbside and the street trees keep off");
        const auto& p = sites[i].p;
        const float foot = sites[i].foot, r = poles::radiusGround;
        require(city->blocked(p, foot + 1, r + .01f) && !city->blocked(p, foot + 1, r - .01f) &&
                    city->blocked(p, foot + poles::height - .1f, r + .01f) &&
                    !city->blocked(p, foot + poles::height + .1f, r + .01f),
                "a wall stands round the pole's foot, touching it, from the ground to its top");
        const auto round = std::count_if(city->walls.begin(), city->walls.end(), [&](const auto& wall) {
            return distance(p, nearest(p, wall.a, wall.b)) < r + .01f &&
                   std::abs(wall.bottom - (foot - poles::SUNK)) < 1e-4f && wall.what == Struck::Post;
        });
        require(round == 8, "its eight walls start as deep as the shaft goes into the ground, and a car that "
                            "strikes them strikes a post");
    }

    // A car heading at the pole across the pavement stops at it; one along the street does not, on the
    // centreline or a metre to either side, on this 4.3 m street or a 2.5 m one.
    Pose from, to;
    from.p = sites[4].p - Point{0, 6};
    to.p = sites[4].p + Point{0, 1};
    require(BodySweep(from, to).walls(*city).has_value(), "a car driven at a pole meets it");
    for (const float width : {4.3f, 2.5f}) {
        auto narrow = cityOf({street({0, 0}, {300, 0}, width)});
        narrow->indexRoadSurfaces();
        narrow->street.utility = poles::plan(*narrow, StreetPlan{}, poles::PLAN_RADIUS);
        poles::install(*narrow);
        require(narrow->street.utility.poles.size() == 10, "both streets get their ten poles");
        for (const float off : {-1.f, 0.f, 1.f}) {
            if (width < 3 && off != 0)
                continue;
            Pose a, b;
            a.yaw = b.yaw = pi / 2;
            a.p = koenji + Point{-20, off};
            b.p = koenji + Point{320, off};
            require(!BodySweep(a, b).walls(*narrow), "a car along the street passes its poles");
        }
    }

    // The model: the parts every pole carries, the band, the equipment and the far pole, as tall as the
    // pole the planner reads from pole.json, with the band between band.from and band.to.
    Assets assets(catalog);
    for (const string model :
         {"utilityPole", "utilityPoleBand", "utilityPoleTransformer", "utilityPoleClosure", "utilityPoleFar"})
        require(assets.models.contains(model) && !assets.models.at(model).empty(),
                "every pole part is imported");
    const auto span = [&](const string& model) {
        float lo = 1e6f, hi = -1e6f;
        for (const auto& v : assets.models.at(model).vertices) {
            lo = std::min(lo, v.p.y);
            hi = std::max(hi, v.p.y);
        }
        return std::pair{lo, hi};
    };
    const auto [bottom, top] = span("utilityPole");
    const auto [far0, far1] = span("utilityPoleFar");
    const auto [band0, band1] = span("utilityPoleBand");
    // The shaft goes on SUNK into the ground, so a sloping pavement never shows its end; the wall round
    // it (install()) starts as deep.
    const auto sunk = [](float y) { return std::abs(y + poles::SUNK) < .01f; };
    require(sunk(bottom) && sunk(far0) && std::abs(top - poles::height) < .1f &&
                std::abs(far1 - poles::height) < .1f,
            "the glb's pole stands from SUNK under the ground to pole.json's height, near and far alike");
    require(band0 >= poles::band_from - .01f && band1 <= poles::band_to + .01f,
            "the band lies between pole.json's band.from and band.to");

    // The posters' faces: a layer each before the guide boards' pages, which overwrite the layers from
    // firstGuide on; a remnant cut out by its alpha, with its own colour under the see-through texels
    // rather than the black a premultiplied decode leaves there.
    vector<uint32_t> posterLayers;
    for (const auto form : {poles::PosterForm::Paper, poles::PosterForm::Plate}) {
        const int faces = form == poles::PosterForm::Paper ? poles::paperFaces : poles::plateFaces;
        for (int i = 0; i < faces; ++i) {
            const auto name = poles::layerName(form, i);
            require(assets.textures.ids.contains(name), "every poster face is a layer of the atlas");
            const auto layer = assets.textures.ids.at(name);
            require(layer > 0 && uint32_t(layer) < assets.textures.firstGuide,
                    "the poster layers lie before the guide boards' pages");
            posterLayers.push_back(uint32_t(layer));
            const auto& picture = assets.images.at(size_t(layer));
            require(picture.width == 512 && picture.height == 512, "a poster face fills a 512 × 512 layer");
            int clear = 0, opaque = 0, darkClear = 0;
            for (size_t k = 0; k < picture.rgba.size(); k += 4) {
                const auto a = picture.rgba[k + 3];
                clear += int(a == 0);
                opaque += int(a == 255);
                darkClear +=
                    int(a == 0 && std::max({picture.rgba[k], picture.rgba[k + 1], picture.rgba[k + 2]}) < 40);
            }
            const bool torn = form == poles::PosterForm::Paper &&
                              std::string_view(poles::paperKinds[size_t(i)]) == "remnant";
            if (torn)
                require(clear > 0 && opaque > 0, "a remnant has see-through and opaque texels");
            require(darkClear == 0, "no see-through texel of a poster face is black");
            if (form == poles::PosterForm::Plate)
                require(clear == 0, "a plate is opaque");
        }
    }

    // Near and far: within LOD_near of the eye every pole shows its near parts and no far model,
    // beyond it the far model alone, and only a banded pole carries the band.
    const Scene scene(*city, catalog, assets.textures, Scene::Usage::Inspect);
    Instances objects;
    // Every poster the plan's poles carry is in the scene, on its pole, with its face's layer: a flyer's
    // PAPER_SEGMENTS + 1 pairs of vertices, a plate's front face of four.
    size_t expectedFaces = 0;
    for (const auto& site : sites)
        for (const auto& slot : poles::posterSlots(site.seed, site.band != poles::Band::None))
            expectedFaces +=
                slot.form == poles::PosterForm::Paper ? size_t(2 * (poles::PAPER_SEGMENTS + 1)) : 4;
    require(expectedFaces > 0, "some of the ten poles carry posters");
    size_t faced = 0;
    for (const auto& chunk : scene.chunks)
        for (const auto& v : chunk.mesh.vertices) {
            const bool poster =
                std::find(posterLayers.begin(), posterLayers.end(), v.texture) != posterLayers.end();
            if (!poster)
                continue;
            ++faced;
            require(chunk.range == poles::POSTER_REACH_full, "posters are drawn within POSTER_REACH");
            const Point at{v.p.x, v.p.z};
            const bool onPole = std::any_of(sites.begin(), sites.end(), [&](const auto& site) {
                const float top = poles::POSTER_HEIGHTS_plate[1] + poles::POSTER_SIZE_plate_height;
                return distance(at, site.p) < poles::radiusGround + .06f && v.p.y > site.foot + 1 &&
                       v.p.y < site.foot + top + .01f;
            });
            require(onPole, "each poster hangs on its pole at a hand's height");
        }
    require(faced == expectedFaces, "the scene draws every poster the poles carry, each with its face");

    Frame frame;
    frame.showCar = false;
    const auto placed = [&](const string& model, Point p) {
        int found = 0;
        for (const auto& [key, group] : objects)
            if (key == model)
                for (const auto& object : group)
                    found += int(distance(Point{object.transform.columns[3].x, object.transform.columns[3].z},
                                          p) < .01f);
        return found;
    };
    for (const float gap : {poles::LOD_near - .5f, poles::LOD_near + .5f}) {
        const Point eye = sites[0].p + Point{0, gap};
        frame.camera.eye = xyz(eye, sites[0].foot + 1.5f);
        objectsFor(objects, scene, *city, frame, assets.textures);
        for (const auto& site : sites) {
            const bool near = distance(site.p, eye) < poles::LOD_near;
            const bool banded = site.band != poles::Band::None;
            require(placed("utilityPole", site.p) == int(near) &&
                        placed("utilityPoleFar", site.p) == int(!near),
                    "a pole shows its near parts within LOD_near of the eye and its far model beyond");
            require(placed("utilityPoleBand", site.p) == int(near && banded) &&
                        placed("utilityPoleTransformer", site.p) == int(near && site.transformer) &&
                        placed("utilityPoleClosure", site.p) == int(near && site.closure),
                    "the band and the equipment show only near, on the poles that carry them");
        }
        // The model's +Z is the 腕金's long side and the closure: towards the carriageway, the
        // transformer behind it over the pavement.
        for (const auto& [key, group] : objects)
            for (const auto& object : group) {
                const Point at{object.transform.columns[3].x, object.transform.columns[3].z};
                const auto site = std::find_if(sites.begin(), sites.end(),
                                               [&](const auto& s) { return distance(s.p, at) < .01f; });
                if (site == sites.end())
                    continue;
                const auto z = unit(Point{object.transform.columns[2].x, object.transform.columns[2].z});
                require(distance(z, site->toRoad) < 1e-3f, "every pole part faces its arm towards the road");
            }
    }
}
