#pragma once
#include "Atlas.hpp"
#include "ChainSpots.hpp"
#include "Collision.hpp"
#include "Core.hpp"
#include "Entrance.hpp"
#include "ExpresswaySpots.hpp"
#include "Facade.hpp"
#include "FarLights.hpp"
#include "Kerbs.hpp"
#include "Kerbside.hpp"
#include "Orbis.hpp"
#include "ReleaseNotes.hpp"
#include "Rooftops.hpp"
#include "Seasons.hpp"
#include "Signboards.hpp"
#include "StreetPlan.hpp"
#include "StreetRules.hpp"
#include "VehicleRules.hpp"
#include "Waterways.hpp"
#include <functional>
#include <memory>
#include <mutex>
#include <set>

namespace tokyo {
struct Place {
    Point p;
    string name, category, alias;
    int reward = 0;
    // A named place of the expressway (an index into Catalog::expressway), -1 for any other place. Its
    // `p` is where the town is loaded round: an entrance's ramp foot, else the spot on the deck.
    int spot = -1;
    // Onto the deck itself, an entrance's too (都市高速へ: the one tap is for getting on now).
    bool direct = false;
};
struct Town {
    Box box;
    vector<Ring> rings;
    string name, ward;
    // People per km² (areas.json d and dd): those who live here and those here in the daytime.
    int residents = 0, daytime = 0;
    // The rings as areas.json has them (1e-5° integers): the play area's outline needs corners
    // that meet exactly, which the projected floats above no longer do.
    vector<atlas::IntRing> corners;
    // The town without its ward (芝公園四丁目), and a point in it to go to.
    string local;
    atlas::LatLon point;
};
struct Landmark {
    Place location;
    string model, node;
    float yaw = 0, base = 0, height = 0;
    Ring footprint;
};
struct Catalog {
    explicit Catalog(fs::path root);
    const Town* town(Point point) const;
    vector<int> search(Point p, const string& query, bool stations = false) const;
    fs::path root;
    StreetAssets street;
    vector<Place> places;
    std::map<string, Point> busStops;
    vector<GuidePlace> guidePlaces;
    vector<Town> towns;
    vector<Landmark> landmarks;
    vector<Place> starts;
    vector<string> attribution;
    vector<string> operatorWords;
    // The named places of the expressway to move to (入口・出口・路線), from every tile of
    // data/expressway as the Web's list reads them (expresswayWarp.ts fetchExpresswayTiles).
    vector<DeckSpot> expressway;
    // The OSM 料金所 of the 23 wards (src/expressway/tollBooths.ts), where the entrances' ETC gates stand.
    // Only the booths: a toll_gantry is a free-flow gantry with no bar.
    vector<Point> tollBooths;
    // The オービス of police.json (`orbis`), each City placing those round its centre (Orbis.cpp).
    vector<orbis::Entry> orbis;
    // places.json's 小学校 (kind 0 named with 小学校, portableOrbis.ts planPortable), which draw the 可搬式
    // units.
    vector<Point> schools;
    // orbis.glb's layout figures (its root's extras), which the City needs before any model is imported:
    // the Web reads them with the model, but here the strobes' poses are planned with the City.
    orbis::Kit orbisKit;
    // roadNames.ts routeName over operatorWords.
    std::optional<string> routeName(const string& text) const;
    // The kind of each species of data/trees/meta.json, by its number in the tree tiles; none for
    // a species with no model (palms, bamboo).
    vector<std::optional<season::TreeKind>> treeKinds;
    // The made-up chains (assets/chainspots/chains.json) and the places of the real ones they stand at
    // (data/chainspots.json), whose fronts each City judges round its centre (ChainSpots.cpp).
    chain::Chains chains;
    vector<chain::Site> chainSites;
    // The 袖看板's made-up shops (assets/signboards/shops.json): each face's kind and the sheet.
    signboard::Shops signShops;
    // The version line from release.txt (ReleaseInfo.cmake); empty without it.
    string release;
    // リリースノート's lines, newest version first (ReleaseNotes.hpp); empty without release-notes/.
    vector<notes::Line> notes;
    // pois.json's categories: their names, dot colours (0xRRGGBB) and points.
    struct Category {
        string id, label;
        unsigned color = 0;
        int points = 0;
    };
    vector<Category> categories;
    // places[0, poiCount) are pois.json's spots; destinations.json's follow.
    size_t poiCount = 0;
    // 広域地図's places in the data's own degrees (a projected float would move them by centimetres):
    // the landmarks to go to (landmarkEntry.ts landmarkPlaces: warpAt for the model's place, without
    // excludeFromWarp), pois.json's spots (poiSpots[i] is places[i]), and what 移動 searches
    // (main.ts warpPlaces): landmarks, wards, 運転免許試験場, 警察署, spots and destinations.
    vector<atlas::Spot> landmarkSpots, poiSpots, warpPlaces;
    // The 都市高速's entrances as 広域地図 dots (main.ts spots: expresswayPlaces of the entrance kind),
    // drawn in green from z12.
    vector<atlas::Spot> entrances;
    // A spot of `expressway` as a place to move to (main.ts expresswayPlaces): loaded round its ramp's
    // foot for an entrance that has one, unless `direct`.
    Place spotPlace(int index, bool direct = false) const;
    // The spot of that name, or -1 (the names are one per spot, expresswaySpots).
    int spotNamed(const string& name) const;
    // 都市高速の入口 / 出口 / 路線 (warp.kind.xw*).
    static const char* spotKind(DeckSpot::Role role);
    string display(string text) const;
    // The outline of the play area (every town of areas.json: the 23 wards, 千葉市中央区), chained on
    // first use: every CLI start builds a catalog, few draw a map.
    const vector<atlas::IntRing>& wardOutline() const;
    // The far traffic's lights' roads (data/farlights/roads.json) and the expressway decks, the decks
    // first (farLights.ts load), read on the first scene that lays them: the CLI's checks build a
    // catalog and never a scene.
    const vector<far::LightPath>& farPaths() const;

  private:
    mutable std::once_flag outlined, farRead;
    mutable vector<atlas::IntRing> outline;
    mutable vector<far::LightPath> farLightPaths;
};
// Whether a building at `p` gives way to a landmark's own model: in its footprint or within `pad` of its
// place (the town's buildings and the far skyline's alike; the Rainbow Bridge stands over none).
bool landmarkSite(const Catalog& catalog, Point p, float pad);

struct Triangle {
    std::array<Point, 3> p;
    std::array<float, 3> y;
};
struct Building {
    Box box;
    float bottom = 0, top = 0;
    vector<Triangle> faces;
    vector<std::pair<Point, Point>> walls;
    district::Record record;
    bool canopy = false, open = false;
    // The height before the building was cut down under a deck (DeckCuts.cpp); 0 on one that was not. Its
    // outer walls keep the look of the whole building, as the Web's, which chooses them before the cut.
    float surveyedHeight = 0;
    bool covers(Point point) const;
    // The height of its roof over `point` (the highest of its faces whose plan holds it), none outside.
    // A building with no faces (a footprint's block) answers its top within its walls' outline. Why
    // not the outline alone, as covers: a building whose walls Tiles.cpp could not read (PLATEAU leans
    // some a few cm) has none, while its roof is drawn all the same.
    std::optional<float> roofAt(Point point) const;
};
struct Feature {
    enum Kind { Road, Water, Footprint, Walk, Island, Park, Track, Carriageway, Junction, RoadEdge };
    Kind kind = Road;
    vector<Ring> rings;
    float width = 0;
    bool bridge = false, tunnel = false;
    int roadClass = 0, elevation = 0;
};
struct Block {
    Tile tile;
    vector<Feature> features;
};
struct DEM {
    Tile tile;
    vector<float> samples;
    void fillBlanks();
    float height(Point p) const;
};
namespace web {
struct Network;
}
struct Survey {
    vector<std::shared_ptr<const Block>> blocks;
    // PLATEAU's road tiles over the inner 5×5 (Stream::load), the inner nine of them also in `blocks`:
    // what the 電柱 read the 車道部 from, so a City rebuilt round a centre up to recentreDistance off
    // reads the same 車道部 under every pole it draws (UtilityPoles.cpp offRoadway).
    vector<std::shared_ptr<const Block>> poleRoads;
    vector<std::shared_ptr<const DEM>> terrain;
    vector<std::shared_ptr<const vector<Building>>> models;
    // The web game's streets of the inner nine tiles (WebRoads.hpp); none with --no-web-roads,
    // and where they could not be computed.
    std::shared_ptr<const web::Network> web;
    float height(Point p) const;
    int buildingCount() const;
    bool online() const { return !blocks.empty(); }
};
struct Tree {
    Point p;
    float height, crown;
    int species;
    // None: the species has no model and the tree is not planted.
    std::optional<season::TreeKind> kind;
};
struct Polygon {
    Feature::Kind kind;
    vector<Ring> rings;
};
enum class RoadForm { Street, Bridge, Viaduct, Embankment, Cut, Tunnel };
// The moment the JARTIC hours are read at (src/time/ruleTime.ts GameClock): the minute of the day and
// the weekday, 0 Sunday ... 6 Saturday. Why no 祝日 as the Web's has: native keeps no holiday calendar,
// and the day codes are read as the city has always read them (RuleTime::inForce).
struct RuleClock {
    int minutes = 720, weekday = 1;
};
// A window of a JARTIC row's hours: minutes of the day (start > end runs over midnight) and the spec's
// 曜日コード (0 every day).
struct RuleWindow {
    int start = 0, end = 1440, day = 0;
    bool operator==(const RuleWindow&) const = default;
};
// When a JARTIC row holds (src/time/ruleTime.ts RuleTime): within any of `on` (none: always) and none
// of `off`.
struct RuleTime {
    vector<RuleWindow> on, off;
    bool operator==(const RuleTime&) const = default;
    bool inForce(RuleClock at) const;
    // Round the clock, every day (ruleTime.ts isAllDay after readTime): `on` empty (readTime's ALWAYS, which
    // drops `off`), or no `off` and `on` holding 0–1440 of every day.
    bool allDay() const;
};
// One JARTIC section code on a road (src/world/roads.ts Segment.rules), with its hours and the ways
// along the road it covers: forward (a to b, the road's left side in left-hand traffic) and backward.
// `samples`: the points the road was asked at (City.cpp sampleShares) that found it, one bit each.
// Why each hour apart and not the first vote's alone, as applyRegulations keeps: rows of one code with
// other hours on the same street (a 7-9 row by a 17-19 one) would leave the street at the first one's.
struct SectionRule {
    int code = 0;
    RuleTime time;
    bool forward = true, backward = true;
    std::uint8_t samples = 0xff;
};
// The ways along a road a JARTIC section row covers (regulations.ts sectionSides, laneSectionMatcher):
// a lane row (24, 1112) drawn on one side covers ONE_SIDED_ROW_SIDE of its own coordinate order, so the
// road's forward way (its left) where the row runs along the road; any other row, both ways. `second`:
// the row's second number (BOTH_WAYS_ROW for both sides); `along`: the row's direction · the road's.
struct SectionWays {
    bool forward = true, backward = true;
    bool operator==(const SectionWays&) const = default;
};
SectionWays sectionWays(int code, int second, float along);
struct Road {
    Point a, b;
    int from = -1, to = -1;
    float width = 0, y0 = 0, y1 = 0;
    int forward = 1, backward = 1, limit = 0;
    float trimStart = 0, trimEnd = 0;
    float median = 0, fitShift = 0, originalWidth = 0;
    float surveyWidth = 0, originalMedian = 0, paintWidth = 0;
    bool fitted = false, estimatedLanes = false;
    string name;
    bool deck = false, bridge = false, underground = false, noOvertake = false, noChange = false;
    bool tunnel = false, underpass = false;
    float girder = 0, station = 0, stationSpan = 0;
    bool embankment = false;
    int elevation = 0, guideClass = 3;
    // The expressway run of a deck chunk (public/data/expressway, `run`); 0 off the expressway.
    std::int64_t run = 0;
    // This end meets the streets: a bridge street's bank, a ramp's connector or deck at the street.
    bool landA = false, landB = false, waterDeck = false;
    // The way at grade from a street to a ramp's foot (RampJoin.cpp): a part of the expressway, as the
    // Web's (roadClass ramp on the ground), so it is a deck too, but it stands on the ground with no slab
    // or parapets.
    bool connector = false;
    bool raisedStreet() const { return waterDeck || elevation > 0; }
    float deckSpan() const {
        return std::max(envelope(), width + (waterDeck ? 2 * rules::DECK_SIDEWALK : 0.f));
    }
    float rim0 = 0, rim1 = 0;
    int layer() const { return underpass ? -1 : deck ? 1 : 0; }
    bool cutsGround() const {
        if (!deck)
            return underpass && !underground;
        const bool shallow = std::min(rim0 - y0, rim1 - y1) < rules::HOLE_COVER_M;
        return embankment || (underground && (!tunnel || shallow));
    }
    RoadForm form() const {
        const bool covered = underpass ? underground : tunnel;
        if (covered)
            return RoadForm::Tunnel;
        if (underpass || underground)
            return RoadForm::Cut;
        if (embankment)
            return RoadForm::Embankment;
        if (bridge)
            return deck ? RoadForm::Viaduct : RoadForm::Bridge;
        return RoadForm::Street;
    }
    float rim(Point p) const { return mix(rim0, rim1, fraction(p, a, b)); }
    bool stopForward = false, stopBack = false, posted = false;
    // The JARTIC sections on the road (City.cpp matchSections) and how many of the sample points must
    // find a code (applyRegulations' Math.ceil(n / 2)).
    vector<SectionRule> sections;
    std::uint8_t sectionQuorum = 1;
    // A section code holds here at `at` (src/rules/sections.ts ruleInForce), for travel along `sign`
    // (0: either way, which every code but the bus lanes' is).
    bool inForce(int code, RuleClock at, int sign = 0) const;
    // A code over the whole road at all hours, or at `time`, along `sign` (0 both ways).
    void addSection(int code, RuleTime time = {}, int sign = 0);
    int closure = 0;
    // For the 可搬式 units (Orbis.cpp), which must stand where they stood whatever hour the City was built
    // for: the limit came from a 区域 (City.cpp's zones; the Web's limitKind "zone"), a 通行止め holds round
    // the clock here (whether or not `closure` is set at this hour), and the one-way the road is now comes
    // from a JARTIC row of some hours only.
    bool zoned = false, closedAllDay = false, timedOneWay = false;
    // The chunk of City::decks a deck piece was cut from; -1 off the expressway and on a connector.
    int chunk = -1;
    // A piece of the web's street of that number (Survey::web), -1 for a native road: the metres along the
    // street its ends stand at, and the inner points of the street they are (WebRoads.hpp Piece).
    int web = -1, vertexA = -1, vertexB = -1;
    float webFrom = 0, webTo = 0;
    // What the web's painted lines were laid out for, where the lanes were moved off a pavement since
    // (StreetFit.cpp WebFit): the lanes' span and the divider in it; 0 where they were not.
    float webSpan = 0, webMedian = 0;
    // Where a line `x` left of the axis in the web's section goes in this one: between the lanes it parted.
    float webLine(float x) const {
        if (webSpan <= 0)
            return x;
        const float side = std::abs(x), was = webMedian * .5f, now = median * .5f;
        const float outer = webSpan * .5f, edge = laneSpan() * .5f;
        const float at = side <= was     ? (was > 0 ? side / was * now : now)
                         : side >= outer ? edge + side - outer
                                         : now + (side - was) / (outer - was) * (edge - now);
        return std::copysign(at, x);
    }
    // Ends the piece at p, which lies on it, as its first part or as the rest.
    void cutWeb(Point p, bool rest) {
        if (web < 0)
            return;
        const float at = mix(webFrom, webTo, fraction(p, a, b));
        (rest ? webFrom : webTo) = at;
        (rest ? vertexA : vertexB) = -1;
    }
    // The lanes in a cutting of the width it was given (Underpass.cpp): two each way with a divider where it
    // is wide enough for them.
    void layInCut() {
        const bool isDivided = forward && backward && width > 11.8f;
        if (!isDivided)
            return;
        forward = backward = 2;
        median = .55f;
        paintWidth = 2.85f;
    }
    bool closed() const { return closure != 0; }
    float length() const { return distance(a, b); }
    Point direction(int sign = 1) const { return unit(b - a) * sign; }
    Point start(int sign) const { return sign > 0 ? a : b; }
    Point end(int sign) const { return sign > 0 ? b : a; }
    int endNode(int sign) const { return sign > 0 ? to : from; }
    int lanes(int sign) const { return sign > 0 ? forward : backward; }
    bool stop(int sign) const { return sign > 0 ? stopForward : stopBack; }
    float envelope() const { return surveyWidth > 0 ? surveyWidth : width; }
    float shoulders() const { return surveyWidth > 0 ? 2 * rules::shoulder : .55f; }
    float laneSpan() const {
        const float nominal = paintWidth > 0 ? paintWidth : surveyWidth > 0 ? rules::laneWidth : 3.5f;
        const int n = median > 0 ? 2 * std::max(forward, backward) : std::max(1, forward + backward);
        return std::min(width - shoulders(), nominal * n + median);
    }
    float laneWidth(int sign = 1) const {
        const bool divided = median > 0 && lanes(sign);
        return divided ? (laneSpan() - median) * .5f / lanes(sign)
                       : laneSpan() / std::max(1, forward + backward);
    }
    float laneBoundary(int index) const {
        return index <= forward ? laneSpan() * .5f - laneWidth() * index
                                : -laneSpan() * .5f + laneWidth(-1) * (forward + backward - index);
    }
    // The centre line of a two-way road, left of the axis along direction(): where Geometry paints it,
    // laneBoundary(forward), which is off the axis where the two ways have different lane counts. Why not
    // the axis, as the Web's lateral 0 is: the Web's segments have one lane count for both ways, so its
    // line is always on the axis, and here a 2+1 street's line is laneSpan/6 off it. With a median both
    // ways are laid out alike about the axis (laneBoundary(forward) is the median's left edge).
    float centreLine() const {
        const bool isTwoWay = forward > 0 && backward > 0;
        const bool isDivided = median > 0;
        if (!isTwoWay || isDivided)
            return 0;
        return laneBoundary(forward);
    }
    float laneOffset(int sign, int lane = 0) const {
        const int n = std::max(1, forward + backward);
        const bool single = n == 1;
        if (single)
            return 0;
        const float slot = clamp(lane, 0, std::max(0, lanes(sign) - 1)) + .5f;
        return median > 0 ? laneSpan() * .5f - slot * laneWidth(sign) : (.5f - slot / n) * laneSpan();
    }
    Point lanePoint(int sign, float along, int lane = 0) const {
        return start(sign) + direction(sign) * along + left(direction(sign)) * laneOffset(sign, lane);
    }
    float height(Point p) const { return mix(y0, y1, fraction(p, a, b)); }
    static constexpr float streetLift = .025f, deckLift = .055f;
    // Painted lines over the pavement; and a deck's 外側線: its middle's distance in from the edge of the
    // carriageway, and its width.
    static constexpr float lineLift = .021f, edgeLineInset = .62f, edgeLineWidth = .14f;
    float pavementLift() const { return deck && !underpass && !connector ? deckLift : streetLift; }
    // The layer of the graph's node at an end, which only roads of that layer share.
    int endLayer(bool lands) const {
        if (elevation)
            return lands ? layer() : elevation + 1;
        return lands ? 0 : layer();
    }
};
vector<Road> streetBridges(std::span<const Road> raised, std::span<const Road> atGrade,
                           const std::function<float(Point)>& height);
struct RoadEdge {
    Point a, b;
};
constexpr float underpassGrade = .065f;
// The most a ramp's foot may stand over or under the street it is joined to (m). Why a limit here and
// none in the Web: with no terrain loaded the streets lie at 0 m and the feet some 4 m up, and a car
// would be sent up a wall.
constexpr float footRise = 1.7f;
void fitUnderpasses(vector<Road>& roads, std::span<const RoadEdge> edges,
                    const std::function<float(Point)>& height);
struct LaneEvidence {
    int direction = 0, jartic = -1, forward = 0, backward = 0;
    float width = 0, separation = 0;
    // The one-way of `direction` holds for some hours only (Road::timedOneWay).
    bool timedOneWay = false;
};
void resolveLanes(Road& road, float surveyWidth, LaneEvidence evidence);
struct Step {
    int edge = -1, sign = 1;
    bool operator==(const Step&) const = default;
    explicit operator bool() const { return edge >= 0; }
};
struct Node {
    Point p;
    vector<Step> out;
    float radius = 0;
    int signal = -1;
    Point adjustment{};
    bool junction() const { return out.size() >= 3; }
    float markingInset(float trim) const { return std::max(trim, junction() ? radius + .18f : 0.f); }
};
enum class Lamp { Green, Yellow, Red };
enum class WalkLight { Go, Flash, Stop };
struct SignalSite {
    Point p;
    int flags = 0;
};
struct Crossing {
    static constexpr float halfBreadth = rules::CROSSWALK_DEPTH * .5f;
    Point a, b;
    int signal = -1, edge = -1;
    Point center() const { return (a + b) * .5f; }
    Point direction() const { return unit(b - a); }
};
struct Signal {
    Point p, axis;
    float offset;
    bool scramble = false;
    Lamp lamp(Point direction, double seconds) const;
    WalkLight walk(Point direction, double seconds) const;
    float walkLeft(Point direction, double seconds) const;
    float walkDuration(Point direction) const;
    float cycle() const;
    static int longestCycle();
};
struct Match {
    Step step;
    Point p;
    float gap = 1e8f, along = 0, side = 0;
    explicit operator bool() const { return bool(step); }
};
// How far the found point is left of the road's painted centre line (Road::centreLine), looking along the
// found step; Match::side is measured from the axis.
inline float leftOfCentreLine(const Road& road, const Match& m) {
    return m.side - float(m.step.sign) * road.centreLine();
}
struct Stop {
    Point line, dir;
    float width;
    int signal;
    bool mandatory;
    Point junction{};
    float beyond = 0;
    Step approach;
    bool covers(Point p, Step lane = {}) const {
        // Adjacent surveys can overlap. Only the assigned approach can
        // use the full paint width when planning through a bend.
        const bool assigned = approach && lane == approach;
        const float inset = assigned ? 0 : std::min(.52f, width * .15f);
        return std::abs(dot(p - line, left(dir))) <= width * .5f - inset;
    }
};
// Where a route ends. On a deck: a place of the expressway, which the street passing under it is not.
// Off a deck, `layer` (Road::layer) is the level the place is on: the street (0) by default, an
// underpass (-1) for a car followed down into one (Police::chaseTo).
struct RouteGoal {
    Point p;
    bool onDeck = false;
    int layer = 0;
    RouteGoal(Point point, bool deck = false) : p(point), onDeck(deck), layer(deck ? 1 : 0) {}
    RouteGoal(float x, float z) : p{x, z} {}
    // A place on the road of `level` (Road::layer): a deck's for 1, as RouteGoal(point, true).
    static RouteGoal onLevel(Point point, int level) {
        RouteGoal goal(point, level == 1);
        goal.layer = level;
        return goal;
    }
};
// classifyTurn (src/game/navigation.ts): the class of a move from the approach to the way out.
enum class Turn { Straight, SlightLeft, Left, SlightRight, Right, Uturn };
// A junction a route goes through, with the turn the 合図 check judges there (routeTurns, SignalLaw.cpp): by
// the streets it comes in and goes out on.
struct RouteTurn {
    // Where along the route the node falls, and where the turn is judged (the route's end where it ends
    // before that: `judged` false).
    float at = 0, judgedAt = 0;
    int node = -1;
    // + left, and its class. Of the junctions of one turn (JunctionTurn::continued) the first has the whole
    // of it, the others what they bend by.
    float degrees = 0;
    Turn turn = Turn::Straight;
    // The road in against the road out at the node (navigation.ts classifyTurn on the segments' tangents).
    float nodeDegrees = 0;
    bool judged = true;
    // The road in or out is the expressway's (a deck): drivePath.ts plans no lane for such a turn.
    bool expressway = false;
};
// A piece of the road of one step, by how far along it from its start that way (Match::along).
struct RoadSpan {
    Step step;
    float from = 0, to = 0;
};
struct LanePlan;
// How Graph::plan lays a route across the lanes.
struct RouteLanes {
    // In the lanes the lane plan takes (LanePlan.hpp), planned again round a turn they cannot reach; without,
    // in the leftmost lane of every road as drawn (a walk: navigation.ts plans no lanes on foot).
    bool planned = true;
    // The leftmost lane of every road (Guidance::planDrive's fallback where the planned lanes meet a wall on
    // this step), only the turns up to and through the first past it planned again round; none if it is
    // not on the route.
    Step leftmostTo{};
    // The moment the lanes keep out of the 路線バス等専用通行帯 and 優先通行帯 in force at (planLanes'
    // `busLanesAt`): the autopilot's plan alone. Why not every plan: the Web's drivePath.ts keeps out of
    // none, and the route by hand, the traffic's and the police's are drawn as the Web draws them.
    std::optional<RuleClock> busLanesAt{};
};
struct Route {
    static constexpr float arrivalRadius = 22;
    static constexpr float approachRadius = 180;
    vector<Step> steps, source;
    Ring path;
    vector<float> at;
    // The junctions it goes through, in order (Guidance::install fills them for the installed route).
    vector<RouteTurn> turns;
    // Graph::plan's lanes: the junctions the lane plan was given (routeTurns on the route traced without a
    // plan), the turns its right lane gets ready for; none for a route planned without lanes.
    // Guidance::install lists these, at where the installed route passes each node, as `turns` for the
    // 通行帯違反 check, so that the check and the plan read one list as laneUse.ts and laneFor read
    // route.maneuvers. Why not routeTurns on the installed route: City::prepareArrival can end it before a
    // right turn the plan got ready for (the right lane driven 92 m with no turn ahead, start 7 trip 49).
    std::optional<vector<RouteTurn>> laneTurns;
    // Graph::plan's lanes: where the plan holds the car in the right lane of a two-way road off a
    // 進路変更禁止 stretch's yellow line, before it or past it up to a turn too near to move across before
    // (LanePlan::rightHeld). The 通行帯違反 check does not take the right lane there as one, whichever way
    // the next turn goes.
    vector<RoadSpan> rightHeld;
    // Graph::plan's lanes: where the autopilot's plan keeps out of the leftmost lane of a bus lane in force
    // (LanePlan::busHeld). The 通行帯違反 check does not take the right lane there as one: the lane left of
    // it is one the car may not drive in (第20条の2第1項) or must leave for a bus at once (第2項).
    vector<RoadSpan> busHeld;
    // Graph::plan found no way round a turn or a joint its lanes cannot reach without crossing a yellow lane
    // line (LanePlan::blocked), or, in the leftmost lanes, the car sets off where they have it cross one
    // (LanePlan::crossesAtStart): the route still takes it.
    bool laneBlocked = false;
    // Guidance::planDrive's fallback in the leftmost lanes (RouteLanes::leftmostTo): the step after the first
    // turn past the walled one, where the route is planned again in the planned lanes (Game::tick).
    Step leftmostEnd{};
    float length() const { return at.empty() ? 0 : at.back(); }
    Point sample(float s) const;
    Point sample(float s, size_t& next) const;
    static constexpr float tangentReach = 1.65f;
    Point tangent(float s) const;
    float project(Point p, float lower = 0, float upper = 1e9f) const;
    void append(Point p, Step edge = {});
    Step stepAt(float s) const;
    bool empty() const { return path.size() < 2; }
};
struct FitSummary {
    int matched = 0, shifted = 0;
    float maxShift = 0;
};
struct Graph {
    FitSummary fit;
    vector<Node> nodes;
    vector<Road> roads;
    vector<Signal> signals;
    vector<Stop> stops;
    vector<std::array<Step, 2>> through;
    // The street from junction to junction each road is a piece of (the Web build's Segment): the
    // pieces joined at a node of two roads, numbered from 0, and whether the road runs the way the
    // chain is numbered (+1) or against it (-1). A new survey numbers them afresh, so whatever holds
    // a chain number lets go of it when the survey changes (Game::changeCity).
    struct ChainLink {
        int chain = -1, sign = 1;
        // How far along the chain (its way) the road begins.
        float start = 0;
    };
    vector<ChainLink> chainLinks;
    // Each chain's roads in its order, its end nodes (-1 for a road of a graph never built) and length.
    struct ChainSpan {
        vector<int> roads;
        int first = -1, last = -1;
        float length = 0;
    };
    vector<ChainSpan> chainSpans;
    // Where `p` falls on `chain` (the Web build's RoadGraph.nearestOn): how far along its way, and how
    // far left (+) of that way, and the surveyed width there; none if the chain has no road.
    struct OnChain {
        float along = 0, side = 0, width = 0;
    };
    std::optional<OnChain> onChain(int chain, Point p) const;
    // The moment the section rules on the roads are read at by whatever has no clock of its own (route
    // planning, the traffic, the kerbside plan): the moment the City was built for.
    RuleClock rulesAt;
    // The chain of `edge`; a road of a graph never built has a chain of its own.
    ChainLink chainOf(int edge) const {
        const bool linked = edge >= 0 && size_t(edge) < chainLinks.size();
        return linked ? chainLinks[size_t(edge)] : ChainLink{edge, 1};
    }
    // The way `sign` along `edge` goes along its chain (+1 the chain's way, -1 against it).
    int chainWay(int edge, int sign) const { return sign * chainOf(edge).sign; }
    Grid edges{48}, stopGrid{60};
    void build(vector<Road> segments, std::span<const Polygon> pavement = {});
    void fitStreets(std::span<const Polygon> pavement);
    void joinUnderpasses();
    // Where a node lay on the GSI line, before the PLATEAU fit moved it (fitStreets).
    Point surveyed(int node) const { return nodes[size_t(node)].p - nodes[size_t(node)].adjustment; }
    vector<Crossing> matchCrossings(std::span<const Crossing> raw, const City* city = nullptr) const;
    void controls(std::span<const SignalSite> lights, const Ring& stopSigns, std::span<Crossing> crossings,
                  std::span<const Point> painted);
    // Each light goes on from where the same junction's was in the graph the car has driven on. Its place in
    // the cycle is told by where the junction lies (controls), which is not quite the same in another survey:
    // from a town with the native streets to one with the web's, three lights of four jumped to another
    // part of their cycle in front of the car (銀座, 60 of 82), and 11 of 75 from one town to the next.
    void keepLights(const Graph& before);
    Match locate(Point p, float reach, Point facing = {}, float y = 0, bool preferGround = true,
                 std::optional<int> layer = {}) const;
    // The route to `goal` without the steps `blocked`, across the lanes as `lanes` says.
    Route plan(Point p, Point dir, RouteGoal goal, float y = 0, std::optional<int> layer = {},
               std::span<const Step> blocked = {}, RouteLanes lanes = {}) const;
    // With `busLanesAt` (the autopilot's way with no destination), in the lanes the lane plan takes off the
    // bus lanes in force then, where it keeps out of any.
    Route follow(Point p, Point dir, float metres, float y = 0, bool continuous = false,
                 std::optional<int> layer = {}, std::optional<RuleClock> busLanesAt = {}) const;
    // The path along `steps` from `start` along the first to `end` along the last, in the lanes `lanes`
    // plans (LanePlan.hpp); without a plan in the leftmost lane of every road.
    Route trace(const vector<Step>& steps, float start, float end, const LanePlan* lanes = nullptr) const;
};

struct RailSpan {
    static constexpr float halfWidth = 2.05f, depth = 1.16f;
    Point a, b;
    float y0, y1;
    float height(Point p) const { return mix(y0, y1, fraction(p, a, b)); }
};
struct DeckPier {
    Point p, dir;
    float bottom, top, across;
};
struct RailPier {
    Point p, dir;
    float bottom, top;
};
bool openOverStreet(Building& building, const Graph& graph);
struct Barrier {
    Point a, b;
    float bottom, top;
    Struck what = Struck::Building;
    // Its midpoint from `p`: projecting two world positions apart loses narrow clearances.
    Point middleFrom(Point p) const {
        return {float((double(a.x) + b.x) * .5 - p.x), float((double(a.z) + b.z) * .5 - p.z)};
    }
};
struct RetainingWall {
    struct End {
        Point edge, face;
        float upper, lower;
    };
    End a, b;
};
struct WalkLeg {
    Point a, b;
    int signal;
    float minimumSpeed;
};
struct SidewalkPlanSummary {
    int pieces = 0;
    float metres = 0;
};
struct SidewalkEnd {
    Point center, out, away;
    float edge, width;
};
struct City;
// Rule-based 歩道 for the streets inside `area` that PLATEAU LOD2 does not survey (SidewalkPlan.cpp).
SidewalkPlanSummary planSidewalks(City& city, const Box& area);
struct City {
    bool dayOff = false;
    static constexpr float radius = 1450;
    // The roads' ribbons are drawn this far round the centre (Geometry.cpp roadway).
    static constexpr float drawnRoads = 1320;
    Point center;
    Survey survey;
    Graph graph;
    GuideNetwork signage;
    vector<Polygon> polygons;
    Waterways water;
    vector<Tree> trees;
    vector<Crossing> crossings;
    vector<WalkLeg> walkLegs;
    SidewalkPlanSummary plannedSidewalks;
    // A planned sidewalk's two ends and its back (官民境界) edge, which meets the ground behind it
    // with a slope instead of a kerb.
    vector<SidewalkEnd> sidewalkEnds;
    vector<std::array<Point, 2>> sidewalkBacks;
    Grid backGrid{8};
    bool sidewalkBack(Point a, Point b) const;
    StreetPlan street;
    vector<kerbside::Item> furniture;
    // The made-up chains' fronts, signs and canopies round the centre, judged before the kerbside, which
    // keeps off them (chain::place).
    vector<chain::Spot> chainSpots;
    // Whether a chain's store front comes within `reach` of `p` (chainSpots.ts hasFrontNear): no other
    // shop's shutter or awning hangs there.
    bool chainFront(Point p, float reach) const;
    // The 屋上の設備 on the roofs round the centre (Rooftops.cpp), planned once the buildings are cut under
    // the decks and the railway stands.
    vector<rooftop::Item> rooftops;
    // The 袖看板 round the centre (Signboards.cpp): the buildings the rule gave them and what each got, and
    // every sign, lit by the City's hour. Planned after the made-up chains' pole signs, which they keep off.
    vector<signboard::Site> signSites;
    vector<signboard::Panel> signboards;
    Grid aprons{8};
    Kerbs kerbs;
    float kerbAcross(Point center, Point out, float halfWidth, float laneEdge, float setback,
                     float least) const;
    float walkingHeight(Point p, bool crossing) const;
    // The height a person at `p` stands at: the lane's within one or a junction, else the pavement's.
    float footHeight(Point p) const;
    void buildWalkways();
    float crossingGap(Point p) const;
    void prepareArrival(Route& route, Point goal) const;
    vector<Barrier> walls;
    vector<RetainingWall> retaining;
    Grid terraces{12};
    void buildRetainingWalls();
    std::optional<float> terraceHeight(Point p) const;
    vector<RailSpan> rails;
    vector<RailPier> piers;
    vector<DeckPier> deckPiers;
    // The chunks, runs and entrances of the expressway tiles read for this city (Road::chunk).
    DeckIndex decks;
    // What stands at each entrance of `decks` whose ramp is drawn.
    vector<entrance::Plan> entrances;
    // The オービス and their 予告看板 within `radius` (Orbis.cpp), from the hour's lanes the City was built
    // for.
    orbis::Plan orbis;
    void buildDeckPiers(std::span<const DeckPier> candidates);
    Grid spans{24}, roofs{32}, buildingGrid{35}, viaducts{32};
    bool inBuilding(Point p, float y) const;
    int openStructures = 0;
    void buildRailway();
    float ceiling(Point p, float margin = 0) const;
    float rainCover(Point p, float y) const;
    Grid cuts{32}, roadBeds{14}, streetDecks{20};
    int openCuts = 0, coveredCuts = 0;
    void indexRoadSurfaces();
    bool nearCut(Point p, float margin = 0) const;
    std::optional<float> tunnelRoof(Point p, float height) const;
    std::array<Point, 4> cutOutline(const Road& r) const;
    bool clipGround(std::array<Point, 3> triangle, vector<Ring>& visible) const;
    float terrainHeight(Point p) const;
    float surfaceHeight(Point p) const;
    Grid obstacles{30}, surfaces{24}, junctions{40};
    // survey.poleRoads' road areas, for surveyedRoadway().
    vector<Polygon> surveyedRoads;
    Grid surveyedRoadGrid{24};
    vector<Building> buildings;
    string district;
    // A synthetic road needs an empty scene. Replacing just the graph
    // would leave junctions and surface grids pointing at the old indices.
    City() = default;
    // `weekday` 0 Sunday ... 6 Saturday comes from Game::moment(). The default Monday is the
    // fixed API day's, so a City built without a game does not read the wall clock. `day` is the game's
    // date (Game::moment) for the 可搬式 units; none places none (a City of the tests, the benchmark or the
    // sky), as the Web's with no context.
    City(const Catalog& catalog, Point c, Survey data = {}, int minutes = 720, int weekday = 1,
         std::optional<Date> day = {});
    float ground(Point p) const { return survey.height(p); }
    const Road* supportingRoad(Point p, float last, std::optional<int> layer = {}) const;
    float roadHeight(Point p, float last, std::optional<int> layer = {}) const;
    bool onSidewalk(Point p) const;
    std::optional<Feature::Kind> surfaceAt(Point p) const;
    // Within PLATEAU's 車道部 or 車道交差部 and outside its 歩道部 and 島, as survey.poleRoads draw them
    // (not the City's polygons, which hold the inner nine tiles alone, the planned sidewalks and the
    // signal islands).
    bool surveyedRoadway(Point p) const;
    // How far along `out` of `centre` that 車道部 ends, from `from` on: `from` itself where it is off it
    // already, none where it reaches REACH_OUT farther still.
    std::optional<float> roadwayEdge(Point centre, Point out, float from) const;
    float junctionGap(Point p) const;
    float roadGap(Point p) const;
    bool blocked(Point p, float height, float r) const;
    bool collision(Point p, Point dir, float height, float halfWidth = body::OWN_WIDTH_HALF,
                   float halfLength = body::OWN_HALF) const;
    void addWall(Point a, Point b, float bottom, float top, Struck what = Struck::Building);
    // Whether the player's car may stand at `p` facing `dir`: clear of walls, and on a street off the 歩道
    // and islands and off the edge of a cut.
    bool carFits(Point p, Point dir, float height, bool onStreet) const;
    Match spawn(Point p, Point dir = {1, 0}, int layer = 0, bool align = false) const;
};
} // namespace tokyo
