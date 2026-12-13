#pragma once
#include "Game.hpp"

namespace tokyo {
class Sound {
    struct Impl;
    std::unique_ptr<Impl> impl;

  public:
    Sound();
    ~Sound();
    void update(Game& game, bool active);
};
} // namespace tokyo
