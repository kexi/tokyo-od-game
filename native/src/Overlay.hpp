#pragma once
#include "Game.hpp"
#include "Resolution.hpp"

namespace tokyo {
struct Rect {
    float x = 0, y = 0, w = 0, h = 0;
    bool contains(float px, float py) const { return px >= x && px <= x + w && py >= y && py <= y + h; }
    float midX() const { return x + w * .5f; }
    float midY() const { return y + h * .5f; }
};
struct Button {
    Rect bounds;
    Action action = Action::None;
    int option = 0;
};
class Overlay {
  public:
    void draw(const Game& game, int width, int height, bool editing = false, uint8_t* pixels = nullptr,
              size_t pitch = 0);
    bool activate(Game& game, float u, float v) const;
    Button hit(float u, float v) const;
    void hover(float u, float v) { mouse = {u, v}; }
    Rect textField() const;
    Point mapTarget(float u, float v) const;
    // The last drawn screen's buttons and its virtual canvas (the tests check the layout).
    const vector<Button>& regions() const { return buttons; }
    Rect canvas() const { return {0, 0, w, h}; }

  private:
    float w = fullHD.width, h = fullHD.height;
    Point mouse{-1, -1};
    vector<Button> buttons;
    Rect field{}, map{};
    Point center{};
    float scale = 1;
    struct Painter;
};
} // namespace tokyo
