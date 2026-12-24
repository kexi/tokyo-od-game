// The 103-A and 104 before the 都市高速's entrances: where they stand (tests/entranceBoards.test.ts), what
// they carry and how they are drawn.
#include "EntranceBoards.hpp"
#include "Checks.hpp"
#include "Data.hpp"
#include "EntranceBoardRules.hpp"
#include "Geometry.hpp"
#include "LogCapture.hpp"
#include "StreetRules.hpp"

using namespace tokyo;
using namespace tokyo::rules::board;
using entrance::BoardText;
using entrance::Room;
using entrance::StreetBoard;
using Kind = BoardText::Kind;
namespace {
Road street(Point a, Point b) {
    Road r;
    r.a = a;
    r.b = b;
    r.width = 12;
    r.limit = 40;
    return r;
}
// An east-going street with junctions 60 and 160 m before the ramp's mouth at the origin, x east and z
// south, the ramp leaving a little north of east. `shape` may change the streets.
City town(const std::function<void(vector<Road>&)>& shape = {}) {
    vector<Road> roads{street({-400, 0}, {-160, 0}),  street({-160, 0}, {-60, 0}),
                       street({-60, 0}, {0, 0}),      street({0, 0}, {300, 0}),
                       street({-160, 0}, {-160, 80}), street({-60, 0}, {-60, 80})};
    if (shape)
        shape(roads);
    City city;
    city.graph.build(std::move(roads));
    const auto geo = unproject({0, 0});
    city.decks.entrances = {{.run = "1",
                             .lon = geo.lon,
                             .lat = geo.lat,
                             .heading = .1f,
                             .name = "芝公園",
                             .nameEn = "Shibakoen",
                             .route = "C1",
                             .routeName = "都心環状線",
                             .routeNameEn = "Circle 1"}};
    return city;
}
Room empty() {
    return {.foot = [](Point, float) { return true; },
            .open = [](Point) { return true; },
            .standing = {},
            .bare = {}};
}
const StreetBoard* of(const vector<StreetBoard>& boards, Kind kind) {
    const auto found =
        std::ranges::find_if(boards, [&](const StreetBoard& board) { return board.text.kind == kind; });
    return found == boards.end() ? nullptr : &*found;
}
bool near(Point a, Point b, float within = .05f) {
    return distance(a, b) < within;
}

void checkPlaces() {
    const auto city = town();
    const LogCapture logs;
    const auto boards = entrance::planStreetBoards(city, empty());
    require(boards.size() == 2, "an entrance has a 103-A and a 104");
    const auto &direction = *of(boards, Kind::Direction), &advance = *of(boards, Kind::Advance);
    require(direction.before == directionBefore[0] && near(direction.pole, {-15, -6.9f}),
            "the 103-A stands at the ramp's mouth on the left kerb");
    require(advance.before == advanceBefore[0] && near(advance.pole, {-150, -6.9f}) &&
                near(advance.travel, {1, 0}),
            "the 104 stands 150 m back, past two junctions, for the traffic going on to the ramp");
    for (const auto& board : boards) {
        require(std::string(board.text.number()) == (&board == &direction ? "103-A" : "104") &&
                    board.sightClear,
                "each board is told by its number");
        const float edge = -6 - KERB_CLEAR;
        require(std::abs(board.across(board.middle() + board.size.width / 2).z - edge) < .01f,
                "the board's near edge stays 25 cm behind the kerb");
        require(std::abs(board.bottom() - board.base - 2.5f) < .001f,
                "people walk under the board's lower edge");
        const auto feet = board.feet();
        require(std::abs(distance(feet[0], feet[1]) - 2 * WIDE_POST_SHARE * board.size.width) < .001f &&
                    near((feet[0] + feet[1]) / 2, board.center()),
                "two posts hold it either side of its middle");
    }
    const auto rows = logs.rows("entrance_board_placed");
    require(rows.size() == 2 && rows[0].at("run") == "1" && rows[0].at("kind") == "104" &&
                rows[0].at("before") == advanceBefore[0] && rows[0].at("sightClear") == true &&
                rows[1].at("kind") == "103-A" && rows[1].at("before") == directionBefore[0] &&
                rows[1].at("durationUs").is_number_integer() && logs.rows("entrance_board_unplaced").empty(),
            "each board's distance and sight are logged");
}
void checkWords() {
    const auto boards = entrance::planStreetBoards(town(), empty());
    const auto &direction = of(boards, Kind::Direction)->text, &advance = of(boards, Kind::Advance)->text;
    for (const auto& text : {direction, advance})
        require(text.place.ja == "芝公園" && text.place.en == "Shibakoen" && text.route.ja == "都心環状線" &&
                    text.symbol == "C1" && text.letter == 20,
                "the entrance and the route keep their real names, in a 40 km/h street's letters");
    require(string(operatorJa) == "都市高速", "the operator is the fictional one");
    require(advance.distance == 150 && direction.arrowDeg == 0,
            "the 104 tells its distance; along the street the 103-A points straight on");
    const auto lettered = [](int limit, int lanes) {
        return entrance::planStreetBoards(town([&](auto& roads) {
                                              for (auto& r : roads) {
                                                  r.limit = limit;
                                                  r.width = 18;
                                                  r.forward = r.backward = lanes;
                                              }
                                          }),
                                          empty())
            .front()
            .text.letter;
    };
    require(lettered(50, 2) == 30 && lettered(20, 1) == 20 && lettered(80, 1) == 30 && lettered(80, 2) == 30,
            "the letters follow the speed, half as large again on a wide street under 70 km/h");
    // Neither a ref with a name in it nor a missing one gives a symbol.
    auto city = town();
    city.decks.entrances.front().route = "C1 環状";
    require(entrance::planStreetBoards(city, empty()).front().text.symbol.empty(),
            "a ref that is no route symbol is left out");
    city.decks.entrances.front().route = " C1\t";
    require(entrance::planStreetBoards(city, empty()).front().text.symbol == "C1",
            "the spaces round a ref are no part of the symbol");
}
// The boards must not move when the City is built again round the car.
void checkReach() {
    auto city = town();
    const auto still = entrance::planStreetBoards(city, empty());
    const auto from = [&](float x) {
        city.center = {x, 0};
        return entrance::planStreetBoards(city, empty());
    };
    for (const float x : {200.f, -300.f}) {
        const auto boards = from(x);
        require(boards.size() == 2 && near(boards[0].pole, still[0].pole, 1e-3f) &&
                    near(boards[1].pole, still[1].pole, 1e-3f),
                "both boards stand at the same places round any centre near them");
    }
    const LogCapture logs;
    const auto behind = from(-150 - 380);
    require(behind.size() == 1 && behind[0].text.kind == Kind::Advance &&
                behind[0].before == advanceBefore[0],
            "the 104 the car comes to first stands before the 103-A can be judged");
    require(from(StreetPlan::walkHeadReach - 150).empty(),
            "no nearer distance is taken while the first one is past the posts' reach");
    require(logs.rows("entrance_board_unplaced").empty(),
            "a board to be judged later is not told as left out");
}
// PLATEAU's 車道部 past the GSI 幅員, with no 歩道 surveyed behind it (台場入口).
void checkWideRoadway() {
    const auto paved = [](float half) {
        auto city = town();
        const Ring lanes{{-400, -half}, {300, -half}, {300, half}, {-400, half}};
        const auto box = bounds(lanes);
        city.surveyedRoadGrid.add(0, box.lo, box.hi);
        city.surveyedRoads.push_back({Feature::Carriageway, {lanes}});
        return city;
    };
    const auto city = paved(7.6f);
    auto room = empty();
    room.foot = [&](Point p, float) { return !city.surveyedRoadway(p); };
    const auto boards = entrance::planStreetBoards(city, room);
    require(boards.size() == 2, "the boards of a carriageway wider than its 幅員 stand");
    for (const auto& board : boards) {
        const float edge = board.across(board.middle() + board.size.width / 2).z;
        require(std::abs(edge + 7.6f + KERB_CLEAR) < .03f, "their edges stay 25 cm behind it");
    }
    const auto within = entrance::planStreetBoards(paved(5), empty());
    require(near(within.front().pole, {-150, -6.9f}), "a narrower one moves no board");
    require(entrance::planStreetBoards(paved(20), empty()).empty(),
            "a carriageway with no edge near the street leaves them out");
}
void checkRoom() {
    const auto city = town();
    const auto boards = entrance::planStreetBoards(city, empty());
    const auto at = of(boards, Kind::Advance)->pole;
    auto room = empty();
    room.standing = {at};
    auto moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[1] &&
                distance(of(moved, Kind::Advance)->pole, at) > CLEAR_OF_M,
            "a board moves off a post that stands where it would go");
    // Before the board and behind it on the same line.
    room.standing = {at - Point{20, 0}};
    moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[1], "a board does not stand behind a plate");
    room.standing = {at + Point{20, 0}};
    moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[0], "a post past the board hides nothing");
    room.standing = {at - Point{20, SIGHT_ACROSS_M + .1f}};
    moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[0], "nor does one beside its sight");
    // A plate every 14 m: no board has its sight clear, and one stands all the same.
    room.standing.clear();
    for (int i = 1; i < 30; ++i)
        room.standing.push_back({-14.f * float(i), at.z});
    moved = entrance::planStreetBoards(city, room);
    require(moved.size() == 2 && !moved[0].sightClear && !moved[1].sightClear,
            "a street lined with posts keeps its boards, told as hidden");
    // A lamp before the board moves it on, one beside it does not.
    room = empty();
    room.bare = {at - Point{20, 0}};
    moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[1] && of(moved, Kind::Advance)->sightClear,
            "a board moves out from behind a lamp");
    room.bare = {at + Point{2, 0}};
    moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[0] && of(moved, Kind::Advance)->sightClear,
            "but may stand near one that hides nothing");
    // Lamps all along, and one plate: behind a lamp rather than behind the plate, and told as hidden.
    room.bare.clear();
    for (int i = 1; i < 30; ++i)
        room.bare.push_back({-14.f * float(i), at.z});
    room.standing = {at - Point{20, 0}};
    moved = entrance::planStreetBoards(city, room);
    require(of(moved, Kind::Advance)->before == advanceBefore[1] && !of(moved, Kind::Advance)->sightClear,
            "among lamps a board still keeps out from behind a plate");
    // One foot, or the board's far edge, in the way.
    const auto& board = *of(boards, Kind::Advance);
    auto taken = empty();
    taken.foot = [&](Point p, float height) {
        require(height > 4 && height < 6, "a post is as tall as its board's top");
        return !near(p, board.feet()[1], 1);
    };
    require(of(entrance::planStreetBoards(city, taken), Kind::Advance)->before == advanceBefore[1],
            "both posts need a place to stand");
    taken = empty();
    const auto edge = board.across(board.middle() - board.size.width / 2);
    taken.open = [&](Point p) { return !near(p, edge, .2f); };
    require(of(entrance::planStreetBoards(city, taken), Kind::Advance)->before == advanceBefore[1],
            "no post stands in the board itself");
    // Room for one board 50 m back, and none elsewhere.
    taken = empty();
    taken.foot = [](Point p, float) { return p.x > -52 && p.x < -48; };
    const auto only = entrance::planStreetBoards(city, taken);
    require(only.size() == 1 && only[0].text.kind == Kind::Advance && only[0].before == 50,
            "the 103-A leaves the 104 the one place it has");
    taken.foot = [](Point, float) { return false; };
    const LogCapture logs;
    require(entrance::planStreetBoards(city, taken).empty(), "a board with nowhere to stand is left out");
    const auto rows = logs.rows("entrance_board_unplaced");
    require(rows.size() == 2 && rows[0].at("reason") == "no_site" && rows[1].at("reason") == "no_site" &&
                rows[0].at("kind") == "104" && rows[1].at("run") == "1",
            "a board left out says why");
}
void checkWays() {
    auto city = town();
    auto& ramp = city.decks.entrances.front();
    // North off the street: the traffic going east turns left into it.
    ramp.heading = pi / 2;
    auto boards = entrance::planStreetBoards(city, empty());
    require(boards.size() == 2 && boards[0].travel.x > .99f && boards[1].travel.x > .99f &&
                of(boards, Kind::Direction)->text.arrowDeg == 90,
            "across the street they stand for the traffic that turns left into the ramp");
    ramp.heading = -pi / 2;
    boards = entrance::planStreetBoards(city, empty());
    require(boards.size() == 2 && boards[0].travel.x < -.99f && boards[0].pole.z > 6 &&
                of(boards, Kind::Direction)->text.arrowDeg == 90,
            "south of it, for the traffic going west, on its own left");
    // One way against the ramp.
    ramp.heading = .1f;
    const auto ways = ramp;
    city = town([](auto& roads) {
        for (auto& r : roads)
            r.forward = 0;
    });
    city.decks.entrances = {ways};
    {
        const LogCapture logs;
        require(entrance::planStreetBoards(city, empty()).empty() &&
                    logs.rows("entrance_board_unplaced").at(0).at("reason") == "one_way",
                "no board stands against a one-way street");
    }
    const LogCapture logs;
    const auto geo = unproject({0, STREET_REACH_M + 1});
    city = town();
    city.decks.entrances.front().lat = geo.lat;
    city.decks.entrances.front().lon = geo.lon;
    // The side street ends at 80 m, 60 m off: neither is within the reach.
    require(entrance::planStreetBoards(city, empty()).empty() &&
                logs.rows("entrance_board_unplaced").at(0).at("reason") == "no_street",
            "an entrance far from any street has none");
    // The bundled map draws the ramp itself as a street, from the mouth on.
    city = town([](auto& roads) {
        for (auto& r : roads) {
            r.a.z += 5;
            r.b.z += 5;
        }
        roads.push_back(street({0, 0}, {80, -8}));
        // Beside it a line joined to nothing, in two pieces as the graph cuts its lines.
        roads.push_back(street({-30, 2}, {-6, 2}));
        roads.push_back(street({-6, 2}, {8, 2}));
    });
    const auto beside = entrance::planStreetBoards(city, empty());
    require(beside.size() == 2 && near(of(beside, Kind::Direction)->pole, {-15, -1.9f}, .2f),
            "a line that starts near the ramp's mouth is not the street before it");
}
void checkWalk() {
    // The street before the 160 m junction turns off: 150 m is reached, 180 m is not.
    const auto turned = town([](auto& roads) { roads[0] = street({-160, -240}, {-160, 0}); });
    const auto edgeAt = [](const Graph& graph, Point p) {
        const auto m = graph.locate(p, 5, {1, 0});
        require(bool(m), "the street before the mouth is found");
        return m;
    };
    const auto from = [&](const City& city, float back) {
        const auto m = edgeAt(city.graph, {-1, 0});
        const auto& road = city.graph.roads[size_t(m.step.edge)];
        const int sign = road.direction().x > 0 ? 1 : -1;
        return entrance::walkBack(city.graph, {m.step.edge, sign}, distance(road.start(sign), {0, 0}), back);
    };
    const auto reached = from(turned, 150);
    require(reached && near(reached->p, {-150, 0}), "the walk back goes on straight past a junction");
    require(!from(turned, 180), "it stops where the street turns away");
    // A bend with no junction is the same street, however sharp; the graph's own pieces are no junctions.
    const auto bent = town([](auto& roads) {
        roads.erase(roads.begin() + 4);
        roads[0] = street({-160, -240}, {-160, 0});
    });
    const auto round = from(bent, 180);
    require(round && near(round->p, {-160, -20}, .5f), "a bend of the same street is followed");
    // Five streets of 30 m, each past a junction: the fifth is one too many.
    const auto grid = town([](auto& roads) {
        roads.clear();
        for (int i = 0; i < 6; ++i) {
            const float x = -30.f * float(i);
            // In two pieces, as the surveyed lines are cut.
            roads.push_back(street({x - 30, 0}, {x - 15, 0}));
            roads.push_back(street({x - 15, 0}, {x, 0}));
            roads.push_back(street({x - 30, 0}, {x - 30, 60}));
        }
    });
    require(from(grid, 30 * WALK_SEGMENTS - 5) && !from(grid, 30 * WALK_SEGMENTS + 5),
            "no more than four streets are walked back");
    // Against a one-way street behind the junction no traffic comes.
    const auto against = town([](auto& roads) { roads[1].forward = 0; });
    require(from(against, 50) && !from(against, 80), "it never goes back along traffic that goes away");
}
void checkArrow() {
    const Point east{1, 0};
    const auto at = [](double degrees) {
        return Point{float(std::cos(degrees * rad)), float(-std::sin(degrees * rad))};
    };
    require(entrance::arrowDeg(east, east) == 0 && entrance::arrowDeg(east, at(90)) == 90 &&
                entrance::arrowDeg(east, at(-45)) == -45,
            "the arrow turns left for a ramp to the left");
    require(entrance::arrowDeg(east, at(47)) == 45 && entrance::arrowDeg(east, at(48)) == 50,
            "in steps of 5 degrees");
    require(entrance::arrowDeg(east, at(170)) == 135 && entrance::arrowDeg(east, at(-170)) == -135,
            "and never back past 135");
}
// The heading of each entrance's record against the way its ramp's first metres go.
void checkHeadings(const Catalog& catalog) {
    const auto folder = catalog.root / "data/expressway";
    DeckIndex decks;
    const auto meta = readJson(folder / "meta.json");
    for (const auto& key : meta.at("tiles"))
        decks.add(readJson(folder / (key.get<string>() + ".json")));
    require(decks.entrances.size() == 3 && decks.entrances.size() * 2 <= entrancePages,
            "every entrance's two boards have a page");
    for (const auto& entry : decks.entrances) {
        const auto chain = rampChain(decks, entry.run, 30);
        require(!chain.empty(), "the entrance has a ramp");
        const auto& stations = decks.chunks[size_t(chain.front().chunk)].stations;
        const auto a = project(stations[0].lon, stations[0].lat),
                   b = project(stations[1].lon, stations[1].lat);
        require(dot(entrance::rampHeading(entry), unit(b - a)) > .9f, "the heading points up the ramp");
    }
}
void checkPages() {
    auto city = town();
    const auto one = city.decks.entrances.front();
    // Five mouths 45 m apart along the street east of the junctions.
    city.decks.entrances.clear();
    for (int i = 0; i < 5; ++i) {
        auto next = one;
        const auto geo = unproject({60 + 45.f * float(i), 0});
        next.run = std::to_string(i + 1);
        next.lon = geo.lon;
        next.lat = geo.lat;
        city.decks.entrances.push_back(next);
    }
    const LogCapture logs;
    const auto boards = entrance::planStreetBoards(city, empty());
    const auto rows = logs.rows("entrance_board_unplaced");
    require(boards.size() == entrancePages && !rows.empty() && rows.back().at("reason") == "no_page",
            "no more boards stand than have a page, and the rest are told");
    for (size_t i = 0; i < boards.size(); ++i)
        for (size_t j = 0; j < i; ++j)
            require(distance(boards[i].pole, boards[j].pole) >= CLEAR_OF_M, "two boards keep off each other");
    require(guidePages + entrancePages + extraMapPages == signPages, "the maps keep their own pages");
}
unsigned pixel(const Bytes& image, float x, float y) {
    const size_t at = (size_t(y * 512) * 512 + size_t(x * 512)) * 4;
    return unsigned(image[at]) << 16 | unsigned(image[at + 1]) << 8 | image[at + 2];
}
void checkFace() {
    const auto boards = entrance::planStreetBoards(town(), empty());
    auto text = of(boards, Kind::Advance)->text;
    const float h = text.letter;
    const auto size = entrance::sizeOf(text);
    // Two margins, the white band, two names and the line of 「入口 150m」.
    const float height = 2 * shape_margin + NAME_BLOCK + shape_topPad + 2 * NAME_BLOCK + shape_lowerPad;
    require(std::abs(size.height - height * h / 100) < .001f, "the board is as tall as what it carries");
    require(size.width >= shape_leastWidthCm * h / shape_figureLetterCm / 100,
            "and no narrower than the figure");
    const auto image = entrance::paintBoard(text);
    require(image.size() == 512 * 512 * 4, "a face is one page");
    for (size_t i = 3; i < image.size(); i += 4)
        require(image[i] == 255, "a face has no clear texel");
    require(pixel(image, .985f, .2f) == rules::guide_white || pixel(image, .97f, .16f) == rules::guide_white,
            "the operator's band is white");
    require(pixel(image, .95f, .6f) == rules::guide_green && pixel(image, .03f, .6f) == rules::guide_green,
            "the band under it is green");
    // The words and the arrow change the face, and a longer name widens the board.
    auto other = text;
    other.distance = 80;
    require(entrance::paintBoard(other) != image, "the distance is on the face");
    auto direction = of(boards, Kind::Direction)->text;
    const auto ahead = entrance::paintBoard(direction);
    direction.arrowDeg = 90;
    const auto turned = entrance::paintBoard(direction);
    require(ahead != turned, "the arrow is on the face");
    // Left of the arrow's middle the shaft runs across, right of its head it stands up.
    const auto whole = entrance::sizeOf(direction);
    const float m = shape_margin * h, lower = 2 * NAME_BLOCK * h + shape_lowerPad * h;
    const float cx = (m + ARROW_CELL * h / 2) / (whole.width * 100);
    const float cy = (m + (NAME_BLOCK + shape_topPad + shape_lowerTop - shape_arrowLift) * h + lower / 2) /
                     (whole.height * 100);
    const float across = .45f * shape_arrowLength * h / (whole.width * 100);
    const float up = .45f * shape_arrowLength * h / (whole.height * 100);
    require(pixel(turned, cx - across, cy) == rules::guide_white &&
                pixel(turned, cx, cy - up) == rules::guide_green &&
                pixel(ahead, cx, cy - up) == rules::guide_white &&
                pixel(ahead, cx - across, cy) == rules::guide_green,
            "the arrow points up ahead and to the left for a left turn");
    // Beside the shaft there is the head on the side it points to and nothing on the other.
    const float dx = .2f * h / (whole.width * 100), dy = .28f * h / (whole.height * 100);
    require(pixel(turned, cx - dx, cy - dy) == rules::guide_white &&
                pixel(turned, cx + dx, cy - dy) == rules::guide_green,
            "the head is at its left end");
    other = text;
    other.route.en = "The Inner Circular Route of the Metropolis";
    require(entrance::sizeOf(other).width > size.width + 1, "a longer name takes a wider board");
    other = text;
    other.place = {};
    require(std::abs(size.height - entrance::sizeOf(other).height - NAME_BLOCK * h / 100) < .001f,
            "an entrance without a name leaves no gap");
    other = text;
    other.symbol.clear();
    require(entrance::paintBoard(other) != image, "the route symbol is on the band");
}
// The scene stands each board on its posts, its own page the right way round to its drivers.
void checkScene(const Catalog& catalog, const Materials& materials) {
    // 芝公園入口 on the bundled streets.
    const City city(catalog, project(139.7498822, 35.6534112));
    const auto& boards = city.street.entranceBoards;
    require(boards.size() == 2 && of(boards, Kind::Direction) && of(boards, Kind::Advance),
            "a city built round an entrance has its 103-A and 104");
    require(std::ranges::count(city.street.posts, string("entranceBoard"), &StreetPost::kind) == 4,
            "their posts are the street's");
    Scene scene(city, catalog, materials, Scene::Usage::Inspect);
    require(std::ranges::count(scene.props, string("GuidePost"), &Placement::model) == 4,
            "two posts a board");
    const auto first = materials.firstGuide + uint32_t(sheetCount(city.street.guides.size()));
    // The bundled streets carry no 地図板 here, whose pages come after the boards'.
    scene.mapSites.push_back(city.center);
    scene.prepareLighting(city, catalog);
    for (size_t i = 0; i < boards.size(); ++i) {
        const auto& board = boards[i];
        require(scene.guideImages.at(size_t(first - materials.firstGuide) + i) ==
                    entrance::paintBoard(board.text),
                "the page a board is drawn with carries its own face");
        int corners = 0;
        for (const auto& chunk : scene.chunks)
            for (const auto& v : chunk.mesh.vertices) {
                const bool own = v.kind == Sign && v.texture == first + uint32_t(i);
                if (!own)
                    continue;
                require(dot({v.normal.x, v.normal.z}, board.travel) < -.99f, "the face looks at its drivers");
                const auto offset = Point{v.p.x, v.p.z} - board.center();
                const float right = -dot(offset, left(board.travel)) / board.size.width;
                const float down = (board.top() - v.p.y) / board.size.height;
                corners += std::abs(right + .5f - v.uv.x) < .01f && std::abs(down - v.uv.y) < .01f;
                require(std::abs(right) < .501f && down > -.001f && down < 1.001f,
                        "the face is as large as its board");
            }
        require(corners >= 4, "the face reads the right way round");
    }
}
} // namespace

void checkEntranceBoards(const Catalog& catalog, const Assets& assets) {
    checkPlaces();
    checkWords();
    checkReach();
    checkWideRoadway();
    checkRoom();
    checkWays();
    checkWalk();
    checkArrow();
    checkHeadings(catalog);
    checkPages();
    checkFace();
    checkScene(catalog, assets.textures);
}
