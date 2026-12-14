#pragma once
#include "Core.hpp"
#include "PhysicsRules.hpp"

namespace tokyo::physics {
inline constexpr float topSpeed = topSpeedKmh / 3.6f;

inline float stoppingSpeed(float room, float deceleration = 3.7f) {
    return std::sqrt(2 * deceleration * std::max(0.f, room));
}

inline float surfaceGrip(float rain) {
    return 1 - saturate(rain) * wetGripLoss;
}

inline float driveAcceleration(const Spec& spec, float mass, float speed, float grip) {
    const float v = std::max(0.f, speed);
    const float launch = spec.launchG * gravity * grip;
    const float power = spec.powerKw * 1000 * driveline / (mass * std::max(v, powerFrom));
    const float drag = .5f * airDensity * spec.cdA * v * v / mass;
    const float fade = saturate((topSpeed - v) / (topSpeed * powerFade));
    return std::max(0.f, std::min(launch, power) - drag) * fade;
}
} // namespace tokyo::physics
