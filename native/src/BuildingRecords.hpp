#pragma once
#include "Models.hpp"

namespace tokyo::district {
// Normalize only the columns used by readRecord. A mesh may name its own table.
Json buildingColumns(const Glb& model, const Json& primitive);
} // namespace tokyo::district
