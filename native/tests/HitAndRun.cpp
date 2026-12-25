#include "Checks.hpp"
#include "Emergency.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include "Overlay.hpp"
#include "StampRules.hpp"
#include <algorithm>
#include <cmath>
#include <string>
#include <vector>

// 事故対応 and ひき逃げ (src/game/emergency.ts, pursuitDirector.ts hitAndRunArrest). The times and distances
// are built from the generated rules, so a value changed in the TS moves both builds' tests together.
using namespace tokyo;
using namespace tokyo::pursuit::rules;
namespace text = tokyo::pursuit::text;

namespace {
constexpr float dt = 1.f / Game::frequency;
constexpr float limitS = REPORT_LIMIT_MS / 1000;

void run(Game& game, float seconds) {
    for (int tick = 0; tick < int(seconds * Game::frequency); ++tick)
        game.update(dt);
}
bool runUntil(Game& game, float seconds, const auto& done) {
    for (int tick = 0; tick < int(seconds * Game::frequency) && !done(); ++tick)
        game.update(dt);
    return done();
}
void start(Game& game, bool police) {
    game.setScreen(Screen::Road);
    game.prefs.rules = true;
    game.prefs.traffic = false;
    game.traffic.clearAmbient();
    game.driver.belt = true;
    game.police.enabled = police;
}
// Someone standing at the bumper is struck at 20 km/h.
int strike(Game& game, const std::string& model = "human") {
    const Point ahead = heading(game.driver.car.yaw);
    auto& person = game.traffic.people.emplace_back();
    person.id = ++game.traffic.nextId;
    person.pose.model = model;
    person.pose.scale = 1;
    person.pose.height = game.driver.car.height;
    person.pose.p = person.start =
        game.driver.car.p + ahead * (playerBody.halfLength + pedestrianRadius + .01f);
    person.end = person.start + ahead * 8;
    const int id = person.id;
    game.driver.speed = 20 / 3.6f;
    game.update(dt);
    game.update(dt);
    return id;
}
int count(const Game& game, law::Kind kind) {
    return int(std::ranges::count(game.tickets, kind, &Ticket::kind));
}
const Ticket* recordOf(const Game& game, law::Kind kind) {
    const auto found = std::ranges::find(game.tickets, kind, &Ticket::kind);
    return found == game.tickets.end() ? nullptr : &*found;
}

void checkScene(const Catalog& catalog) {
    const auto city = straightRoad();
    // Struck: the drive goes on, the casualty lies there and the car meets them no more.
    for (const std::string model : {"human", "bicycle"}) {
        Game game(catalog, city);
        start(game, false);
        const int id = strike(game, model);
        const auto* hurt = game.traffic.person(id);
        require(game.accident && game.screen == Screen::Road && hurt && hurt->hurt && hurt->awaited &&
                    game.driver.groundSpeed() == 0,
                "someone struck lies at the scene, the car stopped and the road still on screen");
        const int records = int(game.tickets.size());
        const Point scene = game.accident->at;
        game.keys.throttle = 1;
        run(game, 4);
        hurt = game.traffic.person(id);
        require(distance(game.driver.car.p, scene) > 5 && int(game.tickets.size()) == records,
                "the driver can drive on, and striking them is booked once");
        require(hurt && hurt->pose.p == scene && hurt->pose.fallen == 1 && hurt->pose.stride == 0,
                "the one hurt stays where they lie (FALL_S to go down), with the town's traffic off too");
        game.traffic.reset(city, {game.driver.car, 0});
        game.traffic.clearAmbient();
        require(game.traffic.person(id) && game.traffic.nextId >= id,
                "a new survey and 車・歩行者 off keep someone waiting for the ambulance");
    }

    // The card: both calls offered, the next one's key Enter; after a call the one left; then none.
    Game game(catalog, city);
    start(game, false);
    strike(game);
    const auto offers = [&](Action action) {
        Overlay ui;
        ui.draw(game, 1920, 1080);
        return std::ranges::count(ui.regions(), action, &Button::action) == 1;
    };
    require(offers(Action::Emergency) && offers(Action::Police), "the card offers 119 and 110");
    game.prefs.hud = false;
    require(offers(Action::Emergency) && offers(Action::Police), "with the HUD hidden too");
    game.prefs.hud = true;
    game.action(Action::Accept);
    require(game.accident->ambulance.called && !game.accident->police.called, "Enter calls 119 first");
    require(!offers(Action::Emergency) && offers(Action::Police), "then only 110 is left to call");
    game.action(Action::Accept);
    require(game.accident->police.called && !offers(Action::Police), "and Enter again calls 110");

    // With the HUD hidden the card is all the page draws: gone once there is nothing left to say in it.
    const auto drawn = [&] {
        vector<uint8_t> pixels(size_t(960) * 540 * 4);
        Overlay ui;
        ui.draw(game, 960, 540, false, pixels.data(), 960 * 4);
        return std::ranges::any_of(pixels, [](uint8_t v) { return v != 0; });
    };
    game.prefs.hud = false;
    game.stamps.clear();
    require(drawn(), "the card stays while the vehicles come");
    game.accident->fled = game.accident->rescued = true;
    require(!drawn(), "a driver who left is told nothing more once those hurt are taken away");
}

void checkRescue(const Catalog& catalog) {
    const auto city = straightRoad();
    const LogCapture log;
    Game game(catalog, city);
    start(game, true);
    const int id = strike(game);
    const Point scene = game.accident->at;
    game.keys.handbrake = true;
    game.action(Action::Emergency);
    game.action(Action::Police);
    require(log.rows("incident_called").size() == 2, "each call is logged once with its way in");
    const auto& ambulance = game.accident->ambulance;
    require(ambulance.coming() && ambulance.left() > APPROACH_ambulance * .7f &&
                distance(ambulance.pose.p, scene) > APPROACH_ambulance * .7f,
            "the ambulance starts APPROACH m of street away");
    // Both sound on the way, the ambulance with its own two tones.
    run(game, .2f);
    const auto heard = game.sirens();
    require(heard.size() == 2 &&
                std::ranges::count(heard, pursuit::SirenTone::ambulance, &Police::Siren::tone) == 1,
            "both vehicles sound their sirens on the way in");
    // Along the street, on its left lane coming in, at its speed.
    const Point before = ambulance.pose.p;
    run(game, 1);
    require(std::abs(distance(ambulance.pose.p, before) - RESPONDER_SPEED_ambulance) < .5f &&
                std::abs(std::abs(ambulance.pose.p.x) - city.graph.roads[0].laneOffset(1)) < .5f,
            "it drives in along the lane at SPEED.ambulance");
    const Frame coming = game.frame();
    require(std::ranges::count(coming.traffic, "ambulance", &Pose::model) == 1 &&
                std::ranges::any_of(coming.traffic,
                                    [](const Pose& p) { return p.model == "ambulance" && p.lights.w >= 4; }),
            "drawn with its beacons flashing");
    require(runUntil(game, 60, [&] { return ambulance.arrivedAt.has_value(); }) &&
                game.notice == text::toast_ambulanceArrived,
            "it arrives and says so");
    const BodySweep parked(ambulance.pose.p, heading(ambulance.pose.yaw), ambulance.pose.height,
                           {2.8f, .95f});
    require(!parked.vehicle(game.driver.car, playerBody) && distance(ambulance.pose.p, scene) < 45,
            "beside the scene, not in the player's car");
    require(game.traffic.person(id), "the one hurt is still there as it stops");
    require(runUntil(game, RESCUE_AFTER_MS / 1000 + 1, [&] { return game.accident->rescued; }) &&
                !game.traffic.person(id) && game.notice == text::toast_rescued,
            "RESCUE_AFTER_MS later it takes them away");
    require(runUntil(game, 30, [&] { return !game.accident; }) && game.notice == text::toast_incidentClosed &&
                !game.police.hitAndRun,
            "and once the police are done the accident is over");
    require(log.rows("incident_arrived").size() == 2 && log.rows("incident_closed").size() == 1 &&
                log.rows("incident_closed")[0].value("reported", false) && log.rows("hit_and_run").empty(),
            "logged once each, with no ひき逃げ");
}

void checkUnreported(const Catalog& catalog) {
    // 119 alone: no ひき逃げ however long or far, but leaving with 110 never called is told as 報告義務違反.
    const auto city = straightRoad();
    Game game(catalog, city);
    start(game, true);
    strike(game);
    game.keys.handbrake = true;
    game.action(Action::Emergency);
    run(game, limitS + 5);
    require(game.accident && !game.accident->fled && game.accident->rescued && !game.police.hitAndRun,
            "119 called, the deadline passes with no ひき逃げ");
    game.keys.handbrake = false;
    game.keys.throttle = 1;
    require(runUntil(game, 40, [&] { return !game.accident; }) && game.notice == text::notify_notReported,
            "driving off without 110 is told as not reported");
    require(count(game, law::Kind::hitAndRun) == 0, "and books no ひき逃げ");
}

void checkFleeing(const Catalog& catalog) {
    const auto city = straightRoad();
    // By the deadline.
    {
        const LogCapture log;
        Game game(catalog, city);
        start(game, true);
        strike(game);
        game.keys.handbrake = true;
        require(game.accident->secondsLeft(game.seconds) == int(limitS),
                "the clock starts at REPORT_LIMIT_MS");
        run(game, limitS - 1);
        require(!game.accident->fled && game.accident->secondsLeft(game.seconds) <= 1,
                "not before the limit");
        run(game, 1.5f);
        const auto rows = log.rows("hit_and_run");
        require(game.accident->fled && game.accident->ambulance.called && rows.size() == 1 &&
                    rows[0].value("reason", "") == "overdue" && rows[0].value("chased", false),
                "60 s without 119 is ひき逃げ: a bystander calls the ambulance, logged once");
        require(game.police.hitAndRun && game.police.enforcing() && game.police.dealing() &&
                    game.notice == text::toast_hitAndRun,
                "and the police are after the driver");
        // No street of this road has a patrol's spot: named 90 s later all the same.
        require(count(game, law::Kind::hitAndRun) == 0, "nothing is booked until the driver is caught");
        run(game, IDENTIFIED_AFTER_MS / 1000 - 5);
        require(game.police.hitAndRun.has_value(), "not before IDENTIFIED_AFTER_MS");
        run(game, 6);
        require(!game.police.hitAndRun && !game.accident && game.police.story &&
                    game.police.story->kind == pursuit::StoryKind::laterArrest,
                "IDENTIFIED_AFTER_MS gone, the driver is named and arrested later");
        const auto* record = recordOf(game, law::Kind::hitAndRun);
        require(record && record->status == Ticket::Status::Caught &&
                    record->by == Ticket::Detector::Patrol &&
                    record->points == lawSpec(law::Kind::hitAndRun).points && record->criminal,
                "ひき逃げ is booked and caught by the patrol: its 35 points, a criminal case");
        game.action(Action::Back);
        require(game.screen == Screen::Arrest && game.arrestLater &&
                    game.stamps.back().main == stampRules::arrestWord && game.stamps.back().severe,
                "the arrest screen, told as after a getaway, with the 逮捕 seal");
        require(log.rows("incident_arrested").size() == 1 &&
                    log.rows("incident_arrested")[0].value("later", false),
                "logged as later");
        game.action(Action::Accept);
        game.action(Action::NextDay);
        require(game.screen == Screen::Title && !game.police.enforcing(), "and the next day comes");
    }
    // By the distance, driven.
    {
        const LogCapture log;
        Game game(catalog, city);
        start(game, true);
        strike(game);
        game.keys.throttle = 1;
        require(runUntil(game, 40, [&] { return game.accident->fled; }),
                "driving LEAVE_DISTANCE away is leaving");
        const auto rows = log.rows("hit_and_run");
        require(rows[0].value("reason", "") == "left" && rows[0].value("gapM", 0.f) > LEAVE_DISTANCE &&
                    rows[0].value("gapM", 0.f) < LEAVE_DISTANCE + 2 && game.seconds < limitS,
                "as the car passes it, before the deadline");
    }
    // A jump away (移動, 復帰) is not leaving: the scene is held until the player is back.
    {
        const LogCapture log;
        Game game(catalog, city);
        start(game, true);
        strike(game);
        game.keys.handbrake = true;
        run(game, 10);
        const Point scene = game.driver.car.p;
        game.driver.car.p = scene + Point{0, 200};
        run(game, limitS + 5);
        require(!game.accident->fled && game.accident->secondsLeft(game.seconds) == int(limitS) - 10 &&
                    log.rows("incident_jump").size() == 1,
                "put down far off, neither the distance nor the deadline counts");
        game.driver.car.p = scene;
        run(game, 5);
        require(!game.accident->fled && log.rows("incident_resumed").size() == 1 &&
                    game.accident->secondsLeft(game.seconds) <= int(limitS) - 14,
                "back at the scene the clock goes on from where it was");
        run(game, limitS - 14);
        require(game.accident->fled, "and runs out");
    }
    // 交通違反の判定 off: nobody follows and nothing is booked, the ambulance comes.
    {
        Game game(catalog, city);
        start(game, true);
        strike(game);
        game.keys.handbrake = true;
        game.action(Action::Rules);
        run(game, limitS + 1);
        require(game.accident->ambulance.called && !game.police.hitAndRun && !game.police.enforcing() &&
                    count(game, law::Kind::hitAndRun) == 0 && game.notice == text::toast_hitAndRunWaived,
                "with the rules off leaving is told and no more");
        require(runUntil(game, 60, [&] { return !game.accident; }) && game.notice == text::toast_rescued,
                "and the accident is over once the ambulance has taken them, with nobody else to come");
    }
    // The police off: caught as committed, as every violation is then.
    {
        Game game(catalog, city);
        start(game, false);
        strike(game);
        game.keys.handbrake = true;
        run(game, limitS + 1);
        const auto* record = recordOf(game, law::Kind::hitAndRun);
        require(record && record->status == Ticket::Status::Caught && record->by == Ticket::Detector::Spot &&
                    !game.police.hitAndRun,
                "with no police on the road ひき逃げ is caught on the spot and nobody chases");
    }
}

// The patrol car on real streets (the bundled roads round the start).
void checkChaseOnStreets(const Catalog& catalog) {
    const City city(catalog, {}, {}, 780, 0);
    const LogCapture log;
    Game game(catalog, city);
    start(game, true);
    strike(game);
    game.keys.handbrake = true;
    // The patrols that come by on their own would be more units than the one asked for here.
    game.police.enabled = false;
    run(game, limitS - 1);
    game.police.enabled = true;
    run(game, 1.3f);
    const auto& chase = game.police.hitAndRun;
    require(chase.has_value(), "the fixture: ひき逃げ");
    const int id = chase->unit;
    const auto* unit = game.police.unit(id);
    require(unit && unit->kind == Police::Kind::patrol && unit->state == Police::State::pursuing &&
                Police::carOf(game.traffic, *unit)->beacons,
            "one patrol car is sent on the streets, its lights on");
    require(std::ranges::any_of(game.sirens(), [&](const auto& s) { return s.unit == id; }), "and its siren");
    const Point before = game.driver.car.p;
    for (const auto action : {Action::Reset, Action::Door, Action::Warp, Action::Title, Action::Pilot})
        game.action(action);
    require(game.driver.car.p == before && !game.walking && !game.automatic && game.screen == Screen::Road,
            "取り締まり中: 復帰, getting out, 移動, タイトルへ and the autopilot are refused");
    // It is no witness: what the driver does meanwhile starts no pursuit.
    const int other = game.book(charge(law::Kind::signal), 0);
    const int patrols =
        int(std::ranges::count(game.police.units, Police::State::pursuing, &Police::Unit::state));
    require(patrols == 1 || game.ticket(other), "the fixture: a violation meanwhile");
    require(runUntil(game, IDENTIFIED_AFTER_MS / 1000 + 1, [&] { return !game.police.hitAndRun; }),
            "the chase ends");
    require(game.police.story && game.police.story->kind == pursuit::StoryKind::arrest &&
                log.rows("incident_arrested").size() == 1 &&
                !log.rows("incident_arrested")[0].value("later", true),
            "standing there, the driver is caught within the time: the arrest's story");
    const auto* patrol = Police::carOf(game.traffic, *game.police.unit(id));
    require(distance(patrol->pose.p, game.driver.car.p) < STOP_GAP_M &&
                game.police.unit(id)->state == Police::State::ticketing,
            "the patrol car stands by the car");
    require(count(game, law::Kind::hitAndRun) == 1 && !game.accident, "booked once, the accident closed");
    game.action(Action::Back);
    require(game.screen == Screen::Arrest && !game.arrestLater,
            "then the arrest screen, caught there and then");
}

void checkStopFirst(const Catalog& catalog) {
    const auto city = straightRoad();
    const auto put = [&](Game& game) {
        const Traffic::Player player{game.driver.car, game.driver.speed};
        const auto id = game.police.placeNear({city, game.traffic, player, game.seconds},
                                              Police::Kind::patrol, -30, false);
        require(id.has_value(), "the fixture: a patrol behind");
    };
    // Pulled over for a red run while the ひき逃げ is chased: one case, an arrest.
    {
        Game game(catalog, city);
        start(game, true);
        strike(game);
        game.keys.handbrake = true;
        run(game, limitS + 1);
        require(game.police.hitAndRun.has_value(), "the fixture: ひき逃げ");
        put(game);
        game.book(charge(law::Kind::signal), 0);
        require(game.police.chase.has_value(), "the fixture: the patrol pursues");
        require(runUntil(game, 30, [&] { return game.police.stop.has_value(); }), "the fixture: pulled over");
        const auto* record = recordOf(game, law::Kind::hitAndRun);
        require(record && std::ranges::count(game.police.stop->records, record->id) == 1 &&
                    game.police.stop->disposal == pursuit::Disposal::arrest,
                "the stop takes the ひき逃げ into its case, which comes to an arrest");
        require(!game.police.hitAndRun && !game.accident, "and its chase and the accident are over");
        require(answerStop(game, 90) && game.screen == Screen::Arrest,
                "after the arrest's story, the arrest screen");
    }
    // The ひき逃げ's patrol car gets there first: the pursuit's records join the arrest.
    {
        Game game(catalog, city);
        start(game, true);
        strike(game);
        game.keys.handbrake = true;
        run(game, limitS + 1);
        put(game);
        const int red = game.book(charge(law::Kind::signal), 0);
        game.police.holdStop(IDENTIFIED_AFTER_MS / 1000 + 10);
        require(runUntil(game, IDENTIFIED_AFTER_MS / 1000 + 1, [&] { return !game.police.hitAndRun; }),
                "the fixture: the ひき逃げ settled first");
        require(!game.police.chase && game.police.story && !game.police.stop &&
                    game.ticket(red)->status == Ticket::Status::Caught &&
                    recordOf(game, law::Kind::hitAndRun)->status == Ticket::Status::Caught,
                "the pursuit is folded into the arrest, its records caught with it");
    }
    // A stop on: the driver held by the police is not leaving the scene.
    {
        Game game(catalog, city);
        start(game, true);
        strike(game);
        put(game);
        game.keys.handbrake = true;
        game.book(charge(law::Kind::signal), 0);
        require(runUntil(game, 30, [&] { return game.police.stop.has_value(); }), "the fixture: pulled over");
        run(game, limitS + 10);
        require(game.police.stop && game.accident && !game.accident->fled,
                "the 119 deadline waits while the police hold the driver");
    }
}

void checkApproach(const Catalog& catalog) {
    const City city(catalog, {}, {}, 780, 0);
    int found = 0;
    for (size_t i = 0; i < city.graph.roads.size(); i += 97) {
        const auto& road = city.graph.roads[i];
        const Point scene = mix(road.a, road.b, .5f);
        const bool usable = road.layer() == 0 && road.width >= WAY_IN_widthM && distance(scene, {}) < 400;
        if (!usable)
            continue;
        const auto path = approachPath(city.graph, scene, APPROACH_ambulance, 0);
        ++found;
        require(path.size() > 1 && distance(path.back(), scene) < road.width,
                "every way in ends beside the scene");
        for (size_t k = 1; k < path.size(); ++k)
            require(city.roadGap(path[k]) <= 0 || city.junctionGap(path[k]) <= 0,
                    "and stays on the carriageway");
    }
    require(found > 5, "the fixture: streets round the start");
    const auto city2 = straightRoad();
    const auto shorter = approachPath(city2.graph, {0, 0}, 100, 10),
               whole = approachPath(city2.graph, {0, 0}, 100, 0);
    require(std::abs(distance(shorter.back(), whole.back()) - 10) < .01f, "stopShort is cut off its end");
    require(approachPath(city2.graph, {500, 0}, 100, 0).size() == 2,
            "with no street within WAY_IN.reachM a straight way (the Web's)");
}

void checkAmbulanceSiren() {
    using pursuit::ambulanceHz;
    require(ambulanceHz(0) == AMBULANCE_SIREN_highHz &&
                ambulanceHz(AMBULANCE_SIREN_toneS * 1.5) == AMBULANCE_SIREN_lowHz &&
                ambulanceHz(AMBULANCE_SIREN_toneS * 2.5) == AMBULANCE_SIREN_highHz,
            "ピーポー: the high tone, then the low, toneS each, over and over");
    constexpr float rate = 48000;
    pursuit::SirenVoice voice(rate);
    voice.sound(pursuit::SirenTone::ambulance);
    const auto pitch = [&] {
        int crossings = 0;
        float last = voice.next(1);
        for (int i = 0; i < int(rate / 10); ++i) {
            const float sample = voice.next(1);
            crossings += (sample >= 0) != (last >= 0) ? 1 : 0;
            last = sample;
        }
        return float(crossings) * 5;
    };
    const float high = pitch();
    while (voice.t < AMBULANCE_SIREN_toneS + .05)
        voice.next(1);
    const float low = pitch();
    require(std::abs(high - AMBULANCE_SIREN_highHz) < 25 && std::abs(low - AMBULANCE_SIREN_lowHz) < 25,
            "and the voice plays them");
}
} // namespace

void checkHitAndRun(const Catalog& catalog) {
    checkAmbulanceSiren();
    checkApproach(catalog);
    checkScene(catalog);
    checkRescue(catalog);
    checkUnreported(catalog);
    checkFleeing(catalog);
    checkStopFirst(catalog);
    checkChaseOnStreets(catalog);
}
