#include "Rooftops.hpp"
#include "City.hpp"
#include "DeckCuts.hpp"
#include "FacadeRules.hpp"
#include <chrono>
#include <dispatch/dispatch.h>
#include <unordered_map>
#include <unordered_set>

namespace tokyo::rooftop {
namespace {
// JavaScript's Math.round: halves go up. Why not std::round: it takes -2.5 to -3, the Web's to -2, and the
// roof's corners and the rows' counts would come out a step apart.
double jsRound(double v) {
    return std::floor(v + .5);
}
// A corner to the centimetre as one whole number (rooftopPlan.ts corner).
int64_t corner(double x, double z) {
    constexpr double offset = 1 << 25, shift = double(int64_t(1) << 26);
    return int64_t((jsRound(x * 100) + offset) * shift + (jsRound(z * 100) + offset));
}
const double STRAIGHT = STRAIGHT_DEG * std::numbers::pi / 180;
const double REFERENCE_X = std::cos(REFERENCE_ANGLE), REFERENCE_Z = std::sin(REFERENCE_ANGLE);
double towardsReference(double dx, double dz) {
    return dx * REFERENCE_X + dz * REFERENCE_Z;
}
bool listed(std::span<const std::string_view> names, std::string_view name) {
    return std::find(names.begin(), names.end(), name) != names.end();
}
// The shape from the level triangles at its top, as roofShapeSteps reads one building: the area, and the
// edges only one triangle has, in the order the triangles first gave them (a Map's order in the Web's).
std::optional<Shape> shapeOf(std::span<const Triangle> faces, Point origin) {
    double high = -1e30, base = 1e30;
    for (const auto& face : faces)
        for (const float y : face.y) {
            high = std::max(high, double(y));
            base = std::min(base, double(y));
        }
    Shape shape{high, base, 0, {}};
    const double floor = high - ROOF_BAND;
    std::unordered_map<int64_t, int> numbers;
    const auto numberOf = [&](int64_t key) {
        const auto [it, added] = numbers.try_emplace(key, int(numbers.size()));
        return it->second;
    };
    // Each edge's place in `found` by its corners' numbers; a second triangle with it empties the place.
    std::unordered_map<int64_t, size_t> seen;
    vector<std::optional<Edge>> found;
    for (const auto& face : faces) {
        const bool isAtTop = face.y[0] > floor && face.y[1] > floor && face.y[2] > floor;
        if (!isAtTop)
            continue;
        const auto local = [&](int k) {
            return std::array<double, 2>{double(face.p[size_t(k)].x) - double(origin.x),
                                         double(face.p[size_t(k)].z) - double(origin.z)};
        };
        const auto [ax, az] = local(0);
        const auto [bx, bz] = local(1);
        const auto [cx, cz] = local(2);
        const double twice = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        const bool isFlat = std::abs(twice) > 1e-3;
        if (!isFlat)
            continue;
        shape.area += std::abs(twice) / 2;
        // Round the triangle with its inside on the left.
        const std::array<double, 6> ring =
            twice > 0 ? std::array{ax, az, bx, bz, cx, cz} : std::array{ax, az, cx, cz, bx, bz};
        for (size_t e = 0; e < 3; ++e) {
            const double px = ring[e * 2], pz = ring[e * 2 + 1];
            const double qx = ring[((e + 1) % 3) * 2], qz = ring[((e + 1) % 3) * 2 + 1];
            const int from = numberOf(corner(px, pz)), to = numberOf(corner(qx, qz));
            if (from == to)
                continue;
            const int64_t key = int64_t(std::min(from, to)) * (int64_t(1) << 20) + std::max(from, to);
            const auto [it, added] = seen.try_emplace(key, found.size());
            if (added)
                found.emplace_back(Edge{px, pz, qx, qz});
            else
                found[it->second].reset();
        }
    }
    for (const auto& edge : found)
        if (edge)
            shape.edges.push_back(*edge);
    const bool hasRoof = shape.area > 1 && shape.edges.size() >= 3;
    if (!hasRoof)
        return std::nullopt;
    return shape;
}
// How far the way a → b → c turns at b (−π…π, + = towards the inside: a convex corner).
using Corner = std::array<double, 2>;
double turnAt(Corner a, Corner b, Corner c) {
    const double turn = std::atan2(c[1] - b[1], c[0] - b[0]) - std::atan2(b[1] - a[1], b[0] - a[0]);
    return std::atan2(std::sin(turn), std::cos(turn));
}
// The first point of `wall` and those after it, but its last, where it leaves the straight line.
vector<Corner> bends(std::span<const Corner> wall) {
    const auto a = wall.front(), b = wall.back();
    const double span = std::hypot(b[0] - a[0], b[1] - a[1]);
    const double length = span != 0 ? span : 1;
    size_t at = 0;
    double far = BOW;
    for (size_t i = 1; i + 1 < wall.size(); ++i) {
        const double off =
            std::abs((wall[i][0] - a[0]) * (b[1] - a[1]) - (wall[i][1] - a[1]) * (b[0] - a[0])) / length;
        if (off <= far)
            continue;
        at = i;
        far = off;
    }
    const bool isStraight = at == 0;
    if (isStraight)
        return {a};
    auto out = bends(wall.subspan(0, at + 1));
    const auto rest = bends(wall.subspan(at));
    out.insert(out.end(), rest.begin(), rest.end());
    return out;
}
vector<Side> ringSides(const vector<Corner>& ring) {
    const size_t n = ring.size();
    // roofSides passes closed rings of three corners and more; a shorter one has no side to stand along.
    const bool isRing = n >= 3;
    if (!isRing)
        return {};
    vector<size_t> ends;
    for (size_t i = 0; i < n; ++i)
        if (std::abs(turnAt(ring[(i + n - 1) % n], ring[i], ring[(i + 1) % n])) >= STRAIGHT)
            ends.push_back(i);
    // A round tower has no corner at all: every point of it counts.
    if (ends.size() < 3) {
        ends.resize(n);
        std::iota(ends.begin(), ends.end(), size_t(0));
    }
    vector<Corner> kept;
    for (size_t k = 0; k < ends.size(); ++k) {
        const size_t from = ends[k], to = ends[(k + 1) % ends.size()];
        const size_t count = (to + n - from) % n;
        vector<Corner> wall;
        for (size_t i = 0; i <= count; ++i)
            wall.push_back(ring[(from + i) % n]);
        const auto points = bends(wall);
        kept.insert(kept.end(), points.begin(), points.end());
    }
    const size_t m = kept.size();
    vector<Side> sides;
    for (size_t i = 0; i < m; ++i) {
        const auto a = kept[i], b = kept[(i + 1) % m];
        const double length = std::hypot(b[0] - a[0], b[1] - a[1]);
        sides.push_back({a[0], a[1], length, (b[0] - a[0]) / length, (b[1] - a[1]) / length,
                         turnAt(kept[(i + m - 1) % m], a, b), turnAt(a, b, kept[(i + 2) % m])});
    }
    return sides;
}
struct Direction {
    double ux = 1, uz = 0;
};
// The direction of the longest side, the same whatever order and way round the sides come in.
Direction mainDirection(std::span<const Side> sides) {
    double longest = 0;
    for (const auto& s : sides)
        longest = std::max(longest, s.length);
    vector<Direction> ways;
    for (const auto& s : sides) {
        if (s.length < longest - SAME_LENGTH)
            continue;
        const bool isBackward = towardsReference(s.dx, s.dz) < 0;
        ways.push_back(isBackward ? Direction{-s.dx, -s.dz} : Direction{s.dx, s.dz});
    }
    if (ways.empty())
        return {};
    auto best = ways.front();
    for (const auto& way : ways)
        if (towardsReference(way.ux, way.uz) > towardsReference(best.ux, best.uz) + 1e-4)
            best = way;
    return best;
}
const double ROW_GAP = ROW_ROOM_gap, AISLE = ROW_ROOM_aisle;
int triesAcross(double half) {
    return int(std::min(TRIES, std::max(1., std::floor((half * 2) / TRY_STEP))));
}
struct Placed {
    Rect rect;
    double gap;
    Part part;
};
struct Near {
    double x, z;
};
using Scale = std::array<double, 3>;

// One roof's things (rooftopPlan.ts RoofPlanner), step for step: the same draws in the same order give
// the Web's places.
class Planner {
    const Shape& shape;
    const Rule& rules;
    uint32_t seed;
    vector<Local> items;
    vector<Placed> placed;
    std::optional<vector<Side>> sides;
    double ux = 1, uz = 0, cx = 0, cz = 0, hu = 0, hv = 0;

    double draw(int k) const { return random(seed, k); }
    Near point(double u, double v) const { return {cx + u * ux - v * uz, cz + u * uz + v * ux}; }
    bool isFree(const Rect& rect, Part part, double gap, double margin = ROOFTOP_GAP_edge) const {
        for (const auto& p : placed) {
            const bool isRowMate = p.part == part;
            if (!areApart(p.rect, rect, isRowMate ? ROW_GAP - PLACING_rowSlack : std::max(p.gap, gap)))
                return false;
        }
        return isRectOnRoof(shape.edges, rect, margin);
    }
    const Local& put(Part part, const Rect& rect, double gap, Scale scale) {
        placed.push_back({rect, gap, part});
        return items.emplace_back(
            Local{part, rect.x, shape.y, rect.z, rect.ux, rect.uz, scale[0], scale[1], scale[2]});
    }
    std::optional<Local> seat(Part part, double su, double sv, double gap, Scale scale = {1, 1, 1},
                              std::optional<Near> near = std::nullopt) {
        const auto target = near.value_or(point(su * hu, sv * hv));
        const auto& size = spec(part);
        const double hx = (size.x * scale[0]) / 2, hz = (size.z * scale[2]) / 2;
        const int nu = triesAcross(hu), nv = triesAcross(hv);
        std::optional<Rect> best;
        double bestAt = std::numeric_limits<double>::infinity();
        for (int i = 0; i <= nu; ++i)
            for (int j = 0; j <= nv; ++j) {
                const auto [x, z] = point(hu * ((2. * i) / nu - 1), hv * ((2. * j) / nv - 1));
                const double at = std::hypot(x - target.x, z - target.z);
                // Two places as near as each other: the first in the roof's own axes.
                if (at > bestAt - 1e-6)
                    continue;
                for (const bool isTurned : {false, true}) {
                    const double rx = isTurned ? -uz : ux, rz = isTurned ? ux : uz;
                    // The front (+Z is (−uz, ux)) looks at the middle of the roof, where there is room.
                    const bool isFacing = (cx - x) * -rz + (cz - z) * rx >= 0;
                    const Rect rect{x, z, isFacing ? rx : -rx, isFacing ? rz : -rz, hx, hz};
                    if (!isFree(rect, part, gap))
                        continue;
                    best = rect;
                    bestAt = at;
                    break;
                }
            }
        if (!best)
            return std::nullopt;
        return put(part, *best, gap, scale);
    }
    vector<Local> addRooms(double su, double sv) {
        vector<Local> found;
        if (rules.room == Rule::Room::none)
            return found;
        const bool isMachine = rules.room == Rule::Room::machine;
        const vector<Part> kinds = isMachine ? vector{Part::machine, Part::stair} : vector{Part::stair};
        for (const auto kind : kinds) {
            const auto& size = spec(kind);
            const double most = std::sqrt((shape.area * PENTHOUSE_SHARE) / rules.rooms / (size.x * size.z));
            const double scale =
                std::min(ROOM_SCALE_most, most) * (PLACING_roomLeast + PLACING_roomRange * draw(12));
            const bool isTooSmall = scale < ROOM_SCALE_least;
            if (isTooSmall)
                continue;
            const double height = std::min(ROOM_SCALE_high, std::max(ROOM_SCALE_low, scale));
            for (int k = 0; k < rules.rooms; ++k) {
                const double side = k == 0 ? 1 : -1;
                if (const auto room =
                        seat(kind, su * side, sv * side, ROOFTOP_GAP_room, {scale, height, scale}))
                    found.push_back(*room);
            }
            if (!found.empty())
                return found;
        }
        return found;
    }
    // 高置水槽: on top of the 塔屋 (for the head) or beside it.
    void addTank(const Local* room, double su, double sv) {
        const bool isOnTop = room && draw(13) < TANK_ON_ROOM;
        if (!isOnTop) {
            const auto near = room ? std::optional<Near>(Near{room->x, room->z}) : std::nullopt;
            seat(Part::tank, su, -sv, ROOFTOP_GAP_tank, {1, 1, 1}, near);
            return;
        }
        const bool isMachine = room->part == Part::machine;
        const auto& size = spec(room->part);
        // Over the tall part of a machine room, across a stair's head.
        const double along = isMachine ? -size.x * PLACING_tankAlong * room->sx : 0;
        items.push_back({Part::tank, room->x + room->ux * along, room->y + size.y * room->sy,
                         room->z + room->uz * along, -room->uz, room->ux, 1, 1, 1});
    }
    void addRow(Part part, int count, double su, double sv, double gap) {
        if (count == 0)
            return;
        const auto& size = spec(part);
        const double w = size.x, d = size.z;
        const double margin = ROOFTOP_GAP_edge + PLACING_rowMargin;
        const double pitchU = w + ROW_GAP, pitchV = d + AISLE;
        const int cols = int(std::floor((hu * 2 - margin * 2 + ROW_GAP) / pitchU));
        const int rows = int(std::floor((hv * 2 - margin * 2 + AISLE) / pitchV));
        int left = count, tries = 0;
        for (int r = 0; r < rows; ++r)
            for (int c = 0; c < cols; ++c) {
                const bool isDone = left == 0 || tries++ > ROW_TRIES;
                if (isDone)
                    return;
                const auto [x, z] =
                    point(su * (hu - margin - w / 2 - c * pitchU), sv * (hv - margin - d / 2 - r * pitchV));
                const Rect rect{x, z, -sv * ux, -sv * uz, w / 2, d / 2};
                if (!isFree(rect, part, gap))
                    continue;
                put(part, rect, gap, {1, 1, 1});
                --left;
            }
    }
    // The bare frame of a 屋上広告 along one of the long sides, its front out over the edge (never past it).
    void addBillboard() {
        const auto& size = spec(Part::billboard);
        vector<Side> long_;
        for (const auto& s : sides.value_or(vector<Side>{}))
            if (s.length >= BILLBOARD_ON_edge)
                long_.push_back(s);
        // The Web's toSorted: the longer first, sides within SAME_LENGTH by the reference direction. Kept
        // stable by inserting each after the ones it does not come before.
        const auto before = [](const Side& a, const Side& b) {
            const bool isLonger = std::abs(a.length - b.length) > SAME_LENGTH;
            return isLonger ? b.length - a.length < 0
                            : towardsReference(b.dx, b.dz) - towardsReference(a.dx, a.dz) < 0;
        };
        vector<Side> sorted;
        for (const auto& s : long_) {
            auto at = sorted.end();
            while (at != sorted.begin() && before(s, *(at - 1)))
                --at;
            sorted.insert(at, s);
        }
        if (sorted.size() > 3)
            sorted.resize(3);
        if (sorted.empty())
            return;
        const size_t first = size_t(std::floor(draw(14) * double(sorted.size())));
        // Behind the 手すり, which may run along any side.
        const double inside = ROOFTOP_INSET_rail + PLACING_billboardInside;
        const double inset = size.z / 2 + inside + PLACING_billboardBack;
        for (size_t k = 0; k < sorted.size(); ++k) {
            const auto& s = sorted[(first + k) % sorted.size()];
            const double nx = -s.dz, nz = s.dx;
            const double x = s.ax + (s.dx * s.length) / 2 + nx * inset;
            const double z = s.az + (s.dz * s.length) / 2 + nz * inset;
            // +Z is (−uz, ux) and must look out: (−nx, −nz).
            const Rect rect{x, z, -nz, nx, size.x / 2, size.z / 2};
            if (!isFree(rect, Part::billboard, ROOFTOP_GAP_billboard, inside))
                continue;
            put(Part::billboard, rect, ROOFTOP_GAP_billboard, {1, 1, 1});
            return;
        }
    }
    void addAlong(Part part, const Side& s, double inset, double from, double to) {
        const double module = spec(part).x;
        // A parapet is one box however long; the 手すり keeps its posts about a module apart.
        const int pieces = part == Part::parapet ? 1 : std::max(1, int(jsRound((to - from) / module)));
        const double length = (to - from) / pieces;
        const double nx = -s.dz, nz = s.dx;
        for (int k = 0; k < pieces; ++k) {
            const double t = from + length * (k + .5);
            items.push_back({part, s.ax + s.dx * t + nx * inset, shape.y, s.az + s.dz * t + nz * inset, s.dx,
                             s.dz, length / module, 1, 1});
        }
    }
    void addParapet() {
        const double out = ROOFTOP_INSET_parapet, thick = spec(Part::parapet).z;
        // How far from a corner the box starts: past a concave one by the thickness, to meet the next
        // side's; at a convex one where its corner nearest the next wall is `out` from it.
        const auto startAt = [&](double turn) {
            const bool isConcave = turn <= 0;
            if (isConcave)
                return -(out + thick);
            const double depth = turn > std::numbers::pi / 2 ? out + thick : out;
            return (out - depth * std::cos(turn)) / std::max(std::sin(turn), .05);
        };
        for (const auto& s : sides.value_or(vector<Side>{})) {
            const auto isOver = [&](double t, double depth) {
                return isOverRoof(shape.edges, s.ax + s.dx * t - s.dz * depth,
                                  s.az + s.dz * t + s.dx * depth);
            };
            // Past a concave corner of a jog narrower than the box there is no roof to stand on.
            const auto isPastRoof = [&](double t) {
                return !isOver(t, out + .01) || !isOver(t, out + thick - .01);
            };
            double from = startAt(s.turnA);
            double to = s.length - startAt(s.turnB);
            if (from < 0 && isPastRoof(from + .01))
                from = 0;
            if (to > s.length && isPastRoof(to - .01))
                to = s.length;
            const bool isTooShort = to - from < PLACING_parapetLeast;
            if (isTooShort)
                continue;
            addAlong(Part::parapet, s, out + thick / 2, from, to);
        }
    }
    void addRail() {
        const double inset = ROOFTOP_INSET_rail;
        for (const auto& s : sides.value_or(vector<Side>{})) {
            // The line set in by `inset` is shorter at a convex corner and longer at a concave one.
            const double from = inset * std::tan(s.turnA / 2);
            const double to = s.length - inset * std::tan(s.turnB / 2);
            const bool isTooShort = to - from < PLACING_railLeast;
            if (isTooShort)
                continue;
            const Rect rect{s.ax + (s.dx * (from + to)) / 2 - s.dz * inset,
                            s.az + (s.dz * (from + to)) / 2 + s.dx * inset,
                            s.dx,
                            s.dz,
                            (to - from) / 2,
                            spec(Part::rail).z / 2};
            // A neck of roof narrower than two insets: the line would leave it on the other side.
            if (!isRectOnRoof(shape.edges, rect, PLACING_railMargin))
                continue;
            addAlong(Part::rail, s, inset, from, to);
        }
    }

  public:
    Planner(const Shape& roof, const Rule& rule, uint32_t buildingSeed)
        : shape(roof), rules(rule), seed(buildingSeed), sides(roofSides(roof.edges)) {
        const auto direction = mainDirection(sides ? std::span<const Side>(*sides) : std::span<const Side>{});
        ux = direction.ux;
        uz = direction.uz;
        double u0 = std::numeric_limits<double>::infinity(), u1 = -u0, v0 = u0, v1 = -u0;
        for (const auto& e : shape.edges) {
            const double u = e.ax * ux + e.az * uz, v = -e.ax * uz + e.az * ux;
            u0 = std::min(u0, u);
            u1 = std::max(u1, u);
            v0 = std::min(v0, v);
            v1 = std::max(v1, v);
        }
        const double mu = (u0 + u1) / 2, mv = (v0 + v1) / 2;
        cx = mu * ux - mv * uz;
        cz = mu * uz + mv * ux;
        hu = (u1 - u0) / 2;
        hv = (v1 - v0) / 2;
    }
    vector<Local> edging() {
        addParapet();
        if (rules.rail)
            addRail();
        return std::move(items);
    }
    vector<Local> things() {
        // Corners of the roof's box the groups start from: the 塔屋 at one, the machines at another.
        const double su = draw(10) < .5 ? -1 : 1;
        const double sv = draw(11) < .5 ? -1 : 1;
        if (rules.billboard)
            addBillboard();
        const auto rooms = addRooms(su, sv);
        if (rules.tank)
            addTank(rooms.empty() ? nullptr : &rooms.front(), su, sv);
        if (rules.cubicle)
            seat(Part::cubicle, -su, sv, ROOFTOP_GAP_cubicle);
        addRow(Part::cooling, rules.cooling, -su, -sv, ROOFTOP_GAP_cooling);
        addRow(Part::acLarge, rules.acLarge, su, -sv, ROOFTOP_GAP_ac);
        addRow(Part::acSmall, rules.acSmall, -su, -sv, ROOFTOP_GAP_ac);
        return std::move(items);
    }
};
} // namespace

double random(uint32_t seed, int k) {
    return district::draw(seed, uint32_t(k + 0x7f1));
}
Kind kindOf(std::string_view usage, double tallM) {
    for (const auto& [label, kind] : KINDS)
        if (label == usage)
            return kind;
    const bool isLow = tallM < UNKNOWN_LOW;
    return isLow ? Kind::shopHouse : Kind::office;
}
int storeysOf(const Facts& facts) {
    const double recorded = facts.storeys > 0 ? facts.tallM / facts.storeys : 0;
    const bool isBelievable = recorded >= double(district::STOREY_BELIEVED_M[0]) &&
                              recorded <= double(district::STOREY_BELIEVED_M[1]);
    return isBelievable ? facts.storeys : std::max(1, int(jsRound(facts.tallM / district::TEXTURE_STOREY_M)));
}
bool mayCarryRoofSign(double tallM, std::string_view zone) {
    const double height = spec(Part::billboard).y;
    const double top = listed(CAPPED_ZONES, zone) ? ROOF_SIGN_TOP_residential : ROOF_SIGN_TOP_other;
    return height <= tallM * ROOF_SIGN_RATIO && tallM + height <= top;
}
Rule rule(const Facts& facts, double roofM2, uint32_t seed) {
    const auto kind = kindOf(facts.usage, facts.tallM);
    if (kind == Kind::house)
        return {};
    const bool isTallEnough = facts.tallM >= ROOFTOP_MIN_height && roofM2 >= ROOFTOP_MIN_area;
    const bool isLowWide = (kind == Kind::shops || kind == Kind::works) &&
                           facts.tallM >= ROOFTOP_LOW_WIDE_height && roofM2 >= ROOFTOP_LOW_WIDE_area;
    const bool isBare = !isTallEnough && !isLowWide;
    if (isBare)
        return {};
    const auto draw = [&](int k) { return random(seed, k); };
    const auto& share = ROOFTOP_SHARE[size_t(kind)];
    const int storeys = storeysOf(facts);
    const double floorM2 = storeys * roofM2;
    const bool hasRoom = storeys >= ROOFTOP_NEEDS_room && draw(1) < share.room;
    const auto& machine = spec(Part::machine);
    const bool isMachineFitting = machine.x * machine.z <= roofM2 * PENTHOUSE_SHARE;
    const bool isMachine = hasRoom && storeys >= MACHINE_ROOM_STOREYS && isMachineFitting;

    const bool isCooled = facts.tallM >= COOLING_FROM_height && floorM2 >= COOLING_FROM_floor;
    const bool hasCooling = isCooled && draw(2) < share.cooling;
    const int cooling =
        hasCooling ? int(std::min(COOLING_FROM_most, std::max(1., jsRound(floorM2 / COOLING_FROM_floor))))
                   : 0;

    // A flat's 室外機 stands on its own balcony, not on the roof.
    const bool isAcOnRoof = kind != Kind::flats;
    const bool isLargeAc = isAcOnRoof && floorM2 >= AC_MOST_largeFrom && kind != Kind::shopHouse;
    const auto banks = [&](double per, double most) {
        return std::min(most, std::max(1., jsRound(floorM2 / per)));
    };
    // A central plant (冷却塔) leaves the 室外機 only some of the floors.
    const double left = cooling > 0 ? AC_BESIDE_COOLING : 1;

    Rule out;
    out.acLarge = isLargeAc ? int(std::ceil(banks(AC_FLOOR_M2_large, AC_MOST_large) * left)) : 0;
    out.acSmall = isAcOnRoof && !isLargeAc ? int(banks(AC_FLOOR_M2_small, AC_MOST_small)) : 0;
    const bool isSignZone = listed(SIGN_ZONES, facts.zone);
    const bool isSignHeight = facts.tallM >= BILLBOARD_ON_from && facts.tallM <= BILLBOARD_ON_to;
    out.billboard =
        isSignZone && isSignHeight && mayCarryRoofSign(facts.tallM, facts.zone) && draw(3) < share.billboard;
    out.room = hasRoom ? (isMachine ? Rule::Room::machine : Rule::Room::stair) : Rule::Room::none;
    out.rooms = hasRoom ? (isMachine && roofM2 >= TWO_ROOMS_FROM ? 2 : 1) : 0;
    out.tank = storeys >= ROOFTOP_NEEDS_tank && draw(4) < share.tank;
    out.cubicle = floorM2 >= ROOFTOP_NEEDS_cubicle && draw(5) < share.cubicle;
    out.cooling = cooling;
    out.rail = draw(6) < share.rail;
    out.parapet = true;
    return out;
}

std::optional<Shape> roofShape(std::span<const Triangle> faces, Point origin) {
    return shapeOf(faces, origin);
}
std::optional<Shape> roofShape(const Building& building, Point origin) {
    if (!building.faces.empty())
        return shapeOf(building.faces, origin);
    // A footprint's block: its walls' ring at its top, turned so that the roof is on the left.
    Shape shape{building.top, building.bottom, 0, {}};
    double twice = 0;
    for (const auto& [a, b] : building.walls) {
        const double ax = double(a.x) - origin.x, az = double(a.z) - origin.z;
        const double bx = double(b.x) - origin.x, bz = double(b.z) - origin.z;
        shape.edges.push_back({ax, az, bx, bz});
        twice += ax * bz - bx * az;
    }
    const bool isClockwise = twice < 0;
    if (isClockwise)
        for (auto& e : shape.edges)
            e = {e.bx, e.bz, e.ax, e.az};
    shape.area = std::abs(twice) / 2;
    const bool hasRoof = shape.area > 1 && shape.edges.size() >= 3;
    if (!hasRoof)
        return std::nullopt;
    return shape;
}
bool isOverRoof(std::span<const Edge> edges, double x, double z) {
    bool isIn = false;
    for (const auto& [ax, az, bx, bz] : edges) {
        const bool isCrossing = (az > z) != (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax;
        if (isCrossing)
            isIn = !isIn;
    }
    return isIn;
}
bool isRectOnRoof(std::span<const Edge> edges, const Rect& rect, double margin) {
    const double hx = rect.hx + margin, hz = rect.hz + margin;
    for (const auto& edge : edges) {
        const double ax = edge.ax - rect.x, az = edge.az - rect.z;
        const double bx = edge.bx - rect.x, bz = edge.bz - rect.z;
        // The edge in the rectangle's own axes, cut to its two bands (Liang–Barsky).
        const double p = ax * rect.ux + az * rect.uz, q = -ax * rect.uz + az * rect.ux;
        const double dp = bx * rect.ux + bz * rect.uz - p, dq = -bx * rect.uz + bz * rect.ux - q;
        double from = 0, to = 1;
        for (const auto [s, d, h] : {std::array{p, dp, hx}, std::array{q, dq, hz}}) {
            const bool isParallel = std::abs(d) < 1e-9;
            if (isParallel) {
                if (std::abs(s) >= h)
                    to = -1;
                continue;
            }
            const double a = (-h - s) / d, b = (h - s) / d;
            from = std::max(from, std::min(a, b));
            to = std::min(to, std::max(a, b));
        }
        const bool isInside = from < to;
        if (isInside)
            return false;
    }
    return isOverRoof(edges, rect.x, rect.z);
}
bool areApart(const Rect& a, const Rect& b, double gap) {
    const double dx = b.x - a.x, dz = b.z - a.z;
    const double cos = std::abs(a.ux * b.ux + a.uz * b.uz);
    const double sin = std::abs(a.ux * b.uz - a.uz * b.ux);
    return std::abs(dx * a.ux + dz * a.uz) >= a.hx + b.hx * cos + b.hz * sin + gap - 1e-9 ||
           std::abs(-dx * a.uz + dz * a.ux) >= a.hz + b.hx * sin + b.hz * cos + gap - 1e-9 ||
           std::abs(dx * b.ux + dz * b.uz) >= b.hx + a.hx * cos + a.hz * sin + gap - 1e-9 ||
           std::abs(-dx * b.uz + dz * b.ux) >= b.hz + a.hx * sin + a.hz * cos + gap - 1e-9;
}
std::optional<vector<Side>> roofSides(std::span<const Edge> edges) {
    std::unordered_map<int64_t, vector<size_t>> next;
    for (size_t e = 0; e < edges.size(); ++e)
        next[corner(edges[e].ax, edges[e].az)].push_back(e);
    vector<Side> sides;
    vector<bool> used(edges.size(), false);
    for (size_t start = 0; start < edges.size(); ++start) {
        if (used[start])
            continue;
        vector<Corner> ring;
        std::optional<size_t> e = start;
        while (e && !used[*e]) {
            used[*e] = true;
            ring.push_back({edges[*e].ax, edges[*e].az});
            const auto it = next.find(corner(edges[*e].bx, edges[*e].bz));
            std::optional<size_t> following;
            if (it != next.end())
                for (const size_t k : it->second)
                    if (!used[k] || k == start) {
                        following = k;
                        break;
                    }
            e = following;
        }
        const bool isClosed = e == start && ring.size() >= 3;
        if (!isClosed)
            return std::nullopt;
        const auto ringed = ringSides(ring);
        sides.insert(sides.end(), ringed.begin(), ringed.end());
    }
    return sides;
}
Rect rectOf(const Local& item) {
    const auto& size = spec(item.part);
    return {item.x, item.z, item.ux, item.uz, (size.x * item.sx) / 2, (size.z * item.sz) / 2};
}
vector<Local> things(const Shape& shape, const Facts& facts, uint32_t seed) {
    const auto plan = rule(facts, shape.area, seed);
    if (!plan.parapet)
        return {};
    return Planner(shape, plan, seed).things();
}
vector<Local> edging(const Shape& shape, const Facts& facts, uint32_t seed) {
    const auto plan = rule(facts, shape.area, seed);
    if (!plan.parapet)
        return {};
    return Planner(shape, plan, seed).edging();
}

uint32_t seedOf(const Building& building) {
    return building.record.seed ? building.record.seed : seedAt(building.box.center());
}
Facts factsOf(const Building& building) {
    const auto& record = building.record;
    const auto zone = record.zoneIndex < std::size(district::zones) ? district::zones[record.zoneIndex]
                                                                    : std::string_view{};
    return {record.usage ? record.usage->label : std::string_view{}, zone, record.storeys,
            double(building.top) - double(building.bottom)};
}
bool standsIntoDeck(float soffit, float road, float foot, float top) {
    return top > soffit - float(ROOFTOP_DECK_GAP_under) && foot < road + float(ROOFTOP_DECK_GAP_over);
}

namespace {
// A building the plan reads, and what it stood on its roof (Item::hidden judged, not yet left out by
// its distance).
struct Roof {
    size_t index;
    Point origin;
    float radius;
    Facts facts;
    uint32_t seed;
    bool read = false;
    vector<Item> items;
};
// The decks' cut points lie up to DECK_POINT_GAP apart (deckCuts.ts): a part asks this much round itself.
constexpr auto deckPointGap = float(DECK_POINT_GAP);
void standOn(Roof& roof, const City& city, const DeckCuts& cuts) {
    const auto& b = city.buildings[roof.index];
    const auto shape = roofShape(b, roof.origin);
    if (!shape)
        return;
    roof.read = true;
    auto facts = roof.facts;
    facts.tallM = shape->y - shape->base;
    auto local = things(*shape, facts, roof.seed);
    const auto edges = edging(*shape, facts, roof.seed);
    local.insert(local.end(), edges.begin(), edges.end());
    const auto origin = roof.origin;
    // Judged for the whole roof before any is left out by its distance: the tank on a 塔屋 goes with it.
    const auto decks = local.empty() ? vector<DeckCut>{} : cuts.near(origin, roof.radius + deckPointGap);
    bool isRoomHidden = false;
    for (const auto& item : local) {
        const auto& part = spec(item.part);
        const auto rect = rectOf(item);
        const float foot = float(item.y), top = float(item.y + part.y * item.sy);
        const auto beside = [&](Point p, float gap) {
            const double dx = double(p.x) - origin.x - rect.x, dz = double(p.z) - origin.z - rect.z;
            return std::abs(dx * rect.ux + dz * rect.uz) <= rect.hx + gap &&
                   std::abs(-dx * rect.uz + dz * rect.ux) <= rect.hz + gap;
        };
        bool isInDeck = std::any_of(decks.begin(), decks.end(), [&](const DeckCut& cut) {
            return beside(cut.p, deckPointGap) && standsIntoDeck(cut.soffit, cut.road, foot, top);
        });
        // A railway's viaduct too: no building is cut under it (DeckCuts.cpp cuts under the expressway),
        // so a roof just under its girder would carry a 塔屋 through the track. Along the part's middle
        // line a metre or so apart: a パラペット is as long as its wall.
        const int steps = std::max(1, int(std::ceil(rect.hx * 2)));
        for (int k = 0; k <= steps && !isInDeck; ++k) {
            const double t = rect.hx * (2. * k / steps - 1);
            const Point at = origin + Point{float(rect.x + rect.ux * t), float(rect.z + rect.uz * t)};
            const float reach = RailSpan::halfWidth + float(rect.hz);
            city.spans.visit(at, reach, [&](int r) {
                const auto& rail = city.rails[size_t(r)];
                const auto q = nearest(at, rail.a, rail.b);
                const float height = rail.height(q);
                isInDeck = isInDeck || (distance(at, q) < reach &&
                                        standsIntoDeck(height - RailSpan::depth, height, foot, top));
            });
        }
        const bool isOnRoom = item.part == Part::tank && item.y > shape->y + .01;
        const bool isHidden = isInDeck || (isOnRoom && isRoomHidden);
        // The 塔屋 comes before the tank on it: the tank goes with it, or it would float.
        isRoomHidden = isRoomHidden || (isHidden && (item.part == Part::stair || item.part == Part::machine));
        roof.items.push_back({item.part, origin + Point{float(item.x), float(item.z)},
                              Point{float(item.ux), float(item.uz)}, float(item.y),
                              F3{float(item.sx), float(item.sy), float(item.sz)}, roof.seed,
                              uint32_t(roof.index), isHidden});
    }
}
struct Work {
    vector<Roof>& roofs;
    const City& city;
    const DeckCuts& cuts;
};
} // namespace

void plan(City& city, const DeckCuts& cuts) {
    const auto began = std::chrono::steady_clock::now();
    // A part stands within its reach of a camera up to this far from the centre: the City is built again
    // once the car is recentreDistance off, round a point up to 84 m ahead of it (Platform.cpp).
    constexpr float moveOn = recentreDistance + 92;
    float farthest = 0;
    for (const auto& part : PARTS)
        farthest = std::max(farthest, float(part.reach));
    city.rooftops.clear();
    std::unordered_set<uint32_t> seen;
    vector<Roof> roofs;
    int twins = 0;
    for (size_t index = 0; index < city.buildings.size(); ++index) {
        const auto& b = city.buildings[index];
        const bool isStructure = b.open || b.canopy;
        if (isStructure)
            continue;
        const auto size = b.box.hi - b.box.lo;
        const float radius = .5f * std::hypot(size.x, size.z);
        const Point origin = b.box.center();
        const bool isFar = distance(origin, city.center) > farthest + moveOn + radius;
        if (isFar)
            continue;
        const auto facts = factsOf(b);
        // A low roof (under ROOFTOP_LOW_WIDE, which no rule carries anything below) and a 戸建て are most
        // of the town's small buildings: left before their faces are read.
        const bool isLow = facts.tallM < ROOFTOP_LOW_WIDE_height;
        if (isLow || kindOf(facts.usage, facts.tallM) == Kind::house)
            continue;
        const auto seed = seedOf(b);
        // The same building from two tiles: the Web keeps one copy, so does the Mac (the first).
        if (!seen.insert(seed).second) {
            ++twins;
            continue;
        }
        roofs.push_back({index, origin, radius, facts, seed});
    }
    // Each roof on its own core: a roof's plan reads the City and writes only its own Roof. Why not one
    // after the other: 秋葉原's 6,500 roofs took 380 ms so, and the API's loads wait for the City.
    Work work{roofs, city, cuts};
    dispatch_apply_f(roofs.size(), dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), &work,
                     [](void* context, size_t i) {
                         auto& job = *static_cast<Work*>(context);
                         standOn(job.roofs[i], job.city, job.cuts);
                     });
    std::array<int, partCount> counts{};
    int read = 0, planned = 0, hidden = 0;
    for (const auto& roof : roofs) {
        read += int(roof.read);
        planned += int(!roof.items.empty());
        for (const auto& item : roof.items) {
            const bool isInReach = distance(item.p, city.center) <= float(spec(item.part).reach) + moveOn;
            if (!isInReach)
                continue;
            ++counts[size_t(item.part)];
            hidden += int(item.hidden);
            city.rooftops.push_back(item);
        }
    }
    Json items = Json::object();
    for (size_t i = 0; i < partCount; ++i)
        items[string(PARTS[i].name)] = counts[i];
    log("rooftops_planned", {{"buildings", roofs.size() + size_t(twins)},
                             {"roofsRead", read},
                             {"roofsPlanned", planned},
                             {"roofTwins", twins},
                             {"roofParts", items},
                             {"roofPartsHidden", hidden},
                             {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                std::chrono::steady_clock::now() - began)
                                                .count()}});
}
} // namespace tokyo::rooftop
