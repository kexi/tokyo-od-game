#include "Checks.hpp"
#include "Game.hpp"
#include "Schemas.hpp"
#include <functional>
#include <iostream>
#include <sstream>

using namespace tokyo;
namespace {
constexpr float dt = 1.f / Game::frequency;
// The log rows written while it lives (log() writes each to std::clog).
class LogCapture {
    std::ostringstream text;
    std::streambuf* previous;

  public:
    LogCapture() : previous(std::clog.rdbuf(text.rdbuf())) {}
    ~LogCapture() { std::clog.rdbuf(previous); }
    LogCapture(const LogCapture&) = delete;
    LogCapture& operator=(const LogCapture&) = delete;
    vector<Json> rows(const string& event) const {
        vector<Json> found;
        std::istringstream lines(text.str());
        for (string line; std::getline(lines, line);) {
            const auto row = Json::parse(line, nullptr, false);
            const bool wanted = row.is_object() && row.value("event", "") == event;
            if (wanted)
                found.push_back(row);
        }
        return found;
    }
};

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
    g.driver.belt = true;
}
// Drive by hand along `path` between two distances at `kmh`, with the indicator `indicator` gives
// (and the hazard lamps on with `hazards`).
void driveAlong(Game& g, const Route& path, float from, float to, float kmh,
                const std::function<int(float)>& indicator, bool hazards = false) {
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
        d.hazards = hazards;
        g.update(dt);
    }
}
const auto noIndicator = [](float) { return 0; };
// Whether each violation row in `rows` passes schemas/log.schema.json and carries a signal record.
bool signalRowsValid(const Catalog& catalog, const vector<Json>& rows) {
    const Schemas schemas(catalog.root / "schemas");
    return std::all_of(rows.begin(), rows.end(), [&](const Json& row) {
        return schemas.error("log", row).empty() && row.contains("signal") &&
               row.value("law", "") == "signalOmission";
    });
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
    const auto drive = [&](const std::function<int(float)>& indicator, float slowFrom = 1e9f,
                           bool hazards = false) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, route, 0, std::min(slowFrom, route.length() - 5), 30, indicator, hazards);
        if (slowFrom < route.length())
            driveAlong(*g, route, slowFrom, route.length() - 5, 5, indicator, hazards);
        return g;
    };
    std::unique_ptr<Game> none;
    vector<Json> rows;
    {
        const LogCapture log;
        none = drive(noIndicator);
        rows = log.rows("violation");
    }
    require(none->tickets.size() == 1 && countOmissions(*none) == 1,
            "a left turn with no indicator is booked once");
    const auto& ticket = none->tickets.front();
    require(ticket.detail == "左折の合図なし" && ticket.signal && ticket.signal->turnDegrees &&
                *ticket.signal->turnDegrees > 50 && ticket.signal->fromNodeM &&
                *ticket.signal->fromNodeM > 25 && ticket.signal->watchedS && !ticket.signal->leftAgoS,
            "the ticket says which turn missed its indicator and records the watch");
    require(rows.size() == 1 && signalRowsValid(catalog, rows),
            "the violation row of a turn passes the log schema with its signal record");
    const auto early = drive([&](float s) { return s > node - 40 && s < node + 2 ? -1 : 0; });
    require(early->tickets.empty(), "an indicator on before the watch began and through it is enough");
    const auto crawl = drive([&](float s) { return s > node - 30 && s < node + 3 ? -1 : 0; }, node + 3);
    require(crawl->tickets.empty(), "an indicator given during the watch still counts more than 6 s later");
    const auto hazards = drive(noIndicator, 1e9f, true);
    require(hazards->tickets.empty(), "the hazard lamps flash the left indicator too (carControls.ts lamps)");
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
    const auto drive = [&](float kmh, int indicator, bool hazards = false) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(
            *g, path, 0, path.length() - 1, kmh, [&](float s) { return s > 60 && s < 130 ? indicator : 0; },
            hazards);
        return g;
    };
    std::unique_ptr<Game> none;
    vector<Json> rows;
    {
        const LogCapture log;
        none = drive(30, 0);
        rows = log.rows("violation");
    }
    const auto& tickets = none->tickets;
    require(tickets.size() == 1 && tickets.front().detail == "進路変更の合図なし" && tickets.front().signal &&
                tickets.front().signal->laneFrom == 0 && tickets.front().signal->laneTo == 1,
            "a lane change at 30 km/h with no indicator is booked with the lanes it crossed");
    require(rows.size() == 1 && signalRowsValid(catalog, rows),
            "the violation row of a lane change passes the log schema with its signal record");
    require(drive(30, 1)->tickets.empty(), "the right indicator before moving right is enough");
    require(drive(10, 0)->tickets.empty(), "no lane is counted at 10 km/h");
    require(drive(30, 0, true)->tickets.empty(), "the hazard lamps flash the right indicator too");
}

void checkCooldown(const Catalog& catalog) {
    // Lane 0 to lane 1 at 200 m, and back to lane 0 `apart` seconds later at 30 km/h.
    const auto city = network({street({0, -600}, {0, 600}, 14, 2, 60)});
    const auto& road = city.graph.roads.front();
    const float v = 30 / 3.6f;
    const auto drive = [&](float apart) {
        Route path;
        const float back = 220 + apart * v;
        for (int metre = 100; metre < 1000; ++metre) {
            const float s = float(metre);
            const float t = clamp((s - 200) / 20, 0.f, 1.f) - clamp((s - back) / 20, 0.f, 1.f);
            path.append(road.lanePoint(1, s) +
                        left(road.direction()) *
                            (mix(road.laneOffset(1, 0), road.laneOffset(1, 1), t) - road.laneOffset(1, 0)));
        }
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, path, 0, path.length() - 1, 30, noIndicator);
        return countOmissions(*g);
    };
    require(drive(10) == 1, "a second missed indicator within 15 s of the first is not booked again");
    require(drive(20) == 2, "one 15 s after the first is");
}

void checkForgetting(const Catalog& catalog) {
    // The left indicator is on until 10 m before the crossing; there the car is placed again, or a
    // new day begins, and it turns left without it.
    const auto city = crossing();
    const auto route = city.graph.plan({1.75f, -150}, {0, 1}, {150, -1.75f});
    const float node = route.project({0, 0});
    const auto lamp = [&](float s) { return s < node - 10 ? -1 : 0; };
    const auto drive = [&](const std::function<void(Game&)>& between) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, route, 0, node - 10, 30, lamp);
        between(*g);
        driveAlong(*g, route, node - 10, route.length() - 5, 30, lamp);
        return countOmissions(*g);
    };
    require(drive([](Game&) {}) == 0, "the indicator 10 m before the crossing covers the turn");
    require(drive([&](Game& g) { g.reset(route.sample(node - 10), route.tangent(node - 10)); }) == 1,
            "placed again on the road, the car has given no indicator yet");
    require(drive([](Game& g) {
                g.action(Action::NextDay);
                g.relocation.reset();
                g.setScreen(Screen::Road);
            }) == 1,
            "on a new day the indicator of the day before is forgotten");
    // A jump (LAW_JUMP_M) from 10 m before the crossing onto the street to its left, heading along it.
    Game g(catalog, city);
    prepare(g);
    driveAlong(g, route, 0, node - 10, 30, noIndicator);
    Route east;
    for (int x = 100; x < 190; ++x)
        east.append({float(x), -1.75f});
    driveAlong(g, east, 0, east.length() - 1, 30, noIndicator);
    require(g.tickets.empty(),
            "after a jump the junction being gone through is forgotten, not judged a turn");
}

void checkWrongWay(const Catalog& catalog) {
    // Straight on through a junction of two nodes 12 m apart into a one-way street against its flow,
    // then left at the crossing at its far end, with no indicator.
    Road oneWay = street({0, 300}, {0, 12}, 7, 1);
    oneWay.backward = 0;
    const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {200, 0}, 7, 1),
                               street({0, 0}, {0, 12}, 7, 1), street({0, 12}, {-200, 12}, 7, 1), oneWay,
                               street({0, 300}, {200, 300}, 7, 1), street({0, 300}, {-200, 300}, 7, 1),
                               street({0, 300}, {0, 500}, 7, 1)});
    Route path;
    for (int z = -150; z <= 290; ++z)
        path.append({1.75f, float(z)});
    constexpr float radius = 8.25f;
    for (int k = 1; k <= 12; ++k) {
        const float a = float(k) / 12 * float(pi) * .5f;
        path.append({1.75f + radius * (1 - std::cos(a)), 290 + radius * std::sin(a)});
    }
    for (int x = 11; x <= 150; ++x)
        path.append({float(x), 290 + radius});
    Game g(catalog, city);
    prepare(g);
    const float far = path.project({1.75f, 200});
    driveAlong(g, path, 0, far, 30, noIndicator);
    require(countOmissions(g) == 0,
            "going the wrong way into a one-way, the junction behind is not judged a U-turn");
    driveAlong(g, path, far, path.length() - 2, 30, noIndicator);
    const auto omission = std::find_if(g.tickets.begin(), g.tickets.end(),
                                       [](const Ticket& t) { return t.kind == law::Kind::signalOmission; });
    require(countOmissions(g) == 1 && omission->detail == "左折の合図なし",
            "going the wrong way, the junction ahead is watched and a left turn there is judged");
    // Against a one-way street of two lanes (its own way -z, so the car going +z has its left at +x),
    // from the lane on the car's left to the one on its right at 30 km/h.
    Road twoLanes = street({0, 400}, {0, -400}, 7, 2);
    twoLanes.backward = 0;
    const auto against = network({twoLanes});
    const float offset = twoLanes.laneOffset(1, 0);
    Route across;
    for (int z = -300; z < 300; ++z) {
        const float t = clamp((float(z) + 100) / 20, 0.f, 1.f);
        across.append({mix(offset, -offset, t), float(z)});
    }
    const auto moveRight = [&](int indicator) {
        auto game = std::make_unique<Game>(catalog, against);
        prepare(*game);
        driveAlong(*game, across, 0, across.length() - 1, 30, [&](float) { return indicator; });
        return countOmissions(*game);
    };
    require(moveRight(1) == 0 && moveRight(0) == 1,
            "going the wrong way, lanes count from the car's left: a move right needs the right indicator");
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
// `through` m of the node; a sharp turn cuts the corner short of it). A metre's margin each end for
// the 1 m preview step.
bool signalledThrough(const PilotTrace& trace, Point node, int side, float through = 8) {
    bool past = false;
    for (size_t i = 0; i < trace.at.size(); ++i) {
        const Point p = trace.at[i];
        const float gap = distance(p, node);
        past |= gap < through;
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
    // Sharp left turns, as far as the car keeps to its path through them (knowledge/metal-desktop.md:
    // beyond about 120° the path bends tighter than the car can turn, and the car's heading 25 m on
    // is no longer the street's).
    for (const int lanes : {1, 2})
        for (const float degrees : {100.f, 115.f}) {
            const Point out{std::sin(degrees * float(rad)), std::cos(degrees * float(rad))};
            const float width = float(lanes) * 7;
            const auto city =
                network({street({0, -200}, {0, 0}, width, lanes), street({0, 0}, out * 200, width, lanes),
                         street({0, 0}, {-200, 0}, 7, 1)});
            const auto& in = roadAt(city, {0, -100});
            const auto& on = roadAt(city, out * 100);
            const int north = dot(in.direction(), {0, 1}) > 0 ? 1 : -1;
            const int onward = dot(on.direction(), out) > 0 ? 1 : -1;
            Game g(catalog, city);
            const auto trace = pilotTo(g, in.lanePoint(north, 80), {0, 1}, on.lanePoint(onward, 150));
            require(g.tickets.empty() && signalledThrough(trace, {0, 0}, -1, law::turnWatchM),
                    "the pilot signals a sharp left turn of 100° and 115° on one or two lanes each way");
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
        // Held where it stands by a car that pulls in ahead the moment the 3 s are over, it is given a
        // route again (as a patrol re-plans its chase): once given, the 合図 is not given again there.
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.traffic = {};
        g.reset(road.lanePoint(1, 200), road.direction());
        g.setScreen(Screen::Road);
        const Place goal{road.lanePoint(1, 500), "終点", "point", ""};
        g.guideTo(goal);
        g.action(Action::Pilot);
        bool signalled = false;
        for (int tick = 0; tick < 5 * Game::frequency && !(signalled && g.pilotSignal != 1); ++tick) {
            g.update(dt);
            signalled |= g.pilotSignal == 1;
        }
        auto& lead = g.traffic.cars.emplace_back();
        lead.parked = true;
        lead.pose = g.driver.car;
        lead.pose.p += g.direction() * 5.5f;
        for (int tick = 0; tick < Game::frequency; ++tick)
            g.update(dt);
        const bool standing = std::abs(g.driver.speed) < law::standingMps;
        g.guideTo(goal);
        g.traffic.cars.clear();
        bool again = false;
        for (int tick = 0; tick < Game::frequency; ++tick) {
            g.update(dt);
            again |= g.pilotSignal == 1;
        }
        require(signalled && standing && g.automatic && !again && g.driver.speed > .3f,
                "a route set again at the same standstill does not give the 合図 of moving off twice");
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

// The street from `a` to `b` cut into pieces of at most `piece` metres, as the surveys cut theirs
// (on the nine departures' saved streets 354 of 166,168 pieces are longer than 20 m).
vector<Road> pieces(Point a, Point b, float width, int lanes, float piece = 19.5f, int limit = 40) {
    vector<Road> roads;
    const int count = int(std::ceil(distance(a, b) / piece));
    roads.reserve(size_t(count));
    for (int k = 0; k < count; ++k)
        roads.push_back(street(mix(a, b, float(k) / float(count)), mix(a, b, float(k + 1) / float(count)),
                               width, lanes, limit));
    return roads;
}
vector<Road> joined(std::initializer_list<vector<Road>> parts) {
    vector<Road> roads;
    for (const auto& part : parts)
        roads.insert(roads.end(), part.begin(), part.end());
    return roads;
}

void checkSideStreetAhead(const Catalog& catalog) {
    // Straight on at 57 km/h through a junction whose last piece before it is 2 m long (the piece
    // before ends where the street only goes on), where a narrow side street meets the main line at
    // 40° from behind on the left: 2–4 m before the node the car is nearer the side street's
    // centreline than its own street's (押上: a 0.7 m piece, booked as a 46° left turn).
    const Point side{std::sin(40 * float(rad)), -std::cos(40 * float(rad))};
    const auto city = network(joined({pieces({0, -200}, {0, -2}, 7, 1, 20, 60),
                                      {street({0, -2}, {0, 0}, 7, 1, 60)},
                                      pieces({0, 0}, {0, 200}, 7, 1, 19.5f, 60),
                                      {street(side * 60, {0, 0}, 4.3f, 1)}}));
    Route path;
    for (int z = -150; z < 150; ++z)
        path.append({1.75f, float(z)});
    Game g(catalog, city);
    prepare(g);
    driveAlong(g, path, 0, path.length() - 2, 57, noIndicator);
    require(g.tickets.empty(),
            "straight on past a side street that meets the main line just before a junction is no turn");
}

void checkPieceJoint(const Catalog& catalog) {
    // Two lanes each way in two pieces laid out alike: the path crosses the lane line at the joint,
    // in lane 0 of the first piece and lane 1 of the second.
    const auto city = network(
        joined({pieces({0, -400}, {0, 0}, 14, 2, 400, 60), pieces({0, 0}, {0, 400}, 14, 2, 400, 60)}));
    const auto& first = roadAt(city, {0, -100});
    const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
    const float lane0 = first.laneOffset(north, 0), lane1 = first.laneOffset(north, 1);
    Route path;
    for (int z = -200; z < 200; ++z)
        path.append({mix(lane0, lane1, clamp((float(z) + 10) / 20, 0.f, 1.f)), float(z)});
    const auto drive = [&](int indicator) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, path, 0, path.length() - 2, 30, [&](float) { return indicator; });
        return g;
    };
    const auto none = drive(0);
    require(none->tickets.size() == 1 && none->tickets.front().detail == "進路変更の合図なし",
            "a lane change made across the joint of two pieces laid out alike is counted, as on one segment");
    require(drive(-1 * -1)->tickets.empty(), "with the right indicator it is not booked");
}

void checkLaneRecount(const Catalog& catalog) {
    // Two lanes each way widening to three at a joint, the kerb moving out by a lane: a car that
    // drives straight on keeps its place, in lane 0 of the first piece and lane 1 of the second.
    const auto city = network(
        joined({pieces({0, -400}, {0, 0}, 14, 2, 400, 60), pieces({0, 0}, {0, 400}, 21, 3, 400, 60)}));
    const auto& first = roadAt(city, {0, -100});
    const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
    Route path;
    for (int z = -200; z < 200; ++z)
        path.append({first.laneOffset(north, 0), float(z)});
    Game g(catalog, city);
    prepare(g);
    driveAlong(g, path, 0, path.length() - 2, 30, noIndicator);
    require(g.tickets.empty(), "straight on across a joint where the street widens is no lane change: its "
                               "lanes are counted afresh, as on a "
                               "new segment");
}

void checkLaneEnds(const Catalog& catalog) {
    // A one-way street of five lanes narrows to three, both centred on one line, so its kerb lane
    // ends at the joint: the route's kerb lane moves a lane to the right across the first piece's
    // lane line just before the joint (西新宿二丁目, edge 1747 into 1756).
    auto oneWay = [](vector<Road> roads) {
        for (auto& r : roads)
            r.backward = 0;
        return roads;
    };
    const auto city = network(joined({oneWay(pieces({0, -300}, {0, 0}, 17.25f, 5, 19.5f, 50)),
                                      oneWay(pieces({0, 0}, {0, 300}, 10.5f, 3, 19.5f, 50))}));
    const auto route = city.graph.plan({6.9f, -150}, {0, 1}, {3.5f, 200});
    require(!route.empty(), "the narrowing street can be planned along");
    {
        Game g(catalog, city);
        prepare(g);
        driveAlong(g, route, 0, route.length() - 5, 22, noIndicator);
        require(
            g.tickets.size() == 1 && g.tickets.front().detail == "進路変更の合図なし",
            "following the kerb lane out of a lane that ends with no indicator is a lane change (第53条)");
    }
    Game g(catalog, city);
    pilotTo(g, {6.9f, -150}, {0, 1}, {3.5f, 200}, 60);
    require(g.tickets.empty(), "the pilot signals the move out of the lane that ends");
}

void checkSegmentedPreview(const Catalog& catalog) {
    // A two-lane-each-way street in pieces of 20 m or less with a 1 m piece before a junction where a
    // side street meets it at 45° from behind, a left turn 150 m on into a street of three lanes each
    // way that narrows to two, its kerb lane ending at the joint.
    const Point side{std::sin(45 * float(rad)), -std::cos(45 * float(rad))};
    const auto city = network(joined({pieces({0, -300}, {0, -1}, 14, 2),
                                      {street({0, -1}, {0, 0}, 14, 2)},
                                      pieces({0, 0}, {0, 150}, 14, 2),
                                      pieces({0, 150}, {0, 300}, 14, 2),
                                      {street(side * 60, {0, 0}, 5, 1)},
                                      pieces({0, 150}, {-200, 150}, 7, 1),
                                      pieces({0, 150}, {150, 150}, 21, 3),
                                      pieces({150, 150}, {350, 150}, 14, 2)}));
    const auto route = city.graph.plan({5.25f, -250}, {0, 1}, {300, 148});
    require(!route.empty(), "the segmented streets can be planned along");
    const auto spans = previewSignals(city.graph, route, SignalLaw{}, 0);
    // The check, looking along the route every 5 cm (as the car is looked at each tick).
    SignalLaw law;
    int events = 0;
    bool covered = true;
    const int looks = int(route.length() / .05f);
    for (int look = 0; look < looks; ++look) {
        const float s = float(look) * .05f;
        const auto found = law.step(city.graph, routeSample(city.graph, route, s, law::laneCountKmh + 1, s));
        const int turnSide = found.turn ? signalSide(turnClass(found.turn->degrees)) : 0;
        for (const int side : {turnSide, found.lane ? found.lane->side : 0}) {
            if (!side)
                continue;
            ++events;
            covered &= std::any_of(spans.begin(), spans.end(), [&](const SignalSpan& span) {
                return span.from <= s && s <= span.to && span.side == side;
            });
        }
    }
    require(events >= 2 && covered,
            "on pieces of 20 m or less the preview signals every turn and lane change the check finds");
    Game g(catalog, city);
    pilotTo(g, {5.25f, -250}, {0, 1}, {300, 148}, 90);
    require(g.tickets.empty(), "and the pilot that follows it is not booked");
}

void checkSharpLeftPlan(const Catalog& catalog) {
    // From the south through a junction whose street on goes back 140° to the left (and a side street
    // to the right), as in the table of knowledge/metal-desktop.md.
    const Point back{std::sin(140 * float(rad)), std::cos(140 * float(rad))};
    const Point join = back * 100;
    const vector<Road> hairpin{street({0, -300}, {0, 0}, 7, 1), street({0, 0}, join, 7, 1),
                               street(join, back * 300, 7, 1), street({0, 0}, {-200, 0}, 7, 1)};
    const Point goal = back * 150 + left(back) * 1.75f;
    {
        const auto city = network(hairpin);
        const auto route = city.graph.plan({1.75f, -150}, {0, 1}, goal);
        require(!route.empty() && route.length() < 300,
                "a hairpin left that is the only way is still planned (charged, not forbidden)");
    }
    // Round the block instead: on 60 m, left, left again and down to the street on, about 160 m more.
    auto around = hairpin;
    around.push_back(street({0, 0}, {0, 60}, 7, 1));
    around.push_back(street({0, 60}, {0, 200}, 7, 1));
    around.push_back(street({0, 60}, {join.x, 60}, 7, 1));
    around.push_back(street({join.x, 60}, {200, 60}, 7, 1));
    around.push_back(street({join.x, 60}, join, 7, 1));
    const auto city = network(around);
    const auto route = city.graph.plan({1.75f, -150}, {0, 1}, goal);
    require(!route.empty() && route.length() > 400,
            "where a block round is at hand, the planner takes it over a hairpin left");
    Game g(catalog, city);
    pilotTo(g, {1.75f, -150}, {0, 1}, goal, 120);
    require(g.tickets.empty(), "and the pilot is not booked going round");
}

void checkLaneChangeBan(const Catalog& catalog) {
    // The same move across a lane line as checkPilotLaneChange, on a street marked yellow between its
    // lanes (進路変更禁止).
    auto road = street({0, -400}, {0, 400}, 14, 2, 60);
    road.noChange = true;
    const auto city = network({road});
    const auto& built = city.graph.roads.front();
    {
        Game g(catalog, city);
        prepare(g);
        driveAlong(g, laneChangePath(built), 0, 250, 30, [](float) { return 1; });
        const bool booked = g.tickets.size() == 1 && g.tickets.front().kind == law::Kind::laneChange;
        require(booked && g.laneChangesWaived == 0,
                "by hand, crossing a yellow lane line is booked even with the indicator");
    }
    Route path;
    for (int metre = 50; metre < 450; ++metre) {
        const float s = float(metre);
        const float t = clamp((s - 200) / 40, 0.f, 1.f);
        path.append(built.start(1) + built.direction() * s +
                        left(built.direction()) * mix(built.laneOffset(1, 0), built.laneOffset(1, 1), t),
                    {0, 1});
    }
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.traffic = {};
    g.reset(path.path.front(), built.direction());
    g.setScreen(Screen::Road);
    g.guideTo({path.path.back(), "終点", "point", ""});
    g.action(Action::Pilot);
    g.guide.install(city, path);
    g.guide.signals = previewSignals(city.graph, g.guide.route, SignalLaw{}, 0);
    for (int tick = 0; tick < 40 * Game::frequency && g.automatic; ++tick)
        g.update(dt);
    require(g.tickets.empty() && g.laneChangesWaived == 1,
            "the pilot's own crossing of a yellow lane line is counted, not booked (it plans no lanes yet)");
}

int countKind(const Game& g, law::Kind kind) {
    return int(
        std::count_if(g.tickets.begin(), g.tickets.end(), [&](const Ticket& t) { return t.kind == kind; }));
}

void checkChains() {
    // A street in pieces through nodes of two roads up to a T junction at the origin, on north of it
    // in pieces, and a side street to the left.
    const auto city = network(joined(
        {pieces({0, -200}, {0, 0}, 7, 1), pieces({0, 0}, {0, 200}, 7, 1), pieces({0, 0}, {200, 0}, 7, 1)}));
    const auto& graph = city.graph;
    const bool numbered = graph.chainLinks.size() == graph.roads.size() &&
                          std::all_of(graph.chainLinks.begin(), graph.chainLinks.end(),
                                      [](const Graph::ChainLink& link) { return link.chain >= 0; });
    require(numbered, "every road of a built graph has a chain");
    const auto at = [&](Point p) { return graph.locate(p, 5).step.edge; };
    const int south = at({0, -150}), southNear = at({0, -10}), north = at({0, 50}), side = at({50, 0});
    require(south != southNear && graph.chainOf(south).chain == graph.chainOf(southNear).chain,
            "pieces joined at nodes of two roads are one chain");
    require(graph.chainWay(south, dot(graph.roads[south].direction(), {0, 1}) > 0 ? 1 : -1) ==
                graph.chainWay(southNear, dot(graph.roads[southNear].direction(), {0, 1}) > 0 ? 1 : -1),
            "going one way along the chain is the same way on each of its pieces");
    const int southChain = graph.chainOf(south).chain;
    require(graph.chainOf(north).chain != southChain && graph.chainOf(side).chain != southChain &&
                graph.chainOf(north).chain != graph.chainOf(side).chain,
            "a junction of three roads ends the chains that meet there");
}

// Two lanes each way in pieces, marked yellow between the lanes (進路変更禁止) unless `banned` is false.
City yellowStreet(bool banned = true) {
    auto roads =
        joined({pieces({0, -400}, {0, 0}, 14, 2, 19.5f, 60), pieces({0, 0}, {0, 400}, 14, 2, 19.5f, 60)});
    for (auto& road : roads)
        road.noChange = banned;
    return network(roads);
}
// Northbound along z at `fromSide` m left of the centre line of a street running +z, moving across to
// `toSide` over 20 m from z = `across`.
Route northAcross(float fromSide, float toSide, float across) {
    Route path;
    for (int z = -300; z < 300; ++z)
        path.append({mix(fromSide, toSide, clamp((float(z) - across) / 20, 0.f, 1.f)), float(z)});
    return path;
}

void checkLaneChangeRule(const Catalog& catalog) {
    const auto banned = yellowStreet();
    const auto& first = roadAt(banned, {0, -100});
    const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
    const float lane0 = first.laneOffset(north, 0), lane1 = first.laneOffset(north, 1);
    // The right indicator throughout: only 進路変更禁止 can be booked.
    const auto drive = [&](const City& city, const Route& path, float from, float to, float kmh) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, path, from, to, kmh, [](float) { return 1; });
        return countKind(*g, law::Kind::laneChange);
    };
    const auto across = northAcross(lane0, lane1, -150);
    require(drive(banned, across, 100, 200, 20) == 1,
            "moving to the next lane across a yellow line at 20 km/h is booked once");
    require(drive(banned, across, 130, 190, 4) == 0, "at 4 km/h no lane is counted (LANE_CHANGE_MIN_KMH)");
    require(drive(yellowStreet(false), across, 100, 200, 20) == 0,
            "across a white lane line it is no 進路変更禁止");
    // From beyond the kerb lane's line (on the shoulder, still on the carriageway) into lane 0.
    const float shoulder = lane0 + first.laneWidth(north) * .5f + .4f;
    require(drive(banned, northAcross(shoulder, lane0, -150), 100, 200, 20) == 0,
            "coming in over the edge line crosses no yellow lane line");
    // Across the joint of two pieces: lane 0 of the one, lane 1 of the next.
    require(drive(banned, northAcross(lane0, lane1, -10), 250, 330, 20) == 1,
            "a move across the joint of two pieces of one street is counted, as on one segment");
}

void checkLaneChangeInTurn(const Catalog& catalog) {
    // From the south on a street of one lane each way, left at the origin into a yellow street of two
    // lanes each way running +x, from its lane 1 to lane 0 over 8 m from `move` m past the node.
    auto side = pieces({0, 0}, {300, 0}, 14, 2, 19.5f, 60);
    for (auto& road : side)
        road.noChange = true;
    const auto city = network(joined({pieces({0, -200}, {0, 0}, 7, 1), pieces({0, 0}, {0, 200}, 7, 1), side,
                                      pieces({0, 0}, {-200, 0}, 7, 1)}));
    const auto& yellow = roadAt(city, {100, 0});
    // The eastbound lanes lie left of +x, that is at -z.
    const float lane0 = yellow.laneOffset(1, 0), lane1 = yellow.laneOffset(1, 1);
    const auto drive = [&](float move) {
        // A quarter turn of 8 m from heading +z at x 1.75 to heading +x in lane 1.
        constexpr float radius = 8;
        const Point centre{1.75f + radius, -lane1 - radius};
        Route path;
        for (int z = -150; float(z) < centre.z; ++z)
            path.append({1.75f, float(z)});
        for (int k = 0; k <= 20; ++k) {
            const float a = float(k) / 20 * pi * .5f;
            path.append(centre + Point{-std::cos(a), std::sin(a)} * radius);
        }
        for (int x = int(centre.x) + 1; x < 250; ++x)
            path.append({float(x), -mix(lane1, lane0, clamp((float(x) - move) / 8, 0.f, 1.f))});
        Game g(catalog, city);
        prepare(g);
        driveAlong(g, path, 0, path.length() - 2, 20, [](float) { return -1; });
        return countKind(g, law::Kind::laneChange);
    };
    require(drive(12) == 0,
            "a move across a yellow line within 25 m of the node of a turn is part of the turn");
    require(drive(40) == 1, "the same move 40 m past the node is booked");
}

// A two-way street of one lane each way north from (0, -200) to (0, 200), turned back on at z = 0
// along a half circle, and driven back south.
Route turnBack() {
    Route path;
    for (int z = -150; z < 0; ++z)
        path.append({1.75f, float(z)});
    for (int k = 0; k <= 16; ++k) {
        const float a = float(k) / 16 * pi;
        path.append({1.75f * std::cos(a), 1.75f * std::sin(a)});
    }
    for (int z = -1; z > -150; --z)
        path.append({-1.75f, float(z)});
    return path;
}

void checkUturnRule(const Catalog& catalog) {
    const auto street = [](bool noUturn) {
        auto roads = pieces({0, -200}, {0, 200}, 7, 1);
        for (auto& road : roads)
            road.noUturn = noUturn;
        return network(roads);
    };
    const auto path = turnBack();
    const float turn = path.project({0, 1.75f});
    const auto drive = [&](const City& city, float kmh) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveAlong(*g, path, turn - 20, turn + 25, kmh, noIndicator);
        return countKind(*g, law::Kind::uturn);
    };
    const auto banned = street(true);
    require(drive(banned, 5) == 1,
            "turning back on a street marked 転回禁止 and going back at 5 km/h is booked once");
    require(drive(street(false), 5) == 0, "where U-turns are allowed it is not booked");
    // Round a block instead: north to the corner, left (+x), left (-z), left (-x) and right, back south
    // on the street the car came up, within 20 s at 40 km/h.
    auto roads = joined({pieces({0, -200}, {0, -50}, 7, 1), pieces({0, -50}, {0, 0}, 7, 1),
                         pieces({0, 0}, {0, 100}, 7, 1), pieces({0, 0}, {50, 0}, 7, 1),
                         pieces({50, 0}, {50, -50}, 7, 1), pieces({50, -50}, {0, -50}, 7, 1)});
    for (auto& road : roads)
        road.noUturn = true;
    const auto block = network(roads);
    Route around;
    for (int z = -150; z < -2; ++z)
        around.append({1.75f, float(z)});
    for (int x = 2; x < 48; ++x)
        around.append({float(x), -1.75f});
    for (int z = -2; z > -48; --z)
        around.append({48.25f, float(z)});
    for (int x = 48; x > -2; --x)
        around.append({float(x), -48.25f});
    for (int z = -50; z > -150; --z)
        around.append({-1.75f, float(z)});
    Game g(catalog, block);
    prepare(g);
    driveAlong(g, around, 50, around.length() - 2, 40, noIndicator);
    require(countKind(g, law::Kind::uturn) == 0,
            "going round the block and back along the street the other way is no U-turn");
}

void checkSegmentMemory() {
    // A street of one lane each way marked 転回禁止 up to a T junction at the origin, on north of it,
    // a side street to the left; and a yellow street of two lanes each way.
    auto south = pieces({0, -200}, {0, 0}, 7, 1);
    for (auto& road : south)
        road.noUturn = true;
    const auto city =
        network(joined({south, pieces({0, 0}, {0, 200}, 7, 1), pieces({0, 0}, {200, 0}, 7, 1)}));
    const auto& graph = city.graph;
    const auto look = [&](Point p, Point facing, float kmh, float t, bool jumped = false) {
        return SegmentSample{graph.locate(p, lawLocateM, facing), facing, kmh, t, false, jumped};
    };
    const auto turnsBack = [&](float apart, bool elsewhere) {
        SegmentLaw law;
        bool booked = law.step(graph, look({1.75f, -100}, {0, 1}, 20, 0)).uturn;
        if (elsewhere)
            booked |= law.step(graph, look({50, -1.75f}, {1, 0}, 0, 1)).uturn;
        booked |= law.step(graph, look({-1.75f, -100}, {0, -1}, 20, apart)).uturn;
        return booked;
    };
    require(turnsBack(2, false), "north, then south on the same street 2 s later is a U-turn");
    require(!turnsBack(2, true),
            "a look on another street between them, even one read at no speed, forgets the heading");
    require(turnsBack(19, false) && !turnsBack(21, false),
            "the heading is compared for 20 s (UTURN_WITHIN_MS)");
    // 進路変更禁止: lane 0, then lane 1 at the next look.
    const auto yellow = yellowStreet();
    const auto& first = roadAt(yellow, {0, -100});
    const float lane0 = first.laneOffset(1, 0), lane1 = first.laneOffset(1, 1);
    const auto changes = [&](bool jumped) {
        SegmentLaw law;
        const auto at = [&](float x, float t, bool jump) {
            return SegmentSample{
                yellow.graph.locate({x, -100}, lawLocateM, {0, 1}), {0, 1}, 20, t, false, jump};
        };
        law.step(yellow.graph, at(lane0, 0, false));
        return law.step(yellow.graph, at(lane1, .1f, jumped)).laneChange;
    };
    require(changes(false) && !changes(true),
            "a move between lanes across a jump (LAW_JUMP_M) is not counted");
}

void checkPilotYellowStreet(const Catalog& catalog) {
    // The pilot along a yellow street of two lanes each way, through a crossing, to a point 600 m on.
    auto roads =
        joined({pieces({0, -400}, {0, 0}, 14, 2, 19.5f, 60), pieces({0, 0}, {0, 400}, 14, 2, 19.5f, 60)});
    for (auto& road : roads)
        road.noChange = true;
    roads.push_back(street({0, 0}, {200, 0}, 7, 1));
    roads.push_back(street({0, 0}, {-200, 0}, 7, 1));
    const auto city = network(roads);
    const auto& first = roadAt(city, {0, -100});
    const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
    const float lane0 = first.laneOffset(north, 0);
    Game g(catalog, city);
    pilotTo(g, {lane0, -300}, {0, 1}, {lane0, 300}, 80);
    require(g.tickets.empty() && g.laneChangesWaived == 0,
            "the pilot along a 進路変更禁止 street keeps its lane: nothing booked, nothing waived");
}
// Straight north on a street with no limit in reach, for `seconds` at a held speed, after `setUp`.
struct SeatDrive {
    const Catalog& catalog;
    City city = network({street({0, -400}, {0, 400}, 7, 1, 60)});
    std::unique_ptr<Game> game() const {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        g->prefs.clock = 13.f;
        g->driver.car.p = {1.75f, -300};
        return g;
    }
    static void hold(Game& g, float kmh, float seconds) {
        for (int i = 0; i < int(seconds * Game::frequency); ++i) {
            g.driver.speed = kmh / 3.6f;
            g.update(dt);
        }
    }
};

void checkSeatBelt(const Catalog& catalog) {
    require(!Driver{}.belt, "the car starts with the belt unfastened, as on the Web");
    const SeatDrive seat{catalog};
    const auto g = seat.game();
    g->action(Action::Belt);
    SeatDrive::hold(*g, 9, 2);
    require(g->tickets.empty(), "9 km/h with the belt off is not booked");
    SeatDrive::hold(*g, -11, 1);
    require(g->tickets.empty(), "nor is backing up at 11 km/h: the speed is the one forward");
    SeatDrive::hold(*g, 11, 1);
    require(countKind(*g, law::Kind::seatBelt) == 1 && g->tickets.size() == 1,
            "11 km/h with the belt off is booked once");
    require(g->tickets.front().detail == law::seatBeltDetail, "with what happened in the Web's words");
    // The street is 800 m long: put back every so often, as a jump that no other rule judges.
    const auto driveOn = [&](int seconds) {
        for (int i = 0; i < seconds; ++i) {
            g->driver.car.p = {1.75f, -300};
            SeatDrive::hold(*g, 11, 1);
        }
    };
    driveOn(590);
    require(countKind(*g, law::Kind::seatBelt) == 1, "nor again within 10 minutes");
    driveOn(15);
    require(countKind(*g, law::Kind::seatBelt) == 2, "but once more after them");
    const auto lot = seat.game();
    lot->driver.belt = false;
    lot->driver.car.p = {30, -300};
    SeatDrive::hold(*lot, 11, 1);
    require(countKind(*lot, law::Kind::seatBelt) == 1, "off the carriageway the belt is judged too");
    const auto worn = seat.game();
    SeatDrive::hold(*worn, 11, 1);
    require(worn->tickets.empty(), "with the belt fastened nothing is booked");
}

void checkBeltKept(const Catalog& catalog) {
    const auto city = network({street({0, -400}, {0, 400}, 7, 1, 60)});
    Game g(catalog, city);
    prepare(g);
    g.action(Action::Belt);
    g.reset({1.75f, -300}, {0, 1});
    require(!g.driver.belt, "a belt taken off stays off when the car is put back on the road");
    g.action(Action::Belt);
    g.reset({1.75f, -300}, {0, 1});
    require(g.driver.belt, "a fastened belt stays fastened when the car is put back on the road");
    // Off to another start from a taxi, where the pilot wears the belt: the player's own car is as left.
    Game rider(catalog, city);
    prepare(rider);
    rider.driver.car.p = {1.75f, -300};
    rider.driver.belt = false;
    rider.driver.wipers = Driver::wiperLow;
    rider.action(Action::Door);
    auto destination = catalog.starts.front();
    destination.p = {1.75f, 200};
    rider.guideTo(destination);
    rider.action(Action::Taxi);
    require(rider.inTaxi(), "a taxi is taken");
    for (int i = 0; i < Game::frequency; ++i)
        rider.update(dt);
    require(rider.driver.belt, "the taxi's belt is worn");
    rider.departFrom(destination);
    rider.reset({1.75f, -300}, {0, 1});
    require(!rider.inTaxi() && !rider.driver.belt && rider.driver.wipers == Driver::wiperLow,
            "a start chosen in a taxi puts the player's own belt and wipers back as they were left");
    Game pilot(catalog, city);
    pilot.prefs.rules = true;
    pilotTo(pilot, {1.75f, -300}, {0, 1}, {1.75f, 300}, 2);
    require(pilot.automatic && pilot.driver.belt, "the pilot fastens the belt before it drives");
    pilot.action(Action::Belt);
    for (int i = 0; i < 10 * Game::frequency; ++i)
        pilot.update(dt);
    require(pilot.driver.belt && pilot.driver.speed * 3.6f > law::seatBeltKmh && pilot.tickets.empty(),
            "taken off under the pilot it is fastened again, and nothing is booked");
}

void checkNoLights(const Catalog& catalog) {
    const SeatDrive seat{catalog};
    constexpr int automaticLamps = 0, lampsOff = Driver::lampsOff;
    const auto drive = [&](float hour, int lights, float kmh) {
        const auto g = seat.game();
        g->prefs.clock = hour;
        g->driver.lights = lights;
        SeatDrive::hold(*g, kmh, 1);
        return countKind(*g, law::Kind::noLights);
    };
    require(drive(21.25f, lampsOff, 6) == 1, "6 km/h at night with the headlights off is booked once");
    require(drive(21.25f, lampsOff, 4) == 0, "4 km/h is not");
    require(drive(21.25f, automaticLamps, 30) == 0, "nor with the lamps on auto");
    require(drive(13, lampsOff, 30) == 0, "nor by day");
    // The sun 3 degrees below the horizon (knowledge/mac-cabin-law.md: 18:12 here).
    require(drive(18.15f, lampsOff, 6) == 0 && drive(18.25f, lampsOff, 6) == 1,
            "the night begins between 18:09 and 18:15");
    // The pilot switches nothing: it drives on with the lamps the driver left off.
    Game pilot(catalog, seat.city);
    pilot.prefs.clock = 21.25f;
    pilotTo(pilot, {1.75f, -300}, {0, 1}, {1.75f, 300}, 1);
    pilot.driver.lights = lampsOff;
    for (int i = 0; i < 15 * Game::frequency; ++i)
        pilot.update(dt);
    require(pilot.automatic && pilot.driver.speed * 3.6f > law::noLightsKmh && pilot.tickets.empty(),
            "under the pilot unlit driving is not booked");
}

void checkHornMisuse(const Catalog& catalog) {
    const SeatDrive seat{catalog};
    const auto sound = [&](float seconds, const std::function<void(Game&)>& around) {
        const auto g = seat.game();
        around(*g);
        g->keys.horn = true;
        SeatDrive::hold(*g, 0, seconds);
        return countKind(*g, law::Kind::hornMisuse);
    };
    const auto nobody = [](Game&) {};
    const auto person = [](Point offset) {
        return [offset](Game& g) { g.traffic.people.emplace_back().pose.p = g.driver.car.p + offset; };
    };
    const auto vehicle = [](Point offset) {
        return [offset](Game& g) {
            auto& other = g.traffic.cars.emplace_back();
            other.parked = true;
            other.pose.p = g.driver.car.p + offset;
        };
    };
    require(sound(.5f, nobody) == 1, "half a second of the horn with nobody about is booked once");
    require(sound(.3f, nobody) == 0, "a tap of 0.3 s is not");
    require(sound(.5f, person({0, 18})) == 0, "nor is it with someone on foot 18 m ahead");
    require(sound(.5f, person({0, 22})) == 1 && sound(.5f, person({0, -10})) == 1,
            "someone 22 m ahead or behind the car is no danger");
    require(sound(.5f, vehicle({0, -10})) == 0 && sound(.5f, vehicle({0, 14})) == 1,
            "another vehicle within 12 m, even behind, is; one at 14 m is not");
    // Held past the 30 s before the same kind is booked again.
    require(sound(29, nobody) == 1 && sound(31.5f, nobody) == 2, "held on, it is booked again after 30 s");
    // 0.3 s, a second with the rules off and the key still down, 0.3 s more: neither time is over 0.4 s.
    const auto g = seat.game();
    g->keys.horn = true;
    SeatDrive::hold(*g, 0, .3f);
    g->prefs.rules = false;
    SeatDrive::hold(*g, 0, 1);
    g->prefs.rules = true;
    SeatDrive::hold(*g, 0, .3f);
    require(g->tickets.empty(), "a horn held while nothing was judged starts its count afresh");
    // Two taps of 0.3 s and 0.2 s with a second out of the car between them, the key let go or not.
    const auto tapsAroundWalk = [&](bool heldOnFoot) {
        const auto walker = seat.game();
        walker->keys.horn = true;
        SeatDrive::hold(*walker, 0, .3f);
        walker->keys.horn = heldOnFoot;
        walker->action(Action::Door);
        require(walker->walking, "the driver gets out between the taps");
        SeatDrive::hold(*walker, 0, 1);
        walker->keys.horn = true;
        walker->action(Action::Door);
        require(!walker->walking, "and gets back in");
        SeatDrive::hold(*walker, 0, .2f);
        const bool judged = walker->tickets.empty();
        SeatDrive::hold(*walker, 0, .3f);
        return judged && countKind(*walker, law::Kind::hornMisuse) == 1;
    };
    require(tapsAroundWalk(false) && tapsAroundWalk(true),
            "a tap before getting out is not added to one after getting back in, which is judged alone");
    const auto paged = seat.game();
    paged->keys.horn = true;
    SeatDrive::hold(*paged, 0, .3f);
    paged->setScreen(Screen::Help);
    paged->setScreen(Screen::Road);
    paged->keys.horn = true;
    SeatDrive::hold(*paged, 0, .2f);
    require(paged->tickets.empty(), "nor is a tap before a page was opened added to one after it");
    // Nor while an accident is dealt with, when the car is held and no rule is looked at.
    const auto held = seat.game();
    held->keys.horn = true;
    SeatDrive::hold(*held, 0, .3f);
    held->accident = Call{};
    held->accident->wait = 10;
    held->keys.horn = false;
    SeatDrive::hold(*held, 0, 1);
    held->accident.reset();
    held->keys.horn = true;
    SeatDrive::hold(*held, 0, .2f);
    require(held->tickets.empty(), "nor is one before the wait for the ambulance added to one after it");
}

void checkPhoneUse(const Catalog& catalog) {
    const SeatDrive seat{catalog};
    const auto open = [&](float kmh, const std::function<void(Game&)>& before) {
        const auto g = seat.game();
        g->driver.speed = kmh / 3.6f;
        before(*g);
        g->action(Action::Phone);
        require(g->screen == Screen::Phone, "the phone opens either way");
        return countKind(*g, law::Kind::phone);
    };
    const auto asIs = [](Game&) {};
    require(open(6, asIs) == 1, "taking the phone out at 6 km/h is booked");
    require(open(4, asIs) == 0, "at 4 km/h it is not");
    require(open(-6, asIs) == 1, "backing up at 6 km/h is moving too");
    require(open(30, [](Game& g) { g.automatic = true; }) == 0, "nor under the pilot");
    require(open(30, [](Game& g) { g.accident = Call{}; }) == 0, "nor to call for the injured");
    const auto g = seat.game();
    const auto again = [&](float after) {
        g->setScreen(Screen::Road);
        SeatDrive::hold(*g, 6, after);
        g->action(Action::Phone);
        return countKind(*g, law::Kind::phone);
    };
    require(again(1) == 1 && again(28) == 1 && again(3) == 2, "opened again it is booked after 30 s");
}
} // namespace

void checkSignals(const Catalog& catalog) {
    checkTable();
    checkTurnClasses();
    checkManualTurn(catalog);
    checkSlightRight(catalog);
    checkManualLaneChange(catalog);
    checkCooldown(catalog);
    checkForgetting(catalog);
    checkWrongWay(catalog);
    checkRenumbering(catalog);
    checkPilotTurns(catalog);
    checkPilotLaneChange(catalog);
    checkMoveOff(catalog);
    checkMerge(catalog);
    checkSideStreetAhead(catalog);
    checkPieceJoint(catalog);
    checkLaneRecount(catalog);
    checkLaneEnds(catalog);
    checkSegmentedPreview(catalog);
    checkSharpLeftPlan(catalog);
    checkLaneChangeBan(catalog);
    checkChains();
    checkLaneChangeRule(catalog);
    checkLaneChangeInTurn(catalog);
    checkUturnRule(catalog);
    checkSegmentMemory();
    checkPilotYellowStreet(catalog);
    checkSeatBelt(catalog);
    checkBeltKept(catalog);
    checkNoLights(catalog);
    checkHornMisuse(catalog);
    checkPhoneUse(catalog);
}
