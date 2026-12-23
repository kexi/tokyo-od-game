#include "Orbis.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "LogCapture.hpp"
#include "OrbisRules.hpp"
#include <algorithm>
#include <cmath>
#include <optional>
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
Sign signAt(float east, float south, double bearing, float before) {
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
            return std::any_of(entry.signs.begin(), entry.signs.end(),
                               [&](const Sign& s) { return dot(s.deviceTravel, travel) > SIGN_FOR_COS; });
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
} // namespace

void checkOrbis(const Catalog& catalog) {
    checkPlacement();
    checkGuards();
    checkDetection();
    checkClearSpot();
    checkWarnings();
    checkParse();
    checkData(catalog);
    checkRealCities(catalog);
}
