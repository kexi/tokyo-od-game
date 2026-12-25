#include "Platform.hpp"
#include "AtlasTiles.hpp"
#include "GroundRules.hpp"
#include "LoadingScreen.hpp"
#include "Optics.hpp"
#include "Overlay.hpp"
#include "PadMotion.hpp"
#include "Photo.hpp"
#include "PhotoRules.hpp"
#include "RecordRules.hpp"
#include "Render.hpp"
#include "Runtime.hpp"
#include "Sound.hpp"
#include "WebRoads.hpp"
#include "Wording.hpp"
#include <QuartzCore/QuartzCore.hpp>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <sstream>
#include <thread>
#include <unistd.h>

namespace tokyo {
namespace {
using cocoa::Obj;
using cocoa::Owned;
using cocoa::selector;
using cocoa::send;
using cocoa::type;
using Clock = std::chrono::steady_clock;
using namespace std::chrono_literals;
const auto no = static_cast<BOOL>(0), yes = static_cast<BOOL>(1);
constexpr unsigned long command = 1ul << 20, control = 1ul << 18, shift = 1ul << 17;

fs::path homePath() {
    const auto* path = std::getenv("HOME");
    if (!path || !*path)
        throw std::runtime_error("HOME unavailable");
    return fs::path(path);
}
void persist(const Game& game, const fs::path& path) {
    if (path.empty())
        return;
    try {
        game.save(path);
    } catch (const std::exception& e) {
        log("save_failed", {{"reason", e.what()}});
    }
}
struct Region {
    City city;
    Scene scene;
    Renderer::Upload upload;
    Region(const Catalog& catalog, const Renderer& renderer, Point center, Survey survey, Moment when,
           arrival::Progress& progress, std::shared_ptr<const far::FarGround> ground = nullptr,
           std::shared_ptr<const far::FarSkyline> skyline = nullptr)
        : city((progress.begin(arrival::Stage::Install, 3), catalog), center, std::move(survey),
               when.minutes(), when.weekday, when.date),
          scene((progress.finish(), city), catalog, renderer.materials(), Scene::Usage::Render,
                std::move(ground), std::move(skyline)),
          upload((progress.finish(), renderer).prepareScene(scene)) {
        progress.finish();
        // This desktop region will only be installed once. Retain the bounds,
        // not a second CPU copy of all vertices, while the GPU uses the city.
        for (auto& chunk : scene.chunks)
            chunk.mesh = {};
    }
};
struct Journey {
    const Catalog& catalog;
    Renderer& renderer;
    Stream stream;
    // The maps' 標準地図 tiles beside the survey stream, with their own fetch: a tile missing never
    // fails a survey. Asked for only while streaming.
    AtlasTiles tiles{fs::path{}, false};
    std::unique_ptr<Region> region;
    Game game;
    std::future<std::unique_ptr<Region>> pending;
    std::future<Live> live;
    // The ground to the horizon, fetched on its own once a surveyed town is in (the same servers send
    // both), so no loading screen waits for its sixty tiles. The region is then built again with it.
    std::future<std::shared_ptr<const far::FarGround>> horizon;
    bool horizonArrived = false;
    float retryHorizon = 0;
    // The far skyline, fetched on its own after the ground (it stands in the ground's thin haze): its
    // tiles and the municipalities' trees take longer, and the region is built again once it is in.
    std::future<std::shared_ptr<const far::FarSkyline>> skyline;
    bool skylineArrived = false;
    float retrySkyline = 0;
    Point request{};
    // The pending region's, shared with the thread that loads it.
    std::shared_ptr<arrival::Progress> progress;
    float waitLive = 0, retry = 0;
    // The tile whose web streets were last begun early (prepareStreets).
    std::optional<Tile> prepared;
    // driven: the first screen after the title has gone, so only a warp brings one up again.
    bool online = false, warping = false, driven = false;
    // The moment the installed or pending region was built for: its timed regulations and weekday.
    Moment built{};
    // When the pending region was asked for, and what the last one installed took: from there to being ready
    // on this thread, and the installing itself (for measureDrive).
    Clock::time_point askedAt{};
    int installs = 0;
    float askedMs = 0, installMs = 0;
    // The aerial photo on the ground: its 25 chunks round the eye and their fetches in the background. Apart
    // from the region, which is built again every few hundred metres, and from game.refresh, which builds
    // the traffic again too: a photo outlives both, and a switch of style rebuilds neither. After the
    // stream: ~Journey cancels it, so the loader's fetch under way ends at once and the join is short.
    ground::Layer groundLayer;
    ground::Loader groundLoader{
        [this](const ground::Request& request) {
            const auto pool = autoreleasePool();
            return request.style == ground::Style::Pattern ? ground::loadPattern(request)
                                                           : ground::load(stream, request);
        },
        [this](std::span<const Picture> levels) { return renderer.prepareGround(levels); }};
    // Declared after the layer and the loader it steps, so it is destroyed before them.
    ground::Feed groundFeed{groundLayer, groundLoader,
                            [this](const ground::Snapshot& shot) { renderer.setGround(shot); }};
    // The layer's clock (Layer::retryAfter): the wall's, as the other fetches' retries are.
    Clock::time_point groundEpoch = Clock::now();
    Journey(const Catalog& catalog, Renderer& renderer, std::unique_ptr<Region> first,
            const fs::path& folder = {})
        : catalog(catalog), renderer(renderer), stream(catalog, folder), region(std::move(first)),
          game(catalog, region->city) {
        renderer.setScene(region->scene, std::move(region->upload));
    }
    ~Journey() {
        groundLoader.stop();
        stream.cancel();
        if (live.valid())
            live.wait();
        if (pending.valid())
            pending.wait();
        if (horizon.valid())
            horizon.wait();
        if (skyline.valid())
            skyline.wait();
    }
    // The surveyed town is in and the ground round it is not, nor has a fetch of it just failed.
    bool wantsHorizon() const {
        const bool surveyed = game.streaming() && game.city->survey.online() && !game.relocation;
        return surveyed && retryHorizon <= 0 && !stream.farCurrent(game.city->center);
    }
    // Fetches the ring round the car when it is not the one held, and again a minute after a failure.
    void updateHorizon(float dt) {
        retryHorizon -= dt;
        const bool arrived = horizon.valid() && horizon.wait_for(0s) == std::future_status::ready;
        if (arrived) {
            const auto ring = horizon.get();
            // The region already standing on this ring (a load that picked it up through farHeld) is
            // not built again for it.
            const bool got = ring != nullptr;
            const bool drawn = got && region && region->scene.farGround == ring;
            horizonArrived |= got && !drawn;
            retryHorizon = got ? 0.f : 60.f;
        }
        const bool idle = !horizon.valid() && !pending.valid();
        if (!idle || !wantsHorizon())
            return;
        horizon = std::async(std::launch::async, [this, center = game.city->center,
                                                  origin = Trace::current()] {
            const auto pool = autoreleasePool();
            const TraceSpan span("horizon", {}, origin);
            const auto began = std::chrono::steady_clock::now();
            // Why not let it reach horizon.get(): the window would close over a ring it can do
            // without, and the old haze stays as it is offline.
            try {
                return stream.far(center);
            } catch (const std::exception& e) {
                const auto spent = std::chrono::steady_clock::now() - began;
                log("far_ground_skipped",
                    {{"reason", e.what()},
                     {"tilesFailed", 0},
                     {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
                return std::shared_ptr<const far::FarGround>{};
            }
        });
    }
    // The ring round the town is in and the skyline round it is not, nor has a gathering just failed.
    bool wantsSkyline() const {
        const bool surveyed = game.streaming() && game.city->survey.online() && !game.relocation;
        const auto center = game.city->center;
        return surveyed && retrySkyline <= 0 && stream.farCurrent(center) && !stream.skylineCurrent(center);
    }
    // Gathers the skyline round the car when the one held no longer serves it, and again a minute after
    // a failure. After the ground's ring, never beside it: both come from the same servers as the town.
    void updateSkyline(float dt) {
        retrySkyline -= dt;
        const bool arrived = skyline.valid() && skyline.wait_for(0s) == std::future_status::ready;
        if (arrived) {
            const auto got = skyline.get();
            const bool drawn = got && region && region->scene.farSkyline == got;
            skylineArrived |= got && !drawn;
            retrySkyline = got ? 0.f : 60.f;
        }
        const bool idle = !skyline.valid() && !horizon.valid() && !pending.valid();
        if (!idle || !wantsSkyline())
            return;
        skyline = std::async(std::launch::async, [this, center = game.city->center,
                                                  origin = Trace::current()] {
            const auto pool = autoreleasePool();
            const TraceSpan span("skyline", {}, origin);
            const auto began = std::chrono::steady_clock::now();
            // Why not let it reach skyline.get(): the window would close over towers it can do without.
            try {
                return stream.skyline(center);
            } catch (const std::exception& e) {
                const auto spent = std::chrono::steady_clock::now() - began;
                log("far_skyline_skipped",
                    {{"reason", e.what()},
                     {"wards", 0},
                     {"wardsSkipped", 0},
                     {"tilesSkipped", 0},
                     {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
                return std::shared_ptr<const far::FarSkyline>{};
            }
        });
    }
    void start(Point p, bool load) {
        request = p;
        askedAt = Clock::now();
        online = load;
        built = game.moment();
        warping = bool(game.relocation);
        game.refresh = false;
        horizonArrived = false;
        skylineArrived = false;
        game.environment.loading = true;
        game.environment.loaded = 0;
        progress = std::make_shared<arrival::Progress>();
        const TraceSpan loading("load");
        log("region_requested", {{"streaming", load},
                                 {"warp", warping},
                                 {"minutes", built.minutes()},
                                 {"date", formatDate(built.date)},
                                 {"weekday", built.weekday}});
        pending = std::async(std::launch::async,
                             [this, p, load, time = built, told = progress, origin = Trace::current()] {
                                 const auto pool = autoreleasePool();
                                 const TraceSpan span("region", {}, origin);
                                 Survey next;
                                 if (load)
                                     next = stream.load(p, true, told.get());
                                 // Only what is here already: the region never waits for the horizon.
                                 return std::make_unique<Region>(catalog, renderer, p, std::move(next), time,
                                                                 *told, load ? stream.farHeld(p) : nullptr,
                                                                 load ? stream.skylineHeld(p) : nullptr);
                             });
    }
    void update(float dt) {
        if (live.valid() && live.wait_for(0s) == std::future_status::ready) {
            try {
                auto data = live.get();
                if (game.streaming()) {
                    log("live_update", {{"buses", data.buses.size()}, {"weather", data.weather.valid}});
                    game.setLive(std::move(data));
                }
            } catch (const std::exception& e) {
                log("live_skipped", {{"reason", e.what()}});
            }
        }
        updateHorizon(dt);
        updateSkyline(dt);
        waitLive -= dt;
        if (game.streaming() && !live.valid() && waitLive <= 0) {
            // The tide table of the game's year rides the live cycle: asked for once a year, so the
            // 90 s refresh fetches it at most once whether it loads or fails.
            const int tideYear = game.tides.wanted(game.moment().date.year).value_or(0);
            live = std::async(std::launch::async, [this, tideYear, origin = Trace::current()] {
                const TraceSpan span("live", {}, origin);
                return stream.live(tideYear);
            });
            waitLive = 90;
        }
        retry -= dt;
        if (pending.valid()) {
            if (pending.wait_for(0s) != std::future_status::ready) {
                auto& loaded = game.environment.loaded;
                loaded = std::max(loaded, arrival::overall(progress->load()));
                return;
            }
            game.environment.loading = false;
            try {
                auto ready = pending.get();
                // Another place chosen since, or the warp given up under its loading screen.
                const bool wanted = game.relocation && game.relocation->p == request;
                const bool cancelled = warping ? !wanted : bool(game.relocation);
                const bool outdated = online != game.streaming() || cancelled;
                if (!outdated) {
                    // The landing the game will make (a spot's deck or ramp, else a street), not only a
                    // street.
                    const auto place = game.relocation ? *game.relocation : Place{request, "", "", ""};
                    const bool missing = ready->city.graph.roads.empty() ||
                                         (warping && !game.arrivalFor(ready->city, place).match);
                    if (missing) {
                        game.say("この地点の周辺には走行できる道路がありません", true);
                        game.relocation.reset();
                        game.warpSpan.reset();
                        if (warping)
                            game.dropStart(request);
                        retry = 30;
                        return;
                    }
                    retry = online && !ready->city.survey.online() ? 60.f : 0.f;
                    const auto taken = Clock::now();
                    renderer.setScene(ready->scene, std::move(ready->upload));
                    if (web::enabled())
                        ready->city.graph.keepLights(game.city->graph);
                    game.changeCity(ready->city, warping);
                    region = std::move(ready);
                    ++installs;
                    askedMs = std::chrono::duration<float, std::milli>(taken - askedAt).count();
                    installMs = std::chrono::duration<float, std::milli>(Clock::now() - taken).count();
                    // A ring that came while this region loaded and that it picked up is drawn already.
                    const auto& ground = region->scene.farGround;
                    const bool standsOnRing = ground && ground == stream.farHeld(region->city.center);
                    if (standsOnRing)
                        horizonArrived = false;
                    const auto& towers = region->scene.farSkyline;
                    const bool standsOnSkyline = towers && towers == stream.skylineHeld(region->city.center);
                    if (standsOnSkyline)
                        skylineArrived = false;
                    game.relocation.reset();
                    if (retry > 0)
                        game.say("通信できないため同梱の道路データで続行します", false, 5);
                }
            } catch (const std::exception& e) {
                log("region_skipped", {{"reason", e.what()}});
                game.say("データの読み込みに失敗しました", true);
                game.relocation.reset();
                game.warpSpan.reset();
                retry = 40;
                return;
            }
        }
        const auto loc = game.position();
        const bool moving = distance(loc, game.city->center) > recentreDistance;
        // Tokyo's current time rebuilds every 5 minutes; a preset or the start-up region at once.
        // A new day rebuilds too: the weekday's regulations are baked into the city.
        const auto now = game.moment();
        const bool live = game.prefs.moment == 4 && !game.prefs.clock;
        const bool changeMinute =
            live ? now.minutes() / 5 != built.minutes() / 5 : now.minutes() != built.minutes();
        const bool changeTime = changeMinute || now.date != built.date;
        const bool needStream = wantsStreets();
        const bool newHorizon = (horizonArrived || skylineArrived) && game.streaming();
        if (game.relocation || game.refresh || moving || needStream || changeTime || newHorizon) {
            const auto lookAhead = loc + game.direction() * clamp(game.driver.speed * 3.f, 0.f, recentreLead);
            const auto p = game.relocation ? game.relocation->p : moving ? lookAhead : game.city->center;
            start(p, game.streaming());
            return;
        }
        prepareStreets(loc);
    }
    // Lays the web's streets of the z16 tile the next region will be round before it is asked for. Why: a
    // new tile's take a second, and 7 to 13 s with the machine's load average over 20, where the wait for
    // them (Stream.cpp awaitWeb) ran out and the town came up with the native streets.
    void prepareStreets(Point loc) {
        // The way at 50 km/h of some 12 s.
        constexpr float early = 170, driving = 2;
        const float left = recentreDistance - distance(loc, game.city->center);
        const float speed = std::abs(game.driver.speed);
        const bool isNear = left < early && speed > driving && game.streaming() && game.city->survey.online();
        if (!isNear)
            return;
        // Where update() will centre it: straight ahead of where the car then is.
        const float lead = std::min(speed * 3, recentreLead);
        const auto& route = game.guide.route;
        const float at = std::min(game.guide.along + left, route.length());
        const auto ahead = route.empty() ? loc + game.direction() * (left + lead)
                                         : route.sample(at) + route.tangent(at) * lead;
        const auto tile = Tile::at(ahead);
        if (prepared == tile)
            return;
        prepared = tile;
        stream.prepareStreets(ahead);
    }
    // The photo round the eye (ground::Feed): every loading frame, the window's own clock. Not in update():
    // that returns early while a region is pending, every few hundred metres. With the fetches turned off
    // nothing is queued (and what was queued is given up), but what is loaded stays drawn and a switch of
    // style still shows the old photo.
    void updateGround(F3 eye) {
        const double now = std::chrono::duration<double>(Clock::now() - groundEpoch).count();
        const auto shot = groundFeed.advance({eye.x, eye.z}, game.groundStyle, game.streaming(),
                                             rules::ground::maxZoom[ground::drawnView], now);
        game.environment.groundPhoto = std::any_of(shot.handles.begin(), shot.handles.end(),
                                                   [](const ground::Handle& h) { return bool(h); });
    }
    // Only the bundled roads are here, and the surveyed streets and buildings are still to come.
    bool wantsStreets() const { return game.streaming() && !game.city->survey.online() && retry <= 0; }
    // Something is loading or has to: the window keeps going for it even behind another one.
    bool busy() const {
        const bool ground = horizon.valid() || horizonArrived || wantsHorizon() || skyline.valid() ||
                            skylineArrived || wantsSkyline() || groundLoader.busy();
        return pending.valid() || game.relocation || wantsStreets() || ground || game.environment.arrival;
    }
    // The loading screen (Arrival.hpp) over a start whose town is not in, and over every warp. Why a
    // start too, when its bundled roads can be driven: the town came up around a car already moving,
    // 14 s in on a cold start.
    void cover(float dt, bool still) {
        auto& shown = game.environment.arrival;
        if (game.onTitle()) {
            if (shown)
                logLift(*shown, "cancelled");
            shown.reset();
            driven = driven && game.screen != Screen::Title;
            return;
        }
        const auto& target = game.relocation;
        const bool waiting = target || (!driven && wantsStreets());
        const string place = target ? target->name : "";
        const bool elsewhere = shown && target && (shown->finished() || shown->place != place);
        const bool opens = waiting && (!shown || elsewhere);
        if (opens) {
            shown = arrival::Cover{};
            shown->kind = driven ? arrival::Kind::Warp : arrival::Kind::Start;
            shown->place = place;
            shown->still = still;
            log("loading_shown", {{"kind", kindName(shown->kind)}});
        }
        if (!shown) {
            driven = true;
            return;
        }
        // A region still pending for somewhere else says nothing about this one.
        const bool own = pending.valid() && (!target || (warping && target->p == request));
        // Nothing is under a warp to lift onto until its streets are in; a start has the bundled roads.
        const bool late = !target && shown->clock >= arrival::Cover::timeout;
        const bool wasFinished = shown->finished();
        const bool stays = shown->step(dt, waiting && !late, own ? progress->load() : arrival::Load{});
        const bool lifts = !wasFinished && shown->finished();
        if (lifts)
            logLift(*shown, shown->cancelled             ? "cancelled"
                            : waiting                    ? "timeout"
                            : retry > 0                  ? "failed"
                            : game.city->survey.online() ? "ready"
                                                         : "bundled");
        if (stays)
            return;
        shown.reset();
        driven = true;
    }
    static void logLift(const arrival::Cover& cover, const char* reason) {
        log("loading_lifted", {{"kind", kindName(cover.kind)},
                               {"reason", reason},
                               {"durationUs", int64_t(double(cover.clock) * 1e6)}});
    }
    static const char* kindName(arrival::Kind kind) {
        return kind == arrival::Kind::Start ? "start" : "warp";
    }
};
// tokyo-open-drive:// links (Info.plist CFBundleURLTypes) arrive as a kAEGetURL Apple event,
// both when a link launches the app and while it runs. AppKit dispatches it on the main thread
// from nextEventMatchingMask:, so the handler only queues the text for the desktop loop.
constexpr uint32_t internetEventClass = 0x4755524C, getUrlEvent = 0x4755524C; // 'GURL', 'GURL'
constexpr uint32_t directObject = 0x2D2D2D2D;                                 // '----'
vector<string>& linkInbox() {
    static vector<string> inbox;
    return inbox;
}
void receiveLink(Obj, SEL, Obj event, Obj) {
    const auto descriptor = send(event, "paramDescriptorForKeyword:", directObject);
    const auto text = descriptor ? send(descriptor, "stringValue") : nullptr;
    const auto* url = text ? send<const char*>(text, "UTF8String") : nullptr;
    if (url && linkInbox().size() < 8)
        linkInbox().emplace_back(url);
}
void listenForLinks() {
    const char* name = "TokyoOpenDriveLinks";
    auto kind = reinterpret_cast<Class>(type(name));
    if (!kind) {
        kind = objc_allocateClassPair(reinterpret_cast<Class>(type("NSObject")), name, 0);
        // Not a throw: the game still drives without links, so a failed registration only loses them.
        if (!kind) {
            log("link_listener_failed", {{"reason", "objc_allocateClassPair"}});
            return;
        }
        class_addMethod(kind, selector("receiveLink:reply:"), reinterpret_cast<IMP>(&receiveLink), "v@:@@");
        objc_registerClassPair(kind);
    }
    // Kept for the life of the process: the event manager does not retain its handler.
    static const Obj handler = send(send(Obj(kind), "alloc"), "init");
    send<void>(send(type("NSAppleEventManager"), "sharedAppleEventManager"),
               "setEventHandler:andSelector:forEventClass:andEventID:", handler,
               selector("receiveLink:reply:"), internetEventClass, getUrlEvent);
}
// Returns whether a link arrived, so the caller repaints even when the window stays unfocused.
bool openLinks(Game& game, Obj app, Obj window) {
    auto inbox = std::exchange(linkInbox(), {});
    for (const auto& url : inbox) {
        const TraceSpan span("link");
        // The URL itself is never logged: a lat/lon link can be the player's own address.
        const auto parsed = parseLink(url);
        if (!parsed.link) {
            log("link_rejected", {{"reason", parsed.error}});
            game.say("このリンクは開けません", true);
            continue;
        }
        constexpr const char* kinds[] = {"open", "start", "route"};
        const auto outcome = game.openLink(*parsed.link);
        log("link_opened", {{"kind", kinds[int(parsed.link->kind)]}, {"outcome", outcome}});
    }
    if (inbox.empty())
        return false;
    if (send<BOOL>(window, "isMiniaturized"))
        send<void>(window, "deminiaturize:", Obj{});
    send<void>(window, "makeKeyAndOrderFront:", Obj{});
    send<void>(app, "activateIgnoringOtherApps:", yes);
    return true;
}
void menu(Obj app, Obj window) {
    Owned bar(send(type("NSMenu"), "new"));
    auto group = [&](const char* title) {
        auto label = cocoa::string(title);
        auto item = send(bar, "addItemWithTitle:action:keyEquivalent:", label, SEL{}, cocoa::string(""));
        auto submenu = send(send(type("NSMenu"), "alloc"), "initWithTitle:", label);
        send<void>(item, "setSubmenu:", submenu);
        cocoa::release(submenu);
        return submenu;
    };
    const auto entry = [](Obj submenu, const char* title, const char* action, const char* key,
                          Obj target = nullptr) {
        auto item = send(submenu, "addItemWithTitle:action:keyEquivalent:", cocoa::string(title),
                         selector(action), cocoa::string(key));
        if (target)
            send<void>(item, "setTarget:", target);
        return item;
    };
    auto appMenu = group("Tokyo Open Drive");
    entry(appMenu, "Tokyo Open Drive について", "orderFrontStandardAboutPanel:", "", app);
    entry(appMenu, "隠す", "hide:", "h", app);
    entry(appMenu, "Tokyo Open Drive を終了", "performClose:", "q", window);
    auto edit = group("編集");
    entry(edit, "取り消す", "undo:", "z");
    entry(edit, "カット", "cut:", "x");
    entry(edit, "コピー", "copy:", "c");
    entry(edit, "ペースト", "paste:", "v");
    entry(edit, "すべてを選択", "selectAll:", "a");
    auto view = group("ウインドウ");
    entry(view, "最小化", "performMiniaturize:", "m", window);
    entry(view, "閉じる", "performClose:", "w", window);
    const auto toggle = entry(view, "フルスクリーンを切り替える", "toggleFullScreen:", "f", window);
    send<void>(toggle, "setKeyEquivalentModifierMask:", command | control);
    send<void>(app, "setMainMenu:", Obj(bar));
}
struct Desktop {
    Obj app = send(type("NSApplication"), "sharedApplication");
    Owned window, field;
    Obj view = nullptr;
    CA::MetalLayer* metal = nullptr;
    // Over the Metal layer until the first frame is on it.
    Obj splash = nullptr;
    bool editing = false;
    explicit Desktop(bool smoke) {
        if (!app)
            throw std::runtime_error("NSApplication");
        send<BOOL>(app, "setActivationPolicy:", long(0));
        const auto display = send(type("NSScreen"), "mainScreen");
        const CGRect work = send<CGRect>(display, "visibleFrame");
        const double unit =
            std::floor(std::min({smoke ? 60. : 82., work.size.width * .9 / 16, work.size.height * .9 / 9}));
        const double width = unit * 16, height = unit * 9;
        window.replace(send(send(type("NSWindow"), "alloc"), "initWithContentRect:styleMask:backing:defer:",
                            CGRectMake(0, 0, width, height), 15ul, 2ul, no));
        if (!window)
            throw std::runtime_error("NSWindow");
        send<void>(window, "setReleasedWhenClosed:", no);
        send<void>(window, "setTitle:", cocoa::string("Tokyo Open Drive"));
        send<void>(window, "setContentMinSize:", CGSizeMake(832, 468));
        send<void>(window, "setAcceptsMouseMovedEvents:", yes);
        send<void>(window, "setCollectionBehavior:", 1ul << 7);
        view = send(window, "contentView");
        metal = CA::MetalLayer::layer();
        if (!metal)
            throw std::runtime_error("CAMetalLayer");
        send<void>(view, "setLayer:", metal);
        send<void>(view, "setWantsLayer:", yes);
        field.replace(send(send(type("NSTextField"), "alloc"), "initWithFrame:", CGRectMake(0, 0, 330, 32)));
        send<void>(field, "setBezeled:", no);
        send<void>(field, "setBordered:", no);
        send<void>(field, "setDrawsBackground:", no);
        send<void>(field, "setTextColor:", send(type("NSColor"), "whiteColor"));
        send<void>(field, "setFont:", send(type("NSFont"), "systemFontOfSize:", 15.));
        send<void>(field, "setPlaceholderString:", cocoa::string("駅名・スポット名を入力"));
        send<void>(field, "setFocusRingType:", 1ul);
        send<void>(field, "setUsesSingleLineMode:", yes);
        send<void>(field, "setHidden:", yes);
        send<void>(view, "addSubview:", Obj(field));
        menu(app, window);
        send<void>(window, "center");
        // Before finishLaunching, so a link that launched the app is not answered by AppKit alone.
        if (!smoke)
            listenForLinks();
        send<void>(app, "finishLaunching");
        if (smoke)
            send<void>(window, "orderBack:", Obj{});
        else {
            send<void>(window, "makeKeyAndOrderFront:", Obj{});
            send<void>(app, "activateIgnoringOtherApps:", yes);
        }
        send<void>(window, "makeFirstResponder:", Obj(window));
    }
    CGRect bounds() const { return send<CGRect>(view, "bounds"); }
    // The launch screen: Core Animation shows it, as there is no renderer yet to draw a HUD with.
    void showSplash(const LoadingLook& look) {
        const auto area = bounds();
        const bool tooSmall = area.size.width < 5 || area.size.height < 5;
        if (tooSmall)
            return;
        if (!splash) {
            splash = send(type("CALayer"), "layer");
            send<void>(metal, "addSublayer:", splash);
        }
        const auto [width, height] = fitWindow(area.size.width, area.size.height);
        const auto image = createLoadingImage(width, height, look);
        // Without a transaction of its own each picture would cross-fade into the next.
        const auto transaction = type("CATransaction");
        send<void>(transaction, "begin");
        send<void>(transaction, "setDisableActions:", yes);
        send<void>(splash, "setFrame:", area);
        send<void>(splash, "setContents:", image);
        send<void>(transaction, "commit");
        CGImageRelease(image);
    }
    void hideSplash() {
        if (!splash)
            return;
        send<void>(splash, "removeFromSuperlayer");
        splash = nullptr;
    }
    // Lets AppKit work for up to `seconds` while nothing can be played yet: moving, closing, the menus.
    void idle(double seconds) {
        const auto mode = cocoa::string("kCFRunLoopDefaultMode");
        const auto until = send(type("NSDate"), "dateWithTimeIntervalSinceNow:", seconds);
        while (const auto event =
                   send(app, "nextEventMatchingMask:untilDate:inMode:dequeue:", ~0ul, until, mode, yes)) {
            // A key with nothing to take it beeps; the menus' keys come with command.
            const auto kind = send<unsigned long>(event, "type");
            const bool key = kind == 10 || kind == 11;
            const bool shortcut = key && (send<unsigned long>(event, "modifierFlags") & command);
            if (!key || shortcut)
                send<void>(app, "sendEvent:", event);
        }
        send<void>(app, "updateWindows");
    }
    bool open() const {
        return send<BOOL>(window, "isVisible") || send<BOOL>(window, "isMiniaturized") ||
               send<BOOL>(app, "isHidden");
    }
    bool active() const {
        return send<BOOL>(app, "isActive") && send<BOOL>(window, "isKeyWindow") &&
               !send<BOOL>(window, "isMiniaturized");
    }
    bool visible() const {
        return send<BOOL>(window, "isVisible") && !send<BOOL>(window, "isMiniaturized") &&
               !send<BOOL>(app, "isHidden");
    }
    // Why not the launch's activateIgnoringOtherApps: with another app in use macOS turned it down, and
    // the window stayed behind.
    void bringForward() {
        send<void>(window, "makeKeyAndOrderFront:", Obj{});
        const auto self = send(type("NSRunningApplication"), "currentApplication");
        constexpr auto allWindows = 1ul << 0, ignoringOtherApps = 1ul << 1;
        send<BOOL>(self, "activateWithOptions:", allWindows | ignoringOtherApps);
    }
    string query() const {
        auto editor = send(field, "currentEditor");
        auto text = editor ? send(editor, "string") : send(field, "stringValue");
        const auto* value = send<const char*>(text, "UTF8String");
        return value ? value : "";
    }
    bool composing() const {
        const auto editor = send(field, "currentEditor");
        return editor && send<BOOL>(editor, "hasMarkedText");
    }
    void edit(const Game& game, const Overlay& ui) {
        if (!game.editing()) {
            if (!editing)
                return;
            send<BOOL>(window, "makeFirstResponder:", Obj(window));
            send<void>(field, "setHidden:", yes);
            editing = false;
            return;
        }
        const auto r = ui.textField();
        const auto dims = bounds().size;
        send<void>(
            field, "setFrame:",
            CGRectMake(r.x * dims.width, (1 - r.y - r.h) * dims.height, r.w * dims.width, r.h * dims.height));
        if (editing)
            return;
        send<void>(field, "setStringValue:", cocoa::string(game.query));
        send<void>(
            field, "setPlaceholderString:",
            cocoa::string(game.onAtlas() ? atlas::text::startMap_placeholder : "駅名・スポット名を入力"));
        send<void>(field, "setHidden:", no);
        send<BOOL>(window, "makeFirstResponder:", Obj(field));
        editing = true;
    }
};

} // namespace

bool keyPassed(const Game& game, Action act) {
    // On a map only its own keys and the ones that leave it: a letter must not open another page over it.
    const bool onMap = game.onAtlas() && !game.editing();
    if (onMap)
        return act == Action::Down || act == Action::Up || act == Action::Left || act == Action::Right ||
               act == Action::Accept || act == Action::Back || act == Action::Pause || act == Action::Sound ||
               act == Action::Capture;
    const bool scroll = act == Action::Down || act == Action::Up;
    return game.playing() || game.editing() || act == Action::Accept || act == Action::Back || scroll ||
           act == Action::Left || act == Action::Right || act == Action::Help || act == Action::Sound ||
           act == Action::Capture || act == Action::Credits || act == Action::Pause || act == Action::Warp ||
           act == Action::Phone || act == Action::Nav || act == Action::Replay || act == Action::Weather ||
           act == Action::Time || act == Action::WideMap;
}

namespace {
struct Input {
    std::array<bool, 256> keys{};
    unsigned long modifiers = 0;
    bool dragging = false;
    // A button down on a map: a tap when let go if it never moved far (atlas::Press), else a pan.
    std::optional<atlas::Press> press;
    atlas::Pixel pressedAt{}, lastAt{};
    Clock::time_point pressTime{};
    Screen last = Screen::Title;
    int padFlags = 0;
    PadMotion motion;
    Clock::time_point padAt = Clock::now();
    void clear() {
        keys.fill(false);
        modifiers = 0;
        dragging = false;
        press.reset();
    }
    // Returns whether the event was the map's.
    bool mapMouse(Game& game, Overlay& ui, unsigned long kind, float u, float v, bool inside, Obj event) {
        if (!game.onAtlas())
            return false;
        const auto at = ui.atlasPoint(u, v);
        const auto [w, h] = ui.atlasSize();
        game.layMap(w, h);
        if (kind == 1 && inside && ui.onAtlas(u, v)) {
            // Pressing the map leaves the search, as the Web's canvas takes the focus from the field.
            game.mapScreen.searching = false;
            press = atlas::Press{at.x, at.y, 0};
            pressedAt = lastAt = {u, v};
            pressTime = Clock::now();
            return true;
        }
        if (kind == 6 && press) {
            if (press->move(at.x, at.y)) {
                const auto before = ui.atlasPoint(float(lastAt.x), float(lastAt.y));
                game.mapPan(at.x - before.x, at.y - before.y);
            }
            lastAt = {u, v};
            return true;
        }
        if (kind == 2 && press) {
            const double heldMs = std::chrono::duration<double, std::milli>(Clock::now() - pressTime).count();
            const bool isTap = press->tap(heldMs);
            press.reset();
            if (isTap)
                ui.activate(game, float(pressedAt.x), float(pressedAt.y));
            return true;
        }
        const bool overMap = inside && ui.onAtlas(u, v);
        if (kind == 22 && overMap) {
            // The Web's wheel step (WHEEL_PER_PIXEL, WHEEL_PER_LINE), about the cursor. NSEvent's delta
            // is the DOM's with the sign turned: positive when the content is pushed down.
            const bool precise = send<BOOL>(event, "hasPreciseScrollingDeltas");
            const double perStep = precise ? atlas::WHEEL_PER_PIXEL : atlas::WHEEL_PER_LINE;
            const double dz = std::clamp(send<double>(event, "scrollingDeltaY") * perStep,
                                         -atlas::WHEEL_MAX_STEP, atlas::WHEEL_MAX_STEP);
            game.mapZoom(dz, at);
            return true;
        }
        if (kind == 30 && overMap) {
            // A trackpad pinch: magnification m scales the distance between the fingers by 1 + m, the
            // Web's log2(d1 / d0).
            const double m = send<double>(event, "magnification");
            if (m > -1)
                game.mapZoom(std::log2(1 + m), at);
            return true;
        }
        return false;
    }
    void tap(Game& game, const Overlay& ui, float u, float v) {
        if (!ui.activate(game, u, v))
            dragging = true;
    }
    bool key(Game& game, const Desktop& desk, Obj event, bool down) {
        const auto code = send<unsigned short>(event, "keyCode");
        if (code >= keys.size())
            return false;
        modifiers = send<unsigned long>(event, "modifierFlags");
        // Never record a text field's keystrokes, IME composition or system shortcuts.
        const auto record = [&] {
            log("input", {{"key", code}, {"down", down}, {"gameTime", game.seconds}, {"tick", game.ticks}});
        };
        if (!down) {
            if (keys[code] && !game.editing())
                record();
            keys[code] = false;
            return !game.editing();
        }
        if (modifiers & command) {
            if (code == 12 || code == 13) {
                game.quit = true;
                return true;
            }
            return false;
        }
        // A map's own keys while its search is not focused (tileMap.ts keydown): + / = and - zoom, and
        // / opens the search, swallowed so it is not typed into the field it opens.
        const bool onMap = game.onAtlas() && !game.editing();
        if (onMap) {
            // By the character typed, as the Web reads e.key: on a JIS keyboard + is Shift+; and the
            // US = key is ^.
            const auto typed = send(event, "characters");
            const auto* text = typed ? send<const char*>(typed, "UTF8String") : nullptr;
            const string key = text ? text : "";
            const bool zoomIn = key == "+" || key == "=", zoomOut = key == "-", find = key == "/";
            if (zoomIn || zoomOut || find) {
                game.action(zoomIn ? Action::MapZoomIn : zoomOut ? Action::MapZoomOut : Action::MapSearch);
                return true;
            }
        }
        const auto act = keyAction(code, game.prefs.ccd, (modifiers & shift) != 0);
        if (game.editing()) {
            if (desk.composing())
                return false;
            const bool option =
                act == Action::Accept || act == Action::Up || act == Action::Down || act == Action::Back;
            if (!option)
                return false;
            if (desk.editing && game.query != desk.query())
                game.setQuery(desk.query());
        }
        const bool repeat = send<BOOL>(event, "isARepeat");
        const bool driving =
            game.playing() && (code == 4 || code == 6 || code == 49 ||
                               (!game.prefs.ccd && (code == 0 || code == 1 || code == 2 || code == 13)));
        const bool binding = act != Action::None || driving;
        const TraceSpan input("keyboard");
        if (!repeat && binding && !game.editing()) {
            keys[code] = true;
            record();
        }
        const bool scroll = act == Action::Down || act == Action::Up;
        const bool arrow = scroll || act == Action::Left || act == Action::Right;
        const bool held = (scroll && game.editing()) || (onMap && arrow);
        if (repeat && !held)
            return true;
        if (!game.playing() && act == Action::None)
            return !game.editing();
        if (keyPassed(game, act))
            game.action(act);
        return true;
    }
    // ジャイロ操作: the pad's sensors handed to the game. They run while it is on, and while its page is
    // up so that the angle can be seen before it is switched on (padSettings.ts liveReadout).
    void gyro(Game& game, Obj controller) {
        const auto now = Clock::now();
        const double elapsed = std::chrono::duration<double>(now - padAt).count();
        padAt = now;
        const bool wanted = game.prefs.gyro.enabled || game.screen == Screen::Controller;
        const auto reading = motion.read(controller, wanted);
        if (reading.changed) {
            game.gyro.drop();
            game.environment.padName = motion.name();
            game.environment.padCategory = motion.category();
            game.environment.padMotion = motion.available();
        }
        game.gyro.follow(reading.sample, elapsed);
    }
    void gamepad(Game& game) {
        auto pads = send(type("GCController"), "controllers");
        const auto controller = send(pads, "firstObject");
        auto pad = send(controller, "extendedGamepad");
        gyro(game, pad ? controller : nullptr);
        if (!pad) {
            padFlags = 0;
            return;
        }
        auto value = [&](const char* name) { return send<float>(send(pad, name), "value"); };
        auto button = [&](const char* name) { return send<BOOL>(send(pad, name), "isPressed"); };
        int buttons = 0;
        auto edge = [&](const char* name, int mask, Action action) {
            if (!button(name))
                return;
            if (!(padFlags & mask))
                game.action(action);
            buttons |= mask;
        };
        // The stop's talk at the window answers A with its first choice (padProfile.ts maps a button to
        // Enter): why not the door there, it is refused while the police are dealing with the car, and
        // without a keyboard the stop would wait at the knock for good.
        const bool talking = game.playing() && game.police.dialogue();
        const bool doorButton = game.playing() && !talking;
        edge("buttonA", 1, doorButton ? Action::Door : Action::Accept);
        edge("buttonB", 2, game.playing() ? Action::Camera : Action::Back);
        edge("buttonY", 4, Action::Pilot);
        edge("buttonX", 8, Action::Nav);
        edge("buttonMenu", 16, Action::Pause);
        edge("leftShoulder", 32, Action::IndicatorsL);
        edge("rightShoulder", 64, Action::IndicatorsR);
        if (game.playing()) {
            const auto left = send(pad, "leftThumbstick");
            const auto right = send(pad, "rightThumbstick");
            const float steer = send<float>(send(left, "xAxis"), "value");
            const float look = send<float>(send(right, "xAxis"), "value");
            const float pushed = std::abs(steer) > .075f ? -steer : 0;
            game.keys.turn = tilt::turnOf(pushed, game.gyroTurn(), game.keys.turn);
            if (std::abs(look) > .1f)
                game.orbitBy(look * 6, 0);
            game.keys.throttle = std::max(game.keys.throttle, value("rightTrigger"));
            game.keys.brake = std::max(game.keys.brake, value("leftTrigger"));
        } else {
            auto dpad = send(pad, "dpad");
            const float x = send<float>(send(dpad, "xAxis"), "value"),
                        y = send<float>(send(dpad, "yAxis"), "value");
            if (std::abs(y) > .5f) {
                buttons |= 128;
                if (!(padFlags & 128))
                    game.action(y > 0 ? Action::Up : Action::Down);
            }
            if (std::abs(x) > .5f) {
                buttons |= 256;
                if (!(padFlags & 256))
                    game.action(x < 0 ? Action::Left : Action::Right);
            }
        }
        padFlags = buttons;
    }
    // Returns whether a key or the mouse did something, so that a window without the focus is redrawn.
    bool poll(Desktop& desk, Game& game, Overlay& ui, bool interactive) {
        bool acted = false;
        const auto mode = cocoa::string("kCFRunLoopDefaultMode");
        auto past = send(type("NSDate"), "distantPast");
        for (int i = 0; i < 512 && !game.quit; ++i) {
            const auto event =
                send(desk.app, "nextEventMatchingMask:untilDate:inMode:dequeue:", ~0ul, past, mode, yes);
            if (!event)
                break;
            const auto kind = send<unsigned long>(event, "type");
            bool used = false;
            const bool own = send(event, "window") == Obj(desk.window);
            // A click or a key the game takes is not passed on to AppKit, and left the window behind with
            // the game's clock stopped. Not in the smoke test: its events are not the player's.
            const bool reached = interactive && bringsForward(own, desk.active(), kind);
            if (reached)
                desk.bringForward();
            if (own && (kind == 10 || kind == 11))
                used = key(game, desk, event, kind == 10);
            if (own && kind == 12)
                modifiers = send<unsigned long>(event, "modifierFlags");
            if (own && ((kind >= 1 && kind <= 7) || kind == 22 || kind == 30)) {
                const auto location = send<CGPoint>(event, "locationInWindow");
                const auto size = desk.bounds().size;
                const float u = location.x / std::max(1., size.width),
                            v = 1 - location.y / std::max(1., size.height);
                const bool inside = !game.covered() && u >= 0 && v >= 0 && u < 1 && v < 1;
                // Off the window the pointer is on nothing: the toolbar by the right edge kept a button lit
                // and its tooltip up after the pointer left over it.
                ui.hover(inside ? u : -1, inside ? v : -1);
                if (kind == 2 || kind == 4)
                    dragging = false;
                const bool onField = ui.textField().contains(u, v);
                if (!onField && mapMouse(game, ui, kind, u, v, inside, event))
                    used = true;
                else if (inside && kind == 1 && !onField) {
                    tap(game, ui, u, v);
                    used = true;
                } else if (inside && kind == 3) {
                    dragging = true;
                    used = true;
                } else if ((kind == 6 || kind == 7) && dragging) {
                    game.orbitBy(send<double>(event, "deltaX"), send<double>(event, "deltaY"));
                    used = true;
                } else if (inside && kind == 22) {
                    const auto delta = send<double>(event, "scrollingDeltaY");
                    if ((game.typing() && u < .51f) || game.screen == Screen::Credits ||
                        game.screen == Screen::Notes || game.screen == Screen::Record ||
                        game.screen == Screen::Review || game.screen == Screen::Ticket) {
                        if (delta != 0)
                            game.action(delta > 0 ? Action::Up : Action::Down);
                    } else
                        game.zoomBy(float(delta));
                    used = true;
                }
            }
            acted = acted || used;
            if (!used)
                send<void>(desk.app, "sendEvent:", event);
            if (game.screen != last) {
                last = game.screen;
                clear();
            }
        }
        if (desk.editing && game.editing() && !desk.composing()) {
            const auto current = desk.query();
            if (game.query != current)
                game.setQuery(current);
        }
        if (game.playing()) {
            const bool wasd = !game.prefs.ccd;
            auto& k = game.keys;
            k.throttle = keys[126] || (wasd && keys[13]);
            k.brake = keys[125] || (wasd && keys[1]);
            k.turn = float(keys[123] || (wasd && keys[0])) - float(keys[124] || (wasd && keys[2]));
            k.handbrake = keys[49];
            k.reverseView = keys[6];
            k.horn = keys[4];
            k.run = modifiers & shift;
        }
        const bool pollController = interactive && desk.active();
        if (pollController)
            gamepad(game);
        else
            motion.rest();
        // Nor while another window has the pointer's events (AppKit sends this one no more moves).
        const bool elsewhere = interactive && !desk.active();
        if (elsewhere)
            ui.hover(-1, -1);
        send<void>(desk.app, "updateWindows");
        return acted;
    }
};

void testEvent(Desktop& desktop, unsigned short code, const char* key, bool down = true) {
    const auto label = cocoa::string(key);
    const auto event = send(type("NSEvent"),
                            "keyEventWithType:location:modifierFlags:timestamp:windowNumber:context:"
                            "characters:charactersIgnoringModifiers:isARepeat:keyCode:",
                            down ? 10ul : 11ul, CGPointZero, 0ul, 0.,
                            send<long>(desktop.window, "windowNumber"), Obj{}, label, label, no, code);
    if (!event)
        throw std::runtime_error("Test key event");
    send<void>(desktop.app, "postEvent:atStart:", event, no);
}
void exercise(Desktop& desk, Game& game, int frame) {
    switch (frame) {
    case 1: {
        const bool advanced = game.menuTime != 0 || game.ticks != 0 || game.screen != Screen::Title;
        if (advanced)
            throw std::runtime_error("The unfocused title frame must not advance the game");
        break;
    }
    case 2:
        testEvent(desk, 36, "\r");
        break;
    case 4:
        testEvent(desk, 13, "w");
        break;
    case 42:
        testEvent(desk, 13, "w", false);
        break;
    case 43:
        testEvent(desk, 49, " ");
        break;
    case 52:
        testEvent(desk, 49, " ", false);
        break;
    case 54:
        testEvent(desk, 29, "0");
        break;
    case 55:
        testEvent(desk, 8, "c");
        break;
    case 62:
        testEvent(desk, 46, "m");
        break;
    case 65:
        if (!game.typing() || !desk.editing)
            throw std::runtime_error("Search field not active");
        send<void>(desk.field, "setStringValue:", cocoa::string("銀座"));
        if (auto editor = send(desk.field, "currentEditor"))
            send<void>(editor, "setString:", cocoa::string("銀座"));
        break;
    case 67:
        if (!game.rows() || game.query != "銀座")
            throw std::runtime_error("Japanese query failed");
        testEvent(desk, 36, "\r");
        break;
    case 71:
        send<void>(desk.window, "setContentSize:", CGSizeMake(897, 563));
        break;
    case 76:
        testEvent(desk, 35, "p");
        break;
    case 79:
        if (game.screen != Screen::Paused)
            throw std::runtime_error("Pause key");
        testEvent(desk, 53, "\x1b");
        break;
    case 84:
        if (!game.playing() || game.camera != 1 || game.dayDistance < .35f || !game.mission)
            throw std::runtime_error("Desktop driving smoke test failed");
        log("desktop_test_passed", {{"frames", frame},
                                    {"travel", game.dayDistance},
                                    {"destination", game.mission->destination.name},
                                    {"width", desk.bounds().size.width},
                                    {"fps", game.environment.fps}});
        game.quit = true;
        break;
    default:
        break;
    }
}
// The screenshot: the frame drawn again without the HUD at 1920 × 1080 and read back here, the PNG made and
// written in the darkroom.
void screenshot(Renderer& renderer, Darkroom& darkroom, const fs::path& folder, const Frame& frame,
                const Journey& drive) {
    const auto pressed = std::time(nullptr);
    std::tm local{};
    localtime_r(&pressed, &local);
    const auto began = Clock::now();
    Darkroom::Job job;
    job.picture = renderer.draw(drive.region->scene, *drive.game.city, frame, fullHD.width, fullHD.height,
                                nullptr, true);
    if (!job.picture)
        throw std::runtime_error("Metal screenshot");
    job.drawUs = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count();
    job.gameTime = drive.game.seconds;
    job.paths = {darkroom.reserve(folder, local)};
    darkroom.save(std::move(job));
}
// The smoke test's screenshot: the one file of its folder, under the Web's name, whole and of its size. The
// folder goes with it.
void checkScreenshot(const fs::path& folder) {
    vector<fs::path> files;
    for (const auto& entry : fs::directory_iterator(folder))
        files.push_back(entry.path());
    if (files.size() != 1)
        throw std::runtime_error("The smoke test must leave one screenshot and nothing beside it, not " +
                                 std::to_string(files.size()) + " files");
    const auto file = files.front().filename().string();
    const bool isNamed = file.starts_with(photo::filePrefix) && file.ends_with(photo::fileSuffix) &&
                         file.size() == std::strlen(photo::filePrefix) + 15 + std::strlen(photo::fileSuffix);
    const auto picture = decodeImage(readBytes(files.front()));
    const bool isWhole = Resolution{picture.width, picture.height} == fullHD;
    if (!isNamed || !isWhole)
        throw std::runtime_error("Desktop screenshot smoke test failed: " + file);
    fs::remove_all(folder);
}
// What a map screen shows, as one value to compare between frames.
string mapLook(const Game& game, const AtlasTiles& tiles, const Overlay& ui) {
    const auto& m = game.mapScreen;
    const auto mouse = ui.pointer();
    std::ostringstream out;
    out << m.view.lat << ',' << m.view.lon << ',' << m.view.zoom << ',' << tiles.generation() << ','
        << mouse.x << ',' << mouse.z << ',' << (m.chosen ? m.chosen->name + m.chosen->value : "-") << ','
        << m.message << ',' << m.results.size() << ',' << game.query << ',' << m.searching << ','
        << game.streaming();
    return out.str();
}
} // namespace

struct TestWindow::Impl : Desktop {
    explicit Impl(Renderer& renderer) : Desktop(true) {
        renderer.attach(metal);
        send<void>(window, "setTitle:", cocoa::string("Tokyo Open Drive  ·  API"));
    }
};
TestWindow::TestWindow(Renderer& renderer) : impl(std::make_unique<Impl>(renderer)) {
}
TestWindow::~TestWindow() = default;
bool TestWindow::poll() {
    const auto mode = cocoa::string("kCFRunLoopDefaultMode");
    auto past = send(type("NSDate"), "distantPast");
    // A test window only presents steps issued over the API. AppKit still owns resize and close.
    for (int i = 0; i < 512; ++i) {
        const auto event =
            send(impl->app, "nextEventMatchingMask:untilDate:inMode:dequeue:", ~0ul, past, mode, yes);
        if (!event)
            break;
        send<void>(impl->app, "sendEvent:", event);
    }
    send<void>(impl->app, "updateWindows");
    return impl->open();
}
std::pair<int, int> TestWindow::size(Resolution target) const {
    const auto size = impl->bounds().size;
    const auto [w, h] = fitWindow(size.width, size.height, target);
    return {w, h};
}

namespace {
struct Launch {
    std::unique_ptr<Renderer> renderer;
    std::unique_ptr<Region> region;
};
// Builds the renderer and the bundled streets off the main thread, the window showing how far they
// are. Before, there was no window for 1.2-1.8 s and then a black one for 0.6-2.5 s.
Launch launch(const Catalog& catalog, Desktop& window, bool still, bool antialias) {
    arrival::Progress progress;
    progress.begin(arrival::Stage::Renderer);
    auto pending = std::async(std::launch::async, [&, origin = Trace::current()] {
        const auto pool = autoreleasePool();
        const TraceSpan span("launch", {}, origin);
        Launch next;
        next.renderer = std::make_unique<Renderer>(catalog, RenderMode::Auto, antialias);
        next.region =
            std::make_unique<Region>(catalog, *next.renderer, Point{}, Survey{}, Moment{}, progress);
        return next;
    });
    const auto began = Clock::now();
    LoadingLook look;
    look.brand = true;
    look.still = still;
    log("loading_shown", {{"kind", "launch"}});
    do {
        const auto pool = autoreleasePool();
        const auto load = progress.load();
        look.stage = arrival::describe(load.stage);
        look.progress = std::max(look.progress, arrival::launchShare(load));
        look.clock = std::chrono::duration<float>(Clock::now() - began).count();
        window.showSplash(look);
        window.idle(1. / 30);
    } while (window.open() && pending.wait_for(0s) != std::future_status::ready);
    auto done = pending.get();
    log("loading_lifted",
        {{"kind", "launch"},
         {"reason", "ready"},
         {"durationUs",
          std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count()}});
    return done;
}
bool reduceMotion() {
    const auto workspace = send(type("NSWorkspace"), "sharedWorkspace");
    return send<BOOL>(workspace, "accessibilityDisplayShouldReduceMotion");
}
} // namespace

int desktop(const Catalog& catalog, bool smoke, bool offline) {
    Desktop window(smoke);
    const bool still = reduceMotion();
    const fs::path savePath =
        smoke ? fs::path{} : homePath() / "Library/Application Support/dev.kexi.tokyo-open-drive/drive.json";
    // The smoke test's screenshot goes to a folder of its own, not among the player's pictures.
    const fs::path photoFolder =
        smoke ? fs::temp_directory_path() / ("tokyo-open-drive-smoke-" + std::to_string(::getpid()))
              : homePath() / "Pictures/Tokyo Open Drive";
    // The smoke test draws the default 画質 whatever the player saved.
    const auto launched = smoke ? defaultGraphics() : savedGraphics(savePath);
    auto [prepared, region] = launch(catalog, window, still, antialiasOn(launched));
    Renderer& renderer = *prepared;
    renderer.attach(window.metal);
    Journey drive(catalog, renderer, std::move(region));
    auto& game = drive.game;
    const string gpu = renderer.deviceName();
    // Beside drive.json; none for the smoke test, so it never writes into the player's history.
    const fs::path recordPath = smoke ? fs::path{} : savePath.parent_path() / "violations.json";
    if (!smoke)
        game.restore(savePath);
    game.loadHistory(recordPath);
    game.realClock = true;
    // What the renderer was made with, should the save have changed between the two reads.
    game.graphicsLoaded = launched;
    // The desktop plays today in Japan; the API keeps its fixed day for reproducible runs.
    game.firstDay = tokyoDate(std::time(nullptr));
    // The patrols come by on the desktop (Game makes them off for the tests that build one).
    game.police.enabled = true;
    const auto today = game.moment();
    log("clock_set", {{"date", formatDate(today.date)},
                      {"weekday", today.weekday},
                      {"hour", today.hour},
                      {"reason", "launch"}});
    if (smoke || offline)
        game.streamingOverride = false;
    game.environment.hardware = gpu + "  /  " + (renderer.backend() == "metal4" ? "Metal 4" : "Metal");
    Input input;
    Overlay ui;
    Hud hud;
    std::unique_ptr<Sound> sound;
    bool active = false;
    bool pendingFrame = true;
    int frame = 0, frames = 0;
    float time = 0, redraw = 0, save = 0, recordsDue = 0;
    auto last = Clock::now();
    const auto firstFrameDeadline = last + 5s;
    auto screen = game.screen;
    auto minute = game.moment().minutes();
    string shownLook;
    ui.tiles = &drive.tiles;
    ui.still = still;
    // Whether a seal was on the screen at the last HUD drawing, so a map draws once more as it goes.
    bool stamped = false;
    // Whether the shutter's flash was: the HUD is drawn once more without it.
    bool flashed = false;
    Darkroom darkroom;
    while (!game.quit && window.open()) {
        const auto pool = autoreleasePool();
        const auto now = Clock::now();
        const float dt = std::min(.1f, std::chrono::duration<float>(now - last).count());
        last = now;
        if (smoke)
            exercise(window, game, frame);
        const bool acted = input.poll(window, game, ui, !smoke);
        if (game.quit || !window.open())
            break;
        // macOS may refuse the activation a link asks for, and an unfocused window only paints
        // a pending frame: without this the new start or route stays invisible until a click.
        const bool linked = !smoke && openLinks(game, window.app, window.window);
        const bool touched = linked || (acted && !smoke);
        if (touched) {
            pendingFrame = true;
            redraw = 0;
        }
        // Forcing focus on every smoke-test frame hides an empty window on background launch.
        const bool missingTitle = smoke && frame == 0 && now >= firstFrameDeadline;
        if (missingTitle)
            throw std::runtime_error("No title frame submitted before activation");
        const bool focused = smoke ? frame > 0 : window.active();
        const bool lostFocus = !focused && active;
        if (lostFocus) {
            input.clear();
            game.keys = {};
            if (game.playing())
                game.action(Action::Pause);
            persist(game, savePath);
            game.keepHistory(recordPath);
            pendingFrame = true;
        }
        active = focused;
        ui.shutter = std::max(0.f, ui.shutter - dt);
        // Not while another window is in front, where the frame left on the screen would stay white: the one
        // painted as the focus goes has its HUD drawn anew.
        if (!active) {
            ui.shutter = 0;
            redraw = flashed ? 0 : redraw;
        }
        for (const auto& done : darkroom.drain()) {
            const bool flashes = tellPicture(game, done, still || !active);
            if (flashes)
                ui.shutter = photo::flashSeconds;
            // The flash, and on the road the toast, at the next drawing: now.
            redraw = 0;
        }
        // AppKit can show the window before it becomes key. Waiting for focus here
        // would leave a visible Metal layer empty until the first click.
        const bool loading = !smoke && drive.busy();
        const auto mode = desktopFrame(window.visible(), active, pendingFrame, loading);
        const bool idle = mode == DesktopFrame::Idle;
        if (idle) {
            if (sound)
                sound->update(game, false);
            std::this_thread::sleep_for(40ms);
            continue;
        }
        const bool animate = mode == DesktopFrame::Animate;
        const bool loads = !smoke && mode != DesktopFrame::PaintOnly;
        if (loads)
            drive.update(dt);
        // A frame painted without the focus too: a drive begun there has left the title.
        if (!smoke)
            drive.cover(dt, still);
        if (animate) {
            game.update(smoke ? 1.f / 60 : dt);
            const bool startSound = !smoke && !sound && game.playing() && !game.prefs.muted;
            if (startSound)
                sound = std::make_unique<Sound>();
        }
        if (sound)
            sound->update(game, animate && !game.covered());
        const auto size = window.bounds().size;
        const bool tooSmall = size.width < 5 || size.height < 5;
        if (tooSmall) {
            std::this_thread::sleep_for(40ms);
            continue;
        }
        const auto [width, height] = fitWindow(size.width, size.height, renderTarget(game.prefs.graphics));
        const bool unexpected = smoke && frame == 0 && Resolution{width, height} != fullHD;
        if (unexpected)
            throw std::runtime_error("Initial desktop drawable must be 1920 x 1080");
        const int clock = game.moment().minutes();
        const int ow = std::min(width, fullHD.width), oh = int(std::round(float(height) * ow / width));
        redraw -= dt;
        const bool changed = game.screen != screen || hud.width != ow || hud.height != oh || minute != clock;
        // A map is drawn again only when something on it changed: its CPU drawing of ~30 tiles and the
        // play area's edge is not repeated 30 times a second for nothing.
        const auto look = game.onAtlas() ? mapLook(game, drive.tiles, ui) : string{};
        const bool mapChanged = game.onAtlas() && look != shownLook;
        // A seal moves on every frame until it is gone, a map's own drawing waiting for a change or not.
        const bool stamping = stamped || !game.stamps.empty();
        const bool flashing = flashed || ui.shutter > 0;
        const bool mapDue = mapChanged || ((stamping || flashing) && redraw <= 0);
        const bool due = game.onAtlas() ? mapDue : redraw <= 0 || game.typing();
        if (due || changed) {
            screen = game.screen;
            minute = clock;
            shownLook = look;
            hud = renderer.hud(ui, game, ow, oh, true);
            stamped = !game.stamps.empty();
            flashed = ui.shutter > 0;
            if (game.onAtlas()) {
                const auto [mapW, mapH] = ui.atlasSize();
                game.layMap(mapW, mapH);
            }
            window.edit(game, ui);
            redraw = 1.f / 30;
        }
        auto view = game.frame();
        if (loads)
            drive.updateGround(view.camera.eye);
        // Under the loading screen the frame is not the moment's: the shots wait for the first shown.
        const bool shotsDue = !game.shotsDue.empty() && !game.covered();
        if (shotsDue)
            keepShots(renderer, drive.region->scene, game, view, width, height, darkroom);
        const bool capture = animate && game.photo;
        if (capture) {
            game.photo = false;
            try {
                screenshot(renderer, darkroom, photoFolder, view, drive);
            } catch (const std::exception& e) {
                game.say(words::toast_screenshotFailed, true);
                log("photo_failed", {{"reason", e.what()}});
            }
        }
        // The sun's reading settles over the time since the last frame shown (lensFlare.ts update), the
        // photo above having taken its own raw reading. Why the window's time and not the game's: the
        // Web settles over performance.now(), so a paused game still catches up with what the view sees.
        view.flareSettle = optics::flareSettle(smoke ? 1.f / 60 : dt);
        const bool submitted = renderer.present(drive.region->scene, *game.city, view, width, height, hud);
        if (!submitted) {
            std::this_thread::sleep_for(40ms);
            continue;
        }
        // Once more after the last loading frame, which was drawn before the load ended.
        pendingFrame = mode == DesktopFrame::Load;
        const bool first = frame == 0;
        if (first)
            window.hideSplash();
        if (first)
            log("desktop_first_frame", {{"width", width}, {"height", height}, {"focused", focused}});
        ++frame;
        if (!animate) {
            std::this_thread::sleep_until(now + 33333us);
            continue;
        }
        ++frames;
        time += dt;
        save += dt;
        if (time >= 1) {
            game.environment.fps = frames / time;
            time = 0;
            frames = 0;
        }
        if (save > 20) {
            persist(game, savePath);
            save = 0;
        }
        recordsDue += dt;
        if (recordsDue * 1000 >= float(record::saveIntervalMs)) {
            game.keepHistory(recordPath);
            recordsDue = 0;
        }
        if (!smoke) {
            const auto cap = game.playing() ? 16666us : 33333us;
            std::this_thread::sleep_until(now + cap);
        }
    }
    input.motion.rest();
    renderer.wait();
    for (const auto& done : darkroom.finish())
        tellPicture(game, done, true);
    if (smoke)
        checkScreenshot(photoFolder);
    persist(game, savePath);
    game.keepHistory(recordPath);
    send<void>(window.window, "orderOut:", Obj{});
    return 0;
}

int measureDrive(const Catalog& catalog, float seconds, const fs::path& tiles) {
    using Ms = std::chrono::duration<double, std::milli>;
    const auto renderer = std::make_unique<Renderer>(catalog, RenderMode::Auto, true);
    arrival::Progress progress;
    Journey drive(catalog, *renderer,
                  std::make_unique<Region>(catalog, *renderer, Point{}, Survey{}, Moment{}, progress), tiles);
    auto& game = drive.game;
    game.streamingOverride = true;
    game.prefs.muted = true;
    game.prefs.speech = false;
    game.action(Action::Start);
    Overlay ui;
    Hud hud;
    // The central starts, in a round: each leg is one to three kilometres of 銀座, 芝 and 丸の内.
    constexpr std::array<int, 6> legs{1, 2, 8, 1, 0, 6};
    size_t leg = 0;
    int arrivals = 0, givenUp = 0, seen = 0;
    float redraw = 0, still = 0, nextMemory = 0;
    struct Shown {
        double at, work, interval;
    };
    vector<Shown> frames;
    struct Swap {
        double at;
        float asked, install;
    };
    vector<Swap> swaps;
    uint64_t mostFootprint = 0, mostResident = 0;
    const auto percentile = [](vector<double> list, double share) {
        if (list.empty())
            return 0.;
        std::sort(list.begin(), list.end());
        return list[size_t(double(list.size() - 1) * share)];
    };
    const auto spread = [&](const vector<double>& list) {
        return Json{
            {"median", percentile(list, .5)}, {"p99", percentile(list, .99)}, {"worst", percentile(list, 1)}};
    };
    const auto depart = [&] {
        still = 0;
        game.driver.belt = true;
        game.guideTo(catalog.starts.at(size_t(legs[leg])));
        game.action(Action::Pilot);
    };
    const auto print = [](const Json& row) { std::cout << row.dump() << std::endl; };
    // The town has to be in before the clock starts.
    while (!game.city->survey.online()) {
        const auto pool = autoreleasePool();
        drive.update(1.f / 60);
        std::this_thread::sleep_for(5ms);
    }
    depart();
    const auto began = Clock::now();
    const auto clock = [&] { return std::chrono::duration<double>(Clock::now() - began).count(); };
    drive.installs = 0;
    auto last = Clock::now();
    while (clock() < seconds) {
        const auto pool = autoreleasePool();
        const auto now = Clock::now();
        const double interval = Ms(now - last).count();
        const float dt = std::min(.1f, float(interval) * 1e-3f);
        last = now;
        const float before = game.dayDistance;
        drive.update(dt);
        game.update(dt);
        redraw -= dt;
        if (redraw <= 0) {
            hud = renderer->hud(ui, game, fullHD.width, fullHD.height, true);
            redraw = 1.f / 30;
        }
        const auto view = game.frame();
        renderer->draw(drive.region->scene, *game.city, view, fullHD.width, fullHD.height, &hud, false);
        frames.push_back({clock(), Ms(Clock::now() - now).count(), interval});
        if (drive.installs != seen) {
            seen = drive.installs;
            swaps.push_back({clock(), drive.askedMs, drive.installMs});
        }
        still = game.dayDistance - before > .001f ? 0.f : still + dt;
        const bool arrived = game.record.trips > arrivals;
        // A red light holds a car for some 90 s at most.
        const bool stuck = still > 150 || (!game.automatic && still > 5);
        if (arrived || stuck) {
            arrivals = game.record.trips;
            givenUp += stuck && !arrived;
            print({{"event", arrived ? "arrived" : "given_up"},
                   {"at", clock()},
                   {"leg", catalog.starts.at(size_t(legs[leg])).name},
                   {"x", game.driver.car.p.x},
                   {"z", game.driver.car.p.z}});
            leg = (leg + 1) % legs.size();
            depart();
        }
        if (clock() >= nextMemory) {
            const auto footprint = web::footprint(), resident = web::resident();
            mostFootprint = std::max(mostFootprint, footprint);
            mostResident = std::max(mostResident, resident);
            if (int(nextMemory) % 60 == 0)
                print({{"event", "memory"},
                       {"at", clock()},
                       {"footprintMB", double(footprint) / 1e6},
                       {"residentMB", double(resident) / 1e6}});
            nextMemory += 1;
        }
        std::this_thread::sleep_until(now + 16666us);
    }
    renderer->wait();
    vector<double> work, intervals, near, nearIntervals, asked, install;
    for (const auto& f : frames) {
        work.push_back(f.work);
        intervals.push_back(f.interval);
        // Two seconds either side of an install, which is one frame among them.
        const bool isNear =
            std::any_of(swaps.begin(), swaps.end(), [&](const Swap& s) { return std::abs(s.at - f.at) < 2; });
        if (isNear) {
            near.push_back(f.work);
            nearIntervals.push_back(f.interval);
        }
    }
    for (const auto& s : swaps) {
        asked.push_back(s.asked);
        install.push_back(s.install);
        print({{"event", "swap"}, {"at", s.at}, {"readyMs", s.asked}, {"installMs", s.install}});
    }
    print({{"event", "summary"},
           {"webRoads", web::enabled()},
           {"seconds", clock()},
           {"distanceM", game.dayDistance},
           {"arrivals", arrivals},
           {"givenUp", givenUp},
           {"violations", game.tickets.size()},
           {"swaps", swaps.size()},
           {"readyMs", spread(asked)},
           {"installMs", spread(install)},
           {"frames", frames.size()},
           {"frameWorkMs", spread(work)},
           {"frameIntervalMs", spread(intervals)},
           {"swapFrameWorkMs", spread(near)},
           {"swapFrameIntervalMs", spread(nearIntervals)},
           {"mostFootprintMB", double(mostFootprint) / 1e6},
           {"mostResidentMB", double(mostResident) / 1e6}});
    return 0;
}
} // namespace tokyo
