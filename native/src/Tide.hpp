#pragma once
#include "Clock.hpp"
#include "StreetRules.hpp"
#include "TideRules.hpp"
#include <ctime>
#include <map>
#include <string_view>
#include <variant>

// The tide in Tokyo from JMA's 潮位表 (東京・晴海, station TK), as the Web's src/world/tide.ts: hourly
// astronomical predictions per year as fixed-width text. The tidal water will rise and fall with it (12d).
namespace tokyo::tide {
// The largest rise above the mean level in the predictions (m), as tide.ts derives it.
inline constexpr float AMPLITUDE = HIGH - rules::TK_MEAN;
// One year of predictions: T.P. metres per hour from 1 January 00:00 JST.
struct Table {
    int year = 0;
    vector<float> hourly;
};
// The text of one year's table (parseTideTable): a line per day of 24 heights in cm above the datum,
// then the year's two digits. Lines shorter than a day's are skipped; nothing if fewer than a year's
// days remain or a column is not a number.
std::optional<Table> parseTable(std::string_view text);
// A download read for the year that was asked for: the table, or why it is not one (the reason
// tide_table_failed logs). An empty body is how Fetch reports a 404 or 403 (a year JMA has not published).
std::variant<Table, string> readTable(std::string_view text, int year);
// The URL of a year's table.
string tableUrl(int year);
// Hours since 1 January 00:00 JST of the moment's (JST) year, and that year.
struct HourOfYear {
    int year = 0;
    double hours = 0;
    bool operator==(const HourOfYear&) const = default;
};
HourOfYear hourOfYear(std::time_t utc);
// The game's moment is already the day and the hour in Japan.
HourOfYear hourOfYear(const Moment& moment);

// The years' tables, each tried once: a year that failed stays at the mean, as the Web's TokyoTide.
class Tides {
  public:
    // The tide at that hour, as metres above (or below) the mean level; 0 without the year's table.
    float at(HourOfYear when) const;
    // The year to fetch for that moment, unless it was already tried.
    std::optional<int> wanted(int year) const;
    // The result of trying a year; nothing for a failure.
    void set(int year, std::optional<Table> table);
    bool has(int year) const;

  private:
    std::map<int, std::optional<vector<float>>> years;
};
} // namespace tokyo::tide
