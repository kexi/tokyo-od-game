// The story panels' pictures: src/game/storyArt.ts written again on the Mac's Canvas (CoreGraphics). Every
// shape, colour and size below is the Web's, in the function named beside it; the words come from i18n/ja.ts
// (PoliceTexts.hpp) and the channel from tvRules.ts (PursuitRules.hpp). Why not read the shapes at build
// time as the tables are: they are statements, not data, and a parser of them would be a second drawing
// language (knowledge/mac-police.md).
#include "StoryArt.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>

namespace tokyo::story {
namespace {
using pursuit::Art;
using pursuit::StoryWords;
namespace text = pursuit::text;
constexpr float W = artW, H = artH, tau = 2 * std::numbers::pi_v<float>;
// How many times a panel the patrol car's light and the station's lamp switch, and the camera's grain
// changes (storyArt.ts floor(p × n)).
constexpr int arrestedBlinks = 18, stationBlinks = 10, plateGrains = 20;

// The Web's Lehmer generator (`seed = (seed * 16807) % 2147483647`, the draw seed / 2147483647). In 64-bit
// integers: the product passes 2^31.
struct Lehmer {
    long long seed;
    float operator()() {
        seed = (seed * 16807) % 2147483647;
        return float(double(seed) / 2147483647.);
    }
};

// How many times a canvas loop `for (v = from; v < below; v += step)` runs, so it can count in integers (a
// float loop counter drifts; clang-analyzer's FloatLoopCounter).
int stepsOf(float from, float below, float step) {
    return std::max(0, int(std::ceil((below - from) / step)));
}

void sky(Canvas& c, unsigned top, unsigned bottom) {
    c.gradient({0, 0}, {0, H}, top, 1, bottom, 1);
}
// skyline: a row of dark buildings with a few lit windows, the same every time (seed 11).
void skyline(Canvas& c, float base, unsigned colour, unsigned lit, float litAlpha) {
    Lehmer r{11};
    for (float x = -20; x < W + 20;) {
        const float w = 60 + r() * 110;
        const float h = 120 + r() * 260;
        c.rect({x, base - h, w - 6, h}, colour);
        const float top = base - h + 14, left = x + 10;
        const int rows = stepsOf(top, base - 16, 22), columns = stepsOf(left, x + w - 18, 18);
        for (int row = 0; row < rows; ++row)
            for (int column = 0; column < columns; ++column)
                if (r() > .62f)
                    c.rect({left + float(column) * 18, top + float(row) * 22, 8, 10}, lit, litAlpha);
        x += w;
    }
}
// figure: a faceless standing figure; `cap` an officer's cap, `vest` the reflective vest.
void figure(Canvas& c, float x, float y, float s, unsigned body, bool cap = false, bool vest = false) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    c.rect({-34, -170, 68, 110}, body, 1, 18);
    c.rect({-28, -64, 24, 64}, body);
    c.rect({4, -64, 24, 64}, body);
    if (vest) {
        c.rect({-30, -160, 60, 70}, 0xbee65a, .85f);
        c.rect({-30, -128, 60, 6}, 0xffffff, .8f);
    }
    c.circle(0, -196, 24, 0xd8b593);
    if (cap) {
        c.ellipse(0, -214, 28, 11, 0x1d2740);
        c.rect({-24, -224, 48, 12}, 0x1d2740);
        c.ellipse(0, -219, 5, 4, 0xc9a54a);
    }
    c.restore();
}
// car: a side view of a saloon; `patrol` paints it black below and white above with a red light bar.
void car(Canvas& c, float x, float y, float s, unsigned colour, bool patrol, bool lightOn) {
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    c.rect({-220, -70, 440, 60}, patrol ? 0x111317 : colour, 1, 20);
    const std::array<Point, 4> body{{{-200, -70}, {-120, -130}, {90, -130}, {170, -70}}};
    c.polygon(body, patrol ? 0xf2f2f0 : colour);
    if (patrol)
        c.rect({-210, -84, 420, 18}, 0xf2f2f0);
    const std::array<Point, 4> glass{{{-180, -74}, {-114, -124}, {84, -124}, {150, -74}}};
    c.polygon(glass, 0x1a2433);
    for (const float wx : {-130.f, 130.f})
        c.circle(wx, -10, 36, 0x0b0b0b);
    if (patrol) {
        c.rect({-60, -146, 120, 16}, lightOn ? 0xff2b2b : 0x5a1010);
        if (lightOn) {
            const std::array<Canvas::Stop, 3> glow{{{0, 1, 40 / 255.f, 40 / 255.f, .55f},
                                                    {4 / 260.f, 1, 40 / 255.f, 40 / 255.f, .55f},
                                                    {1, 1, 40 / 255.f, 40 / 255.f, 0}}};
            c.radial({0, -138}, 260, glow);
        }
    }
    c.restore();
}
void road(Canvas& c, float top, unsigned colour) {
    c.rect({0, top, W, H - top}, colour);
    for (int i = 0; i < stepsOf(0, W, 120); ++i)
        c.rect({float(i) * 120, top + 70, 60, 6}, 0xffffff, .5f);
}
// label: 700 weight (the Mac's W6), fitted into `max` as fillText's maxWidth does.
void label(Canvas& c, const string& words, float x, float y, float size, unsigned colour, Align align = Start,
           float max = 0, float opacity = 1) {
    c.text(words, x, y, size, colour, Font::Strong, align, max, opacity);
}
// strokeRect with a canvas's mitred corners.
void frame(Canvas& c, Rect r, unsigned colour, float width) {
    c.save();
    c.roundJoins(false);
    c.buttCaps();
    c.border(r, colour, 1, width);
    c.restore();
}

void drawArrested(Canvas& c, float p) {
    sky(c, 0x0b1222, 0x1d2a44);
    skyline(c, 430, 0x0a1120, 0xffd68c, .5f);
    road(c, 430, 0x22262d);
    const bool flash = int(std::floor(p * arrestedBlinks)) % 2 == 0;
    car(c, 820, 640, 1, 0x2f4f7f, true, flash);
    car(c, 340, 650, 1.05f, 0x7a8794, false, false);
    figure(c, 560, 640, 1, 0x1f2c4c, true);
    figure(c, 640, 646, 1, 0x1f2c4c, true);
}

void drawPatrolSeat(Canvas& c, float p) {
    sky(c, 0x05080f, 0x101826);
    // The windscreen: the street ahead at night, through the glass.
    c.save();
    const std::array<Point, 4> screen{{{150, 120}, {1130, 120}, {1210, 430}, {70, 430}}};
    c.clipPolygon(screen);
    sky(c, 0x101a30, 0x2a3550);
    skyline(c, 380, 0x0c1426, 0xffdc96, .6f);
    c.rect({0, 380, W, 60}, 0x1c2028);
    c.restore();
    // Red light on the bonnet, pulsing.
    const float glow = .25f + .2f * std::sin(p * 30);
    c.rect({70, 400, 1140, 40}, 0xff2828, glow);
    // The front seats' backs and the officers' shoulders, from behind.
    for (const float x : {380.f, 900.f}) {
        c.rect({x - 170, 330, 340, 420}, 0x1a1d24, 1, 50);
        c.rect({x - 120, 250, 240, 140}, 0x24304e, 1, 40);
        c.ellipse(x, 220, 58, 22, 0x1d2740);
    }
    // A clipboard on the back seat.
    c.rect({560, 560, 170, 140}, 0x6b4f32);
    c.rect({575, 575, 140, 120}, 0xf4f1ea);
}

// drawDocument: a form on a desk, its title, the charges, a red rule or a seal.
void drawDocument(Canvas& c, const string& title, const vector<string>& lines, unsigned ink, bool seal) {
    sky(c, 0x3a3026, 0x2a221b);
    c.save();
    c.translate(W / 2, H / 2 + 10);
    c.rotate(-.04f);
    c.rect({-300, -300, 620, 620}, 0x000000, .35f);
    c.rect({-310, -310, 620, 620}, 0xf7f4ec);
    frame(c, {-290, -290, 580, 580}, ink, seal ? 3 : 10);
    label(c, title, 0, -220, 40, ink, Middle, 540);
    for (int i = 0; i < stepsOf(-160, 260, 44); ++i) {
        const float y = -160 + float(i) * 44;
        c.line({-260, y}, {260, y}, 0x3c3c3c, 2, .35f);
    }
    for (size_t i = 0; i < std::min<size_t>(lines.size(), 6); ++i)
        label(c, lines[i], -250, -130 + float(i) * 44, 24, 0x1a1a1a, Start, 500);
    if (seal)
        c.arc(200, 220, 50, 0, tau, 0xc8262c, 6);
    c.restore();
}

void drawCourt(Canvas& c) {
    sky(c, 0x8fa8c4, 0xd7dfe8);
    c.rect({200, 180, 880, 420}, 0xb9b4aa);
    c.rect({170, 150, 940, 50}, 0xa29d93);
    for (int i = 0; i < stepsOf(250, 1060, 110); ++i)
        c.rect({250 + float(i) * 110, 230, 40, 370}, 0x8d887f);
    for (int i = 0; i < 5; i++)
        c.rect({220.f - float(i) * 20, 600.f + float(i) * 22, 840.f + float(i) * 40, 22}, 0xcfcac0);
    c.rect({590, 470, 100, 130}, 0x3b3a37);
    label(c, text::story_art_court, W / 2, 135, 34, 0x2a2a2a, Middle);
}

void drawFine(Canvas& c) {
    sky(c, 0xd9dde3, 0xbfc5cd);
    c.rect({0, 430, W, 290}, 0x8a9099);
    c.rect({330, 150, 620, 280}, 0xe9ecf0);
    c.rect({330, 150, 620, 40}, 0x4b5563);
    label(c, text::story_art_counter, 640, 180, 24, 0xffffff, Middle);
    c.save();
    c.translate(640, 520);
    c.rotate(.05f);
    c.rect({-220, -110, 440, 220}, 0xfffdf6);
    frame(c, {-205, -95, 410, 190}, 0x2f6f3e, 4);
    label(c, text::story_art_fine, 0, -40, 34, 0x2f6f3e, Middle, 400);
    label(c, text::story_art_paid, 0, 30, 26, 0x333333, Middle, 400);
    c.restore();
}

void drawStation(Canvas& c, float p) {
    sky(c, 0x0b1222, 0x18243b);
    c.rect({260, 140, 760, 460}, 0x3a4152);
    for (int y = 180; y < 520; y += 60)
        for (int x = 300; x < 980; x += 80)
            if ((x + y) % 160 != 0)
                c.rect({float(x), float(y), 44, 32}, 0xffe2a0, .55f);
    c.rect({560, 470, 160, 130}, 0x20252f);
    // The red lamp over the entrance: a police station's sign everywhere in Japan, no emblem.
    const float on = int(std::floor(p * stationBlinks)) % 2 == 0 ? 1.f : .75f;
    const std::array<Canvas::Stop, 3> lamp{{{0, 1, 50 / 255.f, 50 / 255.f, .8f * on},
                                            {4 / 120.f, 1, 50 / 255.f, 50 / 255.f, .8f * on},
                                            {1, 1, 50 / 255.f, 50 / 255.f, 0}}};
    c.radial({640, 440}, 120, lamp);
    c.circle(640, 440, 16, 0xff3b3b);
    road(c, 600, 0x1c2028);
}

void drawInterview(Canvas& c) {
    sky(c, 0x5d6470, 0x4a505a);
    // Window with blinds.
    c.rect({860, 110, 300, 220}, 0xc9d6e2);
    for (int i = 0; i < stepsOf(120, 330, 18); ++i)
        c.rect({860, 120 + float(i) * 18, 300, 8}, 0x8b96a3);
    // Table and lamp.
    c.rect({300, 430, 680, 40}, 0x7a5f44);
    c.rect({330, 470, 30, 200}, 0x7a5f44);
    c.rect({920, 470, 30, 200}, 0x7a5f44);
    c.rect({620, 360, 10, 70}, 0x333333);
    const std::array<Point, 4> shade{{{580, 370}, {670, 370}, {645, 340}, {605, 340}}};
    c.polygon(shade, 0xe5d28a);
    c.rect({470, 405, 120, 24}, 0xf4f1ea);
    figure(c, 250, 600, 1.15f, 0x2a2f3a);
    figure(c, 1040, 600, 1.15f, 0x24304e);
}

void drawTransfer(Canvas& c) {
    sky(c, 0xf2c6a0, 0xa9b8cf);
    skyline(c, 470, 0x7b8394, 0xfff0c8, .4f);
    road(c, 470, 0x565b63);
    // A plain grey van leaving.
    c.rect({400, 420, 520, 170}, 0xc7cbd1, 1, 24);
    c.rect({820, 440, 80, 60}, 0x2b3442);
    for (const float x : {500.f, 820.f})
        c.circle(x, 595, 40, 0x0b0b0b);
    // The papers that go with the case.
    c.save();
    c.translate(220, 240);
    c.rotate(-.08f);
    c.rect({-90, -110, 180, 220}, 0xfbfaf5);
    label(c, text::story_art_transfer, 0, -60, 28, 0x333333, Middle, 170);
    c.restore();
}

void drawDetention(Canvas& c) {
    sky(c, 0x3d434d, 0x2a2f37);
    c.rect({140, 120, 1000, 480}, 0x59606b);
    for (const float x : {240.f, 560.f, 880.f})
        c.rect({x, 200, 160, 400}, 0x454b55);
    c.rect({1010, 150, 110, 110}, 0xe9ecf0);
    // A calendar of days.
    c.rect({1010, 150, 110, 26}, 0xc8262c);
    for (int i = 0; i < 12; i++)
        c.rect({1020.f + float(i % 4) * 25, 186.f + float(i / 4) * 24, 14, 14}, 0x333333);
}

void drawRelease(Canvas& c) {
    sky(c, 0xfde6c4, 0xc9daf0);
    c.rect({0, 0, 420, H}, 0x6c717a);
    c.rect({260, 220, 160, 380}, 0xfff4dc);
    figure(c, 640, 620, 1.1f, 0x3a4252);
    road(c, 620, 0x8a8f96);
}

void drawTvNews(Canvas& c, const StoryWords& w, float p) {
    // The navi TV's fictional news channel: the aerial view of a street at night, captions, no reporter.
    sky(c, 0x060a14, 0x121b2d);
    c.save();
    c.translate(W / 2, H / 2 - 40);
    c.rotate(-.25f);
    c.rect({-900, -60, 1800, 120}, 0x1b2130);
    c.rect({-60, -700, 120, 1400}, 0x1b2130);
    for (int i = 0; i < 14; i++) {
        const float x = std::fmod(float(i) * 137 + p * 400, 1800.f) - 900;
        c.rect({x, i % 2 ? -30.f : 20.f, 10, 6}, i % 3 == 0 ? 0xff3030 : 0xfff3c4);
    }
    c.restore();
    c.text(text::fill(text::tv_mark, {{"n", std::to_string(pursuit::rules::NEWS_CHANNEL)}}), 36, 52, 26,
           0xffffff, Font::Strong, Start, 0, .85f);
    c.rect({0, 548, 260, 64}, 0xd8232a);
    label(c, text::story_art_newsTag, 130, 592, 30, 0xffffff, Middle, 240);
    c.rect({260, 548, W - 260, 64}, 0xffffff, .95f);
    label(c, text::fill(text::story_art_newsLine, {{"place", w.place}}), 284, 592, 28, 0x10213d, Start,
          W - 310);
    c.rect({0, 612, W, 56}, 0x0a1a33);
    label(c, text::story_art_newsSub, 36, 650, 22, 0xffffff, Start, W - 72);
}

// drawYFeed with no posts (the Mac has no Y: the feed says so). Never in a story while posted is false.
void drawYFeed(Canvas& c) {
    sky(c, 0x1d2633, 0x0f141c);
    c.rect({440, 40, 400, 660}, 0x0b0d12, 1, 46);
    c.rect({458, 70, 364, 610}, 0xf7f8fa, 1, 30);
    label(c, "Y", 640, 118, 34, 0x111111, Middle);
    const float y = 150;
    c.rect({474, y, 332, 156}, 0xe6e9ee);
    c.circle(502, y + 30, 18, 0x7aa6d8);
    label(c, "—", 530, y + 28, 18, 0x111111, Start, 270);
    // wrap(): at most 3 lines of 304, 22 apart, the last cut with … (CoreText breaks the lines).
    const auto lines = Canvas::breakLines(text::story_art_noPosts, 304, 17);
    for (size_t i = 0; i < std::min<size_t>(lines.size(), 3); ++i) {
        const bool cut = i == 2 && lines.size() > 3;
        c.text(cut ? lines[i] + "…" : lines[i], 488, y + 82 + float(i) * 22, 17, 0x1a1a1a);
    }
}

void drawLicence(Canvas& c, const StoryWords& w) {
    sky(c, 0x2b2f36, 0x1d2026);
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(-.05f);
    // A plain card, not the real licence's design.
    c.rect({-330, -200, 660, 400}, 0xe8eef2, 1, 24);
    c.rect({-330, -200, 660, 60}, 0x9db7c9);
    label(c, text::story_art_licence, -300, -158, 30, 0xffffff, Start, 560);
    c.rect({-300, -110, 180, 230}, 0xb8c2cc);
    for (int i = 0; i < stepsOf(-100, 120, 40); ++i)
        c.rect({-90, -100 + float(i) * 40, 360, 16}, 0xc5ccd4);
    // The stamp.
    c.rotate(-.2f);
    frame(c, {-150, -70, 420, 150}, 0xc8262c, 8);
    label(c, w.stamp.stamp, 60, 20, 72, 0xc8262c, Middle, 400);
    c.restore();
    label(c, w.stamp.sub, W / 2, 660, 26, 0xe6e6e6, Middle, W - 120);
}

void drawPlate(Canvas& c, const StoryWords& w, float p) {
    // A street camera's grainy frame with the time and a box round the plate (masked).
    sky(c, 0x2a2d31, 0x1a1c1f);
    car(c, 640, 560, 1.25f, 0x7a8794, false, false);
    frame(c, {560, 470, 160, 60}, 0xffd400, 4);
    c.rect({570, 480, 140, 40}, 0xf2f2f2);
    // Fitted to the plate (130): Hiragino's ● is wider than the Web's Noto Sans JP, and the masked number ran
    // past the plate.
    label(c, "●● ・●-●●", 640, 510, 24, 0x1b5e20, Middle, 130);
    Lehmer r{3 + (long long)std::floor(p * plateGrains)};
    for (int i = 0; i < 900; i++) {
        // The Web's order of draws: the fill's alpha, then x, then y.
        const float alpha = .04f + r() * .05f;
        const float x = r() * W;
        const float y = r() * H;
        c.rect({x, y, 2, 2}, 0xffffff, alpha);
    }
    label(c, "CAM 03  " + w.place, 30, 50, 24, 0xe6e6e6, Start, 800);
    label(c, "● REC", W - 30, 50, 24, 0xff4040, End);
}

void drawHome(Canvas& c) {
    sky(c, 0xcfe0f2, 0xeef3f8);
    c.rect({160, 160, 960, 460}, 0xd8cbb5);
    c.rect({520, 330, 160, 290}, 0x6b4f32);
    c.rect({700, 400, 26, 40}, 0x3b3f46);
    figure(c, 840, 640, 1.05f, 0x1f2c4c, true);
    figure(c, 940, 640, 1.05f, 0x2a3550);
    road(c, 620, 0x9aa0a6);
}

void vignette(Canvas& c) {
    // createRadialGradient(centre, H × 0.35, centre, W × 0.7): clear inside the first circle, 0.45 black
    // at the second and past it.
    const float inner = H * .35f, outer = W * .7f;
    const std::array<Canvas::Stop, 3> stops{
        {{0, 0, 0, 0, 0}, {inner / outer, 0, 0, 0, 0}, {1, 0, 0, 0, .45f}}};
    c.radial({W / 2, H / 2}, outer, stops);
}
} // namespace

int framesOf(Art art) {
    switch (art) {
    case Art::arrested:
        return arrestedBlinks;
    case Art::station:
        return stationBlinks;
    case Art::plate:
        return plateGrains;
    case Art::patrolSeat:
    case Art::tvNews:
        return movingFrames;
    default:
        return 1;
    }
}

void drawPanel(Canvas& paint, Art art, float progress, const StoryWords& words) {
    paint.save();
    switch (art) {
    case Art::arrested:
        drawArrested(paint, progress);
        break;
    case Art::patrolSeat:
        drawPatrolSeat(paint, progress);
        break;
    case Art::redTicket:
        drawDocument(paint, text::story_art_redTicket, words.charges, 0xc8262c, false);
        break;
    case Art::court:
        drawCourt(paint);
        break;
    case Art::fine:
        drawFine(paint);
        break;
    case Art::station:
        drawStation(paint, progress);
        break;
    case Art::interview:
        drawInterview(paint);
        break;
    case Art::transfer:
        drawTransfer(paint);
        break;
    case Art::detention:
        drawDetention(paint);
        break;
    case Art::release:
        drawRelease(paint);
        break;
    case Art::tvNews:
        drawTvNews(paint, words, progress);
        break;
    case Art::yFeed:
        drawYFeed(paint);
        break;
    case Art::licence:
        drawLicence(paint, words);
        break;
    case Art::plate:
        drawPlate(paint, words, progress);
        break;
    case Art::home:
        drawHome(paint);
        break;
    case Art::warrant:
        drawDocument(paint, text::story_art_warrant, words.charges, 0x3a3a3a, true);
        break;
    }
    paint.restore();
    vignette(paint);
}

} // namespace tokyo::story
