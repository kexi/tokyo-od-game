#include "RainGlass.hpp"
#include "CabinRules.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <numbers>

namespace tokyo {
namespace {
using namespace rain;
constexpr double pi = std::numbers::pi;
constexpr double DEG = pi / 180;
// The Web derives these by formula from the constants it shares; so does this file.
const double CONTACT = CONTACT_DEG * DEG;
const double SIN_C = std::sin(CONTACT);
const double COS_C = std::cos(CONTACT);
const double KAPPA = ((pi / 3) * (2 - 3 * COS_C + COS_C * COS_C * COS_C)) / (SIN_C * SIN_C * SIN_C);
const double FRONTAL = (CONTACT - SIN_C * COS_C) / (SIN_C * SIN_C);
const int GRID_W = int(std::ceil(GLASS_W / GRID));
const int GRID_H = int(std::ceil(GLASS_H / GRID));
constexpr double CELL_W = GLASS_W / FIELD_W;
constexpr double CELL_H = GLASS_H / FIELD_H;
constexpr double CELL_AREA = CELL_W * CELL_H;
constexpr double FILM_FULL = FILM_FULL_SHARE * MICRO_SCALE;
constexpr int CELLS = FIELD_W * FIELD_H;
// The next fieldVersion, shared by every simulation in the process. Why not a count per RainSim
// from 0: a glass made again (the setting off and on, a new Game) counted up through the same
// numbers, and a GlassSlot that had uploaded the old glass's field at that number kept drawing it.
// Why not a (generation, count) pair in the slot: one number taken from here covers copies too.
uint64_t nextFieldVersion() {
    static std::atomic<uint64_t> next{0};
    return next.fetch_add(1, std::memory_order_relaxed);
}

// Fine-droplet coverage 1 − e^(−w / MICRO_SCALE) as a byte, by w / MICRO_SCALE in 1/32 steps.
// Truncated as Uint8Array.from stores it, not rounded.
constexpr int COVER_SIZE = COVER_RANGE * COVER_STEPS + 1;
using CoverTable = std::array<uint8_t, size_t(COVER_SIZE)>;
const CoverTable& coverTable() {
    static const auto table = [] {
        CoverTable bytes{};
        for (size_t k = 0; k < bytes.size(); ++k)
            bytes[k] = uint8_t(255 * (1 - std::exp(-double(k) / COVER_STEPS)));
        return bytes;
    }();
    return table;
}

struct Arm {
    double pivotX, pivotY, park, sweep, rIn, rOut;
};
const std::array<Arm, 2>& blades() {
    static const auto table = [] {
        std::array<Arm, 2> result{};
        for (size_t b = 0; b < result.size(); ++b) {
            const auto& spec = WIPER_BLADES[b];
            result[b] = {spec.pivotU * GLASS_W,
                         spec.pivotV * GLASS_H,
                         spec.parkDeg * DEG,
                         spec.sweepDeg * DEG,
                         spec.rIn,
                         spec.rOut};
        }
        return result;
    }();
    return table;
}

// Per blade, the field cells within its span sorted by arm angle, so a wipe visits only its band.
// Built once for every simulation, not per RainSim as the Web does: the tests build hundreds of
// Games, and each would pay 115,200 atan2 and two sorts for the same table.
struct BladeCells {
    std::vector<int32_t> cells;
    std::vector<float> phi;
};
const std::array<BladeCells, 2>& bladeCells() {
    static const auto table = [] {
        std::array<BladeCells, 2> result;
        for (size_t b = 0; b < result.size(); ++b) {
            const auto& blade = blades()[b];
            struct Entry {
                int32_t c;
                double phi;
            };
            std::vector<Entry> inSpan;
            for (int j = 0; j < FIELD_H; ++j) {
                for (int i = 0; i < FIELD_W; ++i) {
                    const double px = (i + .5) * CELL_W - blade.pivotX;
                    const double py = (j + .5) * CELL_H - blade.pivotY;
                    const double r = std::hypot(px, py);
                    const bool withinSpan = r >= blade.rIn && r <= blade.rOut;
                    if (withinSpan)
                        inSpan.push_back({j * FIELD_W + i, std::atan2(py, -px)});
                }
            }
            // Stable, as Array.prototype.sort is: cells at the same angle keep their row order.
            std::stable_sort(inSpan.begin(), inSpan.end(),
                             [](const Entry& p, const Entry& q) { return p.phi < q.phi; });
            for (const auto& e : inSpan) {
                result[b].cells.push_back(e.c);
                result[b].phi.push_back(float(e.phi));
            }
        }
        return result;
    }();
    return table;
}

bool isOnGlass(double px, double py) {
    return px > 0 && px < GLASS_W && py > 0 && py < GLASS_H;
}

// First index of the sorted angles whose value is at least x (float promoted, as the Web's
// Float32Array compares).
size_t lowerBound(const std::vector<float>& sorted, double x) {
    size_t lo = 0, hi = sorted.size();
    while (lo < hi) {
        const size_t mid = (lo + hi) >> 1;
        if (double(sorted[mid]) < x)
            lo = mid + 1;
        else
            hi = mid;
    }
    return lo;
}

// Smooth value noise in [0, 1), fixed in space (the glass's dirt does not move).
double noise(double px, double py) {
    const double ix = std::floor(px);
    const double iy = std::floor(py);
    const double fx = px - ix;
    const double fy = py - iy;
    const double sx = fx * fx * (3 - 2 * fx);
    const double sy = fy * fy * (3 - 2 * fy);
    const auto cx = int32_t(ix), cy = int32_t(iy);
    const double a = hash2(cx, cy);
    const double b = hash2(cx + 1, cy);
    const double c = hash2(cx, cy + 1);
    const double d = hash2(cx + 1, cy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

double sign(double v) {
    return v > 0 ? 1 : v < 0 ? -1 : 0;
}
} // namespace

uint32_t Mulberry32::bits() {
    state += 0x6d2b79f5u;
    uint32_t t = state;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + (t ^ (t >> 7)) * (t | 61u);
    return t ^ (t >> 14);
}

double hash2(int32_t ix, int32_t iy) {
    uint32_t h = uint32_t(ix) * 374761393u + uint32_t(iy) * 668265263u;
    h = (h ^ (h >> 13)) * 1274126177u;
    return (h ^ (h >> 16)) / 4294967296.0;
}

RainFlux rainFlux(double mmH, double speed) {
    if (mmH <= 0)
        return {0, 0, 1};
    const double slope = MP_SLOPE * std::pow(mmH, MP_EXPONENT) * 1000; // Λ, 1/m
    const double depthRate =
        (mmH / MM_H_PER_M_S) * (COS_RAKE + (SIN_RAKE * std::max(0., speed)) / FALL_SPEED);
    const double x = slope * D_SIM;
    // Share of the water in drops ≥ D_SIM, and their mean volume (E[D³ | D ≥ d] of an exponential).
    const double share = std::exp(-x) * (1 + x + (x * x) / 2 + (x * x * x) / 6);
    const double d = D_SIM;
    const double meanVolume = (pi / 6) * (d * d * d + (3 * d * d) / slope + (6 * d) / (slope * slope) +
                                          6 / (slope * slope * slope));
    return {(depthRate * GLASS_W * GLASS_H * share) / meanVolume, depthRate * (1 - share), slope};
}

double slideRadius() {
    return std::sqrt((2 * GAMMA * HYSTERESIS) / (RHO * KAPPA * G * SIN_RAKE));
}
double capVolumeFactor() {
    return KAPPA;
}

RainSim::RainSim() : RainSim(MAX_DROPS, 1) {
}
RainSim::RainSim(int drops, uint32_t seed)
    : maxDrops(drops), x(size_t(drops)), y(size_t(drops)), a(size_t(drops)), vx(size_t(drops)),
      vy(size_t(drops)), water(CELLS), film(CELLS), fieldBytes(size_t(CELLS) * 2),
      fieldVersion(nextFieldVersion()), trail(size_t(drops)), rng(seed), cellThreshold(CELLS),
      head(size_t(GRID_W * GRID_H)), link(size_t(drops)) {
    // The Web builds its blade table here before the thresholds; it draws no random numbers.
    for (auto& threshold : cellThreshold)
        threshold = float(THRESHOLD_MIN + THRESHOLD_SPAN * rng());
    for (size_t b = 0; b < blades().size(); ++b)
        prevBlade[b] = blades()[b].park;
}
RainSim windshieldRain() {
    return {MAX_DROPS, GLASS_SEED};
}

double RainSim::dropVolume() const {
    double v = 0;
    for (int i = 0; i < count; ++i)
        v += KAPPA * a[i] * a[i] * a[i];
    return v;
}
double RainSim::wetShare() const {
    double sum = 0;
    for (int c = 0; c < CELLS; ++c)
        sum += fieldBytes[size_t(c) * 2];
    return sum / (255. * CELLS);
}
double RainSim::mostFilm() const {
    return *std::max_element(film.begin(), film.end());
}

bool RainSim::add(double px, double py, double radius, double velocityX, double velocityY) {
    // At the cap a fresh drop takes the place of a smaller one (whose water joins the fine
    // droplets), so impacts keep showing where the blades have just cleared.
    const bool full = count >= maxDrops;
    if (full && !evictSmallerThan(radius)) {
        addWater(px, py, KAPPA * radius * radius * radius);
        return false;
    }
    const auto i = size_t(count++);
    x[i] = px;
    y[i] = py;
    a[i] = radius;
    vx[i] = velocityX;
    vy[i] = velocityY;
    trail[i] = rng() * TRAIL_EVERY * radius;
    return true;
}

void RainSim::step(double dt, const RainEnv& env) {
    if (dt <= 0)
        return;
    // Fixed steps with the remainder carried over: the same drops at any frame rate.
    const auto flux = rainFlux(env.rainMmH, env.speed);
    clock += dt;
    while (clock >= STEP - 1e-9) {
        clock -= STEP;
        rain(STEP, flux.drops, flux.slope, env.speed);
        move(STEP, env.speed, env.rainMmH > 0);
        merge();
    }
    wipe(env.blades);
    // The field changes slowly (and a frame's lag behind the blade does not show): 30 Hz.
    fieldClock += dt;
    if (fieldClock < FIELD_STEP)
        return;
    updateField(fieldClock, flux.microRate);
    fieldClock = 0;
}

bool RainSim::evictSmallerThan(double radius) {
    int pick = -1;
    double smallest = radius;
    for (int k = 0; k < EVICT_TRIES; ++k) {
        const auto i = size_t(rng() * count);
        const bool smaller = a[i] > 0 && a[i] < smallest;
        if (smaller) {
            smallest = a[i];
            pick = int(i);
        }
    }
    if (pick < 0)
        return false;
    const auto p = size_t(pick);
    addWater(x[p], y[p], KAPPA * a[p] * a[p] * a[p]);
    copyDrop(count - 1, pick);
    --count;
    return true;
}

void RainSim::copyDrop(int from, int to) {
    const auto f = size_t(from), t = size_t(to);
    x[t] = x[f];
    y[t] = y[f];
    a[t] = a[f];
    vx[t] = vx[f];
    vy[t] = vy[f];
    trail[t] = trail[f];
}

namespace {
size_t cellAt(double px, double py) {
    const int i = std::min(FIELD_W - 1, std::max(0, int(std::floor(px / CELL_W))));
    const int j = std::min(FIELD_H - 1, std::max(0, int(std::floor(py / CELL_H))));
    return size_t(j * FIELD_W + i);
}
int gridAxis(double v, int cells) {
    return std::min(cells - 1, std::max(0, int(std::floor(v / GRID))));
}
} // namespace

void RainSim::addWater(double px, double py, double volume) {
    // Summed in double and stored once, as a Float32Array's += rounds.
    const size_t c = cellAt(px, py);
    water[c] = float(water[c] + volume / CELL_AREA);
    wet = true;
}

void RainSim::rain(double h, double rate, double slope, double speed) {
    spawnDebt += rate * h;
    const double impact = FALL_SPEED * COS_RAKE + std::max(0., speed) * SIN_RAKE;
    const int pieces =
        1 + int(std::min(SPLASH_PIECES_MAX, std::max(0., std::floor((impact - SPLASH_SPEED) / SPLASH_STEP))));
    while (spawnDebt >= 1) {
        spawnDebt -= 1;
        const double d = std::min(D_MAX, D_SIM - std::log(1 - rng()) / slope);
        const double volume = (pi / 6) * d * d * d;
        const double px = rng() * GLASS_W;
        const double py = rng() * GLASS_H;
        const double spread = std::cbrt(volume / KAPPA) * SPLASH_SPREAD;
        for (int p = 0; p < pieces; ++p) {
            // Splash pieces fly up the glass with the airflow. One random number per line, in the
            // Web's order: arguments in one call would be drawn in an unspecified order.
            const double share = pieces == 1 ? 1 : (SPLASH_SHARE_MIN + rng()) / pieces;
            const double offsetX = (rng() - .5) * spread * (pieces - 1);
            const double offsetY = rng() * spread * (pieces - 1);
            add(px + offsetX, py + offsetY, std::cbrt((volume * share) / KAPPA));
        }
    }
}

void RainSim::move(double h, double speed, bool raining) {
    const double air = std::max(0., speed) * AIR_FRACTION;
    const double keep = std::exp(-h / INERTIA);
    // `count` is read on every pass: trail and split drops added here move in this same step.
    for (int n = 0; n < count; ++n) {
        const auto i = size_t(n);
        double r = a[i];
        if (r <= 0)
            continue;
        if (!raining) {
            // Once the rain stops the drops slowly evaporate (negligible while it rains).
            const double r2 = r * r - 2 * EVAPORATION * h;
            r = r2 > DRIED_A2 ? std::sqrt(r2) : 0;
            a[i] = r;
            if (r == 0)
                continue;
        }
        const double px = x[i];
        const double py = y[i];
        const double mass = RHO * KAPPA * r * r * r;
        // The air runs up the glass, faster towards the roof, fanning out towards the pillars.
        const double u = air * (AIR_BASE + (AIR_GAIN * py) / GLASS_H);
        const double drag = .5 * RHO_AIR * DRAG_CD * FRONTAL * r * r * u * u;
        const double sx = FLOW_SPREAD * (px / GLASS_W - .5);
        const double sl = std::hypot(sx, 1.);
        const double fx = (drag * sx) / sl;
        const double fy = drag / sl - mass * G * SIN_RAKE;
        const double force = std::hypot(fx, fy);
        // Hysteresis holds the drop up to 2γ·a·Δcosθ, more or less where the glass is dirtier.
        const double hold =
            2 * GAMMA * HYSTERESIS * r * (HOLD_BASE + HOLD_GAIN * noise(px / PIN_SCALE, py / PIN_SCALE));
        double tx = 0, ty = 0;
        const bool sliding = force > hold;
        if (sliding) {
            // Big drops stop speeding up as they turn into rivulets (bulk viscosity takes over).
            const double free = (force - hold) / (CONTACT_FRICTION * MU * r);
            const double run = free / (1 + free / MAX_RUN);
            // Surface flaws steer a running drop from side to side.
            const double turn =
                WANDER * 2 * (noise(px / WANDER_SCALE + WANDER_OFFSET, py / WANDER_SCALE) - .5);
            const double c = std::cos(turn);
            const double s = std::sin(turn);
            const double dx = fx / force;
            const double dy = fy / force;
            tx = (dx * c - dy * s) * run;
            ty = (dx * s + dy * c) * run;
        }
        const double velocityX = tx + (vx[i] - tx) * keep;
        const double velocityY = ty + (vy[i] - ty) * keep;
        vx[i] = velocityX;
        vy[i] = velocityY;
        const double dist = std::hypot(velocityX, velocityY) * h;
        x[i] = px + velocityX * h;
        y[i] = py + velocityY * h;
        const bool off = x[i] < -r || x[i] > GLASS_W + r || y[i] < -r || y[i] > GLASS_H + r;
        if (off) {
            a[i] = 0;
            continue;
        }
        if (dist < 1e-7)
            continue;
        sweep(n, dist);
        leaveTrail(n, dist);
        const bool oversized = a[i] > A_SPLIT;
        if (oversized)
            split(n);
    }
}

void RainSim::sweep(int n, double dist) {
    // A running drop takes up the fine droplets in its path (leaving a clear channel).
    const auto i = size_t(n);
    const size_t c = cellAt(x[i], y[i]);
    const double w = water[c];
    if (w <= 0)
        return;
    const double r = a[i];
    const double take = w * std::min(1., (2 * r * dist) / CELL_AREA);
    water[c] = float(w - take);
    a[i] = std::cbrt(r * r * r + (take * CELL_AREA) / KAPPA);
}

void RainSim::leaveTrail(int n, double dist) {
    // Every couple of radii run, a sliding drop leaves a droplet behind (its receding edge breaks).
    const auto i = size_t(n);
    const double r = a[i];
    if (r < TRAIL_MIN)
        return;
    trail[i] += dist;
    if (trail[i] < TRAIL_EVERY * r)
        return;
    trail[i] = rng() * r;
    if (count >= maxDrops * TRAIL_ROOM)
        return;
    const double t = r * (TRAIL_SHARE_MIN + TRAIL_SHARE_SPAN * rng());
    const double v = std::hypot(vx[i], vy[i]);
    const double back = (r + t) * TRAIL_BACK;
    const double tx = x[i] - (vx[i] / v) * back;
    const double ty = y[i] - (vy[i] / v) * back;
    a[i] = std::cbrt(r * r * r - t * t * t);
    add(tx, ty, t);
}

void RainSim::split(int n) {
    // A drop running this big would become a rivulet; it breaks into two side by side instead (a
    // cap cannot draw a rivulet, and one huge lens looked wrong).
    const auto i = size_t(n);
    const double r = a[i] / std::cbrt(2.);
    const double speed = std::hypot(vx[i], vy[i]);
    const double v = speed != 0 ? speed : 1;
    const double sx = (-vy[i] / v) * r * SPLIT_GAP;
    const double sy = (vx[i] / v) * r * SPLIT_GAP;
    a[i] = r;
    const double px = x[i];
    const double py = y[i];
    x[i] = px + sx;
    y[i] = py + sy;
    add(px - sx, py - sy, r, vx[i], vy[i]);
}

void RainSim::merge() {
    // Touching drops coalesce into one of the summed volume, at the volume-weighted centre.
    std::fill(head.begin(), head.end(), -1);
    for (int n = 0; n < count; ++n) {
        const auto i = size_t(n);
        if (a[i] <= 0)
            continue;
        const auto cell = size_t(gridAxis(y[i], GRID_H) * GRID_W + gridAxis(x[i], GRID_W));
        link[i] = head[cell];
        head[cell] = n;
    }
    for (int n = 0; n < count; ++n) {
        const auto i = size_t(n);
        if (a[i] <= 0)
            continue;
        const int gx = gridAxis(x[i], GRID_W);
        const int gy = gridAxis(y[i], GRID_H);
        for (int cy = std::max(0, gy - 1); cy <= std::min(GRID_H - 1, gy + 1); ++cy) {
            for (int cx = std::max(0, gx - 1); cx <= std::min(GRID_W - 1, gx + 1); ++cx) {
                for (int m = head[size_t(cy * GRID_W + cx)]; m >= 0; m = link[size_t(m)]) {
                    const auto j = size_t(m);
                    if (m == n || a[j] <= 0 || a[i] <= 0)
                        continue;
                    const double reach = a[i] + a[j];
                    const double dx = x[j] - x[i];
                    const double dy = y[j] - y[i];
                    const bool touching = dx * dx + dy * dy < reach * reach;
                    if (touching)
                        combine(n, m);
                }
            }
        }
    }
    compact();
}

void RainSim::combine(int n, int m) {
    const auto i = size_t(n), j = size_t(m);
    const double vi = a[i] * a[i] * a[i];
    const double vj = a[j] * a[j] * a[j];
    const double v = vi + vj;
    x[i] = (x[i] * vi + x[j] * vj) / v;
    y[i] = (y[i] * vi + y[j] * vj) / v;
    vx[i] = (vx[i] * vi + vx[j] * vj) / v;
    vy[i] = (vy[i] * vi + vy[j] * vj) / v;
    a[i] = std::cbrt(v);
    trail[i] = std::min(trail[i], trail[j]);
    a[j] = 0;
}

void RainSim::compact() {
    // Drop the removed drops (a = 0), keeping the arrays packed.
    int kept = 0;
    for (int n = 0; n < count; ++n) {
        if (a[size_t(n)] <= 0)
            continue;
        if (kept != n)
            copyDrop(n, kept);
        ++kept;
    }
    count = kept;
}

void RainSim::wipe(const std::array<double, 2>& angles) {
    // The blades clear the band they swept since the last frame and carry the water along.
    for (size_t b = 0; b < blades().size(); ++b) {
        const auto& blade = blades()[b];
        const double now = angles[b];
        const double before = prevBlade[b];
        prevBlade[b] = now;
        const double delta = now - before;
        const bool moving = std::abs(delta) > 1e-6;
        if (!moving)
            continue;
        const double lo = std::min(before, now);
        const double hi = std::max(before, now);
        double load = 0;
        for (int n = 0; n < count; ++n) {
            const auto i = size_t(n);
            const double r = a[i];
            const double px = x[i] - blade.pivotX;
            const double py = y[i] - blade.pivotY;
            const double reach = std::hypot(px, py);
            const bool inSpan = reach > blade.rIn - r && reach < blade.rOut + r;
            if (!inSpan)
                continue;
            const double phi = std::atan2(py, -px);
            const double margin = r / std::max(reach, 1e-3);
            const bool swept = phi > lo - margin && phi < hi + margin;
            if (!swept)
                continue;
            load += KAPPA * r * r * r;
            a[i] = 0;
        }
        const auto& band = bladeCells()[b];
        bool laid = load > 0;
        for (size_t k = lowerBound(band.phi, lo); k < band.phi.size() && double(band.phi[k]) <= hi; ++k) {
            const auto c = size_t(band.cells[k]);
            const double w = water[c];
            load += w * (1 - RESIDUAL) * CELL_AREA;
            water[c] = float(water[c] * RESIDUAL);
            // The film is the water the rubber smears out: none on dry glass (a dry blade leaves
            // the glass as it was), a full one where the glass was wet.
            const double layer = std::min(1., w / FILM_FULL);
            if (layer <= film[c])
                continue;
            film[c] = float(layer);
            laid = true;
        }
        if (laid)
            wet = true;
        bladeLoad[b] += load;
        const double dir = sign(delta);
        // Up the glass the blade carries its water to the top of the stroke and leaves it there;
        // down the glass it pushes it off the bottom edge.
        const bool topReversal = bladeDir[b] > 0 && dir < 0;
        if (topReversal)
            deposit(b, hi);
        const bool parked = dir < 0 && now <= blade.park + 1e-4;
        if (parked)
            bladeLoad[b] = 0;
        bladeDir[b] = dir;
    }
    compact();
}

void RainSim::deposit(size_t b, double angle) {
    // The water a blade pushed up, left just past the end of its stroke: a row of beads, the rest as
    // fine droplets along the line (the rest of the load runs off the blade's end).
    const auto& blade = blades()[b];
    double volume = bladeLoad[b] * DEPOSIT_KEEP;
    bladeLoad[b] = 0;
    const double phi = angle + DEPOSIT_LEAD_DEG * DEG;
    const auto at = [&](double t) {
        const double r = blade.rIn + (blade.rOut - blade.rIn) * t;
        return std::array<double, 2>{blade.pivotX - std::cos(phi) * r, blade.pivotY + std::sin(phi) * r};
    };
    for (int k = 0; k < DEPOSIT_BEADS && volume > 0; ++k) {
        const double r = DEPOSIT_A * (DEPOSIT_SIZE_MIN + DEPOSIT_SIZE_SPAN * rng());
        const double v = std::min(volume, KAPPA * r * r * r);
        const auto p = at((k + rng()) / DEPOSIT_BEADS);
        if (!isOnGlass(p[0], p[1]))
            continue;
        add(p[0], p[1], std::cbrt(v / KAPPA));
        volume -= v;
    }
    if (volume <= 0)
        return;
    for (int k = 0; k < DEPOSIT_MIST; ++k) {
        const auto p = at(rng());
        if (isOnGlass(p[0], p[1]))
            addWater(p[0], p[1], volume / DEPOSIT_MIST);
    }
}

void RainSim::updateField(double dt, double microRate) {
    // Fine droplets: rain adds them, the film beads into them, crowded ones coalesce into drops.
    const bool raining = microRate > 0;
    if (!wet && !raining)
        return;
    const double added = microRate * dt;
    const double dry = raining ? 1 : std::exp(-dt / MICRO_DRY_TAU);
    const double filmKeep = std::exp(-dt / FILM_TAU);
    // Coalescence takes its time: a few cells a frame, so it cannot take every free slot at once.
    double budget = coarsenDebt + COARSEN_RATE * dt;
    coarsenDebt = std::fmod(budget, 1.);
    budget = std::floor(budget);
    bool anyWet = false;
    const auto& cover = coverTable();
    for (int n = 0; n < CELLS; ++n) {
        const auto c = size_t(n);
        double w = water[c] * dry + added;
        const double f = film[c];
        if (f > 0) {
            const double next = f * filmKeep < FILM_CUTOFF ? 0 : f * filmKeep;
            w += (f - next) * FILM_DEPTH;
            film[c] = float(next);
        }
        const bool crowded = w > COARSEN * MICRO_SCALE * cellThreshold[c];
        if (crowded && budget > 0 && count < maxDrops * COARSEN_ROOM) {
            --budget;
            const double excess = w - COARSEN_KEEP * MICRO_SCALE * cellThreshold[c];
            const int i = n % FIELD_W;
            const int j = (n - i) / FIELD_W;
            const double alongX = rng();
            const double alongY = rng();
            add((i + alongX) * CELL_W, (j + alongY) * CELL_H, std::cbrt((excess * CELL_AREA) / KAPPA));
            w -= excess;
        }
        // Once the rain stops, droplets too sparse to show count as gone (else the glass would stay
        // "wet", and drawn, for most of an hour of exponential drying).
        const bool trace = w < (raining ? 1e-9 : MICRO_SCALE / TRACE_DIVISOR);
        if (trace)
            w = 0;
        water[c] = float(w);
        anyWet = anyWet || w > 0 || film[c] > 0;
        // Clamped before the cast: the Web's `| 0` wraps out of range, a double cast here would be
        // undefined; the table ends at 256 either way.
        const auto index = size_t(std::min(double(cover.size() - 1), (w / MICRO_SCALE) * COVER_STEPS));
        fieldBytes[c * 2] = cover[index];
        fieldBytes[c * 2 + 1] = uint8_t(255 * std::min(1., double(film[c])));
    }
    wet = anyWet;
    fieldVersion = nextFieldVersion();
}

size_t packDrops(const RainSim& sim, std::span<DropInstance> out) {
    const size_t n = std::min(out.size(), size_t(sim.count));
    for (size_t i = 0; i < n; ++i) {
        const double speed = std::hypot(sim.vx[i], sim.vy[i]);
        const bool running = speed > RUNNING_SPEED;
        // A running drop: round front, tail drawn out behind it (more the faster it runs).
        out[i] = {float(sim.x[i]),
                  float(sim.y[i]),
                  float(std::max(MIN_DRAWN, sim.a[i] * DRAW_SCALE)),
                  float(running ? 1 + std::min(TAIL_MAX, speed / TAIL_SPEED) : 1),
                  float(running ? sim.vx[i] / speed : 0),
                  float(running ? sim.vy[i] / speed : 0)};
    }
    return n;
}
} // namespace tokyo
