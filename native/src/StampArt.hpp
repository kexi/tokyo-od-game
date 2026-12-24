#pragma once
#include "Canvas.hpp"

namespace tokyo {
// A seal drawn once, upright and at its resting size, then turned, scaled and faded on each drawing of
// the HUD. Why a picture and not the shapes each time: the frame, the words, the layer and the ink's
// mask cost 3–3.5 ms a drawing at 1080p, the turned picture 1–1.6 ms (knowledge/mac-stamp.md).
struct StampPicture {
    std::shared_ptr<CGImage> image;
    // Around the seal's centre, in logical units (CSS px), the outline included.
    Rect bounds;
};
// The seal on a HUD `w` logical units wide, at `ratio` bitmap pixels a unit (logicalSize).
StampPicture drawStampPicture(const Stamp& stamp, float w, float ratio);
// The seal `age` s old at its place around the centre of a w × h HUD; whether anything was drawn (not
// before it shows, nor after it is gone).
bool paintStamp(Canvas& paint, const Stamp& stamp, const StampPicture& picture, float age, float w, float h,
                bool still);
} // namespace tokyo
