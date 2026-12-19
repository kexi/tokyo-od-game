#include "Atlas.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Data.hpp"
#include <algorithm>
#include <cmath>
#include <iterator>
#include <string_view>

using namespace tokyo;
using namespace tokyo::atlas;

// The rules come from the Web's files; only how they relate is held here, never a value.
static_assert(MIN_ZOOM < OPEN_ZOOM && OPEN_ZOOM < MAX_ZOOM, "広域地図 opens between the zoom limits");
static_assert(MIN_ZOOM <= START_ZOOM && START_ZOOM <= MAX_ZOOM && FOUND_ZOOM <= MAX_ZOOM,
              "the start map's zooms are ones the map can show");
constexpr bool panCoversRegions() {
    for (const auto& region : PLAY_REGIONS) {
        const auto& b = region.box;
        const bool isCovered = PAN_BOX.minLat < b.minLat && b.maxLat < PAN_BOX.maxLat &&
                               PAN_BOX.minLon < b.minLon && b.maxLon < PAN_BOX.maxLon;
        if (!isCovered)
            return false;
    }
    return true;
}
static_assert(panCoversRegions(), "the map can be moved over every play region, with a margin round them");
static_assert(std::size(START_LANDMARKS) == 2, "the two towers to start beside");

namespace {
bool near(double a, double b, double within) {
    return std::abs(a - b) <= within;
}
const View tokyoStation{35.68075, 139.76345, 14, 800, 500};

void checkProjection() {
    for (const double z : {10., 14.5, 18.})
        require(near(latAt(worldY(35.68075, z), z), 35.68075, 1e-9) &&
                    near(lonAt(worldX(139.76345, z), z), 139.76345, 1e-9),
                "a place goes to world pixels and back at any zoom");
    require(int(std::floor(worldX(139.76345, 14) / TILE)) == 14552 &&
                int(std::floor(worldY(35.68075, 14) / TILE)) == 6451,
            "東京駅 is in GSI's tile 14552/6451 at z14");
    const auto middle = toScreen(tokyoStation, tokyoStation.lat, tokyoStation.lon);
    require(middle.x == 400 && middle.y == 250, "the view's middle is the middle of the screen");
    const auto at = fromScreen(tokyoStation, 123, 456);
    const auto back = toScreen(tokyoStation, at.lat, at.lon);
    require(near(back.x, 123, 1e-6) && near(back.y, 456, 1e-6), "a screen point goes to a place and back");
}

void checkTiles() {
    auto v = tokyoStation;
    v.zoom = 14.3;
    const auto tiles = tilesInView(v);
    require(!tiles.empty(), "a view has tiles");
    float left = 1e9f, top = 1e9f, right = -1e9f, bottom = -1e9f;
    for (const auto& t : tiles) {
        require(t.z == 14, "the tiles are the level nearest the zoom");
        left = std::min(left, t.dx);
        top = std::min(top, t.dy);
        right = std::max(right, t.dx + t.size);
        bottom = std::max(bottom, t.dy + t.size);
    }
    require(left <= 0 && top <= 0 && right >= v.w && bottom >= v.h, "the tiles cover the whole screen");
    require(near(tiles.front().size, TILE * std::pow(2., .3), 1e-3), "a z14 tile is scaled up to z14.3");
    v.zoom = 14.6;
    const auto finer = tilesInView(v);
    require(!finer.empty() && finer.front().z == 15 &&
                near(finer.front().size, TILE * std::pow(2., -.4), 1e-3),
            "past half a level the finer tiles are drawn, scaled down: z15 at z14.6");
    const TileDraw tile{14, 14553, 6451, 0, 0, TILE};
    const auto part = parentPart(tile, 1);
    require(part.z == 13 && part.x == 7276 && part.y == 3225 && part.sx == TILE / 2.f &&
                part.sy == TILE / 2.f && part.size == TILE / 2.f,
            "a tile not in yet is drawn from its quarter of the tile one level up");
    const auto far = parentPart(tile, 3);
    require(far.z == 11 && far.x == 1819 && far.y == 806 && far.sx == TILE / 8.f &&
                far.sy == 3 * TILE / 8.f && far.size == TILE / 8.f,
            "three levels up, the tile is the eighth of the coarser tile at its place in it");
    const auto url = tileUrl(14, 14552, 6451);
    require(url == std::string(GSI_STD_PREFIX) + "14/14552/6451" + GSI_STD_SUFFIX,
            "a tile's address is z/x/y");
}

void checkMoves() {
    const auto at = fromScreen(tokyoStation, 650, 120);
    const auto zoomed = zoomAround(tokyoStation, 650, 120, 1.5);
    const auto p = toScreen(zoomed, at.lat, at.lon);
    require(zoomed.zoom == tokyoStation.zoom + 1.5 && near(p.x, 650, 1e-6) && near(p.y, 120, 1e-6),
            "zooming keeps the place under the wheel or the pinch where it is");
    require(zoomAround(tokyoStation, 0, 0, 20).zoom == MAX_ZOOM &&
                zoomAround(tokyoStation, 0, 0, -20).zoom == MIN_ZOOM,
            "zooming stops at the map's limits");
    const auto moved = panBy(tokyoStation, 100, -40);
    const auto followed = toScreen(moved, tokyoStation.lat, tokyoStation.lon);
    require(near(followed.x, 500, 1e-6) && near(followed.y, 210, 1e-6), "the map follows the finger");
    auto wide = tokyoStation;
    wide.zoom = MIN_ZOOM;
    const auto far = panBy(wide, -1e6, 1e6);
    require(far.lon == PAN_BOX.maxLon && far.lat == PAN_BOX.maxLat,
            "the map is not dragged far north-east of the play regions");
    const auto west = panBy(wide, 1e6, -1e6);
    require(west.lon == PAN_BOX.minLon && west.lat == PAN_BOX.minLat,
            "the map is not dragged far south-west of the play regions");
    // Zooming in toward the screen's top right pulls the middle north-east, past the box's corner.
    View corner = wide;
    corner.lat = PAN_BOX.maxLat;
    corner.lon = PAN_BOX.maxLon;
    const auto edge = zoomAround(corner, corner.w, 0, 1);
    require(edge.lat == PAN_BOX.maxLat && edge.lon == PAN_BOX.maxLon,
            "zooming at the edge keeps the map's middle in the box");
}

void checkSpots() {
    const auto b = fromScreen(tokyoStation, 410, 250);
    const LatLon spots[] = {{tokyoStation.lat, tokyoStation.lon}, b};
    require(nearestSpot(tokyoStation, spots, 408, 251) == 1 &&
                nearestSpot(tokyoStation, spots, 398, 250) == 0,
            "a tap picks the nearest dot within reach");
    require(nearestSpot(tokyoStation, spots, 400, 300) == -1, "a tap out of every dot's reach picks none");
    const LatLon twins[] = {b, b};
    require(nearestSpot(tokyoStation, twins, 410, 250) == 1,
            "of two dots at one place the later one, drawn on top, is picked");
    require(pointValue(35.6581234567, 139.7454333) == "35.65812,139.74543",
            "a tapped place is written to 5 decimals");
    require(distanceText(354) == "350 m" && distanceText(1234) == "1.2 km" && distanceText(996) == "1.0 km" &&
                distanceText(994) == "990 m",
            "distances are tens of metres under a kilometre and never 1000 m");
}

IntRing square(int x, int y, int s = 10) {
    return {{x, y}, {x + s, y}, {x + s, y + s}, {x, y + s}};
}
void checkOutline(const Catalog& catalog) {
    const auto pair = areaOutline({square(0, 0), square(10, 0)});
    require(pair.size() == 1 && pair.front().size() == 6,
            "the border two towns share drops out and the rest is one ring of six corners");
    require(areaOutline({square(0, 0), square(100, 100)}).size() == 2, "an island keeps a ring of its own");
    std::vector<IntRing> around;
    for (int x : {0, 10, 20})
        for (int y : {0, 10, 20})
            if (x != 10 || y != 10)
                around.push_back(square(x, y));
    require(areaOutline(around).size() == 2, "eight squares round an empty middle are an edge and a hole");
    require(areaOutline({square(0, 0), square(0, 0), square(0, 0), square(0, 0)}).empty() &&
                areaOutline({square(0, 0), square(0, 0), square(0, 0)}).size() == 1,
            "an edge any even number of rings have drops out, an odd number keeps it");
    size_t corners = 0, towns = 0;
    for (const auto& ring : catalog.wardOutline())
        corners += ring.size();
    for (const auto& t : catalog.towns)
        for (const auto& ring : t.corners)
            towns += ring.size();
    require(corners > 5000 && corners < 20000 && towns > 10 * corners,
            "the play area's outline is ~10,000 corners of the towns' ~200,000");
}

// areas.json's units: 1e-5°.
LatLon degrees(double x, double y) {
    return {y / 1e5, x / 1e5};
}
void checkTownPoints(const Catalog& catalog) {
    const IntRing frame = {{0, 0}, {10, 0}, {30, 0}, {30, 20}, {0, 20}};
    const IntRing hole = {{12, 8}, {18, 8}, {18, 12}, {12, 12}};
    require(insideRings({frame, hole}, 5, 5) && !insideRings({frame, hole}, 15, 10) &&
                !insideRings({frame, hole}, 35, 10) && insideRings({frame}, 15, 10),
            "a point is in a town inside its outer ring and out of its holes");
    const auto rectangle = townPoint({0, 0, 41, 10}, {{{0, 0}, {41, 0}, {41, 10}, {0, 10}}});
    require(rectangle.lat == degrees(21, 5).lat && rectangle.lon == degrees(21, 5).lon,
            "a town is gone to at its box's middle when that is in it, a half rounded up as Math.round");
    // The middle (20, 15) is in the cut-out corner, strictly: the mean of the six corners is taken.
    const auto bent = townPoint({0, 0, 40, 30}, {{{0, 0}, {40, 0}, {40, 10}, {10, 10}, {10, 30}, {0, 30}}});
    require(near(bent.lon, 100. / 6 / 1e5, 1e-15) && near(bent.lat, 80. / 6 / 1e5, 1e-15),
            "an L-shaped town whose box's middle is outside it is gone to at its outer ring's mean");
    // The middle (15, 10) is in the hole; the outer ring's mean (14, 8) is neither it nor every ring's.
    const auto holed = townPoint({0, 0, 30, 20}, {frame, hole});
    require(holed.lat == degrees(14, 8).lat && holed.lon == degrees(14, 8).lon,
            "a town whose box's middle is in its hole is gone to at its outer ring's mean, holes left out");

    // The real towns, against areas.json and the catalog's own test on the projected rings, which
    // shares no code with insideRings.
    const auto areas = readJson(catalog.root / "data" / "areas.json");
    const auto& rows = areas.at("towns");
    require(rows.size() == catalog.towns.size(), "every town of areas.json is in the catalog");
    size_t moved = 0, inside = 0;
    for (size_t i = 0; i < rows.size(); ++i) {
        const auto& t = catalog.towns[i];
        const auto& b = rows[i].at("b");
        const double x0 = b.at(0), y0 = b.at(1), x1 = b.at(2), y1 = b.at(3);
        const auto low = degrees(x0, y0), high = degrees(x1, y1);
        const bool isInBox = t.point.lat >= low.lat && t.point.lat <= high.lat && t.point.lon >= low.lon &&
                             t.point.lon <= high.lon;
        require(isInBox, "every town's point to go to is within its bounding box");
        const auto middle = degrees(std::floor((x0 + x1) / 2 + .5), std::floor((y0 + y1) / 2 + .5));
        const bool isMiddle = t.point.lat == middle.lat && t.point.lon == middle.lon;
        const bool isMiddleInTown = catalog.town(project(middle.lon, middle.lat)) == &t;
        require(isMiddle == isMiddleInTown,
                "a town is gone to at its box's middle exactly when that middle is in the town");
        moved += !isMiddle;
        inside += catalog.town(project(t.point.lon, t.point.lat)) != nullptr;
    }
    require(moved > 0 && moved < rows.size() / 10, "a few towns, bent or holed, are gone to elsewhere");
    require(inside > catalog.towns.size() * 97 / 100, "nearly every town's point to go to is in a town");
}

void checkRegions(const Catalog& catalog) {
    for (const auto& region : PLAY_REGIONS) {
        const auto& b = region.box;
        require(inPlayRegions((b.minLat + b.maxLat) / 2, (b.minLon + b.maxLon) / 2) &&
                    inPlayRegions(b.minLat, b.minLon) && inPlayRegions(b.maxLat, b.maxLon),
                "a play region's box holds its middle and its edges");
    }
    require(!inPlayRegions(PAN_BOX.minLat, PAN_BOX.minLon) && !inPlayRegions(PAN_BOX.maxLat, PAN_BOX.maxLon),
            "the map's pan limit is out of every play region");
    auto outer = PLAY_REGIONS[0].box;
    for (const auto& region : PLAY_REGIONS) {
        outer.minLat = std::min(outer.minLat, region.box.minLat);
        outer.maxLat = std::max(outer.maxLat, region.box.maxLat);
        outer.minLon = std::min(outer.minLon, region.box.minLon);
        outer.maxLon = std::max(outer.maxLon, region.box.maxLon);
    }
    require(near(outer.minLat - PAN_BOX.minLat, PAN_LAT_MARGIN, 1e-9) &&
                near(PAN_BOX.maxLat - outer.maxLat, PAN_LAT_MARGIN, 1e-9) &&
                near(outer.minLon - PAN_BOX.minLon, PAN_LON_MARGIN, 1e-9) &&
                near(PAN_BOX.maxLon - outer.maxLon, PAN_LON_MARGIN, 1e-9),
            "the pan limit is the outermost regions' edges and the margin of each axis, as boxAround");
    for (const auto& tower : START_LANDMARKS)
        require(inPlayRegions(tower.lat, tower.lon), "the towers to start beside are in a play region");
    for (const auto& entrance : START_ENTRANCES)
        require(inPlayRegions(entrance.lat, entrance.lon), "the entrances to start at are in a play region");
    for (const auto& station : START_STATIONS) {
        const auto* town = catalog.town(project(station.lon, station.lat));
        require(inPlayRegions(station.lat, station.lon) && town && town->ward == station.ward,
                "a station of another region to start at is in a town of its ward");
    }
}

void checkSearch() {
    const std::vector<Spot> spots = {
        {"新東京ビル", "ビル", "千代田区", ""},
        {"東京駅前広場", "広場", "千代田区", ""},
        {"東京", "駅", "千代田区", ""},
        {"芝公園四丁目", "町丁", "港区", ""},
        {"芝公園前", "交差点", "千代田区", ""},
        {"Ｔｏｋｙｏ Ｇａｔｅ", "門", "港区", ""},
        {"港の見える丘", "公園", "中央区", "Minato Hill"},
    };
    using Names = std::vector<std::string>;
    const auto namesIn = [](const std::vector<Spot>& list, const std::vector<int>& found) {
        Names out;
        out.reserve(found.size());
        for (const int i : found)
            out.push_back(list[size_t(i)].name);
        return out;
    };
    const auto names = [&](const std::vector<int>& found) { return namesIn(spots, found); };
    require(names(searchPlaces(spots, "東京", 8)) == Names{"東京", "東京駅前広場", "新東京ビル"},
            "names starting with the query come first, shorter ones before longer");
    require(searchPlaces(spots, "ＴＯＫＹＯ", 8) == searchPlaces(spots, "tokyo", 8) &&
                names(searchPlaces(spots, "tokyo", 8)) == Names{"Ｔｏｋｙｏ Ｇａｔｅ"},
            "full-width and half-width letters find the same names");
    require(fold("ｶﾞｰﾃﾞﾝ") == "ガーデン" && fold("ﾌﾟｰﾙ") == "プール",
            "half-width kana with a voiced mark fold to the one full-width kana, as NFKC has it");
    const std::vector<Spot> kana = {{"港ガーデン", "庭園", "港区", ""}, {"芝プール", "プール", "港区", ""}};
    require(namesIn(kana, searchPlaces(kana, "ｶﾞｰﾃﾞﾝ", 8)) == Names{"港ガーデン"} &&
                namesIn(kana, searchPlaces(kana, "ﾌﾟｰﾙ", 8)) == Names{"芝プール"},
            "a half-width query with voiced marks finds the full-width names");
    // Listed against the expected order, so the stable sort cannot pass it for free; by UTF-8 bytes
    // it would be abcd, 東京, 𠮷田, 東京都, by code points 𠮷田 before 東京.
    const std::vector<Spot> mixed = {
        {"abcd", "x", "", ""}, {"東京都", "x", "", ""}, {"𠮷田", "x", "", ""}, {"東京", "x", "", ""}};
    require(namesIn(mixed, searchPlaces(mixed, "x", 8)) == Names{"東京", "東京都", "𠮷田", "abcd"},
            "names rank by their length in UTF-16 units, as JavaScript's length counts");
    require(names(searchPlaces(spots, "港区 芝公園", 8)) == Names{"芝公園四丁目"} &&
                searchPlaces(spots, "港区　芝公園", 8) == searchPlaces(spots, "港区 芝公園", 8),
            "a ward and a town parted by a space, a full-width one too, narrow the search");
    require(names(searchPlaces(spots, "交差点", 8)) == Names{"芝公園前"}, "a kind's word finds it");
    require(names(searchPlaces(spots, "hill", 8)) == Names{"港の見える丘"}, "another name finds a place");
    const std::vector<Spot> twins = {{"甲", "a", "", ""}, {"乙", "a", "", ""}, {"丙", "a", "", ""}};
    require(searchPlaces(twins, "a", 2) == std::vector<int>{0, 1},
            "the limit cuts the list and ties keep its order");
    require(searchPlaces(spots, " 　 ", 8).empty(), "a query of spaces finds nothing");
}

void checkCatalog(const Catalog& catalog) {
    const auto pois = readJson(catalog.root / "data" / "pois.json");
    require(catalog.poiCount == pois.at("items").size() && catalog.poiCount < catalog.places.size(),
            "the open-data spots come first, the destinations after them");
    require(catalog.categories.size() == pois.at("categories").size(), "every spot category is kept");
    for (const auto& c : catalog.categories)
        require(!c.label.empty() && c.color != 0, "a spot category has its name and dot colour");
    for (size_t i = 0; i < catalog.poiCount; ++i) {
        const auto& category = catalog.places[i].category;
        const bool isKnown = std::any_of(catalog.categories.begin(), catalog.categories.end(),
                                         [&](const auto& c) { return c.id == category; });
        require(isKnown, "every open-data spot is in a category with a colour");
    }
    for (const auto& t : catalog.towns)
        require(!t.local.empty() && t.name == t.ward + t.local && t.corners.size() == t.rings.size(),
                "a town keeps its own name and its exact rings beside the projected ones");
    for (const auto& tower : START_LANDMARKS) {
        const auto at = project(tower.lon, tower.lat);
        const bool isLandmark =
            std::any_of(catalog.landmarks.begin(), catalog.landmarks.end(), [&](const auto& l) {
                return l.location.name == tower.name && distance(l.location.p, at) < 50;
            });
        require(isLandmark, "a tower to start beside is a landmark the game draws there");
    }
    const auto hasEmoji = [](std::string_view text) {
        return !text.empty() && (static_cast<unsigned char>(text[0]) >> 3) == 30;
    };
    // Any other 4-byte character left in a text stops the build (AtlasRules.cmake).
    require(!hasEmoji(text::startMap_open) && !hasEmoji(text::wideMap_setDestination),
            "the buttons' words drop the Web's emoji, which the HUD font does not draw");
    require(std::string_view(text::warp_kind_xwEntrance).find("{operator}") == std::string_view::npos,
            "the entrances' kind names the 都市高速, not a placeholder");
}
} // namespace

void checkAtlas(const Catalog& catalog) {
    checkProjection();
    checkTiles();
    checkMoves();
    checkSpots();
    checkOutline(catalog);
    checkTownPoints(catalog);
    checkRegions(catalog);
    checkSearch();
    checkCatalog(catalog);
}
