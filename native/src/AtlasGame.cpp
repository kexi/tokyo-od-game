#include "Game.hpp"
#include "Licence.hpp"
#include <charconv>
#include <chrono>

// スタート地点を地図で選ぶ (src/game/startMap.ts) and 広域地図 (wideMap.ts) on the Game: the spots, the
// search, a tap, the start, the destination and ここへ移動. The view's maths is Atlas.cpp; drawing is
// AtlasPaint.cpp; the map's size comes from the Overlay's layout through layMap.
namespace tokyo {
namespace {
using Dot = MapScreen::Mark;
using Clock = std::chrono::steady_clock;
// A spot's own coordinates as the start picker's value has them (`${lat},${lon}`): the shortest
// form that reads back as the same double, as JavaScript writes a number.
string shortest(double value) {
    std::array<char, 32> text{};
    const auto [end, error] = std::to_chars(text.data(), text.data() + text.size(), value);
    return error == std::errc{} ? string(text.data(), end) : std::to_string(value);
}
bool samePoint(double lat, double lon, double otherLat, double otherLon) {
    return std::abs(lat - otherLat) < 1e-5 && std::abs(lon - otherLon) < 1e-5;
}
long long sinceUs(Clock::time_point began) {
    return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count();
}
std::optional<atlas::LatLon> parseValue(const string& value) {
    const auto comma = value.find(',');
    if (comma == string::npos)
        return std::nullopt;
    try {
        return atlas::LatLon{std::stod(value.substr(0, comma)), std::stod(value.substr(comma + 1))};
    } catch (const std::exception&) {
        return std::nullopt;
    }
}
} // namespace

void Game::openStartMap() {
    if (screen == Screen::StartMap)
        return;
    const auto began = Clock::now();
    pauseAt(Screen::StartMap);
    query.clear();
    auto& m = mapScreen;
    const auto here = startPoint ? *startPoint : [&] {
        const auto geo = unproject(home.p);
        return atlas::LatLon{geo.lat, geo.lon};
    }();
    m = MapScreen{.view = {here.lat, here.lon, double(atlas::START_ZOOM), m.view.w, m.view.h}};
    auto dot = [&](atlas::Spot spot, Dot mark) {
        m.places.push_back(std::move(spot));
        m.marks.push_back(mark);
    };
    // Why the listed default (東京駅・丸の内) and not the Web's start.default: the title and the list
    // already call it that, and choosing it keeps the listed start, as choosing it in the list does.
    const auto& first = catalog.starts.front();
    const auto origin = unproject(first.p);
    dot({first.name, atlas::text::startMap_kind_default, "", "", origin.lat, origin.lon}, Dot::Default);
    for (const auto& tower : atlas::START_LANDMARKS)
        dot({tower.label, atlas::text::warp_kind_landmark, tower.ward, tower.name, tower.lat, tower.lon},
            Dot::Landmark);
    for (const auto& entrance : atlas::START_ENTRANCES)
        dot({entrance.name, atlas::text::warp_kind_xwEntrance, "", "", entrance.lat, entrance.lon},
            Dot::Entrance);
    for (size_t i = 0; i < catalog.poiCount; ++i) {
        const auto& place = catalog.places[i];
        if (place.category != "station")
            continue;
        const auto geo = unproject(place.p);
        dot({place.name, atlas::text::startMap_kind_station, place.alias, "", geo.lat, geo.lon},
            Dot::Station);
    }
    for (const auto& station : atlas::START_STATIONS)
        dot({station.name, atlas::text::startMap_kind_station, station.ward, "", station.lat, station.lon},
            Dot::Station);
    // Found by the search only: the other open-data spots under their category's name, and the towns.
    for (size_t i = 0; i < catalog.poiCount; ++i) {
        const auto& place = catalog.places[i];
        if (place.category == "station")
            continue;
        const auto category = std::find_if(catalog.categories.begin(), catalog.categories.end(),
                                           [&](const auto& c) { return c.id == place.category; });
        const auto geo = unproject(place.p);
        m.places.push_back({place.name,
                            category != catalog.categories.end() ? category->label : place.category,
                            place.alias, "", geo.lat, geo.lon});
    }
    for (const auto& town : catalog.towns)
        m.places.push_back(
            {town.local, atlas::text::startMap_kind_town, town.ward, "", town.point.lat, town.point.lon});
    // Opened on the start in force, chosen (startMap.ts: current). Why not take it as a listed start
    // by `start` alone: a place from the search list, a map click, a link or the API leaves start 0
    // with another home, and starting there must not move the car to 東京駅.
    m.chosen =
        MapScreen::Chosen{home.name, "", shortest(here.lat) + "," + shortest(here.lon), here.lat, here.lon};
    m.chosen->current = true;
    log("map_opened",
        {{"kind", "start"},
         {"lat", here.lat},
         {"lon", here.lon},
         {"zoom", m.view.zoom},
         {"spots", m.marks.size()},
         {"durationUs",
          std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count()}});
}
void Game::dropStart(Point failed) {
    const bool wasStart = startPoint && distance(home.p, failed) < 1;
    if (!wasStart)
        return;
    startPoint.reset();
    home = catalog.starts.at(std::clamp(start, 0, int(catalog.starts.size()) - 1));
}
void Game::openWideMap() {
    // In play only (main.ts opens it while playing): from the road or its pause, never the title.
    const bool canOpen = screen == Screen::Road || screen == Screen::Paused;
    if (!canOpen)
        return;
    const auto began = Clock::now();
    pauseAt(Screen::WideMap);
    query.clear();
    auto& m = mapScreen;
    const auto car = unproject(position());
    m = MapScreen{.view = {car.lat, car.lon, wideZoom, m.view.w, m.view.h}, .wide = true};
    mapCentre(car.lat, car.lon);
    auto dot = [&](const atlas::Spot& spot, Dot mark, atlas::SpotStyle style) {
        m.places.push_back(spot);
        m.marks.push_back(mark);
        m.styles.push_back(style);
    };
    // The Web's order (main.ts spots): the other open-data spots, the stations, the entrances, then
    // the landmarks, so a later kind is drawn over and wins a tie.
    for (size_t i = 0; i < catalog.poiCount; ++i) {
        const auto& place = catalog.places[i];
        if (place.category == "station")
            continue;
        const auto category = std::find_if(catalog.categories.begin(), catalog.categories.end(),
                                           [&](const auto& c) { return c.id == place.category; });
        auto style = atlas::WIDE_OTHER;
        // A category without a colour reads as 0 (Catalog): `other.color` then, as the Web's `??`.
        const bool isColoured = category != catalog.categories.end() && category->color != 0;
        if (isColoured)
            style.color = category->color;
        dot(catalog.poiSpots[i], Dot::None, style);
    }
    for (size_t i = 0; i < catalog.poiCount; ++i)
        if (catalog.places[i].category == "station")
            dot(catalog.poiSpots[i], Dot::Station, atlas::WIDE_STATION);
    for (const auto& entrance : catalog.entrances)
        dot(entrance, Dot::Entrance, atlas::WIDE_ENTRANCE);
    for (const auto& landmark : catalog.landmarkSpots)
        dot(landmark, Dot::Landmark, atlas::WIDE_LANDMARK);
    m.searchFrom = m.places.size();
    m.places.insert(m.places.end(), catalog.warpPlaces.begin(), catalog.warpPlaces.end());
    log("map_opened", {{"kind", "wide"},
                       {"lat", m.view.lat},
                       {"lon", m.view.lon},
                       {"zoom", m.view.zoom},
                       {"spots", m.marks.size()},
                       {"durationUs", sinceUs(began)}});
}
void Game::warpTo(const Place& place) {
    // main.ts warpTo refuses while the police deal with the car. Game::action turns the 移動 down before
    // this already; here too, as the Web, so a way in that skips the action cannot carry the car away.
    if (police.enforcing()) {
        say(pursuit::text::toast_warpBusy, true);
        return;
    }
    if (inTaxi()) {
        say(atlas::text::toast_warpInTaxi);
        return;
    }
    // The walk ends with the car brought along (the Web's walker.leave and setParked(false)); `parked`
    // is the car left behind for a taxi, which never gets here.
    automatic = false;
    walking = false;
    driver.halt();
    relocation = place;
    const auto geo = unproject(place.p);
    log("warp_requested", {{"name", place.name}, {"lat", geo.lat}, {"lon", geo.lon}, {"source", "wideMap"}});
    beginWarp(place, "wideMap");
}
void Game::layMap(float width, float height) {
    mapScreen.view.w = width;
    mapScreen.view.h = height;
}
bool Game::mapAction(Action a, int n) {
    using enum Action;
    auto& m = mapScreen;
    switch (a) {
    case Back:
    case Pause:
        if (!m.searching)
            return false;
        m.searching = false;
        return true;
    case Accept:
        if (m.searching) {
            // Enter in the search takes the first place found (startMap.ts), not the highlighted row.
            if (!m.results.empty())
                mapChoose(m.results.front());
            return true;
        }
        // 広域地図 has two ways on and no default (wideMap.ts takes Enter in the search only).
        if (!m.wide)
            action(StartHere);
        return true;
    case Left:
    case Right:
    case Up:
    case Down: {
        if (m.searching)
            return true;
        const double step = atlas::KEY_PAN_PX;
        mapPan(a == Left ? step : a == Right ? -step : 0, a == Up ? step : a == Down ? -step : 0);
        return true;
    }
    case Click:
        if (n >= 0 && n < int(m.results.size()))
            mapChoose(m.results[n]);
        return true;
    case MapZoomIn:
    case MapZoomOut:
        mapZoom(a == MapZoomIn ? 1 : -1);
        return true;
    case MapSearch:
        m.searching = true;
        return true;
    case MapHere: {
        if (!m.wide)
            return true;
        const auto car = unproject(position());
        mapCentre(car.lat, car.lon);
        return true;
    }
    case SetDestination: {
        if (!m.wide || !m.chosen)
            return true;
        const auto chosen = *m.chosen;
        // Back to the road or the pause it was opened from (a P pause stays, as on the Web), then an
        // untimed guide there, as 目的地's chooseDestination.
        setScreen(previous);
        guideTo({project(chosen.lon, chosen.lat), chosen.name, "point", ""});
        return true;
    }
    case WarpHere: {
        if (!m.wide || !m.chosen)
            return true;
        const auto chosen = *m.chosen;
        // The map closes and the game runs on first (the Web closes the dialog, and warpTo ends a pause).
        setScreen(Screen::Road);
        // An expressway spot (an entrance's green dot, or one the search found) goes as from 移動's list,
        // its ramp's foot or its deck (main.ts onWarp: the place keeps its xid and approach).
        const bool isSpotKind = chosen.kind == atlas::text::warp_kind_xwEntrance ||
                                chosen.kind == atlas::text::warp_kind_xwExit ||
                                chosen.kind == atlas::text::warp_kind_xwRoute;
        const int spot = isSpotKind ? catalog.spotNamed(chosen.name) : -1;
        if (spot >= 0) {
            warpTo(catalog.spotPlace(spot));
            return true;
        }
        warpTo({project(chosen.lon, chosen.lat), chosen.name, "point", ""});
        return true;
    }
    case StartHere: {
        if (screen != Screen::StartMap || !m.chosen)
            return true;
        const auto chosen = *m.chosen;
        const auto point = parseValue(chosen.value);
        const bool isListed = chosen.start >= 0 || !point;
        if (chosen.current) {
            // The start in force, untouched: start there again as it is (the Web reloads at the same value).
            const auto again = home;
            const auto kept = startPoint;
            departFrom(again, start, kept);
        } else if (isListed) {
            const int index = std::max(0, chosen.start);
            departFrom(catalog.starts.at(index), index);
        } else
            // Coordinates the picker would reload at (5 decimals for a point), named as readStart does.
            departFrom({project(point->lon, point->lat), startName(point->lat, point->lon), "point", ""}, 0,
                       point);
        const auto geo = startPoint ? *startPoint : [&] {
            const auto g = unproject(home.p);
            return atlas::LatLon{g.lat, g.lon};
        }();
        log("start_chosen", {{"name", home.name}, {"lat", geo.lat}, {"lon", geo.lon}});
        setScreen(previous == Screen::Title ? Screen::Title : Screen::Road);
        return true;
    }
    default:
        return false;
    }
}
void Game::mapTap(double x, double y) {
    auto& m = mapScreen;
    const std::span<const atlas::Spot> dots(m.places.data(), m.marks.size());
    if (m.wide) {
        wideTap(x, y);
        return;
    }
    const int spot = atlas::nearestSpot(m.view, dots, x, y);
    if (spot >= 0) {
        const auto& p = m.places[spot];
        const auto mark = m.marks[spot];
        const string value = mark == Dot::Default ? "" : shortest(p.lat) + "," + shortest(p.lon);
        m.chosen = MapScreen::Chosen{p.name, p.kind, value, p.lat, p.lon, mark == Dot::Default ? 0 : -1};
        m.message.clear();
        log("map_picked", {{"kind", "start"}, {"source", "spot"}, {"name", p.name}});
        return;
    }
    const auto at = atlas::fromScreen(m.view, x, y);
    const auto* town = catalog.town(project(at.lon, at.lat));
    if (!town) {
        m.chosen.reset();
        m.message = atlas::text::startMap_outside;
        log("map_picked", {{"kind", "start"}, {"source", "outside"}, {"name", ""}});
        return;
    }
    m.chosen = MapScreen::Chosen{town->name, "", atlas::pointValue(at.lat, at.lon), at.lat, at.lon, -1};
    m.message.clear();
    log("map_picked", {{"kind", "start"}, {"source", "point"}, {"name", town->name}});
}
void Game::wideTap(double x, double y) {
    auto& m = mapScreen;
    const std::span<const atlas::Spot> dots(m.places.data(), m.marks.size());
    const int spot = atlas::spotAt(m.view, dots, m.styles, x, y);
    if (spot >= 0) {
        const auto& p = m.places[spot];
        m.chosen = MapScreen::Chosen{p.name, p.kind, shortest(p.lat) + "," + shortest(p.lon), p.lat, p.lon};
        m.message.clear();
        log("map_picked", {{"kind", "wide"}, {"source", "spot"}, {"name", p.name}});
        return;
    }
    const auto at = atlas::fromScreen(m.view, x, y);
    const auto* town = catalog.town(project(at.lon, at.lat));
    if (!town) {
        m.chosen.reset();
        m.message = atlas::text::wideMap_outside;
        log("map_picked", {{"kind", "wide"}, {"source", "outside"}, {"name", ""}});
        return;
    }
    // Named by its ward and town (main.ts nameAt); the value keeps the place, so a second tap in the
    // same town still redraws the pin (Platform's mapLook compares it).
    m.chosen = MapScreen::Chosen{town->name, atlas::text::wideMap_kind_point,
                                 atlas::pointValue(at.lat, at.lon), at.lat, at.lon};
    m.message.clear();
    log("map_picked", {{"kind", "wide"}, {"source", "point"}, {"name", town->name}});
}
void Game::mapChoose(int place) {
    auto& m = mapScreen;
    if (place < 0 || place >= int(m.places.size()))
        return;
    const auto& p = m.places[place];
    const bool isDot = place < int(m.marks.size());
    const auto mark = isDot ? m.marks[place] : Dot::None;
    const string value = mark == Dot::Default ? ""
                         : isDot              ? shortest(p.lat) + "," + shortest(p.lon)
                                              : atlas::pointValue(p.lat, p.lon);
    m.chosen = MapScreen::Chosen{p.name, p.kind, value, p.lat, p.lon, mark == Dot::Default ? 0 : -1};
    m.message.clear();
    mapCentre(p.lat, p.lon, std::max(m.view.zoom, double(atlas::FOUND_ZOOM)));
    m.searching = false;
    m.results.clear();
    log("map_picked", {{"kind", m.wide ? "wide" : "start"}, {"source", "search"}, {"name", p.name}});
}
void Game::searchMap() {
    auto& m = mapScreen;
    m.results.clear();
    if (atlas::fold(query).empty())
        return;
    const std::span<const atlas::Spot> searchable(m.places.data() + m.searchFrom,
                                                  m.places.size() - m.searchFrom);
    if (!m.finder)
        m.finder = std::make_shared<const atlas::Finder>(searchable);
    m.results = m.finder->find(query, atlas::SEARCH_LIMIT);
    for (auto& found : m.results)
        found += int(m.searchFrom);
}
void Game::mapPan(double dx, double dy) {
    mapScreen.view = atlas::panBy(mapScreen.view, dx, dy);
}
void Game::mapZoom(double dz, std::optional<atlas::Pixel> around) {
    auto& v = mapScreen.view;
    const auto at = around.value_or(atlas::Pixel{v.w * .5, v.h * .5});
    v = atlas::zoomAround(v, at.x, at.y, dz);
}
void Game::mapCentre(double lat, double lon, std::optional<double> zoom) {
    auto& v = mapScreen.view;
    const double z = zoom ? std::clamp(*zoom, double(atlas::MIN_ZOOM), double(atlas::MAX_ZOOM)) : v.zoom;
    v = atlas::clampView({lat, lon, z, v.w, v.h});
}
int Game::mapSpotsShown() const {
    const auto& m = mapScreen;
    int shown = 0;
    for (size_t i = 0; i < m.marks.size(); ++i) {
        const bool isLeftOut = m.wide && !atlas::drawnAt(m.styles[i], m.view.zoom);
        if (isLeftOut)
            continue;
        const auto p = atlas::toScreen(m.view, m.places[i].lat, m.places[i].lon);
        const bool isInView = p.x >= 0 && p.y >= 0 && p.x <= m.view.w && p.y <= m.view.h;
        shown += int(isInView);
    }
    return shown;
}
string Game::startName(double lat, double lon) const {
    for (const auto& entrance : atlas::START_ENTRANCES)
        if (samePoint(lat, lon, entrance.lat, entrance.lon))
            return entrance.name;
    for (const auto& tower : atlas::START_LANDMARKS)
        if (samePoint(lat, lon, tower.lat, tower.lon))
            return tower.label;
    for (size_t i = 0; i < catalog.poiCount; ++i) {
        const auto& place = catalog.places[i];
        if (place.category != "station")
            continue;
        const auto geo = unproject(place.p);
        if (samePoint(lat, lon, geo.lat, geo.lon))
            return place.name;
    }
    for (const auto& station : atlas::START_STATIONS)
        if (samePoint(lat, lon, station.lat, station.lon))
            return station.name;
    const auto* town = catalog.town(project(lon, lat));
    if (town)
        return fill(atlas::text::start_pickedNear, {{"place", town->name}});
    return atlas::text::start_picked;
}
} // namespace tokyo
