#pragma once
#include "Game.hpp"
#include "RecordRules.hpp"

namespace tokyo {
// 違反の記録 (src/game/violationReview.ts, violationStore.ts, drivingTips.ts): the lines a record is
// shown with, its form in the saved history, and the 運転のヒント. The wording is ja.ts's (Wording.hpp),
// the tables violationStore.ts's and drivingTips.ts's (RecordRules.hpp); the status and the detector are
// the ledger's (Ticket::Status, Ticket::Detector) and its status line statusText.

// main.ts clockLabel: "M/D(曜) HH:MM" in the game's moment. Never "・祝": native keeps no holiday calendar.
string recordClock(const Moment& moment);
// traffic.ts commit's id, the Mac's Ticket::key: savedAt zero-padded to 15 digits, "-", the serial (the
// ledger's id) zero-padded to 4.
string recordKey(int64_t savedAt, int serial);
// main.ts violationContext's place: the town, and the street when the car is on one.
string recordPlace(const string& town, const string& street);
// The game's moment in ms since the epoch (its date's JST midnight plus the hour).
int64_t momentMs(const Moment& moment);
// "sign" (規制速度), "statutory" (法定速度) or empty with no limit known: the Web's limitKind.
const char* limitKindName(const Ticket& ticket);

// violationReview.ts speedText: the speed, against the limit when one is known.
string speedLine(float kmh, int limit, bool posted);
// review.articleLine: the article, 違反点数 and 反則金 (fine.amount, 0 円 too) or a criminal fine.
string articleLine(const Ticket& ticket);
// The facts under a card's title (renderReview's rows): 日時, 場所, 速度, and 内容 and 手続 when known.
vector<DayRow> reviewFacts(const Ticket& ticket);
// Of `records`, those booked in an earlier run (their session is not Trace::id()): the Web's earlier
// sessions, the history it loaded.
int fromEarlierRuns(const vector<Ticket>& records);
// The line under 違反の記録's title (main.ts openReview): n of this run, earlier of the runs before.
string reviewSummary(int n, int earlier, int points, int fines);

// The folder the records' pictures are kept in beside the history at `history` (shots/<key>.jpg), empty
// with no history.
fs::path shotsBeside(const fs::path& history);
// ja.ts review.replayGone with the Mac's recording (Game::replayFrames at replayHz) as its span.
string replayGoneLine();

// drivingTips.ts tipFor: the kind's tip, else the kind without its trailing digits', else tips.default.
string tipFor(std::string_view kind);
// drivingTips.ts adviceFor: one tip per kind, the most frequent first and ties in the order they came.
vector<string> adviceFor(const vector<Ticket>& today);

// A record as the history saves it, and back; none for one this build cannot read whole (a kind the
// table does not have, a status or a detector the ledger does not, a field of the wrong type), so the
// rest of the file still loads and
// the row is written back as it was (ViolationStore::Loaded::unread).
Json recordJson(const Ticket& ticket);
std::optional<Ticket> recordFrom(const Json& row);

// 違反の記録 kept on this Mac (violationStore.ts): one JSON file {version: 1, records: [...]} oldest first,
// trimmed to the newest record::keep. Why a file next to drive.json and not the Web's IndexedDB: the Mac
// has no browser storage, and the records hold no picture yet (② 02-4 brings the screen).
struct ViolationStore {
    // What a launch read: the records it can show, the rows it cannot read (a kind, a status or a
    // detector this build does not have, a field of the wrong type) as they were in the file, and whether
    // the file must be left alone (it was unreadable and could not be moved aside).
    struct Loaded {
        vector<Ticket> records;
        vector<Json> unread;
        bool blocked = false;
    };
    // Every record saved at `path`, oldest first; empty with no path or no file. A file it cannot read
    // whole (another version, broken JSON) is moved aside to `violations.json.unreadable-<ms>` and the
    // history starts afresh (logged as violations_unreadable), as the Web starts afresh when its storage
    // is unavailable. Why not leave it for the next save to overwrite: a later build's version 2, or a
    // file a crash cut short, would be lost for good.
    static Loaded load(const fs::path& path);
    // Writes the newest record::keep of `records` and every row of `unread` through a temporary file (as
    // Game::save); nothing with no path. Why the unread rows too: they are a newer build's records (an
    // older branch's build shares this folder), which the Web's IndexedDB would keep whatever their kind;
    // this build never adds to them, so they stay outside KEEP without growing. Whether it was written: a
    // failure is logged and the game goes on, as the Web's.
    static bool save(const fs::path& path, const vector<Ticket>& records, const vector<Json>& unread = {});
};
} // namespace tokyo
