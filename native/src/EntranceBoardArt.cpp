#include "Canvas.hpp"
#include "EntranceBoardRules.hpp"
#include "EntranceBoards.hpp"
#include "Geometry.hpp"

// The face of a 103-A or 104 (src/signs/board/expressway.ts layoutEntrance, drawn by
// src/world/guideArt.ts): the white band with the route symbol and the operator's fictional name over
// the green one with the arrow, the entrance, the route and 「入口」. Lengths are in cm.
namespace tokyo::entrance {
using namespace rules::board;
namespace {
constexpr int side = 512;
// The faces of the street's own guide signs (GuideArt.cpp). Why not the Web's M PLUS 1 and Overpass:
// they are woff2 subsets for the browser, and the 108 beside these boards use the system's too.
constexpr Font japanese = Font::Strong, latin = Font::Strong, figures = Font::Number;
// From the top of a line to its baseline, in shares of the size. A canvas places text by the top of its
// em square and CoreText by the baseline, so these are the Web's faces' own (ascent over ascent and
// descent of guide-xw.woff2 and guide-latin.woff2). Why not this face's: its square sits .08 lower, and
// the English lines ran into the names under them.
constexpr float japaneseTop = .801f, latinTop = .697f;
// Half a capital's height of `figures`.
constexpr float halfCapital = .36f;

// Two characters are spaced out as on the real boards (「汐 留」, fonts.ts spacedName).
string spaced(const string& name) {
    vector<size_t> starts;
    for (size_t i = 0; i < name.size(); ++i)
        if ((uint8_t(name[i]) & 0xc0) != 0x80)
            starts.push_back(i);
    return starts.size() == 2 ? name.substr(0, starts[1]) + " " + name.substr(starts[1]) : name;
}
float latinSize(float letter) {
    return letter * ROMAN_RATIO / LATIN_CAP;
}
float widthOf(const GuideName& name, float h) {
    return std::max(Canvas::textWidth(spaced(name.ja), h, japanese),
                    Canvas::textWidth(name.en, latinSize(h), latin));
}
string entranceLine(const BoardText& text) {
    const bool advance = text.kind == BoardText::Kind::Advance;
    return advance ? string(ENTRANCE_WORD) + " " + std::to_string(text.distance) + "m" : ENTRANCE_WORD;
}
struct Layout {
    float h, margin, symbol, topBand, lowerBand, width, height;
    bool arrow;
    vector<GuideName> lower;
    string line;
    explicit Layout(const BoardText& text)
        : h(text.letter), margin(shape_margin * h),
          symbol(text.symbol.empty() ? 0 : ENTRANCE_ROUTE_SYMBOL * h / ROUTE_FRAME_ASPECT),
          arrow(text.kind == BoardText::Kind::Direction), line(entranceLine(text)) {
        for (const auto& name : {text.place, text.route})
            if (!name.ja.empty())
                lower.push_back(name);
        const float block = NAME_BLOCK * h;
        const float top = 2 * margin + pastSymbol() + widthOf(operatorName, h);
        float names = Canvas::textWidth(line, shape_textHeight * h, japanese);
        for (const auto& name : lower)
            names = std::max(names, widthOf(name, h));
        width =
            std::max({shape_leastWidthCm * h / shape_figureLetterCm, top, 2 * margin + pastArrow() + names});
        topBand = block + shape_topPad * h;
        lowerBand = std::max(shape_lowerLeast * h, float(lower.size()) * block) + shape_lowerPad * h;
        height = 2 * margin + topBand + lowerBand;
    }
    float pastSymbol() const { return symbol > 0 ? symbol + shape_symbolGap * h : 0; }
    float pastArrow() const { return arrow ? (ARROW_CELL + shape_arrowGap) * h : 0; }
    static inline const GuideName operatorName{operatorJa, operatorEn};
};
void drawName(Canvas& c, const GuideName& name, Point at, float w, float h, unsigned colour) {
    c.text(spaced(name.ja), at.x, at.z + (name_top + japaneseTop) * h, h, colour, japanese, Start, w);
    const float size = latinSize(h);
    c.text(name.en, at.x, at.z + name_english * h + latinTop * size, size, colour, latin, Start, w);
}
// 118の3's rounded frame. Why not the operator's own shield: its mark is not drawn (AGENTS.md).
void drawSymbol(Canvas& c, const string& label, Point middle, float size) {
    const float w = size * std::max(1.f, symbol_ends + symbol_perFigure * float(label.size()));
    const float h = size * ROUTE_FRAME_ASPECT, rim = size * symbol_rim;
    c.rect({middle.x - w / 2, middle.z - h / 2, w, h}, rules::guide_white, 1, h * symbol_corner);
    c.rect({middle.x - w / 2 + rim, middle.z - h / 2 + rim, w - 2 * rim, h - 2 * rim}, rules::guide_green, 1,
           h * symbol_fieldCorner);
    const float text = h * symbol_figure;
    c.text(label, middle.x, middle.z + halfCapital * text, text, rules::guide_white, figures, Middle,
           w - 3 * rim);
}
// `degrees` off straight up, + to the left. Why not Canvas::line for the shaft: its ends are round.
void drawArrow(Canvas& c, Point middle, int degrees, float h) {
    const auto dir = -heading(float(degrees * rad)), out = left(dir);
    const auto tail = middle - dir * (shape_arrowLength * h / 2),
               tip = middle + dir * (shape_arrowLength * h / 2);
    const auto neck = tip - dir * (arrow_headL * h);
    const auto shaft = out * (arrow_shaft * h / 2), head = out * (arrow_headW * h / 2);
    c.polygon(
        std::array{tail + shaft, neck + shaft, neck + head, tip, neck - head, neck - shaft, tail - shaft},
        rules::guide_white);
}
} // namespace

BoardSize sizeOf(const BoardText& text) {
    const Layout layout(text);
    return {layout.width / 100, layout.height / 100};
}
Bytes paintBoard(const BoardText& text) {
    const Layout l(text);
    const float h = l.h, m = l.margin;
    Bytes image(size_t(side) * side * 4);
    Canvas c(side, side, 1, image.data(), size_t(side) * 4);
    c.scale(side / l.width, side / l.height);
    // Opaque to the corners: the panel is square there, and clear texels would be drawn black.
    c.rect({0, 0, l.width, l.height}, rules::guide_white);
    const float rim = h / rim_letterPerWidth;
    c.rect({rim, rim, l.width - 2 * rim, l.height - 2 * rim}, rules::guide_green, 1, rim_fieldCorner * h);
    c.rect({m / 2, m / 2, l.width - m, l.topBand + m / 2}, rules::guide_white, 1, shape_bandRadius * h);
    if (l.symbol > 0)
        drawSymbol(c, text.symbol, {m + l.symbol / 2, m + l.topBand / 2}, l.symbol);
    const float x = m + l.pastSymbol();
    drawName(c, Layout::operatorName, {x, m + shape_operatorTop * h}, l.width - x - m, h, rules::guide_green);
    const float top = m + l.topBand + shape_lowerTop * h, from = m + l.pastArrow();
    if (l.arrow)
        drawArrow(c, {m + ARROW_CELL * h / 2, top + l.lowerBand / 2 - shape_arrowLift * h}, text.arrowDeg, h);
    float y = top;
    for (const auto& name : l.lower) {
        drawName(c, name, {from, y}, l.width - from - m, h, rules::guide_white);
        y += NAME_BLOCK * h;
    }
    const float size = shape_textHeight * h;
    c.text(l.line, from, y + shape_textTop * h + japaneseTop * size, size, rules::guide_white, japanese,
           Start, l.width - from - m);
    return image;
}

void mountBoard(Mesh& mesh, Scene& scene, const Materials& materials, const StreetBoard& board,
                uint32_t page) {
    const float angle = yawOf(-board.travel);
    const auto feet = board.feet();
    for (size_t i = 0; i < feet.size(); ++i) {
        const float height = board.top() - board.ground[i];
        const auto root = pose(feet[i], board.ground[i], angle);
        scene.props.push_back(
            {"GuidePost", {resize(root, 1, height, 1)}, feet[i], height, StreetBoard::range});
    }
    const auto centre = pose(board.center() - board.travel * (guidePostRadius + GUIDE_RAIL_STANDOFF),
                             board.bottom() + board.size.height * .5f, angle);
    const auto model = resize(centre, board.size.width, board.size.height, 1);
    const auto first = uint32_t(mesh.vertices.size());
    for (auto v : materials.panel.vertices) {
        v.p = transform(model, v.p);
        v.normal = xyz(simd_mul(centre, extend(v.normal, 0)));
        if (v.kind == Sign)
            v.texture = page;
        mesh.vertices.push_back(v);
    }
    for (const auto i : materials.panel.indices)
        mesh.indices.push_back(first + i);
}
} // namespace tokyo::entrance
