#pragma once
#include "GuidePlan.hpp"

namespace tokyo {
struct Mesh;
struct Scene;
struct Materials;
struct DeckEntrance;
struct Graph;
struct Match;
struct Step;
} // namespace tokyo
// The 103-A 入口の方向 and the 104 入口の予告 on the street before each 都市高速 entrance
// (src/world/entranceBoards.ts): both on the left of the street, on two posts of their own, for the
// traffic that goes straight on or turns left into the ramp.
namespace tokyo::entrance {
struct BoardText {
    enum class Kind { Direction, Advance };
    Kind kind = Kind::Direction;
    string run;
    // The route symbol in the frame of 118の3, empty where the route has none.
    string symbol;
    // The entrance's own name and the route's; empty where the data has none.
    GuideName place, route;
    // 103-A: the arrow off straight on, + to the left.
    int arrowDeg = 0;
    // 104: metres to the entrance as printed.
    int distance = 0;
    // Height of the 日本字 (cm).
    float letter = 0;
    // The number of the sign: 「103-A」 or 「104」.
    const char* number() const { return kind == Kind::Direction ? "103-A" : "104"; }
};
// How large the board that carries `text` is (m), by the widths of its letters.
struct BoardSize {
    float width = 0, height = 0;
};
BoardSize sizeOf(const BoardText& text);
// The board's face, 512 px square, stretched to that size where it is drawn.
Bytes paintBoard(const BoardText& text);

struct StreetBoard {
    // Drawn this far (m).
    static constexpr int range = 510;
    BoardText text;
    BoardSize size;
    // Where the Web's posts are measured from: GUIDE_POLE_KERB behind the kerb.
    Point pole, travel;
    // The ground there, the metres back from the ramp's mouth, and from the kerb to `pole`.
    float base = 0, before = 0, setback = 0;
    bool kerb = false;
    // The ground under each of feet().
    std::array<float, 2> ground{};
    // No post, lamp or 電柱 stands before it in its drivers' sight.
    bool sightClear = false;
    // `x` m from `pole` toward the carriageway.
    Point across(float x) const { return pole - left(travel) * x; }
    // The board's middle in those metres: its edge KERB_CLEAR behind the kerb.
    float middle() const;
    Point center() const { return across(middle()); }
    std::array<Point, 2> feet() const;
    float bottom() const;
    float top() const { return bottom() + size.height; }
};
// The arrow of a 103-A for traffic heading `travel` into a ramp heading `up`.
int arrowDeg(Point travel, Point up);
// The way up the ramp from its ground end, by the heading of its record.
Point rampHeading(const DeckEntrance& entrance);
// The point `back` m against the way `from` is driven from `room` m along it: through the junctions
// behind, each time onto the street that goes on most straight. None when the street turns away or ends.
std::optional<Match> walkBack(const Graph& graph, Step from, float room, float back);
// What the street leaves a board.
struct Room {
    // Whether a post of `height` may stand at a foot.
    PoleCheck foot;
    // Whether the board's edge may pass over a point: no post stands there.
    std::function<bool(Point)> open;
    // The posts with plates or lights and the crossings, which a board keeps CLEAR_OF_M off and does not
    // hide behind.
    vector<Point> standing;
    // The lamps and the 電柱, which only stand before a board: it is moved from behind them where another
    // distance is free, but may stand near one.
    vector<Point> bare;
};
// The boards of the city's entrances, each with a log line.
vector<StreetBoard> planStreetBoards(const City& city, Room room);
// Stands `board` on its posts, its face on the layer `page`.
void mountBoard(Mesh& mesh, Scene& scene, const Materials& materials, const StreetBoard& board,
                uint32_t page);
} // namespace tokyo::entrance
