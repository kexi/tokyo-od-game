#pragma once
#include "Core.hpp"

namespace tokyo {
class Closures {
    struct Section {
        Point a, b;
        int kind, owner;
    };
    struct Zone {
        Ring ring;
        Box box;
        int kind;
    };
    vector<Section> lines;
    vector<Zone> zones;
    Grid grid{40};
    int nextId = 0;

  public:
    void add(int kind, bool area, Ring data);
    int restriction(Point a, Point b) const;
};
} // namespace tokyo
