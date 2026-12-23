#include "Licence.hpp"
#include "SanctionRules.hpp"
#include "Stamp.hpp"
#include "Wording.hpp"
#include <cstdio>
#include <iterator>

namespace tokyo {
Sanction decideSanction(int points, int prior) {
    const int last = int(std::size(sanction::tiers)) - 1;
    const auto& tier = sanction::tiers[clamp(prior, 0, last)];
    const bool revoked = points >= tier.revoke;
    if (revoked) {
        const int lastYear = int(std::size(sanction::revocationYears)) - 1;
        return {Sanction::Kind::Revocation, 0, 0, sanction::revocationYears[clamp(prior, 0, lastYear)]};
    }
    int days = 0;
    for (const auto& step : tier.steps)
        if (points >= step.from)
            days = step.days;
    if (days <= 0)
        return {};
    int off = 0;
    for (const auto& entry : sanction::shortened)
        if (entry.days == days)
            off = entry.off;
    return {Sanction::Kind::Suspension, days, off, 0};
}
const char* sanctionName(Sanction::Kind kind) {
    switch (kind) {
    case Sanction::Kind::Suspension:
        return "suspension";
    case Sanction::Kind::Revocation:
        return "revocation";
    case Sanction::Kind::None:
        break;
    }
    return "none";
}
string fill(string text, std::initializer_list<std::pair<std::string_view, string>> values) {
    for (const auto& [name, value] : values) {
        const string key = "{" + string(name) + "}";
        for (auto at = text.find(key); at != string::npos; at = text.find(key, at + value.size()))
            text.replace(at, key.size(), value);
    }
    return text;
}
string daysText(int days) {
    return fill(days == 1 ? words::hud_dayOne : words::hud_days, {{"n", grouped(days)}});
}
string yenText(int yen) {
    return fill(words::unit_yen, {{"n", grouped(yen)}});
}
string sanctionText(const Sanction& sanction, int points, int prior, bool courseTaken) {
    using enum Sanction::Kind;
    const bool shortened = courseTaken && sanction.kind == Suspension;
    if (shortened)
        return fill(words::dayEnd_courseTaken, {{"days", std::to_string(sanction.days)}});
    if (sanction.kind == Suspension)
        return fill(words::dayEnd_suspension, {{"days", std::to_string(sanction.days)},
                                               {"points", std::to_string(points)},
                                               {"prior", std::to_string(prior)},
                                               {"short", std::to_string(sanction.shortened)},
                                               {"min", std::to_string(sanction.days - sanction.shortened)}});
    if (sanction.kind == Revocation)
        return fill(words::dayEnd_revocation, {{"points", std::to_string(points)},
                                               {"prior", std::to_string(prior)},
                                               {"years", std::to_string(sanction.years)}});
    return {};
}
string licenceLine(int points, int prior, int suspendedDays, bool plate) {
    if (suspendedDays > 0)
        return "免許停止中　あと " + daysText(suspendedDays);
    switch (decideSanction(points, prior).kind) {
    case Sanction::Kind::Revocation:
        return plate ? "免許取消の対象" : "免許取消";
    case Sanction::Kind::Suspension:
        return plate ? "免許停止の対象" : "免許停止";
    case Sanction::Kind::None:
        break;
    }
    return plate ? "" : "安全運転を続けましょう";
}
vector<DayRow> dayRows(double metres, int violations, int caught, int uncaught, int fines, int points,
                       int prior) {
    char km[32];
    std::snprintf(km, sizeof km, "%.1f", metres / 1000);
    return {
        {words::dayEnd_distance, fill(words::dayEnd_km, {{"km", km}})},
        {words::dayEnd_violations,
         fill(words::dayEnd_violationCount, {{"n", std::to_string(violations)},
                                             {"caught", std::to_string(caught)},
                                             {"uncaught", std::to_string(uncaught)}})},
        {words::dayEnd_fines, yenText(fines)},
        {words::dayEnd_points, fill(words::dayEnd_pointsValue,
                                    {{"points", std::to_string(points)}, {"prior", std::to_string(prior)}})},
    };
}
} // namespace tokyo
