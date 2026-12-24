#define NS_PRIVATE_IMPLEMENTATION
#define MTL_PRIVATE_IMPLEMENTATION
#define CA_PRIVATE_IMPLEMENTATION
#include "Cabin.hpp"
#include "CabinRules.hpp"
#include "FacadeRules.hpp"
#include "GraphicsRules.hpp"
#include "GroundRules.hpp"
#include "MetalRenderer.hpp"
#include "Overlay.hpp"
#include "Projection.hpp"
#include "PursuitRules.hpp"
#include "RecordRules.hpp"
#include "SkyFilter.hpp"
#include <bit>
#include <chrono>
#include <cstdlib>
#include <mutex>

namespace tokyo {
using namespace gpu;
struct HudStorage {
    size_t pitch = 0;
    Ref<MTL::Buffer> buffer;
    Ref<MTL::Texture> texture;
    Bytes fallback;
    uint8_t* data() { return buffer ? static_cast<uint8_t*>(buffer->contents()) : fallback.data(); }
};
RenderMode renderMode(std::string_view value) {
    if (value == "auto")
        return RenderMode::Auto;
    if (value == "direct")
        return RenderMode::Direct;
    if (value == "metal4")
        return RenderMode::Metal4;
    throw std::invalid_argument("Expected renderer auto, direct or metal4");
}
void gpu::gatherLights(Lighting& lights, Uniforms& args, const Scene& scene, const Frame& frame) {
    const Point eye = {args.eye.x, args.eye.z};
    auto& nearby = lights.lamps;
    size_t count = 0;
    bool ordered = false;
    const auto range = [&](F4 lamp) { return squared(eye - Point{lamp.x, lamp.z}); };
    const auto closer = [&](F4 a, F4 b) { return range(a) < range(b); };
    // The helicopter's searchlight on the car at night (pursuitScene.ts Heli.light's pool) first: it is at
    // the car, and a full set of street lamps would otherwise have to be ordered to find room for it.
    if (frame.spotlight)
        nearby[count++] = *frame.spotlight;
    for (const auto& lamp : scene.lamps) {
        const float reach = lamp.w < .5f ? 104.f : 124.f;
        if (range(lamp) > reach * reach)
            continue;
        if (count < nearby.size()) {
            nearby[count++] = lamp;
            continue;
        }
        // A nearby shop can appear after every street lamp in the region.
        // Only pay the cost of ordering lights when the tile mask is full.
        if (!ordered) {
            std::make_heap(nearby.begin(), nearby.end(), closer);
            ordered = true;
        }
        if (!closer(lamp, nearby.front()))
            continue;
        std::pop_heap(nearby.begin(), nearby.end(), closer);
        nearby.back() = lamp;
        std::push_heap(nearby.begin(), nearby.end(), closer);
    }
    args.controls.y = float(count);
    auto& contacts = lights.contacts;
    size_t used = 0;
    auto contact = [&](Point p, float y, float angle, float radius, float length, float brake) {
        if (used + 1 >= contacts.size() || distance(eye, p) > 80)
            return;
        contacts[used++] = extend(xyz(p, y), radius);
        const auto dir = heading(angle);
        contacts[used++] = F4{dir.x, dir.z, length, brake};
    };
    for (const auto& car : frame.traffic) {
        const bool large = car.model == "truck10t" || car.model == "bus";
        // A 白バイ's shadow under its bike-sized body (Traffic::Driver::dimensions), not a car's.
        const bool bike = car.model == "police_shirobai";
        using namespace pursuit::rules;
        const float radius = large ? 1.23f : bike ? BIKE_BODY_halfWidth : .98f;
        const float length = large ? 5.35f : bike ? BIKE_BODY_halfLength : 2.16f;
        contact(car.p, car.height, car.yaw, radius, length, car.lights.y);
    }
    for (const auto& person : frame.walkers) {
        // Lying, the shadow is under the body, ahead of the feet the pose stands on (Assets.cpp).
        constexpr float bodyM = .85f;
        const Point under = person.p + heading(person.yaw) * (bodyM * person.fallen);
        contact(under, person.height, person.yaw, .41f, .45f + (bodyM - .45f) * person.fallen, 0);
    }
    args.controls.z = float(used);
}
Uniforms gpu::mirror(Uniforms args) {
    const F3 direction = -args.travel.xyz;
    const F3 up = {0, 1, 0};
    const F3 right = simd_cross(direction, up);
    args.eye.xyz = args.car.xyz + up * .23f + direction * 1.5f;
    args.forward = extend(direction, 2.46f);
    args.up = extend(up, args.up.w);
    args.right = extend(right, 1);
    return args;
}
Uniforms gpu::reflection(Uniforms args, F3 center, int face) {
    // Metal cube faces use the opposite horizontal convention from our camera.
    constexpr F3 axes[] = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}};
    const F3 forward = axes[face];
    const F3 up = face == 2 ? axes[5] : face == 3 ? axes[4] : axes[2];
    args.eye.xyz = center;
    args.forward = extend(forward, 1);
    args.up = extend(up, args.up.w);
    args.right = extend(simd_cross(up, forward), 1);
    return args;
}
namespace {
using namespace MTL;
using Clock = std::chrono::steady_clock;
double millis(Clock::time_point start) {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}
void finish(CommandBuffer* buffer) {
    if (!buffer)
        return;
    buffer->waitUntilCompleted();
    if (buffer->status() == CommandBufferStatusError)
        check(buffer->error());
}
constexpr auto colorFormat = PixelFormatRGBA16Float, depthFormat = PixelFormatDepth32Float,
               outputFormat = PixelFormatBGRA8Unorm;
constexpr int probeSize = 192;
constexpr float shadowRange = 118.f;
struct ModelBuffer {
    Ref<Buffer> vertices, indices;
    size_t count = 0;
    ModelBuffer(Device* device, const tokyo::Mesh& mesh) {
        if (mesh.empty())
            return;
        vertices = take(device->newBuffer(mesh.vertices.data(), mesh.vertices.size() * sizeof(Vertex),
                                          ResourceStorageModeShared),
                        "vertex buffer");
        indices = take(device->newBuffer(mesh.indices.data(), mesh.indices.size() * sizeof(uint32_t),
                                         ResourceStorageModeShared),
                       "index buffer");
        count = mesh.indices.size();
    }
};
struct Draw {
    const ModelBuffer* model;
    size_t start, count;
    bool shadow;
    bool visible;
    bool mirror;
};
struct Slot {
    FrameStats counters;
    bool busy = false;
    std::shared_ptr<HudStorage> hud;
    Ref<CommandBuffer> work;
    Ref<Buffer> instances;
    Ref<Texture> overlay;
    GlassSlot glass;
    // The aerial photos this frame was drawn with, let go once it is done (collect): a photo swapped out
    // (Renderer::setGround) stays alive while a frame in flight may still sample it.
    std::array<ground::Handle, ground::slots> ground;
};
// A chunk's photo on the GPU (Renderer::prepareGround), behind ground::Handle.
struct GroundTexture {
    Ref<Texture> texture;
    size_t bytes = 0;
};
// 空の映り込み, 夜の窓 and 雨の路面 in one float, each a level 0–2: reflections + 3 windows + 9 wetRoads,
// exact in a float and read back by Drive.metal's surfaceLevels.
float surfaceCode(const Effects& e) {
    return float(e.reflections + 3 * e.windows + 9 * e.wetRoads);
}
// shadowSize: the shadow map's side in texels. lightUp.w carries its texel, 0 when 画質 › 影 is off,
// which shadowAt in Drive.metal reads as no shadow. Why not a field of its own: each field Uniforms grows
// by is copied into every view of every frame (and into CullView), so a spare lane carries a number where
// one is free. The aerial photo's window took three fields of its own (draw), having twelve numbers.
Uniforms parameters(const Frame& frame, const City& city, int width, int height, int shadowSize) {
    const auto& camera = frame.camera;
    const Projection lens(camera, width, height);
    const auto light = daylightAt(frame.hour);
    const F3 sun = light.sun;
    const F3 lightRight = simd_normalize(simd_cross(-sun, F3{0, 1, 0}));
    const F3 lightUp = simd_cross(lightRight, -sun);
    F3 center = camera.eye + lens.forward * 41.f;
    const float units = shadowRange * 2 / shadowSize;
    for (auto axis : {lightRight, lightUp}) {
        const float delta = simd_dot(center, axis);
        center += axis * (std::round(delta / units) * units - delta);
    }
    const auto illumination = district::lighting(frame.hour, frame.dayOff);
    // Positive denotes a tunnel. An open-sided deck only attenuates nearby rain.
    const bool wet = frame.rain > 0 && !frame.sheltered;
    const auto eye = camera.eye;
    const float cover = wet ? city.rainCover({eye.x, eye.z}, eye.y) : 0.f;
    return {extend(camera.eye, frame.clock),
            extend(lens.forward, lens.sy),
            extend(lens.right, lens.sx),
            extend(lens.top, frame.rain),
            extend(sun, light.day),
            // z is the tide for Drive.metal's tidal(): no shader read the speed there, and Uniforms
            // does not grow a field for one number. w is the 画質's
            // surface levels (surfaceCode) for the same reason: it held the cockpit flag, which no shader
            // has read since the windshield's drops left the resolve.
            F4{light.lowSun, frame.exposure, frame.tide, surfaceCode(frame.effects)},
            extend(lightRight, shadowRange),
            extend(lightUp, frame.effects.shadowMap > 0 ? 1.f / float(shadowSize) : 0.f),
            extend(center, frame.sheltered ? 1.f : -cover),
            F2{float(width), float(height)},
            illumination.windows,
            extend(xyz(frame.car.p, frame.car.height + 1.f), frame.headlights ? 1.f : 0.f),
            extend(xyz(heading(frame.car.yaw)), frame.car.lights.x),
            F4{illumination.shops, 0, 0, 0},
            {},
            {},
            {},
            {}};
}
} // namespace

struct Renderer::Upload::Data {
    const Renderer* owner = nullptr;
    const Scene* source = nullptr;
    Trace origin = Trace::current();
    size_t bytes = 0;
    int64_t prepareUs = 0;
    CityBuffers buffers;
    vector<ModelBuffer> chunks;
    Ref<MTL::Buffer> farSlots;
    std::shared_ptr<const FarGroundBuffers> farGround;
    FarSkylineDraw farSkyline;
};
Renderer::Upload::Upload() : data(std::make_unique<Data>()) {
}
Renderer::Upload::Upload(Upload&&) noexcept = default;
Renderer::Upload::~Upload() = default;

struct Renderer::Impl : gpu::Resources {
    Ref<MTL::CommandQueue> queue;
    std::unique_ptr<GpuDriven> driven;
    bool metal4 = false;
    vector<Hud> hudPool;
    Ref<MTL::Texture> clearHud;
    size_t chunkCount = 0;
    F3 probePosition{};
    float probeHour = -1, probeRain = -1;
    // 夜の窓 the cube was drawn with: its walls light their windows at that level (surroundings in
    // Drive.metal).
    int probeWindows = -1;
    // The direct path's street trees of the day (the GPU-driven slots keep their own).
    TreeDresses dresses;
    bool probeDayOff = false;
    bool pendingGuides = false;
    std::array<Slot, framesInFlight> slots;
    size_t serial = 0;
    bool profiling = false, timestamps = false;
    vector<FrameStats> history;
    FrameStats counters;
    std::optional<FrameStats> captureMetrics;
    optics::Blur captureBlur; // what the blur did in the last captured frame, as the API reports it
    optics::Flare captureFlare;
    float captureSunSeen = 0; // the sunProbe pass's reading of the last captured frame
    // The 画質 the last captured frame was drawn with: the shadow map's side (0 without one), the bloom
    // mode and whether the windshield's drops were lent.
    int captureShadow = 0, captureBloom = 0;
    bool captureGlass = false;
    // 空の映り込み, 夜の窓 and 雨の路面 of the last captured frame, as levels.
    int captureReflections = 0, captureWindows = 0, captureWetRoads = 0;
    std::map<string, ModelBuffer> models;
    vector<ModelBuffer> chunks;
    int w = 0, h = 0;
    explicit Impl(const Catalog& catalog, RenderMode requested, bool antialias) {
        if (requested == RenderMode::Auto) {
            if (const char* value = std::getenv("TOKYO_RENDERER"))
                requested = renderMode(value);
        }
        bool supported = false;
        if (__builtin_available(macOS 26.0, *)) {
            supported = device->supportsFamily(GPUFamilyMetal4) &&
                        device->argumentBuffersSupport() == ArgumentBuffersTier2;
        }
        if (requested == RenderMode::Metal4 && !supported)
            throw std::runtime_error("Metal 4 and tier 2 argument buffers required");
        metal4 = requested != RenderMode::Direct && supported;
        auto code = readBytes(catalog.root / "Drive.metal");
        auto options = take(CompileOptions::alloc()->init(), "shader options");
        // The windshield's constants from rainGlass.ts on both paths (CabinRules.cmake).
        // and the far ground's and its haze's from farGround.ts and atmosphere.ts (FarLightRules.cmake),
        // and 空の映り込み なし's studio from program.ts, environment.ts and skyLight.ts
        // (GraphicsRules.cmake).
        // The aerial photo's window and anisotropy (Ground.hpp, GroundRules.hpp from terrain.ts).
        const string groundPrefix = "#define GROUND_SPAN " + std::to_string(ground::span) +
                                    "\n#define GROUND_ANISOTROPY " +
                                    std::to_string(rules::ground::anisotropy) + "\n";
        const string constants =
            rain::glassShaderPrefix + far::shaderPrefix() + graphics::studioShaderPrefix + groundPrefix;
        code.insert(code.begin(), constants.begin(), constants.end());
        // Known before the shader is built: the wires' coverage (Drive.metal wireSamples) counts the
        // samples a pixel, and one sample leaves the pixels' dither alone to thin them.
        samples = antialias && device->supportsTextureSampleCount(4) ? 4 : 1;
        if (samples == 1) {
            const string single = "#define WIRE_SAMPLES 1\n";
            code.insert(code.begin(), single.begin(), single.end());
        }
        if (metal4) {
            const string prefix = "#define GPU_DRIVEN 1\n";
            code.insert(code.begin(), prefix.begin(), prefix.end());
            auto compute = readBytes(catalog.root / "Cull.metal");
            code.push_back('\n');
            code.insert(code.end(), compute.begin(), compute.end());
            options->setLanguageVersion(LanguageVersion4_0);
        }
        code.push_back(0);
        NS::Error* error = nullptr;
        library.reset(device->newLibrary(str(reinterpret_cast<char*>(code.data())), options.get(), &error));
        if (!library) {
            check(error);
            throw std::runtime_error("Metal library");
        }
        sky = pipeline("fullscreen", "atmosphere", colorFormat, true, samples);
        farGlow = pipeline("farLight", "farGlow", colorFormat, true, samples, Blend::glow);
        farLand = pipeline("farGround", "farLand", colorFormat, true, samples);
        farFacade = pipeline("farSkyline", "farFacade", colorFormat, true, samples);
        world = pipeline("geometry", "lit", colorFormat, true, samples);
        probe = pipeline("geometry", "surroundings", colorFormat, true, 1);
        probeSky = pipeline("fullscreen", "atmosphere", colorFormat, true, 1);
        depth = pipeline("cast", "mask", PixelFormatInvalid, true, 1);
        post = pipeline("fullscreen", "resolve", outputFormat, false, 1);
        bloomPrefilter = pipeline("fullscreen", "bloomPrefilter", colorFormat, false, 1);
        bloomDown = pipeline("fullscreen", "bloomDown", colorFormat, false, 1);
        bloomUp = pipeline("fullscreen", "bloomUp", colorFormat, false, 1, Blend::add);
        bloomIsolate = pipeline("fullscreen", "bloomIsolate", colorFormat, false, 1);
        sunProbe = pipeline("fullscreen", "sunProbe", PixelFormatR16Float, false, 1, Blend::settle);
        sunSeen = texture(PixelFormatR16Float, 1, 1, 1, true, true);
        // The probe blends onto the last reading from its first frame: an undefined texel may be NaN,
        // and NaN × 0 is NaN even where the frame writes the raw reading.
        const _Float16 none = 0;
        sunSeen->replaceRegion(MTL::Region(0, 0, 1, 1), 0, &none, sizeof(none));
        compose = pipeline("fullscreen", "compose", colorFormat, false, 1);
        glassDrop = pipeline("glassDrop", "glassDropCap", colorFormat, false, 1, Blend::over);
        glassCaps = texture(colorFormat, rain::DROP_TEXELS_W, rain::DROP_TEXELS_H, 1, false, true);
        auto desc = take(DepthStencilDescriptor::alloc()->init(), "depth state");
        desc->setDepthWriteEnabled(true);
        desc->setDepthCompareFunction(CompareFunctionGreaterEqual);
        nearDepth = take(device->newDepthStencilState(desc.get()), "reversed depth");
        desc->setDepthWriteEnabled(false);
        behindDepth = take(device->newDepthStencilState(desc.get()), "reversed depth, not written");
        desc->setDepthWriteEnabled(true);
        desc->setDepthCompareFunction(CompareFunctionLessEqual);
        sunDepth = take(device->newDepthStencilState(desc.get()), "shadow depth");
        shadow = texture(depthFormat, shadowSize, shadowSize, 1, false, true);
        probeDepth = texture(depthFormat, probeSize, probeSize, 1, false, false);
        auto cube = take(TextureDescriptor::alloc()->init(), "environment map");
        cube->setTextureType(TextureTypeCube);
        cube->setWidth(probeSize);
        cube->setHeight(probeSize);
        cube->setPixelFormat(colorFormat);
        cube->setStorageMode(StorageModePrivate);
        cube->setMipmapLevelCount(7);
        cube->setUsage(TextureUsage(TextureUsageShaderRead | TextureUsageRenderTarget));
        environment = take(device->newTexture(cube.get()), "reflection cube");
        rear = texture(colorFormat, 640, 260, 1, false, true);
        rearDepth = texture(depthFormat, 640, 260, 1, false, false);
        Assets data(catalog);
        materials = std::move(data.textures);
        if (!metal4)
            for (const auto& [key, mesh] : data.models)
                models.try_emplace(key, device.get(), mesh);
        auto tex = take(TextureDescriptor::alloc()->init(), "image array");
        tex->setTextureType(TextureType2DArray);
        tex->setArrayLength(data.images.size() + signPages);
        tex->setPixelFormat(PixelFormatRGBA8Unorm);
        tex->setStorageMode(StorageModeShared);
        tex->setWidth(512);
        tex->setHeight(512);
        tex->setMipmapLevelCount(10);
        tex->setUsage(TextureUsageShaderRead);
        atlas = take(device->newTexture(tex.get()), "materials");
        for (size_t i = 0; i < data.images.size(); ++i)
            atlas->replaceRegion(MTL::Region(0, 0, 512, 512), 0, i, data.images[i].rgba.data(), 512 * 4,
                                 512 * 512 * 4);
        clearHud = texture(PixelFormatRGBA8Unorm, 1, 1, 1, true, true, false);
        constexpr uint32_t transparent = 0;
        clearHud->replaceRegion(MTL::Region(0, 0, 1, 1), 0, &transparent, 4);
        // A slot without a photo samples clear, which leaves the paving as it was (Drive.metal GROUND_PHOTO).
        noGround = texture(PixelFormatRGBA8Unorm, 1, 1, 1, true, true, false);
        noGround->replaceRegion(MTL::Region(0, 0, 1, 1), 0, &transparent, 4);
        groundTextures.fill(noGround.get());
        if (metal4)
            driven = std::make_unique<GpuDriven>(*this, data);
        else {
            queue = take(device->newCommandQueue(), "command queue");
            for (auto& slot : slots)
                slot.glass.create(device.get());
            auto* command = queue->commandBuffer();
            auto* blit = command->blitCommandEncoder();
            blit->generateMipmaps(atlas.get());
            blit->endEncoding();
            command->commit();
            finish(command);
        }
        log("metal_ready", {{"device", device->name()->utf8String()},
                            {"samples", samples},
                            {"metalCpp", TOKYO_METAL_CPP_REVISION},
                            {"icbRange", !metal4                  ? "none"
                                         : driven->boundedRange() ? "bounded"
                                                                  : "gpu"},
                            {"metal4", device->supportsFamily(GPUFamilyMetal4)},
                            {"unifiedMemory", device->hasUnifiedMemory()},
                            {"backend", metal4 ? "metal4" : "direct"}});
    }
    enum class Blend { none, add, over, settle, glow };
    Ref<RenderPipelineState> pipeline(const char* vertex, const char* fragment, PixelFormat format,
                                      bool withDepth, int count, Blend mode = Blend::none) {
        auto d = take(RenderPipelineDescriptor::alloc()->init(), "pipeline descriptor");
        auto vs = take(library->newFunction(str(vertex)), vertex),
             fs = take(library->newFunction(str(fragment)), fragment);
        d->setLabel(str(fragment));
        const std::string_view stage = vertex;
        d->setSupportIndirectCommandBuffers(metal4 && (stage == "geometry" || stage == "cast"));
        d->setVertexFunction(vs.get());
        d->setFragmentFunction(fs.get());
        if (format != PixelFormatInvalid)
            d->colorAttachments()->object(0)->setPixelFormat(format);
        const bool additive = mode == Blend::add, over = mode == Blend::over;
        if (additive || over) {
            // add: the bloom's upsample adds onto the level the downsample left there. over: the
            // drops' premultiplied "over", so overlapping caps blend (dropMaterial's NormalBlending
            // with premultipliedAlpha).
            const auto behind = additive ? BlendFactorOne : BlendFactorOneMinusSourceAlpha;
            auto* blend = d->colorAttachments()->object(0);
            blend->setBlendingEnabled(true);
            blend->setRgbBlendOperation(BlendOperationAdd);
            blend->setAlphaBlendOperation(BlendOperationAdd);
            blend->setSourceRGBBlendFactor(BlendFactorOne);
            blend->setDestinationRGBBlendFactor(behind);
            blend->setSourceAlphaBlendFactor(BlendFactorOne);
            blend->setDestinationAlphaBlendFactor(behind);
        }
        const bool settles = mode == Blend::settle;
        if (settles) {
            // The sun's reading moves the shader's alpha of the way from the last one (sunProbe).
            auto* blend = d->colorAttachments()->object(0);
            blend->setBlendingEnabled(true);
            blend->setRgbBlendOperation(BlendOperationAdd);
            blend->setAlphaBlendOperation(BlendOperationAdd);
            blend->setSourceRGBBlendFactor(BlendFactorSourceAlpha);
            blend->setDestinationRGBBlendFactor(BlendFactorOneMinusSourceAlpha);
            blend->setSourceAlphaBlendFactor(BlendFactorSourceAlpha);
            blend->setDestinationAlphaBlendFactor(BlendFactorOneMinusSourceAlpha);
        }
        const bool glows = mode == Blend::glow;
        if (glows) {
            // Light added onto the picture, its alpha left alone: the alpha is the coverage mask the
            // resolve, the bloom and the exposure read (0 in the cabin), not an opacity.
            auto* blend = d->colorAttachments()->object(0);
            blend->setBlendingEnabled(true);
            blend->setRgbBlendOperation(BlendOperationAdd);
            blend->setAlphaBlendOperation(BlendOperationAdd);
            blend->setSourceRGBBlendFactor(BlendFactorOne);
            blend->setDestinationRGBBlendFactor(BlendFactorOne);
            blend->setSourceAlphaBlendFactor(BlendFactorZero);
            blend->setDestinationAlphaBlendFactor(BlendFactorOne);
        }
        if (withDepth)
            d->setDepthAttachmentPixelFormat(depthFormat);
        d->setRasterSampleCount(count);
        NS::Error* error = nullptr;
        Ref<RenderPipelineState> state(device->newRenderPipelineState(d.get(), &error));
        if (!state)
            check(error);
        return state;
    }
    Ref<Texture> texture(PixelFormat fmt, int width, int height, int count, bool shared, bool sampled,
                         bool target = true, bool mipmapped = false) {
        auto d = take(TextureDescriptor::alloc()->init(), "texture descriptor");
        d->setPixelFormat(fmt);
        d->setWidth(width);
        d->setHeight(height);
        if (mipmapped)
            d->setMipmapLevelCount(NS::UInteger(std::bit_width(unsigned(std::max(width, height)))));
        d->setTextureType(count > 1 ? TextureType2DMultisample : TextureType2D);
        d->setSampleCount(count);
        const bool transient =
            metal4 && !sampled && target && !shared && device->supportsFamily(GPUFamilyApple1);
        d->setStorageMode(shared      ? StorageModeShared
                          : transient ? StorageModeMemoryless
                                      : StorageModePrivate);
        d->setUsage(TextureUsage((target ? int(TextureUsageRenderTarget) : 0) |
                                 (sampled ? int(TextureUsageShaderRead) : 0)));
        return take(device->newTexture(d.get()), "render texture");
    }
    ~Impl() {
        for (size_t i = 0; i < slots.size(); ++i) {
            try {
                collect(i);
            } catch (const std::exception& e) {
                log("app_failed", {{"reason", e.what()}});
            }
        }
    }
    Hud hud(Overlay& ui, const Game& game, int width, int height, bool editing) {
        const bool valid = width > 0 && height > 0 && width <= 8192 && height <= 8192;
        if (!valid)
            throw std::invalid_argument("Invalid HUD size");
        // The UI refreshes independently of the world. A frame may still reference
        // the previous bitmap even when this frame's allocator is already free.
        std::erase_if(hudPool, [&](const Hud& old) { return old.width != width || old.height != height; });
        auto free = std::find_if(hudPool.begin(), hudPool.end(),
                                 [](const Hud& old) { return old.storage.use_count() == 1; });
        if (free == hudPool.end()) {
            auto storage = std::make_shared<HudStorage>();
            storage->pitch = size_t(width) * 4;
            if (metal4) {
                const auto fmt = PixelFormatRGBA8Unorm;
                const auto alignment = device->minimumLinearTextureAlignmentForPixelFormat(fmt);
                storage->pitch = ((storage->pitch + alignment - 1) / alignment) * alignment;
                storage->buffer =
                    take(device->newBuffer(storage->pitch * height, ResourceStorageModeShared), "HUD buffer");
                auto d = take(TextureDescriptor::alloc()->init(), "HUD descriptor");
                d->setWidth(width);
                d->setHeight(height);
                d->setStorageMode(StorageModeShared);
                d->setPixelFormat(fmt);
                d->setUsage(TextureUsageShaderRead);
                storage->texture =
                    take(storage->buffer->newTexture(d.get(), 0, storage->pitch), "HUD texture");
            } else
                storage->fallback.resize(storage->pitch * height);
            hudPool.push_back({width, height, std::move(storage)});
            free = hudPool.end() - 1;
        }
        ui.draw(game, width, height, editing, free->storage->data(), free->storage->pitch);
        return *free;
    }
    void collect(size_t index) {
        auto& slot = slots[index];
        if (!slot.busy)
            return;
        slot.busy = false;
        if (driven)
            driven->finish(index, slot.counters);
        else {
            auto* work = slot.work.get();
            finish(work);
            slot.counters.gpuMs = 1000. * (work->GPUEndTime() - work->GPUStartTime());
            slot.work.reset();
        }
        slot.hud.reset();
        slot.ground = {};
        if (profiling)
            history.push_back(slot.counters);
    }
    void wait() {
        for (size_t i = 0; i < slots.size(); ++i)
            collect(i);
    }
    // 画質 › 影 at another size: a new map once the frames in flight are done with the old one. Off keeps
    // the last map (nothing draws into it or reads it), so switching it back on costs nothing.
    void resizeShadow(int size) {
        const bool unchanged = size <= 0 || size == shadowSize;
        if (unchanged)
            return;
        wait();
        const auto begin = Clock::now();
        shadow = texture(depthFormat, size, size, 1, false, true);
        shadowSize = size;
        // The Metal 4 tables and residency sets hold the old map.
        if (driven)
            driven->retarget();
        log("shadow_map_ready",
            {{"shadowMap", size},
             {"durationUs",
              std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - begin).count()}});
    }
    void resize(int width, int height) {
        if (width == w && height == h)
            return;
        wait();
        w = width;
        h = height;
        if (layer) {
            layer->setDrawableSize(CGSizeMake(width, height));
            log("drawable_resized", {{"width", width}, {"height", height}});
        }
        color = texture(colorFormat, w, h, 1, false, true);
        if (samples > 1)
            msaa = texture(colorFormat, w, h, samples, false, false);
        z = texture(depthFormat, w, h, samples, false, false);
        output = texture(outputFormat, w, h, 1, true, false);
        const auto begin = Clock::now();
        // Both modes' levels at once: switching 画質 must not leave a Metal 4 table or residency set
        // holding a texture that was released. Sampled, so never memoryless.
        for (int level = 0; level < optics::chainLevels; ++level) {
            const auto size = optics::chainLevel(w, h, level);
            bloom[size_t(level)] = texture(colorFormat, size.width, size.height, 1, false, true);
        }
        lit = texture(colorFormat, w, h, 1, false, true, true, true);
        // Each mode's ghost level at that level's size, for its lamps' ghosts (bloom.ts setSize).
        for (auto& level : points)
            level.reset();
        for (const auto& mode : rules::optics::bloomModes) {
            const int level = optics::ghostLevel(mode);
            if (level < 0)
                continue;
            const auto size = optics::chainLevel(w, h, level);
            points[size_t(level)] = texture(colorFormat, size.width, size.height, 1, false, true);
        }
        log("optics_ready",
            {{"width", w},
             {"height", h},
             {"first", optics::chainFirst},
             {"levels", optics::chainLevels},
             {"durationUs",
              std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - begin).count()}});
    }
    // The ring last uploaded. prepareScene runs beside the drawing, so what it shares with the next one has
    // a lock of its own.
    std::mutex groundGate;
    std::shared_ptr<const FarGroundBuffers> lastGround;
    std::shared_ptr<const FarGroundBuffers> groundFor(const std::shared_ptr<const far::FarGround>& source) {
        if (!source)
            return nullptr;
        const std::lock_guard guard(groundGate);
        if (!lastGround || lastGround->source != source)
            lastGround = uploadGround(source);
        return lastGround;
    }
    std::shared_ptr<const FarGroundBuffers>
    uploadGround(const std::shared_ptr<const far::FarGround>& source) const {
        auto next = std::make_shared<FarGroundBuffers>();
        next->source = source;
        next->count = source->indices.size();
        const size_t vertexBytes = source->vertices.size() * sizeof(far::GroundVertex),
                     indexBytes = source->indices.size() * sizeof(uint32_t);
        next->vertices = take(
            device->newBuffer(source->vertices.data(), vertexBytes, ResourceStorageModeShared), "far ground");
        next->indices = take(device->newBuffer(source->indices.data(), indexBytes, ResourceStorageModeShared),
                             "far ground's triangles");
        next->vertices->setLabel(str("Far ground"));
        next->indices->setLabel(str("Far ground's triangles"));
        const Picture& photo = source->photo;
        const int levels = std::bit_width(unsigned(photo.width));
        auto d = take(TextureDescriptor::alloc()->init(), "far ground's photo descriptor");
        d->setTextureType(TextureType2D);
        d->setPixelFormat(PixelFormatRGBA8Unorm_sRGB);
        d->setStorageMode(StorageModeShared);
        d->setWidth(NS::UInteger(photo.width));
        d->setHeight(NS::UInteger(photo.height));
        d->setMipmapLevelCount(NS::UInteger(levels));
        d->setUsage(TextureUsageShaderRead);
        next->photo = take(device->newTexture(d.get()), "far ground's photo");
        next->photo->setLabel(str("Far ground's photo"));
        next->bytes = vertexBytes + indexBytes;
        // Halved here rather than by a blit: this runs off the render thread, which has the queue.
        Picture half;
        for (int i = 0; i < levels; ++i) {
            if (i)
                half = far::halved(i == 1 ? photo : half);
            const Picture& level = i ? half : photo;
            next->photo->replaceRegion(MTL::Region(0, 0, level.width, level.height), NS::UInteger(i),
                                       level.rgba.data(), NS::UInteger(level.width) * 4);
            next->bytes += level.rgba.size();
        }
        return next;
    }
    // The skyline last uploaded, shared as the ring is (groundFor).
    std::mutex skylineGate;
    std::shared_ptr<const FarSkylineBuffers> lastSkyline;
    std::shared_ptr<const FarSkylineBuffers>
    skylineFor(const std::shared_ptr<const far::FarSkyline>& source) {
        if (!source)
            return nullptr;
        const std::lock_guard guard(skylineGate);
        if (!lastSkyline || lastSkyline->source != source)
            lastSkyline = uploadSkyline(source);
        return lastSkyline;
    }
    std::shared_ptr<const FarSkylineBuffers>
    uploadSkyline(const std::shared_ptr<const far::FarSkyline>& source) const {
        auto next = std::make_shared<FarSkylineBuffers>();
        next->source = source;
        next->bytes = std::max<size_t>(1, source->vertices()) * sizeof(far::SkylineVertex);
        next->vertices = take(device->newBuffer(next->bytes, ResourceStorageModeShared), "far skyline");
        next->vertices->setLabel(str("Far skyline"));
        // The style's atlas layer in place of the style: the stream that built the tiles has no atlas.
        std::array<float, std::size(district::textures)> layers{};
        for (size_t i = 0; i < layers.size(); ++i)
            layers[i] = float(materials.find(district::textures[i]));
        auto* out = static_cast<far::SkylineVertex*>(next->vertices->contents());
        for (const auto& tile : source->tiles)
            for (auto v : tile->vertices) {
                v.layer = layers[std::min(size_t(v.layer), layers.size() - 1)];
                *out++ = v;
            }
        return next;
    }
    void setScene(const Scene& scene, Upload::Data& upload) {
        wait();
        probeHour = -1;
        // The sun's reading (sunSeen) is kept. Why not zero it here: setScene also runs for the region
        // swapped in every few hundred metres while driving, and a zeroed reading would dim the whole
        // flare to a fifth and bring it back over 0.2 s each time; the Web never resets it and the
        // last reading fades within SETTLE_S anyway.
        chunks.clear();
        constexpr int side = tokyo::sky::side;
        if (scene.coverage.size() != side * side)
            throw std::runtime_error("Missing sky coverage");
        if (!coverage)
            coverage = texture(PixelFormatR8Unorm, side, side, 1, true, true, false);
        coverage->replaceRegion(MTL::Region(0, 0, side, side), 0, scene.coverage.data(), side);
        const auto count = scene.guideImages.size();
        if (count > signPages)
            throw std::runtime_error("Too many guide sign sheets");
        guideLayers.reset();
        pendingGuides = count && !driven;
        if (count) {
            // The parent atlas is already resident and bound on every path. Limit
            // the upload and mip generation to the new region's occupied slices.
            guideLayers = take(atlas->newTextureView(PixelFormatRGBA8Unorm, TextureType2DArray,
                                                     NS::Range::Make(0, atlas->mipmapLevelCount()),
                                                     NS::Range::Make(materials.firstGuide, count)),
                               "guide sign texture view");
            for (size_t i = 0; i < count; ++i) {
                const auto& sheet = scene.guideImages[i];
                if (sheet.size() != 512 * 512 * 4)
                    throw std::runtime_error("Invalid guide sign sheet");
                atlas->replaceRegion(MTL::Region(0, 0, 512, 512), 0, materials.firstGuide + i, sheet.data(),
                                     512 * 4, sheet.size());
            }
        }
        chunkCount = scene.chunks.size();
        farSlots = std::move(upload.farSlots);
        farGround = std::move(upload.farGround);
        farSkyline = std::move(upload.farSkyline);
        if (driven)
            driven->setScene(std::move(upload.buffers));
        else
            chunks = std::move(upload.chunks);
    }
    // The aerial photos drawn now (setGround), the window's place on them, and whether any is drawn.
    std::array<ground::Handle, ground::slots> groundHeld;
    ground::Mapping groundPlace;
    bool groundShown = false;
    // The direct path's lit and surroundings read the window's slots at 5 onwards.
    void bindGround(RenderCommandEncoder* enc) {
        enc->setFragmentTextures(groundTextures.data(), NS::Range::Make(5, ground::slots));
        counters.bindings++;
    }
    ground::Handle prepareGround(std::span<const Picture> levels) const {
        const bool empty = levels.empty() || levels.front().width < 1 || levels.front().height < 1;
        if (empty)
            throw std::invalid_argument("A ground photo without a picture");
        const auto& top = levels.front();
        auto d = take(TextureDescriptor::alloc()->init(), "ground photo descriptor");
        d->setTextureType(TextureType2D);
        // Why not _sRGB: Drive.metal opens every albedo by pow 2.2 itself, the photo's with the paving's.
        d->setPixelFormat(PixelFormatRGBA8Unorm);
        d->setStorageMode(StorageModeShared);
        d->setWidth(NS::UInteger(top.width));
        d->setHeight(NS::UInteger(top.height));
        d->setMipmapLevelCount(NS::UInteger(levels.size()));
        d->setUsage(TextureUsageShaderRead);
        auto made = std::make_shared<GroundTexture>();
        made->texture = take(device->newTexture(d.get()), "ground photo");
        made->texture->setLabel(str("Ground photo"));
        for (size_t i = 0; i < levels.size(); ++i) {
            const auto& level = levels[i];
            made->texture->replaceRegion(MTL::Region(0, 0, level.width, level.height), NS::UInteger(i),
                                         level.rgba.data(), NS::UInteger(level.width) * 4);
            made->bytes += level.rgba.size();
        }
        return made;
    }
    void setGround(const ground::Snapshot& shot) {
        bool changed = false;
        for (size_t i = 0; i < groundTextures.size(); ++i) {
            const auto* held = static_cast<const GroundTexture*>(shot.handles[i].get());
            auto* texture = held ? held->texture.get() : noGround.get();
            changed |= texture != groundTextures[i];
            groundTextures[i] = texture;
        }
        groundHeld = shot.handles;
        groundPlace = ground::mapping(shot.origin);
        // Any photo held is drawn, of the style switched from too until the new one comes. Why not the count
        // (shot.chunks): it holds the current style's alone, and the old photos would go back to paving at
        // each switch until a chunk of the new style came.
        const bool shown = std::any_of(shot.handles.begin(), shot.handles.end(),
                                       [](const ground::Handle& h) { return bool(h); });
        changed |= shown != groundShown;
        groundShown = shown;
        // The reflections' cube and the mirrors' ground show the photo too: a cube drawn with the old one is
        // drawn again (updateProbe), as for 夜の窓.
        if (changed)
            probeHour = -1;
        // Each Metal 4 slot writes its handles and residency afresh before its next frame; a frame in flight
        // keeps its own (FrameSlot), and the textures it reads stay alive in Slot::ground.
        if (changed && driven)
            driven->retarget();
    }
    bool updateProbe(const Frame& frame, bool capture) {
        // 画質 › 空の映り込み なし: no city is drawn into the cube and Drive.metal reads the Web's studio
        // (the grey room dimmed by the hour, the clouds and a roof) instead. The next frame with
        // reflections draws it afresh, wherever the car is by then.
        const bool reflectionsOff = frame.effects.reflections <= 0;
        if (reflectionsOff) {
            probeHour = -1;
            return false;
        }
        // 低 waits as much longer as the Web's smaller map waits for the sun (REFLECTIONS low.step over
        // high.step), in metres driven as in hours.
        const bool low = frame.effects.reflections == 1;
        const float stretch = low ? graphics::reflectionStepLow / graphics::reflectionStepHigh : 1.f;
        // A free camera can inspect a storefront several blocks from the parked car.
        const bool freeView = !frame.showCar && !frame.cockpit;
        const F3 p = freeView ? frame.camera.eye : xyz(frame.car.p, frame.car.height + 1.38f);
        const float reuseDistance = (freeView && capture) ? .001f : 1.65f * stretch;
        const bool reusable = simd_distance(p, probePosition) < reuseDistance &&
                              std::abs(frame.hour - probeHour) < .025f * stretch && frame.rain == probeRain &&
                              frame.dayOff == probeDayOff && frame.effects.windows == probeWindows;
        if (reusable)
            return false;
        probePosition = p;
        probeHour = frame.hour;
        probeRain = frame.rain;
        probeDayOff = frame.dayOff;
        // Why not only flat against the rest, though lit and rooms draw the same cube: the level as a
        // whole keeps "the same settings, the same cube" without knowing which levels the cube tells
        // apart, at the price of one cube when lit and rooms trade places.
        probeWindows = frame.effects.windows;
        return true;
    }
    void reflectCity(CommandBuffer* command, const Scene& scene, const Uniforms& main, Buffer* instances) {
        for (int face = 0; face < 6; face++) {
            const auto args = reflection(main, probePosition, face);
            const F3 forward = args.forward.xyz, right = args.right.xyz;
            counters.bindings += 4;
            counters.copiedBytes += sizeof(Uniforms) * 2;
            auto* pass = RenderPassDescriptor::renderPassDescriptor();
            auto* color = pass->colorAttachments()->object(0);
            color->setTexture(environment.get());
            color->setSlice(face);
            color->setLoadAction(LoadActionDontCare);
            color->setStoreAction(StoreActionStore);
            auto* d = pass->depthAttachment();
            d->setTexture(probeDepth.get());
            d->setClearDepth(0);
            d->setLoadAction(LoadActionClear);
            d->setStoreAction(StoreActionDontCare);
            auto* enc = command->renderCommandEncoder(pass);
            enc->setLabel(str("Bodywork reflections"));
            enc->setRenderPipelineState(probeSky.get());
            enc->setFragmentBytes(&args, sizeof(args), 1);
            enc->drawPrimitives(PrimitiveTypeTriangle, NS::UInteger(0), NS::UInteger(3));
            enc->setRenderPipelineState(probe.get());
            enc->setDepthStencilState(nearDepth.get());
            enc->setVertexBytes(&args, sizeof(args), 1);
            enc->setVertexBuffer(instances, 0, 2);
            enc->setFragmentTexture(atlas.get(), 0);
            bindGround(enc);
            for (size_t i = 0; i < chunks.size(); i++) {
                const auto& cell = scene.chunks[i];
                const Point q = cell.center - Point{probePosition.x, probePosition.z};
                const float depth = q.x * forward.x + q.z * forward.z;
                const float side = q.x * right.x + q.z * right.z;
                const bool beyond = length(q) > 220 + cell.radius;
                const bool outside =
                    forward.y == 0 && (depth < -cell.radius || std::abs(side) > depth + cell.radius * 1.5f);
                if (beyond || outside)
                    continue;
                const auto& mesh = chunks[i];
                enc->setVertexBuffer(mesh.vertices.get(), 0, 0);
                counters.draws++;
                counters.bindings++;
                counters.triangles += mesh.count / 3;
                enc->drawIndexedPrimitives(PrimitiveTypeTriangle, mesh.count, IndexTypeUInt32,
                                           mesh.indices.get(), 0);
            }
            enc->endEncoding();
        }
        auto* blit = command->blitCommandEncoder();
        blit->generateMipmaps(environment.get());
        blit->endEncoding();
    }
    void rearView(CommandBuffer* command, Uniforms args, Buffer* instances, const vector<Draw>& draws) {
        // A single wide rear view feeds all three mirrors, including moving traffic and pedestrians.
        args = mirror(args);
        counters.bindings += 4;
        counters.copiedBytes += sizeof(Uniforms) * 2;
        auto* pass = RenderPassDescriptor::renderPassDescriptor();
        auto* c = pass->colorAttachments()->object(0);
        c->setTexture(rear.get());
        c->setLoadAction(LoadActionDontCare);
        c->setStoreAction(StoreActionStore);
        auto* depth = pass->depthAttachment();
        depth->setTexture(rearDepth.get());
        depth->setClearDepth(0);
        depth->setLoadAction(LoadActionClear);
        depth->setStoreAction(StoreActionDontCare);
        auto* enc = command->renderCommandEncoder(pass);
        enc->setLabel(str("Rear traffic"));
        enc->setRenderPipelineState(probeSky.get());
        enc->setFragmentBytes(&args, sizeof(args), 1);
        enc->drawPrimitives(PrimitiveTypeTriangle, NS::UInteger(0), NS::UInteger(3));
        enc->setDepthStencilState(nearDepth.get());
        enc->setRenderPipelineState(probe.get());
        enc->setVertexBytes(&args, sizeof(args), 1);
        enc->setVertexBuffer(instances, 0, 2);
        enc->setFragmentTexture(atlas.get(), 0);
        bindGround(enc);
        for (const auto& draw : draws) {
            if (!draw.mirror)
                continue;
            const auto& mesh = *draw.model;
            enc->setVertexBuffer(mesh.vertices.get(), 0, 0);
            enc->setVertexBufferOffset(draw.start * sizeof(Object), 2);
            counters.draws++;
            counters.bindings += 2;
            counters.triangles += mesh.count / 3 * draw.count;
            enc->drawIndexedPrimitives(PrimitiveTypeTriangle, mesh.count, IndexTypeUInt32, mesh.indices.get(),
                                       0, draw.count);
        }
        enc->endEncoding();
    }
    bool draw(const Scene& scene, const City& city, const Frame& frame, int width, int height,
              const Hud* overlay, Picture* result) {
        const bool invalidSize = width < 1 || height < 1 || width > 8192 || height > 8192;
        if (invalidSize)
            return false;
        const bool readback = result != nullptr;
        resize(width, height);
        if (chunkCount != scene.chunks.size())
            throw std::runtime_error("Stale scene");
        const auto index = serial++ % slots.size();
        auto& slot = slots[index];
        const auto waiting = Clock::now();
        collect(index);
        auto* drawable = layer && !readback ? layer->nextDrawable() : nullptr;
        const bool unavailable = layer && !readback && !drawable;
        if (unavailable)
            return false;
        const auto start = Clock::now();
        counters = {};
        counters.frame = serial;
        counters.timestamps = profiling && timestamps;
        counters.waitMs = millis(waiting);
        counters.workers = 1;
        auto* target = drawable ? drawable->texture() : output.get();
        resizeShadow(frame.effects.shadowMap);
        auto args = parameters(frame, city, w, h, shadowSize);
        const bool shadows = frame.effects.shadowMap > 0;
        args.cityGrid = F4{scene.skyCenter.x, scene.skyCenter.z, 1.f / (tokyo::sky::side * tokyo::sky::cell),
                           frame.showCar ? 1.f : 0.f};
        args.controls.w = far::airIndex(bool(farGround), isRaining(frame.rain));
        args.groundU = F4{groundPlace.u[0], groundPlace.u[1], groundPlace.u[2], groundPlace.u[3]};
        args.groundV = F4{groundPlace.v[0], groundPlace.v[1], groundPlace.v[2], groundPlace.v[3]};
        args.groundMix = F4{groundShown ? 1.f : 0.f, 0, 0, 0};
        slot.ground = groundHeld;
        const bool refresh = updateProbe(frame, readback);
        const auto lensArgs = opticsFor(frame, w, h);
        const auto& mode = optics::bloomMode(frame.effects.bloom);
        if (driven) {
            slot.hud = overlay ? overlay->storage : nullptr;
            const Destination destination{target, slot.hud ? slot.hud->texture.get() : clearHud.get(),
                                          drawable};
            driven->encode(index, scene, city, frame, args, lensArgs, destination, refresh, probePosition,
                           counters);
        } else {
            vector<Draw> draws;
            vector<Object> instances(1);
            const Point eye = {frame.camera.eye.x, frame.camera.eye.z};
            const auto center = Point{args.shadowCenter.x, args.shadowCenter.z};
            const auto rearCamera = gpu::mirror(args);
            auto visible = [](const Uniforms& view, Point p, float radius) {
                const auto a = p - Point{view.eye.x, view.eye.z};
                const float depth = dot(a, {view.forward.x, view.forward.z});
                const float side = dot(a, {view.right.x, view.right.z});
                return depth >= -radius &&
                       std::abs(side) < std::max(0.f, depth) / view.right.w + radius * 1.8f;
            };
            for (size_t i = 0; i < chunks.size(); ++i) {
                const auto& c = scene.chunks[i];
                const bool show =
                    distance(eye, c.center) < c.range + c.radius && visible(args, c.center, c.radius);
                const bool cast = shadows && distance(center, c.center) < shadowRange * 1.42f + c.radius;
                const bool mirror = frame.cockpit &&
                                    distance(eye, c.center) < std::min(230.f, c.range) + c.radius &&
                                    dot(c.center - eye, heading(frame.car.yaw)) < c.radius;
                if (show || cast || mirror)
                    draws.push_back({&chunks[i], 0, 1, cast, show, mirror});
            }
            Instances objects;
            objectsFor(objects, scene, city, frame, materials, &dresses);
            for (const auto& [key, group] : objects) {
                const auto& model = models.at(key);
                const auto start = instances.size();
                const bool main = key == "car" || key == "wheel" || key == "caliper";
                const bool landmark = key.starts_with("models/");
                const bool far = landmark || key == "bus" || key == "truck10t";
                const bool cabin =
                    key == "cockpit" || std::any_of(materials.joints.begin(), materials.joints.end(),
                                                    [&](const Joint& part) { return key == part.name; });
                const bool lens = key == "lamp" || key == "pedGo" || key == "pedStop";
                const bool shadowless =
                    cabin || lens || key == "arrow" || key == poles::farModel || rooftop::shadowless(key);
                for (const auto& obj : group) {
                    const auto p = obj.transform.columns[3];
                    const Point q = {p.x, p.z};
                    // Direct draws share one instance list. Front visibility alone
                    // loses distant props in the mirror beyond the shadow radius.
                    const bool reflected = frame.cockpit && visible(rearCamera, q, 13);
                    // Inside the sun's shadow map, which is square to the light: a part on a tall roof
                    // well over 185 m off casts into it all the same (the Metal 4 path culls by that
                    // map, and the two would differ by the 屋上広告's shadow on a tower). Its depth too,
                    // as Cull.metal's shadow pass: Drive.metal's lightPosition maps .56 - d/620 to 0..1,
                    // so d from 37.2 - 310 to 37.2 + 310; a low sun's map is a long strip on the ground,
                    // and without it every far prop along that strip would be kept. Why not for a group
                    // that casts no shadow: it would be kept only to be drawn where nobody sees it.
                    const auto casts = [&] {
                        const F3 lit = xyz(p) - xyz(args.shadowCenter);
                        const float depth = simd_dot(lit, xyz(args.sun)) - (.56f * 620 - 310);
                        return shadows && !shadowless &&
                               std::abs(simd_dot(lit, xyz(args.lightRight))) < shadowRange + 13 &&
                               std::abs(simd_dot(lit, xyz(args.lightUp))) < shadowRange + 13 &&
                               std::abs(depth) < 310 + 13;
                    };
                    // The shadow map's test last: most props are near or in view.
                    if (!main && !far && !reflected && !visible(args, q, 13) && distance(center, q) > 185 &&
                        !casts())
                        continue;
                    instances.push_back(obj);
                }
                const auto count = instances.size() - start;
                if (count)
                    draws.push_back({&model, start, count, !shadowless, true, !cabin && key != "arrow"});
            }
            const size_t bytes = instances.size() * sizeof(Object);
            if (!slot.instances || slot.instances->length() < bytes)
                slot.instances =
                    take(device->newBuffer(std::max<size_t>(bytes * 2, 16384), ResourceStorageModeShared),
                         "instances");
            std::memcpy(slot.instances->contents(), instances.data(), bytes);
            counters.instanceBytes = bytes;
            counters.copiedBytes += bytes;

            Lighting lights{};
            gatherLights(lights, args, scene, frame);
            const size_t count = size_t(args.controls.y), used = size_t(args.controls.z);
            const auto& nearby = lights.lamps;
            const auto& contacts = lights.contacts;
            auto* command = queue->commandBuffer();
            command->setLabel(str("Tokyo Open Drive"));
            if (pendingGuides) {
                auto* blit = command->blitCommandEncoder();
                blit->generateMipmaps(guideLayers.get());
                blit->endEncoding();
                pendingGuides = false;
            }
            if (refresh)
                reflectCity(command, scene, args, slot.instances.get());
            if (frame.cockpit)
                rearView(command, args, slot.instances.get(), draws);
            counters.bindings += 8 + 7 + 4 + 2;
            counters.copiedBytes += 6 * sizeof(Uniforms) + sizeof(GlassUniforms) +
                                    (std::max<size_t>(1, count) + std::max<size_t>(1, used)) * sizeof(F4);
            auto drawList = [&](RenderCommandEncoder* enc, bool casting) {
                enc->setVertexBytes(&args, sizeof(args), 1);
                enc->setFragmentBytes(&args, sizeof(args), 1);
                enc->setFragmentTexture(atlas.get(), 0);
                bindGround(enc);
                enc->setVertexBuffer(slot.instances.get(), 0, 2);
                for (const auto& draw : draws) {
                    if (casting ? !draw.shadow : !draw.visible)
                        continue;
                    const auto& m = *draw.model;
                    enc->setVertexBuffer(m.vertices.get(), 0, 0);
                    enc->setVertexBufferOffset(draw.start * sizeof(Object), 2);
                    counters.draws++;
                    counters.bindings += 2;
                    counters.triangles += m.count / 3 * draw.count;
                    enc->drawIndexedPrimitives(PrimitiveTypeTriangle, m.count, IndexTypeUInt32,
                                               m.indices.get(), 0, draw.count);
                }
            };
            // 影 off draws no map: the main pass's shadowAt reads lightUp.w 0 and leaves the old one be.
            if (shadows) {
                auto* pass = RenderPassDescriptor::renderPassDescriptor();
                auto* d = pass->depthAttachment();
                d->setTexture(shadow.get());
                d->setClearDepth(1);
                d->setLoadAction(LoadActionClear);
                d->setStoreAction(StoreActionStore);
                auto* enc = command->renderCommandEncoder(pass);
                enc->setLabel(str("Sun shadow"));
                enc->setDepthStencilState(sunDepth.get());
                enc->setRenderPipelineState(depth.get());
                enc->setDepthBias(1.5, 1.5, .0006);
                drawList(enc, true);
                enc->endEncoding();
            }
            {
                auto* pass = RenderPassDescriptor::renderPassDescriptor();
                auto* c = pass->colorAttachments()->object(0);
                c->setTexture(samples > 1 ? msaa.get() : color.get());
                if (samples > 1)
                    c->setResolveTexture(color.get());
                c->setLoadAction(LoadActionDontCare);
                c->setStoreAction(samples > 1 ? StoreActionMultisampleResolve : StoreActionStore);
                auto* d = pass->depthAttachment();
                d->setTexture(z.get());
                d->setClearDepth(0);
                d->setLoadAction(LoadActionClear);
                d->setStoreAction(StoreActionDontCare);
                auto* enc = command->renderCommandEncoder(pass);
                enc->setLabel(str("Atmosphere and city"));
                enc->setRenderPipelineState(sky.get());
                enc->setFragmentBytes(&args, sizeof(args), 1);
                enc->drawPrimitives(PrimitiveTypeTriangle, NS::UInteger(0), NS::UInteger(3));
                enc->setDepthStencilState(nearDepth.get());
                enc->setRenderPipelineState(world.get());
                enc->setFragmentTexture(shadow.get(), 1);
                enc->setFragmentTexture(environment.get(), 2);
                enc->setFragmentTexture(rear.get(), 3);
                enc->setFragmentTexture(coverage.get(), 4);
                enc->setFragmentBytes(nearby.data(), std::max<size_t>(1, count) * sizeof(F4), 3);
                enc->setFragmentBytes(contacts.data(), std::max<size_t>(1, used) * sizeof(F4), 4);
                drawList(enc, false);
                if (farGround) {
                    const auto place = far::groundUniforms(city.center);
                    enc->setRenderPipelineState(farLand.get());
                    enc->setVertexBuffer(farGround->vertices.get(), 0, 0);
                    enc->setVertexBytes(&place, sizeof(place), 2);
                    enc->setFragmentBytes(&place, sizeof(place), 2);
                    enc->setFragmentTexture(farGround->photo.get(), 0);
                    enc->drawIndexedPrimitives(PrimitiveTypeTriangle, farGround->count, IndexTypeUInt32,
                                               farGround->indices.get(), 0);
                    counters.bindings += 4;
                    counters.copiedBytes += 2 * sizeof(place);
                    counters.farGroundTiles = uint64_t(farGround->source->tiles());
                    if (farSkyline.count) {
                        enc->setRenderPipelineState(farFacade.get());
                        enc->setVertexBuffer(farSkyline.mesh->vertices.get(), 0, 0);
                        enc->setFragmentTexture(atlas.get(), 0);
                        enc->drawIndexedPrimitives(PrimitiveTypeTriangle, farSkyline.count, IndexTypeUInt32,
                                                   farSkyline.indices.get(), 0);
                        counters.bindings += 2;
                        counters.farSkylineTiles = uint64_t(farSkyline.mesh->source->tiles.size());
                    }
                }
                const int lights = far::drawnSlots(scene.farLights, frame.far);
                if (lights > 0) {
                    const auto far =
                        far::uniformsFor(scene.farLights, frame.far, isRaining(frame.rain), bool(farGround));
                    enc->setRenderPipelineState(farGlow.get());
                    enc->setDepthStencilState(behindDepth.get());
                    // The globals are still bound at 1 (drawList).
                    enc->setVertexBuffer(farSlots.get(), 0, 0);
                    enc->setVertexBytes(&far, sizeof(far), 2);
                    enc->drawPrimitives(PrimitiveTypeTriangleStrip, NS::UInteger(0), NS::UInteger(4),
                                        NS::UInteger(lights));
                    counters.bindings += 2;
                    counters.copiedBytes += sizeof(far);
                    counters.farLightSlots = uint64_t(lights);
                }
                enc->endEncoding();
            }
            // The bloom (bloom.ts): prefilter into the mode's first level, down to 1/32, back up
            // adding each level onto the next larger one, then the compose into lit.
            auto fullscreen = [&](Texture* destination, RenderPipelineState* state, const char* label,
                                  bool accumulate, std::initializer_list<Texture*> inputs, bool withOptics,
                                  bool withGlobals) {
                auto* pass = RenderPassDescriptor::renderPassDescriptor();
                auto* c = pass->colorAttachments()->object(0);
                c->setTexture(destination);
                c->setLoadAction(accumulate ? LoadActionLoad : LoadActionDontCare);
                c->setStoreAction(StoreActionStore);
                auto* enc = command->renderCommandEncoder(pass);
                enc->setLabel(str(label));
                enc->setRenderPipelineState(state);
                NS::UInteger at = 0;
                for (auto* input : inputs)
                    enc->setFragmentTexture(input, at++);
                if (withGlobals)
                    enc->setFragmentBytes(&args, sizeof(args), 1);
                if (withOptics)
                    enc->setFragmentBytes(&lensArgs, sizeof(lensArgs), 2);
                counters.bindings += inputs.size() + size_t(withGlobals) + size_t(withOptics);
                // Counted as drawn, not from the mode, so check-renderers catches a pass one path drops.
                ++counters.postPasses;
                counters.copiedBytes +=
                    (withOptics ? sizeof(lensArgs) : 0) + (withGlobals ? sizeof(args) : 0);
                enc->drawPrimitives(PrimitiveTypeTriangle, NS::UInteger(0), NS::UInteger(3));
                enc->endEncoding();
            };
            const int first = optics::firstLevel(mode);
            const int last = first + mode.levels - 1;
            auto* start = bloom[size_t(first)].get();
            // Always, onto the last reading: out of view it settles towards 0 as the Web's does, so the
            // sun coming back into view starts from what was seen lately, not from an old frame's view.
            fullscreen(sunSeen.get(), sunProbe.get(), "Sun probe", true, {color.get()}, true, false);
            if (mode.levels > 0) {
                fullscreen(start, bloomPrefilter.get(), "Bloom prefilter", false, {color.get()}, true, true);
                for (int i = first; i < last; ++i)
                    fullscreen(bloom[size_t(i + 1)].get(), bloomDown.get(), "Bloom down", false,
                               {bloom[size_t(i)].get()}, false, false);
                for (int i = last; i > first; --i)
                    fullscreen(bloom[size_t(i - 1)].get(), bloomUp.get(), "Bloom up", true,
                               {bloom[size_t(i)].get()}, false, false);
            }
            const bool ghosts = mode.levels > 0 && lensArgs.flare.z > 0;
            if (ghosts) {
                const auto level = size_t(optics::ghostLevel(mode));
                fullscreen(points[level].get(), bloomIsolate.get(), "Bloom isolate", false,
                           {bloom[level].get()}, true, false);
            }
            fullscreen(lit.get(), compose.get(), "Bloom compose", false,
                       {color.get(), start, pointsFrom(first), sunSeen.get()}, true, true);
            // The windshield's water (RainGlass.drawDrops): the drops as caps into glassCaps, then
            // lit's mipmaps for the drops to sample it minified. Only on the frames that show it.
            const bool wet = glassWet(frame);
            if (wet) {
                const auto upload = slot.glass.update(*frame.glass);
                counters.copiedBytes += upload.bytes;
                auto* pass = RenderPassDescriptor::renderPassDescriptor();
                auto* c = pass->colorAttachments()->object(0);
                c->setTexture(glassCaps.get());
                c->setLoadAction(LoadActionClear);
                c->setClearColor(ClearColor(0, 0, 0, 0));
                c->setStoreAction(StoreActionStore);
                auto* enc = command->renderCommandEncoder(pass);
                enc->setLabel(str("Glass drops"));
                enc->setRenderPipelineState(glassDrop.get());
                enc->setVertexBuffer(slot.glass.drops.get(), 0, 0);
                if (upload.drops)
                    enc->drawPrimitives(PrimitiveTypeTriangleStrip, NS::UInteger(0), NS::UInteger(4),
                                        NS::UInteger(upload.drops));
                enc->endEncoding();
                auto* blit = command->blitCommandEncoder();
                blit->setLabel(str("Glass frame mipmaps"));
                blit->generateMipmaps(lit.get());
                blit->endEncoding();
                counters.bindings += 1;
                ++counters.glassPasses;
            }
            {
                auto* pass = RenderPassDescriptor::renderPassDescriptor();
                auto* c = pass->colorAttachments()->object(0);
                c->setTexture(target);
                c->setLoadAction(LoadActionDontCare);
                c->setStoreAction(StoreActionStore);
                auto* enc = command->renderCommandEncoder(pass);
                enc->setLabel(str("Optics and instruments"));
                enc->setRenderPipelineState(post.get());
                enc->setFragmentTexture(lit.get(), 0);
                const int ow = overlay ? overlay->width : 1, oh = overlay ? overlay->height : 1;
                if (!slot.overlay || slot.overlay->width() != size_t(ow) ||
                    slot.overlay->height() != size_t(oh))
                    slot.overlay = texture(PixelFormatRGBA8Unorm, ow, oh, 1, true, true, false);
                uint32_t clear = 0;
                const void* pixels = overlay ? static_cast<const void*>(overlay->storage->data()) : &clear;
                counters.copiedBytes += size_t(ow) * oh * 4;
                slot.overlay->replaceRegion(MTL::Region(0, 0, ow, oh), 0, pixels, ow * 4);
                enc->setFragmentTexture(slot.overlay.get(), 1);
                enc->setFragmentBytes(&args, sizeof(args), 1);
                // The motion blur's focus and strength (resolve's smeared).
                enc->setFragmentBytes(&lensArgs, sizeof(lensArgs), 2);
                counters.copiedBytes += sizeof(lensArgs);
                const auto glass = glassUniforms(frame, materials.cabin);
                enc->setFragmentBytes(&glass, sizeof(glass), 3);
                enc->setFragmentTexture(glassCaps.get(), 2);
                enc->setFragmentTexture(slot.glass.field.get(), 3);
                enc->drawPrimitives(PrimitiveTypeTriangle, NS::UInteger(0), NS::UInteger(3));
                enc->endEncoding();
            }
            if (drawable)
                command->presentDrawable(drawable);
            command->commit();
            counters.candidates = scene.chunks.size() + objects.size();
            counters.visible =
                std::count_if(draws.begin(), draws.end(), [](const auto& draw) { return draw.visible; });
            counters.indexedDraws = counters.draws;
            slot.work.reset(command->retain());
        }
        counters.cpuMs = millis(start);
        slot.counters = counters;
        slot.busy = true;
        if (!readback)
            return true;
        collect(index);
        captureMetrics = slot.counters;
        captureBlur = optics::blurFor(frame, w, h);
        captureFlare = optics::flareFor(frame, w, h);
        captureShadow = frame.effects.shadowMap > 0 ? shadowSize : 0;
        captureBloom = frame.effects.bloom;
        captureGlass = frame.glass != nullptr;
        captureReflections = frame.effects.reflections;
        captureWindows = frame.effects.windows;
        captureWetRoads = frame.effects.wetRoads;
        // The probe ran this frame (it always does) and the frame is complete: its reading is this frame's,
        // settled by frame.flareSettle (1 for a capture of its own: the raw reading).
        _Float16 seen = 0;
        sunSeen->getBytes(&seen, sizeof(seen), MTL::Region(0, 0, 1, 1), 0);
        captureSunSeen = captureFlare.inView ? std::clamp(float(seen), 0.f, 1.f) : 0.f;
        Picture capture{w, h, Bytes(size_t(w) * h * 4)};
        target->getBytes(capture.rgba.data(), w * 4, MTL::Region(0, 0, w, h), 0);
        for (size_t i = 0; i < capture.rgba.size(); i += 4)
            std::swap(capture.rgba[i], capture.rgba[i + 2]);
        *result = std::move(capture);
        return true;
    }
};

void gpu::GlassSlot::create(MTL::Device* device) {
    drops = take(device->newBuffer(size_t(rain::MAX_DROPS) * sizeof(DropInstance), ResourceStorageModeShared),
                 "drop instances");
    drops->setLabel(str("Windshield drops"));
    auto* d =
        TextureDescriptor::texture2DDescriptor(PixelFormatRG8Unorm, rain::FIELD_W, rain::FIELD_H, false);
    d->setStorageMode(StorageModeShared);
    d->setUsage(TextureUsageShaderRead);
    field = take(device->newTexture(d), "glass field");
    field->setLabel(str("Windshield field"));
}
gpu::GlassSlot::Update gpu::GlassSlot::update(const RainSim& sim) {
    Update result;
    const std::span out(static_cast<DropInstance*>(drops->contents()),
                        drops->length() / sizeof(DropInstance));
    result.drops = packDrops(sim, out);
    result.bytes = result.drops * sizeof(DropInstance);
    const bool changed = fieldVersion != sim.fieldVersion;
    if (!changed)
        return result;
    const bool sized = sim.fieldBytes.size() == size_t(rain::FIELD_W) * rain::FIELD_H * 2;
    if (!sized)
        throw std::runtime_error("RainSim field is not FIELD_W x FIELD_H");
    field->replaceRegion(MTL::Region(0, 0, rain::FIELD_W, rain::FIELD_H), 0, sim.fieldBytes.data(),
                         NS::UInteger(rain::FIELD_W) * 2);
    fieldVersion = sim.fieldVersion;
    result.bytes += sim.fieldBytes.size();
    return result;
}

Renderer::Renderer(const Catalog& catalog, RenderMode mode, bool antialias)
    : impl(std::make_unique<Impl>(catalog, mode, antialias)) {
}
Renderer::~Renderer() = default;
void Renderer::attach(CA::MetalLayer* layer) {
    impl->layer.reset(layer->retain());
    layer->setDevice(impl->device.get());
    layer->setPixelFormat(outputFormat);
    layer->setFramebufferOnly(true);
    layer->setDisplaySyncEnabled(true);
}
const Materials& Renderer::materials() const {
    return impl->materials;
}
ground::Handle Renderer::prepareGround(std::span<const Picture> levels) const {
    const auto pool = autoreleasePool();
    return impl->prepareGround(levels);
}
void Renderer::setGround(const ground::Snapshot& snapshot) {
    impl->setGround(snapshot);
}
ground::Snapshot settleGround(Renderer& renderer, ground::Layer& layer, Stream* stream, Point eye,
                              ground::Style style, int maxZoom, double now) {
    const auto began = Clock::now();
    const bool fetches = style == ground::Style::Photo || style == ground::Style::Plateau;
    int asked = 0;
    // A chunk that cannot be had now waits Layer::retryAfter, so the loop ends.
    for (auto requests = layer.update(eye, style, maxZoom, now); !requests.empty();
         requests = layer.update(eye, style, maxZoom, now)) {
        for (const auto& request : requests) {
            ++asked;
            const bool unreachable = fetches && !stream;
            if (unreachable) {
                // Without a stream (offline, no --tiles) the photo is not asked for, and stays so.
                layer.release(request);
                continue;
            }
            auto result = request.style == ground::Style::Pattern ? ground::loadPattern(request)
                                                                  : ground::load(*stream, request);
            if (!result.failed())
                result.handle = renderer.prepareGround(result.levels);
            layer.accept(std::move(result), now);
        }
        if (fetches && !stream)
            break;
    }
    auto shot = layer.snapshot();
    renderer.setGround(shot);
    // Only when a chunk was asked for: a window's display settles before every frame it draws.
    if (asked == 0)
        return shot;
    log("ground_settled",
        {{"style", ground::name(style)},
         {"chunks", shot.chunks},
         {"tiles", shot.tiles},
         {"missing", shot.missing},
         {"asked", asked},
         {"durationUs",
          std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count()}});
    return shot;
}
Renderer::Upload Renderer::prepareScene(const Scene& scene) const {
    const auto pool = autoreleasePool();
    const auto begin = Clock::now();
    Upload pending;
    auto& next = *pending.data;
    for (const auto& chunk : scene.chunks)
        next.bytes +=
            chunk.mesh.vertices.size() * sizeof(Vertex) + chunk.mesh.indices.size() * sizeof(uint32_t);
    next.owner = this;
    next.source = &scene;
    auto* device = impl->device.get();
    if (impl->driven) {
        next.buffers = prepareCity(device, scene);
    } else {
        next.chunks.reserve(scene.chunks.size());
        for (const auto& chunk : scene.chunks)
            next.chunks.emplace_back(device, chunk.mesh);
    }
    const auto& lights = scene.farLights.slots;
    const size_t lightBytes = lights.size() * sizeof(float);
    next.bytes += lightBytes;
    // Room for one slot where the scene laid none: a buffer of no length is an error.
    next.farSlots = take(device->newBuffer(std::max(lightBytes, far::rule::SLOT_FLOATS * sizeof(float)),
                                           ResourceStorageModeShared),
                         "far lights' slots");
    next.farSlots->setLabel(str("Far lights"));
    std::memcpy(next.farSlots->contents(), lights.data(), lightBytes);
    next.farGround = impl->groundFor(scene.farGround);
    next.bytes += next.farGround ? next.farGround->bytes : 0;
    const auto& shown = scene.farSkylineShown;
    const bool skyline = next.farGround && scene.farSkyline && !shown.empty();
    if (skyline) {
        next.farSkyline.mesh = impl->skylineFor(scene.farSkyline);
        next.farSkyline.count = shown.size();
        next.farSkyline.indices =
            take(device->newBuffer(shown.data(), shown.size() * sizeof(uint32_t), ResourceStorageModeShared),
                 "far skyline's triangles");
        next.farSkyline.indices->setLabel(str("Far skyline's triangles"));
        next.bytes += next.farSkyline.mesh->bytes + shown.size() * sizeof(uint32_t);
    }
    next.prepareUs = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - begin).count();
    return pending;
}
void Renderer::setScene(const Scene& scene, Upload&& upload) {
    const auto next = std::move(upload.data);
    const bool matches = next && next->owner == this && next->source == &scene;
    if (!matches)
        throw std::invalid_argument("Mismatched or consumed scene upload");
    const TraceSpan install("install", {}, next->origin);
    const auto begin = Clock::now();
    impl->setScene(scene, *next);
    const auto elapsed = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - begin).count();
    log("scene_installed", {{"backend", backend()},
                            {"chunks", scene.chunks.size()},
                            {"geometryBytes", next->bytes},
                            {"prepareUs", next->prepareUs},
                            {"durationUs", elapsed}});
}
void Renderer::setScene(const Scene& scene) {
    setScene(scene, prepareScene(scene));
}
Hud Renderer::hud(Overlay& ui, const Game& game, int width, int height, bool editing) {
    return impl->hud(ui, game, width, height, editing);
}
bool Renderer::present(const Scene& scene, const City& city, const Frame& frame, int width, int height,
                       const Hud& overlay) {
    const auto pool = autoreleasePool();
    return impl->layer && impl->draw(scene, city, frame, width, height, &overlay, nullptr);
}
Picture Renderer::draw(const Scene& scene, const City& city, const Frame& frame, int width, int height,
                       const Hud* overlay, bool readback) {
    const auto pool = autoreleasePool();
    Picture image;
    impl->draw(scene, city, frame, width, height, overlay, readback ? &image : nullptr);
    return image;
}
string Renderer::deviceName() const {
    return impl->device->name()->utf8String();
}
int Renderer::sampleCount() const {
    return impl->samples;
}
void Renderer::wait() {
    impl->wait();
}
void Renderer::startProfile(bool timestamps) {
    wait();
    impl->history.clear();
    impl->profiling = true;
    impl->timestamps = timestamps;
}
vector<FrameStats> Renderer::finishProfile() {
    wait();
    impl->profiling = false;
    std::sort(impl->history.begin(), impl->history.end(),
              [](const auto& a, const auto& b) { return a.frame < b.frame; });
    return std::move(impl->history);
}
string Renderer::backend() const {
    return impl->metal4 ? "metal4" : "direct";
}
const FrameStats& Renderer::captureStats() const {
    return impl->captureMetrics.value();
}
Json Renderer::captureReport() const {
    const auto& stats = captureStats();
    return {{"serial", stats.frame},
            {"backend", backend()},
            {"msaa", sampleCount()},
            {"shadowMap", impl->captureShadow},
            {"bloom", optics::bloomMode(impl->captureBloom).name},
            {"rainGlass", impl->captureGlass},
            {"reflections", graphics::reflectionsLevels[impl->captureReflections]},
            {"windows", graphics::windowsLevels[impl->captureWindows]},
            {"wetRoads", graphics::wetRoadsLevels[impl->captureWetRoads]},
            {"unifiedMemory", unifiedMemory()},
            {"cpuMs", stats.cpuMs},
            {"gpuMs", stats.gpuMs},
            {"waitMs", stats.waitMs},
            {"encoderThreads", stats.workers},
            {"indexedDraws", stats.indexedDraws},
            {"directIndexedDraws", stats.draws},
            {"icbExecutions", stats.executions},
            {"bindings", stats.bindings},
            {"tableWrites", stats.tableWrites},
            {"copiedBytes", stats.copiedBytes},
            {"instanceBytes", stats.instanceBytes},
            {"postPasses", stats.postPasses},
            {"glassPasses", stats.glassPasses},
            {"farLightSlots", stats.farLightSlots},
            {"farGroundTiles", stats.farGroundTiles},
            {"farSkylineTiles", stats.farSkylineTiles},
            {"candidates", stats.candidates},
            {"visible", stats.visible},
            {"triangles", stats.triangles},
            {"optics",
             {{"blur", optics::describe(impl->captureBlur)},
              {"flare", [&] {
                   auto flare = optics::describe(impl->captureFlare);
                   flare["sunSeen"] = std::round(double(impl->captureSunSeen) * 1e4) / 1e4;
                   return flare;
               }()}}}};
}
bool Renderer::unifiedMemory() const {
    return impl->device->hasUnifiedMemory();
}
// 違反の瞬間の画面 (main.ts takeShots): the frame about to be shown, without the HUD (the Web grabs the 3D
// canvas alone), stretched to SHOT_WIDTH × SHOT_HEIGHT as the Web's grab and kept as a JPEG for every record
// booked since the last frame. Drawn at the window's own size and scaled on the CPU. Why not a draw at
// 480 × 270: the renderer's targets (and the window's drawable) would be made for that size and again for
// the window's on the next frame, which waits for the GPU twice. A failure is logged and the record stays
// 画面なし, as the Web's.
void keepShots(Renderer& renderer, const Scene& scene, Game& game, const Frame& frame, int width,
               int height) {
    const auto keys = std::exchange(game.shotsDue, {});
    const auto began = std::chrono::steady_clock::now();
    const auto since = [&](std::chrono::steady_clock::time_point at) {
        return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - at)
            .count();
    };
    try {
        // The flare as shown, its reading left where it was. Why not the frame's own settle (1 before the
        // window sets it): the extra draw would overwrite the settled reading with a raw one, and the frame
        // shown after it would lose the lens flare's 0.08 s (a pole crossing the sun would blank it).
        auto held = frame;
        held.flareSettle = 0;
        const auto picture = renderer.draw(scene, *game.city, held, width, height, nullptr, true);
        if (!picture)
            throw std::runtime_error("Metal screen grab");
        const auto drawUs = since(began);
        const auto scaled = scaledImage(picture, record::shotWidth, record::shotHeight);
        // One picture for all of them, as main.ts grabs once for its pending records.
        fs::path first;
        for (const auto& key : keys) {
            Ticket named;
            named.key = key;
            const auto path = game.shotPath(named);
            if (first.empty())
                writeJpeg(path, scaled, record::shotQuality);
            else
                fs::copy_file(first, path, fs::copy_options::overwrite_existing);
            first = first.empty() ? path : first;
            game.keptShot(key);
        }
        log("violation_shot", {{"records", keys.size()},
                               {"width", record::shotWidth},
                               {"height", record::shotHeight},
                               {"bytes", fs::file_size(first)},
                               {"drawUs", drawUs},
                               {"durationUs", since(began)}});
    } catch (const std::exception& e) {
        log("screen_grab_failed", {{"reason", e.what()}});
    }
}
} // namespace tokyo
