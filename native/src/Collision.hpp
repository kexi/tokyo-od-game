#pragma once
#include "Core.hpp"
#include "VehicleRules.hpp"

namespace tokyo {
struct Barrier;
struct City;
struct Pose;

struct VehicleBody {
    float halfLength, halfWidth;
    float reach(Point forward, Point axis) const {
        return std::abs(dot(forward, axis)) * halfLength + std::abs(cross(forward, axis)) * halfWidth;
    }
    float widthBeyond(Point forward, Point path) const {
        return std::max(0.f, reach(forward, left(path)) - body::OTHER_WIDTH_HALF);
    }
};
inline constexpr VehicleBody playerBody{body::OWN_HALF, body::OWN_WIDTH_HALF};
inline constexpr float pedestrianRadius = .25f;

// What a car can strike, as main.ts hitKind tells them apart for the accident rules. Ground: what the
// Web build draws in one mesh with the road (kerbs, tunnel walls, parapets, retaining walls), and the
// kerbside things a car runs over there (pots, flags, boards).
enum class Struck : uint8_t { Vehicle, Building, Post, Ground };

struct ContactPatch {
    Point normal; // from the obstacle towards the moving body
    Point arm;    // relative to the moving body's centre at first contact
    Point otherArm;
    float fraction, depth;
    Struck what = Struck::Vehicle;
};

struct ImpactBody {
    Point velocity;
    float yawRate = 0, inverseMass = 0, inverseInertia = 0;
    ImpactBody() = default; // fixed wall
    ImpactBody(Point v, float spin, float kg, float gyrationSquared)
        : velocity(v), yawRate(spin), inverseMass(1 / kg), inverseInertia(1 / (kg * gyrationSquared)) {}
};

struct Impact {
    float closing = 0, impulse = 0;
};
Impact resolveImpact(const ContactPatch& patch, ImpactBody& car, ImpactBody& other);
// The speed (m/s) a blow at `closing` gives a person of `kg`: massContacts.ts resolve() for a person.
// Why not resolveImpact: it lets the two bounce and rub, and a person does neither there.
float struckSpeed(const ContactPatch& patch, const ImpactBody& car, float closing, float kg);

struct BodySweep {
    Point origin, destination, start, finish;
    VehicleBody shape;
    float height, rise = 0;
    BodySweep(Point p, Point dir, float y, VehicleBody dimensions = playerBody)
        : origin(p), destination(p), start(dir), finish(dir), shape(dimensions), height(y) {}
    BodySweep(const Pose& from, const Pose& to, VehicleBody dimensions = playerBody);
    // How far from its start the body gets on the way.
    float reach() const;
    std::optional<ContactPatch> walls(const City& city) const;
    // One wall, given reach().
    std::optional<ContactPatch> against(const Barrier& wall, float reach) const;
    std::optional<ContactPatch> vehicle(const Pose& other, VehicleBody dimensions) const;
    std::optional<ContactPatch> pedestrian(Point p, float y) const;
    bool crossesWalk(Point from, Point to, float y) const;
};

// The walls around a body that takes many small steps, gathered anew only once it has gone `spare`
// metres. Why not BodySweep::walls at each: the look ahead asks a few thousand times in one tick, and
// going through the whole of each 30 m cell was over 40 % of it. The answer is the same.
class WallsNear {
    const City& city;
    static constexpr float spare = 2;
    Point centre;
    float radius = 0;
    vector<const Barrier*> walls;
    void gather(Point p, float reach);

  public:
    explicit WallsNear(const City& source) : city(source) {}
    bool meets(const BodySweep& sweep);
};
} // namespace tokyo
