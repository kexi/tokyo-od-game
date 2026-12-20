#pragma once
#include "Core.hpp"
#include <atomic>

namespace tokyo {
// One HTTP GET as the game makes it (libcurl: 3 s to connect, 11 s in all, the game's User-Agent, a
// 404 or 403 as no bytes), optionally frozen into a replay folder under an FNV hash of the URL, as
// --tiles records and replays. The survey stream and the map tiles each own one: a missing map tile
// must not mark the survey's snapshot incomplete, which makes Stream::load throw.
struct Fetch {
    explicit Fetch(fs::path folder = {}, bool replayOnly = false);
    Fetch(const Fetch&) = delete;
    Fetch& operator=(const Fetch&) = delete;
    fs::path replayFolder;
    bool readOnly = false;
    // Set when a replay lacks a response; cleared by the owner before a batch.
    std::atomic<bool> missing{false};
    // Cancels every transfer in flight and refuses new ones.
    std::atomic<bool> stop{false};
    Bytes get(const string& url);
    // The snapshot file a URL is frozen to (empty without a replay folder).
    fs::path snapshot(const string& url) const;
};
} // namespace tokyo
