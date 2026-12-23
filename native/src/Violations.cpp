#include "Violations.hpp"
#include "Stamp.hpp"
#include "Wording.hpp"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <limits>

namespace tokyo {
namespace {
template <typename Enum, size_t N>
std::optional<Enum> named(const char* const (&names)[N], std::string_view name) {
    for (size_t i = 0; i < N; ++i)
        if (name == names[i])
            return Enum(i);
    return std::nullopt;
}
string padded(int64_t value, int width) {
    char text[32];
    std::snprintf(text, sizeof text, "%0*lld", width, static_cast<long long>(value));
    return text;
}
const char* caughtBy(record::Detector by) {
    using enum record::Detector;
    switch (by) {
    case patrol:
        return words::review_by_patrol;
    case officer:
        return words::review_by_officer;
    case orbis:
        return words::review_by_orbis;
    case orbisPortable:
        return words::review_by_orbisPortable;
    case accident:
        return words::review_by_accident;
    case parking:
        return words::review_by_parking;
    case sns:
        return words::review_by_sns;
    }
    return words::review_by_accident;
}
} // namespace
string recordClock(const Moment& moment) {
    const int minutes = moment.minutes();
    char clock[8];
    std::snprintf(clock, sizeof clock, "%02d:%02d", minutes / 60, minutes % 60);
    return std::to_string(moment.date.month) + "/" + std::to_string(moment.date.day) + "(" +
           record::weekdays[clamp(moment.weekday, 0, 6)] + ") " + clock;
}
string recordId(int64_t savedAt, uint32_t serial) {
    return padded(savedAt, 15) + "-" + padded(serial, 4);
}
string recordPlace(const string& town, const string& street) {
    return street.empty() ? town : town + " " + street;
}
int64_t momentMs(const Moment& moment) {
    using namespace std::chrono;
    const auto& d = moment.date;
    const sys_days day{year{d.year} / month{unsigned(d.month)} / std::chrono::day{unsigned(d.day)}};
    // JST is UTC+9 all year: the day's midnight in Japan is 9 hours before UTC's.
    const auto midnight = duration_cast<milliseconds>(day.time_since_epoch()) - hours{9};
    return midnight.count() + int64_t(moment.minutes()) * 60'000;
}
const char* detectorName(record::Detector by) {
    return record::detectorNames[size_t(by)];
}
const char* statusName(record::Status status) {
    return record::statusNames[size_t(status)];
}
const char* limitKindName(const Ticket& ticket) {
    if (ticket.limit <= 0)
        return "";
    return ticket.limitPosted ? "sign" : "statutory";
}
string speedLine(float kmh, int limit, bool posted) {
    const string speed = std::to_string(int(std::lround(kmh)));
    if (limit <= 0)
        return fill(words::review_kmh, {{"kmh", speed}});
    return fill(posted ? words::review_kmhSign : words::review_kmhStatutory,
                {{"kmh", speed}, {"limit", std::to_string(limit)}});
}
string statusLine(const Ticket& ticket) {
    using enum record::Status;
    switch (ticket.status) {
    case caught: {
        if (ticket.by)
            return fill(words::review_caught, {{"by", caughtBy(*ticket.by)}});
        // 「検挙」 alone: review.caught's word before its （{by}）. Why not the Web's fallback to 事故の処理
        // (`v.by ?? "accident"`): there every caught record has its detector, and the Mac books the
        // violations no patrol saw as 検挙 too, which would read as accidents.
        const string text = words::review_caught;
        const auto open = text.find("（");
        return open == string::npos ? text : text.substr(0, open);
    }
    case notice:
        return words::review_notice;
    case uncaught:
        break;
    }
    return words::review_uncaught;
}
string articleLine(const Ticket& ticket) {
    const string fine = ticket.criminal ? string(words::fine_criminal)
                                        : fill(words::fine_amount, {{"n", grouped(ticket.fine)}});
    return fill(words::review_articleLine,
                {{"article", ticket.article},
                 {"points", fill(words::violation_points, {{"n", std::to_string(ticket.points)}})},
                 {"fine", fine}});
}
vector<DayRow> reviewFacts(const Ticket& ticket) {
    vector<DayRow> rows{{words::review_when, ticket.clock},
                        {words::review_where, ticket.place},
                        {words::review_speed, speedLine(ticket.speedKmh, ticket.limit, ticket.limitPosted)}};
    if (!ticket.detail.empty())
        rows.push_back({words::review_what, ticket.detail});
    if (!ticket.procedure.empty())
        rows.push_back({words::review_procedure, ticket.procedure});
    return rows;
}
int fromEarlierRuns(const vector<Ticket>& records) {
    const string session = Trace::id();
    return int(
        std::count_if(records.begin(), records.end(), [&](const Ticket& t) { return t.session != session; }));
}
string reviewSummary(int n, int earlier, int points, int fines) {
    return fill(earlier > 0 ? words::dialog_reviewSummaryEarlier : words::dialog_reviewSummary,
                {{"n", std::to_string(n)},
                 {"earlier", std::to_string(earlier)},
                 {"points", std::to_string(points)},
                 {"fines", grouped(fines)}});
}
string tipFor(std::string_view kind) {
    const auto find = [](std::string_view key) -> const char* {
        for (const auto& tip : record::tips)
            if (key == tip.kind)
                return tip.text;
        return nullptr;
    };
    if (const auto* text = find(kind))
        return text;
    // `kind.replace(/\d+$/, "")`: a numbered kind (a speed band, an injury's) shares its family's tip.
    const auto digits = kind.find_last_not_of("0123456789");
    const bool numbered = digits != std::string_view::npos && digits + 1 < kind.size();
    if (numbered)
        if (const auto* text = find(kind.substr(0, digits + 1)))
            return text;
    return record::tipDefault;
}
vector<string> adviceFor(const vector<Ticket>& today) {
    // Counted in the order the kinds first came, then sorted stably by count: a tie keeps that order, as
    // the Web's Map in insertion order through toSorted.
    vector<std::pair<string, int>> counts;
    for (const auto& ticket : today) {
        const string kind = lawKey(ticket.kind);
        const auto seen =
            std::find_if(counts.begin(), counts.end(), [&](const auto& c) { return c.first == kind; });
        if (seen == counts.end())
            counts.emplace_back(kind, 1);
        else
            ++seen->second;
    }
    std::stable_sort(counts.begin(), counts.end(),
                     [](const auto& a, const auto& b) { return a.second > b.second; });
    vector<string> tips;
    tips.reserve(counts.size());
    for (const auto& [kind, count] : counts)
        tips.push_back(tipFor(kind));
    return tips;
}
Json recordJson(const Ticket& t) {
    Json row = {{"id", t.id},
                {"savedAt", t.savedAt},
                {"session", t.session},
                {"kind", lawKey(t.kind)},
                {"label", t.name},
                {"article", t.article},
                {"points", t.points},
                {"fine", t.fine},
                {"criminal", t.criminal},
                {"status", statusName(t.status)},
                {"seconds", t.seconds},
                {"context",
                 {{"clock", t.clock},
                  {"place", t.place},
                  {"lat", t.lat},
                  {"lon", t.lon},
                  {"kmh", t.speedKmh},
                  {"limit", t.limit > 0 ? Json(t.limit) : Json(nullptr)},
                  {"limitKind", t.limit > 0 ? Json(limitKindName(t)) : Json(nullptr)}}}};
    if (t.by)
        row["by"] = detectorName(*t.by);
    if (!t.detail.empty())
        row["context"]["detail"] = t.detail;
    if (!t.procedure.empty())
        row["procedure"] = t.procedure;
    if (!t.absorbedBy.empty())
        row["absorbedBy"] = t.absorbedBy;
    return row;
}
std::optional<Ticket> recordFrom(const Json& row) {
    try {
        const auto kind = lawKind(row.at("kind").get<string>());
        const auto status = named<record::Status>(record::statusNames, row.at("status").get<string>());
        if (!kind || !status)
            return std::nullopt;
        Ticket t;
        t.kind = *kind;
        t.status = *status;
        t.id = row.at("id").get<string>();
        t.savedAt = row.at("savedAt").get<int64_t>();
        t.session = row.value("session", string());
        t.name = row.at("label").get<string>();
        t.article = row.value("article", string());
        t.points = std::max(0, row.at("points").get<int>());
        t.fine = std::max(0, row.value("fine", 0));
        t.criminal = row.value("criminal", false);
        t.seconds = std::max(0.f, row.value("seconds", 0.f));
        if (row.contains("by")) {
            const auto by = named<record::Detector>(record::detectorNames, row.at("by").get<string>());
            if (!by)
                return std::nullopt;
            t.by = by;
        }
        t.procedure = row.value("procedure", string());
        t.absorbedBy = row.value("absorbedBy", string());
        const auto& c = row.at("context");
        t.clock = c.value("clock", string());
        t.place = c.value("place", string());
        t.lat = c.value("lat", 0.);
        t.lon = c.value("lon", 0.);
        t.speedKmh = std::max(0.f, c.value("kmh", 0.f));
        const auto& limit = c.at("limit");
        t.limit = limit.is_null() ? 0 : std::max(0, limit.get<int>());
        const auto& limitKind = c.at("limitKind");
        t.limitPosted = !limitKind.is_null() && limitKind.get<string>() == "sign";
        t.detail = c.value("detail", string());
        return t;
    } catch (const Json::exception&) {
        return std::nullopt;
    }
}
namespace {
int64_t microsSince(std::chrono::steady_clock::time_point began) {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - began)
        .count();
}
// Beside `path`, a name no file has yet: violations.json.unreadable-<ms>, then -<ms>-2 … Why not the ms
// alone: a rename onto an existing file replaces it, so a copy set aside in the same millisecond as an
// earlier one would take its place.
fs::path asidePath(const fs::path& path) {
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                        std::chrono::system_clock::now().time_since_epoch())
                        .count();
    const string base = path.filename().string() + ".unreadable-" + std::to_string(ms);
    fs::path aside = path.parent_path() / base;
    for (int n = 2; fs::exists(aside); ++n)
        aside = path.parent_path() / (base + "-" + std::to_string(n));
    return aside;
}
// A row's savedAt where it reads as a number, else the oldest: the order save merges rows in.
int64_t savedAtOf(const Json& row) {
    const bool timed = row.is_object() && row.contains("savedAt") && row.at("savedAt").is_number();
    if (!timed)
        return std::numeric_limits<int64_t>::min();
    return row.at("savedAt").get<int64_t>();
}
} // namespace
ViolationStore::Loaded ViolationStore::load(const fs::path& path) {
    if (path.empty() || !fs::exists(path))
        return {};
    const auto began = std::chrono::steady_clock::now();
    Loaded loaded;
    try {
        const auto file = readJson(path);
        if (file.value("version", 0) != 1)
            throw std::runtime_error("unknown version");
        for (const auto& row : arrayOf(file, "records")) {
            auto record = recordFrom(row);
            if (record)
                loaded.records.push_back(std::move(*record));
            else
                loaded.unread.push_back(row);
        }
    } catch (const std::exception& e) {
        const auto aside = asidePath(path);
        std::error_code failed;
        fs::rename(path, aside, failed);
        if (failed) {
            // The file stays where it is and this launch never writes over it (Game::keepHistory).
            log("violations_unreadable", {{"reason", string(e.what()) + "; not moved: " + failed.message()}});
            return {.blocked = true};
        }
        log("violations_unreadable", {{"reason", e.what()}, {"movedTo", aside.filename().string()}});
        return {};
    }
    // Oldest first by savedAt, as loadViolations sorts them; the file's order breaks ties.
    auto& records = loaded.records;
    std::stable_sort(records.begin(), records.end(),
                     [](const Ticket& a, const Ticket& b) { return a.savedAt < b.savedAt; });
    const bool overfull = records.size() > size_t(record::keep);
    if (overfull)
        records.erase(records.begin(), records.end() - record::keep);
    log("violations_loaded", {{"records", records.size()},
                              {"skippedRecords", loaded.unread.size()},
                              {"durationUs", microsSince(began)}});
    return loaded;
}
bool ViolationStore::save(const fs::path& path, const vector<Ticket>& records, const vector<Json>& unread) {
    if (path.empty())
        return false;
    const auto began = std::chrono::steady_clock::now();
    const size_t kept = std::min(records.size(), size_t(record::keep));
    vector<std::pair<int64_t, Json>> rows;
    rows.reserve(kept + unread.size());
    for (const auto& row : unread)
        rows.emplace_back(savedAtOf(row), row);
    for (auto it = records.end() - std::ptrdiff_t(kept); it != records.end(); ++it)
        rows.emplace_back(it->savedAt, recordJson(*it));
    // Oldest first, as the records are: a row without a savedAt leads, and a tie keeps the order above.
    std::stable_sort(rows.begin(), rows.end(),
                     [](const auto& a, const auto& b) { return a.first < b.first; });
    auto list = Json::array();
    for (auto& [at, row] : rows)
        list.push_back(std::move(row));
    try {
        fs::create_directories(path.parent_path());
        fs::path tmp = path;
        tmp += ".tmp";
        std::ofstream out(tmp);
        out << Json{{"version", 1}, {"records", std::move(list)}}.dump() << '\n';
        out.close();
        if (!out)
            throw std::runtime_error("Could not write the violation history");
        fs::rename(tmp, path);
    } catch (const std::exception& e) {
        log("violations_save_failed", {{"reason", e.what()}});
        return false;
    }
    log("violations_saved",
        {{"records", kept}, {"unreadableRecords", unread.size()}, {"durationUs", microsSince(began)}});
    return true;
}
void Game::loadHistory(const fs::path& path) {
    auto loaded = ViolationStore::load(path);
    history = std::move(loaded.records);
    historyUnread = std::move(loaded.unread);
    historyBlocked = loaded.blocked;
}
bool Game::keepHistory(const fs::path& path) {
    const bool due = !path.empty() && historyDirty && !historyBlocked;
    if (!due)
        return false;
    historyDirty = false;
    return ViolationStore::save(path, records(), historyUnread);
}
} // namespace tokyo
