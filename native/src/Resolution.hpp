#pragma once
#include <algorithm>
#include <cmath>

namespace tokyo {
struct Resolution {
    int width, height;
    bool operator==(const Resolution&) const = default;
};
inline constexpr Resolution fullHD{1920, 1080};
// 画質 › 解像度 as a percentage of 1280 × 720: 75 → 540p, 150 → 1080p, 200 → 1440p.
// Why not the Web's factor of the window's own pixels: the Mac's drawable keeps a pixel budget
// independent of the window's point size (fitWindow), so the factor scales a fixed 720p instead.
inline constexpr Resolution resolutionFor(int percent) {
    return {1280 * percent / 100, 720 * percent / 100};
}
static_assert(resolutionFor(150) == fullHD, "高 (1.5) keeps the full HD the desktop always drew");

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
