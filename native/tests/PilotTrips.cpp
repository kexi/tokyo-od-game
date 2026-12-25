#include "Checks.hpp"
#include "Game.hpp"
#include "Tiles.hpp"
#include <algorithm>
#include <cmath>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <random>

using namespace tokyo;

namespace {
constexpr float dt = 1.f / Game::frequency;
constexpr float tripSeconds = 500;
// The trips start and end on the streets of the loaded city, between 300 m and 1.2 km apart.
constexpr float cityReach = 1000, shortestTrip = 300, longestTrip = 1200;

// Where a booking stood on the road under the car: the piece, how far along, and what lies at the
// end it was heading for (a junction, or the next piece of the same street and its lanes).
Json roadAt(const Graph& graph, const Game& game) {
    const auto& car = game.driver.car;
    const auto m = graph.locate(car.p, lawLocateM, game.direction(), car.height, false, game.driver.layer);
    if (!m)
        return nullptr;
    const auto& road = graph.roads[m.step.edge];
    const int ahead = dot(game.direction(), road.direction(m.step.sign)) >= 0 ? m.step.sign : -m.step.sign;
    const auto& end = graph.nodes[road.endNode(ahead)];
    const float toEnd = ahead == m.step.sign ? road.length() - m.along : m.along;
    Json row = {{"edge", m.step.edge},
                {"lengthM", road.length()},
                {"toEndM", toEnd},
                {"lanes", road.lanes(m.step.sign)},
                {"widthM", road.width},
                {"sideM", m.side},
                {"endJunction", end.junction()}};
    for (const auto out : end.out) {
        const bool onward = out.edge != m.step.edge && !end.junction();
        if (!onward)
            continue;
        const auto& next = graph.roads[out.edge];
        row["nextLanes"] = next.lanes(out.sign);
        row["nextWidthM"] = next.width;
    }
    return row;
}

// How much of a street rule's time (StreetLaw) the autopilot may hold its condition on any trip.
constexpr float heldShare = .75f;
float heldTime(const string& id) {
    if (id == "speed")
        return law::speedHeldMs / 1000;
    if (id == "noEntry")
        return law::onewayHeldMs / 1000;
    if (id == "closedRoad")
        return law::closedRoadHeldMs / 1000;
    if (id == "keepLeft")
        return law::keepLeftHeldS;
    if (id == "laneUse")
        return law::laneUseHeldMs / 1000;
    if (id == "busLane")
        return law::busLaneHeldMs / 1000;
    return law::slowHeldMs / 1000;
}

// The weathers each trip is driven in (Preferences::weather): clear, and the rain that grips least and
// carries the car widest out of a turn.
struct Weather {
    int setting;
    const char* name;
};
constexpr Weather weathers[] = {{0, "clear"}, {2, "rain"}};

// What the car touched (Game::touches), with the speed it came at. A touch under law::accidentKmh is
// neither told nor booked: it only stops the car and switches the autopilot off.
struct Contact {
    const char* what;
    float speedKmh;
    bool told;
    Point p;
};

struct Outcome {
    vector<Contact> contacts;
    bool started = false, arrived = false;
    float seconds = 0;
    Json bookings = Json::array();
    // The longest each street rule's condition held (Game::streetHolds), and where.
    std::map<string, float> longest;
    std::map<string, Point> longestAt;
    // The furthest the car went at a stretch in the right lane as 通行帯違反 judges it but for the speed
    // (LaneUseLaw::inRightLane), and where it was then.
    float rightLaneM = 0;
    Point rightLaneAt;
    // The same along the route first planned, read metre by metre as its lanes lie
    // (Game::laneUseRightLaneAt), and where. Why not as driven alone: the autopilot gave 209 and 235 from the
    // sixth departure up short of the 63 m of the two-way avenue's right lane their lanes hold before the
    // yellow lines of edge 12659, which 257 from there drove (the b9 review after 28c84982).
    float plannedRightLaneM = 0;
    Point plannedRightLaneAt;
    // Along that route too, the furthest Route::rightHeld keeps 通行帯違反 off a right lane it would take
    // otherwise, each where the next turn does not get ready to the right ([0]) and where it does ([1]),
    // and where; with the most any such hold can come to on the route (rightHeldBound).
    float rightHeldM[2] = {0, 0};
    Point rightHeldAt[2];
    float rightHeldBoundM = 0;
    // Whether the route runs on a 徐行 road at all.
    bool slowRoad = false;
    // The route first planned: no way round a turn its lanes cannot reach (Route::laneBlocked), and planned
    // in the leftmost lanes before a wall (Route::leftmostEnd).
    bool laneBlocked = false, laneFallback = false;
};

// The most Route::rightHeld can hold the right lane in one run along `route`: the room the widest move across
// a stretch of yellow lane lines on it takes (LanePlan's needWidest, the most the room before one comes to)
// and TURN_ROOM (the hold past one runs only where the room to the next turn is under its own need, so
// under need + TURN_ROOM). Why not the held road's own lanes: the room before a stretch is the stretch's,
// and reaches back onto a narrower two-way road (69 m on a road of two lanes each way before a six-lane
// avenue, 168 from the seventh departure).
float rightHeldBound(const Graph& graph, const Route& route) {
    float widest = 0;
    for (const auto step : route.steps) {
        const bool onGraph = step.edge >= 0 && size_t(step.edge) < graph.roads.size();
        if (!onGraph)
            continue;
        const auto& road = graph.roads[size_t(step.edge)];
        const int lanes = road.lanes(step.sign);
        const bool isStretch = road.noChange && lanes >= 2;
        if (isStretch)
            widest = std::max(widest, float(lanes - 1) * road.laneWidth(step.sign) / law::laneSlope);
    }
    return widest + law::banLeadM + law::turnRoomM;
}
// Whether the route's next turn past `s` that is not straight on gets ready to the right.
bool nextTurnRight(const Route& route, float s) {
    for (const auto& turn : route.turns) {
        const bool beyond = turn.turn != Turn::Straight && turn.at > s;
        if (beyond)
            return preparesRight(turn.turn);
    }
    return false;
}

void depart(Game& game, Point start, Point dir, Point goal, int weather, std::optional<float> hour) {
    game.prefs.weather = weather;
    game.prefs.clock = hour;
    game.prefs.traffic = false;
    game.prefs.rules = true;
    game.prefs.muted = true;
    game.prefs.speech = false;
    game.traffic = {};
    game.reset(start, dir);
    game.setScreen(Screen::Road);
    game.driver.belt = true;
    game.guideTo({goal, "終点", "point", ""});
    game.action(Action::Pilot);
}
bool planned(const Game& game) {
    return game.automatic && !game.guide.route.empty();
}
// Whether the trip counts as one, without driving it.
bool starts(const Catalog& catalog, const City& city, Point start, Point dir, Point goal,
            std::optional<float> hour) {
    Game game(catalog, city);
    depart(game, start, dir, goal, weathers[0].setting, hour);
    return planned(game);
}

Outcome drive(const Catalog& catalog, const City& city, Point start, Point dir, Point goal, int weather,
              std::optional<float> hour) {
    Outcome result;
    Game game(catalog, city);
    depart(game, start, dir, goal, weather, hour);
    if (!planned(game))
        return result;
    result.started = true;
    result.laneBlocked = game.guide.route.laneBlocked;
    result.laneFallback = bool(game.guide.route.leftmostEnd);
    const auto& source = game.guide.route.source;
    result.slowRoad = std::any_of(source.begin(), source.end(), [&](Step step) {
        return step.edge >= 0 && size_t(step.edge) < city.graph.roads.size() &&
               city.graph.roads[step.edge].inForce(rules::slowCode, game.ruleClock());
    });
    const auto& route = game.guide.route;
    // The route as the check would read it without the plan's holds.
    Route unheld = route;
    unheld.rightHeld.clear();
    const bool isHeld = !route.rightHeld.empty();
    result.rightHeldBoundM = rightHeldBound(city.graph, route);
    const int metres = int(route.length());
    int run = 0, heldRun = 0;
    for (int metre = 0; metre < metres; ++metre) {
        const float s = float(metre);
        const bool isRight = game.laneUseRightLaneAt(s);
        run = isRight ? run + 1 : 0;
        const bool isExempt = isHeld && !isRight && game.laneUseRightLaneAt(s, &unheld);
        heldRun = isExempt ? heldRun + 1 : 0;
        const int way = nextTurnRight(route, s) ? 1 : 0;
        const bool isFurtherHeld = float(heldRun) > result.rightHeldM[way];
        if (isFurtherHeld) {
            result.rightHeldM[way] = float(heldRun);
            result.rightHeldAt[way] = route.sample(s);
        }
        const bool isFurther = float(run) > result.plannedRightLaneM;
        if (!isFurther)
            continue;
        result.plannedRightLaneM = float(run);
        result.plannedRightLaneAt = route.sample(s);
    }
    size_t seen = 0;
    float rightLaneM = 0;
    for (int tick = 0; tick < int(tripSeconds * Game::frequency) && game.automatic; ++tick) {
        const auto before = game.touches();
        const float speedKmh = game.driver.groundSpeed() * 3.6f;
        game.update(dt);
        const auto& after = game.touches();
        const auto touch = [&](const char* what, Game::Touch was, Game::Touch now) {
            const bool touched = now.at != was.at;
            if (touched)
                result.contacts.push_back({what, speedKmh, now.told != was.told, game.driver.car.p});
        };
        touch("wall", before.wall, after.wall);
        touch("post", before.post, after.post);
        touch("ground", before.ground, after.ground);
        const auto holds = game.streetHolds();
        const std::pair<const char*, float> held[] = {
            {"speed", holds.speed},         {"noEntry", holds.noEntry}, {"closedRoad", holds.closedRoad},
            {"keepLeft", holds.keepLeft},   {"slow", holds.slow},       {"laneUse", game.laneUseHeld()},
            {"busLane", game.busLaneHeld()}};
        rightLaneM = game.laneUseRightLane() ? rightLaneM + game.driver.groundSpeed() * dt : 0;
        const bool isFurther = rightLaneM > result.rightLaneM;
        if (isFurther) {
            result.rightLaneM = rightLaneM;
            result.rightLaneAt = game.driver.car.p;
        }
        for (const auto& [id, s] : held) {
            const bool longer = s > 0 && s > result.longest[id];
            if (!longer)
                continue;
            result.longest[id] = s;
            result.longestAt[id] = game.driver.car.p;
        }
        for (; seen < game.tickets.size(); ++seen) {
            const auto& ticket = game.tickets[seen];
            Json row = {{"law", lawKey(ticket.kind)},      {"kind", ticket.name},
                        {"detail", ticket.detail},         {"at", ticket.seconds},
                        {"x", game.driver.car.p.x},        {"z", game.driver.car.p.z},
                        {"pilotSignal", game.pilotSignal}, {"road", roadAt(city.graph, game)}};
            if (ticket.signal) {
                const auto& s = *ticket.signal;
                const auto value = [](const auto& v) { return v ? Json(*v) : Json(nullptr); };
                row["signal"] = {{"turnDegrees", value(s.turnDegrees)}, {"laneFrom", value(s.laneFrom)},
                                 {"laneTo", value(s.laneTo)},           {"leftAgoS", value(s.leftAgoS)},
                                 {"rightAgoS", value(s.rightAgoS)},     {"edge", s.edge}};
            }
            result.bookings.push_back(std::move(row));
        }
    }
    result.seconds = game.seconds;
    result.arrived = game.record.trips == 1;
    return result;
}

// Trips placed by hand on the recorded streets, driven with the random ones from their departure, each with
// what it must come to. From 秋葉原駅, a one-way street of five lanes goes on past its yellow lines as a
// street of one in line with its lane 2 (edge 5455 into 5473), and a right turn off edge 5070 is planned
// again onto a street that narrows from five lanes to two the same way: set off in the kerb lane 35 m or so
// before the lines' end, the route crossed the lines at the joint, booked as 進路変更禁止, until such a joint
// was planned round as one the lanes cannot reach (LanePlan::blocked). Set off 10 m further back, the route
// moves to lane 1, which lies over the kerb lane of the two of edge 5468, and went on into their lane 1 by
// its number, across the line (the b9 review's 7th round; both goals). From 銀座四丁目, the kerb lanes of two
// yellow-lined pieces of one avenue lie 3.25 m apart (edge 3710 into 3709), and the kerb lane held by its
// number crossed the line at the joint. From 東京駅・丸の内, set off in the kerb lane inside yellow lines
// that run up to a right turn off edge 5756 (four lanes), there is no way round the car can drive (the 1,724
// m detour meets a building in the kerb lane of edge 6744 in both its planned and its leftmost lanes, and
// goes past the streets loaded here): the route keeps the turn (Route::laneBlocked), its curve set off where
// the lines end (Graph::trace), and was booked once for 進路変更禁止 in that curve before it was (the b9
// review's 8th round). From 秋葉原駅 too (168 of 161 to 240 there), the lanes move into the right lane of a
// two-way street of two lanes each way (edges 5607 to 5647) 148 m before the yellow lines of the one-way
// avenue of six lanes after it, for the turn to the right past them: 69.5 m in that lane further than
// RIGHT_TURN_PREP_M from the turn, booked as 通行帯違反 when driven at 10 to 12.5 km/h through a green light,
// until the check took the lanes' hold there as 右折の準備 (Route::rightHeld; the b9 review after ec459b10).
// From 西新宿・都庁前 (the 257th random trip there), a two-way avenue of four lanes each way goes on along
// its axis as a one-way one of four with yellow lines (edges 12667 to 12671 into 12659), whose lane 1, the
// one wanted at the lines' end, lies over the avenue's rightmost lane: the lanes held that lane 64.7 m with a
// left turn ahead, and were booked when driven at 10.3 km/h, until the check took every hold of the right
// lane off a yellow line as none (Route::rightHeld; the b9 review after 28c84982). From 銀座四丁目 at 7:46 on
// a Monday (the 137th random trip there), the route turns left 26 m past where a 優先通行帯 in force on a
// piece 25 m wide (edge 4324) goes on as one 18 m wide whose kerb lane starts over its lane 1: the move back
// into the kerb lanes for 左折の準備 crossed the wide piece's line and back at the joint, booked as
// 進路変更の 合図なし with the left indicator on, until that move was carried by where the lanes lie (b10's
// fourth review). The edge numbers and widths are those of the native streets (--no-web-roads), where the
// trip was found: on the web's streets, the default since #475, the pieces before that turn are all of one
// width and the trip meets no such joint, so there checkPilotBusLaneJoints's built road holds the fix.
// Why not drive this trip on the native streets: the web's streets are switched once per program, before
// the first Stream (WebRoads.hpp), and a City of the other kind beside them is not something it builds.
struct FixedTrip {
    const char* name;
    const char* start;
    double lat, lon, bearing, goalLat, goalLon;
    bool laneBlocked;
    // The 進路変更禁止 bookings it comes to; none for anything else.
    int laneChanges;
    // The hour (a Monday's) its rules and clock are read at, whatever hour the run is at; none: the run's.
    std::optional<float> hour = std::nullopt;
};
// 7:46, within the 7:00–9:30 rows of the 優先通行帯 at 築地六丁目.
constexpr float rushHourAt = 7 + 46.f / 60;
constexpr FixedTrip fixedTrips[] = {
    {"akihabara-5455", "秋葉原駅", 35.69493780267928, 139.77749833502816, 72.14, 35.69514105515191,
     139.77874542301072, false, 0},
    {"akihabara-5070", "秋葉原駅", 35.69523479466855, 139.77600218717336, 343.87, 35.6956123658712,
     139.77661798669772, false, 0},
    {"akihabara-5468", "秋葉原駅", 35.694910747093815, 139.77739311019508, 72.26246750405147,
     35.69544389066352, 139.77881841086187, false, 0},
    {"akihabara-5468-near", "秋葉原駅", 35.694910747093815, 139.77739311019508, 72.26246750405147,
     35.695140535825495, 139.77874241665322, false, 0},
    {"ginza-3709", "銀座四丁目", 35.666531266592045, 139.76040639231596, 211.98014780729363,
     35.66524467943055, 139.75938902761914, false, 0},
    {"marunouchi-5756", "東京駅・丸の内", 35.6769643745606, 139.75617461848063, 206.74, 35.676912547545655,
     139.7552672996924, true, 0},
    {"akihabara-5647", "秋葉原駅", 35.697203555574404, 139.77890620601147, 2.185027148044128,
     35.6939454821437, 139.78057826070844, false, 0},
    {"nishishinjuku-12667", "西新宿・都庁前", 35.682216422771845, 139.68895934470984, 324.6509210350673,
     35.68955487444871, 139.69642352328881, false, 0},
    {"tsukiji-4324", "銀座四丁目", 35.667576627737965, 139.76723695137085, 226.38, 35.66660604409324,
     139.77506272536144, false, 0, rushHourAt},
};
} // namespace

// The autopilot over random trips on the recorded streets of every departure (no other traffic, the
// city loaded once), each driven in clear weather and in rain: what it books against itself for 合図
// (第53条), 進路変更禁止, 信号無視, 一時不停止, 安全運転義務違反 (a wall or a pole struck) and
// the street rules must be none, and no street rule's condition may come near its time. Why random trips:
// the bundled scripts drive a few fixed routes, and the bookings this check found (a lane line crossed for
// under a metre at a seam, a side street met just before a junction, a sharp left, a jog run wide in rain)
// lay on none of them. The seeds are fixed, so a run is repeatable, and it speaks for its own trips only:
// a build with none booked over the first 400 (40 each departure) struck walls and poles on eight of the 2800
// after those. A change tuned on some trips is tried on later ones (`firstTrip`;
// knowledge/mac-accident-law.md). slowRoadTrips counts the trips whose route runs on a 徐行 road: on the
// saved surveys none does, so 徐行 is held to its rule here only by checkPilotSlowsAhead's built road.
void checkPilotTrips(const Catalog& catalog, const fs::path& tiles, int tripsPerStart, int firstTrip,
                     std::optional<float> hour, const fs::path& tripsFile) {
    Stream stream(catalog, tiles, true);
    struct Listed {
        size_t start;
        Point p, dir, goal;
    };
    vector<Listed> given;
    const bool keepsList = !tripsFile.empty(), isGiven = keepsList && fs::exists(tripsFile);
    if (isGiven) {
        std::ifstream file(tripsFile);
        for (const auto& row : Json::parse(file)) {
            const auto at = [&](const char* name) { return Point{row.at(name).at(0), row.at(name).at(1)}; };
            given.push_back({row.at("start"), at("from"), at("dir"), at("goal")});
        }
    }
    Json list = Json::array();
    // Per weather: the counts, the street rules booked once held (StreetLaw) each on its own, and the
    // longest each one's condition held over every trip, with where.
    struct Tally {
        // Every touch by what was touched, those never told apart, and the fastest.
        std::map<string, int> touches{{"wall", 0}, {"post", 0}, {"ground", 0}};
        int untold = 0;
        float fastestKmh = 0;
        int arrivals = 0, omissions = 0, laneChanges = 0, others = 0;
        std::map<string, int> street{{"speed", 0},    {"noEntry", 0}, {"closedRoad", 0},
                                     {"keepLeft", 0}, {"slow", 0},    {"laneUse", 0}};
        std::map<string, Json> longest;
        // The furthest Outcome::rightLaneM and plannedRightLaneM over every trip, with where and the trip for
        // out/drive --script.
        Json rightLane = {{"metres", 0}}, plannedRightLane = {{"metres", 0}};
        // The furthest Outcome::rightHeldM over every trip, before a turn not to the right and before one to
        // the right, each with that trip's bound; and the trips whose hold went past their bound.
        Json rightHeld = {{"notRight", {{"metres", 0}}}, {"toRight", {{"metres", 0}}}};
        int rightHeldOver = 0;
    };
    // The random trips' tallies, and the fixed trips' apart: each fixed trip is held to its own outcome.
    std::map<string, Tally> tallies, fixedTallies;
    int trips = 0, missing = 0, slowRoadTrips = 0, fixedRuns = 0;
    // The trip for out/drive --script: its warp and route ops.
    const auto script = [](Point p, Point dir, Point goal) {
        const auto a = unproject(p), b = unproject(goal);
        const double bearing = std::fmod(540. - yawOf(dir) / rad, 360.);
        return std::pair{Json{{"op", "warp"}, {"lat", a.lat}, {"lon", a.lon}, {"bearing", bearing}},
                         Json{{"op", "route"}, {"lat", b.lat}, {"lon", b.lon}}};
    };
    // Adds a trip driven in `weather` to `tally`, and prints where it touched or was booked.
    const auto record = [&](Tally& tally, size_t si, const Json& trip, const auto& weather,
                            const Outcome& run, Point p, Point dir, Point goal) {
        tally.arrivals += run.arrived;
        const auto further = [&](Json& furthest, float metres, Point at) {
            const bool isFurther = metres > float(furthest.at("metres"));
            if (!isFurther)
                return;
            const auto [warp, route] = script(p, dir, goal);
            furthest = {{"metres", metres}, {"start", si},  {"trip", trip},  {"x", at.x},
                        {"z", at.z},        {"warp", warp}, {"route", route}};
        };
        further(tally.rightLane, run.rightLaneM, run.rightLaneAt);
        further(tally.plannedRightLane, run.plannedRightLaneM, run.plannedRightLaneAt);
        for (int way = 0; way < 2; ++way) {
            auto& furthest = tally.rightHeld[way ? "toRight" : "notRight"];
            const bool isFurther = run.rightHeldM[way] > float(furthest.at("metres"));
            further(furthest, run.rightHeldM[way], run.rightHeldAt[way]);
            if (isFurther)
                furthest["boundM"] = run.rightHeldBoundM;
            tally.rightHeldOver += run.rightHeldM[way] > run.rightHeldBoundM;
        }
        for (const auto& [id, s] : run.longest) {
            const bool held = run.longestAt.contains(id);
            const bool longer =
                held && (!tally.longest.contains(id) || s > float(tally.longest[id].at("seconds")));
            if (!longer)
                continue;
            const auto at = run.longestAt.at(id);
            tally.longest[id] = {{"seconds", s}, {"start", si}, {"trip", trip}, {"x", at.x}, {"z", at.z}};
        }
        for (const auto& contact : run.contacts) {
            ++tally.touches[contact.what];
            tally.untold += !contact.told;
            tally.fastestKmh = std::max(tally.fastestKmh, contact.speedKmh);
            std::cout << Json{{"event", "pilot_trip_touched"},
                              {"start", si},
                              {"trip", trip},
                              {"weather", weather.name},
                              {"what", contact.what},
                              {"speedKmh", contact.speedKmh},
                              {"told", contact.told},
                              {"x", contact.p.x},
                              {"z", contact.p.z}}
                             .dump()
                      << '\n';
        }
        for (const auto& booking : run.bookings) {
            const string id = booking.at("law");
            tally.omissions += id == "signalOmission";
            tally.laneChanges += id == "laneChange";
            const bool streetRule = tally.street.contains(id);
            if (streetRule)
                ++tally.street[id];
            tally.others += id != "signalOmission" && id != "laneChange" && !streetRule;
        }
        if (run.bookings.empty())
            return;
        // The same trip for out/drive --script, with the other traffic of the game.
        const auto [warp, route] = script(p, dir, goal);
        std::cout << Json{{"event", "pilot_trip_booked"},
                          {"start", si},
                          {"trip", trip},
                          {"weather", weather.name},
                          {"from", {p.x, p.z}},
                          {"dir", {dir.x, dir.z}},
                          {"goal", {goal.x, goal.z}},
                          {"arrived", run.arrived},
                          {"seconds", run.seconds},
                          {"warp", warp},
                          {"route", route},
                          {"bookings", run.bookings}}
                         .dump()
                  << '\n';
    };
    for (size_t si = 0; si < catalog.starts.size(); ++si) {
        const auto& place = catalog.starts[si];
        Survey data = stream.load(place.p);
        if (!data.online()) {
            ++missing;
            std::cout << Json{{"event", "pilot_trips_missing"}, {"start", si}, {"name", place.name}}.dump()
                      << '\n';
            continue;
        }
        // The rules of `hour` (prefs.clock and the city's rulesAt alike), 13:00 when none is given.
        const auto minutesOf = [](std::optional<float> at) { return at ? int(std::lround(*at * 60)) : 780; };
        const int minutes = minutesOf(hour);
        const City city(catalog, place.p, std::move(data), minutes, 1);
        const auto& graph = city.graph;
        vector<int> usable;
        for (size_t i = 0; i < graph.roads.size(); ++i) {
            const auto& r = graph.roads[i];
            const bool street = r.layer() == 0 && !r.closed() && r.length() > 4 && r.width >= 4;
            if (street && distance(mix(r.a, r.b, .5f), city.center) < cityReach)
                usable.push_back(int(i));
        }
        std::mt19937 pick(99 + unsigned(si));
        vector<Listed> own;
        for (const auto& trip : given)
            if (trip.start == si)
                own.push_back(trip);
        int done = 0;
        const int tries = isGiven ? int(own.size()) : tripsPerStart * 6;
        for (int k = 0; k < tries && (isGiven || (done < tripsPerStart && !usable.empty())); ++k) {
            Point p, dir, goal;
            if (isGiven) {
                p = own[size_t(k)].p;
                dir = own[size_t(k)].dir;
                goal = own[size_t(k)].goal;
            } else {
                const auto& from = graph.roads[usable[pick() % usable.size()]];
                const auto& to = graph.roads[usable[pick() % usable.size()]];
                const int sign = from.forward ? 1 : -1;
                p = from.lanePoint(sign, from.length() * .5f);
                dir = from.direction(sign);
                goal = mix(to.a, to.b, .5f);
            }
            const float gap = distance(p, goal);
            const bool fits = gap >= shortestTrip && gap <= longestTrip;
            if (!fits)
                continue;
            const bool before = !isGiven && done + 1 < firstTrip;
            if (before) {
                done += starts(catalog, city, p, dir, goal, hour);
                continue;
            }
            bool counted = false;
            for (const auto& weather : weathers) {
                const auto run = drive(catalog, city, p, dir, goal, weather.setting, hour);
                if (keepsList)
                    std::cout << Json{{"event", "pilot_trip_result"},
                                      {"start", si},
                                      {"index", isGiven ? k : done + int(!counted) - 1},
                                      {"weather", weather.name},
                                      {"started", run.started},
                                      {"arrived", run.arrived},
                                      {"seconds", run.seconds},
                                      {"contacts", run.contacts.size()},
                                      {"bookings", run.bookings.size()}}
                                     .dump()
                              << '\n';
                if (!run.started)
                    break;
                if (!counted) {
                    counted = true;
                    if (keepsList && !isGiven)
                        list.push_back({{"start", si},
                                        {"from", {p.x, p.z}},
                                        {"dir", {dir.x, dir.z}},
                                        {"goal", {goal.x, goal.z}}});
                    ++done;
                    ++trips;
                    slowRoadTrips += run.slowRoad;
                }
                record(tallies[weather.name], si, done, weather, run, p, dir, goal);
                // Each random trip's outcome, so two builds' runs can be compared trip by trip.
                std::cout << Json{{"event", "pilot_trip_driven"},
                                  {"start", si},
                                  {"trip", done},
                                  {"weather", weather.name},
                                  {"arrived", run.arrived},
                                  {"seconds", run.seconds},
                                  {"laneBlocked", run.laneBlocked},
                                  {"rightLaneM", run.rightLaneM},
                                  {"plannedRightLaneM", run.plannedRightLaneM},
                                  {"rightHeldM", {run.rightHeldM[0], run.rightHeldM[1]}},
                                  {"bookings", run.bookings.size()}}
                                 .dump()
                          << '\n';
            }
        }
        for (const auto& fixed : fixedTrips) {
            const bool here = place.name == fixed.start;
            if (!here)
                continue;
            const Point p = project(fixed.lon, fixed.lat), goal = project(fixed.goalLon, fixed.goalLat);
            const Point dir = heading(float((180. - fixed.bearing) * rad));
            // A trip of its own hour is driven on the departure's streets built for that hour. Why not skip
            // it at other hours: its rows hold at that hour alone, and the run at 13:00 is the one every
            // change is checked with.
            const auto tripHour = fixed.hour ? fixed.hour : hour;
            const bool isOwnHour = minutesOf(tripHour) != minutes;
            std::unique_ptr<City> ownCity;
            if (isOwnHour)
                ownCity =
                    std::make_unique<City>(catalog, place.p, stream.load(place.p), minutesOf(tripHour), 1);
            const City& tripCity = ownCity ? *ownCity : city;
            for (const auto& weather : weathers) {
                const auto run = drive(catalog, tripCity, p, dir, goal, weather.setting, tripHour);
                const string trip = string("the fixed trip ") + fixed.name;
                require(run.started, (trip + " is planned").c_str());
                ++fixedRuns;
                auto& tally = fixedTallies[weather.name];
                const Tally before = tally;
                record(tally, si, fixed.name, weather, run, p, dir, goal);
                std::cout << Json{{"event", "pilot_fixed_trip"},      {"name", fixed.name},
                                  {"weather", weather.name},          {"arrived", run.arrived},
                                  {"seconds", run.seconds},           {"laneBlocked", run.laneBlocked},
                                  {"laneFallback", run.laneFallback}, {"bookings", run.bookings.size()}}
                                 .dump()
                          << '\n';
                require(run.laneBlocked == fixed.laneBlocked,
                        (trip + (fixed.laneBlocked ? " keeps the move its lanes cannot reach (no way round)"
                                                   : " is planned with no move its lanes cannot reach"))
                            .c_str());
                require(run.arrived, (trip + " arrives").c_str());
                const bool isExpected = tally.laneChanges - before.laneChanges == fixed.laneChanges &&
                                        tally.omissions == before.omissions &&
                                        tally.others == before.others && tally.street == before.street;
                require(isExpected, (trip + " is booked for its expected 進路変更禁止 only").c_str());
            }
        }
        std::cout << Json{{"event", "pilot_trips_start"},
                          {"start", si},
                          {"name", place.name},
                          {"trips", done}}
                         .dump()
                  << '\n';
    }
    Json summary = {{"event", "pilot_trips"},
                    {"trips", trips},
                    {"slowRoadTrips", slowRoadTrips},
                    {"fixedTripRuns", fixedRuns},
                    {"hour", hour ? Json(*hour) : Json(nullptr)},
                    {"missingStarts", missing}};
    for (const auto& weather : weathers) {
        const auto& tally = tallies[weather.name];
        summary[weather.name] = {{"arrivals", tally.arrivals},
                                 {"signalOmission", tally.omissions},
                                 {"laneChange", tally.laneChanges},
                                 {"otherBookings", tally.others},
                                 {"streetBookings", tally.street},
                                 {"longestHeldS", tally.longest},
                                 {"furthestRightLaneM", tally.rightLane},
                                 {"furthestPlannedRightLaneM", tally.plannedRightLane},
                                 {"furthestRightHeldM", tally.rightHeld},
                                 {"rightHeldOverBound", tally.rightHeldOver},
                                 {"touches", tally.touches},
                                 {"touchesUntold", tally.untold},
                                 {"fastestTouchKmh", tally.fastestKmh}};
        const auto& fixed = fixedTallies[weather.name];
        summary["fixed"][weather.name] = {{"arrivals", fixed.arrivals},
                                          {"laneChange", fixed.laneChanges},
                                          {"furthestRightLaneM", fixed.rightLane},
                                          {"furthestPlannedRightLaneM", fixed.plannedRightLane},
                                          {"furthestRightHeldM", fixed.rightHeld},
                                          {"rightHeldOverBound", fixed.rightHeldOver}};
    }
    std::cout << summary.dump() << '\n';
    if (keepsList && !isGiven)
        std::ofstream(tripsFile) << list.dump() << '\n';
    require(missing == 0 && trips > 0, "every departure's recorded streets are loaded");
    require(fixedRuns == int(std::size(fixedTrips) * std::size(weathers)),
            "every fixed trip is driven from its departure, in clear weather and rain");
    // The touches too slight to book (Game::touches) are reported, not required to be none: over the first
    // 480 trips four remain, all at one wall in 千葉 where a car waiting on its route turns into it at
    // 0.1 km/h (knowledge/mac-accident-law.md).
    for (const auto& weather : weathers) {
        const auto& tally = tallies[weather.name];
        require(tally.omissions == 0,
                "the autopilot gives every 合図 the check asks of it, in clear weather and rain");
        require(tally.laneChanges == 0,
                "the autopilot is not booked for 進路変更禁止, in clear weather and rain");
        // Every stop line the check has it cross is one its route planned for: a light or a 止まれ on a
        // turn's curve, or at the edge of its lane, was passed unseen (Guidance::install), 9 times in
        // these trips before.
        require(tally.others == 0,
                "the autopilot is not booked at a light, a 止まれ, for striking a wall or a "
                "pole or for anything else, in clear weather and rain");
        // Its route runs on open streets the right way at their speed, so none of the street rules books
        // it: a booking here is the rules reading the car on a road it is not on (有楽町一丁目's closed
        // one-way pieces inside a wide junction, a fork beside a right turn), or the car truly off its
        // side (a jog across 靖国通り drawn as a curve tighter than the car turns, run 6 m wide in rain).
        for (const auto& [id, count] : tally.street)
            require(count == 0, ("the autopilot is not booked for the street rule " + id).c_str());
        // Nor does it come near: each condition holds for under heldShare of its time. Why not the
        // bookings alone: the jog across 靖国通り (checkJogAcrossAvenue) held 右側通行 for 1.82 s of 2.0 s in
        // clear weather, unbooked, and 2.02 s in rain.
        for (const Tally* held : {&tally, static_cast<const Tally*>(&fixedTallies[weather.name])})
            for (const auto& [id, row] : held->longest) {
                const float seconds = row.at("seconds");
                require(seconds < heldShare * heldTime(id),
                        ("the autopilot holds the street rule " + id + " for under 3/4 of its time").c_str());
            }
        // Nor goes in the right lane that 通行帯違反 judges for 3/4 of the way a car just over
        // LANE_USE_MIN_KMH covers in LANE_USE_HELD_MS, whatever its speed and stops. Why not the time alone:
        // the autopilot cruises faster, and a red light starts the time again, so 69.3 m held on
        // check-mac-trips 168 from the seventh departure read 4.89 s, and was booked when driven at 10
        // to 12.5 km/h through a green.
        const float bookedM = law::laneUseMinKmh / 3.6f * law::laneUseHeldMs / 1000;
        for (const Tally* held : {&tally, static_cast<const Tally*>(&fixedTallies[weather.name])}) {
            require(
                float(held->rightLane.at("metres")) < heldShare * bookedM,
                "the autopilot goes in the right lane 通行帯違反 judges for under 3/4 of the way it takes to "
                "be booked");
            require(float(held->plannedRightLane.at("metres")) < heldShare * bookedM,
                    "and so do the lanes of each route as first planned, where the autopilot gives it up "
                    "short of the end too");
            // Where the plan's hold keeps the check off the right lane (Route::rightHeld), no run of it goes
            // past the room the widest move across the route's yellow lines takes and TURN_ROOM, whichever
            // way the next turn goes: a hold kept on to the next turn however far (this build's `lands`)
            // went 1,019 m unjudged on the b9 review's built road.
            require(held->rightHeldOver == 0,
                    "the lanes of each route as first planned hold the right lane off 通行帯違反 no further "
                    "than the widest move across its yellow lines and TURN_ROOM");
        }
    }
}
