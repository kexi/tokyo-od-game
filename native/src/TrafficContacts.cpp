#include "Powertrain.hpp"
#include "Traffic.hpp"

namespace tokyo {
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
    return sweep.vehicle(car, playerBody) || (parked && sweep.vehicle(*parked, playerBody));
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
