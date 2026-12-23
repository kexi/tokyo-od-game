#pragma once
#include "Apple.hpp"
#include "Ground.hpp"
#include "Optics.hpp"
#include "RainGlass.hpp"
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
    // The aerial photo's window: ground::Mapping's u and v, and x 1 with a photo drawn (Drive.metal
    // groundCoord).
    F4 groundU, groundV, groundMix;
};
static_assert(sizeof(Uniforms) == 272 && offsetof(Uniforms, windows) == 152);
struct Lighting {
    std::array<F4, 96> lamps;
    std::array<F4, 192> contacts;
};
void gatherLights(Lighting& lights, Uniforms& globals, const Scene& scene, const Frame& frame);
Uniforms reflection(Uniforms globals, F3 center, int face);
Uniforms mirror(Uniforms globals);
// The far ground's mesh and photos on the GPU, kept by its CPU side: a region swapped in every few hundred
// metres stands on the same ring for some 16 km.
struct FarGroundBuffers {
    std::shared_ptr<const far::FarGround> source;
    Ref<MTL::Buffer> vertices, indices;
    Ref<MTL::Texture> photo;
    size_t count = 0, bytes = 0;
};
// The far skyline's walls and roofs on the GPU, kept by its CPU side (a region swapped in every few hundred
// metres stands on the same skyline for a kilometre), and the triangles one scene draws of them.
struct FarSkylineBuffers {
    std::shared_ptr<const far::FarSkyline> source;
    Ref<MTL::Buffer> vertices;
    size_t bytes = 0;
};
struct FarSkylineDraw {
    std::shared_ptr<const FarSkylineBuffers> mesh;
    Ref<MTL::Buffer> indices;
    size_t count = 0;
};
struct Resources {
    Ref<MTL::Device> device = take(MTL::CreateSystemDefaultDevice(), "が利用できません");
    Ref<CA::MetalLayer> layer;
    Ref<MTL::Library> library;
    Ref<MTL::RenderPipelineState> sky, world, depth, post, probe, probeSky;
    Ref<MTL::RenderPipelineState> bloomPrefilter, bloomDown, bloomUp, bloomIsolate, sunProbe, compose;
    // The windshield's drops as caps into glassCaps (rainGlass.ts's dropMaterial).
    Ref<MTL::RenderPipelineState> glassDrop;
    // The far traffic's lights (farLights.ts), added onto the city in its own pass: its depth is not
    // kept, so a later pass could not hide them behind the buildings and the cabin.
    Ref<MTL::RenderPipelineState> farGlow;
    // The ground to the horizon (farGround.ts), in the main pass after the city, whose depth hides most
    // of it. Why not chunks of the city's own mesh: the city's materials are one array of 512² images,
    // which the photo of the whole ring does not fit, and the far ground is in no mirror, reflection or
    // shadow.
    Ref<MTL::RenderPipelineState> farLand;
    std::shared_ptr<const FarGroundBuffers> farGround; // null without one
    // The far skyline (buildings.ts's coarse tiles, facade.ts farFacadeMaterial), after the far ground in the
    // same pass. Why not the city's chunks: those go into the shadows, mirrors and reflections and are
    // cut into 144 m cells, some thousands over 20 km.
    Ref<MTL::RenderPipelineState> farFacade;
    FarSkylineDraw farSkyline; // no indices without one
    // The scene's slots for them (far::Layout), one element at least; swapped with the scene.
    Ref<MTL::Buffer> farSlots;
    // behindDepth tests as nearDepth does and writes nothing: the lights do not hide one another.
    Ref<MTL::DepthStencilState> nearDepth, sunDepth, behindDepth;
    Ref<MTL::Texture> atlas, guideLayers, shadow, color, msaa, z, output;
    Ref<MTL::Texture> environment, probeDepth, rear, rearDepth, coverage;
    // The bloom chain from 1/2 to 1/32 of the frame, and the frame with the bloom added (the
    // resolve's input). Both 画質 modes share the chain: low starts at its second level.
    std::array<Ref<MTL::Texture>, optics::chainLevels> bloom;
    // lit has a full mip chain, built only on the frames that draw the windshield's water: the
    // drops sample the frame minified (the Web's copyForGlass). Why not a copy as the Web makes:
    // the resolve already reads lit, and the levels are all a copy would add.
    Ref<MTL::Texture> lit;
    // The drops' glass-space texture (RainGlass's dropsTarget): cap position RG, coverage A.
    Ref<MTL::Texture> glassCaps;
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
    // The aerial photo's texture of each slot of the window (Ground.hpp), noGround where a slot has none:
    // every pass that draws the city binds all of them, so the shader validation finds no slot unbound.
    Ref<MTL::Texture> noGround;
    std::array<MTL::Texture*, ground::slots> groundTextures{};
    int samples = 1;
    // The side of `shadow` in texels: 画質 › 影's size, the last one drawn with when it is off.
    int shadowSize = graphics::defaultShadowMap;
    Materials materials;
};
inline constexpr size_t framesInFlight = 3;
static_assert(sizeof(DropInstance) == 24, "Drive.metal's DropInstance reads six floats");
// The windshield's per-frame data, one for each frame in flight: the drops packed for the drop pass
// and the fine-droplet field. Why not one shared copy: a frame still on the GPU would read drops the
// next frame is packing.
struct GlassSlot {
    Ref<MTL::Buffer> drops;
    Ref<MTL::Texture> field;
    // The simulation's fieldVersion last uploaded here, so the 115 KB field is copied only when
    // it changed (30 times a second at most).
    uint64_t fieldVersion = ~uint64_t(0);
    struct Update {
        size_t drops = 0, bytes = 0;
    };
    void create(MTL::Device* device);
    Update update(const RainSim& sim);
};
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
    // A render target other than the color (the shadow map) was made again: each slot writes its tables
    // and residency set afresh before its next frame. Why not a key per texture as for the color: a
    // released texture's resource ID can come back on the new one, and the set would keep the old.
    void retarget();
    void encode(size_t slot, const Scene& scene, const City& city, const Frame& frame, Uniforms globals,
                const OpticsUniforms& lens, const Destination& output, bool refresh, F3 probeCenter,
                FrameStats& stats);
    void finish(size_t slot, FrameStats& stats);

  private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
} // namespace tokyo::gpu
