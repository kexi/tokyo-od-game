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
} // namespace tokyo
