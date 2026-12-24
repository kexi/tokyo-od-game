#include "Orbis.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Game.hpp"
#include "Geometry.hpp"
#include "LogCapture.hpp"
#include "OrbisRules.hpp"
#include "Overlay.hpp"
#include "StreetRules.hpp"
#include "Violations.hpp"
#include "Wording.hpp"
#include <algorithm>
#include <cmath>
#include <functional>
#include <iterator>
#include <map>
#include <optional>
#include <ranges>
#include <string>
#include <tuple>
#include <vector>

// The guarantees of tests/orbis.test.ts (placement, detection, OSM's sign points) on a synthetic City, the
// data itself, and two real Cities round devices of police.json. Speeds and distances near a threshold are
// built from the generated rules, so a value changed in the TS moves both builds' tests together.
using namespace tokyo;
using namespace tokyo::orbis;
using namespace tokyo::orbis::rules;

namespace {
constexpr float wide = 5000;

// A 3 km east–west street (x east, z south) in 500 m roads joined end to end, its limit 50 km/h and `lanes`
// each way, with `extra` roads laid beside it.
City street(int lanes = 2, bool deck = false, std::vector<Road> extra = {}) {
    City city;
    std::vector<Road> roads = std::move(extra);
    for (int k = 0; k < 6; ++k) {
        const float x = 500.f * float(k);
        Road road;
        road.a = {x, 0};
        road.b = {x + 500, 0};
        road.width = 14;
        road.forward = road.backward = lanes;
        road.limit = 50;
        road.deck = deck;
        roads.push_back(road);
    }
    city.graph.build(roads);
    city.indexRoadSurfaces();
    return city;
}
// A device at `east` metres along the street, `south` metres off it, enforcing `bearing` (none: unknown).
Entry device(float east, float south, std::optional<double> bearing = 90) {
    Entry entry;
    entry.id = 1;
    entry.p = {east, south};
    if (bearing)
        entry.travel = bearingTravel(*bearing);
    return entry;
}
orbis::Sign signAt(float east, float south, double bearing, float before) {
    return {{east, south}, bearingTravel(bearing), before, bearingTravel(bearing)};
}
std::vector<Site> sitesOf(const City& city, const Entry& entry, float reach = wide) {
    return planSites(city, std::span(&entry, 1), reach);
}
// The z of lane `k`'s centre at a site enforcing eastward (left of travel is north, −z).
float laneZ(const Site& site, int k) {
    return -(site.laneEdge - (float(k) + .5f) * site.laneWidth);
}
std::optional<int> pass(const Site& site, float z, float from = -3, float to = 3) {
    return crossing(site, {site.line.x + from, z}, {site.line.x + to, z});
}

void checkPlacement() {
    const auto city = street();
    const auto gantry = sitesOf(city, device(2000, 0));
    require(gantry.size() == 1 && gantry[0].travel.x > .99f, "a device faces OSM's bearing");
    require(gantry[0].kind == Kind::Gantry && gantry[0].lanes == 2, "two lanes each way take a gantry");
    require(gantry[0].limit == 50 && gantry[0].threshold == int(SPEED_OVER),
            "a street's limit and threshold");
    const auto pole = sitesOf(street(1), device(2000, 0, 270));
    require(pole.size() == 1 && pole[0].travel.x < -.99f && pole[0].kind == Kind::Pole,
            "one lane takes a pole, facing the westward bearing");

    // North of an east–west street (−z) stands on the left of the eastbound traffic.
    const auto north = sitesOf(city, device(2000, -(SIDE_LATERAL + 4), std::nullopt));
    require(north.size() == 1 && north[0].travel.x > .99f, "the side of the road gives the direction");
    const auto south = sitesOf(city, device(2000, SIDE_LATERAL + 4, std::nullopt));
    require(south.size() == 1 && south[0].travel.x < -.99f, "the south side enforces westward");
    const auto both = sitesOf(city, device(2000, 0, std::nullopt));
    const bool isBoth = both.size() == 2 && both[0].travel.x * both[1].travel.x < 0;
    require(isBoth, "a device on the centreline with no direction enforces both");

    auto viaduct = device(2000, 0);
    viaduct.elevated = true;
    require(sitesOf(city, viaduct).empty(), "a viaduct device is not placed");
    auto motorway = device(2000, 0);
    motorway.expressway = true;
    require(sitesOf(city, motorway).empty(), "an expressway device does not match a street");
    const auto deck = sitesOf(street(2, true), motorway);
    require(deck.size() == 1 && deck[0].threshold == int(SPEED_OVER_EXPRESSWAY) && deck[0].layer == 1,
            "an expressway device on a deck fires 40 over");
    require(sitesOf(street(2, true), device(2000, 0)).empty(), "a street device does not match a deck");
    require(sitesOf(city, device(2000, MATCH + 1)).empty(), "a device too far from any road is not placed");
}

// Native's guards the Web has no need of (knowledge/mac-orbis.md).
void checkGuards() {
    Road bore;
    bore.a = {0, 0};
    bore.b = {3000, 0};
    bore.width = 14;
    bore.forward = bore.backward = 2;
    bore.tunnel = true;
    City tunnel;
    tunnel.graph.build({bore});
    tunnel.indexRoadSurfaces();
    require(sitesOf(tunnel, device(2000, 0)).empty(), "a device in a tunnel is not placed");
    Road oneway = bore;
    oneway.tunnel = false;
    oneway.backward = 0;
    City east;
    east.graph.build({oneway});
    east.indexRoadSurfaces();
    require(sitesOf(east, device(2000, 0, 270)).empty(), "a bearing with no lanes that way matches no road");
    const auto unknown = sitesOf(east, device(2000, 0, std::nullopt));
    require(unknown.size() == 1 && unknown[0].travel.x > .99f && unknown[0].oneway,
            "a one-way gives the direction when the data has none");
}

void checkDetection() {
    const auto city = street();
    const auto site = sitesOf(city, device(2000, 0)).at(0);
    const float kerbLane = laneZ(site, 0);
    require(pass(site, kerbLane).has_value(), "the enforced direction is photographed");
    require(!crossing(site, {site.line.x + 3, kerbLane}, {site.line.x - 3, kerbLane}),
            "the other direction is not");
    require(!crossing(site, {site.line.x - 9, kerbLane}, {site.line.x - 3, kerbLane}),
            "nor a move short of it");
    require(pass(site, kerbLane) == 0, "the kerb lane is lane 0");
    require(pass(site, laneZ(site, 1)) == 1, "the next lane is lane 1");
    require(!pass(site, 2), "the oncoming half is not covered");
    require(!pass(site, -(site.laneEdge + COVER_KERB + 1)), "beyond the kerb lane is not covered");
    require(!pass(site, kerbLane, -JUMP * .75f, JUMP * .75f), "a jump across the line is not a drive past");
    require(!crossing(site, {site.line.x - 1, -9}, {site.line.x + 1, -1}), "nor crossing it sideways");

    const float limit = float(site.limit);
    const Point a{site.line.x - 3, kerbLane}, b{site.line.x + 3, kerbLane};
    require(!photographs(site, a, b, limit + SPEED_OVER - 1), "29 over a street's limit is not photographed");
    require(photographs(site, a, b, limit + SPEED_OVER) == 0, "30 over is");
    auto expressway = site;
    expressway.threshold = int(SPEED_OVER_EXPRESSWAY);
    require(!photographs(expressway, a, b, limit + SPEED_OVER_EXPRESSWAY - 1),
            "39 over on an expressway is not");
    require(photographs(expressway, a, b, limit + SPEED_OVER_EXPRESSWAY) == 0, "40 over is");
}

// A device mapped in a junction moves along its street until the kerb pole is off the crossing street.
void checkClearSpot() {
    Road cross;
    cross.a = {2000, -500};
    cross.b = {2000, 500};
    cross.width = 12;
    cross.forward = cross.backward = 1;
    cross.limit = 40;
    const auto city = street(2, false, {cross});
    const auto site = sitesOf(city, device(2000, 0)).at(0);
    const Point pole = site.line + left(site.travel) * (site.kerb + POLE_OUT);
    const bool isClear = std::abs(pole.x - 2000) >= cross.width * .5f + CLEAR_MARGIN;
    require(isClear, "the kerb pole stands off the crossing street's carriageway");
    require(std::abs(site.line.x - 2000) <= 30.01f, "the device moves at most 30 m");
    require(std::abs(site.line.z) < .01f && site.travel.x > .99f,
            "it stays on its own street, facing travel");
}

void checkWarnings() {
    const auto city = street();
    auto entry = device(2400, 0);
    entry.signs = {signAt(900, -4, 90, 1500), signAt(2200, -4, 90, 200), signAt(2600, 4, 270, 200)};
    const auto sites = sitesOf(city, entry);
    const auto warnings = planWarnings(city, std::span(&entry, 1), sites, wide);
    require(warnings.size() == 2, "only the points for the enforced direction stand");
    require(warnings[0].before == 1500 && std::abs(warnings[0].p.x - 900) < 1, "the far sign at its point");
    require(warnings[1].before == 200 && std::abs(warnings[1].p.x - 2200) < 1, "the near sign at its point");
    for (const auto& w : warnings) {
        const bool isKerb = std::abs(w.p.z + (7 + SIGN_OUT)) < .01f;
        require(isKerb && w.travel.x > .99f && w.id == entry.id,
                "a sign stands at the left kerb, facing travel");
    }

    // Reach 1300 m: the device (2.4 km off the centre) and its near sign are out, the far one in.
    entry.signs.pop_back();
    require(sitesOf(city, entry, 1300).empty(), "the device beyond reach is not placed");
    const auto far = planWarnings(city, std::span(&entry, 1), {}, 1300);
    require(far.size() == 1 && far[0].before == 1500, "its far sign within reach still stands");
    auto viaduct = entry;
    viaduct.elevated = true;
    require(planWarnings(city, std::span(&viaduct, 1), {}, 1300).empty(), "a viaduct device has no signs");
    auto astray = entry;
    astray.p = {2400, -(MATCH + 60)};
    require(sitesOf(city, astray).empty() && planWarnings(city, std::span(&astray, 1), {}, wide).empty(),
            "a device within reach that matched no road gets no signs");
}

// A 6 m street drawn over the trunk's left kerb (as the bundled graph has one along 国道131号 at 大森東): the
// 予告看板 standing in its lanes moves along the trunk to the nearest step of CLEAR_STEPS clear of every
// lane, and with no step clear it is left out, both counted. A sign already clear stays where the Web stands
// it.
Road sideStreet(float from, float to) {
    Road side;
    side.a = {from, -8};
    side.b = {to, -8};
    side.width = 6;
    side.forward = side.backward = 1;
    side.limit = 30;
    return side;
}
void checkSignFeet() {
    auto entry = device(2400, 0);
    // Nearer the trunk's centreline than the side street's, so it is the trunk's sign.
    entry.signs = {signAt(2200, -1, 90, 200)};
    const auto overlapped = street(2, false, {sideStreet(2170, 2215)});
    SignFeet feet;
    const auto moved =
        planWarnings(overlapped, std::span(&entry, 1), sitesOf(overlapped, entry), wide, &feet);
    require(moved.size() == 1 && feet.moved == 1 && feet.dropped == 0,
            "a sign in another street's lanes moves");
    require(overlapped.roadGap(moved[0].p) >= tokyo::rules::LANE_CLEAR,
            "it stands off every lane by LANE_CLEAR");
    require(std::abs(moved[0].p.x - 2200) <= 30.01f && std::abs(moved[0].p.z + (7 + SIGN_OUT)) < .01f &&
                moved[0].travel.x > .99f,
            "at most 30 m along, at the trunk's left kerb, facing travel");

    const auto covered = street(2, false, {sideStreet(2140, 2260)});
    require(planWarnings(covered, std::span(&entry, 1), sitesOf(covered, entry), wide, &feet).empty() &&
                feet.dropped == 1 && feet.moved == 0,
            "with no clear step it is left out and counted");

    const auto apart = street(2, false, {sideStreet(2300, 2350)});
    const auto kept = planWarnings(apart, std::span(&entry, 1), sitesOf(apart, entry), wide, &feet);
    require(kept.size() == 1 && std::abs(kept[0].p.x - 2200) < 1 && feet.moved == 0 && feet.dropped == 0,
            "a sign clear of every lane stands at its point");
}

void checkParse() {
    const auto rows = Json::parse(R"([
        [139.7, 35.6, 90],
        {"id": 2, "lon": "139.7", "lat": 35.6, "signs": []},
        {"id": 3, "lon": 139.7, "lat": 35.6},
        {"id": 13277772585, "lon": 139.772727, "lat": 35.673408, "bearing": null, "road": "motorway_link",
         "elevated": false, "signs": [[139.77, 35.67, 187, 200, 187], [1, 2]]}
    ])");
    const auto entries = parse(rows);
    require(entries.size() == 1 && entries[0].id == 13277772585LL,
            "malformed rows are dropped, ids past 2^31 kept");
    require(!entries[0].travel && entries[0].expressway,
            "no bearing is both ways; motorway_link is expressway");
    require(entries[0].signs.size() == 1 && entries[0].signs[0].before == 200,
            "a malformed sign point is dropped");
    require(std::abs(bearingOf(bearingTravel(213)) - 213) < 1e-3, "bearings go through the travel unchanged");
}

void checkData(const Catalog& catalog) {
    require(catalog.orbis.size() == 25, "police.json has 25 devices");
    const auto elevated =
        std::count_if(catalog.orbis.begin(), catalog.orbis.end(), [](const Entry& e) { return e.elevated; });
    require(elevated == 5, "5 of them stand on viaducts");
    // walkUpstream is not ported: every device on the ground must bring its own sign points, for each way.
    for (const auto& entry : catalog.orbis) {
        if (entry.elevated)
            continue;
        const auto warns = [&](Point travel) {
            return std::any_of(entry.signs.begin(), entry.signs.end(), [&](const orbis::Sign& s) {
                return dot(s.deviceTravel, travel) > SIGN_FOR_COS;
            });
        };
        const auto travel =
            entry.travel.value_or(entry.signs.empty() ? Point{} : entry.signs[0].deviceTravel);
        const bool isCovered = warns(travel) && (entry.travel || warns(-travel));
        require(isCovered, "every device on the ground has sign points for the directions it enforces");
    }
}

void checkRealCities(const Catalog& catalog) {
    LogCapture logs;
    // 第二京浜 (国道1号) southbound at 大田区: a street device with its OSM bearing.
    const City keihin(catalog, project(139.7024, 35.58212), Survey{}, 780, 1);
    const auto& fixed = keihin.orbis.fixed;
    const auto found =
        std::find_if(fixed.begin(), fixed.end(), [](const Site& s) { return s.id == 4204247709LL; });
    require(found != fixed.end(), "第二京浜's device is placed");
    require(dot(found->travel, bearingTravel(213)) >= ALIGNED_COS && !found->expressway,
            "it faces its OSM bearing on the street");
    require(!keihin.orbis.warnings.empty(), "its 予告看板 stand");
    const auto placed = logs.rows("orbis_placed");
    require(!placed.empty() && !placed.back().at("sites").empty(), "orbis_placed lists the sites");
    // 首都高速1号羽田線 in its cut: on the shipped expressway tile.
    const City haneda(catalog, project(139.74611, 35.5793), Survey{}, 780, 1);
    const auto& onDeck = haneda.orbis.fixed;
    const auto deck =
        std::find_if(onDeck.begin(), onDeck.end(), [](const Site& s) { return s.id == 5658394129LL; });
    require(deck != onDeck.end() && deck->expressway && deck->layer == 1,
            "羽田線's device stands on the deck");
    require(deck->limit == 60 && deck->threshold == int(SPEED_OVER_EXPRESSWAY),
            "the expressway's limit, 40 over");
}
// A Game on `city` with the car `back` metres before the camera line of `site`, in lane `lane`, heading
// along it at `kmh` with the throttle held, the rules on, the town's traffic off and the belt done up.
void driveUp(Game& game, const Site& site, int lane, float kmh, float back = 20) {
    game.setScreen(Screen::Road);
    game.relocation.reset();
    game.prefs.rules = true;
    game.prefs.traffic = false;
    game.traffic = {};
    // A respawn first: the street rules forget how long the car has been over the limit, so the speed check
    // does not book a run that the passes before added up.
    game.driver.belt = true;
    game.reset(site.line, site.travel);
    game.driver.layer = site.layer;
    game.driver.car.p = site.line + left(site.travel) * laneCentre(site, lane) - site.travel * back;
    game.driver.car.yaw = yawOf(site.travel);
    game.driver.car.height = site.y;
    game.driver.speed = kmh / 3.6f;
    game.keys = {};
    game.keys.throttle = 1;
}
// Steps the game `seconds` of ticks.
void run(Game& game, float seconds) {
    constexpr float dt = 1.f / Game::frequency;
    for (int i = 0; i < int(seconds * Game::frequency); ++i)
        game.update(dt);
}
// The synthetic street's eastbound device at 2 km, in a City centred on it (a car beyond 1100 m of the
// centre is held).
City photoStreet(const Kit& kit) {
    auto city = street();
    city.center = {2000, 0};
    city.orbis.fixed = sitesOf(city, device(2000, 0));
    city.orbis.layout = layout(city, city.orbis, kit);
    return city;
}

// main.ts's orbis hit on Game: the device fires once per COOLDOWN_MS at a car over its threshold crossing
// its line in a covered lane, the strobe of that lane lights, and the photo goes on the ledger uncaught with
// its 出頭通知書 by post (the decisions of the port: no points until the post), unless the speed check's
// own open record of the run-up takes it.
void checkPhotographs(const Catalog& catalog) {
    const auto city = photoStreet(catalog.orbisKit);
    const auto& site = city.orbis.fixed.at(0);
    const float over = float(site.limit) + SPEED_OVER;
    {
        LogCapture logs;
        Game game(catalog, city);
        driveUp(game, site, 1, over + 5);
        run(game, 1.5f);
        require(game.orbisWatch.shots == 1 && game.orbisWatch.last && game.orbisWatch.last->lane == 1,
                "35 over through lane 1 is photographed once, in lane 1");
        require(game.tickets.size() == 1, "one record");
        const auto& photo = game.tickets.front();
        require(photo.status == Ticket::Status::Notice && photo.by == Ticket::Detector::Orbis,
                "the record waits for its 出頭通知書, by the オービス");
        require(photo.points == 6 && photo.fine == 0 && photo.criminal && photo.kind == law::Kind::speed &&
                    photo.limit == site.limit,
                "a 赤切符's 速度超過 of the street's limit: 6 points, no 反則金");
        require(game.record.points == 0 && game.pendingPoints() == photo.points,
                "its points come with the post, not now");
        const auto fired = logs.rows("orbis_fired");
        require(fired.size() == 1 && fired[0].at("siteId") == site.id && fired[0].at("lane") == 1 &&
                    fired[0].at("violationId") == photo.key && fired[0].at("kind") == "gantry",
                "orbis_fired names the device, the lane and the record");
        require(logs.rows("violation_noticed").size() == 1, "the notice is logged");
        require(!game.stamps.empty(), "the photo stamps its violation as book() does");
        // The history keeps who found it: an オービス's record, fixed or 可搬式, reads back as it was saved.
        for (const auto by : {Ticket::Detector::Orbis, Ticket::Detector::OrbisPortable}) {
            auto saved = photo;
            saved.by = by;
            const auto read = recordFrom(recordJson(saved));
            require(read && read->by == by && read->status == Ticket::Status::Notice,
                    "an オービス's record keeps its detector and its notice through the history");
        }

        // Within the cooldown the same device keeps still; after it, it fires again on a record of its own.
        driveUp(game, site, 1, over + 5);
        run(game, 1.5f);
        require(game.orbisWatch.shots == 1, "not again within 15 s");
        game.ticks += uint64_t((COOLDOWN_MS / 1000 + 1) * Game::frequency);
        driveUp(game, site, 1, over + 5);
        run(game, 1.5f);
        require(game.orbisWatch.shots == 2 && game.tickets.size() == 2, "16 s on it fires again");
        // 今日の運転を終える: the post brings both 出頭通知書, their points counted then (traffic.ts
        // deliverNotices); then 翌日へ.
        game.action(Action::NextDay);
        const bool isDelivered = game.mailed.size() == 2 && game.record.points == 12 &&
                                 std::ranges::all_of(game.tickets, [](const Ticket& t) {
                                     return t.status == Ticket::Status::Caught;
                                 });
        require(isDelivered, "the day's end delivers the photos' notices and counts their points");
        // The post says each came from the オービス's photo, not from the plate: the fixed one's way
        // (dayEnd.byOrbis) and the 可搬式's (dayEnd.byOrbisPortable, whose words hold the fixed one's).
        game.tickets.back().by = Ticket::Detector::OrbisPortable;
        Overlay ui;
        ui.draw(game, 1920, 1080);
        const auto drawn = logs.rows("day_end_drawn");
        const auto& mail = drawn.empty() ? Json::array() : drawn.back().at("mail");
        const auto says = [&](const char* how) {
            return std::ranges::count_if(mail, [&](const Json& line) {
                return line.get<std::string>().find(how) != std::string::npos;
            });
        };
        require(says(words::dayEnd_byOrbis) == 2 && says(words::dayEnd_byOrbisPortable) == 1 &&
                    says(words::dayEnd_byPlate) == 0,
                "1 日の終わり's post names the オービス, fixed and 可搬式, for the notices, not the plate");
        game.action(Action::NextDay);
        require(game.orbisWatch.shots == 0 && game.orbisWatch.fired.empty() &&
                    game.orbisWatch.flashes.empty() && !game.orbisWatch.last,
                "a new day forgets the shots, the cooldowns and the strobes");
    }
    // The strobe of the lane photographed lights and runs out; the frame carries it.
    {
        Game game(catalog, city);
        driveUp(game, site, 0, over + 5);
        for (int i = 0; i < 3 * Game::frequency && game.orbisWatch.shots == 0; ++i)
            game.update(1.f / Game::frequency);
        require(game.orbisFlash(site.id, 0) && !game.orbisFlash(site.id, 1), "only lane 0's strobe is lit");
        const auto frame = game.frame();
        require(frame.flashes.size() == 1 && frame.flashes[0].site == site.id && frame.flashes[0].lane == 0,
                "the frame carries it by the device's id and lane");
        // The HUD draws the lit window's glow and the screen's burst, with the HUD shown or not (the glow is
        // the scene's on the Web, the burst a page over everything), and logs them once a burst.
        for (const bool hud : {true, false}) {
            LogCapture logs;
            game.prefs.hud = hud;
            Overlay ui;
            ui.draw(game, 1920, 1080);
            ui.draw(game, 1920, 1080);
            const auto drawn = logs.rows("orbis_flash_drawn");
            require(drawn.size() == 1 && drawn[0].at("glows") == 1 && drawn[0].at("burst") == true,
                    "the photo's frame draws one glow and the burst, logged once");
        }
        game.prefs.hud = true;
        run(game, FLASH_MS / 1000 + .05f);
        require(game.orbisWatch.flashes.empty() && game.frame().flashes.empty(),
                "and lets it go after 0.42 s");
        require(orbis::screenFlashOpacity(game.seconds - game.orbisWatch.screenAt) == 0,
                "the screen's burst is over by then");
    }
    const auto still = [&](const char* why, auto&& set) {
        Game game(catalog, city);
        set(game);
        run(game, 1.5f);
        require(game.orbisWatch.shots == 0 && game.tickets.empty(), why);
    };
    still("29 over is not photographed", [&](Game& g) {
        driveUp(g, site, 1, over - 1);
        g.keys.throttle = 0;
    });
    still("nor the other way", [&](Game& g) {
        driveUp(g, site, 1, over + 5, -20);
        g.driver.car.yaw = yawOf(-site.travel);
    });
    still("nor the oncoming half", [&](Game& g) {
        driveUp(g, site, 1, over + 5);
        g.driver.car.p = g.driver.car.p - left(site.travel) * (site.laneWidth * 3);
    });
    still("nor with the rules off", [&](Game& g) {
        driveUp(g, site, 1, over + 5);
        g.prefs.rules = false;
    });
    still("nor on foot", [&](Game& g) {
        driveUp(g, site, 1, over + 5);
        g.walking = true;
    });
    still("nor in a taxi", [&](Game& g) {
        driveUp(g, site, 1, over + 5);
        g.parked = g.driver;
    });
    {
        auto raised = city;
        raised.orbis.fixed[0].layer = 1;
        Game game(catalog, raised);
        driveUp(game, site, 1, over + 5);
        game.driver.layer = 0;
        run(game, 1.5f);
        require(game.orbisWatch.shots == 0, "a device on a deck does not take the street under its line");
    }
    // Speeding up to it the speed check books first: its record, still uncaught, becomes the photo's
    // (main.ts Object.assign) and no second one is booked; already caught on the spot, it stays as it was and
    // the photo books nothing.
    {
        Game game(catalog, city);
        driveUp(game, site, 1, over + 5, 25);
        const int id = game.commit(speedTicket(10, false), law::speedCooldownMs / 1000);
        require(id > 0, "an open record of the run-up");
        // Marks no stamp of the photo could leave, so the clock and the place are seen to be written anew
        // (the synthetic street's town is the same at both points).
        game.tickets.front().clock = "run-up clock";
        game.tickets.front().place = "run-up place";
        const auto runUp = game.tickets.front();
        LogCapture logs;
        run(game, 1.5f);
        require(game.orbisWatch.shots == 1 && game.tickets.size() == 1, "the photo takes it over");
        const auto& taken = game.tickets.front();
        require(taken.id == id && taken.status == Ticket::Status::Notice &&
                    taken.by == Ticket::Detector::Orbis && taken.points == 6 && taken.speedKmh > over,
                "at the speed the camera measured, by post");
        require(game.record.points == 0, "and counts nothing yet");
        // The context is the photo's (Object.assign's { context }): its point is at the camera's line, not
        // 25 m back where the speed check booked it; its moment and key stay the run-up's.
        const auto at = project(taken.lon, taken.lat);
        const auto booked = project(runUp.lon, runUp.lat);
        require(distance(at, site.line) < 5 && distance(booked, site.line) > 15,
                "the record's point becomes the camera's");
        // Why not the clock read now: the game's minutes may have turned in the 1.5 s run since the shot.
        require(taken.clock != runUp.clock && !taken.clock.empty() && taken.place != runUp.place &&
                    taken.place == recordPlace(game.address, game.street),
                "its clock and place are stamped anew, as commit stamps them");
        require(taken.key == runUp.key && taken.seconds == runUp.seconds, "its key and moment stay");
        const auto fired = logs.rows("orbis_fired");
        require(fired.size() == 1 && fired[0].at("violationId") == taken.key, "orbis_fired names it");
        // Past this device's cooldown but within the speed check's 20 s: the record it took over still holds
        // that cooldown and is no longer uncaught, so the next photo books nothing (main.ts).
        game.ticks += uint64_t((COOLDOWN_MS / 1000 + .5f) * Game::frequency);
        const bool isWithinCheck = game.seconds + 1.5f - taken.seconds < law::speedCooldownMs / 1000;
        require(isWithinCheck, "the next pass is within the speed check's cooldown");
        driveUp(game, site, 1, over + 5);
        run(game, 1.5f);
        require(game.orbisWatch.shots == 2 && game.tickets.size() == 1,
                "a photo within it books no second record");
        require(logs.rows("orbis_fired").back().at("violationId").is_null(), "and names none");
    }
    {
        Game game(catalog, city);
        driveUp(game, site, 1, over + 5, 25);
        game.cite(game.commit(speedTicket(10, false), law::speedCooldownMs / 1000), Ticket::Detector::Spot);
        const auto caught = game.tickets.front();
        LogCapture logs;
        run(game, 1.5f);
        require(game.orbisWatch.shots == 1 && game.tickets.size() == 1 &&
                    game.tickets.front().by == Ticket::Detector::Spot &&
                    game.tickets.front().points == caught.points && game.record.points == caught.points,
                "a record caught on the spot stays as it was");
        const auto fired = logs.rows("orbis_fired");
        require(fired.size() == 1 && fired[0].at("violationId").is_null(), "and the photo names none");
    }

    // The strobe's colours of orbis.ts update, and the screen's burst of style.css.
    const auto same = [](const Linear& a, const Linear& b) {
        return std::abs(a[0] - b[0]) < 1e-5f && std::abs(a[1] - b[1]) < 1e-5f &&
               std::abs(a[2] - b[2]) < 1e-5f;
    };
    require(same(strobeColour(FLASH_WHITE * .5f), linear(LENS_WHITE)), "white in its first fifth");
    require(same(strobeColour(FLASH_WHITE), linear(LENS_RED)), "red as it turns");
    require(same(strobeColour(1), linear(LENS_REST)), "at rest when it is over");
    require(glowAt(FLASH_WHITE * .5f).opacity == 1 && glowAt(1).opacity == 0 &&
                std::abs(glowAt(.6f).opacity - .5f) < 1e-5f,
            "the glow fades with the red");
    require(std::abs(screenFlashOpacity(0) - SCREEN_FLASH_FROM) < 1e-5f &&
                screenFlashOpacity(SCREEN_FLASH_S) == 0,
            "the burst fades from 0.95 to nothing in 0.35 s");
    // The CSS stops as read: rising from the centre, white there, clear at the last (CMake gives a regex no
    // more than nine groups, and a stop read from a tenth came out at 0, turning the burst inside out).
    const auto rising = [](const auto& stops) {
        return std::is_sorted(std::begin(stops), std::end(stops),
                              [](const auto& a, const auto& b) { return a.at < b.at; }) &&
               std::begin(stops)->at == 0 && std::prev(std::end(stops))->at <= 1;
    };
    require(rising(SCREEN_STOPS) && rising(GLOW_STOPS), "the gradients' stops rise from the centre");
    require(SCREEN_STOPS[0].colour == 0xffffffu && SCREEN_STOPS[0].alpha == 1 &&
                std::prev(std::end(SCREEN_STOPS))->alpha == 0 && std::prev(std::end(SCREEN_STOPS))->at > .5f,
            "the burst is white at its centre and clear at its edge");
    require(screenFlashOpacity(SCREEN_FLASH_S * .5f) < SCREEN_FLASH_FROM * .5f,
            "along ease-out: past half way at half the time");

    // The glow stands GLOW_FORWARD in front of the window's centre, in the unit's frame.
    for (const auto& strobe : city.orbis.layout.strobes) {
        const auto [lx, ly, lz] = catalog.orbisKit.lensCentre;
        const F3 expected =
            transform(facingTraffic(strobe.p, strobe.y, strobe.travel), F3{lx, ly, lz + GLOW_FORWARD});
        require(std::abs(expected.x - strobe.glow.x) < 1e-3f && std::abs(expected.y - strobe.glowY) < 1e-3f &&
                    std::abs(expected.z - strobe.glow.z) < 1e-3f,
                "the glow is where the model's window is");
    }
    require(catalog.orbisKit.lensCentre[2] > 0, "the window faces the traffic (+Z)");
}

// The real devices fire as police.json places them: 第二京浜's at 95 km/h but not at 85 (limit 60, the
// legal one; 85 would be 35 over a 50), 羽田線's on its deck not at 95 but at 101 (limit 60, 40 over on the
// expressway).
// The synthetic street with its nodes every 250 m and at `side`, where a street turns off north (left of
// eastbound); the eastbound device at 2 km, the City centred on it.
City junctionStreet(const Kit& kit, float side) {
    City city;
    std::vector<float> stops{side};
    for (int k = 0; k <= 12; ++k)
        stops.push_back(250.f * float(k));
    std::ranges::sort(stops);
    std::vector<Road> roads;
    for (size_t k = 1; k < stops.size(); ++k) {
        const bool isPiece = stops[k] > stops[k - 1];
        if (!isPiece)
            continue;
        Road road;
        road.a = {stops[k - 1], 0};
        road.b = {stops[k], 0};
        road.width = 14;
        road.forward = road.backward = 2;
        road.limit = 50;
        roads.push_back(road);
    }
    Road north;
    north.a = {side, 0};
    north.b = {side, -400};
    north.width = 8;
    north.forward = north.backward = 1;
    north.limit = 30;
    roads.push_back(north);
    city.graph.build(roads);
    city.indexRoadSurfaces();
    city.center = {2000, 0};
    city.orbis.fixed = sitesOf(city, device(2000, 0));
    city.orbis.layout = layout(city, city.orbis, kit);
    return city;
}
// Puts the car `back` metres before `site`'s line in its lane 0, standing, and lets the notices be collected
// (three collections' worth of ticks).
void standBefore(Game& game, const Site& site, float back) {
    driveUp(game, site, 0, 0, back);
    game.keys = {};
    run(game, 3 * notice::NOTICES_EVERY / 1000);
}
const Notice* orbisNotice(const Game& game) {
    const auto* shown = shownNotice(game.notices.list);
    return shown && shown->kind == "orbis" ? shown : nullptr;
}
// navNotices.ts collectNotices and NoticeVoice for the 速度取締機: a fixed device within ORBIS_RANGE on the
// way ahead, the way it enforces and on the car's layer, gives one notice with how far it is, said once with
// the limit (again only after ORBIS_REPEAT_MS, never within NOTICE_AFTER_GUIDANCE_MS of guidance or while a
// turn call is due); none beyond, past it, against it, on another layer, for a 可搬式 unit, on foot or off
// the guided route.
void checkNotices(const Catalog& catalog) {
    const auto city = photoStreet(catalog.orbisKit);
    const auto& site = city.orbis.fixed.at(0);
    const string say = fill(words::notice_orbisSay, {{"limit", std::to_string(site.limit)}});
    require(site.limit == 50 && say == "この先、速度取締機があります。制限速度は50キロです。",
            "the voice names the limit in force");
    {
        LogCapture logs;
        Game game(catalog, city);
        standBefore(game, site, notice::ORBIS_RANGE + 100);
        require(game.notices.list.empty() && !orbisNotice(game), "600 m before: no notice");
        standBefore(game, site, 480);
        const auto* ahead = orbisNotice(game);
        require(game.notices.list.size() == 1 && ahead && std::abs(ahead->distance - 480) <= 5,
                "480 m before: one 速度取締機 notice, its distance within 5 m");
        require(ahead->text == fill(words::notice_orbis, {{"dist", noticeDistance(ahead->distance)}}) &&
                    ahead->text.find("480m") != std::string::npos,
                "the band's line is notice.orbis with the distance in tens of metres (formatDistance)");
        require(!game.speech.empty() && game.speech.back().text == say, "and it is said, with the limit");
        const auto shownRows = logs.rows("nav_notice");
        require(shownRows.size() == 1 && shownRows[0].at("siteId") == site.id &&
                    shownRows[0].at("kind") == "orbis",
                "nav_notice is logged once as it appears");
        require(logs.rows("nav_notice_said").size() == 1, "nav_notice_said once");
        // Said once: driving round the block within ORBIS_REPEAT_MS it is shown, not said again.
        const auto said = game.speech.size();
        standBefore(game, site, 300);
        require(orbisNotice(game) != nullptr && game.speech.size() == said, "not said again within 300 s");
        game.ticks += uint64_t((notice::ORBIS_REPEAT_MS / 1000 + 1) * Game::frequency);
        standBefore(game, site, 300);
        require(game.speech.size() == said + 1 && game.speech.back().text == say,
                "301 s on it is said again");
        // Past the line: gone.
        standBefore(game, site, -20);
        require(game.notices.list.empty(), "past the device: no notice");
        // On foot: none (navGuide.ts collect returns none in walk mode).
        standBefore(game, site, 300);
        game.walking = true;
        game.foot = game.driver.car.p;
        run(game, 3 * notice::NOTICES_EVERY / 1000);
        require(game.notices.list.empty(), "on foot: no notice");
        game.walking = false;
    }
    {
        // Against the enforced way: 480 m east of it, heading west.
        Game game(catalog, city);
        driveUp(game, site, 0, 0, -480);
        game.driver.car.p = site.line + Point{480, 0} - left(site.travel) * 2;
        game.driver.car.yaw = yawOf(site.travel * -1);
        game.keys = {};
        run(game, 3 * notice::NOTICES_EVERY / 1000);
        require(game.notices.list.empty(), "heading against the device's way: no notice");
    }
    {
        // On another layer (a deck's device over the street), and a 可搬式 unit in its place: neither.
        auto other = city;
        other.orbis.fixed.at(0).layer = site.layer + 1;
        Game game(catalog, other);
        standBefore(game, site, 300);
        require(game.notices.list.empty(), "a device on another layer: no notice");
        auto portable = city;
        portable.orbis.portable = portable.orbis.fixed;
        portable.orbis.portable.at(0).kind = Kind::Portable;
        portable.orbis.fixed.clear();
        game.changeCity(portable);
        standBefore(game, site, 300);
        require(game.notices.list.empty(),
                "a 可搬式 unit: no notice (the Web's nav reads orbis.sites alone)");
    }
    {
        // On a guided route: a route going on past the device shows it, one turning off before it does not,
        // though the street followed with nothing to guide goes straight on to it.
        const auto streets = junctionStreet(catalog.orbisKit, 1750);
        const auto& guarded = streets.orbis.fixed.at(0);
        Game game(catalog, streets);
        standBefore(game, guarded, 480);
        require(orbisNotice(game) != nullptr, "nothing guided: the street followed reaches the device");
        game.guideTo({.p = {2600, 0}, .name = "東"});
        game.keys = {};
        run(game, 3 * notice::NOTICES_EVERY / 1000);
        const auto* guided = orbisNotice(game);
        require(guided && std::abs(guided->distance - 480) <= 8,
                "a route going on past it: the notice, at its distance along the route");
        game.guideTo({.p = {1750, -390}, .name = "北"});
        game.keys = {};
        run(game, 3 * notice::NOTICES_EVERY / 1000);
        require(game.notices.list.empty(), "a route turning off before the device: no notice");
    }
    {
        // The street followed ends at a T (the trunk meets a cross street at x 1750): roadAhead stops there,
        // as the way on turns more than FOLLOW_MAX_TURN, so a device round the corner is not announced,
        // though Graph::follow goes on into the wider (southern) arm where it stands.
        City tee;
        std::vector<Road> roads;
        const auto piece = [&](Point a, Point b, float width) {
            Road road;
            road.a = a;
            road.b = b;
            road.width = width;
            road.forward = road.backward = 2;
            road.limit = 50;
            roads.push_back(road);
        };
        for (int k = 0; k < 7; ++k)
            piece({250.f * float(k), 0}, {std::min(1750.f, 250.f * float(k + 1)), 0}, 14);
        piece({1750, 0}, {1750, -500}, 8);
        piece({1750, 0}, {1750, 500}, 14);
        tee.graph.build(roads);
        tee.indexRoadSurfaces();
        tee.center = {1750, 0};
        tee.orbis.fixed = sitesOf(tee, device(1750, 200, 180));
        require(tee.orbis.fixed.size() == 1, "the device stands on the southern arm");
        tee.orbis.layout = layout(tee, tee.orbis, catalog.orbisKit);
        Game game(catalog, tee);
        driveUp(game, tee.orbis.fixed.at(0), 0, 0, 0);
        game.driver.car.p = {1500, -3.5f};
        game.driver.car.yaw = yawOf({1, 0});
        game.driver.car.height = 0;
        game.keys = {};
        run(game, 3 * notice::NOTICES_EVERY / 1000);
        const auto followed = tee.graph.follow(game.driver.car.p, {1, 0}, notice::ORBIS_RANGE + 20);
        require(!followed.empty() && followed.path.back().z > 100,
                "Graph::follow turns into the southern arm");
        require(followedReach(tee.graph, followed) < 260, "the street followed ends at the T");
        require(game.notices.list.empty(), "a device round the corner of a T: no notice");
    }
    {
        // A turn just past the device (60 m): while its call is due the notice waits, and a notice said does
        // not hold the turn call back (it leaves the guidance's own 10 s alone).
        const auto streets = junctionStreet(catalog.orbisKit, 2060);
        const auto& guarded = streets.orbis.fixed.at(0);
        const auto said = [](const Game& game, const std::string& text) {
            return std::ranges::count_if(game.speech, [&](const Speech& line) { return line.text == text; });
        };
        const string say = fill(words::notice_orbisSay, {{"limit", std::to_string(guarded.limit)}});
        Game game(catalog, streets);
        driveUp(game, guarded, 0, 0, 60);
        game.keys = {};
        game.guideTo({.p = {2060, -390}, .name = "北"});
        run(game, notice::NOTICE_AFTER_GUIDANCE_MS / 1000 + 1);
        require(orbisNotice(game) != nullptr && game.nav.turn != 0 && said(game, say) == 0,
                "60 m before the device and 120 m before a turn whose call is due: shown, not said");
        // Further back the call is not due: the notice is said once the guidance's 5 s are out, and the turn
        // is still called when the car comes within turnCallM of it, 10 s after the guidance began.
        driveUp(game, guarded, 0, 0, 100);
        game.keys = {};
        game.guideTo({.p = {2060, -390}, .name = "北"});
        run(game, notice::NOTICE_AFTER_GUIDANCE_MS / 1000 + .5f);
        require(said(game, say) == 1, "the notice is said when no turn call is due");
        game.driver.car.p =
            guarded.line + left(guarded.travel) * laneCentre(guarded, 0) + guarded.travel * 25;
        game.driver.speed = 0;
        run(game, Game::turnCallGapS - notice::NOTICE_AFTER_GUIDANCE_MS / 1000 + 1);
        const bool called = std::ranges::any_of(game.speech, [](const Speech& line) {
            return line.guidance && line.text.find("左折") != std::string::npos;
        });
        require(called, "the turn is called after the notice, 10 s after the last guidance line");
    }
    {
        // NoticeVoice.pick on its own: once a key, within its distances, never over guidance.
        Notice a{.kind = "orbis",
                 .key = "orbis:1:1",
                 .text = "a",
                 .voice = "a",
                 .distance = 300,
                 .voiceWithin = notice::ORBIS_RANGE,
                 .voiceMin = notice::ORBIS_VOICE_MIN,
                 .repeatAfter = notice::ORBIS_REPEAT_MS / 1000,
                 .priority = int(notice::ORBIS_PRIORITY)};
        auto b = a;
        b.key = "orbis:2:1";
        const float gap = notice::NOTICE_GAP_MS / 1000, after = notice::NOTICE_AFTER_GUIDANCE_MS / 1000;
        NoticeVoice voice;
        require(!voice.pick({a}, 100, 100 - after + .5f, false), "not within 5 s of a guidance line");
        require(!voice.pick({a}, 100, -1e9f, true), "not while a turn call is due");
        auto near = a;
        near.distance = notice::ORBIS_VOICE_MIN - 1;
        require(!voice.pick({near}, 100, -1e9f, false), "not nearer than voiceMin");
        require(voice.pick({a}, 100, -1e9f, false) != nullptr, "said when free");
        require(!voice.pick({a}, 120, -1e9f, false), "the same key not again");
        require(!voice.pick({b}, 100 + gap - .5f, -1e9f, false), "another notice waits NOTICE_GAP_MS");
        require(voice.pick({b}, 100 + gap + .5f, -1e9f, false) != nullptr, "and is said after it");
        require(voice.pick({a}, 100 + notice::ORBIS_REPEAT_MS / 1000 + 1, -1e9f, false) != nullptr,
                "after ORBIS_REPEAT_MS the first key may be said again");
    }
}
void checkRealPhotographs(const Catalog& catalog) {
    const auto fires = [&](const City& city, std::int64_t id, float kmh, bool coasting = false) {
        const auto& fixed = city.orbis.fixed;
        const auto site = std::find_if(fixed.begin(), fixed.end(), [&](const Site& s) { return s.id == id; });
        require(site != fixed.end(), "the device is placed");
        Game game(catalog, city);
        driveUp(game, *site, 0, kmh, 15);
        if (coasting)
            game.keys.throttle = 0;
        run(game, 1);
        return game.orbisWatch.shots == 1;
    };
    const City keihin(catalog, project(139.7024, 35.58212), Survey{}, 780, 1);
    require(fires(keihin, 4204247709LL, 95), "第二京浜's gantry takes 95 km/h");
    require(!fires(keihin, 4204247709LL, 85, true), "but not 85: its limit is 60");
    const City haneda(catalog, project(139.74611, 35.5793), Survey{}, 780, 1);
    require(!fires(haneda, 5658394129LL, 95), "羽田線's does not take 95 km/h");
    require(fires(haneda, 5658394129LL, 101), "but takes 101");
}
// Every 予告看板 and device post of police.json, in a City round each device on the ground and each of its
// sign points: a roadside foot keeps LANE_CLEAR off every lane at grade, every post is walled (none stands
// under a girder or a roof, City::ceiling), and no sign point is left without a clear foot. The one sign the
// bundled graph puts in a side street's lanes (国道131号 at 大森東) is moved.
void checkFeetEverywhere(const Catalog& catalog) {
    LogCapture logs;
    int moved = 0, posts = 0;
    for (const auto& entry : catalog.orbis) {
        if (entry.elevated)
            continue;
        std::vector<Point> centres{entry.p};
        for (const auto& sign : entry.signs)
            centres.push_back(sign.p);
        for (const auto centre : centres) {
            const City city(catalog, centre, Survey{}, 780, 1);
            const auto& plan = city.orbis;
            require(plan.signFeet.dropped == 0, "every sign point finds a foot clear of the lanes");
            moved += plan.signFeet.moved;
            for (const auto& post : plan.layout.posts) {
                ++posts;
                require(!post.roadside || city.roadGap(post.p) >= tokyo::rules::LANE_CLEAR,
                        "no orbis foot stands within LANE_CLEAR of a lane");
                require(city.blocked(post.p, post.foot + 1, post.radius + .05f),
                        "every orbis post is walled");
            }
        }
    }
    require(posts > 0 && moved >= 1, "the sign in 大森東's side street is moved");
    for (const auto& row : logs.rows("orbis_stood"))
        require(row.at("orbisPosts").at("inLanes") == 0, "orbis_stood counts no post in the lanes");
}
// A straight east–west road of `width` with `forward` lanes east and `backward` west, 3 km long.
City carriageway(float width, int forward, int backward) {
    City city;
    std::vector<Road> roads;
    for (int k = 0; k < 6; ++k) {
        Road road;
        road.a = {500.f * float(k), 0};
        road.b = {500.f * float(k + 1), 0};
        road.width = width;
        road.forward = forward;
        road.backward = backward;
        road.limit = 50;
        roads.push_back(road);
    }
    city.graph.build(roads);
    city.indexRoadSurfaces();
    return city;
}
// The plan of one eastbound device at 2 km on `city`, laid out with orbis.glb's kit.
Plan laidOut(const City& city, const Kit& kit) {
    Plan plan;
    plan.fixed = sitesOf(city, device(2000, 0));
    plan.layout = layout(city, plan, kit);
    return plan;
}
std::vector<Post> polesOf(const Plan& plan) {
    std::vector<Post> poles;
    std::copy_if(plan.layout.posts.begin(), plan.layout.posts.end(), std::back_inserter(poles),
                 [](const Post& post) { return !post.sign; });
    return poles;
}
float pieceCount(const Plan& plan, Part part) {
    return float(std::count_if(plan.layout.pieces.begin(), plan.layout.pieces.end(),
                               [&](const Piece& piece) { return piece.part == part; }));
}

// The layout of orbis.ts build: the beam's length by its formula, a strobe over each lane's centre, the
// second pole only across a long one-way span, a pole device's single strobe, and the posts' heights.
void checkLayout(const Kit& kit) {
    require(kit.beamY > 0 && kit.postSpacing > 0, "orbis.glb's root carries the layout figures");
    const auto oneway = carriageway(13, 3, 0);
    const auto portal = laidOut(oneway, kit);
    require(portal.fixed.size() == 1 && portal.fixed[0].kind == Kind::Gantry && portal.fixed[0].lanes == 3,
            "three lanes one way take a gantry");
    const auto& site = portal.fixed[0];
    const float length =
        site.kerb + POLE_OUT - (site.laneEdge - float(site.lanes) * site.laneWidth - BEAM_PAST);
    const auto beam = std::find_if(portal.layout.pieces.begin(), portal.layout.pieces.end(),
                                   [](const Piece& piece) { return piece.part == Part::Beam; });
    require(beam != portal.layout.pieces.end() && std::abs(beam->length - length) < 1e-4f &&
                std::abs(beamLength(site) - length) < 1e-4f,
            "the beam reaches from the pole to half a metre past the far lane");
    require(std::abs(beam->y - (site.y + kit.beamY)) < 1e-4f, "the beam hangs at the kit's height");
    require(portal.layout.strobes.size() == 3, "a strobe a lane");
    for (const auto& strobe : portal.layout.strobes) {
        const float lateral = dot(strobe.p - site.line, left(site.travel));
        require(std::abs(lateral - (site.laneEdge - (float(strobe.lane) + .5f) * site.laneWidth)) < .01f,
                "each strobe hangs over its lane's centre");
        require(std::abs(strobe.y - (site.y + kit.beamY + kit.deckTop)) < 1e-4f,
                "the lane units sit on the walkway");
    }
    require(length > PORTAL_SPAN && polesOf(portal).size() == 2 && pieceCount(portal, Part::Pole) == 2,
            "a long one-way span stands on a pole at either kerb");
    for (const auto& pole : polesOf(portal)) {
        require(std::abs(pole.top - pole.foot - GANTRY_HEIGHT) < 1e-4f && pole.radius == GANTRY_RADIUS,
                "a gantry's pole is as tall as the Web's collider");
        require(std::abs(std::abs(dot(pole.p - site.line, left(site.travel))) - (site.kerb + POLE_OUT)) <
                    1e-3f,
                "the poles stand POLE_OUT off either kerb");
    }
    const float railing = pieceCount(portal, Part::Post);
    require(railing == std::floor((length - 2 * POST_INSET) / kit.postSpacing) + 2 ||
                railing == std::ceil((length - 2 * POST_INSET) / kit.postSpacing) + 1,
            "the walkway's posts every postSpacing and one by the far end");

    // Two ways of four lanes: as long a beam, but the far side is the oncoming traffic.
    const auto twoWay = laidOut(carriageway(28, 4, 4), kit);
    require(twoWay.fixed.size() == 1 && beamLength(twoWay.fixed[0]) > PORTAL_SPAN,
            "the two-way beam is longer than PORTAL_SPAN");
    require(polesOf(twoWay).size() == 1 && twoWay.layout.strobes.size() == 4,
            "a two-way road's gantry keeps one pole");

    const auto single = laidOut(carriageway(7, 1, 1), kit);
    require(single.fixed.size() == 1 && single.fixed[0].kind == Kind::Pole, "one lane takes a pole device");
    require(single.layout.strobes.size() == 1 && polesOf(single).size() == 1 &&
                pieceCount(single, Part::PolePost) == 1 && pieceCount(single, Part::Beam) == 0,
            "a pole device: one post, one strobe, no beam");
    const auto post = polesOf(single)[0];
    require(std::abs(post.top - post.foot - POLE_POST_HEIGHT) < 1e-4f && post.radius == POLE_POST_RADIUS,
            "the pole device's post is as tall as the Web's collider");
    const float out = dot(post.p - single.fixed[0].line, left(single.fixed[0].travel));
    require(std::abs(out - (single.fixed[0].kerb + POLE_POST_OUT)) < 1e-3f,
            "the post stands POLE_POST_OUT out");

    Plan signed_;
    signed_.warnings.push_back({{100, -9}, {1, 0}, 0, 200, 7, true});
    signed_.layout = layout(oneway, signed_, kit);
    require(signed_.layout.posts.size() == 1 && signed_.layout.posts[0].sign &&
                std::abs(signed_.layout.posts[0].top - SIGN_HEIGHT) < 1e-4f &&
                pieceCount(signed_, Part::Sign) == 1,
            "a 予告看板 stands on its post");
}

// Assets imports the parts orbis.ts draws, the strobe window as a light and the 予告看板's printed face.
void checkModels(const Assets& assets) {
    for (size_t part = 0; part < partCount; ++part) {
        const auto* name = modelName(Part(part));
        require(assets.models.contains(name) && !assets.models.at(name).empty(),
                "every part of orbis.glb and portable_orbis.glb");
    }
    for (const char* window : {lensModel, portableLensModel}) {
        const auto& lens = assets.models.at(window);
        require(!lens.empty() && std::all_of(lens.vertices.begin(), lens.vertices.end(),
                                             [](const Vertex& v) { return v.kind == Light; }),
                "the strobe windows, fixed and 可搬式, are lights");
    }
    const auto& sign = assets.models.at(modelName(Part::Sign)).vertices;
    require(std::any_of(sign.begin(), sign.end(),
                        [](const Vertex& v) { return v.kind == tokyo::Sign && v.texture != 0; }),
            "the 予告看板 prints its face");
    const int face = assets.textures.find("models/orbis.glb#0");
    require(face > 0 && assets.textures.firstGuide > uint32_t(face),
            "the face's layer comes before the guide boards' pages");
}

// 第二京浜's gantry in a real City: its feet reserved among the street posts and walled, off every other
// street's carriageway; the posts before them (signals, signs, lamps, 電柱) stand where they did without it.
void checkStood(const Catalog& catalog, const Assets& assets) {
    const Point at = project(139.7024, 35.58212);
    const City keihin(catalog, at, Survey{}, 780, 1);
    const auto& street = keihin.street;
    const auto& plan = keihin.orbis;
    const auto site = std::find_if(plan.fixed.begin(), plan.fixed.end(),
                                   [](const Site& s) { return s.id == 4204247709LL; });
    require(site != plan.fixed.end(), "第二京浜's device is placed");
    const auto index = size_t(site - plan.fixed.begin());
    const auto reserved = std::count_if(street.posts.begin(), street.posts.end(),
                                        [](const StreetPost& p) { return p.kind == "orbisPole"; });
    require(reserved >= 1, "its pole is among the street posts");
    require(std::any_of(street.posts.begin(), street.posts.end(),
                        [](const StreetPost& p) { return p.kind == "orbisSign"; }),
            "its 予告看板 too");
    const auto chain = keihin.graph.chainOf(site->edge).chain;
    for (const auto& post : plan.layout.posts) {
        if (post.site != index)
            continue;
        require(std::abs(post.top - post.foot - GANTRY_HEIGHT) < 1e-3f, "the gantry's pole is 7.1 m");
        require(keihin.blocked(post.p, post.foot + 1, post.radius + .05f), "the pole is solid");
        for (size_t r = 0; r < keihin.graph.roads.size(); ++r) {
            const auto& road = keihin.graph.roads[r];
            const bool isOther = keihin.graph.chainOf(int(r)).chain != chain && !road.deck && !road.tunnel &&
                                 !road.underpass && !road.bridge && road.elevation == 0;
            if (!isOther)
                continue;
            require(distance(post.p, nearest(post.p, road.a, road.b)) >=
                        road.width * .5f + CLEAR_MARGIN - 1e-3f,
                    "the pole keeps off every other carriageway");
        }
    }
    // The same City without the devices: every post the Web does not move for them stands as it was.
    // A Catalog of its own (it cannot be copied), its devices taken out.
    Catalog bare(catalog.root);
    bare.orbis.clear();
    const City plain(bare, at, Survey{}, 780, 1);
    const auto isOrbis = [](const StreetPost& p) { return p.kind.starts_with("orbis"); };
    std::vector<StreetPost> others;
    std::copy_if(street.posts.begin(), street.posts.end(), std::back_inserter(others),
                 [&](const StreetPost& p) { return !isOrbis(p); });
    const bool isSame = others.size() == plain.street.posts.size() &&
                        std::equal(others.begin(), others.end(), plain.street.posts.begin(),
                                   [](const StreetPost& a, const StreetPost& b) {
                                       return a.kind == b.kind && distance(a.p, b.p) < 1e-4f;
                                   });
    require(isSame, "the other posts keep their count and places");

    // The scene draws every part as a prop of its model, and objectsFor a strobe window for each lane within
    // a signal lamp's reach of the eye, at its unit's pose.
    const Scene scene(keihin, catalog, assets.textures, Scene::Usage::Inspect);
    const auto drawnParts = std::count_if(scene.props.begin(), scene.props.end(), [](const Placement& prop) {
        return prop.model.starts_with("Orbis");
    });
    require(size_t(drawnParts) == plan.layout.pieces.size() && !plan.layout.pieces.empty(),
            "a prop for every part laid out");
    Frame frame;
    frame.camera.eye = xyz(site->line, site->y + 2);
    Instances objects;
    objectsFor(objects, scene, keihin, frame, assets.textures);
    const auto near = std::count_if(plan.layout.strobes.begin(), plan.layout.strobes.end(),
                                    [&](const Strobe& s) { return distance(s.p, site->line) <= 420; });
    require(near >= site->lanes && std::ssize(objects[lensModel]) == near,
            "a strobe window a lane round the eye");
    // lit() (Drive.metal) emits tint² × LIGHT_EMISSION: the window's radiance is LENS_REST's linear colour.
    const F4 rest = rgb(LENS_REST);
    const auto emitted = [](float tint) { return tint * tint * LIGHT_EMISSION; };
    for (const auto& window : objects[lensModel])
        require(std::abs(emitted(window.tint.x) - std::pow(rest.x, 2.2f)) < 1e-4f &&
                    std::abs(emitted(window.tint.z) - std::pow(rest.z, 2.2f)) < 1e-4f &&
                    window.tint.x > window.tint.y,
                "the windows rest dark red: lit() emits LENS_REST in linear radiance");
    // A flash of lane 0 lights that window alone, found by the device's id (not its index), in the flash's
    // colour; one of an id the City does not have lights none.
    frame.flashes = {{site->id, 0, FLASH_WHITE * .5f}, {site->id + 1, 1, FLASH_WHITE * .5f}};
    Instances lit;
    objectsFor(lit, scene, keihin, frame, assets.textures);
    int white = 0;
    for (const auto& window : lit[lensModel]) {
        const bool isWhite =
            std::abs(emitted(window.tint.y) - 1) < 1e-4f && std::abs(emitted(window.tint.z) - 1) < 1e-4f;
        white += isWhite ? 1 : 0;
    }
    require(white == 1, "the flash lights its lane's window white, and only that one");
}
// ---- 可搬式オービス (tests/portableOrbis.test.ts on a synthetic grid) ----

// The Web's hash32 of the shared keys (tests/fixtures/portable-orbis.json through OrbisRules.cmake).
#include "PortableFixture.inc"

constexpr double gridLat = 35.68, gridLon = 139.76;
constexpr Date gridDay{2026, 10, 5};
// portableOrbis.test.ts city(): a residential grid 1.6 km square round (gridLat, gridLon), streets every
// 100 m both ways, 5 m wide at 30 km/h (statutory, not posted), every fourth east–west street one-way
// eastbound, a 16 m 国道 through the middle north–south; a road from crossing to crossing, so each street
// between two is a chain of its own. `clipWest`: the westmost x loaded (−800 all). `edit` changes each road
// before the graph is built.
City grid(float clipWest = -800, const std::function<void(Road&)>& edit = {}) {
    const Point c = project(gridLon, gridLat);
    std::vector<Road> roads;
    const auto add = [&](Point a, Point b, float width, int guideClass, int limit, int backward) {
        Road road;
        road.a = c + a;
        road.b = c + b;
        road.width = width;
        road.forward = 1;
        road.backward = backward;
        road.limit = limit;
        road.guideClass = guideClass;
        if (edit)
            edit(road);
        roads.push_back(road);
    };
    for (int k = 0; k <= 16; ++k) {
        const float z = -800.f + 100.f * float(k);
        const bool isOneway = k % 4 == 0;
        for (int x = -800; x < 800; x += 100)
            if (float(x) >= clipWest)
                add({float(x), z}, {float(x + 100), z}, 5, 3, 30, isOneway ? 0 : 1);
    }
    for (int x = -800; x <= 800; x += 100) {
        if (float(x) < clipWest)
            continue;
        const bool isNational = x == 0;
        for (int k = 0; k < 16; ++k) {
            const float z = -800.f + 100.f * float(k);
            add({float(x), z}, {float(x), z + 100}, isNational ? 16 : 5, isNational ? 0 : 3,
                isNational ? 60 : 30, 1);
        }
    }
    City city;
    city.center = c;
    city.graph.build(roads);
    city.indexRoadSurfaces();
    return city;
}
bool isEastWest(const Road& road) {
    return std::abs(road.b.z - road.a.z) < 1;
}
// A unit as a record free of the graph: its cell and where it stands, to the centimetre.
struct Unit {
    std::string key;
    long x = 0, z = 0;
    bool operator==(const Unit&) const = default;
};
std::vector<Unit> summary(const std::vector<Site>& sites) {
    std::vector<Unit> out;
    for (const auto& site : sites) {
        const Point at = site.stand.value_or(site.line);
        out.push_back({site.origin, std::lround(at.x * 100), std::lround(at.z * 100)});
    }
    std::ranges::sort(out, {}, &Unit::key);
    return out;
}
// The distance from `p` to the nearest end of its chain's way (a junction or a dead end).
float fromChainEnds(const City& city, const Site& site) {
    const auto& graph = city.graph;
    const auto& span = graph.chainSpans[size_t(graph.chainOf(site.edge).chain)];
    return std::min(distance(site.line, graph.nodes[size_t(span.first)].p),
                    distance(site.line, graph.nodes[size_t(span.last)].p));
}

// hash32, unitOf and the day's key are the Web's to the bit (the fixture the TS test checks too).
void checkPortableHash() {
    for (const auto& row : fixtureHashes)
        require(hash32(row.key) == row.hash, "hash32 is the Web's for every key of the fixture");
    for (const auto& cell : fixtureCells) {
        const std::string key =
            std::string(cell.day) + "|" + std::to_string(cell.i) + "|" + std::to_string(cell.j);
        require(hash32(key) == cell.hash && hash32(key + "|dir") == cell.dir,
                "a cell's key and its |dir draw hash as the Web's");
        require(portableId(key) == cell.id, "a cell's unit has the Web's id");
        require(unitOf(key + "|u") == double(cell.u) / 4294967296. &&
                    unitOf(key + "|v") == double(cell.v) / 4294967296.,
                "unitOf is the Web's hash / 2^32, to the bit");
    }
    require(std::size(fixtureCells) > 0, "the fixture has cells");
    require(formatDate(gridDay) == "2026-10-05", "the day's key is YYYY-MM-DD (portableOrbis.ts dayKey)");
}

// portableOrbis.test.ts placement: the same for a day whatever window of streets is loaded, off the
// carriageway at the left kerb of residential streets, facing a one-way's way all day, and none where they
// must not stand.
void checkPortablePlacement() {
    const auto city = grid();
    const auto sites = planPortable(city, gridDay, {});
    require(!sites.empty(), "a day puts units on the grid");
    require(summary(planPortable(city, gridDay, {})) == summary(sites),
            "the same on every rebuild of the day");
    require(summary(planPortable(grid(), gridDay, {})) == summary(sites), "and on a City built again");
    require(summary(planPortable(city, addDays(gridDay, 1), {})) != summary(sites),
            "another day, other places");

    // Another window (the western 500 m not loaded): every unit of its cells stands where the whole grid's
    // does.
    const auto east = grid(-300);
    int compared = 0;
    for (int d = 1; d <= 30; ++d) {
        const Date day{2026, 10, d};
        const auto all = summary(planPortable(city, day, {}));
        for (const auto& unit : summary(planPortable(east, day, {}))) {
            const auto same = std::ranges::find(all, unit.key, &Unit::key);
            require(same != all.end() && *same == unit,
                    "a cell's unit stands in the same place in any window");
            ++compared;
        }
    }
    require(compared > 10, "the windows share enough units to compare");

    for (const auto& site : sites) {
        const auto& road = city.graph.roads[size_t(site.edge)];
        require(site.kind == Kind::Portable && site.threshold == int(portable::threshold) && site.lanes == 1,
                "a 可搬式 unit: one lane, 15 over");
        require(road.guideClass == 3 && road.width == 5, "on a residential street");
        require(fromChainEnds(city, site) >= float(portable::clear) - 1e-3f,
                "15 m or more from either junction");
        require(site.id < 0, "a negative id, apart from the OSM node ids");
        require(site.origin.starts_with("game:portable/2026-10-05|"), "its cell's key");
        const Point offset = *site.stand - site.line;
        require(std::abs(dot(offset, left(site.travel)) - (road.width * .5f + float(portable::kerbGap))) <
                        1e-3f &&
                    std::abs(dot(offset, site.travel)) < 1e-3f,
                "the tripod stands just beyond the carriageway at the left kerb");
        require(city.roadGap(*site.stand) > 0, "out of every carriageway");
        if (onewayAllDay(road) != 0)
            require(dot(site.travel, road.direction(onewayAllDay(road))) > .999f,
                    "a one-way's unit faces its way");
        // A car that way past it in the lane crosses its line; the other way not.
        const Point a = site.line - site.travel * 4.f, b = site.line + site.travel * 4.f;
        require(crossing(site, a, b) == 0 && !crossing(site, b, a), "it takes the traffic it looks back at");
    }

    // A fixed device's pole or a 予告看板 at each unit's stand (placeUnits' devicePosts, not yet among the
    // street's posts): every unit steps off it, POST_APART_M from its legs, and most find another spot.
    std::vector<Point> feet;
    feet.reserve(sites.size());
    for (const auto& site : sites)
        feet.push_back(*site.stand);
    const auto stepped = planPortable(city, gridDay, {}, feet);
    for (const auto& site : stepped)
        for (const Point foot : feet)
            require(distance(*site.stand, foot) >= tokyo::rules::POST_APART_M + PORTABLE_RADIUS,
                    "a unit keeps off a device's or a sign's foot");
    require(2 * stepped.size() >= sites.size(), "and steps along its street to another spot");

    // 通行止め round the clock: no unit there; for the school run's hours only: as before.
    const auto closedNorth = grid(-800, [&](Road& road) {
        const bool isNorth = std::max(road.a.z, road.b.z) <= project(gridLon, gridLat).z;
        road.closure = 1;
        road.closedAllDay = isNorth;
    });
    int south = 0;
    for (int d = 1; d <= 28; ++d)
        for (const auto& site : planPortable(closedNorth, {2026, 10, d}, {})) {
            const auto& road = closedNorth.graph.roads[size_t(site.edge)];
            require(!road.closedAllDay, "none on a street closed round the clock");
            ++south;
        }
    require(south > 10, "a closure of some hours keeps its units");

    // A one-way of some hours only: built in its hours (one-way, timedOneWay) or out of them (two-way), the
    // units are the same.
    const auto timed = [&](bool inHours) {
        return grid(-800, [&](Road& road) {
            const bool isLocalEastWest = road.guideClass == 3 && isEastWest(road);
            if (!isLocalEastWest)
                return;
            road.forward = inHours ? 0 : 1;
            road.backward = 1;
            road.timedOneWay = inHours;
        });
    };
    require(summary(planPortable(timed(true), gridDay, {})) ==
                summary(planPortable(timed(false), gridDay, {})),
            "a one-way of some hours faces the same way at 8:00 and at 15:00");

    // 国道, wide or fast streets: none, nor on a graph of only those.
    for (const auto& site : sites)
        require(city.graph.roads[size_t(site.edge)].guideClass != 0, "never on the 国道");
    for (const auto& edit : std::vector<std::function<void(Road&)>>{[](Road& r) { r.guideClass = 0; },
                                                                    [](Road& r) { r.width = 13.5f; },
                                                                    [](Road& r) { r.limit = 50; }})
        require(planPortable(grid(-800, edit), gridDay, {}).empty(),
                "none on a graph of 国道, wide or fast roads");
    auto placed = grid();
    placed.orbis = plan(placed, {}, wide);
    require(placed.orbis.portable.empty(), "the devices' plan has no units");
    placeUnits(placed, std::nullopt, {}, Kit{});
    require(placed.orbis.portable.empty() && !placed.orbis.day, "a City with no day has no units");
    placeUnits(placed, gridDay, {}, Kit{});
    require(placed.orbis.day == gridDay && summary(placed.orbis.portable) == summary(sites),
            "with its day, the day's units");
}

// portableOrbis.test.ts density and preferences: about 3 a day on the grid's ~20 whole cells, more by a
// 小学校 and on posted 30 km/h streets.
void checkPortableDensity() {
    const auto city = grid();
    size_t total = 0, most = 0;
    for (int k = 0; k < 365; ++k) {
        const auto count = planPortable(city, addDays({2026, 1, 1}, k), {}).size();
        total += count;
        most = std::max(most, count);
    }
    const double mean = double(total) / 365;
    require(mean > 2.4 && mean < 3.6, "about 3 units a day (~20 whole cells × 0.15)");
    require(most <= 10, "never on every street");

    const Point c = project(gridLon, gridLat);
    const auto posted = grid(-800, [](Road& road) {
        if (road.guideClass == 3 && isEastWest(road))
            road.posted = true;
    });
    const Point school = c + Point{-400, -400};
    const auto bySchool = [&](const Site& site) {
        return distance(site.line, school) < float(portable::schoolRadius);
    };
    int postedEW = 0, plainEW = 0, units = 0, near = 0, without = 0;
    for (int k = 0; k < 300; ++k) {
        const Date day{2027, 1 + k / 28, 1 + k % 28};
        for (const auto& site : planPortable(posted, day, {}))
            postedEW += int(isEastWest(posted.graph.roads[size_t(site.edge)]));
        for (const auto& site : planPortable(city, day, {})) {
            ++units;
            plainEW += int(isEastWest(city.graph.roads[size_t(site.edge)]));
            without += int(bySchool(site));
        }
        for (const auto& site : planPortable(city, day, std::span(&school, 1)))
            near += int(bySchool(site));
    }
    require(double(plainEW) / units < .6, "half the streets run east–west");
    require(double(postedEW) / units > .65, "posted 30 km/h wins them a clear majority");
    require(double(near) > double(without) * 1.5, "cells by a 小学校 get a unit more often");
}

// Residential streets 60 m apart from west to east, each a zigzag of 28 m pieces turning 90° at every node of
// two roads, so that each street is one chain bending round all along it (the saved cities' streets whose
// chain runs on round a bend: knowledge/mac-orbis.md).
City zigzags() {
    const Point c = project(gridLon, gridLat);
    std::vector<Road> roads;
    for (int k = 0; k <= 26; ++k) {
        const float z = -800.f + 60.f * float(k);
        for (int x = -800, n = 0; x < 800; x += 20, ++n) {
            Road road;
            road.a = c + Point{float(x), z + (n % 2 ? 20.f : 0.f)};
            road.b = c + Point{float(x + 20), z + (n % 2 ? 0.f : 20.f)};
            road.width = 5;
            road.limit = 30;
            road.guideClass = 3;
            roads.push_back(road);
        }
    }
    City city;
    city.center = c;
    city.graph.build(roads);
    city.indexRoadSurfaces();
    return city;
}
// A street that bends round: no tripod on the inside of a bend, in the next piece's carriageway or within
// LANE_CLEAR of its lanes, and the unit steps along to a spot clear of both.
void checkPortableBends() {
    const auto city = zigzags();
    size_t units = 0;
    for (int k = 0; k < 120; ++k)
        for (const auto& site : planPortable(city, addDays({2026, 1, 1}, k), {})) {
            ++units;
            const Point stand = *site.stand;
            require(city.roadGap(stand) >= tokyo::rules::LANE_CLEAR,
                    "a tripod keeps LANE_CLEAR off every lane, its own street's round a bend too");
            for (const auto& road : city.graph.roads)
                require(distance(stand, nearest(stand, road.a, road.b)) >=
                            road.width * .5f + float(portable::standClear) - 1e-3f,
                        "and standClear off every piece's carriageway, its own street's next pieces too");
        }
    require(units > 100, "the bending streets still take units");
}

// portableOrbis.test.ts judgement and record: 15 over is photographed (the fixed devices: 30), a 反則行為
// with its 反則金 below 30 over and a 非反則行為 from 30, by the 可搬式 unit, waiting for its notice by post.
void checkPortablePhotographs(const Catalog& catalog) {
    auto city = grid();
    city.orbis.portable = planPortable(city, gridDay, {});
    city.orbis.day = gridDay;
    city.orbis.layout = layout(city, city.orbis, catalog.orbisKit);
    const auto& site = city.orbis.portable.at(0);
    require(site.limit == 30, "a 30 km/h street");
    const Point a = site.line - site.travel * 4.f, b = site.line + site.travel * 4.f;
    require(!photographs(site, a, b, 44) && photographs(site, a, b, 45) == 0 && !photographs(site, b, a, 80),
            "15 km/h over is photographed, 14 not, the other way never");
    city.center = site.line;
    // From 4 m before the line, so the speed there stays in its band (20 m of the throttle held adds 15
    // km/h).
    for (const auto& [kmh, isBlue] : {std::pair{47.f, true}, std::pair{63.f, false}}) {
        Game game(catalog, city);
        driveUp(game, site, 0, kmh, 4);
        run(game, 1.f);
        require(game.orbisWatch.shots == 1 && game.tickets.size() == 1,
                "the unit photographs the run past it");
        const auto& photo = game.tickets.front();
        require(photo.by == Ticket::Detector::OrbisPortable && photo.status == Ticket::Status::Notice,
                "by the 可搬式 unit, waiting for its notice");
        require(game.orbisWatch.last && game.orbisWatch.last->kind == Kind::Portable,
                "the last shot is the unit's");
        const int excess = int(std::floor(game.orbisWatch.last->kmh - float(site.limit)));
        const auto expected = speedTicket(excess, false);
        require(excess >= int(portable::threshold) && (excess < 30) == isBlue, "the run is in its band");
        require(photo.points == expected.points && photo.fine == expected.fine && (photo.fine > 0) == isBlue,
                "below 30 over a 反則金 and its points, from 30 the 非反則行為's 6 points and none");
    }
}

// Where CheckStreets lets a street post stand: off a crossing's head and out of a kerb's 渡り口 (as a post
// that is not a light), and POST_APART_M from every other post (`ownTripods`: the City's own tripods left
// out, for a City built for the day).
bool keepsOffAsPosts(const City& city, Point stand, bool ownTripods) {
    const bool isAtCrossing = city.crossingGap(stand) < tokyo::rules::MOUTH_SIDE_M ||
                              !city.kerbs.clear(stand, tokyo::rules::POST_FOOT_M);
    const bool isByPost = std::ranges::any_of(city.street.posts, [&](const StreetPost& post) {
        const bool isOwn = ownTripods && post.kind == "orbisPortable";
        return !isOwn && distance(post.p, stand) < tokyo::rules::POST_APART_M;
    });
    return !isAtCrossing && !isByPost;
}
// A real City round 東京駅 built for a day (the bundled data, no survey): units stand, each off every
// carriageway and junction box and out of every building (a wall test would find the tripod's own walls now),
// its key the day's; the same City for no day has none, and its other posts are where they were.
void checkRealPortable(const Catalog& catalog) {
    const Point at = catalog.starts.front().p;
    const City city(catalog, at, Survey{}, 780, 1, gridDay);
    const auto& units = city.orbis.portable;
    require(!units.empty() && city.orbis.day == gridDay, "a day puts units round 東京駅");
    for (const auto& unit : units) {
        const Point stand = *unit.stand;
        const float foot = city.surfaceHeight(stand);
        require(city.roadGap(stand) > 0 && city.junctionGap(stand) >= 0,
                "off every carriageway and junction");
        require(!city.inBuilding(stand, foot), "out of every building");
        require(dot(stand - unit.line, left(unit.travel)) > 0, "at the left kerb of the way it takes");
        require(unit.origin.starts_with("game:portable/2026-10-05|"), "of the day's cells");
        require(keepsOffAsPosts(city, stand, true), "where a street post may stand (CheckStreets)");
    }
    const City none(catalog, at, Survey{}, 780, 1);
    require(none.orbis.portable.empty() && !none.orbis.day, "no day, no units");
    const auto isTripod = [](const StreetPost& p) { return p.kind == "orbisPortable"; };
    std::vector<StreetPost> others;
    std::ranges::copy_if(city.street.posts, std::back_inserter(others), std::not_fn(isTripod));
    const bool isSame = others.size() == none.street.posts.size() &&
                        std::equal(others.begin(), others.end(), none.street.posts.begin(),
                                   [](const StreetPost& a, const StreetPost& b) {
                                       return a.kind == b.kind && distance(a.p, b.p) < 1e-4f;
                                   });
    require(isSame, "the units move no other post");

    // 20 days round each of the nine starts: no tripod at a crossing's head, in a kerb's 渡り口 or against a
    // post or a 電柱, which the street audit allows no post (the bundled data's crossings put some there
    // without the guards), nor on a street closed round the clock.
    int stood = 0;
    for (const auto& start : catalog.starts | std::views::take(9)) {
        const City plain(catalog, start.p, Survey{}, 780, 1);
        for (int d = 1; d <= 20; ++d)
            for (const auto& unit : planPortable(plain, {2026, 10, d}, catalog.schools)) {
                require(keepsOffAsPosts(plain, *unit.stand, false),
                        "every day's tripod keeps off crossings, 渡り口 and posts");
                require(!plain.graph.roads[size_t(unit.edge)].closedAllDay,
                        "and off the streets closed round the clock");
                ++stood;
            }
    }
    require(stood > 1000, "the nine starts' 20 days stand enough units to check");

    // Cities built for a day round each fixed device at grade (a day each): the tripods keep off the
    // devices' poles and the 予告看板 too, which stand only after them (install).
    int devices = 0, near = 0, k = 0;
    for (const auto& entry : catalog.orbis) {
        if (entry.elevated)
            continue;
        const City round(catalog, entry.p, Survey{}, 780, 1, addDays({2026, 10, 1}, k++));
        devices += int(round.orbis.fixed.size());
        for (const auto& unit : round.orbis.portable) {
            require(keepsOffAsPosts(round, *unit.stand, true), "and so do the tripods of a device's City");
            ++near;
        }
    }
    require(devices > 10 && near > 100, "the devices' Cities have devices and units");
}

// The flags City.cpp derives from the bundled data for the units (Road::zoned from a 区域, closedAllDay from
// a 通行止め of every hour, timedOneWay from a one-way row of some hours), on the nine starts' Cities built
// at 8:00 and at 15:00 of a Monday: each found somewhere, and on a street both hours draw alike the same at
// both, as is the one-way round the clock a unit faces; so the day's units stand where they stood but on the
// few streets that only the hour's rows make (knowledge/mac-orbis.md).
void checkRealDerivation(const Catalog& catalog) {
    using Ends = std::tuple<long, long, long, long>;
    const auto ends = [](const Road& r) {
        return Ends{std::lround(r.a.x * 100), std::lround(r.a.z * 100), std::lround(r.b.x * 100),
                    std::lround(r.b.z * 100)};
    };
    int zoned = 0, closed = 0, timed = 0, compared = 0, units = 0, moved = 0;
    for (const auto& start : catalog.starts | std::views::take(9)) {
        const City morning(catalog, start.p, Survey{}, 480, 1), afternoon(catalog, start.p, Survey{}, 900, 1);
        std::map<Ends, const Road*> later;
        for (const auto& road : afternoon.graph.roads) {
            later[ends(road)] = &road;
            timed += int(road.timedOneWay);
            if (road.timedOneWay)
                require((road.forward == 0) != (road.backward == 0) && onewayAllDay(road) == 0,
                        "a one-way of some hours is one-way now, and no one-way round the clock");
        }
        for (const auto& road : morning.graph.roads) {
            zoned += int(road.zoned);
            closed += int(road.closedAllDay);
            const auto same = later.find(ends(road));
            if (same == later.end())
                continue;
            const Road& other = *same->second;
            require(road.zoned == other.zoned && road.closedAllDay == other.closedAllDay &&
                        onewayAllDay(road) == onewayAllDay(other),
                    "a street both hours draw keeps its zone, its all-day closure and its all-day one-way");
            ++compared;
        }
        for (int d = 1; d <= 20; ++d) {
            const Date day{2026, 10, d};
            const auto early = summary(planPortable(morning, day, catalog.schools));
            const auto late = summary(planPortable(afternoon, day, catalog.schools));
            for (const auto& unit : early) {
                const auto there = std::ranges::find(late, unit.key, &Unit::key);
                moved += int(there == late.end() || !(*there == unit));
                ++units;
            }
        }
    }
    require(zoned > 0 && closed > 0 && timed > 0,
            "the bundled data has 区域 limits, all-day closures and one-ways of some hours");
    require(compared > 100000, "most streets are drawn at both hours");
    require(units > 1000 && moved * 100 <= units,
            "at most 1 unit in 100 stands elsewhere at 15:00 than at 8:00 (5 in 2913 when written)");
}

// The units laid out and stood beside a fixed device (the 国道's pole device, so the indices of Strobe and
// Post run past Plan::fixed): the tripod on the street, its window found through Plan::site and lit by its
// flash alone, its glow drawn on the HUD, its post among the street's after the fixed one's and walled
// (src/world/orbis.ts colliders).
void checkPortableStood(const Catalog& catalog, const Assets& assets) {
    auto city = grid();
    Entry pole;
    pole.id = 7;
    pole.p = project(gridLon, gridLat) + Point{0, 250};
    pole.travel = bearingTravel(180);
    city.orbis.fixed = sitesOf(city, pole);
    city.orbis.portable = planPortable(city, gridDay, {});
    city.orbis.day = gridDay;
    install(city, catalog.orbisKit);
    require(city.orbis.fixed.size() == 1 && city.orbis.fixed[0].kind == Kind::Pole, "the 国道's pole device");
    const auto& out = city.orbis.layout;
    const auto units = std::ranges::count(out.pieces, Part::Portable, &Piece::part);
    require(units > 0 && size_t(units) == city.orbis.portable.size(), "a tripod a unit");
    require(std::ranges::count_if(out.strobes, [](const Strobe& s) { return s.portable; }) == units,
            "a strobe window a unit");
    for (const auto& strobe : out.strobes) {
        const auto* site = city.orbis.site(strobe.site);
        require(site && strobe.portable == (site->kind == Kind::Portable),
                "a window finds its device through Plan::site, the units' past the fixed one");
    }
    const auto tripods =
        std::ranges::count(city.street.posts, std::string("orbisPortable"), &StreetPost::kind);
    require(tripods == units, "each tripod among the street posts as orbisPortable");
    const auto firstTripod =
        std::ranges::find(city.street.posts, std::string("orbisPortable"), &StreetPost::kind);
    const auto lastPole = std::ranges::find(city.street.posts, std::string("orbisPole"), &StreetPost::kind);
    require(lastPole < firstTripod,
            "the tripods after the fixed device's post, so the day moves no other post");
    for (const auto& post : out.posts) {
        const auto* site = post.site ? city.orbis.site(*post.site) : nullptr;
        const bool isUnit = site && site->kind == Kind::Portable;
        if (!isUnit)
            continue;
        require(std::abs(post.top - post.foot - PORTABLE_HEIGHT) < 1e-4f && post.radius == PORTABLE_RADIUS,
                "the tripod's collider is the Web's 1.7 m by 0.3 m");
        require(city.blocked(post.p, post.foot + 1, post.radius + .05f), "the tripod is solid");
    }

    // The scene lights the unit's window alone when the unit flashes, found by its id.
    const auto& unit = city.orbis.portable.front();
    const Scene scene(city, catalog, assets.textures, Scene::Usage::Inspect);
    const auto drawnUnits =
        std::ranges::count(scene.props, std::string(modelName(Part::Portable)), &Placement::model);
    require(drawnUnits == units, "a prop for every tripod");
    Frame frame;
    frame.camera.eye = xyz(*unit.stand, 2);
    frame.flashes = {{unit.id, 0, FLASH_WHITE * .5f}};
    Instances lit;
    objectsFor(lit, scene, city, frame, assets.textures);
    const auto emitted = [](float tint) { return tint * tint * LIGHT_EMISSION; };
    const auto whites = [&](const char* model) {
        return std::ranges::count_if(lit[model], [&](const auto& window) {
            return std::abs(emitted(window.tint.y) - 1) < 1e-4f &&
                   std::abs(emitted(window.tint.z) - 1) < 1e-4f;
        });
    };
    require(whites(portableLensModel) == 1 && whites(lensModel) == 0,
            "the unit's flash lights its window white, and no fixed device's");

    // A photo by the unit draws its glow on the HUD.
    Game game(catalog, city);
    driveUp(game, unit, 0, float(unit.limit) + float(portable::threshold) + 5, 4);
    run(game, .5f);
    require(game.orbisWatch.shots == 1, "the unit photographs the run past it");
    LogCapture logs;
    Overlay ui;
    ui.draw(game, 1920, 1080);
    const auto drawn = logs.rows("orbis_flash_drawn");
    require(drawn.size() == 1 && drawn[0].at("glows") == 1, "the HUD draws the unit's glow");
}

} // namespace

// A 予告看板 under a viaduct (install): no walls when its top reaches the deck's underside, which a car on
// the deck would stop on (deckOverhead.ts); walls when the deck passes above its top.
void checkDeckWalls(const Kit& kit) {
    const auto under = [&](float deckHeight) {
        Road deck;
        deck.a = {100, -60};
        deck.b = {100, 60};
        deck.width = 10;
        deck.forward = deck.backward = 2;
        deck.deck = deck.bridge = true;
        deck.y0 = deck.y1 = deckHeight;
        deck.girder = 1;
        auto city = street(2, false, {deck});
        const Point foot{100, -(7 + SIGN_OUT)};
        city.orbis.warnings.push_back({foot, {1, 0}, 0, 200, 7, true});
        install(city, kit);
        return city.blocked(foot, 1, SIGN_RADIUS + .05f);
    };
    require(!under(SIGN_HEIGHT - .5f), "a sign reaching the deck's underside gets no walls");
    require(under(SIGN_HEIGHT + 3), "a sign under a high deck is walled");
}

void checkOrbisModels(const Catalog& catalog, const Assets& assets) {
    checkLayout(catalog.orbisKit);
    checkDeckWalls(catalog.orbisKit);
    checkModels(assets);
    checkStood(catalog, assets);
    checkPortableStood(catalog, assets);
}

void checkOrbis(const Catalog& catalog) {
    checkPlacement();
    checkGuards();
    checkDetection();
    checkClearSpot();
    checkWarnings();
    checkSignFeet();
    checkParse();
    checkData(catalog);
    checkRealCities(catalog);
    checkFeetEverywhere(catalog);
    checkPhotographs(catalog);
    checkNotices(catalog);
    checkRealPhotographs(catalog);
    checkPortableHash();
    checkPortablePlacement();
    checkPortableDensity();
    checkPortableBends();
    checkPortablePhotographs(catalog);
    checkRealPortable(catalog);
    checkRealDerivation(catalog);
}
