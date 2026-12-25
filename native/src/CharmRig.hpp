#pragma once
#include "CabinRules.hpp"
#include "Models.hpp"
#include <array>
#include <optional>
#include <string_view>

// ミラーの飾り: the plush bear and/or the お守り hanging on a cord from the rear-view mirror's stay,
// swinging as the car accelerates, brakes, corners and bumps (physics/charmRig.ts on the Web).
//
// How: a small world of its own whose origin rides on the knot under the stay and whose axes stay
// the game world's, so the car's motion enters as a changed gravity g − a(knot) and its turning as
// the knot, the mirror housing, the windscreen and the roof rotating with the chassis. The Web
// solves it with Rapier (capsules joined by spherical joints); the Mac has no Rapier, so the cord is
// a chain of particles under inextensible distance constraints solved in small position-based
// steps (XPBD), and the charm an equivalent simple pendulum with a torsion oscillator about its
// cord (CharmRig.cpp, knowledge/mirror-charms.md).
namespace tokyo {
struct CabinLayout;
namespace charm {
using D3 = simd_double3;
using DQ = simd_quatd;
// The bear and the お守り, in the order the views index them (0 the bear, 1 the お守り).
enum class Kind : int { Plush = 0, Omamori = 1 };
inline constexpr int none = 0, plush = 1, omamori = 2, both = 3;
// A choice's index in CHARM_KINDS' order, or -1.
constexpr int choiceIndex(std::string_view name) {
    for (size_t i = 0; i < choiceNames.size(); ++i)
        if (name == choiceNames[i])
            return int(i);
    return -1;
}
static_assert(choiceIndex("none") == none && choiceIndex("plush") == plush &&
                  choiceIndex("omamori") == omamori && choiceIndex("both") == both,
              "CHARM_KINDS in mirrorCharm.ts lists none, plush, omamori and both in that order");
// The Web's DEFAULT_PREFS.charm (the bear).
inline constexpr int defaultCharm = choiceIndex(defaultChoice);
static_assert(defaultCharm >= 0, "DEFAULT_PREFS.charm names one of CHARM_KINDS");

// Where the charms hang and what they can touch, in the car's frame (+Y up, +Z forward, +X left).
struct Cabin {
    D3 hang{};
    struct Housing {
        D3 centre{}, half{};
        DQ rotation{};
    } housing;
    // The inner windscreen near the mirror: a point on it and its unit normal into the cabin.
    struct Glass {
        D3 point{}, inward{};
    } glass;
    double roofY = 0;
    // The charms' rest heading about the car's up (radians): their faces toward the driver's eye.
    double faceYaw = 0;
};
// The cabin around the mirror from Mirror_Rear (its centre and driver-facing normal) and the eye.
Cabin cabinFromMirror(D3 centre, D3 normal, D3 eye);
// The same from cockpit.glb as readCabin has it.
Cabin cabinOf(const CabinLayout& layout);

// The cord laid straight from `top` along `down` (unit): its joint points (the top, the joints
// between segments, the charm's loop at the end) and the segment centres.
struct CordLayout {
    std::vector<D3> joints, centres;
};
CordLayout cordLayout(D3 top, D3 down, int segments, double segment);

// The chassis at the knot, in the game world: where it is, how fast it moves and turns.
struct ChassisSample {
    D3 at{}, velocity{};
    DQ rotation = simd_quaternion(0., 0., 0., 1.);
    D3 angvel{};
};
enum class Step : int { Seat, Move, Shift, Teleport };
inline constexpr std::array<const char*, 4> stepNames{"seat", "move", "shift", "teleport"};
// What one stretch of the chassis' motion means for the charms, as frameStep in charmRig.ts:
// real motion with the knot's acceleration (capped), a re-anchored frame (no acceleration), or a
// teleport (put somewhere else and stopped, so the charms are hung up afresh).
struct FrameStep {
    Step kind = Step::Move;
    D3 accel{};
};
FrameStep frameStep(const ChassisSample& prev, const ChassisSample& now, double dt, double limit = MAX_ACCEL);
// The twist about local +Y of a rotation (the swing-twist split), in (−π, π].
double twistAngle(DQ q);

// The rest length of the cord `kind` hangs on, alone or beside the other (m).
double cordLength(Kind kind, bool pair);

// One chain as the renderer and the API read it, in the car's frame relative to the body origin:
// the cord's joint points from the knot to the charm's loop, the loop (the charm's origin, which
// hangs along its −Y with the face toward +Z) and the charm's rotation.
struct ChainPose {
    static constexpr int maxPoints = 8;
    std::array<F3, maxPoints> points{};
    F3 position{};
    simd_quatf quaternion = simd_quaternion(0.f, 0.f, 0.f, 1.f);
    int count = 0, kind = 0;
};

// What a frame draws: up to two chains (a few hundred bytes, so the replay's copies may carry it).
struct CharmView {
    std::array<ChainPose, 2> chains{};
    int count = 0;
};

// The cord as mirrorCharm.ts's tube goes: PER_SEGMENT samples a segment along a Catmull-Rom curve through
// the joints, from the knot to the charm's loop.
struct CordCurve {
    static constexpr size_t maxSamples = size_t(ChainPose::maxPoints - 1) * PER_SEGMENT + 1;
    std::array<F3, maxSamples> at{};
    size_t count = 0;
};
// Each piece drawn 5 % long, over the start of the next: the bend between two would show a gap.
inline constexpr float cordOverlap = 1.05f;
CordCurve cordCurve(const ChainPose& chain);
// The radius of the cord `kind` hangs on, alone or beside the other (m).
double cordRadius(Kind kind, bool pair);

class CharmRig {
  public:
    // `choice` is one of none, plush, omamori, both (CabinRules' charm::choices).
    CharmRig(const Cabin& cabin, int choice);
    // Hang every charm straight down (the world's down, the car turned as `rotation`), at rest and
    // facing the driver: when the game starts, after a teleport, or when the choice changes.
    void seat(DQ rotation);
    // Advance by `elapsed` seconds, the chassis now as `now`. The first call seats the charms.
    void follow(const ChassisSample& now, double elapsed);
    // Put somewhere else and stopped by the game itself (a reset): hung afresh as a teleport,
    // whatever frameStep would make of the jump.
    void teleport(const ChassisSample& now);
    // The knot's acceleration the charms feel now (smoothed and capped, m/s²).
    D3 feltAcceleration() const { return accel; }
    std::vector<ChainPose> poses() const;
    int chains() const { return int(links.size()); }
    int choice() const { return chosen; }
    const Cabin& cabin() const { return room; }

  private:
    struct Chain {
        // The knot of this cord relative to the cabin's hang point, in the car frame.
        D3 top{};
        Kind kind = Kind::Plush;
        int segments = 0;
        double segment = 0, radius = 0;
        // The joints (0 the knot, `segments` the loop), then the pendulum's bob; their last positions.
        std::vector<D3> x, last, v;
        std::vector<double> inverseMass;
        double bobLength = 0, damping = 0;
        // The twist about the cord relative to the knot, and the charm's own spin about it.
        double twist = 0, spin = 0;
        double inertiaY = 0, k = 0, c = 0;
        // The charm's contact balls in its own frame (the loop at the origin, hanging along −Y).
        std::vector<std::pair<D3, double>> balls;
    };
    void addChain(Kind kind, D3 top, bool pair);
    void substep(double h, DQ rotation, D3 gravity, D3 carSpin);
    void collide(DQ rotation);
    // The 32-byte aligned members first: the analyser's padding check counts every byte between.
    D3 accel{};
    DQ carRotation = simd_quaternion(0., 0., 0., 1.);
    std::optional<ChassisSample> previous;
    Cabin room;
    std::vector<Chain> links;

  public:
    // What happened on the last follow (state.charm.step).
    Step lastStep = Step::Seat;

  private:
    int chosen = 0;
};
} // namespace charm
} // namespace tokyo
