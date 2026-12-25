#include "City.hpp"
#include "Closures.hpp"
#include "Data.hpp"
#include "EntranceRules.hpp"
#include "Expressway.hpp"
#include "ExpresswayRules.hpp"
#include "LaneClearance.hpp"
#include "LawRules.hpp"
#include "Models.hpp"
#include "OrbisRules.hpp"
#include "RampJoin.hpp"
#include "Traffic.hpp"
#include "WebRoads.hpp"
#include <bit>
#include <chrono>
#include <ctime>
#include <unordered_set>

namespace tokyo {
namespace {
string lower(string s) {
    for (char& ch : s)
        if (ch >= 'A' && ch <= 'Z')
            ch = char(ch - 'A' + 'a');
    return s;
}
string present(const Json& row, size_t index) {
    return row.size() > index && row[index].is_string() ? row[index].get<string>() : "";
}
struct Rule {
    enum Type { Lanes, Name, Speed, OneWay, Yellow, NoChange, Section, LaneCount, Count };
    Point a, b;
    Type kind;
    int value = 0, back = 0;
    float width = 0;
    string name;
    // A section row's hours (Sources::times), and whether they hold at the moment the City is built for.
    int time = -1;
    bool live = true;
    // A one-way row that holds round the clock (RuleTime::allDay), not for some hours only.
    bool allDay = true;
};
// A TIME block of a regulation row from `at` on (src/time/ruleTime.ts readTime): [nOn, (start, end,
// day) x nOn, nOff, (start, end, day) x nOff]; `at` is left after it.
RuleTime readTime(const Json& row, size_t& at) {
    RuleTime time;
    for (auto* windows : {&time.on, &time.off}) {
        const int n = row.at(at++);
        for (int i = 0; i < n; ++i) {
            const int start = row.at(at++), end = row.at(at++), day = row.at(at++);
            windows->push_back({start, end, day});
        }
    }
    return time;
}
struct Sources {
    vector<Rule> lines;
    Closures closures;
    // The 通行止め that hold round the clock, whatever the hour (Road::closedAllDay).
    Closures allDayClosures;
    vector<std::pair<int, Ring>> zones;
    vector<SignalSite> lights;
    Ring stops, painted;
    vector<Road> segments;
    vector<DeckPier> supports;
    DeckCuts cuts;
    Grid grid{42};
    std::unordered_set<uint64_t> unique;
    Point center;
    RuleClock clock;
    // The distinct hours of the section rows read (Rule::time).
    vector<RuleTime> times;
    explicit Sources(Point c, int minute, int day) : center(c), clock{minute, day} {}
    bool inRange(Point p) const {
        return std::abs(p.x - center.x) < City::radius + 240 && std::abs(p.z - center.z) < City::radius + 240;
    }
    int timeIndex(RuleTime time) {
        const auto known = std::find(times.begin(), times.end(), time);
        if (known != times.end())
            return int(known - times.begin());
        times.push_back(std::move(time));
        return int(times.size()) - 1;
    }
    void add(const Json& row, size_t index, Rule::Type type, int value = 0, int back = 0, float width = 0,
             string name = "", int time = -1, bool live = true, bool allDay = true) {
        const auto path = pathOf(row, index);
        // A section row's hours and side are part of what makes it another row: two rows of one code
        // over one line at other hours both hold, each at its own (one tile's copy of a row is still the
        // other tiles' copy).
        const bool isSection = type == Rule::Section;
        const uint64_t section = isSection ? (uint64_t(time + 1) << 24) ^ (uint64_t(back & 0xff) << 44) : 0;
        for (size_t j = 1; j < path.size(); j++) {
            const auto a = path[j - 1], b = path[j];
            if (distance(a, b) < .3f || !inRange(nearest(center, a, b)))
                continue;
            const auto key = packedKey(int(seedAt(a)), int(seedAt(b))) ^ (uint64_t(type) << 12) ^
                             uint64_t(value * 31) ^ section;
            if (!unique.insert(key).second)
                continue;
            grid.add(int(lines.size()), a, b);
            lines.push_back({a, b, type, value, back, width, name, time, live, allDay});
        }
    }
    void regs(const Json& tile, City& city) {
        for (const auto& a : arrayOf(tile, "lanes"))
            add(a, 1, Rule::LaneCount, a[0]);
        for (const auto& a : arrayOf(tile, "speed"))
            add(a, 1, Rule::Speed, a[0]);
        for (const auto& a : arrayOf(tile, "speedZone"))
            zones.emplace_back(a[0].get<int>(), pathOf(a, 1));
        for (const auto& a : arrayOf(tile, "noOvertake"))
            add(a, 0, Rule::Yellow);
        for (const auto& a : arrayOf(tile, "noLaneChange"))
            add(a, 0, Rule::NoChange);
        for (const auto& a : arrayOf(tile, "oneway")) {
            size_t i = 0;
            const auto time = readTime(a, i);
            if (time.inForce(clock))
                add(a, i, Rule::OneWay, 0, 0, 0, "", -1, true, time.allDay());
        }
        // Every section row with its hours, not only those in force now: the roads answer for the hour
        // asked (Road::inForce).
        for (const auto& a : arrayOf(tile, "sections")) {
            size_t i = 2;
            auto time = readTime(a, i);
            const bool live = time.inForce(clock);
            add(a, i, Rule::Section, a[0], a.at(1).get<int>(), 0, "", timeIndex(std::move(time)), live);
        }
        for (const auto& a : arrayOf(tile, "closures")) {
            size_t i = 2;
            const auto time = readTime(a, i);
            if (time.allDay())
                allDayClosures.add(a.at(1).get<int>(), a.at(0) == 3, pathOf(a, i));
            if (time.inForce(clock))
                closures.add(a.at(1).get<int>(), a.at(0) == 3, pathOf(a, i));
        }
        for (const auto& a : arrayOf(tile, "stopLine"))
            if (inRange(pairAt(a)))
                painted.push_back(pairAt(a));
        for (const auto& a : arrayOf(tile, "stopSign"))
            if (inRange(pairAt(a)))
                stops.push_back(pairAt(a));
        for (const auto& a : arrayOf(tile, "crosswalk")) {
            const auto p = pairAt(a), q = pairAt(a, 2);
            const auto len = distance(p, q);
            if (len > 2 && len < 65 && inRange(p))
                city.crossings.emplace_back(p, q);
        }
    }
    // Where a road is asked for its JARTIC lines (regulations.ts applyRegulations `fractions`): the
    // shares of its length, its middle alone when short. A rule holds where most of them find it.
    static std::span<const float> sampleShares(float length) {
        static_assert(std::size(rules::SHORT_SEGMENT_FRACTIONS) <= std::size(rules::SEGMENT_FRACTIONS));
        if (length < float(rules::SHORT_SEGMENT_M))
            return rules::SHORT_SEGMENT_FRACTIONS;
        return rules::SEGMENT_FRACTIONS;
    }
    // Math.ceil(n / 2), as applyRegulations counts its majority.
    static int majorityOf(size_t samples) { return int(samples + 1) / 2; }
    // The reach for lines drawn over either carriageway half (applyRegulations `wide`).
    static float halfWidthReach(float width) {
        return std::max(float(rules::MATCH_DIST), width * .5f + float(rules::HALF_WIDTH_REACH_M));
    }
    LaneEvidence laneEvidence(const Road& line, const Grid& live, std::span<const Road> streets) const {
        using namespace rules;
        const auto axis = line.direction();
        const float parallel = std::cos(PARALLEL_DEGREES * rad);
        const float reach = std::min(float(GRID_REACH), line.width * .5f + OSM_ONEWAY_REACH);
        const float wide = halfWidthReach(line.width);
        const auto shares = sampleShares(line.length());
        const int samples = int(shares.size());
        const int majority = majorityOf(shares.size());
        const auto mutual = [&](Point p, Point dir, float gap) {
            bool closer = false;
            live.visit(p, gap, [&](int id) {
                const bool within = size_t(id) < streets.size();
                if (!within || closer)
                    return;
                const auto& other = streets[id];
                const bool parallelStreet =
                    &other != &line && std::abs(dot(dir, other.direction())) >= parallel;
                if (parallelStreet && distance(p, nearest(p, other.a, other.b)) < gap - .02f)
                    closer = true;
            });
            return !closer;
        };
        struct Vote {
            std::array<int, std::size(rules::SEGMENT_FRACTIONS)> observations{};
            int winner(int majority) const {
                int count = 0, best = 0;
                for (int n : observations) {
                    const int votes = int(std::count(observations.begin(), observations.end(), n));
                    const bool wins =
                        n > 0 && votes >= majority && (votes > count || (votes == count && n > best));
                    if (wins) {
                        best = n;
                        count = votes;
                    }
                }
                return best;
            }
        } f, b, widths;
        vector<float> separation;
        int votes = 0, listed = 0, count = 0, osmDirection = 0, controls = 0, timedControls = 0;
        for (int k = 0; k < samples; ++k) {
            const auto p = mix(line.a, line.b, shares[size_t(k)]);
            struct Hit {
                const Rule* rule = nullptr;
                float gap = 1e6f;
                Point point{};
                int sign = 0;
            } control, lanes, mapped[2];
            grid.visit(p, std::max(reach, wide), [&](int i) {
                const auto& rule = lines[i];
                const bool relevant =
                    rule.kind == Rule::OneWay || rule.kind == Rule::LaneCount || rule.kind == Rule::Lanes;
                if (!relevant)
                    return;
                const auto dir = unit(rule.b - rule.a);
                const float cosine = dot(dir, axis);
                const bool aligned = std::abs(cosine) > parallel;
                if (!aligned)
                    return;
                const int sign = cosine > 0 ? 1 : -1;
                const auto q = nearest(p, rule.a, rule.b);
                const float gap = distance(p, q);
                const bool laneSurvey = rule.kind == Rule::Lanes;
                const float limit = rule.kind == Rule::LaneCount ? wide
                                    : laneSurvey && !rule.back   ? reach
                                                                 : float(MATCH_DIST);
                auto& hit = laneSurvey ? mapped[sign < 0] : rule.kind == Rule::OneWay ? control : lanes;
                const bool candidate = gap <= limit && gap < hit.gap;
                if (!candidate || (laneSurvey && !mutual(q, dir, gap)))
                    return;
                hit = {&rule, gap, q, sign};
            });
            votes += control.sign;
            controls += int(control.rule != nullptr);
            timedControls += int(control.rule && !control.rule->allDay);
            if (lanes.rule) {
                ++listed;
                count = std::max(count, lanes.rule->value);
            }
            const bool divided =
                mapped[0].rule && mapped[1].rule && !mapped[0].rule->back && !mapped[1].rule->back;
            if (divided)
                separation.push_back(std::abs(dot(mapped[0].point - mapped[1].point, left(axis))));
            for (auto hit : mapped) {
                if (!hit.rule)
                    continue;
                const auto& row = *hit.rule;
                const bool whole = row.back || (!divided && (control.sign || hit.gap < line.width * .3f));
                if (whole)
                    widths.observations[k] = int(std::round(row.width * 10));
                const bool sole =
                    !row.back && !divided && !mapped[hit.sign > 0].rule && hit.gap < line.width * .3f;
                if (sole)
                    osmDirection += hit.sign;
                f.observations[k] = std::max(f.observations[k], hit.sign > 0 ? row.value : row.back);
                b.observations[k] = std::max(b.observations[k], hit.sign < 0 ? row.value : row.back);
            }
        }
        const bool byRows = std::abs(votes) >= majority;
        const int direction = byRows ? votes : osmDirection;
        const bool signedRoad = std::abs(direction) >= majority;
        const bool divided = int(separation.size()) >= majority;
        // One-way by JARTIC rows mostly of some hours, with no one-way of the road's own data (the Web's
        // line.oneway, which onewayAllDay takes first).
        const bool timed = byRows && osmDirection == 0 && 2 * timedControls > controls;
        std::sort(separation.begin(), separation.end());
        return {signedRoad ? (direction > 0 ? 1 : -1) : 0,
                listed >= majority ? count : -1,
                f.winner(majority),
                b.winner(majority),
                widths.winner(majority) * .1f,
                divided ? separation[separation.size() / 2] : 0.f,
                signedRoad && timed};
    }
    // The 規制 by section (regulations.ts sectionMatcher and laneSectionMatcher): every code of
    // src/rules/sections.ts JARTIC, at the same points and by the same majority as the lanes above.
    // Why each code by itself: JARTIC draws several over one line (転回禁止 and 駐停車禁止 by 東京タワー),
    // and the nearest row alone let the first drawn hide the others. Each (code, hours, side) is kept
    // with the points that found it, so a code holds at an hour where those in force then reach the
    // majority, as the rows in force were counted when the City read only those.
    void matchSections(Road& road, float surveyed) const {
        using namespace rules;
        const auto dir = road.direction();
        const float parallel = std::cos(REGULATION_DEGREES * rad);
        const float reach = halfWidthReach(surveyed);
        const auto shares = sampleShares(road.length());
        road.sections.clear();
        road.sectionQuorum = std::uint8_t(majorityOf(shares.size()));
        for (size_t k = 0; k < shares.size(); ++k) {
            const auto p = mix(road.a, road.b, shares[k]);
            grid.visit(p, reach, [&](int i) {
                const Rule& row = lines[size_t(i)];
                const bool kept = row.kind == Rule::Section &&
                                  std::find(std::begin(sectionCodes), std::end(sectionCodes), row.value) !=
                                      std::end(sectionCodes);
                if (!kept)
                    return;
                const float along = dot(unit(row.b - row.a), dir);
                const bool found =
                    std::abs(along) > parallel && distance(p, nearest(p, row.a, row.b)) <= reach;
                if (!found)
                    return;
                const auto ways = sectionWays(row.value, row.back, along);
                SectionRule rule{row.value, times[size_t(row.time)], ways.forward, ways.backward, 0};
                auto same =
                    std::find_if(road.sections.begin(), road.sections.end(), [&](const SectionRule& r) {
                        return r.code == rule.code && r.time == rule.time && r.forward == rule.forward &&
                               r.backward == rule.backward;
                    });
                if (same == road.sections.end())
                    same = road.sections.insert(same, std::move(rule));
                same->samples |= std::uint8_t(1u << k);
            });
        }
    }
    void match(Road& road) const {
        // The width surveyed (GSI, the Web build's line.width) before lane data and the lanes widen it.
        const float surveyed = road.width;
        const auto p = (road.a + road.b) * .5f, dir = road.direction();
        std::array<float, Rule::Count> best;
        best.fill(1e4f);
        std::array<const Rule*, Rule::Count> evidence{};
        grid.visit(p, 12, [&](int i) {
            const Rule& row = lines[i];
            const float cosine = std::abs(dot(unit(row.b - row.a), dir));
            if (cosine < .86f)
                return;
            const float d = distance(p, nearest(p, row.a, row.b));
            const float tolerance = row.kind == Rule::Lanes || row.kind == Rule::Name
                                        ? std::min(10.f, 3 + road.width * .42f)
                                        : 6.f;
            const float score = d + 10 * (1 - cosine);
            if (d > tolerance || score >= best[row.kind])
                return;
            best[row.kind] = score;
            evidence[row.kind] = &row;
        });
        matchSections(road, surveyed);
        if (auto hint = evidence[Rule::Name])
            road.name = hint->name;
        const bool lanesOneWay = evidence[Rule::Lanes] && evidence[Rule::Lanes]->back == 0;
        if (auto hint = evidence[Rule::Lanes]) {
            if (hint->width > 2 && hint->width < 40)
                road.width = hint->width;
            road.forward = std::max(1, hint->value);
            road.backward = hint->back;
            if (dot(hint->b - hint->a, dir) < 0)
                std::swap(road.forward, road.backward);
        }
        if (auto hint = evidence[Rule::OneWay]) {
            const int n =
                std::max({1, road.forward, road.backward, int(std::round((road.width - 1) / 3.5f))});
            road.forward = dot(hint->b - hint->a, dir) >= 0 ? n : 0;
            road.backward = road.forward ? 0 : n;
            road.timedOneWay = !hint->allDay && !lanesOneWay;
        }
        road.width = std::max(road.width, std::min(3.f * (road.forward + road.backward), road.width + 1.25f));
        // roads.ts estimatedLimit. Why not the width just above: widened to fit two lanes, a 4.3 m
        // street (GSI's class 3–5.5 m) became 5.55 m and would take the 60 km/h of a centre line.
        const bool hasCentreLine = surveyed >= law::centreLineWidthM;
        road.limit = int(hasCentreLine ? law::statutoryLimitKmh : law::narrowLimitKmh);
        if (auto hint = evidence[Rule::Speed]) {
            road.limit = hint->value;
            road.posted = true;
        } else
            for (const auto& [speed, ring] : zones) {
                if (!inside(p, ring))
                    continue;
                road.limit = speed;
                road.posted = true;
                road.zoned = true;
                break;
            }
        road.limit = clamp(road.limit, 10, 100);
        road.noOvertake = evidence[Rule::Yellow];
        road.noChange = evidence[Rule::NoChange];
        road.closure = closures.restriction(road.a, road.b);
        road.closedAllDay = allDayClosures.restriction(road.a, road.b) != 0;
    }
};

void loadLocalTile(const Catalog& catalog, Tile tile, Sources& source, City& city) {
    const auto data = catalog.root / "data";
    auto read = [&](const string& dir) {
        auto file = data / dir / (tile.key() + ".json");
        return fs::exists(file) ? readJson(file) : Json();
    };
    const auto lanes = read("roadlanes");
    for (const auto& a : lanes) {
        if (a.at(4) != 0)
            continue;
        const int f = a[0], b = a[1];
        const bool one = a[2].get<int>() == 1;
        // A one-way main road with only its direction mapped (roadLanesData.ts isDirectionOnly) is no
        // evidence of its lanes.
        const bool directionOnly = f == 0 && b == 0 && a[3] == 0;
        if (directionOnly)
            continue;
        source.add(a, 5, Rule::Lanes, std::max(f, 1), one ? 0 : std::max(b, 1), a[3].get<float>() * .1f);
    }
    const auto routes = read("routes");
    for (const auto& a : arrayOf(routes, "roads")) {
        const auto name = catalog.display(present(a, 2));
        const bool motorway = name.find("都市高速") != string::npos;
        if (motorway)
            continue;
        if (!name.empty())
            source.add(a, 4, Rule::Name, 0, 0, 0, name);
        city.signage.roads.push_back({{name, catalog.display(present(a, 3))},
                                      clamp(a.at(0).get<int>(), 0, 3),
                                      present(a, 1),
                                      pathOf(a, 4)});
    }
    for (const auto& a : arrayOf(routes, "dests")) {
        const auto bearing = a.at(2).get<float>() * rad;
        const GuideName names{catalog.display(present(a, 3)), catalog.display(present(a, 4))};
        city.signage.mapped.push_back({pairAt(a), heading(pi - bearing), names, present(a, 5)});
    }
    for (const auto& a : arrayOf(routes, "names")) {
        const GuideName names{catalog.display(present(a, 2)), catalog.display(present(a, 3))};
        if (!names.en.empty())
            city.signage.crossings.push_back({names, pairAt(a), 3, {}});
    }
    for (const auto& a : read("signals")) {
        const auto p = pairAt(a);
        if (source.inRange(p))
            source.lights.push_back({p, a.size() > 2 && a[2].is_number_integer() ? a[2].get<int>() : 0});
    }
    source.regs(read("regs"), city);
    const auto decks = read("expressway");
    if (!decks.is_null())
        loadDecks(decks, source.center, source.segments, source.supports, city.decks, source.cuts);
    const auto path = data / "trees" / (tile.key() + ".bin");
    if (fs::exists(path)) {
        auto bytes = readBytes(path);
        if (bytes.size() % 9)
            throw std::runtime_error("Invalid tree tile");
        for (size_t i = 0; i < bytes.size(); i += 9) {
            const auto p =
                tile.point(readLE<uint16_t>(bytes, i) / 65536., readLE<uint16_t>(bytes, i + 2) / 65536.);
            if (!source.inRange(p))
                continue;
            const int species = readLE<uint16_t>(bytes, i + 4);
            // The Web reads a number beyond the species list as an unnamed species, which takes OTHER.
            const bool named = size_t(species) < catalog.treeKinds.size();
            const auto kind = named ? catalog.treeKinds[species] : season::treeKindOf("").kind;
            city.trees.push_back({p, bytes[i + 6] * .2f, bytes[i + 7] * .1f, species, kind});
        }
    }
    const auto land = read("landuse");
    for (const auto& item : land) {
        if (item[0] != 1)
            continue;
        Polygon poly{Feature::Park, {}};
        for (const auto& ring : item[1])
            poly.rings.push_back(pathOf(ring));
        if (!poly.rings.empty() && bounds(poly.rings.front()).gap(city.center) < City::radius)
            city.polygons.push_back(std::move(poly));
    }
}

// The ground's height at each end of a street's piece.
void lay(const City& city, Road& piece) {
    piece.y0 = city.ground(piece.a);
    piece.y1 = city.ground(piece.b);
}
// The web's streets as Road pieces, in place of the native ones of the tiles they cover. The
// line, the section, the way and the paint are the web's. The name, the limit, the sections with their
// hours and the closures are matched as ever, on each stretch of the GSI line the street was drawn from.
// `bridges`: the raised streets, some of whose ends the web lays on the ground (roadTiles.ts
// isBridgeEndOverBank); those stay native.
void layWebStreets(const City& city, Sources& source, std::span<const Road> bridges,
                   vector<web::Joint>& joints, int& vertices) {
    const auto began = std::chrono::steady_clock::now();
    const auto& network = *city.survey.web;
    int skipped = 0;
    size_t pieces = 0;
    for (size_t id = 0; id < network.streets.size(); ++id) {
        const auto& street = network.streets[id];
        const auto& line = street.source;
        const auto middle = mix(line[(line.size() - 1) / 2], line[(line.size() - 1) / 2 + 1], .5f);
        const bool isRaised =
            street.bridge && std::any_of(bridges.begin(), bridges.end(), [&](const Road& r) {
                return distance(middle, nearest(middle, r.a, r.b)) < .5f;
            });
        if (isRaised) {
            ++skipped;
            continue;
        }
        vector<std::optional<Road>> matched(line.size() - 1);
        const auto ruled = [&](Point p) {
            size_t best = 0;
            float gap = std::numeric_limits<float>::max();
            for (size_t i = 0; i + 1 < line.size(); ++i) {
                const float d = distance(p, nearest(p, line[i], line[i + 1]));
                if (d >= gap)
                    continue;
                gap = d;
                best = i;
            }
            auto& road = matched[best];
            if (!road) {
                road.emplace();
                road->a = line[best];
                road->b = line[best + 1];
                road->width = street.width;
                road->guideClass = street.roadClass;
                road->bridge = street.bridge;
                road->tunnel = street.tunnel;
                source.match(*road);
            }
            return *road;
        };
        const int way = street.oneWayAt(source.clock);
        const int directions = way ? 1 : 2;
        const float lanes = float(directions * street.lanes);
        const float median = way ? 0.f : street.median;
        for (const auto& piece : web::piecesOf(street, network.middle, vertices, joints)) {
            Road r = ruled((piece.a + piece.b) * .5f);
            r.a = piece.a;
            r.b = piece.b;
            r.web = int(id);
            r.webFrom = piece.from;
            r.webTo = piece.to;
            r.vertexA = piece.vertexA;
            r.vertexB = piece.vertexB;
            r.surveyWidth = street.width;
            r.width = street.carriageway;
            r.forward = way < 0 ? 0 : street.lanes;
            r.backward = way > 0 ? 0 : street.lanes;
            r.median = median;
            // laneChange.ts sectionOf: the lanes share what the shoulders and the median leave.
            r.paintWidth = (street.carriageway - street.shoulderL - street.shoulderR - median) / lanes;
            r.fitShift = street.shift;
            r.noOvertake = street.noOvertake;
            r.noChange = street.noLaneChange;
            lay(city, r);
            source.segments.push_back(std::move(r));
            ++pieces;
        }
    }
    const auto spent = std::chrono::steady_clock::now() - began;
    log("web_roads_laid",
        {{"tile", network.middle.url()},
         {"streets", network.streets.size() - size_t(skipped)},
         {"raised", skipped},
         {"pieces", pieces},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
}

void streets(City& city, Sources& source) {
    std::set<string> covered;
    Grid live(50);
    vector<Road> raw, raised;
    vector<RoadEdge> edges;
    // Whether each of `raw` lies in a tile whose streets the web gives.
    vector<bool> fromWeb;
    const auto* laid = city.survey.web.get();
    auto insert = [&](Point a, Point b, float width, bool bridge, bool tunnel = false, int elevation = 0,
                      int kind = -1) {
        if (distance(a, b) < .6f)
            return;
        Road r;
        r.a = a;
        r.b = b;
        r.width = width;
        r.guideClass = kind == 0 || kind == 1 ? kind : 3;
        r.bridge = bridge;
        r.tunnel = tunnel;
        r.forward = r.backward = width > 17 ? 3 : (width >= 12.8f ? 2 : 1);
        if (elevation > 0) {
            r.elevation = elevation;
            raised.push_back(std::move(r));
            return;
        }
        live.add(int(raw.size()), a, b);
        raw.push_back(std::move(r));
    };
    for (const auto& block : city.survey.blocks) {
        for (const auto& f : block->features) {
            const bool edge = f.kind == Feature::RoadEdge;
            if (edge) {
                for (const auto& line : f.rings)
                    for (size_t j = 1; j < line.size(); ++j)
                        edges.push_back({line[j - 1], line[j]});
                continue;
            }
            if (f.kind != Feature::Road) {
                if (f.kind != Feature::Footprint)
                    city.polygons.push_back({f.kind, f.rings});
                continue;
            }
            covered.insert(block->tile.key());
            for (const auto& line : f.rings)
                for (size_t i = 1; i < line.size(); ++i)
                    insert(line[i - 1], line[i], f.width, f.bridge, f.tunnel, f.elevation, f.roadClass);
        }
        fromWeb.resize(raw.size(), laid && laid->covers(block->tile));
    }
    const size_t atGrade = raw.size();
    for (auto& bridge : streetBridges(raised, raw, [&](Point p) { return city.ground(p); })) {
        live.add(int(raw.size()), bridge.a, bridge.b);
        raw.push_back(std::move(bridge));
    }
    const size_t surveyed = raw.size();
    // Keep the same graph and rules when outside the live vector tiles or when offline.
    for (auto kind : {Rule::Lanes, Rule::Name, Rule::OneWay, Rule::Speed, Rule::Section})
        for (const auto& row : source.lines) {
            // A section row stands for a road here only in its hours, as when the City read no other.
            // Why not every row: the bundled streets outside the survey would change from what the routes
            // were planned and checked on.
            if (row.kind != kind || !row.live)
                continue;
            const float len = distance(row.a, row.b);
            const int count = std::max(1, int(std::ceil(len / 48.f)));
            for (int part = 0; part < count; ++part) {
                const auto a = mix(row.a, row.b, float(part) / count),
                           b = mix(row.a, row.b, float(part + 1) / count);
                const auto p = (a + b) * .5f;
                if (covered.contains(Tile::at(p).key()) || !source.inRange(p))
                    continue;
                const float reach = kind == Rule::Lanes ? 1.7f : (kind == Rule::Section ? 10.f : 7.f);
                bool duplicate = false;
                const auto dir = unit(b - a);
                live.visit(p, reach, [&](int i) {
                    const auto& r = raw[i];
                    if (std::abs(dot(r.direction(), dir)) > .83f && distance(p, nearest(p, r.a, r.b)) < reach)
                        duplicate = true;
                });
                if (duplicate)
                    continue;
                const float width =
                    kind == Rule::Lanes
                        ? (row.width > 2 ? row.width : std::max(4.2f, (row.value + row.back) * 3.3f + .65f))
                        : (kind == Rule::Name ? 10.5f : (kind == Rule::OneWay ? 5.2f : 6.1f));
                insert(a, b, clamp(width, 2.5f, 38.f), false);
            }
        }
    const std::span<const Road> survey(raw.data(), surveyed);
    fromWeb.resize(raw.size(), false);
    // The native streets and bridges that meet the web's bend to them. All of `raw` still serves the lanes'
    // evidence and the streets without a tile above, so those come out as they do without the web's.
    vector<web::Shift> shifts(raw.size());
    const bool hasTerrain = !city.survey.terrain.empty();
    int vertices = 0;
    if (laid) {
        vector<web::Joint> joints;
        layWebStreets(city, source, survey.subspan(atGrade), joints, vertices);
        vector<Road> kept;
        vector<size_t> ids;
        for (size_t id = 0; id < surveyed; ++id)
            if (!fromWeb[id]) {
                kept.push_back(raw[id]);
                ids.push_back(id);
            }
        const auto moved = web::shiftsTo(kept, joints);
        float largest = 0;
        for (size_t i = 0; i < ids.size(); ++i) {
            shifts[ids[i]] = moved[i];
            largest = std::max({largest, length(moved[i].a), length(moved[i].b)});
        }
        const auto open = web::unjoined(kept, laid->middle, joints);
        auto at = Json::array();
        for (const auto p : open)
            at.push_back({p.x, p.z});
        log("web_roads_joined", {{"tile", laid->middle.url()},
                                 {"roads", kept.size()},
                                 {"unattached", open.size()},
                                 {"openEnds", std::move(at)},
                                 {"maxShiftM", largest}});
    }
    // The native streets under the web's too, where there is a cutting to take from them (WebRoads.hpp sink).
    const bool hasTunnel = std::ranges::any_of(raw, [](const Road& r) { return r.tunnel; });
    const bool sinks = laid && hasTerrain && hasTunnel;
    vector<Road> native;
    vector<size_t> origins;
    auto& pieces = laid ? native : source.segments;
    for (size_t id = 0; id < raw.size(); ++id) {
        if (fromWeb[id] && !sinks)
            continue;
        auto line = raw[id];
        if (!fromWeb[id])
            source.match(line);
        const bool measured = id < surveyed;
        if (measured)
            resolveLanes(line, raw[id].width, source.laneEvidence(raw[id], live, survey));
        const int cuts = std::max(1, int(std::ceil(line.length() / 18.f)));
        for (int i = 0; i < cuts; ++i) {
            auto piece = line;
            piece.a = mix(line.a, line.b, float(i) / cuts);
            piece.b = mix(line.a, line.b, float(i + 1) / cuts);
            const bool raisedSpan = line.elevation > 0;
            piece.y0 = raisedSpan ? line.height(piece.a) : city.ground(piece.a);
            piece.y1 = raisedSpan ? line.height(piece.b) : city.ground(piece.b);
            piece.landA = line.landA && i == 0;
            piece.landB = line.landB && i + 1 == cuts;
            pieces.push_back(std::move(piece));
            if (laid)
                origins.push_back(id);
        }
    }
    if (hasTerrain)
        fitUnderpasses(pieces, edges, [&](Point p) { return city.ground(p); });
    if (!laid)
        return;
    if (sinks)
        web::sink(source.segments, native, *laid, vertices);
    for (size_t i = 0; i < native.size(); ++i) {
        const auto id = origins[i];
        if (fromWeb[id])
            continue;
        auto& piece = native[i];
        const auto& shift = shifts[id];
        const auto moved = [&](Point p) {
            return p + mix(shift.a, shift.b, fraction(p, raw[id].a, raw[id].b));
        };
        piece.a = moved(piece.a);
        piece.b = moved(piece.b);
        if (piece.elevation == 0 && !piece.underpass)
            lay(city, piece);
        source.segments.push_back(std::move(piece));
    }
}
void architecture(const Catalog& catalog, City& city, const DeckCuts& cuts) {
    auto& land = city.buildingGrid;
    int cut = 0;
    auto cutting = cuts.spent;
    auto add = [&](Building b) {
        const auto p = b.box.center();
        if (landmarkSite(catalog, p, 12))
            return;
        const bool open = openOverStreet(b, city.graph);
        const auto began = std::chrono::steady_clock::now();
        cut += cuts.lower(b);
        cutting += std::chrono::steady_clock::now() - began;
        // Why it is kept with no walls and not dropped: its site would read as empty ground, and the
        // footprint below would stand a new block there, across the deck.
        const bool isFlat = b.top <= b.bottom;
        const int id = int(city.buildings.size());
        land.add(id, b.box.lo, b.box.hi);
        city.openStructures += open;
        if (open && !isFlat)
            city.roofs.add(id, b.box.lo, b.box.hi);
        if (!open && !isFlat) {
            for (const auto& [a, c] : b.walls)
                city.addWall(a, c, b.bottom - 1, b.top);
        }
        city.buildings.push_back(std::move(b));
    };
    for (const auto& tile : city.survey.models)
        for (const auto& b : *tile) {
            if (b.box.gap(city.center) > 1800)
                continue;
            add(b);
        }
    const bool hasDecks = cuts.size() > 0;
    if (hasDecks)
        log("buildings_cut_above_deck",
            {{"features", cut},
             {"points", cuts.size()},
             {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(cutting).count()}});
    for (const auto& l : catalog.landmarks) {
        if (distance(l.location.p, city.center) > 2100 || l.model.find("rainbow") != string::npos)
            continue;
        for (size_t k = 0; k < l.footprint.size(); k++)
            city.addWall(l.footprint[k], l.footprint[(k + 1) % l.footprint.size()], -10, l.height + l.base);
    }
    // The vector footprints fill gaps in streamed coverage. The last resort is a deterministic
    // roadside block, and is used only when both sources are unavailable.
    auto extrude = [&](const Ring& ring, float height) {
        if (ring.size() < 3)
            return;
        const Box box = bounds(ring);
        const Point p = box.center();
        if (box.gap(city.center) > 1200 || length(box.hi - box.lo) > 180 || landmarkSite(catalog, p, 18))
            return;
        bool taken = false;
        land.visit(p, 1, [&](int i) {
            if (city.buildings[i].box.contains(p, 1))
                taken = true;
        });
        if (taken)
            return;
        const auto near = city.graph.locate(p, 36);
        if (near && near.gap < city.graph.roads[near.step.edge].width * .5f + 2.5f)
            return;
        Building b;
        b.box = box;
        b.bottom = city.ground(p) - 1.3f;
        b.top = b.bottom + height + 1.3f;
        for (size_t j = 0; j < ring.size(); ++j)
            b.walls.emplace_back(ring[j], ring[(j + 1) % ring.size()]);
        add(std::move(b));
    };
    for (const auto& block : city.survey.blocks)
        for (const auto& feature : block->features)
            if (feature.kind == Feature::Footprint && !feature.rings.empty()) {
                const auto& ring = feature.rings.front();
                const auto box = bounds(ring);
                const float size = length(box.hi - box.lo);
                extrude(ring, clamp(size * (.32f + .53f * random01(seedAt(box.center()))), 6.f, 86.f));
            }
    if (!city.buildings.empty())
        return;
    for (const auto& r : city.graph.roads) {
        if (r.layer() != 0 || r.length() < 6)
            continue;
        const auto d = r.direction(), l = left(d);
        for (int side : {-1, 1}) {
            const auto key = seedAt(r.a) ^ hash32(side);
            const float w = 5 + random01(key) * 6, h = 6 + random01(key + 1) * 6;
            const Point p = (r.a + r.b) * .5f + l * (side * (r.width * .5f + h + 4.8f));
            if (distance(p, city.center) > 1100)
                continue;
            Ring ring = {p + d * w + l * h, p - d * w + l * h, p - d * w - l * h, p + d * w - l * h};
            bool clear = true;
            for (auto corner : ring) {
                const auto road = city.graph.locate(corner, 14);
                if (road && road.gap < city.graph.roads[road.step.edge].width * .5f + 1.4f)
                    clear = false;
            }
            if (clear)
                extrude(ring, 7 + random01(key + 5) * 37 + (random01(key + 11) > .96f ? 48 : 0));
        }
    }
}
} // namespace
bool landmarkSite(const Catalog& catalog, Point p, float pad) {
    for (const auto& l : catalog.landmarks) {
        if (distance(p, l.location.p) > 315 || l.model.find("rainbow") != string::npos)
            continue;
        if (inside(p, l.footprint) || distance(p, l.location.p) < pad)
            return true;
    }
    return false;
}

Catalog::Catalog(fs::path assets) : root(std::move(assets)), street(root) {
    const auto data = root / "data";
    std::ifstream names(root / "names.txt");
    for (string word; std::getline(names, word);)
        if (!word.empty())
            operatorWords.push_back(word);
    if (operatorWords.empty())
        throw std::runtime_error("Missing road naming rules");
    std::ifstream releaseFile(root / "release.txt");
    string version, commit, day;
    std::getline(releaseFile, version);
    std::getline(releaseFile, commit);
    std::getline(releaseFile, day);
    if (!version.empty())
        release =
            "バージョン " + version + "（" + commit + "）" + (day.empty() ? "" : "・" + day + " リリース");
    // 62 em: the widest line the notes screen holds at 14 pt (Overlay.cpp releaseNotes).
    notes = notes::readNotes(root / "release-notes", version, 62);
    // Once a run: the city is rebuilt on every change of start, hour or date.
    const auto began = std::chrono::steady_clock::now();
    int unknown = 0, withoutModel = 0;
    // Why a named copy: a range over a member of a temporary would outlive it (before C++23).
    const auto treeMeta = readJson(data / "trees/meta.json");
    for (const auto& name : treeMeta.at("species")) {
        const auto [kind, known] = season::treeKindOf(name.get<string>());
        unknown += !known;
        withoutModel += !kind;
        treeKinds.push_back(kind);
    }
    const auto elapsed = std::chrono::steady_clock::now() - began;
    log("tree_species_read",
        {{"species", treeKinds.size()},
         {"unknown", unknown},
         {"withoutModel", withoutModel},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count()}});
    chains = chain::readChains(root / "assets/chainspots/chains.json");
    chainSites = chain::readSites(data / "chainspots.json", chains);
    signShops = signboard::readShops(root / "assets/signboards/shops.json");
    const auto guide = readJson(data / "guide-places.json");
    for (const auto& a : guide.at("places"))
        guidePlaces.push_back(
            {{display(present(a, 0)), display(present(a, 1))}, pairAt(a, 3), a.at(2), present(a, 5)});
    const auto lanes = readJson(data / "roadlanes/meta.json");
    if (lanes.at("schema") != 2 || lanes.at("zoom") != 14 ||
        readJson(data / "expressway/meta.json").at("version") != 6)
        throw std::runtime_error("Road data format changed");
    {
        // Every tile, as the Web's list (expresswayWarp.ts fetchExpresswayTiles): a spot's chain runs
        // through tiles no city around the car has read. About 450 KB over the shipped range.
        const auto read = std::chrono::steady_clock::now();
        const auto xwMeta = readJson(data / "expressway/meta.json");
        DeckIndex all;
        int tiles = 0;
        for (const auto& key : xwMeta.at("tiles")) {
            const auto file = data / "expressway" / (key.get<string>() + ".json");
            if (!fs::exists(file))
                continue;
            all.add(readJson(file));
            ++tiles;
        }
        expressway = expresswaySpots(all, operatorWords);
        const auto spent = std::chrono::steady_clock::now() - read;
        log("expressway_spots_read",
            {{"tiles", tiles},
             {"chunks", all.chunks.size()},
             {"spots", expressway.size()},
             {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
    }
    const auto booths = readJson(root / rules::entrance::TOLL_BOOTHS_PATH);
    for (const auto& booth : booths.at("booths")) {
        const bool barred = booth.at("kind") == "booth";
        if (barred)
            tollBooths.push_back(project(booth.at("lon"), booth.at("lat")));
    }
    const auto areas = readJson(data / "areas.json");
    for (const auto& a : areas.at("towns")) {
        Town t;
        t.ward = areas.at("wards").at(a.at("w").get<int>());
        t.local = a.at("n").get<string>();
        t.name = t.ward + t.local;
        t.residents = a.at("d");
        // Without the daytime's (an older file), the residents day and night alike, as areas.ts.
        t.daytime = a.value("dd", t.residents);
        for (const auto& ring : a.at("r")) {
            auto& points = t.rings.emplace_back();
            auto& corners = t.corners.emplace_back();
            int x = 0, y = 0;
            for (size_t i = 0; i + 1 < ring.size(); i += 2) {
                x += ring[i].get<int>();
                y += ring[i + 1].get<int>();
                corners.push_back({x, y});
                auto p = project(x * 1e-5, y * 1e-5);
                points.push_back(p);
                t.box.add(p);
            }
        }
        const auto& b = a.at("b");
        t.point = atlas::townPoint(
            {b.at(0).get<int>(), b.at(1).get<int>(), b.at(2).get<int>(), b.at(3).get<int>()}, t.corners);
        towns.push_back(std::move(t));
    }
    const auto buses = readJson(data / "toei-bus/network.json");
    for (const auto& pole : buses.at("poles"))
        busStops[pole.at(0).get<string>()] = project(pole.at(2), pole.at(1));
    const auto pois = readJson(data / "pois.json");
    std::unordered_map<string, int> scores;
    for (const auto& row : pois.at("categories")) {
        Category c{row.at("id"), row.at("label"), 0, row.at("points")};
        const auto colour = row.value("color", string());
        const bool isHex = colour.size() == 7 && colour.front() == '#';
        if (isHex)
            c.color = unsigned(std::stoul(colour.substr(1), nullptr, 16));
        scores[c.id] = c.points;
        categories.push_back(std::move(c));
    }
    for (const auto& source : pois.at("sources"))
        attribution.push_back(source.at("publisher").get<string>() + "「" + source.at("title").get<string>() +
                              "」 " + source.at("license").get<string>() + "  " +
                              source.at("url").get<string>());
    // The booths' source and what they are used for, a sentence a row (the Web's credits.ts).
    attribution.push_back(booths.at("source").get<string>() + "  " + booths.at("osmTimestamp").get<string>() +
                          "  https://www.openstreetmap.org/copyright");
    attribution.insert(attribution.end(), std::begin(rules::entrance::boothCredit),
                       std::end(rules::entrance::boothCredit));
    const auto labelOf = [&](const string& id) {
        const auto c =
            std::find_if(categories.begin(), categories.end(), [&](const auto& k) { return k.id == id; });
        return c != categories.end() ? c->label : id;
    };
    for (const auto& row : pois.at("items")) {
        const auto id = present(row, 0);
        places.push_back(
            {project(row.at(2), row.at(1)), display(present(row, 3)), id, present(row, 4), scores[id]});
        poiSpots.push_back({places.back().name, labelOf(id), present(row, 4), "", row.at(1), row.at(2)});
    }
    poiCount = places.size();
    const auto targets = readJson(data / "destinations.json");
    vector<atlas::Spot> destinations;
    for (const auto& row : targets.at("items")) {
        places.push_back({project(row.at(2), row.at(1)), display(present(row, 3)), present(row, 0),
                          display(present(row, 4))});
        const auto kind = present(row, 0);
        const auto label = std::find_if(std::begin(atlas::destKinds), std::end(atlas::destKinds),
                                        [&](const auto& k) { return kind == k.id; });
        // aka: the Japanese and English names and the note, as main.ts destinationPlace joins them.
        string aka;
        for (const auto& part : {present(row, 3), present(row, 4), present(row, 7)})
            if (!part.empty())
                aka += (aka.empty() ? "" : " ") + part;
        destinations.push_back({places.back().name,
                                label != std::end(atlas::destKinds) ? string(label->text) : kind,
                                present(row, 5), display(aka), row.at(1), row.at(2)});
    }
    const auto monuments = readJson(data / "landmarks.json");
    for (const auto& m : monuments) {
        Landmark l;
        l.location = {project(m.at("lon"), m.at("lat")), m.at("name"), "landmark", ""};
        l.model = m.at("model");
        l.node = m.at("nodes").at("near");
        l.yaw = pi - m.at("heading").get<float>() * float(rad);
        l.base = m.at("baseHeight");
        l.height = m.at("height");
        for (const auto& point : m.at("footprint"))
            l.footprint.push_back(pairAt(point));
        landmarks.push_back(std::move(l));
        if (m.value("excludeFromWarp", false))
            continue;
        const auto& at = m.contains("warpAt") ? m.at("warpAt") : Json::array({m.at("lon"), m.at("lat")});
        landmarkSpots.push_back({display(m.at("name").get<string>()), atlas::text::warp_kind_landmark, "", "",
                                 at.at(1).get<double>(), at.at(0).get<double>()});
    }
    // main.ts warpPlaces, in its order. A ward's point is the mean of its spots, the wards in the
    // order their first spot comes.
    warpPlaces = landmarkSpots;
    struct Sum {
        string ward;
        double lat = 0, lon = 0;
        int n = 0;
    };
    vector<Sum> wards;
    for (const auto& spot : poiSpots) {
        auto sum =
            std::find_if(wards.begin(), wards.end(), [&](const Sum& w) { return w.ward == spot.ward; });
        if (sum == wards.end()) {
            wards.push_back(Sum{spot.ward});
            sum = wards.end() - 1;
        }
        sum->lat += spot.lat;
        sum->lon += spot.lon;
        ++sum->n;
    }
    for (const auto& w : wards)
        warpPlaces.push_back({w.ward, atlas::text::warp_kind_ward, "", "", w.lat / w.n, w.lon / w.n});
    // police.json keeps the stations' real names (AGENTS.md): shown through display, as the Web's
    // displayPlace.
    const auto police = readJson(data / "police.json");
    for (const auto& [list, kind] : {std::pair{"centres", atlas::text::warp_kind_licenseCenter},
                                     std::pair{"stations", atlas::text::warp_kind_policeStation}})
        for (const auto& row : police.at(list))
            warpPlaces.push_back({display(row.at(2).get<string>()), kind, "", "", row.at(1).get<double>(),
                                  row.at(0).get<double>()});
    orbis = orbis::parse(police.value("orbis", Json::array()));
    {
        // The glTF's JSON alone (Glb keeps the binary as a view): no mesh is decoded here.
        const auto model = readBytes(root / "models/orbis.glb");
        const Glb glb(model);
        const auto& nodes = glb.doc.at("nodes");
        orbisKit = orbis::readKit(nodes.at(glb.find("Orbis")).value("extras", Json::object()));
        // The window's centre from its position accessor's bounds (glTF requires min and max there), put
        // through the node's own transform: what three's boundingBox gives for the Web's lensCentre.
        const auto& lens = nodes.at(glb.find("StrobeLens"));
        const auto& primitive = glb.doc.at("meshes").at(lens.at("mesh").get<int>()).at("primitives").at(0);
        const auto& bounds = glb.doc.at("accessors").at(primitive.at("attributes").at("POSITION").get<int>());
        const auto corner = [&](const char* key) {
            const auto& v = bounds.at(key);
            return F3{v.at(0).get<float>(), v.at(1).get<float>(), v.at(2).get<float>()};
        };
        const F3 low = corner("min"), high = corner("max");
        const F3 centre = transform(glb.matrix(lens), (low + high) * .5f);
        orbisKit.lensCentre = {centre.x, centre.y, centre.z};
    }
    {
        // The 可搬式 unit's window the same way (orbis.ts loadPortableModel: PortableLens's bounds, its
        // geometry in PortableUnit's frame, so the node's own transform is left out as three's is).
        const auto model = readBytes(root / "models/portable_orbis.glb");
        const Glb glb(model);
        const auto& nodes = glb.doc.at("nodes");
        const auto& lens = nodes.at(glb.find("PortableLens"));
        const auto& primitive = glb.doc.at("meshes").at(lens.at("mesh").get<int>()).at("primitives").at(0);
        const auto& bounds = glb.doc.at("accessors").at(primitive.at("attributes").at("POSITION").get<int>());
        for (size_t i = 0; i < orbisKit.portableLensCentre.size(); ++i)
            orbisKit.portableLensCentre[i] =
                (bounds.at("min").at(i).get<float>() + bounds.at("max").at(i).get<float>()) * .5f;
    }
    // places.json's 小学校 (portableOrbis.ts planPortable keeps SCHOOL_KIND named with SCHOOL_WORD): only
    // where they are, as the names are never shown.
    const auto places = readJson(data / "places.json");
    for (const auto& row : places.value("schools", Json::array())) {
        using namespace orbis::rules::portable;
        const bool isSchool = row.is_array() && row.size() >= 4 && row[2] == SCHOOL_KIND &&
                              row[3].is_string() && row[3].get<string>().find(SCHOOL_WORD) != string::npos;
        if (isSchool)
            schools.push_back(project(row[0].get<double>(), row[1].get<double>()));
    }
    warpPlaces.insert(warpPlaces.end(), poiSpots.begin(), poiSpots.end());
    warpPlaces.insert(warpPlaces.end(), destinations.begin(), destinations.end());
    // The expressway's spots last, found by 高速 / 都市高速 / expressway too (main.ts expresswayPlaces);
    // the entrances among them are 広域地図's green dots. Both at the spot on the deck, as the Web.
    for (const auto& spot : expressway) {
        const atlas::Spot place{spot.name, spotKind(spot.role), "", rules::XW_AKA, spot.lat, spot.lon};
        warpPlaces.push_back(place);
        if (spot.role == DeckSpot::Role::Entrance)
            entrances.push_back(place);
    }
    starts = {{{}, "東京駅・丸の内", "station", "Tokyo Station"},
              {project(139.76759, 35.67039), "銀座四丁目", "landmark", "Ginza"},
              landmarks.at(0).location,
              landmarks.at(1).location,
              {project(139.70045, 35.65949), "渋谷駅前", "station", "Shibuya"},
              {project(139.6921, 35.6902), "西新宿・都庁前", "station", "Shinjuku"},
              {project(139.7751, 35.6984), "秋葉原駅", "station", "Akihabara"},
              {project(139.7711, 35.6298), "お台場", "landmark", "Odaiba"},
              {project(139.7486, 35.6543), "芝公園", "landmark", "Shiba Park"}};
    // The other regions' stations (startPoint.ts START_STATIONS: 千葉駅), read from the Web's table
    // by AtlasRules.cmake; the ward stands as the alias, as on the start map's dot. Why after the
    // listed ones and not where the Web lists it (after the towers): a start is kept as its index
    // (the save's `start`, the API's `warp`/`route` start, the scenarios), so the first nine
    // keep their numbers.
    for (const auto& station : atlas::START_STATIONS)
        starts.push_back({project(station.lon, station.lat), station.name, "station", station.ward});
}
const char* Catalog::spotKind(DeckSpot::Role role) {
    using enum DeckSpot::Role;
    return role == Entrance ? atlas::text::warp_kind_xwEntrance
           : role == Exit   ? atlas::text::warp_kind_xwExit
                            : atlas::text::warp_kind_xwRoute;
}
Place Catalog::spotPlace(int index, bool direct) const {
    const auto& spot = expressway.at(size_t(index));
    const bool atFoot = !direct && spot.role == DeckSpot::Role::Entrance && spot.approach;
    return {atFoot ? spot.approach->p : spot.p, spot.name, "expressway", rules::XW_AKA, 0, index, direct};
}
int Catalog::spotNamed(const string& name) const {
    for (size_t i = 0; i < expressway.size(); ++i)
        if (expressway[i].name == name)
            return int(i);
    return -1;
}
std::optional<string> Catalog::routeName(const string& text) const {
    return tokyo::routeName(text, operatorWords);
}
string Catalog::display(string text) const {
    for (const auto& word : operatorWords) {
        size_t i = 0;
        while ((i = text.find(word, i)) != string::npos) {
            text.replace(i, word.size(), "都市高速");
            i += string("都市高速").size();
        }
    }
    return text;
}
const vector<atlas::IntRing>& Catalog::wardOutline() const {
    std::call_once(outlined, [this] {
        atlas::Outline edges;
        for (const auto& t : towns)
            for (const auto& ring : t.corners)
                edges.add(ring);
        outline = edges.rings();
    });
    return outline;
}
const vector<far::LightPath>& Catalog::farPaths() const {
    std::call_once(farRead, [this] {
        const auto began = std::chrono::steady_clock::now();
        // One try round all of it, as the Web's load(): a file that does not read leaves every road dark,
        // the decks too, and the city draws without the lights.
        try {
            const auto data = root / "data";
            const auto file = readJson(data / "farlights/roads.json");
            vector<far::RoadRow> rows;
            for (const auto& r : file.at("roads"))
                rows.push_back({r.at(0).get<int>(), r.at(1).get<int>() == 1, r.at(2).get<vector<long long>>(),
                                r.at(3).get<vector<int>>()});
            const auto roads = far::readRoads(file.at("version").get<int>(), rows);
            if (!roads)
                throw std::runtime_error("another version of data/farlights/roads.json");
            auto streets = far::streetPaths(*roads);
            // The tiles the constructor reads for the spots. Why read again and not kept from there: the
            // spots' index drops the structure and the stations' heights, and most starts lay no lights.
            // Why named copies: a range over a member of a temporary would outlive it (before C++23).
            const auto meta = readJson(data / "expressway/meta.json");
            vector<far::DeckChunk> chunks;
            for (const auto& key : meta.at("tiles")) {
                const auto path = data / "expressway" / (key.get<string>() + ".json");
                if (!fs::exists(path))
                    continue;
                const auto tile = readJson(path);
                for (const auto& c : tile.at("chunks"))
                    chunks.push_back({c.at("run").get<string>(), c.at("cls").get<string>(),
                                      c.at("structure").get<string>(), c.at("k").get<int>(),
                                      c.at("lanes").get<int>(), c.at("st").get<vector<double>>()});
            }
            // Why the decks always, where the Web lights them only with ?expressway: the Mac always
            // draws them.
            auto paths = far::deckPaths(chunks, int(streets.size()));
            const auto decks = paths.size();
            paths.insert(paths.end(), std::make_move_iterator(streets.begin()),
                         std::make_move_iterator(streets.end()));
            farLightPaths = std::move(paths);
            const auto spent = std::chrono::steady_clock::now() - began;
            log("far_paths_read",
                {{"roads", roads->size()},
                 {"decks", decks},
                 {"paths", farLightPaths.size()},
                 {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
        } catch (const std::exception& e) {
            log("far_lights_failed", {{"reason", e.what()}});
        }
    });
    return farLightPaths;
}
const Town* Catalog::town(Point p) const {
    for (const auto& t : towns)
        if (t.box.contains(p)) {
            bool hit = false;
            for (const auto& ring : t.rings)
                hit ^= inside(p, ring);
            if (hit)
                return &t;
        }
    return nullptr;
}
vector<int> Catalog::search(Point p, const string& query, bool stations) const {
    vector<int> result;
    const auto key = lower(query);
    for (size_t i = 0; i < places.size(); ++i) {
        const auto& a = places[i];
        if (stations && a.category != "station")
            continue;
        if (!key.empty() && lower(a.name + " " + a.alias).find(key) == string::npos)
            continue;
        result.push_back(int(i));
    }
    std::stable_sort(result.begin(), result.end(),
                     [&](int a, int b) { return squared(places[a].p - p) < squared(places[b].p - p); });
    return result;
}

namespace {
// The ramps' feet joined to the streets, with one line of what was joined and one for each that was not.
void joinFeet(const City& city, vector<Road>& segments) {
    const auto began = std::chrono::steady_clock::now();
    const auto joined = joinRamps(segments, city.decks);
    const auto spent = std::chrono::steady_clock::now() - began;
    const int feet = joined.ahead + joined.inside + joined.steep + int(joined.unattached.size());
    const bool hasFeet = feet > 0;
    if (!hasFeet)
        return;
    for (const auto& end : joined.unattached)
        log("ramp_unattached", {{"run", end.run}, {"end", end.start ? "start" : "end"}});
    log("ramps_joined",
        {{"feet", feet},
         {"ahead", joined.ahead},
         {"inside", joined.inside},
         {"steep", joined.steep},
         {"unattached", joined.unattached.size()},
         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
}
} // namespace

SectionWays sectionWays(int code, int second, float along) {
    using namespace rules;
    const bool laneRow = code == busPriorityCode || code == busLaneCode;
    const bool oneSided = laneRow && second != BOTH_WAYS_ROW;
    if (!oneSided)
        return {};
    const int side = along > 0 ? ONE_SIDED_ROW_SIDE : -ONE_SIDED_ROW_SIDE;
    return {side > 0, side < 0};
}
bool RuleTime::inForce(RuleClock at) const {
    // A window over midnight belongs to the day it starts on (spec 3.7, ruleTime.ts windowHits).
    const auto hits = [&](const RuleWindow& w) {
        const bool overnight = w.start > w.end;
        const bool inside = overnight ? (at.minutes >= w.start || at.minutes < w.end)
                                      : (at.minutes >= w.start && at.minutes < w.end);
        const int day = (at.weekday + (overnight && at.minutes < w.end ? 6 : 0)) % 7;
        const bool saturday = day == 6, sunday = day == 0;
        const bool allowed = w.day == 0 || w.day == 99 ||
                             ((w.day == 1 || w.day == 2) && (saturday || sunday)) ||
                             ((w.day == 3 || w.day == 5) && sunday) || (w.day == 4 && saturday);
        return inside && allowed;
    };
    const bool isWithin = on.empty() || std::any_of(on.begin(), on.end(), hits);
    return isWithin && std::none_of(off.begin(), off.end(), hits);
}
bool RuleTime::allDay() const {
    const bool isWholeDay = std::any_of(on.begin(), on.end(), [](const RuleWindow& w) {
        return w.start == 0 && w.end == 1440 && w.day == 0;
    });
    // ruleTime.ts readTime turns a block with no `on` into ALWAYS whatever its `off` says, so isAllDay
    // holds for it; inForce here keeps such an `off` (an older native reading), which allDay does not follow.
    return on.empty() || (off.empty() && isWholeDay);
}
bool Road::inForce(int code, RuleClock at, int sign) const {
    std::uint8_t found = 0;
    for (const auto& rule : sections) {
        const bool covers = sign == 0 || (sign > 0 ? rule.forward : rule.backward);
        const bool holds = rule.code == code && covers && rule.time.inForce(at);
        if (holds)
            found |= rule.samples;
    }
    return std::popcount(found) >= sectionQuorum;
}
void Road::addSection(int code, RuleTime time, int sign) {
    sections.push_back({code, std::move(time), sign >= 0, sign <= 0, 0xff});
}

City::City(const Catalog& catalog, Point c, Survey data, int minutes, int weekday, std::optional<Date> day)
    : center(c), survey(std::move(data)) {
    if (const auto t = catalog.town(c))
        district = t->name;
    Sources source(c, minutes, weekday);
    dayOff = source.clock.weekday == 0 || source.clock.weekday == 6;
    for (const auto& block : survey.poleRoads)
        for (const auto& f : block->features) {
            const bool area = f.kind == Feature::Carriageway || f.kind == Feature::Junction ||
                              f.kind == Feature::Walk || f.kind == Feature::Island;
            if (!area || f.rings.empty())
                continue;
            const auto box = bounds(f.rings.front());
            surveyedRoadGrid.add(int(surveyedRoads.size()), box.lo, box.hi);
            surveyedRoads.push_back({f.kind, f.rings});
        }
    const auto tile = Tile::at(c, 14);
    for (int j = -1; j <= 1; ++j)
        for (int i = -1; i <= 1; ++i)
            loadLocalTile(catalog, tile.offset(i, j), source, *this);
    streets(*this, source);
    water.build(*this);
    removeViaductPavement(*this, source.segments);
    joinFeet(*this, source.segments);
    graph.build(std::move(source.segments), polygons);
    graph.rulesAt = source.clock;
    if (survey.web)
        for (const auto& r : graph.roads) {
            if (r.web < 0)
                continue;
            // Where each node of the web's streets lay on GSI's line (Graph::surveyed), as after the native
            // fit.
            const auto& line = survey.web->streets[size_t(r.web)].source;
            for (const int id : {r.from, r.to}) {
                auto& node = graph.nodes[size_t(id)];
                float gap = std::numeric_limits<float>::max();
                for (size_t i = 1; i < line.size(); ++i) {
                    const auto q = nearest(node.p, line[i - 1], line[i]);
                    const float d = distance(node.p, q);
                    if (d >= gap)
                        continue;
                    gap = d;
                    node.adjustment = node.p - q;
                }
            }
            graph.fit.matched += int(survey.web->streets[size_t(r.web)].fitted);
            graph.fit.shifted += int(std::abs(r.fitShift) >= rules::FIT_MIN_SHIFT);
            graph.fit.maxShift = std::max(graph.fit.maxShift, std::abs(r.fitShift));
        }
    for (size_t i = 0; i < polygons.size(); ++i) {
        const auto& area = polygons[i];
        if (area.rings.empty() || area.kind == Feature::Track || area.kind == Feature::Park)
            continue;
        const auto box = bounds(area.rings.front());
        surfaces.add(int(i), box.lo, box.hi);
    }
    for (size_t i = 0; i < graph.nodes.size(); ++i) {
        const auto& n = graph.nodes[i];
        if (!n.junction() || graph.roads[n.out.front().edge].layer() != 0)
            continue;
        const Point half{n.radius + 4, n.radius + 4};
        junctions.add(int(i), n.p - half, n.p + half);
    }
    fitRiverCrossings(*this);
    indexRoadSurfaces();
    architecture(catalog, *this, source.cuts);
    // PLATEAU's 歩道部 come with the inner nine road tiles (Stream::load). Beyond them, and offline,
    // nothing tells a surveyed street from an unsurveyed one, so no 歩道 is planned there.
    if (survey.online()) {
        const auto middle = Tile::at(c);
        Box area;
        area.add(middle.offset(-1, -1).point());
        area.add(middle.offset(2, 2).point());
        plannedSidewalks = planSidewalks(*this, area);
    }
    buildRailway();
    rooftop::plan(*this, source.cuts);
    // Signals, painted crossings and waiting pedestrians must all see the
    // same alignment after the pavement fit, before any stop lines are set.
    const auto measured = crossings.size();
    crossings = graph.matchCrossings(crossings, this);
    graph.controls(source.lights, source.stops, crossings, source.painted);
    buildDeckPiers(source.supports);
    buildWalkways();
    buildRetainingWalls();
    // On the finished graph (its chains and the hour's lanes). Before the street furniture, which does not
    // keep off the devices: their feet are not reserved yet.
    orbis = orbis::plan(*this, catalog.orbis, radius);
    // The 電柱 come before the posts, from what the hour leaves alone: the posts follow the hour's
    // closures and one-way, and this City is rebuilt round the same centre every 5 minutes. They are
    // planned against no posts (an empty StreetPlan); the posts keep off them instead (StreetPlan.cpp).
    auto utility = poles::plan(*this, StreetPlan{}, poles::PLAN_RADIUS);
    // Traffic controls must keep their sites when optional shopfronts change.
    street = planStreet(*this, catalog, std::move(utility));
    for (const auto p : street.signalIslands) {
        Ring ring;
        constexpr int sides = 16;
        for (int i = 0; i < sides; ++i)
            ring.push_back(p + heading(2 * pi * i / sides) * StreetPlan::islandRadius);
        const auto box = bounds(ring);
        surfaces.add(int(polygons.size()), box.lo, box.hi);
        polygons.push_back({Feature::Island, {std::move(ring)}});
    }
    // Stood after the posts took their sites round them, before the kerbside fills in round both.
    poles::install(*this);
    // The day's 可搬式 units after the posts and the 電柱 stood, which their tripods step off (the posts stay
    // where they are whatever the day); before install stands them with the devices.
    orbis::placeUnits(*this, day, catalog.schools, catalog.orbisKit);
    // After the posts and the 電柱, whose places they leave as they were (the Web's signals and lamps do
    // not keep off the devices either), before the shop signs, the kerbside and the trees, which keep off
    // them (main.ts chainSpots, signboards and streetTrees take orbis.feet).
    orbis::install(*this, catalog.orbisKit);
    // After the posts and the 電柱 (a pole sign keeps off them), before the kerbside, which keeps off
    // the signs' walls and the store fronts (Kerbside.cpp mount).
    chain::place(*this, catalog);
    // After the chains' pole signs and the posts and wires they keep off; the kerbside stands under them.
    signboard::plan(*this, catalog);
    kerbside::furnish(*this, catalog);
    // Last: a ramp's walls are cut back by the surfaces round its foot, the signals' islands among them,
    // and the boards hang on the walls as they are drawn.
    entrances = entrance::planEntrances(*this, catalog.tollBooths);
    int streets = 0, closed = 0, raised = 0;
    for (const auto& road : graph.roads) {
        if (road.deck)
            continue;
        ++streets;
        raised += int(road.elevation > 0);
        closed += int(road.closed());
    }
    const bool excessive = closed >= rules::CLOSED_MIN_WARN && closed > rules::CLOSED_SHARE_WARN * streets;
    if (excessive)
        log("closures_implausible_share", {{"streets", streets},
                                           {"closedRoads", closed},
                                           {"maxShare", rules::CLOSED_SHARE_WARN},
                                           {"x", c.x},
                                           {"z", c.z}});
    log("city_ready", {{"roads", graph.roads.size()},
                       {"streets", streets},
                       {"closedRoads", closed},
                       {"signals", graph.signals.size()},
                       {"surveyedCrossings", measured},
                       {"crossings", crossings.size()},
                       {"walkLegs", walkLegs.size()},
                       {"plannedSidewalks", plannedSidewalks.pieces},
                       {"plannedSidewalkM", std::round(plannedSidewalks.metres)},
                       {"furniture", furniture.size()},
                       {"utilityPoles", street.utility.poles.size()},
                       {"bridgeSegments", raised},
                       {"fittedRoads", graph.fit.matched},
                       {"shiftedRoads", graph.fit.shifted},
                       {"maxShiftM", graph.fit.maxShift},
                       {"buildings", buildings.size()},
                       {"trees", trees.size()},
                       {"openStructures", openStructures},
                       {"openCuts", openCuts},
                       {"coveredCuts", coveredCuts},
                       {"railSpans", rails.size()},
                       {"railPiers", piers.size()},
                       {"deckPiers", deckPiers.size()},
                       {"pierSites", source.supports.size()},
                       {"online", survey.online()}});
}
std::optional<Feature::Kind> City::surfaceAt(Point p) const {
    std::optional<Feature::Kind> hit;
    surfaces.visit(p, 0, [&](int i) {
        if (hit == Feature::Walk || hit == Feature::Island)
            return;
        const auto& area = polygons[i];
        if (hit && area.kind == Feature::Water)
            return;
        bool contained = false;
        for (const auto& ring : area.rings)
            contained ^= inside(p, ring);
        if (contained)
            hit = area.kind;
    });
    return hit;
}
bool City::surveyedRoadway(Point p) const {
    bool road = false, walk = false;
    surveyedRoadGrid.visit(p, 0, [&](int i) {
        const auto& area = surveyedRoads[size_t(i)];
        bool contained = false;
        for (const auto& ring : area.rings)
            contained ^= inside(p, ring);
        if (!contained)
            return;
        const bool paved = area.kind == Feature::Walk || area.kind == Feature::Island;
        (paved ? walk : road) = true;
    });
    return road && !walk;
}
std::optional<float> City::roadwayEdge(Point centre, Point out, float from) const {
    const auto roadway = [&](float d) { return surveyedRoadway(centre + out * d); };
    if (!roadway(from))
        return from;
    const int steps = int(std::round(float(rules::REACH_OUT) / rules::SCAN_STEP));
    for (int i = 1; i <= steps; ++i) {
        float hi = from + float(i) * rules::SCAN_STEP;
        if (roadway(hi))
            continue;
        float lo = hi - rules::SCAN_STEP;
        for (int k = 0; k < 4; ++k) {
            const float mid = (lo + hi) * .5f;
            (roadway(mid) ? lo : hi) = mid;
        }
        return hi;
    }
    return {};
}
bool City::onSidewalk(Point p) const {
    const auto area = surfaceAt(p);
    return area == Feature::Walk || area == Feature::Island;
}
float City::roadGap(Point p) const {
    // A narrow service road can be closer to a point that is still inside a wider road.
    float gap = 100;
    graph.edges.visit(p, 21, [&](int id) {
        const auto& road = graph.roads[id];
        if (road.layer() != 0 || road.underground)
            return;
        gap = std::min(gap, distance(p, nearest(p, road.a, road.b)) - road.laneSpan() * .5f);
    });
    return gap;
}
float City::junctionGap(Point p) const {
    float result = 100;
    junctions.visit(p, 0, [&](int i) {
        const auto& n = graph.nodes[i];
        result = std::min(result, distance(n.p, p) - n.radius);
    });
    return result;
}
void City::addWall(Point a, Point b, float bottom, float top, Struck what) {
    obstacles.add(int(walls.size()), a, b);
    walls.push_back({a, b, bottom, top, what});
}
bool City::inBuilding(Point p, float y) const {
    bool hit = false;
    buildingGrid.visit(p, 0, [&](int index) {
        const auto& b = buildings[index];
        const bool occupied = !b.open && b.bottom < y + 2 && b.top >= y;
        if (!hit && occupied && b.covers(p))
            hit = true;
    });
    return hit;
}
bool City::blocked(Point p, float height, float r) const {
    bool hit = false;
    obstacles.visit(p, r, [&](int index) {
        const auto& wall = walls[index];
        if (height + 1.5f < wall.bottom || height > wall.top)
            return;
        hit |= squared(p - nearest(p, wall.a, wall.b)) < r * r;
    });
    return hit;
}
bool City::collision(Point p, Point dir, float height, float halfWidth, float halfLength) const {
    return BodySweep(p, dir, height, {halfLength, halfWidth}).walls(*this).has_value();
}
const Road* City::supportingRoad(Point p, float last, std::optional<int> layer) const {
    const auto match = graph.locate(p, 22, {}, last, false, layer);
    if (!match)
        return nullptr;
    const auto& r = graph.roads[match.step.edge];
    return match.gap <= r.width * .5f + .4f ? &r : nullptr;
}
float City::roadHeight(Point p, float last, std::optional<int> layer) const {
    const auto* road = supportingRoad(p, last, layer);
    return road ? road->height(p) : surfaceHeight(p);
}
bool City::carFits(Point p, Point dir, float height, bool onStreet) const {
    if (collision(p, dir, height))
        return false;
    if (!onStreet)
        return true;
    for (float along : {-2.12f, 0.f, 2.12f})
        for (float offset : {-.92f, 0.f, .92f})
            if (onSidewalk(p + dir * along + left(dir) * offset))
                return false;
    return !nearCut(p, .92f);
}
Match City::spawn(Point p, Point dir, int layer, bool align) const {
    Match result;
    float score = 1e7f;
    auto search = [&](float range) {
        graph.edges.visit(p, range, [&](int id) {
            const auto& road = graph.roads[id];
            if (road.layer() != layer || road.closed() || road.width < 3 || road.length() < 3.6f)
                return;
            for (int sign : {1, -1}) {
                if (!road.lanes(sign))
                    continue;
                const auto d = road.direction(sign);
                const bool wrongDirection = align && dot(d, dir) < .5f;
                if (wrongDirection)
                    continue;
                const auto margin = sign > 0 ? road.trimEnd : road.trimStart;
                const auto entry = sign > 0 ? road.trimStart : road.trimEnd;
                const auto first = std::max(1.7f, entry + 1.f),
                           last = road.length() - std::max(1.7f, margin + 3.45f);
                const bool blockedByJunction = last <= first;
                const auto along = blockedByJunction ? road.length() * .5f
                                                     : clamp(dot(p - road.start(sign), d), first, last);
                const auto q = road.lanePoint(sign, along);
                const bool intersection = layer == 0 && (junctionGap(q) < 2.5f || blockedByJunction);
                const float cost = distance(q, p) + (align ? 30.f : 6.f) * (1 - dot(dir, d)) +
                                   (road.width < 5 ? 6.f : 0.f) + (intersection ? 48.f : 0.f);
                if (cost >= score || cost > range || !carFits(q, d, road.height(q), layer == 0))
                    continue;
                const auto closest = graph.locate(q, 14, d, road.height(q), false, layer);
                if (!closest || graph.roads[closest.step.edge].layer() != layer ||
                    (closest.step.edge != id && closest.side < -.6f))
                    continue;
                auto route = graph.follow(q, d, 95, road.height(q), false, layer);
                const bool connected =
                    closest && bool(graph.through[closest.step.edge][closest.step.sign > 0 ? 0 : 1]);
                const float rank =
                    cost + std::max(0.f, 58 - route.length()) * .52f + (connected ? 0.f : 62.f);
                if (rank >= score)
                    continue;
                // Keep an explicitly requested bearing exact. For a named place, a
                // blocked lane is a last resort if no other street is nearby.
                const bool blockedAhead =
                    !align && layer == 0 && !clearDeparture(*this, std::move(route), playerBody);
                const float departureRank = rank + (blockedAhead ? 90.f : 0.f);
                if (departureRank >= score)
                    continue;
                score = departureRank;
                result = {{id, sign}, q, distance(p, q), along, road.laneOffset(sign)};
            }
        });
    };
    search(65);
    if (align || layer != 0)
        return result;
    if (!result || score > 65)
        search(320);
    if (!result)
        search(1000);
    return result;
}
} // namespace tokyo
