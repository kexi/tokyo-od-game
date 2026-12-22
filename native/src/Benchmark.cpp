#include "Cabin.hpp"
#include "FrameView.hpp"
#include "GroundRules.hpp"
#include "KerbsideRules.hpp"
#include "Optics.hpp"
#include "Overlay.hpp"
#include "Render.hpp"
#include "Schemas.hpp"
#include "Tiles.hpp"
#include <charconv>
#include <chrono>
#include <cmath>
#include <functional>
#include <future>

namespace tokyo {
namespace {
struct Options {
    int frames = 180, width = fullHD.width, height = fullHD.height, start = 0;
    fs::path tiles, output;
    string preset = "drive", modeName = "throughput";
    RenderMode mode = RenderMode::Auto;
    // 画質 during the run: 光のにじみ, フロントガラスの雨粒 (so the cabin preset can be measured with and
    // without the windshield's water on one build), 影, アンチエイリアス, 空の映り込み, 夜の窓, 雨の路面 and
    // 車と歩行者の数, the 高 preset's when omitted.
    GraphicsSettings graphics = defaultGraphics();
    int blur = rules::optics::defaultBlur;
    int farLights = far::rule::defaultMode;
};
int number(std::string_view text, int lower, int upper) {
    int result = 0;
    const auto end = text.data() + text.size();
    const auto [last, ec] = std::from_chars(text.data(), end, result);
    const bool valid = ec == std::errc() && last == end && result >= lower && result <= upper;
    if (!valid)
        throw std::invalid_argument("Invalid benchmark value: " + string(text));
    return result;
}
// The 画質 rows the command line sets, by flag.
constexpr std::pair<std::string_view, std::string_view> rowFlags[] = {
    {"--bloom", "bloom"},         {"--rain-glass", "rainGlass"},    {"--shadows", "shadows"},
    {"--antialias", "antialias"}, {"--reflections", "reflections"}, {"--windows", "windows"},
    {"--wet-roads", "wetRoads"},  {"--traffic", "traffic"}};
// One 画質 row from the command line; false for a value the row does not have.
bool setRow(GraphicsSettings& s, std::string_view key, std::string_view value) {
    const auto next = withItem(s, key, value);
    if (next.value(key) != value)
        return false;
    s = next;
    return true;
}
Options options(std::span<char*> args, int locations) {
    Options opt;
    while (!args.empty()) {
        if (args.size() < 2)
            throw std::invalid_argument("Missing value for " + string(args.front()));
        const string key = args[0], value = args[1];
        args = args.subspan(2);
        const auto* row = std::find_if(std::begin(rowFlags), std::end(rowFlags),
                                       [&](const auto& flag) { return flag.first == key; });
        const bool isRow = row != std::end(rowFlags);
        if (isRow) {
            if (!setRow(opt.graphics, row->second, value))
                throw std::invalid_argument("Unknown benchmark option " + key + " " + value);
            continue;
        }
        if (key == "--frames")
            opt.frames = number(value, 3, 1000000);
        else if (key == "--width")
            opt.width = number(value, 320, 4096);
        else if (key == "--height")
            opt.height = number(value, 240, 3072);
        else if (key == "--start")
            opt.start = number(value, 0, locations - 1);
        else if (key == "--renderer")
            opt.mode = renderMode(value);
        else if (key == "--mode" && (value == "latency" || value == "throughput" || value == "stages"))
            opt.modeName = value;
        else if (key == "--tiles")
            opt.tiles = value;
        else if (key == "--out")
            opt.output = value;
        else if (key == "--preset" && (value == "drive" || value == "parked" || value == "cabin"))
            opt.preset = value;
        else if (key == "--blur" && optics::blurIndex(value) >= 0)
            opt.blur = optics::blurIndex(value);
        else if (key == "--far-lights" && far::modeIndex(value) >= 0)
            opt.farLights = far::modeIndex(value);
        else
            throw std::invalid_argument("Unknown benchmark option " + key + " " + value);
    }
    return opt;
}
double rounded(double value) {
    return std::round(value * 1000) / 1000;
}
template <class T> Json histogram(const vector<FrameStats>& data, T field) {
    vector<double> list;
    list.reserve(data.size());
    double sum = 0;
    for (const auto& sample : data) {
        const double value = std::invoke(field, sample);
        list.push_back(value);
        sum += value;
    }
    std::sort(list.begin(), list.end());
    auto percentile = [&](double ratio) { return rounded(list[size_t((list.size() - 1) * ratio)]); };
    return {{"mean", rounded(sum / list.size())},
            {"p50", percentile(.5)},
            {"p95", percentile(.95)},
            {"p99", percentile(.99)},
            {"max", rounded(list.back())}};
}
} // namespace

int benchmark(const Catalog& catalog, std::span<char*> args) {
    using Clock = std::chrono::steady_clock;
    const auto opt = options(args, int(catalog.starts.size()));
    const Point center = catalog.starts.at(opt.start).p;
    Survey survey;
    std::shared_ptr<const far::FarGround> ground;
    std::shared_ptr<const far::FarSkyline> skyline;
    if (!opt.tiles.empty()) {
        Stream stream(catalog, opt.tiles, true);
        survey = stream.load(center);
        ground = stream.far(center);
        skyline = ground ? stream.skyline(center) : nullptr;
    }
    const City city(catalog, center, std::move(survey), 780, 1);
    Renderer renderer(catalog, opt.mode, antialiasOn(opt.graphics));
    const Scene scene(city, catalog, renderer.materials(), Scene::Usage::Render, ground, skyline);
    renderer.setScene(scene);
    Game game(catalog, city);
    // Through setGraphics rather than assigned: the game spawned its traffic when it was made, and a
    // --traffic other than 普通 spawns it again (on the default nothing changes and nothing is logged).
    // The renderer above was made with these rows, so a row other than the default is no restart.
    game.graphicsLoaded = opt.graphics;
    game.setGraphics(opt.graphics);
    game.action(Action::Start);
    const bool cabin = opt.preset == "cabin", moving = opt.preset != "parked";
    game.camera = cabin ? 1 : 0;
    game.prefs.moment = cabin ? 3 : 1;
    game.prefs.weather = cabin ? 2 : 0;
    game.driver.wipers = cabin ? Driver::wiperLow : 0;
    game.prefs.motionBlur = opt.blur;
    game.prefs.farLights = opt.farLights;
    // Precompute a traffic-aware trip once. Replaying it excludes routing and physics
    // from rendering time without driving the camera through stationary vehicles.
    if (moving) {
        game.guideTo(catalog.starts.at(opt.start == 0 ? 1 : 0));
        game.action(Action::Pilot);
    }
    for (int i = 0; i < 180; ++i)
        game.update(1.f / 60);
    Overlay ui;
    auto hud = renderer.hud(ui, game, opt.width, opt.height);
    vector<Frame> trip;
    const int duration = std::min(600, std::max(20, opt.frames));
    trip.reserve(duration);
    // How many of the trip's frames the blur actually draws: the autopilot keeps to town speeds, so a
    // --blur comparison that reads 0 here compared two sharp trips. Why not force a speed into the
    // frames: the speedometer needle reads it too, and the trip would stop being the drive it records.
    int blurFrames = 0;
    for (int i = 0; i < duration; ++i) {
        trip.push_back(game.frame());
        blurFrames += optics::blurFor(trip.back(), opt.width, opt.height).active ? 1 : 0;
        game.update(1.f / 60);
    }
    const bool timing = opt.modeName == "stages";
    const bool serial = opt.modeName != "throughput";
    if (timing && renderer.backend() != "metal4")
        throw std::invalid_argument("Stage timestamps need Metal 4");
    auto draw = [&](int frame, bool readback) {
        auto image =
            renderer.draw(scene, city, trip[frame % trip.size()], opt.width, opt.height, &hud, readback);
        if (serial)
            renderer.wait();
        return image;
    };
    for (int i = 0; i < 20; ++i)
        draw(i, false);
    renderer.startProfile(timing);
    const auto startTime = Clock::now();
    for (int i = 0; i < opt.frames; ++i)
        draw(i, false);
    const auto results = renderer.finishProfile();
    const double seconds = std::chrono::duration<double>(Clock::now() - startTime).count();
    if (results.size() != size_t(opt.frames))
        throw std::runtime_error("Missing GPU samples");
    const auto stats = Json{{"cpuMs", histogram(results, &FrameStats::cpuMs)},
                            {"gpuMs", histogram(results, &FrameStats::gpuMs)},
                            {"waitMs", histogram(results, &FrameStats::waitMs)},
                            {"directIndexedDraws", histogram(results, &FrameStats::draws)},
                            {"icbExecutions", histogram(results, &FrameStats::executions)},
                            {"bindings", histogram(results, &FrameStats::bindings)},
                            {"copiedBytes", histogram(results, &FrameStats::copiedBytes)},
                            {"candidates", histogram(results, &FrameStats::candidates)},
                            {"visible", histogram(results, &FrameStats::visible)},
                            {"triangles", histogram(results, &FrameStats::triangles)},
                            {"encoderThreads", histogram(results, &FrameStats::workers)},
                            {"indexedDraws", histogram(results, &FrameStats::indexedDraws)},
                            {"tableWrites", histogram(results, &FrameStats::tableWrites)},
                            {"instanceBytes", histogram(results, &FrameStats::instanceBytes)},
                            {"glassPasses", histogram(results, &FrameStats::glassPasses)},
                            {"farLightSlots", histogram(results, &FrameStats::farLightSlots)},
                            {"farGroundTiles", histogram(results, &FrameStats::farGroundTiles)},
                            {"farSkylineTiles", histogram(results, &FrameStats::farSkylineTiles)}};
    Json result = {{"traceId", Trace::id()},
                   {"build", Trace::build()},
                   {"preset", opt.preset},
                   {"bloom", opt.graphics.value("bloom")},
                   {"rainGlass", rainGlassOn(opt.graphics)},
                   {"shadows", opt.graphics.value("shadows")},
                   {"reflections", opt.graphics.value("reflections")},
                   {"windows", opt.graphics.value("windows")},
                   {"wetRoads", opt.graphics.value("wetRoads")},
                   {"traffic", opt.graphics.value("traffic")},
                   {"blur", optics::blurMode(opt.blur).name},
                   {"farLights", far::mode(opt.farLights).name},
                   {"backend", renderer.backend()},
                   {"device", renderer.deviceName()},
                   {"unifiedMemory", renderer.unifiedMemory()},
                   {"metalCpp", TOKYO_METAL_CPP_REVISION},
                   {"mode", opt.modeName},
                   {"frames", opt.frames},
                   {"width", opt.width},
                   {"height", opt.height},
                   {"msaa", renderer.sampleCount()},
                   {"online", city.survey.online()},
                   {"start", opt.start},
                   {"seconds", rounded(seconds)},
                   {"fps", rounded(opt.frames / seconds)},
                   {"metrics", stats},
                   {"displacementM", rounded(distance(trip.front().car.p, trip.back().car.p))},
                   {"blurFrames", blurFrames}};
    if (timing) {
        for (size_t i = 0; i < gpuPasses.size(); ++i)
            result["passIntervalsMs"][gpuPasses[i]] =
                histogram(results, [i](const FrameStats& f) { return f.passes[i]; });
    }
    const Schemas schemas(catalog.root / "schemas");
    const auto invalid = schemas.error("benchmark", result);
    if (!invalid.empty())
        throw std::runtime_error("Invalid benchmark report " + invalid);
    log("benchmark", {{"report", result}});
    if (!opt.output.empty()) {
        fs::create_directories(opt.output);
        for (int i : {0, opt.frames / 2, opt.frames - 1})
            writeImage(opt.output / (std::to_string(i) + ".png"), draw(i, true));
        std::ofstream report(opt.output / "benchmark.json");
        report << result.dump(2) << '\n';
        if (!report.flush())
            throw std::runtime_error("Cannot write benchmark result");
    }
    std::cout << result.dump() << '\n';
    return 0;
}

namespace {
struct PixelError {
    double mean, significant;
    unsigned peak;
};
PixelError compare(const Picture& reference, const Picture& actual) {
    const bool mismatch = !reference || reference.width != actual.width ||
                          reference.height != actual.height || reference.rgba.size() != actual.rgba.size();
    if (mismatch)
        throw std::runtime_error("Invalid image dimensions in renderer comparison");
    uint64_t sum = 0, changed = 0;
    unsigned peak = 0;
    for (size_t i = 0; i < reference.rgba.size(); i += 4) {
        unsigned difference = 0;
        for (size_t channel = 0; channel < 3; ++channel) {
            const unsigned delta = std::abs(int(reference.rgba[i + channel]) - int(actual.rgba[i + channel]));
            difference = std::max(difference, delta);
            sum += delta;
        }
        peak = std::max(peak, difference);
        if (difference > 8)
            ++changed;
        const bool opaque = reference.rgba[i + 3] == 255 && actual.rgba[i + 3] == 255;
        if (!opaque)
            throw std::runtime_error("Unresolved output pixel");
    }
    const double pixels = double(actual.width) * actual.height;
    return {sum / (3 * pixels), double(changed) / pixels, peak};
}
} // namespace

int compareRenderers(const Catalog& catalog, std::span<char*> args) {
    const auto opt = options(args, int(catalog.starts.size()));
    const Point center = catalog.starts.at(opt.start).p;
    Survey survey;
    // The horizon's cases stand on the made-up ring where no saved one is given, so they run offline too.
    std::shared_ptr<const far::FarGround> ground;
    std::shared_ptr<const far::FarSkyline> skyline;
    if (!opt.tiles.empty()) {
        Stream stream(catalog, opt.tiles, true);
        survey = stream.load(center);
        ground = stream.far(center);
        skyline = ground ? stream.skyline(center) : nullptr;
    }
    // The made-up towers stand on the made-up ring's hills: with a saved ring only a saved skyline.
    if (!ground) {
        ground = far::patternGround(center);
        skyline = far::patternSkyline(center);
    }
    const City city(catalog, center, std::move(survey), 780, 1);
    // --antialias off, --shadows off, --reflections off and --windows flat compare the two paths as the 低
    // preset draws them.
    const bool antialias = antialiasOn(opt.graphics);
    Renderer direct(catalog, RenderMode::Direct, antialias), metal(catalog, RenderMode::Metal4, antialias);
    Scene scene(city, catalog, metal.materials());
    Game game(catalog, city);
    // As the benchmark: --traffic spawns the town's traffic again, and the renderers have these rows.
    game.graphicsLoaded = opt.graphics;
    game.setGraphics(opt.graphics);
    game.action(Action::Start);
    game.guideTo(catalog.starts.at(opt.start == 0 ? 1 : 0));
    game.action(Action::Pilot);
    Overlay ui;
    direct.setScene(scene);
    metal.setScene(scene);
    if (!opt.output.empty())
        fs::create_directories(opt.output);
    bool failed = false;
    struct Shot {
        string name;
        int camera, hour, weather;
        bool hud;
        string bloom = "high";
    };
    // The night chase at 1001 × 607 and the rainy dusk view of a street map also cover the 画質
    // modes that start the chain at a quarter and that skip it. "speed" is the night cabin at
    // 30 m/s turning at 0.6 rad/s with the strong blur: both paths smear the street alike and keep
    // the instruments sharp. "flare" is the morning sun at the upper left of a view 150 m above the
    // car, looking past the sun: both paths measure the same share of the disc (sunSeen) and draw the
    // same ghosts, its five frames settling at 60 Hz from none (the flare off) as lensFlare.ts settles
    // them, so both paths blend the reading across frames alike. The added views go last, so the
    // sizes and the scene swap (by index) stay where they were; "high-tide" follows "flare". "farlights"
    // looks north from 150 m above the car at night, over the city to the far traffic's lights. The
    // "horizon" cases are the same view south-east over the ground to the horizon, by day, at night and in
    // the rain, in a scene of its own: the thin haze and the ground's mesh, photos, sea and glow. The
    // "skyline" cases look north-west over the far skyline's towers in that scene, by day and at night.
    // The "ground" cases look south-east from 150 m over the city's own scene with the aerial photo's
    // pattern on its ground (each renderer its own textures): every slot's chunk is sampled across its
    // edges. "ground-swap" swaps the eye's chunk for a coarser one between frames still in flight.
    // "ground-cabin" is the driver's seat with the pattern on: the mirrors' and reflections' surroundings.
    const Shot cases[] = {{"day", 0, 1, 0, true},
                          {"night", 0, 3, 0, false, "low"},
                          {"cabin", 1, 3, 2, true},
                          {"cabin-day", 1, 1, 0, false},
                          {"overhead", 3, 1, 0, true},
                          {"bonnet", 2, 2, 1, false},
                          {"far", 4, 0, 1, true},
                          {"back", 0, 3, 2, true},
                          {"restore", 0, 1, 0, true},
                          {"sidewalk", 0, 2, 2, false, "off"},
                          {"bare-trees", 4, 1, 0, false},
                          {"speed", 1, 3, 0, false},
                          {"flare", 0, 0, 0, false},
                          {"high-tide", 3, 2, 0, false},
                          {"farlights", 0, 3, 0, false},
                          {"horizon-day", 0, 1, 0, false},
                          {"horizon-night", 0, 3, 0, false},
                          {"horizon-rain", 0, 1, 2, false},
                          {"skyline-day", 0, 1, 0, false},
                          {"skyline-night", 0, 3, 0, false},
                          {"ground", 0, 1, 0, false},
                          {"ground-swap", 0, 1, 0, false},
                          {"ground-cabin", 1, 1, 0, false}};
    std::optional<Scene> wide;
    // The ground cases' photos: a layer for each renderer, whose textures are its own.
    ground::Layer directGround, metalGround;
    bool plainAgain = false;
    size_t index = 0;
    for (const auto& shot : cases) {
        const TraceSpan scope("compare");
        game.camera = shot.camera;
        game.prefs.moment = shot.hour;
        game.prefs.weather = shot.weather;
        if (!setRow(game.prefs.graphics, "bloom", shot.bloom))
            throw std::runtime_error("Unknown bloom mode " + shot.bloom);
        game.driver.wipers = shot.weather > 0 ? Driver::wiperLow : 0;
        game.keys.reverseView = shot.name == "back";
        for (int i = 0; i < 35; ++i)
            game.update(1.f / 60);
        auto frame = game.frame();
        // Late January: the street trees' fallen leaf cards and their shadows fold in both renderers.
        if (shot.name == "bare-trees")
            frame.day = season::dayOfYear(1, 25);
        // A spring high tide at dusk: both renderers lift the tidal water and its shadow depth by the
        // same uniform (offline the start has no water, so this needs --tiles to see a surface move).
        const int width = index % 3 == 1 ? 1001 : opt.width, height = index % 3 == 1 ? 607 : opt.height;
        if (shot.name == "high-tide") {
            frame.tide = .9f;
            // Look down on the nearest water when the tiles have some: the overhead view of the
            // start alone would leave the surface out of frame.
            if (const auto water = city.water.nearby(center, 400)) {
                const float y = city.water.levels[size_t(water->basin)];
                const auto toward = water->distance > 1 ? unit(water->at - center) : Point{0, 1};
                frameView(frame, city, width, height,
                          {{"view",
                            {{"eye", geodetic(xyz(water->at - toward * 14.f, y + 9))},
                             {"lookAt", geodetic(xyz(water->at + toward * 6.f, y))},
                             {"fov", 60}}}});
            }
        }
        const bool fast = shot.name == "speed";
        if (fast) {
            frame.speed = 30;
            frame.yawRate = .6f;
            frame.blurOn = true;
            frame.effects.motionBlur = optics::blurIndex("strong");
        }
        const bool sunward = shot.name == "flare";
        if (sunward) {
            const F3 eye = xyz(frame.car.p, city.surfaceHeight(frame.car.p) + 150);
            constexpr float fov = 50;
            const auto look = optics::facingSunAt(daylightAt(frame.hour).sun, {.3f, .3f}, fov,
                                                  float(width) / float(height));
            frameView(frame, city, width, height,
                      {{"view",
                        {{"eye", geodetic(eye)}, {"lookAt", geodetic(eye + look * 1000.f)}, {"fov", fov}}}});
        }
        const bool towards = shot.name.starts_with("skyline");
        const bool overGround = shot.name.starts_with("horizon") || towards;
        if (overGround && !wide) {
            wide.emplace(city, catalog, metal.materials(), Scene::Usage::Render, ground, skyline);
            direct.setScene(*wide);
            metal.setScene(*wide);
        }
        const bool photographed = shot.name.starts_with("ground");
        // Back on the city's own scene after the horizon's.
        if (photographed && wide && !plainAgain) {
            direct.setScene(scene);
            metal.setScene(scene);
            plainAgain = true;
        }
        const bool aerial = photographed && shot.name != "ground-cabin";
        if (aerial) {
            // 150 m up as the horizon's: from higher the direct path's chunk test (its eye's ground
            // distance and heading) leaves out chunks under the view's edges that Metal 4's frustum keeps.
            const F3 eye = xyz(frame.car.p, city.surfaceHeight(frame.car.p) + 150);
            const Point toward = frame.car.p + Point{1200, 1200};
            frameView(frame, city, width, height,
                      {{"view",
                        {{"eye", geodetic(eye)},
                         {"lookAt", geodetic(xyz(toward, city.surfaceHeight(toward)))},
                         {"fov", 60}}}});
        }
        if (photographed) {
            const Point from{frame.camera.eye.x, frame.camera.eye.z};
            const int sharpest = rules::ground::maxZoom[ground::drawnView];
            for (auto [renderer, layer] :
                 {std::pair{&direct, &directGround}, std::pair{&metal, &metalGround}}) {
                const auto shown =
                    settleGround(*renderer, *layer, nullptr, from, ground::Style::Pattern, sharpest, 0);
                if (shown.chunks != ground::slots)
                    throw std::runtime_error("The ground case's pattern left a chunk out");
            }
        }
        const bool swapping = shot.name == "ground-swap";
        const Scene& drawn = overGround ? *wide : scene;
        const bool overFar = shot.name == "farlights" || overGround;
        if (overFar) {
            const F3 eye = xyz(frame.car.p, city.surfaceHeight(frame.car.p) + 150);
            // North, away from the bay: the most of the lit roads. South-east for the ground, where land
            // and sea meet.
            // North-west for the skyline, where patternSkyline puts its towers.
            const Point aim = towards      ? Point{-1400, -1400}
                              : overGround ? Point{1400, 1400}
                                           : Point{0, -2000};
            const Point north = frame.car.p + aim;
            frameView(frame, city, width, height,
                      {{"view",
                        {{"eye", geodetic(eye)},
                         {"lookAt", geodetic(xyz(north, city.surfaceHeight(north)))},
                         {"fov", 50}}}});
        }
        if (shot.name == "sidewalk") {
            // Keep the vehicle where it was. The probe must follow the camera
            // when inspecting a board far beyond the driver's reflection range.
            const auto target = center + Point{285, 65};
            const auto y = city.surfaceHeight(target);
            F3 eye = xyz(target, y + 4.5f), at = xyz(center, y + 2.5f);
            float best = 1e6f;
            for (const auto& item : city.furniture) {
                if (item.part != &kerbside::mapBoard)
                    continue;
                const auto d = distance(center, item.p);
                const auto score = std::abs(d - 325);
                if (d > 435 || score >= best)
                    continue;
                best = score;
                eye = xyz(item.p + item.front * 2.f, item.y + 1.54f);
                at = xyz(item.p, item.y + 1.37f);
            }
            frameView(frame, city, width, height,
                      {{"view", {{"eye", geodetic(eye)}, {"lookAt", geodetic(at)}, {"fov", 51}}}});
        }
        // Alternate odd HUD strides and readback with in-flight images. Force
        // a scene swap as well, to cover caches that could outlive a scene.
        if (index == 4) {
            auto next = std::async(std::launch::async, [&] { return metal.prepareScene(scene); });
            auto fallback = direct.prepareScene(scene);
            metal.draw(scene, city, frame, width, height);
            metal.setScene(scene, next.get());
            direct.setScene(scene, std::move(fallback));
        }
        // The sunward case's frames settle from 0: first a frame without the flare, written raw.
        const float settle = optics::flareSettle(1.f / 60);
        if (sunward)
            frame.flareSettle = settle;
        auto render = [&](Renderer& renderer) {
            if (sunward) {
                auto unlit = frame;
                unlit.effects.lensFlare = optics::flareIndex("off");
                unlit.flareSettle = 1;
                renderer.draw(drawn, city, unlit, width, height);
            }
            for (int i = 0; i < 4; ++i) {
                auto pending = renderer.hud(ui, game, width, height);
                renderer.draw(drawn, city, frame, width, height, &pending);
                if (!swapping || i != 1)
                    continue;
                // The eye's chunk at z16 in place of z18, while the frames just drawn may still read the old.
                auto& layer = &renderer == &direct ? directGround : metalGround;
                auto swapped = layer.snapshot();
                const auto middle = layer.window().centre();
                swapped.handles[size_t(layer.window().slot(middle))] = renderer.prepareGround(
                    ground::loadPattern({middle, rules::ground::terrainZoom + 1, ground::Style::Pattern})
                        .levels);
                ++swapped.revision;
                renderer.setGround(swapped);
            }
            Hud overlay;
            if (shot.hud)
                overlay = renderer.hud(ui, game, width, height);
            return renderer.draw(drawn, city, frame, width, height, shot.hud ? &overlay : nullptr, true);
        };
        const auto reference = render(direct);
        const auto image = render(metal);
        const auto error = compare(reference, image);
        const auto& cpu = direct.captureStats();
        const auto& gpu = metal.captureStats();
        const auto flare = optics::flareFor(frame, width, height);
        const auto expectedPasses =
            uint64_t(optics::postPasses(optics::bloomMode(frame.effects.bloom), flare.ghosts > 0));
        const auto farSlots = uint64_t(far::drawnSlots(drawn.farLights, frame.far));
        const bool lampsUp = frame.far.lit > 0;
        const bool farLights = gpu.farLightSlots == farSlots && cpu.farLightSlots == farSlots &&
                               (!overFar || !lampsUp || farSlots > 0);
        const auto groundTiles = overGround ? uint64_t(ground->tiles()) : 0;
        const bool farGround = gpu.farGroundTiles == groundTiles && cpu.farGroundTiles == groundTiles;
        const bool towersShown = overGround && skyline && !wide->farSkylineShown.empty();
        const auto skylineTiles = towersShown ? uint64_t(skyline->tiles.size()) : 0;
        const bool farSkyline = gpu.farSkylineTiles == skylineTiles && cpu.farSkylineTiles == skylineTiles &&
                                (!towards || !skyline || skylineTiles > 0);
        const bool pipeline =
            farLights && farGround && farSkyline && cpu.draws > 0 && gpu.draws == 0 && gpu.workers >= 2 &&
            gpu.copiedBytes == 0 && gpu.executions > 0 && gpu.executions <= 9 && gpu.visible > 0 &&
            gpu.visible <= gpu.candidates && gpu.indexedDraws >= gpu.visible && gpu.bindings < cpu.bindings &&
            gpu.triangles > 0 && gpu.postPasses == cpu.postPasses && gpu.postPasses == expectedPasses &&
            gpu.glassPasses == cpu.glassPasses && gpu.glassPasses == uint64_t(glassWet(frame));
        // Lost traffic in a side mirror affects only a small part of a 1080p
        // frame. Keep the 8-level channel tolerance for subpixel edges.
        const bool visibleChange = error.mean > .2 || error.significant > .0001;
        const auto blur = optics::blurFor(frame, width, height);
        // The case that sets the speed must blur, or it would compare two sharp pictures.
        const bool blurred = !fast || (blur.active && blur.radial > .05f);
        // Both paths measure the sun alike, and the case that aims at it does see it.
        const auto seen = [](const Renderer& renderer) {
            return renderer.captureReport()["optics"]["flare"]["sunSeen"].get<double>();
        };
        const double directSeen = seen(direct), metalSeen = seen(metal);
        // Five frames of the sun seen whole from none: 1 − (1 − settle)⁵ of it (0.69 at 60 Hz).
        const double settled = 1 - std::pow(1. - settle, 5.);
        const bool settledAlike =
            !sunward || (directSeen >= .9 * settled - .02 && directSeen <= settled + .02);
        const bool sunAgrees = std::abs(directSeen - metalSeen) <= .02 && settledAlike;
        Json entry = {{"view", shot.name},
                      {"bloom", shot.bloom},
                      {"blur", optics::describe(blur)},
                      {"flare", optics::describe(flare)},
                      {"sunSeen", {directSeen, metalSeen}},
                      {"width", width},
                      {"height", height},
                      {"meanRgbError", error.mean},
                      {"maxRgbError", error.peak},
                      {"changedFraction", error.significant},
                      {"icbExecutions", gpu.executions},
                      {"indexedDraws", gpu.indexedDraws},
                      {"directIndexedDraws", cpu.draws},
                      {"farLightSlots", gpu.farLightSlots},
                      {"directFarLightSlots", cpu.farLightSlots},
                      {"farGroundTiles", gpu.farGroundTiles},
                      {"directFarGroundTiles", cpu.farGroundTiles},
                      {"farSkylineTiles", gpu.farSkylineTiles},
                      {"directFarSkylineTiles", cpu.farSkylineTiles}};
        log("renderer_comparison", entry);
        entry["traceId"] = Trace::id();
        entry["ok"] = pipeline && !visibleChange && blurred && sunAgrees;
        entry["direct"] = direct.captureReport();
        entry["metal4"] = metal.captureReport();
        std::cout << entry.dump() << '\n';
        failed |= !pipeline || visibleChange || !blurred || !sunAgrees;
        if (!opt.output.empty()) {
            writeImage(opt.output / (shot.name + "-direct.png"), reference);
            writeImage(opt.output / (shot.name + "-metal4.png"), image);
        }
        ++index;
    }
    if (failed)
        throw std::runtime_error("Renderer comparison failed, see renderer_comparison events");
    return 0;
}

} // namespace tokyo
