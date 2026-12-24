#pragma once
// 事故対応 (道路交通法 第72条第1項; src/game/emergency.ts): someone hurt by the player's car lies at the
// scene until the ambulance takes them. The driver goes on driving meanwhile: 119 and 110 are called from the
// card on the HUD, and both vehicles drive in along the streets with their sirens on. Leaving without 119,
// by the deadline or by the distance, is ひき逃げ (Police::HitAndRun chases the driver;
// knowledge/mac-police.md). The numbers are emergency.ts's (PursuitRules.cmake).
#include "City.hpp"
#include "Geometry.hpp"
#include "PursuitRules.hpp"
#include <optional>

namespace tokyo {
// A vehicle called to the scene (emergency.ts Responder): on its way along `path`, then standing at the end
// of it. Why no car of the traffic's pool: the Web's drive their way in through whatever stands on it and
// always arrive, where a routed car would wait in the queue the accident itself makes.
struct Responder {
    bool called = false;
    // The way in, the scene's end last; empty when none drives in (not called, or it chases the driver).
    vector<Point> path{};
    // Metres of `path`, and how far along it the vehicle is.
    float length = 0, progress = 0;
    // Game seconds: when it was sent (its siren's clock), and when it got there.
    float calledAt = 0;
    std::optional<float> arrivedAt{};
    Pose pose{};
    // Driving in: seen, and its siren sounding.
    bool coming() const { return path.size() > 1 && !arrivedAt; }
    bool shown() const { return path.size() > 1; }
    float left() const { return std::max(0.f, length - progress); }
};

struct Incident {
    enum class Service : uint8_t { ambulance, police };
    // Those hurt, by their Traffic::Pedestrian ids: the first struck and anyone else struck before the scene
    // is closed. Why not the first alone as the Web's: the others would lie in the street for good.
    vector<int> victims;
    Point at;
    // The level of the street there, for the vehicles' height.
    float height = 0;
    float startedAt = 0;
    Responder ambulance{}, police{};
    // Left without calling 119 (once), and the ambulance has taken those hurt.
    bool fled = false, rescued = false;
    // Where the player was at the last step, and since when a jump has kept them past LEAVE_DISTANCE from
    // the scene: neither the distance nor the deadline counts meanwhile (null: they count).
    std::optional<Point> last{};
    std::optional<float> awaySince{};
    // Seconds held so far, left out of the deadline.
    float held = 0;
    Trace span{};

    Responder& responder(Service service) { return service == Service::ambulance ? ambulance : police; }
    const Responder& responder(Service service) const {
        return service == Service::ambulance ? ambulance : police;
    }
    // Seconds that count toward the 119 deadline.
    float elapsed(float now) const;
    int secondsLeft(float now) const;
    // emergency.ts followJumps: a step longer than JUMP_METRES (移動, 復帰, a new start) that puts the player
    // past LEAVE_DISTANCE holds the scene, and coming back within it lets it go. Logged incident_jump and
    // incident_resumed.
    void followJumps(Point player, float now);
};

// emergency.ts approachPath: the way in along the ground's streets, `metres` long at least where they go on
// that far, ending `stopShort` m before the scene; a straight line where no street is near.
vector<Point> approachPath(const Graph& graph, Point scene, float metres, float stopShort);
// The place `along` metres along `path` and the way it runs there.
struct OnPath {
    Point p, dir;
};
OnPath pointAlong(const vector<Point>& path, float along);
} // namespace tokyo
