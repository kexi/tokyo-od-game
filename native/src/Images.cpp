#include "Core.hpp"
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>

namespace tokyo {
namespace {
constexpr CGBitmapInfo info = static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast) |
                              static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Big);
}
Picture decodeImage(std::span<const uint8_t> data, int side) {
    auto bytes = CFDataCreateWithBytesNoCopy(nullptr, data.data(), data.size(), kCFAllocatorNull);
    auto source = CGImageSourceCreateWithData(bytes, nullptr);
    CFRelease(bytes);
    if (!source)
        throw std::runtime_error("Invalid image source");
    auto image = CGImageSourceCreateImageAtIndex(source, 0, nullptr);
    CFRelease(source);
    if (!image)
        throw std::runtime_error("Cannot decode image");
    const size_t w = CGImageGetWidth(image), h = CGImageGetHeight(image);
    if (w > 8192 || h > 8192 || !w || !h || side > 4096 || side < 0) {
        CGImageRelease(image);
        throw std::runtime_error("Invalid image dimensions");
    }
    Picture picture{side ? side : int(w), side ? side : int(h), {}};
    picture.rgba.resize(size_t(picture.width) * picture.height * 4);
    auto rgb = CGColorSpaceCreateDeviceRGB();
    auto context = CGBitmapContextCreate(picture.rgba.data(), picture.width, picture.height, 8,
                                         picture.width * 4, rgb, info);
    CGColorSpaceRelease(rgb);
    if (!context) {
        CGImageRelease(image);
        throw std::runtime_error("No image context");
    }
    CGContextSetInterpolationQuality(context, side ? kCGInterpolationHigh : kCGInterpolationNone);
    CGContextDrawImage(context, CGRectMake(0, 0, picture.width, picture.height), image);
    CGContextRelease(context);
    CGImageRelease(image);
    return picture;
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
    auto rgb = CGColorSpaceCreateDeviceRGB();
    auto data = CGDataProviderCreateWithData(nullptr, image.rgba.data(), image.rgba.size(), nullptr);
    auto cg = CGImageCreate(image.width, image.height, 8, 32, image.width * 4, rgb, info, data, nullptr,
                            false, kCGRenderingIntentDefault);
    CGImageDestinationAddImage(dest, cg, nullptr);
    const bool saved = CGImageDestinationFinalize(dest);
    CGImageRelease(cg);
    CGDataProviderRelease(data);
    CGColorSpaceRelease(rgb);
    CFRelease(dest);
    if (!saved)
        throw std::runtime_error("Cannot finish " + file.string());
}
} // namespace tokyo
