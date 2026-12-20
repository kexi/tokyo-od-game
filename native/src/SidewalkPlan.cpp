#include "City.hpp"
#include "StreetChains.hpp"

// 歩道の計画 (knowledge/sidewalk-rules.md, Web: src/world/sidewalkPlan.ts). PLATEAU LOD2 draws the
// 歩道部 of the roads it surveys. A street it does not survey (most of the 23 wards' side streets)
// takes a 歩道 by the rule of 構造令 第11条: a carriageway of 5.5 m or more has one on each side,
// 3.5 m on a 国道・都道 or a carriageway of BUSY_CARRIAGEWAY_M, else 2 m. A planned 歩道 is cut where
// it would lie on another street's carriageway or LOD2's road areas, where another carriageway runs
// alongside just past it (a 中央帯), within a junction's clearance, where a building stands, and where
// PLATEAU's own 歩道 lies within reach. The pieces become ordinary Walk polygons, so kerbs, crossing
// cut-downs, tactile blocks, walkers and street furniture treat them as they treat PLATEAU's.
//
// Not ported: the LOD1 band (the Mac edition does not load PLATEAU LOD1 roads) and JARTIC 81's
// 自転車歩行者道 width (the regulation is not in the Mac edition's street data).
namespace tokyo {
namespace {
const float alongSin = std::sin(float(rules::PLAN_ALONG_DEGREES) * pi / 180);

bool groundStreet(const Road& r) {
    return r.layer() == 0 && r.elevation == 0 && !r.bridge && !r.tunnel && !r.underground && !r.deck &&
           !r.underpass && !r.waterDeck && !r.closed();
}
// One street between junctions is drawn as one strip. The graph cuts streets into short pieces.
bool sameStreet(const Road& a, const Road& b) {
    return groundStreet(b) && std::abs(a.width - b.width) < .01f && a.guideClass == b.guideClass &&
           a.fitted == b.fitted;
}

// The kerb of the widest street crossing at a junction, the straight-on continuation left out
// (Web: junctionClearance in roadMarkings.ts).
float clearance(const Graph& graph, const Chain& chain, bool atEnd) {
    const int node = atEnd ? chain.last : chain.first;
    const auto& n = graph.nodes[node];
    if (!n.junction())
        return 0;
    const int own = atEnd ? chain.roads.back() : chain.roads.front();
    const auto into = atEnd ? unit(chain.points.back() - chain.points[chain.points.size() - 2])
                            : unit(chain.points.front() - chain.points[1]);
    int through = -1;
    float best = std::cos(float(rules::THROUGH_DEGREES) * pi / 180);
    for (const auto& step : n.out) {
        if (step.edge == own)
            continue;
        const auto& o = graph.roads[step.edge];
        const auto out = o.from == node ? o.direction() : -o.direction();
        const float straightness = dot(out, into);
        if (straightness > best) {
            best = straightness;
            through = step.edge;
        }
    }
    float widest = 0;
    for (const auto& step : n.out)
        if (step.edge != own && step.edge != through)
            widest = std::max(widest, graph.roads[step.edge].width);
    if (widest == 0)
        widest = graph.roads[own].width;
    return widest * .5f + rules::JUNCTION_CLEAR_M;
}

class Planner {
    City& city;
    const Graph& graph;
    vector<int> owner;
    int current = -1;

  public:
    explicit Planner(City& c) : city(c), graph(c.graph), owner(c.graph.roads.size(), -1) {}

    // Whether q is on another street's carriageway, or within KEEP_OFF of it. Given `along`, only a
    // carriageway running within 30° of it counts: a side street's end just past the 歩道 is a
    // junction's mouth, not a 中央帯 (Web PR #334).
    bool onOtherLanes(Point q, std::optional<Point> along = {}) const {
        bool hit = false;
        graph.edges.visit(q, rules::PLAN_OTHER_LOOK + 12, [&](int id) {
            if (hit || owner[id] == current)
                return;
            const auto& o = graph.roads[id];
            if (o.layer() != 0 || o.underground || o.deck)
                return;
            if (along && std::abs(cross(o.direction(), *along)) > alongSin)
                return;
            hit = distance(q, nearest(q, o.a, o.b)) < o.width * .5f + rules::PLAN_KEEP_OFF;
        });
        return hit;
    }
    static bool surveyedRoad(std::optional<Feature::Kind> kind) {
        return kind == Feature::Carriageway || kind == Feature::Junction || kind == Feature::Island;
    }
    static bool surveyedWalk(std::optional<Feature::Kind> kind) {
        return kind == Feature::Walk || kind == Feature::Island;
    }
    bool open(Point q, std::optional<Feature::Kind> kind) const {
        return kind != Feature::Water && !city.nearCut(q) && !city.inBuilding(q, city.ground(q));
    }

    struct Result {
        vector<Polygon> pieces;
        vector<SidewalkEnd> ends;
        vector<std::array<Point, 2>> backs;
        float metres = 0;
    };
    Result plan(const Box& area) {
        Result result;
        auto list = chains(graph, groundStreet, sameStreet);
        for (size_t c = 0; c < list.size(); ++c)
            for (int id : list[c].roads)
                owner[id] = int(c);
        for (size_t c = 0; c < list.size(); ++c) {
            const auto& chain = list[c];
            const auto& road = graph.roads[chain.roads.front()];
            const bool inside = std::any_of(chain.points.begin(), chain.points.end(),
                                            [&](Point p) { return area.contains(p); });
            // A street fitted to LOD2's carriageway is surveyed: a side with no 歩道部 has none.
            if (!inside || road.fitted || road.width < rules::CENTRE_MIN_WIDTH)
                continue;
            const bool busy = road.guideClass <= 1 || road.width >= rules::BUSY_CARRIAGEWAY_M;
            const float width = busy ? rules::pavementWidth : rules::PAVEMENT_WIDTH_OTHER;
            current = int(c);
            plan(chain, road.width * .5f, width, result);
        }
        return result;
    }

  private:
    void plan(const Chain& chain, float edge, float width, Result& result) const {
        // The centreline every metre, for the fold check: on the inside of a sharp bend the offset
        // folds back over the street's own lanes.
        Grid line(rules::PLAN_FOLD_CELL);
        Ring centre;
        for (int t = 0; float(t) <= chain.length(); ++t) {
            const auto p = chain.sample(float(t));
            line.add(int(centre.size()), p, p);
            centre.push_back(p);
        }
        const auto offOwn = [&](Point q) {
            bool off = true;
            line.visit(q, rules::PLAN_FOLD_CELL,
                       [&](int i) { off &= distance(centre[i], q) >= edge - rules::PLAN_KEEP_OFF; });
            return off;
        };
        const float len = chain.length();
        const float clearFrom = clearance(graph, chain, false);
        const float clearTo = len - clearance(graph, chain, true);
        const int n = std::max(1, int(std::round(len / rules::PLAN_STEP)));
        const float step = len / n;
        for (int side : {1, -1}) {
            const auto at = [&](float s, float off) {
                return chain.sample(s) + left(chain.direction(s)) * (side * off);
            };
            const auto clearAt = [&](float s) {
                for (int k = 0; (k + .5f) * rules::PLAN_ACROSS < width; ++k) {
                    const auto q = at(s, edge + (k + .5f) * rules::PLAN_ACROSS);
                    const auto kind = city.surfaceAt(q);
                    if (!offOwn(q) || surveyedRoad(kind) || onOtherLanes(q) || !open(q, kind))
                        return false;
                }
                // Another carriageway just past it: the side faces a 中央帯 or a road alongside.
                const auto dir = chain.direction(s);
                for (int off = 1; off <= rules::FACING_GAP; ++off)
                    if (onOtherLanes(at(s, edge + width + float(off)), dir))
                        return false;
                return true;
            };
            vector<char> bounds(n + 1), clear(n);
            for (int i = 0; i <= n; ++i)
                bounds[i] = clearAt(std::min(i * step, len - .01f));
            for (int i = 0; i < n; ++i) {
                const float s = (i + .5f) * step;
                if (s < clearFrom || s > clearTo)
                    continue;
                // On LOD2's carriageway, or PLATEAU's own 歩道 within reach: the side is PLATEAU's.
                bool plateau = surveyedRoad(city.surfaceAt(chain.sample(s)));
                for (int k = 0; (k + .5f) * rules::PLAN_ACROSS < rules::PLAN_PLATEAU_REACH && !plateau; ++k)
                    plateau = surveyedWalk(city.surfaceAt(at(s, edge + (k + .5f) * rules::PLAN_ACROSS)));
                clear[i] = !plateau && bounds[i] && bounds[i + 1] && clearAt(s);
            }
            for (int i = 0; i < n;) {
                if (!clear[i]) {
                    ++i;
                    continue;
                }
                int j = i;
                while (j + 1 < n && clear[j + 1])
                    ++j;
                const float from = i == 0 ? 0 : i * step;
                const float to = j == n - 1 ? len : (j + 1) * step;
                i = j + 1;
                if (to - from < rules::SHORTEST_RUN)
                    continue;
                result.metres += to - from;
                for (float s : {from, to}) {
                    const auto dir = chain.direction(s);
                    result.ends.push_back({chain.sample(s), left(dir) * float(side),
                                           dir * (s == from ? -1.f : 1.f), edge, width});
                }
                // In pieces of at most PLAN_PIECE m: a long strip's box holds many points to test.
                const int pieces = int(std::ceil((to - from) / rules::PLAN_PIECE));
                for (int k = 0; k < pieces; ++k) {
                    const float a = mix(from, to, float(k) / pieces),
                                b = mix(from, to, float(k + 1) / pieces);
                    const int count = std::max(1, int(std::ceil((b - a) / rules::PLAN_STEP)));
                    Ring ring;
                    for (int m = 0; m <= count; ++m)
                        ring.push_back(at(mix(a, b, float(m) / count), edge));
                    for (int m = count; m >= 0; --m) {
                        ring.push_back(at(mix(a, b, float(m) / count), edge + width));
                        if (m < count)
                            result.backs.push_back({ring[ring.size() - 2], ring.back()});
                    }
                    // The run's two ends meet the ground the same way: the paving the crossing
                    // step lowers there slopes down to it instead of standing on a kerb.
                    if (k == pieces - 1)
                        result.backs.push_back({ring[count], ring[count + 1]});
                    if (k == 0)
                        result.backs.push_back({ring.back(), ring.front()});
                    result.pieces.push_back({Feature::Walk, {std::move(ring)}});
                }
            }
        }
    }
};
} // namespace

bool City::sidewalkBack(Point a, Point b) const {
    const auto mid = (a + b) * .5f;
    bool found = false;
    backGrid.visit(mid, 0, [&](int i) {
        const auto& [p, q] = sidewalkBacks[i];
        found |= distance(mid, nearest(mid, p, q)) < .02f && std::abs(cross(unit(b - a), unit(q - p))) < .02f;
    });
    return found;
}
SidewalkPlanSummary planSidewalks(City& city, const Box& area) {
    auto [pieces, ends, backs, metres] = Planner(city).plan(area);
    for (const auto& back : backs) {
        city.backGrid.add(int(city.sidewalkBacks.size()), back[0], back[1]);
        city.sidewalkBacks.push_back(back);
    }
    const auto count = int(pieces.size());
    // Planned only from the survey: added after the whole plan so no street sees another's plan.
    for (auto& piece : pieces) {
        const auto box = bounds(piece.rings.front());
        city.surfaces.add(int(city.polygons.size()), box.lo, box.hi);
        city.polygons.push_back(std::move(piece));
    }
    // An end that runs on into other paving (the next street's plan, PLATEAU's 歩道) is no end.
    for (const auto& end : ends) {
        const auto beyond = end.center + end.out * (end.edge + end.width * .5f) + end.away * .6f;
        if (!city.onSidewalk(beyond))
            city.sidewalkEnds.push_back(end);
    }
    return {count, metres};
}
} // namespace tokyo
