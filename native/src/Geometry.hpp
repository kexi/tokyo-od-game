#pragma once
#include "Cabin.hpp"
#include "CharmRig.hpp"
#include "City.hpp"
#include "FarGround.hpp"
#include "FarSkyline.hpp"
#include "GraphicsRules.hpp"
#include "Models.hpp"
#include "OpticsRules.hpp"
#include "PhysicsRules.hpp"
#include "Surface.hpp"
#include <deque>
#include <map>
#include <memory_resource>

namespace tokyo {
class RainSim;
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
// A part standing at `p` (height `y`) for the traffic going along `travel`: its model's +Z back at that
// traffic and +X to the right of it, as the guide boards' (GuideArt.cpp) and the オービス's (orbis.ts basis).
inline Mat facingTraffic(Point p, float y, Point travel) {
    return pose(p, y, yawOf(-travel));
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
    // A wire from a to b sagging `sag` at its middle (a parabola), cut into `pieces`: (pieces + 1) pairs
    // of vertices on its centreline, each carrying the tangent as its normal and ± the radius in uv.x,
    // which the shader pushes apart across the view (Drive.metal stretchWire).
    void wire(F3 a, F3 b, float radius, float sag, F4 tint, int pieces);
};
void drawUnderpass(Mesh& mesh, const City& city, const Road& r, int asphalt, float distance);
struct Joint {
    string name;
    Mat origin;
    float gain;
};
struct Materials {
    SignalModel vehicle, walking;
    Mesh panel, areaBoard;
    uint32_t firstGuide = 0;
    vector<Joint> joints;
    // Where a part turns on its model (a node's own translation, which the part was imported without): the
    // helicopter's rotors and searchlight (Assets.cpp).
    std::map<string, F3> pivots;
    // Read with the cockpit model so both renderers place the windshield where its mesh is drawn.
    CabinLayout cabin;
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

  private:
    int addImage(const string& name, Picture picture);
    static void loadStageThree(Assets& assets, const fs::path& root);
};
// ミラーの飾り's models by charm::Kind: mirror_charms.glb's two charms, and one piece of each cord
// (radius 1, from the origin 1 down −Y) that cordPieces lays along the curve.
inline constexpr std::array<const char*, 2> charmModels{"charmPlush", "charmOmamori"};
inline constexpr std::array<const char*, 2> cordModels{"charmCordPlush", "charmCordOmamori"};
// Drawn from the driver's seat alone, the view it belongs to: the cockpit, its moving parts and ミラーの飾り.
// They cast no shadow into the street and the rear-view mirror does not show them. One answer for both
// renderers.
bool cabinModel(const string& key, const Materials& materials);
struct Placement {
    string model;
    Object object;
    Point p;
    float radius, range;
    // Drawn only from this far off: the far model of something whose near parts end there.
    float from = 0;
    // A street tree's kind and its own number in [0, 1), for its leaves through the year.
    std::optional<season::TreeKind> tree = std::nullopt;
    float look = 0;
    // The road an added row was planted beside (City::graph.roads), -1 for a surveyed tree. Read only
    // by the checks (one species a street); why kept on the prop: the road is known only while planting.
    int row = -1;
    const string& modelAt(float hour) const;
};
struct Chunk {
    Mesh mesh;
    Point center;
    float radius = 0, range = 0;
};
// The 屋上の設備 of one part in one 144 m cell (Rooftops.cpp), each an instance of the part's model. Why
// not a Placement each: objectsFor walks every prop every frame and looks its model up in a map, and a
// town has ten thousand and more of these; a batch is looked up once and passed whole when out of reach.
// Why not baked into the chunks as the buildings are: 24 to 280 triangles a part, some 440,000 over
// 銀座, at 64 bytes a vertex (knowledge/rooftops.md).
struct RoofBatch {
    rooftop::Part part;
    string model;
    Point center;
    float radius = 0, reach = 0;
    vector<Object> objects;
};
struct MountedHead {
    Mat transform;
    Point base, dir;
    int controller, source;
    bool pedestrian;
};
struct Scene {
    vector<Bytes> guideImages;
    Ring mapSites;
    vector<TactileBlock> tactile;
    vector<MountedHead> signals;
    // Adding a road sign can allocate a new chunk while its street is still being built.
    std::deque<Chunk> chunks;
    vector<Placement> props;
    vector<RoofBatch> rooftops;
    vector<F4> lamps;
    // Street trees planted, and surveyed ones in reach left out for want of a model.
    int trees = 0, treesWithoutModel = 0;
    Point skyCenter;
    Bytes coverage;
    // The far traffic's lights' slots round the city's centre, laid with the lighting.
    // The ground beyond the city's own to the horizon, or none (offline, a recording without it): the haze
    // then stays the old thick one, which hides where the city's ground ends.
    std::shared_ptr<const far::FarGround> farGround;
    // The far skyline (FarSkyline.hpp) and the indices of it this scene draws: none without the far ground,
    // whose thin haze it stands in (under the old thick fog it would be a wall of towers at the city's end).
    std::shared_ptr<const far::FarSkyline> farSkyline;
    vector<uint32_t> farSkylineShown;
    // Why once a scene rather than the Web's laying again every 600 m: the Mac builds the city and its
    // scene again within 300 m of the player, inside the REBUILD_M the slots reach past the lights' reach.
    far::Layout farLights;
    // Tells one scene from the next, even one built where an old one was freed (TreeDresses).
    uint64_t serial;
    enum class Usage { Render, Inspect };
    Scene(const City& city, const Catalog& catalog, const Materials& textures, Usage usage = Usage::Render,
          std::shared_ptr<const far::FarGround> ground = nullptr,
          std::shared_ptr<const far::FarSkyline> skyline = nullptr);
    void prepareLighting(const City& city, const Catalog& catalog);
};
struct Wheel {
    // Front right, front left, rear right, rear left, as in carBody.ts.
    static constexpr float axle = physics::wheelbase * .5f;
    static constexpr float rest = physics::wheelRadius - physics::rideHeight;
    static constexpr float supportRange = .45f;
    static constexpr std::array<Point, 4> hubs{{{-physics::halfTrack, axle},
                                                {physics::halfTrack, axle},
                                                {-physics::halfTrack, -axle},
                                                {physics::halfTrack, -axle}}};
    float steer = 0, spin = 0, compression = 0;
    bool operator==(const Wheel&) const = default;
};
struct Pose {
    Point p{};
    float height = 0, yaw = 0, steer = 0, roll = 0, pitch = 0;
    F4 tint = rgb(0x1965db), lights{};
    string model = "car";
    std::array<Wheel, 4> wheels{};
    Mat tilt() const { return simd_mul(rotate(pitch, F3{1, 0, 0}), rotate(roll, F3{0, 0, 1})); }
    // A car model's matrix at the ride height, as addCar draws it: the cockpit model, the driver's
    // eye and the windshield all ride this one matrix.
    Mat body() const { return simd_mul(pose(p, height + physics::rideHeight, yaw), tilt()); }
    F3 hub(size_t i) const {
        const auto offset = Wheel::hubs[i];
        return {offset.x, Wheel::rest + wheels[i].compression, offset.z};
    }
    void rollWheels(float along, float across, float turn, bool handbrake = false);
};
// The tint of a Light part that shows `colour` (0xRRGGBB) as the Web's unlit material does, whatever the
// hour (Assets.cpp).
F4 unlit(unsigned colour);
// How the Mac's walkers swing their limbs: the leg's turn at the top of its swing (rad), how far the cycle
// goes on per metre walked (rad), and the arm's share of the leg's turn, against it. The Mac's own: Why not
// the Web's gait.ts (the foot standing on the ground while the hip and knee follow): no Mac walker has it
// yet, and one walker of the other kind beside the pedestrians would stand out more than the swing does.
inline constexpr float walkSwing = .48f, walkPhasePerMetre = 5.15f, walkArmShare = .75f;
struct WalkerPose {
    Point p;
    float height, yaw, stride, scale;
    F4 tint;
    string model = "human";
    // An officer (model officer-<dress> or officer-rider, Assets.cpp) waving the light: the wave's baked
    // pose (pursuit::wavePose), -1 for none, and the light's glow (its PropLampX).
    int wave = -1;
    float glow = 0;
    // An officer of the roadside stop (pursuitScene.ts StopOfficer), or a 駐車監視員 (officer-warden, `tint`
    // their skin): walking in the baked pose `walk`
    // (pursuit::walkPose), -1 standing; standing, bent `lean` (rad) toward the window and `writing` the
    // ticket.
    int walk = -1;
    float lean = 0;
    bool writing = false;
    // Knocked down by the car (Traffic::Pedestrian::hurt): 0 standing to 1 lying.
    float fallen = 0;
};
// A model the game puts down whole (the 検問's cones, bar, board and lamps): its matrix, and the tint and
// lights an Object carries (a lamp's glow in lights.x, Drive.metal PropLampX).
struct Prop {
    string model;
    Mat transform = matrix_identity_float4x4;
    F4 tint{1, 1, 1, 1};
    F4 lights{};
    // Stuck on the player's car: drawn only where the frame shows it (a capture's own view may not).
    bool onCar = false;
};
// The police helicopter (pursuitScene.ts Heli): its body's matrix, how far each rotor has turned, what its
// searchlight is turned to (when lit) and its lamps' glows (PropLampX to W: the anti-collision beacon, the
// strobe, the navigation lamps, the searchlight's lens).
struct HeliPose {
    Mat body = matrix_identity_float4x4;
    float mainRotor = 0, tailRotor = 0;
    std::optional<F3> searchlight;
    F4 lights{};
};
struct Camera {
    F3 eye{}, target{};
    float fov = cameraFov;
    // Not always the world's +Y: the driver's seat passes the body's +Y so the horizon leans
    // with the car. Projection squares it to the line of sight, so it need not be exact.
    F3 up{0, 1, 0};
};
// 画質 rows the drawing reads per frame. A replay sets them anew from the settings of now (Game::frame).
struct Effects {
    int bloom = rules::optics::defaultBloom;     // index into rules::optics::bloomModes
    int motionBlur = rules::optics::defaultBlur; // index into rules::optics::blurModes
    int lensFlare = rules::optics::defaultFlare; // index into rules::optics::flareModes
    // 影: the sun's shadow map in texels, 0 for none (shadowMapSize of the 画質).
    int shadowMap = graphics::defaultShadowMap;
    // 空の映り込み, 夜の窓 and 雨の路面 as levels, 0 the plainest to 2 the fullest (surfaceLevel of the
    // 画質).
    int reflections = graphics::default_reflections;
    int windows = graphics::default_windows;
    int wetRoads = graphics::default_wetRoads;
};
struct Frame {
    Camera camera;
    Pose car;
    vector<Pose> traffic;
    vector<WalkerPose> walkers;
    float hour = 13.5f, rain = 0, clock = 0, speed = 0, exposure = 1;
    // The date's day of the year (season::dayOfYear), for the street trees' leaves.
    float day = season::dayOfYear(fixedDate);
    // Rain on the windshield in mm/h (Preferences::rainMmH): the drops on the glass take the Web's
    // rate, not the 0-1 factor above that the spray and the road sheen use.
    float rainMmH = 0;
    // The windshield's drops while フロントガラスの雨粒 is on, borrowed from the Game: a Frame is
    // copied into the replay's 240 frames, and 1000 drops and a 320 × 180 field each would not fit.
    // A replayed frame therefore shows the glass as it is now, which the replay does not step, and only
    // while the row is on now (Game::frame).
    const RainSim* glass = nullptr;
    // The tide in metres above the mean water level (Game::tideNow), for the tidal water.
    float tide = 0;
    bool showCar = true, cockpit = false, headlights = false, sheltered = false, dayOff = false;
    int wipers = 0, indicator = 0;
    // The wiper arms' swing, 0 parked to 1 at the top of the sweep (Driver::wiperSwing).
    float sweep = 0, rpm = 0, fuel = 1, temperature = 0;
    // How fast the view turns (rad/s), smoothed as motionBlur.ts smooths it (Game::tick), for the
    // blur's sideways smear. Kept in the frame so a capture and both renderers see the same value.
    float yawRate = 0;
    bool handbrake = false;
    // Whether this frame may blur at all: at the wheel on the road, not on foot, in a taxi, a replay
    // or a capture's own view (Web: isInCar, and blur.stop() for replays and photos).
    bool blurOn = false;
    // The share of the way the sun's reading moves towards this frame's measurement (optics::flareSettle,
    // lensFlare.ts's visibility). 1 writes the raw reading: a capture, a check, a frame of its own.
    float flareSettle = 1;
    // The far traffic's lights: phases, fill, how lit (Game::farLights). Zero lit draws none.
    far::FarFrame far;
    vector<Mat> arrows;
    // The bars of the 都市高速 entrances' ETC gates (entrance::barPose).
    vector<Mat> gateBars;
    // The 検問's pieces, the police helicopter and its searchlight's pool on the street (a lamp as
    // Scene::lamps holds them: the point it shines from and its power in w), kept in the replay with the
    // rest.
    vector<Prop> props;
    std::optional<HeliPose> heli;
    std::optional<F4> spotlight;
    // The オービス's strobes lit at this frame (Game::view), by device id and lane.
    vector<orbis::Flash> flashes;
    std::optional<Point> destination;
    Effects effects;
    // ミラーの飾り as the tick left them, in the car's frame (none outside a drive, or with なし).
    charm::CharmView charms;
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
// A street tree's instance in its leaves of `day`: tint = (season's colour × its own shade, share of
// leaves), lights.x = 1 while the leaves hide the fine twigs.
Object dressed(const Placement& tree, float day);
// Every street tree's tint and lights for one scene and day, kept by a renderer's frame slot and
// worked out again only when either changes: colouring each tree in reach every frame cost some
// 0.2 ms (knowledge/mac-street-tree-seasons.md). Why not in the Scene: it is shared and const, and
// both renderers' slots read it.
class TreeDresses {
    uint64_t scene = 0;
    float day = -1;
    vector<std::pair<F4, F4>> dress;

  public:
    void refresh(const Scene& scene, float day);
    Object of(size_t prop, const Placement& tree) const;
};
void objectsFor(Instances& objects, const Scene& scene, const City& city, const Frame& frame,
                const Materials& materials, TreeDresses* dresses = nullptr);
} // namespace tokyo
