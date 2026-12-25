#pragma once
#include "Overlay.hpp"
#include <CoreGraphics/CoreGraphics.h>
#include <CoreText/CoreText.h>

namespace tokyo {
constexpr unsigned white = 0xf5f8fb, dim = 0xa5b5c7, ink = 0x081321, accent = 0x5bffe1, yellow = 0xffd051,
                   red = 0xff6858;
// Seal: the 判子's 明朝 (style.css .stamp: "Hiragino Mincho ProN" at weight 900, which its W6 draws).
// Hand: the 切符's handwritten entries (style.css .ticket-document .handwritten), in the Web's own fallback
// after Yomogi, Hiragino Kaku Gothic at weight 400 (W3). Why not Yomogi: the Web loads it from a CDN and
// the Mac bundles no font of its own.
// Heavy: the weight 900 a board's lettering asks for (pursuitScene.ts signTexture), which Hiragino's W9
// draws.
enum class Font { Normal, Strong, Number, Display, Mono, Seal, Hand, Heavy };
enum Align { Start, Middle, End };
// A picture as an image a Canvas draws (picture() below), holding its own copy of the pixels. Why a copy:
// the image outlives the Picture it was read into (Overlay keeps the 違反の記録's pictures).
inline std::shared_ptr<CGImage> imageOf(const Picture& picture) {
    if (!picture)
        return nullptr;
    auto data = CFDataCreate(nullptr, picture.rgba.data(), CFIndex(picture.rgba.size()));
    auto provider = CGDataProviderCreateWithCFData(data);
    CFRelease(data);
    auto rgb = CGColorSpaceCreateDeviceRGB();
    constexpr auto info = static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast) |
                          static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Big);
    auto* image =
        CGImageCreate(size_t(picture.width), size_t(picture.height), 8, 32, size_t(picture.width) * 4, rgb,
                      info, provider, nullptr, false, kCGRenderingIntentDefault);
    CGColorSpaceRelease(rgb);
    CGDataProviderRelease(provider);
    return image ? std::shared_ptr<CGImage>(image, CGImageRelease) : nullptr;
}
class Canvas {
    CGContextRef ctx = nullptr;
    static CTFontRef face(Font style, float size) {
        struct Fonts {
            std::map<std::pair<Font, float>, CTFontRef> cache;
            ~Fonts() {
                for (const auto& pair : cache)
                    CFRelease(pair.second);
            }
        };
        static thread_local Fonts fonts;
        const auto key = std::make_pair(style, size);
        if (auto it = fonts.cache.find(key); it != fonts.cache.end())
            return it->second;
        CFStringRef family = CFSTR("HiraginoSans-W4");
        switch (style) {
        case Font::Strong:
            family = CFSTR("HiraginoSans-W6");
            break;
        case Font::Number:
            family = CFSTR("DINAlternate-Bold");
            break;
        case Font::Display:
            family = CFSTR("AvenirNext-HeavyItalic");
            break;
        case Font::Mono:
            family = CFSTR("Menlo-Bold");
            break;
        case Font::Seal:
            family = CFSTR("HiraMinProN-W6");
            break;
        case Font::Hand:
            family = CFSTR("HiraginoSans-W3");
            break;
        case Font::Heavy:
            family = CFSTR("HiraginoSans-W9");
            break;
        default:
            break;
        }
        auto font = CTFontCreateWithName(family, size, nullptr);
        fonts.cache.emplace(key, font);
        return font;
    }
    // `value` set in one line, for the caller to release; null when there is nothing to set. `tracking`
    // is added after every character (CSS letter-spacing, in the units of `size`).
    static CTLineRef typeset(const string& value, float size, Font font, float tracking = 0) {
        if (value.empty())
            return nullptr;
        const auto string = CFStringCreateWithBytes(nullptr, reinterpret_cast<const UInt8*>(value.data()),
                                                    value.size(), kCFStringEncodingUTF8, false);
        if (!string)
            return nullptr;
        // The kern number only for a tracked line: every other line of the HUD (30 Hz) skips its allocation.
        const bool tracked = tracking != 0;
        const CGFloat spacing = tracking;
        auto kern = tracked ? CFNumberCreate(nullptr, kCFNumberCGFloatType, &spacing) : nullptr;
        const void* keys[] = {kCTFontAttributeName, kCTForegroundColorFromContextAttributeName,
                              kCTKernAttributeName};
        const void* values[] = {face(font, size), kCFBooleanTrue, kern};
        const CFIndex count = tracked ? 3 : 2;
        auto style = CFDictionaryCreate(nullptr, keys, values, count, &kCFTypeDictionaryKeyCallBacks,
                                        &kCFTypeDictionaryValueCallBacks);
        if (kern)
            CFRelease(kern);
        auto content = CFAttributedStringCreate(nullptr, string, style);
        auto line = CTLineCreateWithAttributedString(content);
        CFRelease(content);
        CFRelease(style);
        CFRelease(string);
        return line;
    }
    static CGRect bounds(Rect r) { return CGRectMake(r.x, r.y, r.w, r.h); }
    static CGPathRef path(Rect r, float radius) {
        const float round = clamp(radius, 0.f, std::min(r.w, r.h) * .5f);
        return CGPathCreateWithRoundedRect(bounds(r), round, round, nullptr);
    }
    void fill(unsigned c, float a) {
        CGContextSetRGBFillColor(ctx, ((c >> 16) & 255) / 255., ((c >> 8) & 255) / 255., (c & 255) / 255., a);
    }
    void stroke(unsigned c, float a, float width) {
        CGContextSetRGBStrokeColor(ctx, ((c >> 16) & 255) / 255., ((c >> 8) & 255) / 255., (c & 255) / 255.,
                                   a);
        CGContextSetLineWidth(ctx, width);
    }

  public:
    Canvas(int width, int height, float factor, uint8_t* pixels, size_t pitch) {
        auto rgb = CGColorSpaceCreateDeviceRGB();
        constexpr auto info = static_cast<CGBitmapInfo>(kCGImageAlphaPremultipliedLast) |
                              static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Big);
        ctx = CGBitmapContextCreate(pixels, width, height, 8, pitch, rgb, info);
        CGColorSpaceRelease(rgb);
        if (!ctx)
            throw std::runtime_error("HUD bitmap");
        CGContextClearRect(ctx, CGRectMake(0, 0, width, height));
        CGContextTranslateCTM(ctx, 0, height);
        CGContextScaleCTM(ctx, factor, -factor);
        CGContextSetLineCap(ctx, kCGLineCapRound);
        CGContextSetLineJoin(ctx, kCGLineJoinRound);
        CGContextSetTextMatrix(ctx, CGAffineTransformIdentity);
    }
    Canvas(const Canvas&) = delete;
    Canvas& operator=(const Canvas&) = delete;
    ~Canvas() {
        if (ctx)
            CGContextRelease(ctx);
    }
    void scale(float sx, float sy) { CGContextScaleCTM(ctx, sx, sy); }
    void save() { CGContextSaveGState(ctx); }
    void restore() { CGContextRestoreGState(ctx); }
    void clip(Rect r, float radius = 0) {
        auto shape = path(r, radius);
        CGContextAddPath(ctx, shape);
        CGContextClip(ctx);
        CGPathRelease(shape);
    }
    void rect(Rect r, unsigned c, float opacity = 1, float radius = 0) {
        if (r.w <= 0 || r.h <= 0)
            return;
        fill(c, opacity);
        if (!radius) {
            CGContextFillRect(ctx, bounds(r));
            return;
        }
        auto shape = path(r, radius);
        CGContextAddPath(ctx, shape);
        CGContextFillPath(ctx);
        CGPathRelease(shape);
    }
    void border(Rect r, unsigned c, float opacity = 1, float width = 1, float radius = 0) {
        auto shape = path(r, radius);
        CGContextAddPath(ctx, shape);
        stroke(c, opacity, width);
        CGContextStrokePath(ctx);
        CGPathRelease(shape);
    }
    void circle(float x, float y, float r, unsigned c, float opacity = 1) {
        fill(c, opacity);
        CGContextFillEllipseInRect(ctx, CGRectMake(x - r, y - r, r * 2, r * 2));
    }
    // An upright ellipse round (x, y) with radii rx, ry (a canvas ellipse() without rotation).
    void ellipse(float x, float y, float rx, float ry, unsigned c, float opacity = 1) {
        fill(c, opacity);
        CGContextFillEllipseInRect(ctx, CGRectMake(x - rx, y - ry, rx * 2, ry * 2));
    }
    // What is drawn after it stays inside the polygon (a canvas clip() of a path), until restore().
    void clipPolygon(std::span<const Point> points) {
        if (points.empty())
            return;
        CGContextBeginPath(ctx);
        CGContextMoveToPoint(ctx, points[0].x, points[0].z);
        for (size_t i = 1; i < points.size(); i++)
            CGContextAddLineToPoint(ctx, points[i].x, points[i].z);
        CGContextClosePath(ctx);
        CGContextClip(ctx);
    }
    // The clip filled with a linear gradient from (c0, a0) at `from` to (c1, a1) at `to` (a canvas
    // createLinearGradient with two stops, filled over the clip). Why apart from shade(): that one fades a
    // single colour, the story's skies run from one colour to another.
    void gradient(Point from, Point to, unsigned c0, float a0, unsigned c1, float a1) {
        const auto channel = [](unsigned c, int shift) { return CGFloat((c >> shift) & 255) / 255.; };
        const CGFloat values[] = {channel(c0, 16), channel(c0, 8), channel(c0, 0), a0,
                                  channel(c1, 16), channel(c1, 8), channel(c1, 0), a1};
        const CGFloat positions[] = {0, 1};
        auto space = CGColorSpaceCreateDeviceRGB();
        auto shading = CGGradientCreateWithColorComponents(space, values, positions, 2);
        CGContextDrawLinearGradient(ctx, shading, CGPointMake(from.x, from.z), CGPointMake(to.x, to.z),
                                    kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation);
        CGGradientRelease(shading);
        CGColorSpaceRelease(space);
    }
    // Inside save()/restore(): a canvas's butt caps (the HUD rounds its line ends).
    void buttCaps() { CGContextSetLineCap(ctx, kCGLineCapButt); }
    void arc(float x, float y, float r, float start, float end, unsigned c, float width, float opacity = 1) {
        if (end <= start)
            return;
        stroke(c, opacity, width);
        CGContextBeginPath(ctx);
        CGContextAddArc(ctx, x, y, r, start, end, false);
        CGContextStrokePath(ctx);
    }
    void polygon(std::span<const Point> points, unsigned c, float opacity = 1) {
        if (points.empty())
            return;
        fill(c, opacity);
        CGContextBeginPath(ctx);
        CGContextMoveToPoint(ctx, points[0].x, points[0].z);
        for (size_t i = 1; i < points.size(); i++)
            CGContextAddLineToPoint(ctx, points[i].x, points[i].z);
        CGContextClosePath(ctx);
        CGContextFillPath(ctx);
    }
    void line(Point a, Point b, unsigned c, float width = 1, float opacity = 1) {
        stroke(c, opacity, width);
        CGContextBeginPath(ctx);
        CGContextMoveToPoint(ctx, a.x, a.z);
        CGContextAddLineToPoint(ctx, b.x, b.z);
        CGContextStrokePath(ctx);
    }
    void lines(const vector<std::pair<Point, Point>>& segments, unsigned c, float width, float opacity = 1) {
        if (segments.empty())
            return;
        stroke(c, opacity, width);
        CGContextBeginPath(ctx);
        for (auto [a, b] : segments) {
            CGContextMoveToPoint(ctx, a.x, a.z);
            CGContextAddLineToPoint(ctx, b.x, b.z);
        }
        CGContextStrokePath(ctx);
    }
    void translate(float x, float y) { CGContextTranslateCTM(ctx, x, y); }
    // Clockwise on the screen (the CTM is y down), as CSS rotate().
    void rotate(float radians) { CGContextRotateCTM(ctx, radians); }
    // Inside save()/restore(): the HUD rounds its joins, a canvas mitres them.
    void roundJoins(bool round) { CGContextSetLineJoin(ctx, round ? kCGLineJoinRound : kCGLineJoinMiter); }
    // The part `from` (image px) of an image drawn into `to`. The CTM is flipped (y down), and
    // CGContextDrawImage draws upright only for y up, so it is flipped back locally. Why clip rather
    // than CGImageCreateWithImageInRect: no image object per coarser tile's part on every frame.
    void image(CGImageRef picture, Rect from, Rect to) {
        if (!picture || from.w <= 0 || from.h <= 0)
            return;
        const float sx = to.w / from.w, sy = to.h / from.h;
        const float width = float(CGImageGetWidth(picture)) * sx,
                    height = float(CGImageGetHeight(picture)) * sy;
        save();
        CGContextClipToRect(ctx, bounds(to));
        CGContextSetInterpolationQuality(ctx, kCGInterpolationLow);
        CGContextTranslateCTM(ctx, to.x - from.x * sx, to.y - from.y * sy + height);
        CGContextScaleCTM(ctx, 1, -1);
        CGContextDrawImage(ctx, CGRectMake(0, 0, width, height), picture);
        restore();
    }
    // A whole picture into `to`, faded as one by `opacity`, smoothly resampled: it is turned and scaled
    // under the CTM (the 判子), where the low quality of image() would show its steps.
    void picture(CGImageRef image, Rect to, float opacity) {
        if (!image || to.w <= 0 || to.h <= 0)
            return;
        save();
        CGContextSetAlpha(ctx, opacity);
        CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
        CGContextTranslateCTM(ctx, to.x, to.y + to.h);
        CGContextScaleCTM(ctx, 1, -1);
        CGContextDrawImage(ctx, CGRectMake(0, 0, to.w, to.h), image);
        restore();
    }
    void fillPath(CGPathRef shape, unsigned c, float opacity = 1, bool evenOdd = false) {
        fill(c, opacity);
        CGContextAddPath(ctx, shape);
        if (evenOdd)
            CGContextEOFillPath(ctx);
        else
            CGContextFillPath(ctx);
    }
    void strokePath(CGPathRef shape, unsigned c, float width, float opacity = 1) {
        stroke(c, opacity, width);
        CGContextAddPath(ctx, shape);
        CGContextStrokePath(ctx);
    }
    // One joined line through the points (a route), not separate segments with a cap at each joint.
    void polyline(std::span<const Point> points, unsigned c, float width, float opacity = 1) {
        if (points.size() < 2)
            return;
        stroke(c, opacity, width);
        CGContextBeginPath(ctx);
        CGContextMoveToPoint(ctx, points[0].x, points[0].z);
        for (size_t i = 1; i < points.size(); i++)
            CGContextAddLineToPoint(ctx, points[i].x, points[i].z);
        CGContextStrokePath(ctx);
    }
    void shade(Point from, Point to, unsigned c, float alpha, float end = 0) {
        const CGFloat r = ((c >> 16) & 255) / 255., g = ((c >> 8) & 255) / 255., b = (c & 255) / 255.;
        const CGFloat values[] = {r, g, b, alpha, r, g, b, end};
        const CGFloat positions[] = {0, 1};
        auto space = CGColorSpaceCreateDeviceRGB();
        auto gradient = CGGradientCreateWithColorComponents(space, values, positions, 2);
        CGContextDrawLinearGradient(ctx, gradient, CGPointMake(from.x, from.z), CGPointMake(to.x, to.z),
                                    kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation);
        CGGradientRelease(gradient);
        CGColorSpaceRelease(space);
    }
    // A colour stop of radial(): where along the radius (0 the centre, 1 the edge) and its display RGBA,
    // each 0..1.
    struct Stop {
        float at, r, g, b, a;
    };
    // A radial gradient round `center` out to `radius` through `stops`, past the last stop its colour
    // (CSS radial-gradient, CGContextDrawRadialGradient), the whole at `opacity`. `additive` adds it to what
    // is under it (kCGBlendModePlusLighter: a light's sprite, orbis.ts's One + One blend) instead of laying
    // it over. Why CG's own interpolation between the stops (unpremultiplied): a caller after CSS's
    // premultiplied one gives a transparent stop the colour of its neighbour, which is the same for a stop at
    // alpha 0.
    void radial(Point center, float radius, std::span<const Stop> stops, float opacity = 1,
                bool additive = false) {
        const bool isEmpty = stops.empty() || radius <= 0 || opacity <= 0;
        if (isEmpty)
            return;
        vector<CGFloat> values, positions;
        for (const auto& stop : stops) {
            values.insert(values.end(), {stop.r, stop.g, stop.b, stop.a * opacity});
            positions.push_back(stop.at);
        }
        auto space = CGColorSpaceCreateDeviceRGB();
        auto gradient =
            CGGradientCreateWithColorComponents(space, values.data(), positions.data(), positions.size());
        CGContextSaveGState(ctx);
        if (additive)
            CGContextSetBlendMode(ctx, kCGBlendModePlusLighter);
        const auto at = CGPointMake(center.x, center.z);
        // Past the edge only when the last stop shows: CG fills the whole clip there, 16 ms of a 1080p HUD
        // for nothing when it is clear (a glow 80 px across took that long).
        const bool extends = stops.back().a > 0;
        CGContextDrawRadialGradient(ctx, gradient, at, 0, at, radius,
                                    extends ? kCGGradientDrawsAfterEndLocation : 0);
        CGContextRestoreGState(ctx);
        CGGradientRelease(gradient);
        CGColorSpaceRelease(space);
    }
    // A round light from `c` at the centre to nothing at `radius`.
    void glow(Point center, float radius, unsigned c, float alpha) {
        const CGFloat r = ((c >> 16) & 255) / 255., g = ((c >> 8) & 255) / 255., b = (c & 255) / 255.;
        const CGFloat values[] = {r, g, b, alpha, r, g, b, 0};
        const CGFloat positions[] = {0, 1};
        auto space = CGColorSpaceCreateDeviceRGB();
        auto gradient = CGGradientCreateWithColorComponents(space, values, positions, 2);
        const auto at = CGPointMake(center.x, center.z);
        CGContextDrawRadialGradient(ctx, gradient, at, 0, at, radius, 0);
        CGGradientRelease(gradient);
        CGColorSpaceRelease(space);
    }
    // What is drawn until endLayer() fades as one picture. Why not each shape's own opacity: shapes
    // over one another would show through.
    void beginLayer(float opacity) {
        save();
        CGContextSetAlpha(ctx, opacity);
        CGContextBeginTransparencyLayer(ctx, nullptr);
    }
    void endLayer() {
        CGContextEndTransparencyLayer(ctx);
        restore();
    }
    // Inside a layer: what it holds so far fades from whole within `full` of `radius` around `center` to
    // `edge` at `radius` and beyond (a CSS mask-image radial-gradient). Why a mask in the layer and not
    // the shapes' own opacity: the ink's unevenness runs across the frame and the words alike.
    void mask(Point center, float radius, float full, float edge) {
        const CGFloat values[] = {0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, edge};
        const CGFloat positions[] = {0, clamp(full, 0.f, 1.f), 1};
        auto space = CGColorSpaceCreateDeviceRGB();
        auto gradient = CGGradientCreateWithColorComponents(space, values, positions, 3);
        save();
        CGContextSetBlendMode(ctx, kCGBlendModeDestinationIn);
        const auto at = CGPointMake(center.x, center.z);
        CGContextDrawRadialGradient(ctx, gradient, at, 0, at, radius, kCGGradientDrawsAfterEndLocation);
        restore();
        CGGradientRelease(gradient);
        CGColorSpaceRelease(space);
    }
    // The PostScript name of the face a style resolves to. CTFontCreateWithName gives a substitute when
    // the name is not installed rather than failing, so this tells whether the intended face is drawn.
    static string fontName(Font style) {
        const auto name = CTFontCopyPostScriptName(face(style, 12));
        if (!name)
            return {};
        char buffer[256] = {};
        const bool copied = CFStringGetCString(name, buffer, sizeof buffer, kCFStringEncodingUTF8);
        CFRelease(name);
        return copied ? string(buffer) : string{};
    }
    // What has been drawn, as an image for the caller to release.
    CGImageRef snapshot() const { return CGBitmapContextCreateImage(ctx); }
    // A face's vertical metrics at `size`: what CSS lays a line out with (line-height: normal is their
    // sum, and a line's half-leading is split above the ascent and below the descent).
    struct LineMetrics {
        float ascent = 0, descent = 0, leading = 0;
    };
    static LineMetrics lineMetrics(Font font, float size) {
        const auto f = face(font, size);
        return {float(CTFontGetAscent(f)), float(CTFontGetDescent(f)), float(CTFontGetLeading(f))};
    }
    // How wide `value` is drawn at `size`.
    static float textWidth(const string& value, float size, Font font, float tracking = 0) {
        const auto line = typeset(value, size, font, tracking);
        if (!line)
            return 0;
        const auto width = CTLineGetTypographicBounds(line, nullptr, nullptr, nullptr);
        CFRelease(line);
        return float(width);
    }
    // `value` broken into lines no wider than `width` (CoreText's line breaking, which keeps a Japanese
    // sentence's 禁則). Apart from paragraph so a page can be laid out by its lines before it is drawn.
    static vector<string> breakLines(const string& value, float width, float size, Font font = Font::Normal) {
        vector<string> lines;
        if (value.empty() || width <= 0)
            return lines;
        const auto string = CFStringCreateWithBytes(nullptr, reinterpret_cast<const UInt8*>(value.data()),
                                                    value.size(), kCFStringEncodingUTF8, false);
        if (!string)
            return lines;
        const void* keys[] = {kCTFontAttributeName};
        const void* values[] = {face(font, size)};
        auto style = CFDictionaryCreate(nullptr, keys, values, 1, &kCFTypeDictionaryKeyCallBacks,
                                        &kCFTypeDictionaryValueCallBacks);
        auto content = CFAttributedStringCreate(nullptr, string, style);
        auto setter = CTTypesetterCreateWithAttributedString(content);
        const CFIndex length = CFStringGetLength(string);
        for (CFIndex from = 0; from < length;) {
            const CFIndex count = std::max<CFIndex>(1, CTTypesetterSuggestLineBreak(setter, from, width));
            const auto piece = CFStringCreateWithSubstring(nullptr, string, CFRangeMake(from, count));
            lines.push_back(utf8(piece));
            CFRelease(piece);
            from += count;
        }
        CFRelease(setter);
        CFRelease(content);
        CFRelease(style);
        CFRelease(string);
        return lines;
    }
    // `value` in breakLines' lines, the first baseline at y and the next every `lineHeight`; returns how far
    // below y the last baseline lies. Why lines through text() rather than a CTFrame: the canvas is flipped,
    // and a frame would set its lines bottom up from a path in the unflipped space.
    float paragraph(const string& value, float x, float y, float width, float size, float lineHeight,
                    unsigned c = white, Font font = Font::Normal) {
        const auto lines = breakLines(value, width, size, font);
        for (size_t i = 0; i < lines.size(); ++i)
            text(lines[i], x, y + float(i) * lineHeight, size, c, font);
        return lines.empty() ? 0.f : float(lines.size() - 1) * lineHeight;
    }
    // A CFString as UTF-8.
    static std::string utf8(CFStringRef value) {
        const CFIndex length = CFStringGetLength(value);
        const CFIndex most = CFStringGetMaximumSizeForEncoding(length, kCFStringEncodingUTF8) + 1;
        std::string out(size_t(most), '\0');
        if (!CFStringGetCString(value, out.data(), most, kCFStringEncodingUTF8))
            return {};
        out.resize(std::strlen(out.c_str()));
        return out;
    }
    void text(const string& value, float x, float y, float size, unsigned c = white, Font font = Font::Normal,
              Align align = Start, float maxWidth = 0, float opacity = 1, float tracking = 0) {
        const auto line = typeset(value, size, font, tracking);
        if (!line)
            return;
        const auto width = CTLineGetTypographicBounds(line, nullptr, nullptr, nullptr);
        const float scale = (maxWidth > 0 && width > maxWidth) ? float(maxWidth / width) : 1.f;
        const float dx = float(width * scale) * (align == Middle ? .5f : align == End ? 1.f : 0.f);
        save();
        fill(c, opacity);
        CGContextTranslateCTM(ctx, x - dx, y);
        CGContextScaleCTM(ctx, scale, -1);
        CGContextSetTextPosition(ctx, 0, 0);
        CTLineDraw(line, ctx);
        restore();
        CFRelease(line);
    }
    // The outlines of `value`'s glyphs stroked `width` wide (a canvas strokeText), from x along the baseline.
    void outline(const string& value, float x, float y, float size, unsigned c, float width, Font font,
                 float opacity = 1) {
        const auto line = typeset(value, size, font);
        if (!line)
            return;
        save();
        stroke(c, opacity, width);
        CGContextSetTextDrawingMode(ctx, kCGTextStroke);
        CGContextTranslateCTM(ctx, x, y);
        CGContextScaleCTM(ctx, 1, -1);
        CGContextSetTextPosition(ctx, 0, 0);
        CTLineDraw(line, ctx);
        restore();
        CFRelease(line);
    }
};
} // namespace tokyo
