#pragma once
#include "Geometry.hpp"
#include "Ground.hpp"
#include <memory>
namespace CA {
class MetalLayer;
}
namespace tokyo {
class Overlay;
struct Game;
class Darkroom;
struct HudStorage;
struct Hud {
    int width = 0, height = 0;
    std::shared_ptr<HudStorage> storage;
};
enum class RenderMode { Auto, Direct, Metal4 };
RenderMode renderMode(std::string_view value);
inline constexpr std::array gpuPasses{"cull", "reflection", "mirrors", "shadow", "world", "post"};
struct FrameStats {
    bool timestamps = false;
    std::array<double, gpuPasses.size()> passes{};
    uint64_t frame = 0;
    double cpuMs = 0, gpuMs = 0, waitMs = 0;
    uint64_t draws = 0, executions = 0, bindings = 0, copiedBytes = 0, candidates = 0, visible = 0,
             triangles = 0;
    uint64_t workers = 0, indexedDraws = 0, tableWrites = 0, instanceBytes = 0;
    // Full-screen passes between the city and the resolve (bloom chain and compose). Not draws:
    // like the sky and the resolve, they are not counted in draws or executions.
    uint64_t postPasses = 0;
    // The windshield's drop pass with the frame's mipmaps, drawn on the frames glassWet allows.
    // Counted apart from postPasses, which the 画質 mode alone decides.
    uint64_t glassPasses = 0;
    // The far traffic's lights: slots drawn as quads in one instanced draw of the main pass, 0 where
    // none is lit. Like the sky, that draw is not in draws, executions or triangles.
    uint64_t farLightSlots = 0;
    // The far ground's tiles, drawn in one draw of the main pass: 0 without one (the old fog then).
    uint64_t farGroundTiles = 0;
    // The far skyline's tiles drawn in the main pass (0 without it or without the far ground).
    uint64_t farSkylineTiles = 0;
};
class Renderer {
  public:
    // antialias: 画質 › アンチエイリアス, 4× MSAA where the GPU has it. Fixed for the renderer's life: the
    // pipelines are made for its sample count, so the row waits for the next launch.
    explicit Renderer(const Catalog& catalog, RenderMode mode = RenderMode::Auto, bool antialias = true);
    ~Renderer();
    Renderer(const Renderer&) = delete;
    Renderer& operator=(const Renderer&) = delete;
    void attach(CA::MetalLayer* layer);
    const Materials& materials() const;
    class Upload {
        friend class Renderer;
        struct Data;
        std::unique_ptr<Data> data;
        Upload();

      public:
        ~Upload();
        Upload(Upload&&) noexcept;
    };
    // prepareScene only touches the immutable device and fresh allocations.
    // setScene swaps them on the render thread once the old frames are done.
    Upload prepareScene(const Scene& scene) const;
    void setScene(const Scene& scene, Upload&& upload);
    void setScene(const Scene& scene);
    // A chunk's aerial photo as a texture, from its levels (ground::mipChain): only the immutable device and
    // a fresh texture, so any thread may call it, as prepareScene.
    ground::Handle prepareGround(std::span<const Picture> levels) const;
    // Draws the window's photos from the next frame on (render thread). Each handle comes from this
    // renderer's prepareGround. A frame in flight keeps the photos it was drawn with until it is done.
    void setGround(const ground::Snapshot& snapshot);
    Hud hud(Overlay& ui, const Game& game, int width, int height, bool editing = false);
    [[nodiscard]] bool present(const Scene& scene, const City& city, const Frame& frame, int width,
                               int height, const Hud& overlay);
    Picture draw(const Scene& scene, const City& city, const Frame& frame, int width, int height,
                 const Hud* overlay = nullptr, bool readback = false);
    string deviceName() const;
    int sampleCount() const;
    void wait();
    void startProfile(bool timestamps = false);
    vector<FrameStats> finishProfile();
    string backend() const;
    bool unifiedMemory() const;
    const FrameStats& captureStats() const;
    Json captureReport() const;

  private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
// Brings the layer to the eye at once and hands its photos to the renderer: each chunk it asks for is
// fetched through the stream (Pattern needs none; Photo and Plateau without one stay unasked) until it asks
// for none, and imagery_loaded / ground_settled are logged. `now` is the game's seconds (Layer::retryAfter).
// The API's captures and the checks use it, not the desktop's fetches in the background, so a picture and a
// replay never depend on when a fetch ends.
ground::Snapshot settleGround(Renderer& renderer, ground::Layer& layer, Stream* stream, Point eye,
                              ground::Style style, int maxZoom, double now);
// 違反の瞬間の画面 (main.ts takeShots): the frame `frame` drawn once more without the HUD at width × height,
// handed to the darkroom to be stretched to the Web's shot size and kept as a JPEG for each of game.shotsDue
// (Render.cpp).
void keepShots(Renderer& renderer, const Scene& scene, Game& game, const Frame& frame, int width, int height,
               Darkroom& darkroom);
int compareRenderers(const Catalog& catalog, std::span<char*> args);
int benchmark(const Catalog& catalog, std::span<char*> args);
} // namespace tokyo
