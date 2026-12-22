#include "DeckCuts.hpp"
#include "ExpresswayRules.hpp"
#include "StreetRules.hpp"

namespace tokyo {
namespace {
using namespace rules;
// The normal's vertical share: 1 on a flat roof, 0 on a wall.
float levelness(const Triangle& face) {
    const F3 a{face.p[0].x, face.y[0], face.p[0].z}, b{face.p[1].x, face.y[1], face.p[1].z},
        c{face.p[2].x, face.y[2], face.p[2].z};
    const F3 normal = simd_cross(b - a, c - a);
    const float size = simd_length(normal);
    return size > 1e-9f ? std::abs(normal.y) / size : 0;
}
bool covers(const Triangle& face, Point p) {
    const auto& [a, b, c] = face.p;
    const std::array<float, 3> sides{cross(b - a, p - a), cross(c - b, p - b), cross(a - c, p - c)};
    const auto [least, most] = std::minmax_element(sides.begin(), sides.end());
    return *least >= 0 || *most <= 0;
}
} // namespace

vector<DeckCut> deckCutPoints(const Json& chunk) {
    const auto& structure = chunk.at("structure");
    const bool onGround = structure == "embankment";
    const bool isRaised = onGround || structure == "viaduct";
    if (!isRaised)
        return {};
    const float girder = chunk.at("girder");
    const float half = (chunk.at("lanes").get<float>() * chunk.at("laneWidth").get<float>() +
                        chunk.at("shoulderL").get<float>() + chunk.at("shoulderR").get<float>()) *
                           .5f +
                       PARAPET_WIDTH + XW_CUT_MARGIN_M;
    const auto& st = chunk.at("st");
    vector<DeckCut> out;
    for (size_t i = STATION_STRIDE; i < st.size(); i += STATION_STRIDE) {
        const size_t j = i - STATION_STRIDE;
        const Point a = pairAt(st, j + ST_lon), b = pairAt(st, i + ST_lon);
        const float length = distance(a, b);
        const bool isPoint = length < 1e-6f;
        if (isPoint)
            continue;
        const auto side = left(unit(b - a));
        const auto value = [&](int column, float t) {
            return mix(st.at(j + column).get<float>(), st.at(i + column).get<float>(), t);
        };
        const bool isLast = i + STATION_STRIDE == st.size();
        const int rows = std::max(1, int(std::ceil(length / XW_CUT_STEP_M)));
        // The row at a span's end is the next span's first, but for the last span.
        for (int k = 0; k < rows + isLast; ++k) {
            const float t = float(k) / rows, road = value(ST_z, t);
            const float soffit = onGround ? std::min(value(ST_ground, t), road - girder) : road - girder;
            for (const double across : XW_CUT_ACROSS)
                out.push_back({mix(a, b, t) + side * (half * float(across)), soffit, road});
        }
    }
    return out;
}

void DeckCuts::add(const Json& chunk, const std::function<bool(Point)>& within) {
    const auto began = std::chrono::steady_clock::now();
    for (const auto& cut : deckCutPoints(chunk)) {
        if (!within(cut.p))
            continue;
        cells.add(int(points.size()), cut.p, cut.p);
        points.push_back(cut);
    }
    spent += std::chrono::steady_clock::now() - began;
}

vector<DeckCut> DeckCuts::near(Point p, float reach) const {
    vector<DeckCut> found;
    cells.visit(p, reach, [&](int id) {
        const auto& cut = points[size_t(id)];
        if (distance(cut.p, p) <= reach)
            found.push_back(cut);
    });
    return found;
}
bool DeckCuts::lower(Building& building) const {
    const auto& box = building.box;
    const auto size = box.hi - box.lo;
    vector<const DeckCut*> inside;
    cells.visit(box.center(), std::max(size.x, size.z) * .5f, [&](int id) {
        const auto& cut = points[size_t(id)];
        const bool standsIn = box.contains(cut.p) && building.top > cut.soffit - XW_CUT_CLEARANCE_M;
        const bool spans = building.bottom >= cut.road + clearance;
        if (standsIn && !spans)
            inside.push_back(&cut);
    });
    if (inside.empty())
        return false;
    float ceiling = 1e6f;
    for (const auto& face : building.faces) {
        const bool isRoof = levelness(face) >= XW_CUT_ROOF_MIN_NY;
        if (!isRoof)
            continue;
        const float top = std::max({face.y[0], face.y[1], face.y[2]});
        for (const auto* cut : inside) {
            const float below = cut->soffit - XW_CUT_CLEARANCE_M;
            const bool rises = top > below && below < ceiling;
            if (rises && covers(face, cut->p))
                ceiling = below;
        }
    }
    const bool isClear = ceiling > building.top;
    if (isClear)
        return false;
    building.surveyedHeight = building.top - building.bottom;
    building.top = ceiling;
    building.bottom = std::min(building.bottom, ceiling);
    for (auto& face : building.faces)
        for (auto& y : face.y)
            y = std::min(y, ceiling);
    return true;
}
} // namespace tokyo
