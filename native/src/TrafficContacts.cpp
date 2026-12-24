#include "Powertrain.hpp"
#include "Traffic.hpp"

namespace tokyo {
namespace {
bool spansCrossing(const Pose& pose, VehicleBody shape, float speed, const Traffic::Pedestrian& walker,
                   const Guidance* guide) {
    // Looking only at the bumper now admits a walker just as a turning
    // vehicle runs out of room to stop short of the crossing.
    const float braking = .2f + std::abs(speed) * .2f + speed * speed / 6.5f;
    const auto nearestFoot = nearest(pose.p, walker.start, walker.end);
    const float range = braking + shape.halfLength + shape.halfWidth + 1;
    const bool distant =
        squared(nearestFoot - pose.p) > range * range || std::abs(pose.height - walker.pose.height) > 1.7f;
    if (distant)
        return false;
    const auto occupied = [&](const BodySweep& body) {
        return body.crossesWalk(walker.start, walker.end, walker.pose.height);
    };
    const bool guided = guide && !guide->route.empty() && speed > 0;
    if (guided) {
        const int count = int(std::ceil(braking));
        auto size = shape;
        size.halfLength += .6f;
        size.halfWidth += .15f;
        for (int i = 1; i <= count; ++i) {
            const float ahead = i * braking / count;
            const Point p = guide->route.sample(guide->along + ahead);
            const BodySweep stopped(p, guide->direction(ahead), pose.height, size);
            if (occupied(stopped))
                return true;
        }
    }
    // A vehicle rejoining a lane or sliding after a hit can also be
    // outside its route. Include its actual footprint and stopping path.
    const Point dir = heading(pose.yaw);
    const Point shift = dir * std::copysign(braking * .5f, speed);
    shape.halfLength += braking * .5f;
    return occupied(BodySweep(pose.p + shift, dir, pose.height, shape));
}

// A person already crossing can still wait short of the next lane.
// Only hold a new step into the braking path, never a step out of it.
bool enteringPath(Point from, Point to, float height, const Pose& car, VehicleBody body, float speed,
                  const Guidance* guide) {
    const float travel = .1f * std::abs(speed) + speed * speed / (2 * physics::brakeHeavy);
    const float range = body.halfLength + body.halfWidth + travel + 1;
    const bool clear = std::abs(speed) < .25f || squared(car.p - from) > range * range ||
                       std::abs(car.height - height) > 1.7f;
    if (clear)
        return false;
    const auto dir = heading(car.yaw);
    const bool guided = guide && speed > 0 && !guide->route.empty();
    BodySweep swept(car, car, body);
    const int parts = guided ? int(std::ceil(travel)) : 1;
    for (int i = 1; i <= parts; ++i) {
        const float end = travel * i / parts;
        swept.destination =
            guided ? guide->route.sample(guide->along + end) : car.p + dir * std::copysign(end, speed);
        swept.finish = guided ? guide->direction(end) : dir;
        const bool entering = swept.pedestrian(to, height) && !swept.pedestrian(from, height);
        if (entering)
            return true;
        swept.origin = swept.destination;
        swept.start = swept.finish;
    }
    return false;
}
} // namespace

BodySweep Traffic::Player::stoppingPath() const {
    BodySweep path(car, car);
    const bool stopped = std::abs(speed) < .1f;
    if (stopped)
        return path;
    // A streamed crowd must leave the driver time to react and stop.
    // Otherwise a clear initial pose can become a collision in a few ticks.
    const float distance = std::abs(speed) * .35f + speed * speed / (2 * 4.2f);
    // Test occupancy, not a moving contact. A sweep deliberately ignores
    // separating contacts, including a walker already beside a turning door.
    path.origin += path.start * std::copysign(.5f * distance, speed);
    path.destination = path.origin;
    path.shape.halfLength += .5f * distance;
    path.shape.halfWidth += .25f;
    return path;
}
bool Traffic::Player::occupied(const BodySweep& sweep) const {
    return sweep.vehicle(car, playerBody) || (parked && sweep.vehicle(*parked, playerBody)) ||
           (walker && sweep.pedestrian(walker->p, walker->height));
}
bool Traffic::Player::blocksWalk(Point from, Point to, float height) const {
    const bool byCar = BodySweep(car, car).crossesWalk(from, to, height) ||
                       (parked && BodySweep(*parked, *parked).crossesWalk(from, to, height));
    if (byCar)
        return true;
    return walker && std::abs(height - walker->height) < 1.7f &&
           distance(walker->p, nearest(walker->p, from, to)) < 2 * pedestrianRadius;
}
bool Traffic::blocksWalker(Point from, Point to, float height) const {
    return std::any_of(cars.begin(), cars.end(), [&](const auto& other) {
        const bool nearby = squared(other.pose.p - from) < 12 * 12;
        if (!nearby)
            return false;
        const BodySweep body(other.pose, other.pose, other.dimensions());
        return body.crossesWalk(from, to, height);
    });
}
void Traffic::movePeople(const City& city, const Player& user, const Guidance* pilot, float seconds,
                         float dt) {
    for (auto& person : people) {
        if (person.hurt)
            continue;
        const Point dir = unit(person.end - person.start);
        const float gap = distance(person.end, person.start);
        const bool wait = person.signal >= 0 && person.progress == 0 &&
                          city.graph.signals[person.signal].walkLeft(dir, seconds) < gap / person.speed;
        const bool entering = !wait && person.crossing && person.progress == 0;
        const bool occupied =
            entering &&
            (spansCrossing(user.car, playerBody, user.speed, person, pilot) ||
             (user.parked && spansCrossing(*user.parked, playerBody, 0, person, nullptr)) ||
             std::any_of(cars.begin(), cars.end(), [&](const auto& other) {
                 return spansCrossing(other.pose, other.dimensions(), other.speed, person, &other.guide);
             }));
        if (wait || occupied) {
            person.pose.stride = 0;
            continue;
        }
        auto& pose = person.pose;
        const float progress = std::min(1.f, person.progress + dt * person.speed / gap);
        const auto next = mix(person.start, person.end, progress);
        const auto y = city.walkingHeight(next, person.crossing);
        const bool approaching = person.crossing && person.progress > 0 &&
                                 (enteringPath(pose.p, next, y, user.car, playerBody, user.speed, pilot) ||
                                  std::any_of(cars.begin(), cars.end(), [&](const auto& other) {
                                      return enteringPath(pose.p, next, y, other.pose, other.dimensions(),
                                                          other.speed, &other.guide);
                                  }));
        const bool blocked = approaching || user.blocksWalk(pose.p, next, y) || blocksWalker(pose.p, next, y);
        if (blocked) {
            // A car may have slid into an occupied crossing or a pavement.
            // Wait out a passing bumper before retracing the clear part.
            person.blockedFor += dt;
            const bool trapped = person.progress > 0 && person.blockedFor >= 1.f;
            if (trapped) {
                std::swap(person.start, person.end);
                person.progress = 1 - person.progress;
                person.blockedFor = 0;
            }
            pose.stride = 0;
            continue;
        }
        person.blockedFor = 0;
        person.progress = progress;
        if (person.progress >= 1) {
            std::swap(person.start, person.end);
            person.progress = 0;
        }
        const auto d = unit(person.end - person.start);
        pose.p = next;
        pose.height = y;
        pose.stride = walkSwing * std::sin(walkPhasePerMetre * person.progress * gap);
        pose.yaw += angleDelta(pose.yaw, yawOf(d)) * saturate(dt * 8);
    }
}

bool Traffic::meetsWalker(const BodySweep& sweep) const {
    return std::any_of(people.begin(), people.end(), [&](const auto& who) {
        const bool nearby = squared(who.pose.p - sweep.origin) < 12 * 12;
        return nearby && sweep.pedestrian(who.pose.p, who.pose.height);
    });
}

void Traffic::moveAfterImpact(Driver& agent, const City& city, const Player& user, float dt, float rain) {
    auto& pose = agent.pose;
    const auto previous = agent.speed;
    const float grip = agent.parked ? physics::impact::parkedG : physics::impact::slideG;
    const float brake = grip * physics::gravity * physics::surfaceGrip(rain);
    const bool sliding = previous > .05f || std::abs(agent.slideYaw) > .05f;
    if (sliding) {
        const float next = std::max(0.f, previous - brake * dt);
        const float spin = agent.slideYaw * std::max(0.f, 1 - dt * 3);
        const Point v = previous > 0 ? agent.slideVelocity * (next / previous) : Point{};
        Pose target = pose;
        target.p += (agent.slideVelocity + v) * (.5f * dt);
        target.yaw += (agent.slideYaw + spin) * (.5f * dt);
        const auto* road = city.supportingRoad(target.p, pose.height);
        const float bed = road ? road->height(target.p) + road->pavementLift()
                               : city.surfaceHeight(target.p) + Road::streetLift;
        target.height += clamp(bed - pose.height, -4.f * dt, 4.f * dt);
        const BodySweep sweep(pose, target, agent.dimensions());
        const bool blocked =
            sweep.walls(city) || user.occupied(sweep) ||
            std::any_of(cars.begin(), cars.end(),
                        [&](const auto& other) {
                            return &other != &agent && sweep.vehicle(other.pose, other.dimensions());
                        }) ||
            meetsWalker(sweep);
        if (!blocked) {
            pose.p = target.p;
            pose.yaw = target.yaw;
            pose.height = target.height;
            agent.slideVelocity = v;
            agent.slideYaw = spin;
            agent.speed = next;
            return;
        }
    }

    agent.speed = agent.slideYaw = 0;
    agent.slideVelocity = {};
    agent.hold = std::max(0.f, agent.hold - dt);
    const bool waiting = agent.hold > 0 || agent.parked;
    if (waiting)
        return;
    // Resuming at the old route sample would teleport the vehicle back
    // through whatever it just hit. Return laterally as the wheels roll.
    auto& guide = agent.guide;
    if (guide.route.empty()) {
        agent.parked = true;
        return;
    }
    guide.along = guide.route.project(pose.p, guide.along - 30, guide.along + 80);
    agent.routeOffset = pose.p - guide.route.sample(guide.along);
    const bool stranded = length(agent.routeOffset) > 5 || dot(heading(pose.yaw), guide.direction()) < .5f;
    if (stranded)
        agent.parked = true;
}

float Traffic::Driver::mass() const {
    using namespace physics;
    // The id counter is dense even though the serial used for load in
    // masses.ts spreads its variation across the high bits.
    const auto serial = hash32(uint32_t(id));
    const double load = double((serial >> 3) % 101) / 100;
    const bool busModel = pose.model == "bus";
    if (busModel)
        return bus.curbKg + adultKg * (6 + float(std::round(load * 35)));
    const bool truck = pose.model == "truck10t";
    if (truck)
        return truck10t.curbKg + adultKg + float(load * truckPayloadKg);
    // The crew policePatrol.ts setOfficerOut puts aboard: two officers in a car, the rider on a 白バイ; with
    // the officer out at the roadside stop, the one left in the car and nobody on the 白バイ.
    using namespace pursuit::rules;
    const float officers = officerOut ? 1.f : 2.f;
    if (pose.model == "police_patrol")
        return patrol_SPEC.curbKg + officers * OFFICER_KG;
    if (pose.model == "police_unmarked")
        return unmarked_SPEC.curbKg + officers * OFFICER_KG;
    if (pose.model == "police_shirobai")
        return shirobai_SPEC.curbKg + (officerOut ? 0.f : RIDER_KG);
    return (pose.model == "taxi" ? jpnTaxi : sedan).curbKg + adultKg;
}

ImpactBody Traffic::Driver::bodyAtContact() const {
    const auto [l, w] = dimensions();
    const Point velocity = hold > 0 ? slideVelocity : heading(pose.yaw) * speed;
    return ImpactBody(velocity, slideYaw, mass(), (l * l + w * w) / 3);
}

void Traffic::Driver::applyImpact(const ImpactBody& body, float deltaSpeed) {
    using namespace physics::impact;
    hold = std::max(hold, std::min(maxHoldSeconds, holdSeconds + holdPerMps * deltaSpeed));
    slideVelocity = body.velocity;
    slideYaw = body.yawRate;
    speed = length(slideVelocity);
    constraint = "impact";
    pose.lights.y = 1;
}

std::optional<Traffic::Contact> Traffic::firstContact(const BodySweep& sweep, const Pose* parked) const {
    std::optional<Contact> first;
    const auto nearer = [&](const auto& patch) {
        return patch && (!first || patch->fraction < first->patch.fraction ||
                         (patch->fraction == first->patch.fraction && patch->depth > first->patch.depth));
    };
    if (parked) {
        const auto hit = sweep.vehicle(*parked, playerBody);
        if (hit)
            first = Contact{0, false, parked->p, 0, *hit, std::nullopt};
    }
    for (size_t i = 0; i < people.size(); ++i) {
        const auto& who = people[i];
        // Down already: struck once (pedestrians.ts dropBody leaves them no body for the car to meet again).
        if (who.hurt)
            continue;
        const auto patch = sweep.pedestrian(who.pose.p, who.pose.height);
        if (nearer(patch))
            first = Contact{who.id, true, who.pose.p, who.pose.stride == 0 ? 0.f : who.speed, *patch, i};
    }
    for (size_t i = 0; i < cars.size(); ++i) {
        const auto& other = cars[i];
        const auto patch = sweep.vehicle(other.pose, other.dimensions());
        if (nearer(patch))
            first = Contact{other.id, false, other.pose.p, other.speed, *patch, i};
    }
    return first;
}
} // namespace tokyo
