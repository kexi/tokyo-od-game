#include "Pursuit.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "Link.hpp"
#include "LogCapture.hpp"
#include "Overlay.hpp"
#include "Toolbar.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <memory>
#include <string>
#include <vector>

// The guarantees of tests/pursuit.test.ts, group by group (the ledger's two cases with the ledger, in
// checkLedger; the translations and Y have no Mac side). Numbers near a threshold are built from the
// generated rules, so a value changed in the TS moves both builds' tests together instead of failing here.
using namespace tokyo;
using namespace tokyo::pursuit;
using namespace tokyo::pursuit::rules;
using text::Key;

namespace {
// tokyo::Event is the log's.
using PursuitEvent = pursuit::Event;
CaseRecord caseOf(const Ticket& ticket) {
    return {ticket.kind, ticket.points, ticket.fine, ticket.criminal};
}
const StopSite safeSite{false, false, false, KERB_GAP_M / 3, false};

bool has(const std::vector<Issue>& issues, Issue issue) {
    return std::find(issues.begin(), issues.end(), issue) != issues.end();
}

// pull-over judgement (trafficStop.ts)
void checkPullOver() {
    const auto perfect = judgePullOver({safeSite, true, true, PROMPT_S - 6, End::pulledOver});
    require(perfect.safe && perfect.issues.empty() && perfect.prompt && perfect.courtesy == 3,
            "a prompt, signalled stop at the kerb with hazards is safe and fully courteous");
    require(pullOverRemark(perfect, false) == Key::stop_remark_perfect, "the officer praises a perfect stop");
    require(politeAtWindow(perfect, true, false) && !politeAtWindow(perfect, false, false),
            "politeness at the window needs the window opened");

    // 第44条's places are named before anything else.
    StopSite junction = safeSite;
    junction.junction = true;
    const auto atJunction = judgePullOver({junction, true, true, PROMPT_S / 3, End::pulledOver});
    require(!atJunction.safe && pullOverRemark(atJunction, false) == Key::stop_remark_junction,
            "a stop in a junction is unsafe and named so");
    StopSite crossing = safeSite;
    crossing.crossing = true;
    crossing.kerbGap = KERB_GAP_M + 1.8f;
    const auto atCrossing = judgePullOver({crossing, true, true, PROMPT_S / 3, End::pulledOver});
    require(atCrossing.issues == std::vector{Issue::crossing, Issue::notAtKerb},
            "a crossing away from the kerb lists both, crossing first");
    require(pullOverRemark(atCrossing, false) == Key::stop_remark_crossing,
            "the crossing is named before the kerb");
    StopSite posted = safeSite;
    posted.noStopping = true;
    require(pullOverRemark(judgePullOver({posted, true, true, PROMPT_S / 3, End::pulledOver}), false) ==
                Key::stop_remark_noStopping,
            "a 駐停車禁止 section is named");
    StopSite right = safeSite;
    right.kerbGap = KERB_GAP_M + 2.8f;
    right.rightLane = true;
    require(judgePullOver({right, true, true, PROMPT_S / 3, End::pulledOver}).issues ==
                std::vector{Issue::rightLane},
            "a right lane is the issue, not the kerb it cannot reach");

    StopSite wide = safeSite;
    wide.kerbGap = KERB_GAP_M + 1.3f;
    require(pullOverRemark(judgePullOver({wide, true, false, PROMPT_S / 2, End::pulledOver}), false) ==
                Key::stop_remark_notAtKerb,
            "the kerb is asked for kindly");
    require(pullOverRemark(judgePullOver({safeSite, false, true, PROMPT_S / 2, End::pulledOver}), false) ==
                Key::stop_remark_noSignal,
            "the signal is asked for kindly");

    const auto fled = judgePullOver({safeSite, true, true, PROMPT_S + 25, End::gaveUp});
    require(!fled.prompt, "never prompt after fleeing");
    require(pullOverRemark(fled, true) == Key::stop_remark_fled, "the officer says the driver fled");
    require(!politeAtWindow(fled, true, true), "never polite after fleeing");

    const auto easy = guideSteps({true, false, false, true, false, false});
    std::vector<Key> automatic;
    for (const auto& step : easy)
        if (step.automatic)
            automatic.push_back(step.key);
    require(automatic == std::vector{Key::stop_guide_signal, Key::stop_guide_hazards},
            "簡単操作 does the signal and the hazards, and the guide says so");
    const auto real = guideSteps({false, true, true, true, true, true});
    require(std::all_of(real.begin(), real.end(), [](const GuideStep& s) { return s.done && !s.automatic; }),
            "the keys' guide marks every done step and does none itself");
}

// Feeds the escalation `seconds` of the same frame, 10 a second, as the vitest's run().
std::vector<PursuitEvent> run(Escalation& escalation, double seconds, Input frame) {
    frame.dt = 0.1;
    std::vector<PursuitEvent> events;
    const long steps = std::lround(seconds * 10);
    for (long i = 0; i < steps; ++i)
        for (const auto& event : escalation.update(frame))
            events.push_back(event);
    return events;
}
Input going() {
    Input input;
    input.speedKmh = FLEE_KMH + 15;
    input.throttle = 0.6f;
    input.nearestUnit = STOP_GAP_M + 18;
    return input;
}
bool ends(const std::vector<PursuitEvent>& events, End end) {
    return std::find(events.begin(), events.end(), PursuitEvent{PursuitEvent::Type::end, 0, end}) !=
           events.end();
}

// escalation timing (pursuitEscalation.ts)
void checkEscalation() {
    require(!isFleeing(GRACE_S - 1, FLEE_KMH + 35, STOP_GAP_M + 8), "not fleeing within the grace");
    require(isFleeing(GRACE_S, FLEE_KMH + 15, STOP_GAP_M + 8), "going on after the grace is fleeing");
    require(!isFleeing(GRACE_S, FLEE_KMH - 10, STOP_GAP_M + 8), "slowing down is pulling over");
    require(isFleeing(GRACE_S * STILL_MOVING_GRACES, STILL_MOVING_KMH + 5, STOP_GAP_M + 8),
            "still moving at twice the grace is fleeing");
    require(isFleeing(3, FLEE_KMH - 5, PULL_AWAY_M + 10), "pulling away is fleeing at once");

    Escalation chase;
    std::vector<std::string> order;
    for (const auto& event : run(chase, STAGE_AT_3 + 5, going())) {
        if (event.type == PursuitEvent::Type::fleeing)
            order.emplace_back("fleeing");
        if (event.type == PursuitEvent::Type::stage)
            order.push_back("stage" + std::to_string(event.stage));
        if (event.type == PursuitEvent::Type::end)
            order.emplace_back("end");
    }
    require(order == std::vector<std::string>{"fleeing", "stage2", "stage3"},
            "緊急配備 at STAGE_AT[2], the helicopter and 検問 at STAGE_AT[3]");
    require(stageAt(STAGE_AT_2 - 0.1) == 1 && stageAt(STAGE_AT_2) == 2 && stageAt(STAGE_AT_3) == 3,
            "the stage boundaries");

    Escalation slowing;
    Input slow = going();
    slow.speedKmh = FLEE_KMH - 13;
    slow.nearestUnit = STOP_GAP_M + 8;
    require(run(slowing, GRACE_S - 2, slow).empty() && slowing.stage == 1,
            "a driver pulling over never escalates");

    Escalation pulled;
    Input moving = going();
    moving.speedKmh = FLEE_KMH - 5;
    run(pulled, 4, moving);
    Input standing = going();
    standing.speedKmh = 0;
    standing.nearestUnit = STOP_GAP_M / 2;
    standing.throttle = 0;
    require(ends(run(pulled, STOP_HOLD_S + 0.5, standing), End::pulledOver) && !pulled.fleeing,
            "standing near the unit long enough before fleeing is pulled over");

    const StopFacts base{true, false, none, false, 2};
    StopFacts pushed = base;
    pushed.pushed = true;
    StopFacts crashed = base;
    crashed.sinceCrash = CRASH_RECENT_S / 3;
    StopFacts atCheckpoint = base;
    atCheckpoint.atCheckpoint = true;
    StopFacts complied = pushed;
    complied.fleeing = false;
    require(stopKind(base) == End::gaveUp && stopKind(pushed) == End::boxedIn &&
                stopKind(crashed) == End::crashed && stopKind(atCheckpoint) == End::checkpoint &&
                stopKind(complied) == End::pulledOver,
            "giving up, boxed in, a crash, the 検問 and pulling over told apart");
    require(isCaught(End::boxedIn) && isCaught(End::crashed) && isCaught(End::checkpoint) &&
                !isCaught(End::gaveUp),
            "caught only when boxed in, crashed or at the 検問");

    Escalation boxed;
    run(boxed, GRACE_S + 3, going());
    Input against = going();
    against.speedKmh = 0;
    against.nearestUnit = BOXED_RANGE_M / 2;
    against.unitsClose = 2;
    against.throttle = 1;
    require(ends(run(boxed, STOP_HOLD_S + 0.5, against), End::boxedIn),
            "the accelerator pressed against the units is boxed in");

    Escalation one;
    Input far = going();
    far.nearestUnit = LOST_M + 50;
    require(ends(run(one, 0.1, far), End::escaped), "one car loses the driver at once");
    Escalation covered;
    run(covered, STAGE_AT_2 + 1, going());
    require(covered.stage == 2, "stage 2 after STAGE_AT[2]");
    far.nearestUnit = LOST_M + 150;
    require(!ends(run(covered, ESCAPE_HOLD_S_2 - 1, far), End::escaped),
            "the area is held for ESCAPE_HOLD_S[2]");
    require(ends(run(covered, 2, far), End::escaped), "and then the driver is away");
    Escalation recount;
    run(recount, STAGE_AT_2 + 0.1, going());
    run(recount, 2, far);
    run(recount, 0.3, going());
    require(!ends(run(recount, ESCAPE_HOLD_S_2 - 1, far), End::escaped),
            "a unit back within LOST_M starts the hold afresh");
    require(ends(run(recount, 2, far), End::escaped), "and the full hold out of sight after it ends it");

    Escalation watched;
    run(watched, STAGE_AT_3 + 1, going());
    require(watched.stage == 3, "stage 3 after STAGE_AT[3]");
    Input seen = going();
    seen.nearestUnit = LOST_M * 2;
    seen.heliSees = true;
    require(run(watched, 120, seen).empty(), "the helicopter keeps the car however far the units are");

    Escalation held;
    held.holdStop(5);
    require(run(held, STOP_HOLD_S + 1, standing).empty(), "a held stop is not judged");
    require(ends(run(held, 5, standing), End::pulledOver), "and is judged once the hold is over");

    require(calloutKey(0, false, 1) == Key::police_callStop &&
                calloutKey(1, false, 1) == Key::police_callStopShort &&
                calloutKey(2, true, 1) == Key::police_callStopFirm &&
                calloutKey(3, true, 2) == Key::police_callTraffic &&
                calloutKey(4, true, 3) == Key::police_callStopDanger,
            "politely, then firmly, then to the other traffic");
}

// outcome by offence (pursuitLaw.ts)
void checkLaw() {
    const CaseRecord signal = caseOf(charge(law::Kind::signal));
    const CaseRecord belt = caseOf(charge(law::Kind::seatBelt));
    const CaseRecord fast = caseOf(speedTicket(law::nonPenaltyFrom + 5, false));
    require(signal.fine > 0 && !signal.criminal && belt.fine == 0 && !belt.criminal && fast.criminal,
            "the fixtures: a 反則行為, a points-only record and a 非反則 one");
    const auto disposal = [](std::initializer_list<CaseRecord> records, bool fled, bool caught) {
        return decideDisposal(std::vector<CaseRecord>(records), fled, caught);
    };
    require(disposal({signal, belt}, false, false) == Disposal::blue,
            "a blue ticket for 反則行為 stopped for");
    require(disposal({fast}, false, false) == Disposal::red, "a red one outside the 反則 system");
    require(disposal({signal}, true, false) == Disposal::red, "a red one after fleeing");
    require(disposal({belt}, true, true) == Disposal::blue,
            "points-only records are never criminal, fled or not");
    require(disposal({caseOf(charge(law::Kind::unlicensed))}, false, false) == Disposal::voluntary,
            "a suspended driver goes to the station");
    for (const auto kind : {law::Kind::hitAndRun, law::Kind::obstruction, law::Kind::ignoredStop,
                            law::Kind::dangerousInjury, law::Kind::propertyDamage})
        require(disposal({caseOf(charge(kind))}, false, false) == Disposal::arrest,
                "the grave charges are an arrest");
    require(disposal({signal}, true, true) == Disposal::arrest, "a caught fleer is arrested");

    const std::vector<CaseRecord> plain{signal, fast};
    require(laterDisposal(plain) == Later::laterVisit, "after a getaway, a request to appear for the rest");
    const std::vector<CaseRecord> unlicensed{caseOf(charge(law::Kind::unlicensed))};
    const std::vector<CaseRecord> obstruction{caseOf(charge(law::Kind::obstruction))};
    require(laterDisposal(unlicensed) == Later::laterArrest &&
                laterDisposal(obstruction) == Later::laterArrest,
            "a warrant for the grave cases");
    const std::vector<CaseRecord> mixed{signal, belt, fast};
    const auto taken = fledRecords(mixed);
    require(taken.size() == 1 && taken[0].kind == law::Kind::signal,
            "the flight takes the 反則金 off 反則行為 only");

    const float slowRoad = DANGEROUS_SPEED_SPLIT_KMH - 20;
    const float fastRoad = DANGEROUS_SPEED_SPLIT_KMH + 20;
    require(dangerousSpeedOver(slowRoad) == DANGEROUS_OVER_LOW_KMH &&
                dangerousSpeedOver(DANGEROUS_SPEED_SPLIT_KMH) == DANGEROUS_OVER_LOW_KMH &&
                dangerousSpeedOver(fastRoad) == DANGEROUS_OVER_HIGH_KMH,
            "第4号's margin by the road's limit");
    const float numeric = slowRoad + DANGEROUS_OVER_LOW_KMH;
    require(chaseInjuryCharge({true, numeric, slowRoad, std::nullopt}) == InjuryCharge{true, 4},
            "the numeric high speed is 第4号");
    require(chaseInjuryCharge({true, numeric - 1, slowRoad, std::nullopt}) == InjuryCharge{},
            "just under it is 過失運転致傷");
    require(
        !chaseInjuryCharge({true, fastRoad + DANGEROUS_OVER_HIGH_KMH - 1, fastRoad, std::nullopt}).dangerous,
        "the faster road's margin is the higher one");
    const float redKmh = SERIOUS_DANGER_KMH + 5;
    const float recent = RED_LINK_MS / 2;
    require(chaseInjuryCharge({true, redKmh, slowRoad, recent}) == InjuryCharge{true, 10},
            "a red run 殊更に while fleeing is 第10号");
    require(!chaseInjuryCharge({false, redKmh, slowRoad, recent}).dangerous, "not fleeing: not 殊更に");
    require(!chaseInjuryCharge({true, SERIOUS_DANGER_KMH - 5, slowRoad, recent}).dangerous,
            "too slow for 第10号");
    require(!chaseInjuryCharge({true, redKmh, slowRoad, RED_LINK_MS * 1.5f}).dangerous,
            "a red long before the crash is not the one that led to it");

    const UnitImpact at{true, RAM_straightKmh + 15, 0, RAM_straightDeg / 3, (1 + RAM_straightThrottle) / 2,
                        0};
    require(isDeliberateRam(at), "straight at a unit, accelerator down, closing fast is on purpose");
    UnitImpact off = at;
    off.engaged = false;
    UnitImpact lifted = at;
    lifted.throttle = RAM_straightThrottle / 5;
    UnitImpact glancing = at;
    glancing.angleDeg = RAM_againDeg + 15;
    UnitImpact rammedBy = at;
    rammedBy.unitKmh = at.playerKmh + 5;
    require(!isDeliberateRam(off) && !isDeliberateRam(lifted) && !isDeliberateRam(glancing) &&
                !isDeliberateRam(rammedBy),
            "not with no officers on duty, the foot off, at an angle, or the unit running into the player");
    const UnitImpact again{true, RAM_againKmh + 2, 0, RAM_againDeg - 5, RAM_againThrottle + 0.1f, 1};
    require(isDeliberateRam(again), "hitting again counts on looser terms");
    require(isDrivingAtOfficer(
                {true, AT_OFFICER_kmh + 15, (1 + AT_OFFICER_headingDot) / 2, AT_OFFICER_reachM - 1}),
            "fast and straight at an officer within reach");
    require(
        !isDrivingAtOfficer({true, AT_OFFICER_kmh + 15, AT_OFFICER_headingDot - 0.3f, AT_OFFICER_reachM - 1}),
        "not when swerving");
    require(!isDrivingAtOfficer({true, AT_OFFICER_kmh - 10, 1, AT_OFFICER_reachM / 3}), "not when slow");

    const float reckless = slowRoad + RECKLESS_OVER_KMH + 15;
    ChaseConduct speeding;
    const long almost = std::lround(RECKLESS_SECONDS * 10) - 1;
    for (long i = 0; i < almost; ++i)
        speeding.observe(0.1, {true, reckless, slowRoad, 2});
    require(!speeding.take(), "not yet short of RECKLESS_SECONDS");
    speeding.observe(0.2, {true, reckless, slowRoad, 2});
    require(speeding.take() && !speeding.take(), "安全運転義務違反 once for sustained reckless driving");
    ChaseConduct alone;
    for (int i = 0; i < 200; ++i)
        alone.observe(0.1, {true, reckless, slowRoad, 0});
    require(!alone.take(), "speed with nobody near is not endangering");
    const long needed = std::lround(RECKLESS_KINDS);
    for (long i = 0; i < needed; ++i) {
        alone.onViolation(DANGEROUS_KINDS[i], true);
        alone.onViolation(DANGEROUS_KINDS[i], true);
    }
    require(alone.take(), "RECKLESS_KINDS different dangerous kinds while fleeing are reckless");
    ChaseConduct calm;
    for (long i = 0; i < needed; ++i)
        calm.onViolation(DANGEROUS_KINDS[i], false);
    require(!calm.take(), "violations before fleeing do not count");
}

StoryFacts facts() {
    return {};
}
std::vector<Art> arts(const std::vector<Panel>& panels) {
    std::vector<Art> out;
    out.reserve(panels.size());
    for (const auto& p : panels)
        out.push_back(p.art);
    return out;
}
bool captions(const std::vector<Panel>& panels, Key key) {
    return std::any_of(panels.begin(), panels.end(), [key](const Panel& p) { return p.caption == key; });
}

// story panels (arrestStory.ts) and the 行政処分 (sanctions.ts)
void checkStory() {
    using enum Art;
    require(arts(storyPanels(StoryKind::redSummons, facts())) ==
                std::vector{patrolSeat, redTicket, court, fine, licence},
            "a red ticket: the patrol car, the ticket, the court, the fine and the points");
    StoryFacts grave = facts();
    grave.grave = true;
    grave.stage = 3;
    grave.posted = true;
    require(arts(storyPanels(StoryKind::arrest, grave)) == std::vector{arrested, patrolSeat, station,
                                                                       interview, transfer, detention, tvNews,
                                                                       yFeed, licence},
            "a grave arrest stays in custody and makes the news");
    StoryFacts light = facts();
    light.stage = 1;
    const auto lighter = arts(storyPanels(StoryKind::arrest, light));
    const auto hasArt = [&lighter](Art a) {
        return std::find(lighter.begin(), lighter.end(), a) != lighter.end();
    };
    require(hasArt(release) && !hasArt(detention) && !hasArt(tvNews), "a lighter one is released, no news");
    StoryFacts posted = facts();
    posted.posted = true;
    require(captions(storyPanels(StoryKind::laterVisit, posted), Key::story_later_trend) &&
                !captions(storyPanels(StoryKind::laterVisit, facts()), Key::story_later_trend),
            "the trend only when it was posted");
    const auto later = arts(storyPanels(StoryKind::laterArrest, grave));
    require(later.size() > 3 &&
                std::vector(later.begin(), later.begin() + 3) == std::vector{plate, warrant, home},
            "a getaway's arrest starts with the identification and the warrant");
    StoryFacts revoked = facts();
    revoked.sanction = {Sanction::Kind::Revocation, 0, 0, 1};
    for (const auto kind : {StoryKind::redSummons, StoryKind::voluntary, StoryKind::arrest,
                            StoryKind::laterVisit, StoryKind::laterArrest})
        require(storyPanels(kind, revoked).back().caption == Key::story_end_revocation,
                "every story ends on what the points come to");

    StoryPlayer player(storyPanels(StoryKind::redSummons, facts()));
    require(!player.update(0) && !player.update(PANEL_MS / 1000 - 0.01) && player.index == 0,
            "a panel holds until its time");
    require(player.update(0.02) == StoryEvent::panel && player.index == 1, "then the next panel");
    require(player.next() == StoryEvent::panel && player.index == 2, "次へ goes on at once");
    StoryPlayer skipped(storyPanels(StoryKind::arrest, facts()));
    require(skipped.skip() == StoryEvent::done && skipped.done, "スキップ ends the story");
    require(!skipped.skip() && !skipped.next() && !skipped.update(100), "and reports done once");
    StoryPlayer running(storyPanels(StoryKind::redSummons, facts()));
    int done = 0;
    for (int i = 0; i < 100; ++i)
        done += running.update(1) == StoryEvent::done ? 1 : 0;
    require(done == 1, "running out reports done once");

    // decideSanction (Licence.cpp, read by SanctionRules.cmake) against PursuitRules.cmake's reading of the
    // same sanctions.ts: the first tier's steps, a revocation and the shortening, from the read table.
    const auto& first = SUSPENSION_STEPS[0];
    require(decideSanction(first[0].from - 1, 0).kind == Sanction::Kind::None, "under the first step: none");
    const auto suspended = decideSanction(first[0].from, 0);
    require(suspended.kind == Sanction::Kind::Suspension && suspended.days == first[0].days &&
                suspended.shortened > 0,
            "the first step suspends, with its 講習 shortening");
    require(decideSanction(SUSPENSION_REVOKE[0], 0).kind == Sanction::Kind::Revocation &&
                decideSanction(SUSPENSION_REVOKE[0], 0).years == REVOCATION_YEARS[0],
            "the revocation threshold");
    require(decideSanction(SUSPENSION_REVOKE[3], 9).kind == Sanction::Kind::Revocation &&
                decideSanction(SUSPENSION_REVOKE[3], 9).years == REVOCATION_YEARS[2],
            "a longer 前歴 takes the last tier and the longest 欠格期間");
    const auto stamp = stampOf(suspended, first[0].from);
    require(stamp.stamp.find('{') == std::string::npos &&
                stamp.sub.find(std::to_string(first[0].from)) != std::string::npos,
            "the stamp fills its days and points");
}

// the roadside conversation (trafficStop.ts)
void checkDialogue() {
    const auto ids = [](const std::vector<DialogueStep>& steps) {
        std::vector<StepId> out;
        out.reserve(steps.size());
        for (const auto& s : steps)
            out.push_back(s.id);
        return out;
    };
    using enum StepId;
    require(ids(dialogueSteps(Disposal::blue, true, false)) ==
                std::vector{knock, licence, offence, confirm, dispose, StepId::farewell},
            "a blue ticket is confirmed and sent off");
    const auto arrest = dialogueSteps(Disposal::arrest, false, false);
    require(ids(arrest) == std::vector{knock, licence, offence, dispose} &&
                arrest[2].choices == std::vector{Choice::seen},
            "an arrest has nothing to argue");
    require(dialogueSteps(Disposal::voluntary, false, true)[2].line == Key::stop_line_offenceUnlicensed,
            "the licence check shows the suspension");
    require(dialogueSteps(Disposal::red, true, false)[2].choices == std::vector{Choice::watch, Choice::seen},
            "the moment's replay is offered when there is one");
    const auto steps = dialogueSteps(Disposal::blue, false, false);
    const auto confirmAt = std::size_t(
        std::find_if(steps.begin(), steps.end(), [](const DialogueStep& s) { return s.id == confirm; }) -
        steps.begin());
    const auto first = afterChoice(steps, confirmAt, Choice::disagree);
    require(first.steps[first.at].id == objection, "an objection is heard");
    const auto again = afterChoice(first.steps, first.at, Choice::understood);
    require(again.steps[again.at].id == dispose, "then the conversation goes on");
    const auto twice = afterChoice(again.steps, confirmAt, Choice::disagree);
    require(std::count_if(twice.steps.begin(), twice.steps.end(),
                          [](const DialogueStep& s) { return s.id == objection; }) == 1,
            "once only");
    require(arrivalPhase(0) == Phase::patrolShot && arrivalPhase(SHOT_PATROL_S + 0.5f) == Phase::walk &&
                arrivalPhase(60) == Phase::window,
            "the patrol car first, then the officer walking up");
    require(toneOf(true, true) == Tone::stern && toneOf(false, true) == Tone::kind &&
                toneOf(false, false) == Tone::plain,
            "the officer's tone");

    const EnforcementState idle;
    require(!isEnforcing(idle), "nothing blocks when the police are not busy");
    for (bool EnforcementState::* field :
         {&EnforcementState::unitEngaged, &EnforcementState::pursuitBusy, &EnforcementState::ticketOpen,
          &EnforcementState::arrestShown, &EnforcementState::hitAndRunChase}) {
        EnforcementState busy;
        busy.*field = true;
        require(isEnforcing(busy), "every phase blocks 移動, 復帰 and the rest");
    }
}

// The patrol's sight and the helicopter (no vitest on the Web: added with the port).
void checkSightAndHeli() {
    const Point patrol{0, 0};
    require(sees(patrol, 0, {0, SIGHT - 1}, false), "ahead within SIGHT is seen");
    require(!sees(patrol, 0, {0, SIGHT + 1}, false), "beyond SIGHT is not");
    require(sees(patrol, 0, {0, -(SIGHT_NEAR - 1)}, false), "anything close is seen, behind too");
    require(!sees(patrol, 0, {0, -(SIGHT - 5)}, false), "far behind is not");
    require(!sees(patrol, 0, {0, 5}, true), "an officer writing a ticket sees nothing");

    for (const float kmh : {0.0f, 50.0f}) {
        Point car{0, 0};
        const Point forward{0, 1};
        const Air start = heliStation(car, forward, 0, 0);
        Air position{start.x, start.y, start.z + HELI_from};
        Air velocity;
        const float dt = 1.0f / 60;
        float left = 1e9f;
        int frames = 0;
        while (frames < 30 * 60 && left >= HELI_arrive) {
            car = car + forward * (kmh / 3.6f * dt);
            left = stepHeli(position, velocity, heliStation(car, forward, 0, frames * dt), dt);
            ++frames;
        }
        require(left < HELI_arrive, "the helicopter reaches its station within 30 s");
    }
    const Air still = heliStation({10, 20}, {0, 0}, 5, 0);
    require(still.x == 10 && still.z == 20 + HELI_ahead && still.y == 5 + HELI_alt,
            "a car with no heading has the helicopter ahead along +z");
}

void checkTexts() {
    require(text::fill(text::radio_dispatch, {{"place", "銀座四丁目"}}).find("{place}") == std::string::npos,
            "fill puts the place into the dispatch");
    const std::string revoked = text::fill(text::story_art_revokedSub, {{"points", "15"}, {"years", "7"}});
    require(revoked.find('{') == std::string::npos && revoked.find("15") != std::string::npos &&
                revoked.find('7') != std::string::npos,
            "fill fills every slot");
    require(text::fill("{a}{b}", {{"a", "{b}"}}) == "{b}{b}", "a filled value is not filled again");
    require(text::fill("{{n}}", {{"n", "3"}}) == "{3}", "a brace before a slot is text");
    require(text::of(Key::police_callStop) == std::string_view(text::police_callStop),
            "a key names its sentence");
    require(!text::of(Key::radio_title).starts_with("\xf0"), "the radio's title lost its emoji");
}
// The ledger (traffic.ts TrafficLaw, and pursuit.test.ts's two cases that touch it): a record counts once
// caught, once only; a notice waits; the flight turns a 反則金 criminal; 危険運転致傷 takes in the accident.
void checkLedger(const Catalog& catalog) {
    using Status = Ticket::Status;
    using Detector = Ticket::Detector;
    const auto city = straightRoad();
    Game game(catalog, city);
    game.prefs.rules = true;
    const Ticket signal = charge(law::Kind::signal);
    const Ticket belt = charge(law::Kind::seatBelt);
    require(signal.fine > 0 && !signal.criminal && belt.fine == 0 && belt.points > 0,
            "the fixtures: a 反則行為 and a points-only record");

    const LogCapture log;
    const int red = game.commit(signal, 0);
    const Ticket* record = game.ticket(red);
    const auto booked = log.rows("violation");
    require(booked.size() == 1 && booked.back().value("ticketId", 0) == red &&
                booked.back().value("ticketStatus", "") == "uncaught" && log.rows("violation_cited").empty(),
            "commit logs one violation naming its record, uncaught, and no citation");
    require(red == 1 && record && record->status == Status::Uncaught && record->by == Detector::None &&
                game.record.points == 0 && game.record.fines == 0 && game.uncaught() == 1,
            "commit alone records the violation, uncaught, and counts neither points nor a 反則金");
    require(statusText(*record) == text::review_uncaught, "the record screen says nobody saw it");
    game.cite(red, Detector::Patrol);
    record = game.ticket(red);
    require(record->status == Status::Caught && record->by == Detector::Patrol &&
                game.record.points == signal.points && game.record.fines == signal.fine &&
                game.uncaught() == 0,
            "cite counts the points and the 反則金");
    const auto cited = log.rows("violation_cited");
    require(cited.size() == 1 && cited.back().value("ticketId", 0) == red &&
                cited.back().value("by", "") == "patrol" && cited.back().value("via", "") == "spot" &&
                cited.back().value("points", -1) == signal.points &&
                cited.back().value("totalPoints", -1) == signal.points &&
                cited.back().value("law", "") == lawSpec(law::Kind::signal).id,
            "cite logs one violation_cited with who caught it, its points and the total");
    game.cite(red, Detector::Accident);
    require(game.record.points == signal.points && game.record.fines == signal.fine &&
                game.ticket(red)->by == Detector::Patrol,
            "a second cite counts nothing and keeps who caught it");
    require(log.rows("violation_cited").size() == 1, "a second cite logs nothing");

    const int seat = game.commit(belt, 0);
    game.noticeTicket(seat, Detector::Patrol);
    require(game.ticket(seat)->status == Status::Notice && game.record.points == signal.points &&
                game.pendingPoints() == belt.points && game.uncaught() == 0,
            "a notice waits for the post: no points yet, pending instead");
    require(statusText(*game.ticket(seat)) == text::review_notice, "the record screen says the notice comes");
    const auto noticed = log.rows("violation_noticed");
    require(noticed.size() == 1 && noticed.back().value("ticketId", 0) == seat &&
                noticed.back().value("by", "") == "patrol" && log.rows("violation_cited").size() == 1,
            "a notice logs one violation_noticed and no citation");
    game.noticeTicket(red, Detector::Accident);
    require(game.ticket(red)->status == Status::Caught, "only an uncaught record moves to a notice");
    require(log.rows("violation_noticed").size() == 1, "a notice to a caught record logs nothing");

    require(game.toCriminal(red, text::procedure_fled), "the flight takes the 反則金 off a 反則行為");
    record = game.ticket(red);
    require(record->fine == 0 && record->criminal && record->procedure == text::procedure_fled &&
                game.record.fines == 0 && game.record.points == signal.points,
            "the 反則金 counted comes back off the total; the points stay");
    require(!game.toCriminal(red, text::procedure_fled), "an already criminal record has nothing to lose");
    require(!game.toCriminal(seat, text::procedure_fled) && !game.ticket(seat)->criminal,
            "a points-only record (座席ベルト) is left as it is");

    game.prefs.rules = false;
    require(game.commit(charge(law::Kind::phone), 0) == 0 && game.ticket(0) == nullptr,
            "with the rules off nothing is recorded, and 0 names no record");
    game.prefs.rules = true;

    Game crash(catalog, city);
    crash.prefs.rules = true;
    const Ticket careless = charge(law::Kind::safeDriving);
    const Ticket injury = charge(law::Kind::injury);
    const Ticket danger = charge(law::Kind::dangerousInjury);
    const int a = crash.commit(careless, 0);
    crash.cite(a, Detector::Accident);
    const int b = crash.commit(injury, 0);
    crash.cite(b, Detector::Accident);
    const int c = crash.commit(danger, 0);
    require(crash.record.points == careless.points + injury.points, "the accident's records are counted");
    require(statusText(*crash.ticket(a)) ==
                text::fill(text::review_caught, {{"by", text::review_by_accident}}),
            "the record screen names the accident's police");
    const std::array ids{a, b};
    crash.absorb(ids, 0);
    crash.absorb(ids, c + 1);
    require(crash.record.points == careless.points + injury.points && crash.ticket(a)->absorbedBy == 0 &&
                crash.ticket(a)->points == careless.points,
            "absorbing into no record (commit's 0, or an unknown id) takes nothing off");
    crash.absorb(ids, c);
    crash.cite(c, Detector::Patrol);
    require(crash.record.points == danger.points && crash.record.fines == 0,
            "危険運転致傷 is scored instead of the accident's records");
    require(crash.ticket(a)->absorbedBy == c && crash.ticket(b)->absorbedBy == c &&
                crash.ticket(a)->points == 0 && crash.ticket(a)->criminal,
            "the absorbed records point at it, with no points and no 反則金 (the Web's fine: null)");
    crash.absorb(ids, c);
    require(crash.record.points == danger.points, "absorbing again takes nothing more off");
}
// A crossroads with a signal at (0, 0): the north-south avenue the cars below drive on.
City signalledCrossroads() {
    const auto avenue = [](Point a, Point b) {
        Road road;
        road.a = a;
        road.b = b;
        road.width = 12;
        road.limit = 50;
        return road;
    };
    City city;
    city.graph.build({avenue({0, -300}, {0, 0}), avenue({0, 0}, {0, 300}), avenue({-200, 0}, {0, 0}),
                      avenue({0, 0}, {200, 0})});
    const std::vector<SignalSite> sites{{{0, 0}, 0}};
    city.graph.controls(sites, {}, {}, {});
    city.indexRoadSurfaces();
    return city;
}
Traffic::Driver officialCar(Point p, const char* model, int id) {
    Traffic::Driver car;
    car.pose.model = model;
    car.pose.p = p;
    car.official = true;
    car.id = id;
    return car;
}
// The units' cars in the traffic's pool (Traffic.cpp): kept by a new survey and by the 車・歩行者 switch,
// never pruned for distance, through a red at a crawl with the beacon on, and a 白バイ's body a bike's.
void checkUnitCars(const Catalog& catalog) {
    // The bundled roads round Tokyo Station, where a reset spawns the town (the straight test road's
    // single line takes none).
    const City road(catalog, {}, {}, 780, 0);
    Game game(catalog, road);
    auto& traffic = game.traffic;
    const Pose& player = game.driver.car;
    const Point ahead = player.p + heading(player.yaw) * 60;
    traffic.cars.push_back(officialCar(ahead, "police_patrol", 900));
    traffic.cars.back().guide.install(road, road.graph.follow(ahead, heading(player.yaw), 200));
    require(!traffic.cars.back().guide.route.empty(), "the fixture: the unit has a route");
    const Traffic::Player user{player, 0};
    traffic.reset(road, user, {}, trafficDensity(defaultGraphics()));
    const auto* kept = traffic.find(900);
    require(kept && kept->official && kept->guide.route.empty(),
            "a new survey's reset keeps a unit's car and empties its route (the road numbers change)");
    require(traffic.cars.size() > 1, "the fixture: the reset spawned town cars beside the unit");
    require(std::ranges::none_of(traffic.cars,
                                 [](const Traffic::Driver& car) { return car.id <= 900 && car.id != 900; }),
            "the town's cars spawned after the reset are numbered after the unit's");
    traffic.clearAmbient();
    require(traffic.cars.size() == 1 && traffic.cars[0].id == 900 && traffic.people.empty(),
            "the 車・歩行者 switch turned off takes the town's cars and people, not the unit");
    traffic.cars.push_back(officialCar(player.p + Point{2000, 0}, "police_unmarked", 901));
    traffic.replenish = 0;
    traffic.tick(road, user, 0, 1.f / 30, nullptr, 0, false);
    require(traffic.find(901) && traffic.find(900),
            "a unit far past the 455 m the town's cars are pruned at stays (Police sends it off duty)");
    const auto sequence = traffic.sequence;
    traffic.replenish = 0;
    traffic.tick(road, user, 0, 1.f / 30, nullptr, 0, false);
    require(traffic.sequence == sequence && traffic.people.empty() && traffic.cars.size() == 2,
            "without the town's traffic nothing is topped up and the draws do not move");

    Traffic::Driver bike = officialCar({}, "police_shirobai", 1);
    Traffic::Driver car = officialCar({}, "police_patrol", 2);
    require(bike.dimensions().halfWidth < car.dimensions().halfWidth &&
                bike.dimensions().halfLength < car.dimensions().halfLength &&
                bike.dimensions().halfWidth == BIKE_BODY_halfWidth,
            "a 白バイ's body is policePatrol.ts's bike body, smaller than a car's");
    require(bike.mass() < car.mass() && car.mass() == patrol_SPEC.curbKg + 2 * OFFICER_KG,
            "a patrol car weighs its kerb weight and two officers, a 白バイ less");

    // The beacons as Drive.metal reads them: lights.w gains 4 (left half lit) in the even
    // BEACON_FLASH_MS slots and 8 (right half) in the odd, nothing without the beacons.
    Traffic lamps;
    lamps.cars.push_back(officialCar({}, "police_patrol", 1));
    lamps.cars.push_back(officialCar({}, "police_patrol", 2));
    lamps.cars[1].beacons = true;
    const auto beaconW = [&](float clock) {
        Frame frame;
        frame.clock = clock;
        lamps.render(frame);
        return std::array{frame.traffic[0].lights.w, frame.traffic[1].lights.w};
    };
    const float slot = BEACON_FLASH_MS / 1000;
    const auto even = beaconW(slot * .5f), odd = beaconW(slot * 1.5f), next = beaconW(slot * 2.5f);
    require(even[1] - even[0] == 4 && odd[1] - odd[0] == 8 && next[1] - next[0] == 4,
            "the beacon lights its left half, then its right, every BEACON_FLASH_MS");
    require(even[0] == odd[0], "a car without its beacons on gains nothing in either slot");

    // patrolKind's draw: under PATROL_KIND_AT.patrol a パトカー, under .shirobai a 白バイ, else a 覆面.
    const float below = 1e-4f;
    require(Police::kindFor(0) == Police::Kind::patrol &&
                Police::kindFor(PATROL_KIND_AT_patrol - below) == Police::Kind::patrol,
            "a draw under PATROL_KIND_AT.patrol is a パトカー");
    require(Police::kindFor(PATROL_KIND_AT_patrol) == Police::Kind::shirobai &&
                Police::kindFor(PATROL_KIND_AT_shirobai - below) == Police::Kind::shirobai,
            "from PATROL_KIND_AT.patrol up to .shirobai a 白バイ");
    require(Police::kindFor(PATROL_KIND_AT_shirobai) == Police::Kind::unmarked &&
                Police::kindFor(1 - below) == Police::Kind::unmarked,
            "from PATROL_KIND_AT.shirobai on a 覆面パトカー");

    // A unit writing the ticket stands where it is: held, its target speed 0 whatever its route says.
    const Point standing = player.p + heading(player.yaw) * 90;
    traffic.cars.push_back(officialCar(standing, "police_patrol", 902));
    traffic.cars.back().guide.install(road, road.graph.follow(standing, heading(player.yaw), 200));
    require(!traffic.cars.back().guide.route.empty(), "the fixture: the held unit has a route");
    traffic.cars.back().held = true;
    traffic.cars.back().speed = 5;
    traffic.replenish = 0;
    traffic.tick(road, user, 0, 1.f / 30, nullptr, 0, false);
    const auto* held = traffic.find(902);
    require(held && held->targetSpeed == 0 && std::string(held->constraint) == "held",
            "a held unit's target speed is 0 and its constraint held");

    const auto crossroads = signalledCrossroads();
    require(crossroads.graph.signals.size() == 1 && !crossroads.graph.stops.empty(), "the fixture: a signal");
    Guidance guide;
    guide.install(crossroads, crossroads.graph.follow({0, -200}, {0, 1}, 380));
    require(!guide.lines.empty(), "the fixture: the route crosses a stop line");
    const auto& stop = crossroads.graph.stops[size_t(guide.lines[0].stop)];
    double red = 0;
    while (crossroads.graph.signals[size_t(stop.signal)].lamp(stop.dir, red) != Lamp::Red && red < 300)
        red += .5;
    require(red < 300, "the fixture: the light turns red");
    constexpr float nose = 2.2f;
    guide.along = guide.lines[0].at - nose - 1;
    Guidance emergency = guide;
    const float stops = guide.speedFor(crossroads, float(red), 3, nose, 1.f / 30);
    const float creeps = emergency.speedFor(crossroads, float(red), 3, nose, 1.f / 30, 1, false, true);
    const float creepMps = EMERGENCY_CREEP_KMH / 3.6f;
    require(guide.stoppingFor >= 0 && stops < .5f * creepMps,
            "a car short of the line at a red slows to stop at it");
    require(emergency.stoppingFor < 0 && creeps > .9f * creepMps && creeps <= creepMps + 1e-4f,
            "with its beacon on a unit goes on through the red at autoDriver.ts's crawl, no faster");
    guide.along = guide.lines[0].at - nose - 40;
    emergency.along = guide.along;
    require(emergency.speedFor(crossroads, float(red), 14, nose, 1.f / 30, 1, false, true) <=
                creepMps + 1e-4f,
            "the crawl holds from as far as the red is seen, not at the line only");
}
// The patrols (policePatrol.ts spawn and cruise, main.ts updatePolice) on the bundled roads.
void checkPatrols(const Catalog& catalog) {
    const City city(catalog, {}, {}, 780, 0);
    Game game(catalog, city);
    game.prefs.traffic = false;
    game.traffic.clearAmbient();
    game.setScreen(Screen::Road);
    constexpr float dt = 1.f / Game::frequency;
    for (int tick = 0; tick < 60 * Game::frequency; ++tick)
        game.update(dt);
    require(game.police.units.empty() && game.traffic.cars.empty(), "with the police off no patrol comes by");

    const LogCapture log;
    game.police.enabled = true;
    const float first = PATROL_FIRST_MS / 1000;
    const auto user = [&] { return Traffic::Player{game.driver.car, game.driver.speed}; };
    const auto step = [&] {
        const auto player = user();
        game.police.update({city, game.traffic, player, game.seconds});
    };
    step();
    require(game.police.units.empty(), "the first patrol is not there at once");
    const auto sequence = game.traffic.sequence;
    game.seconds += first + .1f;
    step();
    require(game.police.units.size() == 1 && game.traffic.cars.size() == 1,
            "a patrol comes PATROL_FIRST_MS in");
    require(game.traffic.sequence == sequence, "a patrol never moves the town's draws (Traffic::sequence)");
    const auto spawned = log.rows("police_spawn");
    require(spawned.size() == 1, "the patrol is logged once");
    const float gap = spawned[0].value("gapM", 0.f);
    require(gap > SPAWN_nearM - 30 && gap < SPAWN_farM + 30,
            "it comes on a street whose middle is SPAWN.nearM–farM away (its lane a few metres aside)");
    const auto& unit = game.police.units[0];
    auto* car = Police::carOf(game.traffic, unit);
    require(car && car->official && !car->guide.route.empty() && car->guide.remaining() > CRUISE_ARRIVED_M,
            "it sets off with a route to the next street to patrol");
    const auto& under = city.graph.roads[size_t(city.graph.locate(car->pose.p, 10).step.edge)];
    require(under.layer() == 0 && !under.closed(), "it stands on an open street at grade");

    Game again(catalog, city);
    again.prefs.traffic = false;
    again.traffic.clearAmbient();
    again.police.enabled = true;
    const auto otherUser = Traffic::Player{again.driver.car, again.driver.speed};
    again.police.update({city, again.traffic, otherUser, again.seconds});
    again.seconds += first + .1f;
    again.police.update({city, again.traffic, otherUser, again.seconds});
    require(!again.police.units.empty() && again.police.units[0].kind == unit.kind &&
                distance(Police::carOf(again.traffic, again.police.units[0])->pose.p, car->pose.p) < 1e-3f,
            "the same draws put the same patrol in the same place");

    game.seconds += 1;
    step();
    require(game.police.units.size() == 1, "the next patrol waits PATROL_EVERY_MS");
    game.seconds += PATROL_EVERY_MS / 1000;
    step();
    require(game.police.units.size() == 2, "the next comes PATROL_EVERY_MS later");
    for (int i = 0; i < 10; ++i) {
        game.seconds += PATROL_EVERY_MS / 1000 + .1f;
        step();
    }
    require(game.police.units.size() <= size_t(MAX_PATROLS), "no more than MAX_PATROLS at once");

    // At the end of its route it picks the next street rather than stopping there.
    car = Police::carOf(game.traffic, game.police.units[0]);
    car->guide.along = std::max(0.f, car->guide.route.length() - CRUISE_ARRIVED_M * .5f);
    const auto routes = log.rows("police_route").size();
    step();
    car = Police::carOf(game.traffic, game.police.units[0]);
    require(log.rows("police_route").size() == routes + 1 && car->guide.remaining() > CRUISE_ARRIVED_M,
            "a unit near its route's end plans to the next street");
    // A stop of each kind on the survey: one under a light, at a time it shows red, and a 一時停止.
    const auto& stops = city.graph.stops;
    const auto redStop = std::ranges::find_if(stops, [](const Stop& each) { return each.signal >= 0; });
    const auto stopSign =
        std::ranges::find_if(stops, [](const Stop& each) { return each.mandatory && each.signal < 0; });
    require(redStop != stops.end() && stopSign != stops.end(),
            "the fixture: a signalled stop and a 一時停止");
    const int redIndex = int(redStop - stops.begin());
    const auto next = [&](float from, Lamp lamp) {
        while (city.graph.signals[size_t(redStop->signal)].lamp(redStop->dir, from) != lamp)
            from += .25f;
        return from;
    };
    game.seconds = next(game.seconds, Lamp::Red);
    car->guide.stoppingFor = redIndex;
    car->wait = BLOCKED_GIVE_UP + 1;
    step();
    car = Police::carOf(game.traffic, game.police.units[0]);
    require(
        log.rows("police_route").size() == routes + 1,
        "a unit at a red is not stuck however long the red (Web's blockedFor counts a leader, never a red)");
    game.seconds = next(game.seconds, Lamp::Green);
    car->guide.stoppingFor = -1;
    step();
    require(log.rows("police_route").size() == routes + 1,
            "the red it waited out does not count once the light is green: stuck counts from there");
    car->wait = 0;
    step();
    car->guide.stoppingFor = int(stopSign - stops.begin());
    car->wait = BLOCKED_GIVE_UP + 1;
    step();
    car = Police::carOf(game.traffic, game.police.units[0]);
    auto stuckAt = game.police.units[0].stuckAt;
    require(log.rows("police_route").size() == routes + 2 && car->wait == 0 && stuckAt &&
                distance(*stuckAt, car->pose.p) < 1e-3f,
            "a unit standing BLOCKED_GIVE_UP s plans to another street (autoDriver.ts whenBlocked), "
            "remembering where, even short of a 一時停止 (its line holds no car 30 s)");
    // Driven its own length and a half along the new route, it jams again: another go, not off duty.
    // Jammed within 65 m of a light, the greens it stands through add up and the reds do not: a green
    // shorter than BLOCKED_GIVE_UP must not keep a car against a wall there for good.
    const float ownLength = 2 * car->dimensions().halfLength;
    car->pose.p = car->guide.route.sample(car->guide.along + 1.5f * ownLength);
    const float part = BLOCKED_GIVE_UP * .6f;
    for (int round = 0; round < 2; ++round) {
        game.seconds = next(game.seconds, Lamp::Red);
        car->guide.stoppingFor = redIndex;
        car->wait += part;
        step();
        car = Police::carOf(game.traffic, game.police.units[0]);
        require(log.rows("police_route").size() == routes + 2, "standing at a red adds nothing");
        game.seconds = next(game.seconds, Lamp::Green);
        car->guide.stoppingFor = -1;
        car->wait += part;
        step();
        car = Police::carOf(game.traffic, game.police.units[0]);
        const bool counted = round == 1;
        require(log.rows("police_route").size() == routes + 2 + size_t(counted),
                counted ? "two greens' standing past BLOCKED_GIVE_UP plan anew"
                        : "one green's is not yet stuck");
    }
    stuckAt = game.police.units[0].stuckAt;
    require(car && log.rows("police_route").size() == routes + 3 && stuckAt &&
                distance(*stuckAt, car->pose.p) < 1e-3f,
            "standing as long again after getting its own length on, it plans anew from there");

    // Within its own length again, but held by the player's car, or before the player's eyes: it plans
    // anew rather than vanish (the Web's patrol never goes there; the player will move). Out of view and
    // held by anything else it goes (below).
    const int heldId = game.police.units[0].car;
    car->constraint = "player";
    car->wait = BLOCKED_GIVE_UP + 1;
    step();
    car = Police::carOf(game.traffic, game.police.units[0]);
    require(car && car->id == heldId && log.rows("police_route").size() == routes + 4,
            "held by the player's car it stays and plans anew");
    car->constraint = "route";
    {
        Pose eye = game.driver.car;
        eye.yaw = car->pose.yaw;
        eye.p = car->pose.p - heading(car->pose.yaw) * (LINGER_nearM * .5f);
        const Traffic::Player watching{eye, 0};
        car->wait = BLOCKED_GIVE_UP + 1;
        game.police.update({city, game.traffic, watching, game.seconds});
        car = Police::carOf(game.traffic, game.police.units[0]);
        require(car && car->id == heldId && log.rows("police_route").size() == routes + 5,
                "LINGER.nearM ahead of the player it stays and plans anew");
    }

    // planTo takes no route that stops short of its goal: graph.plan answers a goal off the streets
    // with the way toward it, which the Web's AutoDriver.plan refuses.
    {
        Traffic::Driver probe = *car;
        const auto player = user();
        const Police::World world{city, game.traffic, player, game.seconds};
        require(!Police::planTo(world, probe, probe.pose.p + Point{20000, 20000}),
                "a goal the route cannot reach is no route");
        require(Police::planTo(world, probe, game.police.units[0].cruiseTarget.value()),
                "the street it is patrolling to is one");
    }

    // Stuck: inched on by less than its own length and standing BLOCKED_GIVE_UP s again, planning anew
    // did not free it, so it goes (rather than holding a patrol's place and a synchronous plan every
    // BLOCKED_GIVE_UP s until the player is 1100 m away). No patrol comes from here on to take the
    // place it leaves or a step's one route.
    game.police.enabled = false;
    const int stuckId = game.police.units[0].car;
    car->pose.p = car->pose.p + heading(car->pose.yaw) * (.4f * ownLength);
    car->guide.stoppingFor = int(stopSign - stops.begin());
    car->wait = BLOCKED_GIVE_UP + 1;
    step();
    const auto gone = log.rows("police_off_duty");
    require(
        !game.police.unit(stuckId) && !game.traffic.find(stuckId) && !gone.empty() &&
            gone.back().value("reason", "") == "stuck" && gone.back().value("unitId", 0) == stuckId,
        "within its own length of where it planned anew, short of a 一時停止 too, it goes off duty, logged "
        "stuck");
    require(!game.police.units.empty(), "the fixture: units are left");

    // A new survey: every unit plans again from where it stands, to the street it was heading for, and
    // drives on.
    std::vector<std::pair<int, Point>> goals;
    goals.reserve(game.police.units.size());
    for (const auto& each : game.police.units)
        if (each.cruiseTarget)
            goals.emplace_back(each.car, *each.cruiseTarget);
    require(goals.size() == game.police.units.size(), "the fixture: every unit has a street to go to");
    const City rebuilt(catalog, {}, {}, 780, 0);
    game.changeCity(rebuilt);
    for (const auto& each : game.police.units)
        require(Police::carOf(game.traffic, each)->guide.route.empty(),
                "a new survey empties the units' routes");
    const auto routesBefore = log.rows("police_route").size();
    for (size_t i = 0; i < game.police.units.size(); ++i) {
        const auto player = user();
        game.police.update({rebuilt, game.traffic, player, game.seconds});
        require(log.rows("police_route").size() == routesBefore + i + 1, "one unit plans a step");
    }
    for (const auto& [id, goal] : goals) {
        const auto* each = game.police.unit(id);
        const auto* drives = Police::carOf(game.traffic, *each);
        require(!drives->guide.route.empty() && each->cruiseTarget &&
                    distance(*each->cruiseTarget, goal) < 1e-3f &&
                    distance(drives->guide.route.path.back(), goal) <= Route::arrivalRadius,
                "each plans again to the street it was heading for (autoDriver.ts needsGraphPlan)");
    }
    std::vector<std::pair<int, Point>> before;
    before.reserve(game.police.units.size());
    for (const auto& each : game.police.units)
        before.emplace_back(each.car, Police::carOf(game.traffic, each)->pose.p);
    for (int tick = 0; tick < 10 * Game::frequency; ++tick)
        game.update(dt);
    const bool drove = std::ranges::any_of(before, [&](const auto& was) {
        const auto* now = game.traffic.find(was.first);
        return now && distance(now->pose.p, was.second) > 5;
    });
    require(drove, "and drives on (a unit held at a red may wait, not all of them)");

    // The traffic spawned again on the same survey (the 車・歩行者 switch, the density, R): the same.
    goals.clear();
    for (const auto& each : game.police.units)
        if (each.cruiseTarget)
            goals.emplace_back(each.car, *each.cruiseTarget);
    require(!goals.empty(), "the fixture: units with a street to go to");
    game.resetTraffic();
    const auto routesReset = log.rows("police_route").size();
    for (size_t i = 0; i < goals.size(); ++i) {
        const auto player = user();
        game.police.update({rebuilt, game.traffic, player, game.seconds});
    }
    require(log.rows("police_route").size() == routesReset + goals.size(), "every unit plans once more");
    for (const auto& [id, goal] : goals) {
        const auto* each = game.police.unit(id);
        require(each && each->cruiseTarget && distance(*each->cruiseTarget, goal) < 1e-3f,
                "after Game::resetTraffic each plans again to the street it was heading for, drawing none");
    }

    // Far from the player it goes off duty.
    const auto offs = log.rows("police_off_duty").size();
    auto* far = Police::carOf(game.traffic, game.police.units[0]);
    const int farId = game.police.units[0].car;
    far->pose.p = game.driver.car.p + Point{OFF_DUTY_M + 50, 0};
    const auto player = user();
    game.police.update({rebuilt, game.traffic, player, game.seconds});
    require(!game.police.unit(farId) && !game.traffic.find(farId), "past OFF_DUTY_M a unit and its car go");
    const auto off = log.rows("police_off_duty");
    require(off.size() == offs + 1 && off.back().value("reason", "") == "far" &&
                off.back().value("unitId", 0) == farId,
            "logged police_off_duty, far");

    // Every route logged is a unit's that came: a spawn's candidates that did not come leave none.
    for (const auto& route : log.rows("police_route")) {
        const int id = route.value("unitId", 0);
        require(std::ranges::any_of(log.rows("police_spawn"),
                                    [&](const auto& row) { return row.value("unitId", 0) == id; }),
                "a police_route only for a unit logged police_spawn");
    }
    game.police.clear(game.traffic, "cleared");
    require(game.police.units.empty() && !game.traffic.hasOfficial(), "clear takes every unit off");
}
// The patrols as Traffic::tick leaves them, not as a test writes them: a unit the player rams, and units
// held in a queue, run through game.update alone.
void checkPatrolsInTraffic(const Catalog& catalog) {
    const City city(catalog, {}, {}, 780, 0);
    constexpr float dt = 1.f / Game::frequency;
    const auto fresh = [&](Game& game) {
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.setScreen(Screen::Road);
        // No patrol comes on its own: the units put down are the only ones, and a step's one route theirs.
        game.police.enabled = false;
    };
    const auto put = [&](Game& game, Police::Kind kind, float offsetM) {
        const Traffic::Player player{game.driver.car, game.driver.speed};
        return game.police.placeNear({city, game.traffic, player, game.seconds}, kind, offsetM, false);
    };
    const auto routesOf = [](const LogCapture& log, int id) {
        return std::ranges::count_if(log.rows("police_route"),
                                     [&](const auto& row) { return row.value("unitId", 0) == id; });
    };
    const auto offDutyOf = [](const LogCapture& log, int id) -> std::string {
        for (const auto& row : log.rows("police_off_duty"))
            if (row.value("unitId", 0) == id)
                return row.value("reason", "");
        return "";
    };

    // Rammed from behind at some 70 km/h: Traffic's hold slides it, and at the hold's end it is more than
    // 5 m off its route, so Traffic parks it and its tick passes it by (no wait, no stuck).
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        game.keys.throttle = 1;
        for (int tick = 0; tick < 5 * Game::frequency; ++tick)
            game.update(dt);
        const auto id = put(game, Police::Kind::patrol, 14);
        require(id.has_value(), "the fixture: a patrol 14 m ahead of the player");
        bool hit = false, parked = false;
        for (int tick = 0; tick < 40 * Game::frequency && !parked; ++tick) {
            const bool braking = tick > Game::frequency / 2;
            game.keys.throttle = braking ? 0.f : 1.f;
            game.keys.brake = braking ? 1.f : 0.f;
            game.update(dt);
            const auto* car = game.traffic.find(*id);
            require(car != nullptr, "the rammed unit stays while it slides and stands");
            hit = hit || car->hold > 0;
            parked = car->parked && car->hold <= 0;
        }
        require(hit && parked,
                "the fixture: the blow slides the unit and Traffic parks it at the hold's end");
        const auto routesParked = routesOf(log, *id);
        for (int tick = 0; tick < Game::frequency; ++tick)
            game.update(dt);
        require(routesOf(log, *id) == routesParked + 1,
                "a unit Traffic parked after a contact plans again from where it was left (autoDriver.ts "
                "isOffRoute → replan), rather than stand there unseen by every count");
        for (int tick = 0; tick < 10 * Game::frequency; ++tick)
            game.update(dt);
        require(routesOf(log, *id) <= routesParked + 2,
                "whether or not that route came, it does not plan again every step");
        // The player turns away: the unit is out of view, and within one more BLOCKED_GIVE_UP it has
        // either driven off or gone off duty.
        const auto* car = game.traffic.find(*id);
        require(car != nullptr, "before the player's eyes it does not vanish");
        const Point left = car->pose.p;
        const float ownLength = 2 * car->dimensions().halfLength;
        game.driver.car.yaw += 3.14159265f;
        game.keys = {};
        for (int tick = 0; tick < int((BLOCKED_GIVE_UP + 3) * Game::frequency); ++tick)
            game.update(dt);
        const auto* after = game.traffic.find(*id);
        const auto gone = offDutyOf(log, *id);
        const bool drove = after && distance(after->pose.p, left) > ownLength;
        require(drove || (!after && (gone == "no_route" || gone == "stuck")),
                "out of view the rammed unit drives on or goes off duty, never stands for good");
    }

    // Queued behind the player's car: the patrol held by the player stays and plans again whatever the
    // plans give, the unmarked held by the patrol (out of view, behind the player) goes.
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        const auto patrol = put(game, Police::Kind::patrol, -12);
        const auto unmarked = put(game, Police::Kind::unmarked, -25);
        require(patrol && unmarked, "the fixture: two units queued behind the player");
        for (int tick = 0; tick < 120 * Game::frequency; ++tick)
            game.update(dt);
        const auto gone = offDutyOf(log, *unmarked);
        require(!game.traffic.find(*unmarked) && (gone == "stuck" || gone == "no_route"),
                "a unit standing in a queue out of the player's view goes off duty");
        require(game.traffic.find(*patrol) && offDutyOf(log, *patrol).empty() && routesOf(log, *patrol) >= 2,
                "the unit held by the player's car stays 120 s and keeps planning again");
    }

    // A street that can no longer be reached (planTo fails): before the player's eyes the unit keeps the
    // route and the street it had, and asks again only BLOCKED_GIVE_UP later; out of view it lets the
    // street go and draws another.
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        const auto id = put(game, Police::Kind::patrol, -12);
        require(id.has_value(), "the fixture: a patrol behind the player");
        auto* car = game.traffic.find(*id);
        auto* unit = game.police.unit(*id);
        Pose eye = car->pose;
        eye.p = car->pose.p - heading(car->pose.yaw) * 10;
        const auto had = car->guide.route.length();
        const Point unreachable = car->pose.p + Point{20000, 20000};
        unit->cruiseTarget = unreachable;
        unit->replan = true;
        const auto step = [&] {
            const Traffic::Player player{eye, 0};
            game.police.update({city, game.traffic, player, game.seconds});
        };
        step();
        const auto rows = log.rows("police_route");
        require(!rows.empty() && rows.back().value("unitId", 0) == *id && !rows.back().value("planned", true),
                "the fixture: the plan to it fails");
        require(game.police.unit(*id) && car->guide.route.length() == had && !car->parked &&
                    unit->cruiseTarget == unreachable && unit->retryAt > game.seconds &&
                    offDutyOf(log, *id).empty(),
                "10 m before the player's eyes it stays with the route and the street it had, not the failed "
                "try");
        const auto routes = routesOf(log, *id);
        unit->replan = true;
        game.seconds += 1;
        step();
        require(routesOf(log, *id) == routes, "it asks for no route again before BLOCKED_GIVE_UP has passed");
        eye.yaw += 3.14159265f;
        game.seconds += BLOCKED_GIVE_UP;
        step();
        require(routesOf(log, *id) == routes + 1 && !unit->cruiseTarget && car->guide.route.empty(),
                "behind the player it lets the street go, to draw another next step");
    }
}
// The pursuit after a violation a unit saw (PoliceChase.cpp, pursuitDirector.ts) on the straight test road,
// whose single street is too short and too near for a patrol to come by on its own: the units are put.
void checkChase(const Catalog& catalog) {
    using Status = Ticket::Status;
    using Detector = Ticket::Detector;
    const auto city = straightRoad();
    constexpr float dt = 1.f / Game::frequency;
    const auto fresh = [](Game& game) {
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.driver.belt = true;
        game.police.enabled = true;
    };
    const auto put = [&](Game& game, Police::Kind kind, float offsetM) {
        const Traffic::Player player{game.driver.car, game.driver.speed};
        const auto id =
            game.police.placeNear({city, game.traffic, player, game.seconds}, kind, offsetM, false);
        require(id.has_value(), "the fixture: a unit put on the player's lane");
        return *id;
    };
    const auto run = [&](Game& game, float seconds) {
        for (int tick = 0; tick < int(seconds * Game::frequency); ++tick)
            game.update(dt);
    };
    // Until `done` or `seconds` of play, at most.
    const auto runUntil = [&](Game& game, float seconds, const auto& done) {
        for (int tick = 0; tick < int(seconds * Game::frequency) && !done(); ++tick)
            game.update(dt);
        return done();
    };
    const auto count = [](const Game& game, law::Kind kind) {
        return std::ranges::count(game.tickets, kind, &Ticket::kind);
    };

    {
        Game game(catalog, city);
        fresh(game);
        game.police.enabled = false;
        const int id = game.book(charge(law::Kind::signal), 0);
        require(game.ticket(id)->status == Status::Caught && game.ticket(id)->by == Detector::Spot &&
                    game.record.points == charge(law::Kind::signal).points,
                "with the police off a violation is caught as it is committed, as before B4");
    }
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        const int id = game.book(charge(law::Kind::signal), 0);
        require(game.ticket(id)->status == Status::Uncaught && game.record.points == 0 &&
                    !game.police.chase && !game.police.enforcing() && log.rows("pursuit_begin").empty(),
                "with nobody to see it a violation stays uncaught, counts nothing and starts no pursuit");
        require(game.notice == pursuit::text::fill(text::notify_uncaught, {{"label", game.ticket(id)->name}}),
                "the notice says nobody caught it (notify.uncaught)");
    }

    // A patrol 30 m behind sees a red-light run; the driver pulls over.
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        const int unitId = put(game, Police::Kind::patrol, -30);
        game.automatic = true;
        const int id = game.book(charge(law::Kind::signal), 0);
        require(!game.automatic && game.notice.ends_with(text::toast_autopilotOff),
                "pulling over is the driver's to do: the self-driving hands the car back, and says so");
        const auto* unit = game.police.unit(unitId);
        require(game.police.chase && game.police.chase->lead == unitId &&
                    unit->state == Police::State::pursuing && std::ranges::count(unit->seen, id) == 1 &&
                    game.police.enforcing(),
                "a patrol that sees the violation pursues the car and keeps the record to ticket");
        require(game.ticket(id)->status == Status::Uncaught && game.record.points == 0,
                "the record waits uncaught for the stop");
        require(log.rows("pursuit_begin").size() == 1 && log.rows("patrol_pursuit").size() == 1,
                "the pursuit is logged once as it begins");
        // 移動, 復帰, getting out and the autopilot wait while the police deal with the car.
        const Point before = game.driver.car.p;
        game.action(Action::Reset);
        game.action(Action::Door);
        game.action(Action::Pilot);
        game.action(Action::Warp);
        require(game.driver.car.p == before && !game.walking && !game.automatic &&
                    game.screen == Screen::Road && game.notice == text::toast_warpBusy,
                "取り締まり中: 復帰, getting out, the autopilot and 移動 are refused");
        game.keys.handbrake = true;
        require(runUntil(game, 20, [&] { return !game.police.chase; }) &&
                    game.police.lastEnd == pursuit::End::pulledOver && game.police.stop,
                "standing within STOP_GAP_M of the patrol for STOP_HOLD_S ends the pursuit as pulledOver");
        const auto* behind = Police::carOf(game.traffic, *game.police.unit(unitId));
        require(game.police.unit(unitId)->state == Police::State::ticketing &&
                    std::abs(distance(behind->pose.p, game.driver.car.p) - BEHIND_M[0]) < .5f,
                "the patrol stops just behind the car, on the first clear spot (BEHIND_M)");
        require(game.police.stop->verdict.prompt, "stopped within PROMPT_S of the call: a prompt stop");
        game.keys.handbrake = false;
        game.keys.throttle = 1;
        const Point held = game.driver.car.p;
        run(game, SHOT_PATROL_S - .3f);
        require(game.driver.car.p == held && game.police.stop,
                "the stop holds the car whatever the accelerator says");
        game.keys.throttle = 0;
        game.keys.handbrake = true;
        require(answerStop(game, 60), "the fixture: the stop answered through to its end");
        require(!game.police.stop && !game.police.enforcing() && game.ticket(id)->status == Status::Caught &&
                    game.ticket(id)->by == Detector::Patrol &&
                    game.record.points == charge(law::Kind::signal).points,
                "the stop tickets the case: caught by the patrol, its points counted");
        require(game.police.unit(unitId)->state == Police::State::leaving,
                "the patrol drives off after the ticket (leaving)");
        const auto ticketed = log.rows("stop_ticket");
        require(log.rows("stop_begin").size() == 1 && ticketed.size() == 1 &&
                    log.rows("stop_end").size() == 1 && ticketed.back().value("disposal", "") == "blue",
                "stop_begin, stop_ticket (青切符) and stop_end, once each");
        game.action(Action::Door);
        require(game.walking, "once the police are done the driver may get out again");
    }

    // An unmarked car tails quietly first.
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        const int unitId = put(game, Police::Kind::unmarked, -25);
        game.book(charge(law::Kind::signal), 0);
        game.keys.handbrake = true;
        run(game, UNMARKED_TAIL_MS / 1000 - .5f);
        require(!game.police.chase && log.rows("pursuit_begin").empty() &&
                    !Police::carOf(game.traffic, *game.police.unit(unitId))->beacons &&
                    game.police.unit(unitId)->state == Police::State::pursuing && game.police.enforcing(),
                "an unmarked car tails UNMARKED_TAIL_MS with its beacon off before the pursuit shows");
        // The self-driving on a route up the road, the keys let go (a held key hands the car back itself,
        // Game::movement's keys.manual, and with no route the pilot stops and hands it back).
        game.keys = {};
        Place ahead;
        ahead.p = {0, 300};
        ahead.name = "前方";
        game.guideTo(ahead);
        game.automatic = true;
        run(game, 1);
        require(game.police.chase && log.rows("pursuit_begin").size() == 1 &&
                    Police::carOf(game.traffic, *game.police.unit(unitId))->beacons,
                "then its beacon comes up and the pursuit begins");
        require(!game.automatic && game.notice == text::toast_autopilotOff,
                "the beacon up hands the car back from the self-driving too, and says so");
    }

    // Creeping on past PROMPT_S before stopping (under FLEE_KMH, before the second grace): pulled over, not
    // promptly.
    {
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -30);
        game.book(charge(law::Kind::signal), 0);
        runUntil(game, PROMPT_S + 1, [&] {
            game.keys.throttle = game.driver.speed * 3.6f < 12 ? .3f : 0.f;
            return false;
        });
        game.keys = {};
        game.keys.handbrake = true;
        require(runUntil(game, 20, [&] { return game.police.stop.has_value(); }) &&
                    game.police.lastEnd == pursuit::End::pulledOver && !game.police.stop->verdict.prompt,
                "a stop more than PROMPT_S after the call is no prompt one (trafficStop.ts secondsToStop)");
    }

    // Driving on past the grace is fleeing: the 反則金 goes, and getting away sends the notices.
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -30);
        const int belt = game.book(charge(law::Kind::seatBelt), 0);
        const int red = game.book(charge(law::Kind::signal), 0);
        const auto fleeing = [&] {
            const float kmh = game.driver.speed * 3.6f;
            game.keys.throttle = kmh < FLEE_KMH + 10 ? .6f : 0.f;
            return game.police.chase && game.police.chase->esc.fleeing;
        };
        require(runUntil(game, GRACE_S + 3, fleeing) && log.rows("pursuit_fleeing").size() == 1,
                "going on over FLEE_KMH past GRACE_S is fleeing");
        game.police.end(game, pursuit::End::escaped);
        require(game.ticket(red)->criminal && game.ticket(red)->fine == 0 &&
                    game.ticket(red)->procedure == text::procedure_fled && !game.ticket(belt)->criminal,
                "the flight takes the 反則金 procedure off the 反則行為 alone (procedure.fled)");
        require(game.ticket(red)->status == Status::Notice && game.ticket(belt)->status == Status::Notice &&
                    game.record.points == 0 &&
                    game.pendingPoints() ==
                        charge(law::Kind::signal).points + charge(law::Kind::seatBelt).points,
                "got away: the plate was read, so the records wait for the post");
        require(log.rows("pursuit_criminal").size() == 1 && !game.police.dealing() &&
                    game.police.unit(game.police.units.front().car)->state == Police::State::cruising,
                "the change is logged once and the units go back on patrol");
        require(game.police.identify && game.police.identify->left == IDENTIFY_S_plain &&
                    game.police.enforcing(),
                "the driver is named IDENTIFY_S.plain later (no Y on the Mac), and the police are busy "
                "until then (pursuitDirector.ts busy)");
        game.keys = {};
        game.keys.handbrake = true;
        game.police.identifyNow();
        run(game, .5f);
        require(!game.police.identify && game.ticket(red)->status == Status::Notice &&
                    game.record.points == 0,
                "named: a signal and a seat belt are no arrest case, so they still wait for the post");
        require(game.police.story && game.police.story->kind == StoryKind::laterVisit &&
                    game.police.enforcing(),
                "the later visit's story is told, the police busy while it is");
        game.action(Action::Back);
        require(!game.police.enforcing(), "skipped, the police are done");
        game.action(Action::NextDay);
        require(game.screen == Screen::DayEnd &&
                    game.record.points == game.ticket(red)->points + game.ticket(belt)->points &&
                    game.mailed.size() == 2 && game.ticket(red)->status == Status::Caught,
                "the day's post brings the notices: caught, their points counted (deliverNotices)");
    }

    // Lost 450 m behind in stage 1: escaped at once.
    {
        Game game(catalog, city);
        fresh(game);
        const int unitId = put(game, Police::Kind::patrol, -30);
        const int id = game.book(charge(law::Kind::signal), 0);
        Police::carOf(game.traffic, *game.police.unit(unitId))->pose.p = {0, -390};
        game.driver.car.p = {0, LOST_M - 390 + 20};
        run(game, .2f);
        require(game.police.lastEnd == pursuit::End::escaped && !game.police.chase &&
                    game.ticket(id)->status == Status::Notice && game.record.points == 0,
                "past LOST_M in stage 1 the car got away at once: a notice, no points");
    }

    // Home reached while the police deal with the car: 走行記録 waits until they are done.
    {
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -30);
        game.book(charge(law::Kind::signal), 0);
        Place home;
        home.p = game.driver.car.p;
        home.name = "自宅";
        game.guideTo(home, false, true);
        game.keys.handbrake = true;
        run(game, .5f);
        require(!game.mission && game.screen == Screen::Road && game.dayEndDue && game.police.enforcing(),
                "home during a pursuit does not open 走行記録 over it (main.ts dayEndDue)");
        require(runUntil(game, 30, [&] { return game.police.stop.has_value(); }) && answerStop(game, 60),
                "the fixture: the car pulled over and the stop answered");
        require(runUntil(game, 5, [&] { return game.screen == Screen::Record; }) &&
                    !game.police.enforcing() && !game.dayEndDue,
                "once the police are done 走行記録 opens");
    }

    // The loudspeaker and the voice's queue.
    {
        Game game(catalog, city);
        fresh(game);
        const int unitId = put(game, Police::Kind::patrol, -30);
        game.speech.clear();
        game.book(charge(law::Kind::signal), 0);
        require(game.speech.size() == 1 && game.speech.back().text == text::police_callStop &&
                    game.speech.back().volume > 0 && game.speech.back().volume <= 1 &&
                    game.speech.back().rate == SPEECH_FALLBACK_rate && !game.speech.back().guidance,
                "the pursuit begins with police.callStop from the loudspeaker, in the officer's voice");
        // The stop judged later: the car stands while the calls come.
        game.police.holdStop(60);
        game.keys.handbrake = true;
        const float every = CALLOUT_EVERY / 1000;
        run(game, .1f);
        require(
            game.speech.size() == 2,
            "the lead unit's first call follows at once (policePatrol.ts lastCallout starts at -Infinity)");
        run(game, every - .2f);
        require(game.speech.size() == 2, "and no other before CALLOUT_EVERY is out");
        run(game, .3f);
        require(game.speech.size() == 3, "then one call every CALLOUT_EVERY");
        run(game, every - .3f);
        // The car put beyond the range (the traffic keeps the unit's car on its route).
        const auto* body = Police::carOf(game.traffic, *game.police.unit(unitId));
        game.driver.car.p = body->pose.p + Point{0, LOUDSPEAKER_range + 10};
        run(game, .4f);
        require(game.speech.size() == 4 && game.speech.back().volume == 0,
                "a call from beyond the loudspeaker's range is not heard (volume 0)");
        // The queue: the oldest dropped past speechKept, a stopped guidance's lines taken out.
        game.speech.clear();
        for (size_t i = 0; i < Game::speechKept + 2; ++i)
            game.speak({std::to_string(i), 1, 1, 1, i % 2 == 0});
        require(game.speech.size() == Game::speechKept && game.speech.front().text == "2",
                "the voice keeps speechKept lines, the oldest dropped first");
        game.stopGuide();
        require(std::ranges::none_of(game.speech, &Speech::guidance) &&
                    game.speech.size() == Game::speechKept / 2,
                "a guidance stopped takes its own lines out of the queue and leaves the rest in order");
    }

    // The car stops off the roads, farther than STOP_GAP_M from the nearest road the unit can drive: just
    // past it, and past the officers' SIGHT.
    for (const float offRoadM : {35.f, SIGHT + 30}) {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        const int unitId = put(game, Police::Kind::patrol, -30);
        const int id = game.book(charge(law::Kind::signal), 0);
        require(game.police.chase.has_value(), "the fixture: the patrol saw the violation");
        // Then the car stands off the road (as if driven there), within LOST_M of the unit.
        game.driver.car.p = {offRoadM, game.driver.car.p.z + 20};
        game.driver.halt();
        game.keys.handbrake = true;
        const float began = game.seconds;
        require(runUntil(game, 30, [&] { return !game.police.chase; }) &&
                    game.police.lastEnd == pursuit::End::pulledOver,
                "a unit standing at the end of the nearest way the roads give, the car in sight, ends the "
                "pursuit as if within STOP_GAP_M (no pursuit that holds every action for good)");
        const auto* body = Police::carOf(game.traffic, *game.police.unit(unitId));
        require(body && game.police.stop, "the stop follows, as on the road");
        const auto routes = log.rows("police_route");
        const auto mine =
            std::ranges::count_if(routes, [&](const auto& row) { return row.value("unitId", 0) == unitId; });
        const float everyS = CHASE_REPLAN_everyMs / 1000;
        require(mine >= 1 && mine <= int((game.seconds - began) / everyS) + 1,
                "standing short of the car it plans no more than every CHASE_REPLAN.everyMs (not 30 times a "
                "second)");
        require(answerStop(game, 60) && !game.police.enforcing() && game.ticket(id)->status == Status::Caught,
                "the stop tickets the case and the police are done");
    }

    // Driving at a unit on purpose, and a scrape.
    const auto ram = [&](float gapM, float throttle) {
        auto game = std::make_unique<Game>(catalog, city);
        fresh(*game);
        put(*game, Police::Kind::patrol, -30);
        game->book(charge(law::Kind::seatBelt), 0);
        const int ahead = put(*game, Police::Kind::patrol, gapM);
        game->police.unit(ahead)->state = Police::State::ticketing;
        game->keys.throttle = throttle;
        runUntil(*game, 8, [&] { return game->touches().vehicle.at > 0; });
        game->keys = {};
        return game;
    };
    {
        const LogCapture log;
        const auto game = ram(16, 1);
        const auto hits = log.rows("pursuit_unit_hit");
        require(!hits.empty() && hits.front().value("deliberate", false) &&
                    count(*game, law::Kind::obstruction) == 1 && count(*game, law::Kind::propertyDamage) == 1,
                "accelerating straight into a unit is 公務執行妨害 and 器物損壊, once each");
        require(game->notice.ends_with(text::toast_rammed),
                "the ram's toast.rammed stays on the line after the accident's notice of the same step");
    }
    {
        const LogCapture log;
        const auto game = ram(6, .15f);
        const auto hits = log.rows("pursuit_unit_hit");
        require(!hits.empty() && !hits.front().value("deliberate", true) &&
                    count(*game, law::Kind::obstruction) == 0,
                "a slow touch is no ram");
    }

    // A person struck in a pursuit: no accident report; fleeing, the pursuit ends as a crash.
    const auto strike = [&](Game& game, float kmh) {
        game.driver.speed = kmh / 3.6f;
        auto& person = game.traffic.people.emplace_back();
        person.id = 61;
        person.pose.p = person.start =
            game.driver.car.p + Point{0, playerBody.halfLength + pedestrianRadius + .0001f};
        person.end = person.start - Point{0, 8};
        game.update(dt);
    };
    {
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -20);
        game.book(charge(law::Kind::seatBelt), 0);
        strike(game, 20);
        require(count(game, law::Kind::injury) == 1 && count(game, law::Kind::negligentInjury) == 1 &&
                    game.screen == Screen::Road && !game.accident,
                "a person hurt in a pursuit is 過失運転致傷 on top of the injury, with no accident report");
    }
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -20);
        game.book(charge(law::Kind::seatBelt), 0);
        game.police.chase->esc.fleeing = true;
        const int red = game.book(charge(law::Kind::signal), 0);
        strike(game, 25);
        const auto dangerous = std::ranges::find(game.tickets, law::Kind::dangerousInjury, &Ticket::kind);
        require(dangerous != game.tickets.end() && dangerous->article.ends_with("第10号") &&
                    game.ticket(red)->absorbedBy == dangerous->id && game.ticket(red)->points == 0 &&
                    log.rows("pursuit_dangerous_injury").size() == 1,
                "fleeing through a red into a person is 危険運転致傷 (第2条第10号), taking in the red run's "
                "points");
        game.keys.handbrake = true;
        require(runUntil(game, 20, [&] { return !game.police.chase; }) &&
                    game.police.lastEnd == pursuit::End::crashed,
                "standing right after the blow ends the flight as crashed");
    }

    // The town loading under the car: a car the game holds has not stopped for the police.
    {
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -20);
        game.book(charge(law::Kind::signal), 0);
        game.keys.handbrake = true;
        for (int tick = 0; tick < 6 * Game::frequency; ++tick) {
            game.refresh = true;
            game.update(dt);
        }
        require(game.police.chase.has_value(), "standing while the town loads is not pulling over");
        game.refresh = false;
        require(runUntil(game, Police::reloadHoldS + STOP_HOLD_S + 2, [&] { return !game.police.chase; }) &&
                    game.police.lastEnd == pursuit::End::pulledOver,
                "once it has loaded, standing on is");
    }

    // The patrol stops on the first clear spot behind: the nearest taken, the next.
    {
        Game game(catalog, city);
        fresh(game);
        const int unitId = put(game, Police::Kind::patrol, -30);
        Traffic::Driver standing;
        standing.pose.model = "car";
        standing.pose.p = game.driver.car.p - heading(game.driver.car.yaw) * 5;
        standing.parked = true;
        standing.id = ++game.traffic.nextId;
        game.traffic.cars.push_back(standing);
        game.book(charge(law::Kind::signal), 0);
        game.keys.handbrake = true;
        require(runUntil(game, 20, [&] { return game.police.stop.has_value(); }),
                "the fixture: the car pulled over");
        const auto* behind = Police::carOf(game.traffic, *game.police.unit(unitId));
        require(std::abs(distance(behind->pose.p, game.driver.car.p) - BEHIND_M[1]) < .5f,
                "a car within SPOT_CLEAR_M of the nearest spot puts the patrol at the next");
    }
}

// The siren (spatialAudio.ts siren and scheduleSiren, spatialMath.ts dopplerFactor): its pitch cycle, its
// fall-off, the Doppler factor, and the voice Sound.cpp plays rendered without an audio device.
void checkSiren() {
    const float span = POLICE_SIREN_highHz - POLICE_SIREN_lowHz;
    require(std::abs(sirenHz(0) - POLICE_SIREN_lowHz) < 1e-3f, "the siren starts low (450 Hz)");
    require(std::abs(sirenHz(POLICE_SIREN_riseS) - POLICE_SIREN_highHz) < 1e-2f,
            "and is up to 1200 Hz POLICE_SIREN.riseS in");
    require(std::abs(sirenHz(POLICE_SIREN_cycleS) - POLICE_SIREN_lowHz) < 1e-2f,
            "and back down at POLICE_SIREN.cycleS, where the next cycle starts");
    require(std::abs(sirenHz(POLICE_SIREN_riseS / 2) - (POLICE_SIREN_lowHz + span / 2)) < 1e-2f,
            "rising in a straight line");
    require(sirenHz(POLICE_SIREN_cycleS + 1) == sirenHz(1), "over and over");

    require(sirenGain(SIREN_ref) == SIREN_LEVEL && sirenGain(1) == SIREN_LEVEL,
            "the siren is at LEVEL.siren within PLACE.siren.ref (20 m), its loudest");
    require(sirenGain(100) < sirenGain(50) && sirenGain(50) < sirenGain(SIREN_ref),
            "farther, quieter (the inverse law)");
    require(sirenGain(SIREN_range) > 0 && sirenGain(SIREN_range + 1) == 0 && sirenGain(5000) == 0,
            "heard out to PLACE.siren.range and not past it (Emitter.update's isHeard): no more nor less");

    const Point still{};
    require(doppler({0, 100}, {0, -20}, {0, 0}, still) > 1, "a siren coming closer sounds higher");
    require(doppler({0, 100}, {0, 20}, {0, 0}, still) < 1, "going away, lower");
    require(doppler({0, 100}, {0, 0}, {0, 0}, still) == 1, "neither moving, as it is");
    require(doppler({0, .1f}, {0, -30}, {0, 0}, still) == 1, "right on top of the listener, no shift");
    require(doppler({0, 100}, {0, -330}, {0, 0}, {0, 330}) == DOPPLER_MAX,
            "near the speed of sound it is clamped (DOPPLER_MAX)");

    // The voice: the pitch it plays at three moments of its cycle, by its zero crossings over 40 ms.
    constexpr float rate = 48000;
    SirenVoice voice(rate);
    const auto pitchAt = [&](double from) {
        constexpr double window = .04;
        while (voice.t < from - window / 2)
            voice.next(1);
        int crossings = 0;
        float last = voice.next(1);
        for (int i = 1; i < int(window * rate); ++i) {
            const float sample = voice.next(1);
            crossings += (sample >= 0) != (last >= 0) ? 1 : 0;
            last = sample;
        }
        return float(crossings) / 2 / float(window);
    };
    const float early = pitchAt(.03);
    const float top = pitchAt(POLICE_SIREN_riseS);
    require(std::abs(early - sirenHz(.03)) < sirenHz(.03) * .06f,
            "the voice plays about 450 Hz at the start");
    require(std::abs(top - POLICE_SIREN_highHz) < POLICE_SIREN_highHz * .04f,
            "and about 1200 Hz at the top of its cycle");
    float loudest = 0;
    for (int i = 0; i < int(rate); ++i)
        loudest = std::max(loudest, std::abs(voice.next(1)));
    require(loudest > .8f && loudest < 1.6f, "a square wave through the low-pass: about full scale");
    SirenVoice slower(rate);
    for (int i = 0; i < 100; ++i)
        slower.next(.8f);
    require(std::abs(slower.t - 100 / rate) < 1e-6,
            "the Doppler factor bends the pitch, not the cycle's clock");
}

// 緊急配備, the radio, the escape at stage 2, the identification after a getaway and the sirens heard
// (pursuitDirector.ts onStage, updateRadio, finish, escaped, updateIdentify; main.ts updatePolice's sirens),
// on the bundled roads, where the backup has streets to come on.
void checkManhunt(const Catalog& catalog) {
    using Status = Ticket::Status;
    const City city(catalog, {}, {}, 780, 0);
    constexpr float dt = 1.f / Game::frequency;
    const auto fresh = [](Game& game) {
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.driver.belt = true;
        game.police.enabled = true;
    };
    const auto put = [&](Game& game, Police::Kind kind, float offsetM) {
        const Traffic::Player player{game.driver.car, game.driver.speed};
        const auto id =
            game.police.placeNear({city, game.traffic, player, game.seconds}, kind, offsetM, false);
        require(id.has_value(), "the fixture: a unit put on the player's lane");
        return *id;
    };
    const auto run = [&](Game& game, float seconds) {
        for (int tick = 0; tick < int(seconds * Game::frequency); ++tick)
            game.update(dt);
    };
    for (const char* name : BACKUP_KINDS)
        require(Police::kindNamed(name).has_value(), "every kind BACKUP_KINDS names is a Police::Kind");

    // Standing to be stopped: no stage, no backup, whatever the time.
    {
        const LogCapture log;
        Game game(catalog, city);
        fresh(game);
        put(game, Police::Kind::patrol, -30);
        game.book(charge(law::Kind::signal), 0);
        game.police.holdStop(STAGE_AT_2 + 10);
        game.keys.handbrake = true;
        run(game, STAGE_AT_2 + 2);
        require(game.police.chase && game.police.chase->esc.stage == 1 &&
                    game.police.chase->unitIds.size() == 1 && log.rows("pursuit_stage").empty() &&
                    game.police.radioLines.empty(),
                "a driver who is not fleeing calls in no 緊急配備");
    }

    // Fleeing STAGE_AT.2 s: 緊急配備.
    const LogCapture log;
    Game game(catalog, city);
    fresh(game);
    const int leadId = put(game, Police::Kind::patrol, -30);
    const int red = game.book(charge(law::Kind::signal), 0);
    game.keys.handbrake = true;
    game.police.advance(game, STAGE_AT_2 + .1);
    game.speech.clear();
    run(game, .05f);
    const auto stages = log.rows("pursuit_stage");
    require(stages.size() == 1 && stages[0].value("pursuitStage", 0) == 2 &&
                game.police.chase->esc.stage == 2,
            "fleeing past STAGE_AT.2 the pursuit reaches stage 2, logged once");
    const int called = stages[0].value("backupUnits", -1);
    require(called == int(MANHUNT_UNITS) && game.police.units.size() == 1 + MANHUNT_UNITS,
            "the 緊急配備 calls in MANHUNT_UNITS units where the streets have room (the bundled roads do)");
    const auto& unitIds = game.police.chase->unitIds;
    for (size_t i = 1; i < game.police.units.size(); ++i) {
        const auto& backup = game.police.units[i];
        require(backup.kind == *Police::kindNamed(BACKUP_KINDS[i - 1]),
                "the first kinds of BACKUP_KINDS, in order");
        require(backup.state == Police::State::pursuing && backup.managed &&
                    std::ranges::count(backup.seen, red) == 1 && std::ranges::count(unitIds, backup.car) == 1,
                "each joins the pursuit with what the lead saw");
        require(Police::carOf(game.traffic, backup)->beacons, "its lights on at once (policePatrol.ts join)");
    }
    require(game.notice == text::notify_manhunt, "the notice says the police close in (notify.manhunt)");
    const string dispatch = text::fill(text::radio_dispatch, {{"place", game.address}});
    require(game.police.radioLines == std::vector<string>{dispatch} &&
                game.police.chase->radio.size() == std::size(RADIO_ACK_UNITS),
            "the radio says the dispatch at once, the acknowledgements wait");
    require(!game.speech.empty() && game.speech.back().text == dispatch &&
                game.speech.back().rate == RADIO_FALLBACK_rate &&
                game.speech.back().volume == RADIO_FALLBACK_volume,
            "and the voice reads it (main.ts radioVoice)");

    // The sirens: every unit pursuing with its lights on, nearest first.
    const auto heard = game.sirens();
    require(heard.size() == game.police.units.size() && heard.front().distance <= heard.back().distance,
            "every pursuing unit sounds its siren, nearest first");
    const auto* leadUnit = game.police.unit(leadId);
    const auto leadSiren = std::ranges::find(heard, leadId, &Police::Siren::unit);
    require(leadSiren != heard.end() &&
                std::abs(leadSiren->hz - sirenHz(game.seconds - leadUnit->lightsAt) * leadSiren->doppler) <
                    1e-2f &&
                leadSiren->gain == sirenGain(leadSiren->distance),
            "each at the pitch of its own cycle (from its lights on), bent by its Doppler factor");

    // Out of LOST_M of every unit: not got away before ESCAPE_HOLD_S.2, counted afresh when one comes back.
    // Why the units put away rather than the car driven off: the escape is about the distances the pursuit
    // reads, and a drive would leave stage 2 (STAGE_AT.3) before the hold is out.
    const auto awayFor = [&](float seconds, bool oneNear) {
        for (int tick = 0; tick < int(seconds * Game::frequency) && game.police.chase; ++tick) {
            const std::array<Point, 3> sides{Point{LOST_M + 30, 0}, Point{0, LOST_M + 30},
                                             Point{-(LOST_M + 30), 0}};
            size_t i = 0;
            for (const int id : game.police.chase->unitIds) {
                auto* car = Police::carOf(game.traffic, *game.police.unit(id));
                const bool near = oneNear && i == 0;
                car->pose.p =
                    game.driver.car.p + (near ? Point{0, -(LOST_M - 100)} : sides[i % sides.size()]);
                ++i;
            }
            game.update(dt);
        }
    };
    awayFor(2, false);
    awayFor(.3f, true);
    awayFor(ESCAPE_HOLD_S_2 - 1, false);
    require(game.police.chase.has_value() && game.police.chase->esc.stage == 2,
            "at stage 2 out of sight ESCAPE_HOLD_S.2 − 1 s after one unit came back within LOST_M: still on "
            "(the count started afresh)");
    require(game.police.radioLines.size() == size_t(RADIO_LINES) && game.police.chase->radio.empty(),
            "meanwhile the radio said its lines, the panel keeping the latest RADIO_LINES");
    awayFor(2, false);
    require(!game.police.chase && game.police.lastEnd == pursuit::End::escaped,
            "out of sight ESCAPE_HOLD_S.2 on end: escaped");
    // The step that ended it ran the wait on by its own seconds, as pursuitDirector.update calls
    // updateIdentify after updateChase.
    require(game.police.radioLines.back() == text::radio_lost && game.police.identify &&
                game.police.identify->left <= IDENTIFY_S_plain &&
                game.police.identify->left > IDENTIFY_S_plain - .1 && game.police.enforcing() &&
                !game.police.dealing(),
            "the radio loses the car, and the identification waits IDENTIFY_S.plain with the police busy");
    require(game.sirens().empty(), "the units back on patrol sound no siren");

    // The identification's wait runs with no pursuit or stop on, and stops while one is.
    const double before = game.police.identify->left;
    run(game, 2);
    const double after = game.police.identify->left;
    require(std::abs((before - after) - 2) < .1, "the wait runs down with play");
    run(game, RADIO_CLEAR_MS_lost / 1000);
    require(game.police.radioLines.empty(), "the radio's panel goes RADIO_CLEAR_MS.lost after the getaway");
    // The 移動 and the like wait, but not the Mac's own refusals (no stop to leave).
    game.action(Action::Reset);
    require(game.notice == text::toast_enforcingBusy, "復帰 waits for the identification too");
    game.police.identifyNow();
    run(game, .05f);
    const auto named = log.rows("pursuit_identified");
    require(named.size() == 1 && named[0].value("laterKind", "") == "laterVisit" && !game.police.identify &&
                game.notice == text::notify_identified,
            "at 0 the driver is named once (notify.identified): a red run is a later visit");
    require(game.police.story && game.police.story->kind == StoryKind::laterVisit &&
                game.police.enforcing() && game.police.holdCar(),
            "the story of the later visit is told, the car held while it is");
    game.action(Action::Back);
    require(!game.police.story && !game.police.enforcing() && game.screen == Screen::Road,
            "skipped (Esc), the police are done and the drive goes on: a visit ends no day");
    require(game.ticket(red)->status == Status::Notice, "and its record still waits for the post");
    run(game, 1);
    require(log.rows("pursuit_identified").size() == 1, "once");

    // A grave case named: caught at once (laterArrest). The wait holds while a new pursuit is on.
    {
        const LogCapture grave;
        Game other(catalog, city);
        fresh(other);
        put(other, Police::Kind::patrol, -30);
        other.book(charge(law::Kind::seatBelt), 0);
        const int ram = other.book(charge(law::Kind::obstruction), 0);
        other.police.end(other, pursuit::End::escaped);
        require(other.police.identify && other.ticket(ram)->status == Status::Notice,
                "the fixture: got away with 公務執行妨害 noticed");
        const double waiting = other.police.identify->left;
        put(other, Police::Kind::patrol, 20);
        other.book(charge(law::Kind::signal), 0);
        require(other.police.chase.has_value(), "the fixture: a new pursuit");
        other.police.holdStop(10);
        other.keys.handbrake = true;
        run(other, 2);
        require(other.police.identify->left == waiting, "the identification waits while a pursuit is on");
        other.police.end(other, pursuit::End::pulledOver);
        // The traffic step the stop ends on runs the wait once (pursuitDirector.ts update: updateIdentify
        // after updateStop): a tenth of a second is more than one.
        require(answerStop(other, 60) && other.police.identify->left > waiting - .1,
                "the fixture: the stop over, the identification still where it was");
        run(other, .5f);
        require(!other.police.stop && other.police.identify && other.police.identify->left < waiting &&
                    other.police.identify->left > waiting - 2,
                "and not while the stop is on either; then it runs again");
        other.police.identifyNow();
        run(other, .05f);
        const auto rows = grave.rows("pursuit_identified");
        require(rows.size() == 1 && rows[0].value("laterKind", "") == "laterArrest" &&
                    other.ticket(ram)->status == Status::Caught &&
                    other.ticket(ram)->by == Ticket::Detector::Patrol,
                "an ARREST_KINDS case is a later arrest: its records are caught now");
        require(other.police.story && other.police.story->kind == StoryKind::laterArrest,
                "and the story of the later arrest is told");
        require(answerStop(other, 60) && other.screen == Screen::DayEnd && grave.rows("day_end").size() == 1,
                "at its end the day ends (1 日の終わり), once");
    }

    // The radio: one line every RADIO_GAP_S, never sooner.
    {
        Game other(catalog, city);
        fresh(other);
        put(other, Police::Kind::patrol, -30);
        other.book(charge(law::Kind::signal), 0);
        other.keys.handbrake = true;
        other.police.advance(other, STAGE_AT_2 + .1);
        run(other, .05f);
        require(other.police.radioLines.size() == 1, "the fixture: the dispatch said");
        run(other, RADIO_GAP_S - .2f);
        require(other.police.radioLines.size() == 1, "nothing more on the radio before RADIO_GAP_S is out");
        run(other, .3f);
        require(other.police.radioLines.size() == 2 &&
                    other.police.radioLines.back() ==
                        text::fill(text::radio_ack, {{"n", std::to_string(int(RADIO_ACK_UNITS[0]))}}),
                "then the first unit acknowledges, RADIO_GAP_S after");
        run(other, RADIO_GAP_S - .4f);
        require(other.police.radioLines.size() == 2, "and the next waits RADIO_GAP_S again");
    }
    // The radio after a stop: radio.caught, gone RADIO_CLEAR_MS.caught later; the stop sounds no siren.
    {
        Game other(catalog, city);
        fresh(other);
        put(other, Police::Kind::patrol, -30);
        other.book(charge(law::Kind::signal), 0);
        other.keys.handbrake = true;
        other.police.end(other, pursuit::End::pulledOver);
        require(other.police.radioLines.back() == text::radio_caught && other.police.stop,
                "a car stopped: the radio says so (radio.caught)");
        require(other.sirens().empty(), "the units at the stop are ticketing: no siren");
        run(other, RADIO_CLEAR_MS_caught / 1000 + .2f);
        require(other.police.radioLines.empty(), "the panel goes RADIO_CLEAR_MS.caught later");
    }
    // An unmarked car tailing with its beacon off sounds nothing either; where a siren sounds from.
    {
        Game other(catalog, city);
        fresh(other);
        put(other, Police::Kind::unmarked, -25);
        other.book(charge(law::Kind::signal), 0);
        require(other.sirens().empty(), "an unmarked car's quiet tail has no siren");
        const Point facing{0, 1};
        Traffic traffic;
        traffic.cars.push_back(officialCar(left(facing) * 10, "police_patrol", 5));
        traffic.cars.push_back(officialCar(left(facing) * -12, "police_patrol", 6));
        Police police;
        police.units.push_back({.car = 5, .state = Police::State::pursuing});
        police.units.push_back({.car = 6, .state = Police::State::pursuing});
        const auto sides = police.sirens(traffic, {0, 0}, facing, {}, 1);
        require(
            sides.size() == 2 && std::abs(sides[0].pan + 1) < 1e-4f && std::abs(sides[1].pan - 1) < 1e-4f,
            "a unit to the left of where the camera looks sounds from the left, one to the right from the "
            "right");
    }
}

} // namespace

namespace {
Road streetFrom(Point a, Point b, float width, int lanes) {
    Road road;
    road.a = a;
    road.b = b;
    road.width = width;
    road.forward = road.backward = lanes;
    road.limit = 40;
    return road;
}
City networkOf(vector<Road> roads) {
    City city;
    city.graph.build(std::move(roads));
    city.indexRoadSurfaces();
    return city;
}
// A car standing at `p` heading north (+z).
Pose northAt(Point p) {
    Pose car;
    car.p = p;
    return car;
}
StopSite siteAt(const City& city, Point p) {
    return Police::stopSite(city, northAt(p), city.graph.rulesAt);
}

// main.ts stopSite on the Mac's streets: each fault stands where the Web's would, and none at the kerb of a
// plain straight street.
void checkStopSite() {
    // A 7 m street north, one lane each way: its left kerb 3.5 m east of the axis.
    const auto plain = networkOf({streetFrom({0, -200}, {0, 200}, 7, 1)});
    const auto kerbside = siteAt(plain, {2.2f, 0});
    require(!kerbside.junction && !kerbside.crossing && !kerbside.noStopping && !kerbside.rightLane &&
                kerbside.kerbGap <= KERB_GAP_M,
            "at the kerb of a straight street nothing is wrong with the place");
    require(judgePullOver({kerbside, true, true, 1, End::pulledOver}).safe, "and the stop there is safe");
    const auto middle = siteAt(plain, {.3f, 0});
    require(middle.kerbGap > KERB_GAP_M && !middle.rightLane,
            "in the middle of its lane the car is too far from the kerb (notAtKerb)");
    // Two lanes each way: the inner one is right of the leftmost.
    const auto wide = networkOf({streetFrom({0, -200}, {0, 200}, 14, 2)});
    require(siteAt(wide, {1.6f, 0}).rightLane && !siteAt(wide, {5.2f, 0}).rightLane,
            "in the inner of two lanes the car stands in the right lane, in the outer it does not");
    // A T junction at the origin (a 14 m avenue from +x): within its side edge + NO_STOPPING_M.
    const auto tee = networkOf({streetFrom({0, -200}, {0, 0}, 7, 1), streetFrom({0, 0}, {0, 200}, 7, 1),
                                streetFrom({0, 0}, {200, 0}, 14, 2)});
    require(siteAt(tee, {2.2f, -11}).junction && !siteAt(tee, {2.2f, -30}).junction,
            "4 m short of a junction's side edge counts, 23 m short does not");
    // A crosswalk at z = 0.5.
    auto crossed = networkOf({streetFrom({0, -200}, {0, 200}, 7, 1)});
    crossed.crossings.push_back({{-3.5f, .5f}, {3.5f, .5f}, -1, crossed.graph.locate({0, .5f}, 5).step.edge});
    require(siteAt(crossed, {2.2f, -5.5f}).crossing && siteAt(crossed, {2.2f, 6.5f}).crossing &&
                !siteAt(crossed, {2.2f, -12}).crossing,
            "just before and just past a crosswalk count, well before it does not");
    // 駐停車禁止 (65) posted.
    auto posted = streetFrom({0, -200}, {0, 200}, 7, 1);
    posted.addSection(tokyo::rules::noStoppingCode);
    require(siteAt(networkOf({posted}), {2.2f, 0}).noStopping && !kerbside.noStopping,
            "where 駐停車禁止 is posted the place is wrong, on the unmarked street it is not");
}

// The roadside stop's scene (PoliceStop.cpp, pursuitDirector.ts updateStop to endStop) on the straight test
// road.
void checkStopScene(const Catalog& catalog) {
    using Status = Ticket::Status;
    const auto city = straightRoad();
    constexpr float dt = 1.f / Game::frequency;
    const auto run = [&](Game& game, float seconds) {
        for (int tick = 0; tick < int(seconds * Game::frequency); ++tick)
            game.update(dt);
    };
    const auto runUntil = [&](Game& game, float seconds, const auto& done) {
        for (int tick = 0; tick < int(seconds * Game::frequency) && !done(); ++tick)
            game.update(dt);
        return done();
    };
    // A unit of `unitKind` 30 m behind on the car's layer sees `kind`, the car stands on the handbrake: the
    // stop begins. `flee`: the pursuit jumped on as if fled (the API's advance) and ended as given up.
    // `lead`: seconds driven (standing) before, so the recording holds the moment of the violation.
    const auto stopped = [&](Game& game, law::Kind kind, bool flee = false, float lead = 0,
                             Police::Kind unitKind = Police::Kind::patrol) {
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.driver.belt = true;
        run(game, lead);
        game.police.enabled = true;
        const Traffic::Player player{game.driver.car, game.driver.speed};
        const auto unitId = game.police.placeNear({*game.city, game.traffic, player, game.seconds}, unitKind,
                                                  -30, false, game.driver.layer);
        require(unitId.has_value(), "the fixture: a unit put on the player's lane");
        const int id = game.book(charge(kind), 0);
        game.keys.handbrake = true;
        if (flee) {
            game.police.advance(game, 1);
            game.police.end(game, End::gaveUp);
        }
        require(runUntil(game, 20, [&] { return game.police.stop.has_value(); }),
                "the fixture: the stop began");
        return std::pair{*unitId, id};
    };
    const auto stepOf = [](const Game& game) {
        const auto* step = game.police.dialogue();
        return step ? std::optional(step->id) : std::nullopt;
    };
    // The stop's officer as the frame draws it (Police::render): the walker of its model, by its dress or
    // the 白バイ隊員's, none when nobody of it is drawn.
    const auto officerDrawn = [](const Game& game) -> std::optional<WalkerPose> {
        const auto& o = game.police.stop->officer;
        const string model = o.rider ? string("officer-rider") : string("officer-") + pursuit::name(o.dress);
        for (const auto& walker : game.frame().walkers)
            if (walker.model == model)
                return walker;
        return std::nullopt;
    };

    // The arrival: the patrol car's shot SHOT_PATROL_S, the officer walking up from the door, then the
    // window.
    {
        Game game(catalog, city);
        const auto [unitId, id] = stopped(game, law::Kind::signal);
        auto& s = *game.police.stop;
        require(s.shot == Police::Shot::patrol && s.officer.state == Police::Officer::State::gone &&
                    game.police.phase() == Phase::patrolShot,
                "the stop opens on the patrol car's shot, nobody out yet");
        require(!officerDrawn(game), "and no officer is drawn in the patrol car's shot");
        run(game, SHOT_PATROL_S - s.t - .05f);
        require(game.police.stop->officer.state == Police::Officer::State::gone,
                "nobody gets out within SHOT_PATROL_S");
        run(game, .1f);
        const auto& o = game.police.stop->officer;
        require(o.state == Police::Officer::State::walk && game.police.stop->shot == Police::Shot::walk &&
                    Police::carOf(game.traffic, *game.police.unit(unitId))->officerOut,
                "then the officer gets out of the patrol car and walks up: the walk's shot");
        const auto& car = game.driver.car;
        const Point right = -left(heading(car.yaw));
        require(dot(o.at - car.p, right) > 0, "out of the driver's door on the right");
        run(game, .5f);
        const auto walking = officerDrawn(game);
        require(walking && walking->walk >= 0 && walking->lean == 0 && !walking->writing &&
                    distance(walking->p, game.police.stop->officer.at) < .01f &&
                    std::abs(walking->height - game.driver.car.height) < .5f,
                "the walking officer is drawn where it is, on its feet, in a pose of the walk");
        require(!stepOf(game), "no talk before the window");
        require(runUntil(game, 15, [&] { return game.police.stop->shot == Police::Shot::window; }) &&
                    game.police.stop->officer.state == Police::Officer::State::stand,
                "at the window the officer stands and the window's shot begins");
        const auto& at = game.police.stop->officer.at;
        require(std::abs(dot(at - car.p, right) - (-WINDOW_AT_x)) < .05f &&
                    std::abs(dot(at - car.p, heading(car.yaw)) - WINDOW_AT_z) < .05f,
                "by the driver's window (WINDOW_AT)");
        require(stepOf(game) == StepId::knock, "and the talk begins with the knock");
        const auto standing = officerDrawn(game);
        require(standing && standing->walk == -1 && standing->lean == AT_WINDOW_lean && !standing->writing,
                "at the window the officer is drawn standing, bent toward it, the pad down");
        // Every shot looks from the car's right at the car's side. Whether a building is in the way is not
        // looked at (pursuitScene.ts placeCamera does not either).
        for (const auto shot : {Police::Shot::patrol, Police::Shot::walk, Police::Shot::window}) {
            game.police.stop->shot = shot;
            const auto camera = game.police.shotCamera(game);
            const Point eye{camera->eye.x, camera->eye.z};
            require(
                dot(eye - car.p, right) > 0,
                (string("the ") + Police::name(shot) + " shot's camera stands on the car's right").c_str());
        }
        game.police.stop->shot = Police::Shot::window;
        // From the driver's seat, where the cockpit would be drawn but for the shot.
        game.camera = 1;
        require(game.driverSeat() && !game.frame().cockpit && game.frame().showCar,
                "the shots show the car from outside, the cockpit off even from the driver's seat");
        require(game.ticket(id)->status == Status::Uncaught, "nothing is caught before the ticket");
    }

    // 青切符 answered with the first answers: knock, licence, offence, confirm, the ticket, the farewell.
    {
        const LogCapture log;
        Game game(catalog, city);
        const auto [unitId, id] = stopped(game, law::Kind::signal);
        runUntil(game, 20, [&] { return stepOf(game).has_value(); });
        vector<StepId> seen;
        while (const auto step = stepOf(game)) {
            seen.push_back(*step);
            if (*step == StepId::farewell)
                break;
            const auto drawn = officerDrawn(game);
            require(drawn && drawn->writing == (*step == StepId::dispose),
                    "the officer writes on the pad at the ticket's step alone");
            game.action(Action::Accept);
            if (game.screen == Screen::Replay) {
                game.action(Action::Back);
                run(game, .05f);
            }
            if (game.screen == Screen::Ticket) {
                require(game.police.stop->waiting == Police::Wait::ticket &&
                            game.ticket(id)->status == Status::Uncaught,
                        "the ticket is up, the record not caught until it is taken");
                game.action(Action::Accept);
                require(game.ticket(id)->status == Status::Caught &&
                            game.ticket(id)->by == Ticket::Detector::Patrol &&
                            game.record.points == charge(law::Kind::signal).points,
                        "taking the ticket catches the record: its points count");
            }
        }
        using enum StepId;
        require(seen == vector{knock, licence, offence, confirm, dispose, StepId::farewell},
                "a 青切符 goes knock, licence, offence, confirm, the ticket, the farewell");
        require(log.rows("stop_ticket").size() == 1, "the ticket taken is logged once");
        // The farewell unanswered: FAREWELL_WAIT_S, then the officer walks back and the stop ends.
        game.action(Action::Hazard);
        require(game.driver.hazards, "the fixture: hazards on");
        run(game, FAREWELL_WAIT_S - .2f);
        require(game.police.stop && !game.police.stop->farewell,
                "the farewell waits FAREWELL_WAIT_S for an answer");
        require(runUntil(game, 1, [&] { return game.police.stop->farewell; }),
                "the fixture: the officer leaves");
        run(game, FAREWELL_SHOT_S - .1f);
        require(game.police.stop && game.police.shotCamera(game),
                "the shot stays on the officer walking back for FAREWELL_SHOT_S");
        run(game, .2f);
        require(game.police.stop && game.police.stop->shot == Police::Shot::none &&
                    !game.police.shotCamera(game),
                "then the chase camera is back while the stop still goes on");
        require(runUntil(game, FAREWELL_GIVE_UP_S + 1, [&] { return !game.police.stop; }),
                "then it goes on without one, and the officer is back at the door within FAREWELL_GIVE_UP_S");
        require(game.police.unit(unitId)->state == Police::State::leaving && !game.driver.hazards &&
                    !game.police.enforcing() &&
                    !Police::carOf(game.traffic, *game.police.unit(unitId))->officerOut,
                "over: nobody of it in the street, the patrol leaving, the hazards off, the police done");
        game.camera = 1;
        require(game.frame().cockpit && !game.police.shotCamera(game), "and the view is the driver's again");
    }

    // 「納得できません」: how to contest it, once, then on.
    {
        Game game(catalog, city);
        stopped(game, law::Kind::signal);
        runUntil(game, 20, [&] { return stepOf(game) == StepId::confirm || stepOf(game) == StepId::knock; });
        while (stepOf(game) != StepId::confirm) {
            const auto* step = game.police.dialogue();
            // seen rather than watch: the replay is answerStop's concern.
            game.action(Action::Choose, int(step->choices.size()) - 1);
        }
        const auto& choices = game.police.dialogue()->choices;
        require(choices[1] == Choice::disagree, "the fixture: 納得できません is the second answer");
        game.action(Action::Pause);
        require(game.screen == Screen::Paused, "the fixture: paused");
        game.action(Action::Choose, 1);
        require(stepOf(game) == StepId::confirm, "paused, an answer is not taken (the talk waits)");
        game.action(Action::Pause);
        require(game.screen == Screen::Road, "the fixture: back on the road");
        game.action(Action::Choose, 1);
        require(stepOf(game) == StepId::objection, "納得できません hears how to contest it");
        game.action(Action::Accept);
        require(stepOf(game) == StepId::dispose, "and the talk goes on to the ticket");
        require(!game.police.choose(game, 5), "an answer not on the panel is none");
    }

    // After a flight: the stricter knock and remark, a 赤切符 in the stricter words, and no farewell.
    {
        Game game(catalog, city);
        const auto [unitId, id] = stopped(game, law::Kind::signal, true);
        require(game.police.stop->fled && game.police.stop->disposal == Disposal::red,
                "the fixture: given up after a flight, a 赤切符");
        runUntil(game, 20, [&] { return stepOf(game).has_value(); });
        require(game.police.stop->line == text::stop_line_knockFled,
                "the officer knocks hard (stop.line.knockFled)");
        game.action(Action::Accept);
        require(game.police.stop->line.starts_with(text::stop_remark_fled),
                "and asks why the car did not stop");
        while (stepOf(game) && stepOf(game) != StepId::dispose)
            game.action(Action::Choose, int(game.police.dialogue()->choices.size()) - 1);
        const string strict(text::stop_line_redFled);
        require(game.police.stop->line.starts_with(strict.substr(0, strict.find('{'))),
                "the 赤切符 in the stricter words (stop.line.redFled)");
        game.action(Action::Accept);
        require(game.screen == Screen::Ticket, "the 赤切符 is handed over");
        game.action(Action::Accept);
        require(game.ticket(id)->status == Status::Caught && game.police.story &&
                    game.police.story->kind == StoryKind::redSummons && game.police.stop &&
                    !game.police.dialogue(),
                "taken, caught, and the summons's story is told with no farewell, the stop waiting for it");
        game.action(Action::Back);
        require(!game.police.stop && game.screen == Screen::Road, "the story over, so is the stop");
    }

    // A knock nobody answers: the stop waits as long as it takes, its unit holding behind the car (neither
    // stuck, lingering nor sent off for want of a route), and the identification of an earlier getaway waits
    // with it.
    {
        const LogCapture log;
        Game game(catalog, city);
        const auto [unitId, id] = stopped(game, law::Kind::signal, false, 1);
        require(game.replayFrame(*game.ticket(id)).has_value(),
                "the fixture: the recording holds the moment as the stop begins");
        const float began = game.seconds - game.police.stop->t;
        game.police.identify = Police::Identify{IDENTIFY_S_plain, {}, 1, {}};
        runUntil(game, 20, [&] { return stepOf(game).has_value(); });
        const auto routesBefore = log.rows("police_route").size();
        run(game, 180);
        const auto* unit = game.police.unit(unitId);
        require(game.police.stop && stepOf(game) == StepId::knock && unit &&
                    unit->state == Police::State::ticketing && Police::carOf(game.traffic, *unit),
                "three minutes on, the knock still waits and the unit is still behind, ticketing");
        require(log.rows("police_off_duty").empty() && log.rows("police_route").size() == routesBefore,
                "the unit was neither sent off nor routed while it waited");
        require(game.police.identify && game.police.identify->left == IDENTIFY_S_plain,
                "the identification's wait does not run during the stop");
        require(game.ticket(id)->status == Status::Uncaught, "and nothing is caught until the ticket");
        // Three minutes are far past the 24 s the recording keeps: only a recording stopped with the stop
        // still holds the moment to replay at the window.
        require(!game.recording().empty() && game.recording().back().clock < began,
                "nothing was recorded during the stop");
        require(!game.police.offenceShot(game), "no picture on the knock");
        game.keptShot(game.ticket(id)->key);
        game.action(Action::Accept);
        require(stepOf(game) == StepId::licence && !game.police.offenceShot(game),
                "nor with the licence, though the record has one");
        game.action(Action::Accept);
        require(stepOf(game) == StepId::offence, "the fixture: the offence step");
        require(game.police.offenceShot(game) == id, "the offence step shows the record's picture");
        require(game.police.dialogue()->choices.front() == Choice::watch,
                "the offence step still offers the moment's replay first");
        game.action(Action::Accept);
        require(game.screen == Screen::Replay && game.police.stop->waiting == Police::Wait::clip,
                "and it plays: the replay of the moment, the stop waiting for it");
    }

    // Stopped on a road at its own level, with the street at grade along the same line (an expressway's deck
    // 8 m over it, an underpass 6 m under it): the patrol car is put down behind on the car's road, and the
    // officer walks and stands on it beside the car, the shots looking at both there, not at the street.
    // `endsAhead`: the raised road ends that many metres past the car (its last loaded chunk), none for
    // its whole length.
    const auto ownLevel = [&](float level, int layer, const char* where,
                              std::optional<float> endsAhead = {}) {
        City twoLevels;
        Road street;
        street.a = {0, -400};
        street.b = {0, 400};
        street.width = 12;
        street.limit = 40;
        Road raised = street;
        raised.limit = 80;
        raised.y0 = raised.y1 = level;
        raised.deck = layer > 0;
        raised.underpass = layer < 0;
        // The car starts at the middle, facing +z (the fixture's spawn).
        if (endsAhead)
            raised.b = {0, *endsAhead};
        twoLevels.graph.build({street, raised});
        twoLevels.indexRoadSurfaces();
        Game game(catalog, twoLevels);
        game.driver.layer = layer;
        game.driver.car.height = level;
        const auto [unitId, id] = stopped(game, law::Kind::signal);
        const string at(where);
        const auto& car = game.driver.car;
        require((layer > 0 ? game.deck : game.underpass) && std::abs(car.height - level) < .2f,
                ("the fixture: the car on the " + at).c_str());
        const auto* patrol = Police::carOf(game.traffic, *game.police.unit(unitId));
        require(patrol && std::abs(patrol->pose.height - car.height) < .5f,
                ("the patrol car is put down behind on the " + at + ", not on the street").c_str());
        const auto patrolShot = game.police.shotCamera(game);
        require(patrolShot && std::abs(patrolShot->target.y - (patrol->pose.height + physics::rideHeight +
                                                               SHOT_PATROL_aimUp)) < .01f,
                ("the patrol car's shot looks at it on the " + at).c_str());
        require(runUntil(game, 15,
                         [&] { return game.police.stop->officer.state == Police::Officer::State::walk; }),
                "the fixture: the officer is out");
        run(game, .5f);
        require(std::abs(patrol->pose.height - car.height) < .5f,
                ("the patrol car stays on the " + at + " while it holds").c_str());
        const auto walking = officerDrawn(game);
        require(walking && std::abs(walking->height - car.height) < .5f,
                ("the walking officer is drawn on the " + at + ", at the car's height").c_str());
        game.police.stop->shot = Police::Shot::walk;
        const auto camera = game.police.shotCamera(game);
        require(camera && std::abs(camera->target.y - (walking->height + SHOT_WALK_aimUp)) < .01f,
                ("the walk's shot aims at the officer on the " + at).c_str());
        require(runUntil(game, 15, [&] { return game.police.stop->shot == Police::Shot::window; }),
                "the fixture: at the window");
        const auto standing = officerDrawn(game);
        require(standing && std::abs(standing->height - car.height) < .5f,
                ("and stands at the window on the " + at).c_str());
        // Answered to its end, the patrol car is sent off as leaving and drives on along the car's road (no
        // street to patrol to is reached from it here), not off duty behind the car on the next step; within
        // LINGER.afterMs nothing takes it yet.
        const LogCapture log;
        require(answerStop(game, 60), "the fixture: the stop answered to its end");
        run(game, 1);
        const auto* sent = game.police.unit(unitId);
        const auto* sentCar = sent ? Police::carOf(game.traffic, *sent) : nullptr;
        require(sent && sentCar && sent->state == Police::State::leaving &&
                    log.rows("police_off_duty").empty(),
                ("after the stop the patrol car stays on the " + at + " as leaving").c_str());
        // Where its road ends within CRUISE_ARRIVED_M of it, nothing is worth driving: it stays where it
        // was as leaving, rather than vanishing behind the car (no_route), until LINGER or OFF_DUTY_M.
        if (endsAhead) {
            run(game, 5);
            const auto* kept = game.police.unit(unitId);
            require(kept && Police::carOf(game.traffic, *kept) && kept->state == Police::State::leaving &&
                        log.rows("police_off_duty").empty(),
                    ("where the " + at + " ends just ahead, the patrol car stays there as leaving").c_str());
            return;
        }
        const auto routes = log.rows("police_route");
        require(std::abs(sentCar->pose.height - car.height) < .5f && !sentCar->guide.route.empty() &&
                    !routes.empty() && routes.back().value("followed", false),
                ("with the " + at + "'s own road ahead as its route").c_str());
        // The car driven off with the released patrol behind it, seen in another violation and stopped with
        // the handbrake more than STOP_GAP_M ahead of where the patrol was when it saw it: the patrol plans
        // its way to the car on its own level, comes up and a new stop begins within seconds (pursuit_end
        // pulledOver), rather than freezing where it saw the car with its old speed and holding the 取締り中
        // until the car flees.
        game.keys.handbrake = false;
        game.keys.throttle = .7f;
        run(game, 4);
        const auto* follower = Police::carOf(game.traffic, *game.police.unit(unitId));
        require(follower && follower->speed * 3.6f > 10,
                ("the fixture: the released patrol drives on behind the car on the " + at).c_str());
        const int again = game.book(charge(law::Kind::signal), 0);
        require(game.police.chase && game.police.unit(unitId)->state == Police::State::pursuing,
                ("the fixture: the patrol saw the violation on the " + at).c_str());
        game.keys.throttle = .2f;
        run(game, 1);
        game.keys.throttle = 0;
        game.keys.brake = 1;
        run(game, 3);
        game.keys.brake = 0;
        game.keys.handbrake = true;
        const auto ends = log.rows("pursuit_end").size();
        // The patrol's height off the car's road at its worst while it comes up (the street at grade runs
        // along under or over it).
        float strayed = 0;
        const auto stopBegun = [&] {
            const auto* chaser = Police::carOf(game.traffic, *game.police.unit(unitId));
            if (chaser && !game.police.stop)
                strayed = std::max(strayed, std::abs(chaser->pose.height - car.height));
            return game.police.stop.has_value();
        };
        require(runUntil(game, STOP_HOLD_S + 8, stopBegun) &&
                    game.police.lastEnd == pursuit::End::pulledOver &&
                    log.rows("pursuit_end").size() == ends + 1 &&
                    log.rows("pursuit_end").back().value("pursuitEnd", string()) == "pulledOver",
                ("stopped again on the " + at + ", the patrol comes up and a new stop begins (pulledOver)")
                    .c_str());
        require(strayed < .5f, ("the patrol comes up on the " + at + " itself, not on the street").c_str());
        const auto* stopper = Police::carOf(game.traffic, *game.police.unit(unitId));
        require(stopper && std::abs(stopper->pose.height - car.height) < .5f &&
                    game.police.stop->records == vector{again},
                ("by the same patrol on the " + at + ", for the new violation").c_str());
    };
    ownLevel(8, 1, "deck");
    ownLevel(-6, -1, "underpass");
    ownLevel(8, 1, "deck that ends just ahead", 12);

    // A patrol driving on a one-way deck that sees the car from just ahead of it (within the all-round
    // reach of its sight, past STOP_GAP_M): no way leads back to the car behind it, nor its own road. It
    // stands where it saw the car, and the stop takes it as near as the roads go (pulledOver), rather than
    // keeping the speed it had with no route to drive, which held the pursuit for good. The other way's
    // deck runs 7 m beside and 7 m over it and a street under it, as on 都心環状線: the patrol does not
    // turn on the spot to either of them, which face the car (it rose to the other deck).
    {
        City oneWay;
        Road deck;
        deck.a = {0, -400};
        deck.b = {0, 400};
        deck.width = 12;
        deck.limit = 80;
        deck.y0 = deck.y1 = 8;
        deck.deck = true;
        deck.backward = 0;
        Road otherWay = deck;
        otherWay.a = {7, 400};
        otherWay.b = {7, -400};
        otherWay.y0 = otherWay.y1 = 15;
        Road street;
        street.a = {0, -400};
        street.b = {0, 400};
        street.width = 12;
        street.limit = 40;
        oneWay.graph.build({deck, otherWay, street});
        oneWay.indexRoadSurfaces();
        Game game(catalog, oneWay);
        game.driver.layer = 1;
        game.driver.car.height = 8;
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.driver.belt = true;
        game.police.enabled = true;
        const Traffic::Player player{game.driver.car, game.driver.speed};
        const auto unitId = game.police.placeNear({*game.city, game.traffic, player, game.seconds},
                                                  Police::Kind::patrol, 24, false, game.driver.layer);
        require(unitId.has_value(), "the fixture: a patrol on the deck just ahead of the car");
        auto* ahead = Police::carOf(game.traffic, *game.police.unit(*unitId));
        require(ahead && std::abs(ahead->pose.height - 8) < .5f, "the fixture: the patrol on the deck");
        // Driving on, as it would be (placeNear puts it down standing).
        ahead->speed = 8;
        game.keys.handbrake = true;
        game.book(charge(law::Kind::signal), 0);
        require(game.police.chase.has_value(), "the fixture: the patrol ahead saw the violation");
        // How far the patrol moves off where it saw the car at its worst, in plan and in height.
        const Point seenAt = ahead->pose.p;
        const float seenHeight = ahead->pose.height;
        float moved = 0, rose = 0;
        const auto stopBegun = [&] {
            const auto* standing = Police::carOf(game.traffic, *game.police.unit(*unitId));
            // Until the stop begins: the stop puts the patrol car down behind the car.
            if (standing && !game.police.stop) {
                moved = std::max(moved, distance(standing->pose.p, seenAt));
                rose = std::max(rose, std::abs(standing->pose.height - seenHeight));
            }
            return game.police.stop.has_value();
        };
        require(runUntil(game, STOP_HOLD_S + 8, stopBegun) && game.police.lastEnd == pursuit::End::pulledOver,
                "a patrol with no way back to the car on a one-way deck stands, and the stop begins");
        require(moved < 3 && rose < .5f, "it stands on its own deck where it saw the car, not turned to the "
                                         "other way's deck or the street");
    }

    // Stopped by a 白バイ: its rider walks up in the 乗車服 (officer-rider) and speaks as the 白バイ隊員.
    {
        Game game(catalog, city);
        stopped(game, law::Kind::signal, false, 0, Police::Kind::shirobai);
        require(game.police.stop->rider, "the fixture: a 白バイ's stop");
        require(runUntil(game, 20, [&] { return stepOf(game).has_value(); }), "the fixture: the talk begins");
        const auto rider = officerDrawn(game);
        require(rider && rider->model == "officer-rider" &&
                    std::abs(rider->height - game.driver.car.height) < .5f,
                "the 白バイ隊員 is drawn at the window in the 乗車服");
        game.action(Action::Accept);
        require(game.police.stop->speaker == text::stop_speaker_rider, "and speaks as the 白バイ隊員");
    }

    // The pull-over guide goes with the pursuit: the police cleared (switched off, the API's clear), none
    // stays up.
    {
        Game game(catalog, city);
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.driver.belt = true;
        game.police.enabled = true;
        const Traffic::Player player{game.driver.car, game.driver.speed};
        require(game.police
                    .placeNear({city, game.traffic, player, game.seconds}, Police::Kind::patrol, -30, false)
                    .has_value(),
                "the fixture: a unit put on the player's lane");
        game.book(charge(law::Kind::signal), 0);
        run(game, .5f);
        require(game.police.chase && !game.police.stop && !game.police.guide.empty(),
                "the fixture: the pursuit's guide is up");
        game.police.clear(game.traffic, "cleared");
        require(game.police.guide.empty(), "cleared, the guide goes with the pursuit");
    }

    // No pursuit beside a stop: a violation in it joins its case.
    {
        const LogCapture log;
        Game game(catalog, city);
        stopped(game, law::Kind::signal);
        const int more = game.book(charge(law::Kind::seatBelt), 0);
        require(!game.police.chase && std::ranges::count(game.police.stop->records, more) == 1 &&
                    log.rows("pursuit_begin").size() == 1,
                "a violation during the stop joins its case and starts no pursuit");
        require(answerStop(game, 60) && log.rows("pursuit_overlap").empty(),
                "never a pursuit beside the stop");
    }
}

// The story after the stop and the identification (pursuitDirector.ts storyFor to endStory, B8): which story
// each disposal tells, what follows it, that スキップ changes nothing of the case, the points of its last
// panel, the arrest screen of a ひき逃げ and the story held with the tick.
void checkStoryFlow(const Catalog& catalog) {
    using Status = Ticket::Status;
    const auto city = straightRoad();
    constexpr float dt = 1.f / Game::frequency;
    const auto run = [&](Game& game, float seconds) {
        for (int tick = 0; tick < int(seconds * Game::frequency); ++tick)
            game.update(dt);
    };
    const auto put = [](Game& game, Police::Kind kind, float offsetM) {
        const Traffic::Player player{game.driver.car, game.driver.speed};
        const auto unit = game.police.placeNear({*game.city, game.traffic, player, game.seconds}, kind,
                                                offsetM, false, game.driver.layer);
        require(unit.has_value(), "the fixture: a unit put on the player's lane");
        return *unit;
    };
    // On the road, the rules and the police on, a patrol 30 m behind.
    const auto onRoad = [&](Game& game) {
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.prefs.traffic = false;
        game.traffic.clearAmbient();
        game.driver.belt = true;
        game.police.enabled = true;
        put(game, Police::Kind::patrol, -30);
    };
    // A unit behind sees `kind`, the car stands on the handbrake (or fled and gave up): the stop is answered
    // with its first answers up to the step that disposes of the case.
    const auto disposeOf = [&](Game& game, law::Kind kind, bool flee) {
        const int id = game.book(charge(kind), 0);
        game.keys.handbrake = true;
        if (flee) {
            game.police.advance(game, 1);
            game.police.end(game, End::gaveUp);
        }
        for (int tick = 0; tick < 60 * Game::frequency; ++tick) {
            const auto* step = game.police.dialogue();
            if (step && step->id == StepId::dispose)
                return id;
            if (game.screen == Screen::Replay) {
                game.action(Action::Back);
                continue;
            }
            if (step)
                game.action(Action::Accept);
            game.update(dt);
        }
        require(false, "the fixture: the talk reached the disposal");
        return id;
    };
    const auto atDispose = [&](Game& game, law::Kind kind, bool flee = false) {
        onRoad(game);
        return disposeOf(game, kind, flee);
    };
    // Got away with `kind`: the wait for the identification runs, the patrol back on its rounds.
    const auto gotAway = [&](Game& game, law::Kind kind) {
        onRoad(game);
        const int id = game.book(charge(kind), 0);
        game.police.end(game, End::escaped);
        require(game.police.identify && !game.police.chase && game.ticket(id)->status == Status::Notice,
                "the fixture: got away, the record noticed");
        game.keys.handbrake = true;
        return id;
    };

    // An arrest (公務執行妨害): caught as it is disposed of, the arrest's story told while the stop waits on
    // its dispose step, the car held; at its end the stop is over and the day ends.
    {
        const LogCapture log;
        Game game(catalog, city);
        const int id = atDispose(game, law::Kind::obstruction);
        require(game.police.stop->disposal == Disposal::arrest, "the fixture: an arrest");
        game.action(Action::Accept);
        require(
            game.police.story && game.police.story->kind == StoryKind::arrest && game.police.stop &&
                game.ticket(id)->status == Status::Caught && game.police.holdCar() &&
                !game.police.dialogue() && game.police.stop->shot == Police::Shot::none,
            "Enter at the disposal: caught, the arrest's story told, the stop waiting with no shot nor talk");
        const auto begun = log.rows("story_begin");
        require(begun.size() == 1 && begun[0].value("storyKind", "") == "arrest" &&
                    begun[0].value("panels", 0) == int(game.police.story->player.panels.size()),
                "story_begin logged once with its kind and panels");
        require(!game.police.choose(game, 0),
                "the dispose step's answer is not taken again during the story");
        const size_t panels = game.police.story->player.panels.size();
        for (size_t i = 0; i + 1 < panels; ++i)
            game.action(Action::Accept);
        require(game.police.story && game.police.story->player.index == panels - 1,
                "次へ steps panel by panel");
        game.action(Action::Accept);
        require(!game.police.story && !game.police.stop && game.screen == Screen::DayEnd &&
                    log.rows("day_end").size() == 1 && log.rows("stop_end").size() == 1,
                "past the last panel the stop ends and the day ends (1 日の終わり), once");
    }

    // A story left to run out by itself comes to the same end, once: the day's for an arrest, the arrest
    // screen for a ひき逃げ, caught at the stop or named after a getaway.
    const auto runsOut = [&](Game& game) {
        require(game.police.story.has_value(), "the fixture: a story told");
        for (int tick = 0; tick < 120 * Game::frequency && game.police.story; ++tick)
            game.update(dt);
        const auto shown = game.screen;
        run(game, 2);
        require(!game.police.story && !game.police.stop && game.screen == shown,
                "the story runs out, and the screen it opens stays");
    };
    {
        const LogCapture log;
        Game game(catalog, city);
        atDispose(game, law::Kind::obstruction);
        game.action(Action::Accept);
        runsOut(game);
        require(game.screen == Screen::DayEnd && log.rows("day_end").size() == 1 &&
                    log.rows("arrest_shown").empty(),
                "an arrest's story run out: 1 日の終わり, day_end once");
    }
    for (const bool later : {false, true}) {
        const LogCapture log;
        Game game(catalog, city);
        if (later) {
            gotAway(game, law::Kind::hitAndRun);
            game.police.identifyNow();
            run(game, .05f);
        } else {
            atDispose(game, law::Kind::hitAndRun);
            game.action(Action::Accept);
        }
        runsOut(game);
        require(game.screen == Screen::Arrest && game.arrestLater == later &&
                    log.rows("arrest_shown").size() == 1 && log.rows("day_end").empty(),
                "a ひき逃げ's story run out: the arrest screen, arrest_shown once and no day_end yet");
        game.action(Action::Accept);
        require(game.screen == Screen::DayEnd && log.rows("day_end").size() == 1, "then the day's end, once");
        game.action(Action::NextDay);
        require(game.screen == Screen::Title, "and the next day");
    }

    // スキップ: the same case caught, the same points, the same end, as one read to the end.
    {
        const LogCapture log;
        Game read(catalog, city), skipped(catalog, city);
        atDispose(read, law::Kind::obstruction);
        atDispose(skipped, law::Kind::obstruction);
        read.action(Action::Accept);
        skipped.action(Action::Accept);
        require(answerStop(read, 60), "the fixture: read to the end");
        skipped.action(Action::Back);
        require(!skipped.police.story && !skipped.police.stop && skipped.screen == read.screen &&
                    skipped.record.points == read.record.points && skipped.uncaught() == read.uncaught(),
                "skipped (Esc), the case comes to the same: caught, the same points, the day ended");
        skipped.action(Action::Back);
        require(log.rows("day_end").size() == 2 && log.rows("stop_end").size() == 2,
                "and its end comes once (Esc again does nothing more)");
    }

    // A 赤切符 (a red run, fled): the ticket taken, the summons's story, then back on the road; a 任意同行
    // (unlicensed): its story, then back on the road. Neither makes the news at stage 1 or none; no Y panel.
    {
        Game game(catalog, city);
        atDispose(game, law::Kind::signal, true);
        require(game.police.stop->disposal == Disposal::red, "the fixture: a 赤切符");
        game.action(Action::Accept);
        require(game.screen == Screen::Ticket && !game.police.story, "the ticket first");
        game.action(Action::Accept);
        require(game.police.story && game.police.story->kind == StoryKind::redSummons && game.police.stop,
                "taken, the summons's story");
        const auto& panels = game.police.story->player.panels;
        require(std::ranges::none_of(panels, [](const Panel& p) { return p.art == Art::yFeed; }),
                "no Y panel (the Mac has no Y)");
        game.action(Action::Back);
        require(!game.police.story && !game.police.stop && game.screen == Screen::Road &&
                    !game.police.enforcing(),
                "at its end the stop is over and the drive goes on");
    }
    {
        Game game(catalog, city);
        atDispose(game, law::Kind::unlicensed);
        require(game.police.stop->disposal == Disposal::voluntary, "the fixture: a 任意同行");
        game.action(Action::Accept);
        require(game.police.story && game.police.story->kind == StoryKind::voluntary, "the 任意同行's story");
        const auto& panels = game.police.story->player.panels;
        require(std::ranges::none_of(panels, [](const Panel& p) { return p.art == Art::tvNews; }),
                "no news for a stop that was no chase and no grave case");
        game.action(Action::Back);
        require(!game.police.stop && game.screen == Screen::Road, "then back on the road");
    }

    // A ひき逃げ in the case: the arrest's story, then the arrest screen (taglineCaught), which takes
    // 今日の運転を終える alone; then the day's end, and 翌日へ clears the police.
    {
        const LogCapture log;
        Game game(catalog, city);
        atDispose(game, law::Kind::hitAndRun);
        game.action(Action::Accept);
        const auto& panels = game.police.story->player.panels;
        require(std::ranges::any_of(panels, [](const Panel& p) { return p.art == Art::tvNews; }),
                "a ひき逃げ makes the news");
        game.action(Action::Back);
        require(game.screen == Screen::Arrest && !game.arrestLater && log.rows("arrest_shown").size() == 1,
                "the story over, the arrest screen");
        for (const auto refused : {Action::Back, Action::Pause, Action::Nav, Action::Title, Action::Warp,
                                   Action::Reset, Action::Door})
            game.action(refused);
        require(game.screen == Screen::Arrest, "nothing but its button leaves the arrest screen");
        game.action(Action::Accept);
        require(game.screen == Screen::DayEnd, "Enter (今日の運転を終える): the day's end");
        game.action(Action::NextDay);
        require(game.screen == Screen::Title && game.police.units.empty() && !game.police.stop &&
                    !game.police.story && !game.police.chase,
                "翌日へ: the title, every unit, the stop and the story gone");
    }

    // Got away with a ひき逃げ and named: the later arrest's story, then the arrest screen as named later
    // (taglineLater), not the day's end at once.
    {
        const LogCapture log;
        Game game(catalog, city);
        const int id = gotAway(game, law::Kind::hitAndRun);
        game.police.identifyNow();
        run(game, .05f);
        require(game.police.story && game.police.story->kind == StoryKind::laterArrest &&
                    game.ticket(id)->status == Status::Caught,
                "named: caught, and the later arrest's story");
        game.action(Action::Back);
        const auto shown = log.rows("arrest_shown");
        require(game.screen == Screen::Arrest && game.arrestLater && shown.size() == 1 &&
                    shown[0].value("later", false) && log.rows("day_end").empty(),
                "its end shows the arrest screen as named later, the day not ended yet");
        game.action(Action::NextDay);
        require(game.screen == Screen::DayEnd && log.rows("day_end").size() == 1,
                "今日の運転を終える ends the day, once");
    }

    // The police not done with another case as an arrest ends the day (the world is held there, so they never
    // would be): 翌日へ still leaves for the title, with everything of theirs gone.
    const auto leavesDayEnd = [&](Game& game) {
        require(game.screen == Screen::DayEnd && game.police.enforcing(),
                "the fixture: the day ended with the police not done");
        game.action(Action::Title);
        require(game.screen == Screen::DayEnd, "1 日の終わり is left by its own buttons alone");
        game.action(Action::NextDay);
        require(game.screen == Screen::Title && !game.police.enforcing() && game.police.units.empty() &&
                    !game.police.identify,
                "翌日へ is not refused over 1 日の終わり, and clears the police");
    };
    {
        Game game(catalog, city);
        gotAway(game, law::Kind::signal);
        disposeOf(game, law::Kind::obstruction, false);
        game.action(Action::Accept);
        require(game.police.story && game.police.identify, "the fixture: an arrest, another case unnamed");
        game.action(Action::Back);
        leavesDayEnd(game);
    }
    {
        Game game(catalog, city);
        gotAway(game, law::Kind::signal);
        disposeOf(game, law::Kind::hitAndRun, false);
        game.action(Action::Accept);
        game.action(Action::Back);
        require(game.screen == Screen::Arrest, "the fixture: the arrest screen, another case unnamed");
        const auto link = parseLink("tokyo-open-drive://start?at=35.6717,139.765&name=Ginza").link;
        require(link && game.openLink(*link) == "busy" && game.screen == Screen::Arrest,
                "no link leaves the arrest screen either");
        game.action(Action::NextDay);
        leavesDayEnd(game);
    }
    {
        Game game(catalog, city);
        gotAway(game, law::Kind::obstruction);
        put(game, Police::Kind::unmarked, -12);
        game.book(charge(law::Kind::signal), 0);
        game.police.identifyNow();
        run(game, .05f);
        require(game.police.story && game.police.story->kind == StoryKind::laterArrest,
                "the fixture: named for an arrest while an unmarked car tails for another violation");
        game.action(Action::Back);
        leavesDayEnd(game);
    }

    // An unmarked car's quiet tail under a story: held with it, then the pursuit it was coming to, whose stop
    // ends the 取締り中 as any other (never a unit left pursuing with no pursuit).
    {
        const LogCapture log;
        Game game(catalog, city);
        gotAway(game, law::Kind::signal);
        const int unmarked = put(game, Police::Kind::unmarked, -12);
        const int seen = game.book(charge(law::Kind::signal), 0);
        game.police.identifyNow();
        run(game, .05f);
        require(game.police.story && game.police.story->kind == StoryKind::laterVisit &&
                    game.police.unit(unmarked)->state == Police::State::pursuing && !game.police.chase,
                "the fixture: the later visit told while an unmarked car tails");
        run(game, UNMARKED_TAIL_MS / 1000 + 2);
        require(game.police.story && log.rows("pursuit_begin").size() == 1 && game.sirens().empty() &&
                    !Police::carOf(game.traffic, *game.police.unit(unmarked))->beacons,
                "under the story its tail waits: no beacon, no siren, no pursuit");
        game.action(Action::Back);
        run(game, UNMARKED_TAIL_MS / 1000 + 1);
        require(log.rows("pursuit_begin").size() == 2 && (game.police.chase || game.police.stop),
                "the story over, the tail runs out and the pursuit begins");
        for (int tick = 0; tick < 20 * Game::frequency && !game.police.stop; ++tick)
            game.update(dt);
        require(game.police.stop && answerStop(game, 60) && game.ticket(seen)->status == Status::Caught &&
                    !game.police.enforcing(),
                "its stop tickets what it saw, and the police are done");
    }

    // The API's story over a pursuit drops it, its unit back on patrol: at the story's end nothing holds the
    // drive.
    {
        const LogCapture log;
        Game game(catalog, city);
        onRoad(game);
        game.book(charge(law::Kind::signal), 0);
        require(game.police.chase.has_value(), "the fixture: a pursuit");
        game.police.debugStory(game, StoryKind::laterVisit);
        run(game, .1f);
        require(!game.police.chase && log.rows("pursuit_overlap").size() == 1, "the story drops the pursuit");
        game.action(Action::Back);
        require(!game.police.enforcing(), "and its unit is not left pursuing with no pursuit");
    }

    // The panel stands in the HUD's place, shown or hidden: the panel with its two buttons and no toolbar,
    // in the picture and in state.toolbar's question alike.
    for (const bool hud : {true, false}) {
        const LogCapture log;
        Game game(catalog, city);
        game.setScreen(Screen::Road);
        game.prefs.hud = hud;
        game.prefs.toolbar = true;
        game.police.debugStory(game, StoryKind::laterVisit);
        Overlay ui;
        ui.draw(game, 1920, 1080);
        const auto offers = [&](Action action) {
            return std::ranges::count(ui.regions(), action, &Button::action) == 1;
        };
        require(log.rows("story_panel").size() == 1 && ui.regions().size() == 2 && offers(Action::Accept) &&
                    offers(Action::Back),
                "the story's panel is drawn with 次へ and スキップ alone, the HUD hidden or not");
        require(!toolbarVisible(game), "and no toolbar is said to be there");
        game.action(Action::Back);
        require(toolbarVisible(game) == hud, "the story over, the toolbar is back with the HUD");
    }

    // The last panel counts the points caught and the notices to come, and stamps what they come to.
    {
        Game game(catalog, city);
        game.setScreen(Screen::Road);
        game.prefs.rules = true;
        game.police.enabled = true;
        const int id = game.book(charge(law::Kind::signal), 0);
        game.tickets.back().status = Status::Notice;
        const int notice = game.ticket(id)->points;
        const auto& first = SUSPENSION_STEPS[0];
        game.record.points = int(first[0].from) - notice;
        game.police.debugStory(game, StoryKind::arrest);
        const auto& told = *game.police.story;
        const auto expected = stampOf(decideSanction(int(first[0].from), 0), int(first[0].from));
        require(told.points == int(first[0].from) && told.words.stamp.stamp == expected.stamp &&
                    told.player.panels.back().caption == Key::story_end_suspension,
                "caught + noticed points at the first step: the last panel stamps the suspension");
        require(std::ranges::any_of(told.player.panels, [](const Panel& p) { return p.art == Art::tvNews; }),
                "the API's story is stage 3: the news");
        // Held with the tick: paused, the panel does not run.
        run(game, 1);
        const double t = game.police.story->player.t;
        game.action(Action::Pause);
        require(game.screen == Screen::Paused, "the fixture: paused (focus lost)");
        run(game, 2);
        require(game.police.story->player.t == t, "paused, the story holds");
        game.action(Action::Resume);
        run(game, 1);
        require(game.police.story->player.t > t, "resumed, it runs again");
        game.action(Action::Back);
        require(!game.police.story && game.screen == Screen::Road, "the API's story is followed by nothing");
        game.record.points = int(SUSPENSION_REVOKE[0]);
        game.tickets.back().status = Status::Caught;
        game.police.debugStory(game, StoryKind::redSummons);
        require(game.police.story->words.stamp.stamp == text::story_art_revoked &&
                    game.police.story->player.panels.back().caption == Key::story_end_revocation,
                "at the revocation threshold the stamp is 取消");
    }
}

} // namespace

bool answerStop(Game& game, float seconds) {
    constexpr float dt = 1.f / Game::frequency;
    for (int tick = 0; tick < int(seconds * Game::frequency) && (game.police.stop || game.police.story);
         ++tick) {
        if (game.screen == Screen::Ticket || game.screen == Screen::Replay) {
            game.action(game.screen == Screen::Ticket ? Action::Accept : Action::Back);
            continue;
        }
        // The story after a 赤切符, a 任意同行 or an arrest: 次へ through it (the stop ends with it).
        if (game.police.story) {
            game.action(Action::Accept);
            continue;
        }
        if (game.police.dialogue())
            game.action(Action::Accept);
        game.update(dt);
    }
    return !game.police.stop;
}

void checkPursuit(const Catalog& catalog) {
    checkPullOver();
    checkEscalation();
    checkLaw();
    checkStory();
    checkDialogue();
    checkSightAndHeli();
    checkTexts();
    checkLedger(catalog);
    checkUnitCars(catalog);
    checkPatrols(catalog);
    checkPatrolsInTraffic(catalog);
    checkChase(catalog);
    checkStopSite();
    checkStopScene(catalog);
    checkStoryFlow(catalog);
    checkStoryArt();
    checkSiren();
    checkManhunt(catalog);
}
