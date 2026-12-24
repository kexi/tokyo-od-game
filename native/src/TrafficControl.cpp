#include "City.hpp"
#include "StreetRules.hpp"
#include <queue>
#include <set>

namespace tokyo {
namespace {
struct Timing {
    int main, side, yellow, allRed, flash, walk, clearance;
    int sideStart() const { return main + yellow + allRed; }
    int pedStart() const { return sideStart() + side + yellow + allRed; }
    int period() const { return pedStart() + walk + clearance; }
};
constexpr Timing regular{rules::TWO_PHASE_main,
                         rules::TWO_PHASE_side,
                         rules::TWO_PHASE_yellow,
                         rules::TWO_PHASE_allRed,
                         rules::TWO_PHASE_pedFlash,
                         0,
                         0};
constexpr Timing diagonal{rules::SCRAMBLE_main,     rules::SCRAMBLE_side,     rules::SCRAMBLE_yellow,
                          rules::SCRAMBLE_allRed,   rules::SCRAMBLE_pedFlash, rules::SCRAMBLE_walk,
                          rules::SCRAMBLE_clearance};

bool majorPhase(const Signal& signal, Point dir) {
    return std::abs(dot(dir, signal.axis)) >= std::numbers::sqrt2_v<float> * .5f;
}
float timeLeft(const Signal& signal, Point dir, double seconds, bool walking) {
    const auto& t = signal.scramble ? diagonal : regular;
    const auto phase = std::fmod(std::max(seconds, 0.) + signal.offset, t.period());
    const bool major = majorPhase(signal, dir);
    const bool scramble = signal.scramble && walking;
    const int start = scramble ? t.pedStart() : major ? 0 : t.sideStart();
    const int duration = walking ? int(signal.walkDuration(dir)) : major ? t.main : t.side;
    return phase < start ? -float(t.period()) : float(start + duration - phase);
}

struct Link {
    Step step;
    float start = 0;
};
using ApproachPath = vector<Link>;
ApproachPath approachPath(const Graph& graph, Step outward) {
    ApproachPath result;
    float travelled = 0;
    while (travelled < 70) {
        const auto& r = graph.roads[outward.edge];
        if (r.layer() != 0 || r.closed() || !r.lanes(-outward.sign))
            break;
        result.push_back({outward, travelled});
        travelled += r.length();
        const auto& next = graph.nodes[r.endNode(outward.sign)];
        if (next.out.size() != 2)
            break;
        const auto link = next.out[next.out[0].edge == outward.edge ? 1 : 0];
        const bool sameStreet =
            dot(r.direction(outward.sign), graph.roads[link.edge].direction(link.sign)) > .7f;
        if (!sameStreet)
            break;
        outward = link;
    }
    return result;
}

// A junction can straddle several vector-tile fragments. A stop line belongs to the approaching
// carriageway, before the crosswalk. The short internal links have no additional line or controller.
struct Siting {
    Graph& graph;
    std::span<Crossing> walks;
    std::span<const Point> marks;
    Grid crossings{32}, paint{32};
    explicit Siting(Graph& g, std::span<Crossing> w, std::span<const Point> m)
        : graph(g), walks(w), marks(m) {
        for (size_t i = 0; i < walks.size(); ++i)
            crossings.add(int(i), walks[i].a, walks[i].b);
        for (size_t i = 0; i < marks.size(); ++i)
            paint.add(int(i), marks[i], marks[i]);
    }
    void insert(const Stop& stop) {
        bool duplicate = false;
        graph.stopGrid.visit(stop.line, 4, [&](int i) {
            const auto& other = graph.stops[i];
            const bool sameLane =
                dot(other.dir, stop.dir) > .94f && other.covers(stop.line) && stop.covers(other.line);
            if (sameLane && distance(stop.line, other.line) < 4)
                duplicate = true;
        });
        if (duplicate)
            return;
        graph.stopGrid.add(int(graph.stops.size()), stop.line, stop.line);
        graph.stops.push_back(stop);
    }
    float setback(const Node& node, Point d, float width, float clearance) const {
        const float reach = clearance + 20;
        float back = clearance + 5;
        crossings.visit(node.p, reach, [&](int i) {
            const auto& c = walks[i];
            if (std::abs(dot(c.direction(), d)) > .56f)
                return;
            const auto target = nearest(node.p, c.a, c.b);
            const auto delta = node.p - target;
            const float along = dot(delta, d);
            const bool across =
                along >= 0 && along < reach && std::abs(dot(delta, left(d))) < width * .5f + .8f;
            if (across)
                back = std::max(back, along + rules::CROSSING_STOP_BACK_M);
        });
        float painted = reach + 1;
        paint.visit(node.p, reach, [&](int index) {
            const Point delta = node.p - marks[index];
            const float along = dot(delta, d), side = -dot(delta, left(d));
            const bool upstream = along >= 2 && along < painted && side >= -.35f && side <= width * .58f;
            if (upstream && along >= back - 2.f)
                painted = along;
        });
        return painted <= reach ? painted : back;
    }
    void approach(const Node& node, Step leg) {
        const auto& first = graph.roads[leg.edge];
        const auto d = first.direction(-leg.sign);
        const auto path = approachPath(graph, leg);
        if (path.empty())
            return;
        const auto& last = path.back();
        const auto& end = graph.roads[last.step.edge];
        const auto& far = graph.nodes[end.endNode(last.step.sign)];
        const float maximum = last.start + end.length();
        const bool internal = node.signal >= 0 && far.signal == node.signal && maximum <= rules::BOX_LINK;
        float clearance = 2;
        for (auto road : node.out) {
            const auto& other = graph.roads[road.edge];
            if (other.layer() != 0 || std::abs(dot(d, other.direction())) > .9f)
                continue;
            clearance = std::max(clearance, other.laneSpan() * .5f);
        }
        const bool mandatory = node.signal < 0 && first.stop(-leg.sign);
        const float back = internal    ? maximum
                           : mandatory ? std::min(maximum - .45f, clearance + 2.f)
                                       : setback(node, d, first.width, clearance);
        if (!internal && (back < 1 || back > maximum - .35f))
            return;
        for (auto [step, start] : path) {
            auto& r = graph.roads[step.edge];
            const auto local = clamp(back - start, 0.f, r.length());
            auto& trim = step.sign > 0 ? r.trimStart : r.trimEnd;
            if (!mandatory)
                trim = std::max(trim, local);
            if (internal || back > start + r.length())
                continue;
            const auto dir = r.direction(-step.sign);
            const float width = r.laneWidth(-step.sign) * r.lanes(-step.sign);
            const auto p = r.start(step.sign) - dir * local + left(dir) * ((r.laneSpan() - width) * .5f);
            insert({p, dir, width, node.signal, mandatory, node.p, clearance + 1.f, {step.edge, -step.sign}});
            return;
        }
    }
    void midblock(Point site) {
        int best = -1;
        float gap = rules::CROSSING_MATCH_M;
        crossings.visit(site, gap, [&](int i) {
            const auto& c = walks[i];
            const float d = distance(site, nearest(site, c.a, c.b));
            if (c.signal < 0 && d < gap) {
                best = i;
                gap = d;
            }
        });
        if (best < 0)
            return;
        auto& c = walks[best];
        const auto m = graph.locate(c.center(), rules::CROSSING_ON_ROAD_M, left(c.direction()));
        if (!m)
            return;
        const auto& r = graph.roads[m.step.edge];
        if (r.layer() != 0 || std::abs(dot(r.direction(), c.direction())) > .5f)
            return;
        c.signal = int(graph.signals.size());
        graph.signals.push_back({m.p, r.direction(), random01(seedAt(m.p)) * regular.period()});
        for (int side : {1, -1}) {
            if (!r.lanes(side))
                continue;
            const auto d = r.direction(side);
            const float w = r.laneWidth(side) * r.lanes(side);
            const auto p = m.p - d * rules::CROSSING_STOP_BACK_M + left(d) * ((r.laneSpan() - w) * .5f);
            insert({p, d, w, c.signal, false, m.p, 3.5f, {}});
        }
    }
};
} // namespace

Lamp Signal::lamp(Point dir, double seconds) const {
    const auto remaining = timeLeft(*this, dir, seconds, false);
    if (remaining > 0)
        return Lamp::Green;
    const auto& t = scramble ? diagonal : regular;
    return remaining > -t.yellow ? Lamp::Yellow : Lamp::Red;
}
WalkLight Signal::walk(Point dir, double seconds) const {
    const auto remaining = timeLeft(*this, dir, seconds, true);
    if (remaining <= 0)
        return WalkLight::Stop;
    const auto& t = scramble ? diagonal : regular;
    return remaining <= t.flash ? WalkLight::Flash : WalkLight::Go;
}
float Signal::walkDuration(Point dir) const {
    return scramble ? diagonal.walk : majorPhase(*this, dir) ? regular.main : regular.side;
}
float Signal::walkLeft(Point dir, double seconds) const {
    return walk(dir, seconds) == WalkLight::Go ? timeLeft(*this, dir, seconds, true) : 0;
}
float Signal::cycle() const {
    return float((scramble ? diagonal : regular).period());
}

int Signal::longestCycle() {
    return std::max(regular.period(), diagonal.period());
}

void Graph::keepLights(const Graph& before) {
    Grid near(40);
    for (size_t i = 0; i < before.signals.size(); ++i)
        near.add(int(i), before.signals[i].p, before.signals[i].p);
    for (auto& signal : signals) {
        // A junction's middle moves by its streets' own shift between two surveys, a few metres at most.
        float gap = 8;
        const Signal* same = nullptr;
        near.visit(signal.p, gap, [&](int i) {
            const auto& old = before.signals[size_t(i)];
            const float d = distance(old.p, signal.p);
            if (d >= gap || old.scramble != signal.scramble)
                return;
            gap = d;
            same = &old;
        });
        if (!same)
            continue;
        signal.offset = same->offset;
        signal.axis = same->axis;
    }
}
void Graph::controls(std::span<const SignalSite> lights, const Ring& stopSigns, std::span<Crossing> crossings,
                     std::span<const Point> painted) {
    using namespace rules;
    Grid junctions(40);
    for (size_t i = 0; i < nodes.size(); ++i) {
        const auto& n = nodes[i];
        const bool ground = n.junction() && roads[n.out.front().edge].layer() == 0;
        if (ground)
            junctions.add(int(i), n.p, n.p);
    }
    std::set<int> tagged;
    Ring midblock, scrambles;
    for (auto [p, flags] : lights) {
        if (flags & rules::scramble)
            scrambles.push_back(p);
        const bool single = (flags & crossing) && (flags & awayFromJunction);
        if (single)
            midblock.push_back(p);
        if (single || (flags & crossingOnly))
            continue;
        float gap = SIGNAL_SNAP_M;
        int best = -1;
        junctions.visit(p, gap, [&](int j) {
            const float dist = distance(nodes[j].p, p);
            if (dist >= gap)
                return;
            gap = dist;
            best = j;
        });
        if (best >= 0)
            tagged.insert(best);
    }
    // Cluster the signalled nodes first. An untagged intermediate link must never steal the
    // controller of the next junction. The distances come from the shared trafficControl rules.
    vector<vector<int>> groups;
    for (int root : tagged) {
        if (nodes[root].signal >= 0)
            continue;
        const int number = int(groups.size());
        auto& members = groups.emplace_back();
        nodes[root].signal = number;
        members.push_back(root);
        for (size_t i = 0; i < members.size(); ++i) {
            const Point p = nodes[members[i]].p;
            junctions.visit(p, CLUSTER, [&](int j) {
                if (nodes[j].signal >= 0 || !tagged.contains(j) || distance(p, nodes[j].p) >= CLUSTER)
                    return;
                nodes[j].signal = number;
                members.push_back(j);
            });
        }
    }
    for (auto& members : groups) {
        const int number = int(signals.size());
        const Point origin = nodes[members.front()].p;
        Point center{}, axis{0, 1};
        float widest = 0;
        uint32_t seed = UINT32_MAX;
        for (size_t i = 0; i < members.size(); ++i) {
            const auto& n = nodes[members[i]];
            center += n.p;
            seed = std::min(seed, seedAt(n.p));
            for (auto leg : n.out) {
                const auto& first = roads[leg.edge];
                if (first.layer() != 0)
                    continue;
                if (first.width > widest) {
                    widest = first.width;
                    axis = first.direction();
                }
                float travelled = 0;
                while (travelled <= BOX_LINK) {
                    const auto& r = roads[leg.edge];
                    travelled += r.length();
                    if (r.layer() != 0 || travelled > BOX_LINK)
                        break;
                    const int end = r.endNode(leg.sign);
                    auto& other = nodes[end];
                    if (other.signal >= 0 || distance(origin, other.p) > BOX_RADIUS)
                        break;
                    if (other.junction()) {
                        other.signal = number;
                        members.push_back(end);
                        break;
                    }
                    if (other.out.size() != 2)
                        break;
                    leg = other.out[other.out[0].edge == leg.edge ? 1 : 0];
                }
            }
        }
        Signal signal{center / float(members.size()), axis, 0};
        signal.scramble = std::any_of(scrambles.begin(), scrambles.end(),
                                      [&](Point p) { return distance(signal.p, p) < PED_LIGHT_REACH_M; });
        signal.offset = random01(seed) * signal.cycle();
        signals.push_back(signal);
    }
    for (auto& c : crossings) {
        const auto mid = c.center();
        float nearest = PED_LIGHT_REACH_M;
        junctions.visit(mid, nearest, [&](int j) {
            const auto& n = nodes[j];
            const float gap = distance(mid, n.p);
            if (n.signal < 0 || gap >= nearest)
                return;
            nearest = gap;
            c.signal = n.signal;
        });
    }
    for (auto p : stopSigns) {
        const auto m = locate(p, 9);
        if (!m)
            continue;
        auto& r = roads[m.step.edge];
        if (r.layer() != 0)
            continue;
        const bool atEnd = distance(r.b, p) < distance(r.a, p);
        if (nodes[atEnd ? r.to : r.from].signal < 0)
            (atEnd ? r.stopForward : r.stopBack) = true;
    }
    Siting siting(*this, crossings, painted);
    for (const auto& n : nodes)
        for (auto leg : n.out) {
            const auto& r = roads[leg.edge];
            const bool controlsEntry = n.signal >= 0 || r.stop(-leg.sign);
            if (controlsEntry && r.lanes(-leg.sign) > 0 && r.layer() == 0)
                siting.approach(n, leg);
        }
    for (auto p : midblock)
        siting.midblock(p);
}
} // namespace tokyo
