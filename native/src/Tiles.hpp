#pragma once
#include "Arrival.hpp"
#include "City.hpp"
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
    // The live feeds: AMeDAS and the Toei buses, and the tide table of tideYear unless 0. The
    // desktop alone calls it; the API never downloads the tide (see knowledge/mac-tide.md).
    Live live(int tideYear = 0);
    void cancel();

  private:
    struct Cache;
    std::unique_ptr<Cache> cache;
};
} // namespace tokyo
