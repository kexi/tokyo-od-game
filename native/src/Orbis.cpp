#include "Orbis.hpp"
#include "City.hpp"
#include "Data.hpp"
#include "OrbisRules.hpp"
#include "StreetRules.hpp"
#include "UtilityPoles.hpp"
#include <chrono>
#include <cmath>
#include <limits>
#include <string>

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
// Whether `p` is on the carriageway (half its width + `margin`) of a street at grade off `chain` (roads.ts
// carriagewaysAt with `except`).
bool onOtherCarriageway(const Graph& graph, Point p, int chain, float margin = CLEAR_MARGIN) {
    bool found = false;
    constexpr float reach = 40;
    graph.edges.visit(p, reach, [&](int i) {
        const auto& road = graph.roads[size_t(i)];
        const bool isOwn = graph.chainOf(i).chain == chain;
        if (found || isOwn || !groundStreet(road))
            return;
        found = distance(p, nearest(p, road.a, road.b)) < road.width * .5f + margin;
    });
    return found;
}
// Whether `p` is on the carriageway (half its width + `margin`) of a piece of `chain` other than `edge`: the
// street itself where it bends round past the piece `p` stands beside. Why not onOtherCarriageway with the
// piece alone left out: the line's point is on the chain's next pieces at every joint, and that test must
// keep the whole chain out.
bool onOwnStreetElsewhere(const Graph& graph, Point p, int chain, int edge, float margin) {
    bool found = false;
    constexpr float reach = 40;
    graph.edges.visit(p, reach, [&](int i) {
        const auto& road = graph.roads[size_t(i)];
        const bool isElsewhere = i != edge && graph.chainOf(i).chain == chain;
        if (found || !isElsewhere || !groundStreet(road))
            return;
        found = distance(p, nearest(p, road.a, road.b)) < road.width * .5f + margin;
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

// The streets the 可搬式 units' cells must lie within (portableOrbis.ts planPortable's hasRoadside): on the
// ground, with street furniture. Why also no raised street or tunnel: the Web's isOnGround leaves both out.
bool streetAtGrade(const Road& road) {
    return hasRoadside(road) && !road.raisedStreet() && !road.tunnel;
}
// portableOrbis.ts inQuad: a convex quad (corners in order) holds p.
bool inQuad(const std::array<Point, 4>& quad, Point p) {
    int side = 0;
    for (size_t k = 0; k < quad.size(); ++k) {
        const Point a = quad[k], b = quad[(k + 1) % quad.size()];
        const float cross = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
        const int s = cross > 0 ? 1 : cross < 0 ? -1 : 0;
        if (s == 0)
            continue;
        if (side == 0)
            side = s;
        else if (s != side)
            return false;
    }
    return true;
}
// Equal scores (portableOrbis.ts tieBreak): the westernmost, then the southernmost point, to the centimetre.
bool westOrSouthOf(Point p, Point q) {
    const long px = std::lround(p.x * 100), qx = std::lround(q.x * 100);
    if (px != qx)
        return px < qx;
    return std::lround(p.z * 100) > std::lround(q.z * 100);
}
bool nearSchool(std::span<const Point> schools, Point p) {
    return std::any_of(schools.begin(), schools.end(),
                       [&](Point q) { return distance(q, p) < float(portable::schoolRadius); });
}
// The chain's way as the planner counts it: the picked piece's way along the chain, flipped to point east
// (south when it runs due north–south). Why not the chain's own way: the Web counts along its segment's
// points, and native's chains take the way the graph was walked in, which another window of streets can
// turn round; the unit's side and its steps along must not.
int canonicalWay(Point chainWay) {
    const long east = std::lround(chainWay.x * 1000);
    const bool isEastward = east > 0 || (east == 0 && chainWay.z > 0);
    return isEastward ? 1 : -1;
}
struct Pick {
    int edge = -1;
    float s = 0;
    long score = 0;
    Point p;
};
// portableOrbis.ts placeInCell and finish: the street piece nearest `target` of those overlapping the cell,
// then the first of PORTABLE_STEPS along its chain whose kerb spot keeps out of other carriageways.
std::optional<Site> placeInCell(const City& city, const std::array<Point, 4>& quad, Point target,
                                std::span<const Point> schools, std::span<const Point> devicePosts,
                                const string& key) {
    const auto& graph = city.graph;
    Box cell;
    for (const Point q : quad)
        cell.add(q);
    const float clear = float(portable::clear);
    std::optional<Pick> best;
    // The streets round the cell only (Graph::edges). Why not every road, as the Web's loop over its
    // segments: a City has some 20 000 pieces and some 25 units, and the whole loop took 1–7 ms a City.
    const Point half = (cell.hi - cell.lo) * .5f;
    graph.edges.visit(cell.center(), std::max(half.x, half.z), [&](int id) {
        const auto& road = graph.roads[size_t(id)];
        const bool overlaps =
            std::max(road.a.x, road.b.x) >= cell.lo.x && std::min(road.a.x, road.b.x) <= cell.hi.x &&
            std::max(road.a.z, road.b.z) >= cell.lo.z && std::min(road.a.z, road.b.z) <= cell.hi.z;
        if (!overlaps || !isPortableStreet(road))
            return;
        const auto link = graph.chainOf(id);
        const float length = graph.chainSpans[size_t(link.chain)].length;
        const bool isLong = length >= float(2 * portable::clear + portable::spare);
        if (!isLong)
            return;
        // This piece's part of the chain between the two `clear` ends.
        const float low = std::max(link.start, clear),
                    high = std::min(link.start + road.length(), length - clear);
        if (low > high)
            return;
        const float s = clamp(chainAlong(graph, id, nearest(target, road.a, road.b)), low, high);
        const Point p = road.start(link.sign) + road.direction(link.sign) * (s - link.start);
        if (!inQuad(quad, p))
            return;
        const bool isPosted30 = road.posted && road.limit <= int(portable::slowLimit);
        const bool isSlow = road.limit <= int(portable::slowLimit);
        const double factor = (isPosted30 ? portable::posted30Factor
                               : isSlow   ? portable::slowFactor
                                          : 1) *
                              (road.zoned ? portable::zoneFactor : 1) *
                              (nearSchool(schools, p) ? portable::schoolFactor : 1);
        const long score = std::lround(double(distance(p, target)) * factor * 100);
        const bool isBetter =
            !best || score < best->score || (score == best->score && westOrSouthOf(p, best->p));
        if (isBetter)
            best = Pick{id, s, score, p};
    });
    if (!best)
        return std::nullopt;
    const auto& picked = graph.roads[size_t(best->edge)];
    const auto link = graph.chainOf(best->edge);
    const int canon = canonicalWay(picked.direction(link.sign));
    // The way the unit looks along, counted along the canonical way: a one-way's round the clock, else the
    // day's draw.
    const int oneway = onewayAllDay(picked) * link.sign * canon;
    const int dir = oneway != 0 ? oneway : unitOf(key + "|dir") < .5 ? 1 : -1;
    const int way = dir * canon;
    const float length = graph.chainSpans[size_t(link.chain)].length;
    for (const double step : portable::STEPS) {
        const float d = best->s + float(step) * float(canon);
        if (d < clear || d > length - clear)
            continue;
        const auto at = chainPoint(graph, link.chain, d);
        const auto& road = graph.roads[size_t(at.edge)];
        // A step onto a piece of the chain the unit may not stand on (wider, faster, a bridge). Mac only: the
        // Web's segment is one street of one width and limit.
        if (!isPortableStreet(road))
            continue;
        const int sign = way * graph.chainOf(at.edge).sign;
        const Point travel = road.direction(sign);
        // The carriageway's edge: the street's half width, or where PLATEAU's 車道部 ends past it (Mac only:
        // the Mac draws the asphalt the survey maps, often wider than GSI's width on a street with no 歩道,
        // and a tripod at the Web's half width + kerbGap stood on it). None where the asphalt runs on past
        // REACH_OUT: no kerb to stand at there.
        const auto edge = city.roadwayEdge(at.p, left(travel), road.width * .5f);
        if (!edge)
            continue;
        const Point stand = at.p + left(travel) * (*edge + float(portable::kerbGap));
        const bool isClear = !onOtherCarriageway(graph, stand, link.chain, float(portable::standClear)) &&
                             !onOtherCarriageway(graph, at.p, link.chain, 0);
        // Nor on its own street where it bends round: on the inside of a bend the kerb spot of one piece is
        // in the next piece's carriageway. Mac only: the Web's segment is one GSI line, so a joint of two
        // lines is another segment its carriagewaysAt sees, and inside a line it smooths every bend but a
        // corner sharper than hardCornerDeg; native's chain runs on through those joints, and 276 of the 281
        // tripods of a year in or by a lane on the saved cities stood there (knowledge/mac-orbis.md).
        const bool isOnOwnBend =
            onOwnStreetElsewhere(graph, stand, link.chain, at.edge, float(portable::standClear));
        // Nor within LANE_CLEAR of any lane at grade (City::roadGap), the street audit's test for a post
        // (Automation.cpp auditStreet). Mac only: the carriageway tests leave out a bridge's, a raised
        // street's and a tunnel's lanes as the Web's do (groundStreet), and the saved cities had 5 tripods
        // of a year in such lanes; the audit counts the tripod among its posts.
        const bool isByLanes = city.roadGap(stand) < tokyo::rules::LANE_CLEAR;
        // Mac only: nor in a junction (its box, or PLATEAU's 交差部 and 車道部 drawn there). Why the Web
        // needs neither: its kerb runs on along the street to the box of a residential crossing, but where a
        // street meets a wide road PLATEAU flares the corner out, and 15 m along from the wide road's middle
        // is still that corner's asphalt, where the tripod would stand in the turn.
        const auto surface = city.surfaceAt(stand);
        const bool isOnAsphalt = surface == Feature::Carriageway || surface == Feature::Junction ||
                                 city.surveyedRoadway(stand) || city.junctionGap(stand) < 0;
        // Nor in a building or against its wall (a front on a narrow 歩道, a retaining wall): the Web stands
        // no buildings at its kerb test, and a tripod half inside a shop is what the player would see. Both:
        // a footprint holds the point far from its walls, and a wall within the tripod's radius may belong
        // to no footprint.
        const float foot = city.surfaceHeight(stand);
        const bool isWalled =
            city.inBuilding(stand, foot) || city.blocked(stand, foot + .5f, PORTABLE_RADIUS);
        // Nor at a crossing's head (on its stripes' ends and tactile strip) or in a kerb's 渡り口, which the
        // street posts keep off too (CheckStreets' inCrossing and inMouth). Why the Web needs neither: its
        // kerb test stands no crossings, and its crossings draw no 渡り口.
        const bool isAtCrossing = city.crossingGap(stand) < tokyo::rules::MOUTH_SIDE_M + PORTABLE_RADIUS ||
                                  !city.kerbs.clear(stand, tokyo::rules::POST_FOOT_M);
        // Nor against a post or a 電柱 (placeUnits runs after both stood), nor a fixed device's pole or a
        // 予告看板 (`devicePosts`: not among the street's posts until install). Why the tripod steps and the
        // posts stay: they keep their sites whatever the day (checkRealPortable), as the Web's signals and
        // lamps keep no unit off. POST_APART_M from its legs, which spread PORTABLE_RADIUS round the point.
        const float apart = tokyo::rules::POST_APART_M + PORTABLE_RADIUS;
        bool isByPost = std::any_of(devicePosts.begin(), devicePosts.end(),
                                    [&](Point p) { return distance(stand, p) < apart; });
        city.street.feet.visit(stand, apart, [&](int j) {
            isByPost = isByPost || distance(stand, city.street.posts[size_t(j)].p) < apart;
        });
        if (!isClear || isOnOwnBend || isByLanes || isOnAsphalt || isWalled || isAtCrossing || isByPost)
            continue;
        Site site;
        site.id = portableId(key);
        site.kind = Kind::Portable;
        site.edge = at.edge;
        site.sign = sign;
        site.along = distance(road.start(sign), at.p);
        site.line = at.p;
        site.travel = travel;
        site.lanes = 1;
        site.layer = road.layer();
        site.limit = road.limit;
        site.threshold = int(portable::threshold);
        site.kerb = road.width * .5f;
        site.laneEdge = road.laneSpan() * .5f;
        // A narrow two-way street has no centre line: the camera sees the whole carriageway as one lane, as
        // it does a one-way's.
        const bool isWhole = onewayAllDay(road) != 0 || road.envelope() < float(portable::centreLineWidth);
        site.laneWidth = isWhole ? road.laneSpan() : road.laneWidth(sign);
        site.y = city.surfaceHeight(at.p);
        site.oneway = isOneway(road);
        site.stand = stand;
        site.origin = portable::PORTABLE_ORIGIN + key;
        return site;
    }
    return std::nullopt;
}
} // namespace

std::uint32_t hash32(std::string_view text) {
    std::uint32_t h = 0x811c9dc5u;
    for (const char c : text) {
        h ^= std::uint32_t(static_cast<unsigned char>(c));
        h *= 0x01000193u;
    }
    h ^= h >> 16;
    h *= 0x85ebca6bu;
    h ^= h >> 13;
    h *= 0xc2b2ae35u;
    h ^= h >> 16;
    return h;
}
double unitOf(std::string_view text) {
    return double(hash32(text)) / 4294967296.;
}
std::int64_t portableId(std::string_view key) {
    return -1 - std::int64_t(hash32(key) % 0x7fffffffu);
}
int onewayAllDay(const Road& road) {
    if (!isOneway(road) || road.timedOneWay)
        return 0;
    return road.forward > 0 ? 1 : -1;
}
bool isPortableStreet(const Road& road) {
    const bool isResidential = road.guideClass == 3;
    const bool isOpen = !road.bridge && !road.closedAllDay && streetAtGrade(road);
    // The surveyed width (GSI's, the Web's line.width), not the drawn one: a one-way of some hours draws
    // narrower in its hours, and the unit must not leave the street then. Only where GSI surveyed it: a
    // street the hour's JARTIC rows make (City.cpp's streets) has no envelope but its width at that hour, and
    // its units may move with the hour (knowledge/mac-orbis.md).
    const float width = road.envelope();
    const bool fits = width >= float(portable::minWidth) && width <= float(portable::maxWidth);
    return isResidential && isOpen && fits && road.limit <= int(portable::maxLimit);
}
vector<Site> planPortable(const City& city, Date day, std::span<const Point> schools,
                          std::span<const Point> devicePosts) {
    const auto& graph = city.graph;
    Box extent;
    bool any = false;
    for (const auto& road : graph.roads) {
        if (!streetAtGrade(road))
            continue;
        extent.add(road.a);
        extent.add(road.b);
        any = true;
    }
    if (!any)
        return {};
    const float edge = float(portable::edge);
    extent.lo = extent.lo + Point{edge, edge};
    extent.hi = extent.hi - Point{edge, edge};
    const auto isInside = [&](Point p) {
        return p.x >= extent.lo.x && p.x <= extent.hi.x && p.z >= extent.lo.z && p.z <= extent.hi.z;
    };
    // The cells from the extent's corners: the projection is only a little turned from lon/lat.
    double lon0 = std::numeric_limits<double>::infinity(), lon1 = -lon0, lat0 = lon0, lat1 = -lon0;
    for (const Point corner :
         {extent.lo, Point{extent.hi.x, extent.lo.z}, Point{extent.lo.x, extent.hi.z}, extent.hi}) {
        const Geo g = unproject(corner);
        lon0 = std::min(lon0, g.lon);
        lon1 = std::max(lon1, g.lon);
        lat0 = std::min(lat0, g.lat);
        lat1 = std::max(lat1, g.lat);
    }
    const auto cellOf = [](double degrees, double size) { return int(std::floor(degrees / size)); };
    const int i0 = cellOf(lon0, portable::cellLon), i1 = cellOf(lon1, portable::cellLon);
    const int j0 = cellOf(lat0, portable::cellLat), j1 = cellOf(lat1, portable::cellLat);
    const float around = float(portable::schoolRadius + portable::edge);
    vector<Point> near;
    for (const Point q : schools) {
        const bool isNear = q.x > extent.lo.x - around && q.x < extent.hi.x + around &&
                            q.z > extent.lo.z - around && q.z < extent.hi.z + around;
        if (isNear)
            near.push_back(q);
    }
    const string today = formatDate(day);
    vector<Site> out;
    for (int i = i0; i <= i1; ++i)
        for (int j = j0; j <= j1; ++j) {
            const string key = today + "|" + std::to_string(i) + "|" + std::to_string(j);
            const double lon = i * portable::cellLon, lat = j * portable::cellLat;
            const std::array<Point, 4> quad{project(lon, lat), project(lon + portable::cellLon, lat),
                                            project(lon + portable::cellLon, lat + portable::cellLat),
                                            project(lon, lat + portable::cellLat)};
            // Only cells whose streets are all here: elsewhere a cut street could move the unit.
            if (!std::all_of(quad.begin(), quad.end(), isInside))
                continue;
            const Point centre = project(lon + portable::cellLon / 2, lat + portable::cellLat / 2);
            const bool isSchoolCell = nearSchool(near, centre);
            const bool hasUnit = unitOf(key) < (isSchoolCell ? portable::schoolChance : portable::chance);
            if (!hasUnit)
                continue;
            const double u = unitOf(key + "|u"), v = unitOf(key + "|v");
            const Point target = project(lon + u * portable::cellLon, lat + v * portable::cellLat);
            if (auto site = placeInCell(city, quad, target, near, devicePosts, key))
                out.push_back(std::move(*site));
        }
    return out;
}
const Site* Plan::site(size_t index) const {
    if (index < fixed.size())
        return &fixed[index];
    const size_t unit = index - fixed.size();
    return unit < portable.size() ? &portable[unit] : nullptr;
}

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
    out.plannedUs =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    return out;
}
void placeUnits(City& city, std::optional<Date> day, std::span<const Point> schools, const Kit& kit) {
    const auto began = std::chrono::steady_clock::now();
    auto& out = city.orbis;
    out.day = day;
    out.portable.clear();
    if (day) {
        // The fixed devices' and signs' feet as install will stand them (layout with no units yet).
        vector<Point> devicePosts;
        for (const auto& post : layout(city, out, kit).posts)
            if (post.roadside)
                devicePosts.push_back(post.p);
        out.portable = planPortable(city, *day, schools, devicePosts);
    }
    auto placed = Json::array();
    for (const auto& site : out.fixed)
        placed.push_back({{"siteId", site.id},
                          {"kind", kindName(site.kind)},
                          {"lanes", site.lanes},
                          {"limitKmh", site.limit}});
    // orbis.ts rebuild's portable: where each unit stands (to the 1e-6 degree of its entry), the way it looks
    // and the cell it is of.
    auto units = Json::array();
    const auto micro = [](double degrees) { return std::round(degrees * 1e6) / 1e6; };
    for (const auto& site : out.portable) {
        const Geo at = unproject(site.stand.value_or(site.line));
        units.push_back({{"at", {micro(at.lat), micro(at.lon)}},
                         {"bearingDeg", std::lround(bearingOf(site.travel)) % 360},
                         {"limitKmh", site.limit},
                         {"key", site.origin}});
    }
    // Both steps' time: the devices' and signs' (plan) and the units'.
    const auto spent =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    log("orbis_placed", {{"sites", std::move(placed)},
                         {"signs", out.warnings.size()},
                         {"portable", std::move(units)},
                         {"orbisSkipped", {{"elevated", out.elevated}, {"unmatched", out.unmatched}}},
                         {"signFeet", {{"moved", out.signFeet.moved}, {"dropped", out.signFeet.dropped}}},
                         {"durationUs", out.plannedUs + spent}});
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
    case Part::Portable:
        return "PortableOrbisUnit";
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
    // The 可搬式 units last (orbis.ts build), so the posts of the fixed devices and signs keep their order
    // whatever the day. On a 歩道 the tripod stands on the kerb's top (main.ts kerbAt): the pavement's height
    // as walkingHeight finds it, without the tactile strip.
    for (size_t i = 0; i < plan.portable.size(); ++i) {
        const auto& site = plan.portable[i];
        const size_t index = plan.fixed.size() + i;
        const Point at = site.stand.value_or(site.line);
        const float kerb = city.onSidewalk(at) ? Kerbs::roadLift + city.kerbs.height(at) : 0;
        const float y = city.surfaceHeight(at) + kerb;
        out.pieces.push_back({Part::Portable, at, site.travel, y, 1});
        const auto [lx, ly, lz] = kit.portableLensCentre;
        const Point glow = at - left(site.travel) * lx - site.travel * (lz + GLOW_FORWARD);
        out.strobes.push_back({at, site.travel, y, index, 0, glow, y + ly, true});
        out.posts.push_back({at, site.travel, y, y + PORTABLE_HEIGHT, PORTABLE_RADIUS, index, false, true});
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
            const bool isUnit = post.site && *post.site >= plan.fixed.size();
            const char* kind = post.sign ? "orbisSign" : isUnit ? "orbisPortable" : "orbisPole";
            street.posts.push_back({post.p, -post.travel, post.foot, post.top, kind});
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
