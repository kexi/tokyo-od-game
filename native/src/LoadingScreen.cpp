#include "LoadingScreen.hpp"

namespace tokyo {
namespace {
// style.css: #arrival's background and its glow, --accent-2 to --accent along the bar.
constexpr unsigned night = 0x070c16, glow = 0x1d3b66, barStart = 0x4dd2ff, barEnd = 0xffe14d;
constexpr float turnSeconds = .9f;

void bar(Canvas& paint, Rect track, float progress) {
    paint.rect(track, white, .12f, track.h / 2);
    const float length = track.w * saturate(progress);
    if (length <= 0)
        return;
    paint.save();
    paint.clip({track.x, track.y, std::max(length, track.h), track.h}, track.h / 2);
    paint.rect(track, barStart);
    paint.shade({track.x + track.w, 0}, {track.x, 0}, barEnd, 1, 0);
    paint.restore();
}
void ring(Canvas& paint, float x, float y, const LoadingLook& look) {
    constexpr float radius = 22, width = 4;
    const float turn = look.still ? 0 : std::fmod(look.clock, turnSeconds) / turnSeconds;
    const float from = 2 * pi * turn - .75f * pi;
    paint.arc(x, y, radius, 0, 2 * pi, white, width, .15f);
    paint.arc(x, y, radius, from, from + .5f * pi, barEnd, width);
}
} // namespace

void paintLoading(Canvas& paint, float w, float h, const LoadingLook& look) {
    paint.rect({0, 0, w, h}, night);
    paint.glow({w * .3f, h * .2f}, std::hypot(w * .7f, h * .8f) * .7f, glow, .55f);
    const float x = w / 2, span = std::min(480.f, w - 64);
    float y = h / 2;
    if (look.brand) {
        const float size = std::min(78.f, w * .052f);
        paint.text("法 令 厳 守", x, y - size * 2.2f, 15, accent, Font::Strong, Middle);
        paint.text("TOKYO OPEN DRIVE", x, y - size, size, white, Font::Display, Middle, w - 64);
        y += size * .35f;
    }
    ring(paint, x, y - 40, look);
    if (!look.title.empty())
        paint.text(look.title, x, y + 28, 28, white, Font::Strong, Middle, w - 64);
    paint.text(look.stage, x, y + 62, 15, dim, Font::Normal, Middle, w - 64);
    bar(paint, {x - span / 2, y + 84, span, 6}, look.progress);
    paint.text(look.hint, x, y + 124, 14, dim, Font::Normal, Middle, w - 64);
}
CGImageRef createLoadingImage(int width, int height, const LoadingLook& look) {
    const size_t pitch = size_t(width) * 4;
    vector<uint8_t> pixels(pitch * size_t(height));
    const auto size = logicalSize(width, height);
    {
        Canvas paint(width, height, size.ratio, pixels.data(), pitch);
        paintLoading(paint, size.w, size.h, look);
    }
    const auto data = CFDataCreate(nullptr, pixels.data(), CFIndex(pixels.size()));
    const auto provider = CGDataProviderCreateWithCFData(data);
    const auto rgb = CGColorSpaceCreateDeviceRGB();
    constexpr auto info = static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast) |
                          static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Big);
    const auto image = CGImageCreate(size_t(width), size_t(height), 8, 32, pitch, rgb, info, provider,
                                     nullptr, false, kCGRenderingIntentDefault);
    CGColorSpaceRelease(rgb);
    CGDataProviderRelease(provider);
    CFRelease(data);
    if (!image)
        throw std::runtime_error("Loading screen image");
    return image;
}
} // namespace tokyo
