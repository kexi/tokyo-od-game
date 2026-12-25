#include "Traffic.hpp"
#include "Clock.hpp"
#include "LaneClearance.hpp"
#include "LawRules.hpp"
#include "Powertrain.hpp"
#include <unordered_map>
#include <unordered_set>

namespace tokyo {
namespace {
constexpr unsigned cars[] = {0xeceee9, 0xdadad8, 0x262938, 0x626978, 0x153456,
                             0x351d28, 0xb9bcc6, 0x981c26, 0xfaf6ea, 0x27323a};
constexpr unsigned shirts[] = {0x2d3548, 0xd6dedf, 0x8b5954, 0x766452, 0x272931,
                               0x546f86, 0xedd6c1, 0x474643, 0xf7faf7, 0x838d76};
constexpr float trafficAcceleration = 2.55f;
// A cap at the 画質's share, truncated: a share of exactly 1 is the cap itself (the recorded scenarios
// replay on it), and 多's 60 × 34 / 22 = 92.7 stays within the Web's share rather than above it.
size_t capped(int cap, float share) {
    return size_t(float(cap) * share);
}
// Guidance::speedFor's look along the route for a slower road: how far, and how far before the road
// it is down to the road's speed (the law locates the car's centre, and near a node the next road
// can be the nearer one first). This build's own values; how firmly it slows is the Web autopilot's
// (law::slowingMps2, autoDriver.ts SLOWING_MPS2).
constexpr float lookAheadM = 70, enterMarginM = 3;
constexpr float creepMps = pursuit::rules::EMERGENCY_CREEP_KMH / 3.6f;
const physics::Spec& engine(const Traffic::Driver& car) {
    const auto& model = car.pose.model;
    if (model == "bus")
        return physics::bus;
    if (model == "truck10t")
        return physics::truck10t;
    if (model == "police_patrol")
        return pursuit::rules::patrol_SPEC;
    if (model == "police_unmarked")
        return pursuit::rules::unmarked_SPEC;
    if (model == "police_shirobai")
        return pursuit::rules::shirobai_SPEC;
    return model == "taxi" ? physics::jpnTaxi : physics::sedan;
}
float launch(const Traffic::Driver& car, float grip) {
    return std::min(trafficAcceleration,
                    physics::driveAcceleration(engine(car), car.mass(), car.speed, grip));
}
using physics::stoppingSpeed;
void addRoadEntry(Guidance& guide, const Graph& graph, size_t index) {
    const auto& path = guide.route;
    const auto before = path.source[index - 1], after = path.source[index];
    const auto& in = graph.roads[before.edge];
    const auto& out = graph.roads[after.edge];
    const int id = in.endNode(before.sign);
    const auto& node = graph.nodes[id];
    const bool uncontrolled =
        in.layer() == 0 && node.signal < 0 && node.junction() && out.endNode(-after.sign) == id;
    if (!uncontrolled)
        return;
    const auto approach = in.direction(before.sign), exit = out.direction(after.sign);
    const float turn = cross(approach, exit);
    RoadEntry entry{node.p, approach, exit, 0, 0, turn < -.32f, {}};
    for (const auto leg : node.out) {
        const auto& road = graph.roads[leg.edge];
        const bool wider = road.layer() == 0 && road.envelope() >= in.envelope() * body::widerBy;
        // A right turn crosses the near lanes of the very road we enter.
        const bool crossing = leg.edge != before.edge && (leg.edge != after.edge || turn > .32f);
        if (!wider || !crossing)
            continue;
        const float sine = std::max(.5f, std::abs(cross(approach, road.direction())));
        entry.edge = std::max(entry.edge, road.width * .5f / sine);
        entry.crossing.push_back(leg.edge);
    }
    if (entry.crossing.empty())
        return;
    // The mouth may be farther from the node than the entire last segment.
    // Locate it along the itinerary so we can brake on the preceding segment.
    entry.waitAt =
        path.project(node.p - approach * entry.edge, path.at[index - 1] - body::ENTRY_LOOK_M, path.at[index]);
    guide.entries.push_back(std::move(entry));
}
} // namespace

void Guidance::install(const City& city, Route path, VehicleBody body, bool listTurns) {
    *this = Guidance{};
    fitLaneClearance(city, path, body);
    route = std::move(path);
    const auto& g = city.graph;
    std::unordered_set<int> seen, driven;
    const auto key = [](Step step) { return step.edge * 2 + int(step.sign > 0); };
    for (const auto step : route.source)
        if (step)
            driven.insert(key(step));
    for (size_t j = 1; j < route.path.size(); j++) {
        const auto step = route.source[j];
        const bool separate = step && g.roads[step.edge].layer() != 0;
        if (separate)
            continue;
        const auto previous = route.source[j - 1];
        if (previous && step && previous != step) {
            addRoadEntry(*this, g, j);
            const auto& in = g.roads[previous.edge];
            const auto& out = g.roads[step.edge];
            const auto node = in.endNode(previous.sign);
            const auto approach = in.direction(previous.sign);
            const bool right = in.layer() == 0 && out.endNode(-step.sign) == node &&
                               g.nodes[node].junction() && cross(approach, out.direction(step.sign)) > .32f;
            // The box is at ± half the widest other road from the node (autoTraffic.ts junctionsAhead).
            const bool box = in.layer() == 0 && g.nodes[node].junction();
            if (box) {
                const auto& junction = g.nodes[node];
                float widest = body::BOX_HALF_MIN_M;
                for (const auto other : junction.out) {
                    const bool own = other.edge == previous.edge || other.edge == step.edge;
                    if (!own)
                        widest = std::max(widest, g.roads[other.edge].width * .5f);
                }
                const auto at = route.project(junction.p, route.at[j - 1] - 16, route.at[j] + 16);
                boxes.push_back({at, widest});
            }
            if (right) {
                const auto& junction = g.nodes[node];
                const auto at = route.project(junction.p, route.at[j - 1] - 16, route.at[j] + 16);
                const float width = std::max(in.width * .5f, junction.radius);
                const float setback = clamp(width * .7f, 3.5f, 8.5f);
                turns.push_back({junction.p, approach, at, at - setback, width});
            }
        }
        const auto a = route.path[j - 1], b = route.path[j];
        const Point d = unit(b - a);
        const float len = distance(a, b);
        const int parts = std::max(1, int(std::ceil(len / 26)));
        for (int k = 0; k < parts; ++k) {
            g.stopGrid.visit(mix(a, b, (k + .5f) / parts), 24, [&](int i) {
                const auto& stop = g.stops[i];
                const float alignment = dot(stop.dir, d);
                // On the line's own approach the turn's curve can begin before the line: the path crossed
                // it 54° off the street, or at its edge (2 cm outside it with the car inside), or with
                // the path already counted on the next road. checkStopLines judges the car there, so the
                // route has the line too. Why not every line that loosely: a neighbouring approach's
                // would stop the car for another street's light.
                const bool own = stop.approach && driven.contains(key(stop.approach));
                constexpr float ownAlong = .1f, otherAlong = .64f, ownBesideM = .5f;
                if (alignment < (own ? ownAlong : otherAlong) || seen.contains(i))
                    return;
                const float s = dot(stop.line - a, stop.dir) / alignment;
                const Point at = a + d * s;
                const float across = std::abs(dot(at - stop.line, left(stop.dir)));
                const bool within = own ? across <= stop.width * .5f + ownBesideM : stop.covers(at, step);
                const bool crosses = s >= -.1f && s < len + .1f && within;
                if (!crosses)
                    return;
                seen.insert(i);
                lines.push_back({route.at[j - 1] + s, i});
            });
        }
    }
    std::sort(lines.begin(), lines.end(), [](auto a, auto b) { return a.at < b.at; });
    // On the route as it is driven, after the moves aside and the joins above: the 通行帯違反 check reads
    // how far ahead the next turn is from where the car is along it (Game::checkLaneUse). Of a route with
    // planned lanes, the turns the plan got ready for (Route::laneTurns), placed on this route.
    if (listTurns)
        route.turns = route.laneTurns ? laneTurnsOn(g, route) : routeTurns(g, route);
}
Point Guidance::direction(float offset) const {
    return route.tangent(along + offset);
}
float Guidance::speedFor(const City& city, float seconds, float speed, float nose, float dt,
                         float minimumStop, bool judged, bool emergency) {
    stoppingFor = -1;
    if (route.empty())
        return 0;
    const auto& g = city.graph;
    const Point p = route.sample(along), d = direction();
    const auto at = route.stepAt(along);
    const bool separated = at && g.roads[at.edge].layer() != 0;
    const auto m = separated ? Match{at, p} : g.locate(p, 10, d);
    // The speed to hold on a road: just under its limit, and on a 徐行 road just under the speed the
    // law counts as 徐行 (slow.ts SLOW_OVER_KMH).
    const auto clock = rulesAt.value_or(g.rulesAt);
    const auto roadTarget = [clock](const Road& road) {
        const bool slow = road.inForce(rules::slowCode, clock);
        float v = slow ? law::slowOverKmh / 3.6f - .23f : road.limit / 3.6f - .45f;
        if (road.width < 5)
            v = std::min(v, 5.f);
        return v;
    };
    float target = 8;
    if (m)
        target = roadTarget(g.roads[m.step.edge]);
    // The roads ahead on the route: down to each one's speed by the time the car's centre (where the
    // law locates it) gets there. Why not only the road the car is on (as before): entering a 徐行
    // road or a lower limit at speed, the car took longer to slow than the 1.5 s and 3 s the law
    // allows (speed.ts, slow.ts). Why the autopilot only, not the other cars: nobody books them, the
    // Web build's traffic does not look ahead either, and slowing them changed the queues the
    // recorded runs meet (partial-routes.jsonl tokyo-queue-handover then ran into a stopped car).
    const auto first = std::lower_bound(route.at.begin(), route.at.end(), along) - route.at.begin();
    int lastEdge = m ? m.step.edge : -1;
    for (size_t i = size_t(std::max<std::ptrdiff_t>(first, 1)); judged && i < route.at.size(); ++i) {
        const float ahead = route.at[i - 1] - along;
        if (ahead > lookAheadM)
            break;
        const Step step = route.source[i];
        const bool known = step.edge >= 0 && size_t(step.edge) < g.roads.size();
        if (!known || step.edge == lastEdge)
            continue;
        lastEdge = step.edge;
        const float v = roadTarget(g.roads[step.edge]);
        const float room = std::max(0.f, ahead - enterMarginM);
        target = std::min(target, std::sqrt(v * v + 2 * law::slowingMps2 * room));
    }
    target = std::min(target, stoppingSpeed(remaining() - .25f));
    if (blockedAt)
        target = std::min(target, stoppingSpeed(*blockedAt - along - 1.2f, 3.25f));
    Point before = d;
    for (int offset = 4; offset < 44 && offset < remaining(); offset += 4) {
        const Point after = direction(offset);
        const float angle = std::acos(clamp(dot(before, after), -1.f, 1.f));
        const float corner = std::sqrt(9.f / std::max(.02f, angle));
        target = std::min(target, stoppingSpeed(std::max(0, offset - 7) + corner * corner / 7.4f));
        before = after;
    }
    // One distance for both questions below: a car that went on for a yellow it could not stop at must
    // not be asked to stop by the other once its nose is over the line.
    const float stoppingM = speed * speed / 11;
    for (const auto& entry : lines) {
        const float gap = entry.at - along - nose;
        const bool nosePast = gap < -.16f;
        // The law asks where the car's centre is when it goes by the light (checkStopLines).
        const float centreGap = gap + nose;
        const bool passed = nosePast && (!judged || centreGap < 0);
        if (passed)
            continue;
        if (gap > 65)
            break;
        const auto& stop = g.stops[entry.stop];
        const auto light = stop.signal < 0 ? Lamp::Green : g.signals[stop.signal].lamp(stop.dir, seconds);
        if (nosePast) {
            // Over the line with its nose (stopped in a queue, or switched on there), it waits for the
            // green while its centre can still stop short, as autoDriver.ts blockAhead measures from the
            // car's place. Why not on red alone: set off on a yellow about to end, it takes its centre
            // over the line on the red. Why not the other cars too: nobody books them, and holding them
            // on a crosswalk would change the queues the recorded runs meet.
            const bool holds = light != Lamp::Green && stoppingM < centreGap;
            if (!holds)
                continue;
            if (emergency) {
                target = std::min(target, creepMps);
                continue;
            }
            stoppingFor = entry.stop;
            target = 0;
            break;
        }
        const bool brake = light == Lamp::Red || (light == Lamp::Yellow && stoppingM < gap);
        // As autoDriver.ts's creep: the light that would stop it caps it instead, and the lines beyond are
        // still read. Why not hold the crawl past the line as the Web's flag seems to: it is set afresh on
        // each look there too, so it lasts as long as a light ahead says stop.
        const bool creeps = brake && emergency;
        if (creeps) {
            target = std::min(target, creepMps);
            continue;
        }
        if (!brake && (!stop.mandatory || entry.at <= clearedAt))
            continue;
        if (gap < 1.9f && speed < .16f && stop.mandatory && !brake) {
            held += dt;
            if (held >= minimumStop) {
                clearedAt = entry.at;
                held = 0;
                continue;
            }
        }
        stoppingFor = entry.stop;
        target = std::min(target, stoppingSpeed(gap - .85f, 3.25f));
        break;
    }
    return std::max(0.f, target);
}

bool Traffic::spawn(const City& city, Point p, Point dir, const Player& user, const string& model,
                    float clearance) {
    const auto m = city.graph.locate(p, 18, dir);
    if (!m)
        return false;
    const auto& r = city.graph.roads[m.step.edge];
    const bool large = model == "bus" || model == "truck10t";
    if (r.width < (large ? 7 : 3.7f) || r.closed() || r.layer() != 0)
        return false;
    const Point start = r.lanePoint(m.step.sign, m.along);
    if (distance(start, user.focus()) < clearance)
        return false;
    Driver driver;
    driver.pose.model = model;
    const auto dimensions = driver.dimensions();
    for (const auto& other : cars)
        if (distance(start, other.pose.p) < dimensions.halfLength + other.dimensions().halfLength + 3.6f)
            return false;
    const auto front = r.direction(m.step.sign);
    const float h = r.height(start);
    if (city.collision(start, front, h, std::max(1.1f, dimensions.halfWidth), dimensions.halfLength))
        return false;
    auto path = city.graph.follow(start, front, 450, h, true);
    if (path.length() < 48 || distance(path.path.front(), start) > 2.6f)
        return false;
    driver.guide.install(city, std::move(path), dimensions, false);
    auto& pose = driver.pose;
    pose.p = driver.guide.route.path.front();
    pose.height = r.height(pose.p) + r.pavementLift();
    pose.yaw = yawOf(driver.guide.direction());
    // Fitting the route can displace the first sample relative to the
    // lane we queried. Test the actual spawn pose as well.
    const BodySweep atStart(pose, pose, dimensions);
    const bool occupied = atStart.walls(city) || meetsWalker(atStart) || user.occupied(atStart) ||
                          user.stoppingPath().vehicle(pose, dimensions);
    if (occupied)
        return false;
    driver.guide.checkBarriers(city, dimensions);
    // Ambient traffic has no destination to justify a dead end. A
    // truck that fits the first few metres can block a whole junction
    // when it reaches a narrower section of the same route.
    if (driver.guide.blockedAt)
        return false;
    const uint32_t seed = seedAt(start);
    pose.tint = rgb(model == "taxi"       ? 0x151922
                    : model == "truck10t" ? 0xe3e9e7
                                          : tokyo::cars[seed % std::size(tokyo::cars)]);
    driver.limit = .77f + random01(seed + 34) * .2f;
    driver.speed = std::min(6.f, driver.guide.speedFor(city, 0, 0, dimensions.halfLength, 0));
    driver.id = ++nextId;
    cars.push_back(std::move(driver));
    return true;
}
void Traffic::addBuses(const City& city, const Player& user, std::span<const BusLocation> buses) {
    for (const auto& b : buses)
        if (distance(b.pos, user.focus()) < 430)
            spawn(city, b.pos, heading(b.yaw), user, "bus", 22);
}
void Traffic::populate(const City& city, const Player& user) {
    const Point center = user.focus();
    const BodySweep path = user.stoppingPath();
    auto makePerson = [&](Point a, Point b, bool crossing, int signal, float minimumSpeed = 0.f) {
        const uint32_t seed = hash32(++sequence);
        if (distance(a, b) < 5 || distance(a, center) > 164 || distance(b, center) > 180)
            return;
        if ((seed & 1) != 0)
            std::swap(a, b);
        const bool bike = !crossing && seed % 12 == 0;
        const float t = crossing ? 0.f : random01(seed + 4);
        const Point p = mix(a, b, t);
        const float height = city.walkingHeight(p, crossing);
        const bool occupied =
            path.pedestrian(p, height) || user.blocksWalk(p, p, height) || blocksWalker(p, p, height);
        if (occupied)
            return;
        for (auto q : {a, b, p})
            if (city.blocked(q, height, .39f))
                return;
        for (const auto& person : people)
            if (distance(p, person.pose.p) < 1.3f)
                return;
        const float speed = std::max(minimumSpeed, (bike ? 2.5f : 1.05f) + random01(seed + 1) * .61f);
        WalkerPose pose{p,
                        height,
                        yawOf(b - a),
                        0,
                        .91f + random01(seed + 2) * .15f,
                        rgb(shirts[seed % std::size(shirts)])};
        if (bike)
            pose.model = "bicycle";
        people.push_back({pose, a, b, t, speed, signal, crossing, ++nextId});
    };
    for (const auto& leg : city.walkLegs) {
        const bool nearby =
            distance(leg.a, center) <= 148 && people.size() < capped(crossersNear, density.people);
        if (nearby)
            makePerson(leg.a, leg.b, true, leg.signal, leg.minimumSpeed);
    }
    std::unordered_set<int> seen;
    city.graph.edges.visit(center, 160, [&](int id) {
        if (people.size() >= capped(peopleFilled, density.people) || !seen.insert(id).second)
            return;
        const auto& r = city.graph.roads[id];
        if (r.layer() != 0 || r.width < 4 || distance(r.a, center) > 158 || r.length() < 7.f)
            return;
        for (int side : {1, -1}) {
            // Past 75 m a third of the pavements get a walker, and 多 keeps more of the rest so the share
            // grows with crowdScale (1.4 / 3). Why not only a higher cap: 普通 already walks every pavement
            // it keeps before reaching 95, so a cap alone left 多 no busier. Why a second draw: at 普通 and
            // 少 the first draw and the sequence stay as before, so the recorded scenarios replay.
            const uint32_t draw = hash32(sequence++ + id);
            const bool extra = density.people > 1 && random01(draw + 7) < (density.people - 1) * .5f;
            if (draw % 3 != 0 && !extra && distance(r.a, center) > 75)
                continue;
            const Point d = r.direction(side),
                        offset = left(d) * (r.width * .5f + 1.25f + .64f * random01(sequence));
            Point a = r.start(side) + offset + d * .8f, b = r.end(side) + offset - d * .8f;
            bool clear = true;
            const int n = std::max(1, int(std::ceil(distance(a, b))));
            for (int i = 0; i <= n; ++i) {
                const auto p = mix(a, b, float(i) / n);
                if (city.nearCut(p, .44f) || city.roadGap(p) < .42f || city.junctionGap(p) < .4f ||
                    city.blocked(p, city.surfaceHeight(p), .44f)) {
                    clear = false;
                    break;
                }
            }
            if (clear)
                makePerson(a, b, false, -1);
        }
    });
}
void Traffic::reset(const City& city, const Player& user, std::span<const BusLocation> buses,
                    Density chosen) {
    // The police units stay, without their routes (a new survey numbers its roads afresh; Police plans
    // again). Their ids too, so the cars spawned now are numbered after them.
    vector<Driver> units;
    int lastId = 0;
    for (auto& car : cars) {
        if (!car.official)
            continue;
        car.guide = Guidance{};
        car.routeOffset = {};
        lastId = std::max(lastId, car.id);
        units.push_back(std::move(car));
    }
    // So do those hurt and waiting for the ambulance.
    vector<Pedestrian> hurt;
    for (auto& who : people) {
        if (!who.awaited)
            continue;
        lastId = std::max(lastId, who.id);
        hurt.push_back(std::move(who));
    }
    *this = Traffic{};
    cars = std::move(units);
    people = std::move(hurt);
    // No part of the town's share below (the Web counts its patrols apart from the traffic).
    const size_t policeCars = cars.size();
    nextId = lastId;
    density = chosen;
    sequence = seedAt(city.center);
    const Point d = heading(user.car.yaw), center = user.focus();
    addBuses(city, user, buses);
    spawn(city, center + d * 31, -d, user, "traffic", 18);
    spawn(city, center + d * 49, d, user, "taxi", 25);
    spawn(city, center - d * 26, d, user, "traffic", 15);
    // 多 spawns no more cars here than 普通 and leaves the rest to tick's top-ups (carsKept at its share, 6
    // tries a tick). Why not all 95 at once with more tries: a reset runs on the main thread at every
    // changeCity (each recentreDistance of driving), and 95 routed cars made that one frame about twice
    // 普通's (median 54 ms against 25 ms, knowledge/metal-desktop.md). 少 still stops at its own share.
    const size_t carCap = capped(carsAtReset, std::min(1.f, density.cars));
    for (int i = 0; i < resetTries && cars.size() - policeCars < carCap; ++i) {
        const auto seed = hash32(++sequence);
        const Point p = center + heading(random01(seed) * 2 * pi) * (23 + random01(seed + 1) * 335);
        const auto facing = heading(random01(seed + 2) * 2 * pi);
        const string kind = seed % 7 == 0 ? "taxi" : seed % 17 == 0 ? "truck10t" : "traffic";
        spawn(city, p, facing, user, kind, 19);
    }
    populate(city, user);
}
float Traffic::junctionSpeed(const Graph& graph, const Driver& driver, const Pose& player,
                             float speed) const {
    const auto& guide = driver.guide;
    const float nose = driver.dimensions().halfLength;
    const auto approaching = [&](Point node, const auto& conflicts) {
        const auto check = [&](const Pose& pose, float velocity) {
            const bool sameLevel = std::abs(pose.height - driver.pose.height) <= 2.25f;
            if (!sameLevel || velocity <= 1)
                return false;
            const auto delta = node - pose.p;
            const auto dir = heading(pose.yaw);
            const float toward = dot(delta, dir);
            return toward > 0 && conflicts(delta, dir, toward, velocity);
        };
        if (check(player, speed))
            return true;
        return std::any_of(cars.begin(), cars.end(), [&](const auto& other) {
            return &other != &driver && !other.parked && check(other.pose, other.speed);
        });
    };
    for (const auto line : guide.lines) {
        const float gap = line.at - guide.along - nose;
        if (gap > 1.9f)
            break;
        const auto& stop = graph.stops[line.stop];
        const bool atSign = stop.mandatory && gap >= -.16f && driver.speed < .16f;
        if (!atSign)
            continue;
        const bool occupied = approaching(stop.junction, [&](Point delta, Point dir, float toward, float v) {
            const float d = length(delta);
            return v >= 1.5f && d >= 1 && d <= 35 && toward > .5f * d &&
                   std::abs(dot(stop.dir, dir)) < std::numbers::sqrt2_v<float> * .5f;
        });
        if (occupied)
            return 0;
    }
    float limit = 100;
    for (const auto& entry : guide.entries) {
        const float front = entry.waitAt - guide.along;
        const bool relevant = front > .5f && front + entry.edge <= body::ENTRY_LOOK_M;
        if (!relevant)
            continue;
        const float run = front + (entry.leftTurn ? 1 : 2) * entry.edge + 2 * nose;
        const float v = driver.speed;
        const float acceleration = launch(driver, 1);
        const float finalSpeed = std::sqrt(v * v + 2 * acceleration * run);
        const float clear = 2 * run / std::max(.1f, v + finalSpeed) + body::entryMargin;
        const bool occupied = approaching(entry.node, [&](Point delta, Point dir, float, float velocity) {
            const bool crosses =
                entry.leftTurn ? dot(dir, entry.exit) > .5f : std::abs(dot(dir, entry.approach)) < .7f;
            const float reach = std::min(body::entryReach, velocity * clear);
            if (!crosses || squared(delta) >= reach * reach)
                return false;
            return std::any_of(entry.crossing.begin(), entry.crossing.end(), [&](int edge) {
                const auto& road = graph.roads[edge];
                return std::abs(cross(delta, road.direction())) < road.width * .5f + 1;
            });
        });
        if (occupied)
            limit = std::min(limit, stoppingSpeed(front - nose - .25f, 3.25f));
    }
    return limit;
}

// 第50条 for the cars of the traffic: not into a junction box where the first slow vehicle in the lane
// beyond its start, the player's car included, leaves no room for the car past its end (autoDriver.ts
// junctions, its zones, which the Web holds the autopilot to; its traffic-ai.ts has no such rule). Why the
// traffic here: its cars yield to each other's and the player's paths (turnConflict, crossingSpeed, the
// player's body ahead), and a car that went on into the box behind a standing one closed a ring there:
// the autopilot, waiting mid-turn to turn right, on an oncoming car stopped in the box; that car on one
// crossing in front of it; and that one on the autopilot or on the car behind it (秋葉原 → 東京駅 and
// 銀座 → 芝公園, check-mac-routes, b9). Why not the autopilot only: both times it was already in the box
// when the ring closed (left there by a re-plan at a survey swap, or by its right-turn wait). Why not the
// junction's crosswalks too (the Web's zones take them): no ring through one was seen. The stop is this
// build's braking for the traffic (stoppingSpeed), not the Web's sqrt(2·BRAKE·0.7·d).
float Traffic::boxSpeed(const Driver& driver, const Player& user, int* waitsOn) const {
    const auto& guide = driver.guide;
    const auto& route = guide.route;
    const auto& boxes = guide.boxes;
    const float nose = driver.dimensions().halfLength;
    const float front = guide.along + nose;
    // Boxes closer than the car stopped short of the next one (its body and the metre before the line)
    // are one stretch: the bundled roads break a junction into nodes metres apart, and a car held at the
    // next box's start stood with its back in the box before it (z 0.10 … 4.50 in a box of ±3.5 m, two
    // junctions 9 m apart), across the street there and the player's turn (measure-offline-routes 8-2,
    // 芝公園 → 東京タワー, b9). Why not the Web's box by box (autoDriver.ts junctions): there one car, the
    // autopilot, is held to it; here every car of the traffic is, and each one left in the box before
    // holds up that street.
    const float link = 2 * nose + body::BOX_SHORT_M;
    float limit = 100;
    size_t next = 0;
    while (next < boxes.size()) {
        const size_t first = next;
        size_t last = first;
        while (last + 1 < boxes.size()) {
            const auto& following = boxes[last + 1];
            const bool seen = following.at <= guide.along + body::BOX_AHEAD_M;
            const bool joined = following.at - following.half - (boxes[last].at + boxes[last].half) < link;
            if (!seen || !joined)
                break;
            ++last;
        }
        next = last + 1;
        const bool beyond = boxes[first].at > guide.along + body::BOX_AHEAD_M;
        if (beyond)
            break;
        // The first box of the stretch the car is not in yet: its start is where the car stops. Inside
        // one already, it still stops short of the next (box by box, as the Web).
        size_t entry = first;
        while (entry <= last) {
            const auto& box = boxes[entry];
            const bool behind = box.at < guide.along - body::BOX_BEHIND_M;
            const bool inside = front > box.at - box.half + body::BOX_INSIDE_M;
            if (!behind && !inside)
                break;
            ++entry;
        }
        const bool entered = entry > last;
        if (entered)
            continue;
        const float start = boxes[entry].at - boxes[entry].half, end = boxes[last].at + boxes[last].half;
        // The nearest slow vehicle in the lane whose back is past the box's start. One whose centre is
        // farther than the room the car needs plus the longest body (a truck's) leaves that room.
        const float reach =
            std::min(route.length(), end + 2 * nose + body::BOX_ROOM_M + body::truck10tHalfLength);
        const float radius = reach - guide.along + 2 * body::IN_LANE;
        float nearest = std::numeric_limits<float>::max(), nearestHalf = 0;
        int nearestId = 0;
        const auto consider = [&](const Pose& pose, float speed, VehicleBody shape, int id) {
            const bool level = std::abs(pose.height - driver.pose.height) < 2.25f;
            if (!level || squared(pose.p - driver.pose.p) > radius * radius)
                return;
            // Placed from as far back as the vehicles looked at reach, as the Web's look places them from
            // behind the car (autoDriver.ts look). Why not from the car on: a route that turns back across
            // its own way (the U-turns in the junction at 平河町二丁目, measure-offline-routes 0-5) then
            // places a car behind it on the way back, ahead of it, and an earlier version of b9 had two
            // such cars waiting on each other there. Why not the Web's 60 m: a literal of its look, not a
            // rule, and nothing past the radius is looked at here.
            const float s = route.project(pose.p, std::max(0.f, guide.along - radius), reach);
            const Point path = route.tangent(s), facing = heading(pose.yaw);
            const bool slow = speed * dot(facing, path) < body::BOX_SLOW_MPS;
            const bool inLane =
                distance(pose.p, route.sample(s)) < body::IN_LANE + shape.widthBeyond(facing, path);
            const float half = shape.reach(facing, path);
            const bool past = s > guide.along && s + half > start;
            const bool nearer = slow && inLane && past && s < nearest;
            if (!nearer)
                return;
            nearest = s;
            nearestHalf = half;
            nearestId = id;
        };
        for (const auto& other : cars)
            if (&other != &driver && !other.parked)
                consider(other.pose, other.speed, other.dimensions(), other.id);
        consider(user.car, user.speed, playerBody, 0);
        const bool none = nearest == std::numeric_limits<float>::max();
        if (none)
            continue;
        const float room = nearest - nearestHalf - end;
        const bool stuck = room < 2 * nose + body::BOX_ROOM_M;
        if (!stuck)
            continue;
        const float stop = stoppingSpeed(start - body::BOX_SHORT_M - front, 3.25f);
        const bool tighter = stop < limit;
        if (!tighter)
            continue;
        limit = stop;
        if (waitsOn)
            *waitsOn = nearestId;
    }
    return limit;
}

// The cars let into their box this tick: in each ring of cars standing for each other, each held by 第50条
// for the next or following it, the held one with the lowest id. Why: 第50条 is the Web autopilot's rule
// (autoDriver.ts junctions), one car held to it, and there it closes no ring with the cars it follows;
// here every car of the traffic is, and a ring with one held by it cannot undo itself: at a junction of
// four ways one held for a car past its box, that car behind one turning across, and that one behind the
// first's queue, stood for good with the autopilot behind them (measure-offline-routes 1-3, b9; the car let
// in there then stood behind the next in the box, and the junction stayed locked by following alone,
// knowledge/mac-lane-plan.md). Why only rings with a car held by 第50条: one of them
// going into its box is what the traffic did before it; a ring of following alone is no rule of this
// batch's to undo. Why not drop 第50条 for a car standing a while: that lets in a car waiting on one that
// stands for a reason of its own (a light, the queue past it), the step that closed the rings 第50条 was
// put in for (秋葉原 → 東京駅, 銀座 → 芝公園). Why the lowest id: any one breaks the ring; the id keeps it
// the same car tick after tick, so the car let in goes on rather than another starting instead.
vector<size_t> Traffic::boxRingReleases(std::span<const Driver> cars, std::span<const BoxWait> waits) {
    std::unordered_map<int, size_t> index;
    for (size_t i = 0; i < cars.size(); ++i)
        index[cars[i].id] = i;
    const auto next = [&](size_t i) -> std::optional<size_t> {
        const auto& wait = waits[i];
        const int on = wait.held() ? wait.waitsOn : wait.following() ? wait.aheadOn : 0;
        const auto found = index.find(on);
        if (on == 0 || found == index.end())
            return {};
        return found->second;
    };
    // 0 unseen, 1 on the walk now, 2 done.
    vector<int> state(cars.size(), 0);
    vector<size_t> released;
    for (size_t i = 0; i < cars.size(); ++i) {
        vector<size_t> walk;
        std::optional<size_t> at = i;
        while (at && state[*at] == 0) {
            state[*at] = 1;
            walk.push_back(*at);
            at = next(*at);
        }
        const bool ring = at && state[*at] == 1;
        if (ring) {
            const auto from = std::find(walk.begin(), walk.end(), *at);
            std::optional<size_t> lowest;
            for (auto k = from; k != walk.end(); ++k) {
                const bool candidate = waits[*k].held() && (!lowest || cars[*k].id < cars[*lowest].id);
                if (candidate)
                    lowest = *k;
            }
            if (lowest)
                released.push_back(*lowest);
        }
        for (const size_t k : walk)
            state[k] = 2;
    }
    return released;
}

void Traffic::clearAmbient() {
    std::erase_if(cars, [](const Driver& car) { return !car.official; });
    std::erase_if(people, [](const Pedestrian& who) { return !who.awaited; });
}
const Traffic::Pedestrian* Traffic::person(int id) const {
    const auto found = std::ranges::find(people, id, &Pedestrian::id);
    return found == people.end() ? nullptr : &*found;
}
void Traffic::knockDown(int id, bool awaited) {
    const auto found = std::ranges::find(people, id, &Pedestrian::id);
    if (found == people.end())
        return;
    auto& who = *found;
    who.hurt = true;
    who.awaited = awaited;
    // On no crossing any more: the cars stop for where they lie, not for where they were walking to.
    who.crossing = false;
    who.signal = -1;
    who.speed = 0;
    who.pose.stride = 0;
}
void Traffic::rescue(int id) {
    std::erase_if(people, [&](const Pedestrian& who) { return who.id == id; });
}
void Traffic::release(int id) {
    for (auto& who : people)
        if (who.id == id)
            who.awaited = false;
}
bool Traffic::hasOfficial() const {
    return std::ranges::any_of(cars, &Driver::official);
}
Traffic::Driver* Traffic::find(int id) {
    const auto found = std::ranges::find(cars, id, &Driver::id);
    return found == cars.end() ? nullptr : &*found;
}
const Traffic::Driver* Traffic::find(int id) const {
    const auto found = std::ranges::find(cars, id, &Driver::id);
    return found == cars.end() ? nullptr : &*found;
}
void Traffic::tick(const City& city, const Player& user, float seconds, float dt, const Guidance* pilot,
                   float rain, bool ambient) {
    // Decide from a common set of positions and speeds. In particular,
    // neither car in a merge gets to see the other one's next braking step.
    // Each active car's limits, 第50条's and the following's with the car each waits on (BoxWait), by
    // index in `cars`.
    vector<BoxWait> waits(cars.size());
    for (size_t i = 0; i < cars.size(); ++i) {
        auto& agent = cars[i];
        auto& guide = agent.guide;
        const bool active = !agent.parked && agent.hold <= 0 && !guide.route.empty();
        if (!active)
            continue;
        if (agent.held)
            continue;
        auto& wait = waits[i];
        wait.cruising = guide.speedFor(city, seconds, agent.speed, agent.dimensions().halfLength, dt, 1.2f,
                                       false, agent.emergency) *
                        agent.limit;
        wait.player = yieldToPlayer(agent, user, pilot);
        wait.ahead =
            safeSpeed(agent.pose, agent.speed, agent.dimensions().halfLength, &agent, nullptr, &wait.aheadOn);
        wait.junction = junctionSpeed(city.graph, agent, user.car, user.speed);
        wait.box = boxSpeed(agent, user, &wait.waitsOn);
    }
    for (const size_t i : boxRingReleases(cars, waits))
        waits[i].box = 100;
    for (size_t i = 0; i < cars.size(); ++i) {
        auto& agent = cars[i];
        const bool active = !agent.parked && agent.hold <= 0 && !agent.guide.route.empty();
        if (!active)
            continue;
        if (agent.held) {
            agent.targetSpeed = 0;
            agent.constraint = "held";
            continue;
        }
        const auto& wait = waits[i];
        const float target = std::min({wait.cruising, wait.player, wait.ahead, wait.junction, wait.box});
        agent.constraint = target == wait.cruising ? (agent.guide.stoppingFor >= 0 ? "stop" : "route")
                           : target == wait.player ? "player"
                                                   : "traffic";
        agent.targetSpeed = target;
    }
    for (auto& agent : cars) {
        auto& pose = agent.pose;
        auto& guide = agent.guide;
        const bool recovering = agent.hold > 0;
        if (recovering) {
            moveAfterImpact(agent, city, user, dt, rain);
            continue;
        }
        const bool stationary = agent.parked || guide.route.empty();
        if (stationary)
            continue;
        const float previous = agent.speed, target = agent.targetSpeed;
        const float grip = physics::surfaceGrip(rain);
        const bool heavy = pose.model == "bus" || pose.model == "truck10t";
        const float brake = std::min(6.8f, (heavy ? physics::brakeHeavy : physics::brakeCar) * grip);
        agent.speed =
            clamp(target, std::max(0.f, previous - brake * dt), previous + launch(agent, grip) * dt);
        const float step = agent.speed * dt;
        const float gap = length(agent.routeOffset);
        const bool returning = gap > 0;
        const auto offset = returning ? agent.routeOffset * std::max(0.f, 1 - .35f * step / gap) : Point{};
        const auto p = guide.route.sample(guide.along + step) + offset;
        const float wanted = yawOf(guide.direction(step));
        const float change = angleDelta(pose.yaw, wanted) * saturate(dt * 11);
        // The steering rack allows more yaw than the tyres can supply at
        // speed. Longitudinal demand uses the same friction circle.
        const float load = (agent.speed - previous) / dt;
        const float traction = physics::dryGrip * grip;
        const float lateral = std::sqrt(std::max(0.f, traction * traction - load * load));
        const float lock = std::min(step * std::tan(physics::maxSteer) / physics::wheelbase,
                                    dt * lateral / std::max(.1f, agent.speed));
        const float yaw = pose.yaw + clamp(change, -lock, lock);
        // The 30 Hz traffic step runs after the player's 120 Hz step.
        // Waiting for the player's next move lets an NPC enter a parked car.
        BodySweep sweep(pose.p, heading(pose.yaw), pose.height, agent.dimensions());
        sweep.destination = p;
        sweep.finish = heading(yaw);
        // The height difference on a steep approach can cross the level
        // threshold during a tick, after the horizontal bumpers overlap.
        const auto edge = guide.route.stepAt(guide.along + step);
        if (edge) {
            const auto& road = city.graph.roads[edge.edge];
            const float bed = road.height(p) + road.pavementLift();
            sweep.rise = clamp(bed - pose.height, -4.f * dt, 4.f * dt);
        }
        const bool occupied = std::any_of(cars.begin(), cars.end(), [&](const auto& other) {
            const bool nearby = &other != &agent && squared(other.pose.p - pose.p) < 15 * 15;
            return nearby &&
                   (sweep.vehicle(other.pose, other.dimensions()) || blocksCrossing(agent, other, p, yaw));
        });
        const bool againstPlayer = user.occupied(sweep);
        const bool blocked = occupied || againstPlayer || meetsWalker(sweep) || sweep.walls(city);
        if (blocked) {
            agent.constraint = againstPlayer ? "player" : "traffic";
            agent.speed = 0;
            agent.wait += dt;
            pose.lights.y = 1;
            continue;
        }
        agent.wait = agent.speed < .12f ? agent.wait + dt : 0;
        agent.routeOffset = offset;
        guide.along += step;
        const float turn = angleDelta(pose.yaw, yaw);
        pose.yaw = yaw;
        pose.p = p;
        pose.steer = step > 0 ? std::atan(physics::wheelbase * turn / step) : pose.steer;
        pose.rollWheels(step, 0, turn);
        if (edge) {
            const auto& road = city.graph.roads[edge.edge];
            pose.height += sweep.rise;
            const float grade = (road.y1 - road.y0) * edge.sign / std::max(.1f, road.length());
            pose.pitch = approach(pose.pitch, -std::atan(clamp(grade, -.22f, .22f)), dt, 10);
        }
        pose.lights.y = target < .2f || previous > agent.speed + .02f;
        const float delta = angleDelta(pose.yaw, yawOf(guide.direction(11)));
        pose.lights.z = std::abs(delta) > .64f && std::fmod(seconds, .74f) < .38f ? (delta > 0 ? -1 : 1) : 0;
    }
    // Going down takes FALL_S (pedestrians.ts step), with the town's traffic off too.
    for (auto& who : people)
        if (who.hurt)
            who.pose.fallen = std::min(1.f, who.pose.fallen + dt / pursuit::rules::FALL_S);
    if (ambient)
        movePeople(city, user, pilot, seconds, dt);
    replenish -= dt;
    if (replenish > 0)
        return;
    replenish = .65f;
    // Route buffers are finite even on a continuous avenue. Renew before braking for their ends.
    for (auto& agent : cars) {
        auto& guide = agent.guide;
        if (agent.official || agent.parked || agent.hold > 0 || agent.routeOffset != Point{} ||
            guide.remaining() > 62)
            continue;
        const auto& pose = agent.pose;
        const Point dir = heading(pose.yaw);
        auto route = city.graph.follow(pose.p, dir, 450, pose.height, true);
        const bool continues = route.length() > guide.remaining() + 24 &&
                               distance(route.path.front(), pose.p) < .65f &&
                               dot(route.tangent(0), dir) > .9f;
        if (continues) {
            guide.install(city, std::move(route), agent.dimensions(), false);
            guide.checkBarriers(city, agent.dimensions());
            guide.along = guide.route.project(pose.p, 0, 3);
            agent.routeOffset = pose.p - guide.route.sample(guide.along);
        }
    }
    std::erase_if(cars, [&](const auto& other) {
        if (other.official)
            return false;
        const float gap = distance(other.pose.p, user.focus());
        return gap > 455 || ((other.guide.remaining() < .5f || other.wait > 70) && gap > 50);
    });
    std::erase_if(people,
                  [&](const auto& who) { return !who.awaited && distance(who.pose.p, user.focus()) > 200; });
    if (!ambient)
        return;
    if (people.size() < capped(peopleKept, density.people))
        populate(city, user);
    const auto officials = size_t(std::ranges::count_if(cars, &Driver::official));
    for (int i = 0; i < 6 && cars.size() - officials < capped(carsKept, density.cars); i++) {
        const auto seed = hash32(++sequence);
        const Point p = user.focus() + heading(random01(seed) * 2 * pi) * (135 + random01(seed + 1) * 180);
        spawn(city, p, heading(random01(seed + 2) * 2 * pi), user, seed % 6 == 0 ? "taxi" : "traffic", 98);
    }
}
Pose Traffic::emergencyLit(Pose pose, const Frame& frame, float flashMs) {
    pose.lights.x = lampsLit(frame.hour, frame.rain);
    // vehicleModels.ts setBeacons: the left half lit in the even flashMs slots, the right in the odd.
    // Drive.metal reads the beacon as w's fours (4 left, 8 right) over the reversing lamp's w.
    const bool leftLit = int(std::floor(frame.clock * 1000 / flashMs)) % 2 == 0;
    pose.lights.w += leftLit ? 4.f : 8.f;
    return pose;
}
void Traffic::render(Frame& frame) const {
    for (const auto& agent : cars) {
        if (agent.beacons) {
            frame.traffic.push_back(emergencyLit(agent.pose, frame, pursuit::rules::BEACON_FLASH_MS));
            continue;
        }
        frame.traffic.emplace_back(agent.pose).lights.x = lampsLit(frame.hour, frame.rain);
    }
    for (const auto& person : people)
        frame.walkers.push_back(person.pose);
}
} // namespace tokyo
