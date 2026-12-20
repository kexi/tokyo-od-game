#pragma once
#include "Data.hpp"

namespace tokyo {
// What the game keeps of public/data/expressway beyond the deck surfaces (src/expressway/format.ts
// XwChunk, XwTileRun, XwEntrance): the chunks by id, the run summaries and the entrances. Ids stay the
// data's strings (`<run>:<k>`, a run's OSM id), as the Web compares them.
// Run distances stay doubles: the data writes them to the centimetre over runs of kilometres, and
// the spots are compared with the Web's to that.
struct DeckStation {
    double lon = 0, lat = 0, s = 0;
};
// One of the chunk's `decks`: another run sharing its slab (same) or a level above / below it.
struct DeckStretch {
    string with, relation;
    float s0 = 0, s1 = 0;
};
struct DeckChunk {
    string id, run, cls, name, ref;
    int k = 0;
    // The index of the chunk `next` names, or -1 while it is not read (or there is none).
    int next = -1;
    string nextId;
    // The run distance of the first and last station.
    double s0 = 0, s1 = 0;
    int lanes = 0;
    float laneWidth = 0, shoulderL = 0, shoulderR = 0;
    bool tunnel = false;
    vector<DeckStretch> decks;
    vector<DeckStation> stations;
};
// A run's end (XwEnd): ground / portal / junction / open / seam, and for a junction or seam the run
// whose value it took and where on it.
struct DeckEnd {
    string kind, parent;
    std::optional<double> parentS;
};
struct DeckRun {
    string id, cls;
    DeckEnd start, end;
};
// An entrance ramp's ground end: where it leaves the street and the heading up the ramp (radians, as
// the chunk's h0). The names are empty where the data has null.
struct DeckEntrance {
    string run;
    double lon = 0, lat = 0;
    float heading = 0;
    string name, nameEn, route, routeName, routeNameEn;
};
struct DeckIndex {
    vector<DeckChunk> chunks;
    vector<DeckRun> runs;
    vector<DeckEntrance> entrances;
    // Registers a tile's chunks, runs and entrances, each id once (the first read wins, as the Web's
    // maps), and links every `next` that is now read. Returns the index of each of the tile's chunks
    // in the tile's order.
    vector<int> add(const Json& tile);
    int chunk(const string& id) const;
    const DeckRun* run(const string& id) const;

  private:
    std::unordered_map<string, int> chunkIds, runIds;
};

// The name layer (src/game/roadNames.ts routeName): a name without the operator's word before it, or
// none when nothing is left or an operator is still named inside.
std::optional<string> routeName(const string& text, std::span<const string> operatorWords);

// A named place of the expressway to move to (src/game/expresswayWarp.ts XwWarpSpot).
struct DeckSpot {
    enum class Role { Entrance, Exit, Route };
    string name;
    Role role = Role::Route;
    // The chunk the car is put on and its station nearest the anchor.
    string xid;
    double lat = 0, lon = 0;
    Point p;
    double runS = 0;
    // The 分合流 the spot was placed from: the main line's run and its distance there.
    struct Junction {
        string run;
        double s = 0;
    };
    std::optional<Junction> junction;
    // A named entrance's ramp where it leaves the street (the tile's `entrances` record of that name).
    struct Approach {
        string run;
        double lon = 0, lat = 0;
        Point p;
        float heading = 0;
    };
    std::optional<Approach> approach;
};
const char* roleName(DeckSpot::Role role);
// The spots of the decks: one per name, the entrances and exits first (in the data's order), then the
// routes (expresswayWarp.ts expresswaySpots).
vector<DeckSpot> expresswaySpots(const DeckIndex& decks, std::span<const string> operatorWords);

// A chunk of an entrance ramp and the distance from the mouth at its first station (m).
struct RampLink {
    int chunk = -1;
    double d0 = 0;
};
// An entrance ramp's chunks from its ground end up to `maxM` m (src/world/entranceRamp.ts rampChain).
vector<RampLink> rampChain(const DeckIndex& decks, const string& run, double maxM);
} // namespace tokyo
