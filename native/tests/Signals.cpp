#include "Checks.hpp"
#include "Game.hpp"
#include "LanePlan.hpp"
#include "LogCapture.hpp"
#include "Schemas.hpp"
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
// Lane 0 to lane 1 (the right lane of a street of two each way) at 200 m, then lane 1 for under the
// 20 s at 30 km/h that 通行帯違反 waits, so only the move across is judged.
Route laneChangePath(const Road& road) {
    Route path;
    for (int metre = 100; metre < 340; ++metre) {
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

// Written as {degrees, continued}: the class of each junction's turn along `bends` (junctionTurns).
void checkJunctionTurns() {
    const auto node = [](float at, float degrees, float half = 2) {
        return PathBend{at, degrees, half, int(at)};
    };
    const auto curve = [](float at, float degrees) { return PathBend{at, degrees, 2, -1}; };
    const auto reads = [](const vector<PathBend>& bends, const vector<Turn>& turns,
                          const vector<bool>& continued = {}) {
        const auto found = junctionTurns(bends);
        bool same = found.size() == turns.size();
        for (size_t k = 0; same && k < turns.size(); ++k)
            same = found[k].turn == turns[k] && found[k].continued == (k < continued.size() && continued[k]);
        return same;
    };
    require(reads({node(0, 0), curve(18, 39)}, {Turn::Straight}) &&
                reads({curve(5, 39), node(20, 0)}, {Turn::Straight}),
            "a curve of the street 18 m past a junction, or before it, is no turn at the junction");
    require(reads({node(0, 149), curve(18, -49)}, {Turn::Left}),
            "a 149° left turn before a 49° right curve stays a left turn");
    require(reads({node(0, -43), curve(4.5f, -47)}, {Turn::Right}) &&
                reads({curve(0, 30), node(5, -72)}, {Turn::Right}),
            "a corner cut into two pieces is one turn, and a curve the other way beside it does not undo it");
    require(reads({node(0, 0), node(18, -90)}, {Turn::Straight, Turn::Right}) &&
                reads({node(0, 90), node(18, -90)}, {Turn::Left, Turn::Right}),
            "a turn 18 m past another junction is its own junction's");
    require(reads({node(0, -45), node(12, -45)}, {Turn::Right, Turn::SlightRight}, {false, true}) &&
                reads({node(0, -45), node(26, -45)}, {Turn::SlightRight, Turn::SlightRight}),
            "two bends the same way within TURN_JUDGED_M are one turn, judged at the first");
    require(reads({node(0, 90, 9), node(6, -90, 9)}, {Turn::Straight, Turn::Straight}, {false, true}),
            "a wide street crossed at a slant is gone straight over");
    require(reads({node(0, 156)}, {Turn::Left}) && reads({node(0, -160)}, {Turn::Uturn}) &&
                reads({node(0, 90), node(20, 90)}, {Turn::Left, Turn::Left}, {false, true}),
            "a left turn onto another street is no U-turn however sharp");
}

// A path along `corners` a metre at a time, on the streets' centre lines.
Route pathAlong(const vector<Point>& corners) {
    Route path;
    for (size_t k = 1; k < corners.size(); ++k) {
        const Point way = unit(corners[k] - corners[k - 1]);
        const int metres = int(distance(corners[k], corners[k - 1]));
        for (int metre = 0; metre < metres; ++metre)
            path.append(corners[k - 1] + way * float(metre));
    }
    path.append(corners.back());
    return path;
}

void checkTurnByStreet(const Catalog& catalog) {
    // `degrees` to the left of the way north (+z).
    const auto toward = [](float degrees) {
        return Point{std::sin(degrees * float(rad)), std::cos(degrees * float(rad))};
    };
    const auto booked = [&](const City& city, const vector<Point>& corners,
                            const std::function<int(Point)>& indicator) {
        const auto path = pathAlong(corners);
        Game g(catalog, city);
        prepare(g);
        driveAlong(g, path, 0, path.length() - 2, 20, [&](float s) { return indicator(path.sample(s)); });
        vector<string> details;
        for (const auto& ticket : g.tickets)
            if (ticket.kind == law::Kind::signalOmission)
                details.push_back(ticket.detail);
        return details;
    };
    const auto nothing = [](Point) { return 0; };
    const string missedLeft = "左折の合図なし", missedRight = "右折の合図なし";
    {
        // 山手通りの手前: a street 4.2 m wide goes straight over a side street, curves 39° left 18 m on and
        // meets the avenue 37 m from the side street, where the car turns right.
        const Point curve{0, 18}, avenue = curve + toward(39) * 19, away = toward(39 - 90);
        const auto city = network({street({0, -200}, {0, 0}, 4.2f, 1), street({0, 0}, curve, 4.2f, 1),
                                   street(curve, avenue, 4.2f, 1), street({0, 0}, {60, 5}, 4, 1),
                                   street(avenue, avenue + away * 200, 17.2f, 2),
                                   street(avenue, avenue - away * 200, 17.2f, 2)});
        const vector<Point> way{{0, -80}, curve, avenue, avenue + away * 80};
        require(booked(city, way, [](Point p) { return p.z > 7 ? 1 : 0; }).empty(),
                "over a junction, round a curve of the street and right at the next junction, the right 合図 "
                "alone is enough");
        require(booked(city, way, nothing) == vector{missedRight},
                "and with none, the right turn is booked, once");
        const auto route = city.graph.plan({0, -80}, {0, 1}, avenue + away * 80);
        const auto turns = routeTurns(city.graph, route);
        require(turns.size() == 2 && turns[0].turn == Turn::Straight && turns[1].turn == Turn::Right,
                "the route reads the same turns as the check");
        Game g(catalog, city);
        const auto trace = pilotTo(g, {0, -80}, {0, 1}, avenue + away * 80);
        require(g.tickets.empty() && signalledThrough(trace, avenue, 1),
                "the pilot signals only the right turn there and is not booked");
    }
    {
        // Straight over a junction and left at the next one 15 m on.
        const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {0, 15}, 7, 1),
                                   street({0, 0}, {-100, 0}, 7, 1), street({0, 15}, {0, 200}, 7, 1),
                                   street({0, 15}, {200, 15}, 7, 1)});
        const vector<Point> way{{0, -80}, {0, 15}, {80, 15}};
        require(booked(city, way, nothing) == vector{missedLeft},
                "a left turn 15 m past another junction with no 合図 is booked once");
        require(booked(city, way, [](Point p) { return p.z > 1 ? -1 : 0; }).empty(),
                "its 合図 may begin past the junction gone straight over");
    }
    {
        // Left into a street and right out of it 18 m on.
        const auto city = network({street({0, -200}, {0, 0}, 4, 1), street({0, 0}, {-100, 0}, 4, 1),
                                   street({0, 0}, {18, 0}, 4, 1), street({18, 0}, {200, 0}, 4, 1),
                                   street({18, 0}, {18, 200}, 4, 1)});
        const vector<Point> way{{0, -80}, {0, 0}, {18, 0}, {18, 80}};
        require(booked(city, way, [](Point) { return -1; }) == vector{missedRight} &&
                    booked(city, way, [](Point) { return 1; }) == vector{missedLeft},
                "a left and a right turn 18 m apart each need their own 合図");
        Game g(catalog, city);
        const auto trace = pilotTo(g, {0, -80}, {0, 1}, {18, 80});
        const auto shown = [&](int side, Point from, Point to) {
            for (size_t i = 0; i < trace.at.size(); ++i)
                if (distance(trace.at[i], mix(from, to, .5f)) < 3 && trace.signal[i] == side)
                    return true;
            return false;
        };
        require(g.tickets.empty() && shown(-1, {0, -12}, {0, -8}) && shown(1, {8, 0}, {14, 0}),
                "the pilot shows left up to the first and right from there to the second");
    }
    {
        // A street folded back 156° to the left (西新宿), and a U-turn in the junction.
        const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, toward(156) * 200, 7, 1),
                                   street({0, 0}, {-200, 0}, 7, 1)});
        const vector<Point> way{{0, -80}, {0, 0}, toward(156) * 80};
        require(booked(city, way, [](Point) { return -1; }).empty() &&
                    booked(city, way, nothing) == vector{missedLeft},
                "a street folded back to the left is a left turn");
        // Out 4 m wide of it before running along it, back on it 24 m on with the nose past its way.
        const Point out = toward(156);
        const vector<Point> wide{{0, -80}, {0, 1},  out * 6 - left(out) * 2.5f, out * 20 - left(out) * 2.5f,
                                 out * 28, out * 80};
        require(booked(city, wide, [](Point) { return -1; }).empty(),
                "also for a car that swings wide of it, on another heading 25 m on");
        const auto crossroads = crossing();
        const vector<Point> round{{1.7f, -80}, {1.7f, -6}, {-1.7f, -6}, {-1.7f, -80}};
        require(booked(crossroads, round, nothing) == vector{missedRight} &&
                    booked(crossroads, round, [](Point) { return 1; }).empty(),
                "a U-turn before the node needs the right 合図");
    }
    {
        // Left off a junction across an open place.
        const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {0, 200}, 7, 1),
                                   street({0, 0}, {-200, 0}, 7, 1)});
        require(booked(city, {{0, -80}, {0, -2}, {80, -2}}, nothing) == vector{missedLeft},
                "a car that turns off onto no known street is judged by its heading");
    }
    {
        // The roads around the car are built again between the junction and the curve.
        const Point curve{0, 18}, on = curve + toward(39) * 100;
        const auto build = [&](bool more) {
            vector<Road> roads{street({0, -200}, {0, 0}, 4.2f, 1), street({0, 0}, curve, 4.2f, 1),
                               street(curve, on, 4.2f, 1), street({0, 0}, {60, 5}, 4, 1)};
            if (more)
                roads.insert(roads.begin(), street({300, 0}, {300, 100}, 7, 1));
            return network(std::move(roads));
        };
        const auto first = build(false), second = build(true);
        const auto path = pathAlong({{0, -80}, curve, on});
        Game g(catalog, first);
        prepare(g);
        driveAlong(g, path, 0, 90, 20, noIndicator);
        g.changeCity(second);
        driveAlong(g, path, 90, 150, 20, noIndicator);
        require(g.tickets.empty(), "the streets driven are found again on a new survey");
    }
}

// A frontage street surveyed over the kerb lane of the avenue beside it (check-mac-trips 57 from the second
// departure): the autopilot, a metre off the middle of that lane on its way across, lies 2.4 m right of the
// frontage street's centre line, nearer than its own road's.
void checkPilotByFrontage(const Catalog& catalog) {
    const auto avenue = street({0, -400}, {0, 400}, 27, 4, 50);
    const float side = avenue.laneOffset(1, 0) - 1;
    const auto city = network({avenue, street({side + 2.4f, -400}, {side + 2.4f, 400}, 7.5f, 1)});
    const auto& road = city.graph.roads.front();
    Route path;
    for (int metre = 100; metre < 400; ++metre)
        path.append(road.start(1) + road.direction() * float(metre) + left(road.direction()) * side, {0, 1});
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.prefs.rules = true;
    g.traffic = {};
    g.reset(path.path.front(), road.direction());
    g.setScreen(Screen::Road);
    g.guideTo({path.path.back(), "終点", "point", ""});
    g.action(Action::Pilot);
    g.guide.install(city, path);
    float longest = 0;
    for (int tick = 0; tick < 15 * Game::frequency && g.automatic; ++tick) {
        g.update(dt);
        longest = std::max(longest, g.streetHolds().keepLeft);
    }
    require(g.driver.groundSpeed() > 5 && longest == 0 && g.tickets.empty(),
            "the autopilot in its road's kerb lane is not read on the right side of a street over it");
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
    {
        // 127° right into a street and 111° left out of it 23 m on (銀座四丁目): TURN_JUDGED_M past the
        // first node the route reads straight on. Why not the street's car judged 95.7° right there as well:
        // on these straight streets the car keeps to its path and is judged straight on too, so without the
        // node's span it is shown no right indicator at all rather than booked.
        const auto toward = [](float degrees) {
            return Point{std::sin(degrees * float(rad)), std::cos(degrees * float(rad))};
        };
        const Point corner = toward(-127) * 23, out = toward(-16);
        const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {0, 200}, 7, 1),
                                   street({0, 0}, {200, 0}, 7, 1), street({0, 0}, corner, 7, 1),
                                   street(corner, corner + toward(-127) * 200, 7, 1),
                                   street(corner, corner + out * 200, 7, 1)});
        Game g(catalog, city);
        const auto trace = pilotTo(g, {1.75f, -120}, {0, 1}, corner + out * 120 + left(out) * 1.75f);
        const auto& spans = trace.spans;
        const auto right = std::find_if(spans.begin(), spans.end(), [](const SignalSpan& span) {
            return span.cause == SignalSpan::Turning && span.side == 1;
        });
        bool shown = right != spans.end() && right->to <= right->at + .01f;
        for (size_t i = 0; shown && i < trace.along.size(); ++i) {
            const bool before = trace.along[i] > right->from + 1 && trace.along[i] < right->at - 1;
            shown &= !before || trace.signal[i] == 1;
        }
        const bool arrived = distance(trace.at.back(), corner + out * 120) < Route::arrivalRadius;
        require(
            arrived && shown && g.tickets.empty(),
            "a right turn the route undoes by a left turn 23 m on is signalled right from SIGNAL_BEFORE up "
            "to its node, and nothing is booked");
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
    // in lane 0 of the first piece and lane 1 of the second, the right lane for less than the 20 s
    // that 通行帯違反 waits.
    const auto city = network(
        joined({pieces({0, -400}, {0, 0}, 14, 2, 400, 60), pieces({0, 0}, {0, 400}, 14, 2, 400, 60)}));
    const auto& first = roadAt(city, {0, -100});
    const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
    const float lane0 = first.laneOffset(north, 0), lane1 = first.laneOffset(north, 1);
    Route path;
    for (int z = -200; z < 140; ++z)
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
        vector<int> sides{found.lane ? found.lane->side : 0};
        for (const auto& turn : found.turns)
            sides.push_back(turn.side);
        for (const int side : sides) {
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

void checkUturnLinkPlan() {
    // Two one-way carriageways 6 m apart, east-bound at z = 0 and west-bound on its right, joined by a link
    // at x = 100; the west-bound bends away north past x = 0. Round the end instead: on to x = 300, out
    // around a block of 100 m by 66 m and into the west-bound from its start.
    const auto city = [](bool noUturn) {
        auto east = street({-300, 0}, {100, 0}, 7, 2);
        east.backward = 0;
        auto eastOn = street({100, 0}, {300, 0}, 7, 2);
        eastOn.backward = 0;
        vector<Road> roads{east, eastOn, street({100, 0}, {100, 6}, 5.2f, 1)};
        for (const auto& [a, b] :
             {std::pair{Point{300, 6}, Point{100, 6}}, std::pair{Point{100, 6}, Point{0, 6}},
              std::pair{Point{0, 6}, Point{-60, 60}}, std::pair{Point{-60, 60}, Point{-300, 60}}}) {
            auto west = street(a, b, 7, 2);
            west.backward = 0;
            if (noUturn)
                west.addSection(rules::noUturnCode);
            roads.push_back(west);
        }
        roads.push_back(street({300, 0}, {300, -60}, 7, 1));
        roads.push_back(street({300, -60}, {400, -60}, 7, 1));
        roads.push_back(street({400, -60}, {400, 6}, 7, 1));
        auto into = street({400, 6}, {300, 6}, 7, 2);
        into.backward = 0;
        roads.push_back(into);
        return network(roads);
    };
    const Point goal{-150, 60 + 1.75f};
    const auto usesLink = [&](const City& c) {
        const auto route = c.graph.plan({-100, 1.75f}, {1, 0}, goal);
        const int link = c.graph.locate({100, 3}, 2, {0, 1}).step.edge;
        const bool reaches = !route.empty() && distance(route.path.back(), goal) < Route::arrivalRadius;
        const bool through = std::any_of(route.source.begin(), route.source.end(),
                                         [&](Step step) { return step.edge == link; });
        return std::pair{reaches, through};
    };
    require(usesLink(city(false)) == std::pair{true, true},
            "where U-turns are allowed the planner turns round through the link between the carriageways");
    require(
        usesLink(city(true)) == std::pair{true, false},
        "onto a carriageway marked 転回禁止 it does not turn round through the link: it goes round the end");
}

int countKind(const Game& g, law::Kind kind) {
    return int(
        std::count_if(g.tickets.begin(), g.tickets.end(), [&](const Ticket& t) { return t.kind == kind; }));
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
        require(booked, "by hand, crossing a yellow lane line is booked even with the indicator");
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
    // A path across the line installed by hand, which planDrive never draws (checkPilotLaneBan): the
    // autopilot is let off nothing, as on the Web.
    require(countKind(g, law::Kind::laneChange) == 1,
            "the pilot's own crossing of a yellow lane line is booked");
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
            if (noUturn)
                road.addSection(rules::noUturnCode);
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
        road.addSection(rules::noUturnCode);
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
        road.addSection(rules::noUturnCode);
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
    require(g.tickets.empty(), "the pilot along a 進路変更禁止 street keeps its lane: nothing booked");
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
    // main.ts isDriving: while the licence is suspended the street and cabin rules are not judged.
    const auto suspended = seat.game();
    suspended->driver.belt = false;
    suspended->record.prior = 1;
    suspended->record.suspendedDays = 89;
    SeatDrive::hold(*suspended, 11, 2);
    require(suspended->tickets.empty(), "a suspended driver without the belt is not booked for it");
    suspended->action(Action::Phone);
    require(countKind(*suspended, law::Kind::phone) == 1,
            "but the phone, booked outside the Web's driving checks, still is");
    suspended->action(Action::Back);
    suspended->action(Action::NextDay);
    require(suspended->screen == Screen::DayEnd && !suspended->pending.any(),
            "3 points at 前歴 1 bring no new 処分");
    suspended->action(Action::NextDay);
    require(suspended->record.suspendedDays == 88 && suspended->record.prior == 1,
            "so the day served is the only one taken off the suspension");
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
    // Nor while the police hold the car (a story told), when no rule is looked at.
    const auto held = seat.game();
    held->keys.horn = true;
    SeatDrive::hold(*held, 0, .3f);
    held->police.debugStory(*held, pursuit::StoryKind::laterVisit);
    held->keys.horn = false;
    SeatDrive::hold(*held, 0, 1);
    held->police.skip(*held);
    held->keys.horn = true;
    SeatDrive::hold(*held, 0, .2f);
    require(held->tickets.empty(), "nor is one before the story added to one after it");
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
    require(open(30, [](Game& g) { g.accident.emplace(); }) == 0, "nor to call for the injured");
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

// A car left at `p` on foot, its driver at `foot`, at the moment the car's place has been judged.
std::unique_ptr<Game> leftAt(const Catalog& catalog, const City& city, Point p, Point foot) {
    auto g = std::make_unique<Game>(catalog, city);
    prepare(*g);
    g->driver.car.p = p;
    g->action(Action::Door);
    require(g->walking, "the driver gets out");
    g->foot = foot;
    g->update(dt);
    return g;
}
void wait(Game& g, float seconds) {
    for (int i = 0; i < int(seconds * Game::frequency) && g.playing(); ++i)
        g.update(dt);
}
// The 監視員's times as src/game/parkingPatrol.ts has them, written out rather than read from law::, so
// that a misread of the TS by LawRules.cmake fails here: they set out 30–90 s after the car is left
// (PATROL_SOONEST_MS 30_000, PATROL_SPREAD_MS 60_000), walk 70 m (SPAWN_DISTANCE) to 0.6 m off it
// (ARRIVED_M) at 1.25 m/s (WALK), check it for 17 s (STICKER_AT), and called off, walk from 45 m
// (LEAVE_M) to 1 m (GONE_M) of where they vanish.
constexpr float soonestS = 30, latestS = 90, checkS = 17;
constexpr float walkUpS = (70 - .6f) / 1.25f, goneS = (45 - 1) / 1.25f;
// From the driver's leaving to the 監視員's arrival at the car, and to the sticker.
float arrivalS(Point car) {
    return ParkingPatrol::delay(car) + walkUpS;
}
float stickerS(Point car) {
    return arrivalS(car) + checkS;
}
std::optional<law::Kind> banAt(const City& city, Point p, int layer = 0) {
    Pose car;
    car.p = p;
    return parkingBan(city, parkedRoad(city.graph, car, layer), city.graph.rulesAt);
}

void checkNoStoppingPlaces() {
    // A T junction at the origin: a street 7 m wide along z in pieces of 3 m, so that a joint of two
    // pieces lies between the car and the node, and an avenue 14 m wide meeting it from +x.
    const auto city = network(joined({pieces({0, -200}, {0, 0}, 7, 1, 3), pieces({0, 0}, {0, 200}, 7, 1, 3),
                                      pieces({0, 0}, {200, 0}, 14, 2)}));
    // The side edge is half the widest road that meets there (7 m), and 第44条 adds 5 m.
    require(banAt(city, {2, -11}) == law::Kind::parkingNoStop &&
                banAt(city, {2, 11}) == law::Kind::parkingNoStop,
            "a car 4 m short of a junction's side edge, or past it, stands where stopping is prohibited");
    require(!banAt(city, {2, -13}) && !banAt(city, {2, 13}),
            "6 m from the side edge a car may be left, where no sign says otherwise");
    require(!banAt(city, {2, -50}), "a joint of two pieces of one street is no junction");
    // Along the avenue the edge is its own half width too, as the Web takes the widest of them all.
    require(banAt(city, {11, 5}) == law::Kind::parkingNoStop && !banAt(city, {13, 5}),
            "the distance is measured from the side edge on each of the streets that meet");
}

void checkCrosswalkPlaces() {
    auto city = network(pieces({0, -200}, {0, 200}, 7, 1, 3));
    const auto cross = [&](float z) {
        const int edge = city.graph.locate({0, z}, 5).step.edge;
        city.crossings.push_back({{-3.5f, z}, {3.5f, z}, -1, edge});
    };
    cross(.5f);
    for (const float side : {-1.f, 1.f})
        require(banAt(city, {2, .5f + 6 * side}) == law::Kind::parkingNoStop &&
                    !banAt(city, {2, .5f + 8 * side}),
                "a car 6 m from the middle of a crosswalk is within 5 m of its edge, 8 m from it is not");
    // A crosswalk of another street that ends beside this one.
    auto beside = network({street({0, -200}, {0, 200}, 7, 1), street({6, 0}, {200, 0}, 7, 1)});
    beside.crossings.push_back({{8, -3.5f}, {8, 3.5f}, -1, beside.graph.locate({100, 0}, 5).step.edge});
    require(!banAt(beside, {2, 0}), "a crosswalk of another street does not count");
}

void checkNoParkingPlaces() {
    const auto marked = [](bool parking, bool stopping) {
        auto road = street({0, -200}, {0, 200}, 7, 1);
        if (parking)
            road.addSection(rules::noParkingCode);
        if (stopping)
            road.addSection(rules::noStoppingCode);
        return network({road});
    };
    const auto noParking = marked(true, false), noStopping = marked(true, true), open = marked(false, false);
    require(banAt(noParking, {2, 0}) == law::Kind::parking &&
                banAt(noStopping, {2, 0}) == law::Kind::parkingNoStop && !banAt(open, {2, 0}),
            "符号 115 prohibits parking, 符号 65 stopping as well, and an unmarked street neither");
    require(banAt(noParking, {3.4f, 0}) == law::Kind::parking && !banAt(noParking, {3.6f, 0}) &&
                !banAt(noParking, {-3.6f, 0}) && !banAt(noParking, {40, 0}),
            "off the carriageway, by the kerb or far from any street, a car is not left on the street");
    Pose across;
    across.p = {2, 0};
    across.yaw = pi / 2;
    require(parkingBan(noParking, parkedRoad(noParking.graph, across, 0), noParking.graph.rulesAt) ==
                law::Kind::parking,
            "a car left across the street stands on it as well");
    // On a deck over the street, 5 m up.
    auto below = street({0, -200}, {0, 200}, 7, 1);
    below.addSection(rules::noParkingCode);
    auto deck = street({1, -200}, {1, 200}, 7, 1);
    deck.deck = deck.bridge = true;
    deck.addSection(rules::noStoppingCode);
    deck.y0 = deck.y1 = 5;
    const auto stacked = network({below, deck});
    Pose up;
    up.p = {2, 0};
    up.height = 5;
    require(!parkingBan(stacked, parkedRoad(stacked.graph, up, 1), stacked.graph.rulesAt) &&
                banAt(stacked, {2, 0}) == law::Kind::parking,
            "on a deck no 駐車監視員 comes, whatever the street below says; under it they do");
    // An underpass 6 m down in its cut, marked 115 (and 65).
    const auto sunk = [](bool stopping) {
        auto road = street({0, -200}, {0, 200}, 7, 1);
        road.underpass = true;
        road.addSection(rules::noParkingCode);
        if (stopping)
            road.addSection(rules::noStoppingCode);
        road.y0 = road.y1 = -6;
        return network({road});
    };
    const auto noParkingBelow = sunk(false), noStoppingBelow = sunk(true);
    Pose down;
    down.p = {2, 0};
    down.height = -6;
    const auto below115 = parkedRoad(noParkingBelow.graph, down, -1);
    require(below115 && noParkingBelow.graph.roads[size_t(below115.step.edge)].underpass,
            "a car left in an underpass stands on it");
    require(parkingBan(noParkingBelow, below115, noParkingBelow.graph.rulesAt) == law::Kind::parking &&
                parkingBan(noStoppingBelow, parkedRoad(noStoppingBelow.graph, down, -1),
                           noStoppingBelow.graph.rulesAt) == law::Kind::parkingNoStop,
            "an underpass is a street like any other: its 規制 hold there as main.ts judges it");
}

void checkSectionRules(const Catalog& catalog) {
    // 芝公園四丁目, the start by 東京タワー: the shipped data draws 転回禁止 (51) and 駐停車禁止 (65) on one
    // line.
    const Point tower{-1601.f, 2414.8f};
    const City city(catalog, tower);
    const auto m = city.graph.locate(tower, law::parkedRoadM);
    require(bool(m), "the bundled data alone has the street");
    const auto& road = city.graph.roads[size_t(m.step.edge)];
    require(road.inForce(rules::noUturnCode, city.graph.rulesAt) &&
                road.inForce(rules::noStoppingCode, city.graph.rulesAt),
            "a street takes every 規制 drawn on its line, not only the first of them");
    require(banAt(city, tower) == law::Kind::parkingNoStop,
            "a car left there stands where stopping is prohibited");
    // The crosswalks and junctions of the real streets, on the centre line of a road that touches them.
    const auto& graph = city.graph;
    // Places where the car was found on the road asked about.
    int judged = 0;
    const auto stands = [&](int edge, Point p) -> std::optional<law::Kind> {
        const auto& on = graph.roads[size_t(edge)];
        Pose car;
        car.p = p;
        car.height = on.height(p);
        const auto found = parkedRoad(graph, car, on.layer());
        // Where two roads overlap the other may be the one found; only this one is asked about.
        const bool another = found.step.edge != edge;
        if (another)
            return law::Kind::parkingNoStop;
        ++judged;
        return parkingBan(city, found, graph.rulesAt);
    };
    int crosswalks = 0, legs = 0;
    for (const auto& crossing : city.crossings) {
        const bool onStreet = crossing.edge >= 0 && !graph.roads[size_t(crossing.edge)].deck;
        if (!onStreet)
            continue;
        const auto& street = graph.roads[size_t(crossing.edge)];
        ++crosswalks;
        require(stands(crossing.edge, nearest(crossing.center(), street.a, street.b)) ==
                    law::Kind::parkingNoStop,
                "on every crosswalk of the bundled streets stopping is prohibited");
    }
    for (const auto& node : graph.nodes) {
        if (!node.junction())
            continue;
        for (const auto& leg : node.out) {
            const auto& street = graph.roads[size_t(leg.edge)];
            const bool measured = !street.deck && street.length() > 3;
            if (!measured)
                continue;
            ++legs;
            require(stands(leg.edge, street.start(leg.sign) + street.direction(leg.sign) * 3) ==
                        law::Kind::parkingNoStop,
                    "3 m into every street of every junction stopping is prohibited");
        }
    }
    require(crosswalks > 500 && legs > 1000, "the bundled streets have crosswalks and junctions to look at");
    require(judged * 10 > (crosswalks + legs) * 9, "and nearly all of them were judged on their own street");
}

void checkParkingPatrolTimes() {
    const Point here{12.5f, -80};
    std::set<int> delays;
    for (int k = 0; k < 40; ++k) {
        const Point p{float(k) * 3, 0};
        const float s = ParkingPatrol::delay(p);
        require(s >= soonestS && s <= latestS, "the pair sets out between 30 and 90 s after the car is left");
        require(std::abs(s - (soonestS + random01(seedAt(p)) * (latestS - soonestS))) < 1e-3f,
                "how far into those 60 s is the place's own draw, as Math.random's on the Web");
        delays.insert(int(s / 10));
    }
    require(delays.size() >= 5, "how soon they set out depends on where the car is left");
    using Event = ParkingPatrol::Event;
    // The first event, and when: a car abandoned from `from` on and until `to`.
    const auto watch = [&](ParkingPatrol& patrol, float from, float to, float until) {
        std::pair<Event, float> seen{Event::None, 0.f};
        for (int tick = 0; float(tick) * dt < until && seen.first == Event::None; ++tick) {
            const float now = float(tick) * dt;
            seen = {patrol.step(now >= from && now < to, here, now), now};
        }
        return seen;
    };
    const auto near = [](float a, float b) { return std::abs(a - b) < .05f; };
    ParkingPatrol first, second;
    const auto a = watch(first, 0, 1000, 400), b = watch(second, 0, 1000, 400);
    require(a.first == Event::Ticketed && near(a.second, stickerS(here)) && a == b,
            "the sticker goes on after the wait, the walk up and the check, at the same moment each time");
    ParkingPatrol checked;
    const auto called = watch(checked, 0, arrivalS(here) + 10, 400);
    require(called.first == Event::Aborted && near(called.second, arrivalS(here) + 10),
            "a driver back during their check stops it");
    ParkingPatrol approached;
    require(watch(approached, 0, arrivalS(here) - 5, 400).first == Event::None,
            "a driver back before they reach the car hears nothing of them");
    // Back at the car for a moment while they are still on their round, then away again.
    ParkingPatrol waited;
    float stuck = 0;
    for (int tick = 0; float(tick) * dt < 400 && !stuck; ++tick) {
        const float now = float(tick) * dt;
        const bool back = now >= 20 && now < 21;
        if (waited.step(!back, here, now) == Event::Ticketed)
            stuck = now;
    }
    require(near(stuck, 21 + stickerS(here)), "the wait starts over when the car is left again");
    // Back at the car for one tick during their check, then away again at once: they walk off first.
    ParkingPatrol recalled;
    const int backTick = int((arrivalS(here) + 10) / dt);
    float abortedAt = 0, ticketedAt = 0;
    for (int tick = 0; float(tick) * dt < 600 && !ticketedAt; ++tick) {
        const float now = float(tick) * dt;
        const auto seen = recalled.step(tick != backTick, here, now);
        if (seen == Event::Aborted)
            abortedAt = now;
        if (seen == Event::Ticketed)
            ticketedAt = now;
    }
    require(abortedAt > 0 && std::abs(ticketedAt - (abortedAt + goneS + stickerS(here))) < .1f,
            "called off, the pair walk out of sight before they can set out for the car again");
}

void checkParkedCar(const Catalog& catalog) {
    auto road = street({0, -200}, {0, 200}, 7, 1);
    road.addSection(rules::noParkingCode);
    const auto city = network({road});
    const Point car{2, 0};
    const auto ticketed = [&](Point foot) {
        auto g = leftAt(catalog, city, car, foot);
        wait(*g, stickerS(car) + 1);
        return g->penalty;
    };
    require(ticketed({2, 5.2f}) == law::Kind::parking && !ticketed({2, 4.8f}),
            "a car is left once its driver is more than 5 m away");
    {
        auto g = leftAt(catalog, city, car, {2, 30});
        wait(*g, stickerS(car) - 1);
        require(!g->penalty, "no sticker before the end of their check");
        g->foot = {2, 4};
        g->update(dt);
        require(g->notice == law::parkingAbortedToast, "the driver is told the 監視員 stopped the check");
        g->action(Action::Door);
        wait(*g, 60);
        require(!g->walking && !g->penalty && g->tickets.empty() && g->record.points == 0,
                "back before the sticker, nothing is recorded");
    }
    const auto answer = [&](Action choice) {
        auto g = leftAt(catalog, city, car, {2, 30});
        wait(*g, stickerS(car) + 1);
        require(g->penalty == law::Kind::parking && g->notice == law::parkingTicketedToast &&
                    g->tickets.empty(),
                "the sticker alone records nothing yet");
        require(g->stampCount == 1 && g->stamps.size() == 1 && g->stamps.back().main == "確認標章" &&
                    g->stamps.back().sub == "駐車禁止場所",
                "the 確認標章 is stamped as the 監視員 put it on the car (main.ts patrolEvent ticketed)");
        g->foot = {2, 4};
        g->action(Action::Door);
        require(g->screen == Screen::Parking, "back at the car the driver is asked how to answer it");
        g->action(choice);
        // The 出頭 hands over the record's 青切符 first (the Mac's own), taken before driving on.
        const bool appeared = choice == Action::Appear;
        require(!appeared || (g->screen == Screen::Ticket && g->ticketView.mustAccept),
                "coming forward the driver is handed the ticket to take");
        if (appeared)
            g->action(Action::Accept);
        require(g->screen == Screen::Road && !g->walking && !g->penalty,
                "answered, the driver is in the car");
        return g;
    };
    const auto& spec = lawSpec(law::Kind::parking);
    const auto appeared = answer(Action::Appear), paid = answer(Action::Pay);
    require(appeared->tickets.size() == 1 && appeared->record.points == spec.points &&
                appeared->record.fines == spec.fine,
            "coming forward books the 放置駐車違反 with its points and 反則金");
    require(paid->tickets.size() == 1 && paid->record.points == 0 && paid->record.fines == spec.fine,
            "the 放置違反金 costs the same and no points");
    const auto byParking = [](const Game& g) {
        const auto& t = g.tickets.back();
        return t.status == Ticket::Status::Caught && t.by == Ticket::Detector::Parking;
    };
    require(byParking(*appeared) && byParking(*paid),
            "both answers are caught at once by the parking enforcement (Detector::Parking), never uncaught");
    // One seal each after the 確認標章: the 放置違反金 its sum alone (main.ts chargeOwner, not book), the
    // appearance the violation's short name.
    require(paid->stampCount == 2 && paid->stamps.back().main == "放置違反金" &&
                paid->stamps.back().sub == grouped(spec.fine) + "円",
            "paying stamps the 放置違反金 with its sum, once");
    require(appeared->stampCount == 2 && appeared->stamps.back().main == shortLabel(spec.label) &&
                appeared->stamps.back().sub.empty(),
            "coming forward stamps the violation's own name, once");
    {
        auto g = leftAt(catalog, city, car, {2, 30});
        g->prefs.rules = false;
        wait(*g, stickerS(car) + 1);
        require(!g->penalty, "with the rules off the 監視員 pass the car by");
        g->prefs.rules = true;
        g->accident.emplace();
        g->accident->at = car;
        g->accident->ambulance.called = true;
        wait(*g, stickerS(car) + 1);
        require(!g->penalty, "while an accident is dealt with the car is not abandoned");
    }
    // Taken away by a taxi, out of the survey of the car's street.
    const auto elsewhere = network({street({5000, -200}, {5000, 200}, 7, 1)});
    auto g = leftAt(catalog, city, car, {2, 30});
    g->foot = {5002, 0};
    City far = elsewhere;
    far.center = {5000, 0};
    g->changeCity(far);
    wait(*g, stickerS(car) + 1);
    require(g->penalty == law::Kind::parking, "the car stays where it was left when the survey moves on");
    // The survey built again round the car, now with 符号 115 on its street (the hour moved on).
    {
        const auto unmarked = network({street({0, -200}, {0, 200}, 7, 1)});
        auto again = leftAt(catalog, unmarked, car, {2, 30});
        wait(*again, stickerS(car) + 1);
        require(!again->penalty, "on an unmarked street the car may be left");
        again->changeCity(city);
        wait(*again, stickerS(car) + 1);
        require(again->penalty == law::Kind::parking, "the place is judged again on the survey built anew");
    }
    // Under 駐停車禁止 (65) the 確認標章 names that place: the literal words, so a misread
    // noStoppingWord fails as well as the branch turned round.
    {
        auto stopping = street({0, -200}, {0, 200}, 7, 1);
        stopping.addSection(rules::noStoppingCode);
        const auto banned = network({stopping});
        auto g = leftAt(catalog, banned, car, {2, 30});
        wait(*g, stickerS(car) + 1);
        require(g->penalty == law::Kind::parkingNoStop && g->stamps.size() == 1 &&
                    g->stamps.back().main == "確認標章" && g->stamps.back().sub == "駐停車禁止場所",
                "a car left where stopping is banned is stamped 確認標章／駐停車禁止場所");
    }
    // The next day starts with neither the sticker nor the pair on their round.
    {
        auto day = leftAt(catalog, city, car, {2, 30});
        wait(*day, stickerS(car) + 1);
        require(day->penalty == law::Kind::parking, "the sticker went on the day before");
        day->action(Action::NextDay);
        day->action(Action::NextDay);
        require(!day->penalty, "the next day there is no sticker on the car");
    }
    {
        // Mid-check when the day ends, and the next day begun at home (the survey built there anew).
        auto day = leftAt(catalog, city, car, {2, 30});
        wait(*day, arrivalS(car) + 5);
        day->action(Action::NextDay);
        day->action(Action::NextDay);
        day->setScreen(Screen::Road);
        day->changeCity(city, true);
        wait(*day, checkS);
        require(day->playing() && !day->penalty && day->notice != law::parkingAbortedToast,
                "the pair on their check the day before neither stick their sticker on nor call it off");
    }
    // Left in an underpass 6 m down, marked 115.
    auto sunken = street({0, -200}, {0, 200}, 7, 1);
    sunken.underpass = true;
    sunken.addSection(rules::noParkingCode);
    sunken.y0 = sunken.y1 = -6;
    const auto cut = network({sunken});
    auto below = std::make_unique<Game>(catalog, cut);
    prepare(*below);
    below->driver.car.p = car;
    below->driver.car.height = -6;
    below->driver.layer = -1;
    // Why not Action::Door: Game::exitPoint finds no place to step out in this bare cut (why was not
    // looked into); the place is judged the same once the driver is away on foot.
    below->walking = true;
    below->foot = {2, 30};
    wait(*below, stickerS(car) + 1);
    require(below->penalty == law::Kind::parking, "the 監視員 come down into an underpass as well");
}

// `roads` under the section code `code` at `time` (all day by default), both ways.
vector<Road> under(vector<Road> roads, int code, RuleTime time = {}) {
    for (auto& road : roads)
        road.addSection(code, time);
    return roads;
}
// 7:00–9:30 every day.
const RuleTime rushHour{{{420, 570, 0}}, {}};
// Drive by hand along `path` between two distances at `kmh`, sounding the horn where `horn` says.
void driveHorn(Game& g, const Route& path, float from, float to, float kmh,
               const std::function<bool(float)>& horn) {
    auto& d = g.driver;
    const float v = kmh / 3.6f;
    const int ticks = int((to - from) / (v * dt));
    for (int tick = 0; tick < ticks; ++tick) {
        const float s = from + float(tick) * v * dt;
        d.car.p = path.sample(s);
        d.car.yaw = yawOf(path.tangent(s));
        d.speed = v;
        d.lateralSpeed = d.yawRate = 0;
        d.indicator = 0;
        g.keys.horn = horn(s);
        g.update(dt);
    }
    g.keys.horn = false;
}
Route northAt(float x, float from, float to) {
    Route path;
    for (int z = int(from); z <= int(to); ++z)
        path.append({x, float(z)});
    return path;
}

void checkRuleTimes() {
    require(rushHour.inForce({466, 1}) && !rushHour.inForce({600, 1}),
            "a row of 7:00–9:30 holds at 7:46 and not at 10:00");
    const RuleTime night{{{1320, 300, 0}}, {}};
    require(night.inForce({1380, 1}) && night.inForce({180, 2}) && !night.inForce({720, 1}),
            "a row from 22:00 to 5:00 holds either side of midnight and not at noon");
    const RuleTime saturdayNight{{{1320, 300, 4}}, {}};
    require(saturdayNight.inForce({1380, 6}) && saturdayNight.inForce({180, 0}) &&
                !saturdayNight.inForce({180, 6}),
            "a window over midnight belongs to the day it starts on (曜日コード 4 土)");
    const RuleTime weekdays{{}, {{0, 1440, 1}}};
    require(weekdays.inForce({720, 3}) && !weekdays.inForce({720, 0}) && !weekdays.inForce({720, 6}),
            "a row lifted on Saturdays and Sundays (除外 1 土日) holds on a Wednesday only");
    const RuleTime sundays{{{0, 1440, 5}}, {}};
    require(sundays.inForce({720, 0}) && !sundays.inForce({720, 1}), "曜日コード 5 is Sunday alone");
    require(RuleTime{}.inForce({0, 0}) && RuleTime{}.inForce({1439, 6}), "a row without hours always holds");
    // Round the clock as ruleTime.ts readTime + isAllDay read it (Road::closedAllDay, the units' one-way).
    require(RuleTime{{}, {{0, 1440, 1}}}.allDay(),
            "a row with no `on` is round the clock whatever its `off`");
    require(RuleTime{{{0, 1440, 0}}, {}}.allDay(), "0–1440 of every day with no `off` is round the clock");
    require(!RuleTime{{{0, 1440, 0}}, {{0, 1440, 1}}}.allDay(), "but not with an `off` beside it");
    require(!rushHour.allDay(), "nor a row of some hours (7:00–9:30)");
    // Two of three points found by a 7:00–9:30 row and the third by an all-day one: the majority (2) is
    // reached only while the first holds.
    Road road;
    road.sectionQuorum = 2;
    road.sections.push_back({rules::noParkingCode, rushHour, true, true, 0b011});
    road.sections.push_back({rules::noParkingCode, {}, true, true, 0b100});
    require(road.inForce(rules::noParkingCode, {480, 1}) && !road.inForce(rules::noParkingCode, {600, 1}),
            "a code holds where the points that found its rows in force reach the majority");
    require(!road.inForce(rules::noStoppingCode, {480, 1}), "and no other code holds there");
}

void checkSectionSides() {
    using rules::busLaneCode;
    require(sectionWays(busLaneCode, 0, 1) == SectionWays{true, false} &&
                sectionWays(busLaneCode, 0, -1) == SectionWays{false, true},
            "a one-sided 1112 row covers the way it runs along (the left of its coordinate order)");
    require(sectionWays(busLaneCode, rules::BOTH_WAYS_ROW, 1) == SectionWays{} &&
                sectionWays(rules::busPriorityCode, rules::BOTH_WAYS_ROW, -1) == SectionWays{},
            "a row of both sides covers both ways");
    require(sectionWays(rules::noParkingCode, 0, 1) == SectionWays{},
            "a one-sided row of any code but the lanes' covers the whole road, as applyRegulations keeps it");
    Road road;
    road.addSection(busLaneCode, {}, 1);
    require(road.inForce(busLaneCode, {}, 1) && !road.inForce(busLaneCode, {}, -1) &&
                road.inForce(busLaneCode, {}),
            "a road's one-sided lane answers for its own way, and for either way when no way is asked");
}

void checkTimedSections(const Catalog& catalog) {
    // 徐行 7:00–9:30 on a straight street: 20 km/h at 8:00 is booked, at 10:00 it is not.
    const auto slowCity = network(under(pieces({0, -200}, {0, 200}, 7, 1), rules::slowCode, rushHour));
    const auto path = northAt(1.75f, -150, 150);
    const auto slowAt = [&](float hour) {
        Game g(catalog, slowCity);
        prepare(g);
        g.prefs.clock = hour;
        driveAlong(g, path, 0, 100, 20, noIndicator);
        return countKind(g, law::Kind::slow);
    };
    require(slowAt(8) == 1 && slowAt(10) == 0, "徐行 of 61 is judged in its hours only");
    // 転回禁止 7:00–9:30.
    const auto uturnCity = network(under(pieces({0, -200}, {0, 200}, 7, 1), rules::noUturnCode, rushHour));
    const auto back = turnBack();
    const float turn = back.project({0, 1.75f});
    const auto uturnAt = [&](float hour) {
        Game g(catalog, uturnCity);
        prepare(g);
        g.prefs.clock = hour;
        driveAlong(g, back, turn - 20, turn + 25, 5, noIndicator);
        return countKind(g, law::Kind::uturn);
    };
    require(uturnAt(8) == 1 && uturnAt(10) == 0, "転回禁止 of 51 is judged in its hours only");
    // 駐車禁止 (115) and 駐停車禁止 (65) 7:00–9:30.
    const auto parked = [&](int code, int minutes) {
        auto city = network({under({street({0, -200}, {0, 200}, 7, 1)}, code, rushHour)});
        Pose car;
        car.p = {2, 0};
        return parkingBan(city, parkedRoad(city.graph, car, 0), {minutes, 1});
    };
    require(parked(rules::noParkingCode, 480) == law::Kind::parking && !parked(rules::noParkingCode, 600) &&
                parked(rules::noStoppingCode, 480) == law::Kind::parkingNoStop &&
                !parked(rules::noStoppingCode, 600),
            "a car left under 115 or 65 is judged in their hours only");
}

void checkNoCrossing(const Catalog& catalog) {
    // North on the left half of a two-way street under 車両横断禁止, then across to the right, 1.5 m
    // beyond its right edge (3.5 m off the centre line), starting `at` metres along.
    const auto across = [](int at) {
        Route path;
        for (int z = -150; z < at; ++z)
            path.append({1.75f, float(z)});
        // 6.75 m across over 4.5 m on.
        constexpr float run = 4.5f;
        for (int k = 0; k <= 10; ++k)
            path.append({mix(1.75f, -5.f, float(k) / 10), float(at) + run * float(k) / 10});
        for (int metre = 1; metre < 12; ++metre)
            path.append({-5.f, float(at) + run + float(metre)});
        return path;
    };
    const auto crossings = [&](const City& city, const Route& path, float kmh, float standS = 0,
                               float standAt = 0) {
        Game g(catalog, city);
        prepare(g);
        if (standS <= 0) {
            driveAlong(g, path, 10, path.length() - 1, kmh, noIndicator);
            return countKind(g, law::Kind::noCrossing);
        }
        driveAlong(g, path, 10, standAt, kmh, noIndicator);
        g.driver.speed = 0;
        for (int tick = 0; tick < int(standS * Game::frequency); ++tick)
            g.update(dt);
        driveAlong(g, path, standAt, path.length() - 1, kmh, noIndicator);
        return countKind(g, law::Kind::noCrossing);
    };
    const auto marked = network(under(pieces({0, -200}, {0, 200}, 7, 1), rules::noVehicleCrossingCode));
    require(crossings(marked, across(-60), 20) == 1,
            "from the left half to 1.5 m beyond the right edge of a 車両横断禁止 street is booked once");
    require(crossings(network(pieces({0, -200}, {0, 200}, 7, 1)), across(-60), 20) == 0,
            "where the sign is not, the same crossing is not booked");
    // A side street on the left at the origin ends the street there.
    const auto junction =
        network(under(joined({pieces({0, -200}, {0, 0}, 7, 1), pieces({0, 0}, {0, 200}, 7, 1),
                              pieces({0, 0}, {200, 0}, 7, 1)}),
                      rules::noVehicleCrossingCode));
    require(crossings(junction, across(-60), 20) == 1 && crossings(junction, across(-14), 20) == 0,
            "within 15 m of a junction (10 m short of it) the crossing is turning into a side street, not "
            "booked");
    // Standing 16 s on the right half on the way across (where the left half is not read again): the
    // left half is stale by the time the car goes off the edge.
    const auto halfway = across(-60);
    const float rightHalf = halfway.project({-2, -60 + 4.5f * (1.75f + 2) / 6.75f});
    require(crossings(marked, halfway, 10, 1, rightHalf) == 1 &&
                crossings(marked, halfway, 10, 16, rightHalf) == 0,
            "a crossing 15 s or more after the car last ran on the left half is not booked");
    // A street of its own beside it, its edge 0.5 m beyond this one's: the car comes onto it first.
    auto beside = under(pieces({0, -200}, {0, 200}, 7, 1), rules::noVehicleCrossingCode);
    beside.push_back(street({-7.5f, -200}, {-7.5f, 200}, 7, 1));
    require(crossings(network(beside), across(-60), 20) == 0,
            "coming onto another street on the way off the right edge is no crossing");
}

void checkHornRequired(const Catalog& catalog) {
    // North to a junction at the origin (a side street to the left) and on north under 警笛鳴らせ.
    const auto city = network(
        joined({pieces({0, -200}, {0, 0}, 7, 1), under(pieces({0, 0}, {0, 200}, 7, 1), rules::hornCode),
                pieces({0, 0}, {-200, 0}, 7, 1)}));
    const auto path = northAt(1.75f, -150, 150);
    const float kmh = 30;
    const auto drive = [&](const std::function<bool(float)>& horn) {
        auto g = std::make_unique<Game>(catalog, city);
        prepare(*g);
        driveHorn(*g, path, 50, 260, kmh, horn);
        return std::pair{countKind(*g, law::Kind::hornRequired), countKind(*g, law::Kind::hornMisuse)};
    };
    const auto at = [&](float z) { return path.project({1.75f, z}); };
    require(drive([](float) { return false; }).first == 1,
            "30 m into a 警笛鳴らせ street without the horn is 警音器吹鳴義務違反");
    // A tap 2 s before the street (16.7 m at 30 km/h), shorter than HORN_HELD_S.
    const float before = kmh / 3.6f * 2;
    const float tap = kmh / 3.6f * law::hornHeldS * .5f;
    const auto tapped = drive([&](float s) { return s >= at(-before) && s < at(-before) + tap; });
    require(tapped.first == 0 && tapped.second == 0,
            "a tap 2 s before entering is the horn the sign asks for");
    // Held 1 s far from the street (z = -100), and 1 s on it (z = 60, after the entry was judged).
    const float second = kmh / 3.6f;
    require(drive([&](float s) { return s >= at(-100) && s < at(-100) + second; }).second == 1,
            "held 1 s with nobody about 100 m short of the street is 警音器使用制限違反");
    require(drive([&](float s) { return s >= at(60) && s < at(60) + second; }).second == 0,
            "held 1 s on the street is the law's horn, not 警音器使用制限違反");
    // Standing 8 m short of the junction where the street starts, held 1 s.
    Game g(catalog, city);
    prepare(g);
    g.driver.car.p = {1.75f, -8};
    g.driver.car.yaw = yawOf({0, 1});
    g.driver.speed = 0;
    for (int tick = 0; tick < int(1.5f * Game::frequency); ++tick) {
        g.keys.horn = tick < Game::frequency;
        g.update(dt);
    }
    require(countKind(g, law::Kind::hornMisuse) == 0,
            "held 1 s 8 m short of the junction where a 警笛鳴らせ street starts is not 警音器使用制限違反");
}

void checkPilotHorn(const Catalog& catalog) {
    const auto city = network(
        joined({pieces({0, -200}, {0, 0}, 7, 1), under(pieces({0, 0}, {0, 200}, 7, 1), rules::hornCode),
                pieces({0, 0}, {-200, 0}, 7, 1)}));
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.traffic = {};
    g.reset({1.75f, -120}, {0, 1});
    g.setScreen(Screen::Road);
    g.guideTo({{1.75f, 150}, "終点", "point", ""});
    g.action(Action::Pilot);
    require(g.automatic && !g.guide.route.empty(), "the test route can be driven by the pilot");
    // When each tap began and where the car was, and when the car came onto the street (past the node).
    vector<std::pair<float, float>> taps;
    std::optional<float> entered;
    bool sounding = false;
    for (int tick = 0; tick < 90 * Game::frequency && g.automatic; ++tick) {
        g.update(dt);
        const float z = g.driver.car.p.z;
        const bool rises = g.pilotHornSounding() && !sounding;
        sounding = g.pilotHornSounding();
        if (rises)
            taps.push_back({g.seconds, z});
        if (!entered && z > 0)
            entered = g.seconds;
    }
    require(entered && g.driver.car.p.z > 60 && g.tickets.empty(),
            "the pilot drives through a 警笛鳴らせ street unbooked");
    const bool tappedBefore = std::any_of(taps.begin(), taps.end(), [&](auto tap) {
        return tap.first <= *entered && tap.first >= *entered - law::hornBeforeMs / 1000;
    });
    const bool tappedInside =
        std::any_of(taps.begin(), taps.end(), [](auto tap) { return tap.second > law::hornJudgeM; });
    require(tappedBefore && !tappedInside,
            "the pilot taps the horn within BEFORE_MS before the street, and not again once 30 m in");
}

// A car of the traffic going north along x = `x` from z = `z` at `kmh`, numbered `id`.
Traffic::Driver northbound(int id, float x, float z, float kmh) {
    Traffic::Driver car;
    car.id = id;
    car.pose.p = {x, z};
    car.pose.yaw = yawOf({0, 1});
    car.speed = kmh / 3.6f;
    return car;
}
// The car's centre at `t` between keyframes {t, x, z}, on straight lines between them.
Point keyed(const vector<std::array<float, 3>>& keys, float t) {
    for (size_t k = 1; k < keys.size(); ++k) {
        const auto &a = keys[k - 1], &b = keys[k];
        const bool isWithin = t <= b[0];
        if (!isWithin)
            continue;
        const float f = (t - a[0]) / (b[0] - a[0]);
        return {mix(a[1], b[1], f), mix(a[2], b[2], f)};
    }
    return {keys.back()[1], keys.back()[2]};
}
// Drive by hand for `seconds`, the car's centre at `at(t)` and its nose the way it goes, while `other`
// goes north at its own speed (moved each tick: the traffic does not tick in these tests).
void passBy(Game& g, const std::function<Point(float)>& at, const Traffic::Driver& other, float seconds) {
    g.traffic.cars = {other};
    for (int tick = 0; tick < int(seconds * Game::frequency); ++tick) {
        const float t = float(tick) * dt;
        const Point p = at(t), next = at(t + dt);
        auto& d = g.driver;
        d.car.p = p;
        d.car.yaw = yawOf(next - p);
        d.speed = distance(next, p) / dt;
        d.lateralSpeed = d.yawRate = 0;
        d.indicator = 0;
        g.traffic.cars.front().pose.p = other.pose.p + Point{0, other.speed * t};
        g.update(dt);
    }
}
// 40 km/h north from z = -215, 15 m behind a car at 20 km/h in its line at x = `line`: out to x = `out`
// from 1 s to 2 s, level with it at 2.7 s, back to `line` from 4.5 s to 5.5 s.
std::function<Point(float)> overtaking(float line, float out) {
    return [=](float t) {
        const float z = -215 + 40 / 3.6f * t;
        return Point{keyed({{0, line, 0}, {1, line, 0}, {2, out, 0}, {4.5f, out, 0}, {5.5f, line, 0}}, t).x,
                     z};
    };
}

void checkOvertakeBan(const Catalog& catalog) {
    // A two-way street of two lanes each way under 追越し禁止, the car in the outer lane (x = 5.25).
    const auto city = network(under(pieces({0, -300}, {0, 300}, 14, 2, 19.5f, 60), rules::noOvertakeCode));
    const auto passes = [&](const std::function<Point(float)>& at, const Traffic::Driver& other,
                            float seconds = 8) {
        Game g(catalog, city);
        prepare(g);
        passBy(g, at, other, seconds);
        require(!g.accident, "the car passed by touches nothing");
        return countKind(g, law::Kind::overtake);
    };
    const auto slow = northbound(1, 5.25f, -200, 20);
    require(passes(overtaking(5.25f, 1.75f), slow) == 1,
            "out of the line behind a car at 20 km/h and level with it beside it under 追越し禁止 is one "
            "追越し違反");
    require(passes(overtaking(5.25f, -1.75f), slow) == 0,
            "level with it 7 m to the side (more than BESIDE_M) is no 追越し");
    // Behind it at 20 km/h, out beside it from 1 s to 2 s and held there 10 m back, then past it at 40 km/h
    // `ago` seconds after the last look right behind it (in line until 1.2 m of the 3.5 m out).
    const auto heldBack = [](float ago) {
        const float run = 20 / 3.6f, fast = 40 / 3.6f;
        const float lastInLine = 1 + law::overtakeInLineM / 3.5f, closing = 10 / (fast - run);
        const float held = ago - (2 + closing - lastInLine);
        return [=](float t) {
            const float x = keyed({{0, 5.25f, 0}, {1, 5.25f, 0}, {2, 1.75f, 0}}, t).x;
            const float z = t < 2 + held ? -210 + run * t : -210 + run * (2 + held) + fast * (t - 2 - held);
            return Point{x, z};
        };
    };
    require(passes(heldBack(14), slow, 18) == 1,
            "past it 14 s after it was last right behind it is a 追越し");
    require(passes(heldBack(16), slow, 20) == 0,
            "past it 16 s after (more than WINDOW_MS) it was last right behind it is no 追越し");
    auto above = slow;
    above.pose.height = 6;
    require(passes(overtaking(5.25f, 1.75f), above) == 0,
            "the same pass of a car 6 m above (on a deck over the street) is no 追越し");
    require(passes(overtaking(5.25f, 1.75f), northbound(1, 5.25f, -190, 0)) == 0,
            "going round a car standing still is no 追越し");
}

void checkCentreLine(const Catalog& catalog) {
    // A two-way street of two lanes each way with a yellow centre line, the car slow at x = 4.
    auto roads = pieces({0, -300}, {0, 300}, 14, 2, 19.5f, 60);
    for (auto& road : roads)
        road.noOvertake = true;
    const auto city = network(roads);
    const auto slow = northbound(1, 4, -200, 20);
    const auto passes = [&](float out) {
        Game g(catalog, city);
        prepare(g);
        passBy(g, overtaking(4, out), slow, 8);
        require(!g.accident, "the car passed by touches nothing");
        return std::pair{countKind(g, law::Kind::centreLine), countKind(g, law::Kind::keepLeft)};
    };
    require(passes(-.3f) == std::pair{1, 0},
            "past it with the centre 0.3 m right of a yellow centre line (the body over it) is one はみ出し");
    require(passes(1) == std::pair{0, 0},
            "past it with the centre 1.0 m left of the line (the body inside) is none");
    require(passes(-1.6f) == std::pair{0, 1},
            "1.6 m right of the line for more than 2 s is booked as 右側通行 alone, not again as はみ出し");
}

void checkCentreLineAsymmetric(const Catalog& catalog) {
    // A yellow-lined street of `north` lanes north and `south` lanes south, its pieces drawn northward or
    // southward (`reversed`: Road::direction() south, so the located step runs against it going north).
    const auto town = [](int north, int south, bool reversed) {
        auto roads = reversed ? pieces({0, 300}, {0, -300}, 14, 1, 19.5f, 60)
                              : pieces({0, -300}, {0, 300}, 14, 1, 19.5f, 60);
        for (auto& road : roads) {
            road.forward = reversed ? south : north;
            road.backward = reversed ? north : south;
            road.noOvertake = true;
        }
        return network(roads);
    };
    // Where the line is painted (Road::centreLine, off the axis) as an x.
    const auto lineXOf = [](const City& city) {
        const auto& first = roadAt(city, {0, -100});
        return (left(first.direction()) * first.centreLine()).x;
    };
    for (const bool reversed : {false, true}) {
        const auto city = town(2, 1, reversed);
        const float lineX = lineXOf(city);
        require(std::abs(lineX) > 1, "the test street's centre line is off its axis");
        const auto& first = roadAt(city, {0, -100});
        const int northSign = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
        require(first.lanes(northSign) == 2 && lineX < 0,
                "the two-lane side is north, its line right of the axis going north");
        for (const Point facing : {Point{0, 1}, Point{0, -1}}) {
            const Point p{1, -100};
            const auto m = city.graph.locate(p, 10, facing);
            const float side = streetSample(city.graph, m, p, facing, 40, 0, {}).side;
            const float expected = facing.z > 0 ? p.x - lineX : lineX - p.x;
            require(std::abs(side - expected) < .01f,
                    "the 右側通行 check reads the car's place from the painted centre line, either way along "
                    "a street of different lane counts each way, whichever way its pieces are drawn");
        }
    }
    // A car at 20 km/h north `lead` m left of the line, passed with the centre `out` m left of it.
    const auto passes = [&](int north, int south, bool reversed, float lead, float out) {
        const auto city = town(north, south, reversed);
        const float lineX = lineXOf(city);
        Game g(catalog, city);
        prepare(g);
        passBy(g, overtaking(lineX + lead, lineX + out), northbound(1, lineX + lead, -200, 20), 8);
        require(!g.accident, "the car passed by touches nothing");
        return std::pair{countKind(g, law::Kind::centreLine), countKind(g, law::Kind::keepLeft)};
    };
    for (const bool reversed : {false, true}) {
        require(passes(2, 1, reversed, 5.25f, 1.75f) == std::pair{0, 0},
                "out of the outer lane into the inner lane of the two-lane side (the centre on the axis, "
                "1.75 m left of the painted line) to pass is no はみ出し");
        require(
            passes(1, 2, reversed, 3.15f, .65f) == std::pair{1, 0},
            "on the one-lane side, past it with the centre 0.65 m left of the painted line (the body over "
            "it, though 2.4 m left of the axis) is one はみ出し");
    }
}

void checkCentreLineSettles(const Catalog& catalog) {
    // A two-way street of two lanes each way with a yellow centre line; level with a car at 20 km/h at
    // 2.7 s with the centre 0.3 m right of the line, and held there.
    auto roads = pieces({0, -300}, {0, 300}, 14, 2, 19.5f, 60);
    for (auto& road : roads)
        road.noOvertake = true;
    const auto city = network(roads);
    const auto heldOut = [](float t) {
        return Point{keyed({{0, 4, 0}, {1, 4, 0}, {2, -.3f, 0}}, t).x, -215 + 40 / 3.6f * t};
    };
    const auto booked = [&](float seconds) {
        Game g(catalog, city);
        prepare(g);
        passBy(g, heldOut, northbound(1, 4, -200, 20), seconds);
        return countKind(g, law::Kind::centreLine);
    };
    const float level = 15 / (20 / 3.6f), settle = law::keepLeftHeldS + law::overtakeSettleAfterMs / 1000;
    require(booked(level + settle - .1f) == 0,
            "a pass over the line not back on its own half is not booked before HELD_MS + SETTLE_AFTER_MS");
    require(booked(level + settle + .1f) == 1,
            "and is booked as one はみ出し once HELD_MS + SETTLE_AFTER_MS is past, still over the line");
}

void checkOvertakeMemory() {
    // OvertakeLaw alone on a street of two lanes each way: right behind a car (10 m ahead in its line),
    // then level with it in the next lane, under 追越し禁止 or at a yellow centre line.
    const auto look = [](const City& city, float t, Point p, bool jumped = false) {
        OvertakeSample s;
        s.p = p;
        s.facing = {0, 1};
        // Reach past the outer lane's 5.25 m off the axis, as the game's lawRoad does.
        s.road = city.graph.locate(p, 10, s.facing);
        s.seconds = t;
        s.jumped = jumped;
        return s;
    };
    const vector<Traffic::Driver> ahead{northbound(7, 5.25f, -205, 20)},
        beside{northbound(7, 5.25f, -201, 20)};
    const auto banned = network(under(pieces({0, -300}, {0, 300}, 14, 2, 19.5f, 60), rules::noOvertakeCode));
    const auto banPass = [&](bool forget) {
        OvertakeLaw law;
        law.step(banned.graph, look(banned, 0, {5.25f, -215}), ahead);
        if (forget)
            law.forgetCars();
        return law.step(banned.graph, look(banned, 1, {1.75f, -200}), beside).overtake;
    };
    require(banPass(false), "level with a car it was right behind is a 追越し under 追越し禁止");
    require(!banPass(true), "after forgetCars (the traffic numbered afresh) the same number is no car it was "
                            "behind, and drawing level with it is no 追越し");
    auto roads = pieces({0, -300}, {0, 300}, 14, 2, 19.5f, 60);
    for (auto& road : roads)
        road.noOvertake = true;
    const auto yellow = network(roads);
    const auto linePass = [&](bool jumpBack) {
        OvertakeLaw law;
        law.step(yellow.graph, look(yellow, 0, {5.25f, -215}), ahead);
        const bool atPass = law.step(yellow.graph, look(yellow, 1, {-.3f, -200}), beside).centreLine;
        const vector<Traffic::Driver> behind{northbound(7, 5.25f, -198, 20)};
        const bool back =
            law.step(yellow.graph, look(yellow, 1.5f, {5.25f, -190}, jumpBack), behind).centreLine;
        return std::pair{atPass, back};
    };
    require(
        linePass(false) == std::pair{false, true},
        "a pass with the centre 0.3 m right of the yellow line is settled as はみ出し once back on its half");
    require(linePass(true) == std::pair{false, false},
            "a jump while the pass waits forgets it and the sideways positions: nothing is settled");
}

void checkPilotFollows(const Catalog& catalog) {
    // A two-way street of one lane each way with a yellow centre line, a car at 20 km/h 40 m ahead.
    auto roads = pieces({0, -300}, {0, 300}, 7, 1, 19.5f, 60);
    for (auto& road : roads)
        road.noOvertake = true;
    const auto city = network(roads);
    const auto& first = roadAt(city, {0, -100});
    const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
    const float lane = first.laneOffset(north, 0);
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.traffic = {};
    g.reset({lane, -250}, {0, 1});
    g.setScreen(Screen::Road);
    g.guideTo({{lane, 250}, "終点", "point", ""});
    g.action(Action::Pilot);
    require(g.automatic && !g.guide.route.empty(), "the test route can be driven by the pilot");
    g.traffic.cars = {northbound(1, lane, -210, 20)};
    float leastAhead = 1e9f;
    for (int tick = 0; tick < 50 * Game::frequency && g.automatic; ++tick) {
        auto& slow = g.traffic.cars.front();
        slow.pose.p.z += slow.speed * dt;
        g.update(dt);
        const float ahead = slow.pose.p.z - g.driver.car.p.z;
        leastAhead = std::min(leastAhead, ahead);
    }
    require(leastAhead < law::overtakeBehindM && leastAhead > 0 && g.tickets.empty(),
            "the pilot behind a slow car on a yellow-lined street follows it within BEHIND_M, never level, "
            "unbooked");
}

// An avenue north and south at x = 0 of `lanes` lanes each way (3.5 m each), crossed at z = 200 by a street
// of one lane each way; the pieces from z = `bannedFrom` to the crossing are marked 進路変更禁止.
City avenueWithTurn(int lanes, float bannedFrom = 1e9f) {
    const float width = float(lanes) * 7 + .55f;
    vector<Road> roads;
    const bool banned = bannedFrom < 200;
    roads.push_back(street({0, -400}, {0, banned ? bannedFrom : 200}, width, lanes, 50));
    if (banned) {
        roads.push_back(street({0, bannedFrom}, {0, 200}, width, lanes, 50));
        roads.back().noChange = true;
    }
    roads.push_back(street({0, 200}, {0, 400}, width, lanes, 50));
    roads.push_back(street({0, 200}, {-200, 200}, 7, 1));
    roads.push_back(street({0, 200}, {200, 200}, 7, 1));
    return network(roads);
}
// The lane the route lies in each metre along the avenue's approach north (fractional), by z.
vector<std::pair<float, float>> approachLanes(const City& city, const Route& route) {
    vector<std::pair<float, float>> lanes;
    for (int metre = 0; float(metre) < route.length(); ++metre) {
        const Point p = route.sample(float(metre));
        const bool approach = p.z < 200 - 20;
        if (!approach)
            continue;
        const auto m = city.graph.locate(p, 15, {0, 1});
        const auto& road = city.graph.roads[m.step.edge];
        lanes.emplace_back(p.z, laneAtSide(road, m.step.sign, m.side));
    }
    return lanes;
}
bool lanesWhere(const vector<std::pair<float, float>>& lanes, float from, float to,
                const std::function<bool(float)>& holds) {
    bool any = false;
    for (const auto& [z, lane] : lanes) {
        const bool within = z >= from && z <= to;
        if (!within)
            continue;
        any = true;
        if (!holds(lane))
            return false;
    }
    return any;
}
Point westbound(float x) {
    return {x, 200 + 1.75f};
}

void checkLanePlan() {
    constexpr float turnAt = 200;
    const float prepareFrom = turnAt - law::lanePrepareM;
    {
        const auto city = avenueWithTurn(3);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto route = city.graph.plan({road.laneOffset(north, 0), -100}, {0, 1}, westbound(-150));
        const auto lanes = approachLanes(city, route);
        const float moveM = 2 * road.laneWidth(north) / law::laneSlope;
        const auto isLane = [](float lane) {
            return [lane](float at) { return std::abs(at - lane) < .01f; };
        };
        require(lanesWhere(lanes, -100, prepareFrom - 1, isLane(0)),
                "the route keeps the leftmost of three lanes until LANE_PREPARE before a right turn");
        require(lanesWhere(lanes, prepareFrom + 1, prepareFrom + moveM - 1,
                           [](float lane) { return lane > .01f && lane < 1.99f; }),
                "from there it moves across at LANE_SLOPE, 1 m sideways each 10 m");
        require(lanesWhere(lanes, prepareFrom + moveM + 1, turnAt - 20, isLane(2)),
                "and is in the rightmost lane before the turn");
    }
    {
        const auto city = avenueWithTurn(1);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto route = city.graph.plan({road.laneOffset(north, 0), -100}, {0, 1}, westbound(-150));
        require(
            lanesWhere(approachLanes(city, route), -100, turnAt - 20, [](float lane) { return lane == 0; }),
            "on a street of one lane each way the route does not move before a right turn");
    }
    {
        // Yellow lane lines from 80 m before the turn to the junction: the plain plan would cross them.
        constexpr float bannedFrom = turnAt - 80;
        const auto city = avenueWithTurn(3, bannedFrom);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto route = city.graph.plan({road.laneOffset(north, 0), -100}, {0, 1}, westbound(-150));
        const auto lanes = approachLanes(city, route);
        const float zoneM = 2 * road.laneWidth(north) / law::laneSlope + law::banLeadM;
        require(
            lanesWhere(lanes, -100, bannedFrom - zoneM - 1, [](float lane) { return lane < .01f; }),
            "before a 進路変更禁止 stretch ahead of a right turn the route keeps left until it must move");
        require(lanesWhere(lanes, bannedFrom - law::banLeadM, turnAt - 20,
                           [](float lane) { return std::abs(lane - 2) < .01f; }),
                "it is in the rightmost lane BAN_LEAD before the yellow lines and keeps it along them");
    }
    for (const auto [before, after] : {std::pair{2, 3}, std::pair{3, 2}})
        for (const float jointAt : {turnAt - 50, turnAt - 100}) {
            // A street of `before` lanes each way that goes on as one of `after` before the right turn, its
            // right lanes in line (1.75 m left of the axis): a right-turn lane added, or one dropped.
            const auto width = [](int lanes) { return float(lanes) * 7 + .55f; };
            const auto city = network({street({0, -400}, {0, jointAt}, width(before), before, 50),
                                       street({0, jointAt}, {0, turnAt}, width(after), after, 50),
                                       street({0, turnAt}, {0, 400}, width(after), after, 50),
                                       street({0, turnAt}, {-200, turnAt}, 7, 1),
                                       street({0, turnAt}, {200, turnAt}, 7, 1)});
            const auto& road = roadAt(city, {0, -100});
            const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
            const auto route = city.graph.plan({road.laneOffset(north, 0), -100}, {0, 1}, westbound(-150));
            // Left is +x going north.
            bool swings = false;
            std::optional<float> lastX;
            for (int metre = 0; float(metre) < route.length(); ++metre) {
                const Point p = route.sample(float(metre));
                const bool approach = p.z > -100 && p.z < turnAt - 20;
                if (!approach)
                    continue;
                swings |= lastX && p.x > *lastX + .05f;
                lastX = p.x;
            }
            require(!swings,
                    "where the lanes are added or dropped at a joint within LANE_PREPARE of a right turn, "
                    "the route moves only right on the way to the right lane, keeping where it lies across "
                    "the joint");
            const auto spans = previewSignals(city.graph, route, SignalLaw{}, 0);
            const bool leftSignal =
                std::any_of(spans.begin(), spans.end(), [](const SignalSpan& span) { return span.side < 0; });
            require(!leftSignal, "and the pilot is shown no left indicator on the way");
        }
    {
        // A one-way carriageway of four lanes that goes on 50 m before the right turn as an avenue of two
        // lanes each way with a median, the avenue's right lane (4.4 m left of the axis) over the
        // carriageway's leftmost (4.9 m): its rightmost (4.9 m right) goes on into no lane.
        constexpr float jointAt = turnAt - 50;
        auto carriageway = street({0, -400}, {0, jointAt}, 14, 4, 50);
        carriageway.backward = 0;
        auto avenue = street({0, jointAt}, {0, turnAt}, 19.58f, 2, 50);
        avenue.median = 5.58f;
        auto avenueOn = street({0, turnAt}, {0, 400}, 19.58f, 2, 50);
        avenueOn.median = 5.58f;
        const auto city = network({carriageway, avenue, avenueOn, street({0, turnAt}, {-200, turnAt}, 7, 1),
                                   street({0, turnAt}, {200, turnAt}, 7, 1)});
        const auto& road = roadAt(city, {0, -100});
        const auto route = city.graph.plan({road.laneOffset(1, 0), -100}, {0, 1}, westbound(-150));
        bool leftmost = true;
        for (int metre = 0; float(metre) < route.length(); ++metre) {
            const Point p = route.sample(float(metre));
            const bool approach = p.z > jointAt - law::lanePrepareM && p.z < jointAt;
            leftmost &= !approach || p.x > road.laneOffset(1, 0) - .5f * road.laneWidth(1);
        }
        require(leftmost,
                "getting ready for a right turn beyond a joint, the route keeps the lane that goes on "
                "into the right lane after it, not the rightmost of four that goes on into none");
        const auto spans = previewSignals(city.graph, route, SignalLaw{}, 0);
        const bool leftSignal =
            std::any_of(spans.begin(), spans.end(), [](const SignalSpan& span) { return span.side < 0; });
        require(!leftSignal,
                "and the pilot is not shown the left indicator moving back across before the turn");
    }
    {
        // A route that sets off inside yellow lane lines (z 120–180) of three lanes each way, 20 m before a
        // right turn: no room to move across before them (it starts in them) nor after them (the 70 m the
        // move takes and TURN_ROOM do not fit in 20 m).
        const float width = 3 * 7 + .55f;
        auto banned = street({0, 120}, {0, 180}, width, 3, 50);
        banned.noChange = true;
        const auto city =
            network({street({0, -400}, {0, 120}, width, 3, 50), banned,
                     street({0, 180}, {0, turnAt}, width, 3, 50), street({0, turnAt}, {0, 400}, width, 3, 50),
                     street({0, turnAt}, {-200, turnAt}, 7, 1), street({0, turnAt}, {200, turnAt}, 7, 1)});
        const auto& road = roadAt(city, {0, 150});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto route = city.graph.plan({road.laneOffset(north, 0), 125}, {0, 1}, westbound(-150));
        bool kept = true;
        for (int metre = 0; float(metre) < route.length(); ++metre) {
            const Point p = route.sample(float(metre));
            const bool approach = p.z > 126 && p.z < turnAt - 15;
            if (!approach)
                continue;
            const auto m = city.graph.locate(p, 15, {0, 1});
            const auto& under = city.graph.roads[m.step.edge];
            kept &= laneAtSide(under, m.step.sign, m.side) < .01f;
        }
        require(kept, "a route that starts inside yellow lane lines with no room to move before or after "
                      "them keeps the lane it starts in up to the right turn, crossing no line");
        require(
            !route.laneBlocked,
            "and that turn, 20 m past the end of the lines (beyond the bend into it), is not counted as one "
            "its lane cannot reach");
    }
    {
        // A one-way street of five lanes with yellow lane lines (z 0–150) that goes on as a one-way alley of
        // one lane in line with its middle lane (岩本町): the kerb lane does not go on into the alley.
        const float width = 5 * 3.5f + .55f;
        auto plain = street({0, -400}, {0, 0}, width, 5, 50);
        plain.backward = 0;
        auto banned = street({0, 0}, {0, 150}, width, 5, 50);
        banned.backward = 0;
        banned.noChange = true;
        auto alley = street({0, 150}, {0, 400}, 3.5f + .55f, 1, 30);
        alley.backward = 0;
        const auto city = network({plain, banned, alley});
        const auto& road = roadAt(city, {0, -100});
        const auto route = city.graph.plan({road.laneOffset(1, 0), -300}, {0, 1}, {0, 350});
        // Within the painted lines of the middle lane less the band's margin (drivePath.ts laneBand), in
        // lanes.
        const float laneM = road.laneWidth(1);
        const float band =
            (laneM * .5f - std::min(law::laneBandMarginM, laneM * law::laneBandMaxShare)) / laneM;
        bool middle = true, any = false;
        for (int metre = 0; float(metre) < route.length(); ++metre) {
            const Point p = route.sample(float(metre));
            const bool along = p.z > 1 && p.z < 149;
            if (!along)
                continue;
            any = true;
            const auto m = city.graph.locate(p, 15, {0, 1});
            middle &= std::abs(laneAtSide(city.graph.roads[m.step.edge], 1, m.side) - 2) < band;
        }
        require(
            any && middle,
            "where yellow lane lines of five lanes go on as an alley of one in line with the middle lane, "
            "the route moves to the middle lane before the lines and keeps within it into the alley");
    }
    {
        // A route that ends 15 m past its right turn, short of TURN_JUDGED_M.
        const auto city = avenueWithTurn(3);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto route = city.graph.plan({road.laneOffset(north, 0), -100}, {0, 1}, westbound(-15));
        const auto turns = routeTurns(city.graph, route);
        const bool listed = std::any_of(turns.begin(), turns.end(), [](const RouteTurn& turn) {
            return !turn.judged && turn.turn == Turn::Right;
        });
        require(listed,
                "a right turn the route ends within TURN_JUDGED_M of is in its turns, classed at the node");
        require(lanesWhere(approachLanes(city, route), turnAt - 40, turnAt - 20,
                           [](float lane) { return std::abs(lane - 2) < .01f; }),
                "and the route is in the rightmost lane before it");
    }
}

void checkLaneUse(const Catalog& catalog) {
    // By hand in one lane of a street north, from `fromZ`, at `kmh` for `seconds` (21.5 s at 15 km/h
    // unless said), following a route to `goal` if any.
    const auto drive = [&](const City& city, int lane, std::optional<Point> goal, float fromZ, float kmh = 15,
                           float seconds = 21.5f) {
        Game g(catalog, city);
        prepare(g);
        const auto& road = roadAt(city, {0, fromZ + 1});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const float x = road.laneOffset(north, lane);
        const float metres = kmh / 3.6f * seconds;
        Route path;
        for (int metre = 0; float(metre) < metres + 20; ++metre)
            path.append({x, fromZ + float(metre)});
        g.driver.car.p = path.path.front();
        g.driver.car.yaw = yawOf({0, 1});
        if (goal)
            g.guideTo({*goal, "終点", "point", ""});
        driveAlong(g, path, 0, metres, kmh, noIndicator);
        return std::pair{countKind(g, law::Kind::laneUse), g.tickets.size()};
    };
    // A two-way street of two lanes each way north to z = 200, where side streets go east and west.
    const auto twoLanes = avenueWithTurn(2);
    const Point eastbound{150, 200 - 1.75f};
    require(drive(twoLanes, 1, std::nullopt, -300) == std::pair{1, size_t(1)},
            "21 s in the right lane of a two-way street of two lanes each way at 15 km/h is one 通行帯違反");
    require(drive(twoLanes, 0, std::nullopt, -300).first == 0, "21 s in the left lane is none");
    // From 1 m inside RIGHT_TURN_PREP_M at 10.5 km/h for 21.5 s (63 m): a boundary nearer the turn than
    // 87 m would leave more than 20 s outside it.
    require(drive(twoLanes, 1, westbound(-150), 200 - (law::rightTurnPrepM - 1), 10.5f).first == 0,
            "the right lane within RIGHT_TURN_PREP_M of the route's right turn is 右折の準備, none");
    // 20 s at 15 km/h (83.3 m) ending 2 m outside it: a boundary farther than that would cut the 20 s.
    require(drive(twoLanes, 1, westbound(-150), 200 - (law::rightTurnPrepM + 2 + 15 / 3.6f * 20)).first == 1,
            "the right lane 20 s on end further than RIGHT_TURN_PREP_M before the route's right turn is one");
    require(drive(twoLanes, 1, eastbound, 200 - 140).first == 1,
            "the right lane before the route's left turn is one: only a turn to the right is 右折の準備");
    require(drive(avenueWithTurn(2, -350), 1, std::nullopt, -300).first == 0,
            "the right lane of a 進路変更禁止 stretch is none");
    require(drive(twoLanes, 1, std::nullopt, -300, 9.5f).first == 0, "at 10 km/h or less it is none");
    require(drive(twoLanes, 1, std::nullopt, -390, 15, 85) == std::pair{2, size_t(2)},
            "85 s in the right lane is two: one past LANE_USE_HELD_MS, the next LANE_USE_COOLDOWN_MS later");
    {
        // 15 s in the right lane, the car put back on the road (Game::reset), 15 s more.
        Game g(catalog, twoLanes);
        prepare(g);
        const auto& road = roadAt(twoLanes, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        Route path;
        for (int metre = 0; metre < 200; ++metre)
            path.append({road.laneOffset(north, 1), -300 + float(metre)});
        g.driver.car.p = path.path.front();
        g.driver.car.yaw = yawOf({0, 1});
        const float half = 15 / 3.6f * 15;
        driveAlong(g, path, 0, half, 15, noIndicator);
        g.reset(path.sample(half), {0, 1});
        prepare(g);
        driveAlong(g, path, half, 2 * half, 15, noIndicator);
        require(countKind(g, law::Kind::laneUse) == 0,
                "the time in the right lane starts again when the car is put back on the road");
    }
    {
        // A street of two lanes each way north that turns right at z = 200 (the street on the left is one-way
        // into the junction): the autopilot with no destination, put on at z = 60 and let go a second later,
        // leaves its way there (Graph::follow), with the right turn 140 m ahead of where it was let go.
        auto in = street({200, 200}, {0, 200}, 7, 1);
        in.backward = 0;
        const auto bend = network(
            {street({0, -400}, {0, 200}, 2 * 7 + .55f, 2, 50), street({0, 200}, {-200, 200}, 7, 1), in});
        Game g(catalog, bend);
        prepare(g);
        const auto& road = roadAt(bend, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        g.reset({road.laneOffset(north, 0), 60}, {0, 1});
        g.setScreen(Screen::Road);
        g.action(Action::Pilot);
        const bool turnAhead = std::any_of(g.guide.route.turns.begin(), g.guide.route.turns.end(),
                                           [](const RouteTurn& turn) { return turn.turn == Turn::Right; });
        require(g.automatic && !g.mission && turnAhead,
                "the autopilot with no destination follows a way that turns right ahead");
        for (int tick = 0; tick < Game::frequency; ++tick)
            g.update(dt);
        g.action(Action::Pilot);
        require(!g.automatic && !g.guide.route.empty(), "and let go, its way stays");
        Route path;
        for (int metre = 0; metre < 200; ++metre)
            path.append({road.laneOffset(north, 1), -300 + float(metre)});
        g.driver.car.p = path.path.front();
        g.driver.car.yaw = yawOf({0, 1});
        driveAlong(g, path, 0, 15 / 3.6f * 21.5f, 15, noIndicator);
        require(countKind(g, law::Kind::laneUse) == 1,
                "21 s in the right lane after the autopilot with no destination is let go is one "
                "通行帯違反: the way it leaves is no route to the destination to get ready to turn on");
    }
    auto oneWay = street({0, -400}, {0, 400}, 2 * 3.5f + .55f, 2, 50);
    oneWay.backward = 0;
    require(
        drive(network({oneWay}), 1, std::nullopt, -300).first == 0,
        "the right lane of a one-way street of two lanes is none (laneUse.ts judges two-way streets only)");
}

// The autopilot to `goal`, rules on and no traffic: the longest time the 通行帯違反 condition held on any
// tick (the timer starts again at 10 km/h or less, so the time at the end is no measure), whether it arrived,
// and the route as it set off.
struct LaneUseDrive {
    float longest = 0;
    bool arrived = false;
    Route route;
    size_t tickets = 0;
};
LaneUseDrive pilotLaneUse(const Catalog& catalog, const City& city, Point start, Point dir, Point goal) {
    Game g(catalog, city);
    prepare(g);
    g.reset(start, dir);
    g.setScreen(Screen::Road);
    g.guideTo({goal, "終点", "point", ""});
    g.action(Action::Pilot);
    require(g.automatic && !g.guide.route.empty(), "the test route can be driven by the pilot");
    LaneUseDrive drive;
    drive.route = g.guide.route;
    for (int tick = 0; tick < 120 * Game::frequency && g.automatic; ++tick) {
        g.update(dt);
        drive.longest = std::max(drive.longest, g.laneUseHeld());
    }
    drive.arrived = distance(g.driver.car.p, goal) < Route::arrivalRadius;
    drive.tickets = g.tickets.size();
    return drive;
}

// The 通行帯違反 check reads the turns the lane plan got ready for (Route::laneTurns), wherever the route
// that is driven ends or how it reads them.
void checkLaneUsePlanTurns(const Catalog& catalog) {
    {
        // A street of two lanes each way north, turning right at z = 200 with the goal 3 m into the side
        // street: City::prepareArrival ends the route on the approach, short of the junction, after the plan
        // has moved into the right lane for the turn. The junctions are indexed as City::build indexes them,
        // which is what prepareArrival keeps the stop out of.
        auto city = avenueWithTurn(2);
        for (size_t i = 0; i < city.graph.nodes.size(); ++i) {
            const auto& node = city.graph.nodes[i];
            const Point half{node.radius + 4, node.radius + 4};
            if (node.junction())
                city.junctions.add(int(i), node.p - half, node.p + half);
        }
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto drive =
            pilotLaneUse(catalog, city, {road.laneOffset(north, 0), -100}, {0, 1}, westbound(-3));
        const auto isRight = [](const RouteTurn& turn) { return turn.turn == Turn::Right; };
        const auto driven = routeTurns(city.graph, drive.route);
        const auto& listed = drive.route.turns;
        const bool trimmed = std::none_of(driven.begin(), driven.end(), isRight) &&
                             std::any_of(listed.begin(), listed.end(), isRight) &&
                             drive.route.path.back().z < 200 - 7;
        require(trimmed,
                "the route ends on the approach, short of the right turn its lanes get ready for, and "
                "lists that turn past its end");
        const auto lanes = approachLanes(city, drive.route);
        require(
            lanesWhere(lanes, 200 - 60, drive.route.path.back().z - 1, [](float lane) { return lane > .9f; }),
            "and its lanes keep the right lane up to its end");
        require(drive.arrived && drive.tickets == 0 && drive.longest == 0,
                "the pilot keeps the right lane up to a goal just past a right turn without the 通行帯違反 "
                "condition ever holding: the turn the right lane gets ready for is ahead");
    }
    {
        // An avenue of three lanes each way north to a junction at z = 200, going on 3° right for 20 m and
        // then 27° further right, within the junction's reach: a slight right turn, which the plan gets the
        // right lane ready for. 25 m past the node the route drawn in the leftmost lanes heads 22.2° right of
        // the approach and the one drawn in the planned lanes 21.8°, and judged by the heading the two read
        // the junction apart.
        constexpr float firstDegrees = 3, secondDegrees = 27, apart = 20;
        const float r = float(rad);
        const Point junction{0, 200};
        const Point bend = junction + Point{-std::sin(firstDegrees * r), std::cos(firstDegrees * r)} * apart;
        const float onward = (firstDegrees + secondDegrees) * r;
        const Point away = Point{-std::sin(onward), std::cos(onward)};
        const float width = 3 * 7 + .55f;
        const auto city =
            network({street({0, -400}, junction, width, 3, 50), street(junction, bend, width, 3, 50),
                     street(bend, bend + away * 200, width, 3, 50), street(junction, {-200, 200}, 7, 1),
                     street(junction, {200, 200}, 7, 1)});
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto drive = pilotLaneUse(catalog, city, {road.laneOffset(north, 0), -100}, {0, 1},
                                        bend + away * 120 + left(away) * 1.75f);
        const auto at = [&](const vector<RouteTurn>& turns) {
            const auto found = std::find_if(turns.begin(), turns.end(), [&](const RouteTurn& turn) {
                return distance(city.graph.nodes[turn.node].p, junction) < 1;
            });
            return found == turns.end() ? std::pair{Turn::Uturn, 0.f}
                                        : std::pair{found->turn, found->degrees};
        };
        const auto driven = at(routeTurns(city.graph, drive.route)), listed = at(drive.route.turns);
        const bool same = driven == listed && listed.first == Turn::SlightRight;
        const string sameMessage =
            "the turn the check reads there and the one the plan got ready for are the "
            "same slight right turn, in whichever lanes the route is drawn (" +
            std::to_string(driven.second) + "°, " + std::to_string(listed.second) + "°)";
        require(same, sameMessage.c_str());
        const auto lanes = approachLanes(city, drive.route);
        require(lanesWhere(lanes, 200 - 45, 200 - 25, [](float lane) { return lane > 1.9f; }),
                "and the plan keeps the right lane before it");
        require(drive.arrived && drive.tickets == 0 && drive.longest == 0,
                "the pilot in the right lane before that junction is getting ready to turn right as its plan "
                "says: the 通行帯違反 condition never holds, and it is booked for nothing");
    }
    {
        // A street of two lanes each way north to z = 54, going on as a one-way avenue of six lanes with
        // yellow lane lines from z = 116 to 149, turning right at z = 200 (check-mac-trips 168 from the
        // seventh departure, edges 5607 to 5768). The plan moves into the rightmost lane before the lines
        // within the room the widest move takes (five lanes, 185 m), so into the right lane of the two-way
        // street further than RIGHT_TURN_PREP_M (z = 50) from the turn.
        constexpr float jointAt = 54, linesFrom = 116, linesTo = 149;
        auto avenue = street({0, jointAt}, {0, linesFrom}, 21.55f, 6, 50);
        avenue.backward = 0;
        auto lined = street({0, linesFrom}, {0, linesTo}, 21.55f, 6, 50);
        lined.backward = 0;
        lined.noChange = true;
        auto onward = street({0, linesTo}, {0, 200}, 21.55f, 6, 50);
        onward.backward = 0;
        const auto city =
            network({street({0, -400}, {0, jointAt}, 2 * 7 + .55f, 2, 50), avenue, lined, onward,
                     street({0, 200}, {-200, 200}, 7, 1), street({0, 200}, {200, 200}, 7, 1)});
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        // By hand from z = -300 along the route the destination is guided on, at `kmh`, `metres` from where
        // the route passes `fromZ` (in the right lane all the way if `rightLane`, as the route lies if not).
        const auto drive = [&](float fromZ, float metres, float kmh, bool rightLane) {
            Game g(catalog, city);
            prepare(g);
            g.driver.car.p = {road.laneOffset(north, 0), -300};
            g.driver.car.yaw = yawOf({0, 1});
            g.guideTo({westbound(-150), "終点", "point", ""});
            Route path = g.guide.route;
            if (rightLane) {
                path = {};
                for (int metre = 0; metre < 400; ++metre)
                    path.append({road.laneOffset(north, 1), -300 + float(metre)});
            }
            const float from = path.project({0, fromZ});
            g.driver.car.p = path.sample(from);
            g.driver.car.yaw = yawOf(path.tangent(from));
            driveAlong(g, path, from, from + metres, kmh, noIndicator);
            return std::tuple{countKind(g, law::Kind::laneUse), g.guide.route};
        };
        const auto [booked, route] = drive(-300, 330, 10.5f, false);
        require(!route.rightHeld.empty() && lanesWhere(approachLanes(city, route), -30, jointAt - 10,
                                                       [](float lane) { return lane > .9f; }),
                "the route moves into the right lane of the two-way street further than RIGHT_TURN_PREP_M "
                "before the turn, getting ready for the yellow lane lines");
        require(booked == 0,
                "driven by hand at 10.5 km/h, the right lane the plan holds there for the turn to the "
                "right is 右折の準備: no 通行帯違反");
        require(std::get<0>(drive(-290, 15 / 3.6f * 21.5f, 15, true)) == 1,
                "the right lane of that street further back, where the plan does not hold it, is still one");
    }
    {
        // A street of four lanes each way north to z = 0, turned right into at z = -80 off a side street from
        // the west, going on along the same axis as a one-way avenue of four lanes with yellow lane lines up
        // to z = 60 and then as a one-way street of two, whose kerb lane lies over the avenue's lane 1; it
        // turns left at z = 300 (check-mac-trips 257 from the sixth departure: edges 12667 to 12704, 61 m
        // from the right turn to the lines). The avenue's lane 1 is the one wanted at the lines' end, and
        // carried back by where it lies it is the rightmost lane of the two-way street, which the plan holds
        // from the right turn on (the room the widest move takes before the lines reaches past it), with a
        // left turn ahead.
        constexpr float turnedAt = -80, linesTo = 60, turnZ = 300;
        auto lined = street({0, 0}, {0, linesTo}, 4 * 3.5f + .55f, 4, 50);
        lined.backward = 0;
        lined.noChange = true;
        auto narrow = street({0, linesTo}, {0, turnZ}, 2 * 3.5f + .55f, 2, 50);
        narrow.backward = 0;
        const float avenueWidth = 4 * 7 + .55f;
        const auto city =
            network({street({0, -400}, {0, turnedAt}, avenueWidth, 4, 50),
                     street({0, turnedAt}, {0, 0}, avenueWidth, 4, 50), lined, narrow,
                     street({-200, turnedAt}, {0, turnedAt}, 7, 1), street({0, turnZ}, {200, turnZ}, 7, 1),
                     street({0, turnZ}, {-200, turnZ}, 7, 1)});
        const auto& road = roadAt(city, {0, -200});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const Point goal{150, turnZ - 1.75f};
        // By hand along the route the destination is guided on from `start` heading `dir` (in the avenue's
        // right lane from z = -300 if `rightLane`), at `kmh`, `metres` from where it starts.
        const auto drive = [&](Point start, Point dir, float metres, float kmh, bool rightLane) {
            Game g(catalog, city);
            prepare(g);
            g.driver.car.p = start;
            g.driver.car.yaw = yawOf(dir);
            g.guideTo({goal, "終点", "point", ""});
            Route path = g.guide.route;
            if (rightLane) {
                path = {};
                for (int metre = 0; metre < 200; ++metre)
                    path.append({road.laneOffset(north, 3), -300 + float(metre)});
            }
            const float from = path.project(start);
            g.driver.car.p = path.sample(from);
            g.driver.car.yaw = yawOf(path.tangent(from));
            driveAlong(g, path, from, from + metres, kmh, noIndicator);
            return std::tuple{countKind(g, law::Kind::laneUse), g.guide.route};
        };
        const auto [booked, route] = drive({-150, turnedAt - 1.75f}, {1, 0}, 300, 10.5f, false);
        const bool turnsRightThenLeft = route.turns.size() >= 2 && route.turns.front().turn == Turn::Right &&
                                        route.turns.back().turn == Turn::Left;
        require(turnsRightThenLeft, "the route turns right into the avenue and left at z = 300");
        require(!route.rightHeld.empty() && lanesWhere(approachLanes(city, route), turnedAt + 15, -10,
                                                       [](float lane) { return lane > 2.9f; }),
                "it holds the rightmost lane of the two-way street from the right turn up to the yellow lane "
                "lines, with only a left turn ahead");
        require(booked == 0, "driven by hand at 10.5 km/h, the right lane the plan holds there for the lane "
                             "wanted at the lines' end is no 通行帯違反");
        require(std::get<0>(drive({road.laneOffset(north, 0), -300}, {0, 1}, 15 / 3.6f * 21.5f, 15, true)) ==
                    1,
                "the right lane of that street further back, where the plan does not hold it, is still one");
    }
    // Turned right into off a side street from the west at z = 0, an avenue `lanes` each way north has
    // yellow lane lines on its first `linesTo` metres (`lineLanes` of them one-way, as the avenue if 0) and
    // a left turn `turnZ` on; by hand from the side street along the route the destination is guided on
    // (in the avenue's right lane from z = -300 if `rightLane`), `metres` from `start` at `kmh`.
    const auto turnedIntoLines = [&](int lanes, int lineLanes, float linesTo, float turnZ) {
        const float width = float(lanes) * 7 + .55f;
        auto lined = lineLanes ? street({0, 0}, {0, linesTo}, float(lineLanes) * 3.5f + .55f, lineLanes, 50)
                               : street({0, 0}, {0, linesTo}, width, lanes, 50);
        lined.noChange = true;
        if (lineLanes)
            lined.backward = 0;
        return network({street({0, -400}, {0, 0}, width, lanes, 50), lined,
                        street({0, linesTo}, {0, turnZ}, width, lanes, 50), street({-200, 0}, {0, 0}, 7, 1),
                        street({0, 0}, {200, 0}, 7, 1), street({0, turnZ}, {200, turnZ}, 7, 1),
                        street({0, turnZ}, {-200, turnZ}, 7, 1)});
    };
    struct HandDrive {
        int booked;
        Route route;
    };
    const auto byHand = [&](const City& city, Point goal, Point start, Point dir, float metres, float kmh,
                            std::optional<int> rightLane) {
        const auto& road = roadAt(city, {0, -200});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        Game g(catalog, city);
        prepare(g);
        g.driver.car.p = start;
        g.driver.car.yaw = yawOf(dir);
        g.guideTo({goal, "終点", "point", ""});
        Route path = g.guide.route;
        if (rightLane) {
            path = {};
            for (int metre = 0; metre < 200; ++metre)
                path.append({road.laneOffset(north, *rightLane), -300 + float(metre)});
        }
        const float from = path.project(start);
        g.driver.car.p = path.sample(from);
        g.driver.car.yaw = yawOf(path.tangent(from));
        driveAlong(g, path, from, from + metres, kmh, noIndicator);
        return HandDrive{countKind(g, law::Kind::laneUse), g.guide.route};
    };
    {
        // Three lanes each way with yellow lines up to z = 60 and the left turn 90 m past them: turned right
        // into, the car is in the rightmost lane, and the move to the kerb lane (two lanes, 80 m with
        // BAN_LEAD) does not fit before the turn's TURN_ROOM, so the plan keeps that lane up to the turn
        // (drivePath.ts's `isStuck`, check-mac-trips 193 from the seventh departure). 90 m in it at 10.5 km/h
        // is past LANE_USE_HELD_MS.
        constexpr float linesTo = 60, turnZ = 150;
        const auto city = turnedIntoLines(3, 0, linesTo, turnZ);
        const Point goal{150, turnZ - 1.75f};
        const auto driven = byHand(city, goal, {-150, -1.75f}, {1, 0}, 150 + turnZ - 10, 10.5f, {});
        const auto& route = driven.route;
        const bool turnsRightThenLeft = route.turns.size() >= 2 && route.turns.front().turn == Turn::Right &&
                                        route.turns.back().turn == Turn::Left;
        require(turnsRightThenLeft && !route.laneBlocked,
                "the route turns right into the avenue and left 90 m past its yellow lane lines");
        require(lanesWhere(approachLanes(city, route), linesTo + 5, turnZ - 25,
                           [](float lane) { return lane > 1.9f; }),
                "with no room to move across between, it holds the rightmost lane from the lines' end up to "
                "the left turn");
        require(driven.booked == 0,
                "driven by hand at 10.5 km/h, that hold past the lines, shorter than the move "
                "and TURN_ROOM, is no 通行帯違反");
        require(!route.rightHeld.empty(), "for the plan lists it as a hold of the right lane off the lines");
        const auto& road = roadAt(city, {0, -200});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        require(
            byHand(city, goal, {road.laneOffset(north, 0), -300}, {0, 1}, 15 / 3.6f * 21.5f, 15, 2).booked ==
                1,
            "the right lane of that avenue further back, where the plan does not hold it, is still one");
    }
    {
        // A one-way avenue of four lanes with yellow lines up to z = 60, turned right into, going on along
        // its axis as a two-way road of two lanes each way with a left turn 1,040 m on (the b9 review's 12th
        // round): the rightmost lane, turned into, lies over the oncoming side past the lines, so the plan
        // keeps the car in the road's right lane up to the turn (this build's `lands`; the route has no way
        // round, Route::laneBlocked), though there is room to move across. That hold is not one
        // drivePath.ts makes, and 通行帯違反 judges it.
        constexpr float linesTo = 60, turnZ = 1100;
        const auto city = turnedIntoLines(2, 4, linesTo, turnZ);
        const Point goal{150, turnZ - 1.75f};
        const auto driven = byHand(city, goal, {-150, -1.75f}, {1, 0}, 150 + 170, 10.5f, {});
        const auto& route = driven.route;
        require(route.laneBlocked && lanesWhere(approachLanes(city, route), linesTo + 20, 170,
                                                [](float lane) { return lane > .9f; }),
                "turned right into the yellow-lined one-way avenue, the route keeps the right lane of the "
                "two-way road after it");
        const bool isHeldOnward =
            std::any_of(route.rightHeld.begin(), route.rightHeld.end(), [&](const RoadSpan& span) {
                const auto& road = city.graph.roads[size_t(span.step.edge)];
                return road.forward > 0 && road.backward > 0 && road.lanes(span.step.sign) == 2;
            });
        require(!isHeldOnward, "the plan's hold of the right lane off the lines does not reach on into the "
                               "two-way road towards the turn");
        require(driven.booked == 1, "driven by hand at 10.5 km/h, that right lane is 通行帯違反");
    }
}

void checkPilotLanePlan(const Catalog& catalog) {
    for (const float bannedFrom : {1e9f, 120.f}) {
        const auto city = avenueWithTurn(3, bannedFrom);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        Game g(catalog, city);
        const auto trace = pilotTo(g, {road.laneOffset(north, 0), -100}, {0, 1}, westbound(-120));
        const auto& spans = trace.spans;
        const auto first = std::find_if(spans.begin(), spans.end(), [](const SignalSpan& span) {
            return span.cause == SignalSpan::Changing && span.side == 1;
        });
        bool signalled = first != spans.end();
        for (size_t i = 0; signalled && i < trace.along.size(); ++i) {
            const bool before =
                trace.along[i] > first->at - law::signalBeforeM + 1 && trace.along[i] < first->at;
            signalled &= !before || trace.signal[i] == 1;
        }
        require(signalled,
                "the pilot shows the right indicator from 30 m before it moves across to the right lane");
        const bool arrived = distance(trace.at.back(), westbound(-120)) < Route::arrivalRadius;
        require(arrived && g.tickets.empty(),
                "the pilot turning right off a street of three lanes each way, with or without yellow lane "
                "lines before the turn, is booked for nothing (合図, 進路変更禁止, 通行帯違反, 右側通行)");
    }
}

// Guidance::planDrive: where the lane plan's right lane meets a wall before a right turn and the leftmost
// lane does not, the autopilot's route keeps the leftmost lane on the same roads rather than blocking the
// road and going round.
void checkLanePlanWall() {
    constexpr float wallAt = 170;
    auto city = avenueWithTurn(3);
    const auto& road = roadAt(city, {0, -100});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const float leftmost = road.laneOffset(north, 0), rightmost = road.laneOffset(north, 2);
    const float half = road.laneWidth(north) * .5f;
    Pose car;
    car.p = {leftmost, -100};
    car.yaw = yawOf({0, 1});
    const auto direct = city.graph.plan(car.p, {0, 1}, westbound(-150));
    // The x the route has where it passes the wall's z on the approach.
    const auto sideAtWall = [&](const Route& route) {
        return route.sample(route.project({leftmost, wallAt}, 0, 300)).x;
    };
    {
        Guidance clear;
        clear.planDrive(city, car, 0, westbound(-150));
        require(
            !clear.blockedAt && std::abs(sideAtWall(clear.route) - rightmost) < .5f,
            "without a wall the autopilot's route is in the rightmost of three lanes 30 m before the turn");
    }
    // A wall across the rightmost lane only, 5 cm short of its lines.
    city.addWall({rightmost - half + .05f, wallAt}, {rightmost + half - .05f, wallAt}, -1, 3, Struck::Post);
    Guidance guide;
    guide.planDrive(city, car, 0, westbound(-150));
    require(!guide.blockedAt && guide.route.steps == direct.steps &&
                std::abs(sideAtWall(guide.route) - leftmost) < .5f &&
                distance(guide.route.path.back(), westbound(-150)) < Route::arrivalRadius,
            "with the rightmost lane walled 30 m before the turn the route keeps the same roads in the "
            "leftmost lane, not blocked and not round another way");
    {
        // Yellow lane lines from z = 120 up to the turn, and no way round it.
        auto banned = avenueWithTurn(3, 120);
        banned.addWall({rightmost - half + .05f, wallAt}, {rightmost + half - .05f, wallAt}, -1, 3,
                       Struck::Post);
        Guidance walled;
        walled.planDrive(banned, car, 0, westbound(-150));
        require(!walled.route.laneBlocked && walled.blockedAt,
                "where the leftmost lanes would turn right across yellow lane lines with no way round, the "
                "autopilot keeps the walled route (it stops short of the wall) rather than cross the line");
    }
}

// The avenue of avenueWithTurn(3) with yellow lane lines from z = `bannedFrom` up to the crossing at z = 200,
// going on to z = 500 and crossed again at z = 400 by a street west to x = -200, which a street of one lane
// each way joins to the first crossing's west street: a way round the right turn at z = 200.
City avenueWithWayRound(float bannedFrom) {
    const float width = 3 * 7 + .55f;
    auto banned = street({0, bannedFrom}, {0, 200}, width, 3, 50);
    banned.noChange = true;
    return network({street({0, -400}, {0, bannedFrom}, width, 3, 50), banned,
                    street({0, 200}, {0, 400}, width, 3, 50), street({0, 400}, {0, 500}, width, 3, 50),
                    street({0, 200}, {-200, 200}, 7, 1), street({0, 200}, {200, 200}, 7, 1),
                    street({0, 400}, {-200, 400}, 7, 1), street({-200, 200}, {-200, 400}, 7, 1)});
}
// Whether `route` goes on past the avenue's first crossing (the way round), not right at it.
bool goesRound(const Route& route) {
    return std::any_of(route.path.begin(), route.path.end(), [](Point p) { return p.z > 300; });
}

// Graph::plan and Guidance::planDrive: a route whose right turn its lanes cannot reach without crossing
// yellow lane lines that run up to the junction is planned again without that turn (navigation.ts planRoute's
// drivePath `blocked`), and the autopilot drives the way round unbooked.
void checkLaneBlockedReplan(const Catalog& catalog) {
    {
        // Set off in the leftmost lane inside the lines (z -350 to the crossing): no room to move across.
        const auto city = avenueWithWayRound(-350);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const Point start{road.laneOffset(north, 0), -100};
        const auto route = city.graph.plan(start, {0, 1}, westbound(-150));
        require(
            !route.laneBlocked && goesRound(route) &&
                distance(route.path.back(), westbound(-150)) < Route::arrivalRadius,
            "a route that sets off in the kerb lane inside yellow lane lines running up to its right turn "
            "is planned again round the turn, by the next crossing");
        Game g(catalog, city);
        prepare(g);
        const auto trace = pilotTo(g, start, {0, 1}, westbound(-150), 150);
        const bool arrived = distance(trace.at.back(), westbound(-150)) < Route::arrivalRadius;
        require(arrived && g.tickets.empty(), "and the autopilot drives it to the goal booked for nothing "
                                              "(no 進路変更禁止 in the turn's curve)");
        const auto noWayRound = avenueWithTurn(3, -350);
        const auto kept = noWayRound.graph.plan(start, {0, 1}, westbound(-150));
        require(kept.laneBlocked && distance(kept.path.back(), westbound(-150)) < Route::arrivalRadius,
                "with no way round, the route still takes the turn its lane cannot reach, marked laneBlocked "
                "(navigation.ts keeps the last route of its re-plans)");
        // Whether the route stays in the kerb lane's lines every 10 cm along the yellow lane lines up to
        // `lineEnd` (the lane laneAtSide reads there under one half).
        const auto keepsKerbLane = [&](const City& on, const Route& route, float lineEnd) {
            for (int step = 0; float(step) * .1f < route.length(); ++step) {
                const Point p = route.sample(float(step) * .1f);
                const bool along = p.z > -350 && p.z < lineEnd;
                if (!along)
                    continue;
                const auto m = on.graph.locate(p, 15, {0, 1});
                const bool outside =
                    !m || laneAtSide(on.graph.roads[m.step.edge], m.step.sign, m.side) >= .5f;
                if (outside)
                    return false;
            }
            return true;
        };
        require(keepsKerbLane(noWayRound, kept, 200),
                "and its curve into the turn sets off where the yellow lane lines end at the junction, so it "
                "leaves the kerb lane across none of them (native: the Web's curve sets off before the node "
                "and is booked)");
        Game alone(catalog, noWayRound);
        prepare(alone);
        const auto across = pilotTo(alone, start, {0, 1}, westbound(-150), 150);
        const bool reached = distance(across.at.back(), westbound(-150)) < Route::arrivalRadius;
        require(reached && alone.tickets.empty(),
                "and the autopilot drives it to the goal booked for nothing (no 進路変更禁止 in that turn's "
                "curve, the check-mac-trips trip marunouchi-5756)");
        // The lines end 3 m before the junction, an unlined piece between: the bend sets off at their end,
        // not bendTrim before the node inside them.
        const float width = 3 * 7 + .55f;
        auto lined = street({0, -350}, {0, 197}, width, 3, 50);
        lined.noChange = true;
        const auto shortGap =
            network({street({0, -400}, {0, -350}, width, 3, 50), lined,
                     street({0, 197}, {0, 200}, width, 3, 50), street({0, 200}, {0, 400}, width, 3, 50),
                     street({0, 200}, {-200, 200}, 7, 1), street({0, 200}, {200, 200}, 7, 1)});
        const auto gapped = shortGap.graph.plan(start, {0, 1}, westbound(-150));
        require(gapped.laneBlocked && keepsKerbLane(shortGap, gapped, 197),
                "where an unlined piece of 3 m lies between the yellow lane lines and the junction, the bend "
                "into the turn the lanes cannot reach sets off at the lines' end");
        Game gappedGame(catalog, shortGap);
        prepare(gappedGame);
        const auto gappedTrace = pilotTo(gappedGame, start, {0, 1}, westbound(-150), 150);
        require(distance(gappedTrace.at.back(), westbound(-150)) < Route::arrivalRadius &&
                    gappedGame.tickets.empty(),
                "and the autopilot drives it booked for nothing");
    }
    {
        // Lines from z = 120: the plan's rightmost lane, moved into before them, is walled at z = 170, and
        // the leftmost lanes would turn right across the lines.
        constexpr float wallAt = 170;
        auto city = avenueWithWayRound(120);
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const float rightmost = road.laneOffset(north, 2);
        const float half = road.laneWidth(north) * .5f;
        city.addWall({rightmost - half + .05f, wallAt}, {rightmost + half - .05f, wallAt}, -1, 3,
                     Struck::Post);
        Pose car;
        car.p = {road.laneOffset(north, 0), -100};
        car.yaw = yawOf({0, 1});
        Guidance guide;
        guide.planDrive(city, car, 0, westbound(-150));
        require(!guide.blockedAt && !guide.route.laneBlocked && goesRound(guide.route) &&
                    distance(guide.route.path.back(), westbound(-150)) < Route::arrivalRadius,
                "where the planned lane is walled, the leftmost lanes' fallback does not turn right across "
                "yellow lane lines: it goes round by the next crossing");
    }
}

// Game::tick: past the turn after a wall the planned lanes met, the autopilot's route in the leftmost lanes
// (Guidance::planDrive's fallback) is planned again in the planned lanes, so a right turn further on off
// yellow lane lines is taken from the right lane.
void checkLaneFallbackReplan(const Catalog& catalog) {
    // The avenue north turns right at z = 200 into a street west of three lanes each way, whose last 150 m
    // up to a junction at x = -400 (a street south, the next right turn) are marked 進路変更禁止; the
    // avenue's rightmost lane is walled 30 m before its turn.
    const float width = 3 * 7 + .55f;
    auto banned = street({-250, 200}, {-400, 200}, width, 3, 50);
    banned.noChange = true;
    // The street west begins with a piece 1.5 m long, as the bundled streets are cut at a junction, which
    // the car is on for under one look at the route.
    auto city = network({street({0, -400}, {0, 200}, width, 3, 50), street({0, 200}, {200, 200}, 7, 1),
                         street({0, 200}, {-1.5f, 200}, width, 3, 50),
                         street({-1.5f, 200}, {-250, 200}, width, 3, 50), banned,
                         street({-400, 200}, {-600, 200}, width, 3, 50),
                         street({-400, 200}, {-400, -100}, 7, 1), street({-400, 200}, {-400, 400}, 7, 1)});
    const auto& road = roadAt(city, {0, -100});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const float rightmost = road.laneOffset(north, 2);
    const float half = road.laneWidth(north) * .5f;
    city.addWall({rightmost - half + .05f, 170}, {rightmost + half - .05f, 170}, -1, 3, Struck::Post);
    const auto& south = roadAt(city, {-400, 0});
    const int down = dot(south.direction(), {0, -1}) > 0 ? 1 : -1;
    const Point goal = south.lanePoint(down, dot(Point{-400, 50} - south.start(down), south.direction(down)));
    Game g(catalog, city);
    prepare(g);
    const auto trace = pilotTo(g, {road.laneOffset(north, 0), -100}, {0, 1}, goal, 150);
    const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
    require(
        arrived && g.tickets.empty(),
        "the autopilot that keeps the leftmost lanes past a walled right lane plans its lanes again after "
        "that turn and takes the next right turn, off yellow lane lines, from the right lane unbooked");
    {
        // The street west marked 進路変更禁止 from the avenue all the way to x = -400, with no way round the
        // right turn there: turned into from the kerb lane, the fallback is planned again inside the lines
        // and would turn right across them (the b9 review's built road).
        vector<Road> west{street({0, 200}, {-1.5f, 200}, width, 3, 50),
                          street({-1.5f, 200}, {-250, 200}, width, 3, 50),
                          street({-250, 200}, {-400, 200}, width, 3, 50)};
        for (auto& piece : west)
            piece.noChange = true;
        vector<Road> roads{street({0, -400}, {0, 200}, width, 3, 50), street({0, 200}, {200, 200}, 7, 1),
                           street({-400, 200}, {-600, 200}, width, 3, 50),
                           street({-400, 200}, {-400, -100}, 7, 1), street({-400, 200}, {-400, 400}, 7, 1)};
        roads.insert(roads.end(), west.begin(), west.end());
        auto lined = network(roads);
        lined.addWall({rightmost - half + .05f, 170}, {rightmost + half - .05f, 170}, -1, 3, Struck::Post);
        Pose car;
        car.p = {road.laneOffset(north, 0), -100};
        car.yaw = yawOf({0, 1});
        Guidance guide;
        guide.planDrive(lined, car, 0, goal);
        require(
            !guide.route.leftmostEnd && guide.blockedAt,
            "where the street the fallback turns into is lined yellow up to the next right turn with no way "
            "round it, the fallback is not taken: the route stops short of the wall rather than cross the "
            "line "
            "after the turn");
    }
}

// A yellow-lined avenue of three lanes each way (z -350 to 100) before a right turn at z = 200, its rightmost
// lane walled at z = 50: set off inside the lines in the rightmost lane, the leftmost lanes' fallback
// (RouteLanes:: leftmostTo) would have the car move across them at once (LanePlan::crossesAtStart), so it is
// not taken.
void checkLaneFallbackStart() {
    const float width = 3 * 7 + .55f;
    auto banned = street({0, -350}, {0, 100}, width, 3, 50);
    banned.noChange = true;
    auto city = network({street({0, -400}, {0, -350}, width, 3, 50), banned,
                         street({0, 100}, {0, 200}, width, 3, 50), street({0, 200}, {0, 400}, width, 3, 50),
                         street({0, 200}, {-200, 200}, 7, 1), street({0, 200}, {200, 200}, 7, 1)});
    const auto& road = roadAt(city, {0, -100});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const float leftmost = road.laneOffset(north, 0), rightmost = road.laneOffset(north, 2);
    const float half = road.laneWidth(north) * .5f;
    const Step lined = city.graph.locate({0, -100}, 5, {0, 1}).step;
    const auto fallback = [&](float x) {
        return city.graph.plan({x, -100}, {0, 1}, westbound(-150), 0, 0, {}, RouteLanes{true, lined});
    };
    require(
        fallback(rightmost).laneBlocked && !fallback(leftmost).laneBlocked,
        "the leftmost lanes' route from the rightmost lane inside yellow lane lines is marked laneBlocked, "
        "from the kerb lane it is not");
    city.addWall({rightmost - half + .05f, 50}, {rightmost + half - .05f, 50}, -1, 3, Struck::Post);
    Pose car;
    car.p = {rightmost, -100};
    car.yaw = yawOf({0, 1});
    Guidance guide;
    guide.planDrive(city, car, 0, westbound(-150));
    require(
        !guide.route.leftmostEnd && guide.blockedAt,
        "with that lane walled ahead, the fallback is not taken: the route keeps the lane and stops short of "
        "the wall rather than cross the yellow line");
}

// A one-way street of five lanes with yellow lane lines (z 0 to 150) going on as a one-way alley of one lane
// in line with its middle lane (岩本町), set off in the kerb lane 30 m before the lines (秋葉原, edge 5455
// into 5473): the 70 m a move to the middle lane takes do not fit, so the kerb lane is held to the joint,
// which it does not go on over (LanePlan::blocked). With a street east at the joint going round to the alley
// at z = 300, Graph::plan takes it. Without, the autopilot's crossing in the joint's curve is booked.
City alleyAfterLines(bool wayRound) {
    const float width = 5 * 3.5f + .55f;
    auto plain = street({0, -400}, {0, 0}, width, 5, 50);
    plain.backward = 0;
    auto banned = street({0, 0}, {0, 150}, width, 5, 50);
    banned.backward = 0;
    banned.noChange = true;
    auto alley = street({0, 150}, {0, 300}, 3.5f + .55f, 1, 30);
    alley.backward = 0;
    auto alleyOn = street({0, 300}, {0, 400}, 3.5f + .55f, 1, 30);
    alleyOn.backward = 0;
    vector<Road> roads{plain, banned, alley, alleyOn};
    if (wayRound) {
        // Left is +x going north.
        roads.push_back(street({0, 150}, {100, 150}, 7, 1));
        roads.push_back(street({100, 150}, {100, 300}, 7, 1));
        roads.push_back(street({100, 300}, {0, 300}, 7, 1));
    }
    return network(roads);
}
void checkLaneJointReplan(const Catalog& catalog) {
    constexpr Point goal{0, 350};
    const auto city = alleyAfterLines(true);
    const auto& road = roadAt(city, {0, -100});
    const Point start{road.laneOffset(1, 0), -30};
    // Whether the route runs into the alley at the joint (straight on past the lines), not round by the east.
    const auto throughJoint = [](const Route& route) {
        for (int metre = 0; float(metre) < route.length(); ++metre) {
            const Point p = route.sample(float(metre));
            const bool inAlley = p.z > 160 && p.z < 290 && std::abs(p.x) < 5;
            if (inAlley)
                return true;
        }
        return false;
    };
    const auto round = city.graph.plan(start, {0, 1}, goal);
    require(!round.laneBlocked && !throughJoint(round) &&
                distance(round.path.back(), goal) < Route::arrivalRadius,
            "a route held in the kerb lane up to yellow lane lines' end, where the street goes on as an "
            "alley in line "
            "with its middle lane, is planned again round the joint");
    {
        Game g(catalog, city);
        prepare(g);
        const auto trace = pilotTo(g, start, {0, 1}, goal, 200);
        const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
        require(arrived && g.tickets.empty(),
                "and the autopilot drives the way round booked for nothing, crossing no yellow lane line");
    }
    const auto alone = alleyAfterLines(false);
    const auto kept = alone.graph.plan(start, {0, 1}, goal);
    require(kept.laneBlocked && throughJoint(kept) && distance(kept.path.back(), goal) < Route::arrivalRadius,
            "with no way round, the route still runs into the alley across the lines, marked laneBlocked");
    {
        Game g(catalog, alone);
        prepare(g);
        const auto trace = pilotTo(g, start, {0, 1}, goal, 200);
        const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
        require(arrived && countKind(g, law::Kind::laneChange) == 1 && g.tickets.size() == 1,
                "the autopilot driving it is booked for 進路変更禁止 in the joint's curve");
    }
}

// LanePlan: along a 進路変更禁止 stretch of pieces whose lanes do not line up by their numbers, and out of
// one into a road whose lanes do not, the route goes on in the lane where it lies (drivePath.ts laneBands),
// so it is not laneBlocked and the autopilot set off in the kerb lane 300 m before the yellow lines drives it
// to the goal unbooked, the route moving sideways nowhere at the joint. Each avenue runs north (left is +x)
// from z = -400: plain to z = 0, yellow to z = 150, then the second piece (yellow, or plain past a stretch's
// end).
void checkLaneCarriedAcrossJoints(const Catalog& catalog) {
    constexpr float jointZ = 150;
    constexpr Point goalAhead{0, 450};
    struct Shape {
        const char* name;
        Road before, after;
        bool afterBanned;
        // Set off in the kerb lane inside the lines (no room to move before them): the route goes on in it by
        // where it lies (Clear), or the kerb lane goes on over no lane past the stretch's end and the move is
        // marked laneBlocked (Blocked). Unchecked: the kerb lane goes on over no lane of the next yellow
        // piece, and the route crosses the line there unflagged (knowledge/mac-lane-plan.md, a known gap that
        // a start within changeM + BAN_LEAD before the lines has too).
        enum class Inside { Clear, Blocked, Unchecked } inside;
    };
    const auto twoWay = [](int lanes, float median) {
        auto road = street({}, {}, float(lanes) * 7 + median + .55f, lanes, 50);
        road.median = median;
        return road;
    };
    const auto oneWay = [](int lanes) {
        auto road = street({}, {}, float(lanes) * 3.5f + .55f, lanes, 50);
        road.backward = 0;
        return road;
    };
    const Shape shapes[] = {
        // 銀座 (edge 3710 into 3709): three lanes each way going on as three each way about a 7 m median, its
        // lane 1 (8.75 m left) over the kerb lane before, its kerb lane 3.5 m further out.
        {"three lanes each way going on yellow about a median", twoWay(3, 0), twoWay(3, 7), true,
         Shape::Inside::Clear},
        // The b9 review's built road: four lanes each way going on yellow as two each way on the same axis,
        // whose kerb lane (5.25 m left) lies over lane 2 before: the kerb lane before goes on over none.
        {"four lanes each way going on yellow as two", twoWay(4, 0), twoWay(2, 0), true,
         Shape::Inside::Unchecked},
        // 秋葉原 (edge 5455 into 5468): a one-way street of five lanes going on past its yellow lines as one
        // of three, whose kerb lane (3.5 m left) lies over lane 1 before: the kerb lane before goes on over
        // none, and lane 1 by its number would be the middle lane after, 3.5 m right.
        {"five lanes one way going on past the lines as three", oneWay(5), oneWay(3), false,
         Shape::Inside::Blocked},
    };
    for (const auto& shape : shapes) {
        const auto piece = [](Road road, float from, float to, bool banned) {
            road.a = {0, from};
            road.b = {0, to};
            road.noChange = banned;
            return road;
        };
        const auto city = network({piece(shape.before, -400, 0, false), piece(shape.before, 0, jointZ, true),
                                   piece(shape.after, jointZ, 300, shape.afterBanned),
                                   piece(shape.after, 300, 500, false)});
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const Point start{road.laneOffset(north, 0), -300};
        const auto route = city.graph.plan(start, {0, 1}, goalAhead);
        const string name = shape.name;
        require(!route.laneBlocked && distance(route.path.back(), goalAhead) < Route::arrivalRadius,
                (name + ": the route from the kerb lane is not laneBlocked").c_str());
        // The route's sideways position each half metre over the yellow lines and the joint.
        std::optional<float> lastX;
        float jump = 0;
        for (int step = 0; float(step) * .5f < route.length(); ++step) {
            const Point p = route.sample(float(step) * .5f);
            const bool along = p.z > 1 && p.z < jointZ + 10;
            if (!along) {
                lastX.reset();
                continue;
            }
            if (lastX)
                jump = std::max(jump, std::abs(p.x - *lastX));
            lastX = p.x;
        }
        require(
            jump < .1f,
            (name + ": along the yellow lines and across the joint the route keeps where it lies").c_str());
        Game g(catalog, city);
        prepare(g);
        const auto trace = pilotTo(g, start, {0, 1}, goalAhead, 120);
        const bool arrived = distance(trace.at.back(), goalAhead) < Route::arrivalRadius;
        require(arrived && g.tickets.empty(),
                (name + ": the autopilot drives it to the goal booked for nothing").c_str());
        if (shape.inside == Shape::Inside::Unchecked)
            continue;
        const Point inside{road.laneOffset(north, 0), 50};
        const auto fromInside = city.graph.plan(inside, {0, 1}, goalAhead);
        const bool isBlocked = shape.inside == Shape::Inside::Blocked;
        require(
            fromInside.laneBlocked == isBlocked,
            (name + (isBlocked ? ": set off in the kerb lane inside the lines, the joint past them is a move "
                                 "its lane cannot reach (laneBlocked)"
                               : ": set off in the kerb lane inside the lines, the route goes on in it by "
                                 "where it lies"))
                .c_str());
        if (isBlocked)
            continue;
        Game inner(catalog, city);
        prepare(inner);
        const auto innerTrace = pilotTo(inner, inside, {0, 1}, goalAhead, 120);
        require(distance(innerTrace.at.back(), goalAhead) < Route::arrivalRadius && inner.tickets.empty(),
                (name + ": and the autopilot drives it from there booked for nothing").c_str());
    }
}

// The rightmost lane of a yellow-lined avenue goes on as the rightmost lane beside a divider that opens at a
// crossing: turned right into there, the route changes to the kerb lane past the lines, and the left turn at
// the end of the avenue is taken from it (玉川通り in the web's roads).
void checkLaneBesideDivider(const Catalog& catalog) {
    constexpr float opensAt = 30, linesEnd = 150, turnAt = 450, median = 8;
    const auto piece = [](float from, float to, float divider, bool banned) {
        auto road = street({0, from}, {0, to}, 4 * 7 + divider + .55f, 4, 50);
        road.median = divider;
        road.noChange = banned;
        return road;
    };
    const auto city =
        network({street({-200, 0}, {0, 0}, 7, 1), piece(-200, 0, 0, false), piece(0, opensAt, 0, true),
                 piece(opensAt, linesEnd, median, true), piece(linesEnd, turnAt, median, false),
                 piece(turnAt, 600, median, false), street({0, turnAt}, {200, turnAt}, 7, 1),
                 street({-200, opensAt}, {0, opensAt}, 12, 1), street({0, opensAt}, {200, opensAt}, 12, 1)});
    const Point start{-150, 1.75f}, goal{150, turnAt};
    const auto& road = roadAt(city, {0, 300});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const float kerbLane = road.laneOffset(north, 0), rightmost = road.laneOffset(north, 3);
    const auto route = city.graph.plan(start, {1, 0}, goal);
    const float movedBy = linesEnd + (kerbLane - rightmost) / law::laneSlope + 10;
    bool isRightmost = true, isKerb = true;
    for (int metre = 0; float(metre) < route.length(); ++metre) {
        const Point p = route.sample(float(metre));
        const bool inLines = p.z > opensAt + 20 && p.z < linesEnd - 5;
        const bool past = p.z > movedBy && p.z < turnAt - 25;
        isRightmost &= !inLines || std::abs(p.x - rightmost) < .1f;
        isKerb &= !past || std::abs(p.x - kerbLane) < .1f;
    }
    require(isRightmost, "turned right into a yellow-lined avenue, the route keeps its rightmost lane");
    require(
        isKerb && route.rightHeld.empty() && !route.laneBlocked,
        "and moves to the kerb lane past the lines, though a divider opened beside that lane within them");
    Game g(catalog, city);
    prepare(g);
    const auto trace = pilotTo(g, start, {1, 0}, goal, 150);
    require(distance(trace.at.back(), goal) < Route::arrivalRadius && g.tickets.empty(),
            "the autopilot drives it to the goal booked for nothing");
}

// Two yellow-lined stretches of an avenue 18 m apart, the second's lanes a lane nearer the middle: the move
// between them starts past the first one's lines (日比谷通り in the web's roads).
void checkLaneBetweenStretches(const Catalog& catalog) {
    constexpr float linesEnd = 150, linesAgain = 168;
    const auto piece = [](float from, float to, float divider, bool banned) {
        auto road = street({0, from}, {0, to}, 3 * 7 + divider + .55f, 3, 50);
        road.median = divider;
        road.noChange = banned;
        return road;
    };
    const auto city =
        network({piece(-400, 0, 7, false), piece(0, linesEnd, 7, true), piece(linesEnd, linesAgain, 7, false),
                 piece(linesAgain, 300, 0, true), piece(300, 500, 0, false)});
    const auto& road = roadAt(city, {0, 100});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const Point start{road.laneOffset(north, 0), -300}, goal{0, 450};
    const auto route = city.graph.plan(start, {0, 1}, goal);
    bool isHeld = true;
    for (int step = 0; float(step) * .25f < route.length(); ++step) {
        const Point p = route.sample(float(step) * .25f);
        isHeld &= p.z < 0 || p.z > linesEnd - .1f || laneOf(road, north, p.x) == 0;
    }
    require(isHeld && !route.laneBlocked,
            "the route keeps its lane up to the end of the first yellow lines, to the last metre");
    Game g(catalog, city);
    prepare(g);
    const auto trace = pilotTo(g, start, {0, 1}, goal, 120);
    require(distance(trace.at.back(), goal) < Route::arrivalRadius && g.tickets.empty(),
            "the autopilot drives on into the second booked for nothing");
}

// A side street met 13 m before a right turn, inside yellow lines, is judged as that turn too: the route set
// off in the kerb lane keeps it past the side street, not the lane a turn there would end in (外堀通り at
// あおぎり通り in the web's roads).
void checkLanePastNearJunction(const Catalog& catalog) {
    constexpr float sideAt = 187, turnAt = 200;
    const auto piece = [](float from, float to, bool banned) {
        auto road = street({0, from}, {0, to}, 3 * 7 + .55f, 3, 50);
        road.noChange = banned;
        return road;
    };
    const vector<Road> roads{piece(-100, sideAt, true), piece(sideAt, turnAt, true),
                             piece(turnAt, 400, false), street({0, sideAt}, {200, sideAt}, 7, 1),
                             street({0, turnAt}, {-200, turnAt}, 7, 1)};
    const auto city = network(roads);
    const auto& road = roadAt(city, {0, 100});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const Point start{road.laneOffset(north, 0), 150}, goal{-150, turnAt};
    const auto route = city.graph.plan(start, {0, 1}, goal);
    bool isHeld = true;
    for (int step = 0; float(step) * .25f < route.length(); ++step) {
        const Point p = route.sample(float(step) * .25f);
        isHeld &= p.z > turnAt - 1 || p.x < 0 || laneOf(road, north, p.x) == 0;
    }
    require(isHeld, "the route keeps the kerb lane past a side street up to the turn at the lines' end");
    Game g(catalog, city);
    prepare(g);
    const auto trace = pilotTo(g, start, {0, 1}, goal, 120);
    require(distance(trace.at.back(), goal) < Route::arrivalRadius && g.tickets.empty(),
            "the autopilot drives it to the goal booked for nothing");
    // With a way round, on past that turn: the route is planned again round it, past the side street.
    auto withWayRound = roads;
    withWayRound.push_back(street({0, 400}, {-200, 400}, 7, 1));
    withWayRound.push_back(street({-200, 400}, {-200, turnAt}, 7, 1));
    const auto round = network(withWayRound).graph.plan(start, {0, 1}, goal);
    require(route.laneBlocked && !round.laneBlocked && round.length() > 400 &&
                distance(round.path.back(), goal) < Route::arrivalRadius,
            "with a way round past the turn out of its lane's reach, the route takes it");
}

// A left turn undone by a right turn 15 m on is judged straight on, but from the right lane along yellow
// lines up to it is as much out of reach as one that is not undone (晴海通り in the web's roads).
void checkLaneUndoneLeft() {
    constexpr float turnAt = 200, linesFrom = 100;
    const auto piece = [](float from, float to, bool banned) {
        auto road = street({0, from}, {0, to}, 3 * 7 + .55f, 3, 50);
        road.noChange = banned;
        return road;
    };
    const auto city =
        network({piece(-100, linesFrom, false), piece(linesFrom, turnAt, true),
                 street({0, turnAt}, {-200, turnAt}, 7, 1), street({0, turnAt}, {15, turnAt}, 7, 1),
                 street({15, turnAt}, {15, 400}, 7, 1)});
    const auto& road = roadAt(city, {0, 150});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const Point goal{15, 380};
    const auto fromLane = [&](int lane) {
        return city.graph.plan({road.laneOffset(north, lane), 120}, {0, 1}, goal);
    };
    const auto route = fromLane(0);
    const auto turns = routeTurns(city.graph, route);
    const bool isUndone = std::any_of(turns.begin(), turns.end(), [](const RouteTurn& turn) {
        return turn.turn == Turn::Straight && turn.nodeDegrees > law::turnDegrees;
    });
    require(isUndone, "a left turn followed by a right turn 15 m on is judged straight on");
    require(!route.laneBlocked && fromLane(2).laneBlocked,
            "such a turn is within reach of the kerb lane, and not of the right lane held by yellow lines");
}

// City::prepareArrival: a goal just inside a side street, short of the kerb lane of the yellow-lined avenue
// it leaves, is stopped for in the lane the car is in, not on the turn's curve across the line.
void checkArrivalKeepsLane(const Catalog& catalog) {
    const auto city = avenueWithTurn(3, -300);
    const auto& road = roadAt(city, {0, 100});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const float kerbLane = road.laneOffset(north, 0);
    const Point start{kerbLane, -100}, goal{1.5f, 200};
    Game g(catalog, city);
    prepare(g);
    const auto trace = pilotTo(g, start, {0, 1}, goal);
    const Point stopped = trace.at.back();
    require(distance(stopped, goal) < Route::arrivalRadius && laneOf(road, north, stopped.x) == 0 &&
                g.tickets.empty(),
            "a goal inside the box of a yellow-lined avenue is stopped for in the kerb lane, booked for "
            "nothing");
}

// Game::keepBehind: under 追越し禁止 the autopilot moving to the right lane before a right turn does not draw
// level with the slow car it was following in the kerb lane where that lane is nearer than the rule's
// beside (OvertakeLaw, overtakeBesideM), and passes it where it is farther.
void checkPilotKeepsBehind(const Catalog& catalog) {
    for (const int lanes : {2, 3}) {
        const float width = float(lanes) * 7 + .55f;
        const auto city = network(under(
            {street({0, -400}, {0, 200}, width, lanes, 50), street({0, 200}, {0, 400}, width, lanes, 50),
             street({0, 200}, {-200, 200}, 7, 1), street({0, 200}, {200, 200}, 7, 1)},
            rules::noOvertakeCode));
        const auto& road = roadAt(city, {0, -100});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        // 3.6 m across to the right lane of two, 7.2 m to that of three: 2.4 m inside and 1.2 m outside the
        // rule's beside, clear of the 6 m line either way.
        const float across = road.laneOffset(north, 0) - road.laneOffset(north, lanes - 1);
        const bool beside = std::abs(across) < law::overtakeBesideM;
        Game g(catalog, city);
        g.prefs.traffic = true;
        g.prefs.rules = true;
        g.reset({road.laneOffset(north, 0), -100}, {0, 1});
        g.setScreen(Screen::Road);
        g.traffic.cars.clear();
        g.traffic.people.clear();
        g.traffic.replenish = 300;
        Traffic::Driver slow;
        slow.id = 1;
        slow.pose.model = "traffic";
        slow.limit = .3f;
        Route ahead;
        for (int metre = 0; metre < 480; ++metre)
            ahead.append({road.laneOffset(north, 0), -70 + float(metre)},
                         {city.graph.locate({0, -70 + float(metre)}, 5, {0, 1}).step});
        slow.guide.install(city, std::move(ahead), slow.dimensions(), false);
        slow.pose.p = slow.guide.route.sample(0);
        slow.pose.yaw = yawOf({0, 1});
        slow.speed = 50 * .3f / 3.6f;
        g.traffic.cars.push_back(std::move(slow));
        g.guideTo({westbound(-120), "終点", "point", ""});
        g.action(Action::Pilot);
        require(g.automatic, "the pilot sets off behind the slow car");
        // When (s) the pilot was last right behind the slow car in its line, and when it first drew level
        // with it (its centre at or past that car's) on the approach.
        float lastInLine = 0;
        std::optional<float> level;
        for (int tick = 0; tick < 150 * Game::frequency && g.automatic; ++tick) {
            g.update(dt);
            const float now = float(tick) / Game::frequency;
            const auto other = std::ranges::find(g.traffic.cars, 1, &Traffic::Driver::id);
            const bool approaching = other != g.traffic.cars.end() && g.position().z < 200 - 15;
            if (!approaching)
                continue;
            const Point rel = other->pose.p - g.position();
            const bool inLine =
                rel.z > 0 && rel.z < law::overtakeBehindM && std::abs(rel.x) < law::overtakeInLineM;
            if (inLine)
                lastInLine = now;
            if (!level && rel.z <= 0)
                level = now;
        }
        require(
            countKind(g, law::Kind::overtake) == 0 && !g.accident,
            "moving across to the right lane for a right turn under 追越し禁止, the pilot is booked for no "
            "overtaking");
        // Held, it draws level only as the rule stops counting the car, OVERTAKE_WINDOW after it was last
        // behind it in line; 2 s short of that, as the rule reads "in line" along the pilot's turned heading
        // and lets go a little before this test's straight count does (14.4 s held, 11.0 s not, here).
        const float heldAtLeast = law::overtakeWindowMs / 1000 - 2;
        if (beside)
            require(
                level && *level - lastInLine > heldAtLeast,
                "with the right lane nearer than the rule's beside, the pilot does not draw level with the "
                "slow car it was following while the rule still counts it");
        else
            require(
                level && *level - lastInLine < heldAtLeast,
                "with the right lane farther than the rule's beside, the pilot is not held behind the slow "
                "car and draws level with it sooner");
    }
}

void checkDividedCarriageways(const Catalog& catalog) {
    // Two one-way carriageways of four lanes each way, their centre lines 9 m apart (east-bound at
    // z = -4.5, west-bound on its right at z = 4.5): the east-bound car in its right lane is nearer the
    // other's.
    auto east = street({-300, -4.5f}, {300, -4.5f}, 13.8f, 4, 60);
    east.backward = 0;
    auto west = street({300, 4.5f}, {-300, 4.5f}, 13.8f, 4, 60);
    west.backward = 0;
    const auto city = network({east, west});
    const auto& own = roadAt(city, {0, -4.5f});
    const auto& other = roadAt(city, {0, 4.5f});
    const int eastEdge = city.graph.locate({0, -4.5f}, 5).step.edge;
    const int westEdge = city.graph.locate({0, 4.5f}, 5, {-1, 0}).step.edge;
    const float rightLane = own.laneOffset(1, 3);
    const Point p = own.lanePoint(1, 300, 3);
    const bool nearerOther =
        distance(p, nearest(p, other.a, other.b)) < distance(p, nearest(p, own.a, own.b));
    Game g(catalog, city);
    prepare(g);
    Route path;
    for (int metre = 0; metre < 400; ++metre)
        path.append(own.start(1) + own.direction() * float(100 + metre) + left(own.direction()) * rightLane,
                    {eastEdge, 1});
    g.guide.route = path;
    g.guide.along = path.project(p);
    g.automatic = true;
    require(nearerOther && g.lawLocate(p, {1, 0}).step.edge == eastEdge,
            "the autopilot in the right lane of a divided street is found on the carriageway of its route, "
            "though "
            "nearer the other's centre line");
    // The same way put in by hand, without steps: no carriageway to read from it.
    Route bare;
    for (const Point q : path.path)
        bare.append(q);
    g.guide.route = bare;
    g.guide.along = bare.project(p);
    require(g.lawLocate(p, {1, 0}).step.edge == westEdge,
            "the autopilot on a route without steps is found by the nearer centre line, as a driver without "
            "it");
    g.automatic = false;
    require(
        g.lawLocate(p, {1, 0}).step.edge == westEdge,
        "a driver without the autopilot is found by the nearer centre line (a driver in its own right lane "
        "there may be booked for 逆走: a known gap, knowledge/mac-lane-plan.md)");
    // A west-bound driver down the east-bound carriageway where the two overlap: 2.2 m and 3.5 m from the
    // east-bound centre line (6.8 m and 5.5 m from the west-bound's, inside its lanes too).
    for (const float z : {-2.3f, -1.f}) {
        const auto wrong = city.graph.locate({0, z}, 21, {-1, 0});
        require(
            wrong && wrong.step.edge == eastEdge,
            "a car going the wrong way down a divided street's carriageway is found on it, though inside the "
            "lanes of the other");
    }
    Game wrongWay(catalog, city);
    prepare(wrongWay);
    Route against;
    for (int metre = 0; metre < 400; ++metre)
        against.append({float(200 - metre), -1.f});
    driveAlong(wrongWay, against, 0, 300, 30, noIndicator);
    require(countKind(wrongWay, law::Kind::noEntry) >= 1,
            "a car going the wrong way 3.5 m from the carriageway's centre line is booked for 逆走 (第8条)");
}

// pilotSide over turns whose spans overlap (autoDriver.ts laneSignal: the first maneuver along the route).
void checkTurnSpanOrder(const Catalog& catalog) {
    {
        // check-mac-trips 161 to 240, departure 5, trip 183, as the spans were listed: the replay's right
        // turn at 1,362.6 m first, then addJunctions' left turn at 1,340.9 m, which the replay missed.
        const vector<SignalSpan> spans{{1332.6f, 1386.f, 1362.6f, 1, SignalSpan::Turning},
                                       {1310.9f, 1360.9f, 1340.9f, -1, SignalSpan::Turning}};
        require(pilotSide(spans, 1320, 0) == -1 && pilotSide(spans, 1335, 0) == -1 &&
                    pilotSide(spans, 1355, 0) == -1,
                "where two turns' spans overlap, the nearer node's side is shown until that turn is judged, "
                "whichever span is listed first");
        require(pilotSide(spans, 1365, 0) == 1 && pilotSide(spans, 1380, 0) == 1,
                "and the next turn's once it is judged");
    }
    {
        // One junction found by the replay (listed first) and by addJunctions, its node projected 0.4 m
        // apart.
        const vector<SignalSpan> spans{{70, 120, 100, -1, SignalSpan::Turning},
                                       {70.4f, 120, 100.4f, 1, SignalSpan::Turning}};
        require(pilotSide(spans, 90, 0) == -1, "of one node's spans the earlier in the list (the replay's, "
                                               "measured as the check does) is shown");
    }
    // Right, left and right again, the junctions 22 m apart: each turn is signalled its own way as the car
    // comes to it, and the autopilot is booked for nothing.
    const auto city = network({street({0, -200}, {0, 0}, 7, 1), street({0, 0}, {0, 200}, 7, 1),
                               street({0, 0}, {-22, 0}, 7, 1), street({-22, 0}, {-22, -200}, 7, 1),
                               street({-22, 0}, {-22, 22}, 7, 1), street({-22, 22}, {-22, 222}, 7, 1),
                               street({-22, 22}, {-222, 22}, 7, 1)});
    Game g(catalog, city);
    const Point goal{-150, 23.75f};
    const auto trace = pilotTo(g, {1.75f, -120}, {0, 1}, goal);
    require(distance(trace.at.back(), goal) < Route::arrivalRadius && g.tickets.empty(),
            "right, left and right within 50 m are driven to the goal booked for no 合図");
}

// A two-way avenue of two lanes each way north from z = -400, with side streets at z = 200 (avenueWithTurn),
// whose approach carries `code` at `time` for the way north (`sign` 1) or south (-1) alone.
City busAvenue(int code, RuleTime time = {}, int sign = 1) {
    auto city = avenueWithTurn(2);
    for (auto& road : city.graph.roads) {
        const bool isApproach =
            std::abs(road.a.x) < 1 && std::abs(road.b.x) < 1 && std::min(road.a.z, road.b.z) < 0;
        if (isApproach)
            road.addSection(code, time, dot(road.direction(), {0, 1}) > 0 ? sign : -sign);
    }
    return city;
}
// 7:46, within the 7:00–9:30 rows of rushHour.
constexpr float rushHourAt = 7 + 46.f / 60;
// The left turn off the avenue north (the side street to the east, as checkLaneUse's).
const Point eastbound{150, 200 - 1.75f};

// busLane.ts: 通行帯違反 in the leftmost lane of a 路線バス等専用通行帯 in force, judged by hand.
void checkBusLane(const Catalog& catalog) {
    // By hand in `lane` of the avenue north from `fromZ` at `kmh` for `seconds`, at `hour`, following a
    // route to `goal` if any: the 専用通行帯 tickets booked.
    const auto drive = [&](const City& city, int lane, float hour, float fromZ, float kmh, float seconds,
                           std::optional<Point> goal = std::nullopt) {
        Game g(catalog, city);
        prepare(g);
        g.prefs.clock = hour;
        const auto& road = roadAt(city, {0, fromZ + 1});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const float metres = kmh / 3.6f * seconds;
        Route path;
        for (int metre = 0; float(metre) < metres + 20; ++metre)
            path.append({road.laneOffset(north, lane), fromZ + float(metre)});
        g.driver.car.p = path.path.front();
        g.driver.car.yaw = yawOf({0, 1});
        if (goal)
            g.guideTo({*goal, "終点", "point", ""});
        driveAlong(g, path, 0, metres, kmh, noIndicator);
        return countKind(g, law::Kind::busLane);
    };
    const auto rush = busAvenue(rules::busLaneCode, rushHour);
    require(drive(rush, 0, rushHourAt, -300, 20, 4) == 1,
            "4 s at 20 km/h in the leftmost lane of a 7:00–9:30 専用通行帯 at 7:46 is one 通行帯違反");
    require(drive(rush, 0, rushHourAt, -300, 20, 2.8f) == 0, "under BUS_LANE_HELD_MS it is none");
    require(drive(rush, 1, rushHourAt, -300, 20, 4) == 0, "in the lane next to it it is none");
    require(drive(rush, 0, 10, -300, 20, 4) == 0, "at 10:00, out of its hours, it is none");
    require(drive(rush, 0, rushHourAt, -300, 9.5f, 6) == 0, "at 10 km/h or less it is none");
    // 22 m at 20 km/h ending 7 m short of the junction at z = 200, the end of the avenue's first street.
    require(drive(rush, 0, rushHourAt, 200 - law::busJunctionM + 1, 20, 4) == 0,
            "within JUNCTION_M of the end of the street (the chain, not the piece under the car) it is none");
    // 18.9 m from 49.5 m before the route's left turn, ending 30.6 m before it: off the junction's reach.
    require(drive(rush, 0, rushHourAt, 200 - law::busLeftTurnPrepM + .5f, 20, 3.4f, eastbound) == 0,
            "within LEFT_TURN_PREP_M of the route's left turn the leftmost lane is 左折の準備, none");
    require(drive(rush, 0, rushHourAt, 200 - law::busLeftTurnPrepM + .5f, 20, 3.4f) == 1,
            "the same metres with no left turn ahead are one");
    require(drive(rush, 0, rushHourAt, 200 - law::busLeftTurnPrepM + .5f, 20, 3.4f, westbound(-150)) == 1,
            "and with a right turn ahead, one: only a turn to the left is 左折の準備");
    {
        // The avenue's approach cut into pieces of 19.5 m (as this build cuts streets at bends): mid-street,
        // every piece's own end is within JUNCTION_M, the street's (the chain's) is not.
        auto roads = pieces({0, -400}, {0, 200}, 2 * 7 + .55f, 2, 19.5f, 50);
        for (auto& road : roads)
            road.addSection(rules::busLaneCode, rushHour, dot(road.direction(), {0, 1}) > 0 ? 1 : -1);
        roads.push_back(street({0, 200}, {0, 400}, 2 * 7 + .55f, 2, 50));
        roads.push_back(street({0, 200}, {-200, 200}, 7, 1));
        roads.push_back(street({0, 200}, {200, 200}, 7, 1));
        const auto cut = network(roads);
        require(drive(cut, 0, rushHourAt, -300, 20, 4) == 1,
                "on a street of short pieces, 4 s in the leftmost lane mid-street is one: the end within "
                "JUNCTION_M "
                "is the street's, not the piece's");
    }
    require(drive(busAvenue(rules::busLaneCode, rushHour, -1), 0, rushHourAt, -300, 20, 4) == 0,
            "a one-sided row that covers the way south does not hold for the way north");
    {
        // A street of one lane each way under the row all day: busLane.ts judges none.
        auto narrow = street({0, -400}, {0, 400}, 7, 1, 50);
        narrow.addSection(rules::busLaneCode);
        const auto city = network({narrow});
        Game g(catalog, city);
        prepare(g);
        driveAlong(g, northAt(1.75f, -300, -100), 0, 100, 20, noIndicator);
        require(countKind(g, law::Kind::busLane) == 0, "on a street of one lane each way it is none");
    }
}

// busPriority.ts: 路線バス等優先通行帯違反, a bus coming up behind in the leftmost lane, judged by hand.
void checkBusPriority(const Catalog& catalog) {
    // 20 km/h north in `lane` of the avenue at 7:46 for `seconds`, a bus (if any) `behind` metres back in the
    // line `busLane` going as fast.
    const auto drive = [&](int lane, float seconds, std::optional<int> busLane, float behind = 20) {
        const auto city = busAvenue(rules::busPriorityCode, rushHour);
        Game g(catalog, city);
        prepare(g);
        g.prefs.clock = rushHourAt;
        const auto& road = roadAt(city, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const float x = road.laneOffset(north, lane);
        const float v = 20 / 3.6f;
        const auto at = [&](float t) { return Point{x, -300 + v * t}; };
        auto bus = northbound(7, road.laneOffset(north, busLane.value_or(0)), -300 - behind, 20);
        bus.pose.model = "bus";
        if (busLane)
            passBy(g, at, bus, seconds);
        else
            driveAlong(g, northAt(x, -300, 0), 0, v * seconds, 20, noIndicator);
        return countKind(g, law::Kind::busPriority);
    };
    require(drive(0, 6, 0) == 1,
            "6 s in the leftmost lane of a 優先通行帯 at 7:46 with a bus 20 m behind in its line is one");
    require(drive(0, 4.5f, 0) == 0, "within MOVE_OUT_MS it is none");
    require(drive(0, 6, std::nullopt) == 0, "with no bus behind it is none");
    require(drive(0, 6, 1) == 0, "with the bus in the lane next to it (3.5 m across) it is none");
    require(drive(0, 6, 0, law::busBehindM + 5) == 0,
            "with the bus further back than BUS_BEHIND_M it is none");
    require(drive(1, 6, 1) == 0, "in the lane next to it with a bus behind it is none");
    {
        // The same bus 20 m behind, a moving truck of another model: no 路線バス等.
        const auto city = busAvenue(rules::busPriorityCode, rushHour);
        Game g(catalog, city);
        prepare(g);
        g.prefs.clock = rushHourAt;
        const auto& road = roadAt(city, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const float x = road.laneOffset(north, 0);
        auto truck = northbound(7, x, -320, 20);
        truck.pose.model = "truck10t";
        passBy(g, [&](float t) { return Point{x, -300 + 20 / 3.6f * t}; }, truck, 6);
        require(countKind(g, law::Kind::busPriority) == 0, "behind a truck it is none: only a bus counts");
    }
}

// Why the autopilot keeps out of a 優先通行帯 from the start rather than leaving it for a bus behind: the
// 合図 SIGNAL_LEAD before moving across and half a lane's move at LANE_SLOPE (where the lane counted turns
// over) do not fit in MOVE_OUT_MS at the speeds of a street.
void checkBusPriorityMoveOut() {
    constexpr float laneWidth = 3.25f;
    const auto moveOutS = [&](float kmh) {
        return law::signalLeadS + laneWidth * .5f / law::laneSlope / (kmh / 3.6f);
    };
    require(moveOutS(20) > law::busMoveOutMs / 1000 &&
                moveOutS(law::busPriorityMinKmh + 1) > law::busMoveOutMs / 1000,
            "at 20 km/h (and just over BUS_PRIORITY_MIN_KMH) a 3 s 合図 and half a 3.25 m lane at LANE_SLOPE "
            "take "
            "longer than MOVE_OUT_MS: moving out once a bus is behind would be booked");
    require(moveOutS(30) < law::busMoveOutMs / 1000, "only from about 29 km/h on would it fit");
}

// The lane each metre of `route` lies in along the avenue's approach north, by z (south of z = 180).
float laneOnApproach(const City& city, const Route& route, float z) {
    const float s = route.project({route.sample(0).x, z});
    const Point p = route.sample(s);
    const auto m = city.graph.locate(p, 15, {0, 1});
    const auto& road = city.graph.roads[m.step.edge];
    return laneAtSide(road, m.step.sign, m.side);
}

// planLanes with `busLanesAt`: lane 1 along a bus lane in force, the leftmost within LEFT_TURN_PREP_M of a
// left turn; without, or out of its hours, as drivePath.ts plans it.
void checkBusLanePlan() {
    const auto rush = busAvenue(rules::busLaneCode, rushHour);
    const auto& road = roadAt(rush, {0, -299});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const Point start{road.laneOffset(north, 0), -350};
    const Point ahead{road.laneOffset(north, 0), 350};
    const RuleClock at{466, 1};
    const auto plan = [&](const City& city, Point goal, std::optional<RuleClock> clock) {
        return city.graph.plan(start, {0, 1}, goal, 0, 0, {}, RouteLanes{true, {}, clock});
    };
    const auto kept = plan(rush, ahead, at);
    require(std::abs(laneOnApproach(rush, kept, -200) - 1) < .01f &&
                std::abs(laneOnApproach(rush, kept, 150) - 1) < .01f,
            "the autopilot's plan keeps lane 1 along a 専用通行帯 in force, through to the junction it goes "
            "straight "
            "over");
    const bool isHeld = std::any_of(kept.busHeld.begin(), kept.busHeld.end(),
                                    [&](const RoadSpan& span) { return span.to - span.from > 300; });
    require(isHeld, "and lists those pieces for the 通行帯違反 check (Route::busHeld)");
    require(std::abs(laneOnApproach(rush, plan(rush, ahead, std::nullopt), -200)) < .01f,
            "a plan without the clock (by hand, the traffic, the police) keeps the leftmost lane as "
            "drivePath.ts");
    require(std::abs(laneOnApproach(rush, plan(rush, ahead, RuleClock{600, 1}), -200)) < .01f,
            "out of the row's hours the plan keeps the leftmost lane");
    const auto left = plan(rush, eastbound, at);
    // From LEFT_TURN_PREP_M it moves across at LANE_SLOPE (35 m for a 3.5 m lane), counted in the leftmost
    // lane halfway: 32.5 m before the junction, within JUNCTION_M soon after.
    require(std::abs(laneOnApproach(rush, left, -200) - 1) < .01f &&
                laneOnApproach(rush, left, 200 - law::busJunctionM) < .5f,
            "before a left turn it keeps lane 1 until LEFT_TURN_PREP_M and is counted in the leftmost by "
            "JUNCTION_M "
            "before the junction");
    require(std::abs(laneOnApproach(rush, left, 200 - law::busLeftTurnPrepM - 2) - 1) < .01f,
            "and does not leave lane 1 before LEFT_TURN_PREP_M");
    require(std::abs(laneOnApproach(rush, plan(busAvenue(rules::busPriorityCode), ahead, at), -200) - 1) <
                .01f,
            "along a 優先通行帯 in force it keeps lane 1 too");
    {
        // Guidance::planDrive's fallback in the leftmost lanes (RouteLanes::leftmostTo), walled on the first
        // step, turning right at the junction: the leftmost lane everywhere but along the bus lane.
        const auto right = plan(rush, westbound(-150), at);
        require(!right.steps.empty(), "the test route turning right can be planned");
        const auto fallback = rush.graph.plan(start, {0, 1}, westbound(-150), 0, 0, {},
                                              RouteLanes{true, right.steps.front(), at});
        require(std::abs(laneOnApproach(rush, fallback, -200) - 1) < .01f && !fallback.busHeld.empty(),
                "the fallback in the leftmost lanes keeps lane 1 along a 専用通行帯 in force too");
        const auto plain =
            rush.graph.plan(start, {0, 1}, westbound(-150), 0, 0, {}, RouteLanes{true, right.steps.front()});
        require(std::abs(laneOnApproach(rush, plain, -200)) < .01f,
                "and without the clock it is the leftmost lane, as before");
    }
}

// The autopilot along a bus lane in force: it keeps out of the leftmost lane, signals before it moves
// across, and is booked for nothing, the 通行帯違反 of the right lane over 20 s included.
void checkPilotBusLane(const Catalog& catalog) {
    const auto rush = busAvenue(rules::busLaneCode, rushHour);
    const auto& road = roadAt(rush, {0, -299});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const Point start{road.laneOffset(north, 0), -380};
    {
        Game g(catalog, rush);
        g.prefs.clock = rushHourAt;
        const Point goal{road.laneOffset(north, 0), 380};
        const auto trace = pilotTo(g, start, {0, 1}, goal, 120);
        // The lane the car is in each tick, and the first tick it is counted in lane 1.
        const auto laneOf = [&](Point p) {
            return laneAtSide(road, north, dot(p - road.start(north), left(road.direction(north))));
        };
        size_t crossed = 0;
        while (crossed < trace.at.size() && laneOf(trace.at[crossed]) < .5f)
            ++crossed;
        bool signalled = crossed < trace.at.size();
        const auto lead = size_t(law::signalLeadS * Game::frequency);
        for (size_t i = crossed > lead ? crossed - lead : 0; signalled && i <= crossed; ++i)
            signalled &= trace.signal[i] == 1;
        require(signalled,
                "setting off in the leftmost lane of a 専用通行帯, the pilot shows the right indicator for "
                "SIGNAL_LEAD before it is counted in lane 1");
        bool inLaneOne = true;
        for (const Point p : trace.at) {
            const bool isAlong = p.z > -250 && p.z < 150;
            if (isAlong)
                inLaneOne &= std::abs(laneOf(p) - 1) < .3f;
        }
        const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
        require(inLaneOne && arrived && g.tickets.empty(), "the pilot drives 400 m of the 専用通行帯 street "
                                                           "in lane 1 at 7:46 and is booked for nothing (専用"
                                                           "通行帯, 通行帯違反 of the right lane, 合図)");
    }
    {
        Game g(catalog, rush);
        g.prefs.clock = rushHourAt;
        const auto trace = pilotTo(g, start, {0, 1}, eastbound, 120);
        const bool arrived = distance(trace.at.back(), eastbound) < Route::arrivalRadius;
        require(arrived && g.tickets.empty(),
                "turning left off it, the pilot moves back into the leftmost lane before the junction and is "
                "booked for nothing");
    }
    {
        // Into the avenue south from the side street to the west, turning left onto its way south, which
        // carries the row: the curve ends in lane 1.
        const auto south = busAvenue(rules::busLaneCode, rushHour, -1);
        Game g(catalog, south);
        g.prefs.clock = rushHourAt;
        const auto& avenue = roadAt(south, {0, -299});
        const int way = dot(avenue.direction(), {0, -1}) > 0 ? 1 : -1;
        const Point goal{avenue.laneOffset(way, 0), -350};
        const auto trace = pilotTo(g, {-150, 200 - 1.75f}, {1, 0}, goal, 120);
        bool inLaneOne = true;
        for (const Point p : trace.at) {
            const bool isAlong = p.z > -300 && p.z < 160;
            if (isAlong)
                inLaneOne &= std::abs(laneAtSide(avenue, way,
                                                 dot(p - avenue.start(way), left(avenue.direction(way)))) -
                                      1) < .3f;
        }
        const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
        require(inLaneOne && arrived && g.tickets.empty(),
                "turning left onto a 専用通行帯 street, the pilot's curve ends in lane 1, and it is booked "
                "for nothing");
    }
    // Setting off from the kerb of `city` at 7:46 behind a car `gap` m ahead (centre to centre) in the
    // leftmost lane, going `kmh` or pulling away from rest at `accel` m/s² (to 50 km/h), with a bus kept
    // `busGap` m behind the car on the leftmost lane's line if any: the tickets of `kind`, the longest the
    // condition of the rule `kind` held, and whether it got 200 m on (past where it has moved across) still
    // driving, booked for nothing and with no accident. The bus keeps to the leftmost lane's line, not the
    // car's: the rule stops counting it once the car is across in lane 1.
    const auto behind = [&](const City& city, law::Kind kind, float gap, float kmh, float accel,
                            std::optional<float> busGap = std::nullopt) {
        Game g(catalog, city);
        prepare(g);
        g.prefs.clock = rushHourAt;
        g.reset(start, {0, 1});
        g.setScreen(Screen::Road);
        g.guideTo({{road.laneOffset(north, 0), 380}, "終点", "point", ""});
        g.action(Action::Pilot);
        require(g.automatic, "the test route can be driven by the pilot");
        auto lead = northbound(7, road.laneOffset(north, 0), start.z + gap, kmh);
        lead.pose.model = "traffic";
        g.traffic.cars = {lead};
        if (busGap) {
            auto bus = northbound(8, road.laneOffset(north, 0), start.z - *busGap, 0);
            bus.pose.model = "bus";
            g.traffic.cars.push_back(bus);
        }
        const bool isLane = kind == law::Kind::busLane;
        float held = 0;
        for (int tick = 0; tick < 90 * Game::frequency && g.automatic && g.position().z < start.z + 200;
             ++tick) {
            auto& car = g.traffic.cars.front();
            car.speed = std::min(car.speed + accel * dt, 50 / 3.6f);
            car.pose.p.z += car.speed * dt;
            if (busGap) {
                auto& bus = g.traffic.cars.back();
                bus.pose.p.z = g.driver.car.p.z - *busGap;
                bus.speed = g.driver.speed;
            }
            g.update(dt);
            held = std::max(held, isLane ? g.busLaneHeld() : g.busPriorityHeld());
        }
        const bool clean = g.automatic && g.position().z >= start.z + 200 && g.tickets.empty() && !g.accident;
        return std::tuple{countKind(g, kind), held, clean};
    };
    // The b10 review's cars: 10–16 km/h 8–12 m ahead and pulling away at 1–1.5 m/s² 12–14 m ahead held the
    // condition 3.4–4.5 s and were booked before the pilot kept to BUS_LANE_MIN_KMH in the leftmost lane.
    struct Lead {
        float gap, kmh, accel;
    };
    for (const auto lead : {Lead{10, 10, 0}, Lead{8, 12, 0}, Lead{12, 11, 0}, Lead{8, 16, 0}, Lead{16, 6, 0},
                            Lead{12, 0, 1.5f}, Lead{14, 0, 1}}) {
        const auto [tickets, held, clean] = behind(rush, law::Kind::busLane, lead.gap, lead.kmh, lead.accel);
        require(
            tickets == 0 && held < .75f * law::busLaneHeldMs / 1000 && clean,
            "setting off from the kerb of a 専用通行帯 behind a slow car, the pilot gets 200 m on booked for "
            "nothing, with no accident, and the rule's condition holds under 3/4 of BUS_LANE_HELD_MS");
    }
    // The b10 review's third look: from the kerb of a 優先通行帯 behind a car at 7 km/h 10 m ahead, or one
    // pulling away at 0.5 m/s², with a bus 10–18 m behind on the leftmost lane's line, the pilot was booked
    // 5.4–5.5 s on, held to 7–10 km/h in the leftmost lane, before it kept to BUS_PRIORITY_MIN_KMH there.
    const auto priority = busAvenue(rules::busPriorityCode);
    for (const auto lead : {Lead{10, 7, 0}, Lead{10, 0, .5f}}) {
        for (const float busGap : {10.f, 12.f, 18.f}) {
            const auto [tickets, held, clean] =
                behind(priority, law::Kind::busPriority, lead.gap, lead.kmh, lead.accel, busGap);
            require(tickets == 0 && held < .75f * law::busMoveOutMs / 1000 && clean,
                    "setting off from the kerb of a 優先通行帯 behind a slow car with a bus behind in the "
                    "leftmost lane's line, the pilot gets 200 m on booked for nothing, with no accident, and "
                    "the rule's condition holds under 3/4 of MOVE_OUT_MS");
        }
    }
    // Both rows on the same way at 7:46: the bus lane's BUS_LANE_MIN_KMH alone still counts the car in the
    // 優先通行帯 with a bus behind (over BUS_PRIORITY_MIN_KMH), so the slower of the two holds.
    auto both = busAvenue(rules::busLaneCode, rushHour);
    for (auto& r : both.graph.roads) {
        const bool isApproach = std::abs(r.a.x) < 1 && std::abs(r.b.x) < 1 && std::min(r.a.z, r.b.z) < 0;
        if (isApproach)
            r.addSection(rules::busPriorityCode, rushHour, dot(r.direction(), {0, 1}) > 0 ? 1 : -1);
    }
    for (const auto kind : {law::Kind::busPriority, law::Kind::busLane}) {
        const auto [tickets, held, clean] = behind(both, kind, 10, 7, 0, 12);
        require(tickets == 0 && clean, "where a 専用通行帯 and a 優先通行帯 hold on the same way, setting "
                                       "off from the kerb behind a slow "
                                       "car with a bus behind, the pilot gets 200 m on booked for neither");
    }
    {
        // A 優先通行帯 all day with a bus kept 20 m behind the car in the leftmost lane's line.
        Game g(catalog, priority);
        prepare(g);
        g.reset(start, {0, 1});
        g.setScreen(Screen::Road);
        const Point goal{road.laneOffset(north, 0), 380};
        g.guideTo({goal, "終点", "point", ""});
        g.action(Action::Pilot);
        require(g.automatic, "the test route can be driven by the pilot");
        auto bus = northbound(7, road.laneOffset(north, 0), -400, 0);
        bus.pose.model = "bus";
        g.traffic.cars = {bus};
        for (int tick = 0; tick < 120 * Game::frequency && g.automatic; ++tick) {
            g.traffic.cars.front().pose.p = {road.laneOffset(north, 0), g.driver.car.p.z - 20};
            g.update(dt);
        }
        const bool arrived = distance(g.driver.car.p, goal) < Route::arrivalRadius;
        require(arrived && g.tickets.empty(), "along a 優先通行帯 with a bus behind in the leftmost lane's "
                                              "line, the pilot is booked for nothing");
    }
}

// The lane `p` lies in on `road` going the way `sign`.
float laneAtPoint(const Road& road, int sign, Point p) {
    return laneAtSide(road, sign, dot(p - road.start(sign), left(road.direction(sign))));
}
// The avenue south of checkPilotBusLane's turn onto it, cut into pieces of 19.5 m as the surveys cut theirs,
// the row 1112 all day for the way south, the pieces whose middle lies `from` to `to` metres past the
// junction at z = 200 marked 進路変更禁止.
City busAvenueYellowPast(float from, float to) {
    const float width = 2 * 7 + .55f;
    auto roads = pieces({0, -400}, {0, 200}, width, 2, 19.5f, 50);
    for (auto& road : roads) {
        road.addSection(rules::busLaneCode, {}, dot(road.direction(), {0, -1}) > 0 ? 1 : -1);
        const float past = 200 - (road.a.z + road.b.z) / 2;
        road.noChange = past > from && past < to;
    }
    roads.push_back(street({0, 200}, {0, 400}, width, 2, 50));
    roads.push_back(street({0, 200}, {-200, 200}, 7, 1));
    roads.push_back(street({0, 200}, {200, 200}, 7, 1));
    return network(roads);
}

// Yellow lane lines (進路変更禁止) where a bus lane in force holds: the autopilot reaches lane 1 without
// crossing them, or plans round where it cannot, and is booked for neither.
void checkPilotBusLaneYellow(const Catalog& catalog) {
    // Turned left onto the avenue south with yellow lines `from`..`to` m past the junction (国道246
    // 大橋二丁目: 26 m of them just past a left turn): the pilot's lanes along the stretch, and its tickets.
    for (const auto& [from, to] : std::vector<std::pair<float, float>>{{0, 40}, {40, 80}, {1e9f, 1e9f}}) {
        const auto city = busAvenueYellowPast(from, to);
        Game g(catalog, city);
        const auto& avenue = roadAt(city, {0, -299});
        const int way = dot(avenue.direction(), {0, -1}) > 0 ? 1 : -1;
        const Point goal{avenue.laneOffset(way, 0), -350};
        const auto trace = pilotTo(g, {-150, 200 - 1.75f}, {1, 0}, goal, 150);
        bool inLaneOne = true;
        for (const Point p : trace.at) {
            const float past = 200 - p.z;
            const bool isAlong = std::abs(p.x) < 8 && past > law::turnJudgedM && past < 500;
            if (isAlong)
                inLaneOne &= std::abs(laneAtPoint(roadAt(city, {0, p.z}), way, p) - 1) < .3f;
        }
        const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
        const auto what =
            "turned left onto a 専用通行帯 street with yellow lane lines " + std::to_string(int(from)) +
            ".." + std::to_string(int(to)) +
            " m past the junction, the pilot's curve ends in lane 1 and it keeps it along them, "
            "booked for nothing (専用通行帯, 進路変更禁止)";
        require(inLaneOne && arrived && g.tickets.empty(), what.c_str());
    }
    {
        // A street heading south that jogs 13 m east into a one-way avenue of five lanes south
        // (北区王子三丁目): a left turn of 67° at the node, straight on to the 合図 check, which watches the
        // junction from TURN_WATCH_M back.
        auto roads = pieces({0, 200}, {0, -400}, 17.25f, 5, 19.5f, 50);
        roads.push_back(street({0, 400}, {0, 200}, 17.25f, 5, 50));
        for (auto& road : roads) {
            road.backward = 0;
            road.addSection(rules::busLaneCode);
            road.noChange = road.a.z <= 200 && 200 - (road.a.z + road.b.z) / 2 < 40;
        }
        roads.push_back(street({0, 200}, {200, 200}, 7, 1));
        roads.push_back(street({-12, 400}, {-12, 205}, 7, 1));
        roads.push_back(street({-12, 205}, {0, 200}, 7, 1));
        const auto city = network(roads);
        Game g(catalog, city);
        const auto& avenue = roadAt(city, {0, -299});
        const Point goal{avenue.laneOffset(1, 0), -350};
        const auto& approach = roadAt(city, {-12, 350});
        const int south = dot(approach.direction(), {0, -1}) > 0 ? 1 : -1;
        const auto trace = pilotTo(g, {-12 + approach.laneOffset(south, 0), 380}, {0, -1}, goal, 150);
        bool reached = false;
        for (const Point p : trace.at)
            reached |= std::abs(p.x) < 8 && p.z < 100;
        require(reached && countKind(g, law::Kind::laneChange) == 0,
                "jogged into a 専用通行帯 street whose yellow lines start at the junction, the pilot's curve "
                "does "
                "not move across them where the turn is not judged (the kerb lane: no 進路変更禁止)");
    }
    // A street of one lane each way that goes straight on as a one-way carriageway of two lanes with yellow
    // lane lines under 1112 all day (上馬四丁目): its lane 1 lies over none of the street's lanes, so the
    // move into it would cross the lines, and its leftmost is the bus lane. With `detour`, a way round to
    // the west.
    const auto narrowInto = [&](bool yellow, bool bus, bool detour) {
        vector<Road> roads;
        roads.push_back(street({0, -400}, {0, -300}, 7.5f, 1, 50));
        roads.push_back(street({0, -300}, {0, -100}, 7.5f, 1, 50));
        auto oneWay = pieces({0, -100}, {0, 300}, 7.5f, 2, 19.5f, 50);
        for (auto& road : oneWay) {
            road.backward = 0;
            road.noChange = yellow;
            if (bus)
                road.addSection(rules::busLaneCode);
        }
        roads.insert(roads.end(), oneWay.begin(), oneWay.end());
        roads.push_back(street({0, 300}, {0, 400}, 7.5f, 1, 50));
        if (detour) {
            roads.push_back(street({0, -300}, {-100, -300}, 7, 1));
            roads.push_back(street({-100, -300}, {-100, 300}, 7, 1));
            roads.push_back(street({-100, 300}, {0, 300}, 7, 1));
        }
        return network(roads);
    };
    const auto driveNarrow = [&](const City& city, float seconds = 150) {
        auto g = std::make_unique<Game>(catalog, city);
        const auto& first = roadAt(city, {0, -350});
        const int north = dot(first.direction(), {0, 1}) > 0 ? 1 : -1;
        const auto& last = roadAt(city, {0, 350});
        const int lastNorth = dot(last.direction(), {0, 1}) > 0 ? 1 : -1;
        const Point goal{last.laneOffset(lastNorth, 0), 360};
        const auto trace = pilotTo(*g, {first.laneOffset(north, 0), -380}, {0, 1}, goal, seconds);
        const bool arrived = distance(trace.at.back(), goal) < Route::arrivalRadius;
        bool alongOneWay = false;
        for (const Point p : trace.at)
            alongOneWay |= std::abs(p.x) < 5 && p.z > 0 && p.z < 250;
        return std::tuple{std::move(g), arrived, alongOneWay};
    };
    {
        const auto [g, arrived, alongOneWay] = driveNarrow(narrowInto(true, false, false));
        require(arrived && alongOneWay && g->tickets.empty(),
                "the one-way carriageway with yellow lines and no bus lane is driven in its leftmost lane, "
                "booked for nothing");
    }
    {
        const auto [g, arrived, alongOneWay] = driveNarrow(narrowInto(false, true, false));
        require(
            arrived && alongOneWay && g->tickets.empty(),
            "with the bus lane and no yellow lines the pilot moves into lane 1 past the joint, booked for "
            "nothing");
    }
    {
        const auto [g, arrived, alongOneWay] = driveNarrow(narrowInto(true, true, true));
        require(arrived && !alongOneWay && g->tickets.empty(),
                "with both, the move into lane 1 across the lines is planned round: the pilot takes the way "
                "round and is booked for nothing");
    }
    {
        // No way round: the route stands, its joint still blocked, in the leftmost lane (the Web's lane):
        // never across the yellow line, and kept to BUS_LANE_MIN_KMH along the 400 m the bus lane counts it.
        const auto [g, arrived, alongOneWay] = driveNarrow(narrowInto(true, true, false), 240);
        require(
            arrived && alongOneWay && g->tickets.empty(),
            "with both and no way round, the pilot keeps the leftmost lane, does not cross the yellow line "
            "and keeps slow enough there for the bus lane not to count it, booked for nothing");
    }
    {
        // Guidance::planDrive's fallback in the leftmost lanes along a bus avenue north with yellow lines
        // over z 0..60 and a right turn at z = 200, driven by hand along it with no indicator.
        auto roads = pieces({0, -400}, {0, 200}, 2 * 7 + .55f, 2, 19.5f, 50);
        for (auto& road : roads) {
            road.addSection(rules::busLaneCode, {}, dot(road.direction(), {0, 1}) > 0 ? 1 : -1);
            const float mid = (road.a.z + road.b.z) / 2;
            road.noChange = mid > 0 && mid < 60;
        }
        roads.push_back(street({0, 200}, {0, 400}, 2 * 7 + .55f, 2, 50));
        roads.push_back(street({0, 200}, {-200, 200}, 7, 1));
        roads.push_back(street({0, 200}, {200, 200}, 7, 1));
        const auto city = network(roads);
        const auto& road = roadAt(city, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        const Point start{road.laneOffset(north, 0), -350};
        const RuleClock at{466, 1};
        const auto right =
            city.graph.plan(start, {0, 1}, westbound(-150), 0, 0, {}, RouteLanes{true, {}, at});
        const auto fallback = city.graph.plan(start, {0, 1}, westbound(-150), 0, 0, {},
                                              RouteLanes{true, right.steps.front(), at});
        bool kept = true;
        for (int z = -20; z <= 80; z += 5)
            kept &= std::abs(laneOnApproach(city, fallback, float(z)) - 1) < .01f;
        require(kept, "the fallback enters yellow lines in lane 1 off the bus lane and keeps lane 1 along "
                      "them: it neither crosses them nor moves into the bus lane");
        Game g(catalog, city);
        prepare(g);
        driveAlong(g, fallback, 0, 480, 40, noIndicator);
        require(countKind(g, law::Kind::laneChange) == 0 && countKind(g, law::Kind::busLane) == 0,
                "driven along it, it is booked for neither 進路変更禁止 nor 専用通行帯");
    }
}

// The autopilot turning left off a 優先通行帯 in force whose pieces are 25 m and 18 m wide by turns, each 25
// m long, the narrow pieces' kerb lane lying over the wide pieces' lane 1 (築地六丁目, edge 4324 into 4325,
// check-mac-trips 137 and 139 from the second departure at 7:46): its move back for 左折の準備 crosses no
// lane line twice at a joint, and it is booked for nothing, 合図 included.
void checkPilotBusLaneJoints(const Catalog& catalog) {
    // Three lanes each way on both: 3.5 m lanes on the wide pieces (their lane 0/1 line 7.0 m left of the
    // axis), 2.7 m on the narrow (lane 0 6.75 m left, lane 1 4.05 m), so lane 1 goes on into lane 1 by
    // where it lies and the narrow kerb lane starts over the wide lane 1.
    vector<Road> roads;
    for (int k = 0; k < 24; ++k) {
        const bool isNarrow = k % 2 == 1;
        roads.push_back(
            street({0, -400 + 25.f * float(k)}, {0, -375 + 25.f * float(k)}, isNarrow ? 18 : 25, 3, 50));
        if (isNarrow)
            roads.back().paintWidth = 2.7f;
        roads.back().addSection(rules::busPriorityCode, rushHour, 1);
    }
    roads.push_back(street({0, 200}, {0, 400}, 18, 3, 50));
    roads.back().paintWidth = 2.7f;
    roads.push_back(street({0, 200}, {-200, 200}, 7, 1));
    roads.push_back(street({0, 200}, {200, 200}, 7, 1));
    const auto city = network(roads);
    const auto& wide = roadAt(city, {0, 162});
    const auto& narrow = roadAt(city, {0, 188});
    require(wide.width > 24 && narrow.width < 19,
            "the last two pieces before the junction are wide and narrow");
    const float kerbOver = narrow.laneOffset(1, 0);
    require(laneAtSide(wide, 1, kerbOver) > .5f && laneAtSide(narrow, 1, wide.laneOffset(1, 1)) > .5f,
            "the narrow kerb lane starts over the wide lane 1, and the wide lane 1 goes on over the narrow "
            "lane 1");
    Game g(catalog, city);
    g.prefs.clock = rushHourAt;
    const auto trace = pilotTo(g, {wide.laneOffset(1, 0), -380}, {0, 1}, eastbound, 120);
    const bool arrived = distance(trace.at.back(), eastbound) < Route::arrivalRadius;
    require(arrived && g.tickets.empty(),
            "turning left off it at 7:46, the pilot moves back for 左折の準備 across no line twice and is "
            "booked for nothing (合図, 優先通行帯)");
}

// The autopilot with no destination (Graph::follow) along a bus lane in force keeps lane 1 too (decision 1
// makes no exception for it), and the exemption of that lane from 通行帯違反 ends when the pilot is let go.
void checkPilotBusLaneFollow(const Catalog& catalog) {
    {
        auto city = avenueWithTurn(2);
        for (auto& road : city.graph.roads)
            road.addSection(rules::busLaneCode);
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.traffic = {};
        const auto& road = roadAt(city, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        g.reset({road.laneOffset(north, 0), -380}, {0, 1});
        g.setScreen(Screen::Road);
        g.action(Action::Pilot);
        require(g.automatic, "the pilot can set off with no destination");
        bool inLaneOne = true;
        for (int tick = 0; tick < 40 * Game::frequency && g.automatic; ++tick) {
            g.update(dt);
            const Point p = g.driver.car.p;
            const bool isAlong = p.z > -250 && p.z < 150;
            if (isAlong)
                inLaneOne &= std::abs(laneAtPoint(road, north, p) - 1) < .3f;
        }
        require(g.automatic && inLaneOne && g.tickets.empty(),
                "with no destination the pilot keeps lane 1 along a 専用通行帯 in force for 40 s, booked for "
                "nothing (専用通行帯, 通行帯違反 of the right lane, 合図)");
    }
    // Let go once in lane 1, then 26 s by hand in it: the right lane of two judged as the Web judges it.
    for (const bool piloted : {true, false}) {
        const auto city = busAvenue(rules::busLaneCode);
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.traffic = {};
        const auto& road = roadAt(city, {0, -299});
        const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
        g.reset({road.laneOffset(north, 0), -380}, {0, 1});
        g.setScreen(Screen::Road);
        g.guideTo({Point{road.laneOffset(north, 0), 380}, "終点", "point", ""});
        if (piloted) {
            g.action(Action::Pilot);
            for (int tick = 0; tick < 60 * Game::frequency && g.automatic && g.driver.car.p.z < -230; ++tick)
                g.update(dt);
            require(!g.guide.route.busHeld.empty(), "the pilot's route keeps out of the bus lane");
            g.automatic = false;
        }
        Route path;
        for (int metre = 0; metre < 300; ++metre)
            path.append({road.laneOffset(north, 1), g.driver.car.p.z + float(metre)});
        g.driver.belt = true;
        driveAlong(g, path, 0, 260, 36, noIndicator);
        const auto what =
            std::string(piloted ? "let go by the pilot" : "never piloted") +
            ", 26 s by hand in lane 1 beside the bus lane is one 通行帯違反: the pilot's exemption "
            "(Route::busHeld) is the pilot's alone";
        require(countKind(g, law::Kind::laneUse) == 1, what.c_str());
    }
}

// The cases of busLane.ts and busPriority.ts the checks above leave out: a bus going the other way, the
// speed floor, 左折の準備 on a 優先通行帯 (a slight left included), and the cooldown.
void checkBusLaneEdges(const Catalog& catalog) {
    const auto city = busAvenue(rules::busPriorityCode, rushHour);
    const auto& road = roadAt(city, {0, -299});
    const int north = dot(road.direction(), {0, 1}) > 0 ? 1 : -1;
    const float x = road.laneOffset(north, 0);
    // `kmh` north in the leftmost lane at 7:46 for `seconds`, a bus 20 m behind in its line going as fast and
    // facing `busFacing`.
    const auto behind = [&](float kmh, float seconds, Point busFacing) {
        Game g(catalog, city);
        prepare(g);
        g.prefs.clock = rushHourAt;
        auto bus = northbound(7, x, -320, kmh);
        bus.pose.model = "bus";
        bus.pose.yaw = yawOf(busFacing);
        passBy(g, [&](float t) { return Point{x, -300 + kmh / 3.6f * t}; }, bus, seconds);
        return countKind(g, law::Kind::busPriority);
    };
    require(behind(20, 6, {0, -1}) == 0, "a bus behind facing the other way (under BUS_SAME_WAY) is none");
    require(behind(law::busPriorityMinKmh - .5f, 8, {0, 1}) == 0,
            "at BUS_PRIORITY_MIN_KMH or less it is none");
    require(behind(law::busPriorityMinKmh + 2, 8, {0, 1}) == 1,
            "just over it, held past MOVE_OUT_MS, it is one");
    // BusLaneLaw on its own with a route whose next turn is `turn` `ahead` metres on.
    const auto withTurn = [&](Turn turn, float ahead) {
        Route route;
        RouteTurn next;
        next.at = 100 + ahead;
        next.judgedAt = next.at + law::turnJudgedM;
        next.turn = turn;
        route.turns = {next};
        BusLaneLaw rule;
        const vector<BusSeen> buses{{{x, -320}, {0, 1}}};
        bool booked = false;
        for (int tick = 0; tick < 7 * Game::frequency; ++tick) {
            const Point p{x, -300};
            const auto m = city.graph.locate(p, 15, {0, 1});
            const BusLaneSample sample{m, p, {0, 1}, 20, float(tick) * dt, RuleClock{466, 1}, &route, 100};
            booked |= rule.step(city.graph, sample, {buses.data(), buses.size()}).busPriority;
        }
        return booked;
    };
    require(!withTurn(Turn::Left, law::busLeftTurnPrepM - 5) &&
                !withTurn(Turn::SlightLeft, law::busLeftTurnPrepM - 5),
            "on a 優先通行帯 within LEFT_TURN_PREP_M of a left turn (or a slight left) the leftmost lane is "
            "左折の準備: a bus behind books none");
    require(withTurn(Turn::Right, law::busLeftTurnPrepM - 5) &&
                withTurn(Turn::Left, law::busLeftTurnPrepM + 5),
            "before a right turn, or a left turn past LEFT_TURN_PREP_M, it is one");
    {
        // 70 s along the leftmost lane of a 専用通行帯 all day: one at 3 s, the next once the cooldown is
        // over.
        const auto lane = busAvenue(rules::busLaneCode);
        Game g(catalog, lane);
        prepare(g);
        driveAlong(g, northAt(x, -395, 0), 0, 20 / 3.6f * 70, 20, noIndicator);
        const auto tickets = countKind(g, law::Kind::busLane);
        require(tickets == 2,
                "70 s in the leftmost lane of a 専用通行帯 is two 通行帯違反, BUS_LANE_COOLDOWN_MS "
                "apart");
    }
    // 2.5 s along the leftmost lane of a 専用通行帯 all day at 20 km/h, `between`, then 2.5 s more: the
    // 通行帯違反 booked.
    const auto twice = [&](const std::function<void(Game&)>& between) {
        const auto lane = busAvenue(rules::busLaneCode);
        const auto path = northAt(x, -395, 0);
        const float half = 20 / 3.6f * 2.5f;
        Game g(catalog, lane);
        prepare(g);
        driveAlong(g, path, 0, half, 20, noIndicator);
        require(g.busLaneHeld() > 2, "2.5 s in the leftmost lane holds the condition over 2 s");
        between(g);
        driveAlong(g, path, half, 2 * half, 20, noIndicator);
        return countKind(g, law::Kind::busLane);
    };
    require(twice([](Game&) {}) == 1, "5 s in the leftmost lane in two halves with nothing between is one");
    require(twice([&](Game& g) { g.reset({x, -395 + 20 / 3.6f * 2.5f}, {0, 1}); }) == 0,
            "placed again on the road between the halves, the time held is forgotten: none");
    require(twice([](Game& g) {
                g.action(Action::NextDay);
                g.action(Action::NextDay);
                g.relocation.reset();
                g.setScreen(Screen::Road);
            }) == 0,
            "on a new day between the halves, the time held the day before is forgotten: none");
}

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
    checkJunctionTurns();
    checkTurnByStreet(catalog);
    checkPilotByFrontage(catalog);
    checkPilotTurns(catalog);
    checkPilotLaneChange(catalog);
    checkMoveOff(catalog);
    checkMerge(catalog);
    checkSideStreetAhead(catalog);
    checkPieceJoint(catalog);
    checkLaneRecount(catalog);
    checkLaneEnds(catalog);
    checkSegmentedPreview(catalog);
    checkTurnSpanOrder(catalog);
    checkSharpLeftPlan(catalog);
    checkUturnLinkPlan();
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
    checkNoStoppingPlaces();
    checkCrosswalkPlaces();
    checkNoParkingPlaces();
    checkSectionRules(catalog);
    checkParkingPatrolTimes();
    checkParkedCar(catalog);
    checkRuleTimes();
    checkSectionSides();
    checkTimedSections(catalog);
    checkNoCrossing(catalog);
    checkHornRequired(catalog);
    checkPilotHorn(catalog);
    checkOvertakeBan(catalog);
    checkCentreLine(catalog);
    checkCentreLineAsymmetric(catalog);
    checkCentreLineSettles(catalog);
    checkOvertakeMemory();
    checkPilotFollows(catalog);
    checkLanePlan();
    checkLanePlanWall();
    checkLaneBlockedReplan(catalog);
    checkLaneFallbackReplan(catalog);
    checkLaneFallbackStart();
    checkLaneJointReplan(catalog);
    checkLaneCarriedAcrossJoints(catalog);
    checkLaneBesideDivider(catalog);
    checkLaneBetweenStretches(catalog);
    checkLanePastNearJunction(catalog);
    checkLaneUndoneLeft();
    checkArrivalKeepsLane(catalog);
    checkLaneUse(catalog);
    checkLaneUsePlanTurns(catalog);
    checkPilotLanePlan(catalog);
    checkPilotKeepsBehind(catalog);
    checkDividedCarriageways(catalog);
    checkBusLane(catalog);
    checkBusPriority(catalog);
    checkBusPriorityMoveOut();
    checkBusLanePlan();
    checkPilotBusLane(catalog);
    checkPilotBusLaneYellow(catalog);
    checkPilotBusLaneJoints(catalog);
    checkPilotBusLaneFollow(catalog);
    checkBusLaneEdges(catalog);
}
