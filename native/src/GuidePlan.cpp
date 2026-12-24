#include "GuidePlan.hpp"
#include "City.hpp"
#include <set>
#include <string_view>

namespace tokyo {
namespace {
using namespace rules;
constexpr float far = 1e6f;
float angleBetween(Point a, Point b) {
    return float(std::acos(clamp(dot(a, b), -1.f, 1.f)) / rad);
}
bool usable(const Road& road, int sign) {
    return road.layer() == 0 && !road.closed() && !road.tunnel && road.lanes(sign) > 0;
}
struct RouteLabel {
    GuideName street;
    string key, shield;
    int rank;
};
string item(const string& list, size_t index) {
    size_t at = 0;
    for (size_t i = 0; i < index; ++i) {
        const auto next = list.find(';', at);
        if (next == string::npos)
            return {};
        at = next + 1;
    }
    return list.substr(at, list.find(';', at) - at);
}
RouteLabel label(const GuideRoad& route) {
    const auto& ja = route.name.ja;
    const bool street = route.hasStreetName();
    const auto prefix = route.rank == 0 ? "N" : "P";
    const auto id = item(route.refs, 0);
    const bool numbered =
        !id.empty() && route.rank <= 2 && id.find_first_not_of("0123456789") == string::npos;
    return {street ? route.name : GuideName{}, route.refs.empty() ? ja : prefix + route.refs,
            numbered ? prefix + id : "", route.rank};
}

// Vote by surveyed feature, not by the individual line fragments meeting at a crossing.
class RouteIndex {
    struct Line {
        Point a, b;
        int feature;
    };
    vector<RouteLabel> labels;
    vector<Line> lines;
    Grid map{25};
    const Graph& graph;
    vector<int> cache;
    int match(const Road& road) const {
        const float reach = std::min(24.f, road.width * .5f + 6);
        const auto dir = road.direction();
        const auto vote = [&](float t) {
            const auto p = mix(road.a, road.b, t);
            float gap = reach;
            int id = -1;
            map.visit(p, reach, [&](int i) {
                const auto& line = lines[i];
                const bool parallel = std::abs(dot(dir, unit(line.b - line.a))) > std::cos(25 * rad);
                if (!parallel)
                    return;
                const float d = distance(p, nearest(p, line.a, line.b));
                const bool prefer =
                    d < gap || (d == gap && id >= 0 && labels[line.feature].rank < labels[id].rank);
                if (prefer) {
                    gap = d;
                    id = line.feature;
                }
            });
            return id;
        };
        const auto middle = vote(.5f);
        if (road.length() < 20)
            return middle;
        const auto a = vote(.2f), b = vote(.8f);
        return a == b ? a : a == middle || b == middle ? middle : -1;
    }

  public:
    explicit RouteIndex(const City& city) : graph(city.graph), cache(graph.roads.size(), -2) {
        labels.reserve(city.signage.roads.size());
        for (const auto& road : city.signage.roads) {
            const int id = int(labels.size());
            labels.push_back(label(road));
            for (size_t i = 1; i < road.path.size(); ++i) {
                const auto a = road.path[i - 1], b = road.path[i];
                if (a == b)
                    continue;
                map.add(int(lines.size()), a, b);
                lines.push_back({a, b, id});
            }
        }
    }
    RouteLabel get(Step step) {
        auto& id = cache[step.edge];
        const auto& road = graph.roads[step.edge];
        if (id == -2)
            id = match(road);
        return id < 0 ? RouteLabel{{}, {}, {}, road.guideClass} : labels[id];
    }
};
struct ExitPath {
    Ring points;
    float span = 0;
    Point at(float s) const {
        for (size_t i = 1; i < points.size(); ++i) {
            const auto& a = points[i - 1];
            const auto& b = points[i];
            const float len = distance(a, b);
            if (s <= len && len > 0)
                return mix(a, b, s / len);
            s -= len;
        }
        return points.back();
    }
    std::pair<float, float> nearestAlong(Point p) const {
        float dist = far, along = 0, s = 0;
        for (size_t i = 1; i < points.size(); ++i) {
            const auto a = points[i - 1], b = points[i];
            const auto q = nearest(p, a, b);
            const auto d = distance(q, p);
            if (d < dist) {
                dist = d;
                along = s + distance(q, a);
            }
            s += distance(a, b);
        }
        return {dist, along};
    }
};
ExitPath traceExit(const Graph& graph, RouteIndex& routes, Step step, const string& key) {
    ExitPath path;
    std::set<int> seen;
    path.points.push_back(graph.roads[step.edge].start(step.sign));
    while (step && path.span < 2500 && seen.insert(step.edge).second) {
        const auto& road = graph.roads[step.edge];
        path.span += road.length();
        path.points.push_back(road.end(step.sign));
        const auto d = road.direction(step.sign);
        const auto& node = graph.nodes[road.endNode(step.sign)];
        float best = 40;
        Step next;
        for (const auto choice : node.out) {
            const auto& candidate = graph.roads[choice.edge];
            if (choice.edge == step.edge || !usable(candidate, choice.sign))
                continue;
            const float turn = angleBetween(d, candidate.direction(choice.sign));
            if (turn >= 40)
                continue;
            const bool same = !key.empty() && routes.get(choice).key == key;
            const float score = turn - (same ? 15 : 0);
            if (score < best) {
                best = score;
                next = choice;
            }
        }
        step = next;
    }
    return path;
}

struct Branch {
    RouteLabel route;
    ExitPath path;
    Point dir;
    float angle, width;
};
vector<Branch> branches(const Graph& graph, RouteIndex& routes, const Stop& stop, std::span<const int> nodes,
                        Point target) {
    vector<Branch> result;
    for (const int node : nodes) {
        for (const auto step : graph.nodes[node].out) {
            const auto& r = graph.roads[step.edge];
            const auto& other = graph.nodes[r.endNode(step.sign)];
            const bool exits = usable(r, step.sign) && other.signal != stop.signal;
            if (!exits)
                continue;
            auto route = routes.get(step);
            auto path = traceExit(graph, routes, step, route.key);
            const auto delta = path.at(40) - target;
            const auto dir = unit(delta);
            const float angle = float(std::atan2(dot(dir, left(stop.dir)), dot(dir, stop.dir)) / rad);
            if (length(delta) < 1 || std::abs(angle) >= 150)
                continue;
            result.push_back({std::move(route), std::move(path), dir, angle, r.width});
        }
    }
    std::stable_sort(result.begin(), result.end(), [](const Branch& a, const Branch& b) {
        return a.route.rank == b.route.rank ? a.width > b.width : a.route.rank < b.route.rank;
    });
    vector<Branch> arms;
    for (auto& arm : result) {
        const bool duplicate = std::any_of(arms.begin(), arms.end(), [&](const auto& b) {
            const bool same = !arm.route.key.empty() && arm.route.key == b.route.key;
            return std::abs(arm.angle - b.angle) < (same ? 60 : 25);
        });
        if (!duplicate)
            arms.push_back(std::move(arm));
    }
    return arms;
}

bool namedCrossing(const GuideName& name) {
    const auto& text = name.ja;
    const bool tooLong = text.empty() || text.size() > 6 * 3 || name.en.empty();
    if (tooLong)
        return false;
    for (const auto suffix : {"丁目", "前", "入口", "出口", "口", "東", "西", "南", "北", "下", "上", "角",
                              "詰", "側", "裏", "横", "脇", "先"})
        if (text.ends_with(suffix))
            return false;
    for (const auto part :
         {"駅",   "署", "所",   "館",       "院",     "校",     "園",     "場",     "局", "門",
          "神社", "寺", "ビル", "センター", "ホテル", "タワー", "プラザ", "ランプ", "IC", "JCT",
          "０",   "１", "２",   "３",       "４",     "５",     "６",     "７",     "８", "９"})
        if (text.find(part) != string::npos)
            return false;
    return text.find_first_of("0123456789") == string::npos;
}
GuideName english(GuideName name) {
    auto& en = name.en;
    for (const auto suffix : {" Crossing", " Intersection", " Junction"})
        if (en.ends_with(suffix))
            en.resize(en.size() - std::strlen(suffix));
    if (en.ends_with(" Station"))
        en.replace(en.size() - 8, 8, " Sta.");
    if (!en.empty() && name.ja.ends_with("駅") && !en.ends_with("Sta."))
        en += " Sta.";
    if (!en.empty() && name.ja.ends_with("区") && !en.ends_with("City")) {
        if (en.ends_with("-ku"))
            en.resize(en.size() - 3);
        en += " City";
    }
    return name;
}
struct Destination {
    GuideName name;
    float score = far;
    int rank = 0;
};
class Names {
    const GuideNetwork& network;
    const vector<GuidePlace>& places;
    std::set<string> used;
    Point target;
    int approach;

    GuideName expand(GuideName name) const {
        for (const auto* table : {&places, &network.crossings}) {
            if (!name.en.empty())
                break;
            for (const auto& town : *table)
                if (town.name.ja == name.ja) {
                    name.en = town.name.en;
                    break;
                }
        }
        return english(std::move(name));
    }
    const GuideDestination* mapped(const Branch& arm) const {
        const auto& path = arm.path;
        const std::array near{path.points.front(), path.at(30), path.at(60)};
        const GuideDestination* best = nullptr;
        float gap = 45;
        for (const auto& sign : network.mapped) {
            const bool valid = !sign.names.ja.empty() && dot(arm.dir, sign.dir) >= std::cos(40 * rad);
            if (!valid)
                continue;
            for (const auto p : near) {
                const float d = distance(p, sign.p);
                if (d < gap) {
                    best = &sign;
                    gap = d;
                }
            }
        }
        return best;
    }
    vector<Destination> along(const Branch& arm) const {
        const auto& path = arm.path;
        const auto end = path.points.back();
        const auto dir = unit(end - path.at(std::max(0.f, path.span - 200)));
        vector<Destination> choices;
        for (const auto& place : places) {
            const auto dist = distance(place.p, target);
            const bool usablePlace = place.rank && !used.contains(place.name.ja) && dist >= GUIDE_MIN_PLACE &&
                                     dist <= (place.rank == 3 ? GUIDE_MAX_STATION : GUIDE_MAX_PLACE);
            if (!usablePlace)
                continue;
            const auto& shield = arm.route.shield;
            const bool same =
                !shield.empty() && ("," + place.refs + ",").find("," + shield + ",") != string::npos;
            const auto [gap, s] = path.nearestAlong(place.p);
            const bool onRoad = s >= GUIDE_MIN_PLACE && s < path.span - 1 && gap <= (same ? 250 : 120);
            float score = gap + s;
            if (!onRoad) {
                const auto delta = place.p - end;
                const float angle = angleBetween(dir, unit(delta));
                const bool ahead = length(delta) > 1 && angle <= (same ? 60 : 28);
                if (!ahead)
                    continue;
                score = path.span + length(delta) * (same ? 1.f : 1.35f) * (1 + angle / 120);
            }
            choices.push_back({place.name, score, place.rank});
        }
        for (const auto& place : network.crossings) {
            if (used.contains(place.name.ja) || !namedCrossing(place.name))
                continue;
            const auto [gap, s] = path.nearestAlong(place.p);
            if (gap <= 35 && s >= 250)
                choices.push_back({place.name, s, 3});
        }
        std::stable_sort(choices.begin(), choices.end(),
                         [](const auto& a, const auto& b) { return a.score < b.score; });
        return choices;
    }

  public:
    Names(const GuideNetwork& data, const Catalog& catalog, Point center, int rank)
        : network(data), places(catalog.guidePlaces), target(center), approach(rank) {}
    GuideExit exit(const Branch& arm, const RouteLabel& incoming) {
        GuideExit out{};
        out.angle = arm.angle;
        const bool straight = std::abs(arm.angle) < 30;
        const bool sameRoad = straight && arm.route.key == incoming.key;
        if (!sameRoad)
            out.street = arm.route.street;
        if (out.street.ja.empty())
            out.shield = arm.route.shield;
        auto add = [&](GuideName name) {
            if (name.ja.empty() || !used.insert(name.ja).second)
                return;
            auto& field = out.name.ja.empty() ? out.name : out.second;
            field = expand(std::move(name));
        };
        if (const auto* sign = mapped(arm)) {
            const auto& n = sign->names;
            add({item(n.ja, 0), item(n.en, 0)});
            if (straight)
                add({item(n.ja, 1), item(n.en, 1)});
        }
        if (!out.name.ja.empty())
            return out;
        const auto choices = along(arm);
        auto pick = [&](std::initializer_list<int> ranks, const string& skip = "", float reach = far) {
            for (const auto& choice : choices) {
                const bool selected = choice.name.ja != skip && choice.score <= reach &&
                                      std::find(ranks.begin(), ranks.end(), choice.rank) != ranks.end();
                if (selected)
                    return choice;
            }
            return Destination{};
        };
        if (straight && approach <= 1) {
            auto first = [&](const string& skip) {
                return approach == 0 ? pick({1}, skip) : pick({1, 2}, skip);
            };
            auto a = first("");
            auto b = approach == 0 ? pick({2}, a.name.ja) : pick({3}, a.name.ja);
            if (b.name.ja.empty() && approach == 1)
                b = pick({4}, a.name.ja);
            if (a.score < b.score && !b.name.ja.empty()) {
                const auto farther = first(a.name.ja);
                if (!farther.name.ja.empty()) {
                    b = a;
                    a = farther;
                }
            }
            add(a.name);
            add(b.name);
        } else {
            const auto order = arm.route.rank == 0   ? std::array{1, 2, 4, 0}
                               : arm.route.rank == 1 ? std::array{2, 1, 4, 0}
                                                     : std::array{3, 2, 1, 4};
            if (straight)
                add(pick({1, 2, 3}).name);
            for (int rank : order) {
                if (!out.name.ja.empty() || !rank)
                    break;
                const bool near = !straight && arm.route.rank >= 2 && rank != 3;
                add(pick({rank}, "", near ? 4000.f : far).name);
            }
        }
        return out;
    }
};

std::optional<Match> walkBack(const Graph& graph, const Stop& stop, float back) {
    auto step = stop.approach;
    float room = distance(graph.roads[step.edge].start(step.sign),
                          nearest(stop.line, graph.roads[step.edge].a, graph.roads[step.edge].b));
    for (int i = 0; i < 100; ++i) {
        const auto& road = graph.roads[step.edge];
        const auto dir = road.direction(step.sign);
        if (room >= back) {
            if (road.bridge || road.elevation)
                return {};
            return Match{step, road.start(step.sign) + dir * (room - back)};
        }
        back -= room;
        const auto& node = graph.nodes[road.endNode(-step.sign)];
        const bool otherSignal = node.signal >= 0 && node.signal != stop.signal;
        if (otherSignal)
            return {};
        Step best;
        float alignment = std::cos(30 * rad);
        for (const auto link : node.out) {
            const auto& r = graph.roads[link.edge];
            if (link.edge == step.edge || !usable(r, -link.sign))
                continue;
            const float straight = dot(r.direction(-link.sign), dir);
            if (straight >= alignment) {
                alignment = straight;
                best = {link.edge, -link.sign};
            }
        }
        if (!best)
            return {};
        step = best;
        room = graph.roads[step.edge].length();
    }
    return {};
}
class Siting {
    const City& city;
    const PoleCheck& clear;
    Grid junctions{32};
    bool free(const GuideBoard& board, std::span<const GuideBoard> other) const {
        bool crowded = false;
        junctions.visit(board.axis, 12,
                        [&](int i) { crowded |= distance(board.axis, city.graph.nodes[i].p) < 12; });
        const auto p = board.pole;
        const auto site = city.surfaceAt(p);
        const bool forbidden = crowded || site == Feature::Carriageway || site == Feature::Junction ||
                               city.crossingGap(p) < 5 || !clear(p, GuideBoard::poleHeight);
        if (forbidden)
            return false;
        for (const auto& installed : other) {
            const auto gap = distance(installed.pole, p);
            const bool same = dot(installed.travel, board.travel) > .7f;
            const bool close = gap < 5 || (same && gap < GUIDE_MIN_SPACING);
            if (close)
                return false;
        }
        const auto out = left(board.travel);
        for (int i = 0; i <= 8; ++i) {
            const auto q = board.center() + out * ((i / 8.f - .5f) * GuideBoard::width);
            const auto bottom = board.base + OVERHEAD_BOTTOM;
            const bool blocked = city.inBuilding(q, bottom) ||
                                 city.ceiling(q, .25f) < bottom + GuideBoard::height ||
                                 bottom < city.surfaceHeight(q) + clearance;
            if (blocked)
                return false;
        }
        return true;
    }

  public:
    Siting(const City& model, const PoleCheck& available) : city(model), clear(available) {
        for (size_t i = 0; i < city.graph.nodes.size(); ++i) {
            const auto& node = city.graph.nodes[i];
            if (node.junction() && city.graph.roads[node.out.front().edge].layer() == 0)
                junctions.add(int(i), node.p, node.p);
        }
    }
    std::optional<GuideBoard> locate(const Stop& stop, Point target,
                                     std::span<const GuideBoard> other) const {
        std::optional<GuideBoard> fallback;
        for (float back : guideSetbacks) {
            const float before = back + distance(stop.line, target);
            if (before > 150)
                continue;
            const auto spot = walkBack(city.graph, stop, back);
            if (!spot)
                continue;
            const auto& road = city.graph.roads[spot->step.edge];
            const auto travel = road.direction(spot->step.sign), out = left(travel);
            const auto p = spot->p;
            const auto foot = kerbFoot(city, road, p, out);
            if (!foot)
                continue;
            GuideBoard board{foot->p, travel, p, target, foot->base, before, foot->setback, foot->kerb, {}};
            if (!free(board, other))
                continue;
            if (board.kerb)
                return board;
            if (!fallback)
                fallback = board;
        }
        return fallback;
    }
};
} // namespace
float footHeight(const City& city, Point p) {
    return city.surfaceHeight(p) + (city.onSidewalk(p) ? Kerbs::roadLift + city.kerbs.height(p) : 0);
}
std::optional<KerbFoot> kerbFoot(const City& city, const Road& road, Point p, Point out) {
    const float half = road.width * .5f, lanes = road.laneSpan() * .5f;
    const float drawn = city.kerbAcross(p, out, half, lanes, 0, 0);
    const float offset = city.kerbAcross(p, out, half, lanes, GUIDE_POLE_KERB, GUIDE_POLE_KERB);
    const auto measured = p + out * offset;
    // As in guidePoleSpot, the width fallback must pass the same lane test.
    const bool useWidth = city.roadGap(measured) < LANE_CLEAR;
    const float across = useWidth ? half + GUIDE_POLE_KERB : offset;
    const auto pole = p + out * across;
    if (city.roadGap(pole) < LANE_CLEAR)
        return {};
    // kerbAcross finds the kerb to a sixteenth of its step. Why not a nearer look at 1.5 cm: a sixteenth is
    // 1.56 cm, and a kerb in the last hair of it read as none, so its pole was measured from the road's
    // nominal width (0.2 m inside it on 大名小路, 35.67995, 139.76397).
    constexpr float beside = rules::SCAN_STEP / 16 + .004f;
    const bool kerb = city.onSidewalk(pole) && city.onSidewalk(p + out * (drawn + beside)) &&
                      !city.onSidewalk(p + out * (drawn - beside));
    const bool displaced = kerb && std::abs(across - drawn - GUIDE_POLE_KERB) > .025f;
    if (displaced)
        return {};
    return KerbFoot{pole, footHeight(city, pole), across - (kerb ? drawn : half), kerb};
}
vector<GuideBoard> planGuides(const City& city, const Catalog& catalog, const PoleCheck& clear) {
    const auto& graph = city.graph;
    vector<vector<int>> controlled(graph.signals.size());
    for (size_t i = 0; i < graph.nodes.size(); ++i) {
        const int signal = graph.nodes[i].signal;
        if (signal >= 0)
            controlled[signal].push_back(int(i));
    }
    vector<const Stop*> approaches;
    for (const auto& stop : graph.stops) {
        const bool approach = stop.approach && stop.signal >= 0 && !controlled[stop.signal].empty() &&
                              distance(stop.line, city.center) < 650;
        if (approach)
            approaches.push_back(&stop);
    }
    const auto gap = [&](const Stop* s) { return squared(s->line - city.center); };
    std::stable_sort(approaches.begin(), approaches.end(),
                     [&](const Stop* a, const Stop* b) { return gap(a) < gap(b); });
    vector<GuideBoard> result;
    Siting site(city, clear);
    RouteIndex routes(city);
    for (const auto* stop : approaches) {
        const auto& road = graph.roads[stop->approach.edge];
        const bool overhead = road.width >= 9 || road.lanes(stop->approach.sign) >= 2;
        if (road.width < 7 || !overhead)
            continue;
        const auto incoming = routes.get(stop->approach);
        if (incoming.rank > 2)
            continue;
        const auto& junction = controlled[stop->signal];
        Point center{};
        for (int id : junction)
            center += graph.nodes[id].p;
        center = center / float(junction.size());
        auto arms = branches(graph, routes, *stop, junction, center);
        const bool namedRoad = std::any_of(arms.begin(), arms.end(), [](const auto& arm) {
            return std::abs(arm.angle) >= 30 && (arm.route.rank <= 2 || !arm.route.street.ja.empty());
        });
        if (!namedRoad)
            continue;
        auto board = site.locate(*stop, center, result);
        if (!board)
            continue;
        Names names(city.signage, catalog, center, incoming.rank);
        std::array<bool, 3> drawn{};
        bool crowded = false;
        for (const auto& arm : arms) {
            const int slot = std::abs(arm.angle) < 30 ? 1 : arm.angle > 0 ? 0 : 2;
            auto exit = names.exit(arm, incoming);
            const bool empty = exit.name.ja.empty() && exit.street.ja.empty() && exit.shield.empty();
            if (empty)
                continue;
            // A second branch in the same label box needs its own template.
            // Never silently assign both destinations to a single arrow.
            if (drawn[slot]) {
                crowded = true;
                break;
            }
            drawn[slot] = true;
            board->exits.push_back(std::move(exit));
        }
        const bool informative = !crowded && board->exits.size() >= 2;
        if (informative)
            result.push_back(std::move(*board));
        if (result.size() == guidePages * guidesPerPage)
            break;
    }
    return result;
}
} // namespace tokyo
