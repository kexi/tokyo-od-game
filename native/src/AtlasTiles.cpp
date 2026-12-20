#include "AtlasTiles.hpp"
#include "Apple.hpp"
#include "Data.hpp"
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>

namespace tokyo {
namespace {
// Decoded on the worker, so the HUD's thread only draws (ImageIO decodes lazily on first draw).
TileImage decodeTile(const Bytes& bytes) {
    auto data = CFDataCreate(nullptr, bytes.data(), CFIndex(bytes.size()));
    auto source = CGImageSourceCreateWithData(data, nullptr);
    CFRelease(data);
    if (!source)
        throw std::runtime_error("not an image");
    const void* keys[] = {kCGImageSourceShouldCacheImmediately};
    const void* values[] = {kCFBooleanTrue};
    auto options = CFDictionaryCreate(nullptr, keys, values, 1, &kCFTypeDictionaryKeyCallBacks,
                                      &kCFTypeDictionaryValueCallBacks);
    auto image = CGImageSourceCreateImageAtIndex(source, 0, options);
    CFRelease(options);
    CFRelease(source);
    if (!image)
        throw std::runtime_error("cannot decode");
    return TileImage(image, CGImageRelease);
}
string label(uint64_t id) {
    return std::to_string(id >> 48) + "/" + std::to_string((id >> 24) & 0xffffff) + "/" +
           std::to_string(id & 0xffffff);
}
} // namespace
AtlasTiles::AtlasTiles(fs::path replayFolder, bool replayOnly, size_t limit, int workers)
    : fetch(std::move(replayFolder), replayOnly), limit(std::max<size_t>(1, limit)) {
    for (int i = 0; i < workers; ++i)
        threads.emplace_back([this, origin = Trace::current()] {
            const TraceSpan span("map_tiles", {}, origin);
            work();
        });
}
AtlasTiles::~AtlasTiles() {
    {
        std::lock_guard guard(mutex);
        closing = true;
    }
    fetch.stop = true;
    queued.notify_all();
    for (auto& thread : threads)
        thread.join();
}
uint64_t AtlasTiles::key(int z, int x, int y) {
    return (uint64_t(z) << 48) | (uint64_t(x & 0xffffff) << 24) | uint64_t(y & 0xffffff);
}
void AtlasTiles::ask(uint64_t id) {
    if (entries.contains(id))
        return;
    entries.emplace(id, Entry{});
    order.push_back(id);
    queue.push_back(id);
    // Oldest first out, failed or not, as the Web's Map drops its first key.
    while (entries.size() > limit) {
        const auto oldest = order.front();
        order.pop_front();
        entries.erase(oldest);
        std::erase(queue, oldest);
    }
}
void AtlasTiles::request(std::span<const atlas::TileDraw> tiles) {
    {
        std::lock_guard guard(mutex);
        for (const auto& t : tiles)
            ask(key(t.z, t.x, t.y));
    }
    queued.notify_all();
}
bool AtlasTiles::wait(std::span<const atlas::TileDraw> tiles, Clock::time_point deadline) {
    request(tiles);
    std::unique_lock lock(mutex);
    return arrived.wait_until(lock, deadline, [&] {
        return std::all_of(tiles.begin(), tiles.end(), [&](const atlas::TileDraw& t) {
            const auto found = entries.find(key(t.z, t.x, t.y));
            // Dropped by the limit while waiting: nothing more will come for it.
            return found == entries.end() || found->second.state != State::Pending;
        });
    });
}
TileImage AtlasTiles::image(int z, int x, int y) const {
    std::lock_guard guard(mutex);
    const auto found = entries.find(key(z, x, y));
    return found == entries.end() ? nullptr : found->second.image;
}
uint64_t AtlasTiles::generation() const {
    std::lock_guard guard(mutex);
    return arrivals;
}
AtlasTiles::Counts AtlasTiles::counts(std::span<const atlas::TileDraw> tiles) const {
    std::lock_guard guard(mutex);
    Counts out;
    for (const auto& t : tiles) {
        ++out.visible;
        const auto found = entries.find(key(t.z, t.x, t.y));
        if (found == entries.end())
            continue;
        out.loaded += int(found->second.state == State::Loaded);
        out.failed += int(found->second.state == State::Failed);
    }
    return out;
}
size_t AtlasTiles::held() const {
    std::lock_guard guard(mutex);
    return entries.size();
}
void AtlasTiles::work() {
    for (;;) {
        uint64_t id = 0;
        {
            std::unique_lock lock(mutex);
            queued.wait(lock, [&] { return closing || !queue.empty(); });
            if (closing)
                return;
            // The newest first: the view the player is looking at now.
            id = queue.back();
            queue.pop_back();
        }
        const auto pool = autoreleasePool();
        TileImage image;
        string reason;
        try {
            const auto bytes =
                fetch.get(atlas::tileUrl(int(id >> 48), int((id >> 24) & 0xffffff), int(id & 0xffffff)));
            if (bytes.empty())
                reason = "no tile";
            else
                image = decodeTile(bytes);
        } catch (const std::exception& e) {
            reason = e.what();
        }
        bool first = false;
        {
            std::lock_guard guard(mutex);
            const auto found = entries.find(id);
            if (found != entries.end()) {
                found->second.state = image ? State::Loaded : State::Failed;
                found->second.image = std::move(image);
            }
            first = !reason.empty() && !closing && warned.insert(id).second;
            ++arrivals;
        }
        if (first)
            log("map_tile_skipped", {{"tile", label(id)}, {"reason", reason}});
        arrived.notify_all();
    }
}
} // namespace tokyo
