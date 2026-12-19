#include "Checks.hpp"
#include "Game.hpp"
#include <functional>

using namespace tokyo;
namespace {
constexpr float dt = 1.f / Game::frequency;

Road street(Point a, Point b, float width, int lanes, int limit = 40) {
    Road road;
    road.a = a;
    road.b = b;
    road.width = width;
    road.forward = road.backward = lanes;
    road.limit = limit;
    return road;
}
City network(vector<Road> roads) {
    City city;
    city.graph.build(std::move(roads));
    city.indexRoadSurfaces();
    return city;
}
const Road& roadAt(const City& city, Point p) {
    return city.graph.roads[city.graph.locate(p, 5).step.edge];
}
void prepare(Game& g) {
    g.prefs.traffic = false;
    g.prefs.rules = true;
    g.traffic = {};
    g.setScreen(Screen::Road);
    g.driver = {};
}
// Drive by hand along `path` between two distances at `kmh`, with the indicator `indicator` gives.
void driveAlong(Game& g, const Route& path, float from, float to, float kmh,
                const std::function<int(float)>& indicator) {
    auto& d = g.driver;
    const float v = kmh / 3.6f;
    const int ticks = int((to - from) / (v * dt));
    for (int tick = 0; tick < ticks; ++tick) {
        const float s = from + float(tick) * v * dt;
        d.car.p = path.sample(s);
        d.car.yaw = yawOf(path.tangent(s));
        d.speed = v;
        d.lateralSpeed = d.yawRate = 0;
        d.indicator = indicator(s);
        d.indicatorTurn = 0;
        g.update(dt);
    }
}
int countOmissions(const Game& g) {
    return int(std::count_if(g.tickets.begin(), g.tickets.end(),
                             [](const Ticket& t) { return t.kind == law::Kind::signalOmission; }));
}
// A crossing of two-way streets at the origin, approached from the south (heading +z; +x is left).
City crossing() {
    return network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {0, 200}, 7, 1),
                    street({0, 0}, {200, 0}, 7, 1), street({0, 0}, {-200, 0}, 7, 1)});
}

void checkTable() {
    std::set<string> ids;
    for (int k = 0; k < int(law::Kind::speed); ++k) {
        const auto kind = law::Kind(k);
        const auto rows = std::count_if(std::begin(law::table), std::end(law::table),
                                        [&](const law::Spec& spec) { return spec.kind == kind; });
        require(rows == 1, "every violation but speed has one row of the Web table");
        ids.insert(lawSpec(kind).id);
    }
    require(ids.size() == std::size(law::table), "no two rows of the table share an id");
}

void checkTurnClasses() {
    // heading(yaw) turns to the left (left(heading(0)) = heading(90°)) as yaw grows.
    const auto at = [](float degrees) { return turnClass(heading(0), heading(degrees * float(rad))); };
    require(turnDegrees(heading(0), heading(float(rad) * 30)) > 29.9f,
            "a heading to the left has a positive angle");
    require(at(22) == Turn::Straight && at(22.5f) == Turn::SlightLeft && at(50) == Turn::SlightLeft &&
                at(50.5f) == Turn::Left && at(150) == Turn::Left && at(150.5f) == Turn::Uturn,
            "the left bands split at 22, 50 and 150 degrees as classifyTurn does");
    require(at(-22) == Turn::Straight && at(-22.5f) == Turn::SlightRight && at(-50.5f) == Turn::Right &&
                at(-150.5f) == Turn::Uturn,
            "the right bands mirror the left ones");
    require(signalSide(Turn::SlightRight) == 0 && signalSide(Turn::SlightLeft) == -1,
            "a slight bend to the right needs no indicator, one to the left does");
    require(signalSide(at(160)) == 1 && signalSide(at(-160)) == 1,
            "a U-turn either way needs the right indicator");
}

void checkManualTurn(const Catalog& catalog) {
    const auto city = crossing();
    const auto route = city.graph.plan({1.75f, -150}, {0, 1}, {150, -1.75f});
    require(!route.empty(), "the crossing can be turned left at");
    const float node = route.project({0, 0});
    const auto drive = [&](const std::function<int(float)>& indicator, float slowFrom = 1e9f) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, route, 0, std::min(slowFrom, route.length() - 5), 30, indicator);
        if (slowFrom < route.length())
            driveAlong(*g, route, slowFrom, route.length() - 5, 5, indicator);
        return g;
    };
    const auto none = drive([](float) { return 0; });
    require(none->tickets.size() == 1 && countOmissions(*none) == 1,
            "a left turn with no indicator is booked once");
    const auto& ticket = none->tickets.front();
    require(ticket.detail == "左折の合図なし" && ticket.signal && ticket.signal->turnDegrees &&
                *ticket.signal->turnDegrees > 50 && ticket.signal->fromNodeM &&
                *ticket.signal->fromNodeM > 25 && ticket.signal->watchedS && !ticket.signal->leftAgoS,
            "the ticket says which turn missed its indicator and records the watch");
    const auto early = drive([&](float s) { return s > node - 40 && s < node + 2 ? -1 : 0; });
    require(early->tickets.empty(), "an indicator on before the watch began and through it is enough");
    const auto crawl = drive([&](float s) { return s > node - 30 && s < node + 3 ? -1 : 0; }, node + 3);
    require(crawl->tickets.empty(), "an indicator given during the watch still counts more than 6 s later");
}

void checkSlightRight(const Catalog& catalog) {
    // A two-lane-each-way street goes on 30° to the right; a side street leaves to the left.
    const Point bend{-std::sin(30 * float(rad)), std::cos(30 * float(rad))};
    const auto city = network({street({0, -200}, {0, 0}, 14, 2, 60), street({0, 0}, bend * 200, 14, 2, 60),
                               street({0, 0}, {200, 0}, 7, 1)});
    const auto& on = roadAt(city, bend * 100);
    const auto& approach = roadAt(city, {0, -100});
    const int sign = dot(on.direction(), bend) > 0 ? 1 : -1;
    const int north = dot(approach.direction(), {0, 1}) > 0 ? 1 : -1;
    Route path;
    for (int z = -120; z < 0; ++z)
        path.append({approach.laneOffset(north, 0), float(z)});
    for (int metre = 1; metre < 80; ++metre) {
        const float s = float(metre);
        const float lane =
            s < 18 ? mix(on.laneOffset(sign, 0), on.laneOffset(sign, 1), s / 18) : on.laneOffset(sign, 1);
        path.append(bend * s + left(bend) * lane);
    }
    Game g(catalog, city);
    prepare(g);
    driveAlong(g, path, 0, path.length() - 2, 30, [](float) { return 0; });
    require(g.tickets.empty(),
            "crossing a lane line within 25 m of a slight right bend is the turn, not a lane change");
}

// A straight street of two lanes each way; the path moves from lane 0 to lane 1 over 20 m.
Route laneChangePath(const Road& road) {
    Route path;
    for (int metre = 100; metre < 400; ++metre) {
        const float s = float(metre);
        const float t = clamp((s - 200) / 20, 0.f, 1.f);
        path.append(road.lanePoint(1, s) +
                    left(road.direction()) *
                        (mix(road.laneOffset(1, 0), road.laneOffset(1, 1), t) - road.laneOffset(1, 0)));
    }
    return path;
}

void checkManualLaneChange(const Catalog& catalog) {
    const auto city = network({street({0, -400}, {0, 400}, 14, 2, 60)});
    const auto path = laneChangePath(city.graph.roads.front());
    const auto drive = [&](float kmh, int indicator) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, path, 0, path.length() - 1, kmh,
                   [&](float s) { return s > 60 && s < 130 ? indicator : 0; });
        return g;
    };
    const auto none = drive(30, 0);
    const auto& tickets = none->tickets;
    require(tickets.size() == 1 && tickets.front().detail == "進路変更の合図なし" && tickets.front().signal &&
                tickets.front().signal->laneFrom == 0 && tickets.front().signal->laneTo == 1,
            "a lane change at 30 km/h with no indicator is booked with the lanes it crossed");
    require(drive(30, 1)->tickets.empty(), "the right indicator before moving right is enough");
    require(drive(10, 0)->tickets.empty(), "no lane is counted at 10 km/h");
}

void checkRenumbering(const Catalog& catalog) {
    // The second survey has the same street one lane over, with the same edge number.
    const auto first = network({street({0, -400}, {0, 400}, 14, 2, 60)});
    const auto& road = first.graph.roads.front();
    const auto second = network({street({road.laneWidth(1), -400}, {road.laneWidth(1), 400}, 14, 2, 60)});
    Route path;
    for (int metre = 100; metre < 300; ++metre)
        path.append(road.lanePoint(1, float(metre)));
    Game g(catalog, first);
    prepare(g);
    driveAlong(g, path, 0, 50, 30, [](float) { return 0; });
    g.changeCity(second);
    driveAlong(g, path, 50, 120, 30, [](float) { return 0; });
    require(g.tickets.empty(), "a lane held on an edge of the old survey is not compared with the new one");
}

struct PilotTrace {
    vector<Point> at;
    vector<int> signal;
    vector<float> along;
    // Where the pilot planned to signal when it set off (the route is gone once it arrives).
    vector<SignalSpan> spans;
};
// Drive by autopilot from `start` to `goal`; the car's position, route distance and indicator each tick.
PilotTrace pilotTo(Game& g, Point start, Point dir, Point goal, float seconds = 90) {
    g.prefs.traffic = false;
    g.traffic = {};
    g.reset(start, dir);
    g.setScreen(Screen::Road);
    g.guideTo({goal, "終点", "point", ""});
    g.action(Action::Pilot);
    require(g.automatic && !g.guide.route.empty(), "the test route can be driven by the pilot");
    PilotTrace trace;
    trace.spans = g.guide.signals;
    for (int tick = 0; tick < int(seconds * Game::frequency) && g.automatic; ++tick) {
        g.update(dt);
        trace.at.push_back(g.driver.car.p);
        trace.signal.push_back(g.pilotSignal);
        trace.along.push_back(g.guide.along);
    }
    return trace;
}
// Whether the pilot showed `side` from SIGNAL_BEFORE before `node` until the turn is judged
// TURN_JUDGED_M past it. The car is past the node once it has gone through the junction (within
// 8 m of the node). A metre's margin each end for the 1 m preview step.
bool signalledThrough(const PilotTrace& trace, Point node, int side) {
    bool past = false;
    for (size_t i = 0; i < trace.at.size(); ++i) {
        const Point p = trace.at[i];
        const float gap = distance(p, node);
        past |= gap < 8;
        const bool within = past ? gap < law::turnJudgedM - 1 : gap < law::signalBeforeM - 1;
        if (within && trace.signal[i] != side)
            return false;
        if (past && gap > law::turnJudgedM + 1)
            return true;
    }
    return false;
}

void checkPilotTurns(const Catalog& catalog) {
    {
        const Point bend{std::sin(30 * float(rad)), std::cos(30 * float(rad))};
        const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, bend * 200, 7, 1),
                                   street({0, 0}, {-200, 0}, 7, 1)});
        Game g(catalog, city);
        const auto trace = pilotTo(g, {1.75f, -120}, {0, 1}, bend * 120 + left(bend) * 1.75f);
        require(g.tickets.empty() && signalledThrough(trace, {0, 0}, -1),
                "the pilot signals a 30° bend to the left at a junction from 30 m before it");
    }
    {
        // A wide crossing: two 45° bends 12 m apart, each at a junction, make one right turn.
        const Point diagonal{-std::sqrt(.5f), std::sqrt(.5f)}, second = diagonal * 12;
        const auto city =
            network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, second, 7, 1),
                     street(second, second + Point{-200, 0}, 7, 1), street({0, 0}, {200, 0}, 7, 1),
                     street(second, second + Point{0, 200}, 7, 1)});
        Game g(catalog, city);
        const auto trace = pilotTo(g, {1.75f, -120}, {0, 1}, second + Point{-120, 1.75f});
        require(g.tickets.empty() && signalledThrough(trace, {0, 0}, 1),
                "two 45° bends of one wide crossing are signalled as the right turn the check sees");
    }
    {
        // Two left turns 80 m apart: the second indicator is not cancelled by the first turn's wheel.
        const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {80, 0}, 7, 1),
                                   street({80, 0}, {80, -200}, 7, 1), street({0, 0}, {0, 200}, 7, 1),
                                   street({80, 0}, {280, 0}, 7, 1)});
        Game g(catalog, city);
        const auto trace = pilotTo(g, {1.75f, -120}, {0, 1}, {78.25f, -120});
        require(g.tickets.empty() && signalledThrough(trace, {0, 0}, -1) &&
                    signalledThrough(trace, {80, 0}, -1),
                "both of two left turns 80 m apart are signalled");
    }
}

void checkPilotLaneChange(const Catalog& catalog) {
    // planDrive keeps to one lane of each street, so the path across a lane line is installed by hand:
    // lane 0 for 150 m, across to lane 1 over 40 m, then lane 1, all on one edge.
    const auto city = network({street({0, -400}, {0, 400}, 14, 2, 60)});
    const auto& road = city.graph.roads.front();
    Route path;
    for (int metre = 50; metre < 450; ++metre) {
        const float s = float(metre);
        const float t = clamp((s - 200) / 40, 0.f, 1.f);
        path.append(road.start(1) + road.direction() * s +
                        left(road.direction()) * mix(road.laneOffset(1, 0), road.laneOffset(1, 1), t),
                    {0, 1});
    }
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.traffic = {};
    g.reset(path.path.front(), road.direction());
    g.setScreen(Screen::Road);
    g.guideTo({path.path.back(), "終点", "point", ""});
    g.action(Action::Pilot);
    g.guide.install(city, path);
    g.guide.signals = previewSignals(city.graph, g.guide.route, SignalLaw{}, 0);
    const auto& spans = g.guide.signals;
    const auto change = std::find_if(spans.begin(), spans.end(),
                                     [](const SignalSpan& s) { return s.cause == SignalSpan::Changing; });
    require(change != spans.end() && change->side == 1,
            "the preview finds the move right across a lane line");
    const float at = change->at;
    bool signalled = true, crossed = false;
    for (int tick = 0; tick < 60 * Game::frequency && g.automatic; ++tick) {
        g.update(dt);
        const bool before = g.guide.along > at - law::signalBeforeM + 1 && g.guide.along < at;
        signalled &= !before || g.pilotSignal == 1;
        crossed |= g.guide.along > at + 5;
    }
    require(crossed && signalled && g.tickets.empty(),
            "the pilot signals a lane change from 30 m before the line");
}

void checkMoveOff(const Catalog& catalog) {
    auto city = straightRoad();
    const auto& road = city.graph.roads.front();
    {
        Game g(catalog, city);
        const auto start = road.lanePoint(1, 200);
        g.prefs.traffic = false;
        g.traffic = {};
        g.reset(start, road.direction());
        g.setScreen(Screen::Road);
        g.guideTo({road.lanePoint(1, 500), "終点", "point", ""});
        g.action(Action::Pilot);
        bool held = true;
        for (int tick = 0; tick < int((law::signalLeadS - .1f) * Game::frequency); ++tick) {
            g.update(dt);
            held &= g.pilotSignal == 1 && g.driver.groundSpeed() < .05f;
        }
        require(held, "moving off, the pilot gives the right indicator for 3 s and waits");
        for (int tick = 0; tick < int(1.5f * Game::frequency); ++tick)
            g.update(dt);
        require(g.driver.speed > 1 && g.tickets.empty(), "then it moves off");
    }
    {
        // A stop line 10 m ahead: it only goes on, as at a stop line or in a queue.
        const auto line = road.lanePoint(1, 212);
        city.graph.stops.push_back({line, road.direction(), 3.5f, -1, false, {}, 0, {0, 1}});
        city.graph.stopGrid.add(int(city.graph.stops.size()) - 1, line, line);
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.traffic = {};
        g.reset(road.lanePoint(1, 200), road.direction());
        g.setScreen(Screen::Road);
        g.guideTo({road.lanePoint(1, 500), "終点", "point", ""});
        g.action(Action::Pilot);
        require(!g.guide.lines.empty(), "the stop line is on the route");
        bool signalled = false;
        for (int tick = 0; tick < Game::frequency; ++tick) {
            g.update(dt);
            signalled |= g.pilotSignal == 1;
        }
        require(!signalled && g.driver.speed > .3f,
                "with a stop line within 15 m the pilot moves off at once");
    }
    {
        // Queued behind a car (no 合図: it only goes on), a new survey re-plans the same trip. Once the
        // car ahead has gone the pilot goes on at once, as a new survey sets no new route.
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.traffic = {};
        g.reset(road.lanePoint(1, 100), road.direction());
        g.setScreen(Screen::Road);
        g.guideTo({road.lanePoint(1, 500), "終点", "point", ""});
        g.action(Action::Pilot);
        auto& lead = g.traffic.cars.emplace_back();
        lead.parked = true;
        lead.pose = g.driver.car;
        lead.pose.p += g.direction() * 5.5f;
        for (int tick = 0; tick < Game::frequency; ++tick)
            g.update(dt);
        g.changeCity(city);
        g.traffic.cars.clear();
        bool signalled = false;
        for (int tick = 0; tick < Game::frequency; ++tick) {
            g.update(dt);
            signalled |= g.pilotSignal == 1;
        }
        require(g.automatic && !signalled && g.driver.speed > .3f,
                "a new survey does not arm the 合図 of moving off");
    }
}

void checkMerge(const Catalog& catalog) {
    // A one-way ramp (run 2) joins a one-way main line (run 1) from its left.
    auto trunk = [](Point a, Point b) {
        Road r = street(a, b, 7, 1, 60);
        r.backward = 0;
        r.run = 1;
        return r;
    };
    Road ramp = street({40, -200}, {0, 0}, 5, 1, 40);
    ramp.backward = 0;
    ramp.run = 2;
    const auto city = network({trunk({0, -300}, {0, 0}), trunk({0, 0}, {0, 300}), ramp});
    Game g(catalog, city);
    const Point along = unit(Point{-40, 200});
    const auto trace = pilotTo(g, Point{40, -200} + along * 50 + left(along) * .5f, along, {0, 200}, 60);
    const auto& spans = trace.spans;
    const auto merge = std::find_if(spans.begin(), spans.end(),
                                    [](const SignalSpan& s) { return s.cause == SignalSpan::Merging; });
    require(merge != spans.end() && merge->side == 1, "a merge from the left of the main line signals right");
    bool signalled = true, reached = false;
    for (size_t i = 0; i < trace.at.size(); ++i) {
        const bool before = trace.along[i] > merge->at - law::mergeSignalM + 1 && trace.along[i] < merge->at;
        reached |= before;
        signalled &= !before || trace.signal[i] == 1;
    }
    require(reached && signalled && g.tickets.empty(), "the pilot signals from 70 m before the merge node");
}
} // namespace

void checkSignals(const Catalog& catalog) {
    checkTable();
    checkTurnClasses();
    checkManualTurn(catalog);
    checkSlightRight(catalog);
    checkManualLaneChange(catalog);
    checkRenumbering(catalog);
    checkPilotTurns(catalog);
    checkPilotLaneChange(catalog);
    checkMoveOff(catalog);
    checkMerge(catalog);
}
