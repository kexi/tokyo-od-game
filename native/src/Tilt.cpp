#include "Tilt.hpp"
#include <algorithm>
#include <cmath>
#include <numbers>

namespace tokyo::tilt {
namespace {
constexpr double degrees = 180 / std::numbers::pi;
double dot(const Vec3& a, const Vec3& b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
Vec3 cross(const Vec3& a, const Vec3& b) {
    return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
double length(const Vec3& a) {
    return std::hypot(a[0], a[1], a[2]);
}
// a + b * k
Vec3 along(const Vec3& a, const Vec3& b, double k) {
    return {a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k};
}
Vec3 normalize(const Vec3& a) {
    const double n = length(a);
    return n > 1e-9 ? Vec3{a[0] / n, a[1] / n, a[2] / n} : Vec3{};
}
double wrap(double a) {
    return std::atan2(std::sin(a), std::cos(a));
}
} // namespace

double clampRange(double rangeDeg) {
    return std::clamp(rangeDeg, RANGE_DEG[0], RANGE_DEG[1]);
}

double gravityRoll(const Vec3& g, const Vec3& g0, const Vec3& axis) {
    // Both into the plane the wheel turns in; the world's gravity turns the other way in the pad's own
    // frame, hence g × g0 rather than g0 × g.
    const auto gp = along(g, axis, -dot(g, axis));
    const auto g0p = along(g0, axis, -dot(g0, axis));
    return std::atan2(dot(axis, cross(gp, g0p)), dot(gp, g0p));
}

Vec3 wheelAxis(const Vec3& g0) {
    const auto axis = normalize(cross(LATERAL, normalize(g0)));
    // Held on its side (the left-right axis vertical): no wheel to turn; the forward axis.
    const bool isDegenerate = length(axis) < MIN_AXIS;
    return isDegenerate ? Vec3{1, 0, 0} : axis;
}

double steer(double roll, double rangeDeg, bool invert) {
    const double deg = roll * degrees;
    const double share =
        std::max(0., std::abs(deg) - STEER_DEAD_DEG) / std::max(1., rangeDeg - STEER_DEAD_DEG);
    const double turn = std::copysign(std::min(1., share), -deg);
    return invert ? -turn : turn;
}

double Estimator::update(const Motion& motion, double dt) {
    const auto& [accel, gyro] = motion;
    const double step = std::clamp(dt, 0., MAX_STEP_S);
    const bool isCentring = wantsCentre || !centre;
    if (isCentring) {
        centre = normalize(accel);
        axis = wheelAxis(*centre);
        angle = 0;
        wantsCentre = false;
    }
    const auto rate = along(gyro, bias, -1);
    // Held still (no turn felt, gravity steady): the reading is the gyro's own bias; learn it.
    const bool isStill =
        length(rate) < STILL_RAD_S && lastAccel && length(along(accel, *lastAccel, -1)) < STEADY_G;
    if (isStill)
        bias = along(bias, along(gyro, bias, -1), step / BIAS_TAU_S);
    lastAccel = accel;
    const double predicted = angle + dot(rate, axis) * step;
    // Far from 1 g the hands are moving the pad (or it is falling) and gravity is not alone in the reading.
    const double trust = std::max(0., 1 - std::abs(length(accel) - 1) / TRUST_SPAN_G);
    const double towardsGravity = (1 - std::exp(-step / TAU_S)) * trust;
    const double measured = gravityRoll(accel, *centre, axis);
    angle = wrap(predicted + wrap(measured - predicted) * towardsGravity);
    return angle;
}

std::optional<Motion> Sieve::pass(const Motion& reading) {
    const bool isSeen = last && last->accel == reading.accel && last->gyro == reading.gyro;
    const bool isOff = reading.accel == Vec3{} && reading.gyro == Vec3{};
    if (isSeen || isOff)
        return std::nullopt;
    last = reading;
    return reading;
}

void Wheel::follow(const std::optional<Motion>& sample, double elapsed) {
    age += elapsed;
    if (!sample)
        return;
    const bool isWeightless = normalize(sample->accel) == Vec3{};
    if (isWeightless && estimator.awaitsCentre())
        return;
    estimator.update(*sample, age);
    age = 0;
}

void Wheel::drop() {
    estimator.calibrate();
    age = std::numeric_limits<double>::infinity();
}
} // namespace tokyo::tilt
