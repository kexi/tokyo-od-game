#pragma once
#include "Geometry.hpp"

namespace tokyo {
Json geodetic(F3 p);
Json frameView(Frame& frame, const City& city, int width, int height, const Json& request);
} // namespace tokyo
