#pragma once
#include "Core.hpp"
#include "FarLightRules.hpp"
#include <functional>
#include <memory>

// The ground beyond the streamed city, to the horizon (src/world/farGround.ts): GSI's coarse heights
// (dem_png) and seamless photo, five by five tiles of z11 round the player, without the GPU. The Mac's
// world is one flat projection, so the Earth's curve, exact in the Web's ECEF, is a drop from the eye in
// the vertex stage (Drive.metal farGround).
namespace tokyo::far {
// Where the city's own ground is drawn (Geometry.cpp terrain): the cells whose north-west corner lies
// within `reach` of the city's centre. The far ground leaves exactly these to it.
struct NearGround {
    static constexpr float cell = 144, reach = 1540;
    static constexpr int span = 10;
    static bool covers(Point centre, Point p) { return holds(cellOf(centre, p)); }
    struct Cell {
        int x = 0, z = 0;
    };
    static Cell cellOf(Point centre, Point p) {
        const auto q = (p - centre) / cell;
        return {int(std::floor(q.x)), int(std::floor(q.z))};
    }
    static bool holds(Cell c) { return length(Point{c.x * cell, c.z * cell}) <= reach; }
};
// FarVertex in Drive.metal, field for field.
struct GroundVertex {
    float x, y, z, sea, nx, ny, nz, u, v;
};
static_assert(sizeof(GroundVertex) == 36);

// Heights and photos alike come 256 by 256.
inline constexpr int photoSize = 256;
// A photo at half its size, averaged in linear light (its colours are sRGB), for the texture's levels.
Picture halved(const Picture& photo);

// A tile's 256² heights (T.P. m, NaN: no value, the sea), or null for one not to be had.
using HeightsOf = std::function<const vector<float>*(Tile)>;
// Its photo, empty for none (the land is a city grey then).
using PhotoOf = std::function<Picture(Tile)>;
struct FarSample {
    float height = 0, sea = 0;
};
// farGround.ts sampleDem: the height and the share of sea at a place of a tile (px, py in its pixels,
// 0–256); past its last pixel the neighbour's first is read, so tiles meet without a crack.
FarSample sampleDem(const vector<float>& tile, double px, double py, const vector<float>* east = nullptr,
                    const vector<float>* south = nullptr, const vector<float>* southEast = nullptr);

struct FarGround {
    static constexpr int ring = rules::far::GROUND_RING, side = 2 * ring + 1;
    static constexpr int segments = rules::far::GROUND_SEGMENTS, line = side * segments + 1;
    // The tile the ring is round.
    Tile middle;
    // The grid of the whole ring, row by row from the north-west, a tile's edge shared with the next's.
    // Heights are T.P. metres without the carpet.
    vector<float> heights, seas;
    vector<GroundVertex> vertices;
    vector<uint32_t> indices;
    // The ring's sRGB photos in one picture, a tile without one the Web's grey. Why not one each as the
    // Web's: a photo's pixel is some 60 m there, and at a tile's edge, where nothing past it is read, the
    // blend between two pixels broke off in a straight line across the town.
    Picture photo;
    // How many of the tiles have one.
    int photos = 0;
    int tiles() const { return side * side; }
    size_t triangles() const { return indices.size() / 3; }
    size_t bytes() const;
    // Whether the ring still serves a place: its middle tile and STAY_M round it. Why not the tile alone as
    // the Web's: the Web keeps the tiles two rings share, while the Mac fetches a ring whole, and a street
    // that crosses a tile's edge back and forth (one runs by Tokyo Tower) would fetch it at every crossing.
    static constexpr float STAY_M = 1000;
    bool serves(Point p) const;
    // The drawn triangles' height (T.P. m, without the carpet), or none outside the ring.
    std::optional<float> heightAt(Point p) const;
    // The share (0–1) of CARPET the drawn ground is raised by there, round a city's centre: the triangles'
    // own, so what is put there stands on them.
    float raisedAt(Point p, Point centre) const;
    // Both together: the ground as drawn round that centre, without the Earth's curve.
    float drawnAt(Point p, Point centre) const;

  private:
    template <class At> std::optional<float> interpolate(Point p, At at) const;
};
// The ring round a place; none where a tile of the ring has no heights. A neighbour east or south of the
// ring may be missing: its edge then repeats the tile's last pixel.
std::shared_ptr<const FarGround> buildFarGround(Tile middle, const HeightsOf& heights, const PhotoOf& photo);
// The tiles whose heights the ring needs: its own and their east and south neighbours.
vector<Tile> heightTiles(Tile middle);
vector<Tile> photoTiles(Tile middle);
// The share of land a vertex shows for its share of sea, and of the carpet at a distance from the centre.
float landShare(float sea);
float carpetFrom();
float carpetShare(float fromCentre);
// How far a place `away` metres off lies under the eye's level plane by the Earth's curve: away² / 2R.
float curveDrop(float away);
// A tile's width (m, east–west) at the latitude farGroundReach takes.
float tileWidth(int zoom);
// The distance the haze's linear floor covers all from (farGround.ts FAR_GROUND_REACH).
float hazeReach();
// A made-up ring for the renderers' checks, which run without the network: hills, a bay to the
// south-east, a photo of grey blocks with green parks.
std::shared_ptr<const FarGround> patternGround(Point centre);
} // namespace tokyo::far
