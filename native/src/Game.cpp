#include "Game.hpp"
#include "CabinRules.hpp"
#include "GroundRules.hpp"
#include "Keys.hpp"
#include "Optics.hpp"
#include "SanctionRules.hpp"
#include "StampRules.hpp"
#include "TicketForm.hpp"
#include "TreeRules.hpp"
#include "Violations.hpp"
#include "VolumeCredits.hpp"
#include "Wording.hpp"
#include <chrono>
#include <ctime>
#include <iomanip>
#include <sstream>
#include <utility>

namespace tokyo {
const std::map<string, Action> actions = {{"start", Action::Start},
                                          {"accept", Action::Accept},
                                          {"back", Action::Back},
                                          {"up", Action::Up},
                                          {"down", Action::Down},
                                          {"left", Action::Left},
                                          {"right", Action::Right},
                                          {"pilot", Action::Pilot},
                                          {"pause", Action::Pause},
                                          {"resume", Action::Resume},
                                          {"map", Action::Nav},
                                          {"mission", Action::Mission},
                                          {"cancel", Action::CancelRoute},
                                          {"home", Action::Home},
                                          {"reset", Action::Reset},
                                          {"camera", Action::Camera},
                                          {"previousCamera", Action::PreviousCamera},
                                          {"time", Action::Time},
                                          {"weather", Action::Weather},
                                          {"door", Action::Door},
                                          {"engine", Action::Engine},
                                          {"talk", Action::Talk},
                                          {"taxi", Action::Taxi},
                                          {"phone", Action::Phone},
                                          {"light", Action::Lights},
                                          {"beam", Action::Beam},
                                          {"wiper", Action::Wipers},
                                          {"leftIndicator", Action::IndicatorsL},
                                          {"rightIndicator", Action::IndicatorsR},
                                          {"hazard", Action::Hazard},
                                          {"belt", Action::Belt},
                                          {"help", Action::Help},
                                          {"settings", Action::Settings},
                                          {"credits", Action::Credits},
                                          {"notes", Action::Notes},
                                          {"minimap", Action::MiniMap},
                                          {"replay", Action::Replay},
                                          {"stats", Action::Stats},
                                          {"newDay", Action::NextDay},
                                          {"medical", Action::Emergency},
                                          {"police", Action::Police},
                                          {"appear", Action::Appear},
                                          {"pay", Action::Pay},
                                          {"title", Action::Title},
                                          {"warp", Action::Warp},
                                          {"stations", Action::Stations},
                                          {"select", Action::Click},
                                          {"hud", Action::Hud},
                                          {"ground", Action::Ground},
                                          {"elevation", Action::Elevation},
                                          {"resetView", Action::ResetView},
                                          {"paint", Action::Paint},
                                          {"traffic", Action::Traffic},
                                          {"rules", Action::Rules},
                                          {"layout", Action::Layout},
                                          {"graphics", Action::Graphics},
                                          {"graphicsPreset", Action::GraphicsPreset},
                                          {"graphicsItem", Action::GraphicsItem},
                                          {"bloom", Action::Bloom},
                                          {"blur", Action::Blur},
                                          {"flare", Action::Flare},
                                          {"farLights", Action::FarLights},
                                          {"startMap", Action::StartMap},
                                          {"mapZoomIn", Action::MapZoomIn},
                                          {"mapZoomOut", Action::MapZoomOut},
                                          {"mapSearch", Action::MapSearch},
                                          {"startHere", Action::StartHere},
                                          {"wideMap", Action::WideMap},
                                          {"mapHere", Action::MapHere},
                                          {"setDestination", Action::SetDestination},
                                          {"warpHere", Action::WarpHere},
                                          {"expressway", Action::Expressway},
                                          {"rainGlass", Action::RainGlass},
                                          {"charm", Action::Charm},
                                          {"controller", Action::Controller},
                                          {"gyro", Action::Gyro},
                                          {"gyroRange", Action::GyroRange},
                                          {"gyroInvert", Action::GyroInvert},
                                          {"gyroCentre", Action::GyroCentre},
                                          {"toolbar", Action::Toolbar},
                                          {"course", Action::Course},
                                          {"review", Action::Review},
                                          {"replayRecord", Action::ReplayRecord},
                                          {"ticket", Action::ViewTicket},
                                          {"choose", Action::Choose}};

namespace {
string describeAction(Action action) {
    for (const auto& [name, value] : actions)
        if (value == action)
            return name;
    switch (action) {
    case Action::Online:
        return "online";
    case Action::Sound:
        return "sound";
    case Action::Volume:
        return "volume";
    case Action::Speech:
        return "speech";
    case Action::Capture:
        return "photo";
    case Action::MapPoint:
        return "mapPoint";
    case Action::Quit:
        return "quit";
    default:
        return "none";
    }
}
// The expressway's spots a query finds in 移動's list (warp.ts searchPlaces: every word of the query
// in the folded name, kind and other names), nearest first as the list is; all of them before a query.
// Why not catalog.search's lower-case match: the spots are 移動's own (main.ts expresswayPlaces), found
// by their kind and 高速 / 都市高速 / expressway as on the Web.
vector<int> spotsFound(const Catalog& catalog, Point here, const string& query) {
    // Why not an istringstream's words: it parts them at ASCII spaces only, and a query typed with an
    // IME's full-width space found nothing here while 広域地図 (atlas::Finder) found it.
    const auto words = atlas::searchWords(query);
    vector<std::pair<float, int>> found;
    for (size_t i = 0; i < catalog.expressway.size(); ++i) {
        const auto& spot = catalog.expressway[i];
        const auto hay =
            atlas::fold(spot.name) + atlas::fold(Catalog::spotKind(spot.role)) + atlas::fold(rules::XW_AKA);
        const bool isMatch = std::all_of(words.begin(), words.end(),
                                         [&](const string& w) { return hay.find(w) != string::npos; });
        if (!isMatch)
            continue;
        found.emplace_back(squared(catalog.spotPlace(int(i)).p - here), Game::spotBase + int(i));
    }
    std::stable_sort(found.begin(), found.end(),
                     [](const auto& a, const auto& b) { return a.first < b.first; });
    vector<int> ids;
    ids.reserve(found.size());
    for (const auto& [gap, id] : found)
        ids.push_back(id);
    return ids;
}
string padded(int n) {
    return (n < 10 ? "0" : "") + std::to_string(n);
}
constexpr unsigned paints[] = {0x124dba, 0xe6e2d9, 0xa31d35, 0x28313d, 0x0d5a54, 0xf4a12e};
constexpr const char* moments[] = {"朝", "昼", "夕方", "夜", "東京の現在時刻"};
constexpr const char* skies[] = {"晴れ", "小雨", "雨", "アメダス"};
constexpr const char* angles[] = {"追従", "運転席", "ボンネット", "俯瞰", "遠景"};
} // namespace
string duration(float seconds) {
    const int n = std::max(0, int(std::ceil(seconds)));
    return std::to_string(n / 60) + ":" + padded(n % 60);
}
string timeLabel(float hour) {
    const int n = int(std::round(hour * 60)) % 1440;
    return padded(n / 60) + ":" + padded(n % 60);
}
vector<string> creditLines(const Catalog& catalog) {
    vector<string> sources = {
        "TOKYO OPEN DRIVE   © Kei Nakayama   /   MIT License",
        "国土地理院　地理院タイル（" + string(rules::far::PHOTO_NAME) +
            "・標高タイル・ベクトルタイル提供実験、出発地の地図と広域地図の標準地図）　"
            "https://maps.gsi.go.jp/development/ichiran.html",
        "国土交通省　3D 都市モデル（Project PLATEAU）建築物 LOD1・道路 LOD2・" +
            string(rules::ground::orthoName) + "（" + rules::ground::service +
            "から取得）　https://www.mlit.go.jp/plateau/",
        "© OpenStreetMap contributors　ODbL 1.0　https://www.openstreetmap.org/copyright",
        chain::credit,
        chain::creditSource,
        chain::creditFiction,
        "日本道路交通情報センター　交通規制情報（警視庁）　https://www.jartic.or.jp/",
        "気象庁　アメダス（東京）　https://www.jma.go.jp/",
        tide::credit,
        tide::use,
        "公共交通オープンデータセンター　東京都交通局 バス情報　https://www.odpt.org/",
        "東京都オープンデータカタログサイト　https://catalog.data.metro.tokyo.lg.jp/",
        rules::trees::surveyCredit,
        rules::trees::surveyChanges,
        "Apple metal-cpp ・ Draco ・ nlohmann/json ・ earcut.hpp　同梱の Resources/licenses "
        "に各ライセンスを収録",
        "ゲーム内の経路・規制・違反判定はシミュレーション用です。"};
    sources.insert(sources.end() - 2, std::begin(rules::volume::credits), std::end(rules::volume::credits));
    if (!catalog.release.empty())
        sources.insert(sources.begin() + 1, catalog.release);
    sources.insert(sources.end(), catalog.attribution.begin(), catalog.attribution.end());
    return sources;
}
string metres(float d) {
    if (d < 1000)
        return std::to_string(int(std::round(d))) + " m";
    std::ostringstream out;
    out << std::fixed << std::setprecision(1) << d * .001f << " km";
    return out.str();
}
float Preferences::hour() const {
    constexpr float times[] = {7.f, 13.f, 17.45f, 21.25f};
    if (clock)
        return *clock;
    if (moment < 4)
        return times[moment];
    return tokyoHour(std::time(nullptr));
}
int Preferences::bloom() const {
    // OpticsRules.cmake reads the bloom modes from the same row of graphics.ts, so every value has one.
    return std::max(0, optics::bloomIndex(graphics.value("bloom")));
}
float Preferences::rain(const Weather& live) const {
    if (weather == 3)
        return live.valid ? saturate(live.rain * .65f) : 0;
    return weather == 2 ? 1.f : weather == 1 ? .36f : 0;
}
float Preferences::rainMmH(const Weather& live) const {
    // AMeDAS reports a 10-minute total; six of them make the hourly rate, as in weatherSpells.ts.
    const bool measured = weather == 3;
    if (measured)
        return live.valid ? std::max(0.f, live.rain * 6) : 0;
    // 雨 is the Web's steady 本降り. 小雨 exists only here: the same share of it as the rain factor
    // the Mac already uses for its spray and grip, not a figure of its own (knowledge/metal-desktop.md).
    return cabin::STEADY_RAIN_MM_H * rain(live);
}
F4 Preferences::color() const {
    return rgb(paints[paint]);
}

Game::Game(const Catalog& source, const City& initial)
    : catalog(source), city(&initial), cabin(readCabin(source.root)), home(catalog.starts.front()) {
    reset(initial.center);
}
RuleClock Game::ruleClock() const {
    return {moment().minutes(), city->graph.rulesAt.weekday};
}
Moment Game::moment() const {
    const bool live = prefs.moment == 4 && !prefs.clock;
    if (!live)
        return momentOf(addDays(firstDay, days), prefs.hour());
    // Read the wall clock once so that the date and the hour agree across midnight. Tokyo's
    // current time is today's date, not the launch day's: the Web's real mode follows the wall too.
    const auto now = std::time(nullptr);
    return momentOf(addDays(tokyoDate(now), days), tokyoHour(now));
}
float Game::tideNow() const {
    if (tideOverride)
        return *tideOverride;
    return tides.at(tide::hourOfYear(moment()));
}
float Game::leftTime() const {
    if (!mission || mission->seconds == 0)
        return 0;
    return std::max(0.f, mission->seconds - (seconds - mission->started));
}
int Game::fare() const {
    return 500 + 100 * int(std::ceil(std::max(0.f, taxiDistance - 1000) / 232.f));
}
int Game::rows() const {
    if (typing())
        return int(choices.size());
    if (screen == Screen::Credits)
        return int(creditLines(catalog).size());
    if (screen == Screen::Notes)
        return int(catalog.notes.size());
    if (screen == Screen::Record)
        return int(tickets.size());
    if (screen == Screen::Review)
        return int(history.size() + tickets.size());
    return int(catalog.starts.size());
}
Place Game::item(int row) const {
    if (row < 0 || row >= rows())
        return {};
    const int id = choices.at(row);
    if (id >= spotBase)
        return catalog.spotPlace(id - spotBase);
    return id < 0 ? catalog.starts.at(-1 - id) : catalog.places.at(id);
}
int Game::selectionStart() const {
    return clamp(selected - 3, 0, std::max(0, rows() - 7));
}
void Game::setQuery(const string& search) {
    query = search;
    selected = 0;
    if (onAtlas()) {
        searchMap();
        return;
    }
    choices = catalog.search(position(), query, stations);
    // 移動's list alone has the expressway's spots (main.ts warpPlaces), before the places: the starts,
    // then the spots, then the places, or the spots found and then the places found. Not 駅のみ.
    const bool isWarpList = screen == Screen::Locations && !stations;
    if (!isWarpList)
        return;
    const auto spots = spotsFound(catalog, position(), query);
    choices.insert(choices.begin(), spots.begin(), spots.end());
    if (query.empty())
        for (int i = int(catalog.starts.size()); i > 0; --i)
            choices.insert(choices.begin(), -i);
}
void Game::setGraphics(const GraphicsSettings& next) {
    const auto changed = changedRows(prefs.graphics, next);
    const bool isDensityChanged = trafficDensity(prefs.graphics) != trafficDensity(next);
    prefs.graphics = next;
    if (changed.empty())
        return;
    log("graphics_changed",
        {{"graphics", toJson(next)}, {"changed", changed}, {"restart", needsRestart(graphicsLoaded, next)}});
    // 車と歩行者の数 applies at once, as 設定's 車・歩行者 switch spawns the town again. Why not wait for
    // the next launch as the Web's reload does: the Mac's reset spawns the pool again in one call (多's cars
    // past 普通's follow from tick's top-ups).
    const bool isRespawned = isDensityChanged && prefs.traffic;
    if (!isRespawned)
        return;
    resetTraffic();
    overtakeLaw.forgetCars();
}
void Game::setCharm(int choice) {
    if (choice == prefs.charm)
        return;
    prefs.charm = choice;
    log("charm_changed", {{"kind", charm::choiceNames[size_t(choice)]}});
    charms.reset();
    const bool isBare = choice == charm::none;
    if (isBare)
        return;
    // Hung at once, as mirrorCharm.ts setChoice, and not left to the next tick: the row is on a page that
    // stops the world, and the cabin behind it would show the old charm until 完了. The next sample seats
    // it again.
    charms = std::make_unique<charm::CharmRig>(charm::cabinOf(cabin), choice);
    charms->seat(chassisAt(charms->cabin().hang).rotation);
}
void Game::setGyro(tilt::Settings next) {
    next.rangeDeg = tilt::clampRange(next.rangeDeg);
    if (next == prefs.gyro)
        return;
    const bool isSwitchedOn = next.enabled && !prefs.gyro.enabled;
    prefs.gyro = next;
    log("gyro_changed", {{"enabled", next.enabled}, {"rangeDeg", next.rangeDeg}, {"inverted", next.invert}});
    if (isSwitchedOn)
        centreGyro();
}
void Game::centreGyro() {
    gyro.calibrate();
    log("gyro_centred", {{"live", gyro.live()}});
}
std::optional<float> Game::gyroTurn() const {
    const bool isDriven = prefs.gyro.enabled && gyro.live() && !walking && !inTaxi();
    if (!isDriven)
        return std::nullopt;
    const auto turn = float(tilt::steer(gyro.roll(), prefs.gyro.rangeDeg, prefs.gyro.invert));
    // Under the autopilot a pad resting in the hands is never level: only a turn as wide as main.ts asks
    // of any input (isOverride) takes the wheel back. Why here and not in Controls::manual: the keys and
    // the stick keep the Mac's own, finer threshold.
    const bool isResting = automatic && std::abs(turn) <= float(tilt::OVERRIDE_STEER);
    return isResting ? 0 : turn;
}
void Game::hintCharm(float dt) {
    if (charmHintIn <= 0)
        return;
    charmHintIn = std::max(0.f, charmHintIn - dt);
    // Not over another notice, which the Web would stack below: here one line replaces the other, and a
    // violation's must be read. It waits its turn instead.
    const bool isDue = charmHintIn <= 0;
    const bool isWaiting = isDue && noticeTime > 0;
    if (isWaiting) {
        charmHintIn = dt;
        return;
    }
    const bool isTold = isDue && prefs.charm != charm::none;
    if (!isTold)
        return;
    charmTip = true;
    // 85 characters: the 3.3 s of a usual line would be gone before it is read.
    say(words::toast_charmTip, true, 9);
}
void Game::resetTraffic() {
    const auto began = std::chrono::steady_clock::now();
    const auto density = trafficDensity(prefs.graphics);
    // Traffic::reset empties the police units' routes whatever called it (the 車・歩行者 switch, the
    // density, R, changeCity): each plans again to the street it was heading for, as after a new survey.
    // Why not leave it to the arrival that follows: that draws another street from the police's sequence.
    police.cityChanged(traffic);
    traffic.reset(*city, trafficPlayer(), environment.buses, density);
    log("traffic_spawned", {{"trafficDensity", string(prefs.graphics.value("traffic"))},
                            {"carShare", density.cars},
                            {"peopleShare", density.people},
                            {"cars", traffic.cars.size()},
                            {"pedestrians", traffic.people.size()},
                            {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                               std::chrono::steady_clock::now() - began)
                                               .count()}});
}
std::optional<int> Game::placePolice(Police::Kind kind, float offsetM, bool lights) {
    const auto user = trafficPlayer();
    return police.placeNear({*city, traffic, user, seconds}, kind, offsetM, lights,
                            walking ? 0 : driver.layer);
}
void Game::say(string text, bool alert, float duration) {
    notice = std::move(text);
    noticeTime = duration;
    warn = alert;
}
void Game::speak(Speech line) {
    speech.push_back(std::move(line));
    while (speech.size() > speechKept)
        speech.pop_front();
}
void Game::setScreen(Screen next) {
    // 広域地図 reopens at the zoom it was left at, a search's zoom-in included (wideMap.ts keeps its view).
    const bool leavesWideMap = screen == Screen::WideMap && next != Screen::WideMap;
    if (leavesWideMap)
        wideZoom = mapScreen.view.zoom;
    if (next != screen) {
        keys = {};
        // Every key is let go here, the horn with them. Why not keep its time as the Web does under its
        // pause: here every page stops the world, also those the Web plays on under (the phone).
        hornHeld = 0;
        log("screen", {{"from", int(screen)}, {"to", int(next)}, {"gameTime", seconds}});
    }
    screen = next;
    selected = 0;
    mapScreen.searching = false;
    if (typing()) {
        stations = false;
        setQuery("");
    }
}
void Game::giveUpArrival() {
    auto& cover = *environment.arrival;
    if (cover.finished())
        return;
    cover.cancelled = true;
    // A start goes back to the title, which goes on loading it; a warp leaves the car where it was.
    if (cover.kind == arrival::Kind::Start) {
        setScreen(Screen::Title);
        return;
    }
    relocation.reset();
    // It never lands: a later start at the same place would log warp_landed under its span.
    warpSpan.reset();
    say("移動を取りやめました");
}
void Game::departFrom(const Place& place, int startIndex, std::optional<atlas::LatLon> point) {
    home = place;
    start = startIndex;
    startPoint = point;
    stopGuide();
    didMove = false;
    // The taxi is gone before resetOnRoad reads the player's own belt and wipers, so hand them over.
    if (parked) {
        driver.belt = parked->belt;
        driver.wipers = parked->wipers;
    }
    parked.reset();
    walking = false;
    driver.halt();
    relocation = place;
    say(place.name + " から出発します");
}
string Game::openLink(const Link& link) {
    // The parking warden must be answered first, as with the keys.
    const bool ticketHeld = screen == Screen::Ticket && ticketView.mustAccept;
    // The arrest screen is a modal of its button alone (main.ts counts arrestShown as enforcing).
    const bool modal = screen == Screen::Parking || screen == Screen::Arrest || dayEndOpen() || ticketHeld;
    if (modal) {
        say("いまはリンクを開けません", true);
        return "busy";
    }
    // A place to go to is a 移動 (main.ts warpTo refuses it while the police deal with the car).
    if (police.enforcing()) {
        say(pursuit::text::toast_warpBusy, true);
        return "busy";
    }
    if (link.moment && (*link.moment != prefs.moment || prefs.clock)) {
        prefs.moment = *link.moment;
        prefs.clock.reset();
        refresh = true;
    }
    if (link.weather) {
        prefs.weather = *link.weather;
        driver.wipers = prefs.rain(environment.weather) > 0 ? Driver::wiperLow : 0;
        // From a taxi a start goes back to the player's own car (departFrom).
        if (parked)
            parked->wipers = driver.wipers;
    }
    if (link.kind == Link::Kind::Open)
        return "open";
    Place place;
    if (link.at) {
        place.p = project(link.at->lon, link.at->lat);
        const auto* town = catalog.town(place.p);
        if (!town) {
            say("遊べる範囲の外の地点は開けません", true);
            return "outside";
        }
        place.name = !link.name.empty() ? link.name : town->name;
        place.category = "point";
    } else {
        const auto hits = catalog.search(position(), link.query);
        if (hits.empty()) {
            say("「" + link.query + "」が見つかりません", true);
            return "no_match";
        }
        place = catalog.places.at(hits.front());
    }
    // From the title (or a page opened over it) a start stays on the title, as 移動 does there.
    const bool fromTitle = onTitle();
    if (link.kind == Link::Kind::Start) {
        departFrom(place);
        setScreen(fromTitle ? Screen::Title : Screen::Road);
        return "start";
    }
    if (fromTitle)
        action(Action::Start);
    guideTo(place);
    setScreen(Screen::Road);
    return "route";
}
void Game::pauseAt(Screen next) {
    if (screen == next) {
        setScreen(previous);
        return;
    }
    if (screen == Screen::Road || screen == Screen::Paused || screen == Screen::Title)
        previous = screen;
    setScreen(next);
}
float Game::footHeight(Point p) const {
    return city->footHeight(p);
}
vector<Police::Siren> Game::sirens() const {
    const Point velocity = walking ? Point{} : heading(driver.car.yaw) * driver.speed;
    auto heard = police.sirens(traffic, position(), heading(viewAngle()), velocity, seconds);
    if (!accident)
        return heard;
    // The vehicles called to the accident sound on their way in, not once there (emergency.ts stopSiren).
    for (const auto service : {Incident::Service::ambulance, Incident::Service::police}) {
        const auto& vehicle = accident->responder(service);
        if (!vehicle.coming())
            continue;
        const bool medical = service == Incident::Service::ambulance;
        using namespace pursuit::rules;
        const float speed = medical ? RESPONDER_SPEED_ambulance : RESPONDER_SPEED_police;
        heard.push_back(tokyo::Police::sirenOf(
            vehicle.pose.p, heading(vehicle.pose.yaw) * speed, seconds - vehicle.calledAt,
            medical ? pursuit::SirenTone::ambulance : pursuit::SirenTone::police, position(),
            heading(viewAngle()), velocity));
    }
    std::ranges::sort(heard, {}, &tokyo::Police::Siren::distance);
    return heard;
}
std::optional<Police::Siren> Game::rotor() const {
    const Point velocity = walking ? Point{} : heading(driver.car.yaw) * driver.speed;
    const float height = walking ? footHeight(position()) : driver.car.height;
    return police.rotor(position(), height, heading(viewAngle()), velocity);
}
Traffic::Player Game::trafficPlayer() const {
    Traffic::Player user{driver.car, driver.speed, parked ? &parked->car : nullptr};
    if (walking)
        user.walker = Traffic::Player::Foot{foot, footHeight(foot)};
    user.layer = walking ? 0 : driver.layer;
    return user;
}
void Game::setLive(Live live) {
    if (live.tideYear)
        tides.set(live.tideYear, std::move(live.tide));
    environment.weather = live.weather;
    environment.buses = std::move(live.buses);
    if (prefs.traffic)
        traffic.addBuses(*city, trafficPlayer(), environment.buses);
}
void Game::changeCity(const City& next, bool relocate, Match arrival) {
    city = &next;
    driver.routed = -1;
    // Begun again on the new survey: the old one's City is not kept.
    layingWardens.reset();
    // Before the landings below return: a unit's route holds the old survey's road numbers whether or not
    // the traffic is spawned again (Traffic::reset also empties them, but only with the traffic on).
    police.cityChanged(traffic);
    replay.clear();
    historyTicks = 0;
    // The new survey numbers its edges afresh: the lane held was counted on an edge of the old one, and the
    // streets driven are its chains.
    signalLaw.changeSurvey(next.graph);
    // And its chains afresh: the lane and the heading were read on a chain of the old one, and so were
    // the left half of a 車両横断禁止 street and the 警笛鳴らせ street entered.
    segmentLaw.reset();
    noCrossingLaw.reset();
    hornLaw.renumbered();
    // The devices are the new City's: the notices are collected from them on the next tick.
    noticesAt = -1e9f;
    // A bar goes on from where it was where its gate still stands: a car waiting there when the region is
    // built again would else see it drop and rise.
    std::erase_if(gateBars, [&](const entrance::Bar& bar) {
        const auto same = std::ranges::find(next.entrances, bar.run, &entrance::Plan::run);
        return same == next.entrances.end() || !same->gate;
    });
    // The rules in force may have changed with it (the hour is read as the survey is built).
    leftCar.judged = false;
    if (relocate) {
        const Place place = relocation ? *relocation : Place{next.center, "", "", ""};
        relocation.reset();
        // A lane the API chose (a layer and a bearing) is taken as it is, not held: the Web has no such
        // placement, and its checks drive off at once.
        if (arrival) {
            const bool isDeck = next.graph.roads[size_t(arrival.step.edge)].deck;
            land(place, {arrival, isDeck ? Landing::Deck : Landing::Street}, false);
            return;
        }
        const auto chosen = arrivalFor(next, place);
        if (!chosen.match) {
            warpSpan.reset();
            say("近くに走行できる道路がありません。X で出発地を選択", true);
            return;
        }
        land(place, chosen);
        return;
    }
    const bool lockToStreet =
        !didMove && !walking && !parked && !mission && !automatic && screen == Screen::Title;
    if (lockToStreet) {
        // Through the same landing as the 移動 that chose it: a start on a spot stays on its deck.
        const auto chosen = arrivalFor(next, home);
        if (chosen.match)
            land(home, chosen);
        return;
    }
    auto& car = driver.car;
    // Recentring can happen mid-turn with the suspension under load.
    // Re-seat the car only if the new survey actually changed its level.
    const float reference = deck || underpass ? car.height : city->surfaceHeight(car.p);
    const float ground = city->roadHeight(car.p, reference, driver.layer);
    const bool levelChanged = std::abs(car.height - ground) > Wheel::supportRange;
    if (levelChanged) {
        car.height = ground;
        driver.updateBody(*city, 0);
    }
    if (prefs.traffic)
        resetTraffic();
    // Traffic::reset numbers the cars from 1 again: one seen ahead before is not the car of that id now.
    overtakeLaw.forgetCars();
    replan(true);
    environmentUpdate();
}
Arrival Game::arrivalFor(const City& next, const Place& place) const {
    return tokyo::arrivalFor(catalog, next, place);
}
void Game::beginWarp(const Place& place, const char* source) {
    const TraceSpan span("warp");
    warpSpan = WarpSpan{Trace::current(), place.p, place.name};
    const bool isSpot = place.spot >= 0 && place.spot < int(catalog.expressway.size());
    const auto geo = unproject(place.p);
    Json values = {{"place", place.name},
                   {"lat", geo.lat},
                   {"lon", geo.lon},
                   {"kind", isSpot ? "expressway" : "street"},
                   {"source", source}};
    if (isSpot) {
        const auto& spot = catalog.expressway[size_t(place.spot)];
        values["xid"] = spot.xid;
        const bool viaRamp = spot.role == DeckSpot::Role::Entrance && !place.direct && spot.approach;
        if (viaRamp)
            values["run"] = spot.approach->run;
    }
    log("warp_start", std::move(values));
}
void Game::land(const Place& place, const Arrival& arrival, bool hold) {
    const auto began = std::chrono::steady_clock::now();
    resetOnRoad(arrival.match);
    // The planning of the landing (arrivalFor) and the putting of the car with its traffic round it.
    const auto spentUs = arrival.durationUs + std::chrono::duration_cast<std::chrono::microseconds>(
                                                  std::chrono::steady_clock::now() - began)
                                                  .count();
    deckHold = hold && isHeldAt(arrival.landing) ? DeckHold::Warp : DeckHold::None;
    arrived = Arrived{place.name, arrival.landing, arrival.rightLane};
    const auto warp = std::exchange(warpSpan, std::nullopt);
    const bool isThisWarp = warp && warp->p == place.p && warp->place == place.name;
    if (!isThisWarp)
        return;
    const TraceResume span(warp->trace);
    const bool isSpot = place.spot >= 0 && place.spot < int(catalog.expressway.size());
    if (isSpot) {
        const auto& spot = catalog.expressway[size_t(place.spot)];
        if (arrival.missedApproach && spot.approach)
            log("warp_approach_missed", {{"place", place.name}, {"run", spot.approach->run}});
        if (arrival.missedDeck)
            log("warp_deck_missed", {{"place", place.name}, {"xid", spot.xid}});
    }
    const auto& road = city->graph.roads[size_t(arrival.match.step.edge)];
    const auto geo = unproject(driver.car.p);
    Json values = {{"place", place.name},
                   {"kind", road.deck && !road.connector ? "expressway" : "street"},
                   {"landing", landingName(arrival.landing)},
                   {"lane", arrival.rightLane ? "right" : "left"},
                   {"lat", geo.lat},
                   {"lon", geo.lon},
                   {"y", driver.car.height},
                   {"yaw", driver.car.yaw},
                   {"durationUs", spentUs}};
    const bool hasChunk = road.chunk >= 0 && road.chunk < int(city->decks.chunks.size());
    if (hasChunk)
        values["xid"] = city->decks.chunks[size_t(road.chunk)].id;
    log("warp_landed", std::move(values));
}
void Game::replaceOnRoad() {
    const bool onDeck = !walking && driver.layer == 1;
    if (onDeck) {
        // The deck under the car within DECK_REPLACE_REACH_M (main.ts placeOnStreet nearestOnSurface),
        // whichever way the car faces, and along the deck past a wall it stopped against (deckLaneAt).
        // Why not City::spawn with the car's bearing: a car spun round on the deck would find no lane
        // within 60° of it and drop to the street below.
        const auto under = city->graph.locate(driver.car.p, float(rules::XW_DECK_REPLACE_REACH_M),
                                              direction(), driver.car.height, false, 1);
        const bool isDeck = under && city->graph.roads[size_t(under.step.edge)].deck;
        const auto lane = isDeck ? deckLaneAt(*city, under.step.edge, driver.car.p) : Match{};
        if (lane) {
            resetOnRoad(lane);
            // Held so that it stands, not excused from the 停止 check (DeckHold.hpp stopExcused).
            deckHold = DeckHold::Replace;
            return;
        }
    }
    reset(position(), direction());
}
void Game::reset(Point p, Point dir) {
    const Match spawn = city->spawn(p, dir);
    if (!spawn) {
        say("近くに走行できる道路がありません。X で出発地を選択", true);
        return;
    }
    resetOnRoad(spawn);
}
void Game::resetOnRoad(const Match& spawn) {
    const auto& road = city->graph.roads[spawn.step.edge];
    // The wiper stalk and the belt stay as the driver left them, as the Web's controls do across a
    // reset: not Driver{}'s OFF, which would stop the arms on a start link that also said weather=rain,
    // nor its unfastened belt. From a taxi they are the player's own car's.
    const Driver& own = parked ? *parked : driver;
    const int wipers = own.wipers;
    const bool belt = own.belt;
    driver = Driver{};
    driver.wipers = wipers;
    driver.belt = belt;
    // Put elsewhere: only a landing on a deck holds the car again (land, replaceOnRoad).
    deckHold = DeckHold::None;
    auto& car = driver.car;
    driver.layer = road.layer();
    car.p = spawn.p;
    car.yaw = yawOf(road.direction(spawn.step.sign));
    car.height = road.height(car.p) + road.pavementLift();
    driver.updateBody(*city, 0);
    car.tint = prefs.color();
    viewYaw = car.yaw;
    orbit = tilt = 0;
    automatic = walking = false;
    parked.reset();
    // Nobody walks on round a car that is no longer there; the patrol itself goes by its times.
    wardens.reset();
    layingWardens.reset();
    if (prefs.traffic)
        resetTraffic();
    lastStood.reset();
    guide = Guidance{};
    forgetSignals();
    streetLaw.reset();
    trafficWaitTicks = 0;
    wallSpeed = std::numeric_limits<float>::infinity();
    lastImpact = {};
    // The notices of where the car was: collected afresh on the next tick from where it is now.
    notices.list.clear();
    noticesAt = -1e9f;
    if (mission)
        replan();
    // A reset puts the car back on the road at rest: the charms are hung afresh. Why not leave it
    // to frameStep as the Web does: the spawn is often within JUMP_M of where the car was, and
    // the stop from speed would then read as a capped crash that throws them at the glass.
    if (charms)
        charms->teleport(chassisAt(charms->cabin().hang));
    environmentUpdate();
    settleView();
}
vector<int> Game::deliverNotices() {
    vector<int> delivered;
    for (auto& t : tickets) {
        if (t.status != Ticket::Status::Notice)
            continue;
        t.status = Ticket::Status::Caught;
        record.points += t.points;
        record.fines += t.fine;
        historyDirty = true;
        delivered.push_back(t.id);
        log("violation_cited", {{"ticketId", t.id},
                                {"kind", t.name},
                                {"law", lawKey(t.kind)},
                                {"by", detectorName(t.by)},
                                {"via", "post"},
                                {"points", t.points},
                                {"totalPoints", record.points}});
    }
    return delivered;
}
void Game::endDay() {
    // main.ts endDay: the post first, so the 行政処分 counts what it brought.
    mailed = deliverNotices();
    dayEndDue = false;
    pending = decideSanction(record.points, record.prior);
    courseTaken = false;
    const int count = int(tickets.size());
    const auto caught = std::ranges::count(tickets, Ticket::Status::Caught, &Ticket::status);
    log("day_end", {{"distanceM", int(std::round(dayDistance))},
                    {"violations", count},
                    {"caught", caught},
                    {"notices", mailed.size()},
                    {"points", record.points},
                    {"sanction", sanctionName(pending.kind)}});
    // The car stands as it is: off the road screen the world is not stepped (the Web freezes it).
    setScreen(Screen::DayEnd);
    dayEndAt = menuTime;
}
void Game::showArrest(bool later) {
    arrestLater = later;
    // Home reached before the arrest asks for no 走行記録 any more: this screen's one button ends the day.
    // Left up, the flag opened it over the arrest on the very tick (tick's policeDone): with the story over
    // the police are done. Why not count the screen in Police::enforcing as main.ts does (arrestShown): the
    // Web's button goes back to the road, where the flag still has a day to end; the Mac's ends the day
    // itself.
    dayEndDue = false;
    log("arrest_shown", {{"later", later}, {"points", record.points}});
    stamp(stampRules::arrestWord, stampRules::hitAndRunWord, true);
    // The car stands as it is, as at the day's end: off the road screen the world is not stepped (the Web
    // freezes the vehicle).
    setScreen(Screen::Arrest);
}
vector<Ticket> Game::records() const {
    auto all = history;
    all.insert(all.end(), tickets.begin(), tickets.end());
    return all;
}
vector<string> Game::advice() const {
    auto tips = adviceFor(tickets);
    if (tips.empty())
        tips.emplace_back(words::dayEnd_clean);
    return tips;
}
void Game::openReview() {
    if (screen == Screen::Review)
        return;
    reviewFrom = screen;
    // As pauseAt: what lies under it, so onTitle() reads the title or the road it was opened on. Why not
    // leave `previous`: opened straight from the road or the title (the API's review), it would still hold
    // the page before, and replayable() would offer the replay on the title or refuse it on the road.
    if (screen == Screen::Road || screen == Screen::Paused || screen == Screen::Title)
        previous = screen;
    setScreen(Screen::Review);
    // On its last page, the newest records in sight. Why not the Web's top: its list opens at the oldest
    // record and scrolls freely, while two cards a page here would bury today's under the earlier runs'.
    selected = std::max(0, rows() - reviewCards);
}
void Game::showTicket(vector<Ticket> records, bool mustAccept, Ticket::Detector by) {
    if (records.empty())
        return;
    const auto from = screen;
    const int page = selected;
    ticketView.records = std::move(records);
    ticketView.mustAccept = mustAccept;
    ticketView.by = by;
    ticketView.part = 0;
    ticketView.stops =
        ticketStops(layTicket(buildTicket(ticketView.records)), ticketWindowHeight(mustAccept));
    setScreen(Screen::Ticket);
    ticketView.from = from;
    ticketView.page = page;
}
bool Game::ticketOffered(const Ticket& record) const {
    return screen == Screen::Review && !dayEndOpen() && ticketable(record);
}
bool Game::issueTicket(std::span<const int> ids, bool mustAccept, Ticket::Detector by) {
    vector<Ticket> chosen;
    for (const int id : ids)
        if (const auto* t = ticket(id))
            chosen.push_back(*t);
    if (chosen.empty())
        return false;
    showTicket(std::move(chosen), mustAccept, by);
    return true;
}
void Game::closeTicket() {
    // #ticket-accept: the roadside's records are cited as it is taken (stamped already when committed), under
    // the stop's span when a stop waits for it; then the stop's talk goes on (pursuitDirector.ts openTicket's
    // onAccept).
    if (ticketView.mustAccept) {
        const auto* span = police.ticketSpan();
        std::optional<TraceResume> scope;
        if (span)
            scope.emplace(*span);
        for (const auto& t : ticketView.records)
            if (t.id > 0)
                cite(t.id, ticketView.by);
    }
    const bool stopWaits = police.ticketSpan() != nullptr;
    ticketView.records.clear();
    ticketView.stops.clear();
    ticketView.mustAccept = false;
    ticketView.by = Ticket::Detector::None;
    setScreen(ticketView.from);
    if (ticketView.from == Screen::Review)
        selected = ticketView.page;
    if (stopWaits)
        police.ticketTaken(*this);
}
vector<DayRow> Game::dayRecord() const {
    // main.ts endDay: the 反則金 of what was caught, and how many of the day's records nobody caught.
    int fines = 0, caught = 0, uncaught = 0;
    for (const auto& t : tickets) {
        const bool isCaught = t.status == Ticket::Status::Caught;
        fines += isCaught ? t.fine : 0;
        caught += isCaught ? 1 : 0;
        uncaught += t.status == Ticket::Status::Uncaught ? 1 : 0;
    }
    return dayRows(dayDistance, int(tickets.size()), caught, uncaught, fines, record.points, record.prior);
}
void Game::executeSanction() {
    using enum Sanction::Kind;
    if (pending.kind == Suspension)
        record.suspendedDays = pending.days;
    else if (pending.kind == Revocation)
        record.suspendedDays = sanction::daysPerYear * pending.years;
    ++record.prior;
    record.points = 0;
    // course: whether the 講習 shortened it. Why not the Web's false here: its day end carries the
    // shortened days out through executeSanction(…, false), logging course false after the course.
    log("sanction", {{"kind", sanctionName(pending.kind)},
                     {"suspendedDays", record.suspendedDays},
                     {"course", courseTaken},
                     {"prior", record.prior}});
}
void Game::nextDay() {
    // main.ts #day-next without a licence centre to appear at (the Mac has no deadline nor centre):
    // the 処分 is carried out at once, as the Web does when no centre is found.
    if (pending.any())
        executeSanction();
    pending = {};
    mailed.clear();
    dayEndDue = false;
    courseTaken = false;
    if (record.suspendedDays > 0)
        --record.suspendedDays;
    // Why not the Web's jump to 08:00 of the next day: without the running clock the hour is the
    // player's saved preset, so the next day keeps it and only the date moves on.
    ++days;
    const auto now = moment();
    log("clock_set", {{"date", formatDate(now.date)},
                      {"weekday", now.weekday},
                      {"hour", now.hour},
                      {"reason", "next_day"}});
    stopGuide();
    // The day's tickets go on into 違反の記録 (the Web keeps the session's log and the saved history).
    history.insert(history.end(), tickets.begin(), tickets.end());
    tickets.clear();
    historyDirty = true;
    // The new day's replay starts empty. Why: a record of the day before, replayed from 違反の記録 opened on
    // the title, would leave its replay for the road without the start (and the desktop builds the new
    // day's City, whose survey the old frames were not drawn on).
    replay.clear();
    historyTicks = 0;
    replayTime = 0;
    violations.clear();
    forgetSignals();
    // The day's shots start again, and no strobe or cooldown of yesterday carries over.
    orbisWatch = {};
    // The points stay until a 行政処分 clears them and the fines add up, as the Web's law.state.
    dayDistance = 0;
    penalty.reset();
    patrol = {};
    wardens.reset();
    layingWardens.reset();
    leftCar = {};
    police.clear(traffic, "cleared");
    closeIncident();
    setScreen(Screen::Title);
    didMove = false;
    relocation = home;
    warpSpan.reset();
}
void Game::action(Action a, int n) {
    using enum Action;
    if (a == None)
        return;
    const TraceSpan scope("action");
    log("action", {{"name", describeAction(a)}, {"gameTime", seconds}, {"tick", ticks}});
    if (a == Quit) {
        quit = true;
        return;
    }
    if (a == Capture) {
        photo = true;
        return;
    }
    if (a == Sound) {
        prefs.muted = !prefs.muted;
        say(prefs.muted ? "消音" : "サウンド ON");
        return;
    }
    if (a == Hud) {
        prefs.hud = !prefs.hud;
        return;
    }
    // Pause alone gets through, and once: the window losing its focus must still leave the car
    // stopped when the screen lifts.
    const bool swallowed = covered() && !(a == Pause && playing());
    if (swallowed) {
        if (a == Back)
            giveUpArrival();
        return;
    }
    // pursuitEscalation.ts isEnforcing: while the police deal with the car, nothing that would end it half
    // way (main.ts refuses 移動, 復帰, getting out, タイトルへ and the day's end, and ゴッドモード, the Mac's
    // 判定). Pause gets through: the pursuit stops with the tick. Why the autopilot, the taxi, 自宅へ and
    // 車・歩行者 as well (the Web lets its autopilot be switched on): each would drive the car away from
    // the stop, take the driver out of it, or take the units' traffic away under the pursuit. Those wait
    // only while a unit, the pursuit or the stop deals with the car (Police::dealing): during the wait for
    // the identification after a getaway there is no stop to leave, and the Web's list alone holds.
    // 逮捕 is the Web's #suspended over everything: its one button, 今日の運転を終える (Enter too), and
    // nothing else. Before the police's refusals below: it ends the day whatever is left of them (the units
    // drive off), which NextDay alone would be refused for while they deal with the car.
    if (screen == Screen::Arrest) {
        const bool ends = a == NextDay || a == Accept;
        if (ends)
            endDay();
        return;
    }
    const bool warps = a == Warp || a == WarpHere || a == StartHere;
    const bool webRefuses = warps || a == Reset || a == Door || a == Title || a == NextDay || a == Rules;
    const bool macRefuses = a == Home || a == Taxi || a == Pilot || a == Traffic;
    // Not over 1 日の終わり: an arrest's story ends the day whatever is left of the police (another case's
    // identification to come, an unmarked car's tail), and with the world held there it would never be over,
    // so 翌日へ would be refused for good. The Web's #day-next asks for no isEnforcing either, and nextDay
    // clears the police. The modal's own filter below still lets nothing else through.
    const bool policeWait = (webRefuses && police.enforcing()) || (macRefuses && police.dealing());
    const bool endsIt = policeWait && !dayEndOpen();
    if (endsIt) {
        say(warps ? pursuit::text::toast_warpBusy : pursuit::text::toast_enforcingBusy, true);
        return;
    }
    if (onAtlas() && mapAction(a, n))
        return;
    // 交通切符 takes ↑ ↓ and its own button alone: 切符を受け取る (Accept), and 戻る (Back, Esc) when it
    // need not be taken (main.ts: the roadside's ticket cancels no Esc).
    if (screen == Screen::Ticket) {
        const bool scrolls = a == Up || a == Down;
        if (scrolls) {
            const int last = std::max(0, int(ticketView.stops.size()) - 1);
            ticketView.part = clamp(ticketView.part + (a == Down ? 1 : -1), 0, last);
            return;
        }
        const bool closes = a == Accept || ((a == Back || a == Pause) && !ticketView.mustAccept);
        if (closes)
            closeTicket();
        return;
    }
    if (a == Accept) {
        switch (screen) {
        case Screen::Locations:
        case Screen::Map:
            action(Click, selected);
            return;
        case Screen::Title:
            action(Start);
            return;
        case Screen::Paused:
        case Screen::Help:
        case Screen::Settings:
        case Screen::Graphics:
        case Screen::Controller:
        case Screen::Credits:
        case Screen::Notes:
        case Screen::Record:
        case Screen::Replay:
        case Screen::Review:
            action(Back);
            return;
        case Screen::Phone:
            action(Nav);
            return;
        case Screen::Parking:
            action(Appear);
            return;
        case Screen::Road:
            // The story and the talk at the window first, then the accident's call not made yet, 119 before
            // 110 (also on foot, before talking to someone).
            if (police.primary(*this))
                return;
            if (accident && !accident->ambulance.called)
                action(Emergency);
            else if (accident && !accident->police.called)
                action(Police);
            else if (walking)
                talk();
            return;
        case Screen::StartMap:
        case Screen::WideMap:
            return;
        case Screen::DayEnd:
            action(NextDay);
            return;
        case Screen::Ticket:
        case Screen::Arrest:
            return;
        }
    }
    if (screen == Screen::Parking && a != Pay && a != Appear)
        return;
    // 1 日の終わり is the Web's modal dialog: neither Esc nor the window losing focus leaves it. Its
    // 違反の記録を見る opens the record over it (#violations over #day-end).
    if (screen == Screen::DayEnd && a != NextDay && a != Course && a != Review)
        return;
    if (screen == Screen::Review) {
        // 閉じる and Esc go back to the page it was opened over, the day end's 処分 still pending.
        if (a == Back || a == Pause) {
            setScreen(reviewFrom);
            return;
        }
        // Over 1 日の終わり only the record's own keys: another page opened from here would leave the
        // modal through `previous` with its 処分 never carried out.
        const bool scrolls = a == Up || a == Down;
        if (reviewFrom == Screen::DayEnd && !scrolls)
            return;
    }
    // Esc skips the story told on the road before it would pause (main.ts: pursuitDirector.skip first); the
    // window losing its focus (Pause) still pauses, the story held with the tick.
    const bool skipsStory = a == Back && screen == Screen::Road && police.story;
    if (skipsStory) {
        police.skip(*this);
        return;
    }
    if (a == Back || a == Pause) {
        if (playing()) {
            previous = Screen::Road;
            setScreen(Screen::Paused);
        } else if (screen == Screen::Paused || screen == Screen::Replay)
            setScreen(Screen::Road);
        else if ((screen == Screen::Graphics || screen == Screen::Controller) && pageFromSettings)
            setScreen(Screen::Settings);
        else if (screen != Screen::Title)
            setScreen(previous);
        return;
    }
    const bool selection = a == Left || a == Right || a == Up || a == Down;
    if (selection) {
        const int delta = (a == Left || a == Up) ? -1 : 1;
        if (screen == Screen::Title) {
            const int count = int(catalog.starts.size());
            start = (start + delta + count) % count;
            home = catalog.starts[start];
            startPoint.reset();
            didMove = false;
            relocation = home;
            warpSpan.reset();
        } else if (screen == Screen::Replay)
            replayTime = clamp(replayTime + delta, 0.f, float(replay.size()) / replayHz);
        else if (screen == Screen::Review)
            selected = clamp(selected + delta, 0, std::max(0, rows() - reviewCards));
        else if (typing() || screen == Screen::Credits || screen == Screen::Notes || screen == Screen::Record)
            selected = clamp(selected + delta, 0, std::max(0, rows() - 1));
        return;
    }
    switch (a) {
    case Start: {
        setScreen(Screen::Road);
        // main.ts, once per browser: the hint a while after the opening lines, and never with なし.
        const bool isHintDue = !charmTip && prefs.charm != charm::none;
        charmHintIn = isHintDue ? charm::TIP_AFTER_S : 0;
        const auto now = moment();
        log("drive_started", {{"hour", now.hour},
                              {"date", formatDate(now.date)},
                              {"weekday", now.weekday},
                              {"weather", prefs.weather},
                              {"traffic", prefs.traffic}});
        // The Web asks for the belt before the first drive where the driver works the switches
        // (toast.beltBeforeStart); this build has no 簡単操作 to fasten it.
        const string fasten = driver.belt ? "" : "B でシートベルト　　";
        // main.ts #day-next tells a suspended driver instead of the day's trip. Why at 発進 and not at
        // 翌日へ: the Mac's next day opens on the title, where the toast would be gone before driving.
        const bool suspended = record.suspendedDays > 0;
        if (suspended) {
            say(fill(words::toast_suspendedToday, {{"days", daysText(record.suspendedDays)}}), true, 5);
            break;
        }
        say(fasten + "W で発進　　M で行き先　　1 で操作方法", false, 5);
        break;
    }
    case Resume:
        setScreen(Screen::Road);
        break;
    case Title:
        setScreen(Screen::Title);
        break;
    case Help:
        pauseAt(Screen::Help);
        break;
    case Stats:
        pauseAt(Screen::Record);
        break;
    case Review:
        openReview();
        break;
    case ReplayRecord: {
        // 違反の記録's card alone asks for it, with the record's number in records().
        if (screen != Screen::Review)
            break;
        const auto all = records();
        const bool known = n >= 0 && n < int(all.size());
        const auto from = known ? replayFrame(all[size_t(n)]) : std::nullopt;
        if (!from)
            break;
        // The middle of the frame: frame() reads it back as size_t(replayTime * replayHz), where the
        // frame's own start could round down to the one before.
        replayTime = (float(*from) + .5f) / replayHz;
        previous = Screen::Road;
        setScreen(Screen::Replay);
        break;
    }
    case ViewTicket: {
        // 違反の記録's card alone asks for it, with the record's number in records() (ticketOffered).
        const auto all = records();
        const bool known = n >= 0 && n < int(all.size());
        if (!known || !ticketOffered(all[size_t(n)]))
            break;
        showTicket({all[size_t(n)]}, false, Ticket::Detector::None);
        break;
    }
    case Credits:
        pauseAt(Screen::Credits);
        break;
    case Notes:
        pauseAt(Screen::Notes);
        break;
    case Settings:
        pauseAt(Screen::Settings);
        break;
    case NextDay:
        if (screen == Screen::DayEnd) {
            nextDay();
            break;
        }
        // Here and not in endDay: an arrest ends the day through that too, with the driver in the hands of
        // the police and not gone from the scene.
        leaveSceneForDay();
        endDay();
        break;
    case Course: {
        // main.ts #day-course: the days shortened once, the button then disabled.
        const bool offered =
            screen == Screen::DayEnd && pending.kind == Sanction::Kind::Suspension && !courseTaken;
        if (!offered)
            break;
        pending.days -= pending.shortened;
        pending.shortened = 0;
        courseTaken = true;
        break;
    }
    case Nav:
        pauseAt(Screen::Map);
        break;
    case Warp:
        pauseAt(Screen::Locations);
        break;
    case StartMap:
        openStartMap();
        break;
    case WideMap:
        openWideMap();
        break;
    case Stations:
        stations = !stations;
        setQuery(query);
        break;
    case Click:
        if (!typing() || n < 0 || n >= rows())
            break;
        if (screen == Screen::Locations) {
            const auto chosen = item(n);
            beginWarp(chosen, "locations");
            departFrom(chosen, choices[n] < 0 ? -1 - choices[n] : 0);
            setScreen(previous == Screen::Title ? Screen::Title : Screen::Road);
        } else {
            guideTo(item(n));
            setScreen(Screen::Road);
        }
        break;
    case CancelRoute:
        stopGuide();
        setScreen(Screen::Road);
        say("案内を終了しました");
        break;
    case Mission:
        setScreen(Screen::Road);
        startMission(n != 0);
        break;
    case Home:
        guideTo(home, false, true);
        setScreen(Screen::Road);
        break;
    case Expressway: {
        // 都市高速へ（いちばん近い所）(main.ts #warp-expressway): the spot nearest the car, onto its deck
        // itself, an entrance's too. Only from 移動's list, where the button is.
        const bool canGo = screen == Screen::Locations && !catalog.expressway.empty();
        if (!canGo)
            break;
        int nearestSpot = 0;
        for (int i = 1; i < int(catalog.expressway.size()); ++i)
            if (squared(catalog.expressway[size_t(i)].p - position()) <
                squared(catalog.expressway[size_t(nearestSpot)].p - position()))
                nearestSpot = i;
        const auto chosen = catalog.spotPlace(nearestSpot, true);
        beginWarp(chosen, "expressway");
        departFrom(chosen);
        setScreen(previous == Screen::Title ? Screen::Title : Screen::Road);
        break;
    }
    case Reset: {
        if (!playing() || inTaxi())
            break;
        // On foot this seats the driver, which the Web's leaves standing (respawnHere): getting in is where
        // the 確認標章 has to be answered (door). Not from behind the wheel, after a 移動: nobody gets in
        // there, and the sticker stays until somebody does, as on the Web.
        const bool wasOnFoot = walking;
        replaceOnRoad();
        didMove = true;
        say("道路に戻りました");
        const bool isAsked = wasOnFoot && !walking && penalty;
        if (isAsked)
            setScreen(Screen::Parking);
        break;
    }
    case Door:
        if (playing())
            door();
        break;
    case Phone:
        checkPhone();
        pauseAt(Screen::Phone);
        break;
    case Taxi:
        setScreen(Screen::Road);
        taxi();
        break;
    case Talk:
    case Engine:
        if (walking) {
            talk();
            break;
        }
        if (inTaxi())
            break;
        driver.engine = !driver.engine;
        if (!driver.engine)
            automatic = false;
        say(driver.engine ? "エンジン始動" : "エンジン停止");
        break;
    case Pilot:
        if (walking || inTaxi() || !playing())
            break;
        trafficWaitTicks = 0;
        wallSpeed = std::numeric_limits<float>::infinity();
        automatic = !automatic;
        if (automatic) {
            driver.engine = true;
            if (mission)
                mission->approaches.clear();
            replan();
        }
        say(automatic ? "自動運転中　手動操作で解除" : "手動運転");
        break;
    case IndicatorsL:
    case IndicatorsR: {
        const int sign = a == IndicatorsL ? -1 : 1;
        driver.indicator = driver.indicator == sign ? 0 : sign;
        driver.hazards = false;
        driver.indicatorTurn = 0;
        break;
    }
    case Hazard:
        driver.hazards = !driver.hazards;
        driver.indicator = 0;
        break;
    case Choose:
        // Only over the street: paused (or under any other screen) the talk waits, as its buttons do.
        if (screen == Screen::Road)
            police.choose(*this, n);
        break;
    case Belt:
        driver.belt = !driver.belt;
        say(driver.belt ? "シートベルト着用" : "シートベルト解除", !driver.belt);
        break;
    case Lights:
        driver.lights = (driver.lights + 1) % 3;
        driver.high = false;
        say(driver.lights == 1                  ? "ヘッドライト ON"
            : driver.lights == Driver::lampsOff ? "ヘッドライト OFF"
                                                : "オートライト");
        break;
    case Beam:
        driver.high = !driver.high;
        if (driver.high)
            driver.lights = 1;
        say(driver.high ? "ハイビーム" : "ロービーム");
        break;
    case Wipers: {
        driver.wipers = (driver.wipers + 1) % Driver::wiperModes;
        const std::array<string, Driver::wiperModes> modes{"OFF", cabin::wipersIntermittent, "LO", "HI"};
        say(cabin::wipersBefore + modes[size_t(driver.wipers)] + cabin::wipersAfter);
        break;
    }
    case Weather:
        prefs.weather = (prefs.weather + 1) % 4;
        driver.wipers = prefs.rain(environment.weather) > 0 ? Driver::wiperLow : 0;
        say(prefs.weather == 3 && !environment.weather.valid ? "アメダス未取得　晴れで走行"
                                                             : skies[prefs.weather]);
        break;
    case Time:
        prefs.moment = (prefs.moment + 1) % 5;
        prefs.clock.reset();
        say(moments[prefs.moment] + string("　") + timeLabel(moment().hour));
        refresh = true;
        break;
    case Camera:
    case PreviousCamera:
        camera = (camera + (a == Camera ? 1 : 4)) % 5;
        orbit = tilt = 0;
        zoom = 1;
        say(angles[camera]);
        break;
    case MiniMap:
        prefs.map = !prefs.map;
        break;
    case Toolbar:
        prefs.toolbar = !prefs.toolbar;
        break;
    case Ground: {
        // main.ts input.on("ground"): the photo and the orthophoto in turn, any other style to the photo.
        // Offline too: the toast says what is asked for, and what is loaded stays drawn.
        const bool photo = groundStyle == ground::Style::Photo;
        groundStyle = photo ? ground::Style::Plateau : ground::Style::Photo;
        say(photo ? rules::ground::orthoToast : rules::ground::photoToast);
        break;
    }
    case Elevation:
        showElevation = !showElevation;
        say(showElevation ? "標高を表示" : "標高を非表示");
        break;
    case Replay:
        if (screen == Screen::Replay) {
            setScreen(Screen::Road);
            break;
        }
        if (replay.size() < 3) {
            say("走行するとリプレイを見られます");
            break;
        }
        replayTime = 0;
        previous = Screen::Road;
        setScreen(Screen::Replay);
        break;
    case ResetView:
        orbit = tilt = 0;
        zoom = 1;
        // The orbit is not part of viewMode, so the jump back would read as a turn and smear the
        // street sideways for half a second; a view put back at once is a cut, as a camera switch is.
        settleView();
        break;
    case Paint:
        prefs.paint = (prefs.paint + 1) % int(std::size(paints));
        driver.car.tint = prefs.color();
        break;
    case Online:
        if (streamingOverride) {
            say("このセッションでは通信設定が固定されています");
            return;
        }
        prefs.streaming = !prefs.streaming;
        refresh = true;
        break;
    case Graphics: {
        const bool isOpen = screen == Screen::Graphics;
        if (isOpen) {
            action(Back);
            return;
        }
        pageFromSettings = screen == Screen::Settings;
        pauseAt(Screen::Graphics);
        break;
    }
    case Controller: {
        const bool isOpen = screen == Screen::Controller;
        if (isOpen) {
            action(Back);
            return;
        }
        pageFromSettings = screen == Screen::Settings;
        pauseAt(Screen::Controller);
        break;
    }
    case Gyro: {
        auto next = prefs.gyro;
        next.enabled = !next.enabled;
        setGyro(next);
        break;
    }
    case GyroRange: {
        auto next = prefs.gyro;
        next.rangeDeg += n == 0 ? tilt::RANGE_STEP_DEG : -tilt::RANGE_STEP_DEG;
        setGyro(next);
        break;
    }
    case GyroInvert: {
        auto next = prefs.gyro;
        next.invert = !next.invert;
        setGyro(next);
        break;
    }
    case GyroCentre:
        centreGyro();
        break;
    case GraphicsPreset:
        setGraphics(nextPreset(prefs.graphics));
        break;
    case GraphicsItem: {
        // The API passes its index through as it is; a row that is not there changes nothing.
        const bool isItem = n >= 0 && n < graphics::itemCount;
        if (isItem)
            setGraphics(nextOption(prefs.graphics, graphics::items[n].key));
        break;
    }
    case Bloom:
        // The row's own order: 高 → 低 → なし → 高, as the 画質 screen's cell steps it.
        setGraphics(nextOption(prefs.graphics, "bloom"));
        break;
    case RainGlass:
        // Off dries the glass on the next tick (Game::rainOnGlass), whichever way it was switched.
        setGraphics(nextOption(prefs.graphics, "rainGlass"));
        break;
    case Charm:
        // The row's own order: なし → ぬいぐるみ → お守り → 両方 → なし.
        setCharm((prefs.charm + 1) % int(charm::choiceNames.size()));
        break;
    case Blur:
        // The row's own order: 強 → 弱 → なし → 強.
        prefs.motionBlur = (prefs.motionBlur + 1) % optics::blurModeCount;
        break;
    case Flare:
        // The row's own order: あり → なし → あり.
        prefs.lensFlare = (prefs.lensFlare + 1) % optics::flareModeCount;
        break;
    case FarLights:
        // The row's own order: 遠 → 近 → なし → 遠. No scene is built again for it: the slots always
        // reach 遠, and the shader leaves out what is beyond the setting.
        prefs.farLights = (prefs.farLights + 1) % far::modeCount;
        break;
    case Volume:
        prefs.volume = (prefs.volume + 1) % 11;
        prefs.muted = prefs.volume == 0;
        break;
    case Rules:
        prefs.rules = !prefs.rules;
        break;
    case Speech:
        prefs.speech = !prefs.speech;
        break;
    case Traffic:
        prefs.traffic = !prefs.traffic;
        if (prefs.traffic)
            resetTraffic();
        else
            traffic.clearAmbient();
        overtakeLaw.forgetCars();
        break;
    case Layout:
        prefs.ccd = !prefs.ccd;
        break;
    case Emergency:
    case Police:
        callService(a == Emergency ? Incident::Service::ambulance : Incident::Service::police);
        break;
    case Pay:
    case Appear: {
        if (!penalty)
            break;
        const size_t before = tickets.size();
        auto ticket = charge(*penalty);
        // Both ways caught by the 駐車監視員 (parking). Why not the Web's: there only the 放置違反金
        // (traffic.ts chargeOwner) is caught "parking", and the 出頭 goes through book() and stays 未検挙
        // unless a patrol saw it. The Mac has no patrol to see it yet, so the 出頭 names who found the car.
        if (a == Pay) {
            // chargeOwner: the 放置違反金 is the owner's, without points.
            const string act = "放置駐車違反";
            const auto what =
                ticket.name.starts_with(act) ? "放置駐車" + ticket.name.substr(act.size()) : ticket.name;
            ticket.name = "放置違反金（" + what + "）";
            ticket.points = 0;
            // main.ts chargeOwner: the order's own seal with its sum, not the violation's name.
            if (enter(ticket, 0, std::nullopt, Ticket::Detector::Parking))
                stamp(stampRules::parkingFineWord, grouped(ticket.fine) + stampRules::yenWord);
        } else
            book(ticket, 0, std::nullopt, Ticket::Detector::Parking);
        penalty.reset();
        walking = false;
        driver.occupants = 1;
        setScreen(Screen::Road);
        // The 出頭 hands the driver the record's 青切符, taken before driving on. The Mac's own: the Web's
        // #parking-appear books it and no more, and its ticket comes at a roadside stop alone, which the
        // Mac has no patrol for yet. The 放置違反金 (Pay) is an order to the owner, with no ticket.
        const bool booked = a == Appear && tickets.size() > before;
        if (booked) {
            const int id = tickets.back().id;
            issueTicket(std::span(&id, 1), true, Ticket::Detector::Parking);
        }
        break;
    }
    default:
        break;
    }
}
bool Game::walkClear(Point from, Point to, float height) const {
    const bool occupied =
        city->nearCut(to, .29f) || city->blocked(to, height, .29f) || traffic.blocksWalker(from, to, height);
    if (occupied)
        return false;
    const bool behindTaxi = parked && BodySweep(parked->car, parked->car).crossesWalk(from, to, height);
    if (behindTaxi)
        return false;
    return std::none_of(traffic.people.begin(), traffic.people.end(), [&](const auto& who) {
        const auto& p = who.pose;
        return std::abs(height - p.height) < 1.7f &&
               distance(p.p, nearest(p.p, from, to)) < 2 * pedestrianRadius;
    });
}
std::optional<Point> Game::exitPoint() const {
    const auto& car = driver.car;
    const Point side = left(direction());
    const float preferred = inTaxi() ? 1.8f : -1.65f;
    for (float offset : {preferred, -preferred, -2.3f, 2.3f}) {
        // A free endpoint alone could put a passenger across a guardrail
        // or on the ground below a bridge. Check the path out of the door.
        const auto door = car.p + side * std::copysign(playerBody.halfWidth, offset);
        const auto end = car.p + side * offset;
        bool clear = true;
        Point from = door;
        for (int i = 1; i <= 6; ++i) {
            const auto to = mix(door, end, i / 6.f);
            const auto height = footHeight(to);
            const bool blocked = std::abs(height - car.height) > .65f || !walkClear(from, to, height);
            if (blocked) {
                clear = false;
                break;
            }
            from = to;
        }
        if (clear)
            return end;
    }
    return {};
}
void Game::door() {
    if (inTaxi()) {
        taxi();
        return;
    }
    const bool moving = driver.groundSpeed() > .32f;
    if (moving) {
        say("停車してから乗り降りしてください", true);
        return;
    }
    if (walking) {
        if (distance(foot, driver.car.p) > 4.6f) {
            say("車のそばまで戻ってください");
            return;
        }
        if (penalty) {
            setScreen(Screen::Parking);
            return;
        }
        // Nothing physically stops a suspended driver; the law does. Ask twice (main.ts): the second
        // press within the warning's time gets in. 無免許運転 itself is booked by the law port.
        const bool suspended = record.suspendedDays > 0;
        const bool askAgain = suspended && menuTime - unlicensedWarnedAt > sanction::suspendedAskS;
        if (askAgain) {
            unlicensedWarnedAt = menuTime;
            say(fill(words::toast_suspendedWarn, {{"days", daysText(record.suspendedDays)},
                                                  {"key", string(keyCap(Action::Door, prefs.ccd))}}),
                true, sanction::suspendedAskS);
            return;
        }
        walking = false;
        driver.occupants = 1;
        viewYaw = driver.car.yaw;
        orbit = 0;
        replan();
        say("乗車しました　E でエンジン始動");
        return;
    }
    const auto exit = exitPoint();
    if (!exit) {
        say("ドアを開けられる場所へ移動してください", true);
        return;
    }
    foot = *exit;
    walkYaw = driver.car.yaw;
    orbit = 0;
    walking = true;
    leftCar = {};
    // Why here and not only in checkRules: on foot Game::movement returns before it gets there.
    streetLaw.reset();
    segmentLaw.reset();
    driver.occupants = 0;
    driver.engine = false;
    automatic = false;
    driver.halt();
    didMove = true;
    say("徒歩　WASD で移動　E で話す　Q で乗車");
}
std::optional<Driver> Game::availableTaxi() const {
    for (float offset : {8.f, 14.f, 20.f, -8.f, -14.f}) {
        const auto m = city->spawn(foot + direction() * offset, direction());
        const bool nearby = m && distance(m.p, foot) < 50;
        if (!nearby)
            continue;
        Driver ride;
        ride.occupants = 2;
        ride.car.model = "taxi";
        ride.car.tint = rgb(0x12151e);
        ride.car.p = m.p;
        const auto& road = city->graph.roads[m.step.edge];
        ride.layer = road.layer();
        ride.car.height = road.height(m.p) + road.pavementLift();
        ride.car.yaw = yawOf(road.direction(m.step.sign));
        ride.updateBody(*city, 0);
        const BodySweep body(ride.car, ride.car);
        const bool occupied =
            body.vehicle(driver.car, playerBody) || body.walls(*city) || traffic.firstContact(body);
        if (!occupied)
            return ride;
    }
    return {};
}
void Game::taxi() {
    if (parked) {
        const bool moving = driver.groundSpeed() > .5f;
        if (moving) {
            say("降車できるように停車します");
            automatic = false;
            return;
        }
        const auto exit = exitPoint();
        if (!exit) {
            driver.halt();
            automatic = false;
            say("安全な降車場所がありません。周囲を確認して再度お試しください", true);
            return;
        }
        const auto charge = fare();
        foot = *exit;
        walkYaw = driver.car.yaw;
        driver = *parked;
        parked.reset();
        walking = true;
        automatic = false;
        stopGuide();
        say("ご乗車ありがとうございました　運賃 " + std::to_string(charge) + " 円");
        return;
    }
    if (!walking) {
        say("停車して Q で降車してから呼べます");
        return;
    }
    if (!mission) {
        action(Action::Nav);
        return;
    }
    const auto ride = availableTaxi();
    if (!ride) {
        say("近くにタクシーを停められる場所がありません", true);
        return;
    }
    parked = driver;
    driver = *ride;
    trafficWaitTicks = 0;
    wallSpeed = std::numeric_limits<float>::infinity();
    automatic = true;
    walking = false;
    taxiDistance = 0;
    replan();
    say("自動運転タクシー　" + mission->destination.name + " へ向かいます");
}
void Game::talk() {
    const bool nearby = std::any_of(traffic.people.begin(), traffic.people.end(), [&](const auto& who) {
        return !who.hurt && distance(who.pose.p, foot) < 5.5f;
    });
    if (!nearby) {
        say("近くの歩行者に E で話しかけられます");
        return;
    }
    auto spots = catalog.search(foot, "");
    if (spots.empty())
        return;
    const auto& place = catalog.places[spots[serial++ % std::min<size_t>(5, spots.size())]];
    const auto delta = place.p - foot;
    constexpr const char* bearings[] = {"北", "北東", "東", "南東", "南", "南西", "西", "北西"};
    const auto index = (int(std::round(std::atan2(delta.x, -delta.z) * 4 / pi)) + 8) % 8;
    const string answer =
        place.name + "なら、この先の" + bearings[index] + "へ " + metres(length(delta)) + " ほどですよ。";
    speak({answer});
    say(answer, false, 6);
}
void Game::guideTo(const Place& place, bool timed, bool returning) {
    const auto d = distance(position(), place.p);
    trafficWaitTicks = 0;
    wallSpeed = std::numeric_limits<float>::infinity();
    mission = Mission{place, seconds, d, timed ? std::round(d / 9 + 40) : 0.f, returning};
    // navNotices.ts NoticeVoice.reset on a new target: everything may be said again.
    notices.voice.reset();
    log("mission", {{"target", place.name}, {"distance", d}, {"limit", mission->seconds}});
    replan();
    say(place.name + " へ案内します");
    speak({place.name + "へ向かいます。", 1, 1, 1, true});
    lastSpoken = seconds;
}
void Game::stopGuide() {
    mission.reset();
    guide = {};
    automatic = false;
    nav = {};
    std::erase_if(speech, [](const Speech& line) { return line.guidance; });
}
void Game::startMission(bool trip) {
    vector<int> list;
    for (size_t i = 0; i < catalog.places.size(); i++) {
        const auto& place = catalog.places[i];
        const float d = distance(position(), place.p);
        if (trip ? place.category == "station" && d >= 4000 && d <= 6000
                 : place.reward > 0 && d >= 450 && d <= 1800)
            list.push_back(int(i));
    }
    if (list.empty()) {
        say("周辺に目的地が見つかりません", true);
        return;
    }
    serial = serial * 1103515245u + 12345u + uint32_t(seconds);
    guideTo(catalog.places[list[serial % list.size()]], !trip);
}
void Game::arrive() {
    if (!mission)
        return;
    const bool returning = mission->home;
    const auto name = mission->destination.name;
    const int bonus =
        mission->seconds > 0 ? int(std::round(200 + mission->distance / 5 + leftTime() * 8)) : 0;
    record.score += bonus;
    record.trips++;
    log("arrival", {{"name", name},
                    {"bonus", bonus},
                    {"gameTime", seconds},
                    {"pilot", automatic},
                    {"speed", driver.speed},
                    {"crosswalkGapM", city->crossingGap(position())},
                    {"distance", distance(position(), mission->destination.p)}});
    if (automatic)
        driver.halt();
    stopGuide();
    if (parked)
        taxi();
    const bool waitingToExit = inTaxi();
    if (waitingToExit)
        return;
    // main.ts: home while the police deal with the car ends the day once they are done.
    const bool held = returning && police.enforcing();
    dayEndDue = held;
    if (returning && !held) {
        previous = Screen::Road;
        setScreen(Screen::Record);
    }
    say(name + " に到着しました" + (bonus > 0 ? "　+" + std::to_string(bonus) + " pt" : ""), false, 6);
    speak({"目的地に到着しました。", 1, 1, 1, true});
}
void Game::visit() {
    for (size_t i = 0; i < catalog.places.size(); ++i) {
        const auto& place = catalog.places[i];
        if (place.reward <= 0 || squared(place.p - position()) > 22 * 22 ||
            !record.visited.insert(int(i)).second)
            continue;
        record.score += place.reward;
        if (noticeTime <= 0)
            say(place.name + "　+" + std::to_string(place.reward) + " pt");
    }
}
void Game::orbitBy(float dx, float dy) {
    if (!playing() && screen != Screen::Title)
        return;
    if (walking)
        walkYaw -= dx * .005f;
    else
        orbit = std::remainder(orbit - dx * .005f, 2 * pi);
    tilt = clamp(tilt + dy * .004f, -.35f, 1.f);
    turnReset = 2.4f;
}
void Game::zoomBy(float delta) {
    if (typing()) {
        mapScale = clamp(mapScale * std::exp(delta * .041f), .25f, 3.f);
        return;
    }
    if (!playing() && screen != Screen::Title)
        return;
    zoom = clamp(zoom * std::exp(-delta * .022f), .54f, 2.7f);
}
void Game::save(const fs::path& path) const {
    Json dict = {{"version", 1},
                 {"volume", prefs.volume},
                 {"muted", prefs.muted},
                 {"graphics", toJson(prefs.graphics)},
                 {"motionBlur", optics::blurMode(prefs.motionBlur).name},
                 {"lensFlare", optics::flareMode(prefs.lensFlare).name},
                 {"farLights", far::mode(prefs.farLights).name},
                 {"charm", charm::choiceNames[size_t(prefs.charm)]},
                 {"charmTip", charmTip},
                 {"speech", prefs.speech},
                 {"map", prefs.map},
                 {"toolbar", prefs.toolbar},
                 {"rules", prefs.rules},
                 {"traffic", prefs.traffic},
                 {"streaming", prefs.streaming},
                 {"paint", prefs.paint},
                 {"ccd", prefs.ccd},
                 {"weather", prefs.weather},
                 {"moment", prefs.moment},
                 {"start", start},
                 {"distance", record.distance},
                 {"score", record.score},
                 {"points", record.points},
                 {"fines", record.fines},
                 {"trips", record.trips},
                 {"prior", record.prior},
                 {"suspendedDays", record.suspendedDays},
                 {"visited", record.visited}};
    dict["gyro"] = {
        {"enabled", prefs.gyro.enabled}, {"rangeDeg", prefs.gyro.rangeDeg}, {"invert", prefs.gyro.invert}};
    // Version 1 still: an older build ignores the key and keeps the listed start.
    if (startPoint)
        dict["startPoint"] = {{"lat", startPoint->lat}, {"lon", startPoint->lon}};
    fs::create_directories(path.parent_path());
    fs::path tmp = path;
    tmp += ".tmp";
    std::ofstream out(tmp);
    out << dict.dump(2) << '\n';
    out.close();
    if (!out)
        throw std::runtime_error("Could not save game");
    fs::rename(tmp, path);
}
void Game::restore(const fs::path& path) {
    if (!fs::exists(path))
        return;
    try {
        const auto dict = readJson(path);
        if (dict.value("version", 0) != 1)
            return;
        auto number = [&](const char* key, int max, int fallback = 0) {
            return clamp(dict.value(key, fallback), 0, max);
        };
        Preferences p;
        p.muted = dict.value("muted", false);
        p.volume = number("volume", 10, 6);
        p.graphics = storedGraphics(dict);
        // A name rather than an index, so reordering the row keeps the choice. Older saves have none.
        const auto blur = dict.value("motionBlur", string());
        const bool knownBlur = optics::blurIndex(blur) >= 0;
        p.motionBlur = knownBlur ? optics::blurIndex(blur) : rules::optics::defaultBlur;
        const auto flare = dict.value("lensFlare", string());
        const bool knownFlare = optics::flareIndex(flare) >= 0;
        p.lensFlare = knownFlare ? optics::flareIndex(flare) : rules::optics::defaultFlare;
        const auto farLights = dict.value("farLights", string());
        const bool knownFar = far::modeIndex(farLights) >= 0;
        p.farLights = knownFar ? far::modeIndex(farLights) : far::rule::defaultMode;
        // Older saves have none, and a save by hand may hold anything: the default, as charmOf in
        // controlsHelp.ts.
        const int savedCharm = dict.contains("charm") && dict.at("charm").is_string()
                                   ? charm::choiceIndex(dict.at("charm").get<string>())
                                   : -1;
        const bool knownCharm = savedCharm >= 0;
        p.charm = knownCharm ? savedCharm : charm::defaultCharm;
        const bool isTipSeen = dict.value("charmTip", false);
        // Each field falls back on its own, as padProfile.ts's schema has it.
        const auto gyroSave = dict.value("gyro", Json::object());
        const auto gyroFlag = [&](const char* key, bool fallback) {
            const bool isKept =
                gyroSave.is_object() && gyroSave.contains(key) && gyroSave.at(key).is_boolean();
            return isKept ? gyroSave.at(key).get<bool>() : fallback;
        };
        p.gyro.enabled = gyroFlag("enabled", tilt::defaultEnabled);
        p.gyro.invert = gyroFlag("invert", tilt::defaultInvert);
        const bool isRangeKept =
            gyroSave.is_object() && gyroSave.contains("rangeDeg") && gyroSave.at("rangeDeg").is_number();
        if (isRangeKept)
            p.gyro.rangeDeg = tilt::clampRange(gyroSave.at("rangeDeg").get<double>());
        p.speech = dict.value("speech", true);
        p.map = dict.value("map", true);
        p.toolbar = dict.value("toolbar", true);
        p.rules = dict.value("rules", true);
        p.traffic = dict.value("traffic", true);
        p.streaming = dict.value("streaming", true);
        p.ccd = dict.value("ccd", false);
        p.paint = number("paint", int(std::size(paints)) - 1);
        p.weather = number("weather", 3);
        p.moment = number("moment", 4, 1);
        Record stats;
        stats.distance = std::max(0., dict.value("distance", 0.));
        stats.score = number("score", 1000000000);
        stats.points = number("points", 100000);
        stats.fines = number("fines", 1000000000);
        stats.trips = number("trips", 10000000);
        // A save from before the 行政処分 has neither: no 前歴 and no suspension.
        stats.prior = number("prior", 1000);
        stats.suspendedDays = number("suspendedDays", sanction::daysPerYear * 100);
        for (int i : arrayOf(dict, "visited"))
            if (i >= 0 && size_t(i) < catalog.places.size())
                stats.visited.insert(i);
        start = number("start", int(catalog.starts.size() - 1));
        prefs = p;
        charmTip = isTipSeen;
        graphicsLoaded = p.graphics;
        record = std::move(stats);
        home = catalog.starts[start];
        driver.car.tint = prefs.color();
        startPoint.reset();
        if (dict.contains("startPoint")) {
            const auto& saved = dict.at("startPoint");
            const double lat = saved.value("lat", 0.), lon = saved.value("lon", 0.);
            // In a play region's box, as readStart's inBounds: an entrance over a river is in no town.
            const bool isStartable = atlas::inPlayRegions(lat, lon);
            if (isStartable) {
                home = {project(lon, lat), startName(lat, lon), "point", ""};
                startPoint = atlas::LatLon{lat, lon};
            }
        }
        if (start || startPoint)
            relocation = home;
        // The constructor spawned the traffic at the default 画質; a saved 少 or 多 spawns it again now,
        // rather than on the first start or new town, so the title's street already shows it.
        const bool isDensityStale = prefs.traffic && traffic.density != trafficDensity(prefs.graphics);
        if (!prefs.traffic)
            traffic.clearAmbient();
        else if (isDensityStale)
            resetTraffic();
    } catch (const std::exception& e) {
        log("save_unreadable", {{"reason", e.what()}});
        say("記録を読み込めませんでした", true);
    }
}
} // namespace tokyo
