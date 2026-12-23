// 警察 (item ③): the pursuit after a violation a unit saw, its 緊急配備 and radio, how it ends and the driver
// identified after a getaway (src/game/pursuitDirector.ts with main.ts book, startPursuit and the units'
// events of updatePatrol). The roadside scene is B7's: until then a stop holds the car SHOT_PATROL_S, says
// what the case comes to and tickets it (knowledge/mac-police.md).
#include "Game.hpp"
#include "ParkingLaw.hpp"
#include <algorithm>

namespace tokyo {
namespace {
using namespace pursuit::rules;
namespace text = pursuit::text;

pursuit::CaseRecord caseRecord(const Ticket& t) {
    return {t.kind, t.points, t.fine, t.criminal};
}
vector<pursuit::CaseRecord> caseOf(const Game& game, const vector<int>& ids) {
    vector<pursuit::CaseRecord> records;
    for (const int id : ids)
        if (const auto* t = game.ticket(id))
            records.push_back(caseRecord(*t));
    return records;
}
const char* seenKey(Police::Kind kind) {
    switch (kind) {
    case Police::Kind::unmarked:
        return text::notify_seenBy_unmarked;
    case Police::Kind::shirobai:
        return text::notify_seenBy_shirobai;
    default:
        return text::notify_seenBy_patrol;
    }
}
const char* escapedKey(Police::Kind kind) {
    switch (kind) {
    case Police::Kind::unmarked:
        return text::notify_escaped_unmarked;
    case Police::Kind::shirobai:
        return text::notify_escaped_shirobai;
    default:
        return text::notify_escaped_patrol;
    }
}
const char* issueName(pursuit::Issue issue) {
    switch (issue) {
    case pursuit::Issue::junction:
        return "junction";
    case pursuit::Issue::crossing:
        return "crossing";
    case pursuit::Issue::noStopping:
        return "noStopping";
    case pursuit::Issue::notAtKerb:
        return "notAtKerb";
    case pursuit::Issue::rightLane:
        return "rightLane";
    }
    return "junction";
}
// pursuitLaw.ts 危険運転致傷 by `item` (4 or 10) for an injury of `injuryPoints` 付加点数 (traffic.ts
// dangerousInjuryViolation): the 特定違反行為 points, the label and the article from traffic.ts.
Ticket dangerousTicket(int item, int injuryPoints) {
    const auto* row = std::ranges::find(DANGEROUS_POINTS, injuryPoints, &DangerousPoints::injury);
    if (row == std::end(DANGEROUS_POINTS))
        row = std::ranges::find(DANGEROUS_POINTS, DANGEROUS_FALLBACK_INJURY, &DangerousPoints::injury);
    auto ticket = charge(law::Kind::dangerousInjury);
    ticket.name = string(DANGEROUS_LABEL_BEFORE) + row->label + DANGEROUS_LABEL_AFTER;
    ticket.article = DANGEROUS_ARTICLE_BEFORE + std::to_string(item) + DANGEROUS_ARTICLE_AFTER;
    ticket.points = row->points;
    ticket.fine = 0;
    ticket.criminal = true;
    return ticket;
}
// main.ts stopSite: where the car stands, for the officer's judging of the stop (trafficStop.ts).
pursuit::StopSite stopSite(const Game& game) {
    const auto& graph = game.city->graph;
    const auto& car = game.driver.car;
    const auto m = graph.locate(car.p, STOP_SITE_REACH_M, heading(car.yaw), car.height);
    if (!m)
        return {};
    const auto& road = graph.roads[size_t(m.step.edge)];
    const auto near = noStoppingAt(*game.city, m, game.ruleClock());
    // The carriageway's left edge for the way the car goes, less the car's half width (the Web's 0.92 m).
    const float kerbGap = std::max(0.f, road.laneSpan() * .5f - m.side - body::OWN_WIDTH_HALF);
    const float leftLane = road.laneOffset(m.step.sign, 0) - road.laneWidth(m.step.sign) * .5f;
    const bool rightLane = road.lanes(m.step.sign) >= 2 && m.side < leftLane;
    return {near.junction, near.crossing, near.posted, kerbGap, rightLane};
}
// An officer's line from the loudspeaker of the car at `from` (main.ts officerSay): its loudness falls off
// as spatialAudio.ts loudnessAt has it, the cabin's insulation left out (the Mac has no cabin acoustics).
Speech loudspeaker(const Game& game, Point from, std::string_view line) {
    const float d = distance(from, game.driver.car.p);
    const float near = std::max(d, LOUDSPEAKER_ref) - LOUDSPEAKER_ref;
    const float gain = LOUDSPEAKER_ref / (LOUDSPEAKER_ref + LOUDSPEAKER_rolloff * near);
    const float volume = d > LOUDSPEAKER_range ? 0.f : std::min(1.f, gain * SPEECH_FALLBACK_boost);
    return {string(line), volume, SPEECH_FALLBACK_rate, SPEECH_FALLBACK_pitch};
}
Json idsOf(const vector<int>& ids) {
    return Json(ids);
}
} // namespace

const char* Police::name(pursuit::End end) {
    switch (end) {
    case pursuit::End::pulledOver:
        return "pulledOver";
    case pursuit::End::gaveUp:
        return "gaveUp";
    case pursuit::End::boxedIn:
        return "boxedIn";
    case pursuit::End::crashed:
        return "crashed";
    case pursuit::End::checkpoint:
        return "checkpoint";
    case pursuit::End::escaped:
        return "escaped";
    }
    return "pulledOver";
}
std::optional<pursuit::End> Police::endNamed(const string& text) {
    using enum pursuit::End;
    for (const auto end : {pulledOver, gaveUp, boxedIn, crashed, checkpoint, escaped})
        if (text == name(end))
            return end;
    return std::nullopt;
}
const char* Police::name(pursuit::Disposal disposal) {
    switch (disposal) {
    case pursuit::Disposal::blue:
        return "blue";
    case pursuit::Disposal::red:
        return "red";
    case pursuit::Disposal::voluntary:
        return "voluntary";
    case pursuit::Disposal::arrest:
        return "arrest";
    }
    return "blue";
}

bool Police::enforcing() const {
    const bool engaged = std::ranges::any_of(
        units, [](const Unit& u) { return u.state == State::pursuing || u.state == State::ticketing; });
    // The Mac has no ticket dialog, arrest screen nor ひき逃げ chase yet (B7–B9): those stay false.
    return pursuit::isEnforcing({engaged, chase || stop || identify, false, false, false});
}
bool Police::dealing() const {
    const bool engaged = std::ranges::any_of(
        units, [](const Unit& u) { return u.state == State::pursuing || u.state == State::ticketing; });
    return engaged || chase || stop;
}
vector<Police::Siren> Police::sirens(const Traffic& traffic, Point listener, Point facing, Point velocity,
                                     float now) const {
    vector<Siren> heard;
    for (const auto& u : units) {
        // main.ts updatePolice: the siren with the lights, while pursuing (not while ticketing at the stop).
        const bool sounding = u.state == State::pursuing && now >= u.lightsAt;
        const auto* car = sounding ? carOf(traffic, u) : nullptr;
        if (!car)
            continue;
        const Point to = car->pose.p - listener;
        const float d = length(to);
        const float factor =
            pursuit::doppler(car->pose.p, heading(car->pose.yaw) * car->speed, listener, velocity);
        // Where it sounds from across the view: its bearing's sine off the way the camera looks.
        const float pan = d > 0 ? -dot(to, left(facing)) / d : 0.f;
        heard.push_back(
            {u.car, d, pursuit::sirenGain(d), pan, factor, pursuit::sirenHz(now - u.lightsAt) * factor});
    }
    std::ranges::sort(heard, {}, &Siren::distance);
    return heard;
}
bool Police::identifyNow() {
    if (!identify)
        return false;
    identify->left = 0;
    return true;
}
void Police::holdStop(double seconds) {
    if (chase)
        chase->esc.holdStop(seconds);
}
void Police::crashed(float now) {
    lastCrashAt = now;
}

bool Police::spotted(Unit& unit, int id, float now) {
    unit.seen.push_back(id);
    if (unit.state == State::pursuing)
        return false;
    unit.state = State::pursuing;
    unit.releasedAt.reset();
    // The pursuit's end is decided here (managed), also through an unmarked car's quiet tail.
    unit.managed = true;
    unit.chaseAt = 0;
    unit.chaseGoal.reset();
    unit.chaseShort = false;
    const bool unmarked = unit.kind == Kind::unmarked;
    unit.lightsAt = now + (unmarked ? UNMARKED_TAIL_MS / 1000 : 0);
    return !unmarked;
}

void Police::booked(Game& game, int id, bool accident) {
    const auto* record = game.ticket(id);
    if (!record)
        return;
    const float now = game.seconds;
    // pursuitDirector.onViolation: what 危険運転致傷 reads, and the conduct of a driver fleeing.
    if (chase) {
        if (record->kind == law::Kind::signal)
            chase->lastRedAt = now;
        if (record->kind == law::Kind::speed)
            chase->lastSpeedingAt = now;
        chase->conduct.onViolation(record->kind, chase->esc.fleeing);
    }
    // pursuitDirector.witness: part of the case while a stop is on, or the pursuit can see the car.
    const auto joins = [&] {
        if (stop) {
            stop->records.push_back(id);
            return true;
        }
        const bool seen = chase && chase->inSight;
        auto* lead = seen ? unit(chase->lead) : nullptr;
        if (!lead)
            return false;
        lead->seen.push_back(id);
        return true;
    };
    if (accident) {
        game.cite(id, Ticket::Detector::Accident);
        // The Web's toast.rammed stands apart from the accident's notice; the Mac's one line carries both.
        const bool rammed = rammedAt && *rammedAt >= now;
        rammedAt.reset();
        const string line = ticketLine(*game.ticket(id));
        if (rammed)
            game.say(line + "　" + text::toast_rammed, true, 6);
        else
            game.say(line, true, 5);
        joins();
        return;
    }
    if (joins()) {
        game.say(ticketLine(*record), true, 5);
        return;
    }
    // A unit that sees the car: the one dealing with it (pursuing or ticketing, else the nearest, as main.ts
    // `police`), else the first that saw it.
    const Point car = game.driver.car.p;
    const auto sees = [&](const Unit& u) {
        const auto* body = carOf(game.traffic, u);
        return body && pursuit::sees(body->pose.p, body->pose.yaw, car, u.state == State::ticketing);
    };
    const auto gap = [&](const Unit& u) {
        const auto* body = carOf(game.traffic, u);
        return body ? distance(body->pose.p, car) : pursuit::none;
    };
    Unit* dealing = nullptr;
    for (auto& u : units) {
        const bool engaged = u.state == State::pursuing || u.state == State::ticketing;
        const bool nearer = !dealing || gap(u) < gap(*dealing);
        if (engaged) {
            dealing = &u;
            break;
        }
        if (nearer)
            dealing = &u;
    }
    Unit* seer = dealing && sees(*dealing) ? dealing : nullptr;
    for (auto& u : units)
        if (!seer && sees(u))
            seer = &u;
    if (!seer) {
        game.say(pursuit::text::fill(text::notify_uncaught, {{"label", record->name}}), true, 5);
        return;
    }
    const string label = record->name;
    const bool handedBack = game.automatic;
    if (spotted(*seer, id, now))
        startPursuit(game, *seer);
    string line = pursuit::text::fill(seenKey(seer->kind), {{"label", label}});
    // main.ts stopAutopilot's toast beside the notice: the Mac shows one line.
    if (handedBack && !game.automatic)
        line += string("　") + text::toast_autopilotOff;
    game.say(line, true, 5);
}

void Police::startPursuit(Game& game, Unit& unit) {
    const auto* body = carOf(game.traffic, unit);
    if (body)
        game.speak(loudspeaker(game, body->pose.p, text::police_callStop));
    // Pulling over is the driver's to do: the self-driving hands the car back (main.ts stopAutopilot's toast;
    // booked writes it beside the notice of what was seen).
    const bool handedBack = game.automatic;
    game.automatic = false;
    if (handedBack)
        game.say(text::toast_autopilotOff, true, 5);
    const auto ids = unit.seen;
    // main.ts startPursuit logs patrol_pursuit whatever pursuitDirector.begin makes of it: under the stop's
    // or the pursuit's span when one is on (the Web's span is the violation's, which the Mac's ledger
    // keeps no span of).
    const auto logged = [&] { log("patrol_pursuit", {{"unitKind", name(unit.kind)}, {"ticketIds", ids}}); };
    // pursuitDirector.begin: not while a stop is on; a unit joins the pursuit that is.
    if (stop) {
        const TraceResume scope(stop->span);
        logged();
        return;
    }
    if (chase) {
        if (std::ranges::find(chase->unitIds, unit.car) == chase->unitIds.end())
            chase->unitIds.push_back(unit.car);
        unit.managed = true;
        const TraceResume scope(chase->span);
        logged();
        return;
    }
    unit.managed = true;
    unit.target = game.driver.car.p;
    Chase fresh;
    fresh.lead = unit.car;
    fresh.unitIds = {unit.car};
    fresh.lastSeen = game.driver.car.p;
    fresh.article67 = std::ranges::any_of(ids, [&](int id) {
        const auto* t = game.ticket(id);
        return t && t->kind == law::Kind::unlicensed;
    });
    {
        const TraceSpan scope("pursuit");
        fresh.span = Trace::current();
        log("pursuit_begin",
            {{"unitKind", name(unit.kind)}, {"article67", fresh.article67}, {"ticketIds", ids}});
        logged();
    }
    if (fresh.article67)
        game.say(text::notify_article67, true, 5);
    chase = std::move(fresh);
}

void Police::callout(Game& game, const Unit& unit) {
    const bool lead = chase && unit.car == chase->lead;
    const auto* body = carOf(game.traffic, unit);
    if (!lead || !body)
        return;
    const auto key = pursuit::calloutKey(chase->calls, chase->esc.fleeing, chase->esc.stage);
    ++chase->calls;
    game.speak(loudspeaker(game, body->pose.p, text::of(key)));
}

void Police::direct(Game& game, float dt) {
    const float now = game.seconds;
    // pursuitDirector.ts finish and escaped's setTimeout: the radio's panel goes some seconds after the end.
    // Why game seconds and not the clock's: a pause holds the pursuit, and the panel with it.
    const bool radioDone = radioClearAt && now >= *radioClearAt;
    if (radioDone) {
        radioLines.clear();
        radioClearAt.reset();
    }
    // policePatrol.ts update's events: an unmarked car's beacon up after its tail (the pursuit shows then),
    // and the loudspeaker every CALLOUT_EVERY once the lights are on.
    for (auto& unit : units) {
        if (unit.state != State::pursuing)
            continue;
        const bool lightsUp = now >= unit.lightsAt;
        const bool shows = unit.kind == Kind::unmarked && lightsUp && unit.lastCallout < unit.lightsAt;
        const bool calls = lightsUp && now - unit.lastCallout > CALLOUT_EVERY / 1000;
        if (calls)
            unit.lastCallout = now;
        if (shows)
            startPursuit(game, unit);
        else if (calls && unit.managed)
            callout(game, unit);
    }
    // pursuitDirector.ts update: the helicopter flies whatever else is on, off after the pursuit too.
    updateHeli(game, dt);
    if (stop)
        updateStop(game, dt);
    else if (chase)
        updateChase(game, dt);
    updateIdentify(game, dt);
}

void Police::updateChase(Game& game, float dt) {
    auto& c = *chase;
    const float now = game.seconds;
    // Units taken off duty (or cleared) leave the pursuit; with none left the car got away.
    std::erase_if(c.unitIds, [&](int id) { return !unit(id) || !carOf(game.traffic, *unit(id)); });
    if (!unit(c.lead)) {
        if (c.unitIds.empty()) {
            finish(game, pursuit::End::escaped);
            return;
        }
        c.lead = c.unitIds.front();
    }
    const Point car = game.driver.car.p;
    float nearest = pursuit::none, counted = pursuit::none;
    int close = 0;
    for (const int id : c.unitIds) {
        const auto& u = *unit(id);
        const auto& body = *carOf(game.traffic, u);
        const float d = distance(body.pose.p, car);
        nearest = std::min(nearest, d);
        close += d < BOXED_RANGE_M ? 1 : 0;
        // A unit that stands at the end of the nearest way the roads give to where the car stands, more
        // than STOP_GAP_M short of it (the car stopped off the roads: under a viaduct, in a yard), and
        // sees the car counts as within STOP_GAP_M for the stop. The Mac's own: the Web counts the gap
        // alone, and such a pursuit would never end (its unit cannot come nearer, the car stands, the
        // stages rise and the 取締り中 holds every action). Why not drive the unit off the roads to the
        // car: the traffic's cars follow routes. Why within LOST_M (where the pursuit has the car in sight,
        // inSight) and not SIGHT or pursuit::sees with its field ahead: past SIGHT a car parked deeper off
        // the roads would hold the pursuit for good all the same, while past LOST_M it ends as escaped;
        // and a unit stopped at the road's end to look for the car turns to it, its car often beside it,
        // where that field does not reach. A unit across a river seldom gets here: where a bridge leads
        // over, its way ends on the car's bank.
        const bool atGoal = u.chaseGoal && distance(*u.chaseGoal, c.lastSeen) <= chaseGoalStillM;
        const bool arrived = body.guide.route.empty() || body.guide.remaining() < CRUISE_ARRIVED_M;
        const bool standing = std::abs(body.speed) * 3.6f < STOPPED_KMH;
        const bool asNearAsRoadsGo = u.chaseShort && atGoal && arrived && standing && d < LOST_M;
        counted = std::min(counted, asNearAsRoadsGo ? 0.f : d);
    }
    // The helicopter keeps the car in sight unless buildings or a deck come between (asked twice a second).
    if (now - c.heliCheckAt > HELI_SIGHT_MS / 1000) {
        c.heliCheckAt = now;
        c.heliSees = heli.state == pursuit::HeliState::orbit && heliSight(game, heli.position);
    }
    c.inSight = nearest < LOST_M || c.heliSees;
    if (c.inSight)
        c.lastSeen = car;
    for (const int id : c.unitIds)
        unit(id)->target = c.lastSeen;
    const float kmh = game.driver.speed * 3.6f;
    pursuit::Input input;
    input.dt = dt;
    input.speedKmh = kmh;
    input.throttle = game.keys.throttle;
    input.nearestUnit = counted;
    input.unitsClose = close;
    input.heliSees = c.heliSees;
    input.atCheckpoint = checkpoint && checkpoint->site.contains(car);
    input.sinceCrash = now - lastCrashAt;
    const auto events = c.esc.update(input);
    // The traffic and the people a fleeing driver puts in danger (pursuitDirector.ts othersNear): the town's,
    // not the police's own cars.
    int others = 0;
    for (const auto& other : game.traffic.cars)
        others += !other.official && distance(other.pose.p, car) < OTHERS_NEAR_M ? 1 : 0;
    for (const auto& person : game.traffic.people)
        others += distance(person.pose.p, car) < OTHERS_NEAR_M ? 1 : 0;
    const auto limit = game.limit > 0 ? std::optional(float(game.limit)) : std::nullopt;
    c.conduct.observe(dt, {c.esc.fleeing, std::abs(kmh), limit, others});
    if (c.conduct.take())
        game.book(charge(law::Kind::safeDriving, text::violationDetail_chaseReckless), 0);
    if (!chase)
        return;
    checkOfficer(game);
    for (const auto& event : events) {
        if (!chase)
            return;
        if (event.type == pursuit::Event::Type::fleeing)
            fleeing(game);
        else if (event.type == pursuit::Event::Type::stage)
            onStage(game, event.stage);
        else {
            finish(game, event.end);
            return;
        }
    }
    updateRadio(game);
}

void Police::onStage(Game& game, int stage) {
    if (stage == 3) {
        stageThree(game);
        return;
    }
    const TraceResume scope(chase->span);
    if (stage != 2) {
        log("pursuit_stage", {{"pursuitStage", stage}});
        return;
    }
    // 緊急配備: the first MANHUNT_UNITS of BACKUP_KINDS where spawnPatrol finds a spot, each with what the
    // lead saw, pursuing toward where the car was last seen. Apart from MAX_PATROLS, as main.ts spawnUnit
    // never asks it. Why copies and no reference across the spawn: it grows units and the traffic's cars.
    const auto* lead = unit(chase->lead);
    const vector<int> seen = lead ? lead->seen : vector<int>{};
    const Point target = chase->lastSeen;
    const auto user = game.trafficPlayer();
    const World world{*game.city, game.traffic, user, game.seconds};
    int called = 0;
    for (size_t i = 0; i < size_t(MANHUNT_UNITS) && i < std::size(BACKUP_KINDS); ++i) {
        const auto kind = kindNamed(BACKUP_KINDS[i]);
        const auto id = kind ? spawnPatrol(world, *kind) : std::nullopt;
        if (!id)
            continue;
        auto& backup = *unit(*id);
        backup.seen = seen;
        join(game.traffic, backup, target, game.seconds);
        chase->unitIds.push_back(*id);
        ++called;
    }
    chase->radio.push_back(pursuit::text::fill(text::radio_dispatch, {{"place", game.address}}));
    for (const float n : RADIO_ACK_UNITS)
        chase->radio.push_back(pursuit::text::fill(text::radio_ack, {{"n", std::to_string(int(n))}}));
    game.say(text::notify_manhunt, true, 5);
    log("pursuit_stage", {{"pursuitStage", stage}, {"backupUnits", called}});
}

void Police::join(Traffic& traffic, Unit& unit, Point target, float now) {
    unit.state = State::pursuing;
    unit.managed = true;
    unit.releasedAt.reset();
    unit.target = target;
    unit.lightsAt = now;
    unit.lastCallout = now;
    // The cruise spawnPatrol gave it is dropped (driver.cancelPlanning): the pursuing branch of update plans
    // its way to the target on its next turn.
    unit.cruiseTarget.reset();
    unit.replan = false;
    unit.stuckAt.reset();
    unit.blockedFor = unit.countedWait = 0;
    unit.chaseAt = 0;
    unit.chaseGoal.reset();
    unit.chaseShort = false;
    if (auto* car = carOf(traffic, unit)) {
        car->guide = Guidance{};
        car->routeOffset = {};
        // Lit from this step, as update would light it on the next (the Web's lightsOn is read, not set).
        car->beacons = car->emergency = true;
    }
}

void Police::updateRadio(Game& game) {
    auto& c = *chase;
    const float now = game.seconds;
    const bool due = !c.radio.empty() && now - c.radioAt >= RADIO_GAP_S;
    if (!due)
        return;
    string line = std::move(c.radio.front());
    c.radio.erase(c.radio.begin());
    c.radioAt = now;
    showRadio(game, std::move(line));
}

void Police::showRadio(Game& game, string line) {
    // main.ts radioVoice's speechSynthesis line, the Mac's AVSpeechUtterance (no spatial voice).
    game.speak({line, RADIO_FALLBACK_volume, RADIO_FALLBACK_rate, 1});
    radioLines.push_back(std::move(line));
    while (radioLines.size() > size_t(RADIO_LINES))
        radioLines.erase(radioLines.begin());
}

void Police::updateIdentify(Game& game, float dt) {
    if (!identify || chase || stop)
        return;
    identify->left -= dt;
    if (identify->left > 0)
        return;
    const Identify named = std::move(*identify);
    identify.reset();
    const auto kind = pursuit::laterDisposal(caseOf(game, named.records));
    game.say(text::notify_identified, true, 6);
    const TraceResume scope(named.span);
    log("pursuit_identified",
        {{"laterKind", kind == pursuit::Later::laterArrest ? "laterArrest" : "laterVisit"},
         {"ticketIds", idsOf(named.records)}});
    // The story of the visit or the arrest comes with B8; a grave case is caught now all the same.
    if (kind == pursuit::Later::laterArrest)
        for (const int id : named.records)
            game.cite(id, Ticket::Detector::Patrol);
}

void Police::fleeing(Game& game) {
    auto& c = *chase;
    game.say(text::notify_fledProcedure, true, 6);
    // A 第67条 stop disobeyed: 停止命令違反, once (main.ts reaches it only through the API on the Mac, which
    // has no driving while suspended to stop).
    if (c.article67 && !c.ignoredBooked) {
        c.ignoredBooked = true;
        game.book(charge(law::Kind::ignoredStop, text::violationDetail_fled), 0);
    }
    const TraceResume scope(chase->span);
    log("pursuit_fleeing");
}

vector<int> Police::caseRecords() const {
    vector<int> all;
    for (const int id : chase->unitIds)
        if (const auto* u = unit(id))
            all.insert(all.end(), u->seen.begin(), u->seen.end());
    if (const auto* lead = unit(chase->lead))
        all.insert(all.end(), lead->seen.begin(), lead->seen.end());
    // Once each, in the order they happened: the ledger's ids count up as records are made.
    std::ranges::sort(all);
    const auto [first, last] = std::ranges::unique(all);
    all.erase(first, last);
    return all;
}

void Police::criminal(Game& game, const vector<int>& records, const char* why, const char* key,
                      const Trace& span) {
    // pursuitLaw.ts fledRecords and law.toCriminal: Game::toCriminal takes only a record with a 反則金.
    vector<int> changed;
    for (const int id : records)
        if (game.toCriminal(id, why))
            changed.push_back(id);
    if (changed.empty())
        return;
    const TraceResume scope(span);
    log("pursuit_criminal", {{"why", key}, {"ticketIds", idsOf(changed)}});
}

void Police::finish(Game& game, pursuit::End end) {
    const auto records = caseRecords();
    Chase c = std::move(*chase);
    chase.reset();
    lastEnd = end;
    const bool fled = c.esc.fleeing;
    {
        const TraceResume scope(c.span);
        log("pursuit_end", {{"pursuitEnd", name(end)},
                            {"fled", fled},
                            {"pursuitStage", c.esc.stage},
                            {"records", records.size()},
                            {"ticketIds", idsOf(records)}});
    }
    if (fled)
        criminal(game, records, text::procedure_fled, "procedure.fled", c.span);
    const auto* lead = unit(c.lead);
    const Kind leadKind = lead ? lead->kind : Kind::patrol;
    const float now = game.seconds;
    heli.leave();
    if (end == pursuit::End::escaped) {
        // The 検問 is taken down; its patrol car goes back on patrol with the rest.
        checkpoint.reset();
        // The plate was read: the offences come as notices, the units go back on patrol, and the driver is
        // named IDENTIFY_S.plain later (the Mac has no Y to post it: never IDENTIFY_S.posted).
        for (const int id : records)
            game.noticeTicket(id, Ticket::Detector::Patrol);
        for (const int id : c.unitIds)
            if (auto* u = unit(id))
                giveUp(game.traffic, *u);
        showRadio(game, text::radio_lost);
        radioClearAt = now + RADIO_CLEAR_MS_lost / 1000;
        game.say(escapedKey(leadKind), true, 6);
        identify = Identify{IDENTIFY_S_plain, records, c.esc.stage, c.span};
        return;
    }
    // The radio says no more of what was waiting: the car stopped.
    c.radio.clear();
    showRadio(game, text::radio_caught);
    radioClearAt = now + RADIO_CLEAR_MS_caught / 1000;
    chase = std::move(c);
    beginStop(game, end, fled, chase->esc.stage, chase->esc.elapsed, records);
}

void Police::hold(Traffic& traffic, Unit& unit, float now) {
    unit.state = State::ticketing;
    unit.lightsAt = std::min(unit.lightsAt, now);
    if (auto* car = carOf(traffic, unit))
        car->held = true;
}
void Police::giveUp(Traffic& traffic, Unit& unit) {
    unit.seen.clear();
    unit.managed = false;
    unit.target.reset();
    unit.state = State::cruising;
    // A street to patrol to from where it is (policePatrol.ts cruise), drawn by the next update.
    unit.cruiseTarget.reset();
    unit.replan = false;
    unit.retryAt = 0;
    unit.chaseGoal.reset();
    unit.chaseShort = false;
    if (auto* car = carOf(traffic, unit))
        car->guide = Guidance{};
}
void Police::release(Traffic& traffic, Unit& unit, float now) {
    giveUp(traffic, unit);
    unit.releasedAt = now;
    unit.state = State::leaving;
    unit.leaveUntil = now + LEAVE_MS / 1000;
}

void Police::beginStop(Game& game, pursuit::End end, bool fled, int stage, double elapsed,
                       vector<int> records) {
    const Trace pursuitSpan = chase->span;
    const auto ids = chase->unitIds;
    chase.reset();
    const float now = game.seconds;
    const auto& player = game.driver.car;
    // The unit nearest the car comes to it and stops just behind, on the first clear spot.
    Unit* near = unit(ids.empty() ? 0 : ids.front());
    for (const int id : ids) {
        auto* u = unit(id);
        const auto* body = u ? carOf(game.traffic, *u) : nullptr;
        const auto* best = near ? carOf(game.traffic, *near) : nullptr;
        const bool nearer =
            body && (!best || distance(body->pose.p, player.p) < distance(best->pose.p, player.p));
        if (nearer)
            near = u;
    }
    if (!near) {
        // No unit to stop the car: nobody stays at the 検問 either.
        checkpoint.reset();
        return;
    }
    auto* car = carOf(game.traffic, *near);
    const Point back = heading(player.yaw);
    const auto clear = [&](Point at) {
        for (const auto& other : game.traffic.cars)
            if (other.id != near->car && distance(other.pose.p, at) < SPOT_CLEAR_M)
                return false;
        const bool parkedThere = game.parked && distance(game.parked->car.p, at) < SPOT_CLEAR_M;
        return distance(player.p, at) >= SPOT_CLEAR_M && !parkedThere;
    };
    std::optional<Point> spot;
    for (const float d : BEHIND_M) {
        const Point at = player.p - back * d;
        if (!spot && clear(at))
            spot = at;
    }
    if (spot && car) {
        // pursuitDirector.ts placeAt: put down there facing the car's way, standing.
        const auto m = game.city->graph.locate(*spot, 10, back, player.height);
        const auto& road = m ? &game.city->graph.roads[size_t(m.step.edge)] : nullptr;
        car->pose.p = *spot;
        car->pose.yaw = player.yaw;
        car->pose.height = road ? road->height(*spot) + road->pavementLift() : player.height;
        car->speed = 0;
        car->guide = Guidance{};
        car->routeOffset = {};
        car->parked = false;
    }
    for (const int id : ids)
        if (auto* u = unit(id))
            hold(game.traffic, *u, now);
    Stop fresh;
    fresh.unit = near->car;
    fresh.end = end;
    fresh.fled = fled;
    fresh.stage = stage;
    fresh.records = std::move(records);
    {
        const TraceResume parent(pursuitSpan);
        const TraceSpan scope("stop");
        fresh.span = Trace::current();
    }
    const bool unlicensed = std::ranges::any_of(fresh.records, [&](int id) {
        const auto* t = game.ticket(id);
        return t && t->kind == law::Kind::unlicensed;
    });
    if (unlicensed)
        criminal(game, fresh.records, text::procedure_unlicensed, "procedure.unlicensed", fresh.span);
    const auto cases = caseOf(game, fresh.records);
    fresh.disposal = pursuit::decideDisposal(cases, fled, pursuit::isCaught(end));
    pursuit::PullOverInput judged;
    judged.site = stopSite(game);
    // pursuitDirector.ts beginStop: the left indicator within SIGNALLED_WITHIN_MS before the stop.
    judged.signalled = now - game.indicatorSeen[0] < SIGNALLED_WITHIN_MS / 1000;
    judged.hazards = game.driver.hazards;
    judged.secondsToStop = float(elapsed);
    judged.end = end;
    fresh.verdict = pursuit::judgePullOver(judged);
    if (car)
        game.speak(loudspeaker(game, car->pose.p, fled ? text::police_callStayFled : text::police_callStay));
    auto issues = Json::array();
    for (const auto issue : fresh.verdict.issues)
        issues.push_back(issueName(issue));
    {
        const TraceResume scope(fresh.span);
        log("stop_begin", {{"pursuitEnd", name(end)},
                           {"disposal", name(fresh.disposal)},
                           {"safe", fresh.verdict.safe},
                           {"issues", std::move(issues)},
                           {"ticketIds", idsOf(fresh.records)}});
    }
    stop = std::move(fresh);
}

void Police::updateStop(Game& game, float dt) {
    auto& s = *stop;
    s.t += dt;
    // B7 walks the officer up and talks at the window; until then the patrol shot's length, then the
    // disposal's line (trafficStop.ts dialogueSteps' dispose step) and the ticket.
    if (s.t < SHOT_PATROL_S)
        return;
    const bool unlicensed = std::ranges::any_of(s.records, [&](int id) {
        const auto* t = game.ticket(id);
        return t && t->kind == law::Kind::unlicensed;
    });
    const auto steps = pursuit::dialogueSteps(s.disposal, false, unlicensed);
    const auto dispose = std::ranges::find(steps, pursuit::StepId::dispose, &pursuit::DialogueStep::id);
    // pursuitDirector.ts showStep and lineParams: the stricter red line after a flight, the charges named.
    const bool redFled = s.disposal == pursuit::Disposal::red && s.fled;
    const std::string_view said = redFled                  ? text::stop_line_redFled
                                  : dispose != steps.end() ? text::of(dispose->line)
                                                           : text::stop_line_blue;
    string charges, list;
    int listed = 0, named = 0;
    for (const int id : s.records) {
        const auto* t = game.ticket(id);
        if (!t || t->absorbedBy)
            continue;
        if (listed < STOP_LINE_MAX_offences)
            list +=
                (listed++ ? STOP_LINE_JOIN_offences : "") +
                pursuit::text::fill(text::stop_offenceItem, {{"label", t->name}, {"article", t->article}});
        if (t->criminal && named < STOP_LINE_MAX_charges)
            charges += (named++ ? STOP_LINE_JOIN_charges : "") + t->name;
    }
    const char* speaker = s.unit && unit(s.unit) && unit(s.unit)->kind == Kind::shirobai
                              ? text::stop_speaker_rider
                              : text::stop_speaker_officer;
    // pursuitDirector.ts lineParams: where the first record was booked, else where the car is.
    const auto* first = s.records.empty() ? nullptr : game.ticket(s.records.front());
    const string place = first && !first->place.empty() ? first->place : game.address;
    const string line = pursuit::text::fill(said, {{"list", list.empty() ? STOP_LINE_NONE : list},
                                                   {"place", place},
                                                   {"charges", charges.empty() ? list : charges}});
    game.say(string(speaker) + "「" + line + "」", true, 6);
    game.speak({line, 1, SPEECH_FALLBACK_rate, SPEECH_FALLBACK_pitch});
    {
        const TraceResume scope(s.span);
        for (const int id : s.records) {
            const auto* t = game.ticket(id);
            if (t && t->status != Ticket::Status::Caught)
                game.cite(id, Ticket::Detector::Patrol);
        }
        log("stop_ticket", {{"disposal", name(s.disposal)},
                            {"ticketIds", idsOf(s.records)},
                            {"totalPoints", game.record.points}});
    }
    endStop(game);
}

void Police::endStop(Game& game) {
    const Stop s = std::move(*stop);
    stop.reset();
    {
        const TraceResume scope(s.span);
        log("stop_end", {{"disposal", name(s.disposal)}});
    }
    // Whatever way the stop ended, the 検問 is taken down (pursuitDirector.ts endStop).
    checkpoint.reset();
    // Every unit of it drives on, siren off (pursuitDirector.ts endStop: the managed ones and the stop's).
    for (auto& u : units)
        if (u.managed || u.car == s.unit)
            release(game.traffic, u, game.seconds);
    game.driver.hazards = false;
}

void Police::unitHit(Game& game, int id, const pursuit::UnitImpact& facts) {
    auto* hit = unit(id);
    if (!hit)
        return;
    const float now = game.seconds;
    const bool engaged = chase || (stop && stop->unit == id);
    auto impact = facts;
    impact.engaged = engaged;
    impact.earlierHits = chase ? int(std::ranges::count_if(
                                     chase->hits, [&](float t) { return now - t < HITS_WINDOW_MS / 1000; }))
                               : 0;
    if (chase)
        chase->hits.push_back(now);
    const bool deliberate = pursuit::isDeliberateRam(impact);
    {
        // Under the pursuit's span, or the stop's; elsewhere where it is.
        const TraceResume scope(chase ? chase->span : stop ? stop->span : Trace::current());
        log("pursuit_unit_hit", {{"unitKind", name(hit->kind)},
                                 {"deliberate", deliberate},
                                 {"speedKmh", int(std::round(impact.playerKmh))}});
    }
    if (!deliberate)
        return;
    game.book(charge(law::Kind::obstruction, text::violationDetail_rammed), 0);
    game.book(charge(law::Kind::propertyDamage, text::violationDetail_rammed), 0);
    game.say(text::toast_rammed, true, 6);
    rammedAt = now;
}

void Police::injured(Game& game, float kmh, int injury, std::span<const int> accident) {
    const float now = game.seconds;
    lastCrashAt = now;
    if (!chase)
        return;
    auto& c = *chase;
    const auto limit = game.limit > 0 ? std::optional(float(game.limit)) : std::nullopt;
    const auto redAgo = c.lastRedAt ? std::optional((now - *c.lastRedAt) * 1000) : std::nullopt;
    const auto charged = pursuit::chaseInjuryCharge({c.esc.fleeing, kmh, limit, redAgo});
    const string kmhText = std::to_string(int(std::round(kmh)));
    if (!charged.dangerous) {
        game.book(charge(law::Kind::negligentInjury,
                         pursuit::text::fill(text::violationDetail_chaseInjury, {{"kmh", kmhText}})),
                  0, kmh / 3.6f);
        return;
    }
    const auto* hurt = game.ticket(injury);
    auto ticket = dangerousTicket(charged.item, hurt ? hurt->points : DANGEROUS_FALLBACK_INJURY);
    ticket.detail = charged.item == 4
                        ? pursuit::text::fill(text::violationDetail_dangerousSpeed,
                                              {{"kmh", kmhText}, {"limit", std::to_string(game.limit)}})
                        : pursuit::text::fill(text::violationDetail_dangerousRed, {{"kmh", kmhText}});
    const int into = game.book(ticket, 0, kmh / 3.6f);
    if (!into)
        return;
    // The 特定違反行為 points stand for the accident's, and for the red run or the speeding it came from.
    vector<int> taken(accident.begin(), accident.end());
    const auto means = charged.item == 10 ? law::Kind::signal : law::Kind::speed;
    for (const auto& t : game.tickets) {
        const bool recent = now - t.seconds < MEANS_WINDOW_MS / 1000;
        if (recent && t.kind == means)
            taken.push_back(t.id);
    }
    game.absorb(taken, into);
    for (const int id : taken)
        if (auto* t = game.findTicket(id))
            t->procedure = text::procedure_absorbed;
    const auto* booked = game.ticket(into);
    const TraceResume scope(c.span);
    log("pursuit_dangerous_injury",
        {{"item", charged.item}, {"points", booked ? booked->points : 0}, {"ticketId", into}});
}

std::optional<int> Police::witness(Game& game, law::Kind kind) {
    if (!enabled)
        return std::nullopt;
    const Point car = game.driver.car.p;
    const bool seen = std::ranges::any_of(units, [&](const Unit& u) {
        const auto* body = carOf(game.traffic, u);
        return body && pursuit::sees(body->pose.p, body->pose.yaw, car, u.state == State::ticketing);
    });
    if (!seen)
        return std::nullopt;
    const int id = game.book(charge(kind), 0);
    return id ? std::optional(id) : std::nullopt;
}
bool Police::advance(Game& game, double seconds) {
    if (!chase)
        return false;
    const bool wasFleeing = chase->esc.fleeing;
    chase->esc.fleeing = true;
    chase->esc.elapsed += seconds;
    // A car standing by the unit would end it 2.5 s later: the stages first (pursuitDirector.debugAdvance).
    chase->esc.holdStop(DEBUG_HOLD_S);
    if (!wasFleeing)
        fleeing(game);
    return true;
}
bool Police::end(Game& game, pursuit::End how) {
    if (!chase)
        return false;
    finish(game, how);
    return true;
}
} // namespace tokyo
