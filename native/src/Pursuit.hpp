#pragma once
// 警察 (item ③), the pure part: the pursuit's stages and how it ends (src/game/pursuitEscalation.ts),
// what the law makes of it (pursuitLaw.ts), the roadside stop and the talk at the window
// (trafficStop.ts), the story panels (arrestStory.ts) and the 行政処分 (sanctions.ts), the patrol's
// sight (policePatrol.ts sees) and the helicopter's station (pursuitScene.ts). Every threshold, table
// and sentence comes from those files at configure time (PursuitRules.cmake). Knows nothing of Game:
// the caller measures the world and acts on what these return (knowledge/mac-police.md).
#include "Core.hpp"
#include "LawRules.hpp"
#include "Licence.hpp"
#include "PoliceTexts.hpp"
#include "PursuitRules.hpp"
#include <cstddef>
#include <initializer_list>
#include <limits>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace tokyo::pursuit {
// The Web's Infinity: no unit, no accident, not on a street.
inline constexpr float none = std::numeric_limits<float>::infinity();

// ---------------------------------------------------------------- the case's records

// What the pursuit needs of a booked violation. The Web's `fine === null` is `criminal` here (native
// Ticket keeps fine 0 then), so its `fine !== 0` reads `criminal || fine > 0`.
struct CaseRecord {
    law::Kind kind = law::Kind::speed;
    int points = 0, fine = 0;
    bool criminal = false;
};

// ---------------------------------------------------------------- the stages (pursuitEscalation.ts)

// pulledOver: stopped near the unit without ever fleeing. gaveUp: fled, then stopped of their own
// accord. boxedIn: stopped with the accelerator down and police around. crashed: stopped right after
// an accident. checkpoint: stopped at the 検問. escaped: every unit lost it.
enum class End { pulledOver, gaveUp, boxedIn, crashed, checkpoint, escaped };

struct Input {
    double dt = 0;
    float speedKmh = 0;
    // Accelerator (0–1) pressed now.
    float throttle = 0;
    // Metres to the nearest unit of the pursuit.
    float nearestUnit = none;
    // Units within BOXED_RANGE_M of the car.
    int unitsClose = 0;
    bool heliSees = false;
    bool atCheckpoint = false;
    // Seconds since the player's last accident.
    float sinceCrash = none;
};

struct Event {
    enum class Type { fleeing, stage, end };
    Type type = Type::fleeing;
    int stage = 0;
    End end = End::pulledOver;
    bool operator==(const Event&) const = default;
};

// Times are seconds of play (the dt given), so a frame that does not run holds the clock. double:
// the ported tests sum 0.1 s steps onto the >= boundaries, which float sums miss by a step.
class Escalation {
  public:
    double elapsed = 0;
    int stage = 1;
    // Once true it stays: the driver did not stop when called.
    bool fleeing = false;
    double fledFor = 0;
    std::optional<End> ended;

    // Hold off judging a stop for `seconds` (the Web's staged pursuit; here the city reload too).
    void holdStop(double seconds);
    std::vector<Event> update(const Input& input);

  private:
    double stoppedFor = 0, lostFor = 0, stopHeld = 0;
    // The accelerator was pressed during the current stop (blocked, not stopping).
    bool pushedWhileStopped = false;
    std::optional<End> checkStop(const Input& input);
    std::optional<End> checkLost(const Input& input);
};

bool isFleeing(double elapsed, float speedKmh, float nearestUnit);
int stageAt(double elapsed);
struct StopFacts {
    bool fleeing = false, atCheckpoint = false;
    float sinceCrash = none;
    bool pushed = false;
    int unitsClose = 0;
};
End stopKind(const StopFacts& facts);
bool isCaught(End end);
// The loudspeaker's n-th call (0 first): polite, then firmer, then a word to the other traffic.
text::Key calloutKey(int n, bool fleeing, int stage);

struct EnforcementState {
    bool unitEngaged = false, pursuitBusy = false, ticketOpen = false, arrestShown = false,
         hitAndRunChase = false;
};
// Whether the police are dealing with the player (then 移動, 復帰 and the rest wait).
bool isEnforcing(const EnforcementState& state);

// ---------------------------------------------------------------- the law (pursuitLaw.ts)

float dangerousSpeedOver(float limit);
// 過失運転致傷 (negligent) or 危険運転致傷 by 第2条 第4号 or 第10号.
struct InjuryCharge {
    bool dangerous = false;
    int item = 0;
    bool operator==(const InjuryCharge&) const = default;
};
struct InjuryFacts {
    bool fleeing = false;
    float kmh = 0;
    std::optional<float> limit;
    // Since the last 信号無視 booked.
    std::optional<float> redRunAgoMs;
};
InjuryCharge chaseInjuryCharge(const InjuryFacts& facts);
bool isDangerousKind(law::Kind kind);
bool isArrestKind(law::Kind kind);

// How the driver drove while fleeing, for 安全運転義務違反 once per pursuit.
class ChaseConduct {
  public:
    double dangerFor = 0;
    std::vector<law::Kind> kinds;
    bool booked = false;
    struct Facts {
        bool fleeing = false;
        float kmh = 0;
        std::optional<float> limit;
        int othersNear = 0;
    };
    void observe(double dt, const Facts& facts);
    void onViolation(law::Kind kind, bool fleeing);
    // Whether it is due now (true once; the caller books it).
    bool take();
};

struct UnitImpact {
    bool engaged = false;
    float playerKmh = 0;
    // The unit's speed along the player's heading (negative toward the player).
    float unitKmh = 0;
    float angleDeg = 0;
    float throttle = 0;
    int earlierHits = 0;
};
bool isDeliberateRam(const UnitImpact& impact);
struct OfficerApproach {
    bool engaged = false;
    float kmh = 0;
    // Cosine between the car's heading and the direction to the officer.
    float headingDot = 0;
    float distance = 0;
};
bool isDrivingAtOfficer(const OfficerApproach& approach);

enum class Disposal { blue, red, voluntary, arrest };
Disposal decideDisposal(std::span<const CaseRecord> records, bool fled, bool caught);
enum class Later { laterArrest, laterVisit };
Later laterDisposal(std::span<const CaseRecord> records);
// Records whose 反則金 the flight takes away.
std::vector<CaseRecord> fledRecords(std::span<const CaseRecord> records);

// ---------------------------------------------------------------- the stop (trafficStop.ts)

struct StopSite {
    bool junction = false, crossing = false, noStopping = false;
    // Metres from the car's left side to the kerb.
    float kerbGap = none;
    bool rightLane = false;
};
enum class Issue { junction, crossing, noStopping, notAtKerb, rightLane };
// The Web's assist is left out: judgePullOver does not read it.
struct PullOverInput {
    StopSite site;
    bool signalled = false, hazards = false;
    float secondsToStop = 0;
    End end = End::pulledOver;
};
struct PullOverVerdict {
    bool safe = false;
    std::vector<Issue> issues;
    bool signalled = false, hazards = false, prompt = false;
    int courtesy = 0;
};
PullOverVerdict judgePullOver(const PullOverInput& input);
text::Key pullOverRemark(const PullOverVerdict& verdict, bool fled);
bool politeAtWindow(const PullOverVerdict& verdict, bool windowOpened, bool fled);
struct GuideStep {
    text::Key key;
    bool done = false;
    // 簡単操作 does this step itself (the Mac has no 簡単操作 yet: the game passes easy = false).
    bool automatic = false;
};
struct GuideFacts {
    bool easy = false, signalling = false, atKerb = false, safePlace = false, stopped = false,
         hazards = false;
};
std::vector<GuideStep> guideSteps(const GuideFacts& facts);

enum class Phase { patrolShot, walk, window, farewell, done };
Phase arrivalPhase(float t);

enum class Choice { openWindow, showLicence, watch, seen, agree, disagree, understood, next, thanks };
enum class StepId { knock, licence, offence, confirm, objection, dispose, farewell };
struct DialogueStep {
    StepId id;
    text::Key line;
    std::vector<Choice> choices;
};
std::vector<DialogueStep> dialogueSteps(Disposal disposal, bool hasClip, bool unlicensed);
struct Dialogue {
    std::vector<DialogueStep> steps;
    std::size_t at = 0;
};
// 「納得できません」 first hears how to contest it (once); any other choice goes on.
Dialogue afterChoice(const std::vector<DialogueStep>& steps, std::size_t at, Choice choice);
enum class Tone { kind, plain, stern };
Tone toneOf(bool fled, bool polite);

// ---------------------------------------------------------------- the story (arrestStory.ts, sanctions.ts)

// The 行政処分 is Licence.hpp's tokyo::Sanction and decideSanction (② 02-2), seen here from the enclosing
// namespace. Why not a second port: two decideSanction over one sanctions.ts made every caller that sees
// both ambiguous, and two copies drift.

enum class StoryKind { redSummons, voluntary, arrest, laterVisit, laterArrest };
enum class Art {
    arrested,
    patrolSeat,
    redTicket,
    court,
    fine,
    station,
    interview,
    transfer,
    detention,
    release,
    tvNews,
    yFeed,
    licence,
    plate,
    home,
    warrant
};
struct StoryFacts {
    // ひき逃げ, 危険運転致傷, 公務執行妨害, a 第67条 stop not obeyed: 勾留 and a trial.
    bool grave = false;
    // How far the chase went (0: none).
    int stage = 0;
    bool hitAndRun = false;
    // People posted it on Y (always false on the Mac until ⑯ wires it).
    bool posted = false;
    Sanction sanction;
};
struct Panel {
    Art art;
    text::Key caption;
    float ms = rules::PANEL_MS;
};
std::vector<Panel> storyPanels(StoryKind kind, const StoryFacts& facts);
// A picture's name as the API, the logs and the captures call it (arrestStory.ts PanelArt).
const char* artName(Art art);

enum class StoryEvent { panel, done };
// Steps through the panels with the frame's dt; next, skip and running out report done once.
class StoryPlayer {
  public:
    explicit StoryPlayer(std::vector<Panel> panels);
    std::vector<Panel> panels;
    std::size_t index = 0;
    // ms into the current panel.
    double t = 0;
    bool done = false;
    const Panel* panel() const;
    // 0–1 through the current panel.
    float progress() const;
    std::optional<StoryEvent> update(double dtSeconds);
    std::optional<StoryEvent> next();
    std::optional<StoryEvent> skip();
};
// The last panel's stamp (pursuitDirector.ts stampOf): 取消, 停止 n 日, or the points.
struct Stamp {
    std::string stamp, sub;
};
Stamp stampOf(const Sanction& sanction, int points);
// What a panel shows besides its picture (storyArt.ts ArtWords): the case's charges (name and article),
// where it happened, and the last panel's stamp. Y's posts are left out: the Mac has no Y yet (posted is
// false), and yFeed draws its empty feed.
struct StoryWords {
    std::vector<std::string> charges;
    std::string place;
    Stamp stamp;
};
// A panel's caption (pursuitDirector.ts captionOf): its sentence with {charges} (the first three, joined
// by 、), {place}, {points} and {stamp} filled in.
std::string storyCaption(const Panel& panel, const StoryWords& words, int points);

// ---------------------------------------------------------------- the patrol and the helicopter

// Whether officers in a car at `patrol` facing `yaw` notice something at `p` (policePatrol.ts sees).
bool sees(Point patrol, float yaw, Point p, bool ticketing);

// A point in the air: x and z as Point's (the Web's x and z), y up.
struct Air {
    float x = 0, y = 0, z = 0;
};
// Where the helicopter keeps station for a car at `car` heading `forward`, `t` seconds into the chase.
Air heliStation(Point car, Point forward, float ground, double t);
// One step of the flight toward `desired`; returns the distance left.
float stepHeli(Air& position, Air& velocity, Air desired, float dt);

// ---------------------------------------------------------------- the siren (spatialAudio.ts,
// spatialMath.ts)

// The パトカー's 「ウー」 `t` seconds into its sounding: up from POLICE_SIREN.lowHz to highHz in riseS, back
// down by cycleS, over and over (scheduleSiren's ramps).
float sirenHz(double t);
// The 救急車's 「ピーポー」 `t` seconds into its sounding: AMBULANCE_SIREN's high tone, then the low, toneS
// each.
float ambulanceHz(double t);
// Whose sound it is: spatialAudio.ts SirenKind (its 踏切 bell apart).
enum class SirenTone { police, ambulance, rotor };
float toneHz(SirenTone tone, double t);
// Its level heard `distance` m off: LEVEL.siren × inverseGain(PLACE.siren) within the range, nothing past it
// (Emitter.update's isHeard).
float sirenGain(float distance);
// f′/f of a source at `source` moving `sourceVelocity` (m/s) heard at `listener` moving `listenerVelocity`
// (spatialMath.ts dopplerFactor, on the ground plane).
float doppler(Point source, Point sourceVelocity, Point listener, Point listenerVelocity);
// One siren's sound, sample by sample: the square wave at toneHz × the Doppler factor through the low-pass
// at SIREN_CUTOFF_HZ.tone (spatialAudio.ts siren's oscillator and BiquadFilterNode); for the helicopter's
// rotor (`rotor`), the steady ROTOR_TONE_HZ through SIREN_CUTOFF_HZ.rotor. Apart from Sound.cpp so
// drive-tests can render it without an audio device.
class SirenVoice {
  public:
    explicit SirenVoice(float sampleRate, bool rotor = false);
    // The next sample (about ±1) and the clock on by one sample.
    float next(float dopplerFactor);
    // A パトカー's or an 救急車's from here on, from the start of its cycle when it changes (the two share
    // the low-pass; a rotor's voice stays one).
    void sound(SirenTone next);
    // Seconds into the cycle.
    double t = 0;

  private:
    float rate, phase = 0;
    SirenTone tone = SirenTone::police;
    float b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
    float x1 = 0, x2 = 0, y1 = 0, y2 = 0;
};

namespace text {
// A ja.ts sentence with its {name}s filled in (i18n.t's interpolation).
std::string fill(std::string_view sentence,
                 std::initializer_list<std::pair<std::string_view, std::string>> values);
} // namespace text
} // namespace tokyo::pursuit
