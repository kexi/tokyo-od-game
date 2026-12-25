// 事故対応 (src/game/emergency.ts EmergencyResponse with main.ts's part): see Emergency.hpp.
#include "Emergency.hpp"
#include "Game.hpp"
#include "StampRules.hpp"
#include <algorithm>
#include <chrono>
#include <unordered_set>

namespace tokyo {
namespace {
using namespace pursuit::rules;
namespace text = pursuit::text;
using Service = Incident::Service;

const char* nameOf(Service service) {
    return service == Service::ambulance ? "ambulance" : "police";
}
// The Mac's own places at the scene. The ambulance's end of its way in, short of the one hurt: the Web's
// drives onto the scene itself, where its casualty is thrown clear of the car; here they lie at the bumper,
// and the ambulance would stand in them. Within `settleM` of that end a vehicle stops `gapM` short of a car
// standing on its way (the player's, the queue behind it) rather than in it.
constexpr float ambulanceShortM = 5.5f, settleM = 40, gapM = 1;
// The least way in to drive, short of which the streets give none (approachPath).
constexpr float leastWayM = 20;
// Half a vehicle's length and width: the ambulance's of ambulance.glb, the patrol car's the traffic's.
constexpr VehicleBody ambulanceBody{2.8f, .95f};

float lengthOf(const vector<Point>& path) {
    float total = 0;
    for (size_t i = 1; i < path.size(); ++i)
        total += distance(path[i - 1], path[i]);
    return total;
}
// The street's own way in on `road`, walked outward along `out`: left of its axis as traffic toward the
// scene keeps, in its kerb lane. Where the street runs one way outward, WAY_IN.leftM as the Web's everywhere,
// inside its width.
Point inbound(const Road& road, int out, float along) {
    const int in = -out;
    const float length = road.length();
    if (road.lanes(in) > 0)
        return road.lanePoint(in, length - along);
    const float aside = std::min(WAY_IN_leftM, std::max(0.f, road.width * .5f - ambulanceBody.halfWidth));
    return road.start(out) + road.direction(out) * along + left(road.direction(in)) * aside;
}
} // namespace

float Incident::elapsed(float now) const {
    const float heldNow = awaySince ? now - *awaySince : 0;
    return now - startedAt - held - heldNow;
}
int Incident::secondsLeft(float now) const {
    return std::max(0, int(std::ceil(REPORT_LIMIT_MS / 1000 - elapsed(now))));
}
void Incident::followJumps(Point player, float now) {
    const auto before = std::exchange(last, player);
    if (!before)
        return;
    const float moved = distance(*before, player), gap = distance(player, at);
    const bool away = gap > LEAVE_DISTANCE;
    const bool jumpedAway = moved > JUMP_METRES && away && !awaySince;
    const TraceResume scope(span);
    if (jumpedAway) {
        awaySince = now;
        log("incident_jump", {{"jumpM", moved}, {"gapM", gap}});
        return;
    }
    const bool back = awaySince && !away;
    if (!back)
        return;
    const float seconds = now - *awaySince;
    held += seconds;
    awaySince.reset();
    log("incident_resumed", {{"heldS", seconds}});
}

namespace {
// Wide enough for the vehicles, on the ground.
bool passable(const Road& road) {
    return road.layer() == 0 && road.width >= WAY_IN_widthM;
}
// approachPath's streets walked outward from beside `scene` along `start`, `metres` long where they go on.
vector<Point> walkOut(const Graph& graph, Point scene, Step start, float metres) {
    int edge = start.edge, out = start.sign;
    const auto& first = graph.roads[size_t(edge)];
    float from = clamp(dot(scene - first.start(out), first.direction(out)), 0.f, first.length());
    vector<Point> points;
    std::unordered_set<int> walked;
    float total = 0;
    int streets = 0;
    while (total < metres && streets < int(WAY_IN_streets)) {
        walked.insert(edge);
        const auto& road = graph.roads[size_t(edge)];
        const int node = road.endNode(out);
        const auto& end = graph.nodes[size_t(node)];
        const float length = road.length();
        // Short of a junction's box, so the way rounds the corner between the two lanes.
        const float rounded = end.junction() ? std::min(end.radius, (length - from) * .5f) : 0;
        const float span = std::max(0.f, length - from - rounded);
        const int steps = std::max(1, int(std::ceil(span / WAY_IN_stepM)));
        for (int k = 0; k <= steps; ++k) {
            const Point p = inbound(road, out, from + span * float(k) / float(steps));
            const bool repeated = !points.empty() && distance(points.back(), p) < .05f;
            if (!repeated)
                points.push_back(p);
        }
        total += length - from;
        // Streets that can be driven in along first (the Web walks one-way streets outward, so its vehicles
        // come in against them), then any.
        vector<Step> ways, against;
        for (const auto& step : end.out) {
            const bool open = !walked.contains(step.edge) && passable(graph.roads[size_t(step.edge)]);
            if (!open)
                continue;
            const auto& next = graph.roads[size_t(step.edge)];
            const bool drivable = next.lanes(-step.sign) > 0 && !next.closed();
            (drivable ? ways : against).push_back(step);
        }
        const auto& choices = ways.empty() ? against : ways;
        if (choices.empty())
            break;
        const auto chain = size_t(std::max(0, graph.chainOf(edge).chain));
        const auto& next = choices[(size_t(streets) * 7 + chain) % choices.size()];
        streets += end.junction() ? 1 : 0;
        edge = next.edge;
        out = next.sign;
        from = 0;
        if (end.junction())
            from = std::min(end.radius, graph.roads[size_t(edge)].length() * .5f);
    }
    return points;
}
} // namespace

vector<Point> approachPath(const Graph& graph, Point scene, float metres, float stopShort) {
    const vector<Point> straight{scene + Point{metres * .5f, 0}, scene + Point{stopShort, 0}};
    const auto hit = graph.locate(scene, WAY_IN_reachM, {}, 0, true, 0);
    if (!hit || !passable(graph.roads[size_t(hit.step.edge)]))
        return straight;
    // On the side of the axis the scene lies on, so a vehicle comes up the lane of the car that struck them;
    // on a one-way street against its way, so it comes in along it. Why not the Web's toward the segment's
    // end whatever the lane: it may come up the oncoming lane.
    const auto& first = graph.roads[size_t(hit.step.edge)];
    int out = -hit.step.sign;
    const bool onLeft = hit.side >= 0;
    const bool wrongWay = first.lanes(-out) == 0 || (!onLeft && first.lanes(out) > 0);
    if (wrongWay)
        out = -out;
    auto points = walkOut(graph, scene, {hit.step.edge, out}, metres);
    // A street that ends right there (the scene beyond a dead end) leaves no way to drive in, down to a
    // single point: from its other end then, up the lane across. Why not the longer of the two always: a
    // way in cut at the loaded roads' edge is still one, and it stays in the scene's lane.
    const float outward = lengthOf(points);
    if (outward < metres * .5f) {
        auto back = walkOut(graph, scene, {hit.step.edge, -out}, metres);
        if (lengthOf(back) > outward)
            points = std::move(back);
    }
    // Neither end leads anywhere (a scrap of a street): the straight way, or nobody would ever come.
    const bool tooShort = lengthOf(points) < stopShort + leastWayM;
    if (tooShort)
        return straight;
    std::ranges::reverse(points);
    // Cut `stopShort` before the scene.
    float cut = stopShort;
    while (points.size() > 2 && cut > 0) {
        const Point last = points.back(), before = points[points.size() - 2];
        const float piece = distance(last, before);
        if (piece > cut) {
            points.back() = mix(last, before, cut / piece);
            break;
        }
        cut -= piece;
        points.pop_back();
    }
    return points;
}

OnPath pointAlong(const vector<Point>& path, float along) {
    float rest = along;
    for (size_t i = 1; i < path.size(); ++i) {
        const Point a = path[i - 1], b = path[i];
        const float length = distance(a, b);
        const bool here = rest <= length || i + 1 == path.size();
        if (here && length > 0)
            return {mix(a, b, clamp(rest / length, 0.f, 1.f)), unit(b - a)};
        rest -= length;
    }
    return {path.empty() ? Point{} : path.back(), {0, 1}};
}

void Game::startIncident(int victim) {
    traffic.knockDown(victim, true);
    if (accident) {
        accident->victims.push_back(victim);
        return;
    }
    Incident fresh;
    fresh.victims = {victim};
    const auto* person = traffic.person(victim);
    fresh.at = person ? person->pose.p : driver.car.p;
    fresh.height = driver.car.height;
    fresh.startedAt = seconds;
    {
        const TraceSpan scope("incident");
        fresh.span = Trace::current();
        log("incident_begin", {{"x", fresh.at.x}, {"z", fresh.at.z}});
    }
    accident = std::move(fresh);
}

bool Game::callService(Service service) {
    if (!accident || accident->responder(service).called)
        return false;
    auto& vehicle = accident->responder(service);
    vehicle.called = true;
    const auto began = std::chrono::steady_clock::now();
    const bool medical = service == Service::ambulance;
    // The patrol car stands POLICE_SHORT_M behind the ambulance, on the same way in.
    vehicle.path = approachPath(city->graph, accident->at, medical ? APPROACH_ambulance : APPROACH_police,
                                ambulanceShortM + (medical ? 0 : POLICE_SHORT_M));
    vehicle.length = lengthOf(vehicle.path);
    vehicle.progress = 0;
    vehicle.calledAt = seconds;
    vehicle.arrivedAt.reset();
    vehicle.pose.model = medical ? "ambulance" : "police_patrol";
    vehicle.pose.tint = rgb(PATROL_PAINT);
    const auto start = pointAlong(vehicle.path, 0);
    vehicle.pose.p = start.p;
    vehicle.pose.yaw = yawOf(start.dir);
    vehicle.pose.height = city->roadHeight(start.p, accident->height, 0);
    const TraceResume scope(accident->span);
    log("incident_called", {{"service", nameOf(service)},
                            {"length", vehicle.length},
                            {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                               std::chrono::steady_clock::now() - began)
                                               .count()}});
    return true;
}

void Game::closeIncident() {
    if (!accident)
        return;
    {
        const TraceResume scope(accident->span);
        log("incident_closed", {{"fled", accident->fled}, {"reported", accident->police.called}});
    }
    // Whoever still lies there is no longer waited for: taken off the street as the town's people are.
    for (const int id : accident->victims)
        traffic.release(id);
    accident.reset();
}

void Game::driveResponder(Service service, float dt) {
    auto& vehicle = accident->responder(service);
    const bool medical = service == Service::ambulance;
    const float step =
        std::min(vehicle.left(), (medical ? RESPONDER_SPEED_ambulance : RESPONDER_SPEED_police) * dt);
    const auto next = pointAlong(vehicle.path, vehicle.progress + step);
    // At the scene it stops behind what stands on its way: the player's car, the queue, the ambulance.
    const auto body = medical ? ambulanceBody : Traffic::Driver{.pose = vehicle.pose}.dimensions();
    const BodySweep reach(next.p, next.dir, vehicle.pose.height, {body.halfLength + gapM, body.halfWidth});
    const auto stands = [&] {
        const bool behindAmbulance = !medical && accident->ambulance.arrivedAt && !accident->rescued &&
                                     reach.vehicle(accident->ambulance.pose, ambulanceBody);
        return behindAmbulance || reach.vehicle(driver.car, playerBody) ||
               (parked && reach.vehicle(parked->car, playerBody)) ||
               std::ranges::any_of(traffic.cars, [&](const Traffic::Driver& other) {
                   return reach.vehicle(other.pose, other.dimensions()).has_value();
               });
    };
    const bool settles = vehicle.left() < settleM && stands();
    if (!settles) {
        vehicle.progress += step;
        auto& pose = vehicle.pose;
        const float turn = angleDelta(pose.yaw, yawOf(next.dir));
        pose.p = next.p;
        // Eased: the way's points turn a corner in a few straight pieces.
        pose.yaw += turn * saturate(dt * 6);
        pose.height =
            approach(pose.height, city->roadHeight(next.p, pose.height, 0) + Road::streetLift, dt, 10);
        pose.rollWheels(step, 0, 0);
    }
    const bool there = settles || vehicle.left() <= 0;
    if (!there)
        return;
    vehicle.arrivedAt = seconds;
    // As far as it goes (the way left in the state).
    vehicle.progress = vehicle.length;
    const TraceResume scope(accident->span);
    log("incident_arrived", {{"service", nameOf(service)}, {"gapM", distance(vehicle.pose.p, accident->at)}});
    say(medical ? text::toast_ambulanceArrived : text::toast_policeArrived, false, 5);
}

void Game::flee(bool left, float gap) {
    auto& scene = *accident;
    scene.fled = true;
    // A bystander calls instead (emergency.ts update); the driver is booked for leaving the victim.
    callService(Service::ambulance);
    const bool chased = prefs.rules && police.enabled;
    {
        const TraceResume scope(scene.span);
        log("hit_and_run", {{"reason", left ? "left" : "overdue"}, {"gapM", gap}, {"chased", chased}});
    }
    if (!prefs.rules) {
        // main.ts's ゴッドモード: nobody follows, and nothing is booked.
        say(text::toast_hitAndRunWaived, true, 6);
        return;
    }
    if (!police.enabled) {
        // With the police off there is nobody to chase the driver, and a violation is caught as it is
        // committed (enter): so is this one.
        const TraceResume scope(scene.span);
        book(charge(law::Kind::hitAndRun), 0);
        return;
    }
    // The patrol car on its way in, if one was called, turns to the driver (startPursuit).
    scene.police.called = true;
    scene.police.path.clear();
    scene.police.arrivedAt.reset();
    police.startHitAndRun(*this, scene.span);
    say(text::toast_hitAndRun, true, 6);
}

void Game::leaveSceneForDay() {
    // Also while away by a jump. Why not spared as in updateIncident: that only stops the clock until the
    // driver is back, and the next day has no scene to come back to.
    const bool leaves = accident && !accident->ambulance.called && !accident->fled && prefs.rules;
    if (!leaves)
        return;
    auto& scene = *accident;
    scene.fled = true;
    const TraceResume scope(scene.span);
    log("hit_and_run", {{"reason", "day"}, {"gapM", distance(position(), scene.at)}, {"chased", false}});
    // The Web's accident goes on the next day, to the 60 s and the chase. Here the next day begins at home
    // from the title, away from the scene, and Game::nextDay closes it: so the driver is named from the plate
    // as after a getaway (notified by post, the day's points with it), or caught as committed with no police.
    const auto ticket = charge(law::Kind::hitAndRun);
    const int id = commit(ticket, 0);
    if (!id)
        return;
    stamp(stampRules::violationWord, shortLabel(ticket.name));
    if (police.enabled)
        noticeTicket(id, Ticket::Detector::Patrol);
    else
        cite(id, Ticket::Detector::Spot);
}

void Game::updateIncident(float dt) {
    // The chase first, as emergency.ts update; an arrest closes the scene.
    if (police.hitAndRun)
        police.updateHitAndRun(*this, dt);
    if (!accident || !playing())
        return;
    auto& scene = *accident;
    const Point player = position();
    const float gap = distance(player, scene.at);
    scene.followJumps(player, seconds);
    // Held by the police (a stop, a story told), the driver neither leaves nor lets the deadline pass. The
    // Mac's own: the Web's clock runs on there, and a ひき逃げ chase would begin at the officer's side.
    const bool heldHere = police.holdCar();
    if (heldHere && !scene.awaySince)
        scene.held += dt;
    // Away by a jump is not leaving.
    const bool left = gap > LEAVE_DISTANCE && !scene.awaySince;
    const bool overdue = scene.elapsed(seconds) > REPORT_LIMIT_MS / 1000;
    const bool flees = !scene.ambulance.called && !scene.fled && !heldHere && (left || overdue);
    if (flees) {
        flee(left, gap);
        return;
    }
    for (const auto service : {Service::ambulance, Service::police})
        if (scene.responder(service).coming())
            driveResponder(service, dt);
    const auto done = [&](const Responder& vehicle, float ms) {
        return vehicle.arrivedAt && seconds - *vehicle.arrivedAt > ms / 1000;
    };
    if (!scene.rescued && done(scene.ambulance, RESCUE_AFTER_MS)) {
        scene.rescued = true;
        for (const int id : scene.victims)
            traffic.rescue(id);
        scene.ambulance.path.clear();
        say(text::toast_rescued, false, 5);
        return;
    }
    // While the driver is chased the scene stays open (the Web closes it once they are away, and hides the
    // patrol car behind them with it).
    const bool over = done(scene.police, POLICE_DONE_MS) || left;
    // A driver who left with nobody after them (the rules or the police off) and no patrol car on its way:
    // the ambulance's was the last call on the scene, and the card would stand there with nothing to say.
    const bool nobodyComes = scene.fled && !scene.police.shown();
    if (!scene.rescued || police.hitAndRun || !(over || nobodyComes))
        return;
    if (nobodyComes) {
        closeIncident();
        return;
    }
    // Not after a ひき逃げ: the bystander's call told the police.
    const bool reported = scene.police.called || scene.fled;
    closeIncident();
    say(reported ? text::toast_incidentClosed : text::notify_notReported, !reported, 5);
}

// ---------------------------------------------------------------- the ひき逃げ chase

void Police::startHitAndRun(Game& game, const Trace& span) {
    hitAndRun = HitAndRun{.startedAt = game.seconds, .span = span};
}
int Police::chargeHitAndRun(Game& game) {
    // main.ts law.book(…, "patrol"): caught as it is booked, with no seal of its own (the arrest screen has
    // one).
    const int id = game.commit(charge(law::Kind::hitAndRun), 0);
    if (id)
        game.cite(id, Ticket::Detector::Patrol);
    return id;
}
void Police::endHitAndRun(Game& game) {
    dropHitAndRun(game);
    game.closeIncident();
}
void Police::dropHitAndRun(Game& game) {
    if (auto* car = hitAndRun ? unit(hitAndRun->unit) : nullptr)
        giveUp(game.traffic, *car);
    hitAndRun.reset();
}
void Police::waiveHitAndRun(Game& game) {
    if (!hitAndRun)
        return;
    {
        const TraceResume scope(hitAndRun->span);
        log("hit_and_run_dropped", {{"reason", "rules"}});
    }
    dropHitAndRun(game);
    game.say(text::toast_hitAndRunWaived, true, 6);
}
void Police::leaveHitAndRun(Game& game) {
    if (hitAndRun) {
        // Entered, not booked: a unit that sees the car would take it for a violation of that place and
        // begin a pursuit there.
        const TraceResume scope(hitAndRun->span);
        game.commit(charge(law::Kind::hitAndRun), 0);
        log("hit_and_run_dropped", {{"reason", "warp"}});
    }
    endHitAndRun(game);
}

bool Police::sendChaser(Game& game, float under) {
    auto& c = *hitAndRun;
    const float now = game.seconds;
    const auto user = game.trafficPlayer();
    const TraceResume scope(c.span);
    // At once where nobody chases yet; one spot a step where a car already does (sendProbes).
    const bool takesOver = unit(c.unit) != nullptr;
    const auto sent = sendAfter({*game.city, game.traffic, user, now}, under, takesOver ? c.asked : 0,
                                takesOver ? 1 : sendProbes);
    const auto& id = sent.id;
    c.tries = uint16_t(c.tries + sent.tries);
    c.askingUs += int(sent.durationUs);
    c.asked = uint16_t(takesOver && !id ? c.asked + 1 : 0);
    const bool asksOn = c.asked > 0 && c.asked < sendProbes;
    if (asksOn)
        return false;
    // Once a round, with what its steps came to: a line a step was six in a row every few seconds.
    if (!id)
        log("police_spawn_missed",
            {{"tries", c.tries}, {"streets", sent.streets}, {"durationUs", c.askingUs}});
    // With no spot free it is tried again; the 90 s run on.
    c.asked = c.tries = 0;
    c.askingUs = 0;
    c.sendAt = now + (id ? takeOverS : sendAgainS);
    if (!id)
        return false;
    const int before = std::exchange(c.unit, *id);
    // Lights and siren on at once.
    join(game.traffic, *unit(*id), game.position(), game.walking ? 0 : game.driver.layer, now);
    const auto relieved = std::ranges::find(units, before, &Unit::car);
    if (relieved == units.end())
        return true;
    const auto* body = carOf(game.traffic, *relieved);
    const Point apart = body ? body->pose.p - game.position() : Point{};
    const bool inView = body && length(apart) < LINGER_nearM && dot(apart, heading(game.driver.car.yaw)) >= 0;
    if (inView)
        giveUp(game.traffic, *relieved);
    else
        offDuty(game.traffic, size_t(relieved - units.begin()), "relieved");
    return true;
}
void Police::callOff(Game& game) {
    const auto chased = hitAndRun;
    clear(game.traffic, "cleared");
    if (!chased)
        return;
    const TraceResume scope(chased->span);
    game.book(charge(law::Kind::hitAndRun), 0);
}

void Police::updateHitAndRun(Game& game, float dt) {
    // A stop or a story has the driver: beginStop took the case, or the story's end does.
    if (holdCar())
        return;
    auto& c = *hitAndRun;
    const float now = game.seconds;
    auto* chaser = unit(c.unit);
    auto* body = chaser ? carOf(game.traffic, *chaser) : nullptr;
    const bool sends = !body && now >= c.sendAt;
    if (sends) {
        const bool came = sendChaser(game, pursuit::none);
        c.unit = came ? c.unit : 0;
        chaser = unit(c.unit);
        body = chaser ? carOf(game.traffic, *chaser) : nullptr;
    }
    const Point player = game.position();
    if (body) {
        chaser->target = player;
        chaser->targetLayer = game.walking ? 0 : game.driver.layer;
        // The chaser is a car on the streets: beside CATCH_M, it has a driver who stands when it stands too
        // within STOP_GAP_M, as a pursuit does, or at the end of the way the roads give toward someone off
        // them, or held by other cars for heldUpS with its officers seeing them (they walk the rest). The
        // Web's drives straight up to the driver through whatever is there; here the queue the accident made
        // held it 26 m short for good. Why heldUpS: one waiting at a line or for someone crossing goes on.
        const float d = distance(body->pose.p, player);
        const bool bothStand =
            std::abs(body->speed) * 3.6f < STOPPED_KMH && game.driver.groundSpeed() * 3.6f < STOPPED_KMH;
        const bool sees = pursuit::sees(body->pose.p, body->pose.yaw, player, false);
        const bool heldUp = std::string_view(body->constraint) == "traffic" && body->wait > heldUpS && sees;
        const bool pulledUp = bothStand && (d < STOP_GAP_M || heldUp);
        const bool reached = d < CATCH_M || pulledUp || asNearAsRoadsGo(*chaser, *body, player, d);
        c.closeFor = reached ? c.closeFor + dt : 0;
        // The driver drove on where the streets lead the car a long way round: one starting nearer by road
        // takes over. The Web's needs none, faster than the driver and straight through the blocks; here one
        // sent at the scene had 1.1 km of one-way streets to a driver standing 240 m from it, and never came
        // within 180 m in the 90 s. Why past SPAWN.nearM only: none is sent from farther than that.
        const auto& guide = body->guide;
        const float left = guide.route.empty() ? pursuit::none : guide.remaining();
        const bool longWay = !reached && left > SPAWN_nearM && now >= c.sendAt;
        if (longWay)
            sendChaser(game, left * takeOverPart);
    }
    const bool caught = c.closeFor > CATCH_S;
    const bool later = !caught && now - c.startedAt > IDENTIFIED_AFTER_MS / 1000;
    if (caught || later)
        hitAndRunArrest(game, later);
}

void Police::hitAndRunArrest(Game& game, bool later) {
    const auto c = *hitAndRun;
    // pursuitDirector.ts hitAndRunArrest: a pursuit on is folded into the case, its units back on patrol.
    vector<int> records;
    int stage = 0;
    if (chase) {
        records = caseRecords();
        stage = chase->esc.stage;
        for (const int id : chase->unitIds)
            if (auto* u = unit(id))
                giveUp(game.traffic, *u);
        heli.leave();
        checkpoint.reset();
        guide.clear();
        radioLines.clear();
        chase.reset();
    }
    {
        const TraceResume scope(c.span);
        // The pursuit's records are caught with it. The Web leaves them 未検挙 under a story that names them
        // among the charges.
        for (const int id : records)
            game.cite(id, Ticket::Detector::Patrol);
        if (const int id = chargeHitAndRun(game))
            records.push_back(id);
        log("incident_arrested", {{"later", later}, {"ticketIds", records}});
    }
    hitAndRun.reset();
    if (auto* chaser = unit(c.unit)) {
        if (later)
            giveUp(game.traffic, *chaser);
        else
            hold(game.traffic, *chaser, game.seconds);
    }
    game.closeIncident();
    storyFor(game, later ? pursuit::StoryKind::laterArrest : pursuit::StoryKind::arrest, records, stage,
             later ? Then::arrestLater : Then::arrest, &c.span);
}
} // namespace tokyo
