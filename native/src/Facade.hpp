#pragma once
#include "Data.hpp"
#include <optional>
#include <string_view>

namespace tokyo {
struct Building;
namespace district {
enum class Use : uint8_t { office, home, mixed, works };
enum class Zone : uint8_t { unknown, quiet, commercial, other };
struct Rule;
struct Record {
    const Rule* usage = nullptr;
    uint32_t seed = 0;
    uint8_t storeys = 0;
    Zone zone = Zone::unknown;
    // The 用途地域 as its index in the Web's ZONES (FacadeRules.hpp zones, 0 for none): the rooftops tell
    // 商業 from 近隣商業 and the three 住居 zones a 屋上広告 is capped in, which `zone` folds together.
    uint8_t zoneIndex = 0;
};
// Kept as small as before: every building carries one.
static_assert(sizeof(Record) == 16);
struct Facade {
    unsigned style;
    Use use;
    bool shopFront;
    float storeyM;
};
struct WindowRate {
    uint8_t share, correlation;
};
using WindowRates = std::array<WindowRate, 4>;
struct Illumination {
    WindowRates windows;
    float shops;
};
// A number in [0, 1) from a building's seed and a salt, mixed as the Web's façade, rooftop and signboard
// draws are (rooftopPlan.ts hash): what each feature decides of a building from its seed.
double draw(uint32_t seed, uint32_t salt);
void readRecord(Building& building, const Json& batch, size_t id);
Facade select(const Record& record, float height, double styleDraw, double shopDraw);
Facade facade(const Building& building);
// A building's walls' tone (sRGB multipliers of its façade image) from its place's seed, its roof's colour
// and how far a face may lean from flat and still be roof (|normal.y| above it): the town's
// (Geometry.cpp building) and the far skyline's alike, so a tower reads the same near and far.
std::array<float, 3> wallTone(uint32_t seed);
inline constexpr unsigned roofColour = 0x969690;
inline constexpr float roofSlope = .55f;
Illumination lighting(float hour, bool dayOff);
// Whether a shop of `kind` (an index into FacadeRules.hpp shopKinds, the Web's SHOP_KINDS) is open at
// `hour` (JST, 0–24) with its hours shifted by `shift` (−0.5…0.5 h): districtRules.ts isShopOpen.
bool isShopOpen(size_t kind, double hour, bool dayOff, double shift);
// The index of a kind in shopKinds by its name, none for a name it does not have.
std::optional<size_t> shopKind(std::string_view name);
} // namespace district
} // namespace tokyo
