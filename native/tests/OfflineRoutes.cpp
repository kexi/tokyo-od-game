#include "Checks.hpp"
#include "Game.hpp"
#include <iostream>

using namespace tokyo;

namespace {
constexpr int timeLimit = 3000;

struct Trip {
    double distance;
    float seconds, speed, gap;
    int tickets;
    bool arrived, handedBack;
};

Trip travel(const Catalog& catalog, int from, int to) {
    const TraceSpan scope("trip", std::to_string(from) + "-" + std::to_string(to));
    // A missing street must not become available just because the test
    // machine happened to cache a higher resolution survey.
    const auto load = [&](Point center) { return std::make_unique<City>(catalog, center, Survey{}, 780, 1); };
    const auto& start = catalog.starts[from];
    const auto& goal = catalog.starts[to];
    auto city = load(start.p);
    Game game(catalog, *city);
    game.prefs.traffic = true;
    game.streamingOverride = false;
    game.prefs.muted = true;
    game.prefs.speech = false;
    game.home = start;
    game.start = from;
    const auto spawn = city->spawn(start.p, {1, 0}, 0, false);
    require(bool(spawn), "the departure needs a driveable road");
    game.changeCity(*city, true, spawn);
    game.setScreen(Screen::Road);
    game.guideTo(goal);
    game.action(Action::Pilot);
    require(game.automatic, "the pilot can start a partial trip");

    for (int i = 0; i < Game::frequency * timeLimit && game.playing() && game.automatic; ++i) {
        game.update(1.f / Game::frequency);
        // Match the scripted driver's recentering distance. Reloading on
        // a different tick changes the traffic that meets the player.
        const bool moving = distance(game.position(), city->center) > 300;
        const bool reload = moving || game.relocation || game.refresh;
        if (!reload)
            continue;
        const bool relocate = game.relocation.has_value();
        const auto center = relocate ? game.relocation->p : moving ? game.position() : city->center;
        auto next = load(center);
        game.changeCity(*next, relocate);
        city = std::move(next);
        game.refresh = false;
    }
    const bool arrived = game.record.trips == 1 && !game.mission;
    const bool handedBack = !game.automatic && game.playing() && game.mission && !game.accident;
    return {game.dayDistance,
            game.seconds,
            game.driver.groundSpeed(),
            distance(game.position(), goal.p),
            int(game.tickets.size()),
            arrived,
            handedBack};
}
} // namespace

void measureOfflineRoutes(const Catalog& catalog) {
    Json rows = Json::array();
    int arrivals = 0, handovers = 0, violations = 0;
    const int places = int(catalog.starts.size());
    for (int from = 0; from < places; ++from) {
        for (int to = 0; to < places; ++to) {
            const bool same = from == to;
            if (same)
                continue;
            const auto t = travel(catalog, from, to);
            arrivals += t.arrived;
            handovers += t.handedBack;
            violations += t.tickets;
            rows.push_back({{"from", from},
                            {"to", to},
                            {"seconds", t.seconds},
                            {"distanceM", t.distance},
                            {"speedMps", t.speed},
                            {"goalGapM", t.gap},
                            {"tickets", t.tickets},
                            {"result", t.arrived      ? "arrived"
                                       : t.handedBack ? "handover"
                                                      : "unfinished"}});
        }
    }
    const int count = int(rows.size());
    const int unfinished = count - arrivals - handovers;
    const Json report = {{"cases", count},          {"limitSeconds", timeLimit}, {"arrivals", arrivals},
                         {"handovers", handovers},  {"unfinished", unfinished},  {"tickets", violations},
                         {"trips", std::move(rows)}};
    std::cout << report.dump() << '\n';
    require(count > 0 && count == places * (places - 1), "all distinct pairs are covered");
    require(unfinished == 0 && violations == 0, "a trip must arrive or hand back without a violation");
    for (const auto& t : report.at("trips"))
        require(t.at("speedMps") < .01f, "every trip ends at rest");
}
