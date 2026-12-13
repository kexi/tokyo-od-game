#pragma once
#include "Geometry.hpp"
#include "Tiles.hpp"
#include "VehicleRules.hpp"

namespace tokyo {
struct Approach {
    float at;
    int stop;
};
struct VehicleBody {
    float halfLength, halfWidth;
    float reach(Point forward, Point axis) const {
        return std::abs(dot(forward, axis)) * halfLength + std::abs(cross(forward, axis)) * halfWidth;
    }
    float widthBeyond(Point forward, Point path) const {
        return std::max(0.f, reach(forward, left(path)) - body::OTHER_WIDTH_HALF);
    }
};
inline constexpr VehicleBody playerBody{body::OWN_HALF, body::OWN_WIDTH_HALF};
struct RightTurn {
    Point node, approach;
    float at, waitAt, halfWidth;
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
    float along = 0, held = 0;
    float clearedAt = -1;
    int stoppingFor = -1;
    void install(const City& city, Route path, VehicleBody body = playerBody);
    Point direction(float offset = 0) const;
    float remaining() const { return std::max(0.f, route.length() - along); }
    float speedFor(const City& city, float seconds, float speed, float nose, float dt, float minimumStop = 1);
};
struct Traffic {
    struct Driver {
        Pose pose;
        Guidance guide;
        float speed = 0, limit = 1, wait = 0;
        VehicleBody dimensions() const {
            const bool bus = pose.model == "bus", truck = pose.model == "truck10t";
            if (bus)
                return {body::busHalfLength, body::busWidth * .5f};
            if (truck)
                return {body::truck10tHalfLength, body::truck10tWidth * .5f};
            return {2.2f, body::OTHER_WIDTH_HALF};
        }
        bool parked = false;
        int id = 0;
        const char* constraint = "route";
    };
    struct Pedestrian {
        WalkerPose pose;
        Point start, end;
        float progress, speed;
        int signal = -1;
        bool crossing = false;
        int id = 0;
    };
    vector<Driver> cars;
    vector<Pedestrian> people;
    uint32_t sequence = 0;
    int nextId = 0;
    float replenish = 0;
    void reset(const City& city, const Pose& car, std::span<const BusLocation> buses = {});
    void addBuses(const City& city, Point center, std::span<const BusLocation> buses);
    void tick(const City& city, const Pose& car, float speed, float seconds, float dt,
              const Guidance* pilot = nullptr);
    void render(Frame& frame) const;
    float safeSpeed(const Pose& car, float speed, float nose, const Driver* me = nullptr,
                    const Guidance* pilot = nullptr) const;
    float junctionSpeed(const Graph& graph, const Driver& driver, const Pose& player, float speed) const;
    struct Contact {
        int id;
        bool person;
        Point position;
        float speed;
    };
    std::optional<Contact> collision(const Pose& car) const;

  private:
    bool spawn(const City& city, Point p, Point dir, Point avoid, const string& model, float clearance);
    void populate(const City& city, Point center);
};
} // namespace tokyo
