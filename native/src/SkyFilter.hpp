#pragma once
#include <array>
#include <cmath>

namespace tokyo::sky {
constexpr int side = 512;
constexpr int radius = 3;
constexpr float cell = 5;
constexpr float maxHeight = 42;
constexpr int pixels = side * side;
struct Tap {
    int x, z;
    float scale;
};
// For each sight line approximate the blocked sky fraction by its rise divided by its run.
// The CPU fallback and the model generator share all sample positions and gains.
inline std::array<Tap, 32> taps() {
    std::array<Tap, 32> result{};
    int i = 0;
    for (int z = -radius; z <= radius; ++z)
        for (int x = -radius; x <= radius; ++x) {
            const int extent = std::max(std::abs(x), std::abs(z));
            if (!extent || (extent == 3 && x && z && std::abs(x) != std::abs(z)))
                continue;
            const float range = cell * std::hypot(float(x), float(z));
            result.at(i++) = {x, z, maxHeight / (range * 1.85f)};
        }
    return result;
}
} // namespace tokyo::sky
