#include "FarGround.hpp"
#include "City.hpp"

namespace tokyo::far {
namespace {
namespace rule = rules::far;
constexpr int pixels = photoSize;
constexpr float curve = float(.5 / rule::EARTH_M);
float ease(float x, float from, float full) {
    const float t = saturate((x - from) / (full - from));
    return t * t * (3 - 2 * t);
}
// A place in the ring's tiles, from the north-west corner's.
struct GridPlace {
    double x, y;
};
GridPlace gridPlace(Tile middle, Point p) {
    const auto [lon, lat] = unproject(p);
    const double scale = 1 << middle.zoom;
    return {(lon + 180) / 360 * scale - (middle.x - FarGround::ring),
            (1 - std::asinh(std::tan(lat * rad)) / std::numbers::pi) * scale / 2 -
                (middle.y - FarGround::ring)};
}
Point vertexPlace(Tile middle, int i, int j) {
    const Tile corner = middle.offset(-FarGround::ring, -FarGround::ring);
    return corner.point(double(i) / FarGround::segments, double(j) / FarGround::segments);
}
// A linear colour as the photos hold it.
uint8_t encoded(float c) {
    const float v = c <= .0031308f ? c * 12.92f : 1.055f * std::pow(c, 1 / 2.4f) - .055f;
    return uint8_t(std::lround(saturate(v) * 255));
}
size_t at(int i, int j) {
    return size_t(j) * FarGround::line + size_t(i);
}
} // namespace

Picture halved(const Picture& photo) {
    static const auto linear = [] {
        std::array<float, 256> table{};
        for (int i = 0; i < 256; ++i) {
            const float c = float(i) / 255;
            table[size_t(i)] = c <= .04045f ? c / 12.92f : std::pow((c + .055f) / 1.055f, 2.4f);
        }
        return table;
    }();
    Picture half{std::max(1, photo.width / 2), std::max(1, photo.height / 2), {}};
    half.rgba.resize(size_t(half.width) * half.height * 4);
    for (int y = 0; y < half.height; ++y)
        for (int x = 0; x < half.width; ++x)
            for (int c = 0; c < 4; ++c) {
                float sum = 0;
                for (int k = 0; k < 4; ++k) {
                    const int sx = std::min(photo.width - 1, x * 2 + (k & 1)),
                              sy = std::min(photo.height - 1, y * 2 + (k >> 1));
                    sum += linear[photo.rgba[(size_t(sy) * photo.width + size_t(sx)) * 4 + size_t(c)]];
                }
                half.rgba[(size_t(y) * half.width + size_t(x)) * 4 + size_t(c)] =
                    c == 3 ? 255 : encoded(sum / 4);
            }
    return half;
}

FarSample sampleDem(const vector<float>& tile, double px, double py, const vector<float>* east,
                    const vector<float>* south, const vector<float>* southEast) {
    const double x = std::max(0., px), y = std::max(0., py);
    const int x0 = int(std::floor(x)), y0 = int(std::floor(y));
    const float tx = float(x - x0), ty = float(y - y0);
    const auto read = [&](int i, int j) {
        const bool pastEast = i >= pixels, pastSouth = j >= pixels;
        const auto* source = pastEast && pastSouth ? southEast : pastEast ? east : pastSouth ? south : &tile;
        if (source)
            return (*source)[size_t(j % pixels) * pixels + size_t(i % pixels)];
        return tile[size_t(std::min(pixels - 1, j)) * pixels + size_t(std::min(pixels - 1, i))];
    };
    FarSample out;
    for (int k = 0; k < 4; ++k) {
        const int right = k & 1, down = k >> 1;
        const float share = (right ? tx : 1 - tx) * (down ? ty : 1 - ty);
        const float height = read(x0 + right, y0 + down);
        const bool isSea = !std::isfinite(height);
        out.sea += isSea ? share : 0;
        out.height += (isSea ? rule::SEA_LEVEL : height) * share;
    }
    // Mostly sea: at the sea's level, so the shore does not stand up out of it.
    if (out.sea > .5f)
        out.height = rule::SEA_LEVEL;
    return out;
}

size_t FarGround::bytes() const {
    size_t total = vertices.size() * sizeof(GroundVertex) + indices.size() * sizeof(uint32_t);
    return total + photo.rgba.size();
}
template <class At> std::optional<float> FarGround::interpolate(Point p, At value) const {
    const auto place = gridPlace(middle, p);
    const double gx = place.x * segments, gy = place.y * segments;
    const bool outside = gx < 0 || gy < 0 || gx > line - 1 || gy > line - 1;
    if (outside)
        return std::nullopt;
    const int i = std::min(line - 2, int(gx)), j = std::min(line - 2, int(gy));
    const float u = float(gx - i), v = float(gy - j);
    const auto corner = [&](int di, int dj) { return value(i + di, j + dj); };
    // The cell's two triangles, cut from the north-east corner to the south-west (farGround.ts).
    const bool northWest = u + v <= 1;
    if (northWest) {
        const float origin = corner(0, 0);
        return origin + u * (corner(1, 0) - origin) + v * (corner(0, 1) - origin);
    }
    const float origin = corner(1, 1);
    return origin + (1 - u) * (corner(0, 1) - origin) + (1 - v) * (corner(1, 0) - origin);
}
bool FarGround::serves(Point p) const {
    const auto place = gridPlace(middle, p);
    const double stay = STAY_M / double(tileWidth(middle.zoom));
    const auto within = [&](double at) { return at >= ring - stay && at <= ring + 1 + stay; };
    return within(place.x) && within(place.y);
}
std::optional<float> FarGround::heightAt(Point p) const {
    return interpolate(p, [&](int i, int j) { return heights[at(i, j)]; });
}
float FarGround::raisedAt(Point p, Point centre) const {
    return interpolate(p,
                       [&](int i, int j) {
                           return carpetShare(distance(vertexPlace(middle, i, j), centre)) *
                                  landShare(seas[at(i, j)]);
                       })
        .value_or(0);
}
float FarGround::drawnAt(Point p, Point centre) const {
    return heightAt(p).value_or(rule::SEA_LEVEL) + rule::CARPET * raisedAt(p, centre);
}

vector<Tile> heightTiles(Tile middle) {
    vector<Tile> tiles;
    for (int y = -FarGround::ring; y <= FarGround::ring + 1; ++y)
        for (int x = -FarGround::ring; x <= FarGround::ring + 1; ++x)
            tiles.push_back(middle.offset(x, y));
    return tiles;
}
vector<Tile> photoTiles(Tile middle) {
    vector<Tile> tiles;
    for (int y = -FarGround::ring; y <= FarGround::ring; ++y)
        for (int x = -FarGround::ring; x <= FarGround::ring; ++x)
            tiles.push_back(middle.offset(x, y));
    return tiles;
}

std::shared_ptr<const FarGround> buildFarGround(Tile middle, const HeightsOf& heightsOf,
                                                const PhotoOf& photoOf) {
    constexpr int ring = FarGround::ring, side = FarGround::side, segments = FarGround::segments,
                  line = FarGround::line;
    for (const auto& tile : photoTiles(middle))
        if (!heightsOf(tile))
            return nullptr;
    auto ground = std::make_shared<FarGround>();
    ground->middle = middle;
    ground->heights.resize(size_t(line) * line);
    ground->seas.resize(size_t(line) * line);
    vector<Point> places(size_t(line) * line);
    for (int j = 0; j < line; ++j)
        for (int i = 0; i < line; ++i) {
            // The last line belongs to the ring's last tile, whose edge reads past it.
            const int tx = std::min(side - 1, i / segments), ty = std::min(side - 1, j / segments);
            const Tile tile = middle.offset(tx - ring, ty - ring);
            const double px = double(i - tx * segments) / segments * pixels,
                         py = double(j - ty * segments) / segments * pixels;
            const auto sample = sampleDem(*heightsOf(tile), px, py, heightsOf(tile.offset(1, 0)),
                                          heightsOf(tile.offset(0, 1)), heightsOf(tile.offset(1, 1)));
            ground->heights[at(i, j)] = sample.height;
            ground->seas[at(i, j)] = sample.sea;
            places[at(i, j)] = vertexPlace(middle, i, j);
        }
    // Slopes across the whole ring. Why not each tile's own as the Web's computeVertexNormals: a tile's
    // edge then leans by its inner side alone, and the light breaks along the seam.
    const auto normalAt = [&](int i, int j) {
        const int west = std::max(0, i - 1), east = std::min(line - 1, i + 1);
        const int north = std::max(0, j - 1), south = std::min(line - 1, j + 1);
        const auto& h = ground->heights;
        const float alongX =
            (h[at(east, j)] - h[at(west, j)]) / std::max(1.f, places[at(east, j)].x - places[at(west, j)].x);
        const float alongZ = (h[at(i, south)] - h[at(i, north)]) /
                             std::max(1.f, places[at(i, south)].z - places[at(i, north)].z);
        const float size = std::sqrt(alongX * alongX + alongZ * alongZ + 1);
        return std::array{-alongX / size, 1 / size, -alongZ / size};
    };
    constexpr int across = side * pixels, edge = segments + 1;
    std::array<uint8_t, 4> grey{0, 0, 0, 255};
    for (size_t c = 0; c < 3; ++c)
        grey[c] = encoded(rule::GROUND_GREY[c]);
    ground->photo = {across, across, Bytes(size_t(across) * across * 4)};
    ground->vertices.reserve(size_t(side) * side * edge * edge);
    ground->indices.reserve(size_t(side) * side * segments * segments * 6);
    for (int ty = 0; ty < side; ++ty)
        for (int tx = 0; tx < side; ++tx) {
            const auto photo = photoOf(middle.offset(tx - ring, ty - ring));
            const bool usable = photo.width == pixels && photo.height == pixels;
            ground->photos += usable ? 1 : 0;
            for (int y = 0; y < pixels; ++y) {
                auto row = ground->photo.rgba.begin() +
                           ((ptrdiff_t(ty) * pixels + y) * across + ptrdiff_t(tx) * pixels) * 4;
                if (usable)
                    std::copy_n(photo.rgba.begin() + ptrdiff_t(y) * pixels * 4, pixels * 4, row);
                else
                    for (int x = 0; x < pixels; ++x)
                        row = std::copy(grey.begin(), grey.end(), row);
            }
            const auto first = uint32_t(ground->vertices.size());
            for (int j = 0; j < edge; ++j)
                for (int i = 0; i < edge; ++i) {
                    const int gi = tx * segments + i, gj = ty * segments + j;
                    const auto n = normalAt(gi, gj);
                    const auto p = places[at(gi, gj)];
                    ground->vertices.push_back({p.x, ground->heights[at(gi, gj)], p.z,
                                                ground->seas[at(gi, gj)], n[0], n[1], n[2],
                                                float(gi) / (line - 1), float(gj) / (line - 1)});
                }
            for (int j = 0; j < segments; ++j)
                for (int i = 0; i < segments; ++i) {
                    const uint32_t a = first + uint32_t(j * edge + i), b = a + 1, c = a + edge;
                    ground->indices.insert(ground->indices.end(), {a, c, b, b, c, c + 1});
                }
        }
    return ground;
}

float landShare(float sea) {
    return 1 - ease(sea, rule::GROUND_seaFrom, rule::GROUND_seaFull);
}
// The carpet starts where the city's own buildings end, round its centre. Why not round the player as the
// Web's: the Web loads buildings round the player, the Mac round each city's centre.
float carpetFrom() {
    return City::radius;
}
float carpetShare(float fromCentre) {
    return ease(fromCentre, carpetFrom(), carpetFrom() + rule::CARPET_RAMP);
}
float curveDrop(float away) {
    return away * away * curve;
}
float tileWidth(int zoom) {
    return float(rule::EQUATOR_M / double(1 << zoom) * std::cos(rule::REACH_LAT * rad));
}
float hazeReach() {
    return float(rule::GROUND_RING) * tileWidth(rule::GROUND_ZOOM);
}

std::shared_ptr<const FarGround> patternGround(Point centre) {
    const Tile middle = Tile::at(centre, rule::GROUND_ZOOM);
    std::unordered_map<string, vector<float>> tiles;
    for (const auto& tile : heightTiles(middle)) {
        auto& samples = tiles[tile.key()];
        samples.reserve(size_t(pixels) * pixels);
        for (int y = 0; y < pixels; ++y)
            for (int x = 0; x < pixels; ++x) {
                const auto p = tile.point(double(x) / pixels, double(y) / pixels) - centre;
                const bool bay = p.x > 4000 && p.z > 3000;
                const float hills = 6 + 5 * std::sin(p.x / 1700) * std::cos(p.z / 2300);
                const float mountains = 700 * ease(-p.x, 18000, 34000);
                samples.push_back(bay ? std::numeric_limits<float>::quiet_NaN() : hills + mountains);
            }
    }
    const auto photo = [](Tile) {
        Picture picture{pixels, pixels, Bytes(size_t(pixels) * pixels * 4)};
        for (int y = 0; y < pixels; ++y)
            for (int x = 0; x < pixels; ++x) {
                const bool park = (x / 16 + y / 16) % 7 == 0;
                const auto shade = uint8_t(96 + random01(uint32_t(x / 4 + y / 4 * 64)) * 90);
                auto* texel = picture.rgba.data() + (size_t(y) * pixels + size_t(x)) * 4;
                texel[0] = park ? 52 : shade;
                texel[1] = park ? 96 : shade;
                texel[2] = park ? 40 : shade;
                texel[3] = 255;
            }
        return picture;
    };
    return buildFarGround(
        middle,
        [&](Tile tile) {
            const auto found = tiles.find(tile.key());
            return found == tiles.end() ? nullptr : &found->second;
        },
        photo);
}
} // namespace tokyo::far
