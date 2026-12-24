#pragma once
#include "Core.hpp"
#include "Data.hpp"

// The townscape audit (inspect's result.townscape): what the City stood of the made-up chains round a
// point, where any part a car hits stands on the lanes, the carriageway, a kerb cut, in a building or on
// a post, and a view of each; the 屋上の設備 and what of them is off its roof, on another or in a deck.
// The 袖看板 and what of them hangs too low, too high, too far out, in a building, by a post or under a deck.
namespace tokyo {
struct City;
// `signSites`: every 袖看板 within the radius as well, to compare two Cities sign by sign.
Json townscapeAudit(const City& city, Point center, float radius, size_t limit, bool signSites = false);
} // namespace tokyo
