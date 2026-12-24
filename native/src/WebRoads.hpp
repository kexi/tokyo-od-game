#pragma once
#include "City.hpp"
#include <future>

// The ground streets of the nine z16 tiles round a City (--no-web-roads: the native ones instead), taken
// from the web game's own road computation (computeRoadNetwork and planMarkings, bundled by
// scripts/sharedRoads into Resources/web-roads.js) run in the system's JavaScriptCore. Everything else of
// the City stays native: City.cpp `streets` turns these streets into Road pieces before the underpasses, the
// bridges, the ramps and the graph (knowledge/shared-road-computation.md).
namespace tokyo::web {
// The launch option. Set before the first Stream; every survey after it asks for the web's streets.
bool enabled();
void enable(bool on);
// Takes --no-web-roads and --web-roads out of the arguments (a command's own parser knows nothing of them)
// and turns the web's streets off or on: on without either, unless TOKYO_WEB_ROADS=0, which reaches a
// program a recipe or ctest starts.
int takeOption(int argc, char** argv);

// A line painted along a street (roadMarkings.ts MarkingLine): metres left of the centre line, and along it.
struct Line {
    float offset = 0, from = 0, to = 0, width = 0, dash = 0, gap = 0;
    bool yellow = false;
};
// One segment of the web's RoadGraph, junction to junction.
struct Street {
    // The laid centre line with the length along it at each point, and the GSI line it was drawn from.
    Ring path, source;
    vector<float> at;
    std::array<int, 2> nodes{-1, -1};
    // GSI's 幅員, and the section (laneChange.ts StreetSection) in it.
    float width = 0, carriageway = 0, shoulderL = 0, shoulderR = 0, median = 0;
    int lanes = 1, roadClass = 3;
    bool bridge = false, tunnel = false, noOvertake = false, noLaneChange = false;
    // JARTIC's one-way along the line (+1), against it (-1) or none, and its hours.
    int oneWay = 0;
    RuleTime hours;
    // How far PLATEAU's carriageway moved it, and whether LOD2's gave its width.
    float shift = 0;
    bool fitted = false;
    // The lines with the one-way in force (or none), and out of its hours; and the stretches left open.
    vector<Line> lines, linesBothWays;
    vector<std::array<float, 2>> gaps;
    // The way in force at a moment: 0 both ways.
    int oneWayAt(RuleClock at) const { return oneWay && hours.inForce(at) ? oneWay : 0; }
    const vector<Line>& linesFor(bool isOneWay) const {
        return isOneWay || !oneWay || linesBothWays.empty() ? lines : linesBothWays;
    }
    Point along(float s) const;
    // The length along the laid centre line nearest to p.
    float project(Point p) const;
};
struct Network {
    Tile middle;
    vector<Street> streets;
    // The nine tiles that have GSI streets of their own; the rest stay native.
    vector<Tile> tiles;
    bool covers(Tile tile) const;
};

// A straight piece of a street between two of its points. `vertexA`, `vertexB`: a point inside the street,
// which no other street may be joined to just for passing near it; -1 at the street's own ends.
struct Piece {
    Point a, b;
    float from = 0, to = 0;
    int vertexA = -1, vertexB = -1;
};
// Where a native street or a bridge's bank meets the web's: the point on GSI's line, and where it is laid.
struct Joint {
    Point surveyed, laid;
};
// Cuts the street into pieces of up to 18 m that keep within a few centimetres of its curve, dropping what
// lies outside the nine tiles, and adds its two ends to `joints`.
vector<Piece> piecesOf(const Street& street, Tile middle, int& vertices, vector<Joint>& joints);
// How far each end of the native `roads` moves so that they meet the web's streets at `joints`: the whole
// way at a joint, and less and less over the next pieces. The bridges bend evenly from bank to bank.
struct Shift {
    Point a, b;
};
vector<Shift> shiftsTo(std::span<const Road> roads, std::span<const Joint> joints);
// Lowers the web's streets into the cuttings and underpasses of the native ones (`sunk`: the native pieces on
// GSI's own lines, after fitUnderpasses). Why not fitUnderpasses on the web's pieces: it ties a street to
// the tunnel's ramp drawn over it by the points the two lines share, and the web's pieces are cut at points
// of their own. On 中央通り in 西新宿 the street at grade then stayed where the ramp opens beside it: a car
// sent down the ramp drove over it at grade, and past the signal its route does not cross.
// `vertices` counts the streets' inner points, as in piecesOf.
void sink(vector<Road>& segments, std::span<const Road> sunk, const Network& network, int& vertices);
// The ends of `roads` on the nine tiles' border that no joint answers.
vector<Point> unjoined(std::span<const Road> roads, Tile middle, std::span<const Joint> joints);

// Runs the computation. One at a time; a run cannot be stopped once begun.
class Engine {
  public:
    struct Source {
        Tile tile;
        int lod = 0; // 0 GSI's vector tile, else PLATEAU's road tile
        std::shared_ptr<const Bytes> bytes;
    };
    // A PLATEAU road tile to ask for.
    struct Wanted {
        Tile tile;
        int lod = 0;
        string path;
    };
    explicit Engine(const Catalog& catalog);
    ~Engine();
    Engine(const Engine&) = delete;
    Engine& operator=(const Engine&) = delete;
    vector<Wanted> wanted(Tile middle) const;
    // Throws what the script threw. Logs what the run took and the memory it left.
    std::shared_ptr<const Network> run(Tile middle, std::span<const Source> sources);

  private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
// The nine tiles in the web's order.
vector<Tile> tilesRound(Tile middle);
// A thread with the 8 MB stack a main thread has. Why not std::thread: its 512 KB is what JavaScriptCore
// takes for the script's depth.
std::shared_future<std::shared_ptr<const Network>>
launch(std::function<std::shared_ptr<const Network>()> work);
// This process's memory as Activity Monitor counts it, and what of it lies in RAM. Why both: pages
// JavaScriptCore gave back and takes again are missing from the first (measured: a second run reads 200 MB
// where the first read 640).
uint64_t footprint();
uint64_t resident();
} // namespace tokyo::web
