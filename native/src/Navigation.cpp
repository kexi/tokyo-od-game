#include "City.hpp"
#include <queue>
#include <unordered_set>

namespace tokyo {
namespace {
// A tile boundary can cut a line between two surveyed vertices. Split before snapping endpoints,
// otherwise a side street (or a neighbouring tile) can be drawn connected but never routed into.
vector<Road> split(const vector<Road>& raw) {
    vector<vector<float>> cuts(raw.size(), {0, 1});
    Grid lines(48);
    for (size_t i = 0; i < raw.size(); ++i) {
        const auto& r = raw[i];
        const Point u = r.b - r.a;
        const float len = length(u);
        if (len < 0.35f || len > 4000)
            continue;
        if (!r.deck) {
            std::unordered_set<int> seen;
            auto intersect = [&](int j) {
                if (!seen.insert(j).second)
                    return;
                const auto& s = raw[j];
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
            segments.push_back(std::move(r));
        }
    }
    return segments;
}
int slot(Step step) {
    return step.sign > 0 ? 0 : 1;
}
Step continuation(const Graph& graph, Step tail, bool continuous) {
    const auto& r = graph.roads[tail.edge];
    const auto& n = graph.nodes[r.endNode(tail.sign)];
    Step next;
    float best = -2;
    for (const auto& option : n.out) {
        const auto& road = graph.roads[option.edge];
        if (option.edge == tail.edge || !road.lanes(option.sign) || road.closed)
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
            if (!road.lanes(sign) || road.closed)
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
} // namespace

void Graph::build(vector<Road> segments, std::span<const SignalSite> lights, const Ring& stopSigns,
                  std::span<Crossing> crossings, std::span<const Point> painted,
                  std::span<const Polygon> pavement) {
    *this = Graph{};
    Grid corners(8);
    vector<float> levels;
    vector<bool> decks;
    auto insertNode = [&](Point p, float y, bool deck) {
        int found = -1;
        float distanceLimit = deck ? 0.62f : 1.75f;
        corners.visit(p, 2, [&](int i) {
            const auto d = distance(p, nodes[i].p);
            if (deck != decks[i] || d >= distanceLimit || std::abs(y - levels[i]) > 1.8f)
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
        decks.push_back(deck);
        corners.add(i, p, p);
        return i;
    };
    std::unordered_set<uint64_t> paired;
    for (auto& r : split(segments)) {
        r.from = insertNode(r.a, r.y0, r.deck);
        r.to = insertNode(r.b, r.y1, r.deck);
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
    // Foot of a ramp may share a street in plan view. Only an actual foot at grade can join it.
    for (size_t i = 0; i < nodes.size(); ++i) {
        auto& node = nodes[i];
        if (!decks[i] || node.out.size() != 1)
            continue;
        int best = -1;
        float range = 12;
        corners.visit(node.p, range, [&](int j) {
            if (decks[j] || nodes[j].out.empty() || std::abs(levels[i] - levels[j]) > 1.7f)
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
    linkThroughRoads(*this);
    controls(lights, stopSigns, crossings, painted);
}

Match Graph::locate(Point p, float reach, Point facing, float y, bool preferGround) const {
    Match best;
    float score = 1e9f;
    edges.visit(p, reach, [&](int i) {
        const auto& r = roads[i];
        const auto q = nearest(p, r.a, r.b);
        const float d = distance(q, p);
        if (d > reach)
            return;
        const float vertical = preferGround ? (r.deck ? 1000.f : 0.f) : std::abs(r.height(q) - y) * 2.6f;
        const float alignment = dot(facing, r.direction());
        const int sign = (r.backward && alignment < 0) || !r.forward ? -1 : 1;
        const auto dir = r.direction(sign);
        const float cost = d + vertical + 3.5f * (length(facing) - std::abs(alignment));
        if (cost >= score)
            return;
        score = cost;
        best = {{i, sign}, q, d, distance(q, r.start(sign)), dot(p - q, left(dir))};
    });
    return best;
}

void Route::append(Point p) {
    const auto d = path.empty() ? 0 : distance(p, path.back());
    if (!path.empty() && d < .03f)
        return;
    at.push_back(length() + d);
    path.push_back(p);
}
Point Route::sample(float s) const {
    if (path.empty())
        return {};
    if (s <= 0)
        return path.front();
    if (s >= length())
        return path.back();
    const auto i = size_t(std::upper_bound(at.begin(), at.end(), s) - at.begin());
    return mix(path[i - 1], path[i], (s - at[i - 1]) / (at[i] - at[i - 1]));
}
float Route::project(Point p, float lower, float upper) const {
    float best = 1e20f, result = 0;
    for (size_t i = 1; i < path.size(); ++i) {
        if (at[i] < lower || at[i - 1] > upper)
            continue;
        const auto f = fraction(p, path[i - 1], path[i]);
        const auto d = squared(p - mix(path[i - 1], path[i], f));
        if (d < best) {
            best = d;
            result = mix(at[i - 1], at[i], f);
        }
    }
    return result;
}

Route Graph::trace(const vector<Step>& steps, float start, float end) const {
    Route route;
    if (steps.empty())
        return route;
    route.steps = steps;
    struct Leg {
        const Road* road;
        int sign;
        float at, from, to;
        Point dir;
        float offset;
        float finish() const { return at + to - from; }
        Point sample(float s) const { return road->lanePoint(sign, from + clamp(s - at, 0.f, to - from)); }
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
        legs.push_back({&r, s, total, from, to, r.direction(s), r.laneOffset(s)});
        total += to - from;
    }
    if (legs.empty())
        return {};
    route.append(legs.front().sample(0));
    // A junction often spans several very short road fragments. Trim the entrance and exit by
    // distance along the street, so an inside lane cannot fold backwards at a fragment boundary.
    struct Bend {
        float begin, end;
    };
    vector<Bend> bends;
    for (size_t i = 1; i < legs.size(); ++i) {
        const auto& a = legs[i - 1];
        const auto& b = legs[i];
        const float turn = 1 - dot(a.dir, b.dir);
        const float shift = std::abs(a.offset - b.offset);
        if (turn < .013f && shift < .18f)
            continue;
        const float trim =
            clamp(std::sqrt(turn) * (7.f + std::max(a.offset, b.offset)) + std::min(4.f, shift * 1.8f), 2.25f,
                  16.f);
        const float before = std::max(0.f, b.at - trim), after = std::min(total, b.at + trim);
        if (!bends.empty() && before <= bends.back().end && after - bends.back().begin < 39.f) {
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
            route.append(legs[j].sample(legs[j].finish()));
            ++j;
        }
        const auto a = legs[j].sample(bend.begin), u = legs[j].dir;
        while (j + 1 < legs.size() && legs[j].finish() < bend.end)
            ++j;
        const auto b = legs[j].sample(bend.end), v = legs[j].dir;
        route.append(a);
        const float span = distance(a, b);
        const float handle = span * (.33f + .068f * (1 - dot(u, v)));
        const auto c = a + u * handle, d = b - v * handle;
        const int count = std::max(2, int(std::ceil(span / 1.2f)));
        for (int k = 1; k <= count; k++) {
            const float h = float(k) / count;
            route.append(mix(mix(mix(a, c, h), mix(c, d, h), h), mix(mix(c, d, h), mix(d, b, h), h), h));
        }
    }
    for (; j < legs.size(); ++j)
        route.append(legs[j].sample(legs[j].finish()));
    return route;
}

Route Graph::plan(Point p, Point dir, Point goal, float y) const {
    auto start = locate(p, 60, dir, y, false);
    if (!start)
        return {};
    const auto& initial = roads[start.step.edge];
    const int source = initial.endNode(start.step.sign);
    vector<Step> previous(nodes.size());
    vector<float> cost(nodes.size(), std::numeric_limits<float>::max());
    using Pair = std::pair<float, int>;
    std::priority_queue<Pair, vector<Pair>, std::greater<Pair>> queue;
    cost[source] = 0;
    queue.emplace(0, source);
    Step last = start.step;
    float end = start.along;
    float gap = distance(p, goal);
    int via = -1;
    auto consider = [&](Step step, int from, float begin) {
        const auto& road = roads[step.edge];
        const auto a = road.lanePoint(step.sign, begin), b = road.lanePoint(step.sign, road.length());
        const float t = fraction(goal, a, b);
        const float distanceTo = distance(mix(a, b, t), goal) + (road.deck ? 30.f : 0.f);
        if (distanceTo >= gap)
            return;
        last = step;
        gap = distanceTo;
        end = mix(begin, road.length(), t);
        via = from;
    };
    consider(start.step, -1, start.along);
    while (!queue.empty()) {
        const auto [score, i] = queue.top();
        queue.pop();
        if (cost[i] < score)
            continue;
        const Step incoming = i == source ? start.step : previous[i];
        const auto forward = roads[incoming.edge].direction(incoming.sign);
        for (auto step : nodes[i].out) {
            const auto& r = roads[step.edge];
            if (!r.lanes(step.sign) || r.closed)
                continue;
            const bool uTurn = step.edge == incoming.edge;
            if (uTurn ||
                (dot(forward, r.direction(step.sign)) < -.78f && (r.noUturn || roads[incoming.edge].noUturn)))
                continue;
            const int next = r.endNode(step.sign);
            const float bend = 1 - dot(forward, r.direction(step.sign));
            const float weight = r.length() * 50 / r.limit + 9.f * bend + (nodes[i].signal >= 0 ? 5.f : 0.f);
            consider(step, i, 0);
            if (score + weight >= cost[next])
                continue;
            previous[next] = step;
            cost[next] = score + weight;
            queue.emplace(cost[next], next);
        }
    }
    if (gap >= distance(p, goal) - 1)
        return {};
    vector<Step> steps;
    if (via >= 0) {
        steps.push_back(last);
        for (int i = via; i != source;) {
            const Step back = previous[i];
            if (!back || steps.size() > nodes.size())
                return {};
            steps.push_back(back);
            i = roads[back.edge].endNode(-back.sign);
        }
    }
    steps.push_back(start.step);
    std::reverse(steps.begin(), steps.end());
    return trace(steps, start.along, end);
}

Route Graph::follow(Point p, Point dir, float metres, float y, bool continuous) const {
    const auto start = locate(p, 45, dir, y, false);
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
    return trace(steps, start.along, std::min(remaining, roads[steps.back().edge].length()));
}
} // namespace tokyo
