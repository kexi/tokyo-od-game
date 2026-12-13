#pragma once
#include "Data.hpp"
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
};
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
void readRecord(Building& building, const Json& batch, size_t id);
Facade select(const Record& record, float height, double styleDraw, double shopDraw);
Facade facade(const Building& building);
Illumination lighting(float hour, bool dayOff);
} // namespace district
} // namespace tokyo
