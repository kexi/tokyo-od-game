#include "Facade.hpp"
#include "City.hpp"
#include "FacadeRules.hpp"
#include <CoreFoundation/CoreFoundation.h>

namespace tokyo::district {
namespace {
static_assert(std::size(textures) == std::size(styleUse));
uint32_t idSeed(std::string_view id) {
    if (id.empty())
        return 0;
    uint32_t seed = 0x811c9dc5u;
    const auto feed = [&](uint16_t c) { seed = (seed ^ c) * 0x01000193u; };
    const bool ascii = std::all_of(id.begin(), id.end(), [](unsigned char c) { return c < 128; });
    if (ascii) {
        for (unsigned char c : id)
            feed(c);
    } else {
        // facadeData shares a seed with JS, which hashes UTF-16 code units.
        const auto key = CFStringCreateWithBytes(nullptr, reinterpret_cast<const UInt8*>(id.data()),
                                                 id.size(), kCFStringEncodingUTF8, false);
        if (!key)
            return 0;
        const auto length = CFStringGetLength(key);
        for (CFIndex i = 0; i < length; ++i)
            feed(CFStringGetCharacterAtIndex(key, i));
        CFRelease(key);
    }
    return seed ? seed : 1;
}

std::string_view trim(std::string_view value) {
    constexpr auto spaces = " \t\r\n\f\v";
    const auto start = value.find_first_not_of(spaces);
    return start == std::string_view::npos ? std::string_view{}
                                           : value.substr(start, value.find_last_not_of(spaces) + 1 - start);
}
Zone zoneOf(std::string_view value) {
    const auto has = [&](const auto& list) {
        return std::find(std::begin(list), std::end(list), value) != std::end(list);
    };
    if (has(COMMERCIAL_ZONES))
        return Zone::commercial;
    if (has(QUIET_ZONES))
        return Zone::quiet;
    return !value.empty() && has(zones) ? Zone::other : Zone::unknown;
}
unsigned pick(std::span<const Band> bands, float height, double r) {
    const auto match =
        std::find_if(bands.begin(), bands.end(), [&](const auto& band) { return height <= band.height; });
    const auto& choices = (match == bands.end() ? bands.back() : *match).choices;
    double total = 0;
    for (const auto& choice : choices)
        total += choice.weight;
    double left = r * total;
    unsigned selected = 0;
    for (const auto& [style, weight] : choices) {
        if (weight <= 0)
            break;
        selected = style;
        left -= weight;
        if (left < 0)
            break;
    }
    return selected;
}
float storeyHeight(float height, unsigned count) {
    const float floor = count ? height / count : 0.f;
    const bool plausible = floor >= STOREY_BELIEVED_M[0] && floor <= STOREY_BELIEVED_M[1];
    return plausible ? clamp(floor, STOREY_DRAWN_M[0], STOREY_DRAWN_M[1]) : TEXTURE_STOREY_M;
}
} // namespace
double draw(uint32_t seed, uint32_t salt) {
    uint32_t h = seed * 0x9e3779b1u ^ salt * 0x85ebca77u;
    h = (h ^ (h >> 15)) * 0x2c1b3c6du;
    return double(h ^ (h >> 13)) / 4294967296.;
}

void readRecord(Building& building, const Json& batch, size_t id) {
    const auto text = [&](const char* name) -> std::string_view {
        const auto& column = arrayOf(batch, name);
        const bool valid = id < column.size() && column[id].is_string();
        return valid ? std::string_view(column[id].get_ref<const string&>()) : std::string_view{};
    };
    Record record;
    building.canopy = text(classKey).find("無壁舎") != string::npos;
    record.seed = idSeed(text(idKey));
    const auto zone = trim(text(zoneKey));
    record.zone = zoneOf(zone);
    const auto listed = std::find(std::begin(zones), std::end(zones), zone);
    record.zoneIndex = listed == std::end(zones) ? 0 : uint8_t(listed - std::begin(zones));
    const auto label = trim(text(usageKey));
    for (const auto& rule : usages) {
        const bool match = rule.label == label;
        if (match) {
            record.usage = &rule;
            break;
        }
    }
    const auto& counts = arrayOf(batch, storeysKey);
    if (id < counts.size() && counts[id].is_number()) {
        const auto count = counts[id].get<double>();
        const bool valid = count > 0 && count == std::floor(count) && std::isfinite(count);
        if (valid)
            record.storeys = uint8_t(std::min(255., count));
    }
    building.record = record;
}
Facade select(const Record& record, float height, double styleDraw, double shopDraw) {
    const auto* rule = record.usage;
    const bool commercial = record.zone == Zone::commercial;
    const bool quiet = record.zone == Zone::quiet;
    const bool tall = height >= SHOP_MIN_HEIGHT_M;
    const float storey = storeyHeight(height, record.storeys);
    if (rule) {
        const auto style = pick(rule->styles, height, styleDraw);
        const double chance = commercial ? rule->commercial : rule->elsewhere;
        const bool permitted = rule->elsewhere >= 1. || !quiet;
        return {style, rule->use, tall && permitted && shopDraw < chance, storey};
    }
    const auto style = pick(BY_HEIGHT, height, styleDraw);
    const bool eligible = style <= office_tile || style == mixed_use;
    const double styleChance = eligible ? 1. : style == apartment_balcony ? .4 : 0.;
    const auto chance =
        commercial || record.zone == Zone::unknown ? UNKNOWN_SHOP_COMMERCIAL : UNKNOWN_SHOP_ELSEWHERE;
    return {style, styleUse[style], tall && !quiet && shopDraw < chance * styleChance, storey};
}
std::array<float, 3> wallTone(uint32_t seed) {
    const float k = .80f + random01(seed) * .27f;
    return {k, k * (.94f + random01(seed + 1) * .10f), k * (.9f + random01(seed + 2) * .17f)};
}
Facade facade(const Building& b) {
    const uint32_t seed = b.record.seed ? b.record.seed : seedAt(b.box.center());
    const float height = b.surveyedHeight > 0 ? b.surveyedHeight : b.top - b.bottom;
    return select(b.record, height, draw(seed, 0x51), draw(seed, 0x5a0));
}
Illumination lighting(float hour, bool dayOff) {
    const double h = std::isfinite(hour) ? double(hour) - 24 * std::floor(double(hour) / 24) : 0;
    const auto i = int(h) % 24;
    const auto share = [&](const Schedule& s) {
        return std::lerp(s.shares[i], s.shares[(i + 1) % 24], h - std::floor(h)) * (dayOff ? s.dayOff : 1.);
    };
    const auto rate = [&](const Schedule& s) {
        return WindowRate{uint8_t(std::round(255 * share(s))), uint8_t(std::round(255 * s.correlation))};
    };
    return {{rate(officeHours), rate(homeHours), rate(mixedHours), rate(worksHours)},
            float(share(shopHours))};
}
bool isShopOpen(size_t kind, double hour, bool dayOff, double shift) {
    const auto& k = shopKinds[std::min(kind, std::size(shopKinds) - 1)];
    const bool isAlwaysOpen = k.closes - k.opens >= 24;
    if (isAlwaysOpen)
        return true;
    const bool isClosedToday = dayOff && k.closedOnDaysOff;
    if (isClosedToday)
        return false;
    const double opens = k.opens + shift, closes = k.closes + shift;
    const bool isBeforeOpening = hour < opens;
    const double h = isBeforeOpening ? hour + 24 : hour;
    return h >= opens && h < closes;
}
std::optional<size_t> shopKind(std::string_view name) {
    for (size_t i = 0; i < std::size(shopKinds); ++i)
        if (shopKinds[i].name == name)
            return i;
    return std::nullopt;
}
} // namespace tokyo::district
