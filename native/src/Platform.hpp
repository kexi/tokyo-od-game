#pragma once
#include "City.hpp"
namespace tokyo {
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
