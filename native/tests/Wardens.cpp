#include "Wardens.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "LogCapture.hpp"
#include "Schemas.hpp"
#include "Tiles.hpp"
#include <algorithm>
#include <cmath>
#include <ctime>
#include <iostream>
#include <memory>
#include <set>

// 駐車監視員 as they are seen (src/game/parkingPatrol.ts). The times of the patrol and what it books are
// Signals.cpp's (checkParkingPatrolTimes, checkParkedCar), which this drawing must leave as they were.
using namespace tokyo;
using namespace tokyo::pursuit::rules;
using State = ParkingPatrol::State;

namespace {
constexpr float dt = 1.f / Game::frequency;
Road street(Point a, Point b, float width = 7) {
    Road road;
    road.a = a;
    road.b = b;
    road.width = width;
    road.limit = 40;
    road.addSection(tokyo::rules::noParkingCode);
    return road;
}
City network(vector<Road> roads) {
    City city;
    city.graph.build(std::move(roads));
    city.indexRoadSurfaces();
    return city;
}
// A post `r` m thick as a pole's walls are.
void post(City& city, Point p, float r = .15f) {
    const Point corners[] = {p + Point{-r, -r}, p + Point{r, -r}, p + Point{r, r}, p + Point{-r, r}};
    for (size_t k = 0; k < 4; ++k)
        city.addWall(corners[k], corners[(k + 1) % 4], -1, 8, Struck::Post);
}
// How far from `p` the middle of the nearest trunk is.
float trunkGap(const City& city, Point p) {
    float gap = 1e9f;
    for (const auto& tree : city.trees)
        if (tree.kind)
            gap = std::min(gap, distance(tree.p, p));
    return gap;
}
// This thread's own time (ms). Why not the wall clock's: other builds on the Mac take the core away.
double threadMs() {
    timespec at{};
    clock_gettime(CLOCK_THREAD_CPUTIME_ID, &at);
    return double(at.tv_sec) * 1e3 + double(at.tv_nsec) * 1e-6;
}
// The car left at `p` on a street running north, its driver at `foot`.
std::unique_ptr<Game> leftAt(const Catalog& catalog, const City& city, Point p, Point foot) {
    auto g = std::make_unique<Game>(catalog, city);
    g->prefs.traffic = false;
    g->prefs.rules = true;
    g->traffic = {};
    g->setScreen(Screen::Road);
    g->driver = {};
    g->driver.car.p = p;
    g->walking = true;
    g->foot = foot;
    g->update(dt);
    return g;
}
bool runUntil(Game& g, float seconds, const auto& done) {
    for (int i = 0; i < int(seconds * Game::frequency) && !done(); ++i)
        g.update(dt);
    return done();
}
bool reaches(Game& g, State state) {
    return runUntil(g, 200, [&] { return g.parkingPatrol().state() == state; });
}
// The wardens of the frame as drawn.
vector<WalkerPose> drawn(const Game& g) {
    auto walkers = g.frame().walkers;
    std::erase_if(walkers, [](const WalkerPose& w) { return w.model != "officer-warden"; });
    return walkers;
}
int propsOf(const Game& g, const char* model) {
    return int(std::ranges::count(g.frame().props, model, &Prop::model));
}

void checkRound(const Catalog& catalog) {
    const auto city = network({street({0, -200}, {0, 200})});
    const Point car{2, 0};
    const LogCapture log;
    auto g = leftAt(catalog, city, car, {2, 30});
    require(drawn(*g).empty() && !g->wardens && propsOf(*g, "parkingSticker") == 0,
            "nobody is there as the car is left");
    require(reaches(*g, State::Approaching), "the fixture: they set out");
    // Walking up: SPAWN_DISTANCE off the car, one behind the other, on the pavement at WALK.
    const auto first = drawn(*g);
    require(first.size() == 2 && first[0].walk >= 0, "the pair comes into sight as they set out, walking");
    const float off = std::abs(first[0].p.z);
    require(std::abs(off - (law::patrolFromM - law::patrolArrivedM)) < 1,
            "as far down the street as the Web's");
    const float side = first[0].p.z < 0 ? -1.f : 1.f;
    const float kerb = 3.5f + KERB_OUT_M;
    for (int second = 0; second < 50; ++second) {
        const auto before = drawn(*g);
        runUntil(*g, 1, [] { return false; });
        const auto after = drawn(*g);
        require(before.size() == 2 && after.size() == 2, "both are in sight all the way up");
        for (size_t k = 0; k < 2; ++k) {
            require(std::abs(distance(before[k].p, after[k].p) - law::patrolWalkMps) < .02f,
                    "they walk at WALK");
            require(std::abs(after[k].p.x - kerb) < .3f, "beside the kerb, off the carriageway");
            require(dot(heading(after[k].yaw), Point{0, -side}) > .95f, "facing the way they go");
        }
        require(std::abs(after[1].p.z) > std::abs(after[0].p.z), "the second behind the first");
    }
    require(first[0].tint.x != first[1].tint.x && first[0].scale == WARDEN_height,
            "two people, a skin each, of the Web's height");
    // At the car: by its side, both facing it, three photographs, then the sticker.
    require(reaches(*g, State::Confirming), "they reach the car");
    const auto standing = drawn(*g);
    require(standing.size() == 2 && standing[0].walk < 0 && standing[1].walk < 0 &&
                std::abs(standing[0].p.x - kerb) < .3f && std::abs(standing[0].p.z) < .6f,
            "the first stands beside the car");
    require(std::abs(distance(standing[0].p, standing[1].p) - Wardens::apart()) < .1f,
            "the second a little way off");
    for (const auto& warden : standing)
        require(dot(heading(warden.yaw), unit(car - warden.p)) > .999f, "both face the car");
    const float began = g->seconds;
    vector<float> shots;
    bool lit = false;
    while (!g->penalty) {
        g->update(dt);
        const bool now = propsOf(*g, "wardenFlash") == 1;
        if (now && !lit)
            shots.push_back(g->seconds - began);
        lit = now;
        require(propsOf(*g, "parkingSticker") == int(g->penalty.has_value()),
                "the sticker is on the car from the moment it is booked, not before");
    }
    require(shots.size() == std::size(PHOTO_TIMES), "a flash for each photograph");
    for (size_t k = 0; k < shots.size(); ++k)
        require(std::abs(shots[k] - PHOTO_TIMES[k]) < .05f, "at PHOTO_TIMES into the check");
    // Off again: on along the street, out of sight by the patrol's end.
    const Point stood = drawn(*g)[0].p;
    runUntil(*g, 10, [] { return false; });
    const auto away = drawn(*g);
    require(away.size() == 2 && away[0].walk >= 0 && distance(away[0].p, stood) > 11 &&
                away[0].p.z * side < 0,
            "then they go on past the car");
    require(reaches(*g, State::Idle) && drawn(*g).empty() && !g->wardens, "until they are gone");
    require(propsOf(*g, "parkingSticker") == 1, "the sticker stays");
    // Everything they do is in the replay's frames too (Frame::walkers), and the log tells the round once.
    const auto rounds = log.rows("parking_patrol");
    vector<std::string> states;
    states.reserve(rounds.size());
    for (const auto& row : rounds)
        states.push_back(row.at("patrolState"));
    require(states == vector<std::string>{"approaching", "confirming", "leaving", "idle"},
            "the round is logged part by part");
    const auto laid = log.rows("wardens_laid");
    require(laid.size() == 1 && laid[0].at("drawn") == true && laid[0].at("cameM") > 70.f &&
                laid[0].at("onM") > 45.f,
            "and the way once, long enough for the whole walk");
    require(laid[0].at("goes") > 5, "laid a little on each of many ticks");
    const Schemas schemas(catalog.root / "schemas");
    for (const auto* rows : {&rounds, &laid})
        for (const auto& row : *rows)
            require(schemas.error("log", row).empty(), "by the log's schema");
}

void checkNobody(const Catalog& catalog) {
    // A street a car may be left on: no patrol, no way, nothing drawn.
    auto free = street({0, -200}, {0, 200});
    free.sections.clear();
    const auto open = network({free});
    const LogCapture log;
    auto g = leftAt(catalog, open, {2, 0}, {2, 30});
    runUntil(*g, 150, [] { return false; });
    require(!g->wardens && log.rows("wardens_laid").empty() && log.rows("parking_patrol").empty(),
            "where a car may be left nobody comes, and nothing is worked out");
    // On a deck, and down in an underpass: the car is judged there as it was, but nobody stands on either.
    auto deck = street({0, -200}, {0, 200});
    deck.deck = deck.bridge = true;
    deck.y0 = deck.y1 = 8;
    Pose up;
    up.p = {2, 0};
    up.height = 8;
    Wardens::Laid laid;
    require(!Wardens::lay(network({deck}), up, 1, laid), "nobody walks on a deck of the expressway");
    auto sunk = street({0, -200}, {0, 200});
    sunk.underpass = true;
    sunk.y0 = sunk.y1 = -6;
    const auto cut = network({sunk});
    auto below = std::make_unique<Game>(catalog, cut);
    below->prefs.traffic = false;
    below->prefs.rules = true;
    below->setScreen(Screen::Road);
    below->driver = {};
    below->driver.car.p = {2, 0};
    below->driver.car.height = -6;
    below->driver.layer = -1;
    below->walking = true;
    below->foot = {2, 30};
    below->update(dt);
    require(reaches(*below, State::Confirming) && drawn(*below).empty(),
            "in an underpass, with no pavement, the car is checked and nobody is drawn");
    require(runUntil(*below, 20, [&] { return below->penalty.has_value(); }), "and ticketed all the same");
}

void checkObstacles() {
    // Posts on the line the Web walks, one of them right beside the car, and a wall across the pavement
    // farther on.
    auto city = network({street({0, -200}, {0, 200})});
    const Point car{2, 0};
    for (const float z : {-40.f, -21.f, 0.f, 18.f, 33.f})
        post(city, {4.3f, z});
    Pose pose;
    pose.p = car;
    Wardens::Laid laid;
    const auto pair = Wardens::lay(city, pose, 0, laid);
    require(pair && laid.cameM > 70 && laid.onM > 45, "posts on the pavement leave a way round them");
    for (const auto& place : pair->places())
        require(!city.blocked(place.p, place.height, .25f) && place.p.x > 3.5f - .11f,
                "clear of every one, and not by way of the lane");
    const auto stand = pair->at(0);
    require(!city.blocked(stand.p, 0, .25f) && distance(stand.p, car) < 5,
            "the first stands beside the post");
    // Street trees on the same line: their trunks are no walls, so only the list of trees tells of them.
    auto lined = network({street({0, -200}, {0, 200})});
    for (const float z : {-68.f, -30.f, 0.f, 25.f})
        lined.trees.push_back({{4.3f, z}, 6, 3, 0, season::TreeKind{}});
    const auto under = Wardens::lay(lined, pose, 0, laid);
    require(under && laid.cameM > 70 && laid.onM > 45, "trees along the pavement leave a way round them");
    for (const auto& place : under->places())
        require(trunkGap(lined, place.p) > .4f && place.p.x > 3.5f - .11f,
                "past every trunk as far as the way goes, and not by way of the lane");
    // Along a wall that leaves no pavement at all nobody can stand.
    auto walled = network({street({0, -200}, {0, 200})});
    walled.addWall({3.75f, -200}, {3.75f, 200}, -1, 8);
    require(!Wardens::lay(walled, pose, 0, laid) && laid.cells > 0,
            "between the lane and a wall there is nobody");
    // A wall across the pavement on one side of the car: they come from the other.
    auto shut = network({street({0, -200}, {0, 200})});
    shut.addWall({3.2f, 12}, {30, 12}, -1, 8);
    const auto other = Wardens::lay(shut, pose, 0, laid);
    require(other && laid.cameM > 70 && laid.onM < 12 && other->at(-30).p.z < 0,
            "from the side with the longer way");
}

void checkCorners() {
    // The street goes on over a side street 6 m wide, and ends at an avenue: over the one, not down the
    // other.
    const auto city =
        network({street({0, -200}, {0, 30}), street({0, 30}, {0, 100}), street({0, 30}, {200, 30}, 6),
                 street({0, 100}, {200, 100}, 30), street({0, 100}, {-200, 100}, 30)});
    Pose pose;
    pose.p = {2, 0};
    Wardens::Laid laid;
    const auto pair = Wardens::lay(city, pose, 0, laid);
    require(pair.has_value(), "the fixture: a car before a side street");
    float farthest = 0, inLane = 0;
    for (const auto& place : pair->places()) {
        farthest = std::max(farthest, place.p.z);
        inLane += city.roadGap(place.p) <= 0 ? .5f : 0.f;
    }
    require(farthest > 60 && farthest < 100, "over the side street and as far as the avenue's kerb");
    require(inLane < 8, "with no more of the carriageway than the side street");
    // The car left right at the side street's corner, on either side of it: the pair comes from the side
    // where the second, too, has the pavement to stand on.
    for (const float z : {25.2f, 25.8f, 26.4f, 33.6f, 34.2f, 34.8f}) {
        pose.p = {2, z};
        const auto corner = Wardens::lay(city, pose, 0, laid);
        require(corner.has_value(), "the fixture: a car at the corner");
        require(city.roadGap(corner->at(0).p) > 0 && city.roadGap(corner->at(-Wardens::apart()).p) > 0,
                "neither waits out the check in the side street");
    }
    // Round a bend the way keeps to its side of the street.
    const auto bent =
        network({street({0, -200}, {0, 30}), street({0, 30}, {-60, 90}), street({-60, 90}, {-200, 90})});
    for (const float x : {2.f, -2.f}) {
        pose.p = {x, 0};
        const auto round = Wardens::lay(bent, pose, 0, laid);
        require(round && laid.cameM > 70 && laid.onM > 45, "the street bends and the pavement with it");
        for (const auto& place : round->places())
            require(bent.roadGap(place.p) > 0, "never into the lanes, inside the bend or out");
        for (size_t k = 1; k < round->places().size(); ++k)
            require(distance(round->places()[k - 1].p, round->places()[k].p) < 4.1f, "in one piece");
    }
}

void checkGone(const Catalog& catalog) {
    const auto city = network({street({0, -200}, {0, 200}), street({600, -200}, {600, 200})});
    const Point car{2, 0};
    const auto checking = [&] {
        auto g = leftAt(catalog, city, car, {2, 30});
        require(reaches(*g, State::Confirming) && drawn(*g).size() == 2, "the fixture: at the car");
        return g;
    };
    {
        // Back in the car: called off, they walk away.
        auto g = checking();
        g->walking = false;
        g->update(dt);
        require(g->parkingPatrol().state() == State::Leaving && drawn(*g).size() == 2,
                "the driver back, they turn away");
        require(reaches(*g, State::Idle) && drawn(*g).empty(), "and are gone after LEAVE_M");
    }
    {
        auto g = checking();
        g->action(Action::Reset);
        require(drawn(*g).empty(), "復帰 takes them away with the car's place");
    }
    {
        auto g = checking();
        g->reset({600, 0});
        g->update(dt);
        require(drawn(*g).empty() && !g->wardens, "a 移動 leaves none behind");
        runUntil(*g, 60, [] { return false; });
        require(drawn(*g).empty() && !g->penalty, "nor brings any along");
    }
    {
        auto g = checking();
        g->relocation = Place{{600, 0}, "", "", ""};
        g->changeCity(city, true);
        require(drawn(*g).empty(), "nor does another town");
    }
    {
        // The same streets surveyed again round the walking driver: they go on where they are.
        auto g = checking();
        const Point before = drawn(*g)[0].p;
        g->changeCity(city);
        g->update(dt);
        const auto after = drawn(*g);
        require(after.size() == 2 && distance(after[0].p, before) < .1f,
                "the survey built again round the same place moves nobody");
    }
    {
        auto g = checking();
        g->action(Action::NextDay);
        g->action(Action::NextDay);
        require(drawn(*g).empty() && !g->wardens && propsOf(*g, "parkingSticker") == 0,
                "the next day there is neither the pair nor the sticker");
    }
    {
        auto g = checking();
        g->prefs.rules = false;
        g->update(dt);
        require(g->parkingPatrol().state() == State::Leaving, "the rules off call them off");
    }
    {
        // An accident takes the driver's mind off the car (isAbandoned): they leave.
        auto g = checking();
        g->accident.emplace();
        g->update(dt);
        require(g->parkingPatrol().state() == State::Leaving, "and so does an accident to deal with");
    }
}

// The 確認標章 is on and the pair gone: what becomes of it, and of the choice it asks for, however the driver
// goes on from there.
void checkSticker(const Catalog& catalog) {
    const auto city = network({street({0, -200}, {0, 200}), street({600, -200}, {600, 200})});
    const auto ticketed = [&] {
        auto g = leftAt(catalog, city, {2, 0}, {2, 30});
        require(runUntil(*g, 200, [&] { return g->penalty.has_value(); }) && reaches(*g, State::Idle) &&
                    propsOf(*g, "parkingSticker") == 1 && g->tickets.empty(),
                "the fixture: the sticker on the car, the driver away on foot");
        return g;
    };
    // Paid or appeared for, once.
    const auto answers = [](Game& g, Action how) {
        g.action(how);
        require(!g.penalty && propsOf(g, "parkingSticker") == 0 && !g.walking && g.tickets.size() == 1,
                "answered, the sticker is gone and the violation on the record");
    };
    // Out of the car and in again.
    const auto getsBackIn = [](Game& g) {
        g.driver.halt();
        g.action(Action::Door);
        require(g.walking, "the fixture: out of the car");
        g.action(Action::Door);
    };
    for (const auto how : {Action::Appear, Action::Pay}) {
        // 復帰 seats the driver on foot: getting in asks, whichever way it is done.
        auto g = ticketed();
        g->action(Action::Reset);
        require(!g->walking && g->screen == Screen::Parking && g->penalty == law::Kind::parking,
                "復帰 on foot opens the choice at once, as getting in does");
        require(propsOf(*g, "parkingSticker") == 0, "and the sticker is off the windshield as it opens");
        g->action(Action::Back);
        g->action(Action::Reset);
        require(g->screen == Screen::Parking, "nor is there a way round it");
        answers(*g, how);
    }
    {
        // Without one there is nothing to ask.
        auto g = leftAt(catalog, city, {2, 0}, {2, 30});
        g->action(Action::Reset);
        require(!g->walking && g->screen == Screen::Road, "復帰 with no sticker on the car just drives on");
    }
    // A 移動 on foot, on the same streets or on another town's: the Web's warpTo brings the car along with
    // its sticker, and asks when the driver next gets in.
    for (const bool elsewhere : {false, true}) {
        const auto town = network({street({600, -200}, {600, 200})});
        auto g = ticketed();
        if (elsewhere) {
            g->relocation = Place{{600, 0}, "", "", ""};
            g->changeCity(town, true);
        } else
            g->reset({600, 0});
        g->update(dt);
        require(!g->walking && g->driver.car.p.x > 500 && g->screen == Screen::Road,
                "the fixture: put there");
        require(g->penalty == law::Kind::parking && propsOf(*g, "parkingSticker") == 1,
                "the car goes there with the sticker on it: a 移動 is no way out of it");
        g->action(Action::Reset);
        require(g->screen == Screen::Road && propsOf(*g, "parkingSticker") == 1,
                "復帰 from behind the wheel gets nobody in, and asks nothing");
        getsBackIn(*g);
        require(g->screen == Screen::Parking && propsOf(*g, "parkingSticker") == 0,
                "the choice comes as the driver next gets in");
        answers(*g, Action::Pay);
    }
    {
        auto g = ticketed();
        g->action(Action::NextDay);
        g->action(Action::NextDay);
        require(!g->penalty && propsOf(*g, "parkingSticker") == 0, "the next day clears the sticker");
        g->setScreen(Screen::Road);
        g->reset({600, 0});
        getsBackIn(*g);
        require(!g->walking && g->screen == Screen::Road && g->tickets.empty(), "and the choice with it");
    }
}

// The way laid a little on each tick while the car waits is the way laid at once, on the survey of the
// moment they set out.
void checkLaidAhead(const Catalog& catalog) {
    const auto same = [](const Wardens& a, const Wardens& b) {
        return std::ranges::equal(a.places(), b.places(), [](const auto& p, const auto& q) {
            return p.p.x == q.p.x && p.p.z == q.p.z && p.height == q.height && p.u == q.u;
        });
    };
    auto first = std::make_unique<City>(network({street({0, -200}, {0, 200})}));
    auto next = network({street({0, -200}, {0, 200})});
    for (const float z : {-40.f, -21.f, 18.f, 33.f})
        post(next, {4.3f, z});
    Pose pose;
    pose.p = {2, 0};
    Wardens::Laid laid;
    const auto clear = Wardens::lay(*first, pose, 0, laid), round = Wardens::lay(next, pose, 0, laid);
    require(clear && round && !same(*clear, *round), "the fixture: the posts change the way");
    for (const bool moves : {false, true}) {
        auto g = leftAt(catalog, *first, pose.p, {2, 30});
        runUntil(*g, 10, [] { return false; });
        if (moves) {
            g->changeCity(next);
            first.reset();
        }
        require(reaches(*g, State::Approaching) && g->wardens, "the fixture: they set out");
        const Pose& car = g->driver.car;
        const auto atOnce = Wardens::lay(*g->city, car, 0, laid);
        require(same(*g->wardens, *atOnce), "the way is the one laid at once");
    }
}
} // namespace

void checkWardens(const Catalog& catalog) {
    checkRound(catalog);
    checkNobody(catalog);
    checkObstacles();
    checkCorners();
    checkGone(catalog);
    checkSticker(catalog);
    checkLaidAhead(catalog);
}

void checkWardenModels(const Assets& assets) {
    const std::string model = "officer-warden";
    const auto& standing = assets.models.at(model);
    const auto top = [](const Mesh& mesh) {
        float y = 0;
        for (const auto& vertex : mesh.vertices)
            y = std::max(y, vertex.p.y);
        return y;
    };
    require(top(standing) > 1.78f && top(assets.models.at(model + "-rigid")) == top(standing),
            "the cap is on the head, standing and walking");
    // Colours: the uniform of LOOK, the skin the instance's.
    const auto colours = [](const Mesh& mesh, F4 colour) {
        return std::ranges::any_of(mesh.vertices, [&](const Vertex& v) {
            return simd_length(v.color - colour) < .01f && v.kind != uint32_t(Clothing);
        });
    };
    const auto& upper = assets.models.at(model + "-upper-stand");
    require(colours(upper, rgb(WARDEN_uniform)) && colours(standing, rgb(WARDEN_trousers)),
            "the uniform's green over the dark trousers");
    const auto skin = [](const Mesh& mesh) {
        return std::ranges::any_of(mesh.vertices,
                                   [](const Vertex& v) { return v.kind == uint32_t(Clothing); });
    };
    require(skin(standing) && skin(upper), "the face and the hands take the tint of whose they are");
    // The terminal is held where the right hand is: it swings with the arm.
    const auto hand = [&](int pose) {
        const auto& mesh = assets.models.at(model + "-walk-" + std::to_string(pose));
        return mesh.vertices.back().p;
    };
    require(hand(pursuit::walkPoses / 4).x < 0 &&
                std::abs(hand(pursuit::walkPoses / 4).z - hand(pursuit::walkPoses * 3 / 4).z) > .1f,
            "the terminal swings in the right hand");
    require(!assets.models.contains(model + "-upper-write"), "no pose is baked that they never take");
    for (const char* prop : {"wardenFlash", "parkingSticker"})
        require(!assets.models.at(prop).empty(), "the flash and the sticker have their models");
}

// A trunk's own thickness and a shoulder's: the way keeps farther off its middle (Wardens.cpp treeM).
constexpr float treeClearM = .3f;
void checkWardenWays(const Catalog& catalog, const std::filesystem::path& tiles) {
    Stream stream(catalog, tiles, true);
    size_t cities = 0, cars = 0, shown = 0, whole = 0, near = 0, places = 0, webBlocked = 0, webLines = 0;
    vector<double> took, longest;
    int mostGoes = 0;
    size_t webPosts = 0, secondInLanes = 0, trunksPassed = 0;
    for (const auto& start : catalog.starts) {
        Survey data = stream.load(start.p);
        if (!data.online())
            continue;
        const City city(catalog, start.p, std::move(data), 780, 1);
        ++cities;
        const auto inPost = [&](Point p) {
            bool hit = false;
            city.street.feet.visit(
                p, .3f, [&](int id) { hit = hit || distance(city.street.posts[size_t(id)].p, p) < .3f; });
            return hit;
        };
        size_t cityCars = 0, cityShown = 0;
        for (size_t id = 0; id < city.graph.roads.size(); id += 7) {
            const auto& road = city.graph.roads[id];
            const Point middle = mix(road.a, road.b, .5f);
            const bool asked = road.layer() == 0 && distance(middle, city.center) < 600 && road.length() > 2;
            if (!asked)
                continue;
            for (const float side : {1.f, -1.f}) {
                Pose car;
                const float out = std::max(0.f, road.width * .5f - playerBody.halfWidth - .2f);
                car.p = middle + left(road.direction()) * side * out;
                car.yaw = yawOf(road.direction() * side);
                car.height = road.height(middle);
                const bool banned =
                    parkingBan(city, parkedRoad(city.graph, car, 0), city.graph.rulesAt).has_value();
                const bool fits = !city.collision(car.p, heading(car.yaw), car.height);
                if (!banned || !fits)
                    continue;
                ++cityCars;
                Wardens::Laid laid;
                const double began = threadMs();
                const auto pair = Wardens::lay(city, car, 0, laid);
                took.push_back(threadMs() - began);
                // And as the game lays it, a little on each tick (Game::layWardensAhead).
                Wardens::Laying laying(city, car, 0);
                double most = 0;
                int goes = 0;
                while (!laying.isDone()) {
                    const double from = threadMs();
                    laying.go(Wardens::placesPerTick);
                    most = std::max(most, threadMs() - from);
                    ++goes;
                }
                longest.push_back(most);
                mostGoes = std::max(mostGoes, goes);
                Wardens::Laid again;
                const auto ahead = laying.finish(again);
                const bool isSame =
                    bool(ahead) == bool(pair) && again.cells == laid.cells &&
                    (!pair || std::ranges::equal(ahead->places(), pair->places(), [](auto& a, auto& b) {
                        return a.p.x == b.p.x && a.p.z == b.p.z && a.height == b.height && a.u == b.u;
                    }));
                require(isSame, "laid tick by tick the way is the one laid at once");
                // The Web's own line past the same car, for the record: straight along the street.
                const Point beside = middle + left(road.direction()) * side * (road.width * .5f + KERB_OUT_M);
                constexpr int metres = int(law::patrolFromM + law::patrolLeaveM);
                for (int step = 0; step < metres; ++step) {
                    const float s = float(step) - law::patrolFromM;
                    const Point p = beside + road.direction() * s;
                    ++webLines;
                    webPosts += inPost(p);
                    webBlocked +=
                        city.blocked(p, city.footHeight(p), .25f) || city.inBuilding(p, city.footHeight(p));
                }
                if (!pair)
                    continue;
                ++cityShown;
                whole += laid.cameM > law::patrolFromM && laid.onM > law::patrolLeaveM;
                near += laid.cameM < 20;
                const BodySweep body(car.p, heading(car.yaw), car.height);
                float crossing = 0;
                const auto& way = pair->places();
                vector<Point> trunks;
                for (const auto& tree : city.trees)
                    if (tree.kind && distance(tree.p, car.p) < 200)
                        trunks.push_back(tree.p);
                trunksPassed += trunks.size();
                for (size_t k = 0; k < way.size(); ++k) {
                    const auto& at = way[k];
                    ++places;
                    const bool clear = !inPost(at.p) && !city.blocked(at.p, at.height, .25f) &&
                                       !city.inBuilding(at.p, at.height) && !city.nearCut(at.p, .25f) &&
                                       !body.pedestrian(at.p, car.height);
                    const Geo geo = unproject(at.p);
                    if (!clear)
                        std::cout << Json{{"event", "warden_blocked"},
                                          {"lat", geo.lat},
                                          {"lon", geo.lon},
                                          {"u", at.u}}
                                         .dump()
                                  << '\n';
                    require(clear, "nobody walks through a wall, a post, a building, a cut or the car");
                    require(
                        std::ranges::none_of(trunks, [&](Point t) { return distance(t, at.p) < treeClearM; }),
                        "nor through the trunk of a street tree");
                    crossing = city.roadGap(at.p) <= 0 && k ? crossing + distance(way[k - 1].p, at.p) : 0;
                    require(crossing < 13, "and in the carriageway no farther than over a side street");
                }
                require(city.roadGap(pair->at(0).p) > 0, "the first stands off the lanes");
                const bool secondOff = city.roadGap(pair->at(-Wardens::apart()).p) > 0;
                if (!secondOff) {
                    const Geo geo = unproject(pair->at(0).p);
                    std::cout
                        << Json{{"event", "warden_second_in_lane"}, {"lat", geo.lat}, {"lon", geo.lon}}.dump()
                        << '\n';
                }
                secondInLanes += !secondOff;
            }
        }
        cars += cityCars;
        shown += cityShown;
        std::cout << Json{{"event", "wardens_city"},
                          {"start", start.name},
                          {"cars", cityCars},
                          {"shown", cityShown}}
                         .dump()
                  << '\n';
    }
    std::ranges::sort(took);
    std::ranges::sort(longest);
    const auto share = [](size_t a, size_t b) { return b ? double(a) / double(b) : 0; };
    std::cout << Json{{"event", "wardens_checked"},
                      {"cities", cities},
                      {"cars", cars},
                      {"shown", share(shown, cars)},
                      {"wholeWalk", share(whole, cars)},
                      {"cameUnder20m", share(near, cars)},
                      {"places", places},
                      {"secondInLanes", secondInLanes},
                      {"trunksNear", trunksPassed},
                      {"webInWalls", share(webBlocked, webLines)},
                      {"webInPosts", share(webPosts, webLines)},
                      {"medianMs", took.empty() ? 0 : took[took.size() / 2]},
                      {"p99Ms", took.empty() ? 0 : took[took.size() * 99 / 100]},
                      {"maxMs", took.empty() ? 0 : took.back()},
                      {"tickMedianMs", longest.empty() ? 0 : longest[longest.size() / 2]},
                      {"tickP99Ms", longest.empty() ? 0 : longest[longest.size() * 99 / 100]},
                      {"tickMaxMs", longest.empty() ? 0 : longest.back()},
                      {"mostTicks", mostGoes}}
                     .dump()
              << '\n';
    require(secondInLanes == 0, "and so does the second, who stands there as long");
    require(trunksPassed > 0, "the saved surveys hold street trees to pass");
    require(float(mostGoes) < law::patrolSoonestMs / 1000 * float(Game::frequency),
            "the way is laid before the soonest a pair sets out");
    require(cities > 0 && cars > 100, "the saved surveys hold streets where a car may not be left");
}
