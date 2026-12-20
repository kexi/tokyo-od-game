#include "Apple.hpp"
#include "Automation.hpp"
#include "Game.hpp"
#include "Optics.hpp"
#include "Overlay.hpp"
#include "Platform.hpp"
#include "Render.hpp"
#include "Sky.hpp"
#include "Tiles.hpp"
#include <cstdlib>
#include <mach-o/dyld.h>

using namespace tokyo;
namespace {
fs::path resourceFolder() {
    uint32_t size = 0;
    _NSGetExecutablePath(nullptr, &size);
    vector<char> path(size);
    if (_NSGetExecutablePath(path.data(), &size))
        throw std::runtime_error("App path");
    return fs::canonical(path.data()).parent_path().parent_path() / "Resources";
}
int verify(const Catalog& catalog) {
    Renderer renderer(catalog);
    City city(catalog, {});
    Scene scene(city, catalog, renderer.materials());
    renderer.setScene(scene);
    Game game(catalog, city);
    Overlay ui;
    game.action(Action::Start);
    const auto hud = renderer.hud(ui, game, 960, 600);
    const int high = optics::bloomIndex("high"), off = optics::bloomIndex("off");
    if (high < 0 || off < 0)
        throw std::runtime_error("The bloom row lost its high or off option");
    auto picture = [&](int hour, bool sky, int bloom, const Hud* overlay) {
        auto frame = game.frame();
        frame.hour = hour;
        frame.effects.bloom = bloom;
        if (sky)
            frame.camera = {F3{0, 820, 0}, F3{0, 864, 9}, 60};
        return renderer.draw(scene, city, frame, 960, 600, overlay, true);
    };
    auto capture = [&](int hour, bool sky) {
        auto image = picture(hour, sky, game.prefs.bloom, &hud);
        if (!image)
            throw std::runtime_error("Empty Metal frame");
        int64_t sum = 0;
        unsigned high = 0, low = 255;
        for (size_t i = 0; i < image.rgba.size(); i += 4) {
            const unsigned value = image.rgba[i + 1];
            high = std::max(high, value);
            low = std::min(low, value);
            sum += value;
            if (image.rgba[i + 3] != 255)
                throw std::runtime_error("Unresolved Metal pixels");
        }
        if (high - low < 100)
            throw std::runtime_error("Monochrome frame");
        return double(sum) / (image.width * image.height);
    };
    const auto noon = capture(13, false), night = capture(23, false);
    const auto skyNoon = capture(13, true), skyNight = capture(23, true);
    log("frame_metrics", {{"noon", noon}, {"night", night}, {"skyNoon", skyNoon}, {"skyNight", skyNight}});
    if (noon - night < 4 || skyNoon - skyNight < 65)
        throw std::runtime_error("Day/night contrast missing");
    // The bloom only brightens, and only where light is far above the sky: something at night, next
    // to nothing by day with the sun out of the picture. Without the HUD, which would hide the change.
    auto gain = [&](int hour) {
        const auto lit = picture(hour, false, high, nullptr), plain = picture(hour, false, off, nullptr);
        return measure(lit, {0, 0, 1, 1}, 0).meanLuma - measure(plain, {0, 0, 1, 1}, 0).meanLuma;
    };
    const double nightGain = gain(23), dayGain = gain(13);
    log("optics_verified", {{"nightGain", nightGain}, {"dayGain", dayGain}, {"backend", renderer.backend()}});
    const bool brightens = nightGain > 0 && nightGain < .05;
    const bool quietByDay = std::abs(dayGain) <= 1. / 255;
    if (!brightens || !quietByDay)
        throw std::runtime_error("Bloom out of range at night or by day");
    renderer.wait();
    log("metal_verified", {{"noon", noon},
                           {"night", night},
                           {"msaa", renderer.sampleCount()},
                           {"device", renderer.deviceName()}});
    return 0;
}
int preview(const Catalog& catalog, const fs::path& folder, bool online) {
    Renderer renderer(catalog);
    Survey data;
    if (online) {
        Stream stream(catalog, folder / "tiles");
        data = stream.load({});
        if (!data.online())
            throw std::runtime_error("No tiles");
    }
    City city(catalog, {}, std::move(data));
    Game game(catalog, city);
    game.action(Action::Start);
    for (int i = 0; i < 210; i++)
        game.update(1.f / 60);
    log("traffic_tested", {{"cars", game.traffic.cars.size()}, {"pedestrians", game.traffic.people.size()}});
    Scene scene(city, catalog, renderer.materials());
    renderer.setScene(scene);
    Overlay overlay;
    for (const string look :
         {"day", "night", "rain", "seat", "aerial", "title", "map", "nav", "settings", "help"}) {
        game.prefs.moment = look == "night" ? 3 : look == "rain" ? 2 : 1;
        game.prefs.weather = look == "rain" ? 2 : 0;
        game.setScreen(look == "title"      ? Screen::Title
                       : look == "map"      ? Screen::Map
                       : look == "help"     ? Screen::Help
                       : look == "settings" ? Screen::Settings
                                            : Screen::Road);
        if (look == "map")
            game.setQuery("銀座");
        if (look == "nav") {
            game.guideTo(catalog.starts[1]);
            game.noticeTime = 0;
        }
        game.camera = look == "seat" ? 1 : look == "aerial" ? 3 : 0;
        auto frame = game.frame();
        const auto hud = renderer.hud(overlay, game, fullHD.width, fullHD.height);
        const auto image = renderer.draw(scene, city, frame, fullHD.width, fullHD.height, &hud, true);
        if (!image)
            throw std::runtime_error("GPU readback");
        writeImage(folder / (look + ".png"), image);
        log("captured", {{"path", (folder / (look + ".png")).string()},
                         {"width", image.width},
                         {"height", image.height},
                         {"gameTime", game.seconds}});
    }
    return 0;
}
} // namespace
int run(int argc, char** argv) {
    const fs::path resources = resourceFolder();
    const string option = argc > 1 ? argv[1] : "";
    if (option == "--api" || option == "--cli" || option == "--script" || option == "--serve" ||
        option == "--replay" || option == "--help" || option == "-h")
        return runCommands(resources, {argv + 1, size_t(argc - 1)});
    if (option == "--check-schema") {
        Schemas schemas(resources / "schemas");
        if (argc == 4)
            return schemas.checkFile(argv[2], argv[3]);
        if (argc != 2)
            throw std::runtime_error("Usage: --check-schema [request|response|log|benchmark FILE]");
        schemas.test();
        return 0;
    }
    const bool interactive = option.empty() || option == "--offline" || option.starts_with("-psn_");
    const auto* home = std::getenv("HOME");
    fs::path logs = ".qa/logs";
    if (interactive)
        logs = home ? fs::path(home) / "Library/Logs/dev.kexi.tokyo-open-drive" : fs::path{};
    Trace::begin(logs, resources,
                 interactive                ? "desktop"
                 : option.starts_with("--") ? option.substr(2)
                                            : "invalid");
    Catalog catalog(resources);
    if (option == "--compare-renderers")
        return compareRenderers(catalog, {argv + 2, size_t(argc - 2)});
    if (option == "--benchmark")
        return benchmark(catalog, {argv + 2, size_t(argc - 2)});
    if (option == "--check-ane")
        return sky::test(catalog);
    if (option == "--check")
        return verify(catalog);
    if (argc == 3 && (option == "--preview" || option == "--preview-offline"))
        return preview(catalog, argv[2], option == "--preview");
    if (!interactive && option != "--smoke")
        throw std::invalid_argument("Unknown or incomplete command " + option);
    return desktop(catalog, option == "--smoke", option == "--offline");
}
int main(int argc, char** argv) {
    const auto pool = autoreleasePool();
    int status = 1;
    try {
        status = run(argc, argv);
    } catch (const std::exception& e) {
        log("app_failed", {{"reason", e.what()}});
    }
    Trace::end(status);
    return status;
}
