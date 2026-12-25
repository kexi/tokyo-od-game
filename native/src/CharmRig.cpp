#include "CharmRig.hpp"
#include "Cabin.hpp"
#include "CabinRules.hpp"
#include <cmath>

namespace tokyo::charm {
namespace {
constexpr D3 up{0, 1, 0};
D3 vec(const std::array<double, 3>& a) {
    return {a[0], a[1], a[2]};
}
DQ about(double angle, D3 axis) {
    return simd_quaternion(angle, axis);
}
const Body& bodyOf(Kind kind) {
    return kind == Kind::Plush ? PLUSH : OMAMORI;
}
const Cord& cordOf(Kind kind, bool pair) {
    if (pair)
        return kind == Kind::Plush ? pair_plush : pair_omamori;
    return kind == Kind::Plush ? single_plush : single_omamori;
}
double angleBetween(DQ a, DQ b) {
    const double d = std::abs(simd_dot(a.vector, b.vector));
    return 2 * std::acos(std::min(1., d));
}
// The rotation taking unit `from` onto unit `to` along the shortest arc (three's setFromUnitVectors).
DQ arc(D3 from, D3 to) {
    const double d = simd_dot(from, to);
    const bool opposite = d < -1 + 1e-12;
    if (opposite) {
        const D3 axis = std::abs(from.x) > std::abs(from.z) ? D3{-from.y, from.x, 0} : D3{0, -from.z, from.y};
        return simd_quaternion(simd_make_double4(simd_normalize(axis), 0));
    }
    const D3 c = simd_cross(from, to);
    return simd_normalize(simd_quaternion(simd_make_double4(c, 1 + d)));
}
// The rotation as one rotation vector (axis × angle), for the car's turn over a substep.
D3 rotationVector(DQ q) {
    const DQ shortest = simd_real(q) < 0 ? simd_quaternion(-q.vector) : q;
    const D3 imaginary = simd_imag(shortest);
    const double s = simd_length(imaginary);
    if (s < 1e-15)
        return imaginary * 2;
    return imaginary * (2 * std::atan2(s, simd_real(shortest)) / s);
}

// The solver's own settings, not Rapier's (ITERATIONS, lengthUnit, CORD_FRICTION, the joints'
// angular damping are Rapier's answers to its impulse solver and are not read).
// SUBSTEPS small steps of one projection each per 1/120 s step: Why not fewer steps with more
// iterations: Gauss–Seidel on a 60:1 chain (the bear on 0.5 g segments) leaves the cord stretched
// by the error of the last sweep, which shrinks with the square of the step and only linearly with
// the iterations (Macklin's "small steps").
constexpr int SUBSTEPS = 12;
constexpr int ITERATIONS = 2;
// Where the cord is tested against the cabin: at these fractions along each segment. Why not the
// joints alone: 2.4 cm apart they straddle the housing's 8 mm rounded edge and the cord sinks in.
constexpr std::array<double, 4> CORD_SAMPLES{.25, .5, .75, 1};
// Contact proxies of the charms (spheres, metres in the charm's frame).
constexpr double POUCH_BALL = .005;
constexpr int POUCH_ACROSS = 3, POUCH_DOWN = 4;
constexpr size_t maxBalls = size_t(POUCH_ACROSS) * POUCH_DOWN;

std::vector<std::pair<D3, double>> proxiesOf(Kind kind) {
    const Body& body = bodyOf(kind);
    std::vector<std::pair<D3, double>> result;
    if (body.capsule) {
        // The capsule's two end balls.
        for (const double end : {1., -1.})
            result.push_back({D3{body.at[0], body.at[1] + end * body.halfHeight, body.at[2]}, body.radius});
        return result;
    }
    // Balls over the pouch's face, 3 across and 4 down, inside its box.
    const double x = body.half[0] - POUCH_BALL, y = body.half[1] - POUCH_BALL;
    for (int i = 0; i < POUCH_ACROSS; ++i)
        for (int j = 0; j < POUCH_DOWN; ++j)
            result.push_back(
                {D3{body.at[0] + x * (i - 1), body.at[1] + y * (1 - 2. * j / (POUCH_DOWN - 1)), body.at[2]},
                 POUCH_BALL});
    return result;
}
// A point of the cabin's surface nearest `p` (car frame relative to the hang point): how far `p` is
// outside it and the outward normal there.
struct Surface {
    double depth = 0;
    D3 normal{};
};
} // namespace

Cabin cabinFromMirror(D3 centre, D3 normal, D3 eye) {
    const D3 n = simd_normalize(normal);
    const D3 stayLow = centre + D3{0, STAY_LOW, 0};
    const D3 mount = centre + vec(MIRROR_MOUNT);
    const D3 knot = stayLow + (mount - stayLow) * KNOT_ALONG + D3{0, KNOT_DROP, 0};
    // The housing's frame as cockpit.py's facing(): +Z the normal, +Y as near up as it can be.
    const D3 y = simd_normalize(up - n * simd_dot(up, n));
    const D3 x = simd_cross(y, n);
    Cabin cabin;
    cabin.hang = knot;
    cabin.housing.centre = centre - n * HOUSING_BACK;
    cabin.housing.half = vec(HOUSING_HALF);
    cabin.housing.rotation = simd_quaternion(simd_matrix(x, y, n));
    cabin.glass.point = vec(GLASS_POINT);
    cabin.glass.inward = simd_normalize(vec(GLASS_INWARD));
    cabin.roofY = ROOF_Y;
    const D3 toEye = eye - knot;
    cabin.faceYaw = std::atan2(toEye.x, toEye.z);
    return cabin;
}
Cabin cabinOf(const CabinLayout& layout) {
    const auto wide = [](F3 v) { return D3{v.x, v.y, v.z}; };
    return cabinFromMirror(wide(layout.mirrorCentre), wide(layout.mirrorNormal), wide(layout.eye));
}
CordLayout cordLayout(D3 top, D3 down, int segments, double segment) {
    CordLayout result;
    for (int i = 0; i <= segments; ++i)
        result.joints.push_back(top + down * (i * segment));
    for (int i = 0; i < segments; ++i)
        result.centres.push_back(top + down * ((i + .5) * segment));
    return result;
}
FrameStep frameStep(const ChassisSample& prev, const ChassisSample& now, double dt, double limit) {
    const D3 travelled = (prev.velocity + now.velocity) * (dt / 2);
    const double offPath = simd_distance(now.at, prev.at + travelled);
    const double spin = std::max(simd_length(prev.angvel), simd_length(now.angvel)) * dt;
    const double turned = angleBetween(prev.rotation, now.rotation);
    const bool isJump = offPath > JUMP_M || turned > spin + JUMP_RAD;
    const bool isStopped = simd_length(now.velocity) < STILL && simd_length(now.angvel) < STILL;
    if (isJump && isStopped)
        return {Step::Teleport, {}};
    if (isJump)
        return {Step::Shift, {}};
    D3 accel = (now.velocity - prev.velocity) / std::max(dt, 1e-4);
    const double size = simd_length(accel);
    const bool isOverLimit = size > limit;
    if (isOverLimit)
        accel *= limit / size;
    return {Step::Move, accel};
}
double twistAngle(DQ q) {
    const double a = 2 * std::atan2(simd_imag(q).y, simd_real(q));
    return std::atan2(std::sin(a), std::cos(a));
}

double cordLength(Kind kind, bool pair) {
    const Cord& cord = cordOf(kind, pair);
    return cord.segments * cord.segment;
}
double cordRadius(Kind kind, bool pair) {
    return cordOf(kind, pair).radius;
}
CordCurve cordCurve(const ChainPose& chain) {
    CordCurve curve;
    const int last = chain.count - 1;
    if (last < 1)
        return curve;
    const auto joint = [&](int i) { return chain.points[size_t(clamp(i, 0, last))]; };
    for (int i = 0; i < last; ++i) {
        const F3 a = joint(i - 1), b = joint(i), c = joint(i + 1), d = joint(i + 2);
        for (int k = 0; k < PER_SEGMENT; ++k) {
            const float t = float(k) / PER_SEGMENT, t2 = t * t, t3 = t2 * t;
            curve.at[curve.count++] =
                .5f * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
        }
    }
    curve.at[curve.count++] = joint(last);
    return curve;
}

CharmRig::CharmRig(const Cabin& cabin, int choice)
    : room(cabin), chosen(clamp(choice, 0, int(choices.size()) - 1)) {
    const auto& spec = choices[size_t(chosen)];
    const bool pair = spec.count > 1;
    // Side by side when both hang: the first on the driver's side (the housing's +X), the second on
    // the passenger's, PAIR_SPREAD either side of the stay along the mirror's width.
    const D3 across = simd_act(cabin.housing.rotation, D3{1, 0, 0});
    for (int i = 0; i < spec.count; ++i) {
        const double side = pair ? (i == 0 ? PAIR_SPREAD : -PAIR_SPREAD) : 0;
        addChain(Kind(spec.kinds[size_t(i)]), across * side, pair);
    }
    seat(simd_quaternion(0., 0., 0., 1.));
}
void CharmRig::addChain(Kind kind, D3 top, bool pair) {
    const Body& body = bodyOf(kind);
    const Cord& cord = cordOf(kind, pair);
    Chain chain;
    chain.kind = kind;
    chain.segments = cord.segments;
    chain.segment = cord.segment;
    chain.radius = cord.radius;
    chain.top = top;
    const auto count = size_t(cord.segments + 2);
    chain.x.assign(count, D3{});
    chain.last.assign(count, D3{});
    chain.v.assign(count, D3{});
    // Each segment's mass half on either end; the knot is carried by the car. The charm's mass is
    // all on its bob: Why not a rigid body with a loop joint: the bob at the length of the
    // equivalent simple pendulum, L = (I + m d²) / (m d), swings with the charm's period and leans
    // to the same angle under the same acceleration, with no rotational state to keep stable.
    chain.inverseMass.assign(count, 1 / cord.mass);
    chain.inverseMass[0] = 0;
    chain.inverseMass[size_t(cord.segments)] = 2 / cord.mass;
    chain.inverseMass[count - 1] = 1 / body.mass;
    const double d = std::abs(body.com[1]);
    // The swing is about the charm's X (forward) and Z (sideways) at once: their mean inertia.
    const double swingInertia = (body.inertia[0] + body.inertia[2]) / 2;
    chain.bobLength = (swingInertia + body.mass * d * d) / (body.mass * d);
    chain.damping = body.damping;
    chain.inertiaY = body.inertia[1];
    chain.k = TORSION / (cord.segments * cord.segment);
    chain.c = 2 * TWIST_DAMPING * std::sqrt(chain.k * chain.inertiaY);
    chain.balls = proxiesOf(kind);
    links.push_back(std::move(chain));
}
void CharmRig::seat(DQ rotation) {
    carRotation = rotation;
    const D3 down{0, -1, 0};
    for (auto& chain : links) {
        const D3 top = simd_act(rotation, chain.top);
        const auto layout = cordLayout(top, down, chain.segments, chain.segment);
        for (size_t i = 0; i < layout.joints.size(); ++i)
            chain.x[i] = layout.joints[i];
        chain.x.back() = layout.joints.back() + down * chain.bobLength;
        chain.last = chain.x;
        std::fill(chain.v.begin(), chain.v.end(), D3{});
        chain.twist = chain.spin = 0;
    }
    accel = D3{};
    lastStep = Step::Seat;
}
void CharmRig::follow(const ChassisSample& now, double elapsed) {
    const auto prev = previous;
    previous = now;
    if (!prev) {
        seat(now.rotation);
        return;
    }
    if (elapsed <= 0)
        return;
    const auto step = frameStep(*prev, now, elapsed);
    lastStep = step.kind;
    if (step.kind == Step::Teleport) {
        seat(now.rotation);
        return;
    }
    // A re-anchored frame keeps the smoothed acceleration as it was.
    if (step.kind == Step::Move)
        accel += (step.accel - accel) * (1 - std::exp(-elapsed / ACCEL_SMOOTH));
    const D3 gravity{-accel.x, -GRAVITY - accel.y, -accel.z};
    const int steps = std::max(1, int(std::lround(elapsed / DT)));
    const int count = steps * SUBSTEPS;
    const double h = elapsed / count;
    const DQ from = carRotation;
    for (int i = 1; i <= count; ++i)
        substep(h, simd_slerp(from, now.rotation, double(i) / count), gravity, now.angvel);
    carRotation = now.rotation;
}
void CharmRig::teleport(const ChassisSample& now) {
    previous = now;
    seat(now.rotation);
    lastStep = Step::Teleport;
}
void CharmRig::substep(double h, DQ rotation, D3 gravity, D3 carSpin) {
    // The car's turn over this substep, as the knot's frame turns (for the cord's twist).
    const D3 turn = rotationVector(simd_mul(rotation, simd_inverse(carRotation)));
    carRotation = rotation;
    for (auto& chain : links) {
        const size_t bob = chain.x.size() - 1;
        chain.x[0] = simd_act(rotation, chain.top);
        chain.last[0] = chain.x[0];
        const double cordFade = std::exp(-LINK_DAMPING * h), charmFade = std::exp(-chain.damping * h);
        for (size_t i = 1; i <= bob; ++i) {
            chain.last[i] = chain.x[i];
            chain.v[i] = (chain.v[i] + gravity * h) * (i == bob ? charmFade : cordFade);
            chain.x[i] += chain.v[i] * h;
        }
        for (int iteration = 0; iteration < ITERATIONS; ++iteration) {
            // Inextensible links, knot to bob: x[i] to x[i + 1] at the segment (the last at the bob's
            // length). Compliance 0: the cord does not stretch, it only lags by the solver's error.
            for (size_t i = 0; i < bob; ++i) {
                const double rest = i + 1 == bob ? chain.bobLength : chain.segment;
                const D3 delta = chain.x[i + 1] - chain.x[i];
                const double length = simd_length(delta);
                const double w = chain.inverseMass[i] + chain.inverseMass[i + 1];
                if (length < 1e-12 || w <= 0)
                    continue;
                const D3 n = delta / length;
                const double lambda = (length - rest) / w;
                chain.x[i] += n * (chain.inverseMass[i] * lambda);
                chain.x[i + 1] -= n * (chain.inverseMass[i + 1] * lambda);
            }
            // Long-range attachments: no point further from the knot than the cord allows. They hold
            // the heavy charm at the cord's length when the sweep above leaves the light segments
            // pulled out (Kim, Chentanez and Müller, 2012).
            for (size_t i = 2; i <= bob; ++i) {
                const double reach =
                    i == bob ? chain.segments * chain.segment + chain.bobLength : double(i) * chain.segment;
                const D3 delta = chain.x[i] - chain.x[0];
                const double length = simd_length(delta);
                const bool isBeyond = length > reach;
                if (isBeyond)
                    chain.x[i] -= delta * ((length - reach) / length);
            }
        }
    }
    collide(rotation);
    for (auto& chain : links) {
        const size_t bob = chain.x.size() - 1;
        for (size_t i = 1; i <= bob; ++i)
            chain.v[i] = (chain.x[i] - chain.last[i]) / h;
        // The cord's torsion on the charm: sprung back toward the rest heading relative to the knot
        // and damped against the car's own turn, as twistBack in charmRig.ts.
        const D3 axis = simd_normalize(chain.x[bob - 1] - chain.x[bob]);
        const double relative = chain.spin - simd_dot(carSpin, axis);
        const double torque = -(chain.k * chain.twist + chain.c * relative);
        chain.spin += torque / chain.inertiaY * h;
        const double twist = chain.twist + chain.spin * h - simd_dot(turn, axis);
        chain.twist = std::atan2(std::sin(twist), std::cos(twist));
    }
}
void CharmRig::collide(DQ rotation) {
    const DQ toCar = simd_inverse(rotation);
    const D3 housing = room.housing.centre - room.hang;
    const DQ housingInverse = simd_inverse(room.housing.rotation);
    const D3 inner = room.housing.half - HOUSING_ROUND;
    const D3 glass = room.glass.point - room.hang;
    const double roof = room.roofY - room.hang.y;
    // How far a ball at `p` (car frame relative to the hang point) is outside the housing, the glass
    // and the roof, and which way out of the deepest of them.
    const auto surface = [&](D3 p, double radius) {
        Surface best{1e9, {}};
        const D3 q = simd_act(housingInverse, p - housing);
        const D3 a = simd_abs(q) - inner;
        const D3 outside = simd_max(a, D3{});
        const double outer = simd_length(outside);
        const double boxDepth = outer + std::min(simd_reduce_max(a), 0.) - HOUSING_ROUND - radius;
        D3 local;
        if (outer > 1e-12) {
            local = outside / outer * simd_sign(q);
        } else {
            const int axis = a.x > a.y && a.x > a.z ? 0 : a.y > a.z ? 1 : 2;
            local = D3{};
            local[axis] = q[axis] < 0 ? -1 : 1;
        }
        best = {boxDepth, simd_act(room.housing.rotation, local)};
        const double glassDepth = simd_dot(p - glass, room.glass.inward) - radius;
        if (glassDepth < best.depth)
            best = {glassDepth, room.glass.inward};
        const double roofDepth = roof - p.y - radius;
        if (roofDepth < best.depth)
            best = {roofDepth, D3{0, -1, 0}};
        return best;
    };
    // Push the point (1 − t)·x[a] + t·x[b] + offset out along `normal` (world) by `depth` < 0,
    // shared between the two particles by their inverse masses and their weights.
    const auto push = [](std::vector<D3>& x, const std::vector<double>& inverseMass, size_t a, size_t b,
                         double t, D3 normal, double depth) {
        const double wa = inverseMass[a] * (1 - t) * (1 - t), wb = inverseMass[b] * t * t;
        if (wa + wb <= 1e-12)
            return;
        const double lambda = -depth / (wa + wb);
        x[a] += normal * (inverseMass[a] * (1 - t) * lambda);
        x[b] += normal * (inverseMass[b] * t * lambda);
    };
    const auto towardCabin = [&](D3 world, double radius) {
        auto s = surface(simd_act(toCar, world), radius);
        s.normal = simd_act(rotation, s.normal);
        return s;
    };
    // On the stack: Why not vectors: this runs 1440 times a second of play, and an autopilot check plays
    // hours of it.
    struct Ball {
        size_t a = 0, b = 0;
        double t = 0;
        D3 offset{};
        double radius = 0;
    };
    struct Balls {
        std::array<Ball, maxBalls> at{};
        size_t count = 0;
    };
    std::array<Balls, 2> balls;
    for (size_t c = 0; c < links.size(); ++c) {
        auto& chain = links[c];
        const size_t bob = chain.x.size() - 1, loop = bob - 1;
        for (size_t s = 0; s + 1 < bob; ++s)
            for (const double t : CORD_SAMPLES) {
                const D3 p = chain.x[s] * (1 - t) + chain.x[s + 1] * t;
                const auto hit = towardCabin(p, chain.radius);
                if (hit.depth < 0)
                    push(chain.x, chain.inverseMass, s, s + 1, t, hit.normal, hit.depth);
            }
        // The charm's balls ride the line from the loop to the bob (t along it) and its width.
        const D3 down = chain.x[bob] - chain.x[loop];
        const double length = simd_length(down);
        if (length < 1e-9)
            continue;
        const DQ swing = arc(D3{0, -1, 0}, simd_act(toCar, down / length));
        const DQ face = simd_mul(rotation, simd_mul(swing, about(room.faceYaw + chain.twist, up)));
        for (const auto& [local, radius] : chain.balls) {
            const double t = -local.y / chain.bobLength;
            const D3 offset = simd_act(face, D3{local.x, 0, local.z});
            balls[c].at[balls[c].count++] = {loop, bob, t, offset, radius};
            const D3 p = chain.x[loop] * (1 - t) + chain.x[bob] * t + offset;
            const auto hit = towardCabin(p, radius);
            if (hit.depth < 0)
                push(chain.x, chain.inverseMass, loop, bob, t, hit.normal, hit.depth);
        }
    }
    // The two charms against each other, ball to ball.
    if (links.size() < 2)
        return;
    auto &first = links[0], &second = links[1];
    for (size_t i = 0; i < balls[0].count; ++i)
        for (size_t j = 0; j < balls[1].count; ++j) {
            const auto &p = balls[0].at[i], &q = balls[1].at[j];
            const D3 a = first.x[p.a] * (1 - p.t) + first.x[p.b] * p.t + p.offset;
            const D3 b = second.x[q.a] * (1 - q.t) + second.x[q.b] * q.t + q.offset;
            const D3 delta = b - a;
            const double gap = simd_length(delta) - p.radius - q.radius;
            if (gap >= 0 || simd_length(delta) < 1e-12)
                continue;
            const D3 n = delta / simd_length(delta);
            const double wa =
                first.inverseMass[p.a] * (1 - p.t) * (1 - p.t) + first.inverseMass[p.b] * p.t * p.t;
            const double wb =
                second.inverseMass[q.a] * (1 - q.t) * (1 - q.t) + second.inverseMass[q.b] * q.t * q.t;
            if (wa + wb <= 1e-12)
                continue;
            const double lambda = -gap / (wa + wb);
            first.x[p.a] -= n * (first.inverseMass[p.a] * (1 - p.t) * lambda);
            first.x[p.b] -= n * (first.inverseMass[p.b] * p.t * lambda);
            second.x[q.a] += n * (second.inverseMass[q.a] * (1 - q.t) * lambda);
            second.x[q.b] += n * (second.inverseMass[q.b] * q.t * lambda);
        }
}
std::vector<ChainPose> CharmRig::poses() const {
    const DQ toCar = simd_inverse(carRotation);
    const auto car = [&](D3 p) {
        const D3 q = simd_act(toCar, p) + room.hang;
        return F3{float(q.x), float(q.y), float(q.z)};
    };
    std::vector<ChainPose> result;
    for (const auto& chain : links) {
        ChainPose pose;
        pose.kind = int(chain.kind);
        const size_t bob = chain.x.size() - 1, loop = bob - 1;
        pose.count = std::min(int(bob), ChainPose::maxPoints);
        for (int i = 0; i < pose.count; ++i)
            pose.points[size_t(i)] = car(chain.x[size_t(i)]);
        pose.position = car(chain.x[loop]);
        const D3 down = simd_normalize(simd_act(toCar, chain.x[bob] - chain.x[loop]));
        const DQ q = simd_mul(arc(D3{0, -1, 0}, down), about(room.faceYaw + chain.twist, up));
        pose.quaternion = simd_quaternion(
            simd_float4{float(q.vector.x), float(q.vector.y), float(q.vector.z), float(q.vector.w)});
        result.push_back(pose);
    }
    return result;
}
} // namespace tokyo::charm
