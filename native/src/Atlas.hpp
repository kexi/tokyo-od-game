#pragma once
#include "AtlasRules.hpp"
#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <span>
#include <string>
#include <unordered_map>
#include <vector>

// The flat 2D map of GSI's 標準地図 shared by スタート地点を地図で選ぶ and 広域地図: Web Mercator in
// pixels of the whole world at a zoom (256-px tiles, fractional zooms allowed), the view's pan and
// zoom, the outline of the play area (the towns of areas.json: the 23 wards, 千葉市中央区) and the
// search over places. Ports src/game/tileMap.ts, warp.ts, geo/playArea.ts and the pure parts of
// startMap.ts / placePicker.ts with the same formulas; the values are AtlasRules.hpp, read from those
// files at build time. Named Atlas because Map, MiniMap and AreaMap (駅前案内図) are taken.
namespace tokyo::atlas {
// The box around every play region grown by the margins in degrees (playArea.ts boxAround): the
// smallest and largest edges first, then the margin, as the Web does, so the doubles are the same.
constexpr LatLonBox boxAround(double latMargin, double lonMargin) {
    LatLonBox out = PLAY_REGIONS[0].box;
    for (const auto& region : PLAY_REGIONS) {
        out.minLat = std::min(out.minLat, region.box.minLat);
        out.maxLat = std::max(out.maxLat, region.box.maxLat);
        out.minLon = std::min(out.minLon, region.box.minLon);
        out.maxLon = std::max(out.maxLon, region.box.maxLon);
    }
    return {out.minLat - latMargin, out.maxLat + latMargin, out.minLon - lonMargin, out.maxLon + lonMargin};
}
// The map's middle is kept within this box (tileMap.ts PAN_BOX).
inline constexpr LatLonBox PAN_BOX = boxAround(PAN_LAT_MARGIN, PAN_LON_MARGIN);
// Edges included, as playArea.ts inBox.
constexpr bool inBox(const LatLonBox& box, double lat, double lon) {
    return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;
}
// Whether a place is in any play region's box (startPoint.ts inBounds): the data's extent. Whether
// it can be started at is decided by the towns (Catalog::town).
constexpr bool inPlayRegions(double lat, double lon) {
    return std::any_of(std::begin(PLAY_REGIONS), std::end(PLAY_REGIONS),
                       [&](const PlayRegion& region) { return inBox(region.box, lat, lon); });
}
struct View {
    double lat = 0, lon = 0, zoom = 0;
    float w = 0, h = 0;
};
struct TileDraw {
    int z = 0, x = 0, y = 0;
    float dx = 0, dy = 0, size = 0;
};
// The part of a coarser tile that covers a tile not in yet: tile z/x/y, source square (sx, sy, size).
struct TilePart {
    int z = 0, x = 0, y = 0;
    float sx = 0, sy = 0, size = 0;
};
struct Pixel {
    double x = 0, y = 0;
};
struct LatLon {
    double lat = 0, lon = 0;
};
// A corner as areas.json has it: 1e-5° integers, x = lon, y = lat.
struct Corner {
    std::int32_t x = 0, y = 0;
    bool operator==(const Corner&) const = default;
};
using IntRing = std::vector<Corner>;

double worldX(double lon, double z);
double worldY(double lat, double z);
double lonAt(double x, double z);
double latAt(double y, double z);
std::vector<TileDraw> tilesInView(const View& v);
Pixel toScreen(const View& v, double lat, double lon);
LatLon fromScreen(const View& v, double x, double y);
View zoomAround(const View& v, double x, double y, double dz);
View panBy(const View& v, double dx, double dy);
View clampView(View v);
TilePart parentPart(const TileDraw& tile, int up);
std::string tileUrl(int z, int x, int y);

// The index of the spot drawn nearest (x, y) within `reach` px, else -1. A later spot at the same
// distance wins, as the Web's `<=` has it. Any range of items with `lat` and `lon`.
template <class Spots>
int nearestSpot(const View& v, const Spots& spots, double x, double y, double reach = SNAP_PX) {
    int best = -1, index = 0;
    double bestD = reach * reach;
    for (const auto& s : spots) {
        const auto p = toScreen(v, s.lat, s.lon);
        const double d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
        if (d <= bestD) {
            best = index;
            bestD = d;
        }
        ++index;
    }
    return best;
}

// Whether a dot of this style is drawn at the zoom (wideMap.ts spotsAtZoom).
constexpr bool drawnAt(const SpotStyle& style, double zoom) {
    return zoom >= style.minZoom;
}
// The dot drawn nearest a tap (wideMap.ts spotAt): only those drawn at the view's zoom, so a dot left
// out there is never picked and a drawn one beside it is. `styles[i]` is spot i's.
template <class Spots>
int spotAt(const View& v, const Spots& spots, std::span<const SpotStyle> styles, double x, double y,
           double reach = SNAP_PX) {
    int best = -1, index = 0;
    double bestD = reach * reach;
    for (const auto& s : spots) {
        const bool isDrawn = index < int(styles.size()) && drawnAt(styles[index], v.zoom);
        if (isDrawn) {
            const auto p = toScreen(v, s.lat, s.lon);
            const double d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
            if (d <= bestD) {
                best = index;
                bestD = d;
            }
        }
        ++index;
    }
    return best;
}

// One finger or button down on a map (tileMap.ts pointerdown/move/up): it pans once it has moved
// more than TAP_SLOP_PX from where it went down, and is a tap only if it never did and is let go
// within TAP_MAX_MS.
struct Press {
    double x = 0, y = 0, atMs = 0;
    bool moved = false;
    // Whether this move pans the map.
    bool move(double toX, double toY) {
        const bool isFar = (toX - x) * (toX - x) + (toY - y) * (toY - y) > double(TAP_SLOP_PX) * TAP_SLOP_PX;
        moved = moved || isFar;
        return moved;
    }
    bool tap(double nowMs) const { return !moved && nowMs - atMs < TAP_MAX_MS; }
};

// The outline of the union of the towns' rings: the edges an odd number of rings have, chained into
// closed rings (a border two towns share is in both and drops out: ~200,000 corners to ~10,000).
// Rings are added one by one, as the Web walks them, and chained once.
class Outline {
  public:
    void add(const IntRing& ring);
    std::vector<IntRing> rings() const;

  private:
    std::uint32_t id(Corner c);
    std::unordered_map<std::uint64_t, std::uint32_t> ids;
    std::vector<Corner> corners;
    std::unordered_map<std::uint64_t, int> count;
    // Each edge once, in the order first seen: the Web's Map keeps that order and chains in it.
    std::vector<std::uint64_t> edges;
};
std::vector<IntRing> areaOutline(const std::vector<IntRing>& rings);
bool insideRings(const std::vector<IntRing>& rings, double x, double y);
// A point in a town to go to: the middle of its bounding box (areas.json `b`) when that is in it,
// else the mean of its outer ring's corners (src/geo/areas.ts townPoints).
LatLon townPoint(const std::array<std::int32_t, 4>& box, const std::vector<IntRing>& rings);

// A place the search finds and a map can choose (warp.ts Place).
struct Spot {
    std::string name, kind, ward, aka;
    double lat = 0, lon = 0;
};
// NFKC, lower case and no white space (ＴＯＫＹＯ → tokyo, ｶﾞ → ガ), as warp.ts folds both the query
// and the names.
std::string fold(const std::string& text);
// The query's words folded, split at any white space a full-width (an IME's) one included, before
// folding as the Web does (warp.ts searchPlaces `query.split(/\s+/)`); empty words dropped.
std::vector<std::string> searchWords(const std::string& query);
// The searchable names folded once: a query on every keystroke then folds only itself.
class Finder {
  public:
    explicit Finder(std::span<const Spot> spots);
    // Indices of the spots whose name, ward, kind or other names hold every word: names starting with
    // the first word first, then shorter names; equal ones keep the list's order.
    std::vector<int> find(const std::string& query, std::size_t limit) const;

  private:
    struct Folded {
        std::string name, hay;
        int length = 0;
    };
    std::vector<Folded> folded;
};
std::vector<int> searchPlaces(const std::vector<Spot>& spots, const std::string& query, std::size_t limit);
// The great-circle distance on the mean sphere (ellipsoid.ts haversineMeters), as the lists show it.
double haversineMeters(double lat1, double lon1, double lat2, double lon2);
// "350 m" under a kilometre, "1.2 km" from there (rounded first, so never "1000 m").
std::string distanceText(double metres);
// A place that is no listed spot as the start picker takes it: 5 decimals (about 1 m).
std::string pointValue(double lat, double lon);
} // namespace tokyo::atlas
