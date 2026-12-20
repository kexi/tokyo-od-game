#pragma once
#include "Atlas.hpp"
#include "Fetch.hpp"
#include <chrono>
#include <condition_variable>
#include <deque>
#include <list>
#include <memory>
#include <mutex>
#include <span>
#include <thread>
#include <unordered_map>
#include <unordered_set>

// CoreGraphics's image, declared only: including CoreGraphics here would bring MacTypes' global Point
// into every file that sees the API and clash with tokyo::Point under `using namespace tokyo`.
struct CGImage;

namespace tokyo {
class Canvas;
struct Game;
struct Rect;
using TileImage = std::shared_ptr<CGImage>;
// GSI's 標準地図 tiles for the maps (tileMap.ts TileMapView.tile): fetched by worker threads, decoded
// on them, held up to `limit` and dropped in the order first asked for. A tile that fails is not
// asked for again while it is held (tileMap.ts keeps "failed"). Ask and read from one thread: the
// HUD's (desktop) or the API's; only the workers' arrivals cross threads.
class AtlasTiles {
  public:
    using Clock = std::chrono::steady_clock;
    struct Counts {
        int visible = 0, loaded = 0, failed = 0;
    };
    AtlasTiles(fs::path replayFolder, bool replayOnly, size_t limit = atlas::TILE_CACHE, int workers = 4);
    ~AtlasTiles();
    AtlasTiles(const AtlasTiles&) = delete;
    AtlasTiles& operator=(const AtlasTiles&) = delete;
    void request(std::span<const atlas::TileDraw> tiles);
    // Asks for the tiles and blocks until each has come or failed, or the deadline. The API's way to
    // a capture that does not depend on how fast the tiles came.
    bool wait(std::span<const atlas::TileDraw> tiles, Clock::time_point deadline);
    TileImage image(int z, int x, int y) const;
    // Grows by one at each arrival or failure: the desktop redraws the map on a change.
    uint64_t generation() const;
    Counts counts(std::span<const atlas::TileDraw> tiles) const;
    size_t held() const;

  private:
    enum class State { Pending, Loaded, Failed };
    struct Entry {
        State state = State::Pending;
        TileImage image;
    };
    static uint64_t key(int z, int x, int y);
    void work();
    void ask(uint64_t id);
    Fetch fetch;
    size_t limit;
    mutable std::mutex mutex;
    std::condition_variable arrived, queued;
    std::unordered_map<uint64_t, Entry> entries;
    // First-asked order, oldest at the front (the Web's Map keeps insertion order).
    std::list<uint64_t> order;
    std::deque<uint64_t> queue;
    std::unordered_set<uint64_t> warned;
    uint64_t arrivals = 0;
    bool closing = false;
    std::vector<std::thread> threads;
};
// The flat map in `area` (logical px of the HUD): the background, the tiles (or a coarser one's part
// while one comes), the play area's outside dimmed and its edge, then the start map's dots and pin.
void paintAtlas(Canvas& paint, const Rect& area, const Game& game, AtlasTiles* tiles);
} // namespace tokyo
