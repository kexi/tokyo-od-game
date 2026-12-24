// 警察 (item ③), stage 3: the police helicopter and the 検問 (src/game/pursuitDirector.ts onStage,
// setCheckpoint, checkOfficer and the helicopter's sight in updateChase; src/game/pursuitScene.ts for what
// they look like). The flight, the pieces' places and the officer's pose are PursuitScene.cpp's; this file
// puts them in the game: where the 検問 goes on the Mac's streets, the patrol car across the lane, what the
// helicopter sees through the City's walls, and the frame (knowledge/mac-police.md).
#include "Clock.hpp"
#include "Game.hpp"
#include <chrono>

namespace tokyo {
namespace {
using namespace pursuit::rules;
namespace text = pursuit::text;
using Clock = std::chrono::steady_clock;
long long microsSince(Clock::time_point began) {
    return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - began).count();
}
// The helicopter's line to the car is tried at points this far apart, each for a wall within half of it.
// The Mac's own: the Web casts one ray through the physics world's fixed colliders, which the Mac has not;
// the City's walls are segments, and a point every 2 m comes within 1 m of any wall the line crosses.
constexpr float sightStepM = 2, sightRadiusM = 1;
// A street the 検問 may stand on or lead along (roadClass.ts allowsRoadsideStop: a street, not the
// expressway).
bool roadsideStreet(const Road& road) {
    return !road.deck;
}
// A point `s` m along `chain` (its own numbering) and the way along it there for travel along `way` (+1
// the chain's way), the road it falls on with it; none if the chain has no road there.
struct OnChain {
    Point p, along;
    // The road, and the way along it (+1 its own direction()) the traffic goes there.
    int road = -1, sign = 1;
};
std::optional<OnChain> chainPoint(const Graph& graph, int chain, float s, int way) {
    const auto& span = graph.chainSpans[size_t(chain)];
    for (const int id : span.roads) {
        const auto& road = graph.roads[size_t(id)];
        const auto link = graph.chainOf(id);
        const float into = s - link.start, length = road.length();
        if (into < 0 || into > length)
            continue;
        const float fromA = link.sign > 0 ? into : length - into;
        const int sign = link.sign * way;
        return OnChain{road.a + road.direction() * fromA, road.direction(sign), id, sign};
    }
    return std::nullopt;
}
// The half of `road` the traffic going `sign` drives in: how far its inner edge is left of the axis (for that
// traffic) and its width out to the left kerb. Its own lanes at their own width: on a 2+1 street the half
// toward the one lane is a lane wide and starts right of the axis, and a median's edge is a divided street's
// inner edge. Why not the Web's half of the carriageway about the axis: the Web's segment has one lane count
// both ways and no median, and here the 検問's board and lamps, set halfWidth out, stood on the footway of
// the narrow half and in a lane of the wide one. A one-way street's half is the whole carriageway, from
// its right edge, as on the Web.
struct TravelHalf {
    float inner = 0, width = 0;
};
TravelHalf travelHalf(const Road& road, int sign) {
    const float span = road.laneSpan();
    const bool hasLanes = road.lanes(sign) > 0;
    if (!hasLanes)
        return {-span / 2, span};
    const float width = float(road.lanes(sign)) * road.laneWidth(sign);
    return {span / 2 - width, width};
}
} // namespace

bool Police::night(const Game& game) {
    return daylightAt(game.moment().hour).night > PURSUIT_NIGHT_FACTOR;
}

void Police::stageThree(Game& game) {
    auto& c = *chase;
    const TraceResume scope(c.span);
    const auto& car = game.driver.car;
    heli.enter(car.p, heading(car.yaw), game.footHeight(car.p));
    const bool set = setCheckpoint(game);
    c.radio.emplace_back(text::radio_heli);
    if (set)
        c.radio.emplace_back(text::radio_checkpoint);
    // The Web's two notices, one after the other; the Mac's one line carries both.
    game.say(set ? string(text::notify_heli) + "　" + text::notify_checkpoint : string(text::notify_heli),
             true, 5);
    log("pursuit_stage", {{"pursuitStage", 3}});
}

bool Police::setCheckpoint(Game& game) {
    const auto began = Clock::now();
    const auto& car = game.driver.car;
    // Not on the ground (roadClass.ts isOnGround of the surface the car is on, nearestOnSurface): up on the
    // expressway, on a bridge, in a cutting or a tunnel there is no street ahead to set it on.
    const bool carried = game.form == RoadForm::Street || game.form == RoadForm::Embankment;
    const bool onGround = carried && !game.deck && !game.streetBridge && game.driver.layer == 0;
    if (!onGround)
        return false;
    const auto& graph = game.city->graph;
    const Point forward = heading(car.yaw);
    const auto hit = graph.locate(car.p, CHECKPOINT_ROUTE_streetReach, forward, car.height);
    if (!hit || !roadsideStreet(graph.roads[size_t(hit.step.edge)]))
        return false;
    // The streets from junction to junction (Graph chains, the Web's Segments): how far the car is from the
    // end of its own on the way it goes.
    const auto& first = graph.roads[size_t(hit.step.edge)];
    const auto firstLink = graph.chainOf(hit.step.edge);
    const int firstSign = dot(first.direction(hit.step.sign), forward) >= 0 ? hit.step.sign : -hit.step.sign;
    int chain = firstLink.chain;
    int way = graph.chainWay(hit.step.edge, firstSign);
    const float fromA = clamp(dot(hit.p - first.a, first.direction()), 0.f, first.length());
    const float atChain = firstLink.start + (firstLink.sign > 0 ? fromA : first.length() - fromA);
    float travelled = way > 0 ? graph.chainSpans[size_t(chain)].length - atChain : atChain;
    for (int guard = 0; guard < int(CHECKPOINT_ROUTE_steps); ++guard) {
        const auto& span = graph.chainSpans[size_t(chain)];
        const int node = way > 0 ? span.last : span.first;
        if (node < 0 || span.roads.empty())
            return false;
        const int endRoad = way > 0 ? span.roads.back() : span.roads.front();
        const Point into = graph.roads[size_t(endRoad)].direction(way * graph.chainOf(endRoad).sign);
        // The straightest way on, of the exits a 検問 may stand on: wide enough (its 幅員, the Web's
        // line.width), open, and entered the way a one-way street goes (roads.ts exits). Why none at a dead
        // end, where the Web's exits gives back the street the walk came along: the walk would turn round
        // and set the 検問 up behind the car.
        std::optional<Step> best;
        float bestScore = -2;
        for (const auto& leg : graph.nodes[size_t(node)].out) {
            const auto& road = graph.roads[size_t(leg.edge)];
            const bool sameStreet = graph.chainOf(leg.edge).chain == chain;
            const bool usable = roadsideStreet(road) && road.envelope() >= CHECKPOINT_ROUTE_minWidth &&
                                !road.closed() && road.lanes(leg.sign) > 0;
            if (sameStreet || !usable)
                continue;
            const float score = dot(road.direction(leg.sign), into);
            if (score > bestScore) {
                bestScore = score;
                best = leg;
            }
        }
        if (!best)
            return false;
        chain = graph.chainOf(best->edge).chain;
        way = graph.chainWay(best->edge, best->sign);
        const float length = graph.chainSpans[size_t(chain)].length;
        const bool far = travelled + length >= CHECKPOINT_AHEAD_min;
        if (!far) {
            travelled += length;
            if (travelled > CHECKPOINT_AHEAD_max)
                return false;
            continue;
        }
        const float past = CHECKPOINT_AHEAD_min - travelled + CHECKPOINT_ROUTE_past;
        const float want =
            std::min(length - CHECKPOINT_ROUTE_endMargin, std::max(CHECKPOINT_ROUTE_endMargin, past));
        const auto at = chainPoint(graph, chain, way > 0 ? want : length - want, way);
        if (!at)
            return false;
        // The half the car drives in: from the centre line (a median's edge) to the left kerb on a two-way
        // street, the whole carriageway (from its right edge) on a one-way one.
        const auto half = travelHalf(graph.roads[size_t(at->road)], at->sign);
        const Point centre = at->p + left(at->along) * half.inner;
        Checkpoint fresh;
        fresh.site = {centre, at->along, std::max(CHECKPOINT_ROUTE_minHalf, half.width)};
        fresh.dress = pursuit::dressFor(game.moment().date.month, true);
        fresh.pieces = fresh.site.pieces();
        for (const auto& piece : fresh.pieces)
            fresh.heights.push_back(game.footHeight(piece.p));
        fresh.officerHeight = game.footHeight(fresh.site.officer());
        fresh.aheadM = travelled + want;
        fresh.placedAt = game.seconds;
        // The patrol car across the lane is a real unit (it can be hit; it holds with its lights on), where
        // nothing stands within SPOT_CLEAR_M of its place.
        const Point spot = fresh.site.carSpot();
        bool clear = distance(spot, car.p) >= SPOT_CLEAR_M &&
                     !(game.parked && distance(game.parked->car.p, spot) < SPOT_CLEAR_M);
        for (const auto& other : game.traffic.cars)
            clear = clear && distance(other.pose.p, spot) >= SPOT_CLEAR_M;
        if (clear) {
            const auto user = game.trafficPlayer();
            const World world{*game.city, game.traffic, user, game.seconds};
            const auto m = graph.locate(spot, 10, at->along, car.height);
            const auto* under = m ? &graph.roads[size_t(m.step.edge)] : nullptr;
            const float height = under ? under->height(spot) + under->pavementLift() : game.footHeight(spot);
            const int id = addCar(world, Kind::patrol, spot, height, fresh.site.carYaw());
            units.push_back({.car = id, .kind = Kind::patrol});
            auto& placed = units.back();
            placed.managed = true;
            hold(game.traffic, placed, game.seconds);
            if (auto* body = carOf(game.traffic, placed))
                body->beacons = body->emergency = true;
            chase->unitIds.push_back(id);
            fresh.unit = id;
        }
        Json logged{{"aheadM", int(std::lround(fresh.aheadM))}, {"durationUs", microsSince(began)}};
        if (fresh.unit)
            logged["unitId"] = fresh.unit;
        log("pursuit_checkpoint", std::move(logged));
        checkpoint = std::move(fresh);
        return true;
    }
    return false;
}

void Police::updateHeli(Game& game, float dt) {
    const auto& car = game.driver.car;
    const auto target = chase ? std::optional(chase->lastSeen) : std::nullopt;
    const float ground = target ? game.footHeight(*target) : car.height;
    heli.update(dt, target, heading(car.yaw), ground);
}

bool Police::heliSight(const Game& game, pursuit::Air from) {
    const auto& city = *game.city;
    const auto& car = game.driver.car;
    const F3 eye{from.x, from.y + EYE_HEIGHT, from.z};
    const F3 goal{car.p.x, car.height + SIGHT_LINE_target, car.p.z};
    const F3 way = goal - eye;
    const float length = simd_length(way);
    if (length < SIGHT_LINE_near)
        return true;
    // A roof over the car hides it from the sky: a tunnel, a covered cutting, a deck above the street.
    if (city.tunnelRoof(car.p, goal.y))
        return false;
    const auto deck = city.graph.locate(car.p, 4, {}, goal.y, false, 1);
    if (deck) {
        const auto& road = city.graph.roads[size_t(deck.step.edge)];
        const bool over = road.layer() > 0 && deck.gap <= road.width * .5f && road.height(car.p) > goal.y;
        if (over)
            return false;
    }
    const float reach = length - SIGHT_LINE_short;
    const int points = int(std::ceil(std::max(0.f, reach) / sightStepM));
    for (int k = 0; k < points; ++k) {
        const F3 at = eye + way * (float(k) * sightStepM / length);
        if (city.blocked({at.x, at.z}, at.y, sightRadiusM))
            return false;
    }
    return true;
}

void Police::checkOfficer(Game& game) {
    auto& c = *chase;
    if (!checkpoint || c.officerCharged)
        return;
    const auto& car = game.driver.car;
    const Point to = checkpoint->site.officer() - car.p;
    const float gap = length(to);
    const float headingDot = gap > 0 ? dot(to / gap, heading(car.yaw)) : 1;
    const bool atOfficer = pursuit::isDrivingAtOfficer({true, game.driver.speed * 3.6f, headingDot, gap});
    if (!atOfficer)
        return;
    c.officerCharged = true;
    game.book(charge(law::Kind::obstruction, text::violationDetail_droveAtOfficer), 0);
}

std::optional<Police::Siren> Police::rotor(Point listener, float listenerY, Point facing,
                                           Point velocity) const {
    if (!heli.active())
        return std::nullopt;
    const Point at{heli.position.x, heli.position.z};
    const Point to = at - listener;
    const float flat = length(to);
    const float d = std::hypot(flat, heli.position.y - listenerY);
    // On the same voices as a siren (spatialAudio.ts siren(…, "rotor")): PLACE.siren, LEVEL.siren.
    const float factor = pursuit::doppler(at, {heli.velocity.x, heli.velocity.z}, listener, velocity);
    const float pan = flat > 0 ? -dot(to, left(facing)) / flat : 0.f;
    return Siren{0, d, pursuit::sirenGain(d), pan, factor, ROTOR_TONE_HZ * factor};
}

void Police::render(Frame& frame, const Game& game) const {
    const double ms = double(game.seconds) * 1000;
    const bool dark = night(game);
    // The roadside stop's officer (pursuitScene.ts StopOfficer): walking in the walk's baked pose, or at the
    // window bent toward it, the pad up while the ticket is written (the dispose step).
    if (stop && stop->officer.state != Officer::State::gone) {
        const auto& o = stop->officer;
        const string model = o.rider ? string("officer-rider") : string("officer-") + pursuit::name(o.dress);
        WalkerPose drawn{o.at, officerHeight(game, o.at), o.yaw, 0, 1, F4{1, 1, 1, 1}, model};
        const bool walking = o.state == Officer::State::walk || o.state == Officer::State::back;
        if (walking)
            drawn.walk = pursuit::walkPose(o.phase);
        else {
            drawn.lean = AT_WINDOW_lean;
            const bool atDispose =
                stop->at < stop->steps.size() && stop->steps[stop->at].id == pursuit::StepId::dispose;
            drawn.writing = atDispose;
        }
        frame.walkers.push_back(std::move(drawn));
    }
    if (heli.active()) {
        HeliPose drawn;
        // three.js's rotation (pitch, yaw, 0) in YXZ order: turned to its heading, then the nose dipped.
        drawn.body = simd_mul(translate(F3{heli.position.x, heli.position.y, heli.position.z}),
                              simd_mul(yaw(heli.yaw), rotate(heli.pitch, F3{1, 0, 0})));
        drawn.mainRotor = heli.mainRotor;
        drawn.tailRotor = heli.tailRotor;
        // pursuitScene.ts Heli.light: the searchlight on the car at night, on station.
        const bool lit = dark && heli.state == pursuit::HeliState::orbit && chase;
        const auto lamps = pursuit::heliLamps(ms, lit);
        drawn.lights = F4{lamps.beacon, lamps.strobe, lamps.nav, lamps.lens};
        if (lit) {
            const Point target = chase->lastSeen;
            const float ground = game.footHeight(target);
            drawn.searchlight = F3{target.x, ground, target.z};
            // The pool on the street as a lamp SPOT_RADIUS above the car: Drive.metal's lamps light the
            // ground under them fully within about their height. Why not the Web's additive disc and beam:
            // neither renderer has an additive pass (knowledge/mac-police.md).
            frame.spotlight = F4{target.x, ground + SPOT_RADIUS, target.z, 1};
        }
        frame.heli = drawn;
    }
    if (!checkpoint)
        return;
    const auto& cp = *checkpoint;
    for (size_t i = 0; i < cp.pieces.size(); ++i) {
        const auto& piece = cp.pieces[i];
        using Kind = pursuit::CheckpointPiece::Kind;
        const char* model = piece.kind == Kind::cone   ? "checkpointCone"
                            : piece.kind == Kind::bar  ? "checkpointConeBar"
                            : piece.kind == Kind::sign ? "checkpointSign"
                                                       : "checkpointLamp";
        const float glow = piece.kind == Kind::lamp ? pursuit::checkpointLamp(ms) : 0.f;
        frame.props.push_back(
            {model, pose(piece.p, cp.heights[i] + piece.lift, piece.yaw), F4{1, 1, 1, 1}, F4{glow, 0, 0, 0}});
    }
    WalkerPose officer{cp.site.officer(),
                       cp.officerHeight,
                       cp.site.facing(),
                       0,
                       1,
                       F4{1, 1, 1, 1},
                       string("officer-") + pursuit::name(cp.dress)};
    officer.wave = pursuit::wavePose(double(game.seconds - cp.placedAt));
    officer.glow = pursuit::batonLight(dark);
    frame.walkers.push_back(std::move(officer));
}
} // namespace tokyo
