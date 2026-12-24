#pragma once
#include "City.hpp"
#include "Resolution.hpp"
namespace tokyo {
// Load: the streets go on loading and the screen shows it, but the game does not advance.
enum class DesktopFrame { Idle, PaintOnly, Load, Animate };
constexpr DesktopFrame desktopFrame(bool visible, bool focused, bool pending, bool loading = false) {
    if (!visible)
        return DesktopFrame::Idle;
    if (focused)
        return DesktopFrame::Animate;
    // Waiting for the focus here left a window opened behind another one on its first frame, with
    // nothing loading, for as long as it stayed there.
    if (loading)
        return DesktopFrame::Load;
    return pending ? DesktopFrame::PaintOnly : DesktopFrame::Idle;
}
// Whether an event is the player reaching for a window that is not in front: a left click (NSEvent
// type 1) or a key down (10) of its own.
constexpr bool bringsForward(bool own, bool focused, unsigned long kind) {
    return own && !focused && (kind == 1 || kind == 10);
}

class Renderer;
class TestWindow {
    struct Impl;
    std::unique_ptr<Impl> impl;

  public:
    explicit TestWindow(Renderer& renderer);
    ~TestWindow();
    bool poll();
    // The drawable for the window at the 画質 pixel budget `target`, as the desktop sizes its own.
    std::pair<int, int> size(Resolution target) const;
};
int desktop(const Catalog& catalog, bool smoke, bool offline);
// --measure-drive SECONDS TILES: the desktop's loop (its loader and its frame pace) without a window or a
// save, the autopilot going from start to start in real time. Prints the regions' times from request to
// install, the frames round each install and the memory, one JSON line each and a summary. Tiles are read
// from the folder and fetched into it where it lacks them.
int measureDrive(const Catalog& catalog, float seconds, const fs::path& tiles);
} // namespace tokyo
