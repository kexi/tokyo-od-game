#pragma once
#include "Arrival.hpp"
#include "Cabin.hpp"
#include "Clock.hpp"
#include "DeckHold.hpp"
#include "Emergency.hpp"
#include "ExpresswayWarp.hpp"
#include "Graphics.hpp"
#include "Ground.hpp"
#include "LanePlan.hpp"
#include "LawRules.hpp"
#include "Licence.hpp"
#include "Link.hpp"
#include "Overtake.hpp"
#include "ParkingLaw.hpp"
#include "PhysicsRules.hpp"
#include "Police.hpp"
#include "RainGlass.hpp"
#include "SectionLaw.hpp"
#include "Stamp.hpp"
#include "StreetLaw.hpp"
#include "Tide.hpp"
#include "Tilt.hpp"
#include "Traffic.hpp"
#include "Wardens.hpp"
#include <deque>
#include <map>

namespace tokyo {
enum class Action {
    None,
    Accept,
    Back,
    Up,
    Down,
    Left,
    Right,
    Click,
    Title,
    Resume,
    Pause,
    Help,
    Credits,
    Settings,
    Start,
    Nav,
    Stations,
    Mission,
    CancelRoute,
    Home,
    Warp,
    Reset,
    Door,
    Phone,
    Taxi,
    Talk,
    Engine,
    Pilot,
    IndicatorsL,
    IndicatorsR,
    Hazard,
    Belt,
    Lights,
    Beam,
    Wipers,
    Weather,
    Time,
    Camera,
    PreviousCamera,
    MiniMap,
    Ground,
    Sound,
    Capture,
    Replay,
    Hud,
    ResetView,
    Paint,
    Online,
    Graphics,
    GraphicsPreset,
    GraphicsItem,
    Volume,
    Rules,
    Speech,
    Emergency,
    Police,
    Appear,
    Pay,
    Quit,
    NextDay,
    MapPoint,
    Stats,
    Traffic,
    Layout,
    Bloom,
    Blur,
    Flare,
    FarLights,
    StartMap,
    MapZoomIn,
    MapZoomOut,
    MapSearch,
    StartHere,
    WideMap,
    MapHere,
    SetDestination,
    WarpHere,
    Expressway,
    RainGlass,
    Charm,
    // 設定 › コントローラー (padSettings.ts) and its ジャイロ操作; GyroRange's argument is 0 for a wider
    // tilt, 1 for a narrower one.
    Controller,
    Gyro,
    GyroRange,
    GyroInvert,
    GyroCentre,
    Notes,
    Toolbar,
    Elevation,
    // 1 日の終わり's 停止処分者講習を受ける (main.ts #day-course).
    Course,
    // 違反の記録を見る (main.ts openReview: #review-open and 1 日の終わり's #day-review).
    Review,
    // A record's リプレイで見る (violationReview.ts): the record's number in Game::records() as the argument.
    ReplayRecord,
    // A record's 切符を見る (the Mac's own, on 違反の記録's card): the record's number in records(). Why
    // not Ticket: under `using enum Action` it would hide the struct Ticket.
    ViewTicket,
    // The roadside stop's answer at the window (pursuitScene.ts choose): the choice's number on the
    // dialogue panel as the argument; Accept is its first (choosePrimary).
    Choose
};
extern const std::map<string, Action> actions;
// The action of a key (a virtual key code) in either layout; with Shift, O opens 広域地図 where O
// alone is the small map (input.ts: Shift+O). Platform.cpp.
Action keyAction(int key, bool ccd, bool shifted = false);
enum class Screen {
    Title,
    Road,
    Paused,
    Settings,
    Map,
    Locations,
    Phone,
    Help,
    Credits,
    Parking,
    Record,
    Replay,
    StartMap,
    WideMap,
    Notes,
    Graphics,
    // 設定 › コントローラー (padSettings.ts): ジャイロ操作.
    Controller,
    // 1 日の終わり (main.ts endDay, #day-end): a modal, left by 翌日へ alone.
    DayEnd,
    // 違反の記録 (index.html #violations, violationReview.ts renderReview): every record, two cards a page.
    Review,
    // 交通切符 (index.html #ticket-dialog, ticketForm.ts): the form of Game::ticketView's records; a modal
    // while it must be taken (切符を受け取る alone leaves it).
    Ticket,
    // 逮捕 for a ひき逃げ (main.ts showArrest over #suspended): a modal, left by 今日の運転を終える alone.
    Arrest
};
struct Controls {
    float throttle = 0, brake = 0, turn = 0;
    bool handbrake = false, reverseView = false, horn = false, run = false;
    bool manual() const { return throttle > 0 || brake > 0 || handbrake || std::abs(turn) > .06f; }
};
struct Preferences {
    bool muted = false, hud = true, map = true, rules = true, speech = true, traffic = true, streaming = true,
         ccd = false;
    // 設定 › ツールバー: the buttons down the right of the HUD (Toolbar.hpp). On as the Web's, which has
    // no switch for it; off leaves the four buttons at the bottom the HUD had before.
    bool toolbar = true;
    // 画質: the preset and the rows the Mac draws with (Graphics.hpp). After the bools, where its bytes
    // take the padding before the ints. 光のにじみ and フロントガラスの雨粒 are rows of it (bloom(),
    // rainGlass()) rather than fields of their own, so a preset sets them as graphics.ts's does.
    GraphicsSettings graphics = defaultGraphics();
    int paint = 0, weather = 0, moment = 1, volume = 6;
    // ミラーの飾り: an index into charm::choiceNames (なし, ぬいぐるみ, お守り, 両方), the Web's default.
    int charm = charm::defaultCharm;
    // ジャイロ操作 (padProfile.ts gyro). One for every controller: the Mac keeps no profile a pad.
    tilt::Settings gyro;
    int motionBlur = rules::optics::defaultBlur; // 画質 › ブラー, an index into rules::optics::blurModes
    int lensFlare =
        rules::optics::defaultFlare;        // 画質 › レンズフレア, an index into rules::optics::flareModes
    int farLights = far::rule::defaultMode; // 画質 › 遠くの車の光（夜）, an index into far::rule::modes
    // An hour set through the API (configure hour), over the preset in `moment` until a preset is
    // chosen again. Not saved: the desktop only offers the presets.
    std::optional<float> clock;
    // The hour of the clock or the preset, before Game::moment wraps it into the day.
    float hour() const;
    // 画質 › 光のにじみ as an index into rules::optics::bloomModes (graphics.ts's bloom row).
    int bloom() const;
    // 画質 › フロントガラスの雨粒 (graphics.ts rainGlass): drops simulated on the windshield.
    bool rainGlass() const { return rainGlassOn(graphics); }
    float rain(const Weather& live) const;
    // How hard it rains in mm/h for the windshield, as weatherSpells.ts's rainRateMmH gives it.
    float rainMmH(const Weather& live) const;
    F4 color() const;
};
struct Record {
    double distance = 0;
    // points: the 累積点数, cleared only when a 行政処分 is carried out (main.ts executeSanction); fines
    // the sum of every day. prior: the 前歴 (処分 carried out); suspendedDays: the days of suspension
    // still to serve, one less each new day. Saved, as points are: the Web keeps all four in memory
    // alone, but a Mac that kept the points and forgot the 前歴 would judge them against the wrong tier.
    int points = 0, fines = 0, score = 0, trips = 0, prior = 0, suspendedDays = 0;
    std::set<int> visited;
};
struct Ticket {
    string name;
    int points = 0, fine = 0;
    float seconds = 0, speedKmh = 0;
    law::Kind kind = law::Kind::speed;
    string article{}, detail{};
    // 非反則行為: settled by a criminal fine, not a 反則金 (fine stays 0).
    bool criminal = false;
    // The ledger (traffic.ts ViolationRecord): a violation counts once someone catches it (Caught), or
    // when the 出頭通知書 it was photographed for comes (Notice); until then it is the driver's own
    // record (Uncaught). Spot is the Mac's own: caught as committed, while no patrol is on the road to
    // see it (B2 of the police port; B4 keeps it for a game with the police off).
    enum class Status : uint8_t { Uncaught, Caught, Notice };
    // Orbis and OrbisPortable: photographed by a fixed or a 可搬式 オービス (traffic.ts Detector).
    enum class Detector : uint8_t { None, Spot, Patrol, Accident, Parking, Orbis, OrbisPortable };
    Status status = Status::Uncaught;
    Detector by = Detector::None;
    // 1 on from the first of the run (Game::commit); Game::ticket finds a record by it. Why not an index
    // or a pointer: tickets is a vector that grows and is cleared by a new day.
    int id = 0;
    // The record whose points include this one's (危険運転致傷 takes in the accident's); 0 for none.
    int absorbedBy = 0;
    // Why it left the 反則金 procedure (a procedure.* text of PoliceTexts.hpp), empty while it has not.
    string procedure{};
    // 合図不履行: the indicators and the move it was judged on (logged as `signal`).
    std::optional<SignalRecord> signal{};
    // 違反の記録 (traffic.ts ViolationRecord): the key in the saved history (savedAt's ms zero-padded to 15,
    // "-", the ledger's id padded to 4, so the keys sort by time) and the run it was booked in
    // (Trace::id()). Why a key apart from `id`: the Web's id is this string, which the history keeps
    // across launches, while the ledger's id above starts again at 1 each run. Then ViolationContext:
    // the game's clock as the HUD writes it ("6/15(月) 13:00"), the town and street. absorbedByKey: the
    // saved history's absorbedBy (the absorbing record's key), read for a record of an earlier launch,
    // which has no ledger id to point by; ViolationStore::save fills it from absorbedBy for this run's.
    string key{}, session{}, clock{}, place{}, absorbedByKey{};
    // When it was booked, in ms since the epoch: the wall clock on the desktop, the game's moment through
    // the API (Game::recordTime), so a replay answers the same.
    int64_t savedAt = 0;
    double lat = 0, lon = 0;
    // The limit in force where it happened (km/h, 0 none) and whether a sign posts it (規制速度) or the
    // law (法定速度): Road::posted.
    int limit = 0;
    bool limitPosted = false;
    // The screen at that moment is kept (main.ts takeShots' context.snapshot): Game::shotPath holds it.
    bool snapshot = false;
};
// A line for the voice (Sound.cpp speaks them in order): how loud (0–1, a loudspeaker's falls off with the
// distance), how fast and how high against the voice's own (1: as it is). guidance: the navigation's, which
// a guidance stopped drops before it is spoken.
struct Speech {
    string text;
    float volume = 1, rate = 1, pitch = 1;
    bool guidance = false;
};
// The key that does a step of the pull-over guide (pursuitDirector.ts updateGuide's hint): the left
// indicator, the hazards; none for the steps no key does.
std::optional<Action> guideAction(pursuit::text::Key key);
// The ledger's words in the logs and the API (traffic.ts ViolationStatus and Detector).
const char* statusName(Ticket::Status status);
const char* detectorName(Ticket::Detector by);
// The record screen's line for the ledger (violationReview.ts statusText): 検挙（誰）, 後日の通知, 未検挙.
string statusText(const Ticket& ticket);
struct Driver {
    Pose car;
    Point positionRemainder;
    int layer = 0, occupants = 1;
    // The road of the pilot's route under the car (Graph::roads), -1 without one: which of two roads that
    // part one above the other the car means to take (Suspension.cpp intended).
    int routed = -1;
    float speed = 0, acceleration = 0, steering = 0, brakeHeld = 0;
    float lateralSpeed = 0, yawRate = 0, grade = 0, skid = 0;
    float longitudinalAccel = 0, lateralAccel = 0;
    float bank = 0, verticalSpeed = 0, pitchRate = 0, rollRate = 0;
    bool braking = false, reversing = false;
    // The belt starts unfastened, as the Web's controls.belt: the driver fastens it, or the pilot does.
    bool engine = true, belt = false, high = false, hazards = false, blinking = false;
    // The wiper switch: OFF, 間欠, LO and HI, the Web cockpit's steps (and the stalk's INT/LO/HI).
    static constexpr int wiperIntermittent = 1, wiperLow = 2, wiperModes = 4;
    // The headlight switch: 0 auto, 1 on, 2 off.
    static constexpr int lampsOff = 2;
    int lights = 0, wipers = 0, indicator = 0;
    float indicatorTurn = 0, wiperPhase = 0;
    float rpm() const;
    void advanceWipers(float dt);
    float wiperSwing() const;
    const physics::Spec& spec() const { return car.model == "taxi" ? physics::jpnTaxi : physics::playerCar; }
    float mass() const { return spec().curbKg + occupants * physics::adultKg; }
    float groundSpeed() const { return std::sqrt(speed * speed + lateralSpeed * lateralSpeed); }
    Point velocity() const {
        const auto d = heading(car.yaw);
        return d * speed + left(d) * lateralSpeed;
    }
    void halt();
    ImpactBody bodyAtContact() const;
    Impact collide(const ContactPatch& patch, Traffic::Driver* other);
    void advance(const Controls& input, float dt, float rain);
    // At `along` on the route, or where the route has the car now.
    float steerTowards(const Guidance& guide) const { return steerTowards(guide, guide.along); }
    float steerTowards(const Guidance& guide, float along) const;
    void follow(float targetSpeed, float turn, float dt, float rain);
    // The pedals and the wheel follow() drives with.
    Controls pedals(float targetSpeed, float turn, float rain) const;
    void updateBody(const City& city, float dt);
    void refitWheels(const City& city);
    bool illuminated(float hour, float rain, bool tunnel) const;
    void updateLights(float seconds, float hour, float rain, bool onBrake, bool tunnel);
};
struct Mission {
    Place destination;
    float started = 0, distance = 0, seconds = 0;
    bool home = false;
    struct Approach {
        Point from, heading, end;
        int layer;
        double odometer;
    };
    vector<Approach> approaches{};
    RouteGoal goal() const { return {destination.p, destination.direct}; }
    bool reaches(Point p, bool atEnd) const;
    bool repeats(const Approach& leg);
};
struct Navigation {
    string text;
    int turn = 0;
    float distance = 0, remaining = 0;
};
// 安全運転支援: a notice on the way ahead (navNotices.ts Notice). Only the 速度取締機 for now (kind "orbis");
// the closures, the posted limits and 一時停止 go into the same list when the navigation's port brings them.
// `key` names the thing (said once while it stays the same), `text` is the band's line, `voice` what is said
// once between voiceMin and voiceWithin metres ahead (empty: shown only), again after repeatAfter seconds.
struct Notice {
    string kind, key, text, voice;
    float distance = 0, voiceWithin = 0, voiceMin = 0, repeatAfter = 0;
    int priority = 0;
    // The device the notice is of (its OSM node id), for the logs.
    std::int64_t siteId = 0;
};
// navNotices.ts shownNotice: the most important, then the nearest; null for none.
const Notice* shownNotice(const vector<Notice>& notices);
// navNotices.ts NoticeVoice: which notice to say, and when (game seconds). A notice is said once (again only
// after its repeatAfter), within its distances, and only when the voice is free: no turn call is due, none
// was made in the last NOTICE_AFTER_GUIDANCE_MS and no other notice was said in the last NOTICE_GAP_MS. Why
// not the Web's `speaking` too: the Mac's voice queues its lines (Game::speech), so a notice waits behind a
// line being said rather than talking over it, and Game cannot see the synthesizer.
struct NoticeVoice {
    // Key → when it was said and how long until it may be said again.
    std::map<string, std::pair<float, float>> said;
    float lastAt = -1e9f;
    const Notice* pick(const vector<Notice>& notices, float now, float lastGuidanceAt, bool guidanceDue);
    // A new target: everything may be said again.
    void reset() { said.clear(); }
};
// How far along `route` from `from` the camera line of `site` lies, when the route passes it the way it
// enforces (navNotices.ts collectNotices' ahead on the device's segment and direction): none when the route
// does not go through the line, goes the other way, or reaches it only past `reach`.
std::optional<float> orbisAhead(const Route& route, float from, float reach, const orbis::Site& site);
// navNotices.ts formatDistance: tens of metres (10 m at least), past 1 km in km to one decimal.
string noticeDistance(float metres);
// How far `route` (Graph::follow's, with nothing guided) goes before its first junction where it turns by
// more than FOLLOW_MAX_TURN: navAhead.ts roadAhead stops following there, the street having ended in a turn.
float followedReach(const Graph& graph, const Route& route);
struct Environment {
    Weather weather;
    vector<BusLocation> buses;
    bool loading = false;
    // Of the region loading, how much is in (0..1).
    float loaded = 0;
    // The loading screen over a start or a warp, the desktop's alone (Platform.cpp Journey::cover): the
    // API builds its regions between two answers and never shows one.
    std::optional<arrival::Cover> arrival;
    string hardware;
    // The game controller in use (GCController's names), empty without one, and whether its sensors can
    // steer: the desktop's alone, for 設定 › コントローラー.
    string padName, padCategory;
    float fps = 0;
    bool padMotion = false;
    // An aerial photo is drawn on the ground (the desktop's Journey and the API's syncGround say so), for
    // the HUD's sources line.
    bool groundPhoto = false;
};
// スタート地点を地図で選ぶ and 広域地図 (AtlasGame.cpp): the view of the flat map, the places on it and
// the one chosen. The map's size on screen is laid out by the Overlay and handed over by layMap.
struct MapScreen {
    enum class Mark { None, Default, Landmark, Entrance, Station };
    struct Chosen {
        string name, kind;
        // What the start picker would take (startMap.ts MapSpot.value): empty for the default start,
        // the spot's own coordinates, or a point's with 5 decimals.
        string value;
        double lat = 0, lon = 0;
        // The listed start (catalog.starts) it is, else -1.
        int start = -1;
        // The start in force when the map opened, not chosen again since.
        bool current = false;
    };
    atlas::View view;
    // The dots first (one Mark each), then the places only the search finds.
    vector<atlas::Spot> places;
    vector<Mark> marks;
    // 広域地図 (wideMap.ts): each dot's colour, radius and the zoom it is drawn (and tapped) from, and
    // where the search's places begin (it looks through 移動's list, not the dots).
    bool wide = false;
    vector<atlas::SpotStyle> styles;
    size_t searchFrom = 0;
    vector<int> results;
    std::optional<Chosen> chosen;
    string message;
    bool searching = false;
    // Folding ~10,000 names takes ~20 ms, so the search is prepared on its first query.
    std::shared_ptr<const atlas::Finder> finder;
};
struct Game {
    explicit Game(const Catalog& source, const City& initial);
    const Catalog& catalog;
    const City* city;
    // ミラーの飾り, stepped every other tick in the player's own car and built again when the choice
    // changes (hangCharms); none with なし. Why not a std::optional in place: the rig's 32-byte
    // aligned doubles would align the whole Game to 32 and pad it.
    std::unique_ptr<charm::CharmRig> charms;
    // The controller turned like a steering wheel, fed by the desktop's PadMotion or the API's motion.
    tilt::Wheel gyro;
    // The 駐車監視員 in the street, from their setting out until they are gone (checkParked, Wardens.hpp):
    // nothing at all while no car is left where it may not be. Beside tideOverride: the 8 bytes of each fill
    // the 16 before cabin's alignment.
    std::unique_ptr<Wardens> wardens;
    // Their way, worked out while the car waits for them; none otherwise (layWardensAhead).
    std::unique_ptr<Wardens::Laying> layingWardens;
    // configure tideM over the tables (tides). Why not beside them: tides ends on driver's 16-byte
    // alignment by itself, so its 8 bytes would open a gap there. Why no count of Game's padding here: each
    // member added moves it, and lint-mac (clang-tidy's optin.performance.Padding) is what holds it down.
    std::optional<float> tideOverride;
    CabinLayout cabin;
    Environment environment;
    Preferences prefs;
    // The first day of this run: the launch day in Japan on the desktop, the configured or fixed
    // day through the API. `days` counts the days ended since; neither is saved, as the Web also starts
    // each visit on today's date. Together: the 4 bytes of `days` fit after the 12 of the date.
    Date firstDay = fixedDate;
    int days = 0;
    // The ledger's records so far in this run, the last id given (commit). Not reset by a new day: an id
    // names one record for the whole trace (ticketId in the logs). Here, not among the ints below: its 4
    // bytes fill the gap `days` leaves before record.
    int ticketCount = 0;
    Record record;
    // The one place that says what day and hour it is in the game.
    Moment moment() const;
    // The moment the law and the autopilot read the 規制 of the roads at: the game's minute, and the
    // weekday the City was built for (a new day builds a new City).
    RuleClock ruleClock() const;
    // The tide tables the desktop fetched (none through the API), and a tide set through the API
    // (tideOverride) over them.
    tide::Tides tides;
    // The tide at moment(), in metres above the mean level the water is built at.
    float tideNow() const;
    Driver driver;
    Traffic traffic;
    // The police units on the road (Police.hpp), their cars in traffic's pool.
    Police police;
    Guidance guide;
    std::optional<Mission> mission;
    // When the horn last sounded, at the wheel or by the autopilot (main.ts lastHornAt), and how long
    // the autopilot's tap before a 警笛鳴らせ goes on sounding. Here, not beside hornHeld: their 8 bytes
    // with the members down to dayDistance fill the gap before parked's 16-byte alignment, which keeps Game
    // under clang-tidy's padding limit.
    float hornAt = -1e9f, pilotHorn = 0;
    // A record was booked, the ledger changed one (cite, noticeTicket, toCriminal, absorb) or a day moved
    // them since the history was last written (keepHistory, which Platform.cpp
    // calls at most every record::saveIntervalMs as main.ts's setInterval). realClock: savedAt from the
    // wall clock (the desktop); else from the game's moment, so the API's answers repeat. historyBlocked:
    // the saved file was unreadable and could not be moved aside, so this run never writes over it. Here
    // in the gap before parked, not among the flags: there they put Game over clang-tidy's padding limit.
    bool historyDirty = false, realClock = false, historyBlocked = false;
    // The metres the taxi's fare counts, and the day's distance. Here, not among the floats and doubles
    // below: these 12 bytes close the gap the flags above leave before parked.
    float taxiDistance = 0;
    double dayDistance = 0;
    std::optional<Driver> parked;
    // Someone hurt by the player's car, from the blow until the ambulance and the police are done with the
    // scene (Emergency.hpp); the road stays under the driver's hands meanwhile. Beside parked: its poses give
    // it the same 16-byte alignment, and between the smaller members it put Game over clang-tidy's padding
    // limit.
    std::optional<Incident> accident;
    std::optional<Place> relocation;
    Place home;
    // The last place a 移動 or a start put the car (state /arrival): its name, how it landed and the lane.
    struct Arrived {
        string place;
        Landing landing = Landing::Street;
        bool rightLane = false;
    };
    std::optional<Arrived> arrived;
    // The span of the 移動 under way and where it goes: its warp_start and warp_landed share the span
    // (TraceResume). Why the place too: a landing elsewhere (a title ←/→ or a new day while the region
    // loads) must not log warp_landed under the span of a 移動 that never landed.
    struct WarpSpan {
        Trace trace;
        Point p;
        string place;
    };
    std::optional<WarpSpan> warpSpan;
    // The chunk id of the deck under the car (`<run>:<k>`), empty off the expressway.
    string deckId;
    MapScreen mapScreen;
    Navigation nav;
    // reviewFrom: the page 違反の記録 was opened over, which its 戻る returns to. Why not `previous`: it
    // holds only the road, the pause or the title, and the record opens from 走行記録 and 1 日の終わり.
    Screen screen = Screen::Title, previous = Screen::Road, reviewFrom = Screen::Record;
    Controls keys;
    // The rows of the lists: a negative id is a listed start (-1 - index), an id from spotBase on a
    // spot of catalog.expressway, any other a place of catalog.places. Why a third range and not the
    // spots among the starts: a start's index is saved, cycled on the title and named in the API.
    static constexpr int spotBase = 1'000'000;
    vector<int> choices;
    vector<Ticket> tickets;
    // On 1 日の終わり: the ids of the records whose 出頭通知書 came by post (main.ts todayDelivered).
    vector<int> mailed;
    // 交通切符 while it is up (showTicket): the records it shows, as they were when it opened (copies: one
    // from an earlier run has no ledger id to find it by); the page it was opened over, which taking it or
    // 戻る returns to, and the page of 違反の記録 given back then (setScreen starts every page at 0); the
    // stops of the window onto the paper (ticketStops: how far down it is at each, worked out as it opens
    // from the form and the window's height) and the one in view (↑ ↓, 0 to stops.size() - 1); whether it
    // must be taken (the roadside's ticket, the 出頭's: neither Esc nor a pause leaves it), and who caught
    // its records, cited as it is taken (main.ts #ticket-accept's law.cite). One struct among the vectors:
    // its fields spread over Game's ints, Screens and flags put Game over clang-tidy's padding limit.
    struct TicketView {
        vector<Ticket> records;
        vector<float> stops;
        Screen from = Screen::Road;
        int part = 0, page = 0;
        bool mustAccept = false;
        Ticket::Detector by = Ticket::Detector::None;
    };
    TicketView ticketView;
    // 違反の記録 before today's tickets, oldest first: the earlier launches' (loadHistory on the
    // desktop; none through the API) and this run's earlier days (nextDay moves the tickets here).
    vector<Ticket> history;
    // The saved rows this build could not read (ViolationStore::Loaded::unread), written back as they were.
    vector<Json> historyUnread;
    // 違反の瞬間の画面 (main.ts takeShots): the folder the records' pictures are kept in (shots beside the
    // history; empty through the API and the smoke test, which keep none), and the keys of the records
    // booked since the last frame, whose picture the desktop takes from the frame it draws next.
    fs::path shotFolder;
    vector<string> shotsDue;
    // The 判子 on the screen, oldest first, until each is gone (stampGone after Stamp::born).
    vector<Stamp> stamps;
    // 安全運転支援 (navGuide.ts collect and speakNotice): the notices ahead as last collected (every
    // NOTICES_EVERY, noticesAt), what says them and the key shown (nav_notice logged on a change). One struct
    // among the vectors: its members spread over Game's would cost padding.
    struct Notices {
        vector<Notice> list;
        NoticeVoice voice;
        string shown;
    };
    Notices notices;
    // The オービス (checkOrbis): when each device last fired by its id (orbis.ts fired, its 15 s cooldown),
    // the strobes lit and when (orbis.ts flashes; Frame::flashes), the day's shots and the last, and when
    // the screen's burst began (main.ts flashScreen), all in game seconds. One struct among the vectors, as
    // TicketView: spread over Game's floats and ints it would cost padding.
    struct OrbisWatch {
        struct Lit {
            std::int64_t site = 0;
            int lane = 0;
            float at = 0;
        };
        struct Shot {
            std::int64_t site = 0;
            orbis::Kind kind = orbis::Kind::Pole;
            int lane = 0, limit = 0;
            float kmh = 0, at = 0;
        };
        std::map<std::int64_t, float> fired;
        vector<Lit> flashes;
        std::optional<Shot> last;
        float screenAt = -1e9f;
        // committed: the ledger id of the last record a photo booked itself (photograph), whose commit with
        // no cooldown holds back no later photo, as the Web's commit(photo, now, 0) sets none.
        int shots = 0, committed = 0;
    };
    OrbisWatch orbisWatch;
    // The ETC gates' bars that are off their rest, by the ramp's run; every other gate's lies closed.
    vector<entrance::Bar> gateBars;
    string address, street, notice, query, subtitle;
    // The lines waiting for the voice, oldest first (speak). Why a queue and not the one line it was: a
    // loudspeaker's call and the navigation's next turn in one frame each overwrote the other.
    std::deque<Speech> speech;
    // A start chosen on the map, kept across launches (titlePrefs.ts tod.start); none for a listed start.
    // Among the 8-byte members rather than beside firstDay: before the 16-aligned driver its 24 bytes
    // left 8 of padding.
    std::optional<atlas::LatLon> startPoint;
    uint64_t ticks = 0;
    static constexpr int frequency = 120;
    // The navigation's turn call (navigate): said inside this many metres of the turn, and not again within
    // this many seconds of the last guidance line.
    static constexpr float turnCallM = 92, turnCallGapS = 10;
    // 広域地図's zoom as last left, apart from the start map's; not saved, as the Web keeps it in memory.
    // Among the 8-byte members, where it pads nothing.
    double wideZoom = atlas::OPEN_ZOOM;
    // The far lights' slots gone by per flow (farLights.ts gone), summed so a change of pace moves
    // nobody. Why here rather than in the renderer: a capture and both renderers must see the same cars.
    std::array<double, 2> farGone{};
    float noticeTime = 0, seconds = 0, menuTime = 0, zoom = 1, orbit = 0, tilt = 0, walkYaw = 0,
          walkPhase = 0;
    // When the notices ahead were last collected (updateNotices). Here, not in Notices: there its 4 bytes
    // made the struct 88 long, which shifted the 16-byte members after it by 8 and put Game over clang-tidy's
    // padding limit.
    float noticesAt = -1e9f;
    // How fast the view turns (rad/s), smoothed every tick as motionBlur.ts does (Frame::yawRate).
    // Why here rather than in the renderer: a capture draws one frame and check-renderers gives one
    // frame to two renderers, so a rate the renderer smoothed would not repeat.
    float viewSwing = 0;
    float mapScale = 1;
    int selected = 0, start = 0, camera = 0, limit = 0;
    // On 1 日の終わり: the 行政処分 the day's points came to (main.ts pendingSanction), carried out by
    // 翌日へ; none on every other screen.
    Sanction pending;
    // When 1 日の終わり was opened (menuTime). For dayEndSettleS after it a click on it is not taken: its
    // 翌日へ lies where 走行記録's 今日の運転を終える was, and a double click would carry the 処分 out
    // (and save it) before the page was read or its 講習 offered. Why not move 翌日へ instead: a
    // click on the record's buttons as last drawn, before the HUD is drawn again, is NextDay too.
    // Why the clicks alone and not every NextDay: no key leads from 走行記録 to 翌日へ, and the API's
    // newDay is the script's own choice.
    float dayEndAt = -1e9f;
    // Home was reached while the police were dealing with the car (main.ts dayEndDue): 走行記録 opens once
    // they are done (Driving.cpp), not over a pursuit or a stop the closed road screen would freeze.
    bool dayEndDue = false;
    // The arrest screen tells of a driver named after a getaway (arrest.taglineLater), not caught at once.
    bool arrestLater = false;
    static constexpr float dayEndSettleS = .5f;
    bool dayEndSettling() const { return screen == Screen::DayEnd && menuTime - dayEndAt < dayEndSettleS; }
    // The 確認標章 on the car, until the driver is back and chooses (main.ts pendingParking).
    std::optional<law::Kind> penalty;
    // Whether it is seen on the windshield: the driver takes it off as they get in to the choice (main.ts
    // openParkingDialog).
    bool tagShown() const { return penalty && screen != Screen::Parking; }
    // The indicator the autopilot gives (-1 left, 1 right, 0 none). The 合図 check remembers it, not
    // the lamp: the car cancels its lamp as the wheel comes back (Driver::advance).
    int pilotSignal = 0;
    // The 判子 stamped in this run, which places the next (stamp.ts Stamps.count).
    int stampCount = 0;
    // The aerial photo on the ground (src/world/terrain.ts groundStyle), not saved as the Web's is not: the
    // desktop starts each launch on the photo, the API's sessions on none (Automation::reset).
    ground::Style groundStyle = ground::Style::Photo;
    // How long each street rule's condition has held at this look (checkRules), and 通行帯違反's.
    StreetHolds streetHolds() const { return streetLaw.holds(seconds); }
    float laneUseHeld() const { return laneUseLaw.heldFor(seconds); }
    float busLaneHeld() const { return busLaneLaw.laneHeldFor(seconds); }
    // How long the 優先通行帯's condition has held, 0 while it does not.
    float busPriorityHeld() const { return busLaneLaw.priorityHeldFor(seconds); }
    bool laneUseRightLane() const { return laneUseLaw.inRightLane(); }
    // When each class was last touched, and last told and booked (reportContact). A post and the ground
    // apart from the walls: a parapet scraped, or a wall run into, hid the pole struck right after it.
    struct Touch {
        float at = -10, told = -10;
    };
    struct Touches {
        Touch wall, post, ground, vehicle, pedestrian;
    };
    // A touch too slight to be told moves `at` alone, so this is the one place it is seen.
    const Touches& touches() const { return lastImpact; }
    RoadForm form = RoadForm::Street;
    // A car put on a deck standing, held until the accelerator lets it go (DeckHold.hpp).
    DeckHold deckHold = DeckHold::None;
    bool posted = false, deck = false, underpass = false, streetBridge = false, automatic = false,
         walking = false, stations = false;
    // The 標高 after the street's name (Elevation, 6 / F6): the Mac's own. Why not on Ground (2 / F2) as it
    // was: the Web's 2 switches the ground's photo, and so does the Mac's now.
    bool showElevation = false;
    bool photo = false, quit = false, refresh = false, didMove = false, warn = false;
    // 1 日の終わり's 停止処分者講習 was taken (once a day end, main.ts disables its button).
    bool courseTaken = false;
    // 画質 or コントローラー was opened from 設定, so leaving it goes back there. Why not `previous`: it
    // holds what lies under 設定 (the title, the pause or the road), which 設定's own 戻る returns to.
    bool pageFromSettings = false;
    // Whether ミラーの飾り's first-time hint was told (mirrorCharm.ts TIP_KEY), kept in drive.json.
    bool charmTip = false;
    // 画質 as the launch read it: a row that applies on the next launch has changed when prefs.graphics
    // differs from it there (needsRestart). Among the flags: a byte a row, its size moves with
    // nativeGraphics, and beside prefs each row added cost padding.
    GraphicsSettings graphicsLoaded = defaultGraphics();
    // Among the flags rather than beside prefs: there its two bytes cost eight of padding.
    std::optional<bool> streamingOverride;
    bool streaming() const { return streamingOverride.value_or(prefs.streaming); }
    Point foot{};
    // The drops on the windshield, stepped each tick from the driver's seat only, as the Web steps
    // them in its cockpit's update (cockpit.ts returns early elsewhere); the frame lends it to the
    // renderers. Here after the 16-byte aligned members, not beside the driver: its 392 bytes there
    // put each of them 8 bytes off their alignment.
    RainSim glassRain = windshieldRain();
    bool playing() const { return screen == Screen::Road; }
    // On the title or a page opened over it.
    bool onTitle() const {
        return screen == Screen::Title || (screen != Screen::Road && previous == Screen::Title);
    }
    // Under the loading screen: the world is held, and no key or click reaches it.
    bool covered() const { return environment.arrival && environment.arrival->opaque(); }
    // 1 日の終わり is up: on it, or 違反の記録 opened from it (still the modal, its 処分 pending).
    bool dayEndOpen() const {
        return screen == Screen::DayEnd || (screen == Screen::Review && reviewFrom == Screen::DayEnd);
    }
    // 違反の記録's cards a page (two on the 1100 × 860 canvas), the first of them `selected`.
    static constexpr int reviewCards = 2;
    // The replay's recording: a frame every 1 / replayHz s, the last replayFrames of them (24 s). Why not
    // the Web's 5 minutes (replay.ts) or its clip per violation: the map round a far place is not kept to
    // draw it again (② keeps those for a batch of its own, once the frames' memory is measured).
    static constexpr int replayFrames = 240, replayHz = 10;
    static_assert(frequency % replayHz == 0, "the recording takes a frame every whole number of ticks");
    // Where a record's picture is kept, empty with no shotFolder.
    fs::path shotPath(const Ticket& record) const;
    // The desktop kept the picture of the record of `key` (snapshot, so 違反の記録 draws it).
    void keptShot(const string& key);
    // リプレイで見る (main.ts openReview): the record was booked in this run and its moment is in the
    // recording, and 違反の記録 is neither over 1 日の終わり (whose 処分 a replay, left for the road, would
    // skip) nor opened on the title (whose replay would leave for the road without the start).
    bool replayable(const Ticket& record) const;
    // 切符を見る (違反の記録's card): 違反の記録 is up, the record has a ticket (ticketable), and the page is
    // not over 1 日の終わり, whose record takes ↑ ↓ alone. The card's button, state.review's ticketable and
    // the API's refusal all ask this, so none offers what another would not open.
    bool ticketOffered(const Ticket& record) const;
    // The recording's frame リプレイで見る starts at: record::replayLeadMs before the record, not before the
    // first frame (main.ts: max(recorder.start, at - 6000)); none when it is not replayable.
    std::optional<size_t> replayFrame(const Ticket& record) const;
    // The roadside stop's 「そのときの映像を見る」 (main.ts showClip): the replay from the record's moment
    // over the road, left for the road again (戻る); false when the recording no longer holds it.
    bool showReplayOf(const Ticket& record);
    // The recording as it is now, oldest first (the tests read the frames' clocks).
    const std::deque<Frame>& recording() const { return replay; }
    // Every record in the order 違反の記録 lists them: the history, then today's (main.ts openReview).
    vector<Ticket> records() const;
    // The desktop's 違反の記録 on disk (Violations.cpp; none through the API, so its answers repeat):
    // loadHistory reads the earlier launches' records at `path` into history once, at launch; keepHistory
    // writes them and today's back when a record was booked or changed since (historyDirty), and says
    // whether it wrote. A write that fails is logged and not tried again until the next record, as the
    // Web ignores its failures.
    void loadHistory(const fs::path& path);
    bool keepHistory(const fs::path& path);
    // 運転のアドバイス for today's tickets (drivingTips.ts adviceFor), dayEnd.clean when there are none.
    vector<string> advice() const;
    // 1 日の終わり's 今日の記録 (main.ts endDay stats): the day's distance, its tickets and their fines (the
    // day's alone, not record.fines' sum of every day), the 累積点数 and 前歴.
    vector<DayRow> dayRecord() const;
    bool inTaxi() const { return parked.has_value(); }
    // At the wheel, seen from the driver's seat (looking back included, as the Web's cockpit stays
    // active then): the view the frame draws the cabin for, and the glass's drops are stepped in.
    bool driverSeat() const { return camera == 1 && !walking && !inTaxi() && screen != Screen::Title; }
    // The car at `point` of its body frame, as the charms follow it: read from the driver, never written.
    charm::ChassisSample chassisAt(charm::D3 point) const;
    bool typing() const { return screen == Screen::Map || screen == Screen::Locations; }
    bool onAtlas() const { return screen == Screen::StartMap || screen == Screen::WideMap; }
    // Whether keys belong to a text field: the old lists' field, or a map's search while it has focus.
    // Why not add the maps to typing(): its screens keep the field focused all the time, and a map
    // takes its arrows, + and - until the search is clicked (wideMap.ts focuses the map on opening).
    bool editing() const { return typing() || (onAtlas() && mapScreen.searching); }
    Point position() const { return walking ? foot : driver.car.p; }
    Point direction() const { return heading(walking ? walkYaw : driver.car.yaw); }
    float leftTime() const;
    int fare() const;
    int rows() const;
    Place item(int row) const;
    int selectionStart() const;
    void setQuery(const string& search);
    void action(Action action, int parameter = 0);
    // 画質 changed from the 設定 row or the API: logged (graphics_changed) when a row differs.
    // Changing 車と歩行者の数 with the traffic on spawns it again at once (resetTraffic).
    void setGraphics(const GraphicsSettings& next);
    // ミラーの飾り: an index into charm::choiceNames, hung there and then.
    void setCharm(int choice);
    // ジャイロ操作 from 設定 or the API: logged (gyro_changed) when it differs. Switched on, how the pad is
    // held then becomes the centre (padSettings.ts).
    void setGyro(tilt::Settings next);
    void centreGyro();
    // The turn the pad's tilt asks for (+ left, as Controls::turn); none when ジャイロ操作 is off, the
    // pad reports no motion, or the player is not at the wheel.
    std::optional<float> gyroTurn() const;
    // Spawns the town's traffic again at the 画質's 車と歩行者の数 (Traffic::reset), logged as
    // traffic_spawned.
    void resetTraffic();
    // The API's police op: a unit `offsetM` along the player's lane (behind when negative),
    // Police::placeNear.
    std::optional<int> placePolice(Police::Kind kind, float offsetM, bool lights);
    void setScreen(Screen next);
    // stamp.ts Stamps.stamp: a seal slammed on the screen at menuTime. A violation (main 違反 with a
    // detail) is stamped with its own name as the large word and no small line.
    void stamp(const string& main, const string& detail = {}, bool severe = false);
    void changeCity(const City& next, bool relocate = false, Match arrival = {});
    // The autopilot's tap of the horn before a 警笛鳴らせ is sounding (Sound.cpp plays it).
    bool pilotHornSounding() const { return pilotHorn > 0; }
    // When the horn last sounded (game seconds).
    float lastHornAt() const { return hornAt; }
    void reset(Point p, Point dir = {1, 0});
    void update(float elapsed);
    void guideTo(const Place& place, bool timed = false, bool returning = false);
    // Applies a tokyo-open-drive:// link and says what it did; returns the outcome for the log.
    string openLink(const Link& link);
    void stopGuide();
    // Esc under the loading screen. Why the Web has no such way out and the Mac does: there the screen
    // lifts at 20 s whatever is missing, here a warp has no streets to lift onto, and a connection that
    // stalls could hold it for minutes.
    void giveUpArrival();
    void say(string text, bool alert = false, float duration = 3.3f);
    // A line for the voice (Speech), the oldest dropped past speechKept: nothing takes them while the sound
    // is off or through the API, and a call every 9 s would grow the queue for good.
    void speak(Speech line);
    static constexpr size_t speechKept = 8;
    // The police sirens heard where the camera follows (Police::sirens): the player's car, or the player on
    // foot, looking the way the view looks. Sound plays the nearest two; the API's state reports them.
    vector<Police::Siren> sirens() const;
    // The police helicopter's rotor heard there (Police::rotor), none while it is away.
    std::optional<Police::Siren> rotor() const;
    // The post at the end of the day (traffic.ts deliverNotices): the 出頭通知書 turn their records caught,
    // their points and 反則金 counted (violation_cited via post). The records it delivered.
    vector<int> deliverNotices();
    // 119 or 110 called for the accident (emergency.ts dispatch): the vehicle drives in. False with none, or
    // called already.
    bool callService(Incident::Service service);
    // The accident over: whoever still lies there is let go, incident_closed logged (emergency.ts close).
    void closeIncident();
    // Books a violation and stamps its name (main.ts book): committed, and cited at once by `by` while the
    // police are off; with them on, an accident's is caught by the accident and the rest are left to the
    // units that see them (Police::booked). The record's id, 0 when none was made.
    int book(const Ticket& charge, float cooldown = 15, std::optional<float> incidentMps = std::nullopt,
             Ticket::Detector by = Ticket::Detector::Spot);
    // The ledger (traffic.ts TrafficLaw). commit records a violation the driver committed, uncaught and
    // counting nothing, unless the rules are off, the driver rides a taxi or the same kind was recorded
    // within `cooldown` s; it returns the record's id, 0 when none was made. Logged as `violation`.
    int commit(const Ticket& charge, float cooldown, std::optional<float> incidentMps = std::nullopt);
    // Caught on the spot (現認・事故): its points and 反則金 join the record now, once (violation_cited).
    void cite(int id, Ticket::Detector by);
    // 交通切符 of the ledger's records `ids` (main.ts openTicket): what the police port hands over at the
    // roadside, its records cited as caught by `by` once the ticket is taken. Whether one opened (none
    // for ids the ledger does not have).
    bool issueTicket(std::span<const int> ids, bool mustAccept, Ticket::Detector by);
    // Photographed: the 出頭通知書 comes by post; only an uncaught record moves (violation_noticed).
    // traffic.ts notice; not that name: Game::notice is the subtitle's text.
    void noticeTicket(int id, Ticket::Detector by);
    // Fires lane `lane`'s strobe of the device `site` and the screen's burst (orbis.ts flash, main.ts
    // flashScreen): nothing is recorded, so configure orbisFlash stages it as the Web's flash() does.
    void flashOrbis(std::int64_t site, int lane);
    // The device of the City with that id, fixed or 可搬式; null for none.
    const orbis::Site* orbisSite(std::int64_t id) const;
    // How far through FLASH_MS lane `lane` of device `site` is lit, 0 to below 1; none when it is not.
    std::optional<float> orbisFlash(std::int64_t site, int lane) const;
    // The 反則金 procedure no longer applies (`why`): a record with a 反則金 becomes criminal and the
    // 反則金 already counted is taken back. Points stay; a record without a 反則金 is left as it is.
    bool toCriminal(int id, const string& why);
    // `into` (危険運転致傷) is scored instead of `ids` (the accident's records): their points and 反則金
    // come off the totals and they point at it. Already absorbed records and `into` itself are skipped.
    void absorb(std::span<const int> ids, int into);
    // The record of `id`, null when there is none (a new day cleared it, or 0).
    const Ticket* ticket(int id) const;
    // Records nobody caught yet, and the points the 出頭通知書 on their way will bring (state uncaught
    // and pendingPoints).
    int uncaught() const;
    int pendingPoints() const;
    void setLive(Live live);
    void orbitBy(float dx, float dy);
    void zoomBy(float delta);
    void departFrom(const Place& place, int startIndex = 0, std::optional<atlas::LatLon> point = {});
    // A start from the map where no road could be found (a relocation to `failed`): back to the listed
    // start, so the title, the save and the car agree (and the next launch does not try the same place
    // again). A relocation elsewhere (広域地図's ここへ移動) leaves the start as it is.
    void dropStart(Point failed);
    // 広域地図's ここへ移動 (main.ts warpTo): the car to a place, the start, 自宅 and the guidance kept.
    void warpTo(const Place& place);
    // A 移動's first log (warp_start) in a span of its own, kept for its landing.
    void beginWarp(const Place& place, const char* source);
    // Where `place` puts the car in `next` (ExpresswayWarp.hpp arrivalFor).
    Arrival arrivalFor(const City& next, const Place& place) const;
    // Whether the 停止 check excuses the car: a 移動's car held where it was put (the law port reads it).
    bool stopExcused() const { return tokyo::stopExcused(deckHold); }
    // スタート地点を地図で選ぶ and 広域地図 (AtlasGame.cpp).
    void openStartMap();
    void openWideMap();
    void layMap(float width, float height);
    // A tap at (x, y) px from the map's top left: a dot within reach, else the place under it.
    void mapTap(double x, double y);
    void mapPan(double dx, double dy);
    void mapZoom(double dz, std::optional<atlas::Pixel> around = {});
    void mapCentre(double lat, double lon, std::optional<double> zoom = {});
    void mapChoose(int place);
    int mapSpotsShown() const;
    // The name of a start at a place (startPoint.ts readStart): an entrance, a tower, a station, else
    // 「{town} 付近」, else 指定地点.
    string startName(double lat, double lon) const;
    void save(const fs::path& path) const;
    void restore(const fs::path& path);
    Frame frame() const;
    // The frame's camera, car, settings and blur without the traffic, arrows and mission marks: what
    // the API's state reads every tick of an until.
    Frame view() const;
    // Starts the view's turn rate afresh from where the view looks now (no swing): after a jump of
    // the view that is not a turn, such as the API setting the orbit.
    void settleView();
    float replayProgress() const;
    // The far lights' streams now: how lit, how full, where the cars are along their slots (Frame::far).
    far::FarFrame farLights() const;
    // The road under `p` facing `d` as the rules locate it (Graph::locate), or the autopilot's route's
    // where that is a one-way carriageway it faces against (its step at `along`, the car's own by default).
    // Public for the tests.
    Match lawLocate(Point p, Point d, std::optional<float> along = {}) const;
    // The autopilot's route's road there instead of `m`, the one found, where the car lies in its lanes.
    Match routeRoad(const Match& m, Point p, Point d, std::optional<float> along = {}) const;
    // Whether 通行帯違反 would take the car as in the right lane but for its speed (LaneUseLaw::inRightLane)
    // at `along` on the route to the destination, heading along it, as the car now is otherwise. Public for
    // check-mac-trips, which reads a route so as planned: the autopilot can give a trip up short of a stretch
    // its lanes hold the right lane on. With `judged`, a copy of that route (the same steps) is read instead:
    // check-mac-trips clears its Route::rightHeld to measure how far that hold keeps the check off.
    bool laneUseRightLaneAt(float along, const Route* judged = nullptr) const;
    // The 画質 rows as the Preferences hold them now (Frame::effects), for the live view and a replay.
    Effects effects() const;
    // 放置駐車 (checkParked): what stops the car left behind from standing there, and the 駐車監視員's round.
    std::optional<law::Kind> parkedBan() const { return leftCar.ban; }
    const ParkingPatrol& parkingPatrol() const { return patrol; }

  private:
    // The pursuit books what the units see and judges the stop by the indicators (PoliceChase.cpp), as
    // main.ts's PursuitHost hands pursuitDirector.ts its book.
    friend class Police;
    void resetOnRoad(const Match& spawn);
    // The car put where `arrival` says for `place`, held on a deck unless `hold` is off; logged when a
    // 移動 is under way.
    void land(const Place& place, const Arrival& arrival, bool hold = true);
    // R (main.ts placeOnStreet): a car on a deck back into the deck's
    // left lane, the way it runs, held; else the nearest street.
    void replaceOnRoad();
    double pendingTicks = 0;
    float viewYaw = 0, turnReset = 0, flowTime = 0, statusTime = 0, routeTime = 0;
    // Ticks until the recording's next frame. Why not a float countdown of 1 / replayHz s: 0.1 less 12 ×
    // 1/120 in float leaves a sliver above 0, so a frame came every 13 ticks (9.2 Hz, 26 s for 240 frames).
    int historyTicks = 0;
    float lastViewAngle = 0;
    int lastViewMode = -1;
    // The direction the camera looks along (heading), as frame() places it.
    float viewAngle() const;
    // What makes the view jump rather than turn: the camera, the rear view, on foot, in a taxi.
    int viewMode() const;
    void followView(float dt);
    // signalledOff: the 発進 合図 (moveOff below) was given at this standstill.
    bool repeatedApproach = false, signalledOff = false;
    // The glass has been stepped since it was last fresh, so switching the drops off dries it.
    bool glassStepped = false;
    int trafficWaitTicks = 0;
    // speedPastWalls as last asked (pilot).
    float wallSpeed = std::numeric_limits<float>::infinity();
    Touches lastImpact;
    // lastSpoken: the last guidance line (navGuide.ts lastGuidanceAt), none yet at the start as the Web's −∞.
    float forget = 0, lastSpoken = -1e9f, stationary = 0;
    float phoneTime = 0, replayTime = 0;
    // When getting in while suspended was last warned (menuTime; main.ts unlicensedWarnedAt): a second
    // press within suspendedAskS gets in.
    float unlicensedWarnedAt = -1e9f;
    // ミラーの飾り's first-time hint (main.ts firstCharmTip): seconds of driving until it is told, 0 for
    // none to come. Here, not beside noticeTime: there its 4 bytes shifted the 16-byte members after it and
    // put Game over clang-tidy's padding limit; here they fill the gap before signalLaw.
    float charmHintIn = 0;
    // 速度超過・逆走・通行止め・右側通行・徐行: how long each condition has held (StreetLaw.hpp).
    StreetLaw streetLaw;
    // 合図 (第53条, src/game/signalOmission.ts): when each indicator was last on (never: lowest), the
    // junction being gone through and the lane held, and where the law last looked.
    static constexpr float neverSeen = -1e9f;
    std::array<float, 2> indicatorSeen{neverSeen, neverSeen};
    SignalLaw signalLaw;
    // 進路変更禁止・転回禁止: the lane and the heading last read on the street (SignalLaw.hpp).
    SegmentLaw segmentLaw;
    // 車両横断禁止・警笛鳴らせ: the left half and the street entered (SectionLaw.hpp).
    NoCrossingLaw noCrossingLaw;
    HornLaw hornLaw;
    // 通行帯違反: since when the car has kept to the right lane (LanePlan.hpp).
    LaneUseLaw laneUseLaw;
    // 路線バス等専用通行帯・優先通行帯: since when the car has kept to the bus lane (LanePlan.hpp).
    BusLaneLaw busLaneLaw;
    // 追越し禁止・はみ出し禁止: the cars seen ahead, the sideways positions and a pass waiting
    // (Overtake.hpp).
    OvertakeLaw overtakeLaw;
    std::optional<Point> lawPrevious;
    // 放置駐車 (ParkingLaw.hpp): the 駐車監視員, and what the car left behind stands on. Why judged once
    // and kept, not every tick as main.ts does: the car does not move while its driver is away, and once
    // a taxi has taken them out of the survey its street is no longer loaded.
    ParkingPatrol patrol;
    struct {
        bool judged = false;
        std::optional<law::Kind> ban;
    } leftCar;
    // They set out, or went on to the next part of their round, which `before` was not: laid, moved, logged.
    void walkWardens(ParkingPatrol::State before);
    // A little of their way, on each tick from the car's being left until they set out.
    void layWardensAhead();
    // They and the 確認標章 on the car, into the frame.
    void renderWardens(Frame& frame) const;
    // 発進 (autoDriver.ts moveOff): seconds of 合図 still to give before moving off. Kept here, not
    // in Guidance, so a new route does not restart it.
    float moveOff = 0;
    float hornHeld = 0;
    // The road under `p` as the 合図 check locates it (checkRules), none off the carriageway.
    Match lawRoad(Point p, Point d, std::optional<float> along = {}) const;
    // The autopilot's speed that keeps it from passing where 追越し禁止 is in force (∞: no such car).
    float keepBehind() const;
    // The autopilot's speed that keeps the 専用通行帯 and the 優先通行帯 from counting it (∞: counted by
    // neither where it is).
    float keepOutOfBusLane() const;
    // The traffic's buses as the bus lane rules see them (model "bus"), for the rules and the autopilot
    // alike.
    vector<BusSeen> busesSeen() const;
    // The route the 専用通行帯 rule reads 左折の準備 on (checkBusLanes), none without one.
    const Route* busLaneRoute() const;
    // Returns the 合図 check's isInTurn after this look, which 進路変更禁止 reads.
    bool checkSignals(const Match& m, float kmh, bool jumped);
    // 進路変更禁止 and 転回禁止 on the road `m` (lawRoad), `turning` as checkSignals returned it.
    void checkSegments(const Match& m, bool turning, bool jumped);
    SignalRecord signalRecord(const SignalSample& sample) const;
    void forgetSignals();
    int pilotIndicator(float dt, float request, bool& hold);
    float frontGap() const;
    float stopAhead() const;
    // How far (m) the pilot gets at `target` before the car itself comes within 2 cm of a wall, within
    // `reach`. `squeeze`: up to the wall itself while the car is too slow for a touch to be an accident.
    std::optional<float> wallAhead(float target, float reach, bool squeeze = false) const;
    // The speed that takes the pilot's car past the walls it would brush: no limit (infinity) where a
    // `request` over 1.2 m/s clears them, else 3, 2 or, creeping up to the wall itself, 1.2 m/s, and 0
    // where even that brushes one.
    float speedPastWalls(float request) const;
    // How long the horn has sounded at the wheel, every tick; checkHorn judges it.
    void timeHorn(float dt);
    void checkHorn();
    // 車両横断禁止 and 警笛鳴らせ on the road `m` (lawRoad), before the horn is judged (checkHorn).
    void checkSections(const Match& m, bool jumped);
    // 追越し禁止 and はみ出し禁止 against the traffic's cars, on the road `m` (lawRoad).
    void checkOvertaking(const Match& m, bool jumped);
    // 通行帯違反 on the road `m` (lawRoad), against the next turn of the route being followed.
    void checkLaneUse(const Match& m);
    // 路線バス等専用通行帯 and 優先通行帯 on the road `m` (lawRoad), against the next turn of the route being
    // followed and the traffic's buses.
    void checkBusLanes(const Match& m);
    // The autopilot's horn before a street under 警笛鳴らせ (Game::pilot).
    void pilotHornAhead();
    // 放置駐車: a car left where parking or stopping is prohibited, and the 駐車監視員 who find it.
    void checkParked();
    // 無灯火, 座席ベルト and 警音器: what the driver does in the seat, on whatever road.
    void checkCabin();
    // 携帯電話, as the phone's page is opened.
    void checkPhone();
    uint32_t serial = 0;
    // savedAt for a record booked now (realClock above).
    int64_t recordTime() const;
    // 違反の記録を見る: opened over the page it was asked from, on its last page (main.ts openReview).
    void openReview();
    // 交通切符 of `records` over the current page; closeTicket takes it (citing them when it must be
    // taken) and goes back.
    void showTicket(vector<Ticket> records, bool mustAccept, Ticket::Detector by);
    void closeTicket();
    // Where and when the car last stood still (stopLine.ts lastStop): what a 一時停止 asks. By place, not by
    // stop line: a new survey numbers its lines afresh, and the stop just made there still counts.
    struct Stood {
        Point p;
        float at;
    };
    std::optional<Stood> lastStood;
    std::map<string, float> violations;
    std::deque<Frame> replay;
    void tick(float dt);
    // The accident (Emergency.cpp, emergency.ts): someone struck, the step of it with the traffic's, a called
    // vehicle one step on its way in, and the driver gone without calling 119 (`left`: by the distance).
    void startIncident(int victim);
    void updateIncident(float dt);
    void driveResponder(Incident::Service service, float dt);
    void flee(bool left, float gap);
    void rainOnGlass();
    void hangCharms();
    // Tells ミラーの飾り's first-time hint once its wait is over (charmHintIn).
    void hintCharm(float dt);
    // The ETC gates' bars up while a car is at them, else down.
    void turnGateBars(float dt);
    void navigate();
    // 安全運転支援 every NOTICES_EVERY at the wheel (navGuide.ts collect, then speakNotice): the fixed
    // オービス within ORBIS_RANGE on the way ahead (the guidance's or the autopilot's route, else the street
    // followed), on the car's layer; the one to say goes to the voice. None on foot or in a taxi.
    void updateNotices();
    // survey: the same trip on a new survey (changeCity), not a route set afresh.
    void replan(bool survey = false);
    void pilot(float dt);
    void movement(float dt);
    void contacts(const Pose& before);
    // own: the car's speed going into the blow; victim: what the blow gave the person struck (m/s).
    void reportContact(float own, Impact impact, Struck what, const std::optional<Traffic::Contact>& hit,
                       float victim = 0);
    void checkRules();
    // 信号無視 and 指定場所一時不停止等 at the stop lines the car's centre crossed since `before`; `m` is
    // the road under it. None is judged where there is no `before` (the car jumped).
    void checkStopLines(std::optional<Point> before, const Match& m);
    // book without the stamp; whether the ticket was entered (not refused by the rules, the taxi or the
    // cooldown). The 放置違反金 enters its ticket so and stamps its own seal (main.ts chargeOwner).
    int enter(const Ticket& charge, float cooldown, std::optional<float> incidentMps = std::nullopt,
              Ticket::Detector by = Ticket::Detector::Spot);
    Ticket* findTicket(int id);
    void startMission(bool trip);
    Traffic::Player trafficPlayer() const;
    float footHeight(Point p) const;
    bool walkClear(Point from, Point to, float height) const;
    std::optional<Point> exitPoint() const;
    std::optional<Driver> availableTaxi() const;
    void door();
    void taxi();
    void visit();
    void arrive();
    void environmentUpdate();
    // Before the driver ends the day themself: with someone hurt still lying there and 119 not called, they
    // are leaving the scene (第72条第1項). Booked, and logged hit_and_run with reason day (Emergency.cpp).
    void leaveSceneForDay();
    // 今日の運転を終える (main.ts endDay): the 行政処分 decided, day_end logged, 1 日の終わり shown.
    void endDay();
    // The arrest screen for a ひき逃げ (main.ts showArrest): caught there and then, or `later` after a
    // getaway.
    void showArrest(bool later);
    // 翌日へ (main.ts #day-next): the 行政処分 carried out, a day of suspension served, the next date.
    void nextDay();
    // The オービス the car's move from `before` crossed (main.ts's orbis.check): within CHECK_REACH of the
    // camera line and on its layer, over the threshold in a covered lane, not fired in COOLDOWN_MS. Each
    // flashes and photographs. Judged as checkRules judges (not with the rules off, on foot, in a taxi or
    // with the licence suspended), every tick of the move.
    void checkOrbis(const Pose& before);
    // The photo of `site` at `kmh` in `lane` (main.ts's orbis hit): the 速度超過 of the excess as an
    // uncaught record whose 出頭通知書 comes by post (noticeTicket, by orbis or orbisPortable), or the
    // speed check's open record of the last PHOTO_JOINS_MS rewritten to it; logs orbis_fired.
    void photograph(const orbis::Site& site, int lane, float kmh);
    // main.ts executeSanction: the licence handed in for the pending 処分, the points cleared, a 前歴 more.
    void executeSanction();
    void talk();
    void pauseAt(Screen next);
    bool mapAction(Action action, int parameter);
    void wideTap(double x, double y);
    void searchMap();
};
// Whether the desktop passes a key's action (keyAction) on to the game now: on a map only its own keys
// and the ones that leave it, out of play the ones the pages answer (Shift+O among them, from the
// pause). Platform.cpp.
bool keyPassed(const Game& game, Action act);
// The Web build's VIOLATIONS table (src/game/traffic.ts), read into LawRules.hpp at build time.
const law::Spec& lawSpec(law::Kind kind);
// The kind as the Web names it: its VIOLATIONS key, or "speed" (the logs, the history, the tips, the API).
string lawKey(law::Kind kind);
// The kind named so (lawKey), if the table has it.
std::optional<law::Kind> lawKind(std::string_view key);
Ticket charge(law::Kind kind, string detail = {});
Ticket speedTicket(int excess, bool expressway);
Ticket injuryTicket(float victimKmh);
string fineText(const Ticket& ticket);
// The subtitle a caught record is told with (traffic.ts formatViolation): its name, points and 反則金.
string ticketLine(const Ticket& ticket);
string duration(float seconds);
string metres(float length);
string timeLabel(float hour);
// The lines of 出典・ライセンス: Game::rows counts what the Overlay draws.
vector<string> creditLines(const Catalog& catalog);
} // namespace tokyo
