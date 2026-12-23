#pragma once
// 警察 (item ③), the units on the road: the patrols that come by (白黒のパトカー, 覆面パトカー and 白バイ),
// cruise from street to street and go off duty far from the player (src/game/policePatrol.ts and main.ts
// updatePolice). Their cars are Traffic::Driver of the traffic's pool marked official, so contacts,
// spacing and the overtaking law see them as any car; this class decides where they go and when their
// beacons flash. The pursuit and the stop that use them come in later batches (knowledge/mac-police.md).
#include "Traffic.hpp"
#include <optional>

namespace tokyo {
class Police {
  public:
    enum class Kind { patrol, unmarked, shirobai };
    // policePatrol.ts PatrolState. B3 runs cruising (and leaving) only.
    enum class State { cruising, pursuing, ticketing, leaving };
    struct Unit {
        // The Traffic::Driver::id of its car.
        int car = 0;
        Kind kind = Kind::patrol;
        State state = State::cruising;
        // Beacons on whatever the state (the API's lights, for captures).
        bool forceLights = false;
        // Run by the pursuit's director (policePatrol.ts managed), and whether its car has a route to drive.
        bool managed = false;
        // Game seconds: when the beacon comes on in a pursuit, the last loudspeaker call, when it was sent
        // off after a stop and until when it drives on as leaving.
        float lightsAt = 0, lastCallout = -1e9f;
        std::optional<float> releasedAt;
        float leaveUntil = 0;
        // Where a managed unit heads (the car, or where it was last seen).
        std::optional<Point> target;
        // The ledger's ids of what it saw and will ticket.
        vector<int> seen;
    };
    // Patrols come by (spawn on their own). Off for a new Game: the tests that build one keep their
    // traffic as it was; the desktop turns it on, the API with configure police.
    bool enabled = false;
    vector<Unit> units;

    // What the units need of the game each traffic step.
    struct World {
        const City& city;
        Traffic& traffic;
        const Traffic::Player& user;
        float seconds;
    };
    // Before the traffic moves (Game::tick): the units due come, those far go, the arrived plan on (one
    // route a step).
    void update(const World& world);
    // A unit of `kind` on the player's lane `offsetM` ahead (behind when negative), routed the player's
    // way; its id, none when the spot is taken or off the streets.
    std::optional<int> placeNear(const World& world, Kind kind, float offsetM, bool lights);
    // Every unit and its car gone (logged police_off_duty with `reason`).
    void clear(Traffic& traffic, const char* reason);
    // A new survey numbered its roads afresh: every unit plans again from where it stands.
    void cityChanged(Traffic& traffic);
    const Unit* unit(int id) const;
    Unit* unit(int id);
    // The car of a unit, null when the traffic lost it.
    static Traffic::Driver* carOf(Traffic& traffic, const Unit& unit);
    static const Traffic::Driver* carOf(const Traffic& traffic, const Unit& unit);
    // The kind for a draw in [0, 1) (policePatrol.ts patrolKind).
    static Kind kindFor(float draw);
    static const char* name(Kind kind);
    static const char* name(State state);
    static const char* model(Kind kind);
    static std::optional<Kind> kindNamed(const string& text);

  private:
    // The police's own draws, apart from Traffic::sequence so a unit never moves the town's cars.
    uint32_t sequence = 0;
    // When the next patrol is due (game seconds); none until the first update after enabling.
    std::optional<float> dueAt;
    uint32_t draw() { return hash32(++sequence + 0x9e3779b9u); }
    std::optional<int> spawnPatrol(const World& world, Kind kind);
    // A street to patrol toward and the route there; false when none can be planned.
    bool cruise(const World& world, Unit& unit, Traffic::Driver& car);
    bool clearAt(const World& world, Point p, Point dir, const Traffic::Driver& body) const;
    int addCar(const World& world, Kind kind, Point p, float height, float yaw);
    void offDuty(Traffic& traffic, size_t index, const char* reason);
};
} // namespace tokyo
