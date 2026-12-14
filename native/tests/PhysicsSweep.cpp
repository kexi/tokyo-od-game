#include "Checks.hpp"
#include "Game.hpp"
#include <iostream>

using namespace tokyo;

namespace {
MergeTrial runPair(const City& city, Traffic& traffic, int seconds, Point observer, const auto& cleared) {
    const auto& a = traffic.cars[0];
    const auto& b = traffic.cars[1];
    const auto overlap = [&] {
        return BodySweep(a.pose, a.pose, a.dimensions()).vehicle(b.pose, b.dimensions()).has_value();
    };
    const bool occupied = overlap();
    if (occupied)
        return {};
    Pose player;
    player.p = observer;
    MergeTrial trial;
    trial.valid = true;
    for (int tick = 0; tick < 30 * seconds && !trial.cleared; ++tick) {
        const auto va = a.speed, vb = b.speed;
        traffic.tick(city, {player, 0}, tick / 30.f, 1.f / 30);
        trial.maxSpeedLoss = std::max({trial.maxSpeedLoss, va - a.speed, vb - b.speed});
        trial.overlap |= overlap();
        trial.cleared = cleared();
    }
    return trial;
}
} // namespace

MergeTrial mergeTrial(const City& city, int degrees, float lead, float speed, float difference,
                      float speedDifference, bool reversed) {
    Traffic traffic;
    traffic.replenish = 60;
    traffic.cars.resize(2);
    auto& a = traffic.cars[reversed];
    auto& b = traffic.cars[!reversed];
    const auto drive = [](Traffic::Driver& d, int id, Point start, float velocity) {
        d.id = id;
        d.speed = velocity;
        d.guide.route.append(start);
        d.guide.route.append({});
        d.guide.route.append({0, 90});
        d.pose.p = start;
        d.pose.yaw = yawOf(d.guide.direction());
    };
    drive(a, 5, {0, -(lead + difference)}, speed);
    drive(b, 47, -heading(-degrees * rad) * lead, std::max(1.f, speed + speedDifference));
    return runPair(city, traffic, 20, {30, 80}, [&] { return std::min(a.pose.p.z, b.pose.p.z) >= 10; });
}

City slopingBend() {
    auto city = straightRoad(4.3f);
    auto& road = city.graph.roads.front();
    road.limit = 30;
    road.y0 = 56;
    road.y1 = -56;
    return city;
}

MergeTrial passingTrial(const City& city, float leadA, float leadB, float speedA, float speedB,
                        bool reversed) {
    // These opposing paths clear at the centre, but the ends of the
    // vehicles sweep across the other lane when the grade bends.
    static const Ring into{{-12.f, -19.2f}, {-2.8f, -7.85f}, {.56f, -3.7f},  {1.2f, -2.75f}, {1.68f, -1.73f},
                           {2.0f, -.63f},   {2.3f, 1.72f},   {2.31f, 2.97f}, {2.18f, 5.53f}, {1.96f, 8.12f},
                           {1.84f, 10.66f}, {1.87f, 11.89f}, {2.2f, 14.2f},  {3.75f, 17.2f}, {8, 22}};
    static const Ring out{{3, 21.25f},     {1.3f, 19.35f},   {.15f, 17.48f},   {-.38f, 15.32f},
                          {-.45f, 12.97f}, {-.07f, 9.21f},   {.27f, 6.65f},    {.51f, 4.15f},
                          {.53f, 2.93f},   {.47f, 1.76f},    {.29f, .64f},     {0, -.43f},
                          {-.46f, -1.43f}, {-1.09f, -2.36f}, {-4.45f, -6.51f}, {-16, -21}};
    Traffic traffic;
    traffic.replenish = 60;
    traffic.cars.resize(2);
    auto& a = traffic.cars[reversed];
    auto& b = traffic.cars[!reversed];
    const auto enter = [&](Traffic::Driver& car, int sign, const Ring& lane, float at, float speed) {
        car.id = sign == 1 ? 1 : 2;
        car.speed = speed;
        car.limit = speed / 5;
        for (const auto p : lane)
            car.guide.route.append(p, {0, sign});
        car.guide.along = at;
        car.pose.p = car.guide.route.sample(at);
        car.pose.yaw = yawOf(car.guide.direction());
        const auto& road = city.graph.roads.front();
        car.pose.height = road.height(car.pose.p) + road.pavementLift();
    };
    enter(a, 1, into, leadA, speedA);
    enter(b, -1, out, leadB, speedB);
    return runPair(city, traffic, 25, {130, 130}, [&] { return a.pose.p.z > 8 && b.pose.p.z < -7; });
}

CrossingTrial crossingTrial(const City& city, bool truck, float lead, float speed, float skew,
                            float walkingSpeed, float progress, int side, float radius) {
    // A straight or quarter-circle approach ends two metres before a
    // 20 m crossing. Signed radii exercise both directions of turn.
    const auto lane = [&](float s) {
        const bool straight = radius == 0 || s >= -2;
        if (straight)
            return Point{0, s};
        const float r = std::abs(radius), arc = r * pi * .5f;
        const float back = -(s + 2), angle = std::min(back, arc) / r;
        const float x = r * (1 - std::cos(angle)) + std::max(0.f, back - arc);
        return Point{std::copysign(x, radius), -2 - r * std::sin(angle)};
    };
    Traffic traffic;
    traffic.replenish = 60;
    auto& car = traffic.cars.emplace_back();
    car.pose.model = truck ? "truck10t" : "traffic";
    car.id = 1;
    car.speed = speed;
    car.pose.p = lane(-lead);
    for (int i = 0; i < 2 * (lead + 70); ++i)
        car.guide.route.append(lane(-lead + .5f * i));
    car.pose.yaw = yawOf(car.guide.direction());
    auto& walker = traffic.people.emplace_back();
    walker.id = 2;
    walker.speed = walkingSpeed;
    walker.crossing = true;
    walker.start = Point{std::cos(skew), std::sin(skew)} * (10.f * side);
    walker.end = -walker.start;
    walker.progress = progress;
    walker.pose.p = mix(walker.start, walker.end, progress);
    const Point destination = walker.end;
    const auto overlap = [&] {
        const BodySweep body(car.pose, car.pose, car.dimensions());
        return body.pedestrian(walker.pose.p, walker.pose.height).has_value();
    };
    const bool occupied = overlap();
    if (occupied)
        return {};
    Pose observer;
    observer.p = {80, 80};
    CrossingTrial result;
    result.valid = true;
    for (int i = 0; i < 45 * 30 && !(result.cleared && result.crossed); ++i) {
        const float previous = car.speed;
        const Point end = walker.end;
        traffic.tick(city, {observer, 0}, i / 30.f, 1.f / 30);
        result.maxSpeedLoss = std::max(result.maxSpeedLoss, previous - car.speed);
        result.overlap |= overlap();
        result.retreated |= walker.end != end && walker.progress > 0;
        result.crossed |= distance(walker.pose.p, destination) < .09f;
        result.cleared |= car.pose.p.z > 10;
    }
    return result;
}

BendTrial bendTrial(float radius, float speed, float arc, float rain) {
    Guidance guide;
    auto& route = guide.route;
    Point p{};
    route.append(p);
    float yaw = 0;
    const auto straight = [&](float length) {
        p += heading(yaw) * length;
        route.append(p);
    };
    const auto bend = [&](float angle) {
        const float r = std::copysign(radius, angle);
        const Point centre = p + left(heading(yaw)) * r;
        const float begin = yaw;
        const int samples = std::max(5, int(std::abs(angle * r) / .6f));
        for (int k = 1; k <= samples; ++k) {
            yaw = begin + angle * k / samples;
            p = centre - left(heading(yaw)) * r;
            route.append(p);
        }
    };
    straight(std::max(12.f, speed * 2));
    bend(arc);
    bend(-arc);
    straight(std::max(28.f, speed * 3));

    constexpr float dt = 1.f / Game::frequency;
    Driver car;
    car.speed = speed;
    BendTrial result;
    const int ticks = int(1.5f * route.length() / (speed * dt));
    for (int i = 0; i < ticks; ++i) {
        guide.along = route.project(car.car.p, guide.along - 3, guide.along + 12);
        const bool finished = guide.remaining() < 5;
        if (finished) {
            result.complete = true;
            break;
        }
        const float error = distance(car.car.p, route.sample(guide.along));
        result.peakError = std::max(result.peakError, error);
        result.totalError += error;
        const float previous = car.car.steer;
        car.follow(speed, car.steerTowards(guide), dt, rain);
        const float rate = std::abs(car.car.steer - previous) / dt;
        result.peakSteerRate = std::max(result.peakSteerRate, rate);
        ++result.ticks;
    }
    return result;
}

namespace {
constexpr float dt = 1.f / Game::frequency;

Json bends() {
    int cases = 0, timeouts = 0, ticks = 0;
    float peak = 0, steering = 0;
    double total = 0;
    for (float radius : {6.f, 8.f, 12.f, 18.f, 28.f, 50.f, 75.f, 100.f, 140.f, 200.f, 250.f, 350.f}) {
        for (float speed : {1.75f, 3.f, 4.f, 6.f, 8.f, 10.f, 12.f, 14.f, 17.f, 20.f, 23.f, 26.f, 30.f}) {
            const float lock = physics::maxSteer / (1 + speed / physics::steerSpeed);
            const bool feasible =
                speed * speed / radius <= 5.8f && physics::wheelbase / std::tan(lock) <= .95f * radius;
            const bool longRun = radius / speed > 12;
            if (!feasible || longRun)
                continue;
            for (float angle : {.6f, -pi / 2}) {
                for (float rain : {0.f, 1.f}) {
                    const auto test = bendTrial(radius, speed, angle, rain);
                    ++cases;
                    timeouts += !test.complete;
                    peak = std::max(peak, test.peakError);
                    steering = std::max(steering, test.peakSteerRate);
                    total += test.totalError;
                    ticks += test.ticks;
                }
            }
        }
    }
    return {{"cases", cases},     {"timeouts", timeouts},        {"ticks", ticks},
            {"peakErrorM", peak}, {"meanErrorM", total / ticks}, {"peakSteerRadS", steering}};
}

Json crossings() {
    auto city = straightRoad(14);
    city.graph.roads.front().limit = 50;
    int total = 0, excluded = 0, overlaps = 0, blocked = 0, sudden = 0, returned = 0;
    const auto test = [&](bool truck, float lead, float speed, float skew, float walk, float start) {
        for (int side : {-1, 1}) {
            for (float turn : {0.f, -7.f, 7.f, 14.f}) {
                const auto trial = crossingTrial(city, truck, lead, speed, skew, walk, start, side, turn);
                if (!trial.valid) {
                    ++excluded;
                    continue;
                }
                ++total;
                overlaps += trial.overlap;
                blocked += !trial.cleared || !trial.crossed;
                returned += trial.retreated;
                sudden += trial.maxSpeedLoss > 6.8f / 30 + .001f;
            }
        }
    };
    for (bool truck : {false, true})
        for (float lead : {4.f, 8.f, 12.f, 16.f, 20.f, 28.f})
            for (float speed : {2.f, 5.f, 8.f, 11.f})
                for (float skew : {-.35f, 0.f, .35f})
                    for (float walk : {1.2f, 1.6f})
                        for (float start : {0.f, .2f, .4f, .6f, .8f})
                            test(truck, lead, speed, skew, walk, start);
    return {{"cases", total},       {"initialOverlapsExcluded", excluded},
            {"overlaps", overlaps}, {"timeouts", blocked},
            {"retreats", returned}, {"emergencyStops", sudden}};
}

Json merges(const City& city) {
    int total = 0, excluded = 0, overlaps = 0, blocked = 0, sudden = 0;
    const auto test = [&](int degrees, float lead, float speed, float difference) {
        for (float offset : {-2.f, 0.f, 2.f}) {
            for (bool reversed : {false, true}) {
                const auto result = mergeTrial(city, degrees, lead, speed, difference, offset, reversed);
                if (!result.valid) {
                    ++excluded;
                    continue;
                }
                ++total;
                overlaps += result.overlap;
                blocked += !result.cleared;
                sudden += result.maxSpeedLoss > 6.8f / 30 + .001f;
            }
        }
    };
    for (int angle = 1; angle <= 90; ++angle)
        for (float lead : {10.f, 15.f, 20.f, 25.f, 30.f, 35.f})
            for (float speed : {2.f, 4.f, 6.f, 8.f, 10.f})
                for (float difference : {-5.f, 0.f, 5.f, 10.f, 15.f, 20.f})
                    test(angle, lead, speed, difference);
    return {{"cases", total},
            {"initialOverlapsExcluded", excluded},
            {"overlaps", overlaps},
            {"timeouts", blocked},
            {"emergencyStops", sudden}};
}

Json oncoming() {
    const auto city = slopingBend();
    int total = 0, overlaps = 0, blocked = 0, sudden = 0;
    const auto test = [&](float speedA, float speedB, float a, float b) {
        for (bool reversed : {false, true}) {
            const auto result = passingTrial(city, a, b, speedA, speedB, reversed);
            require(result.valid, "the sloping bend starts with both lanes clear");
            ++total;
            overlaps += result.overlap;
            blocked += !result.cleared;
            sudden += result.maxSpeedLoss > 6.8f / 30 + .001f;
        }
    };
    for (float speedA : {2.4f, 4.f, 5.f})
        for (float speedB : {2.4f, 4.f, 5.f})
            for (int a = 0; a <= 8; a += 2)
                for (int b = 0; b <= 8; b += 2)
                    test(speedA, speedB, a, b);
    return {{"cases", total}, {"overlaps", overlaps}, {"timeouts", blocked}, {"emergencyStops", sudden}};
}

Json walls(const Catalog& catalog, City& city) {
    Game g(catalog, city);
    g.prefs.traffic = g.prefs.rules = false;
    g.traffic = {};
    g.setScreen(Screen::Road);
    const auto energy = [](const Driver& d) {
        const auto spin = d.yawRate * (physics::wheelbase * .5f);
        return squared(d.velocity()) + spin * spin;
    };
    int cases = 0, ticks = 0, gains = 0, penetrations = 0;
    const auto test = [&](Point centre, float ray) {
        city.center = centre;
        auto normal = left(heading(ray)), tangent = heading(ray);
        const auto wall = centre + normal * 2;
        city.walls.clear();
        city.obstacles = Grid{30};
        city.addWall(wall - tangent * 200, wall + tangent * 200, -1, 3);
        for (float speed : {5.f, 15.f, 30.f, -5.f}) {
            for (int angle = 1; angle <= 90; ++angle) {
                ++cases;
                g.driver = {};
                auto& car = g.driver.car;
                car.p = wall - normal * 2.5f;
                car.yaw = ray + angle * rad + (speed < 0 ? pi : 0);
                g.driver.speed = speed;
                for (int i = 0; i < 2 * Game::frequency; ++i) {
                    const auto before = energy(g.driver);
                    g.update(dt);
                    ++ticks;
                    gains += energy(g.driver) - before > .001f;
                    penetrations += city.collision(car.p, heading(car.yaw), car.height);
                }
            }
        }
    };
    for (float x : {0.f, 10000.f, 18000.f, -5000.f})
        for (float ray : {0.f, .3f, pi / 4, 2.541f})
            test({x, x * .6f}, ray);
    return {{"cases", cases}, {"ticks", ticks}, {"energyGains", gains}, {"penetrations", penetrations}};
}

Json braking(float rain, float grade, float turn) {
    Driver d;
    d.grade = grade;
    d.speed = 80 / 3.6f;
    float travel = 0, peak = 0;
    int ticks = 0;
    while (d.groundSpeed() > .001f && ticks < 10 * Game::frequency) {
        const auto p = d.car.p, v = d.velocity();
        d.advance({0, 1, turn}, dt, rain);
        travel += distance(d.car.p, p);
        peak = std::max(peak, length(d.velocity() - v) / dt);
        ++ticks;
    }
    require(d.groundSpeed() <= .001f, "the car stops during the braking test");
    return {{"rain", rain},        {"grade", grade},      {"turn", turn},
            {"distanceM", travel}, {"timeS", ticks * dt}, {"peakMps2", peak}};
}

float launch(const string& model) {
    Driver d;
    d.car.model = model;
    for (int i = 1; i <= Game::frequency * 30; ++i) {
        d.advance({1}, dt, 0);
        const bool reached = d.speed * 3.6f >= 100;
        if (reached)
            return i * dt;
    }
    throw std::runtime_error("did not reach 100 km/h");
}
} // namespace

void measurePhysics(const Catalog& catalog) {
    auto city = straightRoad();
    auto stops = Json::array();
    for (float rain : {0.f, 1.f})
        for (float grade : {-.1f, 0.f, .1f})
            for (float turn : {0.f, 1.f})
                stops.push_back(braking(rain, grade, turn));
    const auto junctions = merges(city);
    const auto curves = bends();
    const auto pedestrians = crossings();
    const auto passing = oncoming();
    const auto impacts = walls(catalog, city);
    const Json report = {{"physicsHz", Game::frequency},
                         {"secondsTo100Kmh", {{"car", launch("car")}, {"taxi", launch("taxi")}}},
                         {"brakingFrom80Kmh", stops},
                         {"bends", curves},
                         {"walls", impacts},
                         {"crossings", pedestrians},
                         {"oncoming", passing},
                         {"merges", junctions}};
    std::cout << report.dump() << '\n';
    require(curves.at("timeouts") == 0 && curves.at("peakErrorM") < .55f,
            "the pilot stays within 55 cm of the path through both bends");
    require(impacts.at("penetrations") == 0 && impacts.at("energyGains") == 0,
            "no wall penetration or kinetic energy gain under coasting");
    require(junctions.at("overlaps") == 0 && junctions.at("timeouts") == 0,
            "non-overlapping merges complete without interpenetration");
    require(passing.at("overlaps") == 0 && passing.at("timeouts") == 0 && passing.at("emergencyStops") == 0,
            "oncoming cars negotiate the sloping bend without emergency intervention");
    require(pedestrians.at("overlaps") == 0 && pedestrians.at("timeouts") == 0,
            "both the vehicle and the walker reach the far side without overlapping");
}
