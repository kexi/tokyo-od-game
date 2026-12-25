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
// The HUD's size in its own units: the bitmap scaled so 1100 × 860 fits (Overlay::draw).
struct Logical {
    float w = 0, h = 0, ratio = 1;
};
Logical logicalSize(int width, int height);
// Where the parts of スタート地点を地図で選ぶ and 広域地図 go on a logical w × h: shared by the Overlay,
// the API (which lays the map out before a tap or a capture) and the tests. The map is the same on
// both; 広域地図 has ここへ移動 (warp) beside its ここを目的地にする (go) and ◎ (here) under − .
struct AtlasLayout {
    Rect box, back, search, chosen, go, map, zoomIn, zoomOut, credit, warp, here;
};
AtlasLayout atlasLayout(float w, float h, bool wide = false);
// 出典・ライセンス's panel at its widest, the margin each side of a row and the row's text: shared with the
// test that no row of VolumeCredits.cmake is squeezed into its line.
namespace credits {
inline constexpr float panelWidth = 1012, margin = 34, textSize = 14;
}
class AtlasTiles;
struct ToolbarPicture;
struct StampPictures;
struct ShotPictures;
struct TicketPictures;
struct StoryPicture;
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
    Point pointer() const { return mouse; }
    Rect textField() const;
    Point mapTarget(float u, float v) const;
    // The flat map of a map screen as last drawn: whether (u, v) presses on the map itself (not a
    // control over it), the point there in px from the map's top left, and the map's size.
    bool onAtlas(float u, float v) const;
    atlas::Pixel atlasPoint(float u, float v) const;
    std::pair<float, float> atlasSize() const { return {atlas.w, atlas.h}; }
    // The 標準地図 tiles the map screens draw; none draws the play area alone.
    AtlasTiles* tiles = nullptr;
    // macOS's 視差効果を減らす (the Web's prefers-reduced-motion): the seals neither slam nor shake.
    bool still = false;
    // The shutter's flash (screenshot.ts flashShutter): the seconds of it to go, counted down by the window's
    // loop. Why here and not in Game: it belongs to the window alone (no state tells of it), and it goes on
    // while the game is held, where Game's own notice does not.
    float shutter = 0;
    // A new Game under this Overlay (the API's reset): its seals and its 1 日の終わり are drawn and logged
    // anew, even one that repeats the old game's to the moment.
    void forgetGame() {
        stampPictures.reset();
        shotPictures.reset();
        ticketPictures.reset();
        dayEndShown = false;
        reviewShown = false;
        ticketShown = false;
        storyLogged.clear();
        storyPicture.reset();
    }
    // The last drawn screen's buttons and its virtual canvas (the tests check the layout).
    const vector<Button>& regions() const { return buttons; }
    Rect canvas() const { return {0, 0, w, h}; }
    // How many times the toolbar's buttons were drawn anew rather than copied (the tests check the kept
    // picture is used, and redrawn when a button changes).
    int toolbarDrawn() const { return toolbarRedraws; }

  private:
    float w = fullHD.width, h = fullHD.height;
    Point mouse{-1, -1};
    vector<Button> buttons;
    Rect field{}, map{}, atlas{};
    Point center{};
    float scale = 1;
    // The toolbar's buttons drawn once, until one of them changes (Overlay.cpp).
    std::shared_ptr<ToolbarPicture> toolbarPicture;
    // The seals drawn once each (Overlay.cpp); stamp_drawn is logged as a seal is first drawn.
    std::shared_ptr<StampPictures> stampPictures;
    // 違反の記録's pictures read from their files (Overlay.cpp).
    std::shared_ptr<ShotPictures> shotPictures;
    // 交通切符 as last drawn (Overlay.cpp).
    std::shared_ptr<TicketPictures> ticketPictures;
    int toolbarRedraws = 0;
    // 1 日の終わり was drawn last time, so day_end_drawn is logged already: once each time it opens, as
    // stamp_drawn. Why not key it by Game::dayEndAt: two day ends opened with no time between (a script,
    // a reset) share it.
    bool dayEndShown = false;
    // 違反の記録 was drawn last time, so review_drawn is logged already (once each time it opens).
    bool reviewShown = false;
    // 交通切符 was drawn last time, so ticket_drawn is logged already (once each time it opens).
    bool ticketShown = false;
    // The story's panel as last drawn (Overlay.cpp).
    std::shared_ptr<StoryPicture> storyPicture;
    // The story's span and panel last logged as story_panel (once a panel shown).
    string storyLogged;
    // The game second of the オービス's burst last logged (orbis_flash_drawn, once a photo or orbisFlash).
    float flashLogged = -1e9f;
    struct Painter;
};
} // namespace tokyo
