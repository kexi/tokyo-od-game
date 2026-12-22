#pragma once
#include "Data.hpp"
#include <array>

// What the near town's walk (Stream.cpp leaves) and the far skyline's (FarSkyline.cpp) both read out of a
// 3D Tiles tileset.json: a tile's content address, its region as a box of the game's metres and the
// transform down to it.
namespace tokyo::tileset {
using Transform = std::array<double, 16>;
inline constexpr Transform identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
// The parent's transform times the tile's own, if it has one (column-major, as 3D Tiles writes it).
inline Transform combined(Transform m, const Json& item) {
    const auto& array = arrayOf(item, "transform");
    if (array.size() != 16)
        return m;
    const auto local = array.get<Transform>();
    Transform next{};
    for (int i = 0; i < 16; i++)
        for (int k = 0; k < 4; k++)
            next[i] += m[4 * k + i % 4] * local[4 * (i / 4) + k];
    return next;
}
inline string link(const Json& node) {
    if (!node.contains("content"))
        return "";
    const auto& item = node.at("content");
    return item.value("uri", item.value("url", ""));
}
// A 3D Tiles region (west, south, east, north in radians) as a box of the game's metres.
inline Box regionBox(const Json& region) {
    Box box;
    box.add(project(region[0].get<double>() / rad, region[1].get<double>() / rad));
    box.add(project(region[2].get<double>() / rad, region[3].get<double>() / rad));
    return box;
}
// How far a place is from the tile's region (0 inside it, or for a tile without one).
inline float gapToTile(const Json& node, Point p) {
    if (!node.contains("boundingVolume"))
        return 0;
    const auto& region = arrayOf(node.at("boundingVolume"), "region");
    if (region.size() < 4)
        return 0;
    return regionBox(region).gap(p);
}
} // namespace tokyo::tileset
