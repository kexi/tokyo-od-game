#pragma once
#include "City.hpp"
#include "Models.hpp"
#include <deque>
#include <map>
#include <memory_resource>

namespace tokyo {
enum Surface : uint32_t {
    Matte,
    Asphalt,
    PaintLine,
    Concrete,
    Wall,
    Glass,
    BodyPaint,
    HeadLight,
    TailLight,
    Water,
    Grass,
    Foliage,
    Sign,
    Light,
    Pavement,
    Mark,
    BlinkerL,
    BlinkerR,
    ReverseLight,
    RoadLight,
    Roof,
    Rail,
    Brick,
    Indicator,
    Clothing,
    Dashboard,
    Shadow,
    Guide,
    Kerbstone,
    TactileDots,
    TactileBars,
    Cabin,
    Instrument,
    TurnLeft,
    TurnRight,
    BeamLamp,
    ParkLamp,
    InteriorMirror
};
struct Vertex {
    F3 p, normal;
    F4 color;
    F2 uv;
    uint32_t kind, texture;
};
static_assert(sizeof(Vertex) == 64);
struct Object {
    Mat transform = matrix_identity_float4x4;
    F4 tint{1, 1, 1, 1};
    F4 lights{};
};
static_assert(sizeof(Object) == 96);
inline F4 rgb(unsigned c, float a = 1) {
    return {float((c >> 16) & 255) / 255, float((c >> 8) & 255) / 255, float(c & 255) / 255, a};
}
inline Mat pose(Point p, float y, float angle) {
    return simd_mul(translate(xyz(p, y)), yaw(angle));
}
inline Mat resize(Mat m, float x, float y, float z) {
    return simd_mul(m, scale(F3{x, y, z}));
}

struct Mesh {
    vector<Vertex> vertices;
    vector<uint32_t> indices;
    bool empty() const { return indices.empty(); }
    void tri(F3 a, F3 b, F3 c, F4 tint, uint32_t kind, F3 normal = {}, uint32_t texture = 0);
    void quad(F3 a, F3 b, F3 c, F3 d, F4 tint, uint32_t kind, F3 normal = {}, uint32_t texture = 0,
              F2 uvScale = F2{1, 1});
    void box(F3 base, Point forward, float w, float h, float len, F4 tint, uint32_t kind);
    void pole(F3 a, F3 b, float r, F4 tint, uint32_t kind = Matte, int sides = 8);
    void strip(Point a, Point b, float ya, float yb, float w, F4 color, uint32_t type, uint32_t texture = 0);
};
void drawUnderpass(Mesh& mesh, const City& city, const Road& r, int asphalt, float distance);
struct Joint {
    string name;
    Mat origin;
    float gain;
};
struct Lens {
    F3 offset{};
    F4 color{};
};
struct SignalModel {
    std::array<Lens, 3> lenses{};
    float height = 0, scale = 1, offset = 0, hang = 0;
};
struct Materials {
    SignalModel vehicle, walking;
    Mesh panel;
    uint32_t firstGuide = 0;
    vector<Joint> joints;
    std::map<string, int> ids;
    int find(const string& file) const {
        auto it = ids.find(file);
        return it == ids.end() ? 0 : it->second;
    }
};
struct Assets {
    explicit Assets(const Catalog& catalog);
    std::map<string, Mesh> models;
    vector<Picture> images;
    Materials textures;
    int addImage(const string& name, std::span<const uint8_t> data);
};
struct Placement {
    string model;
    Object object;
    Point p;
    float radius, range;
};
struct Chunk {
    Mesh mesh;
    Point center;
    float radius = 0, range = 0;
};
struct MountedHead {
    Mat transform;
    Point base, dir;
    int controller, source;
    bool pedestrian;
};
struct StreetPost {
    Point p, facing;
    float foot, top;
    string kind;
};
struct Scene {
    vector<StreetPost> posts;
    vector<GuideBoard> guides;
    vector<Bytes> guideImages;
    vector<TactileBlock> tactile;
    vector<MountedHead> signals;
    // Adding a road sign can allocate a new chunk while its street is still being built.
    std::deque<Chunk> chunks;
    vector<Placement> props;
    vector<F4> lamps;
    Point skyCenter;
    Bytes coverage;
    enum class Usage { Render, Inspect };
    Scene(const City& city, const Catalog& catalog, const Materials& textures, Usage usage = Usage::Render);
    void prepareLighting(const City& city, const Catalog& catalog);
};
struct Pose {
    Point p{};
    float height = 0, yaw = 0, steer = 0, roll = 0, pitch = 0, spin = 0;
    F4 tint = rgb(0x1965db), lights{};
    string model = "car";
};
struct WalkerPose {
    Point p;
    float height, yaw, stride, scale;
    F4 tint;
    string model = "human";
};
struct Camera {
    F3 eye{}, target{};
    float fov = 56;
};
struct Frame {
    Camera camera;
    Pose car;
    vector<Pose> traffic;
    vector<WalkerPose> walkers;
    float hour = 13.5f, rain = 0, clock = 0, speed = 0, exposure = 1;
    bool showCar = true, cockpit = false, headlights = false, sheltered = false;
    int wipers = 0, indicator = 0;
    float sweep = 0, rpm = 0, fuel = 1, temperature = 0;
    bool handbrake = false;
    vector<Mat> arrows;
    std::optional<Point> destination;
};
class Instances {
    std::pmr::memory_resource* memory;
    std::map<string, std::pmr::vector<Object>> groups;

  public:
    explicit Instances(std::pmr::memory_resource* storage = std::pmr::get_default_resource())
        : memory(storage) {}
    auto& operator[](const string& key) { return groups.try_emplace(key, memory).first->second; }
    auto begin() const { return groups.begin(); }
    auto end() const { return groups.end(); }
    void clear() {
        for (auto& [key, group] : groups)
            group.clear();
    }
    size_t size() const {
        return std::count_if(begin(), end(), [](const auto& item) { return !item.second.empty(); });
    }
};
void objectsFor(Instances& objects, const Scene& scene, const City& city, const Frame& frame,
                const Materials& materials);
} // namespace tokyo
