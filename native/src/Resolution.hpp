#pragma once
#include <algorithm>
#include <array>
#include <cmath>

namespace tokyo {
struct Resolution {
    int width, height;
    bool operator==(const Resolution&) const = default;
};
inline constexpr Resolution fullHD{1920, 1080};
inline constexpr std::array resolutions{Resolution{1280, 720}, fullHD, Resolution{2880, 1620}};

// Window coordinates are points. The drawable and captures are already pixels,
// so a Retina backing scale must not multiply their resolution a second time.
inline Resolution fitWindow(double width, double height, Resolution target = fullHD) {
    if (width <= 0 || height <= 0)
        return {1, 1};
    const double factor = std::min(target.width / width, target.height / height);
    return {std::max(1, int(std::round(width * factor))), std::max(1, int(std::round(height * factor)))};
}
static_assert(fullHD.width * 9 == fullHD.height * 16);
} // namespace tokyo
