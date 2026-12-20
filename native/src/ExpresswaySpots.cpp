#include "ExpresswaySpots.hpp"
#include "ExpresswayRules.hpp"
#include "StreetRules.hpp"
#include <unordered_set>

namespace tokyo {
namespace {
using namespace rules;
string textOf(const Json& object, const char* field) {
    const auto it = object.find(field);
    const bool isText = it != object.end() && it->is_string();
    return isText ? it->get<string>() : string();
}
DeckEnd endOf(const Json& end) {
    DeckEnd out{textOf(end, "kind"), textOf(end, "parent"), {}};
    const auto s = end.find("parentS");
    const bool hasS = s != end.end() && s->is_number();
    if (hasS)
        out.parentS = s->get<double>();
    return out;
}
DeckChunk chunkOf(const Json& chunk) {
    DeckChunk c;
    c.id = chunk.at("id").get<string>();
    c.run = textOf(chunk, "run");
    c.cls = textOf(chunk, "cls");
    c.name = textOf(chunk, "name");
    c.ref = textOf(chunk, "ref");
    c.k = chunk.at("k").get<int>();
    c.nextId = textOf(chunk, "next");
    c.lanes = chunk.at("lanes").get<int>();
    c.laneWidth = chunk.at("laneWidth").get<float>();
    c.shoulderL = chunk.at("shoulderL").get<float>();
    c.shoulderR = chunk.at("shoulderR").get<float>();
    c.tunnel = textOf(chunk, "structure") == "tunnel";
    for (const auto& d : arrayOf(chunk, "decks"))
        c.decks.push_back(
            {textOf(d, "with"), textOf(d, "relation"), d.at("s0").get<float>(), d.at("s1").get<float>()});
    const auto& st = chunk.at("st");
    for (size_t i = 0; i + STATION_STRIDE <= st.size(); i += STATION_STRIDE)
        c.stations.push_back({st.at(i + ST_lon).get<double>(), st.at(i + ST_lat).get<double>(),
                              st.at(i + ST_s).get<double>()});
    if (!c.stations.empty()) {
        c.s0 = c.stations.front().s;
        c.s1 = c.stations.back().s;
    }
    return c;
}
// JavaScript's \s and trim() (the name layer's regular expression): ASCII white space, the no-break
// space, the ideographic space and the byte order mark. Why not every Unicode space: the names come
// from OSM's Japanese tags, where no other one has been seen, and std::regex has no Unicode classes.
size_t spaceAt(const string& text, size_t i) {
    if (i >= text.size())
        return 0;
    const auto c = static_cast<unsigned char>(text[i]);
    const bool ascii = c == ' ' || (c >= '\t' && c <= '\r');
    if (ascii)
        return 1;
    for (const std::string_view wide : {"\xC2\xA0", "\xE3\x80\x80", "\xEF\xBB\xBF"})
        if (std::string_view(text).substr(i, wide.size()) == wide)
            return wide.size();
    return 0;
}
string trim(const string& text) {
    size_t begin = 0, end = text.size();
    while (const size_t n = spaceAt(text, begin))
        begin += n;
    // From the back the spaces are found by trying each start: the wide ones are several bytes.
    bool trimmed = true;
    while (trimmed && end > begin) {
        trimmed = false;
        for (size_t n = 1; n <= 3 && n <= end - begin; ++n) {
            const bool isSpace = spaceAt(text, end - n) == n;
            if (!isSpace)
                continue;
            end -= n;
            trimmed = true;
            break;
        }
    }
    return text.substr(begin, end - begin);
}
// Where `word` ends when it is matched at `i` (the regular expression's /i on ASCII letters, a space in
// the word as one or more spaces), or none.
std::optional<size_t> wordAt(const string& text, size_t i, const string& word) {
    for (const char w : word) {
        if (w == ' ') {
            const size_t first = spaceAt(text, i);
            if (!first)
                return {};
            while (const size_t n = spaceAt(text, i))
                i += n;
            continue;
        }
        const bool matches = i < text.size() && std::tolower(static_cast<unsigned char>(text[i])) ==
                                                    std::tolower(static_cast<unsigned char>(w));
        if (!matches)
            return {};
        ++i;
    }
    return i;
}
// roadNames.ts hasOperatorWord. Why the vocabulary and not OPERATOR_PATTERNS: the patterns are
// JavaScript regular expressions (a lookaround-free word edge for "Shuto"), and the names here are the
// data's Japanese facility names, where a word found anywhere names the operator just the same.
bool hasOperatorWord(const string& text, std::span<const string> words) {
    for (size_t i = 0; i < text.size(); ++i)
        for (const auto& word : words)
            if (wordAt(text, i, word))
                return true;
    return false;
}
double metresBetween(double lon1, double lat1, double lon2, double lat2) {
    const double dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const double a = std::pow(std::sin(dLat / 2), 2) +
                     std::cos(lat1 * rad) * std::cos(lat2 * rad) * std::pow(std::sin(dLon / 2), 2);
    return 2 * XW_EARTH_RADIUS_M * std::asin(std::min(1., std::sqrt(a)));
}
bool endsWith(const string& text, const string& tail) {
    return text.size() >= tail.size() && text.compare(text.size() - tail.size(), tail.size(), tail) == 0;
}
struct Station {
    int chunk = -1;
    double s = 0, lon = 0, lat = 0;
};
struct Anchor {
    Station at;
    std::optional<DeckSpot::Junction> junction;
};
} // namespace

vector<int> DeckIndex::add(const Json& tile) {
    vector<int> added;
    for (const auto& chunk : arrayOf(tile, "chunks")) {
        const auto [it, fresh] = chunkIds.try_emplace(chunk.at("id").get<string>(), int(chunks.size()));
        added.push_back(it->second);
        if (fresh)
            chunks.push_back(chunkOf(chunk));
    }
    for (const auto& run : arrayOf(tile, "runs")) {
        const auto [it, fresh] = runIds.try_emplace(run.at("id").get<string>(), int(runs.size()));
        if (fresh)
            runs.push_back({it->first, textOf(run, "cls"), endOf(run.at("start")), endOf(run.at("end"))});
    }
    for (const auto& e : arrayOf(tile, "entrances"))
        entrances.push_back({textOf(e, "run"), e.at("lon").get<double>(), e.at("lat").get<double>(),
                             e.at("heading").get<float>(), textOf(e, "name"), textOf(e, "nameEn"),
                             textOf(e, "route"), textOf(e, "routeName"), textOf(e, "routeNameEn")});
    for (auto& c : chunks) {
        const bool unlinked = c.next < 0 && !c.nextId.empty();
        if (unlinked)
            c.next = chunk(c.nextId);
    }
    return added;
}
int DeckIndex::chunk(const string& id) const {
    const auto it = chunkIds.find(id);
    return it == chunkIds.end() ? -1 : it->second;
}
const DeckRun* DeckIndex::run(const string& id) const {
    const auto it = runIds.find(id);
    return it == runIds.end() ? nullptr : &runs[it->second];
}

std::optional<string> routeName(const string& text, std::span<const string> operatorWords) {
    const bool isEmpty = trim(text).empty();
    if (isEmpty)
        return {};
    // OPERATOR_PREFIX: ^\s*(?:words)(?:\s+|・)?, the words tried in their order (longest first).
    string rest = text;
    size_t start = 0;
    while (const size_t n = spaceAt(text, start))
        start += n;
    for (const auto& word : operatorWords) {
        const auto end = wordAt(text, start, word);
        if (!end)
            continue;
        size_t i = *end;
        while (const size_t n = spaceAt(text, i))
            i += n;
        const bool dot = i == *end && text.compare(i, string("・").size(), "・") == 0;
        if (dot)
            i += string("・").size();
        rest = text.substr(i);
        break;
    }
    const auto stripped = trim(rest);
    const bool isUsable = !stripped.empty() && !hasOperatorWord(stripped, operatorWords);
    if (!isUsable)
        return {};
    return stripped;
}

const char* roleName(DeckSpot::Role role) {
    switch (role) {
    case DeckSpot::Role::Entrance:
        return "entrance";
    case DeckSpot::Role::Exit:
        return "exit";
    case DeckSpot::Role::Route:
        return "route";
    }
    return "route";
}

vector<DeckSpot> expresswaySpots(const DeckIndex& decks, std::span<const string> operatorWords) {
    const auto nameOf = [&](const string& text) { return routeName(text, operatorWords); };
    // The chunks by run, the runs in the order their first chunk was read, each run's by k.
    vector<string> runOrder;
    std::unordered_map<string, vector<int>> chunksByRun;
    for (int i = 0; i < int(decks.chunks.size()); ++i) {
        const auto [it, fresh] = chunksByRun.try_emplace(decks.chunks[i].run);
        if (fresh)
            runOrder.push_back(decks.chunks[i].run);
        it->second.push_back(i);
    }
    for (auto& [run, list] : chunksByRun)
        std::stable_sort(list.begin(), list.end(),
                         [&](int a, int b) { return decks.chunks[a].k < decks.chunks[b].k; });
    std::unordered_map<string, string> entranceNames;
    std::unordered_map<string, DeckSpot::Approach> entranceEnds;
    for (const auto& e : decks.entrances) {
        const auto name = e.name.empty() ? std::nullopt : nameOf(e.name + "入口");
        if (!name)
            continue;
        entranceNames[e.run] = *name;
        // Why by the name and not the spot's run: the spot is made from whichever run of the chain comes
        // first with the name (汐留入口 is also 45068172's chunk name), not the one on the ground.
        entranceEnds.try_emplace(*name,
                                 DeckSpot::Approach{e.run, e.lon, e.lat, project(e.lon, e.lat), e.heading});
    }
    const auto stationsOf = [&](const string& run) {
        vector<Station> all;
        const auto it = chunksByRun.find(run);
        if (it == chunksByRun.end())
            return all;
        for (const int i : it->second)
            for (const auto& st : decks.chunks[i].stations)
                all.push_back({i, st.s, st.lon, st.lat});
        return all;
    };
    // The station of `run` nearest its own distance `s` (a run's s counts on across its chunks).
    const auto stationAt = [&](const string& run, double s) -> std::optional<Station> {
        const auto all = stationsOf(run);
        if (all.empty())
            return {};
        auto best = all.front();
        for (const auto& x : all)
            if (std::abs(x.s - s) < std::abs(best.s - s))
                best = x;
        return best;
    };
    const auto middleOf = [&](const string& run) -> std::optional<Station> {
        const auto all = stationsOf(run);
        if (all.empty())
            return {};
        return all[all.size() / 2];
    };
    const auto clsOf = [&](const string& run) {
        const auto* r = decks.run(run);
        return r ? r->cls : string();
    };
    vector<Station> mainStations;
    for (const auto& run : runOrder) {
        const bool isMain = clsOf(run) == "expressway";
        if (!isMain)
            continue;
        const auto stations = stationsOf(run);
        mainStations.insert(mainStations.end(), stations.begin(), stations.end());
    }
    // The main-line station nearest a ramp's station within OPEN_END_REACH_M, or none.
    const auto nearestMain = [&](const Station& p) -> std::optional<Station> {
        std::optional<Station> best;
        double bestD = XW_OPEN_END_REACH_M;
        for (const auto& x : mainStations) {
            const double d = metresBetween(p.lon, p.lat, x.lon, x.lat);
            const bool isNearer = d < bestD;
            if (!isNearer)
                continue;
            best = x;
            bestD = d;
        }
        return best;
    };
    using Role = DeckSpot::Role;
    // The run a ramp's chain goes on in, through a seam: after its end (entrance), before its start (exit).
    const auto seamNext = [&](const DeckRun& run, Role role) -> const DeckRun* {
        for (const auto& r : decks.runs) {
            const bool isAfter = role == Role::Entrance && r.start.kind == "seam" && r.start.parent == run.id;
            const bool isBefore = role == Role::Exit && r.end.kind == "seam" && r.end.parent == run.id;
            if (isAfter || isBefore)
                return &r;
        }
        return nullptr;
    };
    // Where a ramp's car goes: the chain followed to its 合流 (entrance) or 分流 (exit) with a main line,
    // MERGE_TRAIL_M after the 合流 or EXIT_LEAD_M before the 分流; without one in the data, the main line
    // nearest the chain's main-side end within OPEN_END_REACH_M; else the ramp's middle.
    const auto anchorOf = [&](const DeckRun& run, Role role) -> std::optional<Anchor> {
        const DeckRun* current = &run;
        for (int hop = 0; hop < XW_MAX_CHAIN_HOPS; ++hop) {
            const auto& end = role == Role::Exit ? current->start : current->end;
            const bool isJunction = end.kind == "junction" && !end.parent.empty() && end.parentS;
            const DeckRun* parent = isJunction ? decks.run(end.parent) : nullptr;
            const bool isOnMain = parent && parent->cls == "expressway";
            if (isOnMain) {
                const double s =
                    role == Role::Entrance ? *end.parentS + XW_MERGE_TRAIL_M : *end.parentS - XW_EXIT_LEAD_M;
                const auto at = stationAt(parent->id, s);
                if (at)
                    return Anchor{*at, DeckSpot::Junction{parent->id, *end.parentS}};
                break;
            }
            const DeckRun* next = parent ? parent : seamNext(*current, role);
            if (!next)
                break;
            current = next;
        }
        const auto own = stationsOf(current->id);
        std::optional<Station> near;
        if (!own.empty())
            near = nearestMain(role == Role::Exit ? own.front() : own.back());
        const auto at = near ? near : middleOf(current->id);
        if (!at)
            return {};
        return Anchor{*at, {}};
    };
    const auto firstName = [&](const string& run) -> std::optional<string> {
        for (const int i : chunksByRun.at(run))
            if (!decks.chunks[i].name.empty())
                return nameOf(decks.chunks[i].name);
        return {};
    };

    vector<DeckSpot> spots;
    std::unordered_set<string> seen;
    const auto add = [&](const string& name, Role role, const std::optional<Anchor>& anchor) {
        const bool isTaken = seen.contains(name) || !anchor;
        if (isTaken)
            return;
        seen.insert(name);
        DeckSpot spot;
        spot.name = name;
        spot.role = role;
        spot.xid = decks.chunks[anchor->at.chunk].id;
        spot.lat = anchor->at.lat;
        spot.lon = anchor->at.lon;
        spot.p = project(spot.lon, spot.lat);
        spot.runS = anchor->at.s;
        spot.junction = anchor->junction;
        const auto approach = entranceEnds.find(name);
        const bool hasApproach = role == Role::Entrance && approach != entranceEnds.end();
        if (hasApproach)
            spot.approach = approach->second;
        spots.push_back(std::move(spot));
    };
    for (const auto& runId : runOrder) {
        const auto* run = decks.run(runId);
        const bool isRamp = run && run->cls == "ramp";
        if (!isRamp)
            continue;
        const auto entrance = entranceNames.find(runId);
        const auto name =
            entrance != entranceNames.end() ? std::optional(entrance->second) : firstName(runId);
        if (!name)
            continue;
        // Why by the name and not by the ends: an 出口's start is its 分流 from the main line, an 入口's
        // end its 合流, and the name says which the facility is even where an end is open.
        const auto role = endsWith(*name, "出口") ? Role::Exit : Role::Entrance;
        add(*name, role, anchorOf(*run, role));
    }
    // A route: the middle of its longest run in the data (the main line, not a ramp).
    vector<std::pair<string, string>> routeRuns;
    std::unordered_map<string, size_t> routeLength, routeIndex;
    for (const auto& runId : runOrder) {
        const bool isMain = clsOf(runId) == "expressway";
        const auto name = isMain ? firstName(runId) : std::nullopt;
        if (!name)
            continue;
        const size_t n = chunksByRun.at(runId).size();
        const auto [it, fresh] = routeIndex.try_emplace(*name, routeRuns.size());
        if (fresh)
            routeRuns.push_back({*name, runId});
        const bool isLonger = fresh || n > routeLength[*name];
        if (!isLonger)
            continue;
        routeRuns[it->second].second = runId;
        routeLength[*name] = n;
    }
    for (const auto& [name, run] : routeRuns) {
        const auto at = middleOf(run);
        add(name, Role::Route, at ? std::optional(Anchor{*at, {}}) : std::nullopt);
    }
    return spots;
}

vector<RampLink> rampChain(const DeckIndex& decks, const string& run, double maxM) {
    vector<RampLink> out;
    std::unordered_set<string> seen;
    std::optional<string> id = run + ":0";
    double d = 0;
    while (id && d < maxM && !seen.contains(*id)) {
        seen.insert(*id);
        const int index = decks.chunk(*id);
        if (index < 0)
            break;
        const auto& chunk = decks.chunks[index];
        out.push_back({index, d});
        d += chunk.s1 - chunk.s0;
        if (!chunk.nextId.empty()) {
            id = chunk.nextId;
            continue;
        }
        id.reset();
        for (const auto& r : decks.runs) {
            const bool isChild = r.start.kind == "seam" && r.start.parent == chunk.run &&
                                 std::abs(r.start.parentS.value_or(-1) - chunk.s1) < XW_SEAM_REACH_M;
            if (!isChild)
                continue;
            id = r.id + ":0";
            break;
        }
    }
    return out;
}
} // namespace tokyo
