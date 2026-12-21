#include "UtilityPoles.hpp"
#include "City.hpp"
#include "Collision.hpp"
#include "StreetChains.hpp"
#include <chrono>

namespace tokyo::poles {
namespace {
constexpr uint32_t golden = 0x9e3779b9u;
// The two sides of one street draw apart, so a pole and one facing it never share their equipment.
constexpr std::array<uint32_t, 2> sideSalt{0x85ebca6bu, 0xc2b2ae35u};
// Below the 1e6 City::ceiling answers where nothing passes over a point, above any deck, rail or roof.
constexpr float openSky = 1e5f;

// A street a line of poles can follow: at grade, not a deck, a cut, a raised span or an embankment.
// Bridges and tunnels stay in, to be counted as skipped (utilityPoles.ts streetWithoutPoles). Why not
// the streets without a GSI 幅員: offline and outside the vector tiles their kind and width are
// placeholders (City.cpp streets()), so they would grow poles on what may be an arterial.
bool poleStreet(const Road& r) {
    const bool raised = r.layer() != 0 || r.deck || r.underpass || r.underground || r.elevation > 0 ||
                        r.waterDeck || r.embankment;
    return !raised && r.surveyWidth > 0;
}
// One street = one GSI width class and kind. Why not the drawn width, the fit or a closure as
// SidewalkPlan.cpp joins them: the fit depends on which PLATEAU tiles are loaded and a closure on the
// hour, so a City rebuilt round another centre would cut the same street elsewhere.
bool sameLine(const Road& a, const Road& b) {
    return std::abs(a.envelope() - b.envelope()) < .01f && a.guideClass == b.guideClass &&
           a.bridge == b.bridge && a.tunnel == b.tunnel;
}

// The carriageway as the poles measure it, for their feet and for the roads they keep off alike: the
// GSI 幅員 as in the Web planner, or the drawn road where that is wider (lane evidence widens a narrow
// class, City.cpp streets()). Why not the drawn width alone: the PLATEAU fit narrows it only where the
// tiles were read, so a City rebuilt round another centre would move the feet across the street and
// let the own street's carriageway swallow them where its drawing came out wider than the GSI figure.
float poleWidth(const Road& r) {
    return std::max(r.envelope(), r.fitted ? r.originalWidth : r.width);
}

bool before(Point a, Point b) {
    return a.x < b.x || (a.x == b.x && a.z < b.z);
}
// Where a node lay on the GSI line, before the PLATEAU fit moved it (Graph::fitStreets).
Point surveyedAt(const Graph& graph, int node) {
    return graph.nodes[node].p - graph.nodes[node].adjustment;
}

// The same street in the same order whatever the graph's numbering: from the end with the smaller x
// (then z) of the surveyed line. A street that comes back to where it began starts there (at its
// smallest node, on a ring of plain joins) and runs towards the smaller of its two neighbours.
void orient(Chain& chain, const Graph& graph) {
    auto& nodes = chain.nodes;
    auto& roads = chain.roads;
    const size_t n = roads.size();
    const bool loop = chain.first == chain.last && n > 1;
    const bool ring = loop && graph.nodes[chain.first].out.size() == 2;
    if (ring) {
        size_t k = 0;
        for (size_t i = 1; i < n; ++i)
            if (before(surveyedAt(graph, nodes[i]), surveyedAt(graph, nodes[k])))
                k = i;
        std::rotate(nodes.begin(), nodes.begin() + long(k), nodes.end() - 1);
        nodes.back() = nodes.front();
        std::rotate(roads.begin(), roads.begin() + long(k), roads.end());
    }
    const bool backwards = loop ? before(surveyedAt(graph, nodes[n - 1]), surveyedAt(graph, nodes[1]))
                                : before(surveyedAt(graph, nodes.back()), surveyedAt(graph, nodes.front()));
    if (backwards) {
        std::reverse(nodes.begin(), nodes.end());
        std::reverse(roads.begin(), roads.end());
    }
    chain.first = nodes.front();
    chain.last = nodes.back();
}
Chain polyline(const Chain& chain, const Graph& graph, bool surveyed) {
    Chain out = chain;
    out.points.clear();
    out.at.clear();
    for (int node : chain.nodes) {
        const auto p = surveyed ? surveyedAt(graph, node) : graph.nodes[node].p;
        out.at.push_back(out.points.empty() ? 0.f : out.at.back() + distance(out.points.back(), p));
        out.points.push_back(p);
    }
    return out;
}
// The same place on another drawing of the same nodes: the piece and the share along it.
float carry(const vector<float>& from, const vector<float>& to, float s) {
    const auto i = size_t(std::upper_bound(from.begin(), from.end(), s) - from.begin());
    const size_t j = std::clamp<size_t>(i, 1, from.size() - 1);
    const float t = (s - from[j - 1]) / std::max(from[j] - from[j - 1], 1e-6f);
    return to[j - 1] + t * (to[j] - to[j - 1]);
}

// A street as the poles see it. Stations, seeds and bands come from the surveyed line, which stays put
// when the PLATEAU fit or the City's centre changes; the poles' feet from the line as drawn.
struct Line {
    Chain surveyed, drawn;
    float length() const { return surveyed.length(); }
    Point point(float s) const { return surveyed.sample(s); }
    float drawnAt(float s) const { return carry(surveyed.at, drawn.at, s); }
    float surveyedAt(float d) const { return carry(drawn.at, surveyed.at, d); }
};

// The room a junction's corner keeps: the widest other street's half GSI 幅員 plus the clearance.
// A street meets the junction with its first or last piece, or both when it comes back there (a
// 投げ縄); neither counts as another street, as the Web planner skips its whole segment by id. Why
// not skip only the piece at this end: a loop wider than the lane it hangs off would then keep its
// own half width at the corner and stand its end poles metres further off.
float cornerReach(const Graph& graph, int node, const Chain& own) {
    const auto& n = graph.nodes[node];
    if (!n.junction())
        return 0;
    float widest = 0;
    for (const auto& step : n.out) {
        const bool mine = step.edge == own.roads.front() || step.edge == own.roads.back();
        if (!mine)
            widest = std::max(widest, graph.roads[step.edge].envelope() * .5f);
    }
    return widest + CORNER_CLEARANCE + CORNER_MARGIN;
}

Band bandOf(const Line& line, float s, float fromReach, float toReach, float envelope, uint32_t seed) {
    const bool byFrom = fromReach > 0 && s - fromReach <= BAND_RULE_cornerReach;
    const bool byTo = toReach > 0 && line.length() - s - toReach <= BAND_RULE_cornerReach;
    if (byFrom || byTo)
        return Band::Corner;
    if (envelope <= BAND_RULE_narrowWidth)
        return Band::Narrow;
    const auto back = line.surveyed.direction(std::max(0.f, s - BAND_RULE_bendSpan));
    const auto ahead = line.surveyed.direction(std::min(line.length(), s + BAND_RULE_bendSpan));
    const float turn = std::acos(clamp(dot(back, ahead), -1.f, 1.f)) * 180 / pi;
    if (turn >= BAND_RULE_bendDeg)
        return Band::Bend;
    if (random01(seed + golden * 3) < BAND_RULE_otherShare)
        return Band::Other;
    return Band::None;
}

class Planner {
    const City& city;
    const StreetPlan& street;
    const float radius;
    Plan result;
    Grid placed{8}, legs{16}, crosswalks{32};

    bool reaches(const Chain& drawn) const {
        for (size_t j = 1; j < drawn.points.size(); ++j)
            if (distance(city.center, nearest(city.center, drawn.points[j - 1], drawn.points[j])) <= radius)
                return true;
        return false;
    }
    // The stations of the 横断歩道 on this street: their centres within the half 幅員 (and a metre) of
    // its centreline (utilityPoles.ts: nearestOn(seg, crosswalk)).
    vector<float> crossed(const Line& line, float half) const {
        vector<float> found;
        const float reach = half + CROSSWALK_ON_STREET;
        const auto& points = line.drawn.points;
        for (size_t j = 1; j < points.size(); ++j) {
            const Point a = points[j - 1], b = points[j];
            crosswalks.visit((a + b) * .5f, distance(a, b) * .5f + reach, [&](int i) {
                const auto c = city.crossings[size_t(i)].center();
                const float t = fraction(c, a, b);
                const bool on = distance(c, mix(a, b, t)) < reach;
                if (on)
                    found.push_back(line.surveyedAt(mix(line.drawn.at[j - 1], line.drawn.at[j], t)));
            });
        }
        return found;
    }
    // Why the foot at `p` (ground `y`, arm towards `toRoad`) cannot take a pole, in the Web planner's
    // order, then the buildings and the decks.
    std::optional<Skip> blocked(Point p, Point toRoad, float y, float s,
                                std::span<const float> crossings) const {
        const auto& graph = city.graph;
        bool onCarriageway = false;
        // 21 m: the reach City::roadGap searches for the lanes nearest a point.
        graph.edges.visit(p, 21, [&](int id) {
            const auto& r = graph.roads[size_t(id)];
            if (onCarriageway || r.layer() != 0 || r.underground)
                return;
            onCarriageway =
                distance(p, nearest(p, r.a, r.b)) < poleWidth(r) * .5f + radiusGround + FOOT_MARGIN;
        });
        // PLATEAU's 車道部 is no reason here: the foot has already been moved off it (offRoadway). Water
        // comes with GSI's own tiles, which reach far beyond any pole.
        const bool water = city.surfaceAt(p) == Feature::Water;
        // The street audit counts a post nearer the lanes than LANE_CLEAR (Automation.cpp auditStreet).
        // Today the carriageway's reach above holds it (laneSpan is 0.55 m or more narrower than the
        // drawn width), so no foot trips this alone. Why not drop it: both figures come from the Web sources,
        // and a wider LANE_CLEAR would let poles into the audit's count without a word.
        const bool inLanes = city.roadGap(p) < rules::LANE_CLEAR;
        if (onCarriageway || water || inLanes)
            return Skip::Carriageway;
        const bool byCrosswalk =
            std::any_of(crossings.begin(), crossings.end(),
                        [&](float c) { return std::abs(c - s) < CROSSWALK_CLEARANCE; }) ||
            city.crossingGap(p) < rules::MOUTH_SIDE_M || !city.kerbs.clear(p, rules::POST_FOOT_M);
        if (byCrosswalk)
            return Skip::Crosswalk;
        bool crowded = !street.free(p, FURNITURE_CLEARANCE);
        placed.visit(p, FURNITURE_CLEARANCE,
                     [&](int i) { crowded |= distance(p, result.poles[size_t(i)].p) < FURNITURE_CLEARANCE; });
        const float walker = radiusGround + pedestrianRadius;
        legs.visit(p, walker, [&](int i) {
            const auto& leg = city.walkLegs[size_t(i)];
            crowded |= distance(p, nearest(p, leg.a, leg.b)) < walker;
        });
        if (crowded)
            return Skip::Clearance;
        // Why not move a built-on pole to the road edge as the Web edition does (MOVE_IN_SETBACK): its
        // foot would then lie 0.12 m on the carriageway, where the cars' lane clearance stops for it.
        const bool built =
            city.inBuilding(p, y) || city.blocked(p, y, radiusGround) || city.nearCut(p, radiusGround);
        if (built)
            return Skip::Building;
        // Any deck over the foot hides the pole, however high (utilityPoles.ts poleUnderDeck); over the
        // arm's end only one lower than the pole's top.
        const Point arm = p + toRoad * (high_armCentre + high_armLength * .5f);
        const bool underDeck = city.ceiling(p, radiusGround) < openSky || city.ceiling(arm) < y + height;
        if (underDeck)
            return Skip::Deck;
        return {};
    }
    // How far out of the street's centre the foot stands: POLE_SETBACK behind the edge of the
    // carriageway the GSI 幅員 gives, or behind PLATEAU's 車道部 where that reaches farther (the way the
    // Web edition's lamps and sign posts move out onto a 歩道 within REACH_OUT, kerbLine.ts), or no foot
    // if it reaches farther still. The 車道部 is read from the inner 5×5 road tiles (survey.poleRoads),
    // which reach 992 m or more round the centre, past every pole drawn (PLAN_RADIUS + recentreDistance),
    // so a City rebuilt round a centre the car reached reads the same under each of them. Why not the
    // City's own surfaces: they hold the inner nine tiles alone (497 m), and the feet beyond would move
    // out where a rebuilt City first reads them. Why not the GSI 幅員 alone, as the Web planner (which
    // never reads PLATEAU for its poles): 4 of 10 poles at 浅草 and 6 of 10 at 銀座 would stand on the
    // 車道部 PLATEAU draws.
    std::optional<float> offRoadway(Point centre, Point out, float lateral) const {
        const auto roadway = [&](float d) { return city.surveyedRoadway(centre + out * d); };
        if (!roadway(lateral))
            return lateral;
        const int steps = int(std::round(float(rules::REACH_OUT) / rules::SCAN_STEP));
        for (int i = 1; i <= steps; ++i) {
            float hi = lateral + float(i) * rules::SCAN_STEP;
            if (roadway(hi))
                continue;
            float lo = hi - rules::SCAN_STEP;
            for (int k = 0; k < 4; ++k) {
                const float mid = (lo + hi) * .5f;
                (roadway(mid) ? lo : hi) = mid;
            }
            const float at = hi + POLE_SETBACK;
            return roadway(at) ? std::nullopt : std::optional<float>(at);
        }
        return std::nullopt;
    }
    void place(const Line& line) {
        const auto& graph = city.graph;
        const auto& road = graph.roads[size_t(line.drawn.roads.front())];
        const float length = line.length();
        const bool overWater = road.bridge || road.tunnel;
        std::optional<Skip> whole;
        if (overWater)
            whole = Skip::Bridge;
        else if (arterial(road))
            whole = Skip::Arterial;
        else if (inDistrict(line.point(length * .5f)))
            whole = Skip::District;
        if (whole) {
            result.skipped[size_t(*whole)] += int(stations(length, POLE_SPACING).size());
            return;
        }
        const float half = road.envelope() * .5f;
        const float lateral = poleWidth(road) * .5f + POLE_SETBACK;
        const Point pick{SIDE_PICK_X, SIDE_PICK_Z};
        const int lit = dot(left(line.surveyed.direction(length * .5f)), pick) >= 0 ? 1 : -1;
        const int side = -lit;
        const float fromReach = cornerReach(graph, line.drawn.first, line.drawn);
        const float toReach = cornerReach(graph, line.drawn.last, line.drawn);
        const int chain = int(result.ends.size());
        result.ends.push_back({line.drawn.first, line.drawn.last});
        const auto crossings = crossed(line, half);
        for (float station : poleStations(length, POLE_SPACING, fromReach, toReach)) {
            // The centreline at the station before any shift. Why not the foot: it moves with the
            // PLATEAU fit. Why not the shifted spot: the posts are planned only round the City's
            // centre, so a rebuilt City can slide this pole 3 m and must not re-roll its equipment.
            const uint32_t seed = hash32(seedAt(line.point(station)) ^ sideSalt[side > 0 ? 0 : 1]);
            std::optional<Skip> first;
            float firstPushed = 0;
            bool stood = false;
            for (size_t k = 0; k < std::size(SHIFTS); ++k) {
                const float shift = SHIFTS[k];
                const float s = station + shift;
                const bool off = s < END_MARGIN || s > length - END_MARGIN;
                if (off)
                    continue;
                // poleStations keeps every station within the corners' edges, a junction end's right on
                // it, so only a shifted spot can stray into a corner. Why not test the station itself
                // against the reaches with the Web planner's 1e-6 m slack: that slack is a double's,
                // and in float the end station lands an ulp past the edge (8e-6 m at 100 m, 1e-4 m at
                // 2 km), which would push the corner pole 3 m back from the junction.
                const bool unshifted = shift == 0;
                const bool corner = !unshifted && (s < fromReach || length - s < toReach);
                const float d = line.drawnAt(s);
                const Point out = left(line.drawn.direction(d)) * float(side);
                const Point centre = line.drawn.sample(d);
                const auto across = corner ? std::nullopt : offRoadway(centre, out, lateral);
                const Point p = centre + out * across.value_or(lateral);
                const float y = city.surfaceHeight(p);
                // A street whose middle lies outside an undergrounded district still keeps the poles
                // that would stand inside it off. Why not the Web planner's middle alone: a street here
                // also joins the GSI lines that meet end to end (StreetChains.cpp), so it runs longer than
                // the Web planner's pieces (GSI's lines cut at every junction, roads.ts splitAtJunctions),
                // and its middle alone would leave more of its poles inside a district's box. The Web
                // edition can leave a few there too, on a piece that crosses the box's edge.
                const bool undergrounded = inDistrict(p);
                const auto why = corner          ? std::optional<Skip>(Skip::Corner)
                                 : undergrounded ? std::optional<Skip>(Skip::District)
                                 : !across       ? std::optional<Skip>(Skip::Carriageway)
                                                 : blocked(p, -out, y, s, crossings);
                if (why) {
                    if (!first)
                        firstPushed = across.value_or(lateral) - lateral;
                    first = first.value_or(*why);
                    continue;
                }
                Site site;
                site.p = p;
                site.toRoad = -out;
                site.foot = y;
                site.half = half;
                site.s = s;
                site.chain = chain;
                site.side = side;
                site.seed = seed;
                site.transformer = random01(seed + golden) < TRANSFORMER_SHARE;
                site.closure = random01(seed + golden * 2) < CLOSURE_SHARE;
                site.band = bandOf(line, s, fromReach, toReach, road.envelope(), seed);
                site.pushed = across.value_or(lateral) - lateral;
                site.shift = int(k);
                placed.add(int(result.poles.size()), p, p);
                result.poles.push_back(site);
                stood = true;
                break;
            }
            if (stood)
                continue;
            const auto why = first.value_or(Skip::Clearance);
            ++result.skipped[size_t(why)];
            const float d = line.drawnAt(station);
            const Point foot = line.drawn.sample(d) + left(line.drawn.direction(d)) * (float(side) * lateral);
            result.bare.push_back({foot, seed, why, firstPushed});
        }
    }

  public:
    Planner(const City& c, const StreetPlan& s, float r) : city(c), street(s), radius(r) {
        for (size_t i = 0; i < city.walkLegs.size(); ++i)
            legs.add(int(i), city.walkLegs[i].a, city.walkLegs[i].b);
        for (size_t i = 0; i < city.crossings.size(); ++i) {
            const auto c = city.crossings[i].center();
            crosswalks.add(int(i), c, c);
        }
    }
    Plan build() {
        const auto& graph = city.graph;
        vector<Line> lines;
        for (auto& chain : chains(graph, poleStreet, sameLine)) {
            orient(chain, graph);
            lines.push_back({polyline(chain, graph, true), polyline(chain, graph, false)});
        }
        // Streets planned earlier keep their spots against later ones: the order of the streets on the
        // earth, not of the graph, so a rebuilt City settles a clash between two the same way.
        std::sort(lines.begin(), lines.end(), [](const Line& a, const Line& b) {
            const auto& p = a.surveyed.points;
            const auto& q = b.surveyed.points;
            if (p.front() != q.front())
                return before(p.front(), q.front());
            if (p.back() != q.back())
                return before(p.back(), q.back());
            return before(p[1], q[1]);
        });
        for (const auto& line : lines)
            if (reaches(line.drawn))
                place(line);
        return std::move(result);
    }
};
} // namespace

bool inDistrict(Point p) {
    const auto [lon, lat] = unproject(p);
    return std::any_of(std::begin(districts), std::end(districts), [&](const District& d) {
        return lat >= d.south && lat <= d.north && lon >= d.west && lon <= d.east;
    });
}
bool arterial(const Road& road) {
    return road.guideClass <= 1 || road.envelope() >= ARTERIAL_FROM;
}
const char* name(Band band) {
    constexpr std::array<const char*, 5> names{"none", "corner", "narrow", "bend", "other"};
    return names[size_t(band)];
}
const char* name(Skip why) {
    constexpr std::array<const char*, size_t(Skip::Count)> names{"arterial",    "district", "bridge",
                                                                 "carriageway", "corner",   "clearance",
                                                                 "crosswalk",   "building", "deck"};
    return names[size_t(why)];
}

vector<float> stations(float length, float spacing) {
    const int n = int(std::round(length / spacing));
    const bool isShort = n == 0;
    if (isShort)
        return length >= spacing * SHORT_SHARE ? vector<float>{length / 2} : vector<float>{};
    const float gap = length / float(n);
    vector<float> out;
    out.reserve(size_t(n));
    for (int k = 0; k < n; ++k)
        out.push_back((float(k) + .5f) * gap);
    return out;
}

vector<float> poleStations(float length, float spacing, float fromReach, float toReach) {
    const float a = fromReach, b = length - toReach, room = b - a;
    if (room < 0)
        return {};
    const bool isFromJunction = fromReach > 0, isToJunction = toReach > 0;
    auto plain = stations(length, spacing);
    const size_t count = plain.size();
    if (count == 0) {
        if (isFromJunction || isToJunction)
            return {isFromJunction ? a : b};
        return {};
    }
    if (!isFromJunction && !isToJunction)
        return plain;
    if (count == 1)
        return {isFromJunction ? a : b};
    const float freeEnds = (isFromJunction ? 0.f : .5f) + (isToJunction ? 0.f : .5f);
    const float gap = room / (float(count) - 1 + freeEnds);
    const float first = a + (isFromJunction ? 0.f : gap / 2);
    vector<float> out;
    out.reserve(count);
    for (size_t k = 0; k < count; ++k)
        out.push_back(first + float(k) * gap);
    return out;
}

Plan plan(const City& city, const StreetPlan& street, float radius) {
    const auto began = std::chrono::steady_clock::now();
    auto out = Planner(city, street, radius).build();
    out.durationUs =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    return out;
}

void install(City& city) {
    const auto began = std::chrono::steady_clock::now();
    auto& street = city.street;
    street.utilityFrom = street.posts.size();
    // An octagon whose sides touch the pole at the ground: no gap a car's corner slips through, and the
    // walls stay 8 per pole. Why not a round Barrier: the walls already stop every car and walker
    // (Collision.cpp), and Struck::Post has a contact judged as the Web's round post is.
    const float corner = radiusGround / std::cos(pi / 8);
    int transformers = 0, closures = 0;
    std::array<int, 5> bands{};
    for (const auto& site : street.utility.poles) {
        street.feet.add(int(street.posts.size()), site.p, site.p);
        street.posts.push_back({site.p, site.toRoad, site.foot, site.foot + height, "utilityPole"});
        for (int k = 0; k < 8; ++k) {
            const Point a = site.p + heading(pi / 8 + float(k) * pi / 4) * corner;
            const Point b = site.p + heading(pi / 8 + float(k + 1) * pi / 4) * corner;
            city.addWall(a, b, site.foot - SUNK, site.foot + height, Struck::Post);
        }
        transformers += int(site.transformer);
        closures += int(site.closure);
        ++bands[size_t(site.band)];
    }
    Json banded = Json::object(), skipped = Json::object();
    for (const auto band : {Band::Corner, Band::Narrow, Band::Bend, Band::Other})
        banded[name(band)] = bands[size_t(band)];
    for (size_t i = 0; i < size_t(Skip::Count); ++i)
        skipped[name(Skip(i))] = street.utility.skipped[i];
    const auto elapsed =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count() +
        street.utility.durationUs;
    log("utility_poles_placed", {{"poles", street.utility.poles.size()},
                                 {"transformers", transformers},
                                 {"closures", closures},
                                 {"bands", banded},
                                 {"skipped", skipped},
                                 {"durationUs", elapsed}});
}
} // namespace tokyo::poles
