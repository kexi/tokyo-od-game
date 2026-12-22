#include "ChainSpots.hpp"
#include "Checks.hpp"
#include "City.hpp"
#include "Geometry.hpp"
#include <fstream>

// The made-up chains' fronts (ChainSpots.cpp) against the Web edition's tests/chainSpots.test.ts: the
// same stand-in world (a street along x, buildings as boxes, the ground at 10 m) gives the same plan,
// and the Mac edition's own parts: the chains' pages of the image array, the faces' cells, a City's
// walls round the solid parts and the store fronts the kerbside keeps off.
using namespace tokyo;
namespace {
struct Block {
    float x0, x1, z0, z1, top;
};
// A street along x (centreline z = 0, 幅員 2·half), buildings as boxes, flat ground at 10 (the Web's
// world()); its wall ray marches 2 cm steps as the Web's does.
class World : public chain::Probe {
  public:
    float half;
    vector<Block> blocks;
    vector<Point> posts;
    World(float h, vector<Block> b, vector<Point> p = {})
        : half(h), blocks(std::move(b)), posts(std::move(p)) {}
    const Block* inBlock(Point p) const {
        for (const auto& b : blocks)
            if (p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1)
                return &b;
        return nullptr;
    }
    std::optional<chain::Near> street(Point p, float reach) const override {
        const float dist = std::abs(p.z);
        if (dist > reach)
            return std::nullopt;
        return chain::Near{{p.x, 0}, {1, 0}, {0, p.z >= 0 ? 1.f : -1.f}, half, dist};
    }
    bool isRoad(Point p) const override { return std::abs(p.z) < half; }
    std::optional<float> groundAt(Point) const override { return 10.f; }
    bool isCrowded(Point p) const override {
        return std::any_of(posts.begin(), posts.end(), [&](Point q) { return distance(p, q) < 1.6f; });
    }
    std::optional<chain::WallHit> wall(Point from, float y, Point dir, float reach) const override {
        for (int k = 0; k * .02f <= reach; ++k) {
            const float d = k * .02f;
            const auto* b = inBlock(from + dir * d);
            if (!b || y >= 10 + b->top)
                continue;
            const bool alongZ = std::abs(dir.z) >= std::abs(dir.x);
            const auto sign = [](float v) { return v > 0 ? 1.f : v < 0 ? -1.f : 0.f; };
            return alongZ ? chain::WallHit{d, {0, -sign(dir.z)}} : chain::WallHit{d, {-sign(dir.x), 0}};
        }
        return std::nullopt;
    }
    bool roofOver(Point p, float above) const override {
        const auto* b = inBlock(p);
        return b && 10 + b->top > above;
    }
};
// Like the Web's tests, the chains by their roles in chains.json.
chain::Brand brand(const chain::Chains& chains, const string& id) {
    const int i = chains.find(id);
    require(i >= 0, "chains.json holds every made-up chain the checks name");
    return chains.brands[size_t(i)];
}
const chain::Part* withFace(const chain::Plan& plan, chain::Cell cell) {
    for (const auto& part : plan.parts)
        if (part.face == cell)
            return &part;
    return nullptr;
}
bool near(float a, float b, float tolerance = 1e-3f) {
    return std::abs(a - b) <= tolerance;
}
Ring rectangle(float x0, float z0, float x1, float z1) {
    return {{x0, z0}, {x1, z0}, {x1, z1}, {x0, z1}};
}

void checkPlans(const chain::Chains& chains) {
    using chain::Built, chain::Cell, chain::Skip;
    const auto green = brand(chains, "conv_green"), blue = brand(chains, "conv_blue"),
               stripe = brand(chains, "conv_stripe"), park = brand(chains, "park_yellow"),
               red = brand(chains, "fuel_red"), fuelBlue = brand(chains, "fuel_blue");
    {
        // Street 8 m wide; a 20 m shop front 2 m back from the kerb (z = 6), 8 m tall.
        const World world(4, {{-10, 10, 6, 20, 8}});
        const auto plan = chain::planSpot(green, {1, 12}, {}, world);
        require(plan.built == Built::front && plan.parts.size() == 3,
                "a store with 10 m of flat wall facing its street gets a front of three parts");
        const auto& band = plan.parts[0];
        const auto& glass = plan.parts[1];
        require(band.face == Cell::band && band.w == 10 && near(band.y, 10 + 2.75f) && near(band.h, .85f) &&
                    near(band.d, .32f),
                "the band is 10 m wide, 2.75 m over the ground, 0.85 m tall and 0.32 m deep");
        require(near(band.front.z, -1) && near(band.p.z + band.d / 2, 6, .05f) && near(band.p.x, 1, .05f),
                "the band hangs on the wall facing the street, its back against it, in front of the point");
        require(glass.face == Cell::strip && glass.y + glass.h < band.y, "the glass front is under the band");
    }
    {
        const auto widthOn = [&](float half) {
            const World world(4, {{-half, half, 6, 20, 8}});
            const auto plan = chain::planSpot(blue, {0, 12}, {}, world);
            return plan.built == Built::front ? plan.parts[0].w : 0.f;
        };
        require(widthOn(3.5f) == 6.5f && widthOn(2.8f) == 5,
                "a front narrows to the widest of 10, 8, 6.5, 5 and 4 m its wall holds");
        // A one-storey hut too low for the band, then nothing at all: a pole just inside the kerb.
        for (const auto& world : {World(4, {{-10, 10, 6, 20, 3}}), World(4, {})}) {
            const auto plan = chain::planSpot(stripe, {0, 12}, {}, world);
            require(plan.built == Built::pole && plan.parts.size() == 3,
                    "a store with no wall tall enough stands a pole sign of three parts");
            const auto& pole = plan.parts[0];
            require(pole.p.z > 4 && pole.p.z < 5 && pole.solid && std::abs(plan.parts[1].front.x) > .999f,
                    "its pole stands just inside the kerb, cars hit it, and its faces look along the street");
            require(near(pole.h, 5.5f - .9f) && near(plan.parts[1].y, 10 + 3.7f) && plan.parts[1].w == 1.8f &&
                        near(plan.parts[2].y, 10 + 2.42f) && !plan.parts[1].solid && !plan.parts[2].solid,
                    "the store's pole is 4.6 m, its 1.8 m face from 3.7 m up and its panel from 2.42 m");
        }
    }
    {
        // A wall on the kerb line that is too low for a band (a garage), and the point behind it.
        const World world(4, {{-10, 10, 4.1f, 20, 2.5f}});
        const auto plan = chain::planSpot(stripe, {0, 12}, {}, world);
        require(plan.built == Built::none && plan.skip == Skip::noRoom,
                "no pole sign where a building stands flush with the kerb");
    }
    {
        // A 12 × 10 m lot whose near edge is 1 m past the kerb, its point in its middle (x 0, z 9).
        const World world(3, {});
        const auto plan = chain::planSpot(park, {0, 9}, rectangle(-6, 4, 6, 14), world);
        require(plan.built == Built::pole && plan.parts.size() == 4 && plan.parts[0].p.z > 4 &&
                    plan.parts[0].p.z < 5,
                "a car park's sign and pay machine stand at the lot's edge nearest the street");
        const auto solids =
            std::count_if(plan.parts.begin(), plan.parts.end(), [](const auto& p) { return p.solid; });
        require(solids == 2 && plan.parts[0].solid && plan.parts[3].solid,
                "of a car park's sign only the pole and the pay machine are hit");
    }
    {
        // A 30 × 24 m station, its near edge at the kerb.
        const World world(5, {});
        const auto plan = chain::planSpot(red, {0, 17}, rectangle(-15, 5, 15, 29), world);
        require(plan.built == Built::canopy, "a station with room for it gets a canopy");
        const auto& roof = plan.parts[0];
        require(roof.w == 22 && roof.d == 14 && near(roof.y, 10 + 4.9f) && roof.underGlow > 0,
                "the canopy is the largest 22 × 14 m, its under side 4.9 m up and lit at night");
        require(roof.p.z - roof.d / 2 >= 5 + 2.5f - 1e-3f,
                "a forecourt of 2.5 m lies between the kerb and it");
        const auto solids =
            std::count_if(plan.parts.begin(), plan.parts.end(), [](const auto& p) { return p.solid; });
        require(solids >= 4 + 2 + 2 + 1,
                "a long canopy has four pillars, two islands, two pumps and its sign");
        const auto* sign = withFace(plan, Cell::panel);
        require(sign && sign->p.z > 5 && sign->p.z < 6.5f, "its price sign stands at the kerb");
    }
    {
        // Without an outline: the default 14 × 9 m, a pillar each side and one island under 12 m and 8 m.
        const World world(5, {});
        const auto plan = chain::planSpot(red, {0, 17}, {}, world);
        require(plan.built == Built::canopy && plan.parts[0].w == 14 && plan.parts[0].d == 9,
                "a station without an outline gets the default 14 × 9 m canopy");
        const auto pillars = std::count_if(plan.parts.begin(), plan.parts.end(),
                                           [](const auto& p) { return p.solid && near(p.w, .45f); });
        require(pillars == 4, "a canopy 12 m long and 8 m deep or more stands on four pillars");
        const auto small = chain::canopyParts(red, {{0, 20}, {1, 0}, 10, 7}, 10);
        const auto smallPillars = std::count_if(small.begin(), small.end(),
                                                [](const auto& p) { return p.solid && near(p.w, .45f); });
        const auto islands =
            std::count_if(small.begin(), small.end(), [](const auto& p) { return p.solid && near(p.w, 1); });
        require(smallPillars == 1 && islands == 1, "a smaller canopy stands on one pillar over one island");
    }
    {
        // A tall block over the default canopy's far corner alone: once 0.7 times as large, round the same
        // middle, it clears it.
        const World corner(5, {{6, 7.5f, 20, 22, 10}});
        const auto plan = chain::planSpot(red, {0, 17}, {}, corner);
        require(plan.built == Built::canopy && near(plan.parts[0].w, 14 * .7f) &&
                    near(plan.parts[0].d, 9 * .7f) && near(plan.parts[0].p.z, 17),
                "a canopy that meets a roof is tried once 0.7 times as large round the same middle");
        // An office block from just behind the kerb over the whole lot: no canopy, no band, no sign.
        const World block(5, {{-30, 30, 5.5f, 40, 30}});
        const auto covered = chain::planSpot(red, {0, 17}, {}, block);
        require(covered.built == Built::none && covered.skip == Skip::covered,
                "a station under an office block flush with the kerb is covered");
    }
    {
        // A 6.5 m block from 3 m behind the kerb, 16 m along the street.
        const World world(5, {{-8, 8, 8, 30, 6.5f}});
        const auto plan = chain::planSpot(fuelBlue, {0, 15}, {}, world);
        require(plan.built == Built::front, "a station in a low building PLATEAU has gets its band on it");
        const auto* band = withFace(plan, Cell::band);
        const float top = band->y + band->h;
        require(top <= 10 + 6.5f && top > 10 + 6.5f - .45f && near(band->front.z, -1) &&
                    near(band->p.z + band->d / 2, 8, .05f) && band->w / 2 <= 8,
                "the station's band runs along the top of the wall facing the street, within its ends");
        const auto* sign = withFace(plan, Cell::panel);
        require(sign && std::abs(sign->p.x) > band->w / 2, "the price sign stands past the band's end");
    }
    for (const float top : {30.f, 3.5f}) {
        const World world(5, {{-20, 20, 8, 30, top}});
        const auto plan = chain::planSpot(fuelBlue, {0, 15}, {}, world);
        require(!withFace(plan, Cell::band), "no band on an office block or a block too low to be a canopy");
    }
    {
        // A building right at the kerb (the kerb check starts inside it).
        const World flush(4, {{-20, 20, 3.5f, 30, 8}});
        require(!withFace(chain::planSpot(blue, {0, 12}, {}, flush), Cell::pole),
                "no pole sign inside a building");
        // A station's building 0.6 m behind where its price sign would go: the 2.2 m face would reach into
        // it.
        const World close(5, {{-30, 30, 6.4f, 30, 8}});
        const auto plan = chain::planSpot(red, {0, 15}, {}, close);
        require(plan.built == Built::front && !withFace(plan, Cell::panel),
                "no pole sign with its face in a wall");
    }
    {
        // The street ends at x = 0 (taken as straight, it would run on); the place is level with x = 20.
        class Ended : public World {
          public:
            using World::World;
            bool isRoad(Point p) const override { return p.x < 0 && World::isRoad(p); }
        };
        const Ended ended(4, {});
        require(chain::planSpot(blue, {20, 12}, {}, ended).built == Built::none,
                "no pole sign where the street seen from afar is not there");
    }
    {
        const chain::Near s{{0, 0}, {1, 0}, {0, 1}, 4, 15};
        const auto r = chain::canopyRect({0, 15}, {}, s);
        require(r && r->length == 14 && r->depth == 9, "a default canopy fits round the point");
        require(!chain::canopyRect({0, 9}, rectangle(-4, 6, 4, 12), s), "none fits a lot too small");
    }
    {
        // A 4 m wide two-storey house reaching into the middle of the canopy's back half.
        const World world(5, {{-2, 2, 14, 40, 7}});
        const auto plan = chain::planSpot(red, {0, 17}, rectangle(-15, 5, 15, 29), world);
        const bool clear = plan.built != Built::canopy || plan.parts[0].p.z + plan.parts[0].d / 2 < 14;
        require(clear, "a canopy is not laid into a neighbour's roof between its corners");
    }
    {
        // A wall flush with the kerb past the canopy's +x end.
        const World world(5, {{10.5f, 30, 5.2f, 30, 6}});
        const auto plan = chain::planSpot(fuelBlue, {0, 17}, rectangle(-11, 5, 11, 29), world);
        const auto* sign = withFace(plan, Cell::panel);
        require(sign && sign->p.x < 0,
                "the price sign goes past the canopy's other end when the first is taken");
    }
    {
        // A 16 m street along x (z = 0) and a 3 m lane along z at x = 20; the station between them.
        class Two : public World {
          public:
            Two() : World(8, {}) {}
            std::optional<chain::Near> street(Point p, float reach) const override {
                const float main = std::abs(p.z), lane = std::abs(p.x - 20);
                if (std::min(main, lane) > reach)
                    return std::nullopt;
                if (lane < main)
                    return chain::Near{{20, p.z}, {0, 1}, {p.x >= 20 ? 1.f : -1.f, 0}, 1.5f, lane};
                return chain::Near{{p.x, 0}, {1, 0}, {0, p.z >= 0 ? 1.f : -1.f}, 8, main};
            }
            bool isRoad(Point p) const override { return std::abs(p.z) < 8 || std::abs(p.x - 20) < 1.5f; }
            std::optional<chain::WallHit> wall(Point, float, Point, float) const override {
                return std::nullopt;
            }
        };
        const Two two;
        const auto nearest = two.street({10, 18}, 45);
        require(nearest && nearest->half == 1.5f, "the lane is the street nearest the station");
        const auto best = chain::stationStreets({10, 18}, {}, *nearest, two).front();
        require(best.half == 8 && near(best.n.z, 1), "a station faces the wide street rather than the lane");
        const auto plan = chain::planSpot(red, {10, 18}, {}, two);
        require(plan.built == Built::canopy && near(plan.parts[0].front.z, -1),
                "its canopy lies along the wide street, its face to it");
    }
    {
        // A lamp where the price sign would go past the canopy's +x end (x 11, 0.8 m in from the kerb).
        const World world(5, {}, {{11, 5.6f}});
        const auto station = chain::planSpot(red, {0, 17}, rectangle(-11, 5, 11, 29), world);
        const auto* sign = withFace(station, Cell::panel);
        require(sign && distance(sign->p, {11, 5.6f}) > 1.6f,
                "a price sign moves off a street lamp at the kerb");
        const World lamp(4, {}, {{0, 4.8f}});
        const auto store = chain::planSpot(blue, {0, 12}, {}, lamp);
        const auto* pole = withFace(store, Cell::pole);
        require(pole && near(std::abs(pole->p.x), 2.5f), "a store's kerb pole sign slides 2.5 m past a lamp");
    }
    require(green.glow < blue.glow && chain::CANOPY_UNDER_GLOW < .5f,
            "white faces and the canopy's under side are dimmed at night");
    {
        const World world(4, {});
        require(chain::planSpot(brand(chains, "fuel_plain"), {0, 200}, {}, world).skip == Skip::noStreet,
                "a place with no street near is skipped");
        // 40 m past the kerb: more than the 35 m a shop or a station may be from it.
        require(chain::planSpot(blue, {0, 44}, {}, world).skip == Skip::far &&
                    chain::planSpot(red, {0, 44}, {}, world).skip == Skip::far,
                "a store or a station farther than 35 m from its kerb is too far");
    }
    {
        // The Mac edition's guard: a solid part whose foot may not stand there takes the next spot.
        class Guarded : public World {
          public:
            using World::World;
            bool fits(const chain::Part& part) const override { return part.p.x > 1; }
        };
        const Guarded guarded(4, {});
        const auto plan = chain::planSpot(blue, {0, 12}, {}, guarded);
        require(plan.built == Built::pole && near(plan.parts[0].p.x, 2.5f),
                "a pole sign whose foot the City refuses slides to the next spot along the street");
    }
}

// The stand-in world with the Mac's foot guard refusing a strip beside the kerb (z from the 幅員's edge
// to `clearFrom`), as PLATEAU's carriageway wider than the GSI 幅員 does in a City.
class Guarded final : public World {
  public:
    float clearFrom;
    Guarded(float h, float clear, vector<Block> b = {}) : World(h, std::move(b)), clearFrom(clear) {}
    bool fits(const chain::Part& part) const override {
        const auto corners = part.corners();
        return std::all_of(corners.begin(), corners.end(),
                           [&](Point p) { return std::abs(p.z) >= clearFrom; });
    }
};
bool solidsFrom(const chain::Plan& plan, float z) {
    return std::all_of(plan.parts.begin(), plan.parts.end(), [&](const chain::Part& part) {
        const auto corners = part.corners();
        return !part.solid ||
               std::all_of(corners.begin(), corners.end(), [&](Point p) { return std::abs(p.z) >= z; });
    });
}
void checkGuard(const chain::Chains& chains) {
    using chain::Built, chain::Guard, chain::Skip;
    const auto stripe = brand(chains, "conv_stripe"), park = brand(chains, "park_yellow"),
               red = brand(chains, "fuel_red");
    {
        // A store with no wall: the Web's kerb places (z 4.8) are on the guarded strip up to z 7.
        const auto plan = chain::planSpot(stripe, {0, 12}, {}, Guarded(4, 7));
        require(plan.built == Built::pole && plan.guard == Guard::moved && solidsFrom(plan, 7) &&
                    plan.parts[0].p.z < 7.6f,
                "a pole sign the guard refuses at the Web's places stands at the first place farther off the "
                "street the guard lets it");
        const auto open = chain::planSpot(stripe, {0, 12}, {}, World(4, {}));
        require(open.built == Built::pole && open.guard == Guard::none && open.parts[0].p.z < 5,
                "with nothing guarded the Web's place stands and nothing is moved");
    }
    {
        // A garage too low for a band from z 6: the wall stops the sign before it leaves the strip.
        const auto plan = chain::planSpot(stripe, {0, 12}, {}, Guarded(4, 7, {{-10, 10, 6, 20, 2.5f}}));
        require(plan.built == Built::none && plan.skip == Skip::noRoom && plan.guard == Guard::dropped,
                "a sign the guard refuses and a wall keeps from moving off the strip is dropped as no-room");
    }
    {
        // Nothing free within reach: the strip runs 9 m past the kerb.
        const auto plan = chain::planSpot(stripe, {0, 20}, {}, Guarded(4, 13));
        require(plan.built == Built::none && plan.guard == Guard::dropped,
                "the guard moves a sign no farther than its reach off the street");
    }
    {
        // A car park's lot (x −6..6, z 4..14): the sign moves in towards the lot's middle.
        const Ring lot = rectangle(-6, 4, 6, 14);
        const auto plan = chain::planSpot(park, {0, 9}, lot, Guarded(3, 6.5f));
        bool inLot = true;
        for (const auto& part : plan.parts)
            inLot &= !part.solid || inside(part.p, lot);
        require(
            plan.built == Built::pole && plan.guard == Guard::moved && solidsFrom(plan, 6.5f) && inLot,
            "a car park's sign and pay machine the guard refuses at the lot's edge stand farther in the lot");
    }
    {
        // A station's price sign at the kerb (z 5.8) on the strip up to z 6.5; its canopy behind it.
        const auto plan = chain::planSpot(red, {0, 20}, {}, Guarded(5, 6.5f));
        const auto* face = withFace(plan, chain::Cell::pole);
        require(plan.built == Built::canopy && plan.guard == Guard::moved && face && solidsFrom(plan, 6.5f),
                "a station's price sign the guard refuses at the kerb stands farther off the street");
    }
}

void checkSites(const Catalog& catalog) {
    const auto& chains = catalog.chains;
    require(chains.brands.size() == 8 && chains.sheet.row == 256,
            "chains.json gives the eight chains and the sheet");
    for (const auto& b : chains.brands)
        require(b.glow == (b.ground == 0xffffff ? chain::WHITE_ART_glow : 1.f),
                "only a white ground is dimmed");
    const auto file = readJson(catalog.root / "data/chainspots.json");
    require(!catalog.chainSites.empty() && catalog.chainSites.size() == file.at("items").size(),
            "every row of the shipped chainspots.json is read");
    // An unknown chain's row and an odd outline are left out; the outline's north goes to −z.
    const auto dir = fs::temp_directory_path() / "chain-spots-check";
    fs::create_directories(dir);
    const auto path = dir / "chainspots.json";
    std::ofstream(path)
        << R"({"items":[["conv_green",35.68,139.7,null],["shop_x",35.68,139.7,null],)"
        << R"(["park_yellow",35.68,139.7,[0,0,200,0,200,150]],["park_yellow",35.68,139.7,[1,2,3]]]})";
    const auto sites = chain::readSites(path, chains);
    fs::remove_all(dir);
    require(sites.size() == 2, "rows of an unknown chain or an odd outline are left out");
    const auto& lot = sites[1];
    require(lot.outline.size() == 3 && near(lot.outline[1].x - lot.p.x, 20) &&
                near(lot.outline[2].z - lot.p.z, -15),
            "an outline in 10 cm east and north lies east along x and north along −z");
}

void checkPages(const Catalog& catalog, const Assets& assets) {
    const auto& chains = catalog.chains;
    const auto sheet = decodeImage(readBytes(catalog.root / "assets/chainspots/textures/chainspots.png"));
    const auto at = [](const Picture& p, int x, int y, int c) {
        return int(p.rgba[(size_t(y) * size_t(p.width) + size_t(x)) * 4 + size_t(c)]);
    };
    for (size_t row = 0; row < chains.brands.size(); ++row) {
        const int layer = assets.textures.find("chain:" + std::to_string(row));
        require(layer > 0 && uint32_t(layer) < assets.textures.firstGuide,
                "every chain has its page, before the guide signs' pages");
        const auto& page = assets.images[size_t(layer)];
        const int top = int(row) * chains.sheet.row;
        for (const auto [x, y] : {std::pair{0, 0}, {100, 60}, {511, 127}, {250, 31}})
            for (int c = 0; c < 3; ++c) {
                const int sx = chains.sheet.band.x + 2 * x, sy = top + chains.sheet.band.y + y;
                const int mean = (at(sheet, sx, sy, c) + at(sheet, sx + 1, sy, c) + 1) / 2;
                require(at(page, x, y, c) == mean,
                        "the band's page pixel is the mean of the two it squeezes");
                const int stripY = top + chains.sheet.strip.y + y;
                const int strip = (at(sheet, sx, stripY, c) + at(sheet, sx + 1, stripY, c) + 1) / 2;
                require(at(page, x, 128 + y, c) == strip, "the strip lies under the band, squeezed alike");
            }
        for (const auto [x, y] : {std::pair{0, 0}, {128, 200}, {255, 255}})
            for (int c = 0; c < 3; ++c) {
                require(at(page, x, 256 + y, c) ==
                            at(sheet, chains.sheet.pole.x + x, top + chains.sheet.pole.y + y, c),
                        "the pole face keeps its pixels under the strip, on the left");
                require(at(page, 256 + x, 256 + y, c) ==
                            at(sheet, chains.sheet.panel.x + x, top + chains.sheet.panel.y + y, c),
                        "the panel keeps its pixels beside the pole face");
            }
    }
    // The cells' UVs keep 1.5 texels in, and no two cells overlap.
    const chain::Cell cells[] = {chain::Cell::band, chain::Cell::strip, chain::Cell::pole,
                                 chain::Cell::panel};
    for (const auto a : cells) {
        const auto uv = chain::cellUv(a);
        const auto r = chain::pageRect(a);
        require(near(uv[0] * 512, float(r.x) + 1.5f) && near(uv[3] * 512, float(r.y + r.h) - 1.5f) &&
                    uv[0] < uv[2] && uv[1] < uv[3],
                "a cell's UVs lie 1.5 texels inside its rectangle");
        for (const auto b : cells) {
            if (a == b)
                continue;
            const auto o = chain::cellUv(b);
            const bool apart = uv[2] <= o[0] || o[2] <= uv[0] || uv[3] <= o[1] || o[3] <= uv[1];
            require(apart, "no two cells of a page overlap");
        }
    }
}

// A straight 12 m street along z with a block east of it, a store before the block and a car park up
// the street.
City storeCity(const Catalog& catalog, vector<chain::Site>& sites) {
    auto city = straightRoad();
    Building b;
    b.box.add({9, -10});
    b.box.add({25, 10});
    b.top = 8;
    const Ring ring = rectangle(9, -10, 25, 10);
    for (size_t i = 0; i < ring.size(); ++i)
        b.walls.push_back({ring[i], ring[(i + 1) % ring.size()]});
    city.buildingGrid.add(int(city.buildings.size()), b.box.lo, b.box.hi);
    city.buildings.push_back(std::move(b));
    sites = {{catalog.chains.find("conv_green"), {12, 0}, {}},
             {catalog.chains.find("park_yellow"), {8, 60}, {}}};
    return city;
}
void checkCity(const Catalog& catalog, const Assets& assets) {
    vector<chain::Site> sites;
    auto city = storeCity(catalog, sites);
    const auto walls = city.walls.size();
    chain::place(city, sites, catalog.chains, chain::PLAN_RADIUS);
    require(city.chainSpots.size() == 2 && city.chainSpots[0].built == chain::Built::front &&
                city.chainSpots[1].built == chain::Built::pole,
            "a City stands the store's front on its block and the car park's sign at the kerb");
    int solids = 0;
    for (const auto& spot : city.chainSpots)
        for (const auto& part : spot.parts)
            solids += int(part.solid);
    require(solids == 2 && city.walls.size() == walls + size_t(4 * solids),
            "each solid part is walled on its four sides");
    const auto& sign = city.chainSpots[1].parts[0];
    require(city.blocked(sign.p, sign.y + 1, .2f), "a car meets the pole sign's pole");
    const auto& band = city.chainSpots[0].parts[0];
    require(city.chainFront(band.p + Point{-.2f, 3}, 1) && !city.chainFront({9, 40}, 1),
            "the kerbside keeps off the store's front, and only off it");

    vector<chain::Site> again;
    auto other = storeCity(catalog, again);
    chain::place(other, again, catalog.chains, chain::PLAN_RADIUS);
    bool same = other.chainSpots.size() == city.chainSpots.size();
    for (size_t i = 0; same && i < city.chainSpots.size(); ++i) {
        const auto &a = city.chainSpots[i], &b = other.chainSpots[i];
        same = a.built == b.built && a.parts.size() == b.parts.size();
        for (size_t k = 0; same && k < a.parts.size(); ++k)
            same = a.parts[k].p == b.parts[k].p && a.parts[k].y == b.parts[k].y;
    }
    require(same, "the same City judges the same places alike");

    // The scene: the band's front face shows the band cell of the chain's page, its lettering left to
    // right seen from the street and upright.
    const Scene scene(city, catalog, assets.textures, Scene::Usage::Inspect);
    const auto page =
        uint32_t(assets.textures.find("chain:" + std::to_string(catalog.chains.find("conv_green"))));
    const Point f = unit(band.front), right{f.z, -f.x};
    int faces = 0;
    // A quad's four vertices follow one another (Mesh::quad): the first that matches begins the face.
    for (const auto& chunk : scene.chunks)
        for (size_t i = 0; i + 3 < chunk.mesh.vertices.size(); ++i) {
            const auto* v = &chunk.mesh.vertices[i];
            const bool art = v[0].kind == LitSign && v[0].texture == page &&
                             dot(Point{v[0].normal.x, v[0].normal.z}, f) > .99f;
            if (!art)
                continue;
            ++faces;
            i += 3;
            // The band, then the glass front's strip under it, face the street alike.
            const auto uv = chain::cellUv(faces == 1 ? chain::Cell::band : chain::Cell::strip);
            const auto along = [&](int k) { return dot(Point{v[k].p.x, v[k].p.z}, right); };
            require(v[0].uv.x < v[1].uv.x && along(0) < along(1),
                    "the band's u runs to the right seen from the street");
            require(v[2].p.y > v[1].p.y && v[2].uv.y < v[1].uv.y,
                    "the band's top row is the page's upper row");
            require(near(v[0].uv.x, uv[0]) && near(v[2].uv.y, uv[1]), "the band's face spans its cell");
            require(v[0].color.w > 0, "the band is lit at night");
        }
    require(faces == 2, "the scene draws the band's and the glass front's lit faces");
}
// A block as PLATEAU draws it: walls leaning 4 cm out at the top and a flat roof, and no walls' outline
// (Building::walls), as Tiles.cpp read 台東区's before it took leaning walls for walls.
Building drawnBlock(float x0, float z0, float x1, float z1, float top) {
    Building b;
    const Ring base = rectangle(x0, z0, x1, z1);
    const Ring eaves = rectangle(x0 - .04f, z0 - .04f, x1 + .04f, z1 + .04f);
    for (size_t i = 0; i < base.size(); ++i) {
        const size_t j = (i + 1) % base.size();
        b.box.add(eaves[i]);
        b.faces.push_back({{base[i], base[j], eaves[j]}, {0, 0, top}});
        b.faces.push_back({{eaves[j], eaves[i], base[i]}, {top, top, 0}});
    }
    b.faces.push_back({{eaves[0], eaves[1], eaves[2]}, {top, top, top}});
    b.faces.push_back({{eaves[0], eaves[2], eaves[3]}, {top, top, top}});
    b.top = top;
    return b;
}
void checkDrawnBuildings(const Catalog& catalog) {
    // The store's block of storeCity with no walls' outline, and a car park's lot whose kerb a block
    // fills from the street's edge (x = 6) in.
    auto city = straightRoad();
    for (auto b : {drawnBlock(9, -10, 25, 10, 8), drawnBlock(6, 50, 20, 70, 8)}) {
        city.buildingGrid.add(int(city.buildings.size()), b.box.lo, b.box.hi);
        city.buildings.push_back(std::move(b));
    }
    const vector<chain::Site> sites{{catalog.chains.find("conv_green"), {12, 0}, {}},
                                    {catalog.chains.find("park_yellow"), {8, 60}, {}}};
    chain::place(city, sites, catalog.chains, chain::PLAN_RADIUS);
    require(city.chainSpots.size() == 2 && city.chainSpots[0].built == chain::Built::front,
            "a store finds its block's front on the faces drawn, with no walls' outline to read");
    bool inside = false;
    for (const auto& part : city.chainSpots[1].parts) {
        const auto corners = part.corners();
        for (const auto p : {part.p, corners[0], corners[1], corners[2], corners[3]})
            inside |= p.x > 6 && p.x < 20 && p.z > 50 && p.z < 70 && part.y < 8;
    }
    require(!inside, "no pole sign nor pay machine stands in a block drawn with no walls' outline");
}
// A City's foot guard and a station's canopy through City and Scene: a car park's kerb on PLATEAU's
// carriageway wider than the GSI 幅員 with a crossing level with it, another's beside a river, and a
// station with room for a canopy.
void checkGuardCity(const Catalog& catalog, const Assets& assets) {
    auto city = straightRoad();
    const auto area = [&](Feature::Kind kind, Ring ring) {
        const auto box = bounds(ring);
        city.surfaces.add(int(city.polygons.size()), box.lo, box.hi);
        city.polygons.push_back({kind, {std::move(ring)}});
    };
    // The 12 m street's carriageway as PLATEAU surveys it, 3 m wider each side, and a river.
    area(Feature::Carriageway, rectangle(-9, 40, 9, 80));
    area(Feature::Water, rectangle(6.2f, -75, 30, -45));
    // A crossing level with the first car park, its stripes reaching the carriageway's surveyed edge.
    city.crossings.push_back({{-9, 60}, {9, 60}});
    const vector<chain::Site> sites{{catalog.chains.find("park_yellow"), {8, 60}, {}},
                                    {catalog.chains.find("park_yellow"), {8, -60}, {}},
                                    {catalog.chains.find("fuel_red"), {20, 160}, {}}};
    const auto walls = city.walls.size();
    chain::place(city, sites, catalog.chains, chain::PLAN_RADIUS);
    require(city.chainSpots.size() == 3, "a City judges every place within its plan");
    const auto& kerb = city.chainSpots[0];
    bool offRoadway = true;
    for (const auto& part : kerb.parts)
        for (const auto p : part.corners())
            offRoadway &= !part.solid || (p.x >= 9 && city.surfaceAt(p) != Feature::Carriageway);
    require(kerb.built == chain::Built::pole && kerb.guard == chain::Guard::moved && offRoadway,
            "a car park's sign the Web's rules put on PLATEAU's carriageway stands past its edge instead");
    bool offCrossing = true;
    for (const auto& part : kerb.parts)
        offCrossing &= !part.solid || city.crossingGap(part.p) >= rules::MOUTH_SIDE_M;
    require(offCrossing, "a sign moved past the carriageway keeps off the head of the crossing beside it");
    const auto& river = city.chainSpots[1];
    require(river.built == chain::Built::none && river.guard == chain::Guard::dropped && river.parts.empty(),
            "no car park's sign nor pay machine stands in the water");
    const auto& station = city.chainSpots[2];
    int solids = 0;
    for (const auto& spot : city.chainSpots)
        for (const auto& part : spot.parts)
            solids += int(part.solid);
    const auto pillars =
        std::count_if(station.parts.begin(), station.parts.end(),
                      [](const chain::Part& part) { return part.solid && part.h == chain::CANOPY_under; });
    const bool priced = std::any_of(station.parts.begin(), station.parts.end(),
                                    [](const chain::Part& part) { return part.face == chain::Cell::pole; });
    require(station.built == chain::Built::canopy && pillars >= 1 && priced,
            "a station with room stands its canopy on pillars with its price sign at the kerb");
    require(city.walls.size() == walls + size_t(4 * solids),
            "the canopy's pillars, islands and pumps are walled");

    // The canopy's under side lights the forecourt at night: a LitSign face looking down, untextured, as
    // bright as CANOPY_UNDER_GLOW × NIGHT_LIGHT.
    const Scene scene(city, catalog, assets.textures, Scene::Usage::Inspect);
    // Only the canopy's roof has a lit under side: a pole sign's face and panel are dark under.
    int lamps = 0;
    for (const auto& chunk : scene.chunks)
        for (size_t i = 0; i + 3 < chunk.mesh.vertices.size(); ++i) {
            const auto& v = chunk.mesh.vertices[i];
            const bool down = v.kind == LitSign && v.normal.y < -.99f;
            if (!down)
                continue;
            ++lamps;
            i += 3;
            require(v.texture == 0 && near(v.color.w, chain::CANOPY_UNDER_GLOW * chain::NIGHT_LIGHT),
                    "the canopy's under side is plain and lit CANOPY_UNDER_GLOW × NIGHT_LIGHT at night");
        }
    require(lamps == 1, "the scene draws the canopy's lit under side once");
}
} // namespace

void checkChainSpots(const Catalog& catalog, const Assets& assets) {
    checkPlans(catalog.chains);
    checkGuard(catalog.chains);
    checkSites(catalog);
    checkPages(catalog, assets);
    checkCity(catalog, assets);
    checkGuardCity(catalog, assets);
    checkDrawnBuildings(catalog);
}
