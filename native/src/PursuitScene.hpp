#pragma once
// 警察 (item ③), stage 3's pure part (src/game/pursuitScene.ts Heli and Checkpoint, src/world/officer.ts and
// body.ts): the helicopter's flight and lamps, where the 検問's pieces stand and the zone a car stops in, the
// officer's dress and how the officer's one-skin body bends at its joints. Every number comes from the TS at
// configure time (PursuitRules.cmake). Knows nothing of Game or the renderers (knowledge/mac-police.md).
#include "Models.hpp"
#include "Pursuit.hpp"
#include <simd/simd.h>

namespace tokyo::pursuit {

// ---------------------------------------------------------------- the helicopter (pursuitScene.ts Heli)

enum class HeliState { off, in, orbit, out };
const char* name(HeliState state);

class Heli {
  public:
    HeliState state = HeliState::off;
    Air position, velocity;
    // Where it heads now: its station, or on and up flying off (Heli.desired).
    Air desired;
    // Its nose's heading and its dip (rad), and how far each rotor has turned (rad).
    float yaw = 0, pitch = 0, mainRotor = 0, tailRotor = 0;
    // The ground's height under the car it last kept station for (Heli.describe's height is over it).
    float ground = 0;
    bool active() const { return state != HeliState::off; }
    // Called in for a car at `car` heading `forward`: from HELI.from beyond its station and
    // HELI_FLIGHT.enterClimb above it, unless still flying off from the last chase, which turns back.
    void enter(Point car, Point forward, float ground);
    // The pursuit is over: flies off along its way and is gone HELI_FLIGHT.goneM from where it turned.
    void leave();
    // One step: `car` the car's last-seen place (none without a pursuit, which sends it off), `forward` its
    // heading and `ground` the ground's height under it.
    void update(float dt, std::optional<Point> car, Point forward, float ground);
    // Metres from where it heads (Heli.describe's toStation).
    float toStation() const;

  private:
    double t = 0;
    Point away{1, 0};
    Air leftFrom;
};

// The lamps' emissive intensities `ms` into the game: the anti-collision beacon, the strobe, the navigation
// lamps and the searchlight's lens (lit at night on station).
struct HeliLamps {
    float beacon = 0, strobe = 0, nav = 0, lens = 0;
};
HeliLamps heliLamps(double ms, bool searchlight);

// ---------------------------------------------------------------- the 検問 (pursuitScene.ts Checkpoint)

struct CheckpointPiece {
    enum class Kind { cone, bar, sign, lamp };
    Kind kind = Kind::cone;
    Point p;
    // Up from the ground (the bar on its cones), and the heading of its +Z (rad).
    float lift = 0, yaw = 0;
};

// Set up across the half of the road the car drives in: `at` on its centreline (a one-way street's right
// edge), for the traffic coming along `along`; `halfWidth` that half's width.
struct CheckpointSite {
    Point at, along{0, 1};
    float halfWidth = 3;
    // `a` m along the traffic and `l` m left of the centreline.
    Point point(float a, float l) const;
    // The cones, the bar, the board and the lamps (Checkpoint.place).
    std::vector<CheckpointPiece> pieces() const;
    // Facing the cars that come: the board, the lamps and the officer.
    float facing() const;
    Point officer() const;
    // The patrol car across the lane, its nose to the left (Checkpoint.carSpot).
    Point carSpot() const;
    float carYaw() const;
    // The car at `p` is in the zone: from CHECKPOINT_LAYOUT.zoneBefore m before to zoneAfter past, on its
    // side.
    bool contains(Point p) const;
};
// The red lamps' and the officer's light's intensities `ms` into the game.
float checkpointLamp(double ms);
float batonLight(bool night);

// ---------------------------------------------------------------- the officer (officer.ts, body.ts)

enum class Dress { patrol, traffic, summer };
const char* name(Dress dress);
// 夏服 in SUMMER_MONTHS, else 交通整理 (traffic) or 地域 (patrol).
Dress dressFor(int month, bool traffic);

// The joints of body.ts in its order (right, left of each): shoulders, elbows, hips, knees, ankles. The count
// is body.ts's JOINTS (PursuitRules.cmake stops the build if BodyPose orders them otherwise).
inline constexpr int bodyJoints = rules::BODY_JOINTS;
enum Joint { armR, armL, forearmR, forearmL, legR, legL, shinR, shinL, footR, footL };
static_assert(footL == bodyJoints - 1, "body.ts has as many joints as Joint names");
// Each joint's turn as three.js's Euler (XYZ) of human.ts's joints.
struct BodyPose {
    std::array<F3, bodyJoints> turn{};
};
// Standing still (animateHuman at speed 0, no splay): the knees, ankles and elbows as STANDING holds them.
BodyPose standing();
// The 検問's officer `phase` (rad) into the wave of the light (Checkpoint.update: BATON_WAVE.rate × t).
BodyPose waving(float phase);
// What body.ts's shader reads of a pose: per joint the turn above it and its own, where it is now and where
// it was modelled (in the body's space).
struct BodyRows {
    std::array<simd_quatf, bodyJoints> upper{}, own{};
    std::array<F3, bodyJoints> place{}, rest{};
};
BodyRows rowsOf(const BodyPose& pose);
// A vertex `p` with normal `n` of a one-skin body, bent by the joint and share its second UV gives
// (body.ts bentPosition, bentNormal).
std::pair<F3, F3> bend(const BodyRows& rows, F3 p, F3 n, F2 marks);
// A joint's frame in the body's space, what a child of it (the light in the hand) rides.
Mat jointFrame(const BodyRows& rows, int joint);
// The light in the right hand, in the body's space (BATON_GRIP, turned half round about x).
Mat batonFrame(const BodyRows& rows);
// The wave drawn in this many poses, each baked when the models load. The Mac's own: Why not bend the body
// every frame as the Web's shader does: an Object is 96 bytes with all of it in use, and no joint rows fit.
inline constexpr int wavePoses = 32;
// The pose for `seconds` into the wave, and that pose's phase (rad).
int wavePose(double seconds);
float wavePhase(int pose);

// The roadside stop's officer (pursuitScene.ts StopOfficer). Walking `phase` (rad) into its cycle, as the
// Mac's walkers swing (walkSwing, Geometry.hpp); Why not animateHuman's gait (gait.ts): see walkSwing.
BodyPose walking(float phase);
// At the window writing the ticket: the arms holding up the pad (StopOfficer.update's AT_WINDOW).
BodyPose writing();
// The walk drawn in this many poses, baked as the models load (the Mac's own, as wavePoses), the pose for a
// cycle `phase` (rad) in, and that pose's phase.
inline constexpr int walkPoses = 16;
int walkPose(float phase);
float walkPhase(int pose);
} // namespace tokyo::pursuit
