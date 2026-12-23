#include "PursuitScene.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include <algorithm>
#include <cmath>
#include <memory>
#include <string>
#include <vector>

// Stage 3 (③ B6): the helicopter and the 検問 of tests/pursuit.test.ts and pursuitScene.ts, and what the
// Mac adds to put them in its game: the 検問 on its streets, the officer's baked body and the models.
// Numbers near a threshold come from the generated rules, so a value changed in the TS moves both builds.
using namespace tokyo;
using namespace tokyo::pursuit;
using namespace tokyo::pursuit::rules;

// require with a message made at run time (the parts' and dresses' names).
static void require(bool condition, const std::string& what) {
    require(condition, what.c_str());
}

namespace {
constexpr float dt = 1.f / Game::frequency;
Road street(Point a, Point b, float width = 12) {
    Road road;
    road.a = a;
    road.b = b;
    road.width = width;
    road.limit = 50;
    return road;
}
// The car's street north from z = -200 to a crossroads at z = 100, then a street on nearly straight
// ahead (2 degrees off), one turning off at 45 degrees and one to the west; `ahead` changes the straight
// one (closed, narrow), `crossroads` false leaves the car's street a dead end.
struct Layout {
    bool crossroads = true, closedAhead = false, narrowAhead = false, deckUnder = false,
         wrongWayAhead = false;
};
City checkpointCity(const Layout& layout) {
    std::vector<Road> roads{street({0, -200}, {0, 100})};
    if (layout.deckUnder) {
        roads.front().deck = true;
        roads.front().y0 = roads.front().y1 = 8;
    }
    if (layout.crossroads) {
        auto ahead = street({0, 100}, {17.5f, 600});
        ahead.closure = layout.closedAhead ? 1 : 0;
        ahead.width = layout.narrowAhead ? CHECKPOINT_ROUTE_minWidth - 1 : 12;
        // One way, toward the crossroads: the walk may not go on along it.
        if (layout.wrongWayAhead)
            ahead.forward = 0;
        roads.push_back(ahead);
        roads.push_back(street({0, 100}, {300, 400}));
        roads.push_back(street({0, 100}, {-300, 100}));
    }
    City city;
    city.graph.build(std::move(roads));
    city.indexRoadSurfaces();
    return city;
}
void fresh(Game& game) {
    game.setScreen(Screen::Road);
    game.prefs.rules = true;
    game.prefs.traffic = false;
    game.traffic.clearAmbient();
    game.driver.belt = true;
    game.police.enabled = true;
}
void run(Game& game, float seconds) {
    for (int tick = 0; tick < int(seconds * Game::frequency); ++tick)
        game.update(dt);
}
template <class Done> bool runUntil(Game& game, float seconds, const Done& done) {
    for (int tick = 0; tick < int(seconds * Game::frequency) && !done(); ++tick)
        game.update(dt);
    return done();
}
// A patrol 30 m behind sees a red run; the pursuit jumped to stage 3 as police-chase.jsonl does it, and
// the stop held long enough for whatever the caller checks next.
void toStageThree(Game& game, const City& city, double hold = 120) {
    fresh(game);
    const Traffic::Player player{game.driver.car, game.driver.speed};
    const auto unit =
        game.police.placeNear({city, game.traffic, player, game.seconds}, Police::Kind::patrol, -30, false);
    require(unit.has_value(), "the fixture: a patrol behind the car");
    game.book(charge(law::Kind::signal), 0);
    for (const double jump : {double(STAGE_AT_2) + 1, double(STAGE_AT_3 - STAGE_AT_2), 1.0})
        game.police.advance(game, jump);
    // The police move with the traffic's steps, a few updates apart.
    runUntil(game, .5f, [&] { return game.police.chase && game.police.chase->esc.stage == 3; });
    require(game.police.chase && game.police.chase->esc.stage == 3,
            "the fixture: the pursuit at stage 3 (chase " + std::to_string(game.police.chase.has_value()) +
                " stage " + std::to_string(game.police.chase ? game.police.chase->esc.stage : -1) +
                " elapsed " + std::to_string(game.police.chase ? game.police.chase->esc.elapsed : -1) +
                " car " + std::to_string(game.driver.car.p.x) + "," + std::to_string(game.driver.car.p.z) +
                ")");
    game.police.holdStop(hold);
}

void checkHeliFlight() {
    // pursuitScene.ts Heli: called in, on station within 30 s for a car standing and one at 50 km/h.
    for (const float kmh : {0.f, 50.f}) {
        Heli heli;
        Point car{0, 0};
        const Point forward{0, 1};
        heli.enter(car, forward, 0);
        require(heli.state == HeliState::in && heli.position.y == HELI_alt + HELI_FLIGHT_enterClimb,
                "called in, it comes from beyond its station and above it");
        const float step = 1.f / 60;
        int frames = 0;
        while (frames < 30 * 60 && heli.state != HeliState::orbit) {
            car = car + forward * (kmh / 3.6f * step);
            heli.update(step, car, forward, 0);
            ++frames;
        }
        require(heli.state == HeliState::orbit, "the helicopter is on station within 30 s");
        require(std::abs(heli.position.y - HELI_alt) < HELI_arrive, "on station HELI.alt over the ground");
    }
    // The pursuit over: it flies off and is gone HELI_FLIGHT.goneM from where it turned.
    Heli heli;
    heli.enter({0, 0}, {0, 1}, 0);
    for (int i = 0; i < 40 * 60; ++i)
        heli.update(1.f / 60, Point{0, 0}, {0, 1}, 0);
    heli.leave();
    require(heli.state == HeliState::out, "leaving, it flies off");
    int frames = 0;
    while (heli.active() && frames < 120 * 60) {
        heli.update(1.f / 60, std::nullopt, {0, 1}, 0);
        ++frames;
    }
    require(!heli.active(), "and is gone once far enough");
    Heli idle;
    idle.update(1, Point{0, 0}, {0, 1}, 0);
    require(idle.state == HeliState::off && idle.position.y == 0, "never called, it stays away");

    // pursuitScene.ts Heli.update's lamps: the beacon about once a second, the strobe twice in its period,
    // the searchlight's lens lit only when asked.
    require(heliLamps(0, false).beacon == HELI_LAMPS_beacon &&
                heliLamps(HELI_LAMPS_beaconOnMs + 1, false).beacon == 0,
            "the anti-collision beacon flashes on HELI_LAMPS.beaconOnMs of a second");
    const float between = (HELI_LAMPS_strobeOnMs + HELI_LAMPS_strobeAgainMs) / 2;
    const float again = (HELI_LAMPS_strobeAgainMs + HELI_LAMPS_strobeAgainUntilMs) / 2;
    require(heliLamps(0, false).strobe > 0 && heliLamps(between, false).strobe == 0 &&
                heliLamps(again, false).strobe > 0,
            "the strobe flashes twice");
    require(heliLamps(0, true).lens == HELI_LAMPS_lens && heliLamps(0, false).lens == 0 &&
                heliLamps(0, false).nav == HELI_LAMPS_nav,
            "the searchlight lit only when asked, the navigation lamps always");
}

void checkCheckpointLayout() {
    const CheckpointSite site{{10, 20}, {0, 1}, 4};
    const auto pieces = site.pieces();
    using Kind = CheckpointPiece::Kind;
    const auto count = [&](Kind kind) { return std::ranges::count(pieces, kind, &CheckpointPiece::kind); };
    require(count(Kind::cone) == long(CHECKPOINT_LAYOUT_taperCones) + 2 && count(Kind::bar) == 1 &&
                count(Kind::sign) == 1 && count(Kind::lamp) == 2,
            "the taper of cones, two more with the bar between, the board and two lamps");
    const auto board = std::ranges::find(pieces, Kind::sign, &CheckpointPiece::kind);
    require(std::abs(board->p.z - (20 + CHECKPOINT_LAYOUT_signAt)) < 1e-3f && board->p.x > 10,
            "the board stands CHECKPOINT_LAYOUT.signAt before the 検問, on the car's side (left)");
    require(std::abs(heading(site.facing()).z + 1) < 1e-5f,
            "the board, the lamps and the officer face the cars that come");
    require(std::abs(heading(site.carYaw()).x - 1) < 1e-5f,
            "the patrol car stands across the lane, nose to the left");
    const float lane = site.halfWidth / 2;
    require(site.contains(site.point(-CHECKPOINT_LAYOUT_zoneBefore + 1, lane)) &&
                !site.contains(site.point(-CHECKPOINT_LAYOUT_zoneBefore - 1, lane)) &&
                !site.contains(site.point(CHECKPOINT_LAYOUT_zoneAfter + 1, lane)) &&
                !site.contains(site.point(-5, -CHECKPOINT_LAYOUT_zoneInside - 1)) &&
                !site.contains(site.point(-5, site.halfWidth + CHECKPOINT_LAYOUT_zoneOutside + 1)),
            "the zone runs from zoneBefore m before to zoneAfter m past, on the car's half of the road");
    require(checkpointLamp(0) == CHECKPOINT_LAYOUT_lampOn &&
                checkpointLamp(CHECKPOINT_LAYOUT_lampBlinkMs + 1) == CHECKPOINT_LAYOUT_lampOff,
            "the red lamps blink every CHECKPOINT_LAYOUT.lampBlinkMs");
    require(dressFor(4, true) == Dress::traffic && dressFor(7, true) == Dress::summer &&
                dressFor(int(SUMMER_MONTHS_from) - 1, false) == Dress::patrol &&
                dressFor(int(SUMMER_MONTHS_to), false) == Dress::summer,
            "交通整理 in April, 夏服 in July (SUMMER_MONTHS), 地域 otherwise off traffic duty");
}

void checkOfficerBody() {
    // body.ts: a vertex of the trunk (a shoulder's, share 0) does not move; one of the right forearm moves
    // with the forearm's frame, as the light in the hand does.
    const auto still = rowsOf(BodyPose{});
    const F3 p{.1f, 1.2f, .05f}, n{0, 0, 1};
    const auto [same, normal] = bend(still, p, n, F2{float(armR), 0});
    require(simd_distance(same, p) < 1e-5f && simd_distance(normal, n) < 1e-5f,
            "in the modelled pose nothing moves");
    const auto rows = rowsOf(waving(wavePhase(3)));
    const F3 hand = rows.rest[forearmR] + F3{0, -.25f, 0};
    const auto [moved, turned] = bend(rows, hand, n, F2{float(forearmR), 1});
    const F3 expected = transform(jointFrame(rows, forearmR), hand - rows.rest[forearmR]);
    require(simd_distance(moved, expected) < 1e-4f, "a forearm vertex rides the forearm's frame");
    require(simd_distance(transform(batonFrame(rows), F3{}),
                          transform(jointFrame(rows, forearmR), F3{0, BATON_GRIP_y, BATON_GRIP_z})) < 1e-4f,
            "the light sits BATON_GRIP down the forearm");
    require(moved.y > hand.y, "waving, the right hand is raised");
    const auto [rest, unused] = bend(rowsOf(standing()), F3{0, .9f, 0}, n, F2{float(legR), 0});
    require(std::abs(rest.y - .9f) < 1e-5f, "standing, the hips stay where they were modelled");
    require(wavePose(0) == 0 && wavePose(2 * pi / BATON_WAVE_rate * .5) == wavePoses / 2 &&
                wavePose(2 * pi / BATON_WAVE_rate) == 0,
            "the wave runs through its baked poses once per period");
}

void checkCheckpointPlaced(const Catalog& catalog) {
    // Through the crossroads on the straightest way, CHECKPOINT_AHEAD on.
    {
        const auto city = checkpointCity({});
        const LogCapture log;
        Game game(catalog, city);
        toStageThree(game, city);
        const auto& c = game.police.checkpoint;
        require(c.has_value(), "stage 3 sets up the 検問 on the way the car is going");
        require(c->aheadM >= CHECKPOINT_AHEAD_min && c->aheadM <= CHECKPOINT_AHEAD_max,
                "220 to 420 m ahead along the streets");
        require(c->site.along.z > .99f, "past the crossroads, on the straightest way on");
        require(c->unit && game.police.unit(c->unit) &&
                    game.police.unit(c->unit)->state == Police::State::ticketing &&
                    std::ranges::count(game.police.chase->unitIds, c->unit) == 1,
                "the patrol car across the lane is a unit of the pursuit, held with its lights on");
        const auto rows = log.rows("pursuit_checkpoint");
        require(rows.size() == 1 && rows.front().at("aheadM") == int(std::lround(c->aheadM)) &&
                    rows.front().contains("durationUs"),
                "the 検問 is logged once with how far ahead, and the time the walk took");
        require(game.police.heli.state == HeliState::in, "and the helicopter is called in");
        require(game.police.chase->radio.size() >= 2 &&
                    std::ranges::count(game.police.chase->radio, string(text::radio_checkpoint)) == 1,
                "the radio says the helicopter is up and the 検問 is set");
    }
    // Nowhere to go on: a dead end, the only way on closed, or on a deck.
    for (const auto& [layout, why] :
         {std::pair{Layout{false}, "a dead end"}, std::pair{Layout{true, true}, "a closed street"},
          std::pair{Layout{true, false, false, true}, "a deck"}}) {
        const auto city = checkpointCity(layout);
        Game game(catalog, city);
        if (layout.deckUnder) {
            game.driver.car.height = 8;
            game.driver.layer = 1;
            game.deck = true;
        }
        toStageThree(game, city);
        // Closed straight on leaves the turns: the 検問 goes up on one of them instead.
        const bool none = !game.police.checkpoint;
        const bool turned = game.police.checkpoint && game.police.checkpoint->site.along.z < .9f;
        require(layout.closedAhead ? turned : none, string("no 検問 on or past ") + why);
        require(game.police.heli.state == HeliState::in, string("the helicopter comes all the same: ") + why);
    }
    {
        const auto city = checkpointCity({true, false, true});
        Game game(catalog, city);
        toStageThree(game, city);
        require(game.police.checkpoint && game.police.checkpoint->site.along.z < .9f,
                "a street narrower than CHECKPOINT_ROUTE.minWidth is not taken");
    }
    {
        Layout wrongWay;
        wrongWay.wrongWayAhead = true;
        const auto city = checkpointCity(wrongWay);
        Game game(catalog, city);
        toStageThree(game, city);
        require(game.police.checkpoint && game.police.checkpoint->site.along.z < .9f,
                "a one-way street is not taken against its way (roads.ts exits)");
    }
    // The patrol car's spot taken: the 検問 goes up without it.
    {
        const auto city = checkpointCity({});
        Point spot;
        {
            Game game(catalog, city);
            toStageThree(game, city);
            spot = game.police.checkpoint->site.carSpot();
        }
        Game game(catalog, city);
        Traffic::Driver parked;
        parked.pose.p = spot;
        parked.parked = true;
        // Kept by clearAmbient, as the town's cars would not be with the traffic off.
        parked.official = true;
        parked.id = ++game.traffic.nextId;
        game.traffic.cars.push_back(parked);
        toStageThree(game, city);
        require(game.police.checkpoint && game.police.checkpoint->unit == 0,
                "no patrol car where another car stands");
    }
    // The officer's dress by the month the game plays.
    for (const auto& [month, dress] : {std::pair{4, Dress::traffic}, std::pair{7, Dress::summer}}) {
        const auto city = checkpointCity({});
        Game game(catalog, city);
        game.firstDay = Date{2026, month, 15};
        toStageThree(game, city);
        require(game.police.checkpoint->dress == dress, "the officer wears what the month says");
    }
}

void checkCheckpointPlay(const Catalog& catalog) {
    const auto city = checkpointCity({});
    // Stopping in the zone ends it at the 検問; the stop's end takes it down.
    {
        Game game(catalog, city);
        // Only the advance's own hold (DEBUG_HOLD_S) before the stop is judged.
        toStageThree(game, city, 0);
        const auto site = game.police.checkpoint->site;
        game.driver.car.p = site.point(-CHECKPOINT_LAYOUT_zoneBefore / 2, site.halfWidth / 2);
        game.driver.car.yaw = yawOf(site.along);
        game.driver.speed = 0;
        game.keys.handbrake = true;
        require(
            runUntil(game, DEBUG_HOLD_S + STOP_HOLD_S + 2, [&] { return game.police.lastEnd.has_value(); }) &&
                game.police.lastEnd == End::checkpoint,
            "a car that stops in the zone is caught at the 検問");
        require(game.police.heli.state == HeliState::out, "the helicopter flies off as the pursuit ends");
        run(game, SHOT_PATROL_S + 1);
        require(!game.police.stop && !game.police.checkpoint, "the stop over, the 検問 is taken down");
    }
    // Driving at the officer is 公務執行妨害, once; slowly or past them it is not.
    const auto atOfficer = [&](float kmh, float offset) {
        Game game(catalog, city);
        toStageThree(game, city);
        const auto site = game.police.checkpoint->site;
        const Point officer = site.officer();
        const auto before = std::ranges::count(game.tickets, law::Kind::obstruction, &Ticket::kind);
        for (int pass = 0; pass < 2; ++pass) {
            game.driver.car.p = officer - site.along * (AT_OFFICER_reachM * .5f) + left(site.along) * offset;
            game.driver.car.yaw = yawOf(site.along);
            game.driver.speed = kmh / 3.6f;
            // A traffic step or two: the police move with them.
            for (int tick = 0; tick < 6; ++tick)
                game.update(dt);
        }
        return std::ranges::count(game.tickets, law::Kind::obstruction, &Ticket::kind) - before;
    };
    require(atOfficer(AT_OFFICER_kmh + 10, 0) == 1, "driving fast and close at the officer is booked once");
    require(atOfficer(AT_OFFICER_kmh - 10, 0) == 0, "slowing down for the officer is not");
    require(atOfficer(AT_OFFICER_kmh + 10, AT_OFFICER_reachM * 3) == 0,
            "passing well clear of the officer is not");
}

void checkHeliInGame(const Catalog& catalog) {
    // On station within 30 s, and in the chase camera's picture (pursuitScene.ts HELI: no more than about 15
    // degrees above the horizon, the top of the picture).
    auto open = checkpointCity({});
    {
        Game game(catalog, open);
        toStageThree(game, open);
        require(runUntil(game, 30, [&] { return game.police.heli.state == HeliState::orbit; }),
                "in the game too, the helicopter is on station within 30 s");
        run(game, HELI_SIGHT_MS / 1000 + .1f);
        require(game.police.chase->heliSees, "with nothing between, the helicopter sees the car");
        const auto frame = game.frame();
        const F3 eye = frame.camera.eye;
        const auto& h = game.police.heli.position;
        const F3 to = F3{h.x, h.y, h.z} - eye;
        const float up = std::atan2(to.y, std::hypot(to.x, to.z)) / float(rad);
        require(up <= 15, "seen from the chase camera it is no more than 15 degrees up");
        require(frame.heli.has_value(), "the frame draws it");
        game.police.end(game, End::escaped);
        require(game.police.heli.state == HeliState::out && !game.police.checkpoint,
                "a getaway sends the helicopter off and takes the 検問 down");
        require(runUntil(game, 60, [&] { return !game.police.heli.active(); }), "and it is gone");
    }
    // Every unit far off and standing: the helicopter's sight alone keeps the pursuit on; hidden, the car
    // gets away after ESCAPE_HOLD_S[3].
    const auto unitsAway = [](Game& game) {
        for (auto& unit : game.police.units) {
            unit.state = Police::State::ticketing;
            if (auto* body = Police::carOf(game.traffic, unit)) {
                // Off its route too: a car on one is put back on it each step.
                body->guide = Guidance{};
                body->routeOffset = {};
                body->speed = 0;
                body->pose.p = game.driver.car.p + Point{0, -(LOST_M + 600)};
            }
        }
        game.keys.handbrake = true;
    };
    {
        Game game(catalog, open);
        toStageThree(game, open);
        require(runUntil(game, 30, [&] { return game.police.heli.state == HeliState::orbit; }),
                "the fixture: on station");
        unitsAway(game);
        run(game, ESCAPE_HOLD_S_3 + 2);
        require(game.police.chase && game.police.chase->heliSees,
                "while the helicopter sees the car, the units far off do not lose it");
    }
    // A building between the helicopter and the car hides it.
    auto walled = checkpointCity({});
    walled.addWall({-500, 60}, {500, 60}, 0, 300);
    {
        Game game(catalog, walled);
        toStageThree(game, walled);
        require(runUntil(game, 30, [&] { return game.police.heli.state == HeliState::orbit; }),
                "the fixture: on station");
        run(game, HELI_SIGHT_MS / 1000 + .1f);
        require(!game.police.chase->heliSees, "a building in the way hides the car from the helicopter");
        unitsAway(game);
        require(runUntil(game, ESCAPE_HOLD_S_3 + 2, [&] { return game.police.lastEnd.has_value(); }) &&
                    game.police.lastEnd == End::escaped,
                "hidden from the helicopter, the car gets away from the units far off");
    }
}
} // namespace

void checkStageThree(const Catalog& catalog) {
    checkHeliFlight();
    checkCheckpointLayout();
    checkOfficerBody();
    checkCheckpointPlaced(catalog);
    checkCheckpointPlay(catalog);
    checkHeliInGame(catalog);
}

void checkStageThreeModels(const Catalog& catalog, const Assets& assets) {
    for (const string part :
         {"heliBody", "heliMainRotor", "heliTailRotor", "heliSearchlight", "checkpointCone",
          "checkpointConeBar", "checkpointSign", "checkpointLamp", "checkpointBaton"})
        require(assets.models.contains(part) && !assets.models.at(part).empty(),
                "the stage 3 models load: " + part);
    for (const string part : {"heliMainRotor", "heliTailRotor", "heliSearchlight"})
        require(assets.textures.pivots.contains(part), "a turning part keeps its pivot: " + part);
    require(simd_length(assets.textures.pivots.at("checkpointCone")) > 0,
            "the pieces are put down without the node's own place");
    // officer.ts shownParts: each dress shows BASE_FOOT and its variant's parts, so one upper body (the one
    // that waves), one lower and one head whatever the dress.
    const auto bytes = readBytes(catalog.root / "models/police.glb");
    const Glb police(bytes);
    const auto& extras = police.doc.at("scenes").at(0).at("extras").at("police");
    for (const auto dress : {Dress::traffic, Dress::summer}) {
        std::vector<string> shown(std::begin(OFFICER_BASE_FOOT), std::end(OFFICER_BASE_FOOT));
        for (const auto& part : extras.at("variants").at(name(dress)).at("show"))
            shown.push_back(part.get<string>());
        const auto uppers =
            std::ranges::count_if(shown, [](const string& p) { return p.starts_with("Upper"); });
        require(uppers == 1 && std::ranges::count(shown, string("Lower")) == 1 &&
                    std::ranges::count(shown, string("Head")) == 1,
                string("one upper body, one lower and one head: ") + name(dress));
        const string model = string("officer-") + name(dress);
        require(assets.models.contains(model) && !assets.models.at(model).empty(),
                "the officer stands: " + model);
        for (int pose = 0; pose < wavePoses; ++pose)
            require(assets.models.contains(model + "-upper-" + std::to_string(pose)),
                    "every pose of the wave is baked");
    }
}
