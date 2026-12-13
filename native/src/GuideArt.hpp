#pragma once
#include "Geometry.hpp"

namespace tokyo {
void mountGuide(Mesh& mesh, Scene& scene, const Materials& materials, size_t index);
vector<Bytes> paintGuides(std::span<const GuideBoard> boards);
} // namespace tokyo
