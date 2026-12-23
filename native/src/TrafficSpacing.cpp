#include "Powertrain.hpp"
#include "Traffic.hpp"

namespace tokyo {
using physics::stoppingSpeed;

namespace {
float followingSpeed(float gap, float speed, float ahead) {
    return std::max(0.f, std::min(stoppingSpeed(gap - 1.5f + ahead * ahead / 7.4f),
                                  ahead + (gap - 2 - speed * .93f) * .66f));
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
    return followingSpeed(forward - radius - nose, speed, ahead);
}

// During a turn the front corner can reach the pavement before the walker
// is inside the straight-ahead braking corridor. Sweep the rear-axle arc
// over the stopping distance; use relative motion so a walker can clear it.
float pedestrianTurnSpeed(const Pose& car, VehicleBody body, float speed, const Traffic::Pedestrian& walker) {
    constexpr float deceleration = 4.2f;
    const float reach = clamp(speed * speed / (2 * deceleration) + .25f * speed + .85f, 1.5f, 12.f);
    const auto p = walker.pose.p;
    const float range = reach + body.halfLength + 3;
    const bool separate = std::abs(car.steer) < .02f || squared(p - car.p) > range * range ||
                          std::abs(walker.pose.height - car.height) > 1.7f;
    if (separate)
        return 100;
    const auto u = heading(car.yaw);
    const float curvature = std::tan(car.steer) / physics::wheelbase;
    const auto walking = walker.progress > 0 ? walker.speed : 0.f;
    const auto path = walker.end - p;
    const float remaining = length(path);
    const auto dir = unit(path);
    const int parts = int(std::ceil(reach));
    const float step = reach / parts;
    const float turn = curvature * step;
    BodySweep sweep(car.p, u, car.height, body);
    Point center = car.p;
    for (int i = 1; i <= parts; ++i) {
        sweep.finish = heading(car.yaw + turn * i);
        const auto mid = unit(sweep.start + sweep.finish);
        center += mid * step + (sweep.finish - sweep.start) * Wheel::axle;
        const float time = i * step / std::max(1.5f, speed);
        sweep.destination = center - dir * std::min(remaining, walking * time);
        const auto hit = sweep.pedestrian(p, walker.pose.height);
        if (hit)
            return stoppingSpeed((i - 1 + hit->fraction) * step - .75f, deceleration);
        sweep.start = sweep.finish;
        sweep.origin = sweep.destination;
    }
    return 100;
}

float crosswalkSpeed(const Pose& car, const Guidance& guide, float speed, VehicleBody body,
                     const Traffic::Pedestrian& walker) {
    const float ahead = std::min(guide.remaining(), clamp(speed * speed / 6.5f + 9.f, 15.f, 44.f));
    const auto p = walker.pose.p;
    const auto nearSide = walker.progress > 0 ? nearest(car.p, p, walker.end) : p;
    const bool distant = std::abs(car.height - walker.pose.height) > 1.7f ||
                         squared(nearSide - car.p) > (ahead + 3) * (ahead + 3);
    if (distant)
        return 100;
    // A turn can cut across the waiting end of a crosswalk. Stopping only
    // when facing the pedestrian leaves our bonnet across their path.
    const float width = body.halfWidth + .55f;
    float entry = ahead;
    for (int i = 0; i < ahead; ++i) {
        const auto center = guide.route.sample(guide.along + i);
        const auto crossing = nearest(center, walker.start, walker.end);
        const bool near = squared(center - crossing) < width * width;
        if (near)
            entry = std::min(entry, float(i));
        // A long vehicle may cover the whole crosswalk before the pedestrian
        // reaches the lane centre. Keep the remaining part of the crossing free.
        const Point foot = walker.progress > 0 ? nearest(center, p, walker.end) : p;
        const bool occupied = squared(center - foot) < width * width;
        if (occupied)
            return stoppingSpeed(entry - body.halfLength - 1.15f, 3.25f);
    }
    return 100;
}

std::optional<float> crossingSpeed(const Traffic::Driver& a, const Traffic::Driver& b) {
    const Point u = heading(a.pose.yaw), v = heading(b.pose.yaw);
    const float sine = cross(u, v), alignment = dot(u, v);
    // Even a shallow merge can close the lateral gap within the 40 m
    // approach. Below one metre of convergence use ordinary following.
    constexpr float approach = 40;
    const bool separate = std::abs(sine) < (alignment > 0 ? 1.f / approach : .6f) ||
                          std::abs(a.pose.height - b.pose.height) > 2.25f || b.parked ||
                          b.guide.route.empty();
    if (separate)
        return {};
    const auto delta = b.pose.p - a.pose.p;
    const float da = cross(delta, v) / sine, db = cross(delta, u) / sine;
    const auto aBody = a.dimensions(), bBody = b.dimensions();
    // If two shallow paths drift less than a lane width in the preview,
    // only cars abreast need to negotiate. Projecting their full widths
    // back to a crossing otherwise stops a queue tens of metres too early.
    const bool abreast = std::abs(da - db) <= aBody.halfLength + bBody.halfLength;
    const bool sameLane = alignment > 0 && std::abs(sine) * approach < 4 && !abreast;
    if (sameLane)
        return {};
    // At an oblique merge our front corner reaches the other lane before
    // the centre of our bumper does. Project both widths onto the lane normal.
    const float cosine = std::max(0.f, alignment);
    const float ra = aBody.halfLength + (bBody.halfWidth + .35f + aBody.halfWidth * cosine) / std::abs(sine);
    const float rb = bBody.halfLength + (aBody.halfWidth + .35f + bBody.halfWidth * cosine) / std::abs(sine);
    const bool outside = da < -ra || db < -rb || da > approach || db > approach;
    if (outside)
        return {};
    const Point conflict = a.pose.p + u * da;
    const auto continues = [&](const Traffic::Driver& car, float ahead) {
        return ahead < 3 || distance(conflict, car.guide.route.sample(car.guide.along + ahead)) < 1.8f;
    };
    const bool turningAway = !continues(a, da) || !continues(b, db);
    if (turningAway)
        return {};

    // Once they overlap along the merge, a faster trailing driver must
    // not gain priority by having a shorter ETA. Measure along the bisector.
    const bool bothInside = da < ra && db < rb;
    const bool following =
        bothInside && alignment > .9f && std::abs(da - db) > std::max(aBody.halfLength, bBody.halfLength);
    if (following) {
        const bool leading = da < db;
        if (leading)
            return 100;
        const float gap = (da - db) * std::sqrt((1 + alignment) * .5f) - aBody.halfLength - bBody.halfLength;
        return followingSpeed(gap, a.speed, b.speed);
    }

    // If both noses already entered, let the first car to *clear* the
    // shared area go. Differences smaller than one traffic tick are ties.
    const float va = std::max(3.f, a.speed), vb = std::max(3.f, b.speed);
    const float ta = (da - ra) / va, tb = (db - rb) / vb;
    const float first = bothInside ? (da + ra) / va : ta;
    const float second = bothInside ? (db + rb) / vb : tb;
    const bool simultaneous = std::abs(first - second) <= 1.f / 30;
    const bool priority = simultaneous ? a.id < b.id : first < second;
    if (priority)
        return 100;
    const bool waiting = b.speed < .16f && db > rb + .3f;
    const float leaves = (db + rb) / std::max(.1f, b.speed);
    const bool clear = waiting || leaves + .65f < ta || tb > 3.2f;
    if (clear)
        return {};
    return stoppingSpeed(da - ra - .85f, 4.2f);
}

struct TurnSpeeds {
    float player = 100, other = 100;
    bool passing = false;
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
// Being next in the queue cannot confer right of way over the
// vehicle in front. Otherwise three cars can all yield to each other.
bool queued(const Guidance& guide, const Pose& car, float speed, std::span<const Traffic::Driver> flow) {
    const bool moving = speed > .5f;
    if (moving)
        return false;
    const Point u = heading(car.yaw);
    return std::any_of(flow.begin(), flow.end(), [&](const auto& a) {
        const Point delta = a.pose.p - car.p;
        const bool outside = a.speed > .5f || squared(delta) > 14 * 14 || dot(u, delta) < 2 ||
                             std::abs(a.pose.height - car.height) > 2.25f;
        if (outside)
            return false;
        const float along = length(delta);
        const Point path = guide.direction(along), facing = heading(a.pose.yaw);
        const float width = body::OTHER_WIDTH_HALF + a.dimensions().reach(facing, left(path)) + .25f;
        const bool inFront = dot(path, facing) > .4f || along < 9;
        return inFront && squared(a.pose.p - guide.route.sample(guide.along + along)) < width * width;
    });
}

struct Footprint {
    Point centre, forward;
    bool overlaps(const Footprint& other, VehicleBody own, VehicleBody across, float margin) const {
        const float c = std::abs(dot(forward, other.forward)), s = std::abs(cross(forward, other.forward));
        const auto d = other.centre - centre;
        return std::abs(cross(d, forward)) <=
                   own.halfWidth + across.halfLength * s + across.halfWidth * c + margin &&
               std::abs(cross(d, other.forward)) <=
                   across.halfWidth + own.halfLength * s + own.halfWidth * c + margin &&
               std::abs(dot(d, forward)) <=
                   own.halfLength + across.halfWidth * s + across.halfLength * c + margin &&
               std::abs(dot(d, other.forward)) <=
                   across.halfLength + own.halfWidth * s + own.halfLength * c + margin;
    }
};

struct LanePreview {
    static constexpr float pitch = .25f;
    static constexpr int count = 96;
    const Pose& car;
    const Guidance& guide;
    size_t centre = 0, front = 0, rear = 0;

    Footprint next(int i) {
        const bool current = i == 0;
        if (current)
            return {car.p, heading(car.yaw)};
        const auto& route = guide.route;
        const float s = std::min(guide.along + i * pitch, route.length());
        const auto u =
            route.sample(s + Route::tangentReach, front) - route.sample(s - Route::tangentReach, rear);
        return {route.sample(s, centre), unit(u)};
    }
};

// On a bend the rear overhang can close a lane even when the centre
// lines stay well apart. Find each first conflicting pose independently;
// one vehicle can be stationary for the full duration of the pass.
TurnSpeeds passBend(const Guidance& pilot, const Pose& car, float speed, const Traffic::Driver& other,
                    const Traffic::Driver* me, float separation, std::span<const Traffic::Driver> flow) {
    const auto own = me ? me->dimensions() : playerBody;
    const auto across = other.dimensions();
    const auto& path = other.guide;
    LanePreview lane{car, pilot}, counter{other.pose, path};
    constexpr float pitch = LanePreview::pitch;
    constexpr int count = LanePreview::count;
    const float end = std::min(count * pitch, separation + 5);
    const int n = int(std::min(path.remaining(), end) / pitch);
    const int m = int(std::min(pilot.remaining(), end) / pitch);
    std::array<Footprint, count + 1> samples;
    for (int j = 0; j <= n; ++j)
        samples[j] = counter.next(j);
    int a = count + 1, b = count + 1;
    float closest = 1e9f;
    const float range = own.halfLength + across.halfLength + 1;
    const auto origin = path.route.sample(path.along);
    // The player tracks a line with steering and tyre slip. Other cars
    // follow their sampling positions directly.
    const float margin = me ? .01f : .08f;
    for (int i = 0; i <= m && b > 0; ++i) {
        const auto x = lane.next(i);
        // An arc cannot cover a chord in less than its straight distance.
        // Keep the actual initial pose, which can be off the centre line.
        const float gap = distance(x.centre, origin);
        const bool distant = squared(x.centre - other.pose.p) > range * range;
        const int start = distant ? std::max(1, int((gap - range) / pitch)) : 0;
        for (int j = start; j <= n && j < b; ++j) {
            const auto& y = samples[j];
            const float d2 = squared(y.centre - x.centre);
            closest = std::min(closest, d2);
            const bool clear = d2 > range * range || !x.overlaps(y, own, across, margin);
            if (clear)
                continue;
            a = std::min(a, i);
            b = j;
        }
    }
    constexpr float crawl = 2.4f;
    const bool open = a > count;
    if (open) {
        const bool curve = std::abs(cross(heading(car.yaw), heading(other.pose.yaw))) > .08f;
        const float narrow = own.halfWidth + across.halfWidth + .65f;
        const float cap = curve && closest < narrow * narrow ? crawl : 100.f;
        return {cap, cap, true};
    }
    const bool blocked = a == 0 && b == 0;
    if (blocked)
        return {0, 0, true};
    const float one = a * pitch, two = b * pitch;
    const auto goesAhead = [&] {
        const bool entered = a == 0 || b == 0;
        if (entered)
            return a == 0;
        const bool following = queued(pilot, car, speed, flow);
        const bool second = queued(path, other.pose, other.speed, flow);
        const bool onlyOneFree = following != second;
        if (onlyOneFree)
            return second;
        return me ? goesFirst(*me, other, one, two) : one <= two;
    };
    const bool first = goesAhead();
    if (first)
        return {crawl, stoppingSpeed(two - 1.5f, 3.25f), true};
    return {stoppingSpeed(one - 1.5f, 3.25f), crawl, true};
}

// Two opposing turning arcs can overlap even though neither driver's current
// heading points at the other car. Both controllers must agree which one
// clears the shared area first, including when one has come to a full stop.
std::optional<TurnSpeeds> turnConflict(const Guidance& pilot, const Pose& car, float speed, float nose,
                                       const Traffic::Driver& other, std::span<const Traffic::Driver> flow,
                                       const Traffic::Driver* me = nullptr) {
    const auto delta = other.pose.p - car.p;
    const auto u = heading(car.yaw), v = heading(other.pose.yaw);
    const bool separate = other.parked || other.guide.route.empty() || pilot.route.empty() ||
                          squared(delta) > 42 * 42 || dot(u, v) > .45f || dot(delta, u) < -nose ||
                          dot(delta, v) > other.dimensions().halfLength;
    if (separate)
        return {};
    constexpr int ahead = 28;
    const auto& guide = other.guide;
    const auto middle = length(delta) * .5f;
    const auto across = [&](float shift) {
        const auto mine = pilot.route.stepAt(pilot.along + middle + shift);
        const auto theirs = guide.route.stepAt(guide.along + middle - shift);
        return mine && mine.edge == theirs.edge && mine.sign == -theirs.sign;
    };
    // On a slope the two cars can be several metres apart vertically
    // and still enter the exact same road segment in opposite directions.
    const bool opposingRoad = across(0) || across(-2) || across(2);
    if (opposingRoad)
        return passBend(pilot, car, speed, other, me, 2 * middle, flow);
    const bool separatePaths =
        std::abs(other.pose.height - car.height) > 2.25f || dot(u, v) > (me ? -.55f : -.2f);
    if (separatePaths)
        return {};
    const auto clearance = std::abs(cross(u, v)) < .08f ? .10f : .45f;
    const float width = me ? me->dimensions().halfWidth : playerBody.halfWidth;
    const float clear = width + other.dimensions().halfWidth + clearance;
    std::array<Point, ahead + 1> opposing;
    const int last = std::min(int(guide.remaining()), ahead);
    for (int j = 0; j <= last; ++j)
        opposing[j] = guide.route.sample(guide.along + j);
    int a = ahead + 1, b = ahead + 1;
    const int end = std::min(int(pilot.remaining()), ahead);
    for (int i = 0; i <= end; ++i) {
        const auto p = pilot.route.sample(pilot.along + i);
        for (int j = 0; j <= last && j < b; ++j) {
            const bool outside = squared(p - opposing[j]) > clear * clear;
            if (outside)
                continue;
            a = std::min(i, a);
            b = j;
            break;
        }
    }
    const bool lanesClear = a > ahead;
    if (lanesClear) {
        // Across a divided junction different edges can face each other.
        // Both tangents may point into the opposing lane after the turn.
        const bool meeting = dot(u, v) < -.7f && middle < 7;
        if (meeting)
            return passBend(pilot, car, speed, other, me, 2 * middle, flow);
        return {};
    }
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
struct MergePath {
    const Guidance& guide;
    Point offset;
    // A new survey can put the route several metres to one side. Blend
    // from the actual centre at most 0.5 m per metre of forward travel.
    float join = std::max(2 * physics::wheelbase, 3 * length(offset));

    Point sample(float travel) const {
        const float f = saturate(1 - travel / join);
        return guide.route.sample(guide.along + travel) + offset * (f * f * (3 - 2 * f));
    }
};

float mergingSpeed(const MergePath& path, float speed, float nose, const Traffic::Driver& other) {
    const auto& guide = path.guide;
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
        const Point mine = path.sample(travel);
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

// Projecting a stationary car onto just our two axes can block a
// clear inside turn. Only creep past if the swept bodies leave room.
float passingSpeed(const MergePath& path, const Pose& car, float speed, float nose,
                   const Traffic::Driver& other) {
    constexpr float crawl = 2.4f;
    const float estimate = mergingSpeed(path, speed, nose, other);
    const bool clear = estimate >= crawl;
    if (clear)
        return estimate;
    const float reach = std::min(12.f, path.guide.remaining());
    BodySweep sweep(car, car);
    for (int i = 0; i * .5f < reach; ++i) {
        const float start = i * .5f;
        const float end = std::min(start + .5f, reach);
        sweep.destination = path.sample(end);
        sweep.finish = path.guide.direction(end);
        const auto hit = sweep.vehicle(other.pose, other.dimensions());
        if (hit) {
            const float gap = mix(start, end, hit->fraction);
            return std::min(crawl, stoppingSpeed(gap - 1.5f, 3.25f));
        }
        sweep.origin = sweep.destination;
        sweep.start = sweep.finish;
    }
    return crawl;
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

// When it is too late to yield at a comfortable rate, stopping on the
// intersection can pin the priority car against our bumper indefinitely.
bool Traffic::blocksCrossing(const Traffic::Driver& agent, const Traffic::Driver& other, Point destination,
                             float yaw) {
    const bool approaching = agent.targetSpeed <= 2 && agent.speed >= 1.5f && other.speed > .25f;
    if (!approaching)
        return false;
    const auto limit = crossingSpeed(agent, other);
    const bool yielding = limit && *limit <= 2;
    if (!yielding)
        return false;
    Pose candidate = agent.pose;
    candidate.p = destination;
    candidate.yaw = yaw;
    auto shape = other.dimensions();
    shape.halfLength += .1f;
    shape.halfWidth += .1f;
    BodySweep reserved(other.pose, other.pose, shape);
    const float preview = std::min(9.f, other.speed * 1.25f);
    const int parts = int(std::ceil(preview / .65f));
    for (int i = 1; i <= parts; ++i) {
        const float ahead = preview * i / parts;
        reserved.destination = other.guide.route.sample(other.guide.along + ahead);
        reserved.finish = other.guide.direction(ahead);
        const bool occupied = reserved.vehicle(candidate, agent.dimensions()).has_value();
        if (occupied)
            return true;
        reserved.origin = reserved.destination;
        reserved.start = reserved.finish;
    }
    return false;
}

namespace {
float yieldToVehicle(const Traffic::Driver& other, const Pose& car, float speed, const Guidance* pilot,
                     std::span<const Traffic::Driver> cars) {
    const Point diff = car.p - other.pose.p;
    const bool outside = squared(diff) > 55 * 55;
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
        const auto turn = turnConflict(*pilot, car, speed, 2.16f, other, cars);
        if (turn && turn->passing)
            return turn->other;
        if (turn)
            return std::min(following, turn->other);
    }
    const bool otherLevel = std::abs(car.height - other.pose.height) > 2.25f;
    if (otherLevel)
        return following;
    const bool alreadyAhead =
        std::cos(angle) > .45f && dot(diff, heading(other.pose.yaw)) < -other.dimensions().halfLength;
    if (alreadyAhead || sin < .28f || speed < .2f || other.speed < .2f)
        return following;
    // Long vehicles need to yield before their nose reaches the player's projected turning path.
    const float yawRate = speed * std::tan(car.steer) / physics::wheelbase;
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

} // namespace

namespace {
// A car of the traffic whose route goes across into where the player's car stands now, from beside it or
// out of line behind it (not one the player waits for), stops short of it. 蔵前四丁目
// (measure-offline-routes, b9): the autopilot in the right lane of a one-way street got ready to turn right
// (the lane plan) past a car standing in the left lane, which then turned right as well from there, 2–4 m
// behind and abreast of it, at its full speed until the last step, and touched it. 駒形一丁目: a car in the
// kerb lane moved 1.6 m right at a joint into the autopilot changing lanes beside it. Why not turnConflict,
// which weighs paths: it leaves out two cars going the same way. Why not the following's band (speedBehind):
// it looks along the heading, which the route turns or shifts away from. Why not a car in line with the
// player ahead of it: following gives it room at the player's speed, while this takes the player as standing.
// The clearance and the look ahead are this build's, as the traffic's other stops (no rule of the Web's
// traffic to read).
float convergingSpeed(const Traffic::Driver& agent, const Pose& player) {
    constexpr float clearance = .3f, nearM = 30, lookSeconds = 2, lookLeastM = 12, stepM = .5f;
    const auto& guide = agent.guide;
    const Point diff = player.p - agent.pose.p;
    const bool apart = guide.route.empty() || squared(diff) > nearM * nearM ||
                       std::abs(player.height - agent.pose.height) > 2.25f;
    if (apart)
        return 100;
    const Point dir = heading(agent.pose.yaw);
    const auto body = agent.dimensions();
    const bool behind = dot(diff, dir) < -body.halfLength;
    const bool inLine = std::abs(dot(diff, left(dir))) < body::IN_LANE;
    if (behind || inLine)
        return 100;
    // A car the player waits for is left to the player's own following: its centre past the player's
    // along its own way, and its body in the player's way ahead. Holding it for the player as well left
    // the two waiting for each other (measure-offline-routes 1-3: a car 1.9 m ahead and 2.3 m left of the
    // autopilot getting ready to turn right, 17° right of it, its front corner across the autopilot's
    // way; both at 0 for 110 s, b9). Why not every car whose centre is ahead along the player's heading:
    // the player turning right faces across the kerb lane, and in 蔵前's shape (checkConvergingTurn) the
    // car coming on behind it was then ahead along that heading and came within 0.3 m of it. Why not the
    // player's way alone: the nose of a car still beside it, moving across (駒形), reaches into that way too,
    // and its centre is not yet past.
    const Point facing = heading(player.yaw);
    BodySweep way(player.p, facing, player.height, playerBody);
    way.destination = player.p + facing * lookLeastM;
    const bool waitedFor = dot(diff, dir) < 0 && way.vehicle(agent.pose, body).has_value();
    if (waitedFor)
        return 100;
    const VehicleBody wider{playerBody.halfLength + clearance, playerBody.halfWidth + clearance};
    const float reach = std::min(guide.remaining(), lookLeastM + agent.speed * lookSeconds);
    BodySweep sweep(agent.pose.p, dir, agent.pose.height, body);
    const int steps = int(reach / stepM);
    for (int i = 1; i <= steps; ++i) {
        const float d = float(i) * stepM;
        sweep.destination = guide.route.sample(guide.along + d);
        sweep.finish = guide.direction(d);
        const bool meets = sweep.vehicle(player, wider).has_value();
        if (meets)
            return stoppingSpeed(d - stepM, 3.25f);
        sweep.origin = sweep.destination;
        sweep.start = sweep.finish;
    }
    return 100;
}
} // namespace

float Traffic::yieldToPlayer(const Driver& agent, const Player& user, const Guidance* pilot) const {
    float limit =
        std::min(yieldToVehicle(agent, user.car, user.speed, pilot, cars), convergingSpeed(agent, user.car));
    if (user.parked)
        limit = std::min(limit, yieldToVehicle(agent, *user.parked, 0, nullptr, cars));
    if (!user.walker)
        return limit;
    const auto body = agent.dimensions();
    const float safe = speedBehind(agent.pose, agent.speed, body.halfLength, user.walker->p,
                                   user.walker->height, 0, .48f, body.halfWidth + .6f);
    return std::min(limit, safe);
}

float Traffic::safeSpeed(const Pose& car, float speed, float nose, const Driver* me, const Guidance* pilot,
                         int* waitsOn) const {
    float limit = 100;
    const Point offset = pilot ? car.p - pilot->route.sample(pilot->along) : Point{};
    // Each car's own limit, apart: the one that sets the least is the car this one waits on.
    const auto consider = [&](const Driver& other) {
        if (pilot) {
            const bool sameLevel = std::abs(other.pose.height - car.height) < 2.25f;
            const auto across = sameLevel ? rightTurnSpeed(*pilot, nose, other) : std::nullopt;
            if (across)
                limit = std::min(limit, *across);
            const auto turn = turnConflict(*pilot, car, speed, nose, other, cars);
            const auto ahead = dot(other.pose.p - car.p, heading(car.yaw));
            if (turn) {
                limit = std::min(limit, turn->player);
                if (turn->passing)
                    return;
                // With an oncoming vehicle stopped for us, projecting our
                // current heading straight across a bend can stall both cars.
                const bool yielding = turn->other < .25f && other.speed < .25f;
                if (yielding) {
                    limit = std::min(limit, passingSpeed({*pilot, offset}, car, speed, nose, other));
                    return;
                }
            } else if (sameLevel && ahead > 0)
                limit = std::min(limit, mergingSpeed({*pilot, offset}, speed, nose, other));
        }
        if (me) {
            const auto turn = turnConflict(me->guide, car, speed, nose, other, cars, me);
            if (turn) {
                limit = std::min(limit, turn->player);
                return;
            }
            const auto crossing = crossingSpeed(*me, other);
            if (crossing) {
                limit = std::min(limit, *crossing);
                return;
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
    };
    for (const auto& other : cars) {
        if (&other == me || squared(other.pose.p - car.p) > 64 * 64)
            continue;
        const float before = limit;
        consider(other);
        const bool tighter = limit < before;
        if (tighter && waitsOn)
            *waitsOn = other.id;
    }
    const float byCars = limit;
    const auto body = me ? me->dimensions() : playerBody;
    const auto* path = me ? &me->guide : pilot;
    for (const auto& person : people) {
        const auto p = person.pose.p;
        if (squared(p - car.p) > 52 * 52)
            continue;
        // The tangent before a bend may run straight into the kerb.
        // The actual route and the swinging bumper are checked below.
        const bool kerb = person.crossing && person.progress == 0 && path && !path->route.empty();
        if (!kerb)
            limit = std::min(limit, speedBehind(car, speed, nose, p, person.pose.height, 0, .48f, 1.55f));
        limit = std::min(limit, pedestrianTurnSpeed(car, body, speed, person));
        const bool crossing = person.crossing && path;
        if (crossing)
            limit = std::min(limit, crosswalkSpeed(car, *path, speed, body, person));
        if (!person.crossing || person.progress <= 0 || person.progress >= 1)
            continue;
        const auto prediction = clamp(distance(p, car.p) / std::max(2.f, speed), .2f, 2.5f);
        const auto advance = std::min(distance(person.end, p), person.speed * prediction);
        const auto future = p + unit(person.end - person.start) * advance;
        limit = std::min(limit, speedBehind(car, speed, nose, future, person.pose.height, 0, .48f, 1.75f));
    }
    const bool byPeople = limit < byCars;
    if (byPeople && waitsOn)
        *waitsOn = 0;
    return limit;
}
} // namespace tokyo
