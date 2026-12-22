#include "Tiles.hpp"
#include "BuildingRecords.hpp"
#include "Models.hpp"
#include "StreetRules.hpp"
#include <atomic>
#include <curl/curl.h>
#include <map>
#include <regex>
#include <thread>
#include <unordered_set>

namespace tokyo {
// Buffered vector tiles contain short copies of neighbouring roads, often
// simplified with different vertices. Matching endpoints only leaves dead ends.
vector<Ring> roadFragments(Tile tile, std::span<const Ring> normalized) {
    vector<Ring> output;
    for (const auto& line : normalized) {
        bool continuing = false;
        for (size_t j = 1; j < line.size(); ++j) {
            const auto a = line[j - 1], d = line[j] - a;
            float begin = 0, end = 1;
            auto axis = [&](float value, float step) {
                if (step == 0)
                    return value >= 0 && value < 1;
                const auto u = -value / step, v = (1 - value) / step;
                begin = std::max(begin, std::min(u, v));
                end = std::min(end, std::max(u, v));
                return begin < end;
            };
            const bool visible = axis(a.x, d.x) && axis(a.z, d.z);
            if (!visible) {
                continuing = false;
                continue;
            }
            auto world = [&](float t) {
                const auto p = a + d * t;
                return tile.point(saturate(p.x), saturate(p.z));
            };
            if (!continuing || begin > 0)
                output.push_back({world(begin)});
            output.back().push_back(world(end));
            continuing = end == 1;
        }
    }
    return output;
}
// Project only after clipping. Neighbouring vector tiles carry a buffer, and
// a longitude on a shared side has a different local x at either end.
Ring tileWaterRing(Tile tile, Ring normalized) {
    auto clip = [&](auto gap) {
        if (normalized.empty())
            return;
        Ring output;
        Point start = normalized.back();
        float a = gap(start);
        for (auto end : normalized) {
            const float b = gap(end);
            const bool crossing = (a > 0 && b < 0) || (a < 0 && b > 0);
            if (crossing)
                output.push_back(mix(start, end, a / (a - b)));
            if (b >= 0)
                output.push_back(end);
            start = end;
            a = b;
        }
        normalized = std::move(output);
    };
    clip([](Point p) { return p.x; });
    clip([](Point p) { return p.z; });
    clip([](Point p) { return 1 - p.x; });
    clip([](Point p) { return 1 - p.z; });
    for (auto& p : normalized)
        p = tile.point(saturate(p.x), saturate(p.z));
    return normalized;
}
namespace {
using Span = std::span<const uint8_t>;
struct Wire {
    Span bytes;
    bool more() const { return !bytes.empty(); }
    Span take(size_t n) {
        if (n > bytes.size())
            throw std::runtime_error("Short vector tile");
        auto item = bytes.first(n);
        bytes = bytes.subspan(n);
        return item;
    }
    uint64_t number() {
        uint64_t n = 0;
        for (int i = 0; i < 64; i += 7) {
            const uint8_t b = take(1)[0];
            n |= uint64_t(b & 127) << i;
            if (!(b & 128))
                return n;
        }
        throw std::runtime_error("Vector tile varint overflow");
    }
    int64_t delta() {
        const auto n = number();
        return int64_t(n >> 1) ^ -int64_t(n & 1);
    }
    Span block() { return take(number()); }
    string text() {
        auto s = block();
        return string(reinterpret_cast<const char*>(s.data()), s.size());
    }
    void skip(uint64_t tag) {
        switch (tag & 7) {
        case 0:
            number();
            return;
        case 1:
            take(8);
            return;
        case 2:
            block();
            return;
        case 5:
            take(4);
            return;
        default:
            throw std::runtime_error("Vector tile wire type");
        }
    }
};
struct Value {
    double numeric = 0;
    string text;
    explicit Value(Wire w) {
        while (w.more()) {
            const auto tag = w.number();
            switch (tag) {
            case 10:
                text = w.text();
                break;
            case 21:
                numeric = readLE<float>(w.take(4), 0);
                break;
            case 25:
                numeric = readLE<double>(w.take(8), 0);
                break;
            case 32:
            case 40:
            case 56:
                numeric = double(int64_t(w.number()));
                break;
            case 48:
                numeric = double(w.delta());
                break;
            default:
                w.skip(tag);
            }
        }
        if (!std::isfinite(numeric) || std::abs(numeric) > 1e8)
            numeric = 0;
    }
};

vector<Ring> geometry(Wire w, Tile tile, double extent, Feature::Kind kind) {
    vector<Ring> rings;
    int64_t x = 0, y = 0;
    const auto a = tile.point(), b = tile.point(1, 1);
    while (w.more()) {
        const uint64_t cmd = w.number(), id = cmd & 7, count = cmd >> 3;
        if (id == 7)
            continue;
        if ((id != 1 && id != 2) || count == 0 || count > 1000000)
            throw std::runtime_error("Vector tile path");
        for (size_t k = 0; k < count; ++k) {
            if (id == 1)
                rings.emplace_back();
            if (rings.empty())
                throw std::runtime_error("Line without MoveTo");
            const auto dx = w.delta(), dy = w.delta();
            if (dx > 2000000 || dy > 2000000 || dx < -2000000 || dy < -2000000)
                throw std::runtime_error("Vector tile coordinate");
            x += dx;
            y += dy;
            if (std::abs(x) > 4 * extent || std::abs(y) > 4 * extent)
                throw std::runtime_error("Vector tile extent");
            if (kind == Feature::Road || kind == Feature::Water)
                rings.back().push_back({float(x / extent), float(y / extent)});
            else
                rings.back().push_back({mix(a.x, b.x, x / extent), mix(a.z, b.z, y / extent)});
        }
    }
    if (kind == Feature::Road)
        return roadFragments(tile, rings);
    if (kind == Feature::Water)
        for (auto& ring : rings)
            ring = tileWaterRing(tile, std::move(ring));
    return rings;
}
void polygonParts(Block& tile, Feature feature) {
    // A single vector-tile feature may contain several exteriors. Earcut takes exactly one
    // exterior plus its holes, so a second exterior must start a new polygon.
    auto rings = std::exchange(feature.rings, {});
    int exterior = 0;
    for (auto& ring : rings) {
        if (ring.size() < 3)
            continue;
        const Point origin = ring.front();
        double area = 0;
        for (size_t i = 2; i < ring.size(); i++)
            area += cross(ring[i - 1] - origin, ring[i] - origin);
        if (std::abs(area) < .014)
            continue;
        const int sign = area > 0 ? 1 : -1;
        if (!exterior)
            exterior = sign;
        const bool beginsPolygon = exterior == sign;
        if (beginsPolygon)
            tile.features.push_back(feature);
        tile.features.back().rings.push_back(std::move(ring));
    }
}
void decodeLayer(Wire layer, Block& tile) {
    vector<string> keys;
    vector<Value> values;
    vector<Span> features;
    string name;
    double extent = 4096;
    while (layer.more()) {
        const auto tag = layer.number();
        switch (tag) {
        case 10:
            name = layer.text();
            break;
        case 18:
            features.push_back(layer.block());
            break;
        case 26:
            keys.push_back(layer.text());
            break;
        case 34:
            values.emplace_back(Wire{layer.block()});
            break;
        case 40:
            extent = double(layer.number());
            break;
        default:
            layer.skip(tag);
        }
    }
    const bool pavement = name == "TrafficArea" || name == "AuxiliaryTrafficArea";
    const bool supported =
        pavement || name == "road" || name == "waterarea" || name == "building" || name == "railway";
    if (!supported || extent < 1 || extent > 1e6)
        return;
    for (auto f : features) {
        Wire feature{f}, tags{}, path{};
        int type = 0;
        while (feature.more()) {
            const auto tag = feature.number();
            switch (tag) {
            case 18:
                tags.bytes = feature.block();
                break;
            case 24:
                type = int(feature.number());
                break;
            case 34:
                path.bytes = feature.block();
                break;
            default:
                feature.skip(tag);
            }
        }
        float width = 0;
        int code = 0, kind = -1, level = 0, rank = -1;
        bool highway = false;
        string role, route, section;
        while (tags.more()) {
            const auto k = tags.number(), v = tags.number();
            const auto& attr = keys.at(k);
            const auto& value = values.at(v);
            if (attr == "Width")
                width = value.numeric;
            else if (attr == "rdCtg")
                kind = int(value.numeric);
            else if (attr == "ftCode")
                code = int(value.numeric);
            else if (attr == "lvOrder")
                level = int(value.numeric);
            else if (attr == "rnkWidth")
                rank = int(value.numeric);
            else if (attr == "motorway")
                highway = value.numeric == 1;
            else if (attr == "tran_function")
                role = value.text;
            else if (attr == "gml_name")
                route = value.text;
            else if (attr == "uro_RoadStructureAttribute_uro_sectionType")
                section = value.text;
        }
        // LOD2 also contains the motorway's own pavement. Its deck is
        // already drawn from vertical stations. At ground level the same
        // footprint would fill the channel or block the deck's own piers.
        const bool separate = pavement && (section == "高架橋" || section == "トンネル");
        if (separate) {
            static const std::regex motorwayName(rules::expresswayRoute);
            if (std::regex_search(route, motorwayName))
                continue;
        }
        Feature line;
        const bool boundary = name == "road" && code == 2201 && type == 2;
        if (boundary)
            line.kind = Feature::RoadEdge;
        else if (name == "road") {
            const bool park = (code == 2711 || code == 2713) && kind != 0 && kind != 1;
            const bool bridge = code == rules::ROAD_BRIDGE_CODE;
            const bool eligible = level == 0 || (level > 0 && bridge);
            if (type != 2 || code / 100 != 27 || !eligible || park || highway || kind == 3)
                continue;
            constexpr float widths[] = {2.5f, 4.3f, 9.f, 16.f, 22.f};
            line.width = width > 0 ? clamp(width, 2.f, 45.f) : widths[rank >= 0 && rank < 5 ? rank : 1];
            line.bridge = bridge;
            line.elevation = level;
            line.tunnel = code == rules::ROAD_TUNNEL_CODE;
            line.roadClass = kind;
        } else if (name == "railway" && type == 2 &&
                   (code == rules::VIADUCT_CODE || code == rules::SPECIAL_VIADUCT_CODE))
            line.kind = Feature::Track;
        else if (type == 3 && name == "building")
            line.kind = Feature::Footprint;
        else if (type == 3 && name == "waterarea")
            line.kind = Feature::Water;
        else if (type == 3 && role == "歩道部")
            line.kind = Feature::Walk;
        else if (type == 3 && role == "島")
            line.kind = Feature::Island;
        else if (type == 3 && role == "車道部")
            line.kind = Feature::Carriageway;
        else if (type == 3 && role == "車道交差部")
            line.kind = Feature::Junction;
        else
            continue;
        line.rings = geometry(path, tile.tile, extent, line.kind);
        if (type == 3)
            polygonParts(tile, std::move(line));
        else if (!line.rings.empty())
            tile.features.push_back(std::move(line));
    }
}

struct Ecef {
    double x, y, z;
    std::pair<Point, float> local(const Geoid& geoid) const {
        constexpr double a = 6378137., e = 0.00669437999014;
        const double r = std::hypot(x, y);
        double phi = std::atan2(z, r * (1 - e)), n = 0;
        for (int i = 0; i < 5; ++i) {
            n = a / std::sqrt(1 - e * std::pow(std::sin(phi), 2));
            phi = std::atan2(z + e * n * std::sin(phi), r);
        }
        const double lat = phi / rad, lon = std::atan2(y, x) / rad;
        const float height = float(r / std::cos(phi) - n - geoid.undulation(lat, lon));
        return {project(lon, lat), height};
    }
};

struct MatrixD {
    std::array<double, 16> a{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    Ecef operator()(F3 point) const {
        auto component = [&](int i) {
            return a[i] * point.x + a[4 + i] * point.y + a[8 + i] * point.z + a[12 + i];
        };
        return {component(0), component(1), component(2)};
    }
    MatrixD then(const MatrixD& other) const {
        MatrixD m;
        for (int i = 0; i < 16; ++i) {
            m.a[i] = 0;
            for (int k = 0; k < 4; k++)
                m.a[i] += a[k * 4 + i % 4] * other.a[(i / 4) * 4 + k];
        }
        return m;
    }
};

vector<Building> unpack(Span bytes, const MatrixD& tileMatrix, const Geoid& geoid) {
    Json records;
    std::array<double, 3> center{};
    if (readLE<uint32_t>(bytes, 0) == 0x6d643362) {
        const size_t f = readLE<uint32_t>(bytes, 12), fb = readLE<uint32_t>(bytes, 16);
        const size_t b = readLE<uint32_t>(bytes, 20), bb = readLE<uint32_t>(bytes, 24);
        const size_t data = 28 + f + fb + b + bb;
        if (data >= bytes.size())
            throw std::runtime_error("Truncated 3D Tiles batch");
        if (f) {
            auto ft = Json::parse(bytes.begin() + 28, bytes.begin() + 28 + f);
            if (ft.contains("RTC_CENTER"))
                center = ft.at("RTC_CENTER").get<std::array<double, 3>>();
        }
        if (b) {
            const auto batch = bytes.subspan(28 + f + fb, b);
            records = Json::parse(batch.begin(), batch.end());
        }
        bytes = bytes.subspan(data);
    }
    Glb model(bytes);
    const auto& doc = model.doc;
    if (doc.contains("extensions") && doc.at("extensions").contains("CESIUM_RTC"))
        center = doc.at("extensions").at("CESIUM_RTC").at("center").get<std::array<double, 3>>();
    vector<Building> out;
    const auto& nodes = doc.at("nodes");
    size_t visits = 0;
    std::function<void(int, MatrixD, int)> visit = [&](int index, MatrixD parent, int depth) {
        if (depth > 64 || ++visits > nodes.size())
            throw std::runtime_error("Invalid 3D Tiles graph");
        const auto& node = nodes.at(index);
        MatrixD local;
        if (node.contains("matrix"))
            local.a = node.at("matrix").get<std::array<double, 16>>();
        else {
            const auto mat = model.matrix(node);
            for (int i = 0; i < 16; i++)
                local.a[i] = mat.columns[i / 4][i % 4];
            const auto& trans = arrayOf(node, "translation");
            if (trans.size() == 3)
                for (int i = 0; i < 3; ++i)
                    local.a[12 + i] = trans[i].get<double>();
        }
        const auto m = parent.then(local);
        for (int child : arrayOf(node, "children"))
            visit(child, m, depth + 1);
        if (!node.contains("mesh"))
            return;
        for (const auto& prim : doc.at("meshes").at(node.at("mesh").get<int>()).at("primitives")) {
            const auto src = model.decode(prim);
            const auto properties = records.is_null() ? district::buildingColumns(model, prim) : Json{};
            const auto& columns = records.is_null() ? properties : records;
            std::unordered_map<unsigned, size_t> groups;
            vector<std::pair<Point, float>> geo;
            geo.reserve(src.vertices.size());
            for (const auto& v : src.vertices) {
                const auto a = m(v.pos);
                // glTF Y-up to the tile's Z-up frame. Keep the RTC translation in double precision.
                const double px = a.x + center[0], py = -a.z + center[1], pz = a.y + center[2];
                const auto& t = tileMatrix.a;
                auto component = [&](int i) { return px * t[i] + py * t[i + 4] + pz * t[i + 8] + t[i + 12]; };
                geo.push_back(Ecef{component(0), component(1), component(2)}.local(geoid));
            }
            for (size_t i = 0; i < src.indices.size(); i += 3) {
                const auto id = src.vertices[src.indices[i]].feature;
                auto [it, added] = groups.emplace(id, out.size());
                if (added) {
                    auto& bldg = out.emplace_back();
                    bldg.bottom = 1e7f;
                    bldg.top = -1e7f;
                    district::readRecord(bldg, columns, id);
                }
                auto& bldg = out[it->second];
                Triangle tri;
                for (int k = 0; k < 3; k++) {
                    auto [p, y] = geo[src.indices[i + k]];
                    tri.p[k] = p;
                    tri.y[k] = y;
                    bldg.box.add(p);
                    bldg.bottom = std::min(bldg.bottom, y);
                    bldg.top = std::max(bldg.top, y);
                }
                addPlateauFace(bldg, tri);
            }
        }
    };
    for (int node : doc.at("scenes").at(doc.value("scene", 0)).at("nodes"))
        visit(node, {}, 0);
    std::erase_if(out, [](const Building& b) {
        return b.bottom < -100 || b.top > 1000 || b.top - b.bottom < 0.3f || !std::isfinite(b.top) ||
               length(b.box.hi - b.box.lo) > 3000 || length(b.box.center()) > 80000;
    });
    return out;
}
} // namespace

void addPlateauFace(Building& bldg, const Triangle& tri) {
    bldg.faces.push_back(tri);
    const Point u = tri.p[1] - tri.p[0], v = tri.p[2] - tri.p[0];
    const float uy = tri.y[1] - tri.y[0], vy = tri.y[2] - tri.y[0];
    // The face's area seen from above, and its whole area: their ratio is how far its normal tips up.
    const float plan = std::abs(cross(u, v));
    const float sx = uy * v.z - u.z * vy, sz = u.x * vy - uy * v.x;
    const float whole = std::sqrt(sx * sx + plan * plan + sz * sz);
    // Why not the plan area alone, as before: 台東区's PLATEAU leans its walls 2–6 cm over a storey, a
    // wall 20 m wide shows 0.06–0.7 m² from above, and every such building lost the walls its outline
    // (Building::covers), its collision and the kerbside read. Why the area too: a facade's 9 cm
    // return, its tilt unknown, shows almost none.
    const bool upright = plan <= 0.05f || plan <= PLATEAU_UPRIGHT * whole;
    if (!upright)
        return;
    for (int k = 0; k < 3; ++k) {
        const int j = (k + 1) % 3;
        // Even a 9 cm return in a facade closes the footprint. Dropping
        // it makes the parity test leak across the rest of the building.
        const bool lowerEdge =
            std::abs(tri.y[k] - tri.y[j]) < .6f && tri.p[k] != tri.p[j] && tri.y[k] < tri.y[(k + 2) % 3] - 1;
        if (lowerEdge)
            bldg.walls.emplace_back(tri.p[k], tri.p[j]);
    }
}

Block decodeVectorTile(Tile tile, Span bytes) {
    Block out{tile, {}};
    Wire file{bytes};
    while (file.more()) {
        const auto tag = file.number();
        if (tag == 26)
            decodeLayer(Wire{file.block()}, out);
        else
            file.skip(tag);
    }
    return out;
}
Geoid Geoid::read(const fs::path& file) {
    Geoid g;
    if (!fs::exists(file))
        return g;
    const auto grid = readJson(file);
    g.lat0 = grid.at("lat0");
    g.lon0 = grid.at("lon0");
    g.dLat = grid.at("dLat");
    g.dLon = grid.at("dLon");
    g.nLat = grid.at("nLat");
    g.nLon = grid.at("nLon");
    g.values = grid.at("values").get<vector<double>>();
    const bool isWhole = g.nLat >= 2 && g.nLon >= 2 && g.values.size() == size_t(g.nLat) * size_t(g.nLon);
    if (!isWhole)
        throw std::runtime_error("Invalid geoid grid");
    return g;
}
double Geoid::undulation(double lat, double lon) const {
    // Without a grid, the Web's GEOID_FALLBACK (config.ts), which the Mac used everywhere before
    // 千葉市中央区 came into the play area: 34.3–34.9 m there, so its buildings sank 2 m.
    if (values.empty())
        return rules::GEOID_FALLBACK;
    const double fy = clamp((lat - lat0) / dLat, 0., double(nLat - 1));
    const double fx = clamp((lon - lon0) / dLon, 0., double(nLon - 1));
    const int y0 = std::min(int(fy), nLat - 2), x0 = std::min(int(fx), nLon - 2);
    const double ty = fy - y0, tx = fx - x0;
    const auto v = [&](int iy, int ix) { return values[size_t(iy) * size_t(nLon) + size_t(ix)]; };
    const double top = v(y0, x0) * (1 - tx) + v(y0, x0 + 1) * tx;
    const double bottom = v(y0 + 1, x0) * (1 - tx) + v(y0 + 1, x0 + 1) * tx;
    return top * (1 - ty) + bottom * ty;
}
vector<Building> decodePlateau(Span bytes) {
    return unpack(bytes, {}, Geoid{});
}
vector<Building> decodePlateau(Span bytes, const std::array<double, 16>& matrix, const Geoid& geoid) {
    return unpack(bytes, MatrixD{matrix}, geoid);
}
namespace {
vector<float> demSamples(Span bytes) {
    auto image = decodeImage(bytes);
    if (image.width != 256 || image.height != 256)
        throw std::runtime_error("Invalid DEM tile");
    vector<float> samples;
    samples.reserve(65536);
    for (size_t i = 0; i < image.rgba.size(); i += 4) {
        int v = (image.rgba[i] << 16) | (image.rgba[i + 1] << 8) | image.rgba[i + 2];
        if (v >= 0x800000)
            v -= 0x1000000;
        samples.push_back(v < -2500 || v > 100000 ? std::numeric_limits<float>::quiet_NaN() : v * 0.01f);
    }
    return samples;
}
} // namespace
DEM decodeTerrain(Tile tile, Span bytes) {
    DEM dem{tile, demSamples(bytes)};
    dem.fillBlanks();
    return dem;
}
vector<float> decodeFarTerrain(Span bytes) {
    if (bytes.empty())
        return vector<float>(65536, std::numeric_limits<float>::quiet_NaN());
    return demSamples(bytes);
}
void DEM::fillBlanks() {
    constexpr int size = 256;
    if (samples.size() != size * size)
        throw std::invalid_argument("Invalid DEM sample count");
    vector<int> missing;
    for (int i = 0; i < size * size; ++i)
        if (!std::isfinite(samples[i]))
            missing.push_back(i);
    vector<std::pair<int, float>> next;
    for (int pass = 0; pass < rules::BLANK_REACH && !missing.empty(); ++pass) {
        next.clear();
        size_t remaining = 0;
        for (int id : missing) {
            const int x = id % size, y = id / size;
            double total = 0;
            int n = 0;
            for (int j = std::max(y - 1, 0); j <= std::min(y + 1, size - 1); ++j)
                for (int i = std::max(x - 1, 0); i <= std::min(x + 1, size - 1); ++i) {
                    const float h = samples[j * size + i];
                    if (std::isfinite(h)) {
                        total += h;
                        ++n;
                    }
                }
            if (n)
                next.emplace_back(id, float(total / n));
            else
                missing[remaining++] = id;
        }
        if (next.empty())
            break;
        // Writing inside the scan would spread the first bank all the way
        // across a river in one direction, but only one pixel in the other.
        for (auto [id, h] : next)
            samples[id] = h;
        missing.resize(remaining);
    }
    for (int id : missing)
        samples[id] = 0;
}
float DEM::height(Point p) const {
    const auto a = tile.point(), b = tile.point(1, 1);
    const float x = clamp((p.x - a.x) / (b.x - a.x) * 256 - 0.5f, 0.f, 255.f);
    const float z = clamp((p.z - a.z) / (b.z - a.z) * 256 - 0.5f, 0.f, 255.f);
    const int i = std::min(int(x), 254), j = std::min(int(z), 254);
    auto row = [&](int offset) { return mix(samples[offset + i], samples[offset + i + 1], x - i); };
    return mix(row(j * 256), row((j + 1) * 256), z - j);
}
float Survey::height(Point p) const {
    if (terrain.empty())
        return 0;
    const auto tile = Tile::at(p, 15);
    for (const auto& t : terrain)
        if (t->tile == tile)
            return t->height(p);
    float best = 1e8f;
    const DEM* chosen = nullptr;
    for (const auto& t : terrain) {
        const auto d = squared(t->tile.point(.5, .5) - p);
        if (d < best) {
            chosen = t.get();
            best = d;
        }
    }
    return chosen ? chosen->height(p) : 0;
}
int Survey::buildingCount() const {
    int count = 0;
    for (const auto& tile : models)
        count += int(tile->size());
    return count;
}
} // namespace tokyo
