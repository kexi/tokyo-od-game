#include "Schemas.hpp"
#include "KerbsideRules.hpp"
#include "Resolution.hpp"
#include <map>
#include <nlohmann/json-schema.hpp>

namespace tokyo {
namespace {
namespace schema = nlohmann::json_schema;
struct Problems : schema::basic_error_handler {
    string first;
    void error(const Json::json_pointer& path, const Json& value, const string& message) override {
        schema::basic_error_handler::error(path, value, message);
        if (first.empty())
            first = (path.empty() ? "/" : path.to_string()) + " " + message.substr(0, 512);
    }
};
using Validator = schema::json_validator;
string validate(const Validator& validator, const Json& row) {
    Problems errors;
    validator.validate(row, errors);
    return errors.first;
}
} // namespace
struct Schemas::Impl {
    std::map<string, Validator> validators;
    std::map<string, Validator> operations;
    explicit Impl(const fs::path& dir) {
        Validator meta(schema::draft7_schema_builtin, nullptr, [](const string& format, const string& value) {
            // The bundled validator has no uri-reference checker. Our schemas use local pointers only.
            if (format == "uri-reference") {
                if (!value.starts_with("#/"))
                    throw std::invalid_argument("Expected local $ref");
                return;
            }
            schema::default_string_format_check(format, value);
        });
        for (const string name : {"log", "request", "response", "benchmark"}) {
            auto definition = readJson(dir / (name + ".schema.json"));
            const auto issue = validate(meta, definition);
            if (!issue.empty())
                throw std::runtime_error(name + " schema " + issue);
            validators.try_emplace(name, definition, nullptr, schema::default_string_format_check);
            const auto verifyParts = [](const Json& values) {
                auto expected = Json::array();
                for (const auto* part : kerbside::catalog)
                    expected.push_back(part->id);
                if (values != expected)
                    throw std::invalid_argument(
                        "Kerbside schema enumeration disagrees with the asset catalog");
            };
            if (name == "response")
                verifyParts(
                    definition.at("definitions").at("streetItem").at("properties").at("kind").at("enum"));
            if (name != "request")
                continue;
            // oneOf deliberately collapses detailed failures. Preserve the field path for agents.
            for (auto branch : definition.at("oneOf")) {
                branch["definitions"] = definition.at("definitions");
                for (const auto& op : branch.at("properties").at("op").at("enum")) {
                    const auto key = op.get<string>();
                    if (key == "inspect")
                        verifyParts(branch.at("properties").at("furnitureKind").at("enum"));
                    if (key == "capture") {
                        const auto& args = branch.at("properties");
                        const bool documented = args.at("width").at("default") == fullHD.width &&
                                                args.at("height").at("default") == fullHD.height;
                        if (!documented)
                            throw std::invalid_argument("Capture dimensions disagree with the renderer");
                    }
                    if (operations.contains(key))
                        throw std::invalid_argument("Ambiguous operation " + key);
                    operations.try_emplace(key, branch, nullptr, schema::default_string_format_check);
                }
            }
        }
    }
};
Schemas::Schemas(const fs::path& dir) : impl(std::make_unique<Impl>(dir)) {
}
Schemas::~Schemas() = default;
string Schemas::error(const string& kind, const Json& row) const {
    if (!impl->validators.contains(kind))
        return "Unknown schema " + kind;
    const auto issue = validate(impl->validators.at(kind), row);
    if (kind == "request" && !issue.empty()) {
        if (!row.contains("op") || !row.at("op").is_string())
            return "/op expected a string";
        const auto op = row.at("op").get<string>();
        if (!impl->operations.contains(op))
            return "/op unknown operation, see help";
        const auto detail = validate(impl->operations.at(op), row);
        if (!detail.empty())
            return detail;
    }
    if (kind == "log" && issue.empty() && row.at("event") == "api_request") {
        const auto& command = row.at("command");
        const auto invalid = error("request", command);
        if (!invalid.empty())
            return "/command" + invalid;
        if (command.at("op") != row.at("op"))
            return "/op differs from command";
        if (command.contains("requestId") && command.at("requestId") != row.at("requestId"))
            return "/requestId differs from command";
    }
    return issue;
}
string TraceSequence::accept(const Json& row) {
    const string event = row.at("event");
    const string span = row.at("spanId");
    if (ended)
        return "Event after session_end";
    const bool first = seq == 0;
    if (first) {
        traceId = row.at("traceId").get<string>();
        build = row.at("build").get<string>();
    }
    const bool same = row.at("traceId") == traceId && row.at("build") == build;
    if (!same)
        return "Changed traceId or build";
    const bool contiguous = row.at("seq") == seq + 1;
    if (!contiguous)
        return "Missing or repeated sequence";
    const auto elapsed = row.at("elapsedUs").get<uint64_t>();
    const bool backwards = elapsed < elapsedUs;
    if (backwards)
        return "Decreasing elapsedUs";
    elapsedUs = elapsed;
    ++seq;
    const bool start = event == "session_start";
    const bool logUnavailable = first && event == "log_disabled";
    if (logUnavailable)
        return {};
    if (start) {
        if (began)
            return "Repeated session_start";
        began = true;
        return {};
    }
    if (!began)
        return "Expected session_start";
    const bool end = event == "session_end";
    if (end) {
        ended = true;
        return finish();
    }
    const bool request = event == "api_request";
    if (request) {
        if (shutdown)
            return "API command after shutdown";
        const bool duplicate = pending.contains(span);
        if (duplicate)
            return "Duplicate pending request";
        pending.emplace(span, Pending{row.at("requestId"), row.at("op")});
        shutdown = row.at("op") == "shutdown";
        return {};
    }
    const bool response = event == "api_response", rejected = event == "api_error";
    if (!response && !rejected)
        return {};
    const auto it = pending.find(span);
    // Syntax and schema errors are reported before a command is admitted.
    const bool unmatched = it == pending.end();
    if (unmatched)
        return rejected ? "" : "Unmatched API response";
    const bool matches = row.at("requestId") == it->second.requestId && row.at("op") == it->second.op;
    pending.erase(it);
    return matches ? "" : "Response requestId or op differs from command";
}
string TraceSequence::finish() const {
    const bool unanswered = !pending.empty();
    if (unanswered)
        return "Missing API response";
    return ended ? "" : "Missing session_end";
}

int Schemas::checkFile(const string& kind, const fs::path& path) const {
    if (kind == "benchmark") {
        const auto issue = error(kind, readJson(path));
        std::cout << Json{{"schema", kind},
                          {"file", path.string()},
                          {"invalid", int(!issue.empty())},
                          {"error", issue}}
                         .dump()
                  << '\n';
        return issue.empty() ? 0 : 1;
    }
    std::ifstream input(path);
    if (!input)
        throw std::runtime_error("Cannot open " + path.string());
    string line;
    size_t number = 0;
    int invalid = 0;
    TraceSequence sequence;
    while (std::getline(input, line)) {
        ++number;
        string reason;
        try {
            const auto row = Json::parse(line);
            reason = error(kind, row);
            const bool validLog = kind == "log" && reason.empty();
            if (validLog)
                reason = sequence.accept(row);
        } catch (const Json::exception& e) {
            reason = e.what();
        }
        if (reason.empty())
            continue;
        invalid++;
        if (invalid <= 10)
            std::cout
                << Json{{"schema", kind}, {"file", path.string()}, {"line", number}, {"error", reason}}.dump()
                << '\n';
    }
    if (!input.eof() || !number)
        throw std::runtime_error("Unreadable or empty " + path.string());
    const bool checkEnd = kind == "log" && !invalid;
    if (checkEnd) {
        const auto reason = sequence.finish();
        if (!reason.empty()) {
            ++invalid;
            std::cout << Json{{"schema", kind},
                              {"file", path.string()},
                              {"line", number + 1},
                              {"error", reason}}
                             .dump()
                      << '\n';
        }
    }
    std::cout
        << Json{{"schema", kind}, {"lines", number}, {"invalid", invalid}, {"file", path.string()}}.dump()
        << '\n';
    return invalid ? 1 : 0;
}
void Schemas::test() const {
    auto check = [&](const string& name, const Json& value, bool pass) {
        const auto reason = error(name, value);
        if (pass != reason.empty())
            throw std::runtime_error(name + " validation disagrees: " + reason + " " + value.dump());
    };
    Json entry = {{"ts", "2026-01-01T00:00:00.000Z"},
                  {"seq", 1},
                  {"elapsedUs", 0},
                  {"build", "test"},
                  {"level", "info"},
                  {"traceId", "2be284f3-6012-4793-9991-aa9db82fddbd"},
                  {"spanId", "session"},
                  {"event", "session_start"},
                  {"engine", "metal"},
                  {"mode", "api"},
                  {"log", ""}};
    check("log", entry, true);
    for (const auto* key : {"traceId", "event", "mode", "ts", "spanId", "seq"}) {
        auto broken = entry;
        broken.erase(key);
        check("log", broken, false);
    }
    for (const auto& change : vector<Json>{{{"event", "invented"}},
                                           {{"level", "error"}},
                                           {{"mode", 52}},
                                           {{"bogus", true}},
                                           {{"ts", "invalid"}}}) {
        auto broken = entry;
        broken.update(change);
        check("log", broken, false);
    }
    auto district = entry;
    district.update({{"level", "warn"},
                     {"event", "closures_implausible_share"},
                     {"closedRoads", 268},
                     {"streets", 415},
                     {"maxShare", .5},
                     {"x", 0.},
                     {"z", 0.}});
    check("log", district, true);
    district["maxShare"] = 50;
    check("log", district, false);
    check("benchmark", {{"backend", "metal4"}}, false);
    check("request", {{"op", "schema"}, {"kind", "benchmark"}}, true);
    check("request", {{"op", "step"}, {"throttle", .7}, {"ticks", 60}}, true);
    check("request", {{"op", "step"}, {"ticks", 2}, {"seconds", 2}}, false);
    check("request", {{"op", "step"}, {"brake", 1.01}}, false);
    check("request", {{"op", "step"}, {"throtle", 1}}, false);
    Json until = {{"op", "until"}, {"path", "/speedKmh"}, {"lte", 2}};
    check("request", until, false);
    for (int ticks : {0, 1, 108000, 108001}) {
        until["maxTicks"] = ticks;
        check("request", until, ticks == 1 || ticks == 108000);
    }
    until.update({{"op", "expect"}, {"maxTicks", 60}});
    check("request", until, false);
    check("request", {{"op", "warp"}, {"lat", 35.6}}, false);
    check("request", {{"op", "capture"}, {"name", "../out"}}, false);
    check("request", {{"op", "capture"}, {"width", fullHD.width}, {"height", fullHD.height}}, true);
    check("request", {{"op", "capture"}, {"width", 1024}, {"height", 768}}, true);
    const Json eye = {{"lat", 35.68}, {"lon", 139.765}, {"h", 15}, {"ref", "ground"}};
    Json camera = {{"op", "capture"}, {"view", {{"eye", eye}}}};
    check("request", camera, false);
    camera["view"]["lookAt"] = {{"lat", 35.679}, {"lon", 139.764}};
    check("request", camera, true);
    camera["view"]["fov"] = 150;
    check("request", camera, false);
    camera["view"]["fov"] = 52;
    camera["view"]["eye"]["ref"] = "ellipsoid";
    check("request", camera, false);
    camera["view"]["eye"] = eye;
    camera["probes"] = Json::array({{{"point", eye}}});
    check("request", camera, false);
    camera["probes"][0]["id"] = "head";
    check("request", camera, true);
    camera["probes"][0]["point"]["lat"] = 91;
    check("request", camera, false);
    check("request", {{"op", "inspect"}, {"furnitureKind", "mapBoard"}}, true);
    check("request", {{"op", "inspect"}, {"streetAudit", false}, {"furnitureKind", "bike"}}, false);
    check("request", {{"op", "inspect"}, {"furnitureKind", "bikeRackk"}}, false);
    check("request", {{"op", "inspect"}, {"streetAudit", true}}, true);
    check("request", {{"op", "inspect"}, {"streetAudit", "true"}}, false);
    check("request", {{"op", "warp"}, {"start", 0}}, true);
    check("request", {{"op", "warp"}, {"start", 1}, {"bearing", 35}, {"layer", "underpass"}}, true);
    check("request", {{"op", "warp"}, {"start", 1}, {"bearing", 360}}, false);
    check("request", {{"op", "route"}, {"start", 0}, {"layer", "underpass"}}, false);
    check("response", {{"ok", true}, {"state", Json::object()}}, false);
    std::cout << Json{{"schemas", impl->validators.size()}, {"draft", 7}, {"selfTest", "passed"}}.dump()
              << '\n';
}
} // namespace tokyo
