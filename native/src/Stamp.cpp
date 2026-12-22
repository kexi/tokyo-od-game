#include "Stamp.hpp"
#include "StampArt.hpp"
#include "StampRules.hpp"
#include <cctype>

namespace tokyo {
namespace sr = stampRules;
namespace {
constexpr std::string_view openBracket = "（", closeBracket = "）", wideSpace = "　";
// The space JavaScript's trim drops at either end: ASCII white space and the ideographic space.
string trimmed(std::string_view text) {
    const auto space = [](char c) { return std::isspace(static_cast<unsigned char>(c)) != 0; };
    for (;;) {
        if (!text.empty() && space(text.front()))
            text.remove_prefix(1);
        else if (text.starts_with(wideSpace))
            text.remove_prefix(wideSpace.size());
        else
            break;
    }
    for (;;) {
        if (!text.empty() && space(text.back()))
            text.remove_suffix(1);
        else if (text.ends_with(wideSpace))
            text.remove_suffix(wideSpace.size());
        else
            break;
    }
    return string(text);
}
} // namespace
string shortLabel(std::string_view label) {
    string out;
    // Like /（.*?）/g: each opening bracket to the first closing one after it; an unclosed one stays.
    while (!label.empty()) {
        const auto open = label.find(openBracket);
        const auto close = open == std::string_view::npos ? open : label.find(closeBracket, open);
        const bool unclosed = close == std::string_view::npos;
        if (unclosed) {
            out += label;
            break;
        }
        out += label.substr(0, open);
        label.remove_prefix(close + closeBracket.size());
    }
    return trimmed(out);
}
string grouped(int value) {
    const bool negative = value < 0;
    const string digits = std::to_string(negative ? -int64_t(value) : int64_t(value));
    string out;
    for (size_t i = 0; i < digits.size(); ++i) {
        const bool separator = i > 0 && (digits.size() - i) % 3 == 0;
        if (separator)
            out += ',';
        out += digits[i];
    }
    return negative ? "-" + out : out;
}
StampPlace stampPlace(int n) {
    const auto step = [n](float by, float span) { return std::fmod(float(n) * by, span); };
    return {step(sr::dxStep, sr::dxSpan) - sr::dxSpan / 2, step(sr::dyStep, sr::dySpan) - sr::dySpan / 2,
            sr::angleFrom + step(sr::angleStep, sr::angleSpan)};
}
float stampLand() {
    return sr::landMs / 1000;
}
float stampFade(bool severe) {
    return (severe ? sr::fadeSevereMs : sr::fadeMs) / 1000;
}
float stampGone(bool severe) {
    return (severe ? sr::goneSevereMs : sr::goneMs) / 1000;
}
float cubicBezier(float x, float x1, float y1, float x2, float y2) {
    const auto curve = [](float t, float a, float b) {
        const float u = 1 - t;
        return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
    };
    x = clamp(x, 0.f, 1.f);
    // x(t) rises monotonically for x1, x2 in [0, 1] (CSS requires it), so halving finds t. Why not
    // Newton's steps as browsers take: 24 halvings already give t to 1e-7, and this runs a few times a
    // frame.
    float lo = 0, hi = 1;
    for (int i = 0; i < 24; ++i) {
        const float t = (lo + hi) / 2;
        const bool before = curve(t, x1, x2) < x;
        if (before)
            lo = t;
        else
            hi = t;
    }
    return curve((lo + hi) / 2, y1, y2);
}
StampPose stampPose(float age, bool severe, bool still) {
    const float fade = stampFade(severe), gone = stampGone(severe);
    const bool removed = age >= gone;
    if (removed)
        return {1, 0};
    StampPose pose;
    if (!still) {
        // CSS applies the animation's timing function to each keyframe interval, not to the whole run.
        const float share = clamp(age / sr::slamS, 0.f, 1.f), land = sr::slamLandPercent / 100;
        const auto timing = [](float x) {
            return cubicBezier(x, sr::slamX1, sr::slamY1, sr::slamX2, sr::slamY2);
        };
        const bool falling = share < land;
        if (falling) {
            const float k = timing(share / land);
            pose = {mix(sr::slamFromScale, sr::slamLandScale, k),
                    mix(sr::slamFromOpacity, sr::slamLandOpacity, k)};
        } else {
            const float k = timing((share - land) / (1 - land));
            pose = {mix(sr::slamLandScale, sr::slamRestScale, k),
                    mix(sr::slamLandOpacity, sr::slamRestOpacity, k)};
        }
        pose.opacity = clamp(pose.opacity, 0.f, 1.f);
    }
    const bool fading = age > fade;
    if (fading) {
        // The transition's `ease`, CSS's cubic-bezier(0.25, 0.1, 0.25, 1).
        const float k = cubicBezier((age - fade) / sr::fadeS, .25f, .1f, .25f, 1);
        pose.opacity *= 1 - k;
    }
    return pose;
}
Point stampShake(float sinceLand) {
    const bool shaking = sinceLand >= 0 && sinceLand < sr::shakeS;
    if (!shaking)
        return {};
    const std::array<Point, 5> frames{Point{0, 0}, Point{sr::shake1X, sr::shake1Y},
                                      Point{sr::shake2X, sr::shake2Y}, Point{sr::shake3X, sr::shake3Y},
                                      Point{0, 0}};
    const float at = sinceLand / sr::shakeS * 4;
    const int i = std::min(int(at), 3);
    const float k = at - float(i);
    return frames[i] + (frames[i + 1] - frames[i]) * k;
}
float stampThud(float t, bool severe, float noise) {
    const bool sounding = t >= 0 && t < sr::stopS;
    if (!sounding)
        return 0;
    // exponentialRampToValueAtTime: v0 (v1 / v0)^(t / T). The phase is the frequency's integral.
    const float from = severe ? sr::startHzSevere : sr::startHz, to = sr::endHz;
    const float sweep = sr::sweepS, ratio = to / from;
    const auto sweptPhase = [&](float s) {
        return 2 * pi * from * sweep * (std::pow(ratio, s / sweep) - 1) / std::log(ratio);
    };
    const float phase = t < sweep ? sweptPhase(t) : sweptPhase(sweep) + 2 * pi * to * (t - sweep);
    const float level = severe ? sr::gainSevere : sr::gain;
    const float gain =
        t < sr::decayS ? level * std::pow(sr::floorGain / level, t / sr::decayS) : sr::floorGain;
    const float body = std::sin(phase) * gain;
    const bool slapping = t < sr::noiseS;
    const float slap = slapping ? noise * std::pow(1 - t / sr::noiseS, sr::noisePower) * sr::noiseGain : 0.f;
    return body + slap;
}
Point stampViewShake(const vector<Stamp>& stamps, float now, bool still) {
    if (still)
        return {};
    const Stamp* last = nullptr;
    for (const auto& s : stamps) {
        const bool landed = now - s.born >= stampLand();
        if (landed && (!last || s.born >= last->born))
            last = &s;
    }
    return last ? stampShake(now - last->born - stampLand()) : Point{};
}
namespace {
// The page's font size, which the seal's em (padding, min-width) are of: the browser's default 16 px,
// as neither body nor #stamps sets one.
constexpr float pageEm = 16;
size_t characters(const string& text) {
    return size_t(std::count_if(text.begin(), text.end(), [](char c) { return (c & 0xc0) != 0x80; }));
}
// min(clamp(lo, vw, hi), calc(min(fitVw, fit) / (len * perChar + extra))) on a page `w` wide.
float wordSize(bool severe, size_t length, float w) {
    namespace r = stampRules;
    const float lo = severe ? r::severeWordMin : r::wordMin, vw = severe ? r::severeWordVw : r::wordVw,
                hi = severe ? r::severeWordMax : r::wordMax;
    const float fitVw = severe ? r::severeWordFitVw : r::wordFitVw,
                fit = severe ? r::severeWordFit : r::wordFit;
    const float per = severe ? r::severeWordPerChar : r::wordPerChar,
                extra = severe ? r::severeWordExtra : r::wordExtra;
    const float sized = clamp(w * vw / 100, lo, hi);
    const float fitted = std::min(w * fitVw / 100, fit) / (float(length) * per + extra);
    return std::min(sized, fitted);
}
} // namespace
StampPicture drawStampPicture(const Stamp& s, float w, float ratio) {
    const float word = wordSize(s.severe, characters(s.main), w);
    const float wordTracking = sr::wordTrackingEm * word;
    const float wordW = Canvas::textWidth(s.main, word, Font::Seal, wordTracking);
    const float wordH = word * sr::wordLine;
    const bool hasSub = !s.sub.empty();
    const float sub = clamp(w * sr::subVw / 100, sr::subMin, sr::subMax);
    const float subTracking = sr::subTrackingEm * sub;
    const float subW =
        hasSub ? std::min(Canvas::textWidth(s.sub, sub, Font::Seal, subTracking), sr::subMaxEm * sub) : 0;
    // .stamp-sub sets no line-height: normal, the face's own ascent, descent and leading.
    const auto subFace = Canvas::lineMetrics(Font::Seal, sub);
    const float subLine = subFace.ascent + subFace.descent + subFace.leading;
    const float subH = sr::subRule + sr::subPad + subLine;
    const float frame = s.severe ? sr::severeBorder : sr::border;
    const float outline = s.severe ? sr::severeOutline : sr::outline;
    const float offset = s.severe ? sr::severeOutlineOffset : sr::outlineOffset;
    // box-sizing: border-box (style.css *): min-width holds the padding and the border.
    const float boxW =
        std::max(sr::minWidthEm * pageEm, std::max(wordW, subW) + 2 * sr::padSideEm * pageEm + 2 * frame);
    const float boxH =
        wordH + (hasSub ? sr::gap + subH : 0) + (sr::padTopEm + sr::padBottomEm) * pageEm + 2 * frame;
    const Rect box{-boxW / 2, -boxH / 2, boxW, boxH};
    // The picture reaches past the outline by a unit, so its stroke is whole.
    const float edge = offset + outline + 1;
    StampPicture picture;
    picture.bounds = {box.x - edge, box.y - edge, box.w + 2 * edge, box.h + 2 * edge};
    const int pixelsW = std::max(1, int(std::ceil(picture.bounds.w * ratio)));
    const int pixelsH = std::max(1, int(std::ceil(picture.bounds.h * ratio)));
    Canvas paint(pixelsW, pixelsH, ratio, nullptr, 0);
    paint.translate(-picture.bounds.x, -picture.bounds.y);
    const unsigned paper = (unsigned(sr::paperR) << 16) | (unsigned(sr::paperG) << 8) | unsigned(sr::paperB);
    paint.rect(box, paper, sr::paperAlpha, sr::radius);
    // The border inside the box and the outline `offset` outside it, each stroked along its middle.
    const float in = frame / 2, out = offset + outline / 2;
    paint.border({box.x + in, box.y + in, box.w - frame, box.h - frame}, sr::colour, 1, frame,
                 std::max(0.f, sr::radius - in));
    paint.border({box.x - out, box.y - out, box.w + 2 * out, box.h + 2 * out}, sr::colour, 1, outline,
                 sr::radius + out);
    const float top = box.y + frame + sr::padTopEm * pageEm;
    // CSS splits a line's leading evenly above the ascent and below the descent.
    const auto wordFace = Canvas::lineMetrics(Font::Seal, word);
    const float wordBaseline = top + (wordH - wordFace.ascent - wordFace.descent) / 2 + wordFace.ascent;
    paint.text(s.main, 0, wordBaseline, word, sr::colour, Font::Seal, Middle, 0, 1, wordTracking);
    if (hasSub) {
        const float rule = top + wordH + sr::gap + sr::subRule / 2;
        paint.line({-subW / 2, rule}, {subW / 2, rule}, sr::colour, sr::subRule);
        const float line = rule + sr::subRule / 2 + sr::subPad;
        paint.text(s.sub, 0, line + subFace.leading / 2 + subFace.ascent, sub, sr::colour, Font::Seal, Middle,
                   sr::subMaxEm * sub, 1, subTracking);
    }
    // The ink's unevenness: mask-image's radial-gradient(circle at x% y%, …), whose circle reaches the
    // box's farthest corner. The picture holds the seal alone, so the mask needs no layer of its own.
    const Point ink{box.x + box.w * sr::inkAtX / 100, box.y + box.h * sr::inkAtY / 100};
    const float reach = std::hypot(std::max(ink.x - box.x, box.x + box.w - ink.x),
                                   std::max(ink.z - box.y, box.y + box.h - ink.z));
    paint.mask(ink, reach, sr::inkFull / 100, sr::inkEdge);
    picture.image = std::shared_ptr<CGImage>(paint.snapshot(), CGImageRelease);
    return picture;
}
bool paintStamp(Canvas& paint, const Stamp& s, const StampPicture& picture, float age, float w, float h,
                bool still) {
    const auto pose = stampPose(age, s.severe, still);
    const bool invisible = pose.opacity <= 0 || !picture.image;
    if (invisible)
        return false;
    const auto place = stampPlace(s.index);
    paint.save();
    paint.translate(w / 2 + place.dx, h / 2 + place.dy);
    paint.rotate(place.angleDeg * pi / 180);
    paint.scale(pose.scale, pose.scale);
    paint.picture(picture.image.get(), picture.bounds, pose.opacity);
    paint.restore();
    return true;
}
string sealFontName() {
    return Canvas::fontName(Font::Seal);
}
string resolvedFontName(const string& requested) {
    const auto name = CFStringCreateWithBytes(nullptr, reinterpret_cast<const UInt8*>(requested.data()),
                                              CFIndex(requested.size()), kCFStringEncodingUTF8, false);
    if (!name)
        return {};
    const auto font = CTFontCreateWithName(name, 12, nullptr);
    CFRelease(name);
    const auto resolved = CTFontCopyPostScriptName(font);
    CFRelease(font);
    char buffer[256] = {};
    const bool copied =
        resolved && CFStringGetCString(resolved, buffer, sizeof buffer, kCFStringEncodingUTF8);
    if (resolved)
        CFRelease(resolved);
    return copied ? string(buffer) : string{};
}
} // namespace tokyo
