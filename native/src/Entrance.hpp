#pragma once
#include "Core.hpp"
#include "Models.hpp"

namespace tokyo {
struct City;
}
// What stands at a 都市高速 entrance on its ramp (src/world/entranceMarks.ts): the 立入防止カラー舗装 at the
// mouth, the two boards on the walls there, and the ETC gate up the ramp with 「ETC」 on the lane before
// it, its bar up while a car is there. Planned from the deck pieces of the built city, not from the data's
// stations, so it lies on the deck as drawn.
namespace tokyo::entrance {
// A point in plan and its height (T.P. m).
struct Spot {
    Point p;
    float y = 0;
};
// The pictures, in the order of rules::entrance::sheetRegions.
enum class Art { Banner, KeepOut, EtcBoard, RoadText, BarStripes };
// The name a picture's layer is loaded under (Assets).
const char* layerName(Art picture);
// A painted quad: bottom-left, bottom-right, top-right, top-left as its picture lies, seen from the side
// it faces. On the road the bottom is the end the cars come from.
struct Face {
    std::array<Spot, 4> corners;
    // The way a board looks; {0, 0} for paint on the road, which looks up.
    Point facing;
    unsigned colour = 0xffffff;
    std::optional<Art> picture;
    // The part of the picture's height it shows (the strips of the road's 「ETC」).
    float from = 0, to = 1;
};
struct Slab {
    enum class Part { Board, Post, Leg, Beam, EtcBoard, Cabinet };
    Part part;
    // The middle of its foot; `along` runs the way of `forward`.
    Spot foot;
    Point forward;
    float across, up, along;
    unsigned colour;
};
struct Gate {
    // Distance up the ramp from its mouth (m).
    double d = 0;
    // The road under the gantry on the ramp's centre line, and the travel up the ramp.
    Spot at;
    Point travel;
    float halfWidth = 0;
    // The bar's hinge, the way it points when down (to the right of travel) and its length.
    Spot pivot;
    Point across;
    float length = 0;
    // Placed at the OSM 料金所 on the ramp, or in the assumed range.
    bool atBooth = false;
};
// The bar of the gate on `run`'s ramp: how far it is turned up from across the lane (rad).
struct Bar {
    string run;
    float angle = 0;
    // Up by enough to count as open (EntranceMarks.counts).
    bool open() const;
};
struct Plan {
    string run, name;
    Spot mouth;
    Point travel;
    // The checks and the road's 「ETC」 (those with a picture); the boards' faces; what holds them.
    vector<Face> paving, faces;
    vector<Slab> slabs;
    std::optional<Gate> gate;
};
// Everything that stands for the entrance `run` of the built city, its gate at the nearest of `booths`
// (OSM 料金所) on the ramp.
Plan planMarks(const City& city, const string& run, std::span<const Point> booths);
// How far up the ramp a booth stands on it (m from the mouth), or none within BOOTH_REACH_M of its
// carriageway.
std::optional<double> boothAlong(const City& city, const string& run, std::span<const Point> booths);
// The city's entrances whose whole ramp is drawn, each with a log line.
vector<Plan> planEntrances(const City& city, std::span<const Point> booths);
// Whether a vehicle at `p`, standing at the height `y`, is at the gate: on its carriageway from the
// trigger's reach before it to a little past it. The height keeps the street under a viaduct out.
bool isAtGate(const Gate& gate, Point p, float y);
// The angle after `dt` seconds of turning up (a car is at the gate) or down.
float turnBar(float angle, bool up, float dt);
// Where the bar's model (Assets "gateBar", 1 m along +x from its hinge) lies turned up by `angle`.
Mat barPose(const Gate& gate, float angle);
} // namespace tokyo::entrance
