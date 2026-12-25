#pragma once
#include "Core.hpp"
#include <span>
#include <string_view>

namespace tokyo::photo {
// How a poster's device renders its picture (photoDevelop.ts Look). As it is here, only the auto exposure
// and the vignette are done to the frame.
struct Look {
    // Exposure compensation (1 = none).
    double exposure = 1;
    // White balance: + warm (red up, blue down), − cool.
    double warmth = 0;
    // Sensor noise, 0…1.
    double noise = 0;
    // Roll of the frame (radians, + turns the picture clockwise).
    double tilt = 0;
    // Barrel distortion (a dashcam's wide lens).
    double barrel = 0;
    // Softness, and the panning streak to each side, in pixels.
    double blur = 0, streak = 0;
    std::uint32_t seed = 0;
    // A dashcam's time stamp, burnt in at the lower left: none when empty.
    string stamp;
};
// photoDevelop.ts toneOf: the auto exposure from the frame's mean brightness, white balance and grain.
struct Tone {
    // The frame's mean luma (0…1) and the auto exposure's gain for it.
    double mean = 0, automatic = 1;
    double red = 1, green = 1, blue = 1, grain = 0;
};
Tone toneOf(const Picture& frame, const Look& look);
// photoDevelop.ts developRows: rows [from, to) of the width × height photo, into `out` (width × height
// RGBA, as `frame` from the top row down). Returns the grain's random state after them, to pass as `seed`
// for the rows that follow.
std::uint32_t developRows(const Picture& frame, int width, int height, const Look& look,
                          std::span<uint8_t> out, int from, int to, std::uint32_t seed);
// photoDevelop.ts finishPhoto: softness, the pan streak and the stamp on the developed picture.
void finishPhoto(Picture& picture, const Look& look);
struct Developed {
    Picture picture;
    Tone tone;
    std::uint32_t seedAfter = 0;
};
Developed develop(const Picture& frame, int width, int height, const Look& look);

// A photo's size, and that of the frame drawn for it (witnessShot.ts FRAME_SIZES, SUPERSAMPLE).
struct PhotoSize {
    int width, height, frameWidth, frameHeight;
};
// Throws for an aspect that is not one of the Web's.
PhotoSize photoSize(std::string_view aspect);
} // namespace tokyo::photo
