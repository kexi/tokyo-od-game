#pragma once
#include "AtlasTiles.hpp"
#include "Overlay.hpp"
#include "Photo.hpp"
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
    // The maps' 標準地図 tiles: only with a stream (online or replaying --tiles), as the survey.
    std::unique_ptr<AtlasTiles> tiles;
    AtlasTiles::Counts mapTiles;
    std::unique_ptr<City> city;
    std::unique_ptr<Game> game;
    std::unique_ptr<Renderer> renderer;
    std::unique_ptr<Scene> scene;
    std::optional<Materials> auditMaterials;
    std::unique_ptr<TestWindow> window;
    Overlay ui;
    int width = fullHD.width, height = fullHD.height;
    uint64_t requests = 0, shots = 0;
    bool done = false, dirty = true;
    // The 画質 the renderer was made with: its rows that wait for the next launch (アンチエイリアス)
    // are the launch's settings of every game this run starts. After the flags: a byte a row, so beside
    // the pointers each row added cost padding.
    GraphicsSettings rendererGraphics = defaultGraphics();
    // The aerial photo's chunks and what the last picture drew of them (state /ground): settled before each
    // picture (syncGround), so a capture or a replay never waits on a fetch.
    ground::Layer groundLayer;
    ground::Snapshot groundShown;
    Darkroom darkroom;
    Json execute(const Json& request);
    Json state() const;
    Json mapState() const;
    Json capture(const Json& request);
    void prepareRenderer();
    void syncGround(F3 eye);
    void matchLaunch();
    void layMap(int w, int h);
    void mapCommand(const Json& request);
    void sync();
    void reset();
    void configure(const Json& request);
    // op police: a unit put beside the player for a check or a capture, or every unit cleared.
    Json policeCommand(const Json& request);
    std::unique_ptr<City> load(Point p, const Moment& when, bool requireGround = true);
    Place place(const Json& request) const;

  public:
    explicit Automation(const Catalog& source, TestOptions settings);
    ~Automation();
    const fs::path& output() const { return options.output; }
    bool stopped() const { return done; }
    bool visible() const { return options.window; }
    // The pictures of the records booked since (window sessions alone have a folder for them).
    void shoot();
    void display();
    Json process(std::string_view line);
};
constexpr size_t requestLimit = 65536;
int runCommands(const fs::path& resources, std::span<char*> arguments);
int serveLocal(Automation& app, const string& name);
Json requestLocal(const string& name, const string& command);
} // namespace tokyo
