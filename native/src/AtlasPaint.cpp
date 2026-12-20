#include "AtlasTiles.hpp"
#include "Canvas.hpp"

// Drawing the flat map (tileMap.ts TileMapView.draw / drawTile / drawArea, startMap.ts drawMarks,
// drawPin) on the HUD's CoreGraphics canvas. Colours, widths and radii are AtlasRules.hpp.
namespace tokyo {
namespace {
using Clock = std::chrono::steady_clock;
using Dot = MapScreen::Mark;
// The outline is built once in pixels of this level, from the pan box's top left: small numbers.
constexpr double referenceZoom = atlas::MIN_ZOOM;
const atlas::LatLon origin{atlas::PAN_BOX.maxLat, atlas::PAN_BOX.minLon};
struct Outline {
    CGPathRef edge = nullptr, outside = nullptr;
};
// The play area's edge and, for the even-odd fill, a far rectangle with it: built on the first map
// drawn (Catalog::wardOutline chains the rings then too) and kept, as the Web keeps its Path2D.
const Outline& outlineOf(const Catalog& catalog) {
    static const Outline built = [&] {
        const double ox = atlas::worldX(origin.lon, referenceZoom),
                     oy = atlas::worldY(origin.lat, referenceZoom);
        auto edge = CGPathCreateMutable();
        for (const auto& ring : catalog.wardOutline()) {
            for (size_t i = 0; i < ring.size(); ++i) {
                const double x = atlas::worldX(ring[i].x * 1e-5, referenceZoom) - ox;
                const double y = atlas::worldY(ring[i].y * 1e-5, referenceZoom) - oy;
                if (i == 0)
                    CGPathMoveToPoint(edge, nullptr, x, y);
                else
                    CGPathAddLineToPoint(edge, nullptr, x, y);
            }
            CGPathCloseSubpath(edge);
        }
        auto outside = CGPathCreateMutable();
        // Far beyond any view at the lowest zoom (the Web's 1e5 at its level 12).
        constexpr double far = 1e5;
        CGPathAddRect(outside, nullptr, CGRectMake(-far, -far, 2 * far, 2 * far));
        CGPathAddPath(outside, nullptr, edge);
        return Outline{edge, outside};
    }();
    return built;
}
constexpr unsigned rgbOf(const atlas::Shade& s) {
    return (unsigned(s.r) << 16) | (unsigned(s.g) << 8) | unsigned(s.b);
}
atlas::Marker styleOf(Dot mark) {
    switch (mark) {
    case Dot::Default:
        return atlas::MARKER_DEFAULT;
    case Dot::Landmark:
        return atlas::MARKER_LANDMARK;
    case Dot::Entrance:
        return atlas::MARKER_ENTRANCE;
    default:
        return atlas::MARKER_STATION;
    }
}
void paintTiles(Canvas& paint, std::span<const atlas::TileDraw> list, AtlasTiles& tiles) {
    tiles.request(list);
    constexpr float side = atlas::TILE;
    for (const auto& t : list) {
        const Rect to{t.dx, t.dy, t.size, t.size};
        if (const auto here = tiles.image(t.z, t.x, t.y)) {
            paint.image(here.get(), {0, 0, side, side}, to);
            continue;
        }
        for (int up = 1; up <= atlas::PARENT_LEVELS && t.z - up >= 0; ++up) {
            const auto part = atlas::parentPart(t, up);
            const auto coarse = tiles.image(part.z, part.x, part.y);
            if (!coarse)
                continue;
            paint.image(coarse.get(), {part.sx, part.sy, part.size, part.size}, to);
            break;
        }
    }
}
void paintArea(Canvas& paint, const atlas::View& v, const Catalog& catalog) {
    const auto& outline = outlineOf(catalog);
    const double k = std::exp2(v.zoom - referenceZoom);
    paint.save();
    paint.translate(
        float(v.w / 2 - (atlas::worldX(v.lon, referenceZoom) - atlas::worldX(origin.lon, referenceZoom)) * k),
        float(v.h / 2 -
              (atlas::worldY(v.lat, referenceZoom) - atlas::worldY(origin.lat, referenceZoom)) * k));
    paint.scale(float(k), float(k));
    paint.fillPath(outline.outside, rgbOf(atlas::OUTSIDE_SHADE), atlas::OUTSIDE_SHADE.a, true);
    paint.strokePath(outline.edge, atlas::OUTLINE_COLOR, float(atlas::OUTLINE_WIDTH / k));
    paint.restore();
}
// The pin's shape is tileMap.ts drawPin's path, its point on the place.
void paintPin(Canvas& paint, atlas::Pixel at) {
    auto pin = CGPathCreateMutable();
    CGPathMoveToPoint(pin, nullptr, 0, 0);
    CGPathAddCurveToPoint(pin, nullptr, -4, -12, -11, -16, -11, -24);
    CGPathAddArc(pin, nullptr, 0, -24, 11, pi, 0, false);
    CGPathAddCurveToPoint(pin, nullptr, 11, -16, 4, -12, 0, 0);
    CGPathCloseSubpath(pin);
    paint.save();
    paint.translate(float(at.x), float(at.y));
    paint.fillPath(pin, atlas::PIN_COLOR);
    paint.strokePath(pin, atlas::MARK_RING.color, atlas::MARK_RING.width);
    paint.circle(0, -24, 4, atlas::MARK_RING.color);
    paint.restore();
    CGPathRelease(pin);
}
void paintMarks(Canvas& paint, const atlas::View& v, const MapScreen& m) {
    for (size_t i = 0; i < m.marks.size(); ++i) {
        const auto style = styleOf(m.marks[i]);
        const auto p = atlas::toScreen(v, m.places[i].lat, m.places[i].lon);
        const bool isOff = p.x < -style.r || p.y < -style.r || p.x > v.w + style.r || p.y > v.h + style.r;
        if (isOff)
            continue;
        paint.circle(float(p.x), float(p.y), style.r, style.fill);
        paint.arc(float(p.x), float(p.y), style.r, 0, 2 * pi, atlas::MARK_RING.color, atlas::MARK_RING.width);
    }
    if (m.chosen)
        paintPin(paint, atlas::toScreen(v, m.chosen->lat, m.chosen->lon));
}
} // namespace
void paintAtlas(Canvas& paint, const Rect& area, const Game& game, AtlasTiles* tiles) {
    const auto began = Clock::now();
    auto v = game.mapScreen.view;
    v.w = area.w;
    v.h = area.h;
    const auto list = atlas::tilesInView(v);
    // Offline nothing is asked of GSI: the map is the play area on the background only.
    const bool online = tiles && game.streaming();
    paint.save();
    paint.clip(area, 12);
    paint.rect(area, atlas::BACKGROUND);
    paint.translate(area.x, area.y);
    if (online)
        paintTiles(paint, list, *tiles);
    paintArea(paint, v, game.catalog);
    paintMarks(paint, v, game.mapScreen);
    paint.restore();
    // Once in a while, not every frame of a drag: how long a whole map takes to draw.
    static Clock::time_point logged{};
    const auto now = Clock::now();
    if (now - logged < std::chrono::seconds(2))
        return;
    logged = now;
    const auto counts = online ? tiles->counts(list) : AtlasTiles::Counts{int(list.size()), 0, 0};
    log("map_painted",
        {{"kind", game.screen == Screen::WideMap ? "wide" : "start"},
         {"tiles", counts.visible},
         {"loaded", counts.loaded},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(now - began).count()}});
}
} // namespace tokyo
