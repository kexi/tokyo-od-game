#include "KerbLayout.hpp"
#include "LawRules.hpp"
#include <tuple>

namespace tokyo::kerbside {
bool Item::overhead() const {
    return part == &awningRed || part == &awningGreen || part == &awningPlain;
}
bool Item::onApron(Point point) const {
    const auto offset = point - baseCenter();
    return rise > 0 && std::abs(dot(front, offset)) <= baseDepth() * .5f &&
           std::abs(cross(front, offset)) <= width() * .5f;
}
bool Item::solid() const {
    // A rack is struck as the bicycles in it. Why not its own walls: they lie on the bicycles' ends and
    // would be met in their place, so that a blow against the bicycles booked nothing.
    const bool open = part == &shutter || part == &garbageNet || part == &bikeRack;
    return !overhead() && !open;
}
// main.ts hitKind: a guard fence or a post box stops a car as a post does.
Struck Item::struckAs() const {
    // A car on the Web runs over the pots, the flags and the boards, and books nothing. Why not leave out
    // their walls: this build has always stopped the car at them; only the accident is not its driver's.
    if (!part->collides)
        return Struck::Ground;
    const bool thin = std::min(width(), part->depth) * .5f < law::postHalfM;
    return thin ? Struck::Post : Struck::Building;
}
std::array<Point, 4> Item::corners() const {
    const auto w = left(front) * (width() * .5f), d = front * (part->depth * .5f);
    return {p + w + d, p - w + d, p - w - d, p + w - d};
}

namespace {
float support(const Item& item, Point direction) {
    return .5f * (std::abs(dot(direction, item.front)) * item.part->depth +
                  std::abs(cross(direction, item.front)) * item.width());
}
bool overlaps(const Item& a, const Item& b) {
    if (a.overhead() != b.overhead() && a.part != &shutter && b.part != &shutter)
        return false;
    for (Point n : {a.front, left(a.front), b.front, left(b.front)})
        if (std::abs(dot(n, a.p - b.p)) >= support(a, n) + support(b, n) + .012f)
            return false;
    return true;
}
// Test the segment normal as well as the two local axes. A diagonal
// building corner can pass between every sampled point on the footprint.
bool crosses(const Item& item, const Barrier& wall, float margin) {
    const bool vertical = wall.top >= item.y && wall.bottom < item.y + std::max(item.part->height, 2.f);
    if (!vertical)
        return false;
    const auto a = wall.a - item.p, b = wall.b - item.p;
    for (const auto n : {item.front, left(item.front), left(unit(b - a))}) {
        const auto edge = support(item, n) + margin;
        const auto from = dot(n, a), to = dot(n, b);
        const bool apart = std::min(from, to) > edge || std::max(from, to) < -edge;
        if (apart)
            return false;
    }
    return true;
}
struct Slot {
    Point wall, front;
    float width, depth;
    const Road* road;
    const Building* building;
    unsigned seed;
    float draw(unsigned n) const { return random01(seed + 0x9e3779b9u * n); }
};

class Frontages {
    City& city;
    Layout& layout;
    vector<Slot> slots;
    bool place(const Part& part, Point p, Point front, unsigned seed, float stretch = 1) {
        const auto item = layout.object(part, p, front, seed, stretch);
        if (!layout.fits(item))
            return false;
        layout.install(item);
        return true;
    }
    void frontage(const Building& building, Point wall, Point outward, float width) {
        const Road* best = nullptr;
        const float ground = city.surfaceHeight(wall);
        if (building.bottom > ground + .55f || building.top < ground + STORE_WALL_up)
            return;
        float depth = FRONTAGE_REACH;
        city.graph.edges.visit(wall, 25, [&](int i) {
            const auto& road = city.graph.roads[i];
            const bool street = road.layer() == 0 && !road.bridge && !road.tunnel && !road.closed();
            if (!street || std::abs(dot(road.direction(), outward)) > .53f)
                return;
            const auto q = nearest(wall, road.a, road.b);
            const auto offset = q - wall;
            const float reach = length(offset);
            const float gap = reach - road.width * .5f;
            if (gap >= depth || gap < FRONTAGE_GAP_road || dot(offset, outward) < .81f * reach)
                return;
            if (std::abs(road.height(q) - ground) > 1.3f || city.junctionGap(q) < FRONTAGE_CORNER)
                return;
            best = &road;
            depth = gap;
        });
        if (!best || !layout.clear(wall, .65f))
            return;
        const auto seed = seedAt(wall) ^ hash32(seedAt(outward * 17));
        slots.push_back({wall, outward, width, depth, best, &building, seed});
    }
    void candidates() {
        for (const auto& b : city.buildings) {
            if (b.open || b.canopy || b.box.gap(city.center) > Layout::range)
                continue;
            for (const auto& [a, c] : b.walls) {
                const float span = distance(a, c);
                if (span < 1.4f)
                    continue;
                const auto axis = unit(c - a);
                Point normal = left(axis);
                const auto middle = (a + c) * .5f;
                const bool first = b.covers(middle + normal * .08f),
                           second = b.covers(middle - normal * .08f);
                if (first == second)
                    continue;
                if (first)
                    normal = -normal;
                const int count = std::max(1, int(span / FRONTAGE_SPACING));
                const float width = std::min(float(FRONTAGE_SPACING), span / count) - .15f;
                for (int i = 0; i < count; ++i) {
                    const auto p = middle + axis * (FRONTAGE_SPACING * (i - .5f * (count - 1)));
                    if (distance(p, city.center) <= Layout::range)
                        frontage(b, p, normal, width);
                }
            }
        }
        std::sort(slots.begin(), slots.end(), [](const Slot& a, const Slot& b) {
            return std::tie(a.seed, a.wall.x, a.wall.z) < std::tie(b.seed, b.wall.x, b.wall.z);
        });
    }
    const Shares& use(const Slot& at) const {
        const auto& b = *at.building;
        const auto face = district::facade(b);
        if (face.shopFront)
            return shop;
        const bool industrial = face.use == district::Use::works;
        if (industrial)
            return works;
        const bool housing = face.use == district::Use::home;
        if (housing)
            return b.top - b.bottom < FLATS_FROM + 1 ? house : flats;
        return office;
    }
    void row(const Slot& at) {
        const auto& weights = use(at);
        const auto along = left(at.front);
        const auto wall = at.wall;
        const auto front = at.front;
        const float width = at.width;
        const bool store = &weights == &shop;
        const auto single = [&](const Part& part, float offset, unsigned variant, float turn = 0.f) {
            const auto facing = heading(yawOf(front) + turn);
            const float projected =
                part.width * std::abs(std::cos(turn)) + part.depth * std::abs(std::sin(turn));
            const float depth = part.depth * std::abs(std::cos(turn)) + part.width * std::abs(std::sin(turn));
            if (2 * std::abs(offset) + projected > width ||
                depth + FRONTAGE_GAP_wall + FRONTAGE_GAP_road > at.depth)
                return false;
            const auto p = wall + along * offset + front * (FRONTAGE_GAP_wall + depth * .5f);
            return place(part, p, facing, hash32(at.seed + variant));
        };
        const auto mount = [&](const Part& part) {
            const float size = std::min(width, mix(STORE_WIDTH_least, STORE_WIDTH_most, at.draw(3)));
            if (size < STORE_WIDTH_least)
                return false;
            const auto p = wall + front * (part.depth * .5f + .015f);
            // Not over a made-up chain's store front (kerbsidePlan.ts hangFront's isOtherFront).
            const bool chainFront = city.chainFront(p, size * .5f);
            if (chainFront)
                return false;
            return place(part, p, front, hash32(at.seed + 3), size / part.width);
        };
        const auto storeRoll = at.draw(2);
        if (store && storeRoll < STOREFRONT_SHARE_shutter && mount(shutter))
            return;
        const auto ratio = at.road->width <= STOREFRONT_SHARE_streetM ? STOREFRONT_SHARE_streetFactor : 1.f;
        const bool canopy = store && storeRoll >= STOREFRONT_SHARE_shutter &&
                            storeRoll < STOREFRONT_SHARE_shutter + STOREFRONT_SHARE_awning * ratio;
        const Part* shades[] = {&awningRed, &awningGreen, &awningPlain};
        const bool covered = canopy && mount(*shades[hash32(at.seed + 4) % 3]);
        if (covered && at.draw(5) < GOODS_SHARE)
            single(at.draw(6) < .5f ? goodsFruit : goodsWagon, 0.f, 5);
        const float pick = at.draw(7);
        const bool corner = city.junctionGap(wall) < CORNER_VENDING_withinM;
        const float vend = weights.vending * (corner && &weights == &house ? CORNER_VENDING_factor : 1);
        if (pick < vend) {
            double roll = at.draw(8);
            int count = 0;
            for (double chance : VENDING_ROW) {
                ++count;
                roll -= chance;
                if (roll <= 0)
                    break;
            }
            const float pitch = vending.width + .03f;
            count = std::min(count, int(width / pitch));
            const bool binFits = at.draw(9) < .65f && count * pitch + bin.width + .06f < width;
            const float shift = binFits ? -.5f * (bin.width + .06f) : 0;
            bool placed = false;
            for (int i = 0; i < count; ++i)
                placed |= single(vending, shift + pitch * (i - .5f * (count - 1)), 10 + i);
            if (placed && binFits)
                single(bin, .5f * (pitch * count + .05f), 15);
        } else if (pick < vend + weights.bikes) {
            const int count = std::min(int(width / BIKE_ROW_pitch),
                                       BIKE_ROW_min + int(at.draw(8) * (BIKE_ROW_max - BIKE_ROW_min + 1)));
            bool placed = false;
            for (int i = 0; i < count; ++i) {
                const float turn =
                    (at.draw(9) < .75f ? pi : 0.f) + (at.draw(10 + i) - .5f) * 2 * BIKE_ROW_stray;
                placed |= single(bike, BIKE_ROW_pitch * (i - .5f * (count - 1)), 20 + i, turn);
            }
            if (!placed)
                single(bike, 0, 21, pi * .5f);
        } else if (pick < vend + weights.bikes + weights.car) {
            const auto& car = at.draw(8) < .63f ? kei : sedan;
            if (!single(car, 0, 12))
                single(car, 0, 12, pi * .5f);
        }
        const float offset =
            width > 5 ? std::min(width * .33f, FRONTAGE_SPACING * .5f - .4f) * (at.draw(30) < .5f ? -1 : 1)
                      : 0;
        float small = at.draw(31);
        const auto select = [&](float share) {
            small -= share;
            return small < 0;
        };
        if (select(weights.plants)) {
            if (at.draw(32) < PLANT_ROW_planter)
                single(planter, offset, 33);
            else {
                const int n = PLANT_ROW_min + int(at.draw(34) * (PLANT_ROW_max - PLANT_ROW_min + 1));
                for (int i = 0; i < n; ++i)
                    single(pot, offset + (.5f * (n - 1) - i) * (pot.width + .06f), 34 + i);
            }
        } else if (select(weights.aircon))
            single(aircon, offset, 35);
        else if (select(weights.garbage))
            single(at.draw(32) < .55f ? garbageNet : garbageBox, offset, 36);
        else if (select(weights.nobori)) {
            const auto& flag = at.draw(34) < .5f ? noboriA : noboriB;
            const int n = NOBORI_ROW_min + int(at.draw(35) * (NOBORI_ROW_max - NOBORI_ROW_min + 1));
            for (int i = 0; i < n; ++i)
                single(flag, offset + (i - .5f * (n - 1)) * NOBORI_ROW_pitch, 38 + i, NOBORI_ROW_turn);
        } else if (select(weights.board))
            single(standBoard, offset, 37);
        else if (small < weights.postbox * (corner ? SMALL_CORNER : 1) *
                             (layout.stationDistance(wall) < STATION_NEAR_within ? STATION_NEAR_postbox : 1))
            single(postbox, offset, 38);
    }

  public:
    explicit Frontages(Layout& sites) : city(sites.city), layout(sites) {}
    void build() {
        candidates();
        Grid near(10);
        for (size_t i = 0; i < slots.size(); ++i) {
            const auto& at = slots[i];
            bool clearOfOthers = true;
            near.visit(at.wall, FRONTAGE_APART, [&](int j) {
                if (distance(at.wall, slots[j].wall) < FRONTAGE_APART)
                    clearOfOthers = false;
            });
            // Include rejected slots too. Otherwise a new candidate at the
            // region boundary could change an entire chain of shopfronts.
            near.add(int(i), at.wall, at.wall);
            if (clearOfOthers)
                row(at);
        }
    }
};
} // namespace

Layout::Layout(City& c, const Catalog& data) : city(c) {
    for (size_t i = 0; i < city.crossings.size(); ++i)
        crossings.add(int(i), city.crossings[i].a, city.crossings[i].b);
    for (size_t i = 0; i < city.trees.size(); ++i)
        trees.add(int(i), city.trees[i].p, city.trees[i].p);
    for (size_t i = 0; i < city.walkLegs.size(); ++i)
        walking.add(int(i), city.walkLegs[i].a, city.walkLegs[i].b);

    std::set<string> seen;
    for (const auto& place : data.places) {
        const bool nearby =
            place.category == "station" && distance(place.p, city.center) < range + BIKE_RACK_to + 20;
        if (nearby && seen.insert(place.name).second)
            stations.push_back(place.p);
    }
    for (const auto& [id, p] : data.busStops)
        if (distance(city.center, p) < range + FENCE_busStop + 10)
            stops.push_back(p);
}
Item Layout::object(const Part& part, Point p, Point front, unsigned seed, float stretch) const {
    return {&part, p, front, city.walkingHeight(p, false), part.tints[seed % part.tints.size()], stretch};
}
float Layout::stationDistance(Point p) const {
    float nearest = 1e9f;
    for (const auto station : stations)
        nearest = std::min(nearest, squared(station - p));
    return std::sqrt(nearest);
}
bool Layout::clear(Point p, float margin) const {
    bool ok = true;
    crossings.visit(p, margin + Crossing::halfBreadth, [&](int i) {
        const auto& stripe = city.crossings[i];
        ok &= distance(p, nearest(p, stripe.a, stripe.b)) >= margin + Crossing::halfBreadth;
    });
    if (!ok)
        return false;
    walking.visit(p, margin + WALKING_BAND_half, [&](int i) {
        const auto& leg = city.walkLegs[i];
        ok &= distance(p, nearest(p, leg.a, leg.b)) >= margin + WALKING_BAND_half;
    });
    trees.visit(p, margin + .5f, [&](int i) { ok &= distance(p, city.trees[i].p) >= margin + .42f; });
    return ok;
}
bool Layout::fits(const Item& item) const {
    const auto& part = *item.part;
    const float radius = .5f * std::hypot(item.width(), part.depth);
    const bool hanging = item.overhead();
    const bool onWalk =
        item.part == &fence || item.part == &bikeRack || item.part == &mapBoard || item.part == &taxiSign;
    if (city.nearCut(item.p, radius) || !city.kerbs.clear(item.p, radius) || !clear(item.p, radius))
        return false;
    bool overlap = !city.street.free(item.p, radius + rules::POST_FOOT_M);
    const float margin = hanging || item.part == &shutter ? .005f : .042f;
    city.obstacles.visit(item.p, radius + margin,
                         [&](int i) { overlap |= crosses(item, city.walls[i], margin); });
    occupied.visit(item.p, radius + .05f, [&](int i) { overlap |= overlaps(item, city.furniture[i]); });
    if (overlap)
        return false;
    const int across = 2 * std::max(1, int(std::ceil(item.width())));
    const int along = 2 * std::max(1, int(std::ceil(part.depth)));
    const auto corners = item.corners();
    for (int i = 0; i <= across; ++i) {
        const auto a = mix(corners[0], corners[1], float(i) / across);
        const auto b = mix(corners[3], corners[2], float(i) / across);
        for (int j = 0; j <= along; ++j) {
            const auto p = mix(a, b, float(j) / along);
            if (city.roadGap(p) < FRONTAGE_GAP_road || city.junctionGap(p) < .2f ||
                city.inBuilding(p, item.y))
                return false;
            const auto surface = city.surfaceAt(p);
            const bool pavement = surface == Feature::Walk;
            const bool bicycle = item.part == &bike && city.roadGap(p) >= PAVEMENT_CLEAR;
            const bool forbidden = surface && !(pavement && (onWalk || bicycle || hanging));
            if (forbidden || (onWalk && !pavement))
                return false;
            if (!hanging && item.part != &shutter && std::abs(city.walkingHeight(p, false) - item.y) > .115f)
                return false;
        }
    }
    return true;
}
void Layout::install(Item item) {
    const auto c = item.corners();
    Box box;
    for (auto p : c)
        box.add(p);
    occupied.add(int(city.furniture.size()), box.lo, box.hi);
    city.furniture.push_back(item);
}

namespace {
// The bare lot is lowered to hide the terrain through the carriageway.
// Transfer the surveyed sidewalk level only across a short, clear entrance.
void alignToWalk(City& city, Item& item, const Grid& occupied) {
    const bool vehicle = item.part == &sedan || item.part == &bike || item.part == &kei;
    if (vehicle || item.overhead() || item.part == &shutter || city.surfaceAt(item.p))
        return;
    const auto edge = item.p + item.front * (item.part->depth * .5f);
    const auto side = left(item.front) * (item.width() * .5f);
    constexpr int samples = 30;
    for (int j = 1; j <= samples; ++j) {
        const float reach = j * .05f;
        const auto p = edge + item.front * reach;
        const auto surface = city.surfaceAt(p);
        if (surface && *surface != Feature::Walk)
            return;
        if (!surface)
            continue;
        const float y = city.walkingHeight(p, false);
        const float rise = y - item.y;
        if (rise < .08f || rise > .72f)
            return;
        auto entrance = item;
        entrance.p = edge + item.front * (reach * .5f);
        Part slab = *item.part;
        slab.depth = reach;
        entrance.part = &slab;
        bool overlap = false;
        const float diagonal = .5f * std::hypot(item.width(), reach);
        if (!city.street.free(entrance.p, diagonal + .08f))
            return;
        occupied.visit(entrance.p, .5f * (item.width() + reach), [&](int id) {
            const auto& neighbor = city.furniture[id];
            if (&neighbor != &item && !neighbor.overhead())
                overlap |= overlaps(entrance, neighbor);
        });
        if (overlap)
            return;
        for (int s : {-1, 0, 1}) {
            for (int k = j; k >= 1; k -= 2) {
                const auto q = edge + side * s + item.front * (k * .05f);
                const auto kind = city.surfaceAt(q);
                const bool forbidden = kind && *kind != Feature::Walk;
                if (forbidden || city.roadGap(q) < FRONTAGE_GAP_road || city.nearCut(q) ||
                    city.inBuilding(q, y) || !city.kerbs.clear(q, .05f))
                    return;
            }
        }
        item.rise = rise;
        item.apron = reach;
        item.y = y;
        return;
    }
}
} // namespace
void alignFrontages(City& city) {
    city.aprons = Grid(8);
    Grid occupied(8);
    for (size_t i = 0; i < city.furniture.size(); ++i) {
        const auto& item = city.furniture[i];
        const float radius = .5f * (item.width() + item.part->depth);
        const Point pad{radius, radius};
        occupied.add(int(i), item.p - pad, item.p + pad);
    }
    for (auto& item : city.furniture)
        if (item.rise == 0)
            alignToWalk(city, item, occupied);
    for (size_t i = 0; i < city.furniture.size(); ++i) {
        const auto& item = city.furniture[i];
        if (item.rise <= 0)
            continue;
        const float radius = .5f * (item.baseDepth() + item.width());
        const Point pad{radius, radius};
        city.aprons.add(int(i), item.baseCenter() - pad, item.baseCenter() + pad);
    }
}

void furnish(City& city, const Catalog& catalog) {
    city.aprons = Grid(8);
    Layout layout(city, catalog);
    layout.stationFacilities();
    Frontages(layout).build();
    layout.guardRails();
    alignFrontages(city);
    for (const auto& item : city.furniture) {
        if (!item.solid())
            continue;
        const auto c = item.corners();
        for (size_t i = 0; i < c.size(); ++i)
            city.addWall(c[i], c[(i + 1) % 4], item.y - item.rise - .15f, item.y + item.part->height,
                         item.struckAs());
    }
}
} // namespace tokyo::kerbside
