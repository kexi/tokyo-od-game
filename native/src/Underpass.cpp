#include "City.hpp"
#include "RoadPaint.hpp"
#include <queue>

namespace tokyo {
namespace {
struct Link {
    int end;
    float length;
};
struct Station {
    Point p, dir;
    float width = 0;
    vector<Link> links;
    vector<size_t> branches;
    bool tunnel = false;
    float approach = 1e6f, ground = 0, rim = 0, measured = 0, floor = 1e6f;
};
using SurveyLine = std::function<float(Point)>;

class Profiles {
    vector<Station> stations;
    vector<std::array<int, 2>> links;
    Grid index{12}, boundary{32};
    const std::span<const RoadEdge> edges;
    const SurveyLine& height;

    int insert(Point p, Point dir, float width, bool tunnel) {
        int id = -1;
        index.visit(p, .7f, [&](int i) {
            const auto& s = stations[i];
            const bool same = distance(p, s.p) < .7f && std::abs(dot(dir, s.dir)) > .875f &&
                              std::abs(width - s.width) < std::max(1.5f, width * .45f);
            if (same)
                id = i;
        });
        if (id < 0) {
            id = int(stations.size());
            auto& s = stations.emplace_back();
            s.p = p;
            s.dir = dir;
            s.width = width;
            index.add(id, p, p);
        }
        stations[id].tunnel |= tunnel;
        return id;
    }

    // A road edge must continue along both sides. A single kerb belongs just
    // as often to a nearby side street as to the bank of the cutting.
    float opening(const Road& r) const {
        const auto p = (r.a + r.b) * .5f, dir = r.direction();
        float leftGap = 10, rightGap = 10;
        boundary.visit(p, 10, [&](int i) {
            const auto [a, b] = edges[i];
            if (std::abs(dot(unit(b - a), dir)) < .92f)
                return;
            const auto delta = nearest(p, a, b) - p;
            if (std::abs(dot(delta, dir)) > 1.2f)
                return;
            const float d = dot(delta, left(dir));
            if (d > 3.3f)
                leftGap = std::min(leftGap, d);
            else if (d < -3.3f)
                rightGap = std::min(rightGap, -d);
        });
        const bool pair = std::max(leftGap, rightGap) < 9.9f && std::abs(leftGap - rightGap) < 3.75f;
        return pair ? clamp(leftGap + rightGap - .4f, 7.f, 14.f) : 0.f;
    }
    // Edges above the roof describe the crossing, not the bore. Weight the
    // paired observations along each unbranched approach by length, so a
    // few short fragments cannot add or remove a whole traffic lane.
    void continueWidths(vector<Road>& roads) {
        vector<bool> seen(roads.size());
        vector<size_t> chain;
        vector<std::pair<float, float>> samples;
        for (size_t root = 0; root < roads.size(); ++root) {
            if (!roads[root].underpass || seen[root])
                continue;
            seen[root] = true;
            chain.assign(1, root);
            samples.clear();
            float measured = 0;
            for (size_t j = 0; j < chain.size(); ++j) {
                const auto i = chain[j];
                const auto& r = roads[i];
                const float w = r.underground ? 0 : opening(r);
                if (w > 0) {
                    samples.emplace_back(w, r.length());
                    measured += r.length();
                }
                for (int end : links[i]) {
                    const auto& next = stations[end].branches;
                    if (next.size() != 2)
                        continue;
                    for (size_t other : next) {
                        if (seen[other])
                            continue;
                        seen[other] = true;
                        chain.push_back(other);
                    }
                }
            }
            float width = clamp(roads[root].width, 7.f, 13.f);
            const bool reliable = measured >= 8;
            if (reliable) {
                std::sort(samples.begin(), samples.end());
                float total = 0;
                for (const auto& [w, len] : samples) {
                    total += len;
                    if (2 * total >= measured) {
                        width = w;
                        break;
                    }
                }
            }
            for (size_t i : chain) {
                auto& road = roads[i];
                road.width = width;
                if (road.forward && road.backward && width > 11.8f) {
                    road.forward = road.backward = 2;
                    road.median = .55f;
                    road.paintWidth = 2.85f;
                }
            }
        }
    }
    void profile(Station& s) const {
        const auto d = left(s.dir);
        s.ground = height(s.p);
        s.measured = std::min({s.ground, height(s.p - d * 2), height(s.p + d * 2)});
        auto side = [&](Point n) {
            return std::max({height(s.p + n * 11), height(s.p + n * 14), height(s.p + n * 17)});
        };
        const auto a = side(d), b = side(-d);
        const bool banks = std::abs(a - b) < 2.75f;
        s.rim = banks ? std::max(s.ground, (a + b) * .5f) : s.ground;
    }
    using Entry = std::pair<float, int>;
    using Queue = std::priority_queue<Entry, vector<Entry>, std::greater<Entry>>;
    // Minimum envelope along each connected branch. Using the raw DEM on
    // a tunnel roof would lift the lower road up six metres at a crossing.
    void relax(Queue& queue, float Station::* field, float slope, float maxApproach) {
        while (!queue.empty()) {
            const auto [val, i] = queue.top();
            queue.pop();
            auto& s = stations[i];
            if (val > s.*field || s.approach > maxApproach)
                continue;
            for (auto [end, span] : s.links) {
                auto& next = stations[end];
                const float cost = val + span * slope;
                if (cost >= next.*field)
                    continue;
                next.*field = cost;
                queue.emplace(cost, end);
            }
        }
    }

  public:
    Profiles(std::span<const RoadEdge> edges, const SurveyLine& height) : edges(edges), height(height) {}
    void fit(vector<Road>& roads) {
        const bool hasTunnel =
            std::any_of(roads.begin(), roads.end(), [](const Road& r) { return r.tunnel; });
        if (!hasTunnel)
            return;
        links.resize(roads.size(), {-1, -1});
        for (size_t i = 0; i < roads.size(); ++i) {
            const auto& r = roads[i];
            if (r.deck || r.bridge || r.surveyWidth <= 0)
                continue;
            const int a = insert(r.a, r.direction(), r.surveyWidth, r.tunnel);
            const int b = insert(r.b, r.direction(), r.surveyWidth, r.tunnel);
            if (a == b)
                continue;
            const float d = distance(stations[a].p, stations[b].p);
            links[i] = {a, b};
            stations[a].links.push_back({b, d});
            stations[b].links.push_back({a, d});
        }
        Queue queue;
        for (size_t i = 0; i < stations.size(); ++i) {
            auto& s = stations[i];
            if (s.tunnel) {
                s.approach = 0;
                queue.emplace(0, int(i));
            }
        }
        constexpr float rampLength = 180;
        relax(queue, &Station::approach, 1, rampLength);
        for (size_t i = 0; i < stations.size(); ++i) {
            auto& s = stations[i];
            if (s.approach > rampLength)
                continue;
            profile(s);
            const float depth = s.rim - s.measured;
            const bool evidence = depth > 1.8f;
            if (!evidence)
                continue;
            s.floor = std::max(s.measured, s.rim - 9.f);
            queue.emplace(s.floor, int(i));
        }
        if (queue.empty())
            return;
        relax(queue, &Station::floor, underpassGrade, rampLength);
        for (size_t i = 0; i < stations.size(); ++i) {
            auto& s = stations[i];
            const bool overRoad = s.tunnel && s.floor < s.rim - .7f;
            if (!overRoad)
                continue;
            s.floor = std::min(s.floor, s.rim - 6.1f);
            queue.emplace(s.floor, int(i));
        }
        relax(queue, &Station::floor, underpassGrade, rampLength);
        for (size_t i = 0; i < edges.size(); ++i)
            boundary.add(int(i), edges[i].a, edges[i].b);
        for (size_t i = 0; i < roads.size(); ++i) {
            auto& r = roads[i];
            const auto [u, v] = links[i];
            if (u < 0)
                continue;
            const auto& a = stations[u];
            const auto& b = stations[v];
            const float depth = std::max(a.rim - a.floor, b.rim - b.floor);
            const bool cut = std::max(a.approach, b.approach) <= rampLength && depth > .42f;
            if (!cut)
                continue;
            r.underpass = true;
            r.rim0 = a.rim;
            r.rim1 = b.rim;
            r.y0 = std::min(a.ground, a.floor);
            r.y1 = std::min(b.ground, b.floor);
            r.underground = r.tunnel && std::min(r.rim0 - r.y0, r.rim1 - r.y1) > 4.7f;
            stations[u].branches.push_back(i);
            stations[v].branches.push_back(i);
        }
        continueWidths(roads);
    }
};
} // namespace

void fitUnderpasses(vector<Road>& roads, std::span<const RoadEdge> edges, const SurveyLine& height) {
    Profiles(edges, height).fit(roads);
}

void Graph::joinUnderpasses() {
    const bool needed = std::any_of(roads.begin(), roads.end(), [](const Road& r) { return r.underpass; });
    if (!needed)
        return;
    // Snapping an approach to its street can shorten the last segment or
    // raise its foot. Bound slopes on the final graph, keeping street heights.
    struct Height {
        float ceiling = 1e6f, inverted = 1e6f;
        bool pinned = false;
    };
    vector<Height> heights(nodes.size());
    for (const auto& road : roads) {
        if (!road.underpass)
            continue;
        heights[road.from].ceiling = road.y0;
        heights[road.to].ceiling = road.y1;
    }
    for (const auto& road : roads) {
        if (road.layer() != 0)
            continue;
        for (int id : {road.from, road.to}) {
            auto& h = heights[id];
            if (h.ceiling == 1e6f)
                continue;
            h.inverted = -h.ceiling;
            h.pinned = true;
        }
    }
    auto envelope = [&](float Height::* field) {
        using Item = std::pair<float, int>;
        std::priority_queue<Item, vector<Item>, std::greater<Item>> queue;
        for (size_t i = 0; i < heights.size(); ++i)
            if (heights[i].*field < 1e6f)
                queue.emplace(heights[i].*field, int(i));
        while (!queue.empty()) {
            const auto [value, id] = queue.top();
            queue.pop();
            if (value > heights[id].*field)
                continue;
            for (const auto step : nodes[id].out) {
                const auto& road = roads[step.edge];
                if (!road.underpass)
                    continue;
                auto next = road.endNode(step.sign);
                const auto bound = value + road.length() * underpassGrade;
                if (bound >= heights[next].*field)
                    continue;
                heights[next].*field = bound;
                queue.emplace(bound, next);
            }
        }
    };
    envelope(&Height::ceiling);
    envelope(&Height::inverted);
    auto adjusted = [&](int id, float original) {
        const auto& h = heights[id];
        return h.pinned ? original : std::max(h.ceiling, -h.inverted);
    };
    for (auto& road : roads) {
        if (!road.underpass)
            continue;
        road.y0 = adjusted(road.from, road.y0);
        road.y1 = adjusted(road.to, road.y1);
    }
}

std::array<Point, 4> City::cutOutline(const Road& r) const {
    if (r.deck) {
        using namespace rules;
        // A fixed gap around an embankment exposes the void beneath its slab.
        const float wall = r.tunnel       ? TUNNEL_WALK + TUNNEL_WALL
                           : r.embankment ? PARAPET_WIDTH
                                          : CUT_THICKNESS;
        const float half = r.width * .5f + wall;
        const auto a = streetCorner(graph, r, r.from).across * half;
        const auto b = streetCorner(graph, r, r.to).across * half;
        float from = 0, to = 1;
        const float first = r.rim0 - r.y0, last = r.rim1 - r.y1;
        const bool changes = (first < HOLE_COVER_M) != (last < HOLE_COVER_M);
        if (r.tunnel && changes) {
            const float t = saturate((HOLE_COVER_M - first) / (last - first));
            if (first < last)
                to = t;
            else
                from = t;
        }
        return {mix(r.a + a, r.b + b, from), mix(r.a - a, r.b - b, from), mix(r.a - a, r.b - b, to),
                mix(r.a + a, r.b + b, to)};
    }
    auto side = [&](const Node& n, Point forward) {
        const auto normal = left(r.direction());
        for (auto link : n.out) {
            const auto& other = graph.roads[link.edge];
            const bool foot = n.out.size() == 2 && other.layer() == 0 && !other.bridge;
            if (&other == &r || (!other.underpass && !foot))
                continue;
            const auto u = other.direction(link.sign);
            const float alignment = dot(forward, u);
            if (alignment > -.8f)
                continue;
            const auto bisector = unit(left(forward - u));
            const float cosine = dot(normal, bisector);
            const float span = foot ? other.width * .5f : (r.width + other.width) * .25f;
            return bisector * (span / cosine);
        }
        return normal * (r.width * .5f);
    };
    const auto a = side(graph.nodes[r.from], r.direction()), b = side(graph.nodes[r.to], -r.direction());
    return {r.a + a, r.a - a, r.b - b, r.b + b};
}
namespace {
void subtract(Ring polygon, const std::array<Point, 4>& hole, vector<Ring>& pieces) {
    for (size_t side = 0; side < 4 && polygon.size() >= 3; ++side) {
        const auto a = hole[side], d = hole[(side + 1) % 4] - a;
        Ring within, outside;
        Point p = polygon.back();
        float u = cross(d, p - a);
        for (const auto& q : polygon) {
            const float v = cross(d, q - a);
            const bool crosses = (v > 0) != (u > 0);
            if (crosses) {
                const auto point = mix(p, q, u / (u - v));
                within.push_back(point);
                outside.push_back(point);
            }
            (v > 0 ? outside : within).push_back(q);
            u = v;
            p = q;
        }
        if (outside.size() >= 3)
            pieces.push_back(std::move(outside));
        polygon = std::move(within);
    }
}
} // namespace
bool City::clipGround(std::array<Point, 3> triangle, vector<Ring>& visible) const {
    if (!openCuts)
        return false;
    const auto p = (triangle[0] + triangle[1] + triangle[2]) / 3;
    const float radius =
        std::sqrt(std::max({squared(p - triangle[0]), squared(p - triangle[1]), squared(p - triangle[2])}));
    vector<int> candidates;
    cuts.visit(p, radius, [&](int i) {
        const auto& r = graph.roads[i];
        const bool overlaps =
            r.cutsGround() && distance(p, nearest(p, r.a, r.b)) < radius + r.width * .5f + 3;
        if (overlaps && std::find(candidates.begin(), candidates.end(), i) == candidates.end())
            candidates.push_back(i);
    });
    if (candidates.empty())
        return false;
    visible = {Ring(triangle.begin(), triangle.end())};
    for (int index : candidates) {
        const auto hole = cutOutline(graph.roads[index]);
        vector<Ring> output;
        for (auto& ring : visible) {
            bool separate = false;
            for (size_t k = 0; k < 4 && !separate; ++k) {
                const auto start = hole[k], d = hole[(k + 1) % 4] - start;
                separate =
                    std::all_of(ring.begin(), ring.end(), [&](Point p) { return cross(d, p - start) >= 0; });
            }
            if (separate)
                output.push_back(std::move(ring));
            else
                subtract(std::move(ring), hole, output);
        }
        visible = std::move(output);
        if (visible.empty())
            break;
    }
    return true;
}
namespace {
constexpr float shoulderBlend = 7;
// A fine DEM may sample the trench itself where the expressway compiler
// measured its banks. A surface road there must clear the full roof slab.
float cover(const Road& r, Point p, float margin = 0) {
    using namespace rules;
    const auto q = nearest(p, r.a, r.b);
    const float half = r.width * .5f + TUNNEL_WALK + TUNNEL_WALL;
    const float gap = distance(p, q) - half - margin;
    const bool exposed = r.rim(q) - r.height(q) < HOLE_COVER_M;
    if (gap > shoulderBlend || exposed)
        return -1e6f;
    return r.height(q) + HOLE_COVER_M - std::max(0.f, gap) * .8f;
}
void fitCover(City& city) {
    auto& graph = city.graph;
    vector<float> floor(graph.nodes.size(), -1e6f);
    std::priority_queue<std::pair<float, int>> pending;
    const auto raise = [&](int id, float value) {
        if (floor[id] >= value)
            return;
        floor[id] = value;
        pending.emplace(value, id);
    };
    const auto street = [](const Road& r) { return r.layer() == 0 && !r.bridge && !r.tunnel; };
    for (const auto& road : graph.roads) {
        if (!street(road))
            continue;
        const float half = road.width * .5f;
        const auto center = (road.a + road.b) * .5f;
        city.cuts.visit(center, half + road.length() * .5f, [&](int i) {
            const auto& tunnel = graph.roads[i];
            if (!tunnel.deck || !tunnel.tunnel)
                return;
            const auto onRoad = nearest((tunnel.a + tunnel.b) * .5f, road.a, road.b);
            const float bottom = cover(tunnel, onRoad, half);
            if (bottom <= std::min(road.y0, road.y1))
                return;
            raise(road.from, bottom);
            raise(road.to, bottom);
        });
    }
    // Propagate only the added height. An unrelated peak in the DEM must
    // never create a new ramp or alter a neighbouring network.
    while (!pending.empty()) {
        const auto [y, id] = pending.top();
        pending.pop();
        if (y < floor[id])
            continue;
        for (const auto step : graph.nodes[id].out) {
            const auto& road = graph.roads[step.edge];
            if (!street(road))
                continue;
            const float limit = y - underpassGrade * road.length();
            if (limit > road.height(road.end(step.sign)))
                raise(road.endNode(step.sign), limit);
        }
    }
    for (auto& road : graph.roads) {
        if (!street(road))
            continue;
        road.y0 = std::max(road.y0, floor[road.from]);
        road.y1 = std::max(road.y1, floor[road.to]);
    }
}
} // namespace
void City::indexRoadSurfaces() {
    bool containsTunnel = false;
    for (size_t i = 0; i < graph.roads.size(); ++i) {
        const auto& r = graph.roads[i];
        if (r.deck && r.bridge) {
            const float pad = r.width * .5f + rules::PARAPET_WIDTH;
            viaducts.add(int(i), {std::min(r.a.x, r.b.x) - pad, std::min(r.a.z, r.b.z) - pad},
                         {std::max(r.a.x, r.b.x) + pad, std::max(r.a.z, r.b.z) + pad});
        }
        if (r.elevation > 0) {
            const float pad = r.envelope() * .5f + 2.f;
            streetDecks.add(int(i), {std::min(r.a.x, r.b.x) - pad, std::min(r.a.z, r.b.z) - pad},
                            {std::max(r.a.x, r.b.x) + pad, std::max(r.a.z, r.b.z) + pad});
        }
        const bool street = r.layer() == 0 && !r.bridge && !r.tunnel;
        if (street) {
            const float pad = r.width * .5f + shoulderBlend;
            roadBeds.add(int(i), {std::min(r.a.x, r.b.x) - pad, std::min(r.a.z, r.b.z) - pad},
                         {std::max(r.a.x, r.b.x) + pad, std::max(r.a.z, r.b.z) + pad});
        }
        const bool lowered = r.underpass || (r.deck && (r.underground || r.embankment));
        if (!lowered)
            continue;
        const float reach = std::max(18.f, r.width * .5f + 8);
        cuts.add(int(i), {std::min(r.a.x, r.b.x) - reach, std::min(r.a.z, r.b.z) - reach},
                 {std::max(r.a.x, r.b.x) + reach, std::max(r.a.z, r.b.z) + reach});
        if (r.cutsGround())
            ++openCuts;
        else
            ++coveredCuts;
        if (r.deck) {
            if (r.embankment)
                continue;
            containsTunnel |= r.tunnel;
            const auto a = streetCorner(graph, r, r.from).across, b = streetCorner(graph, r, r.to).across;
            const float inside = r.width * .5f + (r.tunnel ? rules::TUNNEL_WALK : 0);
            const float height = r.tunnel ? rules::TUNNEL_INNER_HEIGHT_M : rules::PARAPET_HEIGHT;
            const float bottom = std::min(r.y0, r.y1), top = std::max(r.y0, r.y1) + height;
            for (float side : {-inside, inside})
                addWall(r.a + a * side, r.b + b * side, bottom, top);
            continue;
        }
        const auto corners = cutOutline(r);
        for (int side : {0, 1}) {
            const float bottom = std::min(r.y0, r.y1);
            const float top = std::min(r.rim0, r.rim1) + (r.underground ? -1.f : .85f);
            if (top > bottom + 1)
                addWall(corners[side], corners[3 - side], bottom, top);
        }
    }
    if (containsTunnel && !survey.terrain.empty())
        fitCover(*this);
}
std::optional<float> City::tunnelRoof(Point p, float height) const {
    std::optional<float> roof;
    cuts.visit(p, 0, [&](int i) {
        const auto& r = graph.roads[i];
        const bool covered = r.underground && (r.underpass || r.tunnel);
        if (!covered)
            return;
        const float width = r.width * .5f + (r.deck ? rules::TUNNEL_WALK : 0.f);
        const auto q = nearest(p, r.a, r.b);
        const bool within = distance(q, p) <= width && std::abs(dot(p - q, r.direction())) < .1f;
        if (!within)
            return;
        const float floor = r.height(q);
        const float y = r.deck ? floor + rules::TUNNEL_INNER_HEIGHT_M : r.rim(q) - .58f;
        if (height >= floor - .15f && height < y)
            roof = y;
    });
    return roof;
}
bool City::nearCut(Point p, float margin) const {
    bool hit = false;
    cuts.visit(p, 0, [&](int i) {
        const auto& r = graph.roads[i];
        if (hit || !r.cutsGround())
            return;
        const auto corners = cutOutline(r);
        for (size_t j = 0; j < corners.size(); ++j) {
            const auto edge = corners[(j + 1) % 4] - corners[j];
            if (cross(edge, p - corners[j]) > margin * length(edge))
                return;
        }
        hit = true;
    });
    return hit;
}
float City::terrainHeight(Point p) const {
    const float source = ground(p);
    float base = source;
    float nearestBank = 1e6f;
    float minimum = -1e6f;
    cuts.visit(p, 0, [&](int i) {
        const auto& r = graph.roads[i];
        if (r.deck) {
            if (r.tunnel && !survey.terrain.empty())
                minimum = std::max(minimum, cover(r, p));
            return;
        }
        const auto q = nearest(p, r.a, r.b);
        const float gap = distance(p, q) - r.width * .5f;
        if (gap > 7 || gap >= nearestBank)
            return;
        nearestBank = gap;
        base = mix(source, r.rim(q), saturate((7 - gap) * .22f));
    });
    // A DEM pixel can contain both the road and the bank of a deep cut.
    // Keep the road bed level across its width, then blend back to the DEM.
    // Elevated roads and bores must never flatten the ground below or above.
    float nearestStreet = 1e6f, pavement = base;
    roadBeds.visit(p, 0, [&](int i) {
        const auto& r = graph.roads[i];
        const auto q = nearest(p, r.a, r.b);
        const float d = distance(p, q);
        const float gap = d - r.width * .5f;
        const float priority = std::max(0.f, gap) + .05f * d;
        if (gap >= shoulderBlend || priority >= nearestStreet)
            return;
        nearestStreet = priority;
        const float t = saturate((shoulderBlend - gap) / 4.f);
        pavement = mix(base, r.height(q), t * t * (3 - 2 * t));
    });
    return std::max(pavement, minimum);
}
} // namespace tokyo
