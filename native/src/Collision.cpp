#include "Collision.hpp"
#include "Geometry.hpp"
#include "PhysicsRules.hpp"

namespace tokyo {
namespace {
// Intersect the time intervals on all separating axes. Testing only the
// final pose misses a wall end crossing a corner between physics ticks.
// Translation is exact. For the small rotations in a tick we interpolate
// the projected extents and test the axes at both ends.
struct Overlap {
    float enter = 0, leave = 1;
    float initial = std::numeric_limits<float>::max(), depth = 0;
    Point normal;

    bool clip(Point n, float first, float last) {
        const bool outside = first <= 0;
        if (outside && last <= 0)
            return false;
        const float t = outside ? first / (first - last) : 0;
        if (last <= 0)
            leave = std::min(leave, first / (first - last));
        const bool contact = t > enter || (t == enter && first < initial);
        if (contact) {
            enter = t;
            initial = first;
            depth = last;
            normal = n;
        }
        return enter < leave;
    }
};

// The support plane cuts a box at a vertex or along a face. Using the
// centre of the common span avoids applying a square hit at one corner.
struct Span {
    float lo, hi;
};

// A single height test for the entire sweep can join a footprint at the
// end of a ramp with a road that the vehicle passed at the start.
std::optional<Span> heightWindow(const BodySweep& car, float bottom, float top) {
    const float from = car.height, to = from + car.rise;
    const bool apart = std::min(from, to) > top || std::max(from, to) < bottom;
    if (apart)
        return {};
    const bool inside = std::min(from, to) >= bottom && std::max(from, to) <= top;
    if (inside)
        return Span{0, 1};
    const float a = (bottom - from) / car.rise, b = (top - from) / car.rise;
    return Span{saturate(std::min(a, b)), saturate(std::max(a, b))};
}

Span face(Point dir, VehicleBody box, Point normal, Point tangent) {
    float mid = 0, extent = 0;
    const auto project = [&](Point d, float radius) {
        const float side = dot(d, normal);
        const float t = dot(d, tangent) * radius;
        const bool parallel = std::abs(side) < .0001f;
        if (parallel)
            extent += std::abs(t);
        else
            mid += side < 0 ? -t : t;
    };
    project(dir, box.halfLength);
    project(left(dir), box.halfWidth);
    return {mid - extent, mid + extent};
}

// Work relative to the initial centre. At the edge of the map even
// projecting two world positions separately loses narrow clearances.
std::optional<ContactPatch> intersect(const BodySweep& car, Point from, Point to, Point dir,
                                      VehicleBody other, Span window) {
    Overlap test;
    const bool rotating = car.start != car.finish;
    const auto overlaps = [&](Point n) {
        const float offset = dot(from, n), end = dot(to, n);
        const float radius = other.reach(dir, n);
        const float before = car.shape.reach(car.start, n) + radius;
        const float after = rotating ? car.shape.reach(car.finish, n) + radius : before;
        return test.clip(n, before + offset, after + end) && test.clip(-n, before - offset, after - end);
    };
    const bool separate = !overlaps(car.start) || !overlaps(left(car.start)) || !overlaps(left(dir)) ||
                          (other.halfWidth > 0 && !overlaps(dir)) ||
                          (rotating && (!overlaps(car.finish) || !overlaps(left(car.finish))));
    const bool disjoint = test.enter >= window.hi || test.leave <= window.lo;
    const bool escaping = window.lo == 0 && test.initial > 0 && test.depth <= test.initial &&
                          (rotating || from != to || window.hi < 1);
    if (separate || disjoint || escaping)
        return {};

    test.enter = std::max(test.enter, window.lo);
    const auto n = test.normal, t = left(n);
    const auto facing = rotating ? unit(mix(car.start, car.finish, test.enter)) : car.start;
    const auto own = face(facing, car.shape, -n, t), theirs = face(dir, other, n, t);
    const float centre = dot(mix(from, to, test.enter), t);
    const float lo = std::max(own.lo, centre + theirs.lo);
    const float hi = std::min(own.hi, centre + theirs.hi);
    const float lever = clamp((lo + hi) * .5f, own.lo, own.hi);
    const auto arm = t * lever - n * car.shape.reach(facing, n);
    return ContactPatch{n, arm, arm - mix(from, to, test.enter), test.enter, test.depth};
}
} // namespace

Impact resolveImpact(const ContactPatch& patch, ImpactBody& car, ImpactBody& other) {
    const Point a = left(patch.arm), b = left(patch.otherArm);
    const auto relative = [&] { return car.velocity + a * car.yawRate - other.velocity - b * other.yawRate; };
    const float closing = -dot(relative(), patch.normal);
    const bool separating = closing <= 0;
    if (separating)
        return {};

    const auto apply = [&](Point axis, float targetChange, float limit) {
        const float ra = dot(a, axis), rb = dot(b, axis);
        const float inverse = car.inverseMass + other.inverseMass + ra * ra * car.inverseInertia +
                              rb * rb * other.inverseInertia;
        const float j = clamp(targetChange / inverse, -limit, limit);
        car.velocity += axis * (j * car.inverseMass);
        other.velocity += axis * (-j * other.inverseMass);
        car.yawRate += j * ra * car.inverseInertia;
        other.yawRate -= j * rb * other.inverseInertia;
        return j;
    };
    // A resting contact must not keep bouncing. A wall has no second
    // bumper, and even a weak rebound can send a stopped car into reverse.
    using namespace physics::impact;
    const bool bumpers = other.inverseMass > 0 && closing > .3f;
    const float t = saturate((closing * 3.6f - lowKmh) / (highKmh - lowKmh));
    const float bounce = bumpers ? mix(lowSpeedBounce, highSpeedBounce, t) : 0;
    const float normal = apply(patch.normal, (1 + bounce) * closing, std::numeric_limits<float>::max());
    constexpr float friction = .18f;
    const auto tangent = left(patch.normal);
    const float drag = apply(tangent, -dot(relative(), tangent), friction * normal);
    return {closing, std::hypot(normal, drag)};
}

float struckSpeed(const ContactPatch& patch, const ImpactBody& car, float closing, float kg) {
    // The person's own lever is none: their outline is round, so the blow passes through its middle.
    const float lever = dot(left(patch.arm), patch.normal);
    const float inverse = car.inverseMass + lever * lever * car.inverseInertia + 1 / kg;
    return closing / inverse / kg;
}

BodySweep::BodySweep(const Pose& from, const Pose& to, VehicleBody dimensions)
    : origin(from.p), destination(to.p), start(heading(from.yaw)), finish(heading(to.yaw)), shape(dimensions),
      height(from.height), rise(to.height - from.height) {
}

float BodySweep::reach() const {
    // A midpoint between adjacent floats rounds to either endpoint. Centre
    // the search on the actual start and allow the whole tick's travel.
    return std::hypot(shape.halfLength, shape.halfWidth) + length(destination - origin);
}

std::optional<ContactPatch> BodySweep::against(const Barrier& wall, float reach) const {
    const auto window = heightWindow(*this, wall.bottom - 1.5f, wall.top);
    if (!window)
        return {};
    const Point line = wall.b - wall.a;
    const Point gap = wall.middleFrom(origin);
    const bool far =
        std::abs(gap.x) > std::abs(line.x) * .5f + reach || std::abs(gap.z) > std::abs(line.z) * .5f + reach;
    if (far)
        return {};
    const float size = length(line);
    const auto dir = size > 1e-6f ? line / size : start;
    auto patch = intersect(*this, gap, wall.middleFrom(destination), dir, {size * .5f, 0}, *window);
    if (patch)
        patch->what = wall.what;
    return patch;
}

std::optional<ContactPatch> BodySweep::walls(const City& city) const {
    std::optional<ContactPatch> first;
    const float around = reach();
    city.obstacles.visit(origin, around, [&](int index) {
        const auto patch = against(city.walls[index], around);
        const bool nearer = patch && (!first || patch->fraction < first->fraction ||
                                      (patch->fraction == first->fraction && patch->depth > first->depth));
        if (nearer)
            first = patch;
    });
    return first;
}

bool WallsNear::meets(const BodySweep& sweep) {
    const float around = sweep.reach();
    const bool held = distance(sweep.origin, centre) + around < radius;
    if (!held)
        gather(sweep.origin, around + spare);
    return std::any_of(walls.begin(), walls.end(),
                       [&](const Barrier* wall) { return sweep.against(*wall, around).has_value(); });
}

void WallsNear::gather(Point p, float reach) {
    centre = p;
    radius = reach;
    walls.clear();
    // A little over, so that rounding here never leaves out a wall the sweep itself would try.
    const float over = reach + .01f;
    city.obstacles.visit(p, over, [&](int index) {
        const auto& wall = city.walls[index];
        const Point line = wall.b - wall.a, gap = wall.middleFrom(p);
        const bool near = std::abs(gap.x) <= std::abs(line.x) * .5f + over &&
                          std::abs(gap.z) <= std::abs(line.z) * .5f + over;
        if (near)
            walls.push_back(&wall);
    });
}

std::optional<ContactPatch> BodySweep::vehicle(const Pose& other, VehicleBody dimensions) const {
    const auto delta = other.p - origin, motion = destination - origin;
    const float reach = shape.halfLength + shape.halfWidth + dimensions.halfLength + dimensions.halfWidth;
    const bool far = squared(delta - motion * .5f) > 2 * reach * reach + .5f * squared(motion);
    const auto window = heightWindow(*this, other.height - 1.7f, other.height + 1.7f);
    if (far || !window)
        return {};
    return intersect(*this, delta, other.p - destination, heading(other.yaw), dimensions, *window);
}

bool BodySweep::crossesWalk(Point from, Point to, float y) const {
    // Freezing either object at the beginning of a step loses their relative motion.
    BodySweep relative = *this;
    relative.destination += from - to;
    return relative.pedestrian(from, y).has_value();
}

std::optional<ContactPatch> BodySweep::pedestrian(Point p, float y) const {
    constexpr float radius = pedestrianRadius;
    const float l = shape.halfLength, w = shape.halfWidth;
    const float reach = l + w + radius;
    const bool far = squared(p - origin) > 2 * (reach * reach + squared(destination - origin));
    const auto window = heightWindow(*this, y - 1.7f, y + 1.7f);
    if (far || !window || window->lo >= window->hi)
        return {};

    // Relative motion in the vehicle frame. The boundary is a rectangle
    // with round corners: a wider box alone stops just-clear pedestrians.
    const auto local = [](Point delta, Point dir) { return Point{dot(delta, dir), dot(delta, left(dir))}; };
    const Point begin = local(p - origin, start), to = local(p - destination, finish);
    const Point from = begin + (to - begin) * window->lo;
    const Point step = (to - begin) * (window->hi - window->lo);
    const auto closest = [&](Point v) { return Point{clamp(v.x, -l, l), clamp(v.z, -w, w)}; };
    float t = 0;
    const bool outside = squared(from - closest(from)) >= radius * radius;
    if (outside) {
        t = 1;
        const auto faceTime = [&](float a, float da, float side, float b, float db, float width) {
            const bool entering = a >= side + radius && da < 0;
            if (!entering)
                return;
            const float at = (side + radius - a) / da;
            const bool onFace = at < t && std::abs(b + at * db) <= width;
            if (onFace)
                t = at;
        };
        for (float sign : {-1.f, 1.f}) {
            faceTime(sign * from.x, sign * step.x, l, from.z, step.z, w);
            faceTime(sign * from.z, sign * step.z, w, from.x, step.x, l);
            for (float side : {-1.f, 1.f}) {
                const auto v = from - Point{sign * l, side * w};
                const float a = squared(step), b = dot(step, v), c = squared(v) - radius * radius;
                const float discriminant = b * b - a * c;
                const bool crossing = b < 0 && discriminant > 0;
                if (crossing)
                    t = std::min(t, c / (std::sqrt(discriminant) - b));
            }
        }
        if (t >= 1)
            return {};
    }
    const auto q = from + step * t;
    auto n = closest(q) - q;
    const bool inside = squared(n) < 1e-12f;
    if (inside)
        n = l - std::abs(q.x) < w - std::abs(q.z) ? Point{-std::copysign(1.f, q.x), 0}
                                                  : Point{0, -std::copysign(1.f, q.z)};
    else
        n = unit(n);
    const bool escaping =
        !outside && window->lo == 0 && (step != Point{} || window->hi < 1) && dot(n, step) <= 0;
    if (escaping)
        return {};
    t = mix(window->lo, window->hi, t);
    const auto dir = unit(mix(start, finish, t));
    const auto world = [&](Point v) { return dir * v.x + left(dir) * v.z; };
    const Point normal = world(n);
    const float depth = radius + l * std::abs(n.x) + w * std::abs(n.z) + dot(n, to);
    return ContactPatch{normal, world(q + n * radius), normal * radius, t, depth};
}
} // namespace tokyo
