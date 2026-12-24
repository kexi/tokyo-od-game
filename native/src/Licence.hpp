#pragma once
#include "Core.hpp"
#include <initializer_list>
#include <string_view>

namespace tokyo {
// 行政処分 for the 累積点数 (src/game/sanctions.ts Sanction): none, a suspension of `days` that a
// 停止処分者講習 shortens by `shortened`, or a revocation with `years` of 欠格期間.
struct Sanction {
    enum class Kind { None, Suspension, Revocation };
    Kind kind = Kind::None;
    int days = 0, shortened = 0, years = 0;
    bool any() const { return kind != Kind::None; }
};
// sanctions.ts decideSanction: the tier of `prior` (the last for every 前歴 past it), revoked from its
// revoke points, else the days of the highest step reached. The tables are SanctionRules.hpp's.
Sanction decideSanction(int points, int prior);
// "none", "suspension" or "revocation": the Web's Sanction kind, as the logs and the API write it.
const char* sanctionName(Sanction::Kind kind);
// i18n.t's interpolation: each {name} in `text` replaced by its value (every occurrence).
string fill(string text, std::initializer_list<std::pair<std::string_view, string>> values);
// main.ts daysText: 「N 日」 (hud.days, hud.dayOne for 1).
string daysText(int days);
// format.ts formatYen: 「12,000 円」 (unit.yen).
string yenText(int yen);
// The 行政処分 section of 1 日の終わり (main.ts endDay and the 講習 button): the suspension or revocation
// with the points and 前歴 it was decided at, or once the course is taken the days it left; empty for none.
string sanctionText(const Sanction& sanction, int points, int prior, bool courseTaken);
// The licence's standing, as the HUD's plate (plate) and 走行記録's last line (!plate) write it: the days
// left while suspended, else the 処分 the points stand at by decideSanction. With none the plate is
// empty and the record's line 「安全運転を続けましょう」.
string licenceLine(int points, int prior, int suspendedDays, bool plate);
// The 4 rows of 今日の記録 (main.ts endDay stats): 走行距離, 違反, 反則金など and 累積点数, each a label and
// its value: the 違反 row counts the records caught and those nobody caught (a 出頭通知書 already delivered
// is caught), and 反則金など sums the caught ones' alone.
struct DayRow {
    string label, value;
};
vector<DayRow> dayRows(double metres, int violations, int caught, int uncaught, int fines, int points,
                       int prior);
} // namespace tokyo
