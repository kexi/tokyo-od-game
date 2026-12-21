#pragma once
#include "City.hpp"

namespace tokyo {
// How the ramps' ground ends met the streets (src/world/expresswayRoads.ts joinExpressway).
struct RampJoins {
    // By rule: a street the lead crosses or the nearest one ahead of the end face within LEG_MAX_DEG of
    // the heading; a street crossing the ramp inside its foot; the nearest street ahead, the leg turning
    // further.
    int ahead = 0, inside = 0, steep = 0;
    // The ends left a dead end, with their run: no street in reach, or none within footRise of the foot.
    struct End {
        string run;
        bool start = false;
    };
    vector<End> unattached;
};
// Joins each ramp's ground end among `roads` (the streets and the deck pieces, before the graph is built)
// to a street: the street is cut where they meet and a connector (Road::connector) is laid from there to
// the foot. The deck pieces keep their ends, so a chunk is as long as its data say.
RampJoins joinRamps(vector<Road>& roads, const DeckIndex& decks);
} // namespace tokyo
