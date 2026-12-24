// 警察 (item ③): the roadside stop's scene (src/game/pursuitDirector.ts updateGuide and updateStop to
// endStop, src/game/pursuitScene.ts StopOfficer and placeCamera, main.ts stopSite): the guide while called
// over, the patrol car's shot, the officer walking up from its door, the talk at the window, the ticket and
// the farewell. PoliceChase.cpp begins the stop; the pure parts are Pursuit.cpp's (knowledge/mac-police.md).
#include "Game.hpp"
#include "ParkingLaw.hpp"
#include <algorithm>

namespace tokyo {
namespace {
using namespace pursuit::rules;
namespace text = pursuit::text;

Json idsOf(const vector<int>& ids) {
    return Json(ids);
}
// A point `local` in the frame of a car standing `pose` (x its left, y up, z forward; pursuitScene.ts local:
// the quaternion of the car's body, its height the body's, rideHeight over the ground).
F3 inCar(const Pose& car, F3 local) {
    return transform(car.body(), local);
}
} // namespace

std::optional<Action> guideAction(pursuit::text::Key key) {
    if (key == pursuit::text::Key::stop_guide_signal)
        return Action::IndicatorsL;
    if (key == pursuit::text::Key::stop_guide_hazards)
        return Action::Hazard;
    return std::nullopt;
}

pursuit::StopSite Police::stopSite(const City& city, const Pose& car, RuleClock at) {
    const auto& graph = city.graph;
    const auto m = graph.locate(car.p, STOP_SITE_REACH_M, heading(car.yaw), car.height);
    if (!m)
        return {};
    const auto& road = graph.roads[size_t(m.step.edge)];
    const auto near = noStoppingAt(city, m, at);
    // The carriageway's left edge for the way the car goes, less the car's half width (the Web's 0.92 m).
    const float kerbGap = std::max(0.f, road.laneSpan() * .5f - m.side - body::OWN_WIDTH_HALF);
    const float leftLane = road.laneOffset(m.step.sign, 0) - road.laneWidth(m.step.sign) * .5f;
    const bool rightLane = road.lanes(m.step.sign) >= 2 && m.side < leftLane;
    return {near.junction, near.crossing, near.posted, kerbGap, rightLane};
}

const char* Police::name(pursuit::Issue issue) {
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
const char* Police::name(Shot shot) {
    switch (shot) {
    case Shot::none:
        return "none";
    case Shot::patrol:
        return "patrol";
    case Shot::walk:
        return "walk";
    case Shot::window:
        return "window";
    }
    return "none";
}
const char* Police::name(Officer::State state) {
    switch (state) {
    case Officer::State::gone:
        return "gone";
    case Officer::State::walk:
        return "walk";
    case Officer::State::stand:
        return "stand";
    case Officer::State::back:
        return "back";
    }
    return "gone";
}
const char* Police::name(pursuit::Phase phase) {
    switch (phase) {
    case pursuit::Phase::patrolShot:
        return "patrolShot";
    case pursuit::Phase::walk:
        return "walk";
    case pursuit::Phase::window:
        return "window";
    case pursuit::Phase::farewell:
        return "farewell";
    case pursuit::Phase::done:
        return "done";
    }
    return "done";
}
const char* Police::name(pursuit::StepId step) {
    switch (step) {
    case pursuit::StepId::knock:
        return "knock";
    case pursuit::StepId::licence:
        return "licence";
    case pursuit::StepId::offence:
        return "offence";
    case pursuit::StepId::confirm:
        return "confirm";
    case pursuit::StepId::objection:
        return "objection";
    case pursuit::StepId::dispose:
        return "dispose";
    case pursuit::StepId::farewell:
        return "farewell";
    }
    return "knock";
}
const char* Police::name(pursuit::Choice choice) {
    switch (choice) {
    case pursuit::Choice::openWindow:
        return "openWindow";
    case pursuit::Choice::showLicence:
        return "showLicence";
    case pursuit::Choice::watch:
        return "watch";
    case pursuit::Choice::seen:
        return "seen";
    case pursuit::Choice::agree:
        return "agree";
    case pursuit::Choice::disagree:
        return "disagree";
    case pursuit::Choice::understood:
        return "understood";
    case pursuit::Choice::next:
        return "next";
    case pursuit::Choice::thanks:
        return "thanks";
    }
    return "next";
}
std::string_view Police::label(pursuit::Choice choice) {
    switch (choice) {
    case pursuit::Choice::openWindow:
        return text::stop_choice_openWindow;
    case pursuit::Choice::showLicence:
        return text::stop_choice_showLicence;
    case pursuit::Choice::watch:
        return text::stop_choice_watch;
    case pursuit::Choice::seen:
        return text::stop_choice_seen;
    case pursuit::Choice::agree:
        return text::stop_choice_agree;
    case pursuit::Choice::disagree:
        return text::stop_choice_disagree;
    case pursuit::Choice::understood:
        return text::stop_choice_understood;
    case pursuit::Choice::next:
        return text::stop_choice_next;
    case pursuit::Choice::thanks:
        return text::stop_choice_thanks;
    }
    return text::stop_choice_next;
}

void Police::updateGuide(const Game& game) {
    const auto& car = game.driver.car;
    const auto site = stopSite(*game.city, car, game.ruleClock());
    const float kmh = game.driver.speed * 3.6f;
    pursuit::GuideFacts facts;
    facts.signalling = game.seconds - game.indicatorSeen[0] < GUIDE_SIGNALLING_MS / 1000;
    facts.atKerb = site.kerbGap <= KERB_GAP_M;
    facts.safePlace = !site.junction && !site.crossing && !site.noStopping;
    facts.stopped = std::abs(kmh) < GUIDE_STOPPED_KMH;
    facts.hazards = game.driver.hazards;
    // 簡単操作 is not on the Mac (no driving assist): the guide names the keys, as the Web's リアル.
    facts.easy = false;
    guide = pursuit::guideSteps(facts);
}

std::optional<int> Police::clipOf(const Game& game, const vector<int>& records) {
    for (const int id : records)
        if (const auto* t = game.ticket(id); t && game.replayFrame(*t))
            return id;
    return std::nullopt;
}

pursuit::Phase Police::phase() const {
    if (!stop)
        return pursuit::Phase::done;
    if (stop->farewell)
        return pursuit::Phase::farewell;
    if (stop->shot == Shot::window)
        return pursuit::Phase::window;
    return stop->t < SHOT_PATROL_S ? pursuit::Phase::patrolShot : pursuit::Phase::walk;
}

Point Police::doorOf(const Game& game, const Stop& s) const {
    const auto* u = unit(s.unit);
    const auto* body = u ? carOf(game.traffic, *u) : nullptr;
    const auto& local = s.rider ? DOOR_BIKE : DOOR_CAR;
    const auto& at = body ? body->pose : game.driver.car;
    const F3 door = transform(pose(at.p, 0, at.yaw), F3{local[0], local[1], local[2]});
    return {door.x, door.z};
}

void Police::walkOfficer(Officer& o, float dt) {
    const bool walking = o.state == Officer::State::walk || o.state == Officer::State::back;
    if (!walking)
        return;
    o.walked = std::min(o.length, o.walked + dt * OFFICER_WALK_SPEED);
    const float k = o.length > 0 ? o.walked / o.length : 1;
    o.at = mix(o.from, o.to, k);
    if (o.length > 0)
        o.yaw = yawOf(o.to - o.from);
    o.phase += dt * OFFICER_WALK_SPEED * walkPhasePerMetre;
    const bool there = o.walked >= o.length - WALK_THERE_M;
    if (there && o.state == Officer::State::walk) {
        o.state = Officer::State::stand;
        o.yaw = o.faceYaw;
        return;
    }
    if (there)
        o.state = Officer::State::gone;
}

void Police::updateStop(Game& game, float dt) {
    auto& s = *stop;
    s.t += dt;
    if (s.farewell) {
        s.farewellT += dt;
        walkOfficer(s.officer, dt);
        if (s.farewellT > FAREWELL_SHOT_S)
            s.shot = Shot::none;
        // Back in the patrol car (the officer is gone at its door), or it has taken too long.
        const bool back = s.officer.state == Officer::State::gone;
        if (back || s.farewellT > FAREWELL_GIVE_UP_S)
            endStop(game);
        return;
    }
    // Back from the moment's replay (its screen took the ticks): on to the next step.
    if (s.waiting == Wait::clip) {
        s.waiting = Wait::none;
        ++s.at;
        showStep(game);
    }
    const bool farewellDue =
        s.farewellAskedT && s.t - *s.farewellAskedT > FAREWELL_WAIT_S && s.waiting == Wait::none;
    if (farewellDue) {
        leaveStop(game);
        return;
    }
    const auto& car = game.driver.car;
    const auto arrival = pursuit::arrivalPhase(s.t);
    const bool starts =
        arrival == pursuit::Phase::walk && s.officer.state == Officer::State::gone && !s.started;
    if (starts) {
        s.started = true;
        const F3 window = inCar(car, F3{WINDOW_AT_x, 0, WINDOW_AT_z});
        auto& o = s.officer;
        o.rider = s.rider;
        o.dress = pursuit::dressFor(game.moment().date.month, false);
        o.from = o.at = doorOf(game, s);
        o.to = {window.x, window.z};
        o.length = distance(o.from, o.to);
        o.walked = 0;
        o.yaw = yawOf(o.to - o.from);
        // Facing the car from its right (the Web's p.yaw + π/2: the car's left).
        o.faceYaw = yawOf(left(heading(car.yaw)));
        o.state = Officer::State::walk;
        if (auto* u = unit(s.unit))
            if (auto* body = carOf(game.traffic, *u))
                body->officerOut = true;
        s.shot = Shot::walk;
        s.shotAt = s.t;
    }
    walkOfficer(s.officer, dt);
    // At the window, or the window's time come with no officer to walk (the patrol car was lost: the Web's
    // model that did not load).
    const bool atWindow = s.officer.state == Officer::State::stand ||
                          (arrival == pursuit::Phase::window && s.officer.state == Officer::State::gone);
    if (!atWindow || s.shot == Shot::window)
        return;
    s.shot = Shot::window;
    s.shotAt = s.t;
    showStep(game);
}

void Police::showStep(Game& game) {
    auto& s = *stop;
    if (s.at >= s.steps.size())
        return;
    const auto& step = s.steps[s.at];
    const bool polite = pursuit::politeAtWindow(s.verdict, s.windowOpened, s.fled);
    const auto remark = text::of(pursuit::pullOverRemark(s.verdict, s.fled));
    const bool licence = step.id == pursuit::StepId::licence;
    const bool kindFarewell = step.id == pursuit::StepId::farewell && polite;
    const bool redFled =
        step.id == pursuit::StepId::dispose && s.disposal == pursuit::Disposal::red && s.fled;
    const bool knockFled = step.id == pursuit::StepId::knock && s.fled;
    const std::string_view said = kindFarewell ? text::stop_line_farewellKind
                                  : redFled    ? text::stop_line_redFled
                                  : knockFled  ? text::stop_line_knockFled
                                               : text::of(step.line);
    if (step.id == pursuit::StepId::farewell)
        s.farewellAskedT = s.t;
    // pursuitDirector.ts lineParams: the offences named with their articles (STOP_LINE_MAX), the crimes, and
    // where the first record was booked (else where the car is).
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
    const auto* first = s.records.empty() ? nullptr : game.ticket(s.records.front());
    const string place = first && !first->place.empty() ? first->place : game.address;
    const string line = pursuit::text::fill(said, {{"list", list.empty() ? STOP_LINE_NONE : list},
                                                   {"place", place},
                                                   {"charges", charges.empty() ? list : charges}});
    // The officer's own voice (not the loudspeaker): the remark on the stop before the licence.
    if (licence)
        game.speak({string(remark), 1, SPEECH_FALLBACK_rate, SPEECH_FALLBACK_pitch});
    game.speak({line, 1, SPEECH_FALLBACK_rate, SPEECH_FALLBACK_pitch});
    s.speaker = s.rider ? text::stop_speaker_rider : text::stop_speaker_officer;
    s.line = licence ? string(remark) + " " + line : line;
}

const pursuit::DialogueStep* Police::dialogue() const {
    // During the story the stop waits on its dispose step: its answers are not shown again.
    if (!stop || story)
        return nullptr;
    const auto& s = *stop;
    const bool shown = s.shot == Shot::window && !s.farewell && s.waiting == Wait::none && !s.line.empty();
    if (!shown || s.at >= s.steps.size())
        return nullptr;
    return &s.steps[s.at];
}

std::optional<int> Police::offenceShot(const Game& game) const {
    const auto* step = dialogue();
    const bool explaining = step && step->id == pursuit::StepId::offence;
    if (!explaining)
        return std::nullopt;
    for (const int id : stop->records)
        if (const auto* t = game.ticket(id); t && t->snapshot)
            return id;
    return std::nullopt;
}

bool Police::choose(Game& game, int option) {
    const auto* step = dialogue();
    const bool known = step && option >= 0 && option < int(step->choices.size());
    if (!known)
        return false;
    auto& s = *stop;
    const auto choice = step->choices[size_t(option)];
    const auto id = step->id;
    if (choice == pursuit::Choice::openWindow)
        s.windowOpened = true;
    if (choice == pursuit::Choice::watch) {
        // The moment's replay (Game::replayFrame); the officer is not in what is replayed (the moment was
        // before the stop). Back from it, the talk goes on (updateStop); with the moment gone, at once.
        s.line.clear();
        s.waiting = Wait::clip;
        const auto clip = clipOf(game, s.records);
        const auto* record = clip ? game.ticket(*clip) : nullptr;
        if (!record || !game.showReplayOf(*record)) {
            s.waiting = Wait::none;
            ++s.at;
            showStep(game);
        }
        return true;
    }
    if (id == pursuit::StepId::dispose) {
        dispose(game);
        return true;
    }
    if (id == pursuit::StepId::farewell) {
        leaveStop(game);
        return true;
    }
    const auto moved = pursuit::afterChoice(s.steps, s.at, choice);
    s.steps = moved.steps;
    s.at = moved.at;
    showStep(game);
    return true;
}

void Police::dispose(Game& game) {
    auto& s = *stop;
    s.line.clear();
    const bool ticketed = s.disposal == pursuit::Disposal::blue || s.disposal == pursuit::Disposal::red;
    if (ticketed) {
        // The ticket (main.ts openTicket): a modal to take; Game::closeTicket cites its records and hands
        // back (ticketTaken).
        s.waiting = Wait::ticket;
        if (!game.issueTicket(s.records, true, Ticket::Detector::Patrol))
            ticketTaken(game);
        return;
    }
    // 任意同行 and the arrest: the records are caught now, and the story follows; after it the stop ends, and
    // an arrest ends the day (a ひき逃げ in the case shows the arrest screen instead).
    {
        const TraceResume scope(s.span);
        for (const int id : s.records) {
            const auto* t = game.ticket(id);
            if (t && t->status != Ticket::Status::Caught)
                game.cite(id, Ticket::Detector::Patrol);
        }
    }
    cited(game);
    const bool voluntary = s.disposal == pursuit::Disposal::voluntary;
    const bool hitAndRun = std::ranges::any_of(s.records, [&](int id) {
        const auto* t = game.ticket(id);
        return t && t->kind == law::Kind::hitAndRun;
    });
    const Then then = hitAndRun ? Then::endStopArrest : voluntary ? Then::endStop : Then::endStopDayEnd;
    const auto records = s.records;
    const auto span = s.span;
    storyFor(game, voluntary ? pursuit::StoryKind::voluntary : pursuit::StoryKind::arrest, records, s.stage,
             then, &span);
}

const Trace* Police::ticketSpan() const {
    return stop && stop->waiting == Wait::ticket ? &stop->span : nullptr;
}

void Police::ticketTaken(Game& game) {
    if (!stop || stop->waiting != Wait::ticket)
        return;
    auto& s = *stop;
    s.waiting = Wait::none;
    cited(game);
    if (s.disposal == pursuit::Disposal::blue) {
        ++s.at;
        showStep(game);
        return;
    }
    // A 赤切符: the story of the summons, then the stop ends.
    const auto records = s.records;
    const auto span = s.span;
    storyFor(game, pursuit::StoryKind::redSummons, records, s.stage, Then::endStop, &span);
}

void Police::cited(Game& game) {
    const auto& s = *stop;
    const TraceResume scope(s.span);
    log("stop_ticket", {{"disposal", name(s.disposal)},
                        {"ticketIds", idsOf(s.records)},
                        {"totalPoints", game.record.points}});
}

void Police::leaveStop(Game& game) {
    auto& s = *stop;
    if (s.farewell)
        return;
    s.line.clear();
    s.farewell = true;
    s.farewellT = 0;
    auto& o = s.officer;
    if (o.state == Officer::State::gone)
        return;
    o.from = o.at;
    o.to = doorOf(game, s);
    o.length = distance(o.from, o.to);
    o.walked = 0;
    o.state = Officer::State::back;
}

void Police::endStop(Game& game) {
    const Stop s = std::move(*stop);
    stop.reset();
    {
        const TraceResume scope(s.span);
        log("stop_end", {{"disposal", name(s.disposal)}});
    }
    if (auto* u = unit(s.unit))
        if (auto* body = carOf(game.traffic, *u))
            body->officerOut = false;
    // Whatever way the stop ended, the 検問 is taken down (pursuitDirector.ts endStop); nobody of it stays
    // standing in the street (the officer was the stop's).
    checkpoint.reset();
    // Every unit of it drives on, siren off (pursuitDirector.ts endStop: the managed ones and the stop's).
    for (auto& u : units)
        if (u.managed || u.car == s.unit)
            release(game.traffic, u, game.seconds);
    game.driver.hazards = false;
}

float Police::officerHeight(const Game& game, Point p) {
    const auto& car = game.driver.car;
    const bool cut = game.form == RoadForm::Cut || game.form == RoadForm::Tunnel;
    const bool ownLevel = game.deck || game.underpass || cut;
    if (!ownLevel)
        return game.footHeight(p);
    // On a deck, in a cutting or a tunnel the officer stands on that road, beside the car. Why not
    // Game::footHeight there (the Web's groundAt, main.ts groundY without nearY): it reads the ground and
    // the street bridges alone, so on an expressway the officer stood metres under the deck, in an
    // underpass metres over the car on the ground above, and the walk's and the window's shots showed the
    // pavement or the sky (knowledge/mac-police.md).
    const auto* road = game.city->supportingRoad(p, car.height, game.driver.layer);
    return road ? road->height(p) + road->pavementLift() : car.height;
}

std::optional<Camera> Police::shotCamera(const Game& game) const {
    if (!stop || stop->shot == Shot::none)
        return std::nullopt;
    const auto& s = *stop;
    const auto& car = game.driver.car;
    const float t = s.t - s.shotAt;
    const auto officerAt = [&](float up) -> std::optional<F3> {
        if (s.officer.state == Officer::State::gone)
            return std::nullopt;
        return F3{s.officer.at.x, officerHeight(game, s.officer.at) + up, s.officer.at.z};
    };
    Camera camera;
    if (s.shot == Shot::patrol) {
        const auto* u = unit(s.unit);
        const auto* body = u ? carOf(game.traffic, *u) : nullptr;
        camera.eye = inCar(car, F3{SHOT_PATROL_x, SHOT_PATROL_y, SHOT_PATROL_z - t * SHOT_PATROL_drift});
        camera.target = body ? F3{body->pose.p.x, body->pose.height + physics::rideHeight + SHOT_PATROL_aimUp,
                                  body->pose.p.z}
                             : inCar(car, F3{SHOT_PATROL_noneX, SHOT_PATROL_noneY, SHOT_PATROL_noneZ});
        return camera;
    }
    if (s.shot == Shot::walk) {
        camera.eye = inCar(car, F3{SHOT_WALK_x, SHOT_WALK_y, SHOT_WALK_z});
        camera.target = officerAt(SHOT_WALK_aimUp)
                            .value_or(inCar(car, F3{SHOT_WALK_noneX, SHOT_WALK_noneY, SHOT_WALK_noneZ}));
        return camera;
    }
    const F3 window = inCar(car, F3{SHOT_WINDOW_windowX, SHOT_WINDOW_windowY, SHOT_WINDOW_windowZ});
    const F3 head = officerAt(SHOT_WINDOW_headUp)
                        .value_or(inCar(car, F3{SHOT_WINDOW_noneX, SHOT_WINDOW_noneY, SHOT_WINDOW_noneZ}));
    camera.eye = inCar(car, F3{SHOT_WINDOW_x, SHOT_WINDOW_y, SHOT_WINDOW_z});
    camera.target = window + (head - window) * SHOT_WINDOW_mix;
    return camera;
}
} // namespace tokyo
