#include "Canvas.hpp"
#include "GuideArt.hpp"
#include "KerbsideRules.hpp"

namespace tokyo {
void mountAreaMap(Mesh& mesh, const Mesh& board, Mat model, uint32_t page) {
    const auto first = uint32_t(mesh.vertices.size());
    for (auto vertex : board.vertices) {
        vertex.p = transform(model, vertex.p);
        vertex.normal = xyz(simd_mul(model, extend(vertex.normal, 0)));
        if (vertex.kind == Sign)
            vertex.texture = page;
        mesh.vertices.push_back(vertex);
    }
    for (auto index : board.indices)
        mesh.indices.push_back(first + index);
}

namespace {
constexpr float width = 512, height = width * kerbside::map_height / kerbside::map_width;
constexpr float pixelsPerMetre = .7f;
constexpr Point here{width / 2, (height + 24) / 2};
constexpr unsigned navy = 0x113551, rail = 0x155184, marker = 0xcf3526;
constexpr Rect frame{8, 53, width - 16, height - 82};

void streets(Canvas& canvas, const City& city, Point site) {
    const auto project = [site](Point p) { return here + (p - site) * pixelsPerMetre; };
    const Box window{site - Point{370, 200}, site + Point{370, 200}};
    const auto outside = [&](Box box) {
        return box.hi.x < window.lo.x || box.lo.x > window.hi.x || box.hi.z < window.lo.z ||
               box.lo.z > window.hi.z;
    };
    for (const auto& area : city.polygons) {
        if (area.kind != Feature::Park || area.rings.empty() || outside(bounds(area.rings.front())))
            continue;
        Ring outline;
        for (Point p : area.rings.front())
            outline.push_back(project(p));
        canvas.polygon(outline, 0xa9d59c);
    }
    for (const auto& patch : city.water.patches) {
        if (outside(patch.box))
            continue;
        const auto& [a, b, c] = patch.points;
        canvas.polygon(std::array{project(a), project(b), project(c)}, 0x80c7e8);
    }
    for (const auto& building : city.buildings) {
        if (outside(building.box))
            continue;
        const auto size = building.box.hi - building.box.lo;
        if (size.x * size.z < 60)
            continue;
        for (const auto& face : building.faces) {
            const auto& [a, b, c] = face.p;
            const bool roof = std::abs(cross(b - a, c - a)) > 4 &&
                              std::min({face.y[0], face.y[1], face.y[2]}) >= building.top - .5f;
            if (roof)
                canvas.polygon(std::array{project(a), project(b), project(c)}, 0xd8d3c7);
        }
    }
    vector<const Road*> roads;
    for (const auto& r : city.graph.roads) {
        const bool near = window.contains((r.a + r.b) * .5f, 30);
        if (near && !r.underground && !r.tunnel)
            roads.push_back(&r);
    }
    // Draw all casings before the fill, so the tile cuts and road segments
    // disappear inside a continuous street, including at intersections.
    for (int pass : {0, 1, 2, 3}) {
        const bool deck = pass >= 2;
        const bool outline = pass % 2 == 0;
        for (const auto* r : roads) {
            if (r->deck != deck)
                continue;
            const bool main = r->width >= 14 || r->guideClass <= 1;
            const auto color = deck ? 0x5ca593u : main ? 0xffcf6au : 0xfffffcu;
            const auto w = clamp(r->width * pixelsPerMetre * .8f, 2.2f, 14.f);
            canvas.line(project(r->a), project(r->b), outline ? 0xc1bdb4u : color, w + (outline ? 1.5f : 0));
        }
    }
    for (const auto& span : city.rails) {
        if (!window.contains((span.a + span.b) * .5f, 30))
            continue;
        canvas.line(project(span.a), project(span.b), 0x656976, 3.4f);
        canvas.line(project(span.a), project(span.b), 0xe4e9ed, 1.2f);
    }
}

void labelsAt(Canvas& c, const City& city, const Catalog& catalog, Point site) {
    vector<Rect> labels{{here.x - 14, here.z - 40, 95, 55}, {447, 55, 54, 61}, {8, height - 72, 121, 42}};
    const auto free = [&](Rect label) {
        const auto inside = frame.contains(label.x - 2, label.y - 2) &&
                            frame.contains(label.x + label.w + 2, label.y + label.h + 2);
        return inside && std::none_of(labels.begin(), labels.end(), [&](Rect box) {
                   return label.x < box.x + box.w + 3 && label.x + label.w + 3 > box.x &&
                          label.y < box.y + box.h + 3 && label.y + label.h + 3 > box.y;
               });
    };
    std::set<string> named;
    for (int index : catalog.search(site, "", true)) {
        const auto& station = catalog.places[index];
        if (distance(site, station.p) > 415)
            break;
        const auto p = here + (station.p - site) * pixelsPerMetre;
        const bool inMap = p.x > 17 && p.x < 495 && p.z > 61 && p.z < height - 37;
        if (!inMap || named.contains(station.name))
            continue;
        const float w = clamp(float(station.name.size()) * 5 + 8, 46.f, 138.f);
        // The station pin is often only a few metres from the board.
        // Move the caption round the pin rather than dropping the nearest station.
        for (const auto offset : std::array<Point, 6>{
                 {{-10 - w, -10}, {10, -10}, {-w * .5f, 29}, {-w * .5f, -68}, {-w - 37, -10}, {32, 17}}}) {
            const Rect label{p.x + offset.x, p.z + offset.z, w, 20};
            if (!free(label))
                continue;
            const Point anchor{clamp(p.x, label.x + 4, label.x + w - 4),
                               clamp(p.z, label.y + 3, label.y + 17)};
            c.line(anchor, p, rail, 2);
            c.rect(label, rail, 1, 3);
            c.text(station.name, label.x + w / 2, label.y + 15, 14, 0xffffff, Font::Strong, Middle, w - 6);
            c.circle(p.x, p.z, 7, rail);
            c.circle(p.x, p.z, 4, 0xffffff);
            named.insert(station.name);
            labels.push_back(label);
            labels.push_back({p.x - 8, p.z - 8, 16, 16});
            break;
        }
    }
    struct Candidate {
        Point p;
        const string* name;
        float score;
    };
    vector<Candidate> names;
    for (const auto& road : city.signage.roads) {
        if (!road.hasStreetName())
            continue;
        for (size_t i = 1; i < road.path.size(); ++i) {
            const auto p = here + ((road.path[i - 1] + road.path[i]) * .5f - site) * pixelsPerMetre;
            if (!frame.contains(p.x, p.z))
                continue;
            const float reach = distance(p, here);
            const float span = std::min(80.f, distance(road.path[i - 1], road.path[i]));
            names.push_back({p, &road.name.ja, std::abs(reach - 145) - span * .45f});
        }
    }
    std::stable_sort(names.begin(), names.end(),
                     [](const auto& a, const auto& b) { return a.score < b.score; });
    int printed = 0;
    for (const auto& [p, text, score] : names) {
        if (named.contains(*text))
            continue;
        const float w = clamp(4.f * text->size() + 7, 42.f, 100.f);
        const Rect label{p.x - w / 2, p.z - 8, w, 16};
        if (!free(label))
            continue;
        c.rect(label, 0xfffbdf, .96f, 3);
        c.border(label, 0xb09358, .7f, .8f, 3);
        c.text(*text, p.x, p.z + 4, 11, 0x6d5216, Font::Strong, Middle, w - 5);
        labels.push_back({label.x - 21, label.y - 15, w + 42, 46});
        named.insert(*text);
        if (++printed == 4)
            break;
    }
}
} // namespace

Bytes paintAreaMap(const City& city, const Catalog& catalog, Point site) {
    Bytes page(512 * 512 * 4);
    Canvas c(512, 512, 1, page.data(), 512 * 4);
    c.scale(1, width / height);
    c.rect({0, 0, width, height}, navy);
    c.rect(frame, 0xf2ecd9);
    c.save();
    c.clip(frame);
    streets(c, city, site);
    labelsAt(c, city, catalog, site);
    c.restore();
    const auto* town = catalog.town(site);
    c.rect({12, 11, 30, 32}, 0xe9f5fb, 1, 4);
    c.text("i", 27, 37, 29, navy, Font::Display, Middle);
    c.text("周辺案内図", 53, 36, 25, white, Font::Strong);
    c.text("AREA MAP", 190, 36, 14, 0xb9dde4, Font::Strong);
    if (town)
        c.text(town->name, 497, 35, 20, white, Font::Strong, End, 210);
    c.rect({here.x + 8, here.z - 30, 62, 21}, marker, 1, 4);
    c.text("現在地", here.x + 39, here.z - 14, 15, 0xffffff, Font::Strong, Middle);
    c.line(here, {here.x + 13, here.z - 13}, marker, 3);
    c.circle(here.x, here.z, 9, 0xffffff);
    c.circle(here.x, here.z, 6, marker);
    c.circle(475, 86, 22, 0xffffff, .95f);
    c.text("N", 475, 81, 14, navy, Font::Strong, Middle);
    c.polygon(std::array<Point, 3>{{{475, 83}, {484, 101}, {475, 97}}}, 0x65869c);
    c.polygon(std::array<Point, 3>{{{475, 83}, {466, 101}, {475, 97}}}, navy);
    c.rect({14, height - 55, 119, 20}, 0xffffff, .93f, 3);
    c.line({20, height - 43}, {20 + 100 * pixelsPerMetre, height - 43}, navy, 3);
    for (int x : {0, 50, 100}) {
        const float u = 20 + x * pixelsPerMetre;
        c.line({u, height - 49}, {u, height - 43}, navy, 2);
    }
    c.text("100 m", 95, height - 41, 11, navy, Font::Strong);
    c.circle(21, height - 14, 5, marker);
    c.text("現在地   YOU ARE HERE", 32, height - 10, 12, white, Font::Strong);
    c.circle(201, height - 14, 5, 0xffffff);
    c.text("駅   STATION", 213, height - 10, 12, white, Font::Strong);
    c.text("地理院タイル・PLATEAU 等を加工", 497, height - 10, 10, 0xcbe1ec, Font::Normal, End, 185);
    return page;
}
} // namespace tokyo
