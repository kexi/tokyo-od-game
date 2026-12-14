#pragma once
#include "City.hpp"
namespace tokyo {
enum class DesktopFrame { Idle, PaintOnly, Animate };
constexpr DesktopFrame desktopFrame(bool visible, bool focused, bool pending) {
    if (!visible)
        return DesktopFrame::Idle;
    if (focused)
        return DesktopFrame::Animate;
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
