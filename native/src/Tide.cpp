#include "Tide.hpp"
#include <charconv>
#include <chrono>

namespace tokyo::tide {
namespace {
namespace chrono = std::chrono;
// A column as the Web's Number(slice) reads it: blanks around a whole number, a sign allowed.
// Why not accept an all-blank column as Number("   ") does (0): that would be a height at the datum
// read from a hole in the table, so the year is refused instead.
std::optional<int> wholeNumber(std::string_view field) {
    const auto first = field.find_first_not_of(" \t\r");
    if (first == std::string_view::npos)
        return std::nullopt;
    field = field.substr(first, field.find_last_not_of(" \t\r") - first + 1);
    if (field.front() == '+')
        field.remove_prefix(1);
    int value = 0;
    const auto [end, error] = std::from_chars(field.data(), field.data() + field.size(), value);
    const bool whole = error == std::errc{} && end == field.data() + field.size();
    if (!whole)
        return std::nullopt;
    return value;
}
} // namespace

std::optional<Table> parseTable(std::string_view text) {
    vector<std::string_view> lines;
    for (size_t from = 0; from <= text.size();) {
        const auto end = std::min(text.find('\n', from), text.size());
        const auto line = text.substr(from, end - from);
        if (int(line.size()) >= minLength)
            lines.push_back(line);
        from = end + 1;
    }
    if (int(lines.size()) < minDays)
        return std::nullopt;
    const auto year = wholeNumber(lines.front().substr(yearFrom, yearTo - yearFrom));
    if (!year)
        return std::nullopt;
    Table table{century + *year, {}};
    table.hourly.reserve(lines.size() * hours);
    for (const auto line : lines)
        for (int h = 0; h < hours; ++h) {
            const auto cm = wholeNumber(line.substr(size_t(h * column), size_t(column)));
            if (!cm)
                return std::nullopt;
            table.hourly.push_back(float(*cm) / cmPerMetre + DATUM);
        }
    return table;
}
std::variant<Table, string> readTable(std::string_view text, int year) {
    if (text.empty())
        return string("not published");
    auto table = parseTable(text);
    if (!table)
        return string("unreadable table");
    // The Web keeps a table only for the year it asked for (parsed?.year === year).
    if (table->year != year)
        return "table of " + std::to_string(table->year);
    return std::move(*table);
}
string tableUrl(int year) {
    return tablePrefix + std::to_string(year) + tableSuffix;
}
HourOfYear hourOfYear(std::time_t utc) {
    const auto jst = chrono::sys_seconds{chrono::seconds{utc}} + chrono::hours{9};
    const chrono::year_month_day day{chrono::floor<chrono::days>(jst)};
    const chrono::sys_days newYear{day.year() / chrono::January / 1};
    return {int(day.year()), chrono::duration<double, std::ratio<3600>>(jst - newYear).count()};
}
HourOfYear hourOfYear(const Moment& moment) {
    const auto& d = moment.date;
    const chrono::sys_days day{chrono::year{d.year} / d.month / d.day};
    const chrono::sys_days newYear{chrono::year{d.year} / chrono::January / 1};
    return {d.year, double((day - newYear).count()) * 24 + double(moment.hour)};
}

float Tides::at(HourOfYear when) const {
    const auto found = years.find(when.year);
    const bool missing = found == years.end() || !found->second;
    if (missing)
        return 0;
    const auto& table = *found->second;
    // The last hour of the year holds its final sample rather than reading past the table.
    const int i = clamp(int(std::floor(when.hours)), 0, int(table.size()) - 2);
    const float t = float(std::clamp(when.hours - i, 0., 1.));
    return table[i] + (table[i + 1] - table[i]) * t - rules::TK_MEAN;
}
std::optional<int> Tides::wanted(int year) const {
    if (years.contains(year))
        return std::nullopt;
    return year;
}
void Tides::set(int year, std::optional<Table> table) {
    // A table of fewer than two hours cannot be interpolated; it counts as a failure.
    const bool usable = table && table->hourly.size() >= 2;
    years[year] = usable ? std::optional{std::move(table->hourly)} : std::nullopt;
}
bool Tides::has(int year) const {
    const auto found = years.find(year);
    return found != years.end() && found->second.has_value();
}
} // namespace tokyo::tide
