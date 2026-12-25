#pragma once
// 駐車監視員 as they are seen (src/game/parkingPatrol.ts): the pair in green who walk up along the pavement,
// photograph the car left behind and walk off. When they come, how long they check and what is booked are
// ParkingPatrol's (ParkingLaw.hpp); this says only where they are at its moment, along a way laid once as
// they set out (knowledge/mac-parking-law.md).
#include "City.hpp"
#include "Geometry.hpp"
#include "ParkingLaw.hpp"

namespace tokyo {
class Wardens {
  public:
    struct Figure {
        Point p;
        float height = 0, yaw = 0;
        // Its walk cycle (rad); none standing at the car.
        std::optional<float> phase{};
    };
    // What laying the way took (wardens_laid).
    struct Laid {
        // Metres of it on the side they come from and past the car, and the places tried.
        float cameM = 0, onM = 0;
        int cells = 0;
    };
    // The way of the pair to a car left at `car` on `layer` (Driver::layer): along the pavement of its
    // street, round what stands there. None where nobody can stand beside the car: up on a deck, down in a
    // cutting or a tunnel (no pavement there), off the survey, between the carriageway and a wall.
    static std::optional<Wardens> lay(const City& city, const Pose& car, int layer, Laid& laid);
    // Moves them to where `patrol` has them at `now`.
    void follow(const ParkingPatrol& patrol, float now);
    // The two as they are now, each none while out of sight: where the way is shorter than their walk, before
    // it begins or past its end.
    std::array<std::optional<Figure>, 2> figures() const;
    // How bright the camera's flash is now, as a share of a shot's first moment, and from where; none while
    // its bulb is out.
    struct Flash {
        F3 at;
        float share = 0;
    };
    std::optional<Flash> flash() const;
    // A place of the way, `u` metres along it from where the first stands at the car: less than 0 on the side
    // they come from.
    struct Place {
        Point p;
        float height = 0, u = 0;
    };
    const vector<Place>& places() const { return way; }
    // The place `u` metres along the way, held at its ends.
    Place at(float u) const;
    // How far the second walks behind the first.
    static float apart();

  private:
    vector<Place> way;
    Point car;
    // Where the first is along the way, the way it walks (+1 on past the car) and how far it has walked.
    float u = 0, course = 1, walked = 0;
    ParkingPatrol::State state = ParkingPatrol::State::Approaching;
    // Where they turned to leave, and seconds into the check.
    std::optional<float> leftFrom;
    float checked = 0;
};
} // namespace tokyo
