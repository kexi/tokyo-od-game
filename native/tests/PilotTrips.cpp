#include "Checks.hpp"
#include "Game.hpp"
#include "Tiles.hpp"
#include <algorithm>
#include <iostream>
#include <map>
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
    int laneChangesWaived = 0;
    Json bookings = Json::array();
    // The longest each street rule's condition held (Game::streetHolds), and where.
    std::map<string, float> longest;
    std::map<string, Point> longestAt;
    // Whether the route runs on a 徐行 road at all.
    bool slowRoad = false;
};

void depart(Game& game, Point start, Point dir, Point goal, int weather) {
    game.prefs.weather = weather;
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
bool starts(const Catalog& catalog, const City& city, Point start, Point dir, Point goal) {
    Game game(catalog, city);
    depart(game, start, dir, goal, weathers[0].setting);
    return planned(game);
}

Outcome drive(const Catalog& catalog, const City& city, Point start, Point dir, Point goal, int weather) {
    Outcome result;
    Game game(catalog, city);
    depart(game, start, dir, goal, weather);
    if (!planned(game))
        return result;
    result.started = true;
    const auto& source = game.guide.route.source;
    result.slowRoad = std::any_of(source.begin(), source.end(), [&](Step step) {
        return step.edge >= 0 && size_t(step.edge) < city.graph.roads.size() &&
               city.graph.roads[step.edge].inForce(rules::slowCode, game.ruleClock());
    });
    size_t seen = 0;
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
        const std::pair<const char*, float> held[] = {{"speed", holds.speed},
                                                      {"noEntry", holds.noEntry},
                                                      {"closedRoad", holds.closedRoad},
                                                      {"keepLeft", holds.keepLeft},
                                                      {"slow", holds.slow}};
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
    result.laneChangesWaived = game.laneChangesWaived;
    return result;
}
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
                     const fs::path& tripsFile) {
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
        int arrivals = 0, omissions = 0, laneChanges = 0, waived = 0, others = 0;
        std::map<string, int> street{
            {"speed", 0}, {"noEntry", 0}, {"closedRoad", 0}, {"keepLeft", 0}, {"slow", 0}};
        std::map<string, Json> longest;
    };
    std::map<string, Tally> tallies;
    int trips = 0, missing = 0, slowRoadTrips = 0;
    for (size_t si = 0; si < catalog.starts.size(); ++si) {
        const auto& place = catalog.starts[si];
        Survey data = stream.load(place.p);
        if (!data.online()) {
            ++missing;
            std::cout << Json{{"event", "pilot_trips_missing"}, {"start", si}, {"name", place.name}}.dump()
                      << '\n';
            continue;
        }
        const City city(catalog, place.p, std::move(data), 780, 1);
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
                done += starts(catalog, city, p, dir, goal);
                continue;
            }
            bool counted = false;
            for (const auto& weather : weathers) {
                const auto run = drive(catalog, city, p, dir, goal, weather.setting);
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
                auto& tally = tallies[weather.name];
                tally.arrivals += run.arrived;
                tally.waived += run.laneChangesWaived;
                for (const auto& [id, s] : run.longest) {
                    const bool held = run.longestAt.contains(id);
                    const bool longer =
                        held && (!tally.longest.contains(id) || s > float(tally.longest[id].at("seconds")));
                    if (!longer)
                        continue;
                    const auto at = run.longestAt.at(id);
                    tally.longest[id] = {
                        {"seconds", s}, {"start", si}, {"trip", done}, {"x", at.x}, {"z", at.z}};
                }
                for (const auto& contact : run.contacts) {
                    ++tally.touches[contact.what];
                    tally.untold += !contact.told;
                    tally.fastestKmh = std::max(tally.fastestKmh, contact.speedKmh);
                    std::cout << Json{{"event", "pilot_trip_touched"},
                                      {"start", si},
                                      {"trip", done},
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
                    continue;
                // The same trip for out/drive --script, with the other traffic of the game.
                const auto a = unproject(p), b = unproject(goal);
                const double bearing = std::fmod(540. - yawOf(dir) / rad, 360.);
                std::cout << Json{{"event", "pilot_trip_booked"},
                                  {"start", si},
                                  {"trip", done},
                                  {"weather", weather.name},
                                  {"from", {p.x, p.z}},
                                  {"dir", {dir.x, dir.z}},
                                  {"goal", {goal.x, goal.z}},
                                  {"arrived", run.arrived},
                                  {"seconds", run.seconds},
                                  {"warp",
                                   {{"op", "warp"}, {"lat", a.lat}, {"lon", a.lon}, {"bearing", bearing}}},
                                  {"route", {{"op", "route"}, {"lat", b.lat}, {"lon", b.lon}}},
                                  {"bookings", run.bookings}}
                                 .dump()
                          << '\n';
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
                    {"missingStarts", missing}};
    for (const auto& weather : weathers) {
        const auto& tally = tallies[weather.name];
        summary[weather.name] = {{"arrivals", tally.arrivals},      {"signalOmission", tally.omissions},
                                 {"laneChange", tally.laneChanges}, {"laneChangeWaived", tally.waived},
                                 {"otherBookings", tally.others},   {"streetBookings", tally.street},
                                 {"longestHeldS", tally.longest},   {"touches", tally.touches},
                                 {"touchesUntold", tally.untold},   {"fastestTouchKmh", tally.fastestKmh}};
    }
    std::cout << summary.dump() << '\n';
    if (keepsList && !isGiven)
        std::ofstream(tripsFile) << list.dump() << '\n';
    require(missing == 0 && trips > 0, "every departure's recorded streets are loaded");
    // The touches too slight to book (Game::touches) are reported, not required to be none: over the first
    // 480 trips four remain, all at one wall in 千葉 where a car waiting on its route turns into it at
    // 0.1 km/h (knowledge/mac-accident-law.md).
    for (const auto& weather : weathers) {
        const auto& tally = tallies[weather.name];
        require(tally.omissions == 0,
                "the autopilot gives every 合図 the check asks of it, in clear weather and rain");
        // The crossings waived for the autopilot (checkSignals) are reported, not required to be none:
        // its path keeps the leftmost lane into a right turn until this build plans lanes.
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
        for (const auto& [id, row] : tally.longest) {
            const float seconds = row.at("seconds");
            require(seconds < heldShare * heldTime(id),
                    ("the autopilot holds the street rule " + id + " for under 3/4 of its time").c_str());
        }
    }
}
