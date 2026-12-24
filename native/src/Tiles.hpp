#pragma once
#include "Arrival.hpp"
#include "City.hpp"
#include "FarGround.hpp"
#include "FarSkyline.hpp"
#include "Ground.hpp"
#include "Tide.hpp"
#include <functional>
#include <future>
#include <stop_token>

namespace tokyo {
constexpr float roadHorizon = 1250;
vector<Tile> outerRoadTiles(Point center);
Ring tileWaterRing(Tile tile, Ring normalized);
vector<Ring> roadFragments(Tile tile, std::span<const Ring> normalized);
Block decodeVectorTile(Tile tile, std::span<const uint8_t> bytes);
DEM decodeTerrain(Tile tile, std::span<const uint8_t> bytes);
// The same tile's 256² heights as measured, NaN where it has no value (the sea): the far ground tells the
// sea by it, which decodeTerrain fills in. No bytes (GSI has no tile there) is all sea.
vector<float> decodeFarTerrain(std::span<const uint8_t> bytes);
// How far a PLATEAU face's normal may tip up (its plan area over its whole area) and still be a wall:
// 0.1 is 10 cm of lean a metre up, past the few cm 台東区's walls lean and short of any roof (the
// drawing takes a face whose normal tips up past district::roofSlope for one).
inline constexpr float PLATEAU_UPRIGHT = .1f;
// Keeps the face and, if it stands upright, its lower edge as one of the building's walls.
void addPlateauFace(Building& building, const Triangle& triangle);
// The geoid undulation (ellipsoid height − orthometric height, m) on data/geoid.json's grid, read as
// the Web's src/geo/geoid.ts: PLATEAU stands on WGS84 ellipsoidal heights, the GSI DEM on
// orthometric ones. Without the grid, the Web's GEOID_FALLBACK (config.ts), the Tokyo-area mean.
struct Geoid {
    double lat0 = 0, lon0 = 0, dLat = 1, dLon = 1;
    int nLat = 0, nLon = 0;
    vector<double> values;
    static Geoid read(const fs::path& file);
    double undulation(double lat, double lon) const;
};
vector<Building> decodePlateau(std::span<const uint8_t> bytes);
vector<Building> decodePlateau(std::span<const uint8_t> bytes, const std::array<double, 16>& matrix,
                               const Geoid& geoid);
struct Weather {
    float rain = 0, temperature = 20, wind = 0;
    bool valid = false;
};
struct BusLocation {
    Point pos;
    float yaw;
};
struct Live {
    Weather weather;
    vector<BusLocation> buses;
    // The tide table's year that was asked for (0 for none) and what came of it: nothing for a
    // failure, which is kept too so the year is not asked for again (tide.ts tries a year once).
    int tideYear = 0;
    std::optional<tide::Table> tide;
};

class Stream {
  public:
    explicit Stream(const Catalog& catalog, fs::path replayFolder = {}, bool readOnly = false);
    ~Stream();
    Stream(const Stream&) = delete;
    Stream& operator=(const Stream&) = delete;
    // `progress`, if any, is told each stage and each job done, for the loading screens.
    Survey load(Point center, bool buildings = true, arrival::Progress* progress = nullptr);
    // Starts laying the web's streets for a load() round `center` to come, unless they are laid
    // or under way; never waits.
    void prepareStreets(Point center);
    // The live feeds: AMeDAS and the Toei buses, and the tide table of tideYear unless 0. The
    // desktop alone calls it; the API never downloads the tide (see knowledge/mac-tide.md).
    Live live(int tideYear = 0);
    // The ground to the horizon round `center` (FarGround.hpp), fetched unless the ring held already
    // serves `center` (FarGround::serves); none where a height tile fails or a replay has none of them,
    // and the haze stays the old one then. Apart from load(): a recording made before the far ground
    // still loads.
    std::shared_ptr<const far::FarGround> far(Point center);
    // The one held, if `center` is still on its middle three by three tiles; never waits for a fetch.
    std::shared_ptr<const far::FarGround> farHeld(Point center) const;
    // Whether the ring held still serves `center` (FarGround::serves), so none need be fetched.
    bool farCurrent(Point center) const;
    // The far skyline round `center` (FarSkyline.hpp), gathered unless the one held still serves it: its
    // own fetch, so a tile a recording lacks never marks the survey incomplete, and its own caches (the
    // municipalities' pruned trees, the tiles by bytes), so the town's are neither pruned nor pushed out.
    // None where nothing is to be had: offline, a recording made before it (a municipality's tileset
    // missing), every tile failing.
    std::shared_ptr<const far::FarSkyline> skyline(Point center);
    // The one held, if `center` is within SKYLINE_HELD_M of where it was gathered; never waits for a fetch.
    std::shared_ptr<const far::FarSkyline> skylineHeld(Point center) const;
    // Whether the one held still serves `center` (FarSkyline::serves), or a recording was found without it
    // there, so none need be gathered.
    bool skylineCurrent(Point center) const;
    // The aerial photo's tiles of a style (ground::url), each its compressed bytes, or none where it could
    // not be had: a 404 or 403, a time-out, an HTTP error, a recording without it. Never fatal, and apart
    // from load()'s fetch, so a recording made before the photos still loads whole. Kept in RAM only, so a
    // style switched back and forth is not fetched again. Throws once cancel() was called.
    vector<Bytes> photos(ground::Style style, std::span<const Tile> tiles);
    void cancel();

  private:
    struct Cache;
    std::unique_ptr<Cache> cache;
};
} // namespace tokyo
