#pragma once
#include "Models.hpp"
#include <array>

namespace tokyo {
// The cabin as cockpit.glb places it, in the car's frame: +X to the left, +Y up, +Z ahead,
// metres from the body origin that addCar puts at the ride height.
struct CabinLayout {
    F3 eye{};
    F3 mirrorCentre{}, mirrorNormal{};
    struct Glass {
        F3 origin{}, u{}, v{}, normal{};
        F2 size{};
    } glass;
    struct Blade {
        // A fraction of glass.size along u and v, as the model stores it, not metres. Not
        // converted here so that it stays the fraction rainGlass.ts multiplies by GLASS_W/H.
        F2 pivotUv{};
        float parkDeg = 0, sweepDeg = 0, rIn = 0, rOut = 0;
    };
    // Right then left, the order of rainGlass.ts.
    std::array<Blade, 2> blades{};
};
// Reads the layout from the model's node data only; the meshes stay packed. A missing node or
// field throws, so the seat, glass and wipers never fall back to copied numbers.
CabinLayout readCabin(const fs::path& root);

// Each blade's arm angle φ in radians (park + swing × sweep, rainGlass.ts's convention: the arm
// points along (−cos φ, sin φ) on the glass), right then left, from CabinRules' WIPER_BLADES.
std::array<float, 2> bladeAngles(float swing);

// What the resolve shader needs of the windshield, in world directions. The corner is relative to
// the camera's eye: subtracting two positions kilometres from the map origin in the shader would
// leave millimetre steps that make the drops and the wiped edge shimmer as the car moves.
struct GlassUniforms {
    F4 origin, axisU, axisV, normal;
    F4 size;   // GLASS_W, GLASS_H (metres along u and v), 1 when the frame draws the water (glassWet)
    F4 pivots; // the right blade's pivot (u, v), then the left's, in glass metres
    F4 spans;  // the right blade's rIn, rOut, then the left's
    F4 angles; // the right blade's park and current angle φ, then the left's (radians)
};
static_assert(sizeof(GlassUniforms) == 128);
struct Frame;
// The frame draws the water on the windshield: the driver's seat looking ahead, フロントガラスの雨粒
// on, and something on the glass. Otherwise the renderers skip the drops, the field upload and the
// frame's mipmaps, as the Web skips its passes on a dry glass.
bool glassWet(const Frame& frame);
// The glass rides the cockpit model's body matrix (Pose::body), so it leans with the car as the
// driver's eye does; the blades follow Frame::sweep.
GlassUniforms glassUniforms(const Frame& frame, const CabinLayout& cabin);
} // namespace tokyo
