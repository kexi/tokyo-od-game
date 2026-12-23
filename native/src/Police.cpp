#include "Police.hpp"
#include "Data.hpp"
#include <chrono>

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
// Within this many metres the API's spot and a spawn count as taken (main.ts isSpotClear's 8 m).
constexpr float spotClearM = 8;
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
        if (distance(other.pose.p, p) < spotClearM)
            return false;
    if (distance(world.user.focus(), p) < spotClearM)
        return false;
    const bool hasParked = world.user.parked != nullptr;
    if (hasParked && distance(world.user.parked->p, p) < spotClearM)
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
    car.pose.tint = rgb(0xf4f4f2);
    car.official = true;
    car.id = ++world.traffic.nextId;
    world.traffic.cars.push_back(std::move(car));
    return world.traffic.cars.back().id;
}
void Police::offDuty(Traffic& traffic, size_t index, const char* reason) {
    const auto& gone = units[index];
    const auto* car = carOf(traffic, gone);
    log("police_off_duty", {{"unitId", gone.car}, {"unitKind", name(gone.kind)}, {"reason", reason}});
    if (car)
        std::erase_if(traffic.cars, [&](const Traffic::Driver& other) { return other.id == gone.car; });
    units.erase(units.begin() + std::ptrdiff_t(index));
}
void Police::clear(Traffic& traffic, const char* reason) {
    while (!units.empty())
        offDuty(traffic, units.size() - 1, reason);
    dueAt.reset();
}
void Police::cityChanged(Traffic& traffic) {
    for (const auto& unit : units) {
        auto* car = carOf(traffic, unit);
        if (!car)
            continue;
        car->guide = Guidance{};
        car->routeOffset = {};
    }
}

bool Police::cruise(const World& world, Unit& unit, Traffic::Driver& car) {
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
    car.guide.planDrive(world.city, car.pose, 0, RouteGoal(streets[draw() % streets.size()]));
    // planDrive keeps its first try when every detour is blocked too: a unit sent along it would stand at
    // the barrier for good, as a town car is never spawned on one (Traffic::spawn).
    const bool planned =
        !car.guide.route.empty() && car.guide.route.length() > CRUISE_ARRIVED_M && !car.guide.blockedAt;
    car.wait = 0;
    if (planned) {
        car.guide.along = car.guide.route.project(car.pose.p, 0, 12);
        car.routeOffset = car.pose.p - car.guide.route.sample(car.guide.along);
    }
    log("police_route", {{"unitId", unit.car},
                         {"unitKind", name(unit.kind)},
                         {"length", car.guide.route.length()},
                         {"durationUs", microsSince(began)}});
    return planned;
}

std::optional<int> Police::spawnPatrol(const World& world, Kind kind) {
    // policePatrol.ts spawn: a street whose middle is SPAWN.nearM–farM from the player, at least
    // SPAWN.widthM wide and SPAWN.lengthM long, in its left lane's middle; main.ts tries four times.
    const auto began = Clock::now();
    const auto& roads = world.city.graph.roads;
    const Point focus = world.user.focus();
    vector<Middle> streets;
    for (const auto& mid : streetMiddles(world.city.graph, SPAWN_lengthM)) {
        const float gap = distance(mid.p, focus);
        if (gap > SPAWN_nearM && gap < SPAWN_farM)
            streets.push_back(mid);
    }
    constexpr int tries = 4;
    for (int attempt = 0; attempt < tries && !streets.empty(); ++attempt) {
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
        // answer): the car goes again before anyone saw it, so no police_spawn and no police_off_duty.
        if (!cruise(world, fresh, *world.traffic.find(id))) {
            std::erase_if(world.traffic.cars, [&](const Traffic::Driver& other) { return other.id == id; });
            continue;
        }
        units.push_back(std::move(fresh));
        log("police_spawn", {{"unitId", id},
                             {"unitKind", name(kind)},
                             {"x", p.x},
                             {"z", p.z},
                             {"gapM", distance(p, focus)},
                             {"durationUs", microsSince(began)}});
        return id;
    }
    return std::nullopt;
}

std::optional<int> Police::placeNear(const World& world, Kind kind, float offsetM, bool lights) {
    const auto began = Clock::now();
    const auto& user = world.user.car;
    const Point facing = heading(user.yaw);
    const auto& graph = world.city.graph;
    // On the road under the player, the player's way, as far left of its axis as the player is: the
    // same lane wherever the road runs straight.
    const auto here = graph.locate(user.p, 10, facing, user.height);
    if (!here)
        return std::nullopt;
    const Point wanted = user.p + facing * offsetM;
    const auto there = graph.locate(wanted, 10, facing, user.height);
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
        if (distance(other.pose.p, p) < spotClearM)
            return std::nullopt;
    const auto shape = probe.dimensions();
    const bool walled =
        world.city.collision(p, dir, probe.pose.height, std::max(1.1f, shape.halfWidth), shape.halfLength);
    // The player's own car is the one spot nearer than spotClearM the API may ask for: a unit put 12 m
    // ahead for a capture. Bodies must still not overlap.
    const bool onPlayer = distance(p, user.p) < shape.halfLength + body::OWN_HALF + 1;
    if (walled || onPlayer)
        return std::nullopt;
    const int id = addCar(world, kind, p, probe.pose.height, yawOf(dir));
    units.push_back({.car = id, .kind = kind, .forceLights = lights});
    auto* car = carOf(world.traffic, units.back());
    // The player's way along the street, as the town's cars follow theirs (Traffic::spawn).
    auto path = graph.follow(p, dir, 450, probe.pose.height, true);
    if (!path.empty()) {
        car->guide.install(world.city, std::move(path), shape);
        car->guide.checkBarriers(world.city, shape);
        car->guide.along = car->guide.route.project(p, 0, 3);
        car->routeOffset = p - car->guide.route.sample(car->guide.along);
    }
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
    // One route a step: planDrive is synchronous (LaneClearance.cpp), and the 30 Hz step must stay short.
    bool planned = false;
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
        // Standing BLOCKED_GIVE_UP s (autoDriver.ts whenBlocked): another street from where it is. Why
        // not leave it to the town's 70 s prune: the units are kept from it, and one stuck behind a car
        // that never moves would wait there until the player drove 1100 m away.
        const bool stuck = car->wait > BLOCKED_GIVE_UP;
        if (engaged || !(arrived || stuck) || planned)
            continue;
        planned = true;
        if (!cruise(world, unit, *car))
            offDuty(world.traffic, i, "no_route");
    }
}
} // namespace tokyo
