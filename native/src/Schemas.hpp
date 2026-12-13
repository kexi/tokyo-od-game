#pragma once
#include "Data.hpp"
#include <memory>

namespace tokyo {
// JSON Schema checks one event. Both lint and replay also need its place
// in the session and the identity of the command it completes.
class TraceSequence {
    struct Pending {
        string requestId, op;
    };
    string traceId, build;
    uint64_t seq = 0, elapsedUs = 0;
    bool began = false, ended = false, shutdown = false;
    std::unordered_map<string, Pending> pending;

  public:
    string accept(const Json& event);
    string finish() const;
    const string& sourceId() const { return traceId; }
    const string& sourceBuild() const { return build; }
};
class Schemas {
    struct Impl;
    std::unique_ptr<Impl> impl;

  public:
    explicit Schemas(const fs::path& dir);
    ~Schemas();
    string error(const string& kind, const Json& row) const;
    int checkFile(const string& kind, const fs::path& path) const;
    void test() const;
};
} // namespace tokyo
