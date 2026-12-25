#include "Pursuit.hpp"
#include <algorithm>
#include <cctype>
#include <cmath>
#include <iterator>
#include <numbers>

namespace tokyo::pursuit {
namespace {
using text::Key;
using namespace rules;

constexpr float escapeHold(int stage) {
    if (stage >= 3)
        return ESCAPE_HOLD_S_3;
    if (stage == 2)
        return ESCAPE_HOLD_S_2;
    return ESCAPE_HOLD_S_1;
}
// The Web's `fine !== 0`: a 反則金 or a criminal fine (null).
bool punishable(const CaseRecord& record) {
    return record.criminal || record.fine != 0;
}
template <std::size_t N> bool contains(const law::Kind (&kinds)[N], law::Kind kind) {
    return std::find(std::begin(kinds), std::end(kinds), kind) != std::end(kinds);
}
bool hasKind(std::span<const CaseRecord> records, law::Kind kind) {
    return std::any_of(records.begin(), records.end(),
                       [kind](const CaseRecord& r) { return r.kind == kind; });
}
} // namespace

// ---------------------------------------------------------------- the stages

void Escalation::holdStop(double seconds) {
    stopHeld = std::max(stopHeld, seconds);
    stoppedFor = 0;
}

std::vector<Event> Escalation::update(const Input& input) {
    if (ended)
        return {};
    std::vector<Event> events;
    elapsed += input.dt;
    if (fleeing)
        fledFor += input.dt;
    const bool startsFleeing = !fleeing && isFleeing(elapsed, input.speedKmh, input.nearestUnit);
    if (startsFleeing) {
        fleeing = true;
        events.push_back({Event::Type::fleeing});
    }
    const int due = stageAt(fledFor > 0 || fleeing ? elapsed : 0);
    while (fleeing && stage < due) {
        ++stage;
        events.push_back({Event::Type::stage, stage});
    }
    auto end = checkStop(input);
    if (!end)
        end = checkLost(input);
    if (end) {
        ended = end;
        events.push_back({Event::Type::end, 0, *end});
    }
    return events;
}

std::optional<End> Escalation::checkStop(const Input& input) {
    if (stopHeld > 0) {
        stopHeld = std::max(0.0, stopHeld - input.dt);
        return std::nullopt;
    }
    const bool isNear = input.nearestUnit < STOP_GAP_M || input.atCheckpoint;
    const bool isStanding = std::abs(input.speedKmh) < STOPPED_KMH && isNear;
    stoppedFor = isStanding ? stoppedFor + input.dt : 0;
    if (!isStanding)
        pushedWhileStopped = false;
    const bool isPushing = input.throttle > BOXED_THROTTLE;
    if (isStanding && isPushing)
        pushedWhileStopped = true;
    if (stoppedFor < STOP_HOLD_S)
        return std::nullopt;
    return stopKind({fleeing, input.atCheckpoint, input.sinceCrash, pushedWhileStopped, input.unitsClose});
}

std::optional<End> Escalation::checkLost(const Input& input) {
    const bool isLost = input.nearestUnit > LOST_M && !input.heliSees;
    lostFor = isLost ? lostFor + input.dt : 0;
    const bool isGone = isLost && lostFor >= escapeHold(stage);
    if (!isGone)
        return std::nullopt;
    return End::escaped;
}

bool isFleeing(double elapsed, float speedKmh, float nearestUnit) {
    const bool isGoingOn = elapsed >= GRACE_S && std::abs(speedKmh) > FLEE_KMH;
    const bool isStillMoving =
        elapsed >= GRACE_S * STILL_MOVING_GRACES && std::abs(speedKmh) > STILL_MOVING_KMH;
    const bool isPullingAway = nearestUnit > PULL_AWAY_M && nearestUnit < none;
    return isGoingOn || isStillMoving || isPullingAway;
}

int stageAt(double elapsed) {
    if (elapsed >= STAGE_AT_3)
        return 3;
    if (elapsed >= STAGE_AT_2)
        return 2;
    return 1;
}

End stopKind(const StopFacts& facts) {
    if (!facts.fleeing)
        return End::pulledOver;
    if (facts.atCheckpoint)
        return End::checkpoint;
    if (facts.sinceCrash < CRASH_RECENT_S)
        return End::crashed;
    const bool isBlocked = facts.pushed && facts.unitsClose > 0;
    if (isBlocked)
        return End::boxedIn;
    return End::gaveUp;
}

bool isCaught(End end) {
    return end == End::boxedIn || end == End::crashed || end == End::checkpoint;
}

Key calloutKey(int n, bool fleeing, int stage) {
    if (!fleeing)
        return n == 0 ? Key::police_callStop : Key::police_callStopShort;
    const bool isEven = n % 2 == 0;
    if (stage >= 3)
        return isEven ? Key::police_callStopDanger : Key::police_callTraffic;
    if (stage == 2)
        return isEven ? Key::police_callStopFirm : Key::police_callTraffic;
    return Key::police_callStopFirm;
}

bool isEnforcing(const EnforcementState& s) {
    return s.unitEngaged || s.pursuitBusy || s.ticketOpen || s.arrestShown || s.hitAndRunChase;
}

// ---------------------------------------------------------------- the law

float dangerousSpeedOver(float limit) {
    return limit <= DANGEROUS_SPEED_SPLIT_KMH ? DANGEROUS_OVER_LOW_KMH : DANGEROUS_OVER_HIGH_KMH;
}

InjuryCharge chaseInjuryCharge(const InjuryFacts& f) {
    const bool isNumericHighSpeed = f.limit && f.kmh >= *f.limit + dangerousSpeedOver(*f.limit);
    if (isNumericHighSpeed)
        return {true, 4};
    const bool isRedLinked = f.redRunAgoMs && *f.redRunAgoMs <= RED_LINK_MS;
    const bool isDeliberateRed = f.fleeing && isRedLinked && f.kmh >= SERIOUS_DANGER_KMH;
    if (isDeliberateRed)
        return {true, 10};
    return {};
}

bool isDangerousKind(law::Kind kind) {
    return contains(DANGEROUS_KINDS, kind);
}
bool isArrestKind(law::Kind kind) {
    return contains(ARREST_KINDS, kind);
}

void ChaseConduct::observe(double dt, const Facts& f) {
    const bool isOver = f.limit && f.kmh >= *f.limit + RECKLESS_OVER_KMH;
    const bool isEndangering = f.fleeing && isOver && f.othersNear > 0;
    if (isEndangering)
        dangerFor += dt;
}

void ChaseConduct::onViolation(law::Kind kind, bool fleeing) {
    const bool isCounted = fleeing && isDangerousKind(kind);
    if (!isCounted || std::find(kinds.begin(), kinds.end(), kind) != kinds.end())
        return;
    kinds.push_back(kind);
}

bool ChaseConduct::take() {
    if (booked)
        return false;
    const bool isDue = dangerFor >= RECKLESS_SECONDS || float(kinds.size()) >= RECKLESS_KINDS;
    if (isDue)
        booked = true;
    return isDue;
}

bool isDeliberateRam(const UnitImpact& i) {
    if (!i.engaged)
        return false;
    const bool isClosing = i.playerKmh - i.unitKmh >= RAM_closingKmh;
    const bool isStraightAt = i.angleDeg <= RAM_straightDeg && i.playerKmh >= RAM_straightKmh &&
                              i.throttle >= RAM_straightThrottle && isClosing;
    const bool isAgain = i.earlierHits >= 1 && i.angleDeg <= RAM_againDeg && i.playerKmh >= RAM_againKmh &&
                         i.throttle >= RAM_againThrottle;
    return isStraightAt || isAgain;
}

bool isDrivingAtOfficer(const OfficerApproach& a) {
    return a.engaged && a.kmh >= AT_OFFICER_kmh && a.headingDot >= AT_OFFICER_headingDot &&
           a.distance <= AT_OFFICER_reachM;
}

Disposal decideDisposal(std::span<const CaseRecord> records, bool fled, bool caught) {
    const bool isGrave =
        std::any_of(records.begin(), records.end(), [](const CaseRecord& r) { return isArrestKind(r.kind); });
    if (isGrave)
        return Disposal::arrest;
    const bool anyPunishable = std::any_of(records.begin(), records.end(), punishable);
    const bool isCaughtFleeing = fled && caught && anyPunishable;
    if (isCaughtFleeing)
        return Disposal::arrest;
    if (hasKind(records, law::Kind::unlicensed))
        return Disposal::voluntary;
    const bool anyCriminal =
        std::any_of(records.begin(), records.end(), [](const CaseRecord& r) { return r.criminal; });
    const bool isCriminal = anyCriminal || (fled && anyPunishable);
    return isCriminal ? Disposal::red : Disposal::blue;
}

Later laterDisposal(std::span<const CaseRecord> records) {
    const bool isGrave = std::any_of(records.begin(), records.end(), [](const CaseRecord& r) {
        return isArrestKind(r.kind) || r.kind == law::Kind::unlicensed;
    });
    return isGrave ? Later::laterArrest : Later::laterVisit;
}

std::vector<CaseRecord> fledRecords(std::span<const CaseRecord> records) {
    std::vector<CaseRecord> taken;
    std::copy_if(records.begin(), records.end(), std::back_inserter(taken),
                 [](const CaseRecord& r) { return !r.criminal && r.fine > 0; });
    return taken;
}

// ---------------------------------------------------------------- the stop

PullOverVerdict judgePullOver(const PullOverInput& i) {
    PullOverVerdict v;
    if (i.site.junction)
        v.issues.push_back(Issue::junction);
    if (i.site.crossing)
        v.issues.push_back(Issue::crossing);
    if (i.site.noStopping)
        v.issues.push_back(Issue::noStopping);
    if (i.site.rightLane)
        v.issues.push_back(Issue::rightLane);
    const bool isAtKerb = i.site.kerbGap <= KERB_GAP_M;
    if (!isAtKerb && !i.site.rightLane)
        v.issues.push_back(Issue::notAtKerb);
    const bool isComplied = i.end == End::pulledOver;
    v.prompt = isComplied && i.secondsToStop <= PROMPT_S;
    v.signalled = i.signalled;
    v.hazards = i.hazards;
    v.courtesy = int(v.prompt) + int(i.hazards) + int(i.signalled);
    v.safe = v.issues.empty();
    return v;
}

Key pullOverRemark(const PullOverVerdict& v, bool fled) {
    if (fled)
        return Key::stop_remark_fled;
    const auto where =
        std::find_if(v.issues.begin(), v.issues.end(), [](Issue x) { return x != Issue::notAtKerb; });
    if (where != v.issues.end()) {
        if (*where == Issue::junction)
            return Key::stop_remark_junction;
        if (*where == Issue::crossing)
            return Key::stop_remark_crossing;
        if (*where == Issue::noStopping)
            return Key::stop_remark_noStopping;
        return Key::stop_remark_rightLane;
    }
    const bool isOffKerb = std::find(v.issues.begin(), v.issues.end(), Issue::notAtKerb) != v.issues.end();
    if (isOffKerb)
        return Key::stop_remark_notAtKerb;
    if (!v.signalled)
        return Key::stop_remark_noSignal;
    if (v.courtesy >= 3)
        return Key::stop_remark_perfect;
    return Key::stop_remark_good;
}

bool politeAtWindow(const PullOverVerdict& v, bool windowOpened, bool fled) {
    return !fled && v.prompt && v.hazards && windowOpened;
}

std::vector<GuideStep> guideSteps(const GuideFacts& s) {
    return {
        {Key::stop_guide_signal, s.signalling || s.stopped, s.easy},
        {Key::stop_guide_kerb, s.atKerb && s.safePlace, false},
        {Key::stop_guide_stop, s.stopped, false},
        {Key::stop_guide_hazards, s.hazards, s.easy},
    };
}

Phase arrivalPhase(float t) {
    if (t < SHOT_PATROL_S)
        return Phase::patrolShot;
    if (t < SHOT_PATROL_S + SHOT_WALK_S)
        return Phase::walk;
    return Phase::window;
}

std::vector<DialogueStep> dialogueSteps(Disposal disposal, bool hasClip, bool unlicensed) {
    std::vector<DialogueStep> steps{
        {StepId::knock, Key::stop_line_knock, {Choice::openWindow}},
        {StepId::licence, Key::stop_line_licence, {Choice::showLicence}},
        {StepId::offence, unlicensed ? Key::stop_line_offenceUnlicensed : Key::stop_line_offence,
         hasClip ? std::vector{Choice::watch, Choice::seen} : std::vector{Choice::seen}},
    };
    const bool isArgued = disposal == Disposal::blue || disposal == Disposal::red;
    if (isArgued)
        steps.push_back({StepId::confirm, Key::stop_line_confirm, {Choice::agree, Choice::disagree}});
    Key dispose = Key::stop_line_arrest;
    if (disposal == Disposal::blue)
        dispose = Key::stop_line_blue;
    if (disposal == Disposal::red)
        dispose = Key::stop_line_red;
    if (disposal == Disposal::voluntary)
        dispose = Key::stop_line_voluntary;
    steps.push_back({StepId::dispose, dispose, {Choice::next}});
    if (disposal == Disposal::blue)
        steps.push_back({StepId::farewell, Key::stop_line_farewell, {Choice::thanks}});
    return steps;
}

Dialogue afterChoice(const std::vector<DialogueStep>& steps, std::size_t at, Choice choice) {
    const bool hasObjection = std::any_of(steps.begin(), steps.end(),
                                          [](const DialogueStep& s) { return s.id == StepId::objection; });
    const bool isFirstObjection = choice == Choice::disagree && !hasObjection;
    if (!isFirstObjection)
        return {steps, at + 1};
    Dialogue d{steps, at + 1};
    const auto after = d.steps.begin() + std::ptrdiff_t(std::min(at + 1, d.steps.size()));
    d.steps.insert(after, {StepId::objection, Key::stop_line_objection, {Choice::understood}});
    return d;
}

Tone toneOf(bool fled, bool polite) {
    if (fled)
        return Tone::stern;
    return polite ? Tone::kind : Tone::plain;
}

// ---------------------------------------------------------------- the story

std::vector<Panel> storyPanels(StoryKind kind, const StoryFacts& f) {
    const auto panel = [](Art art, Key caption, float ms = PANEL_MS) { return Panel{art, caption, ms}; };
    Key endCaption = Key::story_end_points;
    if (f.sanction.kind == Sanction::Kind::Revocation)
        endCaption = Key::story_end_revocation;
    if (f.sanction.kind == Sanction::Kind::Suspension)
        endCaption = Key::story_end_suspension;
    const bool isNews = f.stage >= 2 || f.hitAndRun || f.grave;
    std::vector<Panel> out;
    const auto add = [&out](std::initializer_list<Panel> panels) { out.insert(out.end(), panels); };
    const auto custody = [&] {
        if (f.grave)
            return add({panel(Art::detention, Key::story_detention)});
        add({panel(Art::release, Key::story_release), panel(Art::court, Key::story_summary)});
    };
    const auto tv = [&] {
        if (isNews)
            add({panel(Art::tvNews, Key::story_tv, LONG_MS)});
    };
    const auto y = [&](Key caption) {
        if (f.posted)
            add({panel(Art::yFeed, caption)});
    };
    const auto end = [&] { add({panel(Art::licence, endCaption, LONG_MS)}); };
    if (kind == StoryKind::redSummons) {
        add({panel(Art::patrolSeat, Key::story_red_seat), panel(Art::redTicket, Key::story_red_ticket),
             panel(Art::court, Key::story_red_court), panel(Art::fine, Key::story_red_fine)});
        y(Key::story_y);
        end();
        return out;
    }
    if (kind == StoryKind::voluntary) {
        add({panel(Art::patrolSeat, Key::story_voluntary_ride), panel(Art::station, Key::story_station),
             panel(Art::interview, Key::story_voluntary_interview),
             panel(Art::transfer, Key::story_voluntary_transfer),
             panel(Art::court, Key::story_voluntary_court)});
        y(Key::story_y);
        end();
        return out;
    }
    if (kind == StoryKind::arrest) {
        add({panel(Art::arrested, Key::story_arrest_moment), panel(Art::patrolSeat, Key::story_arrest_ride),
             panel(Art::station, Key::story_arrest_station), panel(Art::interview, Key::story_interview),
             panel(Art::transfer, Key::story_transfer)});
        custody();
        tv();
        y(Key::story_y);
        end();
        return out;
    }
    if (kind == StoryKind::laterVisit) {
        add({panel(Art::plate, Key::story_later_identified), panel(Art::home, Key::story_later_visit)});
        y(Key::story_later_trend);
        add({panel(Art::court, Key::story_later_procedure)});
        end();
        return out;
    }
    add({panel(Art::plate, Key::story_later_identified), panel(Art::warrant, Key::story_laterArrest_warrant),
         panel(Art::home, Key::story_laterArrest_arrest), panel(Art::interview, Key::story_interview),
         panel(Art::transfer, Key::story_transfer)});
    custody();
    tv();
    y(Key::story_later_trend);
    end();
    return out;
}

const char* artName(Art art) {
    switch (art) {
    case Art::arrested:
        return "arrested";
    case Art::patrolSeat:
        return "patrolSeat";
    case Art::redTicket:
        return "redTicket";
    case Art::court:
        return "court";
    case Art::fine:
        return "fine";
    case Art::station:
        return "station";
    case Art::interview:
        return "interview";
    case Art::transfer:
        return "transfer";
    case Art::detention:
        return "detention";
    case Art::release:
        return "release";
    case Art::tvNews:
        return "tvNews";
    case Art::yFeed:
        return "yFeed";
    case Art::licence:
        return "licence";
    case Art::plate:
        return "plate";
    case Art::home:
        return "home";
    case Art::warrant:
        return "warrant";
    }
    return "arrested";
}
StoryPlayer::StoryPlayer(std::vector<Panel> list) : panels(std::move(list)), done(panels.empty()) {
}

const Panel* StoryPlayer::panel() const {
    if (done || index >= panels.size())
        return nullptr;
    return &panels[index];
}

float StoryPlayer::progress() const {
    const Panel* p = panel();
    if (!p)
        return 1;
    return std::min(1.0f, float(t / p->ms));
}

std::optional<StoryEvent> StoryPlayer::update(double dtSeconds) {
    if (done)
        return std::nullopt;
    t += dtSeconds * 1000;
    const bool isRunning = index < panels.size() && t >= panels[index].ms;
    if (!isRunning)
        return std::nullopt;
    return next();
}

std::optional<StoryEvent> StoryPlayer::next() {
    if (done)
        return std::nullopt;
    ++index;
    t = 0;
    if (index < panels.size())
        return StoryEvent::panel;
    done = true;
    return StoryEvent::done;
}

std::optional<StoryEvent> StoryPlayer::skip() {
    if (done)
        return std::nullopt;
    index = panels.size();
    done = true;
    return StoryEvent::done;
}

Stamp stampOf(const Sanction& s, int points) {
    const std::string pointsText = std::to_string(points);
    if (s.kind == Sanction::Kind::Revocation)
        return {text::story_art_revoked,
                text::fill(text::story_art_revokedSub,
                           {{"points", pointsText}, {"years", std::to_string(s.years)}})};
    if (s.kind == Sanction::Kind::Suspension)
        return {text::fill(text::story_art_suspended, {{"days", std::to_string(s.days)}}),
                text::fill(text::story_art_suspendedSub, {{"points", pointsText}})};
    return {text::fill(text::story_art_points, {{"points", pointsText}}), text::story_art_pointsSub};
}

std::string storyCaption(const Panel& panel, const StoryWords& words, int points) {
    std::string charges;
    const size_t shown = std::min<size_t>(words.charges.size(), 3);
    for (size_t i = 0; i < shown; ++i)
        charges += (i ? "、" : "") + words.charges[i];
    return text::fill(text::of(panel.caption), {{"charges", charges},
                                                {"place", words.place},
                                                {"points", std::to_string(points)},
                                                {"stamp", words.stamp.stamp}});
}

// ---------------------------------------------------------------- the patrol and the helicopter

bool sees(Point patrol, float yaw, Point p, bool ticketing) {
    if (ticketing)
        return false;
    const Point to = p - patrol;
    const float d = length(to);
    if (d < SIGHT_NEAR)
        return true;
    if (d > SIGHT)
        return false;
    const float field = std::cos(FIELD_DEG * std::numbers::pi_v<float> / 180);
    return dot(to, heading(yaw)) / d > field;
}

Air heliStation(Point car, Point forward, float ground, double t) {
    // unit() would keep a still car's zero heading finite but pointing nowhere; the Web picks +z.
    const bool isStill = squared(forward) < STILL_HEADING_SQ;
    const Point f = isStill ? Point{0, 1} : unit(forward);
    const float side = HELI_sway * float(std::sin(t * HELI_swayRate));
    return {car.x + f.x * HELI_ahead + f.z * side, ground + HELI_alt, car.z + f.z * HELI_ahead - f.x * side};
}

float stepHeli(Air& position, Air& velocity, Air desired, float dt) {
    const Air toGo{desired.x - position.x, desired.y - position.y, desired.z - position.z};
    Air want{toGo.x * HELI_approach, toGo.y * HELI_approach, toGo.z * HELI_approach};
    const float wanted = std::sqrt(want.x * want.x + want.y * want.y + want.z * want.z);
    if (wanted > HELI_speed) {
        const float scale = HELI_speed / wanted;
        want = {want.x * scale, want.y * scale, want.z * scale};
    }
    const float ease = std::min(1.0f, dt * HELI_ease);
    velocity = {velocity.x + (want.x - velocity.x) * ease, velocity.y + (want.y - velocity.y) * ease,
                velocity.z + (want.z - velocity.z) * ease};
    position = {position.x + velocity.x * dt, position.y + velocity.y * dt, position.z + velocity.z * dt};
    const Air left{desired.x - position.x, desired.y - position.y, desired.z - position.z};
    return std::sqrt(left.x * left.x + left.y * left.y + left.z * left.z);
}

// ---------------------------------------------------------------- the siren

float sirenHz(double t) {
    const double into = std::fmod(std::max(0.0, t), double(POLICE_SIREN_cycleS));
    const float span = POLICE_SIREN_highHz - POLICE_SIREN_lowHz;
    const bool rising = into < POLICE_SIREN_riseS;
    if (rising)
        return POLICE_SIREN_lowHz + span * float(into / POLICE_SIREN_riseS);
    const double down = (into - POLICE_SIREN_riseS) / (POLICE_SIREN_cycleS - POLICE_SIREN_riseS);
    return POLICE_SIREN_highHz - span * float(down);
}

float ambulanceHz(double t) {
    const double into = std::fmod(std::max(0.0, t), 2 * double(AMBULANCE_SIREN_toneS));
    return into < AMBULANCE_SIREN_toneS ? AMBULANCE_SIREN_highHz : AMBULANCE_SIREN_lowHz;
}
float toneHz(SirenTone tone, double t) {
    switch (tone) {
    case SirenTone::ambulance:
        return ambulanceHz(t);
    case SirenTone::rotor:
        return ROTOR_TONE_HZ;
    case SirenTone::police:
        break;
    }
    return sirenHz(t);
}

float sirenGain(float distance) {
    const bool heard = distance <= SIREN_range;
    if (!heard)
        return 0;
    // spatialMath.ts inverseGain: the PannerNode's inverse model (no farther than its maxDistance, which is
    // four times the range and so never reached here).
    const float gain = SIREN_ref / (SIREN_ref + SIREN_rolloff * (std::max(distance, SIREN_ref) - SIREN_ref));
    return SIREN_LEVEL * gain;
}

float doppler(Point source, Point sourceVelocity, Point listener, Point listenerVelocity) {
    const Point to = listener - source;
    const float d = length(to);
    // Right on top of each other the direction is undefined (and flips every frame).
    if (d < DOPPLER_ON_TOP_M)
        return 1;
    const float towardListener = dot(sourceVelocity, to) / d;
    const float towardSource = -dot(listenerVelocity, to) / d;
    const float c = SPEED_OF_SOUND;
    return std::clamp((c + towardSource) / std::max(c * DOPPLER_FLOOR, c - towardListener), DOPPLER_MIN,
                      DOPPLER_MAX);
}

SirenVoice::SirenVoice(float sampleRate, bool rotor)
    : rate(sampleRate), tone(rotor ? SirenTone::rotor : SirenTone::police) {
    // The Audio EQ Cookbook's low-pass, as WebAudio's BiquadFilterNode computes it. Q is WebAudio's default
    // of 1, which it reads in dB for a low-pass. Why not read Q from the TS: spatialAudio.ts leaves it at the
    // node's default, a WebAudio constant no source file names.
    const float cutoff = rotor ? SIREN_CUTOFF_HZ_rotor : SIREN_CUTOFF_HZ_tone;
    const float w0 = 2 * std::numbers::pi_v<float> * cutoff / sampleRate;
    const float q = std::pow(10.f, 1.f / 20);
    const float alpha = std::sin(w0) / (2 * q);
    const float cosine = std::cos(w0);
    const float a0 = 1 + alpha;
    b0 = (1 - cosine) / 2 / a0;
    b1 = (1 - cosine) / a0;
    b2 = b0;
    a1 = -2 * cosine / a0;
    a2 = (1 - alpha) / a0;
}

void SirenVoice::sound(SirenTone next) {
    if (next == tone)
        return;
    tone = next;
    t = 0;
}

float SirenVoice::next(float dopplerFactor) {
    const float hz = toneHz(tone, t) * dopplerFactor;
    phase += hz / rate;
    phase -= std::floor(phase);
    const float x = phase < .5f ? 1.f : -1.f;
    const float y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    t += 1.0 / rate;
    // A long run keeps its precision: the cycle repeats.
    const double cycle =
        tone == SirenTone::ambulance ? 2 * double(AMBULANCE_SIREN_toneS) : double(POLICE_SIREN_cycleS);
    if (t >= cycle)
        t -= cycle;
    return y;
}

std::string text::fill(std::string_view sentence,
                       std::initializer_list<std::pair<std::string_view, std::string>> values) {
    std::string out;
    out.reserve(sentence.size());
    std::size_t at = 0;
    while (at < sentence.size()) {
        const std::size_t open = sentence.find('{', at);
        const std::size_t close = open == std::string_view::npos ? open : sentence.find('}', open);
        const bool isSlot = close != std::string_view::npos;
        if (!isSlot) {
            out.append(sentence.substr(at));
            break;
        }
        out.append(sentence.substr(at, open - at));
        const std::string_view name = sentence.substr(open + 1, close - open - 1);
        // interpolate's slot is /\{(\w+)\}/: a brace before anything else is text, and the slot may
        // start at the next one ("{{n}}" fills the inner one).
        const bool isWord = !name.empty() && std::all_of(name.begin(), name.end(), [](char c) {
            return std::isalnum(static_cast<unsigned char>(c)) || c == '_';
        });
        if (!isWord) {
            out.push_back('{');
            at = open + 1;
            continue;
        }
        const auto value =
            std::find_if(values.begin(), values.end(), [name](const auto& v) { return v.first == name; });
        // A {name} with no value stays as written, as i18n's interpolate leaves it.
        if (value == values.end())
            out.append(sentence.substr(open, close - open + 1));
        else
            out.append(value->second);
        at = close + 1;
    }
    return out;
}
} // namespace tokyo::pursuit
