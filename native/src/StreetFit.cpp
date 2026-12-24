#include "City.hpp"
#include "StreetRules.hpp"
#include <map>
#include <set>

namespace tokyo {
namespace {
using namespace rules;
bool atGrade(const Road& road) {
    return road.layer() == 0 && !road.bridge && !road.underground;
}
// A street the fit may measure and lay out. The web's are laid on PLATEAU's carriageway already: they are
// only kept off the pavements and the islands (WebFit).
bool groundRoad(const Road& road) {
    return atGrade(road) && road.web < 0;
}
struct Measurement {
    float offset = 0, width = 0, median = 0;
    vector<float> conflicts{};
    // Whether a lane lies on a pavement or an island as the street stands (a web street's only).
    bool onWalk = false;
};
float middle(vector<float>& data) {
    std::sort(data.begin(), data.end());
    return .5f * (data[(data.size() - 1) / 2] + data[data.size() / 2]);
}

enum Mask : uint8_t { Paved = 1, Island = 2, Junction = 4, Walk = 8 };

// Project each boundary onto a cross-section once. Testing every ring at every 25 cm
// would repeatedly walk the same long PLATEAU outlines, including their inner holes.
class Sections {
    std::span<const Polygon> areas;
    Grid grid{24};
    vector<Box> boxes;
    vector<unsigned> visited;
    unsigned stamp = 0;
    vector<float> cuts;
    vector<uint8_t> cells;
    int center = 0;
    bool haveRoad = false;
    void mark(int id, Point p, Point dir, float reach) {
        const bool duplicate = visited[id] == stamp;
        if (duplicate)
            return;
        visited[id] = stamp;
        const bool outside = !boxes[id].contains(p, reach);
        if (outside)
            return;
        const auto& area = areas[id];
        cuts.clear();
        for (const auto& ring : area.rings) {
            const bool degenerate = ring.size() < 3;
            if (degenerate)
                continue;
            Point a = ring.back() - p;
            float da = dot(a, dir);
            for (const auto& point : ring) {
                const Point b = point - p;
                const float db = dot(b, dir);
                const bool crosses = (da > 0) != (db > 0);
                if (crosses)
                    cuts.push_back(dot(mix(a, b, da / (da - db)), left(dir)));
                a = b;
                da = db;
            }
        }
        std::sort(cuts.begin(), cuts.end());
        const uint8_t mask = area.kind == Feature::Carriageway ? Paved
                             : area.kind == Feature::Island    ? Island
                             : area.kind == Feature::Walk      ? Walk
                                                               : Junction;
        auto index = [&](float lateral) {
            return clamp(center + int(std::ceil(lateral / FIT_ACROSS)), 0, int(cells.size()));
        };
        for (size_t i = 1; i < cuts.size(); i += 2) {
            const int begin = index(cuts[i - 1]), end = index(cuts[i]);
            for (int j = begin; j < end; ++j)
                cells[j] |= mask;
        }
    }
    static std::array<int, 2> limits(const Graph& graph, const Road& road, Point p, float reach) {
        const auto dir = road.direction();
        const auto parallel = std::cos(PARALLEL_DEGREES * rad);
        std::array<float, 2> limit{reach, reach};
        graph.edges.visit(p, reach * 2, [&](int id) {
            const auto& other = graph.roads[id];
            const bool joined = road.from == other.from || road.from == other.to || road.to == other.from ||
                                road.to == other.to;
            if (joined || !atGrade(other))
                return;
            const auto delta = nearest(p, other.a, other.b) - p;
            const bool alongside = squared(delta) <= 4 * reach * reach &&
                                   std::abs(dot(dir, other.direction())) >= parallel &&
                                   std::abs(dot(delta, other.direction())) < 1.75f;
            // The index includes further pieces of this road, cut at 18 m for the elevation profile.
            if (!alongside)
                return;
            const float across = dot(delta, left(dir));
            auto& cap = limit[across < 0];
            cap = std::min(cap, std::abs(across) * .5f);
        });
        return {int(limit[0] / FIT_ACROSS), int(limit[1] / FIT_ACROSS)};
    }
    std::optional<Measurement> sample(const Graph& graph, const Road& road, Point p, int& count) {
        const auto dir = road.direction();
        const auto reach = road.envelope() * .5f + FIT_SEEK_EXTRA;
        center = int(reach / FIT_ACROSS);
        cells.assign(2 * center + 1, 0);
        ++stamp;
        grid.visit(p, reach, [&](int id) { mark(id, p, dir, reach); });
        const bool junction = cells[center] & Junction;
        if (junction)
            return {};
        ++count;
        const auto [l, r] = limits(graph, road, p, reach);
        int start = center + 1;
        for (int d = 0; d <= std::max(l, r); d++) {
            const bool onLeft = d <= l && (cells[center + d] & Paved);
            const bool onRight = d <= r && (cells[center - d] & Paved);
            if (onLeft || onRight) {
                start = onLeft ? d : -d;
                break;
            }
        }
        const bool missing = start > center;
        if (missing)
            return {};
        int island = 0;
        auto walk = [&](int sign, int limit) {
            int lastPaved = start, pending = 0;
            for (int at = start + sign; at * sign <= limit; at += sign) {
                const auto cell = cells[center + at];
                const bool paved = cell & Paved;
                if (paved) {
                    island += std::exchange(pending, 0);
                    lastPaved = at;
                    continue;
                }
                const bool median = cell & Island;
                if (!median)
                    break;
                ++pending;
            }
            return (lastPaved + sign * .5f) * FIT_ACROSS;
        };
        const float outer = walk(1, l), inner = walk(-1, r);
        return Measurement{(outer + inner) / 2, outer - inner, island * FIT_ACROSS};
    }

    // Nine 25 cm samples span the car and a small margin on both sides.
    static constexpr int bodyCells = 4;
    static vector<float> spread(const vector<float>& penalty, size_t samples) {
        vector<float> conflicts(penalty.size());
        for (int j = 0; j < int(penalty.size()); ++j) {
            for (int k = -bodyCells; k <= bodyCells; ++k)
                conflicts[j] += penalty[clamp(j + k, 0, int(penalty.size()) - 1)];
            conflicts[j] /= float(samples);
        }
        return conflicts;
    }

  public:
    explicit Sections(std::span<const Polygon> polygons)
        : areas(polygons), boxes(areas.size()), visited(areas.size()) {
        for (size_t i = 0; i < areas.size(); ++i) {
            const auto& area = areas[i];
            const bool relevant = area.kind == Feature::Carriageway || area.kind == Feature::Junction ||
                                  area.kind == Feature::Island || area.kind == Feature::Walk;
            if (!relevant || area.rings.empty())
                continue;
            haveRoad |= area.kind == Feature::Carriageway;
            boxes[i] = bounds(area.rings.front());
            grid.add(int(i), boxes[i].lo, boxes[i].hi);
        }
    }
    bool empty() const { return !haveRoad; }
    // What lies across a piece of a web street, as fit() reads it, with no line of its own to follow. Why not
    // fit(): the web's pieces are as short as its curves ask, and its line is kept unless a lane is in the
    // way of something, so a piece needs no share of samples to be believed.
    std::optional<Measurement> across(const Graph& graph, const Road& road) {
        const auto inset = [&](int node) {
            return graph.nodes[size_t(node)].junction() ? float(FIT_END_SKIP) : 0.f;
        };
        const float begin = inset(road.from), usable = road.length() - begin - inset(road.to);
        if (usable <= 0)
            return {};
        const int n = std::max(1, int(std::round(usable / FIT_STEP)));
        vector<float> widths, medians, penalty, walks;
        int count = 0;
        for (int i = 0; i < n; ++i) {
            const auto p = road.a + road.direction() * (begin + usable * (float(i) + .5f) / float(n));
            const auto row = sample(graph, road, p, count);
            if (!row)
                continue;
            widths.push_back(row->width);
            medians.push_back(row->median);
            penalty.resize(cells.size());
            walks.resize(cells.size());
            for (size_t j = 0; j < cells.size(); ++j) {
                const bool footway = cells[j] & (Walk | Island), roadway = cells[j] & (Paved | Junction);
                walks[j] += footway ? 1.f : 0.f;
                penalty[j] += footway ? 4.f : roadway ? 0.f : .35f;
            }
        }
        if (widths.empty())
            return {};
        Measurement out{0, middle(widths), middle(medians), spread(penalty, widths.size())};
        const int last = int(walks.size()) - 1;
        for (const int sign : {-1, 1})
            for (int lane = 0; lane < road.lanes(sign); ++lane) {
                const float at = road.laneOffset(sign, lane) * float(sign);
                const int j = clamp(int(std::round(float(last) * .5f + at / FIT_ACROSS)), 0, last);
                for (int k = -bodyCells; k <= bodyCells; ++k)
                    out.onWalk |= walks[size_t(clamp(j + k, 0, last))] > 0;
            }
        return out;
    }
    std::optional<Measurement> fit(const Graph& graph, const Road& road) {
        const float usable = road.length() - 2 * FIT_END_SKIP;
        const int n = int(std::round(usable / FIT_STEP));
        const bool eligible = groundRoad(road) && n + 1 >= FIT_MIN_SAMPLES;
        if (!eligible)
            return {};
        vector<float> offsets, widths, medians, penalty;
        int count = 0;
        for (int i = 0; i <= n; ++i) {
            const auto p = road.a + road.direction() * (FIT_END_SKIP + usable * i / n);
            const auto row = sample(graph, road, p, count);
            if (!row)
                continue;
            offsets.push_back(row->offset);
            widths.push_back(row->width);
            medians.push_back(row->median);
            penalty.resize(cells.size());
            for (size_t j = 0; j < cells.size(); ++j) {
                const bool footway = cells[j] & (Walk | Island);
                const bool roadway = cells[j] & (Paved | Junction);
                penalty[j] += footway ? 4.f : roadway ? 0.f : .35f;
            }
        }
        const bool covered = count >= FIT_MIN_SAMPLES && offsets.size() >= FIT_COVERED * count;
        if (!covered)
            return {};
        const float offset = middle(offsets);
        const auto last = offsets.size() - 1;
        const float range = offsets[9 * last / 10] - offsets[last / 10];
        const bool reliable =
            range <= FIT_SPREAD && std::abs(offset) <= std::min(float(FIT_MAX_SHIFT), road.envelope() * .5f);
        if (!reliable)
            return {};
        return Measurement{std::abs(offset) < FIT_MIN_SHIFT ? 0.f : offset, middle(widths), middle(medians),
                           spread(penalty, offsets.size())};
    }
};

// A shared node must have one displacement even when the arms of a junction
// have different normals. Fit only the across-road component measured on each arm.
struct Constraint {
    float xx = 0, xz = 0, zz = 0;
    Point target{};
    float radius = FIT_MAX_SHIFT;
    bool pinned = false;
    void add(const Road& road, const std::optional<Measurement>& fit) {
        pinned |= !atGrade(road);
        radius = std::min(radius, road.envelope() * .5f);
        const Point n = left(road.direction());
        const float weight = fit ? 1.f : .15f;
        xx += weight * n.x * n.x;
        xz += weight * n.x * n.z;
        zz += weight * n.z * n.z;
        if (fit)
            target += n * fit->offset;
    }
    Point capped(Point v) const {
        const float d = length(v);
        return d > radius ? v * (radius / d) : v;
    }
    Point solve(Point neighbors, float weight) const {
        if (pinned)
            return {};
        const auto b = target + neighbors;
        const float u = xx + weight, v = zz + weight;
        return capped(Point{v * b.x - xz * b.z, u * b.z - xz * b.x} / (u * v - xz * xz));
    }
};
struct Link {
    int a, b;
    float allowed;
};
vector<Point> displacements(const Graph& graph, const vector<Constraint>& constraints) {
    const auto& nodes = graph.nodes;
    vector<Point> shifts(nodes.size()), next(nodes.size());
    for (int iteration = 0; iteration < 16; ++iteration) {
        float change = 0;
        for (size_t i = 0; i < nodes.size(); ++i) {
            Point neighbors{};
            float weight = .015f;
            for (const auto step : nodes[i].out) {
                const auto& road = graph.roads[step.edge];
                const float scale = 2.f / std::max(1.f, road.length());
                weight += scale;
                neighbors += shifts[road.endNode(step.sign)] * scale;
            }
            next[i] = constraints[i].solve(neighbors, weight);
            change = std::max(change, squared(next[i] - shifts[i]));
        }
        next.swap(shifts);
        const bool stable = change < 1e-6f;
        if (stable)
            break;
    }
    // Limit the rate at which the adjustment enters/leaves the original street.
    // Short pieces next to a ramp must fade too, including where the surface is missing.
    const float slope = std::tan(SLOPE_DEGREES * rad);
    vector<Link> links;
    links.reserve(graph.roads.size());
    for (const auto& r : graph.roads)
        links.push_back({r.from, r.to, slope * r.length()});
    for (int iteration = 0; iteration < 96; ++iteration) {
        float worst = 0;
        for (const auto [a, b, allowed] : links) {
            const Point delta = shifts[b] - shifts[a];
            const float d = length(delta);
            const bool smooth = d <= allowed;
            if (smooth)
                continue;
            worst = std::max(worst, d - allowed);
            const Point correction = delta * ((d - allowed) / d);
            const float share = constraints[a].pinned ? 0.f : constraints[b].pinned ? 1.f : .5f;
            shifts[a] = constraints[a].capped(shifts[a] + correction * share);
            shifts[b] = constraints[b].capped(shifts[b] - correction * (1 - share));
        }
        const bool stable = worst < .0001f;
        if (stable)
            break;
    }
    return shifts;
}
void applyWidth(Road& road, const Measurement& fit) {
    const float target = std::min(road.envelope(), fit.width);
    const bool divided = road.forward && road.backward;
    const float median = divided ? std::max(fit.median, road.median) : 0;
    const float directions = divided ? 2 : 1;
    road.originalWidth = road.width;
    road.originalMedian = road.median;
    if (road.estimatedLanes) {
        const float parking = reserveParking ? parkingBand : 0.f;
        const int count = int(((target - median - road.shoulders()) / directions - parking) / COUNTED_LANE);
        road.forward = road.forward ? std::max(road.forward, count) : 0;
        road.backward = road.backward ? std::max(road.backward, count) : 0;
    }
    // A narrow survey can be a parking bay. It must not erase a recorded traffic lane.
    const float floor = directions * std::max(road.forward, road.backward) * narrowestLane + road.shoulders();
    road.width = std::max(target, std::min(floor + road.median, road.width));
    road.median = std::min(median, std::max(0.f, road.width - floor));
    road.fitted = true;
}

// The middle of the road polygon can fall inside a divider, especially on a street
// with a parking band on just one side. Prefer a slightly narrower lane or a small
// lateral adjustment over putting part of a car on the divider or footway.
void optimizeOutline(Road& road, Measurement& fit, std::optional<float> fixed) {
    const bool surveyed = road.surveyWidth > 0 && !fit.conflicts.empty();
    if (!surveyed)
        return;
    const auto originalMedian = road.median;
    const float limit = std::min(float(FIT_MAX_SHIFT), road.envelope() * .5f);
    const float shift = fixed.value_or(fit.offset);
    const int extent = fixed ? 0 : int(FIT_SPREAD / FIT_ACROSS);
    const float first = std::min(laneWidth, road.laneWidth(road.forward ? 1 : -1));
    const int n = road.forward + road.backward;
    const float medianRoom =
        road.width - road.shoulders() - 2 * std::max(road.forward, road.backward) * narrowestLane;
    const bool canHaveMedian = road.forward && road.backward && medianRoom > 0 && fit.median > 0;
    const int count = canHaveMedian ? int(std::min(medianRoom, fit.median + 1.f) / .5f) : 0;
    const int last = int(fit.conflicts.size()) - 1;
    auto conflict = [&](float lateral) {
        const float index = clamp(last * .5f + lateral / FIT_ACROSS, 0.f, float(last));
        const int begin = int(index);
        return mix(fit.conflicts[begin], fit.conflicts[std::min(begin + 1, last)], index - begin);
    };
    float best = 1e9f, preferred = shift, width = first, divider = originalMedian;
    const float saved = road.paintWidth;
    for (int i = -extent; i <= extent; ++i) {
        const float offset = shift + i * FIT_ACROSS;
        const bool tiny = std::abs(offset) < FIT_MIN_SHIFT && offset != 0;
        const bool skip = !fixed && (std::abs(offset) > limit || tiny);
        if (skip)
            continue;
        for (int m = -1; m <= count; ++m) {
            road.median = m < 0 ? originalMedian : .5f * m;
            for (int w = 0; w <= 2; ++w) {
                road.paintWidth = std::min(first, std::max(narrowestLane, first - w * .25f));
                const float adjustment = offset - shift;
                const float narrow = first - road.paintWidth;
                const float resize = road.median - originalMedian;
                float score = adjustment * adjustment + narrow * narrow * n + resize * resize * .25f;
                const bool costsMore = score >= best;
                if (costsMore)
                    continue;
                for (int sign : {-1, 1})
                    for (int j = 0; j < road.lanes(sign); ++j)
                        score += conflict(offset + road.laneOffset(sign, j) * sign);
                const bool better = score < best;
                if (better) {
                    best = score;
                    preferred = offset;
                    width = road.paintWidth;
                    divider = road.median;
                }
            }
        }
    }
    road.median = fixed ? divider : originalMedian;
    road.paintWidth = fixed ? width : saved;
    fit.offset = preferred;
}

// The web's streets kept off the pavements and the islands. The web lays a whole street, junction to
// junction, on the middle of PLATEAU's carriageway, and leaves it on GSI's line where that wanders by more
// than 1.5 m on the way, so an island or a bay beside it can lie under a lane. A street none of whose lanes
// touches either is left as it is. The others take one section from end to end (a narrower lane, a divider
// where an island stands), so the painted lines run on without a step, and each piece moves aside by what it
// needs; the nodes between them are eased as the native ones (displacements).
struct WebLayout {
    float lane = 0, median = 0, width = 0;
};
class WebFit {
    vector<Road>& roads;
    std::span<const std::optional<Measurement>> fits;
    vector<int> pieces;

    void set(Road& road, const WebLayout& layout) const {
        road.paintWidth = layout.lane;
        road.median = layout.median;
        road.width = layout.width;
    }
    static float conflict(const Measurement& fit, float lateral) {
        const int last = int(fit.conflicts.size()) - 1;
        const float index = clamp(float(last) * .5f + lateral / FIT_ACROSS, 0.f, float(last));
        const int begin = int(index);
        return mix(fit.conflicts[size_t(begin)], fit.conflicts[size_t(std::min(begin + 1, last))],
                   index - float(begin));
    }
    // Why more than in proportion: where the lanes are wider than the carriageway, two kerb lanes each a
    // little over their kerbs leave a car more room than one lane half on the pavement.
    static constexpr float wholeLane = 9;
    static float cost(const Road& road, const Measurement& fit, float offset, float most) {
        float sum = offset * offset;
        for (const int sign : {-1, 1})
            for (int lane = 0; lane < road.lanes(sign) && sum < most; ++lane) {
                const float c = conflict(fit, offset + road.laneOffset(sign, lane) * float(sign));
                sum += c * (1 + c / wholeLane);
            }
        return sum;
    }
    // The way aside that suits a piece best in the section it has now, and what it costs.
    static std::pair<float, float> aside(const Road& road, const Measurement& fit) {
        const int reach = int(std::min(float(FIT_MAX_SHIFT), road.envelope() * .5f) / FIT_ACROSS);
        float best = cost(road, fit, 0, std::numeric_limits<float>::max()), at = 0;
        for (int i = 1; i <= reach; ++i)
            for (const int side : {-1, 1}) {
                const float offset = float(side * i) * FIT_ACROSS;
                const float c = cost(road, fit, offset, best);
                if (c >= best)
                    continue;
                best = c;
                at = offset;
            }
        return {at, best};
    }
    // The section over the street that costs least: `shiftCost` says what a piece costs in it.
    template <class ShiftCost> WebLayout choose(ShiftCost shiftCost) const {
        const auto& first = roads[size_t(pieces.front())];
        const WebLayout own{first.paintWidth, first.median, first.width};
        vector<float> widths;
        for (const int id : pieces)
            if (fits[size_t(id)])
                widths.push_back(fits[size_t(id)]->width);
        const float room = std::max(own.width, std::min(first.envelope(), middle(widths)));
        const int directions = first.forward && first.backward ? 2 : 1;
        const int each = std::max(first.forward, first.backward), lanes = directions * each;
        vector<float> medians{own.median};
        for (float m = .5f; directions == 2 && each > 1 && m <= float(MEDIAN_MOST); m += .5f)
            if (float(lanes) * narrowestLane + m + first.shoulders() <= room)
                medians.push_back(m);
        WebLayout best = own;
        float least = std::numeric_limits<float>::max();
        for (const float median : medians)
            for (int step = 0; step <= 2; ++step) {
                const float lane = std::min(own.lane, std::max(narrowestLane, own.lane - float(step) * .25f));
                const float span = float(lanes) * lane + median + first.shoulders();
                if (median != own.median && span > room)
                    continue;
                const WebLayout layout{lane, median, std::max(own.width, span)};
                const float narrow = own.lane - lane, resize = median - own.median;
                const float change = narrow * narrow * float(lanes) + resize * resize * .25f;
                float sum = 0;
                for (const int id : pieces) {
                    auto road = roads[size_t(id)];
                    set(road, layout);
                    const auto& fit = fits[size_t(id)];
                    sum += road.length() * (change + (fit ? shiftCost(id, road, *fit) : 0.f));
                    if (sum >= least)
                        break;
                }
                if (sum >= least)
                    continue;
                least = sum;
                best = layout;
            }
        return best;
    }

  public:
    WebFit(vector<Road>& all, std::span<const std::optional<Measurement>> measured, vector<int> ids)
        : roads(all), fits(measured), pieces(std::move(ids)) {}
    // Where each piece wants to go in the best section for the street.
    void propose(vector<float>& offsets) const {
        const auto layout =
            choose([](int, const Road& road, const Measurement& fit) { return aside(road, fit).second; });
        for (const int id : pieces) {
            const auto& fit = fits[size_t(id)];
            if (!fit)
                continue;
            auto road = roads[size_t(id)];
            set(road, layout);
            offsets[size_t(id)] = aside(road, *fit).first;
        }
    }
    // The section for where the pieces came to lie, `shift` aside.
    void settle(std::span<const float> shift) const {
        const auto layout = choose([&](int id, const Road& road, const Measurement& fit) {
            return cost(road, fit, shift[size_t(id)], std::numeric_limits<float>::max());
        });
        for (const int id : pieces) {
            auto& road = roads[size_t(id)];
            road.webSpan = road.laneSpan();
            road.webMedian = road.median;
            set(road, layout);
        }
    }
};
} // namespace

void resolveLanes(Road& road, float surveyWidth, LaneEvidence evidence) {
    using namespace rules;
    const bool oneWay = evidence.direction != 0;
    const bool mappedWidth = evidence.width > 2;
    const float sidewalks = surveyWidth >= PAVED_FROM ? 2 * pavementWidth : 0;
    const float room = mappedWidth ? std::min(surveyWidth, evidence.width) : surveyWidth - sidewalks;
    const int directions = oneWay ? 1 : 2;
    const float available = (room - 2 * shoulder) / directions;
    const int fitting = std::max(1, int(available / narrowestLane));
    const int along = evidence.forward ? evidence.forward : evidence.backward;
    const int against = evidence.backward ? evidence.backward : evidence.forward;
    const int total = along + against;
    const int most = std::max(along, against);
    const bool jartic = evidence.jartic > 0;
    const bool listed = evidence.jartic == 0;
    int f = 1, b = 1;
    road.estimatedLanes = !jartic && (listed || !total);
    if (jartic) {
        const auto count = evidence.jartic;
        const bool closerToTotal = total && std::abs(count - total) <= std::abs(count - most);
        const bool exceedsOneSide = count * JARTIC_TOTAL_TEST > available + shoulder + 1;
        const bool bothWays = !oneWay && (closerToTotal || exceedsOneSide);
        f = b = bothWays ? (count + 1) / 2 : count;
    } else if (listed) {
        f = b = clamp(int(available / laneWidth), 2, JARTIC_BLANK_MOST);
    } else if (total) {
        f = oneWay ? most : along;
        b = oneWay ? most : against;
    }
    road.surveyWidth = surveyWidth;
    road.forward = evidence.direction < 0 ? 0 : std::min(fitting, f);
    road.backward = evidence.direction > 0 ? 0 : std::min(fitting, b);
    road.timedOneWay = oneWay && evidence.timedOneWay;
    const auto n = std::max(road.forward, road.backward);
    const float span = directions * n * laneWidth + 2 * shoulder;
    const float implied = std::min(float(MEDIAN_MOST), evidence.separation - shoulder - n * laneWidth);
    road.median = oneWay ? 0.f : clamp(implied, 0.f, std::max(0.f, room - span));
    road.width = std::min(room, span + road.median);
}

void Graph::fitStreets(std::span<const Polygon> pavement) {
    Sections sections(pavement);
    if (sections.empty())
        return;
    vector<std::optional<Measurement>> fits;
    fits.reserve(roads.size());
    std::map<int, vector<int>> streets;
    std::set<int> touching;
    for (auto& r : roads) {
        const bool isWeb = r.web >= 0;
        auto measured = !isWeb       ? sections.fit(*this, r)
                        : atGrade(r) ? sections.across(*this, r)
                                     : std::nullopt;
        if (isWeb && atGrade(r)) {
            streets[r.web].push_back(int(fits.size()));
            if (measured && measured->onWalk)
                touching.insert(r.web);
        }
        if (measured && !isWeb) {
            applyWidth(r, *measured);
            optimizeOutline(r, *measured, {});
        }
        fit.matched += int(measured && !isWeb);
        fits.push_back(std::move(measured));
    }
    const bool none = fit.matched == 0 && touching.empty();
    if (none)
        return;
    vector<WebFit> asides;
    vector<float> offsets(roads.size());
    for (const int street : touching) {
        asides.emplace_back(roads, fits, streets[street]);
        asides.back().propose(offsets);
    }
    vector<Constraint> constraints(nodes.size());
    for (size_t i = 0; i < roads.size(); ++i) {
        const auto& r = roads[i];
        // A web street stays where the web laid it, or goes the way aside it needs.
        const auto wanted = r.web >= 0 ? std::optional(Measurement{offsets[i]}) : fits[i];
        for (int id : {r.from, r.to})
            constraints[id].add(r, wanted);
    }
    // The nine tiles' border keeps still: beyond it nothing tells what a street moved there would meet (on
    // 台場青海線 it was a pier of the viaduct beside it).
    for (const auto& r : roads)
        for (const int id : {r.from, r.to}) {
            const auto& out = nodes[size_t(id)].out;
            constraints[size_t(id)].pinned |= r.web >= 0 && std::ranges::any_of(out, [&](Step step) {
                                                  return roads[size_t(step.edge)].web < 0;
                                              });
        }
    const auto shifts = displacements(*this, constraints);
    for (size_t i = 0; i < nodes.size(); ++i) {
        nodes[i].adjustment = shifts[i];
        nodes[i].p += shifts[i];
        nodes[i].radius = 0;
        fit.maxShift = std::max(fit.maxShift, length(shifts[i]));
    }
    vector<float> moved(roads.size());
    for (size_t i = 0; i < roads.size(); ++i) {
        const auto& r = roads[i];
        const auto mean = (shifts[size_t(r.from)] + shifts[size_t(r.to)]) * .5f;
        moved[i] = dot(mean, left(r.direction()));
    }
    for (const auto& street : asides)
        street.settle(moved);
    edges = Grid(48);
    for (size_t i = 0; i < roads.size(); ++i) {
        auto& r = roads[i];
        const bool isWeb = r.web >= 0;
        r.fitShift = isWeb ? r.fitShift + moved[i] : moved[i];
        fit.shifted += int(!isWeb && std::abs(r.fitShift) >= FIT_MIN_SHIFT);
        if (fits[i] && !isWeb)
            optimizeOutline(r, *fits[i], r.fitShift);
        r.a = nodes[r.from].p;
        r.b = nodes[r.to].p;
        for (int id : {r.from, r.to})
            nodes[id].radius = std::max(nodes[id].radius, r.width * .5f);
        edges.add(int(i), r.a, r.b);
    }
}
} // namespace tokyo
