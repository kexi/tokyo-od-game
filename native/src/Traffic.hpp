#pragma once
#include "Collision.hpp"
#include "Geometry.hpp"
#include "Graphics.hpp"
#include "PursuitRules.hpp"
#include "SignalLaw.hpp"
#include "Tiles.hpp"

namespace tokyo {
struct Approach {
    float at;
    int stop;
};
struct RightTurn {
    Point node, approach;
    float at, waitAt, halfWidth;
};
// A junction (a node of three or more roads) on the route: where along it the node falls, and half the
// box (autoTraffic.ts junctionsAhead's `half`).
struct JunctionBox {
    float at, half;
};
struct RoadEntry {
    Point node, approach, exit;
    float waitAt, edge;
    bool leftTurn;
    vector<int> crossing;
};
bool crossesTurn(const Route& route, float begin, float end, Point p, Point direction, float speed);
struct Guidance {
    Route route;
    vector<Approach> lines;
    vector<RightTurn> turns;
    vector<RoadEntry> entries;
    vector<JunctionBox> boxes;
    // Where the player's autopilot signals on this route (Game::replan, previewSignals).
    vector<SignalSpan> signals;
    float along = 0, held = 0;
    float clearedAt = -1;
    std::optional<float> blockedAt;
    int stoppingFor = -1;
    // The moment the 規制 along the route are read at: the player's game clock (Game::ruleClock), none
    // for a car of the traffic, which reads them at the graph's (Graph::rulesAt).
    std::optional<RuleClock> rulesAt;
    // listTurns: list the junctions of the route (Route::turns), which only the player's 通行帯違反 check
    // reads (Game::checkLaneUse); the cars of the traffic go without.
    void install(const City& city, Route path, VehicleBody body = playerBody, bool listTurns = true);
    Step checkBarriers(const City& city, VehicleBody body, const Pose* parked = nullptr);
    void planDrive(const City& city, const Pose& car, int layer, std::optional<RouteGoal> goal,
                   const Pose* parked = nullptr);
    Point direction(float offset = 0) const;
    float remaining() const { return std::max(0.f, route.length() - along); }
    // judged: the autopilot's car, which the law judges and the other cars' it does not. It also slows
    // in time for each slower road along the route, and holds at a red with only its nose over the line.
    // emergency: a police unit with its beacon on goes on through a red (or a yellow it could stop for)
    // at no more than autoDriver.ts's crawl (第39条第2項); a 一時停止 it still stops at.
    float speedFor(const City& city, float seconds, float speed, float nose, float dt, float minimumStop = 1,
                   bool judged = false, bool emergency = false);
};
struct Traffic {
    // The Mac's caps at 車と歩行者の数 普通 (GraphicsRules.cmake macTrafficBase), this build's own values:
    // the cars a reset spawns up to and tick tops up to, the people on the crossings a populate fills first,
    // all the people a populate fills to, and the count under which tick populates again.
    static constexpr int carsAtReset = 62, carsKept = 60, crossersNear = 52, peopleFilled = 95,
                         peopleKept = 65;
    static constexpr int resetTries = 480;
    struct Player {
        const Pose& car;
        float speed;
        const Pose* parked = nullptr;
        struct Foot {
            Point p;
            float height;
        };
        std::optional<Foot> walker{};
        // The level of the road the player drives on (Road::layer; Driver::layer), the street's on foot.
        int layer = 0;
        Point focus() const { return walker ? walker->p : car.p; }
        BodySweep stoppingPath() const;
        bool occupied(const BodySweep& sweep) const;
        bool blocksWalk(Point from, Point to, float height) const;
    };
    struct Driver {
        Pose pose;
        Guidance guide;
        float speed = 0, limit = 1, wait = 0, targetSpeed = 0;
        VehicleBody dimensions() const {
            const bool bus = pose.model == "bus", truck = pose.model == "truck10t";
            if (bus)
                return {body::busHalfLength, body::busWidth * .5f};
            if (truck)
                return {body::truck10tHalfLength, body::truck10tWidth * .5f};
            // A 白バイ gets the bike-sized body policePatrol.ts gives it; the patrol cars keep a car's.
            if (pose.model == "police_shirobai")
                return {pursuit::rules::BIKE_BODY_halfLength, pursuit::rules::BIKE_BODY_halfWidth};
            return {2.2f, body::OTHER_WIDTH_HALF};
        }
        bool parked = false;
        // A police unit (Police.cpp), routed by the police rather than the town's flow: reset, clearAmbient
        // and the pruning keep it, the top-up's route renewal leaves it be. Why in the pool and not a list
        // of its own: contacts, spacing and the overtaking law already go through the pool's cars.
        bool official = false;
        // Through a red at a crawl (Guidance::speedFor's emergency), held where it stands (target 0),
        // and its 赤色の警光灯 flashing (render).
        bool emergency = false, held = false, beacons = false;
        // A unit whose officer got out at the roadside stop (policePatrol.ts setOfficerOut): one officer
        // aboard a car, nobody on a 白バイ (mass).
        bool officerOut = false;
        int id = 0;
        const char* constraint = "route";
        Point slideVelocity, routeOffset;
        float slideYaw = 0, hold = 0;
        float mass() const;
        ImpactBody bodyAtContact() const;
        void applyImpact(const ImpactBody& body, float deltaSpeed);
    };
    struct Pedestrian {
        WalkerPose pose;
        Point start, end;
        float progress, speed;
        int signal = -1;
        bool crossing = false;
        int id = 0;
        float blockedFor = 0;
        // Hurt by the player's car (pedestrians.ts knockDown): lies where struck, met by the car no more, and
        // the town's cars still stop for them. awaited: until the ambulance takes them (rescue), so a new
        // survey, the 車・歩行者 switch and the distance keep them.
        bool hurt = false, awaited = false;
    };
    // 車と歩行者の数 (device.ts TRAFFIC as shares of the Mac's caps, Graphics.hpp).
    using Density = TrafficDensity;
    vector<Driver> cars;
    vector<Pedestrian> people;
    uint32_t sequence = 0;
    int nextId = 0;
    float replenish = 0;
    // The shares reset was given, kept for tick's top-ups. Why a member set by reset rather than read
    // from the 画質 each tick: reset wipes the pool (*this = Traffic{}) and the density decides what it
    // spawns again, so the two must change together; a change in between waits for the next reset.
    Density density{};
    void reset(const City& city, const Player& user, std::span<const BusLocation> buses = {},
               Density density = {});
    void addBuses(const City& city, const Player& user, std::span<const BusLocation> buses);
    // ambient: the town's cars and people (prefs.traffic). Without it only the police units drive: the
    // people neither walk nor are topped up, nor are cars.
    void tick(const City& city, const Player& user, float seconds, float dt, const Guidance* pilot = nullptr,
              float rain = 0, bool ambient = true);
    // Someone struck by the player's car (Pedestrian::hurt), taken away by the ambulance, or waited for no
    // more (the accident closed without one): then they go as the town's people do.
    const Pedestrian* person(int id) const;
    void knockDown(int id, bool awaited);
    void rescue(int id);
    void release(int id);
    // The town's cars and people gone, the police units kept (the 車・歩行者 switch turned off).
    void clearAmbient();
    bool hasOfficial() const;
    Driver* find(int id);
    const Driver* find(int id) const;
    void render(Frame& frame) const;
    // `pose` with its beacons at the frame's clock, changing sides every `flashMs` (vehicleModels.ts
    // setBeacons with BEACON_FLASH_MS), and its lamps at its hour.
    static Pose emergencyLit(Pose pose, const Frame& frame, float flashMs);
    // `waitsOn`, when given, gets the id of the car that sets the limit (0 for none, or people).
    float safeSpeed(const Pose& car, float speed, float nose, const Driver* me = nullptr,
                    const Guidance* pilot = nullptr, int* waitsOn = nullptr) const;
    float junctionSpeed(const Graph& graph, const Driver& driver, const Pose& player, float speed) const;
    // One car's limits for a tick (tick), 第50条's and the following's apart with the car each waits on
    // (an id; 0 for none, the player's or people). Held: stopped by 第50条 for that car; following: stopped
    // behind its car, below the speed 第50条 reads as slow.
    struct BoxWait {
        float cruising = 100, player = 100, ahead = 100, junction = 100, box = 100;
        int waitsOn = 0, aheadOn = 0;
        bool held() const { return waitsOn != 0 && box < std::min({cruising, player, ahead, junction}); }
        bool following() const {
            return aheadOn != 0 && ahead < body::BOX_SLOW_MPS &&
                   ahead <= std::min({cruising, player, junction, box});
        }
    };
    // The indices of the cars let into their box this tick: one in each ring of cars standing for each
    // other with a car held by 第50条 in it (Traffic.cpp). Public for the tests.
    static vector<size_t> boxRingReleases(std::span<const Driver> cars, std::span<const BoxWait> waits);
    // 第50条 for `driver` (Traffic.cpp); `waitsOn`, when given, gets the id of the car it stops for (0 for
    // none or the player's).
    float boxSpeed(const Driver& driver, const Player& user, int* waitsOn = nullptr) const;
    struct Contact {
        int id;
        bool person;
        Point position;
        float speed;
        ContactPatch patch;
        std::optional<size_t> index; // The passenger's own parked car is outside the traffic pool.
    };
    std::optional<Contact> firstContact(const BodySweep& sweep, const Pose* parked = nullptr) const;
    std::optional<Contact> collision(const Pose& car) const { return firstContact(BodySweep(car, car)); }
    bool blocksWalker(Point from, Point to, float height) const;

  private:
    static bool blocksCrossing(const Driver& agent, const Driver& other, Point destination, float yaw);
    float yieldToPlayer(const Driver& other, const Player& user, const Guidance* pilot) const;
    bool meetsWalker(const BodySweep& sweep) const;
    void movePeople(const City& city, const Player& user, const Guidance* pilot, float seconds, float dt);
    void moveAfterImpact(Driver& agent, const City& city, const Player& user, float dt, float rain);
    bool spawn(const City& city, Point p, Point dir, const Player& user, const string& model,
               float clearance);
    void populate(const City& city, const Player& user);
};
} // namespace tokyo
