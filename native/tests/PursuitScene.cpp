#include "PursuitScene.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "Geometry.hpp"
#include "LogCapture.hpp"
#include <algorithm>
#include <cmath>
#include <map>
#include <memory>
#include <set>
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
// one (closed, narrow, its lanes each way and its median, drawn from its far end), `crossroads` false leaves
// the car's street a dead end.
struct Layout {
    bool crossroads = true, closedAhead = false, narrowAhead = false, deckUnder = false,
         wrongWayAhead = false;
    // The straight one's lanes away from the crossroads and toward it, its median and its width.
    int aheadAway = 1, aheadToward = 1;
    float aheadMedian = 0, aheadWidth = 12;
    // Drawn from its far end to the crossroads (its forward lanes toward the crossroads).
    bool aheadReversed = false;
};
City checkpointCity(const Layout& layout) {
    std::vector<Road> roads{street({0, -200}, {0, 100})};
    if (layout.deckUnder) {
        roads.front().deck = true;
        roads.front().y0 = roads.front().y1 = 8;
    }
    if (layout.crossroads) {
        const Point crossing{0, 100}, far{17.5f, 600};
        auto ahead = layout.aheadReversed ? street(far, crossing) : street(crossing, far);
        ahead.closure = layout.closedAhead ? 1 : 0;
        ahead.width = layout.narrowAhead ? CHECKPOINT_ROUTE_minWidth - 1 : layout.aheadWidth;
        ahead.forward = layout.aheadReversed ? layout.aheadToward : layout.aheadAway;
        ahead.backward = layout.aheadReversed ? layout.aheadAway : layout.aheadToward;
        ahead.median = layout.aheadMedian;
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

void checkCheckpointLanes(const Catalog& catalog) {
    // The 検問 across the half the car drives in, as wide as that half's own lanes: on a 2+1 street driven
    // toward its two lanes and toward its one (drawn either way round), on a divided street and on a
    // one-way one. Measured against the lanes the traffic drives in (Road::laneOffset ± half a lane): the
    // board, the lamps and the taper's first cone stand their CHECKPOINT_LAYOUT kerb gaps in from the
    // left kerb, and no piece, nor the officer or the patrol car, stands outside that half's carriageway.
    struct Case {
        int away, toward;
        bool reversed;
        float median, width;
        const char* what;
    };
    for (const auto& c :
         {Case{2, 1, false, 0, 12, "toward the two lanes of a 2+1 street"},
          Case{1, 2, false, 0, 12, "toward the one lane of a 2+1 street"},
          Case{1, 2, true, 0, 12, "toward the one lane, the street drawn the other way"},
          Case{2, 2, false, 2, 17, "on a divided street"}, Case{2, 0, false, 0, 12, "on a one-way street"}}) {
        Layout layout;
        layout.aheadAway = c.away;
        layout.aheadToward = c.toward;
        layout.aheadReversed = c.reversed;
        layout.aheadMedian = c.median;
        layout.aheadWidth = c.width;
        const auto city = checkpointCity(layout);
        Game game(catalog, city);
        toStageThree(game, city);
        const auto& cp = game.police.checkpoint;
        require(cp && cp->site.along.z > .99f, string("the fixture: the 検問 straight on, ") + c.what);
        const auto hit = city.graph.locate(cp->site.at, 20, cp->site.along, 0);
        require(bool(hit), string("the fixture: the 検問 on a street, ") + c.what);
        const auto& road = city.graph.roads[size_t(hit.step.edge)];
        const int sign = dot(road.direction(), cp->site.along) > 0 ? 1 : -1;
        require(road.lanes(sign) == c.away, string("the fixture: the lanes the car drives in, ") + c.what);
        const Point side = left(road.direction(sign));
        const auto lateral = [&](Point q) { return dot(q - road.a, side); };
        const float lane = road.laneWidth(sign);
        const float kerb = road.laneOffset(sign, 0) + lane / 2;
        const float inner = road.laneOffset(sign, road.lanes(sign) - 1) - lane / 2;
        constexpr float slack = 1e-3f;
        const auto onHalf = [&](Point q) { return lateral(q) > inner - slack && lateral(q) < kerb + slack; };
        using Kind = CheckpointPiece::Kind;
        const auto& pieces = cp->pieces;
        const auto board = std::ranges::find(pieces, Kind::sign, &CheckpointPiece::kind);
        require(std::abs(kerb - lateral(board->p) - CHECKPOINT_LAYOUT_signKerb) < slack,
                string("the board stands signKerb in from the kerb, ") + c.what);
        for (const auto& piece : pieces) {
            const bool isLamp = piece.kind == Kind::lamp;
            if (isLamp)
                require(std::abs(kerb - lateral(piece.p) - CHECKPOINT_LAYOUT_lampKerb) < slack,
                        string("a lamp stands lampKerb in from the kerb, ") + c.what);
            require(onHalf(piece.p),
                    string("every piece is on the car's half of the carriageway, ") + c.what);
        }
        require(std::abs(kerb - lateral(pieces.front().p) - CHECKPOINT_LAYOUT_taperKerb) < slack,
                string("the taper starts taperKerb in from the kerb, ") + c.what);
        require(onHalf(cp->site.officer()) && onHalf(cp->site.carSpot()),
                string("the officer and the patrol car on that half too, ") + c.what);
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
        require(answerStop(game, 60) && !game.police.checkpoint, "the stop over, the 検問 is taken down");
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

// The rotor's voice (SirenVoice with `rotor`): ROTOR_TONE_HZ, steady, by its zero crossings over 2 s (a 40 ms
// window as the siren's check uses holds one of its cycles).
void checkRotorVoice() {
    constexpr float rate = 48000;
    constexpr double window = 2;
    SirenVoice voice(rate, true);
    for (int i = 0; i < int(rate / 4); ++i)
        voice.next(1);
    int crossings = 0;
    float last = voice.next(1);
    for (int i = 1; i < int(window * rate); ++i) {
        const float sample = voice.next(1);
        crossings += (sample >= 0) != (last >= 0) ? 1 : 0;
        last = sample;
    }
    const float hz = float(crossings) / 2 / float(window);
    require(std::abs(hz - ROTOR_TONE_HZ) < ROTOR_TONE_HZ * .05f, "the rotor plays ROTOR_TONE_HZ, steady");
    SirenVoice nearer(rate, true);
    int faster = 0;
    float before = nearer.next(1.2f);
    for (int i = 1; i < int(window * rate); ++i) {
        const float sample = nearer.next(1.2f);
        faster += (sample >= 0) != (before >= 0) ? 1 : 0;
        before = sample;
    }
    require(faster > crossings, "the Doppler factor raises it as it comes");
}

// What Police::render puts in the frame and objectsFor draws of it, by day and by night: the 検問's pieces as
// props of their models (the red lamps lit by lights.x as checkpointLamp blinks), the officer standing in
// the dress of the month with the light in the hand of one of the baked poses, the helicopter's body,
// rotors and searchlight; at night on station, the searchlight's lens lit, turned to the car and its pool
// on the street, and none of that by day or on the way in. The rotor is heard while the helicopter is up,
// at the gain of a siren that far off, and not before nor once it is gone.
void checkStageThreeDrawn(const Catalog& catalog, const Assets& assets) {
    const auto city = checkpointCity({});
    const Scene scene(city, catalog, assets.textures, Scene::Usage::Inspect);
    {
        Game game(catalog, city);
        fresh(game);
        game.update(dt);
        require(!game.rotor() && !game.frame().heli && game.frame().props.empty(),
                "before stage 3 nothing of it is drawn or heard");
    }
    for (const bool dark : {false, true}) {
        const string when = dark ? " (night)" : " (day)";
        Game game(catalog, city);
        game.prefs.clock = dark ? 21.25f : 13.f;
        toStageThree(game, city);
        require(Police::night(game) == dark, "the fixture: the hour" + when);
        const auto& cp = *game.police.checkpoint;
        auto frame = game.frame();
        std::map<string, int> props;
        for (const auto& prop : frame.props) {
            ++props[prop.model];
            const bool isLamp = prop.model == "checkpointLamp";
            const float glow = isLamp ? checkpointLamp(double(game.seconds) * 1000) : 0.f;
            require(prop.lights.x == glow,
                    "the red lamps glow as checkpointLamp blinks, nothing else" + when);
        }
        require(props["checkpointCone"] == int(CHECKPOINT_LAYOUT_taperCones) + 2 &&
                    props["checkpointConeBar"] == 1 && props["checkpointSign"] == 1 &&
                    props["checkpointLamp"] == 2 && props.size() == 4,
                "the frame puts down the cones, the bar, the board and the two lamps" + when);
        const string dress = string("officer-") + name(cp.dress);
        const auto officer = std::ranges::find(frame.walkers, dress, &WalkerPose::model);
        require(officer != frame.walkers.end() && officer->wave >= 0 && officer->wave < wavePoses &&
                    officer->glow == batonLight(dark) && distance(officer->p, cp.site.officer()) < 1e-3f,
                "the officer stands in the dress of the month, waving, the light as bright as the hour says" +
                    when);
        require(frame.heli && !frame.heli->searchlight && !frame.spotlight && frame.heli->lights.w == 0,
                "the helicopter on its way in is drawn, its searchlight off" + when);
        // From beside the officer: the walkers and the props are drawn within their reach of the eye.
        frame.camera.eye = xyz(cp.site.officer() - cp.site.along * 8, cp.officerHeight + 2);
        Instances objects;
        objectsFor(objects, scene, city, frame, assets.textures);
        const string upper = dress + "-upper-" + std::to_string(officer->wave);
        require(std::ssize(objects[dress]) == 1 && std::ssize(objects[upper]) == 1,
                "objectsFor draws the officer and the upper body of that pose" + when);
        require(std::ssize(objects["checkpointBaton"]) == 1 &&
                    objects["checkpointBaton"].front().lights.x == officer->glow,
                "and the light in the hand, glowing" + when);
        require(std::ssize(objects["checkpointCone"]) == props["checkpointCone"] &&
                    std::ssize(objects["checkpointLamp"]) == 2 &&
                    std::ssize(objects["checkpointSign"]) == 1 &&
                    std::ssize(objects["checkpointConeBar"]) == 1,
                "and every piece of the 検問" + when);
        for (const string part : {"heliBody", "heliMainRotor", "heliTailRotor", "heliSearchlight"})
            require(std::ssize(objects[part]) == 1, "and the helicopter's " + part + when);

        require(runUntil(game, 30, [&] { return game.police.heli.state == HeliState::orbit; }),
                "the fixture: on station" + when);
        frame = game.frame();
        const bool pool = frame.spotlight.has_value() && frame.heli && frame.heli->searchlight.has_value();
        require(pool == dark, "on station the searchlight shines on the car at night only" + when);
        require(frame.heli && frame.heli->lights.w == (dark ? HELI_LAMPS_lens : 0.f),
                "its lens lit at night only" + when);
        if (dark) {
            const Point lit{frame.spotlight->x, frame.spotlight->z};
            require(
                distance(lit, game.police.chase->lastSeen) < 1e-3f &&
                    std::abs(frame.spotlight->y - (frame.heli->searchlight->y + SPOT_RADIUS)) < 1e-3f &&
                    distance(Point{frame.heli->searchlight->x, frame.heli->searchlight->z}, lit) < 1e-3f,
                "the searchlight turned to where the car was last seen, its pool's lamp SPOT_RADIUS over it");
        }

        const auto& car = game.driver.car;
        const auto heard = game.police.rotor(car.p, car.height, heading(car.yaw), {});
        const auto& h = game.police.heli.position;
        const float d = std::hypot(distance(Point{h.x, h.z}, car.p), h.y - car.height);
        require(heard && std::abs(heard->distance - d) < 1e-2f && heard->gain == sirenGain(heard->distance) &&
                    std::abs(heard->hz - ROTOR_TONE_HZ * heard->doppler) < 1e-3f,
                "the rotor is heard as far off as the helicopter is, at a siren's gain" + when);
        require(game.rotor().has_value(), "and the game hears it" + when);
        game.police.end(game, End::escaped);
        require(runUntil(game, 120, [&] { return !game.police.heli.active(); }),
                "the fixture: the helicopter gone" + when);
        frame = game.frame();
        require(!game.rotor() && !frame.heli && !frame.spotlight && frame.props.empty() &&
                    std::ranges::find(frame.walkers, dress, &WalkerPose::model) == frame.walkers.end(),
                "once it is over nothing of it is drawn or heard" + when);
    }
}
} // namespace

void checkStageThree(const Catalog& catalog) {
    checkHeliFlight();
    checkCheckpointLayout();
    checkOfficerBody();
    checkCheckpointPlaced(catalog);
    checkCheckpointLanes(catalog);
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
    // The roadside stop's officer (B7): the 地域 dress, the 夏服 and the 白バイ's rider each stand, walk in
    // every baked pose (both bodies moving: the legs' pose differs from the standing model's) and write the
    // ticket; the 交通整理 dress, which only the 検問 wears, bakes none of it.
    const auto vertexSum = [&](const string& model) {
        F3 sum{};
        for (const auto& vertex : assets.models.at(model).vertices)
            sum += vertex.p;
        return sum;
    };
    for (const string model : {"officer-patrol", "officer-summer", "officer-rider"}) {
        for (const string& part : {model, model + "-rigid", model + "-upper-stand", model + "-upper-write"})
            require(assets.models.contains(part) && !assets.models.at(part).empty(),
                    "the stop's officer loads: " + part);
        for (int pose = 0; pose < walkPoses; ++pose)
            require(assets.models.contains(model + "-walk-" + std::to_string(pose)),
                    "every pose of the walk is baked: " + model);
        require(simd_length(vertexSum(model + "-walk-4") - vertexSum(model + "-walk-12")) > 1e-2f,
                "a quarter cycle and three quarters swing the limbs the other way: " + model);
        require(simd_length(vertexSum(model + "-upper-write") - vertexSum(model + "-upper-stand")) > 1e-2f,
                "writing the ticket raises the arms: " + model);
    }
    require(!assets.models.contains("officer-traffic-walk-0") &&
                !assets.models.contains("officer-traffic-rigid"),
            "the 交通整理 dress bakes no walk");
    // The lamps read as the lamps the instance's lights light (Assets.cpp propLampOf): the helicopter's four
    // kinds, the 検問's red lamps and the officer's light; the board's face is its painted layer and does
    // not glow on its own (pursuitScene.ts: a plain material with the picture as its map).
    const auto kinds = [&](const string& part) {
        std::set<uint32_t> out;
        for (const auto& vertex : assets.models.at(part).vertices)
            out.insert(vertex.kind);
        return out;
    };
    std::set<uint32_t> heli;
    for (const string part : {"heliBody", "heliMainRotor", "heliTailRotor", "heliSearchlight"})
        heli.merge(kinds(part));
    for (const auto lamp : {PropLampX, PropLampY, PropLampZ, PropLampW})
        require(heli.contains(uint32_t(lamp)), "the helicopter's lamps each read as their PropLamp");
    require(kinds("checkpointLamp").contains(uint32_t(PropLampX)) &&
                kinds("checkpointBaton").contains(uint32_t(PropLampX)),
            "the red lamps and the officer's light glow by lights.x");
    const auto& board = assets.models.at("checkpointSign").vertices;
    const bool painted = std::ranges::any_of(board, [](const Vertex& v) { return v.texture != 0; });
    const bool glowing = std::ranges::any_of(board, [](const Vertex& v) {
        return v.kind == uint32_t(Sign) || v.kind == uint32_t(LitSign) || v.kind == uint32_t(Light);
    });
    require(painted && !glowing, "the board's face shows its picture and gives no light of its own");
    checkRotorVoice();
    checkStageThreeDrawn(catalog, assets);
}
