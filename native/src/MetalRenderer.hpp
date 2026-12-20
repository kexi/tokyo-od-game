#pragma once
#include "Apple.hpp"
#include "Optics.hpp"
#include "Render.hpp"
#include <Metal/Metal.hpp>
#include <QuartzCore/QuartzCore.hpp>

namespace tokyo::gpu {
inline auto str(const char* s) {
    return NS::String::string(s, NS::UTF8StringEncoding);
}
template <class T> Ref<T> take(T* value, const char* what) {
    if (!value)
        throw std::runtime_error(string("Metal ") + what);
    return Ref<T>(value);
}
inline void check(NS::Error* error) {
    if (error)
        throw std::runtime_error(error->localizedDescription()->utf8String());
}
struct Uniforms {
    F4 eye, forward, right, up, sun, sky, lightRight, lightUp, shadowCenter;
    F2 display;
    district::WindowRates windows;
    F4 car, travel, controls, cityGrid;
};
static_assert(sizeof(Uniforms) == 224 && offsetof(Uniforms, windows) == 152);
struct Lighting {
    std::array<F4, 96> lamps;
    std::array<F4, 192> contacts;
};
void gatherLights(Lighting& lights, Uniforms& globals, const Scene& scene, const Frame& frame);
Uniforms reflection(Uniforms globals, F3 center, int face);
Uniforms mirror(Uniforms globals);
struct Resources {
    Ref<MTL::Device> device = take(MTL::CreateSystemDefaultDevice(), "が利用できません");
    Ref<CA::MetalLayer> layer;
    Ref<MTL::Library> library;
    Ref<MTL::RenderPipelineState> sky, world, depth, post, probe, probeSky;
    Ref<MTL::RenderPipelineState> bloomPrefilter, bloomDown, bloomUp, bloomIsolate, sunProbe, compose;
    Ref<MTL::DepthStencilState> nearDepth, sunDepth;
    Ref<MTL::Texture> atlas, guideLayers, shadow, color, msaa, z, output;
    Ref<MTL::Texture> environment, probeDepth, rear, rearDepth, coverage;
    // The bloom chain from 1/2 to 1/32 of the frame, and the frame with the bloom added (the
    // resolve's input). Both 画質 modes share the chain: low starts at its second level.
    std::array<Ref<MTL::Texture>, optics::chainLevels> bloom;
    Ref<MTL::Texture> lit;
    // The point-like lights of the ghost level (bloom.ts points), at that level's size: allocated only
    // at the levels a 画質 mode mirrors its lamps' ghosts from (optics::ghostLevel), null elsewhere.
    std::array<Ref<MTL::Texture>, optics::chainLevels> points;
    // The share of the sun's disc seen, settled over the last frames (the sunProbe pass): 1 × 1, shared
    // so a capture reads it back, and the compose reads it in the same frame.
    Ref<MTL::Texture> sunSeen;
    // The points the compose reads for a mode starting at a chain level, or sunSeen as a stand-in
    // where no mode has ghosts (never read: the compose reads points only when the ghosts were drawn).
    MTL::Texture* pointsFrom(int firstLevel) const {
        const int level = optics::ghostLevelFrom(firstLevel);
        return level >= 0 ? points[size_t(level)].get() : sunSeen.get();
    }
    int samples = 1;
    Materials materials;
};
inline constexpr size_t framesInFlight = 3;
struct Destination {
    MTL::Texture* color;
    MTL::Texture* hud;
    CA::MetalDrawable* drawable;
};
struct CityBuffers {
    Ref<MTL::Buffer> vertices, indices, bounds;
};
CityBuffers prepareCity(MTL::Device* device, const Scene& scene);
class GpuDriven {
  public:
    GpuDriven(const Resources& resources, const Assets& assets);
    ~GpuDriven();
    GpuDriven(const GpuDriven&) = delete;
    GpuDriven& operator=(const GpuDriven&) = delete;
    bool boundedRange() const;
    void setScene(CityBuffers buffers);
    void encode(size_t slot, const Scene& scene, const City& city, const Frame& frame, Uniforms globals,
                const OpticsUniforms& lens, const Destination& output, bool refresh, F3 probeCenter,
                FrameStats& stats);
    void finish(size_t slot, FrameStats& stats);

  private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
} // namespace tokyo::gpu
