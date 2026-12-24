#include "AccidentLaw.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include "Schemas.hpp"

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
    const float after = game.driver.groundSpeed() * 3.6f;
    require(game.tickets.size() == 1 && after > law::accidentKmh && after < 18,
            "one ticket for the first impact, which leaves the car above the speed of an accident");
    const auto& ticket = game.tickets.front();
    require(ticket.kind == law::Kind::safeDriving && ticket.seconds == game.seconds &&
                ticket.points == game.record.points && ticket.fine == game.record.fines &&
                ticket.speedKmh > 35.9f && ticket.speedKmh <= 36,
            "the ticket records the speed before momentum is transferred");
    require(ticket.status == Ticket::Status::Caught && ticket.by == Ticket::Detector::Accident &&
                ticket.id > 0 && !ticket.key.empty(),
            "the police at the accident catch its record at once, so its points count (main.ts book)");
    game.keys.handbrake = true;
    for (int i = 0; i < 2 * Game::frequency; ++i)
        game.update(dt);
    require(game.tickets.size() == 1 && game.tickets.front().speedKmh > 35.9f &&
                game.driver.groundSpeed() == 0,
            "the same collision is not charged twice and the stored speed survives braking");
    const int points = game.record.points, fines = game.record.fines;
    game.action(Action::NextDay);
    require(game.screen == Screen::DayEnd && game.tickets.size() == 1,
            "ending the day shows 1 日の終わり with the day's ticket");
    game.action(Action::NextDay);
    require(game.tickets.empty() && points > 0 && !decideSanction(points, 0).any() &&
                game.record.points == points && game.record.fines == fines,
            "the next drive starts with no previous ticket, the points and fines carried over below a 処分");
    require(game.history.size() == 1 && game.history.front().kind == law::Kind::safeDriving,
            "the day's ticket goes on into 違反の記録");
}

void checkConsecutiveContacts(const Catalog& catalog) {
    const auto city = straightRoad();
    Game game(catalog, city);
    rearEndWithRules(game, 1.15f);
    require(game.tickets.size() == 1 && game.driver.groundSpeed() * 3.6f > law::accidentKmh,
            "the initial contact leaves the car moving, fast enough to be an accident");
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
            "the injury is recorded at the car's speed going into it, and the unsafe driving charge is not "
            "repeated within its cooldown");
}

// A belted drive on the straight road with nobody else about.
void settle(Game& game, float yaw = 0) {
    game.setScreen(Screen::Road);
    game.prefs.rules = true;
    game.traffic = {};
    game.traffic.replenish = 1e6f;
    game.driver = {};
    game.driver.belt = true;
    game.driver.car.yaw = yaw;
}
int booked(const Game& game, law::Kind kind) {
    return int(std::count_if(game.tickets.begin(), game.tickets.end(),
                             [&](const auto& ticket) { return ticket.kind == kind; }));
}

// judgeVehicleBlow and judgePedestrianBlow at both sides of each speed.
void checkBlowJudgement() {
    using enum Struck;
    const float over = law::accidentKmh + .1f, under = law::accidentKmh - .1f;
    const float moving = law::standingKmh + .1f, standing = law::standingKmh - .1f;
    require(isBlowAccident(Building, over, 30) && !isBlowAccident(Building, under, 30) &&
                isBlowAccident(Vehicle, over, 30) && !isBlowAccident(Vehicle, under, 30),
            "a car or a wall is judged by the speed left after the blow, not by the speed going in");
    require(isBlowAccident(Post, 0, over) && !isBlowAccident(Post, 0, under) && isBlowAccident(Post, over, 3),
            "a post is judged by the higher of the speeds before and after");
    require(isBlowAccident(Vehicle, 11, moving) && !isBlowAccident(Vehicle, 11, standing) &&
                !isBlowAccident(Post, 11, standing),
            "a car that stood has caused no accident however hard it is pushed");
    require(!isBlowAccident(Ground, 60, 60), "a kerb or a tunnel wall is the ground, not something struck");
    const float hurt = law::hurtKmh + .1f, nudged = law::hurtKmh - .1f;
    require(isPersonAccident(moving, hurt) && !isPersonAccident(standing, hurt) &&
                !isPersonAccident(moving, nudged),
            "a person struck is an accident when the car moved by itself and hurt them");
}

// Run into from behind. The game only looks for contacts while the player's car moves, so it creeps
// back at `kmh`, under and over the speed at which a car stands.
void checkPushedCar(const Catalog& catalog) {
    const auto city = straightRoad();
    const auto runInto = [&](float kmh, float seconds = 0) {
        Game game(catalog, city);
        settle(game);
        game.driver.speed = -kmh / 3.6f;
        auto& other = game.traffic.cars.emplace_back();
        other.id = 51;
        other.pose.p = {0, -(playerBody.halfLength + other.dimensions().halfLength + .0001f)};
        other.speed = 7;
        other.guide.route.append(other.pose.p);
        other.guide.route.append({0, 150});
        game.update(dt);
        require(game.driver.speed * 3.6f > 11, "the blow from behind pushes the car past 11 km/h");
        for (int i = 0; i < int(seconds * Game::frequency); ++i)
            game.update(dt);
        return booked(game, law::Kind::safeDriving);
    };
    require(runInto(law::standingKmh * .8f) == 0, "a standing car pushed past 11 km/h books nothing");
    require(runInto(law::standingKmh * .8f, 5) == 0, "nor does it while it rolls on from the push");
    require(runInto(law::standingKmh * 1.3f) == 1, "a car backing into another is its driver's accident");
}

// Whether the car has touched anything fixed at all. Why not a sweep between the car before a tick and
// after it: Game::contacts has already put the car back clear of what it touched. Why not the tickets or
// the log alone: a touch under law::accidentKmh leaves neither.
bool touchedFixed(const Game& game) {
    const auto& touches = game.touches();
    constexpr float never = Game::Touch{}.at;
    return touches.wall.at > never || touches.post.at > never || touches.ground.at > never;
}

// Something fixed 2 m to the car's right, met at an angle, held against for a while.
void checkFixedBlows(const Catalog& catalog) {
    struct Outcome {
        int accidents;
        float kmh, gap;
        bool touched, told;
    };
    const auto meet = [&](Struck what, float kmh, float degrees, float held, float gas = 0) {
        auto city = straightRoad();
        city.addWall({2, -400}, {2, 400}, -1, 3, what);
        Game game(catalog, city);
        const float yaw = degrees * rad;
        settle(game, yaw);
        auto& driver = game.driver;
        const auto gap = [&] {
            return 2 - driver.car.p.x - playerBody.reach(heading(driver.car.yaw), {1, 0});
        };
        driver.car.p.x += gap() - .001f;
        driver.speed = kmh / 3.6f;
        for (int i = 0; i < std::max(1, int(held * Game::frequency)); ++i) {
            // Steered into the wall as long as it is held, so that the two stay in touch.
            game.keys.throttle = gas;
            game.keys.turn = gas > 0 ? .1f : 0.f;
            game.update(dt);
        }
        const auto& post = game.touches().post;
        return Outcome{booked(game, law::Kind::safeDriving), driver.groundSpeed() * 3.6f, gap(),
                       touchedFixed(game), post.told == post.at};
    };
    const auto brushed = meet(Struck::Building, 6, 10, 0);
    require(brushed.accidents == 1 && brushed.kmh > law::accidentKmh && brushed.kmh < 6,
            "brushing a wall at 6 km/h and driving on above 5 km/h is an accident");
    require(meet(Struck::Building, 4, 10, 0).accidents == 0, "brushing a wall at 4 km/h is not");
    const auto walled = meet(Struck::Building, 50, 90, 0);
    require(walled.accidents == 0 && walled.kmh < 1, "a wall that stops the car dead books nothing");
    require(meet(Struck::Post, 50, 90, 0).accidents == 1, "a post that stops the car dead is an accident");
    const auto bumped = meet(Struck::Post, 4, 90, 0);
    require(bumped.accidents == 0 && bumped.touched && !bumped.told,
            "bumping a post at 4 km/h is not, though it is a touch, seen in Game::touches alone");
    require(meet(Struck::Ground, 50, 20, 1).accidents == 0,
            "scraping a tunnel wall or a parapet books nothing");
    const auto scraped = meet(Struck::Building, 30, 3, 10, .5f);
    require(scraped.kmh > law::accidentKmh && scraped.gap < .001f, "the car still scrapes along the wall");
    require(scraped.accidents == 1, "one long scrape is one accident, though it outlasts the cooldown");
}

// A flowerpot, a parapet or a wall met just before must not hide the next thing struck.
void checkBlowAfterAnother(const Catalog& catalog) {
    const auto after = [&](Struck first, float firstDegrees, Struck second, float degrees, float kmh) {
        auto city = straightRoad();
        city.addWall({2, -400}, {2, 400}, -1, 3, first);
        city.addWall({-4, -400}, {-4, 400}, -1, 3, second);
        Game game(catalog, city);
        settle(game, firstDegrees * rad);
        auto& driver = game.driver;
        const auto aside = [&] { return playerBody.reach(heading(driver.car.yaw), {1, 0}); };
        driver.car.p.x = 2 - aside() - .001f;
        driver.speed = kmh / 3.6f;
        game.update(dt);
        require(game.tickets.empty(), "the first touch books nothing by itself");
        driver.halt();
        driver.car.yaw = -degrees * rad;
        driver.car.p = {-4 + aside() + .001f, 0};
        driver.speed = kmh / 3.6f;
        game.update(dt);
        return booked(game, law::Kind::safeDriving);
    };
    require(after(Struck::Ground, 10, Struck::Building, 10, 7) == 1,
            "brushing a wall right after a parapet or a flowerpot is still an accident");
    require(after(Struck::Building, 90, Struck::Post, 90, 30) == 1,
            "a pole run into right after a wall that stopped the car is an accident");
    require(after(Struck::Ground, 10, Struck::Ground, 10, 7) == 0, "two parapets in a row book nothing");
}

// 安全運転義務違反 is booked again only once ACCIDENT_COOLDOWN_MS have passed.
void checkAccidentCooldown(const Catalog& catalog) {
    const auto accidents = [&](float after) {
        auto city = straightRoad();
        city.addWall({2, -400}, {2, 400}, -1, 3);
        Game game(catalog, city);
        settle(game, 10 * rad);
        auto& driver = game.driver;
        driver.car.p.x = 2 - playerBody.reach(heading(driver.car.yaw), {1, 0}) - .001f;
        driver.speed = 5;
        game.update(dt);
        require(booked(game, law::Kind::safeDriving) == 1, "the first blow is booked");
        driver.car.p = {-2, 0};
        driver.car.yaw = 0;
        driver.halt();
        for (int i = 1; i < int(after * Game::frequency); ++i)
            game.update(dt);
        auto& other = game.traffic.cars.emplace_back();
        other.id = 52;
        other.pose.p = driver.car.p + Point{0, playerBody.halfLength + other.dimensions().halfLength + .001f};
        other.guide.route.append(other.pose.p);
        other.guide.route.append({-2, 150});
        driver.speed = 10;
        game.update(dt);
        return booked(game, law::Kind::safeDriving);
    };
    constexpr float cooldown = law::accidentCooldownMs / 1000;
    require(accidents(cooldown - .2f) == 1, "a second blow within the cooldown is not booked");
    require(accidents(cooldown + .2f) == 2, "a second blow after the cooldown is");
}

struct PersonBlow {
    int careless = 0, injured = 0;
    int points = 0;
    bool report = false;
    float kmh = 0;
};
// The bumper meets a person who walks towards the car at `walkKmh`, or stands.
PersonBlow strike(const Catalog& catalog, const City& city, float kmh, float walkKmh = 0,
                  const string& model = "human") {
    Game game(catalog, city);
    settle(game);
    game.driver.speed = kmh / 3.6f;
    auto& person = game.traffic.people.emplace_back();
    person.id = 61;
    person.pose.model = model;
    person.pose.p = person.start = {0, playerBody.halfLength + pedestrianRadius + .0001f};
    person.end = person.start - Point{0, 8};
    person.speed = walkKmh / 3.6f;
    person.pose.stride = walkKmh > 0 ? .1f : 0.f;
    game.update(dt);
    PersonBlow result{booked(game, law::Kind::safeDriving), booked(game, law::Kind::injury)};
    result.report = game.accident && game.screen == Screen::Report;
    for (const auto& ticket : game.tickets)
        if (ticket.kind == law::Kind::injury) {
            result.points = ticket.points;
            result.kmh = ticket.speedKmh;
        }
    return result;
}

// The routes the checks drive have no contact, so only here do its rows meet schemas/log.schema.json.
void checkContactRows(const Catalog& catalog) {
    const Schemas schemas(catalog.root / "schemas");
    const auto told = [&](auto&& strikes) {
        const LogCapture log;
        strikes();
        return log.rows("contact");
    };
    const auto person = told([&] { strike(catalog, straightRoad(), 30); });
    const auto post = told([&] {
        auto city = straightRoad();
        const float front = playerBody.halfLength + .001f;
        city.addWall({-.1f, front}, {.1f, front}, -1, 3, Struck::Post);
        Game game(catalog, city);
        settle(game);
        game.driver.speed = 30 / 3.6f;
        game.update(dt);
    });
    require(person.size() == 1 && person.front().contains("victimMps") && post.size() == 1 &&
                post.front().value("struck", "") == "post",
            "a person and a post struck are each told once, with what they were given and what it was");
    for (Json row : {person.front(), post.front()}) {
        require(schemas.error("log", row).empty(), "a contact row passes the log schema");
        row.erase("accident");
        require(!schemas.error("log", row).empty(), "a contact row must say whether it was an accident");
    }
}

// The share of the car's speed a person takes (massContacts.ts centralImpact with e = 0).
void checkStruckSpeed() {
    const ImpactBody car({0, 10}, 0, 1450.5f, 1.35f * 1.35f);
    const ContactPatch square{{0, -1}, {0, 2.15f}, {0, -.25f}, 0, 0};
    require(std::abs(struckSpeed(square, car, 10, 60.5f) - 10 * 1450.5f / 1511) < .001f,
            "a square blow gives a person the car's speed less their share of the mass, with no rebound");
    const ContactPatch corner{{0, -1}, {.92f, 2.15f}, {0, -.25f}, 0, 0};
    const float corners = struckSpeed(corner, car, 10, 60.5f), squarely = struckSpeed(square, car, 10, 60.5f);
    require(corners < squarely && corners > squarely * .97f,
            "a corner gives a little less, as the car turns away from the blow");
}

void checkPeopleStruck(const Catalog& catalog) {
    const auto city = straightRoad();
    const auto nothing = [](const PersonBlow& blow) {
        return blow.careless == 0 && blow.injured == 0 && !blow.report;
    };
    const auto accident = [](const PersonBlow& blow) {
        return blow.careless == 1 && blow.injured == 1 && blow.report;
    };
    // A standing person takes 0.96 of the car's speed.
    require(nothing(strike(catalog, city, 2.1f)) && nothing(strike(catalog, city, 2.95f)),
            "a person given under 3 km/h was nudged: no ticket and no report");
    require(accident(strike(catalog, city, 3.4f)), "a person given over 3 km/h by a slow car was hurt");
    const auto lighter = strike(catalog, city, 20.5f);
    require(accident(lighter) && lighter.points == 3 && std::abs(lighter.kmh - 20.5f) < .1f,
            "under 20 km/h given to the person is the lightest injury, though the car went faster");
    const auto heavier = strike(catalog, city, 21);
    require(accident(heavier) && heavier.points == 6, "over 20 km/h given to the person is the next one");
    require(strike(catalog, city, 18, 5).points == 6,
            "someone walking into the car is hurt by both speeds, more than the car's alone");
    require(strike(catalog, city, 21, 0, "bicycle").points == 3,
            "a cyclist has the bicycle's mass too, and is given less");
    require(nothing(strike(catalog, city, law::standingKmh * .8f, 6)),
            "someone walking into a standing car is not the driver's accident");
    require(accident(strike(catalog, city, law::standingKmh * 1.3f, 6)),
            "someone walking into a creeping car is");
}

// Grazed by the corner of the bumper: hardly any of the car's speed reaches the person.
void checkPersonGrazed(const Catalog& catalog) {
    const auto city = straightRoad();
    Game game(catalog, city);
    settle(game);
    game.driver.speed = 20 / 3.6f;
    auto& person = game.traffic.people.emplace_back();
    const float aside = pedestrianRadius * .996f;
    person.pose.p = person.start = {playerBody.halfWidth + aside, playerBody.halfLength + .03f};
    person.end = person.start + Point{0, 8};
    game.update(dt);
    require(game.driver.groundSpeed() == 0, "the car stops where its corner touches the person");
    require(game.tickets.empty() && !game.accident && game.playing(),
            "a person grazed at 20 km/h and given under 3 km/h is no accident");
}

// A corner between two streets hardly wider than the car, with a pole beside the way round it. The
// route clears the pole and the car, running wide of its route at full speed, does not.
void checkPilotPastPosts(const Catalog& catalog) {
    constexpr float r = .15f;
    // The way out of the corner, as the next street runs, and how wide that street is.
    struct Turn {
        float degrees, width;
    };
    const auto corner = [](Turn turn, std::optional<Point> post) {
        City city;
        Road in, out;
        in.a = {0, -80};
        in.b = out.a = {0, 0};
        out.b = heading(turn.degrees * rad) * 80;
        in.width = 4.3f;
        out.width = turn.width;
        in.limit = out.limit = 30;
        city.graph.build({in, out});
        city.indexRoadSurfaces();
        if (post) {
            const std::array<Point, 4> c{*post + Point{r, 0}, *post + Point{0, r}, *post - Point{r, 0},
                                         *post - Point{0, r}};
            for (size_t i = 0; i < c.size(); ++i)
                city.addWall(c[i], c[(i + 1) % 4], -1, 8, Struck::Post);
        }
        return city;
    };
    const auto drive = [&](Turn turn, const City& city, auto&& each) {
        Game game(catalog, city);
        game.prefs.traffic = false;
        game.prefs.rules = true;
        game.traffic = {};
        game.reset({-1, -60}, {0, 1});
        game.setScreen(Screen::Road);
        game.guideTo({heading(turn.degrees * rad) * 70, "終点", "point", ""});
        game.action(Action::Pilot);
        const bool planned = !game.guide.route.empty() && !game.guide.blockedAt;
        for (int i = 0; i < 90 * Game::frequency && game.automatic; ++i) {
            const Pose from = game.driver.car;
            game.update(dt);
            each(from, game.driver.car);
        }
        const bool arrived = game.record.trips == 1;
        return std::tuple{planned, arrived, booked(game, law::Kind::safeDriving), touchedFixed(game)};
    };
    using Moves = vector<std::pair<Pose, Pose>>;
    const auto unhindered = [&](Turn turn) {
        Moves moves;
        const auto open = corner(turn, {});
        const auto [mapped, reached, accidents, touched] =
            drive(turn, open, [&](const Pose& from, const Pose& to) { moves.emplace_back(from, to); });
        require(mapped && reached && accidents == 0 && !touched, "the pilot rounds the open corner");
        return moves;
    };
    // How many of `posts` the car would brush at full speed though its route clears them.
    const auto passes = [&](Turn turn, const Moves& free, const vector<Point>& posts) {
        int brushed = 0;
        for (const auto post : posts) {
            const auto city = corner(turn, post);
            const bool wide = std::any_of(free.begin(), free.end(), [&](const auto& move) {
                return BodySweep(move.first, move.second).walls(city).has_value();
            });
            if (!wide)
                continue;
            const auto [clear, arrived, accidents, touched] =
                drive(turn, city, [](const Pose&, const Pose&) {});
            if (!clear)
                continue;
            ++brushed;
            require(
                accidents == 0 && !touched,
                "the pilot slows past or stops short of a pole its route clears and its car at full speed "
                "would not, without touching it even at a crawl");
        }
        return brushed;
    };
    constexpr Turn square{90, 4.3f};
    vector<Point> around;
    for (int column = -8; column <= 12; ++column)
        for (int row = -12; row <= 8; ++row)
            around.push_back({float(column) * .5f, float(row) * .5f});
    require(passes(square, unhindered(square), around) > 0,
            "some poles stand where the pilot's car would run at full speed");
    // Poles a few mm into the side of the car as it swept past them, all the way round a bend: the pilot
    // must see one it would only just graze, and in time.
    for (const Turn bend : {Turn{-30, 2.5f}, Turn{45, 4.3f}}) {
        const auto free = unhindered(bend);
        vector<Point> grazed;
        for (size_t i = 0; i < free.size(); i += Game::frequency / 15) {
            const auto& car = free[i].second;
            const bool turning =
                std::abs(car.yaw) > .02f && std::abs(angleDelta(car.yaw, bend.degrees * rad)) > .02f;
            if (!turning)
                continue;
            const Point d = heading(car.yaw);
            for (const float side : {-1.f, 1.f})
                for (const float along : {-2.f, -1.f, 0.f, 1.f, 2.1f})
                    for (const float depth : {.001f, .003f, .008f}) {
                        const Point aside = left(d) * side;
                        const float pole = r * std::max(std::abs(aside.x), std::abs(aside.z));
                        grazed.push_back(car.p + d * along + aside * (playerBody.halfWidth + pole - depth));
                    }
        }
        require(passes(bend, free, grazed) > 100, "poles stand where the pilot's car would just graze them");
    }
    // Poles the car has 4 to 6 cm to spare of. A look ahead at half the game's rate steers a little
    // otherwise than the car will, takes them to be in the way and stops for good short of each: the 2 cm
    // of margin hide that from the poles above.
    struct Beside {
        Turn turn;
        Point pole;
    };
    constexpr Turn left45{45, 4.3f};
    for (const auto& [turn, pole] : {Beside{left45, {2.6f, -2.366f}}, Beside{left45, {2.709f, -1.943f}},
                                     Beside{left45, {2.844f, -1.525f}}, Beside{square, {2.668f, -6.347f}}}) {
        const auto [clear, arrived, accidents, touched] =
            drive(turn, corner(turn, pole), [](const Pose&, const Pose&) {});
        require(clear && arrived && accidents == 0 && !touched,
                "the look ahead drives its car at the game's own rate, and passes a pole the car clears");
    }
}

// Two poles that leave the car a centimetre on either side, on a straight street.
void checkPilotThroughGap(const Catalog& catalog) {
    auto city = straightRoad();
    Game game(catalog, city);
    settle(game);
    game.prefs.traffic = false;
    game.guideTo({{-2, 60}, "終点", "point", ""});
    game.action(Action::Pilot);
    const float x = game.guide.route.sample(30).x;
    for (const float side : {-1.f, 1.f}) {
        const float inner = x + side * (playerBody.halfWidth + .01f);
        city.addWall({inner, 29.9f}, {inner, 30.1f}, -1, 8, Struck::Post);
    }
    // The fastest the car went with any of it between the poles.
    float fastestKmh = 0;
    for (int i = 0; i < 90 * Game::frequency && game.automatic; ++i) {
        game.update(dt);
        const bool between = std::abs(game.driver.car.p.z - 30) < playerBody.halfLength + .1f;
        if (between)
            fastestKmh = std::max(fastestKmh, game.driver.groundSpeed() * 3.6f);
    }
    require(game.record.trips == 1 && game.tickets.empty() && !touchedFixed(game),
            "the pilot gets through a gap the car just fits, and touches neither pole");
    require(fastestKmh > 0 && fastestKmh < law::accidentKmh,
            "it creeps between them, too slow for a touch to be an accident");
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

// 第50条 (Traffic::boxSpeed): a car of the traffic does not enter a junction box where a slow vehicle past
// it, a car of the traffic or the player's, leaves it no room beyond; boxes too close for the car to stand
// between are one.
void checkJunctionBox() {
    const auto street = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 7;
        r.forward = r.backward = 1;
        r.limit = 40;
        return r;
    };
    // A street north crossed at z = 0 and, with `second`, again at that z.
    const auto town = [&](std::optional<float> second) {
        auto city = std::make_unique<City>();
        vector<Road> roads{street({0, -200}, {0, 0}), street({-200, 0}, {0, 0}), street({0, 0}, {200, 0})};
        if (second) {
            const float z = *second;
            roads.insert(roads.end(), {street({0, 0}, {0, z}), street({0, z}, {0, 200}),
                                       street({-200, z}, {0, z}), street({0, z}, {200, z})});
        } else {
            roads.push_back(street({0, 0}, {0, 200}));
        }
        city->graph.build(roads);
        city->indexRoadSurfaces();
        return city;
    };
    // Each box is ± half the crossing street (3.5 m) from its node. The car north from z = -60, behind a car
    // of the traffic or the player standing in its lane with its centre at `standing` z; where its back
    // and front are after 25 s.
    struct Span {
        float back, front;
    };
    const auto run = [&](const City& city, float standing, bool player) {
        Traffic traffic;
        traffic.replenish = 60;
        Traffic::Driver car;
        car.id = 1;
        car.pose.model = "traffic";
        car.limit = 1;
        car.guide.install(city, city.graph.plan({1.75f, -60}, {0, 1}, {1.75f, 190}), car.dimensions(), false);
        car.pose.p = car.guide.route.sample(0);
        car.pose.yaw = yawOf(car.guide.direction());
        const auto& route = car.guide.route;
        const float at = route.project({0, standing});
        Pose stander;
        stander.p = route.sample(at);
        stander.yaw = yawOf(route.tangent(at));
        Pose observer;
        observer.p = {100, -100};
        if (!player) {
            Traffic::Driver stopped;
            stopped.id = 2;
            stopped.pose = stander;
            stopped.pose.model = "traffic";
            traffic.cars.push_back(stopped);
        }
        traffic.cars.push_back(std::move(car));
        const Pose& user = player ? stander : observer;
        for (int tick = 0; tick < 25 * 30; ++tick)
            traffic.tick(city, {user, 0}, float(tick) / 30, 1.f / 30);
        const auto& moved = traffic.cars.back();
        const float half = moved.dimensions().halfLength;
        return Span{moved.pose.p.z - half, moved.pose.p.z + half};
    };
    const auto single = town(std::nullopt);
    for (const bool player : {false, true}) {
        require(run(*single, 6.7f, player).front < -3.5f,
                "a car stops short of the junction box where the vehicle standing past it leaves no room "
                "beyond (a car of the traffic and the player's)");
        require(run(*single, 15, player).front > 3.5f,
                "and goes through it where the room beyond holds it, stopping behind that vehicle");
    }
    // Two junctions whose boxes leave less than the car and the metre before the line between them: a car
    // standing a metre past the second leaves no room, and the car stops short of the first, not with its
    // back in it (it stopped at z 0.10 … 4.50 and 3.10 … 7.50 when the boxes were judged one by one).
    for (const float second : {9.f, 12.f}) {
        const auto twice = town(second);
        const float past = second + 3.5f + 1 + 2.25f;
        for (const bool player : {false, true})
            require(run(*twice, past, player).front < -3.5f,
                    "a car stops short of the first of two junction boxes too close to stand between, where "
                    "the vehicle past the second leaves no room beyond");
    }
    // Far enough apart to stand between, it goes through the first and stops short of the second.
    const auto apart = town(30);
    const auto between = run(*apart, 30 + 3.5f + 1 + 2.25f, false);
    require(
        between.back > 3.5f && between.front < 30 - 3.5f,
        "a car goes through a junction box and stops between it and the next, where the room between holds "
        "it");
}

// Traffic::yieldToPlayer (convergingSpeed): a car of the traffic behind and beside the player's car, whose
// route turns across into where that car stands (both turning right off a one-way street of two lanes, the
// player's from the right lane and the traffic's from the left, 蔵前四丁目), stops clear of its body.
void checkConvergingTurn() {
    auto oneWay = Road{};
    oneWay.a = {0, -200};
    oneWay.b = {0, 0};
    oneWay.width = 7.55f;
    oneWay.forward = 2;
    oneWay.backward = 0;
    oneWay.limit = 40;
    const auto street = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 7;
        r.forward = r.backward = 1;
        r.limit = 40;
        return r;
    };
    City city;
    city.graph.build({oneWay, street({0, 0}, {0, 200}), street({0, 0}, {-200, 0}), street({0, 0}, {200, 0})});
    city.indexRoadSurfaces();
    const auto& graph = city.graph;
    const auto& road = graph.roads[size_t(graph.locate({0, -100}, 5).step.edge)];
    // Left is +x going +z: lane 0 is the kerb lane, lane 1 the right one; the right turn goes to -x, into
    // the lane at z = +1.75.
    const auto own = graph.plan({road.laneOffset(1, 1), -40}, {0, 1}, {-150, 1.75f});
    // The player's car stands part of the way into its turn, as for oncoming traffic (蔵前: it stopped
    // there).
    const float stand = own.project({road.laneOffset(1, 1), -6}) + 3;
    // The least margin round the player's body the traffic's car comes within (m, in 5 cm steps).
    const auto least = [&](float from) {
        // The traffic's car turns from the kerb lane on a 12 m arc (no lane plan for the traffic,
        // Graph::follow), from `from` z.
        const float x0 = road.laneOffset(1, 0), radius = 12, bend = 1.75f - radius;
        Route path;
        const auto add = [&](Point p, Point d) { path.append(p, graph.locate(p, 5, d).step); };
        for (int z = int(from); float(z) < bend; ++z)
            add({x0, float(z)}, {0, 1});
        for (int k = 0; k <= 12; ++k) {
            const float a = float(k) / 12 * float(pi) * .5f;
            add({x0 - radius + radius * std::cos(a), bend + radius * std::sin(a)},
                {-std::sin(a), std::cos(a)});
        }
        for (int k = 1; x0 - radius - float(k) > -150; ++k)
            add({x0 - radius - float(k), 1.75f}, {-1, 0});
        Traffic traffic;
        traffic.replenish = 60;
        Traffic::Driver car;
        car.id = 1;
        car.pose.model = "traffic";
        car.limit = .4f;
        car.guide.install(city, std::move(path), car.dimensions(), false);
        car.pose.p = car.guide.route.sample(0);
        car.pose.yaw = yawOf(car.guide.direction());
        car.speed = 4.4f;
        traffic.cars.push_back(std::move(car));
        const auto& other = traffic.cars.front();
        Pose player;
        float closest = 2;
        for (int tick = 0; tick < 20 * 30; ++tick) {
            const float t = float(tick) / 30;
            player.p = own.sample(stand);
            player.yaw = yawOf(own.tangent(stand));
            traffic.tick(city, {player, 0}, t, 1.f / 30);
            for (int step = 1; float(step) * .05f < closest; ++step) {
                const float margin = float(step) * .05f;
                const VehicleBody wider{playerBody.halfLength + margin, playerBody.halfWidth + margin};
                if (BodySweep(other.pose, other.pose, other.dimensions()).vehicle(player, wider)) {
                    closest = margin;
                    break;
                }
            }
        }
        return closest;
    };
    // Without the look the car came on until its next step met the body, 0.20–0.25 m from it.
    for (const float from : {-40.f, -36.f, -32.f, -28.f, -24.f, -20.f})
        require(least(from) > .3f,
                "a car of the traffic turning right from the kerb lane behind the player's car "
                "standing in its right turn from the right lane stops 0.3 m or more clear of it");
}

// Traffic::boxRingReleases: of cars standing for each other round a ring, held by 第50条 or behind the next,
// one held by 第50条 (the lowest id) is let into its box; cars waiting in a line that ends at a car standing
// for another reason stay held, and a ring with none held by 第50条 is left.
void checkBoxRing() {
    vector<Traffic::Driver> cars(5);
    for (size_t i = 0; i < cars.size(); ++i)
        cars[i].id = int(i) + 1;
    // Held by 第50条 alone (its 0 under the rest) for the car `on`.
    const auto held = [](int on) {
        Traffic::BoxWait wait;
        wait.box = 0;
        wait.waitsOn = on;
        return wait;
    };
    vector<Traffic::BoxWait> waits(cars.size());
    waits[0] = held(2);
    waits[1] = held(1);
    auto released = Traffic::boxRingReleases(cars, waits);
    require(released == vector<size_t>{0},
            "of two cars each held by 第50条 for the other, the one with the lower id is let into its box");
    waits[1] = held(3);
    waits[2] = held(1);
    waits[3] = held(1);
    released = Traffic::boxRingReleases(cars, waits);
    require(
        released == vector<size_t>{0},
        "a ring of three is broken at one car, and a car waiting on the ring from outside it is not let in");
    waits[2] = held(5);
    waits[4].ahead = 0;
    waits[4].waitsOn = 1;
    released = Traffic::boxRingReleases(cars, waits);
    require(released.empty(),
            "cars held in a line that ends at a car stopped for another reason (its following) stay held");
    waits[2] = held(0);
    require(Traffic::boxRingReleases(cars, waits).empty(), "nor where the line ends at the player's car");
    // Standing behind the car `on` (its following at 0 under the rest).
    const auto behind = [](int on) {
        Traffic::BoxWait wait;
        wait.ahead = 0;
        wait.aheadOn = on;
        return wait;
    };
    std::fill(waits.begin(), waits.end(), Traffic::BoxWait{});
    waits[0] = behind(2);
    waits[1] = held(3);
    waits[2] = behind(4);
    waits[3] = behind(1);
    require(Traffic::boxRingReleases(cars, waits) == vector<size_t>{1},
            "in a ring of cars standing behind each other with one held by 第50条 (1-3's junction), that one "
            "is let in");
    waits[1] = behind(3);
    require(Traffic::boxRingReleases(cars, waits).empty(),
            "a ring of cars standing behind each other with none held by 第50条 is left as it is");
}

// Traffic::boxSpeed: a vehicle behind a car of the traffic whose route turns back across its own way in the
// junction (a U-turn) is not taken for one past the box on the way back: the car goes into the box.
void checkBoxBehindUturn() {
    const auto street = [](Point a, Point b) {
        Road r;
        r.a = a;
        r.b = b;
        r.width = 7;
        r.forward = r.backward = 1;
        r.limit = 40;
        return r;
    };
    City city;
    city.graph.build({street({0, -200}, {0, 0}), street({0, 0}, {0, 200}), street({-200, 0}, {0, 0}),
                      street({0, 0}, {200, 0})});
    city.indexRoadSurfaces();
    const auto& graph = city.graph;
    // North along x = 1.75 from z = -40 to z = 2 in the box, round a half circle to x = 0.2 and back south,
    // the car at z = -6.5 along it: the way back passes 1.55 m from a car standing 4.7 m behind it, the
    // way there right under that car (put in by hand, the U-turn tighter than the lanes, as 平河町二丁目's
    // routes were).
    Route path;
    const auto add = [&](Point p, Point d) { path.append(p, graph.locate(p, 5, d).step); };
    for (int step = 0; step < 84; ++step)
        add({1.75f, -40 + float(step) * .5f}, {0, 1});
    for (int k = 0; k <= 12; ++k) {
        const float a = float(k) / 12 * float(pi);
        add({.975f + .775f * std::cos(a), 2 + .775f * std::sin(a)}, {-std::cos(a), std::sin(a)});
    }
    for (int step = 0; step < 204; ++step)
        add({.2f, 2 - float(step) * .5f}, {0, -1});
    Traffic traffic;
    traffic.replenish = 60;
    Traffic::Driver behind;
    behind.id = 2;
    behind.pose.model = "traffic";
    behind.pose.p = {1.75f, -11.2f};
    behind.pose.yaw = yawOf({0, 1});
    traffic.cars.push_back(behind);
    Traffic::Driver car;
    car.id = 1;
    car.pose.model = "traffic";
    car.guide.install(city, std::move(path), car.dimensions(), false);
    car.guide.along = car.guide.route.project({1.75f, -6.5f}, 0, 40);
    car.pose.p = car.guide.route.sample(car.guide.along);
    car.pose.yaw = yawOf({0, 1});
    traffic.cars.push_back(std::move(car));
    Pose observer;
    observer.p = {100, -100};
    require(
        traffic.boxSpeed(traffic.cars.back(), {observer, 0}) == 100,
        "a car whose route turns back in the junction does not stop short of the box for a car behind it");
}

// Traffic::yieldToPlayer (convergingSpeed): a car of the traffic ahead of the player's standing car, its
// centre past the player's, moving across into the player's lane in front of it, is not held for it (the
// player waits for that car; holding the car too left both standing, measure-offline-routes 1-3).
void checkConvergingAhead() {
    auto oneWay = Road{};
    oneWay.a = {0, -200};
    oneWay.b = {0, 200};
    oneWay.width = 7.55f;
    oneWay.forward = 2;
    oneWay.backward = 0;
    oneWay.limit = 40;
    City city;
    city.graph.build({oneWay});
    city.indexRoadSurfaces();
    const auto& graph = city.graph;
    const auto& road = graph.roads[size_t(graph.locate({0, 0}, 5).step.edge)];
    // Left is +x going +z: the player stands in the right lane at z = 0; the car 1.9 m ahead and 2.3 m to
    // its left, 17° right of it (1-3), going across into the right lane over 7.5 m and on north there.
    const float lane = road.laneOffset(1, 1);
    Pose player;
    player.p = {lane, 0};
    player.yaw = yawOf({0, 1});
    const Point from{lane + 2.3f, 1.9f}, joins{lane, 1.9f + 2.3f / std::tan(17 * float(rad))};
    Route path;
    for (int k = 0; k <= 15; ++k) {
        const Point p = mix(from, joins, float(k) / 15);
        path.append(p, graph.locate(p, 5, {0, 1}).step);
    }
    for (int metre = 1; joins.z + float(metre) < 150; ++metre) {
        const Point p{lane, joins.z + float(metre)};
        path.append(p, graph.locate(p, 5, {0, 1}).step);
    }
    Traffic traffic;
    traffic.replenish = 60;
    Traffic::Driver car;
    car.id = 1;
    car.pose.model = "traffic";
    car.limit = .4f;
    car.guide.install(city, std::move(path), car.dimensions(), false);
    car.pose.p = car.guide.route.sample(0);
    car.pose.yaw = yawOf(car.guide.direction());
    traffic.cars.push_back(std::move(car));
    const auto& other = traffic.cars.front();
    bool touched = false;
    for (int tick = 0; tick < 5 * 30; ++tick) {
        traffic.tick(city, {player, 0}, float(tick) / 30, 1.f / 30);
        touched |=
            BodySweep(other.pose, other.pose, other.dimensions()).vehicle(player, playerBody).has_value();
    }
    require(
        other.guide.along > 5 && !touched,
        "a car of the traffic ahead of the standing player's car, moving across into its lane in front of "
        "it, goes on without touching it");
}

void checkCollisions(const Catalog& catalog, City& city) {
    checkWalls(catalog, city);
    checkImpulses();
    checkPeople();
    checkRearEnd(catalog, city);
    checkImpactTickets(catalog);
    checkHeightTransition();
    checkConsecutiveContacts(catalog);
    checkBlowJudgement();
    checkPushedCar(catalog);
    checkFixedBlows(catalog);
    checkBlowAfterAnother(catalog);
    checkAccidentCooldown(catalog);
    checkStruckSpeed();
    checkPeopleStruck(catalog);
    checkPersonGrazed(catalog);
    checkContactRows(catalog);
    checkPilotPastPosts(catalog);
    checkPilotThroughGap(catalog);
    checkHeightIntervals();
    checkPlayerHeight(catalog);
    checkStoppedPlayer(city);
    checkClearTrafficRoutes();
    checkPlayerSpace();
    checkMergingTraffic(city);
    checkYieldingVehicle();
    checkJunctionBox();
    checkConvergingTurn();
    checkConvergingAhead();
    checkBoxRing();
    checkBoxBehindUturn();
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
