#include "PolePosters.hpp"
#include "Geometry.hpp"
#include <string_view>

namespace tokyo::poles {
namespace {
constexpr uint32_t golden = 0x9e3779b9u;
// The posters draw from a stream of their own, hashed from the pole's seed. Why not the pole's
// equipment's random01(seed + golden * n) with the Web's salts (1 to 9, 10, 20, 30 …): those first
// nine already pick the transformer, the closure, the band and the 引込線 (UtilityPoles.cpp), so a
// remnant would always come with a transformer and a plate with two 引込線.
constexpr uint32_t posterStream = 0x27d4eb2fu;
// A face's texels kept off its edge, as the ETC gate's bar (Assets.cpp gateBar): the atlas repeats, and
// a remnant's torn-off bottom (see-through) would otherwise bleed into its top edge.
constexpr float inset = 1.f / 512;

vector<int> facesOf(std::span<const char* const> kinds, auto pick) {
    vector<int> out;
    for (size_t i = 0; i < kinds.size(); ++i)
        if (pick(std::string_view(kinds[i])))
            out.push_back(int(i));
    return out;
}
const vector<int>& flyers() {
    static const auto faces = facesOf(paperKinds, [](std::string_view k) { return k != "remnant"; });
    return faces;
}
const vector<int>& remnants() {
    static const auto faces = facesOf(paperKinds, [](std::string_view k) { return k == "remnant"; });
    return faces;
}
const vector<int>& platesOf(std::string_view kind) {
    static const auto scripture = facesOf(plateKinds, [](std::string_view k) { return k == "scripture"; });
    static const auto ad = facesOf(plateKinds, [](std::string_view k) { return k == "ad"; });
    static const auto notice = facesOf(plateKinds, [](std::string_view k) { return k == "notice"; });
    if (kind == "scripture")
        return scripture;
    return kind == "ad" ? ad : notice;
}
int pickOf(const vector<int>& faces, float u) {
    if (faces.empty())
        throw std::logic_error("posters.json has no face of a kind posterSlots draws");
    return faces[std::min(faces.size() - 1, size_t(u * float(faces.size())))];
}
float between(const float (&range)[2], float t) {
    return range[0] + (range[1] - range[0]) * t;
}
// Whether a sheet from `bottom` to `top` lies on the striped band (on a pole that has one).
bool onBand(float bottom, float top, bool hasBand) {
    return hasBand && bottom < band_to && top > band_from;
}
} // namespace

float poleRadiusAt(float y) {
    return radiusGround - (radiusGround - radiusTop) * y / height;
}

vector<PosterSlot> posterSlots(uint32_t seed, bool hasBand) {
    const uint32_t stream = hash32(seed ^ posterStream);
    const auto draw = [&](int salt) { return random01(stream + golden * uint32_t(salt)); };
    vector<PosterSlot> slots;
    const float paperHeight = POSTER_SIZE_paper_height;
    const auto addPaper = [&](int layer, int salt) {
        const bool onSleeve = draw(salt) < POSTER_HEIGHTS_onBandShare;
        const float bottom =
            between(onSleeve ? POSTER_HEIGHTS_onBand : POSTER_HEIGHTS_aboveBand, draw(salt + 1));
        const float top = bottom + paperHeight;
        const float base = poleRadiusAt(bottom) + (onBand(bottom, top, hasBand) ? band_pad : 0);
        // Over every sheet already up at these heights, whichever way it faces.
        float under = 0;
        for (const auto& s : slots) {
            const bool overlaps =
                s.form == PosterForm::Paper && s.bottom < top && s.bottom + paperHeight > bottom;
            if (overlaps)
                under = std::max(under, s.radius + LAYER_STEP);
        }
        slots.push_back({PosterForm::Paper, layer, (draw(salt + 2) * 2 - 1) * pi, bottom,
                         std::max(base + PAPER_GAP, under)});
    };
    if (draw(1) < REMNANT_SHARE)
        addPaper(pickOf(remnants(), draw(2)), 10);
    if (draw(3) < FLYER_SHARE) {
        const float u = draw(4);
        int count = int(std::size(FLYERS_PER_POLE));
        for (int k = 0; k < int(std::size(FLYERS_PER_POLE)); ++k)
            if (u < FLYERS_PER_POLE[k]) {
                count = k + 1;
                break;
            }
        for (int k = 0; k < count; ++k)
            addPaper(pickOf(flyers(), draw(20 + k)), 30 + k * 5);
    }
    if (draw(5) < PLATE_SHARE) {
        const float u = draw(6) * (PLATE_WEIGHTS_scripture + PLATE_WEIGHTS_ad + PLATE_WEIGHTS_notice);
        const std::string_view kind = u < PLATE_WEIGHTS_scripture                      ? "scripture"
                                      : u < PLATE_WEIGHTS_scripture + PLATE_WEIGHTS_ad ? "ad"
                                                                                       : "notice";
        const float bottom = between(POSTER_HEIGHTS_plate, draw(7));
        const float pad = onBand(bottom, bottom + PLATE_BAND_REACH, hasBand) ? band_pad : 0;
        slots.push_back({PosterForm::Plate, pickOf(platesOf(kind), draw(8)),
                         draw(9) < PLATE_STREET_SHARE ? 0.f : pi, bottom,
                         poleRadiusAt(bottom) + pad + POSTER_SIZE_plate_standoff});
    }
    return slots;
}

const char* kindOf(const PosterSlot& slot) {
    const bool paper = slot.form == PosterForm::Paper;
    return paper ? paperKinds[size_t(slot.layer)] : plateKinds[size_t(slot.layer)];
}
const char* name(PosterForm form) {
    return form == PosterForm::Paper ? "paper" : "plate";
}
bool isRemnant(const PosterSlot& slot) {
    return slot.form == PosterForm::Paper && std::string_view(kindOf(slot)) == "remnant";
}
string layerName(PosterForm form, int layer) {
    return string("poster-") + name(form) + "-" + std::to_string(layer);
}

Picture posterFace(const Picture& sheet, PosterForm form, int layer) {
    const bool paper = form == PosterForm::Paper;
    const int width =
        std::max(SHEET_paper_columns * SHEET_paper_face[0], SHEET_plate_columns * SHEET_plate_face[0]);
    const int tall = SHEET_paper_rows * SHEET_paper_face[1] + SHEET_plate_rows * SHEET_plate_face[1];
    if (sheet.width != width || sheet.height != tall)
        throw std::runtime_error("The poster sheet is not the size posters.json lays out");
    const int faces = paper ? paperFaces : plateFaces;
    if (layer < 0 || layer >= faces)
        throw std::out_of_range("No poster face " + std::to_string(layer));
    const auto& face = paper ? SHEET_paper_face : SHEET_plate_face;
    const int columns = paper ? SHEET_paper_columns : SHEET_plate_columns;
    // The plates' row lies under the flyers' (polePosterArt.ts POSTER_SHEET).
    const int top = paper ? 0 : SHEET_paper_rows * SHEET_paper_face[1];
    auto out = cropImage(
        sheet, {(layer % columns) * face[0], top + (layer / columns) * face[1], face[0], face[1]}, 512);
    // The decoder keeps colour premultiplied, and the shader multiplies the texel in as it is: a torn
    // edge, filtered and mipmapped, would darken towards black. Why not the Web's premultiplied layers
    // divided back after filtering: that needs the paper's own sampling in the shader, which every other
    // textured surface shares. The colour divided back here and the face's mean colour under its
    // see-through texels keep the filter on the paper's own colours.
    auto& rgba = out.rgba;
    std::array<uint64_t, 3> opaque{}, seen{};
    uint64_t opaqueCount = 0, seenCount = 0;
    for (size_t i = 0; i < rgba.size(); i += 4) {
        const uint32_t a = rgba[i + 3];
        if (a == 0)
            continue;
        for (size_t c = 0; c < 3; ++c) {
            rgba[i + c] = uint8_t(std::min<uint32_t>(255, (uint32_t(rgba[i + c]) * 255 + a / 2) / a));
            seen[c] += rgba[i + c];
            if (a == 255)
                opaque[c] += rgba[i + c];
        }
        ++seenCount;
        opaqueCount += a == 255;
    }
    const bool hasOpaque = opaqueCount > 0;
    const auto& sum = hasOpaque ? opaque : seen;
    const uint64_t count = std::max<uint64_t>(1, hasOpaque ? opaqueCount : seenCount);
    for (size_t i = 0; i < rgba.size(); i += 4) {
        if (rgba[i + 3] != 0)
            continue;
        for (size_t c = 0; c < 3; ++c)
            rgba[i + c] = uint8_t(sum[c] / count);
    }
    return out;
}

void addPoster(Mesh& mesh, const Mat& frame, const PosterSlot& slot, uint32_t texture) {
    const auto white = rgb(0xffffff);
    const auto push = [&](F3 p, F3 n, F2 uv, F4 tint, uint32_t layer) {
        mesh.vertices.push_back({transform(frame, p), simd_normalize(xyz(simd_mul(frame, extend(n, 0)))),
                                 tint, uv, Matte, layer});
    };
    const auto first = uint32_t(mesh.vertices.size());
    if (slot.form == PosterForm::Paper) {
        // An arc about the axis, as the Web's unit cylinder scaled by (radius, height, radius): u left to
        // right seen from outside, v from the top (Metal's rows run down; the Web flips its rows instead).
        const float arc = POSTER_SIZE_paper_width / PAPER_ARC_RADIUS;
        for (int i = 0; i <= PAPER_SEGMENTS; ++i) {
            const float u = float(i) / PAPER_SEGMENTS, theta = (u - .5f) * arc;
            const F3 out{std::sin(theta), 0, std::cos(theta)};
            for (const float y : {0.f, 1.f})
                push(F3{out.x * slot.radius, y * POSTER_SIZE_paper_height, out.z * slot.radius}, out,
                     F2{inset + (1 - 2 * inset) * u, inset + (1 - 2 * inset) * (1 - y)}, white, texture);
        }
        for (uint32_t i = 0; i < uint32_t(PAPER_SEGMENTS); ++i) {
            const uint32_t a = first + i * 2, b = a + 1, c = a + 2, d = a + 3;
            // Counter-clockwise seen from outside.
            mesh.indices.insert(mesh.indices.end(), {a, c, b, b, c, d});
        }
        return;
    }
    // The plate: a box from its back at the slot's radius, its front the face, the rest bare metal.
    // The Web's grey is linear; the shader squares a vertex colour by 2.2, so it is stored as 1 / 2.2.
    const F4 metal{std::pow(PLATE_METAL[0], 1 / 2.2f), std::pow(PLATE_METAL[1], 1 / 2.2f),
                   std::pow(PLATE_METAL[2], 1 / 2.2f), 1};
    const float x = POSTER_SIZE_plate_width * .5f, h = POSTER_SIZE_plate_height;
    const float back = slot.radius, front = slot.radius + POSTER_SIZE_plate_thickness;
    // Four corners counter-clockwise seen from outside along `n`.
    const auto face = [&](std::array<F3, 4> corners, F3 n, bool shown) {
        const auto base = uint32_t(mesh.vertices.size());
        const std::array<F2, 4> uv{
            {{inset, inset}, {inset, 1 - inset}, {1 - inset, 1 - inset}, {1 - inset, inset}}};
        for (size_t i = 0; i < corners.size(); ++i)
            push(corners[i], n, shown ? uv[i] : F2{0, 0}, shown ? white : metal, shown ? texture : 0);
        mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2, base + 2, base + 3, base});
    };
    face({F3{-x, h, front}, F3{-x, 0, front}, F3{x, 0, front}, F3{x, h, front}}, F3{0, 0, 1}, true);
    face({F3{x, h, back}, F3{x, 0, back}, F3{-x, 0, back}, F3{-x, h, back}}, F3{0, 0, -1}, false);
    face({F3{x, h, front}, F3{x, 0, front}, F3{x, 0, back}, F3{x, h, back}}, F3{1, 0, 0}, false);
    face({F3{-x, h, back}, F3{-x, 0, back}, F3{-x, 0, front}, F3{-x, h, front}}, F3{-1, 0, 0}, false);
    face({F3{-x, h, back}, F3{-x, h, front}, F3{x, h, front}, F3{x, h, back}}, F3{0, 1, 0}, false);
    face({F3{-x, 0, front}, F3{-x, 0, back}, F3{x, 0, back}, F3{x, 0, front}}, F3{0, -1, 0}, false);
}
} // namespace tokyo::poles
