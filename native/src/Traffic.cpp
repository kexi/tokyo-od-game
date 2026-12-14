#include "Traffic.hpp"
#include "LaneClearance.hpp"
#include "Powertrain.hpp"
#include <unordered_set>

namespace tokyo {
namespace {
constexpr unsigned cars[] = {0xeceee9, 0xdadad8, 0x262938, 0x626978, 0x153456,
                             0x351d28, 0xb9bcc6, 0x981c26, 0xfaf6ea, 0x27323a};
constexpr unsigned shirts[] = {0x2d3548, 0xd6dedf, 0x8b5954, 0x766452, 0x272931,
                               0x546f86, 0xedd6c1, 0x474643, 0xf7faf7, 0x838d76};
constexpr float trafficAcceleration = 2.55f;
const physics::Spec& engine(const Traffic::Driver& car) {
    const auto& model = car.pose.model;
    if (model == "bus")
        return physics::bus;
    if (model == "truck10t")
        return physics::truck10t;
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
float speedBehind(const Pose& car, float speed, float nose, Point p, float y, float ahead, float radius,
                  float width) {
    const Point diff = p - car.p;
    const Point dir = heading(car.yaw);
    const float forward = dot(diff, dir);
    const bool clear = forward <= 0 || forward > 60 || std::abs(y - car.height) > 2.25f ||
                       std::abs(dot(diff, left(dir))) > width;
    if (clear)
        return 100;
    const float gap = forward - radius - nose;
    return std::max(0.f, std::min(stoppingSpeed(gap - 1.5f + ahead * ahead / 7.4f),
                                  ahead + (gap - 2 - speed * .93f) * .66f));
}
std::optional<float> crossingSpeed(const Traffic::Driver& a, const Traffic::Driver& b) {
    const Point u = heading(a.pose.yaw), v = heading(b.pose.yaw);
    const float sine = cross(u, v);
    const bool separate = std::abs(sine) < .6f || std::abs(a.pose.height - b.pose.height) > 2.25f;
    if (separate)
        return {};
    const auto delta = b.pose.p - a.pose.p;
    const float da = cross(delta, v) / sine, db = cross(delta, u) / sine;
    const auto aBody = a.dimensions(), bBody = b.dimensions();
    const float ra = aBody.halfLength + (bBody.halfWidth + .35f) / std::abs(sine);
    const float rb = bBody.halfLength + (aBody.halfWidth + .35f) / std::abs(sine);
    if (da < -ra || db < -rb || da > 40 || db > 40)
        return {};
    const Point conflict = a.pose.p + u * da;
    const auto continues = [&](const Traffic::Driver& car, float ahead) {
        return ahead < 3 || distance(conflict, car.guide.route.sample(car.guide.along + ahead)) < 1.8f;
    };
    if (!continues(a, da) || !continues(b, db))
        return {};
    // Once a nose has entered the conflict, let that car clear the crossing. For simultaneous
    // arrivals the stable spawn identifier gives both observers the same tie-break.
    const float ta = (da - ra) / std::max(3.f, a.speed), tb = (db - rb) / std::max(3.f, b.speed);
    if (ta < tb || (ta == tb && a.id < b.id))
        return 100;
    const bool waiting = b.speed < .16f && db > rb + .3f;
    const float leaves = (db + rb) / std::max(.1f, b.speed);
    if (waiting || leaves + .65f < ta || tb > 3.2f)
        return {};
    return stoppingSpeed(da - ra - .85f, 4.2f);
}
struct TurnSpeeds {
    float player = 100, other = 100;
};
bool goesFirst(const Traffic::Driver& a, const Traffic::Driver& b, float room, float otherRoom) {
    // When braking has become impossible, reserve the shared part of the
    // paths for the car already entering it. Neither observer owns the tie.
    const auto committed = [](const Traffic::Driver& driver, float gap) {
        return gap < .3f + driver.speed * driver.speed / 13.6f;
    };
    const bool entered = committed(a, room), otherEntered = committed(b, otherRoom);
    if (entered != otherEntered)
        return entered;
    if (!entered && body::yieldToCars) {
        const auto waiting = [](const Traffic::Driver& driver) {
            return driver.speed < .5f && driver.guide.stoppingFor >= 0;
        };
        if (waiting(a) != waiting(b))
            return waiting(b);
        const auto turnsRight = [](const Traffic::Driver& driver, float gap) {
            return cross(heading(driver.pose.yaw), driver.guide.direction(gap + body::turnClear)) > .32f;
        };
        const bool right = turnsRight(a, room), otherRight = turnsRight(b, otherRoom);
        const auto approaching = [](float distance, float speed, float gap, float turningSpeed) {
            const float clear = (gap + body::turnClear) / std::max(2.f, turningSpeed) + body::turnMargin;
            return speed > .5f && distance < body::turnReach && distance < speed * clear;
        };
        if (right && !otherRight && approaching(otherRoom, b.speed, room, a.speed))
            return false;
        if (otherRight && !right && approaching(room, a.speed, otherRoom, b.speed))
            return true;
    }
    return room < otherRoom || (room == otherRoom && a.id < b.id);
}
// Two opposing turning arcs can overlap even though neither driver's current
// heading points at the other car. Both controllers must agree which one
// clears the shared area first, including when one has come to a full stop.
std::optional<TurnSpeeds> turnConflict(const Guidance& pilot, const Pose& car, float speed, float nose,
                                       const Traffic::Driver& other, const Traffic::Driver* me = nullptr) {
    const auto delta = other.pose.p - car.p;
    const auto u = heading(car.yaw), v = heading(other.pose.yaw);
    const bool separate = other.parked || other.guide.route.empty() || pilot.route.empty() ||
                          squared(delta) > 42 * 42 || std::abs(other.pose.height - car.height) > 2.25f ||
                          dot(u, v) > (me ? -.55f : -.2f) || dot(delta, u) < -nose ||
                          dot(delta, v) > other.dimensions().halfLength;
    if (separate)
        return {};
    constexpr int ahead = 28;
    const auto clearance = std::abs(cross(u, v)) < .08f ? .10f : .45f;
    const float width = me ? me->dimensions().halfWidth : playerBody.halfWidth;
    const float clear = width + other.dimensions().halfWidth + clearance;
    std::array<Point, ahead + 1> opposing;
    const auto& guide = other.guide;
    const int last = std::min(int(guide.remaining()), ahead);
    for (int j = 0; j <= last; ++j)
        opposing[j] = guide.route.sample(guide.along + j);
    int a = ahead + 1, b = ahead + 1;
    const int end = std::min(int(pilot.remaining()), ahead);
    for (int i = 0; i <= end; ++i) {
        const auto p = pilot.route.sample(pilot.along + i);
        for (int j = 0; j <= last && j < b; ++j) {
            if (squared(p - opposing[j]) > clear * clear)
                continue;
            a = std::min(i, a);
            b = j;
            break;
        }
    }
    if (a > ahead)
        return {};
    const float room = a - nose, otherRoom = b - other.dimensions().halfLength;
    const bool urgent = std::min(room, otherRoom) < 6 ||
                        std::min(room / std::max(2.f, speed), otherRoom / std::max(2.f, other.speed)) < 3.5f;
    if (!urgent)
        return {};
    // Leave the footprint free for the car closer to entering it. A fixed
    // approach margin covers the metre sampling and the vehicle's overhang.
    const bool first = me ? goesFirst(*me, other, room, otherRoom) : room <= otherRoom;
    if (!first)
        return TurnSpeeds{stoppingSpeed(room - 1.55f, 3.25f), 100};
    return TurnSpeeds{100, stoppingSpeed(otherRoom - 1.55f, 3.25f)};
}
float yieldToPlayer(const Traffic::Driver& other, const Pose& car, float speed, const Guidance* pilot) {
    const Point diff = car.p - other.pose.p;
    const bool outside = squared(diff) > 55 * 55 || std::abs(car.height - other.pose.height) > 2.25f;
    if (outside)
        return 100;
    const float angle = car.yaw - other.pose.yaw;
    const float sin = std::abs(std::sin(angle));
    const float projected = std::max(0.f, speed * std::cos(angle));
    const float following =
        speedBehind(other.pose, other.speed, other.dimensions().halfLength, car.p, car.height, projected,
                    playerBody.reach(heading(car.yaw), heading(other.pose.yaw)),
                    other.dimensions().halfWidth + .09f +
                        playerBody.reach(heading(car.yaw), left(heading(other.pose.yaw))));
    if (pilot) {
        const auto turn = turnConflict(*pilot, car, speed, 2.16f, other);
        if (turn)
            return std::min(following, turn->other);
    }
    const bool alreadyAhead =
        std::cos(angle) > .45f && dot(diff, heading(other.pose.yaw)) < -other.dimensions().halfLength;
    if (alreadyAhead || sin < .28f || speed < .2f || other.speed < .2f)
        return following;
    // Long vehicles need to yield before their nose reaches the player's projected turning path.
    const float yawRate = speed * std::tan(car.steer) / 2.7f;
    const auto& guide = other.guide;
    for (int i = 1; i <= 12; ++i) {
        const float t = .25f * i;
        const auto point = car.p + heading(car.yaw + yawRate * t * .5f) * (speed * t);
        const auto direction = guide.direction(other.speed * t);
        const auto separation = point - guide.route.sample(guide.along + other.speed * t);
        const auto future = heading(car.yaw + yawRate * t);
        const float width = other.dimensions().halfWidth + .11f + playerBody.reach(future, left(direction));
        if (std::abs(dot(separation, left(direction))) > width)
            continue;
        if (std::abs(dot(separation, direction)) >
            other.dimensions().halfLength + .3f + playerBody.reach(future, direction))
            continue;
        return std::min(following, stoppingSpeed(other.speed * t - 1.65f, 3.2f));
    }
    return following;
}
std::optional<float> rightTurnSpeed(const Guidance& guide, float nose, const Traffic::Driver& other) {
    if (other.parked || other.speed <= .5f)
        return {};
    const auto p = other.pose.p, direction = heading(other.pose.yaw);
    for (const auto& turn : guide.turns) {
        const float room = turn.waitAt - guide.along - nose;
        if (room > 55)
            break;
        if (room < -.5f)
            continue;
        const float alignment = dot(turn.approach, direction);
        if (alignment > body::LINED_UP)
            continue;
        const auto delta = turn.node - p;
        const float forward = dot(delta, direction);
        const bool oncoming = alignment < -.7f && std::abs(cross(delta, direction)) < turn.halfWidth + 2 &&
                              forward > -turn.halfWidth &&
                              forward < turn.halfWidth + other.speed * body::YIELD_TIME;
        const float reach = turn.halfWidth + body::TURN_LOOK_M;
        const bool nearby = squared(delta) < reach * reach;
        const float end = std::min(guide.route.length(), turn.at + body::TURN_EXIT_M);
        if (oncoming || (nearby && crossesTurn(guide.route, guide.along, end, p, direction, other.speed)))
            return stoppingSpeed(room - .55f, 3.25f);
    }
    return {};
}
float mergingSpeed(const Guidance& guide, float speed, float nose, const Traffic::Driver& other) {
    if (guide.route.empty())
        return 100;
    // A queuing driver's rear corner can still be across the route. Use the
    // observed pose at a standstill, including when no path is available.
    const bool stationary = other.speed < .25f || other.guide.route.empty();
    const Point observed = heading(other.pose.yaw);
    const auto body = other.dimensions();
    const float reach = std::max(4.f, speed);
    // A car turning onto this road becomes the leader before its centre crosses our lane line.
    // Compare the swept paths rather than waiting until it is already in the braking distance.
    for (int i = 1; i <= 14; ++i) {
        const float t = .25f * i;
        const float travel = t * reach;
        const Point mine = guide.route.sample(guide.along + travel);
        const Point u = guide.direction(travel);
        const float advance = other.speed * t;
        const Point his = stationary ? other.pose.p : other.guide.route.sample(other.guide.along + advance);
        const auto delta = his - mine;
        if (squared(delta) > 144)
            continue;
        const Point v = stationary ? observed : other.guide.direction(advance);
        const float forward = dot(delta, u);
        const float width = playerBody.halfWidth + body.reach(v, left(u)) + .18f;
        if (std::abs(dot(delta, left(u))) > width)
            continue;
        const float extent = body.reach(v, u);
        if (forward < -nose - extent || forward > nose + extent + 2)
            continue;
        const float ahead = std::max(0.f, other.speed * dot(u, v));
        const float room = travel + forward - nose - extent - 2.2f;
        return stoppingSpeed(room + ahead * ahead / 7.4f, 3.4f);
    }
    return 100;
}
} // namespace

bool crossesTurn(const Route& route, float begin, float end, Point p, Point direction, float speed) {
    if (route.empty() || end <= begin || speed < .5f)
        return false;
    // The actual turn is curved. A straight projection of our own current
    // heading misses a vehicle crossing the exit from a side street.
    const auto finish = p + direction * (speed * body::YIELD_TIME);
    float gap = 1e6f, closest = begin;
    bool crosses = false;
    const int count = int(std::ceil(end - begin));
    for (int i = 0; i <= count; ++i) {
        const float at = std::min(end, begin + i);
        const auto point = route.sample(at);
        const float current = squared(point - p);
        if (current < gap) {
            closest = at;
            gap = current;
        }
        // Closest approach over the whole interval avoids gaps between
        // successive quarter-second observations of a fast vehicle.
        crosses |=
            squared(point - nearest(point, p, finish)) < body::TURN_CROSS_CLEAR * body::TURN_CROSS_CLEAR;
    }
    const bool leader =
        gap < body::IN_LANE * body::IN_LANE && dot(route.tangent(closest), direction) > body::TURN_LINED_UP;
    return crosses && !leader;
}

void Guidance::install(const City& city, Route path, VehicleBody body) {
    *this = Guidance{};
    fitLaneClearance(city, path, body);
    route = std::move(path);
    const auto& g = city.graph;
    std::unordered_set<int> seen;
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
                if (alignment < .64f || seen.contains(i))
                    return;
                const float s = dot(stop.line - a, stop.dir) / alignment;
                const bool crosses = s >= -.1f && s < len + .1f && stop.covers(a + d * s);
                if (!crosses)
                    return;
                seen.insert(i);
                lines.push_back({route.at[j - 1] + s, i});
            });
        }
    }
    std::sort(lines.begin(), lines.end(), [](auto a, auto b) { return a.at < b.at; });
}
Point Guidance::direction(float offset) const {
    return route.tangent(along + offset);
}
float Guidance::speedFor(const City& city, float seconds, float speed, float nose, float dt,
                         float minimumStop) {
    stoppingFor = -1;
    if (route.empty())
        return 0;
    const auto& g = city.graph;
    const Point p = route.sample(along), d = direction();
    const auto at = route.stepAt(along);
    const bool separated = at && g.roads[at.edge].layer() != 0;
    const auto m = separated ? Match{at, p} : g.locate(p, 10, d);
    float target = 8;
    if (m) {
        const auto& road = g.roads[m.step.edge];
        target = road.slow ? 2.55f : road.limit / 3.6f - .45f;
        if (road.width < 5)
            target = std::min(target, 5.f);
    }
    target = std::min(target, stoppingSpeed(remaining() - .25f));
    Point before = d;
    for (int offset = 4; offset < 44 && offset < remaining(); offset += 4) {
        const Point after = direction(offset);
        const float angle = std::acos(clamp(dot(before, after), -1.f, 1.f));
        const float corner = std::sqrt(9.f / std::max(.02f, angle));
        target = std::min(target, stoppingSpeed(std::max(0, offset - 7) + corner * corner / 7.4f));
        before = after;
    }
    for (const auto& entry : lines) {
        const float gap = entry.at - along - nose;
        if (gap < -.16f)
            continue;
        if (gap > 65)
            break;
        const auto& stop = g.stops[entry.stop];
        const auto light = stop.signal < 0 ? Lamp::Green : g.signals[stop.signal].lamp(stop.dir, seconds);
        const bool brake = light == Lamp::Red || (light == Lamp::Yellow && speed * speed / 11 < gap);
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
    driver.guide.install(city, std::move(path), dimensions);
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
        const bool occupied = path.pedestrian(p, height).has_value();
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
        const bool nearby = distance(leg.a, center) <= 148 && people.size() < 52;
        if (nearby)
            makePerson(leg.a, leg.b, true, leg.signal, leg.minimumSpeed);
    }
    std::unordered_set<int> seen;
    city.graph.edges.visit(center, 160, [&](int id) {
        if (people.size() >= 95 || !seen.insert(id).second)
            return;
        const auto& r = city.graph.roads[id];
        if (r.layer() != 0 || r.width < 4 || distance(r.a, center) > 158 || r.length() < 7.f)
            return;
        for (int side : {1, -1}) {
            if (hash32(sequence++ + id) % 3 != 0 && distance(r.a, center) > 75)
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
void Traffic::reset(const City& city, const Player& user, std::span<const BusLocation> buses) {
    *this = Traffic{};
    sequence = seedAt(city.center);
    const Point d = heading(user.car.yaw), center = user.focus();
    addBuses(city, user, buses);
    spawn(city, center + d * 31, -d, user, "traffic", 18);
    spawn(city, center + d * 49, d, user, "taxi", 25);
    spawn(city, center - d * 26, d, user, "traffic", 15);
    for (int i = 0; i < 480 && cars.size() < 62; ++i) {
        const auto seed = hash32(++sequence);
        const Point p = center + heading(random01(seed) * 2 * pi) * (23 + random01(seed + 1) * 335);
        const auto facing = heading(random01(seed + 2) * 2 * pi);
        const string kind = seed % 7 == 0 ? "taxi" : seed % 17 == 0 ? "truck10t" : "traffic";
        spawn(city, p, facing, user, kind, 19);
    }
    populate(city, user);
}
float Traffic::safeSpeed(const Pose& car, float speed, float nose, const Driver* me,
                         const Guidance* pilot) const {
    float limit = 100;
    for (const auto& other : cars) {
        if (&other == me || squared(other.pose.p - car.p) > 64 * 64)
            continue;
        if (pilot && std::abs(other.pose.height - car.height) < 2.25f) {
            const auto across = rightTurnSpeed(*pilot, nose, other);
            if (across)
                limit = std::min(limit, *across);
            const auto turn = turnConflict(*pilot, car, speed, nose, other);
            const auto ahead = dot(other.pose.p - car.p, heading(car.yaw));
            if (turn)
                limit = std::min(limit, turn->player);
            else if (ahead > 0)
                limit = std::min(limit, mergingSpeed(*pilot, speed, nose, other));
        }
        if (me) {
            const auto turn = turnConflict(me->guide, car, speed, nose, other, me);
            if (turn) {
                limit = std::min(limit, turn->player);
                continue;
            }
            const auto crossing = crossingSpeed(*me, other);
            if (crossing) {
                limit = std::min(limit, *crossing);
                continue;
            }
        }
        // A shallow angle already puts the far corner into our path. The old
        // 1 - cos approximation grew quadratically and missed turning buses.
        const Point path = heading(car.yaw), vehicle = heading(other.pose.yaw);
        const auto shape = other.dimensions();
        const float angle = dot(path, vehicle);
        const float radius = shape.reach(vehicle, path);
        const float own = me ? me->dimensions().halfWidth : playerBody.halfWidth;
        const float width =
            std::max(body::IN_LANE, own + body::OTHER_WIDTH_HALF) + shape.widthBeyond(vehicle, path);
        limit = std::min(limit, speedBehind(car, speed, nose, other.pose.p, other.pose.height,
                                            std::max(0.f, other.speed * angle), radius, width));
    }
    for (const auto& person : people) {
        const auto p = person.pose.p;
        if (squared(p - car.p) > 52 * 52)
            continue;
        limit = std::min(limit, speedBehind(car, speed, nose, p, person.pose.height, 0, .48f, 1.55f));
        if (!person.crossing || person.progress <= 0 || person.progress >= 1)
            continue;
        const auto prediction = clamp(distance(p, car.p) / std::max(2.f, speed), .2f, 2.5f);
        const auto advance = std::min(distance(person.end, p), person.speed * prediction);
        const auto future = p + unit(person.end - person.start) * advance;
        limit = std::min(limit, speedBehind(car, speed, nose, future, person.pose.height, 0, .48f, 1.75f));
    }
    return limit;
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

void Traffic::tick(const City& city, const Player& user, float seconds, float dt, const Guidance* pilot,
                   float rain) {
    // Decide from a common set of positions and speeds. In particular,
    // neither car in a merge gets to see the other one's next braking step.
    for (auto& agent : cars) {
        auto& guide = agent.guide;
        const bool active = !agent.parked && agent.hold <= 0 && !guide.route.empty();
        if (!active)
            continue;
        const float cruising =
            guide.speedFor(city, seconds, agent.speed, agent.dimensions().halfLength, dt, 1.2f) * agent.limit;
        const float player = yieldToPlayer(agent, user.car, user.speed, pilot);
        const float ahead = safeSpeed(agent.pose, agent.speed, agent.dimensions().halfLength, &agent);
        const float junction = junctionSpeed(city.graph, agent, user.car, user.speed);
        const float target = std::min({cruising, player, ahead, junction});
        agent.constraint = target == cruising ? (guide.stoppingFor >= 0 ? "stop" : "route")
                           : target == player ? "player"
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
            return nearby && sweep.vehicle(other.pose, other.dimensions());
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
    for (auto& person : people) {
        const Point dir = unit(person.end - person.start);
        const float gap = distance(person.end, person.start);
        const bool wait = person.signal >= 0 && person.progress == 0 &&
                          city.graph.signals[person.signal].walkLeft(dir, seconds) < gap / person.speed;
        if (wait) {
            person.pose.stride = 0;
            continue;
        }
        person.progress += dt * person.speed / gap;
        if (person.progress >= 1) {
            std::swap(person.start, person.end);
            person.progress = 0;
        }
        const auto d = unit(person.end - person.start);
        auto& pose = person.pose;
        pose.p = mix(person.start, person.end, person.progress);
        pose.height = city.walkingHeight(pose.p, person.crossing);
        pose.stride = .48f * std::sin(5.15f * person.progress * gap);
        pose.yaw += angleDelta(pose.yaw, yawOf(d)) * saturate(dt * 8);
    }
    replenish -= dt;
    if (replenish > 0)
        return;
    replenish = .65f;
    // Route buffers are finite even on a continuous avenue. Renew before braking for their ends.
    for (auto& agent : cars) {
        auto& guide = agent.guide;
        if (agent.parked || agent.hold > 0 || agent.routeOffset != Point{} || guide.remaining() > 62)
            continue;
        const auto& pose = agent.pose;
        const Point dir = heading(pose.yaw);
        auto route = city.graph.follow(pose.p, dir, 450, pose.height, true);
        const bool continues = route.length() > guide.remaining() + 24 &&
                               distance(route.path.front(), pose.p) < .65f &&
                               dot(route.tangent(0), dir) > .9f;
        if (continues) {
            guide.install(city, std::move(route), agent.dimensions());
            guide.along = guide.route.project(pose.p, 0, 3);
            agent.routeOffset = pose.p - guide.route.sample(guide.along);
        }
    }
    std::erase_if(cars, [&](const auto& other) {
        const float gap = distance(other.pose.p, user.focus());
        return gap > 455 || ((other.guide.remaining() < .5f || other.wait > 70) && gap > 50);
    });
    std::erase_if(people, [&](const auto& who) { return distance(who.pose.p, user.focus()) > 200; });
    if (people.size() < 65)
        populate(city, user);
    for (int i = 0; i < 6 && cars.size() < 60; i++) {
        const auto seed = hash32(++sequence);
        const Point p = user.focus() + heading(random01(seed) * 2 * pi) * (135 + random01(seed + 1) * 180);
        spawn(city, p, heading(random01(seed + 2) * 2 * pi), user, seed % 6 == 0 ? "taxi" : "traffic", 98);
    }
}
void Traffic::render(Frame& frame) const {
    for (const auto& agent : cars) {
        auto& pose = frame.traffic.emplace_back(agent.pose);
        pose.lights.x = frame.hour < 6.5f || frame.hour > 17.35f || frame.rain > .15f;
    }
    for (const auto& person : people)
        frame.walkers.push_back(person.pose);
}
} // namespace tokyo
