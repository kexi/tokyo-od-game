#pragma once
#include "Core.hpp"
#include "Data.hpp"

// The townscape audit (inspect's result.townscape): what the City stood of the made-up chains round a
// point, where any part a car hits stands on the lanes, the carriageway, a kerb cut, in a building or on
// a post, and a view of each. The rooftops and the 袖看板 add their sections here as they come.
namespace tokyo {
struct City;
Json townscapeAudit(const City& city, Point center, float radius, size_t limit);
} // namespace tokyo
