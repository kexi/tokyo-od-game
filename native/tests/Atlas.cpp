#include "Atlas.hpp"
#include "AtlasTiles.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Data.hpp"
#include "Game.hpp"
#include "Overlay.hpp"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <functional>
#include <iterator>
#include <set>
#include <string_view>
#include <unistd.h>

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
        // The departure list (X, the API's warp start) holds it too, at the Web's point.
        const auto listed = std::find_if(catalog.starts.begin(), catalog.starts.end(),
                                         [&](const Place& p) { return p.name == station.name; });
        require(listed != catalog.starts.end() && listed->category == "station" &&
                    distance(listed->p, project(station.lon, station.lat)) < .01f &&
                    listed->alias == station.ward,
                "a station of another region to start at is in the departure list at the Web's point");
    }
    // The first nine keep their numbers (the save's start, the scenarios' warp start).
    require(catalog.starts.size() == 9 + std::size(START_STATIONS) && catalog.starts[8].name == "芝公園",
            "the other regions' stations come after the nine listed departures");
    // request.schema.json's `start` (warp, route) reaches the last departure and no further.
    const auto request = readJson(catalog.root / "schemas" / "request.schema.json");
    int bounds = 0, points = 0;
    const std::function<void(const Json&)> visit = [&](const Json& node) {
        if (node.is_object()) {
            const auto start = node.find("start");
            const bool isStart = start != node.end() && start->is_object() && start->contains("maximum");
            if (isStart) {
                require(start->at("maximum").get<int>() == int(catalog.starts.size()) - 1,
                        "the request schema's start index stops at the last departure");
                ++bounds;
            }
            // Its lat and lon (warp, route) reach wherever the start map can pan: every play region.
            const auto lat = node.find("lat"), lon = node.find("lon");
            const bool isPoint = isStart && lat != node.end() && lon != node.end() && lat->is_object() &&
                                 lon->is_object() && lat->contains("maximum") && lon->contains("maximum");
            if (isPoint) {
                require(lat->at("minimum").get<double>() <= PAN_BOX.minLat &&
                            lat->at("maximum").get<double>() >= PAN_BOX.maxLat &&
                            lon->at("minimum").get<double>() <= PAN_BOX.minLon &&
                            lon->at("maximum").get<double>() >= PAN_BOX.maxLon,
                        "the request schema's lat and lon hold the start map's pan box");
                ++points;
            }
        }
        if (node.is_structured())
            for (const auto& child : node)
                visit(child);
    };
    visit(request);
    require(bounds == 2 && points == 2, "the request schema bounds start and the point in warp and route");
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

// 06-2: the fetch split, the tile store, the tap judgement and スタート地点を地図で選ぶ on the Game.
namespace {
fs::path scratchFolder(const char* name) {
    auto folder = fs::temp_directory_path() / ("tod-atlas-" + std::to_string(::getpid()) + "-" + name);
    fs::remove_all(folder);
    fs::create_directories(folder);
    return folder;
}
void checkFetch() {
    const auto folder = scratchFolder("fetch");
    const string kept = "https://example.invalid/kept", lost = "https://example.invalid/lost";
    {
        Fetch writer(folder);
        std::ofstream(writer.snapshot(kept), std::ios::binary) << "saved";
    }
    Fetch survey(folder, true), map(folder, true);
    const auto bytes = survey.get(kept);
    require(string(bytes.begin(), bytes.end()) == "saved" && !survey.missing,
            "a replay returns the response frozen under the URL's name");
    bool threw = false;
    try {
        map.get(lost);
    } catch (const std::exception&) {
        threw = true;
    }
    require(threw && map.missing, "a replay without the response fails and says the snapshot is incomplete");
    require(!survey.missing,
            "a map tile missing from a replay does not mark the survey's snapshot incomplete");
    fs::remove_all(folder);
}
void checkTileStore() {
    const auto folder = scratchFolder("tiles");
    const TileDraw a{14, 14552, 6451, 0, 0, 256}, b{14, 14553, 6451, 256, 0, 256},
        c{14, 14552, 6452, 0, 256, 256}, missing{14, 14553, 6452, 256, 256, 256};
    {
        Fetch writer(folder);
        Picture square{2, 2, Bytes(16, 200)};
        for (const auto& t : {a, b, c})
            writeImage(writer.snapshot(tileUrl(t.z, t.x, t.y)), square);
    }
    using Clock = AtlasTiles::Clock;
    AtlasTiles tiles(folder, true, 3, 1);
    const auto soon = [] { return Clock::now() + std::chrono::seconds(10); };
    require(tiles.wait(std::array{a}, soon()) && tiles.image(a.z, a.x, a.y) != nullptr &&
                tiles.counts(std::array{a}).loaded == 1,
            "a tile asked for and waited on is drawn");
    require(tiles.wait(std::array{missing}, soon()) && tiles.counts(std::array{missing}).failed == 1 &&
                !tiles.image(missing.z, missing.x, missing.y),
            "a tile that cannot be had counts as failed and draws nothing");
    const auto before = tiles.generation();
    tiles.request(std::array{missing});
    tiles.wait(std::array{missing}, Clock::now() + std::chrono::milliseconds(300));
    require(tiles.generation() == before, "a failed tile is not asked for again while it is held");
    require(tiles.wait(std::array{b}, soon()) && tiles.held() == 3, "the store holds up to its limit");
    require(tiles.wait(std::array{c}, soon()) && tiles.held() == 3 && !tiles.image(a.z, a.x, a.y) &&
                tiles.image(b.z, b.x, b.y) && tiles.image(c.z, c.x, c.y),
            "over the limit the tile asked for first goes, whether or not it is drawn now");
    fs::remove_all(folder);
}
void checkPress() {
    Press still{100, 100, 0};
    require(!still.move(106, 105) && still.tap(799),
            "a press that stays within 8 px and lets go in time is a tap");
    require(!still.tap(800), "a press held 800 ms or longer is no tap");
    Press drag{100, 100, 0};
    require(!drag.move(108, 100) && drag.move(109, 100) && drag.move(100, 100) && !drag.tap(10),
            "past 8 px it pans from then on and is never a tap, even back where it began");
}
int dotAt(const Game& game, double lat, double lon) {
    const auto& m = game.mapScreen;
    for (size_t i = 0; i < m.marks.size(); ++i)
        if (m.places[i].lat == lat && m.places[i].lon == lon)
            return int(i);
    return -1;
}
void checkStartPicking(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.action(Action::StartMap);
    const auto& m = game.mapScreen;
    require(game.screen == Screen::StartMap && game.previous == Screen::Title && m.view.zoom == START_ZOOM &&
                m.chosen && m.chosen->name == catalog.starts.front().name && m.chosen->current,
            "the map opens on the start in force, chosen, at the start zoom");
    require(!game.editing(), "keys go to the map, not to a text field, until the search is clicked");
    game.layMap(800, 500);
    // A station's dot: within 18 px it is the station, at its own coordinates; just beyond, it is not.
    size_t station = 0;
    while (station < catalog.poiCount && catalog.places[station].category != "station")
        ++station;
    require(station < catalog.poiCount, "the open data has stations");
    const auto geo = unproject(catalog.places[station].p);
    const int dot = dotAt(game, geo.lat, geo.lon);
    require(dot >= 0 && m.marks[dot] == MapScreen::Mark::Station, "every open-data station is a dot");
    game.mapCentre(geo.lat, geo.lon, MAX_ZOOM);
    game.mapTap(400 + 12, 250 + 12);
    require(m.chosen && m.chosen->name == catalog.places[station].name && m.chosen->lat == geo.lat &&
                m.chosen->lon == geo.lon && m.message.empty(),
            "a tap within reach of a station's dot chooses the station at the dot's place");
    game.mapTap(400 + 13, 250 + 13);
    require(m.chosen && m.chosen->name != catalog.places[station].name, "a tap beyond 18 px is not the dot");
    // The sea off 13 号地: no town, so nothing is chosen and the player is told why.
    game.mapCentre(35.62, 139.80, 14);
    game.mapTap(400, 250);
    require(!m.chosen && m.message == text::startMap_outside,
            "a tap on the sea chooses nothing and says why");
    // A town's own point, away from every dot: named by its ward and town, at 5 decimals.
    const Town* picked = nullptr;
    for (const auto& town : catalog.towns) {
        if (catalog.town(project(town.point.lon, town.point.lat)) != &town)
            continue;
        game.mapCentre(town.point.lat, town.point.lon, MAX_ZOOM);
        const std::span<const Spot> dots(m.places.data(), m.marks.size());
        if (nearestSpot(m.view, dots, 400, 250) >= 0)
            continue;
        picked = &town;
        break;
    }
    require(picked != nullptr, "some town's point is clear of the dots");
    game.mapTap(400, 250);
    const auto at = fromScreen(m.view, 400, 250);
    require(m.chosen && m.chosen->name == picked->ward + picked->local &&
                m.chosen->value == pointValue(at.lat, at.lon),
            "a tap in a town names the ward and the town and keeps the place to 5 decimals");
    // Search: the first place found is chosen, the map goes there and zooms in to at least 15.
    game.mapScreen.searching = true;
    game.setQuery("東京タワー");
    require(!m.results.empty() && m.places[m.results.front()].name == START_LANDMARKS[0].label,
            "the search finds the tower first");
    game.mapZoom(-6);
    game.action(Action::Accept);
    require(m.chosen && m.chosen->name == START_LANDMARKS[0].label && m.view.zoom >= FOUND_ZOOM &&
                near(m.view.lat, START_LANDMARKS[0].lat, 1e-9) && !m.searching && m.results.empty(),
            "choosing the first found moves the map there, zoomed to at least 15, and closes the search");
    game.action(Action::StartHere);
    require(game.screen == Screen::Title && game.home.name == START_LANDMARKS[0].label && game.relocation &&
                game.startPoint && game.startPoint->lat == START_LANDMARKS[0].lat,
            "starting there from the title moves the start and stays on the title");
}
void checkUntouchedStart(const Catalog& catalog, const City& city) {
    // A place picked from the search list (start 0, another home): opening the map and starting
    // without choosing again keeps that place, not the listed start 0 (東京駅).
    Game game(catalog, city);
    const auto& elsewhere = catalog.places.at(catalog.poiCount);
    game.departFrom(elsewhere);
    game.action(Action::StartMap);
    require(game.mapScreen.chosen && game.mapScreen.chosen->name == elsewhere.name,
            "the map opens on the start in force, whatever list it came from");
    game.action(Action::StartHere);
    require(game.home.name == elsewhere.name && game.start == 0 && !game.startPoint && game.relocation &&
                distance(game.relocation->p, elsewhere.p) < .01f,
            "starting at the untouched choice starts at the start in force again");
    Game saved(catalog, city);
    saved.departFrom({project(139.74798, 35.65494), "港区芝公園四丁目 付近", "point", ""}, 0,
                     LatLon{35.65494, 139.74798});
    saved.action(Action::StartMap);
    saved.action(Action::StartHere);
    require(saved.startPoint && saved.startPoint->lat == 35.65494 &&
                saved.home.name == "港区芝公園四丁目 付近",
            "starting again at a map start keeps it to be saved");
    saved.dropStart(saved.home.p);
    require(!saved.startPoint && saved.home.name == catalog.starts.front().name,
            "a map start with no road nearby falls back to the listed start");
}
void checkStartSaving(const Catalog& catalog, const City& city) {
    const auto folder = scratchFolder("save");
    const auto path = folder / "drive.json";
    const auto savedAs = [&](std::optional<LatLon> point) {
        Game before(catalog, city);
        before.startPoint = point;
        before.save(path);
        Game after(catalog, city);
        after.restore(path);
        return after;
    };
    size_t station = 0;
    while (catalog.places[station].category != "station")
        ++station;
    const auto geo = unproject(catalog.places[station].p);
    require(savedAs(LatLon{geo.lat, geo.lon}).home.name == catalog.places[station].name,
            "a start saved at a station comes back as the station");
    const auto& tower = START_LANDMARKS[1];
    const auto atTower = savedAs(LatLon{tower.lat, tower.lon});
    require(atTower.home.name == tower.label && atTower.relocation,
            "a start saved at a tower comes back as the tower");
    const auto& entrance = START_ENTRANCES[0];
    require(savedAs(LatLon{entrance.lat, entrance.lon}).home.name == entrance.name,
            "a start saved at an entrance comes back as the entrance");
    const auto point = savedAs(LatLon{35.65494, 139.74798});
    const string near = point.home.name;
    require(near.size() > 6 && near.ends_with("付近") && point.startPoint,
            "any other place comes back as near its town");
    const auto outside = savedAs(LatLon{35.2, 139.2});
    require(outside.home.name == catalog.starts.front().name && !outside.startPoint,
            "a start outside the play area falls back to the default");
    std::ofstream(path) << R"({"version": 1, "start": 2})";
    Game old(catalog, city);
    old.restore(path);
    require(old.start == 2 && old.home.name == catalog.starts[2].name && !old.startPoint,
            "a save from before the map keeps its listed start");
    fs::remove_all(folder);
}
void checkDeparture(const Catalog& catalog, const City& city) {
    Game listed(catalog, city), direct(catalog, city);
    listed.action(Action::Warp);
    listed.action(Action::Click, 1);
    direct.departFrom(catalog.starts[1], 1);
    require(listed.home.name == direct.home.name && listed.start == direct.start && listed.relocation &&
                direct.relocation && listed.relocation->name == direct.relocation->name &&
                !listed.startPoint && !listed.mission && !listed.walking && !listed.parked &&
                listed.screen == Screen::Title,
            "starting from the list and from the map's listed spot leave the same game");
    listed.screen = Screen::Credits;
    require(listed.rows() == int(creditLines(catalog).size()),
            "the credits scroll over as many lines as drawn");
}
} // namespace

void checkStartMap(const Catalog& catalog, const City& city) {
    checkFetch();
    checkTileStore();
    checkPress();
    checkStartPicking(catalog, city);
    checkUntouchedStart(catalog, city);
    checkStartSaving(catalog, city);
    checkDeparture(catalog, city);
}

// 06-3: 広域地図 (wideMap.ts) on the Game.
namespace {
Spot wideSpot(const char* name, double lat, double lon) {
    return {name, "test", "", "", lat, lon};
}
void checkWideSpots() {
    // tests/wideMap.test.ts: a station from z12, a café from z15, a tower from z10.
    const std::array spots{wideSpot("東京", 35.68124, 139.76712), wideSpot("喫茶店", 35.6813, 139.7672),
                           wideSpot("東京タワー", 35.65858, 139.74543)};
    const std::array<SpotStyle, 3> styles{SpotStyle{0, 4, 12}, SpotStyle{0, 4, 15}, SpotStyle{0, 4, 10}};
    const auto drawn = [&](double zoom) {
        string names;
        for (size_t i = 0; i < spots.size(); ++i)
            if (drawnAt(styles[i], zoom))
                names += spots[i].name + ",";
        return names;
    };
    require(
        drawn(10) == "東京タワー," && drawn(13) == "東京,東京タワー," &&
            drawn(15) == "東京,喫茶店,東京タワー,",
        "the open-data spots are drawn only zoomed in, the stations from z12, the landmarks from the widest");
    const View far{35.68, 139.76, 13, 800, 600};
    const auto cafe = toScreen(far, spots[1].lat, spots[1].lon);
    require(spotAt(far, spots, styles, cafe.x, cafe.y) == 0,
            "a tap on a dot not drawn at the zoom picks the drawn station beside it");
    View zoomed = far;
    zoomed.lat = spots[1].lat;
    zoomed.lon = spots[1].lon;
    zoomed.zoom = 18;
    const auto close = toScreen(zoomed, spots[1].lat, spots[1].lon);
    require(spotAt(zoomed, spots, styles, close.x, close.y) == 1, "zoomed in, the café's own dot is picked");
    require(spotAt(far, spots, styles, 5, 5) == -1, "a tap nowhere near a drawn dot picks nothing");
    for (const bool ccd : {false, true})
        require(keyAction(31, ccd, true) == Action::WideMap && keyAction(31, ccd) == Action::MiniMap,
                "Shift+O opens 広域地図 and O alone the small map, in both layouts");
    // The lists' distance is the Web's sphere: 東京 to 東京タワー as haversineMeters gives it.
    const double metres = haversineMeters(35.68124, 139.76712, 35.65858, 139.74543);
    require(near(metres, 3191.8333036362287, 1e-6) && distanceText(metres) == "3.2 km",
            "a place's distance is the great circle on the mean sphere, written as the lists write it");
}
void checkWideOpening(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.action(Action::WideMap);
    require(game.screen == Screen::Title, "広域地図 does not open from the title");
    game.action(Action::Start);
    game.action(Action::WideMap);
    const auto& m = game.mapScreen;
    const auto car = unproject(game.position());
    require(game.screen == Screen::WideMap && game.previous == Screen::Road && m.wide &&
                m.view.zoom == OPEN_ZOOM && near(m.view.lat, car.lat, 1e-9) &&
                near(m.view.lon, car.lon, 1e-9) && !m.chosen && game.query.empty() && !game.playing(),
            "it opens on the car at the opening zoom, nothing chosen, the game held under it");
    game.layMap(800, 500);
    game.mapZoom(-OPEN_ZOOM + MIN_ZOOM);
    int landmarks = 0;
    for (const auto& l : catalog.landmarkSpots) {
        const auto p = toScreen(m.view, l.lat, l.lon);
        landmarks += int(p.x >= 0 && p.y >= 0 && p.x <= 800 && p.y <= 500);
    }
    require(game.mapSpotsShown() == landmarks && landmarks > 0, "at z10 the landmarks alone are drawn");
    game.action(Action::Back);
    require(game.screen == Screen::Road, "Back from the map goes back to the road");
    game.action(Action::Pause);
    game.action(Action::StartMap);
    require(game.mapScreen.view.zoom == START_ZOOM, "the start map keeps its own zoom");
    game.action(Action::Back);
    game.action(Action::WideMap);
    require(game.screen == Screen::WideMap && game.previous == Screen::Paused && m.view.zoom == MIN_ZOOM,
            "reopened (from the pause), it is at the zoom it was left at, whatever the start map did");
    game.action(Action::Back);
    require(game.screen == Screen::Paused, "Back goes back to the pause it was opened from");
}
void checkWideChoices(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.action(Action::Start);
    game.action(Action::Pause);
    game.action(Action::WideMap);
    game.layMap(800, 500);
    auto& m = game.mapScreen;
    const auto& tower = catalog.landmarkSpots.front();
    game.action(Action::SetDestination);
    require(game.screen == Screen::WideMap && !game.mission,
            "with nothing chosen the destination does nothing");
    game.mapCentre(tower.lat, tower.lon, 16);
    game.mapTap(400, 250);
    require(m.chosen && m.chosen->name == tower.name, "a tap on a landmark's dot chooses it");
    game.action(Action::SetDestination);
    require(game.screen == Screen::Paused && game.mission && game.mission->destination.name == tower.name &&
                game.mission->seconds == 0 &&
                distance(game.mission->destination.p, project(tower.lon, tower.lat)) < .1f,
            "the destination is the place chosen, untimed, and a pause it was opened from stays");
    // ここへ移動: the car goes, 自宅 and the guidance stay; walking and the pilot end.
    game.action(Action::Resume);
    game.walking = true;
    game.automatic = true;
    const auto homeName = game.home.name;
    const auto homeAt = game.home.p;
    game.action(Action::WideMap);
    game.mapCentre(35.6713, 139.7661, MAX_ZOOM);
    game.mapTap(400, 250);
    require(m.chosen && m.chosen->kind == text::wideMap_kind_point && m.chosen->name == "中央区銀座四丁目",
            "a tap in a town picks the point, named by its ward and town");
    game.action(Action::WarpHere);
    require(game.screen == Screen::Road && game.relocation && game.relocation->name == "中央区銀座四丁目" &&
                game.home.name == homeName && game.home.p == homeAt && !game.walking && !game.automatic &&
                game.mission && game.mission->destination.name == tower.name,
            "ここへ移動 relocates the car and keeps 自宅 and the guidance, ending the walk and the pilot");
    // In a taxi nothing moves.
    Game riding(catalog, city);
    riding.action(Action::Start);
    riding.parked = riding.driver;
    riding.warpTo({project(139.7661, 35.6713), "銀座", "point", ""});
    require(!riding.relocation && riding.parked && riding.notice == text::toast_warpInTaxi,
            "in a taxi ここへ移動 only says it cannot");
    // A relocation elsewhere that finds no road leaves a map start as it is.
    Game started(catalog, city);
    started.departFrom({project(139.74798, 35.65494), "港区芝公園四丁目 付近", "point", ""}, 0,
                       LatLon{35.65494, 139.74798});
    started.dropStart(project(139.7661, 35.6713));
    require(started.startPoint && started.home.name == "港区芝公園四丁目 付近",
            "a failed ここへ移動 does not drop the start chosen on the map");
    // The sea: nothing chosen and the Web's sentence.
    game.action(Action::WideMap);
    game.mapCentre(35.62, 139.80, 16);
    game.mapTap(400, 250);
    require(!m.chosen && m.message == text::wideMap_outside, "a tap on the sea chooses nothing and says why");
}
void checkWidePlaces(const Catalog& catalog) {
    const auto& list = catalog.warpPlaces;
    const auto count = [&](const char* kind) {
        return std::count_if(list.begin(), list.end(), [&](const Spot& s) { return s.kind == kind; });
    };
    const auto police = readJson(catalog.root / "data" / "police.json");
    require(count(text::warp_kind_policeStation) == std::ptrdiff_t(police.at("stations").size()) &&
                count(text::warp_kind_licenseCenter) == std::ptrdiff_t(police.at("centres").size()),
            "every police station and licence centre of police.json can be searched");
    std::set<string> wards;
    for (const auto& s : list)
        if (s.kind == text::warp_kind_ward)
            wards.insert(s.name);
    require(wards.size() == 23 && wards.contains("千代田区") && wards.contains("江戸川区"),
            "the 23 wards can be searched, each at its spots' middle");
    for (const auto& s : list)
        for (const auto& word : catalog.operatorWords)
            require(s.name.find(word) == string::npos && s.aka.find(word) == string::npos,
                    "no place's name keeps an operator's real name (AGENTS.md)");
    require(std::count_if(list.begin(), list.end(),
                          [](const Spot& s) { return s.kind == text::warp_kind_landmark; }) ==
                std::ptrdiff_t(catalog.landmarkSpots.size()),
            "the landmarks are searched as the 移動 list has them");
    const auto bridge = std::find_if(catalog.landmarkSpots.begin(), catalog.landmarkSpots.end(),
                                     [](const Spot& s) { return s.name == "レインボーブリッジ"; });
    require(bridge != catalog.landmarkSpots.end() && near(bridge->lat, 35.6391198, 1e-9),
            "a landmark with warpAt is gone to there, not at its model");
    Finder finder(list);
    const auto found = finder.find("丸の内 警察署", SEARCH_LIMIT);
    require(!found.empty() && list[found.front()].name == "丸の内警察署",
            "a police station is found by its name");
}
bool offers(const Overlay& ui, Action action) {
    return std::any_of(ui.regions().begin(), ui.regions().end(),
                       [&](const Button& b) { return b.action == action; });
}
void checkWideScreen(const Catalog& catalog, const City& city) {
    Game game(catalog, city);
    game.action(Action::Start);
    game.action(Action::Pause);
    require(keyPassed(game, keyAction(31, game.prefs.ccd, true)),
            "the desktop passes Shift+O on from the pause, so it opens 広域地図 there too");
    Overlay ui;
    ui.draw(game, 1920, 1080);
    require(offers(ui, Action::WideMap), "the pause offers 広域地図");
    // As the desktop does: a click on the pause's button opens it.
    const auto& buttons = ui.regions();
    const auto button = std::find_if(buttons.begin(), buttons.end(),
                                     [](const Button& b) { return b.action == Action::WideMap; });
    const auto canvas = ui.canvas();
    ui.activate(game, button->bounds.midX() / canvas.w, button->bounds.midY() / canvas.h);
    require(game.screen == Screen::WideMap && game.previous == Screen::Paused,
            "the pause's button opens the map");
    require(!keyPassed(game, Action::WideMap) && !keyPassed(game, Action::Warp) &&
                keyPassed(game, Action::Back),
            "on the map the desktop swallows the keys of other pages and passes the ones that leave it");
    ui.draw(game, 1920, 1080);
    require(offers(ui, Action::MapHere) && !offers(ui, Action::SetDestination) &&
                !offers(ui, Action::WarpHere),
            "◎ is always there; the two ways on cannot be pressed until a place is chosen");
    const auto [w, h] = ui.atlasSize();
    game.layMap(w, h);
    const auto& tower = catalog.landmarkSpots.front();
    game.mapCentre(tower.lat, tower.lon, 16);
    game.mapTap(w / 2, h / 2);
    ui.draw(game, 1920, 1080);
    require(offers(ui, Action::SetDestination) && offers(ui, Action::WarpHere),
            "a chosen place enables both");
    for (const auto& b : ui.regions())
        require(b.bounds.x >= 0 && b.bounds.y >= 0 && b.bounds.x + b.bounds.w <= canvas.w &&
                    b.bounds.y + b.bounds.h <= canvas.h,
                "every control of the map fits the virtual canvas");
    const auto go = std::find_if(ui.regions().begin(), ui.regions().end(),
                                 [](const Button& b) { return b.action == Action::SetDestination; });
    ui.activate(game, go->bounds.midX() / canvas.w, go->bounds.midY() / canvas.h);
    require(game.mission && game.mission->destination.name == tower.name && game.screen == Screen::Paused,
            "a click on ここを目的地にする sets the destination and goes back to the pause");
    // Characters, each as wide as the type at most (full-width kana and kanji), so the hint's width
    // here is the most it can take.
    const auto glyphs = [](std::string_view text) {
        return std::count_if(text.begin(), text.end(), [](char c) { return (c & 0xc0) != 0x80; });
    };
    const float hintWidth = glyphs(text::wideMap_hint) * 14.f;
    for (const auto [width, height] : {std::pair{1920, 1080}, {1512, 982}, {1440, 1080}, {1100, 860}}) {
        const auto size = logicalSize(width, height);
        const auto layout = atlasLayout(size.w, size.h, true);
        require(layout.chosen.w >= hintWidth,
                "広域地図's chosen line holds the whole hint unsqueezed on 16:9, 16:10 and 4:3 windows");
        require(layout.chosen.y >= layout.go.y + layout.go.h &&
                    layout.chosen.y + layout.chosen.h <= layout.map.y,
                "the line lies between the toolbar and the map, over neither");
    }
}
} // namespace

void checkWideMap(const Catalog& catalog, const City& city) {
    checkWideScreen(catalog, city);
    checkWideSpots();
    checkWideOpening(catalog, city);
    checkWideChoices(catalog, city);
    checkWidePlaces(catalog);
}
