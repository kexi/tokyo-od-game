// A ramp's foot joined to the street ahead of it (tests/expresswayRampFeet.test.ts), and where
// an entrance's car is put on that street (tests/expresswayWarp.test.ts entranceLanding).
// The town is flat at 4 m; at(e, n) is e metres east and n metres north, as the Web's test writes it.
#include "RampJoin.hpp"
#include "Checks.hpp"
#include "ExpresswayRules.hpp"
#include "ExpresswayWarp.hpp"
#include "StreetRules.hpp"
#include "Tiles.hpp"

using namespace tokyo;
namespace {
constexpr float ground = 4;
Point at(float e, float n) {
    return {e, -n};
}
bool same(Point a, Point b, float reach = .05f) {
    return distance(a, b) < reach;
}
enum class Way { Both, Along, Against };
Road street(Point a, Point b, Way way = Way::Both, float width = 8, int lanes = 1) {
    Road r;
    r.a = a;
    r.b = b;
    r.width = width;
    r.forward = way == Way::Against ? 0 : lanes;
    r.backward = way == Way::Along ? 0 : lanes;
    r.y0 = r.y1 = ground;
    r.limit = 50;
    return r;
}
// A ramp `run` as one chunk of two stations from `foot`, `top` its other end; `kind` is how its foot ends.
struct Ramp {
    string run = "20";
    Point foot, top;
    bool climbs = true;
    string kind = "ground";
};
Json stationsOf(Point a, Point b) {
    Json st = Json::array();
    double s = 0;
    for (const auto p : {a, b}) {
        const auto geo = unproject(p);
        for (int i = 0; i < rules::STATION_STRIDE; ++i)
            st.push_back(i == rules::ST_s     ? s
                         : i == rules::ST_lon ? geo.lon
                         : i == rules::ST_lat ? geo.lat
                                              : 0.);
        s = distance(a, b);
    }
    return st;
}
struct Site {
    DeckIndex decks;
    vector<Road> roads;
};
Site siteOf(const Ramp& ramp, vector<Road> streets) {
    // An entrance is drawn from its foot up, an exit down to it.
    const auto a = ramp.climbs ? ramp.foot : ramp.top, b = ramp.climbs ? ramp.top : ramp.foot;
    const Json end = {{"kind", ramp.kind}}, open = {{"kind", "open"}};
    Site site;
    site.decks.add({{"chunks",
                     {{{"id", ramp.run + ":0"},
                       {"run", ramp.run},
                       {"k", 0},
                       {"lanes", 1},
                       {"laneWidth", 3.25},
                       {"shoulderL", .5},
                       {"shoulderR", 1.},
                       {"st", stationsOf(a, b)}}}},
                    {"runs",
                     {{{"id", ramp.run},
                       {"cls", "ramp"},
                       {"start", ramp.climbs ? end : open},
                       {"end", ramp.climbs ? open : end}}}}});
    Road deck;
    deck.a = a;
    deck.b = b;
    deck.width = 4.75f;
    deck.forward = 1;
    deck.backward = 0;
    deck.deck = deck.bridge = true;
    deck.y0 = ramp.climbs ? ground : ground + 3;
    deck.y1 = ramp.climbs ? ground + 3 : ground;
    deck.chunk = 0;
    deck.run = std::stoll(ramp.run);
    deck.stationSpan = distance(a, b);
    deck.limit = 60;
    site.roads = std::move(streets);
    // The town's streets reach past the ramp all round: an end near their edge is left for the next area.
    site.roads.push_back(street(at(-300, -300), at(-300, 300)));
    site.roads.push_back(street(at(300, -300), at(300, 300)));
    site.roads.push_back(deck);
    return site;
}
City cityOf(Site site) {
    City city;
    city.decks = std::move(site.decks);
    joinRamps(site.roads, city.decks);
    city.graph.build(std::move(site.roads));
    city.indexRoadSurfaces();
    return city;
}
int connectors(const vector<Road>& roads) {
    return int(std::count_if(roads.begin(), roads.end(), [](const Road& r) { return r.connector; }));
}
const Road& roadOf(const City& city, const Match& m) {
    return city.graph.roads.at(size_t(m.step.edge));
}

void checkJoin() {
    // 芝公園入口: a street of three lanes a side passes 12.6 m ahead of the foot, its nearest vertex further.
    const Ramp ramp{"20", at(0, 0), at(60, 0)};
    auto site = siteOf(ramp, {street(at(-12.6f, -100), at(-12.6f, 100), Way::Both, 18, 3)});
    const auto joined = joinRamps(site.roads, site.decks);
    require(joined.ahead == 1 && joined.unattached.empty() && connectors(site.roads) >= 1,
            "a foot is joined to the street passing ahead of it, wherever the street's own vertices are");
    Graph graph;
    graph.build(site.roads);
    const auto up = graph.plan(at(-14, -80), {0, -1}, {at(40, 0), true}, ground, 0);
    require(!up.empty() && distance(up.path.back(), at(40, 0)) < 4 &&
                graph.roads[size_t(up.steps.back().edge)].deck,
            "a route leads from the street up the ramp");
    const auto deck = std::find_if(graph.roads.begin(), graph.roads.end(),
                                   [](const Road& r) { return r.deck && r.chunk == 0; });
    require(deck != graph.roads.end() && same(deck->a, ramp.foot) && std::abs(deck->length() - 60) < .1f,
            "the ramp's own deck keeps its length: the way to the street is laid beside it");
    const auto start = std::find_if(graph.roads.begin(), graph.roads.end(),
                                    [](const Road& r) { return r.connector && r.landA; });
    require(start != graph.roads.end() && start->forward == 1 && start->backward == 0 &&
                std::abs(start->y0 - ground) < .01f && start->run == 20,
            "the way in runs from the street towards the ramp, at the street's height, of the ramp's run");

    // An exit's way out runs from the deck to the street.
    auto exit = siteOf({"21", at(0, 0), at(60, 0), false}, {street(at(-12.6f, -100), at(-12.6f, 100))});
    require(joinRamps(exit.roads, exit.decks).ahead == 1, "an exit's foot is joined as an entrance's");
    graph.build(exit.roads);
    const auto down = graph.plan(at(50, 0), {-1, 0}, at(-12.6f, 80), ground + 2, 1);
    require(!down.empty() && distance(down.path.back(), at(-12.6f, 80)) < 6,
            "a route leads down the exit onto the street");

    // The height it is joined within (footRise): a street 4 m under a foot is another level, as every
    // street is while no terrain is loaded.
    auto low = street(at(-12.6f, -100), at(-12.6f, 100));
    low.y0 = low.y1 = 0;
    auto offline = siteOf(ramp, {low});
    const auto apart = joinRamps(offline.roads, offline.decks);
    require(apart.ahead + apart.inside + apart.steep == 0 && apart.unattached.size() == 1 &&
                apart.unattached.front().run == "20" && apart.unattached.front().start &&
                connectors(offline.roads) == 0,
            "a foot 4 m over the street is not joined to it, and is reported");

    // Behind the end face there is only the deck: a street beside the ramp is not a way in.
    auto beside = siteOf(ramp, {street(at(10, 12), at(100, 12))});
    require(joinRamps(beside.roads, beside.decks).unattached.size() == 1,
            "a street alongside the ramp is not joined through its parapet");
    auto far = siteOf(ramp, {street(at(-26, -100), at(-26, 100))});
    require(joinRamps(far.roads, far.decks).unattached.size() == 1,
            "a street whose edge is over 15 m from the lead point is out of reach");
    auto open =
        siteOf({"20", at(0, 0), at(60, 0), true, "open"}, {street(at(-12.6f, -100), at(-12.6f, 100))});
    require(joinRamps(open.roads, open.decks).ahead == 0 && connectors(open.roads) == 0,
            "an end that does not stand on the ground is not a foot");

    // Rule (c): the only street crosses the ramp inside its foot.
    auto inside = siteOf(ramp, {street(at(8, -100), at(8, 100))});
    const auto crossed = joinRamps(inside.roads, inside.decks);
    require(crossed.inside == 1 && connectors(inside.roads) == 0,
            "a street across the foot is joined to the deck there, with no way laid");
    graph.build(inside.roads);
    const auto across = graph.plan(at(6, -80), {0, -1}, {at(45, 0), true}, ground, 0);
    require(!across.empty() && distance(across.path.back(), at(45, 0)) < 4,
            "and a route turns from that street up the ramp");
    // A ramp climbing 1 m in 5: the street is met at the deck's height there, not at the foot's.
    const auto climbing = [&](float e) {
        auto site = siteOf(ramp, {street(at(e, -100), at(e, 100))});
        site.roads.back().y1 = ground + 12;
        return site;
    };
    auto met = climbing(6);
    require(joinRamps(met.roads, met.decks).inside == 1, "a street 1.2 m under the deck is joined to it");
    graph.build(met.roads);
    float bend = 0;
    int pieces = 0;
    for (const auto& r : graph.roads) {
        if (!r.deck)
            continue;
        ++pieces;
        for (const auto& [p, y] : {std::pair{r.a, r.y0}, std::pair{r.b, r.y1}})
            bend = std::max(bend, std::abs(y - (ground + distance(ramp.foot, p) / 5)));
    }
    require(pieces == 2 && bend < .01f,
            "the ramp's deck climbs on as its data say, with no dip to the street it is joined to");
    auto passed = climbing(12);
    require(joinRamps(passed.roads, passed.decks).inside == 0,
            "a street 2.4 m under the deck passes below it, however level with the foot");
    // A crossing a hand's breadth short of the deck's next piece, where a piece that short is dropped.
    auto seam = siteOf(ramp, {street(at(5.8f, -100), at(5.8f, 100))});
    auto next = seam.roads.back();
    auto& first = seam.roads.back();
    first.b = next.a = at(6, 0);
    first.y1 = next.y0 = ground + .3f;
    first.stationSpan = next.station = 6;
    next.stationSpan = 54;
    seam.roads.push_back(next);
    require(joinRamps(seam.roads, seam.decks).inside == 1, "a street is joined beside a seam of the deck");
    graph.build(seam.roads);
    const auto kept = graph.plan(at(4, -80), {0, -1}, {at(45, 0), true}, ground, 0);
    require(!kept.empty() && distance(kept.path.back(), at(45, 0)) < 4,
            "and the way up leads on over the seam");
    // The last rule: a street ending ahead but aside, met only by a leg of more than 45°.
    auto steep = siteOf(ramp, {street(at(-7, 12), at(-7, 100))});
    require(joinRamps(steep.roads, steep.decks).steep == 1 && connectors(steep.roads) >= 1,
            "with nothing within 45° of the way out, the nearest street ahead is taken by a sharper turn");
}

// The Web's synthetic town: a connector from J (0, 0) north to the ramp's foot G (0, `foot`), the deck on
// from there, built by hand so that the way to the foot has the Web's length.
City town(vector<Road> streets, float foot = 20) {
    auto site = siteOf({"20", at(0, foot), at(0, foot + 100)}, std::move(streets));
    Road way;
    way.a = at(0, 0);
    way.b = at(0, foot);
    way.y0 = way.y1 = ground;
    way.width = 4.75f;
    way.forward = 1;
    way.backward = 0;
    way.deck = way.connector = way.landA = true;
    way.run = 20;
    way.limit = 60;
    City city;
    city.decks = std::move(site.decks);
    site.roads.push_back(way);
    city.graph.build(std::move(site.roads));
    city.indexRoadSurfaces();
    return city;
}
EntranceLanding landing(const City& city, float foot = 20) {
    return entranceLanding(city, "20", at(0, foot));
}
// The car's point on the street's centre line, and the way it faces.
Point centreOf(const City& city, const EntranceLanding& l) {
    const auto& r = roadOf(city, l.match);
    return r.start(l.match.step.sign) + r.direction(l.match.step.sign) * l.match.along;
}
bool faces(const City& city, const EntranceLanding& l, Point goal) {
    const auto d = roadOf(city, l.match).direction(l.match.step.sign);
    return dot(d, unit(goal - centreOf(city, l))) > .999f;
}

void checkDeckGoal() {
    // A street passing under the end of the ramp, reached from the ramp's own street.
    auto site = siteOf({"20", at(0, 0), at(60, 0)},
                       {street(at(-12.6f, -100), at(-12.6f, 100)), street(at(-12.6f, 60), at(55, 60)),
                        street(at(55, 60), at(55, -60))});
    const auto city = cityOf(std::move(site));
    const auto endOf = [&](bool onDeck) {
        const auto route = city.graph.plan(at(-14, -80), {0, -1}, {at(55, 0), onDeck}, ground, 0);
        require(!route.empty() && distance(route.path.back(), at(55, 0)) < 5, "the place is reached");
        return city.graph.roads[size_t(route.steps.back().edge)].deck;
    };
    require(endOf(true), "a route to a place on the deck ends on the deck, not on the street under it");
    require(!endOf(false), "and one to the street ends on the street, not on the deck over it");
}

// 芝公園入口's town as the city itself builds it: the bundled streets and decks on level ground at the
// height of the ramp's foot (the bundled data has no terrain, which leaves every street at 0 m).
void checkCityJoins(const Catalog& catalog) {
    const auto& spot = catalog.expressway[size_t(catalog.spotNamed("芝公園入口"))];
    auto dem = std::make_shared<DEM>();
    dem->tile = Tile::at(spot.approach->p, 15);
    dem->samples.assign(size_t(256) * 256, ground);
    Survey survey;
    survey.terrain.push_back(dem);
    const City city(catalog, spot.approach->p, survey);
    require(connectors(city.graph.roads) > 0, "a city joins the ramps' feet in it to its streets");
}

void checkEntranceLanding() {
    using namespace rules;
    // 20 m of way in: the way to the foot is kept within APPROACH_REACH_M.
    const float before = float(XW_APPROACH_REACH_M) - 20;
    const Point j = at(0, 0);
    const auto least = town({street(at(0, -100), j), street(at(-100, 0), j), street(j, at(100, 0))});
    const auto straight = landing(least);
    require(straight.match && straight.landing == Landing::Approach && !straight.rightLane &&
                same(centreOf(least, straight), at(0, -before), 1) && faces(least, straight, j),
            "an entrance's car stands before the junction on the street turning least into the ramp, facing "
            "it, in the left lane when it goes straight on");

    const auto wide = [](Point a, Point b) { return street(a, b, Way::Both, 14, 2); };
    const auto west = town({wide(at(-100, 0), j)});
    const auto leftTurn = landing(west);
    require(
        leftTurn.match && !leftTurn.rightLane &&
            same(leftTurn.match.p,
                 roadOf(west, leftTurn.match).lanePoint(leftTurn.match.step.sign, leftTurn.match.along, 0)),
        "before a left turn into the ramp it stands in the left lane");
    const auto east = town({wide(at(100, 0), j)});
    const auto rightTurn = landing(east);
    require(rightTurn.match && rightTurn.rightLane &&
                same(rightTurn.match.p, roadOf(east, rightTurn.match)
                                            .lanePoint(rightTurn.match.step.sign, rightTurn.match.along, 1)),
            "before a right turn it stands in the lane by the centre line (第34条第2項)");

    // South of J the street runs away from it one-way; the west street is drawn away from J but driven to
    // it.
    const auto oneWay = town({street(j, at(0, -100), Way::Along), street(j, at(-100, 0), Way::Against),
                              street(j, at(100, 0), Way::Along)});
    const auto lawful = landing(oneWay);
    require(lawful.match && lawful.match.step.sign == -1 &&
                same(centreOf(oneWay, lawful), at(-before, 0), 1) && faces(oneWay, lawful, j),
            "no street is taken against its one-way, whichever way it is drawn");

    const auto shut = [&] {
        auto r = street(at(0, -100), j);
        r.closure = 1;
        return town({r, street(at(-100, 0), j)});
    }();
    require(same(centreOf(shut, landing(shut)), at(-before, 0), 1), "a closed street is not a way in");

    const auto nearFoot = town({street(at(0, -100), j)}, 5);
    require(same(centreOf(nearFoot, landing(nearFoot, 5)), at(0, -float(XW_APPROACH_M)), 1),
            "40 m before the junction at most");
    const auto farFoot = town({street(at(0, -100), j)}, 60);
    require(same(centreOf(farFoot, landing(farFoot, 60)), at(0, -float(XW_MIN_APPROACH_M)), 1),
            "15 m at least where the way in is long");

    const auto cut =
        town({street(at(0, -10), j), street(at(0, -100), at(0, -10)), street(at(-100, -10), at(0, -10))});
    require(same(centreOf(cut, landing(cut)), at(0, -before), 1) && faces(cut, landing(cut), j),
            "past a crossing behind a short piece it goes back along the street straight on");
    const auto corner = town({street(at(0, -25), j), street(at(-100, -25), at(0, -25))});
    require(same(centreOf(corner, landing(corner)), at(0, -25 + float(XW_END_CLEARANCE_M)), .1f),
            "with only a corner behind, it stays on the piece, off its far end");

    const auto barred = town({street(j, at(0, -100), Way::Along)});
    const auto onWay = landing(barred);
    require(onWay.match && onWay.landing == Landing::Connector && roadOf(barred, onWay.match).connector &&
                same(centreOf(barred, onWay), at(0, float(XW_END_CLEARANCE_M)), .1f) &&
                faces(barred, onWay, at(0, 20)),
            "where no street may be driven in by, it stands at the start of the ramp's way in, facing up");
    require(!isHeldAt(Landing::Approach) && !isHeldAt(Landing::Connector) && !isHeldAt(Landing::Street) &&
                isHeldAt(Landing::Ramp) && isHeldAt(Landing::Deck) && isHeldAt(Landing::Main),
            "on the ground the car is free to go; on a deck it is held");

    // Rule (c)'s junction, on the deck itself.
    const auto inside = cityOf(siteOf({"20", at(0, 0), at(60, 0)}, {street(at(8, -100), at(8, 100))}));
    const auto across = entranceLanding(inside, "20", at(0, 0));
    require(across.match && across.landing == Landing::Approach && !roadOf(inside, across.match).deck,
            "a street joined on the ramp's own deck is a way in too");

    const auto alone = cityOf(siteOf({"20", at(0, 0), at(60, 0)}, {street(at(30, -100), at(30, -40))}));
    require(!entranceLanding(alone, "20", at(0, 0)).match && rampLanding(alone, "20", at(0, 0)),
            "with no street joined the ramp itself is next");
    require(!landing(City{}).match && !entranceLanding(least, "99", at(0, 20)).match &&
                !entranceLanding(least, "20", at(0, 119)).match,
            "and there is none while the ramp's deck is not in the city, or from its top");

    // A wall where the car would stand: not there, so the ramp is next.
    auto walled = town({street(at(0, -100), j)});
    walled.addWall(at(-6, -before), at(6, -before), 0, 10);
    require(!landing(walled).match && rampLanding(walled, "20", at(0, 20)),
            "a car is not put into a wall before the junction");
}

void checkTollRoof() {
    // 芝公園入口's 料金所: a 無壁舎 across the ramp, 9.7 m high.
    Building roof;
    roof.bottom = ground;
    roof.top = ground + 9.7f;
    roof.canopy = true;
    const Ring outline{{20, -8}, {32, -8}, {32, 8}, {20, 8}};
    roof.box = bounds(outline);
    for (size_t i = 0; i < outline.size(); ++i)
        roof.walls.emplace_back(outline[i], outline[(i + 1) % outline.size()]);
    const auto under = siteOf({"20", at(0, 0), at(60, 0)}, {});
    Graph ramp;
    ramp.build(under.roads);
    auto raised = roof;
    require(openOverStreet(raised, ramp) && raised.open && raised.bottom == roof.top - rules::OPEN_SLAB,
            "a roof over a ramp is opened for the cars going up it");
    // A viaduct over the roof is not a road under it.
    auto over = under.roads;
    for (auto& r : over)
        if (r.deck)
            r.y0 = r.y1 = roof.top + 1;
    Graph viaduct;
    viaduct.build(over);
    auto kept = roof;
    require(!openOverStreet(kept, viaduct) && !kept.open, "a deck passing over a roof does not open it");
    over.push_back(street(at(26, -50), at(26, 50)));
    over.back().surveyWidth = 8;
    viaduct.build(over);
    require(openOverStreet(kept, viaduct), "nor does it close one that a street runs under");
}
} // namespace

void checkRampJoin(const Catalog& catalog) {
    checkJoin();
    checkDeckGoal();
    checkCityJoins(catalog);
    checkEntranceLanding();
    checkTollRoof();
}
