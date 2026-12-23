#pragma once
#include "Game.hpp"

namespace tokyo {
// 違反の記録 (src/game/violationReview.ts, violationStore.ts, drivingTips.ts): the lines a record is
// shown with, its form in the saved history, and the 運転のヒント. The wording is ja.ts's (Wording.hpp),
// the tables traffic.ts's, violationStore.ts's and drivingTips.ts's (RecordRules.hpp).

// main.ts clockLabel: "M/D(曜) HH:MM" in the game's moment. Never "・祝": native keeps no holiday calendar.
string recordClock(const Moment& moment);
// traffic.ts commit's id: savedAt zero-padded to 15 digits, "-", the serial zero-padded to 4.
string recordId(int64_t savedAt, uint32_t serial);
// main.ts violationContext's place: the town, and the street when the car is on one.
string recordPlace(const string& town, const string& street);
// The game's moment in ms since the epoch (its date's JST midnight plus the hour).
int64_t momentMs(const Moment& moment);
const char* detectorName(record::Detector by);
const char* statusName(record::Status status);
// "sign" (規制速度), "statutory" (法定速度) or empty with no limit known: the Web's limitKind.
const char* limitKindName(const Ticket& ticket);

// violationReview.ts speedText: the speed, against the limit when one is known.
string speedLine(float kmh, int limit, bool posted);
// violationReview.ts statusText; caught by nobody named (none of the Web's detectors yet) is 「検挙」 alone.
string statusLine(const Ticket& ticket);
// review.articleLine: the article, 違反点数 and 反則金 (fine.amount, 0 円 too) or a criminal fine.
string articleLine(const Ticket& ticket);
// The facts under a card's title (renderReview's rows): 日時, 場所, 速度, and 内容 and 手続 when known.
vector<DayRow> reviewFacts(const Ticket& ticket);
// Of `records`, those booked in an earlier run (their session is not Trace::id()): the Web's earlier
// sessions, the history it loaded.
int fromEarlierRuns(const vector<Ticket>& records);
// The line under 違反の記録's title (main.ts openReview): n of this run, earlier of the runs before.
string reviewSummary(int n, int earlier, int points, int fines);

// drivingTips.ts tipFor: the kind's tip, else the kind without its trailing digits', else tips.default.
string tipFor(std::string_view kind);
// drivingTips.ts adviceFor: one tip per kind, the most frequent first and ties in the order they came.
vector<string> adviceFor(const vector<Ticket>& today);

// A record as the history saves it, and back; none for one this build cannot read whole (a kind or a
// status the tables do not have, a field of the wrong type), so the rest of the file still loads.
Json recordJson(const Ticket& ticket);
std::optional<Ticket> recordFrom(const Json& row);

// 違反の記録 kept on this Mac (violationStore.ts): one JSON file {version: 1, records: [...]} oldest first,
// trimmed to the newest record::keep. Why a file next to drive.json and not the Web's IndexedDB: the Mac
// has no browser storage, and the records hold no picture yet (② 02-4 brings the screen).
struct ViolationStore {
    // Every record saved at `path`, oldest first; empty with no path, no file or a file it cannot read
    // (logged as violations_unreadable), as the Web starts afresh when its storage is unavailable.
    static vector<Ticket> load(const fs::path& path);
    // Writes the newest record::keep of `records` through a temporary file (as Game::save); nothing with
    // no path. Whether it was written: a failure is logged and the game goes on, as the Web's.
    static bool save(const fs::path& path, const vector<Ticket>& records);
};
} // namespace tokyo
