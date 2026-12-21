#pragma once
#include "Core.hpp"
#include <iostream>
#include <mutex>
#include <nlohmann/json.hpp>

namespace tokyo {
using Json = nlohmann::json;
inline Json readJson(const fs::path& file) {
    const auto bytes = readBytes(file);
    try {
        return Json::parse(bytes);
    } catch (const Json::exception& e) {
        throw std::runtime_error(file.string() + " " + e.what());
    }
}
inline const Json& arrayOf(const Json& object, const char* field) {
    static const Json empty = Json::array();
    const auto it = object.find(field);
    return it == object.end() || !it->is_array() ? empty : *it;
}
inline Point pairAt(const Json& row, size_t i = 0) {
    return project(row.at(i).get<double>(), row.at(i + 1).get<double>());
}
inline Ring pathOf(const Json& row, size_t i = 0) {
    Ring path;
    for (; i + 1 < row.size(); i += 2)
        path.push_back(pairAt(row, i));
    return path;
}
struct Trace {
    string spanId = "session", parentId, requestId;
    static Trace current();
    static string id();
    static string build();
    static fs::path file();
    static void begin(const fs::path& dir, const fs::path& resources, const string& mode);
    static void end(int status);
};
class TraceSpan {
    Trace previous;

  public:
    explicit TraceSpan(const string& name, const string& request = {}, Trace parent = Trace::current());
    ~TraceSpan();
    TraceSpan(const TraceSpan&) = delete;
    TraceSpan& operator=(const TraceSpan&) = delete;
};
// Back in a span begun earlier, for the scope (a 移動's warp_landed frames after its warp_start). Why
// not a TraceSpan under it: that makes a child span, and the two events would not share one span id.
class TraceResume {
    Trace previous;

  public:
    explicit TraceResume(Trace span);
    ~TraceResume();
    TraceResume(const TraceResume&) = delete;
    TraceResume& operator=(const TraceResume&) = delete;
};
struct Definition {
    std::string_view name;
    const char* level;
};
inline constexpr Definition events[] = {
#include <events.inc>
};
struct Event {
    const char* name;
    const char* level = nullptr;
    consteval Event(const char* key) : name(key) {
        for (const auto& definition : events)
            if (definition.name == key) {
                level = definition.level;
                return;
            }
        throw "Register the event in schemas/log.schema.json";
    }
};
void log(Event event, Json values = Json::object());
} // namespace tokyo
