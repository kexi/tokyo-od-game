#include "ExpresswayWarp.hpp"
#include "ExpresswayRules.hpp"
#include <algorithm>
#include <chrono>
#include <queue>
#include <unordered_set>

namespace tokyo {
namespace {
using namespace rules;
// A deck piece of chunk `chunk` a car may be put on: open, and with a lane its way.
bool isLandable(const Road& road, int chunk) {
    return road.deck && road.chunk == chunk && !road.closed() && road.forward > 0;
}
// Whether `road` is a deck piece of run `run`.
bool isOfRun(const City& city, const Road& road, const string& run) {
    const bool hasChunk = road.deck && road.chunk >= 0 && road.chunk < int(city.decks.chunks.size());
    return hasChunk && city.decks.chunks[size_t(road.chunk)].run == run;
}
// s along the chunk kept END_CLEARANCE_M off its ends, its middle when it is shorter than twice that
// (expresswayWarp.ts keptOffEnds). Why the chunk's ends and not the piece's: the Web's segment is the
// chunk, and the Mac cuts it into pieces at every station; 2 m off a piece's end would be anywhere.
double keptOffEnds(const DeckChunk& chunk, double s) {
    const bool isShort = chunk.s1 - chunk.s0 < 2. * XW_END_CLEARANCE_M;
    if (isShort)
        return (chunk.s0 + chunk.s1) * .5;
    return std::clamp(s, chunk.s0 + XW_END_CLEARANCE_M, chunk.s1 - XW_END_CLEARANCE_M);
}
// The open pieces of chunk `chunk` a car may be put on.
vector<int> landablePieces(const City& city, int chunk) {
    vector<int> pieces;
    const auto& roads = city.graph.roads;
    for (size_t id = 0; id < roads.size(); ++id)
        if (isLandable(roads[id], chunk))
            pieces.push_back(int(id));
    return pieces;
}
// The car at run distance `s` on one of `pieces` (a chunk's), in the left lane facing the way the chunk
// runs: on the piece that holds s, or empty when no piece holds it or a wall stands there.
Match laneAt(const City& city, const vector<int>& pieces, double s) {
    for (const int id : pieces) {
        const auto& road = city.graph.roads[size_t(id)];
        // A centimetre either way: the stations are floats on the piece and doubles on the chunk.
        const bool holds = s >= road.station - .01 && s <= double(road.station) + road.stationSpan + .01;
        if (!holds)
            continue;
        const float share = road.stationSpan > 0 ? float((s - road.station) / road.stationSpan) : .5f;
        const float along = saturate(share) * road.length();
        const auto q = road.lanePoint(1, along, 0);
        const auto d = road.direction(1);
        if (city.collision(q, d, road.height(q)))
            return {};
        return {{id, 1}, q, 0, along, road.laneOffset(1, 0)};
    }
    return {};
}
Match laneAt(const City& city, int chunk, double s) {
    return laneAt(city, landablePieces(city, chunk), s);
}
// How far along the chunk, either way from the point nearest the car, a point clear of walls is looked
// for (steps), and how long a step is (m). Why walk at all, not the Web's put-back without a look at walls
// (main.ts placeOnStreet): the Mac's sweep finds the car inside the wall and leaves it stuck there, and the
// old "next nearest piece" fell back on the same run distance, so R dropped the car to the street below (the
// stand-in town's building across the deck 47 m on from 芝公園出口). Why 100 m and not the whole chunk: past
// that the car would be put where the player never stood; the street is the honest answer.
constexpr int clearSteps = 100;
constexpr double clearStepM = 1;
// The chunk's run distance at the point of piece `road` nearest `p`.
double runDistance(const Road& road, Point p) {
    return road.station + double(fraction(p, road.a, road.b)) * road.stationSpan;
}
} // namespace
const char* landingName(Landing landing) {
    switch (landing) {
    case Landing::Deck:
        return "deck";
    case Landing::Approach:
        return "approach";
    case Landing::Connector:
        return "connector";
    case Landing::Ramp:
        return "ramp";
    case Landing::Main:
        return "main";
    case Landing::Street:
        break;
    }
    return "street";
}
bool isHeldAt(Landing landing) {
    return landing == Landing::Deck || landing == Landing::Ramp || landing == Landing::Main;
}
Match deckLaneAt(const City& city, int road, Point p) {
    const auto& piece = city.graph.roads.at(size_t(road));
    if (piece.chunk < 0 || piece.chunk >= int(city.decks.chunks.size()))
        return {};
    const auto& chunk = city.decks.chunks[size_t(piece.chunk)];
    const auto pieces = landablePieces(city, piece.chunk);
    const double nearestS = keptOffEnds(chunk, runDistance(piece, p));
    const double first = keptOffEnds(chunk, chunk.s0), last = keptOffEnds(chunk, chunk.s1);
    // Behind before ahead at the same distance: the car came from behind, where the deck was open; ahead
    // would put it beyond the wall it stopped against.
    for (int k = 0; k <= clearSteps; ++k)
        for (const double way : {-1., 1.}) {
            const bool isRepeat = k == 0 && way > 0;
            const double s = nearestS + way * k * clearStepM;
            const bool isOffChunk = s < first - 1e-6 || s > last + 1e-6;
            if (isRepeat || isOffChunk)
                continue;
            auto m = laneAt(city, pieces, s);
            if (!m)
                continue;
            m.gap = distance(m.p, p);
            return m;
        }
    return {};
}
Match deckLanding(const City& city, int chunk, Point p) {
    if (chunk < 0 || chunk >= int(city.decks.chunks.size()))
        return {};
    // The chunk's piece nearest p, then along the chunk where a wall stands there (deckLaneAt). Why not
    // the next nearest piece as before: its nearest point falls back on the same run distance (the
    // chunk's ends, not the piece's, bound it), so it stood in the same wall.
    int nearestPiece = -1;
    float best = 0;
    const auto& roads = city.graph.roads;
    for (size_t id = 0; id < roads.size(); ++id) {
        if (!isLandable(roads[id], chunk))
            continue;
        const float gap = distance(p, nearest(p, roads[id].a, roads[id].b));
        const bool isNearer = nearestPiece < 0 || gap < best;
        if (!isNearer)
            continue;
        best = gap;
        nearestPiece = int(id);
    }
    if (nearestPiece < 0)
        return {};
    return deckLaneAt(city, nearestPiece, p);
}
namespace {
// The deck piece at run `run`'s ground end by the entrance's point `foot`, that a car climbs from there:
// the run's chunk start within GROUND_END_REACH_M of it, -1 when there is none or the end nearest is the
// ramp's top.
int groundPiece(const City& city, const string& run, Point foot) {
    float best = XW_GROUND_END_REACH_M;
    int piece = -1;
    const auto& roads = city.graph.roads;
    for (size_t id = 0; id < roads.size(); ++id) {
        const auto& road = roads[id];
        const bool isOwn = isOfRun(city, road, run);
        if (!isOwn)
            continue;
        const auto& c = city.decks.chunks[size_t(road.chunk)];
        const bool startsChunk = std::abs(road.station - c.s0) < .01;
        const bool endsChunk = std::abs(double(road.station) + road.stationSpan - c.s1) < .01;
        for (const auto& [end, up] : {std::pair{road.a, true}, std::pair{road.b, false}}) {
            const bool isChunkEnd = up ? startsChunk : endsChunk;
            const float d = distance(end, foot);
            if (!isChunkEnd || d >= best)
                continue;
            best = d;
            piece = up ? int(id) : -1;
        }
    }
    return piece;
}
// s along a piece of street or connector kept END_CLEARANCE_M off its ends, or its middle.
float keptOffEnds(const Road& road, float s) {
    const bool isShort = road.length() < 2 * XW_END_CLEARANCE_M;
    if (isShort)
        return road.length() * .5f;
    return clamp(s, float(XW_END_CLEARANCE_M), road.length() - float(XW_END_CLEARANCE_M));
}
float degreesBetween(Point a, Point b) {
    return float(std::acos(clamp(dot(a, b), -1.f, 1.f)) / rad);
}
// A leg of node `node` a car may drive into it by: a street, open and with a lane that way.
bool arrivesBy(const Road& road, Step leg) {
    const bool isStreet = road.layer() == 0 && road.envelope() >= XW_LANE_WIDE_M;
    return isStreet && !road.closed() && road.lanes(-leg.sign) > 0;
}
// The street of `node` that a car may drive in by turning least onto `onward`, as the way it is driven.
struct WayIn {
    Step step;
    float turn = 360;
};
WayIn straightestInto(const Graph& graph, int node, Point onward, int except) {
    WayIn best;
    for (const auto leg : graph.nodes[size_t(node)].out) {
        const auto& road = graph.roads[size_t(leg.edge)];
        const bool isCandidate = leg.edge != except && arrivesBy(road, leg);
        if (!isCandidate)
            continue;
        const float turn = degreesBetween(road.direction(-leg.sign), onward);
        if (turn < best.turn)
            best = {{leg.edge, -leg.sign}, turn};
    }
    return best;
}
// The car `before` metres back from the end of `way`: on it, or on the street it comes from, the
// straightest one within STRAIGHT_ON_DEG. Why not cut at the piece's start: the graph cuts a wide street
// at every crossing, and a car put 2 m off a short piece's start stood in the crossing behind.
Match backFrom(const City& city, Step way, float before, bool rightLane) {
    const auto& graph = city.graph;
    float left = before;
    for (int hop = 0; hop < XW_MAX_BACK_HOPS; ++hop) {
        const auto& road = graph.roads[size_t(way.edge)];
        const bool fits = left <= road.length() - XW_END_CLEARANCE_M;
        if (fits)
            break;
        const auto behind =
            straightestInto(graph, road.endNode(-way.sign), road.direction(way.sign), way.edge);
        const bool isStraight = behind.step && behind.turn <= XW_STRAIGHT_ON_DEG;
        if (!isStraight)
            break;
        left -= road.length();
        way = behind.step;
    }
    const auto& road = graph.roads[size_t(way.edge)];
    const float along = keptOffEnds(road, road.length() - left);
    const int lane = rightLane ? road.lanes(way.sign) - 1 : 0;
    const auto p = road.lanePoint(way.sign, along, lane);
    if (!city.carFits(p, road.direction(way.sign), road.height(p), true))
        return {};
    return {way, p, 0, along, road.laneOffset(way.sign, lane)};
}
} // namespace
Match rampLanding(const City& city, const string& run, Point foot) {
    const int piece = groundPiece(city, run, foot);
    if (piece < 0)
        return {};
    const int chunk = city.graph.roads[size_t(piece)].chunk;
    const auto& c = city.decks.chunks[size_t(chunk)];
    auto m = laneAt(city, chunk, keptOffEnds(c, c.s0 + XW_END_CLEARANCE_M));
    if (m)
        m.gap = distance(m.p, foot);
    return m;
}
EntranceLanding entranceLanding(const City& city, const string& run, Point foot) {
    const int ground = groundPiece(city, run, foot);
    if (ground < 0)
        return {};
    const auto& graph = city.graph;
    const auto& roads = graph.roads;
    // The ramp's path from its ground end, nearest first: back along the connector to the street, and up
    // its own deck within the foot (a street crossing it there is joined on the deck, RampJoin.cpp).
    struct Visit {
        float distance = 0;
        int node = -1;
        // The way a car goes on from the node, up the ramp.
        Point onward;
    };
    const auto isFarther = [](const Visit& a, const Visit& b) { return a.distance > b.distance; };
    std::priority_queue<Visit, vector<Visit>, decltype(isFarther)> queue(isFarther);
    std::unordered_set<int> seen{roads[size_t(ground)].from};
    queue.push({0, roads[size_t(ground)].from, roads[size_t(ground)].direction()});
    // The connector's piece farthest from the foot, for where no street may be driven in by.
    std::optional<Step> streetEnd;
    float streetEndAt = 0;
    while (!queue.empty()) {
        const auto at = queue.top();
        queue.pop();
        const auto way = straightestInto(graph, at.node, at.onward, -1);
        if (way.step) {
            const float before = clamp(float(XW_APPROACH_REACH_M) - at.distance, float(XW_MIN_APPROACH_M),
                                       float(XW_APPROACH_M));
            const auto arriving = roads[size_t(way.step.edge)].direction(way.step.sign);
            // Seen from above (x east, z south), positive is a turn to the right.
            const bool isRight = cross(arriving, at.onward) > 0;
            const bool rightLane = isRight && way.turn > XW_TURN_DEG;
            return {backFrom(city, way.step, before, rightLane), Landing::Approach, rightLane};
        }
        for (const auto leg : graph.nodes[size_t(at.node)].out) {
            const auto& road = roads[size_t(leg.edge)];
            const int other = road.endNode(leg.sign);
            const float d = at.distance + road.length();
            const bool isBackAlong = road.connector && leg.sign < 0 && d <= XW_CONNECTOR_REACH_M;
            const bool isUpDeck = isOfRun(city, road, run) && leg.sign > 0 && d <= XW_FOOT_REACH_M;
            const bool isWalked = (isBackAlong || isUpDeck) && !seen.contains(other);
            if (!isWalked)
                continue;
            seen.insert(other);
            queue.push({d, other, road.direction()});
            const bool isFarthest = isBackAlong && d > streetEndAt;
            if (isFarthest) {
                streetEnd = Step{leg.edge, 1};
                streetEndAt = d;
            }
        }
    }
    if (!streetEnd)
        return {};
    const auto& road = roads[size_t(streetEnd->edge)];
    const float along = keptOffEnds(road, float(XW_END_CLEARANCE_M));
    const auto p = road.lanePoint(1, along, 0);
    const bool fits = city.carFits(p, road.direction(), road.height(p), false);
    if (!fits)
        return {};
    return {{*streetEnd, p, 0, along, road.laneOffset(1, 0)}, Landing::Connector, false};
}
namespace {
Arrival planArrival(const Catalog& catalog, const City& city, const Place& place) {
    const bool isSpot = place.spot >= 0 && place.spot < int(catalog.expressway.size());
    if (!isSpot)
        return {city.spawn(place.p)};
    const auto& spot = catalog.expressway[size_t(place.spot)];
    const auto onDeck = [&] { return deckLanding(city, city.decks.chunk(spot.xid), spot.p); };
    Arrival out;
    const bool viaRamp = spot.role == DeckSpot::Role::Entrance && !place.direct && spot.approach;
    if (viaRamp) {
        const auto before = entranceLanding(city, spot.approach->run, spot.approach->p);
        if (before.match) {
            out.match = before.match;
            out.landing = before.landing;
            out.rightLane = before.rightLane;
            return out;
        }
        out.match = rampLanding(city, spot.approach->run, spot.approach->p);
        out.landing = Landing::Ramp;
        if (out.match)
            return out;
        // Why the main line here and not a second 移動 as the Web: the Web's car waits at the ramp's foot
        // with only 400 m of colliders round it, and the main line's point can be 470 m on (汐留入口);
        // the Mac's city reaches City::radius round the foot, so the deck is already there.
        out.missedApproach = true;
        out.landing = Landing::Main;
    } else
        out.landing = Landing::Deck;
    out.match = onDeck();
    if (out.match)
        return out;
    out.missedDeck = true;
    out.landing = Landing::Street;
    out.match = city.spawn(place.p);
    return out;
}
} // namespace
Arrival arrivalFor(const Catalog& catalog, const City& city, const Place& place) {
    const auto began = std::chrono::steady_clock::now();
    auto out = planArrival(catalog, city, place);
    out.durationUs =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    return out;
}
} // namespace tokyo
