#include "Checks.hpp"
#include "Game.hpp"
#include "Tiles.hpp"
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

struct Outcome {
    bool started = false, arrived = false;
    float seconds = 0;
    int laneChangesWaived = 0;
    Json bookings = Json::array();
};

Outcome drive(const Catalog& catalog, const City& city, Point start, Point dir, Point goal) {
    Outcome result;
    Game game(catalog, city);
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
    const bool planned = game.automatic && !game.guide.route.empty();
    if (!planned)
        return result;
    result.started = true;
    size_t seen = 0;
    for (int tick = 0; tick < int(tripSeconds * Game::frequency) && game.automatic; ++tick) {
        game.update(dt);
        for (; seen < game.tickets.size(); ++seen) {
            const auto& ticket = game.tickets[seen];
            Json row = {{"law", ticket.kind == law::Kind::speed ? "speed" : lawSpec(ticket.kind).id},
                        {"kind", ticket.name},
                        {"detail", ticket.detail},
                        {"at", ticket.seconds},
                        {"x", game.driver.car.p.x},
                        {"z", game.driver.car.p.z},
                        {"pilotSignal", game.pilotSignal},
                        {"road", roadAt(city.graph, game)}};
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
// city loaded once): what it books against itself for 合図 (第53条) and 進路変更禁止 must be none.
// Why random trips: the bundled scripts drive a few fixed routes, and the bookings this check found
// (a lane line crossed for under a metre at a seam, a side street met just before a junction, a
// sharp left) lay on none of them. The seeds are fixed, so a run is repeatable.
void checkPilotTrips(const Catalog& catalog, const fs::path& tiles, int tripsPerStart) {
    Stream stream(catalog, tiles, true);
    int trips = 0, arrivals = 0, omissions = 0, laneChanges = 0, waived = 0, others = 0, missing = 0;
    // The street rules booked once held (StreetLaw), each counted on its own.
    std::map<string, int> street{
        {"speed", 0}, {"noEntry", 0}, {"closedRoad", 0}, {"keepLeft", 0}, {"slow", 0}};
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
        int done = 0;
        for (int k = 0; k < tripsPerStart * 6 && done < tripsPerStart && !usable.empty(); ++k) {
            const auto& from = graph.roads[usable[pick() % usable.size()]];
            const auto& to = graph.roads[usable[pick() % usable.size()]];
            const int sign = from.forward ? 1 : -1;
            const Point p = from.lanePoint(sign, from.length() * .5f);
            const Point goal = mix(to.a, to.b, .5f);
            const float gap = distance(p, goal);
            const bool fits = gap >= shortestTrip && gap <= longestTrip;
            if (!fits)
                continue;
            const Point dir = from.direction(sign);
            const auto run = drive(catalog, city, p, dir, goal);
            if (!run.started)
                continue;
            ++done;
            ++trips;
            arrivals += run.arrived;
            waived += run.laneChangesWaived;
            for (const auto& booking : run.bookings) {
                const string id = booking.at("law");
                omissions += id == "signalOmission";
                laneChanges += id == "laneChange";
                const bool streetRule = street.contains(id);
                if (streetRule)
                    ++street[id];
                others += id != "signalOmission" && id != "laneChange" && !streetRule;
            }
            if (run.bookings.empty())
                continue;
            // The same trip for out/drive --script, with the other traffic of the game.
            const auto a = unproject(p), b = unproject(goal);
            const double bearing = std::fmod(540. - yawOf(dir) / rad, 360.);
            std::cout << Json{{"event", "pilot_trip_booked"},
                              {"start", si},
                              {"trip", done},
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
        std::cout << Json{{"event", "pilot_trips_start"},
                          {"start", si},
                          {"name", place.name},
                          {"trips", done}}
                         .dump()
                  << '\n';
    }
    std::cout << Json{{"event", "pilot_trips"},    {"trips", trips},
                      {"arrivals", arrivals},      {"signalOmission", omissions},
                      {"laneChange", laneChanges}, {"laneChangeWaived", waived},
                      {"otherBookings", others},   {"streetBookings", street},
                      {"missingStarts", missing}}
                     .dump()
              << '\n';
    require(missing == 0 && trips > 0, "every departure's recorded streets are loaded");
    require(omissions == 0, "the autopilot gives every 合図 the check asks of it");
    // The crossings waived for the autopilot (checkSignals) are reported, not required to be none:
    // its path keeps the leftmost lane into a right turn until this build plans lanes.
    require(laneChanges == 0, "the autopilot is not booked for 進路変更禁止");
    // Its route runs on open streets the right way at their speed, so none of the street rules books it:
    // a booking here is the rules reading the car on a road it is not on (有楽町一丁目's closed one-way
    // pieces inside a wide junction, a fork beside a right turn).
    for (const auto& [id, count] : street)
        require(count == 0, ("the autopilot is not booked for the street rule " + id).c_str());
}
