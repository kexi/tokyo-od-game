#pragma once
#include "Core.hpp"
#include <string_view>

namespace tokyo {
// A 判子 on the screen (stamp.ts Stamps.stamp): the large word, the small line under it (empty for a
// violation, whose own name is the large word), when it was stamped (Game::menuTime) and its number
// in the drive, which places it (stampPlace).
struct Stamp {
    string main, sub;
    float born = 0;
    int index = 0;
    bool severe = false;
};
// stamp.ts shortLabel: 「信号無視（赤色等）」→「信号無視」, the bracketed qualifiers dropped.
string shortLabel(std::string_view label);
// A whole number with thousands separators, as toLocaleString writes it in Japanese (12,000).
string grouped(int value);
// Where the n-th seal lands: its offset from the centre (CSS px) and its angle (°).
struct StampPlace {
    float dx = 0, dy = 0, angleDeg = 0;
};
StampPlace stampPlace(int n);
// When a seal lands (the slam's 35 %), starts to fade and is gone (s after stamping).
float stampLand();
float stampFade(bool severe);
float stampGone(bool severe);
// How a seal `age` s old is drawn: the slam's scale and the opacity through the slam and the fade.
// `still` (macOS's 視差効果を減らす, the Web's prefers-reduced-motion) skips the slam.
struct StampPose {
    float scale = 1, opacity = 1;
};
StampPose stampPose(float age, bool severe, bool still = false);
// The view's offset (CSS px) `sinceLand` s after a seal landed: the stamp-shake keyframes, none outside.
Point stampShake(float sinceLand);
// One sample of the thud `t` s after the seal landed, at the Web's gains (full scale 1); `noise` is a
// sample of white noise in [-1, 1]. Silent from the oscillator's stop on.
float stampThud(float t, bool severe, float noise);
// The view's offset now (CSS px): the shake of the seal that landed last, as the Web restarts its
// stamp-shake on each landing; none while `still`.
Point stampViewShake(const vector<Stamp>& stamps, float now, bool still);
// The PostScript name of the face the seal is drawn in (Canvas::fontName(Font::Seal)), and of the face
// CoreText resolves `requested` to.
string sealFontName();
string resolvedFontName(const string& requested);
class Canvas;
// A seal `age` s old on a HUD of w × h logical units (CSS px), at its place around the centre; whether
// anything was drawn (not before it shows, nor after it is gone).
bool paintStamp(Canvas& paint, const Stamp& stamp, float age, float w, float h, bool still);
// The 0–1 progress of a CSS cubic-bezier(x1, y1, x2, y2) timing function at the time share `x`.
float cubicBezier(float x, float x1, float y1, float x2, float y2);
} // namespace tokyo
