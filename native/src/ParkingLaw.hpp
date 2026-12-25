#pragma once
#include "City.hpp"
#include "LawRules.hpp"
#include <optional>

namespace tokyo {
// The street a car left at `car` stands on, seen from `layer` (Driver::layer): within PARKED_ROAD_M,
// whichever way the car faces, the road on the car's layer and nearest its height first (Graph::locate),
// decks included (parkingBan lets them off). Not as main.ts asks roadGraph.nearest: that takes the
// horizontally nearest of the ground-level streets alone, whatever their height.
Match parkedRoad(const Graph& graph, const Pose& car, int layer);
// Why a car at `m` may not stop there (main.ts noStoppingAt, 第44条): within NO_STOPPING_M of a junction's
// side edge, of a crosswalk, or on a street with the 駐停車禁止 規制 (符号 65) in force at `at`.
struct NoStopping {
    bool junction = false, crossing = false, posted = false;
};
NoStopping noStoppingAt(const City& city, const Match& m, RuleClock at);
// parkingPlace (src/main.ts): 駐停車禁止 (第44条: within NO_STOPPING_M of a junction's side edge or of a
// crosswalk, or a 規制 of 符号 65), 駐車禁止 (符号 115), or none where a car may be left or `m` is no
// carriageway of a street (a deck or a connector of the expressway is none; an underpass is one).
// Not the 5 m round a hydrant (第45条第1項第5号): this build has none. The 規制 are read at `at`.
std::optional<law::Kind> parkingBan(const City& city, const Match& m, RuleClock at);

// 駐車監視員 (src/game/parkingPatrol.ts), by their times alone. They pass a while after the car is left, walk
// up to it and stick the 確認標章 on at the end of their check. The pair seen in the street (Wardens.hpp)
// follows these times. Why not the times the figures, as on the Web: how far they have to walk there
// depends on what stands in their way, and what is booked would hang on what is drawn.
class ParkingPatrol {
  public:
    enum class Event { None, Ticketed, Aborted };
    enum class State { Idle, Approaching, Confirming, Leaving };
    State state() const { return at; }
    // Seconds until the state ends (while idle, until the pair sets out); none with no car to come for.
    std::optional<float> left(float now) const;
    static const char* name(State state);
    // Every tick; `abandoned`: the car stands on a street where it may not, with its driver away.
    Event step(bool abandoned, Point car, float now);
    // How long after a car is left at `car` the pair sets out. Why from the place, where the Web asks
    // Math.random: a replayed session must meet them at the same moment.
    static float delay(Point car);

  private:
    void leave(float now);
    State at = State::Idle;
    // When the state ends; while idle, when the pair sets out (none: no car to come for).
    std::optional<float> until;
};
} // namespace tokyo
