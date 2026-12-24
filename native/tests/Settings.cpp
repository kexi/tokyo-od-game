// 画質: the settings model (Graphics.hpp) against graphics.ts's own guarantees, and its save.
#include "Checks.hpp"
#include "Data.hpp"
#include "Game.hpp"
#include "Graphics.hpp"
#include "Keys.hpp"
#include "Optics.hpp"
#include "Overlay.hpp"
#include "Toolbar.hpp"
#include "ToolbarRules.hpp"
#include <fstream>
#include <set>
#include <unistd.h>

using namespace tokyo;
namespace {
GraphicsSettings preset(const char* id) {
    return withPreset(graphicsPreset(id));
}
// A save holding `json`, read back by a fresh Game.
GraphicsSettings restored(const Catalog& catalog, const City& city, const fs::path& path,
                          const string& json) {
    std::ofstream(path) << json;
    Game game(catalog, city);
    game.restore(path);
    require(game.graphicsLoaded == game.prefs.graphics, "the launch's settings are the ones restored");
    return game.prefs.graphics;
}
// 車と歩行者の数 (G5): device.ts TRAFFIC as shares of the Mac's own caps, applied at once.
void checkTrafficDensity(const Catalog& catalog, const GraphicsSettings& standard) {
    const auto& base = graphics::trafficSteps[graphics::trafficBase];
    require(std::string_view(base.value) == standard.value("traffic"),
            "高 spawns at the step the Mac's caps stand for");
    // Exactly 1, not near it: a cap times 1.0f is the cap, so the recorded scenarios spawn as before.
    require(trafficDensity(standard) == TrafficDensity{1, 1} &&
                trafficDensity(preset("medium")) == TrafficDensity{1, 1},
            "普通 (高 and 中) keeps the Mac's caps unchanged, so every recorded replay still matches");
    for (const auto& step : graphics::trafficSteps) {
        const auto density = trafficDensity(withItem(standard, "traffic", step.value));
        require(
            density == TrafficDensity{float(step.maxAiCars) / float(base.maxAiCars),
                                      step.crowdScale / base.crowdScale},
            "each step scales the cars by TRAFFIC's maxAiCars and the people by its crowdScale over 普通's");
    }
    const auto few = trafficDensity(preset("low")), many = trafficDensity(preset("ultra"));
    require(few.cars < 1 && few.people < 1 && many.cars > 1 && many.people > 1,
            "低 (少) thins the town and 最高 (多) fills it");

    // The same draws at each density: 少 stops sooner on the same sequence, 多 draws exactly 普通's.
    const City city = straightRoad();
    const Pose car{{0, 0}, 0, pi / 2};
    auto spawned = [&](TrafficDensity density) {
        Traffic traffic;
        traffic.reset(city, {car, 0}, {}, density);
        require(traffic.density == density, "the pool keeps the density it was spawned at for its top-ups");
        return traffic;
    };
    const auto thin = spawned(few), standardPool = spawned({}), full = spawned(many);
    const auto share = [](int cap, float by) { return size_t(float(cap) * by); };
    const size_t carsAtReset = Traffic::carsAtReset;
    require(thin.cars.size() <= share(carsAtReset, few.cars) && standardPool.cars.size() <= carsAtReset,
            "a reset spawns no more cars than the Mac's cap at the density's share");
    require(full.cars.size() == standardPool.cars.size(),
            "多 spawns the same cars at a reset as 普通 (tick tops it up), so changeCity costs no more");
    // Cars only: a person drawn or not shifts the pavements' draws after it, so the people of two
    // densities are no prefix of each other.
    require(thin.cars.size() <= standardPool.cars.size() && standardPool.cars.size() <= full.cars.size(),
            "more traffic never spawns fewer cars than less");
    // + 1: a road's two pavements are filled together after the cap is checked, as before the row.
    const size_t peopleFilled = Traffic::peopleFilled;
    require(thin.people.size() <= share(peopleFilled, few.people) + 1 &&
                standardPool.people.size() <= peopleFilled + 1,
            "少 fills the pavements to half the people the Mac's cap allows");

    Game game(catalog, city);
    game.setScreen(Screen::Road);
    game.prefs.traffic = true;
    game.resetTraffic();
    game.setGraphics(withItem(standard, "traffic", "few"));
    require(game.traffic.density == few, "changing 車と歩行者の数 spawns the traffic again at once");
    game.setGraphics(withItem(standard, "shadows", "1024"));
    require(game.traffic.density == TrafficDensity{1, 1} && game.prefs.graphics.preset() == -1,
            "a row change that also moves 車と歩行者の数 back (to 高's 普通) spawns again too");
    game.action(Action::Traffic);
    require(!game.prefs.traffic && game.traffic.cars.empty(), "設定's 車・歩行者 switch empties the town");
    game.setGraphics(withItem(standard, "traffic", "many"));
    require(game.traffic.cars.empty() && game.traffic.people.empty(),
            "with the traffic off a new 車と歩行者の数 spawns nothing");
    game.action(Action::Traffic);
    require(game.prefs.traffic && game.traffic.density == many,
            "switching the traffic on spawns it at the 車と歩行者の数 chosen meanwhile");
}
} // namespace

void checkGraphics(const Catalog& catalog) {
    const auto standard = defaultGraphics();
    require(standard.preset() == graphicsPreset("high") && renderTarget(standard) == fullHD,
            "a fresh Mac is on 高 and still draws the full HD it drew before the presets");
    require(renderTarget(preset("ultra")) == Resolution{2560, 1440} &&
                renderTarget(preset("medium")) == Resolution{1280, 720} &&
                renderTarget(preset("low")) == Resolution{960, 540},
            "each preset draws at graphics.ts's resolution of 1280 × 720 (2, 1, 0.75)");
    for (int p = 0; p < graphics::presetCount; ++p)
        require(withPreset(p).preset() == p, "every preset reads as itself, none hides another");
    require(toJson(preset("low")) == Json{{"preset", "low"},
                                          {"resolution", "0.75"},
                                          {"shadows", "off"},
                                          {"reflections", "off"},
                                          {"bloom", "off"},
                                          {"windows", "flat"},
                                          {"wetRoads", "simple"},
                                          {"rainGlass", "off"},
                                          {"traffic", "few"},
                                          {"antialias", "off"}},
            "the settings write as the Web's tod.graphics does");

    require(withItem(standard, "resolution", "3") == standard &&
                withItem(standard, "shaderPrebuild", "off") == standard,
            "an unknown value, or a row the Mac does not draw with, changes nothing");

    // What the renderer is handed (G3): 高 is what the Mac drew before the rows were wired, so the
    // default picture does not change; each preset is graphics.ts's PRESETS row for row.
    require(shadowMapSize(standard) == 2048 && shadowMapSize(standard) == graphics::defaultShadowMap &&
                standard.value("bloom") == "high" && rainGlassOn(standard) && antialiasOn(standard),
            "高 keeps the 2048 shadow map, the full bloom, the drops and 4× MSAA the Mac drew with");
    require(Frame{}.effects.shadowMap == shadowMapSize(standard) &&
                Frame{}.effects.bloom == optics::bloomIndex(standard.value("bloom")),
            "a frame made without a game (benchmark, verify, compare-renderers) draws 高");
    require(shadowMapSize(preset("ultra")) == 4096 && shadowMapSize(preset("medium")) == 1024 &&
                shadowMapSize(withItem(standard, "shadows", "off")) == 0,
            "影 is the map's side, 0 when off");
    require(preset("medium").value("bloom") == "low" && rainGlassOn(preset("medium")) &&
                antialiasOn(preset("medium")),
            "中 halves the bloom and keeps the drops and the antialiasing");
    const auto low = preset("low");
    require(shadowMapSize(low) == 0 && low.value("bloom") == "off" && !rainGlassOn(low) && !antialiasOn(low),
            "低 draws without shadows, bloom, drops or antialiasing (graphics.ts PRESETS.low)");
    // 空の映り込み, 夜の窓 and 雨の路面 (G4): 高 is the cube redrawn every 1.65 m, the rooms and the puddles
    // the Mac drew before; 中 and 低 are graphics.ts's PRESETS as levels.
    auto levels = [](const GraphicsSettings& s) {
        return std::array{surfaceLevel(s, "reflections"), surfaceLevel(s, "windows"),
                          surfaceLevel(s, "wetRoads")};
    };
    require(levels(standard) == std::array{2, 2, 2} && levels(preset("ultra")) == std::array{2, 2, 2},
            "高 and 最高 draw the reflections, the rooms and the puddles the Mac drew before");
    require(levels(preset("medium")) == std::array{1, 1, 1},
            "中 redraws the reflections less often, lights the windows without rooms, wets the roads simply");
    require(levels(low) == std::array{0, 0, 1},
            "低 reflects the Web's studio alone and lights the windows flat, its roads wet simply");
    require(Frame{}.effects.reflections == 2 && Frame{}.effects.windows == 2 && Frame{}.effects.wetRoads == 2,
            "a frame made without a game draws 高's surfaces");
    for (const char* key : {"reflections", "windows", "wetRoads"}) {
        const auto& options = graphics::items[graphicsItem(key)].options;
        std::array<bool, 3> seen{};
        for (const auto& option : options) {
            const int level = surfaceLevel(withItem(standard, key, option.value), key);
            require(level >= 0 && level < 3 && !seen[size_t(level)],
                    "each option of a surface row is its own level");
            seen[size_t(level)] = true;
        }
    }
    require(surfaceLevel(withItem(standard, "reflections", "off"), "reflections") == 0 &&
                surfaceLevel(withItem(standard, "windows", "lit"), "windows") == 1 &&
                surfaceLevel(withItem(standard, "wetRoads", "full"), "wetRoads") == 2 &&
                surfaceLevel(standard, "shadows") == -1,
            "the levels run from the plainest option to the fullest; another row has none");
    checkTrafficDensity(catalog, standard);
    for (int i = 0; i < graphics::itemCount; ++i)
        require(graphics::items[i].restart == (std::string_view(graphics::items[i].key) == "antialias"),
                "アンチエイリアス alone waits for the next launch; the Mac applies every other row at once");
    const auto softer = withItem(standard, "shadows", "1024");
    require(softer.preset() == -1 && withItem(softer, "shadows", "2048").preset() == graphicsPreset("high"),
            "changing a row takes the preset it now matches (graphics.ts withItem)");
    const auto mac = withItem(standard, "resolution", "2.25");
    require(mac.preset() == -1 && renderTarget(mac) == Resolution{2880, 1620} &&
                toJson(mac).at("preset") == "custom" && graphicsSummary(mac) == "カスタム  1620p",
            "the Mac's 1620p matches no preset and reads カスタム");
    require(graphicsSummary(standard) == "高  1080p", "the 設定 row names the preset and its lines");
    auto cycled = standard;
    for (size_t i = 0; i < graphics::items[0].options.size(); ++i)
        cycled = nextOption(cycled, "resolution");
    require(cycled == standard && nextOption(standard, "resolution") != standard,
            "the 設定 row's click goes through every resolution and back");
    const auto smaller = withItem(standard, "resolution", "1");
    require(!needsRestart(standard, smaller) && changedRows(standard, smaller) == "resolution" &&
                changedRows(standard, standard).empty(),
            "the resolution applies at once; only the rows that differ are named");
    require(needsRestart(standard, low) && !needsRestart(standard, preset("medium")) &&
                changedRows(standard, low) ==
                    "resolution,shadows,reflections,bloom,windows,wetRoads,rainGlass,traffic,antialias",
            "低 turns the antialiasing off, which waits for the next launch; 中 keeps it on");

    require(parseGraphics(Json()) == standard && parseGraphics(Json::object()) == standard,
            "nothing stored is the default");
    require(parseGraphics(Json{{"preset", "low"}}) == preset("low"), "a stored preset alone brings its rows");
    require(parseGraphics(Json{{"preset", "low"}, {"resolution", "9"}}) == preset("low") &&
                parseGraphics(Json{{"preset", "nope"}, {"resolution", 1}}) == standard,
            "an unknown stored value takes the stored preset's, an unknown preset the default's");
    require(renderTarget(parseGraphics(Json(), 0)).height == 720 &&
                renderTarget(parseGraphics(Json(), 1)).height == 1080 &&
                renderTarget(parseGraphics(Json(), 2)).height == 1620 && parseGraphics(Json(), 7) == standard,
            "a save from before the presets keeps the pixels of its quality (720p, 1080p, 1620p)");

    // The save and the launch's restore. The API never restores (only the desktop's launch does), so
    // the round trip is held here.
    const City city = straightRoad();
    const auto folder = fs::temp_directory_path() / ("tod-settings-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    fs::create_directories(folder);
    const auto path = folder / "drive.json";
    {
        Game before(catalog, city);
        before.prefs.graphics = mac;
        before.save(path);
        Game after(catalog, city);
        after.restore(path);
        require(after.prefs.graphics == mac && after.graphicsLoaded == mac,
                "the 画質 saved comes back, the Mac's own 1620p included");
        const auto saved = readJson(path);
        require(!saved.contains("quality") && saved.at("graphics") == toJson(mac),
                "the save writes the settings object, not the old quality");
    }
    require(restored(catalog, city, path, R"({"version": 1, "quality": 2})") == mac &&
                restored(catalog, city, path, R"({"version": 1, "quality": 0})") == smaller,
            "an old save's quality becomes the resolution of the same pixels");
    require(savedGraphics(path) == smaller && savedGraphics(folder / "none.json") == standard,
            "the desktop reads the save's 画質 before it makes the renderer, the default without one");
    require(restored(catalog, city, path, R"({"version": 1, "quality": 0, "graphics": {"preset": "low"}})") ==
                preset("low"),
            "the settings object wins over a quality left beside it");
    {
        std::ofstream(path)
            << R"({"version": 1, "traffic": true, "graphics": {"preset": "high", "traffic": "few"}})";
        Game launched(catalog, city);
        launched.restore(path);
        require(launched.prefs.traffic &&
                    launched.traffic.density == trafficDensity(withItem(standard, "traffic", "few")),
                "a saved 少 spawns the launch's traffic at 少, not at the default the game was made with");
    }
    fs::remove_all(folder);
    {
        Game drawn(catalog, city);
        drawn.prefs.graphics = withItem(withItem(low, "shadows", "4096"), "bloom", "low");
        const auto frame = drawn.view();
        require(frame.effects.shadowMap == 4096 && frame.effects.bloom == optics::bloomIndex("low") &&
                    frame.glass == nullptr,
                "the game hands the renderer the 画質's shadow map, bloom and (no) drops each frame");
        require(frame.effects.reflections == 0 && frame.effects.windows == 0 && frame.effects.wetRoads == 1,
                "the game hands the renderer the 画質's reflections, windows and wet roads each frame");
        drawn.prefs.graphics = standard;
        require(drawn.view().glass == &drawn.glassRain, "with the drops on the frame borrows the glass");
    }
    {
        // Recorded on 高 at night with the far lights on, watched after lowering everything.
        Game watched(catalog, city);
        watched.setScreen(Screen::Road);
        watched.prefs.traffic = false;
        watched.prefs.clock = 22.f;
        for (int i = 0; i < 40; ++i)
            watched.update(.1f);
        watched.action(Action::Replay);
        const auto before = watched.frame();
        require(
            watched.screen == Screen::Replay && before.clock < watched.seconds &&
                before.effects.shadowMap == 2048 && before.far.lit > 0,
            "a replay opened on 高 at night shows a recorded frame with its shadow map and lit far lights");
        // Lowered with the replay open: a frame recorded on 高 is then drawn on 低.
        watched.prefs.graphics = low;
        watched.prefs.farLights = far::modeIndex("off");
        const auto replayed = watched.frame();
        require(replayed.effects.shadowMap == 0 && replayed.effects.bloom == optics::bloomIndex("off") &&
                    replayed.effects.reflections == 0 && replayed.effects.windows == 0 &&
                    replayed.effects.wetRoads == 1 && replayed.glass == nullptr,
                "a replay draws with the 画質 of now, as the Web's replay records only the poses");
        require(replayed.far.reach == 0 && replayed.far.lit == 0,
                "a replay draws the far lights as the 遠くの車の光 row of now says");
    }

    // The 画質 screen (graphicsPanel.ts buildGraphicsPanel) and the title's row (buildTitlePreset).
    for (int i = 0; i < graphics::itemCount; ++i) {
        const auto& options = graphics::items[i].options;
        auto last = standard;
        last.choice[i] = uint8_t(options.size() - 1);
        require(nextOption(last, graphics::items[i].key).choice[i] == 0,
                "a row's cell goes back to its first option after its last");
        auto changed = standard;
        changed.choice[i] = uint8_t((standard.choice[i] + 1) % options.size());
        require(needsRestart(standard, changed) == graphics::items[i].restart,
                "only a row that waits for the next launch asks for a restart when it alone changes");
    }
    auto stepped = standard;
    for (int p = 0; p < graphics::presetCount; ++p) {
        const int before = stepped.preset();
        stepped = nextPreset(stepped);
        require(stepped.preset() == (before + 1) % graphics::presetCount,
                "the プリセット cell steps through graphics.ts's presets in their order, never to カスタム");
    }
    require(stepped == standard, "the プリセット cell comes back to where it started after every preset");
    require(nextPreset(mac) == withPreset(0),
            "from カスタム the プリセット cell starts again at the first preset");
    const int resolution = graphicsItem("resolution");
    require(optionName(standard, resolution) == "高  1080p" &&
                optionName(mac, resolution) == "高精細  1620p" &&
                optionName(standard, graphics::itemCount).empty(),
            "the resolution's cell names its option and its lines; a row past the table names nothing");
    require(presetName(standard) == "高" && presetName(mac) == graphics::customLabel,
            "the title's 画質 row names the preset, カスタム when none matches");

    Game game(catalog, city);
    game.action(Action::Settings);
    game.action(Action::Graphics);
    require(game.screen == Screen::Graphics, "設定's 画質 row opens the 画質 screen");
    game.action(Action::GraphicsPreset);
    require(game.prefs.graphics == nextPreset(standard), "the screen's プリセット cell steps the preset");
    game.action(Action::GraphicsItem, resolution);
    require(game.prefs.graphics == nextOption(nextPreset(standard), "resolution"),
            "the screen's row cell steps its row");
    const auto kept = game.prefs.graphics;
    game.action(Action::GraphicsItem, graphics::itemCount);
    game.action(Action::GraphicsItem, -1);
    require(game.prefs.graphics == kept, "a row index past the table changes nothing");
    game.action(Action::Back);
    require(game.screen == Screen::Settings, "戻る on the 画質 screen goes back to 設定");
    game.action(Action::Back);
    require(game.screen == Screen::Title, "and 設定's own 戻る still goes back to the title under it");
    game.action(Action::Graphics);
    require(game.screen == Screen::Graphics && game.onTitle(),
            "the title's 画質 row opens the screen over it");
    game.action(Action::Accept);
    require(game.screen == Screen::Title, "完了 on the screen opened from the title goes back to the title");

    // What the player can press, as the overlay lays it out: the 画質 screen's cells grow with
    // nativeGraphics and Overlay.cpp is not touched when they do, so the layout is checked here.
    Game shown(catalog, city);
    Overlay ui;
    const auto count = [&](Action action) {
        const auto& buttons = ui.regions();
        return std::count_if(buttons.begin(), buttons.end(),
                             [&](const Button& b) { return b.action == action; });
    };
    const auto centre = [&](Action action, int option = 0) {
        for (const auto& b : ui.regions())
            if (b.action == action && b.option == option)
                return std::pair{(b.bounds.x + b.bounds.w / 2) / ui.canvas().w,
                                 (b.bounds.y + b.bounds.h / 2) / ui.canvas().h};
        require(false, "a screen has the region the check presses");
        return std::pair{0.f, 0.f};
    };
    const auto laidOut = [&](const char* fitsMessage, const char* overlapMessage) {
        const auto& buttons = ui.regions();
        const auto canvas = ui.canvas();
        for (size_t i = 0; i < buttons.size(); ++i) {
            const auto& a = buttons[i].bounds;
            const bool fits = a.x >= 0 && a.y >= 0 && a.x + a.w <= canvas.w && a.y + a.h <= canvas.h;
            require(fits, fitsMessage);
            for (size_t j = i + 1; j < buttons.size(); ++j) {
                const auto& b = buttons[j].bounds;
                const bool overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
                require(!overlap, overlapMessage);
            }
        }
    };
    for (const auto& [width, height] : {std::pair{1920, 1080}, std::pair{1100, 860}, std::pair{2560, 1080}}) {
        shown.setScreen(Screen::Title);
        ui.draw(shown, width, height);
        require(count(Action::Graphics) == 1, "the title offers one 画質 row");
        laidOut("every region of the title fits the virtual canvas", "no two regions of the title overlap");
        const auto [titleU, titleV] = centre(Action::Graphics);
        require(ui.activate(shown, titleU, titleV) && shown.screen == Screen::Graphics,
                "pressing the title's 画質 row opens the 画質 screen");

        ui.draw(shown, width, height);
        require(count(Action::GraphicsPreset) == 1, "the 画質 screen has one プリセット cell");
        require(count(Action::GraphicsItem) == graphics::itemCount,
                "the 画質 screen has a cell for every row the Mac draws with");
        for (int i = 0; i < graphics::itemCount; ++i) {
            const auto& buttons = ui.regions();
            const bool listed = std::any_of(buttons.begin(), buttons.end(), [&](const Button& b) {
                return b.action == Action::GraphicsItem && b.option == i;
            });
            require(listed, "each row's cell presses its own row of graphics.ts");
        }
        require(count(Action::Back) >= 1, "the 画質 screen can be left");
        laidOut("every cell of the 画質 screen fits the virtual canvas",
                "no two cells of the 画質 screen overlap");
        const auto before = shown.prefs.graphics;
        const auto [presetU, presetV] = centre(Action::GraphicsPreset);
        require(ui.activate(shown, presetU, presetV) && shown.prefs.graphics == nextPreset(before),
                "pressing the プリセット cell steps the preset");
        shown.prefs.graphics = before;

        shown.setScreen(Screen::Settings);
        ui.draw(shown, width, height);
        require(count(Action::Graphics) == 1, "設定 offers one 画質 cell");
        laidOut("every cell of 設定 fits the virtual canvas", "no two cells of 設定 overlap");
    }
}

namespace {
// The key handler as it was before the table (Platform.cpp's switch), word for word: the table must
// give every key what this gave it, so moving the keys into Keys.hpp changed no key.
Action switchedKey(int key, bool ccd, bool shifted) {
    using enum Action;
    switch (key) {
    case 36:
    case 76:
        return Accept;
    case 53:
        return Back;
    case 123:
        return Left;
    case 124:
        return Right;
    case 125:
        return Down;
    case 126:
        return Up;
    case 0:
        return ccd ? Pilot : None;
    case 38:
        return ccd ? None : Pilot;
    case 15:
        return Reset;
    case 8:
        return Camera;
    case 9:
        return PreviousCamera;
    case 17:
        return Time;
    case 16:
        return Weather;
    case 45:
        return Mission;
    case 34:
        return Credits;
    case 14:
        return Talk;
    case 12:
        return Door;
    case 3:
        return Phone;
    case 43:
        return IndicatorsL;
    case 47:
        return IndicatorsR;
    case 5:
        return Hazard;
    case 37:
        return Lights;
    case 40:
        return Beam;
    case 48:
        return Wipers;
    case 11:
        return Belt;
    case 35:
        return Pause;
    case 46:
        return Nav;
    case 31:
        return shifted ? WideMap : MiniMap;
    case 7:
        return Warp;
    case 32:
        return Taxi;
    case 18:
    case 122:
        return Help;
    case 19:
    case 120:
        return Ground;
    // 標高, moved off 2 / F2 when that became the ground's photo (⑪).
    case 22:
    case 97:
        return Elevation;
    case 23:
    case 96:
        return Replay;
    case 28:
    case 100:
        return Sound;
    case 25:
    case 115:
        return Home;
    case 29:
    case 111:
        return Capture;
    case 4:
        return None;
    case 50:
        return Hud;
    default:
        return None;
    }
}
bool overlaps(const Rect& a, const Rect& b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
// The parts of the driving HUD on the right and at the top on a logical w × h (Overlay driving()), with
// the widest notice and a mission's plate.
vector<Rect> hudParts(float w, float h) {
    const float navW = std::min(436.f, w - 620), centre = w * .5f + 15;
    const float notice = std::min(w - 430.f, 650.f);
    return {
        {w - 240, h - 250, 206, 215},              // the speedometer's click region (gauge())
        {w - 245, 26, 217, 46},                    // weather, time and pause
        {w - 245, 82, 217, 36},                    // the score
        {w - 245, 129, 217, 39},                   // 免許停止の対象
        {centre - navW / 2, 26, navW, 85},         // the mission's guidance
        {w * .5f - notice / 2, 125, notice, 43},   // a notice under the mission
        {w * .5f - 91, h - 28 - 38 - 49, 182, 37}, // 自動運転 / ベルト未着用
    };
}
} // namespace

void checkToolbar(const Catalog& catalog) {
    // The keys: every code, both layouts, with and without Shift.
    for (int code = 0; code < 256; ++code)
        for (const bool ccd : {false, true})
            for (const bool shifted : {false, true})
                require(
                    keyAction(code, ccd, shifted) == switchedKey(code, ccd, shifted),
                    "every key does what it did before the key table, in both layouts, with Shift or not");
    // Each keycap names a key that runs its action.
    for (const auto& binding : keyBindings)
        for (const bool ccd : {false, true}) {
            const auto cap = keyCap(binding.action, ccd);
            if (cap.empty())
                continue;
            const auto key =
                std::find_if(std::begin(keyBindings), std::end(keyBindings), [&](const KeyBinding& k) {
                    const bool inLayout =
                        k.layout == KeyBinding::Layout::Both || (k.layout == KeyBinding::Layout::Ccd) == ccd;
                    return inLayout && cap == k.cap;
                });
            require(key != std::end(keyBindings) &&
                        keyAction(key->code, ccd, key->shift == KeyBinding::Shift::With) == binding.action,
                    "a keycap names a key that runs the button's action (keyCap is keyAction backwards)");
        }
    require(keyCap(Action::Pilot, false) == "J" && keyCap(Action::Pilot, true) == "A",
            "自動運転 reads J with WASD and A with City Car Driving's keys");
    require(keyCap(Action::Help, false) == "1" && keyCap(Action::Replay, false) == "5" &&
                keyCap(Action::Capture, false) == "0" && keyCap(Action::Ground, false) == "2",
            "a keycap names the number key, not its F-key twin, as the Web's on a Mac");
    require(keyCap(Action::WideMap, false) == "⇧O" && keyCap(Action::MiniMap, false) == "O",
            "広域地図 reads Shift and O, the small map O alone");
    require(keyCap(Action::Settings, false).empty() && keyCap(Action::Title, true).empty(),
            "設定 and タイトル have no key, so their buttons have no keycap");

    // The Web's buttons: the Mac leaves out only those it has nothing to run for. A button added to
    // toolbar.ts stops here, to be given an action in Toolbar.cpp or added to this list.
    const vector<std::string_view> left = {"phoneZoom", "nav", "tv", "tvChannel"};
    require(toolsWithoutAction() == left,
            "the toolbar leaves out スマホ拡大, ナビ, テレビ and チャンネル only (no action on the Mac)");
    require(tools().size() + left.size() == std::size(toolbar::webTools),
            "every other button of toolbar.ts shows");
    require(std::string_view(tools()[0].id) == "mission" && tools()[0].action == Action::Nav,
            "the Web's 目的地 opens the Mac's 目的地を検索 (Nav), not a mission at once");

    // Where the buttons go: on the screen, apart, and clear of the rest of the HUD.
    const auto fullHdSize = logicalSize(1920, 1080), fourThree = logicalSize(1440, 1080),
               sixteenTen = logicalSize(1728, 1080), smallWindow = logicalSize(1312, 738);
    // The HUD scales as a whole, so each of these is at least 1100 × 860 in its units and has room for
    // the wide columns: every button shows on a MacBook's 16:10 full screen and in a small window alike.
    for (const auto [w, h] :
         {std::pair{fullHdSize.w, fullHdSize.h}, std::pair{1100.f, 860.f},
          std::pair{fourThree.w, fourThree.h}, std::pair{sixteenTen.w, sixteenTen.h},
          std::pair{smallWindow.w, smallWindow.h}, std::pair{2560.f / 1080 * 860, 860.f}}) {
        const auto layout = toolbarLayout(w, h);
        require(layout.wide && layout.cells.size() == tools().size(),
                "every screen shape shows all 29 buttons, as the HUD always leaves room for them");
        for (size_t i = 0; i < layout.cells.size(); ++i) {
            const auto& a = layout.cells[i].bounds;
            require(a.x >= 0 && a.y >= 0 && a.x + a.w <= w && a.y + a.h <= h,
                    "every button is on the screen");
            for (size_t j = i + 1; j < layout.cells.size(); ++j)
                require(!overlaps(a, layout.cells[j].bounds), "no two buttons overlap");
            for (const auto& part : hudParts(w, h))
                require(!overlaps(a, part),
                        "no button covers the speedometer, the plates, the guidance, a notice or the status");
        }
    }
    // Where the wide columns would reach the speedometer, the Web's two columns of the 15 main buttons.
    const auto narrow = toolbarLayout(1100, 500);
    require(!narrow.wide && narrow.cells.size() == 15 &&
                narrow.cells[1].bounds.x - narrow.cells[0].bounds.x == toolbar::buttonWidth + toolbar::gap &&
                narrow.cells[2].bounds.x == narrow.cells[0].bounds.x,
            "where the wide columns do not fit, the 15 main buttons in two columns");
    // The click of tests/toolbar.jsonl lands on 天気: change both together.
    const auto fullHd = toolbarLayout(fullHdSize.w, fullHdSize.h);
    const auto weather = std::find_if(fullHd.cells.begin(), fullHd.cells.end(),
                                      [](const ToolCell& c) { return c.tool.action == Action::Weather; });
    require(weather != fullHd.cells.end() && weather - fullHd.cells.begin() == 6 &&
                std::abs(weather->bounds.midX() / fullHdSize.w - .7776f) < 2e-4f &&
                std::abs(weather->bounds.midY() / fullHdSize.h - .3221f) < 2e-4f,
            "天気 is the 7th button, where toolbar.jsonl clicks at 1920 × 1080");
    const auto onFoot = toolbarLayout(fullHdSize.w, fullHdSize.h, true);
    const auto narrowOnFoot = toolbarLayout(1100, 500, true);
    const auto doors = [](const ToolbarLayout& layout) {
        return std::count_if(layout.cells.begin(), layout.cells.end(),
                             [](const ToolCell& c) { return c.tool.action == Action::Door; });
    };
    const auto uniqueIds = [](const ToolbarLayout& layout) {
        std::set<std::string_view> ids;
        for (const auto& cell : layout.cells)
            ids.insert(cell.tool.id);
        return ids.size() == layout.cells.size();
    };
    require(onFoot.wide && onFoot.cells[1].tool.action == Action::Pilot && doors(onFoot) == 1 &&
                uniqueIds(onFoot),
            "on foot with every button 自動運転 stays, as the Web's, and 乗降 shows once");
    require(!narrowOnFoot.wide && narrowOnFoot.cells[1].tool.action == Action::Door &&
                doors(narrowOnFoot) == 1 && uniqueIds(narrowOnFoot),
            "on foot without 乗降's own button 自動運転's cell is 乗降, as the bottom buttons had it");
    require(uniqueIds(fullHd) && uniqueIds(narrow), "no id twice, so state.toolbar finds every button by id");

    // When it shows, and which switches it lights.
    const City city = straightRoad();
    Game game(catalog, city);
    require(game.prefs.toolbar && !toolbarVisible(game), "on by default, but not drawn over the title");
    game.setScreen(Screen::Road);
    game.camera = 0;
    require(toolbarVisible(game), "drawn on the road");
    game.camera = 1;
    require(!toolbarVisible(game), "hidden from the driver's seat");
    game.walking = true;
    require(toolbarVisible(game), "but drawn on foot, where there is no seat");
    game.walking = false;
    game.camera = 0;
    game.prefs.hud = false;
    require(!toolbarVisible(game), "hidden with the HUD");
    game.prefs.hud = true;
    game.environment.arrival.emplace();
    require(
        game.covered() && !toolbarVisible(game),
        "hidden under an opaque loading screen, which the HUD draws alone and where nothing takes a click");
    game.environment.arrival.reset();
    const auto lit = [&](std::initializer_list<Action> expected) {
        for (const auto& tool : tools()) {
            const bool wanted = std::find(expected.begin(), expected.end(), tool.action) != expected.end();
            if (toolbarActive(game, tool.action) != wanted)
                return false;
        }
        return true;
    };
    game.prefs.map = false;
    require(lit({}), "nothing is lit with every switch off");
    game.action(Action::Hazard);
    require(lit({Action::Hazard}), "with the hazards on only ハザード is lit, not the indicators");
    game.action(Action::IndicatorsL);
    require(lit({Action::IndicatorsL}), "a left signal lights ◀ 合図 and puts the hazards out");
    game.action(Action::Belt);
    game.action(Action::Beam);
    game.action(Action::Sound);
    game.action(Action::MiniMap);
    game.action(Action::Ground);
    game.action(Action::Elevation);
    game.driver.updateLights(0, 12, 0, false, false);
    require(
        lit({Action::IndicatorsL, Action::Belt, Action::Beam, Action::Lights, Action::Sound,
             Action::MiniMap}),
        "the belt, the high beam (which lights the lamps), 消音 and the small map light their buttons; 地面 "
        "switches the photo, the Web's with no lit state, and 標高 has no button");

    // Drawn: a click region per button, and the four bottom buttons only with the toolbar off.
    Overlay ui;
    const auto count = [&](Action action) {
        const auto& buttons = ui.regions();
        return std::count_if(buttons.begin(), buttons.end(),
                             [&](const Button& b) { return b.action == action; });
    };
    ui.draw(game, 1920, 1080);
    require(count(Action::Reset) == 1 && count(Action::Title) == 1 && count(Action::Help) == 1,
            "every button of the toolbar is a click region, the bottom 操作 button gone");
    // The pointer on 天気: the tooltip is drawn beside the toolbar, not over a button.
    ui.hover(.7776f, .3221f);
    ui.draw(game, 1920, 1080);
    require(ui.hit(.7776f, .3221f).action == Action::Weather && ui.hit(.7f, .3221f).action == Action::None &&
                toolTip(tools()[6], false) == "天気 (Y)" &&
                toolTip(tools()[12], false) == "設定（開いている間は一時停止）",
            "the tooltip is the title with its key, as the Web's, and takes no click from the street");
    // The kept picture of the buttons: copied while nothing changes, drawn anew when a switch is pressed
    // with the pointer still on its button, and then as a fresh Overlay draws the same state.
    const auto hazard = std::find_if(fullHd.cells.begin(), fullHd.cells.end(),
                                     [](const ToolCell& c) { return c.tool.action == Action::Hazard; });
    require(hazard != fullHd.cells.end(), "ハザード is among the buttons");
    const float hazardU = hazard->bounds.midX() / fullHdSize.w,
                hazardV = hazard->bounds.midY() / fullHdSize.h;
    const size_t pitch = 1920 * 4;
    vector<uint8_t> kept(pitch * 1080), fresh(pitch * 1080), before(pitch * 1080);
    const auto drawFresh = [&] {
        Overlay other;
        other.hover(hazardU, hazardV);
        other.draw(game, 1920, 1080, false, fresh.data(), pitch);
    };
    ui.hover(hazardU, hazardV);
    ui.draw(game, 1920, 1080, false, before.data(), pitch);
    const int drawn = ui.toolbarDrawn();
    ui.draw(game, 1920, 1080, false, kept.data(), pitch);
    drawFresh();
    require(ui.toolbarDrawn() == drawn && kept == before && kept == fresh,
            "with nothing changed the HUD copies the kept picture, the same as one drawn anew");
    for (const auto action : {Action::Hazard, Action::Belt, Action::MiniMap, Action::Hazard}) {
        game.action(action);
        ui.draw(game, 1920, 1080, false, kept.data(), pitch);
        drawFresh();
        require(ui.toolbarDrawn() > drawn && kept == fresh && kept != before,
                "a switch pressed with the pointer on a button shows at once, not when the pointer leaves");
        before = kept;
    }
    ui.hover(-1, -1);
    game.action(Action::Toolbar);
    ui.draw(game, 1920, 1080);
    require(!game.prefs.toolbar && count(Action::Reset) == 0 && count(Action::Help) == 1 &&
                count(Action::Pilot) == 1,
            "with the toolbar off the HUD has its four bottom buttons back");

    // Saved with the other settings; a save from before it shows the toolbar.
    const auto folder = fs::temp_directory_path() / ("tod-toolbar-" + std::to_string(::getpid()));
    fs::remove_all(folder);
    fs::create_directories(folder);
    const auto path = folder / "drive.json";
    game.save(path);
    Game after(catalog, city);
    after.restore(path);
    require(!after.prefs.toolbar, "the toolbar's switch is saved");
    std::ofstream(path) << R"({"version": 1})";
    Game older(catalog, city);
    older.prefs.toolbar = false;
    older.restore(path);
    require(older.prefs.toolbar, "a save from before the switch shows the toolbar");
    fs::remove_all(folder);
}
