#include "PhotoDevelop.hpp"
#include "Canvas.hpp"
#include "PhotoRules.hpp"
#include <algorithm>
#include <cmath>
#include <stdexcept>

// The Web's sums to the bit (tests/fixtures/photoDevelop.json): doubles as JavaScript's numbers, each
// product rounded on its own. Clang would fuse a·b + c into one rounding on Apple silicon, V8 does not.
#pragma STDC FP_CONTRACT OFF

namespace tokyo::photo {
namespace {
// What a Uint8ClampedArray keeps of a number: the nearest byte, a half to the even one.
uint8_t toByte(double value) {
    // The other way round for NaN, which is 0 there: a comparison with it is false.
    if (!(value > 0))
        return 0;
    return uint8_t(std::nearbyint(std::min(value, 255.)));
}
size_t bytesOf(int width, int height) {
    return size_t(width) * size_t(height) * 4;
}
} // namespace

Tone toneOf(const Picture& frame, const Look& look) {
    // In the Web's order, which starts at the bottom row (GL reads a frame bottom-up): a sum of doubles
    // depends on its order, and which pixels every 53rd one is depends on where the count starts.
    const size_t width = size_t(frame.width), height = size_t(frame.height), total = width * height;
    double luma = 0;
    size_t samples = 0;
    for (size_t i = 0; i < total; i += size_t(autoExposure::stride)) {
        const uint8_t* p = &frame.rgba[((height - 1 - i / width) * width + i % width) * 4];
        luma += autoExposure::lumaRed * p[0] + autoExposure::lumaGreen * p[1] + autoExposure::lumaBlue * p[2];
        ++samples;
    }
    Tone tone;
    tone.mean = luma / double(std::max<size_t>(1, samples)) / 255;
    tone.automatic = std::min(
        autoExposure::most,
        std::max(autoExposure::least, autoExposure::target / std::max(autoExposure::darkest, tone.mean)));
    tone.green = tone.automatic * look.exposure;
    tone.red = tone.green * (1 + look.warmth);
    tone.blue = tone.green * (1 - look.warmth);
    tone.grain = look.noise * (grain::base + grain::lifted * (tone.automatic - autoExposure::least));
    return tone;
}

namespace {
std::uint32_t developRows(const Picture& frame, int width, int height, const Look& look, const Tone& tone,
                          std::span<uint8_t> out, int from, int to, std::uint32_t seed) {
    const bool fits = frame.width > 1 && frame.height > 1 &&
                      frame.rgba.size() == bytesOf(frame.width, frame.height) && width > 0 && height > 0 &&
                      out.size() == bytesOf(width, height) && from >= 0 && to <= height;
    if (!fits)
        throw std::invalid_argument("Invalid photo size");
    const double gains[] = {tone.red, tone.green, tone.blue};
    const double w = width, h = height, rw = frame.width, rh = frame.height;
    const double cos = std::cos(look.tilt), sin = std::sin(look.tilt);
    const double longSide = std::max(w, h) / std::min(w, h);
    const double zoom = std::abs(cos) + longSide * std::abs(sin);
    const double corner = 1 + (h / w) * (h / w);
    const double half = w / 2, scale = rw / w;
    // The Web's rows run bottom-up and its sums say which two a place lies between: they are found from the
    // bottom row here, not the sums turned over (another rounding) nor the frame (a copy of 2 MB).
    const auto row = [&](int y) { return &frame.rgba[bytesOf(frame.width, frame.height - 1 - y)]; };
    std::uint32_t s = seed;
    for (int y = from; y < to; ++y)
        for (int x = 0; x < width; ++x) {
            const double u = (x + 0.5 - half) / half;
            const double v = (y + 0.5 - h / 2) / half;
            const double r2 = u * u + v * v;
            // The barrel magnifies the middle and squeezes the edges (corners stay put).
            const double b = (1 + look.barrel * r2) / (1 + look.barrel * corner);
            // Image y runs down, so the roll turns the other way round on screen.
            const double su = ((u * cos + v * sin) / zoom) * b;
            const double sv = ((-u * sin + v * cos) / zoom) * b;
            const double sx = std::min(rw - edge, std::max(0., rw / 2 + su * half * scale - 0.5));
            const double sy = std::min(rh - edge, std::max(0., rh / 2 - sv * half * scale - 0.5));
            const int x0 = int(sx), y0 = int(sy);
            const double fx = sx - x0, fy = sy - y0;
            const uint8_t* low = row(y0) + size_t(x0) * 4;
            const uint8_t* high = row(y0 + 1) + size_t(x0) * 4;
            // Exact in the Web's doubles too (below 2^53), so its >>> 0 is this wrap.
            s = s * std::uint32_t(grain::multiplier) + std::uint32_t(grain::increment);
            const double n = ((s >> unsigned(grain::shift)) / grain::range - 0.5) * tone.grain;
            const double falloff = 1 - vignette * r2;
            uint8_t* pixel = &out[bytesOf(width, y) + size_t(x) * 4];
            for (size_t c = 0; c < 3; ++c) {
                const double lower = low[c] * (1 - fx) + low[c + 4] * fx;
                const double upper = high[c] * (1 - fx) + high[c + 4] * fx;
                pixel[c] = toByte((lower * (1 - fy) + upper * fy) * gains[c] * falloff + n);
            }
            pixel[3] = 255;
        }
    return s;
}
} // namespace

std::uint32_t developRows(const Picture& frame, int width, int height, const Look& look,
                          std::span<uint8_t> out, int from, int to, std::uint32_t seed) {
    return developRows(frame, width, height, look, toneOf(frame, look), out, from, to, seed);
}
void finishPhoto(Picture& picture, const Look& look) {
    if (look.blur > 0) {
        // Smaller and back, as the Web's soften().
        const auto shrunk = [&](int side) { return std::max(1, int(std::lround(side / (1 + look.blur)))); };
        picture = scaledImage(scaledImage(picture, shrunk(picture.width), shrunk(picture.height)),
                              picture.width, picture.height);
    }
    const bool isStreaked = look.streak > streak::least, isStamped = !look.stamp.empty();
    if (!isStreaked && !isStamped)
        return;
    const auto developed = imageOf(picture);
    if (!developed)
        throw std::runtime_error("No photo image");
    const float w = float(picture.width), h = float(picture.height);
    Canvas canvas(picture.width, picture.height, 1, picture.rgba.data(), size_t(picture.width) * 4);
    canvas.picture(developed.get(), {0, 0, w, h}, 1);
    if (isStreaked) {
        canvas.picture(developed.get(), {float(look.streak), 0, w, h}, float(streak::alpha));
        // Over the first's result, as on the Web's canvas.
        const std::shared_ptr<CGImage> once(canvas.snapshot(), CGImageRelease);
        canvas.picture(once.get(), {float(-look.streak), 0, w, h}, float(streak::alpha));
    }
    if (!isStamped)
        return;
    // textBaseline "bottom": the line's descent ends there.
    const float size = float(std::lround(w / stamp::perWidth));
    const float baseline = h - float(stamp::bottom) - Canvas::lineMetrics(Font::Mono, size).descent;
    canvas.roundJoins(false);
    canvas.outline(look.stamp, float(stamp::left), baseline, size, 0, float(stamp::outline), Font::Mono,
                   float(stamp::outlineAlpha));
    canvas.text(look.stamp, float(stamp::left), baseline, size, stampFill, Font::Mono);
}
Developed develop(const Picture& frame, int width, int height, const Look& look) {
    Developed photo{{width, height, Bytes(bytesOf(width, height))}, toneOf(frame, look), 0};
    photo.seedAfter =
        developRows(frame, width, height, look, photo.tone, photo.picture.rgba, 0, height, look.seed);
    finishPhoto(photo.picture, look);
    return photo;
}
PhotoSize photoSize(std::string_view aspect) {
    for (const auto& size : frameSizes) {
        if (aspect != size.aspect)
            continue;
        return {size.width, size.height, int(std::lround(size.width * supersample)),
                int(std::lround(size.height * supersample))};
    }
    throw std::invalid_argument("Unknown photo aspect " + string(aspect));
}
} // namespace tokyo::photo
