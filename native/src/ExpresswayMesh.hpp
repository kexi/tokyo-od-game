#pragma once
#include "Geometry.hpp"

namespace tokyo {
void tunnelLighting(Mesh& mesh, size_t first, const Road& road);
void drawDeck(Mesh& mesh, const City& city, const Road& road, Point l0, Point l1, float ya, float yb);
// How high the top of the wall beside a deck stands over its drawn surface, at the share `t` of its length on
// its left (`side` +1) or right (-1): the parapet, or a cutting's wall. None where there is no such wall: in
// a tunnel, and where a parapet is cut back at a ramp's foot.
std::optional<float> wallTop(const City& city, const Road& road, float t, float side);
void drawPier(Mesh& mesh, const DeckPier& pier);
} // namespace tokyo
