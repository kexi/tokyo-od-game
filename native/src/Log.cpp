#include "Data.hpp"
#include <atomic>
#include <chrono>
#include <ctime>
#include <uuid/uuid.h>

namespace tokyo {
namespace {
using Clock = std::chrono::steady_clock;
string uuid() {
    uuid_t id{};
    uuid_generate_random(id);
    uuid_string_t buffer{};
    uuid_unparse_lower(id, buffer);
    return buffer;
}
string timestamp() {
    const auto now = std::chrono::system_clock::now();
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
    const auto t = std::time_t(ms / 1000);
    std::tm utc{};
    gmtime_r(&t, &utc);
    char text[36];
    std::strftime(text, sizeof(text), "%Y-%m-%dT%H:%M:%S", &utc);
    return string(text) + "." + std::to_string(1000 + ms % 1000).substr(1) + "Z";
}
struct Logger {
    string traceId = uuid(), build = "native-tests";
    Clock::time_point start = Clock::now();
    std::mutex lock;
    std::atomic<uint64_t> spans{0};
    uint64_t sequence = 0;
    fs::path file;
    std::ofstream out;
    size_t written = 0;
    bool active = false;
};
Logger& logger() {
    static Logger state;
    return state;
}
thread_local Trace current;
} // namespace
Trace Trace::current() {
    return tokyo::current;
}
string Trace::id() {
    return logger().traceId;
}
string Trace::build() {
    return logger().build;
}
fs::path Trace::file() {
    return logger().file;
}
void Trace::begin(const fs::path& dir, const fs::path& resources, const string& mode) {
    auto& state = logger();
    {
        // An event logged before this one carries the placeholder build and precedes session_start, so
        // the log fails its own schema check (log.schema.json). Why not renumber or hold those rows
        // back: they already went to stderr, and the fix is to open the session first.
        std::lock_guard guard(state.lock);
        const bool loggedBefore = state.sequence != 0;
        if (loggedBefore)
            throw std::logic_error("Events were logged before session_start");
    }
    std::ifstream label(resources / "build.txt");
    if (label)
        std::getline(label, state.build);
    if (!dir.empty()) {
        try {
            const fs::path root = fs::absolute(dir).lexically_normal();
            const auto path = root / timestamp().substr(0, 10) / (state.traceId + ".jsonl");
            fs::create_directories(path.parent_path());
            state.out.open(path);
            if (!state.out)
                throw std::runtime_error("Cannot create log");
            state.file = path;
            // One atomic rename keeps readers on a complete session when two tests start at once.
            const auto temp = root / (state.traceId + ".link");
            const auto latest = root / "latest.jsonl";
            if (!fs::exists(latest) || fs::is_symlink(latest)) {
                fs::create_symlink(path.lexically_relative(root), temp);
                fs::rename(temp, latest);
            }
        } catch (const std::exception& e) {
            log("log_disabled", {{"reason", e.what()}});
        }
    }
    state.active = true;
    log("session_start", {{"mode", mode}, {"engine", "metal"}, {"log", state.file.string()}});
}
void Trace::end(int status) {
    if (logger().active)
        log("session_end", {{"status", status}});
}
TraceSpan::TraceSpan(const string& name, const string& request, Trace parent) : previous(current) {
    current = {name + "-" + std::to_string(++logger().spans), parent.spanId,
               request.empty() ? parent.requestId : request};
}
TraceSpan::~TraceSpan() {
    current = std::move(previous);
}
TraceResume::TraceResume(Trace span) : previous(current) {
    current = std::move(span);
}
TraceResume::~TraceResume() {
    current = std::move(previous);
}
void log(Event event, Json values) {
    auto& state = logger();
    const auto context = Trace::current();
    std::unique_lock guard(state.lock);
    const auto elapsed =
        std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - state.start).count();
    values["ts"] = timestamp();
    values["seq"] = ++state.sequence;
    values["elapsedUs"] = elapsed;
    values["level"] = event.level;
    values["event"] = event.name;
    values["build"] = state.build;
    values["traceId"] = state.traceId;
    values["spanId"] = context.spanId;
    if (!context.parentId.empty())
        values["parentId"] = context.parentId;
    if (!context.requestId.empty())
        values["requestId"] = context.requestId;
    const auto row = values.dump(-1, ' ', false, Json::error_handler_t::replace);
    std::clog << row << '\n';
    if (!state.out.is_open())
        return;
    state.out << row << '\n';
    state.out.flush();
    state.written += row.size() + 1;
    if (state.written > 24 * 1024 * 1024) {
        if (string(event.name) == "trace_limit") {
            state.out.close();
            return;
        }
        guard.unlock();
        log("trace_limit", {{"reason", "24 MiB file limit, continuing on stderr"}});
    }
}
} // namespace tokyo
