#pragma once
#include "City.hpp"
#include "LawRules.hpp"
#include "Traffic.hpp"
#include <optional>
#include <span>
#include <unordered_map>
#include <vector>

namespace tokyo {
// One look of the 追越し rule (src/rules/street/overtake.ts): the road under the car as checkRules locates
// it (none off the carriageway), the car's centre, the way its nose points and its height, the game's
// seconds and the moment the 規制 are read at.
struct OvertakeSample {
    Match road{};
    Point p, facing;
    float height = 0, seconds = 0;
    RuleClock at{};
    bool jumped = false;
};

struct OvertakeEvents {
    bool overtake = false, centreLine = false;
};

// 追越し違反 (JARTIC 53 追越し禁止, 第30条) and 通行区分違反 at a yellow centre line (はみ出し禁止,
// 第17条第4項): a pass of a moving vehicle going the car's way, judged the look the car draws level with it,
// after it was right behind it in its line within OVERTAKE.WINDOW_MS.
// - 追越し禁止 in force on the road: any such pass.
// - A two-way road's yellow centre line: only if part of the body was over the line during the pass,
//   settled once the car is back on its own half (or HELD_MS + SETTLE_AFTER_MS on), and not where the
//   右側通行 check has booked the same 第17条第4項 already.
class OvertakeLaw {
  public:
    // `others` are the traffic's cars: the bicycles of this build ride among the people (Traffic::people),
    // so the Web's 軽車両 are not among them.
    OvertakeEvents step(const Graph& graph, const OvertakeSample& sample,
                        std::span<const Traffic::Driver> others);
    // A jump forgets the sideways positions and the pass waiting to be settled (overtake.ts jump). The cars
    // seen are kept, as the Web keeps them.
    void jump() {
        offsets.clear();
        pending.reset();
    }
    // Traffic::reset numbers the cars afresh from 1: a record kept under an id would be read for another car.
    void forgetCars() { seen.clear(); }
    // The cars the car was right behind in their line within WINDOW_MS that are still ahead of it at the
    // last look: drawing level with one of them is a pass (Game::pilot keeps behind them where passing is
    // not allowed).
    vector<int> passable(float now) const;
    void reset() {
        jump();
        forgetCars();
    }

  private:
    struct Seen {
        // When the car was last right behind it (none: lowest), and how far ahead it was at the last look.
        float behindAt, along;
    };
    struct Offset {
        // The car's centre left of the centre line (m) in its direction of travel, at that moment.
        float at, left;
    };
    struct Pending {
        float since, at;
    };
    std::unordered_map<int, Seen> seen;
    // Every look of the last WINDOW_MS on a two-way road, running along it.
    std::vector<Offset> offsets;
    // A pass over a yellow line waiting until the car is back on its own half or long enough on.
    std::optional<Pending> pending;
    void judge(const Graph& graph, const OvertakeSample& sample, float since, OvertakeEvents& events);
    // Whether the pass waiting is settled at `now` as a はみ出し.
    bool settle(float now);
};
} // namespace tokyo
