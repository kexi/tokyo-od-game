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
    require(ticket.name == "安全運転義務違反" && ticket.seconds == game.seconds &&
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
    require(game.tickets.size() == 2 && game.tickets.back().name == "人身事故" &&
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
        car.guide.route.append({0, braking ? .25f : 200.f});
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

void checkPlayerSpace() {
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
    require(taxi.blocksWalk({-2, 0}, {2, 0}, 0) && !taxi.blocksWalk({-2, 0}, {2, 0}, 5),
            "pedestrians walk around a car left behind by a taxi passenger on the same storey");
    require(walking.blocksWalk({-.55f, 0}, {-.48f, 0}, 0), "a second walker yields to the player");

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
    checkPlayerSpace();
    checkTrafficForces();
}
