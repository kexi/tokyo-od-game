#include "PadMotion.hpp"
#include "Data.hpp"
#include "Runtime.hpp"
#include <utility>

namespace tokyo {
namespace {
using cocoa::Obj;
using cocoa::send;
// GCAcceleration and GCRotationRate (GCMotion.h): three doubles, returned by value.
struct Triple {
    double x, y, z;
};
tilt::Vec3 triple(Obj motion, const char* name) {
    const auto v = send<Triple>(motion, name);
    return {v.x, v.y, v.z};
}
std::string text(Obj value) {
    const auto* utf8 = value ? send<const char*>(value, "UTF8String") : nullptr;
    return utf8 ? utf8 : "";
}
bool answers(Obj object, const char* name) {
    return send<BOOL>(object, name) != 0;
}
} // namespace

// Why two different turns of the axes: the framework reports the two sensors in two frames, which its
// header does not say. With the pad flat on a table the acceleration's axes are x right, y up, z back
// and hold gravity's pull (−1 g up, not the +1 g an accelerometer reads); the turning's are x right,
// y forward, z up. This is how SDL (SDL_mfijoystick.m IOS_MFIJoystickUpdate) and Moonlight for iOS
// (ControllerSupport.m) both turn them into one frame, as they ship for these controllers
// (knowledge/gamepad-and-procon.md). Not tried here on a real controller.
tilt::Motion padMotion(const tilt::Vec3& a, const tilt::Vec3& r) {
    return {{a[2], a[0], -a[1]}, {r[1], -r[0], r[2]}};
}

tilt::Motion readMotion(void* motion) {
    // Why acceleration and not gravity: controllers that do not tell gravity from the hand's own
    // acceleration (hasGravityAndUserAcceleration) leave gravity at zero, and the filter already
    // trusts a reading less the further it is from 1 g.
    return padMotion(triple(motion, "acceleration"), triple(motion, "rotationRate"));
}

PadMotion::~PadMotion() {
    if (pad)
        cocoa::release(pad);
}

void PadMotion::hold(void* controller) {
    rest();
    if (controller)
        send(controller, "retain");
    if (pad)
        cocoa::release(pad);
    pad = controller;
    motion = nullptr;
    last.reset();
    vendor.clear();
    product.clear();
    if (!pad)
        return;
    vendor = text(send(pad, "vendorName"));
    product = text(send(pad, "productCategory"));
    const auto sensors = send(pad, "motion");
    // Without a gyro the angle would come from gravity alone, a good half second behind the hands.
    const bool isUsable = sensors && answers(sensors, "hasRotationRate");
    if (isUsable)
        motion = sensors;
}

void PadMotion::power(bool on) {
    if (!motion || running == on)
        return;
    running = on;
    // Some controllers run their sensors by themselves and take no switch.
    const bool isManual = answers(motion, "sensorsRequireManualActivation");
    if (isManual)
        send<void>(motion, "setSensorsActive:", BOOL(on));
    log("pad_sensors", {{"active", on}, {"manual", isManual}});
}

void PadMotion::rest() {
    power(false);
    last.reset();
}

PadMotion::Reading PadMotion::read(void* controller, bool wanted) {
    Reading out;
    const bool isOther = controller != pad;
    if (isOther) {
        hold(controller);
        out.changed = true;
        if (pad)
            log("pad_connected", {{"pad", vendor}, {"padCategory", product}, {"motion", available()}});
        else
            log("pad_disconnected", Json::object());
    }
    const bool isUsed = wanted && available();
    if (!isUsed) {
        rest();
        return out;
    }
    power(true);
    // The framework gives neither a time nor a count with a reading. Real sensors never repeat all six
    // numbers for long, so an unchanged reading is one already seen, and a pad that stopped reporting
    // goes stale (Wheel::live) instead of holding the wheel turned.
    const auto now = readMotion(motion);
    const bool isSeen = last && last->accel == now.accel && last->gyro == now.gyro;
    // All zeros: the sensors have not started yet (procon.ts imuMean).
    const bool isOff = now.accel == tilt::Vec3{} && now.gyro == tilt::Vec3{};
    if (isSeen || isOff)
        return out;
    last = now;
    out.sample = now;
    return out;
}
} // namespace tokyo
