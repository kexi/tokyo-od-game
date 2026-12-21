#pragma once
#include "Collision.hpp"
#include "LawRules.hpp"

namespace tokyo {
// judgeVehicleBlow (src/game/vehicleBlow.ts): whether a blow against a car, a wall or a post is the
// driver's accident. By the speed the car keeps after it, so a wall that stops the car dead books
// nothing; against a post, where a car always stops dead, by the speed going in as well. Kerbs, tunnel
// walls and parapets are part of the ground there and never count, nor do flowerpots.
inline bool isBlowAccident(Struck what, float afterKmh, float ownKmh) {
    const float blow = what == Struck::Post ? std::max(afterKmh, ownKmh) : afterKmh;
    const bool hard = what != Struck::Ground && blow > law::accidentKmh;
    // A car that stood was hit, whichever side it was hit from.
    const bool moving = ownKmh > law::standingKmh;
    return hard && moving;
}
// judgePedestrianBlow (src/game/pedestrianBlow.ts): the car moved by itself and the person was hurt,
// not nudged. Why not the closing speed: it holds the person's own walking.
inline bool isPersonAccident(float ownKmh, float victimKmh) {
    return ownKmh > law::standingKmh && victimKmh > law::hurtKmh;
}
} // namespace tokyo
