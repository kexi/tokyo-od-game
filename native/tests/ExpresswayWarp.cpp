// 移動 to the expressway: the hold of a car put on a deck (tests/deckHold.test.ts), where on a chunk a
// car is put (tests/expresswayWarp.test.ts deckLanding), R back onto the deck, and the spots in 移動's
// list (main.ts warpPlaces).
#include "ExpresswayWarp.hpp"
#include "Checks.hpp"
#include "ExpresswayRules.hpp"
#include "Game.hpp"
#include "StreetRules.hpp"

using namespace tokyo;
namespace {
void checkHoldRules() {
    const DeckHoldInput released{0, true, true, false};
    require(stepDeckHold(DeckHold::Warp, released) == DeckHold::Warp &&
                stepDeckHold(DeckHold::Replace, released) == DeckHold::Replace,
            "a held car stays held while the accelerator is up");
    auto pressed = released;
    pressed.throttle = rules::XW_PEDAL_RELEASE + .01f;
    require(stepDeckHold(DeckHold::Warp, pressed) == DeckHold::None,
            "the accelerator past the rest lets it go");
    auto resting = released;
    resting.throttle = rules::XW_PEDAL_RELEASE;
    require(stepDeckHold(DeckHold::Warp, resting) == DeckHold::Warp,
            "an analogue pedal resting a little off 0 does not let it go");
    auto engineOff = pressed;
    engineOff.engineOn = false;
    require(stepDeckHold(DeckHold::Warp, engineOff) == DeckHold::Warp,
            "with the engine off the accelerator does not let it go (nothing drives the wheels)");
    auto out = released;
    out.inCar = false;
    auto piloted = released;
    piloted.autoDriven = true;
    require(stepDeckHold(DeckHold::Warp, out) == DeckHold::None &&
                stepDeckHold(DeckHold::Replace, piloted) == DeckHold::None,
            "getting out or the autopilot forgets the hold");
    require(stepDeckHold(DeckHold::None, released) == DeckHold::None, "once let go it does not come back");
    require(stopExcused(DeckHold::Warp) && !stopExcused(DeckHold::Replace) && !stopExcused(DeckHold::None),
            "only a 移動's held car is excused from the 停止 check, not one put back by R");
}

Json chunkRecord(const string& id, const string& run, double s0, double s1) {
    Json st = Json::array();
    for (const double s : {s0, s1})
        for (int i = 0; i < rules::STATION_STRIDE; ++i)
            st.push_back(i == rules::ST_s ? s : 0.);
    return {{"id", id},         {"run", run},      {"k", 0},          {"lanes", 2},
            {"laneWidth", 3.5}, {"shoulderL", 1.}, {"shoulderR", 1.}, {"st", st}};
}
Road deckPiece(Point a, Point b, int chunk, float station, int lanes) {
    Road r;
    r.a = a;
    r.b = b;
    r.width = lanes * 3.5f + 2;
    r.forward = lanes;
    r.backward = 0;
    r.deck = true;
    r.y0 = r.y1 = 12;
    r.chunk = chunk;
    r.station = station;
    r.stationSpan = distance(a, b);
    r.limit = 60;
    return r;
}
// A main line (chunk 10:0, 120 m north in two pieces) and an entrance ramp beside it to the west (chunk
// 20:0, 60 m), both 12 m up, with no street under them.
City deckCity() {
    City city;
    city.decks.add({{"chunks", {chunkRecord("10:0", "10", 0, 120), chunkRecord("20:0", "20", 0, 60)}}});
    const int main = city.decks.chunk("10:0"), ramp = city.decks.chunk("20:0");
    city.graph.build({deckPiece({0, 0}, {0, 60}, main, 0, 2), deckPiece({0, 60}, {0, 120}, main, 60, 2),
                      deckPiece({-9, 0}, {-9, 60}, ramp, 0, 1)});
    city.indexRoadSurfaces();
    return city;
}
bool same(Point a, Point b) {
    return distance(a, b) < .01f;
}
const Road& roadOf(const City& city, const Match& m) {
    return city.graph.roads.at(size_t(m.step.edge));
}

void checkDeckLanding() {
    const auto city = deckCity();
    const int main = city.decks.chunk("10:0");
    const auto mid = deckLanding(city, main, {1, 30});
    require(mid && roadOf(city, mid).chunk == main && mid.step.sign == 1,
            "a spot lands on its own chunk, the way the chunk runs");
    require(same(mid.p, roadOf(city, mid).lanePoint(1, 30, 0)) && roadOf(city, mid).laneOffset(1, 0) > 0,
            "in the left lane at the point nearest the spot");
    const auto end = deckLanding(city, main, {0, 125});
    require(end && same(end.p, roadOf(city, end).lanePoint(1, 58, 0)),
            "kept 2 m off the chunk's far end, not the piece's");
    const auto start = deckLanding(city, main, {0, -10});
    require(start && same(start.p, roadOf(city, start).lanePoint(1, rules::XW_END_CLEARANCE_M, 0)),
            "kept 2 m off the chunk's near end");
    const auto beside = deckLanding(city, main, {-8, 20});
    require(beside && roadOf(city, beside).chunk == main,
            "a ramp's deck nearer the spot is not taken for the spot's chunk");
    require(!deckLanding(city, city.decks.chunk("99:0"), {0, 30}) && !deckLanding(City{}, 0, {0, 30}),
            "no landing where the city has none of the chunk");
    const auto ramp = rampLanding(city, "20", {-9.5f, 1});
    require(ramp && roadOf(city, ramp).chunk == city.decks.chunk("20:0") &&
                same(ramp.p, roadOf(city, ramp).lanePoint(1, rules::XW_END_CLEARANCE_M, 0)),
            "an entrance lands 2 m up its ramp from the ground end, facing up");
    require(!rampLanding(city, "20", {-9, 59}) && !rampLanding(city, "20", {-30, 0}),
            "not from the ramp's top end, nor from a point beyond reach of its ground end");
}

void checkHoldAndReplace(const Catalog& catalog) {
    const auto city = deckCity();
    Game g(catalog, city);
    g.prefs.traffic = g.prefs.rules = false;
    g.traffic = {};
    g.setScreen(Screen::Road);
    // On the main line facing back down it, off its lanes: R puts it back in the left lane its way.
    g.driver = {};
    g.driver.layer = 1;
    g.driver.car.p = {-1.5f, 40};
    g.driver.car.yaw = yawOf({0, -1});
    g.driver.car.height = 12;
    g.action(Action::Reset);
    require(g.deckHold == DeckHold::Replace && g.driver.layer == 1 && g.deck,
            "R on a deck puts the car back on the deck, held");
    require(dot(g.direction(), {0, 1}) > .99f && g.driver.car.height > 11,
            "facing the way the deck runs whichever way the car faced, not dropped to the ground");
    const auto put = g.driver.car.p;
    g.keys.brake = 1;
    for (int i = 0; i < 3 * Game::frequency; ++i)
        g.update(1.f / Game::frequency);
    require(g.driver.speed == 0 && same(g.driver.car.p, put) && g.deckHold == DeckHold::Replace,
            "the brake at a standstill does not back a held car along the deck");
    g.keys.brake = 0;
    g.keys.throttle = 1;
    g.update(1.f / Game::frequency);
    require(g.deckHold == DeckHold::None, "the accelerator lets it go");
    for (int i = 0; i < 2 * Game::frequency; ++i)
        g.update(1.f / Game::frequency);
    require(dot(g.driver.car.p - put, {0, 1}) > 1, "and once let go it drives on along the deck");
    g.deckHold = DeckHold::Warp;
    require(g.stopExcused(), "the law port reads a 移動's hold as excused");
    g.deckHold = DeckHold::Replace;
    require(!g.stopExcused(), "and R's as not");

    // On the street R is as before: no deck under the car, no hold.
    const auto street = straightRoad();
    Game s(catalog, street);
    s.prefs.traffic = s.prefs.rules = false;
    s.traffic = {};
    s.setScreen(Screen::Road);
    s.action(Action::Reset);
    require(s.deckHold == DeckHold::None && s.driver.layer == 0, "R on a street puts the car on a street");
}

void checkWarpList(const Catalog& catalog) {
    require(catalog.expressway.size() == 7, "seven spots in the shipped range");
    const auto street = straightRoad();
    Game g(catalog, street);
    g.setScreen(Screen::Locations);
    const int starts = int(catalog.starts.size()), spots = int(catalog.expressway.size());
    bool ordered = g.rows() > starts + spots;
    for (int row = 0; ordered && row < starts + spots; ++row)
        ordered = row < starts ? g.choices[size_t(row)] < 0 : g.choices[size_t(row)] >= Game::spotBase;
    require(ordered && g.choices[size_t(starts + spots)] >= 0 &&
                g.choices[size_t(starts + spots)] < Game::spotBase,
            "移動's list before a query: the starts, then the spots, then the places");
    const auto first = g.item(starts);
    require(first.spot >= 0 && first.name == catalog.expressway[size_t(first.spot)].name && !first.direct,
            "a spot's row is that spot");
    g.setQuery("入口");
    bool allEntrances = g.rows() >= 2;
    for (int row = 0; allEntrances && row < g.rows(); ++row) {
        const int spot = g.item(row).spot;
        allEntrances = spot >= 0 && catalog.expressway[size_t(spot)].role == DeckSpot::Role::Entrance;
    }
    require(allEntrances, "入口 finds the entrances by their names and kind, and nothing else");
    // 芝公園 is two spots (its entrance and exit) and places too (the park, the station): the spots come
    // first, then the places, as main.ts warpPlaces lists them.
    g.setQuery("芝公園");
    const bool spotsThenPlaces = g.rows() > 2 && g.item(0).spot >= 0 && g.item(1).spot >= 0 &&
                                 g.choices[2] >= 0 && g.choices[2] < Game::spotBase;
    require(spotsThenPlaces, "a query finds the spots before the places");
    g.setQuery("入口　汐留");
    require(g.rows() == 1 && g.item(0).name == "汐留入口",
            "an IME's full-width space parts the words as an ASCII one does (warp.ts searchPlaces)");
    g.setQuery("expressway");
    int found = 0;
    for (int row = 0; row < g.rows(); ++row)
        found += g.item(row).spot >= 0;
    require(found == spots, "every spot is found by its other names (高速道路 都市高速 expressway)");
    g.action(Action::Stations);
    bool anySpot = false;
    for (int row = 0; row < g.rows(); ++row)
        anySpot = anySpot || g.choices[size_t(row)] >= Game::spotBase;
    require(!anySpot, "駅のみ lists no spot");
    g.setScreen(Screen::Map);
    for (int row = 0; row < g.rows(); ++row)
        anySpot = anySpot || g.choices[size_t(row)] >= Game::spotBase;
    require(!anySpot, "目的地 lists no spot");

    const int entrance = catalog.spotNamed("芝公園入口");
    require(entrance >= 0 && catalog.expressway[size_t(entrance)].approach, "芝公園入口 has its ramp's foot");
    const auto& spot = catalog.expressway[size_t(entrance)];
    require(same(catalog.spotPlace(entrance).p, spot.approach->p) &&
                same(catalog.spotPlace(entrance, true).p, spot.p),
            "an entrance's town is round its ramp's foot, a direct one's round its deck");
    require(same(catalog.spotPlace(catalog.spotNamed("芝公園出口")).p,
                 catalog.expressway[size_t(catalog.spotNamed("芝公園出口"))].p),
            "an exit's town is round its deck");
    require(catalog.entrances.size() == 2, "広域地図 dots the two entrances");
    int listed = 0;
    for (const auto& place : catalog.warpPlaces)
        listed += place.aka == rules::XW_AKA;
    require(listed == spots, "広域地図's search finds every spot, as 移動's list");
}
void checkArrivalFallbacks(const Catalog& catalog) {
    // 芝公園入口's main line alone round its spot, no ramp: the entrance is put on the main line.
    const int entrance = catalog.spotNamed("芝公園入口");
    const auto& spot = catalog.expressway.at(size_t(entrance));
    City main;
    main.decks.add({{"chunks", {chunkRecord(spot.xid, spot.xid.substr(0, spot.xid.find(':')), 0, 80)}}});
    const int chunk = main.decks.chunk(spot.xid);
    main.graph.build({deckPiece(spot.p - Point{0, 40}, spot.p + Point{0, 40}, chunk, 0, 2)});
    main.indexRoadSurfaces();
    const auto place = catalog.spotPlace(entrance);
    const auto onMain = arrivalFor(catalog, main, place);
    require(onMain.match && onMain.landing == Landing::Main && onMain.missedApproach && !onMain.missedDeck &&
                roadOf(main, onMain.match).chunk == chunk,
            "an entrance whose ramp is not there lands on its main line, the approach marked as missed");
    Game g(catalog, main);
    g.relocation = place;
    g.beginWarp(place, "api");
    g.changeCity(main, true);
    require(g.arrived && g.arrived->landing == Landing::Main && g.deckHold == DeckHold::Warp && g.deck &&
                !g.warpSpan,
            "the game lands there as arrivalFor says, held, and the 移動's span is closed");
    // An exit where the city has none of its deck: no deck landing, a street is looked for instead.
    const auto street = straightRoad();
    const auto missed = arrivalFor(catalog, street, catalog.spotPlace(catalog.spotNamed("芝公園出口")));
    require(missed.landing == Landing::Street && missed.missedDeck && !missed.missedApproach,
            "a spot whose deck is not in the city falls back to a street, the deck marked as missed");
    const auto plain = arrivalFor(catalog, street, Place{{0, 10}, "", "", ""});
    require(plain.match && plain.landing == Landing::Street && !plain.missedDeck,
            "any other place lands on the nearest street as before");
}
} // namespace

void checkExpresswayWarp(const Catalog& catalog) {
    checkHoldRules();
    checkDeckLanding();
    checkHoldAndReplace(catalog);
    checkWarpList(catalog);
    checkArrivalFallbacks(catalog);
}
