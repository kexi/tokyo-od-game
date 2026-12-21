// The expressway's named places and ramp chains, read from the shipped tiles as the Web's
// tests/expresswayWarp.test.ts and tests/entranceMarks.test.ts read them.
#include "Checks.hpp"
#include "City.hpp"
#include "Expressway.hpp"
#include "ExpresswayRules.hpp"
#include <set>

using namespace tokyo;
namespace {
using Role = DeckSpot::Role;
vector<Json> shippedTiles(const Catalog& catalog) {
    const auto dir = catalog.root / "data" / "expressway";
    vector<Json> tiles;
    // Why a named copy: a range over a member of a temporary would outlive it (before C++23).
    const auto meta = readJson(dir / "meta.json");
    for (const auto& key : meta.at("tiles"))
        tiles.push_back(readJson(dir / (key.get<string>() + ".json")));
    return tiles;
}
DeckIndex indexOf(const vector<Json>& tiles) {
    DeckIndex index;
    for (const auto& tile : tiles)
        index.add(tile);
    return index;
}
const DeckSpot* find(const vector<DeckSpot>& spots, const string& name) {
    for (const auto& spot : spots)
        if (spot.name == name)
            return &spot;
    return nullptr;
}
string runOf(const string& xid) {
    return xid.substr(0, xid.find(':'));
}
bool near(double a, double b) {
    return std::abs(a - b) < .005;
}
// Every chunk of every tile passed through `edit`.
vector<Json> editChunks(vector<Json> tiles, const std::function<void(Json&)>& edit) {
    for (auto& tile : tiles)
        for (auto& chunk : tile.at("chunks"))
            edit(chunk);
    return tiles;
}
vector<Json> editEntrances(vector<Json> tiles, const std::function<void(Json&)>& edit) {
    for (auto& tile : tiles)
        if (tile.contains("entrances"))
            for (auto& e : tile.at("entrances"))
                edit(e);
    return tiles;
}

void checkSpotNames(const Catalog& catalog, const vector<Json>& tiles) {
    const auto& words = catalog.operatorWords;
    const auto spots = expresswaySpots(indexOf(tiles), words);
    std::set<string> names;
    for (const auto& spot : spots)
        names.insert(spot.name);
    for (const char* name :
         {"汐留入口", "汐留出口", "芝公園入口", "芝公園出口", "都心環状線", "1号羽田線", "11号台場線"})
        require(names.contains(name), "the shipped range offers its named entrances, exits and routes");
    require(names.size() == spots.size() && spots.size() == 7,
            "each named place is offered once, seven in all");
    require(find(spots, "汐留出口")->role == Role::Exit &&
                find(spots, "芝公園入口")->role == Role::Entrance &&
                find(spots, "都心環状線")->role == Role::Route,
            "a ramp named 出口 is an exit, an entrance ramp an entrance, a main line a route");
    require(catalog.expressway.size() == spots.size(), "the catalog lists the same places");

    // Only the facilities' own names from the data, never an operator's.
    std::set<string> named;
    for (const auto& tile : tiles) {
        for (const auto& chunk : tile.at("chunks"))
            if (chunk.at("name").is_string())
                named.insert(chunk.at("name").get<string>());
        for (const auto& e : arrayOf(tile, "entrances"))
            if (e.at("name").is_string())
                named.insert(e.at("name").get<string>() + "入口");
    }
    for (const auto& spot : spots) {
        require(named.contains(spot.name), "a place's name is a facility's name in the data");
        for (const auto& word : words)
            require(spot.name.find(word) == string::npos, "no place is named after the operator");
    }

    // The name layer: an operator's word before a name is taken off, one left inside drops it.
    const auto& op = words.front();
    require(routeName(op + "都心環状線", words) == "都心環状線",
            "an operator's word before a route is taken off");
    require(routeName("  " + op + "・汐留", words) == "汐留", "and a 「・」 after it");
    require(!routeName("都心環状線" + op, words), "a name still naming the operator is dropped");
    require(!routeName(op, words) && !routeName(" \u3000", words), "nothing usable left gives no name");
    for (const auto& word : words) {
        const auto space = word.find(' ');
        if (space == string::npos)
            continue;
        // A space in a word stands for one or more, and the letters match in either case.
        string loose = word;
        loose.replace(space, 1, "  ");
        std::transform(loose.begin(), loose.end(), loose.begin(),
                       [](unsigned char c) { return std::toupper(c); });
        require(routeName(loose + " Route 1", words) == "Route 1",
                "an English operator's name is taken off too");
        break;
    }
    const auto renamed = editEntrances(editChunks(tiles,
                                                  [&](Json& c) {
                                                      if (c.at("name") == "汐留出口")
                                                          c["name"] = op + "汐留出口";
                                                      if (c.at("name") == "都心環状線")
                                                          c["name"] = op + "都心環状線";
                                                  }),
                                       [&](Json& e) {
                                           if (e.at("name") == "芝公園")
                                               e["name"] = op + " 芝公園";
                                       });
    const auto through = expresswaySpots(indexOf(renamed), words);
    require(find(through, "汐留出口") && find(through, "芝公園入口") && find(through, "都心環状線"),
            "the spots' names pass through the name layer");
}

void checkSpotAnchors(const Catalog& catalog, const vector<Json>& tiles) {
    const auto& words = catalog.operatorWords;
    const auto index = indexOf(tiles);
    const auto spots = expresswaySpots(index, words);
    for (const auto& spot : spots) {
        const int chunk = index.chunk(spot.xid);
        require(chunk >= 0 && index.chunks[chunk].cls == "expressway",
                "every spot is on a main line's chunk");
    }
    const auto junction = [&](const char* name) { return find(spots, name)->junction; };
    require(junction("汐留入口") && junction("汐留入口")->run == "45021976" &&
                near(junction("汐留入口")->s, 186.25),
            "汐留入口's seams are followed to its 合流");
    require(junction("芝公園入口") && junction("芝公園入口")->run == "24402611" &&
                near(junction("芝公園入口")->s, 3413.9),
            "芝公園入口's chain reaches its 合流");
    require(junction("芝公園出口") && junction("芝公園出口")->run == "24402611" &&
                near(junction("芝公園出口")->s, 2702.44),
            "芝公園出口's chain reaches its 分流");
    require(junction("汐留出口") && junction("汐留出口")->run == "24402611",
            "汐留出口 leaves the 都心環状線");
    for (const auto& spot : spots) {
        if (spot.role == Role::Route)
            continue;
        const auto& [run, s] = *spot.junction;
        require(runOf(spot.xid) == run, "a ramp's car is put on the main line it meets");
        const bool entranceAfter =
            spot.role == Role::Entrance && spot.runS >= s && spot.runS <= s + rules::XW_MERGE_TRAIL_M + 30;
        const bool exitBefore =
            spot.role == Role::Exit && spot.runS < s - 100 && spot.runS >= s - rules::XW_EXIT_LEAD_M - 30;
        require(entranceAfter || exitBefore,
                "an entrance's car is just past its 合流, an exit's far enough before its 分流 to take it");
    }

    // Without a 分流 in the data (4853799's start open): the main line near the ramp's end.
    auto cut = tiles;
    for (auto& tile : cut)
        for (auto& run : tile.at("runs"))
            if (run.at("id") == "4853799")
                run["start"] = Json{{"kind", "open"}};
    const auto cutIndex = indexOf(cut);
    const auto cutSpots = expresswaySpots(cutIndex, words);
    const auto open = find(cutSpots, "芝公園出口");
    require(open && !open->junction && cutIndex.chunks[cutIndex.chunk(open->xid)].cls == "expressway",
            "an open-ended ramp takes the nearest main line");
    // Only the ramp and a main line kilometres away (1号羽田線): the ramp itself, not that road.
    const std::set<string> kept{"4853799", "203873821", "4848762"};
    auto far = cut;
    for (auto& tile : far) {
        Json chunks = Json::array(), runs = Json::array();
        for (const auto& c : tile.at("chunks"))
            if (kept.contains(c.at("run").get<string>()))
                chunks.push_back(c);
        for (const auto& r : tile.at("runs"))
            if (kept.contains(r.at("id").get<string>()))
                runs.push_back(r);
        tile["chunks"] = chunks;
        tile["runs"] = runs;
        tile["entrances"] = Json::array();
    }
    const auto farIndex = indexOf(far);
    const auto farSpots = expresswaySpots(farIndex, words);
    const auto alone = find(farSpots, "芝公園出口");
    require(alone && !alone->junction && farIndex.chunks[farIndex.chunk(alone->xid)].cls == "ramp" &&
                rules::XW_OPEN_END_REACH_M == 100,
            "a main line beyond OPEN_END_REACH_M is not taken for the ramp's");
}

void checkEntrances(const Catalog& catalog, const vector<Json>& tiles) {
    const auto& words = catalog.operatorWords;
    const auto index = indexOf(tiles);
    const auto spots = expresswaySpots(index, words);
    std::set<string> entrances;
    for (const auto& spot : spots)
        if (spot.role == Role::Entrance)
            entrances.insert(spot.name);
    require(entrances == std::set<string>{"汐留入口", "芝公園入口"},
            "an entrance with no name gives no spot");
    string unnamed;
    for (const auto& e : index.entrances)
        if (e.name.empty())
            unnamed = e.run;
    require(!unnamed.empty(), "the shipped range has an unnamed entrance (台場)");
    const auto named = editEntrances(tiles, [&](Json& e) {
        if (e.at("run") == unnamed)
            e["name"] = "試験";
    });
    require(find(expresswaySpots(indexOf(named), words), "試験入口"),
            "the same entrance with a name gives a spot, so it was left out for its name");

    for (const auto& spot : spots) {
        if (spot.role != Role::Entrance) {
            require(!spot.approach, "only an entrance has a ramp foot on the street");
            continue;
        }
        const DeckEntrance* record = nullptr;
        for (const auto& e : index.entrances)
            if (!e.name.empty() && e.name + "入口" == spot.name)
                record = &e;
        require(record && spot.approach && spot.approach->run == record->run &&
                    spot.approach->lon == record->lon && spot.approach->lat == record->lat &&
                    spot.approach->heading == record->heading,
                "a named entrance carries its tile record's ground end");
        require(index.run(spot.approach->run)->start.kind == "ground",
                "the ramp foot named is the run that starts on the ground");
    }
}

void checkRampChains(const vector<Json>& tiles) {
    const auto index = indexOf(tiles);
    // The runs a chain passes through; its chunks are indices into the index it was made from.
    const auto runsIn = [](const DeckIndex& from, const vector<RampLink>& chain) {
        std::set<string> runs;
        for (const auto& link : chain)
            runs.insert(from.chunks[link.chunk].run);
        return runs;
    };
    const auto runsOf = [&](const vector<RampLink>& chain) { return runsIn(index, chain); };
    for (const auto& e : index.entrances) {
        const auto chain = rampChain(index, e.run, 200);
        require(!chain.empty() && index.chunks[chain.front().chunk].run == e.run,
                "a ramp's chain starts at its foot");
        for (size_t i = 1; i < chain.size(); ++i)
            require(chain[i].d0 > chain[i - 1].d0, "the chain goes on up the ramp");
    }
    require(runsOf(rampChain(index, "861095931", 200)).contains("207111988"),
            "芝公園's 15 m ramp run goes on in the run seamed onto it");
    require(runsOf(rampChain(index, "23705286", 200)).contains("45068172"),
            "汐留's ramp goes on in the run seamed onto it");
    const auto daiba = rampChain(index, "4848755", 260);
    const auto& last = index.chunks[daiba.back().chunk];
    require(daiba.back().d0 + last.s1 - last.s0 >= 260, "the chain runs to the distance asked");
    // A chunk not read yet ends the chain there.
    auto partial = tiles;
    for (auto& tile : partial) {
        Json chunks = Json::array();
        for (const auto& c : tile.at("chunks"))
            if (c.at("id") != "207111988:0")
                chunks.push_back(c);
        tile["chunks"] = chunks;
    }
    const auto partialIndex = indexOf(partial);
    const auto stopped = rampChain(partialIndex, "861095931", 200);
    require(stopped.size() == 2 && runsIn(partialIndex, stopped) == std::set<string>{"861095931"},
            "a chunk not read stops the chain");
}
// Every tile cut into one index, as a city reads its nine: each piece names its own chunk.
void checkDeckChunks(const vector<Json>& tiles) {
    DeckIndex index;
    vector<Road> roads;
    vector<DeckPier> piers;
    DeckCuts cuts;
    for (const auto& tile : tiles) {
        const auto& first = tile.at("chunks").at(0).at("st");
        loadDecks(tile, pairAt(first, rules::ST_lon), roads, piers, index, cuts);
    }
    require(!roads.empty() && index.chunks.size() > 100, "the shipped tiles were cut into deck pieces");
    for (const auto& r : roads) {
        const bool indexed = r.chunk >= 0 && r.chunk < int(index.chunks.size());
        require(indexed, "every deck piece names a chunk");
        const auto& chunk = index.chunks[r.chunk];
        require(chunk.run == std::to_string(r.run) && r.station >= chunk.s0 - .01 &&
                    r.station + r.stationSpan <= chunk.s1 + .01,
                "a deck piece's chunk is the one of its run whose stations it lies within");
    }
}
} // namespace

void checkExpresswaySpots(const Catalog& catalog) {
    const auto tiles = shippedTiles(catalog);
    checkSpotNames(catalog, tiles);
    checkSpotAnchors(catalog, tiles);
    checkEntrances(catalog, tiles);
    checkRampChains(tiles);
    checkDeckChunks(tiles);
}
