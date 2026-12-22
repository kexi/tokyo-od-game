#pragma once
#include "Core.hpp"
#include "FarGround.hpp"
#include <memory>
#include <string_view>

// The aerial photo on the city's ground (src/world/terrain.ts loadImagery), without the GPU: which photo
// each of the 5 × 5 chunks round the eye wants, its tiles' addresses, the one picture a chunk's tiles make,
// how a world position finds its place on them, and which chunks to fetch again. A chunk is one tile of
// rules::ground::terrainZoom (z15, some 990 m in Tokyo), as the Web's.
namespace tokyo {
class Stream;
namespace ground {
enum class Style { None, Photo, Plateau, Pattern };
// The API's names: none, photo, plateau, pattern.
std::string_view name(Style style);
std::optional<Style> styleNamed(std::string_view name);

// Chunks a side. Why five, the Web's 中 (TERRAIN_RENDER_RADIUS 2): along x or z the city's ground reaches
// groundHalf past its centre (Geometry.cpp terrain: the cells whose north-west corner lies within
// far::NearGround::reach, the last a whole cell on), and the centre is up to centreDrift from the car
// (recentred once the car is recentreDistance off, recentreLead ahead of it), 1906 m in all, short of the
// two chunks (some 1983 m at the wards' north end) the window reaches past the eye's own on every side.
inline constexpr int span = 5, reach = span / 2, slots = span * span;
inline constexpr float groundHalf =
    float(int(far::NearGround::reach / far::NearGround::cell) + 1) * far::NearGround::cell;
inline constexpr float centreDrift = recentreDistance + recentreLead;

// One chunk of the window: its z15 tile, its ring round the eye's (Chebyshev) and the zoom it wants.
struct Want {
    Tile chunk;
    int ring = 0, zoom = 0;
};
struct Window {
    // The north-west chunk; slot i is at origin + (i % span, i / span).
    Tile origin;
    std::array<Want, slots> wants;
    Tile centre() const { return origin.offset(reach, reach); }
    // The slot of a chunk, or -1 outside.
    int slot(Tile chunk) const;
};
// The 5 × 5 round the chunk the eye is over, each wanting min(maxZoom, z15 + ringZoom[min(ring, 2)]).
Window plan(Point eye, int maxZoom);
// terrain.ts update: whether a chunk that shows `have` of `haveStyle` (0: none yet) fetches `want` of
// `style`: sharper when nearer, again when more than keepSharper levels too sharp, or another style.
bool needsImagery(int have, Style haveStyle, int want, Style style);
// A tile's address in a style (none for None and Pattern, which fetch nothing).
string url(Style style, Tile tile);
// The tiles of `zoom` a chunk is made of, n × n, row by row from the north-west (terrain.ts loadImagery).
vector<Tile> children(Tile chunk, int zoom);
// Tiles a side at a zoom.
int tilesAcross(int zoom);

// Where a world position falls on the window's chunks, for the shader: x, y in chunks from the window's
// north-west corner. The world is project()'s, not Mercator, so a chunk is a slight trapezium in it:
//   x = (p.x / (k0 + k1·dz) − lon0) · invDlon, y = a + dz·(b + c·dz), dz = p.z − zc,
// k the metres a degree of longitude at the latitude of p.z (linear in dz over the window), lon0 the
// window's west edge (degrees east of startLon), invDlon chunks a degree, and the quadratic through the
// window's north edge, middle and south edge in the Mercator tile y.
struct Mapping {
    std::array<float, 4> u{}; // k0, k1, lon0, invDlon
    std::array<float, 4> v{}; // zc, a, b, c
};
Mapping mapping(Tile origin);
// The shader's own float arithmetic.
std::array<float, 2> locate(const Mapping& m, Point p);

// A chunk's picture: 256·n square, sRGB, the north row first.
struct Image {
    Picture picture;
    int tiles = 0, missing = 0;
};
// terrain.ts loadImagery's canvas: the backing grey, then each tile over it at (i·256, j·256) for tile
// i + j·n. A tile with no bytes or that does not decode leaves the grey and counts as missing.
Image compose(std::span<const Bytes> tiles, int n);
// The picture and each half of it down to 1 × 1, averaged in linear light (far::halved), the GPU's levels.
// Why not the GPU's generateMipmaps: both renderers would need an encoder for it, and their frames are
// compared pixel for pixel (Benchmark.cpp).
vector<Picture> mipChain(Picture picture);
// A made-up chunk for checks without the network: red grows to the east, green to the south, blue is the
// chunk's (x + y) parity, so a flip either way or a chunk in the wrong slot shows.
Picture pattern(Tile chunk, int zoom);

// What a chunk is fetched in, and what came of it.
struct Request {
    Tile chunk;
    int zoom = 0;
    Style style = Style::None;
    bool operator==(const Request&) const = default;
};
// The renderer's texture for a chunk (Render.hpp prepareGround), opaque here.
using Handle = std::shared_ptr<const void>;
struct Result {
    Request request;
    // The levels, north row first (empty when every tile failed).
    vector<Picture> levels;
    int tiles = 0, missing = 0;
    // Set by the renderer from `levels`; without one the levels themselves are held.
    Handle handle;
    bool failed() const { return levels.empty() || missing >= tiles; }
};
// The 描画距離 whose most detailed photo (rules::ground::maxZoom) the Mac takes: 中, the one the far ground
// and skyline are drawn at (FarLightRules.cmake). Why not a row of 画質: the Mac has no 描画距離 row yet.
inline constexpr int drawnView = 1;
// Fetches a chunk's tiles through the stream (Stream::photos), composes them and makes the levels, and logs
// imagery_loaded, or imagery_failed when not a tile came. Pattern fetches nothing. Throws once the stream
// is cancelled.
Result load(Stream& stream, const Request& request);
// The Pattern's result, which needs no stream.
Result loadPattern(const Request& request);

// What the renderer draws: the window's origin and each slot's texture (null: none, the paving as before).
struct Snapshot {
    Tile origin;
    std::array<Handle, slots> handles;
    // Chunks with a photo of the current style, their tiles and of those the ones that could not be had. A
    // chunk still showing the style switched from is drawn (its handle) but not counted.
    int chunks = 0, tiles = 0, missing = 0;
    // Grows with each change, so a renderer can tell a new one.
    uint64_t revision = 0;
};

// The Web's chunk.imageryZoom / imageryStyle / imageryLoading for the window's 25 chunks. A chunk keeps
// the photo it shows until a new one comes, so the ground never goes back to the paving while one loads.
class Layer {
  public:
    // How long a chunk not a tile of which came waits before it is asked for again (s).
    static constexpr double retryAfter = 60;
    // Moves the window to the eye (chunks that leave it are dropped), and returns the chunks to fetch,
    // nearest ring first; they count as loading until accepted or released. `now` is in seconds.
    vector<Request> update(Point eye, Style style, int maxZoom, double now);
    // Takes a fetched chunk. One of another style than the current, or of a chunk the window has left, is
    // dropped; one with no tile waits retryAfter, the chunk keeping what it showed. Returns whether what is
    // drawn changed.
    bool accept(Result result, double now);
    // Gives a request up (cancelled, or its result thrown away), so the chunk can be asked for again.
    void release(const Request& request);
    Snapshot snapshot() const;
    Style style() const { return current; }
    const Window& window() const { return plan_; }

  private:
    struct Slot {
        Tile chunk;
        int zoom = 0;
        Style style = Style::None;
        Handle handle;
        int tiles = 0, missing = 0;
        bool loading = false;
        // The request that came back without a tile, not asked again before waitUntil.
        Request failed;
        double waitUntil = 0;
    };
    Window plan_{};
    std::array<Slot, slots> slots_{};
    Style current = Style::None;
    bool placed = false;
    uint64_t revision = 0;
    Slot* find(Tile chunk);
};
} // namespace ground
} // namespace tokyo
