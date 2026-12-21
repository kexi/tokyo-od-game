#pragma once
#include "City.hpp"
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

class Renderer;
class TestWindow {
    struct Impl;
    std::unique_ptr<Impl> impl;

  public:
    explicit TestWindow(Renderer& renderer);
    ~TestWindow();
    bool poll();
    std::pair<int, int> size() const;
};
int desktop(const Catalog& catalog, bool smoke, bool offline);
} // namespace tokyo
