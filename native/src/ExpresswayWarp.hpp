#pragma once
#include "City.hpp"

namespace tokyo {
// Where a 移動 puts the car (src/game/expresswayWarp.ts, main.ts finishWarp): on a street, on a spot's
// deck, on an entrance's ramp near its ground end, or on the main line when the ramp was not found.
enum class Landing : unsigned char { Street, Deck, Ramp, Main };
const char* landingName(Landing landing);
struct Arrival {
    Match match;
    Landing landing = Landing::Street;
    // The lane the car is put in: the left one, or the right one before a right turn (07-2b).
    bool rightLane = false;
    // The entrance's ramp foot gave no place (warp_approach_missed); the spot's deck gave none
    // (warp_deck_missed), so a street was taken.
    bool missedApproach = false, missedDeck = false;
    // How long the landing took to plan (µs), for warp_landed's durationUs.
    std::int64_t durationUs = 0;
};
// The car on chunk `chunk` (City::decks) for a spot at `p`: at the point of the chunk's open piece
// nearest p, or the nearest one along the chunk clear of walls (deckLaneAt), kept END_CLEARANCE_M off
// the chunk's ends, in the left lane facing the way the chunk runs (expresswayWarp.ts deckLanding and
// deckPose). Empty while the city has none of it.
// Why by the chunk and not the nearest deck: where a ramp runs beside the main line the nearest deck
// is the other road's (expresswayWarp.ts, 汐留).
Match deckLanding(const City& city, int chunk, Point p);
// The car on the deck piece `road`'s chunk at the point nearest `p`, as deckLanding (R's 床版復帰, the
// put-back after an accident); where a wall stands there, at the nearest point along the chunk clear of
// walls, behind before ahead. Empty when none is within reach.
Match deckLaneAt(const City& city, int road, Point p);
// An entrance ramp `run`'s deck near its ground end `foot`: the chunk start within GROUND_END_REACH_M
// of it, END_CLEARANCE_M up the ramp, facing up (entranceLanding's `ramp`). Empty when no chunk of
// the run starts there.
Match rampLanding(const City& city, const string& run, Point foot);
// Where a place puts the car: a spot by its role (exits, routes and `direct` entrances on the deck, an
// entrance on its ramp, else its main line), any other place on the nearest street (City::spawn).
// Pure, so the check before a region is installed and the landing itself agree; the caller logs.
Arrival arrivalFor(const Catalog& catalog, const City& city, const Place& place);
} // namespace tokyo
