// The marks at the 都市高速's entrances (tests/entranceMarks.test.ts) on the bundled decks: the checks at
// the mouth, the boards on the walls, the ETC gate at the 料金所 and the road's 「ETC」, and how they are
// drawn, and the gate's bar. The Web fits them to a chunk's shoulders; here they are fitted to the lines as
// this edition paints them.
#include "Entrance.hpp"
#include "Checks.hpp"
#include "EntranceRules.hpp"
#include "ExpresswayMesh.hpp"
#include "Game.hpp"
#include "Geometry.hpp"
#include "LogCapture.hpp"
#include "StreetRules.hpp"
#include <set>

using namespace tokyo;
using namespace tokyo::rules::entrance;
using entrance::Art;
using entrance::Plan;
using Part = entrance::Slab::Part;
namespace {
constexpr const char* shibakoen = "861095931";
constexpr const char* shiodome = "23705286";
constexpr const char* daiba = "4848755";
// The outer edge of the 外側線 as the decks are painted, from the edge of the carriageway.
constexpr float lineEdge = Road::edgeLineInset - Road::edgeLineWidth * .5f;

void checkSheet() {
    std::set<string> names;
    for (size_t i = 0; i < std::size(sheetRegions); ++i) {
        const auto [x, y, w, h] = sheetRegions[i].px;
        require(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= sheet_width && y + h <= sheet_height,
                "every picture lies within the entrance sheet");
        for (size_t j = 0; j < i; ++j) {
            const auto [x2, y2, w2, h2] = sheetRegions[j].px;
            const bool apart = x + w <= x2 || x2 + w2 <= x || y + h <= y2 || y2 + h2 <= y;
            require(apart, "no two pictures of the entrance sheet overlap");
        }
        names.insert(sheetRegions[i].name);
    }
    require(names.size() == 5 && string(entrance::layerName(Art::Banner)) == "entrance.banner" &&
                string(entrance::layerName(Art::KeepOut)) == "entrance.keepOut" &&
                string(entrance::layerName(Art::EtcBoard)) == "entrance.etcBoard" &&
                string(entrance::layerName(Art::RoadText)) == "entrance.roadText",
            "each picture is drawn from its own region");
}
void checkCrop() {
    // Four quarters of one colour each, 4 × 4 px a quarter.
    Picture sheet{8, 8, Bytes(8 * 8 * 4, 255)};
    for (int y = 0; y < 8; ++y)
        for (int x = 0; x < 8; ++x) {
            auto* px = &sheet.rgba[size_t(y * 8 + x) * 4];
            px[0] = x < 4 ? 0 : 255;
            px[1] = y < 4 ? 0 : 255;
        }
    const auto part = cropImage(sheet, {4, 0, 4, 4}, 16);
    require(part.width == 16 && part.height == 16, "a cut picture fills its layer");
    for (size_t i = 0; i < part.rgba.size(); i += 4)
        require(part.rgba[i] == 255 && part.rgba[i + 1] == 0 && part.rgba[i + 3] == 255,
                "a picture is cut from the top left, with nothing of its neighbours");
    bool refused = false;
    try {
        cropImage(sheet, {4, 4, 5, 4}, 16);
    } catch (const std::runtime_error&) {
        refused = true;
    }
    require(refused, "a region past the sheet is refused");
}

const DeckEntrance& entranceOf(const Catalog& catalog, const string& run) {
    static std::map<string, DeckEntrance> known;
    // A named copy: a range over a member of a temporary would outlive it (before C++23).
    const auto meta = readJson(catalog.root / "data/expressway/meta.json");
    if (known.empty())
        for (const auto& key : meta.at("tiles")) {
            DeckIndex tile;
            tile.add(readJson(catalog.root / "data/expressway" / (key.get<string>() + ".json")));
            for (const auto& e : tile.entrances)
                known.emplace(e.run, e);
        }
    require(known.size() == 3, "the bundled decks have three entrances");
    return known.at(run);
}
const Plan& planOf(const City& city, const string& run) {
    const auto found = std::ranges::find(city.entrances, run, &Plan::run);
    require(found != city.entrances.end(), "the entrance beside the city's centre is planned");
    return *found;
}
vector<entrance::Slab> partsOf(const Plan& plan, Part part) {
    vector<entrance::Slab> found;
    std::ranges::copy_if(plan.slabs, std::back_inserter(found),
                         [&](const auto& slab) { return slab.part == part; });
    return found;
}
const entrance::Face* boardOf(const Plan& plan, Art picture) {
    const auto found = std::ranges::find_if(plan.faces, [&](const auto& f) { return f.picture == picture; });
    return found == plan.faces.end() ? nullptr : &*found;
}
// A point against the deck as drawn: the piece of the entrance's ramp under it, how far it lies from the
// piece's centre line (left positive) and the height of the drawn road there.
struct Under {
    const Road* road = nullptr;
    float across = 0, y = 0, t = 0;
};
Under under(const City& city, const string& run, Point p) {
    std::set<int> own;
    for (const auto& link : rampChain(city.decks, run, RAMP_M))
        own.insert(link.chunk);
    Under best;
    float nearest_ = std::numeric_limits<float>::max();
    for (const auto& road : city.graph.roads) {
        if (!own.contains(road.chunk))
            continue;
        const auto q = nearest(p, road.a, road.b);
        const float gap = distance(p, q);
        if (gap >= nearest_)
            continue;
        nearest_ = gap;
        best = {&road, dot(p - q, left(road.direction())), road.height(p) + road.pavementLift(),
                fraction(p, road.a, road.b)};
    }
    require(best.road != nullptr, "the ramp is among the city's decks");
    return best;
}

void clearOfDecks(const City& city, const Plan& plan) {
    const auto deck = under(city, plan.run, plan.gate->at.p);
    const auto& chunk = city.decks.chunks[size_t(deck.road->chunk)];
    const double s = deck.road->station + deck.road->stationSpan * deck.t;
    for (const auto& k : chunk.decks)
        require(k.relation == "above" || k.s1 < s - 7.9 || k.s0 > s + 7.9,
                "clear of a slab shared with another deck, and of a deck over it");
}
void checkGate(const City& city, const Plan& plan, double expected) {
    require(plan.gate.has_value(), "every bundled entrance has a gate");
    const auto& gate = *plan.gate;
    require(gate.atBooth && std::abs(gate.d - expected) <= 3,
            "the gate stands at the OSM 料金所 on its ramp");
    const auto deck = under(city, plan.run, gate.at.p);
    require(std::abs(gate.at.y - deck.y) < .005f && std::abs(deck.across) < .01f && !deck.road->tunnel,
            "on the ramp's centre line, on the road as drawn, not in a tunnel");
    clearOfDecks(city, plan);
    const auto* board = boardOf(plan, Art::EtcBoard);
    require(board && board->corners[0].y - gate.at.y > 4.7f && dot(board->facing, gate.travel) < -.99f,
            "its board is over the 4.5 m clearance and faces the cars coming up");
    const auto beam = partsOf(plan, Part::Beam), legs = partsOf(plan, Part::Leg);
    require(beam.size() == 1 && legs.size() == 2 && beam[0].foot.y - gate.at.y > 5.1f,
            "one beam on two legs, over the clearance");
    for (const auto& leg : legs) {
        const float out = std::abs(dot(leg.foot.p - gate.at.p, left(gate.travel)));
        require(out > gate.halfWidth && std::abs(leg.foot.y + leg.up - beam[0].foot.y - beam[0].up) < .01f,
                "each leg stands outside the carriageway and reaches the beam's top");
        require(std::abs(leg.foot.y - gate.at.y - rules::PARAPET_HEIGHT) < .05f, "on the parapet's top");
    }
    const auto tip = gate.pivot.p + gate.across * gate.length;
    require(gate.length > 2 && dot(tip - gate.at.p, left(gate.travel)) > -gate.halfWidth &&
                dot(gate.across, left(gate.travel)) < -.99f,
            "the bar crosses the lane from its hinge on the left and ends inside the carriageway");
    const auto cabinet = partsOf(plan, Part::Cabinet);
    const float inner = dot(cabinet.at(0).foot.p - gate.at.p, left(gate.travel)) - cabinet[0].across * .5f;
    require(cabinet.size() == 1 && inner > gate.halfWidth - lineEdge, "the cabinet stays off the 外側線");
}
// The checks and 「ETC」 lie on the road as drawn: over the lines, clear of them along the edges.
void checkPaint(const City& city, const Plan& plan) {
    const int strips = int(std::round(text_along / TEXT_STRIP_M));
    float shown = 0;
    int text = 0;
    for (const auto& face : plan.paving) {
        float least = 1e6f, most = -1e6f;
        for (const auto& corner : face.corners) {
            const auto deck = under(city, plan.run, corner.p);
            const float lift = corner.y - deck.y;
            // Up to 5 mm off a line's height; and never as low as the line, which would flicker through.
            require(std::abs(lift - Road::lineLift) < .005f && lift > Road::lineLift + .0005f,
                    "the paint lies on the road as drawn, just over the lines");
            require(std::abs(deck.across) < deck.road->width * .5f, "and between the walls");
            least = std::min(least, deck.across);
            most = std::max(most, deck.across);
        }
        require(length(face.facing) == 0, "paint on the road looks up");
        if (face.picture) {
            require(face.picture == Art::RoadText && std::abs(face.from - shown) < 1e-4f,
                    "each strip of 「ETC」 goes on from the one before");
            shown = face.to;
            ++text;
            continue;
        }
        const bool edgeRow = most - least < paving_across + .02f;
        const float half = under(city, plan.run, face.corners[0].p).road->width * .5f;
        if (edgeRow)
            require(std::min(std::abs(least), std::abs(most)) > half - lineEdge + .05f,
                    "the rows along the edges stay off the 外側線");
    }
    require(text == 0 || (text == strips && std::abs(shown - 1) < 1e-4f), "the whole of 「ETC」 or none");
}
void checkBoards(const City& city, const Plan& plan) {
    struct Hung {
        Art picture;
        float side;
    };
    for (const auto& [picture, side] : {Hung{Art::Banner, 1}, Hung{Art::KeepOut, -1}}) {
        const auto* face = boardOf(plan, picture);
        require(face != nullptr, "both boards hang at the mouth");
        const auto middle = (face->corners[0].p + face->corners[1].p) * .5f;
        const auto at = under(city, plan.run, middle);
        const auto travel = at.road->direction();
        require(dot(face->facing, travel) < -.05f && dot(face->facing, left(travel)) * side < 0,
                "a board looks into the lane and back at the cars coming in");
        const auto reading = unit(face->corners[1].p - face->corners[0].p);
        require(dot(reading, -left(-face->facing)) > .99f && face->corners[3].y > face->corners[0].y,
                "it reads left to right from the side it faces, the right way up");
        const float half = at.road->width * .5f;
        for (const auto& corner : face->corners) {
            const float u = under(city, plan.run, corner.p).across * side;
            // The line's middle, as the Web's shoulder ends there: where the ramp bends (芝公園, 汐留), the
            // straight board's far end comes 3 cm over the line's outer edge.
            require(u > half - Road::edgeLineInset && u < half + .05f,
                    "it keeps to the shoulder, out of the lane");
        }
        const auto wall = wallTop(city, *at.road, at.t, side);
        if (wall)
            require(face->corners[0].y > at.y + *wall, "it stands over the wall's top, not against its face");
        int posts = 0;
        for (const auto& post : partsOf(plan, Part::Post)) {
            const bool own =
                std::abs(dot(post.foot.p - middle, face->facing)) < .2f && distance(post.foot.p, middle) < 2;
            if (!own)
                continue;
            ++posts;
            const auto foot = under(city, plan.run, post.foot.p);
            require(foot.across * side > half - lineEdge + .1f, "a post stands clear of the 外側線");
            require(std::abs(post.foot.y + post.up - face->corners[3].y) < .01f,
                    "and reaches the board's top");
            const auto crown = wallTop(city, *foot.road, foot.t, side);
            const bool onRoad = std::abs(post.foot.y - foot.y) < .02f;
            const bool onWall = crown && std::abs(post.foot.y - foot.y - *crown) < .02f;
            require(onRoad || onWall, "from the road, or from the wall where there is one");
        }
        require(posts == 2, "two posts hold each board");
    }
}

void checkShipped(const Catalog& catalog) {
    require(catalog.tollBooths.size() > 100, "the 料金所 are read, and only those with a bar");
    require(
        std::ranges::any_of(catalog.attribution,
                            [](const string& row) { return row.find("OpenStreetMap") != string::npos; }) &&
            std::ranges::find(catalog.attribution, string(boothCredit[0])) != catalog.attribution.end(),
        "the 料金所's source is among the credits");
    struct Expected {
        const char* run;
        // Metres up the ramp to its 料金所 (knowledge/expressway-entrance-marks.md).
        double booth;
        bool marked;
    };
    for (const auto& [run, booth, marked] :
         {Expected{shibakoen, 39, true}, {shiodome, 201, true}, {daiba, 187, false}}) {
        const auto& entry = entranceOf(catalog, run);
        LogCapture logs;
        const City city(catalog, project(entry.lon, entry.lat));
        const auto& plan = planOf(city, run);
        const auto rows = logs.rows("entrance_marks_planned");
        const auto row = std::ranges::find_if(rows, [&](const Json& r) { return r.at("run") == run; });
        require(row != rows.end() && row->at("gate") == true && row->at("atBooth") == true &&
                    row->at("boards") == (marked ? 2 : 0) && row->contains("durationUs"),
                "the plan is logged");
        checkGate(city, plan, booth);
        checkPaint(city, plan);
        const auto checks = std::ranges::count_if(plan.paving, [](const auto& f) { return !f.picture; });
        if (marked) {
            require(checks > 20, "the checks are laid at the mouth");
            checkBoards(city, plan);
        } else {
            require(checks == 0 && !boardOf(plan, Art::Banner) && !boardOf(plan, Art::KeepOut),
                    "nothing stands at a mouth that shares its slab with another deck");
        }
        // Without the 料金所: the assumed range.
        const auto assumed = entrance::planMarks(city, run, {});
        require(!entrance::boothAlong(city, run, {}) && assumed.gate && !assumed.gate->atBooth &&
                    assumed.gate->d >= gate_fromM && assumed.gate->d <= gate_toM,
                "with no 料金所 on the ramp the gate stands in the assumed range");
        // 台場's first 78 m share a slab: the first tries of the range are passed over.
        clearOfDecks(city, assumed);
        const Point far[] = {project(139.7, 35.7)};
        require(!entrance::boothAlong(city, run, far), "a 料金所 far from the ramp is not taken");
    }
}
// The scene draws each picture from its own layer, the right way round, and nothing past the layer's edge.
void checkScene(const Catalog& catalog, const Materials& materials) {
    const auto& entry = entranceOf(catalog, shibakoen);
    const City city(catalog, project(entry.lon, entry.lat));
    const auto& plan = planOf(city, shibakoen);
    const Scene scene(city, catalog, materials, Scene::Usage::Inspect);
    const auto check = [&](const entrance::Face& face, uint32_t surface) {
        const auto layer = uint32_t(materials.find(entrance::layerName(*face.picture)));
        require(layer != 0 && layer < materials.firstGuide, "the entrance's pictures are loaded");
        int found = 0;
        for (const auto& chunk : scene.chunks)
            for (const auto& v : chunk.mesh.vertices) {
                if (v.texture != layer)
                    continue;
                require(v.kind == surface, "a board is drawn as a sign and 「ETC」 as a line's paint");
                require(v.uv.x > 0 && v.uv.x < 1 && v.uv.y > 0 && v.uv.y < 1,
                        "the sampler never wraps round a picture's edge");
                for (size_t i = 0; i < face.corners.size(); ++i) {
                    const auto& corner = face.corners[i];
                    const bool same = simd_distance(v.p, xyz(corner.p, corner.y)) < .001f;
                    if (!same)
                        continue;
                    // Bottom-left, bottom-right, top-right, top-left; a picture's rows go down.
                    const float across = i == 1 || i == 2 ? 1.f : 0.f, up = i >= 2 ? face.to : face.from;
                    const bool upright =
                        std::abs(v.uv.x - across) < .01f && std::abs(v.uv.y - (1 - up)) < .01f;
                    found += upright;
                }
            }
        require(found >= 4, "each corner of a picture is drawn where it reads the right way round");
    };
    for (const auto& face : plan.faces)
        check(face, Sign);
    for (const auto& face : plan.paving)
        if (face.picture)
            check(face, PaintLine);
}
// An entrance whose ramp is not drawn to its end is left out: its gate would move when the car comes near.
void checkReach(const Catalog& catalog) {
    const auto& entry = entranceOf(catalog, shibakoen);
    const auto mouth = project(entry.lon, entry.lat);
    const City city(catalog, mouth + Point{0, City::drawnRoads - RAMP_M + 5});
    require(std::ranges::find(city.entrances, string(shibakoen), &Plan::run) == city.entrances.end() &&
                std::ranges::find(city.decks.entrances, string(shibakoen), &DeckEntrance::run) !=
                    city.decks.entrances.end(),
            "an entrance whose ramp may be cut off is not planned, though its deck is read");
}
// A ramp of 120 m along x climbing 5 m from the middle of a street 14 m wide, which cuts its walls back past
// both boards.
City crossedRamp(bool cutting) {
    constexpr float length = 120;
    Json st = Json::array();
    for (const float x : {0.f, length}) {
        const auto geo = unproject({x, 0});
        for (int i = 0; i < rules::STATION_STRIDE; ++i)
            st.push_back(i == rules::ST_s     ? double(x)
                         : i == rules::ST_lon ? geo.lon
                         : i == rules::ST_lat ? geo.lat
                                              : 0.);
    }
    City city;
    city.decks.add({{"chunks",
                     {{{"id", "20:0"},
                       {"run", "20"},
                       {"k", 0},
                       {"lanes", 1},
                       {"laneWidth", 3.25},
                       {"shoulderL", 1},
                       {"shoulderR", .5},
                       {"st", st}}}}});
    Road ramp;
    ramp.b = {length, 0};
    ramp.y1 = 5;
    ramp.width = 4.75f;
    ramp.backward = 0;
    ramp.deck = ramp.landA = true;
    ramp.bridge = !cutting;
    ramp.underground = cutting;
    ramp.rim0 = 2;
    ramp.rim1 = 7;
    ramp.chunk = 0;
    ramp.stationSpan = length;
    Road before, after;
    before.a = {0, -30};
    after.b = {0, 30};
    before.width = after.width = 14;
    city.graph.build({ramp, before, after});
    city.indexRoadSurfaces();
    return city;
}
// Where there is no wall to stand on or hang over, and where the wall is a cutting's.
void checkFoot() {
    const auto open = crossedRamp(false);
    const auto bare = entrance::planMarks(open, "20", {});
    const auto mouth = under(open, "20", bare.mouth.p);
    require(!wallTop(open, *mouth.road, banner_atM / mouth.road->length(), 1),
            "the street cuts the walls back");
    checkBoards(open, bare);
    // On a straight ramp a board's far end stays off the whole of the 外側線.
    for (const auto art : {Art::Banner, Art::KeepOut})
        for (const auto& corner : boardOf(bare, art)->corners) {
            const auto at = under(open, "20", corner.p);
            require(std::abs(at.across) > at.road->width * .5f - lineEdge,
                    "a board on a straight ramp stays off the 外側線");
        }
    for (const auto& post : partsOf(bare, Part::Post))
        require(std::abs(post.foot.y - under(open, "20", post.foot.p).y) < .005f,
                "with no wall beside it a post stands on the road");
    checkPaint(open, bare);
    const auto cut = crossedRamp(true);
    const auto sunk = entrance::planMarks(cut, "20", {});
    checkBoards(cut, sunk);
    const auto* board = boardOf(sunk, Art::Banner);
    require(board && board->corners[0].y > boardOf(bare, Art::Banner)->corners[0].y + .5f,
            "in a cutting a board stands over the higher wall");
    for (const auto& leg : partsOf(sunk, Part::Leg))
        require(leg.foot.y > sunk.gate->at.y + rules::PARAPET_HEIGHT + .5f, "and the gate's legs on its top");
}
// wallTop against the parapets as drawDeck draws them, on a deck whose foot meets a street across it.
void checkWalls() {
    Road deck;
    deck.a = {0, 0};
    deck.b = {40, 0};
    deck.width = 4.75f;
    deck.forward = 1;
    deck.backward = 0;
    deck.deck = deck.bridge = true;
    deck.landA = true;
    Road street;
    street.a = {0, -30};
    street.b = {0, 0};
    street.width = 8;
    Road on = street;
    on.a = {0, 0};
    on.b = {0, 30};
    City city;
    city.graph.build({deck, street, on});
    city.indexRoadSurfaces();
    const auto& road = *std::ranges::find_if(city.graph.roads, [](const Road& r) { return r.deck; });
    const auto across = left(road.direction());
    Mesh mesh;
    drawDeck(mesh, city, road, across, across, road.y0, road.y1);
    // The parapets' lips: the quads at their height that look up.
    float first = 1e6f;
    for (const auto& v : mesh.vertices)
        if (v.normal.y > .9f && std::abs(v.p.y - road.y0 - rules::PARAPET_HEIGHT) < .001f)
            first = std::min(first, distance(road.a, {v.p.x, road.a.z}));
    require(first > 1 && first < 20, "the parapets are cut back where the deck's foot meets the street");
    for (const float side : {-1.f, 1.f}) {
        require(!wallTop(city, road, (first - .1f) / road.length(), side), "no wall where none is drawn");
        const auto top = wallTop(city, road, (first + .1f) / road.length(), side);
        require(top && std::abs(*top - rules::PARAPET_HEIGHT) < 1e-4f, "and the parapet's top beyond");
    }
    auto cut = road;
    cut.bridge = false;
    cut.underground = true;
    cut.rim0 = 3;
    cut.rim1 = 1;
    const auto low = wallTop(city, cut, 1, 1), high = wallTop(city, cut, 0, 1);
    const float lift = cut.pavementLift();
    require(high && low && std::abs(*high - (3 - lift + rules::CUT_ABOVE)) < .01f &&
                std::abs(*low - std::max(rules::PARAPET_HEIGHT, 1 - lift + rules::CUT_ABOVE)) < .01f,
            "a cutting's wall stands over the ground beside it, never under a parapet's height");
    cut.tunnel = true;
    require(!wallTop(city, cut, .5f, 1), "a tunnel has no wall with a top to hang on");
}
// The bar rises for a car on the ramp at the gate, and for nothing beside, past or under it.
void checkTrigger() {
    entrance::Gate gate;
    gate.at = {{0, 0}, 10};
    gate.travel = {1, 0};
    gate.halfWidth = 2.4f;
    const auto at = [&](float along, float across, float y) {
        return entrance::isAtGate(gate, Point{along, 0} + left(gate.travel) * across, y);
    };
    const float edge = gate.halfWidth + shape_barBeside;
    require(at(-trigger_beforeM, 0, 10) && at(-20, .5f, 10.5f) && at(3, -1, 10.5f) &&
                at(trigger_afterM, 0, 10),
            "a car on the ramp is at the gate from the trigger's reach before it to its reach past it");
    require(!at(-trigger_beforeM - .1f, 0, 10) && !at(trigger_afterM + .1f, 0, 10),
            "a car still on its way, or gone through, is not");
    for (const float side : {-1.f, 1.f})
        require(at(-10, side * (edge - .05f), 10) && !at(-10, side * (edge + .05f), 10),
                "a car beside the carriageway is not");
    require(!at(-10, 0, 10 - trigger_heightM - .1f) && !at(-10, 0, 10 + trigger_heightM + .1f),
            "a car on the street under the ramp, or on a deck over it, is not");
}
void checkTurning() {
    constexpr float dt = 1.f / Game::frequency, open = bar_openDeg * float(rad);
    float angle = 0;
    int ticks = 0;
    for (; angle < open; ++ticks) {
        const float next = entrance::turnBar(angle, true, dt);
        require(next > angle && next - angle <= bar_degPerS * float(rad) * dt + 1e-5f,
                "the bar rises no faster than its motor turns it");
        angle = next;
    }
    require(angle == open && float(ticks) * dt > .5f && float(ticks) * dt < .53f,
            "the bar is up in half a second");
    require(entrance::turnBar(angle, true, dt) == open, "and stays up while a car is there");
    for (; angle > 0; --ticks)
        angle = entrance::turnBar(angle, false, dt);
    require(angle == 0 && ticks == 0, "it comes down as fast, onto its rest exactly");
}
void checkPose(const Plan& plan) {
    const auto& gate = *plan.gate;
    const auto shut = entrance::barPose(gate, 0), up = entrance::barPose(gate, bar_openDeg * float(rad));
    const F3 tip{1, 0, 0};
    const auto pivot = xyz(gate.pivot.p, gate.pivot.y);
    const auto down = transform(shut, tip) - pivot;
    require(simd_distance(transform(shut, F3{}), pivot) < .001f &&
                simd_distance(down, xyz(gate.across) * gate.length) < .001f,
            "a closed bar lies level from its hinge across the lane, its whole length");
    const auto raised = transform(up, tip) - pivot;
    require(std::abs(simd_length(raised) - gate.length) < .001f && raised.y > gate.length * .98f &&
                simd_distance(transform(up, F3{}), pivot) < .001f,
            "an open one stands up from the same hinge");
    // Turned over, its faces would be culled from outside; sheared, it would thicken.
    for (const auto& m : {shut, up}) {
        const F3 x = xyz(m.columns[0]), y = xyz(m.columns[1]), z = xyz(m.columns[2]);
        require(simd_dot(simd_cross(x, y), z) > 0 && std::abs(simd_dot(x, y)) < 1e-3f &&
                    std::abs(simd_length(y) - 1) < 1e-4f && std::abs(simd_length(z) - 1) < 1e-4f,
                "its section stays square and the right way out");
        require(simd_dot(z, xyz(gate.travel)) < -.99f, "its face looks at the cars coming up");
    }
}
// The bar's model: 1 m from its hinge, striped, on the lamps' side of a sign.
void checkBarModel(const Assets& assets) {
    const auto& mesh = assets.models.at("gateBar");
    const auto layer = uint32_t(assets.textures.find(entrance::layerName(Art::BarStripes)));
    require(layer != 0 && !mesh.empty(), "the bar and its stripes are loaded");
    F3 least{1e6f, 1e6f, 1e6f}, most = -least;
    for (const auto& v : mesh.vertices) {
        least = simd_min(least, v.p);
        most = simd_max(most, v.p);
        require(v.kind == Sign && v.texture == layer, "every side of the bar has the stripes, lit as a sign");
        require(v.uv.x > 0 && v.uv.x < 1 && v.uv.y > 0 && v.uv.y < 1, "within the stripes' own layer");
    }
    require(simd_distance(least, F3{0, -shape_barUp / 2, -shape_barAlong / 2}) < 1e-5f &&
                simd_distance(most, F3{1, shape_barUp / 2, shape_barAlong / 2}) < 1e-5f,
            "it runs 1 m from its hinge, for its pose to stretch");
    // Along the bar's middle the layer goes from yellow to black and back, the whole way.
    const auto& picture = assets.images.at(layer);
    int changes = 0;
    bool wasYellow = false;
    for (int x = 0; x < picture.width; ++x) {
        const auto* px = &picture.rgba[size_t(picture.width * 12 + x) * 4];
        const bool yellow = px[0] > 180 && px[1] > 140 && px[2] < 90;
        changes += x > 0 && yellow != wasYellow;
        wasYellow = yellow;
    }
    require(changes >= 12, "the bar is striped yellow and black along its length");
}
Traffic::Driver carAt(Point p, float y) {
    Traffic::Driver car;
    car.pose.p = p;
    car.pose.height = y;
    return car;
}
// In play: whose car lifts it, that it survives the region built again, and what is drawn and told.
void checkBarInPlay(const Catalog& catalog, const Assets& assets) {
    constexpr float dt = 1.f / Game::frequency, open = bar_openDeg * float(rad);
    const auto& entry = entranceOf(catalog, shibakoen);
    const City city(catalog, project(entry.lon, entry.lat));
    const auto& gate = *planOf(city, shibakoen).gate;
    checkPose(planOf(city, shibakoen));
    const auto angle = [](const Game& game) {
        const auto bar = std::ranges::find(game.gateBars, string(shibakoen), &entrance::Bar::run);
        return bar == game.gateBars.end() ? 0.f : bar->angle;
    };
    const auto place = [&](Game& game, float along, float drop = 0) {
        game.driver.car.p = gate.at.p + gate.travel * along;
        game.driver.car.height = gate.at.y - drop;
        game.driver.halt();
    };
    // Held where it is put: only the bar is looked at.
    const auto play = [&](float along) {
        auto game = std::make_unique<Game>(catalog, city);
        game->prefs.traffic = false;
        game->traffic = {};
        game->setScreen(Screen::Road);
        game->driver.engine = false;
        game->keys.handbrake = true;
        place(*game, along);
        return game;
    };
    const auto run = [&](Game& game, float seconds, float frame = dt) {
        for (int i = 0; i < int(std::round(seconds / frame)); ++i)
            game.update(frame);
    };
    {
        const auto game = play(-trigger_beforeM - 5);
        LogCapture logs;
        run(*game, 1);
        require(angle(*game) == 0, "the bar stays down for a car still on its way up");
        require(game->frame().gateBars.size() ==
                    size_t(std::ranges::count_if(city.entrances, [](const Plan& p) { return bool(p.gate); })),
                "a closed bar is drawn at every gate");
        place(*game, -10);
        run(*game, 1);
        require(angle(*game) == open, "it goes up for the player's car");
        // Traffic's cars go with 交通 off; the one at the gate is put there after the switch.
        place(*game, 60);
        game->traffic.cars.push_back(carAt(gate.at.p, gate.at.y));
        run(*game, 1);
        require(angle(*game) == open, "and stays up for another's");
        game->traffic.cars.front() = carAt(gate.at.p, gate.at.y - 8);
        run(*game, 1);
        require(angle(*game) == 0, "it comes down with only a car on the street under it");
        const auto rows = logs.rows("gate_bar");
        require(rows.size() == 2 && rows[0].at("open") == true && rows[1].at("open") == false &&
                    rows[0].at("run") == shibakoen,
                "one row as it leaves its rest and one as it is back");
    }
    {
        // On foot: the car left at the gate keeps it up.
        const auto game = play(-5);
        game->walking = true;
        game->foot = gate.at.p + gate.travel * 60;
        run(*game, 1);
        require(angle(*game) == open, "the car left at the gate keeps the bar off it");
    }
    {
        // Half a turn, by 120, 60 and 24 frames a second.
        vector<float> angles;
        for (const float rate : {120.f, 60.f, 24.f}) {
            const auto game = play(-10);
            run(*game, .25f, 1 / rate);
            angles.push_back(angle(*game));
        }
        require(angles[0] > .5f && angles[0] < open && angles[1] == angles[0] && angles[2] == angles[0],
                "the bar turns by the tick, whatever the frame rate");
    }
    {
        const auto game = play(-10);
        run(*game, .25f);
        const float before = angle(*game);
        const City moved(catalog, city.center + Point{0, 238});
        game->changeCity(moved);
        require(before > .5f && angle(*game) == before, "the region built again leaves the bar where it was");
        run(*game, 1);
        require(angle(*game) == open, "and it goes on up");
        const City elsewhere(catalog, city.center + Point{0, City::drawnRoads + 1000});
        game->changeCity(elsewhere);
        require(std::ranges::find(elsewhere.entrances, string(shibakoen), &Plan::run) ==
                        elsewhere.entrances.end() &&
                    angle(*game) == 0,
                "a gate that is no longer there keeps no bar up");
    }
    // Drawn as far as a signal's lamp, no further.
    const auto game = play(-10);
    auto frame = game->frame();
    const Scene scene(city, catalog, assets.textures, Scene::Usage::Inspect);
    const auto drawn = [&](float away) {
        frame.camera.eye = xyz(gate.at.p + Point{away, 0}, gate.at.y + 2);
        Instances objects;
        objectsFor(objects, scene, city, frame, assets.textures);
        return std::ranges::count_if(objects["gateBar"], [&](const Object& object) {
            return simd_distance(xyz(object.transform.columns[3]), xyz(gate.pivot.p, gate.pivot.y)) < .01f;
        });
    };
    require(drawn(30) == 1 && drawn(410) == 1 && drawn(430) == 0, "the bar is drawn within 420 m of the eye");
}
} // namespace

void checkEntrance(const Catalog& catalog, const Assets& assets) {
    const auto& materials = assets.textures;
    checkSheet();
    checkCrop();
    checkWalls();
    checkShipped(catalog);
    checkScene(catalog, materials);
    checkReach(catalog);
    checkFoot();
    checkTrigger();
    checkTurning();
    checkBarModel(assets);
    checkBarInPlay(catalog, assets);
}
