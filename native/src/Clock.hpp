#pragma once
#include "Models.hpp"
#include <ctime>
#include <string_view>

namespace tokyo {
// A calendar day in Japan. JST has no daylight saving, so the day is always UTC+9's.
struct Date {
    int year = 2026, month = 6, day = 15;
    bool operator==(const Date&) const = default;
};
// The day the API plays when no date is configured. A Monday, so scenarios recorded with the
// former default weekday (1) keep their timed regulations.
inline constexpr Date fixedDate{2026, 6, 15};
// What the game reads as now (Game::moment): the day in Japan, its day of the week
// (0 Sunday ... 6 Saturday, as the regulation tables count) and the hour, 0 <= hour < 24.
struct Moment {
    Date date = fixedDate;
    int weekday = 1;
    float hour = 13;
    // The minute of the day, 0 ... 1439, for the regulation windows.
    int minutes() const;
};
// A day written YYYY-MM-DD that exists in the calendar (2026-02-30 does not).
std::optional<Date> parseDate(std::string_view text);
string formatDate(Date date);
Date addDays(Date date, int days);
int weekdayOf(Date date);
// The day of the same Sunday-to-Saturday week as `date` that falls on `weekday`.
Date onWeekday(Date date, int weekday);
Date tokyoDate(std::time_t now);
float tokyoHour(std::time_t now);
// Wraps the hour into a day (24 is midnight, 0) and reads the weekday from the date.
Moment momentOf(Date date, float hour);

// The desktop's sky for an hour. The sun follows the hour alone, rising at 6 and setting at 18
// as at an equinox, so the four time presets keep the look they were tuned for whatever the date.
struct Daylight {
    F3 sun;          // towards the light, for shading and the shadow map
    float elevation; // degrees of that sun above the horizon
    float day;       // 0 night ... 1 full daylight
    float lowSun;    // weight of the low, warm sun
    float night;     // the Web's night factor for the elevation, 0 day ... 1 night
};
Daylight daylightAt(float hour);
// Whether the rain (Preferences::rain's 0–1) counts as the Web's yes-or-no rain for the lamps.
bool isRaining(float rain);
// The automatic lamps, the player's and the traffic's: dark as the Web judges it, or raining.
bool lampsLit(float hour, float rain);
} // namespace tokyo
