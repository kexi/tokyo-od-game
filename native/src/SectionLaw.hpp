#pragma once
#include "City.hpp"
#include "LawRules.hpp"
#include <optional>

namespace tokyo {
// One look of the section rules judged along a street (src/rules/street noCrossing.ts and horn.ts):
// the road under the car as checkRules locates it (none off the carriageway), the car's centre and
// nose, its speed along it (km/h, negative reversing), the game's seconds, when the horn last sounded
// and the moment the 規制 are read at.
struct SectionSample {
    Match road{};
    Point p, facing;
    float kmh = 0, seconds = 0;
    float hornAt = -1e9f;
    RuleClock at{};
    bool jumped = false;
};

// 指定横断等禁止違反 at a 車両横断禁止 (JARTIC 50, noCrossing.ts): a car that ran on the left half of a
// two-way street under the rule goes off its right edge away from a junction, within the window,
// without coming onto another street. The street is the b2 chain (Graph::chainOf), the Web's Segment.
class NoCrossingLaw {
  public:
    // Whether this look books one; Game::book keeps the cooldown.
    bool step(const Graph& graph, const SectionSample& sample);
    // A jump and a new survey (which numbers the chains afresh) forget the left half.
    void reset() { onLeft.reset(); }

  private:
    struct LeftHalf {
        int chain, way;
        float at;
    };
    std::optional<LeftHalf> onLeft;
};

// 警音器吹鳴義務違反 at a 警笛鳴らせ (JARTIC 77, horn.ts): each street under the sign entered without
// the horn sounding from just before the entry to the judged distance in. While the horn is the law's
// (on such a street, just after one, or near a junction where one starts) it is no 警音器使用制限違反.
class HornLaw {
  public:
    bool step(const Graph& graph, const SectionSample& sample);
    // The horn is the law's at `now` (horn.ts isRequired).
    bool isRequired(float now) const { return now <= requiredUntil; }
    // The chain of the 警笛鳴らせ street the car has entered and not left, judged or not: the autopilot
    // sounds the horn before it enters any other (Game::pilotHornAhead). Why judged ones too: once the
    // entry is judged 30 m in, the street ahead is still the one entered, and a tap there is no entry's.
    std::optional<int> enteredChain() const { return entry ? std::optional(entry->chain) : std::nullopt; }
    // A jump forgets the street entered (horn.ts jump).
    void reset() { entry.reset(); }
    // A new survey numbers the chains afresh: the street entered is found again by the next look on it.
    // Why not forget it, as a jump does: the entry would open again mid-street, and the horn sounded
    // before the first one would no longer count.
    void renumbered() { rebind = true; }

  private:
    struct Entry {
        int chain;
        float at, travelled;
        Point last;
        bool judged;
    };
    std::optional<Entry> entry;
    float requiredUntil = -1e9f;
    bool rebind = false;
    // Whether this look books one (judge), marking the entry judged.
    bool judge(const SectionSample& sample);
};

// A junction within the approach of `p` (an end of the chain of `edge`) starts a street on which
// `code` holds at `at` (horn.ts isNearHornPlace).
bool nearSectionStart(const Graph& graph, int edge, Point p, int code, RuleClock at, float reach);
} // namespace tokyo
