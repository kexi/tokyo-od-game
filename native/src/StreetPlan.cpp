#include "City.hpp"
#include "Data.hpp"

namespace tokyo {
namespace {
SignalModel readHead(const Json& data, const string& node) {
    const auto& heads = data.at("heads");
    const auto it =
        std::find_if(heads.begin(), heads.end(), [&](const auto& h) { return h.at("node") == node; });
    if (it == heads.end())
        throw std::runtime_error("Missing signal head layout " + node);
    const auto& head = *it;
    const auto& fitting = data.at("mounts").at(head.at("mount").get<string>());
    const auto& colors = data.at("lampColours").at(head.at("use").get<string>());
    SignalModel model;
    model.scale = fitting.at("drawScale");
    model.height = fitting.at("centreHeightM");
    model.offset = fitting.at("offsetM");
    model.hang = head.at("hangM").get<float>() * model.scale;
    for (const auto& p : head.at("layout")) {
        const string name = p.at("lamp");
        const auto light = name == "green" ? Lamp::Green : name == "red" ? Lamp::Red : Lamp::Yellow;
        model.lenses[int(light)] = {p.at("x"), p.at("y"), data.at("lensZM"), colors.at(name)};
    }
    return model;
}

class Planner {
    const City& city;
    const Catalog& catalog;
    StreetPlan plan;
    std::set<uint64_t> signs;
    Grid poleFeet{8};
    // Whether a post keeps the poles' FURNITURE_CLEARANCE off them, or only its own spacing (beside()).
    bool spaced = true;

    void reservePost(Point p, Point dir, float top, const string& kind) {
        plan.feet.add(int(plan.posts.size()), p, p);
        plan.posts.push_back({p, dir, city.surfaceHeight(p), top, kind});
    }
    // Plans a post with `place`, and if it found no site clear of the poles' FURNITURE_CLEARANCE, once
    // more keeping only its own spacing off them. Why not give up as the Web edition never has to: there
    // the poles yield, so a 進入禁止 or a signal head never loses its site to one; here 5 % of the
    // 進入禁止 at 浅草 and a signal head at 銀座 would (knowledge/utility-poles.md).
    template <class Place> void beside(Place&& place) {
        const auto before = plan.posts.size();
        place();
        const bool placed = plan.posts.size() != before;
        if (placed)
            return;
        spaced = false;
        place();
        spaced = true;
    }
    bool freePost(Point p, float radius = .92f) const {
        if (city.nearCut(p, .55f))
            return false;
        bool clear = true;
        plan.feet.visit(p, radius, [&](int i) {
            if (squared(p - plan.posts[i].p) < radius * radius)
                clear = false;
        });
        // A post keeps FURNITURE_CLEARANCE off the 電柱, or its own spacing where that is wider. Why not
        // let the poles keep off the posts as the Web edition's do (utilityPoles.ts furniture): the posts
        // follow the hour's closures, one-way and stops, and the City is rebuilt round the same centre
        // every 5 minutes (Platform.cpp), so the poles in front of the car would slide 3 m or go.
        const float apart = spaced ? std::max(poles::FURNITURE_CLEARANCE, radius) : radius;
        poleFeet.visit(p, apart, [&](int i) {
            if (squared(p - plan.utility.poles[size_t(i)].p) < apart * apart)
                clear = false;
        });
        return clear;
    }
    bool clearCurb(Point p, float radius, float height, bool protect = false) const {
        const bool clear = freePost(p, std::max(rules::POST_APART_M, 2 * radius)) &&
                           city.kerbs.clear(p, radius) && city.roadGap(p) >= rules::LANE_CLEAR;
        if (!clear)
            return false;
        const auto surface = city.surfaceAt(p);
        const bool junction =
            surface != Feature::Walk && surface != Feature::Island && city.junctionGap(p) < .24f;
        // A surveyed junction can be an irregular polygon well beyond the
        // circular centre used by junctionGap. Its asphalt is never a kerb.
        const bool roadway = surface == Feature::Carriageway || surface == Feature::Junction;
        if (junction || roadway != protect || surface == Feature::Water)
            return false;
        // An island needs room for its entire kerb and a buffer around it.
        if (protect && (city.roadGap(p) < radius + .6f || city.junctionGap(p) < radius + .6f ||
                        city.crossingGap(p) < radius + rules::MOUTH_SIDE_M || city.nearCut(p, radius)))
            return false;
        const float y = city.surfaceHeight(p);
        return !city.inBuilding(p, y) && !city.blocked(p, y, std::max(.32f, radius)) &&
               city.ceiling(p, radius) > y + height;
    }
    float sitingPenalty(Point p) const {
        const auto surface = city.surfaceAt(p);
        if (surface == Feature::Walk || surface == Feature::Island)
            return 0;
        return 3.f;
    }
    std::optional<Point> mount(Point center, Point dir, float halfWidth, float laneEdge, bool lamp) const {
        const float setback = lamp ? rules::SETBACK : rules::SIGN_KERB;
        const float least = lamp ? rules::SETBACK_LEAST : rules::POST_KERB_LEAST;
        const float radius = lamp ? rules::FOOT : rules::POST_FOOT_M;
        const auto out = left(dir);
        const float step = rules::POST_APART_M;
        float best = 1e6f;
        std::optional<Point> chosen;
        for (float shift :
             {0.f, step, -step, 2 * step, -2 * step, 2.4f, -2.4f, 3.6f, -3.6f, 4.8f, -4.8f, 6.f, -6.f}) {
            const float cost = std::abs(shift);
            if (cost >= best || (!lamp && cost > 4.8f))
                break;
            const auto origin = center + dir * shift;
            const auto at = city.kerbAcross(origin, out, halfWidth, laneEdge, setback, least);
            for (float delta : {0.f, .72f, 1.45f, 2.2f, 3.f, 4.f}) {
                const auto p = origin + out * (at + delta);
                const float rank = cost + delta * .65f + sitingPenalty(p);
                if (rank >= best || !clearCurb(p, radius, lamp ? 8.95f : 3.3f))
                    continue;
                if (lamp && city.ceiling(p, 2.5f) < city.surfaceHeight(p) + 8.95f)
                    continue;
                best = rank;
                chosen = p;
                if (rank < 1e-3f)
                    return chosen;
            }
        }
        return chosen;
    }
    void vehicleHead(const Stop& stop, int index) {
        const auto d = stop.dir, l = left(d);
        const float laneEdge = stop.width * .5f;
        const auto start = stop.line + d * (dot(stop.junction - stop.line, d) + stop.beyond);
        const float distanceToLine = dot(start - stop.line, d);
        float best = 1e5f;
        Point base{};
        float arm = 0;
        // Search out from either kerb. If the far left pavement is missing,
        // a head over the same approach may hang from the opposite side.
        const auto trySide = [&](float side, float along, bool wider, bool protect = false) {
            const auto origin = start + d * along;
            const auto offset = city.kerbAcross(origin, l * side, laneEdge, laneEdge, rules::SIGNAL_POLE_KERB,
                                                rules::POLE_KERB_LEAST);
            const auto consider = [&](float across) {
                const float cost = std::abs(along) * .55f + std::abs(across - offset) * .75f;
                if (across - laneEdge > 9.7f)
                    return;
                if (cost >= best)
                    return;
                const auto candidate = origin + l * (across * side);
                const float rank = cost + sitingPenalty(candidate);
                const auto radius = protect ? StreetPlan::islandRadius : rules::FOOT;
                if (rank >= best ||
                    !clearCurb(candidate, radius,
                               catalog.street.vehicle.height + catalog.street.vehicle.hang + .3f, protect))
                    return;
                const auto reach =
                    clamp(across - laneEdge + std::min(1.75f, laneEdge), 2.4f, wider ? 8.2f : 6.4f);
                const auto target = candidate - l * (reach * side) - d * .07f;
                const float top = city.surfaceHeight(target) + catalog.street.vehicle.height +
                                  catalog.street.vehicle.hang + .25f;
                if (city.ceiling(candidate, rules::FOOT) <= top || city.ceiling(target, .8f) <= top)
                    return;
                best = rank;
                base = candidate;
                arm = reach * side;
            };
            if (protect) {
                for (int i = 4; i <= 11; ++i)
                    consider(laneEdge + .4f * i);
                return;
            }
            consider(offset);
            if (wider) {
                for (int i = 1; i <= 24; ++i)
                    consider(laneEdge + .4f * i);
                return;
            }
            for (float extra : {.72f, 1.45f, 2.2f, 3.1f, 4.1f, 5.4f})
                consider(laneEdge + extra);
        };
        for (float along : {0.f, 1.5f, 3.f, -1.5f, 4.5f, 6.f, -3.f, 8.f, 10.f, 13.f, -distanceToLine + 2})
            trySide(1, along, false);
        if (!arm) {
            const int whole = std::min(90, int(std::ceil(distanceToLine + 19)));
            for (int step = 1; step <= whole; ++step) {
                const auto along = step - distanceToLine;
                trySide(1, along, true);
                trySide(-1, along, true);
            }
        }
        // Some surveyed intersections cover an entire square. Only when
        // neither pavement is reachable, build a raised base clear of traffic.
        if (!arm) {
            for (int step = 0; step <= 14; ++step) {
                trySide(1, float(step), false, true);
                trySide(-1, float(step), false, true);
            }
            if (arm)
                plan.signalIslands.push_back(base);
        }
        if (!arm)
            return;
        const Point center = base - l * arm - d * .07f;
        const auto y = city.surfaceHeight(center) + catalog.street.vehicle.height;
        const auto top = y + catalog.street.vehicle.hang;
        reservePost(base, -d, top + .25f, "signal");
        plan.heads.push_back({base, center, d, y, stop.signal, index, false});
    }
    void walkingHeads(const Crossing& c, int index) {
        if (c.signal < 0)
            return;
        for (int side : {1, -1})
            beside([&] { walkingHead(c, index, side); });
    }
    void walkingHead(const Crossing& c, int index, int side) {
        const auto d = c.direction() * side;
        Point base{};
        float best = 1e5f;
        const float half = distance(c.a, c.b) * .5f;
        const auto at =
            city.kerbAcross(c.center(), d, half, half, rules::PED_POLE_KERB, rules::POLE_KERB_LEAST);
        for (float extra : {0.f, .7f, 1.5f, 2.3f, 3.2f, 4.5f, 5.4f}) {
            for (float shift : {3.2f, -3.2f, 4.5f, -4.5f, 6.f, -6.f, 2.6f, -2.6f, 3.8f, -3.8f, 5.2f, -5.2f}) {
                const auto candidate = c.center() + d * (at + extra) + left(d) * shift;
                const float cost = extra + std::abs(std::abs(shift) - 3.2f) * .5f;
                if (cost >= best)
                    continue;
                const float rank = cost + sitingPenalty(candidate);
                if (rank >= best || !clearCurb(candidate, rules::FOOT, catalog.street.walking.height + .6f))
                    continue;
                base = candidate;
                best = rank;
            }
        }
        if (best > 1e4f)
            return;
        const float y = city.surfaceHeight(base) + catalog.street.walking.height;
        const Point center = base - d * catalog.street.walking.offset;
        reservePost(base, -d, y + .55f, "walkSignal");
        plan.heads.push_back({base, center, d, y, c.signal, index, true});
    }

    void sign(Point origin, Point dir, float half, float laneEdge, const string& face, float size = .68f) {
        // Relaxed only when no foot was found at all. Why not beside(): a foot whose 5 m cell already
        // holds a sign is dropped on purpose (postFace), and a second try could find one in the next
        // cell, nearer a pole, and stand a sign the rule had left out.
        auto foot = mount(origin, dir, half, laneEdge, false);
        if (!foot) {
            spaced = false;
            foot = mount(origin, dir, half, laneEdge, false);
            spaced = true;
        }
        if (foot)
            postFace(*foot, dir, city.surfaceHeight(*foot), face, size, false);
    }
    void postFace(Point p, Point dir, float y, const string& face, float size, bool lower) {
        if (!catalog.street.faces.contains(face))
            return;
        const auto key = packedKey(int(std::round(p.x / 5)), int(std::round(p.z / 5)));
        if (!lower && !signs.insert(key).second)
            return;
        if (!lower)
            reservePost(p, -dir, y + 2.72f + size * .5f, face);
        plan.signs.push_back({p, dir, y, size, face});
    }
    void closurePosts(const Road& road) {
        if (!road.closed() || road.length() < 8 || distance(road.a, city.center) > 510)
            return;
        const auto& graph = city.graph;
        for (int dir : {-1, 1}) {
            const auto& out = graph.nodes[road.endNode(-dir)].out;
            const bool entrance = std::any_of(out.begin(), out.end(),
                                              [&](Step step) { return !graph.roads[step.edge].closed(); });
            if (!entrance)
                continue;
            const Point d = road.direction(dir), p = road.start(dir) + d * 3;
            for (const auto& restriction : rules::restrictions) {
                if (restriction.code != road.closure)
                    continue;
                if (road.underpass)
                    postFace(p + left(d) * (road.width * .5f - .21f), d, road.height(p), restriction.face,
                             .78f, true);
                else
                    sign(p, d, road.width * .5f, road.laneSpan() * .5f, restriction.face, .78f);
            }
        }
    }
    void roadside(const Road& r) {
        const Point p = (r.a + r.b) * .5f;
        const float dist = distance(city.center, p);
        const float len = r.length(), half = r.width * .5f;
        const auto d = r.direction(), l = left(d);
        const auto& graph = city.graph;
        const float gapA = graph.nodes[r.from].markingInset(r.trimStart);
        const float gapB = graph.nodes[r.to].markingInset(r.trimEnd);
        if (dist > 510 || r.layer() != 0 || len < 6)
            return;
        for (int side : {-1, 1}) {
            if (!r.lanes(side))
                continue;
            const Point dir = d * side, n = l * side;
            const float edge = r.laneSpan() * .5f;
            const uint32_t seed = seedAt(p + dir);
            if (r.posted && seed % 12 == 0)
                sign(p, dir, half, edge, "speed" + std::to_string(r.limit));
            else if (const bool stopping = r.inForce(rules::noStoppingCode, graph.rulesAt);
                     (stopping || r.inForce(rules::noParkingCode, graph.rulesAt)) && seed % 14 == 1)
                sign(p, dir, half, edge, stopping ? "noStopping" : "noParking");
            if (!r.lanes(-side) && graph.nodes[r.endNode(side)].junction())
                sign(r.end(side) - dir * (half + .5f), -dir, half, edge, "noEntry");
            if (r.width < 7 || seed % 5 != 0 || gapA + gapB > len)
                continue;
            const auto candidate = mount(p, dir, half, edge, true);
            if (!candidate)
                continue;
            const auto foot = *candidate;
            const float h = city.surfaceHeight(foot);
            reservePost(foot, -n, h + 8.3f + .58f, "streetLight");
        }
    }
    void trafficPosts() {
        for (size_t i = 0; i < city.graph.stops.size(); ++i) {
            const auto& stop = city.graph.stops[i];
            if (distance(stop.line, city.center) > 490)
                continue;
            if (stop.signal >= 0)
                beside([&] { vehicleHead(stop, int(i)); });
            if (stop.mandatory)
                sign(stop.line, stop.dir, stop.width * .5f, stop.width * .5f, "stop", .86f);
        }
        for (size_t i = 0; i < city.crossings.size(); ++i) {
            const auto& crossing = city.crossings[i];
            if (distance(crossing.center(), city.center) < StreetPlan::walkHeadReach)
                walkingHeads(crossing, int(i));
        }
    }
    void guidance() {
        auto clear = [&](Point p, float h) {
            return freePost(p, 5) && clearCurb(p, rules::POST_FOOT_M, h + rules::KERB);
        };
        plan.guides = planGuides(city, catalog, clear);
        for (size_t i = 0; i < plan.guides.size(); ++i) {
            const auto& board = plan.guides[i];
            reservePost(board.pole, -board.travel, board.base + board.poleHeight, "guide");
        }
    }
    // The 103-A・104 last, as the Web plans them: they stand wherever the 108 and the posts leave room.
    void entranceBoards() {
        entrance::Room room{
            .foot = [&](Point p, float h) { return clearCurb(p, rules::POST_FOOT_M, h); },
            .open = [&](Point p) { return freePost(p, rules::POST_APART_M); },
            .standing = {},
            .bare = {},
        };
        // Why not keep a board CLEAR_OF_M off the lamps and the 電柱 too: where the Web plans its boards
        // neither stands yet (main.ts), and doing so left 汐留 no site at all.
        for (const auto& post : plan.posts)
            (post.kind == "streetLight" ? room.bare : room.standing).push_back(post.p);
        for (const auto& pole : plan.utility.poles)
            room.bare.push_back(pole.p);
        for (const auto& crossing : city.crossings)
            room.standing.push_back(crossing.center());
        plan.entranceBoards = entrance::planStreetBoards(city, std::move(room));
        for (const auto& board : plan.entranceBoards)
            for (const auto foot : board.feet())
                reservePost(foot, -board.travel, board.top(), "entranceBoard");
    }

  public:
    Planner(const City& c, const Catalog& a, poles::Plan utility) : city(c), catalog(a) {
        plan.utility = std::move(utility);
        for (size_t i = 0; i < plan.utility.poles.size(); ++i)
            poleFeet.add(int(i), plan.utility.poles[i].p, plan.utility.poles[i].p);
    }
    StreetPlan build() {
        trafficPosts();
        for (const auto& r : city.graph.roads)
            closurePosts(r);
        for (const auto& r : city.graph.roads)
            roadside(r);
        guidance();
        entranceBoards();
        return std::move(plan);
    }
};
} // namespace
StreetAssets::StreetAssets(const fs::path& root) {
    const auto heads = readJson(root / "assets/signals/heads.json");
    vehicle = readHead(heads, "SignalHead");
    walking = readHead(heads, "PedHead");
    const auto registry = readJson(root / "assets/signs/game.json");
    auto loadSign = [&](const string& kind) {
        const auto& variants = registry.at("kinds").at(kind).at("faces");
        for (const auto& f : variants) {
            const auto key = kind == "speed" ? kind + std::to_string(f.at("value").get<int>()) : kind;
            faces.try_emplace(key, "signs/textures/" + f.at("file").get<string>() + ".png");
            if (kind != "speed")
                break;
        }
    };
    for (const string kind : {"speed", "stop", "noEntry", "noParking", "noStopping", "crosswalk", "slow"})
        loadSign(kind);
    for (const auto& restriction : rules::restrictions)
        loadSign(restriction.face);
}
bool StreetPlan::free(Point p, float radius) const {
    bool clear = true;
    feet.visit(p, radius, [&](int i) { clear &= squared(p - posts[i].p) >= radius * radius; });
    return clear;
}
StreetPlan planStreet(const City& city, const Catalog& catalog, poles::Plan utility) {
    return Planner(city, catalog, std::move(utility)).build();
}
} // namespace tokyo
