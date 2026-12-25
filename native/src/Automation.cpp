#include "Automation.hpp"
#include "Apple.hpp"
#include "Collision.hpp"
#include "FrameView.hpp"
#include "GroundRules.hpp"
#include "Kerbs.hpp"
#include "Keys.hpp"
#include "Optics.hpp"
#include "PhotoDevelop.hpp"
#include "PhotoRules.hpp"
#include "Platform.hpp"
#include "PolePosters.hpp"
#include "TicketForm.hpp"
#include "Toolbar.hpp"
#include "Townscape.hpp"
#include "Violations.hpp"
#include "WebRoads.hpp"
#include <cctype>
#include <chrono>
#include <tuple>
#include <unordered_set>

namespace tokyo {
namespace {
using Clock = std::chrono::steady_clock;
struct Failure : std::runtime_error {
    string code;
    Failure(string id, const string& message) : std::runtime_error(message), code(std::move(id)) {}
};
constexpr const char* screens[] = {"title",    "road",    "paused",  "settings", "map",        "locations",
                                   "phone",    "help",    "credits", "parking",  "record",     "replay",
                                   "startMap", "wideMap", "notes",   "graphics", "controller", "dayEnd",
                                   "review",   "ticket",  "arrest"};
constexpr const char* structures[] = {"street", "bridge", "viaduct", "embankment", "cut", "tunnel"};
constexpr const char* cameras[] = {"chase", "cockpit", "hood", "overhead", "far"};
constexpr const char* skies[] = {"clear", "drizzle", "rain", "amedas"};
constexpr const char* times[] = {"morning", "day", "dusk", "night"};
int indexOf(std::span<const char* const> list, const string& name) {
    const auto item = std::find(list.begin(), list.end(), name);
    if (item == list.end())
        throw Failure("invalid_value", "Unsupported value " + name);
    return int(item - list.begin());
}
double rounded(double value, double scale = 1000) {
    return std::round(value * scale) / scale;
}
// What the settings make of the light, from the CPU's values only: replays compare state as it is.
// The blur is the driver's view at 1920 × 1080, from the frame's camera without its traffic.
Json opticsState(const Game& game) {
    const auto& prefs = game.prefs;
    const auto& mode = optics::bloomMode(prefs.bloom());
    const auto bloom =
        optics::bloomSettings(1 - optics::daylight(prefs.hour()), prefs.rain(game.environment.weather));
    const bool chained = mode.levels > 0;
    return {{"bloom",
             {{"threshold", rounded(bloom.threshold, 10000)},
              {"strength", rounded(chained ? bloom.strength : 0, 10000)},
              {"first", mode.first},
              {"levels", mode.levels}}},
            {"blur", optics::describe(optics::blurFor(game.view(), fullHD.width, fullHD.height))},
            {"flare", optics::describe(optics::flareFor(game.view(), fullHD.width, fullHD.height))}};
}
// The far lights the hour and the weather give, from the CPU (the slots are the scene's: render).
Json graphicsState(const Game& game) {
    auto out = toJson(game.prefs.graphics);
    const auto target = renderTarget(game.prefs.graphics);
    out["target"] = {{"width", target.width}, {"height", target.height}};
    out["restartRequired"] = needsRestart(game.graphicsLoaded, game.prefs.graphics);
    return out;
}
// configure graphics: the preset first, then each row named, checked whole before anything changes.
// Why not ignore an unknown value as withItem does: a scenario that misspells one would go on
// testing the settings it did not ask for.
GraphicsSettings configuredGraphics(GraphicsSettings s, const Json& request) {
    if (!request.is_object())
        throw Failure("invalid_value", "graphics must be an object of rows and their values");
    auto choices = [](std::span<const graphics::Option> options) {
        string list;
        for (const auto& option : options)
            list += (list.empty() ? "" : ", ") + string(option.value);
        return list;
    };
    if (request.contains("preset")) {
        const auto& id = request.at("preset");
        const int preset = id.is_string() ? graphicsPreset(id.get<string>()) : -1;
        if (preset < 0) {
            string ids;
            for (const auto& p : graphics::presets)
                ids += (ids.empty() ? "" : ", ") + string(p.id);
            throw Failure("unknown_graphics", "graphics.preset must be one of " + ids);
        }
        s = withPreset(preset);
    }
    for (const auto& [key, value] : request.items()) {
        if (key == "preset")
            continue;
        const int item = graphicsItem(key);
        if (item < 0) {
            string keys = "preset";
            for (const auto& row : graphics::items)
                keys += string(", ") + row.key;
            // Why not only "No row": motionBlur and the other rows the Mac already sets on their own are
            // on the 設定 screen, and the bare refusal read as if the Mac had no such setting at all.
            throw Failure("unknown_graphics",
                          "graphics takes " + keys + " on the Mac, not " + key +
                              "; a row the Mac sets on its own (motionBlur, for one) goes "
                              "at configure's top level, beside graphics");
        }
        const auto& options = graphics::items[item].options;
        const auto next = value.is_string() ? withItem(s, key, value.get<string>()) : s;
        const bool known = value.is_string() && next.value(key) == value.get<string>();
        if (!known)
            throw Failure("unknown_graphics", "graphics." + key + " must be one of " + choices(options));
        s = next;
    }
    return s;
}
Json farLightsState(const Game& game) {
    const auto far = game.farLights();
    return {{"lit", rounded(far.lit, 10000)},
            {"reachM", rounded(far.reach)},
            {"fill", {rounded(far.fill[0], 10000), rounded(far.fill[1], 10000)}}};
}
Json measures(const Picture& image, const Json& request) {
    auto result = Json::array();
    for (const auto& item : request.value("measure", Json::array())) {
        const auto rect = item.value("rect", Json::array({0, 0, 1, 1}));
        const std::array<double, 4> bounds{rect.at(0).get<double>(), rect.at(1).get<double>(),
                                           rect.at(2).get<double>(), rect.at(3).get<double>()};
        const double above = item.value("above", 0.);
        const auto stats = measure(image, bounds, above);
        Json entry = {{"id", item.at("id")},
                      {"pixels", stats.pixels},
                      {"meanLuma", rounded(stats.meanLuma, 1e6)},
                      {"maxLuma", rounded(stats.maxLuma, 1e6)},
                      {"meanRgb",
                       {rounded(stats.meanRgb[0], 1e6), rounded(stats.meanRgb[1], 1e6),
                        rounded(stats.meanRgb[2], 1e6)}},
                      {"detail", rounded(stats.detail, 1e6)}};
        if (item.contains("above"))
            entry["shareAbove"] = rounded(stats.shareAbove, 1e7);
        result.push_back(std::move(entry));
    }
    return result;
}
Json describePlace(const Place& item, int id, Point p) {
    const auto geo = unproject(item.p);
    return {{"id", id},
            {"name", item.name},
            {"category", item.category},
            {"distanceM", rounded(distance(p, item.p))},
            {"lat", geo.lat},
            {"lon", geo.lon}};
}
// The toolbar for state.toolbar: whether the HUD draws it, whether every button shows (a wide
// screen), and the buttons shown with their keycap, whether lit, and their centre in the window's 0–1
// (as click takes it) for a window of `width` × `height`. None while it is hidden: a click there would
// land on the street, not on a button.
Json toolbarState(const Game& game, int width, int height) {
    const auto size = logicalSize(width, height);
    const auto layout = toolbarLayout(size.w, size.h, game.walking);
    const bool visible = toolbarVisible(game);
    auto buttons = Json::array();
    for (const auto& cell : visible ? std::span(layout.cells) : std::span<const ToolCell>{})
        buttons.push_back({{"id", cell.tool.id},
                           {"key", keyCap(cell.tool.action, game.prefs.ccd)},
                           {"active", toolbarActive(game, cell.tool.action)},
                           {"x", rounded(cell.bounds.midX() / size.w, 10000)},
                           {"y", rounded(cell.bounds.midY() / size.h, 10000)}});
    return {{"visible", visible}, {"wide", layout.wide}, {"buttons", std::move(buttons)}};
}
// The windshield's water for state.glass: drop count and volume, how much of the glass the fine
// droplets cover on average, the strongest wiper film, and whether nothing is on it at all.
Json glassState(const RainSim& glass) {
    return {{"drops", glass.count},
            {"dropVolumeMm3", rounded(glass.dropVolume() * 1e9)},
            {"wetShare", rounded(glass.wetShare())},
            {"film", rounded(glass.mostFilm())},
            {"dry", glass.isDry()}};
}
// ミラーの飾り for state.charm: the choice, what the last tick meant for the rig, the acceleration
// the charms feel and each chain's swing from its knot in the car frame, as the vitest reads it
// (tests/mirrorCharm.test.ts: forward and sideways in degrees, the cord's stretch along its joints).
// step is "none" while nothing hangs, as mirrorCharm.ts's debug() has it.
Json charmState(const Game& game) {
    Json chains = Json::array();
    Json felt = {0., 0., 0.};
    string step = "none";
    if (game.charms) {
        const auto& rig = *game.charms;
        step = charm::stepNames[size_t(rig.lastStep)];
        const auto a = rig.feltAcceleration();
        felt = {rounded(a.x), rounded(a.y), rounded(a.z)};
        for (const auto& pose : rig.poses()) {
            const double rest = charm::cordLength(charm::Kind(pose.kind), rig.chains() > 1);
            const F3 d = pose.points[size_t(pose.count - 1)] - pose.points[0];
            double along = 0;
            for (int i = 1; i < pose.count; ++i)
                along += double(simd_distance(pose.points[size_t(i)], pose.points[size_t(i - 1)]));
            chains.push_back({{"kind", pose.kind == int(charm::Kind::Plush) ? "plush" : "omamori"},
                              {"forwardDeg", rounded(std::atan2(d.z, -d.y) / rad, 1e4)},
                              {"sideDeg", rounded(std::atan2(d.x, -d.y) / rad, 1e4)},
                              {"stretchM", rounded(along - rest, 1e6)}});
        }
    }
    return {{"choice", charm::choiceNames[size_t(game.prefs.charm)]},
            {"step", step},
            {"feltMps2", std::move(felt)},
            {"chains", std::move(chains)}};
}
// ジャイロ操作 for state.gyro: its settings, the wheel's angle and the turn it asks for (null while it
// does not steer).
Json gyroState(const Game& game) {
    const auto& set = game.prefs.gyro;
    const auto turn = game.gyroTurn();
    return {{"enabled", set.enabled},
            {"rangeDeg", set.rangeDeg},
            {"invert", set.invert},
            {"live", game.gyro.live()},
            {"angleDeg", rounded(game.gyro.roll() / rad, 1e3)},
            {"steer", turn ? Json(rounded(*turn, 1e4)) : Json(nullptr)}};
}
Json nextLight(const Game& game) {
    if (game.deck || game.underpass)
        return nullptr;
    const auto& graph = game.city->graph;
    const auto facing = game.direction(), front = game.position() + facing * (game.walking ? 0 : 2.16f);
    float nearest = 125;
    Json result = nullptr;
    graph.stopGrid.visit(front, nearest, [&](int index) {
        const auto& stop = graph.stops[index];
        const auto diff = stop.line - front;
        const auto alignment = dot(facing, stop.dir);
        if (alignment < .64f)
            return;
        const auto gap = dot(diff, stop.dir) / alignment;
        const bool ahead = gap >= -.05f && gap < nearest && stop.covers(front + facing * gap);
        if (!ahead)
            return;
        constexpr const char* phases[] = {"green", "yellow", "red"};
        const auto* light =
            stop.signal < 0 ? "stop" : phases[int(graph.signals[stop.signal].lamp(stop.dir, game.seconds))];
        nearest = gap;
        result = {{"id", index}, {"distanceM", rounded(std::max(0.f, gap))}, {"light", light}};
    });
    return result;
}
const char* surfaceName(std::optional<Feature::Kind> surface) {
    return surface == Feature::Walk          ? "sidewalk"
           : surface == Feature::Island      ? "island"
           : surface == Feature::Carriageway ? "road"
           : surface == Feature::Junction    ? "junction"
           : surface == Feature::Water       ? "water"
                                             : "unknown";
}
Json auditPaving(const Scene& scene, const City& city, Point center, float radius, size_t limit) {
    int dots = 0, bars = 0, offPaving = 0, inBuilding = 0, overlapping = 0, mouths = 0, raised = 0;
    const auto& cuts = city.kerbs;
    for (const auto& mouth : cuts.crossings()) {
        if (!mouth.tactile || distance(center, mouth.center) > radius)
            continue;
        for (int side : {1, -1}) {
            const float d = mouth.begins[side > 0 ? 0 : 1] + rules::TACTILE_SETBACK;
            const auto p = mouth.center + mouth.across * (side * d);
            if (!city.onSidewalk(p))
                continue;
            ++mouths;
            raised += int(cuts.height(p) > rules::CROSSWALK_STEP + .0001f);
        }
    }
    Grid placed(1);
    vector<std::pair<float, size_t>> nearest;
    for (size_t i = 0; i < scene.tactile.size(); ++i) {
        const auto& tile = scene.tactile[i];
        const auto p = tile.center;
        const float gap = distance(center, p);
        if (gap > radius)
            continue;
        dots += int(!tile.bars);
        bars += int(tile.bars);
        const auto corners = tile.corners();
        const bool paved =
            std::all_of(corners.begin(), corners.end(), [&](Point q) { return city.onSidewalk(q); });
        offPaving += int(!paved);
        inBuilding += int(city.inBuilding(p, city.surfaceHeight(p)));
        placed.visit(p, rules::TACTILE_BLOCK, [&](int index) {
            overlapping += int(distance(p, scene.tactile[index].center) < rules::TACTILE_BLOCK - .002f);
        });
        placed.add(int(i), p, p);
        nearest.emplace_back(gap, i);
    }
    std::sort(nearest.begin(), nearest.end());
    auto tiles = Json::array();
    for (auto [gap, i] : nearest) {
        if (tiles.size() >= limit)
            break;
        const auto& tile = scene.tactile[i];
        const auto p = tile.center;
        tiles.push_back({{"kind", tile.bars ? "bars" : "dots"},
                         {"distanceM", rounded(gap)},
                         {"point", geodetic(xyz(p, city.walkingHeight(p, false)))},
                         {"stepM", rounded(cuts.height(p))},
                         {"bearing", std::fmod(rounded(540. - yawOf(tile.outward) / rad), 360.)}});
    }
    return {{"ends", mouths},
            {"raisedEnds", raised},
            {"dots", dots},
            {"bars", bars},
            {"offPaving", offPaving},
            {"inBuilding", inBuilding},
            {"overlaps", overlapping},
            {"tiles", std::move(tiles)}};
}
Json auditGuides(const StreetPlan& street, Point origin, Point center, float radius, size_t limit) {
    vector<std::pair<float, size_t>> nearest;
    for (size_t i = 0; i < street.guides.size(); ++i) {
        const auto gap = distance(street.guides[i].pole, center);
        if (gap <= radius)
            nearest.emplace_back(gap, i);
    }
    std::sort(nearest.begin(), nearest.end());
    auto list = Json::array();
    for (const auto& [gap, i] : nearest) {
        if (list.size() == limit)
            break;
        const auto& guide = street.guides[i];
        const auto face = xyz(guide.center() - guide.travel * (rules::guideRailOffset - .02f),
                              guide.base + rules::OVERHEAD_BOTTOM + guide.height * .5f);
        auto exits = Json::array();
        for (const auto& exit : guide.exits)
            exits.push_back({{"angleLeftDeg", rounded(exit.angle)},
                             {"ja", exit.name.ja},
                             {"en", exit.name.en},
                             {"secondJa", exit.second.ja},
                             {"secondEn", exit.second.en},
                             {"street", exit.street.ja},
                             {"route", exit.shield}});
        const auto bearing = std::fmod(540. - yawOf(guide.travel) / rad, 360.);
        auto& row = list.emplace_back(Json{{"guideId", i},
                                           {"pole", geodetic(xyz(guide.pole, guide.base))},
                                           {"face", geodetic(face)},
                                           {"distanceM", rounded(gap)},
                                           {"approachBearing", rounded(bearing)},
                                           {"beforeM", rounded(guide.before)},
                                           {"setbackM", rounded(guide.setback)},
                                           {"measuredKerb", guide.kerb},
                                           {"exits", std::move(exits)}});
        const auto eye = guide.center() - guide.travel * 10;
        if (distance(eye, origin) < 449)
            row["view"] = {{"eye", geodetic(xyz(eye, face.y - .7f))},
                           {"lookAt", row.at("face")},
                           {"fov", 23},
                           {"showCar", false}};
    }
    return list;
}
// The 103-A・104 within `radius` of `center`, nearest first, each with a view 30 m before it.
Json auditEntranceBoards(const City& city, Point center, float radius) {
    vector<const entrance::StreetBoard*> nearby;
    for (const auto& board : city.street.entranceBoards)
        if (distance(board.pole, center) <= radius)
            nearby.push_back(&board);
    std::ranges::sort(nearby, {}, [&](const auto* board) { return distance(board->pole, center); });
    auto list = Json::array();
    for (const auto* board : nearby) {
        const auto pole = unproject(board->pole);
        const float middle = board->bottom() + board->size.height * .5f;
        const auto face = geodetic(xyz(board->center(), middle));
        // On the lane beside it, at a driver's height.
        const auto eye = board->pole - board->travel * 30 - left(board->travel) * (board->setback + 2.5f);
        const auto& text = board->text;
        const bool isDirection = text.kind == entrance::BoardText::Kind::Direction;
        auto& row =
            list.emplace_back(Json{{"run", text.run},
                                   {"kind", text.number()},
                                   {"before", rounded(board->before)},
                                   {"lat", pole.lat},
                                   {"lon", pole.lon},
                                   {"bearing", rounded(std::fmod(540. - yawOf(board->travel) / rad, 360.))},
                                   {"arrowDeg", isDirection ? Json(text.arrowDeg) : Json(nullptr)},
                                   {"distanceM", rounded(distance(board->pole, center))},
                                   {"place", text.place.ja},
                                   {"route", text.symbol},
                                   {"letterCm", rounded(text.letter)},
                                   {"widthM", rounded(board->size.width)},
                                   {"heightM", rounded(board->size.height)},
                                   {"sightClear", board->sightClear},
                                   {"face", face}});
        // By the lane's own height: 30 m before the 103-A of 台場入口 the street lies 1.9 m above its foot.
        if (distance(eye, city.center) < 449)
            row["view"] = {{"eye", geodetic(xyz(eye, city.roadHeight(eye, 0, 0) + 1.2f))},
                           {"lookAt", face},
                           {"fov", 23},
                           {"showCar", false}};
    }
    return list;
}
Json auditFurniture(const City& city, Point center, float radius, size_t limit, const string& filter) {
    vector<std::pair<float, size_t>> nearby;
    std::map<string, int> kinds;
    int inLanes = 0, onRoad = 0, inBuilding = 0, inMouth = 0, byPost = 0, raised = 0;
    const auto& posts = city.street.feet;
    for (size_t i = 0; i < city.furniture.size(); ++i) {
        const auto& item = city.furniture[i];
        const float gap = distance(center, item.p);
        if (gap > radius)
            continue;
        nearby.emplace_back(gap, i);
        ++kinds[item.part->id];
        bool lane = false, road = false, indoors = false, mouth = false;
        const auto check = [&](Point p) {
            const auto kind = city.surfaceAt(p);
            lane |= city.roadGap(p) < 0;
            road |= kind == Feature::Carriageway || kind == Feature::Junction;
            indoors |= city.inBuilding(p, item.y);
            mouth |= !city.kerbs.clear(p, 0);
        };
        check(item.p);
        const auto corners = item.corners();
        for (auto corner : corners)
            check(corner);
        if (item.rise > 0) {
            ++raised;
            for (auto corner : {corners[0], corners[1]})
                check(corner + item.front * item.apron);
        }
        inLanes += int(lane);
        onRoad += int(road);
        inBuilding += int(indoors);
        inMouth += int(mouth);
        bool clash = false;
        posts.visit(item.baseCenter(), .5f * std::hypot(item.width(), item.baseDepth()) + .2f, [&](int j) {
            const auto relative = city.street.posts[j].p - item.baseCenter();
            clash |= std::abs(dot(relative, item.front)) < .5f * item.baseDepth() + .08f &&
                     std::abs(cross(relative, item.front)) < .5f * item.width() + .08f;
        });
        byPost += int(clash);
    }
    std::sort(nearby.begin(), nearby.end());
    auto items = Json::array();
    for (const auto& [gap, i] : nearby) {
        if (items.size() >= limit)
            break;
        const auto& item = city.furniture[i];
        if (!filter.empty() && filter != item.part->id)
            continue;
        const float h = item.part->height;
        auto& row = items.emplace_back(Json{{"objectId", i},
                                            {"kind", item.part->id},
                                            {"distanceM", rounded(gap)},
                                            {"position", geodetic(xyz(item.p, item.y))},
                                            {"widthM", rounded(item.width())},
                                            {"heightM", rounded(h)},
                                            {"depthM", rounded(item.part->depth)},
                                            {"baseRiseM", rounded(item.rise)},
                                            {"apronM", rounded(item.apron)},
                                            {"solid", item.solid()},
                                            {"bearing", std::fmod(540. - yawOf(item.front) / rad, 360.)}});
        // A parked bicycle can face the wall. Give a replay a clear sightline
        // from either side of the item, even in a narrow gap between buildings.
        const float reach = std::max({2.6f, h * 1.7f, item.width() * 1.42f, item.part->depth * 1.28f});
        const auto aim = xyz(item.p, item.y + (item.overhead() ? .89f : .52f) * h);
        for (const float turn : {.31f, -.31f, 0.f, 1.24f, -1.24f, pi + .31f, pi - .31f, pi}) {
            const auto dir = heading(yawOf(item.front) + turn);
            const auto eye = item.p + dir * reach;
            if (distance(eye, city.center) >= 449)
                continue;
            const float cameraY =
                std::max(city.surfaceHeight(eye) + 1.32f, item.y + std::min(1.56f, .93f + h * .44f));
            const auto lateral = std::abs(cross(dir, item.front));
            const auto along = std::abs(dot(dir, item.front));
            const float edge = .5f * std::min(item.width() / std::max(lateral, .001f),
                                              item.part->depth / std::max(along, .001f));
            bool visible = !city.nearCut(eye, .25f) && city.ceiling(eye, .15f) > cameraY;
            const int steps = int(std::ceil((reach - edge) / .12f));
            for (int sample = 0; sample + 1 < steps; ++sample) {
                const auto offset = reach - sample * .12f;
                const auto p = item.p + dir * offset;
                const float y = mix(aim.y, cameraY, offset / reach);
                const bool blocked =
                    y < city.surfaceHeight(p) + .04f || city.inBuilding(p, y) || city.blocked(p, y, .075f);
                if (blocked) {
                    visible = false;
                    break;
                }
            }
            if (!visible)
                continue;
            row["view"] = {{"eye", geodetic(xyz(eye, cameraY))},
                           {"lookAt", geodetic(aim)},
                           {"fov", 49},
                           {"showCar", false}};
            break;
        }
    }
    return {{"total", nearby.size()}, {"kinds", kinds},           {"inLanes", inLanes},
            {"onRoad", onRoad},       {"inBuilding", inBuilding}, {"inMouth", inMouth},
            {"postClashes", byPost},  {"raised", raised},         {"items", std::move(items)}};
}
// A sightline to a pole from the pavement or the road beside it, at eye height, clear of buildings and
// walls (the pole's own octagon aside), within the area the City has drawn.
// The eye keeps 1.2 m off any wall, as the balconies stand out of the facades beyond their walls.
std::optional<Json> poleView(const City& city, const poles::Site& site) {
    constexpr float reach = 7;
    const auto aim = xyz(site.p, site.foot + 2.4f);
    for (const float turn : {.5f, -.5f, .9f, -.9f, 0.f, pi - .5f, pi + .5f}) {
        const auto dir = heading(yawOf(site.toRoad) + turn);
        const auto eye = site.p + dir * reach;
        if (distance(eye, city.center) >= 449)
            continue;
        const float cameraY = city.surfaceHeight(eye) + 1.5f;
        bool visible = !city.nearCut(eye, .25f) && city.ceiling(eye, .15f) > cameraY &&
                       !city.blocked(eye, cameraY, 1.2f);
        for (float offset = reach; visible && offset > poles::radiusGround + .4f; offset -= .12f) {
            const auto p = site.p + dir * offset;
            const float y = mix(aim.y, cameraY, offset / reach);
            visible =
                y >= city.surfaceHeight(p) + .04f && !city.inBuilding(p, y) && !city.blocked(p, y, .075f);
        }
        if (visible)
            return Json{{"eye", geodetic(xyz(eye, cameraY))},
                        {"lookAt", geodetic(aim)},
                        {"fov", 49},
                        {"showCar", false}};
    }
    return std::nullopt;
}
// The wires round `center` (the spans with a pole within `radius`): how many spans and of them across a
// carriageway, the poles no span reaches, the 引込線, and the least height of a span's wires over the
// ground under them, along the streets and across them (Web: 5 m 道路上, 6 m and 5 m crossing a road),
// and the wire vertices of the whole scene. Why not the 引込線 in the least height: one is fixed 4.5 m
// up a wall behind the pole.
Json auditWires(const Scene& scene, const City& city, Point center, float radius) {
    const auto& plan = city.street.utility;
    const auto near = [&](int pole) { return distance(plan.poles[size_t(pole)].p, center) <= radius; };
    int spans = 0, crossings = 0, drops = 0, poles = 0, unwired = 0;
    float lowest = 1e6f, lowestCrossing = 1e6f;
    Point lowestAt{};
    vector<char> wired(plan.poles.size(), 0);
    for (const auto& span : plan.spans) {
        wired[size_t(span.a)] = wired[size_t(span.b)] = 1;
        if (!near(span.a) && !near(span.b))
            continue;
        ++spans;
        crossings += int(span.crossing);
        const auto clear = poles::clearanceOf(city, poles::wiresOf(plan, span), poles::AUDIT_CLEARANCE_STEPS);
        if (clear.lowest < lowest) {
            lowest = clear.lowest;
            lowestAt = clear.at;
        }
        if (span.crossing)
            lowestCrossing = std::min(lowestCrossing, clear.lowest);
    }
    for (size_t i = 0; i < plan.poles.size(); ++i) {
        if (!near(int(i)))
            continue;
        ++poles;
        unwired += int(!wired[i]);
    }
    for (const auto& drop : plan.drops)
        drops += int(near(drop.pole));
    size_t vertices = 0;
    for (const auto& chunk : scene.chunks)
        vertices += size_t(std::count_if(chunk.mesh.vertices.begin(), chunk.mesh.vertices.end(),
                                         [](const Vertex& v) { return v.kind == Wire; }));
    const auto least = [](float v) { return v < 1e5f ? Json(rounded(v)) : Json(nullptr); };
    return {{"spans", spans},
            {"crossings", crossings},
            {"unwired", unwired},
            {"drops", drops},
            {"lowestWireM", least(lowest)},
            {"lowestWireAt", lowest < 1e5f
                                 ? Json{std::lround(lowestAt.x * 100), std::lround(lowestAt.z * 100)}
                                 : Json(nullptr)},
            {"lowestCrossingM", least(lowestCrossing)},
            {"wireVertices", vertices}};
}
// The 電柱 round `center`: how many, their bands and equipment, the reasons the plan left stations
// bare (over the whole plan), and three counts the Web rules keep at zero (a pole in a district whose
// wires went underground, beside an arterial, on a signalled crossing's walking line). With `withSites`,
// `sites` lists every planned pole and `bare` every station left without one on the earth's fixed
// frame, so two Cities built round different centres can be compared pole by pole round their
// `center`s (cm, as the sites), and `spanSeeds` every span by its poles' seeds. Why not always: 1,800
// rows at 高円寺 that only that comparison reads.
Json auditPoles(const Scene& scene, const City& city, Point center, float radius, size_t limit,
                bool withSites) {
    const auto& street = city.street;
    const auto& plan = street.utility;
    int total = 0, transformers = 0, closures = 0, inDistrict = 0, onArterial = 0, onWalkLeg = 0;
    int papers = 0, remnants = 0, plates = 0, unpostered = 0;
    std::array<int, 5> bands{};
    vector<std::pair<float, size_t>> nearby;
    const float walker = poles::radiusGround + pedestrianRadius;
    for (size_t i = 0; i < plan.poles.size(); ++i) {
        const auto& site = plan.poles[i];
        const float gap = distance(site.p, center);
        if (gap > radius)
            continue;
        ++total;
        ++bands[size_t(site.band)];
        transformers += int(site.transformer);
        closures += int(site.closure);
        const auto posters = poles::posterSlots(site.seed, site.band != poles::Band::None);
        const auto carries = [&](auto pick) {
            return int(std::any_of(posters.begin(), posters.end(), pick));
        };
        papers +=
            carries([](const auto& p) { return p.form == poles::PosterForm::Paper && !poles::isRemnant(p); });
        remnants += carries([](const auto& p) { return poles::isRemnant(p); });
        plates += carries([](const auto& p) { return p.form == poles::PosterForm::Plate; });
        unpostered += int(posters.empty());
        inDistrict += int(poles::inDistrict(site.p));
        // The street whose edge the pole stands nearest is the one it stands beside.
        float edge = 1e6f;
        bool beside = false;
        city.graph.edges.visit(site.p, 21, [&](int id) {
            const auto& r = city.graph.roads[size_t(id)];
            if (r.layer() != 0 || r.underground)
                return;
            const float d = distance(site.p, nearest(site.p, r.a, r.b)) - r.width * .5f;
            if (d < edge) {
                edge = d;
                beside = poles::arterial(r);
            }
        });
        onArterial += int(beside);
        bool walked = false;
        for (const auto& leg : city.walkLegs)
            walked |= distance(site.p, nearest(site.p, leg.a, leg.b)) < walker;
        onWalkLeg += int(walked);
        nearby.emplace_back(gap, i);
    }
    std::sort(nearby.begin(), nearby.end());
    auto items = Json::array();
    for (const auto& [gap, i] : nearby) {
        if (items.size() >= limit)
            break;
        const auto& site = plan.poles[i];
        const auto geo = unproject(site.p);
        auto& row = items.emplace_back(
            Json{{"poleId", i},
                 {"postId", street.utilityFrom + i},
                 {"distanceM", rounded(gap)},
                 {"lat", geo.lat},
                 {"lon", geo.lon},
                 {"x", rounded(site.p.x)},
                 {"z", rounded(site.p.z)},
                 {"baseM", rounded(site.foot)},
                 {"side", site.side},
                 {"bearing", std::fmod(rounded(540. - yawOf(site.toRoad) / rad), 360.)},
                 {"band", poles::name(site.band)},
                 {"transformer", site.transformer},
                 {"closure", site.closure},
                 {"drops", std::count_if(plan.drops.begin(), plan.drops.end(),
                                         [&](const poles::Drop& d) { return d.pole == int(i); })}});
        auto& posters = row["posters"] = Json::array();
        for (const auto& slot : poles::posterSlots(site.seed, site.band != poles::Band::None))
            posters.push_back({{"form", poles::name(slot.form)},
                               {"layer", slot.layer},
                               {"kind", poles::kindOf(slot)},
                               {"bottomM", rounded(slot.bottom)},
                               {"yawDeg", rounded(slot.yaw / rad, 10)},
                               {"radiusM", rounded(slot.radius, 10000)}});
        if (auto view = poleView(city, site))
            row["view"] = std::move(*view);
    }
    Json banded = Json::object(), skipped = Json::object();
    for (const auto band : {poles::Band::Corner, poles::Band::Narrow, poles::Band::Bend, poles::Band::Other})
        banded[poles::name(band)] = bands[size_t(band)];
    for (size_t i = 0; i < size_t(poles::Skip::Count); ++i)
        skipped[poles::name(poles::Skip(i))] = plan.skipped[i];
    const auto cm = [](float v) { return std::lround(v * 100); };
    Json out{{"total", total},
             {"banded", total - bands[size_t(poles::Band::None)]},
             {"bandReasons", banded},
             {"transformers", transformers},
             {"closures", closures},
             {"planned", plan.poles.size()},
             {"skipped", skipped},
             {"inDistrict", inDistrict},
             {"onArterial", onArterial},
             {"onWalkLeg", onWalkLeg},
             {"papers", papers},
             {"remnants", remnants},
             {"plates", plates},
             {"unpostered", unpostered},
             {"items", std::move(items)},
             {"center", {cm(city.center.x), cm(city.center.z)}}};
    out.update(auditWires(scene, city, center, radius));
    if (!withSites)
        return out;
    auto sites = Json::array(), bare = Json::array();
    for (const auto& site : plan.poles)
        sites.push_back({cm(site.p.x), cm(site.p.z), site.seed, cm(site.pushed), site.shift});
    for (const auto& station : plan.bare)
        bare.push_back(
            {cm(station.p.x), cm(station.p.z), station.seed, poles::name(station.why), cm(station.pushed)});
    // Each span by its poles' seeds, the smaller first: two Cities number their poles otherwise.
    auto spanSeeds = Json::array();
    for (const auto& span : plan.spans) {
        const auto a = plan.poles[size_t(span.a)].seed, b = plan.poles[size_t(span.b)].seed;
        spanSeeds.push_back({std::min(a, b), std::max(a, b)});
    }
    out["sites"] = std::move(sites);
    out["bare"] = std::move(bare);
    out["spanSeeds"] = std::move(spanSeeds);
    return out;
}
// The street trees within `radius` and their leaves on `day`, by the way they go through the year.
Json auditTrees(const Scene& scene, Point center, float radius, float day) {
    struct Sum {
        int count = 0;
        double share = 0;
        F3 colour{};
    };
    std::map<string, Sum> kinds;
    Sum all;
    int bare = 0, thin = 0;
    for (const auto& prop : scene.props) {
        const bool near = prop.tree && distance(prop.p, center) <= radius;
        if (!near)
            continue;
        const auto leaves = season::leavesOn(prop.tree->leaf, day, prop.look);
        bare += leaves.share <= 0;
        thin += leaves.share < rules::trees::twigsUnder;
        for (auto* sum : {&all, &kinds[season::nameOf(prop.tree->leaf)]}) {
            ++sum->count;
            sum->share += leaves.share;
            sum->colour += leaves.colour;
        }
    }
    const auto mean = [](const Sum& sum) { return sum.count ? sum.share / sum.count : 0.0; };
    Json byKind = Json::object();
    for (const auto& [name, sum] : kinds)
        byKind[name] = {{"count", sum.count},
                        {"meanShare", rounded(mean(sum))},
                        {"colour", season::hexOf(sum.colour / float(sum.count))}};
    return {{"count", all.count},
            {"bare", bare},
            {"thin", thin},
            {"meanShare", rounded(mean(all))},
            {"kinds", std::move(byKind)}};
}
Json auditStreet(const Scene& scene, const City& city, Point center, float radius, size_t limit,
                 const string& filter, bool poleSites) {
    std::map<string, int> kinds, surfaces, pavedByKind, onRoadByKind;
    int total = 0, onPaving = 0, onRoad = 0, lanes = 0, crossings = 0, close = 0, overhead = 0;
    vector<std::pair<float, size_t>> nearest;
    Grid neighbours(4);
    const Kerbs& kerbs = city.kerbs;
    int inMouth = 0, indoors = 0;
    const auto& islands = city.street.signalIslands;
    const auto protectedBases =
        std::count_if(islands.begin(), islands.end(), [&](Point p) { return distance(p, center) <= radius; });
    for (size_t i = 0; i < city.street.posts.size(); ++i) {
        const auto& post = city.street.posts[i];
        const auto p = post.p;
        const auto gap = distance(p, center);
        if (gap > radius)
            continue;
        ++total;
        ++kinds[post.kind];
        const auto surface = city.surfaceAt(p);
        ++surfaces[surfaceName(surface)];
        const bool paved = surface == Feature::Walk || surface == Feature::Island;
        const bool roadway = surface == Feature::Carriageway || surface == Feature::Junction;
        if (paved) {
            ++onPaving;
            ++pavedByKind[post.kind];
        }
        if (roadway) {
            ++onRoad;
            ++onRoadByKind[post.kind];
        }
        const bool inLanes = city.roadGap(p) < rules::LANE_CLEAR;
        const bool inCrossing = city.crossingGap(p) < rules::MOUTH_SIDE_M;
        const bool clash = city.ceiling(p, rules::FOOT) < post.top;
        const bool light = post.kind == "signal" || post.kind == "walkSignal" || post.kind == "streetLight";
        inMouth += int(!kerbs.clear(p, light ? rules::FOOT : rules::POST_FOOT_M));
        indoors += int(city.inBuilding(p, post.foot));
        lanes += int(inLanes);
        crossings += int(inCrossing);
        overhead += int(clash);
        neighbours.visit(p, rules::POST_APART_M, [&](int j) {
            close += int(distance(p, city.street.posts[j].p) < rules::POST_APART_M);
        });
        neighbours.add(int(i), p, p);
        nearest.emplace_back(gap, i);
    }
    std::sort(nearest.begin(), nearest.end());
    auto posts = Json::array();
    for (auto [gap, i] : nearest) {
        if (posts.size() >= limit)
            break;
        const auto& post = city.street.posts[i];
        const auto p = post.p;
        const auto geo = unproject(p);
        posts.push_back({{"postId", i},
                         {"kind", post.kind},
                         {"distanceM", rounded(gap)},
                         {"lat", geo.lat},
                         {"lon", geo.lon},
                         {"x", rounded(p.x)},
                         {"z", rounded(p.z)},
                         {"baseM", rounded(post.foot)},
                         {"topM", rounded(post.top)},
                         {"bearing", std::fmod(rounded(540. - yawOf(post.facing) / rad), 360.)},
                         {"surface", surfaceName(city.surfaceAt(p))},
                         {"laneGapM", rounded(city.roadGap(p))},
                         {"crossingGapM", rounded(city.crossingGap(p))}});
    }
    return {{"radiusM", radius},
            {"total", total},
            {"kinds", kinds},
            {"surfaces", surfaces},
            {"onPaving", onPaving},
            {"onRoad", onRoad},
            {"pavedByKind", pavedByKind},
            {"onRoadByKind", onRoadByKind},
            {"protectedBases", protectedBases},
            {"inLanes", lanes},
            {"inCrossing", crossings},
            {"overheadClashes", overhead},
            {"inMouth", inMouth},
            {"paving", auditPaving(scene, city, center, radius, limit)},
            {"inBuilding", indoors},
            {"closePairs", close},
            {"guides", auditGuides(city.street, city.center, center, radius, limit)},
            {"entranceBoards", auditEntranceBoards(city, center, radius)},
            {"furniture", auditFurniture(city, center, radius, limit, filter)},
            {"poles", auditPoles(scene, city, center, radius, limit, poleSites)},
            {"posts", std::move(posts)}};
}
Json auditUnderpasses(const Graph& graph, Point center, float radius, size_t limit) {
    int covered = 0, exposed = 0, steep = 0, isolated = 0, blocked = 0;
    float grade = 0, clearance = 1e6f;
    auto examples = Json::array(), spans = Json::array();
    for (size_t i = 0; i < graph.roads.size(); ++i) {
        const auto& r = graph.roads[i];
        const bool nearby = r.underpass && distance(nearest(center, r.a, r.b), center) <= radius;
        if (!nearby)
            continue;
        const float slope = std::abs(r.y1 - r.y0) / std::max(.01f, r.length());
        const float cover = std::min(r.rim0 - r.y0, r.rim1 - r.y1);
        grade = std::max(grade, slope);
        if (r.underground) {
            ++covered;
            clearance = std::min(clearance, cover);
        } else {
            ++exposed;
        }
        const bool unlinked = graph.nodes[r.from].out.size() == 1 || graph.nodes[r.to].out.size() == 1;
        if (spans.size() < limit)
            spans.push_back({{"roadId", i},
                             {"a", {r.a.x, r.a.z, r.y0}},
                             {"b", {r.b.x, r.b.z, r.y1}},
                             {"nodes", {r.from, r.to}},
                             {"widthM", r.width},
                             {"forward", r.forward},
                             {"backward", r.backward},
                             {"closed", r.closed()},
                             {"closureKind", r.closure},
                             {"covered", r.underground}});
        bool blockedExit = false;
        for (int sign : {-1, 1}) {
            if (r.closed() || !r.lanes(sign))
                continue;
            const auto& exits = graph.nodes[r.endNode(sign)].out;
            const auto canContinue = [&](Step step) {
                const auto& next = graph.roads[step.edge];
                return size_t(step.edge) != i && next.lanes(step.sign) > 0 && !next.closed();
            };
            blockedExit |= std::none_of(exits.begin(), exits.end(), canContinue);
        }
        blocked += int(blockedExit);
        const bool sharp = slope > underpassGrade + .0001f;
        isolated += int(unlinked);
        steep += int(sharp);
        const bool report = (sharp || unlinked || blockedExit) && examples.size() < limit;
        if (report)
            examples.push_back({{"roadId", i},
                                {"grade", slope},
                                {"unlinked", unlinked},
                                {"covered", r.underground},
                                {"tag", r.tunnel},
                                {"name", r.name},
                                {"a", {r.a.x, r.a.z, r.y0, r.rim0}},
                                {"b", {r.b.x, r.b.z, r.y1, r.rim1}}});
    }
    return {{"open", exposed},
            {"covered", covered},
            {"unlinked", isolated},
            {"blockedExits", blocked},
            {"spans", std::move(spans)},
            {"steep", steep},
            {"maxGrade", grade},
            {"minDepthM", covered ? Json(rounded(clearance)) : Json(nullptr)},
            {"examples", std::move(examples)}};
}
Json auditRoads(const City& city, Point center, float radius, size_t limit) {
    const auto& graph = city.graph;
    struct Totals {
        int onFootway = 0, unknown = 0, overlap = 0;
        bool sample(const City& city, Point p, Point lateral) {
            const auto surface = city.surfaceAt(p);
            const bool pedestrian = surface == Feature::Island || surface == Feature::Walk;
            onFootway += int(pedestrian);
            unknown += int(!surface);
            const bool intersects =
                pedestrian || city.onSidewalk(p - lateral) || city.onSidewalk(p + lateral);
            overlap += int(intersects);
            return intersects;
        }
        Json describe() const {
            return {{"laneOnSidewalk", onFootway}, {"bodyOnSidewalk", overlap}, {"unknown", unknown}};
        }
    } before, after;
    vector<Json> regressions;
    int segments = 0, fitted = 0, samples = 0, entered = 0, leftWalk = 0;
    for (const auto& road : graph.roads) {
        const bool ground = road.layer() == 0 && !road.bridge && !road.underground;
        if (!ground)
            continue;
        const auto a = road.a - graph.nodes[road.from].adjustment;
        const auto b = road.b - graph.nodes[road.to].adjustment;
        const bool nearby = distance(nearest(center, a, b), center) <= radius;
        if (!nearby)
            continue;
        const int beforeCount = before.overlap, afterCount = after.overlap;
        ++segments;
        fitted += int(road.fitted);
        Road original = road;
        original.a = a;
        original.b = b;
        original.paintWidth = 0;
        original.median = road.fitted ? road.originalMedian : road.median;
        original.width = road.fitted ? road.originalWidth : road.width;
        const int divisions = std::max(1, int(std::ceil(original.length() / 2)));
        for (int i = 0; i < divisions; ++i) {
            const float t = (i + .5f) / divisions;
            const bool inside = distance(mix(a, b, t), center) <= radius;
            if (!inside)
                continue;
            for (int sign : {-1, 1})
                for (int lane = 0; lane < road.lanes(sign); ++lane) {
                    const float u = sign > 0 ? t : 1 - t;
                    const auto p = original.lanePoint(sign, u * original.length(), lane);
                    const auto q = road.lanePoint(sign, u * road.length(), lane);
                    const bool was = before.sample(city, p, left(original.direction()) * .92f);
                    const bool now = after.sample(city, q, left(road.direction()) * .92f);
                    entered += int(!was && now);
                    leftWalk += int(was && !now);
                    ++samples;
                }
        }
        const int increase = after.overlap - afterCount - (before.overlap - beforeCount);
        const bool worse = increase > 0;
        if (worse)
            regressions.push_back({{"roadId", &road - graph.roads.data()},
                                   {"fitted", road.fitted},
                                   {"added", increase},
                                   {"name", road.name},
                                   {"from", {rounded(road.a.x), rounded(road.a.z)}},
                                   {"to", {rounded(road.b.x), rounded(road.b.z)}},
                                   {"widthM", rounded(road.width)},
                                   {"originalWidthM", rounded(original.width)},
                                   {"shiftM", rounded(road.fitShift)},
                                   {"medianM", rounded(road.median)},
                                   {"lanes", road.forward + road.backward}});
    }
    std::stable_sort(regressions.begin(), regressions.end(),
                     [](const Json& a, const Json& b) { return a.at("added") > b.at("added"); });
    regressions.resize(std::min(limit, regressions.size()));
    return {{"regressions", std::move(regressions)},
            {"radiusM", radius},
            {"segments", segments},
            {"underpasses", auditUnderpasses(graph, center, radius, limit)},
            {"fitted", fitted},
            {"samples", samples},
            {"before", before.describe()},
            {"after", after.describe()},
            {"introduced", entered},
            {"resolved", leftWalk}};
}
// The nearest water within `radius` and where its surface stands at the game's tide, or null.
Json inspectWater(const Game& game, const City& city, float radius) {
    const auto found = city.water.nearby(game.position(), radius);
    if (!found)
        return nullptr;
    const auto& water = city.water;
    const float level = water.levels[size_t(found->basin)], share = water.tide(found->basin);
    return {{"point", geodetic(xyz(found->at, level))},
            {"distanceM", rounded(found->distance)},
            {"levelM", rounded(level)},
            {"tidal", rounded(share)},
            {"highM", rounded(water.high(found->basin))},
            {"surfaceM", rounded(level + share * game.tideNow())}};
}
// The ETC gates of the region's entrances and how many have their bars up (EntranceMarks.counts).
Json gatesState(const Game& game) {
    const auto gates =
        std::ranges::count_if(game.city->entrances, [](const auto& plan) { return plan.gate.has_value(); });
    return {{"gates", gates}, {"open", std::ranges::count_if(game.gateBars, &entrance::Bar::open)}};
}
// What stands at each entrance of the region (City::entrances), nearest first.
Json auditEntrances(const City& city, Point here) {
    vector<const entrance::Plan*> plans;
    plans.reserve(city.entrances.size());
    for (const auto& plan : city.entrances)
        plans.push_back(&plan);
    std::ranges::stable_sort(plans, {}, [&](const auto* plan) { return squared(plan->mouth.p - here); });
    const auto spot = [](const entrance::Spot& s) { return geodetic(xyz(s.p, s.y)); };
    const auto bearing = [](Point d) { return std::fmod(rounded(540. - yawOf(d) / rad), 360.); };
    Json rows = Json::array();
    for (const auto* plan : plans) {
        int checks = 0, text = 0;
        for (const auto& face : plan->paving)
            ++(face.picture ? text : checks);
        Json boards = Json::array();
        for (const auto& face : plan->faces) {
            const entrance::Spot middle{(face.corners[0].p + face.corners[2].p) * .5f,
                                        (face.corners[0].y + face.corners[2].y) * .5f};
            boards.push_back({{"picture", entrance::layerName(*face.picture)},
                              {"point", spot(middle)},
                              {"facingDeg", bearing(face.facing)}});
        }
        Json gate;
        if (plan->gate)
            gate = {{"d", rounded(plan->gate->d)},
                    {"from", plan->gate->atBooth ? "osm" : "assumed"},
                    {"point", spot(plan->gate->at)},
                    {"bearing", bearing(plan->gate->travel)},
                    {"lengthM", rounded(plan->gate->length)}};
        rows.push_back({{"run", plan->run},
                        {"name", plan->name.empty() ? Json() : Json(plan->name)},
                        {"mouth", spot(plan->mouth)},
                        {"bearing", bearing(plan->travel)},
                        {"paving", checks},
                        {"roadText", text},
                        {"boards", std::move(boards)},
                        {"gate", std::move(gate)}});
    }
    return rows;
}
Json surroundings(const Game& game, const Json& request) {
    const auto here = game.position(), facing = game.direction();
    const float radius = request.value("radius", 80.f);
    const size_t limit = request.value("limit", 30u);
    vector<Json> objects;
    auto append = [&](const string& kind, Point p, float altitude, float speed, int index) {
        const auto delta = p - here;
        const float gap = length(delta);
        if (gap > radius)
            return;
        objects.push_back({{"kind", kind},
                           {"id", index},
                           {"point", geodetic(xyz(p, altitude))},
                           {"distanceM", rounded(gap)},
                           {"forwardM", rounded(dot(delta, facing))},
                           {"leftM", rounded(dot(delta, left(facing)))},
                           {"speedKmh", rounded(speed * 3.6)}});
    };
    for (const auto& d : game.traffic.cars) {
        const auto n = objects.size();
        append(d.pose.model, d.pose.p, d.pose.height, d.speed, d.id);
        if (objects.size() == n)
            continue;
        auto& car = objects.back();
        const auto shape = d.dimensions();
        const auto axis = heading(d.pose.yaw);
        car["halfLengthM"] = rounded(shape.halfLength);
        car["halfWidthM"] = rounded(shape.halfWidth);
        car["projectedHalfWidthM"] = rounded(shape.reach(axis, left(facing)));
        car["widthBeyondM"] = rounded(shape.widthBeyond(axis, facing));
        if (request.value("itinerary", false) && !d.guide.route.empty()) {
            auto preview = Json::array();
            const auto end = std::min(30.f, d.guide.remaining());
            for (int k = 0; k * 2 <= end; ++k) {
                const auto p = d.guide.route.sample(d.guide.along + k * 2.f);
                preview.push_back({{"aheadM", 2 * k}, {"x", rounded(p.x)}, {"z", rounded(p.z)}});
            }
            car["path"] = std::move(preview);
        }
        car["waitSeconds"] = rounded(d.wait);
        car["constraint"] = d.constraint;
        if (d.guide.stoppingFor >= 0) {
            const auto& stop = game.city->graph.stops[d.guide.stoppingFor];
            car["stopId"] = d.guide.stoppingFor;
            car["signalId"] = stop.signal;
            car["mandatory"] = stop.mandatory;
        }
        car["remainingM"] = rounded(d.guide.remaining());
        car["bearing"] = rounded(std::fmod(540. - d.pose.yaw / rad, 360.));
        car["official"] = d.official;
        if (const auto* unit = game.police.unit(d.id))
            car["unitKind"] = Police::name(unit->kind);
    }
    for (const auto& w : game.traffic.people)
        append("pedestrian", w.pose.p, w.pose.height, w.speed, w.id);
    int i = 0;
    for (const auto& signal : game.city->graph.signals)
        append("signal", signal.p, game.city->surfaceHeight(signal.p), 0, i++);
    std::stable_sort(objects.begin(), objects.end(),
                     [](const Json& a, const Json& b) { return a.at("distanceM") < b.at("distanceM"); });
    if (objects.size() > limit)
        objects.resize(limit);
    Json result = {{"objects", std::move(objects)}};
    const bool requestedAudit = request.value("roadAudit", false);
    if (requestedAudit)
        result["roadAudit"] = auditRoads(*game.city, here, radius, limit);
    const auto& graph = game.city->graph;
    vector<Json> lines;
    std::unordered_set<int> seenStops;
    graph.stopGrid.visit(here, radius, [&](int index) {
        const bool first = seenStops.insert(index).second;
        if (!first)
            return;
        const auto& stop = graph.stops[index];
        const auto delta = stop.line - here;
        const auto gap = length(delta);
        if (gap > radius)
            return;
        constexpr const char* phases[] = {"green", "yellow", "red"};
        const auto* light =
            stop.signal < 0 ? "stop" : phases[int(graph.signals[stop.signal].lamp(stop.dir, game.seconds))];
        lines.push_back({{"id", index},
                         {"signalId", stop.signal},
                         {"point", geodetic(xyz(stop.line, game.city->surfaceHeight(stop.line)))},
                         {"distanceM", rounded(gap)},
                         {"forwardM", rounded(dot(delta, facing))},
                         {"leftM", rounded(dot(delta, left(facing)))},
                         {"bearing", rounded(std::fmod(540. - yawOf(stop.dir) / rad, 360.))},
                         {"light", light},
                         {"widthM", rounded(stop.width)},
                         {"mandatory", stop.mandatory}});
    });
    std::stable_sort(lines.begin(), lines.end(),
                     [](const Json& a, const Json& b) { return a.at("distanceM") < b.at("distanceM"); });
    if (lines.size() > limit)
        lines.resize(limit);
    result["stops"] = std::move(lines);
    const auto match =
        graph.locate(here, 24, facing, game.driver.car.height, false, game.walking ? 0 : game.driver.layer);
    if (match) {
        const auto& road = graph.roads[match.step.edge];
        result["lane"] = {{"roadId", match.step.edge},
                          {"widthM", road.width},
                          {"fitted", road.fitted},
                          {"underpass", road.underpass},
                          {"shiftM", rounded(road.fitShift * match.step.sign)},
                          {"medianM", rounded(road.median)},
                          {"forward", road.lanes(match.step.sign)},
                          {"opposing", road.lanes(-match.step.sign)},
                          {"leftOfCenterM", match.side},
                          {"laneCenterM", road.laneOffset(match.step.sign)},
                          {"noUturn", road.inForce(rules::noUturnCode, game.ruleClock())},
                          {"closed", road.closed()},
                          {"closureKind", road.closure},
                          {"roadEndM", road.length() - match.along}};
    }
    auto path = Json::array();
    const auto& guide = game.guide;
    for (size_t j = 0; j < guide.route.path.size() && path.size() < limit; ++j) {
        const float ahead = guide.route.at[j] - guide.along;
        if (ahead < -2 || ahead > radius)
            continue;
        const auto p = guide.route.path[j];
        path.push_back({{"aheadM", rounded(ahead)}, {"x", rounded(p.x)}, {"z", rounded(p.z)}});
    }
    if (request.contains("sectionM")) {
        const auto p = here + facing * request.at("sectionM").get<float>();
        auto samples = Json::array();
        for (int offset = -30; offset <= 30; offset++) {
            const auto q = p + left(facing) * offset;
            const auto surface = game.city->surfaceAt(q);
            const auto* name = surfaceName(surface);
            const auto ground = game.city->ground(q);
            const auto nearest = graph.locate(q, 32, facing, ground, false);
            Json row = {{"leftM", offset},
                        {"groundM", rounded(ground)},
                        {"sourceM", rounded(game.city->survey.height(q))},
                        {"roadM", rounded(game.city->roadHeight(q, ground))},
                        {"surface", name}};
            if (nearest) {
                row["roadId"] = nearest.step.edge;
                row["sideM"] = rounded(nearest.side);
                const auto& road = graph.roads[nearest.step.edge];
                row["widthM"] = rounded(road.width);
                row["underpass"] = road.underpass;
                row["covered"] = road.underground;
                row["grade"] = (road.y1 - road.y0) / road.length() * nearest.step.sign;
                row["rimM"] = rounded(game.city->surfaceHeight(q));
                row["inCut"] = game.city->nearCut(q);
                row["fitted"] = road.fitted;
                row["forward"] = road.lanes(nearest.step.sign);
                row["opposing"] = road.lanes(-nearest.step.sign);
                row["shiftM"] = rounded(road.fitShift * nearest.step.sign);
            }
            samples.push_back(std::move(row));
        }
        result["section"] = std::move(samples);
    }
    const bool itinerary = request.value("itinerary", false);
    if (itinerary) {
        auto points = Json::array();
        const auto& r = guide.route;
        const float stride = std::max(1.f, guide.remaining() / std::max(1.f, float(limit) - 1));
        for (size_t n = 0; n < limit && !r.empty(); ++n) {
            const float ahead =
                (n + 1 == limit) ? guide.remaining() : std::min(n * stride, guide.remaining());
            const auto p = r.sample(guide.along + ahead);
            const auto geo = unproject(p);
            points.push_back({{"aheadM", rounded(ahead)},
                              {"x", rounded(p.x)},
                              {"z", rounded(p.z)},
                              {"lat", geo.lat},
                              {"lon", geo.lon}});
            if (ahead >= guide.remaining())
                break;
        }
        result["itinerary"] = std::move(points);
    }
    result["path"] = std::move(path);
    return result;
}
void input(Controls& keys, const Json& request) {
    keys.throttle = request.value("throttle", keys.throttle);
    keys.brake = request.value("brake", keys.brake);
    keys.turn = request.value("steer", keys.turn);
    keys.handbrake = request.value("handbrake", keys.handbrake);
    keys.horn = request.value("horn", keys.horn);
    keys.run = request.value("run", keys.run);
    keys.reverseView = request.value("rear", keys.reverseView);
}
// A step's motion: what a controller's sensors read all through it, in the pad's axes of Tilt.hpp.
std::optional<tilt::Motion> heldMotion(const Json& request) {
    if (!request.contains("motion"))
        return std::nullopt;
    const auto& motion = request.at("motion");
    return tilt::Motion{motion.at("accel").get<tilt::Vec3>(), motion.at("gyro").get<tilt::Vec3>()};
}
// 設定 › コントローラー's ジャイロ操作 with the request's fields over it.
tilt::Settings configuredGyro(tilt::Settings s, const Json& request) {
    s.enabled = request.value("enabled", s.enabled);
    s.invert = request.value("invert", s.invert);
    s.rangeDeg = request.value("rangeDeg", s.rangeDeg);
    // Why not clamp as a save is: a scenario asking for a range there is none of would test another one.
    const bool isInRange = s.rangeDeg == tilt::clampRange(s.rangeDeg);
    if (!isInRange)
        throw Failure("invalid_value", "gyro.rangeDeg is out of RANGES.gyroRangeDeg (padProfile.ts)");
    return s;
}
Json readState(const Json& state, const string& path) {
    try {
        return state.at(Json::json_pointer(path));
    } catch (const Json::exception&) {
        throw Failure("unknown_path", "No such state field " + path);
    }
}
bool matches(const Json& value, const Json& request) {
    const bool same = !request.contains("eq") || value == request.at("eq");
    const bool above = !request.contains("gte") || (value.is_number() && value >= request.at("gte"));
    const bool below = !request.contains("lte") || (value.is_number() && value <= request.at("lte"));
    return same && above && below;
}
string token(const Json& row, const char* key, const string& fallback) {
    if (!row.contains(key) || !row.at(key).is_string())
        return fallback;
    const auto value = row.at(key).get<string>();
    const bool valid =
        value.size() <= 80 && !value.empty() && std::all_of(value.begin(), value.end(), [](unsigned char c) {
            return std::isalnum(c) || c == '-' || c == '_' || c == '.';
        });
    return valid ? value : fallback;
}
} // namespace
namespace {
// The pursuit on the car (Police::Chase): its stage, whether the driver fled and since when, the nearest of
// its units and whether they see the car, the lead and the rest; null when none.
Json pursuitState(const Game& g) {
    const auto& c = g.police.chase;
    if (!c)
        return nullptr;
    float nearest = pursuit::none;
    for (const int id : c->unitIds)
        if (const auto* unit = g.police.unit(id))
            if (const auto* car = Police::carOf(g.traffic, *unit))
                nearest = std::min(nearest, distance(car->pose.p, g.driver.car.p));
    auto guide = Json::array();
    for (const auto& step : g.police.guide) {
        const auto action = guideAction(step.key);
        guide.push_back({{"text", pursuit::text::of(step.key)},
                         {"done", step.done},
                         {"key", action ? Json(string(keyCap(*action, g.prefs.ccd))) : Json(nullptr)}});
    }
    return {{"guide", std::move(guide)},
            {"stage", c->esc.stage},
            {"fleeing", c->esc.fleeing},
            {"elapsedS", rounded(c->esc.elapsed)},
            {"fledS", rounded(c->esc.fledFor)},
            {"nearestM", std::isfinite(nearest) ? Json(rounded(nearest)) : Json(nullptr)},
            {"inSight", c->inSight},
            {"leadId", c->lead},
            {"unitIds", c->unitIds}};
}
// The stop at the roadside (Police::Stop): how the pursuit ended, what the case comes to, how the car was
// stopped, the seconds since and the unit behind; where the scene is, the talk at the window (its step, the
// line and the answers on the panel) and the officer; null when none.
Json stopState(const Game& g) {
    const auto& s = g.police.stop;
    if (!s)
        return nullptr;
    const auto* shown = g.police.dialogue();
    auto choices = Json::array();
    if (shown)
        for (const auto choice : shown->choices)
            choices.push_back({{"id", Police::name(choice)}, {"label", Police::label(choice)}});
    const bool atWindow = s->shot == Police::Shot::window || s->farewell;
    const bool stepShown = atWindow && s->at < s->steps.size();
    auto issues = Json::array();
    for (const auto issue : s->verdict.issues)
        issues.push_back(Police::name(issue));
    const auto& o = s->officer;
    const Json officer = o.state == Police::Officer::State::gone ? Json(nullptr)
                                                                 : Json{{"state", Police::name(o.state)},
                                                                        {"rider", o.rider},
                                                                        {"dress", pursuit::name(o.dress)},
                                                                        {"x", rounded(o.at.x)},
                                                                        {"z", rounded(o.at.z)}};
    const bool polite = pursuit::politeAtWindow(s->verdict, s->windowOpened, s->fled);
    const auto tone = pursuit::toneOf(s->fled, polite);
    const char* waiting = s->waiting == Police::Wait::ticket ? "ticket"
                          : s->waiting == Police::Wait::clip ? "clip"
                                                             : "none";
    return {{"pursuitEnd", Police::name(s->end)},
            {"disposal", Police::name(s->disposal)},
            {"fled", s->fled},
            {"safe", s->verdict.safe},
            {"elapsedS", rounded(s->t)},
            {"unitId", s->unit},
            {"ticketIds", s->records},
            {"phase", Police::name(g.police.phase())},
            {"shot", Police::name(s->shot)},
            {"step", stepShown ? Json(Police::name(s->steps[s->at].id)) : Json(nullptr)},
            {"speaker", s->line.empty() ? Json(nullptr) : Json(s->speaker)},
            {"line", s->line.empty() ? Json(nullptr) : Json(s->line)},
            {"choices", std::move(choices)},
            {"tone", tone == pursuit::Tone::kind    ? "kind"
                     : tone == pursuit::Tone::stern ? "stern"
                                                    : "plain"},
            {"waiting", waiting},
            {"verdict",
             {{"safe", s->verdict.safe},
              {"issues", std::move(issues)},
              {"signalled", s->verdict.signalled},
              {"hazards", s->verdict.hazards},
              {"prompt", s->verdict.prompt},
              {"courtesy", s->verdict.courtesy}}},
            {"officer", officer}};
}
// The sirens heard (Game::sirens): how many sound, how far the nearest is and the pitch it is heard at (the
// sound itself cannot be captured).
Json audioState(const Game& g) {
    const auto heard = g.sirens();
    const auto rotor = g.rotor();
    const Json rotorM = rotor ? Json(rounded(rotor->distance)) : Json(nullptr);
    if (heard.empty())
        return {{"sirens", 0}, {"nearestM", nullptr}, {"hz", nullptr}, {"rotorM", rotorM}};
    return {{"sirens", heard.size()},
            {"nearestM", rounded(heard.front().distance)},
            {"hz", rounded(heard.front().hz)},
            {"rotorM", rotorM}};
}
// The police helicopter (Police::heli): how far it is from where it heads, its height over the ground under
// the car and whether it sees the car; off while it is away.
Json heliState(const Game& g) {
    const auto& h = g.police.heli;
    const bool sees = g.police.chase && g.police.chase->heliSees;
    Json where = nullptr;
    if (h.active()) {
        const auto geo = unproject({h.position.x, h.position.z});
        where = {
            {"x", rounded(h.position.x)}, {"z", rounded(h.position.z)}, {"lat", geo.lat}, {"lon", geo.lon}};
    }
    return {{"state", pursuit::name(h.state)},
            {"at", std::move(where)},
            {"toStationM", h.active() ? Json(rounded(h.toStation())) : Json(nullptr)},
            {"heightM", h.active() ? Json(rounded(h.position.y - h.ground)) : Json(nullptr)},
            {"sees", sees}};
}
// The 検問 (Police::checkpoint): where it stands, how far ahead along the streets it was set up, the patrol
// car across the lane, and its officer; null when none.
Json checkpointState(const Game& g) {
    const auto& c = g.police.checkpoint;
    if (!c)
        return nullptr;
    const Point officer = c->site.officer();
    const auto& site = c->site;
    // capture's views: from a car coming up its lane, and from the kerb before the board.
    const auto geoAt = [](Point p, float h) {
        const auto geo = unproject(p);
        return Json{{"lat", geo.lat}, {"lon", geo.lon}, {"h", h}};
    };
    constexpr float approachM = 40, eyeM = 2.2f, aimM = 1;
    const float lane = site.halfWidth * .5f;
    const auto board =
        std::ranges::find(c->pieces, pursuit::CheckpointPiece::Kind::sign, &pursuit::CheckpointPiece::kind);
    const Point boardAt = board != c->pieces.end() ? board->p : site.point(0, site.halfWidth);
    constexpr float boardBeforeM = 7, boardOutM = 2.5f, boardEyeM = 1.4f;
    Json views = {
        {"approach",
         {{"eye", geoAt(site.point(-approachM, lane), eyeM)}, {"lookAt", geoAt(site.point(0, lane), aimM)}}},
        {"board",
         {{"eye", geoAt(boardAt - site.along * boardBeforeM - left(site.along) * boardOutM, boardEyeM)},
          {"lookAt", geoAt(boardAt, aimM)}}}};
    return {{"x", rounded(c->site.at.x)},
            {"z", rounded(c->site.at.z)},
            {"views", std::move(views)},
            {"aheadM", rounded(c->aheadM)},
            {"halfWidthM", rounded(c->site.halfWidth)},
            {"pieces", c->pieces.size()},
            {"unitId", c->unit ? Json(c->unit) : Json(nullptr)},
            {"officer",
             {{"x", rounded(officer.x)}, {"z", rounded(officer.z)}, {"dress", pursuit::name(c->dress)}}},
            {"inside", c->site.contains(g.driver.car.p)}};
}
// The accident (Game::accident, Emergency.hpp): the seconds left to call 119 (held: a jump put the player far
// off), whether 119 and 110 are called, whether the driver left (ひき逃げ), how far the player is from the
// scene, each called vehicle's way in and the ひき逃げ's chase; null when none.
Json incidentState(const Game& g) {
    if (!g.accident)
        return nullptr;
    const auto& scene = *g.accident;
    const auto geoAt = [&](Point p, float up) {
        const auto geo = unproject(p);
        return Json{{"lat", geo.lat}, {"lon", geo.lon}, {"h", up}};
    };
    const auto way = [&](const Responder& vehicle) -> Json {
        if (!vehicle.shown())
            return nullptr;
        return {{"arrived", vehicle.arrivedAt.has_value()},
                {"leftM", rounded(vehicle.left())},
                {"x", rounded(vehicle.pose.p.x)},
                {"z", rounded(vehicle.pose.p.z)}};
    };
    const auto& h = g.police.hitAndRun;
    const Json chase = h ? Json{{"unitId", h->unit ? Json(h->unit) : Json(nullptr)},
                                {"closeS", rounded(h->closeFor)},
                                {"elapsedS", rounded(g.seconds - h->startedAt)}}
                         : Json(nullptr);
    return {{"secondsLeft", scene.ambulance.called ? Json(nullptr) : Json(scene.secondsLeft(g.seconds))},
            {"held", scene.awaySince.has_value()},
            {"medical", scene.ambulance.called},
            {"police", scene.police.called},
            {"fled", scene.fled},
            {"rescued", scene.rescued},
            {"gapM", rounded(distance(g.position(), scene.at))},
            {"at", geoAt(scene.at, 0)},
            {"ambulance", way(scene.ambulance)},
            {"patrol", way(scene.police)},
            {"chase", chase}};
}
// 放置駐車 (Game::checkParked): what stops the car left behind from standing there, the 駐車監視員's round
// and the seconds until its next part (idle: until they set out), the 確認標章 on the car, and the two in the
// street (those in sight; capture's eye and lookAt take their place) with the camera's flash.
Json parkingState(const Game& g) {
    const auto& patrol = g.parkingPatrol();
    const auto left = patrol.left(g.seconds);
    const auto* seen = g.wardens.get();
    auto pair = Json::array();
    if (seen)
        for (const auto& figure : seen->figures()) {
            if (!figure)
                continue;
            const auto geo = unproject(figure->p);
            pair.push_back({{"x", rounded(figure->p.x)},
                            {"z", rounded(figure->p.z)},
                            {"lat", geo.lat},
                            {"lon", geo.lon},
                            {"heightM", rounded(figure->height)},
                            {"walking", figure->phase.has_value()}});
        }
    const auto ban = g.parkedBan();
    return {{"ban", ban ? Json(lawKey(*ban)) : Json(nullptr)},
            {"patrol", ParkingPatrol::name(patrol.state())},
            {"leftS", left ? Json(rounded(*left)) : Json(nullptr)},
            {"sticker", g.penalty.has_value()},
            {"inSight", pair.size()},
            {"wardens", std::move(pair)},
            {"flash", seen && seen->flash()}};
}
// The story told (Police::Story): its kind, the panel shown (0 first) of how many, its picture and caption,
// and how far through the panel it is (0–1), or null.
Json storyState(const Game& g) {
    const auto& told = g.police.story;
    const auto* panel = told ? told->player.panel() : nullptr;
    if (!panel)
        return nullptr;
    return {{"kind", Police::name(told->kind)},    {"index", told->player.index},
            {"count", told->player.panels.size()}, {"art", pursuit::artName(panel->art)},
            {"caption", g.police.storyCaption()},  {"progress", rounded(told->player.progress())}};
}
// The police units (Police.hpp): where each is, how far from the player's car and how fast; the pursuit and
// the stop on the car, how the last pursuit ended and whether the police deal with the car; the radio's
// panel and the lines waiting, the wait for the identification after a getaway and the sirens, and the story
// told (knowledge/mac-police.md).
Json policeState(const Game& g) {
    auto units = Json::array();
    for (const auto& unit : g.police.units) {
        const auto* car = Police::carOf(g.traffic, unit);
        if (!car)
            continue;
        units.push_back({{"id", unit.car},
                         {"kind", Police::name(unit.kind)},
                         {"state", Police::name(unit.state)},
                         {"x", rounded(car->pose.p.x)},
                         {"z", rounded(car->pose.p.z)},
                         {"gapM", rounded(distance(car->pose.p, g.driver.car.p))},
                         {"speedKmh", rounded(car->speed * 3.6)},
                         {"lights", car->beacons}});
    }
    return {
        {"enabled", g.police.enabled},
        {"units", std::move(units)},
        {"pursuit", pursuitState(g)},
        {"stop", stopState(g)},
        {"story", storyState(g)},
        {"lastEnd", g.police.lastEnd ? Json(Police::name(*g.police.lastEnd)) : Json(nullptr)},
        {"enforcing", g.police.enforcing()},
        {"radio",
         {{"lines", g.police.radioLines},
          {"queued", g.police.chase ? g.police.chase->radio.size() : size_t(0)}}},
        {"identify", g.police.identify ? Json{{"leftS", rounded(g.police.identify->left)}} : Json(nullptr)},
        {"heli", heliState(g)},
        {"checkpoint", checkpointState(g)},
        {"audio", audioState(g)}};
}
// 安全運転支援's notice the HUD shows (shownNotice of Game::notices), null for none.
Json noticeState(const Game& g) {
    const auto* shown = shownNotice(g.notices.list);
    if (!shown)
        return nullptr;
    return {{"kind", shown->kind}, {"text", shown->text}, {"distanceM", rounded(shown->distance, 10)}};
}
// The オービス the City placed (Orbis.cpp): how many, and the nearest to the player's car.
Json orbisState(const Game& g) {
    const auto& plan = g.city->orbis;
    const auto here = g.position();
    const orbis::Site* nearest = nullptr;
    float gap = std::numeric_limits<float>::infinity();
    for (const auto* list : {&plan.fixed, &plan.portable})
        for (const auto& site : *list) {
            const float d = distance(site.line, here);
            if (d >= gap)
                continue;
            gap = d;
            nearest = &site;
        }
    Json near = nullptr;
    if (nearest)
        near = {{"siteId", nearest->id},
                {"kind", orbis::kindName(nearest->kind)},
                {"lanes", nearest->lanes},
                {"limitKmh", nearest->limit},
                {"thresholdKmh", nearest->threshold},
                {"distanceM", rounded(gap)},
                {"bearing", rounded(orbis::bearingOf(nearest->travel))},
                {"expressway", nearest->expressway}};
    // The day's photos and the last (Game::photograph), and the newest strobe still lit.
    const auto& watch = g.orbisWatch;
    Json last = nullptr;
    if (watch.last)
        last = {{"siteId", watch.last->site},    {"kind", orbis::kindName(watch.last->kind)},
                {"lane", watch.last->lane},      {"speedKmh", rounded(watch.last->kmh)},
                {"limitKmh", watch.last->limit}, {"seconds", rounded(watch.last->at)}};
    Json flash = nullptr;
    if (!watch.flashes.empty())
        if (const auto t = g.orbisFlash(watch.flashes.back().site, watch.flashes.back().lane))
            flash = rounded(*t);
    return {
        {"fixed", plan.fixed.size()},       {"signs", plan.warnings.size()},
        {"portable", plan.portable.size()}, {"day", plan.day ? Json(formatDate(*plan.day)) : Json(nullptr)},
        {"nearest", std::move(near)},       {"shots", watch.shots},
        {"lastShot", std::move(last)},      {"flash", std::move(flash)}};
}
// inspect orbis: every device and 予告看板 of the City within `radius` of the car (all of them without one),
// nearest first, at most `limit` of each.
Json inspectOrbis(const City& city, Point here, const Json& request) {
    const float radius = request.value("radius", std::numeric_limits<float>::infinity());
    const size_t limit = request.value("limit", 30u);
    const auto nearestFirst = [](const Json& a, const Json& b) {
        return a.at("distanceM") < b.at("distanceM");
    };
    auto sites = Json::array();
    const auto& fixed = city.orbis.fixed;
    for (const auto* list : {&fixed, &city.orbis.portable})
        for (const auto& site : *list) {
            const float gap = distance(site.line, here);
            if (gap > radius)
                continue;
            const Geo geo = unproject(site.line);
            // The posts the layout stood for it: its index in `fixed`, then `portable` (Orbis.hpp
            // Post::site).
            auto poles = Json::array();
            const bool isFixed = list == &fixed;
            const auto index = size_t(&site - list->data()) + (isFixed ? 0 : fixed.size());
            for (const auto& post : city.orbis.layout.posts) {
                const bool isOwn = post.site == index;
                if (!isOwn)
                    continue;
                const Geo foot = unproject(post.p);
                poles.push_back({{"lat", foot.lat},
                                 {"lon", foot.lon},
                                 {"baseM", rounded(post.foot)},
                                 {"topM", rounded(post.top)}});
            }
            const bool hasBeam = site.kind == orbis::Kind::Gantry;
            Json stand = nullptr;
            if (site.stand) {
                const Geo at = unproject(*site.stand);
                const auto foot = std::ranges::find_if(
                    city.orbis.layout.posts, [&](const orbis::Post& post) { return post.site == index; });
                const float base = foot != city.orbis.layout.posts.end() ? foot->foot : site.y;
                stand = {{"lat", at.lat}, {"lon", at.lon}, {"baseM", rounded(base)}};
            }
            sites.push_back(
                {{"siteId", site.id},
                 {"kind", orbis::kindName(site.kind)},
                 {"lanes", site.lanes},
                 {"limitKmh", site.limit},
                 {"thresholdKmh", site.threshold},
                 {"expressway", site.expressway},
                 {"layer", site.layer},
                 {"lat", geo.lat},
                 {"lon", geo.lon},
                 {"bearing", rounded(orbis::bearingOf(site.travel))},
                 {"kerbM", rounded(site.kerb)},
                 {"laneEdgeM", rounded(site.laneEdge)},
                 {"laneWidthM", rounded(site.laneWidth)},
                 {"origin", site.origin},
                 {"stand", std::move(stand)},
                 {"poles", std::move(poles)},
                 {"beamLengthM", hasBeam ? Json(rounded(orbis::beamLength(site))) : Json(nullptr)},
                 {"distanceM", rounded(gap)}});
        }
    auto signs = Json::array();
    for (const auto& sign : city.orbis.warnings) {
        const float gap = distance(sign.p, here);
        if (gap > radius)
            continue;
        const Geo geo = unproject(sign.p);
        signs.push_back({{"siteId", sign.id},
                         {"lat", geo.lat},
                         {"lon", geo.lon},
                         {"bearing", rounded(orbis::bearingOf(sign.travel))},
                         {"beforeM", rounded(sign.before)},
                         {"distanceM", rounded(gap)}});
    }
    for (auto* list : {&sites, &signs}) {
        std::stable_sort(list->begin(), list->end(), nearestFirst);
        if (list->size() > limit)
            list->erase(list->begin() + std::ptrdiff_t(limit), list->end());
    }
    return {{"sites", std::move(sites)}, {"signs", std::move(signs)}};
}
// The licence (main.ts prior and suspendedDays) and the 行政処分 the points stand at now, with the days
// ended in this run (Game::days).
Json licenceState(const Game& g) {
    const auto standing = decideSanction(g.record.points, g.record.prior);
    return {{"prior", g.record.prior},
            {"suspendedDays", g.record.suspendedDays},
            {"day", g.days},
            {"standing", sanctionName(standing.kind)}};
}
// 1 日の終わり while it is shown: the pending 処分 (days after the 講習 once taken), else null.
Json dayEndState(const Game& g) {
    if (g.screen != Screen::DayEnd)
        return nullptr;
    const auto& p = g.pending;
    return {{"kind", sanctionName(p.kind)},
            {"days", p.days},
            {"shortened", p.shortened},
            {"years", p.years},
            {"courseTaken", g.courseTaken}};
}
// 違反の記録 while it is shown: how many records, how many of them from earlier runs, the index of the first
// card and the cards on the page; null on every other screen.
Json reviewState(const Game& g) {
    if (g.screen != Screen::Review)
        return nullptr;
    const auto all = g.records();
    const int earlier = fromEarlierRuns(all);
    auto cards = Json::array();
    const int last = std::min(int(all.size()), g.selected + Game::reviewCards);
    for (int i = g.selected; i < last; ++i) {
        const auto& t = all[size_t(i)];
        const string limitKind = limitKindName(t);
        cards.push_back({{"key", t.key},
                         {"name", t.name},
                         {"kind", lawKey(t.kind)},
                         {"article", t.article},
                         {"points", t.points},
                         {"fine", t.fine},
                         {"criminal", t.criminal},
                         {"status", statusName(t.status)},
                         {"by", detectorName(t.by)},
                         {"clock", t.clock},
                         {"place", t.place},
                         {"speedKmh", rounded(t.speedKmh)},
                         {"limit", t.limit},
                         {"limitKind", limitKind.empty() ? Json(nullptr) : Json(limitKind)},
                         {"detail", t.detail},
                         {"snapshot", t.snapshot},
                         {"replayable", g.replayable(t)},
                         {"ticketable", g.ticketOffered(t)}});
    }
    return {
        {"total", all.size()}, {"earlier", earlier}, {"first", g.selected}, {"records", std::move(cards)}};
}
// 交通切符 while it is shown: 赤 or 青, its number, the totals (no fine on a 赤切符), whether it must be
// taken, the part in view, the 14 rows of 反則行為の種別 and the records' lines; null on every other screen.
Json ticketState(const Game& g) {
    if (g.screen != Screen::Ticket)
        return nullptr;
    const auto sheet = buildTicket(g.ticketView.records);
    auto rows = Json::array();
    for (const auto& row : sheet.rows)
        rows.push_back(
            {{"code", row.code}, {"label", row.label}, {"checked", row.checked}, {"note", row.note}});
    auto items = Json::array();
    for (const auto& item : sheet.items)
        items.push_back({{"name", item.name},
                         {"article", item.article},
                         {"points", item.points},
                         {"fine", item.fine ? Json(*item.fine) : Json(nullptr)}});
    return {{"red", sheet.red},
            {"number", sheet.number},
            {"totalPoints", sheet.totalPoints},
            {"totalFine", sheet.totalFine ? Json(*sheet.totalFine) : Json(nullptr)},
            {"mustAccept", g.ticketView.mustAccept},
            {"part", g.ticketView.part},
            {"stops", g.ticketView.stops.size()},
            {"offset", g.ticketView.stops.empty() ? 0.f : g.ticketView.stops[size_t(g.ticketView.part)]},
            {"clock", sheet.clock},
            {"place", sheet.place},
            {"rows", std::move(rows)},
            {"items", std::move(items)}};
}
// The 判子: how many this run stamped, how many are on the screen, and the newest of them.
Json stampState(const Game& g) {
    Json last = nullptr;
    const bool shown = !g.stamps.empty();
    if (shown) {
        const auto& s = g.stamps.back();
        const auto place = stampPlace(s.index);
        last = {{"text", s.main},
                {"sub", s.sub},
                {"severe", s.severe},
                {"ageS", rounded(g.menuTime - s.born)},
                {"dx", place.dx},
                {"dy", place.dy},
                {"angleDeg", place.angleDeg}};
    }
    return {{"count", g.stampCount}, {"live", g.stamps.size()}, {"last", std::move(last)}};
}
} // namespace
Json Automation::state() const {
    const auto& g = *game;
    const auto& d = g.driver;
    const auto& keys = g.keys;
    const auto pos = g.position();
    const Geo geo = unproject(pos);
    const auto now = g.moment();
    // The last picture's counts are of the style it drew: once the style has changed since (configure, the
    // action ground, the toolbar's 地面), none are of the style asked for until the next picture.
    const bool groundSettled = groundLayer.style() == g.groundStyle;
    Json lastTicket = nullptr;
    const bool issued = !g.tickets.empty();
    if (issued) {
        const auto& ticket = g.tickets.back();
        lastTicket = {{"name", ticket.name},
                      {"seconds", rounded(ticket.seconds)},
                      {"speedKmh", rounded(ticket.speedKmh)},
                      {"points", ticket.points},
                      {"fine", ticket.fine},
                      {"kind", lawKey(ticket.kind)},
                      {"article", ticket.article},
                      {"criminal", ticket.criminal},
                      {"id", ticket.id},
                      {"key", ticket.key},
                      {"status", statusName(ticket.status)},
                      {"by", detectorName(ticket.by)}};
    }
    const auto bearing = std::fmod(540. - yawOf(g.direction()) / rad, 360.);
    auto wheels = Json::array();
    for (const auto& wheel : d.car.wheels)
        wheels.push_back({{"steerRad", rounded(wheel.steer, 10000)},
                          {"spinRad", rounded(wheel.spin, 10000)},
                          {"compressionM", rounded(wheel.compression, 10000)}});
    const auto choice = g.typing() && g.rows()      ? g.item(g.selected).name
                        : g.screen == Screen::Title ? catalog.starts.at(g.start).name
                                                    : "";
    return {{"tick", g.ticks},
            {"seconds", double(g.ticks) / Game::frequency},
            {"screen", screens[int(g.screen)]},
            {"speedKmh", rounded(d.speed * 3.6)},
            {"distanceM", rounded(g.dayDistance)},
            {"position",
             {{"lat", geo.lat},
              {"lon", geo.lon},
              {"x", rounded(pos.x)},
              {"z", rounded(pos.z)},
              {"y", rounded(g.walking ? city->surfaceHeight(pos) : d.car.height)},
              {"bearing", rounded(bearing)},
              {"town", g.address}}},
            {"road",
             {{"name", g.street},
              {"limitKmh", g.limit},
              {"deck", g.deck},
              {"xid", g.deckId.empty() ? Json(nullptr) : Json(g.deckId)},
              {"structure", structures[size_t(g.form)]},
              {"underpass", g.underpass},
              {"streetBridge", g.streetBridge},
              {"posted", g.posted},
              {"crosswalkGapM", rounded(city->crossingGap(pos))}}},
            {"driver",
             {{"engine", d.engine},
              {"belt", d.belt},
              {"walking", g.walking},
              {"taxi", g.inTaxi()},
              {"autopilot", g.automatic},
              {"deckHold", holdName(g.deckHold) ? Json(holdName(g.deckHold)) : Json(nullptr)},
              {"camera", cameras[g.camera]},
              {"steer", rounded(d.steering)},
              {"physics",
               {{"massKg", d.mass()},
                {"occupants", d.occupants},
                {"groundMps", rounded(d.groundSpeed())},
                {"reversing", d.reversing},
                {"lateralMps", rounded(d.lateralSpeed)},
                {"yawRateRadS", rounded(d.yawRate, 10000)},
                {"longitudinalMps2", rounded(d.longitudinalAccel)},
                {"lateralMps2", rounded(d.lateralAccel)},
                {"grade", rounded(d.grade, 10000)},
                {"crossSlope", rounded(d.bank, 10000)},
                {"verticalMps", rounded(d.verticalSpeed)},
                {"wheels", std::move(wheels)},
                {"steerRad", rounded(d.car.steer, 10000)},
                {"pitchRad", rounded(d.car.pitch, 10000)},
                {"rollRad", rounded(d.car.roll, 10000)},
                {"braking", d.braking}}},
              {"lights", d.lights},
              {"highBeam", d.high},
              {"headlights",
               d.illuminated(now.hour, g.prefs.rain(g.environment.weather), g.form == RoadForm::Tunnel)},
              {"indicator", d.indicator},
              {"hazards", d.hazards},
              {"wipers", d.wipers}}},
            {"navigation",
             {{"target", g.mission ? g.mission->destination.name : ""},
              {"turn", g.nav.text},
              {"turnM", rounded(g.nav.distance)},
              {"remainingM", rounded(g.nav.remaining)},
              {"leftSeconds", rounded(g.leftTime())},
              {"notice", noticeState(g)}}},
            {"signal", nextLight(g)},
            {"traffic", {{"cars", g.traffic.cars.size()}, {"pedestrians", g.traffic.people.size()}}},
            {"police", policeState(g)},
            {"orbis", orbisState(g)},
            {"weekday", now.weekday},
            {"date", formatDate(now.date)},
            {"dayOfYear", int(season::dayOfYear(now.date))},
            {"online", city->survey.online()},
            {"weather", skies[g.prefs.weather]},
            {"ground",
             {{"style", ground::name(g.groundStyle)},
              {"chunks", groundSettled ? groundShown.chunks : 0},
              {"tiles", groundSettled ? groundShown.tiles : 0},
              {"missing", groundSettled ? groundShown.missing : 0}}},
            {"rainMmH", rounded(g.prefs.rainMmH(g.environment.weather))},
            {"hour", rounded(now.hour)},
            {"water",
             {{"tideM", rounded(g.tideNow())},
              {"source", g.tideOverride               ? "fixed"
                         : g.tides.has(now.date.year) ? "table"
                                                      : "mean"}}},
            {"menu",
             {{"index", g.screen == Screen::Title ? g.start : g.selected},
              {"count", g.rows()},
              {"query", g.typing() ? g.query : ""},
              {"selection", choice}}},
            {"options",
             {{"rules", g.prefs.rules},
              {"traffic", g.prefs.traffic},
              {"hud", g.prefs.hud},
              {"paint", g.prefs.paint},
              {"rainGlass", g.prefs.rainGlass()},
              {"bloom", optics::bloomMode(g.prefs.bloom()).name},
              {"motionBlur", optics::blurMode(g.prefs.motionBlur).name},
              {"lensFlare", optics::flareMode(g.prefs.lensFlare).name},
              {"farLights", far::mode(g.prefs.farLights).name},
              {"toolbar", g.prefs.toolbar},
              {"graphics", graphicsState(g)}}},
            {"toolbar", toolbarState(g, width, height)},
            {"expressway", gatesState(g)},
            {"glass", glassState(g.glassRain)},
            {"charm", charmState(g)},
            {"gyro", gyroState(g)},
            {"optics", opticsState(g)},
            {"farLights", farLightsState(g)},
            {"inputs",
             {{"throttle", keys.throttle},
              {"brake", keys.brake},
              {"steer", keys.turn},
              {"rear", keys.reverseView},
              {"handbrake", keys.handbrake},
              {"horn", keys.horn},
              {"run", keys.run}}},
            {"accident", bool(g.accident)},
            {"incident", incidentState(g)},
            {"parking", parkingState(g)},
            {"tripCount", g.record.trips},
            {"score", g.record.score},
            {"points", g.record.points},
            {"fines", g.record.fines},
            {"violations", g.tickets.size()},
            {"lastViolation", issued ? g.tickets.back().name : ""},
            {"lastTicket", std::move(lastTicket)},
            {"uncaught", g.uncaught()},
            {"pendingPoints", g.pendingPoints()},
            {"stamp", stampState(g)},
            {"licence", licenceState(g)},
            {"dayEnd", dayEndState(g)},
            {"review", reviewState(g)},
            {"ticket", ticketState(g)},
            {"advice", g.screen == Screen::DayEnd ? Json(g.advice()) : Json(nullptr)},
            {"notice", g.noticeTime > 0 ? g.notice : ""},
            {"map", mapState()},
            {"arrival", g.arrived ? Json{{"place", g.arrived->place},
                                         {"landing", landingName(g.arrived->landing)},
                                         {"lane", g.arrived->rightLane ? "right" : "left"}}
                                  : Json(nullptr)}};
}
Json Automation::policeCommand(const Json& request) {
    auto& g = *game;
    if (request.value("clear", false)) {
        g.police.callOff(g);
        return Json::object();
    }
    // A unit that sees the car witnesses a violation of the kind (main.ts debug pursuit start): booked as
    // the game books it, so the pursuit begins as in play.
    if (request.contains("witness")) {
        const auto kind = lawKind(request.at("witness").get<string>());
        if (!kind)
            throw Failure("invalid_value", "witness needs a VIOLATIONS key of src/game/traffic.ts");
        const auto id = g.police.witness(g, *kind);
        if (!id)
            throw Failure("police_no_witness", "No police unit sees the car (or the police are off)");
        return {{"ticketId", *id}};
    }
    // The pursuit jumped on as if the driver had fled this long, the stop check held DEBUG_HOLD_S
    // (pursuitDirector.debugAdvance); or ended now one way (debugEnd).
    if (request.contains("advance")) {
        if (!g.police.advance(g, request.at("advance").get<double>()))
            throw Failure("police_no_pursuit", "No pursuit to advance");
        return Json::object();
    }
    // A story on its own (pursuitDirector.debugStory): the last records told, nothing following it.
    if (request.contains("story")) {
        const auto kind = Police::storyNamed(request.at("story").get<string>());
        if (!kind)
            throw Failure("invalid_value",
                          "story needs redSummons, voluntary, arrest, laterVisit or laterArrest");
        g.police.debugStory(g, *kind);
        return Json::object();
    }
    // The identification after a getaway now (pursuitDirector.debugIdentifyNow): it settles on the next step.
    if (request.value("identify", false)) {
        if (!g.police.identifyNow())
            throw Failure("police_no_identify", "No identification waits (no getaway)");
        return Json::object();
    }
    if (request.contains("end")) {
        const auto how = Police::endNamed(request.at("end").get<string>());
        if (!how)
            throw Failure("invalid_value",
                          "end needs pulledOver, gaveUp, boxedIn, crashed, checkpoint or escaped");
        if (!g.police.end(g, *how))
            throw Failure("police_no_pursuit", "No pursuit to end");
        return Json::object();
    }
    const auto kind = Police::kindNamed(request.value("spawn", ""));
    if (!kind)
        throw Failure(
            "invalid_value",
            "police needs spawn (patrol, unmarked or shirobai), witness, advance, end, identify, story "
            "or clear");
    constexpr float defaultBehindM = 30;
    const float offset = request.contains("aheadM") ? request.at("aheadM").get<float>()
                                                    : -request.value("behindM", defaultBehindM);
    const auto id = g.placePolice(*kind, offset, request.value("lights", false));
    if (!id)
        throw Failure("police_no_spot", "No clear spot on the player's lane there");
    return {{"unitId", *id}};
}
Json Automation::mapState() const {
    const auto& g = *game;
    const auto& m = g.mapScreen;
    const bool shown = g.onAtlas();
    auto results = Json::array();
    for (const int i : m.results)
        results.push_back(m.places.at(i).name);
    const auto* chosen = shown && m.chosen ? &*m.chosen : nullptr;
    return {
        {"kind", !shown                         ? ""
                 : g.screen == Screen::StartMap ? "start"
                                                : "wide"},
        {"lat", shown ? m.view.lat : 0.},
        {"lon", shown ? m.view.lon : 0.},
        {"zoom", shown ? rounded(m.view.zoom, 1e6) : 0.},
        {"chosenName", chosen ? chosen->name : ""},
        {"chosenKind", chosen ? chosen->kind : ""},
        {"chosenLat", chosen ? chosen->lat : 0.},
        {"chosenLon", chosen ? chosen->lon : 0.},
        {"message", shown ? m.message : ""},
        {"results", std::move(results)},
        {"spots", shown ? g.mapSpotsShown() : 0},
        {"tiles", {{"visible", mapTiles.visible}, {"loaded", mapTiles.loaded}, {"failed", mapTiles.failed}}},
        {"searching", shown && m.searching}};
}

Automation::Automation(const Catalog& source, TestOptions settings)
    : catalog(source), options(std::move(settings)), schemas(catalog.root / "schemas") {
    options.output = fs::absolute(options.output).lexically_normal() / Trace::id();
    if (options.online || !options.tiles.empty()) {
        stream = std::make_unique<Stream>(catalog, options.tiles, !options.online);
        tiles = std::make_unique<AtlasTiles>(options.tiles, !options.online);
        ui.tiles = tiles.get();
    }
    reset();
    if (options.window) {
        prepareRenderer();
        window = std::make_unique<TestWindow>(*renderer);
        display();
    }
}
Automation::~Automation() = default;
std::unique_ptr<City> Automation::load(Point p, const Moment& when, bool requireGround) {
    const TraceSpan region("region");
    Survey data;
    if (stream)
        data = stream->load(p);
    auto next = std::make_unique<City>(catalog, p, std::move(data), when.minutes(), when.weekday, when.date);
    if (requireGround && !next->spawn(p))
        throw Failure("no_road", "No driveable road at that location");
    return next;
}
void Automation::reset() {
    // A new game's moment: the fixed day at the 昼 preset (13:00 on Monday 2026-06-15).
    auto next = load({}, Moment{});
    auto initial = std::make_unique<Game>(catalog, *next);
    initial->streamingOverride = bool(stream);
    initial->prefs.muted = true;
    initial->prefs.speech = false;
    // No photo unless asked for (configure ground): the saved recordings and the view tables were made
    // without one, and they keep drawing as they did.
    initial->groundStyle = ground::Style::None;
    // 違反の瞬間の画面 only in a session with a window (--serve --window, to look at as the desktop's): into
    // the session's own output folder, never the player's. Why none without one: a scenario's state
    // would then hold whether a picture was written, which its replay would not repeat.
    if (options.window)
        initial->shotFolder = options.output / "shots";
    groundLayer = {};
    groundShown = {};
    scene.reset();
    ui.forgetGame();
    game = std::move(initial);
    city = std::move(next);
    matchLaunch();
}
void Automation::sync() {
    auto& g = *game;
    // Interactive time and online toggles must not introduce wall time or downloads into a recording.
    if (g.prefs.moment == 4)
        g.prefs.moment = 0;
    if (g.prefs.weather == 3)
        g.prefs.weather = 0;
    const bool moving = distance(g.position(), city->center) > 300;
    // A new game day (翌日へ) moves the 可搬式 units (orbis.ts followDay): the City is built again for it, as
    // the desktop's is when its date changes (Platform.cpp changeTime).
    const bool isNewDay = city->orbis.day && *city->orbis.day != g.moment().date;
    if (!g.relocation && !g.refresh && !moving && !isNewDay)
        return;
    const bool relocate = g.relocation.has_value();
    // Lighting and weekday changes reuse the same survey. Recentring on the parked car can
    // otherwise change the set of PLATEAU tiles required to replay an identical camera.
    const auto p = relocate ? g.relocation->p : moving ? g.position() : city->center;
    try {
        // A relocation must have the landing it will make (a spot's deck or ramp, else a street).
        auto next = load(p, g.moment(), !relocate);
        if (relocate && !g.arrivalFor(*next, *g.relocation).match)
            throw Failure("no_road", "No driveable road at that location");
        // Why not with the native streets too: the drives recorded on them keep their lights.
        if (web::enabled())
            next->graph.keepLights(city->graph);
        g.changeCity(*next, relocate);
        city = std::move(next);
        scene.reset();
        g.refresh = false;
    } catch (...) {
        g.relocation.reset();
        g.warpSpan.reset();
        if (relocate)
            g.dropStart(p);
        throw;
    }
}
void Automation::matchLaunch() {
    if (!renderer)
        return;
    for (int i = 0; i < graphics::itemCount; ++i)
        if (graphics::items[i].restart)
            game->graphicsLoaded.choice[i] = rendererGraphics.choice[i];
}
void Automation::prepareRenderer() {
    // Without a window the next picture may come from a new renderer, as a relaunch would give: a
    // scenario can then capture アンチエイリアス off in the same run. A window's TestWindow holds the
    // renderer, so there the row waits for the next launch as on the desktop (restartRequired).
    const auto& wanted = game->prefs.graphics;
    const bool relaunch = renderer && !window && antialiasOn(rendererGraphics) != antialiasOn(wanted);
    if (relaunch) {
        renderer->wait();
        // The scene's buffers were made for the old renderer's device and materials, and so were the
        // photos' textures: the layer asks for every chunk again.
        scene.reset();
        renderer.reset();
        groundLayer = {};
        groundShown = {};
    }
    const bool upload = !renderer || !scene || scene->coverage.empty();
    if (!renderer) {
        renderer = std::make_unique<Renderer>(catalog, RenderMode::Auto, antialiasOn(wanted));
        rendererGraphics = wanted;
    }
    matchLaunch();
    // Only here: a run without pictures never asks for the far ground.
    const auto ground = upload && stream ? stream->far(city->center) : nullptr;
    // The skyline stands in the ground's thin haze: none is gathered without it.
    const auto skyline = ground ? stream->skyline(city->center) : nullptr;
    // A scene built for an audit has no rim to meet the far ground at.
    const bool lacksRim = upload && scene && ground;
    if (lacksRim)
        scene.reset();
    if (!scene)
        scene = std::make_unique<Scene>(*city, catalog, renderer->materials(), Scene::Usage::Render, ground,
                                        skyline);
    if (upload) {
        scene->prepareLighting(*city, catalog);
        renderer->setScene(*scene);
    }
    game->environment.hardware =
        renderer->deviceName() + "  /  " + (renderer->backend() == "metal4" ? "Metal 4" : "Metal");
}
void Automation::shoot() {
    if (game->shotsDue.empty())
        return;
    prepareRenderer();
    const auto frame = game->frame();
    syncGround(frame.camera.eye);
    // At the size the window draws (display() reads it the same way). Why not fullHD always: at any other
    // resolution the renderer's targets and the window's drawable would be made for 1080p and then again for
    // the window on the next frame, which keepShots draws at the window's size to avoid.
    int w = fullHD.width, h = fullHD.height;
    if (window)
        std::tie(w, h) = window->size(renderTarget(game->prefs.graphics));
    keepShots(*renderer, *scene, *game, frame, w, h, darkroom);
    // Waited for, unlike the desktop: the answer's state tells whether a record has its picture.
    for (const auto& done : darkroom.finish())
        tellPicture(*game, done, true);
}
void Automation::display() {
    if (!window || done)
        return;
    if (!window->poll()) {
        done = true;
        return;
    }
    const auto [w, h] = window->size(renderTarget(game->prefs.graphics));
    if (!dirty && w == width && h == height)
        return;
    width = w;
    height = h;
    prepareRenderer();
    const auto frame = game->frame();
    syncGround(frame.camera.eye);
    const auto hud = renderer->hud(ui, *game, w, h);
    renderer->draw(*scene, *city, frame, w, h, &hud);
    dirty = false;
}
void Automation::syncGround(F3 eye) {
    // The game's clock, not the wall's: a chunk that came without a tile is asked for again a minute of
    // the game later, in a replay as in the recording.
    const double now = double(game->ticks) / Game::frequency;
    groundShown = settleGround(*renderer, groundLayer, stream.get(), {eye.x, eye.z}, game->groundStyle,
                               rules::ground::maxZoom[ground::drawnView], now);
    game->environment.groundPhoto = std::any_of(groundShown.handles.begin(), groundShown.handles.end(),
                                                [](const ground::Handle& h) { return bool(h); });
}
namespace {
photo::Look lookOf(const Json& photo) {
    const Json given = photo.value("look", Json::object());
    photo::Look look;
    look.exposure = given.value("exposure", look.exposure);
    look.warmth = given.value("warmth", look.warmth);
    look.noise = given.value("noise", look.noise);
    look.tilt = given.value("tilt", look.tilt);
    look.barrel = given.value("barrel", look.barrel);
    look.blur = given.value("blur", look.blur);
    look.streak = given.value("streak", look.streak);
    look.seed = given.value("seed", look.seed);
    look.stamp = given.value("stamp", look.stamp);
    return look;
}
// The frame drawn, developed into the photo asked for and written as the Web's JPEG: `image` becomes the
// photo. Here and not in the darkroom: the answer names the file and tells what became of it.
Json developPhoto(Picture& image, const Json& request, const photo::PhotoSize& size, const fs::path& path) {
    const auto began = Clock::now();
    const auto since = [](Clock::time_point from) {
        return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - from).count();
    };
    auto photo = photo::develop(image, size.width, size.height, lookOf(request));
    const auto developUs = since(began);
    image = std::move(photo.picture);
    const auto encoding = Clock::now();
    const auto bytes = encodeImage(image, true, float(photo::quality));
    writeWhole(path, bytes);
    const Json result = {{"aspect", request.at("aspect")},
                         {"sourceWidth", size.frameWidth},
                         {"sourceHeight", size.frameHeight},
                         {"meanLuma", rounded(photo.tone.mean, 1e6)},
                         {"meanOut", rounded(photo::toneOf(image, {}).mean, 1e6)},
                         {"autoExposure", rounded(photo.tone.automatic, 1e6)},
                         {"gain", rounded(photo.tone.green, 1e6)},
                         {"grain", rounded(photo.tone.grain, 1e6)},
                         {"seedAfter", photo.seedAfter},
                         {"developUs", developUs},
                         {"encodeUs", since(encoding)},
                         {"bytes", bytes.size()}};
    Json line = result;
    line.update({{"path", path.string()},
                 {"width", image.width},
                 {"height", image.height},
                 {"durationUs", since(began)}});
    log("photo_developed", line);
    return result;
}
} // namespace
Json Automation::capture(const Json& request) {
    const TraceSpan span("capture");
    const bool isPhoto = request.contains("photo");
    // A photo has the sizes of its aspect, and no poster's phone shows this game's HUD.
    const bool isAtOdds =
        isPhoto && (request.contains("width") || request.contains("height") || request.value("hud", false));
    if (isAtOdds)
        throw Failure("invalid_photo", "photo takes its size from its aspect and no hud");
    photo::PhotoSize size{};
    if (isPhoto)
        size = photo::photoSize(request.at("photo").at("aspect").get<string>());
    const int w = isPhoto ? size.frameWidth : request.value("width", fullHD.width),
              h = isPhoto ? size.frameHeight : request.value("height", fullHD.height);
    auto frame = game->frame();
    // The Web's photo is of the street alone (witnessShot.ts draw): none of the screen's street passes.
    if (isPhoto) {
        frame.blurOn = false;
        frame.effects.bloom = optics::bloomIndex("off");
        frame.effects.lensFlare = optics::flareIndex("off");
    }
    Json view;
    try {
        // The photo's size and not the larger frame's: the probes' pixels are the answered picture's.
        view = frameView(frame, *city, isPhoto ? size.width : w, isPhoto ? size.height : h, request);
    } catch (const std::invalid_argument& e) {
        throw Failure("invalid_view", e.what());
    }
    prepareRenderer();
    // Round the eye of this picture (its view's, when it has one), not the car.
    syncGround(frame.camera.eye);
    // The map is laid out at this capture's size and its tiles are in before the HUD is drawn, so a
    // replay draws what the recording drew.
    layMap(w, h);
    const bool show = request.value("hud", !isPhoto && !request.contains("view"));
    Hud hud;
    if (show)
        hud = renderer->hud(ui, *game, w, h);
    auto image = renderer->draw(*scene, *city, frame, w, h, show ? &hud : nullptr, true);
    if (!image)
        throw Failure("empty_capture", "No rendered Metal frame");
    const string base = std::to_string(++shots) + "-" + request.value("name", "frame");
    const auto path = options.output / (base + (isPhoto ? ".jpg" : ".png")),
               metadata = options.output / (base + ".json");
    Json developed;
    if (isPhoto)
        developed = developPhoto(image, request.at("photo"), size, path);
    else
        writeImage(path, image);
    const auto& stats = renderer->captureStats();
    log("captured", {{"path", path.string()},
                     {"width", image.width},
                     {"height", image.height},
                     {"gameTime", game->seconds},
                     {"backend", renderer->backend()},
                     {"gpuMs", stats.gpuMs},
                     {"triangles", stats.triangles}});
    Json result = {{"path", path.string()},         {"metadata", metadata.string()},
                   {"width", image.width},          {"height", image.height},
                   {"gpu", renderer->deviceName()}, {"render", renderer->captureReport()},
                   {"view", std::move(view)},       {"captureSpanId", Trace::current().spanId}};
    if (isPhoto)
        result["photo"] = std::move(developed);
    if (request.contains("measure"))
        result["measures"] = measures(image, request);
    return result;
}
Place Automation::place(const Json& request) const {
    if (request.contains("spot")) {
        const int spot = catalog.spotNamed(request.at("spot").get<string>());
        if (spot < 0)
            throw Failure("no_match", "No expressway spot of that name");
        // A route to a spot ends on its deck: the way to an entrance is what is driven, not its goal.
        const bool isRoute = request.at("op") == "route";
        return catalog.spotPlace(spot, isRoute || request.value("direct", false));
    }
    if (request.contains("query")) {
        const auto hits = catalog.search(game->position(), request.at("query").get<string>());
        if (hits.empty())
            throw Failure("no_match", "No matching location");
        return catalog.places.at(hits.front());
    }
    if (request.contains("lat")) {
        auto p = project(request.at("lon").get<double>(), request.at("lat").get<double>());
        const auto* town = catalog.town(p);
        return {p, town ? town->name : "地図上の地点", "point", ""};
    }
    const bool start = request.contains("start");
    const auto& list = start ? catalog.starts : catalog.places;
    const size_t i = request.at(start ? "start" : "placeId").get<size_t>();
    if (i >= list.size())
        throw Failure("no_match", "Unknown place index");
    return list[i];
}
void Automation::configure(const Json& request) {
    auto& g = *game;
    auto& prefs = g.prefs;
    // JSON objects do not keep their key order here, so "the later one wins" holds between
    // requests only; one request naming both would be ambiguous.
    // Checked before the clock below can rebuild the city: a refused request changes nothing.
    auto graphics = request.contains("graphics")
                        ? std::optional{configuredGraphics(prefs.graphics, request.at("graphics"))}
                        : std::nullopt;
    // bloom and rainGlass at the top level are the 画質's rows under the names they had before they
    // joined it. Why not refuse them now: optics.jsonl, cabin-rain.jsonl and recorded logs send them.
    if (request.contains("bloom")) {
        const auto name = request.at("bloom").get<string>();
        if (optics::bloomIndex(name) < 0)
            throw Failure("invalid_value", "Unsupported value " + name);
        graphics = withItem(graphics.value_or(prefs.graphics), "bloom", name);
    }
    if (request.contains("rainGlass"))
        graphics = withItem(graphics.value_or(prefs.graphics), "rainGlass",
                            request.at("rainGlass").get<bool>() ? "on" : "off");
    const auto gyro = request.contains("gyro") ? std::optional{configuredGyro(prefs.gyro, request.at("gyro"))}
                                               : std::nullopt;
    // orbisFlash: a strobe of this City's, checked before anything changes.
    std::optional<std::pair<std::int64_t, int>> orbisFlash;
    if (request.contains("orbisFlash")) {
        const auto& asked = request.at("orbisFlash");
        const auto id = asked.at("siteId").get<std::int64_t>();
        const int lane = asked.at("lane").get<int>();
        const auto* site = g.orbisSite(id);
        const bool isKnown = site && lane >= 0 && lane < site->lanes;
        if (!isKnown)
            throw Failure("unknown_orbis", "No オービス " + std::to_string(id) + " with a lane " +
                                               std::to_string(lane) +
                                               " in this City (state.orbis, inspect orbis)");
        orbisFlash = std::pair{id, lane};
    }
    const bool presetAndHour = request.contains("time") && request.contains("hour");
    if (presetAndHour)
        throw Failure("invalid_value",
                      "time and hour set the same clock: send them in separate configure requests");
    const auto before = g.moment();
    const int preset =
        request.contains("time") ? indexOf(times, request.at("time").get<string>()) : prefs.moment;
    // With a date the weekday comes from it and a weekday beside it is ignored, so a scenario
    // that already pins weekday 1 can add a date without failing.
    std::optional<Date> day;
    if (request.contains("date")) {
        day = parseDate(request.at("date").get<string>());
        if (!day)
            throw Failure("invalid_value", "date must be a day of the calendar written YYYY-MM-DD");
    } else if (request.contains("weekday"))
        day = onWeekday(before.date, request.at("weekday").get<int>());
    const auto previous = std::tuple{prefs.moment, prefs.clock, g.firstDay, g.days};
    if (request.contains("time")) {
        prefs.moment = preset;
        prefs.clock.reset();
    }
    if (request.contains("hour"))
        prefs.clock = momentOf(before.date, float(request.at("hour").get<double>())).hour;
    if (day) {
        g.firstDay = *day;
        g.days = 0;
    }
    const auto after = g.moment();
    // The city bakes in the minute's regulations and the weekday; a later hour in the same
    // minute only changes the sky.
    const bool rebuild = after.minutes() != before.minutes() || after.date != before.date;
    if (rebuild) {
        g.refresh = true;
        try {
            sync();
        } catch (...) {
            std::tie(prefs.moment, prefs.clock, g.firstDay, g.days) = previous;
            g.refresh = false;
            throw;
        }
    }
    const bool moved = after.hour != before.hour || after.date != before.date;
    if (moved)
        log("clock_set", {{"date", formatDate(after.date)},
                          {"weekday", after.weekday},
                          {"hour", after.hour},
                          {"reason", "configure"}});
    if (request.contains("tideM")) {
        // null hands the tide back to the tables, which the API never downloads: the mean level.
        const auto& tide = request.at("tideM");
        g.tideOverride = tide.is_null() ? std::nullopt : std::optional{float(tide.get<double>())};
    }
    if (request.contains("ground")) {
        const auto name = request.at("ground").get<string>();
        const auto style = ground::styleNamed(name);
        if (!style)
            throw Failure("invalid_value", "Unsupported value " + name);
        // The counts are those of the next picture's style: none until it is drawn.
        const bool switched = *style != g.groundStyle;
        if (switched)
            groundShown = {};
        g.groundStyle = *style;
    }
    if (request.contains("weather")) {
        prefs.weather = indexOf(skies, request.at("weather").get<string>());
        g.driver.wipers = prefs.weather ? Driver::wiperLow : 0;
    }
    if (request.contains("traffic") && request.at("traffic") != prefs.traffic)
        g.action(Action::Traffic);
    // Before the police: with both off at once nothing is booked, as from the start (Game::flee).
    prefs.rules = request.value("rules", prefs.rules);
    if (!prefs.rules)
        g.police.waiveHitAndRun(g);
    // The patrols come by (the desktop's default); off, every unit goes at once.
    if (request.contains("police")) {
        g.police.enabled = request.at("police").get<bool>();
        if (!g.police.enabled)
            g.police.callOff(g);
    }
    prefs.hud = request.value("hud", prefs.hud);
    prefs.toolbar = request.value("toolbar", prefs.toolbar);
    // The Web's flash() staged for a picture: the window and the screen light, nothing is recorded.
    if (orbisFlash)
        g.flashOrbis(orbisFlash->first, orbisFlash->second);
    if (request.contains("motionBlur")) {
        const auto name = request.at("motionBlur").get<string>();
        const int blur = optics::blurIndex(name);
        if (blur < 0)
            throw Failure("invalid_value", "Unsupported value " + name);
        prefs.motionBlur = blur;
    }
    if (request.contains("lensFlare")) {
        const auto name = request.at("lensFlare").get<string>();
        const int flare = optics::flareIndex(name);
        if (flare < 0)
            throw Failure("invalid_value", "Unsupported value " + name);
        prefs.lensFlare = flare;
    }
    if (request.contains("farLights")) {
        const auto name = request.at("farLights").get<string>();
        const int farLights = far::modeIndex(name);
        if (farLights < 0)
            throw Failure("invalid_value", "Unsupported value " + name);
        prefs.farLights = farLights;
    }
    if (graphics)
        g.setGraphics(*graphics);
    if (gyro)
        g.setGyro(*gyro);
    prefs.paint = request.value("paint", prefs.paint);
    if (request.contains("charm")) {
        const auto name = request.at("charm").get<string>();
        const int choice = charm::choiceIndex(name);
        if (choice < 0)
            throw Failure("invalid_value", "Unsupported value " + name);
        g.setCharm(choice);
    }
    g.driver.car.tint = prefs.color();
    if (request.contains("camera"))
        g.camera = indexOf(cameras, request.at("camera").get<string>());
    if (request.contains("yaw"))
        g.orbit = float(request.at("yaw").get<double>() * rad);
    if (request.contains("tilt"))
        g.tilt = float(request.at("tilt").get<double>() * rad);
    g.zoom = request.value("zoom", g.zoom);
    // A view set at once is a cut, not a turn of the view: no sideways smear on the next tick.
    const bool cut = request.contains("camera") || request.contains("yaw");
    if (cut)
        g.settleView();
}

Json Automation::execute(const Json& request) {
    const string op = request.at("op");
    auto& g = *game;
    if (op == "help") {
        Json starts = Json::array();
        int i = 0;
        for (const auto& start : catalog.starts)
            starts.push_back(describePlace(start, i++, g.position()));
        Json operations = Json::array();
        const auto definition = readJson(catalog.root / "schemas/request.schema.json");
        for (const auto& variant : definition.at("oneOf"))
            for (const auto& name : variant.at("properties").at("op").at("enum"))
                operations.push_back(name);
        // The expressway's named places (入口・出口・路線, expresswayWarp.ts expresswaySpots).
        Json spots = Json::array();
        for (const auto& spot : catalog.expressway)
            spots.push_back({{"name", spot.name},
                             {"role", roleName(spot.role)},
                             {"lat", spot.lat},
                             {"lon", spot.lon},
                             {"xid", spot.xid},
                             {"runS", rounded(spot.runS, 100)},
                             {"hasApproach", spot.approach.has_value()}});
        return {{"operations", operations},
                {"starts", starts},
                {"expresswaySpots", spots},
                {"tickHz", Game::frequency},
                {"schemaVersion", 1}};
    }
    if (op == "schema")
        return readJson(catalog.root / "schemas" / (request.at("kind").get<string>() + ".schema.json"));
    if (op == "state")
        return Json::object();
    if (op == "shutdown") {
        done = true;
        return Json::object();
    }
    if (op == "inspect") {
        auto result = surroundings(g, request);
        auto frame = g.frame();
        result["view"] = frameView(frame, *city, fullHD.width, fullHD.height, Json::object());
        if (request.value("water", false))
            result["water"] = inspectWater(g, *city, request.value("radius", 80.f));
        if (request.value("entranceAudit", false))
            result["entranceAudit"] = auditEntrances(*city, g.position());
        if (request.value("orbis", false))
            result["orbis"] = inspectOrbis(*city, g.position(), request);
        const bool audit = request.value("streetAudit", request.contains("furnitureKind"));
        const bool trees = request.value("trees", false);
        // The made-up chains' fronts with the street audit (Townscape.cpp): the City alone, no scene.
        if (audit)
            result["townscape"] =
                townscapeAudit(*city, g.position(), request.value("radius", 80.f),
                               request.value("limit", 30u), request.value("signSites", false));
        if (!audit && !trees)
            return result;
        if (!scene) {
            // Headless CI needs the same sites and dimensions, without a Metal device.
            if (!renderer && !auditMaterials)
                auditMaterials = Assets(catalog).textures;
            const auto& materials = renderer ? renderer->materials() : *auditMaterials;
            scene = std::make_unique<Scene>(*city, catalog, materials, Scene::Usage::Inspect);
        }
        if (trees)
            result["trees"] = auditTrees(*scene, g.position(), request.value("radius", 80.f), frame.day);
        if (!audit)
            return result;
        result["streetAudit"] = auditStreet(*scene, *city, g.position(), request.value("radius", 80.f),
                                            request.value("limit", 30u), request.value("furnitureKind", ""),
                                            request.value("poleSites", false));
        return result;
    }
    if (op == "expect" || op == "until") {
        const auto path = request.at("path").get<string>();
        const auto limit = request.value("maxTicks", 0);
        const auto initial = g.ticks;
        for (int i = 0;; ++i) {
            // A long trip need not rebuild the menu, signal and road snapshot
            // on every tick just to observe one integer.
            const Json actual = path == "/tripCount" ? Json(g.record.trips) : readState(state(), path);
            if (matches(actual, request)) {
                Json result = {{"path", path}, {"actual", actual}};
                if (op == "until")
                    result["advancedTicks"] = g.ticks - initial;
                return result;
            }
            const auto detail = [&] { return path + " was " + actual.dump(); };
            if (op == "expect")
                throw Failure("assertion_failed", detail());
            if (i == limit)
                throw Failure("condition_timeout", detail() + " after " + std::to_string(i) + " ticks");
            if (!g.playing())
                throw Failure("simulation_stopped", "Cannot advance the simulation on this screen");
            g.update(1.f / Game::frequency);
            sync();
        }
    }
    if (op == "capture")
        return capture(request);
    if (op == "search") {
        const auto list =
            catalog.search(g.position(), request.at("query").get<string>(), request.value("stations", false));
        const auto limit = std::min(list.size(), request.value("limit", size_t(10)));
        Json hits = Json::array();
        for (size_t i = 0; i < limit; ++i)
            hits.push_back(describePlace(catalog.places.at(list[i]), list[i], g.position()));
        return {{"places", std::move(hits)}, {"total", list.size()}};
    }
    if (op == "reset") {
        reset();
        return Json::object();
    }
    if (op == "route") {
        g.guideTo(place(request));
        g.setScreen(Screen::Road);
    } else if (op == "warp") {
        const auto destination = place(request);
        const auto layer = request.value("layer", "ground");
        const int level = layer == "underpass" ? -1 : (layer == "expressway" ? 1 : 0);
        const bool align = request.contains("bearing");
        const auto direction =
            align ? heading(float((180. - request.at("bearing").get<double>()) * rad)) : Point{1, 0};
        auto next = load(destination.p, g.moment(), false);
        // A spot lands as the game's own 移動 does (Game::arrivalFor, held on the deck); any other place
        // on the lane the layer and the bearing choose.
        const bool isSpot = destination.spot >= 0;
        const auto choice = isSpot ? g.arrivalFor(*next, destination).match
                                   : next->spawn(destination.p, direction, level, align);
        if (!choice)
            throw Failure("no_road", "No drivable lane matching this layer and bearing nearby");
        g.beginWarp(destination, "api");
        g.home = destination;
        g.start = request.value("start", 0);
        g.startPoint.reset();
        g.stopGuide();
        g.relocation = destination;
        g.didMove = false;
        g.keys = {};
        g.police.leaveHitAndRun(g);
        g.changeCity(*next, true, isSpot ? Match{} : choice);
        city = std::move(next);
        scene.reset();
        g.setScreen(Screen::Road);
        g.noticeTime = 0;
        // Already moving along the lane: a run past a device, or a rule of speed, without the straight
        // road a standing start would need (the car tops out at the physics' top speed anyway).
        if (request.contains("speedKmh"))
            g.driver.speed = float(request.at("speedKmh").get<double>()) / 3.6f;
    } else if (op == "start")
        g.action(Action::Start);
    else if (op == "configure")
        configure(request);
    else if (op == "police")
        return policeCommand(request);
    else if (op == "action") {
        const auto name = request.at("name").get<string>();
        const int index = request.value("index", 0);
        const bool rowMissing =
            g.onAtlas() ? index >= int(g.mapScreen.results.size()) : !g.typing() || index >= g.rows();
        if (name == "select" && rowMissing)
            throw Failure("unknown_row", "No such menu item");
        // Why refuse rather than let Game ignore it, or step row 0 when index is left out: a scenario
        // stepping a row the Mac does not have yet would go on to test 画質 as it did not ask for.
        const bool isGraphicsItem = name == "graphicsItem";
        const bool graphicsRowMissing =
            isGraphicsItem && (!request.contains("index") || index < 0 || index >= graphics::itemCount);
        if (graphicsRowMissing)
            throw Failure("unknown_graphics", "graphicsItem needs an index from 0 to below " +
                                                  std::to_string(graphics::itemCount) +
                                                  " (the 画質 rows in GRAPHICS_ITEMS' order)");
        // The same for リプレイで見る: a record that is not there would leave the screen as it is unasked.
        const bool isReplayRecord = name == "replayRecord";
        const bool recordMissing =
            isReplayRecord && (!request.contains("index") || index < 0 || index >= int(g.records().size()));
        if (recordMissing)
            throw Failure("unknown_record", "replayRecord needs an index from 0 to below review.total (the "
                                            "record's number in 違反の記録)");
        // 切符を見る the same: away from 違反の記録, or over 1 日の終わり, the card offers none; a record
        // that is not there, or one without a ticket (not caught, or the owner's 放置違反金), would leave
        // 違反の記録 up unasked (Game::ticketOffered).
        const bool isTicket = name == "ticket";
        const bool ticketScreen = g.screen == Screen::Review && !g.dayEndOpen();
        if (isTicket && !ticketScreen)
            throw Failure("wrong_screen", "Open 違反の記録 (review) first, not over 1 日の終わり");
        const auto all = isTicket ? g.records() : vector<Ticket>{};
        const bool ticketMissing =
            isTicket && (!request.contains("index") || index < 0 || index >= int(all.size()) ||
                         !g.ticketOffered(all[size_t(index)]));
        if (ticketMissing)
            throw Failure("unknown_record",
                          "ticket needs the index of a caught record of 違反の記録 (review.total "
                          "records; not the owner's 放置違反金)");
        // The stop's answer the same: with no talk at the window on the panel, or an answer it does not
        // offer, nothing would change unasked.
        const bool isChoose = name == "choose";
        // Over the street alone (Game::action): paused, the panel is under the pause and waits.
        const bool onStreet = g.screen == Screen::Road;
        const auto* step = isChoose && onStreet ? g.police.dialogue() : nullptr;
        if (isChoose && !step)
            throw Failure(
                "no_dialogue",
                "No talk at the window shows now on the road screen (police.stop.step with choices)");
        const bool choiceMissing =
            isChoose && (!request.contains("index") || index < 0 || index >= int(step->choices.size()));
        if (choiceMissing)
            throw Failure("unknown_choice", "choose needs the index of one of police.stop.choices");
        g.action(actions.at(name), index);
    } else if (op == "query") {
        if (!g.typing() && !g.onAtlas())
            throw Failure("wrong_screen", "Open the map or location picker first");
        // Typing into a map's search focuses it, so accept then takes the first place found.
        if (g.onAtlas())
            g.mapScreen.searching = true;
        g.setQuery(request.at("text").get<string>());
    } else if (op == "map") {
        mapCommand(request);
    } else if (op == "click") {
        ui.draw(g, width, height);
        if (!ui.activate(g, request.at("x").get<float>(), request.at("y").get<float>()))
            throw Failure("no_control", "No button at these normalized coordinates");
    } else if (op == "input" || op == "step") {
        input(g.keys, request);
        if (op == "step") {
            const auto count = request.contains("seconds")
                                   ? int(std::lround(request.at("seconds").get<double>() * Game::frequency))
                                   : request.value("ticks", 1);
            // The request's steer stands for the stick, which goes over the tilt as on the desktop.
            const auto motion = heldMotion(request);
            for (int i = 0; i < count; ++i) {
                g.gyro.follow(motion, 1. / Game::frequency);
                const float stick = g.keys.turn;
                const auto tilted = g.gyroTurn();
                if (tilted)
                    g.keys.turn = tilt::turnOf(stick, tilted, 0);
                g.update(1.f / Game::frequency);
                // The input held is the request's: a later step without motion goes on with it.
                if (tilted)
                    g.keys.turn = stick;
                sync();
                // The moment's frame, as the desktop takes it after the tick that booked the record.
                shoot();
            }
        }
    } else
        throw Failure("unsupported_operation", "No implementation for " + op);
    if (g.quit)
        done = true;
    if (g.photo) {
        g.photo = false;
        return capture(request);
    }
    sync();
    layMap(width, height);
    return Json::object();
}
void Automation::layMap(int w, int h) {
    auto& g = *game;
    mapTiles = {};
    if (!g.onAtlas())
        return;
    const auto size = logicalSize(w, h);
    const auto area = atlasLayout(size.w, size.h).map;
    g.layMap(area.w, area.h);
    const auto list = atlas::tilesInView(g.mapScreen.view);
    const bool fetching = tiles && g.streaming();
    if (!fetching) {
        mapTiles.visible = int(list.size());
        return;
    }
    // Why wait here: `until` cannot advance off the road, so a scenario could not wait for the
    // workers; replaying --tiles only reads files.
    const auto began = Clock::now();
    tiles->wait(list, began + std::chrono::seconds(40));
    mapTiles = tiles->counts(list);
    log("map_tiles_ready",
        {{"visible", mapTiles.visible},
         {"loaded", mapTiles.loaded},
         {"failed", mapTiles.failed},
         {"durationUs",
          std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count()}});
}
void Automation::mapCommand(const Json& request) {
    auto& g = *game;
    if (!g.onAtlas())
        throw Failure("wrong_screen", "Open スタート地点を地図で選ぶ first");
    layMap(width, height);
    if (request.contains("centre")) {
        const auto& c = request.at("centre");
        const auto zoom = c.contains("zoom") ? std::optional(c.at("zoom").get<double>()) : std::nullopt;
        g.mapCentre(c.at("lat").get<double>(), c.at("lon").get<double>(), zoom);
    }
    if (request.contains("zoom"))
        g.mapZoom(request.at("zoom").get<double>());
    if (request.contains("pan"))
        g.mapPan(request.at("pan").at(0).get<double>(), request.at("pan").at(1).get<double>());
    if (!request.contains("tap"))
        return;
    // A tap goes through the same reach to the dots as a click, at the place's pixel in this view.
    const auto& at = request.at("tap");
    const auto& v = g.mapScreen.view;
    const auto p = atlas::toScreen(v, at.at("lat").get<double>(), at.at("lon").get<double>());
    const bool isOnMap = p.x >= 0 && p.y >= 0 && p.x <= v.w && p.y <= v.h;
    if (!isOnMap)
        throw Failure("off_map", "That place is outside the map's view: centre it first");
    g.mapTap(p.x, p.y);
}
Json Automation::process(std::string_view line) {
    const auto pool = autoreleasePool();
    const auto began = Clock::now();
    const auto elapsed = [&] {
        return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count();
    };
    Json request;
    string reason, code;
    if (line.size() > requestLimit) {
        reason = "Request exceeds 65536 bytes";
        code = "request_too_large";
    } else
        try {
            std::array<std::set<string>, 8> fields;
            request = Json::parse(line, [&](int depth, Json::parse_event_t event, Json& value) {
                if (depth < 0 || depth > 6)
                    throw Failure("invalid_request", "Excess nesting");
                if (event == Json::parse_event_t::object_start)
                    fields[depth + 1].clear();
                if (event == Json::parse_event_t::key && !fields[depth].insert(value.get<string>()).second)
                    throw Failure("invalid_request", "Duplicate request field");
                return true;
            });
        } catch (const Failure& e) {
            code = e.code;
            reason = e.what();
        } catch (const Json::exception&) {
            code = "invalid_json";
            reason = "Expected one complete UTF-8 JSON object per line";
        }
    const auto op = token(request, "op", "invalid");
    const auto id = token(request, "requestId", "auto-" + std::to_string(++requests));
    const TraceSpan span("api", id);
    Json response = {{"op", op},
                     {"traceId", Trace::id()},
                     {"requestId", id},
                     {"spanId", Trace::current().spanId},
                     {"build", Trace::build()},
                     {"log", Trace::file().string()}};
    try {
        if (!reason.empty())
            throw Failure(code, reason);
        const auto issue = schemas.error("request", request);
        if (!issue.empty())
            throw Failure("invalid_request", issue);
        log("api_request", {{"op", op}, {"command", request}});
        dirty = true;
        const auto result = execute(request);
        shoot();
        response["ok"] = true;
        response["result"] = result;
        response["state"] = state();
        if (result.contains("metadata")) {
            std::ofstream file(result.at("metadata").get<string>());
            file << response.dump(2) << '\n';
            if (!file.flush())
                throw Failure("write_failed", "Cannot write capture metadata");
        }
    } catch (const Failure& e) {
        code = e.code;
        reason = e.what();
    } catch (const std::exception& e) {
        code = "operation_failed";
        reason = e.what();
    }
    if (!code.empty()) {
        response.erase("result");
        response["ok"] = false;
        response["state"] = state();
        response["error"] = {{"code", code}, {"message", reason}};
    }
    const auto invalid = schemas.error("response", response);
    if (!invalid.empty())
        throw std::logic_error("Internal response schema error " + invalid);
    if (code.empty())
        log("api_response", {{"op", op}, {"tick", game->ticks}, {"durationUs", elapsed()}});
    else
        log("api_error", {{"op", op}, {"reason", reason}, {"durationUs", elapsed()}});
    return response;
}
} // namespace tokyo
