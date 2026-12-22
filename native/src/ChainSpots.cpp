#include "ChainSpots.hpp"
#include "City.hpp"
#include "KerbsideRules.hpp"
#include "LawRules.hpp"
#include <chrono>

namespace tokyo::chain {
namespace {
const PoleSize& sizeOf(Kind kind) {
    return kind == Kind::park ? POLE_SIZE_park : kind == Kind::fuel ? POLE_SIZE_fuel : POLE_SIZE_conv;
}
// Along a wall, right of its outward normal (chainSpotsPlan.ts sameWall: rx = nz, rz = −nx).
Point rightOf(Point n) {
    return {n.z, -n.x};
}
// The street through s's centreline point along its t, as seen from `o`; none when `o` is on it.
std::optional<Near> seenFrom(Point o, const Near& s) {
    const float a = dot(o - s.p, s.t);
    const Point q = s.p + s.t * a;
    const float dist = distance(o, q);
    const bool onIt = dist < s.half * SEEN_FROM_halfShare || dist < SEEN_FROM_least;
    if (onIt)
        return std::nullopt;
    Near seen = s;
    seen.p = q;
    seen.n = (o - q) / dist;
    seen.dist = dist;
    return seen;
}
// No other street's 幅員 between s's kerb and the point.
bool isOpenTo(const Near& s, const Probe& probe) {
    for (int k = 0;; ++k) {
        const float d = s.half + OPEN_TO_from + float(k) * OPEN_TO_step;
        if (d >= s.dist - OPEN_TO_short)
            return true;
        if (probe.isRoad(s.p + s.n * d))
            return false;
    }
}
// Whether the wall through `w` with outward normal `n` is there `off` along it at height `y`.
bool sameWall(const Probe& probe, Point w, float y, Point n, float off) {
    const Point from = w + rightOf(n) * off + n * PLANE_BACK;
    const auto hit = probe.wall(from, y, -n, PLANE_BACK + SAME_PLANE);
    return hit && std::abs(hit->d - PLANE_BACK) <= SAME_PLANE;
}
// The widest front whose two ends are on the same wall plane as the middle.
std::optional<float> frontWidth(const Probe& probe, Point w, Point n, float y) {
    for (const float width : FRONT_WIDTHS) {
        const bool isFlat =
            sameWall(probe, w, y, n, -width / 2 + END_IN) && sameWall(probe, w, y, n, width / 2 - END_IN);
        if (isFlat)
            return width;
    }
    return std::nullopt;
}
vector<Part> storeFront(const Brand& brand, Point w, float g, Point n, float width) {
    Part band{.p = w + n * (BAND_depth / 2),
              .y = g + BAND_bottom,
              .w = width,
              .h = BAND_height,
              .d = BAND_depth,
              .front = n,
              .colour = brand.ground,
              .face = Cell::band,
              .glow = brand.glow};
    // The glass front: the lit shop seen through it, a hand's breadth off the wall.
    Part glass{.p = w + n * GLASS_out,
               .y = g + GLASS_foot,
               .w = width - GLASS_inset,
               .h = BAND_bottom - GLASS_underBand,
               .d = GLASS_depth,
               .front = n,
               .colour = GREY,
               .face = Cell::strip,
               .glow = GLASS_glow};
    // Under the glass, down into the ground: on a slope the ground falls away from the middle.
    Part skirt{.p = w + n * GLASS_out,
               .y = g - GLASS_sunk,
               .w = width - GLASS_inset,
               .h = GLASS_skirt,
               .d = GLASS_depth,
               .front = n,
               .colour = DARK};
    return {band, glass, skirt};
}
Plan skipped(Skip why) {
    return {Built::none, why, {}, {}};
}
// Why poleAt stood nothing: a Web rule that a place farther off the street may pass (a post near), one
// it cannot (another street there, no street at the kerb, a wall or a roof between: farther off is in
// the building), or the Mac's foot guard alone where the Web would have stood the sign.
enum class Refused { rule, stop, guard };
struct Tried {
    // A pole sign, or a skipped plan where the ground is unknown; none where it may not stand.
    std::optional<Plan> plan;
    Refused why = Refused::rule;
};
Tried refused(Refused why) {
    return {std::nullopt, why};
}
// A pole sign at `p` beside street `s` (poleAt). `macOnly`: a place the Web never tries (AWAY_MOST),
// kept off a crossing's head as well.
Tried poleAt(const Brand& brand, Point p, const Near& s, const Probe& probe, Kind kind,
             bool macOnly = false) {
    const auto g = probe.groundAt(p);
    if (!g)
        return {skipped(Skip::noGround)};
    if (probe.isRoad(p))
        return refused(Refused::stop);
    if (probe.isCrowded(p))
        return refused(Refused::rule);
    // Nothing built between the kerb and the pole (a wall flush with the street), level with the pole.
    const float out = dot(p - s.p, s.n) - std::max(0.f, s.half - POLE_CHECK_inKerb);
    const Point kerb = p - s.n * out;
    // The street really runs there (a street seen from afar is taken as straight: it may bend or end).
    if (!probe.isRoad(kerb))
        return refused(Refused::stop);
    const float toPole = distance(p, kerb);
    if (probe.wall(kerb, *g + POLE_CHECK_wall, s.n, toPole + POLE_CHECK_past))
        return refused(Refused::stop);
    // Not inside a building (a wall right at the kerb: the ray above starts inside it and sees no face).
    if (probe.roofOver(p, *g + POLE_CHECK_roof))
        return refused(Refused::stop);
    // The face spans across the street (towards the building behind): clear of any wall there.
    const auto& size = sizeOf(kind);
    const float faceY = *g + size.pole - size.face / 2;
    const float reach = size.face / 2 + FACE_CLEAR;
    const bool behind = probe.wall(p, faceY, s.n, reach) ||
                        probe.roofOver(p + s.n * reach, *g + size.pole - size.face - size.panel);
    if (behind)
        return refused(Refused::stop);
    auto parts = poleParts(brand, p, *g, s.t, kind);
    const bool fits = std::all_of(parts.begin(), parts.end(), [&](const Part& part) {
        return part.solid ? probe.fits(part) : !probe.inBuilding(part);
    });
    if (!fits)
        return refused(Refused::guard);
    // Why only at the Mac's own places: the Web's stand where the Web's do, and it keeps them off no
    // crossing; a place farther off the street came to the waiting pedestrians' corner (秋葉原 3629).
    const bool atCrossing = macOnly && std::any_of(parts.begin(), parts.end(), [&](const Part& part) {
                                return part.solid && probe.atCrossing(part);
                            });
    if (atCrossing)
        return refused(Refused::rule);
    return {Plan{Built::pole, Skip::none, std::move(parts), -s.n}};
}
bool stands(const Tried& tried) {
    return tried.plan && tried.plan->built != Built::none;
}
// Mac only, once the foot guard alone refused a place the Web's rules let a pole sign stand: how far
// past the Web's place it is tried farther off the street (m). Why not the Web's places alone: the
// guard keeps the foot off PLATEAU's carriageway, which runs wider than the GSI 幅員 the Web judges by,
// and dropped about 4 in 10 of the pole signs at 秋葉原・芝公園・御徒町 (11 of 27 car parks) with a free
// lot beside the asphalt. Why not farther: a sign this far back from the street is a lot's or a
// forecourt's, past it the place is someone else's; a wall or a roof stops it nearer.
constexpr float AWAY_MOST = 5;
// The Web's places along the kerb `from` in, each farther off the street a KERB_INSET_least step at a
// time, up to AWAY_MOST, until another street, a wall or a roof stops it (poleAt's own checks).
std::optional<Plan> awayFromKerb(const Brand& brand, const Near& s, const Probe& probe, Kind kind, float from,
                                 const vector<float>& alongs) {
    const int steps = int(std::floor(AWAY_MOST / KERB_INSET_least + .5f));
    for (const float along : alongs)
        for (int k = 1; k <= steps; ++k) {
            const Point p = s.p + s.t * along + s.n * (s.half + from + float(k) * KERB_INSET_least);
            auto tried = poleAt(brand, p, s, probe, kind, true);
            if (stands(tried)) {
                tried.plan->guard = Guard::moved;
                return std::move(tried.plan);
            }
            if (tried.why == Refused::stop)
                break;
        }
    return std::nullopt;
}
// How far in from street s's 幅員 a kerb pole sign stands (poleAtKerb).
float kerbInset(const Near& s) {
    return std::min(KERB_INSET_most, std::max(KERB_INSET_least, s.dist - s.half));
}
// A pole sign just inside the kerb, square to the street, level with the place along the street.
// `guarded`: the guard alone already refused a place the caller tried, which the Web would have taken;
// `away`: whether to try the places farther off the street here (planPark tries its lot first).
Plan poleAtKerb(const Brand& brand, const Near& s, const Probe& probe, Kind kind, bool guarded = false,
                bool away = true) {
    const bool isFar = s.dist - s.half > FAR_FROM_KERB && kind != Kind::park;
    if (isFar)
        return skipped(Skip::far);
    const float inset = kerbInset(s);
    // Level with the place, else a little along the street either way (a lamp or a post in the way).
    for (const float along : KERB_SLIDE) {
        const Point p = s.p + s.t * along + s.n * (s.half + inset);
        auto tried = poleAt(brand, p, s, probe, kind);
        if (tried.plan)
            return std::move(*tried.plan);
        guarded |= tried.why == Refused::guard;
    }
    if (!guarded)
        return skipped(Skip::noRoom);
    const vector<float> alongs(std::begin(KERB_SLIDE), std::end(KERB_SLIDE));
    if (auto moved = away ? awayFromKerb(brand, s, probe, kind, inset, alongs) : std::nullopt)
        return std::move(*moved);
    auto none = skipped(Skip::noRoom);
    none.guard = Guard::dropped;
    return none;
}
Plan planStore(const Brand& brand, Point o, const Near& s, const Probe& probe) {
    const auto g0 = probe.groundAt(o);
    if (!g0)
        return skipped(Skip::noGround);
    // From just inside the kerb, out towards the store.
    const float start = std::max(0.f, s.half - STORE_PROBE_inKerb);
    const Point from = s.p + s.n * start;
    const float reach = std::max(WALL_REACH, s.dist - start + STORE_PROBE_past);
    const auto hit = probe.wall(from, *g0 + STORE_PROBE_eye, s.n, reach);
    const bool facesStreet = hit && dot(hit->n, s.n) < -STORE_PROBE_facing;
    if (facesStreet) {
        const Point w = from + s.n * hit->d;
        const float g = probe.groundAt(w + hit->n * STORE_PROBE_ground).value_or(*g0);
        const auto width = frontWidth(probe, w, hit->n, g + STORE_PROBE_eye);
        const bool isTallEnough = sameWall(probe, w, g + BAND_bottom + BAND_height, hit->n, 0);
        if (width && isTallEnough)
            return {Built::front, Skip::none, storeFront(brand, w, g, hit->n, *width), hit->n};
    }
    return poleAtKerb(brand, s, probe, Kind::conv);
}
Point ringMiddle(const Ring& ring) {
    Point sum;
    for (const auto p : ring)
        sum += p;
    return sum / float(ring.size());
}
Plan planPark(const Brand& brand, const Ring& ring, const Near& s, const Probe& probe) {
    if (ring.empty())
        return poleAtKerb(brand, s, probe, Kind::park);
    // The lot's corner or edge point nearest the street, then a little in towards the lot's middle.
    std::optional<Point> best;
    float bestD = std::numeric_limits<float>::infinity();
    const int steps = int(LOT_EDGE_steps);
    for (size_t i = 0; i < ring.size(); ++i) {
        const Point a = ring[i], b = ring[(i + 1) % ring.size()];
        for (int k = 0; k <= steps; ++k) {
            const Point p = a + (b - a) * (float(k) / float(steps));
            const auto near = probe.street(p, STREET_REACH);
            if (near && near->dist < bestD) {
                best = p;
                bestD = near->dist;
            }
        }
    }
    if (!best)
        return skipped(Skip::far);
    const auto near = probe.street(*best, STREET_REACH);
    if (!near)
        return skipped(Skip::far);
    const Point c = ringMiddle(ring);
    const float d = distance(c, *best);
    const float len = d > 0 ? d : 1;
    const float step = std::min(LOT_EDGE_inward, len / 2);
    const Point p = *best + (c - *best) / len * step;
    auto tried = poleAt(brand, p, *near, probe, Kind::park);
    if (tried.plan)
        return std::move(*tried.plan);
    auto plan = poleAtKerb(brand, s, probe, Kind::park, tried.why == Refused::guard, false);
    // Mac only (AWAY_MOST): once the guard alone refused the Web's places, the lot before the kerb's
    // places farther off the street: farther in towards its middle a LOT_EDGE_inward step at a time,
    // within the lot and no farther than its middle nor AWAY_MOST.
    if (plan.guard != Guard::dropped)
        return plan;
    const float most = std::min(len, AWAY_MOST);
    for (int k = 2; float(k) * LOT_EDGE_inward <= most; ++k) {
        const Point q = *best + (c - *best) / len * (float(k) * LOT_EDGE_inward);
        if (!inside(q, ring))
            continue;
        auto in = poleAt(brand, q, *near, probe, Kind::park, true);
        if (stands(in)) {
            in.plan->guard = Guard::moved;
            return std::move(*in.plan);
        }
        if (in.why == Refused::stop)
            break;
    }
    const vector<float> alongs(std::begin(KERB_SLIDE), std::end(KERB_SLIDE));
    if (auto moved = awayFromKerb(brand, s, probe, Kind::park, kerbInset(s), alongs))
        return std::move(*moved);
    return plan;
}
// Points over a canopy no more than CANOPY_STEP apart, its edges included.
vector<Point> canopyPoints(const CanopyRect& r) {
    const Point n{-r.t.z, r.t.x};
    const int along = std::max(1, int(std::ceil(r.length / CANOPY_STEP)));
    const int across = std::max(1, int(std::ceil(r.depth / CANOPY_STEP)));
    vector<Point> points;
    for (int i = 0; i <= along; ++i)
        for (int j = 0; j <= across; ++j) {
            const float a = (float(i) / float(along) - .5f) * r.length;
            const float b = (float(j) / float(across) - .5f) * r.depth;
            points.push_back(r.p + r.t * a + n * b);
        }
    return points;
}
struct Front {
    vector<Part> parts;
    float along = 0, width = 0;
};
// The chain's band along the top of the low building PLATEAU has at the station, on its wall facing
// the street level with the place. Not on a tall building.
std::optional<Front> stationFront(const Brand& brand, Point o, const Near& s, const Probe& probe) {
    const float along = dot(o - s.p, s.t);
    const float start = std::max(0.f, s.half - STORE_PROBE_inKerb);
    const Point from = s.p + s.t * along + s.n * start;
    const auto g0 = probe.groundAt(from + s.n * STORE_PROBE_lot);
    if (!g0)
        return std::nullopt;
    const auto hit = probe.wall(from, *g0 + STORE_PROBE_eye, s.n, STATION_WALL_REACH);
    if (!hit || dot(hit->n, s.n) > -STORE_PROBE_facing)
        return std::nullopt;
    const Point w = from + s.n * hit->d;
    const float g = probe.groundAt(w + hit->n * STORE_PROBE_ground).value_or(*g0);
    // The wall's top: the last height the same plane is still there. Why the heights summed in double
    // as the Web's loop does: the sum overshoots most + STEP_UP before reaching it, so the Web's last
    // height is most itself plus its rounding, and a wall reaching it is a tall building's (too high).
    double top = 0, y = double(STATION_TOP_least) - STEP_UP;
    while (y <= double(STATION_TOP_most) + STEP_UP && sameWall(probe, w, g + float(y), hit->n, 0)) {
        top = y;
        y += STEP_UP;
    }
    if (top < STATION_TOP_least || top > STATION_TOP_most)
        return std::nullopt;
    const float bottom = float(top) - CANOPY_roof;
    const auto width = frontWidth(probe, w, hit->n, g + bottom + CANOPY_roof / 2);
    if (!width)
        return std::nullopt;
    Part band{.p = w + hit->n * (BAND_depth / 2),
              .y = g + bottom,
              .w = *width,
              .h = CANOPY_roof,
              .d = BAND_depth,
              .front = hit->n,
              .colour = brand.ground,
              .face = Cell::band,
              .glow = BAND_GLOW * brand.glow};
    return Front{{band}, dot(w - s.p, s.t), *width};
}
Plan planStation(const Brand& brand, Point o, const Ring& ring, const Near& s, const Probe& probe) {
    if (s.dist - s.half > FAR_FROM_KERB)
        return skipped(Skip::far);
    auto rect = canopyRect(o, ring, s);
    const auto g = rect ? probe.groundAt(rect->p) : std::nullopt;
    if (rect && g) {
        const auto isClear = [&](const CanopyRect& r) {
            const auto points = canopyPoints(r);
            const bool open = std::all_of(points.begin(), points.end(), [&](Point p) {
                return !probe.isRoad(p) && !probe.roofOver(p, *g + STATION_clear);
            });
            const auto parts = canopyParts(brand, r, *g);
            return open && std::all_of(parts.begin(), parts.end(),
                                       [&](const Part& part) { return !part.solid || probe.fits(part); });
        };
        if (!isClear(*rect)) {
            // Once smaller, round the same middle.
            auto smaller = *rect;
            smaller.length *= STATION_shrink;
            smaller.depth *= STATION_shrink;
            const bool fits =
                smaller.length >= CANOPY_least[0] && smaller.depth >= CANOPY_least[1] && isClear(smaller);
            rect = fits ? std::optional(smaller) : std::nullopt;
        }
    } else
        rect.reset();
    const bool hasCanopy = rect && g;
    // PLATEAU often has the station already (its canopy or shop as a block): its band on that.
    const auto front = hasCanopy ? std::nullopt : stationFront(brand, o, s, probe);
    // The price sign at the kerb past the canopy's or the band's ends (not hiding the name), else round
    // the point.
    const auto ends = [](float mid, float half) {
        return vector<float>{mid + half + STATION_nearEnd, mid - half - STATION_nearEnd,
                             mid + half + STATION_farEnd, mid - half - STATION_farEnd};
    };
    const float here = dot(o - s.p, s.t);
    vector<float> alongs;
    if (hasCanopy) {
        alongs = ends(dot(rect->p - s.p, s.t), rect->length / 2);
        alongs.push_back(here);
    } else {
        if (front)
            alongs = ends(front->along, front->width / 2);
        for (const float d : SIGN_SLIDE)
            alongs.push_back(here + d);
    }
    vector<Part> sign;
    bool guarded = false;
    for (const float along : alongs) {
        const Point p = s.p + s.t * along + s.n * (s.half + STATION_inset);
        auto tried = poleAt(brand, p, s, probe, Kind::fuel);
        if (stands(tried)) {
            sign = std::move(tried.plan->parts);
            break;
        }
        guarded |= !tried.plan && tried.why == Refused::guard;
    }
    // Mac only (AWAY_MOST): the same places farther off the street once the guard alone refused one.
    auto guard = Guard::none;
    if (sign.empty() && guarded) {
        auto moved = awayFromKerb(brand, s, probe, Kind::fuel, STATION_inset, alongs);
        guard = moved ? Guard::moved : Guard::dropped;
        if (moved)
            sign = std::move(moved->parts);
    }
    if (!hasCanopy) {
        if (front) {
            auto parts = front->parts;
            parts.insert(parts.end(), sign.begin(), sign.end());
            return {Built::front, Skip::none, std::move(parts), -s.n, guard};
        }
        if (!sign.empty())
            return {Built::pole, Skip::none, std::move(sign), -s.n, guard};
        // The Web's "no-ground" here needs a canopy without ground, which it has already dropped.
        auto none = skipped(Skip::covered);
        none.guard = guard;
        return none;
    }
    auto parts = canopyParts(brand, *rect, *g);
    parts.insert(parts.end(), sign.begin(), sign.end());
    return {Built::canopy, Skip::none, std::move(parts), -s.n, guard};
}
} // namespace

std::array<Point, 4> Part::corners() const {
    const Point f = unit(front), r = rightOf(f) * (w * .5f), a = f * (d * .5f);
    return {p + r + a, p - r + a, p - r - a, p + r - a};
}
int Chains::find(const string& id) const {
    for (size_t i = 0; i < brands.size(); ++i)
        if (brands[i].id == id)
            return int(i);
    return -1;
}
float artGlow(unsigned v) {
    const float luma =
        (LUMA_r * float((v >> 16) & 255) + LUMA_g * float((v >> 8) & 255) + LUMA_b * float(v & 255)) / 255;
    return luma > WHITE_ART_luma ? WHITE_ART_glow : 1;
}
vector<Near> stationStreets(Point o, const Ring& outline, const Near& nearest, const Probe& probe) {
    vector<Point> seeds(outline.begin(), outline.end());
    const int directions = int(LOOK_DIRECTIONS);
    for (const float r : STATION_LOOK)
        for (int k = 0; k < directions; ++k) {
            const float a = float(k) * 2 * pi / float(directions);
            seeds.push_back(o + Point{std::cos(a), std::sin(a)} * r);
        }
    vector<Near> found{nearest};
    for (const auto seed : seeds) {
        const auto s = probe.street(seed, STREET_REACH);
        if (!s)
            continue;
        const auto seen = seenFrom(o, *s);
        if (!seen || seen->dist - seen->half > FAR_FROM_KERB)
            continue;
        const bool isSame = std::any_of(found.begin(), found.end(), [&](const Near& f) {
            return std::abs(dot(f.t, seen->t)) > SAME_STREET_parallel &&
                   std::abs(f.half - seen->half) < SAME_STREET_half &&
                   std::abs(dot(seen->p - f.p, Point{-f.t.z, f.t.x})) < SAME_STREET_across;
        });
        if (isSame || !isOpenTo(*seen, probe))
            continue;
        found.push_back(*seen);
    }
    const auto score = [](const Near& s) {
        return s.half * 2 - WIDTH_PER_GAP * std::max(0.f, s.dist - s.half);
    };
    std::stable_sort(found.begin(), found.end(),
                     [&](const Near& a, const Near& b) { return score(a) > score(b); });
    return found;
}
std::optional<CanopyRect> canopyRect(Point o, const Ring& ring, const Near& s) {
    const auto toA = [&](Point p) { return dot(p - s.p, s.t); };
    const auto toN = [&](Point p) { return dot(p - s.p, s.n); };
    const float kerb = s.half + FORECOURT;
    float a0, a1, n0, n1;
    if (!ring.empty()) {
        float aLo = 1e9f, aHi = -1e9f, nLo = 1e9f, nHi = -1e9f;
        for (const auto p : ring) {
            aLo = std::min(aLo, toA(p));
            aHi = std::max(aHi, toA(p));
            nLo = std::min(nLo, toN(p));
            nHi = std::max(nHi, toN(p));
        }
        a0 = aLo + CANOPY_margin;
        a1 = aHi - CANOPY_margin;
        n0 = std::max(nLo + CANOPY_margin, kerb);
        n1 = nHi - CANOPY_margin;
    } else {
        const float a = toA(o);
        a0 = a - CANOPY_length / 2;
        a1 = a + CANOPY_length / 2;
        n0 = std::max(kerb, toN(o) - CANOPY_depth / 2);
        n1 = n0 + CANOPY_depth;
    }
    const float length = std::min(CANOPY_most[0], a1 - a0);
    const float depth = std::min(CANOPY_most[1], n1 - n0);
    if (length < CANOPY_least[0] || depth < CANOPY_least[1])
        return std::nullopt;
    const float a = (a0 + a1) / 2;
    const float n = n0 + depth / 2;
    return CanopyRect{s.p + s.t * a + s.n * n, s.t, length, depth};
}
vector<Part> poleParts(const Brand& brand, Point p, float g, Point t, Kind kind) {
    const auto& size = sizeOf(kind);
    const float top = size.pole;
    vector<Part> parts{
        {.p = p,
         .y = g,
         .w = POLE_PARTS_pole,
         .h = top - size.face / 2,
         .d = POLE_PARTS_pole,
         .front = t,
         .colour = GREY,
         .solid = true},
        {.p = p,
         .y = g + top - size.face,
         .w = size.face,
         .h = size.face,
         .d = POLE_PARTS_face,
         .front = t,
         .colour = brand.ground,
         .face = Cell::pole,
         .back = Cell::pole,
         .glow = brand.glow},
        {.p = p,
         .y = g + top - size.face - size.panel - POLE_PARTS_gap,
         .w = size.face,
         .h = size.panel,
         .d = POLE_PARTS_panel,
         .front = t,
         .colour = DARK,
         .face = Cell::panel,
         .back = Cell::panel,
         .glow = PANEL_GLOW},
    };
    if (kind == Kind::park)
        // The pay machine beside the pole, its face to the street side.
        parts.push_back({.p = p + t * PAY_MACHINE_aside,
                         .y = g,
                         .w = PAY_MACHINE_w,
                         .h = PAY_MACHINE_h,
                         .d = PAY_MACHINE_d,
                         .front = {-t.z, t.x},
                         .colour = brand.ground,
                         .solid = true});
    return parts;
}
vector<Part> canopyParts(const Brand& brand, const CanopyRect& r, float g) {
    const Point n{-r.t.z, r.t.x};
    // The roof faces the street: its front is the side towards it.
    vector<Part> parts{{.p = r.p,
                        .y = g + CANOPY_under,
                        .w = r.length,
                        .h = CANOPY_roof,
                        .d = r.depth,
                        .front = -n,
                        .colour = PALE,
                        .face = Cell::band,
                        .back = Cell::band,
                        .sides = Cell::band,
                        .glow = BAND_GLOW * brand.glow,
                        .underGlow = CANOPY_UNDER_GLOW}};
    const bool isLong = r.length >= CANOPY_PARTS_long;
    const bool isDeep = r.depth >= CANOPY_PARTS_deep;
    const vector<float> pillarsA =
        isLong ? vector<float>{-CANOPY_PARTS_pillarAlong, CANOPY_PARTS_pillarAlong} : vector<float>{0};
    const vector<float> pillarsN =
        isDeep ? vector<float>{-CANOPY_PARTS_pillarAcross, CANOPY_PARTS_pillarAcross} : vector<float>{0};
    for (const float fa : pillarsA)
        for (const float fn : pillarsN)
            parts.push_back({.p = r.p + r.t * (fa * r.length) + n * (fn * r.depth),
                             .y = g,
                             .w = CANOPY_PARTS_pillar,
                             .h = CANOPY_under,
                             .d = CANOPY_PARTS_pillar,
                             .front = r.t,
                             .colour = PALE,
                             .solid = true});
    // Islands along the street between the pillars' rows, a pump on each.
    const vector<float> islands =
        isLong ? vector<float>{-CANOPY_PARTS_islandAt, CANOPY_PARTS_islandAt} : vector<float>{0};
    for (const float fa : islands) {
        const Point at = r.p + r.t * (fa * r.length);
        parts.push_back({.p = at,
                         .y = g,
                         .w = CANOPY_PARTS_islandW,
                         .h = CANOPY_PARTS_islandH,
                         .d = CANOPY_PARTS_islandD,
                         .front = r.t,
                         .colour = ISLAND,
                         .solid = true});
        parts.push_back({.p = at,
                         .y = g + CANOPY_PARTS_islandH,
                         .w = CANOPY_PARTS_pumpW,
                         .h = CANOPY_PARTS_pumpH,
                         .d = CANOPY_PARTS_pumpD,
                         .front = n,
                         .colour = brand.ground,
                         .solid = true});
    }
    return parts;
}
Plan planSpot(const Brand& brand, Point o, const Ring& outline, const Probe& probe) {
    const auto street = probe.street(o, STREET_REACH);
    if (!street)
        return skipped(Skip::noStreet);
    if (brand.kind == Kind::conv)
        return planStore(brand, o, *street, probe);
    if (brand.kind == Kind::park)
        return planPark(brand, outline, *street, probe);
    // A station faces the widest street it is on, not a back lane that happens to be nearer.
    // The best street's canopy; else the first street's that has room for one; else the best one's sign.
    vector<Plan> plans;
    for (const auto& s : stationStreets(o, outline, *street, probe)) {
        auto plan = planStation(brand, o, outline, s, probe);
        if (plan.built == Built::canopy)
            return plan;
        plans.push_back(std::move(plan));
    }
    for (auto& plan : plans)
        if (plan.built != Built::none)
            return std::move(plan);
    return std::move(plans.front());
}

namespace {
// What the plan reads of a City: its ground streets, buildings, ground and posts.
class CityProbe final : public Probe {
    const City& city;
    // The Web's graph.nearest: a street on the ground (roadClass.ts isOnGround: level 0, no bridge,
    // tunnel or viaduct). Why not Kerbside's !closed() too: the closures follow the hour, and a City
    // rebuilt at the next hour would move a sign.
    static bool onGround(const Road& road) {
        return road.layer() == 0 && !road.deck && !road.bridge && !road.tunnel && !road.underground;
    }
    struct Found {
        const Road* road = nullptr;
        Point q;
        float dist = 0;
    };
    Found nearestStreet(Point p, float reach) const {
        Found best;
        float bestD = reach;
        city.graph.edges.visit(p, reach, [&](int i) {
            const auto& road = city.graph.roads[size_t(i)];
            if (!onGround(road))
                return;
            const Point q = nearest(p, road.a, road.b);
            const float d = distance(p, q);
            const bool nearer = d < bestD || (!best.road && d <= reach);
            if (!nearer)
                return;
            best = {&road, q, d};
            bestD = d;
        });
        return best;
    }

  public:
    explicit CityProbe(const City& c) : city(c) {}
    std::optional<Near> street(Point p, float reach) const override {
        const auto found = nearestStreet(p, reach);
        if (!found.road)
            return std::nullopt;
        const Point t = found.road->direction();
        // Towards the point; on the centreline itself, the left side (the Web's lateral ≥ 0).
        const Point n = found.dist > ON_CENTRELINE ? (p - found.q) / found.dist : Point{t.z, -t.x};
        return Near{found.q, t, n, found.road->envelope() * .5f, found.dist};
    }
    bool isRoad(Point p) const override {
        const auto found = nearestStreet(p, ROAD_REACH);
        return found.road && found.dist < found.road->envelope() * .5f;
    }
    std::optional<float> groundAt(Point p) const override { return city.surfaceHeight(p); }
    bool isCrowded(Point p) const override { return !city.street.free(p, FURNITURE_CLEAR); }
    std::optional<WallHit> wall(Point from, float y, Point dir, float reach) const override {
        std::optional<WallHit> best;
        const auto consider = [&](float t, Point n) {
            const bool hits = t >= 0 && t <= reach && (!best || t < best->d);
            if (!hits)
                return;
            if (dot(n, dir) > 0)
                n = -n;
            best = WallHit{t, n};
        };
        // Where the ray meets the plan segment a..c, along it.
        const auto meet = [&](Point a, Point c) -> std::optional<float> {
            const Point edge = c - a;
            const float denominator = cross(dir, edge);
            if (std::abs(denominator) < 1e-9f)
                return std::nullopt;
            const Point offset = a - from;
            const float u = cross(offset, dir) / denominator;
            if (u < 0 || u > 1)
                return std::nullopt;
            return cross(offset, edge) / denominator;
        };
        vector<int> seen;
        city.buildingGrid.visit(from + dir * (reach * .5f), reach * .5f + 1, [&](int index) {
            if (std::find(seen.begin(), seen.end(), index) != seen.end())
                return;
            seen.push_back(index);
            const auto& b = city.buildings[size_t(index)];
            // Within the building's height: a 無壁舎 over a street is a slab up in the air (openOverStreet
            // raised its bottom), which a ray under it passes, as the Web's collider; any other 無壁舎 is a
            // solid block in both editions, the station canopy PLATEAU has whose top the band hangs on.
            const bool walled = b.bottom - 1 <= y && y <= b.top;
            // A ray from inside a building sees none of its faces, as the Web's collider ray.
            const auto roof = b.roofAt(from);
            const bool isInside = roof && *roof >= y;
            if (!walled || isInside)
                return;
            if (b.faces.empty()) {
                for (const auto& [a, c] : b.walls)
                    if (const auto t = meet(a, c))
                        consider(*t, unit(Point{(c - a).z, -(c - a).x}));
                return;
            }
            // The faces cut level with the ray, as the Web's collider ray meets the drawn mesh. Why not the
            // walls' outline: Tiles.cpp keeps only the faces it reads as upright, and PLATEAU leans some a
            // few cm (台東区), which left the store with no wall to hang its band on. A foot a little over
            // the ray (up to the 1 m `walled` lets in) is cut just over it.
            const float level = std::max(y, b.bottom + .01f);
            for (const auto& tri : b.faces) {
                std::array<Point, 2> cut;
                int ends = 0;
                for (int k = 0; k < 3 && ends < 2; ++k) {
                    const int j = (k + 1) % 3;
                    const bool spans = (tri.y[k] > level) != (tri.y[j] > level);
                    if (!spans)
                        continue;
                    const float f = (level - tri.y[k]) / (tri.y[j] - tri.y[k]);
                    cut[size_t(ends++)] = tri.p[k] + (tri.p[j] - tri.p[k]) * f;
                }
                if (ends < 2)
                    continue;
                const auto t = meet(cut[0], cut[1]);
                if (!t)
                    continue;
                // The face's own slant, as the Web's hit normal: its plan part.
                const Point u = tri.p[1] - tri.p[0], v = tri.p[2] - tri.p[0];
                const float uy = tri.y[1] - tri.y[0], vy = tri.y[2] - tri.y[0];
                const float nx = uy * v.z - u.z * vy, ny = u.z * v.x - u.x * v.z, nz = u.x * vy - uy * v.x;
                const float size = std::sqrt(nx * nx + ny * ny + nz * nz);
                if (size < 1e-9f)
                    continue;
                consider(*t, Point{nx, nz} / size);
            }
        });
        return best;
    }
    bool roofOver(Point p, float above) const override {
        bool hit = false;
        city.buildingGrid.visit(p, 0, [&](int index) {
            const auto roof = city.buildings[size_t(index)].roofAt(p);
            hit = hit || (roof && *roof > above);
        });
        return hit;
    }
    // Whether a part's foot (its rectangle) reaches into a building: the building's foot under the part's
    // top, one of its faces over the rectangle (a separating axis or none) higher than the part's foot.
    // Why the rectangle and not its middle and corners: a building's corner reaches between them.
    bool reachesInto(const Part& part) const {
        constexpr float margin = .01f;
        const Point f = unit(part.front), r = rightOf(f);
        const auto overlaps = [&](const std::array<Point, 3>& tri) {
            const std::array<Point, 5> axes{f, r, left(unit(tri[1] - tri[0])), left(unit(tri[2] - tri[1])),
                                            left(unit(tri[0] - tri[2]))};
            return std::all_of(axes.begin(), axes.end(), [&](Point axis) {
                const float middle = dot(part.p, axis);
                const float half =
                    std::abs(dot(f, axis)) * part.d * .5f + std::abs(dot(r, axis)) * part.w * .5f;
                const float lo = std::min({dot(tri[0], axis), dot(tri[1], axis), dot(tri[2], axis)});
                const float hi = std::max({dot(tri[0], axis), dot(tri[1], axis), dot(tri[2], axis)});
                return hi > middle - half + margin && lo < middle + half - margin;
            });
        };
        const auto corners = part.corners();
        bool hit = false;
        const float reach = .5f * std::hypot(part.w, part.d);
        city.buildingGrid.visit(part.p, reach, [&](int index) {
            const auto& b = city.buildings[size_t(index)];
            const bool level = b.bottom < part.y + part.h - margin && b.top > part.y + margin;
            if (hit || !level)
                return;
            if (b.faces.empty()) {
                hit = b.covers(part.p) ||
                      std::any_of(corners.begin(), corners.end(), [&](Point p) { return b.covers(p); });
                return;
            }
            hit = std::any_of(b.faces.begin(), b.faces.end(), [&](const Triangle& tri) {
                const bool edgeOn = std::abs(cross(tri.p[1] - tri.p[0], tri.p[2] - tri.p[0])) < 1e-4f;
                const bool over = std::max({tri.y[0], tri.y[1], tri.y[2]}) > part.y + margin;
                return !edgeOn && over && overlaps(tri.p);
            });
        });
        return hit;
    }
    // The foot of a part cars hit: off the surveyed carriageway and junctions, the water, the lanes, the
    // kerb cuts and the cuts' edges, out of buildings and clear of the posts' feet. Why here and not in
    // the Web: it has no surveyed carriageway or 歩道 to ask, and judges a sign on the GSI 幅員 alone,
    // which the PLATEAU fit narrows here; nor does it ask the water, which stood a canopy's pillars in
    // 古川 under the expressway at 一の橋 (siteId 4977), as UtilityPoles.cpp keeps the 電柱 off it.
    // Why not all of Kerbside.cpp Layout::fits (the crossings' stripes, the waiting pedestrians' legs,
    // the street trees, junctionGap): the Web's sign keeps off none of them but the posts (isCrowded),
    // and this guard is only what keeps a car from meeting the parts on the Mac's wider carriageway.
    bool fits(const Part& part) const override {
        const auto corners = part.corners();
        const auto clear = [&](Point p) {
            const auto surface = city.surfaceAt(p);
            const bool roadway = surface == Feature::Carriageway || surface == Feature::Junction;
            const bool water = surface == Feature::Water;
            return !roadway && !water && city.roadGap(p) >= kerbside::FRONTAGE_GAP_road &&
                   city.kerbs.clear(p, 0) && !city.nearCut(p);
        };
        const float radius = .5f * std::hypot(part.w, part.d);
        return clear(part.p) && std::all_of(corners.begin(), corners.end(), clear) && !reachesInto(part) &&
               city.street.free(part.p, radius + rules::POST_FOOT_M);
    }
    bool inBuilding(const Part& part) const override { return reachesInto(part); }
    bool atCrossing(const Part& part) const override {
        const float radius = .5f * std::hypot(part.w, part.d);
        const bool byStripes = city.crossingGap(part.p) < rules::MOUTH_SIDE_M + radius ||
                               !city.kerbs.clear(part.p, rules::POST_FOOT_M + radius);
        if (byStripes)
            return true;
        const float walker = radius + pedestrianRadius;
        return std::any_of(city.walkLegs.begin(), city.walkLegs.end(), [&](const WalkLeg& leg) {
            return distance(part.p, nearest(part.p, leg.a, leg.b)) < walker;
        });
    }
};
} // namespace

const char* name(Built built) {
    switch (built) {
    case Built::front:
        return "front";
    case Built::pole:
        return "pole";
    case Built::canopy:
        return "canopy";
    case Built::none:
        break;
    }
    return "none";
}
const char* name(Skip skip) {
    switch (skip) {
    case Skip::noStreet:
        return "no-street";
    case Skip::noGround:
        return "no-ground";
    case Skip::far:
        return "far";
    case Skip::noRoom:
        return "no-room";
    case Skip::covered:
        return "covered";
    case Skip::none:
    case Skip::Count:
        break;
    }
    return "none";
}
const char* name(Kind kind) {
    return kind == Kind::park ? "park" : kind == Kind::fuel ? "fuel" : "conv";
}
const char* name(Guard guard) {
    return guard == Guard::moved ? "moved" : guard == Guard::dropped ? "dropped" : "none";
}

Chains readChains(const fs::path& file) {
    Chains chains;
    try {
        const auto doc = readJson(file);
        const auto& sheet = doc.at("sheet");
        const auto rect = [&](const char* key) {
            const auto& r = sheet.at(key);
            return Rect{r.at("x"), r.at("y"), r.at("w"), r.at("h")};
        };
        chains.sheet = {sheet.at("width"), sheet.at("row"), rect("band"),
                        rect("strip"),     rect("pole"),    rect("panel")};
        for (const auto& c : doc.at("chains")) {
            const string kind = c.at("kind");
            const string ground = c.at("ground");
            const bool known = kind == "conv" || kind == "park" || kind == "fuel";
            const bool colour = ground.size() == 7 && ground[0] == '#';
            if (!known || !colour)
                throw std::runtime_error("chain " + c.at("id").get<string>() + " has kind " + kind);
            const unsigned v = unsigned(std::stoul(ground.substr(1), nullptr, 16));
            const auto k = kind == "park" ? Kind::park : kind == "fuel" ? Kind::fuel : Kind::conv;
            chains.brands.push_back({c.at("id"), k, v, artGlow(v)});
        }
    } catch (const std::exception& e) {
        log("chain_spot_skipped", {{"reason", string("chains.json: ") + e.what()}});
        return {};
    }
    return chains;
}
vector<Site> readSites(const fs::path& file, const Chains& chains) {
    vector<Site> sites;
    if (chains.brands.empty())
        return sites;
    int unknown = 0, broken = 0;
    try {
        const auto doc = readJson(file);
        for (const auto& row : doc.at("items")) {
            const int chain = chains.find(row.at(0).get<string>());
            if (chain < 0) {
                ++unknown;
                continue;
            }
            const Point p = project(row.at(2).get<double>(), row.at(1).get<double>());
            Site site{chain, p, {}};
            const auto& ring = row.at(3);
            const bool odd = ring.is_array() && ring.size() % 2 != 0;
            if (odd) {
                ++broken;
                continue;
            }
            // 10 cm east and north of the point; local x is east and −z north (chainSpotsPlan.ts planSpot).
            if (ring.is_array())
                for (size_t i = 0; i + 1 < ring.size(); i += 2)
                    site.outline.push_back(
                        {p.x + ring[i].get<float>() / 10, p.z - ring[i + 1].get<float>() / 10});
            sites.push_back(std::move(site));
        }
    } catch (const std::exception& e) {
        log("chain_spot_skipped", {{"reason", string("chainspots.json: ") + e.what()}});
        return {};
    }
    if (unknown || broken)
        log("chain_spot_skipped", {{"reason", std::to_string(unknown) + " rows of an unknown chain, " +
                                                  std::to_string(broken) + " with an odd outline"}});
    return sites;
}

void place(City& city, const vector<Site>& sites, const Chains& chains, float radius) {
    const auto began = std::chrono::steady_clock::now();
    city.chainSpots.clear();
    const CityProbe probe(city);
    std::array<int, 4> built{};
    std::array<int, size_t(Skip::Count)> skips{};
    std::array<int, 3> guards{};
    int judged = 0, solids = 0;
    for (size_t i = 0; i < sites.size(); ++i) {
        const auto& site = sites[i];
        if (distance(site.p, city.center) > radius)
            continue;
        auto plan = planSpot(chains.brands[size_t(site.chain)], site.p, site.outline, probe);
        ++judged;
        ++built[size_t(plan.built)];
        ++skips[size_t(plan.skip)];
        guards[size_t(plan.guard)] += 1;
        city.chainSpots.push_back({int(i), site.chain, site.p, plan.built, plan.skip, std::move(plan.parts),
                                   plan.toward, chains.brands[size_t(site.chain)].kind, plan.guard});
    }
    // Walls round the parts cars hit, as round the kerbside's (Kerbside.cpp furnish).
    for (const auto& spot : city.chainSpots)
        for (const auto& part : spot.parts) {
            if (!part.solid)
                continue;
            ++solids;
            const bool thin = std::min(part.w, part.d) * .5f < law::postHalfM;
            const auto c = part.corners();
            for (size_t k = 0; k < c.size(); ++k)
                city.addWall(c[k], c[(k + 1) % c.size()], part.y - .15f, part.y + part.h,
                             thin ? Struck::Post : Struck::Building);
        }
    Json builtCounts = Json::object(), skipCounts = Json::object();
    for (const auto b : {Built::front, Built::pole, Built::canopy})
        builtCounts[name(b)] = built[size_t(b)];
    for (const auto s : {Skip::noStreet, Skip::noGround, Skip::far, Skip::noRoom, Skip::covered})
        skipCounts[name(s)] = skips[size_t(s)];
    log("chain_spots_placed", {{"spots", city.chainSpots.size()},
                               {"judged", judged},
                               {"built", builtCounts},
                               {"skippedSpots", skipCounts},
                               {"solids", solids},
                               {"guardMoved", guards[size_t(Guard::moved)]},
                               {"guardDropped", guards[size_t(Guard::dropped)]},
                               {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                  std::chrono::steady_clock::now() - began)
                                                  .count()}});
}
void place(City& city, const Catalog& catalog, float radius) {
    // Offline there are no buildings to hang a front on and no ground: every store would stand a pole
    // sign at the kerb and move onto its wall once the tiles come, so none is judged, as the Web edition
    // waits for its colliders.
    const bool offline = !city.survey.online();
    place(city, offline ? vector<Site>{} : catalog.chainSites, catalog.chains, radius);
}

Rect pageRect(Cell cell) {
    constexpr int half = pageSide / 2, quarter = pageSide / 4;
    switch (cell) {
    case Cell::band:
        return {0, 0, pageSide, quarter};
    case Cell::strip:
        return {0, quarter, pageSide, quarter};
    case Cell::pole:
        return {0, half, half, half};
    case Cell::panel:
        return {half, half, half, half};
    case Cell::none:
        break;
    }
    return {};
}
Picture page(const Picture& sheet, const Sheet& layout, int row) {
    Picture out{pageSide, pageSide, Bytes(size_t(pageSide * pageSide * 4), 255)};
    const std::pair<Cell, Rect> cells[] = {{Cell::band, layout.band},
                                           {Cell::strip, layout.strip},
                                           {Cell::pole, layout.pole},
                                           {Cell::panel, layout.panel}};
    for (const auto& [cell, from] : cells) {
        const auto to = pageRect(cell);
        const bool whole = to.w > 0 && to.h > 0 && from.w % to.w == 0 && from.h % to.h == 0;
        const int top = row * layout.row + from.y;
        const bool inside = from.x + from.w <= sheet.width && top + from.h <= sheet.height;
        if (!whole || !inside)
            throw std::runtime_error("The chain sheet's layout changed");
        // Each page pixel the mean of the sheet's pixels it covers (2 across for the band and strip).
        const int sx = from.w / to.w, sy = from.h / to.h;
        for (int y = 0; y < to.h; ++y)
            for (int x = 0; x < to.w; ++x)
                for (int c = 0; c < 3; ++c) {
                    int sum = 0;
                    for (int j = 0; j < sy; ++j)
                        for (int i = 0; i < sx; ++i)
                            sum += sheet.rgba[(size_t(top + y * sy + j) * size_t(sheet.width) +
                                               size_t(from.x + x * sx + i)) *
                                                  4 +
                                              size_t(c)];
                    out.rgba[(size_t(to.y + y) * pageSide + size_t(to.x + x)) * 4 + size_t(c)] =
                        uint8_t((sum + sx * sy / 2) / (sx * sy));
                }
    }
    return out;
}
std::array<float, 4> cellUv(Cell cell) {
    const auto r = pageRect(cell);
    const float side = pageSide;
    return {(float(r.x) + UV_INSET) / side, (float(r.y) + UV_INSET) / side,
            (float(r.x + r.w) - UV_INSET) / side, (float(r.y + r.h) - UV_INSET) / side};
}
} // namespace tokyo::chain

namespace tokyo {
bool City::chainFront(Point p, float reach) const {
    for (const auto& spot : chainSpots) {
        if (spot.built != chain::Built::front)
            continue;
        for (const auto& part : spot.parts)
            if (distance(part.p, p) < reach + std::max(part.w, part.d) / 2)
                return true;
    }
    return false;
}
} // namespace tokyo
