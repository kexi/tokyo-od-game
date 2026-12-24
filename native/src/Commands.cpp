#include "Automation.hpp"

namespace tokyo {
namespace {
constexpr auto help = R"(Tokyo Open Drive  |  macOS / Metal

  --offline                                  同梱データで起動
  --no-web-roads                             地上の道を Web 版の計算ではなく Mac 版の計算で敷く（どのコマンドにも
                                             付けられる。TOKYO_WEB_ROADS=0 でも同じ）
  --api [options]                            JSON Lines を標準入出力で送受信
  --script FILE.jsonl [options]              シナリオを実行
  --replay TRACE.jsonl [options]             完全なトレースを検証してから操作を再実行
  --serve NAME [--window] [options]          ローカルのテストセッションを開始
  --cli [--session NAME] OP [key=value ...]  セッション指定がなければ単発実行
  --check-schema [request|response|log|benchmark FILE]  JSON と JSON Lines を検証
  --benchmark [--renderer auto|metal4|direct] [--preset drive|cabin|parked]
              [--mode throughput|latency|stages] [--frames N] [--width W] [--height H]
              [--start N] [--tiles DIR] [--out DIR] [--bloom high|low|off]
              [--blur strong|light|off] [--rain-glass on|off]
              [--shadows 4096|2048|1024|off] [--antialias on|off]
              [--reflections high|low|off] [--windows rooms|lit|flat]
              [--wet-roads full|simple|off]
                                             描画計測と比較用画像の出力
  --check                                    Metal 実機テスト
  --compare-renderers [--tiles DIR] [--out DIR] [--shadows ...] [--antialias on|off]
                      [--reflections ...] [--windows ...] [--wet-roads ...]
                                             従来版と Metal 4 の画素・描画命令を検証
  --check-ane                                Core ML の実行計画、誤差、処理時間
  --measure-drive SECONDS TILES              実時間の自動運転で、街の作り直しとフレームの時間・メモリを計測
  --smoke                                    ウインドウと入力の実機テスト

  撮影と描画計測の既定サイズは 1920×1080。capture は width と height で変更できます。

  --out DIR     画像と状態の出力先 (.qa/mac/api)
  --logs DIR    ログの出力先 (.qa/logs)
  --tiles DIR   収録済みのタイルをオフラインで再現
  --live        地形・建物の取得を許可 (--tiles と併用すると記録)

  --cli help
  --cli schema kind=request
  --cli --session demo step seconds=2 throttle=0.6
  --cli --session demo until path=/distanceM gte=50 maxTicks=1200
  --cli --session demo capture name=turn
  --cli --session demo shutdown
)";
string pop(std::span<char*>& args) {
    if (args.empty())
        throw std::invalid_argument("Missing argument. See --help");
    string value = args.front();
    args = args.subspan(1);
    return value;
}
string cli(std::span<char*> args) {
    Json request = {{"op", pop(args)}};
    while (!args.empty()) {
        auto key = pop(args);
        const auto pos = key.find('=');
        const bool option = key.starts_with("--");
        if (pos == string::npos && !option)
            throw std::invalid_argument("Expected key=value or --key value");
        const string value = pos == string::npos ? pop(args) : key.substr(pos + 1);
        key = key.substr(0, pos);
        if (option)
            key.erase(0, 2);
        if (request.contains(key))
            throw std::invalid_argument("Duplicate field " + key);
        const bool asText =
            key == "requestId" || key == "query" || key == "name" || key == "text" || key == "path";
        Json parsed = asText ? Json(value) : Json::parse(value, nullptr, false);
        if (parsed.is_discarded())
            parsed = value;
        request[key] = std::move(parsed);
    }
    return request.dump();
}
int respond(const Json& response) {
    std::cout << response.dump() << '\n' << std::flush;
    if (!std::cout)
        throw std::runtime_error("Cannot write response");
    return response.at("ok").get<bool>() ? 0 : 1;
}
// Consume a whole physical line even if too large. Its tail must never become a second operation.
bool readLine(std::istream& in, string& line, size_t limit) {
    line.clear();
    char c;
    while (in.get(c)) {
        if (c == '\n')
            return true;
        if (line.size() <= limit)
            line.push_back(c);
    }
    if (!in.eof())
        throw std::runtime_error("Cannot read commands");
    return !line.empty();
}
vector<string> replayCommands(std::istream& in, const Schemas& schemas) {
    // A later corrupt row must not leave a partly executed scenario. Snapshot
    // only the commands, not all telemetry or an open-ended latest.jsonl link.
    vector<string> commands;
    TraceSequence sequence;
    size_t number = 0;
    string line;
    constexpr size_t maxLogLine = 1024 * 1024;
    while (readLine(in, line, maxLogLine)) {
        ++number;
        const auto row = Json::parse(line, nullptr, false);
        const bool malformed = line.size() > maxLogLine || row.is_discarded();
        auto reason = malformed ? string("Invalid JSON or oversized event") : schemas.error("log", row);
        if (reason.empty())
            reason = sequence.accept(row);
        if (!reason.empty())
            throw std::runtime_error("Replay line " + std::to_string(number) + ": " + reason);
        const bool request = row.at("event") == "api_request";
        if (!request)
            continue;
        auto command = row.at("command");
        command["requestId"] = row.at("requestId");
        commands.push_back(command.dump());
    }
    const auto reason = sequence.finish();
    if (!reason.empty())
        throw std::runtime_error("Incomplete replay: " + reason);
    if (commands.empty())
        throw std::runtime_error("No commands to execute");
    log("replay_validated", {{"sourceTraceId", sequence.sourceId()},
                             {"sourceBuild", sequence.sourceBuild()},
                             {"commandCount", commands.size()}});
    return commands;
}

int batch(Automation& app, std::istream& in) {
    string line;
    int status = 0;
    size_t commands = 0;
    while (!app.stopped() && readLine(in, line, requestLimit)) {
        ++commands;
        status |= respond(app.process(line));
    }
    if (!commands)
        throw std::runtime_error("No commands to execute");
    return status;
}
} // namespace
int runCommands(const fs::path& resources, std::span<char*> args) {
    const auto mode = pop(args);
    if (mode == "--help" || mode == "-h") {
        std::cout << help;
        return 0;
    }
    const bool serving = mode == "--serve", single = mode == "--cli", replay = mode == "--replay";
    const bool scripted = mode == "--script" || replay;
    string session;
    if (serving)
        session = pop(args);
    std::ifstream file;
    if (scripted) {
        const auto filename = pop(args);
        file.open(filename);
        if (!file)
            throw std::runtime_error("Cannot read " + filename);
    }
    TestOptions options;
    fs::path logs = ".qa/logs";
    while (!args.empty() && std::string_view(args.front()).starts_with("--")) {
        const auto option = pop(args);
        if (option == "--tiles")
            options.tiles = pop(args);
        else if (option == "--out")
            options.output = pop(args);
        else if (option == "--logs")
            logs = pop(args);
        else if (option == "--live")
            options.online = true;
        else if (option == "--window" && serving)
            options.window = true;
        else if (option == "--session" && single)
            session = pop(args);
        else
            throw std::invalid_argument("Unknown option " + option);
    }
    if (single && !session.empty())
        return respond(requestLocal(session, cli(args)));
    const auto command = single ? cli(args) : "";
    if (!single && !args.empty())
        throw std::invalid_argument("Unexpected argument " + pop(args));
    if (logs.empty() || options.output.empty())
        throw std::invalid_argument("Expected a log and capture directory");
    Trace::begin(logs, resources, mode.substr(2));
    vector<string> commands;
    if (replay)
        commands = replayCommands(file, Schemas(resources / "schemas"));
    const Catalog catalog(resources);
    Automation app(catalog, options);
    if (serving)
        return serveLocal(app, session);
    log("api_ready", {{"transport", scripted ? "file"
                                    : single ? "cli"
                                             : "stdio"},
                      {"output", app.output().string()}});
    if (single)
        return respond(app.process(command));
    if (replay) {
        int status = 0;
        for (const auto& entry : commands)
            status |= respond(app.process(entry));
        return status;
    }
    return batch(app, scripted ? file : std::cin);
}
} // namespace tokyo
