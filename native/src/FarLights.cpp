#include "FarLights.hpp"
#include "Data.hpp"
#include "StreetRules.hpp"
#include <chrono>
#include <map>

namespace tokyo::far {
namespace {
// The flows' lanes in the order of Flow.
struct FlowRule {
    float peakPerHour, freeKmh, peakKmh;
};
constexpr FlowRule flows[] = {
    {rule::STREET_FLOW::peakPerHour, rule::STREET_FLOW::freeKmh, rule::STREET_FLOW::peakKmh},
    {rule::EXPRESSWAY_FLOW::peakPerHour, rule::EXPRESSWAY_FLOW::freeKmh, rule::EXPRESSWAY_FLOW::peakKmh},
};
double lonMetres(double lat) {
    return rule::LON_M * std::cos(lat * rad);
}
LightPath pathOf(int id, Flow flow, bool oneway, vector<double> coords, vector<float> heights,
                 vector<PathSection> sections) {
    LightPath path{id, flow, oneway, std::move(coords), {0.}, std::move(heights), std::move(sections), {}};
    const auto& c = path.coords;
    const double perLon = lonMetres(c[1]);
    path.box = {std::numeric_limits<double>::infinity(), std::numeric_limits<double>::infinity(),
                -std::numeric_limits<double>::infinity(), -std::numeric_limits<double>::infinity()};
    for (size_t i = 0; i + 1 < c.size(); i += 2) {
        path.box[0] = std::min(path.box[0], c[i]);
        path.box[1] = std::min(path.box[1], c[i + 1]);
        path.box[2] = std::max(path.box[2], c[i]);
        path.box[3] = std::max(path.box[3], c[i + 1]);
        if (i == 0)
            continue;
        const double step = std::hypot((c[i] - c[i - 2]) * perLon, (c[i + 1] - c[i - 1]) * rule::LAT_M);
        path.cum.push_back(path.cum.back() + step);
    }
    return path;
}
// A slot's place: the lane's line at that distance, its left and the lanes there.
struct Place {
    struct {
        float x, y, z;
    } pos;
    Point left;
    PathSection section;
};
// The path's points SLOT_M apart, none where out of reach or not on known ground (farLightsPlan.ts
// placesOf). The distances are counted as the Web counts them (LAT_M and LON_M·cos), so a slot's number
// matches the Web's; the positions are the Mac's own metres (project).
vector<std::optional<Place>> placesOf(const LightPath& path, Geo centre, double reach, double perLon,
                                      const GroundAt& ground, SlotCount& total) {
    const auto& coords = path.coords;
    const auto& cum = path.cum;
    const auto& heights = path.heights;
    const auto& sections = path.sections;
    const int count = int(std::floor(cum.back() / rule::SLOT_M)) + 1;
    vector<std::optional<Place>> places;
    places.reserve(size_t(count));
    size_t v = 0, sectionIndex = 0;
    for (int k = 0; k < count; ++k) {
        const double s = double(k) * rule::SLOT_M;
        while (v + 2 < cum.size() && cum[v + 1] < s)
            ++v;
        while (sectionIndex + 1 < sections.size() && size_t(sections[sectionIndex + 1].at) <= v)
            ++sectionIndex;
        const double t = std::min(1., (s - cum[v]) / std::max(1e-6, cum[v + 1] - cum[v]));
        const double lon = coords[v * 2] + (coords[v * 2 + 2] - coords[v * 2]) * t;
        const double lat = coords[v * 2 + 1] + (coords[v * 2 + 3] - coords[v * 2 + 1]) * t;
        const bool inReach =
            std::hypot((lon - centre.lon) * perLon, (lat - centre.lat) * rule::LAT_M) <= reach;
        if (!inReach) {
            places.emplace_back();
            continue;
        }
        const auto& section = sections[sectionIndex];
        const Point p = project(lon, lat);
        // A deck stands at its own height (T.P., as the Mac's ground is: no ellipsoid to convert to).
        const bool onDeck = !heights.empty();
        const auto under = ground(p);
        const std::optional<float> deck =
            onDeck ? std::optional<float>(float(heights[v] + (heights[v + 1] - heights[v]) * t))
                   : std::nullopt;
        if (!deck && !under) {
            ++total.unplaced;
            places.emplace_back();
            continue;
        }
        // The left of the way the line runs: x is east and z south, as the Web's −z is north.
        const double dx = (coords[v * 2 + 2] - coords[v * 2]) * perLon;
        const double dz = -(coords[v * 2 + 3] - coords[v * 2 + 1]) * rule::LAT_M;
        const double len = std::max(1e-6, std::hypot(dx, dz));
        // A street goes up with the far ground; a deck only by what the raised ground would stand over it.
        // Why here and not in the shader as the Web's: the carpet rises round the city's centre, which the
        // slots are laid round too, where the Web's follows the player between two layings.
        const float share = under ? under->raised : 0;
        const float above = deck && under ? *deck - under->height : 0;
        const float carpet = rule::CARPET * share;
        const float raise = clamp(carpet - above, 0.f, carpet);
        const float height = deck ? *deck : under->height;
        places.push_back(Place{{p.x, height + raise + section.lift + rule::LAMP_HEIGHT, p.z},
                               Point{float(dz / len), float(-dx / len)},
                               section});
    }
    return places;
}
void layLanes(const LightPath& path, const vector<std::optional<Place>>& places, std::span<float> out,
              SlotCount& total) {
    const float kind = path.flow == Expressway ? float(rule::EXPRESSWAY_KIND) : 0.f;
    const int last = int(places.size()) - 1;
    for (const int way : {1, -1}) {
        const auto lanesAt = [&](int k) {
            const auto& place = places[size_t(k)];
            if (!place)
                return 0;
            return std::min(rule::LANES_PER_WAY, way == 1 ? place->section.forward : place->section.backward);
        };
        // The places in the order they are driven.
        const auto index = [&](int n) { return way == 1 ? n : last - n; };
        int most = 0;
        for (int k = 0; k <= last; ++k)
            most = std::max(most, lanesAt(k));
        for (int lane = 0; lane < most; ++lane) {
            const auto isOpen = [&](int n) {
                return n >= 0 && n + 2 <= last && lanesAt(index(n)) > lane && lanesAt(index(n + 1)) > lane &&
                       lanesAt(index(n + 2)) > lane;
            };
            for (int n = 0; n + 2 <= last; ++n) {
                if (!isOpen(n))
                    continue;
                const bool full = size_t(total.slots + 1) * rule::SLOT_FLOATS > out.size();
                if (full) {
                    ++total.dropped;
                    continue;
                }
                float* slot = out.data() + size_t(total.slots) * rule::SLOT_FLOATS;
                for (int j = 0; j < 3; ++j) {
                    const auto& place = *places[size_t(index(n + j))];
                    const float off = laneLeft(path.oneway, lanesAt(index(n + j)), lane) * float(way);
                    slot[j * 3] = place.pos.x + place.left.x * off;
                    slot[j * 3 + 1] = place.pos.y;
                    slot[j * 3 + 2] = place.pos.z + place.left.z * off;
                }
                slot[rule::SLOT_seed] =
                    float(path.id * rule::LANES_PER_WAY * 2 + lane + (way == 1 ? 0 : rule::LANES_PER_WAY));
                slot[rule::SLOT_slot] = float(n);
                slot[rule::SLOT_ends] =
                    float((isOpen(n - 1) ? 0 : rule::ENDS_first) + (isOpen(n + 1) ? 0 : rule::ENDS_last));
                slot[rule::SLOT_kind] = kind;
                ++total.slots;
            }
        }
    }
}
} // namespace

RoadRow encodeRoad(const Road& road) {
    RoadRow row{road.cls, road.oneway, {}, {}};
    vector<long long> units;
    units.reserve(road.coords.size());
    row.deltas.reserve(road.coords.size());
    for (const double v : road.coords)
        units.push_back(std::llround(v / rule::FAR_ROAD_UNIT));
    for (size_t i = 0; i < units.size(); ++i)
        row.deltas.push_back(i < 2 ? units[i] : units[i] - units[i - 2]);
    for (const auto& s : road.sections)
        row.sections.insert(row.sections.end(), {s.at, s.forward, s.backward, s.layer});
    return row;
}
Road decodeRoad(const RoadRow& row) {
    Road road{row.cls, row.oneway, {}, {}};
    vector<long long> units;
    units.reserve(row.deltas.size());
    road.coords.reserve(row.deltas.size());
    for (size_t i = 0; i < row.deltas.size(); ++i)
        units.push_back(i < 2 ? row.deltas[i] : row.deltas[i] + units[i - 2]);
    for (const long long u : units)
        road.coords.push_back(double(u) * rule::FAR_ROAD_UNIT);
    const auto& flat = row.sections;
    for (size_t i = 0; i + rule::SECTION_STRIDE <= flat.size(); i += rule::SECTION_STRIDE)
        road.sections.push_back({flat[i], flat[i + 1], flat[i + 2], flat[i + 3]});
    return road;
}
std::optional<vector<Road>> readRoads(int version, const vector<RoadRow>& rows) {
    if (version != rule::FAR_ROADS_VERSION)
        return std::nullopt;
    vector<Road> roads;
    roads.reserve(rows.size());
    for (const auto& row : rows)
        roads.push_back(decodeRoad(row));
    return roads;
}

vector<LightPath> streetPaths(const vector<Road>& roads) {
    vector<LightPath> paths;
    paths.reserve(roads.size());
    for (const auto& r : roads) {
        // A row without a line or lanes is left out, where the Web would lay NaN or throw: C++ would read
        // past the end. No road in the data is one.
        const bool usable = r.coords.size() >= 4 && !r.sections.empty();
        if (!usable)
            continue;
        vector<PathSection> sections;
        sections.reserve(r.sections.size());
        for (const auto& s : r.sections)
            sections.push_back({s.at, s.forward, s.backward, float(s.layer) * rule::LAYER_HEIGHT});
        paths.push_back(pathOf(int(paths.size()), Street, r.oneway, r.coords, {}, std::move(sections)));
    }
    return paths;
}

vector<LightPath> deckPaths(const vector<DeckChunk>& chunks, int firstId) {
    // By name, so a path keeps its number whatever order the tiles came in (std::map sorts as JS's
    // toSorted does the run names, which are ASCII).
    std::map<string, vector<const DeckChunk*>> runs;
    for (const auto& c : chunks) {
        const bool main = c.cls != "ramp";
        const bool open = c.structure != "tunnel" && c.structure != "cut";
        if (main && open)
            runs[c.run].push_back(&c);
    }
    vector<LightPath> out;
    for (auto& [run, list] : runs) {
        std::stable_sort(list.begin(), list.end(), [](const auto* a, const auto* b) { return a->k < b->k; });
        vector<const DeckChunk*> stretch;
        const auto flush = [&] {
            if (stretch.empty())
                return;
            vector<double> coords;
            vector<float> heights;
            vector<PathSection> sections;
            for (const auto* c : stretch) {
                // A chunk starts on the station the one before it ends on.
                const size_t first = coords.empty() ? 0 : 1;
                const int at = heights.empty() ? 0 : int(heights.size()) - 1;
                sections.push_back({at, c->lanes, 0, 0});
                for (size_t i = first * rules::STATION_STRIDE;
                     i + rules::STATION_STRIDE <= c->stations.size(); i += rules::STATION_STRIDE) {
                    coords.push_back(c->stations[i + rules::ST_lon]);
                    coords.push_back(c->stations[i + rules::ST_lat]);
                    heights.push_back(float(c->stations[i + rules::ST_z]));
                }
            }
            const Flow flow = stretch.front()->cls == "street" ? Street : Expressway;
            const bool usable = coords.size() >= 4;
            // Why not the Web's way with a one-station path: its cum has one entry and the places read
            // past it. No chunk in the data has fewer than two stations; this keeps a future one out.
            if (usable)
                out.push_back(pathOf(firstId + int(out.size()), flow, true, std::move(coords),
                                     std::move(heights), sections));
            stretch.clear();
        };
        for (const auto* c : list) {
            const bool next = stretch.empty() || stretch.back()->k + 1 == c->k;
            if (!next)
                flush();
            stretch.push_back(c);
        }
        flush();
    }
    return out;
}

float volumeAtHour(float hour) {
    const float h = std::fmod(std::fmod(hour, 24.f) + 24.f, 24.f);
    const int i = int(std::floor(h));
    const float t = h - float(i);
    return rule::HOURLY_VOLUME[i % 24] * (1 - t) + rule::HOURLY_VOLUME[(i + 1) % 24] * t;
}
LaneFlow flowAt(Flow kind, float share) {
    const auto& f = flows[kind];
    const float held = saturate(share);
    const float kmh = f.freeKmh - (f.freeKmh - f.peakKmh) * std::pow(held, rule::SLOWING_POWER);
    return {kmh, f.peakPerHour * held / kmh};
}
Stream streamAt(Flow kind, float hour) {
    const auto [kmh, perKm] = flowAt(kind, volumeAtHour(hour));
    return {std::min(1.f, perKm * rule::SLOT_M / 1000), kmh / 3.6f};
}

SlotCount laySlots(std::span<const LightPath> paths, Geo centre, double reach, const GroundAt& ground,
                   std::span<float> out) {
    SlotCount total;
    const double perLon = lonMetres(centre.lat);
    const double reachLon = reach / perLon, reachLat = reach / rule::LAT_M;
    for (const auto& path : paths) {
        const auto& [west, south, east, north] = path.box;
        const bool outside = west > centre.lon + reachLon || east < centre.lon - reachLon ||
                             south > centre.lat + reachLat || north < centre.lat - reachLat;
        const bool usable = path.cum.size() >= 2;
        if (outside || !usable)
            continue;
        ++total.paths;
        layLanes(path, placesOf(path, centre, reach, perLon, ground, total), out, total);
    }
    return total;
}
float laneLeft(bool oneway, int lanes, int i) {
    if (oneway)
        return (float(lanes - 1) / 2 - float(i)) * rule::LANE_M;
    return (float(lanes - i) - .5f) * rule::LANE_M;
}

Layout layAround(std::span<const LightPath> paths, Point centre, const GroundAt& ground) {
    const auto began = std::chrono::steady_clock::now();
    Layout layout;
    layout.centre = centre;
    layout.reach = rule::REACH_M::full;
    layout.slots.resize(size_t(rule::MAX_SLOTS_full) * rule::SLOT_FLOATS);
    // Past the reach by the Web's REBUILD_M: the Mac builds the scene again well before the player is
    // that far from its centre, unless a build fails or runs late (knowledge/far-lights.md).
    layout.count = laySlots(paths, unproject(centre), double(rule::REACH_M::full + rule::REBUILD_M), ground,
                            layout.slots);
    layout.slots.resize(size_t(layout.count.slots) * rule::SLOT_FLOATS);
    layout.slots.shrink_to_fit();
    const auto elapsed = std::chrono::steady_clock::now() - began;
    log("far_lights_laid",
        {{"slots", layout.count.slots},
         {"dropped", layout.count.dropped},
         {"unplaced", layout.count.unplaced},
         {"paths", layout.count.paths},
         {"reachM", layout.reach},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count()}});
    return layout;
}

const rule::Mode& mode(int index) {
    const bool known = index >= 0 && index < modeCount;
    return rule::modes[known ? index : rule::defaultMode];
}
int modeIndex(std::string_view name) {
    for (int i = 0; i < modeCount; ++i)
        if (name == rule::modes[i].name)
            return i;
    return -1;
}
float litAt(float night, bool raining) {
    const float dark = night + (raining ? rule::RAIN_DARKNESS : 0.f);
    return saturate((dark - rule::DARK_BAND::from) / (rule::DARK_BAND::full - rule::DARK_BAND::from));
}
void advance(std::array<double, 2>& gone, float hour, float dt) {
    for (const Flow flow : {Street, Expressway}) {
        const double step = double(streamAt(flow, hour).mps) * double(dt) / double(rule::SLOT_M);
        gone[flow] = std::fmod(gone[flow] + step, double(rule::CAR_CYCLE));
    }
}
std::array<float, 4> phaseOf(const std::array<double, 2>& gone) {
    const auto [s, x] = gone;
    return {float(std::fmod(s, 1.)), float(std::floor(s)), float(std::fmod(x, 1.)), float(std::floor(x))};
}

int carNumber(int slot, int wraps) {
    return ((slot - wraps) % rule::CAR_CYCLE + rule::CAR_CYCLE) % rule::CAR_CYCLE;
}
float hash01(uint32_t seed) {
    const uint32_t state = seed * rule::PCG_MULTIPLIER + rule::PCG_INCREMENT;
    const uint32_t word =
        ((state >> ((state >> rule::PCG_SHIFT) + rule::PCG_SHIFT_BASE)) ^ state) * rule::PCG_WORD;
    return float(double((word >> rule::PCG_OUT_SHIFT) ^ word) / 4294967296.);
}
float carHash(int seed, int car, int pick) {
    return hash01((uint32_t(seed) * uint32_t(rule::CAR_CYCLE) + uint32_t(car)) * 3u + uint32_t(pick));
}
float onRoad(float fill, float h) {
    return saturate((fill - h) / rule::FILL_BAND);
}
Facing facing(float cos) {
    const auto ease = [](float x) {
        const float t = saturate(x / rule::FACING_EDGE);
        return t * t * (3 - 2 * t);
    };
    return {ease(cos), ease(-cos)};
}
PointSize pointSize(float px) {
    const float drawn = std::max(px, rule::POINT::minPx);
    return {drawn, std::max(px / drawn, rule::POINT::leastDim)};
}

Haze hazeFor(bool raining) {
    const float visibility = raining ? rule::VISIBILITY_rain : rule::VISIBILITY_clear;
    return {rule::VISIBILITY_DEPTH / std::max(rule::LEAST_VISIBILITY, visibility),
            raining ? rule::HAZE_HEIGHT_overcast : rule::HAZE_HEIGHT_dry, rule::HAZE_GROUND};
}
float opticalDepth(const Haze& haze, float eyeHeight, float rise, float away) {
    const float k = rise / haze.height;
    const bool level = std::abs(k) <= rule::LEVEL_RISE;
    const float thinning = level ? 1 - k * .5f : (1 - std::exp(-k)) / k;
    const float base = std::exp(-std::max(eyeHeight - haze.ground, 0.f) / haze.height);
    return haze.extinction * away * base * thinning;
}
float lightThrough(const Haze& haze, float eyeHeight, float rise, float away) {
    const float veil = 1 - std::exp(-opticalDepth(haze, eyeHeight, rise, away));
    return 1 - veil * (1 - rule::LIGHT_FLOOR);
}
float hazeCover(float depth, float floorFactor, float brightness) {
    const float t = saturate((brightness - rule::PIERCE_FROM) / (rule::PIERCE_FULL - rule::PIERCE_FROM));
    const float through = t * t * (3 - 2 * t);
    const float veil = (1 - std::exp(-depth)) * (1 - rule::LIGHT_FLOOR * through);
    return std::max(veil, floorFactor);
}

float drawnReach(const Layout& layout, const FarFrame& frame) {
    const float laid = layout.reach + rule::REBUILD_M - distance(frame.player, layout.centre);
    return std::max(0.f, std::min(frame.reach, laid));
}
int drawnSlots(const Layout& layout, const FarFrame& frame) {
    const bool shown = frame.lit > 0 && drawnReach(layout, frame) > 0;
    return shown ? layout.slotCount() : 0;
}
} // namespace tokyo::far
