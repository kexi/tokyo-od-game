#pragma once
#include "Geometry.hpp"

namespace tokyo {
void mountGuide(Mesh& mesh, Scene& scene, const Materials& materials, const GuideBoard& board, size_t index);
Bytes paintAreaMap(const City& city, const Catalog& catalog, Point station);
void mountAreaMap(Mesh& mesh, const Mesh& board, Mat transform, uint32_t page);
vector<Bytes> paintGuides(std::span<const GuideBoard> boards);
} // namespace tokyo
