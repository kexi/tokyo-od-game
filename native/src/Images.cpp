#include "Core.hpp"
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>
#include <memory>

namespace tokyo {
namespace {
constexpr CGBitmapInfo info = static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast) |
                              static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Big);
Picture draw(CGImageRef image, int width, int height, CGInterpolationQuality quality) {
    Picture picture{width, height, {}};
    picture.rgba.resize(size_t(width) * size_t(height) * 4);
    auto rgb = CGColorSpaceCreateDeviceRGB();
    auto context = CGBitmapContextCreate(picture.rgba.data(), size_t(width), size_t(height), 8,
                                         size_t(width) * 4, rgb, info);
    CGColorSpaceRelease(rgb);
    if (!context)
        throw std::runtime_error("No image context");
    CGContextSetInterpolationQuality(context, quality);
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), image);
    CGContextRelease(context);
    return picture;
}
struct ReleaseImage {
    void operator()(CGImageRef image) const { CGImageRelease(image); }
};
using Image = std::unique_ptr<CGImage, ReleaseImage>;
Image wrap(const Picture& picture) {
    auto rgb = CGColorSpaceCreateDeviceRGB();
    auto data = CGDataProviderCreateWithData(nullptr, picture.rgba.data(), picture.rgba.size(), nullptr);
    Image image(CGImageCreate(size_t(picture.width), size_t(picture.height), 8, 32, size_t(picture.width) * 4,
                              rgb, info, data, nullptr, false, kCGRenderingIntentDefault));
    CGDataProviderRelease(data);
    CGColorSpaceRelease(rgb);
    return image;
}
} // namespace
Picture decodeImage(std::span<const uint8_t> data, int side) {
    auto bytes = CFDataCreateWithBytesNoCopy(nullptr, data.data(), data.size(), kCFAllocatorNull);
    auto source = CGImageSourceCreateWithData(bytes, nullptr);
    CFRelease(bytes);
    if (!source)
        throw std::runtime_error("Invalid image source");
    const Image image(CGImageSourceCreateImageAtIndex(source, 0, nullptr));
    CFRelease(source);
    if (!image)
        throw std::runtime_error("Cannot decode image");
    const size_t w = CGImageGetWidth(image.get()), h = CGImageGetHeight(image.get());
    if (w > 8192 || h > 8192 || !w || !h || side > 4096 || side < 0)
        throw std::runtime_error("Invalid image dimensions");
    return draw(image.get(), side ? side : int(w), side ? side : int(h),
                side ? kCGInterpolationHigh : kCGInterpolationNone);
}
Picture cropImage(const Picture& image, const std::array<int, 4>& px, int side) {
    const auto [x, y, w, h] = px;
    const bool within = image && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= image.width &&
                        y + h <= image.height && side > 0;
    if (!within)
        throw std::runtime_error("Invalid image region");
    const auto whole = wrap(image);
    const Image part(whole ? CGImageCreateWithImageInRect(whole.get(), CGRectMake(x, y, w, h)) : nullptr);
    if (!part)
        throw std::runtime_error("Cannot cut image");
    return draw(part.get(), side, side, kCGInterpolationHigh);
}

void writeImage(const fs::path& file, const Picture& image) {
    if (!file.parent_path().empty())
        fs::create_directories(file.parent_path());
    auto url = CFURLCreateFromFileSystemRepresentation(nullptr, reinterpret_cast<const UInt8*>(file.c_str()),
                                                       std::strlen(file.c_str()), false);
    const auto type = file.extension() == ".jpg" ? CFSTR("public.jpeg") : CFSTR("public.png");
    auto dest = CGImageDestinationCreateWithURL(url, type, 1, nullptr);
    CFRelease(url);
    if (!dest)
        throw std::runtime_error("Cannot write " + file.string());
    const auto cg = wrap(image);
    CGImageDestinationAddImage(dest, cg.get(), nullptr);
    const bool saved = CGImageDestinationFinalize(dest);
    CFRelease(dest);
    if (!saved)
        throw std::runtime_error("Cannot finish " + file.string());
}
} // namespace tokyo
