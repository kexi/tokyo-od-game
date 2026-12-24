#include "RampJoin.hpp"
#include "ExpresswayRules.hpp"

namespace tokyo {
namespace {
using namespace rules;
// A ramp's ground end (XwGroundEnd, Foot): the deck piece it is on, the end, its heading out of the deck,
// and the lead point LEAD_M ahead of the end face.
struct Foot {
    string run;
    size_t piece = 0;
    bool start = false;
    Point p, out;
    float y = 0;
    Point lead;
    float ahead(Point q) const { return dot(q - p, out); }
    float aside(Point q) const { return std::abs(cross(out, q - p)); }
};
// A street at grade, which a ramp may meet (roadClass.ts usesGroundSurface).
bool isStreet(const Road& r) {
    return r.layer() == 0 && r.elevation == 0 && !r.bridge && !r.tunnel && !r.underground && r.length() > .1f;
}
// Where a–b crosses c–d (the shares along each), if it does (expresswayRoads.ts crossingOf).
std::optional<std::pair<float, float>> crossingOf(Point a, Point b, Point c, Point d) {
    const auto u = b - a, v = d - c;
    const float turn = cross(u, v);
    const bool isParallel = std::abs(turn) < 1e-6f * length(u) * length(v) || turn == 0;
    if (isParallel)
        return {};
    const float t = cross(c - a, v) / turn, s = cross(c - a, u) / turn;
    const bool isOn = t >= 0 && t <= 1 && s >= 0 && s <= 1;
    if (!isOn)
        return {};
    return std::pair{t, s};
}
// The heading out of the deck at a chunk's end: from the first station HEADING_BASE_M or more behind it.
Point headingOut(const DeckChunk& chunk, bool start) {
    const int n = int(chunk.stations.size());
    const auto at = [&](int i) {
        const auto& s = chunk.stations[size_t(start ? i : n - 1 - i)];
        return project(s.lon, s.lat);
    };
    Point out{};
    for (int i = 1; i < n; ++i) {
        const auto back = at(0) - at(i);
        const bool isOnEnd = length(back) < 1e-3f;
        if (isOnEnd)
            continue;
        out = unit(back);
        const bool isFarEnough = length(back) >= XW_HEADING_BASE_M;
        if (isFarEnough)
            break;
    }
    return out;
}
// The ground ends of the ramps (and the structures' streets) whose end piece was loaded.
vector<Foot> feetOf(const vector<Road>& roads, const DeckIndex& decks) {
    vector<Foot> feet;
    for (size_t i = 0; i < roads.size(); ++i) {
        const auto& r = roads[i];
        const bool hasChunk = r.deck && r.chunk >= 0 && r.chunk < int(decks.chunks.size());
        if (!hasChunk)
            continue;
        const auto& chunk = decks.chunks[size_t(r.chunk)];
        const auto* run = decks.run(chunk.run);
        const bool joinsStreet = run && (run->cls == "ramp" || run->cls == "street");
        if (!joinsStreet)
            continue;
        // A centimetre either way: the piece's stations are floats, the chunk's doubles.
        const bool isFirst = chunk.k == 0 && std::abs(r.station - chunk.s0) < .01;
        const bool isLast =
            chunk.nextId.empty() && std::abs(double(r.station) + r.stationSpan - chunk.s1) < .01;
        for (const bool start : {true, false}) {
            const bool isGround =
                start ? isFirst && run->start.kind == "ground" : isLast && run->end.kind == "ground";
            if (!isGround)
                continue;
            const auto out = headingOut(chunk, start);
            const auto p = start ? r.a : r.b;
            feet.push_back({chunk.run, i, start, p, out, start ? r.y0 : r.y1, p + out * float(XW_LEAD_M)});
        }
    }
    return feet;
}
struct StreetPoint {
    size_t road = 0;
    float t = 0;
    bool onLead = false;
};
// Whether the street stands level enough with the deck, at height y there, for a car to drive from one
// onto the other.
bool isLevel(const Road& street, float t, float y) {
    return std::abs(mix(street.y0, street.y1, t) - y) <= footRise;
}
// The share a vertex put into a street or a deck is moved to, VERTEX_CLEARANCE_M off the piece's ends.
float keptOffEnds(const Road& r, float t) {
    const float margin = std::min(.5f, float(XW_VERTEX_CLEARANCE_M) / r.length());
    return clamp(t, margin, 1 - margin);
}
struct Ahead {
    std::optional<StreetPoint> join, nearest;
};
// Rule (b): `join`, the street whose centre line the lead itself crosses (the foot stands in its
// carriageway), else the nearest point ahead of the lead point, its carriageway's edge within RAMP_REACH_M,
// that a leg from the lead point reaches within LEG_MAX_DEG of the heading; `nearest`, the nearest of all
// those points. (expresswayRoads.ts nearestAhead, which says why not the nearest point alone.)
Ahead nearestAhead(const vector<Road>& roads, const vector<size_t>& near, const Foot& foot) {
    std::optional<StreetPoint> crossing;
    float share = 2;
    for (const size_t i : near) {
        const auto& r = roads[i];
        const auto hit = crossingOf(foot.p, foot.lead, r.a, r.b);
        const bool isNearer = hit && hit->first < share && isLevel(r, hit->second, foot.y);
        if (!isNearer)
            continue;
        share = hit->first;
        crossing = StreetPoint{i, hit->second, true};
    }
    if (crossing)
        return {crossing, {}};
    const float slope = std::tan(float(XW_LEG_MAX_DEG * rad));
    Ahead out;
    float nearest = 1e9f, within = 1e9f;
    for (const size_t i : near) {
        const auto& r = roads[i];
        const float reach = float(XW_RAMP_REACH_M) + r.width * .5f;
        const int count = std::max(1, int(std::ceil(r.length() / XW_SAMPLE_M)));
        for (int k = 0; k <= count; ++k) {
            // Judged where its vertex will stand, as the Web: moved off the piece's end afterwards, a
            // point could fall behind the lead point.
            const float t = keptOffEnds(r, float(k) / float(count));
            const auto q = mix(r.a, r.b, t);
            const float ahead = foot.ahead(q), d = distance(q, foot.lead);
            const bool isCandidate = ahead >= XW_LEAD_M && d <= reach && isLevel(r, t, foot.y);
            if (!isCandidate)
                continue;
            if (d < nearest) {
                nearest = d;
                out.nearest = StreetPoint{i, t, false};
            }
            const bool isWithin = foot.aside(q) <= (ahead - XW_LEAD_M) * slope;
            if (isWithin && d < within) {
                within = d;
                out.join = StreetPoint{i, t, false};
            }
        }
    }
    return out;
}
// Cuts the street at the point p, at height y, both halves ending there.
void cutStreet(vector<Road>& roads, size_t road, Point p, float y) {
    auto rest = roads[road];
    rest.cutWeb(p, true);
    rest.a = p;
    rest.y0 = y;
    rest.landA = false;
    roads.push_back(std::move(rest));
    auto& head = roads[road];
    head.cutWeb(p, false);
    head.b = p;
    head.y1 = y;
    head.landB = false;
}
// The deck's end put on the street's node at p, at height y, the piece put after the streets:
// a node takes its first leg for what it is (Geometry junctions), and the street's must come first.
void landPiece(vector<Road>& roads, size_t piece, bool start, Point p, float y) {
    auto r = roads[piece];
    (start ? r.a : r.b) = p;
    (start ? r.y0 : r.y1) = y;
    (start ? r.landA : r.landB) = true;
    // Emptied, not erased: the feet hold indices. An empty piece is dropped by Graph::build's split.
    roads[piece].b = roads[piece].a;
    roads.push_back(std::move(r));
}
void joinAhead(vector<Road>& roads, const Foot& foot, const StreetPoint& at) {
    const auto& street = roads[at.road];
    const float t = keptOffEnds(street, at.t);
    const auto p = mix(street.a, street.b, t);
    const float y = mix(street.y0, street.y1, t);
    cutStreet(roads, at.road, p, y);
    const bool isAtFoot = distance(p, foot.p) < XW_VERTEX_CLEARANCE_M;
    if (isAtFoot) {
        landPiece(roads, foot.piece, foot.start, p, y);
        return;
    }
    // From the street to the foot: straight, or through the lead point where the street is not on it.
    vector<Point> path{p};
    const bool isStraight = at.onLead || distance(p, foot.lead) < XW_VERTEX_CLEARANCE_M;
    if (!isStraight)
        path.push_back(foot.lead);
    path.push_back(foot.p);
    float total = 0;
    for (size_t i = 1; i < path.size(); ++i)
        total += distance(path[i - 1], path[i]);
    // Why a level line between the two ends and not the ground's height (the Web's connector is a street
    // on the terrain): over at most some 30 m a DEM pixel of the kerb or the ramp's own wall would put a
    // hump under the wheels right at the foot.
    float s = 0;
    const auto deck = roads[foot.piece];
    for (size_t i = 1; i < path.size(); ++i) {
        const float next = s + distance(path[i - 1], path[i]);
        Road r;
        r.deck = r.connector = true;
        r.a = path[i - 1];
        r.b = path[i];
        r.y0 = mix(y, foot.y, s / total);
        r.y1 = mix(y, foot.y, next / total);
        r.landA = i == 1;
        r.width = deck.width;
        r.forward = deck.forward;
        r.backward = 0;
        r.name = deck.name;
        r.limit = deck.limit;
        r.posted = deck.posted;
        // The ramp's own run: driving from one to the other is no merge (SignalLaw.cpp addMerges).
        r.run = deck.run;
        s = next;
        if (!foot.start) {
            std::swap(r.a, r.b);
            std::swap(r.y0, r.y1);
            std::swap(r.landA, r.landB);
        }
        roads.push_back(std::move(r));
    }
}
// Rule (c): the street crossing the ramp nearest its end, within SITE_END_REACH_M along it: one node there in
// both, no connector (expresswayRoads.ts joinInside). The node stands on the deck, at the deck's height,
// and the street is cut to it. Why not at the street's: a ramp climbing past the street would dip to it
// and up again within a station or two.
bool joinInside(vector<Road>& roads, const vector<size_t>& near, const Foot& foot) {
    const auto& end = roads[foot.piece];
    const float s = foot.start ? end.station : end.station + end.stationSpan;
    size_t piece = 0;
    std::optional<size_t> street;
    float share = 0, best = float(XW_SITE_END_REACH_M);
    for (size_t i = 0; i < roads.size(); ++i) {
        const auto& r = roads[i];
        const bool isOwn = r.deck && r.chunk == end.chunk;
        if (!isOwn)
            continue;
        for (const size_t j : near) {
            const auto hit = crossingOf(r.a, r.b, roads[j].a, roads[j].b);
            if (!hit)
                continue;
            const float along = std::abs(r.station + r.stationSpan * hit->first - s);
            const bool isNearer = along < best && isLevel(roads[j], hit->second, mix(r.y0, r.y1, hit->first));
            if (!isNearer)
                continue;
            best = along;
            piece = i;
            share = hit->first;
            street = j;
        }
    }
    if (!street)
        return false;
    // Off the piece's ends: Graph's split drops a piece under half a metre, and the ramp would end there.
    share = keptOffEnds(roads[piece], share);
    const auto p = mix(roads[piece].a, roads[piece].b, share);
    const float y = mix(roads[piece].y0, roads[piece].y1, share);
    cutStreet(roads, *street, p, y);
    // Both halves of the deck piece end on the street's node.
    auto back = roads[piece];
    back.station += back.stationSpan * share;
    back.stationSpan *= 1 - share;
    roads[piece].stationSpan *= share;
    roads.push_back(std::move(back));
    landPiece(roads, roads.size() - 1, true, p, y);
    landPiece(roads, piece, false, p, y);
    return true;
}
} // namespace
RampJoins joinRamps(vector<Road>& roads, const DeckIndex& decks) {
    RampJoins out;
    const auto feet = feetOf(roads, decks);
    if (feet.empty())
        return out;
    Box streets;
    for (const auto& r : roads) {
        if (!isStreet(r))
            continue;
        streets.add(r.a);
        streets.add(r.b);
    }
    for (const auto& foot : feet) {
        // An end outside the loaded streets is not joined, nor reported: its street is not loaded.
        const bool isLoaded = streets.contains(foot.p, -float(XW_EXTENT_MARGIN_M));
        if (!isLoaded)
            continue;
        vector<size_t> near;
        const float reach = float(XW_LEAD_M + XW_RAMP_REACH_M);
        for (size_t i = 0; i < roads.size(); ++i) {
            const auto& r = roads[i];
            const bool isNear =
                isStreet(r) && distance(foot.p, nearest(foot.p, r.a, r.b)) <= reach + r.width * .5f;
            if (isNear)
                near.push_back(i);
        }
        const bool hasHeading = length(foot.out) > .5f;
        const auto ahead = hasHeading ? nearestAhead(roads, near, foot) : Ahead{};
        if (ahead.join) {
            joinAhead(roads, foot, *ahead.join);
            ++out.ahead;
            continue;
        }
        const bool isJoinedInside = hasHeading && joinInside(roads, near, foot);
        if (isJoinedInside) {
            ++out.inside;
            continue;
        }
        if (ahead.nearest) {
            joinAhead(roads, foot, *ahead.nearest);
            ++out.steep;
            continue;
        }
        out.unattached.push_back({foot.run, foot.start});
    }
    return out;
}
} // namespace tokyo
