#include "Checks.hpp"
#include "Game.hpp"

using namespace tokyo;
namespace {
constexpr float dt = 1.f / Game::frequency;

void checkPower() {
    Driver car, taxi;
    taxi.car.model = "taxi";
    require(car.mass() == 1450.5f && taxi.mass() == 1480.5f, "one adult in either car");
    for (int i = 0; i < 8 * Game::frequency; ++i) {
        car.advance({1}, dt, 0);
        taxi.advance({1}, dt, 0);
    }
    require(car.speed > taxi.speed + 2 && taxi.speed > 19, "the taxi has less power at speed");
    for (int i = 0; i < 30 * Game::frequency; ++i)
        car.advance({1}, dt, 0);
    require(car.speed * 3.6f > 109 && car.speed * 3.6f <= 110.001f, "the level road speed governor");
}

void checkBraking() {
    for (float rain : {0.f, .36f, 1.f}) {
        const float grip = 1 - .22f * rain;
        const auto brake = [&](float turn) {
            Driver d;
            d.speed = 80 / 3.6f;
            float travel = 0;
            for (int i = 0; i < 6 * Game::frequency && d.groundSpeed() > .001f; ++i) {
                const auto before = d.velocity(), p = d.car.p;
                d.advance({0, 1, turn}, dt, rain);
                const float combined = length(d.velocity() - before) / dt;
                require(combined <= 8.9f * grip + .005f,
                        "braking and cornering together stay inside the tyre friction circle");
                require(d.speed >= 0, "braking stops before engaging reverse");
                travel += distance(d.car.p, p);
            }
            require(d.groundSpeed() <= .001f, "full service brake brings the car to rest");
            return travel;
        };
        const float v = 80 / 3.6f;
        require(std::abs(brake(0) - v * v / (2 * 8 * grip)) < .02f,
                "straight braking integrates the stopping distance through the last fraction of a tick");
        for (float turn : {-.5f, .2f, 1.f})
            brake(turn);
    }
}

void checkGrade(City& city) {
    auto& road = city.graph.roads.front();
    const auto drive = [&](float slope, float speed, Controls input) {
        road.y0 = road.a.z * slope;
        road.y1 = road.b.z * slope;
        Driver d;
        d.speed = speed;
        d.updateBody(city, dt);
        for (int i = 0; i < Game::frequency; ++i) {
            d.advance(input, dt, 0);
            d.updateBody(city, dt);
        }
        return d.speed;
    };
    for (const Controls input : {Controls{}, Controls{1}, Controls{0, 1}}) {
        const auto up = drive(.1f, 12, input);
        const auto down = drive(-.1f, 12, input);
        require(down - up > 1.7f && down - up < 2.1f, "gravity acts on both slopes under all pedals");
    }
    for (float slope : {-.16f, .16f}) {
        require(drive(slope, 0, {0, 0, 0, true}) == 0, "the parking brake holds on an incline");
        require(drive(slope, 0, {}) == 0, "idle at a spawn is stable even on a slope");
    }
    road.y0 = road.y1 = 0;
}

void checkGripRecovery() {
    for (float rain : {0.f, 1.f}) {
        for (float grade : {-.18f, 0.f, .18f}) {
            for (float turn : {-.75f, .25f, .5f, 1.f}) {
                Driver d;
                d.speed = 30.f;
                d.grade = grade;
                for (int i = 0; i < 10 * Game::frequency; ++i) {
                    const float steer = i < 5 * Game::frequency ? turn : i < 7 * Game::frequency ? -turn : 0;
                    d.advance({1, 0, steer}, dt, rain);
                    require(d.speed >= 0 && std::abs(d.lateralSpeed) < 3,
                            "a high-speed change of direction cannot sustain a sideways spin");
                }
                require(std::abs(d.yawRate) < .001f && std::abs(d.lateralSpeed) < .002f,
                        "releasing the wheel settles the yaw and slip");
            }
            Driver cruise;
            cruise.speed = 12;
            cruise.grade = grade;
            for (int i = 0; i < 5 * Game::frequency; ++i) {
                cruise.follow(12, 0, dt, rain);
                require(std::abs(cruise.speed - 12) < .005f,
                        "a feasible constant speed is maintained on either slope without pedal hunting");
            }
        }
    }
}

void checkParking() {
    Driver d;
    for (int i = 0; i < Game::frequency; ++i)
        d.advance({0, 1, 1, true}, dt, 0);
    require(d.speed == 0, "reverse cannot push through the parking brake");
    for (int i = 0; i < 40; ++i)
        d.advance({0, 1, 1}, dt, 0);
    require(d.speed == 0, "time spent on the parking brake does not prime reverse");
    for (int i = 0; i < 4 * Game::frequency; ++i) {
        d.advance({0, 1, 1}, dt, 0);
        const bool inReverse = i > Game::frequency / 2;
        if (inReverse)
            require(!d.braking && d.yawRate < 0, "a reversing turn never switches itself back to braking");
    }
    require(d.speed < -5 && d.speed >= -6.01f, "reverse reaches its governed speed at full lock");
    d.halt();
    require(d.groundSpeed() == 0 && d.yawRate == 0 && d.brakeHeld == 0, "leaving the car clears motion");

    d.speed = -4;
    d.advance({0, 1}, dt, 0);
    require(d.braking && d.speed > -4,
            "braking while knocked backwards slows the car before selecting reverse");
    d = {};
    for (int i = 0; i < Game::frequency * 2; ++i)
        d.advance({.1f}, dt, 0);
    require(d.car.p.z > 0 && d.speed > .1f && d.speed < 1,
            "a light accelerator input permits parking at a crawl");
}

void checkImpactSpeeds() {
    for (float rain : {0.f, 1.f})
        for (float grade : {-.22f, 0.f, .22f})
            for (float speed : {-25.f, -7.f, 32.f, 42.f})
                for (Controls controls : {Controls{1}, Controls{0, 1}, Controls{0, 0, 0, true}, Controls{}}) {
                    Driver d;
                    d.speed = speed;
                    d.grade = grade;
                    d.lateralSpeed = -3;
                    d.yawRate = .8f;
                    d.steering = 1;
                    const Point before = d.velocity();
                    d.advance(controls, dt, rain);
                    const float normal = 1 / std::sqrt(1 + grade * grade);
                    const auto grip = 8.9f * (1 - rain * .22f) * normal;
                    const Point force =
                        (d.velocity() - before) / dt + Point{0, physics::gravity * grade * normal};
                    require(length(force) < grip + .002f,
                            "a post-impact speed outside the gear range cannot create a braking spike");
                }
}

void checkMergeFromActualPosition() {
    Traffic traffic;
    auto& other = traffic.cars.emplace_back();
    other.pose.p = {-5.25f, -.38f};
    other.pose.yaw = yawOf({1, .05f});
    Guidance guide;
    guide.route.append({-2.8f, -.72f});
    guide.route.append({-6.2f, 10});
    guide.route.append({-12, 18});
    Pose car;
    car.yaw = -.113f;
    const auto safe = [&] { return traffic.safeSpeed(car, 0, 2.16f, nullptr, &guide); };
    require(safe() > 1, "a crossing vehicle yielding alongside is clear of the actual departure path");
    other.pose.p = {-2.9f, 3.2f};
    require(safe() == 0, "a crossing vehicle blocking the departure still prevents moving off");
}

void checkWheels() {
    for (int sign : {-1, 1}) {
        Pose car;
        const float radius = 6 * sign, turn = .08f * sign;
        car.steer = std::atan(physics::wheelbase / radius);
        car.rollWheels(radius * turn, Wheel::axle * turn, turn);
        for (size_t i = 0; i < car.wheels.size(); ++i) {
            const auto& wheel = car.wheels[i];
            const auto [x, z] = Wheel::hubs[i];
            const float travel = std::hypot(radius - x, z + Wheel::axle) * std::abs(turn);
            require(std::abs(wheel.spin * physics::wheelRadius - travel) < .0001f,
                    "the four tyres roll along their own arcs");
            const bool front = z > 0;
            if (front)
                require(std::abs(physics::wheelbase / std::tan(wheel.steer) + x - radius) < .0001f,
                        "the steering axes meet at the centre of the turn");
            else
                require(wheel.steer == 0, "the rear axle does not steer");
        }
        const auto previous = car.wheels;
        car.rollWheels(.15f, 0, 0, true);
        require(car.wheels[2].spin == previous[2].spin && car.wheels[3].spin == previous[3].spin &&
                    car.wheels[0].spin != previous[0].spin && car.wheels[1].spin != previous[1].spin,
                "the parking brake locks only the rear wheels");
    }
}

void checkSuspension() {
    auto city = straightRoad(300);
    auto& road = city.graph.roads.front();
    for (float slope : {0.f, .1f, -.1f, .18f}) {
        road.y0 = road.a.z * slope;
        road.y1 = road.b.z * slope;
        Driver d;
        d.updateBody(city, 0);
        for (int i = 0; i < 12 * Game::frequency; ++i) {
            const float t = i * dt;
            const auto input = t < 5   ? Controls{1}
                               : t < 7 ? Controls{.6f, 0, .65f}
                               : t < 8 ? Controls{0, 1, .55f}
                                       : Controls{0, 0, 0, true};
            d.advance(input, dt, 0);
            d.updateBody(city, dt);
            const auto& car = d.car;
            const auto root = pose(car.p, car.height + physics::rideHeight, car.yaw);
            const auto body = simd_mul(root, car.tilt());
            for (size_t j = 0; j < car.wheels.size(); ++j) {
                const auto hub = transform(body, car.hub(j));
                const float surface = road.height({hub.x, hub.z}) + road.pavementLift();
                const float gap = (hub.y - surface) / std::sqrt(1 + slope * slope) - physics::wheelRadius;
                require(std::abs(gap) < .001f,
                        "tyre contact follows a plane throughout steering and braking");
            }
        }
    }
}

void checkDeckSupport() {
    City city;
    Road upper;
    upper.a = {0, -50};
    upper.b = {0, 0};
    upper.width = 8;
    upper.deck = true;
    upper.y0 = upper.y1 = 12;
    Road lower;
    lower.a = {-20, 1};
    lower.b = {20, 1};
    lower.width = 6;
    city.graph.build({upper, lower});
    city.indexRoadSurfaces();
    Driver d;
    d.car.p = {0, -.12f};
    d.car.height = 12;
    d.layer = 1;
    d.updateBody(city, 0);
    require(d.layer == 1 && d.car.height > 12 && d.grade == 0 && d.bank == 0,
            "an axle over the edge of a deck cannot pull the vehicle onto the road below");
    d.car.height = 0;
    d.layer = 0;
    d.updateBody(city, 0);
    require(d.layer == 0 && d.car.height < .1f && d.grade == 0,
            "an overhead deck does not lift a street vehicle");
}

void checkJunctionSupport() {
    City city;
    Road avenue;
    avenue.a = {0, -40};
    avenue.b = {0, 40};
    avenue.width = 24;
    avenue.y0 = avenue.y1 = .3f;
    Road side;
    side.a = {-16, 0};
    side.b = {16, 0};
    side.width = 4.3f;
    city.graph.build({avenue, side});
    city.indexRoadSurfaces();
    Driver d;
    d.car.p = {10, -6};
    d.speed = 6;
    d.updateBody(city, 0);
    for (int i = 0; i < 2 * Game::frequency; ++i) {
        d.follow(6, 0, dt, 0);
        d.updateBody(city, dt);
        require(std::abs(d.car.height - (avenue.y0 + avenue.pavementLift())) < .001f,
                "the lower intersecting road cannot drop the body through the main street");
    }
}

void checkCrossfall() {
    for (float bank : {-.12f, .12f}) {
        Driver d;
        d.bank = bank;
        for (int i = 0; i < Game::frequency; ++i)
            d.advance({0, 0, 1, true}, dt, 0);
        require(d.car.p == Point{} && d.groundSpeed() == 0, "a parked car does not slide down a bank");
        d.steering = 0;
        d.speed = 13;
        for (int i = 0; i < Game::frequency; ++i)
            d.follow(13, 0, dt, 0);
        require(d.car.p.x * bank < 0 && std::abs(d.car.p.x) < .35f,
                "tyres resist but do not invert the downhill drift on a cross slope");
    }
}

void checkReload(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.setScreen(Screen::Road);
    game.prefs.traffic = false;
    auto& d = game.driver;
    d.car.p = {0, 12};
    d.car.height = .095f;
    d.car.roll = -.03f;
    d.verticalSpeed = -.5f;
    auto next = straightRoad();
    game.changeCity(next);
    require(d.car.height == .095f && d.car.roll == -.03f && d.verticalSpeed == -.5f,
            "reloading an unchanged road preserves suspension displacement and momentum");
    auto elevated = straightRoad();
    auto& road = elevated.graph.roads.front();
    road.y0 = road.y1 = 15;
    game.changeCity(elevated);
    require(std::abs(d.car.height - (15 + road.pavementLift())) < .001f && d.verticalSpeed == 0,
            "a changed elevation places the chassis on the new surface without a launch impulse");
}

void checkPositionPrecision() {
    const auto travel = [](Point start, float yaw) {
        Driver d;
        d.car.p = start;
        d.car.yaw = yaw;
        d.speed = .05f;
        for (int i = 0; i < 10 * Game::frequency; ++i)
            d.follow(.05f, 0, dt, 0);
        return d.car.p - start;
    };
    for (float yaw : {0.f, .47f, -1.8f, pi}) {
        const auto reference = travel({}, yaw);
        require(std::abs(length(reference) - .5f) < .002f, "a car at walking crawl still moves");
        for (Point p : {Point{5000, 10000}, Point{-14000, -18000}}) {
            require(distance(reference, travel(p, yaw)) < .002f,
                    "the metres travelled at low speed do not depend on the city's origin");
        }
    }
}

void checkFramePacing(const Catalog& catalog, const City& city) {
    const auto drive = [&](int hz) {
        Game g(catalog, city);
        g.setScreen(Screen::Road);
        g.prefs.traffic = g.prefs.rules = false;
        g.traffic = {};
        g.driver = {};
        g.keys.throttle = .7f;
        for (int i = 0; i < hz; ++i)
            g.update(1.f / hz);
        g.keys = {0, .5f, -.25f};
        for (int i = 0; i < hz; ++i)
            g.update(1.f / hz);
        require(g.ticks == 2 * Game::frequency, "two seconds of input always produce 240 physics ticks");
        return g.driver.car;
    };
    const auto reference = drive(Game::frequency);
    for (int hz : {10, 15, 24, 30, 40, 50, 60, 75, 90, 100, 144, 165, 240}) {
        const auto car = drive(hz);
        require(car.p == reference.p && car.yaw == reference.yaw && car.wheels == reference.wheels,
                "frame grouping preserves the path, heading and wheel rotation");
    }
}

void checkBends() {
    for (float rain : {0.f, 1.f}) {
        for (float angle : {pi / 2, -pi / 2}) {
            const auto slow = bendTrial(6, 3, angle, rain);
            const auto fast = bendTrial(140, 23, angle, rain);
            for (const auto& bend : {slow, fast}) {
                require(bend.complete && bend.peakError < .5f,
                        "the centre follows each half of a reversing curve within half a metre");
                require(bend.peakSteerRate < .9f, "the front wheels turn progressively through the apex");
            }
        }
    }
    Driver d;
    d.speed = 1;
    Guidance guide;
    require(d.steerTowards(guide) == 0, "an empty path supplies no steering input");
    guide.route.append({0, -15});
    guide.route.append({0, .04f});
    guide.along = 15;
    d.car.p = {.002f, 0};
    require(std::abs(d.steerTowards(guide)) < .01f,
            "the steering does not flip when the stopping point is inside the reaction distance");
}

void checkRouteCursor() {
    Route trace;
    for (const Point p : Ring{{0, 0}, {0, 2}, {3, 6}, {3, 12}})
        trace.append(p);
    size_t cursor = 42;
    for (float s : {-5.f, 0.f, 1.f, 2.f, 2.25f, 7.f, 6.f, 12.75f, 20.f, .1f}) {
        const Point expected = s <= 2   ? Point{0, std::max(0.f, s)}
                               : s <= 7 ? mix(Point{0, 2}, Point{3, 6}, (s - 2) / 5)
                                        : Point{3, std::min(12.f, s - 1)};
        require(distance(trace.sample(s, cursor), expected) < .0001f &&
                    trace.sample(s) == trace.sample(s, cursor),
                "a preview cursor handles segment boundaries, jumps, and reverse sampling");
    }
}

void checkWidthChanges() {
    for (int side = 0; side <= 75; ++side) {
        Graph graph;
        const Point middle{100, 0};
        const Point delta{100, float(side)};
        const auto add = [&](Point a, Point b, float width) {
            Road road;
            road.a = a;
            road.b = b;
            road.width = width;
            graph.roads.push_back(road);
        };
        add({}, middle, 6);
        add(middle, middle + delta, 10);
        add(middle + delta, middle + delta * 2, 6);
        const auto route = graph.trace({{0, 1}, {1, 1}, {2, 1}}, 0, length(delta));
        for (size_t i = 1; i < route.path.size(); ++i)
            require(route.path[i].x > route.path[i - 1].x,
                    "a width change on collinear legs never causes the lane to fold backwards");
    }
}

void checkEndOfRoad(const Catalog& catalog) {
    auto city = straightRoad();
    const auto& road = city.graph.roads.front();
    const auto start = road.lanePoint(1, road.length() - 95);
    const auto finish = road.lanePoint(1, road.length());
    struct Stop {
        float gap;
        bool timed, arrival;
    };
    for (auto [gap, timed, arrival] :
         {Stop{75, false, true}, Stop{250, false, false}, Stop{12, true, true}, Stop{35, true, false}}) {
        Game game(catalog, city);
        game.prefs.traffic = false;
        game.traffic = {};
        game.reset(start, road.direction());
        game.setScreen(Screen::Road);
        game.guideTo({finish + road.direction() * gap, "終点", "point", ""}, timed);
        game.action(Action::Pilot);
        require(game.automatic, "the approach to the last available road can be driven");
        float peak = 0;
        for (int tick = 0; tick < 45 * Game::frequency && game.automatic; ++tick) {
            const float before = game.driver.groundSpeed();
            game.update(dt);
            peak = std::max(peak, game.driver.groundSpeed());
            require(before - game.driver.groundSpeed() < .1f,
                    "the pilot brakes progressively before handing control back");
        }
        require(peak > 8 && !game.automatic && distance(game.position(), finish) < 2 &&
                    game.driver.groundSpeed() < .01f,
                "a partial route ends at rest even when the next leg cannot be planned");
        require(game.record.trips == int(arrival) && bool(game.mission) == !arrival,
                "only an untimed trip accepts the longer walk from the last road");
    }
}

void checkGridlock(const Catalog& catalog) {
    auto city = straightRoad();
    const auto& road = city.graph.roads.front();
    Game game(catalog, city);
    game.prefs.traffic = false;
    game.reset(road.lanePoint(1, 200), road.direction());
    game.traffic = {};
    game.traffic.replenish = 1000;
    game.prefs.traffic = true;
    game.setScreen(Screen::Road);
    game.guideTo({road.lanePoint(1, 500), "終点", "point", ""});
    game.action(Action::Pilot);
    auto& lead = game.traffic.cars.emplace_back();
    lead.parked = true;
    lead.pose = game.driver.car;
    lead.pose.p += game.direction() * 5.5f;
    const auto wait = [&](int cycles) {
        for (int i = 0; i < cycles * Signal::longestCycle() * Game::frequency; ++i)
            game.update(dt);
    };
    wait(2);
    require(game.automatic && game.driver.groundSpeed() == 0,
            "an ordinary queue can wait through more than one signal cycle");
    game.action(Action::Pilot);
    game.action(Action::Pilot);
    wait(2);
    require(game.automatic, "restarting the pilot starts a new wait");
    game.traffic.cars.front().pose.p += game.direction() * 45;
    for (int tick = 0; tick < Game::frequency / 2; ++tick)
        game.update(dt);
    require(game.driver.speed > .5f, "a clearing queue releases the brakes");
    game.traffic.cars.front().pose.p = game.position() + game.direction() * 5.8f;
    wait(2);
    require(game.automatic && game.driver.groundSpeed() == 0,
            "two shorter waits separated by driving do not trigger handover");
    wait(2);
    require(!game.automatic && game.driver.groundSpeed() == 0 && game.mission && game.record.trips == 0 &&
                game.tickets.empty(),
            "a persistent traffic block hands control back at rest without claiming arrival");
    game.traffic.cars.clear();
    game.action(Action::Pilot);
    // 発進 from the kerb: SIGNAL_LEAD of 合図 to the right before moving (autoDriver.ts moveOff).
    for (int i = 0; i < int((law::signalLeadS + 1) * Game::frequency); ++i)
        game.update(dt);
    require(game.automatic && game.driver.speed > 1, "the driver can resume the same trip once clear");
}

void checkLostRoute(const Catalog& catalog) {
    Mission timed;
    timed.seconds = 90;
    timed.destination.p = {0, 100};
    Mission::Approach leg{{}, {0, 1}, {0, 65}, 0, 0};
    require(!timed.repeats(leg), "a timed mission initially follows a partial approach");
    leg.odometer = 400;
    require(timed.repeats(leg), "the last 35 metres of a timed trip still require a new approach");
    leg.end.z = 90;
    require(!timed.repeats(leg), "a newly reachable destination ends the partial approach");
    auto city = straightRoad();
    const auto& road = city.graph.roads.front();
    const auto start = road.lanePoint(1, 100);
    const auto finish = road.lanePoint(1, road.length());
    City unmapped;
    for (bool lost : {false, true}) {
        Game game(catalog, city);
        game.prefs.traffic = false;
        game.traffic = {};
        game.reset(start, road.direction());
        game.setScreen(Screen::Road);
        game.guideTo({finish + road.direction() * 500, "終点", "point", ""});
        game.action(Action::Pilot);
        game.changeCity(city);
        require(game.automatic && game.mission->approaches.size() == 1,
                "repeated surveys at the same stop are one approach");
        game.driver.speed = 15;
        game.dayDistance += 1200;
        game.changeCity(lost ? unmapped : city);
        require(game.automatic && game.driver.speed == 15,
                "losing a route or returning to the same approach does not cut power at speed");
        for (int i = 0; i < 7 * Game::frequency && game.automatic; ++i) {
            const float before = game.driver.speed;
            game.update(dt);
            require(before - game.driver.speed < .1f, "a pilot handover uses the normal braking envelope");
        }
        const auto travel = distance(game.position(), start);
        require(!game.automatic && game.driver.groundSpeed() < .01f && travel > 13 && travel < 45 &&
                    game.record.trips == 0,
                "the car stops before returning control and cannot claim a distant destination");
    }
}

void checkCurveReload() {
    City city;
    Road road;
    road.a = {0, -25};
    road.b = {0, 120};
    road.width = 21;
    road.limit = 50;
    road.forward = road.backward = 3;
    city.graph.build({road});
    city.indexRoadSurfaces();
    const Point lane = road.lanePoint(1, 25);
    Pose car;
    car.p = lane + Point{-3.f, 0};
    car.yaw = .51f;
    const auto reload = [&](bool diverge) {
        Guidance g;
        for (int z = 0; z <= 30; ++z) {
            const float left = std::max(0.f, 1 - z / 10.f);
            const float x = diverge ? -3.f + .55f * z : -3 * left * left;
            g.route.append(lane + Point{x, float(z)}, {999, 1});
        }
        g.planDrive(city, car, 0, std::nullopt);
        return g;
    };
    const auto joined = reload(false);
    require(distance(joined.route.path.front(), car.p) < .01f &&
                dot(joined.direction(), heading(car.yaw)) > .99f,
            "the replanned route keeps the entry angle while the driver finishes the turn");
    for (const auto step : joined.route.source)
        require(step == Step{0, 1}, "a retained curve refers only to the fresh road graph");
    require(distance(reload(true).route.path.front(), lane) < .01f,
            "a turn towards a different street is not retained");
    city.addWall(lane + Point{-3, 2}, lane + Point{-2, 2}, -1, 3);
    require(distance(reload(false).route.path.front(), lane) < .01f,
            "a wall found in the new survey disqualifies the old curve");
}

void checkParallelLanes(const Catalog& catalog) {
    Road avenue;
    avenue.a = {0, -100};
    avenue.b = {0, 100};
    avenue.width = 14;
    avenue.forward = avenue.backward = 2;
    avenue.limit = 50;
    Road access;
    access.a = {8, -100};
    access.b = {8, 100};
    access.width = 6.4f;
    access.limit = 30;
    const auto drive = [&](Point position, float height) {
        City city;
        avenue.y0 = avenue.y1 = height;
        city.graph.build({avenue, access});
        city.indexRoadSurfaces();
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = position;
        g.driver.speed = 7;
        for (int i = 0; i < 3 * Game::frequency; ++i)
            g.update(dt);
        return std::pair(g.limit, g.tickets.empty() ? string{} : g.tickets.front().name);
    };
    const auto outsideLane = avenue.lanePoint(1, 70);
    require(drive(outsideLane, 0) == std::pair(50, string{}),
            "the outer lane of a wide avenue keeps its own speed limit beside a parallel street");
    require(drive(access.lanePoint(-1, 100), 0).second == charge(law::Kind::keepLeft).name,
            "the opposite lane of the side street still incurs a ticket");
    require(drive(outsideLane, 6).second == charge(law::Kind::keepLeft).name,
            "a parallel road above the car cannot explain its position on the wrong side");
}

// Leaving the carriageway stops every street rule's condition, as the Web rules see no road there.
void checkStreetRulesOffRoad(const Catalog& catalog) {
    Road road;
    road.a = {0, -200};
    road.b = {0, 200};
    road.width = 9;
    road.limit = 10;
    City city;
    city.graph.build({road});
    city.indexRoadSurfaces();
    for (const bool leaves : {false, true}) {
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = road.lanePoint(1, 20);
        g.driver.speed = 9;
        const auto drive = [&](float seconds) {
            for (int i = 0; i < int(seconds * Game::frequency); ++i) {
                g.driver.speed = 9;
                g.update(dt);
            }
        };
        drive(2);
        if (leaves) {
            g.driver.car.p += Point{60, 0};
            drive(.5f);
            g.driver.car.p += Point{-60, 0};
        }
        drive(2);
        const bool booked = !g.tickets.empty();
        require(booked == !leaves, leaves ? "2 s over the limit, off the road, then 2 s again is not 3 s held"
                                          : "4 s over the limit on the road is booked");
    }
}

// Straight through a crossroads whose cross street is closed: not 通行禁止違反.
void checkClosedCrossStreet(const Catalog& catalog) {
    Road arm;
    arm.width = 9;
    arm.limit = 30;
    vector<Road> roads;
    for (const Point end : {Point{0, -150}, Point{0, 150}, Point{-150, 0}, Point{150, 0}}) {
        arm.a = {0, 0};
        arm.b = end;
        arm.closure = end.z == 0 ? 1 : 0;
        roads.push_back(arm);
    }
    City city;
    city.graph.build(roads);
    city.indexRoadSurfaces();
    for (const float mps : {3.f, 5.f}) {
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        // The south arm runs from the junction south; its lane for driving north (sign -1).
        g.driver.car.p = roads[0].lanePoint(-1, 110);
        for (int i = 0; i < int(80 / mps * Game::frequency); ++i) {
            g.driver.speed = mps;
            g.update(dt);
        }
        require(g.driver.car.p.z > 30, "the car goes straight through the crossroads");
        require(g.tickets.empty(),
                "going straight through a junction with a closed cross street is not booked");
    }
    // The same closed arm driven along is booked, so the crossing above did meet a closed street.
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.prefs.rules = true;
    g.traffic = {};
    g.setScreen(Screen::Road);
    g.driver = {};
    g.driver.belt = true;
    g.driver.car.p = roads[3].lanePoint(1, 40);
    g.driver.car.yaw = yawOf(roads[3].direction());
    for (int i = 0; i < 3 * Game::frequency; ++i) {
        g.driver.speed = 5;
        g.update(dt);
    }
    require(!g.tickets.empty() && g.tickets.front().kind == law::Kind::closedRoad,
            "driving along the closed cross street is 通行禁止違反");
}

// The outer lane of a wide avenue straight through a junction where a closed one-way street comes in
// at 37° and is cut in two just inside it (有楽町一丁目's shape): the car's centre lies nearer the
// second piece, run against, than its own centre line 8 m off, yet it is in the junction, not on
// that street. Neither 通行禁止違反 nor 一方通行の逆走.
void checkWideJunctionPieces(const Catalog& catalog) {
    const Point north{0, 1};
    Road avenue;
    avenue.forward = avenue.backward = 3;
    avenue.limit = 60;
    avenue.width = 20.5f;
    avenue.a = {0, -150};
    avenue.b = {0, 0};
    Road beyond = avenue;
    beyond.width = 38;
    beyond.a = {0, 0};
    beyond.b = {0, 150};
    // The closed street comes in from the side of the northbound outer lane, one way into the junction.
    const Point out = unit(left(north) * .6f + north * .8f);
    Road closed;
    closed.width = 20;
    closed.limit = 30;
    closed.forward = 1;
    closed.backward = 0;
    closed.closure = 1;
    closed.a = out * 5;
    closed.b = {0, 0};
    Road closedFar = closed;
    closedFar.a = out * 90;
    closedFar.b = out * 5;
    City city;
    city.graph.build({avenue, beyond, closed, closedFar});
    city.indexRoadSurfaces();
    const auto drive = [&](Point from, Point facing, float seconds) {
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = from;
        g.driver.car.yaw = yawOf(facing);
        for (int i = 0; i < int(seconds * Game::frequency); ++i) {
            g.driver.speed = 5;
            g.update(dt);
        }
        return g.tickets;
    };
    const Point outerLane = avenue.lanePoint(1, 120, 0);
    const auto crossing = drive(outerLane, north, 16);
    require(std::abs(outerLane.x) > 8, "the car keeps the avenue's outer lane, 8 m off its centre line");
    require(crossing.empty(),
            "straight through a wide junction past a closed one-way street cut inside it is not booked");
    // The far piece driven against, out of the junction's reach, is booked as both: the crossing above
    // did run the car over a closed one-way street.
    const auto against = drive(out * 50, out, 3);
    const auto booked = [&](law::Kind kind) {
        return std::any_of(against.begin(), against.end(), [&](const Ticket& t) { return t.kind == kind; });
    };
    require(booked(law::Kind::noEntry) && booked(law::Kind::closedRoad),
            "the closed one-way street driven against away from the junction is booked as both");
}

// A right turn into a 3+3 street whose neighbour forks off the junction 37° away (the roads around
// 35.6604 N 139.7047 E as the recorded survey builds them): through the turn the car's centre is
// right of the neighbour's centre line and nearly along it, a piece past the junction's node. The
// autopilot keeps left of its own street, so it is not 通行区分違反.
void checkTurnBesideFork(const Catalog& catalog) {
    struct Piece {
        Point a, b;
        float width, survey;
        int forward, backward, limit;
        float median;
    };
    const Piece pieces[] = {
        {{-36.57f, -38.71f}, {-25.59f, -30.94f}, 9.00f, 16.00f, 1, 1, 40, 0.00f}, // the street turned from
        {{-25.59f, -30.94f}, {-14.78f, -22.92f}, 8.75f, 16.00f, 1, 1, 40, 0.00f},
        {{-14.78f, -22.92f}, {-3.59f, -12.96f}, 7.50f, 16.00f, 1, 1, 60, 0.00f},
        {{-3.59f, -12.96f}, {7.90f, -3.26f}, 7.50f, 16.00f, 1, 1, 60, 0.00f},
        {{-7.91f, -0.12f}, {7.90f, -3.26f}, 18.00f, 25.00f, 3, 3, 60, 0.00f}, // the street turned into
        {{-23.68f, 3.16f}, {-7.91f, -0.12f}, 18.00f, 25.00f, 3, 3, 60, 0.00f},
        {{-39.43f, 6.43f}, {-23.68f, 3.16f}, 18.00f, 25.00f, 3, 3, 60, 0.00f},
        {{-54.35f, 10.41f}, {-39.43f, 6.43f}, 13.88f, 25.00f, 2, 2, 40, 0.00f},
        {{7.90f, -3.26f}, {3.07f, 2.19f}, 22.29f, 30.00f, 3, 3, 60, 1.79f}, // the fork beside it
        {{3.07f, 2.19f}, {-6.17f, 12.92f}, 22.48f, 30.00f, 3, 3, 60, 1.98f},
        {{-6.17f, 12.92f}, {-13.93f, 22.11f}, 22.88f, 30.00f, 3, 3, 60, 2.38f},
        {{-13.93f, 22.11f}, {-21.53f, 31.43f}, 22.88f, 30.00f, 3, 3, 60, 2.38f},
        {{-21.53f, 31.43f}, {-29.29f, 40.62f}, 20.75f, 30.00f, 3, 3, 60, 2.38f},
        {{12.60f, -8.73f}, {7.90f, -3.26f}, 33.50f, 42.50f, 5, 5, 60, 0.00f}, // the avenue across
        {{25.13f, -18.41f}, {12.60f, -8.73f}, 28.50f, 42.50f, 5, 5, 60, 0.00f},
        {{37.17f, -28.72f}, {25.13f, -18.41f}, 28.50f, 42.50f, 5, 5, 60, 0.00f},
        {{7.90f, -3.26f}, {12.07f, 5.84f}, 7.50f, 16.00f, 1, 1, 60, 0.00f}, // the street ahead
        {{12.07f, 5.84f}, {16.24f, 15.01f}, 7.50f, 16.00f, 1, 1, 60, 0.00f},
        {{16.24f, 15.01f}, {24.49f, 24.89f}, 7.50f, 16.00f, 1, 1, 60, 0.00f},
        {{24.49f, 24.89f}, {32.94f, 34.62f}, 9.50f, 16.00f, 1, 1, 60, 0.00f},
    };
    vector<Road> roads;
    for (const auto& piece : pieces) {
        Road road;
        road.a = piece.a;
        road.b = piece.b;
        road.width = piece.width;
        road.surveyWidth = piece.survey;
        road.forward = piece.forward;
        road.backward = piece.backward;
        road.limit = piece.limit;
        road.median = piece.median;
        roads.push_back(road);
    }
    City city;
    city.graph.build(roads);
    city.indexRoadSurfaces();
    Game game(catalog, city);
    game.prefs.traffic = false;
    game.prefs.rules = true;
    game.traffic = {};
    game.reset(roads[1].lanePoint(1, 4), roads[1].direction());
    game.setScreen(Screen::Road);
    game.driver.belt = true;
    game.guideTo({mix(roads[7].a, roads[7].b, .5f), "終点", "point", ""});
    game.action(Action::Pilot);
    require(game.automatic, "the pilot takes the turn into the 3+3 street");
    for (int tick = 0; tick < 120 * Game::frequency && game.automatic; ++tick)
        game.update(dt);
    require(game.record.trips == 1, "the pilot arrives on the street it turned into");
    const bool keptLeft = std::none_of(game.tickets.begin(), game.tickets.end(),
                                       [](const Ticket& t) { return t.kind == law::Kind::keepLeft; });
    require(keptLeft, "the pilot turning in beside a fork is not booked for 右側通行");
}

// A jog across a wide street (the roads around 35.6958 N 139.7700 E, 秋葉原, as the recorded survey
// builds them): north up a 4.3 m one-way street, right onto 靖国通り (3+3, a median) and left off it
// 8 m on onto a 1+1 street of 9 m. The route is one curve that never turns back on itself, and in
// clear weather and in rain the autopilot keeps so far left of the street ahead that the 右側通行
// condition holds for under half of its time, and nothing is booked.
void checkJogAcrossAvenue(const Catalog& catalog) {
    struct Piece {
        Point a, b;
        float width, survey;
        int forward, backward, limit;
        float median;
    };
    const Piece pieces[] = {
        {{-32.67f, 2.95f}, {-16.71f, 3.97f}, 24.00f, 35.00f, 3, 3, 60, 2.80f}, // 靖国通り
        {{-16.71f, 3.97f}, {-4.09f, 4.60f}, 23.45f, 35.00f, 3, 3, 60, 2.95f},
        {{-4.09f, 4.60f}, {4.10f, 4.98f}, 23.40f, 35.00f, 3, 3, 60, 2.90f},
        {{4.10f, 4.98f}, {21.68f, 5.64f}, 23.88f, 35.00f, 3, 3, 60, 3.38f},
        {{21.68f, 5.64f}, {39.26f, 6.30f}, 23.88f, 35.00f, 3, 3, 60, 3.38f},
        {{-4.09f, 4.60f}, {1.63f, 20.79f}, 4.25f, 4.30f, 0, 1, 30, 0.00f}, // the one-way street from
        {{1.63f, 20.79f}, {7.34f, 36.99f}, 4.25f, 4.30f, 0, 1, 30, 0.00f},
        {{7.34f, 36.99f}, {13.25f, 53.11f}, 4.25f, 4.30f, 0, 1, 30, 0.00f},
        {{4.10f, 4.98f}, {-0.45f, -9.15f}, 7.50f, 9.00f, 1, 1, 40, 0.00f}, // the street ahead
        {{-0.45f, -9.15f}, {-5.03f, -23.26f}, 9.00f, 9.00f, 1, 1, 40, 0.00f},
        {{-5.03f, -23.26f}, {-9.61f, -37.37f}, 9.00f, 9.00f, 1, 1, 40, 0.00f},
        {{-9.61f, -37.37f}, {-14.18f, -51.47f}, 9.00f, 9.00f, 1, 1, 40, 0.00f},
        {{-14.18f, -51.47f}, {-18.75f, -65.57f}, 9.00f, 9.00f, 1, 1, 40, 0.00f},
    };
    vector<Road> roads;
    for (const auto& piece : pieces) {
        Road road;
        road.a = piece.a;
        road.b = piece.b;
        road.width = piece.width;
        road.surveyWidth = piece.survey;
        road.forward = piece.forward;
        road.backward = piece.backward;
        road.limit = piece.limit;
        road.median = piece.median;
        roads.push_back(road);
    }
    City city;
    city.graph.build(roads);
    city.indexRoadSurfaces();
    for (const int weather : {0, 2}) {
        Game game(catalog, city);
        game.prefs.traffic = false;
        game.prefs.rules = true;
        game.prefs.weather = weather;
        game.traffic = {};
        game.reset(roads[7].lanePoint(-1, 8), roads[7].direction(-1));
        game.setScreen(Screen::Road);
        game.driver.belt = true;
        game.guideTo({mix(roads[12].a, roads[12].b, .5f), "終点", "point", ""});
        game.action(Action::Pilot);
        require(game.automatic, "the pilot takes the jog across 靖国通り");
        const auto& path = game.guide.route.path;
        bool forward = true;
        for (size_t i = 2; i < path.size(); ++i)
            forward &= dot(path[i] - path[i - 1], path[i - 1] - path[i - 2]) > 0;
        require(forward, "the route through a jog across a wide street never turns back on itself");
        float longest = 0;
        for (int tick = 0; tick < 120 * Game::frequency && game.automatic; ++tick) {
            game.update(dt);
            longest = std::max(longest, game.streetHolds().keepLeft);
        }
        require(game.record.trips == 1, "the pilot arrives on the street beyond the jog");
        require(longest < law::keepLeftHeldS * .5f, "through the jog the 右側通行 condition holds for under "
                                                    "half of its time, in clear weather and rain");
        const bool keptLeft = std::none_of(game.tickets.begin(), game.tickets.end(),
                                           [](const Ticket& t) { return t.kind == law::Kind::keepLeft; });
        require(keptLeft, "the pilot through the jog is not booked for 右側通行");
    }
}

// A held rule through Game: the ticket is of its kind, and the same kind held on is booked once within
// its cooldown and again after it (Game::book), as the Web build's law.commit does.
void checkStreetRuleBookings(const Catalog& catalog) {
    // Northward from 10 m along `road`, in its own lane or (rightSide) in the lane of the other way.
    const auto drive = [&](const Road& road, float mps, float seconds, bool rightSide = false) {
        City city;
        city.graph.build({road});
        city.indexRoadSurfaces();
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = rightSide ? road.lanePoint(-1, road.length() - 10) : road.lanePoint(1, 10);
        g.driver.car.yaw = yawOf(road.direction());
        vector<size_t> counts;
        for (int i = 0; i < int(seconds * Game::frequency); ++i) {
            g.driver.speed = mps;
            g.update(dt);
            const bool second = (i + 1) % Game::frequency == 0;
            if (second)
                counts.push_back(g.tickets.size());
        }
        return std::pair(g.tickets, counts);
    };
    // Northbound on a street one way southward, at 7.2 km/h.
    Road oneway;
    oneway.a = {0, -200};
    oneway.b = {0, 200};
    oneway.width = 4.3f;
    oneway.limit = 30;
    oneway.forward = 0;
    oneway.backward = 1;
    const auto [againstTickets, counts] = drive(oneway, 2, 25);
    const bool allNoEntry = std::all_of(againstTickets.begin(), againstTickets.end(),
                                        [](const Ticket& t) { return t.kind == law::Kind::noEntry; });
    require(!againstTickets.empty() && allNoEntry,
            "against a one-way street through Game is 通行禁止違反 (noEntry)");
    const float cooldown = law::onewayCooldownMs / 1000;
    require(counts[size_t(cooldown) - 2] == 1, "逆走 held on is booked once within its cooldown");
    require(counts.back() == 2, "逆走 still held after its cooldown is booked again");
    // 14.4 km/h on a 徐行 street under a 30 km/h limit: 徐行 only.
    Road slowStreet;
    slowStreet.a = {0, -200};
    slowStreet.b = {0, 200};
    slowStreet.width = 7;
    slowStreet.limit = 30;
    slowStreet.addSection(rules::slowCode);
    const auto [slowTickets, slowCounts] = drive(slowStreet, 4, 3);
    require(slowTickets.size() == 1 && slowTickets.front().kind == law::Kind::slow,
            "above 10 km/h on a 徐行 street through Game is 徐行場所違反 alone");
    // 14.4 km/h in the lane of the other way on a 7 m two-way street, for 19 s: 右側通行 once held, and
    // again once its own 15 s cooldown has passed (the other rules wait 20 s).
    Road twoWay = slowStreet;
    twoWay.sections.clear();
    const auto [rightTickets, rightCounts] = drive(twoWay, 4, 19, true);
    const bool allKeepLeft = std::all_of(rightTickets.begin(), rightTickets.end(),
                                         [](const Ticket& t) { return t.kind == law::Kind::keepLeft; });
    require(!rightTickets.empty() && allKeepLeft,
            "right of a two-way street's centre through Game is 通行区分違反");
    const float rightCooldown = law::keepLeftCooldownMs / 1000;
    require(rightCounts[size_t(rightCooldown) - 2] == 1,
            "右側通行 held on is booked once within its cooldown");
    require(rightCounts.back() == 2,
            "右側通行 still held after its 15 s cooldown is booked again within 19 s");
    // 52.5 km/h on a 40 km/h street: 速度超過 by the whole km/h over, 12, alone.
    Road posted = twoWay;
    posted.limit = 40;
    const auto [speedTickets, speedCounts] = drive(posted, 52.5f / 3.6f, 4);
    require(speedTickets.size() == 1 && speedTickets.front().kind == law::Kind::speed &&
                speedTickets.front().name == law::speedLabelBefore + std::string("12") + law::speedLabelAfter,
            "12.5 km/h over a 40 km/h limit through Game is 速度超過 by 12 km/h");
    require(speedTickets.front().limit == 40 && !speedTickets.front().limitPosted,
            "a speed ticket keeps the limit of the road it was judged on, statutory without a sign");
    posted.posted = true;
    const auto [signTickets, signCounts] = drive(posted, 52.5f / 3.6f, 4);
    require(signTickets.size() == 1 && signTickets.front().limit == 40 && signTickets.front().limitPosted,
            "on a road whose sign posts the limit the speed ticket's limit is 規制速度");
}

// Against a one-way street crossed by two-way streets every 40–60 m, as back streets run: the junctions
// the street rules leave out (StreetLaw withinJunction) do not hide the blocks between them, so the
// driver is booked for 逆走, and again once its cooldown has passed.
void checkOneWayAcrossJunctions(const Catalog& catalog) {
    vector<Road> roads;
    const float junctions[] = {-150, -110, -50, -5, 50, 100, 150};
    for (size_t i = 1; i < std::size(junctions); ++i) {
        Road piece;
        piece.a = {0, junctions[i - 1]};
        piece.b = {0, junctions[i]};
        piece.width = 4.3f;
        piece.limit = 30;
        piece.forward = 0;
        piece.backward = 1;
        roads.push_back(piece);
    }
    for (const float z : junctions)
        for (const float side : {-1.f, 1.f}) {
            Road cross;
            cross.a = {0, z};
            cross.b = {side * 40, z};
            cross.width = 9;
            cross.limit = 30;
            roads.push_back(cross);
        }
    City city;
    city.graph.build(roads);
    city.indexRoadSurfaces();
    Game g(catalog, city);
    g.prefs.traffic = false;
    g.prefs.rules = true;
    g.traffic = {};
    g.setScreen(Screen::Road);
    g.driver = {};
    g.driver.belt = true;
    g.driver.car.p = roads.front().lanePoint(1, 5);
    g.driver.car.yaw = yawOf(roads.front().direction());
    // 18 km/h northward for 55 s: about 275 m, past five of the junctions.
    for (int i = 0; i < 55 * Game::frequency; ++i) {
        g.driver.speed = 5;
        g.update(dt);
    }
    const auto against = std::count_if(g.tickets.begin(), g.tickets.end(),
                                       [](const Ticket& t) { return t.kind == law::Kind::noEntry; });
    require(against >= 2, "against a one-way street with junctions every 40–60 m is booked for 逆走, and "
                          "again after its cooldown");
}

// The statutory limit (roads.ts estimatedLimit) follows the width surveyed, through the path a recorded
// street takes into the city (City.cpp match): a 4.3 m street, which match widens to 5.55 m to fit its
// two lanes before it sets the limit, keeps 30 km/h, and a 5.5 m street has the centre line of 60 km/h.
void checkStatutoryLimitBySurvey(const Catalog& catalog) {
    // Why so far from the centre: no bundled tile lies there, so only these two streets are read.
    const Point centre{60000, 60000};
    auto block = std::make_shared<Block>();
    block->tile = Tile::at(centre);
    const auto street = [&](float z, float width) {
        Feature f;
        f.kind = Feature::Road;
        f.width = width;
        f.roadClass = 3;
        f.rings = {{centre + Point{-120, z}, centre + Point{120, z}}};
        block->features.push_back(f);
    };
    street(-40, 4.3f);
    street(40, law::centreLineWidthM);
    Survey survey;
    survey.blocks.push_back(block);
    const City city(catalog, centre, survey);
    const auto limitAt = [&](float z) {
        const auto& roads = city.graph.roads;
        const auto hit = std::find_if(roads.begin(), roads.end(), [&](const Road& r) {
            return std::abs((r.a + r.b).z * .5f - (centre.z + z)) < 1;
        });
        require(hit != roads.end(), "a surveyed street is in the city");
        return hit->limit;
    };
    const int narrowLimit = limitAt(-40), wideLimit = limitAt(40);
    require(narrowLimit == int(law::narrowLimitKmh),
            "a street surveyed under 5.5 m keeps 30 km/h, widened or not");
    require(wideLimit == int(law::statutoryLimitKmh), "a street surveyed at 5.5 m takes 60 km/h");
}

// The street rules booked once held (src/rules/street) at the Web build's thresholds, frame by frame.
void checkHeldStreetRules() {
    // Whether `pick` is reported at any look while `sample` holds for `seconds`.
    const auto holds = [](StreetSample sample, float seconds, auto pick) {
        StreetLaw law;
        bool reported = false;
        for (int i = 0; i * dt <= seconds; ++i) {
            sample.now = i * dt;
            reported |= pick(law.step(sample));
        }
        return reported;
    };
    const auto speed = [](StreetEvents e) { return e.speed; };
    const auto noEntry = [](StreetEvents e) { return e.noEntry; };
    const auto closedRoad = [](StreetEvents e) { return e.closedRoad; };
    const auto keepLeft = [](StreetEvents e) { return e.keepLeft; };
    const auto slow = [](StreetEvents e) { return e.slow; };
    const float speedHeld = law::speedHeldMs / 1000, onewayHeld = law::onewayHeldMs / 1000;
    const float closedHeld = law::closedRoadHeldMs / 1000, slowHeld = law::slowHeldMs / 1000;

    StreetSample street;
    street.limit = 40;
    street.twoWay = true;
    street.lineWidth = 9;
    street.alignment = 1;
    street.side = 1.5f;
    street.kmh = 40 + law::speedOverKmh;
    require(!holds(street, 30, speed), "速度超過: exactly 1 km/h over the limit is never booked");
    street.kmh = 41.5f;
    require(!holds(street, speedHeld - dt, speed), "速度超過: over the limit for 3 s or less is not booked");
    require(holds(street, speedHeld + 2 * dt, speed),
            "速度超過: over by more than 1 km/h past 3 s is booked");

    StreetSample oneway;
    oneway.limit = 30;
    oneway.oneWay = true;
    oneway.lineWidth = 4.3f;
    oneway.alignment = -1;
    oneway.kmh = 6;
    require(holds(oneway, onewayHeld + 2 * dt, noEntry),
            "逆走: against a one-way street above 5 km/h past 1.5 s");
    require(!holds(oneway, onewayHeld - dt, noEntry), "逆走: 1.5 s or less against it is not booked");
    oneway.kmh = 4;
    require(!holds(oneway, 30, noEntry), "逆走: at 4 km/h against a one-way street it is not booked");
    oneway.kmh = -6;
    require(!holds(oneway, 30, noEntry), "逆走: backing out the permitted way is not booked");
    oneway.kmh = 6;
    oneway.alignment = -.6f;
    require(!holds(oneway, 30, noEntry), "逆走: across the street (forward · direction -0.6) is not booked");
    oneway.alignment = -1;
    oneway.nearJunction = true;
    require(!holds(oneway, 30, noEntry),
            "逆走: within a junction's reach it is not booked (this build's cut)");

    StreetSample closed = street;
    closed.closed = true;
    closed.kmh = 6;
    require(holds(closed, closedHeld + 2 * dt, closedRoad) && !holds(closed, 30, noEntry),
            "通行止め: on a closed two-way street above 5 km/h past 1.5 s is closedRoad, not noEntry");
    closed.nearJunction = true;
    require(!holds(closed, 30, closedRoad),
            "通行止め: within a junction's reach it is not booked (this build's cut; the junction is no "
            "part of the closed street)");
    closed.nearJunction = false;
    closed.kmh = 5;
    require(!holds(closed, 30, closedRoad), "通行止め: at 5 km/h it is not booked");
    {
        // One second against a one-way street, then one second on a closed street: 2 s of wrong
        // driving, but neither condition has held for 1.5 s.
        StreetLaw law;
        StreetSample closedOneWay = oneway;
        closedOneWay.alignment = 1;
        closedOneWay.closed = true;
        bool reported = false;
        for (int i = 0; i * dt <= 2; ++i) {
            auto sample = i * dt <= 1 ? oneway : closedOneWay;
            sample.now = i * dt;
            const auto events = law.step(sample);
            reported |= events.noEntry || events.closedRoad;
        }
        require(!reported, "通行止め and 逆走 keep their own timers");
    }

    StreetSample right = street;
    right.lineWidth = law::keepLeftWidthM;
    right.kmh = 30;
    right.side = -.9f;
    require(holds(right, law::keepLeftHeldS + 2 * dt, keepLeft),
            "右側通行: 0.9 m right of the centre of a 5.5 m two-way street past 2 s is booked");
    require(!holds(right, law::keepLeftHeldS - dt, keepLeft),
            "右側通行: 2 s or less right of it is not booked");
    right.side = -.7f;
    require(!holds(right, 30, keepLeft), "右側通行: 0.7 m right of the centre is not booked");
    right.side = -.9f;
    right.lineWidth = law::keepLeftWidthM - .1f;
    require(!holds(right, 30, keepLeft), "右側通行: a street narrower than 5.5 m is not judged");
    right.lineWidth = law::keepLeftWidthM;
    right.kmh = 10;
    require(!holds(right, 30, keepLeft), "右側通行: at 10 km/h it is not booked");
    right.kmh = 30;
    right.alignment = .75f;
    require(!holds(right, 30, keepLeft), "右側通行: not running along the street (0.75) is not judged");

    StreetSample slowRoad = street;
    slowRoad.slow = true;
    slowRoad.kmh = 12;
    require(holds(slowRoad, slowHeld + 2 * dt, slow), "徐行: 12 km/h on a 徐行 road past 1.5 s is booked");
    require(!holds(slowRoad, slowHeld - dt, slow), "徐行: 1.5 s or less above 10 km/h is not booked");
    slowRoad.kmh = 9;
    require(!holds(slowRoad, 30, slow), "徐行: 9 km/h on a 徐行 road is not booked");

    // streetSample reads the located road the way the Web rules read the segment.
    Road one;
    one.a = {0, -100};
    one.b = {0, 100};
    one.width = 4.3f;
    one.forward = 0;
    one.backward = 1;
    one.limit = 30;
    Graph graph;
    graph.build({one});
    const Point north{0, 1};
    const auto against =
        streetSample(graph, graph.locate({0, 0}, 5, north), {0, 0}, north, 20, 0, graph.rulesAt);
    require(against.oneWay && !against.twoWay && against.alignment < -law::onewayAgainstAlign,
            "a car facing against a one-way street reads as going against its permitted direction");
}

// The autopilot slows before a slower road on its route, not on it.
void checkPilotSlowsAhead(const Catalog& catalog) {
    for (const bool slowSection : {true, false}) {
        Road fast;
        fast.a = {0, -300};
        fast.b = {0, 0};
        fast.width = 12;
        fast.limit = 60;
        Road slower = fast;
        slower.a = {0, 0};
        slower.b = {0, 300};
        slower.limit = slowSection ? 60 : 30;
        if (slowSection)
            slower.addSection(rules::slowCode);
        City city;
        city.graph.build({fast, slower});
        city.indexRoadSurfaces();
        Game game(catalog, city);
        game.prefs.traffic = false;
        game.prefs.rules = true;
        game.traffic = {};
        game.reset(fast.lanePoint(1, 20), fast.direction());
        game.setScreen(Screen::Road);
        game.guideTo({slower.lanePoint(1, 290), "終点", "point", ""});
        game.action(Action::Pilot);
        require(game.automatic, "the pilot takes the two-road route");
        float peak = 0;
        std::optional<float> entry;
        for (int tick = 0; tick < 300 * Game::frequency && game.automatic; ++tick) {
            game.update(dt);
            peak = std::max(peak, game.driver.groundSpeed());
            const bool entering = !entry && game.driver.car.p.z >= 0;
            if (entering)
                entry = game.driver.speed * 3.6f;
        }
        require(peak * 3.6f > 50, "the pilot comes up to speed on the 60 km/h road before the slower one");
        // Why not the tickets alone: the car brakes from 58 to 31 km/h in about a second (Driver::follow),
        // inside the 3 s the speed rule allows, so a 30 km/h road entered at speed went unbooked too.
        const float allowed = slowSection ? law::slowOverKmh : float(slower.limit) + law::speedOverKmh;
        require(entry && *entry <= allowed,
                slowSection ? "the pilot is down to 徐行 by the time it enters the road"
                            : "the pilot is down to the lower limit by the time it enters the road");
        require(game.tickets.empty(), slowSection
                                          ? "the pilot enters a 徐行 road from a 60 km/h road unbooked"
                                          : "the pilot enters a 30 km/h road from a 60 km/h road unbooked");
        require(game.record.trips == 1, "the pilot still arrives after slowing for the slower road");
    }
}

void checkStopLines(const Catalog& catalog) {
    auto city = straightRoad(7.5f);
    auto& graph = city.graph;
    const Point line{1.625f, 0};
    graph.stops.push_back({line, {0, 1}, 3.25f, -1, true, {}, 0, {0, 1}});
    graph.stopGrid.add(0, line, line);
    const auto plansStop = [&](Step lane) {
        Route route;
        route.append({3.2f, -15}, lane);
        route.append({3.2f, 10}, lane);
        Guidance guide;
        guide.install(city, route);
        return !guide.lines.empty();
    };
    require(plansStop({0, 1}), "a bend through the edge of the assigned paint is still a stop");
    require(!plansStop({0, -1}), "the paint margin keeps a neighbouring lane out");

    // Paths as a turn's curve leaves them: what checkStopLines judges, the route has to have.
    const auto plansPath = [&](std::initializer_list<std::pair<Point, Step>> points) {
        Route route;
        for (const auto& [p, step] : points)
            route.append(p, step);
        Guidance guide;
        guide.install(city, route);
        return !guide.lines.empty();
    };
    require(plansPath({{{3, -12}, {0, 1}}, {{3, -2}, {0, 1}}, {{-.24f, .35f}, {0, 1}}}),
            "a line crossed 54° off the street, the turn begun before it, is still a stop");
    require(plansPath({{{3.2f, -12}, {0, 1}}, {{3.2f, 10}, {0, -1}}}),
            "a line crossed at its edge with the path counted on the next road is still a stop");
    // One car, the rules on, on the line's approach.
    const auto start = [&](Point p) {
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = p;
        return g;
    };
    const auto before = [&](float metres) { return line - Point{0, metres}; };
    // Rolls the car along the approach from where it is until its centre is `past` metres beyond.
    const auto roll = [&](Game& g, float kmh, float past) {
        for (int i = 0; i < 60 * Game::frequency && g.driver.car.p.z < past; ++i) {
            g.driver.speed = kmh / 3.6f;
            g.update(dt);
        }
        require(g.driver.car.p.z >= past, "the car rolls over the line");
    };
    const auto booked = [](const Game& g, law::Kind kind) {
        return std::count_if(g.tickets.begin(), g.tickets.end(),
                             [&](const Ticket& t) { return t.kind == kind; });
    };
    {
        auto g = start(before(3));
        for (int i = 0; i < Game::frequency; ++i)
            g.update(dt);
        roll(g, 10, 4);
        require(!booked(g, law::Kind::stopSign),
                "一時停止: a car that stood 3 m short of the line goes on free");
    }
    {
        auto g = start(before(16));
        g.driver.speed = 10 / 3.6f;
        roll(g, 10, 4);
        require(booked(g, law::Kind::stopSign) == 1,
                "一時停止: rolling over the line at 10 km/h is booked once");
    }
    for (const bool rolling : {false, true}) {
        const float kmh = law::stoodKmh + (rolling ? 1 : -1);
        auto g = start(before(3));
        roll(g, kmh, 1);
        require(booked(g, law::Kind::stopSign) == rolling,
                rolling ? "一時停止: rolling over the line just above STOOD_KMH is not having stood"
                        : "一時停止: creeping over the line just under STOOD_KMH counts as having stood");
    }
    for (const bool beside : {false, true}) {
        // The line is painted across its own approach only: past its end, on the oncoming side of the
        // street, the car has not gone over it.
        const float across = graph.stops[0].width * .5f + (beside ? .5f : -.5f);
        auto g = start(before(16) - Point{across, 0});
        roll(g, 10, 4);
        require(booked(g, law::Kind::stopSign) == !beside,
                beside ? "一時停止: passing beside the end of the line is not a crossing"
                       : "一時停止: crossing just inside the end of the line is booked");
    }
    for (const bool stale : {false, true}) {
        // The stop ages by itself: the clock moved on while the car did not stand near the line again.
        // From 1 m short the line is under half a second away, so the age is a second off the limit.
        auto g = start(before(1));
        g.update(dt);
        g.ticks += uint64_t((law::stoodMs / 1000 + (stale ? 1 : -1)) * Game::frequency);
        roll(g, 10, 4);
        require(booked(g, law::Kind::stopSign) == stale,
                stale ? "一時停止: a stop older than STOOD_MS no longer counts"
                      : "一時停止: a stop just under STOOD_MS old still counts");
    }
    for (const bool far : {false, true}) {
        auto g = start(before(law::stoodM + (far ? 1 : -1)));
        g.update(dt);
        roll(g, 10, 4);
        require(booked(g, law::Kind::stopSign) == far,
                far ? "一時停止: a stop farther than STOOD_M short of the line does not count"
                    : "一時停止: a stop just within STOOD_M of the line counts");
    }
    {
        // The cool-down is the Web rule's: a second pass within it is not booked, one after it is.
        auto g = start(before(1));
        const auto cross = [&] {
            g.driver.car.p = before(1);
            for (int i = 0; i < Game::frequency / 2; ++i) {
                g.driver.speed = 20 / 3.6f;
                g.update(dt);
            }
            require(g.driver.car.p.z > 1, "the car goes over the line without standing");
        };
        // One pass takes half a second, so the second comes half a second inside the cool-down.
        cross();
        g.ticks += uint64_t((law::stopSignCooldownMs / 1000 - 1) * Game::frequency);
        cross();
        require(booked(g, law::Kind::stopSign) == 1,
                "一時停止: a second pass within the cool-down is not booked again");
        g.ticks += uint64_t(Game::frequency);
        cross();
        require(booked(g, law::Kind::stopSign) == 2, "一時停止: a pass after the cool-down is booked again");
    }
    {
        // The front bumper is what stops short of the line; the centre is what crosses it.
        auto g = start(before(16));
        g.driver.speed = 10 / 3.6f;
        roll(g, 10, -.5f);
        require(dot(g.driver.car.p, {0, 1}) + playerBody.halfLength > 1 && g.tickets.empty(),
                "一時停止: only the nose over the line is not yet a crossing");
    }
    {
        // The law follows the car's way over the line: an oncoming car's is not this line's.
        auto g = start(line + Point{0, 3});
        g.driver.car.yaw = pi;
        for (int i = 0; i < 4 * Game::frequency; ++i) {
            g.driver.speed = 10 / 3.6f;
            g.update(dt);
        }
        require(g.driver.car.p.z < -3 && !booked(g, law::Kind::stopSign),
                "一時停止: a line crossed against its direction is not judged");
    }
    {
        // Put down on the far side less than LAW_JUMP_M on, the car made that way; farther, it did not.
        for (const bool far : {false, true}) {
            auto g = start(before(20));
            g.driver.speed = 10 / 3.6f;
            g.update(dt);
            g.driver.car.p = before(far ? 20 - law::jumpM - 1 : 20 - law::jumpM + 1);
            g.driver.speed = 10 / 3.6f;
            g.update(dt);
            require(booked(g, law::Kind::stopSign) == !far,
                    far ? "a jump over the line crosses nothing" : "a short hop over the line crosses it");
        }
    }
    {
        // With the rules off the way is not followed: switched on past the line, nothing was crossed.
        auto g = start(before(5));
        g.driver.speed = 10 / 3.6f;
        g.update(dt);
        g.prefs.rules = false;
        roll(g, 10, 4);
        g.prefs.rules = true;
        g.update(dt);
        require(g.tickets.empty(), "a line crossed with the rules off is not booked once they are on");
    }
}

// A signalled line across a 60 km/h road (the fastest limit on the streets), facing north at z = 0.
struct LightRoad {
    City city;
    Point line;
    LightRoad() {
        Road road;
        road.a = {0, -400};
        road.b = {0, 400};
        road.width = 9;
        road.limit = 60;
        city.graph.build({road});
        city.indexRoadSurfaces();
        auto& graph = city.graph;
        line = graph.roads[0].lanePoint(1, 400);
        graph.signals.push_back({line, {0, 1}, 0});
        graph.stops.push_back({line, {0, 1}, 4.5f, 0, false, {}, 0, {0, 1}});
        graph.stopGrid.add(0, line, line);
    }
    // From `now` on the light is `into` seconds into `lamp`.
    void show(Lamp lamp, float now, float into = .01f) {
        const float start = lamp == Lamp::Green    ? 0.f
                            : lamp == Lamp::Yellow ? float(rules::TWO_PHASE_main)
                                                   : float(rules::TWO_PHASE_main + rules::TWO_PHASE_yellow);
        auto& signal = city.graph.signals[0];
        const float cycle = signal.cycle();
        signal.offset = std::fmod(start + into - std::fmod(now, cycle) + cycle, cycle);
        require(signal.lamp({0, 1}, now) == lamp, "the light shows what the test asked for");
    }
};

void checkRedLight(const Catalog& catalog) {
    LightRoad street;
    const auto start = [&](float z, float kmh) {
        Game g(catalog, street.city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = {street.line.x, z};
        g.driver.speed = kmh / 3.6f;
        return g;
    };
    const auto reds = [](const Game& g) {
        return std::count_if(g.tickets.begin(), g.tickets.end(),
                             [](const Ticket& t) { return t.kind == law::Kind::signal; });
    };
    for (const auto lamp : {Lamp::Red, Lamp::Yellow, Lamp::Green}) {
        auto g = start(-3, 20);
        for (int i = 0; i < Game::frequency; ++i) {
            street.show(lamp, g.seconds + dt);
            g.driver.speed = 20 / 3.6f;
            g.update(dt);
        }
        require(g.driver.car.p.z > 1, "the car crosses the signal's line");
        require(reds(g) == (lamp == Lamp::Red),
                lamp == Lamp::Red      ? "赤信号: crossing the line on red is booked once"
                : lamp == Lamp::Yellow ? "赤信号: crossing on yellow is not booked"
                                       : "赤信号: crossing on green is not booked");
    }
    {
        // Its nose goes over the line on red and the car stops there: it has not gone by the light.
        auto g = start(-6, 10);
        for (int i = 0; i < 3 * Game::frequency; ++i) {
            street.show(Lamp::Red, g.seconds + dt);
            g.driver.speed = g.driver.car.p.z < -1 ? 10 / 3.6f : 0.f;
            g.update(dt);
        }
        require(g.driver.car.p.z < 0 && g.driver.car.p.z + playerBody.halfLength > 1 && !reds(g),
                "赤信号: a car stopped with only its nose over the line is not booked");
    }
    {
        // The cool-down is the Web rule's: a second red within it is not booked, one after it is.
        auto g = start(-1, 0);
        const auto cross = [&] {
            g.driver.car.p = {street.line.x, -1};
            for (int i = 0; i < Game::frequency / 2; ++i) {
                street.show(Lamp::Red, g.seconds + dt);
                g.driver.speed = 20 / 3.6f;
                g.update(dt);
            }
            require(g.driver.car.p.z > 1, "the car goes over the signal's line");
        };
        // One pass takes half a second, so the second comes half a second inside the cool-down.
        cross();
        g.ticks += uint64_t((law::redLightCooldownMs / 1000 - 1) * Game::frequency);
        cross();
        require(reds(g) == 1, "赤信号: a second one within the cool-down is not booked again");
        g.ticks += uint64_t(Game::frequency);
        cross();
        require(reds(g) == 2, "赤信号: another after the cool-down is booked again");
    }
}

// On a deck above a street, the street's stop line is another level's.
void checkStopLineUnderDeck(const Catalog& catalog) {
    for (const bool above : {false, true}) {
        Road street;
        street.a = {0, -200};
        street.b = {0, 200};
        street.width = 9;
        street.limit = 60;
        Road deck = street;
        deck.deck = true;
        deck.forward = 2;
        deck.backward = 0;
        deck.y0 = deck.y1 = 8;
        City city;
        city.graph.build({street, deck});
        city.indexRoadSurfaces();
        auto& graph = city.graph;
        const auto level = std::find_if(graph.roads.begin(), graph.roads.end(),
                                        [&](const Road& r) { return r.deck == above; });
        const Point line = level->lanePoint(1, distance(level->a, {0, 0}));
        graph.stops.push_back({line, {0, 1}, 4.5f, -1, true, {}, 0, {}});
        graph.stopGrid.add(0, line, line);
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.setScreen(Screen::Road);
        g.driver = {};
        g.driver.belt = true;
        g.driver.car.p = line - Point{0, 15};
        g.driver.car.height = above ? 8.f : 0.f;
        g.driver.layer = above;
        for (int i = 0; i < 8 * Game::frequency; ++i) {
            g.driver.speed = 15 / 3.6f;
            g.update(dt);
        }
        require(g.driver.layer == int(above) && g.driver.car.p.z > 2, "the car stays on its level");
        const auto stops = std::count_if(g.tickets.begin(), g.tickets.end(),
                                         [](const Ticket& t) { return t.kind == law::Kind::stopSign; });
        require(stops == !above, above ? "一時停止: over a street's stop line on a deck nothing is booked"
                                       : "一時停止: the same way over it on the street is booked");
    }
}

// The autopilot at a light that turns yellow with it `distance` short of the line, at every distance
// it may be at: either it stops, or its centre is over the line before the red.
void checkPilotAtYellow(const Catalog& catalog) {
    int stopped = 0, crossed = 0;
    for (int distance = 2; distance <= 60; distance += 2) {
        LightRoad street;
        Game g(catalog, street.city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.reset({street.line.x, -300}, {0, 1});
        g.setScreen(Screen::Road);
        g.guideTo({street.city.graph.roads[0].lanePoint(1, 780), "終点", "point", ""});
        g.action(Action::Pilot);
        require(g.automatic && !g.guide.lines.empty(), "the pilot's route has the light on it");
        while (g.driver.car.p.z < -float(distance) && g.seconds < 90) {
            street.show(Lamp::Green, g.seconds + dt);
            g.update(dt);
        }
        require(g.driver.speed * 3.6f > 55, "the pilot reaches the light at the road's 60 km/h");
        street.show(Lamp::Yellow, g.seconds);
        // Up to the end of the red: a cycle that does not come round to green meanwhile.
        const auto& light = street.city.graph.signals[0];
        while (light.lamp({0, 1}, g.seconds) != Lamp::Green && g.driver.car.p.z <= 0)
            g.update(dt);
        const bool over = g.driver.car.p.z > 0;
        if (over)
            require(light.lamp({0, 1}, g.seconds) == Lamp::Yellow,
                    "a pilot too close to stop at the yellow is over the line before the red");
        ++(over ? crossed : stopped);
        for (int i = 0; i < 3 * Game::frequency; ++i)
            g.update(dt);
        require(g.tickets.empty(), "the pilot is not booked at a light that turns yellow before it");
    }
    require(stopped > 0 && crossed > 0, "the distances cover both stopping and going on");
}

// Switched on (or left by a queue) with its nose over the line, the pilot waits for the green: on red,
// and on a yellow that would be red before its centre is over.
void checkPilotOverLine(const Catalog& catalog) {
    // `leader`: a car of the traffic drives off just ahead. Behind it the pilot gives no 発進 signal
    // (Game::pilotIndicator), whose 3 s on an open road outlast the yellow and hide a start on it.
    const auto holds = [&](float z, Lamp lamp, float into, bool leader) {
        LightRoad street;
        Game g(catalog, street.city);
        g.prefs.traffic = leader;
        g.prefs.rules = true;
        g.traffic = {};
        g.reset({street.line.x, z}, {0, 1});
        g.driver.car.p = {street.line.x, z};
        g.setScreen(Screen::Road);
        g.traffic.cars.clear();
        g.traffic.people.clear();
        g.traffic.replenish = 120;
        if (leader) {
            Traffic::Driver car;
            car.pose.model = "traffic";
            Route path;
            path.append({street.line.x, z + 12}, {0, 1});
            path.append({street.line.x, 390}, {0, 1});
            car.guide.install(street.city, std::move(path), car.dimensions());
            car.pose.p = car.guide.route.path.front();
            car.pose.yaw = yawOf(car.guide.direction());
            car.limit = .9f;
            car.id = 1;
            g.traffic.cars.push_back(std::move(car));
        }
        g.guideTo({street.city.graph.roads[0].lanePoint(1, 700), "終点", "point", ""});
        g.action(Action::Pilot);
        require(g.automatic, "the pilot starts at the line");
        street.show(lamp, g.seconds, into);
        const auto& light = street.city.graph.signals[0];
        while (light.lamp({0, 1}, g.seconds + dt) != Lamp::Green) {
            g.update(dt);
            require(g.driver.car.p.z < 0, "the pilot holds with its nose over the line until the green");
        }
        for (int i = 0; i < 12 * Game::frequency; ++i)
            g.update(dt);
        require(g.driver.car.p.z > 5 && g.tickets.empty(), "and goes on at the green, unbooked");
    };
    for (const float z : {-2.f, -1.f, -.3f})
        holds(z, Lamp::Red, .01f, false);
    // Tenths of a second of the yellow left: from too short to reach the line to nearly enough.
    for (const float z : {-2.f, -1.5f, -1.f, -.5f})
        for (int left = 3; left <= 15; ++left)
            holds(z, Lamp::Yellow, float(rules::TWO_PHASE_yellow) - float(left) * .1f, true);
}

// Through a T-junction from a side street with a 止まれ sign, laid by Graph::controls from the survey.
void checkPilotAtStopSign(const Catalog& catalog) {
    const auto lane = [](Point a, Point b, float width) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = width;
        r.limit = 40;
        return r;
    };
    City city;
    auto& graph = city.graph;
    graph.build({lane({-200, 0}, {0, 0}, 8), lane({0, 0}, {200, 0}, 8), lane({0, -150}, {0, 0}, 6)});
    const Ring signs = {{0, -5}};
    graph.controls({}, signs, {}, {});
    city.indexRoadSurfaces();
    require(graph.stops.size() == 1 && graph.stops[0].mandatory,
            "the sign lays one stop line on the side street");
    const Point goals[] = {{-150, 0}, {150, 0}};
    for (const auto goal : goals) {
        Game g(catalog, city);
        g.prefs.traffic = false;
        g.prefs.rules = true;
        g.traffic = {};
        g.reset({0, -100}, {0, 1});
        g.setScreen(Screen::Road);
        g.guideTo({goal, "終点", "point", ""});
        g.action(Action::Pilot);
        bool stood = false;
        const auto line = graph.stops[0].line;
        for (int i = 0; i < 90 * Game::frequency && g.automatic && !g.record.trips; ++i) {
            g.update(dt);
            const bool atLine = std::abs(g.driver.car.p.z - line.z) < 6 && g.driver.groundSpeed() < .01f;
            stood |= atLine;
        }
        require(stood && g.record.trips == 1, "the pilot stops at the sign and arrives");
        require(g.tickets.empty(), "the pilot through a junction with a 止まれ sign is not booked");
    }
}

void checkWalking(const Catalog& catalog) {
    auto city = straightRoad();
    Game g(catalog, city);
    g.prefs.traffic = g.prefs.rules = false;
    g.traffic = {};
    g.setScreen(Screen::Road);
    g.driver = {};
    city.addWall({-1.37f, -3}, {-1.37f, 3}, -1, 4);
    auto& beside = g.traffic.cars.emplace_back();
    beside.parked = true;
    beside.pose.p = {2.4f, 0};
    g.action(Action::Door);
    require(!g.walking && g.driver.occupants == 1, "neither door can open across a wall or another car");
    beside.pose.height = 5;
    g.action(Action::Door);
    require(g.walking && g.foot.x > 0, "the opposite door is free under an elevated vehicle");
    g.keys.throttle = 1;
    g.keys.run = true;
    g.walkYaw = -pi / 2;
    for (int i = 0; i < Game::frequency; ++i)
        g.update(dt);
    const float clearance = playerBody.halfWidth + pedestrianRadius;
    require(g.foot.x >= clearance && g.foot.x < clearance + .05f,
            "running towards the parked car stops at the nearest side");
    beside.pose = {};
    beside.pose.p = {4, 0};
    g.walkYaw = pi / 2;
    for (int i = 0; i < Game::frequency; ++i)
        g.update(dt);
    const float gap = 4 - g.foot.x - beside.dimensions().halfWidth;
    require(gap >= pedestrianRadius && gap < pedestrianRadius + .05f,
            "the same pedestrian radius applies beside a traffic car");
}

void checkTaxiSpace(const Catalog& catalog) {
    const auto city = straightRoad();
    Game g(catalog, city);
    g.prefs.traffic = g.prefs.rules = false;
    g.traffic = {};
    g.setScreen(Screen::Road);
    g.driver = {};
    g.action(Action::Door);
    auto destination = catalog.starts.front();
    destination.p = {0, 180};
    g.guideTo(destination);
    const auto pickup = city.spawn(g.foot + g.direction() * 8, g.direction());
    require(bool(pickup), "a taxi has a preferred pickup lane");
    auto& waiting = g.traffic.cars.emplace_back();
    waiting.parked = true;
    waiting.pose.p = pickup.p;
    g.action(Action::Taxi);
    require(g.inTaxi() && distance(g.driver.car.p, pickup.p) > 4 && !g.traffic.collision(g.driver.car),
            "dispatch picks another location when the preferred one is occupied");
    const auto original = g.parked->car.p;
    const auto stop = g.driver.car.p;
    const auto side = left(g.direction());
    waiting.pose.p = stop + side * 2.4f;
    auto& other = g.traffic.cars.emplace_back();
    other.parked = true;
    other.pose.p = stop - side * 2.4f;
    g.action(Action::Door);
    require(g.inTaxi() && !g.walking && !g.automatic, "a passenger stays aboard until an exit is clear");
    g.traffic.cars.pop_back();
    g.action(Action::Door);
    require(!g.inTaxi() && g.walking && dot(g.foot - stop, side) < 0 && g.driver.car.p == original,
            "the passenger exits on the free side without moving the parked car");
}

void checkBoarding(const Catalog& catalog, const City& city) {
    Game g(catalog, city);
    g.prefs.traffic = g.prefs.rules = false;
    g.traffic = {};
    g.setScreen(Screen::Road);
    auto& car = g.driver;
    car = {};
    car.lateralSpeed = 3;
    g.action(Action::Door);
    require(!g.walking, "sideways motion is not a safe stop for getting out");
    car.halt();
    car.steering = .45f;
    car.car.steer = .45f * physics::maxSteer;
    car.grade = .06f;
    const auto position = car.car.p;
    g.action(Action::Door);
    require(g.walking && car.mass() == physics::playerCar.curbKg, "an unoccupied car has its curb mass");
    auto destination = catalog.starts.front();
    destination.p = {0, 200};
    g.guideTo(destination);
    g.action(Action::Taxi);
    require(g.inTaxi() && !g.walking && car.mass() == physics::jpnTaxi.curbKg + 2 * physics::adultKg,
            "the taxi carries a driver and a passenger");
    car.speed = -2;
    g.action(Action::Door);
    require(g.inTaxi() && !g.walking && !g.automatic,
            "a reversing taxi must stop before the passenger can exit");
    car.halt();
    car.steering = -.8f;
    car.grade = -.14f;
    g.action(Action::Door);
    require(!g.inTaxi() && g.walking && car.car.p == position && car.steering == .45f && car.grade == .06f,
            "the parked vehicle retains its own wheel position and grade");
    g.foot = position;
    g.action(Action::Door);
    require(!g.walking && car.mass() == physics::playerCar.curbKg + physics::adultKg &&
                car.groundSpeed() == 0 && car.yawRate == 0,
            "getting back in restores the driver's mass and no previous momentum");
}
} // namespace

City straightRoad(float width) {
    City city;
    Road road;
    road.a = {0, -400};
    road.b = {0, 400};
    road.width = width;
    road.limit = 110;
    city.graph.build({road});
    city.indexRoadSurfaces();
    return city;
}

void checkPhysics(const Catalog& catalog) {
    checkWheels();
    checkSuspension();
    checkDeckSupport();
    checkJunctionSupport();
    checkCrossfall();
    checkPositionPrecision();
    auto city = straightRoad();
    checkReload(catalog, city);
    checkFramePacing(catalog, city);
    checkBends();
    checkRouteCursor();
    checkWidthChanges();
    checkEndOfRoad(catalog);
    checkLostRoute(catalog);
    checkGridlock(catalog);
    checkCurveReload();
    checkParallelLanes(catalog);
    checkHeldStreetRules();
    checkStreetRulesOffRoad(catalog);
    checkClosedCrossStreet(catalog);
    checkWideJunctionPieces(catalog);
    checkTurnBesideFork(catalog);
    checkJogAcrossAvenue(catalog);
    checkStreetRuleBookings(catalog);
    checkOneWayAcrossJunctions(catalog);
    checkStatutoryLimitBySurvey(catalog);
    checkPilotSlowsAhead(catalog);
    checkStopLines(catalog);
    checkRedLight(catalog);
    checkStopLineUnderDeck(catalog);
    checkPilotAtYellow(catalog);
    checkPilotOverLine(catalog);
    checkPilotAtStopSign(catalog);
    checkWalking(catalog);
    checkTaxiSpace(catalog);
    checkBoarding(catalog, city);
    checkPower();
    checkBraking();
    checkGrade(city);
    checkGripRecovery();
    checkParking();
    checkImpactSpeeds();
    checkMergeFromActualPosition();
    checkCollisions(catalog, city);
}
