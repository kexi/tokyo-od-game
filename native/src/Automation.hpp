#pragma once
#include "Overlay.hpp"
#include "Render.hpp"
#include "Schemas.hpp"

namespace tokyo {
struct TestOptions {
    fs::path output = ".qa/mac/api", tiles;
    bool online = false, window = false;
};
class TestWindow;
class Automation {
    const Catalog& catalog;
    TestOptions options;
    Schemas schemas;
    std::unique_ptr<Stream> stream;
    std::unique_ptr<City> city;
    std::unique_ptr<Game> game;
    std::unique_ptr<Renderer> renderer;
    std::unique_ptr<Scene> scene;
    std::optional<Materials> auditMaterials;
    std::unique_ptr<TestWindow> window;
    Overlay ui;
    int width = fullHD.width, height = fullHD.height, weekday = 1;
    uint64_t requests = 0, shots = 0;
    bool done = false, dirty = true;
    Json execute(const Json& request);
    Json state() const;
    Json capture(const Json& request);
    void prepareRenderer();
    void sync();
    void reset();
    void configure(const Json& request);
    std::unique_ptr<City> load(Point p, int minutes, bool requireGround = true);
    Place place(const Json& request) const;

  public:
    explicit Automation(const Catalog& source, TestOptions settings);
    ~Automation();
    const fs::path& output() const { return options.output; }
    bool stopped() const { return done; }
    bool visible() const { return options.window; }
    void display();
    Json process(std::string_view line);
};
constexpr size_t requestLimit = 65536;
int runCommands(const fs::path& resources, std::span<char*> arguments);
int serveLocal(Automation& app, const string& name);
Json requestLocal(const string& name, const string& command);
} // namespace tokyo
