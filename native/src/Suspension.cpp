#include "Game.hpp"

namespace tokyo {
void Pose::rollWheels(float along, float across, float turn, bool handbrake) {
    // Both front wheels share a centre of rotation on the rear axle.
    // The inner wheel therefore steers more but covers less distance.
    const float curvature = std::tan(steer) / physics::wheelbase;
    for (size_t i = 0; i < wheels.size(); ++i) {
        auto& wheel = wheels[i];
        const auto [x, z] = Wheel::hubs[i];
        const bool front = z > 0;
        wheel.steer = front ? std::atan2(physics::wheelbase * curvature, 1 - x * curvature) : 0;
        const bool locked = handbrake && !front;
        if (locked)
            continue;
        const float travel =
            (along - turn * x) * std::cos(wheel.steer) + (across + turn * z) * std::sin(wheel.steer);
        wheel.spin = std::remainder(wheel.spin + travel / physics::wheelRadius, 2 * pi);
    }
}

namespace {
constexpr float maxGrade = .22f;
constexpr float travel = .16f;

// Implicit spring-damper step. Relative velocity in the damper keeps a
// steady climb from using up all the available suspension travel.
void spring(float& position, float& rate, float target, float baseRate, float omega, float dt) {
    const float damping = 2 * .82f * omega;
    const float stiffness = omega * omega;
    const float offset = target - position;
    const float force = stiffness * offset + damping * baseRate;
    rate = (rate + dt * force) / (1 + dt * (damping + dt * stiffness));
    position += dt * rate;
}

struct ContactPlane {
    std::array<float, 4> heights{};
    float mean = 0, grade = 0, bank = 0;
};

// At a junction the nearest centre line can belong to the *lower*
// crossing street. A wheel rests on the highest nearby strip that can
// support it. Limit its extension beyond the edge by the same grade as
// the suspension, and never bridge a gap between separate road levels.
float streetSupport(const City& city, Point p, float base, float centre) {
    float high = base;
    city.roadBeds.visit(p, 0, [&](int index) {
        const auto& road = city.graph.roads[index];
        const auto dir = road.direction();
        const auto delta = p - road.a;
        const float along = dot(dir, delta);
        const float lateral = std::abs(cross(dir, delta)) - road.width * .5f;
        const float gap = std::max({0.f, lateral, -along, along - road.length()});
        const bool near = gap * maxGrade <= Wheel::supportRange;
        if (!near)
            return;
        const float support = road.height(p);
        const bool sameLevel = std::abs(support - centre) <= Wheel::supportRange;
        if (sameLevel)
            high = std::max(high, support - maxGrade * gap);
    });
    return high;
}

float tyreHeight(const City& city, Point p, float centre, const Road* road) {
    const int layer = road ? road->layer() : 0;
    const float lift = road ? road->pavementLift() : Road::streetLift;
    const bool street = layer == 0 && (!road || !road->bridge);
    if (street) {
        const bool ribbon = road && distance(p, nearest(p, road->a, road->b)) <= road->width * .5f;
        const float surface = ribbon ? road->height(p) : city.surfaceHeight(p);
        const float base = streetSupport(city, p, surface, centre);
        return base + (city.onSidewalk(p) ? Kerbs::roadLift + city.kerbs.height(p) : lift);
    }

    // Only leave a bridge or cutting once the axle clears its end. A
    // wheel projecting off the deck must not reach down to the street.
    const bool onSpan = dot(p - road->a, road->b - road->a) >= 0 && dot(p - road->b, road->a - road->b) >= 0;
    const float sample = onSpan ? road->height(p) : city.roadHeight(p, centre, layer);
    const bool reachable = std::abs(sample - centre) <= Wheel::supportRange;
    return (reachable ? sample : centre) + lift;
}

// The route's own road where the car is on it. Why not the nearest road alone (City::supportingRoad): where
// a ramp leaves the street it runs down under, both lie under the car for some 60 m, and the autopilot was
// carried on along the one its route does not take (中央通り in 西新宿, into the end of the cutting).
const Road* intended(const City& city, const Driver& driver) {
    const bool isKnown = driver.routed >= 0 && size_t(driver.routed) < city.graph.roads.size();
    if (!isKnown)
        return nullptr;
    const auto& road = city.graph.roads[size_t(driver.routed)];
    const auto p = driver.car.p;
    constexpr float level = .4f;
    const bool isUnder = road.layer() < 0 && distance(p, nearest(p, road.a, road.b)) <= road.width * .5f &&
                         std::abs(road.height(p) - driver.car.height) <= level;
    return isUnder ? &road : nullptr;
}

ContactPlane supports(const City& city, Driver& driver) {
    const auto& car = driver.car;
    const Point forward = heading(car.yaw), side = left(forward);
    const auto* own = intended(city, driver);
    const auto* road = own ? own : city.supportingRoad(car.p, car.height, driver.layer);
    driver.layer = road ? road->layer() : 0;
    const float centre = road ? road->height(car.p) : city.surfaceHeight(car.p);

    ContactPlane plane;
    auto& h = plane.heights;
    for (size_t i = 0; i < h.size(); ++i) {
        const auto [x, z] = Wheel::hubs[i];
        const auto p = car.p + side * x + forward * z;
        h[i] = tyreHeight(city, p, centre, road);
        plane.mean += h[i] * .25f;
    }
    plane.grade = clamp(((h[0] - h[2]) + (h[1] - h[3])) / (2 * physics::wheelbase), -maxGrade, maxGrade);
    plane.bank = clamp(((h[1] - h[0]) + (h[3] - h[2])) / (4 * physics::halfTrack), -maxGrade, maxGrade);
    return plane;
}

void fitWheels(Pose& car, const ContactPlane& plane) {
    const auto tilt = car.tilt();
    const F3 up{-plane.bank, 1, -plane.grade};
    const float radius = physics::wheelRadius * simd_length(up);
    const float rate = simd_dot(up, xyz(tilt.columns[1]));
    for (size_t i = 0; i < car.wheels.size(); ++i) {
        const auto [x, z] = Wheel::hubs[i];
        const auto hub = transform(tilt, F3{x, Wheel::rest, z});
        // Project onto the strut, accounting for the horizontal shift of
        // the hub when braking or leaning. World Y alone misses steep hills.
        const float ground = plane.heights[i] - car.height;
        const float gap = ground + radius - physics::rideHeight - simd_dot(hub - F3{x, 0, z}, up);
        car.wheels[i].compression = clamp(gap / rate, -travel, travel);
    }
}
} // namespace

void Driver::refitWheels(const City& city) {
    // A contact can move the hubs away from their provisional support
    // points. Integrating the springs twice would also double the elapsed time.
    const auto plane = supports(city, *this);
    grade = plane.grade;
    bank = plane.bank;
    fitWheels(car, plane);
}

void Driver::updateBody(const City& city, float dt) {
    const auto plane = supports(city, *this);
    grade = plane.grade;
    bank = plane.bank;
    const float slopeCos = 1 / std::sqrt(1 + grade * grade);
    const float pitch = -std::atan(grade) - acceleration * .0036f;
    const float roll = std::atan(bank * slopeCos) + lateralAccel * .007f;
    const bool reset = dt <= 0 || std::abs(car.height - plane.mean) > Wheel::supportRange;
    if (reset) {
        car.height = plane.mean;
        car.pitch = pitch;
        car.roll = roll;
        verticalSpeed = pitchRate = rollRate = 0;
    } else {
        const float climb = speed * grade * slopeCos + lateralSpeed * bank;
        // Increase stiffness progressively near the bump stops. Clamping
        // the chassis directly to the road transmits every height discontinuity.
        const float load = saturate(std::abs(car.height - plane.mean) * 8);
        spring(car.height, verticalSpeed, plane.mean, climb, 14 + 9 * load, dt);
        spring(car.pitch, pitchRate, pitch, 0, 17, dt);
        spring(car.roll, rollRate, roll, 0, 14, dt);
    }
    fitWheels(car, plane);
}
} // namespace tokyo
