#pragma once
#include "VolumeRules.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <span>

// How many cars, people and bicycles the street holds, and which vehicles, at a clock hour (JST, 0–24
// fractional), a town's densities and the rain: the Web's trafficVolume.ts, crowdVolume.ts and
// bicycleVolume.ts under their own names, on the tables VolumeRules.cmake reads. Pure functions.
// Why no jstHourOfMs: Game::moment() (Clock.hpp) already gives the hour in Japan.
namespace tokyo::volume {
namespace rule = rules::volume;

// Math.round: halves go up. Why not std::round: it takes a negative half away from zero. Why not
// floor(x + .5): the last double below a half sums to 1.
inline int wholeOf(double x) {
    const double whole = std::floor(x);
    const bool isUp = x - whole >= .5;
    return int(isUp ? whole + 1 : whole);
}
// An hour of any day as 0 <= h < 24.
inline double clockHour(double hour) {
    return std::fmod(std::fmod(hour, 24.) + 24., 24.);
}
// Linear between the whole hours, each hour's value standing at h:00, 23:30 halfway to 0時台.
// Why no contraction, here and in the crowd's bases: clang makes a product and a sum one step (FMA),
// rounded once where JavaScript rounds twice, and a last bit moves a target on a half by a whole car.
// Why in each function and not over the header: a file-wide pragma would reach whatever includes it.
inline double hourlyAt(std::span<const double, 24> table, double hour) {
#pragma clang fp contract(off)
    const double h = clockHour(hour);
    const auto i = size_t(h);
    const double t = h - double(i);
    return table[i] * (1 - t) + table[(i + 1) % 24] * t;
}

// ---- Cars (trafficVolume.ts) ----

// The traffic over the busiest hour's (0–1).
inline double volumeAtHour(double hour) {
    return hourlyAt(rule::HOURLY_VOLUME, hour);
}
// The 大型車 in the traffic (%).
inline double heavyPctAt(double hour) {
    return hourlyAt(rule::HOURLY_HEAVY_PCT, hour);
}
inline int targetCars(int maxCars, double volume) {
    return wholeOf(maxCars * std::clamp(volume, 0., 1.));
}
// The chance of each kind per spawn on a road WIDE_ROAD_M wide or more (%).
struct WideMix {
    double bus = 0, truck10t = 0, truck8t = 0, motorbike = 0;
};
inline constexpr WideMix LEGACY_MIX{rule::LEGACY_MIX_bus, rule::LEGACY_MIX_truck10t, rule::LEGACY_MIX_truck8t,
                                    rule::LEGACY_MIX_motorbike};
// The heavy share split: the bus its usual part (none before the first route bus), the trucks half the
// rest each.
inline WideMix wideMixAt(double hour) {
    const double heavy = heavyPctAt(hour);
    const bool isBusOff = clockHour(hour) < rule::BUS_FIRST_HOUR;
    const double bus = isBusOff ? 0 : std::min(LEGACY_MIX.bus, heavy);
    const double truck = (heavy - bus) / 2;
    return {bus, truck, truck, LEGACY_MIX.motorbike};
}
// A spawn's roll in [0, 100): whole percents from the serial's low bits, hundredths from higher ones.
inline double kindRoll(uint32_t serial) {
    return double((serial >> 4) % 100) + double((serial >> 16) % 100) / 100;
}
enum class Kind : uint8_t { Car, Bus, Truck10t, Truck8t, Motorbike };
inline Kind pickKind(double roll, bool isWide, const WideMix& mix) {
    if (!isWide)
        return roll < rule::NARROW_MOTORBIKE_PCT ? Kind::Motorbike : Kind::Car;
    double edge = mix.bus;
    if (roll < edge)
        return Kind::Bus;
    edge += mix.truck10t;
    if (roll < edge)
        return Kind::Truck10t;
    edge += mix.truck8t;
    if (roll < edge)
        return Kind::Truck8t;
    edge += mix.motorbike;
    return roll < edge ? Kind::Motorbike : Kind::Car;
}
// The census's 大型車, drawn only on the wide roads.
inline bool isHeavy(Kind kind) {
    return kind == Kind::Bus || kind == Kind::Truck10t || kind == Kind::Truck8t;
}

// ---- People (crowdVolume.ts) ----

// The crowd from the residents alone, as before the clock was looked at (the Web's ?traffic=full).
inline int legacyCrowd(double density, double crowdScale) {
    const double more = std::min(rule::LEGACY_MAX - rule::LEGACY_MIN, density / rule::LEGACY_DENSITY);
    return wholeOf((rule::LEGACY_MIN + more) * crowdScale);
}
// The most people the crowd may hold.
inline int crowdCap(double crowdScale) {
    return wholeOf(rule::LEGACY_MAX * crowdScale);
}
// People per km² on the crowd's log scale: 0 at LOW_DENSITY and below, 1 at DENSITY_SPAN times it.
inline double densityScale(double density) {
    const double s = std::log10(std::max(density, 1.) / rule::LOW_DENSITY) / std::log10(rule::DENSITY_SPAN);
    return std::clamp(s, 0., 1.);
}
// The people for a density before the hour, the rain and the scale.
inline double crowdBase(double density) {
#pragma clang fp contract(off)
    return rule::BASE_MIN + (rule::BASE_MAX - rule::BASE_MIN) * densityScale(density);
}
// How far the day has gone from the residents (0, the quietest hour) to the daytime's people (1).
inline double dayWeight(double hour) {
    constexpr double least = std::ranges::min(rule::HOURLY_VOLUME);
    constexpr double most = std::ranges::max(rule::HOURLY_VOLUME);
    return (volumeAtHour(hour) - least) / (most - least);
}
// Why the bases are mixed and not the densities: crowdVolume.ts blendedBase.
inline double blendedBase(double nightDensity, double dayDensity, double hour) {
#pragma clang fp contract(off)
    const double w = dayWeight(hour);
    return (1 - w) * crowdBase(nightDensity) + w * crowdBase(dayDensity);
}
struct CrowdInput {
    // Residents and daytime people per km² (Town::residents, Town::daytime).
    double density = 0, dayDensity = 0;
    double hour = 0;
    bool raining = false;
    double crowdScale = 1;
};
inline int crowdAt(const CrowdInput& input) {
    const double base = blendedBase(input.density, input.dayDensity, input.hour);
    const double rain = input.raining ? rule::RAIN_SHARE : 1;
    const int crowd = wholeOf(base * volumeAtHour(input.hour) * rain * input.crowdScale);
    return std::min(crowdCap(input.crowdScale), crowd);
}
// Witnesses of a violation beyond the people and cars drawn, for the crowd's target.
inline int extraWitnesses(double crowd) {
    return int(std::floor(crowd / rule::CROWD_PER_EXTRA_WITNESS));
}

// ---- Bicycles (bicycleVolume.ts) ----

// A day's shape from the counted hours: the small hours as assumed, the evening a straight line from the
// last hour counted down to 0時台's.
constexpr std::array<double, 24> withNight(std::span<const double, 12> counted) {
    constexpr int last = rule::COUNTED_FROM + 11;
    std::array<double, 24> out{};
    for (int h = 0; h < rule::COUNTED_FROM; ++h)
        out[size_t(h)] = rule::NIGHT_BICYCLE_SHAPE[h];
    for (int k = 0; k < 12; ++k)
        out[size_t(rule::COUNTED_FROM + k)] = counted[size_t(k)];
    const double from = counted[11], to = rule::NIGHT_BICYCLE_SHAPE[0];
    for (int h = last + 1; h < 24; ++h)
        out[size_t(h)] = from + (to - from) * (double(h - last) / (24 - last));
    return out;
}
inline constexpr auto ROADWAY_BICYCLE_HOURLY = withNight(rule::ROADWAY_BICYCLE_SHAPE);
inline constexpr auto ALL_BICYCLE_HOURLY = withNight(rule::ALL_BICYCLE_SHAPE);
inline double roadwayBicycleShapeAt(double hour) {
    return hourlyAt(ROADWAY_BICYCLE_HOURLY, hour);
}
inline double allBicycleShapeAt(double hour) {
    return hourlyAt(ALL_BICYCLE_HOURLY, hour);
}
inline double bicycleRain(bool raining) {
    return raining ? rule::BICYCLE_RAIN_SHARE : 1;
}
// How many bicycles ride on the roadway under the cars' cap.
inline int roadwayBicycleTarget(int maxCars, double hour, bool raining,
                                double scale = rule::ROADWAY_BICYCLE_SCALE) {
    return wholeOf(maxCars * rule::BICYCLES_PER_CAR * roadwayBicycleShapeAt(hour) * bicycleRain(raining) *
                   scale);
}
// The bicycles' share of everyone on a pavement they may ride on. Not the chance to draw a person with:
// pavementBicycleShareOfCrowd.
inline double pavementBicycleChance(double hour, bool raining) {
    return rule::PAVEMENT_BICYCLE_SHARE * allBicycleShapeAt(hour) * bicycleRain(raining);
}
// The chance that a person drawn there rides one: the share with the crowd's own hour and rain, which
// crowdAt has already taken, divided out.
inline double pavementBicycleShareOfCrowd(double hour, bool raining) {
    const double crowdHour = volumeAtHour(hour) / volumeAtHour(rule::BUSIEST_BICYCLE_HOUR);
    const double crowdRain = raining ? rule::RAIN_SHARE : 1;
    return std::min(1., pavementBicycleChance(hour, raining) / (crowdHour * crowdRain));
}
// The most bicycles on the pavements at once, at the busiest hour and at an hour.
inline int pavementBicycleCap(double crowdScale) {
    return wholeOf(rule::PAVEMENT_BICYCLES_PER_CROWD_SCALE * crowdScale);
}
inline int pavementBicycleCapAt(double crowdScale, double hour) {
    return wholeOf(pavementBicycleCap(crowdScale) * allBicycleShapeAt(hour));
}
} // namespace tokyo::volume
