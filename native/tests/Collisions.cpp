#include "Checks.hpp"
#include "Game.hpp"

using namespace tokyo;
namespace {
constexpr float dt = 1.f / Game::frequency;

void checkWalls(const Catalog& catalog, City& city) {
    city.addWall({2, -200}, {2, 200}, -1, 3);
    const Point start{.6f, 0}, facing = heading(15 * rad);
    require(city.collision(start, facing, 0),
            "the front corner meets a wall before the centre of the bumper");
    require(city.collision(start, -facing, 0), "the rear corner has the same clearance");
    require(!city.collision(start, facing, 4) && !city.collision(start, facing, -3),
            "a wall above a tunnel or below a bridge is clear");
    require(!city.collision({1.079f, 0}, {0, 1}, 0), "one millimetre of space along a wall is enough");

    Game g(catalog, city);
    g.prefs.traffic = g.prefs.rules = false;
    g.setScreen(Screen::Road);
    g.traffic = {};
    const auto approach = [&](float angle) {
        g.driver = {};
        g.keys = {.2f};
        g.driver.car.p = {-1, 0};
        g.driver.car.yaw = angle * rad;
        g.driver.speed = 15;
        for (int i = 0; i < Game::frequency; ++i) {
            g.update(dt);
            const auto& car = g.driver.car;
            const float reach = playerBody.reach(heading(car.yaw), {1, 0});
            require(car.p.x + reach <= 2.0001f, "no part of the car passes through the wall");
        }
    };
    approach(15);
    require(g.driver.velocity().z > 10 && g.driver.car.p.z > 11,
            "scraping alongside a barrier preserves most of the tangential motion");
    approach(90);
    require(g.driver.groundSpeed() < .1f && std::abs(g.driver.car.p.x + .15f) < .01f,
            "a square impact stops at the bumper, even while applying power");
    g.keys = {0, 1};
    for (int i = 0; i < Game::frequency; ++i)
        g.update(dt);
    require(g.driver.speed < -1 && g.driver.car.p.x < -.5f, "a driver can back away after a collision");
    city.addWall({1, 2.05f}, {1, 2.06f}, 0, 1);
    Pose from, to;
    to.p = {.18f, -.18f};
    const auto corner = BodySweep(from, to).walls(city);
    require(!city.collision(from.p, {0, 1}, 0) && !city.collision(to.p, {0, 1}, 0) && corner &&
                std::abs(corner->fraction - 4.f / 9) < .0001f && corner->normal.x < -.99f,
            "a short wall end crossing a corner between two clear poses is still a hit");
    from.p = {.15f, 0};
    to.p = {0, 0};
    require(city.collision(from.p, {0, 1}, 0) && !BodySweep(from, to).walls(city),
            "an initially overlapping car is free to leave");
    city.addWall({18002, -200}, {18002, 200}, -1, 3);
    from.p = {17999.66015625f, 0};
    from.yaw = std::atan2(playerBody.halfLength, playerBody.halfWidth);
    to = from;
    to.p.x = std::nextafter(from.p.x, 18002.f);
    require(!city.collision(from.p, heading(from.yaw), 0) && city.collision(to.p, heading(to.yaw), 0) &&
                BodySweep(from, to).walls(city),
            "a one-ULP movement at 18 km cannot skip a wall when the midpoint rounds back");
    city.walls.clear();
    city.obstacles = Grid{30};
}

void checkImpulses() {
    Traffic::Driver sedan, bus, truck;
    bus.pose.model = "bus";
    truck.pose.model = "truck10t";
    require(sedan.mass() == 1410.5f && bus.mass() == 9700 + 6 * 60.5f && truck.mass() == 11400.5f,
            "an unloaded truck, bus with five passengers and sedan all carry a driver");
    bus.id = truck.id = 37;
    require(bus.mass() >= 10063 && bus.mass() <= 12180.5f && truck.mass() > 11400.5f &&
                truck.mass() <= 24900.5f,
            "vehicle load remains within capacity");

    const auto change = [&](const Traffic::Driver& target, float speed, float bounce) {
        ImpactBody a({0, speed}, 0, 1450.5f, 1.35f * 1.35f);
        auto b = target.bodyAtContact();
        const ContactPatch patch{{0, -1}, {0, 2.15f}, {0, -target.dimensions().halfLength}, 0, 0};
        const auto impact = resolveImpact(patch, a, b);
        const float j = speed * (1 + bounce) / (a.inverseMass + b.inverseMass);
        require(std::abs(impact.impulse - j) < .01f && impact.closing == speed,
                "the impulse uses both masses and the pre-impact closing speed");
        require(std::abs(a.velocity.z - (speed - j * a.inverseMass)) < .0001f &&
                    std::abs(b.velocity.z - j * b.inverseMass) < .0001f && !a.yawRate && !b.yawRate,
                "a centred impulse changes both momenta equally and does not spin either car");
        require(resolveImpact(patch, a, b).impulse == 0, "separating bodies do not collide a second time");
        return speed - a.velocity.z;
    };
    require(change(bus, 14, .1f) > change(sedan, 14, .1f), "a bus slows the driver more than a sedan");
    change(truck, 1, .4f);
    change(sedan, .2f, 0);

    const auto energy = [](const ImpactBody& b) {
        return (squared(b.velocity) / b.inverseMass + b.yawRate * b.yawRate / b.inverseInertia) * .5f;
    };
    ImpactBody a({2, 14}, .3f, 1450.5f, 1.35f * 1.35f);
    auto b = sedan.bodyAtContact();
    const auto total = energy(a) + energy(b);
    const auto momentum = a.velocity / a.inverseMass;
    const ContactPatch offCentre{{0, -1}, {.8f, 2.15f}, {-.8f, -2.2f}, 0, 0};
    const auto impact = resolveImpact(offCentre, a, b);
    require(impact.closing > 0 && std::abs(a.yawRate) > .5f && std::abs(b.yawRate) > .5f,
            "a corner impact transfers angular momentum");
    require(energy(a) + energy(b) < total &&
                distance(a.velocity / a.inverseMass + b.velocity / b.inverseMass, momentum) < .005f,
            "friction dissipates energy without changing the momentum of the pair");
}

void checkPeople() {
    Traffic traffic;
    auto& person = traffic.people.emplace_back();
    Pose player;
    person.id = 17;
    person.pose.p = {1.07f, 2.30f};
    const auto hit = traffic.collision(player);
    require(hit && hit->person && hit->id == person.id, "a pedestrian can touch the corner of the bumper");
    person.pose.p = {1.12f, 2.35f};
    require(!traffic.collision(player), "a pedestrian outside the rounded corner is clear");
    person.pose.p = {0, 2.3f};
    person.pose.height = 3;
    require(!traffic.collision(player), "a pedestrian on an overpass is clear");
    Pose to;
    to.p = {0, 7};
    person.pose.height = 0;
    person.pose.p = {0, 3.5f};
    const auto across = traffic.firstContact(BodySweep(player, to));
    require(across && std::abs(across->patch.fraction - 1.1f / 7) < .0001f,
            "sweeping all the way past a pedestrian detects first contact");
}

void checkRearEnd(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.setScreen(Screen::Road);
    game.prefs.rules = false;
    game.traffic = {};
    game.traffic.replenish = 120;
    game.driver = {};
    game.driver.speed = 10;
    auto& target = game.traffic.cars.emplace_back();
    target.id = 22;
    target.pose.p = {0, 4.38f};
    target.guide.route.append(target.pose.p);
    target.guide.route.append({0, 180});
    game.update(dt);
    require(game.tickets.empty(), "turning rules off keeps the impulse but issues no ticket");
    require(game.driver.speed > 3 && game.driver.speed < 5 && target.speed > 5 && target.speed < 7 &&
                target.hold > 0,
            "a rear-end impact sets a stationary traffic car in motion");
    require(!game.traffic.collision(game.driver.car), "the bumpers remain separated at the end of the tick");
    game.keys.handbrake = true;
    for (int i = 0; i < Game::frequency * 2; ++i)
        game.update(dt);
    require(target.pose.p.z > 6 && target.speed == 0 && target.hold > 0,
            "the second car slides to a stop before its lane controller takes over");
    const auto resting = target.pose.p;
    for (int i = 0; i < 30 * 21 && target.hold > 0; i++)
        game.update(1.f / 30);
    game.update(1.f / 30);
    require(distance(target.pose.p, resting) < .02f && target.speed > 0,
            "after a hit traffic resumes from its resting place without a jump");
}

void rearEndWithRules(Game& game, float offset = 0) {
    game.setScreen(Screen::Road);
    game.prefs.rules = true;
    game.traffic = {};
    game.traffic.replenish = 120;
    game.driver = {};
    game.driver.belt = true;
    game.driver.speed = 10;
    auto& target = game.traffic.cars.emplace_back();
    target.id = 37;
    target.pose.p = {offset, 4.38f};
    target.guide.route.append(target.pose.p);
    target.guide.route.append({0, 150});
    game.update(dt);
}

void checkImpactTickets(const Catalog& catalog) {
    const auto city = straightRoad();
    Game game(catalog, city);
    rearEndWithRules(game);
    require(game.tickets.size() == 1 && game.driver.groundSpeed() < 5, "one ticket for the first impact");
    const auto& ticket = game.tickets.front();
    require(ticket.kind == law::Kind::safeDriving && ticket.seconds == game.seconds &&
                ticket.points == game.record.points && ticket.fine == game.record.fines &&
                ticket.speedKmh > 35.9f && ticket.speedKmh <= 36,
            "the ticket records the speed before momentum is transferred");
    game.keys.handbrake = true;
    for (int i = 0; i < 2 * Game::frequency; ++i)
        game.update(dt);
    require(game.tickets.size() == 1 && game.tickets.front().speedKmh > 35.9f &&
                game.driver.groundSpeed() == 0,
            "the same collision is not charged twice and the stored speed survives braking");
    game.action(Action::NextDay);
    require(game.tickets.empty() && game.record.points == 0 && game.record.fines == 0,
            "the next drive starts with no previous ticket");
}

void checkConsecutiveContacts(const Catalog& catalog) {
    const auto city = straightRoad();
    Game game(catalog, city);
    rearEndWithRules(game, 1.15f);
    require(game.tickets.size() == 1 && game.driver.groundSpeed() > 3,
            "the initial contact leaves the car moving");
    auto& walker = game.traffic.people.emplace_back();
    walker.id = 40;
    walker.pose.p = walker.start = game.driver.car.p + Point{-.7f, 2.58f};
    walker.end = walker.start - Point{8, 0};
    walker.speed = 0;
    float remaining = 0;
    for (int i = 0; i < 30 && game.playing(); ++i) {
        remaining = game.driver.groundSpeed();
        game.update(dt);
    }
    require(game.accident && game.screen == Screen::Report && game.driver.groundSpeed() == 0,
            "a prior vehicle contact cannot suppress the pedestrian incident workflow");
    require(game.tickets.size() == 2 && game.tickets.back().kind == law::Kind::injury &&
                std::abs(game.tickets.back().speedKmh - 3.6f * remaining) < .1f && game.record.points == 5 &&
                game.record.fines == 9000,
            "the incident uses its own speed without duplicating the unsafe driving charge");
}

void checkHeightTransition() {
    Pose from, to, other;
    to.p.z = .05f;
    to.height = .025f;
    other.p.z = 4.38f;
    other.height = 1.71f;
    const auto shape = Traffic::Driver{}.dimensions();
    require(!BodySweep(from, from).vehicle(other, shape) && BodySweep(from, to).vehicle(other, shape),
            "a bumper can enter the same vertical band during a traffic tick");
    Pose above = other;
    above.height = 3;
    require(!BodySweep(from, to).vehicle(above, shape), "an overpass stays clear throughout the sweep");
    const auto city = straightRoad();
    Traffic traffic;
    traffic.replenish = 100;
    auto& follower = traffic.cars.emplace_back();
    follower.guide.route.append({}, {0, 1});
    follower.guide.route.append({0, 100}, {0, 1});
    follower.speed = 1.6f;
    traffic.tick(city, {other, 0}, 0, 1.f / 30);
    require(follower.pose.p == from.p && follower.speed == 0,
            "a height update cannot place a following car inside the stopped player's bumper");

    auto bridge = straightRoad();
    auto& deck = bridge.graph.roads.front();
    deck.deck = true;
    deck.y0 = deck.y1 = 6;
    follower.pose.height = 6 + deck.pavementLift();
    follower.speed = 5;
    follower.slideVelocity = {0, 5};
    follower.hold = 1;
    traffic.tick(bridge, {other, 0}, 0, 1.f / 30);
    require(follower.pose.p.z > .1f && std::abs(follower.pose.height - 6 - deck.pavementLift()) < .0001f,
            "a sliding vehicle stays on the same pavement as one under lane control");
}

void checkHeightIntervals() {
    Pose from, to, other;
    to.p.z = 10;
    to.height = 4;
    const BodySweep ramp(from, to);
    const auto size = Traffic::Driver{}.dimensions();
    other.p.z = 9;
    require(!ramp.vehicle(other, size) && !ramp.pedestrian({0, 7}, 0),
            "horizontal contact begins after leaving the other road's height interval");
    auto city = straightRoad();
    city.addWall({-5, 7}, {5, 7}, -1, 1);
    require(!ramp.walls(city), "the car has already climbed above a wall before reaching it");
    other.p.z = 5;
    other.height = 4;
    const auto car = ramp.vehicle(other, size);
    const auto person = ramp.pedestrian({0, 6}, 4);
    require(car && person && std::abs(car->fraction - .575f) < .0001f &&
                std::abs(person->fraction - .575f) < .0001f,
            "first contact is the first time that both height and footprint overlap");
    city.addWall({-5, 6}, {5, 6}, 4, 6);
    const auto overhead = ramp.walls(city);
    require(overhead && std::abs(overhead->fraction - .625f) < .0001f,
            "the later overhead contact wins over a lower wall with no time in common");
    const BodySweep descending(to, from);
    require(!descending.pedestrian({0, 3}, 4),
            "leaving a higher level before a crossing works on the descent as well");

    auto hill = straightRoad();
    auto& road = hill.graph.roads.front();
    road.y0 = -40;
    road.y1 = 40;
    Guidance guide;
    guide.route.append({}, {0, 1});
    guide.route.append({0, 40}, {0, 1});
    hill.addWall({-6, 13.25f}, {6, 13.25f}, -1, 1.12f);
    guide.checkBarriers(hill, playerBody);
    require(!guide.blockedAt, "the route preview clears a low wall before the bumper reaches it");
    hill.addWall({-6, 13.25f}, {6, 13.25f}, -1, 1.2f);
    guide.checkBarriers(hill, playerBody);
    require(guide.blockedAt && std::abs(*guide.blockedAt - (13.25f - playerBody.halfLength)) < .001f,
            "a taller wall on the same slope still stops the car at its bumper");
}

void checkPlayerHeight(const Catalog& catalog) {
    const auto city = straightRoad();
    Game game(catalog, city);
    game.setScreen(Screen::Road);
    game.prefs.rules = false;
    game.traffic = {};
    game.traffic.replenish = 120;
    auto& stopped = game.traffic.cars.emplace_back();
    stopped.parked = true;
    stopped.pose.p = {0, 4.38f};
    stopped.pose.height = 1.701f;
    game.driver = {};
    game.driver.speed = 10;
    game.driver.verticalSpeed = 1;
    game.update(dt);
    require(game.driver.car.height > .001f && game.driver.groundSpeed() < 6 &&
                !game.traffic.collision(game.driver.car),
            "the player resolves a contact in the tick that the suspension enters the other level");
}

void checkMergingTraffic(const City& city) {
    Traffic flow;
    Traffic::Driver follower;
    follower.guide.route.append({});
    follower.guide.route.append({0, 60});
    auto& lead = flow.cars.emplace_back();
    lead.id = 1;
    lead.pose.yaw = 4.4f * rad;
    const auto ahead = heading(lead.pose.yaw);
    lead.pose.p = Point{0, 32} - ahead * 7;
    lead.guide.route.append(lead.pose.p);
    lead.guide.route.append(lead.pose.p + ahead * 60);
    const float speed = flow.safeSpeed(follower.pose, 0, follower.dimensions().halfLength, &follower);
    require(speed > 5 && speed < 15,
            "a stopped leader 25 m ahead on a gentle bend leaves room to follow and brake");

    for (bool reversed : {false, true}) {
        const auto shallow = mergeTrial(city, 5, 30, 2, 0, 0, reversed);
        require(shallow.valid && shallow.cleared && !shallow.overlap &&
                    shallow.maxSpeedLoss < 6.8f / 30 + .001f,
                "a shallow merge gives one driver room to yield before both cars accelerate");
    }
    for (int degrees : {10, 17, 30, 50, 77, 90}) {
        for (bool reversed : {false, true}) {
            const auto merge = mergeTrial(city, degrees, 25, 6, 0, 0, reversed);
            require(merge.valid && !merge.overlap,
                    "merging vehicles never share a footprint, even at a shallow angle");
            require(merge.cleared, "both cars leave the merge in either update order");
            const auto close = mergeTrial(city, degrees, 10, 10, 0, 2, reversed);
            require(!close.valid || (!close.overlap && close.cleared),
                    "two cars inside a merge agree on priority");
        }
    }
}

void checkYieldingVehicle() {
    Traffic traffic;
    auto& other = traffic.cars.emplace_back();
    other.pose.p = {2.3f, 6.65f};
    other.pose.yaw = -155 * rad;
    other.guide.route.append(other.pose.p);
    other.guide.route.append({-3, -5});
    Guidance bend;
    bend.route.append({});
    bend.route.append({-.5f, 2});
    bend.route.append({-2, 5});
    bend.route.append({-7, 9});
    const Pose car;
    const auto speed = [&] { return traffic.safeSpeed(car, 0, playerBody.halfLength, nullptr, &bend); };
    require(traffic.safeSpeed(car, 0, playerBody.halfLength) < 1 && speed() > 4,
            "the priority driver can turn when the yielding car blocks only the straight extension");
    other.pose.p = {-.25f, 4.9f};
    require(speed() < 1, "a stopped vehicle physically covering the turn still blocks the driver");
}

void checkTurningClearance() {
    Guidance turn;
    for (const auto p : Ring{{0, -.18f},
                             {-.75f, -.05f},
                             {-1.47f, .14f},
                             {-2.12f, .49f},
                             {-2.42f, 1.13f},
                             {-2.26f, 1.84f},
                             {-1.17f, 3.81f},
                             {-.56f, 6},
                             {-1, 9},
                             {-7, 16}})
        turn.route.append(p);
    Traffic traffic;
    auto& waiting = traffic.cars.emplace_back();
    for (const auto p : Ring{{-7.08f, -.54f},
                             {-5.76f, .16f},
                             {-3.91f, 1.44f},
                             {-2.25f, 2.95f},
                             {-.38f, 5.3f},
                             {.68f, 6.34f},
                             {2.63f, 7.45f},
                             {8, 11.6f}})
        waiting.guide.route.append(p);
    waiting.pose.p = waiting.guide.route.path.front();
    waiting.pose.yaw = 64.7f * rad;
    Pose car;
    car.yaw = -83.3f * rad;
    const auto safe = [&] { return traffic.safeSpeed(car, 0, playerBody.halfLength, nullptr, &turn); };
    const float allowed = safe();
    require(allowed > 0 && allowed < 3, "the inner turn can creep clear of the waiting car's corner");
    waiting.pose.model = "bus";
    require(safe() == 0, "the nose of a longer vehicle actually occupies the same turn");
}

void checkBarriers(const Catalog& catalog) {
    City city;
    auto street = [](Point from, Point to) {
        Road road;
        road.a = from;
        road.b = to;
        road.width = 7;
        road.limit = 50;
        return road;
    };
    const auto first = street({0, 0}, {0, 40});
    city.graph.build({first, street({0, 40}, {0, 130}), street({0, 130}, {0, 200}), street({0, 40}, {36, 40}),
                      street({36, 40}, {36, 130}), street({36, 130}, {0, 130})});
    city.indexRoadSurfaces();
    Pose car;
    car.p = first.lanePoint(1, 5);
    const Point goal = first.lanePoint(1, 35) + Point{0, 150};
    Guidance guide;
    city.addWall({-7, 80}, {7, 80}, 5, 20);
    guide.planDrive(city, car, 0, goal);
    require(!guide.blockedAt && guide.route.steps.size() == 3,
            "the route stays on the direct road under an overhead structure");
    city.addWall({-7, 80}, {7, 80}, -1, 3);
    guide.planDrive(city, car, 0, goal);
    require(!guide.blockedAt && guide.route.steps.size() == 5 && distance(guide.route.path.back(), goal) < 22,
            "the pilot takes the open side road without shortening the destination");
    city.addWall({30, 80}, {43, 80}, -1, 3);
    guide.planDrive(city, car, 0, goal);
    require(guide.blockedAt && std::abs(*guide.blockedAt - (75.f - playerBody.halfLength)) < .01f &&
                distance(guide.route.path.back(), goal) < 22,
            "when both ways are blocked the stop is measured from the bumper on the original route");

    Game game(catalog, city);
    game.setScreen(Screen::Road);
    game.prefs.traffic = false;
    game.traffic = {};
    game.driver.car = car;
    game.driver.speed = 13;
    game.action(Action::Pilot);
    for (int tick = 0; tick < 15 * Game::frequency && game.automatic; ++tick)
        game.update(dt);
    const float clearance = 80 - game.position().z - playerBody.halfLength;
    require(clearance > .5f && clearance < 2 && !game.automatic && game.driver.groundSpeed() == 0,
            "cruising without a destination brakes before a wall and returns control at rest");
}

void checkPedestrianTurn() {
    Traffic traffic;
    auto& walker = traffic.people.emplace_back();
    walker.pose.p = {1.91f, 2.4f};
    walker.start = walker.pose.p - Point{-.76f, 2.6f};
    walker.end = walker.pose.p + Point{-.38f, 1.3f};
    walker.progress = 2.f / 3;
    walker.speed = 1.35f;
    Pose car;
    const auto safe = [&] { return traffic.safeSpeed(car, 3.7f, playerBody.halfLength); };
    car.steer = -.39f;
    require(safe() > 3.7f, "a pedestrian outside a turn does not block the clear lane");
    car.steer = .39f;
    require(safe() < 3.7f, "the inside front corner yields before a pedestrian enters the straight path");
    walker.pose.height = 6;
    require(safe() > 3.7f, "turning traffic can pass a pedestrian on a footbridge");

    Guidance bend;
    bend.route.append({});
    bend.route.append({0, 6});
    bend.route.append({3, 9});
    bend.route.append({12, 14});
    car.steer = 0;
    walker.crossing = true;
    walker.progress = 0;
    walker.pose.height = 0;
    walker.start = walker.pose.p = {3, 9};
    walker.end = {-7, 6};
    const auto approach = [&] { return traffic.safeSpeed(car, 6, playerBody.halfLength, nullptr, &bend); };
    require(approach() < 6, "the turn leaves space to cross even while a pedestrian waits on the far kerb");
    walker.pose.p = walker.end;
    require(approach() > 6, "traffic can turn once the crosswalk has cleared");
}

void checkPassingClearance() {
    Traffic traffic;
    Guidance pilot;
    for (Point p : Ring{{0, 0}, {0, 6}, {2.4f, 18}, {6, 36}})
        pilot.route.append(p, {0, 1});
    auto& other = traffic.cars.emplace_back();
    for (Point p : Ring{{.3f, 18.42f}, {-2.1f, 6.42f}, {-2.1f, -18}})
        other.guide.route.append(p, {0, -1});
    other.pose.p = other.guide.route.path.front();
    other.pose.yaw = yawOf(other.guide.direction());
    const Pose car;
    const auto safe = [&] { return traffic.safeSpeed(car, 0, playerBody.halfLength, nullptr, &pilot); };
    require(safe() > 1 && safe() < 4,
            "on a narrow bend the two passenger cars can pass slowly in their opposing lanes");
    other.pose.model = "bus";
    require(safe() < 1, "a bus needs more space than the narrow bend provides");
}

void checkNarrowBends() {
    auto city = straightRoad(4.3f);
    city.graph.roads.front().limit = 30;
    const Ring west{{-39, 24},      {-10, 7},       {-6, 4.3f},     {-3.5f, 1.55f}, {-2.1f, -.5f},
                    {-1.4f, -2.8f}, {-1.5f, -5.1f}, {-2.3f, -7.2f}, {-3.1f, -8.4f}, {-38, -52}};
    const Ring east{{-33, -51},    {-3, -13},  {-1, -10}, {-.1f, -7}, {.35f, -3}, {.17f, .7f},
                    {-.17f, 5.5f}, {-.06f, 8}, {.6f, 10}, {1.8f, 12}, {30, 46}};
    Pose observer;
    observer.p = {100, 0};
    const auto pass = [&](float separation, float lead, float second, bool reverse) {
        Traffic traffic;
        traffic.replenish = 60;
        traffic.cars.resize(2);
        auto& a = traffic.cars[reverse];
        auto& b = traffic.cars[!reverse];
        const auto enter = [&](Traffic::Driver& car, int sign, const Ring& lane, float at, float speed) {
            car.id = sign == 1 ? 1 : 2;
            car.limit = speed / 5;
            car.speed = speed;
            for (const auto p : lane)
                car.guide.route.append({p.x * separation, p.z}, {0, sign});
            car.guide.along = at;
            car.pose.p = car.guide.route.sample(at);
            car.pose.yaw = yawOf(car.guide.direction());
        };
        enter(a, -1, west, lead, 4);
        enter(b, 1, east, second, 4.8f);
        const auto cleared = [&] { return a.pose.p.z < -13 && b.pose.p.z > 13; };
        for (int tick = 0; tick < 25 * 30 && !cleared(); ++tick) {
            const float beforeA = a.speed, beforeB = b.speed;
            traffic.tick(city, {observer, 0}, tick / 30.f, 1.f / 30);
            const BodySweep body(a.pose, a.pose, a.dimensions());
            require(!body.vehicle(b.pose, b.dimensions()), "opposing traffic leaves room for rear corners");
            require(std::max(beforeA - a.speed, beforeB - b.speed) <= 6.8f / 30 + .001f,
                    "the yielding driver can stop before the turn without emergency intervention");
        }
        require(cleared(), "both cars leave the narrow bend in either order");
    };
    for (float separation : {1.f, 1.05f, 1.12f, 1.25f, 1.32f})
        for (float lead : {14.f, 17.f, 20.f, 23.f, 26.f})
            for (float second : {16.f, 19.f, 22.f, 25.f, 28.f})
                for (bool reverse : {false, true})
                    pass(separation, lead, second, reverse);
}

void checkSlopedBend() {
    const auto city = slopingBend();
    for (bool reversed : {false, true}) {
        const auto pass = passingTrial(city, 0, 0, 5, 4, reversed);
        require(pass.valid && pass.cleared && !pass.overlap,
                "opposing cars plan for the same bend even when they approach at different heights");
        require(pass.maxSpeedLoss <= 6.8f / 30 + .001f, "neither driver has to stop abruptly at the crest");
    }
}

void checkCrossings() {
    auto city = straightRoad(14);
    city.graph.roads.front().limit = 50;
    for (int side : {-1, 1}) {
        const auto secondLane = crossingTrial(city, true, 8, 5, 0, 1.6f, .4f, side, 0);
        require(secondLane.valid && secondLane.cleared && secondLane.crossed && !secondLane.overlap &&
                    secondLane.maxSpeedLoss < 6.8f / 30 + .001f,
                "a walker already crossing can pause before stepping into a braking truck's lane");
        const auto ample = crossingTrial(city, true, 20, 5, .35f, 1.55f, .2f, side, 7);
        require(ample.valid && !ample.overlap && !ample.retreated && ample.crossed && ample.cleared,
                "a turning truck keeps the whole remaining crossing clear");
        const auto late = crossingTrial(city, false, 4, 8, 0, 1.2f, 0, side, 0);
        require(late.valid && !late.overlap && !late.retreated && late.crossed && late.cleared,
                "a walker stays on the kerb if a car can no longer stop before the crossing");
        const auto blocked = crossingTrial(city, true, 4, 2, 0, 1.2f, .2f, side, 0);
        require(blocked.valid && !blocked.overlap && blocked.retreated && blocked.crossed && blocked.cleared,
                "a walker blocked mid-crossing by a truck reaches the original destination on retry");
    }
}

void checkTrafficForces() {
    const auto city = straightRoad();
    const auto advance = [&](const string& model, float speed, float rain, bool braking, float yaw = 0.f) {
        Traffic traffic;
        traffic.replenish = 60;
        auto& car = traffic.cars.emplace_back();
        car.pose.model = model;
        car.pose.yaw = yaw;
        car.id = 1;
        car.speed = speed;
        car.guide.route.append({0, 0});
        car.guide.route.append({0, 200});
        if (braking)
            car.guide.blockedAt = 0;
        Pose observer;
        observer.p = {80, 0};
        traffic.tick(city, {observer, 0}, 0, 1.f / 30, nullptr, rain);
        return std::pair{(car.speed - speed) * 30, car.speed * angleDelta(yaw, car.pose.yaw) * 30};
    };
    const auto sedan = advance("traffic", 4, 0, false);
    const auto bus = advance("bus", 4, 0, false);
    const auto truck = advance("truck10t", 4, 0, false);
    require(bus.first > 0 && truck.first > 0 && sedan.first > bus.first && sedan.first > truck.first,
            "a loaded bus and truck take longer than a sedan to launch");
    const auto dry = advance("bus", 12, 0, true);
    const auto wet = advance("bus", 12, 1, true);
    require(dry.first < wet.first && wet.first < 0 && dry.first > -5.41f,
            "heavy traffic takes longer to slow down on a wet road");
    const auto corner = advance("traffic", 12, 1, true, .24f);
    require(corner.second < 0 && std::hypot(corner.first, corner.second) < 6.95f,
            "braking traffic has less lateral grip for a turn in rain");
}

void checkTrafficObstacles() {
    auto city = straightRoad();
    Pose player;
    player.p = {20, 0};
    Traffic flow;
    flow.replenish = 100;
    auto& car = flow.cars.emplace_back();
    car.speed = 6;
    car.guide.route.append({0, 0});
    car.guide.route.append({0, 100});
    const auto advance = [&] { flow.tick(city, {player, 0}, 0, 1.f / 30); };
    auto& walker = flow.people.emplace_back();
    walker.start = walker.pose.p = {0, 2.5f};
    walker.end = {0, 12};
    walker.speed = 1.2f;
    advance();
    require(car.speed == 0 && car.pose.p == Point{} && walker.progress > 0,
            "a traffic vehicle does not enter a pedestrian during a braking step");
    car.parked = true;
    walker.start = walker.pose.p = {1.21f, 0};
    walker.end = {-5, 0};
    walker.progress = 0;
    advance();
    require(walker.progress == 0, "a pedestrian cannot walk through a parked NPC");
    car.pose.height = 5;
    advance();
    require(walker.progress > 0, "a pedestrian can walk under a parked vehicle on a bridge");
    flow.people.clear();
    car.parked = false;
    car.pose.height = 0;
    car.speed = 9;
    city.addWall({-5, 2.3f}, {5, 2.3f}, -1, 4);
    advance();
    require(car.speed == 0 && car.pose.p == Point{} && car.pose.lights.y == 1,
            "a vehicle that cannot brake in time stays on the approach side of the facade");
}

void checkClearTrafficRoutes() {
    const auto lane = [](Point a, Point b) {
        Road road;
        road.a = a;
        road.b = b;
        road.width = 9;
        road.limit = 50;
        road.backward = 0;
        return road;
    };
    City city;
    city.graph.build({lane({0, -100}, {0, 520}), lane({0, 520}, {100, 520}), lane({100, 520}, {100, -100}),
                      lane({100, -100}, {0, -100})});
    city.indexRoadSurfaces();
    Pose player;
    player.p = {40, 0};
    const std::array<BusLocation, 1> stops{{{{0, 0}, 0}}};
    const auto buses = [&] {
        Traffic traffic;
        traffic.addBuses(city, {player, 0}, stops);
        return traffic.cars.size();
    };
    city.addWall({-8, 80}, {8, 80}, 5, 12);
    require(buses() == 1, "an overpass does not block the route of a new bus");
    city.addWall({-8, 80}, {8, 80}, -1, 2);
    require(buses() == 0, "a clear initial pose is insufficient when a wall blocks the lane 80 m ahead");
}

void checkPlayerSpace() {
    auto city = straightRoad();
    Pose car;
    const Traffic::Player moving{car, 5};
    const auto path = moving.stoppingPath();
    const Point beside{1.33f, 1.38f};
    require(!BodySweep(car, car).pedestrian(beside, 0) && path.pedestrian(beside, 0),
            "a new walker cannot appear beside a turning door when the survey changes");
    require(path.pedestrian({0, 5}, 0) && !path.pedestrian({0, 7.25f}, 0) && !path.pedestrian({0, 4}, 4),
            "only the forward stopping distance at this level is reserved");
    const Traffic::Player reverse{car, -5};
    require(reverse.stoppingPath().pedestrian({0, -5}, 0) && !reverse.stoppingPath().pedestrian({0, 5}, 0),
            "the spawning clearance follows reverse travel");

    car.p = {15, 20};
    Pose parked;
    const Traffic::Player taxi{car, 0, &parked};
    const Traffic::Player walking{car, 0, nullptr, Traffic::Player::Foot{{}, 0}};
    const auto held = [&](const Traffic::Player& user) {
        Traffic traffic;
        traffic.replenish = 60;
        auto& d = traffic.cars.emplace_back();
        d.pose.p = {0, -22};
        d.speed = 8;
        d.guide.route.append(d.pose.p);
        d.guide.route.append({0, 70});
        for (int tick = 0; tick < 20 * 30; ++tick) {
            const auto before = d.speed;
            traffic.tick(city, user, tick / 30.f, 1.f / 30);
            require(!user.occupied(BodySweep(d.pose, d.pose, d.dimensions())),
                    "traffic cannot enter the driver's space outside the active car");
            require(before - d.speed <= 6.8f / 30 + .001f, "drivers see the obstacle before contact");
        }
        return d.speed < .05f && d.pose.p.z < 0;
    };
    require(held(taxi), "traffic stops for the passenger's parked vehicle");
    require(held(walking), "traffic stops for the driver on foot");
    require(taxi.blocksWalk({-2, 0}, {2, 0}, 0) && !taxi.blocksWalk({-2, 0}, {2, 0}, 5),
            "pedestrians walk around a car left behind by a taxi passenger on the same storey");
    require(walking.blocksWalk({-.55f, 0}, {-.48f, 0}, 0), "a second walker yields to the player");

    Guidance guide;
    guide.route.append({0, -15}, {0, 1});
    guide.route.append({0, 40}, {0, 1});
    guide.checkBarriers(city, playerBody, &parked);
    require(guide.blockedAt && std::abs(*guide.blockedAt - (15 - 2 * playerBody.halfLength)) < .01f,
            "the taxi accounts for both bumpers when planning past the original car");
    Traffic empty;
    Pose from, to;
    from.p = {0, -6};
    const auto contact = empty.firstContact(BodySweep(from, to), &parked);
    require(contact && !contact->index && !contact->person,
            "the original parked car remains solid with the traffic pool disabled");
}

void checkStoppedPlayer(const City& city) {
    Traffic traffic;
    traffic.replenish = 60;
    Pose player;
    auto& other = traffic.cars.emplace_back();
    other.pose.p = {0, -4.42f};
    other.speed = 12;
    other.guide.route.append(other.pose.p);
    other.guide.route.append({0, 140});
    traffic.tick(city, {player, 0}, 0, 1.f / 30);
    require(!traffic.collision(player) && other.speed == 0,
            "a traffic tick cannot run through the bumper of a stationary player");
    auto& who = traffic.people.emplace_back();
    who.start = who.pose.p = {1.18f, 0};
    who.end = {-4, 0};
    who.speed = 1.5f;
    traffic.tick(city, {player, 0}, 0, 1.f / 30);
    require(!traffic.collision(player) && who.progress == 0,
            "a pedestrian waits outside the body of a stopped car");
    player.p = {0, 10};
    traffic.tick(city, {player, 0}, 0, 1.f / 30);
    require(who.progress > 0 && other.speed == 0, "the pedestrian resumes first while traffic yields");
    for (int i = 0; i < 60; ++i)
        traffic.tick(city, {player, 0}, 0, 1.f / 30);
    require(other.speed > 0 && !traffic.collision(player), "traffic can move once the pedestrian is clear");
}
} // namespace

void checkCollisions(const Catalog& catalog, City& city) {
    checkWalls(catalog, city);
    checkImpulses();
    checkPeople();
    checkRearEnd(catalog, city);
    checkImpactTickets(catalog);
    checkHeightTransition();
    checkConsecutiveContacts(catalog);
    checkHeightIntervals();
    checkPlayerHeight(catalog);
    checkStoppedPlayer(city);
    checkClearTrafficRoutes();
    checkPlayerSpace();
    checkMergingTraffic(city);
    checkYieldingVehicle();
    checkTurningClearance();
    checkBarriers(catalog);
    checkPedestrianTurn();
    checkCrossings();
    checkTrafficObstacles();
    checkPassingClearance();
    checkNarrowBends();
    checkSlopedBend();
    checkTrafficForces();
}
