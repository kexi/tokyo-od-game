#include "ParkingLaw.hpp"
#include "Geometry.hpp"
#include "SignalLaw.hpp"

namespace tokyo {
Match parkedRoad(const Graph& graph, const Pose& car, int layer) {
    return graph.locate(car.p, law::parkedRoadM, {}, car.height, false, layer);
}

namespace {
// How far along the street a junction is looked for: past the reach of the widest crossing road there
// is (45 m, Tiles.cpp).
constexpr float junctionLookM = 40;

// How far the car at `m` is from the end of its road the way `sign`.
float toEnd(const Graph& graph, const Match& m, int sign) {
    return sign == m.step.sign ? graph.roads[m.step.edge].length() - m.along : m.along;
}
bool nearJunction(const Graph& graph, const Match& m) {
    for (const int sign : {-1, 1}) {
        const auto ahead = junctionAhead(graph, {m.step.edge, sign}, toEnd(graph, m, sign), junctionLookM);
        if (!ahead)
            continue;
        // Its side edge: the widest of the roads that meet there. Why not Node::radius: it is taken
        // before the streets are fitted to the survey.
        float widest = 0;
        for (const auto& leg : graph.nodes[ahead->node].out)
            widest = std::max(widest, graph.roads[leg.edge].width);
        if (ahead->metres < widest * .5f + law::noStoppingM)
            return true;
    }
    return false;
}
bool nearCrosswalk(const City& city, const Match& m) {
    const auto& graph = city.graph;
    constexpr float reach = law::crosswalkHalfM + law::noStoppingM;
    // Whether a crosswalk of the road `step` lies within reach, the road beginning `before` m from the car.
    const auto on = [&](Step step, float before) {
        const auto& road = graph.roads[step.edge];
        return std::any_of(city.crossings.begin(), city.crossings.end(), [&](const Crossing& crossing) {
            if (crossing.edge != step.edge)
                return false;
            const float along = dot(crossing.center() - road.start(step.sign), road.direction(step.sign));
            return std::abs(before + along) < reach;
        });
    };
    if (on(m.step, -m.along))
        return true;
    // And on the pieces the same street goes on to, which are one segment on the Web.
    for (const int sign : {-1, 1}) {
        float metres = toEnd(graph, m, sign);
        // Pieces are 0.5 m or longer (Navigation.cpp split), so this many reach any crosswalk in range.
        constexpr int pieces = int(reach / .5f) + 2;
        Step step = onward(graph, {m.step.edge, sign});
        for (int k = 0; k < pieces && step && metres < reach; ++k) {
            if (on(step, metres))
                return true;
            metres += graph.roads[step.edge].length();
            step = onward(graph, step);
        }
    }
    return false;
}
} // namespace

NoStopping noStoppingAt(const City& city, const Match& m, RuleClock at) {
    if (!m)
        return {};
    const auto& road = city.graph.roads[m.step.edge];
    return {nearJunction(city.graph, m), nearCrosswalk(city, m), road.inForce(rules::noStoppingCode, at)};
}

std::optional<law::Kind> parkingBan(const City& city, const Match& m, RuleClock at) {
    if (!m)
        return std::nullopt;
    const auto& road = city.graph.roads[m.step.edge];
    // On a deck the street below is not where the car stands, and no 監視員 walks there. Why not every
    // layer but the ground's: an underpass (layer -1) is a street of its own, which main.ts judges as
    // any other (only the expressway, `line.xid`, is let off), 規制 and all.
    const bool onDeck = road.deck;
    const bool onCarriageway = std::abs(m.side) < road.width * .5f;
    if (onDeck || !onCarriageway)
        return std::nullopt;
    const auto near = noStoppingAt(city, m, at);
    const bool noStopping = near.posted || near.junction || near.crossing;
    if (noStopping)
        return law::Kind::parkingNoStop;
    if (road.inForce(rules::noParkingCode, at))
        return law::Kind::parking;
    return std::nullopt;
}

float ParkingPatrol::delay(Point car) {
    return (law::patrolSoonestMs + random01(seedAt(car)) * law::patrolSpreadMs) / 1000;
}

std::optional<float> ParkingPatrol::left(float now) const {
    return until ? std::optional(std::max(0.f, *until - now)) : std::nullopt;
}
const char* ParkingPatrol::name(State state) {
    switch (state) {
    case State::Idle:
        return "idle";
    case State::Approaching:
        return "approaching";
    case State::Confirming:
        return "confirming";
    case State::Leaving:
        return "leaving";
    }
    return "idle";
}

void ParkingPatrol::leave(float now) {
    at = State::Leaving;
    until = now + (law::patrolLeaveM - law::patrolGoneM) / law::patrolWalkMps;
}

ParkingPatrol::Event ParkingPatrol::step(bool abandoned, Point car, float now) {
    if (at == State::Idle) {
        if (!abandoned) {
            until.reset();
            return Event::None;
        }
        if (!until)
            until = now + delay(car);
        if (now < *until)
            return Event::None;
        at = State::Approaching;
        until = now + (law::patrolFromM - law::patrolArrivedM) / law::patrolWalkMps;
        return Event::None;
    }
    const bool over = now >= *until;
    if (at == State::Leaving) {
        if (over)
            *this = {};
        return Event::None;
    }
    const bool confirming = at == State::Confirming;
    if (!abandoned) {
        leave(now);
        // Before their check began there was nothing to call off.
        return confirming ? Event::Aborted : Event::None;
    }
    if (!over)
        return Event::None;
    if (confirming) {
        leave(now);
        return Event::Ticketed;
    }
    at = State::Confirming;
    until = now + law::patrolStickerS;
    return Event::None;
}
} // namespace tokyo
