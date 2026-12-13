#pragma once
#include "City.hpp"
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
vector<Building> decodePlateau(std::span<const uint8_t> bytes);
vector<Building> decodePlateau(std::span<const uint8_t> bytes, const std::array<double, 16>& matrix);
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
};

class Stream {
  public:
    explicit Stream(const Catalog& catalog, fs::path replayFolder = {}, bool readOnly = false);
    ~Stream();
    Stream(const Stream&) = delete;
    Stream& operator=(const Stream&) = delete;
    Survey load(Point center, bool buildings = true);
    Live live();
    void cancel();

  private:
    struct Cache;
    std::unique_ptr<Cache> cache;
};
} // namespace tokyo
