#pragma once
#include "TiltRules.hpp"
#include <array>
#include <limits>
#include <optional>

// ジャイロ操作: a game controller held and turned like a steering wheel (src/game/tilt.ts). Pure: the
// framework that reads the sensors is PadMotion.cpp's alone, so the tests need no controller.
//
// The pad's axes here are the Web's: +X forward (towards the triggers), +Y left, +Z up out of the face;
// at rest the accelerometer reads +1 g up. Accelerations in g, turning in rad/s (right-handed).
namespace tokyo::tilt {
// Why not simd_double3: its 32-byte alignment would pad the Game that holds a Wheel.
using Vec3 = std::array<double, 3>;

// One reading of the sensors, in the pad's axes.
struct Motion {
    Vec3 accel{}, gyro{};
};

// 設定 › コントローラー's ジャイロ操作 (padProfile.ts DEFAULT_PROFILE.gyro).
struct Settings {
    double rangeDeg = defaultRangeDeg;
    bool enabled = defaultEnabled, invert = defaultInvert;
    bool operator==(const Settings&) const = default;
};
// rangeDeg within RANGES.gyroRangeDeg.
double clampRange(double rangeDeg);

// The angle gravity alone gives about `axis`, from `g0` to `g` (rad, + the right hand down).
double gravityRoll(const Vec3& g, const Vec3& g0, const Vec3& axis);
// The axis the hands turn the wheel about, for a centre held with gravity `g0`.
Vec3 wheelAxis(const Vec3& g0);
// The steering a wheel's angle asks for: + is left, as Controls::turn, so a turn to the right is
// negative. Full lock at `rangeDeg`, straight ahead within STEER_DEAD_DEG.
double steer(double roll, double rangeDeg, bool invert = false);

// The wheel's angle from the accelerometer and the gyro (tilt.ts TiltEstimator, a complementary filter).
class Estimator {
  public:
    // The next sample becomes the centre.
    void calibrate() { wantsCentre = true; }
    bool calibrated() const { return centre.has_value(); }
    // The next sample is to be the centre.
    bool awaitsCentre() const { return wantsCentre; }
    double update(const Motion& motion, double dt);
    // The wheel's angle (rad), + turned right.
    double roll() const { return angle; }

  private:
    double angle = 0;
    std::optional<Vec3> centre, lastAccel;
    Vec3 axis{1, 0, 0}, bias{};
    bool wantsCentre = true;
};

// Which of a sensor's readings are new. The framework gives neither a time nor a count with a reading.
// Real sensors never repeat all six numbers for long, so an unchanged reading is one already seen, and a
// pad that stopped reporting goes stale (Wheel::live) instead of holding the wheel turned.
class Sieve {
  public:
    // The reading, unless it was seen or the sensors have not started yet (all zeros, procon.ts imuMean).
    std::optional<Motion> pass(const Motion& reading);

  private:
    std::optional<Motion> last;
};

// The estimator with the age of its last sample: a pad that stopped reporting does not go on steering
// with the angle it had (gamepad.ts GYRO_FRESH_MS).
class Wheel {
  public:
    // `elapsed` seconds went by, and `sample` came in when there was a new one. One without gravity is
    // passed over while the centre is awaited: centred on no direction, no tilt would ever be felt.
    void follow(const std::optional<Motion>& sample, double elapsed);
    void calibrate() { estimator.calibrate(); }
    // The pad is gone: the next one starts from how it is held then.
    void drop();
    bool live(double withinMs = GYRO_FRESH_MS) const { return age * 1000 < withinMs; }
    double roll() const { return estimator.roll(); }

  private:
    Estimator estimator;
    double age = std::numeric_limits<double>::infinity();
};

// The wheel's turn of a frame from the stick, the pad's tilt and the keys. The stick takes over from the
// tilt while it is pushed, and a level pad leaves the keys as they are (gamepad.ts drive, input.ts read).
constexpr float turnOf(float stick, std::optional<float> tilted, float keys) {
    if (stick != 0)
        return stick;
    return tilted && *tilted != 0 ? *tilted : keys;
}
} // namespace tokyo::tilt
