#include "EntranceBoards.hpp"
#include "City.hpp"
#include "Data.hpp"
#include "EntranceBoardRules.hpp"
#include <chrono>
#include <regex>

namespace tokyo::entrance {
using namespace rules::board;
namespace {
// How far off the City's centre a distance can be judged (m): every post in the sight of a board there
// stands. The 歩行者用信号 end first (StreetPlan::walkHeadReach, by the middle of their 横断歩道, half a
// wide street from the head); the surveyed 歩道 reach 497 m, the lamps 510. Why not try the distances
// beyond too, seen as they are from StreetBoard::range: with a part of the posts missing 汐留's 103-A
// stood 30 m back, and moved to its 22 m under the driver's eyes when the City was built round the car.
constexpr float widestHalf = 20;
constexpr float judgedReach = StreetPlan::walkHeadReach - SIGHT_BEFORE_M - widestHalf;
// Off the expressway: no deck of it, nor the way at grade up to a ramp's foot (roadClass.ts).
bool isStreet(const Road& road) {
    return road.chunk < 0 && !road.connector;
}
float letterOf(float limitKmh, int lanes) {
    const float speed = std::max(LETTER_LEAST_KMH, limitKmh);
    const float base = speed <= LOW_KMH   ? letter_upTo30
                       : speed < HIGH_KMH ? letter_from40to60
                                          : letter_atLeast70;
    const bool wide = float(lanes) >= wide_minLanes && speed < wide_belowSpeed;
    const double times = wide ? wide_times : 1;
    // A step the 命令 does not list would be a misread rule: the nearest smaller one.
    double step = 1;
    for (const double s : letterEnlargements)
        if (s <= times)
            step = s;
    return base * float(step);
}
// The symbol in the frame of 118の3 (roadNames.ts routeSymbol), empty for a ref that is none.
string symbolOf(const string& ref) {
    static const std::regex pattern(ROUTE_SYMBOL_PATTERN);
    const auto first = ref.find_first_not_of(" \t\r\n");
    if (first == string::npos)
        return {};
    const auto trimmed = ref.substr(first, ref.find_last_not_of(" \t\r\n") - first + 1);
    return std::regex_match(trimmed, pattern) ? trimmed : string();
}
// The street a ramp leaves from, driven the way `sign` that goes on or turns left into it.
struct Mouth {
    int edge = -1, sign = 1;
    Point p;
    float gap = STREET_REACH_M;
    // Whether the ramp goes the street's way rather than across it.
    bool aligned = false;
};
// Whether the line `way` is driven along starts at a dead end nearer behind `room` m of it than any 104
// stands, with no junction between: no traffic comes along it to read a board.
bool startsNear(const Graph& graph, Step way, float room) {
    const auto nearest = float(*std::ranges::min_element(advanceBefore));
    while (room < nearest) {
        const auto& legs = graph.nodes[size_t(graph.roads[size_t(way.edge)].endNode(-way.sign))].out;
        if (legs.size() < 2)
            return true;
        if (legs.size() > 2)
            return false;
        const auto leg = legs[0].edge == way.edge ? legs[1] : legs[0];
        way = {leg.edge, -leg.sign};
        room += graph.roads[size_t(way.edge)].length();
    }
    return false;
}
// The street at grade nearest the ramp's ground end, for a ramp heading `up`. Why not one that starts
// there: the bundled map draws the ramps of 芝公園入口 and 汐留入口 as streets of their own, and beside
// 汐留入口 a line of 38 m joined to nothing, all nearer than the street the ramp leaves.
Mouth streetAt(const Graph& graph, Point mouth, Point up) {
    Mouth best;
    graph.edges.visit(mouth, STREET_REACH_M, [&](int id) {
        const auto& road = graph.roads[size_t(id)];
        if (road.layer() != 0 || !isStreet(road))
            return;
        const auto q = nearest(mouth, road.a, road.b);
        const float gap = distance(q, mouth);
        if (gap >= best.gap)
            return;
        const auto along = road.direction();
        const bool aligned = std::abs(dot(along, up)) >= ALIGNED;
        // Across the street: the travel that turns left into the ramp. Why not the right turn too: it
        // crosses the oncoming lanes, and the board stands on the left kerb of the street it guides.
        const int sign = dot(aligned ? along : left(along), up) >= 0 ? 1 : -1;
        if (startsNear(graph, {id, sign}, distance(road.start(sign), q)))
            return;
        best = {id, sign, q, gap, aligned};
    });
    return best;
}
// Whether `at` stands before a board at `pole`, in the sight of the traffic heading `travel`.
bool hides(Point at, Point pole, Point travel) {
    const auto offset = pole - at;
    const float ahead = dot(offset, travel), across = std::abs(cross(offset, travel));
    return ahead > 0 && ahead < SIGHT_BEFORE_M && across < SIGHT_ACROSS_M;
}
// What a board is moved from behind: everything, all but the lamps and the 電柱, or nothing.
enum class Sight { Clear, NoPlate, Any };
// The foot of a board beside `p`: behind the surveyed kerb, or where there is none behind the edge of the
// carriageway, as far out as the GSI 幅員 and PLATEAU's 車道部 both end. Why not the 幅員 alone, as the
// Web: before 台場入口 the 車道部 reaches past it at every distance, and no board could stand. Why not in
// kerbFoot: the 108 are measured with it, and would move with the boards.
std::optional<KerbFoot> boardFoot(const City& city, const Road& road, Point p, Point out) {
    const auto foot = kerbFoot(city, road, p, out);
    if (!foot || foot->kerb)
        return foot;
    const float half = road.width * .5f;
    const auto edge = city.roadwayEdge(p, out, half);
    if (!edge)
        return {};
    const bool isWithin = *edge == half;
    if (isWithin)
        return foot;
    const auto pole = p + out * (*edge + rules::GUIDE_POLE_KERB);
    return KerbFoot{pole, footHeight(city, pole), rules::GUIDE_POLE_KERB, false};
}
// Whether the board hangs clear of the buildings and of whatever runs over the pavement, its posts'
// feet where one may stand. Why look before it stands: the Web stands it and hides it when it runs into
// a wall (guideSigns.ts); the next distance keeps the sign.
bool fits(const City& city, const Room& room, const StreetBoard& board) {
    const auto feet = board.feet();
    for (size_t i = 0; i < feet.size(); ++i)
        if (!room.foot(feet[i], board.top() - board.ground[i]))
            return false;
    for (int i = 0; i <= 8; ++i) {
        const auto q = board.across(board.middle() + (float(i) / 8 - .5f) * board.size.width);
        const bool walled = city.inBuilding(q, board.bottom()) || city.inBuilding(q, board.top()) ||
                            city.ceiling(q, .25f) < board.top();
        if (walled || !room.open(q))
            return false;
    }
    return true;
}
class Siting {
    const City& city;
    Room room;
    vector<StreetBoard> boards;

    void refuse(const BoardText& text, const char* reason, std::int64_t spentUs) const {
        log("entrance_board_unplaced",
            {{"run", text.run}, {"kind", text.number()}, {"reason", reason}, {"durationUs", spentUs}});
    }
    std::optional<StreetBoard> stand(const BoardText& text, const Match& spot, float before,
                                     Sight sight) const {
        const auto& road = city.graph.roads[size_t(spot.step.edge)];
        // A board of a bridge or a viaduct would need its own fitting on the parapet.
        const bool atGrade = road.layer() == 0 && !road.bridge && !road.elevation;
        if (!atGrade)
            return {};
        const auto travel = road.direction(spot.step.sign);
        const auto foot = boardFoot(city, road, spot.p, left(travel));
        if (!foot)
            return {};
        const bool crowded =
            std::ranges::any_of(room.standing, [&](Point at) { return distance(at, foot->p) < CLEAR_OF_M; });
        const auto hidden = [&](const vector<Point>& posts) {
            return std::ranges::any_of(posts, [&](Point at) { return hides(at, foot->p, travel); });
        };
        const bool behind =
            (sight != Sight::Any && hidden(room.standing)) || (sight == Sight::Clear && hidden(room.bare));
        if (crowded || behind)
            return {};
        StreetBoard board{.text = text,
                          .size = sizeOf(text),
                          .pole = foot->p,
                          .travel = travel,
                          .base = foot->base,
                          .before = before,
                          .setback = foot->setback,
                          .kerb = foot->kerb,
                          .sightClear = sight == Sight::Clear};
        const auto feet = board.feet();
        std::ranges::transform(feet, board.ground.begin(), [&](Point p) { return footHeight(city, p); });
        if (!fits(city, room, board))
            return {};
        return board;
    }
    // The first of `distances` with the drivers' sight clear; failing all, the first behind no more than a
    // lamp or a 電柱; failing that, the first clear of the posts themselves (a street lined with posts: a
    // plate may stand before the board). Why the lamps at all, which the Web does not look at: they
    // stand before its boards are planned here, and one across the names hides them from the lane.
    // False where a distance tried before any board stood lies past judgedReach: which one it stands at
    // is for the City built nearer to say, and nothing stands or is told until then.
    bool place(BoardText text, Step way, float along, std::span<const int> distances) {
        const auto began = std::chrono::steady_clock::now();
        const auto spent = [&] {
            return std::int64_t(std::chrono::duration_cast<std::chrono::microseconds>(
                                    std::chrono::steady_clock::now() - began)
                                    .count());
        };
        if (boards.size() == entrancePages) {
            refuse(text, "no_page", spent());
            return true;
        }
        const bool advance = text.kind == BoardText::Kind::Advance;
        bool reached = false;
        for (const auto sight : {Sight::Clear, Sight::NoPlate, Sight::Any})
            for (const int before : distances) {
                const auto spot = walkBack(city.graph, way, along, float(before));
                if (!spot)
                    continue;
                if (distance(spot->p, city.center) > judgedReach)
                    return false;
                reached = true;
                if (advance)
                    text.distance = before;
                auto board = stand(text, *spot, float(before), sight);
                if (!board)
                    continue;
                for (const auto foot : board->feet())
                    room.standing.push_back(foot);
                boards.push_back(std::move(*board));
                log("entrance_board_placed", {{"run", text.run},
                                              {"kind", text.number()},
                                              {"before", before},
                                              {"sightClear", sight == Sight::Clear},
                                              {"durationUs", spent()}});
                return true;
            }
        refuse(text, reached ? "no_site" : advance ? "street_turns_or_ends" : "street_ends", spent());
        return true;
    }

  public:
    Siting(const City& c, Room given) : city(c), room(std::move(given)) {}
    void plan(const DeckEntrance& entrance) {
        const auto mouth = project(entrance.lon, entrance.lat);
        // No distance of an entrance farther off is within judgedReach.
        const float farthest = judgedReach + STREET_REACH_M + float(*std::ranges::max_element(advanceBefore));
        if (distance(mouth, city.center) > farthest)
            return;
        BoardText text{.run = entrance.run,
                       .symbol = symbolOf(entrance.route),
                       .place = {entrance.name, entrance.nameEn},
                       .route = {entrance.routeName, entrance.routeNameEn}};
        const auto up = rampHeading(entrance);
        const auto hit = streetAt(city.graph, mouth, up);
        if (hit.edge < 0) {
            refuse(text, "no_street", 0);
            return;
        }
        const auto& street = city.graph.roads[size_t(hit.edge)];
        if (!street.lanes(hit.sign)) {
            refuse(text, "one_way", 0);
            return;
        }
        text.letter = letterOf(float(street.limit), street.lanes(hit.sign));
        const Step way{hit.edge, hit.sign};
        const float reached = distance(street.start(hit.sign), hit.p);
        // The 104 first. Why not in the Web's order, which lets no board keep off another: before 汐留 the
        // 103-A took the one distance a 104 can stand at, and the 予告 was lost.
        text.kind = BoardText::Kind::Advance;
        // The 103-A keeps off the 104, so it waits for it.
        if (!place(text, way, reached, advanceBefore))
            return;
        text.kind = BoardText::Kind::Direction;
        text.arrowDeg = hit.aligned ? 0 : arrowDeg(street.direction(hit.sign), up);
        place(text, way, reached, directionBefore);
    }
    vector<StreetBoard> take() { return std::move(boards); }
};
} // namespace

float StreetBoard::middle() const {
    return setback - KERB_CLEAR - size.width * .5f;
}
std::array<Point, 2> StreetBoard::feet() const {
    const float apart = WIDE_POST_SHARE * size.width;
    return {across(middle() + apart), across(middle() - apart)};
}
float StreetBoard::bottom() const {
    return base + ROADSIDE_BOTTOM;
}
int arrowDeg(Point travel, Point up) {
    const auto deg = float(std::atan2(dot(left(travel), up), dot(travel, up)) / rad);
    const float held = clamp(deg, -ARROW_MAX_DEG, ARROW_MAX_DEG);
    return int(std::floor(held / ARROW_STEP_DEG + .5f) * ARROW_STEP_DEG);
}
Point rampHeading(const DeckEntrance& entrance) {
    // Anticlockwise from east; z runs south.
    return {std::cos(entrance.heading), -std::sin(entrance.heading)};
}
std::optional<Match> walkBack(const Graph& graph, Step from, float room, float back) {
    auto step = from;
    float before = back;
    // Streets are counted from junction to junction, as the Web's segments: the graph cuts each into
    // pieces of some 18 m, and WALK_SEGMENTS of those would never reach a 予告.
    for (int street = 0; street < int(WALK_SEGMENTS);) {
        const auto& road = graph.roads[size_t(step.edge)];
        const auto travel = road.direction(step.sign);
        if (before <= room)
            return Match{step, road.start(step.sign) + travel * (room - before)};
        before -= room;
        const auto& legs = graph.nodes[size_t(road.endNode(-step.sign))].out;
        const bool isBend = legs.size() == 2;
        Step next;
        float best = STRAIGHT_ON;
        for (const auto leg : legs) {
            const auto& other = graph.roads[size_t(leg.edge)];
            const bool open = leg.edge != step.edge && isStreet(other) && other.lanes(-leg.sign) > 0;
            if (!open)
                continue;
            const float straight = dot(other.direction(-leg.sign), travel);
            // A bend of the same street is followed however sharp it is.
            const bool onward = isBend || straight >= best;
            if (!onward)
                continue;
            best = straight;
            next = {leg.edge, -leg.sign};
        }
        if (!next)
            return {};
        step = next;
        room = graph.roads[size_t(step.edge)].length();
        street += int(!isBend);
    }
    return {};
}
vector<StreetBoard> planStreetBoards(const City& city, Room room) {
    Siting site(city, std::move(room));
    for (const auto& entrance : city.decks.entrances)
        site.plan(entrance);
    return site.take();
}
} // namespace tokyo::entrance
