#pragma once
#include "Geometry.hpp"

namespace tokyo {
void mountGuide(Mesh& mesh, Scene& scene, const Materials& materials, const GuideBoard& board, size_t index);
Bytes paintAreaMap(const City& city, const Catalog& catalog, Point station);
void mountAreaMap(Mesh& mesh, const Mesh& board, Mat transform, uint32_t page);
vector<Bytes> paintGuides(std::span<const GuideBoard> boards);
// The 検問's board (pursuitScene.ts signTexture): white, a red frame and 「検問中」 down it, as a 512 px
// square layer that the board's face stretches back to its own shape.
Picture paintCheckpointSign();
} // namespace tokyo
