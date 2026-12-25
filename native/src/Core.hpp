#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <numbers>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace tokyo {
namespace fs = std::filesystem;
using Bytes = std::vector<uint8_t>;
using std::clamp;
using std::string;
using std::vector;
constexpr float pi = std::numbers::pi_v<float>;
constexpr double rad = std::numbers::pi / 180.0;
// The camera's vertical field of view by default (°, Camera::fov), which the far skyline refines for.
constexpr float cameraFov = 56;
constexpr double startLat = 35.68075, startLon = 139.76345;
// The City is rebuilt round a point ahead of the car once the car is this far from its centre (m,
// Platform.cpp), so whatever is drawn round the centre must reach this much past what it plans.
constexpr float recentreDistance = 238;
// The new centre is put this far ahead of the car at most (m, three seconds at its speed, Platform.cpp).
constexpr float recentreLead = 84;
// How far round the City's centre street furniture is planned (m): the street trees and the 電柱.
constexpr float furnitureRadius = 710;

struct Point {
    float x = 0, z = 0;
    Point operator+(Point b) const { return {x + b.x, z + b.z}; }
    Point operator-(Point b) const { return {x - b.x, z - b.z}; }
    Point operator-() const { return {-x, -z}; }
    Point operator*(float f) const { return {x * f, z * f}; }
    Point operator/(float f) const { return {x / f, z / f}; }
    Point& operator+=(Point b) { return *this = *this + b; }
    bool operator==(const Point& b) const = default;
};
inline float dot(Point a, Point b) {
    return a.x * b.x + a.z * b.z;
}
inline float cross(Point a, Point b) {
    return a.x * b.z - a.z * b.x;
}
inline float squared(Point a) {
    return dot(a, a);
}
inline float length(Point a) {
    return std::sqrt(squared(a));
}
inline float distance(Point a, Point b) {
    return length(a - b);
}
inline Point unit(Point a) {
    return a / std::max(length(a), 1e-6f);
}
inline Point left(Point dir) {
    return {dir.z, -dir.x};
}
inline Point heading(float yaw) {
    return {std::sin(yaw), std::cos(yaw)};
}
inline float yawOf(Point dir) {
    return std::atan2(dir.x, dir.z);
}
inline float angleDelta(float a, float b) {
    return std::remainder(b - a, 2 * pi);
}
inline float mix(float a, float b, float t) {
    return a + (b - a) * t;
}
inline Point mix(Point a, Point b, float t) {
    return a + (b - a) * t;
}
inline float saturate(float v) {
    return clamp(v, 0.f, 1.f);
}
inline float fraction(Point p, Point a, Point b) {
    return saturate(dot(p - a, b - a) / std::max(squared(b - a), 1e-6f));
}
inline Point nearest(Point p, Point a, Point b) {
    return mix(a, b, fraction(p, a, b));
}
inline float approach(float a, float b, float dt, float rate) {
    return mix(a, b, 1 - std::exp(-rate * dt));
}

struct Geo {
    double lon, lat;
};
// A common projection keeps the metres used by traffic, meshes and road searches identical across tiles.
inline Point project(double lon, double lat) {
    const double north = (lat - startLat) * 110946.0;
    return {float((lon - startLon) * 111319.490793 * std::cos(lat * rad) /
                  std::sqrt(1 - 0.00669438 * std::pow(std::sin(lat * rad), 2))),
            float(-north)};
}
inline Geo unproject(Point p) {
    const double lat = startLat - p.z / 110946.;
    return {startLon + p.x * std::sqrt(1 - 0.00669438 * std::pow(std::sin(lat * rad), 2)) /
                           (111319.490793 * std::cos(lat * rad)),
            lat};
}
struct Tile {
    int x = 0, y = 0, zoom = 16;
    static Tile at(Point p, int z = 16) {
        const auto [lon, lat] = unproject(p);
        const double scale = 1 << z;
        return {int((lon + 180) / 360 * scale),
                int((1 - std::asinh(std::tan(lat * rad)) / std::numbers::pi) * scale / 2), z};
    }
    Point point(double u = 0, double v = 0) const {
        const double n = 1 << zoom;
        return project((x + u) / n * 360 - 180,
                       std::atan(std::sinh(std::numbers::pi * (1 - 2 * (y + v) / n))) / rad);
    }
    string key() const { return std::to_string(x) + "-" + std::to_string(y); }
    string url() const { return std::to_string(zoom) + "/" + std::to_string(x) + "/" + std::to_string(y); }
    Tile offset(int dx, int dy) const { return {x + dx, y + dy, zoom}; }
    bool operator==(const Tile&) const = default;
};

struct Box {
    Point lo{1e8f, 1e8f}, hi{-1e8f, -1e8f};
    void add(Point p) {
        lo = {std::min(lo.x, p.x), std::min(lo.z, p.z)};
        hi = {std::max(hi.x, p.x), std::max(hi.z, p.z)};
    }
    bool contains(Point p, float pad = 0) const {
        return p.x >= lo.x - pad && p.x <= hi.x + pad && p.z >= lo.z - pad && p.z <= hi.z + pad;
    }
    Point center() const { return (lo + hi) * 0.5f; }
    float gap(Point p) const { return distance(p, {clamp(p.x, lo.x, hi.x), clamp(p.z, lo.z, hi.z)}); }
};
using Ring = vector<Point>;
inline Box bounds(const Ring& ring) {
    Box b;
    for (auto p : ring)
        b.add(p);
    return b;
}
inline bool inside(Point p, const Ring& ring) {
    bool in = false;
    for (size_t i = 0, j = ring.size() - 1; i < ring.size(); j = i++) {
        const Point a = ring[j], b = ring[i];
        const bool crosses =
            (a.z > p.z) != (b.z > p.z) && p.x < a.x + (b.x - a.x) * (p.z - a.z) / (b.z - a.z);
        in ^= crosses;
    }
    return in;
}

inline uint32_t hash32(uint32_t v) {
    v ^= v >> 16;
    v *= 0x7feb352d;
    v ^= v >> 15;
    v *= 0x846ca68b;
    return v ^ (v >> 16);
}
inline uint32_t seedAt(Point p) {
    return hash32(uint32_t(int(std::round(p.x * 4))) * 73856093u ^
                  uint32_t(int(std::round(p.z * 4))) * 19349663u);
}
inline float random01(uint32_t v) {
    return float(hash32(v) >> 8) * (1.f / 16777216.f);
}
inline uint64_t packedKey(int x, int y) {
    return (uint64_t(uint32_t(x)) << 32) | uint32_t(y);
}

// Lines span several grid cells. The caller can visit the same id twice in a radius search.
class Grid {
    float size;
    std::unordered_map<uint64_t, vector<int>> cells;
    int cell(float x) const { return int(std::floor(x / size)); }

  public:
    explicit Grid(float s = 40) : size(s) {}
    void add(int id, Point a, Point b) {
        for (int y = cell(std::min(a.z, b.z)); y <= cell(std::max(a.z, b.z)); y++)
            for (int x = cell(std::min(a.x, b.x)); x <= cell(std::max(a.x, b.x)); x++)
                cells[packedKey(x, y)].push_back(id);
    }
    template <class F> void visit(Point p, float r, F f) const {
        for (int y = cell(p.z - r); y <= cell(p.z + r); y++)
            for (int x = cell(p.x - r); x <= cell(p.x + r); x++) {
                const auto it = cells.find(packedKey(x, y));
                if (it == cells.end())
                    continue;
                for (int id : it->second)
                    f(id);
            }
    }
};

inline Bytes readBytes(const fs::path& file) {
    std::ifstream stream(file, std::ios::binary | std::ios::ate);
    if (!stream)
        throw std::runtime_error("読み込めません " + file.string());
    const auto n = stream.tellg();
    if (n < 0 || n > 256 * 1024 * 1024)
        throw std::runtime_error("Invalid file size " + file.string());
    Bytes data(static_cast<size_t>(n));
    stream.seekg(0);
    if (!stream.read(reinterpret_cast<char*>(data.data()), n))
        throw std::runtime_error("Short read " + file.string());
    return data;
}
template <typename T> T readLE(std::span<const uint8_t> bytes, size_t pos) {
    if (pos > bytes.size() || sizeof(T) > bytes.size() - pos)
        throw std::runtime_error("Truncated binary data");
    T value;
    std::memcpy(&value, bytes.data() + pos, sizeof(T));
    return value;
}
struct Picture {
    int width = 0, height = 0;
    Bytes rgba;
    explicit operator bool() const { return width > 0 && height > 0 && !rgba.empty(); }
};
Picture decodeImage(std::span<const uint8_t> data, int side = 0);
// The region `px` (x, y from the top left, width, height) of a picture, drawn over `side` × `side`.
Picture cropImage(const Picture& image, const std::array<int, 4>& px, int side);
// The picture as a PNG, or as a JPEG at `quality` (0 to 1, as canvas.toDataURL's; ImageIO's own without).
Bytes encodeImage(const Picture& image, bool jpeg, std::optional<float> quality = {});
bool isJpeg(const fs::path& file);
// The bytes under the name at once, through a temporary file beside it: a crash mid-write leaves no half
// file there. Its folder is made.
void writeWhole(const fs::path& file, std::span<const uint8_t> bytes);
// Encoded by its name's extension (.jpg, else PNG) and written.
void writeImage(const fs::path& file, const Picture& image);
// The picture stretched over width × height, smoothly resampled (a canvas's drawImage into another size).
Picture scaledImage(const Picture& image, int width, int height);
// Tiles drawn on one picture, n × n of `side` pixels, tile i + j·n at column i and row j from the top left,
// each over `backing` (source over, as a canvas's drawImage). `holes` counts the tiles with no bytes or that
// do not decode, which leave the backing.
Picture tileMosaic(std::span<const Bytes> tiles, int n, int side, std::array<uint8_t, 3> backing, int& holes);
} // namespace tokyo
