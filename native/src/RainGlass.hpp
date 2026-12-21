#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

namespace tokyo {
// Rain on the windshield: src/game/rainGlass.ts's RainSim, line for line. Metres on the glass plane,
// x along the windshield's u (to the driver's right), y along v (up the glass). The constants come
// from the TypeScript through CabinRules.cmake (namespace tokyo::rain); only the values the Web also
// derives by formula (the cap's volume factor, the grids, the coverage table) are derived here.
struct RainEnv {
    double rainMmH = 0; // 0 when it is not raining
    double speed = 0;   // the car's forward speed, m/s
    // Each blade's arm angle φ (park + swing × sweep), right then left as WIPER_BLADES lists them.
    std::array<double, 2> blades{};
};
struct RainFlux {
    double drops = 0, microRate = 0, slope = 1;
};
// Simulated drops a second (D ≥ D_SIM) and the finer ones' depth rate (m/s) reaching the glass.
RainFlux rainFlux(double mmH, double speed);
// The contact radius at which a drop starts to slide down a standing car's glass.
double slideRadius();
// A drop's volume over its contact radius cubed (spherical cap at the contact angle).
double capVolumeFactor();

// The Web's seeded generator: uint32 arithmetic for Math.imul and >>>, so a seed gives the same
// sequence in both editions.
struct Mulberry32 {
    uint32_t state;
    explicit Mulberry32(uint32_t seed) : state(seed) {}
    uint32_t bits();
    double operator()() { return bits() / 4294967296.0; }
};
double hash2(int32_t ix, int32_t iy);

class RainSim {
  public:
    RainSim();
    RainSim(int maxDrops, uint32_t seed);
    int maxDrops;
    int count = 0;
    // Positions, contact radii and velocities as parallel arrays; a = 0 marks a drop removed this step.
    std::vector<double> x, y, a, vx, vy;
    // Fine droplets: water depth per field cell (m), row 0 at the bottom of the glass.
    std::vector<float> water;
    // Wiper film per field cell, 1 just after a blade passes.
    std::vector<float> film;
    // The field as the glass texture wants it: fine-droplet coverage and film, two bytes a cell.
    std::vector<uint8_t> fieldBytes;
    // A number no other field in the process has had: new when the glass is made and whenever the
    // field changes, so the view uploads it only then and never mistakes another glass's field for it.
    uint64_t fieldVersion;

    bool add(double px, double py, double radius, double velocityX = 0, double velocityY = 0);
    void step(double dt, const RainEnv& env);
    bool isDry() const { return count == 0 && !wet; }
    double dropVolume() const;
    // The mean fine-droplet coverage (0-1) and the strongest film, as state.glass reports them.
    double wetShare() const;
    double mostFilm() const;

  private:
    std::vector<double> trail;
    bool wet = false;
    Mulberry32 rng;
    double spawnDebt = 0, coarsenDebt = 0, clock = 0, fieldClock = 0;
    std::array<double, 2> prevBlade{}, bladeDir{}, bladeLoad{};
    std::vector<float> cellThreshold;
    std::vector<int32_t> head, link;

    bool evictSmallerThan(double radius);
    void copyDrop(int from, int to);
    void addWater(double px, double py, double volume);
    void rain(double h, double rate, double slope, double speed);
    void move(double h, double speed, bool raining);
    void sweep(int i, double dist);
    void leaveTrail(int i, double dist);
    void split(int i);
    void merge();
    void combine(int i, int j);
    void compact();
    void wipe(const std::array<double, 2>& blades);
    void deposit(size_t b, double angle);
    void updateField(double dt, double microRate);
};
// The windshield's own simulation: MAX_DROPS drops and the Web's GLASS_SEED.
RainSim windshieldRain();

// One drop as the glass's drop pass draws it (15-D): centre (m), drawn radius, tail stretch and the
// direction it runs, as RainGlass.drawDrops packs its instance attributes.
struct DropInstance {
    float x, y, radius, stretch, dx, dy;
};
size_t packDrops(const RainSim& sim, std::span<DropInstance> out);
} // namespace tokyo
