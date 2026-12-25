#include "Police.hpp"
#include "Data.hpp"
#include <chrono>
#include <string_view>
#include <utility>

namespace tokyo {
namespace {
using namespace pursuit::rules;
using Clock = std::chrono::steady_clock;
long long microsSince(Clock::time_point began) {
    return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count();
}
// A street a unit stands on or patrols to (policePatrol.ts isPatrolStreet and its width): on the ground as
// roadClass.ts isOnGround has it (level 0, carried by the ground: no bridge deck, tunnel or cutting; an
// embankment is ground there), open, and SPAWN.widthM wide by its 幅員 (envelope, the Web's line.width).
bool patrolStreet(const Road& road) {
    const auto form = road.form();
    const bool carried = form == RoadForm::Street || form == RoadForm::Embankment;
    const bool onGround =
        road.layer() == 0 && !road.deck && !road.connector && !road.raisedStreet() && carried;
    return onGround && !road.closed() && road.envelope() >= SPAWN_widthM;
}
// The middle of a street from junction to junction (Graph::chainSpans, the Web's Segment, whose
// graph.sample(seg, seg.length / 2) the Web takes): the road it falls on and how far from that road's a.
// Why the chains and not the roads: the Mac's graph cuts a street into short pieces, none 40 m long.
struct Middle {
    int road = -1;
    float fromA = 0;
    Point p;
};
std::optional<Middle> middleOf(const Graph& graph, const Graph::ChainSpan& span) {
    const float half = span.length * .5f;
    for (const int id : span.roads) {
        const auto& road = graph.roads[size_t(id)];
        const auto link = graph.chainOf(id);
        const float into = half - link.start, length = road.length();
        if (into < 0 || into > length)
            continue;
        const float fromA = link.sign > 0 ? into : length - into;
        return Middle{id, fromA, road.a + road.direction() * fromA};
    }
    return std::nullopt;
}
// The middles of the streets a unit may stand on or patrol to, `minimum` m long at least, in the
// survey's order.
vector<Middle> streetMiddles(const Graph& graph, float minimum) {
    vector<Middle> found;
    for (const auto& span : graph.chainSpans) {
        if (span.length < minimum)
            continue;
        const auto mid = middleOf(graph, span);
        if (mid && patrolStreet(graph.roads[size_t(mid->road)]))
            found.push_back(*mid);
    }
    return found;
}
// The way a unit put on `road` drives: a one-way's own, else either by the draw's lowest bit.
int wayOn(const Road& road, uint32_t draw) {
    const bool forwardOnly = road.forward > 0 && road.backward == 0;
    const bool backwardOnly = road.backward > 0 && road.forward == 0;
    if (forwardOnly)
        return 1;
    if (backwardOnly)
        return -1;
    return (draw & 1) != 0 ? 1 : -1;
}
} // namespace

Police::Kind Police::kindFor(float draw) {
    // patrolKind's order (PursuitRules.cmake stops the build if it changes).
    if (draw < PATROL_KIND_AT_patrol)
        return Kind::patrol;
    return draw < PATROL_KIND_AT_shirobai ? Kind::shirobai : Kind::unmarked;
}
const char* Police::name(Kind kind) {
    switch (kind) {
    case Kind::patrol:
        return "patrol";
    case Kind::unmarked:
        return "unmarked";
    case Kind::shirobai:
        return "shirobai";
    }
    return "patrol";
}
const char* Police::name(State state) {
    switch (state) {
    case State::cruising:
        return "cruising";
    case State::pursuing:
        return "pursuing";
    case State::ticketing:
        return "ticketing";
    case State::leaving:
        return "leaving";
    }
    return "cruising";
}
const char* Police::model(Kind kind) {
    switch (kind) {
    case Kind::patrol:
        return "police_patrol";
    case Kind::unmarked:
        return "police_unmarked";
    case Kind::shirobai:
        return "police_shirobai";
    }
    return "police_patrol";
}
std::optional<Police::Kind> Police::kindNamed(const string& text) {
    for (const auto kind : {Kind::patrol, Kind::unmarked, Kind::shirobai})
        if (text == name(kind))
            return kind;
    return std::nullopt;
}
Traffic::Driver* Police::carOf(Traffic& traffic, const Unit& unit) {
    return traffic.find(unit.car);
}
const Traffic::Driver* Police::carOf(const Traffic& traffic, const Unit& unit) {
    return traffic.find(unit.car);
}
const Police::Unit* Police::unit(int id) const {
    const auto found = std::ranges::find(units, id, &Unit::car);
    return found == units.end() ? nullptr : &*found;
}
Police::Unit* Police::unit(int id) {
    const auto found = std::ranges::find(units, id, &Unit::car);
    return found == units.end() ? nullptr : &*found;
}

bool Police::clearAt(const World& world, Point p, Point dir, const Traffic::Driver& body) const {
    for (const auto& other : world.traffic.cars)
        if (distance(other.pose.p, p) < SPAWN_CLEAR_M)
            return false;
    if (distance(world.user.focus(), p) < SPAWN_CLEAR_M)
        return false;
    const bool hasParked = world.user.parked != nullptr;
    if (hasParked && distance(world.user.parked->p, p) < SPAWN_CLEAR_M)
        return false;
    const auto shape = body.dimensions();
    return !world.city.collision(p, dir, body.pose.height, std::max(1.1f, shape.halfWidth), shape.halfLength);
}
int Police::addCar(const World& world, Kind kind, Point p, float height, float yaw) {
    Traffic::Driver car;
    car.pose.model = model(kind);
    car.pose.p = p;
    car.pose.height = height;
    car.pose.yaw = yaw;
    // The models carry their own paint; only BodyPaint, Light and Clothing take the tint (Drive.metal).
    car.pose.tint = rgb(PATROL_PAINT);
    car.official = true;
    car.id = ++world.traffic.nextId;
    world.traffic.cars.push_back(std::move(car));
    return world.traffic.cars.back().id;
}
void Police::offDuty(Traffic& traffic, size_t index, const char* reason) {
    const auto& gone = units[index];
    const auto* car = carOf(traffic, gone);
    Json values{{"unitId", gone.car}, {"unitKind", name(gone.kind)}, {"reason", reason}};
    // Where it was and what last held it (Traffic::Driver::constraint): a stuck unit's wall, queue or
    // player can be told apart from the log alone.
    if (car) {
        values["x"] = car->pose.p.x;
        values["z"] = car->pose.p.z;
        values["constraint"] = car->constraint;
    }
    log("police_off_duty", std::move(values));
    if (car)
        std::erase_if(traffic.cars, [&](const Traffic::Driver& other) { return other.id == gone.car; });
    units.erase(units.begin() + std::ptrdiff_t(index));
}
void Police::clear(Traffic& traffic, const char* reason) {
    while (!units.empty())
        offDuty(traffic, units.size() - 1, reason);
    dueAt.reset();
    // No unit left to chase or stop the car: what they saw stays as it was (uncaught), and a getaway's
    // notices wait for the post without anyone naming the driver. A ticket already handed over (the stop's
    // Screen::Ticket up) is the exception: it stays up, and taking it still catches its records by the
    // patrol (Game::closeTicket), as it was given before they went.
    chase.reset();
    stop.reset();
    // A story told is dropped with what follows it (the day ends or the game is reset under it).
    story.reset();
    hitAndRun.reset();
    // The pull-over guide with the pursuit (pursuitDirector.ts showGuide(null) wherever it is dropped).
    guide.clear();
    identify.reset();
    radioLines.clear();
    radioClearAt.reset();
    rammedAt.reset();
    // Nobody left for the helicopter to follow nor the 検問 to stop: both gone at once.
    checkpoint.reset();
    heli = {};
}
void Police::cityChanged(Traffic& traffic) {
    for (auto& unit : units) {
        auto* car = carOf(traffic, unit);
        if (!car)
            continue;
        car->guide = Guidance{};
        car->routeOffset = {};
        // autoDriver.ts on a new graph plans again to its own target (needsGraphPlan): the unit keeps
        // heading for the street it chose rather than drawing another at every new survey.
        unit.replan = unit.cruiseTarget.has_value();
        unit.retryAt = 0;
        unit.chaseAt = 0;
        unit.chaseGoal.reset();
        unit.chaseShort = false;
    }
    holdStop(reloadHoldS);
}

bool Police::planTo(const World& world, Traffic::Driver& car, Point goal) {
    // From the road the car is on, whatever its level: the street's for a unit on the street.
    car.guide.planDrive(world.city, car.pose, layerUnder(world, car), RouteGoal(goal));
    const auto& route = car.guide.route;
    // graph.plan answers an unreachable goal with the way toward it as far as it goes, and planDrive
    // keeps that first try: AutoDriver.plan instead fails, so the Web never sends a unit up a dead end.
    // planDrive keeps its first try too when every detour is blocked: a unit sent along it would stand
    // at the barrier for good, as a town car is never spawned on one (Traffic::spawn).
    const bool reaches = !route.empty() && distance(route.path.back(), goal) <= Route::arrivalRadius;
    const bool planned = reaches && route.length() > CRUISE_ARRIVED_M && !car.guide.blockedAt;
    car.wait = 0;
    if (planned) {
        car.guide.along = route.project(car.pose.p, 0, 12);
        car.routeOffset = car.pose.p - route.sample(car.guide.along);
    }
    return planned;
}
Police::Chased Police::chaseTo(const World& world, Traffic::Driver& car, Point goal, int goalLayer) {
    // From the unit's own road to the car on its road, both at their levels. Why not from layer 0 to a
    // street goal as a cruise is planned: a unit on a deck found every road of the deck 30 m off a goal on
    // the street (Graph::plan's offLevel) and planned nothing within 30 m of a car stopped on the deck, so
    // the pursuit never ended unless the car fled (the fourth review of ③ B7).
    // The car's level only for a unit on that level (a deck's unit to a deck, an underpass's to it). Why
    // not for a unit on another level too, to send it up a ramp: no road it reaches is near a goal off its
    // level, so Graph::plan never ends early and walks every loaded road at each try. Street backups after
    // a car on a deck took 18–69 ms each against 1.3–4.4 ms, for the same way on the street (the fifth
    // review of ③ B7); that unit plans to the street under the car as it did before.
    const int layer = layerUnder(world, car);
    const bool sameLevel = layer == goalLayer;
    car.guide.planDrive(world.city, car.pose, layer,
                        sameLevel ? RouteGoal::onLevel(goal, goalLayer) : RouteGoal(goal));
    car.wait = 0;
    const auto settle = [&] {
        const auto& route = car.guide.route;
        car.guide.along = route.project(car.pose.p, 0, 12);
        car.routeOffset = car.pose.p - route.sample(car.guide.along);
    };
    if (!car.guide.route.empty()) {
        settle();
        return Chased::planned;
    }
    // Off the ground (a deck past the loaded roads' exits, a cutting) the unit drives its own road toward
    // the car, as a released unit does (update's offGround), when the car is along it ahead: up to
    // STOP_GAP_M / 2 short of it, where the stop takes it. Why not its whole followM: a car stopped in
    // another lane is passed by, and the unit drives off out of STOP_GAP_M. Why not on the street too: the
    // street's plan reaches what the roads reach, and the stop already takes a unit standing as near as
    // they go (updateChase's asNearAsRoadsGo).
    const bool offGround = layer != 0;
    const Point toward = goal - car.pose.p;
    const float apartM = length(toward);
    const bool apart = apartM > STOP_GAP_M / 2;
    // Only toward a car ahead of the unit. Why not one behind it: on a one-way deck its own road does not
    // lead back, and follow (routeStart) takes whatever road within 45 m faces the car (the other way's
    // deck 7 m over it, the street under it), so the unit turned on the spot and rose to that road.
    const Point dir = apart ? toward * (1 / apartM) : Point{};
    const bool inFront = dot(dir, heading(car.pose.yaw)) > 0;
    if (!offGround || !apart || !inFront)
        return Chased::none;
    if (driveAlong(world, car, dir, layer, true) <= 0)
        return Chased::none;
    if (!startsUnder(world, car, layer)) {
        car.guide = Guidance{};
        return Chased::none;
    }
    const auto& ahead = car.guide.route;
    const float at = ahead.project(goal);
    const bool alongside = distance(ahead.sample(at), goal) <= Route::arrivalRadius;
    const float end = at - STOP_GAP_M / 2;
    // Any way short of that end: why not only one longer than CRUISE_ARRIVED_M as a cruise's, a unit 22–31 m
    // behind the car would stand there, held by the stop only as near as the roads go.
    const bool worthDriving = alongside && end > 0;
    if (!worthDriving || driveAlong(world, car, dir, layer, true, end) <= 0) {
        car.guide = Guidance{};
        return Chased::none;
    }
    return Chased::followed;
}
float Police::driveAlong(const World& world, Traffic::Driver& car, Point dir, int layer, bool anyWay,
                         float metres) {
    const Point p = car.pose.p;
    const auto shape = car.dimensions();
    const auto& graph = world.city.graph;
    auto path = graph.follow(p, dir, metres, car.pose.height, true, layer);
    // follow's continuous way gives nothing on a road with no through road at its end (the last loaded
    // chunk of a deck): anyWay takes the best aligned road on there, as far as it goes.
    if (path.empty() && anyWay)
        path = graph.follow(p, dir, metres, car.pose.height, false, layer);
    if (path.empty())
        return 0;
    car.guide.install(world.city, std::move(path), shape);
    car.guide.checkBarriers(world.city, shape);
    car.guide.along = car.guide.route.project(p, 0, 3);
    car.routeOffset = p - car.guide.route.sample(car.guide.along);
    return car.guide.route.length();
}
bool Police::startsUnder(const World& world, const Traffic::Driver& car, int layer) {
    // The first road of its route under the car: on its level, within its width and the height a car
    // stands off its road (Navigation.cpp supports). Why not the very edge layerUnder finds: at a joint
    // of the road's pieces locate and follow may take the pieces either side, and a unit told no way there
    // would stand far from the car for good.
    const auto& route = car.guide.route;
    if (route.steps.empty())
        return false;
    const auto& road = world.city.graph.roads[size_t(route.steps.front().edge)];
    const Point q = nearest(car.pose.p, road.a, road.b);
    const bool onLevel = road.layer() == layer && std::abs(road.height(q) - car.pose.height) < 1.6f;
    return onLevel && distance(car.pose.p, q) <= road.width * .5f + .4f;
}
int Police::layerUnder(const World& world, const Traffic::Driver& car) {
    // The road nearest the car's height, whatever its layer: why not the street first (locate's
    // preferGround), a car on a deck over a street would read the street's layer.
    const auto& graph = world.city.graph;
    const auto at = graph.locate(car.pose.p, 10, heading(car.pose.yaw), car.pose.height, false);
    return at ? graph.roads[size_t(at.step.edge)].layer() : 0;
}
void Police::logRoute(const Unit& unit, const Traffic::Driver& car, bool planned, long long durationUs,
                      bool followed) {
    Json values{{"unitId", unit.car},
                {"unitKind", name(unit.kind)},
                {"length", car.guide.route.length()},
                {"planned", planned},
                {"durationUs", durationUs}};
    if (followed)
        values["followed"] = true;
    log("police_route", std::move(values));
}
bool Police::cruise(const World& world, Unit& unit, Traffic::Driver& car, bool logged) {
    // policePatrol.ts cruise: a street's middle CRUISE.nearM–farM from the unit and within reachM of the
    // player, drawn from the police's own sequence. Why every road in order rather than a grid's visit:
    // the order the candidates come in decides the draw, and the vector's is the survey's own.
    const auto began = Clock::now();
    vector<Point> streets;
    for (const auto& mid : streetMiddles(world.city.graph, 0)) {
        const float gap = distance(mid.p, car.pose.p);
        const bool inRange = gap > CRUISE_nearM && gap < CRUISE_farM;
        if (inRange && distance(mid.p, world.user.focus()) < CRUISE_reachM)
            streets.push_back(mid.p);
    }
    if (streets.empty())
        return false;
    unit.cruiseTarget = streets[draw() % streets.size()];
    const bool planned = planTo(world, car, *unit.cruiseTarget);
    if (logged)
        logRoute(unit, car, planned, microsSince(began));
    return planned;
}

std::optional<int> Police::spawnPatrol(const World& world, Kind kind) {
    // policePatrol.ts spawn: a street whose middle is SPAWN.nearM–farM from the player, at least
    // SPAWN.widthM wide and SPAWN.lengthM long, in its left lane's middle; main.ts tries SPAWN_TRIES
    // spots in the one frame.
    const auto began = Clock::now();
    const auto& roads = world.city.graph.roads;
    const Point focus = world.user.focus();
    vector<Middle> streets;
    for (const auto& mid : streetMiddles(world.city.graph, SPAWN_lengthM)) {
        const float gap = distance(mid.p, focus);
        if (gap > SPAWN_nearM && gap < SPAWN_farM)
            streets.push_back(mid);
    }
    int tries = 0;
    for (int attempt = 0; attempt < int(SPAWN_TRIES) && !streets.empty(); ++attempt) {
        ++tries;
        const auto& mid = streets[draw() % streets.size()];
        const auto& road = roads[size_t(mid.road)];
        const int sign = wayOn(road, draw());
        const Point p = road.lanePoint(sign, sign > 0 ? mid.fromA : road.length() - mid.fromA);
        const Point dir = road.direction(sign);
        Traffic::Driver probe;
        probe.pose.model = model(kind);
        probe.pose.height = road.height(p) + road.pavementLift();
        if (!clearAt(world, p, dir, probe))
            continue;
        const int id = addCar(world, kind, p, probe.pose.height, yawOf(dir));
        Unit fresh{.car = id, .kind = kind};
        // A street with no route out is no place to patrol from (policePatrol.ts spawn returns cruise's
        // answer): the car goes again before anyone saw it, so no police_spawn, police_route or
        // police_off_duty for it.
        const auto planning = Clock::now();
        if (!cruise(world, fresh, *world.traffic.find(id), false)) {
            std::erase_if(world.traffic.cars, [&](const Traffic::Driver& other) { return other.id == id; });
            continue;
        }
        const auto routeUs = microsSince(planning);
        units.push_back(std::move(fresh));
        log("police_spawn", {{"unitId", id},
                             {"unitKind", name(kind)},
                             {"x", p.x},
                             {"z", p.z},
                             {"gapM", distance(p, focus)},
                             {"durationUs", microsSince(began)}});
        logRoute(units.back(), *world.traffic.find(id), true, routeUs);
        return id;
    }
    // Every spot taken or without a route: the step still paid for the tries' planDrive, which no
    // police_spawn carries.
    log("police_spawn_missed",
        {{"tries", tries}, {"streets", streets.size()}, {"durationUs", microsSince(began)}});
    return std::nullopt;
}

std::optional<int> Police::sendAfter(const World& world, float under, int skip, int probes) {
    // Why not spawnPatrol: its spot is drawn 250–450 m off and faces either way, and on one-way streets the
    // way to the driver was 2.7 km for 353 m, so one standing at the scene was never caught in the 90 s. The
    // Web's car drives straight from CHASE_FROM_M east and south, through whatever stands there.
    const auto began = Clock::now();
    const auto& roads = world.city.graph.roads;
    const Point goal = world.user.focus();
    const float from = std::hypot(CHASE_FROM_M, CHASE_FROM_M);
    vector<std::pair<float, Middle>> streets;
    for (const auto& mid : streetMiddles(world.city.graph, SPAWN_lengthM)) {
        const float gap = distance(mid.p, goal);
        if (gap > from && gap < SPAWN_nearM)
            streets.emplace_back(gap, mid);
    }
    std::ranges::stable_sort(streets, {}, &std::pair<float, Middle>::first);
    int tries = 0, passed = 0;
    std::optional<Traffic::Driver> best;
    const auto probeAt = [&](const Middle& mid, int sign) {
        const auto& road = roads[size_t(mid.road)];
        if (road.lanes(sign) == 0)
            return;
        const Point p = road.lanePoint(sign, sign > 0 ? mid.fromA : road.length() - mid.fromA);
        const Point dir = road.direction(sign);
        Traffic::Driver probe;
        probe.pose.model = model(Kind::patrol);
        probe.pose.p = p;
        probe.pose.height = road.height(p) + road.pavementLift();
        probe.pose.yaw = yawOf(dir);
        const bool asked = !clearAt(world, p, dir, probe) || passed++ < skip;
        if (asked)
            return;
        ++tries;
        const float most = best ? best->guide.route.length() : under;
        const bool shorter = planTo(world, probe, goal) && probe.guide.route.length() < most;
        if (shorter)
            best = std::move(probe);
    };
    for (const auto& [gap, mid] : streets)
        for (const int sign : {1, -1})
            if (tries < probes)
                probeAt(mid, sign);
    if (!best) {
        log("police_spawn_missed",
            {{"tries", tries}, {"streets", streets.size()}, {"durationUs", microsSince(began)}});
        return std::nullopt;
    }
    const auto& pose = best->pose;
    const int id = addCar(world, Kind::patrol, pose.p, pose.height, pose.yaw);
    units.push_back({.car = id, .kind = Kind::patrol});
    log("police_spawn", {{"unitId", id},
                         {"unitKind", name(Kind::patrol)},
                         {"x", pose.p.x},
                         {"z", pose.p.z},
                         {"gapM", distance(pose.p, goal)},
                         {"durationUs", microsSince(began)}});
    return id;
}

std::optional<int> Police::placeNear(const World& world, Kind kind, float offsetM, bool lights,
                                     std::optional<int> layer) {
    const auto began = Clock::now();
    const auto& user = world.user.car;
    const Point facing = heading(user.yaw);
    const auto& graph = world.city.graph;
    // On the road under the player, the player's way, as far left of its axis as the player is: the
    // same lane wherever the road runs straight. Given the player's layer, the road at the player's
    // height on it (Game::environmentUpdate's lookup): why not the street first there, it put a unit
    // asked for on a deck down on the street under it.
    const bool onLayer = layer.has_value();
    const auto here = graph.locate(user.p, 10, facing, user.height, !onLayer, layer);
    if (!here)
        return std::nullopt;
    const Point wanted = user.p + facing * offsetM;
    const auto there = graph.locate(wanted, 10, facing, user.height, !onLayer, layer);
    if (!there)
        return std::nullopt;
    const auto& road = graph.roads[size_t(there.step.edge)];
    const Point dir = road.direction(there.step.sign);
    const float side =
        dot(user.p - here.p, left(graph.roads[size_t(here.step.edge)].direction(here.step.sign)));
    const Point p = there.p + left(dir) * side;
    Traffic::Driver probe;
    probe.pose.model = model(kind);
    probe.pose.height = road.height(p) + road.pavementLift();
    for (const auto& other : world.traffic.cars)
        if (distance(other.pose.p, p) < SPAWN_CLEAR_M)
            return std::nullopt;
    const auto shape = probe.dimensions();
    const bool walled =
        world.city.collision(p, dir, probe.pose.height, std::max(1.1f, shape.halfWidth), shape.halfLength);
    // The player's own car is the one spot nearer than SPAWN_CLEAR_M the API may ask for: a unit put 12 m
    // ahead for a capture. Bodies must still not overlap.
    const bool onPlayer = distance(p, user.p) < shape.halfLength + body::OWN_HALF + 1;
    if (walled || onPlayer)
        return std::nullopt;
    const int id = addCar(world, kind, p, probe.pose.height, yawOf(dir));
    units.push_back({.car = id, .kind = kind, .forceLights = lights});
    auto* car = carOf(world.traffic, units.back());
    // The player's way along the street, as the town's cars follow theirs (Traffic::spawn).
    driveAlong(world, *car, dir, road.layer());
    car->beacons = lights;
    log("police_spawn", {{"unitId", id},
                         {"unitKind", name(kind)},
                         {"x", p.x},
                         {"z", p.z},
                         {"gapM", distance(p, user.p)},
                         {"durationUs", microsSince(began)}});
    return id;
}

void Police::update(const World& world) {
    if (!enabled && units.empty())
        return;
    const float now = world.seconds;
    const Point focus = world.user.focus();
    if (enabled && !dueAt)
        dueAt = now + PATROL_FIRST_MS / 1000;
    const bool due = enabled && units.size() < size_t(MAX_PATROLS) && now > *dueAt;
    // planDrive is synchronous (LaneClearance.cpp) and the 30 Hz step must stay short: a step that tried
    // the spawn's spots plans no unit on the road, the others one unit at most.
    bool planned = due;
    if (due) {
        spawnPatrol(world, kindFor(random01(draw())));
        dueAt = now + PATROL_EVERY_MS / 1000;
    }
    // main.ts updatePolice: out of the area, or with no route, a unit not dealing with the player goes
    // off duty; so does one sent off after a stop that lingers beside the player.
    for (size_t i = units.size(); i-- > 0;) {
        const auto& unit = units[i];
        const auto* car = carOf(world.traffic, unit);
        if (!car) {
            units.erase(units.begin() + std::ptrdiff_t(i));
            continue;
        }
        const bool engaged = unit.state == State::pursuing || unit.state == State::ticketing;
        if (engaged)
            continue;
        const float gap = distance(car->pose.p, focus);
        // Out of view: behind the player. Why not the Web's frustum test (isSeen): the units are moved
        // before any frame is drawn, and the API's sessions draw none; behind is out of every camera
        // but the rear view.
        const bool behind = dot(car->pose.p - focus, heading(world.user.car.yaw)) < 0;
        const bool lingering = unit.releasedAt && now - *unit.releasedAt > LINGER_afterMs / 1000 &&
                               gap < LINGER_nearM && (behind || now - *unit.releasedAt > LINGER_maxMs / 1000);
        if (gap > OFF_DUTY_M)
            offDuty(world.traffic, i, "far");
        else if (lingering)
            offDuty(world.traffic, i, "lingering");
    }
    for (size_t i = units.size(); i-- > 0;) {
        auto& unit = units[i];
        auto* car = carOf(world.traffic, unit);
        if (unit.state == State::leaving && now > unit.leaveUntil)
            unit.state = State::cruising;
        const bool engaged = unit.state == State::pursuing || unit.state == State::ticketing;
        car->emergency = engaged;
        car->held = unit.state == State::ticketing;
        car->beacons = unit.forceLights || (engaged && now >= unit.lightsAt);
        const bool arrived = car->guide.route.empty() || car->guide.remaining() < CRUISE_ARRIVED_M;
        // Standing BLOCKED_GIVE_UP s (autoDriver.ts whenBlocked): another street from where it is, once;
        // standing as long again without having got its own length away, it goes off duty. Why not leave
        // it to the town's 70 s prune: the units are kept from it, and one stuck behind a car that never
        // moves (or against a wall the planner's body passes) would stand there until the player drove
        // 1100 m away. Why the distance and not whether it moved at all: a car that inches on and jams on
        // the same wall would plan again every BLOCKED_GIVE_UP s for good.
        // Only the standing a light that is not green leaves unexplained counts (Web's blockedFor counts
        // a leader it may not pass, never a red). Why not every stop line ahead (Guidance::stoppingFor
        // alone): it stays set for an unpassed 一時停止 within 65 m whatever holds the car, so a unit
        // blocked there stood for good. Why not Driver::wait less what it stood at the last red: wait runs
        // on until the car moves, and a car jammed within 65 m of a light whose green is under
        // BLOCKED_GIVE_UP never stood that long since a red; the greens it stands through add up instead.
        const auto& graph = world.city.graph;
        const int stopId = car->guide.stoppingFor;
        const bool hasStop = stopId >= 0 && size_t(stopId) < graph.stops.size();
        const auto* stop = hasStop ? &graph.stops[size_t(stopId)] : nullptr;
        const bool signalled = stop && stop->signal >= 0 && size_t(stop->signal) < graph.signals.size();
        const bool atRed =
            signalled && graph.signals[size_t(stop->signal)].lamp(stop->dir, now) != Lamp::Green;
        const bool movedOn = car->wait < unit.countedWait;
        if (movedOn)
            unit.blockedFor = 0;
        else if (!atRed)
            unit.blockedFor += car->wait - unit.countedWait;
        unit.countedWait = car->wait;
        const bool stuck = unit.blockedFor > BLOCKED_GIVE_UP;
        // policePatrol.ts update while pursuing: toward the car (where it was last seen once the pursuit
        // runs it), planned again every CHASE_REPLAN.everyMs and at once within closingM of the route's
        // end, one route a step as for the cruising units.
        // Why not within closingM on every step as the Web plans every frame: standing behind a stopped
        // car its route already ends at the car, and a plan of it 30 times a second would cost the step
        // and flood the log; it plans again there once the car has moved off that end, and only when its
        // last way reached the car. Why not that once the way stops short (the car stands off the roads):
        // the new way ends where the old one did, and the unit standing there asked 30 times a second,
        // 6 ms each on the saved tiles (knowledge/mac-police.md).
        // Why not every everyMs whatever happened, as the Web's worker is asked: with the goal where it
        // was the plan answers the way the car already drives (the graph does not change under it), and a
        // synchronous planDrive costs the step; only a car its contact left parked (Traffic's
        // moveAfterImpact, which an engaged unit gets no other way out of) plans again for the same goal.
        const bool pursuing = unit.state == State::pursuing;
        if (pursuing && !planned) {
            const Point goal = unit.target.value_or(focus);
            // An unmarked car's quiet tail has no target yet (startPursuit sets it): the player's level.
            const int goalLayer = unit.target ? unit.targetLayer : world.user.layer;
            const auto& route = car->guide.route;
            const bool closing = !route.empty() && !unit.chaseShort &&
                                 car->guide.remaining() < CHASE_REPLAN_closingM &&
                                 distance(route.path.back(), goal) > Route::arrivalRadius;
            const bool goalMoved = !unit.chaseGoal || distance(*unit.chaseGoal, goal) > chaseGoalStillM;
            const bool due = now >= unit.chaseAt && (goalMoved || car->parked);
            if (closing || due) {
                planned = true;
                unit.chaseAt = now + CHASE_REPLAN_everyMs / 1000;
                unit.chaseGoal = goal;
                const auto began = Clock::now();
                car->parked = false;
                const auto chased = chaseTo(world, *car, goal, goalLayer);
                const bool found = chased != Chased::none;
                const Point end = found ? car->guide.route.path.back() : car->pose.p;
                unit.chaseShort = distance(end, goal) > STOP_GAP_M;
                // With no way the traffic leaves the car where it is with the speed it had (Traffic::tick
                // passes a car with no route by): standing, so the stop counts it as near as the roads go
                // (updateChase's asNearAsRoadsGo). Why not judge standing by its movement there: the
                // speed is what the siren, the lamps and the API read too, and a car that does not move
                // is not driving.
                if (!found)
                    car->speed = 0;
                logRoute(unit, *car, found, microsSince(began), chased == Chased::followed);
            }
        }
        if (engaged)
            continue;
        // Sliding after a contact (Traffic::moveAfterImpact): it plans nothing until the hold is out, as
        // the hold's end puts it back on its route or parks it.
        const bool sliding = car->hold > 0;
        if (sliding)
            continue;
        // Parked by the traffic after a contact that left it more than 5 m off its route or turned from it
        // (moveAfterImpact), or one met with no route: Traffic::tick passes a parked car by, so its wait
        // never grows and nothing above would ever count it. autoDriver.ts, off its route, plans again to
        // its own target (isOffRoute → replan); so does the unit, from where it was left.
        const bool stranded = car->parked;
        const bool stillThere =
            unit.stuckAt && distance(car->pose.p, *unit.stuckAt) < 2 * car->dimensions().halfLength;
        // Not off duty before the player's eyes (LINGER.nearM and in view, as main.ts lets a lingering
        // unit go only once unseen), nor while the player's own car is what holds it: the Web's patrol
        // never vanishes there, and the player will move. It plans again instead.
        const float gap = distance(car->pose.p, focus);
        const bool behind = dot(car->pose.p - focus, heading(world.user.car.yaw)) < 0;
        const bool inView = gap < LINGER_nearM && !behind;
        const bool heldByPlayer = std::string_view(car->constraint) == "player";
        const bool mayGo = !inView && !heldByPlayer;
        if (stuck && stillThere && mayGo) {
            offDuty(world.traffic, i, "stuck");
            continue;
        }
        const bool wantsRoute = unit.replan || arrived || stuck || stranded;
        const bool retryDue = now >= unit.retryAt;
        if (!wantsRoute || !retryDue || planned)
            continue;
        planned = true;
        // planTo starts the car's wait afresh, and so the count.
        unit.blockedFor = unit.countedWait = 0;
        const auto began = Clock::now();
        const auto goal = unit.cruiseTarget;
        const bool replanning = std::exchange(unit.replan, false);
        // What it had, put back when no route came and it may not go: planDrive leaves its failed try on
        // the car and cruise draws another street. Why not go off duty (no_route) there as out of view:
        // the patrol would vanish before the player's eyes, or from behind the player's bumper. Why not
        // leave the failed try on: a route that stops short or runs into a barrier is no route to drive.
        const Guidance had = car->guide;
        const auto hadTarget = unit.cruiseTarget;
        car->parked = false;
        const auto stay = [&] {
            car->guide = had;
            unit.cruiseTarget = hadTarget;
            car->parked = stranded;
            unit.retryAt = now + BLOCKED_GIVE_UP;
        };
        const bool sameStreet = (replanning || stranded) && goal;
        if (sameStreet) {
            const bool again = planTo(world, *car, *goal);
            logRoute(unit, *car, again, microsSince(began));
            if (again)
                continue;
            if (!mayGo) {
                stay();
                continue;
            }
            // The street can no longer be reached from here: an empty route draws another next step (one
            // route a step).
            car->guide = Guidance{};
            unit.cruiseTarget.reset();
            continue;
        }
        unit.stuckAt = stuck ? std::optional(car->pose.p) : std::nullopt;
        if (cruise(world, unit, *car))
            continue;
        // On a road off the ground (an expressway's deck, an underpass), where no street to patrol to may
        // be reached (the deck's exits beyond the loaded roads or CRUISE.farM), the unit drives on along
        // its own road, as placeNear sends it. Why not off duty there as on the street: a unit released
        // behind the car after a stop on the deck vanished on the next step, where on the street and in the
        // Web it drives off as leaving (pursuitDirector.ts endStop → release). Planned from the deck's layer
        // already (planTo): the street goal is what cannot be reached.
        const int layer = layerUnder(world, *car);
        const bool offGround = layer != 0;
        if (offGround) {
            const auto following = Clock::now();
            car->guide = Guidance{};
            unit.cruiseTarget.reset();
            const bool drives =
                driveAlong(world, *car, heading(car->pose.yaw), layer, true) > CRUISE_ARRIVED_M;
            if (drives) {
                logRoute(unit, *car, true, microsSince(following), true);
                continue;
            }
            // Its road ends there too (the deck's last loaded chunk): sent off after a stop, it stays as it
            // was until LINGER or OFF_DUTY_M takes it out of view, rather than vanishing behind the car.
            if (unit.state == State::leaving) {
                stay();
                continue;
            }
        }
        if (mayGo) {
            offDuty(world.traffic, i, "no_route");
            continue;
        }
        stay();
    }
}
} // namespace tokyo
