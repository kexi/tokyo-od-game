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
