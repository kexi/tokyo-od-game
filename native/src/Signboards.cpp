#include "Signboards.hpp"
#include "ChainSpotRules.hpp"
#include "City.hpp"
#include "FacadeRules.hpp"
#include <map>
#include <unordered_map>
#include <unordered_set>

namespace tokyo::signboard {
namespace {
constexpr std::array skipNames{"none", "no-street", "narrow", "carriageway", "furniture", "wires", "deck"};
static_assert(skipNames.size() == size_t(Skip::Count));

bool listed(std::span<const std::string_view> names, std::string_view name) {
    return std::find(names.begin(), names.end(), name) != names.end();
}
// Whether a ZONES index names one of `names`.
bool zoneIn(std::span<const std::string_view> names, int zone) {
    const bool known = zone >= 0 && size_t(zone) < std::size(district::zones);
    return known && listed(names, district::zones[size_t(zone)]);
}
// JavaScript's Math.round: halves go up, not away from 0 as std::round's.
int64_t roundJs(double v) {
    return int64_t(std::floor(v + .5));
}
// Math.sign of the side of the line p–q that r lies on.
int side(Point p, Point q, Point r) {
    const double v = (double(q.x) - p.x) * (double(r.z) - p.z) - (double(q.z) - p.z) * (double(r.x) - p.x);
    return v > 0 ? 1 : v < 0 ? -1 : 0;
}
Point lerp(Point a, Point b, double t) {
    return {float(a.x + (double(b.x) - a.x) * t), float(a.z + (double(b.z) - a.z) * t)};
}
} // namespace

const char* name(Skip why) {
    return skipNames[size_t(why)];
}

Rule rule(const Facts& facts, double rSign, double rSecond) {
    const bool isQuietZone = listed(district::QUIET_ZONES, facts.zone);
    if (!facts.shopFront || isQuietZone || facts.storeyM <= 0)
        return {};
    const int storeys = int(std::floor(facts.tallM / facts.storeyM + STOREY_ROUND));
    const bool isOffice = facts.usage == OFFICE;
    const double limit = isOffice ? SIGNBOARD_MAX_HEIGHT_office : SIGNBOARD_MAX_HEIGHT_any;
    const bool isOutOfRange = storeys < SIGNBOARD_MIN_STOREYS || facts.tallM > limit;
    if (isOutOfRange)
        return {};
    double share = SIGNBOARD_SHARE_none;
    for (const auto& row : SIGNBOARD_SHARE)
        if (row.usage == facts.usage)
            share = row.share;
    const double byZone = facts.zone == COMMERCIAL      ? 1.
                          : facts.zone == NEIGHBOURHOOD ? SIGNBOARD_ZONE_FACTOR_neighbourhood
                          : facts.zone.empty()          ? SIGNBOARD_ZONE_FACTOR_unknown
                                                        : SIGNBOARD_ZONE_FACTOR_other;
    const bool isCarried = rSign < share * byZone;
    if (!isCarried)
        return {};
    const bool isShopHouse = listed(SHOP_HOUSES, facts.usage);
    const double most = isShopHouse ? SIGNBOARD_MAX_PANELS_own : SIGNBOARD_MAX_PANELS_tenants;
    const bool hasSecond = !isShopHouse && rSecond < SECOND_COLUMN_SHARE;
    return {hasSecond ? 2 : 1, int(std::min(double(storeys - 1), most))};
}
Facts factsOf(const Building& building) {
    const auto& record = building.record;
    const auto zone = record.zoneIndex < std::size(district::zones) ? district::zones[record.zoneIndex]
                                                                    : std::string_view{};
    const auto facade = district::facade(building);
    // The Web measures the height from the tile's vertices (signWalls.ts tallM), the whole building before
    // any cut; facade() reads the same survey for a building cut under a deck.
    const double tallM = building.surveyedHeight > 0 ? double(building.surveyedHeight)
                                                     : double(building.top) - double(building.bottom);
    return {record.usage ? record.usage->label : std::string_view{}, zone, facade.shopFront,
            double(facade.storeyM), tallM};
}
Rule rule(const Building& building) {
    const auto seed = building.record.seed;
    if (seed == 0)
        return {};
    return rule(factsOf(building), district::draw(seed, SIGNBOARD_DRAWS_carried),
                district::draw(seed, SIGNBOARD_DRAWS_second));
}

std::optional<vector<Wall>> outwardWalls(const Building& building) {
    if (building.walls.size() < 3)
        return std::nullopt;
    vector<Wall> walls;
    // Each corner's balance of walls leaving it and reaching it, to the centimetre (signWalls.ts isClosed).
    std::map<std::pair<int64_t, int64_t>, int> balance;
    const auto corner = [](Point p) { return std::pair{roundJs(p.x * 100.), roundJs(p.z * 100.)}; };
    for (const auto& [a, b] : building.walls) {
        const Point along = b - a;
        const float span = length(along);
        if (span < 1e-4f)
            continue;
        const Point mid = (a + b) * .5f, normal{-along.z / span, along.x / span};
        // Which side the building is on, a few centimetres either way of the middle (Kerbside.cpp).
        const bool inFront = building.covers(mid + normal * .08f),
                   behind = building.covers(mid - normal * .08f);
        if (inFront == behind)
            return std::nullopt;
        const auto wall = inFront ? Wall{b, a} : Wall{a, b};
        ++balance[corner(wall.a)];
        --balance[corner(wall.b)];
        walls.push_back(wall);
    }
    const bool isClosed =
        std::all_of(balance.begin(), balance.end(), [](const auto& c) { return c.second == 0; });
    if (!isClosed)
        return std::nullopt;
    return walls;
}

vector<Wall> wholeWalls(std::span<const Wall> walls) {
    using Key = std::pair<int64_t, int64_t>;
    const auto key = [](Point p) { return Key{roundJs(p.x * JOIN_PER_M), roundJs(p.z * JOIN_PER_M)}; };
    // As the Web's Map: a later wall from the same corner replaces an earlier one.
    std::map<Key, size_t> from;
    for (size_t i = 0; i < walls.size(); ++i)
        from[key(walls[i].a)] = i;
    const double straight = std::cos(STRAIGHT_DEG * double(pi) / 180);
    const auto isStraightOn = [&](const Wall& w, const Wall& next) {
        const double ux = double(w.b.x) - w.a.x, uz = double(w.b.z) - w.a.z;
        const double vx = double(next.b.x) - next.a.x, vz = double(next.b.z) - next.a.z;
        const double lengths = std::hypot(ux, uz) * std::hypot(vx, vz);
        return (ux * vx + uz * vz) / (lengths != 0 ? lengths : 1) > straight;
    };
    const auto nextOf = [&](const Wall& w) -> std::optional<size_t> {
        const auto it = from.find(key(w.b));
        return it == from.end() ? std::nullopt : std::optional{it->second};
    };
    // Walks start at the corners, so no front is cut where a walk happens to begin; a ring without one
    // (a round tower) starts anywhere.
    vector<size_t> midway;
    vector<bool> isMidway(walls.size(), false);
    for (const auto& w : walls) {
        const auto next = nextOf(w);
        if (next && isStraightOn(w, walls[*next]) && !isMidway[*next]) {
            isMidway[*next] = true;
            midway.push_back(*next);
        }
    }
    vector<size_t> starts;
    for (size_t i = 0; i < walls.size(); ++i)
        if (!isMidway[i])
            starts.push_back(i);
    starts.insert(starts.end(), midway.begin(), midway.end());
    vector<bool> taken(walls.size(), false);
    vector<Wall> fronts;
    for (const size_t start : starts) {
        std::optional<size_t> at = start;
        std::optional<size_t> front;
        while (at && !taken[*at]) {
            taken[*at] = true;
            const auto& w = walls[*at];
            // Against the whole front so far, so a round tower does not become one wall.
            if (front && isStraightOn(fronts[*front], w))
                fronts[*front].b = w.b;
            else {
                front = fronts.size();
                fronts.push_back(w);
            }
            at = nextOf(w);
        }
    }
    return fronts;
}

Surroundings::Surroundings(vector<Obstacle> o, vector<WireLine> w)
    : obstacles(std::move(o)), wires(std::move(w)) {
    for (size_t i = 0; i < obstacles.size(); ++i)
        points.add(int(i), obstacles[i].p, obstacles[i].p);
    for (size_t i = 0; i < wires.size(); ++i)
        lines.add(int(i), wires[i].a, wires[i].b);
}
double distanceToSegment(Point p, Point a, Point b) {
    const double dx = double(b.x) - a.x, dz = double(b.z) - a.z;
    const double len2 = dx * dx + dz * dz;
    const double t =
        len2 < 1e-9 ? 0 : std::clamp(((double(p.x) - a.x) * dx + (double(p.z) - a.z) * dz) / len2, 0., 1.);
    return std::hypot(a.x + dx * t - p.x, a.z + dz * t - p.z);
}
double segmentsApart(Point a, Point b, Point c, Point d) {
    const bool isCrossing = side(a, b, c) != side(a, b, d) && side(c, d, a) != side(c, d, b);
    if (isCrossing)
        return 0;
    return std::min({distanceToSegment(a, c, d), distanceToSegment(b, c, d), distanceToSegment(c, a, b),
                     distanceToSegment(d, a, b)});
}
// Why not the Web's 3 × 3 cells of 16 m round the wall's foot: the Grid visits what lies within the reach
// asked, and a sign with its clearance reaches no farther than this.
constexpr float nearReach = float(SIGNBOARD_CLEARANCE_signal + PROJECTION_FROM_BUILDING) + 1;
bool Surroundings::isCrowded(Point a, Point b) const {
    bool crowded = false;
    points.visit(a, nearReach, [&](int i) {
        const auto& o = obstacles[size_t(i)];
        crowded = crowded || distanceToSegment(o.p, a, b) < o.clear;
    });
    return crowded;
}
bool Surroundings::isWired(Point a, Point b) const {
    bool wired = false;
    lines.visit(a, nearReach, [&](int i) {
        const auto& w = wires[size_t(i)];
        wired = wired || segmentsApart(a, b, w.a, w.b) < SIGNBOARD_CLEARANCE_wire;
    });
    return wired;
}

double pavedSetback(Point wallAt, Point roadAt, double toRoad, double byWidth,
                    const std::function<bool(Point)>& isPaving) {
    constexpr double infinity = std::numeric_limits<double>::infinity();
    const double ux = (double(roadAt.x) - wallAt.x) / toRoad, uz = (double(roadAt.z) - wallAt.z) / toRoad;
    const auto isPavedAt = [&](double l) {
        return isPaving({float(wallAt.x + ux * l), float(wallAt.z + uz * l)});
    };
    double l = OFF_WALL;
    while (l <= SIGNBOARD_WALL_maxSetback && !isPavedAt(l))
        l += PAVED_STEP;
    const bool isPavingNear = l <= SIGNBOARD_WALL_maxSetback;
    if (!isPavingNear)
        return infinity;
    const double gap = l - OFF_WALL;
    double lastPaved = l;
    while (l < byWidth && l - lastPaved <= PAVED_HOLE) {
        l += PAVED_STEP;
        if (isPavedAt(l))
            lastPaved = l;
    }
    const bool isShortOfStreet = byWidth - lastPaved > SIGNBOARD_WALL_maxSetback;
    return isShortOfStreet ? infinity : gap;
}

vector<StreetWall> streetWalls(std::span<const Wall> walls, const Surroundings& around) {
    const auto isPaving = [&](Point p) { return around.isPaving(p); };
    vector<StreetWall> found;
    for (const auto& wall : walls) {
        const double dx = double(wall.b.x) - wall.a.x, dz = double(wall.b.z) - wall.a.z;
        const double length = std::hypot(dx, dz);
        if (length < SIGNBOARD_WALL_minLength)
            continue;
        const double ox = -dz / length, oz = dx / length;
        const Point probe = (wall.a + wall.b) * .5f;
        // The streets within maxSetback of the 幅員's edge first: a wall that faces one keeps it. Only a
        // wall that faces none looks across a 歩道 drawn.
        std::optional<StreetWall> best, paved;
        for (const auto& street : around.streets(
                 probe, float(SIGNBOARD_WALL_maxSetback + SIGNBOARD_WALL_pavedReach), StreetUse::front)) {
            const double toRoad = std::max(double(street.dist), 1e-6);
            const double facing =
                ((double(street.on.x) - probe.x) * ox + (double(street.on.z) - probe.z) * oz) / toRoad;
            if (facing < FACING)
                continue;
            const double road = street.width;
            const double setback = double(street.dist) - road / 2;
            const StreetWall candidate{wall,           float(length), Point{float(ox), float(oz)},
                                       float(setback), float(road),   false};
            // Strictly inside, as carriagewaysAt(probe, maxSetback) found them.
            const bool isNear = setback < SIGNBOARD_WALL_maxSetback;
            if (isNear) {
                const bool isWider = !best || road > best->road;
                if (isWider)
                    best = candidate;
                continue;
            }
            // Past the 幅員's edge: a wall at the back of a 歩道 drawn still faces the street.
            const bool isWiderPaved = !paved || road > paved->road;
            const bool isBehindPaving = isWiderPaved && pavedSetback(probe, street.on, toRoad, setback,
                                                                     isPaving) <= SIGNBOARD_WALL_maxSetback;
            if (isBehindPaving) {
                paved = candidate;
                paved->paved = true;
            }
        }
        if (best)
            found.push_back(*best);
        else if (paved)
            found.push_back(*paved);
    }
    // wallRank: an alley's walls after the ones across a 歩道 drawn, those after the rest; then the widest
    // road, then the longest wall. Stable, as the Web's toSorted.
    const auto rank = [](const StreetWall& w) {
        const bool isAlley = w.road < SIGNBOARD_WALL_alley;
        return (isAlley ? 2 : 0) + (w.paved ? 1 : 0);
    };
    std::stable_sort(found.begin(), found.end(), [&](const StreetWall& p, const StreetWall& q) {
        if (rank(p) != rank(q))
            return rank(p) < rank(q);
        if (p.road != q.road)
            return p.road > q.road;
        return p.length > q.length;
    });
    return found;
}

Columns planColumns(uint32_t seed, int wanted, std::span<const Wall> walls, const Surroundings& around,
                    bool cutDown) {
    if (cutDown)
        return {{}, Skip::deck};
    const auto whole = wholeWalls(walls);
    const auto fronts = streetWalls(whole, around);
    Columns out;
    Skip skip = fronts.empty() ? Skip::noStreet : Skip::none;
    const double sought =
        SIGNBOARD_SIZE_width * (WIDTH_DRAW_least + WIDTH_DRAW_range * district::draw(seed, SIGN_DRAWS_width));
    const bool startsAtB = district::draw(seed, SIGN_DRAWS_corner) < .5;
    const auto whyNot = [&](Point p, Point tip) {
        // Any street's edge, not only the one the wall faces (a corner, a side street meeting it).
        for (const auto& street : around.streets(tip, 0, StreetUse::carriageway))
            if (double(street.width) / 2 - street.dist > PROJECTION_OVER_ROAD + 1e-3)
                return Skip::carriageway;
        if (around.isCrowded(p, tip))
            return Skip::furniture;
        if (around.isWired(p, tip))
            return Skip::wires;
        return around.isUnderDeck(tip) ? Skip::deck : Skip::none;
    };
    for (const auto& front : fronts) {
        // Out of the wall by 1.5 m at most, over the road's edge by 1 m at most.
        const double reach = std::min(PROJECTION_FROM_BUILDING, double(front.setback) + PROJECTION_OVER_ROAD);
        const double width = std::min(sought, reach - SIGNBOARD_SIZE_wallGap);
        if (width < SIGNBOARD_SIZE_minWidth) {
            skip = Skip::narrow;
            continue;
        }
        const double along = SIGNBOARD_WALL_cornerInset / front.length;
        const std::array ends = startsAtB ? std::array{1 - along, along} : std::array{along, 1 - along};
        for (const double t : ends) {
            const bool isDone = int(out.columns.size()) >= wanted;
            if (isDone)
                return out;
            const Point p = lerp(front.wall.a, front.wall.b, t);
            const bool isBesideAnother =
                std::any_of(out.columns.begin(), out.columns.end(), [&](const Column& c) {
                    return std::hypot(double(c.p.x) - p.x, double(c.p.z) - p.z) < COLUMNS_APART;
                });
            if (isBesideAnother)
                continue;
            const double outBy = SIGNBOARD_SIZE_wallGap + width;
            const Point tip{float(p.x + front.out.x * outBy), float(p.z + front.out.z * outBy)};
            const auto why = whyNot(p, tip);
            if (why != Skip::none) {
                skip = why;
                continue;
            }
            out.columns.push_back({p, front.out, float(width)});
        }
    }
    const bool isShort = int(out.columns.size()) < wanted;
    out.skip = isShort ? skip : Skip::none;
    return out;
}

vector<Storey> panelsOf(uint32_t seed, int panels, double storeyM, double tallM, int zone, int column,
                        double base, double street) {
    const double lowest = street + LOWEST_EDGE_shared;
    const double limit = zoneIn(RESIDENTIAL_ZONES, zone) ? HIGHEST_EDGE_residential : HIGHEST_EDGE_other;
    const double highest = std::min(base + tallM, street + limit);
    vector<Storey> out;
    const int storeys = int(std::floor(tallM / storeyM + STOREY_ROUND));
    // A storey too low over the street does not use up a sign: a shop-house's one sign goes up to the
    // first storey with room for it.
    int left = panels;
    for (int storey = 1; storey < storeys && left > 0; ++storey) {
        const double foot = base + storey * storeyM;
        const double bottom = std::max(foot + SIGNBOARD_SIZE_between / 2, lowest);
        const double top = std::min(foot + storeyM - SIGNBOARD_SIZE_between / 2, highest);
        const bool isTooLow = top - bottom < SIGNBOARD_SIZE_minHeight;
        if (isTooLow)
            continue;
        --left;
        const auto draw =
            district::draw(seed ^ SIGN_DRAWS_empty, uint32_t(storey + column * int(STOREY_STRIDE)));
        const bool isEmpty = panels > 1 && draw < EMPTY_PANEL_SHARE;
        if (isEmpty)
            continue;
        out.push_back({storey, bottom, top});
    }
    return out;
}
int faceOf(uint32_t seed, int zone, int column, int storey, std::span<const int> kinds) {
    const bool hasBars = zoneIn(NIGHT_ZONES, zone) || zone == 0;
    const auto bar = district::shopKind(BAR_KIND);
    vector<int> allowed;
    for (size_t i = 0; i < kinds.size(); ++i)
        if (hasBars || !bar || kinds[i] != int(*bar))
            allowed.push_back(int(i));
    const int n = int(allowed.size());
    vector<int> steps;
    for (const int s : FACE_STEPS)
        if (n % s != 0)
            steps.push_back(s);
    // Why a guard the Web has not: a count every step divides would leave it none (48 faces do not).
    if (n == 0 || steps.empty())
        return 0;
    const int step = steps[size_t(std::floor(district::draw(seed, SIGN_DRAWS_step) * double(steps.size())))];
    const int first = int(std::floor(district::draw(seed, SIGN_DRAWS_first) * n));
    return allowed[size_t((first + (storey + column * int(SIGNBOARD_MAX_STOREYS)) * step) % n)];
}
double hoursShift(uint32_t seed, int column, int storey) {
    return district::draw(seed ^ SIGN_DRAWS_hours, uint32_t(storey + column * int(STOREY_STRIDE))) - .5;
}

Shops readShops(const fs::path& file) {
    Shops shops;
    try {
        const auto doc = readJson(file);
        const auto& sheet = doc.at("sheet");
        shops.columns = sheet.at("columns");
        shops.rows = sheet.at("rows");
        shops.faceWidth = sheet.at("face").at(0);
        shops.faceHeight = sheet.at("face").at(1);
        for (const auto& shop : doc.at("shops")) {
            const string kind = shop.at("kind");
            const auto index = district::shopKind(kind);
            if (!index)
                throw std::runtime_error("a shop of kind " + kind + ", which SHOP_KINDS does not have");
            shops.kinds.push_back(int(*index));
        }
        const bool fits = shops.kinds.size() <= size_t(shops.columns * shops.rows);
        if (!fits)
            throw std::runtime_error("more shops than the sheet's faces");
    } catch (const std::exception& e) {
        log("signboard_shops_skipped", {{"reason", string("shops.json: ") + e.what()}});
        return {};
    }
    return shops;
}
int facesPerPage(const Shops& shops) {
    const bool fits = shops.faceWidth > 0 && shops.faceHeight > 0 && shops.faceWidth <= PAGE_SIDE &&
                      shops.faceHeight <= PAGE_SIDE;
    if (!fits)
        return 0;
    return (PAGE_SIDE / shops.faceWidth) * (PAGE_SIDE / shops.faceHeight);
}
int pageCount(const Shops& shops) {
    const int each = facesPerPage(shops);
    if (each == 0)
        return 0;
    return (int(shops.kinds.size()) + each - 1) / each;
}
string pageName(int page) {
    return "signboard:" + std::to_string(page);
}
int pageOf(const Shops& shops, int face) {
    const int each = facesPerPage(shops);
    return each == 0 ? 0 : face / each;
}
std::array<int, 4> faceRect(const Shops& shops, int face) {
    const int each = facesPerPage(shops);
    if (each == 0)
        return {};
    const int across = PAGE_SIDE / shops.faceWidth, at = face % each;
    return {(at % across) * shops.faceWidth, (at / across) * shops.faceHeight, shops.faceWidth,
            shops.faceHeight};
}
std::array<float, 4> faceUv(const Shops& shops, int face) {
    const auto [x, y, w, h] = faceRect(shops, face);
    const float side = PAGE_SIDE;
    return {(float(x) + chain::UV_INSET) / side, (float(y) + chain::UV_INSET) / side,
            (float(x + w) - chain::UV_INSET) / side, (float(y + h) - chain::UV_INSET) / side};
}
Picture page(const Picture& sheet, const Shops& shops, int page) {
    const bool laidOut = sheet.width == shops.columns * shops.faceWidth &&
                         sheet.height == shops.rows * shops.faceHeight && facesPerPage(shops) > 0;
    if (!laidOut)
        throw std::runtime_error("The signboard sheet is not the size shops.json lays out");
    if (page < 0 || page >= pageCount(shops))
        throw std::out_of_range("No signboard page " + std::to_string(page));
    Picture out{PAGE_SIDE, PAGE_SIDE, Bytes(size_t(PAGE_SIDE) * PAGE_SIDE * 4, 255)};
    const size_t row = size_t(shops.faceWidth) * 4;
    const int each = facesPerPage(shops);
    const int first = page * each, last = std::min(first + each, int(shops.kinds.size()));
    for (int face = first; face < last; ++face) {
        const auto [x, y, w, h] = faceRect(shops, face);
        const int sx = (face % shops.columns) * w, sy = (face / shops.columns) * h;
        // Down to the next face's top, or the page's foot: the face's own rows, then its bottom row again.
        const bool lowest = y + 2 * h > PAGE_SIDE;
        const int through = lowest ? PAGE_SIDE : y + h;
        for (int line = 0; line < through - y; ++line) {
            const int from = sy + std::min(line, h - 1);
            std::copy_n(sheet.rgba.begin() + ptrdiff_t((size_t(from) * size_t(sheet.width) + size_t(sx)) * 4),
                        row, out.rgba.begin() + ptrdiff_t((size_t(y + line) * PAGE_SIDE + size_t(x)) * 4));
        }
    }
    return out;
}
Point Panel::tip() const {
    return p + out * float(SIGNBOARD_SIZE_wallGap + width);
}

// Why not the deck's, the raised streets' (elevation, GSI's level over 0) or the ramps' connectors: the
// Web's isOnGround and isStreet leave the expressway and every line off level 0 out of both. Why not
// Kerbside's !closed() either: the closures follow the hour, and a City rebuilt at the next hour would move
// a sign.
bool isCarriageway(const Road& road) {
    return !road.deck && road.elevation == 0;
}
// As the chains' (ChainSpots.cpp): no layer but the ground's (an underpass's cut is left out too), no bridge,
// tunnel or street under the ground.
bool isFrontStreet(const Road& road) {
    return isCarriageway(road) && road.layer() == 0 && !road.bridge && !road.tunnel && !road.underground;
}

namespace {
// The City's roads, posts, wires and decks round a building.
class CitySurroundings final : public Surroundings {
    const City& city;

  public:
    CitySurroundings(const City& c, vector<Obstacle> obstacles, vector<WireLine> wires)
        : Surroundings(std::move(obstacles), std::move(wires)), city(c) {}
    vector<Street> streets(Point p, float margin, StreetUse use) const override {
        const auto counts = use == StreetUse::front ? isFrontStreet : isCarriageway;
        struct Found {
            const Road* road = nullptr;
            Point q;
            float dist = 0;
        };
        // By chain (the Web's Segment, junction to junction): the nearest of its roads.
        std::map<int, Found> byChain;
        constexpr float widest = 50;
        city.graph.edges.visit(p, margin + widest, [&](int i) {
            const auto& road = city.graph.roads[size_t(i)];
            if (!counts(road))
                return;
            const Point q = nearest(p, road.a, road.b);
            const float d = distance(p, q);
            auto& found = byChain[city.graph.chainOf(i).chain];
            if (!found.road || d < found.dist)
                found = {&road, q, d};
        });
        vector<Street> out;
        for (const auto& [chain, found] : byChain) {
            // The GSI 幅員, as the Web's line.width (Road::envelope; the fitted width is PLATEAU's
            // carriageway).
            const float width = found.road->envelope();
            if (found.dist < width * .5f + margin)
                out.push_back({found.q, found.dist, width});
        }
        return out;
    }
    bool isPaving(Point p) const override { return city.onSidewalk(p); }
    bool isUnderDeck(Point tip) const override {
        bool under = false;
        const auto reach = float(DECK_REACH);
        city.viaducts.visit(tip, reach, [&](int i) {
            const auto& road = city.graph.roads[size_t(i)];
            under = under || distance(tip, nearest(tip, road.a, road.b)) < road.width * .5f + reach;
        });
        // A raised street (an overpass or a bridge, Road::raisedStreet) higher than a sign's lowest edge over
        // the ground: the Web's decks are every road off the ground. Why not one only just over the ground
        // (a bridge's approach): a sign over it hangs over the street as over any other.
        city.streetDecks.visit(tip, reach, [&](int i) {
            const auto& road = city.graph.roads[size_t(i)];
            const Point q = nearest(tip, road.a, road.b);
            const bool over = distance(tip, q) < road.deckSpan() * .5f + reach;
            under = under || (over && road.height(q) > city.terrainHeight(tip) + float(LOWEST_EDGE_shared));
        });
        // A railway's viaduct too: the Web's decks are the road graph's alone, but a sign under a girder
        // would stand in the train's way all the same.
        city.spans.visit(tip, RailSpan::halfWidth + reach, [&](int i) {
            const auto& rail = city.rails[size_t(i)];
            under = under || distance(tip, nearest(tip, rail.a, rail.b)) < RailSpan::halfWidth + reach;
        });
        return under;
    }
};

// What stands on the street for a sign to keep clear of (main.ts setStreets): the signals' poles by
// SIGNBOARD_CLEARANCE.signal, every other post (sign posts, lamps, guide signs, the 103-A・104, the
// 電柱) by .furniture, and the made-up chains' pole signs and the parts cars hit, as the Mac stands them
// (their faces reach 5.5–7 m, where the signs hang).
vector<Obstacle> obstaclesOf(const City& city) {
    vector<Obstacle> out;
    for (const auto& post : city.street.posts) {
        const bool isSignal = post.kind == "signal" || post.kind == "walkSignal";
        out.push_back({post.p, float(isSignal ? SIGNBOARD_CLEARANCE_signal : SIGNBOARD_CLEARANCE_furniture)});
    }
    for (const auto& spot : city.chainSpots)
        for (const auto& part : spot.parts) {
            const bool stands =
                part.solid || part.face == chain::Cell::pole || part.face == chain::Cell::panel;
            if (stands)
                out.push_back({part.p, float(SIGNBOARD_CLEARANCE_furniture)});
        }
    return out;
}
// The wires over the street: every wire's run between the 電柱, and a line from each guide sign's pole to
// the far edge of its board (guideSigns.ts inPlan spans).
vector<WireLine> wiresOf(const City& city) {
    vector<WireLine> out;
    for (const auto& run : poles::wireRuns(city.street.utility))
        out.push_back({run.a, run.b});
    for (const auto& board : city.street.guides) {
        const Point far = board.center() - left(board.travel) * (GuideBoard::width * .5f);
        out.push_back({board.pole, far});
    }
    return out;
}
// Whether a building's roof (its faces, Building::roofAt) stands over `p` higher than `y`. Why not
// City::inBuilding: it asks the outline of the walls Tiles.cpp kept, which a building whose walls PLATEAU
// leans a few cm (台東区) has lost, while its roof is drawn all the same.
bool roofOver(const City& city, Point p, float y) {
    bool over = false;
    city.buildingGrid.visit(p, 0, [&](int index) {
        const auto& b = city.buildings[size_t(index)];
        if (over || b.open)
            return;
        const auto roof = b.roofAt(p);
        over = roof && *roof > y;
    });
    return over;
}
int64_t microsecondsSince(std::chrono::steady_clock::time_point began) {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
        .count();
}
} // namespace

void plan(City& city, const Catalog& catalog) {
    plan(city, catalog.signShops);
}
void plan(City& city, const Shops& shops, float radius) {
    const auto began = std::chrono::steady_clock::now();
    city.signSites.clear();
    city.signboards.clear();
    const CitySurroundings around(city, obstaclesOf(city), wiresOf(city));
    const double hour = city.graph.rulesAt.minutes / 60.;
    std::unordered_set<uint32_t> seen;
    std::array<int, size_t(Skip::Count)> skipped{};
    int placed = 0, columns = 0, panels = 0, lit = 0, hidden = 0, twins = 0, openWalls = 0;
    const bool hasShops = !shops.kinds.empty();
    for (size_t index = 0; index < city.buildings.size() && hasShops; ++index) {
        const auto& b = city.buildings[index];
        const bool isStructure = b.open || b.canopy;
        if (isStructure)
            continue;
        const auto size = b.box.hi - b.box.lo;
        const bool isFar = distance(b.box.center(), city.center) > radius + .5f * std::hypot(size.x, size.z);
        if (isFar)
            continue;
        const auto carried = rule(b);
        if (carried.columns == 0)
            continue;
        // Counted, as the Mac's walls are not the Web's (the vertical faces' feet, Tiles.cpp), and a lean
        // wall lost may leave a building that should carry signs with walls that do not close.
        const auto walls = outwardWalls(b);
        if (!walls) {
            ++openWalls;
            continue;
        }
        // The same building from two tiles: the Web hangs by one copy, so does the Mac (the first).
        const auto seed = b.record.seed;
        if (!seen.insert(seed).second) {
            ++twins;
            continue;
        }
        const auto facts = factsOf(b);
        const bool cutDown = b.surveyedHeight > 0;
        const auto plan = planColumns(seed, carried.columns, *walls, around, cutDown);
        Site site{uint32_t(index), seed, b.box.center(), carried, 0, 0, plan.skip};
        if (plan.skip != Skip::none)
            ++skipped[size_t(plan.skip)];
        for (size_t c = 0; c < plan.columns.size(); ++c) {
            const auto& column = plan.columns[c];
            const Point tip = column.p + column.out * float(SIGNBOARD_SIZE_wallGap + column.width);
            const float ground = city.surfaceHeight(tip);
            // The Mac's own guard: a neighbour standing where the sign reaches. The Web asks the colliders
            // at the tip within 200 m of the camera and hides the column (signboards.ts seat); the Mac has
            // every building at hand, and asks along the sign.
            const float lowest = ground + float(LOWEST_EDGE_shared);
            bool isBlocked = false;
            for (int k = 0; k <= 2 && !isBlocked; ++k)
                isBlocked = roofOver(
                    city, lerp(column.p + column.out * float(SIGNBOARD_SIZE_wallGap), tip, k / 2.), lowest);
            if (isBlocked) {
                ++site.hidden;
                continue;
            }
            const auto storeys = panelsOf(seed, carried.panels, facts.storeyM, facts.tallM,
                                          int(b.record.zoneIndex), int(c), b.bottom, ground);
            if (storeys.empty())
                continue;
            ++site.columns;
            for (const auto& s : storeys) {
                const int face = faceOf(seed, int(b.record.zoneIndex), int(c), s.storey, shops.kinds);
                const int kind = shops.kinds[size_t(face)];
                const bool open =
                    district::isShopOpen(size_t(kind), hour, city.dayOff, hoursShift(seed, int(c), s.storey));
                city.signboards.push_back({column.p, column.out, column.width, float(s.bottom), float(s.top),
                                           face, kind, open, uint32_t(index), seed, uint8_t(c),
                                           uint8_t(s.storey)});
                lit += int(open);
                ++panels;
            }
        }
        placed += int(site.columns > 0);
        columns += site.columns;
        hidden += site.hidden;
        city.signSites.push_back(site);
    }
    Json skips = Json::object();
    for (size_t i = 1; i < size_t(Skip::Count); ++i)
        skips[skipNames[i]] = skipped[i];
    log("signboards_placed", {{"buildings", city.signSites.size()},
                              {"signedBuildings", placed},
                              {"signColumns", columns},
                              {"signPanels", panels},
                              {"signPanelsLit", lit},
                              {"signSkipped", skips},
                              {"signHidden", hidden},
                              {"signTwins", twins},
                              {"signOpenWalls", openWalls},
                              {"durationUs", microsecondsSince(began)}});
}
} // namespace tokyo::signboard
