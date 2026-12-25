#include "Rooftops.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "DeckCuts.hpp"
#include "Geometry.hpp"

// The 屋上の設備 (Rooftops.cpp) against the Web edition's rooftopRules.ts and rooftopPlan.ts: the rules and
// the plans tests/fixtures/rooftops.json holds (scripts/rooftopFixture.ts writes it from the Web's code,
// tests/rooftops.test.ts keeps it current) come out the same here, and the Mac edition's own parts: the
// roof read from a building's faces or walls, the parts kept on the roof and apart, the decks and
// railways they keep out of, the models drawn at the sizes placed by, and a City and its Scene.
using namespace tokyo;
using namespace tokyo::rooftop;
namespace {
const fs::path fixture = fs::path(TOKYO_SOURCE_DIR) / "tests/fixtures/rooftops.json";

Triangle flat(std::array<Point, 3> p, float y) {
    return {p, {y, y, y}};
}
// A building as PLATEAU's LOD1 has it: the roof's triangles at `top` and one wall triangle an edge down
// to `bottom` (the Web's fixture's meshOf), the roof first.
Building block(const vector<std::array<Point, 3>>& roof, float top, float bottom = 0) {
    Building b;
    for (const auto& t : roof) {
        b.faces.push_back(flat(t, top));
        for (const auto p : t)
            b.box.add(p);
    }
    for (const auto& t : roof)
        for (size_t e = 0; e < 3; ++e)
            b.faces.push_back({{t[e], t[(e + 1) % 3], t[(e + 1) % 3]}, {bottom, bottom, top}});
    b.top = top;
    b.bottom = bottom;
    return b;
}
vector<std::array<Point, 3>> rectangle(float x0, float z0, float x1, float z1) {
    return {{Point{x0, z0}, Point{x1, z0}, Point{x1, z1}}, {Point{x0, z0}, Point{x1, z1}, Point{x0, z1}}};
}
const char* roomName(Rule::Room room) {
    return room == Rule::Room::machine ? "machine" : room == Rule::Room::stair ? "stair" : "none";
}
bool near(double a, double b, double tolerance = 1e-3) {
    return std::abs(a - b) <= tolerance;
}

void checkRules(const Json& cases) {
    int compared = 0;
    for (const auto& row : cases) {
        const string usage = row.at("usage"), zone = row.at("zone");
        const Facts facts{usage, zone, row.at("storeys").get<int>(), row.at("tallM").get<double>()};
        const auto got = rule(facts, row.at("roofM2").get<double>(), row.at("seed").get<uint32_t>());
        const auto& want = row.at("rule");
        const bool same = want.at("room") == roomName(got.room) && want.at("rooms") == got.rooms &&
                          want.at("tank") == got.tank && want.at("cubicle") == got.cubicle &&
                          want.at("cooling") == got.cooling && want.at("acLarge") == got.acLarge &&
                          want.at("acSmall") == got.acSmall && want.at("billboard") == got.billboard &&
                          want.at("rail") == got.rail && want.at("parapet") == got.parapet;
        if (!same)
            throw std::runtime_error("the rooftop rule differs from the Web's for " + row.dump());
        ++compared;
    }
    require(compared >= 200, "the fixture holds the Web's rooftop rules for 200 and more buildings");
}
vector<std::array<Point, 3>> trianglesOf(const Json& shape) {
    vector<std::array<Point, 3>> out;
    for (const auto& t : shape.at("triangles")) {
        std::array<Point, 3> tri;
        for (size_t k = 0; k < 3; ++k)
            tri[k] = {t.at(k).at(0).get<float>(), t.at(k).at(1).get<float>()};
        out.push_back(tri);
    }
    return out;
}
void sameItems(const vector<Local>& got, const Json& want, const string& what) {
    bool same = got.size() == want.size();
    for (size_t i = 0; same && i < got.size(); ++i) {
        const auto& item = got[i];
        const auto& at = want[i].at("at");
        const std::array<double, 8> mine{item.x, item.y, item.z, item.ux, item.uz, item.sx, item.sy, item.sz};
        same = want[i].at("part") == spec(item.part).name;
        for (size_t k = 0; same && k < mine.size(); ++k)
            same = near(mine[k], at.at(k).get<double>());
    }
    if (!same)
        throw std::runtime_error("the rooftop plan differs from the Web's: " + what);
}
void checkPlans(const Json& data) {
    for (const auto& [name, shape] : data.at("shapes").items()) {
        const auto b = block(trianglesOf(shape), 30);
        const auto roof = roofShape(b, {});
        require(roof && near(roof->area, shape.at("area").get<double>(), 1e-2) &&
                    roof->edges.size() == shape.at("edges").get<size_t>() && near(roof->y, 30),
                "the roof read from the faces has the Web's area, outline and height");
    }
    int plans = 0, tanksOnStairs = 0, tanksOnMachines = 0, billboards = 0;
    for (const auto& plan : data.at("plans")) {
        const string usage = plan.at("usage"), zone = plan.at("zone");
        const Facts facts{usage, zone, plan.at("storeys").get<int>(), plan.at("tallM").get<double>()};
        const auto seed = plan.at("seed").get<uint32_t>();
        const auto b =
            block(trianglesOf(data.at("shapes").at(plan.at("shape").get<string>())), float(facts.tallM));
        const auto roof = roofShape(b, {});
        require(roof.has_value(), "every shape of the fixture has a roof");
        const string what = plan.at("shape").get<string>() + " " + usage + " " + std::to_string(seed);
        const auto placed = things(*roof, facts, seed);
        sameItems(placed, plan.at("things"), what + " (things)");
        sameItems(edging(*roof, facts, seed), plan.at("edging"), what + " (edging)");
        // On the roof, the edge's gap in from it, and apart: what the plan promises, asked again here.
        for (size_t i = 0; i < placed.size(); ++i) {
            const auto& item = placed[i];
            billboards += item.part == Part::billboard;
            const bool isOnRoom = item.part == Part::tank && item.y > roof->y + .01;
            if (isOnRoom) {
                const auto room = std::find_if(placed.begin(), placed.end(), [&](const Local& r) {
                    const bool isRoom = r.part == Part::stair || r.part == Part::machine;
                    return isRoom && near(item.y, r.y + spec(r.part).y * r.sy);
                });
                require(room != placed.end(), "a tank above the roof stands on a 塔屋's head");
                tanksOnStairs += room->part == Part::stair;
                tanksOnMachines += room->part == Part::machine;
                continue;
            }
            const double margin = item.part == Part::billboard ? ROOFTOP_INSET_rail + PLACING_billboardInside
                                                               : ROOFTOP_GAP_edge;
            require(isRectOnRoof(roof->edges, rectOf(item), margin - 1e-6),
                    "every part stands on the roof, its gap in from the edge");
            for (size_t k = i + 1; k < placed.size(); ++k) {
                const auto& other = placed[k];
                const bool isOtherOnRoom = other.part == Part::tank && other.y > roof->y + .01;
                const bool isRowMate = other.part == item.part;
                const double gap = isRowMate ? ROW_ROOM_gap - PLACING_rowSlack : 0;
                require(isOtherOnRoom || areApart(rectOf(item), rectOf(other), gap - 1e-6),
                        "no two parts on a roof overlap, a row's machines their gap apart");
            }
        }
        const auto again = things(*roof, facts, seed);
        require(again.size() == placed.size(), "the same roof gets the same things again");
        ++plans;
    }
    require(plans >= 20, "the fixture holds the Web's plans for 20 and more roofs");
    // Without these the comparison above passes over addTank's branch onto the 塔屋 (moved over a machine
    // room's tall part, turned across) and the 屋上広告's: a sign or axis taken wrong there goes unseen.
    require(tanksOnStairs > 0 && tanksOnMachines > 0,
            "the fixture holds a tank on a stair's head and one on a machine room, matched to the Web's");
    require(billboards > 0, "the fixture holds a 屋上広告 matched to the Web's");
}

void checkShapes() {
    const auto box = roofShape(block(rectangle(0, 0, 20, 12), 24), {});
    require(box && box->edges.size() == 4 && near(box->area, 240) && near(box->y, 24) && near(box->base, 0),
            "a box's roof is its four sides, its area and its height");
    // An L of a long piece cut at the leg's corner: six sides once the cut is joined.
    vector<std::array<Point, 3>> ell{{Point{0, 0}, Point{30, 0}, Point{30, 12}},
                                     {Point{0, 0}, Point{30, 12}, Point{12, 12}},
                                     {Point{0, 0}, Point{12, 12}, Point{0, 12}}};
    ell.push_back({Point{0, 12}, Point{12, 12}, Point{12, 26}});
    ell.push_back({Point{0, 12}, Point{12, 26}, Point{0, 26}});
    const auto lRoof = roofShape(block(ell, 20), {});
    const auto lSides = lRoof ? roofSides(lRoof->edges) : std::nullopt;
    require(lSides && lSides->size() == 6, "an L's roof has six sides once a wall's pieces are joined");
    // Two storeys of roof: the lower one is no roof the parts stand on.
    auto stepped = block(rectangle(0, 0, 20, 10), 30);
    for (const auto& t : rectangle(0, 10, 20, 20))
        stepped.faces.push_back(flat(t, 12));
    const auto high = roofShape(stepped, {});
    require(high && near(high->area, 200) && high->edges.size() == 4,
            "only the top of a stepped building is its roof");
    // A footprint's block (offline): no faces, its walls' ring wound either way.
    Building ring;
    const std::array<Point, 4> corners{Point{0, 0}, Point{0, 10}, Point{16, 10}, Point{16, 0}};
    for (size_t i = 0; i < 4; ++i)
        ring.walls.push_back({corners[i], corners[(i + 1) % 4]});
    ring.top = 18;
    const auto walls = roofShape(ring, {});
    require(walls && near(walls->area, 160) && walls->edges.size() == 4 && isOverRoof(walls->edges, 8, 5) &&
                roofSides(walls->edges).has_value(),
            "a block with no faces has its walls' ring for a roof");
    // Not a reference: the optional it would point into is gone at the end of the line.
    const auto sides = roofSides(walls->edges).value();
    for (const auto& s : sides)
        require(isOverRoof(walls->edges, s.ax + s.dx * s.length / 2 - s.dz * .5,
                           s.az + s.dz * s.length / 2 + s.dx * .5),
                "the roof lies on the left of each side however the walls were wound");

    // Kept on the roof: a rectangle over its edge, or nearer it than the margin, is refused.
    const Rect inside{10, 6, 1, 0, 2, 1}, over{19.5, 6, 1, 0, 2, 1};
    require(isRectOnRoof(box->edges, inside, ROOFTOP_GAP_edge) && !isRectOnRoof(box->edges, over, 0),
            "a part over the roof's edge is refused");
    const Rect close{17.5, 6, 1, 0, 2, 1};
    require(isRectOnRoof(box->edges, close, .4) && !isRectOnRoof(box->edges, close, ROOFTOP_GAP_edge),
            "a part nearer the edge than its gap is refused");
    const Rect a{0, 0, 1, 0, 1, 1}, b{2.5, 0, 1, 0, 1, 1};
    require(areApart(a, b, .5) && !areApart(a, b, .6), "two parts closer than their gap overlap");

    // The パラペット runs round every side of a box and meets itself at the corners: its length is the
    // perimeter less the corners' inset, and the 手すり stands inside it.
    const Facts flats{"共同住宅", "第1種住居地域", 8, 24};
    for (uint32_t seed = 1; seed < 40; ++seed) {
        const auto edge = edging(*box, flats, seed);
        double length = 0;
        bool railed = false;
        for (const auto& item : edge) {
            if (item.part == Part::parapet)
                length += item.sx * spec(Part::parapet).x;
            railed |= item.part == Part::rail;
        }
        const double inset = 2 * ROOFTOP_INSET_parapet;
        require(near(length, 2 * (20 - inset + 12 - inset), 1e-6),
                "the パラペット runs round the whole roof");
        if (!railed)
            continue;
        for (const auto& item : edge)
            if (item.part == Part::rail) {
                const double fromEdge = std::min({item.x, 20 - item.x, item.z, 12 - item.z});
                require(near(fromEdge, ROOFTOP_INSET_rail, 1e-6),
                        "the 手すり stands its inset in from the edge");
            }
        return;
    }
    require(false, "some seed rails the roof of flats");
}

void checkRuleBounds() {
    for (uint32_t seed = 1; seed < 200; ++seed) {
        const auto house = rule({"住宅", "第1種低層住居専用地域", 3, 40}, 300, seed);
        require(!house.parapet && house.room == Rule::Room::none, "a 戸建て carries nothing however tall");
        const auto flats = rule({"共同住宅", "商業地域", 10, 32}, 600, seed);
        require(flats.acLarge == 0 && flats.acSmall == 0,
                "a block of flats keeps its 室外機 on its balconies");
        const auto low = rule({"業務施設", "商業地域", 2, 8}, 900, seed);
        require(!low.parapet, "an office under 9 m carries nothing");
        const auto shop = rule({"商業施設", "商業地域", 2, 7}, 900, seed);
        require(shop.parapet, "a low but wide shop carries its machines");
        const auto quiet = rule({"商業施設", "第1種住居地域", 6, 30}, 900, seed);
        require(!quiet.billboard, "no 屋上広告 stands outside the commercial zones");
    }
    require(mayCarryRoofSign(30, "商業地域") && !mayCarryRoofSign(30, "第1種住居地域") &&
                !mayCarryRoofSign(5, "商業地域") && !mayCarryRoofSign(48.5, "商業地域"),
            "a 屋上広告 keeps to two thirds of the roof's height, 52 m, and 33 m in the 住居 zones");
}

// A deck's soffit over a part, or a road under it within the clearance, leaves it out; a tank on a
// hidden 塔屋 goes with it. Here a railway's viaduct over one building and none over the other.
// An elevated deck's chunk along x over (0..length, z = 0), its road at `road` (tests/DeckCuts.cpp chunkOf).
Json deckOver(float length, float road) {
    Json st = Json::array();
    for (const float x : {0.f, length}) {
        const auto geo = unproject({x, 0});
        for (int i = 0; i < rules::STATION_STRIDE; ++i)
            st.push_back(i == rules::ST_s     ? double(x)
                         : i == rules::ST_lon ? geo.lon
                         : i == rules::ST_lat ? geo.lat
                         : i == rules::ST_z   ? double(road)
                                              : 0.);
    }
    return {{"structure", "viaduct"}, {"lanes", 2},  {"laneWidth", 3.25}, {"shoulderL", 1.25},
            {"shoulderR", .75},       {"girder", 2}, {"st", st}};
}
// One office's roof of 30 × 10 m at 36 m under a deck whose road is at `road`, planned with `seed`.
City underDeck(float road, uint32_t seed) {
    City city;
    auto b = block(rectangle(5, -5, 35, 5), 36);
    b.record.storeys = 10;
    b.record.seed = seed;
    city.buildings.push_back(std::move(b));
    city.center = {20, 0};
    DeckCuts cuts;
    cuts.add(deckOver(40, road), [](Point) { return true; });
    plan(city, cuts);
    return city;
}

void checkDecks() {
    require(standsIntoDeck(40, 41.2f, 30, 39.6f) && !standsIntoDeck(40, 41.2f, 30, 39.4f) &&
                standsIntoDeck(40, 41.2f, 45.6f, 50) && !standsIntoDeck(40, 41.2f, 45.8f, 50),
            "a part reaching the soffit, or standing on the deck's clearance, is in the deck");
    // The deck's soffit 0.3 m over the roof (as DeckCuts.cpp leaves a building cut under it): nothing on
    // the roof is drawn, a tank on its 塔屋 with it.
    int tanksOnRooms = 0, parts = 0;
    for (uint32_t seed = 1; seed < 60; ++seed) {
        const auto city = underDeck(36 + .3f + 2, seed);
        for (const auto& item : city.rooftops) {
            require(item.hidden, "a part under the deck's soffit is not drawn");
            tanksOnRooms += int(item.part == Part::tank && item.y > 36.01f);
            ++parts;
        }
    }
    require(parts > 0 && tanksOnRooms > 0,
            "the roofs under the deck carried parts, tanks on 塔屋 among them");
    // A deck under the roof: within the clearance (4.5 m) of its road the parts stand in its way, past it
    // the roof spans the deck.
    const auto within = underDeck(36 - 4, 7), past = underDeck(36 - 5, 7);
    require(!within.rooftops.empty() && std::all_of(within.rooftops.begin(), within.rooftops.end(),
                                                    [](const Item& item) { return item.hidden; }),
            "a roof within 4.5 m over a deck's road carries nothing drawn");
    require(!past.rooftops.empty() && std::none_of(past.rooftops.begin(), past.rooftops.end(),
                                                   [](const Item& item) { return item.hidden; }),
            "a roof 5 m over a deck's road keeps its parts");

    // A railway's viaduct across the middle of one roof, its girder's foot 0.34 m over it: the パラペット
    // of the two sides it crosses reach into it; the other roof is left alone.
    City city;
    for (const float x : {0.f, 100.f}) {
        auto b = block(rectangle(x, 0, x + 30, 24), 36);
        b.record.storeys = 10;
        city.buildings.push_back(std::move(b));
    }
    constexpr float deck = 37.5f, line = 12;
    const RailSpan rail{{-10, line}, {40, line}, deck, deck};
    city.spans.add(0, rail.a, rail.b);
    city.rails.push_back(rail);
    city.center = {50, line};
    plan(city, DeckCuts{});
    int reaching = 0, clear = 0;
    for (const auto& item : city.rooftops) {
        if (item.building != 0) {
            clear += int(!item.hidden);
            continue;
        }
        const auto& part = spec(item.part);
        const float top = item.y + float(part.y) * item.scale.y;
        const bool reaches = top > deck - RailSpan::depth - float(ROOFTOP_DECK_GAP_under) &&
                             std::abs(item.p.z - line) < RailSpan::halfWidth - .5f;
        if (!reaches)
            continue;
        require(item.hidden, "a part under the viaduct's girder is not drawn");
        ++reaching;
    }
    require(reaching > 0 && clear > 0, "the viaduct hides parts of the roof under it and none of the other");
}

void checkModels(const Assets& assets) {
    require(shadowless("roof:acSmall") && shadowless("roof:rail") && shadowless("roof:parapet") &&
                !shadowless("roof:machine") && !shadowless("roof:billboard") && !shadowless("Parapet"),
            "the small 室外機, the 手すり and the パラペット cast no shadow, as the Web's ROOFTOP_LOD says");
    for (const auto& part : PARTS) {
        const auto& mesh = assets.models.at(modelOf(part));
        F3 lo{1e9, 1e9, 1e9}, hi = -lo;
        bool painted = true;
        for (const auto& v : mesh.vertices) {
            lo = simd_min(lo, v.p);
            hi = simd_max(hi, v.p);
            painted &= v.kind == StreetPaint;
        }
        const std::array<double, 3> size{part.x, part.y, part.z};
        for (int axis = 0; axis < 3; ++axis) {
            const bool isUp = axis == 1;
            const double low = isUp ? 0 : -size[size_t(axis)] / 2,
                         high = isUp ? size[1] : size[size_t(axis)] / 2;
            require(lo[axis] >= low - .002 && hi[axis] <= high + .002 &&
                        hi[axis] - lo[axis] > size[size_t(axis)] * .85,
                    "each rooftop model fills the size it is placed by and no more");
        }
        require(painted, "every rooftop material takes the building's shade");
    }
}

// Offline (the footprints' blocks) a City still carries its parts, and its Scene draws them as instances
// and no longer the box, lid and mast it once put on every mid-rise roof.
void checkCityScene(const Catalog& catalog, const Materials& textures) {
    const City city(catalog, {});
    require(!city.rooftops.empty(), "an offline City has parts on its roofs");
    size_t shown = 0;
    for (const auto& item : city.rooftops)
        shown += size_t(!item.hidden);
    const Scene scene(city, catalog, textures, Scene::Usage::Inspect);
    size_t drawn = 0;
    for (const auto& batch : scene.rooftops)
        drawn += batch.objects.size();
    require(drawn == shown, "the Scene draws every part the City planned and the decks left");
    const auto lid = rgb(0xc7c4bc);
    for (const auto& chunk : scene.chunks)
        for (const auto& v : chunk.mesh.vertices)
            require(!(v.kind == Roof && simd_distance(v.color, lid) < 1e-3f),
                    "no stand-in box is drawn on a roof");
}
} // namespace

void checkRooftops(const Catalog& catalog, const Assets& assets) {
    const auto data = readJson(fixture);
    checkRules(data.at("rules"));
    checkPlans(data);
    checkShapes();
    checkRuleBounds();
    checkDecks();
    checkModels(assets);
    checkCityScene(catalog, assets.textures);
}
