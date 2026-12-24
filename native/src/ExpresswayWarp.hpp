#pragma once
#include "City.hpp"

namespace tokyo {
// Where a 移動 puts the car (src/game/expresswayWarp.ts, main.ts finishWarp): on a street, on a spot's
// deck, on the street before an entrance's ramp (Approach) or on the ramp's connector where no car may come
// in by a street (Connector), on the ramp near its ground end, or on the main line when the ramp was not
// found.
enum class Landing : unsigned char { Street, Deck, Approach, Connector, Ramp, Main };
const char* landingName(Landing landing);
// Whether the car is held there until the player drives off (DeckHold.hpp): on a deck, not on the ground
// (main.ts putAtEntrance).
bool isHeldAt(Landing landing);
struct Arrival {
    Match match;
    Landing landing = Landing::Street;
    // The lane the car is put in: the left one, or the right one before a right turn into the ramp.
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
// The car on the ground before an entrance ramp `run`, facing the way in (expresswayWarp.ts
// entranceLanding): on the street turning least onto the ramp's connector where the two meet (J),
// APPROACH_M before J, less on a long connector, in the right lane before a right turn (第34条第2項) and
// the left one otherwise; on the connector's street end where no street may be driven into J by. Empty
// where the ramp meets no street or the car does not fit there: rampLanding is next.
struct EntranceLanding {
    Match match;
    Landing landing = Landing::Approach;
    bool rightLane = false;
};
EntranceLanding entranceLanding(const City& city, const string& run, Point foot);
// Where a place puts the car: a spot by its role (exits, routes and `direct` entrances on the deck, an
// entrance on the street before its ramp, else on the ramp, else its main line), any other place on the
// nearest street (City::spawn).
// Pure, so the check before a region is installed and the landing itself agree; the caller logs.
Arrival arrivalFor(const Catalog& catalog, const City& city, const Place& place);
} // namespace tokyo
