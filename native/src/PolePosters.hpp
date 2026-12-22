#pragma once
#include "Models.hpp"
#include "PoleRules.hpp"

// 貼り紙 and はり札 on the 電柱 (knowledge/pole-posters.md, Web: src/world/polePosters.ts): the flyers
// taped round the poles of the back streets, the plates wired to them and the tape and scraps of the
// ones torn off. Which pole carries what follows from the pole's own seed alone, so a City rebuilt
// round another centre or at another hour puts the same posters on the same pole.
namespace tokyo {
struct Mesh;
namespace poles {
enum class PosterForm { Paper, Plate };
// One poster in the pole's frame (+Z towards the carriageway, as the 腕金 and the model).
struct PosterSlot {
    PosterForm form = PosterForm::Paper;
    // The face: an index into paperIds or plateIds (the sheet's order).
    int layer = 0;
    // Turn about the pole from +Z (rad), the lower edge's height over the foot (m), and the face's
    // distance from the axis: the paper's radius, the plate's back.
    float yaw = 0, bottom = 0, radius = 0;
};
inline constexpr int paperFaces = int(std::size(paperIds));
inline constexpr int plateFaces = int(std::size(plateIds));
// The concrete's radius `y` over the foot (the 1/75 taper of pole.json).
float poleRadiusAt(float y);
// What one pole carries (utilityPoles.ts posterSlots, in its order): a torn-off remnant, one to three
// flyers, a plate. `hasBand`: the pole carries the 電柱標識板, and a sheet on it lies on the band.
vector<PosterSlot> posterSlots(uint32_t seed, bool hasBand);
// The kind of the face (posters.json): "ad", "notice", "remnant" for paper, "scripture", "ad",
// "notice" for a plate.
const char* kindOf(const PosterSlot& slot);
const char* name(PosterForm form);
bool isRemnant(const PosterSlot& slot);
// The layer of the material atlas a face is loaded into (Assets.cpp): "poster-paper-N", "poster-plate-N".
string layerName(PosterForm form, int layer);
// The face `layer` cut from the sheet (posters.png) and drawn over a 512 × 512 layer with its own colour,
// not the premultiplied one the decoder gives, and the colour of the face's opaque part under its
// see-through texels (PolePosters.cpp).
Picture posterFace(const Picture& sheet, PosterForm form, int layer);
// The poster's triangles into `mesh`: `frame` stands the pole's frame at the poster's lower edge (its
// +Z turned the slot's yaw from the carriageway), `texture` is its face's layer.
void addPoster(Mesh& mesh, const Mat& frame, const PosterSlot& slot, uint32_t texture);
} // namespace poles
} // namespace tokyo
