#include "Clock.hpp"
#include "SkyRules.hpp"
#include <chrono>
#include <cstdio>

namespace tokyo {
namespace {
namespace chrono = std::chrono;
chrono::sys_days daysOf(Date d) {
    return chrono::sys_days{chrono::year{d.year} / d.month / d.day};
}
Date dateOf(chrono::sys_days days) {
    const chrono::year_month_day ymd{days};
    return {int(ymd.year()), int(unsigned(ymd.month())), int(unsigned(ymd.day()))};
}
float smoothstep(float x, float edge0, float edge1) {
    const float t = saturate((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}
} // namespace
int Moment::minutes() const {
    return clamp(int(hour * 60), 0, 1439);
}
std::optional<Date> parseDate(std::string_view text) {
    const bool shaped = text.size() == 10 && text[4] == '-' && text[7] == '-';
    if (!shaped)
        return std::nullopt;
    auto number = [&](size_t from, size_t count) -> std::optional<int> {
        int value = 0;
        for (size_t i = from; i < from + count; ++i) {
            const bool digit = text[i] >= '0' && text[i] <= '9';
            if (!digit)
                return std::nullopt;
            value = value * 10 + (text[i] - '0');
        }
        return value;
    };
    const auto year = number(0, 4), month = number(5, 2), day = number(8, 2);
    if (!year || !month || !day)
        return std::nullopt;
    const chrono::year_month_day ymd{chrono::year{*year}, chrono::month(unsigned(*month)),
                                     chrono::day(unsigned(*day))};
    if (!ymd.ok())
        return std::nullopt;
    return Date{*year, *month, *day};
}
string formatDate(Date d) {
    char text[16];
    std::snprintf(text, sizeof text, "%04d-%02d-%02d", d.year, d.month, d.day);
    return text;
}
Date addDays(Date date, int days) {
    return dateOf(daysOf(date) + chrono::days{days});
}
int weekdayOf(Date date) {
    return int(chrono::weekday{daysOf(date)}.c_encoding());
}
Date onWeekday(Date date, int weekday) {
    return addDays(date, weekday - weekdayOf(date));
}
Date tokyoDate(std::time_t now) {
    const auto local = chrono::sys_seconds{chrono::seconds{now}} + chrono::hours{9};
    return dateOf(chrono::floor<chrono::days>(local));
}
float tokyoHour(std::time_t now) {
    const auto seconds = ((int64_t(now) + 9 * 3600) % 86400 + 86400) % 86400;
    return float(seconds) / 3600;
}
Moment momentOf(Date date, float hour) {
    float h = std::isfinite(hour) ? std::fmod(hour, 24.f) : 0.f;
    if (h < 0)
        h += 24;
    return {date, weekdayOf(date), h};
}
Daylight daylightAt(float hour) {
    // Why not the Web's solar position for the date: the presets stay at fixed hours
    // (7, 13, 17.45, 21.25) because they also time the regulations, and a seasonal sun would put
    // 17.45 past sunset in December and high in June (knowledge/mac-game-clock.md).
    const float t = (hour - 6.f) / 12.f * pi;
    const float rise = std::sin(t);
    const float day = saturate((rise + .13f) * 4.5f);
    const float elevation = std::asin(clamp(rise, -1.f, 1.f)) / float(rad);
    return {simd_normalize(F3{std::cos(t), std::max(.16f, rise * 1.42f), .5f + rise * .26f}), elevation, day,
            saturate(1 - std::abs(rise) * 2.55f) * day,
            smoothstep(-elevation, skylight::nightFrom, skylight::nightTo)};
}
bool isRaining(float rain) {
    // The Web's rain is a yes or no. Here drizzle is 0.36 and AMeDAS readings are scaled,
    // so a trace of measured rain below 0.15 leaves the lamps to the sky, as before.
    return rain > .15f;
}
bool lampsLit(float hour, float rain) {
    return isRaining(rain) || daylightAt(hour).night > skylight::lampsNight;
}
} // namespace tokyo
