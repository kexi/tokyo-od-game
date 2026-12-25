#pragma once
#include "Tilt.hpp"
#include <optional>
#include <string>

// A game controller's motion sensors through the GameController framework (GCMotion). Everything that
// needs the framework for ジャイロ操作 is here; what is made of the readings is Tilt.hpp's.
namespace tokyo {
// GCMotion's acceleration and rotationRate, x y z as the framework gives them, in the pad's axes of
// Tilt.hpp.
tilt::Motion padMotion(const tilt::Vec3& acceleration, const tilt::Vec3& rotationRate);
// The two read from a GCMotion now.
tilt::Motion readMotion(void* motion);

class PadMotion {
  public:
    struct Reading {
        // A reading that differs from the last: none while the sensors are off or report nothing new.
        std::optional<tilt::Motion> sample;
        // Another controller than at the last call (or the first): its centre is not the last one's.
        bool changed = false;
    };
    PadMotion() = default;
    PadMotion(const PadMotion&) = delete;
    PadMotion& operator=(const PadMotion&) = delete;
    ~PadMotion();
    // `controller` is the GCController in use, null without one. Its sensors run only while `wanted`.
    Reading read(void* controller, bool wanted);
    // The sensors off (the window is behind, the app ends). Why not left to the destructor: it logs, and
    // a log line may throw.
    void rest();
    // The controller has the sensors ジャイロ操作 needs.
    bool available() const { return motion != nullptr; }
    bool connected() const { return pad != nullptr; }
    // GCController's vendorName and productCategory, empty without one.
    const std::string& name() const { return vendor; }
    const std::string& category() const { return product; }

  private:
    void hold(void* controller);
    void power(bool on);
    // Retained: a controller that went away must not lend its address to the next one unseen.
    void* pad = nullptr;
    // The pad's own, alive with it; null when it cannot steer.
    void* motion = nullptr;
    std::optional<tilt::Motion> last;
    std::string vendor, product;
    bool running = false;
};
} // namespace tokyo
