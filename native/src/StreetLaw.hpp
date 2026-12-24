#pragma once
#include "City.hpp"
#include "LawRules.hpp"
#include <optional>

namespace tokyo {
// heldSince / hasHeldOver (src/game/lawTimers.ts): when a condition began, kept while it holds and
// dropped once it stops; it has held once more than `seconds` have passed since. Why not add the
// frame's dt and test >= (as checkRules did): the first frame then already counted one dt, and the
// thresholds were padded (1.55 s for 1.5 s) to make up for it.
class HeldTimer {
  public:
    bool held(bool isOn, float now, float seconds);
    void reset() { since.reset(); }
    // How long the condition has held at `now`; 0 while it does not.
    float heldFor(float now) const { return since ? now - *since : 0.f; }

  private:
    std::optional<float> since;
};

// One look of the street rules that book once their condition has held (src/rules/street: speed,
// oneway, closedRoad, keepLeft, slow): the road under the car's centre as checkRules locates it.
struct StreetSample {
    // Along the car's forward axis (vehicle.ts speedKmh: negative when reversing), game seconds.
    float kmh = 0, now = 0;
    int limit = 0;
    // forward · the direction of the located step. On a one-way road the step runs the permitted
    // way (Graph::locate), so this is the Web build's `align * oneway`; on a two-way road the step
    // is the side being driven, so it is |align|.
    float alignment = 0;
    // Sideways from the centre line, + left of the step's direction (the Web build's lateral × sign).
    float side = 0;
    // The street's surveyed width (the Web build's line.width), not the carriageway widened to fit
    // its lanes.
    float lineWidth = 0;
    bool oneWay = false, twoWay = false, closed = false, slow = false;
    // Within a junction's reach: the car within its radius + 3 m of the node, or the found road's
    // own end that near. Why the native checks of 逆走, 通行止め and 右側通行 leave it out and the Web
    // build's do not: this build cuts the streets at a junction into short roads, and the one
    // located there while crossing or turning is often a crossing or neighbouring street, run
    // across, against or beside. The junction itself is no part of a closed street either.
    bool nearJunction = false;
};
// `p` is the car's centre, where the junctions' reach is measured; the 規制 are read at `at`.
StreetSample streetSample(const Graph& graph, const Match& m, Point p, Point facing, float kmh, float now,
                          RuleClock at);

struct StreetEvents {
    bool speed = false, noEntry = false, closedRoad = false, keepLeft = false, slow = false;
};
// How long each of the five conditions has held so far, in seconds.
struct StreetHolds {
    float speed = 0, noEntry = 0, closedRoad = 0, keepLeft = 0, slow = 0;
};

// The five rules' timers. Each reports every look while its condition has held past its time, as
// the Web rules do; Game::book keeps one per cooldown.
class StreetLaw {
  public:
    StreetEvents step(const StreetSample& sample);
    void reset();
    // Why not read the conditions again outside (a check of how near the autopilot comes to a
    // booking): that would be a second copy of the rules.
    StreetHolds holds(float now) const;

  private:
    HeldTimer over, against, closed, right, fast;
};
} // namespace tokyo
