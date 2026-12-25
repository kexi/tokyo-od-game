#include "Wardens.hpp"
#include "LawRules.hpp"
#include "PursuitRules.hpp"
#include "SignalLaw.hpp"
#include <algorithm>
#include <chrono>
#include <limits>
#include <queue>

namespace tokyo {
namespace {
using namespace pursuit::rules;
// The numbers below without a name in the TS are the Mac's own: the Web walks the pair straight along the
// street's direction at the car, through whatever stands there.
//
// How far apart the places of the way are along the street and across it, and how much nearer to and farther
// from the carriageway's edge than KERB_OUT_M they may go round something.
constexpr float alongM = .5f, acrossM = .25f, insideM = .1f, outsideM = 4;
// Clear of walls and 電柱 by this (Game::walkClear's walker), of the car's body, and of the middle of a post
// (a sign's, a lamp's, a signal's) and of a tree's trunk, which are no walls: people walk through them
// otherwise.
constexpr float bodyM = .29f, carGapM = .35f, postM = .35f, treeM = .45f;
// How far along the car the place to stand is looked for.
constexpr float standReachM = 5;
// The step up or down a person takes, and the longest gap between two places (the outside of a bend).
constexpr float stepUpM = .35f, gapM = 4;
// The widest carriageway they cross, a side street's. Why not every one, as the Web's line does: the pair
// would walk 30 m down the middle of a crossroads, on any light.
constexpr float crossM = 12;
// The second is as far from the first as the Web's stands (PAIR.asideM east and south), behind it on the way
// up. Why not where the Web's is: east and south of the first lies in the lane or in a wall, as the street
// runs.
const float apartM = WARDEN_asideM * std::numbers::sqrt2_v<float>;
// How far they walk: to the car (law::patrolFromM less ARRIVED_M in the patrol's time) and off again.
constexpr float leaveM = law::patrolLeaveM - law::patrolGoneM;
// The way they need on the side they come from, and past the car.
const float cameNeedsM = law::patrolFromM - law::patrolArrivedM + apartM, onNeedsM = leaveM + apartM;

// The street's axis by the metre from the car, with the way out to the car's side of it and where the
// carriageway ends there.
struct Axis {
    Point p, out;
    float half = 0;
};
// How the way goes on at a junction: straight over it, or round the corner on the walkers' own side, which
// crosses no carriageway.
enum class Onward { Straight, Round };
// The street the way goes on along at the end of `step`; `side` +1 where they walk left of that way.
Step nextOf(const Graph& graph, Step step, float side, Onward onwardBy) {
    if (const Step same = onward(graph, step))
        return same;
    const auto& road = graph.roads[size_t(step.edge)];
    const Point way = road.direction(step.sign);
    // Straight on within 35 degrees; round, whichever leg turns the most to their side.
    constexpr float straight = .82f, back = 2.97f;
    Step best;
    float most = onwardBy == Onward::Straight ? straight : -back;
    for (const auto& leg : graph.nodes[size_t(road.endNode(step.sign))].out) {
        if (leg.edge == step.edge)
            continue;
        const Point on = graph.roads[size_t(leg.edge)].direction(leg.sign);
        const float turn = side * std::atan2(dot(on, left(way)), dot(on, way));
        const float score = onwardBy == Onward::Straight ? dot(on, way) : turn;
        const bool goes = score > most && turn < back;
        if (!goes)
            continue;
        most = score;
        best = leg;
    }
    return best;
}
// Where two streets' kerb lines meet, `near` and `far` metres out of them, the one turning `turn` rad to the
// walkers' side into the other: how far past the first's end, and from where along the second.
struct Corner {
    float past = 0, from = 0;
};
Corner cornerOf(float near, float far, float turn) {
    // Below this the lines all but run on, and where they are not as far out would meet a long way off.
    constexpr float least = .35f;
    if (std::abs(turn) < least)
        return {};
    return {(near * std::cos(turn) - far) / std::sin(turn), (near - far * std::cos(turn)) / std::sin(turn)};
}
// The axis from `along` metres into `step`, `metres` on; `side` +1 where the car is left of that way.
vector<Axis> axisFrom(const Graph& graph, Step step, float along, float side, float metres, Onward onwardBy) {
    vector<Axis> out;
    const auto count = size_t(metres / alongM) + 1;
    // Round a block of short pieces the corners could take back all they give.
    constexpr int pieces = 400;
    for (int k = 0; k < pieces && out.size() < count; ++k) {
        const auto& road = graph.roads[size_t(step.edge)];
        const Point way = road.direction(step.sign);
        const Step next = nextOf(graph, step, side, onwardBy);
        const bool goesOn = next && graph.roads[size_t(next.edge)].layer() == 0;
        Corner corner;
        if (goesOn) {
            const auto& into = graph.roads[size_t(next.edge)];
            const Point on = into.direction(next.sign);
            const float turn = side * std::atan2(dot(on, left(way)), dot(on, way));
            corner = cornerOf(road.width * .5f + KERB_OUT_M, into.width * .5f + KERB_OUT_M, turn);
        }
        const float end = road.length() + corner.past;
        for (; along <= end && out.size() < count; along += alongM)
            out.push_back({road.start(step.sign) + way * along, left(way) * side, road.width * .5f});
        if (!goesOn)
            return out;
        // Inside a bend the kerb lines meet before the street's end, on a piece already passed if this is
        // short.
        const int over = int(std::ceil((along - alongM - end) / alongM));
        const bool backAtCar = over >= int(out.size());
        if (backAtCar)
            return out;
        if (over > 0)
            out.resize(out.size() - size_t(over));
        along = corner.from;
        step = next;
    }
    return out;
}

// The places a person may stand at along the axis, looked at as the search comes to them.
class Kerbway {
  public:
    // The search below keeps a reference to it over the ticks it takes.
    Kerbway(const Kerbway&) = delete;
    Kerbway& operator=(const Kerbway&) = delete;
    struct Cell {
        Point p;
        float height = 0;
        // Its cost on the way; none where nobody can stand.
        std::optional<float> cost;
        bool looked = false, inLanes = false;
    };
    Kerbway(const City& c, const Pose& parked, vector<Axis> line)
        : city(c), car(parked), axis(std::move(line)) {
        float widest = 0, farthest = 0;
        for (const auto& at : axis) {
            widest = std::max(widest, at.half);
            farthest = std::max(farthest, distance(at.p, car.p));
        }
        lanes = int((widest + outsideM) / acrossM) + 1;
        cells.resize(axis.size() * size_t(lanes));
        for (const auto& tree : city.trees)
            if (tree.kind && distance(tree.p, car.p) < farthest + widest + outsideM + treeM)
                trunks.push_back(tree.p);
    }
    int length() const { return int(axis.size()); }
    int width() const { return lanes; }
    int looked = 0;
    const Cell& cell(int i, int j) {
        auto& found = cells[size_t(i) * size_t(lanes) + size_t(j)];
        if (!found.looked)
            look(found, axis[size_t(i)], float(j) * acrossM);
        return found;
    }
    // Whether a person at `cell` stands on the car's side of whatever walls the street in: a building's
    // front, or the step of a retaining wall.
    bool byTheRoad(int i, const Cell& cell) const {
        const auto& at = axis[size_t(i)];
        // From a little way into the lane: some fronts stand on the carriageway's drawn edge.
        const Point edge = at.p + at.out * (at.half - .5f);
        constexpr float curbM = .65f;
        bool open = std::abs(cell.height - car.height) < curbM;
        city.obstacles.visit(mix(edge, cell.p, .5f), distance(edge, cell.p) * .5f, [&](int id) {
            const auto& wall = city.walls[size_t(id)];
            const bool inTheWay =
                wall.what == Struck::Building && wall.bottom < cell.height + 1.5f && wall.top > cell.height;
            if (!inTheWay)
                return;
            const Point way = cell.p - edge, along = wall.b - wall.a;
            const bool acrossWall = cross(way, wall.a - edge) * cross(way, wall.b - edge) < 0;
            const bool acrossWay = cross(along, edge - wall.a) * cross(along, cell.p - wall.a) < 0;
            open = open && !(acrossWall && acrossWay);
        });
        return open;
    }
    // Whether a person gets from `a` to `b`, on places apart enough for something to stand between.
    bool passes(const Cell& a, const Cell& b) {
        const float gap = distance(a.p, b.p);
        const bool steps = std::abs(a.height - b.height) <= stepUpM && gap <= gapM;
        if (!steps)
            return false;
        const int parts = int(gap / alongM);
        for (int k = 1; k < parts; ++k)
            if (!clear(mix(a.p, b.p, float(k) / float(parts)), mix(a.height, b.height, .5f)))
                return false;
        return true;
    }

  private:
    const City& city;
    const Pose car;
    vector<Axis> axis;
    vector<Cell> cells;
    vector<Point> trunks;
    int lanes = 0;
    bool clear(Point p, float height) const {
        const Point d = p - car.p, way = heading(car.yaw);
        const float past = std::max(0.f, std::abs(dot(d, way)) - playerBody.halfLength);
        const float beside = std::max(0.f, std::abs(cross(d, way)) - playerBody.halfWidth);
        const bool atCar = std::hypot(past, beside) < carGapM;
        const bool atTree =
            std::ranges::any_of(trunks, [&](Point trunk) { return distance(trunk, p) < treeM; });
        bool atPost = false;
        city.street.feet.visit(p, postM, [&](int id) {
            const auto& post = city.street.posts[size_t(id)];
            atPost =
                atPost || (distance(post.p, p) < postM && post.foot < height + 1.8f && post.top > height);
        });
        return !atCar && !atTree && !atPost && !city.nearCut(p, bodyM) && !city.blocked(p, height, bodyM) &&
               !city.inBuilding(p, height);
    }
    void look(Cell& cell, const Axis& at, float across) {
        ++looked;
        cell.looked = true;
        const float out = across - at.half;
        const bool offered = out >= -insideM && out <= outsideM;
        if (!offered)
            return;
        cell.p = at.p + at.out * across;
        cell.height = city.footHeight(cell.p);
        if (!clear(cell.p, cell.height))
            return;
        const auto surface = city.surfaceAt(cell.p);
        const bool roadway = surface == Feature::Carriageway || surface == Feature::Junction;
        cell.inLanes = city.roadGap(cell.p) <= 0 || roadway;
        // As near KERB_OUT_M as can be, and out of the lanes wherever there is another way.
        cell.cost = std::abs(out - KERB_OUT_M) * .25f + (cell.inLanes ? 1.f : 0.f);
    }
};

// The places from (`i`, `j`) on along the axis (`way` ±1), as far as they go, the cheapest way.
class Walk {
  public:
    Walk(Kerbway& on, int i, int j, int towards)
        : kerbway(on), start(i), way(towards), width(on.width()), count(way > 0 ? on.length() - i : i + 1),
          best(size_t(count) * size_t(width), 1e9f), from(best.size(), -1), lane(j) {
        open.push({0, 0, j});
        best[slot(0, j)] = 0;
    }
    // Goes on from place to place, `places` of them at most and taken off it; true once at its end.
    bool search(int& places);
    // The way found, once at its end.
    vector<Kerbway::Cell> found();

  private:
    struct Node {
        float cost;
        int i, j;
        // The cheapest first; of two as cheap the farther, so a clear pavement is walked straight along.
        bool operator<(const Node& b) const {
            return cost != b.cost ? cost > b.cost : (i != b.i ? i < b.i : j < b.j);
        }
    };
    size_t slot(int step, int at) const { return size_t(step) * size_t(width) + size_t(at); }
    Kerbway& kerbway;
    int start, way, width, count;
    vector<float> best;
    vector<int> from;
    std::priority_queue<Node> open;
    int farthest = 0, lane;
};
bool Walk::search(int& places) {
    for (; !open.empty() && places > 0; --places) {
        const auto node = open.top();
        open.pop();
        if (node.cost > best[slot(node.i, node.j)])
            continue;
        if (node.i > farthest) {
            farthest = node.i;
            lane = node.j;
        }
        if (node.i == count - 1) {
            open = {};
            break;
        }
        const auto& here = kerbway.cell(start + way * node.i, node.j);
        for (const int side : {0, -1, 1}) {
            const int next = node.j + side;
            if (next < 0 || next >= width)
                continue;
            const auto& there = kerbway.cell(start + way * (node.i + 1), next);
            if (!there.cost)
                continue;
            const float cost = node.cost + *there.cost + (side ? .15f : 0.f);
            auto& known = best[slot(node.i + 1, next)];
            const bool better = cost < known && kerbway.passes(here, there);
            if (!better)
                continue;
            known = cost;
            from[slot(node.i + 1, next)] = node.j;
            open.push({cost, node.i + 1, next});
        }
    }
    return open.empty();
}
vector<Kerbway::Cell> Walk::found() {
    vector<Kerbway::Cell> out(size_t(farthest) + 1);
    for (int step = farthest; step >= 0; --step) {
        out[size_t(step)] = kerbway.cell(start + way * step, lane);
        lane = from[slot(step, lane)];
    }
    // The inside of a bend, where the places run past the corner and back: cut across where they meet.
    constexpr size_t loopPlaces = 24;
    for (size_t k = 0; k + 2 < out.size(); ++k)
        for (size_t m = std::min(out.size() - 1, k + loopPlaces); m > k + 1; --m)
            if (distance(out[k].p, out[m].p) < alongM) {
                out.erase(out.begin() + ptrdiff_t(k) + 1, out.begin() + ptrdiff_t(m));
                break;
            }
    // Over a side street and no farther, and not left standing in one.
    float crossing = 0;
    size_t kerb = 0;
    for (size_t k = 1; k < out.size(); ++k) {
        crossing = out[k].inLanes ? crossing + distance(out[k - 1].p, out[k].p) : 0;
        if (crossing > crossM)
            break;
        if (!out[k].inLanes)
            kerb = k;
    }
    out.resize(kerb + 1);
    return out;
}
float lengthOf(const vector<Kerbway::Cell>& cells) {
    float metres = 0;
    for (size_t i = 1; i < cells.size(); ++i)
        metres += distance(cells[i - 1].p, cells[i].p);
    return metres;
}
// Whether the second, apartM back along `cells` from the stand, is off the lanes there too: beside a corner
// the way back may already be over the side street, where they would stand through the whole check.
bool secondStands(const vector<Kerbway::Cell>& cells) {
    float metres = 0;
    for (size_t i = 1; i < cells.size() && metres < apartM; ++i) {
        metres += distance(cells[i - 1].p, cells[i].p);
        if (cells[i].inLanes)
            return false;
    }
    return true;
}
} // namespace

// The way as it is worked out, part by part: beside the car, both ways from there, both round the corners
// where those are short, and the pair put on it.
struct Wardens::Laying::Work {
    enum class Part { Stand, Straight, Corners, Done };
    Work(const City& c, const Pose& parked, int on) : city(c), car(parked), layer(on) {}
    const City& city;
    const Pose car;
    const int layer;
    Part part = Part::Stand;
    Match m;
    float side = 1;
    // The place to stand, and the car's on the axis.
    int standI = 0, standJ = 0, middle = 0;
    // Kept where they are: the walks go over them.
    std::optional<Kerbway> kerbway, corners;
    std::array<std::optional<Walk>, 2> walks;
    std::array<vector<Kerbway::Cell>, 2> ways;
    std::optional<Wardens> pair;
    Laid laid;

    std::pair<vector<Axis>, int> lineOf(Onward onwardBy) const;
    // Each does its part and says what comes after it.
    Part stand();
    Part straight();
    Part round();
    Part done();
    // Both walks on by `places` at most; true once both are at their ends.
    bool walk(int& places) {
        return std::ranges::all_of(walks, [&](auto& one) { return !one || one->search(places); });
    }
    void begin(Kerbway& on, int i) {
        for (const size_t k : {0u, 1u})
            walks[k].emplace(on, i, standJ, k ? 1 : -1);
    }
};

std::pair<vector<Axis>, int> Wardens::Laying::Work::lineOf(Onward onwardBy) const {
    const auto& graph = city.graph;
    const float reach = std::max(cameNeedsM, onNeedsM) + standReachM;
    const auto& road = graph.roads[size_t(m.step.edge)];
    // From the far end behind the car to the one ahead of it.
    const Step back{m.step.edge, -m.step.sign};
    auto axis = axisFrom(graph, back, road.length() - m.along, -side, reach, onwardBy);
    std::ranges::reverse(axis);
    const int here = int(axis.size()) - 1;
    const auto on = axisFrom(graph, m.step, m.along, side, reach, onwardBy);
    if (!on.empty())
        axis.insert(axis.end(), on.begin() + 1, on.end());
    return {std::move(axis), here};
}

Wardens::Laying::Work::Part Wardens::Laying::Work::stand() {
    m = parkedRoad(city.graph, car, layer);
    const bool onGround = m && city.graph.roads[size_t(m.step.edge)].layer() == 0;
    if (!onGround)
        return Part::Done;
    side = m.side < 0 ? -1.f : 1.f;
    auto [axis, here] = lineOf(Onward::Straight);
    middle = here;
    if (middle < 0)
        return Part::Done;
    const float half = axis[size_t(middle)].half;
    kerbway.emplace(city, car, std::move(axis));

    // The place to stand: beside the car KERB_OUT_M off the carriageway, else the nearest to there.
    float least = 1e9f;
    const int along = int(standReachM / alongM);
    for (int d = 0; d <= along; ++d)
        for (const int i : {middle + d, middle - d}) {
            const bool nearer = float(d) * alongM < least;
            if (i < 0 || i >= kerbway->length() || !nearer)
                continue;
            for (int j = std::max(0, int((half - insideM) / acrossM)); j < kerbway->width(); ++j) {
                const float off = std::abs(float(j) * acrossM - half - KERB_OUT_M);
                const float cost = float(d) * alongM + off;
                if (cost >= least)
                    continue;
                const auto& cell = kerbway->cell(i, j);
                const bool stands = cell.cost && !cell.inLanes && kerbway->byTheRoad(i, cell);
                if (stands) {
                    standI = i;
                    standJ = j;
                    least = cost;
                }
            }
        }
    laid.cells = kerbway->looked;
    if (least > 1e8f)
        return Part::Done;
    begin(*kerbway, standI);
    return Part::Straight;
}

Wardens::Laying::Work::Part Wardens::Laying::Work::straight() {
    ways = {walks[0]->found(), walks[1]->found()};
    walks[0].reset();
    walks[1].reset();
    // Where the way straight on ends short, at an avenue say, they come and go round its corner. Why not
    // round every corner: over a side street the Web's walk straight on, and so does anyone.
    const bool isShort = std::min(lengthOf(ways[0]), lengthOf(ways[1])) < std::min(cameNeedsM, onNeedsM) ||
                         std::max(lengthOf(ways[0]), lengthOf(ways[1])) < cameNeedsM;
    if (!isShort)
        return done();
    auto [axis, here] = lineOf(Onward::Round);
    corners.emplace(city, car, std::move(axis));
    const int i = here + standI - middle;
    const bool sameStand = i >= 0 && i < corners->length() && standJ < corners->width() &&
                           corners->cell(i, standJ).cost &&
                           distance(corners->cell(i, standJ).p, ways[0].front().p) < .01f;
    if (!sameStand)
        return done();
    begin(*corners, i);
    return Part::Corners;
}

Wardens::Laying::Work::Part Wardens::Laying::Work::round() {
    for (const size_t k : {0u, 1u}) {
        auto other = walks[k]->found();
        if (lengthOf(other) > lengthOf(ways[k]))
            ways[k] = std::move(other);
    }
    return done();
}

Wardens::Laying::Work::Part Wardens::Laying::Work::done() {
    laid.cells = kerbway->looked + (corners ? corners->looked : 0);
    // From either end by the place's draw (Math.random on the Web), but from the one with the longer way
    // where the one drawn is short: they come into sight at its beginning.
    size_t came = random01(hash32(seedAt(car.p) + 1)) < .5f ? 0 : 1;
    const float drawn = lengthOf(ways[came]);
    const bool otherIsLonger = drawn < cameNeedsM && lengthOf(ways[1 - came]) > drawn;
    if (otherIsLonger)
        came = 1 - came;
    if (!secondStands(ways[came]))
        came = 1 - came;
    // On an island no wider than the two there is no place for the pair.
    if (!secondStands(ways[came]))
        return Part::Done;
    Wardens put;
    put.car = car.p;
    float u = 0;
    for (size_t k = 1; k < ways[came].size(); ++k) {
        u -= distance(ways[came][k - 1].p, ways[came][k].p);
        put.way.push_back({ways[came][k].p, ways[came][k].height, u});
    }
    laid.cameM = -u;
    std::ranges::reverse(put.way);
    u = 0;
    const auto& past = ways[1 - came];
    put.way.push_back({past.front().p, past.front().height, 0});
    for (size_t k = 1; k < past.size(); ++k) {
        u += distance(past[k - 1].p, past[k].p);
        put.way.push_back({past[k].p, past[k].height, u});
    }
    laid.onM = u;
    put.u = -(law::patrolFromM - law::patrolArrivedM);
    pair = std::move(put);
    return Part::Done;
}

Wardens::Laying::Laying(const City& city, const Pose& car, int layer)
    : work(std::make_unique<Work>(city, car, layer)) {
}
Wardens::Laying::~Laying() = default;

bool Wardens::Laying::isDone() const {
    return work->part == Work::Part::Done;
}

bool Wardens::Laying::isFor(const Pose& car, int layer) const {
    const auto& laid = work->car;
    return laid.p.x == car.p.x && laid.p.z == car.p.z && laid.yaw == car.yaw && laid.height == car.height &&
           work->layer == layer;
}

void Wardens::Laying::go(int places) {
    using Part = Work::Part;
    if (isDone())
        return;
    const auto began = std::chrono::steady_clock::now();
    auto& laid = work->laid;
    // Beside the car in one go; from there `places` at a time.
    if (work->part == Part::Stand)
        work->part = work->stand();
    else if (work->walk(places))
        work->part = work->part == Part::Straight ? work->straight() : work->round();
    const auto spentUs =
        std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
            .count();
    ++laid.goes;
    laid.durationUs += spentUs;
    laid.longestUs = std::max(laid.longestUs, spentUs);
}

std::optional<Wardens> Wardens::Laying::finish(Laid& laid) {
    constexpr int whole = std::numeric_limits<int>::max();
    while (!isDone())
        go(whole);
    laid = work->laid;
    return std::move(work->pair);
}

std::optional<Wardens> Wardens::lay(const City& city, const Pose& car, int layer, Laid& laid) {
    return Laying(city, car, layer).finish(laid);
}

float Wardens::apart() {
    return apartM;
}

Wardens::Place Wardens::at(float where) const {
    const auto next = std::ranges::lower_bound(way, where, {}, &Place::u);
    if (next == way.begin())
        return way.front();
    if (next == way.end())
        return way.back();
    const auto& a = *(next - 1);
    const float k = next->u > a.u ? (where - a.u) / (next->u - a.u) : 1.f;
    return {mix(a.p, next->p, k), mix(a.height, next->height, k), where};
}

void Wardens::follow(const ParkingPatrol& patrol, float now) {
    using State = ParkingPatrol::State;
    const float metresLeft = patrol.left(now).value_or(0) * law::patrolWalkMps;
    state = patrol.state();
    if (state == State::Approaching) {
        u = -metresLeft;
        walked = law::patrolFromM - law::patrolArrivedM - metresLeft;
        return;
    }
    if (state == State::Confirming) {
        u = 0;
        checked = law::patrolStickerS - patrol.left(now).value_or(0);
        return;
    }
    walked = leaveM - metresLeft;
    if (!leftFrom) {
        leftFrom = u;
        // On along the way they were going, as someone who has done their round does; back where there is
        // more of it. The Web's leave the way the street was drawn, whichever way they came.
        const float on = way.back().u - u, back = u - apartM - way.front().u;
        course = on >= leaveM || on >= back ? 1.f : -1.f;
    }
    u = *leftFrom + course * walked;
}

std::array<std::optional<Wardens::Figure>, 2> Wardens::figures() const {
    std::array<std::optional<Figure>, 2> out;
    const bool standing = state == ParkingPatrol::State::Confirming;
    if (state == ParkingPatrol::State::Idle)
        return out;
    for (const size_t k : {0u, 1u}) {
        const float where = u - float(k) * apartM;
        const bool inSight = where >= way.front().u && where <= way.back().u;
        if (!inSight)
            continue;
        const auto place = at(where);
        Figure figure{.p = place.p, .height = place.height};
        if (standing) {
            figure.yaw = yawOf(car - place.p);
            out[k] = figure;
            continue;
        }
        // Along the way a pace long, so a step aside turns them no more than a person turns.
        constexpr float paceM = .5f;
        const Point toward = (at(where + paceM).p - at(where - paceM).p) * course;
        figure.yaw = yawOf(length(toward) > .01f ? toward : car - place.p);
        figure.phase = walked * walkPhasePerMetre + float(k) * WARDEN_stepsAhead;
        out[k] = figure;
    }
    return out;
}

std::optional<F3> Wardens::flash() const {
    if (state != ParkingPatrol::State::Confirming)
        return std::nullopt;
    for (const float shot : PHOTO_TIMES) {
        const float since = checked - shot;
        const float light = WARDEN_FLASH_intensity - since * WARDEN_FLASH_fadePerS;
        const bool lit = since >= 0 && light > WARDEN_FLASH_bulbAbove;
        if (!lit)
            continue;
        // Held out before the first's chest. Why not at its middle, as the Web's: the body hides the bulb
        // there.
        constexpr float heldOutM = .32f;
        const auto place = at(0);
        const Point p = place.p + unit(car - place.p) * heldOutM;
        return F3{p.x, place.height + WARDEN_FLASH_up, p.z};
    }
    return std::nullopt;
}
} // namespace tokyo
