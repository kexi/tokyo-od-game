#include "GuideArt.hpp"
#include "Canvas.hpp"
#include "PursuitRules.hpp"

namespace tokyo {
void mountGuide(Mesh& mesh, Scene& scene, const Materials& materials, const GuideBoard& board, size_t index) {
    using namespace rules;
    const auto root = pose(board.pole, board.base, yawOf(-board.travel));
    const auto part = [&](const string& model, Mat transform) {
        scene.props.push_back({model, {transform}, board.pole, board.poleHeight + 2, 510});
    };
    part("GuidePole", resize(root, 1, board.poleHeight / guidePoleHeight, 1));
    const float behind = guideArmRadius + .02f;
    const auto at = [&](F3 local) { return simd_mul(root, translate(local)); };
    for (float fraction : {.25f, .75f}) {
        const float y = OVERHEAD_BOTTOM + board.height * fraction;
        part("GuideArm", resize(at(F3{0, y, -behind}), board.offset + board.width * .5f - .15f, 1, 1));
        part("GuideFlange", at(F3{0, y, 0}));
    }
    const auto center =
        at(F3{board.offset, OVERHEAD_BOTTOM + board.height * .5f, guideRailOffset - behind + guideArmRadius});
    const auto rotation = simd_mul(center, rotate(TILT_DEG * rad, F3{1, 0, 0}));
    const auto model = resize(rotation, board.width, board.height, 1);
    const auto first = uint32_t(mesh.vertices.size());
    for (auto v : materials.panel.vertices) {
        v.p = transform(model, v.p);
        v.normal = xyz(simd_mul(rotation, extend(v.normal, 0)));
        if (v.kind == Sign) {
            v.texture = materials.firstGuide + uint32_t(index / guidesPerPage);
            v.uv.y = (float(index % guidesPerPage) + v.uv.y) / guidesPerPage;
        }
        mesh.vertices.push_back(v);
    }
    for (auto i : materials.panel.indices)
        mesh.indices.push_back(first + i);
}

namespace {
using namespace rules;
constexpr float letter = 36;
constexpr float center = 256;
void name(Canvas& c, const GuideName& text, float x, float y, float w) {
    const bool motorway = text.ja.find("都市高速") != string::npos;
    if (motorway)
        c.rect({x - w * .5f, y - 34, w, 60}, guide_green, 1, 4);
    c.text(text.ja, x, y, letter, guide_white, Font::Strong, Middle, w - 6);
    c.text(text.en, x, y + 21, 18, guide_white, Font::Strong, Middle, w - 6);
}
void arrow(Canvas& c, Point a, Point b) {
    const auto d = unit(b - a), l = left(d);
    const auto tail = b - d * 30;
    c.line(a, b - d * 16, guide_white, 12);
    const std::array head{b, tail + l * 20, tail + d * 5, tail - l * 20};
    c.polygon(head, guide_white);
}
void shield(Canvas& c, const string& label, Point p) {
    const bool national = label.starts_with("N");
    auto shape = [&](float r, unsigned color) {
        Ring points;
        if (national) {
            // A rounded triangular plate and a prefectural hexagon have
            // different silhouettes even when the number is the same.
            auto curve = [&](Point a, Point b, Point d) {
                for (int i = 0; i < 8; ++i) {
                    const float t = float(i) / 8;
                    points.push_back(p + mix(mix(a, b, t), mix(b, d, t), t) * r);
                }
            };
            curve({-.78f, -.82f}, {0, -.98f}, {.78f, -.82f});
            curve({.78f, -.82f}, {1.06f, -.66f}, {.86f, -.22f});
            curve({.86f, -.22f}, {.42f, .72f}, {0, .98f});
            curve({0, .98f}, {-.42f, .72f}, {-.86f, -.22f});
            curve({-.86f, -.22f}, {-1.06f, -.66f}, {-.78f, -.82f});
        } else {
            for (int i = 0; i < 6; ++i)
                points.push_back(p + heading(pi * .5f + i * pi / 3) * r);
        }
        c.polygon(points, color);
    };
    shape(29, guide_white);
    shape(25, guide_blue);
    c.text(label.substr(1), p.x, p.z + (national ? 4 : 9), label.size() > 3 ? 23 : 26, guide_white,
           Font::Number, Middle, 36);
}
void street(Canvas& c, const string& text, Point p) {
    const float w = std::min(81.f, float(text.size()) / 3 * letter * IN_ARROW_RATIO * .5f + 16);
    auto plaque = [&](float inset, unsigned color) {
        const float h = 17 - inset, side = w - inset;
        const std::array hull{Point{p.x - side, p.z},          Point{p.x - side + 10, p.z - h},
                              Point{p.x + side - 10, p.z - h}, Point{p.x + side, p.z},
                              Point{p.x + side - 10, p.z + h}, Point{p.x - side + 10, p.z + h}};
        c.polygon(hull, color);
    };
    plaque(0, guide_white);
    plaque(2, guide_blue);
    plaque(4, guide_white);
    c.text(text, p.x, p.z + 7.5f, letter * IN_ARROW_RATIO, guide_blue, Font::Strong, Middle, 2 * w - 29);
}
void paint(Canvas& c, const GuideBoard& board) {
    c.rect({0, 0, 512, 256}, guide_blue);
    c.border({5, 5, 502, 246}, guide_white, 1, 3, 9);
    const auto ahead = [](const GuideExit& arm) { return std::abs(arm.angle) < 30; };
    const bool through = std::any_of(board.exits.begin(), board.exits.end(), ahead);
    const Point junction{center, through ? 184.f : 143.f};
    c.line({center, 231}, junction, guide_white, 13);
    for (const auto& arm : board.exits) {
        const auto& to = arm.name.ja.empty() ? arm.street : arm.name;
        if (ahead(arm)) {
            const bool pair = !arm.second.ja.empty();
            name(c, to, pair ? 166 : center, 44, pair ? 165 : 305);
            if (pair)
                name(c, arm.second, 346, 44, 165);
            arrow(c, junction, {center, 75});
            if (!arm.shield.empty())
                shield(c, arm.shield, {center, 137});
            continue;
        }
        const float side = arm.angle > 0 ? -1 : 1;
        const float turn = std::abs(arm.angle);
        const float bend = turn < 62 ? -32 : (turn >= 118 ? 32 : 0);
        const auto origin = junction + Point{side * 37, 0};
        const auto elbow = origin + Point{side * std::abs(bend), bend};
        const auto tip = Point{center + side * 229, elbow.z};
        c.line(junction, origin, guide_white, 12);
        if (bend)
            c.line(origin, elbow, guide_white, 12);
        arrow(c, elbow, tip);
        const Point plate{center + side * 135, tip.z};
        const float y = through ? std::min(122.f, tip.z - 49) : 60.f;
        name(c, to, plate.x, y, 184);
        if (!arm.street.ja.empty() && !arm.name.ja.empty())
            street(c, arm.street.ja, plate);
        else if (!arm.shield.empty())
            shield(c, arm.shield, plate);
    }
}
} // namespace
Picture paintCheckpointSign() {
    using namespace pursuit::rules;
    constexpr int side = 512;
    Picture picture{side, side, Bytes(size_t(side) * side * 4)};
    Canvas c(side, side, 1, picture.rgba.data(), size_t(side) * 4);
    // Drawn in the Web's canvas units, stretched to the layer: the face's UVs span it whole.
    c.scale(float(side) / SIGN_ART_width, float(side) / SIGN_ART_height);
    c.rect({0, 0, SIGN_ART_width, SIGN_ART_height}, SIGN_INK_ground);
    const float inset = SIGN_ART_inset;
    c.border({inset, inset, SIGN_ART_width - 2 * inset, SIGN_ART_height - 2 * inset}, SIGN_INK_red, 1,
             SIGN_ART_frame);
    // One character a line (canvas fillText at the baseline, textAlign center).
    const string words = SIGN_WORDS;
    float baseline = SIGN_ART_top;
    for (size_t at = 0; at < words.size();) {
        const auto lead = static_cast<unsigned char>(words[at]);
        const size_t bytes = lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
        c.text(words.substr(at, bytes), SIGN_ART_x, baseline, SIGN_ART_size, SIGN_INK_red, Font::Heavy,
               Middle);
        baseline += SIGN_ART_step;
        at += bytes;
    }
    return picture;
}
vector<Bytes> paintGuides(std::span<const GuideBoard> boards) {
    static_assert(guidesPerPage == 2);
    vector<Bytes> pages;
    pages.reserve(sheetCount(boards.size()));
    for (size_t i = 0; i < boards.size(); ++i) {
        const size_t row = i % guidesPerPage;
        if (!row)
            pages.emplace_back(512 * 512 * 4);
        auto* image = pages.back().data() + row * 256 * 512 * 4;
        Canvas c(512, 256, 1, image, 512 * 4);
        paint(c, boards[i]);
    }
    // Leave the last half opaque when it shares a low mip level with the face above.
    if (boards.size() % guidesPerPage) {
        auto& sheet = pages.back();
        std::memcpy(sheet.data() + sheet.size() / 2, sheet.data(), sheet.size() / 2);
    }
    return pages;
}
} // namespace tokyo
