#pragma once
#include "Geometry.hpp"

namespace tokyo {
void tunnelLighting(Mesh& mesh, size_t first, const Road& road);
void drawDeck(Mesh& mesh, const City& city, const Road& road, Point l0, Point l1, float ya, float yb);
void drawPier(Mesh& mesh, const DeckPier& pier);
} // namespace tokyo
