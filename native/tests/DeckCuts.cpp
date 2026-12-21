// Buildings standing into a raised deck are cut down below it (tests/buildingCut.test.ts and the
// "deck cut points" of tests/deckSurface.test.ts). x is east, z south.
#include "DeckCuts.hpp"
#include "Checks.hpp"
#include "ExpresswayRules.hpp"
#include "StreetRules.hpp"
#include "Tiles.hpp"
#include <utility>

using namespace tokyo;
namespace {
constexpr float girder = 2;
bool near(float a, float b, float reach = .02f) {
    return std::abs(a - b) < reach;
}
// A chunk along the x axis over (0..length, 0): 2 lanes, 8.5 m of carriageway.
Json chunkOf(const char* structure, float length, float y0, float y1, float ground) {
    Json st = Json::array();
    for (const float x : {0.f, length}) {
        const auto geo = unproject({x, 0});
        for (int i = 0; i < rules::STATION_STRIDE; ++i)
            st.push_back(i == rules::ST_s        ? double(x)
                         : i == rules::ST_lon    ? geo.lon
                         : i == rules::ST_lat    ? geo.lat
                         : i == rules::ST_z      ? double(x > 0 ? y1 : y0)
                         : i == rules::ST_ground ? double(ground)
                                                 : 0.);
    }
    return {{"structure", structure}, {"lanes", 2},       {"laneWidth", 3.25}, {"shoulderL", 1.25},
            {"shoulderR", .75},       {"girder", girder}, {"st", st}};
}
constexpr float outerEdge = 4.25f + rules::PARAPET_WIDTH + rules::XW_CUT_MARGIN_M;
DeckCuts cutsOf(const Json& chunk) {
    DeckCuts cuts;
    cuts.add(chunk, [](Point) { return true; });
    return cuts;
}
// A box as PLATEAU LOD1 has it: walls of one quad from `bottom` to `top`, a roof and a floor.
Building block(Point lo, Point hi, float bottom, float top) {
    Building b;
    const Ring ring{lo, {hi.x, lo.z}, hi, {lo.x, hi.z}};
    b.box = bounds(ring);
    b.bottom = bottom;
    b.top = top;
    for (size_t i = 0; i < ring.size(); ++i) {
        const auto p = ring[i], q = ring[(i + 1) % ring.size()];
        addPlateauFace(b, {{p, q, q}, {bottom, bottom, top}});
        addPlateauFace(b, {{p, q, p}, {bottom, top, top}});
    }
    for (const float y : {top, bottom}) {
        addPlateauFace(b, {{ring[0], ring[1], ring[2]}, {y, y, y}});
        addPlateauFace(b, {{ring[0], ring[2], ring[3]}, {y, y, y}});
    }
    return b;
}
float highest(const Building& b) {
    float top = -1e6f;
    for (const auto& face : b.faces)
        top = std::max({top, face.y[0], face.y[1], face.y[2]});
    return top;
}

void checkPoints() {
    const auto points = deckCutPoints(chunkOf("viaduct", 60, 12, 12, 3));
    float left = 0, right = 0, last = 0, gap = 0;
    for (const auto& cut : points) {
        require(near(cut.soffit, 12 - girder) && near(cut.road, 12), "a point has the soffit and the road");
        left = std::min(left, cut.p.z);
        right = std::max(right, cut.p.z);
        const bool isCentre = std::abs(cut.p.z) < .01f;
        if (isCentre)
            gap = std::max(gap, cut.p.x - std::exchange(last, cut.p.x));
    }
    require(near(right, outerEdge) && near(left, -outerEdge) && near(last, 60) &&
                gap <= rules::XW_CUT_STEP_M + .01f,
            "the points cover the deck out past its parapets, from end to end, a step apart or closer");

    const auto bank = deckCutPoints(chunkOf("embankment", 60, 5, 8, 4));
    require(!bank.empty() && near(bank.front().soffit, 5 - girder) && near(bank.back().soffit, 4) &&
                near(bank.back().road, 8),
            "nothing of a building stays above the ground where an embankment stands on it");
    require(deckCutPoints(chunkOf("tunnel", 60, -8, -8, 3)).empty() &&
                deckCutPoints(chunkOf("cut", 60, -3, -3, 3)).empty(),
            "the buildings over a tunnel or beside a cut stand on the ground: they are left");
}

void checkLowering() {
    // Road at 12 m, soffit at 10 m, over a street at 0 m.
    const auto deck = cutsOf(chunkOf("viaduct", 60, 12, 12, 0));
    const float under = 12 - girder - rules::XW_CUT_CLEARANCE_M;
    const auto cutTo = [](const DeckCuts& cuts, Building b, float ceiling) {
        const float height = b.top - b.bottom;
        return cuts.lower(b) && near(b.top, ceiling) && near(highest(b), ceiling) && b.bottom <= b.top &&
               b.walls.size() == 4 && near(b.surveyedHeight, height);
    };
    const auto kept = [](const DeckCuts& cuts, Building b) {
        const float top = b.top, bottom = b.bottom;
        return !cuts.lower(b) && b.top == top && b.bottom == bottom && highest(b) == top &&
               b.surveyedHeight == 0;
    };
    require(cutTo(deck, block({24, -20}, {36, 20}, 0, 30), under),
            "a building across the deck is cut to just under the soffit, walls and roof");
    require(cutTo(deck, block({24, outerEdge - .5f}, {36, 40}, 0, 30), under),
            "so is one that only clips the deck's edge");
    require(kept(deck, block({24, -20}, {36, 20}, 0, 8)), "a building standing under the viaduct is left");
    require(kept(deck, block({24, 7}, {36, 40}, 0, 60)), "a building beside the deck is left, however tall");
    require(kept(deck, block({24, -20}, {36, 20}, 12 + rules::clearance, 20)),
            "a structure over the deck with the 4.5 m clearance under it is left");
    require(cutTo(deck, block({24, -20}, {36, 20}, 15, 20), under),
            "one lower than the clearance is not: the car would hit it");
    require(kept({}, block({24, -20}, {36, 20}, 0, 30)), "no deck cuts nothing");
    require(cutTo(cutsOf(chunkOf("viaduct", 60, 9, 15, 0)), block({20, -20}, {40, 20}, 0, 30),
                  11 - girder - rules::XW_CUT_CLEARANCE_M),
            "on a grade the lowest soffit under the roof decides");

    // An L-shaped building's bounding box reaches over the deck where it has no roof.
    auto corner = block({24, 7}, {36, 40}, 0, 30);
    corner.box.add({24, -20});
    require(kept(deck, corner), "the roof itself must cover the deck, not its bounding box");

    // The footprint block of a town with no surveyed buildings, which has walls and no faces.
    auto plain = block({24, -20}, {36, 20}, 0, 30);
    plain.faces.clear();
    require(!deck.lower(plain) && plain.top == 30, "a block with no surveyed roof is left, as in the Web");

    const auto whole = block({24, -20}, {36, 20}, 0, 30);
    auto lowered = whole;
    deck.lower(lowered);
    const auto before = district::facade(whole), after = district::facade(lowered);
    require(before.style == after.style && before.storeyM == after.storeyM &&
                before.shopFront == after.shopFront,
            "a cut building keeps the outer walls of the whole one");
}

// 芝公園入口's 料金所: a 無壁舎 9.7 m high across the ramp, which stands on an embankment, in the city as
// it is built (the bundled decks, level ground at the ramp's foot).
void checkTollRoof(const Catalog& catalog) {
    const auto& spot = catalog.expressway[size_t(catalog.spotNamed("芝公園入口"))];
    constexpr float ground = 4;
    auto dem = std::make_shared<DEM>();
    dem->tile = Tile::at(spot.approach->p, 15);
    dem->samples.assign(size_t(256) * 256, ground);
    Survey survey;
    survey.terrain.push_back(dem);
    const City bare(catalog, spot.approach->p, survey);
    const auto ramp = std::ranges::find_if(bare.graph.roads, [&](const Road& r) {
        return r.chunk >= 0 && bare.decks.chunks[size_t(r.chunk)].id == "207111988:0";
    });
    require(ramp != bare.graph.roads.end() && ramp->embankment, "the ramp is read, on its embankment");
    const auto p = (ramp->a + ramp->b) * .5f;
    const Point half{6, 6};
    auto roof = block(p - half, p + half, ground, ground + 9.7f);
    roof.canopy = true;
    survey.models.push_back(std::make_shared<const vector<Building>>(vector{roof}));
    const City city(catalog, spot.approach->p, survey);
    const auto& cut = city.buildings.at(0);
    require(city.openStructures == 0 && !cut.open && cut.top < ground,
            "a roof over the ramp alone is no slab in the air: it is cut away below the ground");
    require(!city.collision(p, ramp->direction(), ramp->height(p)) && city.ceiling(p, 0) >= ramp->y0 - girder,
            "and the car drives up the ramp through where it stood");
    require(cut.bottom == cut.top && !city.blocked({p.x + half.x, p.z}, cut.top - .5f, .3f),
            "with nothing left of it to stand in the way under the ground");
}
} // namespace

void checkDeckCuts(const Catalog& catalog) {
    checkPoints();
    checkLowering();
    checkTollRoof(catalog);
}
