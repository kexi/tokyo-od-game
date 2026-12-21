#include "Game.hpp"
#include "Powertrain.hpp"

namespace tokyo {
namespace {
using namespace physics;
constexpr float axle = wheelbase * .5f;
constexpr float frontStiffness = 58, rearStiffness = 70; // m/s² per radian, game tuning

float steeringLock(float speed) {
    return maxSteer / (1 + std::abs(speed) / steerSpeed);
}

struct RoadForces {
    float slopeCos, downhill, crossfall, grip, drive, brake, coast;
    RoadForces(const Driver& d, float rain) {
        slopeCos = 1 / std::sqrt(1 + d.grade * d.grade);
        const float normal = 1 / std::sqrt(1 + d.grade * d.grade + d.bank * d.bank);
        downhill = -gravity * d.grade * normal;
        crossfall = -gravity * d.bank * normal;
        grip = surfaceGrip(rain) * normal;
        drive = driveAcceleration(d.spec(), d.mass(), d.speed, grip);
        brake = brakeCar * grip;
        // A constant rolling force at zero speed swallows the first 15%
        // of an analogue pedal. Blend it in over the first walking pace.
        const float speed = std::abs(d.speed);
        coast = std::min(brake, rolling * saturate(speed / .8f) + speed * linearDamping);
    }
};

float longitudinal(Driver& d, const Controls& input, float dt, const RoadForces& road) {
    // Being pushed backwards by an impact does not select reverse. Once
    // engaged it stays selected through a reversing turn and pedal release.
    const bool stopped = d.groundSpeed() < .02f && std::abs(d.yawRate) < .02f;
    const bool canReverse = d.engine && !input.handbrake && input.throttle == 0;
    const bool select = canReverse && input.brake > .1f && stopped;
    d.brakeHeld = select ? std::min(reverseDelay, d.brakeHeld + dt) : 0;
    d.reversing =
        d.brakeHeld >= reverseDelay || (canReverse && d.reversing && (d.speed < -.01f || input.brake > 0));
    const bool reverse = d.reversing && input.brake > 0;
    d.braking = input.handbrake || (input.brake > 0 && !reverse) || (input.throttle > 0 && d.speed < 0);
    const bool forward = d.engine && input.throttle > 0 && !d.braking;
    const float free = d.speed + dt * road.downhill;
    // The governor limits propulsion. Projecting an impulse from another
    // vehicle directly onto the gear's speed range would create unbounded g.
    if (forward) {
        const float limit = std::max(topSpeed, d.speed - road.coast * dt);
        return clamp(free + mix(-road.coast, road.drive, input.throttle) * dt, 0.f, limit);
    }
    if (reverse) {
        const float limit = std::min(-reverseSpeed, d.speed + road.coast * dt);
        return clamp(free - reverseAccel * input.brake * dt, limit, 0.f);
    }

    // After the last braking impulse the wheels hold. A spawn or a stop on
    // an incline must not select the other gear while the pedal is released.
    const float weight = input.handbrake ? 1.f : std::max(input.throttle, input.brake);
    const float resistance = d.braking ? mix(road.coast, road.brake, weight) : std::max(rolling, road.coast);
    const float direction = std::copysign(1.f, d.speed);
    return d.speed == 0 ? 0 : direction * std::max(0.f, free * direction - resistance * dt);
}

struct Tyres {
    float forward, lateral, yaw, skid;
};

// Impulses below are divided by mass (m/s). With half the mass at each
// axle I/m = axle², so a lateral impulse at one axle leaves the other's
// lateral velocity unchanged. Solve the two slip velocities implicitly:
// a forward Euler force proportional to slip / speed oscillates near zero.
Tyres corner(const Driver& d, float forward, const RoadForces& road, float dt, bool handbrake) {
    const bool resting = forward == 0 && d.speed == 0 && d.lateralSpeed == 0 && d.yawRate == 0;
    if (resting)
        return {};
    const float lateral = d.lateralSpeed + road.crossfall * dt;
    const float s = std::sin(d.car.steer), c = std::cos(d.car.steer);
    const float frontSlip = c * (lateral + axle * d.yawRate) - s * forward;
    const float rearSlip = lateral - axle * d.yawRate;
    const float pace = std::abs(forward) / dt;
    const float frontDemand = -frontSlip / (1 + c * c + pace / frontStiffness);
    const float rearDemand = -rearSlip / (2 + pace / rearStiffness);

    // The front tyre's side force also points back along the chassis.
    // Bound the sum of that impulse and the drive/brake impulse, excluding gravity.
    const float limit = .5f * dryGrip * road.grip * dt;
    const float drive = .5f * (forward - d.speed - road.downhill * dt);
    const float side = std::sqrt(std::max(0.f, limit * limit - drive * drive));
    const float span = std::sqrt(std::max(0.f, limit * limit - c * c * drive * drive));
    const float frontCap = .97f * side / c;
    float front =
        clamp(frontDemand, std::max(-frontCap, s * drive - span), std::min(frontCap, s * drive + span));
    const float rearCap = side * (handbrake ? .45f : 1.f);
    float rear = clamp(rearDemand, -rearCap, rearCap);
    // Both axles can saturate at once. If they keep producing the same
    // force, yaw remains after the driver centres the wheel. Back off only
    // the impulses that turn the car faster than its lateral grip allows.
    const float maxYaw = 1.9f * side / (dt * std::max(1.f, d.groundSpeed()));
    const float yaw = d.yawRate + (front * c - rear) / axle;
    const bool sliding = std::abs(yaw) > maxYaw;
    if (sliding) {
        const float sign = std::copysign(1.f, yaw);
        const float turning = std::max(0.f, sign * front * c) + std::max(0.f, -sign * rear);
        const float reduction = saturate((std::abs(yaw) - maxYaw) * axle / std::max(1e-7f, turning));
        front *= sign * front > 0 ? 1 - reduction : 1;
        rear *= sign * rear < 0 ? 1 - reduction : 1;
    }
    const float skid = saturate(std::max(std::abs(frontSlip), std::abs(rearSlip)) * .35f);
    return {forward - front * s, lateral + front * c + rear, d.yawRate + (front * c - rear) / axle, skid};
}
} // namespace

void Driver::halt() {
    speed = lateralSpeed = yawRate = acceleration = brakeHeld = skid = 0;
    longitudinalAccel = lateralAccel = 0;
    pitchRate = rollRate = verticalSpeed = 0;
    positionRemainder = {};
    braking = reversing = false;
}

ImpactBody Driver::bodyAtContact() const {
    return ImpactBody(velocity(), yawRate, mass(), axle * axle);
}

Impact Driver::collide(const ContactPatch& patch, Traffic::Driver* other) {
    const auto n = patch.normal;
    constexpr float margin = .00004f;
    const Point shift = n * (patch.depth + margin);
    car.p += shift;
    // Rounding a projected point to a world coordinate can leave the
    // bumper just inside the same wall on the next query.
    car.p.x = std::nextafter(car.p.x, car.p.x + n.x);
    car.p.z = std::nextafter(car.p.z, car.p.z + n.z);
    positionRemainder += n * -dot(positionRemainder, n);
    const auto forward = heading(car.yaw);
    car.rollWheels(dot(shift, forward), dot(shift, left(forward)), 0);

    auto self = bodyAtContact();
    auto obstacle = other ? other->bodyAtContact() : ImpactBody{};
    const Impact result = resolveImpact(patch, self, obstacle);
    const bool contact = result.impulse > 0;
    if (!contact)
        return result;
    speed = dot(forward, self.velocity);
    lateralSpeed = dot(left(forward), self.velocity);
    yawRate = self.yawRate;
    if (other)
        other->applyImpact(obstacle, result.impulse * obstacle.inverseMass);
    return result;
}

void Driver::follow(float targetSpeed, float turn, float dt, float rain) {
    advance(pedals(targetSpeed, turn, rain), dt, rain);
}

Controls Driver::pedals(float targetSpeed, float turn, float rain) const {
    Controls input;
    input.turn = turn;
    // Leaving both pedals up at the target made cruise alternate between
    // engine braking and acceleration, and lose speed on every climb.
    const RoadForces road(*this, rain);
    // The route can be straight again while the car is still turning.
    // Releasing the speed limit at the apex can saturate both axles.
    const float curvature = std::abs(std::tan(car.steer)) / physics::wheelbase;
    const float cornerSpeed = std::sqrt(3.4f * road.grip / std::max(.001f, curvature));
    const float error = std::min(targetSpeed, cornerSpeed) - speed;
    const float wanted = std::min(4.f, error * (error > 0 ? 3.6f : 5.3f)) - road.downhill;
    const bool useBrake = wanted < -road.coast;
    if (useBrake)
        input.brake = saturate((-wanted - road.coast) / std::max(.01f, road.brake - road.coast));
    else
        input.throttle = saturate((wanted + road.coast) / (road.drive + road.coast));
    input.handbrake = targetSpeed < .01f && speed < .2f;
    return input;
}

void Driver::advance(const Controls& input, float dt, float rain) {
    const bool stationaryTime = dt <= 0;
    if (stationaryTime)
        return;
    const RoadForces road(*this, rain);
    steering = approach(steering, input.turn, dt, steerResponse);
    car.steer = steeringLock(speed) * steering;
    const float free = speed + road.downhill * dt;
    const float limit = road.brake * dt;
    const float drive = clamp(longitudinal(*this, input, dt, road), free - limit, free + limit);
    const auto next = corner(*this, drive, road, dt, input.handbrake);
    const float turn = (yawRate + next.yaw) * (.5f * dt);
    const float along = (speed + next.forward) * (.5f * dt);
    const float across = (lateralSpeed + next.lateral) * (.5f * dt);
    const auto dir = heading(car.yaw);

    // Far from Tokyo Station a tick of motion can be smaller than a float's spacing.
    const auto origin = car.p;
    const auto step =
        positionRemainder + dir * (along * road.slopeCos) + left(dir) * (across / std::sqrt(1 + bank * bank));
    car.p += step;
    positionRemainder = step - (car.p - origin);
    car.yaw = std::remainder(car.yaw + turn, 2 * pi);
    car.rollWheels(along, across, turn, input.handbrake);
    longitudinalAccel = (next.forward - speed) / dt;
    lateralAccel = (next.lateral - lateralSpeed) / dt;
    acceleration = approach(acceleration, longitudinalAccel, dt, 12);
    skid = approach(skid, next.skid, dt, 15);

    // The impulses were computed in the old axes. Rotating those axes
    // must not rotate the momentum by the same angle as the chassis.
    const float s = std::sin(turn), c = std::cos(turn);
    speed = c * next.forward + s * next.lateral;
    lateralSpeed = c * next.lateral - s * next.forward;
    yawRate = next.yaw;
    const bool settled = groundSpeed() < .001f && std::abs(yawRate) < .001f && drive == 0;
    if (settled)
        speed = lateralSpeed = yawRate = 0;
    if (indicator) {
        indicatorTurn -= turn * indicator;
        const bool straight = indicatorTurn > .55f && std::abs(steering) < .08f;
        if (straight)
            indicator = 0;
    }
}

float Driver::steerTowards(const Guidance& guide, float along) const {
    const bool noPath = guide.route.empty();
    if (noPath)
        return 0;
    // For steady curvature k, the rear axle slips by k v²/(2 Cr).
    // Aiming from the centre as if it were the rear axle cuts inside
    // narrow bends. Add twice the effective centre offset to the chord.
    const float v = std::max(0.f, speed);
    constexpr float lag = .1f;
    const float drift = physics::wheelbase - v * v / rearStiffness;
    const float look = clamp(1.25f + v * .34f, 2.4f, 12.f) + std::max(0.f, -.5f * drift);
    const float span = physics::wheelbase + .5f * v * v * (1.f / frontStiffness - 1.f / rearStiffness);
    const float reach = along + look + v * lag;
    const float blend = .4f * look;
    // The look-ahead may already be past a stop. A clamped target at the
    // bumper makes the direction flip as the car finishes braking.
    const auto ahead = [&](float at) {
        const bool finished = at > guide.route.length();
        if (finished)
            return guide.route.path.back() +
                   guide.direction(guide.route.length() - guide.along) * (at - guide.route.length());
        return guide.route.sample(at);
    };
    const auto centre = ahead(reach);
    const Point target = centre + ((ahead(reach - blend) - centre) + (ahead(reach + blend) - centre)) * .25f;
    const auto step = velocity() * lag + left(heading(car.yaw)) * (.5f * v * yawRate * lag * lag);
    const Point aim = target - car.p - step;
    const float bearing = angleDelta(car.yaw + yawRate * lag, yawOf(aim));
    const float wheel =
        std::atan2(2 * span * std::sin(bearing), std::max(physics::wheelbase, length(aim) + drift));
    const float lock = steeringLock(speed);
    constexpr float pilotSteerRate = .85f; // rad/s
    const float range = pilotSteerRate / (steerResponse * lock);
    return clamp(steering + clamp(wheel / lock - steering, -range, range), -1.f, 1.f);
}
} // namespace tokyo
