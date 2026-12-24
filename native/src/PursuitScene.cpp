#include "PursuitScene.hpp"
#include "Geometry.hpp"
#include <array>

namespace tokyo::pursuit {
using namespace rules;
namespace {
constexpr float turn = 2 * std::numbers::pi_v<float>;
float length3(Air a) {
    return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}
float apart(Air a, Air b) {
    return length3({a.x - b.x, a.y - b.y, a.z - b.z});
}
// three.js's Euler (XYZ) as a quaternion: Rx · Ry · Rz.
simd_quatf euler(F3 e) {
    const auto qx = simd_quaternion(e.x, F3{1, 0, 0});
    const auto qy = simd_quaternion(e.y, F3{0, 1, 0});
    const auto qz = simd_quaternion(e.z, F3{0, 0, 1});
    return simd_mul(qx, simd_mul(qy, qz));
}
constexpr simd_quatf still = {.vector = {0, 0, 0, 1}};
// body.ts PARENT: the joint a joint hangs from (elbows from shoulders, knees from hips, ankles from knees).
constexpr auto parentOf = std::to_array(BODY_PARENT);
static_assert(parentOf.size() == size_t(bodyJoints));
// pivot() below hangs PIVOTS by these: each elbow from its shoulder, knee from its hip, ankle from its knee.
static_assert(parentOf[forearmR] == armR && parentOf[forearmL] == armL && parentOf[shinR] == legR &&
              parentOf[shinL] == legL && parentOf[footR] == shinR && parentOf[footL] == shinL &&
              parentOf[armR] < 0 && parentOf[armL] < 0 && parentOf[legR] < 0 && parentOf[legL] < 0);
// Each joint's place on the one it hangs from (human.ts createJoints: PIVOTS, the right side mirrored).
F3 pivot(int joint) {
    const float* at = joint <= armL       ? PIVOT_shoulder
                      : joint <= forearmL ? PIVOT_elbow
                      : joint <= legL     ? PIVOT_hip
                      : joint <= shinL    ? PIVOT_knee
                                          : PIVOT_ankle;
    const bool right = joint % 2 == 0;
    return F3{right ? -at[0] : at[0], at[1], at[2]};
}
} // namespace

const char* name(HeliState state) {
    switch (state) {
    case HeliState::off:
        return "off";
    case HeliState::in:
        return "in";
    case HeliState::orbit:
        return "orbit";
    case HeliState::out:
        return "out";
    }
    return "off";
}

void Heli::enter(Point car, Point forward, float under) {
    t = 0;
    ground = under;
    const Air station = heliStation(car, forward, under, 0);
    const Point f = unit(forward);
    if (state == HeliState::off) {
        position = {station.x + f.x * HELI_from, station.y + HELI_FLIGHT_enterClimb,
                    station.z + f.z * HELI_from};
        velocity = {};
    }
    state = HeliState::in;
}

void Heli::leave() {
    if (!active())
        return;
    state = HeliState::out;
    const Point flat{velocity.x, velocity.z};
    away = squared(flat) > 1 ? unit(flat) : Point{1, 0};
    leftFrom = position;
}

void Heli::update(float dt, std::optional<Point> car, Point forward, float under) {
    if (state == HeliState::off)
        return;
    t += dt;
    const bool leaving = state == HeliState::out || !car;
    if (leaving)
        desired = {position.x + away.x * HELI_FLIGHT_leaveReach, position.y + HELI_FLIGHT_leaveClimb,
                   position.z + away.z * HELI_FLIGHT_leaveReach};
    else {
        ground = under;
        desired = heliStation(*car, forward, under, t);
    }
    const float left = stepHeli(position, velocity, desired, dt);
    const bool arrived = state == HeliState::in && left < HELI_arrive;
    if (arrived)
        state = HeliState::orbit;
    const bool gone = state == HeliState::out && apart(position, leftFrom) > HELI_FLIGHT_goneM;
    if (gone)
        state = HeliState::off;
    // Nose along the way it flies when fast, toward the car on station; a little nose-down with speed.
    const float flat = std::hypot(velocity.x, velocity.z);
    const bool along = flat > HELI_FLIGHT_noseMps || !car;
    const Point look =
        along ? Point{velocity.x, velocity.z} : Point{car->x - position.x, car->z - position.z};
    pitch = std::min(HELI_FLIGHT_pitchMax, flat / HELI_FLIGHT_pitchMps);
    yaw = std::atan2(look.x, look.z);
    mainRotor = std::fmod(mainRotor + dt * ROTOR_HZ * turn, turn);
    tailRotor = std::fmod(tailRotor + dt * ROTOR_HZ * TAIL_ROTOR_RATIO * turn, turn);
}

float Heli::toStation() const {
    return apart(desired, position);
}

HeliLamps heliLamps(double ms, bool searchlight) {
    const double inBeacon = std::fmod(ms, double(HELI_LAMPS_beaconMs));
    const double inStrobe = std::fmod(ms, double(HELI_LAMPS_strobeMs));
    const bool beacon = inBeacon < HELI_LAMPS_beaconOnMs;
    const bool strobe = inStrobe < HELI_LAMPS_strobeOnMs ||
                        (inStrobe > HELI_LAMPS_strobeAgainMs && inStrobe < HELI_LAMPS_strobeAgainUntilMs);
    return {beacon ? HELI_LAMPS_beacon : 0.f, strobe ? HELI_LAMPS_strobe : 0.f, HELI_LAMPS_nav,
            searchlight ? HELI_LAMPS_lens : 0.f};
}

Point CheckpointSite::point(float a, float l) const {
    return at + along * a + left(along) * l;
}

std::vector<CheckpointPiece> CheckpointSite::pieces() const {
    using Kind = CheckpointPiece::Kind;
    std::vector<CheckpointPiece> out;
    // A taper of cones from the kerb toward the middle, ending at the patrol car's nose.
    const float gaps = CHECKPOINT_LAYOUT_taperCones - 1;
    for (int k = 0; k < int(CHECKPOINT_LAYOUT_taperCones); ++k) {
        const float l = halfWidth - CHECKPOINT_LAYOUT_taperKerb -
                        float(k) * ((halfWidth - CHECKPOINT_LAYOUT_taperInner) / gaps);
        out.push_back(
            {Kind::cone, point(CHECKPOINT_LAYOUT_taperFrom + float(k) * CHECKPOINT_LAYOUT_taperStep, l)});
    }
    out.push_back({Kind::cone, point(CHECKPOINT_LAYOUT_barAt, CHECKPOINT_LAYOUT_barConeNear)});
    out.push_back({Kind::cone, point(CHECKPOINT_LAYOUT_barAt, CHECKPOINT_LAYOUT_barConeFar)});
    // The bar's length runs along its local X: turned so X points across the lane (to the left).
    const Point side = left(along);
    const float across = std::atan2(-side.z, side.x);
    out.push_back({Kind::bar, point(CHECKPOINT_LAYOUT_barAt, CHECKPOINT_LAYOUT_barL),
                   CHECKPOINT_LAYOUT_barLift, across});
    out.push_back(
        {Kind::sign, point(CHECKPOINT_LAYOUT_signAt, halfWidth - CHECKPOINT_LAYOUT_signKerb), 0, facing()});
    for (const float a : {CHECKPOINT_LAYOUT_lampNear, CHECKPOINT_LAYOUT_lampFar})
        out.push_back({Kind::lamp, point(a, halfWidth - CHECKPOINT_LAYOUT_lampKerb), 0, facing()});
    return out;
}

float CheckpointSite::facing() const {
    return std::atan2(-along.x, -along.z);
}

Point CheckpointSite::officer() const {
    return point(CHECKPOINT_LAYOUT_officerAt,
                 std::max(CHECKPOINT_LAYOUT_officerMinL, halfWidth * CHECKPOINT_LAYOUT_officerShare));
}

Point CheckpointSite::carSpot() const {
    return point(CHECKPOINT_LAYOUT_carAt,
                 std::max(CHECKPOINT_LAYOUT_carMinL, halfWidth * CHECKPOINT_LAYOUT_carShare));
}

float CheckpointSite::carYaw() const {
    const Point side = left(along);
    return std::atan2(side.x, side.z);
}

bool CheckpointSite::contains(Point p) const {
    const Point d = p - at;
    const float a = dot(d, along), l = dot(d, left(along));
    return a > -CHECKPOINT_LAYOUT_zoneBefore && a < CHECKPOINT_LAYOUT_zoneAfter &&
           l > -CHECKPOINT_LAYOUT_zoneInside && l < halfWidth + CHECKPOINT_LAYOUT_zoneOutside;
}

float checkpointLamp(double ms) {
    const bool lit = int64_t(std::floor(ms / CHECKPOINT_LAYOUT_lampBlinkMs)) % 2 == 0;
    return lit ? CHECKPOINT_LAYOUT_lampOn : CHECKPOINT_LAYOUT_lampOff;
}

float batonLight(bool night) {
    return night ? CHECKPOINT_LAYOUT_batonNight : CHECKPOINT_LAYOUT_batonDay;
}

const char* name(Dress dress) {
    switch (dress) {
    case Dress::patrol:
        return "patrol";
    case Dress::traffic:
        return "traffic";
    case Dress::summer:
        return "summer";
    }
    return "patrol";
}

Dress dressFor(int month, bool traffic) {
    const bool summer = float(month) >= SUMMER_MONTHS_from && float(month) <= SUMMER_MONTHS_to;
    if (summer)
        return Dress::summer;
    return traffic ? Dress::traffic : Dress::patrol;
}

BodyPose standing() {
    BodyPose pose;
    for (const int side : {0, 1}) {
        pose.turn[size_t(forearmR + side)] = F3{STANDING_elbow, 0, 0};
        pose.turn[size_t(shinR + side)] = F3{STANDING_knee, 0, 0};
        pose.turn[size_t(footR + side)] = F3{STANDING_ankle, 0, 0};
    }
    return pose;
}

BodyPose waving(float phase) {
    auto pose = standing();
    pose.turn[armR] = F3{BATON_WAVE_armX, 0, -(BATON_WAVE_base + BATON_WAVE_swing * std::sin(phase))};
    pose.turn[forearmR] = F3{BATON_WAVE_forearmX, 0, 0};
    return pose;
}

BodyRows rowsOf(const BodyPose& pose) {
    BodyRows rows;
    // body.ts BodyPose: the joints' whole turns (unsigned) and places as it works them out.
    std::array<simd_quatf, bodyJoints> turns{};
    for (int k = 0; k < bodyJoints; ++k) {
        const auto i = size_t(k);
        const int above = parentOf[i];
        const F3 at = pivot(k);
        rows.rest[i] = above >= 0 ? at + rows.rest[size_t(above)] : at;
        const auto own = euler(pose.turn[i]);
        if (above >= 0) {
            const auto up = turns[size_t(above)];
            turns[i] = simd_mul(up, own);
            rows.place[i] = simd_act(up, at) + rows.place[size_t(above)];
            rows.upper[i] = up;
        } else {
            turns[i] = own;
            rows.place[i] = at;
            rows.upper[i] = still;
        }
        // The same turn has two quaternions; the mix needs the one on the upper part's side.
        const bool flip = simd_dot(rows.upper[i].vector, turns[i].vector) < 0;
        rows.own[i] = flip ? simd_quatf{.vector = -turns[i].vector} : turns[i];
    }
    return rows;
}

std::pair<F3, F3> bend(const BodyRows& rows, F3 p, F3 n, F2 marks) {
    const auto k = size_t(std::clamp(int(marks.x + .5f), 0, bodyJoints - 1));
    const simd_float4 mixed = simd_mix(rows.upper[k].vector, rows.own[k].vector, simd_float4(marks.y));
    const simd_quatf q{.vector = simd_normalize(mixed)};
    return {simd_act(q, p - rows.rest[k]) + rows.place[k], simd_act(q, n)};
}

Mat jointFrame(const BodyRows& rows, int joint) {
    const auto k = size_t(joint);
    return simd_mul(translate(rows.place[k]), simd_matrix4x4(rows.own[k]));
}

Mat batonFrame(const BodyRows& rows) {
    const Mat grip = translate(F3{0, BATON_GRIP_y, BATON_GRIP_z});
    return simd_mul(jointFrame(rows, forearmR), simd_mul(grip, rotate(pi, F3{1, 0, 0})));
}

int wavePose(double seconds) {
    const double phase = std::fmod(double(BATON_WAVE_rate) * seconds, double(turn));
    return int(std::lround(phase / turn * wavePoses)) % wavePoses;
}

float wavePhase(int pose) {
    return turn * float(pose) / wavePoses;
}

BodyPose walking(float phase) {
    auto pose = standing();
    // Assets.cpp's walkers: the right leg forward as the left goes back, each arm against its leg (a
    // positive turn takes a hanging limb back, as three.js's rotation.x).
    const float swing = walkSwing * std::sin(phase);
    pose.turn[legR] = F3{-swing, 0, 0};
    pose.turn[legL] = F3{swing, 0, 0};
    pose.turn[armR] = F3{swing * walkArmShare, 0, 0};
    pose.turn[armL] = F3{-swing * walkArmShare, 0, 0};
    return pose;
}

BodyPose writing() {
    auto pose = standing();
    pose.turn[armR] = F3{AT_WINDOW_armR, 0, 0};
    pose.turn[forearmR] = F3{AT_WINDOW_forearmR, 0, 0};
    pose.turn[armL] = F3{AT_WINDOW_armL, 0, 0};
    pose.turn[forearmL] = F3{AT_WINDOW_forearmL, 0, 0};
    return pose;
}

int walkPose(float phase) {
    const float into = std::fmod(phase, turn);
    const float positive = into < 0 ? into + turn : into;
    return int(std::lround(positive / turn * walkPoses)) % walkPoses;
}

float walkPhase(int pose) {
    return turn * float(pose) / walkPoses;
}
} // namespace tokyo::pursuit
