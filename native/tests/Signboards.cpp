#include "Signboards.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "FacadeRules.hpp"

// The 袖看板 (Signboards.cpp) against the Web edition's districtRules.ts and signboardPlan.ts: the rules, the
// fronts, the columns on a few streets with their posts, wires and paving, the signs of a column, their
// shops and hours that tests/fixtures/signboards.json holds (scripts/signboardFixture.ts writes it from the
// Web's code, tests/signboards.test.ts keeps it current) come out the same here; and the Mac edition's own
// parts: the walls turned outwards from a building's unordered ones, the decks, the shops' file, and a City's
// plan, its neighbours left out of a sign's way, the same again when built again.
using namespace tokyo;
using namespace tokyo::signboard;
namespace {
const fs::path fixture = fs::path(TOKYO_SOURCE_DIR) / "tests/fixtures/signboards.json";

bool near(double a, double b, double tolerance = 1e-3) {
    return std::abs(a - b) <= tolerance;
}
Wall wallOf(const Json& w) {
    return {{w.at(0).get<float>(), w.at(1).get<float>()}, {w.at(2).get<float>(), w.at(3).get<float>()}};
}
vector<Wall> wallsOf(const Json& list) {
    vector<Wall> out;
    for (const auto& w : list)
        out.push_back(wallOf(w));
    return out;
}
bool sameWalls(const vector<Wall>& got, const Json& want) {
    bool same = got.size() == want.size();
    for (size_t i = 0; same && i < got.size(); ++i) {
        const auto w = wallOf(want[i]);
        same = near(got[i].a.x, w.a.x) && near(got[i].a.z, w.a.z) && near(got[i].b.x, w.b.x) &&
               near(got[i].b.z, w.b.z);
    }
    return same;
}

// The fixture's streets as polylines, nearest point by nearest point (RoadGraph.nearestOn), its paving as
// rectangles; the decks a flag.
class Stand final : public Surroundings {
    struct Line {
        vector<Point> points;
        float width = 0;
        bool front = false;
    };
    vector<Line> lines;
    struct Rect {
        float x0, x1, z0, z1;
    };
    vector<Rect> paving;

  public:
    bool deck = false;
    Stand(const Json& scene, vector<Obstacle> obstacles, vector<WireLine> wires)
        : Surroundings(std::move(obstacles), std::move(wires)) {
        for (const auto& s : scene.at("streets")) {
            if (!s.at("carriageway").get<bool>())
                continue;
            Line line{{}, s.at("width").get<float>(), s.at("front").get<bool>()};
            for (const auto& p : s.at("points"))
                line.points.push_back({p.at(0).get<float>(), p.at(1).get<float>()});
            lines.push_back(std::move(line));
        }
        for (const auto& r : scene.at("paving"))
            paving.push_back({r.at("x0"), r.at("x1"), r.at("z0"), r.at("z1")});
    }
    vector<Street> streets(Point p, float margin, StreetUse use) const override {
        vector<Street> out;
        for (const auto& line : lines) {
            const bool isAsked = use == StreetUse::carriageway || line.front;
            if (!isAsked)
                continue;
            double best = 1e30;
            Point at;
            for (size_t i = 1; i < line.points.size(); ++i) {
                const Point q = nearest(p, line.points[i - 1], line.points[i]);
                const double d = distanceToSegment(p, line.points[i - 1], line.points[i]);
                if (d < best) {
                    best = d;
                    at = q;
                }
            }
            if (best < line.width / 2. + margin)
                out.push_back({at, float(best), line.width});
        }
        return out;
    }
    bool isPaving(Point p) const override {
        return std::any_of(paving.begin(), paving.end(), [&](const Rect& r) {
            return p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1;
        });
    }
    bool isUnderDeck(Point) const override { return deck; }
};
Stand standOf(const Json& scene) {
    vector<Obstacle> obstacles;
    for (const auto& o : scene.at("obstacles"))
        obstacles.push_back({{o.at("x"), o.at("z")}, o.at("clear")});
    vector<WireLine> wires;
    for (const auto& w : scene.at("wires"))
        wires.push_back({{w.at("ax"), w.at("az")}, {w.at("bx"), w.at("bz")}});
    return Stand(scene, std::move(obstacles), std::move(wires));
}

// 1. The rule: the same columns and signs as the Web's signboardRule for the same facts and draws.
void checkRules(const Json& cases) {
    int compared = 0, carried = 0;
    for (const auto& row : cases) {
        const string usage = row.at("usage"), zone = row.at("zone");
        const Facts facts{usage, zone, row.at("shopFront").get<bool>(), row.at("storeyM").get<double>(),
                          row.at("tallM").get<double>()};
        const auto seed = row.at("seed").get<uint32_t>();
        const auto got = rule(facts, district::draw(seed, SIGNBOARD_DRAWS_carried),
                              district::draw(seed, SIGNBOARD_DRAWS_second));
        const auto& want = row.at("rule");
        if (want.at("columns") != got.columns || want.at("panels") != got.panels)
            throw std::runtime_error("the 袖看板 rule differs from the Web's for " + row.dump());
        ++compared;
        carried += int(got.columns > 0);
    }
    require(compared >= 300 && carried >= 40,
            "the fixture holds the Web's rule for 300 buildings, 40 with signs");
}
// 3. A front cut into pieces is one wall, a bend past 5° cuts it, and the order the walls come in does not
// matter.
void checkFronts(const Json& sets) {
    for (const auto& [name, set] : sets.items())
        require(sameWalls(wholeWalls(wallsOf(set.at("walls"))), set.at("fronts")),
                ("the whole walls of " + name + " are the Web's").c_str());
}
// 4–6. The columns on the fixture's streets: the walls that face a street, the wider first, the 歩道's back,
// the alley last, the corner's inset, the posts, signals and wires they move off, and the reason they stop.
void checkPlans(const Json& scenes) {
    std::set<string> reasons;
    int columns = 0;
    for (const auto& scene : scenes) {
        const auto around = standOf(scene);
        for (const auto& b : scene.at("buildings")) {
            const auto seed = b.at("seed").get<uint32_t>();
            const auto got = planColumns(seed, b.at("columns").get<int>(), wallsOf(b.at("walls")), around);
            const auto& want = b.at("planned");
            const string skip = b.at("skip").is_null() ? "none" : b.at("skip").get<string>();
            bool same = got.columns.size() == want.size() && skip == name(got.skip);
            for (size_t i = 0; same && i < got.columns.size(); ++i) {
                const auto& c = got.columns[i];
                const auto& w = want[i];
                same = near(c.p.x, w.at(0).get<double>()) && near(c.p.z, w.at(1).get<double>()) &&
                       near(c.out.x, w.at(2).get<double>()) && near(c.out.z, w.at(3).get<double>()) &&
                       near(c.width, w.at(4).get<double>(), 1e-4);
            }
            if (!same)
                throw std::runtime_error("the columns differ from the Web's at " +
                                         scene.at("name").get<string>() + " for building " +
                                         std::to_string(seed) + ": " + name(got.skip));
            reasons.insert(skip);
            columns += int(got.columns.size());
            // What the plan promises, asked again: 0.5–1.1 m wide, out no more than 1.5 m from the wall.
            for (const auto& c : got.columns)
                require(c.width >= SIGNBOARD_SIZE_minWidth - 1e-6 && c.width <= 1.1 &&
                            c.width + SIGNBOARD_SIZE_wallGap <= PROJECTION_FROM_BUILDING + 1e-5,
                        "a sign is 0.5–1.1 m wide and reaches no more than 1.5 m from its wall");
        }
    }
    for (const char* why : {"none", "no-street", "narrow", "carriageway", "furniture", "wires"})
        require(reasons.contains(why), "the fixture's plans meet every reason but the decks'");
    require(columns >= 15, "the fixture's plans hang 15 columns and more");
    // A ground street marked a bridge or a tunnel: no wall faces it, but a sign keeps out of its carriageway.
    int marked = 0;
    for (const auto& scene : scenes) {
        bool hasMarked = false;
        for (const auto& s : scene.at("streets"))
            hasMarked = hasMarked || (s.at("carriageway").get<bool>() && !s.at("front").get<bool>());
        bool keptOut = false;
        for (const auto& b : scene.at("buildings"))
            keptOut = keptOut || b.at("skip") == "carriageway";
        marked += int(hasMarked && keptOut);
    }
    require(marked >= 2, "a side street marked a bridge or a tunnel keeps a sign out of its carriageway");
}
// 7–9. The signs of a column, their shops and hours: the Web's panelsOf, faceOf and hoursShift.
void checkPanels(const Json& cases, std::span<const int> kinds) {
    int signs = 0;
    for (const auto& row : cases) {
        const auto seed = row.at("seed").get<uint32_t>();
        const string zone = row.at("zone");
        const auto found = std::find(std::begin(district::zones), std::end(district::zones), zone);
        require(found != std::end(district::zones), "the fixture's zones are the façade's");
        const int z = int(found - std::begin(district::zones));
        const int column = row.at("column");
        const auto got = panelsOf(seed, row.at("panels"), row.at("storeyM"), row.at("tallM"), z, column,
                                  row.at("base"), row.at("ground"));
        const auto& want = row.at("signs");
        bool same = got.size() == want.size();
        std::set<int> faces;
        for (size_t i = 0; same && i < got.size(); ++i) {
            const auto& w = want[i];
            const int face = faceOf(seed, z, column, got[i].storey, kinds);
            same = got[i].storey == w.at("storey") && near(got[i].bottom, w.at("bottom")) &&
                   near(got[i].top, w.at("top")) && face == w.at("face") &&
                   near(hoursShift(seed, column, got[i].storey), w.at("shift"), 1e-6);
            same = same && faces.insert(face).second;
            // 7. 4.5 m over the ground under the tip, under the wall's top and the 条例's height, 1.2 m tall.
            same = same && got[i].bottom >= row.at("ground").get<double>() + LOWEST_EDGE_shared - 1e-9 &&
                   got[i].top <= row.at("base").get<double>() + row.at("tallM").get<double>() + 1e-9 &&
                   got[i].top <= row.at("ground").get<double>() + HIGHEST_EDGE_other + 1e-9 &&
                   got[i].top - got[i].bottom >= SIGNBOARD_SIZE_minHeight - 1e-9;
        }
        if (!same)
            throw std::runtime_error("the signs differ from the Web's for " + row.dump());
        require(got.size() <= size_t(SIGNBOARD_MAX_PANELS_tenants), "no column holds more than 7 signs");
        signs += int(got.size());
    }
    require(signs >= 100, "the fixture's columns hold 100 signs and more");
    // 8. No bar outside the commercial zones (and the unknown one).
    const auto bar = district::shopKind(BAR_KIND);
    require(bar.has_value(), "SHOP_KINDS has the bars' kind");
    const auto quiet = std::find(std::begin(district::zones), std::end(district::zones), "第1種住居地域");
    for (uint32_t seed = 1; seed < 400; ++seed)
        for (int storey = 1; storey < 8; ++storey)
            require(kinds[size_t(faceOf(seed, int(quiet - std::begin(district::zones)), 0, storey, kinds))] !=
                        int(*bar),
                    "no bar's sign outside the commercial zones");
}
// 9. Whether a shop is open: the Web's isShopOpen for the same kind, hour, day and shift, and what that
// means at 21:15 and 03:00 on a weekday and at 13:00 on a day off.
void checkHours(const Json& cases) {
    for (const auto& row : cases) {
        const bool open = district::isShopOpen(row.at("kind").get<size_t>(), row.at("hour").get<double>(),
                                               row.at("dayOff").get<bool>(), row.at("shift").get<double>());
        if (open != row.at("open").get<bool>())
            throw std::runtime_error("whether a shop is open differs from the Web's for " + row.dump());
    }
    require(cases.size() >= 12, "the fixture holds 12 hours and more");
    const auto kindOf = [](std::string_view name) { return *district::shopKind(name); };
    for (const double shift : {-.5, -.2, 0., .3, .49}) {
        for (const char* open : {"convenience", "food", "bar"})
            require(district::isShopOpen(kindOf(open), 21.25, false, shift),
                    "a 居酒屋, a bar and a コンビニ are open at 21:15");
        for (const char* closed : {"retail", "service"})
            require(!district::isShopOpen(kindOf(closed), 21.25, false, shift),
                    "a shop closing at 18–20 is shut at 21:15");
        for (size_t k = 0; k < std::size(district::shopKinds); ++k) {
            const bool allDay = district::shopKinds[k].closes - district::shopKinds[k].opens >= 24;
            require(district::isShopOpen(k, 3, false, shift) == allDay,
                    "at 03:00 only the 24-hour shops are open");
        }
        require(!district::isShopOpen(kindOf("service"), 13, true, shift),
                "the service shops shut on a day off");
        require(district::isShopOpen(kindOf("service"), 13, false, shift), "and open on a weekday");
    }
}
// 11. SHOP_KINDS read in the Web's order, every face's kind among them.
void checkShops(const Catalog& catalog, const Json& data) {
    const auto& names = data.at("shopKinds");
    require(names.size() == std::size(district::shopKinds), "the six SHOP_KINDS are read");
    for (size_t i = 0; i < names.size(); ++i)
        require(names[i] == district::shopKinds[i].name, "SHOP_KINDS are read in the Web's order");
    const auto& shops = catalog.signShops;
    require(shops.kinds.size() == 48 && shops.columns * shops.rows == 48 && shops.faceWidth > 0,
            "the 48 faces of shops.json are read with their sheet");
    require(data.at("faces") == shops.kinds, "each face's kind is the Web's (kindsOf)");
    require(readShops(fs::path(TOKYO_SOURCE_DIR) / "missing.json").kinds.empty(),
            "a missing shops.json hangs none");
}

Building block(float x0, float z0, float x1, float z1, float top) {
    Building b;
    b.box.add({x0, z0});
    b.box.add({x1, z1});
    b.top = top;
    const Ring ring{{x0, z0}, {x1, z0}, {x1, z1}, {x0, z1}};
    for (size_t i = 0; i < ring.size(); ++i)
        b.walls.push_back({ring[i], ring[(i + 1) % ring.size()]});
    return b;
}
// The walls turned outwards whatever way round Tiles.cpp kept them; none when they do not close.
void checkOutward() {
    auto b = block(0, 0, 10, 6, 12);
    std::swap(b.walls[1].first, b.walls[1].second);
    std::swap(b.walls[3].first, b.walls[3].second);
    const auto walls = outwardWalls(b);
    require(walls && walls->size() == 4, "a box's four walls are read");
    for (const auto& w : *walls) {
        const Point along = w.b - w.a, out = unit(Point{-along.z, along.x});
        require(!b.covers((w.a + w.b) * .5f + out * .3f) && b.covers((w.a + w.b) * .5f - out * .3f),
                "each wall's (b − a) turned (−dz, dx) points out of the building");
    }
    auto open = b;
    open.walls.pop_back();
    require(!outwardWalls(open), "a building whose walls do not close carries none (signWalls isClosed)");
}
// The decks: a building cut down under one carries none, and a sign whose tip a deck covers is not hung.
void checkDecks(const Json& scenes) {
    const auto& scene = scenes.at(0);
    auto around = standOf(scene);
    const auto& b = scene.at("buildings").at(0);
    const auto walls = wallsOf(b.at("walls"));
    const auto seed = b.at("seed").get<uint32_t>();
    require(planColumns(seed, 1, walls, around, true).skip == Skip::deck,
            "a building cut under a deck carries none");
    around.deck = true;
    const auto under = planColumns(seed, 1, walls, around);
    require(under.columns.empty() && under.skip == Skip::deck, "no sign hangs under a deck");
}
// The City's two readings of a road: a ground street marked a bridge or a tunnel, an underpass's cut and a
// street under the ground keep a sign out of their carriageway, though no wall faces them; the expressway's
// decks and a raised street (GSI's level over 0) are neither, as the Web's isOnGround leaves them out.
void checkStreetUses() {
    const auto road = [](auto set) {
        Road r;
        r.a = {0, 0};
        r.b = {10, 0};
        r.width = 8;
        set(r);
        return r;
    };
    const Road plain = road([](Road&) {});
    require(isFrontStreet(plain) && isCarriageway(plain), "a plain street is faced and kept out of");
    const std::array marked{road([](Road& r) { r.bridge = true; }), road([](Road& r) { r.tunnel = true; }),
                            road([](Road& r) { r.tunnel = r.underground = r.underpass = true; }),
                            road([](Road& r) { r.underpass = true; })};
    for (const auto& r : marked)
        require(
            isCarriageway(r) && !isFrontStreet(r),
            "a ground street marked a bridge or a tunnel, or cut under the ground, is a carriageway no wall "
            "faces");
    const std::array off{road([](Road& r) { r.deck = true; }), road([](Road& r) {
                             r.elevation = 1;
                             r.bridge = true;
                         })};
    for (const auto& r : off)
        require(!isCarriageway(r) && !isFrontStreet(r), "the expressway and a raised street are neither");
}
// 10 and the Mac's own guard: a City's plan, the same when made again, every sign lit by the City's hour,
// and a neighbour standing where a sign reaches leaves its column out.
void checkCity(const Catalog& catalog) {
    auto city = straightRoad();
    const auto shop = std::find_if(std::begin(district::usages), std::end(district::usages),
                                   [](const auto& r) { return r.label == "商業施設"; });
    const auto commercial = std::find(std::begin(district::zones), std::end(district::zones), "商業地域");
    require(shop != std::end(district::usages) && commercial != std::end(district::zones),
            "the façade's rules know 商業施設 and 商業地域");
    // A block 1 m behind the 12 m street's east edge, the first seed whose draws give it two columns.
    auto b = block(7, -12, 22, 12, 24);
    b.record.usage = &*shop;
    b.record.zoneIndex = uint8_t(commercial - std::begin(district::zones));
    b.record.zone = district::Zone::commercial;
    for (uint32_t seed = 1; seed < 100000; ++seed) {
        b.record.seed = seed;
        if (rule(b).columns == 2)
            break;
    }
    require(rule(b).columns == 2, "a seed gives the block two columns");
    city.buildingGrid.add(0, b.box.lo, b.box.hi);
    city.buildings.push_back(b);
    plan(city, catalog.signShops);
    require(city.signSites.size() == 1 && city.signSites[0].columns >= 1 && !city.signboards.empty(),
            "a City hangs the block's signs over its street");
    const double hour = city.graph.rulesAt.minutes / 60.;
    for (const auto& panel : city.signboards) {
        const float ground = city.surfaceHeight(panel.tip());
        require(panel.bottom >= ground + LOWEST_EDGE_shared - 1e-3 && panel.top <= b.top + 1e-3,
                "a City's signs hang 4.5 m over the ground and under the roof");
        require(panel.out.x < -.99f && panel.tip().x > 5 - 1e-3f,
                "they stand out over the street, 1 m over its edge at most");
        const auto kind = size_t(catalog.signShops.kinds[size_t(panel.face)]);
        require(panel.lit == district::isShopOpen(kind, hour, city.dayOff,
                                                  hoursShift(panel.seed, panel.column, panel.storey)),
                "each sign is lit as its shop is open at the City's hour");
    }
    const auto first = city.signboards;
    plan(city, catalog.signShops);
    bool same = first.size() == city.signboards.size();
    for (size_t i = 0; same && i < first.size(); ++i)
        same = first[i].p == city.signboards[i].p && first[i].face == city.signboards[i].face &&
               first[i].bottom == city.signboards[i].bottom && first[i].lit == city.signboards[i].lit;
    require(same, "the same City hangs the same signs again");
    // The City's wires (wiresOf): a guide sign's pole to its board's far edge across the first sign leaves
    // its column out for the wires.
    const auto& front = first.front();
    const Point middle = (front.p + front.tip()) * .5f;
    GuideBoard board{};
    board.travel = {1, 0};
    board.pole = middle - Point{0, 2};
    const Point far = board.center() - left(board.travel) * (GuideBoard::width * .5f);
    require(signboard::segmentsApart(board.pole, far, front.p, front.tip()) == 0,
            "the guide sign's line crosses the first sign");
    city.street.guides.push_back(board);
    plan(city, catalog.signShops);
    const bool isWiredOut = std::none_of(city.signboards.begin(), city.signboards.end(),
                                         [&](const Panel& p) { return p.p == front.p; });
    require(isWiredOut && city.signSites.front().skip == Skip::wires,
            "a guide sign's board across a sign leaves its column out for the wires");
    city.street.guides.pop_back();
    // A raised street over the first sign's tip, higher than its lowest edge (streetDecks): the column goes.
    {
        Road raised;
        raised.a = front.tip() - Point{10, 0};
        raised.b = front.tip() + Point{10, 0};
        raised.width = 6;
        raised.elevation = 1;
        raised.bridge = true;
        raised.y0 = raised.y1 = city.terrainHeight(front.tip()) + 8;
        auto decked = straightRoad();
        decked.buildingGrid.add(0, b.box.lo, b.box.hi);
        decked.buildings.push_back(b);
        decked.streetDecks.add(int(decked.graph.roads.size()), raised.a, raised.b);
        decked.graph.roads.push_back(raised);
        plan(decked, catalog.signShops);
        const bool isDeckedOut = std::none_of(decked.signboards.begin(), decked.signboards.end(),
                                              [&](const Panel& p) { return p.p == front.p; });
        require(isDeckedOut && decked.signSites.front().skip == Skip::deck,
                "no sign hangs under a raised street higher than its lowest edge");
    }
    // A neighbour over the first column's tip: that column is left out.
    const Point tip = first.front().tip();
    auto neighbour = block(tip.x - .5f, tip.z - .5f, tip.x + .2f, tip.z + .5f, 30);
    city.buildingGrid.add(1, neighbour.box.lo, neighbour.box.hi);
    city.buildings.push_back(neighbour);
    plan(city, catalog.signShops);
    require(city.signSites.front().hidden == 1, "a neighbour where a sign reaches leaves its column out");
    // A building without a gml:id of its own carries none.
    city.buildings.front().record.seed = 0;
    plan(city, catalog.signShops);
    require(city.signSites.empty() && city.signboards.empty(),
            "a building without its own seed carries no sign");
}
} // namespace

void checkSignboards(const Catalog& catalog) {
    const auto data = readJson(fixture);
    checkRules(data.at("rules"));
    checkFronts(data.at("fronts"));
    checkPlans(data.at("plans"));
    checkPanels(data.at("panels"), data.at("faces").get<vector<int>>());
    checkHours(data.at("hours"));
    checkShops(catalog, data);
    checkOutward();
    checkStreetUses();
    checkDecks(data.at("plans"));
    checkCity(catalog);
}
