#pragma once
#include "Canvas.hpp"
#include <string>

namespace tokyo {
// The Web's loading screens (style.css #loading, #arrival) as one drawing: at launch with the game's
// name, over a start or a warp with where to.
struct LoadingLook {
    std::string title, stage;
    // Under the bar: how to leave, once it has taken a while.
    std::string hint{};
    // 0..1, and a turn of the ring every .9 s of `clock` unless `still` (Reduce Motion).
    float progress = 0, clock = 0;
    bool still = false, brand = false;
};
void paintLoading(Canvas& paint, float w, float h, const LoadingLook& look);
// The launch screen before there is a renderer to draw a HUD with: an image the window's layer shows.
// The caller releases it.
CGImageRef createLoadingImage(int width, int height, const LoadingLook& look);
} // namespace tokyo
