#include "AtlasTiles.hpp"
#include "CabinRules.hpp"
#include "GroundRules.hpp"
#include "Keys.hpp"
#include "Licence.hpp"
#include "LoadingScreen.hpp"
#include "Optics.hpp"
#include "OrbisRules.hpp"
#include "Photo.hpp"
#include "PhotoRules.hpp"
#include "Projection.hpp"
#include "StampArt.hpp"
#include "StoryArt.hpp"
#include "TicketArt.hpp"
#include "TicketRules.hpp"
#include "Toolbar.hpp"
#include "ToolbarRules.hpp"
#include "Violations.hpp"
#include "Wording.hpp"
#include <chrono>
#include <unordered_set>

namespace tokyo {
namespace {
constexpr unsigned muted = 0x112338, blue = 0x279ef6;
constexpr const char* times[] = {"朝", "昼", "夕方", "夜", "東京時刻"};
constexpr const char* weather[] = {"晴れ", "小雨", "雨", "実況"};
// The Mac's button to end the day (the Web ends it from the arrival's dialog, worded otherwise): 走行記録's
// and the arrest screen's.
constexpr const char* endDayLabel = "今日の運転を終える";
string num(int n) {
    return std::to_string(n);
}
// ミラーの飾り's options in charm::choiceNames' order (index.html #opt-charm).
string charmLabel(int choice) {
    constexpr std::array<const char*, charm::choiceNames.size()> labels{
        words::settings_charmNone, words::settings_charmPlush, words::settings_charmOmamori,
        words::settings_charmBoth};
    return labels[size_t(choice)];
}
string on(bool enabled) {
    return enabled ? "ON" : "OFF";
}
} // namespace
Logical logicalSize(int width, int height) {
    const float ratio = std::min(width / 1100.f, height / 860.f);
    return {width / ratio, height / ratio, ratio};
}
AtlasLayout atlasLayout(float w, float h, bool wide) {
    AtlasLayout out;
    out.box = {24, 22, w - 48, h - 44};
    const auto& b = out.box;
    const float x = b.x + 32, right = b.x + b.w - 32, row = b.y + 78;
    out.back = {b.x + b.w - 115, b.y + 22, 89, 39};
    out.search = {x, row, std::min(420.f, b.w * .34f), 46};
    out.go = {right - 230, row, 230, 46};
    out.warp = {out.go.x - 12 - 150, row, 150, 46};
    const float after = out.search.x + out.search.w + 22;
    out.chosen = {after, row, out.go.x - 22 - after, 46};
    // 広域地図 gives the toolbar's middle to ここへ移動, so its line takes the row under the toolbar,
    // where the start map writes its intro, at the full width. Why not beside the buttons as the start
    // map's: on a 16:10 full screen that left about 60 % of the hint's width, and on 4:3 under 40 %.
    if (wide)
        out.chosen = {x, b.y + 128, right - x, 30};
    out.map = {x, b.y + 162, right - x, b.y + b.h - 32 - (b.y + 162)};
    const auto& m = out.map;
    out.zoomIn = {m.x + m.w - 54, m.y + 14, 40, 40};
    out.zoomOut = {m.x + m.w - 54, m.y + 60, 40, 40};
    out.here = {m.x + m.w - 54, m.y + 106, 40, 40};
    out.credit = {m.x + m.w - 340, m.y + m.h - 30, 330, 22};
    return out;
}
// The story's panel as last drawn (Painter::storyPanel): the story, panel and step it shows.
struct StoryPicture {
    string key;
    std::shared_ptr<CGImage> image;
};
// The toolbar as last drawn (Painter::toolbar) and what it showed.
struct ToolbarPicture {
    string key;
    string settled; // the key without the pointer
    std::shared_ptr<CGImage> image;
};
// The seals' pictures, each with the seal it shows and the HUD's width and scale it was drawn for.
// Why not the seal's number alone: the API's reset puts a new Game under the same Overlay, and its first
// seal is number 0 again with other words, so the number would hand it the old game's picture.
struct StampPictures {
    struct Entry {
        int index = 0;
        string main, sub;
        float born = 0;
        bool severe = false;
        float w = 0, ratio = 0;
        StampPicture picture;
        bool shows(const Stamp& s) const {
            return index == s.index && main == s.main && sub == s.sub && born == s.born && severe == s.severe;
        }
    };
    vector<Entry> entries;
};
// 交通切符 drawn once for the records it shows, at the HUD's ratio. Why kept: the HUD draws the screen again
// at 30 Hz, and the form is drawn again only when it opens on other records or the window is resized.
struct TicketPictures {
    string number;
    size_t records = 0;
    float ratio = 0;
    TicketPicture picture;
};
// 違反の記録's pictures by the record's key, the last `capacity` read (a page shows two). Why kept: the HUD
// draws the page again at 30 Hz, and reading and decoding the JPEG each time would cost that much. A
// picture that cannot be read is kept as none, so the card says 画面なし without trying again each frame.
struct ShotPictures {
    struct Entry {
        string key;
        std::shared_ptr<CGImage> image;
    };
    static constexpr size_t capacity = 8;
    vector<Entry> entries;
    const Entry& get(const string& key, const fs::path& path) {
        const auto it =
            std::find_if(entries.begin(), entries.end(), [&](const Entry& e) { return e.key == key; });
        if (it != entries.end())
            return *it;
        std::shared_ptr<CGImage> image;
        try {
            image = imageOf(decodeImage(readBytes(path)));
        } catch (const std::exception&) {
            // 画面なし: a picture an older run's crash cut short, or removed by hand.
        }
        if (entries.size() >= capacity)
            entries.erase(entries.begin());
        entries.push_back({key, std::move(image)});
        return entries.back();
    }
};
struct Overlay::Painter {
    Overlay& ui;
    const Game& game;
    Canvas& paint;
    float w, h;
    bool editing;
    // Bitmap pixels per HUD unit (logicalSize's ratio).
    float ratio;
    bool region(Rect r, Action action, int parameter = 0) {
        ui.buttons.push_back({r, action, parameter});
        return r.contains(ui.mouse.x * w, ui.mouse.z * h);
    }
    void plate(Rect b, float radius = 15, float alpha = .87f) {
        paint.rect({b.x, b.y + 4, b.w, b.h}, 0x000715, .19f, radius);
        paint.rect(b, ink, alpha, radius);
        paint.border(b, white, .18f, 1, radius);
    }
    void button(Rect b, const string& text, Action action, const string& shortKey = "", bool focus = false,
                int parameter = 0) {
        const bool hot = region(b, action, parameter);
        const auto fg = focus ? ink : hot ? accent : white;
        const auto bg = focus ? accent : hot ? 0x265260 : muted;
        paint.rect(b, bg, focus ? 1 : .93f, 9);
        if (hot || !focus)
            paint.border(b, hot ? accent : white, hot ? .68f : .12f, 1, 9);
        const float size = b.h > 50 ? 18 : b.h < 36 ? 13 : 15;
        if (shortKey.empty())
            paint.text(text, b.midX(), b.midY() + size * .35f, size, fg, Font::Strong, Middle, b.w - 18);
        else {
            const float pad = b.h > 50 ? 22 : 15;
            const float span = std::max(24.f, shortKey.size() * 8.f + 12);
            paint.text(text, b.x + pad, b.midY() + size * .35f, size, fg, Font::Strong, Start,
                       b.w - span - pad * 2 - 6);
            Rect key = {b.x + b.w - span - pad, b.midY() - 11, span, 22};
            paint.rect(key, fg, .1f, 4);
            paint.border(key, fg, .28f, .8f, 4);
            paint.text(shortKey, key.midX(), b.midY() + 4.2f, 12, fg, Font::Mono, Middle);
        }
    }
    void routeIcon(Point p, int turn, unsigned color, float s) {
        const Point tip = p + Point{turn * .55f, -.66f} * s;
        const Point end = p + Point{0, .74f} * s;
        if (turn) {
            const Point corner = {p.x, tip.z};
            paint.line(end, corner, color, s * .18f);
            paint.line(corner, tip, color, s * .18f);
            paint.line(tip, tip + Point{-turn * .29f, .3f} * s, color, s * .18f);
            paint.line(tip, tip + Point{-turn * .29f, -.3f} * s, color, s * .18f);
        } else {
            paint.line(end, tip, color, s * .18f);
            for (int sign : {-1, 1})
                paint.line(tip, tip + Point{sign * .38f, .4f} * s, color, s * .18f);
        }
    }
    void weatherIcon(float x, float y) {
        const bool rain = game.prefs.rain(game.environment.weather) > 0;
        if (rain) {
            for (int i = -1; i <= 1; ++i) {
                paint.circle(x + i * 5, y - 2 + std::abs(i) * 2, 5, dim);
                paint.line({x + i * 5, y + 7}, {x + i * 5 - 2, y + 11}, blue, 1.75f);
            }
        } else if (daylightAt(game.moment().hour).elevation < 0) {
            paint.circle(x, y, 8, white);
            paint.circle(x + 4, y - 3, 7, 0x102031);
        } else {
            paint.circle(x, y, 5, yellow);
            for (int i = 0; i < 8; ++i) {
                const auto d = heading(i * pi / 4);
                paint.line(Point{x, y} + d * 8, Point{x, y} + d * 10, yellow, 1.6f);
            }
        }
    }
    string percent() const { return num(int(game.environment.loaded * 100)) + "%"; }
    // How much of the streets around is in.
    void loaded(Rect track) {
        paint.rect(track, accent, .18f, 1);
        paint.rect({track.x, track.y, track.w * game.environment.loaded, track.h}, accent, 1, 1);
    }
    void title() {
        const float x = w * .07f;
        paint.shade({0, 0}, {w * .69f, 0}, 0x031222, .96f, 0);
        paint.shade({0, h}, {0, h - 185}, 0x03111f, .75f, 0);
        const float size = std::min(78.f, w * .052f);
        const float y = h * .21f;
        paint.rect({x, y - 17, 28, 3}, accent);
        paint.text("法 令 厳 守", x + 40, y - 9, 15, accent, Font::Strong);
        paint.text("TOKYO", x - 3, y + size, 1.04f * size, white, Font::Display);
        paint.text("OPEN DRIVE", x - 3, y + size * 1.9f, size, white, Font::Display);
        const float by = y + size * 1.9f + 60;
        paint.text("出発地", x, by, 14, dim, Font::Strong);
        const float span = std::min(338.f, w * .31f);
        // Ends above 変更's row (from by + 4), so neither covers the other.
        const Rect pick = {x + span - 126, by - 20, 126, 23};
        const bool pickHot = region(pick, Action::StartMap);
        paint.text(atlas::text::startMap_open, x + span, by, 14, pickHot ? white : accent, Font::Strong, End);
        paint.text(game.home.name, x, by + 38, 24, white, Font::Strong, Start, span - 65);
        if (region({x, by + 4, span, 48}, Action::Warp))
            paint.rect({x, by + 45, span, 1.5f}, accent);
        paint.text("変更  ›", x + span, by + 37, 15, accent, Font::Strong, End);
        button({x, by + 68, span, 60}, "ドライブを始める", Action::Start, "ENTER", true);
        button({x, by + 141, span * .5f - 6, 43}, "操作方法", Action::Help, "1");
        button({x + span * .5f + 6, by + 141, span * .5f - 6, 43}, "設定", Action::Settings);
        // 画質 under the two buttons, as the Web's title has its preset select (buildTitlePreset). Why a row
        // that opens the 画質 screen rather than a cycling preset: a click that steps 最高 → 高 → 中 → 低
        // would pass through presets the player did not want, and a resolution changed on the title
        // resizes the window's drawable at once.
        const Rect quality = {x, by + 196, span, 40};
        const bool qualityHot = region(quality, Action::Graphics);
        paint.rect(quality, qualityHot ? 0x194250 : muted, .93f, 9);
        paint.border(quality, qualityHot ? accent : white, qualityHot ? .68f : .12f, 1, 9);
        paint.text(graphics::titleLabel, quality.x + 15, quality.midY() + 5, 14, dim, Font::Strong);
        paint.text(presetName(game.prefs.graphics), quality.x + 66, quality.midY() + 5.5f, 15, white,
                   Font::Strong, Start, span - 170);
        paint.text("変更  ›", quality.x + quality.w - 15, quality.midY() + 5, 14, qualityHot ? white : accent,
                   Font::Strong, End);
        const string status = game.environment.loading     ? "周辺データを読み込み中  " + percent()
                              : game.city->survey.online() ? "地理院タイル  /  PLATEAU"
                                                           : "オフライン道路";
        paint.circle(x + 4, h - 47, 4, game.environment.loading ? yellow : accent);
        paint.text(status, x + 19, h - 42, 13, dim, Font::Normal);
        if (game.environment.loading)
            loaded({x, h - 30, span, 2.5f});
        paint.text("TOKYO  /  23 WARDS", w - 42, h - 42, 13, white, Font::Mono, End);
        if (!game.catalog.release.empty())
            paint.text(game.catalog.release, w - 42, h - 66, 12, dim, Font::Normal, End);
        // 更新内容 above the version line, as the Web's beside it (releaseNotesButton.ts).
        if (!game.catalog.notes.empty()) {
            const bool notesHot = region({w - 150, h - 104, 108, 26}, Action::Notes);
            paint.text("更新内容  ›", w - 42, h - 86, 13, notesHot ? white : accent, Font::Strong, End);
        }
        if (region({w - 153, 30, 115, 42}, Action::Credits))
            paint.rect({w - 153, 30, 115, 42}, ink, .9f, 10);
        else
            paint.rect({w - 153, 30, 115, 42}, ink, .65f, 10);
        paint.text("出典・権利", w - 95, 57, 14, white, Font::Strong, Middle);
    }
    // A place of the accident on the map (`at`, projected), held inside the map's edge so that one still far
    // off shows the way it comes from (minimap.ts clamp).
    static Point heldInside(const Rect& r, Point pos, Point at) {
        constexpr float rim = pursuit::rules::INCIDENT_MARK_rim;
        const Point off = at - pos;
        const float across = (off.x < 0 ? pos.x - r.x : r.x + r.w - pos.x) - rim;
        const float down = (off.z < 0 ? pos.z - r.y : r.y + r.h - pos.z) - rim;
        return pos + off / std::max({1.f, std::abs(off.x) / across, std::abs(off.z) / down});
    }
    // The accident's scene.
    void sceneMark(Point at) {
        namespace rules = pursuit::rules;
        const std::array corners = {at + Point{0, -rules::INCIDENT_MARK_up},
                                    at + Point{rules::INCIDENT_MARK_side, rules::INCIDENT_MARK_down},
                                    at + Point{-rules::INCIDENT_MARK_side, rules::INCIDENT_MARK_down}};
        paint.polygon(corners, rules::INCIDENT_COLOR_scene);
        for (size_t i = 0; i < corners.size(); ++i)
            paint.line(corners[i], corners[(i + 1) % corners.size()], rules::INCIDENT_COLOR_plate,
                       rules::INCIDENT_MARK_line);
        const float left = at.x - rules::INCIDENT_MARK_bangWide / 2;
        paint.rect({left, at.z - rules::INCIDENT_MARK_bangTop, rules::INCIDENT_MARK_bangWide,
                    rules::INCIDENT_MARK_bangLong},
                   rules::INCIDENT_COLOR_plate);
        paint.rect({left, at.z + rules::INCIDENT_MARK_dotTop, rules::INCIDENT_MARK_bangWide,
                    rules::INCIDENT_MARK_dotLong},
                   rules::INCIDENT_COLOR_plate);
    }
    // The vehicles on their way to it.
    void calledMarks(const Rect& r, Point pos, const auto& project) {
        namespace rules = pursuit::rules;
        const auto& scene = *game.accident;
        // By the game's seconds, not the Web's page clock: a picture repeats.
        const bool blink = int(game.seconds * 1000 / rules::RESPONDER_MARK_blinkMs) % 2 == 0;
        for (const auto service : {Incident::Service::ambulance, Incident::Service::police}) {
            const auto& vehicle = scene.responder(service);
            if (!vehicle.coming())
                continue;
            constexpr float size = rules::RESPONDER_MARK_size, line = rules::RESPONDER_MARK_line;
            constexpr float along = rules::RESPONDER_MARK_long, wide = rules::RESPONDER_MARK_wide;
            const bool medical = service == Incident::Service::ambulance;
            const unsigned color = medical ? rules::INCIDENT_COLOR_ambulance : rules::INCIDENT_COLOR_police;
            const Point p = heldInside(r, pos, project(vehicle.pose.p));
            const Rect plate{p.x - size / 2, p.z - size / 2, size, size};
            paint.rect(plate, rules::INCIDENT_COLOR_plate, 1, rules::RESPONDER_MARK_corner);
            paint.border(plate, color, 1, line, rules::RESPONDER_MARK_corner);
            if (medical) {
                paint.rect({p.x - wide / 2, p.z - along / 2, wide, along}, color);
                paint.rect({p.x - along / 2, p.z - wide / 2, along, wide}, color);
                continue;
            }
            paint.rect({p.x - along / 2, p.z - rules::RESPONDER_MARK_barTop, along, wide},
                       blink ? rules::INCIDENT_COLOR_siren : color);
            paint.rect({p.x - along / 2, p.z + rules::RESPONDER_MARK_barLow, along, wide}, color);
        }
    }
    void map(Rect r, bool large) {
        paint.save();
        paint.clip(r, large ? 13 : 18);
        paint.rect(r, 0x0a192b, .96f);
        const auto center = game.position();
        const float s = large ? game.mapScale * std::min(r.w, r.h) / 1120 : .72f;
        const Point pos = {r.midX(), r.y + r.h * (large ? .5f : .6f)};
        const auto d = large ? Point{0, -1} : game.direction();
        auto project = [&](Point p) {
            const auto delta = p - center;
            return pos - Point{dot(delta, left(d)), dot(delta, d)} * s;
        };
        const float reach = std::min(1600.f, std::hypot(r.w, r.h) * .68f / s);
        if (large) {
            ui.map = r;
            ui.scale = s;
            ui.center = center;
            region(r, Action::MapPoint);
        }
        for (const auto& poly : game.city->polygons) {
            if (poly.rings.empty() || (poly.kind != Feature::Park && poly.kind != Feature::Water))
                continue;
            if (bounds(poly.rings.front()).gap(center) > reach)
                continue;
            Ring ring;
            ring.reserve(poly.rings.front().size());
            for (auto p : poly.rings.front())
                ring.push_back(project(p));
            paint.polygon(ring, poly.kind == Feature::Park ? 0x16453d : 0x125579);
        }
        const auto& graph = game.city->graph;
        std::array<vector<std::pair<Point, Point>>, 4> streets;
        std::unordered_set<int> visited;
        graph.edges.visit(center, reach, [&](int i) {
            if (!visited.insert(i).second)
                return;
            const auto& road = graph.roads[i];
            const int level = road.deck ? 3 : road.width > 10 ? 2 : road.width > 6 ? 1 : 0;
            streets[level].emplace_back(project(road.a), project(road.b));
        });
        constexpr unsigned tones[] = {0x30435a, 0x40546b, 0x566b80, 0x927848};
        for (size_t i = 0; i < streets.size(); ++i)
            paint.lines(streets[i], tones[i], std::max(1.f, (i * 2.2f + 2.f) * s));
        const Route& path = game.guide.route;
        vector<std::pair<Point, Point>> route;
        for (size_t i = 1; i < path.path.size(); i++)
            if (path.at[i] >= game.guide.along)
                route.emplace_back(project(path.sample(std::max(path.at[i - 1], game.guide.along))),
                                   project(path.path[i]));
        paint.lines(route, 0x01294b, 8);
        paint.lines(route, 0x42c9ff, 4.7f);
        for (size_t i = 0; i < game.catalog.places.size(); ++i) {
            const auto& a = game.catalog.places[i];
            if (!a.reward || squared(a.p - center) > reach * reach)
                continue;
            auto p = project(a.p);
            paint.circle(p.x, p.z, large ? 2.35f : 2.5f, game.record.visited.contains(int(i)) ? dim : yellow,
                         .82f);
        }
        // 移動's list has the expressway's spots: their points in the green of 広域地図's entrances.
        const bool showsSpots = large && game.screen == Screen::Locations;
        for (const auto& spot :
             showsSpots ? std::span(game.catalog.expressway) : std::span<const DeckSpot>{}) {
            if (squared(spot.p - center) > reach * reach)
                continue;
            const auto p = project(spot.p);
            // 広域地図's radius for the dot, with a dark rim so that it reads over the deck's stroke.
            paint.circle(p.x, p.z, atlas::WIDE_ENTRANCE.r + 1.5f, ink, .9f);
            paint.circle(p.x, p.z, atlas::WIDE_ENTRANCE.r, atlas::WIDE_ENTRANCE.color);
        }
        if (game.walking) {
            const auto car = project(game.driver.car.p);
            paint.circle(car.x, car.z, 7, blue);
            paint.text("P", car.x, car.z + 4, 12, white, Font::Number, Middle);
        }
        if (large || game.mission) {
            std::optional<Place> goal;
            if (large && game.rows())
                goal = game.item(game.selected);
            else if (game.mission)
                goal = game.mission->destination;
            if (goal) {
                const auto raw = project(goal->p);
                const auto off = raw - pos;
                const float f = std::max({1.f, std::abs(off.x) / (r.w * .5f - 16),
                                          std::abs(off.z) / (r.h * (off.z < 0 ? .5f : .35f) - 12)});
                auto p = pos + off / f;
                paint.circle(p.x, p.z, 9, yellow);
                paint.circle(p.x, p.z, 4, ink);
                if (large) {
                    const float centerX = clamp(p.x, r.x + 108, r.x + r.w - 108);
                    const float y = p.z < r.y + 55 ? p.z + 24 : p.z - 28;
                    paint.rect({centerX - 102, y - 18, 204, 27}, ink, .93f, 7);
                    paint.text(goal->name, centerX, y + 1, 14, yellow, Font::Strong, Middle, 188);
                }
            }
        }
        if (game.accident)
            calledMarks(r, pos, project);
        paint.circle(pos.x, pos.z, 15, 0x091d2d, .92f);
        const auto front = unit(project(center + game.direction() * 15) - pos);
        const auto l = left(front);
        const std::array arrow = {pos + front * 11, pos - front * 9 + l * 8, pos - front * 5,
                                  pos - front * 9 - l * 8};
        paint.polygon(arrow, accent);
        // Over the player's mark, not under it as the Web's: that arrow is smaller than the triangle and has
        // no disc, so beside the scene both show; under the Mac's the triangle was gone just where it is
        // needed.
        if (game.accident)
            sceneMark(heldInside(r, pos, project(game.accident->at)));
        const Point north = unit(project(center + Point{0, -30}) - pos);
        const Point rose = {r.x + r.w - 23, r.y + 23};
        paint.circle(rose.x, rose.z, 15, ink, .93f);
        paint.text("N", rose.x, rose.z + 4, 11, white, Font::Mono, Middle);
        paint.circle(rose.x + north.x * 12, rose.z + north.z * 12, 2.6f, red);
        if (large) {
            paint.line({r.x + 17, r.y + r.h - 22}, {r.x + 17 + s * 100, r.y + r.h - 22}, white, 2);
            paint.text("100 m", r.x + 17, r.y + r.h - 31, 11, white, Font::Mono);
        }
        paint.restore();
        paint.border(r, white, .26f, 1, large ? 13 : 18);
    }
    void gauge() {
        const float x = w - 137, y = h - 143;
        const auto speed = game.driver.groundSpeed() * 3.6f;
        const int limit = game.limit;
        const bool fast = limit && speed > limit;
        paint.circle(x, y + 4, 108, 0x03070c, .22f);
        paint.circle(x, y, 108, ink, .91f);
        const float a = .76f * pi, range = 1.48f * pi;
        paint.arc(x, y, 105, 0, 2 * pi, white, 1, .35f);
        paint.arc(x, y, 94, a, a + range, 0x3c5164, 6);
        if (limit)
            paint.arc(x, y, 94, a + range * limit / 120.f, a + range, red, 6, .55f);
        paint.arc(x, y, 94, a, a + range * saturate(speed / 120), fast ? red : accent, 7);
        for (int i = 0; i <= 24; i++) {
            const float angle = a + range * i / 24;
            const Point d = {std::cos(angle), std::sin(angle)};
            const auto p = Point{x, y} + d * 70;
            const bool major = i % 4 == 0;
            paint.line(Point{x, y} + d * (major ? 79 : 83), Point{x, y} + d * 87, major ? white : dim,
                       major ? 2 : 1);
            if (major)
                paint.text(num(i * 5), p.x, p.z + 4, 12, white, Font::Number, Middle);
        }
        paint.text(num(int(std::round(speed))), x, y + 12, 62, fast ? red : white, Font::Number, Middle);
        paint.text("km/h", x, y + 33, 13, dim, Font::Mono, Middle);
        paint.text(game.driver.engine ? (game.driver.reversing ? "R"
                                         : game.keys.handbrake ? "P"
                                                               : "D")
                                      : "OFF",
                   x, y - 38, 16, accent, Font::Mono, Middle);
        if (limit) {
            paint.circle(x, y + 73, 23, 0xf3332c);
            paint.circle(x, y + 73, 17, white);
            paint.text(num(limit), x, y + 80, 21, 0x113a6b, Font::Number, Middle);
        }
        if (game.driver.blinking) {
            for (int side : {-1, 1})
                if (game.driver.hazards || game.driver.indicator == side) {
                    const Point p = {x + side * 51, y + 47};
                    const std::array tri = {p + Point{side * 9.f, 0}, p + Point{-side * 4.f, -7},
                                            p + Point{-side * 4.f, 7}};
                    paint.polygon(tri, accent);
                }
        }
        region({x - 103, y - 107, 206, 215}, Action::Camera);
    }

    // The オービス's strobe glows (orbis.ts flash's additive sprite), drawn on the HUD at the window's place
    // on the game's view: the texture's stops × the flash's colour, added to what is under them, the sprite's
    // size projected. Why the HUD and not the scene: neither renderer has a pipeline that blends by adding,
    // and the glow is a few tenths of a second (knowledge/mac-orbis.md). So nothing hides it, and a capture
    // with a view of its own draws it where the game's camera sees it.
    // How many glows it drew.
    int orbisGlows() {
        if (game.orbisWatch.flashes.empty())
            return 0;
        int drawn = 0;
        const auto camera = game.view().camera;
        const Projection projection(camera, int(w), int(h));
        for (const auto& strobe : game.city->orbis.layout.strobes) {
            const auto* site = game.city->orbis.site(strobe.site);
            const auto t = site ? game.orbisFlash(site->id, strobe.lane) : std::nullopt;
            if (!t)
                continue;
            const auto glow = orbis::glowAt(*t);
            const auto at = projection.image(F3{strobe.glow.x, strobe.glowY, strobe.glow.z});
            const bool isBehind = at.depth < Projection::nearM;
            if (isBehind)
                continue;
            // The sprite's half across, as the texture's radius, over the depth: uv of the height.
            const float radius = .5f * projection.sy * (orbis::glowSize(site->kind) * .5f) / at.depth * h;
            // three adds the encoded colour × the texture (orbis.ts glowMaterial): in display terms the
            // flash's colour times each stop's.
            const auto display = [](float c) { return std::pow(c, 1 / 2.2f); };
            vector<Canvas::Stop> stops;
            for (const auto& stop : orbis::rules::GLOW_STOPS)
                stops.push_back({stop.at, display(glow.colour[0]) * stop.r / 255,
                                 display(glow.colour[1]) * stop.g / 255,
                                 display(glow.colour[2]) * stop.b / 255, stop.alpha});
            paint.radial({at.uv.x * w, at.uv.y * h}, radius, stops, glow.opacity, true);
            ++drawn;
        }
        return drawn;
    }
    // The red-white burst over the screen as a photo is taken (main.ts flashScreen, style.css .orbis-flash):
    // the CSS gradient round its centre out to the farthest corner, fading along screenFlashOpacity.
    // Whether it drew the burst.
    bool orbisBurst() {
        const float opacity = orbis::screenFlashOpacity(game.seconds - game.orbisWatch.screenAt);
        if (opacity <= 0)
            return false;
        using orbis::rules::SCREEN_STOPS;
        const Point centre{orbis::rules::FLASH_CENTRE_X * w, orbis::rules::FLASH_CENTRE_Y * h};
        const float radius = std::hypot(std::max(centre.x, w - centre.x), std::max(centre.z, h - centre.z));
        vector<Canvas::Stop> stops;
        for (size_t i = 0; i < std::size(SCREEN_STOPS); ++i) {
            // CSS mixes the stops premultiplied: a clear stop takes its neighbour's colour (Canvas::radial).
            const bool isClear = SCREEN_STOPS[i].alpha <= 0 && i > 0;
            const unsigned c = isClear ? SCREEN_STOPS[i - 1].colour : SCREEN_STOPS[i].colour;
            stops.push_back({SCREEN_STOPS[i].at, float((c >> 16) & 255) / 255, float((c >> 8) & 255) / 255,
                             float(c & 255) / 255, SCREEN_STOPS[i].alpha});
        }
        paint.radial(centre, radius, stops, opacity);
        return true;
    }
    // Both over the road, timed apart from the HUD between them and logged once a burst (orbis_flash_drawn).
    void orbisFlash(bool hud) {
        const auto began = std::chrono::steady_clock::now();
        const int glows = orbisGlows();
        const auto mid = std::chrono::steady_clock::now();
        if (game.police.story)
            storyPanel();
        else if (hud)
            driving();
        else if (accidentToDealWith())
            // With the HUD hidden too: the deadline would pass with nothing on screen to say it runs.
            incidentCard(0);
        const auto resumed = std::chrono::steady_clock::now();
        const bool burst = orbisBurst();
        const bool isNew = (glows > 0 || burst) && ui.flashLogged != game.orbisWatch.screenAt;
        if (!isNew)
            return;
        ui.flashLogged = game.orbisWatch.screenAt;
        const auto spent = (mid - began) + (std::chrono::steady_clock::now() - resumed);
        log("orbis_flash_drawn",
            {{"glows", glows},
             {"burst", burst},
             {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}});
    }
    // The police radio (#police-radio, pursuitScene.ts radio): its title and latest lines, wrapped, the blue
    // bar on its left, its bottom RADIO_PANEL_bottom above the window's as the Web's (just over the map).
    // Why the HUD's left margin and not the Web's 12 px: the map and the location plate below and above it
    // stand at the Mac's margin, and the panel lines up with them. The padding is the Mac plate's own.
    void radioPanel(float left) {
        namespace rules = pursuit::rules;
        const float size = rules::RADIO_PANEL_fontSize;
        const float width = std::min(rules::RADIO_PANEL_width, w - 2 * left);
        constexpr float padX = 12, padY = 9;
        const float lineHeight = std::round(size * 1.5f);
        const float textWidth = width - 2 * padX - rules::RADIO_PANEL_border;
        vector<string> lines;
        for (const auto& said : game.police.radioLines)
            for (auto& line : Canvas::breakLines(said, textWidth, size))
                lines.push_back(std::move(line));
        const float height = 2 * padY + lineHeight * float(lines.size() + 1) + 4;
        const Rect r{left, h - rules::RADIO_PANEL_bottom - height, width, height};
        plate(r, 12, .87f);
        paint.rect({r.x, r.y + 6, rules::RADIO_PANEL_border, r.h - 12}, rules::RADIO_PANEL_blue);
        const float x = r.x + padX + rules::RADIO_PANEL_border;
        float y = r.y + padY + size;
        paint.text(pursuit::text::radio_title, x, y, size, dim, Font::Strong, Start, textWidth);
        y += lineHeight + 4;
        for (const auto& line : lines) {
            paint.text(line, x, y, size, white, Font::Normal, Start, textWidth);
            y += lineHeight;
        }
    }

    // One called vehicle's part of the card's line (main.ts updateIncidentPanel): not called, on its way with
    // the metres and seconds left, or there.
    static string responderLine(const Responder& vehicle, std::string_view label, const char* number,
                                float speed) {
        namespace rules = pursuit::rules;
        namespace text = pursuit::text;
        const auto filled = [](std::string_view sentence,
                               std::initializer_list<std::pair<std::string_view, string>> values) {
            return text::fill(sentence, values);
        };
        const string who(label);
        if (!vehicle.called)
            return filled(text::incident_unreported, {{"label", who}, {"number", number}});
        if (!vehicle.coming())
            return filled(text::incident_arrived, {{"label", who}});
        const float metres = vehicle.left(), seconds = std::ceil(metres / speed);
        const bool far = metres >= rules::EN_ROUTE_kmFromM;
        const int tenths = int(std::round(metres / 100));
        const string distance =
            far ? num(tenths / 10) + "." + num(tenths % 10) + " km"
                : num(int(std::round(metres / rules::EN_ROUTE_roundM) * rules::EN_ROUTE_roundM)) + " m";
        const bool minutes = seconds >= rules::EN_ROUTE_minutesFromS;
        const string time = minutes
                                ? filled(text::incident_minutes, {{"m", num(int(std::round(seconds / 60)))}})
                                : filled(text::incident_seconds, {{"s", num(int(seconds))}});
        return filled(text::incident_onTheWay, {{"label", who}, {"distance", distance}, {"time", time}});
    }
    // Whether the card has anything left to say: not to a driver who left once the ambulance has taken those
    // hurt, chased or not.
    bool accidentToDealWith() const {
        return game.accident && !(game.accident->fled && game.accident->rescued);
    }
    // The accident's card (#incident, main.ts updateIncidentPanel): what to do, both calls and how each
    // vehicle gets on, with the seconds left to call 119; the calls not made yet as buttons, the next taking
    // Enter. Returns its bottom. `top`: below what stands over it, and no higher than the Web's.
    float incidentCard(float top) {
        namespace rules = pursuit::rules;
        namespace text = pursuit::text;
        const auto& scene = *game.accident;
        const float width = std::min(rules::INCIDENT_width, w - rules::INCIDENT_margin);
        const float padX = rules::PANEL_padX, padY = rules::PANEL_padY, textWidth = width - 2 * padX;
        // The title's and the sentence's type and the buttons' height are the Mac's, as the guide's are.
        constexpr float titleSize = 16, size = 13, buttonH = 34;
        const float lineHeight = std::round(size * 1.5f), statusSize = rules::INCIDENT_STATUS_fontSize;
        // Enter makes the call here: the Web's key opens its スマホ, where the number is dialled.
        const auto lines =
            Canvas::breakLines(text::fill(text::incident_text, {{"key", "Enter"}}), textWidth, size);
        const bool chased = game.police.hitAndRun.has_value();
        string status =
            responderLine(scene.ambulance, text::incident_ambulance, "119", rules::RESPONDER_SPEED_ambulance);
        if (!scene.ambulance.called)
            status += text::fill(text::incident_left, {{"s", num(scene.secondsLeft(game.seconds))}});
        // Not while the patrol car is after the driver: it neither comes to the scene nor has arrived there.
        if (!chased && !scene.fled)
            status += "　" + responderLine(scene.police, text::incident_police, "110",
                                           rules::RESPONDER_SPEED_police);
        const bool calls = !scene.ambulance.called || !scene.police.called;
        const float height = 2 * padY + titleSize * 1.5f + lineHeight * float(lines.size()) +
                             rules::INCIDENT_STATUS_above + statusSize * 1.5f +
                             (calls ? rules::INCIDENT_CALLS_above + buttonH : 0);
        const Rect r{w * .5f - width / 2, std::max(top, rules::INCIDENT_top), width, height};
        paint.rect(r, rules::INCIDENT_ground, rules::INCIDENT_groundAlpha, rules::PANEL_radius);
        paint.border(r, rules::INCIDENT_edge, 1, rules::INCIDENT_border, rules::PANEL_radius);
        const float x = r.x + padX;
        float y = r.y + padY + titleSize;
        paint.text(text::incident_title, x, y, titleSize, rules::INCIDENT_TITLE, Font::Strong, Start,
                   textWidth);
        y += titleSize * .5f;
        for (const auto& line : lines) {
            y += lineHeight;
            paint.text(line, x, y - lineHeight * .3f, size, white, Font::Normal, Start, textWidth);
        }
        y += rules::INCIDENT_STATUS_above + statusSize * 1.5f;
        paint.text(status, x, y - statusSize * .5f, statusSize, white, Font::Strong, Start, textWidth);
        if (!calls)
            return r.y + r.h;
        y += rules::INCIDENT_CALLS_above;
        const float half = (textWidth - rules::INCIDENT_CALLS_gap) / 2;
        const auto call = [&](float at, const char* label, bool called, bool next, Action action) {
            const Rect b{at, y, half, buttonH};
            if (called)
                idle(b, label);
            else
                button(b, label, action, next ? "ENTER" : "", next);
        };
        call(x, text::incident_call119, scene.ambulance.called, true, Action::Emergency);
        call(x + half + rules::INCIDENT_CALLS_gap, text::incident_call110, scene.police.called,
             scene.ambulance.called, Action::Police);
        return r.y + r.h;
    }
    // The pull-over guide (#stop-guide, pursuitScene.ts showGuide): its title, then each step, ✓ in green
    // when done, else ○ and the key that does it. `top`: below the pursuit chip, and no higher than the
    // Web's.
    void stopGuide(float top) {
        namespace rules = pursuit::rules;
        namespace text = pursuit::text;
        const float size = rules::GUIDE_PANEL_fontSize;
        const float width = std::min(rules::GUIDE_PANEL_width, w - rules::GUIDE_PANEL_margin);
        const float padX = rules::PANEL_padX, padY = rules::PANEL_padY;
        // The line height is the Mac's: the Web's is the browser's `normal` for its font, which no rule
        // names.
        const float lineHeight = std::round(size * 1.5f);
        const float textWidth = width - 2 * padX;
        struct Row {
            string text;
            bool done;
        };
        vector<Row> rows;
        for (const auto& step : game.police.guide) {
            const auto action = guideAction(step.key);
            const string how =
                action ? text::fill(text::stop_guide_key, {{"key", string(keyCap(*action, game.prefs.ccd))}})
                       : "";
            const string mark = step.done ? rules::GUIDE_MARK_done : rules::GUIDE_MARK_open;
            const string line = mark + " " + string(text::of(step.key)) + how;
            for (auto& part : Canvas::breakLines(line, textWidth, size))
                rows.push_back({std::move(part), step.done});
        }
        const float height = 2 * padY + lineHeight * float(rows.size() + 1) + rules::GUIDE_HEADER_below;
        const Rect r{w * .5f - width / 2, std::max(top, rules::GUIDE_PANEL_top), width, height};
        plate(r, rules::PANEL_radius, .87f);
        float y = r.y + padY + size;
        paint.text(text::stop_guide_title, r.x + padX, y, size, white, Font::Strong, Start, textWidth);
        y += lineHeight + rules::GUIDE_HEADER_below;
        for (const auto& row : rows) {
            paint.text(row.text, r.x + padX, y, size, row.done ? rules::GUIDE_DONE : white, Font::Normal,
                       Start, textWidth);
            y += lineHeight;
        }
    }
    // The talk at the window (#stop-dialogue, pursuitScene.ts showDialogue): who speaks, the line wrapped,
    // the moment's picture on the offence step (.stop-shot) and the answers as buttons, the first taking
    // Enter; the border by the officer's tone.
    void stopDialogue() {
        namespace rules = pursuit::rules;
        const auto* step = game.police.dialogue();
        if (!step)
            return;
        const auto& s = *game.police.stop;
        const float width = std::min(rules::DIALOGUE_PANEL_width, w - rules::DIALOGUE_PANEL_margin);
        // Its box is a .panel, as the guide's (padding and corner). The line's type and the buttons' height
        // are the Mac's: the Web's come from the body's type and its buttons in general, which no rule of the
        // pursuit names.
        const float padX = rules::PANEL_padX, padY = rules::PANEL_padY;
        constexpr float lineSize = 16, buttonH = 38;
        const float speakerSize = rules::DIALOGUE_SPEAKER_fontSize;
        const float lineHeight = std::round(lineSize * rules::DIALOGUE_LINE_height);
        const float textWidth = width - 2 * padX;
        const auto lines = Canvas::breakLines(s.line, textWidth, lineSize);
        const auto shotId = game.police.offenceShot(game);
        const auto* shotRecord = shotId ? game.ticket(*shotId) : nullptr;
        auto* picture = shotRecord ? shotPicture(*shotRecord) : nullptr;
        // .stop-shot's width (no wider than the line, its max-width) at the picture's own shape.
        const float shotW = std::min(rules::DIALOGUE_SHOT_width, textWidth);
        const float shotH = picture ? shotW * float(CGImageGetHeight(picture)) /
                                          float(std::max<size_t>(1, CGImageGetWidth(picture)))
                                    : 0;
        const float shotSpace = picture ? shotH + rules::DIALOGUE_SHOT_below : 0;
        const float height = padY + speakerSize + rules::DIALOGUE_LINE_above +
                             lineHeight * float(lines.size()) + rules::DIALOGUE_LINE_below + shotSpace +
                             buttonH + padY;
        const Rect r{w * .5f - width / 2, h - rules::DIALOGUE_PANEL_bottom - height, width, height};
        const bool polite = pursuit::politeAtWindow(s.verdict, s.windowOpened, s.fled);
        const auto tone = pursuit::toneOf(s.fled, polite);
        plate(r, rules::PANEL_radius, .9f);
        if (tone != pursuit::Tone::plain)
            paint.border(r,
                         tone == pursuit::Tone::kind ? rules::DIALOGUE_TONE_kind : rules::DIALOGUE_TONE_stern,
                         1, 1, rules::PANEL_radius);
        float y = r.y + padY + speakerSize;
        paint.text(s.speaker, r.x + padX, y, speakerSize, accent, Font::Strong, Start, textWidth);
        y += rules::DIALOGUE_LINE_above;
        for (const auto& line : lines) {
            y += lineHeight;
            paint.text(line, r.x + padX, y - lineHeight * .3f, lineSize, white, Font::Normal, Start,
                       textWidth);
        }
        y += rules::DIALOGUE_LINE_below;
        if (picture) {
            const Rect shot{r.x + padX, y, shotW, shotH};
            paint.save();
            paint.clip(shot, rules::DIALOGUE_SHOT_radius);
            paint.picture(picture, shot, 1);
            paint.restore();
            y += shotSpace;
        }
        float x = r.x + padX;
        for (size_t i = 0; i < step->choices.size(); ++i) {
            const string label =
                string(Police::label(step->choices[i])) + (i == 0 ? rules::PRIMARY_CHOICE_SUFFIX : "");
            const float bw = std::min(textWidth, 40.f + float(label.size()) * 5.2f);
            button({x, y, bw, buttonH}, label, Action::Choose, "", i == 0, int(i));
            x += bw + rules::DIALOGUE_CHOICES_gap;
        }
    }

    // The band of `ahead` (style.css #nav .nav-notice, its kind's ground and ink) `width` wide, centred on
    // `centre`, from `top`; returns its bottom. Why not the Web's 12 px letters: the band reads with the
    // board's guidance line (15), and its line, corners and padding are scaled with the letters.
    float noticeBand(const Notice& ahead, float centre, float width, float top) {
        namespace band = orbis::rules::notice;
        constexpr float size = 15, scale = size / band::BAND_FONT, height = band::BAND_LINE * scale;
        const Rect r{centre - width / 2, top, width, height};
        paint.rect(r, band::BAND_GROUND, 1, band::BAND_RADIUS * scale);
        const float padding = band::BAND_PADDING * scale;
        paint.text(ahead.text, r.x + padding, r.y + height / 2 + size * .36f, size, band::BAND_INK,
                   Font::Strong, Start, width - padding * 2);
        return r.y + r.h;
    }
    // The story (#pursuit-story, pursuitScene.ts showStory and drawStory): over the whole road, the panel's
    // picture as large as leaves room for its caption and the bar, the caption under it, then n / N, 次へ
    // (Enter) and スキップ (Esc). Instead of the HUD under it, as the Web's covers the HUD, whose buttons
    // would still take clicks here. Logged story_panel once a panel with the time its first drawing took.
    void storyPanel() {
        namespace rules = pursuit::rules;
        const auto& told = *game.police.story;
        const auto* shown = told.player.panel();
        if (!shown)
            return;
        const auto began = std::chrono::steady_clock::now();
        paint.rect({0, 0, w, h}, rules::STORY_ground, rules::STORY_groundAlpha);
        const float pad = rules::STORY_padding, gap = rules::STORY_gap;
        const float size = rules::STORY_CAPTION_fontSize;
        const float lineHeight = size * rules::STORY_CAPTION_lineHeight;
        const float captionW = std::min(rules::STORY_CAPTION_width, w - 2 * pad);
        const auto lines = Canvas::breakLines(game.police.storyCaption(), captionW, size);
        // The bar's buttons are the Mac's own size (the Web's are the page's buttons in general).
        constexpr float barH = 38;
        const float captionH = lineHeight * float(lines.size());
        const float row = h - 2 * pad - 2 * gap - captionH - barH;
        const float canvasW =
            std::max(0.f, std::min({w - 2 * pad, (h - rules::STORY_CANVAS_below) * 16 / 9, row * 16 / 9}));
        const float canvasH = canvasW * 9 / 16;
        const Rect canvas{(w - canvasW) / 2, pad + (row - canvasH) / 2, canvasW, canvasH};
        // The picture on a canvas of ART_W × ART_H pixels, as the Web's <canvas> (drawn at its own size and
        // scaled by CSS), kept until what it shows changes (story::framesOf); the push-in scales the kept
        // one. Why not drawn into the HUD each time: its gradients over a full-screen panel cost tens of ms a
        // drawing at 1080p (story_panel's durationUs), and the HUD is drawn 30 times a second; the Web draws
        // its canvas each frame.
        if (!ui.storyPicture)
            ui.storyPicture = std::make_shared<StoryPicture>();
        auto& kept = *ui.storyPicture;
        const float progress = told.player.progress();
        const int frames = story::framesOf(shown->art);
        const int step = std::min(int(progress * float(frames)), frames - 1);
        const string pictureKey =
            told.span.spanId + ":" + std::to_string(told.player.index) + ":" + std::to_string(step);
        const bool stale = kept.key != pictureKey || !kept.image;
        if (stale) {
            Canvas art(int(story::artW), int(story::artH), 1, nullptr, 0);
            // The middle of its step, clear of the rounding at the step's edge.
            story::drawPanel(art, shown->art, (float(step) + .5f) / float(frames), told.words);
            kept.image = std::shared_ptr<CGImage>(art.snapshot(), CGImageRelease);
            kept.key = pictureKey;
        }
        paint.save();
        paint.clip(canvas, rules::STORY_CANVAS_radius);
        const float pushed = story::pushIn(progress);
        const float pushedW = canvasW * pushed, pushedH = canvasH * pushed;
        paint.picture(kept.image.get(),
                      {canvas.midX() - pushedW / 2, canvas.midY() - pushedH / 2, pushedW, pushedH}, 1);
        paint.restore();
        // Each line centred, its baseline where a line box of lineHeight puts it.
        float y = pad + row + gap;
        for (const auto& line : lines) {
            paint.text(line, w / 2, y + lineHeight / 2 + size * .35f, size, white, Font::Normal, Middle,
                       captionW);
            y += lineHeight;
        }
        y = pad + row + gap + captionH + gap;
        const string counter =
            std::to_string(told.player.index + 1) + " / " + std::to_string(told.player.panels.size());
        const string next = pursuit::text::story_next, skip = pursuit::text::story_skip;
        const float counterW = Canvas::textWidth(counter, 12, Font::Normal);
        const float nextW = Canvas::textWidth(next, 15, Font::Strong) + 36;
        const float skipW = Canvas::textWidth(skip, 15, Font::Strong) + 36;
        const float barGap = rules::STORY_BAR_gap;
        float x = (w - (counterW + nextW + skipW + 2 * barGap)) / 2;
        paint.text(counter, x, y + barH / 2 + 4, 12, dim);
        x += counterW + barGap;
        button({x, y, nextW, barH}, next, Action::Accept, "", true);
        x += nextW + barGap;
        button({x, y, skipW, barH}, skip, Action::Back);
        const string key = told.span.spanId + ":" + std::to_string(told.player.index);
        if (ui.storyLogged == key)
            return;
        ui.storyLogged = key;
        const TraceResume scope(told.span);
        log("story_panel", {{"storyKind", Police::name(told.kind)},
                            {"art", pursuit::artName(shown->art)},
                            {"index", told.player.index},
                            {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                               std::chrono::steady_clock::now() - began)
                                               .count()}});
    }
    // 逮捕 (main.ts showArrest over #suspended, the ひき逃げ's): the title, how it came to it, the duty, the
    // penalty, the points and the advice, and its one button. Why 今日の運転を終える and not the Web's
    // 最初からやり直す (law.reset, the points and the log cleared, the car put down again): the Mac keeps the
    // points to the next day and its 違反の記録 on disk, so the arrest ends the day as the others do and
    // 1 日の終わり decides the 取消 (knowledge/mac-police.md).
    void arrestScreen() {
        namespace text = pursuit::text;
        constexpr float boxW = 760, size = 15, line = 24, gapBelow = 10;
        const float width = boxW - 68;
        const string points = pursuit::text::fill(text::arrest_hitAndRunPoints,
                                                  {{"points", std::to_string(game.record.points)}});
        const vector<string> items{text::arrest_hitAndRunDuty, text::arrest_hitAndRunPenalty, points,
                                   text::arrest_hitAndRunAdvice};
        const auto tagline = Canvas::breakLines(
            game.arrestLater ? text::arrest_taglineLater : text::arrest_taglineCaught, width, size);
        vector<vector<string>> rows;
        float listH = 0;
        for (const auto& item : items) {
            rows.push_back(Canvas::breakLines("・" + item, width, size));
            listH += float(rows.back().size()) * line + gapBelow;
        }
        const float height = 118 + float(tagline.size()) * line + 18 + listH + 100;
        const auto b = box(boxW, height);
        panel(b, text::arrest_titleHitAndRun, "", false);
        const float x = b.x + 34;
        float y = b.y + 118;
        for (const auto& part : tagline) {
            paint.text(part, x, y, size, yellow, Font::Strong, Start, width);
            y += line;
        }
        y += 18;
        for (const auto& row : rows) {
            for (const auto& part : row) {
                paint.text(part, x, y, size, white, Font::Normal, Start, width);
                y += line;
            }
            y += gapBelow;
        }
        button({x, b.y + b.h - 86, width, 57}, endDayLabel, Action::NextDay, "", true);
    }
    void driving() {
        const bool pilot = game.automatic;
        const bool seat = game.camera == 1 && !game.walking;
        const float left = 28;
        const float bottom = h - 28;
        if (game.prefs.map) {
            const float size = seat ? 168 : 211;
            Rect r = {left, bottom - size, size, size};
            map(r, false);
            region(r, Action::Nav);
        }
        if (!game.walking)
            gauge();
        plate({left, 26, 299, 74});
        paint.circle(left + 20, 49, 4, game.environment.loading ? yellow : accent);
        paint.text(game.address, left + 34, 55, 18, white, Font::Strong, Start, 251);
        string lower = game.street.empty() ? "一般道" : game.street;
        if (game.showElevation)
            lower += "  ・  標高 " + num(int(std::round(game.driver.car.height))) + " m";
        paint.text(lower, left + 18, 83, 13, dim, Font::Normal, Start, 268);
        region({left, 26, 299, 74}, Action::Warp);
        plate({w - 245, 26, 217, 46});
        weatherIcon(w - 219, 48);
        paint.text(weather[game.prefs.weather], w - 198, 54, 14, white, Font::Strong);
        paint.text(timeLabel(game.moment().hour), w - 138, 56, 24, white, Font::Number, Middle, 56);
        paint.line({w - 94, 38}, {w - 94, 60}, dim, .8f, .44f);
        paint.rect({w - 69, 42, 4, 14}, white, 1, 1);
        paint.rect({w - 60, 42, 4, 14}, white, 1, 1);
        region({w - 245, 26, 72, 46}, Action::Weather);
        region({w - 173, 26, 78, 46}, Action::Time);
        region({w - 95, 26, 67, 46}, Action::Pause);
        plate({w - 245, 82, 217, 36}, 10, .75f);
        paint.text(num(game.record.score) + " pt", w - 229, 106, 14, yellow, Font::Mono);
        paint.text("違反 " + num(game.record.points) + " 点", w - 43, 106, 13,
                   game.record.points ? red : white, Font::Strong, End);
        region({w - 245, 82, 217, 36}, Action::Stats);
        const float navW = std::min(436.f, w - 620);
        const auto center = w * .5f + 15;
        if (game.mission) {
            const auto& m = *game.mission;
            const Rect r = {center - navW / 2, 26, navW, 85};
            plate(r);
            routeIcon({r.x + 39, 70}, game.nav.turn, accent, 24);
            paint.text(m.destination.name, r.x + 79, 56, 17, white, Font::Strong, Start, navW - 98);
            const auto guidance = metres(game.nav.distance) + "  " + game.nav.text;
            paint.text(guidance, r.x + 79, 89, 15, accent, Font::Strong, Start, navW - 191);
            const auto distance =
                m.seconds ? duration(game.leftTime()) : "残り " + metres(game.nav.remaining);
            paint.text(distance, r.x + r.w - 17, 89, 14, m.seconds ? yellow : dim, Font::Strong, End, 90);
            region(r, Action::Nav);
        }
        // How far down the top middle is taken: the cards below stand under one another.
        float below = 0;
        float noticeY = game.mission ? 125 : game.address.empty() ? 28 : 115;
        // 安全運転支援's band (navGuide.ts .nav-notice): the notice that matters most, under the board, or
        // where the board stands when nothing is guided (the Web's panel shows it then too). The line goes
        // below it.
        if (const auto* ahead = shownNotice(game.notices.list)) {
            const float bottom = noticeBand(*ahead, center, navW, game.mission ? 26 + 85 + 8 : 26);
            noticeY = std::max(noticeY, bottom + 8);
        }
        if (game.noticeTime > 0) {
            const float width = std::min(w - 430.f, clamp(64.f + game.notice.size() * 6.f, 244.f, 650.f));
            // A line a little too long is still set narrower to fit, as before; one that would lose more
            // than a fifth of its width (ミラーの飾り's hint, 85 characters) takes more lines.
            constexpr float size = 16, lineHeight = 23, squeeze = 1.25f;
            const float inside = width - 28;
            const bool isLong = Canvas::textWidth(game.notice, size, Font::Strong) > inside * squeeze;
            const auto lines = isLong ? Canvas::breakLines(game.notice, inside, size, Font::Strong)
                                      : vector<string>{game.notice};
            const float more = float(lines.size() - 1) * lineHeight;
            plate({w * .5f - width / 2, noticeY, width, 43 + more}, 11, .9f);
            for (size_t i = 0; i < lines.size(); ++i)
                paint.text(lines[i], w * .5f, noticeY + 28 + float(i) * lineHeight, size,
                           game.warn ? yellow : white, Font::Strong, Middle, inside);
            noticeY += more;
        }
        // The pursuit chip (#pursuit-chip): its border flashing red and blue, under the notice. Why not at
        // the Web's 140 px: the Mac's notice stands there, and a call over it would hide the chip.
        // For the ひき逃げ's patrol car too (the Web says it in a toast alone).
        if (game.police.chase || game.police.hitAndRun) {
            namespace rules = pursuit::rules;
            const string chip = pursuit::text::hud_pursuit;
            const float width = std::min(w - 430.f, 64.f + float(chip.size()) * 6.f);
            const Rect r{w * .5f - width / 2, noticeY + 51, width, 40};
            const bool blue = std::fmod(game.seconds, rules::CHIP_FLASH_S) >= rules::CHIP_FLASH_S / 2;
            plate(r, 11, .9f);
            paint.border(r, blue ? rules::CHIP_BLUE : rules::CHIP_RED, 1, 2, 11);
            paint.text(chip, r.midX(), r.y + 26, 15, white, Font::Strong, Middle, width - 28);
            below = r.y + r.h + 10;
        }
        if (accidentToDealWith())
            below = incidentCard(std::max(below, noticeY + 51)) + 10;
        if (!game.police.radioLines.empty())
            radioPanel(left);
        if (!game.police.guide.empty())
            stopGuide(std::max(below, noticeY + 51 + 40 + 10));
        stopDialogue();
        const float centerX = w * .5f;
        const float unit = std::min(121.f, (w - 550) / 4);
        const float row = bottom - 38;
        if (pilot || game.walking || !game.driver.engine || game.inTaxi() || !game.driver.belt) {
            const string text = game.inTaxi()         ? "乗車中　" + num(game.fare()) + " 円"
                                : game.walking        ? "徒歩"
                                : pilot               ? "自動運転"
                                : !game.driver.engine ? "エンジン停止"
                                                      : "ベルト未着用";
            // Yellow asks for the belt alone: on foot or with the engine off it is no fault.
            const bool atWheel = !pilot && !game.walking && game.driver.engine && !game.inTaxi();
            const unsigned colour = atWheel ? yellow : accent;
            plate({centerX - 91, row - 49, 182, 37}, 18);
            paint.circle(centerX - 68, row - 31, 4.5f, colour);
            paint.text(text, centerX + 6, row - 25, 15, colour, Font::Strong, Middle, 133);
        }
        // The toolbar has these four among its buttons, so it takes their place rather than doubling them.
        const bool bottomButtons = !game.prefs.toolbar && (!seat || game.walking);
        if (bottomButtons) {
            // Their keys from the key table, as the toolbar's keycaps.
            const auto cap = [&](Action action) { return string(keyCap(action, game.prefs.ccd)); };
            const auto ride = game.walking ? Action::Door : Action::Pilot;
            button({centerX - 2 * unit, row, unit - 6, 38}, "ナビ", Action::Nav, cap(Action::Nav));
            button({centerX - unit, row, unit - 6, 38}, game.walking ? "乗車" : "自動", ride, cap(ride),
                   pilot);
            button({centerX, row, unit - 6, 38}, "視点", Action::Camera, cap(Action::Camera));
            button({centerX + unit, row, unit - 6, 38}, "操作", Action::Help, cap(Action::Help));
        }
        // The licence's standing from the 行政処分 table (SanctionRules.hpp), the days left while suspended.
        const string line =
            licenceLine(game.record.points, game.record.prior, game.record.suspendedDays, true);
        if (!line.empty()) {
            plate({w - 245, 129, 217, 39}, 11);
            paint.text(line, w - 136, 155, 14, red, Font::Strong, Middle, 197);
        }
        if (game.environment.loading)
            loaded({left + 12, 96, 275, 2.5f});
        sources();
        if (toolbarVisible(game))
            toolbar();
    }
    // index.html #attribution: GSI asks for its credit while its tiles are shown, and OpenStreetMap's goes
    // with the map, so it stays in view under the bottom buttons while the surveyed town (GSI's vector
    // tiles) or a photo is drawn. Why with the HUD and not over a picture with it hidden (`): that key is
    // the Mac's own for clean pictures, and the view tables' captures without the HUD stay as they were.
    void sources() {
        const bool shown = game.city->survey.online() || game.environment.groundPhoto;
        if (!shown)
            return;
        constexpr float size = 11, padding = 8;
        // Between the small map (to x 239) and the speedometer (from w − 240).
        const float width = std::min(
            w - 520.f, Canvas::textWidth(rules::ground::hudCredit, size, Font::Normal) + padding * 2);
        const Rect r = {w * .5f - width / 2, h - 21, width, 17};
        paint.rect(r, 0x0c1422, .55f, 6);
        paint.text(rules::ground::hudCredit, w * .5f, r.y + 12.5f, size, dim, Font::Normal, Middle,
                   width - padding * 2);
    }
    // The toolbar (toolbar.ts): a button per action with its key on a keycap, as #hud-toolbar draws it.
    // Why not Painter::button: its margins leave a 120-wide button three characters of label.
    // The buttons are drawn into a picture of their own, kept until a button lights, the pointer moves
    // onto another one or the size changes, and the HUD copies that picture in. Why not draw them on
    // every HUD redraw: 29 buttons' labels and keycaps took the HUD's 30 redraws a second from about
    // 2.4 ms to 4.1 ms each at 1920 × 1080 (knowledge/metal-desktop.md).
    void toolbar() {
        const auto layout = toolbarLayout(w, h, game.walking);
        const ToolCell* tip = nullptr;
        string key = std::to_string(w) + "x" + std::to_string(h) + "@" + std::to_string(ratio) +
                     (game.prefs.ccd ? "c" : "w") + (game.walking ? "f" : "d");
        string settled = key;
        Rect area = layout.cells.front().bounds;
        for (const auto& cell : layout.cells) {
            const bool hot = region(cell.bounds, cell.tool.action);
            // Both, as toolButton colours a lit button under the pointer apart from an unlit one. Why not
            // one letter for the pointer and the light together: a switch pressed with the pointer still
            // on it kept its old picture until the pointer left.
            key += hot ? 'h' : '.';
            const char lit = toolbarActive(game, cell.tool.action) ? 'l' : '.';
            key += lit;
            settled += lit;
            if (hot)
                tip = &cell;
            const auto& r = cell.bounds;
            const float right = std::max(area.x + area.w, r.x + r.w),
                        bottom = std::max(area.y + area.h, r.y + r.h);
            area.x = std::min(area.x, r.x);
            area.y = std::min(area.y, r.y);
            area.w = right - area.x;
            area.h = bottom - area.y;
        }
        // On whole pixels, so the picture is copied 1:1 rather than resampled.
        const float left = std::floor((area.x - 1) * ratio) / ratio,
                    top = std::floor((area.y - 1) * ratio) / ratio;
        const int pixelsW = int(std::ceil((area.x + area.w + 1 - left) * ratio)),
                  pixelsH = int(std::ceil((area.y + area.h + 1 - top) * ratio));
        const Rect shown = {left, top, float(pixelsW) / ratio, float(pixelsH) / ratio};
        const bool stale = !ui.toolbarPicture || ui.toolbarPicture->key != key;
        if (stale) {
            const auto began = std::chrono::steady_clock::now();
            Canvas picture(pixelsW, pixelsH, ratio, nullptr, 0);
            picture.translate(-left, -top);
            for (const auto& cell : layout.cells)
                toolButton(picture, cell, &cell == tip);
            const bool settledChanged = !ui.toolbarPicture || ui.toolbarPicture->settled != settled;
            ui.toolbarPicture = std::make_shared<ToolbarPicture>(
                ToolbarPicture{key, settled, std::shared_ptr<CGImage>(picture.snapshot(), CGImageRelease)});
            ++ui.toolbarRedraws;
            // Only when a button lights, the size, the keys or walking change. Why not on every redraw
            // here: the pointer crossing the buttons redraws on nearly each of the HUD's 30 redraws a
            // second, and a line per redraw would bury the log; a hover redraw costs the same as these.
            if (settledChanged)
                log("toolbar_drawn", {{"buttons", layout.cells.size()},
                                      {"wide", layout.wide},
                                      {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                         std::chrono::steady_clock::now() - began)
                                                         .count()}});
        }
        paint.image(ui.toolbarPicture->image.get(), {0, 0, float(pixelsW), float(pixelsH)}, shown);
        if (!tip)
            return;
        // The button's title (the Web's tooltip) on a plate to its left, as the pointer rests on it.
        const auto text = toolTip(tip->tool, game.prefs.ccd);
        const float width = std::min(Canvas::textWidth(text, 13, Font::Strong) + 24, area.x - 40);
        const auto& r = tip->bounds;
        const float plateX = area.x - 10 - width;
        plate({plateX, r.y, width, r.h}, 8, .94f);
        paint.text(text, plateX + 12, r.midY() + 13 * .36f, 13, white, Font::Strong, Start, width - 24);
    }
    void toolButton(Canvas& canvas, const ToolCell& cell, bool hot) const {
        namespace style = tokyo::toolbar;
        const auto& r = cell.bounds;
        const auto action = cell.tool.action;
        const bool lit = toolbarActive(game, action);
        const auto fg = lit ? ink : hot ? accent : white;
        const auto bg = lit ? accent : hot ? 0x265260 : ink;
        canvas.rect(r, bg, lit ? 1 : .87f, 7);
        canvas.border(r, hot ? accent : white, hot ? .68f : .18f, 1, 7);
        const auto key = string(keyCap(action, game.prefs.ccd));
        float labelRight = r.x + r.w - style::padding;
        if (!key.empty()) {
            // The kbd's box as CSS lays it (content-box): min-width or the key, then padding and border;
            // its height from the text's line (CSS normal, about 1.2 em).
            const float content = std::max(style::keySize * style::keyMinEm,
                                           Canvas::textWidth(key, style::keySize, Font::Mono));
            const float capW = content + 2 * (style::keyPadX + style::keyBorder);
            const float capH = style::keySize * 1.2f + 2 * style::keyPadY + style::keyBorder + style::keyEdge;
            const Rect cap = {labelRight - capW, r.midY() - capH / 2, capW, capH};
            canvas.border(cap, fg, style::keyBorderAlpha, style::keyBorder, style::keyRadius);
            canvas.rect({cap.x, cap.y + cap.h - style::keyEdge, cap.w, style::keyEdge}, fg,
                        style::keyBorderAlpha, 1);
            canvas.text(key, cap.midX(), cap.midY() + style::keySize * .35f, style::keySize, fg, Font::Mono,
                        Middle, 0, style::keyOpacity);
            labelRight = cap.x - style::labelGap;
        }
        canvas.text(cell.tool.label, r.x + style::padding, r.midY() + style::textSize * .36f, style::textSize,
                    fg, Font::Strong, Start, labelRight - r.x - style::padding);
    }
    void panel(Rect box, const string& title, const string& subtitle = "", bool back = true) {
        paint.rect({0, 0, w, h}, 0x020a13, .52f);
        plate(box, 22, .975f);
        paint.rect({box.x + 32, box.y + 30, 4, 25}, accent, 1, 2);
        paint.text(title, box.x + 50, box.y + 53, 25, white, Font::Strong);
        if (back)
            button({box.x + box.w - 115, box.y + 22, 89, 39}, "戻る", Action::Back, "ESC");
        if (!subtitle.empty())
            paint.text(subtitle, box.x + 33, box.y + 92, 14, dim, Font::Normal, Start, box.w - 66);
    }
    Rect box(float width, float height) const { return {(w - width) / 2, (h - height) / 2, width, height}; }
    void navigation() {
        const bool warp = game.screen == Screen::Locations;
        Rect b = box(std::min(1140.f, w - 70), 731);
        const float x = b.x + 31, y = b.y;
        const float width = std::min(472.f, b.w * .5f);
        panel(b, warp ? "出発地を選ぶ" : "目的地を検索");
        const Rect input = {x, y + 84, width - 116, 48};
        paint.rect(input, muted, 1, 10);
        paint.border(input, accent, .7f, 1, 10);
        ui.field = {input.x + 12, input.y + 8, input.w - 24, input.h - 16};
        if (!editing)
            paint.text(game.query.empty() ? "駅名・スポット名を入力" : game.query, input.x + 15, input.y + 30,
                       15, game.query.empty() ? dim : white, Font::Normal, Start, input.w - 30);
        button({x + width - 106, y + 84, 106, 48}, "駅のみ", Action::Stations, "", game.stations);
        paint.text(num(game.rows()) + " 件　  現在地から近い順", x, y + 163, 13, dim, Font::Strong);
        // The one tap onto the nearest spot's deck (main.ts #warp-expressway), in 移動 only.
        if (warp && !game.catalog.expressway.empty())
            button({x + width - 236, y + 140, 236, 32}, atlas::text::warp_toExpressway, Action::Expressway);
        const auto first = game.selectionStart();
        for (int row = first; row < first + 7 && row < game.rows(); ++row) {
            const auto place = game.item(row);
            const Rect r = {x, y + 179 + (row - first) * 61.f, width, 55};
            const bool hover = region(r, Action::Click, row);
            const bool active = row == game.selected;
            paint.rect(r, active ? 0x19474f : hover ? 0x19354f : muted, 1, 9);
            if (active)
                paint.border(r, accent, .65f, 1, 9);
            paint.text(place.name, r.x + 16, r.y + 34, 16, active ? accent : white, Font::Strong, Start,
                       width - 117);
            // An expressway spot says what it is (都市高速の入口 / 出口 / 路線), as the Web's list's kind.
            const bool isSpot = place.spot >= 0;
            if (isSpot)
                paint.text(Catalog::spotKind(game.catalog.expressway[size_t(place.spot)].role),
                           r.x + width - 15, r.y + 22, 11, dim, Font::Strong, End);
            paint.text(metres(distance(game.position(), place.p)), r.x + width - 15, r.y + (isSpot ? 43 : 34),
                       isSpot ? 13 : 15, dim, Font::Number, End);
        }
        if (!game.rows())
            paint.text("該当する場所がありません", x + 8, y + 226, 16, dim);
        const float rx = x + width + 23, rw = b.x + b.w - rx - 30;
        const Rect area = {rx, y + 84, rw, 514};
        map(area, true);
        paint.text(warp ? "地図をクリックして出発地点を指定" : "地図をクリックして任意の地点へ案内", rx,
                   y + 625, 13, dim);
        if (warp)
            button({rx + rw - 170, y + 604, 170, 32}, atlas::text::startMap_open, Action::StartMap);
        paint.text("↑  ↓  選択    /    ENTER  決定", x, y + 625, 13, dim, Font::Strong);
        if (!warp && game.mission)
            button({x, y + 648, width * .5f - 6, 51}, "案内を終了", Action::CancelRoute);
        else
            button({x, y + 648, width * .5f - 6, 51}, "戻る", Action::Back);
        if (game.rows())
            button({x + width * .5f + 6, y + 648, width * .5f - 6, 51}, warp ? "ここから出発" : "案内を開始",
                   Action::Accept, "", true);
        if (!warp)
            button({rx, y + 648, rw, 51}, "ミッションを開始", Action::Mission, "N");
    }
    void pause() {
        const auto r = box(482, 616);
        panel(r, "一時停止");
        const auto x = r.x + 32, y = r.y + 87;
        button({x, y, 418, 54}, "運転に戻る", Action::Resume, "P", true);
        button({x, y + 66, 202, 48}, "目的地", Action::Nav, "M");
        button({x + 216, y + 66, 202, 48}, "出発地", Action::Warp, "X");
        button({x, y + 126, 202, 48}, "設定", Action::Settings);
        button({x + 216, y + 126, 202, 48}, "操作方法", Action::Help, "1");
        button({x, y + 186, 202, 48}, "走行記録", Action::Stats);
        button({x + 216, y + 186, 202, 48}, "リプレイ", Action::Replay, "5");
        button({x, y + 246, 202, 48}, "帰宅", Action::Home, "9");
        button({x + 216, y + 246, 202, 48}, "出典", Action::Credits, "I");
        // 広域地図 sits beside タイトルへ戻る rather than in a row of its own: the panel keeps its height.
        button({x, y + 306, 202, 48}, atlas::text::toolbar_wideMap, Action::WideMap, "⇧ O");
        button({x + 216, y + 306, 202, 48}, "タイトルへ戻る", Action::Title);
        button({x, y + 366, 418, 48}, "ゲームを終了", Action::Quit, "⌘ Q");
        paint.text(game.environment.hardware, x, y + 459, 14, dim, Font::Mono);
        paint.text("走行距離   " + metres(game.dayDistance), x, y + 489, 14, white, Font::Normal);
        paint.text(num(int(game.environment.fps)) + " FPS", x + 418, y + 489, 14, dim, Font::Mono, End);
    }
    void settings() {
        struct Cell {
            string name, value;
            Action action;
        };
        const auto& prefs = game.prefs;
        const vector<Cell> cells = {
            // 光のにじみ and フロントガラスの雨粒 are rows of the 画質 screen behind this cell, as on the
            // Web.
            {graphics::settingsLabel, graphicsSummary(prefs.graphics), Action::Graphics},
            {rules::optics::blurLabel, optics::blurMode(prefs.motionBlur).label, Action::Blur},
            {rules::optics::flareLabel, optics::flareMode(prefs.lensFlare).label, Action::Flare},
            {far::rule::modeLabel, far::mode(prefs.farLights).label, Action::FarLights},
            {"ボディカラー", "変更  ›", Action::Paint},
            {"時間帯", prefs.clock ? timeLabel(*prefs.clock) : times[prefs.moment], Action::Time},
            {"天気", weather[prefs.weather], Action::Weather},
            {"周辺データの通信", on(game.streaming()), Action::Online},
            {"車・歩行者", on(prefs.traffic), Action::Traffic},
            {"交通違反の判定", on(prefs.rules), Action::Rules},
            {"キー配置", prefs.ccd ? "矢印キー" : "WASD", Action::Layout},
            {"サウンド", on(!prefs.muted), Action::Sound},
            {"音量", num(prefs.volume * 10) + " %", Action::Volume},
            {"ナビ音声", on(prefs.speech), Action::Speech},
            {"ミニマップ", on(prefs.map), Action::MiniMap},
            {"ツールバー", on(prefs.toolbar), Action::Toolbar},
            {words::settings_charm, charmLabel(prefs.charm), Action::Charm},
            {words::settings_pad, "変更  ›", Action::Controller},
        };
        // Two cells a row; the box grows with the rows until it would touch the edges of the virtual
        // canvas (860 high), and from there the rows move closer. Why not a fixed pitch: the ninth row
        // left 1 above and below the box, and a tenth would push 完了 off the screen.
        constexpr float noteLine = 18, noteSize = 12;
        const auto charmNote = Canvas::breakLines(words::settings_charmNote, 723 - 64, noteSize);
        const float below = 145 + float(charmNote.size()) * noteLine;
        constexpr float above = 110, tallest = 860 - 2 * 24;
        const float rows = float((cells.size() + 1) / 2);
        const float pitch = std::min(67.f, (tallest - above - below) / rows);
        const float cellsEnd = above + rows * pitch;
        auto r = box(723, cellsEnd + below);
        panel(r, "ドライブ設定", "設定と発見したスポットは、この Mac に保存されます。");
        for (size_t i = 0; i < cells.size(); ++i) {
            const auto& cell = cells[i];
            const Rect b = {r.x + 32 + float(i % 2) * 337, r.y + 122 + float(i / 2) * pitch, 321, pitch - 12};
            const bool hot = region(b, cell.action);
            paint.rect(b, hot ? 0x194250 : muted, 1, 10);
            paint.text(cell.name, b.x + 17, b.midY() + 6, 15, white, Font::Strong);
            paint.text(cell.value, b.x + b.w - 17, b.midY() + 6, 14, accent, Font::Strong, End, 136);
            if (cell.action != Action::Paint)
                continue;
            const auto color = prefs.color();
            paint.circle(b.x + 211, b.midY(), 11,
                         (int(color.x * 255) << 16) | (int(color.y * 255) << 8) | int(color.z * 255));
        }
        paint.text("通信中は、走行地点周辺の地形や建物、東京の気象・バス情報を取得します。", r.x + 32,
                   r.y + cellsEnd + 39, 13, dim);
        // What the law says of ミラーの飾り, as the Web's note under its row.
        for (size_t i = 0; i < charmNote.size(); ++i)
            paint.text(charmNote[i], r.x + 32, r.y + cellsEnd + 60 + float(i) * noteLine, noteSize, dim);
        button({r.x + 32, r.y + cellsEnd + below - 77, r.w - 64, 48}, "完了", Action::Back, "", true);
    }

    // 設定 › 画質 (graphicsPanel.ts buildGraphicsPanel): the preset, then a cell per row of
    // GraphicsRules.cmake in GRAPHICS_ITEMS' order, so a row wired to the renderer appears here alone.
    // A click steps a cell to its next option. Why not the Web's selects: the overlay has no pop-up
    // menus, and every other 設定 cell already steps on a click.
    void graphics() {
        struct Cell {
            string name, value;
            Action action;
            int parameter;
        };
        const auto& settings = game.prefs.graphics;
        vector<Cell> cells = {{graphics::presetLabel, presetName(settings), Action::GraphicsPreset, 0}};
        bool anyRestart = false;
        for (int i = 0; i < graphics::itemCount; ++i) {
            const auto& item = graphics::items[i];
            // Why ＊ rather than the Web's 「（再読み込みで反映）」 after the name: the cell is 321 wide, and
            // the Mac restarts the app rather than reloading a page.
            cells.push_back({string(item.label) + (item.restart ? "＊" : ""), optionName(settings, i),
                             Action::GraphicsItem, i});
            anyRestart = anyRestart || item.restart;
        }
        // The note's line is left out while no row waits for the next launch: there is nothing for it to
        // say, and 完了 moves up to the cells.
        const bool isRestartNeeded = needsRestart(game.graphicsLoaded, settings);
        const bool hasNote = isRestartNeeded || anyRestart;
        constexpr float above = 122, pitch = 67;
        const float note = hasNote ? 34 : 0;
        const float rows = float((cells.size() + 1) / 2);
        const float cellsEnd = above + rows * pitch;
        const auto r = box(723, cellsEnd + note + 94);
        panel(r, graphics::settingsLabel,
              fill(graphics::runningLabel, {{"backend", game.environment.hardware}}));
        for (size_t i = 0; i < cells.size(); ++i) {
            const auto& cell = cells[i];
            const Rect b = {r.x + 32 + float(i % 2) * 337, r.y + above + float(i / 2) * pitch, 321,
                            pitch - 12};
            const bool hot = region(b, cell.action, cell.parameter);
            paint.rect(b, hot ? 0x194250 : muted, 1, 10);
            paint.text(cell.name, b.x + 17, b.midY() + 6, 15, white, Font::Strong, Start, 160);
            paint.text(cell.value, b.x + b.w - 17, b.midY() + 6, 14, accent, Font::Strong, End, 136);
        }
        // Why no 再読み込み button as the Web's: a row that waits for the next launch waits for the app
        // to be started again, which the overlay cannot do for the player.
        if (isRestartNeeded)
            paint.text("アプリを再起動すると反映されます", r.x + 32, r.y + cellsEnd + 22, 13, yellow,
                       Font::Strong);
        else if (anyRestart)
            paint.text("＊ の項目は次回の起動で反映されます", r.x + 32, r.y + cellsEnd + 22, 13, dim);
        button({r.x + 32, r.y + cellsEnd + note + 14, r.w - 64, 48}, "完了", Action::Back, "", true);
    }

    // 設定 › コントローラー (padSettings.ts): the pad found and its ジャイロ操作. Why not the Web's feel,
    // rumble and button list: the Mac's pad has none of those settings yet.
    void controller() {
        const auto& set = game.prefs.gyro;
        const auto& pad = game.environment;
        const bool isFound = !pad.padName.empty() || !pad.padCategory.empty();
        const string found = isFound
                                 ? fill(words::pad_found, {{"name", pad.padName}, {"id", pad.padCategory}})
                                 : string(words::pad_none);
        constexpr float above = 122, pitch = 67, noteLine = 21, noteSize = 14;
        const auto r = box(723, above + 3 * pitch + 200);
        panel(r, words::settings_pad, found);
        const float x = r.x + 32, wide = r.w - 64, half = 321;
        const auto cell = [&](Rect b, const char* name, const string& value, Action action) {
            const bool hot = region(b, action);
            paint.rect(b, hot ? 0x194250 : muted, 1, 10);
            paint.text(name, b.x + 17, b.midY() + 6, 15, white, Font::Strong, Start, b.w - 120);
            paint.text(value, b.x + b.w - 17, b.midY() + 6, 14, accent, Font::Strong, End, 90);
        };
        float y = r.y + above;
        cell({x, y, wide, pitch - 12}, words::pad_gyro, on(set.enabled), Action::Gyro);
        y += pitch;
        // The Web's slider as two buttons: a cell that steps round its 21 values would take 18 presses
        // from 60° to 45°.
        const Rect range{x, y, half, pitch - 12};
        paint.rect(range, muted, 1, 10);
        paint.text(words::pad_gyroRange, range.x + 17, range.midY() + 6, 15, white, Font::Strong, Start, 140);
        button({range.x + 168, range.y + 10, 36, 35}, "−", Action::GyroRange, "", false, 1);
        paint.text(num(int(std::lround(set.rangeDeg))) + "°", range.x + 238, range.midY() + 6, 14, accent,
                   Font::Strong, Middle);
        button({range.x + 272, range.y + 10, 36, 35}, "＋", Action::GyroRange);
        cell({x + 337, y, half, pitch - 12}, words::pad_gyroInvert, on(set.invert), Action::GyroInvert);
        y += pitch;
        // Centred on a reading, so there is nothing to press without a pad that gives them.
        if (pad.padMotion)
            button({x, y, wide, pitch - 12}, words::pad_gyroCentre, Action::GyroCentre);
        else {
            paint.rect({x, y, wide, pitch - 12}, muted, .5f, 10);
            paint.text(words::pad_gyroCentre, x + wide / 2, y + (pitch - 12) / 2 + 6, 18, dim, Font::Strong,
                       Middle);
        }
        y += pitch + 16;
        for (const auto& line : Canvas::breakLines(words::pad_gyroNote, wide, noteSize)) {
            paint.text(line, x, y, noteSize, dim);
            y += noteLine;
        }
        const bool isShown = game.gyro.live(tilt::READOUT_FRESH_MS);
        const auto angle = std::lround(game.gyro.roll() / rad);
        const bool isWithout = isFound && !pad.padMotion;
        const string readout =
            isShown     ? fill(words::pad_gyroAngle, {{"deg", std::to_string(angle)}})
            : isWithout ? string("このコントローラーのジャイロは使えません（ボタンとスティックは使えます）。")
            : pad.padMotion ? string(words::pad_gyroWaiting)
                            : string{};
        if (!readout.empty())
            paint.text(readout, x, r.y + r.h - 98, 15, isShown ? accent : yellow, Font::Strong);
        button({x, r.y + r.h - 77, wide, 48}, "完了", Action::Back, "", true);
    }

    void help() {
        // Twelve rows a column since SHIFT + O joined: the box grows by one row (860 high fits it).
        constexpr int perColumn = 12;
        const auto r = box(898, 680 + 47);
        panel(r, "操作方法", "マウスをドラッグして視点を回転。スクロールで拡大・縮小できます。");
        using Row = std::pair<string, string>;
        const vector<Row> fields = {
            {game.prefs.ccd ? "↑ ↓ ← →" : "W A S D / 矢印", "アクセル・ブレーキ・操舵"},
            {"S / ↓ 長押し", "停車後に後退"},
            {"SPACE", "パーキングブレーキ"},
            {"E", "エンジン・会話"},
            {"B", "シートベルト"},
            {",   .", "左・右ウインカー"},
            {"G   H", "ハザード・ホーン"},
            {"L   K", "ライト・ハイビーム"},
            {"TAB", "ワイパー"},
            {"C   V   Z", "カメラ切替・後方確認"},
            {"Q   SHIFT", "乗降・徒歩で走る"},
            {"M   O", "目的地検索・ミニマップ"},
            {"SHIFT + O", atlas::text::help_wideMap},
            {"N   9", "ミッション・帰宅"},
            {game.prefs.ccd ? "A" : "J", "自動運転"},
            {"F   U", "スマホ・タクシー"},
            {"X   R", "出発地変更・道路に復帰"},
            {"T   Y", "時間帯・天気"},
            {"0   5", words::help_screenshot + string("・リプレイ")},
            {"8   2   6", "消音・地面の写真・標高"},
            {"P   ESC", "一時停止・戻る"},
            {"1   I", "操作方法・出典"},
            {"⌃ ⌘ F", "フルスクリーン"}};
        int i = 0;
        for (const auto& [key, value] : fields) {
            const float x = r.x + 31 + float(i / perColumn) * 428.f;
            const float y = r.y + 123 + float(i % perColumn) * 47.f;
            paint.rect({x, y, 134, 33}, muted, 1, 7);
            paint.text(key, x + 67, y + 22, 14, accent, Font::Strong, Middle, 123);
            paint.text(value, x + 150, y + 23, 15, white, Font::Normal, Start, 248);
            ++i;
        }
    }
    void phone() {
        const auto r = box(388, 604);
        panel(r, "スマートフォン", game.address);
        const auto x = r.x + 29, y = r.y + 121;
        button({x, y, 330, 52}, "目的地を検索", Action::Nav, "M", true);
        button({x, y + 66, 330, 52}, "ミッションに挑戦", Action::Mission, "N");
        button({x, y + 132, 330, 52}, "駅までドライブ", Action::Mission, "", false, 1);
        button({x, y + 198, 330, 52}, game.inTaxi() ? "タクシーを降りる" : "タクシーを呼ぶ", Action::Taxi,
               "U");
        button({x, y + 264, 330, 52}, "自宅へ戻る", Action::Home, "9");
        button({x, y + 330, 330, 52}, "走行記録", Action::Stats);
        paint.text("発見したスポット", x, y + 430, 15, dim, Font::Normal);
        paint.text(num(int(game.record.visited.size())) + " か所", x + 329, y + 430, 17, yellow, Font::Strong,
                   End);
    }
    // The detector's word of an オービス's record (review.by.orbis / orbisPortable), null for any other.
    static const char* detectorWord(Ticket::Detector by) {
        if (by == Ticket::Detector::Orbis)
            return pursuit::text::review_by_orbis;
        if (by == Ticket::Detector::OrbisPortable)
            return pursuit::text::review_by_orbisPortable;
        return nullptr;
    }
    // 走行記録's post line: 📮 ポスト and, for each kind of オービス with records waiting on their
    // 出頭通知書, how they came and how many, then review.notice; empty with none waiting. Mac only: the
    // Web's record panel lists no post, and the Mac's lists only six rows, so the photos further down would
    // go unseen.
    string postLine() const {
        string line;
        for (const auto by : {Ticket::Detector::Orbis, Ticket::Detector::OrbisPortable}) {
            const auto waiting = std::ranges::count_if(game.tickets, [&](const Ticket& t) {
                return t.by == by && t.status == Ticket::Status::Notice;
            });
            if (!waiting)
                continue;
            const char* how =
                by == Ticket::Detector::Orbis ? words::dayEnd_byOrbis : words::dayEnd_byOrbisPortable;
            line += (line.empty() ? string() : "・") + how + " " + num(int(waiting)) + " 件";
        }
        if (line.empty())
            return line;
        return string(words::dayEnd_mailTitle) + "　" + line + "　" + pursuit::text::review_notice;
    }
    void record() {
        const auto b = box(704, 732);
        const auto x = b.x + 34, y = b.y;
        panel(b, "走行記録",
              "総走行距離  " + metres(float(game.record.distance)) + "　　 目的地に到着  " +
                  num(game.record.trips) + " 回");
        paint.rect({x, y + 120, b.w - 68, 84}, muted, 1, 12);
        paint.text("スコア", x + 16, y + 148, 13, dim);
        paint.text(num(game.record.score) + " pt", x + 16, y + 185, 24, yellow, Font::Mono);
        paint.text("累積点数", x + 245, y + 148, 13, dim);
        paint.text(num(game.record.points) + " 点", x + 245, y + 185, 24, game.record.points ? red : accent,
                   Font::Strong);
        paint.text("反則金など", x + 418, y + 148, 13, dim);
        paint.text(num(game.record.fines) + " 円", x + 418, y + 185, 24, white, Font::Strong);
        paint.text("今回の走行", x, y + 249, 15, dim, Font::Strong);
        const int n = int(game.tickets.size());
        if (!n)
            paint.text("違反の記録はありません", x, y + 307, 16, white, Font::Normal);
        for (int i = 0; i < 6 && i + game.selected < n; ++i) {
            const auto& t = game.tickets[n - 1 - i - game.selected];
            const float row = y + 288 + i * 38;
            paint.text(duration(t.seconds), x, row, 14, dim, Font::Mono);
            // The ledger under the name, as the Web's review lists each record's status line: what
            // counts (検挙) apart from what nobody saw. Why not a column: the row has no width to spare.
            const bool caught = t.status == Ticket::Status::Caught;
            const bool noticed = t.status == Ticket::Status::Notice;
            paint.text(t.name, x + 90, row - 5, 15, white, Font::Strong);
            paint.text(statusText(t), x + 90, row + 11, 11,
                       caught    ? red
                       : noticed ? yellow
                                 : dim,
                       Font::Normal, Start, 205);
            // Who took the photo (violationReview.ts CAUGHT_BY's words), dim after the status line: until the
            // post makes it 検挙（オービス）, that line says only that a notice will come. Why not after the
            // name, as the plan had it: a 速度超過's name with its band fills the row up to the speed.
            const char* camera = detectorWord(t.by);
            const bool namesCamera = camera != nullptr && !caught;
            if (namesCamera) {
                const float after =
                    x + 90 + std::min(205.f, Canvas::textWidth(statusText(t), 11, Font::Normal)) + 6;
                paint.text(camera, after, row + 11, 11, dim, Font::Normal, Start,
                           std::max(1.f, x + 300 - after));
            }
            paint.text(num(int(std::round(t.speedKmh))) + " km/h", x + 368, row, 14, dim, Font::Mono, End);
            paint.text(num(t.points) + " 点", x + 461, row, 15, red, Font::Strong, End);
            paint.text(fineText(t), x + 635, row, 15, white, Font::Strong, End);
        }
        // The 出頭通知書 the day's オービス photos wait on, by the words 1 日の終わり's post gives them
        // (dayEnd.byOrbis / byOrbisPortable): their points come with the post at the day's end, not now.
        const auto line = postLine();
        if (!line.empty())
            paint.text(line, x, y + 519, 13, yellow, Font::Normal, Start, b.w - 68);
        // As the HUD's plate: the days left while suspended, else what the points stand at.
        const bool warned =
            game.record.suspendedDays > 0 || decideSanction(game.record.points, game.record.prior).any();
        paint.text(licenceLine(game.record.points, game.record.prior, game.record.suspendedDays, false), x,
                   y + 547, 18, warned ? red : accent, Font::Strong);
        button({x, y + 577, 636, 52}, words::hud_reviewOpen, Action::Review);
        button({x, y + 641, 636, 57}, endDayLabel, Action::NextDay);
    }
    // 1 日の終わり (index.html #day-end, main.ts endDay): the post, the day's record, the 行政処分,
    // 運転のアドバイス and 違反の記録を見る, then 翌日へ.
    void dayEnd() {
        const auto began = std::chrono::steady_clock::now();
        layDayEnd();
        // Once a day end: the HUD draws it again at 30 Hz while it is up, the world standing still.
        if (ui.dayEndShown)
            return;
        ui.dayEndShown = true;
        // The post's lines as drawn, so a test without a screen reads which way each notice came.
        log("day_end_drawn", {{"sanction", sanctionName(game.pending.kind)},
                              {"mail", mailLines(game.pending.any())},
                              {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                 std::chrono::steady_clock::now() - began)
                                                 .count()}});
    }
    // 運転のアドバイス's tips, each broken into its lines at `width`, as many whole tips as fit in `room`
    // (logical units). Why not every tip as the Web's list: #day-end scrolls, and the HUD's page cannot;
    // the API's state.advice keeps them all.
    struct Advice {
        vector<vector<string>> tips;
        float height = 0;
    };
    static constexpr float adviceSize = 14, adviceLine = 22, adviceGap = 6;
    Advice layAdvice(float width, float room) const {
        Advice out;
        for (const auto& tip : game.advice()) {
            auto lines = Canvas::breakLines("・" + tip, width, adviceSize);
            const float height = float(lines.size()) * adviceLine + adviceGap;
            // The first tip always: the page still fits 860 with a suspension and a tip of three lines.
            const bool fits = out.tips.empty() || out.height + height <= room;
            if (!fits)
                break;
            out.height += height;
            out.tips.push_back(std::move(lines));
        }
        return out;
    }
    // 📮 the post (main.ts endDay's mail): a line for each 出頭通知書 that came, the 行政処分's notice when
    // the points reach one, or nothing came.
    vector<string> mailLines(bool told) const {
        vector<string> lines;
        for (const int id : game.mailed) {
            const auto* t = game.ticket(id);
            if (!t)
                continue;
            // Photographed by an オービス, or read from the plate after a getaway (Y's way comes with ⑯).
            const auto points = fill(t->points == 1 ? words::hud_pointOne : words::hud_points,
                                     {{"n", std::to_string(t->points)}});
            const char* how = t->by == Ticket::Detector::Orbis           ? words::dayEnd_byOrbis
                              : t->by == Ticket::Detector::OrbisPortable ? words::dayEnd_byOrbisPortable
                                                                         : words::dayEnd_byPlate;
            lines.push_back(
                fill(words::dayEnd_mailNotice, {{"how", how}, {"label", t->name}, {"points", points}}));
        }
        if (told)
            lines.emplace_back(words::dayEnd_mailSanction);
        if (lines.empty())
            lines.emplace_back(words::dayEnd_noMail);
        return lines;
    }
    static constexpr float mailLine = 24;
    void layDayEnd() {
        const auto& pending = game.pending;
        const bool told = pending.any();
        const bool offered = pending.kind == Sanction::Kind::Suspension;
        // The 行政処分 section (heading and up to 3 lines) only with a 処分, the course's row only with a
        // suspension; 運転のアドバイス (its heading and as many tips as the page has room for) and
        // 違反の記録を見る always. Wider than the Web's dialog: a tip on one or two lines, not four.
        // The course's button reaches 176 below the section's heading; the next heading stands 36 under it.
        const float sanctionHeight = offered ? 212.f : told ? 120.f : 0.f;
        // Then the advice's heading (its first line 38 below) and 違反の記録を見る 22 under the last tip's
        // baseline.
        const auto mail = mailLines(told);
        const float mailExtra = float(mail.size() - 1) * mailLine;
        const float boxWidth = 760, fixed = 472 + sanctionHeight + 78 + mailExtra;
        const float width = boxWidth - 68;
        const auto advice = layAdvice(width, std::max(adviceLine, h - 40 - fixed));
        const auto b = box(boxWidth, fixed + advice.height);
        panel(b, words::dayEnd_title, "", false);
        const float x = b.x + 34, right = b.x + b.w - 34;
        const auto heading = [&](const char* text, float top) {
            paint.text(text, x, top, 15, dim, Font::Strong);
            paint.rect({x, top + 10, width, .6f}, white, .15f);
        };
        float y = b.y + 108;
        heading(words::dayEnd_mailTitle, y);
        for (size_t i = 0; i < mail.size(); ++i)
            paint.text(mail[i], x, y + 38 + float(i) * mailLine, 15, white, Font::Normal, Start, width);
        y += 80 + mailExtra;
        heading(words::dayEnd_record, y);
        const auto rows = game.dayRecord();
        for (size_t i = 0; i < rows.size(); ++i) {
            const float row = y + 40 + float(i) * 32;
            paint.text(rows[i].label, x, row, 14, dim);
            paint.text(rows[i].value, right, row, 15, white, Font::Strong, End, width - 140);
        }
        y += 40 + float(rows.size()) * 32 + 16;
        if (told) {
            heading(words::dayEnd_sanction, y);
            paint.paragraph(sanctionText(pending, game.record.points, game.record.prior, game.courseTaken), x,
                            y + 38, width, 15, 25, white);
            const Rect course{x, y + 128, width, 48};
            // Taken, the button stays, disabled, as #day-course does.
            if (offered && game.courseTaken)
                idle(course, words::dialog_takeCourse);
            else if (offered)
                button(course, words::dialog_takeCourse, Action::Course);
            y += sanctionHeight;
        }
        heading(words::dayEnd_advice, y);
        float line = y + 38;
        for (const auto& tip : advice.tips) {
            for (const auto& text : tip) {
                paint.text(text, x, line, adviceSize, white);
                line += adviceLine;
            }
            line += adviceGap;
        }
        button({x, b.y + b.h - 146, width, 48}, words::hud_reviewOpen, Action::Review);
        button({x, b.y + b.h - 86, width, 57}, words::dayEnd_next, Action::NextDay, "", true);
    }
    // 違反の記録 (index.html #violations, violationReview.ts renderReview): the summary, then two of the
    // records a page, each with the screen at that moment (画面なし without one) and リプレイで見る, its
    // name, the article with its 違反点数 and 反則金, when, where, how fast, what and how it stands.
    void review() {
        const auto began = std::chrono::steady_clock::now();
        const auto all = game.records();
        layReview(all);
        // Once each time it opens, as day_end_drawn: the HUD draws it again at 30 Hz while it is up.
        if (ui.reviewShown)
            return;
        ui.reviewShown = true;
        log("review_drawn", {{"records", all.size()},
                             {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                std::chrono::steady_clock::now() - began)
                                                .count()}});
    }
    void layReview(const vector<Ticket>& all) {
        const int total = int(all.size());
        const auto b = box(std::min(w - 75, 1012.f), total ? 790.f : 260.f);
        panel(b, words::review_title);
        const float x = b.x + 34, width = b.w - 68;
        const int earlier = fromEarlierRuns(all);
        paint.paragraph(reviewSummary(total - earlier, earlier, game.record.points, game.record.fines), x,
                        b.y + 92, width, 14, 21, dim);
        if (!total) {
            paint.paragraph(words::review_empty, x, b.y + 170, width, 16, 26, white);
            return;
        }
        const int first = clamp(game.selected, 0, std::max(0, total - Game::reviewCards));
        const float cardHeight = 286;
        for (int i = first; i < std::min(first + Game::reviewCards, total); ++i)
            card(all[size_t(i)], i + 1,
                 {x, b.y + 140 + float(i - first) * (cardHeight + 14), width, cardHeight});
        paint.text(num(first + 1) + " — " + num(std::min(first + Game::reviewCards, total)) + "  /  " +
                       num(total),
                   x, b.y + b.h - 22, 13, dim, Font::Mono);
        paint.text("↑ ↓ またはスクロールで移動", b.x + b.w - 34, b.y + b.h - 22, 13, dim, Font::Normal, End);
    }
    // The record's picture as last read from its file; null without one (none kept, or unreadable).
    CGImageRef shotPicture(const Ticket& t) {
        if (!t.snapshot)
            return nullptr;
        const auto path = game.shotPath(t);
        if (path.empty())
            return nullptr;
        if (!ui.shotPictures)
            ui.shotPictures = std::make_shared<ShotPictures>();
        return ui.shotPictures->get(t.key, path).image.get();
    }
    void card(const Ticket& t, int number, Rect r) {
        paint.rect(r, muted, .55f, 12);
        // .violation-shot: the screen at that moment, 240 wide at 16:9 as style.css has it.
        const Rect shot{r.x + 16, r.y + 18, 240, 135};
        paint.rect(shot, ink, .9f, 8);
        auto* picture = shotPicture(t);
        if (picture) {
            // Its corners cut by the frame's radius, as .violation-shot's border-radius with overflow hidden.
            paint.save();
            paint.clip(shot, 8);
            paint.picture(picture, shot, 1);
            paint.restore();
        } else
            paint.text(words::review_noShot, shot.midX(), shot.midY() + 5, 14, dim, Font::Normal, Middle);
        paint.border(shot, white, .12f, 1, 8);
        // リプレイで見る under the picture, as the Web's button under the card's lines. Why its
        // 「記録が残って いません」 at once rather than after a press: the Mac knows already, and the 24 s
        // pass quickly. Over 1 日の終わり and on the title neither (Game::replayable): there the recording
        // may still hold the moment, and the line would say otherwise.
        const Rect replay{shot.x, shot.y + shot.h + 14, shot.w, 38};
        const bool refusedHere = game.dayEndOpen() || game.onTitle();
        if (game.replayable(t))
            button(replay, words::review_replay, Action::ReplayRecord, "", false, number - 1);
        else if (!refusedHere)
            paint.paragraph(replayGoneLine(), replay.x, replay.y + 16, replay.w, 12, 17, dim);
        // 切符を見る under it: the record's form (the Mac's own way to it). Not over 1 日の終わり, whose
        // record takes ↑ ↓ alone (Game::action).
        const bool ticketed = game.ticketOffered(t);
        if (ticketed)
            button({replay.x, replay.y + replay.h + 10, replay.w, replay.h}, "切符を見る", Action::ViewTicket,
                   "", false, number - 1);
        const float x = shot.x + shot.w + 24, width = r.x + r.w - 20 - x;
        float y = r.y + 40;
        // The title in the HUD's red and the status dim, as style.css's #ff8a8a heading and .sub line.
        paint.text(num(number) + ". " + t.name, x, y, 18, red, Font::Strong, Start, width);
        y += 28;
        y += paint.paragraph(articleLine(t), x, y, width, 13, 19, dim) + 30;
        for (const auto& fact : reviewFacts(t)) {
            paint.text(fact.label, x, y, 13, dim, Font::Strong);
            paint.text(fact.value, x + 58, y, 14, white, Font::Normal, Start, width - 58);
            y += 26;
        }
        paint.text(statusText(t), x, y + 8, 14, dim, Font::Strong, Start, width);
    }
    // 交通切符 (index.html #ticket-dialog): the form drawn once (TicketPictures), a window of it on the
    // panel at the part ↑ ↓ chose; when it must be taken the note (ticket.noteBlue / noteRed) and
    // 切符を受け取る alone, else 戻る.
    void ticketScreen() {
        const auto began = std::chrono::steady_clock::now();
        const auto sheet = buildTicket(game.ticketView.records);
        if (sheet.items.empty())
            return;
        if (!ui.ticketPictures)
            ui.ticketPictures = std::make_shared<TicketPictures>();
        auto& kept = *ui.ticketPictures;
        const bool stale = !kept.picture.image || kept.number != sheet.number ||
                           kept.records != sheet.items.size() || kept.ratio != ratio;
        if (stale) {
            kept = {sheet.number, sheet.items.size(), ratio, drawTicketPicture(sheet, ratio)};
        }
        // Once each time it opens, as review_drawn.
        if (!ui.ticketShown) {
            ui.ticketShown = true;
            log("ticket_drawn", {{"records", sheet.items.size()},
                                 {"red", sheet.red},
                                 {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                    std::chrono::steady_clock::now() - began)
                                                    .count()}});
        }
        const auto& picture = kept.picture.layout;
        auto* image = kept.picture.image.get();
        const bool held = game.ticketView.mustAccept;
        // Why not the HUD's height less a margin, as other panels: Game steps the window by the stops it
        // worked out for this height (ticketStops), and logicalSize keeps the HUD tall enough for it.
        const auto b = box(std::min(w - 75, ticketPaperWidth + 68), ticketPanelHeight);
        panel(b, words::ticket_title, "", !held);
        const float x = b.x + 34, top = b.y + ticketWindowTop, width = b.w - 68;
        const Rect view{x, top, width, ticketWindowHeight(held)};
        const float fit = std::min(1.f, view.w / picture.w);
        const float paperH = picture.h * fit, reach = std::max(0.f, paperH - view.h);
        const auto& stops = game.ticketView.stops;
        const bool stopped = !stops.empty();
        const float offset =
            stopped ? clamp(stops[size_t(clamp(game.ticketView.part, 0, int(stops.size()) - 1))] * fit, 0.f,
                            reach)
                    : 0;
        paint.rect(view, ink, .6f, 6);
        paint.save();
        paint.clip(view, 6);
        paint.picture(image,
                      {view.x + (view.w - picture.w * fit) / 2, view.y - offset, picture.w * fit, paperH}, 1);
        paint.restore();
        // How far down the paper the window is, as a scroll bar beside it.
        const bool scrolls = reach > 0;
        if (scrolls) {
            const Rect track{view.x + view.w + 8, view.y, 4, view.h};
            paint.rect(track, white, .12f, 2);
            const float thumbH = std::max(24.f, view.h * view.h / paperH);
            paint.rect({track.x, track.y + (view.h - thumbH) * offset / reach, 4, thumbH}, accent, .8f, 2);
        }
        const float below = view.y + view.h;
        paint.text("↑ ↓ またはスクロールで移動", x + width, below + 26, 13, dim, Font::Normal, End);
        if (!held)
            return;
        const auto note = sheet.red ? words::ticket_noteRed : words::ticket_noteBlue;
        paint.paragraph(note, x, below + 26, width - 230, 12.5f, 19, ticket::style::note);
        button({x, b.y + b.h - 72, width, 50}, words::ticket_accept, Action::Accept, "", true);
    }
    void credits() {
        auto b = box(std::min(w - 75, tokyo::credits::panelWidth), 725);
        panel(b, "出典・ライセンス",
              "↑ ↓ またはスクロールで移動できます。各データを加工してゲーム内で使用しています。");
        const float margin = tokyo::credits::margin;
        const float width = b.w - 2 * margin;
        const auto lines = creditLines(game.catalog);
        const int total = int(lines.size());
        const int first = std::min(game.selected, std::max(0, total - 12));
        for (int i = first; i < std::min(first + 12, total); i++) {
            const auto& value = lines[i];
            const auto y = b.y + 137 + (i - first) * 45.f;
            paint.text(value, b.x + margin, y, tokyo::credits::textSize, white, Font::Normal, Start, width);
            paint.rect({b.x + margin, y + 16, width, .6f}, white, .15f);
        }
        paint.text(num(first + 1) + " — " + num(std::min(first + 12, total)) + "  /  " + num(total),
                   b.x + margin, b.y + 693, 13, dim, Font::Mono);
    }
    // リリースノート: every version newest first, 13 lines a page, as the credits scroll (ReleaseNotes.hpp).
    void releaseNotes() {
        auto b = box(std::min(w - 75, 1012.f), 725);
        panel(b, "リリースノート",
              "↑ ↓ またはスクロールで移動できます。新しいバージョンから順に並んでいます。");
        const auto& lines = game.catalog.notes;
        const int total = int(lines.size());
        const int page = 13;
        const int first = std::min(game.selected, std::max(0, total - page));
        for (int i = first; i < std::min(first + page, total); i++) {
            const auto& line = lines[size_t(i)];
            const float y = b.y + 137 + float(i - first) * 41;
            const float x = b.x + 34;
            const float width = b.w - 68;
            switch (line.kind) {
            case notes::Kind::Version:
                paint.rect({x, y - 17, 4, 21}, accent, 1, 2);
                paint.text(line.text, x + 14, y, 17, white, Font::Strong, Start, width - 14);
                break;
            case notes::Kind::Heading:
                paint.text(line.text, x, y, 15, accent, Font::Strong, Start, width);
                break;
            case notes::Kind::Item:
                if (!line.continued)
                    paint.circle(x + 6, y - 5, 2.5f, dim);
                paint.text(line.text, x + 21, y, 14, white, Font::Normal, Start, width - 21);
                break;
            case notes::Kind::Text:
                paint.text(line.text, x, y, 14, white, Font::Normal, Start, width);
                break;
            }
        }
        paint.text(num(first + 1) + " — " + num(std::min(first + page, total)) + "  /  " + num(total),
                   b.x + 34, b.y + 693, 13, dim, Font::Mono);
    }
    void ticket() {
        const auto r = box(588, 340);
        panel(r, "放置車両確認標章", game.address, false);
        const auto x = r.x + 32, y = r.y;
        const auto kind = game.penalty.value_or(law::Kind::parking);
        const bool noStopping = kind == law::Kind::parkingNoStop;
        paint.text(noStopping ? "駐停車禁止の場所です。" : "駐車禁止の場所です。", x, y + 156, 19, white,
                   Font::Strong);
        paint.text("出頭すると、違反点数が " + num(lawSpec(kind).points) + " 点加算されます。", x, y + 196,
                   15, dim);
        button({x, y + 237, 251, 60}, "出頭する", Action::Appear);
        button({x + 272, y + 237, 251, 60}, "放置違反金を納める", Action::Pay);
    }
    // How far a place is from the car, as 広域地図's lists and chosen line say it (placePicker.ts).
    string far(const atlas::Spot& place) const {
        const auto car = unproject(game.position());
        return atlas::distanceText(atlas::haversineMeters(car.lat, car.lon, place.lat, place.lon));
    }
    // A button that cannot be pressed now: drawn dim, with no region (wideMap.ts disables both ways on
    // until a place is chosen).
    void idle(Rect r, const string& text) {
        paint.rect(r, muted, .6f, 9);
        paint.text(text, r.midX(), r.midY() + 5, 15, dim, Font::Strong, Middle, r.w - 18);
    }
    // スタート地点を地図で選ぶ and 広域地図: the same map, search and zoom; the words and the ways on differ.
    void atlasScreen() {
        const auto& m = game.mapScreen;
        const bool wide = m.wide;
        const auto layout = atlasLayout(w, h, wide);
        const auto& b = layout.box;
        paint.rect({0, 0, w, h}, 0x020a13, .52f);
        plate(b, 22, .975f);
        paint.rect({b.x + 32, b.y + 30, 4, 25}, accent, 1, 2);
        paint.text(wide ? atlas::text::wideMap_title : atlas::text::startMap_title, b.x + 50, b.y + 53, 25,
                   white, Font::Strong, Start, layout.back.x - b.x - 70);
        // The map first: hit() searches backwards, so the controls drawn over it are found first.
        paintAtlas(paint, layout.map, game, ui.tiles);
        ui.atlas = layout.map;
        region(layout.map, Action::MapPoint);
        if (!game.streaming()) {
            const Rect note = {layout.map.midX() - 150, layout.map.y + 14, 300, 30};
            paint.rect(note, ink, .82f, 8);
            paint.text("オフラインのため地図画像なし", note.midX(), note.y + 20, 13, white, Font::Strong,
                       Middle, note.w - 16);
        }
        button(layout.zoomIn, "+", Action::MapZoomIn);
        button(layout.zoomOut, "−", Action::MapZoomOut);
        if (wide)
            button(layout.here, "◎", Action::MapHere);
        paint.rect(layout.credit, 0xffffff, .82f, 5);
        paint.text(wide ? atlas::text::wideMap_credit : atlas::text::startMap_credit,
                   layout.credit.x + layout.credit.w - 8, layout.credit.y + 15, 11, 0x1d2733, Font::Normal,
                   End, layout.credit.w - 16);
        paint.text(wide ? atlas::text::wideMap_canvas : atlas::text::startMap_canvas, layout.map.x,
                   layout.map.y + layout.map.h + 20, 12, dim, Font::Normal, Start, layout.map.w);
        if (!wide)
            paint.text(atlas::text::startMap_intro, b.x + 33, b.y + 148, 13, dim, Font::Normal, Start,
                       b.w - 66);
        button(layout.back, "戻る", Action::Back, "ESC");
        const auto& field = layout.search;
        const bool hot = region(field, Action::MapSearch);
        paint.rect(field, muted, 1, 10);
        paint.border(field, m.searching || hot ? accent : white, m.searching ? .8f : .25f, 1, 10);
        if (m.searching)
            ui.field = {field.x + 12, field.y + 8, field.w - 24, field.h - 16};
        if (!(editing && m.searching)) {
            const bool empty = game.query.empty();
            paint.text(empty ? atlas::text::startMap_placeholder : game.query, field.x + 15, field.y + 29, 15,
                       empty ? dim : white, Font::Normal, Start, field.w - 62);
            if (!m.searching) {
                const Rect key = {field.x + field.w - 36, field.midY() - 11, 24, 22};
                paint.border(key, dim, .5f, .8f, 4);
                paint.text("/", key.midX(), field.midY() + 4.5f, 12, dim, Font::Mono, Middle);
            }
        }
        const auto& said = layout.chosen;
        string line;
        if (!m.message.empty())
            line = m.message;
        else if (!m.chosen)
            line = wide ? atlas::text::wideMap_hint : atlas::text::startMap_hint;
        else if (wide)
            line =
                fill(atlas::text::wideMap_chosen,
                     {{"place", m.chosen->name}, {"far", far({.lat = m.chosen->lat, .lon = m.chosen->lon})}});
        else
            line = fill(atlas::text::startMap_chosen, {{"place", m.chosen->name}});
        // On 広域地図 the results open over the line's row: a tail of it showing past the list reads as
        // noise, so the line waits until the list is closed.
        const bool underList = wide && !m.results.empty();
        if (!underList)
            paint.text(line, said.x, said.midY() + 5, wide ? 14 : 15, !m.message.empty() ? yellow : white,
                       Font::Strong, Start, said.w);
        const auto go = wide ? atlas::text::wideMap_setDestination : atlas::text::startMap_go;
        if (m.chosen)
            button(layout.go, go, wide ? Action::SetDestination : Action::StartHere, wide ? "" : "ENTER",
                   true);
        else
            idle(layout.go, go);
        if (wide && m.chosen)
            button(layout.warp, atlas::text::wideMap_warp, Action::WarpHere);
        else if (wide)
            idle(layout.warp, atlas::text::wideMap_warp);
        const float rowW = std::max(field.w, 470.f);
        for (size_t i = 0; i < m.results.size(); ++i) {
            const auto& p = m.places[m.results[i]];
            const Rect r = {field.x, field.y + field.h + 6 + i * 44.f, rowW, 42};
            const bool over = region(r, Action::Click, int(i));
            paint.rect(r, over ? 0x19474f : 0x0d1b2c, 1, 8);
            paint.border(r, over ? accent : white, over ? .6f : .14f, 1, 8);
            paint.text(p.name, r.x + 14, r.y + 27, 15, over ? accent : white, Font::Strong, Start,
                       rowW * (wide ? .5f : .55f));
            // kind・ward, and on 広域地図 how far from the car (renderPlaceList's `from`).
            string about = p.kind;
            for (const auto& part : {p.ward, wide ? far(p) : string()})
                if (!part.empty())
                    about += (about.empty() ? "" : "・") + part;
            paint.text(about, r.x + r.w - 14, r.y + 27, 12, dim, Font::Normal, End,
                       rowW * (wide ? .45f : .38f));
        }
    }
    void cover(const arrival::Cover& screen) {
        string stage = arrival::describe(screen.load.stage);
        // Of the tiles alone, as the Web gives the town a figure: the install is three long steps. None
        // either while there is nothing to count yet (the wards' indexes, a load that has not begun).
        const bool counted = screen.load.stage != arrival::Stage::Install && screen.load.share > 0;
        if (counted)
            stage += " " + num(int(screen.load.share * 100)) + "%";
        const string leave =
            screen.kind == arrival::Kind::Start ? "ESC  タイトルへ戻る" : "ESC  移動をやめる";
        const string hint = screen.offersWayOut() ? leave : "";
        paintLoading(paint, w, h,
                     {screen.title(), stage, hint, screen.progress, screen.clock, screen.still, false});
    }
    void render() {
        layers();
        // Over every page, the HUD shown or not: the toast is drawn on the road alone, so elsewhere the flash
        // is all that answers the key. The Web's lies under an open dialog and over the rest of the page.
        const float flash = photo::flashOpacity(ui.shutter);
        if (flash > 0)
            paint.rect({0, 0, w, h}, photo::flashColour, flash);
    }
    void layers() {
        const auto& arrival = game.environment.arrival;
        // Not the page under it: its buttons would still take clicks.
        const bool covered = arrival && arrival->opaque();
        if (covered) {
            cover(*arrival);
            return;
        }
        shakenPage();
        // 交通切符 is the Web's modal #ticket-dialog, in the top layer above #stamps: the 出頭's seal lands
        // behind it, and is seen once the ticket is taken if it has not faded by then.
        const bool behindTicket = game.screen == Screen::Ticket;
        if (!behindTicket)
            stamps();
        if (!arrival)
            return;
        paint.beginLayer(arrival->opacity());
        cover(*arrival);
        paint.endLayer();
    }
    // The seals over the page (the Web's #stamps covers it), oldest first, each from its picture.
    void stamps() {
        if (!ui.stampPictures)
            ui.stampPictures = std::make_shared<StampPictures>();
        auto& kept = ui.stampPictures->entries;
        // A seal gone is dropped with its picture.
        std::erase_if(kept, [&](const StampPictures::Entry& e) {
            return std::none_of(game.stamps.begin(), game.stamps.end(),
                                [&](const Stamp& s) { return e.shows(s); });
        });
        for (const auto& s : game.stamps) {
            auto it = std::find_if(kept.begin(), kept.end(),
                                   [&](const StampPictures::Entry& e) { return e.shows(s); });
            const bool missing = it == kept.end();
            if (missing) {
                const auto began = std::chrono::steady_clock::now();
                kept.push_back(
                    {s.index, s.main, s.sub, s.born, s.severe, w, ratio, drawStampPicture(s, w, ratio)});
                it = std::prev(kept.end());
                // Once a seal: a new size of the HUD draws its picture again below, unlogged.
                log("stamp_drawn", {{"seal", s.main},
                                    {"severe", s.severe},
                                    {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                       std::chrono::steady_clock::now() - began)
                                                       .count()}});
            }
            const bool resized = it->w != w || it->ratio != ratio;
            if (resized) {
                it->picture = drawStampPicture(s, w, ratio);
                it->w = w;
                it->ratio = ratio;
            }
            paintStamp(paint, s, it->picture, game.menuTime - s.born, w, h, ui.still);
        }
    }
    // The page jolted as a seal lands, the seals themselves held still (the Web shakes #scene under
    // #stamps). Why the HUD and not the 3D view the Web shakes: the view is the Metal frame, and moving
    // it would take an offset through the frame, the optics uniforms and the resolve pass for 0.22 s
    // of 3 px (knowledge/mac-stamp.md). The buttons' regions stay put: they are logical rectangles.
    void shakenPage() {
        const Point shake = stampViewShake(game.stamps, game.menuTime, ui.still);
        const bool shaking = shake.x != 0 || shake.z != 0;
        if (!shaking) {
            page();
            return;
        }
        paint.save();
        paint.translate(shake.x, shake.z);
        page();
        paint.restore();
    }
    void page() {
        // Any other page drawn ends the day end shown, so the next one is logged again. 違反の記録 opened
        // over it does not: back from the record it is the same day end, not a new one.
        if (!game.dayEndOpen())
            ui.dayEndShown = false;
        if (game.screen != Screen::Review)
            ui.reviewShown = false;
        // 1280 × 720 of pixels, no use once the story is over.
        if (!game.police.story)
            ui.storyPicture.reset();
        // Drawn anew each time it opens: a record of the same key may have changed since (absorb,
        // toCriminal).
        if (game.screen != Screen::Ticket) {
            ui.ticketShown = false;
            ui.ticketPictures.reset();
        }
        switch (game.screen) {
        case Screen::Title:
            title();
            break;
        case Screen::Road:
            // The glow is the scene's on the Web, so under the HUD and whether or not the HUD is shown; the
            // burst is a page of its own over everything (z-index 50), the HUD's toggle leaving it too.
            // The story is a page over the road as well: hidden with the HUD, the car would stand and the day
            // could end with nothing on screen to say why.
            orbisFlash(game.prefs.hud);
            break;
        case Screen::Map:
        case Screen::Locations:
            navigation();
            break;
        case Screen::Help:
            help();
            break;
        case Screen::Paused:
            pause();
            break;
        case Screen::Settings:
            settings();
            break;
        case Screen::Graphics:
            graphics();
            break;
        case Screen::Controller:
            controller();
            break;
        case Screen::Phone:
            phone();
            break;
        case Screen::Record:
            record();
            break;
        case Screen::Credits:
            credits();
            break;
        case Screen::Notes:
            releaseNotes();
            break;
        case Screen::Parking:
            ticket();
            break;
        case Screen::StartMap:
        case Screen::WideMap:
            atlasScreen();
            break;
        case Screen::DayEnd:
            dayEnd();
            break;
        case Screen::Review:
            review();
            break;
        case Screen::Ticket:
            ticketScreen();
            break;
        case Screen::Arrest:
            arrestScreen();
            break;
        case Screen::Replay:
            plate({w * .5f - 242, h - 105, 484, 75}, 13);
            paint.text("REPLAY", w * .5f - 217, h - 70, 16, accent, Font::Mono);
            paint.text("←  →  移動    /    ESC  終了", w * .5f + 217, h - 70, 14, white, Font::Strong, End);
            paint.rect({w * .5f - 217, h - 52, 434, 4}, white, .25f, 2);
            paint.rect({w * .5f - 217, h - 52, 434 * game.replayProgress(), 4}, accent, 1, 2);
            region({w * .5f - 242, h - 105, 484, 75}, Action::Back);
            break;
        }
    }
};
void Overlay::draw(const Game& game, int width, int height, bool editing, uint8_t* pixels, size_t pitch) {
    buttons.clear();
    field = {};
    map = {};
    atlas = {};
    const auto size = logicalSize(width, height);
    w = size.w;
    h = size.h;
    Canvas paint(width, height, size.ratio, pixels, pitch);
    Painter context{*this, game, paint, w, h, editing, size.ratio};
    context.render();
}
bool Overlay::activate(Game& game, float u, float v) const {
    // A click just after 1 日の終わり opened is the second half of the one that opened it (Game.hpp
    // dayEndAt): taken here, so it neither presses a button nor starts a drag.
    if (game.dayEndSettling())
        return true;
    const auto button = hit(u, v);
    if (button.action == Action::None)
        return false;
    if (button.action != Action::MapPoint) {
        game.action(button.action, button.option);
        return true;
    }
    if (game.onAtlas()) {
        game.layMap(atlas.w, atlas.h);
        const auto at = atlasPoint(u, v);
        game.mapTap(at.x, at.y);
        return true;
    }
    const auto point = mapTarget(u, v);
    const auto town = game.catalog.town(point);
    Place place{point, town ? town->name : "地図上の地点", "point", ""};
    if (game.screen == Screen::Locations) {
        // A tap on 移動's map is a 移動 as its rows are (main.ts warpTo logs warp_start for every one).
        game.beginWarp(place, "locations");
        game.departFrom(place);
        game.setScreen(game.previous == Screen::Title ? Screen::Title : Screen::Road);
    } else {
        game.guideTo(place);
        game.setScreen(Screen::Road);
    }
    return true;
}
Button Overlay::hit(float u, float v) const {
    for (auto it = buttons.rbegin(); it != buttons.rend(); ++it)
        if (it->bounds.contains(u * w, v * h))
            return *it;
    return {};
}
Rect Overlay::textField() const {
    return {field.x / w, field.y / h, field.w / w, field.h / h};
}
Point Overlay::mapTarget(float u, float v) const {
    return center + Point{u * w - map.midX(), v * h - map.midY()} / scale;
}
bool Overlay::onAtlas(float u, float v) const {
    return atlas.w > 0 && hit(u, v).action == Action::MapPoint;
}
atlas::Pixel Overlay::atlasPoint(float u, float v) const {
    return {u * w - atlas.x, v * h - atlas.y};
}
} // namespace tokyo
