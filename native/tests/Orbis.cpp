#include "Orbis.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Geometry.hpp"
#include "LogCapture.hpp"
#include "OrbisRules.hpp"
#include "StreetRules.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>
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
        require(assets.models.contains(name) && !assets.models.at(name).empty(), "every part of orbis.glb");
    }
    const auto& lens = assets.models.at(lensModel);
    require(!lens.empty() && std::all_of(lens.vertices.begin(), lens.vertices.end(),
                                         [](const Vertex& v) { return v.kind == Light; }),
            "the strobe window is a light");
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
}
