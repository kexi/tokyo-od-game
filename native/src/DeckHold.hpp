#pragma once
#include "ExpresswayRules.hpp"

namespace tokyo {
// A car the game put on an expressway deck standing (src/game/deckHold.ts): by 移動 to a spot (Warp) or
// put back there by R or a respawn (Replace). It is held still until the player drives off, and only a
// 移動's car, only while held, is excused from the expressway's 停止 check (第75条の8).
enum class DeckHold : unsigned char { None, Warp, Replace };
struct DeckHoldInput {
    float throttle = 0;
    // Whether the engine runs (E stops it).
    bool engineOn = true;
    bool inCar = true;
    // The autopilot has the pedals: it drives, so nothing is held for it.
    bool autoDriven = false;
};
// The hold after this tick's input (deckHold.ts stepDeckHold). Let go by the accelerator only, with the
// engine on. Why not the brake: at a standstill the brake is reverse (Vehicle.cpp longitudinal), so a
// brake that let it go would back the car along a main line. Why not the accelerator with the engine
// off: nothing drives the wheels. Why not any throttle above 0: an analogue trigger rests a little off 0.
constexpr DeckHold stepDeckHold(DeckHold hold, const DeckHoldInput& x) {
    if (hold == DeckHold::None)
        return hold;
    const bool isOutOfHands = !x.inCar || x.autoDriven;
    if (isOutOfHands)
        return DeckHold::None;
    const bool isDrivingOff = x.engineOn && x.throttle > rules::XW_PEDAL_RELEASE;
    return isDrivingOff ? DeckHold::None : hold;
}
// Whether the 停止 check excuses the car (deckHold.ts isStopExcused): a 移動's car while it is held. Why
// not a car put back by R: a player could stop on a main line, press R and stand there for good.
constexpr bool stopExcused(DeckHold hold) {
    return hold == DeckHold::Warp;
}
constexpr const char* holdName(DeckHold hold) {
    return hold == DeckHold::Warp ? "warp" : hold == DeckHold::Replace ? "replace" : nullptr;
}
} // namespace tokyo
