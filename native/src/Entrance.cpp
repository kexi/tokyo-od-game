#include "Entrance.hpp"
#include "Data.hpp"
#include "EntranceRules.hpp"
#include "ExpresswayMesh.hpp"
#include <chrono>

namespace tokyo::entrance {
using namespace rules::entrance;
namespace {
using Colour = unsigned;
// The room beside a lane up to the 外側線 as the deck is drawn here: its lanes lie in the middle and the
// line a set way in from both edges (Geometry.cpp roadway). Why not the chunk's shoulderL / R, as the
// Web: the boards and checks would be fitted to a line that is not where this edition paints it.
constexpr float shoulder = Road::edgeLineInset - Road::edgeLineWidth * .5f;
// The checks go over the 外側線, which the rows across both ends cross. Why not the lines' own height:
// the two would share a plane there and flicker.
constexpr float pavingLift = Road::lineLift + shape_textOverPaving;
constexpr float textLift = pavingLift + shape_textOverPaving;

struct RampPoint {
    // On the drawn road surface.
    Spot at;
    Point travel;
    const DeckChunk* chunk = nullptr;
    // The deck piece under it and the share of that piece's length.
    const Road* road = nullptr;
    float t = 0;
    double d = 0, s = 0;
    float halfWidth = 0;
    // `u` m left of the centre line (right negative), `y` over the road.
    Spot offset(float u, float y = 0) const { return {at.p + left(travel) * u, at.y + y}; }
    // The deck pieces round `road`, itself among them.
    std::span<const Road* const> pieces;
    // `u` m left of the centre line, `lift` over the road as it is drawn there. Why not the centre line's
    // height, as offset(): each piece is drawn level across itself, and on a bend that climbs its edge
    // stood up to 9 mm off the centre line's height, under a line's paint or a gap over it.
    Spot painted(float u, float lift) const {
        const auto p = at.p + left(travel) * u;
        const auto& under = **std::ranges::min_element(
            pieces, {}, [&](const Road* r) { return distance(p, nearest(p, r->a, r->b)); });
        return {p, under.height(p) + under.pavementLift() + lift};
    }
};
// The ramp's centre line over the deck pieces the graph holds. Their stations tell where along the chunk
// each lies.
class Ramp {
    struct Link {
        const DeckChunk* chunk;
        double d0;
        vector<const Road*> pieces;
    };
    vector<Link> links;

    struct Foot {
        Spot at;
        const Road* road;
        float t;
        size_t index;
    };
    static Foot along(const Link& link, double s) {
        const auto after = std::upper_bound(link.pieces.begin(), link.pieces.end(), s,
                                            [](double v, const Road* r) { return v < r->station; });
        const auto found = after == link.pieces.begin() ? after : after - 1;
        const auto& road = **found;
        // Clamped: the graph drops a piece shorter than its nodes' reach, and the point stays at its end.
        const float t = saturate(float(s - road.station) / std::max(road.stationSpan, 1e-6f));
        return {{mix(road.a, road.b, t), mix(road.y0, road.y1, t) + road.pavementLift()},
                &road,
                t,
                size_t(found - link.pieces.begin())};
    }

  public:
    Ramp(const City& city, const string& run) {
        for (const auto& link : rampChain(city.decks, run, RAMP_M))
            links.push_back({&city.decks.chunks[size_t(link.chunk)], link.d0, {}});
        for (const auto& road : city.graph.roads)
            for (auto& link : links) {
                const bool own = road.chunk >= 0 && &city.decks.chunks[size_t(road.chunk)] == link.chunk;
                if (own)
                    link.pieces.push_back(&road);
            }
        for (auto& link : links)
            std::ranges::sort(link.pieces, {}, &Road::station);
    }
    // `d` m up from the mouth, or none past the chunks known.
    std::optional<RampPoint> at(double d) const {
        constexpr double epsilon = 1e-6;
        const auto after = std::upper_bound(links.begin(), links.end(), d + epsilon,
                                            [](double v, const Link& link) { return v < link.d0; });
        if (after == links.begin())
            return {};
        const auto& link = *(after - 1);
        const auto& chunk = *link.chunk;
        const double s = chunk.s0 + (d - link.d0);
        const bool past = s > chunk.s1 + epsilon || link.pieces.empty();
        if (past)
            return {};
        const auto spot = [&](double v) { return along(link, clamp(v, chunk.s0, chunk.s1)); };
        const auto foot = spot(s);
        const auto travel = unit(spot(s + shape_travelReach).at.p - spot(s - shape_travelReach).at.p);
        // Two pieces each way: further than half the ramp's width reaches along it.
        const size_t from = foot.index - std::min<size_t>(foot.index, 2);
        const auto pieces = std::span<const Road* const>(link.pieces).subspan(from);
        return RampPoint{.at = foot.at,
                         .travel = travel,
                         .chunk = &chunk,
                         .road = foot.road,
                         .t = foot.t,
                         .d = d,
                         .s = s,
                         .halfWidth = foot.road->width * .5f,
                         .pieces = pieces.first(std::min(pieces.size(), foot.index - from + 3))};
    }
};
// Whether the ramp shares a slab with another deck ("same") or runs under one ("below") within `margin` m:
// the wall a board hangs on, or the room over the gantry, may not be there.
bool crowded(const RampPoint& p, double margin) {
    return std::ranges::any_of(p.chunk->decks, [&](const DeckStretch& k) {
        return k.relation != "above" && k.s0 <= p.s + margin && k.s1 >= p.s - margin;
    });
}

void layChecks(const Ramp& ramp, vector<Face>& out) {
    // A block between d0 and d1, from u0 to u1 (u0 > u1: left to right).
    const auto tile = [&](float d0, float d1, float u0, float u1, Colour colour) {
        const auto a = ramp.at(d0), b = ramp.at(d1);
        const bool open = a && b && !crowded(*a, 0) && !crowded(*b, 0);
        if (!open)
            return;
        out.push_back({.corners = {a->painted(u0, pavingLift), a->painted(u1, pavingLift),
                                   b->painted(u1, pavingLift), b->painted(u0, pavingLift)},
                       .colour = colour});
    };
    const auto first = ramp.at(paving_fromM);
    if (!first)
        return;
    const float edge = first->halfWidth - shape_pavingEdge;
    // Each edge row stays on its shoulder, clear of the 外側線.
    const float row = std::max(shape_rowLeast, std::min(paving_across, shoulder - shape_rowMargin));
    const int rows = int(std::ceil((paving_toM - paving_fromM) / paving_along - 1e-4f));
    for (int i = 0; i < rows; ++i) {
        const float d = paving_fromM + float(i) * paving_along, end = std::min(paving_toM, d + paving_along);
        const bool even = i % 2 == 0;
        tile(d, end, edge, edge - row, even ? PAVING_YELLOW : PAVING_WHITE);
        tile(d, end, -edge + row, -edge, even ? PAVING_WHITE : PAVING_YELLOW);
    }
    // Across both ends, between the edge rows.
    const float inner = edge - row;
    const int count = std::max(2, int(std::round(2 * inner / shape_endBlock)));
    const float width = 2 * inner / float(count);
    for (const auto& [from, shift] : {std::pair{paving_fromM, 1}, {paving_toM - paving_across, 0}})
        for (int j = 0; j < count; ++j) {
            const float u = inner - float(j) * width;
            tile(from, from + paving_across, u, u - width,
                 (j + shift) % 2 == 0 ? PAVING_YELLOW : PAVING_WHITE);
        }
}

// A picture `width` × `height` whose middle is `centre`, `right` pointing to its right as it is read.
Face pictureAt(Spot centre, Point right, Point facing, float width, float height, Art picture) {
    const auto corner = [&](float x, float y) {
        return Spot{centre.p + right * (x * width * .5f), centre.y + y * height * .5f};
    };
    return {.corners = {corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)},
            .facing = facing,
            .picture = picture};
}

struct BoardSpec {
    float width, height, at;
    // +1 on the left wall, -1 on the right.
    float side;
    Art picture;
};
// A board on the wall at the mouth, turned toward the cars coming in: its near end on the wall's face,
// its far end swung out over the shoulder, never past the 外側線. Why turned: flat along the wall it was
// seen edge-on from the street (entranceMarks.ts parapetBoard).
void hangBoard(const City& city, const Ramp& ramp, const RampPoint& p, const BoardSpec& spec, Plan& plan) {
    const float reach = std::max(0.f, shoulder - shape_boardShoulderGap) / spec.width;
    const float turn = std::min(boards_turnDeg * float(rad), std::asin(std::min(1.f, reach)));
    const float sine = std::sin(turn), cosine = std::cos(turn);
    const auto wallward = left(p.travel) * spec.side;
    // From the near end to the far one, and the way the face looks (into the lane, back to the street).
    const auto dir = p.travel * cosine - wallward * sine;
    const auto normal = -wallward * cosine - p.travel * sine;
    const auto near =
        p.offset(spec.side * (p.halfWidth - shape_boardWallGap)).p - p.travel * (spec.width * .5f * cosine);
    // The top of the wall beside the ramp over the road at `p`, `ahead` m further up; none where there is
    // no wall there (cut back at the ramp's foot).
    const auto crown = [&](float ahead) -> std::optional<float> {
        const auto q = ramp.at(std::max(0., p.d + ahead));
        const auto wall = q ? wallTop(city, *q->road, q->t, spec.side) : std::nullopt;
        if (!wall)
            return {};
        return q->at.y + *wall - p.at.y;
    };
    // Over the parapet's height, or over a cutting's wall where that stands higher: at the parapet's, the
    // board would lie flat against the wall's face with its posts inside it.
    float base = rules::PARAPET_HEIGHT;
    if (p.road->underground)
        for (const float ahead : {-spec.width * .5f, 0.f, spec.width * .5f})
            base = std::max(base, crown(ahead).value_or(0));
    const float bottom = base + boards_liftM;
    const Spot centre{near + dir * (spec.width * .5f), p.at.y + bottom + spec.height * .5f};
    plan.faces.push_back(pictureAt({centre.p + normal * shape_boardFace, centre.y}, dir * spec.side, normal,
                                   spec.width, spec.height, spec.picture));
    plan.slabs.push_back({Slab::Part::Board,
                          {centre.p, p.at.y + bottom},
                          normal,
                          spec.width,
                          spec.height,
                          shape_boardThick,
                          BOARD_BACK});
    // Two posts behind it, by distance from the near end. The far one keeps POST_CLEAR_M off the 外側線.
    const float most = sine > 1e-6f ? (shoulder - shape_boardWallGap - POST_CLEAR_M) / sine : spec.width;
    const float far = std::min(spec.width - shape_postEnd, std::max(shape_postEnd + MIN_POST_GAP_M, most));
    for (const float t : {shape_postEnd, far}) {
        const auto foot = near + dir * t - normal * shape_postBehind;
        const float inward = dot(foot - p.at.p, wallward), ahead = dot(foot - p.at.p, p.travel);
        const bool overWall = inward >= p.halfWidth - shape_postOnWall;
        // On the wall's top while within its width, else down to the shoulder; and to the road where the
        // wall is cut back.
        const auto road = ramp.at(std::max(0., p.d + ahead));
        const float ground = road ? road->at.y - p.at.y : 0.f;
        const float from = overWall ? crown(ahead).value_or(ground) : ground;
        plan.slabs.push_back({Slab::Part::Post,
                              {foot, p.at.y + from},
                              normal,
                              shape_postSide,
                              bottom + spec.height - from,
                              shape_postSide,
                              POST});
    }
}

// 「ETC」 on the lane before the gate, in strips that bend with the ramp. All of it or none: half a word
// on the lane would be worse.
void paintText(const Ramp& ramp, double gate, vector<Face>& out) {
    const double foot = gate - text_beforeM - text_along;
    const int count = std::max(1, int(std::round(text_along / TEXT_STRIP_M)));
    constexpr float half = text_across * .5f;
    vector<Face> strips;
    for (int i = 0; i < count; ++i) {
        const float from = float(i) / float(count), to = float(i + 1) / float(count);
        const auto a = ramp.at(foot + text_along * from), b = ramp.at(foot + text_along * to);
        const bool open = a && b && !crowded(*a, 0) && !crowded(*b, 0);
        if (!open)
            return;
        strips.push_back({.corners = {a->painted(half, textLift), a->painted(-half, textLift),
                                      b->painted(-half, textLift), b->painted(half, textLift)},
                          .picture = Art::RoadText,
                          .from = from,
                          .to = to});
    }
    out.insert(out.end(), strips.begin(), strips.end());
}

// The 門型 on the two walls, its board over the lanes' middle (which is the ramp's centre line here), the
// cabinet on the left shoulder with the bar's hinge, and the road's 「ETC」.
Gate standGate(const City& city, const Ramp& ramp, const RampPoint& p, bool atBooth, Plan& plan) {
    const auto right = -left(p.travel), back = -p.travel;
    const float legs = p.halfWidth + rules::PARAPET_WIDTH * .5f;
    const float top = gate_clearM + gate_beamDepthM;
    for (const float side : {1.f, -1.f}) {
        const float from = wallTop(city, *p.road, p.t, side).value_or(0);
        plan.slabs.push_back({Slab::Part::Leg, p.offset(side * legs, from), p.travel, gate_legM, top - from,
                              gate_legM, STEEL});
    }
    plan.slabs.push_back({Slab::Part::Beam, p.offset(0, gate_clearM), p.travel, 2 * legs + gate_legM,
                          gate_beamDepthM, shape_beamAlong, STEEL});
    const float middle = gate_clearM + gate_beamDepthM * .5f;
    const auto board = p.offset(0, middle - etcBoard_height * .5f);
    const auto boardAt = board.p + back * shape_etcBoardBefore;
    plan.slabs.push_back({Slab::Part::EtcBoard,
                          {boardAt, board.y},
                          p.travel,
                          etcBoard_width,
                          etcBoard_height,
                          shape_etcBoardThick,
                          BOARD_BACK});
    plan.faces.push_back(pictureAt({boardAt + back * shape_etcBoardFace, p.at.y + middle}, right, back,
                                   etcBoard_width, etcBoard_height, Art::EtcBoard));
    const float cabinet = p.halfWidth - shape_cabinetWallGap;
    const auto before = back * shape_cabinetBefore;
    plan.slabs.push_back({Slab::Part::Cabinet,
                          {p.offset(cabinet).p + before, p.at.y},
                          p.travel,
                          shape_cabinetAcross,
                          shape_cabinetUp,
                          shape_cabinetAlong,
                          CABINET});
    paintText(ramp, p.d, plan.paving);
    const float hinge = cabinet - shape_hingeFromCabinet;
    return {.d = p.d,
            .at = p.at,
            .travel = p.travel,
            .halfWidth = p.halfWidth,
            .pivot = {p.offset(hinge).p + before, p.at.y + bar_pivotM},
            .across = right,
            .length = std::min(bar_maxLengthM, hinge + p.halfWidth - shape_barTipGap),
            .atBooth = atBooth};
}
std::optional<double> boothOn(const Ramp& ramp, std::span<const Point> booths) {
    std::optional<double> best;
    float nearest = std::numeric_limits<float>::max();
    for (int d = 0; float(d) <= RAMP_M; ++d) {
        const auto p = ramp.at(d);
        if (!p)
            break;
        for (const auto& booth : booths) {
            const float gap = distance(booth, p->at.p);
            const bool nearer = gap <= p->halfWidth + BOOTH_REACH_M && gap < nearest;
            if (!nearer)
                continue;
            nearest = gap;
            best = d;
        }
    }
    return best;
}
struct Try {
    double d;
    bool atBooth;
};
// Where the gate may stand, the best first: at the booth, else round it, nearer ones first; else up the
// assumed range.
vector<Try> gateTries(std::optional<double> booth) {
    vector<Try> tries;
    if (booth)
        for (int k = 0; float(k) * gate_stepM <= BOOTH_SHIFT_M; ++k)
            for (const int way : {1, -1}) {
                const double d = *booth + way * k * gate_stepM;
                const bool twice = k == 0 && way < 0;
                if (d >= gate_fromM && !twice)
                    tries.push_back({d, true});
            }
    for (int k = 0; gate_fromM + float(k) * gate_stepM <= gate_toM; ++k)
        tries.push_back({gate_fromM + float(k) * gate_stepM, false});
    return tries;
}
} // namespace

const char* layerName(Art picture) {
    return sheetRegions[size_t(picture)].name;
}
std::optional<double> boothAlong(const City& city, const string& run, std::span<const Point> booths) {
    return boothOn(Ramp(city, run), booths);
}
Plan planMarks(const City& city, const string& run, std::span<const Point> booths) {
    Plan plan{.run = run};
    const Ramp ramp(city, run);
    const auto mouth = ramp.at(0);
    if (!mouth)
        return plan;
    plan.mouth = mouth->at;
    plan.travel = mouth->travel;
    layChecks(ramp, plan.paving);
    for (const auto& spec : {BoardSpec{banner_width, banner_height, banner_atM, 1, Art::Banner},
                             BoardSpec{keepOut_width, keepOut_height, keepOut_atM, -1, Art::KeepOut}}) {
        const auto p = ramp.at(spec.at);
        const bool open = p && !crowded(*p, spec.width * .5f);
        if (open)
            hangBoard(city, ramp, *p, spec, plan);
    }
    for (const auto& [d, atBooth] : gateTries(boothOn(ramp, booths))) {
        const auto p = ramp.at(d);
        const bool open = p && !p->chunk->tunnel && !crowded(*p, shape_gateRoom);
        if (!open)
            continue;
        plan.gate = standGate(city, ramp, *p, atBooth, plan);
        break;
    }
    return plan;
}
vector<Plan> planEntrances(const City& city, std::span<const Point> booths) {
    vector<Plan> plans;
    for (const auto& entrance : city.decks.entrances) {
        // Its whole ramp must be drawn. Why not plan what there is: with the ramp cut off before its booth
        // the gate would stand in the assumed range, and move when the car comes nearer.
        const auto mouth = project(entrance.lon, entrance.lat);
        const bool whole = distance(mouth, city.center) + RAMP_M <= City::drawnRoads;
        if (!whole)
            continue;
        const auto began = std::chrono::steady_clock::now();
        auto plan = planMarks(city, entrance.run, booths);
        const auto spent = std::chrono::steady_clock::now() - began;
        plan.name = entrance.name;
        const auto pictures = std::ranges::count_if(
            plan.faces, [](const Face& f) { return f.picture && *f.picture != Art::EtcBoard; });
        const auto text =
            std::ranges::count_if(plan.paving, [](const Face& f) { return f.picture.has_value(); });
        Json row = {{"run", plan.run},
                    {"paving", plan.paving.size() - size_t(text)},
                    {"roadText", text > 0},
                    {"boards", pictures},
                    {"gate", plan.gate.has_value()},
                    {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(spent).count()}};
        if (plan.gate) {
            row["atBooth"] = plan.gate->atBooth;
            row["d"] = std::round(plan.gate->d * 10) / 10;
        }
        log("entrance_marks_planned", std::move(row));
        plans.push_back(std::move(plan));
    }
    return plans;
}

bool Bar::open() const {
    return angle > BAR_OPEN_RAD;
}
bool isAtGate(const Gate& gate, Point p, float y) {
    const auto offset = p - gate.at.p;
    const float along = dot(offset, gate.travel), across = std::abs(cross(offset, gate.travel));
    return along >= -trigger_beforeM && along <= trigger_afterM &&
           across <= gate.halfWidth + shape_barBeside && std::abs(y - gate.at.y) <= trigger_heightM;
}
float turnBar(float angle, bool up, float dt) {
    const float target = up ? bar_openDeg * float(rad) : 0.f, step = bar_degPerS * float(rad) * dt;
    const float gap = target - angle;
    // Onto the target itself rather than angle + gap: the bar is told closed by an angle of exactly 0.
    if (std::abs(gap) <= step)
        return target;
    return angle + std::copysign(step, gap);
}
Mat barPose(const Gate& gate, float angle) {
    // Across the lane, up, and back to the cars coming up the ramp.
    const F3 across = xyz(gate.across), up{0, 1, 0};
    const auto hinge = simd_matrix(extend(across, 0), extend(up, 0), extend(simd_cross(across, up), 0),
                                   extend(xyz(gate.pivot.p, gate.pivot.y), 1));
    // The length last, along the bar's own axis: before the turn it would shear it.
    return simd_mul(simd_mul(hinge, rotate(angle, F3{0, 0, 1})), scale(F3{gate.length, 1, 1}));
}
} // namespace tokyo::entrance
