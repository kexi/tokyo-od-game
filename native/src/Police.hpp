#pragma once
// 警察 (item ③), the units on the road: the patrols that come by (白黒のパトカー, 覆面パトカー and 白バイ),
// cruise from street to street and go off duty far from the player (src/game/policePatrol.ts and main.ts
// updatePolice). Their cars are Traffic::Driver of the traffic's pool marked official, so contacts,
// spacing and the overtaking law see them as any car; this class decides where they go and when their
// beacons flash. The pursuit after a violation it saw, its 緊急配備 and radio, how it ends and the driver
// identified after a getaway are run here too (pursuitDirector.ts, PoliceChase.cpp), stage 3's helicopter
// and 検問 (PoliceScene.cpp), and the roadside stop's scene: the guide, the officer walking up, the three
// shots and the talk at the window (PoliceStop.cpp; knowledge/mac-police.md).
#include "Data.hpp"
#include "Pursuit.hpp"
#include "PursuitScene.hpp"
#include "Traffic.hpp"
#include <optional>

namespace tokyo {
struct Game;
struct Speech;
class Police {
  public:
    enum class Kind { patrol, unmarked, shirobai };
    // policePatrol.ts PatrolState. B3 runs cruising (and leaving) only.
    enum class State { cruising, pursuing, ticketing, leaving };
    struct Unit {
        // The Traffic::Driver::id of its car.
        int car = 0;
        Kind kind = Kind::patrol;
        State state = State::cruising;
        // Beacons on whatever the state (the API's lights, for captures).
        bool forceLights = false;
        // Run by the pursuit's director (policePatrol.ts managed), and whether its car has a route to drive.
        bool managed = false;
        // Game seconds: when the beacon comes on in a pursuit, the last loudspeaker call, when it was sent
        // off after a stop and until when it drives on as leaving.
        float lightsAt = 0, lastCallout = -1e9f;
        std::optional<float> releasedAt;
        float leaveUntil = 0;
        // Where a managed unit heads (the car, or where it was last seen), and the level of the road it is
        // on there (Road::layer: the deck, the street, an underpass).
        std::optional<Point> target;
        int targetLayer = 0;
        // The street's middle a cruising unit patrols to (policePatrol.ts cruiseTarget).
        std::optional<Point> cruiseTarget;
        // A new survey emptied its route: plan to cruiseTarget again before drawing another.
        bool replan = false;
        // Where it planned again after standing BLOCKED_GIVE_UP s (autoDriver.ts rerouted): standing that
        // long once more within its own length of it, it goes off duty.
        std::optional<Point> stuckAt;
        // Seconds stood since it last moved or planned, but for the time a light that is not green held it
        // (autoDriver.ts blockedFor counts a leader it may not pass, never the red), and the
        // Traffic::Driver::wait it was counted up to.
        float blockedFor = 0, countedWait = 0;
        // Game seconds before which it plans no route: a plan that failed while it may not go (in the
        // player's view or held by the player's car) leaves it as it was, and an arrived or parked car
        // would otherwise ask again every step.
        float retryAt = 0;
        // The ledger's ids of what it saw and will ticket.
        vector<int> seen;
        // Game seconds before which a pursuing unit plans no new way to the car (CHASE_REPLAN.everyMs),
        // and before which a touch of the player's car counts as the same contact (CONTACT_COOLDOWN_MS).
        float chaseAt = 0, touchedUntil = -1e9f;
        // The goal its last way to the car was planned for, and whether that way stops short of it by more
        // than STOP_GAP_M (the car stands off the roads: under a viaduct, in a yard). Reset with chaseAt.
        std::optional<Point> chaseGoal;
        bool chaseShort = false;
    };
    // pursuitDirector.ts Chase: the unit that called the car over (lead) and every unit on it, the stages,
    // how the driver drives while chased, and where the car was last seen. Logs under `span` (pursuit).
    struct Chase {
        int lead = 0;
        vector<int> unitIds;
        pursuit::Escalation esc;
        pursuit::ChaseConduct conduct;
        // main.ts startPursuit made the first call.
        int calls = 1;
        // Where the car was last seen and the level of its road then (Driver::layer).
        Point lastSeen;
        int lastSeenLayer = 0;
        // A unit is within LOST_M: what the car does now is seen (and joins the case).
        bool inSight = true;
        // A 第67条 stop (the unit saw the car driven while the licence is suspended) and its 停止命令違反.
        bool article67 = false, ignoredBooked = false;
        // Game seconds of the last 信号無視 and 速度超過 booked (what 危険運転致傷 reads) and of the hits on
        // a unit (RAM.again).
        std::optional<float> lastRedAt, lastSpeedingAt;
        vector<float> hits;
        // The radio's lines waiting to be said (filled in), at most one every RADIO_GAP_S, and the game
        // seconds of the last one said.
        vector<string> radio;
        float radioAt = -1e9f;
        // Whether the helicopter on station sees the car, asked every HELI_SIGHT_MS (game seconds of the last
        // asking), and whether driving at the 検問's officer was booked (once a pursuit).
        bool heliSees = false, officerCharged = false;
        float heliCheckAt = -1e9f;
        Trace span;
    };
    // The 検問 set up ahead at stage 3 (pursuitDirector.ts setCheckpoint, pursuitScene.ts Checkpoint), in the
    // world's coordinates, so it stays put across a new survey. Its pieces' heights are read once, as it is
    // set up; the patrol car across the lane is a unit of the pursuit (`unit`, 0 when its spot was taken).
    struct Checkpoint {
        pursuit::CheckpointSite site;
        pursuit::Dress dress = pursuit::Dress::traffic;
        vector<pursuit::CheckpointPiece> pieces;
        vector<float> heights;
        float officerHeight = 0;
        // Metres along the streets from the car when it was set up, and the game seconds then (the officer's
        // wave runs from there).
        float aheadM = 0, placedAt = 0;
        int unit = 0;
    };
    // The officer of the roadside stop (pursuitScene.ts StopOfficer), in the world's coordinates: out of
    // the patrol car's driver door (the 白バイ's side), along the car's right to its window, and back.
    struct Officer {
        enum class State { gone, walk, stand, back };
        State state = State::gone;
        // The 白バイ's rider (police_rider.glb) or an officer on foot in `dress`.
        bool rider = false;
        pursuit::Dress dress = pursuit::Dress::patrol;
        Point from, to, at;
        // Metres walked of `length`, the heading it walks or stands at (a model's yaw), the heading it
        // turns to at the window, and its walk cycle (rad).
        float walked = 0, length = 0, yaw = 0, faceYaw = 0, phase = 0;
    };
    // The camera shots of the stop (pursuitScene.ts Shot).
    enum class Shot { none, patrol, walk, window };
    // What the stop waits for at the window: the ticket being taken (Screen::Ticket), the moment's replay.
    enum class Wait { none, ticket, clip };
    // The roadside stop (pursuitDirector.ts Stop, beginStop to endStop): the unit behind the car, the case
    // and what it comes to, how the car was stopped, the seconds since it began, the talk at the window and
    // the officer. Logs under `span`.
    struct Stop {
        int unit = 0;
        bool rider = false;
        pursuit::End end = pursuit::End::pulledOver;
        bool fled = false;
        int stage = 0;
        vector<int> records;
        pursuit::Disposal disposal = pursuit::Disposal::blue;
        pursuit::PullOverVerdict verdict;
        float t = 0;
        vector<pursuit::DialogueStep> steps;
        size_t at = 0;
        bool windowOpened = false, started = false, farewell = false;
        Wait waiting = Wait::none;
        // Seconds into the farewell, and the stop's t when the farewell line was said (its answer is taken
        // as given FAREWELL_WAIT_S later).
        float farewellT = 0;
        std::optional<float> farewellAskedT;
        Officer officer;
        Shot shot = Shot::none;
        // The stop's t when the shot was cut to (the patrol shot backs off from then).
        float shotAt = 0;
        // What is on the dialogue panel: who speaks and the line (empty while none shows).
        string speaker, line;
        Trace span;
    };
    // After a getaway (pursuitDirector.ts Identify): the seconds of play until the plate and the town's
    // cameras name the driver, the case's records, the stage it reached and the pursuit's span the
    // identification closes.
    struct Identify {
        double left = 0;
        vector<int> records;
        int stage = 1;
        Trace span;
    };
    // A siren heard now (spatialAudio.ts siren for a unit pursuing with its lights on, or a vehicle called to
    // an accident): the unit (0 for a called one), how far from the listener, its level (sirenGain), where it
    // sounds from (-1 left to 1 right of where the camera looks), its Doppler factor, the pitch heard
    // (sirenHz or ambulanceHz × doppler) and whose tone it is.
    struct Siren {
        int unit = 0;
        float distance = 0, gain = 0, pan = 0, doppler = 1, hz = 0;
        pursuit::SirenTone tone = pursuit::SirenTone::police;
    };
    // ひき逃げ (emergency.ts pursuit): a patrol car sent after a driver who left someone hurt without calling
    // 119, apart from the pursuit after a violation a unit saw. The unit (0 while none could be sent), the
    // game seconds it began and those a unit may be tried again at, and how long it has had the driver.
    // Logs under the accident's span.
    struct HitAndRun {
        int unit = 0;
        float startedAt = 0, sendAt = 0, closeFor = 0;
        // The spots asked so far for a car to take over from a unit gone a long way round, one a step, and
        // what the round's steps came to (police_spawn_missed, logged once a round). Narrow, to fill the 8
        // bytes before the span: wider, they put Game's parked 8 bytes off its alignment.
        uint16_t asked = 0, tries = 0;
        int askingUs = 0;
        Trace span;
    };
    // What follows a story's last panel (pursuitDirector.ts storyFor's onDone): the stop ended, then the
    // day's end or the arrest screen (ひき逃げ, `later` after a getaway), or nothing (the API's story).
    enum class Then { nothing, endStop, endStopDayEnd, endStopArrest, dayEnd, arrest, arrestLater };
    // A story being told (pursuitDirector.ts Story): its panels and the player through them, the words the
    // pictures and captions show, the points the last panel counts, what follows it and its span (story,
    // under the stop's or the pursuit's).
    struct Story {
        pursuit::StoryPlayer player{{}};
        pursuit::StoryKind kind = pursuit::StoryKind::redSummons;
        pursuit::StoryWords words;
        int points = 0;
        Then then = Then::nothing;
        Trace span;
    };
    std::optional<Chase> chase;
    std::optional<Stop> stop;
    std::optional<Story> story;
    std::optional<HitAndRun> hitAndRun;
    std::optional<Checkpoint> checkpoint;
    // The police helicopter: called in at stage 3, it outlives the pursuit while it flies off.
    pursuit::Heli heli;
    std::optional<Identify> identify;
    // The police radio's panel (pursuitScene.ts radio): its latest RADIO_LINES lines, and the game seconds
    // it is cleared at after the pursuit ended (RADIO_CLEAR_MS).
    vector<string> radioLines;
    std::optional<float> radioClearAt;
    // How the last pursuit ended (state police.lastEnd).
    std::optional<pursuit::End> lastEnd;
    // The pull-over guide while the pursuit is on (pursuitDirector.ts updateGuide), empty when none shows.
    vector<pursuit::GuideStep> guide;
    // Patrols come by (spawn on their own). Off for a new Game: the tests that build one keep their
    // traffic as it was; the desktop turns it on, the API with configure police.
    bool enabled = false;
    vector<Unit> units;

    // What the units need of the game each traffic step.
    struct World {
        const City& city;
        Traffic& traffic;
        const Traffic::Player& user;
        float seconds;
    };
    // Before the traffic moves (Game::tick): the units due come, those far or stuck go, the arrived plan
    // on. One route planned a step for the units on the road; a step a patrol is due tries up to
    // SPAWN_TRIES spots instead (main.ts spawnPatrol's tries in one frame).
    void update(const World& world);
    // A unit of `kind` on the player's lane `offsetM` ahead (behind when negative), routed the player's
    // way; its id, none when the spot is taken or off the streets. `layer`: the player's (Driver::layer),
    // so a unit asked for on a deck or in a cutting is put on that road, not on the street over or under
    // it; none looks for the street first (Graph::locate's preferGround).
    std::optional<int> placeNear(const World& world, Kind kind, float offsetM, bool lights,
                                 std::optional<int> layer = {});
    // Every unit and its car gone (logged police_off_duty with `reason`).
    void clear(Traffic& traffic, const char* reason);
    // The API's clear and configure police=false: cleared, and a ひき逃げ chased until then is booked all the
    // same (Game::flee has it so with no police): caught on the spot with the police off, else uncaught.
    void callOff(Game& game);
    // A new survey numbered its roads afresh: every unit plans again from where it stands, to the street
    // it was heading for. A pursuit holds its stop check meanwhile (holdStop).
    void cityChanged(Traffic& traffic);

    // ---- the pursuit and the stop (PoliceChase.cpp, pursuitDirector.ts)
    // The police deal with the player (pursuitEscalation.ts isEnforcing): 移動, 復帰 and the like wait.
    // The wait for the identification after a getaway counts (pursuitDirector.ts busy).
    bool enforcing() const;
    // A unit, the pursuit or the stop deals with the car now (enforcing without the identification's
    // wait): what the Mac's own refusals (the autopilot, the taxi, 自宅へ, 車・歩行者) wait for.
    bool dealing() const;
    // The sirens sounding (pursuing units past their quiet tail), nearest first, heard at `listener` moving
    // `velocity` (m/s) with the camera looking along `facing`.
    vector<Siren> sirens(const Traffic& traffic, Point listener, Point facing, Point velocity,
                         float now) const;
    // The car is held where it stopped (pursuitDirector.ts holdCar): the stop and the story.
    bool holdCar() const { return stop.has_value() || story.has_value(); }

    // ---- ひき逃げ (Emergency.cpp; emergency.ts startPursuit, updatePursuit, pursuitDirector.ts
    // hitAndRunArrest)
    void startHitAndRun(Game& game, const Trace& span);
    // One step: the patrol car sent (another nearer by road once its way has grown long), near the driver for
    // CATCH_S (the arrest) or IDENTIFIED_AFTER_MS gone
    // (the arrest later); either closes the accident.
    void updateHitAndRun(Game& game, float dt);
    // The API's configure rules=false during the chase: as with the rules off from the start (Game::flee),
    // nobody follows and nothing is booked, and the ambulance still comes (main.ts refuses ゴッドモード then,
    // as the Mac's own 判定 is refused).
    void waiveHitAndRun(Game& game);
    // The API's warp: the accident is over as the car is put elsewhere, and a ひき逃げ chased until then
    // stays on the record, caught by nobody (as callOff's with the police still on).
    void leaveHitAndRun(Game& game);
    // The siren heard at `listener` from `source` heading `facing` at `speed`, `t` seconds into its sounding
    // (sirens' part for one car; an ambulance's too).
    static Siren sirenOf(Point source, Point sourceVelocity, double t, pursuit::SirenTone tone,
                         Point listener, Point facing, Point velocity);

    // ---- the story (pursuitDirector.ts storyFor to endStory)
    // 次へ (Enter, the button): the next panel, or the end of the story; false when none is told.
    bool storyNext(Game& game);
    // スキップ (Esc, the button): the story ends now, its consequences all the same; false when none is told.
    bool skip(Game& game);
    // The API's story (pursuitDirector.ts debugStory): `kind` with the last DEBUG_STORY_RECORDS records at
    // stage 3, nothing following it (no day's end nor arrest screen).
    void debugStory(Game& game, pursuit::StoryKind kind);
    // The current panel's caption (captionOf), empty while none is told.
    string storyCaption() const;
    static const char* name(pursuit::StoryKind kind);
    static std::optional<pursuit::StoryKind> storyNamed(const string& text);

    // ---- the roadside stop's scene (PoliceStop.cpp)
    // main.ts stopSite: where `car` stands for the officer's judging of the stop (trafficStop.ts).
    static pursuit::StopSite stopSite(const City& city, const Pose& car, RuleClock at);
    // The ticket of the stop was taken (Game::closeTicket, after it cited the records): the talk goes on.
    void ticketTaken(Game& game);
    // The span a stop waiting for its ticket logs under (the ticket's citing joins it), null when none waits.
    const Trace* ticketSpan() const;
    // The step of the talk at the window whose choices show now; null while none does (the shots before
    // the window, the ticket or the replay up, the farewell).
    const pursuit::DialogueStep* dialogue() const;
    // The record whose picture the offence step shows between its line and its answers (pursuitDirector.ts
    // showStep's snapshot): the first of the case's with one kept, none on any other step or without one.
    std::optional<int> offenceShot(const Game& game) const;
    // The driver's answer: the `option`-th choice of the step showing (pursuitScene.ts choose). False when
    // none shows or it has no such choice.
    bool choose(Game& game, int option);
    // Enter: the story's next panel, else the first choice (pursuitDirector.ts primary, choosePrimary).
    bool primary(Game& game) { return story ? storyNext(game) : choose(game, 0); }
    // The stop's shot as the camera (pursuitScene.ts placeCamera), none when the chase camera goes on.
    std::optional<Camera> shotCamera(const Game& game) const;
    // Where the stop's officer at `p` stands (m up): on the street and a street bridge the walkway's height
    // (Game::footHeight); with the car on a road at its own level (a deck, a cutting, a tunnel), that road's
    // pavement on the car's layer, or the car's own height where the officer is off it.
    static float officerHeight(const Game& game, Point p);
    // The stop's phase for the API: the patrol shot, the walk, the window, the farewell.
    pursuit::Phase phase() const;
    static const char* name(Shot shot);
    static const char* name(Officer::State state);
    static const char* name(pursuit::Phase phase);
    static const char* name(pursuit::StepId step);
    static const char* name(pursuit::Choice choice);
    static const char* name(pursuit::Issue issue);
    // A choice's words on its button (CHOICE_KEY, whose pairs and order PursuitRules.cmake checks).
    static std::string_view label(pursuit::Choice choice);
    // The helicopter's rotor heard at `listener` (`listenerY` m up) moving `velocity` with the camera along
    // `facing` (a siren's fields, unit 0), none while it is away.
    std::optional<Siren> rotor(Point listener, float listenerY, Point facing, Point velocity) const;
    // Stage 3 in the frame: the helicopter, the searchlight's pool on the street at night, the 検問's pieces
    // and its officer (the patrol car across the lane is drawn with the traffic).
    void render(Frame& frame, const Game& game) const;
    // Whether the pursuit is at night (main.ts night: the night factor past PURSUIT_NIGHT_FACTOR).
    static bool night(const Game& game);
    // Whether nothing stands between a helicopter at `from` and the player's car (main.ts lineOfSight:
    // buildings, a roof over the car).
    static bool heliSight(const Game& game, pursuit::Air from);
    // main.ts book's police part for the record `id` just committed: an accident's is caught by the
    // accident (and joins a case on), one the pursuit or the stop sees joins the case, one a unit sees
    // starts a pursuit; else it stays uncaught. Says which in the subtitle.
    void booked(Game& game, int id, bool accident);
    // Every step after update: the units' lights and calls, the pursuit, the stop. `dt`: the traffic
    // step's seconds (the escalation's clock, held with the game).
    void direct(Game& game, float dt);
    // The car was put down, or the town is loading under it: a stop is not judged for `seconds`, as a car
    // the game holds has not stopped for the police (pursuitEscalation.ts holdStop).
    void holdStop(double seconds);
    // A stop not judged for this long after the town was put under the car: the Mac's own (the Web's
    // town streams in under a car that keeps driving, the Mac's stops it, Driving.cpp movement).
    static constexpr double reloadHoldS = 2;
    // The player's car struck the unit's car (main.ts collision drain → pursuitDirector.onUnitHit).
    void unitHit(Game& game, int unit, const pursuit::UnitImpact& impact);
    // Any accident (pursuitDirector.onCrash), and a person hurt in it (onInjury): in a pursuit,
    // 過失運転致傷 or 危険運転致傷 with the accident's records `accident` (the injury's `injury`).
    void crashed(float now);
    void injured(Game& game, float kmh, int injury, std::span<const int> accident);
    // The API's police op: a unit that sees the car witnesses `kind` (none: no unit sees it); the pursuit
    // jumped on as if fleeing `seconds` (pursuitDirector.debugAdvance); the pursuit ended now `end`.
    std::optional<int> witness(Game& game, law::Kind kind);
    bool advance(Game& game, double seconds);
    bool end(Game& game, pursuit::End end);
    // The identification's wait run out now (pursuitDirector.debugIdentifyNow): it settles on the next
    // step. False when no identification waits.
    bool identifyNow();
    static const char* name(pursuit::End end);
    static std::optional<pursuit::End> endNamed(const string& text);
    static const char* name(pursuit::Disposal disposal);
    const Unit* unit(int id) const;
    Unit* unit(int id);
    // The car of a unit, null when the traffic lost it.
    static Traffic::Driver* carOf(Traffic& traffic, const Unit& unit);
    static const Traffic::Driver* carOf(const Traffic& traffic, const Unit& unit);
    // The route to `goal` installed on the car; false when it stops short of the goal, is blocked or
    // is too short to drive (AutoDriver.plan's answer).
    static bool planTo(const World& world, Traffic::Driver& car, Point goal);
    // The kind for a draw in [0, 1) (policePatrol.ts patrolKind).
    static Kind kindFor(float draw);
    static const char* name(Kind kind);
    static const char* name(State state);
    static const char* model(Kind kind);
    static std::optional<Kind> kindNamed(const string& text);

  private:
    // Metres the goal of a pursuing unit may drift and still be the goal its last way was planned for. The
    // Mac's own (the Web asks its worker every CHASE_REPLAN.everyMs whatever the goal did). Why not 0: a car
    // held on the handbrake settles by millimetres, and each would buy a plan.
    static constexpr float chaseGoalStillM = .5f;
    // Seconds before the ひき逃げ's patrol car is tried again when no spot took it. The Mac's own.
    static constexpr float sendAgainS = 3;
    // Seconds one sent has before another may take over from it, and what part of its way left the other's
    // must come under (updateHitAndRun): at half, two about as far never take turns.
    static constexpr float takeOverS = 5, takeOverPart = .5f;
    // And how long the queue behind the driver holds it before its officers walk the rest (updateHitAndRun).
    static constexpr float heldUpS = 5;
    // Metres of its own road a unit is sent along (placeNear, driveAlong): the Mac's, as the town's cars'
    // (Traffic::spawn); the Web's patrol never drives a road it did not plan.
    static constexpr float followM = 450;
    // The police's own draws, apart from Traffic::sequence so a unit never moves the town's cars.
    uint32_t sequence = 0;
    // When the next patrol is due (game seconds); none until the first update after enabling.
    std::optional<float> dueAt;
    // Game seconds of the player's last accident (pursuitDirector.ts lastCrashAt): a stop right after one
    // is a crash stop.
    float lastCrashAt = -1e9f;
    // Game seconds of the last deliberate ram (unitHit): the accident Game::contacts books on the same step
    // writes toast.rammed after its own line, which would otherwise replace it at once.
    std::optional<float> rammedAt;
    uint32_t draw() { return hash32(++sequence + 0x9e3779b9u); }
    // A patrol of `kind` on one of SPAWN_TRIES spots; none when every spot was taken or had no route
    // (logged police_spawn_missed with the time the tries took).
    std::optional<int> spawnPatrol(const World& world, Kind kind);
    // The ひき逃げ's patrol car, on a street the roads lead from to the player: of `probes` ways on the
    // streets from CHASE_FROM_M's distance on out to SPAWN.nearM, nearest first past the first `skip`, the
    // one with the shortest route; no id when no spot is clear and has one shorter than `under` m, which
    // sendChaser logs (police_spawn_missed).
    struct Sent {
        std::optional<int> id;
        int tries = 0;
        size_t streets = 0;
        long long durationUs = 0;
    };
    Sent sendAfter(const World& world, float under, int skip, int probes);
    // The Mac's own: each asks for a synchronous plan. Six at once took under 3 ms at the scene, but up to
    // 19 ms for a driver gone down one-way streets, so a car taking over is asked for one a step.
    static constexpr int sendProbes = 6;
    // A street to patrol toward and the route there; false when none can be planned. `logged` false
    // leaves police_route to the caller (a spawn's candidate that may not come).
    bool cruise(const World& world, Unit& unit, Traffic::Driver& car, bool logged = true);
    // followed: the route is the unit's own road ahead (driveAlong), not a way to a street to patrol to.
    static void logRoute(const Unit& unit, const Traffic::Driver& car, bool planned, long long durationUs,
                         bool followed = false);
    // The road ahead of the car on `layer`, `metres` long at most, installed as its route (a placed unit's,
    // one with no street to patrol to on a road off the ground, or a pursuing one's with no way planned to
    // the car there); its length, 0 when none. The through
    // roads only (Graph::follow's continuous), or with anyWay the best aligned road on where they end.
    static float driveAlong(const World& world, Traffic::Driver& car, Point dir, int layer,
                            bool anyWay = false, float metres = followM);
    // The layer (Road::layer) of the road the car stands on.
    static int layerUnder(const World& world, const Traffic::Driver& car);
    bool clearAt(const World& world, Point p, Point dir, const Traffic::Driver& body) const;
    int addCar(const World& world, Kind kind, Point p, float height, float yaw);
    void offDuty(Traffic& traffic, size_t index, const char* reason);
    // How a pursuing unit's way to the car came: planned (whatever part of it can be), its own road toward
    // the car (driveAlong, off the ground), or none.
    enum class Chased { none, planned, followed };
    // A pursuing unit's way to `goal` on the road of `goalLayer` (Road::layer), planned from the road it
    // is on (AutoDriver.plan toward the car, which never gives up on a goal it cannot reach). Where none
    // can be planned on a road off the ground, its own road toward the car, ending STOP_GAP_M / 2 short
    // of it; none when the car is not along that road ahead either.
    static Chased chaseTo(const World& world, Traffic::Driver& car, Point goal, int goalLayer);
    static bool startsUnder(const World& world, const Traffic::Driver& car, int layer);
    // policePatrol.ts witness: the unit chases the car (an unmarked car tails it quietly first); whether
    // the pursuit shows now.
    bool spotted(Unit& unit, int id, float now);
    // main.ts startPursuit and pursuitDirector.begin.
    void startPursuit(Game& game, Unit& unit);
    void callout(Game& game, const Unit& unit);
    void updateChase(Game& game, float dt);
    void fleeing(Game& game);
    // pursuitDirector.ts onStage: 緊急配備 at stage 2 (backup and the radio), the helicopter and the 検問 at
    // stage 3 (PoliceScene.cpp).
    void onStage(Game& game, int stage);
    void stageThree(Game& game);
    // pursuitDirector.ts setCheckpoint: the 検問 on the way the car is going, CHECKPOINT_AHEAD along the
    // straightest streets; false when none could be set up (on a deck, a dead end, too far).
    bool setCheckpoint(Game& game);
    // The helicopter one step on, and whether it sees the car (pursuitDirector.ts update and updateChase).
    void updateHeli(Game& game, float dt);
    // pursuitDirector.ts checkOfficer: driving at the 検問's officer is 公務執行妨害, once.
    void checkOfficer(Game& game);
    // policePatrol.ts join: called in as backup, pursuing at once with lights and siren toward `target`.
    static void join(Traffic& traffic, Unit& unit, Point target, int targetLayer, float now);
    // pursuitDirector.ts updateRadio: the next line waiting, once RADIO_GAP_S is out.
    void updateRadio(Game& game);
    // A line on the radio's panel, and said (main.ts radioVoice).
    void showRadio(Game& game, string line);
    // pursuitDirector.ts updateIdentify: the wait runs while no pursuit or stop is on; at 0 the driver is
    // named, and a grave case is cited at once (laterArrest).
    void updateIdentify(Game& game, float dt);
    void finish(Game& game, pursuit::End end);
    vector<int> caseRecords() const;
    // The unit stands at the end of the nearest way the roads give to `goal`, short of it by more than
    // STOP_GAP_M and within LOST_M (updateChase says why it then counts as there).
    static bool asNearAsRoadsGo(const Unit& unit, const Traffic::Driver& body, Point goal, float gap);
    // A patrol car sent after the driver with a way under `under` m and pursuing; the one before it goes back
    // on patrol, or off the road where the player would not see it go. False when none can come.
    bool sendChaser(Game& game, float under);
    // The ひき逃げ's record, caught by the patrol (0 when the rules are off).
    static int chargeHitAndRun(Game& game);
    void hitAndRunArrest(Game& game, bool later);
    // The driver was caught another way (emergency.ts cancelPursuit): the unit back on patrol, the accident
    // closed.
    void endHitAndRun(Game& game);
    // The chase alone over, its unit back on patrol; the accident stays as it is.
    void dropHitAndRun(Game& game);
    // `elapsed`: the pursuit's seconds, how long the driver took to stop (trafficStop.ts secondsToStop).
    void beginStop(Game& game, pursuit::End end, bool fled, int stage, double elapsed, vector<int> records);
    void updateStop(Game& game, float dt);
    void endStop(Game& game);
    // pursuitDirector.ts updateGuide: the four steps of pulling over and which are done.
    void updateGuide(const Game& game);
    // pursuitDirector.ts showStep: the officer's line for the current step (said, and on the panel).
    void showStep(Game& game);
    // The ticket (blue, red) or what follows it (pursuitDirector.ts dispose); `cite` the records caught.
    void dispose(Game& game);
    void cited(Game& game);
    // The farewell: the officer walks back to the patrol car's door (pursuitDirector.ts leaveStop).
    void leaveStop(Game& game);
    // The patrol car's driver door (the 白バイ's side) on the ground (pursuitDirector.ts doorOf).
    Point doorOf(const Game& game, const Stop& s) const;
    // The officer one step on (StopOfficer.update).
    static void walkOfficer(Officer& officer, float dt);
    // The first of `records` whose moment the replay still holds (the stop's 「そのときの映像を見る」), none
    // when no moment is kept.
    static std::optional<int> clipOf(const Game& game, const vector<int>& records);
    // An officer's line from the loudspeaker of the car at `from` (main.ts officerSay): its loudness falls
    // off as spatialAudio.ts loudnessAt has it, the cabin's insulation left out (the Mac has no cabin
    // acoustics).
    static Speech loudspeaker(const Game& game, Point from, std::string_view line);
    void criminal(Game& game, const vector<int>& records, const char* why, const char* key,
                  const Trace& span);
    // The unit back on patrol (giveUp) or driving off after the ticket (release), its case dropped.
    void giveUp(Traffic& traffic, Unit& unit);
    void release(Traffic& traffic, Unit& unit, float now);
    // The unit stops where it is with its lights on (policePatrol.ts hold).
    void hold(Traffic& traffic, Unit& unit, float now);
    // pursuitDirector.ts storyFor: the story of `records` told now (the stop's shot and officer cleared),
    // logged story_begin under `parent`.
    void storyFor(Game& game, pursuit::StoryKind kind, const vector<int>& records, int stage, Then then,
                  const Trace* parent);
    void updateStory(Game& game, float dt);
    // endStory: the story gone, then what follows it.
    void endStory(Game& game);
};
} // namespace tokyo
