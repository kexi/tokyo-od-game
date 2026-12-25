#include "City.hpp"
#include "Collision.hpp"
#include "LanePlan.hpp"
#include "LawRules.hpp"
#include "SignalLaw.hpp"
#include "StreetChains.hpp"
#include <queue>
#include <unordered_set>

namespace tokyo {
// A narrow, undivided road has no painted centre line. Reserving the
// nominal shoulders as well can put opposing paths inside each other.
// Use the paved width for guidance only, leaving kerb and paint untouched.
float drivingOffset(const Road& road, int sign) {
    const auto lane = road.laneOffset(sign);
    const bool shared = road.layer() == 0 && road.forward == 1 && road.backward == 1 && road.median == 0 &&
                        road.width >= 4.1f && road.width < 5.5f;
    return shared ? std::max(lane, std::min(1.065f, road.width * .25f)) : lane;
}
namespace {
// A left turn sharper than this (degrees, from the way in to the way out) is charged as a detour
// when a route is planned. trace() bends such a turn tighter than the car can turn (about 6 m at
// full lock), the car runs wide of the path and comes out of the junction on a heading 15–40° off
// the street's (knowledge/metal-desktop.md). The 合図 check took that heading for a U-turn or a turn the
// other way until it judged by the streets (junctionTurns); the detour is kept, as the car still leaves its
// path there. Why not forbid it: a junction reached only that way (a dead end, a one-way) would have no
// route. Why not only swing the path out wide instead: on streets of one lane each way a turn past about
// 140° does not fit in one sweep at that radius, only with a reverse. It is a limit of this build's car and
// path, not a threshold of the rule, so it is not read from TS.
constexpr float sharpLeftDegrees = 120;
// What such a turn costs, in the planner's units (a metre at 50 km/h): a detour of a few blocks.
// Why this much: on the saved surveys of the nine departures, random trips of 300 m to 1.2 km that
// make one fall from 7.0% to 3.6%, 2.6% and 2.3% at 300, 600 and 1200 (1,160 m to 1,174 m long on
// average); at 600 a start on a 4.3 m street (東京タワーの街) still took a hairpin rather than a
// way round 540 m longer and was booked, at 1200 none of the 360 trips of check-mac-trips is. What
// is left includes streets that curve back on themselves, which the car follows.
constexpr float sharpLeftCost = 1200;
// How far back along a route a junction can lie and still be judged on the piece being added: the
// path folds back on itself in a hairpin, so the straight TURN_JUDGED_M can be longer along it.
constexpr float reachBackM = 3 * law::turnJudgedM;
// Where the route goes on about straight from one road to the next, the shift between their lanes is
// drawn no steeper than this sideways per metre on average (an S of 20° at most). Why: where the kerb
// lane of a one-way street goes on as the kerb lane of an avenue 38 m wide, the lanes lie 8.8 m apart,
// and the S of about 10 m that the trim below gave was a 45° jog no car follows; the car, still turned
// 44° across the avenue, ran over the yellow lines of a closed street beside it as along it (日比谷,
// check-mac-trips) and was booked for 進路変更禁止. Why not LANE_SLOPE, as drivePath.ts eases every change
// of offset: an S of 88 m there would run into the bends of the junctions around it. It is a limit of
// this build's car and path, not a threshold of the rule, so it is not read from TS.
constexpr float jogSlope = .35f;

// A car this share of a lane width or less off a lane's centre starts its route in that lane, the route
// drawn from the lane's centre as before there was a lane plan; further off (moving across, as a survey
// is swapped mid-change) from where it is, so the route does not first swing it back. Why not always from
// where it is: every start a few centimetres off the centre would be drawn afresh. It is a choice of this
// build's planner, not a threshold of the rule, so it is not read from TS.
constexpr float laneSettledShare = .2f;
// How near a street's end is taken for the same node on the ground (Graph::build).
constexpr float nodeReach = 1.75f;
// A tile boundary can cut a line between two surveyed vertices. Split before snapping endpoints,
// otherwise a side street (or a neighbouring tile) can be drawn connected but never routed into.
// `crossed`: the inner points of the web's streets that a street crosses close by, so a node is wanted there.
vector<Road> split(const vector<Road>& raw, std::unordered_set<int>& crossed) {
    vector<vector<float>> cuts(raw.size(), {0, 1});
    Grid lines(48);
    for (size_t i = 0; i < raw.size(); ++i) {
        const auto& r = raw[i];
        const Point u = r.b - r.a;
        const float len = length(u);
        if (len < 0.35f || len > 4000)
            continue;
        const bool atGrade = r.layer() == 0 && r.elevation == 0;
        if (atGrade) {
            std::unordered_set<int> seen;
            auto intersect = [&](int j) {
                if (!seen.insert(j).second)
                    return;
                const auto& s = raw[j];
                const bool isOwnCurve = r.web >= 0 && r.web == s.web;
                if (isOwnCurve)
                    return;
                const Point v = s.b - s.a;
                const auto denom = cross(u, v);
                if (std::abs(denom) < len * length(v) * 0.1f)
                    return;
                const float t = cross(s.a - r.a, v) / denom, h = cross(s.a - r.a, u) / denom;
                if (t < -1.7f / len || t > 1 + 1.7f / len || h < -1.7f / s.length() ||
                    h > 1 + 1.7f / s.length())
                    return;
                cuts[i].push_back(saturate(t));
                cuts[j].push_back(saturate(h));
                const auto meet = [&](const Road& road, float at) {
                    const float along = at * road.length();
                    if (road.vertexA >= 0 && along < nodeReach)
                        crossed.insert(road.vertexA);
                    if (road.vertexB >= 0 && road.length() - along < nodeReach)
                        crossed.insert(road.vertexB);
                };
                meet(r, t);
                meet(s, h);
            };
            const int samples = std::max(1, int(std::ceil(len / 30.f)));
            for (int n = 0; n <= samples; ++n)
                lines.visit(r.a + u * (float(n) / samples), 18, intersect);
            lines.add(int(i), r.a, r.b);
        }
    }
    vector<Road> segments;
    for (size_t i = 0; i < raw.size(); i++) {
        auto& c = cuts[i];
        const auto& source = raw[i];
        if (source.length() > 4000)
            continue;
        std::sort(c.begin(), c.end());
        for (size_t j = 1; j < c.size(); j++) {
            if ((c[j] - c[j - 1]) * source.length() < 0.5f)
                continue;
            auto r = source;
            r.a = mix(source.a, source.b, c[j - 1]);
            r.b = mix(source.a, source.b, c[j]);
            r.y0 = mix(source.y0, source.y1, c[j - 1]);
            r.y1 = mix(source.y0, source.y1, c[j]);
            r.webFrom = mix(source.webFrom, source.webTo, c[j - 1]);
            r.webTo = mix(source.webFrom, source.webTo, c[j]);
            // Not by j: a piece under half a metre at an end is dropped, and its neighbour takes the point.
            r.vertexA = c[j - 1] == 0 ? source.vertexA : -1;
            r.vertexB = c[j] == 1 ? source.vertexB : -1;
            segments.push_back(std::move(r));
        }
    }
    return segments;
}
int slot(Step step) {
    return step.sign > 0 ? 0 : 1;
}
// A cutting and the street above it may be parallel for hundreds of metres.
// A lane centre can be closer to the other axis than its own at the mouth.
// Only prefer the previous layer while it physically supports the vehicle.
bool supports(const Road& road, Point p, Point q, float level, std::optional<int> layer) {
    const bool same =
        layer && road.layer() == *layer && level < 1.6f && distance(p, q) <= road.width * .5f + .4f;
    if (!same)
        return false;
    const float beyond = std::abs(dot(p - q, road.direction()));
    return beyond < .22f;
}
// A vehicle on the leftmost lane of a divided avenue may be closer to the centre
// of a side street than to its own median. Match the actual lane used by trace().
Match routeStart(const Graph& graph, Point p, Point facing, float y, float reach, std::optional<int> layer) {
    Match best;
    float score = std::numeric_limits<float>::max();
    bool supported = false;
    graph.edges.visit(p, reach, [&](int i) {
        const auto& road = graph.roads[i];
        if (road.closed())
            return;
        const auto q = nearest(p, road.a, road.b);
        const float level = std::abs(road.height(q) - y);
        for (int sign : {-1, 1}) {
            const auto dir = road.direction(sign);
            const float alignment = dot(dir, facing);
            const bool legal = road.lanes(sign) && alignment >= -.1f;
            if (!legal)
                continue;
            const float along = distance(q, road.start(sign));
            const auto lane = road.lanePoint(sign, along);
            const float gap = distance(p, lane);
            const float cost = gap + level * 3.f + 8.f * (1 - alignment);
            const bool same = supports(road, p, q, level, layer);
            const bool closer = gap < reach && (same == supported ? cost < score : same);
            if (!closer)
                continue;
            score = cost;
            supported = same;
            best = {{i, sign}, lane, gap, along, dot(p - q, left(dir))};
        }
    });
    return best;
}
Step continuation(const Graph& graph, Step tail, bool continuous) {
    const auto& r = graph.roads[tail.edge];
    const auto& n = graph.nodes[r.endNode(tail.sign)];
    Step next;
    float best = -2;
    for (const auto& option : n.out) {
        const auto& road = graph.roads[option.edge];
        if (option.edge == tail.edge || !road.lanes(option.sign) || road.closed())
            continue;
        const float alignment = dot(r.direction(tail.sign), road.direction(option.sign));
        if (continuous && (alignment < -.75f || !graph.through[option.edge][slot(option)]))
            continue;
        const float score = alignment + std::min(.25f, road.width * .015f);
        if (score > best) {
            best = score;
            next = option;
        }
    }
    return next;
}
// A cut at the survey boundary is not a destination. Work backwards from dead ends to find
// directions on which ambient cars can always continue, including through one-way junctions.
void linkThroughRoads(Graph& graph) {
    graph.through.resize(graph.roads.size());
    std::queue<Step> pending;
    for (int i = 0; i < int(graph.roads.size()); ++i)
        for (int sign : {-1, 1}) {
            const Step step{i, sign};
            const auto& road = graph.roads[i];
            if (!road.lanes(sign) || road.closed())
                continue;
            graph.through[i][slot(step)] = step;
            pending.push(step);
        }
    while (!pending.empty()) {
        const auto step = pending.front();
        pending.pop();
        auto& next = graph.through[step.edge][slot(step)];
        if (!next)
            continue;
        next = continuation(graph, step, true);
        if (next)
            continue;
        const auto& start = graph.nodes[graph.roads[step.edge].endNode(-step.sign)];
        for (auto leg : start.out)
            pending.push({leg.edge, -leg.sign});
    }
}
// Numbers the streets from junction to junction (Graph::chainLinks) on the finished graph: the
// ramp feet and the underpasses rejoin nodes after the roads are laid. Why not the chains alone: they
// leave out a street of 0.5 m or less, and every road needs a number for the rules to compare.
void linkChains(Graph& graph) {
    graph.chainLinks.assign(graph.roads.size(), {});
    graph.chainSpans.clear();
    const auto every = [](const Road&) { return true; };
    const auto joined = [](const Road&, const Road&) { return true; };
    int count = 0;
    for (const auto& chain : chains(graph, every, joined)) {
        for (size_t k = 0; k < chain.roads.size(); ++k) {
            const int road = chain.roads[k];
            const bool alongChain = graph.roads[size_t(road)].from == chain.nodes[k];
            graph.chainLinks[size_t(road)] = {count, alongChain ? 1 : -1, chain.at[k]};
        }
        graph.chainSpans.push_back({chain.roads, chain.first, chain.last, chain.length()});
        ++count;
    }
    for (size_t road = 0; road < graph.chainLinks.size(); ++road) {
        auto& link = graph.chainLinks[road];
        const bool unlinked = link.chain < 0;
        if (!unlinked)
            continue;
        link.chain = count++;
        const auto& r = graph.roads[road];
        graph.chainSpans.push_back({{int(road)}, r.from, r.to, r.length()});
    }
}
} // namespace

std::optional<Graph::OnChain> Graph::onChain(int chain, Point p) const {
    const bool known = chain >= 0 && size_t(chain) < chainSpans.size();
    if (!known)
        return std::nullopt;
    std::optional<OnChain> best;
    float gap = std::numeric_limits<float>::infinity();
    for (const int id : chainSpans[size_t(chain)].roads) {
        const auto& road = roads[size_t(id)];
        const auto q = nearest(p, road.a, road.b);
        const float d = distance(p, q);
        if (d >= gap)
            continue;
        gap = d;
        const auto link = chainOf(id);
        const float into = distance(road.a, q);
        const float along = link.start + (link.sign > 0 ? into : road.length() - into);
        const float side = dot(p - q, left(road.direction(link.sign)));
        best = OnChain{along, side, road.envelope()};
    }
    return best;
}

void Graph::build(vector<Road> segments, std::span<const Polygon> pavement) {
    *this = Graph{};
    Grid corners(8);
    vector<float> levels;
    vector<int> layers;
    // The nodes at the inner points of the web's streets, by point and layer. Only the street's own next
    // piece takes one: its curve is cut every few metres, and beside a junction where two streets part at a
    // sharp angle, or two run side by side, the points of one lie within reach of the other's.
    std::unordered_map<uint64_t, int> curves;
    vector<bool> isCurve;
    auto insertNode = [&](Point p, float y, int layer, int vertex) {
        const auto curve = packedKey(vertex, layer);
        if (vertex >= 0) {
            const auto known = curves.find(curve);
            if (known != curves.end())
                return known->second;
        }
        int found = -1;
        float distanceLimit = layer != 0 ? 0.62f : nodeReach;
        if (vertex >= 0)
            distanceLimit = 0;
        corners.visit(p, 2, [&](int i) {
            const auto d = distance(p, nodes[i].p);
            if (isCurve[i])
                return;
            if (layer != layers[i] || d >= distanceLimit || std::abs(y - levels[i]) > 1.8f)
                return;
            found = i;
            distanceLimit = d;
        });
        if (found >= 0)
            return found;
        int i = int(nodes.size());
        Node n;
        n.p = p;
        nodes.push_back(n);
        levels.push_back(y);
        layers.push_back(layer);
        isCurve.push_back(vertex >= 0);
        if (vertex >= 0)
            curves.emplace(curve, i);
        corners.add(i, p, p);
        return i;
    };
    std::unordered_set<uint64_t> paired;
    std::unordered_set<int> crossed;
    for (auto& r : split(segments, crossed)) {
        const auto inner = [&](int vertex) { return crossed.contains(vertex) ? -1 : vertex; };
        // An elevated street belongs to the local network only at its two banks.
        // A line below the span is never a turn, even where DEM heights agree.
        // A ramp belongs to it only where its connector or its foot meets the street (RampJoin.cpp).
        r.from = insertNode(r.a, r.y0, r.endLayer(r.landA), inner(r.vertexA));
        r.to = insertNode(r.b, r.y1, r.endLayer(r.landB), inner(r.vertexB));
        if (r.from == r.to ||
            !paired.insert(packedKey(std::min(r.from, r.to), std::max(r.from, r.to))).second)
            continue;
        r.a = nodes[r.from].p;
        r.b = nodes[r.to].p;
        r.y0 = levels[r.from];
        r.y1 = levels[r.to];
        const int id = int(roads.size());
        nodes[r.from].out.push_back({id, 1});
        nodes[r.to].out.push_back({id, -1});
        for (int i : {r.from, r.to})
            nodes[i].radius = std::max(nodes[i].radius, r.width * 0.5f);
        edges.add(id, r.a, r.b);
        roads.push_back(std::move(r));
    }
    // The mouth of an underpass may share a street in plan view. Only an actual one at grade can join it.
    // Why not the expressway's feet here too, as before: the nearest node within 12 m missed 芝公園入口's
    // (the street passes 12.6 m ahead with its nearest node 12.9 m off) and stretched 汐留入口's deck
    // sideways to its. RampJoin.cpp joins them to a point on a street ahead, as the Web does.
    for (size_t i = 0; i < nodes.size(); ++i) {
        auto& node = nodes[i];
        const bool isOpenMouth = layers[i] < 0 && node.out.size() == 1;
        if (!isOpenMouth)
            continue;
        int best = -1;
        float range = 2.5f;
        corners.visit(node.p, range, [&](int j) {
            if (layers[j] != 0 || nodes[j].out.empty() || std::abs(levels[i] - levels[j]) > footRise)
                return;
            const float d = distance(node.p, nodes[j].p);
            if (d < range) {
                best = j;
                range = d;
            }
        });
        if (best < 0)
            continue;
        auto step = node.out[0];
        auto& road = roads[step.edge];
        if (step.sign > 0) {
            road.from = best;
            road.a = nodes[best].p;
            road.y0 = levels[best];
        } else {
            road.to = best;
            road.b = nodes[best].p;
            road.y1 = levels[best];
        }
        nodes[best].out.push_back(step);
        node.out.clear();
        edges.add(step.edge, road.a, road.b);
    }
    fitStreets(pavement);
    joinUnderpasses();
    linkThroughRoads(*this);
    linkChains(*this);
}

Match Graph::locate(Point p, float reach, Point facing, float y, bool preferGround,
                    std::optional<int> layer) const {
    Match best;
    bool supported = false;
    float score = 1e9f;
    edges.visit(p, reach, [&](int i) {
        const auto& r = roads[i];
        const auto q = nearest(p, r.a, r.b);
        const float d = distance(q, p);
        if (d > reach)
            return;
        const float vertical =
            preferGround ? (r.layer() != 0 ? 1000.f : 0.f) : std::abs(r.height(q) - y) * 2.6f;
        const float alignment = dot(facing, r.direction());
        const int sign = (r.backward && alignment < 0) || !r.forward ? -1 : 1;
        const auto dir = r.direction(sign);
        const float cost = d + vertical + 3.5f * (length(facing) - std::abs(alignment));
        const bool same = supports(r, p, q, std::abs(r.height(q) - y), layer);
        const bool better = same == supported ? cost < score : same;
        if (!better)
            return;
        score = cost;
        supported = same;
        best = {{i, sign}, q, d, distance(q, r.start(sign)), dot(p - q, left(dir))};
    });
    // Parallel roads can overlap in a coarse survey. The kerb lane
    // of an avenue can then be nearer the centre of the side street.
    // Require support from the whole lane, a matching level and heading.
    const bool oppositeSide = best && layer && !preferGround && best.side < 0 && supported &&
                              dot(facing, roads[best.step.edge].direction(best.step.sign)) > .94f;
    if (!oppositeSide)
        return best;
    const auto lane = routeStart(*this, p, facing, y, reach, layer);
    if (!lane || lane.step.edge == best.step.edge)
        return best;
    const auto& avenue = roads[lane.step.edge];
    const auto axis = nearest(p, avenue.a, avenue.b);
    const bool aligned = dot(facing, avenue.direction(lane.step.sign)) > .96f;
    const bool fits = lane.gap + playerBody.halfWidth < .5f * avenue.laneWidth(lane.step.sign);
    if (aligned && fits && supports(avenue, p, axis, std::abs(avenue.height(axis) - y), layer))
        return {lane.step, axis, distance(p, axis), lane.along, lane.side};
    return best;
}

void Route::append(Point p, Step edge) {
    const auto d = path.empty() ? 0 : distance(p, path.back());
    if (!path.empty() && d < .03f)
        return;
    at.push_back(length() + d);
    path.push_back(p);
    source.push_back(edge);
}
Step Route::stepAt(float s) const {
    if (source.empty())
        return {};
    const auto i = std::lower_bound(at.begin(), at.end(), s);
    return source[std::min(size_t(i - at.begin()), source.size() - 1)];
}
Point Route::sample(float s) const {
    size_t next = 0;
    return sample(s, next);
}
Point Route::sample(float s, size_t& next) const {
    if (path.empty())
        return {};
    if (s <= 0)
        return path.front();
    if (s >= length())
        return path.back();
    // A quarter-metre preview usually stays on the same segment. The
    // cursor is only a hint, including after a jump or a route change.
    const bool same = next > 0 && next < at.size() && at[next - 1] <= s && s < at[next];
    if (!same) {
        const bool adjacent = next < at.size() - 1 && at[next] <= s && s < at[next + 1];
        next = adjacent ? next + 1 : size_t(std::upper_bound(at.begin(), at.end(), s) - at.begin());
    }
    return mix(path[next - 1], path[next], (s - at[next - 1]) / (at[next] - at[next - 1]));
}
Point Route::tangent(float s) const {
    s = clamp(s, 0.f, length());
    return unit(sample(s + tangentReach) - sample(s - tangentReach));
}
float Route::project(Point p, float lower, float upper) const {
    float best = 1e20f, result = 0;
    // From the first segment that ends past `lower`, not from the start: the autopilot's look ahead asks
    // this once a tick of its probe, thousands of times a look, over routes of hundreds of points.
    const auto first = std::lower_bound(at.begin(), at.end(), lower) - at.begin();
    for (size_t i = std::max<size_t>(1, size_t(first)); i < path.size() && at[i - 1] <= upper; ++i) {
        const auto f = fraction(p, path[i - 1], path[i]);
        const auto d = squared(p - mix(path[i - 1], path[i], f));
        if (d < best) {
            best = d;
            result = mix(at[i - 1], at[i], f);
        }
    }
    return result;
}

Route Graph::trace(const vector<Step>& steps, float start, float end, const LanePlan* lanes) const {
    Route route;
    if (steps.empty())
        return route;
    route.steps = steps;
    struct Leg {
        const Road* road;
        int edge, sign;
        Step step() const { return {edge, sign}; }
        float at, from, to;
        Point dir;
        // The leftmost lane's offset, and the plan of the lanes along it (none: always that one).
        float offset;
        const LanePlan* lanes;
        size_t index;
        float finish() const { return at + to - from; }
        float offsetAt(float s) const {
            return lanes ? laneOffsetAt(*road, sign, lanes->laneAt(index, s), offset) : offset;
        }
        Point sample(float s) const {
            return road->start(sign) + dir * (from + clamp(s - at, 0.f, to - from)) + left(dir) * offsetAt(s);
        }
    };
    vector<Leg> legs;
    legs.reserve(steps.size());
    float total = 0;
    for (size_t i = 0; i < steps.size(); ++i) {
        const auto [id, s] = steps[i];
        const auto& r = roads[id];
        const float from = i ? 0 : start, to = i + 1 == steps.size() ? end : r.length();
        if (to <= from)
            continue;
        legs.push_back({&r, id, s, total, from, to, r.direction(s), drivingOffset(r, s), lanes, i});
        total += to - from;
    }
    if (legs.empty())
        return {};
    route.append(legs.front().sample(0), legs.front().step());
    // Along leg `k` up to `s`: a point at each knot of its lane plan on the way. Why the knots and not
    // only the leg's ends: a lane change on a straight street of one road would be drawn as a line
    // from end to end of it.
    float drawn = 0;
    const auto drawTo = [&](size_t k, float s) {
        const auto& leg = legs[k];
        const bool planned = leg.lanes && leg.index < leg.lanes->steps.size();
        if (planned)
            for (const auto& knot : leg.lanes->steps[leg.index])
                if (knot.s > std::max(drawn, leg.at) && knot.s < s)
                    route.append(leg.sample(knot.s), leg.step());
        route.append(leg.sample(s), leg.step());
        drawn = s;
    };
    // A junction often spans several very short road fragments. Trim the entrance and exit by
    // distance along the street, so an inside lane cannot fold backwards at a fragment boundary.
    struct Bend {
        float begin, end;
    };
    vector<Bend> bends;
    // Where along the legs a distance falls, as the drawing loop below finds it.
    const auto legAt = [&](float s) {
        size_t k = 0;
        while (k + 1 < legs.size() && legs[k].finish() < s)
            ++k;
        return k;
    };
    // A curve from `begin` to `end` that has to come back on itself: one end lies behind the other
    // along its leg. Why not every such curve: a turn of more than 120° (a U-turn) is drawn that way.
    const auto folds = [&](float begin, float end) {
        const auto& from = legs[legAt(begin)];
        const auto& to = legs[legAt(end)];
        const Point chord = to.sample(end) - from.sample(begin);
        const bool turn = dot(from.dir, to.dir) > -.5f;
        return turn && (dot(chord, from.dir) <= 0 || dot(chord, to.dir) <= 0);
    };
    for (size_t i = 1; i < legs.size(); ++i) {
        const auto& a = legs[i - 1];
        const auto& b = legs[i];
        // A rounded unit vector can have a squared norm just above one.
        // A NaN trim on a width change reverses the previous bend's interval.
        const float turn = 1 - clamp(dot(a.dir, b.dir), -1.f, 1.f);
        // The lanes at the joint: a lane plan can change them anywhere along a leg.
        const float aOffset = a.offsetAt(b.at), bOffset = b.offsetAt(b.at);
        const float shift = std::abs(aOffset - bOffset);
        if (turn < .013f && shift < .18f)
            continue;
        // Within the slight turns' bound (classifyTurn) of straight on.
        static const float straightOnTurn = 1 - std::cos(law::slightDegrees * float(rad));
        const bool straightOn = turn < straightOnTurn;
        // Not into or out of a 進路変更禁止 stretch: the longer S would carry the move across its yellow
        // lines (晴海, three lanes widening to six, measure-offline-routes), where the short one keeps
        // it at the joint.
        const auto banned = [](const Leg& leg) {
            return leg.road->noChange && leg.road->lanes(leg.sign) >= 2;
        };
        const bool eased = straightOn && !banned(a) && !banned(b);
        const float jog = eased ? shift / (2 * jogSlope) : 0.f;
        const float trim = clamp(
            std::max(std::sqrt(turn) * (7.f + std::max(aOffset, bOffset)) + std::min(4.f, shift * 1.8f), jog),
            2.25f, bendTrimM);
        // A turn the lanes cannot reach (LanePlan::blocked) that the route still takes, there being no way
        // round: the bend sets off where the last yellow lane line within it ends, so the curve from the lane
        // held crosses no yellow line (東京駅・丸の内, edge 5756, check-mac-trips: booked as 進路変更禁止 8 m
        // before the node). The Web draws the curve from bendTrim before the node and books it there; native
        // differs because its routes round such a turn are lost where the Web's are not (a building standing
        // in the kerb lane of the way round, Guidance::planDrive's wall check, and a way round past the
        // loaded streets, Game::movement). Why not the whole bend after the node: the bend into a turn off a
        // street with no yellow line within it is drawn as before. The turn is taken from the lane held, not
        // the right lane (第34条第2項), as before and on the Web, which no check of either build judges
        // (knowledge/mac-lane-plan.md).
        const bool isBlockedTurn =
            !straightOn && a.lanes &&
            std::find(a.lanes->blocked.begin(), a.lanes->blocked.end(), a.index) != a.lanes->blocked.end();
        float lineEnd = 0;
        for (size_t k = i; isBlockedTurn && k-- > 0 && legs[k].finish() > b.at - trim;) {
            if (!banned(legs[k]))
                continue;
            lineEnd = legs[k].finish();
            break;
        }
        const float before = std::max({0.f, b.at - trim, lineEnd}), after = std::min(total, b.at + trim);
        const bool overlaps = !bends.empty() && before <= bends.back().end;
        // Two bends that overlap are split halfway between them unless one curve would be long. A jog
        // through a short piece of a wide street (靖国通り, 8 m between a right turn in and a left turn
        // out) puts that halfway point in the far lane, already past the street turned into: the second
        // curve then folds back on itself, tighter than the car can turn, and the car ran 6 m wide onto
        // the right of the street ahead. Why not lengthen the 39 m for every pair: two turns the same
        // way merged that far cut across the block between them.
        const float split = overlaps ? (bends.back().end + before) * .5f : before;
        const bool foldsApart = overlaps && before < bends.back().end &&
                                (folds(bends.back().begin, split) || folds(split, after));
        if (overlaps && (after - bends.back().begin < 39.f || foldsApart)) {
            bends.back().end = std::max(bends.back().end, after);
        } else {
            float split = before;
            if (!bends.empty() && before < bends.back().end) {
                split = (bends.back().end + before) * .5f;
                bends.back().end = split;
            }
            bends.push_back({split, after});
        }
    }
    size_t j = 0;
    for (const auto& bend : bends) {
        while (j + 1 < legs.size() && legs[j].finish() < bend.begin) {
            drawTo(j, legs[j].finish());
            ++j;
        }
        size_t cursor = j;
        const auto a = legs[j].sample(bend.begin), u = legs[j].dir;
        drawTo(j, bend.begin);
        while (j + 1 < legs.size() && legs[j].finish() < bend.end)
            ++j;
        const auto b = legs[j].sample(bend.end), v = legs[j].dir;
        const float span = distance(a, b);
        const float handle = span * (.33f + .068f * (1 - dot(u, v)));
        const auto c = a + u * handle, d = b - v * handle;
        const int count = std::max(2, int(std::ceil(span / 1.2f)));
        for (int k = 1; k <= count; k++) {
            const float h = float(k) / count;
            const float distanceAlong = mix(bend.begin, bend.end, h);
            while (cursor < j && legs[cursor].finish() < distanceAlong)
                ++cursor;
            route.append(mix(mix(mix(a, c, h), mix(c, d, h), h), mix(mix(c, d, h), mix(d, b, h), h), h),
                         legs[cursor].step());
        }
        drawn = bend.end;
    }
    for (; j < legs.size(); ++j)
        drawTo(j, legs[j].finish());
    return route;
}

Route Graph::plan(Point p, Point dir, RouteGoal to, float y, std::optional<int> layer,
                  std::span<const Step> blocked, RouteLanes lanes) const {
    const auto start = routeStart(*this, p, dir, y, 60, layer);
    if (!start)
        return {};

    // Different arrivals at the same node permit different onward turns. Settling
    // just the node can lose a legal route through a one-way junction.
    struct Arrival {
        float cost = std::numeric_limits<float>::max();
        int via = -1;
    };
    auto key = [](Step step) { return 2 * step.edge + slot(step); };
    auto stepAt = [](int k) { return Step{k / 2, k % 2 == 0 ? 1 : -1}; };
    vector<Arrival> arrivals;
    using Pair = std::pair<float, int>;
    std::priority_queue<Pair, vector<Pair>, std::greater<Pair>> queue;

    // A few metres' gain at a shop entrance must not send a car around the
    // district again. Keep a margin for braking inside the 22 m arrival radius.
    constexpr float arrivalRadius = Route::arrivalRadius - 4;
    const Point goal = to.p;
    const float initialGap = distance(p, goal);
    float best = std::numeric_limits<float>::max(), end = 0;
    bool reached = false;
    Step last;
    int via = -1;
    auto visit = [&](Step step, int parent, float begin, float cost) {
        const auto& road = roads[step.edge];
        const float length = road.length();
        const float rate = 50.f / std::max(1, road.limit);
        const auto a = road.lanePoint(step.sign, begin), b = road.lanePoint(step.sign, length);
        const float t = fraction(goal, a, b);
        // The other level in plan view is not the place: the viaduct over a street, the street under a deck,
        // the street over an underpass. Why the goal's layer and not the street always off a deck: a patrol
        // in an underpass chasing a car stopped in it found every road of the underpass 30 m too far, and
        // planned nothing within 30 m of the car (Police::chaseTo).
        const bool offLevel = to.onDeck ? !road.deck : road.layer() != to.layer;
        const float gap = distance(mix(a, b, t), goal) + (offLevel ? 30.f : 0.f);
        const float travel = (length - begin) * rate;
        const bool near = gap <= arrivalRadius;
        // Beyond the loaded road network the closest endpoint changes
        // with each survey. Discount that uncertain distance so that a
        // small gain at the edge cannot keep reversing the approach.
        const float approach = std::min(gap, Route::approachRadius);
        const float penalty = near ? 5 * gap : 50 * approach + 25 * (gap - approach);
        const float score = cost + t * travel + penalty;
        const bool better = near != reached ? near : score < best;
        if (better && gap < initialGap - 1) {
            last = step;
            end = mix(begin, length, t);
            via = parent;
            best = score;
            reached = near;
        }
        const int k = key(step);
        const float total = cost + travel;
        const bool improve = total < arrivals[k].cost;
        if (improve) {
            arrivals[k] = {total, parent};
            queue.emplace(total, k);
        }
    };
    const auto along = [&](int k) {
        const Step s = stepAt(k);
        return roads[s.edge].direction(s.sign);
    };
    // How far the route turns from the way in to the junction the piece `k` ends at (the piece
    // TURN_WATCH_M back along it, where the 合図 check starts watching that junction) to `k`, in
    // degrees, + left. Summed piece by piece so that a U-turn past 180° keeps its side: measured
    // from end to end, a right U-turn of 186° read as a left hairpin of 174° (芝公園 → 銀座).
    const auto turnedIn = [&](int k) {
        float turned = 0, back = 0;
        for (int at = k; at >= 0 && back < law::turnWatchM; at = arrivals[at].via) {
            const int parent = arrivals[at].via;
            const Step s = stepAt(at);
            back += roads[s.edge].length();
            const bool further = parent >= 0 && back < law::turnWatchM;
            turned += further ? turnDegrees(along(parent), along(at)) : 0.f;
        }
        return turned;
    };
    // Whether the car is on the piece `piece` where it first gets TURN_JUDGED_M from the junction `node`, and
    // the route has turned left by more than sharpLeftDegrees from the way in by then. trace() starts bending
    // into a piece up to bendTrimM before it, so a piece that begins that much further out counts too.
    const auto sharpOn = [&](Step piece, Point node, float turned) {
        const auto& r = roads[piece.edge];
        const bool judged = distance(node, r.start(piece.sign)) <= law::turnJudgedM + bendTrimM &&
                            distance(node, r.end(piece.sign)) > law::turnJudgedM;
        return judged && turned > sharpLeftDegrees;
    };
    // The detours charged for adding `out` after `k`: one for each junction behind it whose turn
    // over TURN_JUDGED_M `out` makes a hairpin and `k` did not yet. Why over that stretch, not the turn at
    // each node: a large junction is cut into pieces of a few metres (a hairpin over two of them turns some
    // 70° at each node), and two left turns close together bring the car back on the way in as one does.
    const auto sharpTurns = [&](int k, Step out) {
        const Point onward = roads[out.edge].direction(out.sign);
        // From the piece `at` to `k`, and on to `out`.
        float toK = 0, charged = 0, back = 0;
        for (int at = k; at >= 0 && back < reachBackM; at = arrivals[at].via) {
            const Step s = stepAt(at);
            const auto& piece = roads[s.edge];
            const auto& junction = nodes[piece.endNode(s.sign)];
            back += piece.length();
            const int parent = arrivals[at].via;
            const float before = turnedIn(at) + toK;
            toK += parent >= 0 ? turnDegrees(along(parent), along(at)) : 0.f;
            if (!junction.junction())
                continue;
            const float after = before + turnDegrees(along(k), onward);
            const bool fresh = sharpOn(out, junction.p, after) && !sharpOn(stepAt(k), junction.p, before);
            charged += fresh ? sharpLeftCost : 0.f;
        }
        return charged;
    };
    // Moves (the key of the step in, the key of the step out) a route of an earlier try may not make.
    using Move = std::pair<int, int>;
    vector<Move> bannedMoves;
    // The cheapest route without the moves banned: its steps, from start.along to `end` along the last.
    const auto search = [&]() -> vector<Step> {
        arrivals.assign(roads.size() * 2, Arrival{});
        queue = {};
        best = std::numeric_limits<float>::max();
        end = 0;
        reached = false;
        last = {};
        via = -1;
        visit(start.step, -1, start.along, 0);
        while (!queue.empty()) {
            const auto [cost, k] = queue.top();
            queue.pop();
            const bool finished = reached && cost >= best;
            if (finished)
                break;
            if (cost > arrivals[k].cost)
                continue;
            const auto incoming = stepAt(k);
            const auto& road = roads[incoming.edge];
            const auto forward = road.direction(incoming.sign);
            const auto& node = nodes[road.endNode(incoming.sign)];
            for (auto step : node.out) {
                const auto& r = roads[step.edge];
                const float alignment = dot(forward, r.direction(step.sign));
                const bool reverse = step.edge == incoming.edge ||
                                     (alignment < -.78f && (r.inForce(rules::noUturnCode, rulesAt) ||
                                                            road.inForce(rules::noUturnCode, rulesAt)));
                // Turned round onto a street marked 転回禁止 through a link a few metres long (between the
                // two one-way carriageways of a divided street, a right turn at each end of it): the car
                // comes round onto it still facing back, and the U-turn check reads the flip of its heading
                // on it (駒形, measure-offline-routes, from the right lane the lane plan takes). Why not
                // leave it to `reverse`: that sees the turn at one node, and each of the two is under 141°.
                // Why the turn over TURN_WATCH_M and not the whole way: going round a block is no U-turn.
                const float turned = turnedIn(k) + turnDegrees(forward, r.direction(step.sign));
                const bool turnsRound =
                    std::abs(turned) > law::uturnDegrees && r.inForce(rules::noUturnCode, rulesAt);
                const bool obstructed = std::find(blocked.begin(), blocked.end(), step) != blocked.end();
                const bool banned = std::find(bannedMoves.begin(), bannedMoves.end(), Move{k, key(step)}) !=
                                    bannedMoves.end();
                if (reverse || turnsRound || !r.lanes(step.sign) || r.closed() || obstructed || banned)
                    continue;
                const float turn = 9.f * (1 - alignment) + (node.signal >= 0 ? 5.f : 0.f);
                visit(step, k, 0, cost + turn + sharpTurns(k, step));
            }
        }
        if (!last)
            return {};
        vector<Step> steps{last};
        for (int k = via; k >= 0; k = arrivals[k].via)
            steps.push_back(stepAt(k));
        std::reverse(steps.begin(), steps.end());
        return steps;
    };
    // The lanes are planned on the turns of the route drawn in the leftmost lanes, the junctions read as
    // the 合図 check reads them, from the lane the car is in. Why only here, not for follow(): it draws the
    // traffic's ways and the pilot's way with no destination, which have no turn ahead to get ready for (but
    // for the bus lanes in force the pilot keeps out of, follow's own `busLanesAt`).
    const float inLane = laneAtSide(roads[start.step.edge], start.step.sign, start.side);
    const float nearest = std::round(inLane);
    const bool settled = std::abs(inLane - nearest) < laneSettledShare;
    if (!lanes.planned) {
        const auto steps = search();
        return steps.empty() ? Route{} : trace(steps, start.along, end);
    }
    // A route whose turn its lanes cannot reach without crossing a yellow lane line (進路変更禁止, the plan's
    // `blocked`) is planned again without that move, LANE_REPLANS times at most (navigation.ts planRoute);
    // the last route stands, its turn still blocked, where no other is found, drawn with the plan so that its
    // curve sets off past the yellow line (trace).
    Route route;
    for (int attempt = 0; attempt <= int(law::laneReplans); ++attempt) {
        const auto steps = search();
        const bool isFound = !steps.empty();
        if (!isFound)
            break;
        auto tried = trace(steps, start.along, end);
        const bool isDrawn = !tried.path.empty();
        if (!isDrawn)
            break;
        const auto wall = std::find(steps.begin(), steps.end(), lanes.leftmostTo);
        const bool isWalled = lanes.leftmostTo && wall != steps.end();
        auto turns = routeTurns(*this, tried);
        const auto plan = planLanes(*this, steps, start.along, end, turns, settled ? nearest : inLane,
                                    isWalled ? std::optional(size_t(wall - steps.begin())) : std::nullopt,
                                    lanes.busLanesAt);
        if (plan.moves || !plan.blocked.empty())
            tried = trace(steps, start.along, end, &plan);
        // Why not take a route that ends farther from the goal: where the goal cannot be reached this search
        // returns the route that gets nearest, where the Web's finds none and keeps the route before (a
        // right turn banned off the only way to the goal ended the route at the junction).
        const float gap = distance(tried.path.back(), goal);
        const bool isFarther =
            attempt > 0 && gap >= Route::arrivalRadius && gap > distance(route.path.back(), goal);
        if (isFarther)
            break;
        route = std::move(tried);
        route.laneTurns = std::move(turns);
        route.rightHeld = plan.rightHeld;
        route.busHeld = plan.busHeld;
        route.laneBlocked = !plan.blocked.empty() || plan.crossesAtStart;
        const bool endsFallback = isWalled && plan.leftmostEnd < steps.size();
        route.leftmostEnd = endsFallback ? steps[plan.leftmostEnd] : Step{};
        if (!route.laneBlocked)
            break;
        bool isNew = false;
        for (const size_t at : plan.blocked) {
            const bool hasNext = at + 1 < steps.size();
            if (!hasNext)
                continue;
            const Move move{key(steps[at]), key(steps[at + 1])};
            const bool known = std::find(bannedMoves.begin(), bannedMoves.end(), move) != bannedMoves.end();
            if (known)
                continue;
            bannedMoves.push_back(move);
            isNew = true;
        }
        if (!isNew)
            break;
    }
    return route;
}

Route Graph::follow(Point p, Point dir, float metres, float y, bool continuous, std::optional<int> layer,
                    std::optional<RuleClock> busLanesAt) const {
    const auto start = routeStart(*this, p, dir, y, 45, layer);
    if (!start)
        return {};
    if (continuous && !through[start.step.edge][slot(start.step)])
        return {};
    vector<Step> steps{start.step};
    float remaining = metres + start.along;
    for (int k = 0; k < 250; ++k) {
        const auto tail = steps.back();
        const auto& r = roads[tail.edge];
        if (r.length() >= remaining)
            break;
        const auto next = continuous ? through[tail.edge][slot(tail)] : continuation(*this, tail, false);
        if (!next)
            break;
        remaining -= r.length();
        steps.push_back(next);
    }
    const float end = std::min(remaining, roads[steps.back().edge].length());
    auto route = trace(steps, start.along, end);
    if (!busLanesAt)
        return route;
    // The autopilot's way with no destination keeps out of the bus lanes in force as a planned route does
    // (decision 1 of the law port makes no exception for it): the lane plan on its turns, taken only where it
    // keeps out of one. Why not the plan everywhere: elsewhere this way is drawn in the leftmost lanes as
    // before, the right lane before a turn included, which no destination asks for. Along a 専用通行帯 in
    // force the pilot with no destination was booked after 6.7 s in the leftmost lane (b10 review).
    auto turns = routeTurns(*this, route);
    const float inLane = laneAtSide(roads[start.step.edge], start.step.sign, start.side);
    const float nearest = std::round(inLane);
    const bool settled = std::abs(inLane - nearest) < laneSettledShare;
    const auto plan = planLanes(*this, steps, start.along, end, turns, settled ? nearest : inLane,
                                std::nullopt, busLanesAt);
    if (plan.busHeld.empty())
        return route;
    auto planned = trace(steps, start.along, end, &plan);
    planned.laneTurns = std::move(turns);
    planned.rightHeld = plan.rightHeld;
    planned.busHeld = plan.busHeld;
    return planned;
}
} // namespace tokyo
