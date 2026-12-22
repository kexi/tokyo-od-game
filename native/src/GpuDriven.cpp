#include "Cabin.hpp"
#include "MetalRenderer.hpp"
#include <bit>
#include <future>
#include <semaphore>
#include <thread>

namespace tokyo::gpu {
namespace {
using namespace MTL;
using UInt4 = simd_uint4;
constexpr uint32_t cityPass = 1, sunPass = 2, rearPass = 4, cubePass = 8;
constexpr size_t lightGridSide = 32;
constexpr size_t mainView = 0, shadowView = 1, rearView = 2, firstFace = 3, viewCount = firstFace + 6;
constexpr size_t encodeCull = 0, encodeAux = 1, encodeColor = 2;
// CityTextures' textures before the aerial photo's slots.
constexpr size_t cityTextures = 5;
const auto renderStages = RenderStageVertex | RenderStageFragment;

struct CullView {
    Uniforms g;
    UInt4 config;
    F4 origin;
};
struct MeshRange {
    F4 center, extent, cell;
    UInt4 draw;
};
struct InstanceBatch {
    MeshRange mesh;
    UInt4 instances;
};
struct DrawStats {
    uint32_t location = 0, visible = 0, triangles = 0, instances = 0;
};
static_assert(sizeof(CullView) == 304 && sizeof(MeshRange) == 64 && sizeof(InstanceBatch) == 80);
static_assert(offsetof(DrawStats, triangles) == sizeof(IndirectCommandBufferExecutionRange));
static_assert(sizeof(DrawStats) == 16 && sizeof(ResourceID) == 8);

template <class T> T* mapped(Buffer* buffer) {
    return static_cast<T*>(buffer->contents());
}
Ref<Buffer> shared(Device* device, size_t length, const char* label) {
    auto buffer = take(device->newBuffer(std::max(length, size_t(16)), ResourceStorageModeShared), label);
    buffer->setLabel(str(label));
    return buffer;
}
Ref<ResidencySet> residency(Device* device) {
    auto desc = take(ResidencySetDescriptor::alloc()->init(), "residency descriptor");
    desc->setInitialCapacity(48);
    NS::Error* error = nullptr;
    auto* result = device->newResidencySet(desc.get(), &error);
    if (!result)
        check(error);
    return take(result, "residency set");
}
Ref<MTL4::ArgumentTable> table(Device* device, size_t buffers, size_t textures) {
    auto desc = take(MTL4::ArgumentTableDescriptor::alloc()->init(), "argument table descriptor");
    desc->setInitializeBindings(true);
    desc->setMaxBufferBindCount(buffers);
    desc->setMaxTextureBindCount(textures);
    NS::Error* error = nullptr;
    auto* result = device->newArgumentTable(desc.get(), &error);
    if (!result)
        check(error);
    return take(result, "argument table");
}
Ref<ComputePipelineState> compute(const Resources& r, const char* name) {
    auto kernel = take(r.library->newFunction(str(name)), name);
    NS::Error* error = nullptr;
    auto* pipeline = r.device->newComputePipelineState(kernel.get(), &error);
    if (!pipeline)
        check(error);
    return take(pipeline, name);
}

// Indirect commands inherit the entire argument table. Each stream keeps one
// vertex/index pair, so switching meshes needs only baseVertex and an index offset.
struct MeshStream {
    Ref<Buffer> vertices, indices;
    size_t vertexCount = 0, indexCount = 0;
    void reserve(Device* device, size_t points, size_t elements) {
        if (points > std::numeric_limits<uint32_t>::max() || elements > std::numeric_limits<uint32_t>::max())
            throw std::length_error("Metal mesh exceeds 32-bit index limits");
        vertices = shared(device, points * sizeof(Vertex), "World vertices");
        indices = shared(device, elements * sizeof(uint32_t), "World indices");
        vertexCount = 0;
        indexCount = 0;
    }
    MeshRange append(const tokyo::Mesh& mesh, uint32_t mask, F4 cell = {}) {
        if (mesh.empty() || mesh.vertices.empty())
            throw std::runtime_error("Empty indirect mesh");
        const UInt4 draw{uint32_t(vertexCount), uint32_t(indexCount), uint32_t(mesh.indices.size()), mask};
        std::copy(mesh.vertices.begin(), mesh.vertices.end(), mapped<Vertex>(vertices.get()) + vertexCount);
        std::copy(mesh.indices.begin(), mesh.indices.end(), mapped<uint32_t>(indices.get()) + indexCount);
        vertexCount += mesh.vertices.size();
        indexCount += mesh.indices.size();
        auto low = mesh.vertices.front().p, high = low;
        for (const auto& v : mesh.vertices) {
            // The tide moves the tidal water in the vertex stage (Drive.metal tidal()), and a chunk of
            // bay alone is flat: let it reach as far as the shore walls go down, which the water
            // never leaves (the Web pads the surface's culling sphere the same way).
            const F3 reach{0, v.kind == Water ? v.color.w * rules::WALL_DEPTH : 0.f, 0};
            low = simd_min(low, v.p - reach);
            high = simd_max(high, v.p + reach);
        }
        return {extend((high + low) * .5f, 0), extend((high - low) * .5f + .04f, 0), cell, draw};
    }
};

struct Completion {
    double gpuMs;
    string error;
};
std::future<Completion> submit(MTL4::CommandQueue* queue, std::span<MTL4::CommandBuffer*> commands,
                               CA::MetalDrawable* drawable) {
    auto result = std::make_shared<std::promise<Completion>>();
    auto future = result->get_future();
    auto options = take(MTL4::CommitOptions::alloc()->init(), "commit options");
    options->addFeedbackHandler([result](MTL4::CommitFeedback* feedback) {
        auto* error = feedback->error();
        result->set_value({(feedback->GPUEndTime() - feedback->GPUStartTime()) * 1000.,
                           error ? error->localizedDescription()->utf8String() : ""});
    });
    if (drawable)
        queue->wait(drawable);
    queue->commit(commands.data(), commands.size(), options.get());
    if (drawable) {
        queue->signalDrawable(drawable);
        drawable->present();
    }
    return future;
}
double completed(std::future<Completion>& result) {
    const auto feedback = result.get();
    if (!feedback.error.empty())
        throw std::runtime_error("Metal 4: " + feedback.error);
    return feedback.gpuMs;
}

struct Recording {
    Ref<MTL4::CommandAllocator> memory;
    Ref<MTL4::CommandBuffer> buffer;
    void create(Device* device) {
        memory = take(device->newCommandAllocator(), "command allocator");
        buffer = take(device->newCommandBuffer(), "command buffer");
    }
    MTL4::CommandBuffer* begin(ResidencySet* set) {
        memory->reset();
        buffer->beginCommandBuffer(memory.get());
        buffer->useResidencySet(set);
        return buffer.get();
    }
};

// Metal 4 command allocators are exclusive to a recording thread. The auxiliary
// thread records mirrors, reflections and the sun while the caller records the
// compute, main and post-processing passes. Submission is always in dependency order.
class Worker {
    std::binary_semaphore ready{0}, done{0};
    std::function<void()> job;
    std::exception_ptr problem;
    std::thread thread;
    void run() {
        for (;;) {
            ready.acquire();
            if (!job)
                return;
            const auto pool = autoreleasePool();
            try {
                job();
            } catch (...) {
                problem = std::current_exception();
            }
            job = {};
            done.release();
        }
    }

  public:
    Worker() : thread([this] { run(); }) {}
    ~Worker() {
        ready.release();
        thread.join();
    }
    Worker(const Worker&) = delete;
    Worker& operator=(const Worker&) = delete;
    template <typename Auxiliary, typename Primary> void record(Auxiliary&& auxiliary, Primary&& primary) {
        job = std::forward<Auxiliary>(auxiliary);
        ready.release();
        try {
            primary();
        } catch (...) {
            done.acquire();
            throw;
        }
        done.acquire();
        if (problem)
            std::rethrow_exception(std::exchange(problem, {}));
    }
};

struct View {
    Ref<MTL4::ArgumentTable> arguments;
    Ref<IndirectCommandBuffer> commands;
};
struct FrameSlot {
    Ref<ResidencySet> resident;
    std::array<Recording, 3> recording;
    std::array<View, viewCount> views;
    // resolve reads lit, the HUD, the drops' caps and this slot's field; drops gives the drop pass
    // this slot's packed drops.
    Ref<MTL4::ArgumentTable> culling, resolve, prefilter, probe, drops;
    // The far lights read the scene's slots, the main view's globals and this slot's parameters. Why
    // not the main view's own table: its eight buffers are all taken by the indirect draws.
    Ref<MTL4::ArgumentTable> farLights;
    Ref<Buffer> farUniforms;
    // The far ground's: its mesh, the main view's globals, where the city's own ends; its photos.
    Ref<MTL4::ArgumentTable> farGround;
    Ref<Buffer> farPlace;
    // The far skyline's: its walls, the main view's globals, the far ground's place (the Earth's curve);
    // the façades' atlas.
    Ref<MTL4::ArgumentTable> farSkyline;
    GlassSlot water;
    // One table per bloom level it reads, written only when the chain is reallocated: the down
    // and up passes read level i, the isolation of the lamps' ghosts reads level i with the optics,
    // the compose reads the mode's first level and its ghost points beside the frame and the sun's
    // reading. Why not rebind one table per pass each frame: that is ten table writes a frame for
    // bindings that change only on a resize.
    std::array<Ref<MTL4::ArgumentTable>, optics::chainLevels> levels, isolate, compose;
    Ref<Buffer> globals, glass, lights, grid, stats, streams, batches, instances, visible, textures, counts,
        optics;
    std::optional<std::pmr::monotonic_buffer_resource> storage;
    std::optional<Instances> groups;
    // This slot's street trees of the day (objectsFor).
    TreeDresses dresses;
    size_t instanceCapacity = 0, commandCapacity = 0;
    std::future<Completion> completion;
    Ref<MTL4::CounterHeap> timers;
    uint64_t frequency = 0;
    bool recordingTime = false;
    bool dirty = true;
    uint64_t colorKey = 0, hudKey = 0;
    MTL::Resource* hudResource = nullptr;
    void startTimers(Device* device, bool enabled) {
        recordingTime = enabled;
        if (!enabled)
            return;
        if (!timers) {
            auto descriptor = take(MTL4::CounterHeapDescriptor::alloc()->init(), "counter description");
            descriptor->setType(MTL4::CounterHeapTypeTimestamp);
            descriptor->setCount(gpuPasses.size() + 1);
            NS::Error* issue = nullptr;
            auto* heap = device->newCounterHeap(descriptor.get(), &issue);
            if (!heap)
                check(issue);
            timers = take(heap, "GPU timestamps");
            frequency = device->queryTimestampFrequency();
            if (!frequency)
                throw std::runtime_error("Invalid GPU timestamp frequency");
        }
        timers->invalidateCounterRange(NS::Range::Make(0, timers->count()));
    }
    void stamp(MTL4::CommandBuffer* buffer, size_t index) const {
        if (recordingTime)
            buffer->writeTimestampIntoHeap(timers.get(), index);
    }
    void reportTimes(FrameStats& frame) const {
        if (!recordingTime)
            return;
        const auto pool = autoreleasePool();
        auto* data = timers->resolveCounterRange(NS::Range::Make(0, timers->count()));
        const bool valid = data && data->length() == sizeof(MTL4::TimestampHeapEntry) * timers->count();
        if (!valid)
            throw std::runtime_error("Metal 4 timestamp resolution failed");
        auto* values = static_cast<const MTL4::TimestampHeapEntry*>(data->bytes());
        auto start = values[0].timestamp;
        for (size_t i = 0; i < gpuPasses.size(); ++i) {
            const uint64_t end = values[i + 1].timestamp;
            if (!end || !start)
                throw std::runtime_error("Incomplete Metal timestamp sequence");
            // Independent work may finish out of order. Measure only the increase
            // in elapsed time at each boundary, without counting overlap twice.
            const auto latest = std::max(start, end);
            frame.passes[i] = double(latest - start) * 1000. / double(frequency);
            start = latest;
        }
    }
    void create(Device* device, size_t models) {
        resident = residency(device);
        for (auto& rec : recording)
            rec.create(device);
        culling = table(device, 12, 0);
        // globals 1, optics 2 (motion blur), windshield 3; lit, HUD, drop caps, field.
        resolve = table(device, 4, 4);
        drops = table(device, 1, 0);
        farLights = table(device, 3, 0);
        farUniforms = shared(device, sizeof(far::LightUniforms), "Far lights' parameters");
        farGround = table(device, 3, 1);
        farPlace = shared(device, sizeof(far::GroundUniforms), "Far ground's place");
        farSkyline = table(device, 3, 1);
        water.create(device);
        prefilter = table(device, 3, 1);
        probe = table(device, 3, 1); // optics 2, the frame
        for (auto& level : levels)
            level = table(device, 1, 1);
        for (auto& level : isolate)
            level = table(device, 3, 1); // optics 2, the level
        for (auto& sum : compose)
            sum = table(device, 3, 4); // globals 1, optics 2; the frame, the level, the points, the sun
        optics = shared(device, sizeof(OpticsUniforms), "Optics parameters");
        for (auto& view : views)
            view.arguments = table(device, 8, 0);
        // Drive.metal CityTextures: the atlas, shadow map, cube, mirror and coverage, then the photo's slots.
        textures =
            shared(device, (cityTextures + ground::slots) * sizeof(ResourceID), "City texture handles");
        globals = shared(device, viewCount * sizeof(CullView), "View parameters");
        glass = shared(device, sizeof(GlassUniforms), "Windshield and wipers");
        lights = shared(device, sizeof(Lighting), "Lights and contacts");
        grid = take(
            device->newBuffer(lightGridSide * lightGridSide * 2 * sizeof(UInt4), ResourceStorageModePrivate),
            "Light grid");
        stats = shared(device, viewCount * sizeof(DrawStats), "Visibility counters");
        streams = shared(device, viewCount * sizeof(ResourceID), "Indirect command destinations");
        batches = shared(device, models * sizeof(InstanceBatch), "Instance ranges");
    }
    const Instances& prepare(const Resources& r, const Scene& scene, const City& city, const Frame& frame) {
        // Only the typed instance arrays occupy this arena. Model keys and map nodes
        // stay on the CPU so every array offset is a whole number of Objects.
        size_t bytes = instances ? instances->length() : 4096 * sizeof(Object);
        for (;;) {
            if (!groups) {
                instances = shared(r.device.get(), bytes, "Mapped instance groups");
                storage.emplace(instances->contents(), bytes, std::pmr::null_memory_resource());
                groups.emplace(&*storage);
                dirty = true;
            }
            try {
                objectsFor(*groups, scene, city, frame, r.materials, &dresses);
                return *groups;
            } catch (const std::bad_alloc&) {
                // Do not fall back to system memory. The compute shader addresses
                // all groups relative to the same resident MTLBuffer.
                if (bytes > r.device->maxBufferLength() / 2)
                    throw;
                groups.reset();
                storage.reset();
                bytes *= 2;
            }
        }
    }
    void reserve(Device* device, size_t commands, size_t objects) {
        if (objects > instanceCapacity) {
            dirty = true;
            instanceCapacity = std::bit_ceil(std::max(objects, size_t(128)));
            const auto bytes = instanceCapacity * sizeof(Object);
            visible =
                take(device->newBuffer(firstFace * bytes, ResourceStorageModePrivate), "Visible instances");
        }
        if (commands <= commandCapacity)
            return;
        dirty = true;
        auto desc = take(IndirectCommandBufferDescriptor::alloc()->init(), "ICB descriptor");
        desc->setCommandTypes(IndirectCommandTypeDrawIndexed);
        desc->setInheritPipelineState(true);
        desc->setInheritBuffers(true);
        commandCapacity = std::bit_ceil(std::max(commands, size_t(64)));
        counts = take(
            device->newBuffer(viewCount * commandCapacity * sizeof(uint32_t), ResourceStorageModePrivate),
            "Visible counts");
        for (size_t i = 0; i < views.size(); ++i) {
            views[i].commands = take(
                device->newIndirectCommandBuffer(desc.get(), commandCapacity, ResourceStorageModePrivate),
                "ICB");
            mapped<ResourceID>(streams.get())[i] = views[i].commands->gpuResourceID();
        }
    }
};
struct ActiveViews {
    size_t chunks, batches;
    bool rear, cube, shadow, guides;
    size_t farLights;
    size_t draws(size_t view) const { return chunks + (view < firstFace ? batches : 0); }
    size_t count() const { return 1 + size_t(shadow) + size_t(rear) + (cube ? 6 : 0); }
    size_t cameras() const { return rear ? 3 : shadow ? 2 : 1; }
    size_t rows() const { return cube ? viewCount : cameras(); }
};
} // namespace

CityBuffers prepareCity(MTL::Device* device, const Scene& scene) {
    MeshStream city;
    size_t vertices = 0, indices = 0;
    for (const auto& chunk : scene.chunks) {
        vertices += chunk.mesh.vertices.size();
        indices += chunk.mesh.indices.size();
    }
    city.reserve(device, vertices, indices);
    auto chunks = shared(device, scene.chunks.size() * sizeof(MeshRange), "City bounds");
    auto* ranges = mapped<MeshRange>(chunks.get());
    for (const auto& c : scene.chunks) {
        *ranges++ = city.append(c.mesh, cityPass | sunPass | rearPass | cubePass,
                                F4{c.center.x, c.center.z, c.radius, c.range});
    }

    return {std::move(city.vertices), std::move(city.indices), std::move(chunks)};
}

struct GpuDriven::Impl {
    const Resources& r;
    Ref<MTL4::CommandQueue> queue;
    Ref<ComputePipelineState> cityCull, instanceCull, binLights, emitDraws;
    std::array<FrameSlot, framesInFlight> slots;
    MeshStream models;
    CityBuffers city;
    std::map<string, MeshRange> meshTable;
    Worker auxiliary;
    bool boundedRange = false, pendingGuides = false;

    Impl(const Resources& resources, const Assets& assets) : r(resources) {
        queue = take(r.device->newMTL4CommandQueue(), "Metal 4 command queue");
        cityCull = compute(r, "cullCity");
        emitDraws = compute(r, "emitDraws");
        binLights = compute(r, "binLights");
        instanceCull = compute(r, "cullInstances");
        // On M2 Max the shader validation layer skips GPU-counted execution
        // even with per-pipeline instrumentation off. Keep the same compute and
        // render pipelines under validation and execute a cleared upper bound.
        const auto* validation = std::getenv("MTL_SHADER_VALIDATION");
        const bool validating = validation && std::string_view(validation) != "0";
        boundedRange = validating || r.world->shaderValidation() == ShaderValidationEnabled ||
                       emitDraws->shaderValidation() == ShaderValidationEnabled;
        size_t vertices = 0, indices = 0;
        for (const auto& [key, mesh] : assets.models) {
            vertices += mesh.vertices.size();
            indices += mesh.indices.size();
        }
        models.reserve(r.device.get(), vertices, indices);
        for (const auto& [key, mesh] : assets.models) {
            const bool cabin =
                key == "cockpit" || std::any_of(r.materials.joints.begin(), r.materials.joints.end(),
                                                [&](const Joint& part) { return key == part.name; });
            const bool lens = key == "lamp" || key == "pedGo" || key == "pedStop";
            const bool faceCamera = cabin || key == "arrow";
            const bool shadowless = faceCamera || lens || key == poles::farModel || rooftop::shadowless(key);
            const uint32_t mask = cityPass | (faceCamera ? 0 : rearPass) | (shadowless ? 0 : sunPass);
            meshTable.emplace(key, models.append(mesh, mask));
        }
        for (auto& slot : slots)
            slot.create(r.device.get(), meshTable.size());
        auto& first = slots.front();
        first.resident->addAllocation(r.atlas.get());
        first.resident->commit();
        auto* buffer = first.recording[encodeCull].begin(first.resident.get());
        auto* encoder = buffer->computeCommandEncoder();
        encoder->generateMipmaps(r.atlas.get());
        encoder->endEncoding();
        buffer->endCommandBuffer();
        auto future = submit(queue.get(), {&buffer, 1}, nullptr);
        completed(future);
    }
    void setScene(CityBuffers buffers) {
        pendingGuides = bool(r.guideLayers);
        for (auto& slot : slots) {
            slot.resident->removeAllAllocations();
            slot.resident->commit();
            slot.dirty = true;
            slot.hudResource = nullptr;
        }
        city = std::move(buffers);
    }
    size_t bind(FrameSlot& slot, const Destination& output) {
        auto* set = slot.resident.get();
        const auto colorKey = r.color->gpuResourceID()._impl;
        const auto hudKey = output.hud->gpuResourceID()._impl;
        const bool rebuild = slot.dirty || slot.colorKey != colorKey;
        if (!rebuild && slot.hudKey == hudKey)
            return 0;
        if (rebuild)
            set->removeAllAllocations();
        else if (slot.hudResource)
            set->removeAllocation(slot.hudResource);
        slot.hudResource = output.hud->buffer();
        if (!slot.hudResource)
            slot.hudResource = output.hud;
        set->addAllocation(slot.hudResource);
        slot.hudKey = hudKey;
        slot.resolve->setTexture(output.hud->gpuResourceID(), 1);
        if (!rebuild) {
            set->commit();
            return 1;
        }
        slot.colorKey = colorKey;
        slot.dirty = false;
        for (auto* buffer :
             {models.vertices.get(), models.indices.get(),   city.vertices.get(),    city.indices.get(),
              city.bounds.get(),     slot.globals.get(),     slot.glass.get(),       slot.lights.get(),
              slot.grid.get(),       slot.stats.get(),       slot.streams.get(),     slot.batches.get(),
              slot.instances.get(),  slot.visible.get(),     slot.textures.get(),    slot.counts.get(),
              slot.optics.get(),     slot.water.drops.get(), slot.farUniforms.get(), r.farSlots.get(),
              slot.farPlace.get()})
            set->addAllocation(buffer);
        if (r.farGround) {
            const auto& ground = *r.farGround;
            set->addAllocation(ground.vertices.get());
            set->addAllocation(ground.indices.get());
            set->addAllocation(ground.photo.get());
            slot.farGround->setAddress(ground.vertices->gpuAddress(), 0);
            slot.farGround->setAddress(slot.globals->gpuAddress() + mainView * sizeof(CullView), 1);
            slot.farGround->setAddress(slot.farPlace->gpuAddress(), 2);
            slot.farGround->setTexture(ground.photo->gpuResourceID(), 0);
        }
        const auto& skyline = r.farSkyline;
        if (skyline.count) {
            set->addAllocation(skyline.mesh->vertices.get());
            set->addAllocation(skyline.indices.get());
            slot.farSkyline->setAddress(skyline.mesh->vertices->gpuAddress(), 0);
            slot.farSkyline->setAddress(slot.globals->gpuAddress() + mainView * sizeof(CullView), 1);
            slot.farSkyline->setAddress(slot.farPlace->gpuAddress(), 2);
            slot.farSkyline->setTexture(r.atlas->gpuResourceID(), 0);
        }
        for (auto* texture : {r.atlas.get(), r.shadow.get(), r.environment.get(), r.rear.get(),
                              r.coverage.get(), r.color.get(), r.msaa.get(), r.z.get(), r.probeDepth.get(),
                              r.rearDepth.get(), r.lit.get(), r.glassCaps.get(), slot.water.field.get()})
            if (texture && texture->storageMode() != StorageModeMemoryless)
                set->addAllocation(texture);
        for (const auto& level : r.bloom)
            set->addAllocation(level.get());
        for (const auto& level : r.points)
            if (level)
                set->addAllocation(level.get());
        set->addAllocation(r.sunSeen.get());
        set->addAllocation(r.output.get());
        // The photos in the set and in the handles alike: setScene empties the set, and a handle whose
        // texture is not resident reads nothing.
        for (auto* photo : r.groundTextures)
            set->addAllocation(photo);

        auto* textures = mapped<ResourceID>(slot.textures.get());
        const std::array<MTL::Texture*, cityTextures> cityImages{
            r.atlas.get(), r.shadow.get(), r.environment.get(), r.rear.get(), r.coverage.get()};
        for (auto* texture : cityImages)
            *textures++ = texture->gpuResourceID();
        for (auto* photo : r.groundTextures)
            *textures++ = photo->gpuResourceID();
        auto* compute = slot.culling.get();
        compute->setAddress(slot.streams->gpuAddress(), 0);
        compute->setAddress(slot.globals->gpuAddress(), 1);
        compute->setAddress(city.bounds->gpuAddress(), 2);
        compute->setAddress(city.indices->gpuAddress(), 3);
        compute->setAddress(slot.stats->gpuAddress(), 4);
        compute->setAddress(slot.batches->gpuAddress(), 5);
        compute->setAddress(models.indices->gpuAddress(), 6);
        compute->setAddress(slot.instances->gpuAddress(), 7);
        compute->setAddress(slot.visible->gpuAddress(), 8);
        compute->setAddress(slot.lights->gpuAddress(), 9);
        compute->setAddress(slot.grid->gpuAddress(), 10);
        compute->setAddress(slot.counts->gpuAddress(), 11);
        for (size_t i = 0; i < viewCount; ++i) {
            auto& view = slot.views[i];
            set->addAllocation(view.commands.get());
            auto* args = view.arguments.get();
            const auto offset = i < firstFace ? i * slot.instanceCapacity * sizeof(Object) : 0;
            args->setAddress(city.vertices->gpuAddress(), 0);
            args->setAddress(slot.globals->gpuAddress() + i * sizeof(CullView), 1);
            args->setAddress(slot.visible->gpuAddress() + offset, 2);
            args->setAddress(models.vertices->gpuAddress(), 5);
            args->setAddress(slot.textures->gpuAddress(), 6);
            if (i != mainView)
                continue;
            args->setAddress(slot.grid->gpuAddress(), 7);
            args->setAddress(slot.lights->gpuAddress() + offsetof(Lighting, lamps), 3);
            args->setAddress(slot.lights->gpuAddress() + offsetof(Lighting, contacts), 4);
        }
        slot.resolve->setAddress(slot.globals->gpuAddress(), 1);
        // The motion blur's parameters, from the same per-slot buffer the bloom reads.
        slot.resolve->setAddress(slot.optics->gpuAddress(), 2);
        slot.resolve->setAddress(slot.glass->gpuAddress(), 3);
        slot.resolve->setTexture(r.lit->gpuResourceID(), 0);
        slot.resolve->setTexture(r.glassCaps->gpuResourceID(), 2);
        slot.resolve->setTexture(slot.water.field->gpuResourceID(), 3);
        slot.drops->setAddress(slot.water.drops->gpuAddress(), 0);
        slot.farLights->setAddress(r.farSlots->gpuAddress(), 0);
        slot.farLights->setAddress(slot.globals->gpuAddress() + mainView * sizeof(CullView), 1);
        slot.farLights->setAddress(slot.farUniforms->gpuAddress(), 2);
        slot.prefilter->setAddress(slot.globals->gpuAddress(), 1);
        slot.prefilter->setAddress(slot.optics->gpuAddress(), 2);
        slot.prefilter->setTexture(r.color->gpuResourceID(), 0);
        slot.probe->setAddress(slot.optics->gpuAddress(), 2);
        slot.probe->setTexture(r.color->gpuResourceID(), 0);
        for (size_t i = 0; i < r.bloom.size(); ++i) {
            slot.levels[i]->setTexture(r.bloom[i]->gpuResourceID(), 0);
            slot.isolate[i]->setAddress(slot.optics->gpuAddress(), 2);
            slot.isolate[i]->setTexture(r.bloom[i]->gpuResourceID(), 0);
            slot.compose[i]->setAddress(slot.globals->gpuAddress(), 1);
            slot.compose[i]->setAddress(slot.optics->gpuAddress(), 2);
            slot.compose[i]->setTexture(r.color->gpuResourceID(), 0);
            slot.compose[i]->setTexture(r.bloom[i]->gpuResourceID(), 1);
            slot.compose[i]->setTexture(r.pointsFrom(int(i))->gpuResourceID(), 2);
            slot.compose[i]->setTexture(r.sunSeen->gpuResourceID(), 3);
        }
        set->commit();
        return 12 + 5 * viewCount + 3 + 4 + 3 + 3 + 3 + 2 + 9 * r.bloom.size() + (r.farGround ? 4 : 0) +
               (r.farSkyline.count ? 4 : 0);
    }
    void cull(FrameSlot& slot, const ActiveViews& active) const {
        auto* buffer = slot.recording[encodeCull].begin(slot.resident.get());
        slot.stamp(buffer, 0);
        auto* encoder = buffer->computeCommandEncoder();
        encoder->setLabel(str("GPU frusta and indirect indexed draws"));
        if (active.guides)
            encoder->generateMipmaps(r.guideLayers.get());
        if (boundedRange) {
            for (size_t i = 0; i < active.rows(); ++i) {
                const auto count = active.draws(i);
                if (count)
                    encoder->resetCommandsInBuffer(slot.views[i].commands.get(), NS::Range::Make(0, count));
            }
            encoder->barrierAfterEncoderStages(StageBlit, StageDispatch, MTL4::VisibilityOptionDevice);
        }
        encoder->setArgumentTable(slot.culling.get());
        if (active.chunks) {
            encoder->setComputePipelineState(cityCull.get());
            encoder->dispatchThreads(MTL::Size(active.chunks, active.rows(), 1), MTL::Size(128, 1, 1));
        }
        if (active.batches) {
            encoder->setComputePipelineState(instanceCull.get());
            encoder->dispatchThreadgroups(MTL::Size(active.batches, active.cameras(), 1),
                                          MTL::Size(instanceCull->threadExecutionWidth(), 1, 1));
        }
        encoder->setComputePipelineState(binLights.get());
        encoder->dispatchThreads(MTL::Size(lightGridSide, lightGridSide, 1), MTL::Size(8, 8, 1));
        encoder->barrierAfterEncoderStages(StageDispatch, StageDispatch, MTL4::VisibilityOptionDevice);
        encoder->setComputePipelineState(emitDraws.get());
        encoder->dispatchThreadgroups(MTL::Size(active.rows(), 1, 1), MTL::Size(256, 1, 1));
        encoder->endEncoding();
        slot.stamp(buffer, 1);
        buffer->endCommandBuffer();
    }
    static auto pass(Texture* color, Texture* depth = nullptr, Texture* resolve = nullptr, size_t slice = 0) {
        auto desc = take(MTL4::RenderPassDescriptor::alloc()->init(), "render pass");
        const bool shadow = color == nullptr;
        if (color) {
            auto* c = desc->colorAttachments()->object(0);
            c->setTexture(color);
            c->setSlice(slice);
            if (resolve)
                c->setResolveTexture(resolve);
            c->setLoadAction(LoadActionDontCare);
            c->setStoreAction(resolve ? StoreActionMultisampleResolve : StoreActionStore);
        }
        if (depth) {
            auto* d = desc->depthAttachment();
            d->setTexture(depth);
            d->setClearDepth(shadow ? 1 : 0);
            d->setLoadAction(LoadActionClear);
            d->setStoreAction(shadow ? StoreActionStore : StoreActionDontCare);
        }
        return desc;
    }
    void render(MTL4::CommandBuffer* buffer, MTL4::RenderPassDescriptor* descriptor, const FrameSlot& slot,
                const ActiveViews& active, size_t index, const char* label) const {
        auto* enc = buffer->renderCommandEncoder(descriptor);
        enc->setLabel(str(label));
        // ICB contents, compacted transforms and sampled render targets use GPU
        // addresses. Metal 4 does not infer these dependencies from resource bindings.
        enc->barrierAfterQueueStages(StageDispatch,
                                     index == mainView ? StageVertex | StageFragment : StageVertex,
                                     MTL4::VisibilityOptionDevice);
        if (index == mainView)
            enc->barrierAfterQueueStages(StageFragment | StageBlit, StageFragment,
                                         MTL4::VisibilityOptionDevice);
        else if (active.guides)
            enc->barrierAfterQueueStages(StageBlit, StageFragment, MTL4::VisibilityOptionDevice);
        const View& view = slot.views[index];
        enc->setArgumentTable(view.arguments.get(), renderStages);
        if (index == shadowView) {
            enc->setRenderPipelineState(r.depth.get());
            enc->setDepthStencilState(r.sunDepth.get());
            enc->setDepthBias(1.5f, 1.5f, .0006f);
        } else {
            enc->setRenderPipelineState(index == mainView ? r.sky.get() : r.probeSky.get());
            enc->drawPrimitives(PrimitiveTypeTriangle, 0, 3);
            enc->setDepthStencilState(r.nearDepth.get());
            enc->setRenderPipelineState(index == mainView ? r.world.get() : r.probe.get());
        }
        const auto count = active.draws(index);
        if (count && boundedRange)
            enc->executeCommandsInBuffer(view.commands.get(), NS::Range::Make(0, count));
        else if (count)
            enc->executeCommandsInBuffer(view.commands.get(),
                                         slot.stats->gpuAddress() + index * sizeof(DrawStats));
        // The ground beyond the city's, then the far lights over both, hidden by their depth. Each with a
        // table of its own.
        if (index == mainView && r.farGround) {
            const auto& ground = *r.farGround;
            enc->setRenderPipelineState(r.farLand.get());
            enc->setArgumentTable(slot.farGround.get(), renderStages);
            enc->drawIndexedPrimitives(PrimitiveTypeTriangle, ground.count, IndexTypeUInt32,
                                       ground.indices->gpuAddress(), ground.indices->length());
            const auto& skyline = r.farSkyline;
            if (skyline.count) {
                enc->setRenderPipelineState(r.farFacade.get());
                enc->setArgumentTable(slot.farSkyline.get(), renderStages);
                enc->drawIndexedPrimitives(PrimitiveTypeTriangle, skyline.count, IndexTypeUInt32,
                                           skyline.indices->gpuAddress(), skyline.indices->length());
            }
        }
        const bool lit = index == mainView && active.farLights > 0;
        if (lit) {
            enc->setRenderPipelineState(r.farGlow.get());
            enc->setDepthStencilState(r.behindDepth.get());
            enc->setArgumentTable(slot.farLights.get(), RenderStageVertex);
            enc->drawPrimitives(PrimitiveTypeTriangleStrip, 0, 4, active.farLights);
        }
        // After the main pass has sampled the shadow, mirrors and cubemap the
        // next frame can overwrite them. Other auxiliary passes are independent.
        if (index == mainView)
            enc->barrierAfterStages(StageFragment, StageFragment | StageBlit, MTL4::VisibilityOptionNone);
        enc->endEncoding();
    }
    void secondary(FrameSlot& slot, const ActiveViews& active) const {
        auto* buffer = slot.recording[encodeAux].begin(slot.resident.get());
        if (active.cube) {
            for (size_t face = 0; face < 6; face++) {
                auto p = pass(r.environment.get(), r.probeDepth.get(), nullptr, face);
                render(buffer, p.get(), slot, active, firstFace + face, "Paint reflections");
            }
            auto* mip = buffer->computeCommandEncoder();
            mip->barrierAfterQueueStages(StageFragment, StageBlit, MTL4::VisibilityOptionDevice);
            mip->generateMipmaps(r.environment.get());
            mip->endEncoding();
        }
        slot.stamp(buffer, 2);
        if (active.rear) {
            auto p = pass(r.rear.get(), r.rearDepth.get());
            render(buffer, p.get(), slot, active, rearView, "Rear traffic");
        }
        slot.stamp(buffer, 3);
        if (active.shadow) {
            auto p = pass(nullptr, r.shadow.get());
            render(buffer, p.get(), slot, active, shadowView, "Sun shadow");
        }
        slot.stamp(buffer, 4);
        buffer->endCommandBuffer();
    }
    // A full-screen pass reading the previous one's output. Metal 4 does not track the render
    // targets sampled through argument tables, so each pass waits for the fragments before it.
    // The resolve also waits for the blit stage after lit's mipmaps (after = StageFragment | StageBlit).
    static void fullscreen(MTL4::CommandBuffer* buffer, Texture* destination, RenderPipelineState* state,
                           MTL4::ArgumentTable* arguments, const char* label, bool accumulate = false,
                           Stages after = StageFragment) {
        auto desc = pass(destination);
        if (accumulate)
            desc->colorAttachments()->object(0)->setLoadAction(LoadActionLoad);
        auto* enc = buffer->renderCommandEncoder(desc.get());
        enc->setLabel(str(label));
        enc->barrierAfterQueueStages(after, StageFragment, MTL4::VisibilityOptionDevice);
        enc->setRenderPipelineState(state);
        enc->setArgumentTable(arguments, RenderStageFragment);
        enc->drawPrimitives(PrimitiveTypeTriangle, 0, 3);
        enc->endEncoding();
    }
    // Returns the full-screen passes drawn between the city and the resolve (FrameStats.postPasses).
    // The windshield's water (the direct path's "Glass drops" and mipmaps): drops is how many caps
    // to draw. The pass also clears the caps when only fine droplets or film are on the glass.
    void glass(MTL4::CommandBuffer* buffer, const FrameSlot& slot, size_t drops) const {
        auto desc = pass(r.glassCaps.get());
        auto* c = desc->colorAttachments()->object(0);
        c->setLoadAction(LoadActionClear);
        c->setClearColor(ClearColor(0, 0, 0, 0));
        auto* enc = buffer->renderCommandEncoder(desc.get());
        enc->setLabel(str("Glass drops"));
        // The previous frame's resolve may still be sampling the caps.
        enc->barrierAfterQueueStages(StageFragment, StageVertex | StageFragment,
                                     MTL4::VisibilityOptionDevice);
        enc->setRenderPipelineState(r.glassDrop.get());
        enc->setArgumentTable(slot.drops.get(), RenderStageVertex);
        if (drops)
            enc->drawPrimitives(PrimitiveTypeTriangleStrip, 0, 4, drops);
        enc->endEncoding();
        auto* mip = buffer->computeCommandEncoder();
        mip->setLabel(str("Glass frame mipmaps"));
        mip->barrierAfterQueueStages(StageFragment, StageBlit, MTL4::VisibilityOptionDevice);
        mip->generateMipmaps(r.lit.get());
        mip->endEncoding();
    }
    uint64_t primary(FrameSlot& slot, const ActiveViews& active, const Destination& output,
                     const optics::BloomMode& mode, bool ghosts, std::optional<size_t> water) const {
        auto* buffer = slot.recording[encodeColor].begin(slot.resident.get());
        if (output.drawable)
            buffer->useResidencySet(output.drawable->layer()->residencySet());
        const bool multisample = r.samples > 1;
        auto p = pass(multisample ? r.msaa.get() : r.color.get(), r.z.get(),
                      multisample ? r.color.get() : nullptr);
        render(buffer, p.get(), slot, active, mainView, "Atmosphere and city");
        slot.stamp(buffer, 5);
        // The same passes in the same order as the direct path (Render.cpp), counted as drawn.
        uint64_t passes = 0;
        auto post = [&](Texture* destination, RenderPipelineState* state, MTL4::ArgumentTable* arguments,
                        const char* label, bool accumulate = false) {
            fullscreen(buffer, destination, state, arguments, label, accumulate);
            ++passes;
        };
        const auto first = size_t(optics::firstLevel(mode));
        const auto last = first + size_t(mode.levels) - 1;
        post(r.sunSeen.get(), r.sunProbe.get(), slot.probe.get(), "Sun probe", true);
        if (mode.levels > 0) {
            post(r.bloom[first].get(), r.bloomPrefilter.get(), slot.prefilter.get(), "Bloom prefilter");
            for (size_t i = first; i < last; ++i)
                post(r.bloom[i + 1].get(), r.bloomDown.get(), slot.levels[i].get(), "Bloom down");
            for (size_t i = last; i > first; --i)
                post(r.bloom[i - 1].get(), r.bloomUp.get(), slot.levels[i].get(), "Bloom up", true);
        }
        if (mode.levels > 0 && ghosts) {
            const auto level = size_t(optics::ghostLevel(mode));
            post(r.points[level].get(), r.bloomIsolate.get(), slot.isolate[level].get(), "Bloom isolate");
        }
        post(r.lit.get(), r.compose.get(), slot.compose[first].get(), "Bloom compose");
        if (water)
            glass(buffer, slot, *water);
        fullscreen(buffer, output.color, r.post.get(), slot.resolve.get(), "Optics and instruments", false,
                   water ? StageFragment | StageBlit : StageFragment);
        slot.stamp(buffer, 6);
        buffer->endCommandBuffer();
        return passes;
    }
};

GpuDriven::GpuDriven(const Resources& resources, const Assets& assets)
    : impl(std::make_unique<Impl>(resources, assets)) {
}
GpuDriven::~GpuDriven() = default;
bool GpuDriven::boundedRange() const {
    return impl->boundedRange;
}
void GpuDriven::setScene(CityBuffers buffers) {
    impl->setScene(std::move(buffers));
}
void GpuDriven::retarget() {
    for (auto& slot : impl->slots)
        slot.dirty = true;
}
void GpuDriven::encode(size_t index, const Scene& scene, const City& city, const Frame& frame,
                       Uniforms globals, const OpticsUniforms& lens, const Destination& output, bool refresh,
                       F3 probeCenter, FrameStats& stats) {
    auto& p = *impl;
    auto& slot = p.slots.at(index);
    const auto& objects = slot.prepare(p.r, scene, city, frame);
    // By day, with 画質 › 影 on (parameters writes the map's texel, 0 when off).
    const bool sunShadow = globals.sun.w > .01f && globals.lightUp.w > 0;
    const ActiveViews active{scene.chunks.size(),
                             objects.size(),
                             frame.cockpit,
                             refresh,
                             sunShadow,
                             p.pendingGuides,
                             size_t(far::drawnSlots(scene.farLights, frame.far))};
    size_t total = 1;
    for (const auto& [key, group] : objects)
        total += group.size();
    slot.reserve(p.r.device.get(), active.chunks + p.meshTable.size(), total);
    auto* batch = mapped<InstanceBatch>(slot.batches.get());
    const auto origin = reinterpret_cast<uintptr_t>(slot.instances->contents());
    uint32_t first = 1;
    for (const auto& [key, group] : objects) {
        if (group.empty())
            continue;
        const uint32_t count = uint32_t(group.size());
        const auto offset = reinterpret_cast<uintptr_t>(group.data()) - origin;
        const bool valid = offset % sizeof(Object) == 0 &&
                           offset + group.size() * sizeof(Object) <= slot.instances->length();
        if (!valid)
            throw std::runtime_error("Invalid Metal instance range");
        const auto source = uint32_t(offset / sizeof(Object));
        *batch++ = {p.meshTable.at(key), UInt4{first, count, source, 0}};
        first += count;
    }
    auto& lighting = *mapped<Lighting>(slot.lights.get());
    gatherLights(lighting, globals, scene, frame);
    std::fill_n(mapped<DrawStats>(slot.stats.get()), viewCount, DrawStats{});
    auto* views = mapped<CullView>(slot.globals.get());
    auto writeView = [&](size_t i, const Uniforms& g, uint32_t mask) {
        const UInt4 config{mask, uint32_t(active.chunks), uint32_t(active.batches),
                           uint32_t(slot.instanceCapacity)};
        views[i] = {g, config, F4{globals.eye.x, globals.eye.z, probeCenter.x, probeCenter.z}};
    };
    *mapped<GlassUniforms>(slot.glass.get()) = glassUniforms(frame, p.r.materials.cabin);
    // Packed here on the calling thread: the auxiliary recorder never touches the simulation.
    std::optional<size_t> water;
    if (glassWet(frame))
        water = slot.water.update(*frame.glass).drops;
    writeView(mainView, globals, cityPass);
    writeView(shadowView, globals, active.shadow ? sunPass : 0);
    writeView(rearView, mirror(globals), active.rear ? rearPass : 0);
    if (active.cube)
        for (size_t face = 0; face < 6; ++face)
            writeView(firstFace + face, reflection(globals, probeCenter, int(face)), cubePass);

    // Written in place in this slot's shared buffer, which no frame in flight reads.
    *mapped<OpticsUniforms>(slot.optics.get()) = lens;
    *mapped<far::LightUniforms>(slot.farUniforms.get()) =
        far::uniformsFor(scene.farLights, frame.far, isRaining(frame.rain), bool(p.r.farGround));
    *mapped<far::GroundUniforms>(slot.farPlace.get()) = far::groundUniforms(city.center);
    const auto& mode = optics::bloomMode(frame.effects.bloom);
    const bool ghosts = lens.flare.z > 0;

    slot.startTimers(p.r.device.get(), stats.timestamps);
    stats.tableWrites = p.bind(slot, output);
    uint64_t postPasses = 0;
    p.auxiliary.record([&] { p.secondary(slot, active); },
                       [&] {
                           p.cull(slot, active);
                           postPasses = p.primary(slot, active, output, mode, ghosts, water);
                       });
    std::array<MTL4::CommandBuffer*, 3> commands{};
    for (size_t i = 0; i < commands.size(); ++i)
        commands[i] = slot.recording[i].buffer.get();
    slot.completion = submit(p.queue.get(), commands, output.drawable);
    p.pendingGuides = false;
    stats.workers = 2;
    stats.candidates = active.chunks + active.batches;
    stats.executions = active.count();
    stats.postPasses = postPasses;
    stats.glassPasses = water ? 1 : 0;
    stats.farLightSlots = active.farLights;
    stats.farGroundTiles = p.r.farGround ? uint64_t(p.r.farGround->source->tiles()) : 0;
    const bool skyline = p.r.farGround && p.r.farSkyline.count;
    stats.farSkylineTiles = skyline ? uint64_t(p.r.farSkyline.mesh->source->tiles.size()) : 0;
    stats.bindings = active.count() + 2 + postPasses + stats.glassPasses;
    stats.instanceBytes = (total - 1) * sizeof(Object);
}
void GpuDriven::finish(size_t index, FrameStats& stats) {
    auto& slot = impl->slots.at(index);
    stats.gpuMs = completed(slot.completion);
    slot.reportTimes(stats);
    const auto* result = mapped<DrawStats>(slot.stats.get());
    stats.visible = result[mainView].visible;
    for (size_t i = 0; i < viewCount; ++i) {
        stats.triangles += result[i].triangles;
        stats.indexedDraws += result[i].visible;
    }
}
} // namespace tokyo::gpu
