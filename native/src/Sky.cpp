#include "Sky.hpp"
#include "Data.hpp"
#include "Runtime.hpp"
#include <chrono>
#include <future>

namespace tokyo::sky {
namespace {
using Clock = std::chrono::steady_clock;
using cocoa::Obj;
using cocoa::Owned;
using cocoa::send;
using cocoa::type;
constexpr long float32 = 0x10000 | 32;
constexpr long cpuAndNeuralEngine = 3;
constexpr long dataBytes = sizeof(float) * pixels;
struct Plan {
    unsigned long total = 0, neural = 0;
};
void ensure(Obj value, Obj error, const char* step) {
    if (value)
        return;
    const char* text = error ? send<const char*>(send(error, "localizedDescription"), "UTF8String") : nullptr;
    throw std::runtime_error(string(step) + (text ? " " + string(text) : ""));
}
Plan devices(Obj url, Obj config) {
    if (!type("MLComputePlan"))
        return {};
    auto answer = std::make_shared<std::promise<Plan>>();
    auto result = answer->get_future();
    auto callback = ^(Obj plan, Obj) {
      const auto layers = send(send(send(plan, "modelStructure"), "neuralNetwork"), "layers");
      Plan counts{send<unsigned long>(layers, "count"), 0};
      for (unsigned long i = 0; i < counts.total; i++) {
          auto layer = send(layers, "objectAtIndex:", i);
          auto usage = send(plan, "computeDeviceUsageForNeuralNetworkLayer:", layer);
          auto preferred = send(usage, "preferredComputeDevice");
          if (send<BOOL>(preferred, "isKindOfClass:", type("MLNeuralEngineComputeDevice")))
              ++counts.neural;
      }
      answer->set_value(counts);
    };
    send<void>(type("MLComputePlan"), "loadContentsOfURL:configuration:completionHandler:", url, config,
               callback);
    if (result.wait_for(std::chrono::seconds(30)) == std::future_status::timeout)
        return {};
    return result.get();
}
long stride(Obj strides, unsigned long i) {
    return send<long>(send(strides, "objectAtIndex:", i), "integerValue");
}
bool valid(Obj strides, long size) {
    return size >= dataBytes && send<unsigned long>(strides, "count") == 4 && stride(strides, 2) == side &&
           stride(strides, 3) == 1;
}
class Model {
    Owned model;

  public:
    Plan plan;
    explicit Model(const fs::path& root, bool inspect = false) {
        const auto path = root / "Sky.mlmodelc";
        if (!fs::is_directory(path))
            throw std::runtime_error("Sky.mlmodelc unavailable");
        const auto url = send(type("NSURL"), "fileURLWithPath:", cocoa::string(path.string()));
        Owned config(send(type("MLModelConfiguration"), "new"));
        send<void>(config, "setComputeUnits:", cpuAndNeuralEngine);
        Obj error = nullptr;
        const auto loaded =
            send(type("MLModel"), "modelWithContentsOfURL:configuration:error:", url, Obj(config), &error);
        ensure(loaded, error, "Core ML load");
        model.replace(send(loaded, "retain"));
        if (inspect) {
            plan = devices(url, config);
            log("compute_plan", {{"layers", plan.total}, {"neuralLayers", plan.neural}});
        }
    }
    // Pointers into a Core ML array only live for its access block. Filling
    // and packing there avoids two full-size staging images on every reload.
    void run(const auto& fill, const auto& consume) const {
        const auto pool = autoreleasePool();
        Obj error = nullptr;
        const auto one = send(type("NSNumber"), "numberWithInt:", 1);
        const auto width = send(type("NSNumber"), "numberWithInt:", side);
        Obj dims[] = {one, one, width, width};
        const auto shape = send(type("NSArray"), "arrayWithObjects:count:", dims, 4ul);
        Owned input(send(send(type("MLMultiArray"), "alloc"), "initWithShape:dataType:error:", shape, float32,
                         &error));
        ensure(input, error, "MLMultiArray input");
        __block bool ready = false;
        send<void>(input, "getMutableBytesWithHandler:", ^(void* bytes, long size, Obj strides) {
          if (valid(strides, size)) {
              fill(std::span<float>(static_cast<float*>(bytes), pixels));
              ready = true;
          }
        });
        if (!ready)
            throw std::runtime_error("Unsupported Core ML input strides");
        const auto dict =
            send(type("NSDictionary"), "dictionaryWithObject:forKey:", Obj(input), cocoa::string("heights"));
        Owned features(send(send(type("MLDictionaryFeatureProvider"), "alloc"),
                            "initWithDictionary:error:", dict, &error));
        ensure(features, error, "Model inputs");
        const auto result = send(model, "predictionFromFeatures:error:", Obj(features), &error);
        ensure(result, error, "Core ML prediction");
        const auto output =
            send(send(result, "featureValueForName:", cocoa::string("coverage")), "multiArrayValue");
        if (send<long>(output, "dataType") != float32 || send<long>(output, "count") != pixels)
            throw std::runtime_error("Core ML output dimensions");
        ready = false;
        send<void>(output, "getBytesWithHandler:", ^(const void* bytes, long size) {
          if (valid(send(output, "strides"), size)) {
              consume(std::span<const float>(static_cast<const float*>(bytes), pixels));
              ready = true;
          }
        });
        if (!ready)
            throw std::runtime_error("Unsupported Core ML output strides");
    }
    Field predict(const Field& map) const {
        Field out(pixels);
        run([&](std::span<float> input) { std::copy(map.begin(), map.end(), input.begin()); },
            [&](std::span<const float> output) { std::copy(output.begin(), output.end(), out.begin()); });
        return out;
    }
};
// Rasterize actual footprint edges. A bounding box would cast a shadow across courtyards and streets.
void rasterize(const City& city, const Catalog& catalog, Point center, std::span<float> result) {
    const auto pixel = [&](Point p) {
        return (p - center) / cell + Point{side * .5f - .5f, side * .5f - .5f};
    };
    auto plot = [&](const Box& box, float height, auto inside) {
        const auto lo = pixel(box.lo), hi = pixel(box.hi);
        for (int z = std::max(0, int(std::ceil(lo.z))); z <= std::min(side - 1, int(std::floor(hi.z))); ++z)
            for (int x = std::max(0, int(std::ceil(lo.x))); x <= std::min(side - 1, int(std::floor(hi.x)));
                 ++x) {
                const Point p = center + Point{x - side * .5f + .5f, z - side * .5f + .5f} * cell;
                if (inside(p))
                    result[z * side + x] = std::max(result[z * side + x], saturate(height / maxHeight));
            }
    };
    for (const auto& b : city.buildings) {
        if (b.canopy || b.walls.empty())
            continue;
        plot(b.box, b.top - b.bottom, [&](Point p) {
            bool hit = false;
            for (const auto& [a, end] : b.walls) {
                if ((a.z > p.z) == (end.z > p.z))
                    continue;
                if (p.x < a.x + (p.z - a.z) * (end.x - a.x) / (end.z - a.z))
                    hit = !hit;
            }
            return hit;
        });
    }
    for (const auto& l : catalog.landmarks)
        if (l.footprint.size() >= 3)
            plot(bounds(l.footprint), l.height, [&](Point p) { return inside(p, l.footprint); });
}
void pack(std::span<const float> output, Bytes& texture) {
    for (int i = 0; i < pixels; ++i)
        texture[i] = uint8_t(std::round(saturate(output[i]) * 255));
}
void infer(const Model& model, const City& city, const Catalog& catalog, Point center, Bytes& texture) {
    model.run(
        [&](std::span<float> input) {
            std::fill(input.begin(), input.end(), 0.f);
            rasterize(city, catalog, center, input);
        },
        [&](std::span<const float> output) { pack(output, texture); });
}
} // namespace
Field heights(const City& city, const Catalog& catalog, Point center) {
    Field result(pixels);
    rasterize(city, catalog, center, result);
    return result;
}
Field reference(const Field& map) {
    const auto directions = taps();
    Field result(pixels);
    for (const auto t : directions) {
        for (int z = std::max(0, -t.z); z < side - std::max(0, t.z); ++z) {
            const int start = z * side + std::max(0, -t.x);
            const int end = (z + 1) * side - std::max(0, t.x);
            for (int i = start; i < end; ++i)
                result[i] += saturate((map[i + t.z * side + t.x] - map[i]) * t.scale) / directions.size();
        }
    }
    return result;
}
Bytes coverage(const City& city, const Catalog& catalog, Point center) {
    const auto began = Clock::now();
    Bytes texture(pixels);
    string backend = "cpu";
    try {
        static const Model model(catalog.root);
        infer(model, city, catalog, center, texture);
        backend = "coreml-cpu-and-neural-engine";
    } catch (const std::exception& e) {
        log("cpu_fallback", {{"reason", e.what()}});
        pack(reference(heights(city, catalog, center)), texture);
    }
    const auto elapsed = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count();
    log("occlusion", {{"backend", backend}, {"durationUs", elapsed}});
    return texture;
}
int test(const Catalog& catalog) {
    const City city(catalog, {});
    const auto input = heights(city, catalog, {});
    const Model model(catalog.root, true);
    auto actual = model.predict(input), expected = reference(input);
    Bytes direct(pixels), staged(pixels);
    infer(model, city, catalog, {}, direct);
    pack(actual, staged);
    const bool identical = direct == staged;
    if (!identical)
        throw std::runtime_error("Core ML direct packing changed sky coverage");
    float maxError = 0, peak = 0;
    for (int i = 0; i < pixels; ++i) {
        if (!std::isfinite(actual[i]))
            throw std::runtime_error("Invalid coverage");
        maxError = std::max(maxError, std::abs(actual[i] - expected[i]));
        peak = std::max(peak, expected[i]);
    }
    auto measure = [](auto run) {
        std::array<double, 11> times{};
        for (size_t i = 0; i < times.size(); ++i) {
            const auto start = Clock::now();
            const auto map = run();
            if (map.size() != pixels)
                throw std::runtime_error("Coverage dimensions");
            times[i] = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        }
        std::sort(times.begin(), times.end());
        return times[times.size() / 2];
    };
    const double cpu = measure([&] { return reference(input); });
    const double ml = measure([&] { return model.predict(input); });
    log("occlusion_tested", {{"maxError", maxError}, {"cpuMs", cpu}, {"modelMs", ml}});
    if (maxError > .004f || peak < .1f)
        throw std::runtime_error("Sky coverage mismatch");
    std::cout << Json{{"layers", model.plan.total},
                      {"neuralLayers", model.plan.neural},
                      {"maxError", maxError},
                      {"peak", peak},
                      {"cpuMs", cpu},
                      {"modelMs", ml},
                      {"runs", 11}}
                     .dump()
              << '\n';
    return 0;
}
} // namespace tokyo::sky
