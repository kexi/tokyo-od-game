#include "Cabin.hpp"
#include "CabinRules.hpp"
#include "CharmRig.hpp"
#include "Checks.hpp"
#include "Data.hpp"
#include "Game.hpp"
#include "Wording.hpp"
#include <chrono>
#include <cmath>
#include <cstdio>
#include <functional>
#include <numbers>
#include <unistd.h>

namespace tokyo::charm {
namespace {
constexpr double DEG = 180 / std::numbers::pi;
constexpr double H = 1. / 60;
// The same guarantees and bands as tests/mirrorCharm.test.ts, case by case.
ChassisSample sample(D3 at = {}, D3 velocity = {}, DQ rotation = simd_quaternion(0., 0., 0., 1.),
                     D3 angvel = {}) {
    return {at, velocity, rotation, angvel};
}
DQ yawed(double angle) {
    return simd_quaternion(angle, D3{0, 1, 0});
}

void checkLayout(const Cabin& cabin) {
    const auto layout = cordLayout(D3{0, .5, .17}, D3{0, -1, 0}, 5, .024);
    require(layout.joints.size() == 6 && layout.centres.size() == 5, "the cord has a joint per segment end");
    require(simd_distance(layout.joints[0], D3{0, .5, .17}) < 1e-12, "the cord starts at the knot");
    require(std::abs(layout.joints[5].y - (.5 - .12)) < 1e-9, "the charm's loop is at the cord's length");
    require(std::abs(layout.centres[0].y - (.5 - .012)) < 1e-9, "a segment's centre is half a segment down");
    for (size_t i = 1; i < layout.joints.size(); ++i)
        require(std::abs(simd_distance(layout.joints[i], layout.joints[i - 1]) - .024) < 1e-9,
                "the segments are laid end to end");
    for (const auto& cord : {single_plush, single_omamori, pair_plush, pair_omamori}) {
        const double length = cord.segments * cord.segment;
        require(cord.segments >= 4 && cord.segments <= 6 && length >= .09 && length <= .16,
                "the cords are 9-16 cm in 4-6 segments");
        require(cord.segments + 1 <= ChainPose::maxPoints, "a chain's joints fit the frame's pose");
    }
    // The housing's back face (−Z of its frame) and its lower edge: the cord hangs straight down from
    // the knot, so it must clear the back at the height of the lower edge.
    const D3 back = simd_act(cabin.housing.rotation, D3{0, 0, -1});
    const D3 housingUp = simd_act(cabin.housing.rotation, D3{0, 1, 0});
    const D3 lowerBackEdge =
        cabin.housing.centre + back * cabin.housing.half.z - housingUp * cabin.housing.half.y;
    const D3 cordThere{cabin.hang.x, lowerBackEdge.y, cabin.hang.z};
    require(simd_dot(cordThere - lowerBackEdge, back) > .002,
            "the knot hangs the cord clear of the housing's back");
    require(cabin.hang.y < cabin.roofY, "the knot is under the roof lining");
    const D3 face{std::sin(cabin.faceYaw), 0, std::cos(cabin.faceYaw)};
    require(face.z < -.5 && face.x < -.5, "the charm's face points back and to the right, toward the driver");
    const DQ swing = simd_quaternion(1.1, D3{1, 0, 0});
    require(std::abs(twistAngle(swing)) < 1e-9, "a swing has no twist");
    const DQ twist = simd_quaternion(.4, D3{0, 1, 0});
    require(std::abs(twistAngle(simd_mul(swing, twist)) - .4) < 1e-6, "the twist is read out under a swing");
    require(std::abs(twistAngle(yawed(3.5)) - (3.5 - 2 * std::numbers::pi)) < 1e-6,
            "the twist wraps into (-pi, pi]");
}

void checkFrameStep() {
    const auto braking = frameStep(sample(D3{}, D3{0, 0, 20}), sample(D3{0, 0, .33}, D3{0, 0, 19.8}), H);
    require(braking.kind == Step::Move && std::abs(braking.accel.z + 12) < 1e-6,
            "real motion passes on as the knot's acceleration");
    const auto crash = frameStep(sample(D3{}, D3{0, 0, 14}), sample(D3{0, 0, .12}), H);
    require(crash.kind == Step::Move && std::abs(simd_length(crash.accel) - MAX_ACCEL) < 1e-6,
            "a crash's acceleration is capped at MAX_ACCEL");
    const auto moving = sample(D3{}, D3{0, 0, 14});
    const auto recentred = frameStep(moving, sample(D3{0, 0, -1500}, D3{0, 0, 14}), H);
    require(recentred.kind == Step::Shift && simd_length(recentred.accel) == 0,
            "a frame re-anchored kilometres away while moving is a shift, with no acceleration");
    require(frameStep(moving, sample(D3{400, 0, 30}), H).kind == Step::Teleport,
            "a jump that leaves the car stopped is a teleport");
    require(frameStep(sample(), sample(D3{}, D3{}, yawed(2)), H).kind == Step::Teleport,
            "a 2 rad turn in one step is a teleport");
}

struct Car {
    D3 at{}, v{};
    double yaw = 0, yawRate = 0;
};
struct Row {
    double t, fwd, side, stretch;
    bool finite;
};
struct Run {
    std::vector<Row> rows;
    Step last;
    std::vector<Row> between(double a, double b) const {
        std::vector<Row> result;
        for (const auto& r : rows)
            if (r.t >= a && r.t <= b)
                result.push_back(r);
        return result;
    }
};
double most(const std::vector<Row>& rows, double Row::* key) {
    double m = -1e9;
    for (const auto& r : rows)
        m = std::max(m, r.*key);
    return m;
}
double least(const std::vector<Row>& rows, double Row::* key) {
    double m = 1e9;
    for (const auto& r : rows)
        m = std::min(m, r.*key);
    return m;
}
double largest(const std::vector<Row>& rows, double Row::* key) {
    double m = 0;
    for (const auto& r : rows)
        m = std::max(m, std::abs(r.*key));
    return m;
}
// Where a chain's loop hangs from its knot, in the car frame, as the vitest's simulate reads it:
// forward and sideways swing in degrees and the cord's stretch along its joints.
Row reading(const ChainPose& p, double nominal, double t) {
    const F3 d = p.points[size_t(p.count - 1)] - p.points[0];
    double along = 0;
    for (int j = 1; j < p.count; ++j)
        along += simd_distance(p.points[size_t(j)], p.points[size_t(j - 1)]);
    return {t, std::atan2(d.z, -d.y) * DEG, std::atan2(d.x, -d.y) * DEG, along - nominal,
            std::isfinite(d.x) && std::isfinite(d.y) && std::isfinite(d.z)};
}
// Drive a rig at 60 Hz; `drive` sets the car's velocity and yaw rate for each step.
Run simulate(const Cabin& cabin, int choice, double seconds, const std::function<void(double, Car&)>& drive) {
    CharmRig rig(cabin, choice);
    Car car;
    const auto pose = [&] { return sample(car.at, car.v, yawed(car.yaw), D3{0, car.yawRate, 0}); };
    drive(0, car);
    rig.follow(pose(), 0);
    const auto& cord = choices[size_t(choice)].count > 1 ? pair_plush : single_plush;
    const double nominal = cord.segments * cord.segment;
    Run run;
    const int count = int(std::lround(seconds / H));
    for (int i = 1; i <= count; ++i) {
        const double t = i * H;
        drive(t, car);
        car.at += car.v * H;
        car.yaw += car.yawRate * H;
        rig.follow(pose(), H);
        run.rows.push_back(reading(rig.poses()[0], nominal, t));
    }
    run.last = rig.lastStep;
    return run;
}
bool allFinite(const Run& run) {
    return std::all_of(run.rows.begin(), run.rows.end(), [](const Row& r) { return r.finite; });
}

void checkRig(const Cabin& cabin) {
    {
        const auto still = simulate(cabin, plush, 6, [](double, Car&) {});
        const auto late = still.between(3, 6);
        std::printf("charm rest: swing %.4f deg, |fwd| %.4f deg, stretch %.2f mm\n",
                    most(late, &Row::fwd) - least(late, &Row::fwd), largest(late, &Row::fwd),
                    most(late, &Row::stretch) * 1e3);
        require(most(late, &Row::fwd) - least(late, &Row::fwd) < .01, "at rest the bear does not jitter");
        require(largest(late, &Row::fwd) < .05, "at rest the bear hangs straight down");
        require(most(late, &Row::stretch) < .002, "at rest the cord stretches under 2 mm");
    }
    {
        const double stop = 1 + 100 / 3.6 / 8;
        const auto braking = simulate(cabin, plush, stop + 5, [](double t, Car& car) {
            car.v.z = t < 1 ? 100 / 3.6 : std::max(0., car.v.z - 8 * H);
        });
        const double peak = most(braking.between(1, stop), &Row::fwd);
        const double settled = largest(braking.between(stop + 4, stop + 5), &Row::fwd);
        std::printf("charm braking: peak %.1f deg, 4 s after %.3f deg, stretch %.2f mm\n", peak, settled,
                    most(braking.rows, &Row::stretch) * 1e3);
        require(allFinite(braking), "hard braking keeps every value finite");
        require(peak > 39 && peak < 90,
                "0.8 g of braking swings the bear forward past 39 degrees, never past the glass");
        require(settled < 1, "the bear settles within 4 s of stopping");
        require(most(braking.rows, &Row::stretch) < .004, "braking stretches the cord under 4 mm");
    }
    {
        const auto turn = simulate(cabin, plush, 9, [](double t, Car& car) {
            const double v = 40 / 3.6;
            car.yawRate = t > 1 && t < 5 ? v / 30 : 0;
            car.v = D3{std::sin(car.yaw) * v, 0, std::cos(car.yaw) * v};
        });
        const auto during = turn.between(1, 5);
        std::printf("charm left turn: side %.1f..%.1f deg, after %.3f deg\n", least(during, &Row::side),
                    most(during, &Row::side), largest(turn.between(8, 9), &Row::side));
        require(least(during, &Row::side) < -20, "a left turn swings the bear out to the right");
        require(most(during, &Row::side) < 2, "a left turn never swings it to the left");
        require(largest(turn.between(8, 9), &Row::side) < 2,
                "the bear hangs straight again 3 s after the turn");
    }
    {
        const auto speeding =
            simulate(cabin, plush, 5, [](double t, Car& car) { car.v.z = std::min(50 / 3.6, t * 2.5); });
        const double lean = least(speeding.between(.5, 5), &Row::fwd);
        std::printf("charm accelerating: lean %.2f deg\n", lean);
        require(lean < -5, "accelerating leans the bear back toward the driver");
        require(lean > -14, "the mirror housing stops the lean short of the free 14 degrees");
    }
    {
        const auto crash = simulate(cabin, plush, 6, [](double t, Car& car) {
            const int k = int(std::floor((t - 1) / H + 1e-9));
            car.v.z = t < 1 ? 60 / 3.6 : k < 3 ? (60 / 3.6) * (1 - (k + 1) / 3.) : 0;
        });
        const double peak = most(crash.between(1, 3), &Row::fwd);
        std::printf("charm crash: peak %.1f deg, stretch %.2f mm, 4 s after %.3f deg\n", peak,
                    most(crash.rows, &Row::stretch) * 1e3, largest(crash.between(5, 6), &Row::fwd));
        require(allFinite(crash), "a crash keeps every value finite");
        require(peak > 60, "a crash throws the bear up against the glass");
        require(most(crash.rows, &Row::stretch) < .01,
                "a crash leaves the cord intact (under 10 mm of stretch)");
        require(largest(crash.between(5, 6), &Row::fwd) < 3, "the bear hangs again 4 s after the crash");
    }
    {
        const auto teleported = simulate(cabin, plush, 3, [](double t, Car& car) {
            if (t < 1.5) {
                car.v = D3{0, 0, 60 / 3.6};
                car.yawRate = .3;
                return;
            }
            if (std::abs(t - 1.5) < H / 2) {
                car.at = D3{500, 0, 200};
                car.yaw = 1.2;
            }
            car.v = D3{};
            car.yawRate = 0;
        });
        double swing = 0;
        for (const auto& r : teleported.between(1.52, 3))
            swing = std::max(swing, std::abs(r.fwd) + std::abs(r.side));
        require(swing < .05, "a teleport hangs the bear up afresh");
        const auto recentred = simulate(cabin, plush, 4, [](double t, Car& car) {
            car.v.z = 50 / 3.6;
            if (std::abs(t - 2) < H / 2)
                car.at.z -= 1500;
        });
        require(recentred.last == Step::Move, "after a re-anchored frame the rig carries on moving");
        require(largest(recentred.rows, &Row::fwd) < .05, "a re-anchored frame does not swing the bear");
    }
    {
        // The car turned on the spot, so nothing but the cord's torsion turns the bear: the same run on the
        // Web's rig lags 3.3 degrees at most.
        CharmRig rig(cabin, plush);
        const DQ toRest = simd_inverse(yawed(cabin.faceYaw));
        double yaw = 0, lag = 0, after = 0;
        rig.follow(sample(), 0);
        for (int i = 1; i <= 780; ++i) {
            const double t = i * H, rate = t > 1 && t < 5 ? 40 / 3.6 / 30 : 0;
            yaw += rate * H;
            rig.follow(sample(D3{}, D3{}, yawed(yaw), D3{0, rate, 0}), H);
            const auto q = rig.poses()[0].quaternion.vector;
            const DQ turned = simd_quaternion(double(q.x), double(q.y), double(q.z), double(q.w));
            const double twist = twistAngle(simd_mul(toRest, turned)) * DEG;
            lag = std::min(lag, twist);
            after = t > 11 ? std::max(after, std::abs(twist)) : after;
        }
        std::printf("charm turned: the bear's heading lags %.1f deg, 6 s after within %.2f deg\n", lag,
                    after);
        require(lag < -2 && lag > -5, "the bear's heading lags behind the car's as it turns");
        require(after < .1, "the cord's torsion turns the bear back to face the driver");
    }
    {
        CharmRig rig(cabin, both);
        const auto still = sample();
        rig.follow(still, 0);
        for (int i = 0; i < 180; ++i)
            rig.follow(still, H);
        const auto settled = rig.poses();
        for (int i = 0; i < 60; ++i)
            rig.follow(still, H);
        const auto later = rig.poses();
        const auto begin = std::chrono::steady_clock::now();
        for (int i = 0; i < 3600; ++i)
            rig.follow(still, H);
        const std::chrono::duration<double, std::micro> spent = std::chrono::steady_clock::now() - begin;
        std::printf("charm cost: both, %.1f us a sample (1/60 s)\n", spent.count() / 3600);
        const double drift = std::max(simd_distance(later[0].position, settled[0].position),
                                      simd_distance(later[1].position, settled[1].position));
        std::printf("charm pair: drift %.4f mm, apart %.1f mm\n", drift * 1e3,
                    (later[1].position.x - later[0].position.x) * 1e3);
        require(later[0].kind == int(Kind::Omamori) && later[1].kind == int(Kind::Plush),
                "both: the お守り first, then the bear");
        require(drift < .00005, "the pair settles within 3 s and then stays still");
        require(later[0].position.x < later[1].position.x - .02,
                "the お守り hangs on the driver's side, kept apart from the bear by their contact");
    }
}

struct Box {
    D3 centre, half;
    DQ rotation;
};
// Does the segment from `a` to `b` pass through the box?
bool crossesBox(D3 a, D3 b, const Box& box) {
    const DQ inverse = simd_inverse(box.rotation);
    const D3 p = simd_act(inverse, a - box.centre), d = simd_act(inverse, b - a);
    double t0 = 0, t1 = 1;
    for (int axis = 0; axis < 3; ++axis) {
        if (std::abs(d[axis]) < 1e-12) {
            if (std::abs(p[axis]) > box.half[axis])
                return false;
            continue;
        }
        const double ta = (-box.half[axis] - p[axis]) / d[axis], tb = (box.half[axis] - p[axis]) / d[axis];
        t0 = std::max(t0, std::min(ta, tb));
        t1 = std::min(t1, std::max(ta, tb));
        if (t0 > t1)
            return false;
    }
    return true;
}
D3 wide(F3 v) {
    return {v.x, v.y, v.z};
}
DQ wide(simd_quatf q) {
    return simd_quaternion(double(q.vector.x), double(q.vector.y), double(q.vector.z), double(q.vector.w));
}
// Points over a charm's face (its collider's front, 3 across × 5 down), in the car's frame.
std::vector<D3> facePoints(const ChainPose& pose) {
    const Body& body = pose.kind == int(Kind::Plush) ? PLUSH : OMAMORI;
    const double w = body.capsule ? body.radius : body.half[0];
    const double top = body.capsule ? body.at[1] + body.halfHeight : body.at[1] + body.half[1];
    const double bottom = body.capsule ? body.at[1] - body.halfHeight : body.at[1] - body.half[1];
    const double z = body.capsule ? body.radius : body.half[2];
    std::vector<D3> points;
    for (const double x : {-w, 0., w})
        for (int i = 0; i <= 4; ++i)
            points.push_back(simd_act(wide(pose.quaternion), D3{x, top + (bottom - top) * i / 4, z}) +
                             wide(pose.position));
    return points;
}
std::vector<ChainPose> settle(const Cabin& cabin, int choice) {
    CharmRig rig(cabin, choice);
    const auto still = sample();
    rig.follow(still, 0);
    for (int i = 0; i < 180; ++i)
        rig.follow(still, H);
    return rig.poses();
}
void checkSight(const Cabin& cabin, D3 eye) {
    const Box housing{cabin.housing.centre, cabin.housing.half, cabin.housing.rotation};
    for (const int choice : {plush, omamori, both})
        for (const auto& pose : settle(cabin, choice))
            for (const auto& p : facePoints(pose))
                require(!crossesBox(eye, p, housing),
                        "from the driver's seat the mirror hides no part of a charm");
    const auto pair = settle(cabin, both);
    const auto& pouch = pair[0];
    const DQ q = wide(pouch.quaternion);
    const Box pouchBox{simd_act(q, D3{OMAMORI.at[0], OMAMORI.at[1], OMAMORI.at[2]}) + wide(pouch.position),
                       D3{OMAMORI.half[0], OMAMORI.half[1], OMAMORI.half[2]}, q};
    const auto points = facePoints(pair[1]);
    const auto hidden =
        std::count_if(points.begin(), points.end(), [&](D3 p) { return crossesBox(eye, p, pouchBox); });
    require(double(hidden) / double(points.size()) <= .2,
            "the pair hangs across the line of sight: the pouch hides no more than a fifth of the bear");
}

// How far a drawn chain's loop hangs forward of its knot (degrees).
double forwardOf(const ChainPose& p) {
    const F3 d = p.points[size_t(p.count - 1)] - p.points[0];
    return std::atan2(d.z, -d.y) * DEG;
}
// The chassis at a point as the game samples it: where the body's drawing matrix puts it, moving as that
// matrix does over a small time.
void checkChassis(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    auto& d = game.driver;
    d.car.yaw = .7f;
    d.car.pitch = .05f;
    d.car.roll = -.04f;
    d.speed = 12;
    d.lateralSpeed = 1;
    d.yawRate = .5f;
    d.pitchRate = .3f;
    d.rollRate = -.2f;
    d.verticalSpeed = .4f;
    const D3 point{-.2, .5, .17};
    const auto now = game.chassisAt(point);
    const F4 drawn = simd_mul(d.car.body(), F4{float(point.x), float(point.y), float(point.z), 1});
    require(simd_distance(now.at, D3{drawn.x, drawn.y, drawn.z}) < 1e-3,
            "the charms hang where the car is drawn");
    constexpr float h = 1.f / 64;
    Game later(catalog, city);
    later.driver = d;
    auto& next = later.driver.car;
    const Point v = d.velocity();
    next.p.x += v.x * h;
    next.p.z += v.z * h;
    next.height += d.verticalSpeed * h;
    next.yaw += d.yawRate * h;
    next.pitch += d.pitchRate * h;
    next.roll += d.rollRate * h;
    const D3 moved = (later.chassisAt(point).at - now.at) / double(h);
    require(simd_distance(moved, now.velocity) < .02, "the sampled velocity is the knot's own motion");
}
// The charms only watch the car: with and without them the same inputs drive it to the same place.
void checkCharmsOnlyWatch(const Catalog& catalog, const City& city) {
    const auto drive = [&](int choice) {
        Game game(catalog, city);
        game.setScreen(Screen::Road);
        game.prefs.charm = choice;
        game.keys.throttle = 1;
        game.keys.turn = .2f;
        for (int frame = 0; frame < 120; ++frame)
            game.update(1.f / 60);
        game.keys = {};
        game.keys.brake = 1;
        for (int frame = 0; frame < 30; ++frame)
            game.update(1.f / 60);
        return game.driver;
    };
    const Driver bare = drive(none), hung = drive(both);
    const bool same = bare.car.p == hung.car.p && bare.car.yaw == hung.car.yaw && bare.speed == hung.speed &&
                      bare.car.pitch == hung.car.pitch && bare.car.roll == hung.car.roll;
    require(same && bare.speed != 0, "the charms never move the car: the same drive with and without them");
}
void checkGameCharms(const Catalog& catalog) {
    const City city = straightRoad();
    checkChassis(catalog, city);
    checkCharmsOnlyWatch(catalog, city);
    require(choiceNames[size_t(Preferences{}.charm)] == std::string_view(defaultChoice),
            "the default ミラーの飾り is the Web's DEFAULT_PREFS.charm");
    for (const int choice : {none, plush, omamori, both}) {
        Game game(catalog, city);
        game.setScreen(Screen::Road);
        game.prefs.traffic = false;
        game.prefs.charm = choice;
        game.update(1.f / 60);
        require(game.frame().charms.count == choices[size_t(choice)].count,
                "the choice hangs none, one or two charms in the frame");
    }
    // The same inputs twice give the same poses (a replay draws what was played).
    const auto play = [&](Game& game) {
        game.setScreen(Screen::Road);
        game.prefs.traffic = false;
        game.prefs.charm = both;
        game.keys.throttle = 1;
        for (int frame = 0; frame < 120; ++frame)
            game.update(1.f / 60);
        game.keys.throttle = 0;
        game.keys.brake = 1;
        for (int frame = 0; frame < 60; ++frame)
            game.update(1.f / 60);
        return game.frame().charms;
    };
    Game first(catalog, city), second(catalog, city);
    const auto a = play(first), b = play(second);
    bool same = a.count == b.count;
    for (int c = 0; same && c < a.count; ++c)
        for (int i = 0; i < a.chains[size_t(c)].count; ++i)
            same = same &&
                   simd_equal(a.chains[size_t(c)].points[size_t(i)], b.chains[size_t(c)].points[size_t(i)]);
    require(same, "the same inputs played twice hang the charms the same way");
    const double fwd = forwardOf(a.chains[1]);
    std::printf("charm game: braking after 2 s of throttle swings the bear %.1f deg\n", fwd);
    require(fwd > 5, "braking in the game swings the bear forward");
    // A crash stops the car within one tick, half the Web's physics step.
    Game crash(catalog, city);
    crash.setScreen(Screen::Road);
    crash.prefs.traffic = false;
    crash.driver.speed = 50 / 3.6f;
    for (int frame = 0; frame < 30; ++frame)
        crash.update(1.f / 60);
    crash.driver.halt();
    double thrown = 0;
    for (int frame = 0; frame < 60; ++frame) {
        crash.update(1.f / 60);
        thrown = std::max(thrown, forwardOf(crash.frame().charms.chains[0]));
    }
    std::printf("charm game: stopped dead from about 50 km/h, the bear flies %.1f deg\n", thrown);
    require(thrown > 45, "a stop within one tick throws the bear as hard as the Web's one physics step does");
}
// The seat at `p` with `choice` hung: what a frame draws in the cabin.
Instances cabinObjects(Game& game, const Scene& scene, const Assets& assets) {
    Instances objects;
    objectsFor(objects, scene, *game.city, game.frame(), assets.textures);
    return objects;
}
size_t drawn(Instances& objects, const char* model) {
    return objects[model].size();
}
// Where a part of the cabin is drawn from the body's own origin, as Drive.metal's fromEye puts it: the
// place, less the body's, and what the float's step lost of it.
F3 fromBody(const Object& part, const Mat& body) {
    return xyz(part.transform.columns[3]) - xyz(body.columns[3]) + xyz(part.tint);
}
void checkModels(const Assets& assets) {
    for (const auto& models : {charmModels, cordModels})
        for (const char* model : models) {
            const auto& mesh = assets.models.at(model);
            require(mesh.indices.size() >= 3, "each charm and its cord have a model with triangles");
            require(
                std::ranges::all_of(mesh.vertices, [](const Vertex& v) { return v.kind == tokyo::Cabin; }),
                "a charm is drawn as a part of the cabin: the windshield's drops never refract over it");
            require(cabinModel(model, assets.textures),
                    "neither the sun's shadow map nor the rear-view mirror draws a charm");
        }
    require(cabinModel("cockpit", assets.textures) && cabinModel("SteeringWheel", assets.textures) &&
                !cabinModel("car", assets.textures) && !cabinModel("human", assets.textures),
            "the cockpit and its moving parts are the cabin's, the street's models are not");
    // The bear and the pouch hang below their loops, as the rig hangs them.
    for (const char* model : charmModels)
        for (const auto& v : assets.models.at(model).vertices)
            require(v.p.y < .012f && v.p.y > -.1f,
                    "a charm hangs down from its loop, a few centimetres long");
}
void checkDrawing(const Catalog& catalog, const Assets& assets, Point at) {
    const City city = straightRoad();
    const Scene scene(city, catalog, assets.textures, Scene::Usage::Inspect);
    Game game(catalog, city);
    game.setScreen(Screen::Road);
    game.prefs.traffic = false;
    game.camera = 1;
    game.setCharm(both);
    game.update(1.f / 30);
    // Far from the map's origin, where a float's step is millimetres.
    game.driver.car.p = game.driver.car.p + at;
    const auto frame = game.frame();
    auto objects = cabinObjects(game, scene, assets);
    require(frame.cockpit && drawn(objects, charmModels[0]) == 1 && drawn(objects, charmModels[1]) == 1,
            "from the driver's seat both charms are drawn, once each");
    const Mat body = frame.car.body();
    const Mat toCar = simd_transpose(body);
    const auto inCar = [&](F3 v) { return xyz(simd_mul(toCar, extend(v, 0))); };
    for (const auto& chain : frame.charms.chains) {
        const auto& charm = objects[charmModels[size_t(chain.kind)]].front();
        require(simd_distance(inCar(fromBody(charm, body)), chain.position) < 2e-5f,
                "a charm is drawn at its cord's loop, wherever in the Kanto the car is");
        const auto& cord = objects[cordModels[size_t(chain.kind)]];
        require(cord.size() == size_t(chain.count - 1) * PER_SEGMENT,
                "a cord is drawn in PER_SEGMENT pieces a segment");
        F3 end = chain.points[0];
        for (const auto& piece : cord) {
            const F3 start = inCar(fromBody(piece, body));
            require(simd_distance(start, end) < 2e-4f, "each piece of a cord starts where the last one ends");
            end = start - inCar(xyz(piece.transform.columns[1])) / cordOverlap;
        }
        require(simd_distance(end, chain.position) < 2e-4f, "the cord ends at the charm's loop");
    }
    game.setCharm(none);
    objects = cabinObjects(game, scene, assets);
    const auto pieces = [&] {
        size_t count = 0;
        for (size_t kind = 0; kind < charmModels.size(); ++kind)
            count += drawn(objects, charmModels[kind]) + drawn(objects, cordModels[kind]);
        return count;
    };
    require(pieces() == 0, "なし draws no charm and no cord");
    game.setCharm(both);
    require(game.frame().charms.count == 2,
            "a new choice hangs at once, also on a page that stops the world");
    game.camera = 0;
    objects = cabinObjects(game, scene, assets);
    require(pieces() == 0, "the chase view draws no charm: the car's glass is opaque from outside");
}
void checkSettings(const Catalog& catalog) {
    const City city = straightRoad();
    const auto file = fs::temp_directory_path() / ("tokyo-charm-" + std::to_string(::getpid()) + ".json");
    Game game(catalog, city);
    require(actions.at("charm") == Action::Charm, "the API names the action charm");
    for (const int next : {omamori, both, none, plush}) {
        game.action(Action::Charm);
        require(game.prefs.charm == next, "設定's row steps ぬいぐるみ, お守り, 両方, なし and round again");
    }
    game.setCharm(both);
    game.charmTip = true;
    game.save(file);
    const auto restored = [&] {
        Game other(catalog, city);
        other.restore(file);
        return std::pair{other.prefs.charm, other.charmTip};
    };
    require(restored() == std::pair{int(both), true},
            "drive.json keeps the choice and that the hint was told");
    for (const Json& odd : {Json("sunglasses"), Json(7), Json(nullptr)}) {
        auto saved = readJson(file);
        saved["charm"] = odd;
        std::ofstream(file) << saved.dump();
        require(restored().first == defaultCharm, "a save with an unknown charm falls back to the default");
    }
    fs::remove(file);
}
void checkHint(const Catalog& catalog) {
    const City city = straightRoad();
    const auto wait = [](Game& game, float s) {
        for (int i = 0; i < int(s * 60 + .5f); ++i)
            game.update(1.f / 60);
    };
    const auto told = [](const Game& game) {
        return game.noticeTime > 0 && game.notice == words::toast_charmTip;
    };
    const auto start = [&](Game& game) {
        game.prefs.traffic = false;
        game.action(Action::Start);
    };
    Game game(catalog, city);
    start(game);
    wait(game, TIP_AFTER_S - .5f);
    require(!told(game) && !game.charmTip, "the hint waits until the opening lines are gone");
    wait(game, 1);
    require(told(game) && game.charmTip, "TIP_AFTER_S into the first drive the hint on ミラーの飾り is told");
    wait(game, 20);
    game.action(Action::Title);
    start(game);
    wait(game, TIP_AFTER_S + 1);
    require(!told(game), "the hint is told once, not on every drive");
    Game bare(catalog, city);
    bare.setCharm(none);
    start(bare);
    wait(bare, TIP_AFTER_S + 1);
    require(!told(bare) && !bare.charmTip, "with nothing on the mirror there is no hint");
    Game busy(catalog, city);
    start(busy);
    wait(busy, TIP_AFTER_S - .5f);
    busy.say("別のお知らせ", true, 2);
    wait(busy, 1);
    require(!told(busy) && busy.notice == "別のお知らせ",
            "the hint does not take the place of another notice");
    wait(busy, 1.2f);
    require(told(busy), "it comes once the other notice is gone");
}
} // namespace
} // namespace tokyo::charm

void checkCharmDrawing(const tokyo::Catalog& catalog, const tokyo::Assets& assets) {
    using namespace tokyo::charm;
    checkModels(assets);
    checkDrawing(catalog, assets, {});
    checkDrawing(catalog, assets, {33000, 21000});
}

void checkCharm(const tokyo::Catalog& catalog) {
    using namespace tokyo::charm;
    using tokyo::readCabin;
    const Cabin cabin = cabinOf(readCabin(catalog.root));
    checkLayout(cabin);
    checkFrameStep();
    checkRig(cabin);
    checkSight(cabin, wide(readCabin(catalog.root).eye));
    checkGameCharms(catalog);
    checkSettings(catalog);
    checkHint(catalog);
}
