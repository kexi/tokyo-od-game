#include "Orbis.hpp"
#include "City.hpp"
#include "Data.hpp"
#include "OrbisRules.hpp"
#include "StreetRules.hpp"
#include "UtilityPoles.hpp"
#include <chrono>
#include <cmath>

namespace tokyo::orbis {
namespace {
using namespace rules;

struct Hit {
    int edge = -1;
    Point q;
};
// The road a point belongs to (orbis.ts matchRoad): the nearest of its class within `radius` that runs along
// `bearing` (either way) when one is given. Two guards of the Mac's own: a road in a tunnel is left out (a
// device of the street above must not be put on the bore under it; whether the Web's graph ever offers one is
// unchecked), and with a bearing the road must have lanes that way (native counts lanes per way and a one-way
// piece has none back; the Web's segment has one count for both ways).
std::optional<Hit> matchRoad(const Graph& graph, Point p, float radius, bool expressway,
                             std::optional<Point> bearing) {
    std::optional<Hit> best;
    float bestGap = radius;
    graph.edges.visit(p, radius, [&](int i) {
        const auto& road = graph.roads[size_t(i)];
        const bool isOtherClass = road.deck != expressway || road.tunnel;
        if (isOtherClass)
            return;
        const auto q = nearest(p, road.a, road.b);
        const float gap = distance(p, q);
        if (gap >= bestGap)
            return;
        if (bearing) {
            const float along = dot(road.direction(), *bearing);
            const bool isAligned = std::abs(along) >= ALIGNED_COS;
            if (!isAligned || road.lanes(along >= 0 ? 1 : -1) == 0)
                return;
        }
        bestGap = gap;
        best = Hit{i, q};
    });
    return best;
}
// A street at grade (roadClass.ts usesGroundSurface): what a kerb pole must keep out of. Why not every road
// of layer 0: a street bridge or a raised street passes over the pavement it would stand on.
bool groundStreet(const Road& road) {
    return !road.deck && !road.underpass && !road.bridge && !road.tunnel && road.elevation == 0;
}
// How far along its chain (the Web's Segment: the street from junction to junction) a point of `edge` lies.
float chainAlong(const Graph& graph, int edge, Point q) {
    const auto& road = graph.roads[size_t(edge)];
    const auto link = graph.chainOf(edge);
    const float into = distance(road.a, q);
    return link.start + (link.sign > 0 ? into : road.length() - into);
}
struct OnRoad {
    int edge = -1;
    Point p;
};
// The road and point `s` metres along `chain` its way (the Web's graph.sample of a segment).
OnRoad chainPoint(const Graph& graph, int chain, float s) {
    const auto& span = graph.chainSpans[size_t(chain)];
    for (const int id : span.roads) {
        const auto link = graph.chainOf(id);
        const auto& road = graph.roads[size_t(id)];
        const bool isLast = id == span.roads.back();
        if (s > link.start + road.length() && !isLast)
            continue;
        const float into = clamp(s - link.start, 0.f, road.length());
        return {id, road.start(link.sign) + road.direction(link.sign) * into};
    }
    return {};
}
// Whether `p` is on the carriageway (half its width + CLEAR_MARGIN) of a street at grade off `chain`
// (roads.ts carriagewaysAt with `except`).
bool onOtherCarriageway(const Graph& graph, Point p, int chain) {
    bool found = false;
    constexpr float reach = 40;
    graph.edges.visit(p, reach, [&](int i) {
        const auto& road = graph.roads[size_t(i)];
        const bool isOwn = graph.chainOf(i).chain == chain;
        if (found || isOwn || !groundStreet(road))
            return;
        found = distance(p, nearest(p, road.a, road.b)) < road.width * .5f + CLEAR_MARGIN;
    });
    return found;
}
// The along-distance nearest `s` where the kerb pole is out of every other carriageway (orbis.ts clearSpot):
// devices mapped at a junction move off it, CLEAR_STEPS either way; `s` itself when none is clear. Native
// also skips a piece with no lanes the way `way` goes (the Web's segment has its count both ways).
float clearSpot(const Graph& graph, int chain, float s, int way) {
    const float length = graph.chainSpans[size_t(chain)].length;
    for (const float step : CLEAR_STEPS) {
        const float d = s + step;
        if (d < 1 || d > length - 1)
            continue;
        const auto at = chainPoint(graph, chain, d);
        const auto& road = graph.roads[size_t(at.edge)];
        const int sign = way * graph.chainOf(at.edge).sign;
        if (road.lanes(sign) == 0)
            continue;
        const Point pole = at.p + left(road.direction(sign)) * (road.width * .5f + POLE_OUT);
        if (!onOtherCarriageway(graph, pole, chain))
            return d;
    }
    return s;
}
bool isOneway(const Road& road) {
    return (road.forward == 0) != (road.backward == 0);
}
float heightAt(const City& city, const Road& road, Point p) {
    return road.deck ? road.height(p) : city.surfaceHeight(p);
}
// roadClass.ts hasRoadside: a street on the ground carries street furniture; the expressway's comes with its
// deck.
bool hasRoadside(const Road& road) {
    return !road.deck && road.layer() == 0;
}
// The 予告看板 `warning` of the way `way` along `chain`, moved along it to the nearest of CLEAR_STEPS (the
// steps clearSpot moves a device by) where its foot, out of that piece's carriageway by SIGN_OUT, keeps
// LANE_CLEAR off every lane at grade (the street audit's test, Automation.cpp auditStreet); none when no step
// is clear. Why the Mac moves a sign the Web stands as it is (kerbSide): the bundled graph has streets drawn
// over each other (a 6 m road along 国道131号 at 大森東, its lanes over the trunk's kerb), and a sign
// standing in their lanes is a wall a car drives into. Why along and not further out: further out is across
// the other street, where no one driving the device's road reads it; a few metres along, the overlap ends.
std::optional<Warning> clearSignSpot(const City& city, int chain, float s, int way, const Warning& warning) {
    const auto& graph = city.graph;
    const float length = graph.chainSpans[size_t(chain)].length;
    for (const float step : CLEAR_STEPS) {
        const float d = s + step;
        if (d < 1 || d > length - 1)
            continue;
        const auto at = chainPoint(graph, chain, d);
        const auto& road = graph.roads[size_t(at.edge)];
        const int sign = way * graph.chainOf(at.edge).sign;
        if (road.lanes(sign) == 0 || !hasRoadside(road))
            continue;
        const Point travel = road.direction(sign);
        const Point p = at.p + left(travel) * (road.width * .5f + SIGN_OUT);
        if (city.roadGap(p) < tokyo::rules::LANE_CLEAR)
            continue;
        auto moved = warning;
        moved.p = p;
        moved.travel = travel;
        moved.y = heightAt(city, road, p);
        return moved;
    }
    return std::nullopt;
}
Site siteAt(const City& city, const Entry& entry, int chain, float s, int way) {
    const auto& graph = city.graph;
    const auto at = chainPoint(graph, chain, s);
    const auto& road = graph.roads[size_t(at.edge)];
    const int sign = way * graph.chainOf(at.edge).sign;
    Site site;
    site.id = entry.id;
    site.edge = at.edge;
    site.sign = sign;
    site.along = distance(road.start(sign), at.p);
    site.line = at.p;
    site.travel = road.direction(sign);
    site.lanes = road.lanes(sign);
    site.kind = float(site.lanes) >= GANTRY_LANES ? Kind::Gantry : Kind::Pole;
    site.layer = road.layer();
    site.limit = road.limit;
    site.threshold = int(entry.expressway ? SPEED_OVER_EXPRESSWAY : SPEED_OVER);
    site.kerb = road.width * .5f;
    site.laneEdge = road.laneSpan() * .5f;
    site.laneWidth = road.laneWidth(sign);
    site.y = heightAt(city, road, at.p);
    site.expressway = entry.expressway;
    site.oneway = isOneway(road);
    site.origin = entry.origin;
    return site;
}
bool hasClass(const string& road) {
    return std::any_of(std::begin(EXPRESSWAY_CLASSES), std::end(EXPRESSWAY_CLASSES),
                       [&](const char* name) { return road == name; });
}
bool isNumber(const Json& row, const char* key) {
    const auto it = row.find(key);
    return it != row.end() && it->is_number();
}
} // namespace

Point bearingTravel(double degrees) {
    return {float(std::sin(degrees * rad)), float(-std::cos(degrees * rad))};
}
double bearingOf(Point travel) {
    return std::fmod(540. - yawOf(travel) / rad, 360.);
}
const char* kindName(Kind kind) {
    switch (kind) {
    case Kind::Gantry:
        return "gantry";
    case Kind::Pole:
        return "pole";
    case Kind::Portable:
        return "portable";
    }
    return "pole";
}

vector<Entry> parse(const Json& orbis) {
    vector<Entry> entries;
    if (!orbis.is_array())
        return entries;
    for (const auto& row : orbis) {
        const bool isEntry = row.is_object() && isNumber(row, "lon") && isNumber(row, "lat") &&
                             row.contains("signs") && row.at("signs").is_array();
        if (!isEntry)
            continue;
        Entry entry;
        entry.id = isNumber(row, "id") ? row.at("id").get<std::int64_t>() : 0;
        entry.lon = row.at("lon").get<double>();
        entry.lat = row.at("lat").get<double>();
        entry.p = project(entry.lon, entry.lat);
        if (isNumber(row, "bearing"))
            entry.travel = bearingTravel(row.at("bearing").get<double>());
        entry.road = row.value("road", "");
        entry.expressway = hasClass(entry.road);
        entry.elevated = row.value("elevated", false);
        entry.name = row.value("name", "");
        entry.origin = row.value("origin", "");
        for (const auto& sign : row.at("signs")) {
            const bool isPoint =
                sign.is_array() && sign.size() >= 5 &&
                std::all_of(sign.begin(), sign.begin() + 5, [](const Json& v) { return v.is_number(); });
            if (!isPoint)
                continue;
            entry.signs.push_back({project(sign[0].get<double>(), sign[1].get<double>()),
                                   bearingTravel(sign[2].get<double>()), sign[3].get<float>(),
                                   bearingTravel(sign[4].get<double>())});
        }
        entries.push_back(std::move(entry));
    }
    return entries;
}

vector<Site> planSites(const City& city, std::span<const Entry> entries, float reach) {
    const auto& graph = city.graph;
    vector<Site> sites;
    for (const auto& entry : entries) {
        const bool isOut = entry.elevated || distance(entry.p, city.center) > reach;
        if (isOut)
            continue;
        const auto hit = matchRoad(graph, entry.p, MATCH, entry.expressway, entry.travel);
        if (!hit)
            continue;
        const auto& road = graph.roads[size_t(hit->edge)];
        // OSM's direction when known, else a one-way's, else the side of the road it stands at (left-hand
        // traffic passes the kerb it stands by), else both.
        vector<int> signs;
        const float side = dot(entry.p - hit->q, left(road.direction()));
        if (entry.travel)
            signs = {dot(road.direction(), *entry.travel) >= 0 ? 1 : -1};
        else if (isOneway(road))
            signs = {road.forward > 0 ? 1 : -1};
        else if (std::abs(side) >= SIDE_LATERAL)
            signs = {side > 0 ? 1 : -1};
        else
            signs = {1, -1};
        const auto link = graph.chainOf(hit->edge);
        const float s = chainAlong(graph, hit->edge, hit->q);
        for (const int sign : signs) {
            const int way = sign * link.sign;
            sites.push_back(siteAt(city, entry, link.chain, clearSpot(graph, link.chain, s, way), way));
        }
    }
    return sites;
}

vector<Warning> planWarnings(const City& city, std::span<const Entry> entries, std::span<const Site> sites,
                             float reach, SignFeet* feet) {
    const auto& graph = city.graph;
    vector<Warning> warnings;
    SignFeet counts;
    for (const auto& entry : entries) {
        if (entry.elevated)
            continue;
        vector<const Site*> own;
        for (const auto& site : sites)
            if (site.id == entry.id)
                own.push_back(&site);
        const bool isUnmatched = distance(entry.p, city.center) <= reach && own.empty();
        if (isUnmatched)
            continue;
        for (const auto& sign : entry.signs) {
            // With the device placed, only the points for the directions it was given.
            const bool isFor = own.empty() || std::any_of(own.begin(), own.end(), [&](const Site* site) {
                                   return dot(sign.deviceTravel, site->travel) > SIGN_FOR_COS;
                               });
            if (!isFor || distance(sign.p, city.center) > reach)
                continue;
            const auto hit = matchRoad(graph, sign.p, SIGN_MATCH, entry.expressway, sign.travel);
            if (!hit)
                continue;
            const auto& road = graph.roads[size_t(hit->edge)];
            const int roadSign = dot(road.direction(), sign.travel) >= 0 ? 1 : -1;
            const Point travel = road.direction(roadSign);
            const Point p = hit->q + left(travel) * (road.width * .5f + SIGN_OUT);
            const Warning warning{p,           travel,   heightAt(city, road, p),
                                  sign.before, entry.id, hasRoadside(road)};
            const bool isClear = !warning.roadside || city.roadGap(p) >= tokyo::rules::LANE_CLEAR;
            if (isClear) {
                warnings.push_back(warning);
                continue;
            }
            const auto link = graph.chainOf(hit->edge);
            const auto moved = clearSignSpot(city, link.chain, chainAlong(graph, hit->edge, hit->q),
                                             roadSign * link.sign, warning);
            if (!moved) {
                ++counts.dropped;
                continue;
            }
            ++counts.moved;
            warnings.push_back(*moved);
        }
    }
    if (feet)
        *feet = counts;
    return warnings;
}

Plan plan(const City& city, std::span<const Entry> entries, float reach) {
    const auto began = std::chrono::steady_clock::now();
    Plan out;
    out.fixed = planSites(city, entries, reach);
    out.warnings = planWarnings(city, entries, out.fixed, reach, &out.signFeet);
    for (const auto& entry : entries) {
        if (distance(entry.p, city.center) > reach)
            continue;
        const bool isPlaced = std::any_of(out.fixed.begin(), out.fixed.end(),
                                          [&](const Site& site) { return site.id == entry.id; });
        out.elevated += int(entry.elevated);
        out.unmatched += int(!entry.elevated && !isPlaced);
    }
    auto placed = Json::array();
    for (const auto& site : out.fixed)
        placed.push_back({{"siteId", site.id},
                          {"kind", kindName(site.kind)},
                          {"lanes", site.lanes},
                          {"limitKmh", site.limit}});
    const auto spent = std::chrono::steady_clock::now() - began;
    log("orbis_placed",
        {{"sites", std::move(placed)},
         {"signs", out.warnings.size()},
         {"portable", Json::array()},
         {"orbisSkipped", {{"elevated", out.elevated}, {"unmatched", out.unmatched}}},
         {"signFeet", {{"moved", out.signFeet.moved}, {"dropped", out.signFeet.dropped}}},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
    return out;
}

Kit readKit(const Json& extras) {
    Kit kit;
    kit.beamY = extras.at("beamY").get<float>();
    kit.deckTop = extras.at("deckTop").get<float>();
    kit.postSpacing = extras.at("postSpacing").get<float>();
    const auto& unit = extras.at("poleUnit");
    for (size_t i = 0; i < kit.poleUnit.size(); ++i)
        kit.poleUnit[i] = unit.at(i).get<float>();
    // A zero spacing would never end the walkway's posts.
    if (kit.postSpacing <= 0)
        throw std::runtime_error("orbis.glb's postSpacing must be positive");
    return kit;
}
const char* modelName(Part part) {
    switch (part) {
    case Part::Pole:
        return "OrbisPole";
    case Part::Beam:
        return "OrbisBeam";
    case Part::Post:
        return "OrbisPost";
    case Part::Unit:
        return "OrbisUnit";
    case Part::PolePost:
        return "OrbisPolePost";
    case Part::Sign:
        return "OrbisSign";
    }
    return "OrbisPole";
}
float beamLength(const Site& site) {
    const float far = site.laneEdge - float(site.lanes) * site.laneWidth - BEAM_PAST;
    return site.kerb + POLE_OUT - far;
}
float laneCentre(const Site& site, int lane) {
    return site.laneEdge - (float(lane) + .5f) * site.laneWidth;
}

Layout layout(const City& city, const Plan& plan, const Kit& kit) {
    Layout out;
    for (size_t index = 0; index < plan.fixed.size(); ++index) {
        const auto& site = plan.fixed[index];
        const auto& road = city.graph.roads.at(size_t(site.edge));
        const bool roadside = hasRoadside(road);
        const Point toLeft = left(site.travel);
        const auto piece = [&](Part part, Point p, float y, Point travel, float length = 1) {
            out.pieces.push_back({part, p, travel, y, length});
        };
        const auto post = [&](Point p, Point travel, float foot, float height, float radius) {
            out.posts.push_back({p, travel, foot, foot + height, radius, index, false, roadside});
        };
        const auto unit = [&](Point p, float y, int lane) {
            piece(Part::Unit, p, y, site.travel);
            // The unit's frame (Piece): +X right of travel, +Y up, +Z back at the traffic.
            const auto [lx, ly, lz] = kit.lensCentre;
            const float forward = lz + GLOW_FORWARD;
            const Point glow = p - left(site.travel) * lx - site.travel * forward;
            out.strobes.push_back({p, site.travel, y, index, lane, glow, y + ly});
        };
        const bool isGantry = site.kind == Kind::Gantry;
        if (!isGantry) {
            const Point base = site.line + toLeft * (site.kerb + POLE_POST_OUT);
            const float foot = heightAt(city, road, base);
            piece(Part::PolePost, base, foot, site.travel);
            post(base, site.travel, foot, POLE_POST_HEIGHT, POLE_POST_RADIUS);
            const auto [ux, uy, uz] = kit.poleUnit;
            unit(base - toLeft * ux - site.travel * uz, foot + uy, 0);
            continue;
        }
        const Point base = site.line + toLeft * (site.kerb + POLE_OUT);
        const float foot = heightAt(city, road, base);
        piece(Part::Pole, base, foot, site.travel);
        post(base, site.travel, foot, GANTRY_HEIGHT, GANTRY_RADIUS);
        const float length = beamLength(site), beamY = foot + kit.beamY;
        piece(Part::Beam, base, beamY, site.travel, length);
        // Counted in whole posts. Why not the Web's x += postSpacing: a float loop counter drifts (and
        // clang-tidy refuses it); x = POST_INSET + k × spacing is the same posts.
        for (int k = 0;; ++k) {
            const float x = POST_INSET + float(k) * kit.postSpacing;
            if (x >= length - POST_INSET)
                break;
            piece(Part::Post, base - toLeft * x, beamY, site.travel);
        }
        piece(Part::Post, base - toLeft * (length - POST_END), beamY, site.travel);
        // On a two-way road the far side is the oncoming traffic: the second pole stands only across a
        // one-way carriageway.
        const bool isPortal = site.oneway && length > PORTAL_SPAN;
        if (isPortal) {
            const Point far = site.line - toLeft * (site.kerb + POLE_OUT);
            piece(Part::Pole, far, foot, -site.travel);
            post(far, -site.travel, foot, GANTRY_HEIGHT, GANTRY_RADIUS);
        }
        for (int lane = 0; lane < site.lanes; ++lane)
            unit(site.line + toLeft * laneCentre(site, lane), beamY + kit.deckTop, lane);
    }
    for (const auto& sign : plan.warnings) {
        out.pieces.push_back({Part::Sign, sign.p, sign.travel, sign.y, 1});
        out.posts.push_back({sign.p, sign.travel, sign.y, sign.y + SIGN_HEIGHT, SIGN_RADIUS, std::nullopt,
                             true, sign.roadside});
    }
    return out;
}

void install(City& city, const Kit& kit) {
    const auto began = std::chrono::steady_clock::now();
    auto& plan = city.orbis;
    plan.layout = layout(city, plan, kit);
    auto& street = city.street;
    int reserved = 0, walled = 0, inLanes = 0;
    for (const auto& post : plan.layout.posts) {
        // A device's pole the lanes of another street reach (the signs keep off them, planWarnings): no wall,
        // which a car on that street would drive into. Why not move it as a sign: the beam and the camera
        // line hang off it. None of the bundled devices' poles does (drive-tests); the count tells if one
        // does.
        const bool isInLanes = post.roadside && city.roadGap(post.p) < tokyo::rules::LANE_CLEAR;
        inLanes += int(isInLanes);
        if (post.roadside) {
            street.feet.add(int(street.posts.size()), post.p, post.p);
            street.posts.push_back(
                {post.p, -post.travel, post.foot, post.top, post.sign ? "orbisSign" : "orbisPole"});
            ++reserved;
        }
        // The Web leaves out the collider of a pole reaching an expressway deck over it (deckOverhead.ts): a
        // car on the deck would stop on its top. Not the same test: the Web asks for the decks' surfaces
        // within their carriageway + MAX_MARGIN (1.5 m) above foot − 0.5, so a device's pole on its own deck
        // loses its collider too; City::ceiling is the underside of a viaduct (parapet included, no margin),
        // a rail span or a roof strictly above the foot, so a pole on its deck keeps its walls and one under
        // a railway girder or an overhanging roof loses them (a car on the street there drives through it).
        // Why not port deckOverhead.ts: a pole on its deck with no walls is one a car on that deck drives
        // through, and none of the bundled devices stands under a girder or a roof (drive-tests).
        const float roof = city.ceiling(post.p);
        const bool isIntoDeck = roof > post.foot && roof < post.top;
        if (isIntoDeck || isInLanes)
            continue;
        // An octagon whose sides touch the post, sunk as deep as the 電柱's: the walls stop every car and
        // walker (Collision.cpp). Why not a round obstacle as the Web's cylinder: the City has walls only.
        const float corner = post.radius / std::cos(pi / 8);
        for (int k = 0; k < 8; ++k) {
            const Point a = post.p + heading(pi / 8 + float(k) * pi / 4) * corner;
            const Point b = post.p + heading(pi / 8 + float(k + 1) * pi / 4) * corner;
            city.addWall(a, b, post.foot - poles::SUNK, post.top, Struck::Post);
        }
        ++walled;
    }
    const auto spent = std::chrono::steady_clock::now() - began;
    log("orbis_stood",
        {{"pieces", plan.layout.pieces.size()},
         {"strobes", plan.layout.strobes.size()},
         {"orbisPosts", {{"reserved", reserved}, {"walled", walled}, {"inLanes", inLanes}}},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
}

std::optional<int> crossing(const Site& site, Point prev, Point cur) {
    const float before = dot(prev - site.line, site.travel), after = dot(cur - site.line, site.travel);
    const bool isCrossing = before < 0 && after >= 0;
    if (!isCrossing)
        return std::nullopt;
    const Point move = cur - prev;
    const float metres = length(move);
    // A respawn or warp is not a drive past; and the car must be heading along the lanes.
    const bool isHeadingAlong =
        metres < JUMP && dot(move, site.travel) / metres >= std::cos(HEADING_DEG * rad);
    if (!isHeadingAlong)
        return std::nullopt;
    const Point q = prev + move * (-before / (after - before)) - site.line;
    const float fromKerb = site.laneEdge - dot(q, left(site.travel));
    const bool isCovered =
        fromKerb >= -COVER_KERB && fromKerb <= float(site.lanes) * site.laneWidth + COVER_FAR;
    if (!isCovered)
        return std::nullopt;
    return std::clamp(int(std::floor(fromKerb / site.laneWidth)), 0, site.lanes - 1);
}

std::optional<int> photographs(const Site& site, Point prev, Point cur, float kmh) {
    const bool isOver = kmh - float(site.limit) >= float(site.threshold);
    if (!isOver)
        return std::nullopt;
    return crossing(site, prev, cur);
}
Linear linear(unsigned colour) {
    const auto channel = [&](int shift) { return std::pow(float((colour >> shift) & 0xff) / 255.f, 2.2f); };
    return {channel(16), channel(8), channel(0)};
}
Linear strobeColour(float t) {
    const bool isWhite = t < FLASH_WHITE;
    if (isWhite)
        return linear(LENS_WHITE);
    const bool isOver = t >= 1;
    if (isOver)
        return linear(LENS_REST);
    const float fade = (t - FLASH_WHITE) / (1 - FLASH_WHITE);
    const auto red = linear(LENS_RED), rest = linear(LENS_REST);
    return {std::lerp(red[0], rest[0], fade), std::lerp(red[1], rest[1], fade),
            std::lerp(red[2], rest[2], fade)};
}
Glow glowAt(float t) {
    const bool isOver = t < 0 || t >= 1;
    if (isOver)
        return {};
    const bool isWhite = t < FLASH_WHITE;
    if (isWhite)
        return {linear(LENS_WHITE), 1};
    return {linear(LENS_RED), 1 - (t - FLASH_WHITE) / (1 - FLASH_WHITE)};
}
float glowSize(Kind kind) {
    return kind == Kind::Portable ? GLOW_PORTABLE : GLOW_FIXED;
}
float screenFlashOpacity(float since) {
    const bool isOff = since < 0 || since >= SCREEN_FLASH_S;
    if (isOff)
        return 0;
    // CSS Easing Functions: ease-out is cubic-bezier(0, 0, 0.58, 1), a keyword of the language rather than
    // a value of the Web's (OrbisRules.cmake stops the build if the rule names another). The curve's x is
    // the time: its parameter is found by halving, x rising with it.
    constexpr float x2 = .58f;
    const auto bezier = [](float p1, float p2, float u) {
        const float v = 1 - u;
        return 3 * v * v * u * p1 + 3 * v * u * u * p2 + u * u * u;
    };
    const float x = since / SCREEN_FLASH_S;
    float low = 0, high = 1;
    for (int i = 0; i < 24; ++i) {
        const float mid = (low + high) * .5f;
        const bool isShort = bezier(0, x2, mid) < x;
        (isShort ? low : high) = mid;
    }
    const float progress = bezier(0, 1, (low + high) * .5f);
    return std::lerp(SCREEN_FLASH_FROM, SCREEN_FLASH_TO, progress);
}
} // namespace tokyo::orbis
