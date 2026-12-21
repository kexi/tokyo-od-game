#include "Cabin.hpp"
#include "CabinRules.hpp"
#include "Game.hpp"

namespace tokyo {
namespace {
constexpr const char* source = "models/cockpit.glb";
[[noreturn]] void missing(const string& what) {
    throw std::runtime_error(string(source) + ": " + what);
}
const Json& extra(const Json& node, const string& name, const char* key) {
    const auto extras = node.find("extras");
    const bool present = extras != node.end() && extras->is_object() && extras->contains(key);
    if (!present)
        missing(name + " has no extras." + key);
    return extras->at(key);
}
float number(const Json& value, const string& what) {
    const bool numeric = value.is_number();
    if (!numeric)
        missing(what + " is not a number");
    return value.get<float>();
}
F3 vector3(const Json& value, const string& what) {
    const bool triple = value.is_array() && value.size() == 3;
    if (!triple)
        missing(what + " needs 3 numbers");
    return {number(value[0], what), number(value[1], what), number(value[2], what)};
}
F2 vector2(const Json& value, const string& what) {
    const bool pair = value.is_array() && value.size() == 2;
    if (!pair)
        missing(what + " needs 2 numbers");
    return {number(value[0], what), number(value[1], what)};
}
// The node's matrix through all its parents, as Assets places the cabin mesh. Reading the
// translation alone would drift from the drawn dashboard if the export ever nests the eye.
Mat placement(const Glb& model, int index) {
    const auto& nodes = model.doc.at("nodes");
    Mat placed = model.matrix(nodes.at(index));
    for (int level = 0; level < 32; ++level) {
        int parent = -1;
        for (size_t i = 0; i < nodes.size() && parent < 0; ++i)
            for (const auto& child : arrayOf(nodes[i], "children")) {
                const bool holdsNode = child.get<int>() == index;
                if (holdsNode)
                    parent = int(i);
            }
        const bool atRoot = parent < 0;
        if (atRoot)
            return placed;
        placed = simd_mul(model.matrix(nodes.at(parent)), placed);
        index = parent;
    }
    missing("recursive node tree");
}
} // namespace

CabinLayout readCabin(const fs::path& root) {
    const auto bytes = readBytes(root / source);
    const Glb model(bytes);
    const auto& nodes = model.doc.at("nodes");
    CabinLayout cabin;

    const Mat eye = placement(model, model.find("DriverEye"));
    cabin.eye = xyz(eye.columns[3]);
    // The empty's -Z is the line of sight. The Mac adds its own look-down on top, so an eye
    // turned in the model would otherwise go unnoticed instead of moving the view.
    const bool facesAhead = simd_dot(simd_normalize(-xyz(eye.columns[2])), F3{0, 0, 1}) > .9999f;
    if (!facesAhead)
        missing("DriverEye no longer looks along the car's +Z");

    const auto& mirror = nodes.at(model.find("Mirror_Rear"));
    cabin.mirrorCentre = vector3(extra(mirror, "Mirror_Rear", "center"), "Mirror_Rear.center");
    cabin.mirrorNormal = vector3(extra(mirror, "Mirror_Rear", "normal"), "Mirror_Rear.normal");

    const auto& glass = nodes.at(model.find("Windshield"));
    cabin.glass.origin = vector3(extra(glass, "Windshield", "uv_origin"), "Windshield.uv_origin");
    cabin.glass.u = vector3(extra(glass, "Windshield", "u_axis"), "Windshield.u_axis");
    cabin.glass.v = vector3(extra(glass, "Windshield", "v_axis"), "Windshield.v_axis");
    cabin.glass.normal = vector3(extra(glass, "Windshield", "normal_out"), "Windshield.normal_out");
    cabin.glass.size = vector2(extra(glass, "Windshield", "size_m"), "Windshield.size_m");

    constexpr std::array<const char*, 2> arms{"WiperArm_R", "WiperArm_L"};
    for (size_t i = 0; i < arms.size(); ++i) {
        const string name = arms[i];
        const auto& arm = nodes.at(model.find(name));
        auto& blade = cabin.blades[i];
        blade.pivotUv = vector2(extra(arm, name, "pivot_uv"), name + ".pivot_uv");
        blade.parkDeg = number(extra(arm, name, "park_dir_deg"), name + ".park_dir_deg");
        blade.sweepDeg = number(extra(arm, name, "sweep_deg"), name + ".sweep_deg");
        const F2 radii = vector2(extra(arm, name, "blade_r_m"), name + ".blade_r_m");
        blade.rIn = radii.x;
        blade.rOut = radii.y;
    }
    return cabin;
}

std::array<float, 2> bladeAngles(float swing) {
    std::array<float, 2> angles{};
    for (size_t i = 0; i < angles.size(); ++i) {
        const auto& blade = cabin::WIPER_BLADES[i];
        angles[i] = (blade.parkDeg + swing * blade.sweepDeg) * float(rad);
    }
    return angles;
}

bool glassWet(const Frame& frame) {
    return frame.cockpit && frame.glass && !frame.glass->isDry();
}
GlassUniforms glassUniforms(const Frame& frame, const CabinLayout& cabin) {
    const Mat body = frame.car.body();
    const auto direction = [&](F3 v) { return extend(simd_normalize(xyz(simd_mul(body, extend(v, 0)))), 0); };
    // The corner from the eye, turned by the body. The glass is drawn only from the driver's seat
    // (frame.cockpit), where the camera's eye is the cabin eye on this body, so no seat offset is
    // added. Not transform(body, origin) − camera.eye: both are kilometres out.
    const F3 corner = xyz(simd_mul(body, extend(cabin.glass.origin - cabin.eye, 0)));
    const auto& right = cabin::WIPER_BLADES[0];
    const auto& left = cabin::WIPER_BLADES[1];
    const float w = cabin::GLASS_W, h = cabin::GLASS_H;
    const auto angles = bladeAngles(frame.sweep);
    return {extend(corner, 0),
            direction(cabin.glass.u),
            direction(cabin.glass.v),
            direction(cabin.glass.normal),
            F4{w, h, glassWet(frame) ? 1.f : 0.f, 0},
            F4{right.pivotU * w, right.pivotV * h, left.pivotU * w, left.pivotV * h},
            F4{right.rIn, right.rOut, left.rIn, left.rOut},
            F4{right.parkDeg * float(rad), angles[0], left.parkDeg * float(rad), angles[1]}};
}

// Seconds of one 間欠 cycle as cockpit.ts counts it: one LO sweep and then a rest.
constexpr float intermittentCycle = 1 / cabin::WIPER_LO + cabin::WIPER_REST;
void Driver::advanceWipers(float dt) {
    constexpr std::array<float, wiperModes> cycles{0, 1 / intermittentCycle, cabin::WIPER_LO,
                                                   cabin::WIPER_HI};
    const bool known = wipers >= 0 && wipers < wiperModes;
    const bool running = wipers > 0;
    if (running) {
        wiperPhase = std::fmod(wiperPhase + dt * (known ? cycles[size_t(wipers)] : 0), 1.f);
        return;
    }
    // Switched off: the sweep under way finishes at a cycle a second, then the arms stay parked.
    wiperPhase = wiperPhase > 0 ? std::fmod(std::min(1.f, wiperPhase + dt), 1.f) : 0;
}
float Driver::wiperSwing() const {
    // 間欠 rests at the bottom between sweeps. Switching into or out of 間欠 mid-cycle jumps the
    // arms, as the Web cockpit does; not smoothed here, so both editions sweep alike.
    const bool intermittent = wipers == wiperIntermittent;
    const float t =
        intermittent ? std::min(1.f, wiperPhase * intermittentCycle * cabin::WIPER_LO) : wiperPhase;
    // sin(π) in float is −8.7e-8: clamped so a parked arm reads exactly 0, never a hair below.
    return std::max(0.f, std::sin(t * pi));
}
} // namespace tokyo
