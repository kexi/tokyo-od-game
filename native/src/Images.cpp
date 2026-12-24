#include "Core.hpp"
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>
#include <algorithm>
#include <fstream>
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

Picture tileMosaic(std::span<const Bytes> tiles, int n, int side, std::array<uint8_t, 3> backing,
                   int& holes) {
    holes = 0;
    const bool sized = n > 0 && side > 0 && n * side <= 8192 && tiles.size() == size_t(n) * size_t(n);
    if (!sized)
        throw std::runtime_error("Invalid tile mosaic");
    const int across = n * side;
    Picture picture{across, across, Bytes(size_t(across) * size_t(across) * 4)};
    auto rgb = CGColorSpaceCreateDeviceRGB();
    auto context = CGBitmapContextCreate(picture.rgba.data(), size_t(across), size_t(across), 8,
                                         size_t(across) * 4, rgb, info);
    CGColorSpaceRelease(rgb);
    if (!context)
        throw std::runtime_error("No image context");
    CGContextSetRGBFillColor(context, backing[0] / 255., backing[1] / 255., backing[2] / 255., 1);
    CGContextFillRect(context, CGRectMake(0, 0, across, across));
    CGContextSetInterpolationQuality(context, kCGInterpolationNone);
    for (size_t k = 0; k < tiles.size(); ++k) {
        const auto& bytes = tiles[k];
        Image image;
        if (!bytes.empty()) {
            auto data =
                CFDataCreateWithBytesNoCopy(nullptr, bytes.data(), CFIndex(bytes.size()), kCFAllocatorNull);
            auto source = CGImageSourceCreateWithData(data, nullptr);
            CFRelease(data);
            if (source) {
                image.reset(CGImageSourceCreateImageAtIndex(source, 0, nullptr));
                CFRelease(source);
            }
        }
        if (!image) {
            ++holes;
            continue;
        }
        // CoreGraphics counts rows from the bottom: the top row of tiles is the highest.
        const int i = int(k) % n, j = int(k) / n;
        CGContextDrawImage(context, CGRectMake(i * side, (n - 1 - j) * side, side, side), image.get());
    }
    CGContextRelease(context);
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
    const auto cg = wrap(image);
    CGImageDestinationAddImage(dest, cg.get(), nullptr);
    const bool saved = CGImageDestinationFinalize(dest);
    CFRelease(dest);
    if (!saved)
        throw std::runtime_error("Cannot finish " + file.string());
}
Picture scaledImage(const Picture& image, int width, int height) {
    const bool sized = image && width > 0 && height > 0 && width <= 8192 && height <= 8192;
    if (!sized)
        throw std::runtime_error("Invalid image size");
    const auto whole = wrap(image);
    if (!whole)
        throw std::runtime_error("Cannot wrap image");
    return draw(whole.get(), width, height, kCGInterpolationHigh);
}
namespace {
Bytes jpegBytes(const Picture& image, float quality) {
    if (!image)
        throw std::runtime_error("Empty image");
    auto data = CFDataCreateMutable(nullptr, 0);
    auto dest = CGImageDestinationCreateWithData(data, CFSTR("public.jpeg"), 1, nullptr);
    if (!dest) {
        CFRelease(data);
        throw std::runtime_error("No JPEG encoder");
    }
    const auto cg = wrap(image);
    const double level = std::clamp(double(quality), 0., 1.);
    auto number = CFNumberCreate(nullptr, kCFNumberDoubleType, &level);
    const void* keys[] = {kCGImageDestinationLossyCompressionQuality};
    const void* values[] = {number};
    auto options = CFDictionaryCreate(nullptr, keys, values, 1, &kCFTypeDictionaryKeyCallBacks,
                                      &kCFTypeDictionaryValueCallBacks);
    CGImageDestinationAddImage(dest, cg.get(), options);
    const bool encoded = CGImageDestinationFinalize(dest);
    CFRelease(options);
    CFRelease(number);
    CFRelease(dest);
    Bytes bytes;
    if (encoded) {
        const auto* begin = CFDataGetBytePtr(data);
        bytes.assign(begin, begin + CFDataGetLength(data));
    }
    CFRelease(data);
    if (!encoded)
        throw std::runtime_error("Cannot encode JPEG");
    return bytes;
}
} // namespace
void writeJpeg(const fs::path& file, const Picture& image, float quality) {
    const auto bytes = jpegBytes(image, quality);
    if (!file.parent_path().empty())
        fs::create_directories(file.parent_path());
    // Through a temporary file, as the history: a crash mid-write leaves no half picture under the name.
    fs::path tmp = file;
    tmp += ".tmp";
    {
        std::ofstream out(tmp, std::ios::binary);
        out.write(reinterpret_cast<const char*>(bytes.data()), std::streamsize(bytes.size()));
        if (!out)
            throw std::runtime_error("Cannot write " + file.string());
    }
    fs::rename(tmp, file);
}
} // namespace tokyo
