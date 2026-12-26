import RAPIER from "@dimforge/rapier3d-compat";
import {
  DoubleSide,
  Frustum,
  Group,
  Matrix4,
  MathUtils,
  type Object3D,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Sphere,
  Vector2,
  Vector3,
} from "./gpu";
import type { z } from "zod";
import { BUILDING_COLLIDER_RADIUS, RECENTER_DISTANCE, SPAWN, TERRAIN_ZOOM } from "./config";
// As a namespace: main has its own `t`s (times, taxis) in inner scopes.
import * as i18n from "./i18n";
import { formatClock, formatDay, formatNumber, formatYen } from "./i18n/format";
import { lawRef, recordPlace, violationDetail, violationName } from "./i18n/law";
import { inJapanese } from "./i18n/reverse";
import { localUtterance } from "./i18n/speech";

const SPAWN_DEFAULT = { ...SPAWN, label: () => i18n.t("start.default") };
import {
  GRAPHICS,
  PHONE_KIND_NOW,
  PHONE_TOWN_OPEN,
  PHONE_TOWN_PARAM,
  pixelRatioFor,
  QUALITY,
} from "./device";
import { startPhoneTownHud } from "./debug/phoneTownHud";
import { armWatch, pageStorage } from "./phoneTownWatch";
import { buildGraphicsPanel, buildTitlePreset } from "./game/graphicsPanel";
import { savedStart, savedVoice, saveVoice } from "./game/titlePrefs";
import type { GraphicsSettings } from "./graphics";
import { expandPois, GeoidGridSchema, PoiFileSchema, type Category, type Poi } from "./data/schema";
import { haversineMeters } from "./geo/ellipsoid";
import { AreaIndex, type AreaFile, type AreaHit } from "./geo/areas";
import { LocalFrame } from "./geo/frame";
import { Geoid } from "./geo/geoid";
import { latToTileY, lonToTileX } from "./geo/tiles";
import { NpcBrain } from "./ai/llm";
import { Voice } from "./ai/tts";
import type { Surroundings } from "./ai/dialogue";
import { GameAudio } from "./game/audio";
import { clockStep, gameStep } from "./game/frameClock";
import { RuleEngine, streetRules } from "./rules/engine";
import { JARTIC } from "./rules/sections";
import type { RuleEvent, RuleVehicle } from "./rules/types";
import type { HornRule } from "./rules/street/horn";
import { stopAheadWithin, type StopAheadWorld } from "./game/stopAhead";
import {
  type IndicatorMemory,
  isSignalOmitted,
  isTurnSignalOmitted,
  LANE_COUNT_KMH,
  noteIndicators,
  SIGNAL_COOLDOWN_MS,
  type SignalRecord,
  signalRecord,
  turnSignalSide,
} from "./game/signalOmission";
import { JunctionTurns } from "./game/junctionTurn";
import { FrameWork } from "./game/frameWork";
import { SerialWork } from "./game/serialWork";
import {
  Arrival,
  COVERED_SLICE_MS,
  HELD_TOAST_GAP_MS,
  PACE_AFTER_LIFT_MS,
  type ArrivalGates,
  type ArrivalKind,
} from "./game/arrival";
import { ArrivalScreen } from "./game/arrivalScreen";
import { streetSearchEnd } from "./game/streetSpawn";
import { deadEndAhead } from "./world/expresswayEnds";
import { ConversationController } from "./game/conversation";
import { Walker } from "./game/walker";
import { ChaseCamera } from "./game/camera";
import { createLowCar, loadCarModels } from "./game/carModel";
import { Speedometer } from "./game/speedometer";
import { CROSSWALK_HALF_M, LEFT_CAR_M, NO_STOPPING_M, PARKED_ROAD_M } from "./game/parkingLaw";
import { KERB_OUT_M, ParkingPatrol, STICKER, STICKER_COLOR } from "./game/parkingPatrol";
import { GROUND_QUERY_GROUPS } from "./physics/groups";
import { CollisionStarts } from "./physics/collisionStarts";
import { centralImpact, massContactsFor, restitution, type Impact } from "./physics/massContacts";
import { ADULT_KG } from "./physics/masses";
import { STAMP_WORDS, Stamps, shortLabel } from "./game/stamp";
import { NavGuide } from "./game/navGuide";
import { StreetFurniture, type Places } from "./world/streetFurniture";
import { Rooftops } from "./world/rooftops";
import { StreetLights } from "./world/streetLights";
import { wheelPrints, resetTracks } from "./world/snowTracks";
import { loadStationPlazas, StationPlazas } from "./world/stationLight";
import { loadLevelCrossings } from "./world/levelCrossingData";
import { placeLevelCrossings } from "./world/levelCrossingPlace";
import { LevelCrossings } from "./world/levelCrossings";
import { forceCrossingPhase, type CrossingPhase } from "./world/levelCrossingCycle";
import { FarLights } from "./world/farLights";
import { UtilityPoles } from "./world/utilityPoles";
import { RailViaducts } from "./world/railViaducts";
import { COLUMN_SIDE } from "./world/railViaductAssumptions";
import { Signboards } from "./world/signboards";
import { SIGNBOARD_CLEARANCE } from "./world/signboardAssumptions";
import { StreetTrees } from "./world/streetTrees";
import { plazaBeds } from "./world/plazaHedges";
import { WoodsTiles } from "./world/woodsData";
import { planWoodTreesSteps, WOOD_REACH } from "./world/woodTrees";
import { StreetTreeTiles } from "./world/streetTreeData";
import { sightLines } from "./world/streetTreePlan";
import { dayOfYear } from "./world/streetTreeSeason";
import { PolygonIndex } from "./world/polygonIndex";
import { KerbLine } from "./world/kerbLine";
import { crosswalkMouthsOf } from "./world/crosswalkMouths";
import { OrbisDevices, PHOTO_JOINS_MS } from "./world/orbis";
import { jstDateAt } from "./geo/sun";
import { Kerbside, frontOf } from "./world/kerbside";
import { ChainSpots } from "./world/chainSpots";
import { loadChainParts } from "./world/chainParts";
import { loadStreetGear } from "./world/streetGear";
import { loadChainSpots } from "./world/chainSpotsData";
import { gameClock, tokyoDate, type GameClock } from "./world/ruleTime";
import { planRoute } from "./game/navigation";
import { RouteArrows } from "./game/routeArrows";
import { RoboTaxi, type TaxiWorld } from "./game/robotaxi";
import { AutoDriver, kerbLeft, keepLeftOffset, type DriveObstacle } from "./game/autoDriver";
import { DrivingRoutePlanner } from "./game/drivingRoutePlanner";
import { rapierClearance } from "./game/autoRecovery";
import { halfLengthOf, type DriveSource } from "./game/autoTraffic";
import { RIDER_HALF_WIDTH } from "./game/kerbPass";
import { recordedFigures, roadwayRiders, SidePassWatch } from "./game/sidePassing";
import { CAR_HALF } from "./physics/carBody";
import { loadSignalModels } from "./world/signalModels";
import { loadBicycleModels } from "./world/bicycleModel";
import { pavementBicycleCapAt, pavementBicycleShareOfCrowd } from "./world/bicycleVolume";
import { SidewalkNetwork } from "./world/sidewalks";
import {
  DRAWN_CUT_DOWN,
  type PavementPolygon,
  Pavements,
  PavementTiles,
  plateauRetryIn,
  type RoadAreaPolygon,
} from "./world/pavements";
import { PavingCompute } from "./world/pavingCompute";
import { planSidewalkSteps, planSummary } from "./world/sidewalkPlan";
import { crosswalkCutDowns, KerbCutDowns } from "./world/kerbCutDowns";
import { type PavingArrival, PavingOrder } from "./world/pavingOrder";
import {
  askedStart,
  inBounds,
  initStartPicker,
  readStart,
  sessionHere,
  START_ENTRANCES,
  START_LANDMARKS,
  START_STATIONS,
  startAt,
  takeStartOutOfUrl,
} from "./game/startPoint";
import { searchOnlySpots, StartMap, startSpots } from "./game/startMap";
import { handOn, isNearPrivate, shareUrl } from "./game/placeShare";
import { PositionLink } from "./game/positionLink";
import { renderCredits } from "./game/credits";
import { Input, keyFor, LOOK_KEYS } from "./game/input";
import { Minimap } from "./game/minimap";
import { WIDE_SPOT_STYLE, WideMap } from "./game/wideMap";
import { Missions } from "./game/missions";
import { PoiField } from "./game/pois";
import { captureFailure, loadSeed, reproUrl, setDiagnosticsState } from "./diagnostics";
import { error as logError, log, newSpan, recentLogs, warn, type Span } from "./log";
import type { LogFields } from "./logEvents";
import { Vehicle, type DriveInput } from "./physics/vehicle";
import { Buildings } from "./world/buildings";
import { DemStore } from "./world/dem";
import {
  Environment,
  GAME_TIME_SCALE,
  TIME_LABEL,
  TIME_MODES,
  type TimeMode,
  WEATHER_LABEL,
  WEATHER_MODES,
  type WeatherMode,
  type WeatherMoment,
} from "./world/environment";
import { LAMPS_NIGHT } from "./world/skyLight";
import { Terrain } from "./world/terrain";
import { groundDetail } from "./world/groundMaterials";
import { LanduseStore } from "./world/landuseData";
import { drawnEllipsoidalAt, drawnGridOf, drawnGroundY } from "./world/terrainSurface";
import { TokyoTide } from "./world/tide";
import { WaterLayer } from "./world/water";
import { ExpresswayDecks } from "./world/expresswayDeck";
import { CutRelay, GroundCuts, localCutTest } from "./world/groundCuts";
import type { XwRoadInput } from "./world/expresswayRoads";
import { Pedestrians, type Pedestrian, type RiderBox } from "./world/pedestrians";
import {
  RegulationTiles,
  isInForce,
  type AppliedRegulations,
  type RegulationData,
} from "./world/regulations";
import { carriagewayWidth, laneOfOffset } from "./world/laneChange";
import { lanesUnderPavement, sectionSummary } from "./world/roadMarkings";
import { leftOf, speedLimit, type RoadGraph, type RoadLine, type Segment } from "./world/roads";
import { laneChangeSide, laneCountedIn } from "./world/laneLinks";
import {
  GroundVelocity,
  needsRoadLoad,
  ROAD_LEAD_MAX_M,
  ROAD_LEAD_S,
  ROAD_PREFETCH_MAX_M,
  ROAD_PREFETCH_S,
  TOWN_LEAD_MAX_M,
  TOWN_LEAD_S,
} from "./world/lookahead";
import { RoadNetworkBuilder } from "./world/roadNetworkBuilder";
import type { RoadNetwork } from "./world/roadNetworkData";
import { RoadAreaSurface, RoadSurface } from "./world/roadSurface";
import { ROAD_TILE_ZOOM, RoadTiles } from "./world/roadTiles";
import { TrafficControl, type LightState } from "./world/trafficControl";
import { letsDriverGo } from "./signals/plan";
import { ExpresswayWatch, type OtherVehicle } from "./game/expresswayWatch";
import { GodMode } from "./game/godMode";
import { TrafficSigns, loadSignModels, pumpSignFaces } from "./world/signs";
import { signClashReport } from "./world/signClash/gather";
import { DeckOverhead } from "./world/deckOverhead";
import { pumpBoardFaces } from "./world/boardFacePool";
import {
  bindSignFaceRenderer,
  debugSignFaces,
  markPlayerHeadlamps,
  updateSignLamps,
} from "./world/signFaces";
import { GuideSigns } from "./world/guideSigns";
import { ExpresswaySigns } from "./world/expresswaySigns";
import { EntranceMarks } from "./world/entranceMarks";
import type { XwEntrance } from "./expressway/format";
import { boardNames } from "./signs/board/content";
import { createHuman, disposeHuman, loadHumanModels } from "./world/human";
import { loadFacadeTextures } from "./world/facade";
import type { SingleFileGuest, SingleFileUser } from "./world/singleFile";
import { TrafficAI } from "./world/traffic-ai";
import { CrowdPlanner, dayWeight, extraWitnesses } from "./world/crowdVolume";
import { loadStrollerModel } from "./world/strollerModel";
import { StrollerPlanner, strollerCap, type StrollerShares } from "./world/strollerShare";
import { jstHourOfMs, volumeAtHour } from "./world/trafficVolume";
import {
  formatViolation,
  injuryViolation,
  SESSION,
  speedViolation,
  TrafficLaw,
  VIOLATIONS,
  type Violation,
  type ViolationContext,
  type ViolationRecord,
  violationSpan,
} from "./game/traffic";
import { REPLAY_LEAD_MS, renderReview, SHOT_HEIGHT, SHOT_QUALITY, SHOT_WIDTH } from "./game/violationReview";
import { loadViolations, SAVE_INTERVAL_MS, saveViolations, ViolationSync } from "./game/violationStore";
import { ClipPose, CLIP_AFTER_MS, CLIP_BEFORE_MS, cutClip } from "./game/replayClip";
import { buildActor } from "./game/replayActors";
import { renderTicket } from "./game/ticketForm";
import {
  LINGER,
  MAX_PATROLS,
  OFF_DUTY_M,
  ONCOMING_SHARE,
  PATROL_EVERY_MS,
  PATROL_FIRST_MS,
  PolicePatrol,
  SPAWN_CLEAR_M,
  SPAWN_TRIES,
  patrolKind as drawPatrolKind,
  type PatrolKind,
} from "./game/policePatrol";
import { PursuitDirector } from "./game/pursuitDirector";
import { isEnforcing } from "./game/pursuitEscalation";
import { CONTACT_COOLDOWN_MS } from "./game/pursuitLaw";
import { SPEECH_FALLBACK } from "./game/spatialAudio";
import { loadPursuitModels, PursuitScene } from "./game/pursuitScene";
import type { StopSite } from "./game/trafficStop";
import {
  HORN_COOLDOWN_MS,
  HORN_HELD_S,
  HORN_PEOPLE_M,
  HORN_VEHICLES_M,
  NO_LIGHTS_COOLDOWN_MS,
  NO_LIGHTS_KMH,
  NO_LIGHTS_NIGHT,
  PHONE_COOLDOWN_MS,
  PHONE_KMH,
  SEAT_BELT_COOLDOWN_MS,
  SEAT_BELT_KMH,
} from "./game/cabinLaw";
import { CarControls, type AutoContext } from "./game/carControls";
import { Cockpit } from "./game/cockpit";
import { CHARM_TIP, firstCharmTip, MirrorCharms } from "./game/mirrorCharm";
import { CarNavi } from "./game/carNavi";
import { displayOffset, NaviTv } from "./game/naviTv";
import type { TvInfo } from "./game/tvRules";
import { buildToolbar, labelToolbar } from "./game/toolbar";
import { flashShutter, saveScreenshot } from "./game/screenshot";
import { mountPadSettings } from "./game/padSettings";
import { AHEAD_M, AHEAD_UP_M, IN_VIEW_NDC, MotionBlur } from "./world/motionBlur";
import { Bloom, bloomSettings } from "./world/bloom";
import { AutoExposure } from "./world/autoExposure";
import { LensFlare } from "./world/lensFlare";
import { ContactShade } from "./world/contactShade";
import { StreetAir } from "./world/streetAir";
import { StreetMirror } from "./world/streetMirror";
import { StreetBounce } from "./world/streetBounce";
import { createRenderer } from "./render/renderer";
import { drawShadowsOf, FrameComposer } from "./render/frame";
import { NoticeLog, type NoticeKind } from "./game/noticeLog";
import { loadHome, saveHome, searchPlaces, type Home, type Place as WarpPlace } from "./game/warp";
import { expresswayMode } from "./game/expresswayFlag";
import { byDistance, renderPlaceList } from "./game/placePicker";
import {
  deckLanding,
  deckPose,
  END_CLEARANCE_M,
  entranceLanding,
  type EntranceEnd,
  type EntranceLanding,
  EXPRESSWAY_AKA,
  expresswaySpots,
  fetchExpresswayTiles,
  LANE_WIDE_M,
  type XwWarpSpot,
} from "./game/expresswayWarp";
import {
  DECK_REPLACE_REACH_M,
  type DeckHold,
  deckWarpStep,
  isStallMuted,
  isStopExcused,
  stepDeckHold,
} from "./game/deckHold";
import { OPERATOR_KEY } from "./game/roadNames";
import { loadDestinations, type Destination } from "./game/destinations";
import {
  charmOf,
  DEFAULT_PREFS,
  loadPrefs,
  renderKeyList,
  savePrefs,
  volumeOf,
  SEAT_RANGE,
  seatOf,
  type ControlPrefs,
} from "./game/controlsHelp";
import { CAMERA_LABEL, ReplayDirector, ReplayRecorder, type Pose, type ReplayCamera } from "./game/replay";
import {
  createVehicle,
  loadVehicleModels,
  type VehicleInstance,
  type VehicleKind,
} from "./game/vehicleModels";
import { hiddenFootprints, landmarkPlaces, walledFootprints } from "./world/landmarkEntry";
import { fetchLandmarks, Landmarks } from "./world/landmarks";
import { formatCount, postSpan, SocialFeed, type SocialPost, type SocialWorld } from "./game/social";
import type { PraiseKind } from "./game/socialTexts";
import { WitnessPhones } from "./game/witnessPhones";
import { appTile, SocialApp } from "./game/socialView";
import { SOCIAL_APP_NAME } from "./game/socialTheme";
import { WitnessShot } from "./game/witnessShot";
import { Darkroom } from "./game/darkroom";
import { DueQueue } from "./game/frameSlices";
import { frameStats, longFramesDuring, perf, round, watchFrames } from "./game/perf";
import { adviceFor } from "./game/drivingTips";
import { DAYS_PER_YEAR, decideSanction } from "./game/sanctions";
import { EmergencyResponse, EN_ROUTE, loadAmbulanceModel } from "./game/emergency";
import { judgePedestrianBlow } from "./game/pedestrianBlow";
import { JUMP_METRES, STANDING_KMH } from "./game/motion";
import { ACCIDENT_COOLDOWN_MS, judgeVehicleBlow, ownKmhIntoBlow, POST_HALF_M } from "./game/vehicleBlow";
import { Phone } from "./game/phone";
import { Transit } from "./world/transit";
import { Bicycles, riderBoxesOf, walkersOf } from "./world/bicycles";
import type { RoadUser } from "./world/bicycleRide";
import { fetchTokyoObservation } from "./world/weather";
import { classOf, isDrivable, isExpressway, sourceOf, usesGroundSurface } from "./world/roadClass";
import { retireObject } from "./render/retire";

const LIGHT_KEY = {
  green: "hud.signal.green",
  yellow: "hud.signal.yellow",
  red: "hud.signal.red",
  flashingYellow: "hud.signal.flashingYellow",
  flashingRed: "hud.signal.flashingRed",
  off: "hud.signal.off",
} as const satisfies Record<LightState, string>;
/** What the car hit (`name` fills the pedestrian's). */
const ACCIDENT_KEY = {
  pedestrian: "accident.pedestrian",
  vehicle: "accident.vehicle",
  building: "accident.building",
  pole: "accident.pole",
} as const;

// ---------- Words on screen (the Japanese tables stay for the AI's context and the records) ----------
const TIME_KEY: Record<TimeMode, i18n.MessageKey> = {
  real: "time.label.real",
  morning: "time.label.morning",
  day: "time.label.day",
  evening: "time.label.evening",
  night: "time.label.night",
};
const WEATHER_KEY: Record<WeatherMode, i18n.MessageKey> = {
  real: "weather.label.real",
  auto: "weather.label.auto",
  clear: "weather.label.clear",
  rain: "weather.label.rain",
  snow: "weather.label.snow",
  snowpack: "weather.label.snowpack",
};
const CAMERA_KEY = {
  chase: "camera.chase",
  far: "camera.far",
  hood: "camera.hood",
  cockpit: "camera.cockpit",
} as const satisfies Record<string, i18n.MessageKey>;
const REPLAY_CAMERA_KEY: Record<ReplayCamera, i18n.MessageKey> = {
  auto: "replay.camera.auto",
  chase: "replay.camera.chase",
  front: "replay.camera.front",
  side: "replay.camera.side",
  roadside: "replay.camera.roadside",
  heli: "replay.camera.heli",
  wheel: "replay.camera.wheel",
  cockpit: "replay.camera.cockpit",
  witness: "replay.camera.witness",
};
// One sentence per unit rather than the unit in a slot: English needs "a"/"an" and "the" with each.
const SEEN_BY_KEY: Record<PatrolKind, i18n.MessageKey> = {
  patrol: "notify.seenBy.patrol",
  unmarked: "notify.seenBy.unmarked",
  shirobai: "notify.seenBy.shirobai",
};
const ESCAPED_KEY: Record<PatrolKind, i18n.MessageKey> = {
  patrol: "notify.escaped.patrol",
  unmarked: "notify.escaped.unmarked",
  shirobai: "notify.escaped.shirobai",
};
/** pois.json's categories by id (their labels in the data are Japanese). */
const CATEGORY_KEY: Partial<Record<string, i18n.MessageKey>> = {
  culture: "mission.category.culture",
  landmark: "mission.category.landmark",
  nightview: "mission.category.nightview",
  facility: "mission.category.facility",
  sports: "mission.category.sports",
  station: "mission.category.station",
  water: "mission.category.water",
  waterbase: "mission.category.waterbase",
  shelter: "mission.category.shelter",
  destination: "mission.category.destination",
};
/** destinations.json's kinds (station, temple …) in the language in force. */
const DEST_KIND_KEY: Partial<Record<string, i18n.MessageKey>> = {
  station: "destKind.station",
  airport: "destKind.airport",
  government: "destKind.government",
  temple: "destKind.temple",
  shrine: "destKind.shrine",
  church: "destKind.church",
  worship: "destKind.worship",
  zoo: "destKind.zoo",
  aquarium: "destKind.aquarium",
  theme_park: "destKind.theme_park",
  museum: "destKind.museum",
  theatre: "destKind.theatre",
  hall: "destKind.hall",
  stadium: "destKind.stadium",
  tower: "destKind.tower",
  bridge: "destKind.bridge",
  crossing: "destKind.crossing",
  market: "destKind.market",
  shopping: "destKind.shopping",
  park: "destKind.park",
  garden: "destKind.garden",
  historic: "destKind.historic",
  attraction: "destKind.attraction",
  viewpoint: "destKind.viewpoint",
  area: "destKind.area",
};
/** A spot category's name in the language in force; the data's own label for one we don't know. */
const categoryLabel = (id: string, fallback: string): string => {
  const key = CATEGORY_KEY[id];
  return key ? i18n.t(key) : fallback;
};
/** "3 日" / "3 days" / "1 day": a count of days with its unit, for the slots that take one. */
const daysText = (n: number) => i18n.t(n === 1 ? "hud.dayOne" : "hud.days", { n: formatNumber(n) });
/** A suspended driver is warned on getting in; a second press within this long (ms) gets in. */
const SUSPENDED_ASK_MS = 5000;
/** "2 点" / "2 points" / "1 point". */
const pointsCount = (n: number) => i18n.t(n === 1 ? "hud.pointOne" : "hud.points", { n: formatNumber(n) });

/** Items in a sentence: 「A、B」 / "A, B" / 「A、B」. */
function listOf(items: readonly string[]): string {
  const locale = i18n.getLocale();
  if (locale === "ja") return items.join("、");
  // Why not "conjunction" in English: these are labels, not a sentence's end ("A, B, and C").
  const isChinese = locale === "zh";
  const style = isChinese ? "narrow" : "short";
  return new Intl.ListFormat(i18n.bcp47(), { type: isChinese ? "conjunction" : "unit", style }).format(items);
}

/**
 * The HUD's clock in the language in force (formatDay: 「10/5(月・祝)」, "Mon, 10/5 (holiday)").
 * main's clockLabel stays Japanese: the records keep it and recordClock() reads it back.
 */
function renderClock(el: HTMLElement, clock: GameClock, date: { m: number; d: number }): void {
  const dayClass = clock.holiday || clock.weekday === 0 ? "sun" : clock.weekday === 6 ? "sat" : "";
  const label = formatDay(date, clock.weekday, clock.holiday);
  const hhmm = formatClock(clock.minutes);
  if (el.textContent === `${label} ${hhmm}`) return;
  el.textContent = "";
  const day = document.createElement("span");
  day.className = `clock-day ${dayClass}`;
  day.textContent = label;
  const time = document.createElement("span");
  time.className = "clock-time";
  time.textContent = ` ${hhmm}`;
  el.append(day, time);
}

/** To 0.001 (the front pick's slants per metre). */
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Streets on the ground only: a ramp's ground connector is no place to put a car by placeOnStreet
 * (spawn is open to the expressway for the decks, there).
 */
const isGroundRoad = (seg: Segment) =>
  isDrivable(seg.line, "spawn") && !isExpressway(seg.line) && !seg.closed;
/** A ground street wide enough for a car's lane (an entrance's approach takes any length). */
const isLaneWide = (seg: Segment) => isGroundRoad(seg) && seg.line.width >= LANE_WIDE_M;
/** A street a car is put on by placeOnStreet; a narrower lane (isSpawnLane) only if none is near. */
const isSpawnStreet = (seg: Segment) => isGroundRoad(seg) && seg.line.width >= 5.5 && seg.length > 30;
const isSpawnLane = (seg: Segment) => isLaneWide(seg) && seg.length > 20;
/**
 * A car is not put on a deck facing an end wall this near (m): a few car lengths to stop in at the
 * deck's 50–60 km/h would leave nothing to drive (assumed, not a measured value).
 */
const DEAD_END_SPAWN_M = 120;
/** How far before an end wall the car on a deck is told of it (m; about 12 s at 60 km/h, assumed). */
const DEAD_END_WARN_M = 200;
/**
 * A car standing within this of a dead end's last station (m along the run, the wall's face is
 * there) is at the wall: 15 m left a car stopped one car length short of the face standing (霞が関).
 */
const DEAD_END_STOP_REACH_M = 30;
/** How long the car stands at an end wall before it is put on a street (ms, assumed). */
const DEAD_END_STOP_MS = 2500;
/** A wood's tree keeps this off a street's carriageway (m): an OSM wood drawn over the road's edge. */
const WOOD_STREET_CLEAR_M = 1.5;
/** How far the wheel is turned (of 1) before the hands take over from the autopilot. */
const OVERRIDE_STEER = 0.3;

/** Whether (x, z) is inside the ring of [x, z] points (even–odd). */
function isInRing(ring: ReadonlyArray<readonly [number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [xi, zi] = ring[i];
    const [xk, zk] = ring[k];
    const isCrossing = zi > z !== zk > z && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi;
    if (isCrossing) inside = !inside;
  }
  return inside;
}

/** A speed in m/s as km/h to 0.1 (the accident line's Δv). */
const kmh1 = (ms: number) => Math.round(ms * 36) / 10;

/** Horizontal unit vector the car's nose points along (local yaw 0 faces +Z). */
function headingVector(q: Quaternion): Vector3 {
  const f = new Vector3(0, 0, 1).applyQuaternion(q);
  f.y = 0;
  return f.normalize();
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el;
};

async function loadJson<S extends z.ZodType>(name: string, schema: S): Promise<z.infer<S> | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
    if (!res.ok) return null;
    return schema.parse(await res.json());
  } catch (error) {
    warn("data_load_failed", { file: name, error: String(error) });
    return null;
  }
}

/** The title screen's progress line; `text` runs again when the language is switched. */
function setLoading(text: () => string, progress: number): void {
  i18n.bindText($("#loading-status"), text);
  $("#loading-bar").style.width = `${Math.round(progress * 100)}%`;
}

/**
 * The toasts said while the loading screen after a 移動 or スタート is up (src/game/arrival.ts), shown
 * in order when it lifts. Why here and not at each caller: the start's own toasts, their timers and
 * whatever else speaks during the load would each need the check.
 */
let heldToasts: Array<[string, string]> | null = null;

/**
 * The pedals of the car held under the loading screen (the main loop's steps): none, no steering, the
 * handbrake on, as the roadside stop holds it (pursuitDirector.holdCar).
 */
const HELD_UNDER_SCREEN: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };

function toast(text: string, color = "#ffe14d"): void {
  if (heldToasts !== null) {
    heldToasts.push([text, color]);
    return;
  }
  const el = document.createElement("div");
  el.className = "toast";
  el.style.borderLeftColor = color;
  el.textContent = text;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), 3300);
}

/**
 * A phone's town watch (phoneTownWatch.ts): logs the town device.ts chose, and on the full town keeps
 * the run up to date from the page's events. device.ts already marked the page as on screen.
 */
function startPhoneTownWatch(): void {
  const opened = PHONE_TOWN_OPEN;
  if (opened === null) return;
  log("phone_town_chosen", {
    kind: PHONE_KIND_NOW,
    town: opened.town,
    reason: opened.reason,
    param: PHONE_TOWN_PARAM,
    crashed: opened.crashed,
    demotedNow: opened.justDemoted,
  });
  const storage = pageStorage();
  const isWatched = opened.next?.run != null && storage !== null;
  if (!isWatched) return;
  armWatch(storage, opened.next?.demoted ?? false);
}
/** The light town's notice was shown on this page (once, however many drives start on it). */
let isDemotionTold = false;

async function main(): Promise<void> {
  /**
   * The game's clock (ms, frameClock.ts gameStep): the frame loop moves it on by each frame's dt,
   * and everything timed in the world reads it (the law's timers, the police, the phone in use, the
   * replay). Handlers between frames (a key, a crash, the phone) read the last frame's. It is set
   * again to the wall time as the loop starts (`last`), so the two agree while frames are short.
   */
  let gameMs = performance.now();
  const gameNow = () => gameMs;
  /** Frames presented to the canvas (counted for the review: window.__game.presentedFrames). */
  let presentedFrames = 0;
  startPhoneTownWatch();
  setLoading(() => i18n.t("loading.physics"), 0.04);
  await RAPIER.init();

  setLoading(() => i18n.t("loading.openData"), 0.1);
  const [poiFile, geoidGrid, areaFile] = await Promise.all([
    loadJson("pois.json", PoiFileSchema),
    loadJson("geoid.json", GeoidGridSchema),
    fetch(`${import.meta.env.BASE_URL}data/areas.json`)
      .then((r) => (r.ok ? (r.json() as Promise<AreaFile>) : null))
      .catch(() => null),
  ]);
  const areas = areaFile ? new AreaIndex(areaFile) : null;
  const pois: Poi[] = poiFile ? expandPois(poiFile) : [];
  const categories: Category[] = poiFile?.categories ?? [];
  // 都営交通's stations (pois.json) and those of the other play regions (千葉駅, startPoint.ts).
  const stations = [
    ...pois
      .filter((p) => p.category === "station")
      .map((p) => ({ name: p.name, ward: p.ward, lat: p.lat, lon: p.lon })),
    ...START_STATIONS,
  ];
  // Expressway decks (P3: drivable, with colliders near the car and their chunks in the road graph),
  // on unless ?expressway=off (expresswayFlag.ts); ?expressway=bank also tilts them by the compiled
  // superelevation. With them off nothing of it runs and the streets are as before, and the start
  // screen offers none of its entrances.
  const expresswayFlag = expresswayMode(location.search);
  const startEntrances = expresswayFlag === null ? [] : START_ENTRANCES;
  // A place picked on the start map is named by its ward and town (areas.json).
  const nameAt = (lat: number, lon: number) => {
    const hit = areas?.lookup(lat, lon);
    return hit ? `${hit.ward}${hit.town}` : null;
  };
  const spawn = readStart(SPAWN_DEFAULT, stations, startEntrances, nameAt);
  initStartPicker(
    $<HTMLSelectElement>("#opt-start"),
    $("#opt-start-note"),
    stations,
    spawn,
    startEntrances,
    nameAt,
  );
  // スタート地点を地図で選ぶ (game/startMap.ts).
  const startMap = new StartMap({
    dialog: $<HTMLDialogElement>("#start-map"),
    canvas: $<HTMLCanvasElement>("#start-map-canvas"),
    query: $<HTMLInputElement>("#start-map-query"),
    results: $("#start-map-results"),
    chosen: $("#start-map-chosen"),
    go: $<HTMLButtonElement>("#start-map-go"),
    zoomIn: $<HTMLButtonElement>("#start-map-in"),
    zoomOut: $<HTMLButtonElement>("#start-map-out"),
    spots: () => startSpots({ home: SPAWN, landmarks: START_LANDMARKS, entrances: startEntrances, stations }),
    extra: () => {
      const label = new Map(categories.map((c) => [c.id, categoryLabel(c.id, c.label)]));
      const spots = pois
        .filter((p) => p.category !== "station")
        .map((p) => ({
          name: p.name,
          kind: label.get(p.category) ?? p.category,
          ward: p.ward,
          lat: p.lat,
          lon: p.lon,
        }));
      return searchOnlySpots(spots, areas?.townPoints() ?? []);
    },
    areas,
    nameAt,
    // In a town of areas.json (the 23 wards, 千葉市中央区; on land); without the towns, the regions' boxes.
    canStart: (lat, lon) => (areas ? areas.lookup(lat, lon) !== null : inBounds(lat, lon)),
    current: { lat: spawn.lat, lon: spawn.lon, value: askedStart(), label: spawn.label },
    onStart: startAt,
  });
  const startMapButton = $<HTMLButtonElement>("#opt-start-map");
  startMapButton.addEventListener("click", () => startMap.open());
  startMapButton.disabled = false;
  // Read: no coordinates left in the address bar (a reload of the tab still starts there).
  takeStartOutOfUrl();
  // The HUD's latitude and longitude, and ?start= kept at the player's place (game/positionLink.ts).
  const positionLink = new PositionLink($("#latlon"), spawn, toast, sessionHere());
  // Where the day starts and ends (the street the game put the car on). Read and marked before the
  // first await: the start picker above is live, and a change there reloads with another start
  // chosen, so marking later left an old home near 現在地 unmarked (game/positionLink.ts).
  const savedHome = loadHome();
  // Marked near the browser's position, and an old unmarked one after 現在地 was chosen (game/positionLink.ts).
  let home: Home | null = positionLink.savedHome(savedHome, savedStart());
  const isNewlyMarked = home?.nearHere !== savedHome?.nearHere;
  if (home && isNewlyMarked) saveHome(home);
  log("data_loaded", { pois: pois.length, geoid: geoidGrid !== null });

  setLoading(() => i18n.t("loading.renderer"), 0.14);
  const { renderer, info: renderInfo } = await createRenderer(
    $<HTMLCanvasElement>("#scene"),
    QUALITY,
    i18n.t("graphics.gpuRequired"),
  );
  // The sign faces' array textures are written on the GPU directly (world/signFaces.ts).
  bindSignFaceRenderer(renderer);
  // The frame is drawn into one HDR target and tone-mapped once (render/frame.ts).
  const composer = new FrameComposer(renderer);
  const scene = new Scene();
  const camera = new PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.5, 40000);

  const dem = new DemStore(new Geoid(geoidGrid));
  setLoading(() => i18n.t("loading.models", { place: spawn.label() }), 0.18);
  // 車内視点 (loaded with the other models, attached to the player's car once it exists).
  const cockpit = new Cockpit();
  // ミラーの飾り: hung in the car once both it and the cockpit (whose mirror they hang from) exist.
  const mirrorCharms = new MirrorCharms();
  await Promise.all([
    dem.load(
      Math.floor(lonToTileX(spawn.lon, TERRAIN_ZOOM)),
      Math.floor(latToTileY(spawn.lat, TERRAIN_ZOOM)),
    ),
    loadCarModels(),
    loadVehicleModels(),
    loadBicycleModels(),
    cockpit.load(),
    mirrorCharms.load(),
    loadSignModels(),
    loadSignalModels(),
    loadAmbulanceModel(),
    loadHumanModels(),
    loadStreetGear(),
    loadStrollerModel(),
    loadFacadeTextures(),
    // The helicopter, the 検問's props and the officers on foot (each may fail on its own).
    loadPursuitModels(),
  ]);
  let frame = new LocalFrame(spawn.lat, spawn.lon, dem.heightAt(spawn.lat, spawn.lon) ?? 40);

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  // Cars against traffic, people and parked cars by both masses (physics/massContacts.ts).
  const massContacts = massContactsFor(world);
  const AT_THE_WHEEL = [{ seat: "driver" as const, kg: ADULT_KG }];
  const NOBODY: typeof AT_THE_WHEEL = [];
  const terrain = new Terrain(scene, world, dem, renderer, frame);
  // The ground off the road: materials chosen by OSM land use near the camera (groundMaterials.ts).
  // ?ground=photo draws the aerial photo alone, as before: the A/B of the look.
  const isGroundPhoto = new URLSearchParams(location.search).get("ground") === "photo";
  const landuse = isGroundPhoto ? null : new LanduseStore();
  if (landuse) terrain.setLanduse(landuse);
  else groundDetail.value = 0;
  // Rivers, canals and the bay: their surface replaces the ground there, bridges get decks.
  const water = new WaterLayer(scene, world, dem, new TokyoTide(), frame);
  const expressway =
    expresswayFlag === null
      ? null
      : new ExpresswayDecks(
          scene,
          world,
          (lat, lon, h) => dem.ellipsoidal(lat, lon, h),
          frame,
          import.meta.env.BASE_URL,
          expresswayFlag === "bank",
          // A cut's retaining walls still read the DEM (P2.7-5): their tops sit up to 1.2 m off the
          // drawn ground (knowledge/terrain-and-geoid.md). Why not the drawn ground here too: it shifts
          // the shipped cuts' walls by up to 1.2 m, a PR of its own.
          (lat, lon) => dem.heightAt(lat, lon),
          (lat, lon) => drawnEllipsoidalAt(dem, lat, lon),
        );
  // The terrain's cut-outs: the water's, and over the expressway's cuts and tunnel portals (P9).
  const groundCuts = new GroundCuts(water);
  expressway?.onBore((chunk) => groundCuts.addChunk(chunk));
  terrain.setWater(groundCuts);
  /**
   * How far the camera is shut in by a tunnel (P9): 0 outside, rising to 1 over the first 40 m from
   * the mouth (the entrance zone, where daylight still reaches in). Why the camera and not the car:
   * a chase camera behind the car at the mouth still sees the sky.
   */
  /** The shelter as the eye takes it (eased towards tunnelShelter's), and how fast it follows. */
  let shelter = 0;
  const SHELTER_TAU_S = 0.35;
  const tunnelShelter = (p: Vector3): number => {
    if (!expressway) return 0;
    const g = frame.toGeodetic(p);
    const hit = expressway.tunnelAt(g.lat, g.lon, g.h);
    return hit ? Math.min(1, hit.depthM / 40) : 0;
  };
  // The near town's walls reach down to the drawn ground where it is lower than their base
  // (buildingFeet.ts). ?feet=off leaves the boxes at PLATEAU's base: the A/B of the pictures and the frames.
  const isFeetOff = new URLSearchParams(location.search).get("feet") === "off";
  const buildings = new Buildings(
    scene,
    world,
    camera,
    renderer,
    frame,
    isFeetOff ? null : dem,
    import.meta.env.DEV,
    (hull) => pavementTiles.isOnIsland(hull),
  );
  // A phone opened with `?phoneTown=…` reads its own run off the screen (no logs reach a published
  // build). Why not on every phone: the readout is for a trial, not for play.
  if (PHONE_TOWN_PARAM) startPhoneTownHud(PHONE_TOWN_PARAM, () => buildings.tiles);
  // The far traffic's lights at night. ?farlights=off leaves them out: the A/B of the pictures and the frames.
  const farLights = new FarLights(scene, {
    frame,
    ground: (lat, lon) => terrain.shownGround(lat, lon),
    groundStamp: () => terrain.shownGroundStamp(),
    ellipsoidal: (lat, lon, h) => dem.ellipsoidal(lat, lon, h),
    base: import.meta.env.BASE_URL,
    decks: expressway ? () => fetchExpresswayTiles(import.meta.env.BASE_URL) : null,
    isOff: new URLSearchParams(location.search).get("farlights") === "off",
  });
  // PLATEAU buildings that stand into a deck are cut down below its soffit as its tile is read.
  // Set here, before the first expressway.update() in the frame loop: no tile is read before it.
  if (expressway) expressway.onCutPoints = (points) => buildings.cutAboveDecks(points);
  // 屋上の設備 on the near town's roofs. ?rooftops=off leaves them out: the A/B of the pictures and the frames.
  const rooftops = new Rooftops(scene, {
    source: buildings,
    facadeRelief: new URLSearchParams(location.search).get("relief") !== "off",
    shopShades: () => kerbside.shopShades,
    chainBands: () => chainSpots.frontBands,
    pavement: (x, z) => drawnGroundY(dem, frame, x, z),
    frame: () => frame,
    isOff: new URLSearchParams(location.search).get("rooftops") === "off",
  });
  // The landmarks (public/data/landmarks.json) replace their PLATEAU copies: tell the buildings
  // before the first tiles arrive.
  const landmarkEntries = await fetchLandmarks();
  const landmarkHidden = hiddenFootprints(landmarkEntries);
  const landmarkWalls = walledFootprints(landmarkEntries);
  buildings.hideFootprints(landmarkHidden, landmarkWalls);
  // PLATEAU buildings standing in the expressway's cuts and portals (P9) are left out too, on the
  // models already loaded as well (not walled: the cut's retaining walls are its own). The chunks of
  // a tile arrive together: their holes go to the buildings once per batch.
  let holesSent = 0;
  let isHideQueued = false;
  expressway?.onBore(() => {
    if (isHideQueued) return;
    isHideQueued = true;
    setTimeout(() => {
      isHideQueued = false;
      const rings = groundCuts.ringsLonLat();
      buildings.addHiddenRings(rings.slice(holesSent));
      holesSent = rings.length;
    }, 0);
  });
  const landmarks = new Landmarks(
    scene,
    frame,
    (lat, lon, h) => dem.ellipsoidal(lat, lon, h),
    landmarkEntries,
  );
  const env = new Environment(scene, renderer);
  // Grip follows the surface under each car. The chase camera can still
  // be in the rain while the car is already inside the tunnel.
  const applyRoadSurface = (car: Vehicle) => {
    const snow = env.outdoorSnow;
    const exposed = env.wetness > 0 || snow > 0 ? 1 - tunnelShelter(car.position()) : 1;
    car.wetness = env.wetness * exposed;
    car.snowCover = snow * exposed;
  };
  // The sun's shadow map is drawn for the main view; the other views reuse it.
  drawShadowsOf(env.sun);
  const vehicle = new Vehicle(world);
  cockpit.attach(vehicle.object);
  // Before any sign face is built: only these lamps lose the faces' glossy lobe (world/signFaces.ts).
  markPlayerHeadlamps(vehicle.headlights);
  const signEye = new Vector3();
  mirrorCharms.attach(vehicle.object, cockpit.root);
  const carNavi = new CarNavi();
  const blur = new MotionBlur();
  // 光のにじみ: thresholds and strength by the light (bloom.ts), 画質 for the resolution.
  const bloom = new Bloom(renderer, () => bloomSettings(env.nightFactor, env.overcast));
  // レンズフレア: the sun's ghosts when the frame shows the sun (its probe reads the finished frame).
  const lensFlare = new LensFlare(renderer, scene, bloom);
  // 光の筋と灯りのにじみ: the sun and the lamps in the air of the street.
  const streetAir = new StreetAir(renderer, composer.target);
  // 隙間の陰: the skylight things standing close keep off each other.
  const contactShade = new ContactShade(renderer, composer.target);
  // 照り返し: less sky between buildings, and the light of sunny walls and roads in the shade.
  const streetBounce = new StreetBounce(renderer, composer.target, scene);
  // 街の映り込み: what the picture shows, in wet roads, glass and paint, in the place of the sky.
  const streetMirror = new StreetMirror(renderer, composer.target);
  // The street passes, in order, on the street only (the interior and the wipers stay sharp): the
  // light between the buildings is put right, the gaps lose their skylight, smooth things reflect the street as it now is, the air takes the light, the lights spill, the lens flares, then the street smears.
  composer.streetPasses.push(streetBounce, contactShade, streetMirror, streetAir, bloom, lensFlare, blur);
  composer.frameReaders.push(lensFlare.reader);
  // 明るさの自動調整: the exposure follows the street in the picture, as a camera's does.
  const autoExposure = new AutoExposure(renderer);
  composer.streetReaders.push(autoExposure);
  env.eye = autoExposure;
  const sunDir = new Vector3();
  /** The lights the street passes show, this frame (call before the frame is drawn). */
  const placeLights = () => {
    streetBounce.update(camera, {
      sun: env.sun,
      sky: env.hemi,
      day: (1 - env.nightFactor) * env.openness,
      street: vehicle.position().y,
    });
    contactShade.update(camera, {
      sun: env.sun,
      sky: env.hemi,
      hasShadows: renderer.shadowMap.enabled,
    });
    streetMirror.update(camera, scene.environment, scene.environmentIntensity);
    streetAir.update(camera, {
      sun: env.sun,
      hasShadows: renderer.shadowMap.enabled,
      openness: env.openness,
      street: isDebugCameraPlaced
        ? (groundY(camera.position.x, camera.position.z) ?? vehicle.position().y)
        : vehicle.position().y,
      moment: env.shownNow().getTime(),
      headlamps: vehicle.object.visible ? vehicle.headlights : [],
    });
    lensFlare.update(camera, {
      direction: sunDir.copy(env.sun.position).sub(env.sun.target.position).normalize(),
      elevation: env.sunElevation,
      overcast: env.overcast,
      color: env.sun.color,
      night: env.nightFactor,
    });
  };
  const viewDir = new Vector3();
  let lastViewYaw = 0;
  cockpit.showOnDisplay(carNavi.canvas);
  let wasTvOnScreen = false;
  scene.add(vehicle.object);
  vehicle.setFrozen(true);
  // The POIs and the buses' view test stand on groundY (declared below, read only once the game runs).
  const field = new PoiField(pois, categories, (x, z) => groundY(x, z), frame);
  const missions = new Missions(field);
  // The floating yellow arrow over the car is not added: the route's green arrows and the navi lead
  // the way, and a pointer through the buildings only distracted.
  const transit = new Transit((x, z) => groundY(x, z), frame);
  const chase = new ChaseCamera(camera);
  const input = new Input();
  // The key that gets in and out (Q in both layouts today), as the hints should name it.
  const doorKey = () => input.label("door");
  /** Any action's key in the layout in force (or its pad button after a pad was used), for hints. */
  const keyOf = (action: Parameters<typeof keyFor>[1]) => input.label(action);
  input.bindTouch($("#touch"));
  const audio = new GameAudio();
  const minimap = new Minimap($<HTMLCanvasElement>("#minimap"), categories);
  const walker = new Walker(scene, world);
  input.bindDrag($("#scene"));
  input.bindMouseLook($("#scene"));
  let mode: "car" | "foot" | "taxi" = "car";
  /** The 自動運転タクシー called from the phone, while one is about. */
  let taxi: RoboTaxi | null = null;
  /** 自動運転モード of the player's own car (with the mission target, or cruising about). */
  let autopilot: { driver: AutoDriver; cruising: boolean; input: DriveInput } | null = null;
  /** While a saved violation plays, the world streams around it (it may be far from the car). */
  let replayFocus: Vector3 | null = null;
  const focusPos = (target = new Vector3()) =>
    replayFocus
      ? target.copy(replayFocus)
      : mode === "foot"
        ? walker.position(target)
        : mode === "taxi" && taxi
          ? target.copy(taxi.position)
          : vehicle.position(target);
  const pavementTiles = new PavementTiles();
  // Paving built where no bridge deck may stand is kept for the next lay (decks come with the streets).
  const pavements = new Pavements(
    scene,
    world,
    (x, z) => groundY(x, z),
    (minX, minZ, maxX, maxZ) => !water.hasDeckIn(minX, minZ, maxX, maxZ),
  );
  // Its polygons built in a Worker while the frames go on (pavingCompute.ts).
  pavements.compute = new PavingCompute(dem);
  /**
   * The kerb under (x, z): KERB on a pavement (its paving is that much over the ground), lower in a
   * 横断歩道's cut-down (kerbCutDowns.ts, down to 2 cm over the drawn asphalt: DRAWN_CUT_DOWN), else 0.
   */
  const kerbAt = (x: number, z: number) => pavements.kerbAt(x, z);
  /** Where a foot or a post stands at (x, z): groundY, on a pavement a kerb above it. */
  const footY = (x: number, z: number): number | null => {
    const g = groundY(x, z);
    return g === null ? null : g + kerbAt(x, z);
  };
  // People on a PLATEAU pavement stand on the paving, a kerb above the road.
  const pedestrians = new Pedestrians(scene, world, footY, (x, z, g) => isOpenGround(x, z, g));
  // Bystanders who film the player's violations with their phones (Y on the screen).
  const witnessPhones = new WitnessPhones(pedestrians);
  const roadTiles = new RoadTiles();
  // Its poles keep out of the buildings standing near the car (and out of the crosswalks' mouths).
  const control = new TrafficControl(
    scene,
    (x, z) => groundY(x, z),
    world,
    () => buildings.tileColliders(),
  );
  const traffic = new TrafficAI(scene, world, (x, z) => groundY(x, z), control);
  // The 都営バス run as the traffic's cars under their pilots, on the bus clock (src/world/transit.ts).
  transit.attach({
    traffic,
    clock: () => env.nowMs(),
    isRealTime: () => env.timeMode === "real",
    graph: () => roadGraph,
    isSeen: (p) => traffic.isSeen(p),
  });
  // No generic route bus where a 都営バス route runs (design toei-bus-gtfs §3.3, routeCover.ts).
  traffic.noGenericBus = (seg) => transit.carriesRoute(seg);
  // How many cars run and how many of them are buses and trucks follow the game clock's hour
  // (trafficVolume.ts, from the road traffic census). `?traffic=full` keeps the road full (the cap
  // and the fixed mix, as before) at any hour: the perf and memory measurements (scripts/qa/perf*,
  // frame-attribution.ts, memory-*.ts) compare against baselines taken with a full road, and a
  // night start would otherwise run them with half the cars, falling further as the clock runs.
  // It also keeps the street crowd on the old resident-only formula (updateCrowd below).
  const isFullTraffic = new URLSearchParams(location.search).get("traffic") === "full";
  traffic.clock = isFullTraffic ? null : () => env.nowMs();
  // `?riders=off` keeps the bicycles (roadway and pavement) and the strollers off the street, the hour's
  // cars and crowd as they are: a run to compare a riders' change against (design §3.12).
  const isRidersOff = new URLSearchParams(location.search).get("riders") === "off";
  const isStreetLifeOff = isFullTraffic || isRidersOff;
  // The roadway riders (PR B1, src/world/bicycles.ts): TrafficAI's adopted cars on any street a saloon
  // gets by them on (the streets under 5.5 m since PR B3), as many as the statistics give for the hour
  // and the rain, getting by the people on foot at the same edge. None under `?traffic=full` (the
  // perf and memory baselines) nor `?riders=off`.
  const bicycles = isStreetLifeOff
    ? null
    : new Bicycles(
        {
          traffic,
          graph: () => roadGraph,
          clock: () => env.nowMs(),
          raining: () => env.isRaining(),
          maxCars: QUALITY.maxAiCars,
          people: () => walkersOf(pedestrians.list),
        },
        loadSeed(),
      );
  // People walking the street keep clear of the riders' bodies (PR B3): one standing cannot move aside.
  if (bicycles) pedestrians.roadwayRiders = () => riderBoxesOf(bicycles.list());
  const regulationTiles = new RegulationTiles();
  // Both hide what runs into a deck or a building (the sign clash rules, src/world/signClash).
  const signs = new TrafficSigns(
    scene,
    (x, z) => groundY(x, z),
    world,
    (x, z, g) => isOpenGround(x, z, g),
    "plate",
    () => buildings.tileColliders(),
  );
  // 案内標識 (方面及び方向, 108 系) at the signalled junctions of numbered and named streets.
  const guideSigns = new GuideSigns(
    scene,
    (x, z) => groundY(x, z),
    world,
    (x, z, g) => isOpenGround(x, z, g),
    () => buildings.tileColliders(),
  );
  // The 都市高速's signs on the decks (G6, ?expressway only): guide boards on gantries, girders and
  // 壁高欄, and the 323・325 plates through a TrafficSigns of their own (its posts stand at the
  // deck's height). The 103・104 before the entrances stand with the street's guide signs.
  const deckPlates = expressway
    ? new TrafficSigns(
        scene,
        (x, z) => groundY(x, z),
        world,
        () => true,
        "deck",
        () => [],
        // Their own decks aside, they are judged against the others in the graph (a ramp over them).
        () => roadGraph,
      )
    : null;
  const expresswaySigns = expressway && deckPlates ? new ExpresswaySigns(scene, deckPlates) : null;
  // The entrances come with the tiles (format 6): the plan of the 103・104 is redone as they do.
  // The marks on the ramps (立入防止カラー舗装, the boards at the mouth, the ETC gate) stand from them too.
  const entranceMarks = expressway ? new EntranceMarks(scene) : null;
  let entranceList: XwEntrance[] = [];
  expressway?.onEntrances((list) => {
    guideSigns.setEntrances(list);
    entranceList = list;
  });
  const speedometer = new Speedometer($("#hud-speed"));
  const nav = new NavGuide($("#nav"), () => audio.muted);
  const ribbon = new RouteArrows(scene, (x, z) => groundY(x, z));
  let navGeo: { version: number; points: Array<{ lat: number; lon: number }> } = { version: -1, points: [] };
  const stamps = new Stamps($("#stamps"), () => audio.context, $("#scene"));
  // What a seal says, for under it, in a player's language other than Japanese (the seal is a
  // hanko in Japanese; in Japanese nothing more is written).
  const isJapanese = () => i18n.getLocale() === "ja";
  const stampReading = (label: string) => (isJapanese() ? "" : violationName(label));
  const inPlayersWords = (key: i18n.MessageKey, params?: Record<string, string | number>) =>
    isJapanese() ? "" : i18n.t(key, params);
  const patrol = new ParkingPatrol(scene, (x, z) => groundY(x, z));
  /** A 確認標章 waiting for the driver's choice when they get back in. */
  let pendingParking: Violation | null = null;
  const law = new TrafficLaw();
  // Match the rendered triangles without a physics query for every road/paint vertex.
  const streetSurfaceAt = (x: number, z: number) =>
    water.deckAt(x, z) ?? terrain.surfaceAt(x, z) ?? groundY(x, z);
  const roadSurface = new RoadSurface(scene, streetSurfaceAt);
  // Streets are not drawn over the ground taken away for the expressway's cuts (P9).
  roadSurface.cutAt = localCutTest(groundCuts, () => frame);
  // PLATEAU's carriageway and junction boxes as asphalt over the ribbons, laid with the paving.
  const roadAreaSurface = new RoadAreaSurface(scene, streetSurfaceAt);
  roadAreaSurface.cutAt = roadSurface.cutAt;
  // The street lamps' class on PLATEAU's road areas: the GSI street they belong to (its 幅員).
  const widthProbe = new Vector3();
  roadAreaSurface.widthAt = (x, z) =>
    roadGraph?.nearest(widthProbe.set(x, 0, z), 25, (seg) => usesGroundSurface(seg.line))?.seg.line.width ??
    null;
  // The painted lines bend at the drawn ground's creases (ribbon.ts rowsOnCreases); the frame moves.
  let gridFrame = frame;
  let gridOfFrame = drawnGridOf(frame);
  roadSurface.gridOf = (x, z) => {
    if (gridFrame !== frame) {
      gridFrame = frame;
      gridOfFrame = drawnGridOf(frame);
    }
    return gridOfFrame(x, z);
  };
  let roadLines: RoadLine[] = [];
  let roadRegs: RegulationData | null = null;
  /** The expressway chunks of the same area as graph lines (?expressway only), frame-free. */
  let roadExpressway: XwRoadInput | null = null;
  /**
   * PLATEAU's road areas of the load's tiles, which the streets are fitted to (plateauRoads.ts):
   * awaited with the other tiles, so the lanes at a place never depend on which came first. Null
   * where a PLATEAU tile failed (the streets are then built on GSI alone, and the log says so).
   */
  let roadAreas: RoadAreaPolygon[] | null = null;
  /** Whether a LOD1 tile of the load failed (the streets fitted to LOD2 only, logged). */
  let roadAreasLod1Failed = false;
  /**
   * PLATEAU's 歩道 of the same tiles as roadAreas (the paving's, fetched once), which the streets'
   * lamps and sign posts stand against (streetKerbLine). Null where a PLATEAU tile failed.
   */
  let roadPaving: PavementPolygon[] | null = null;
  let roadApplied: AppliedRegulations | null = null;
  let roadGraph: RoadGraph | null = null;
  /**
   * The load roadGraph's tiles came from (refreshRoads's serial). A recentre in a 移動 can install the
   * last place's streets in the new frame before the place's own: the car waiting for a street was put
   * on one of them (389 m off at 銀座, 59 m at 千駄ヶ谷).
   */
  let roadGraphLoad = -1;
  let roadCenter = { lat: 0, lon: 0 };
  let roadDataCenter = roadCenter;
  let roadsLoading = false;
  let roadRevision = 0;
  let roadLoadSerial = 0;
  /** The load whose tiles roadLines and roadRegs hold: a build takes it with them, for its decks. */
  let roadDataLoad = 0;
  /**
   * The last load refreshRoads started, and the last whose paving was laid (none of it, its fetch
   * failed: laid too), for the kerbs a car is put on (hasKerbs). Why not roadLoadSerial: a 移動 bumps
   * it without starting a load, and within 300 m of the streets no load follows.
   */
  let pavingWanted = 0;
  let pavingLaid = -1;
  /** When pavingWanted's tiles were asked for (performance.now() ms). */
  let pavingWantedAt = 0;
  /**
   * How long a load's paving is waited for: by the car to be put on its street by its kerbs, and by the
   * loading screen (arrivalGates). Wards without PLATEAU paving never send theirs.
   */
  const KERB_WAIT_MS = 10_000;
  /** This load's paving laid (none, or its fetch failed: laid too), or waited for since it was asked for. */
  /** The installed streets are those of the last load refreshRoads started (pavingWanted's, see there). */
  const isOwnGraph = () => roadGraph !== null && roadGraphLoad === pavingWanted;
  const isPavingIn = () => pavingLaid === pavingWanted || performance.now() - pavingWantedAt > KERB_WAIT_MS;
  /**
   * A 移動 dropped a load in flight (its streets or its paving): the place's own is read on the next
   * frame wherever it lies. Why not the 300 m from roadCenter alone: that centre is the dropped load's,
   * and a 移動 within 300 m of it read no streets (the screen waited out its 20 s, the car its kerbs' 10 s).
   */
  let needsRoadReload = false;
  /**
   * Reloads of the streets asked since PLATEAU's tiles last came whole or the car's moves brought a
   * load of their own (plateauRetryIn).
   */
  let plateauRetries = 0;
  /** The next streets load is a reload for PLATEAU's failed tiles (keeps plateauRetries). */
  let isPlateauRetryNext = false;
  const roadBuilder = new RoadNetworkBuilder();
  const roadUpdates = new SerialWork();
  /** How far from the streets' load centre a new hole is taken to lie in the area laid (3 × 3 z16 tiles). */
  const RELAY_REACH_M = 1500;
  /** A load's PLATEAU paving: its polygons, the wards they came from, and when they arrived. */
  type PavingLoad = {
    load: number;
    polys: PavementPolygon[];
    /** PLATEAU's carriageway, junction boxes and 島 of the same tiles (none where a tile failed). */
    roads: RoadAreaPolygon[];
    wards: string[];
    arrivedAt: number;
    /** The sidewalk plan's 歩道 for the streets it was made for (sidewalkPlan.ts), once they are in. */
    plan?: {
      graph: RoadGraph;
      polys: PavementPolygon[];
      /** Points along each planned piece's middle (local): where a building that came later is looked for. */
      points: Vector3[];
      summary: ReturnType<typeof planSummary> & { ms: number };
      /** A building came over a planned piece after the plan: plan again. */
      isStale?: boolean;
    };
    /** The streets whose 横断歩道 the paving was last laid with cut-downs for (kerbCutDowns.ts). */
    cutFor?: RoadGraph | null;
  };
  /** ?sidewalks=plateau draws PLATEAU's 歩道 alone, without the sidewalk plan's (for A/B). */
  const isSidewalkPlanOff = new URLSearchParams(location.search).get("sidewalks") === "plateau";
  /** The paving drawn for a load: PLATEAU's 歩道, and the plan's where PLATEAU draws none. */
  const drawnPaving = (paving: PavingLoad) => [...paving.polys, ...(paving.plan?.polys ?? [])];
  /**
   * The 横断歩道's cut-downs (kerbCutDowns.ts) for a load's paving: the installed streets' when they are
   * the load's, else none (laid again with them, planOnStreets). Each reaches 3 m past where the paving
   * drawn begins on its line, found in that paving.
   */
  const cutDownsFor = (polys: PavementPolygon[], paving: PavingLoad): KerbCutDowns => {
    const graph = roadDataLoad === paving.load ? roadGraph : null;
    paving.cutFor = graph;
    const crossings = roadApplied?.crossings ?? [];
    if (!graph || crossings.length === 0) return new KerbCutDowns();
    const drawn = new PolygonIndex(polys, frame);
    return new KerbCutDowns(
      crosswalkCutDowns(graph, crossings, (x, z) => drawn.has(x, z)),
      DRAWN_CUT_DOWN,
    );
  };
  /** Whether nothing stands at (x, z) above the ground (a building): where a planned 歩道 may go. */
  const isUnbuilt = (x: number, z: number) => {
    const g = groundY(x, z);
    if (g === null) return true;
    const hitY = rayDown(x, z, g + 60);
    return hitY === null || Math.abs(hitY - g) < 1.2;
  };
  /**
   * Plan the load's 歩道 where PLATEAU draws none (sidewalkPlan.ts), for the streets installed from
   * the same load's data; kept on the load. Nothing before those streets are in.
   */
  const planPaving = async (paving: PavingLoad, work: FrameWork) => {
    const graph = roadGraph;
    const isPlannable = !isSidewalkPlanOff && graph !== null && roadDataLoad === paving.load;
    const isPlanned = paving.plan?.graph === graph && !paving.plan.isStale;
    if (!isPlannable || isPlanned) return;
    // The plan the streets' things were placed against (streetKerbLine), when made for these streets.
    const made = streetPlan;
    const isMade =
      made !== null && made.load === paving.load && made.plan.graph === graph && !made.plan.isStale;
    paving.plan = isMade ? made.plan : await makeSidewalkPlan(graph, paving.polys, paving.roads, work);
  };
  /**
   * The sidewalk plan (sidewalkPlan.ts) of `graph` beside PLATEAU's 歩道 `polys` and road areas
   * `roads` (LOD2's are read), with the buildings standing now.
   */
  const makeSidewalkPlan = async (
    graph: RoadGraph,
    polys: PavementPolygon[],
    roads: RoadAreaPolygon[],
    work: FrameWork,
  ): Promise<NonNullable<PavingLoad["plan"]>> => {
    // Buildings waiting stay waiting: looked at against this plan after the next physics step.
    const started = performance.now();
    const steps = planSidewalkSteps({ graph, frame, paving: polys, roadAreas: roads, isOpen: isUnbuilt });
    isPlanningSidewalks = true;
    const plan = await work.run(steps).finally(() => (isPlanningSidewalks = false));
    const ms = Math.round(performance.now() - started);
    // A piece's ring is its inner edge forward and its outer edge back, a point every 2 m.
    const points = plan.polygons.flatMap(({ rings: [ring] }) => {
      const pts: Vector3[] = [];
      for (let i = 0; i + 1 < ring.length; i += 2) pts.push(frame.toLocal(ring[i + 1], ring[i], 0));
      const half = pts.length / 2;
      return pts.slice(0, half).map((p, k) =>
        p
          .clone()
          .add(pts[pts.length - 1 - k])
          .multiplyScalar(0.5),
      );
    });
    return { graph, polys: plan.polygons, points, summary: { ...planSummary(plan), ms } };
  };
  /**
   * The sidewalk plan made with the streets of `load` (streetKerbLine), which the paving of the same
   * load lays (planPaving) unless buildings came over it since.
   */
  let streetPlan: { load: number; plan: NonNullable<PavingLoad["plan"]> } | null = null;
  /**
   * The kerb drawn beside the streets of `load` (kerbLine.ts): PLATEAU's 歩道 of the load's tiles and
   * the sidewalk plan's, planned now so the lamps and sign posts stand against the 歩道 the paving
   * lays (W7). None where a PLATEAU tile failed: the things then stand by the 幅員, as before.
   */
  const streetKerbLine = async (graph: RoadGraph, load: number, work: FrameWork): Promise<KerbLine> => {
    const polys = roadPaving;
    if (polys === null || roadDataLoad !== load) return KerbLine.none;
    const plan = isSidewalkPlanOff ? null : await makeSidewalkPlan(graph, polys, roadAreas ?? [], work);
    streetPlan = plan && { load, plan };
    const drawn = new PolygonIndex([...polys, ...(plan?.polys ?? [])], frame);
    const asphalt = new PolygonIndex(
      (roadAreas ?? []).filter(({ kind }) => kind === "carriageway" || kind === "junction"),
      frame,
    );
    return new KerbLine(
      (x, z) => drawn.has(x, z),
      (x, z) => asphalt.has(x, z),
    );
  };
  /**
   * How much of a long frame the paving and the streets' install may take (FrameWork's share): a
   * quarter, up to 24 ms. Why the install too: at 4 ms a frame it held the next streets back 11–12 s
   * for 1.3 s of work on 昭和通り at 60 km/h (frames of ~35 ms), its paving waiting behind it, and
   * a load is wanted every ~18 s there (knowledge/lookahead-loading.md).
   */
  const LOAD_FRAME_SHARE = { frameShare: 0.25, maxBudgetMs: 24 };
  /** The paving last laid, kept to be laid again when a cut-out arrives (P9) or decks land under it. */
  let lastPaving: PavingLoad | null = null;
  /**
   * 移動s so far. Paving being laid when one starts is dropped at its next slice: the car waited for the
   * old town's (39万 triangles on a 7.7 m ground, minutes on a slow CPU) before the place's own.
   * Why not every newer load: driving starts one each 300 m, and a slow CPU might then never lay one.
   */
  let warpCount = 0;
  // The paving goes up after its load's bridge decks (src/world/pavingOrder.ts).
  const pavingOrder = new PavingOrder<PavingLoad>();
  const pavementsOffCuts = (polys: PavementPolygon[]) =>
    polys.filter((p) => !p.rings.some((ring) => groundCuts.touchesLonLat(ring)));
  /** Lay a load's paving (in the road queue), with how it stands to the load's decks. */
  const layPaving = async (
    paving: PavingLoad,
    order: Exclude<PavingArrival, "held"> | "onDecks" | "plan",
  ) => {
    lastPaving = paving;
    // A share of long frames too: 銀座's paving (5,965 polygons) was not laid 420 s after a 移動 on a
    // 4x slower CPU at 4 ms a frame.
    const work = new FrameWork(4, undefined, LOAD_FRAME_SHARE);
    const started = performance.now();
    const warpsAtStart = warpCount;
    const isWarpedAway = () => warpCount !== warpsAtStart;
    await planPaving(paving, work);
    // A pavement reaching into a cut (P9) is left out: its kerb and collider would lid the cut.
    const laid = pavementsOffCuts(drawnPaving(paving));
    const isPavementLaid = await pavements.rebuildAsync(
      laid,
      frame,
      work,
      isWarpedAway,
      cutDownsFor(laid, paving),
    );
    if (isPavementLaid) pedestrians.pavementsChanged();
    const isAsphaltLaid =
      isPavementLaid && (await roadAreaSurface.rebuildAsync(paving.roads, frame, work, isWarpedAway));
    if (!isAsphaltLaid) {
      log("pavements_dropped", {
        load: paving.load,
        step: isPavementLaid ? "roadAreas" : "pavements",
        durationMs: performance.now() - started,
        cpuMs: work.cpuMs,
      });
      return;
    }
    // Never back to an older load: a cut-out's relay lays the last paving again.
    pavingLaid = Math.max(pavingLaid, paving.load);
    log("pavements_built", {
      wards: paving.wards,
      polygons: paving.polys.length,
      reusedPolygons: pavements.lastBuild.reused,
      workerPolygons: pavements.lastBuild.inWorker,
      roadAreas: paving.roads.length,
      roadAreaTriangles: roadAreaSurface.triangles,
      order,
      sidewalkPlan: paving.plan?.summary,
      deckSpans: water.deckSpans,
      sinceArrivalMs: started - paving.arrivedAt,
      durationMs: performance.now() - started,
      cpuMs: work.cpuMs,
      maxSliceMs: work.maxSliceMs,
      yields: work.yields,
    });
    if (roadGraph)
      log(
        "pavement_over_lanes",
        lanesUnderPavement(roadGraph, (x, z) => pavements.contains(x, z)),
      );
  };
  /** Queue paving that PavingOrder let go: held for decks that are now placed, or that will not come. */
  const queuePaving = (paving: PavingLoad | null, order: "afterDecks" | "beforeDecks") => {
    if (!paving) return;
    void roadUpdates
      .run(async () => {
        const isStale = paving.load !== roadLoadSerial;
        if (isStale) return;
        await layPaving(paving, order);
      })
      .catch((error: unknown) => warn("pavements_failed", { step: "released", error: String(error) }));
  };
  /**
   * The decks of `load` (the load whose tiles the installed graph was built from) are placed, called
   * in the road queue: the paving held for them goes up after this install; paving that went up
   * before them is laid again only if they lie under it, and not here when the cut relay at the end
   * of the load lays it again anyway (it reads the decks too). Why not lay it again whenever decks
   * were placed: a start with no bridge under the paving would build it twice for nothing.
   */
  const pavingOnDecks = (load: number) => {
    const next = pavingOrder.decksPlaced(load);
    if (next === null) return;
    if (next.kind === "build") return queuePaving(next.paving, "afterDecks");
    // Read now, before this load's chain ends and the relay takes the holes it waits for.
    const isRelayComing = roadsLoading && load === roadLoadSerial && cutRelay.willRelay(isNearRoads);
    void roadUpdates
      .run(async () => {
        const paving = lastPaving;
        const isStale = paving === null || paving.load !== roadLoadSerial;
        if (isStale) return;
        const onPaving = await new FrameWork().run(water.deckPointSteps((x, z) => pavements.contains(x, z)));
        const isUnder = onPaving > 0;
        const outcome = !isUnder ? "none" : isRelayComing ? "relay" : "rebuild";
        const rebuilt = outcome === "rebuild";
        log("pavements_deck_check", { deckSpans: water.deckSpans, onPaving, rebuilt, outcome });
        if (!rebuilt) return;
        await layPaving(paving, "onDecks");
      })
      .catch((error: unknown) => warn("pavements_failed", { step: "deckCheck", error: String(error) }));
  };
  /**
   * Streets were installed: the paving laid without their sidewalk plan or their 横断歩道's cut-downs
   * (it came first, or the streets were rebuilt) is laid again with them, in the road queue after the
   * paving that waited for them (which plans with them itself).
   */
  const planOnStreets = () => {
    void roadUpdates
      .run(async () => {
        const paving = lastPaving;
        const graph = roadGraph;
        const isDue =
          paving !== null &&
          paving.load === roadLoadSerial &&
          graph !== null &&
          roadDataLoad === paving.load &&
          (paving.cutFor !== graph ||
            (!isSidewalkPlanOff && (paving.plan?.graph !== graph || paving.plan.isStale === true)));
        if (!isDue) return;
        await layPaving(paving, "plan");
      })
      .catch((error: unknown) => warn("pavements_failed", { step: "plan", error: String(error) }));
  };
  /** The wait (ms) for more buildings before the sidewalk plan is made again for those that came. */
  const PLAN_WALLS_WAIT_MS = 2000;
  let planWallsTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Buildings that came (Buildings.onWalls) since the plan was made, not yet looked at: kept while a
   * new plan is waited for or made, and looked at against it once it is in.
   */
  const wallsWaiting: Array<{ centre: Vector3; radius: number }> = [];
  /** Whether a sidewalk plan is being made (planPaving). */
  let isPlanningSidewalks = false;
  /**
   * A tile's buildings came: look for them over the planned 歩道 after the next physics step (a
   * collider made now is hit by no ray before world.step: looked at at once, 3 of 5 loads of 中野
   * kept 歩道 under buildings). While a new plan is waited for, the wait starts again.
   */
  const planWallsCame = (centre: Vector3, radius: number) => {
    if (isSidewalkPlanOff) return;
    wallsWaiting.push({ centre: centre.clone(), radius });
    if (planWallsTimer !== null) waitForWalls();
  };
  /** Plan again once no more buildings have come for PLAN_WALLS_WAIT_MS. */
  const waitForWalls = () => {
    if (planWallsTimer !== null) clearTimeout(planWallsTimer);
    planWallsTimer = setTimeout(() => {
      planWallsTimer = null;
      planOnStreets();
    }, PLAN_WALLS_WAIT_MS);
  };
  /**
   * If a building that came after the plan stands over a planned 歩道 (a point every 2 m along its
   * middle), plan again once the buildings have stopped coming for a while. Called after a physics
   * step, with buildings waiting.
   */
  const checkWalls = () => {
    // The plan laid, and the one made with the streets (streetPlan) the paving has not laid yet.
    const plans = [...new Set([lastPaving?.plan, streetPlan?.plan])].filter((p) => p !== undefined);
    // No plan and none being made: the next one looks for every building there is. While the first
    // is made, the buildings wait for it (it may have looked past them already).
    if (plans.length === 0 && !isPlanningSidewalks) wallsWaiting.length = 0;
    const fresh = plans.filter((p) => !p.isStale);
    if (fresh.length === 0) return;
    const under = fresh.filter((plan) =>
      wallsWaiting.some(({ centre, radius }) =>
        plan.points.some((c) => Math.hypot(c.x - centre.x, c.z - centre.z) < radius && !isUnbuilt(c.x, c.z)),
      ),
    );
    wallsWaiting.length = 0;
    if (under.length === 0) return;
    for (const plan of under) plan.isStale = true;
    waitForWalls();
  };
  /**
   * Buildings that came since the signal poles were placed, looked at after the next physics step
   * (a collider made now is hit by no ray before world.step).
   */
  const poleWallsWaiting: Array<{ centre: Vector3; radius: number }> = [];
  /** How often the poles of the streets load `load` were placed again (POLE_REPLACES_MOST). */
  /**
   * `stuck`: the poles still in a building after the last re-placing (no room round it: the Mac, 8
   * at 銀座). Not counted again, or each new building over a corner would spend a re-placing on them.
   */
  const poleReplaces: { load: number; times: number; stuck: Vector3[] } = { load: -1, times: 0, stuck: [] };
  let poleWallsTimer: ReturnType<typeof setTimeout> | null = null;
  /** Poles found in buildings so far, while the re-placing waits for the buildings to stop coming. */
  let polesInWalls = 0;
  /**
   * The wait (ms) for more buildings before the poles standing in them are placed again: the tiles
   * come one by one, and each time the signals and the signs on their poles go up again.
   */
  const POLE_WALLS_WAIT_MS = 5000;
  /**
   * The most times one streets load places its poles again: the buildings keep coming while the car
   * drives (the Mac, 銀座: a pole in a building that came 160 s after the one rebuild of #337).
   */
  const POLE_REPLACES_MOST = 4;
  const replacesLeft = (load: number) =>
    POLE_REPLACES_MOST - (poleReplaces.load === load ? poleReplaces.times : 0);
  const poleWallsCame = (centre: Vector3, radius: number) => {
    poleWallsWaiting.push({ centre: centre.clone(), radius });
    if (poleWallsTimer !== null) waitToReplacePoles();
  };
  const waitToReplacePoles = () => {
    if (poleWallsTimer !== null) clearTimeout(poleWallsTimer);
    const load = roadGraphLoad;
    poleWallsTimer = setTimeout(() => {
      poleWallsTimer = null;
      // A streets load begun meanwhile places its poles round the buildings standing then.
      const isSameLoad = load === roadGraphLoad && !roadsLoading && replacesLeft(load) > 0;
      if (!isSameLoad) return;
      const inBuildings = polesInWalls;
      polesInWalls = 0;
      void replacePoles(load, inBuildings).catch((error: unknown) =>
        warn("signal_poles_replace_failed", { error: String(error) }),
      );
    }, POLE_WALLS_WAIT_MS);
  };
  /**
   * The signals placed again round the buildings standing now, and the signs (their plates hang on
   * the poles: signs.ts sharedPoles, guide boards keep clear of the arms). The streets, their paving
   * and the rest of the roadside stay: those keep clear of a pole only by a step, and building them
   * again cost the Mac 1–2 s of CPU a time.
   */
  const replacePoles = (load: number, inBuildings: number) =>
    roadUpdates.run(async () => {
      const graph = roadGraph;
      const applied = roadApplied;
      const isStale = graph === null || applied === null || load !== roadGraphLoad || roadsLoading;
      if (isStale) return;
      poleReplaces.times = (poleReplaces.load === load ? poleReplaces.times : 0) + 1;
      poleReplaces.load = load;
      poleReplaces.stuck = [];
      const started = performance.now();
      const work = new FrameWork(4, undefined, LOAD_FRAME_SHARE);
      const kerbLine = control.kerb;
      await work.run(control.rebuildModels(graph, applied));
      // The old plates and boards stay up meanwhile too: gone for a second, every one went at once.
      await signs.rebuildAsync(graph, applied, control.approaches, control.signalPoles, work, kerbLine, true);
      await guideSigns.rebuild(
        graph,
        frame,
        control.approaches,
        applied,
        roadDataCenter,
        signs.postPositions(),
        work,
        control.signalPoles,
        kerbLine,
        true,
      );
      poleReplaces.stuck = control.polesInBuildings(null);
      log("signal_poles_replaced", {
        load,
        inBuildings,
        stuck: poleReplaces.stuck.length,
        times: poleReplaces.times,
        durationMs: performance.now() - started,
        cpuMs: work.cpuMs,
      });
    });
  /**
   * After a physics step with buildings waiting: if a signal pole stands in one of them (its head
   * hanging from a wall), place the poles again once the buildings have stopped coming, so they
   * stand round them (the Mac: 銀座 15 → 4 車両用 poles in walls). At most POLE_REPLACES_MOST a load.
   */
  const checkPoleWalls = () => {
    const areas = poleWallsWaiting.splice(0);
    const isDone = roadGraph === null || roadsLoading || replacesLeft(roadGraphLoad) <= 0;
    if (isDone) return;
    const stuck = poleReplaces.load === roadGraphLoad ? poleReplaces.stuck : [];
    const isStuck = (p: Vector3) => stuck.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 0.05);
    const inside = control.polesInBuildings(areas).filter((p) => !isStuck(p)).length;
    if (inside === 0) return;
    polesInWalls += inside;
    waitToReplacePoles();
  };
  // A tunnel or cut read after the streets and pavements were laid (P9): lay them again round its
  // hole, once for every batch of chunks (the tiles read together arrive in one task), and only when
  // a hole lies in the area laid. While the streets are loading, their own install cuts the holes.
  let isRelayQueued = false;
  const cutRelay = new CutRelay();
  /** Whether a hole of `rings` lies in the area the streets and pavements are laid over. */
  const isNearRoads = (rings: ReadonlyArray<ReadonlyArray<[number, number]>>) =>
    rings.some((ring) =>
      ring.some(([lon, lat]) => haversineMeters(lat, lon, roadCenter.lat, roadCenter.lon) <= RELAY_REACH_M),
    );
  const relayCuts = () => {
    // The street lamps standing in a new hole go at once, wherever the camera is (P2.7-5).
    streetLights.hideInCuts();
    const fresh = cutRelay.take(groundCuts.ringsLonLat(), isNearRoads, roadsLoading);
    if (!fresh) return;
    void roadUpdates
      .run(async () => {
        const paving = lastPaving;
        if (paving) {
          const work = new FrameWork();
          const laid = pavementsOffCuts(drawnPaving(paving));
          await pavements.rebuildAsync(laid, frame, work, undefined, cutDownsFor(laid, paving));
          pedestrians.pavementsChanged();
          await roadAreaSurface.rebuildAsync(paving.roads, frame, work);
        }
        const graph = roadGraph;
        if (graph) {
          const work = new FrameWork();
          const parts = await roadSurface.prepare(graph, roadApplied, control.approaches, work);
          await work.run(roadSurface.installSteps(parts), true);
        }
        log("ground_cuts_relaid", { holes: fresh.length, pavements: paving?.polys.length ?? 0 });
      })
      .catch((error: unknown) => warn("ground_cuts_relay_failed", { error: String(error) }));
  };
  expressway?.onBore(() => {
    if (isRelayQueued) return;
    isRelayQueued = true;
    setTimeout(() => {
      isRelayQueued = false;
      relayCuts();
    }, 0);
  });
  roadBuilder.inline = import.meta.env.DEV && new URLSearchParams(location.search).has("inlineRoads");
  roadBuilder.warm();
  const routePlanner = new DrivingRoutePlanner();
  const syncRoutes = import.meta.env.DEV && new URLSearchParams(location.search).has("syncRoutes");
  routePlanner.inline = import.meta.env.DEV && new URLSearchParams(location.search).has("inlineRoutes");
  routePlanner.warm();
  /** The moment regulations are judged at: the game's date and time in Japan (曜日・祝日). */
  const gameClockNow = (): GameClock => {
    const minutes = env.displayHour(lastGeo.lat, lastGeo.lon) * 60;
    const { y, m, d } = tokyoDate(env.now());
    return gameClock(y, m, d, minutes);
  };
  /** Graph + JARTIC/OSM regulations + signals + markings for the current frame. */
  const furniture = new StreetFurniture(scene, (x, z) => groundY(x, z));
  // 鉄道の高架 (GSI 鉄道中心線 橋・高架) over the streets, built with them right after the bridge decks.
  // Its columns keep off the streets (their 幅員) and off open water.
  const railProbe = new Vector3();
  const railViaducts = new RailViaducts(scene, world, {
    groundAt: (x, z) => drawnGroundY(dem, frame, x, z),
    isWater: (x, z) => water.isWaterLocal(x, z) && water.deckAt(x, z) === null,
    // Every street whose 幅員 (+ a column's side) covers the point. Why not the nearest centreline
    // alone: under 晴海通り (32.5 m) and 中央通り (37.5 m) the nearest was a 4.3 m side street's, and
    // columns stood in the avenues' lanes (Mac, 2026-12-19).
    streetAt: (x, z) =>
      (roadGraph?.carriagewaysAt(railProbe.set(x, 0, z), COLUMN_SIDE.value).length ?? 0) > 0,
    // The street an embankment is measured from (railEmbankmentPlan.ts E1): one running along the
    // track (within 45°), on the ground. Why not every carriageway: a street crossing under the
    // embankment is drawn over its hump (2704 トンネル, roads.ts), so its level there is the hump's.
    streetAlongAt: (x, z, ux, uz) =>
      (roadGraph?.carriagewaysAt(railProbe.set(x, 0, z), 0) ?? []).some(
        ({ seg, dir }) => !seg.line.tunnel && Math.abs(dir.x * ux + dir.z * uz) >= Math.SQRT1_2,
      ),
    // ?embankments=off: ground tracks are not drawn on embankments (the before/after of the rule).
    embankments: new URLSearchParams(location.search).get("embankments") !== "off",
    // The monorail's timetable (railViaducts.trains) runs on the game clock.
    clock: () => env.nowMs(),
  });
  // ?monorailAt=lat,lon: a monorail set stands still on the line nearest there (the QA view tables).
  const monorailAt = new URLSearchParams(location.search).get("monorailAt")?.split(",").map(Number);
  const isMonorailHeld = monorailAt?.length === 2 && monorailAt.every(Number.isFinite);
  if (isMonorailHeld) railViaducts.holdTrainNear(monorailAt[0], monorailAt[1]);
  // 道路照明 along the road graph (rebuilt with it), and the wet street shading.
  const streetLights = new StreetLights(scene, world, {
    groundAt: footY,
    isOpen: (x, z, g) => isOpenGround(x, z, g),
    // Not in the expressway's cuts, nor under a railway viaduct's deck (the pole would stand through it).
    isCut: (x, z) => {
      if (railViaducts.isOver(x, z)) return true;
      const isNone = groundCuts.isEmpty();
      if (isNone) return false;
      const g = frame.toGeodetic(new Vector3(x, 0, z));
      return groundCuts.containsLonLat(g.lon, g.lat);
    },
    control,
    traffic,
    player: vehicle,
  });
  // 電柱 and 電線 on the residential streets (rebuilt with the graph, after the lamps they keep clear of).
  // ?poles=off leaves them out, colliders and all: the A/B of the drives with and without them.
  const isPolesOff = new URLSearchParams(location.search).get("poles") === "off";
  const drawingSize = new Vector2();
  const utilityPoles = new UtilityPoles(scene, world, {
    groundAt: footY,
    isOpen: (x, z, g) => isOpenGround(x, z, g),
    isCut: (x, z) => {
      if (railViaducts.isOver(x, z)) return true;
      const isNone = groundCuts.isEmpty();
      if (isNone) return false;
      const g = frame.toGeodetic(new Vector3(x, 0, z));
      return groundCuts.containsLonLat(g.lon, g.lat);
    },
    viewHeight: () => renderer.getDrawingBufferSize(drawingSize).y,
    // ?posters=off leaves out the 貼り紙 and はり札 on them (the A/B of the pictures).
    postersOff: new URLSearchParams(location.search).get("posters") === "off",
  });
  // 袖看板 on the walls over the streets (hung with the graph, after the poles and wires they keep clear
  // of). ?signboards=off leaves them out: the A/B of the pictures and the frames.
  const isSignboardsOff = new URLSearchParams(location.search).get("signboards") === "off";
  const signboards = new Signboards(scene, {
    source: buildings,
    groundAt: footY,
    isOpen: (x, z, g) => isOpenGround(x, z, g),
    isHidden: (x, z) => buildings.isHiddenAt(x, z),
    frame: () => frame,
    isOff: isSignboardsOff,
  });
  // 街路樹 (planned with the graph, after everything they keep clear of). ?trees=off leaves them out,
  // trunks and all: the A/B of the pictures, the frames and the drives.
  const isTreesOff = new URLSearchParams(location.search).get("trees") === "off";
  const treeTiles = new StreetTreeTiles();
  const stationRows = loadStationPlazas();
  /** The bus stops' posts near the road network, in its frame; none until the bus network has loaded. */
  let stopsNear: { frame: LocalFrame; poles: ReturnType<typeof transit.stopPoles>; near: Vector3[] } | null =
    null;
  const treeStops = (): Vector3[] => {
    const poles = transit.stopPoles();
    const isKnown = stopsNear !== null && stopsNear.frame === frame && stopsNear.poles === poles;
    if (isKnown) return stopsNear!.near;
    const near = (poles ?? [])
      .map(([, lat, lon]) => frame.toLocal(lat, lon, frame.origin.h))
      // As far from the origin as the car goes before it is moved, and the trees by the camera beyond.
      .filter((p) => Math.hypot(p.x, p.z) < RECENTER_DISTANCE + 300);
    stopsNear = { frame, poles, near };
    return near;
  };
  /** A deck's surface this far under the ground still counts as on it (a ramp's mouth sits at grade, give or take). */
  const TREE_DECK_GROUND_M = 1.5;
  const streetTrees = new StreetTrees(scene, world, {
    groundAt: footY,
    isOpen: (x, z, g) => isOpenGround(x, z, g),
    isCut: (x, z) => {
      const isNone = groundCuts.isEmpty();
      if (isNone) return false;
      const g = frame.toGeodetic(new Vector3(x, 0, z));
      return groundCuts.containsLonLat(g.lon, g.lat);
    },
    // A deck collider over the trunk, or a ramp's mouth on the ground (its surface within TREE_DECK_GROUND_M under it).
    // Or a railway viaduct's deck over it.
    isUnderDeck: (x, z, g) => {
      if (railViaducts.isOver(x, z)) return true;
      const deck = expressway?.surfaceBelow(x, g + 60, z) ?? null;
      return deck !== null && deck > g - TREE_DECK_GROUND_M;
    },
    isPaving: (x, z) => pavements.contains(x, z),
    pavingCount: () => pavements.count,
    isByBusStop: (x, z, reach) => treeStops().some((p) => Math.hypot(p.x - x, p.z - z) < reach),
    onChange: (spots) => kerbside.treesChanged(spots),
    isWoodBlocked: (x, z) => {
      const isOnStreet =
        (roadGraph?.carriagewaysAt(new Vector3(x, 0, z), WOOD_STREET_CLEAR_M).length ?? 0) > 0;
      return isOnStreet || woodWallsLocal().some((ring) => isInRing(ring, x, z));
    },
    // The shown moment's date (a replay, a QA shot), as the sky's.
    day: () => {
      const { m, d } = tokyoDate(env.shownNow());
      return dayOfYear(m, d);
    },
  });
  /**
   * The trees of the network just installed: the survey's of its tiles, and rows where it has none. Not
   * awaited by the install: the survey is fetched outside the road queue, which would hold up the pavements, and
   * the trees are planned in it once it is here, if the network still stands. Without it (a failed fetch) the
   * last ones stay.
   */
  const plantTrees = async (
    graph: RoadGraph,
    applied: AppliedRegulations | null,
    source: { centre: { lat: number; lon: number }; areas: RoadAreaPolygon[] | null },
  ) => {
    if (isTreesOff) return;
    const [survey, beds] = await Promise.all([
      treeTiles.around(source.centre.lat, source.centre.lon),
      plazaBeds(landuse, stationRows, source.centre),
    ]);
    if (!survey) return;
    const planted = frame;
    const isCurrent = () => roadGraph === graph && frame === planted;
    await roadUpdates.run(async () => {
      if (!isCurrent()) return;
      const work = new FrameWork();
      const driven = (source.areas ?? []).filter(({ kind }) => kind === "carriageway" || kind === "junction");
      const carriageways = work.measure(() => new PolygonIndex(driven, planted));
      await work.yield();
      const plates = signs.debugPlates().flatMap(({ pos, travel, plateHeights }) => {
        const heights = plateHeights.filter((h): h is number => h !== null);
        return heights.length > 0 ? [{ pos, travel, y: Math.max(...heights) }] : [];
      });
      const heads = control.approaches.filter((a) => a.kind === "signal");
      await streetTrees.rebuildAsync(
        graph,
        {
          frame: planted,
          survey,
          beds,
          isCarriageway: (x, z) => carriageways.has(x, z),
          posts: [
            // Hidden ones too: which are hidden changes as the buildings come in, and the trees with it.
            ...signs.debugPlates().map((p) => p.pos),
            ...streetLights.feet(),
            ...utilityPoles.sites(),
            ...guideSigns.inPlan().feet,
            ...orbis.feet,
            ...furniture.hydrants,
          ],
          signals: control.signalPoles.map((p) => p.pos),
          parked: traffic.parkedPoses().map((p) => p.position),
          crosswalks: applied?.crossings ?? [],
          sights: sightLines(graph, heads, plates),
        },
        work,
        isCurrent,
      );
    });
  };
  /**
   * The woods' trees (woodTrees.ts): planted round the camera, not with the road network, so that a wood a
   * view looks at from afar (亥鼻公園 from the keep) has them too. Planted again when the camera has gone
   * WOOD_REACH.replan from where they were, or the frame moved. ?woods=off leaves them out (the A/B).
   */
  const isWoodsOff = isTreesOff || new URLSearchParams(location.search).get("woods") === "off";
  const woodsTiles = new WoodsTiles();
  let woodsPlanted: { x: number; z: number; frame: LocalFrame } | null = null;
  let isWoodsPlanting = false;
  const plantWoods = async (at: Vector3) => {
    isWoodsPlanting = true;
    const planted = frame;
    woodsPlanted = { x: at.x, z: at.z, frame: planted };
    try {
      const geo = planted.toGeodetic(at);
      const woods = await woodsTiles.around(geo.lat, geo.lon, WOOD_REACH.value.radius);
      if (!woods || frame !== planted) return;
      const t0 = performance.now();
      const work = new FrameWork();
      const plan = await work.run(
        planWoodTreesSteps({
          woods,
          centre: geo,
          toLocal: (lat, lon) => planted.toLocal(lat, lon, planted.origin.h),
        }),
      );
      await streetTrees.setWoodsAsync(plan.trees, work, () => frame === planted);
      log("wood_trees_placed", {
        areas: plan.areas,
        planted: plan.trees.length,
        paths: plan.paths,
        skipped: plan.skipped,
        durationMs: Math.round(performance.now() - t0),
      });
    } finally {
      isWoodsPlanting = false;
    }
  };
  const woodsDue = (at: Vector3): boolean => {
    if (isWoodsOff || isWoodsPlanting) return false;
    const last = woodsPlanted;
    if (!last || last.frame !== frame) return true;
    return Math.hypot(at.x - last.x, at.z - last.z) > WOOD_REACH.value.replan;
  };
  /** The landmarks' walled footprints in the frame (their PLATEAU boxes are hidden: nothing else keeps a tree out). */
  let woodWalls: { frame: LocalFrame; rings: Array<Array<[number, number]>> } | null = null;
  const woodWallsLocal = (): Array<Array<[number, number]>> => {
    if (woodWalls?.frame !== frame) {
      const rings = landmarkWalls.map((ring) =>
        ring.map(([lon, lat]): [number, number] => {
          const p = frame.toLocal(lat, lon, frame.origin.h);
          return [p.x, p.z];
        }),
      );
      woodWalls = { frame, rings };
    }
    return woodWalls.rings;
  };
  // オービス and their 予告看板 (loads its own model and police.json).
  // 可搬式 units move with the game's date and favour streets by a 小学校 (places.json).
  const orbis = new OrbisDevices(
    scene,
    (x, z) => groundY(x, z),
    world,
    () => ({
      day: tokyoDate(env.now()),
      schools: places?.schools ?? [],
      kerbAt,
    }),
  );
  // Vending machines, parked bicycles and still cars along the streets (laid out with the graph, judged
  // near the camera). ?kerbside=off leaves them out: the A/B of the pictures, the frames and the drives.
  const isKerbsideOff = new URLSearchParams(location.search).get("kerbside") === "off";
  let kerbStops: { frame: LocalFrame | null; poles: ReturnType<typeof transit.stopPoles>; near: Vector3[] } =
    {
      frame: null,
      poles: null,
      near: [],
    };
  /** destinations.json: the choosers' places (below), and the stations the kerbside has its 駅前 by. */
  const destinationsLoaded = loadDestinations();
  /**
   * The 踏切 (public/data/level-crossings.json): placed on each network (installRoadNetwork).
   * ?crossings=off leaves them out (no gear, no stops): the A/B of the pictures and the drives.
   */
  const isCrossingsOff = new URLSearchParams(location.search).get("crossings") === "off";
  const levelCrossingRows = isCrossingsOff ? Promise.resolve([]) : loadLevelCrossings();
  const levelCrossings = new LevelCrossings(scene, (x, z) => groundY(x, z), world);
  /** The 駅前広場's light over their areas (stationLight.ts, public/data/station-plazas.json). */
  const stationPlazas = new StationPlazas();
  void stationRows.then((rows) => {
    stationPlazas.setAreas(rows);
    const tierOf = new Map(rows.map((r) => [r.station, r.tier]));
    const stationsOf = (tier: string) => [...tierOf.values()].filter((t) => t === tier).length;
    log("station_plazas_set", {
      areas: rows.length,
      stations: tierOf.size,
      terminal: stationsOf("terminal"),
      major: stationsOf("major"),
      general: stationsOf("general"),
    });
  });
  /** PLATEAU's road areas of the network installed, in its frame. */
  let kerbRoads: PolygonIndex<RoadAreaPolygon["kind"], RoadAreaPolygon> | null = null;
  const kerbside = new Kerbside(scene, world, {
    groundAt: footY,
    wall: (x, y, z, dx, dz, reach) => frontOf(world, buildings, x, y, z, dx, dz, reach),
    isPaving: (x, z) => pavements.contains(x, z),
    isRoad: (x, z) => kerbRoads?.has(x, z) ?? false,
    isOtherFront: (x, z, reach) => chainSpots.hasFrontNear(x, z, reach),
    pavingCount: () => pavements.count,
    isOpen: (x, z, g) => isOpenGround(x, z, g),
    isCut: (x, z) => {
      const isNone = groundCuts.isEmpty();
      if (isNone) return false;
      const g = frame.toGeodetic(new Vector3(x, 0, z));
      return groundCuts.containsLonLat(g.lon, g.lat);
    },
    busStops: () => {
      const poles = transit.stopPoles();
      const isKnown = kerbStops.frame === frame && kerbStops.poles === poles;
      if (isKnown) return kerbStops.near;
      // The road network reaches 1.3 km from the origin.
      const near = (poles ?? [])
        .map(([, lat, lon]) => frame.toLocal(lat, lon, frame.origin.h))
        .filter((p) => Math.hypot(p.x, p.z) < 1500);
      kerbStops = { frame, poles, near };
      return near;
    },
    parked: () => traffic.bodiedCars(),
    trees: (x, z, reach) => streetTrees.trunksNear(x, z, reach),
    vehicles: () => [
      vehicle.position(),
      ...(taxi ? [taxi.position] : []),
      ...patrols.map((unit) => unit.position),
      ...(walker.active ? [walker.position(new Vector3())] : []),
    ],
    night: () => env.nightFactor,
  });
  traffic.kerbsideCars = () => kerbside.roadCars();
  // The made-up chains' convenience store fronts, coin car park signs and filling stations at the real
  // chains' places (public/data/chainspots.json, OSM). ?chainspots=off leaves them out: the A/B.
  const isChainSpotsOff = new URLSearchParams(location.search).get("chainspots") === "off";
  const chainSpots = new ChainSpots(scene, world, {
    groundAt: footY,
    isBuilding: (handle) => buildings.isCollider(handle),
    // Their fronts and the kerbside's awnings and shutters take turns: the chains' come first.
    onFront: (centre, radius) => kerbside.wallsCame(centre, radius),
    isOff: isChainSpotsOff,
  });
  if (!isChainSpotsOff) {
    void loadChainSpots().then((spots) => chainSpots.setSpots(spots));
    void loadChainParts().then((parts) => chainSpots.setModels(parts));
  }
  buildings.onWalls = (centre, radius) => {
    kerbside.wallsCame(centre, radius);
    chainSpots.wallsCame(centre, radius);
    planWallsCame(centre, radius);
    poleWallsCame(centre, radius);
  };
  let places: Places | null = null;
  void fetch(`${import.meta.env.BASE_URL}data/places.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d: Places | null) => {
      places = d;
      if (roadGraph) void buildRoadNetwork();
    })
    .catch(() => undefined);
  /** `load`: the road load whose tiles the graph was built from, taken when its build started. */
  const installRoadNetwork = async ({ graph, applied, signalRecords }: RoadNetwork, load: number) => {
    // Taken now: the next load's may come before the trees are planned.
    const treeSource = { centre: roadDataCenter, areas: roadAreas };
    const started = performance.now();
    const work = new FrameWork(4, undefined, LOAD_FRAME_SHARE);
    const stagesMs: Record<string, number> = {};
    const measure = async <T>(name: string, task: () => T | Promise<T>, cooperative = false): Promise<T> => {
      const start = work.cpuMs;
      try {
        return await (cooperative ? task() : work.measure(task));
      } finally {
        stagesMs[name] = work.cpuMs - start;
        await work.yield();
      }
    };
    const setPedestrianNetwork = () =>
      pedestrians.setNetwork(
        new SidewalkNetwork(
          graph,
          applied?.crossings ?? [],
          (seg, near) => control.mayCross(seg, near),
          (x, z) => {
            const g = groundY(x, z);
            return g !== null && isOpenGround(x, z, g);
          },
          (x, z) => pavements.contains(x, z),
          {
            stand: (seg, near, kerb) => control.buttonStand(seg, near, kerb),
            press: (seg, near) => void control.pressButton(seg, near),
          },
          (near, needS) => control.mayCrossDiagonal(near, needS),
        ),
      );
    roadApplied = applied;
    // The 横断歩道 the traffic does not pass a rider standing just before (第38条第2項, PR T1).
    traffic.crossings = applied?.crossings ?? [];
    graph.setClock(gameClockNow());
    // surfaceY on ground roads reads the terrain (bridges: their decks), unknown where not loaded.
    graph.ground = (x, z) => groundY(x, z);
    const replaced = roadGraph;
    if (replaced && replaced.unknownGroundHits > 0)
      warn("road_surface_unknown", { hits: replaced.unknownGroundHits, segments: replaced.segments.length });
    roadGraph = graph;
    roadGraphLoad = load;
    if (expressway) logExpresswayGraph(graph);
    // The 踏切 on these streets: their stops go in with the signals', their panels with the surface.
    const placedCrossings = placeLevelCrossings(graph, frame, await levelCrossingRows);
    control.levelCrossings = placedCrossings.crossings;
    roadSurface.levelCrossings = placedCrossings.crossings;
    const models = work.measure(() => {
      const steps = control.setNetwork(graph, applied, signalRecords);
      traffic.setGraph(graph, false);
      setPedestrianNetwork();
      return steps;
    });
    stagesMs["network"] = work.cpuMs;
    await work.yield();
    await measure("parked", () => traffic.rebuildParkedAsync(graph, work), true);
    // The kerb the signal poles, lamps and sign posts stand behind: the 歩道 drawn, planned now (W7).
    const kerbLine = await measure("kerbLine", () => streetKerbLine(graph, load, work), true);
    control.kerb = kerbLine;
    roadSurface.kerb = kerbLine;
    await measure("control", () => work.run(models), true);
    await measure("levelCrossings", () =>
      levelCrossings.rebuild(graph, placedCrossings.crossings, placedCrossings.counts),
    );
    // Bridge decks first: the road surface (through groundY) is laid on them.
    await measure("water", () => water.setRoadsAsync(graph, work), true);
    // The railway viaducts next: the lamps, 電柱 and trees placed after this keep out from under them.
    await measure("railViaducts", () => railViaducts.buildAsync(frame, work), true);
    // The paving of the load reads them too: what waited for them goes up after this install.
    pavingOnDecks(load);
    // Paving laid before these streets: laid again with their sidewalk plan (after the above).
    planOnStreets();
    await measure(
      "surface",
      async () => {
        const parts = await roadSurface.prepare(graph, applied, control.approaches, work);
        await work.yield();
        await work.run(roadSurface.installSteps(parts), true);
      },
      true,
    );
    // 消火栓 and schools add their own signs to the posts.
    const furnitureSigns = await measure(
      "furniture",
      () => furniture.rebuildAsync(graph, places, frame, work),
      true,
    );
    if (applied) applied.signs.push(...furnitureSigns);
    await measure(
      "signs",
      () => signs.rebuildAsync(graph, applied, control.approaches, control.signalPoles, work, kerbLine),
      true,
    );
    await measure(
      "guideSigns",
      () =>
        guideSigns.rebuild(
          graph,
          frame,
          control.approaches,
          applied,
          roadDataCenter,
          signs.postPositions(),
          work,
          control.signalPoles,
          kerbLine,
        ),
      true,
    );
    await measure("orbis", () => orbis.rebuild(graph, frame));
    await measure(
      "streetLights",
      () =>
        streetLights.rebuildAsync(graph, work, {
          kerb: kerbLine,
          mouths: crosswalkMouthsOf(graph, applied?.crossings ?? [], kerbLine),
        }),
      true,
    );
    await measure(
      "utilityPoles",
      () =>
        utilityPoles.rebuildAsync(
          isPolesOff ? null : graph,
          {
            kerb: kerbLine,
            furniture: [
              ...signs.postPositions(),
              ...control.signalPoles.map((p) => p.pos),
              ...streetLights.feet(),
              ...furniture.hydrants,
            ],
            crosswalks: (applied?.crossings ?? []).map((c) => c.pos),
          },
          work,
        ),
      true,
    );
    await measure("signboards", () => {
      const { furniture: post, signal } = SIGNBOARD_CLEARANCE.value;
      const keep = (points: ReadonlyArray<{ x: number; z: number }>, clear: number) =>
        points.map(({ x, z }) => ({ x, z, clear }));
      const guides = guideSigns.inPlan();
      signboards.setStreets(
        isSignboardsOff ? null : graph,
        [
          ...keep(signs.postPositions(), post),
          ...keep(streetLights.feet(), post),
          ...keep(utilityPoles.sites(), post),
          ...keep(guides.feet, post),
          ...keep(orbis.feet, post),
          ...keep(
            control.signalPoles.map((p) => p.pos),
            signal,
          ),
        ],
        [...utilityPoles.wireLines(), ...guides.spans],
        // A wall at the back of a 歩道 drawn faces the street though the 幅員 stops short of it.
        kerbLine.isPaving,
      );
    });
    log("road_network_built", {
      durationMs: performance.now() - started,
      cpuMs: work.cpuMs,
      maxSliceMs: work.maxSliceMs,
      yields: work.yields,
      stagesMs,
      segments: graph.segments.length,
      plateau:
        roadAreas === null
          ? "failed"
          : roadAreas.length === 0
            ? "none"
            : roadAreasLod1Failed
              ? "lod1Failed"
              : "fitted",
      plateauFitted: graph.segments.filter((s) => s.plateau && s.plateau.source !== "lod1").length,
      plateauLod1: graph.segments.filter((s) => s.plateau?.source === "lod1").length,
      plateauNamed: graph.segments.filter((s) => s.plateauRoute).length,
      oneway: graph.segments.filter((s) => s.onewayRule).length,
      posted: graph.segments.filter((s) => s.limitKind !== "statutory").length,
      signals: control.signalCount(),
      rightArrows: control.rightArrowCount(),
      signalPlans: control.planCounts(),
      droppedRightArrows: control.droppedArrowCount(),
      ...control.crossingCounts(),
      stops: control.approaches.filter((a) => a.kind === "stop").length,
      crossings: applied?.crossings.length ?? 0,
      signs: applied?.signs.length ?? 0,
    });
    log("road_sections", sectionSummary(graph));
    if (!isKerbsideOff) kerbRoads = work.measure(() => new PolygonIndex(roadAreas ?? [], frame));
    await work.yield();
    // Waited for: planned without the stations, the 駅前 would stay bare until the next network.
    const stations = ((await destinationsLoaded)?.items ?? [])
      .filter((d) => d.kind === "station")
      .map(({ lat, lon }) => {
        const { x, z } = frame.toLocal(lat, lon, frame.origin.h);
        return { x, z, name: `${lon.toFixed(6)},${lat.toFixed(6)}` };
      })
      // The road network reaches 1.3 km from the origin.
      .filter((p) => Math.hypot(p.x, p.z) < 1500);
    // Last, after everything it keeps clear of; its time is on its own line (kerbside_planned).
    await kerbside.rebuildAsync(
      isKerbsideOff ? null : graph,
      {
        furniture: [
          ...signs.postPositions(),
          ...control.signalPoles.map((p) => p.pos),
          ...streetLights.feet(),
          ...utilityPoles.sites().filter((p) => !p.hidden),
          ...furniture.hydrants,
        ],
        hydrants: furniture.hydrants,
        crosswalks: applied?.crossings ?? [],
        levelCrossings: control.levelCrossings.map((c) => ({
          seg: c.seg,
          s: c.s,
          half: (c.barrierHi - c.barrierLo) / 2,
        })),
        // A signal's junction has no カーブミラー; a 一時停止 makes one likelier.
        junctions: control.approaches.filter((a) => a.site === "junction"),
        stations,
      },
      work,
    );
    // Their pole signs keep clear of the poles already standing at the kerb.
    chainSpots.rebuild(graph, frame, [
      ...signs.postPositions(),
      ...control.signalPoles.map((p) => p.pos),
      ...streetLights.feet(),
      ...utilityPoles.sites().filter((p) => !p.hidden),
      ...guideSigns.inPlan().feet,
      ...orbis.feet,
    ]);
    // After everything they keep clear of; their time is on their own line (street_trees_placed).
    void plantTrees(graph, applied, treeSource).catch((error: unknown) =>
      warn("street_trees_failed", { error: String(error) }),
    );
  };
  const buildRoadNetwork = async () => {
    const revision = ++roadRevision;
    const requestedFrame = frame;
    // The load of the tiles built, taken with them: the next load's can arrive before the install.
    const load = roadDataLoad;
    pavingOrder.buildStarted();
    try {
      const network = await roadBuilder.build(roadLines, roadRegs, requestedFrame, roadExpressway, roadAreas);
      return await roadUpdates.run(async () => {
        // Worker restoration and the logical swap otherwise share one frame with the game's render.
        await new FrameWork().yield();
        const isStale = revision !== roadRevision || requestedFrame !== frame || network === null;
        if (isStale) return false;
        await installRoadNetwork(network, load);
        return true;
      });
    } catch (error) {
      warn("road_network_failed", { error: String(error) });
      return false;
    } finally {
      queuePaving(pavingOrder.buildEnded(), "beforeDecks");
    }
  };
  const refreshRoads = (lat: number, lon: number) => {
    if (roadsLoading) return;
    roadsLoading = true;
    needsRoadReload = false;
    // A load of its own (not a reload for failed tiles): its tiles get their own tries.
    if (!isPlateauRetryNext) plateauRetries = 0;
    isPlateauRetryNext = false;
    const load = ++roadLoadSerial;
    roadRevision++;
    roadBuilder.invalidate();
    roadCenter = { lat, lon };
    pavingOrder.begin(load);
    // The water of the same tiles too: the decks of the bridges are built with the streets. And
    // PLATEAU's road areas, which the streets are fitted to: LOD2's carriageway, and LOD1's roads
    // (every ward) where LOD2 has none.
    const areaWards = areas?.wardsIn(lon - 0.012, lat - 0.01, lon + 0.012, lat + 0.01) ?? [];
    // Asked for now so that plantTrees finds them in the cache.
    if (!isTreesOff) void treeTiles.around(lat, lon);
    void Promise.all([
      roadTiles.around(lat, lon),
      regulationTiles.around(lat, lon),
      expressway ? expressway.roadInput(lat, lon) : Promise.resolve(null),
      pavementTiles.roadAreasAround(lat, lon, areaWards, true),
      water.around(lat, lon),
      pavementTiles.around(lat, lon, areaWards),
      railViaducts.around(lat, lon),
    ])
      .then(([lines, regs, xw, plateauRoads, , plateauPaving]) => {
        const isStale = load !== roadLoadSerial;
        if (isStale) return;
        roadLines = lines;
        roadRegs = regs;
        roadExpressway = xw;
        roadAreas = plateauRoads?.areas ?? null;
        roadAreasLod1Failed = plateauRoads?.lod1Failed ?? false;
        roadPaving = plateauRoads ? plateauPaving : null;
        // A PLATEAU tile that timed out (its CDN slow: 3–5 s a tile, past 15 s at times) leaves the
        // streets without its carriageway and 歩道 here until the next load: load them again soon.
        const missing = plateauRoads === null ? "lod2" : plateauRoads.lod1Failed ? "lod1" : null;
        if (missing === null) plateauRetries = 0;
        const inMs = missing === null ? null : plateauRetryIn(plateauRetries);
        if (missing !== null && inMs !== null) {
          plateauRetries++;
          log("plateau_retry_scheduled", { load, attempt: plateauRetries, inMs, missing });
          window.setTimeout(() => {
            const isSameLoad = load === roadLoadSerial;
            if (!isSameLoad) return;
            isPlateauRetryNext = true;
            needsRoadReload = true;
          }, inMs);
        }
        roadDataCenter = { lat, lon };
        roadDataLoad = load;
        return buildRoadNetwork();
      })
      .catch((error: unknown) => warn("road_network_failed", { error: String(error) }))
      .finally(() => {
        const isCurrent = load === roadLoadSerial;
        if (isCurrent) roadsLoading = false;
        // Paving held for decks that did not come (a failed or empty build) goes up without them.
        queuePaving(pavingOrder.streetsEnded(load), "beforeDecks");
        // Holes that came during the load: lay the pavements and streets round them now.
        const hasPending = isCurrent && cutRelay.hasPending;
        if (hasPending) relayCuts();
      });
    // PLATEAU pavements come separately (larger tiles, only some wards): never hold up the roads.
    // Paving held for the decks leaves the queue at once (queuePaving brings it back): waiting in
    // the queue, the install that lays the decks would wait behind it.
    const wards = areas?.wardsIn(lon - 0.012, lat - 0.01, lon + 0.012, lat + 0.01) ?? [];
    pavingWanted = load;
    pavingWantedAt = performance.now();
    void Promise.all([pavementTiles.around(lat, lon, wards), pavementTiles.roadAreasAround(lat, lon, wards)])
      .then(async ([polys, roads]) => {
        // Not into the road queue before a 移動's frame has moved to the place: the place's paving
        // (銀座: 5,965 polygons, ~200 s on a 4x slower CPU) went in first and held the frame's switch,
        // and the car's landing with it, until it was laid. The landing needs the switch, not the paving.
        await warpFrameSettled();
        await streetsBeforePaving(load);
        return roadUpdates.run(async () => {
          const isStale = load !== roadLoadSerial;
          if (isStale) return;
          // While the car waits to be put on its street, its kerbs are wanted now (hasKerbs).
          const isCarWaiting = needsStreetSpawn || warping !== null;
          const paving = { load, polys, roads: roads?.areas ?? [], wards, arrivedAt: performance.now() };
          const arrival = pavingOrder.arrive(load, paving, isCarWaiting);
          if (arrival === "held") return;
          await layPaving(paving, arrival);
        });
      })
      .catch((error: unknown) => {
        // A car waiting for these kerbs does not wait out its 10 s for paving that will not come.
        if (load === pavingWanted) pavingLaid = load;
        warn("pavements_failed", { step: "arrival", error: String(error) });
      });
  };
  /**
   * The start's road, regulation and paving tiles fetched while the title waits, into the caches
   * refreshRoads reads from: play asks for them only on its first frame, and the loading screen after
   * スタート would wait for the download (about 3 s). Why not build the streets on the title too: their
   * install takes the main thread from the town's loading there, and the screen covers it anyway.
   */
  let isStartPrefetched = false;
  const prefetchStartRoads = () => {
    if (isStartPrefetched) return;
    isStartPrefetched = true;
    const wards =
      areas?.wardsIn(spawn.lon - 0.012, spawn.lat - 0.01, spawn.lon + 0.012, spawn.lat + 0.01) ?? [];
    void roadTiles.around(spawn.lat, spawn.lon);
    void regulationTiles.around(spawn.lat, spawn.lon).catch(() => undefined);
    void pavementTiles.around(spawn.lat, spawn.lon, wards);
  };
  /**
   * The z16 tile whose 3×3 was last fetched ahead of the car (prefetchRoadsAhead), so the caches are
   * asked again only when the point ahead moves to another tile.
   */
  let prefetchedTile = "";
  /**
   * The tiles of the next streets' load fetched before it is asked for (knowledge/lookahead-loading.md):
   * the 3×3 z16 tiles round `at` (the car ROAD_PREFETCH_S ahead), into the same caches refreshRoads
   * reads from, so a load asked for on the move waits only for its build. Water and the decks are
   * not fetched here: their `around` also drops what is far from the point, and the car is not there yet.
   */
  const prefetchRoadsAhead = (at: { lat: number; lon: number }) => {
    const tileX = Math.floor(lonToTileX(at.lon, ROAD_TILE_ZOOM));
    const tile = `${tileX}/${Math.floor(latToTileY(at.lat, ROAD_TILE_ZOOM))}`;
    if (tile === prefetchedTile) return;
    prefetchedTile = tile;
    const wards = areas?.wardsIn(at.lon - 0.012, at.lat - 0.01, at.lon + 0.012, at.lat + 0.01) ?? [];
    void roadTiles.around(at.lat, at.lon);
    void regulationTiles.around(at.lat, at.lon).catch(() => undefined);
    void pavementTiles.around(at.lat, at.lon, wards);
    void pavementTiles.roadAreasAround(at.lat, at.lon, wards, true);
    if (!isTreesOff) void treeTiles.around(at.lat, at.lon);
  };
  /** Where the focus (car, taxi, walker) is heading: the streets' and the town's loads lead it. */
  const groundVelocity = new GroundVelocity();
  const brain = new NpcBrain();
  const voice = new Voice(() => audio.context);
  nav.voice = voice;

  // ---------- helpers bound to the current frame ----------
  /**
   * Height of what stands under (x, z): a bridge deck over water, else the drawn terrain (its grid
   * triangles, the ground the car's collider and the asphalt are on: terrainSurface.ts
   * drawnGroundY). With `nearY` (the height of a car or a person there), the nearest surface at or
   * below nearY + 0.5 m answers (knowledge/road-redesign-plan.md 3.2): an expressway deck above the
   * terrain, or the floor of a tunnel or cut under it (P9: there the terrain is over the head). Why
   * not always: the street under a viaduct, and the ground over a tunnel, are what traffic, signs
   * and lamps stand on.
   * Why not the DEM's bilinear height (dem.heightAt) as before: where the DEM bends inside a 15.5 m
   * cell it is up to 4 m off the drawn triangles, and pavements, traffic, people and poles floated
   * over the asphalt or sank into it (knowledge/terrain-and-geoid.md「地面は 1 つ」).
   */
  const groundY = (x: number, z: number, nearY?: number): number | null => {
    // On a bridge the ground is its deck: the DEM there is the riverbed.
    const deck = water.deckAt(x, z);
    if (deck !== null) return deck;
    const terrainY = drawnGroundY(dem, frame, x, z);
    const isAboveGround = nearY !== undefined && expressway !== null;
    if (!isAboveGround) return terrainY;
    const xw = expressway.surfaceBelow(x, nearY + 0.5, z);
    if (xw === null) return terrainY;
    const isTerrainBelow = terrainY !== null && terrainY <= nearY + 0.5;
    if (!isTerrainBelow) return xw;
    const isOnDeck = xw > terrainY + 0.2;
    return isOnDeck ? xw : terrainY;
  };
  /**
   * A road the player's car may be on for the checks (speed, lanes, 一方通行): a street drawn on
   * the ground, or an expressway deck whose collider is built (P3), or a ramp's ground connector.
   */
  const isCarSurface = (seg: Segment) => {
    const xid = seg.line.xid;
    if (xid !== undefined) return expressway?.isSolid(xid) ?? false;
    const isOsmRamp = isExpressway(seg.line) && sourceOf(seg.line) === "osm";
    return isOsmRamp || usesGroundSurface(seg.line);
  };
  /** What the graph made of the expressway: chunks, and the ramp ends joined to a street. */
  const logExpresswayGraph = (graph: RoadGraph) => {
    const chunks = graph.segments.filter((s) => s.line.xid !== undefined);
    const ends = new Set<number>();
    for (const seg of chunks) {
      const isRamp = classOf(seg.line) === "ramp";
      if (!isRamp) continue;
      for (const node of [seg.from, seg.to]) {
        const meetsStreet = (graph.nodes.get(node) ?? []).some((id) => {
          const other = graph.segments[id].line;
          return other.xid === undefined;
        });
        if (meetsStreet) ends.add(node);
      }
    }
    log("expressway_graph_joined", {
      segments: chunks.length,
      chunks: new Set(chunks.map((s) => s.line.xid)).size,
      rampEndsJoined: ends.size,
    });
  };

  // Fixed colliders only (terrain + buildings): cars, buses and pedestrians are not "ground".
  const FIXED_ONLY = RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC;
  const rayDown = (x: number, z: number, fromY: number): number | null => {
    const hit = world.castRay(
      new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 }),
      800,
      true,
      FIXED_ONLY,
      GROUND_QUERY_GROUPS,
    );
    return hit ? fromY - hit.timeOfImpact : null;
  };
  const isOpenGround = (x: number, z: number, g: number): boolean => {
    // Open water is not ground (a bridge deck is): nobody stands or is put there, nor where the
    // water is not known yet (people spawned in the first second stood on the river).
    const isOnWater = !water.isKnownLocal(x, z) || (water.deckAt(x, z) === null && water.isWaterLocal(x, z));
    if (isOnWater) return false;
    const hitY = rayDown(x, z, g + 60);
    return hitY !== null && Math.abs(hitY - g) < 1.2;
  };

  /** Spiral outwards until a car-sized patch of open ground (no building above) is found. */
  const findOpenGround = (x: number, z: number): Vector3 => {
    for (let r = 0; r <= 160; r += 6) {
      const steps = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 6);
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        const g = groundY(px, pz);
        if (g === null) continue;
        const isClear = [
          [0, 0],
          [2.5, 0],
          [-2.5, 0],
          [0, 3.5],
          [0, -3.5],
        ].every(([ox, oz]) => {
          const hitY = rayDown(px + ox, pz + oz, g + 400);
          return hitY !== null && Math.abs(hitY - (groundY(px + ox, pz + oz) ?? g)) < 1.2;
        });
        if (isClear) return new Vector3(px, g + 1.4, pz);
      }
    }
    const g = groundY(x, z) ?? 0;
    return new Vector3(x, (rayDown(x, z, g + 400) ?? g) + 2, z);
  };

  const carYaw = (q: Quaternion) => {
    const f = new Vector3(0, 0, 1).applyQuaternion(q);
    return Math.atan2(f.x, f.z);
  };

  /**
   * The car put on a deck standing (by 移動, or by placeOnStreet's deck branch for R and the
   * respawns) and not yet driven off (deckHold.ts): held still, and for 移動 only excused.
   */
  let deckHold: DeckHold = null;
  /** Whether the car is the parked car's kinematic body because of that hold (main loop). */
  let isDeckHoldParked = false;
  /**
   * The car on a deck at (seg, s), in its left lane facing the way it runs (deckPose), 0.9 m up:
   * the pose, or null where the surface is unknown.
   */
  const putOnDeck = (graph: RoadGraph, seg: Segment, s: number) => {
    const pose = deckPose(graph, seg, s);
    if (!pose) return null;
    vehicle.teleport(pose.at.clone().setY(pose.surfaceY + 0.9), pose.yaw);
    chase.snap();
    return pose;
  };
  /**
   * The expressway's dead end (an end wall, R1-1b: the data stops there) that a car at `p` heading
   * along `dir` drives into within `maxM`, or null (expresswayEnds.ts deadEndAhead). The heading is
   * read in east / north through the frame, whatever its axes.
   */
  const deadEndBefore = (p: Vector3, dir: Vector3, maxM: number) => {
    const ends = expressway?.deadEnds() ?? [];
    if (ends.length === 0) return null;
    const a = frame.toGeodetic(p);
    const b = frame.toGeodetic(p.clone().addScaledVector(dir, 10));
    const e = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180);
    const n = b.lat - a.lat;
    const len = Math.hypot(e, n);
    if (len === 0) return null;
    return deadEndAhead(ends, a.lon, a.lat, e / len, n / len, maxM);
  };
  /**
   * Put the car in the left lane of the nearest proper street, facing a legal way (one-way
   * streets their way, otherwise the way it already faced): spawn points are stations and
   * plazas, which are not roads.
   */
  const placeOnStreet = (): boolean => {
    const graph = roadGraph;
    if (!graph) return false;
    // Put elsewhere: only the deck branch below puts the car on a deck standing again.
    deckHold = null;
    const car = vehicle.position();
    // A car up on an expressway deck (with its collider) goes back into the deck's left lane, the
    // way it runs: the street under it is another level (RoadGraph.locate).
    const isDeck = (seg: Segment) =>
      seg.line.xid !== undefined && isCarSurface(seg) && isDrivable(seg.line, "spawn") && !seg.closed;
    const deckHit = graph.nearestOnSurface(car, DECK_REPLACE_REACH_M, isDeck);
    // Not facing an end wall a few car lengths on (the expressway's data stops there): a start or an
    // R there left the car standing before the wall with no way on (霞が関, 35.67195,139.74458). It
    // goes to the nearest street instead.
    const deckSpot =
      deckHit &&
      deckPose(
        graph,
        deckHit.seg,
        Math.min(deckHit.seg.length - END_CLEARANCE_M, Math.max(END_CLEARANCE_M, deckHit.s)),
      );
    const wallAhead = deckSpot
      ? deadEndBefore(
          deckSpot.at,
          new Vector3(Math.sin(deckSpot.yaw), 0, Math.cos(deckSpot.yaw)),
          DEAD_END_SPAWN_M,
        )
      : null;
    if (deckHit && wallAhead) {
      const g = frame.toGeodetic(car);
      log("car_kept_off_dead_end", {
        run: wallAhead.end.run,
        end: wallAhead.end.end,
        aheadM: Math.round(wallAhead.aheadM),
        lat: Number(g.lat.toFixed(6)),
        lon: Number(g.lon.toFixed(6)),
      });
    }
    if (deckHit && !wallAhead) {
      const seg = deckHit.seg;
      const s = Math.min(seg.length - END_CLEARANCE_M, Math.max(END_CLEARANCE_M, deckHit.s));
      const isPut = putOnDeck(graph, seg, s) !== null;
      // Put back there standing (R, a respawn): held, so it does not roll on a grade, but not
      // excused from the 停止 check (deckHold.ts isStopExcused). finishWarp marks a 移動's own.
      if (isPut) deckHold = { reason: "replace" };
      return isPut;
    }
    // Wider and wider until a street turns up: a place chosen in 移動 or on the start screen (a
    // park, the palace, a ward's middle, a tower) can be far from one; a narrow lane only if no
    // street is near at all.
    const hit =
      [150, 400, 1000]
        .map((r) => graph.nearest(car, r, isSpawnStreet) ?? graph.nearest(car, r, isSpawnLane))
        .find(Boolean) ?? null;
    if (!hit) return false;
    const seg = hit.seg;
    const s = Math.min(seg.length - 12, Math.max(12, hit.s));
    const faced = hit.dir.dot(
      new Vector3(Math.sin(carYaw(vehicle.quaternion())), 0, Math.cos(carYaw(vehicle.quaternion()))),
    );
    const sign = seg.oneway !== 0 ? seg.oneway : faced >= 0 ? 1 : -1;
    return putInLane(graph, seg, s, sign) !== null;
  };
  /**
   * The car on ground segment `seg` at s, facing `sign` along it (1: the way its points run), in lane
   * `lane` (0: by the left kerb) kept left of the kerbs (keepLeftOffset), 0.9 m up: its point and yaw,
   * or null where the ground's height is unknown.
   */
  const putInLane = (graph: RoadGraph, seg: Segment, s: number, sign: 1 | -1, lane = 0) => {
    const { pos, dir } = graph.sample(seg, s);
    const travel = dir.multiplyScalar(sign);
    const offset = keepLeftOffset(seg, lane, pos, travel, (x, z) => pavements.contains(x, z));
    const at = pos.add(leftOf(travel, offset));
    const g = groundY(at.x, at.z);
    if (g === null) return null;
    at.y = g + 0.9;
    const yaw = Math.atan2(travel.x, travel.z);
    vehicle.teleport(at, yaw);
    chase.snap();
    return { at, yaw };
  };
  let needsStreetSpawn = false;
  // ---------- 到着（移動・スタートの読み込み画面: src/game/arrival.ts） ----------
  /** The loading screen in progress (fading out once `lifted`): the car waits under it. */
  let arriving: Arrival | null = null;
  const isCovered = () => arriving !== null && arriving.lifted === null;
  const arrivalScreen = new ArrivalScreen(
    $<HTMLDialogElement>("#arrival"),
    $("#arrival-title"),
    $("#arrival-stage"),
    $("#arrival-percent"),
    $("#arrival-bar"),
  );
  // A hidden tab runs no frame: the time it was away is not the arrival's (Arrival.skipHidden).
  let hiddenAt: number | null = null;
  document.addEventListener("visibilitychange", () => {
    const now = performance.now();
    if (document.hidden) {
      hiddenAt = now;
      return;
    }
    if (hiddenAt !== null) arriving?.skipHidden(hiddenAt, now);
    hiddenAt = null;
  });
  /** Up after a 移動 (`label`: the place) or スタート; under one already up, the same screen goes there. */
  const beginArrival = (kind: ArrivalKind, label: string) => {
    const now = performance.now();
    if (arriving) arriving.retarget(kind, label, now);
    else arriving = new Arrival(kind, label, now, newSpan("arrival"));
    // The road work takes long slices while nobody sees the frames (src/game/frameWork.ts), and the
    // town round the car loads before the rest of it (src/world/nearbyLoad.ts nearbyFirstOrder).
    FrameWork.coveredBudgetMs = COVERED_SLICE_MS;
    buildings.nearbyFirst = true;
    heldToasts ??= [];
    arrivalScreen.open(kind, label);
    log("arrival_shown", { kind, to: label }, arriving.span);
  };
  /** The toasts held under the screen, one after another: all at once, a start's 4 covered a phone's view. */
  const releaseToasts = () => {
    const held = heldToasts ?? [];
    heldToasts = null;
    held.forEach(([text, color], i) => setTimeout(() => toast(text, color), i * HELD_TOAST_GAP_MS));
  };
  const viewFrustum = new Frustum();
  const viewMatrix = new Matrix4();
  const viewSphere = new Sphere(new Vector3(), 3);
  // Within 400 m: buildings hide farther things, and fog and distance do the rest. Under the loading
  // screen nothing is seen: traffic, people and buses fill the view itself (still never within
  // their own distance of the car).
  const isSeen = (p: Vector3) =>
    !isCovered() && p.distanceTo(camera.position) < 400 && viewFrustum.intersectsSphere(viewSphere.set(p, 3));
  traffic.isSeen = isSeen;
  pedestrians.isSeen = isSeen;
  // Who can really see the car: a ray from the eye through the fixed colliders (terrain, buildings,
  // the landmarks' walls) to the car's middle, stopping short of the car itself.
  const EYE_HEIGHT = 1.5;
  /** The ray aims this far (m) above the car's place, sees anything nearer than `near`, and stops `short` of it. */
  const SIGHT_LINE = { target: 0.6, near: 3, short: 2.5 } as const;
  const lineOfSight = (from: Vector3, to: Vector3): boolean => {
    const o = { x: from.x, y: from.y + EYE_HEIGHT, z: from.z };
    const d = { x: to.x - o.x, y: to.y + SIGHT_LINE.target - o.y, z: to.z - o.z };
    const length = Math.hypot(d.x, d.y, d.z);
    if (length < SIGHT_LINE.near) return true;
    const ray = new RAPIER.Ray(o, { x: d.x / length, y: d.y / length, z: d.z / length });
    return world.castRay(ray, length - SIGHT_LINE.short, true, FIXED_ONLY, GROUND_QUERY_GROUPS) === null;
  };
  pedestrians.lineOfSight = lineOfSight;
  // The opening drive is set once the car stands on its street.
  let needsTrip = false;
  // 目的地 and 移動 also search every station and the notable places (destinations.json, OSM).
  let destinations: Destination[] = [];
  void destinationsLoaded.then((d) => {
    if (d) destinations = d.items;
  });
  /** A station or a place as the lists show it: its English name in English, the kind translated. */
  const destinationPlace = (d: Destination): WarpPlace => {
    const isEnglish = i18n.getLocale() === "en";
    const kindKey = DEST_KIND_KEY[d.kind];
    return {
      name: isEnglish && d.nameEn ? d.nameEn : d.name,
      kind: kindKey ? i18n.t(kindKey) : d.kind,
      lat: d.lat,
      lon: d.lon,
      ward: d.ward ?? undefined,
      aka: [d.name, d.nameEn, d.note].filter(Boolean).join(" "),
    };
  };
  // Today's driving, for the end-of-day record.
  let todayMetres = 0;
  let todayFrom = 0; // index into law.state.log where today began
  let odometerAt: Vector3 | null = null;
  // 行政処分: earlier 処分 (前歴) and the days of suspension still to serve.
  let prior = 0;
  let suspendedDays = 0;
  let unlicensedWarnedAt = -Infinity;
  let streetSpawnSince = 0;
  let adriftSince: number | null = null;

  const respawnHere = (reason: "underground" | "adrift" | "reset" | "retrained") => {
    const p = vehicle.position();
    const geo = frame.toGeodetic(p);
    const where = {
      lat: Number(geo.lat.toFixed(6)),
      lon: Number(geo.lon.toFixed(6)),
      onDeck: carOnDeck,
      kmh: Math.round(vehicle.speedKmh() * 10) / 10,
    };
    const isAsked = reason === "reset" || reason === "retrained";
    if (isAsked) log("car_put_back", { reason, ...where });
    else warn("car_respawned", { reason, ...where });
    // Up on a deck (R pressed there, stuck against a wall): back into its left lane. Why first: open
    // ground is looked for under the deck, which would drop the car onto the street below.
    const isOnDeckNow = carOnDeck && placeOnStreet();
    if (isOnDeckNow) return;
    buildings.buildCollidersNear(p);
    vehicle.teleport(findOpenGround(p.x, p.z), carYaw(vehicle.quaternion()));
    // Back on the nearest street, as after a start or 移動 (open ground where it was, if none).
    placeOnStreet();
    chase.snap();
  };

  let recentering: object | null = null;
  /**
   * A 移動's frame is still to move to the car (finishWarp's test). Why not recentering alone: a
   * build of the old frame's streets invalidates the recentre in flight, which then ends with the
   * frame unmoved, and the next one starts a frame later.
   */
  const isWarpFrameMoving = () => {
    if (!warping) return false;
    const pos = vehicle.position();
    return recentering !== null || Math.hypot(pos.x, pos.z) > 1;
  };
  /** Resolves once a 移動's frame has moved to the place (at once when no 移動 is on). */
  const warpFrameSettled = async () => {
    const work = new FrameWork();
    while (isWarpFrameMoving()) await work.yield();
  };
  /**
   * While a car waits for its street, `load`'s paving goes into the road queue only after `load`'s
   * streets are in (or their load ended without them, or was replaced). A 移動 from 丸の内 to 銀座 on a
   * 4x slower CPU laid the place's paving first (243–267 s), and the car's 60 s street search gave up
   * with no streets, 12 m off its place facing a shop wall. The car is put by its kerbs only 10 s
   * after it began to wait (hasKerbs), so the paving's part waits less than the streets' did.
   */
  const streetsBeforePaving = async (load: number) => {
    const work = new FrameWork();
    const isWaiting = () =>
      (needsStreetSpawn || warping !== null) &&
      roadsLoading &&
      load === roadLoadSerial &&
      roadGraphLoad !== load;
    while (isWaiting()) await work.yield();
  };
  const recenter = (force = false) => {
    const isPending = recentering !== null && !force;
    if (isPending) return;
    const job = {};
    recentering = job;
    const previous = frame;
    const revision = ++roadRevision;
    const pos = focusPos();
    const g = frame.toGeodetic(pos);
    const next = new LocalFrame(g.lat, g.lon, dem.heightAt(g.lat, g.lon) ?? g.h);
    // Its install lays the decks of the load in flight when it makes that load's build stale.
    const load = roadDataLoad;
    pavingOrder.buildStarted();
    return roadBuilder
      .build(roadLines, roadRegs, next, roadExpressway, roadAreas)
      .then((network) =>
        roadUpdates.run(async () => {
          await new FrameWork().yield();
          const isStale = revision !== roadRevision || frame !== previous || network === null;
          if (isStale) return;
          const anchorStart = performance.now();
          const stagesMs: Record<string, number> = {};
          const anchorStage = <T>(name: string, task: () => T): T => {
            const start = performance.now();
            try {
              return task();
            } finally {
              stagesMs[name] = performance.now() - start;
            }
          };
          const m = next.transformFrom(previous);
          const q = next.rotationFrom(previous);
          const offset = (p: Vector3) => p.applyMatrix4(m);
          vehicle.transform(offset, q);
          chase.transform(offset, q);
          camera.position.applyMatrix4(m);
          frame = next;
          anchorStage("terrain", () => terrain.setFrame(next));
          farLights.setFrame(next);
          anchorStage("water", () => water.setFrame(next));
          anchorStage("railViaducts", () => railViaducts.setFrame(next));
          if (expressway) anchorStage("expressway", () => expressway.setFrame(next));
          roadSurface.reanchor(m);
          roadAreaSurface.reanchor(m);
          control.reanchor(m, q);
          signs.reanchor(m, q);
          deckPlates?.reanchor(m, q);
          expresswaySigns?.reanchor();
          entranceMarks?.reanchor();
          guideSigns.reanchor(m, q, network.graph);
          streetLights.reanchor(m, q);
          resetTracks();
          utilityPoles.reanchor(m, q);
          signboards.reanchor(m, q);
          streetTrees.reanchor(m, q);
          furniture.reanchor(m, q);
          orbis.reanchor(m, q);
          levelCrossings.reanchor(m, q);
          kerbside.reanchor(m, q);
          chainSpots.reanchor(m, q);
          anchorStage("buildings", () => buildings.setFrame(next));
          anchorStage("landmarks", () => landmarks.setFrame(next));
          anchorStage("field", () => field.setFrame(next));
          anchorStage("transit", () => transit.setFrame(next));
          const f = new Vector3(0, 0, 1).applyQuaternion(q);
          pedestrians.transform(offset, Math.atan2(f.x, f.z));
          if (walker.active) walker.transform(offset, Math.atan2(f.x, f.z));
          anchorStage("traffic", () => traffic.transform(offset, Math.atan2(f.x, f.z)));
          emergency.transform(offset);
          patrol.transform(offset);
          pursuitDirector.transform(offset);
          taxi?.transform(offset, Math.atan2(f.x, f.z));
          autopilot?.driver.transform(offset, Math.atan2(f.x, f.z));
          anchorStage("pavements", () => pavements.reanchor(m, q));
          const anchorMs = performance.now() - anchorStart;
          await installRoadNetwork(network, load);
          // Units on patrol are not carried over (another comes by): those engaged keep their record.
          for (const unit of patrols.filter((u) => u.state === "cruising" || u.state === "leaving")) {
            unit.dispose();
            patrols.splice(patrols.indexOf(unit), 1);
            if (police === unit) police = null;
          }
          log("frame_recentered", {
            lat: Number(g.lat.toFixed(5)),
            lon: Number(g.lon.toFixed(5)),
            anchorMs,
            stagesMs,
          });
        }),
      )
      .catch((error: unknown) => warn("road_network_failed", { error: String(error) }))
      .finally(() => {
        const isCurrent = recentering === job;
        if (isCurrent) recentering = null;
        queuePaving(pavingOrder.buildEnded(), "beforeDecks");
      });
  };

  // ---------- 通知（左の欄） ----------
  const notices = new NoticeLog($("#notice-log"), (n) => {
    if (n.kind !== "social") return openReview();
    phone.show();
    showSocial(true);
    const post = n.ref as SocialPost | undefined;
    if (post) socialApp.openPost(post);
  });
  /** `text` as a function follows a language switch while the notice stays listed. */
  const notify = (kind: NoticeKind, text: () => string, ref?: SocialPost) =>
    notices.add(kind, text, clockLabel(gameClockNow(), tokyoDate(env.now())).split(" ").pop() ?? "", ref);

  // ---------- 移動（どこへでも） ----------
  /** While the destination loads the car waits there, frozen; then it starts on the nearest street. */
  let warping: {
    label: string;
    since: number;
    yaw: number;
    span: Span;
    /** An expressway spot: the chunk to put the car on and the spot's point (frame-free). */
    deck?: { xid: string; lat: number; lon: number };
    /** An entrance chosen from the list: its ramp's foot, the street before it put first (entranceLanding). */
    entrance?: EntranceEnd;
    /** The warp to an entrance's deck point made when its foot gave the car no place (warp_approach_missed). */
    missedApproach?: boolean;
    /** Whether the street was tried before the town under the loading screen (finishWarp): once. */
    triedStreet: boolean;
  } | null = null;
  /** How long a warp waits for the town and the decks (ms); a spot's chunk: deckHold.ts deckWarpStep. */
  const WARP_WAIT_MS = 12000;
  const warpTo = (place: WarpPlace) => {
    if (enforcing()) return toast(i18n.t("toast.warpBusy"), "#ff6b6b");
    if (mode === "taxi") return toast(i18n.t("toast.warpInTaxi"));
    // In play only: the title's frame (X opens 移動 there too) never steps the screen, which would stay
    // up for good, reopening itself.
    const isPlaying = state === "playing";
    if (isPlaying) beginArrival("warp", place.name);
    // A 移動 chosen while paused (P) goes on loading: the paused frame would hold the world, and the
    // screen with it, for its 20 s.
    paused = false;
    $("#paused").hidden = true;
    if (replay) stopReplay();
    if (autopilot) stopAutopilot(i18n.t("toast.autopilotOffForWarp"));
    if (mode === "foot") {
      walker.leave();
      vehicle.setParked(false);
      mode = "car";
    }
    const yaw = carYaw(vehicle.quaternion());
    // An entrance's town is round its ramp's foot, where the car goes: the deck point can lie some
    // hundreds of metres on, out of the 300 m the streets, kerbs and town are loaded within.
    const target = place.approach ?? place;
    const at = frame.toLocal(target.lat, target.lon, frame.origin.h);
    vehicle.teleport(at, yaw);
    frozen = true;
    vehicle.setFrozen(true);
    const deck = place.xid ? { xid: place.xid, lat: place.lat, lon: place.lon } : undefined;
    warping = {
      label: place.name,
      since: performance.now(),
      yaw,
      span: newSpan("warp"),
      deck,
      ...(place.approach ? { entrance: place.approach } : {}),
      triedStreet: false,
    };
    deckHold = null;
    // A street spawn still waiting (the start's, 6 s in) is the old place's: left on, it moved the car
    // during the 移動 (27 m), which then needed a second recentre queued behind the place's paving,
    // and the car stayed held 143–420 s on a 4x slower CPU. The landing asks for its own.
    needsStreetSpawn = false;
    warpCount++;
    const kind = deck ? "expressway" : "street";
    log(
      "warp_start",
      {
        to: place.name,
        lat: target.lat,
        lon: target.lon,
        kind,
        xid: deck?.xid,
        ...(place.approach ? { entranceRun: place.approach.run } : {}),
      },
      warping.span,
    );
    // The local frame follows the car there, so the far town is near the origin again.
    // A tile request from the previous destination must not overwrite this warp's streets.
    const isLoadDropped = roadsLoading || pavingLaid !== pavingWanted;
    if (isLoadDropped) needsRoadReload = true;
    roadLoadSerial++;
    // Paving held for the load in flight is stale now: drop it.
    pavingOrder.begin(roadLoadSerial);
    roadsLoading = false;
    recenter(true);
  };
  const finishWarp = (now: number) => {
    if (!warping) return;
    const pos = vehicle.position();
    const isRecentering = recentering !== null || Math.hypot(pos.x, pos.z) > 1;
    if (isRecentering) return;
    const g = frame.toGeodetic(new Vector3());
    // The decks around the landing place too (knowledge/road-redesign-plan.md 4.5): open ground is
    // looked for by rays through the fixed colliders, so a deck still to come would not be seen.
    // Not forever: a deck tile that fails to load must not hold the warp (as the town's 12 s).
    const isWaitOver = now - warping.since > WARP_WAIT_MS;
    const areDecksReady = (expressway?.isSettledAt(g.lat, g.lon) ?? true) || isWaitOver;
    const isGroundReady = terrain.hasColliderAt(g.lat, g.lon) && areDecksReady;
    // The town round the landing place, all of it (src/world/nearbyLoad.ts: the tiles within
    // 300 m, counted from when they began to be requested here). Why not 95 % of the whole load:
    // the nearby tiles can be the last 5 % (川口駅 landed with 1 of 5), and the value held between
    // two waves (0.998) passed it.
    const isTownReady = buildings.nearbyLoadProgress() >= 0.999 || isWaitOver;
    if (!isGroundReady) return;
    // Under the loading screen, once the place's streets and kerbs are in, the car goes straight onto
    // its street, and the screen waits for the town round it there (src/game/arrival.ts). Why not the
    // town round the place first, as without the screen: the street can lie 150 m off, and the town
    // round it was then loaded a second time (5 of 15 warps, 1.3–3.0 s). Not for an expressway spot:
    // its car goes onto its deck, whose chunk is waited for below.
    const isStreetFirst =
      !isTownReady && !warping.deck && !warping.triedStreet && isCovered() && areStreetsIn();
    if (!isTownReady && !isStreetFirst) return;
    const entrance = warping.entrance ? entranceLandingNow(warping.entrance) : null;
    // An entrance waits for its ramp's foot in the graph as a spot for its chunk, the deck below
    // being the fallback once the wait is over (warp_approach_missed).
    const entranceStep = warping.entrance ? deckWarpStep(now - warping.since, entrance !== null) : null;
    if (entranceStep === "wait") return;
    const isEntrancePut = entrance !== null && roadGraph !== null && putAtEntrance(roadGraph, entrance, now);
    if (isEntrancePut) return;
    // Found but not put (the ground's height there not known yet): again next frame, within the wait.
    const isPutRetried = entrance !== null && deckWarpStep(now - warping.since, false) === "wait";
    if (isPutRetried) return;
    if (warping.entrance && warping.deck) {
      warn(
        "warp_approach_missed",
        { to: warping.label, run: warping.entrance.run, durationMs: Math.round(now - warping.since) },
        warping.span,
      );
      // A warp of its own to the deck point, as the one tap's. Why not land on it from here: the car
      // waits at the ramp's foot, and the main line's point can be some 470 m on (汐留入口), beyond
      // the 400 m the decks' colliders are made within, so the deck would never be found.
      const { label, deck } = warping;
      // Not again if warpTo refuses (a pursuit): this warp goes on to its deck or street below.
      warping.entrance = undefined;
      warpTo({ name: label, kind: expresswayKind("entrance"), lat: deck.lat, lon: deck.lon, xid: deck.xid });
      if (warping) warping.missedApproach = true;
      return;
    }
    const landing = warping.deck ? deckLandingNow(warping.deck) : null;
    // A spot's chunk waits for the graph that has it and for its collider (isSettledAt says only
    // that the last refresh was here). Not forever: deckWarpStep gives up for a street.
    const step = warping.deck ? deckWarpStep(now - warping.since, landing !== null) : "street";
    const isDeckPending = step === "wait";
    if (isDeckPending) return;
    // Once: a place with no street to be put on would otherwise try again every frame.
    if (isStreetFirst) warping.triedStreet = true;
    if (!isStreetFirst) buildings.buildCollidersNear(new Vector3());
    const durationMs = Math.round(now - warping.since);
    const pose = landing && roadGraph ? putOnDeck(roadGraph, landing.seg, landing.s) : null;
    if (pose) {
      deckHold = { reason: "warp" };
      // A street spawn left over from the start or an earlier warp would move it off the deck.
      needsStreetSpawn = false;
      expresswayWatch.reset();
      const g2 = frame.toGeodetic(pose.at);
      log(
        "warp_landed",
        {
          to: warping.label,
          durationMs,
          streetFirst: false,
          kind: "expressway",
          ...(warping.missedApproach ? { landing: "main" as const } : {}),
          xid: landing!.seg.line.xid,
          lat: Number(g2.lat.toFixed(6)),
          lon: Number(g2.lon.toFixed(6)),
          surfaceY: Number(pose.surfaceY.toFixed(2)),
          yaw: Number(pose.yaw.toFixed(3)),
        },
        warping.span,
      );
    } else {
      const held = vehicle.position().clone();
      vehicle.teleport(findOpenGround(0, 0), warping.yaw);
      // No street to be put on: back to the place, to land in its town as without the screen.
      if (isStreetFirst && !placeOnStreet()) return vehicle.teleport(held, warping.yaw);
      chase.snap();
      needsStreetSpawn = !isStreetFirst;
      streetSpawnSince = now;
      const isDeckMissed = warping.deck !== undefined;
      if (isDeckMissed)
        warn("warp_deck_missed", { to: warping.label, xid: warping.deck!.xid, durationMs }, warping.span);
      log(
        "warp_landed",
        { to: warping.label, durationMs, streetFirst: isStreetFirst, kind: "street" },
        warping.span,
      );
    }
    toast(i18n.t("toast.warped", { place: warping.label }), "#7dff9a");
    warping = null;
    positionLink.landedFromWarp();
  };
  /**
   * Where an entrance's car goes now (expresswayWarp.ts entranceLanding), once the place's streets
   * and their kerbs are in (the lane is kept left of the kerbs), or null while they or the ramp's
   * deck are not.
   */
  const entranceLandingNow = (end: EntranceEnd) => {
    const graph = roadGraph;
    const isStreetReady = graph !== null && areStreetsIn() && isPavingIn();
    if (!isStreetReady) return null;
    const p = frame.toLocal(end.lat, end.lon, frame.origin.h);
    return entranceLanding(graph, end.run, p, isLaneWide, (seg) => isCarSurface(seg) && !seg.closed);
  };
  /**
   * The car put where `at` says (on the street or the connector in its lane, on the ramp's deck
   * standing as a spot's), the warp ended: false where the ground or the deck's surface is unknown
   * there (the caller goes on to the main line's deck).
   */
  const putAtEntrance = (graph: RoadGraph, at: EntranceLanding, now: number): boolean => {
    if (!warping) return false;
    const isOnDeck = at.kind === "ramp";
    const lane = at.lane === "right" ? Math.max(0, at.seg.lanes - 1) : 0;
    const pose = isOnDeck ? putOnDeck(graph, at.seg, at.s) : putInLane(graph, at.seg, at.s, at.sign, lane);
    if (!pose) return false;
    buildings.buildCollidersNear(new Vector3());
    // On the ground the car drives off as from any street; on the ramp it is held as on a spot's deck.
    deckHold = isOnDeck ? { reason: "warp" } : null;
    // A street spawn left over from the start or an earlier warp would move it off its place.
    needsStreetSpawn = false;
    expresswayWatch.reset();
    const g = frame.toGeodetic(pose.at);
    log(
      "warp_landed",
      {
        to: warping.label,
        durationMs: Math.round(now - warping.since),
        streetFirst: false,
        kind: isOnDeck ? "expressway" : "street",
        landing: at.kind,
        lane,
        ...(at.seg.line.xid ? { xid: at.seg.line.xid } : {}),
        lat: Number(g.lat.toFixed(6)),
        lon: Number(g.lon.toFixed(6)),
        yaw: Number(pose.yaw.toFixed(3)),
      },
      warping.span,
    );
    toast(i18n.t("toast.warped", { place: warping.label }), "#7dff9a");
    warping = null;
    positionLink.landedFromWarp();
    return true;
  };
  /**
   * Where a spot's car goes now: its chunk in the road graph, with its collider (isCarSurface), or
   * null while either is missing.
   */
  const deckLandingNow = (deck: { xid: string; lat: number; lon: number }) => {
    const graph = roadGraph;
    if (!graph) return null;
    const p = frame.toLocal(deck.lat, deck.lon, frame.origin.h);
    return deckLanding(graph, deck.xid, p, (seg) => isCarSurface(seg) && !seg.closed);
  };
  /** The expressway's spots (?expressway), read once when 移動 is first opened; null until then. */
  let expresswaySpotList: XwWarpSpot[] | null = null;
  let isLoadingExpresswaySpots = false;
  /** Whether the last read of the spots failed (the button says so; opening 移動 again retries). */
  let hasExpresswaySpotsFailed = false;
  const loadExpresswaySpots = () => {
    const isNeeded = expressway !== null && expresswaySpotList === null && !isLoadingExpresswaySpots;
    if (!isNeeded) return;
    isLoadingExpresswaySpots = true;
    void fetchExpresswayTiles(import.meta.env.BASE_URL)
      .then((tiles) => {
        const spots = tiles ? expresswaySpots(tiles) : null;
        log("warp_expressway_spots", { tiles: tiles?.length ?? 0, spots: spots?.length ?? 0 });
        // Not read: left null, so the next opening of 移動 asks again (a dropped connection).
        expresswaySpotList = spots;
        hasExpresswaySpotsFailed = spots === null;
      })
      .catch((failure: unknown) => {
        logError("warp_expressway_spots_failed", { error: String(failure) });
        hasExpresswaySpotsFailed = true;
      })
      .finally(() => {
        isLoadingExpresswaySpots = false;
        const isOpen = $<HTMLDialogElement>("#warp").open;
        if (isOpen) showWarpResults();
      });
  };
  /** A spot's kind, with the operator's name from the name layer's key (roadNames.ts OPERATOR_KEY). */
  const expresswayKind = (role: XwWarpSpot["role"]) => {
    const operator = i18n.t(OPERATOR_KEY);
    if (role === "entrance") return i18n.t("warp.kind.xwEntrance", { operator });
    if (role === "exit") return i18n.t("warp.kind.xwExit", { operator });
    return i18n.t("warp.kind.xwRoute", { operator });
  };
  const expresswayPlaces = (): WarpPlace[] =>
    (expresswaySpotList ?? []).map((spot) => ({
      name: spot.name,
      kind: expresswayKind(spot.role),
      lat: spot.lat,
      lon: spot.lon,
      xid: spot.xid,
      ...(spot.approach ? { approach: spot.approach } : {}),
      // Found by 高速 / 都市高速 / expressway too, whatever the language in force.
      aka: EXPRESSWAY_AKA,
    }));
  /**
   * The place's streets are laid and their kerbs too (hasKerbs's), with nothing left in the road work:
   * a car can be put on them now. `isPavingDone` the paving's part: this load's laid by default; the
   * street search's end passes isPavingIn, so a paving download that never comes does not hold it.
   */
  const areStreetsIn = (isPavingDone = pavingLaid === pavingWanted) => {
    const centre = frame.toGeodetic(new Vector3());
    const isPlaceRead =
      haversineMeters(centre.lat, centre.lon, roadDataCenter.lat, roadDataCenter.lon) <= 300;
    const isIdle = !roadsLoading && !needsRoadReload && recentering === null && roadUpdates.pending === 0;
    return isOwnGraph() && isPlaceRead && isIdle && isPavingDone;
  };
  /** What the loading screen waits for, read from the world's own state (src/game/arrival.ts). */
  const arrivalGates = (): ArrivalGates => {
    const car = frame.toGeodetic(vehicle.position());
    const target = traffic.targetCount();
    return {
      landed: warping === null,
      // As refreshRoads is called (300 m from the streets' centre): the roads of where the car is.
      roadData: haversineMeters(car.lat, car.lon, roadDataCenter.lat, roadDataCenter.lon) <= 300,
      town: buildings.nearbyLoadProgress(),
      // This load's paving, as long as the car's kerbs wait for it. Why not every paving download in
      // flight: one a 移動 had dropped held the screen to its 20 s, and so did a start's own that took
      // 17.7 s after the car was put down without it (review r2). Laid later, it goes up in play's
      // slices, as it did before the screen.
      roadsIdle:
        !roadsLoading &&
        !needsRoadReload &&
        recentering === null &&
        roadUpdates.pending === 0 &&
        isPavingIn(),
      onStreet: warping === null && !needsStreetSpawn,
      trafficShare: target > 0 ? traffic.counts().generic / target : 1,
    };
  };
  /** The loading screen's frame: its line and bar, and its lifting (before the paused frame returns). */
  const stepArrival = (wall: number) => {
    const a = arriving;
    const isUp = a !== null && a.lifted === null;
    if (!isUp) return;
    const gates = arrivalGates();
    const wasFinishing = a.isFinishing;
    const view = a.step(wall, gates);
    arrivalScreen.show(view);
    // The walls round the street the car stands on, all at once while nobody sees the frame: the car
    // can land there before its town (finishWarp), and the per-tick colliders would follow it later.
    const isFinishBeginning = a.isFinishing && !wasFinishing;
    if (isFinishBeginning) buildings.buildCollidersNear(vehicle.position());
    // Play's own slices from the finish on: it judges the frames as they will be seen. A gate lost in
    // it (a load the car's placing started) brings the long slices back.
    const isCoveredWork = !a.isFinishing && view.lift === null;
    FrameWork.coveredBudgetMs = isCoveredWork ? COVERED_SLICE_MS : null;
    // The town round the car before the rest of it (src/world/nearbyLoad.ts nearbyFirstOrder).
    buildings.nearbyFirst = isCoveredWork;
    // One tile parsed at a time from the finish until a moment after the lift (Buildings.paceUntil).
    buildings.paceUntil = isCoveredWork ? 0 : wall + PACE_AFTER_LIFT_MS;
    if (view.lift === null) return;
    const durationMs = Math.round(a.clockMs);
    const isTimedOut = view.lift === "timeout";
    if (isTimedOut)
      warn("arrival_timeout", { kind: a.kind, to: a.label, durationMs, missing: a.missing(gates) }, a.span);
    // Lifted on its 20 s without a finish: its walls were never built at once, and the per-tick
    // colliders would only follow the car.
    const isLiftedUnfinished = isTimedOut && !a.isFinishing;
    if (isLiftedUnfinished) buildings.buildCollidersNear(vehicle.position());
    // Lifted on its 20 s with the car still held (not landed, or not yet on its street): say why it waits.
    const isCarHeld = isTimedOut && !(gates.landed && gates.onStreet);
    if (isCarHeld) heldToasts?.unshift([i18n.t("toast.arrivalStillLoading"), "#ffb347"]);
    log(
      "arrival_lifted",
      { kind: a.kind, to: a.label, durationMs, reason: view.lift, gatesMs: { ...a.gatesMs } },
      a.span,
    );
    arrivalScreen.lift(() => {
      // Another 移動 under the fade took the screen back up: it is still arriving.
      const isStillLifted = arriving === a && a.lifted !== null;
      if (!isStillLifted) return;
      arriving = null;
      releaseToasts();
    }, view.lift !== "timeout");
  };
  /** Everything with a name and a place: landmarks, police, the licence centres, spots, wards. */
  const warpPlaces = (): WarpPlace[] => {
    const label = new Map(categories.map((c) => [c.id, categoryLabel(c.id, c.label)]));
    const wards = new Map<string, { lat: number; lon: number; n: number }>();
    for (const p of pois) {
      const w = wards.get(p.ward) ?? { lat: 0, lon: 0, n: 0 };
      wards.set(p.ward, { lat: w.lat + p.lat, lon: w.lon + p.lon, n: w.n + 1 });
    }
    return [
      ...landmarkPlaces(landmarkEntries, i18n.t("warp.kind.landmark")),
      ...[...wards].map(([ward, w]) => ({
        name: ward,
        kind: i18n.t("warp.kind.ward"),
        lat: w.lat / w.n,
        lon: w.lon / w.n,
      })),
      ...(policeData?.centres ?? []).map(([lon, lat, name]) => ({
        name,
        kind: i18n.t("warp.kind.licenseCenter"),
        lat,
        lon,
      })),
      ...(policeData?.stations ?? []).map(([lon, lat, name]) => ({
        name,
        kind: i18n.t("warp.kind.policeStation"),
        lat,
        lon,
      })),
      ...pois.map((p) => ({
        name: p.name,
        kind: label.get(p.category) ?? p.category,
        lat: p.lat,
        lon: p.lon,
        ward: p.ward,
      })),
      ...destinations.map(destinationPlace),
      ...expresswayPlaces(),
    ];
  };
  /** Between a place's kind, ward and distance in the lists. */
  const kindSeparator = () => (i18n.getLocale() === "en" ? " · " : "・");
  const showWarpResults = () => {
    const query = $<HTMLInputElement>("#warp-query").value;
    const places = warpPlaces();
    // Before typing: the landmarks and the wards to choose from (their kinds, in the language in force).
    const firstKinds = new Set([
      i18n.t("warp.kind.landmark"),
      i18n.t("warp.kind.ward"),
      expresswayKind("entrance"),
      expresswayKind("exit"),
      expresswayKind("route"),
    ]);
    const shown = query.trim() ? searchPlaces(places, query) : places.filter((p) => firstKinds.has(p.kind));
    const pick = (p: WarpPlace) => {
      $<HTMLDialogElement>("#warp").close();
      warpTo(p);
    };
    renderPlaceList($("#warp-results"), shown, pick, { separator: kindSeparator() });
    const nearestSpot = nearestExpresswayPlace();
    const toExpressway = $<HTMLButtonElement>("#warp-expressway");
    toExpressway.hidden = expressway === null;
    toExpressway.disabled = nearestSpot === null;
    toExpressway.title = nearestSpot
      ? nearestSpot.name
      : hasExpresswaySpotsFailed
        ? i18n.t("warp.expresswayFailed")
        : i18n.t("warp.expresswayLoading");
    $("#warp-home-label").textContent = home
      ? i18n.t("warp.homeLabel", { place: home.label ?? i18n.t("warp.homeSet") })
      : i18n.t("warp.noHome");
  };
  $("#warp-query").addEventListener("input", showWarpResults);
  $("#warp-home").addEventListener("click", () => {
    if (!home) return toast(i18n.t("toast.noHome"));
    $<HTMLDialogElement>("#warp").close();
    warpTo({ name: i18n.t("warp.home"), kind: i18n.t("warp.home"), lat: home.lat, lon: home.lon });
  });
  /** The expressway spot nearest the car (the one-tap 「都市高速へ」), or null before they are read. */
  const nearestExpresswayPlace = (): WarpPlace | null => {
    const places = expresswayPlaces();
    if (places.length === 0) return null;
    const g = frame.toGeodetic(focusPos());
    return byDistance(places, g)[0];
  };
  $("#warp-expressway").addEventListener("click", () => {
    const spot = nearestExpresswayPlace();
    if (!spot) return;
    $<HTMLDialogElement>("#warp").close();
    // Onto the deck itself, an entrance's too: the one tap is for getting on the expressway now.
    const { approach: _foot, ...deck } = spot;
    warpTo(deck);
  });
  $("#warp-set-home").addEventListener("click", () => {
    const g = frame.toGeodetic(focusPos());
    const label = [wardName, townName].filter(Boolean).join(" ") || undefined;
    // Marked when near the browser's own position: no URL is written near it (game/positionLink.ts).
    home = positionLink.homeToKeep({ lat: g.lat, lon: g.lon, label }, home);
    saveHome(home);
    showWarpResults();
    toast(i18n.t("toast.homeSet"), "#7dff9a");
  });
  // この場所を共有: the link carries the real place, so a dialog says so before it goes anywhere
  // (game/placeShare.ts), and in red near 自宅 or the browser's own position.
  const shareDialog = $<HTMLDialogElement>("#share-dialog");
  let sharing: { url: string; nearPrivate: boolean } | null = null;
  // From 移動 and from the button under the minimap (#hud-share): the same dialog either way.
  const openShare = () => {
    const g = frame.toGeodetic(focusPos());
    const pos = { lat: g.lat, lon: g.lon };
    sharing = {
      url: shareUrl(location.origin, location.pathname, pos),
      nearPrivate: isNearPrivate(pos, spawn, sessionHere(), home),
    };
    $("#share-url").textContent = sharing.url;
    $("#share-near").hidden = !sharing.nearPrivate;
    shareDialog.showModal();
  };
  $("#warp-share").addEventListener("click", openShare);
  $("#hud-share").addEventListener("click", (e) => {
    // Let go of focus first, as the toolbar does: the closed dialog hands focus back to what had it,
    // and a focused button would take the next Space as another click.
    (e.currentTarget as HTMLButtonElement).blur();
    if (!shareDialog.open) openShare();
  });
  $("#share-confirm").addEventListener("click", () => {
    const now = sharing;
    if (!now) return;
    void handOn(now.url, i18n.t("share.shareTitle")).then((result) => {
      // Closed by the player in the share sheet: the dialog stays, to share or cancel again.
      if (result === "cancelled") return;
      // Refused: the dialog stays with the link on it, to be copied by hand.
      if (result === "refused") return toast(i18n.t("toast.shareRefused"), "#ff6b6b");
      shareDialog.close();
      sharing = null;
      log("place_link_shared", {
        via: result === "shared" ? "share-sheet" : "clipboard",
        nearPrivate: now.nearPrivate,
      });
      if (result === "copied") toast(i18n.t("toast.shareCopied"), "#7dff9a");
    });
  });

  // ---------- UI wiring ----------
  const timeButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-time]")];
  const setTime = (mode: TimeMode) => {
    env.timeMode = mode;
    for (const b of timeButtons) b.setAttribute("aria-pressed", String(b.dataset.time === mode));
  };
  setTime("real");
  for (const b of timeButtons) b.addEventListener("click", () => setTime(b.dataset.time as TimeMode));
  input.on("time", () => {
    const next = TIME_MODES[(TIME_MODES.indexOf(env.timeMode) + 1) % TIME_MODES.length];
    setTime(next);
    toast(i18n.t("toast.timeOfDay", { label: i18n.t(TIME_KEY[next]) }));
  });
  const weatherButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-weather]")];
  const setWeather = (mode: WeatherMode) => {
    env.weather = mode;
    for (const b of weatherButtons) b.setAttribute("aria-pressed", String(b.dataset.weather === mode));
  };
  setWeather(env.weather);
  for (const b of weatherButtons)
    b.addEventListener("click", () => setWeather(b.dataset.weather as WeatherMode));
  input.on("weather", () => {
    setWeather(WEATHER_MODES[(WEATHER_MODES.indexOf(env.weather) + 1) % WEATHER_MODES.length]);
    toast(i18n.t("toast.weather", { label: i18n.t(WEATHER_KEY[env.weather]) }));
  });
  input.on("ground", () => {
    terrain.setStyle(terrain.getStyle() === "photo" ? "plateau" : "photo");
    const isPhoto = terrain.getStyle() === "photo";
    toast(i18n.t("toast.ground", { name: i18n.t(isPhoto ? "toast.groundPhoto" : "toast.groundPlateau") }));
  });
  input.on("camera", () => toast(i18n.t("toast.camera", { name: i18n.t(CAMERA_KEY[chase.cycle()]) })));
  input.on("mute", () => toast(i18n.t(audio.toggleMute() ? "toast.soundOff" : "toast.soundOn")));
  // 復帰 (R) puts the car on the nearest street: not while the police are dealing with it.
  input.on("reset", () => {
    if (enforcing()) return toast(i18n.t("toast.enforcingBusy"), "#ff6b6b");
    respawnHere("reset");
  });
  input.on("help", () => $<HTMLDialogElement>("#help").showModal());
  // タイトルへ: the title screen is the page's own start screen, so going back is a fresh load (what
  // the browser keeps — records, spots, home, settings — survives it).
  input.on("title", () => {
    // A fresh load would end the pursuit, the stop or the story half way: they finish first.
    if (enforcing()) return toast(i18n.t("toast.enforcingBusy"), "#ff6b6b");
    $<HTMLDialogElement>("#title-dialog").showModal();
  });
  $("#title-confirm").addEventListener("click", () => {
    log("title_reload", {});
    location.reload();
  });
  input.on("warp", () => {
    loadExpresswaySpots();
    showWarpResults();
    $<HTMLDialogElement>("#warp").showModal();
    $<HTMLInputElement>("#warp-query").focus();
  });
  // 広域地図 (Shift+O, game/wideMap.ts): the 23 wards on GSI's 標準地図, the game paused under it as
  // under 設定; a place picked there becomes the destination (as 目的地) or is gone to (as 移動).
  const wideMapDialog = $<HTMLDialogElement>("#wide-map");
  let pausedBeforeWideMap = false;
  const wideMap = new WideMap({
    dialog: wideMapDialog,
    canvas: $<HTMLCanvasElement>("#wide-map-canvas"),
    query: $<HTMLInputElement>("#wide-map-query"),
    results: $("#wide-map-results"),
    chosen: $("#wide-map-chosen"),
    here: $<HTMLButtonElement>("#wide-map-here"),
    zoomIn: $<HTMLButtonElement>("#wide-map-in"),
    zoomOut: $<HTMLButtonElement>("#wide-map-out"),
    setDestination: $<HTMLButtonElement>("#wide-map-dest"),
    warp: $<HTMLButtonElement>("#wide-map-warp"),
    areas,
    car: () => {
      if (hudHere) return hudHere;
      const g = frame.toGeodetic(focusPos());
      return { lat: g.lat, lon: g.lon, heading: 0 };
    },
    route: () => (nav.route ? navGeo.points : []),
    target: () => missions.current?.target ?? null,
    home: () => home,
    spots: () => {
      const entrance = expresswayKind("entrance");
      const colour = new Map(categories.map((c) => [c.id, c.color]));
      const label = new Map(categories.map((c) => [c.id, categoryLabel(c.id, c.label)]));
      return [
        ...pois
          .filter((p) => p.category !== "station")
          .map((p) => ({
            name: p.name,
            kind: label.get(p.category) ?? p.category,
            ward: p.ward,
            lat: p.lat,
            lon: p.lon,
            ...WIDE_SPOT_STYLE.other,
            color: colour.get(p.category) ?? WIDE_SPOT_STYLE.other.color,
          })),
        ...pois
          .filter((p) => p.category === "station")
          .map((p) => ({
            name: p.name,
            kind: label.get(p.category) ?? p.category,
            ward: p.ward,
            lat: p.lat,
            lon: p.lon,
            ...WIDE_SPOT_STYLE.station,
          })),
        ...expresswayPlaces()
          .filter((p) => p.kind === entrance)
          .map((p) => ({ ...p, ...WIDE_SPOT_STYLE.entrance })),
        ...landmarkPlaces(landmarkEntries, i18n.t("warp.kind.landmark")).map((p) => ({
          ...p,
          ...WIDE_SPOT_STYLE.landmark,
        })),
      ];
    },
    searchable: warpPlaces,
    nameAt,
    canGo: (lat, lon) => (areas ? areas.lookup(lat, lon) !== null : inBounds(lat, lon)),
    // The pause (P) the map was opened in stays for a destination; a 移動 ends it (warpTo).
    onDestination: (place) => chooseDestination(place),
    onWarp: (place) => {
      pausedBeforeWideMap = false;
      warpTo(place);
    },
  });
  input.on("wideMap", () => {
    if (state !== "playing" || wideMap.isOpen) return;
    // The entrances' dots: read once, for the next opening if not in yet.
    loadExpresswaySpots();
    pausedBeforeWideMap = paused;
    paused = true;
    document.exitPointerLock();
    wideMap.open();
  });
  wideMapDialog.addEventListener("close", () => {
    paused = pausedBeforeWideMap;
  });
  input.on("credits", () => {
    void regulationTiles.meta().then((regs) => {
      $("#credits-body").innerHTML = renderCredits(poiFile?.sources ?? [], regs, landmarkEntries);
      $<HTMLDialogElement>("#credits").showModal();
    });
  });
  // 目的地 (N): the chooser — search, landmarks, home, おまかせ (the game's timed mission).
  input.on("mission", () => openDestinations());
  /** おまかせ: a real spot nearby, against the clock, for points. */
  const startRandomMission = () => {
    const g = frame.toGeodetic(vehicle.position());
    const m = missions.start(g.lat, g.lon, gameNow());
    if (m)
      toast(i18n.t("toast.missionStart", { name: m.target.name, m: Math.round(m.startDistance) }), "#ffe14d");
    else toast(i18n.t("toast.noMission"));
  };
  buildToolbar($("#hud-toolbar"));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-action]")) {
    b.addEventListener("click", () => {
      input.trigger(b.dataset.action as Parameters<Input["trigger"]>[0]);
      b.blur();
    });
  }
  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    buildings.onResize();
  });

  // 画質 (graphics.ts): the panel in 設定, and what the renderer and the passes take from it at
  // once; the shaders read GRAPHICS.settings themselves.
  buildGraphicsPanel($("#graphics-options"), GRAPHICS, renderInfo.label);
  buildTitlePreset($<HTMLSelectElement>("#opt-graphics"), GRAPHICS);
  const applyGraphics = (g: GraphicsSettings) => {
    renderer.setPixelRatio(pixelRatioFor(g.resolution));
    renderer.setSize(window.innerWidth, window.innerHeight);
    buildings.onResize();
    blur.level = g.motionBlur;
    const hasShadows = g.shadows !== "off";
    const size = hasShadows ? Number(g.shadows) : env.sun.shadow.mapSize.x;
    const isShadowChanged = hasShadows !== renderer.shadowMap.enabled || env.sun.shadow.mapSize.x !== size;
    if (!isShadowChanged) return;
    env.sun.shadow.mapSize.set(size, size);
    renderer.shadowMap.enabled = hasShadows;
  };
  applyGraphics(GRAPHICS.settings);
  GRAPHICS.onChange(applyGraphics);

  // ---------- live data ----------
  const refreshWeather = async () => {
    const obs = await fetchTokyoObservation();
    if (obs) env.setObservation(obs);
    // AMeDAS updates every 10 min; retry sooner after a transient failure.
    setTimeout(refreshWeather, obs ? 10 * 60_000 : 30_000);
  };
  void refreshWeather();

  let wardName = "—";
  let townName = "";
  let lastLocate = -Infinity;
  // The street crowd's target from the last town found, the game clock and the rain (crowdVolume.ts):
  // residents' density by night, daytime density by day, times the hour's activity. Worked out again
  // only when the town, the minute, the rain or the graphics' crowdScale changes. `?traffic=full` (the
  // perf and memory measurements, see isFullTraffic) keeps the old formula on the residents' density:
  // their baselines were taken with that crowd, at whatever hour the script starts, and with people
  // leaving only beyond DESPAWN (so no trimming there either).
  pedestrians.trimsToCrowd = !isFullTraffic;
  let crowdTown: AreaHit | null = null;
  const crowdPlanner = new CrowdPlanner(isFullTraffic);
  const updateCrowd = () => {
    if (!crowdTown) return;
    const ms = env.nowMs();
    const raining = env.isRaining();
    const scale = QUALITY.crowdScale;
    const target = crowdPlanner.next(crowdTown, ms, raining, scale);
    if (target === null || target === pedestrians.crowd) return;
    const hour = jstHourOfMs(ms);
    const { density, dayDensity } = crowdTown;
    pedestrians.crowd = target;
    log("crowd_target_changed", {
      target,
      people: pedestrians.list.length,
      town: `${crowdTown.ward} ${crowdTown.town}`,
      residentsPerKm2: density,
      daytimePerKm2: dayDensity,
      clockH: Math.round(hour * 100) / 100,
      dayWeight: Math.round(dayWeight(hour) * 100) / 100,
      activity: Math.round(volumeAtHour(hour) * 100) / 100,
      raining,
      crowdScale: scale,
      isLegacy: isFullTraffic,
    });
  };
  // The share of the crowd spawned pushing a stroller, from the same town, minute and rain
  // (strollerShare.ts; strollers are part of the crowd, not added to it). `?traffic=full` has none: the
  // perf and memory baselines were taken without them (the design's decision).
  let strollerShares: StrollerShares | null = null;
  const strollerPlanner = new StrollerPlanner();
  // The pavement cyclists (PR P1): the chance that someone spawned on a JARTIC 81 pavement rides, with
  // the crowd's own hour and rain divided out (bicycleVolume.ts), and the cap at the hour. Worked out
  // at the same moments as the strollers' (the minute and the rain); none under `?traffic=full`.
  // Why the share and its hook here, outside updateStreetLife: the hook is set once (as the strollers'
  // just above, in the same if) and only reads the value updateStreetLife keeps; set inside, it would
  // be set again twice a second. With the bicycleVolume.ts import at the top, these are P1's only
  // lines in main.ts outside updateStreetLife (the street-life block, apart from the transit and
  // traffic wiring).
  let pavementBikeShare = 0;
  if (!isStreetLifeOff) {
    pedestrians.strollerShare = (offStreet) =>
      (offStreet ? strollerShares?.offStreet : strollerShares?.onStreet) ?? 0;
    pedestrians.pavementBikeShare = () => pavementBikeShare;
  }
  const updateStreetLife = () => {
    const town = crowdTown;
    const hasNoStreetLife = town === null || isStreetLifeOff;
    if (hasNoStreetLife) return;
    pedestrians.strollerMax = strollerCap(QUALITY.crowdScale);
    // Bicycle lamps by night (法第52条), at the dusk the street lights and the player's own use.
    pedestrians.lampsLit = env.nightFactor > 0.5;
    const ms = env.nowMs();
    const raining = env.isRaining();
    const next = strollerPlanner.next(town, ms, raining);
    if (!next) return;
    const hour = jstHourOfMs(ms);
    const bikeShare = pavementBicycleShareOfCrowd(hour, raining);
    const bikeMax = pavementBicycleCapAt(QUALITY.crowdScale, hour);
    // The bicycle share moves every minute (the shapes are linear between the hours): logged when it
    // moves by a hundredth, or the cap or a stroller share changes.
    const isSame =
      strollerShares !== null &&
      next.onStreet === strollerShares.onStreet &&
      next.offStreet === strollerShares.offStreet &&
      Math.round(bikeShare * 100) === Math.round(pavementBikeShare * 100) &&
      bikeMax === pedestrians.pavementBikeMax;
    strollerShares = next;
    pavementBikeShare = bikeShare;
    pedestrians.pavementBikeMax = bikeMax;
    if (isSame) return;
    log("street_life_changed", {
      strollerShare: Math.round(next.onStreet * 10000) / 10000,
      strollerShareOffStreet: Math.round(next.offStreet * 10000) / 10000,
      strollerMax: pedestrians.strollerMax,
      strollers: pedestrians.strollers(),
      pavementBikeShare: Math.round(bikeShare * 10000) / 10000,
      pavementBikeMax: bikeMax,
      pavementBikes: pedestrians.pavementBikes(),
      pavementRiders: pedestrians.pavementRiders(),
      town: `${town.ward} ${town.town}`,
      clockH: Math.round(hour * 100) / 100,
      raining,
    });
  };
  // Ward/town from bundled e-Stat 町丁 polygons (no per-player calls to GSI's reverse geocoder).
  const locate = (lat: number, lon: number) => {
    const hit = areas?.lookup(lat, lon) ?? null;
    if (hit) {
      wardName = hit.ward;
      townName = hit.town;
      crowdTown = hit;
    } else {
      townName = "";
    }
    // Every locate (twice a second), so the crowd also follows the minute and the rain.
    updateCrowd();
    updateStreetLife();
  };

  let lastGeo = { lat: spawn.lat, lon: spawn.lon };
  // What an uncaught_error line reports of the game (diagnostics.ts reads each on its own).
  setDiagnosticsState({
    mode: () => mode,
    state: () => state,
    lat: () => lastGeo.lat,
    lon: () => lastGeo.lon,
    gameTime: () => env.now().toISOString(),
    timeMode: () => env.timeMode,
    weather: () => env.weather,
    graphicsPreset: () => GRAPHICS.settings.preset,
    backend: () => renderInfo.backend,
    activeSpans: () => [
      pursuitDirector.chase?.span.spanId,
      pursuitDirector.stop?.span.spanId,
      warping?.span.spanId,
    ],
  });
  const surroundings = (): Surroundings => {
    const hour = env.displayHour(lastGeo.lat, lastGeo.lon);
    const obs = env.getObservation();
    const sky = env.isRaining() ? "雨" : (obs?.sun1h ?? 0) >= 0.3 ? "晴れ" : "くもり";
    const weather =
      env.weather === "real" && obs
        ? `${sky}で、気温は${Math.round(obs.temp ?? 20)}度くらい`
        : WEATHER_LABEL[env.skyMode];
    const bus = transit.nearest(lastGeo.lat, lastGeo.lon);
    return {
      ward: wardName === "—" ? "東京" : wardName,
      town: townName,
      timeLabel: TIME_LABEL[env.timeMode] === "リアル時刻" ? "いま" : TIME_LABEL[env.timeMode],
      clock: `${Math.floor(hour)}時${String(Math.floor((hour % 1) * 60)).padStart(2, "0")}分`,
      weather,
      nearbyPois: field.near(lastGeo.lat, lastGeo.lon, 900),
      categories,
      lat: lastGeo.lat,
      lon: lastGeo.lon,
      busLine: bus && bus.distance < 400 ? (bus.bus.note.split(" ")[0] ?? null) : null,
    };
  };
  const emergency = new EmergencyResponse(scene, audio.spatial, (x, z) => groundY(x, z));
  const phone = new Phone(
    brain,
    voice,
    () => {
      const d = new Date(Date.now() + 9 * 3600_000);
      return {
        location: `${wardName === "—" ? "" : wardName}${townName}` || "不明",
        clock: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`,
        hasIncident: emergency.active,
      };
    },
    (line) => emergency.dispatch(line === "119" ? "ambulance" : "police", roadGraph),
    gameNow,
  );
  // After an accident the phone opens where 119 and 110 are (its home), not on Y as usual.
  input.on("phone", () => {
    const isToReport = emergency.active && !phone.inCall;
    if (!isToReport) return phone.toggle();
    phone.show();
    showSocial(false);
  });
  // 拡大表示 (Shift+F): takes the phone out first if it is put away; either way it is working it.
  input.on("phoneZoom", () => {
    if (!phone.open) phone.show();
    phone.toggleZoom();
  });
  const conversation = new ConversationController(brain, voice, surroundings, (p) => pedestrians.endTalk(p));
  // 音源の位置 (game/spatialAudio.ts): the player's car, the nearest traffic, the crosswalk calls
  // (音響式信号機: walk light green, 8:00–19:00 as most are run) and people from where they stand.
  audio.spatial.car = vehicle.object;
  // A bicycle has no engine to hum (the roadway riders are traffic cars of kind "bicycle").
  audio.spatial.traffic = (visit) =>
    traffic.forEachCar((object, speed, kind) => {
      if (kind !== "bicycle") visit(object, speed, kind);
    });
  audio.spatial.crosswalks = (visit) => {
    const hour = env.displayHour(lastGeo.lat, lastGeo.lon);
    const isOperating = hour >= 8 && hour < 19;
    if (isOperating) control.forEachWalking(visit);
  };
  conversation.voiceFrom = (p) => audio.spatial.voiceFrom(p.object, "voice");
  // ---------- リプレイ ----------
  const recorder = new ReplayRecorder();
  const director = new ReplayDirector();
  type Replay = {
    t: number;
    playing: boolean;
    speed: number;
    camera: ReplayCamera;
    clones: Map<Object3D, Object3D>;
    /** The live recording, or one rebuilt from a saved violation's clip. */
    rec: ReplayRecorder;
    /** Violations on the timeline: when, what, and why (shown as a caption around the moment). */
    marks: Array<{ at: number; label: string; why: string }>;
    isClip: boolean;
    /** Close by itself here (the moment shown at the roadside: 5 s after the violation). */
    stopAt?: number;
    /** Called once it closes (the roadside conversation goes on). */
    onClose?: () => void;
  };
  /** Saved clips play through the same director: their samples become a recording again. */
  type ReplaySource = {
    rec: ReplayRecorder;
    marks: Replay["marks"];
    moment: WeatherMoment;
  };
  let replay: Replay | null = null;
  const replayCamera = $<HTMLSelectElement>("#replay-camera");
  replayCamera.replaceChildren(
    ...(Object.keys(CAMERA_LABEL) as ReplayCamera[]).map((k) => {
      const o = document.createElement("option");
      o.value = k;
      i18n.bindText(o, () => i18n.t("replay.cameraOption", { name: i18n.t(REPLAY_CAMERA_KEY[k]) }));
      return o;
    }),
  );
  const liveObjects = () => [...traffic.objects(), ...pedestrians.list.map((p) => p.object)];
  const formatT = (ms: number) =>
    `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;
  /** Open the replay at a moment (default: 20 s before the end of the recording). */
  const startReplay = (at?: number, source?: ReplaySource) => {
    const rec = source?.rec ?? recorder;
    if (rec.frames.length < (source ? 2 : 10) || state !== "playing")
      return toast(i18n.t("toast.noRecording"));
    for (const o of liveObjects()) o.visible = false;
    replay = {
      t: at ?? Math.max(rec.start, rec.end - 20000),
      playing: true,
      speed: 1,
      camera: "auto",
      clones: new Map(),
      rec,
      marks:
        source?.marks ??
        law.state.log
          .filter((r) => r.at >= rec.start && r.at <= rec.end)
          .map((r) => ({ at: r.at, label: r.label, why: replayWhy(r) })),
      isClip: source !== undefined,
    };
    if (source) {
      env.showMoment(source.moment);
      replayFocus = rec.frames[0]
        ? new Vector3(rec.frames[0].car.x, rec.frames[0].car.y, rec.frames[0].car.z)
        : null;
    }
    const r0 = replay;
    $("#replay-bar").hidden = false;
    $("#hud").classList.add("replaying");
    replayCamera.value = "auto";
    // Today's route arrows are not part of what happened.
    ribbon.clear();
    // Violations as red ticks on the timeline.
    const span = Math.max(1, rec.end - rec.start);
    $("#replay-marks").replaceChildren(
      ...r0.marks.map((r) => {
        const m = document.createElement("span");
        m.style.left = `${((r.at - rec.start) / span) * 100}%`;
        m.title = violationName(r.label);
        return m;
      }),
    );
  };
  const stopReplay = () => {
    const r = replay;
    if (!r) return;
    $("#replay-caption").hidden = true;
    for (const c of r.clones.values()) retireObject(c);
    for (const o of liveObjects()) o.visible = true;
    replay = null;
    env.showMoment(null);
    replayFocus = null;
    $("#replay-bar").hidden = true;
    $("#hud").classList.remove("replaying");
    vehicle.syncVisuals();
    // A post's video ends: back to the phone as it was.
    director.witness = null;
    videoFrame?.remove();
    videoFrame = null;
    if (reopenPhone) phone.show(false);
    reopenPhone = false;
    r.onClose?.();
  };
  /** The frame of a post's video: the poster's aspect, black beyond it, who filmed it. */
  let videoFrame: HTMLElement | null = null;
  let reopenPhone = false;
  /**
   * Play a post's video: its moment replayed from where the poster stood, with their phone's field
   * of view and hand, framed to their aspect. false when nothing is left to replay (the viewer then
   * shows the still).
   */
  const playPostVideo = (id: number): boolean => {
    const post = social.posts.find((p) => p.id === id);
    if (!post) return false;
    const r = post.record;
    const isInBuffer = r.session === SESSION && r.at >= recorder.start && r.at <= recorder.end;
    if (!isInBuffer && !r.replay) return false;
    const from = post.filmedFrom;
    const eye = from?.geo
      ? frame.toLocal(from.geo.lat, from.geo.lon, from.geo.h)
      : from
        ? new Vector3(from.eye.x, from.eye.y, from.eye.z)
        : null;
    reopenPhone = phone.open;
    phone.close();
    if (isInBuffer) startReplay(Math.max(recorder.start, r.at - CLIP_BEFORE_MS));
    else playClip(r);
    const current = replay;
    if (!current) return false;
    director.witness = eye && from ? { eye, fov: from.fov, tilt: from.tilt } : null;
    current.camera = director.witness ? "witness" : "roadside";
    replayCamera.value = current.camera;
    const [aw, ah] = (from?.aspect ?? "16:9").split(":").map(Number);
    videoFrame = document.createElement("div");
    videoFrame.id = "video-frame";
    videoFrame.style.setProperty("--ar", String(aw / ah));
    const label = document.createElement("div");
    label.className = "video-frame-label";
    label.textContent = i18n.t("replay.filmedBy", {
      app: SOCIAL_APP_NAME,
      author: post.author,
      handle: post.handle,
    });
    videoFrame.append(label);
    document.body.append(videoFrame);
    log("social_video_played", { postId: post.id, camera: current.camera }, postSpan(post));
    return true;
  };
  /** Why a violation is one, for the replay caption: the article, points and fine, and what happened. */
  const replayWhy = (r: ViolationRecord): string => {
    const fine =
      r.fine === null ? i18n.t("replay.noFine") : i18n.t("replay.fine", { fine: formatNumber(r.fine) });
    const c = r.context;
    const kmh = c ? Math.round(c.kmh) : 0;
    const limitKey = c?.limitKind === "sign" ? "replay.kmhSign" : "replay.kmhStatutory";
    const speed = !c ? "" : c.limit === null ? `${kmh} km/h` : i18n.t(limitKey, { kmh, limit: c.limit });
    // The detail already says the speed when there is one.
    const why = i18n.t("replay.why", { article: lawRef(r.article), points: pointsCount(r.points), fine });
    const detail = c?.detail ? violationDetail(c.detail) : speed;
    return [why, detail, c?.place ? recordPlace(c.place) : ""].filter(Boolean).join(" ／ ");
  };
  const playReplay = (dt: number) => {
    const r = replay;
    if (!r) return;
    const rec = r.rec;
    if (r.playing) r.t = Math.min(rec.end, r.t + dt * 1000 * r.speed);
    if (r.stopAt !== undefined && r.t >= r.stopAt) return stopReplay();
    if (r.t >= rec.end) r.playing = false;
    const s = rec.at(r.t);
    if (!s) return;
    const { a, b, k } = s;
    const pos = new Vector3(a.car.x, a.car.y, a.car.z).lerp(new Vector3(b.car.x, b.car.y, b.car.z), k);
    const quat = new Quaternion(a.car.qx, a.car.qy, a.car.qz, a.car.qw).slerp(
      new Quaternion(b.car.qx, b.car.qy, b.car.qz, b.car.qw),
      k,
    );
    vehicle.object.position.copy(pos);
    vehicle.object.quaternion.copy(quat);
    // Traffic and people as they were: copies posed from the recording.
    for (const c of r.clones.values()) c.visible = false;
    for (const [o, pa] of a.others) {
      let c = r.clones.get(o);
      if (!c) {
        c = o.clone(true);
        c.visible = true;
        scene.add(c);
        r.clones.set(o, c);
      }
      const pb = b.others.get(o) ?? pa;
      c.visible = true;
      c.position.set(
        MathUtils.lerp(pa.x, pb.x, k),
        MathUtils.lerp(pa.y, pb.y, k),
        MathUtils.lerp(pa.z, pb.z, k),
      );
      c.rotation.set(0, pa.yaw + Math.atan2(Math.sin(pb.yaw - pa.yaw), Math.cos(pb.yaw - pa.yaw)) * k, 0);
    }
    control.update(r.t / 1000, true);
    const marks = r.marks.map((v) => v.at);
    // 違反の理由: from 2.5 s before each violation to 4 s after, what it was and why.
    const near = r.marks.find((m) => r.t > m.at - 2500 && r.t < m.at + 4000);
    const caption = $("#replay-caption");
    caption.hidden = !near;
    if (near && caption.dataset.at !== String(near.at)) {
      caption.dataset.at = String(near.at);
      caption.replaceChildren(
        Object.assign(document.createElement("strong"), { textContent: `⚠ ${violationName(near.label)}` }),
        Object.assign(document.createElement("span"), { textContent: near.why }),
      );
    }
    if (r.isClip) replayFocus = pos.clone();
    director.place(
      camera,
      r.camera,
      r.t,
      { pos, quat, speed: MathUtils.lerp(a.car.speed, b.car.speed, k) },
      marks,
      (x, z) => groundY(x, z),
    );
    $<HTMLInputElement>("#replay-seek").value = String(
      Math.round(((r.t - rec.start) / Math.max(1, rec.end - rec.start)) * 1000),
    );
    $("#replay-time").textContent = `${formatT(r.t - rec.start)} / ${formatT(rec.end - rec.start)}`;
    $("#replay-play").textContent = r.playing ? "❚❚" : "▶";
  };
  input.on("replay", () => (replay ? stopReplay() : startReplay()));
  $("#replay-exit").addEventListener("click", stopReplay);
  $("#replay-play").addEventListener("click", () => {
    if (!replay) return;
    if (replay.t >= replay.rec.end) replay.t = replay.rec.start;
    replay.playing = !replay.playing;
  });
  $<HTMLInputElement>("#replay-seek").addEventListener("input", (e) => {
    if (!replay) return;
    const v = Number((e.target as HTMLInputElement).value) / 1000;
    replay.t = replay.rec.start + v * (replay.rec.end - replay.rec.start);
  });
  $<HTMLSelectElement>("#replay-speed").addEventListener("change", (e) => {
    if (replay) replay.speed = Number((e.target as HTMLSelectElement).value);
  });
  replayCamera.addEventListener("change", () => {
    if (replay) replay.camera = replayCamera.value as ReplayCamera;
  });

  // ---------- 運転席のスイッチ（City Car Driving の配置） ----------
  const controls = new CarControls();
  // 設定: WASD and 簡単操作 unless this browser chose otherwise; the seat, the screen, the sound.
  let navHidden = false;
  let prefsNow = loadPrefs();
  /** ゴッドモード (設定 › 遊び方, game/godMode.ts): violations waived, not booked. */
  const godMode = new GodMode();
  /**
   * Whether the police are dealing with the player (`enforcing`, set once the police are set up
   * below): ゴッドモード is not turned on in the middle of a chase, a stop or an arrest.
   */
  let isEnforcingNow: () => boolean = () => false;
  /**
   * HUD text that names a key, from the layout in force (index.html's own copy names P, O and F
   * from older layouts): bound, so a language switch redraws it; applyPrefs redraws it for a new
   * layout.
   */
  const showKeyHints = () => {
    i18n.bindText($("#paused"), () => i18n.t("hud.paused", { key: keyOf("pause") }));
    i18n.bindText($("#autopilot-how"), () => i18n.t("hud.autopilotHow", { key: keyOf("autopilot") }));
    i18n.bindText($("#incident-text"), () => i18n.t("incident.text", { key: keyOf("phone") }));
    $("#phone-button").title = i18n.t("hud.phoneButton", { key: keyOf("phone") });
  };
  const applyPrefs = (prefs: ControlPrefs) => {
    prefsNow = prefs;
    input.layout = prefs.layout;
    audio.volume = prefs.volume;
    audio.spatial.applyLevel();
    $<HTMLInputElement>("#opt-volume").value = String(prefs.volume);
    $("#opt-volume-value").textContent = `${Math.round(prefs.volume * 100)}%`;
    $("#minimap").hidden = !prefs.minimap;
    $<HTMLInputElement>("#opt-minimap").checked = prefs.minimap;
    $<HTMLSelectElement>("#opt-minimap-north").value = prefs.minimapNorthUp ? "north" : "heading";
    navHidden = !prefs.nav;
    $<HTMLInputElement>("#opt-nav").checked = prefs.nav;
    positionLink.setShown(prefs.latlon);
    $<HTMLInputElement>("#opt-latlon").checked = prefs.latlon;
    godMode.on = prefs.godMode;
    $<HTMLInputElement>("#opt-god").checked = prefs.godMode;
    $<HTMLInputElement>("#opt-god-title").checked = prefs.godMode;
    $("#god-status").hidden = !prefs.godMode;
    controls.assist = prefs.assist;
    cockpit.setSeat(prefs.seatUp, prefs.seatBack);
    mirrorCharms.setChoice(prefs.charm);
    $<HTMLSelectElement>("#opt-charm").value = prefs.charm;
    $<HTMLInputElement>("#opt-seat-up").value = String(prefs.seatUp);
    $<HTMLInputElement>("#opt-seat-back").value = String(prefs.seatBack);
    const cm = (m: number) => `${m > 0 ? "+" : ""}${Math.round(m * 100)} cm`;
    $("#opt-seat-up-value").textContent = cm(prefs.seatUp);
    $("#opt-seat-back-value").textContent = cm(prefs.seatBack);
    $<HTMLSelectElement>("#opt-layout").value = prefs.layout;
    $<HTMLSelectElement>("#opt-assist").value = prefs.assist;
    showControls();
  };
  /** The help's list, the hints and the toolbar's badges: keys, or the pad's buttons after a pad. */
  const showControls = () => {
    const pad = input.pad.pad;
    renderKeyList($("#help-keys"), prefsNow, pad && { name: pad.name, rows: input.pad.helpRows() });
    showKeyHints();
    const isPad = input.pad.source === "pad" && pad !== null;
    labelToolbar($("#hud-toolbar"), prefsNow.layout, isPad ? (a) => input.label(a) : undefined);
  };
  applyPrefs(prefsNow);
  // The help's key list and the hints' titles are built in code: again in the new language, and
  // when a pad comes, goes, is rebound, or takes over from the keyboard (and back).
  i18n.onLocaleChange(showControls);
  input.pad.onChange(showControls);
  mountPadSettings($("#pad-settings"), input.pad);
  const logControls = (prefs: ControlPrefs) =>
    log("controls_changed", {
      layout: prefs.layout,
      assist: prefs.assist,
      seatUpM: prefs.seatUp,
      seatBackM: prefs.seatBack,
      volume: prefs.volume,
      minimap: prefs.minimap,
      minimapNorthUp: prefs.minimapNorthUp,
      nav: prefs.nav,
      latlon: prefs.latlon,
      charm: prefs.charm,
      godMode: prefs.godMode,
    });
  const savePrefsAndApply = (prefs: ControlPrefs) => {
    savePrefs(prefs);
    applyPrefs(prefs);
  };
  const SETTING_INPUTS = [
    "#opt-layout",
    "#opt-assist",
    "#opt-seat-up",
    "#opt-seat-back",
    "#opt-volume",
    "#opt-minimap",
    "#opt-minimap-north",
    "#opt-nav",
    "#opt-latlon",
    "#opt-charm",
    "#opt-god",
  ];
  // "input" too: the seat and the volume follow the slider while it is dragged.
  for (const id of SETTING_INPUTS)
    for (const type of ["input", "change"])
      $(id).addEventListener(type, () => {
        const wasGod = prefsNow.godMode;
        const wantsGod = $<HTMLInputElement>("#opt-god").checked;
        const isGodRefused = wantsGod && !wasGod && isEnforcingNow();
        const prefs: ControlPrefs = {
          layout: $<HTMLSelectElement>("#opt-layout").value === "ccd" ? "ccd" : "wasd",
          assist: $<HTMLSelectElement>("#opt-assist").value === "real" ? "real" : "easy",
          seatUp: seatOf($<HTMLInputElement>("#opt-seat-up").value, SEAT_RANGE.up, DEFAULT_PREFS.seatUp),
          seatBack: seatOf(
            $<HTMLInputElement>("#opt-seat-back").value,
            SEAT_RANGE.back,
            DEFAULT_PREFS.seatBack,
          ),
          volume: volumeOf($<HTMLInputElement>("#opt-volume").value),
          minimap: $<HTMLInputElement>("#opt-minimap").checked,
          minimapNorthUp: $<HTMLSelectElement>("#opt-minimap-north").value === "north",
          nav: $<HTMLInputElement>("#opt-nav").checked,
          latlon: $<HTMLInputElement>("#opt-latlon").checked,
          charm: charmOf($<HTMLSelectElement>("#opt-charm").value),
          godMode: wantsGod && !isGodRefused,
        };
        savePrefsAndApply(prefs);
        if (isGodRefused) toast(i18n.t("toast.godModeBusy"), "#ff6b6b");
        else if (prefs.godMode !== wasGod)
          toast(i18n.t(prefs.godMode ? "toast.godModeOn" : "toast.godModeOff"), "#ffd400");
        if (type === "change") logControls(prefs);
      });
  // The start screen's box: the same ゴッドモード as 設定 › 遊び方 (the police are not on anyone yet).
  const titleGod = $<HTMLInputElement>("#opt-god-title");
  titleGod.addEventListener("change", () => {
    savePrefsAndApply({ ...prefsNow, godMode: titleGod.checked });
    logControls(prefsNow);
  });
  let paused = false;
  const inCarOnly = (fn: () => void) => () => {
    if (mode === "car" && state === "playing") fn();
  };
  input.on(
    "indicatorLeft",
    inCarOnly(() => controls.toggleIndicator("left")),
  );
  input.on(
    "indicatorRight",
    inCarOnly(() => controls.toggleIndicator("right")),
  );
  input.on(
    "hazard",
    inCarOnly(() => {
      controls.hazard = !controls.hazard;
      toast(i18n.t(controls.hazard ? "toast.hazardOn" : "toast.hazardOff"));
    }),
  );
  input.on(
    "lights",
    inCarOnly(() => {
      const lights = controls.cycleLights();
      const label = lights === "auto" ? "AUTO" : i18n.t(lights === "on" ? "hud.lightsOn" : "hud.lightsOff");
      toast(i18n.t("toast.lights", { mode: label }));
    }),
  );
  input.on(
    "highBeam",
    inCarOnly(() => {
      controls.highBeam = !controls.highBeam;
      toast(i18n.t(controls.highBeam ? "toast.highBeam" : "toast.lowBeam"));
    }),
  );
  input.on(
    "wipers",
    inCarOnly(() => {
      controls.wipers = (controls.wipers + 1) % 4;
      const wipers = ["OFF", i18n.t("hud.wipersIntermittent"), "LO", "HI"][controls.wipers];
      toast(i18n.t("toast.wipers", { mode: wipers ?? "OFF" }));
    }),
  );
  input.on(
    "belt",
    inCarOnly(() => {
      controls.belt = !controls.belt;
      toast(i18n.t(controls.belt ? "toast.beltOn" : "toast.beltOff"), controls.belt ? "#7dff9a" : "#ffb347");
    }),
  );
  // ナビのテレビ (game/naviTv.ts): the picture only stopped with the parking brake on, the sound always.
  const tvInfo = (): TvInfo => {
    // The numbers are observed whatever the sky is set to; the sky only in 実況.
    const obs = env.getObservation();
    const ward = wardName === "—" ? "" : wardName;
    return {
      hour: env.displayHour(lastGeo.lat, lastGeo.lon),
      place: [ward, townName].filter(Boolean).join(" "),
      ward,
      lat: lastGeo.lat,
      lon: lastGeo.lon,
      weather: {
        raining: env.isRaining(),
        snow: env.snowMode,
        fixedSky: env.weather !== "real" || obs === null,
        sun1h: obs?.sun1h ?? null,
        night: env.nightFactor > 0.5,
        temp: obs?.temp ?? null,
        humidity: obs?.humidity ?? null,
        precip10m: obs?.precip10m ?? null,
        wind: obs?.wind ?? null,
      },
      violations: law.state.log
        .slice(todayFrom)
        .map((r) => ({ label: r.label, caught: r.status !== "uncaught" })),
    };
  };
  const naviTv = new NaviTv({
    audio,
    voice,
    areas,
    info: tvInfo,
    speakerAt: () => displayOffset(cockpit.root, vehicle.object),
    // The people (a conversation, a call, the patrol car's loudspeaker) come first.
    canSpeak: () =>
      conversation.active === null &&
      !phone.inCall &&
      police?.state !== "pursuing" &&
      police?.state !== "ticketing",
  });
  input.on(
    "tv",
    inCarOnly(() => toast(naviTv.press(), "#4dd2ff")),
  );
  input.on(
    "tvChannel",
    inCarOnly(() => toast(naviTv.channelUp(), "#4dd2ff")),
  );
  input.on("pause", () => {
    if (state !== "playing") return;
    paused = !paused;
    $("#paused").hidden = !paused;
  });
  // The keys flip the same settings the 設定 screen shows, and they are remembered alike.
  input.on("nav", () => {
    savePrefsAndApply({ ...prefsNow, nav: !prefsNow.nav });
    toast(navHidden ? i18n.t("toast.navHidden", { key: keyOf("nav") }) : i18n.t("toast.navShown"));
  });
  input.on("minimap", () => savePrefsAndApply({ ...prefsNow, minimap: !prefsNow.minimap }));
  // A click on the small map turns it between 進行方向が上 and 北が上.
  $("#minimap").addEventListener("click", () => {
    savePrefsAndApply({ ...prefsNow, minimapNorthUp: !prefsNow.minimapNorthUp });
    toast(i18n.t(prefsNow.minimapNorthUp ? "toast.minimapNorthUp" : "toast.minimapHeadingUp"));
  });

  // 設定: everything stops while it is open (as the P pause), and goes on as it was when closed.
  const settingsDialog = $<HTMLDialogElement>("#settings");
  let pausedBeforeSettings = false;
  // 設定 › AI と声: the same two choices as the title's boxes, at any time during play (saved too).
  const playAi = $<HTMLInputElement>("#opt-ai-play");
  const playVoice = $<HTMLInputElement>("#opt-voice-play");
  const talkVoice = $<HTMLInputElement>("#voice-toggle");
  const showAiVoice = () => {
    const isAiOn = brain.status === "ready" || brain.status === "downloading" || brain.status === "loading";
    playAi.checked = isAiOn;
    playVoice.checked = talkVoice.checked;
  };
  playAi.addEventListener("change", () => {
    if (playAi.checked) void brain.enable();
    else brain.pause();
  });
  playVoice.addEventListener("change", () => {
    // Through the conversation panel's box, which switches the synthesizer itself.
    talkVoice.checked = playVoice.checked;
    talkVoice.dispatchEvent(new Event("change"));
    saveVoice(playVoice.checked);
  });
  talkVoice.addEventListener("change", () => saveVoice(talkVoice.checked));
  input.on("settings", () => {
    if (settingsDialog.open) return;
    showAiVoice();
    $<HTMLDialogElement>("#help").close();
    pausedBeforeSettings = paused;
    paused = true;
    document.exitPointerLock();
    settingsDialog.showModal();
  });
  settingsDialog.addEventListener("close", () => {
    paused = pausedBeforeSettings;
  });
  // The title screen's 設定 waits (disabled) until the dialog's controls above are wired.
  $<HTMLButtonElement>("#title-settings").disabled = false;
  input.on("cameraPrev", () => {
    chase.cycle();
    chase.cycle();
    toast(i18n.t("toast.camera", { name: i18n.t(CAMERA_KEY[chase.cycle()]) }));
  });
  input.on("screenshot", () => {
    // The next drawn frame, saved as a PNG.
    pendingScreenshot = true;
  });
  input.on("talk", () => {
    // E: the engine in the car (City Car Driving), talking to someone on foot.
    if (mode === "car" && state === "playing") {
      controls.engineOn = !controls.engineOn;
      toast(i18n.t(controls.engineOn ? "toast.engineOn" : "toast.engineOff"));
      return;
    }
    startTalk();
  });
  /** Talk to the nearest person: on foot (E), or from the stopped car through the window (Enter). */
  const startTalk = () => {
    if (conversation.active || state !== "playing") return;
    const isStopped = mode === "foot" || Math.abs(vehicle.speedKmh()) < 4;
    const p = isStopped ? pedestrians.nearest(focusPos(), mode === "foot" ? 3.5 : 10) : null;
    if (!p) {
      toast(i18n.t(isStopped ? "toast.noPedestrian" : "toast.stopToTalk"));
      return;
    }
    pedestrians.startTalk(p, focusPos());
    conversation.open(p);
  };
  // Enter: into the call's or the conversation's box; in the car with neither open, talking through
  // the window. Why not E there too: in the car E is the engine (City Car Driving's key), and the
  // hint said 「E で話しかける」 while E switched the engine off.
  input.on("enter", () => {
    // The window's first answer, or the story's next panel.
    if (pursuitDirector.primary()) return;
    if (phone.inCall) return phone.focusInput();
    if (conversation.active) return conversation.focusInput();
    if (mode === "car") startTalk();
  });
  input.on("autopilot", () => {
    // A is also the walking key (strafe) on foot: only the driver's seat has an autopilot.
    if (state !== "playing" || mode !== "car") return;
    if (autopilot) stopAutopilot(i18n.t("toast.autopilotOff"));
    else startAutopilot();
  });
  input.on("door", () => {
    if (state !== "playing") return;
    // Out of the car and away on foot would be a way out of the pursuit or the stop.
    if (mode === "car" && enforcing()) return toast(i18n.t("toast.enforcingBusy"), "#ff6b6b");
    if (autopilot) {
      if (autopilot.driver.speed > 0.5) return toast(i18n.t("toast.stopToGetOut"));
      stopAutopilot(i18n.t("toast.autopilotOff"));
    }
    if (mode === "taxi") {
      if (taxi && taxi.speed < 0.5) leaveTaxi();
      else toast(i18n.t("toast.waitTaxiStop"));
      return;
    }
    if (mode === "foot" && taxi?.state === "waiting" && walker.position().distanceTo(taxi.position) < 5) {
      boardTaxi();
      return;
    }
    if (mode === "car") {
      if (Math.abs(vehicle.speedKmh()) > 5) {
        toast(i18n.t("toast.stopToGetOut"));
        return;
      }
      // Right-hand drive: the driver's door is on the car's right (chassis −X when facing +Z).
      const q = vehicle.quaternion();
      const at = vehicle.position().add(new Vector3(-1.6, 0, 0.3).applyQuaternion(q));
      // Up on a deck the door opens onto the deck, not the street under it.
      at.y = groundY(at.x, at.z, vehicle.position().y) ?? at.y - 0.8;
      walker.enter(at, carYaw(q));
      vehicle.setParked(true);
      mode = "foot";
      announceIdlingStop();
      toast(i18n.t("toast.gotOut", { key: doorKey() }), "#4dd2ff");
      return;
    }
    if (walker.position().distanceTo(vehicle.position()) > 4.5) {
      toast(i18n.t("toast.getInHint", { key: doorKey() }));
      return;
    }
    // Nothing physically stops a suspended driver; the law does. Ask twice.
    if (law.state.suspended && performance.now() - unlicensedWarnedAt > SUSPENDED_ASK_MS) {
      unlicensedWarnedAt = performance.now();
      // The key from the layout (the hint said F, the phone's key, from before 乗降 moved to Q).
      toast(i18n.t("toast.suspendedWarn", { days: daysText(suspendedDays), key: doorKey() }), "#ff6b6b");
      return;
    }
    walker.leave();
    vehicle.setParked(false);
    mode = "car";
    if (ticket.visible) {
      ticket.visible = false;
      if (pendingParking) openParkingDialog(pendingParking);
    }
    chase.snap();
    toast(i18n.t("toast.gotIn"));
  });
  // Esc: the conversation, the phone held large or in a call — or else 設定. The phone in its holder
  // stays (F puts it away): it is out all the time, so Esc would never reach 設定.
  input.on("close", () => {
    // Esc skips the story panels (what they tell still applies).
    if (pursuitDirector.skip()) return;
    const isTalking = !$("#chat").hidden;
    if (isTalking) return conversation.close();
    if (phone.open && phone.zoomed) return phone.setZoom(false);
    if (phone.inCall) return phone.close();
    input.trigger("settings");
  });

  // Dev-only hook so automated checks can frame the car from arbitrary angles.
  let debugCamera: ((cam: PerspectiveCamera, car: Vector3) => void) | null = null;
  /** A view table's camera is placed (debug/viewHooks.ts onPlaced): the shadow box follows it. */
  let isDebugCameraPlaced = false;
  let debugDrive: ((dt: number) => DriveInput) | null = null;

  // ---------- main loop ----------
  let state: "loading" | "ready" | "playing" = "loading";
  let score = 0;
  let accumulator = 0;
  let last = performance.now();
  gameMs = last;
  let lastPoiRefresh = 0;
  let lastHud = 0;
  let frozen = true;
  let appliedNight = -1;
  // Each step's collision starts, read once after the frame's steps (physics/collisionStarts.ts).
  const collisionStarts = new CollisionStarts(new RAPIER.EventQueue(true));
  const maxPhysicsSteps = 4;
  const beforeKmh = new Float64Array(maxPhysicsSteps);
  const afterKmh = new Float64Array(maxPhysicsSteps);
  let lastLawCheck = 0;
  let lastDeckCheck = 0;
  /** Up on an expressway deck (over a river it is not adrift). */
  let carOnDeck = false;
  /** The deck level the car is on (0: the streets), for the boards' priority (BoardFacePool). */
  let carDeckLevel = 0;
  /** 20 m cells already logged as a building crossed by a deck (expressway_building_crossed). */
  const crossedCells = new Set<string>();
  const noteBuildingCrossed = (p: Vector3) => {
    const g = frame.toGeodetic(p);
    const cell = `${Math.round(g.lat * 5000)},${Math.round(g.lon * 4000)}`;
    const isLogged = crossedCells.has(cell);
    if (isLogged) return;
    crossedCells.add(cell);
    const hit = roadGraph?.nearestOnSurface(p, 15, (seg) => seg.line.xid !== undefined) ?? null;
    warn("expressway_building_crossed", {
      lat: Number(g.lat.toFixed(6)),
      lon: Number(g.lon.toFixed(6)),
      xid: hit?.seg.line.xid ?? null,
    });
  };
  /** Since when the car has stood still on a deck (game ms; null: moving or off a deck); logged once. */
  let deckStillSince: number | null = null;
  let isStallLogged = false;
  /**
   * A car standing still on a deck for STALL_MS: whether it is held (frozen: a deck's collider not
   * yet built, isReadyNear) or touching something (the chassis' overlaps by kind), for the stops
   * seen at the 207111988:2 merge (knowledge/road-textures.md).
   */
  const noteDeckStall = (p: Vector3, kmh: number, deckReady: boolean, now: number) => {
    const STALL_MS = 3000;
    const isStill = carOnDeck && kmh < 1;
    if (!isStill) {
      deckStillSince = null;
      isStallLogged = false;
      return;
    }
    deckStillSince ??= now;
    const isLong = now - deckStillSince > STALL_MS;
    if (!isLong || isStallLogged) return;
    isStallLogged = true;
    const g = frame.toGeodetic(p);
    const hit = roadGraph?.nearestOnSurface(p, 15, (seg) => seg.line.xid !== undefined) ?? null;
    warn("expressway_car_stalled", {
      lat: Number(g.lat.toFixed(6)),
      lon: Number(g.lon.toFixed(6)),
      xid: hit?.seg.line.xid ?? null,
      frozen,
      deckReady,
      carFrozen: vehicle.isFrozen(),
      incident: emergency.incident !== null,
      pursuit: emergency.pursuit !== null,
      touching: vehicle.touching(),
      stillMs: Math.round(now - deckStillSince),
    });
  };
  /** Since when the car has stood at an end wall (game ms), and the dead end last warned of. */
  let deadEndStillSince: number | null = null;
  let deadEndWarned: string | null = null;
  /**
   * The car on a deck driving into an end wall (the expressway's data stops there, R1-1b): told once
   * DEAD_END_WARN_M before it, and once it has stood DEAD_END_STOP_MS at the wall it goes to the
   * nearest street (placeOnStreet keeps it off a deck facing the wall), as there is no way on and a
   * one-way deck has no way back.
   */
  const noteDeadEnd = (p: Vector3, kmh: number, now: number) => {
    const ahead = carOnDeck ? deadEndBefore(p, headingVector(vehicle.quaternion()), DEAD_END_WARN_M) : null;
    const key = ahead ? `${ahead.end.run}:${ahead.end.end}` : null;
    const isNewWall = key !== null && key !== deadEndWarned;
    if (isNewWall) toast(i18n.t("toast.deadEndAhead"), "#ffb347");
    if (key !== null) deadEndWarned = key;
    const isAtWall = ahead !== null && ahead.aheadM <= DEAD_END_STOP_REACH_M && kmh < 3 && !frozen;
    if (!isAtWall) {
      deadEndStillSince = null;
      return;
    }
    deadEndStillSince ??= now;
    if (now - deadEndStillSince < DEAD_END_STOP_MS) return;
    deadEndStillSince = null;
    deadEndWarned = null;
    const g = frame.toGeodetic(p);
    const isPut = placeOnStreet();
    log("car_left_dead_end", {
      run: ahead.end.run,
      end: ahead.end.end,
      put: isPut,
      lat: Number(g.lat.toFixed(6)),
      lon: Number(g.lon.toFixed(6)),
    });
    if (isPut) toast(i18n.t("toast.deadEndLeft"), "#7dff9a");
  };
  /** The player's car on the expressway (第4章の2, expresswayWatch.ts). */
  const expresswayWatch = new ExpresswayWatch();
  /** When the player's car last crashed (game ms): a stop just after is 危険防止. */
  let lastCrashAt = -Infinity;
  // 合図: when each indicator last blinked, the junctions being gone through, the lane last held.
  const indicatorSeen: IndicatorMemory = { left: -Infinity, right: -Infinity };
  const junctionsDriven = new JunctionTurns();
  let laneHeld: { seg: Segment; lane: number } | null = null;
  let hornFor = 0;
  /** When the horn last sounded (game ms): 警笛鳴らせ asks for it (src/rules/street/horn.ts). */
  let lastHornAt = -Infinity;
  let pendingScreenshot = false;
  /** The orbis flash: a red-white burst over the screen. */
  const flashScreen = () => {
    const el = document.createElement("div");
    el.className = "orbis-flash";
    document.body.append(el);
    setTimeout(() => el.remove(), 400);
  };
  let lawPrevPos: Vector3 | null = null;
  // A move this far in a frame is a jump (a warp, a respawn, a re-placing, the origin moved), not
  // driving: the checks that span frames start again.
  const LAW_JUMP_M = 30;
  /** People at a crossing within this far (m) of the car are the rules' and the self-driving cars' (第38条). */
  const RULE_WALKERS_M = 80;
  // The street rules (src/rules/engine.ts): each keeps its own memory between law-check steps.
  const rules = new RuleEngine(streetRules(control));
  let lastClockSync = 0;
  let currentLimit: number | null = null;
  let currentLimitKind: "sign" | "zone" | "statutory" | null = null;
  let currentOneway = false;
  let stoppedSince: number | null = null;
  // 確認標章: the yellow notice police stick on an illegally parked car.
  const ticket = new Mesh(
    new PlaneGeometry(STICKER.width, STICKER.height),
    new MeshBasicMaterial({ color: STICKER_COLOR, side: DoubleSide }),
  );
  ticket.position.set(STICKER.x, STICKER.y, STICKER.z);
  ticket.rotation.x = STICKER.tilt;
  ticket.visible = false;
  vehicle.object.add(ticket);
  let idlingAnnounced = false;
  const announceIdlingStop = () => {
    if (idlingAnnounced) return;
    idlingAnnounced = true;
    toast(i18n.t("toast.idlingStop"), "#7dff9a");
  };
  const contactCooldown = new Map<number, number>();
  /** A person hit is one accident, however many steps the blow takes to part them. */
  const pedestrianCooldown = new WeakMap<Pedestrian, number>();
  /**
   * When each person's next pedestrian_bump may be logged. Why not pedestrianCooldown: that one
   * holds off the next accident, and a bump must not delay the booking of a real hit after it.
   */
  const bumpLogCooldown = new WeakMap<Pedestrian, number>();
  const loadStart = performance.now();
  let lastBrainStatus = brain.status;
  const startButton = $<HTMLButtonElement>("#start");
  camera.position.set(-60, 90, 140);
  camera.lookAt(0, 30, 0);

  // Start-screen options: Gemma downloads in the background while playing (templates until ready).
  const optAi = $<HTMLInputElement>("#opt-ai");
  const optVoice = $<HTMLInputElement>("#opt-voice");
  const optAiNote = $("#opt-ai-note");
  // Both boxes remembered as they are left (titlePrefs.ts / NpcBrain's consent).
  optVoice.checked = savedVoice();
  optVoice.addEventListener("change", () => saveVoice(optVoice.checked));
  optAi.addEventListener("change", () => NpcBrain.setConsent(optAi.checked));
  void (async () => {
    const [support, cached] = await Promise.all([NpcBrain.support(), NpcBrain.isCached()]);
    if (!support.ok) {
      optAi.disabled = true;
      optAi.checked = false;
      const reason = support.reason;
      i18n.bindText(optAiNote, () => i18n.t("title.aiUnsupported", { reason: reason ? i18n.t(reason) : "" }));
      return;
    }
    optAi.checked = NpcBrain.hasConsent();
    if (cached) i18n.bindText(optAiNote, () => i18n.t("title.aiCached"));
  })();

  // A start at an expressway entrance (START_ENTRANCES) begins with a 移動 to its spot: read the
  // spots now, while the title is up.
  if (spawn.entrance) loadExpresswaySpots();
  startButton.addEventListener("click", () => {
    if (state !== "ready") return;
    audio.start();
    if (QUALITY.isMobile) {
      // Android: play full-screen in landscape (both need the user gesture of this click).
      void document.documentElement
        .requestFullscreen?.({ navigationUI: "hide" })
        .then(() =>
          (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.(
            "landscape",
          ),
        )
        .catch(() => undefined);
    }
    if (optAi.checked && !optAi.disabled) void brain.enable();
    if (optVoice.checked) {
      $<HTMLInputElement>("#voice-toggle").checked = true;
      void voice.enable();
    }
    $("#loading").hidden = true;
    $("#hud").hidden = false;
    buildings.buildCollidersNear(new Vector3());
    vehicle.teleport(findOpenGround(0, 0), spawn.yaw);
    vehicle.setFrozen(false);
    frozen = false;
    chase.snap();
    // An entrance's spot, once its spots are read: the car goes on the street before its ramp, as
    // from the 移動 list (finishWarp). Else (not read yet, or no such spot) the nearest street as
    // any start: the ramp's foot is there.
    const entranceSpot = spawn.entrance
      ? expresswayPlaces().find((place) => place.name === spawn.entrance && place.approach)
      : undefined;
    needsStreetSpawn = entranceSpot === undefined;
    streetSpawnSince = performance.now();
    needsTrip = true;
    // Before play: warpTo raises its own loading screen only in play, and the start's below covers it.
    if (entranceSpot) warpTo(entranceSpot);
    state = "playing";
    // Each drive starts at a random time of day and weather (the buttons still change them).
    const roll = Math.random();
    // A reproduction URL (drive_started.reproUrl) names the time and the weather it started with.
    const asked = new URLSearchParams(location.search);
    const askedTime = TIME_MODES.find((m) => m === asked.get("time"));
    const askedWeather = WEATHER_MODES.find((m) => m === asked.get("weather"));
    const time: TimeMode =
      askedTime ?? (roll < 0.2 ? "morning" : roll < 0.6 ? "day" : roll < 0.8 ? "evening" : "night");
    setTime(time);
    // おまかせ: it starts fair or wet and turns now and then.
    setWeather(askedWeather ?? "auto");
    // The streets are read only from the first frame of play: the screen covers them until the car
    // stands on its street (src/game/arrival.ts). Up from the same paint as the title goes (none comes
    // within this handler), and timed with drive_started.
    beginArrival("start", spawn.label());
    log("drive_started", {
      time,
      weather: env.weather,
      raining: env.isRaining(),
      startLat: spawn.lat,
      startLon: spawn.lon,
      assist: controls.assist,
      graphicsPreset: GRAPHICS.settings.preset,
      reproUrl: reproUrl({
        start: `${spawn.lat},${spawn.lon}`,
        time,
        weather: env.skyMode,
      }),
    });
    const sky = i18n.t(WEATHER_KEY[env.skyMode]);
    toast(i18n.t("toast.dayStart", { time: i18n.t(TIME_KEY[time]), weather: sky }), "#4dd2ff");
    // The phone starts in its holder, on screens wide enough to keep the road in view beside it.
    const isWideScreen = window.innerWidth >= 900;
    if (isWideScreen) {
      phone.show(false);
      // Y is the app the phone has open: the feed is what people around the player are posting.
      showSocial(true);
    }
    log("game_started", {});
    // The page the watch sent back to the light town says so once, on its first drive. Why at the
    // drive and not on the title: the toasts sit in the HUD, which the title covers.
    const isDemotionUntold = PHONE_TOWN_OPEN?.justDemoted === true && !isDemotionTold;
    if (isDemotionUntold) {
      isDemotionTold = true;
      setTimeout(() => toast(i18n.t("toast.phoneTownReduced"), "#ffb347"), 3500);
    }
    // Once per browser, after the opening toasts: hang it small (knowledge/mirror-charms.md).
    if (prefsNow.charm !== "none" && firstCharmTip())
      setTimeout(() => toast(i18n.t(CHARM_TIP), "#ffe14d"), 7000);
    toast(i18n.t("toast.welcome", { key: keyOf("mission") }), "#4dd2ff");
  });

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    step(now);
  };
  let compiling: Promise<void> | null = null;
  /**
   * Build the pipelines before play. WebGPU compiles a material's shaders and pipeline when it is
   * first drawn, a stall of tens of milliseconds each time; compileAsync builds them off the frame
   * for what a camera would see. So: the town around the start from street level in four
   * directions, the vehicles and a person that appear later (put in view only while compileAsync
   * collects them), the driver's seat with its glass, and the street passes.
   */
  const precompile = async (): Promise<void> => {
    const started = performance.now();
    farLights.setPrewarm(true);
    const ground = groundY(0, 0) ?? 0;
    const eye = new PerspectiveCamera(100, camera.aspect, camera.near, camera.far);
    eye.position.set(0, ground + 1.6, 0);
    const gallery = new Group();
    const kinds: VehicleKind[] = [
      "bus",
      "truck10t",
      "truck8t",
      "motorbike",
      "patrol",
      "unmarked",
      "shirobai",
    ];
    const vehicles = kinds.map((k) => createVehicle(k, 0)).filter((v): v is VehicleInstance => v !== null);
    for (const v of vehicles) gallery.add(v.object);
    gallery.add(createLowCar({ color: 0xd0d4d8 }));
    const person = createHuman({
      shirt: 0x3a5f8a,
      pants: 0x2b2b2b,
      skin: 0xe0b896,
      hair: 0x1a1410,
      umbrella: 0x223344,
    });
    gallery.add(person.root);
    gallery.traverse((o) => (o.frustumCulled = false));
    gallery.position.set(0, ground, 0);
    gallery.visible = false;
    scene.add(gallery);
    const pending: Array<Promise<unknown>> = [];
    composer.begin();
    for (let k = 0; k < 4; k++) {
      eye.rotation.set(0, (k * Math.PI) / 2, 0);
      eye.updateMatrixWorld();
      gallery.visible = k === 0;
      renderer.setRenderTarget(composer.target);
      pending.push(renderer.compileAsync(scene, eye));
    }
    // The near façade for the tiles' vertex layouts, kept built while no tile of a layout is cached
    // (world/facadeShaderLayouts.ts), built again for the scene as it is now, after the tile
    // preparations already queued.
    pending.push(buildings.precompile());
    // compileAsync has collected what to build: the gallery leaves at once (the loading view
    // orbits over the start, and would show it).
    scene.remove(gallery);
    renderer.setRenderTarget(null);
    pending.push(
      cockpit.precompile(renderer, composer, scene, camera.aspect),
      composer.precompile(),
      autoExposure.precompile(),
    );
    // What the first violation would build in its frame: the bystanders' phones, the shots' probe.
    if (!isPrewarmOff) pending.push(...prewarmWitnesses());
    try {
      await Promise.all(pending);
    } finally {
      disposeHuman(person);
      farLights.setPrewarm(false);
      for (const v of vehicles) for (const m of [...v.lamps.values(), ...v.beacons.flat()]) m.dispose();
    }
    log("pipelines_compiled", { durationMs: Math.round(performance.now() - started) });
  };
  // 画質 › シェーダーの事前作成, as it was when the page loaded: precompile runs once, on the loading
  // screen. Why not follow a change made in play: switching to "on" then would build everything
  // at once and stop the game there; the panel offers a reload instead (onReload).
  const isShaderPrebuild = GRAPHICS.settings.shaderPrebuild === "on";
  /**
   * What the loading screen waits for once the town is here: precompile, or nothing when 事前作成
   * is off. Never rejects, so the caller always goes on to 始められる.
   * Why not skip only the witnesses (as the dev `?noprewarm` does): what the loading screen waits
   * for is precompile as a whole, and that wait is the choice offered.
   */
  const prepareForPlay = async (): Promise<void> => {
    if (!isShaderPrebuild) {
      log("pipelines_skipped", { setting: "off" });
      return;
    }
    await kerbside.prewarm();
    setLoading(() => i18n.t("loading.shaders"), 0.95);
    // The roofs' things, as the poles below: built here even with no roof read yet.
    await rooftops.ready();
    rooftops.setPrewarm(true);
    // The poles' parts and wires: built here even with no pole in reach of the start.
    await utilityPoles.ready();
    utilityPoles.setPrewarm(true);
    await signboards.ready();
    signboards.setPrewarm(true);
    await streetTrees.ready();
    streetTrees.setPrewarm(!isTreesOff);
    await railViaducts.trains.ready();
    railViaducts.trains.setPrewarm(true);
    await precompile().catch((error: unknown) => warn("precompile_failed", { error: String(error) }));
    railViaducts.trains.setPrewarm(false);
    rooftops.setPrewarm(false);
    utilityPoles.setPrewarm(false);
    signboards.setPrewarm(false);
    streetTrees.setPrewarm(false);
  };
  /** The world from the main camera (no cockpit), with the street passes, to the canvas. */
  const drawPlain = () => {
    blur.stop();
    placeLights();
    composer.begin();
    composer.drawWorld(scene, camera, true);
    composer.street(true);
    composer.present();
  };

  const step = (stamp: number) => {
    // rAF and advance() both drive frames: a frame stamped behind the last one takes no time and
    // keeps the last one's time (frameClock.ts), so everything after this sees a clock that never
    // runs back (control.update, the law's timers, the cooldowns).
    const clock = clockStep(stamp, last);
    const dt = clock.dt;
    last = clock.last;
    gameMs = gameStep(gameMs, dt);
    // `now` is the game's clock: the world's intervals (the law, the police, the phone, the signals,
    // the replay) go by what the car has covered. `wall` is the wall clock, for what is outside the
    // world: loading waits and the streaming's and the HUD's throttles (knowledge/game-clock.md).
    // Why not the wall clock for both (as before): a frame over MAX_FRAME_S moves the world only
    // MAX_FRAME_S, and on a slow page the 合図's 6 s ran out over a sixth of the road.
    const now = gameMs;
    const wall = clock.last;

    if (state !== "playing") {
      terrain.update(spawn.lat, spawn.lon);
      buildings.update(new Vector3(), wall);
      env.update(dt, new Vector3(), camera.position, spawn.lat, spawn.lon);
      camera.position.applyAxisAngle(new Vector3(0, 1, 0), dt * 0.05);
      camera.lookAt(0, 30, 0);
      const groundReady = terrain.hasColliderAt(spawn.lat, spawn.lon);
      // After the ground's own first loads: the tiles' decoding takes the main thread a moment.
      if (groundReady) prefetchStartRoads();
      // 1 only once no tile within 300 m of the start has been queued, downloading or parsing for a
      // moment (Buildings, src/world/nearbyLoad.ts): the library's own value read 1 while bodies were
      // still downloading, and play began before the town. Why not all of the town (up to 4 km): the
      // rest streams in while the first seconds are driven, and the screen took twice as long.
      const tilesProgress = buildings.nearbyLoadProgress();
      const waited = wall - loadStart;
      const isLoading = state === "loading" && compiling === null;
      if (isLoading)
        setLoading(
          () =>
            groundReady
              ? i18n.t("loading.plateau", { percent: Math.round(tilesProgress * 100) })
              : i18n.t("loading.terrain"),
          0.25 + 0.7 * (groundReady ? 0.3 + 0.7 * tilesProgress : 0),
        );
      const isReady = groundReady && (tilesProgress >= 0.999 || waited > 20000) && waited > 1500;
      if (isReady && isLoading) {
        // The town is here: build its pipelines (and those of what comes later) before play, unless
        // 画質 › シェーダーの事前作成 is off.
        compiling = prepareForPlay().finally(() => {
          state = "ready";
          startButton.disabled = false;
          setLoading(() => i18n.t("loading.ready"), 1);
        });
      }
      drawPlain();
      return;
    }
    stepArrival(wall);
    // With no screen up, a car held for its street still gets the screen's longer slices: on a 4x
    // slower CPU the place's install took 70.9 s at play's 4 ms, of which 2.6 s was work and the rest
    // 505 frames handed back. The car is held there, so the frames it lets go are not driven in.
    const isScreenUp = arriving !== null && arriving.lifted === null;
    if (!isScreenUp)
      FrameWork.coveredBudgetMs = needsStreetSpawn || warping !== null ? COVERED_SLICE_MS : null;

    // What the sign faces send back of the player's lamps, and the driver's eye the game camera
    // sees them from (world/signFaces.ts). Before the replay's branch, which returns early.
    updateSignLamps(vehicle.headlights, {
      highBeam: controls.highBeam,
      darkness: env.nightFactor,
      wetness: env.wetness,
      camera,
      inCar: mode === "car",
      driverEye: cockpit.driverEye(signEye),
    });

    if (replay) {
      playReplay(dt);
      // The sky of the replay's moment; a saved violation may be elsewhere in Tokyo, so the
      // ground, buildings, streets and signs stream in around it.
      const focus = focusPos();
      const geo = frame.toGeodetic(focus);
      if (replay?.isClip) {
        terrain.update(geo.lat, geo.lon);
        buildings.update(focus, wall);
        if (haversineMeters(geo.lat, geo.lon, roadCenter.lat, roadCenter.lon) > 300)
          refreshRoads(geo.lat, geo.lon);
        pumpSignFaces();
        pumpBoardFaces();
        signs.update(focus, wall);
        guideSigns.update(focus, wall, camera.position);
      }
      env.update(dt, focus, camera.position, geo.lat, geo.lon);
      water.update(dt, env);
      water.renderReflection(renderer, scene, camera, wall);
      kerbside.renderMirrors(renderer, camera, wall);
      drawPlain();
      return;
    }
    if (paused) {
      // Through the cockpit as in play: a plain render would leave the interior (its own layer) out.
      blur.stop();
      placeLights();
      cockpit.render(composer, renderer, scene, camera, false);
      composer.present();
      return;
    }
    const isOnFoot = mode === "foot";
    const isInCar = mode === "car";
    // The player's mass in the driver's seat while at the wheel (no change: no work).
    vehicle.setOccupants(isInCar ? AT_THE_WHEEL : NOBODY);
    const isInTaxi = mode === "taxi" && taxi !== null;
    // Once the streets are known, move the waiting car onto one — but never once the player has
    // started driving: stopped at a light later, the car would jump forward.
    // The kerb comes from PLATEAU paving, so wait for that of the streets' load being read (none in
    // wards without it; give up 10 s after it was asked for, or after landing). Why not any paving
    // there is: after a 移動 it was the last place's, and the car was put by kerbs that were not there.
    // Why not from the landing alone: a warp landing on its town's 12 s then held the car to 22 s, past
    // the loading screen's 20 s (3 of 5 warps with the paving tiles at 20 s each, 2026-12-07).
    const hasKerbs = isPavingIn() || wall - streetSpawnSince > KERB_WAIT_MS;
    // Until it is on its street the car is held (see vehicle.update below): driving off first used
    // to cancel the move and leave it where the place itself was.
    if (needsStreetSpawn && !warping && isOwnGraph() && hasKerbs && isInCar)
      needsStreetSpawn = !placeOnStreet();
    // With no street found it looks on while the place's streets are still coming (a slow load left
    // the car on the station's plaza at the old 15 s), and lets the car go where it stands only once
    // they are in, or at the cap (src/game/streetSpawn.ts).
    const streetSearchOver = needsStreetSpawn
      ? streetSearchEnd(wall - streetSpawnSince, areStreetsIn(isPavingIn()))
      : null;
    if (streetSearchOver) {
      needsStreetSpawn = false;
      const g = frame.toGeodetic(vehicle.position());
      warn("street_spawn_gave_up", {
        reason: streetSearchOver,
        waitedMs: Math.round(wall - streetSpawnSince),
        graph: roadGraph !== null,
        lat: Number(g.lat.toFixed(6)),
        lon: Number(g.lon.toFixed(6)),
      });
    }
    // The opening drive once the loading screen is gone: its toast and clock are the player's.
    if (needsTrip && !needsStreetSpawn && !missions.current && arriving === null) {
      needsTrip = false;
      const g = frame.toGeodetic(vehicle.position());
      if (!home) {
        home = positionLink.homeToKeep({ lat: g.lat, lon: g.lon }, null);
        saveHome(home);
      }
      const trip = missions.startTrip(g.lat, g.lon, now);
      if (trip) {
        const km = (trip.startDistance / 1000).toFixed(1);
        toast(i18n.t("toast.firstTrip", { name: trip.target.name, km }), "#ffe14d");
        if (controls.assist === "real")
          toast(i18n.t("toast.beltBeforeStart", { key: keyOf("belt") }), "#4dd2ff");
        log("trip_started", { target: trip.target.name, distanceM: Math.round(trip.startDistance) });
      }
    }
    const manual = isInCar ? input.read(dt) : { throttle: 0, brake: 0, steer: 0, handbrake: false };
    playerThrottle = manual.throttle;
    // Any steering, accelerator or brake input takes the car back, as with a real driver-assist system.
    const isOverride =
      Math.abs(manual.throttle) > 0.2 || manual.brake > 0.2 || Math.abs(manual.steer) > OVERRIDE_STEER;
    if (autopilot && isOverride) stopAutopilot(i18n.t("toast.autopilotOverride"));
    // With the engine off the accelerator does nothing (E starts it again).
    // A dev hook may drive (debug.expressway.cruise): steady speed over the decks for the checks.
    const pedals = debugDrive ? debugDrive(dt) : autopilot ? autopilot.input : manual;
    if (isInCar) controls.autoOperate(autoContext(manual.throttle), dt);
    const isHeld = controls.autoHold && !autopilot && !debugDrive && manual.brake <= 0.1;
    const powered =
      controls.engineOn || autopilot || debugDrive ? pedals : { ...pedals, throttle: 0, brakeOnly: true };
    // Put on a deck standing (deckHold.ts): held still, as a kinematic body (the parked car's),
    // until the accelerator lets it go. Why: on a grade (the 11号台場線's approach) it rolled back
    // and was booked for 後退 5 s after landing (2026-11-28 QA). Why not the handbrake: it was on in
    // every frame and the car still rolled back, to 4 km/h in 6 s.
    deckHold = stepDeckHold(deckHold, {
      throttle: pedals.throttle,
      engineOn: controls.engineOn,
      isInCar,
      isAutoDriven: autopilot !== null || debugDrive !== null,
    });
    const isHeldOnDeck = deckHold !== null;
    const isDeckHoldChanged = isHeldOnDeck !== isDeckHoldParked;
    // Out of the car the walker's code owns the parking (leaving parks it): only forget the hold.
    if (isDeckHoldChanged && isInCar) vehicle.setParked(isHeldOnDeck);
    if (isDeckHoldChanged) isDeckHoldParked = isHeldOnDeck;
    // At the roadside stop and through the story the car stays where it stopped.
    const drive = pursuitDirector.holdCar
      ? { ...powered, throttle: 0, brake: 0, handbrake: true }
      : isHeld
        ? { ...powered, handbrake: true }
        : powered;
    if (isInCar) controls.update(vehicle.yaw(), manual.steer);
    // Look aside / behind while held (左右 Ctrl, Z), as in City Car Driving.
    const lookKeys = LOOK_KEYS[input.layout];
    chase.look =
      lookKeys.left && input.held(lookKeys.left)
        ? Math.PI / 2
        : lookKeys.right && input.held(lookKeys.right)
          ? -Math.PI / 2
          : input.held(lookKeys.back) || input.padLookBack()
            ? Math.PI
            : input.look(dt, vehicle.speedKmh() > 5);
    input.onFoot = isOnFoot;
    const walk = input.readWalk();
    accumulator += dt;
    applyRoadSurface(vehicle);
    noteVelocitiesBeforeSteps();
    let steps = 0;
    while (accumulator >= world.timestep && steps < maxPhysicsSteps) {
      // A frame can span several contacts. Its first and last velocities belong to
      // different impacts, especially when the car stops or is pushed into a post.
      const v0 = vehicle.body.linvel();
      beforeKmh[steps] = Math.hypot(v0.x, v0.z) * 3.6;
      // Held while it is being put on its street after a start or a 移動, while it stands where a 移動
      // put it on a deck, and under the loading screen.
      const isHeldForStreet = needsStreetSpawn || isDeckHoldParked || arriving !== null;
      const isCarSimulated = !frozen && isInCar;
      // Under the loading screen the held car still rides its springs: without them its body fell onto
      // the street and slept there, 0.38 m up instead of 0.78 m, and the first throttle threw it up
      // 0.41–0.48 m (review r3). Why not wake it as the screen lifts: the rise would only move to the
      // first frame the player sees. Not on a deck hold: that car is the parked car's kinematic body.
      const isHeldOnSprings = isCarSimulated && arriving !== null && !isDeckHoldParked;
      if (isCarSimulated && !isHeldForStreet) vehicle.update(world.timestep, drive);
      else if (isHeldOnSprings) vehicle.update(world.timestep, HELD_UNDER_SCREEN);
      taxi?.step(world.timestep);
      for (const unit of patrols) unit.step(world.timestep);
      if (isOnFoot && !frozen) walker.update(world.timestep, walk, env.isRaining());
      const beganContact = collisionStarts.step(world);
      massContacts.afterStep(world.timestep);
      if (beganContact) afterKmh[steps] = Math.abs(vehicle.speedKmh());
      accumulator -= world.timestep;
      steps++;
    }
    // Buildings that came over the sidewalk plan's 歩道 can be hit now that the world has stepped.
    if (steps > 0 && wallsWaiting.length > 0) checkWalls();
    if (steps > 0 && poleWallsWaiting.length > 0) checkPoleWalls();
    vehicle.syncVisuals();
    // The charms feel the chassis' motion over the steps just taken (none: they stay as they are).
    mirrorCharms.update(vehicle.body, steps * world.timestep, cockpit.active);
    const r1 = (v: number) => Math.round(v * 10) / 10;
    /** traffic_contact for the traffic car of this collider (nothing: not one), Δv from `record` only. */
    const noteTrafficContact = (other: number, own: number, record: Impact | null, isAccident: boolean) => {
      const trafficCar = traffic.contactInfo(other);
      if (!trafficCar) return;
      const fwd = headingVector(vehicle.quaternion());
      const to = vehicle.position().clone();
      const otherPos = traffic.positionOf(other) ?? to;
      to.subVectors(otherPos, to).setY(0);
      const bearing = (Math.atan2(fwd.z * to.x - fwd.x * to.z, fwd.x * to.x + fwd.z * to.z) * 180) / Math.PI;
      // Δv only from the record: `impact` without one is made from the speed after the steps.
      log("traffic_contact", {
        ...trafficCar,
        ownKmh: r1(own),
        ownDeltaVKmh: record ? r1(record.dvCar * 3.6) : null,
        otherDeltaVKmh: record ? r1(record.dvOther * 3.6) : null,
        bearingDeg: Math.round(bearing),
        isAccident,
      });
    };
    const blows = massContacts.takeBlows();
    // Roadway riders hurt by the player's car (PR B2, bicycles.ts hurtByBlows): from the same blows as
    // the people, judged as a person is, then off the road with their person hurt and the bike lying,
    // and the rescue, the reports and ひき逃げ of anyone hurt (emergency). traffic_contact is written
    // before the release (the last read of the car), and its contact event below is cooled down so
    // the blow is booked once. A blow that hurts nobody is left to the contact event, a vehicle blow
    // as in PR B1 (a scrape is not let off).
    const ridersHurt =
      bicycles?.hurtByBlows(blows, vehicle.chassis, pedestrians, (handle, impact) => {
        contactCooldown.set(handle, now + CONTACT_COOLDOWN_MS);
        noteTrafficContact(handle, impact.carSpeed * 3.6, impact, true);
      }) ?? [];
    for (const hit of ridersHurt) {
      input.pad.contact("impact", hit.impact.dvCar + 1);
      emergency.start(hit.casualty, now);
      onAccident("pedestrian", hit.judged.carKmh, hit.casualty.profile.name, hit.impact, {
        otherKind: "bicycle",
        otherRef: logRefOf(hit.object),
        onBicycle: true,
      });
    }
    // People hit by the player's car, from the blows the mass contacts resolved (not from the
    // contact events below: a person bowled over drops their collider, and the event then named
    // nobody, so no accident was booked at speed).
    for (const blow of blows) {
      const isPlayersCar = blow.car === vehicle.chassis;
      const ped = blow.body.owner as Pedestrian | null;
      const isPerson = blow.body.kind === "person" && ped !== null;
      if (!isPlayersCar || !isPerson) continue;
      const isCoolingDown = (pedestrianCooldown.get(ped) ?? 0) > now;
      if (isCoolingDown) continue;
      // Someone walking into a car that stands is their own bump (pedestrianBlow.ts: the car's own
      // speed going into the blow decides; the closing speed only says, by the person's Δv, how
      // hard they were hit).
      const judged = judgePedestrianBlow(blow.impact);
      if (!judged.isAccident) {
        const isBumpLogged = (bumpLogCooldown.get(ped) ?? 0) > now;
        if (isBumpLogged) continue;
        bumpLogCooldown.set(ped, now + 3000);
        log("pedestrian_bump", {
          carKmh: Math.round(judged.carKmh * 10) / 10,
          otherDeltaVKmh: Math.round(judged.victimKmh * 10) / 10,
        });
        continue;
      }
      pedestrianCooldown.set(ped, now + 3000);
      input.pad.contact("impact", blow.impact.dvCar + 1);
      // On the saddle of a pavement bicycle (pavement_cyclist_injured's wasRiding: read before knockDown
      // lays it down). Someone pushing theirs is a pedestrian (第2条第3項第2号) and has none.
      const isRiding = ped.bike?.mode === "ride";
      pedestrians.knockDown(ped);
      emergency.start(ped, now);
      onAccident("pedestrian", judged.carKmh, ped.profile.name, blow.impact, {
        otherKind: "pedestrian",
        ...(isRiding && { onBicycle: true as const }),
      });
    }
    collisionStarts.drain((h1, h2, contactStep) => {
      const other = h1 === vehicle.chassis.handle ? h2 : h2 === vehicle.chassis.handle ? h1 : null;
      if (other === null) return;
      const isCoolingDown = (contactCooldown.get(other) ?? 0) > now;
      if (isCoolingDown) return;
      contactCooldown.set(other, now + CONTACT_COOLDOWN_MS);
      const kmh = afterKmh[contactStep];
      // A police unit: was it hit on purpose? (pursuitLaw.ts decides, conservatively.)
      const unit = patrols.find((u) => u.car.chassis.handle === other);
      // ゴッドモード: bumping a patrol car is not an offence the police take up.
      if (unit && !godMode.on) {
        const fwd = headingVector(vehicle.quaternion());
        const to = unit.position.clone().sub(vehicle.position()).setY(0).normalize();
        const unitFwd = new Vector3(Math.sin(unit.car.yaw()), 0, Math.cos(unit.car.yaw()));
        pursuitDirector.onUnitHit(unit, {
          playerKmh: kmh,
          unitKmh: unit.car.forwardSpeed() * 3.6 * unitFwd.dot(fwd),
          angleDeg: (Math.acos(Math.min(1, Math.max(-1, to.dot(fwd)))) * 180) / Math.PI,
          throttle: drive.throttle,
        });
      }
      // The blow by both masses (massContacts.ts), the only Δv the logs take: none for a wall or a
      // post, nor for a touch closing under 0.3 m/s (massContacts keeps no record of it).
      const record = massContacts.recentImpact(other);
      // People are judged from the blows above.
      const ped = pedestrians.byCollider(other);
      if (ped) return;
      const what = hitKind(other);
      // The pad feels it: a kerb's bump by speed, anything else by the car's own Δv (without a
      // record, impactAgainstMass's stand-in; a wall or a post has none, so the car's own speed).
      const padImpact = record ?? impactAgainstMass(other, kmh);
      input.pad.contact(
        what === "ground" ? "bump" : "impact",
        what === "ground" ? kmh / 3.6 : (padImpact?.dvCar ?? kmh / 3.6),
      );
      // Kerbs and the ground are bumps, not accidents; nor is a blow the car took standing
      // (vehicleBlow.ts: its own speed going in, from the mass contact's record or before this step).
      const own = ownKmhIntoBlow(record, beforeKmh[contactStep]);
      const { isAccident, isStandingBump, blowKmh } = judgeVehicleBlow(what, kmh, own);
      if (isStandingBump)
        log("vehicle_bump", {
          ownKmh: r1(own),
          speedAfterKmh: r1(kmh),
          ownDeltaVKmh: record ? r1(record.dvCar * 3.6) : undefined,
          otherDeltaVKmh: record ? r1(record.dvOther * 3.6) : undefined,
          otherMassKg: record ? Math.round(record.otherKg) : undefined,
        });
      noteTrafficContact(other, own, record, isAccident);
      // judgeVehicleBlow never calls the ground an accident; the check keeps the type narrow.
      // Why not padImpact here too: written as deltaVFrom "mass", its stand-in read as a real blow
      // (a bicycle only touched at 13 km/h got 16.4 km/h); without a record, the velocities.
      // Reported at the speed the blow was judged by: against a post the car is at 0 km/h after it.
      if (isAccident && what !== "ground")
        onAccident(what, blowKmh, "", record, accidentOther(other, what, record));
    });

    // The camera's view for open-world spawning (traffic and people appear and leave out of it).
    viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    viewFrustum.setFromProjectionMatrix(viewMatrix);
    const carPos = vehicle.position();
    const carRot = vehicle.quaternion();
    // Today's distance at the wheel (re-anchoring and respawns jump; ignore those).
    if (isInCar && odometerAt) {
      const step = Math.hypot(carPos.x - odometerAt.x, carPos.z - odometerAt.z);
      if (step < JUMP_METRES) todayMetres += step;
    }
    odometerAt = isInCar ? carPos.clone() : null;
    const focus = focusPos();
    const geo = frame.toGeodetic(focus);
    const speed = isOnFoot ? walker.speed * 3.6 : isInTaxi && taxi ? taxi.speed * 3.6 : vehicle.speedKmh();

    // Never simulate the car over ground whose collider has not been built yet (nor next to an
    // expressway deck whose collider is still to come: a car on it would fall through).
    const isDeckReady = expressway?.isReadyNear(geo.lat, geo.lon) ?? true;
    const isTerrainReady = terrain.hasColliderAt(geo.lat, geo.lon);
    const hasGround = isTerrainReady && isDeckReady && !warping;
    if (hasGround === frozen) {
      frozen = !hasGround;
      vehicle.setFrozen(frozen);
      // Why the car is held or let go, with ?expressway (a car stopping on a deck: held by the
      // missing collider, or touching something; expressway_car_stalled says which).
      if (expressway)
        log("vehicle_hold_changed", {
          frozen,
          terrainReady: isTerrainReady,
          deckReady: isDeckReady,
          warping: warping !== null,
          lat: Number(geo.lat.toFixed(6)),
          lon: Number(geo.lon.toFixed(6)),
        });
    }
    // Up on an expressway deck (asked of the graph ten times a second). The PLATEAU buildings
    // standing into a deck are cut below it (Buildings.cutAboveDecks), so the car meets none there;
    // one it still overlaps is logged (a cut that missed, once per 20 m).
    if (expressway && roadGraph && isInCar && wall - lastDeckCheck > 100) {
      lastDeckCheck = wall;
      // 15 m: the width gate (half the carriageway + 1 m) decides; a 4-lane deck is over 7 m wide.
      const deckHit = roadGraph.nearestOnSurface(carPos, 15, (seg) => seg.line.xid !== undefined);
      carOnDeck = deckHit !== null;
      // The level of the deck under the car, as the deck signs carry theirs (deckLevel.ts).
      carDeckLevel =
        deckHit?.seg.line.xid !== undefined ? expressway.levelAt(deckHit.seg.line.xid, geo.lat, geo.lon) : 0;
      const isThroughBuilding = carOnDeck && vehicle.overlapsBuilding();
      if (isThroughBuilding) noteBuildingCrossed(carPos);
      // A 移動's car held where it was put stands as meant, not stalled (deckHold.ts isStallMuted).
      if (!isStallMuted(deckHold)) noteDeckStall(carPos, speed, isDeckReady, now);
      noteDeadEnd(carPos, speed, now);
    }
    const gy = groundY(carPos.x, carPos.z);
    // Fallen through the ground: put back. Not on a deck: in a tunnel or cut (P9) the road is more
    // than 6 m under the ground over it, and the car was put back at every frame at the portal.
    const isUnderground = gy !== null && carPos.y < gy - 6 && !carOnDeck;
    if (isUnderground) respawnHere("underground");
    // In the water, off the streets and bridges (a channel too narrow to lose its ground collider
    // holds the car up over the drawn water): back on the bank after a moment.
    const isAdrift =
      isInCar &&
      !frozen &&
      !carOnDeck &&
      water.isAdrift(carPos) &&
      !roadGraph?.carriagewaysAt(carPos, 1).length;
    adriftSince = isAdrift ? (adriftSince ?? now) : null;
    if (adriftSince !== null && now - adriftSince > 1500) {
      adriftSince = null;
      respawnHere("adrift");
      toast(i18n.t("toast.fellInRiver"), "#4dd2ff");
    }
    // Under the walker: in a tunnel or cut (P9) or on a deck, its floor, not the ground over it.
    const footGround = isOnFoot ? groundY(focus.x, focus.z, focus.y) : null;
    // Fallen in the water (the riverbed is not ground): back up on the nearest bank.
    const isFallen = footGround !== null && focus.y < footGround - 4;
    if (isFallen)
      walker.enter(
        water.isWaterLocal(focus.x, focus.z)
          ? findOpenGround(focus.x, focus.z)
          : focus.setY(footGround + 0.5),
        0,
      );
    const needsRecenter = Math.hypot(focus.x, focus.z) > (warping ? 1 : RECENTER_DISTANCE);
    if (needsRecenter) recenter();

    // Where the focus is heading (knowledge/lookahead-loading.md). Nothing is led while a 移動 or a
    // start holds the car for its street: those loads are of the place itself (arrivalGates).
    const isLoadHeld = warping !== null || needsStreetSpawn || arriving !== null;
    if (isLoadHeld) groundVelocity.reset();
    else groundVelocity.update(geo, dt);
    const townLead = groundVelocity.ahead(geo, TOWN_LEAD_S, TOWN_LEAD_MAX_M);
    terrain.update(geo.lat, geo.lon);
    buildings.update(focus, wall, isLoadHeld ? null : frame.toLocal(townLead.lat, townLead.lon, geo.h));
    finishWarp(wall);
    lastGeo = { lat: geo.lat, lon: geo.lon };
    pedestrians.raining = env.isRaining();
    const carForward = new Vector3(0, 0, 1).applyQuaternion(carRot);
    carForward.y = 0;
    carForward.normalize();
    pedestrians.update(dt, focus, carPos, isInCar ? speed / 3.6 : 0, carForward);
    witnessPhones.update(dt, env.nightFactor);
    // The streets' load is judged and centred ROAD_LEAD_S ahead (the car itself at rest), and the
    // next one's tiles are fetched further ahead while this one stands.
    const roadLead = groundVelocity.ahead(geo, ROAD_LEAD_S, ROAD_LEAD_MAX_M);
    if (needsRoadLoad(roadLead, roadCenter) || needsRoadReload) refreshRoads(roadLead.lat, roadLead.lon);
    if (!isLoadHeld) prefetchRoadsAhead(groundVelocity.ahead(geo, ROAD_PREFETCH_S, ROAD_PREFETCH_MAX_M));
    expressway?.update(geo.lat, geo.lon);
    // The game's clock for the plans that change at night (夜間点滅, 夜間の押ボタン).
    control.setTimeOfDay(env.displayHour(geo.lat, geo.lon) * 60);
    control.update(now / 1000);
    // The 踏切's arms and lamps, and the alarms heard (the two nearest within earshot).
    const alarms = levelCrossings.update(now / 1000, (c) => control.crossingStateOf(c));
    alarms
      .map((a) => ({ ...a, d: a.anchor.position.distanceTo(camera.position) }))
      .filter((a) => a.d < 250)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2)
      .forEach((a) => audio.spatial.siren(a.key, true, a.anchor, "crossing"));
    // The shared face pools, once a frame for all their users (the streets' and the decks').
    pumpSignFaces();
    pumpBoardFaces();
    signs.update(focus, wall);
    // The boards are weighed from the camera, on the deck's level when the car is up on one.
    const eyeLevel = carOnDeck ? carDeckLevel : 0;
    guideSigns.update(focus, wall, camera.position, eyeLevel);
    if (expressway && expresswaySigns) {
      expresswaySigns.update(
        (lat, lon, radius) => expressway.signChunksNear(lat, lon, radius),
        expressway.place(),
        expressway.tileVersion,
        geo,
        wall,
        camera.position,
        eyeLevel,
      );
      deckPlates?.update(focus, wall);
      // The ETC gates' bars lift for the player's car and the traffic at them.
      entranceMarks?.update(
        entranceList,
        (run, maxM) => expressway.rampFrom(run, maxM),
        expressway.place(),
        expressway.tileVersion,
        geo,
        isInCar ? [carPos, ...traffic.positions()] : traffic.positions(),
        dt,
      );
    }
    orbis.update(now);
    // カーナビ to the mission target, along legal streets.
    const navTarget = missions.current ? field.localPosition(missions.current.target) : null;
    nav.update({
      now,
      graph: roadGraph,
      turnRules: roadApplied?.turnRules ?? [],
      car: isOnFoot ? focus : carPos,
      forward: isOnFoot ? walker.forward() : carForward,
      target: navTarget,
      clock: gameClockNow(),
      mode: isInCar ? "car" : isOnFoot ? "walk" : null,
      junctionNames: roadApplied?.junctionNames,
      laneUse: roadApplied?.laneUse,
      roads: guideSigns.roadInfo,
      approaches: control.approaches,
      orbis: orbis.sites,
      place: { ward: wardName, town: townName },
      speedKmh: speed,
      visible: !navHidden,
    });
    ribbon.update(isInCar && !navHidden ? nav.route : null, nav.lastAt, now);
    if (nav.route && navGeo.version !== nav.version) {
      navGeo = {
        version: nav.version,
        points: nav.route.points
          .filter((_, i, a) => i % 3 === 0 || i === a.length - 1)
          .map((p) => frame.toGeodetic(p)),
      };
    }
    if (roadGraph && now - lastClockSync > 5000) {
      lastClockSync = now;
      roadGraph.setClock(gameClockNow());
    }
    // After setClock (the bus pilots' route memo checks the one-way rules in force) and before the
    // traffic drives the buses it adopted.
    const busPlayer = { position: carPos, forward: carForward, speed: isInCar ? speed / 3.6 : 0 };
    transit.update({ wall, now, lat: geo.lat, lon: geo.lon, focus, player: busPlayer });
    // The self-driving vehicles outside the traffic: the robotaxi and the patrols, with their headings (a
    // rider meets one coming the other way by the two bodies' widths, PR B3). Why the patrols too
    // (2026-12): the traffic did not see them, and one waiting at the mouth of a narrow street or working
    // its way round was driven into; the two stood locked together there for good (西新宿).
    const selfDriven = [
      ...(taxi ? [{ position: taxi.position, yaw: taxi.car.yaw() }] : []),
      ...patrols.map((u) => ({ position: u.position, yaw: u.car.yaw() })),
    ];
    traffic.extraObstacles = selfDriven.map((v) => v.position);
    traffic.extraObstacleForwards = selfDriven.map((v) => new Vector3(Math.sin(v.yaw), 0, Math.cos(v.yaw)));
    traffic.singleFileGuests = singleFileGuests(carPos, isInCar ? carForward : null);
    // The roadway riders before the traffic drives them: their line and halt, who leaves (release()
    // outside the traffic's update), who appears. Their lamps at the street lights' dusk (法第52条).
    if (bicycles) {
      bicycles.lampsLit = env.nightFactor > 0.5;
      bicycles.update(dt, focus, riderLookBack(carPos, isInCar ? carForward : null));
    }
    traffic.update(dt, focus, carPos, carForward, isInCar ? speed / 3.6 : 0);
    updateTaxi(dt, now);
    updatePolice(dt, now);
    // The pursuit and what follows it (pursuitDirector.ts): only in play, so the pause holds it.
    pursuitDirector.update(dt, now);
    updateAutopilot(dt);
    speedometer.update(speed, currentLimit, currentLimitKind);

    // 道路交通法 checks while driving: speed vs (estimated) limit, keep-left on two-way roads.
    const isDriving = isInCar && !frozen && !law.state.suspended;
    // Every frame, not in the 200 ms checks below: at 56 km/h the car moves about 3 m in 200 ms, and the
    // gap is read the frame the car's centre goes past the rider's.
    if (isDriving && bicycles) watchSidePassing(now, bicycles);
    if (isDriving && roadGraph && now - lastLawCheck > 200) {
      lastLawCheck = now;
      // The road under the car on its own level (RoadGraph.locate): up on a deck it is the deck, and
      // under one the street, never the viaduct overhead.
      const hit = carOnDeck
        ? roadGraph.locate(carPos, 30, isCarSurface)
        : roadGraph.nearest(carPos, 30, isCarSurface);
      const onRoad = hit && Math.abs(hit.lateral) < hit.seg.line.width / 2 + 1.5 ? hit : null;
      currentLimit = onRoad ? speedLimit(onRoad.seg) : null;
      currentLimitKind = onRoad ? onRoad.seg.limitKind : null;
      currentOneway = onRoad !== null && onRoad.seg.oneway !== 0;
      const align = onRoad ? carForward.dot(onRoad.dir) : 0;

      // 道路交通法 第4章の2 on the expressway (expresswayLaw.ts): 転回・後退, 逆走, 駐停車, 通行帯,
      // and at a merge or an exit 第75条の6・第75条の7.
      const others: OtherVehicle[] = [];
      const ruleVehicles: RuleVehicle[] = [];
      traffic.forEachCar((object, mps, kind) => {
        others.push({
          position: object.position,
          heading: object.rotation.y,
          speed: mps,
          half: halfLengthOf(kind),
        });
        const yaw = object.rotation.y;
        ruleVehicles.push({
          key: object,
          position: object.position,
          forward: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
          speed: mps,
          kind,
          half: halfLengthOf(kind),
        });
      });
      // 法令の規定・警察官の命令 (第75条の8第1項): a signal or a stop line just ahead (a ramp's
      // ground end at a street), a patrol's roadside stop, the ticket being written.
      const travelDir: 1 | -1 = onRoad && carForward.dot(onRoad.dir) < 0 ? -1 : 1;
      const travelS = onRoad ? (travelDir === 1 ? onRoad.s : onRoad.seg.length - onRoad.s) : 0;
      // On this segment or just past its end (stopAhead.ts: the light at the foot of an exit ramp).
      const stopWorld: StopAheadWorld = {
        nodes: roadGraph.nodes,
        segments: roadGraph.segments,
        nextStop: (seg, dir, s) => control.nextStop(seg, dir, s),
      };
      const stopAhead = onRoad ? stopAheadWithin(stopWorld, onRoad.seg, travelDir, travelS, 40) : null;
      const isAtStopLine = stopAhead !== null;
      const isHeldByPolice = pursuitDirector.stop !== null || pursuitDirector.holdCar || ticket.visible;
      const xwFindings = expresswayWatch.check({
        graph: roadGraph,
        hit: onRoad,
        car: carPos,
        forward: carForward,
        kmh: speed,
        now,
        hazard: controls.hazard,
        others,
        sinceCrashS: (now - lastCrashAt) / 1000,
        // A 移動's car while held where it was put (deckHold.ts isStopExcused: not R's, no time limit).
        mustStop: isAtStopLine || isHeldByPolice || isStopExcused(deckHold),
        accident: emergency.incident !== null,
        yielding: autopilot?.driver.yieldingAtMerge ?? false,
        route: nav.route,
        routeAt: nav.lastAt,
      });
      for (const f of xwFindings) {
        const detail = inJapanese(f.detail.key, f.detail.params ?? {});
        book(VIOLATIONS[f.kind as Exclude<typeof f.kind, "speed">], now, 20000, detail);
      }

      // 無免許運転: driving at all while the licence is suspended.
      if (law.state.suspended && speed > 5)
        book(
          VIOLATIONS.unlicensed,
          now,
          10 * 60_000,
          inJapanese("violationDetail.unlicensed", { days: suspendedDays }),
        );

      // Game time for the rules below (the street rules' 規制時間 among them). Read before anything
      // uses it: declared after the 通行禁止 check once, that check hit the const in its temporal dead
      // zone and threw on a closed road.
      const clock = gameClockNow();
      // A jump (LAW_JUMP_M): the junctions the car was going through and the lane it held are
      // somewhere else. Why not keep them: 25 m from the old junction at once, the new heading was
      // judged a turn with no 合図 (signs' marunouchi-note, booked 0.2 s after each re-placing of
      // lamps-low-60), and the lane held 40 m before it a 指定通行区分 the same way.
      const hasJumped = lawPrevPos === null || lawPrevPos.distanceTo(carPos) >= LAW_JUMP_M;
      if (hasJumped) {
        junctionsDriven.reset();
        laneHeld = null;
      }
      // 合図 (第53条): a turn at a junction, judged 25 m past it by the street the car left on
      // (junctionTurn.ts), needs the indicator for that side to have been on in the last seconds (it
      // cancels itself as the wheel comes back).
      const turnsMade = roadGraph ? junctionsDriven.step(roadGraph, onRoad, carPos, carForward, now) : [];
      for (const { turn, watch } of turnsMade) {
        const side = turnSignalSide(turn);
        if (!isTurnSignalOmitted(side, now, indicatorSeen, watch)) continue;
        book(
          VIOLATIONS.signalOmission,
          now,
          SIGNAL_COOLDOWN_MS,
          inJapanese(
            side === "left" ? "violationDetail.turnLeftNoSignal" : "violationDetail.turnRightNoSignal",
          ),
          { signal: signalRecord(indicatorSeen, now, watch, carPos) },
        );
      }
      // 合図 for changing lanes on a multi-lane road (the lane counted as laneCountedIn says), none
      // counted while the car is in a turn (isInTurn).
      const roadAlong = onRoad ? onRoad.dir.clone().multiplyScalar(align >= 0 ? 1 : -1) : null;
      const isTurning = junctionsDriven.isInTurn(carPos, roadAlong);
      const counted =
        speed > LANE_COUNT_KMH && !isTurning
          ? laneCountedIn(roadGraph, carPos, carForward, laneHeld, onRoad, carOnDeck, isCarSurface)
          : null;
      const changedTo = counted ? laneChangeSide(laneHeld, counted) : null;
      if (isSignalOmitted(changedTo, now, indicatorSeen))
        book(
          VIOLATIONS.signalOmission,
          now,
          SIGNAL_COOLDOWN_MS,
          inJapanese("violationDetail.laneChangeNoSignal"),
          {
            signal: signalRecord(indicatorSeen, now),
          },
        );
      laneHeld = counted;
      // 道路交通法 from the road and its signs (src/rules): 速度, 通行区分, 一方通行, 通行禁止, 徐行,
      // 転回禁止, 指定方向外進行禁止, 指定通行区分, 通行帯, 進路変更禁止, 信号と一時停止.
      bookRuleEvents(
        rules.step({
          now,
          clock,
          kmh: speed,
          car: carPos,
          forward: carForward,
          prev: lawPrevPos,
          jumped: hasJumped,
          onDeck: carOnDeck,
          graph: roadGraph,
          applied: roadApplied,
          road: onRoad,
          align,
          limit: currentLimit,
          limitKind: currentLimitKind,
          isTurning,
          movementFrom: (seg, dir) => junctionsDriven.movementFrom({ seg, dir }),
          route: nav.route,
          routeAt: nav.lastAt,
          others: ruleVehicles,
          walkers: pedestrians.crosswalkWalkers(carPos, RULE_WALKERS_M),
          onPavement:
            !carOnDeck &&
            pavements.contains(carPos.x, carPos.z) &&
            roadGraph.carriagewaysAt(carPos, 0).length === 0,
          hornAt: lastHornAt,
        }),
        now,
      );
      // オービス (速度違反自動取締装置): crossing a device's line in the direction and lanes it
      // covers, 30 km/h or more over the limit (40 on an expressway: the 赤切符 range they are set
      // for), fires the camera and its strobe; the notice comes by post after the day ends.
      // 可搬式 units take 15 km/h or more: below 30 it is a 反則行為, settled with a 青切符 when the
      // driver answers the notice (第126条), as speedViolation's 反則金 says.
      // ゴッドモード: the cameras do not fire (no photo, no notice by post).
      const orbisHits = godMode.on ? [] : orbis.check(lawPrevPos, carPos, speed, now);
      for (const hit of orbisHits) {
        const photo = speedViolation(hit.excess) ?? VIOLATIONS.signal;
        const isPortable = hit.site.kind === "portable";
        const context = violationContext(
          inJapanese(isPortable ? "violationDetail.orbisPortable" : "violationDetail.orbis", {
            kmh: Math.round(speed),
            limit: hit.limit,
          }),
        );
        const committed = law.commit(photo, now, 0, context);
        if (committed) pendingShots.push(committed);
        // The speed check keeps one speeding record per 20 s, so commit is refused while that one is
        // open: the photo catches it instead, at the speed the camera measured.
        const open = law.state.log.findLast(
          (r) => r.kind === photo.kind && r.status === "uncaught" && now - r.at < PHOTO_JOINS_MS,
        );
        const record = committed ?? (open ? Object.assign(open, photo, { context }) : null);
        if (record) law.notice(record, isPortable ? "orbisPortable" : "orbis");
        // The photo is a violation on record (book() stamps the others): its seal too.
        if (committed)
          stamps.stamp(
            STAMP_WORDS.violation,
            shortLabel(committed.label),
            false,
            stampReading(committed.label),
          );
        flashScreen();
        social.note("orbis", env.now().getTime());
        log(
          "orbis_fired",
          {
            siteId: hit.site.entry.id,
            kind: hit.site.kind,
            lane: hit.lane,
            speedKmh: Math.round(speed),
            limitKmh: hit.limit,
            violationId: record?.id ?? null,
          },
          record ? violationSpan(record) : undefined,
        );
      }

      // 無灯火 (第52条): at night with the headlights switched off.
      if (
        env.nightFactor > NO_LIGHTS_NIGHT &&
        speed > NO_LIGHTS_KMH &&
        !autopilot &&
        !controls.headlightsOn(true)
      )
        book(VIOLATIONS.noLights, now, NO_LIGHTS_COOLDOWN_MS, inJapanese("violationDetail.noLights"));
      // 座席ベルト (第71条の3).
      if (speed > SEAT_BELT_KMH && !controls.belt)
        book(VIOLATIONS.seatBelt, now, SEAT_BELT_COOLDOWN_MS, inJapanese("violationDetail.seatBelt"));
      // 警音器 (第54条第2項): only to prevent danger; nobody close ahead means it was not needed.
      if (hornFor > HORN_HELD_S) {
        const fwd = carForward;
        const isDanger =
          pedestrians.list.some((q) => {
            const d = q.object.position.clone().sub(carPos);
            return d.length() < HORN_PEOPLE_M && d.dot(fwd) > 0;
          }) || traffic.positions().some((q) => q.distanceTo(carPos) < HORN_VEHICLES_M);
        // 第54条第2項 ただし書: where 警笛鳴らせ asks for it (src/rules/street/horn.ts) it is the law's.
        const isRequired = rules.rule<HornRule>("horn")?.isRequired(now) ?? false;
        if (!isDanger && !isRequired)
          book(VIOLATIONS.hornMisuse, now, HORN_COOLDOWN_MS, inJapanese("violationDetail.horn"));
      }

      // Waiting while someone walks across in front: they may thank the driver (once each).
      if (Math.abs(speed) < 2) {
        const crossing = pedestrians.crossingAhead(carPos, carForward, 14).filter((q) => !letAcross.has(q));
        for (const q of crossing) letAcross.add(q);
        if (crossing.length > 0) praise("yieldPedestrian");
      }
      lawPrevPos = carPos.clone();
    } else if (!isDriving) {
      currentLimit = null;
      currentLimitKind = null;
      currentOneway = false;
      lawPrevPos = null;
      bookRuleEvents(rules.stop(now), now);
    }

    // 放置駐車 and the 駐車監視員 patrol. 警視庁: regardless of how long it has stood, a car left on
    // a street where parking is prohibited, with the driver away and unable to drive it at once,
    // gets a 放置車両確認標章 — the patrol only has to come by.
    // On a deck the street below is not where the car stands: no 監視員 there (第75条の8 is P6's).
    // carOnDeck: the 10 Hz deck check (no second search of every segment each frame).
    const isUpOnDeck = carOnDeck;
    const carHit =
      roadGraph && !isUpOnDeck ? roadGraph.nearest(carPos, PARKED_ROAD_M, isSurfaceStreet) : null;
    const isOnCarriageway = carHit !== null && Math.abs(carHit.lateral) < carHit.seg.line.width / 2;
    const place = isOnCarriageway && carHit ? parkingPlace(carHit) : null;
    // Riding a taxi away from the car leaves it just as abandoned as walking off.
    // ゴッドモード: the 監視員 passes the car by.
    const isAbandoned =
      !isInCar &&
      place !== null &&
      focus.distanceTo(carPos) > LEFT_CAR_M &&
      !emergency.active &&
      !ticket.visible &&
      !godMode.on;
    let kerb: Vector3 | null = null;
    let along: Vector3 | null = null;
    if (carHit && roadGraph) {
      const { pos, dir } = roadGraph.sample(carHit.seg, carHit.s);
      along = dir.clone();
      kerb = pos
        .clone()
        .add(leftOf(dir, Math.sign(carHit.lateral || 1) * (carHit.seg.line.width / 2 + KERB_OUT_M)));
    }
    const patrolEvent = patrol.update(dt, now, carPos, kerb, along, isAbandoned);
    if (patrolEvent === "ticketed" && place) {
      ticket.visible = true;
      pendingParking = place === "noStopping" ? VIOLATIONS.parkingNoStop : VIOLATIONS.parking;
      const isNoStopping = place === "noStopping";
      stamps.stamp(
        STAMP_WORDS.parkingTag,
        isNoStopping ? STAMP_WORDS.noStopping : STAMP_WORDS.noParking,
        false,
        inPlayersWords(isNoStopping ? "stamp.reading.noStopping" : "stamp.reading.noParking"),
      );
      toast(i18n.t("toast.parkingTicketed"), "#ffd400");
    } else if (patrolEvent === "aborted") {
      toast(i18n.t("toast.parkingAborted"), "#7dff9a");
    }

    // Working the phone while the car moves (in its holder it is fine); emergency calls to rescue
    // the injured are exempt.
    if (isInCar && phone.isInUse(now) && Math.abs(speed) > PHONE_KMH && !emergency.active) {
      book(VIOLATIONS.phone, now, PHONE_COOLDOWN_MS);
    }
    // Tokyo's environmental ordinance: switch the engine off when stopped for a while.
    // Not under the loading screen, which holds the car: its 20 s ran out there and the engine went off
    // as it lifted.
    const isStoppedInCar =
      isInCar && arriving === null && Math.abs(speed) < STANDING_KMH && drive.throttle === 0;
    stoppedSince = isStoppedInCar ? (stoppedSince ?? now) : null;
    const isEngineOff = !isInCar || (stoppedSince !== null && now - stoppedSince > 20000);
    if (isEngineOff && isInCar) announceIdlingStop();
    if (!isEngineOff) idlingAnnounced = false;

    const incidentEvent = emergency.update(dt, now, focus, Math.abs(speed) / 3.6, (p) =>
      pedestrians.rescue(p),
    );
    if (incidentEvent?.type === "hitAndRun" && godMode.on) {
      // ゴッドモード: no patrol car follows; the ambulance still comes for the victim.
      emergency.dropPursuit();
      toast(i18n.t("toast.hitAndRunGod"), "#ffb347");
      log("violation_waived", { kind: "hitAndRun" });
    } else if (incidentEvent?.type === "hitAndRun") {
      toast(i18n.t("toast.hitAndRun"), "#ff6b6b");
    } else if (incidentEvent?.type === "arrested") {
      const hit = law.book(VIOLATIONS.hitAndRun, now, 0);
      // The arrest told as the story panels (pursuitDirector.ts), then the arrest screen.
      pursuitDirector.hitAndRunArrest(incidentEvent.later, hit);
    } else if (incidentEvent?.type === "arrived") {
      toast(
        i18n.t(incidentEvent.kind === "ambulance" ? "toast.ambulanceArrived" : "toast.policeArrived"),
        "#4dd2ff",
      );
    } else if (incidentEvent?.type === "rescued") {
      toast(i18n.t("toast.rescued"), "#4dd2ff");
    } else if (incidentEvent?.type === "notReported") {
      notify("violation", () => i18n.t("notify.notReported"));
    } else if (incidentEvent?.type === "closed") {
      toast(i18n.t("toast.incidentClosed"), "#7dff9a");
    }

    updateIncidentPanel(now);
    const partner = conversation.active;
    if (partner && partner.object.position.distanceTo(focus) > 18) conversation.close();
    const talkRange = isOnFoot ? 3.5 : 10;
    const talkable =
      !partner && !isInTaxi && Math.abs(speed) < (isOnFoot ? 99 : 4)
        ? pedestrians.nearest(focus, talkRange)
        : null;
    const nearCar = isOnFoot && walker.position().distanceTo(carPos) < 4.5;
    const nearTaxi = isOnFoot && taxi?.state === "waiting" && walker.position().distanceTo(taxi.position) < 5;
    const hint = $("#talk-hint");
    const hints = [
      talkable
        ? i18n.t("hud.hintTalk", { key: isOnFoot ? keyOf("talk") : "Enter", name: talkable.profile.name })
        : "",
      nearCar ? i18n.t("hud.hintGetIn", { key: doorKey() }) : "",
      nearTaxi ? i18n.t("hud.hintTaxi", { key: doorKey() }) : "",
      isInTaxi && taxi && taxi.speed < 0.5 ? i18n.t("hud.hintTaxiOut", { key: doorKey() }) : "",
    ].filter(Boolean);
    hint.hidden = hints.length === 0 || partner !== null;
    hint.textContent = hints.join("　");

    if (wall - lastPoiRefresh > 300) {
      lastPoiRefresh = wall;
      field.refresh(geo.lat, geo.lon);
    }

    // A chosen place is reached at the end of the navi's route (the street nearest to it).
    const isRouteDone = nav.route !== null && nav.route.reachesTarget && nav.route.length - nav.lastAt < 25;
    const result = missions.check(geo.lat, geo.lon, now, isRouteDone);
    if (result === "timeout") toast(i18n.t("toast.missionTimeout", { key: keyOf("mission") }), "#ff6b6b");
    // Home while the police are dealing with the car: the day ends once they are done.
    else if (result && result.target.category === "home") dayEndDue = true;
    else if (result && result.target.category === "appointment") appear();
    else if (result && result.target.category === "destination") {
      audio.chime(true);
      toast(i18n.t("toast.destArrived", { name: result.target.name }), "#7dff9a");
    } else if (result) {
      score += result.reward;
      audio.chime(true);
      toast(i18n.t("toast.missionDone", { name: result.target.name, points: result.reward }), "#7dff9a");
    }
    if (dayEndDue && !enforcing()) endDay();
    const target = missions.current?.target ?? null;
    // In the car the green route arrows show the way; the direction cone would only compete.
    const isGuided = isInCar && nav.route !== null;
    missions.updateArrow(
      isOnFoot ? walker.model.root : isInTaxi && taxi ? taxi.model.root : vehicle.object,
      target && !isGuided ? field.localPosition(target) : null,
    );

    // The roadside stop's shots (the patrol car behind, the officer walking up, the window).
    const isFilmed =
      pursuitDirector.filming &&
      pursuitScene.placeCamera(camera, {
        car: carPos,
        carQuat: carRot,
        patrol: pursuitDirector.stop?.unit.position ?? null,
        officer: pursuitScene.officer.position,
      });
    if (debugCamera) debugCamera(camera, focus);
    else if (isFilmed) camera.updateMatrixWorld();
    else if (isOnFoot) walker.updateCamera(camera, dt);
    else if (isInTaxi && taxi) chase.update(dt, taxi.position, taxi.model.root.quaternion, taxi.speed);
    else if (isInCar && chase.mode === "cockpit" && cockpit.root) {
      // Looking aside or back with the keys (a turn of ±90° / 180°) is level; the mouse and the
      // right stick also tilt the view a little.
      const isFreeLook =
        Math.abs(Math.abs(chase.look) - Math.PI / 2) > 1e-6 && Math.abs(chase.look) !== Math.PI;
      cockpit.placeCamera(camera, chase.look, isFreeLook ? input.pitch : 0);
    } else chase.update(dt, carPos, carRot, speed / 3.6);
    cockpit.setActive(isInCar && chase.mode === "cockpit" && !isFilmed);
    // The listener rides the camera; from inside the car the world is heard through the cabin.
    audio.spatial.update({
      dt,
      camera,
      inCar: isInCar,
      cockpit: cockpit.active,
      windowOpen: isInCar && conversation.active !== null,
      rainMmH: env.rainMmH(),
    });
    // Eased (time constant SHELTER_TAU_S): a camera crossing a portal, or snapped by a cut of the
    // chase camera, does not switch the sky off in one frame.
    shelter += (tunnelShelter(camera.position) - shelter) * (1 - Math.exp(-dt / SHELTER_TAU_S));
    env.setShelter(shelter);
    // The sun's shadow box (±140 m round the point given) follows a camera placed by the view tables
    // (debug/viewHooks.ts): round the car, a view shot 300 m away had no shadow on the ground at all,
    // and the review judged the light from frames without any.
    env.update(dt, isDebugCameraPlaced ? camera.position : focus, camera.position, geo.lat, geo.lon);
    water.update(dt, env);
    rooftops.update(camera, wall);
    // Stepped by the frame's dt: the game clock runs 60× in the presets (GAME_TIME_SCALE).
    railViaducts.trains.update(camera, dt);
    streetLights.update(dt, camera, env, wall);
    wheelPrints(dt, camera.position, roadGraph, env.outdoorSnow, env.isSnowing(), (tracks) => {
      const driving = !isDebugCameraPlaced && vehicle.snowCover > 0;
      if (driving) tracks.trace(vehicle, carPos, vehicle.yaw());
      if (isDebugCameraPlaced) return;
      traffic.forEachCar((o, speed, kind, width) => {
        const moving = kind !== "bicycle" && Math.abs(speed) > 0.1;
        if (!moving) return;
        const halfTrack = Math.max(0, width - 0.12);
        tracks.trace(o, o.position, o.rotation.y, [
          [-halfTrack, 0],
          [halfTrack, 0],
        ]);
      });
    });
    stationPlazas.update(
      frame,
      (lat, lon) => frame.toLocal(lat, lon, frame.origin.h),
      camera.position.x,
      camera.position.z,
    );
    farLights.update(dt, focus, geo.lat, geo.lon, env);
    utilityPoles.update(camera, wall);
    streetTrees.update(camera, wall, env.getObservation()?.wind ?? 3, env.nightFactor);
    if (woodsDue(camera.position))
      void plantWoods(camera.position.clone()).catch((error: unknown) =>
        warn("woods_tiles_failed", { error: String(error) }),
      );
    if (Math.abs(env.nightFactor - appliedNight) > 0.02) {
      appliedNight = env.nightFactor;
      buildings.setNightFactor(appliedNight);
    }
    kerbside.update(camera, wall);
    chainSpots.update(camera);
    // The shown moment's hour (a replay, a QA shot), as the sky: lit windows and open shops match it.
    buildings.setFacadeClock(env.shownNow(), env.wetness);
    // After the clock: the signs are lit by the hour it set.
    signboards.update(camera, wall);
    const isDark = env.nightFactor > LAMPS_NIGHT || env.isRaining() || env.isSnowing();
    const lamps = controls.lamps();
    vehicle.updateLights(controls.headlightsOn(isDark), { ...lamps, highBeam: controls.highBeam });
    // The indicator relay clicks, and the law checks remember when each side last blinked.
    const blink = Math.floor(wall / 380) % 2 === 0;
    const signalLeft = autopilot ? autopilot.driver.signal === "left" : lamps.left;
    const signalRight = autopilot ? autopilot.driver.signal === "right" : lamps.right;
    if (isInCar) audio.tick((signalLeft || signalRight) && blink);
    noteIndicators(indicatorSeen, signalLeft, signalRight, now);
    // 警音器 while H (or its pad button) is held.
    const isHorn = isInCar && input.horn();
    audio.horn(isHorn);
    hornFor = isHorn ? hornFor + dt : 0;
    if (isHorn) lastHornAt = now;
    const isCockpitView = isInCar && chase.mode === "cockpit";
    // In the driver's seat the car's own gauges read the speed: no second speedometer over the view.
    $("#hud").classList.toggle("in-cockpit", isCockpitView);
    if (isCockpitView)
      cockpit.setClock(clockLabel(gameClockNow(), tokyoDate(env.now())).split(" ").pop() ?? "");
    // ナビのテレビ: what its picture lock reads (the speed pulse, the parking brake, the engine).
    const tvNote = naviTv.update({
      now,
      drive: {
        kmh: vehicle.speedKmh(),
        parkingBrake: drive.handbrake,
        engineOff: isEngineOff || !controls.engineOn,
      },
      assist: controls.assist,
      routeActive: nav.route !== null,
      inCar: isInCar,
      inCabin: cockpit.active,
    });
    if (tvNote) toast(tvNote, "#4dd2ff");
    if (isCockpitView) {
      const tvFrame = naviTv.draw(carNavi.canvas, now);
      const isDisplayChanged =
        tvFrame.changed ||
        (!tvFrame.visible &&
          carNavi.draw(
            {
              now,
              graph: roadGraph,
              route: nav.route,
              at: nav.lastAt,
              pos: vehicle.position(),
              yaw: vehicle.yaw(),
              night: env.nightFactor > 0.35,
              kmh: vehicle.speedKmh(),
              limit: currentLimit,
              place: [wardName, townName].filter(Boolean).join(" "),
              clock: clockLabel(gameClockNow(), tokyoDate(env.now())).split(" ").pop() ?? "",
              tv: naviTv.badge,
            },
            wasTvOnScreen,
          ));
      wasTvOnScreen = tvFrame.visible;
      if (isDisplayChanged) cockpit.refreshDisplay();
    }
    cockpit.update({
      dt,
      // The indicator lamp blinks with the relay and the HUD (wall / 380): a blink is a look, and on
      // the game's clock it fell out of step with them after the first frame over MAX_FRAME_S.
      now: wall,
      kmh: vehicle.speedKmh(),
      throttle: drive.throttle,
      steerAngle: vehicle.steerAngle,
      left: signalLeft,
      right: signalRight,
      highBeam: controls.highBeam && controls.headlightsOn(isDark),
      parkingBrake: drive.handbrake,
      wipers: controls.wipers,
      rainMmH: env.rainMmH(),
      snowy: env.snowMode !== null,
      night: env.nightFactor,
    });
    audio.update(isEngineOff ? 0 : speed, isEngineOff ? 0 : drive.throttle, isEngineOff);
    // The pad's kerb jolts and (if chosen) the idle hum (game/gamepad.ts).
    input.pad.carFrame({
      inCar: isInCar,
      engineOn: isInCar && controls.engineOn && !isEngineOff,
      kmh: Math.abs(speed),
      throttle: drive.throttle,
      verticalSpeed: vehicle.body.linvel().y,
    });

    if (wall - lastLocate > 500) {
      lastLocate = wall;
      locate(geo.lat, geo.lon);
    }

    if (wall - lastHud > 150) {
      lastHud = wall;
      checkDeadlines();
      $("#car-status").hidden = !isInCar;
      $("#ind-left").classList.toggle("on", signalLeft && blink);
      $("#ind-right").classList.toggle("on", signalRight && blink);
      const lightMode = { auto: "AUTO", on: "ON", off: "OFF" }[controls.lights];
      $("#light-status").textContent = controls.highBeam
        ? i18n.t("hud.lightStatusHigh", { mode: lightMode })
        : `💡${lightMode}`;
      $("#belt-status").textContent = controls.belt
        ? i18n.t("hud.beltOn")
        : i18n.t("hud.beltOff", { key: keyOf("belt") });
      $("#belt-status").classList.toggle("warn", !controls.belt);
      {
        const c = gameClockNow();
        const d = tokyoDate(env.now());
        landmarks.update(
          geo.lat,
          geo.lon,
          { ...d, weekday: c.weekday, minutes: c.minutes },
          env.nightFactor > 0.35,
        );
      }
      furniture.update(wall, (x, z) => pavements.contains(x, z));
      if (wall % 1000 < 160) updateSocial();
      const yaw = isOnFoot
        ? Math.atan2(walker.forward().x, walker.forward().z)
        : isInTaxi && taxi
          ? taxi.model.root.rotation.y
          : carYaw(carRot);
      updateHud(geo.lat, geo.lon, yaw, now);
      // Written once the car is down on its street (after the start or a warp), not while it waits.
      positionLink.update(geo.lat, geo.lon, wall, !warping && !needsStreetSpawn, home);
      conversation.refreshStatus();
      phone.refresh();
      if (brain.status !== lastBrainStatus) {
        if (brain.status === "ready") toast(i18n.t("toast.aiReady"), "#4dd2ff");
        if (brain.status === "error") toast(brain.detail, "#ff6b6b");
        lastBrainStatus = brain.status;
      }
      const chip = $("#ai-chip");
      const isBusy = brain.status === "downloading" || brain.status === "loading";
      chip.hidden = !isBusy && brain.status !== "error";
      chip.textContent =
        brain.status === "downloading"
          ? i18n.t("hud.aiDownloading", { percent: Math.round(brain.progress * 100) })
          : brain.status === "loading"
            ? i18n.t("hud.aiLoading")
            : i18n.t("hud.aiUnavailable");
    }
    // Record the moment for replays.
    recorder.capture(
      now,
      isOnFoot ? walker.model.root : vehicle.object,
      Math.abs(speed) / 3.6,
      liveObjects(),
    );
    // Under the loading screen the world is drawn only in its finish (or near its 20 s cap): the frames
    // before are not seen, and a frame without the draw gives the road work and the town's tile queues
    // (run once a frame) their turn sooner. The finish then draws the new town from where the camera
    // stays, and waits for its frames to settle (src/game/arrival.ts). Why not every frame (as at
    // first): the town within 300 m took 9.3–12.1 s to load instead of 9.0–10.0 s.
    const isDrawn = !isCovered() || arriving?.isDrawing === true;
    // The water's reflection (only with water in view), then the frame.
    if (isDrawn) {
      water.renderReflection(renderer, scene, camera, wall);
      kerbside.renderMirrors(renderer, camera, wall);
    }
    // ブラー: the car's speed (toward the vanishing point ahead) and the view's turn, smeared over the
    // street only — a street pass of the frame, before the wipers and the interior are drawn.
    camera.getWorldDirection(viewDir);
    const viewYaw = Math.atan2(viewDir.x, viewDir.z);
    const yawRate =
      Math.atan2(Math.sin(viewYaw - lastViewYaw), Math.cos(viewYaw - lastViewYaw)) / Math.max(dt, 1e-3);
    lastViewYaw = viewYaw;
    const aheadWorld = carPos
      .clone()
      .add(new Vector3(Math.sin(vehicle.yaw()) * AHEAD_M, AHEAD_UP_M, Math.cos(vehicle.yaw()) * AHEAD_M));
    // In front of the eye in camera space. Why not the projected z: its range depends on the
    // depth convention (WebGPU's 0…1, reversed here), and a point behind the eye can land inside it.
    const isAheadInFront = aheadWorld.clone().applyMatrix4(camera.matrixWorldInverse).z < 0;
    const ahead = aheadWorld.project(camera);
    const isAheadInView =
      isAheadInFront && Math.abs(ahead.x) < IN_VIEW_NDC && Math.abs(ahead.y) < IN_VIEW_NDC;
    const size = renderer.getDrawingBufferSize(new Vector2());
    blur.update(
      {
        kmh: speed,
        // Screen uv with the origin at the top left, as the frame's passes sample it.
        focus: isAheadInView ? new Vector2((ahead.x + 1) / 2, (1 - ahead.y) / 2) : null,
        yawRate,
        dt,
        isOn: isInCar && !QUALITY.isMobile,
      },
      size.x,
      size.y,
    );
    if (isDrawn) {
      placeLights();
      // The world and the street; from the driver's seat, the wipers, the interior and the glass too.
      cockpit.render(composer, renderer, scene, camera);
      composer.present();
      // The review counts presented frames (scripts/qa/views.ts waitDrawn): WebGPU's renderer.info
      // keeps no frame number, so the review could not tell a fresh frame from the title screen's.
      presentedFrames++;
      // Same task as the present: the canvas still holds the frame for the grabs below.
      takeShots();
    }
    // After the frame: a bystander's post that is due, and one off-screen render of the shots.
    afterViolations(now);
    // Only a frame drawn in this task: once presented, a WebGPU canvas reads back blank (a dialog
    // covering the view holds the picture until it closes).
    if (pendingScreenshot && isDrawn) {
      pendingScreenshot = false;
      // The shutter after the copy: it is on the page, not in the canvas, so never in the picture.
      void saveScreenshot(renderer.domElement).then((file) => {
        if (file) flashShutter();
        toast(
          file ? i18n.t("toast.screenshot", { file }) : i18n.t("toast.screenshotFailed"),
          file ? "#9ad7ff" : "#ff6b6b",
        );
      });
    }
  };

  /** Where, when and how fast, for the review screen (違反の記録) and the logs. */
  /** What 簡単操作 reads: the weather and the next turn on the route. */
  const autoContext = (throttle: number): AutoContext => {
    const route = nav.route;
    const next = route?.maneuvers.find((m) => m.at > nav.lastAt + 2);
    const side = (turn: string): "left" | "right" | null =>
      turn === "left" || turn === "slightLeft" ? "left" : turn === "straight" ? null : "right";
    return {
      raining: env.isRaining(),
      snowing: env.isSnowing() && tunnelShelter(vehicle.position()) < 0.5,
      // A fixed sky has no measured rate, even when Tokyo's actual weather is a downpour.
      rain10m: env.weather === "real" ? (env.getObservation()?.precip10m ?? null) : null,
      nextTurn: next ? { side: side(next.turn), metres: next.at - nav.lastAt } : null,
      offRoute: nav.isOffRoute,
      kmh: vehicle.speedKmh(),
      throttle,
    };
  };
  const violationContext = (detail?: string, incidentKmh?: number): ViolationContext => {
    const p = vehicle.position();
    let junction = "";
    let best = 60;
    for (const j of roadApplied?.junctionNames ?? []) {
      const d = Math.hypot(j.pos.x - p.x, j.pos.z - p.z);
      if (d < best) {
        best = d;
        junction = j.name.endsWith("交差点") ? j.name : `${j.name}交差点`;
      }
    }
    return {
      clock: clockLabel(gameClockNow(), tokyoDate(env.now())),
      place: [wardName, townName, junction && `（${junction}付近）`].filter(Boolean).join(" "),
      lat: lastGeo.lat,
      lon: lastGeo.lon,
      // A pole can already have stopped the car by the time the ticket is issued.
      kmh: incidentKmh ?? Math.abs(mode === "foot" ? 0 : vehicle.speedKmh()),
      limit: currentLimit,
      limitKind: currentLimitKind,
      detail,
    };
  };
  // Records whose screen is grabbed right after the next frame is drawn.
  const pendingShots: ViolationRecord[] = [];
  // Pictures made off the main thread: the screen kept with a record, a bystander's photo.
  const darkroom = new Darkroom();
  /**
   * The screen at the violation, for its records (違反の記録, the roadside stop's 違反の映像). How: an
   * ImageBitmap of the canvas taken in the frame's own task (the canvas still holds the frame),
   * encoded to a JPEG in the darkroom worker; the records get it a moment later. Why not
   * drawImage + toDataURL here (as before): toDataURL waits for the GPU to finish the frame and
   * encodes on the main thread, in this frame. Still a data URL: the record is kept in IndexedDB,
   * where a blob: URL would not outlive the page.
   */
  const takeShots = () => {
    if (pendingShots.length === 0) return;
    const records = pendingShots.splice(0);
    const grabbing = perf.time("screen.grab", () =>
      darkroom.grab(renderer.domElement, SHOT_WIDTH, SHOT_HEIGHT, SHOT_QUALITY),
    );
    void (darkroom.inline ? grabbing : perf.span("screen.encode", grabbing))
      .then((url) => {
        if (!url) return;
        for (const r of records) if (r.context) r.context.snapshot = url;
      })
      .catch((error: unknown) => warn("screen_grab_failed", { error: String(error) }));
  };
  // Offences the police always learn of: those of an accident they are called to.
  const ACCIDENT_KINDS = new Set([
    "safeDriving",
    "injury",
    "phoneDanger",
    "hitAndRun",
    "negligentInjury",
    "dangerousInjury",
  ]);
  /**
   * People who could see the car: pedestrians and drivers within 80 m. The people the game draws are
   * a sample of the street: busier streets (the crowd's target, from the town's day and night
   * densities, the hour and the rain: updateCrowd) have more eyes and dashcams than those modelled one
   * by one. Under 12 (an office district deep in the night, a quiet street in the rain) adds none.
   */
  const witnessesAround = (carPos: Vector3) =>
    pedestrians.list.filter((q) => q.object.position.distanceTo(carPos) < 80).length +
    traffic.positions().filter((q) => q.distanceTo(carPos) < 80).length +
    extraWitnesses(pedestrians.crowd);
  /** The player drove well where people could see: one of them may thank them on Y. */
  const praise = (kind: PraiseKind) => {
    const c = social.maybePraise(kind, witnessesAround(vehicle.position()), env.now().getTime());
    if (!c) return;
    notify("social", () => i18n.t("notify.praised", { app: SOCIAL_APP_NAME }));
    socialUnread++;
    log("social_praise", { kind });
  };
  /** What the street rules found at a law-check step (src/rules), booked or praised in their order. */
  const bookRuleEvents = (events: readonly RuleEvent[], now: number) => {
    for (const e of events) {
      if (e.type === "praise") praise(e.what);
      else book(e.violation, now, e.cooldownMs, e.detail);
    }
  };
  // People already counted as let across (one chance of a thank-you each).
  const letAcross = new WeakSet<object>();
  /**
   * A violation the driver committed. It counts only if someone catches it: the police at an
   * accident, or a patrol that sees it (then a chase and a ticket on the spot); otherwise it
   * stays the driver's own record (未検挙), shown so the player still learns from it.
   */
  const book = (
    v: Violation,
    now: number,
    cooldownMs?: number,
    detail?: string,
    evidence: { byPatrol?: boolean; signal?: SignalRecord; incidentKmh?: number } = {},
  ): ViolationRecord | null => {
    // ゴッドモード: waived, not booked (no record, points, stamp, police or post); the notice log
    // still names it once per offence.
    if (godMode.on) {
      if (godMode.waive(v.kind, now, cooldownMs)) {
        notify("violation", () => i18n.t("notify.waived", { label: violationName(v.label) }));
        log("violation_waived", { kind: v.kind });
      }
      return null;
    }
    const started = performance.now();
    const booked = perf.time("violation.commit", () =>
      law.commit(v, now, cooldownMs, violationContext(detail, evidence.incidentKmh)),
    );
    if (!booked) return null;
    pendingShots.push(booked);
    score = Math.max(0, score - booked.points * 50);
    const isAccident =
      !evidence.byPatrol && (ACCIDENT_KINDS.has(booked.kind) || booked.kind.startsWith("injury"));
    const carPos = vehicle.position();
    // Every violation is stamped as it happens, caught or not: the seal says what the driver did;
    // whether anyone saw it is the notice's line (and the ticket's, later).
    stamps.stamp(STAMP_WORDS.violation, shortLabel(booked.label), false, stampReading(booked.label));
    input.pad.rumble("stamp");
    perf.time("violation.pursuit", () => pursuitDirector.onViolation(booked));
    perf.time("violation.police", () => {
      if (isAccident) {
        law.cite(booked, "accident");
        notify("caught", () => formatViolation(booked));
        // Part of the case when a pursuit or a stop is on.
        pursuitDirector.witness(booked);
      } else if (pursuitDirector.witness(booked)) {
        // The units on the car (or the helicopter over it) see it: the line names the article.
        notify("caught", () => formatViolation(booked));
      } else {
        // The unit already on the car takes it; otherwise the first that saw it.
        const unit = police?.sees(carPos, lineOfSight)
          ? police
          : patrols.find((u) => u !== police && u.sees(carPos, lineOfSight));
        if (!unit) {
          notify("violation", () => i18n.t("notify.uncaught", { label: violationName(booked.label) }));
          return;
        }
        police = unit;
        if (unit.witness(booked) === "pursuit") startPursuit();
        notify("caught", () => i18n.t(SEEN_BY_KEY[unit.kind], { label: violationName(booked.label) }));
      }
    });
    // Bystanders and dashcams nearby: someone may film it and post it, a few seconds from now.
    const witnesses = perf.time("violation.witnesses", () => witnessesAround(carPos));
    const post = perf.time("violation.draft", () => draftWitnessPost(booked, witnesses));
    // Those of them who can see the car get their phones out (the poster among them, typing it).
    const filmers = perf.time("violation.phones", () => witnessPhones.react(booked, post, carPos));
    const span = violationSpan(booked);
    if (filmers > 0) log("social_filmed", { kind: booked.kind, filmers, witnesses }, span);
    if (post) queuePost(post, witnesses);
    const c = booked.context;
    log(
      "violation_booked",
      {
        violationId: booked.id ?? "",
        kind: booked.kind,
        status: booked.status,
        points: booked.points,
        totalPoints: law.state.points,
        place: c?.place,
        lat: c?.lat,
        lon: c?.lon,
        speedKmh: c ? Math.round(c.kmh) : null,
        limitKmh: c?.limit,
        detail: c?.detail,
        signal: evidence.signal,
      },
      span,
    );
    perf.add("violation.total", performance.now() - started, true, started);
    return booked;
  };

  // ---------- Y（SNS） ----------
  const social = new SocialFeed();
  // What everyday posts can talk about: where the player is, the weather, what is in sight.
  social.world = (): SocialWorld => {
    const { lat, lon } = lastGeo;
    const focus = focusPos();
    const river = water.riverNear(lat, lon, 1500);
    const signs = guideSigns.plans
      .filter((p) => Math.hypot(p.pos.x - focus.x, p.pos.z - focus.z) < 400)
      .flatMap((p) => boardNames(p.board))
      .filter((n, i, all) => all.findIndex((m) => m.ja === n.ja) === i)
      .slice(0, 6)
      .map(({ ja, en }) => ({ ja, en }));
    let standing = 0;
    traffic.forEachCar((object, speed) => {
      const isStanding = Math.abs(speed) < 1.5 && object.position.distanceTo(focus) < 80;
      if (isStanding) standing++;
    });
    return {
      ward: wardName === "—" ? null : wardName,
      town: townName || null,
      nearWards: areas?.wardsIn(lon - 0.03, lat - 0.025, lon + 0.03, lat + 0.025) ?? [],
      lat,
      lon,
      raining: env.isRaining(),
      tempC: env.getObservation()?.temp ?? null,
      landmarks: landmarkEntries.map((l) => ({
        name: l.name,
        km: haversineMeters(lat, lon, l.lat, l.lon) / 1000,
      })),
      parks: field
        .near(lat, lon, 1500)
        .map((p) => p.name)
        .filter((n) => n.endsWith("公園"))
        .slice(0, 5),
      river: river?.river ?? null,
      // Gauges are mostly named after their bridge (内匠橋); others (小台, 池上) are not bridges.
      bridge: river && /^[^（）]+橋$/.test(river.gauge) ? river.gauge : null,
      signs,
      buses: transit.positionsNear(lat, lon, 400).length,
      jammed: standing >= 6,
    };
  };
  // Each poster's photo is their own shot from where they stood, not the driver's screen.
  const witnessShot = new WitnessShot(
    renderer,
    composer,
    scene,
    {
      ground: (x, z) => groundY(x, z),
      subject: () => ({
        position: vehicle.position(),
        yaw: vehicle.yaw(),
        kmh: Math.abs(vehicle.speedKmh()),
      }),
      witnesses: (at) => pedestrians.witnessesOf(at, 60).map((p) => p.object.position),
      hidden: () => [ribbon.object, missions.arrow],
      isOpen: (x, z) => {
        const g = groundY(x, z);
        return g === null || isOpenGround(x, z, g);
      },
      // The shot's eye is already at eye height; the test adds it again, so lower the start.
      sight: (from, to) => lineOfSight(new Vector3(from.x, from.y - EYE_HEIGHT, from.z), to),
      subjectObject: () => vehicle.object,
      stage: (shoot) => {
        const wasCockpit = cockpit.active;
        cockpit.setActive(false);
        shoot();
        cockpit.setActive(wasCockpit);
      },
      // Where the poster stood, as latitude/longitude, so the video plays there after a recentre.
      filmed: (post) => {
        const from = post.filmedFrom;
        if (from) from.geo = frame.toGeodetic(new Vector3(from.eye.x, from.eye.y, from.eye.z));
      },
    },
    darkroom,
  );
  // Asked again when a post drafted at the violation is published: the shot is already under way.
  social.camera = (post) => witnessShot.shoot(post);
  // Dev: `?noprewarm` leaves the witnesses' pipelines to the first violation (to see what it saves).
  const isPrewarmOff = import.meta.env.DEV && new URLSearchParams(location.search).has("noprewarm");
  /** Built before play by precompile: the bystanders' phones, the shots' probe, the darkroom worker. */
  const prewarmWitnesses = (): Array<Promise<unknown>> => {
    darkroom.warm();
    return [
      perf.span("prewarm.phones", witnessPhones.precompile(renderer, composer.target, scene)),
      perf.span("prewarm.shot", witnessShot.precompile(composer.target)),
    ].map((p) => p.catch((error: unknown) => warn("prewarm_failed", { error: String(error) })));
  };
  // Bystanders' posts waiting to go up, in the order of what they saw.
  const postsDue = new DueQueue<{ post: SocialPost; witnesses: number }>();
  // Real seconds from seeing it to posting it (filming it, typing it).
  const POST_DELAY_S = [2.5, 5.5] as const;
  // Dev (window.__game.debug.perf): off puts all of it back in the violation's frame, as before.
  let isSpread = true;
  // Dev: the next violation is posted, with this medium.
  let forcedPost: "photo" | "video" | null = null;
  /** A bystander's post about `booked` if someone makes one: drafted now, published by queuePost. */
  const draftWitnessPost = (booked: ViolationRecord, witnesses: number): SocialPost | null => {
    const at = env.now().getTime();
    if (!forcedPost) return social.draftPost(booked, witnesses, at);
    // Drafted again until one comes in that medium (a draft only takes an id and an opener).
    for (let i = 0; i < 60; i++) {
      const p = social.draftPost(booked, Math.max(witnesses, 6), at);
      if (p?.media === forcedPost) return p;
    }
    return null;
  };
  /**
   * The post goes up a few seconds after the violation, as a bystander's does (they film it, then
   * type it: the phones show it being typed meanwhile). Its photo is started now, drawn over the
   * frames right after (the moment itself) and developed by the time it is posted.
   */
  const queuePost = (post: SocialPost, witnesses: number) => {
    if (post.media !== "text") witnessShot.shoot(post);
    if (!isSpread) return publishPost(post, witnesses);
    const delay = POST_DELAY_S[0] + Math.random() * (POST_DELAY_S[1] - POST_DELAY_S[0]);
    postsDue.push({ post, witnesses }, gameNow() + delay * 1000);
  };
  const publishPost = (post: SocialPost, witnesses: number) =>
    perf.time("post.publish", () => {
      social.publish(post, env.now().getTime());
      const label = post.record.label;
      notify(
        "social",
        () => i18n.t("notify.posted", { app: SOCIAL_APP_NAME, label: violationName(label) }),
        post,
      );
      socialUnread++;
      log(
        "social_post",
        { postId: post.id, kind: post.record.kind, witnesses, reach: post.reach },
        postSpan(post),
      );
    });
  /** After each frame of play: a post that is due (one a frame), and one render of the shots. */
  const afterViolations = (now: number) => {
    const due = postsDue.take(now);
    if (due) publishPost(due.post, due.witnesses);
    witnessShot.gate.tick();
  };
  // Posts in people's own words when the on-device AI is on (templates otherwise).
  const SOCIAL_VOICE = {
    post: "あなたは東京で暮らす一般の人で、SNS に投稿します。いま目の前で見た危ない運転について、日本語の口語で 1〜2 文だけ書いてください。ナンバーや個人を特定できる情報、ハッシュタグは書かないこと。",
    reply:
      "あなたは SNS の返信欄に書き込む一般の利用者です。元の投稿への反応を日本語で 30 字以内、1 文だけ書いてください。批判はよいが、差別・脅迫・個人攻撃・誹謗中傷は書かないこと。",
    quote:
      "あなたは SNS で投稿を引用して一言添える一般の利用者です。日本語で 30 字以内、1 文だけ。差別・脅迫・個人攻撃は書かないこと。",
  } as const;
  social.writer = async (role, post, seed) => {
    if (brain.status !== "ready") return null;
    // After the photos being drawn or developed (this post's too): the model shares the GPU.
    await witnessShot.idle();
    const c = post.record.context;
    const facts =
      role === "post"
        ? `見た場所: ${c?.place ?? "都内"}。見たこと: ${post.record.label}${c?.detail ? `（${c.detail}）` : ""}。`
        : `元の投稿: ${post.text}`;
    const text = await brain.reply(-3000 - post.id * 20 - seed, SOCIAL_VOICE[role], facts, () => undefined);
    return text?.trim() || null;
  };
  let socialUnread = 0;
  const viralShown = new Map<SocialPost, number>();
  const socialApp = new SocialApp($("#social-app"), social, () => env.now().getTime());
  appTile($("#social-open"));
  socialApp.playVideo = (id) => playPostVideo(id);
  const showSocial = (shown: boolean) => {
    $("#phone-home").hidden = shown;
    $("#phone-social").hidden = !shown;
    if (!shown) return;
    socialUnread = 0;
    socialApp.open();
    refreshSocial();
  };
  const refreshSocial = () => {
    $("#social-badge").hidden = socialUnread === 0;
    $("#social-badge").textContent = String(socialUnread);
    if ($("#phone-social").hidden) return;
    socialApp.refresh();
  };
  $("#social-open").addEventListener("click", () => showSocial(true));
  // The home indicator: back to the phone's home screen (each screen of the app has its own ←).
  $("#social-back").addEventListener("click", () => showSocial(false));
  /** Posts spread with game time; the police trace the car from clips that spread wide. */
  const updateSocial = () => {
    // People post at a human pace: the feed converts real seconds by how fast the clock runs.
    social.timeScale = env.timeMode === "real" ? 1 : GAME_TIME_SCALE;
    const noticed = perf.time("social.update", () => social.update(env.now().getTime()));
    for (const p of noticed) {
      // ゴッドモード: a clip that spreads does not bring the police.
      if (p.record.status !== "uncaught" || godMode.on) continue;
      law.notice(p.record, "sns");
      notify("police", () => i18n.t("notify.traced"));
      log("social_reported", { postId: p.id, kind: p.record.kind, reposts: p.reposts }, postSpan(p));
    }
    for (const p of social.posts) {
      const step = p.reposts >= 10000 ? 10000 : p.reposts >= 1000 ? 1000 : 0;
      if (step > (viralShown.get(p) ?? 0)) {
        viralShown.set(p, step);
        const counts = { reposts: formatCount(p.reposts), likes: formatCount(p.likes) };
        notify("social", () => i18n.t("notify.viral", counts), p);
      }
    }
    refreshSocial();
  };

  // ---------- 巡回中のパトカー ----------
  /**
   * Units on patrol around the player (up to three): 白黒のパトカー, 白バイ and 覆面パトカー.
   * `police` is the one dealing with the player now (pursuing or ticketing), else the nearest.
   */
  const patrols: PolicePatrol[] = [];
  let police: PolicePatrol | null = null;
  let policeDueAt = gameNow() + PATROL_FIRST_MS;
  const patrolKind = (): PatrolKind => drawPatrolKind(Math.random());
  /**
   * The loudspeaker on the patrol car: from the car with the on-device voice, else only its level.
   * The on-device engine uses the player's language, including the translated loudspeaker line.
   * speechSynthesis is used when on-device speech is disabled.
   */
  const policeSay = (key: i18n.MessageKey) =>
    officerSay(key, undefined, police?.car.object ?? null, "loudspeaker");
  /**
   * An officer's line: from the loudspeaker or from the officer at the window. The on-device voice
   * speaks the translated line in the player's language.
   */
  const officerSay = (
    key: i18n.MessageKey,
    params: i18n.Params | undefined,
    from: Object3D | null,
    style: "loudspeaker" | "voice",
  ) => {
    const hasSpatialVoice = voice.enabled && from !== null;
    if (hasSpatialVoice) {
      voice.speak(i18n.t(key, params), audio.spatial.voiceFrom(from, style), i18n.getLocale(), "yamato");
      const isJapanese = i18n.getLocale() === "ja";
      const isShownElsewhere = style === "voice";
      if (!isJapanese && !isShownElsewhere)
        toast(i18n.t("police.said", { line: i18n.t(key, params) }), "#ff6b6b");
      return;
    }
    if (audio.muted) return;
    const u = localUtterance(i18n.t(key, params));
    if (!u) return;
    u.rate = SPEECH_FALLBACK.rate;
    u.pitch = SPEECH_FALLBACK.pitch;
    // speechSynthesis cannot be routed through WebAudio: only its volume follows the distance.
    u.volume = from ? audio.spatial.loudnessAt(from.position, style) : 1;
    speechSynthesis.speak(u);
  };
  const startPursuit = () => {
    social.note("pursuit", env.now().getTime());
    // The chip is begin's to show. Why not here too: begin starts nothing during a stop (an unmarked car's
    // tail ending then), and the chip stayed on after it.
    policeSay("police.callStop");
    // Pulling over is the driver's to do: the self-driving hands the car back.
    if (autopilot) stopAutopilot(i18n.t("toast.autopilotOff"));
    if (police) pursuitDirector.begin(police);
    const seen = police?.seen ?? [];
    log(
      "patrol_pursuit",
      { unitKind: police?.kind ?? null, violationIds: seen.flatMap((r) => (r.id ? [r.id] : [])) },
      violationSpan(seen.at(-1) ?? {}),
    );
  };
  /** The roadside stop's ticket (pursuitDirector.ts): taken, it calls `onAccept`. */
  let ticketTaken: (() => void) | null = null;
  const openTicket = (records?: ViolationRecord[], onAccept?: () => void) => {
    const seen = records ?? [...(police?.seen ?? [])];
    if (seen.length === 0) return;
    ticketTaken = onAccept ?? null;
    const isRed = seen.some((r) => r.fine === null);
    i18n.setI18nText($("#ticket-intro"), "ticket.intro");
    $("#ticket-form-container").replaceChildren(renderTicket({ violations: seen }));
    i18n.setI18nText($("#ticket-note"), isRed ? "ticket.noteRed" : "ticket.noteBlue");
    $<HTMLDialogElement>("#ticket-dialog").showModal();
  };
  // At the roadside the ticket is taken, not waved away (Esc): the stop goes on from it.
  $("#ticket-dialog").addEventListener("cancel", (e) => {
    if (ticketTaken) e.preventDefault();
  });
  $("#ticket-accept").addEventListener("click", () => {
    const taken = ticketTaken;
    if (taken) {
      ticketTaken = null;
      $<HTMLDialogElement>("#ticket-dialog").close();
      taken();
      return;
    }
    const p = police;
    if (p) {
      for (const r of p.seen) {
        // Stamped already when committed (book): the ticket does not stamp it again.
        law.cite(r, "patrol");
      }
      log("patrol_ticket", {
        unitKind: p.kind,
        kinds: p.seen.map((r) => r.kind),
        violationIds: p.seen.flatMap((r) => (r.id ? [r.id] : [])),
        totalPoints: law.state.points,
      });
      const tw = taxiWorld();
      if (tw) p.release(tw, vehicle.position());
    }
    $("#pursuit-chip").hidden = true;
    $<HTMLDialogElement>("#ticket-dialog").close();
  });
  const updatePolice = (dt: number, now: number) => {
    const tw = taxiWorld();
    if (!tw || !roadGraph) return;
    const focus = focusPos();
    if (patrols.length < MAX_PATROLS && now > policeDueAt) {
      const alongStreet = mode === "car" && Math.random() < ONCOMING_SHARE;
      spawnPatrol(patrolKind(), focus, alongStreet ? headingVector(vehicle.quaternion()) : undefined);
      policeDueAt = now + PATROL_EVERY_MS;
    }
    // Out of the area: it goes off duty here and another comes by later. A unit sent off after a
    // stop that is still beside the car 8 s later (blocked behind it, no way out) goes off duty once
    // out of view, or after 20 s whatever: it must not stand there into the next pursuit.
    const isLingering = (u: PolicePatrol) =>
      u.releasedAt !== null &&
      now - u.releasedAt > LINGER.afterMs &&
      u.position.distanceTo(focus) < LINGER.nearM &&
      (!isSeen(u.position) || now - u.releasedAt > LINGER.maxMs);
    const isOffDuty = (u: PolicePatrol) =>
      u.state !== "pursuing" &&
      u.state !== "ticketing" &&
      (u.routeUnavailable || u.position.distanceTo(focus) > OFF_DUTY_M || isLingering(u));
    for (const unit of patrols.filter(isOffDuty)) {
      unit.dispose();
      patrols.splice(patrols.indexOf(unit), 1);
      if (police === unit) police = null;
    }
    for (const unit of patrols) updatePatrol(unit, tw, dt, now);
    // A unit passing close by is seen (an unmarked car only once its lights are on).
    for (const unit of patrols) {
      const isSeen =
        unit.position.distanceTo(focus) < 50 && (unit.kind !== "unmarked" || unit.state === "pursuing");
      if (isSeen) social.note(unit.kind, env.now().getTime());
    }
    // The one the player deals with: pursuing or ticketing, else the nearest.
    const engaged = patrols.find((u) => u.state === "pursuing" || u.state === "ticketing");
    police =
      engaged ??
      patrols.toSorted((a, b) => a.position.distanceTo(focus) - b.position.distanceTo(focus))[0] ??
      null;
  };
  const updatePatrol = (
    p: PolicePatrol,
    tw: NonNullable<ReturnType<typeof taxiWorld>>,
    dt: number,
    now: number,
  ) => {
    tw.obstacles = tw.obstacles.filter((o) => o.distanceTo(p.position) > 1);
    const geo = frame.toGeodetic(p.position);
    applyRoadSurface(p.car);
    const ground = {
      hasCollider: terrain.hasColliderAt(geo.lat, geo.lon),
      night: env.nightFactor > LAMPS_NIGHT,
    };
    const event = p.update(
      dt,
      tw,
      ground,
      { position: vehicle.position(), speed: vehicle.forwardSpeed() },
      now,
      pursuitDirector.story !== null,
    );
    // サイレン while chasing with the red lights on (not while writing the ticket).
    audio.spatial.siren(p, p.state === "pursuing" && p.lightsOn, p.car.object, "police");
    // Whoever is on the car now is the one the ticket, the callouts and the escape are about.
    const isEngaged = p.state === "pursuing" || p.state === "ticketing" || event === "lost";
    if (isEngaged) police = p;
    if (event === "pursuit") {
      police = p;
      startPursuit();
    } else if (event === "callout" && p.managed) pursuitDirector.callout(p);
    else if (event === "callout") policeSay("police.callStopShort");
    else if (event === "ticket") openTicket();
    else if (event === "lost") {
      // The plate was read: a notice to appear comes by post. Fleeing a stop made because the
      // driver had no valid licence is itself an offence (第67条第1項・第119条第1項第13号).
      if (p.seen.some((r) => r.kind === "unlicensed")) {
        const fled = law.commit(
          VIOLATIONS.ignoredStop,
          now,
          0,
          violationContext(inJapanese("violationDetail.fled")),
        );
        if (fled) {
          p.seen.push(fled);
          stamps.stamp(STAMP_WORDS.violation, shortLabel(fled.label), false, stampReading(fled.label));
        }
      }
      for (const r of p.seen) law.notice(r, "patrol");
      const lostIds = p.seen.flatMap((r) => (r.id ? [r.id] : []));
      p.seen.length = 0;
      $("#pursuit-chip").hidden = true;
      const escaped = ESCAPED_KEY[p.kind];
      notify("police", () => i18n.t(escaped));
      log("patrol_lost", { unitKind: p.kind, violationIds: lostIds });
    }
  };
  const isSurfaceStreet = (seg: Segment) => usesGroundSurface(seg.line);
  // ---------- 追跡とその後（pursuitDirector.ts・pursuitScene.ts） ----------
  const pursuitScene = new PursuitScene(scene, $("#hud"));
  i18n.onLocaleChange(() => pursuitScene.relabel());
  /** The driver's accelerator this frame (pressed while boxed in tells that from stopping). */
  let playerThrottle = 0;
  /** How far (m) from the car the street a pull-over is judged on may lie. */
  const STOP_SITE_REACH_M = 15;
  /** The night factor past which the pursuit is at night (the helicopter's searchlight, the 検問's lamps). */
  const PURSUIT_NIGHT_FACTOR = 0.35;
  /** The police radio's line through speechSynthesis (no spatial voice): a little quicker and quieter. */
  const RADIO_FALLBACK = { rate: 1.1, volume: 0.6 } as const;
  /** Where the car stands, for judging a pull-over (第44条's places, the kerb, the lane). */
  const stopSite = (): StopSite => {
    const p = vehicle.position();
    const hit = roadGraph?.nearest(p, STOP_SITE_REACH_M, isSurfaceStreet) ?? null;
    const none = { junction: false, crossing: false, noStopping: false, kerbGap: Infinity, rightLane: false };
    if (!hit) return none;
    const { junction, crossing, posted } = noStoppingAt(hit);
    const fwd = headingVector(vehicle.quaternion());
    const sgn = fwd.dot(hit.dir) >= 0 ? 1 : -1;
    const travel = hit.dir.clone().multiplyScalar(sgn);
    // The kerb: PLATEAU paving where it comes first, else the carriageway's edge (the section's,
    // carriagewayWidth). Why not the GSI 幅員's edge: where it includes the pavement, a car 3 m
    // from the paint would have read as tucked in to the kerb.
    const paved = kerbLeft(p, travel, hit.seg.line.width / 2 + 1, (x, z) => pavements.contains(x, z));
    const edge = carriagewayWidth(hit.seg) / 2 - hit.lateral * sgn;
    const kerbGap = Math.max(0, Math.min(paved, edge) - 0.92);
    const lane = laneOfOffset(hit.seg, hit.lateral * sgn);
    return { junction, crossing, noStopping: posted, kerbGap, rightLane: hit.seg.lanes >= 2 && lane > 0 };
  };
  /**
   * Nothing a car put at `p` would land on within `radius` m (horizontally): the other police units,
   * the traffic, the player's car and the taxi. Units are teleported only onto such spots: two
   * physics cars put into one another end up stacked.
   */
  const isSpotClear = (p: Vector3, radius: number, except?: PolicePatrol): boolean => {
    const isNear = (q: Vector3) => Math.hypot(q.x - p.x, q.z - p.z) < radius;
    if (patrols.some((u) => u !== except && isNear(u.position))) return false;
    if (traffic.positions().some(isNear)) return false;
    if (isNear(vehicle.position())) return false;
    return !(taxi && isNear(taxi.position));
  };
  /** A unit of `kind` on a street 250–450 m from `near`, on a clear spot (a few tries), or null. */
  const spawnPatrol = (kind: PatrolKind, near: Vector3, forward?: Vector3): PolicePatrol | null => {
    const tw = taxiWorld();
    if (!tw || !roadGraph) return null;
    for (let attempt = 0; attempt < SPAWN_TRIES; attempt++) {
      const unit = new PolicePatrol(scene, world, (x, z) => groundY(x, z), gameNow, kind);
      // Disposed in the same frame, before the physics steps, when the spot is taken.
      const isPlaced =
        unit.spawn(roadGraph, tw, near, attempt === 0 ? forward : undefined) &&
        isSpotClear(unit.position, SPAWN_CLEAR_M, unit);
      if (isPlaced) {
        patrols.push(unit);
        return unit;
      }
      unit.dispose();
    }
    return null;
  };
  /** A moment of the chase for Y (not a booked record: fleeing an ordinary stop is not an offence). */
  const chaseMoment = (label: i18n.MessageKey = "social.chaseLabel"): ViolationRecord => ({
    ...VIOLATIONS.ignoredStop,
    label: inJapanese(label),
    at: gameNow(),
    session: SESSION,
    status: "caught",
    context: violationContext(),
  });
  /** The moment's replay at the window: the ±5 s around it, closing back to the conversation. */
  const showClip = (r: ViolationRecord, onDone: () => void): boolean => {
    const isInBuffer = r.session === SESSION && r.at >= recorder.start && r.at <= recorder.end;
    if (isInBuffer) startReplay(Math.max(recorder.start, r.at - CLIP_BEFORE_MS));
    else if (r.replay) playClip(r);
    const current = replay;
    if (!current) return false;
    if (isInBuffer) current.stopAt = r.at + CLIP_AFTER_MS;
    current.onClose = onDone;
    return true;
  };
  const pursuitDirector = new PursuitDirector({
    scene: pursuitScene,
    player: () => ({
      position: vehicle.position(),
      quat: vehicle.quaternion(),
      yaw: vehicle.yaw(),
      forward: headingVector(vehicle.quaternion()),
      speedKmh: vehicle.speedKmh(),
      throttle: playerThrottle,
    }),
    limit: () => currentLimit,
    othersNear: (p, r) =>
      pedestrians.list.filter((q) => q.object.position.distanceTo(p) < r).length +
      traffic.positions().filter((q) => q.distanceTo(p) < r).length,
    groundAt: (x, z) => groundY(x, z),
    sight: (from, to) => lineOfSight(from, to),
    night: () => env.nightFactor > PURSUIT_NIGHT_FACTOR,
    month: () => tokyoDate(env.now()).m,
    place: () => [wardName === "—" ? "" : wardName, townName].filter(Boolean).join(" "),
    graph: () => roadGraph,
    driveWorld: () => taxiWorld(),
    units: () => patrols,
    spawnUnit: spawnPatrol,
    isClear: (p, radius, except) => isSpotClear(p, radius, except),
    stopPost: (phase) => {
      const at = env.now().getTime();
      const carPos = vehicle.position();
      const moment = chaseMoment("social.stopLabel");
      const night = env.nightFactor > 0.5;
      const post = social.postStop(phase, moment, witnessesAround(carPos), at, night);
      if (!post) return false;
      // Those who can see it get their phones out (the poster among them).
      witnessPhones.react(moment, post, carPos);
      notify("social", () => i18n.t("notify.stopPosted", { app: SOCIAL_APP_NAME }), post);
      socialUnread++;
      log("social_stop_post", { postId: post.id, phase, reach: post.reach }, pursuitDirector.stop?.span);
      return true;
    },
    assist: () => controls.assist,
    now: gameNow,
    leftSignalAgo: () => gameNow() - indicatorSeen.left,
    hazards: () => controls.hazard,
    setSignalLeft: () => controls.holdSignal("left"),
    setHazards: (on) => (controls.hazard = on),
    stopSite,
    law,
    book: (v, detail, incidentKmh) => book(v, gameNow(), 0, detail, { byPatrol: true, incidentKmh }),
    notify: (kind, text) => notify(kind, text),
    toast,
    stamp: (title, text, big) => stamps.stamp(title, shortLabel(text), big),
    say: officerSay,
    radioVoice: (key, params) => {
      if (audio.muted) return;
      if (voice.enabled) {
        voice.speak(
          i18n.t(key, params),
          audio.spatial.voiceFrom(vehicle.object, "loudspeaker"),
          i18n.getLocale(),
          "yamato",
        );
        return;
      }
      const u = localUtterance(i18n.t(key, params));
      if (!u) return;
      u.rate = RADIO_FALLBACK.rate;
      u.volume = RADIO_FALLBACK.volume;
      speechSynthesis.speak(u);
    },
    rotor: (on, anchor) => audio.spatial.siren(pursuitScene.heli, on, anchor, "rotor"),
    social: (event, stage) => {
      const at = env.now().getTime();
      if (event === "manhunt" || event === "heli" || event === "checkpoint") {
        social.note(event, at);
        return true;
      }
      if (event === "identified") return social.identified(at) !== null;
      const post = social.postChase(
        stage === 3 ? 3 : 2,
        chaseMoment(),
        witnessesAround(vehicle.position()),
        at,
      );
      if (!post) return false;
      notify("social", () => i18n.t("notify.chasePosted", { app: SOCIAL_APP_NAME }), post);
      socialUnread++;
      return true;
    },
    posts: () => social.posts.slice(0, 3).map((p) => ({ name: p.author, handle: p.handle, text: p.text })),
    tv: (b) => naviTv.setBreaking(b),
    navAlert: (a) => (nav.alert = a),
    chip: (on) => ($("#pursuit-chip").hidden = !on),
    openTicket: (records, onAccept) => openTicket(records, onAccept),
    showClip,
    hitAndRunPending: () => emergency.chasing,
    endHitAndRunChase: () => emergency.cancelPursuit(),
    endDay: () => endDay(),
    arrestScreen: (why) => showArrest(why),
    decideSanction: (points) => decideSanction(points, prior),
    keyOf: (action) => keyOf(action),
  });
  /**
   * The police are dealing with the player (pursuitEscalation.isEnforcing): 移動, 復帰, getting
   * out, タイトルへ and the day's end at home wait.
   */
  const enforcing = () =>
    isEnforcing({
      unitEngaged: patrols.some((u) => u.state === "pursuing" || u.state === "ticketing"),
      pursuitBusy: pursuitDirector.busy,
      ticketOpen: $<HTMLDialogElement>("#ticket-dialog").open,
      arrestShown: !$("#suspended").hidden,
      hitAndRunChase: emergency.chasing,
    });
  isEnforcingNow = enforcing;
  /**
   * Where the car stands, for parking: 駐停車禁止 (道路交通法 第44条: within 5 m of a junction's
   * side edge or of a crosswalk, or a JARTIC 駐停車禁止 section), 駐車禁止 (JARTIC section in force),
   * or null where parking on the street is not prohibited.
   */
  /** The 駐停車禁止 of 第44条 where the car is: a junction, a crosswalk, a posted section. */
  const noStoppingAt = (hit: { seg: Segment; s: number }) => {
    const clock = gameClockNow();
    const inForce = (code: number) => hit.seg.rules.some((r) => r.code === code && isInForce(r, clock));
    const junction = [hit.seg.from, hit.seg.to].some((node) => {
      const ids = roadGraph?.nodes.get(node) ?? [];
      if (ids.length < 3) return false;
      const sideEdge = Math.max(...ids.map((id) => roadGraph?.segments[id].line.width ?? 0)) / 2;
      const fromNode = node === hit.seg.from ? hit.s : hit.seg.length - hit.s;
      return fromNode < sideEdge + NO_STOPPING_M;
    });
    const crossing = (roadApplied?.crossings ?? []).some(
      (c) => c.seg === hit.seg && Math.abs(c.s - hit.s) < CROSSWALK_HALF_M + NO_STOPPING_M,
    );
    return { junction, crossing, posted: inForce(JARTIC.noStopping), inForce };
  };
  const parkingPlace = (hit: { seg: Segment; s: number }): "noStopping" | "noParking" | null => {
    const { junction, crossing, posted, inForce } = noStoppingAt(hit);
    if (junction || crossing || posted) return "noStopping";
    // 消火栓 within 5 m (第45条第1項第5号).
    const isNearHydrant = furniture.nearHydrant(vehicle.position());
    return inForce(JARTIC.noParking) || isNearHydrant ? "noParking" : null;
  };
  const parkingDialog = $<HTMLDialogElement>("#parking-dialog");
  // The choice cannot be skipped with Esc: the sticker stays until one is made.
  parkingDialog.addEventListener("cancel", (e) => e.preventDefault());
  const openParkingDialog = (v: Violation) => {
    i18n.bindText($("#parking-detail"), () =>
      i18n.t("parking.detail", {
        label: violationName(v.label),
        article: lawRef(v.article),
        fine: formatNumber(v.fine ?? 0),
        points: v.points,
      }),
    );
    parkingDialog.showModal();
  };
  $("#parking-appear").addEventListener("click", () => {
    if (pendingParking) book(pendingParking, gameNow(), 0);
    pendingParking = null;
    parkingDialog.close();
  });
  $("#parking-owner").addEventListener("click", () => {
    if (pendingParking) {
      const order = law.chargeOwner(pendingParking, gameNow());
      stamps.stamp(
        STAMP_WORDS.parkingFine,
        `${(order.fine ?? 0).toLocaleString()}${STAMP_WORDS.yen}`,
        false,
        inPlayersWords("stamp.reading.parkingFine", { fine: formatNumber(order.fine ?? 0) }),
      );
      toast(i18n.t("toast.ownerOrder", { fine: formatNumber(order.fine ?? 0) }), "#ffd400");
      // 警視庁の処分基準: 普通自動車・前歴なしは 6 か月以内の納付命令 3 回で最長 20 日、4 回 30 日、5 回以上 40 日。
      if (law.ownerOrders >= 3) {
        const days = law.ownerOrders >= 5 ? 40 : law.ownerOrders === 4 ? 30 : 20;
        toast(i18n.t("toast.ownerOrderLimit", { n: law.ownerOrders, days }), "#ff6b6b");
      }
    }
    pendingParking = null;
    parkingDialog.close();
  });
  // ---------- 自動運転モード（自車） ----------
  /** A street 600–1,200 m away to cruise to when there is no mission. */
  const cruiseTarget = (): Vector3 | null => {
    if (!roadGraph) return null;
    const here = vehicle.position();
    const far = roadGraph.segments.filter((seg) => {
      if (!isDrivable(seg.line, "autopilot") || seg.line.width < 5.5 || seg.closed) return false;
      const d = roadGraph?.sample(seg, seg.length / 2).pos.distanceTo(here) ?? 0;
      return d > 600 && d < 1200;
    });
    const seg = far[Math.floor(Math.random() * far.length)];
    return seg && roadGraph ? roadGraph.sample(seg, seg.length / 2).pos.clone() : null;
  };
  /**
   * `to`: a place to drive to (the dev hook debug.expressway.route), else the mission or a cruise.
   * The first route comes from the route worker while the car holds the brake, unless `planNow`
   * (the dev hooks): their callers (drive-deck, street-drive, bicycles) read "started" as "has a
   * route" and take the route at once, which an answer before the reply cannot give. Re-plans on
   * the way go through the worker either way (taxiWorld's planner).
   */
  const startAutopilot = (to?: Vector3, planNow = false) => {
    if (mode !== "car") return toast(i18n.t("toast.autopilotCarOnly"));
    const tw = taxiWorld();
    if (!tw) return toast(i18n.t("toast.roadsLoading"));
    const mission = to ?? (missions.current ? field.localPosition(missions.current.target) : null);
    const target = mission ?? cruiseTarget();
    if (!target) return toast(i18n.t("toast.noDestination"));
    const driver = new AutoDriver();
    driver.place(vehicle.position(), vehicle.yaw());
    const announce = () => {
      toast(i18n.t(mission ? "toast.autopilotToTarget" : "toast.autopilotCruise"), "#3cd17a");
      log("autopilot_on", { cruising: !mission, routeM: Math.round(driver.route?.length ?? 0) });
    };
    if (planNow) {
      if (!driver.plan({ ...tw, planner: undefined }, target)) return toast(i18n.t("toast.noRoute"));
      autopilot = {
        driver,
        cruising: !mission,
        input: { throttle: 0, brake: 0, steer: 0, handbrake: false },
      };
      $("#autopilot-chip").hidden = false;
      announce();
      return;
    }
    const ap = {
      driver,
      cruising: !mission,
      input: { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true },
    };
    autopilot = ap;
    $("#autopilot-chip").hidden = false;
    void driver.planAsync(tw, target).then((planned) => {
      const isCurrent = autopilot === ap && planned !== null;
      if (!isCurrent) return;
      const hasRoute = planned === true;
      if (!hasRoute) return stopAutopilot(i18n.t("toast.noRoute"));
      announce();
    });
  };
  const stopAutopilot = (message: string) => {
    if (!autopilot) return;
    autopilot.driver.cancelPlanning();
    autopilot = null;
    vehicle.lightOverride = null;
    $("#autopilot-chip").hidden = true;
    toast(message, "#3cd17a");
    log("autopilot_off", {});
  };
  /** Seconds the autopilot's car has stood (game time), and whether that stand was logged. */
  let autopilotStillS = 0;
  let isAutopilotStillLogged = false;
  const STILL_LOG_S = 3;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  /** autopilot_stop_trace: what the driver saw and the vehicle just ahead (logEvents.ts). */
  const traceAutopilot = (phase: "still" | "movedOff" | "accident", driver: AutoDriver) => {
    const pos = vehicle.position();
    const yaw = vehicle.yaw();
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    let ahead: { along: number; across: number; speedMs: number; headingDeg: number; kind: string } | null =
      null;
    for (const o of taxiWorld()?.vehicles ?? []) {
      const dx = o.position.x - pos.x;
      const dz = o.position.z - pos.z;
      const along = dx * fx + dz * fz;
      const across = dx * fz - dz * fx;
      const isAhead = along > 1 && along < 30 && Math.abs(across) < 3;
      if (!isAhead || (ahead && ahead.along <= along)) continue;
      const turn = o.heading === undefined ? 0 : ((o.heading - yaw + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      ahead = {
        along: round2(along),
        across: round2(across),
        speedMs: round2(o.speed ?? 0),
        headingDeg: Math.round((turn * 180) / Math.PI),
        kind: o.kind,
      };
    }
    const w = driver.why;
    const finite = (v: number | null) => (v === null || !Number.isFinite(v) ? null : round2(v));
    const why = w && {
      ...w,
      want: round2(w.want),
      cruise: round2(w.cruise),
      block: finite(w.block),
      stop: w.stop && { ...w.stop, dist: round2(w.stop.dist) },
      front: w.front && {
        ...w.front,
        gap: round2(w.front.gap),
        along: round2(w.front.along),
        stoppedFor: finite(w.front.stoppedFor),
      },
      follow: finite(w.follow),
      junction: finite(w.junction),
      merge: finite(w.merge),
    };
    const g = frame.toGeodetic(pos);
    log("autopilot_stop_trace", {
      phase,
      stillS: round2(autopilotStillS),
      gameMs: Math.round(gameNow()),
      mode: driver.modeKind,
      lostWhy: driver.lostWhy,
      lat: Number(g.lat.toFixed(6)),
      lon: Number(g.lon.toFixed(6)),
      speedMs: round2(vehicle.forwardSpeed()),
      why,
      ahead,
    });
  };
  /** The car in front of the last logged pick (autopilot_front_pick): undefined before any. */
  let lastPickedKey: object | null | undefined;
  const FRONT_PICK_LISTED = 8;
  /**
   * autopilot_front_pick: on a fresh pick that changed the car in front, or at an accident the last
   * pick however old. Why only on a change and not every look: a look is every frame, and the
   * question is when a vehicle became, or did not become, the one followed.
   */
  const traceFrontPick = (phase: "changed" | "accident", driver: AutoDriver) => {
    // Decided on the pick's tick and key first. Why not read frontPick for it: the getter builds the
    // log's form, and this runs on every update while a line is written only on a change.
    const tick = driver.frontPickTick;
    if (tick === null) return;
    const staleTicks = driver.ticks - tick;
    if (phase === "changed") {
      const isStale = staleTicks > 0;
      const isSame = driver.frontPickKey === lastPickedKey;
      if (isStale || isSame) return;
    }
    const pick = driver.frontPick;
    if (!pick) return;
    lastPickedKey = pick.picked;
    const refOf = logRefOrNull;
    const finite = (v: number) => (Number.isFinite(v) ? round2(v) : null);
    const g = frame.toGeodetic(vehicle.position());
    log("autopilot_front_pick", {
      phase,
      gameMs: Math.round(gameNow()),
      staleTicks,
      mode: driver.modeKind,
      lostWhy: driver.lostWhy,
      lat: Number(g.lat.toFixed(6)),
      lon: Number(g.lon.toFixed(6)),
      speedMs: round2(vehicle.forwardSpeed()),
      pathOffM: round2(driver.pathOffM),
      ownM: round2(pick.own),
      bandM: round2(pick.band),
      // To 0.001 per metre: 0.01 is 0.6 m across at 60 m on, where a car is taken in or not.
      slantPerM: round3(pick.slant),
      headingSlantPerM: round3(pick.headingSlant),
      driftPerM: round3(pick.drift),
      pickedRef: refOf(pick.picked),
      candidates: pick.candidates.slice(0, FRONT_PICK_LISTED).map((c) => ({
        ref: refOf(c.key),
        source: c.source,
        kind: c.kind,
        aheadM: round2(c.ahead),
        lateralM: round2(c.lateral),
        fromOwnM: round2(c.fromOwn),
        straightM: round2(c.straight),
        stoppedForS: finite(c.stoppedFor),
        picked: c.picked,
      })),
      dropped: pick.dropped.slice(0, FRONT_PICK_LISTED).map((d) => ({
        ref: refOf(d.key),
        source: d.source,
        aheadM: round2(d.ahead),
        acrossM: round2(d.across),
        why: d.why,
      })),
    });
  };
  /** Logs a stand of the autopilot's car once it is long, and its moving off after it. */
  const noteAutopilotStill = (dt: number, driver: AutoDriver) => {
    const isStill = Math.abs(vehicle.forwardSpeed()) < 0.3;
    if (isStill) {
      autopilotStillS += dt;
      const isLong = autopilotStillS >= STILL_LOG_S;
      if (isLong && !isAutopilotStillLogged) traceAutopilot("still", driver);
      isAutopilotStillLogged ||= isLong;
      return;
    }
    const isMoving = Math.abs(vehicle.forwardSpeed()) > 1;
    if (!isMoving) return;
    if (isAutopilotStillLogged) traceAutopilot("movedOff", driver);
    autopilotStillS = 0;
    isAutopilotStillLogged = false;
  };
  /** The autopilot's riderPassChanges last logged (autopilot_rider_pass), and its driver. */
  let loggedRiderPass: { driver: AutoDriver; changes: number } | null = null;
  /**
   * autopilot_rider_pass when the autopilot's decision on a rider at the left edge changes (PR A1's
   * AutoDriver.riderPass; the driver does not know whose it is, as with frontPick).
   */
  const traceRiderPass = (driver: AutoDriver) => {
    const isSame = loggedRiderPass?.driver === driver && loggedRiderPass.changes === driver.riderPassChanges;
    if (isSame || (loggedRiderPass?.driver !== driver && driver.riderPassChanges === 0)) return;
    loggedRiderPass = { driver, changes: driver.riderPassChanges };
    const note = driver.riderPass;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    log("autopilot_rider_pass", {
      action: note?.action ?? "none",
      reason: note?.reason ?? null,
      gapM: note ? r2(note.gapM) : null,
      shiftM: note ? r2(note.shiftM) : null,
      capKmh: note?.capKmh ?? null,
      beside: note?.beside ?? false,
    });
  };
  const updateAutopilot = (dt: number) => {
    const ap = autopilot;
    if (!ap || mode !== "car") return;
    const tw = taxiWorld();
    if (!tw) return;
    // The driver leaves its own car out of what it sees (anything within 1 m of itself).
    const pose = { position: vehicle.position(), yaw: vehicle.yaw(), speed: vehicle.forwardSpeed() };
    const wasLost = ap.driver.lostWhy !== null;
    const { input, done, gaveUp } = ap.driver.update(dt, tw, pose);
    noteAutopilotStill(dt, ap.driver);
    traceFrontPick("changed", ap.driver);
    traceRiderPass(ap.driver);
    const lost = ap.driver.lostAt;
    const isNewlyLost = !wasLost && ap.driver.lostWhy !== null && lost !== null;
    if (isNewlyLost) {
      const g = frame.toGeodetic(vehicle.position());
      warn("autopilot_lost_lane", {
        why: ap.driver.lostWhy ?? "",
        lat: Number(g.lat.toFixed(6)),
        lon: Number(g.lon.toFixed(6)),
        gameMs: Math.round(gameNow()),
        segId: lost.segId,
        lane: lost.lane,
        lanes: lost.lanes,
        offM: round2(lost.off),
        yawErrorDeg: Math.round(lost.yawErrorDeg),
        speedMs: round2(lost.speed),
        onPavement: lost.isOnPavement,
        offPath: lost.isOff,
        misaligned: lost.isMisaligned,
      });
    }
    ap.input = input;
    vehicle.lightOverride = {
      brake: ap.driver.braking,
      left: ap.driver.signal === "left",
      right: ap.driver.signal === "right",
      reverse: ap.driver.reversing,
    };
    // Stuck after every go, or blocked where it may not pass: the driver takes the car back.
    if (gaveUp) {
      log("autopilot_gave_up", { why: gaveUp });
      return stopAutopilot(i18n.t(gaveUp === "stuck" ? "toast.autopilotStuck" : "toast.autopilotBlocked"));
    }
    if (!done) return;
    if (ap.cruising) {
      const next = cruiseTarget();
      const hasNext = next !== null;
      if (hasNext) {
        void ap.driver.planAsync(tw, next).then((planned) => {
          const failed = autopilot === ap && planned === false;
          if (failed) stopAutopilot(i18n.t("toast.autopilotArrived"));
        });
        return;
      }
    }
    stopAutopilot(i18n.t("toast.autopilotArrived"));
  };

  // ---------- 自動運転タクシー ----------
  /** `label` for the app's list (with the distance), `name` for the messages and the meter. */
  type TaxiDest = { name: string; label: string; lat: number; lon: number };
  let taxiDests: TaxiDest[] = [];
  let taxiArrivedAt = 0;
  let taxiStatusAt = 0;
  /** The taxi app's status line, kept in the language in force while it stays on screen. */
  const taxiStatus = (text: () => string) => i18n.bindText($("#taxi-status"), text);
  /**
   * The road users outside the traffic a roadway rider looks back for before moving right (第26条の2
   * 第2項, bicycles.ts): the player's car while driven (`forward`; null: out of it), the robotaxi and
   * the patrols, each with its heading and speed (driveVehicles reads the same). Half their width too:
   * a rider yields only where stopping lets the car behind by (PR B3), and the player's car following
   * it is weighed by its own body (CAR_HALF), the others by their models'.
   * Why the heading and speed of the robotaxi and the patrols (null before PR B3): unknown counted as
   * coming on whether standing or not, and a rider with a robotaxi standing 10 m behind it never went
   * out round anyone on foot on a narrow street (it followed them at walking pace).
   */
  const riderLookBack = (carPos: Vector3, forward: Vector3 | null): RoadUser[] => {
    const users: RoadUser[] = [];
    if (forward)
      users.push({
        position: carPos,
        forward,
        half: 2.25,
        speed: Math.abs(vehicle.forwardSpeed()),
        halfWidth: CAR_HALF.x,
      });
    const forwardOf = (yaw: number) => new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    if (taxi)
      users.push({
        position: taxi.position,
        forward: forwardOf(taxi.car.yaw()),
        half: 2.25,
        speed: Math.abs(taxi.speed),
        halfWidth: CAR_HALF.x,
      });
    for (const u of patrols)
      users.push({
        position: u.car.position(),
        forward: forwardOf(u.car.yaw()),
        half: 2.47,
        speed: Math.abs(u.car.forwardSpeed()),
        halfWidth: 0.97,
      });
    return users;
  };
  // 歩行者等側方安全通過義務違反 (第18条第3項, PR L1): the player's car past a roadway rider, weighed by
  // sidePassing.ts. The autopilot's passes are weighed as the player's (every other check counts the
  // car's violations whoever drives it; deck-drive's verdict is "autopilot: no violation").
  const sidePass = new SidePassWatch();
  const watchSidePassing = (now: number, riders: Bicycles) => {
    const p = vehicle.position();
    const car = {
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: vehicle.yaw(),
      kmh: vehicle.speedKmh(),
      halfWidth: CAR_HALF.x,
    };
    for (const c of sidePass.update(now / 1000, car, roadwayRiders(riders.list()))) {
      // Only passes near enough to matter (a rider across a wide road is no 側方通過).
      const isNear = c.gapM < 3;
      if (!isNear) continue;
      const { gapM, kmh } = recordedFigures(c);
      const shiftM = Math.round(c.shiftM * 100) / 100;
      const windowS = Math.round(c.windowS * 10) / 10;
      const autopilotOn = autopilot !== null;
      log("side_pass_crossed", {
        riderId: c.riderId,
        gapM,
        kmh,
        shiftM,
        windowS,
        outcome: c.outcome,
        autopilot: autopilotOn,
      });
      const isOffence = c.outcome === "offence";
      if (!isOffence) continue;
      const detail = inJapanese("violationDetail.sidePassing", {
        gap: gapM.toFixed(2),
        kmh: kmh.toFixed(1),
      });
      // Cool-down 0: the once-per-rider 30 s is the watch's; law.commit's is per kind and would drop
      // another rider's offence in the next 8 s.
      book(VIOLATIONS.sidePassing, now, 0, detail);
    }
  };
  // What the self-driving cars see of the vehicles about (autoTraffic.ts): traffic with its speed
  // and heading, the kerbside parked cars, the player's car (parked while they are out of it), the
  // robotaxi and the patrols; each driver leaves itself out.
  const driveVehicles = (): DriveObstacle[] => {
    const list: DriveObstacle[] = [];
    const moving = (
      source: DriveSource,
      key: object,
      position: Vector3,
      speed: number,
      heading: number,
      halfLength?: number,
      halfWidth?: number,
    ) => list.push({ position, kind: "vehicle", speed, heading, halfLength, halfWidth, key, source });
    traffic.forEachCar((o, speed, kind, halfWidth) => {
      // A roadway rider (PR B1) is passed within the lane by kerbPass (AutoDriver.kerbRiders, PR A1).
      if (kind === "bicycle") {
        list.push({
          position: o.position,
          kind: "rider",
          speed,
          heading: o.rotation.y,
          halfLength: halfLengthOf(kind),
          halfWidth: RIDER_HALF_WIDTH,
          yielding: bicycles?.isYielding(o) ?? false,
          key: o,
          source: "traffic",
        });
        return;
      }
      // Its width too: the autopilot's bands are widened for a bus's (autoTraffic.ts widthBeyond).
      moving("traffic", o, o.position, speed, o.rotation.y, halfLengthOf(kind), halfWidth);
    });
    for (const p of traffic.parkedPoses()) {
      list.push({ position: p.position, kind: "parked", heading: p.yaw, key: p.key, source: "parked" });
    }
    const isDriven = mode === "car";
    if (isDriven) moving("player", vehicle, vehicle.position(), vehicle.forwardSpeed(), vehicle.yaw());
    else
      list.push({
        position: vehicle.position(),
        kind: "parked",
        heading: vehicle.yaw(),
        key: vehicle,
        source: "player",
      });
    if (taxi) moving("robotaxi", taxi, taxi.position, taxi.speed, taxi.car.yaw());
    for (const u of patrols) moving("patrol", u, u.position, u.car.forwardSpeed(), u.car.yaw());
    return list;
  };
  /**
   * The car bodies people on foot stand for and step round (Pedestrians.carBodies): the player's car
   * (driven or left standing while they are out of it), the robotaxi and the patrols by their chassis
   * colliders, and the traffic's cars standing still by their models. Why the traffic only standing:
   * it does not yet yield to people on foot, so a moving one would sweep them out of its way; one
   * stopped on a crossing at a red light is walked round instead of through.
   */
  const TRAFFIC_STANDING_MPS = 0.5;
  const walkerCarBodies = (): RiderBox[] => {
    const boxes: RiderBox[] = [];
    const ofVehicle = (v: Vehicle) => {
      const p = v.position();
      const speed = Math.abs(v.forwardSpeed());
      boxes.push({ x: p.x, z: p.z, yaw: v.yaw(), half: v.halfLength, halfWidth: v.halfWidth, speed });
    };
    ofVehicle(vehicle);
    if (taxi) ofVehicle(taxi.car);
    for (const u of patrols) ofVehicle(u.car);
    traffic.forEachCar((o, speed, kind, halfWidth) => {
      // A roadway rider is in roadwayRiders already.
      const isStandingCar = kind !== "bicycle" && Math.abs(speed) < TRAFFIC_STANDING_MPS;
      if (!isStandingCar) return;
      const half = halfLengthOf(kind);
      boxes.push({ x: o.position.x, z: o.position.z, yaw: o.rotation.y, half, halfWidth, speed: 0 });
    });
    return boxes;
  };
  pedestrians.carBodies = walkerCarBodies;
  // For a car backing up: everyone on foot, those talking and the player out of the car as well.
  traffic.people = () => {
    const people = pedestrians.obstaclePoints(true);
    return mode === "foot" ? [...people, walker.position(new Vector3())] : people;
  };
  /**
   * The vehicles outside the traffic that the single-file streets count (singleFile.ts): the player's car
   * while driven (`forward`; null: out of it, it is a car left standing), with what the autopilot holds
   * when it drives; the robotaxi and the patrols, which drive themselves.
   */
  const singleFileGuests = (carPos: Vector3, forward: Vector3 | null): SingleFileGuest[] => {
    const guests: SingleFileGuest[] = [];
    if (forward) {
      const user = autopilot?.driver.singleFile ?? null;
      guests.push({ position: carPos, forward, speed: vehicle.forwardSpeed(), user });
    }
    const selfDriven = (position: Vector3, car: Vehicle, user: SingleFileUser) => {
      const way = new Vector3(Math.sin(car.yaw()), 0, Math.cos(car.yaw()));
      guests.push({ position, forward: way, speed: car.forwardSpeed(), user });
    };
    if (taxi) selfDriven(taxi.position, taxi.car, taxi.singleFile);
    for (const u of patrols) selfDriven(u.position, u.car, u.singleFile);
    return guests;
  };
  // Buildings, poles and gantries round a pose, for the manoeuvres back onto the road.
  const driveClearance = rapierClearance(world, (x, z) => groundY(x, z));
  const taxiWorld = (): TaxiWorld | null =>
    roadGraph
      ? {
          graph: roadGraph,
          planner: syncRoutes ? undefined : routePlanner,
          control,
          turnRules: roadApplied?.turnRules ?? [],
          clock: gameClockNow(),
          // People's feet and the strollers they push (0.8 m ahead of them).
          obstacles: pedestrians.obstaclePoints(),
          walkersNear: (p: Vector3) => pedestrians.crosswalkWalkers(p, RULE_WALKERS_M),
          vehicles: driveVehicles(),
          isPavement: (x: number, z: number) => pavements.contains(x, z),
          laneUse: roadApplied?.laneUse ?? [],
          crossings: roadApplied?.crossings ?? [],
          isClear: driveClearance,
          groundAt: groundY,
          singleFile: traffic.singleFileBook,
        }
      : null;
  const fillTaxiDestinations = () => {
    const here = frame.toGeodetic(focusPos());
    const dist = (d: { lat: number; lon: number }) => haversineMeters(here.lat, here.lon, d.lat, d.lon);
    const dests: TaxiDest[] = [];
    const mission = missions.current?.target;
    const far = (name: string, at: { lat: number; lon: number }) => ({
      name,
      label: i18n.t("taxi.destWithKm", { name, km: Math.round(dist(at) / 100) / 10 }),
      lat: at.lat,
      lon: at.lon,
    });
    if (mission) {
      const name = i18n.t("taxi.destMission", { name: mission.name });
      dests.push({ name, label: name, lat: mission.lat, lon: mission.lon });
    }
    const car = frame.toGeodetic(vehicle.position());
    if (dist(car) > 150)
      dests.push({ name: i18n.t("taxi.destCar"), label: i18n.t("taxi.destCar"), lat: car.lat, lon: car.lon });
    const near = stations.filter((st) => dist(st) > 300).sort((a, b) => dist(a) - dist(b));
    for (const st of near.slice(0, 5)) dests.push(far(st.name, st));
    const spots = field
      .visibleList()
      .filter((p) => p.category !== "station" && dist(p) > 300 && dist(p) < 2500)
      .sort((a, b) => dist(a) - dist(b));
    for (const p of spots.slice(0, 4)) dests.push(far(p.name, p));
    taxiDests = dests;
    const select = $<HTMLSelectElement>("#taxi-dest");
    select.replaceChildren(
      ...dests.map((d, i) => {
        const o = document.createElement("option");
        o.value = String(i);
        o.textContent = d.label;
        return o;
      }),
    );
  };
  const showTaxiApp = (shown: boolean) => {
    $("#phone-home").hidden = shown;
    $("#phone-taxi").hidden = !shown;
    if (shown) fillTaxiDestinations();
  };
  $("#taxi-open").addEventListener("click", () => showTaxiApp(true));
  // U / タクシー: the phone out on the taxi app, and a car called at once (the app says why not, in
  // the car); the destination can still be chosen there until boarding.
  input.on("taxi", () => {
    if (!phone.open) phone.show();
    showSocial(false);
    showTaxiApp(true);
    const isCalled = taxi !== null;
    if (!isCalled) $<HTMLButtonElement>("#taxi-call").click();
  });
  $("#taxi-back").addEventListener("click", () => showTaxiApp(false));
  $("#taxi-call").addEventListener("click", () => {
    const tw = taxiWorld();
    if (taxi) return taxiStatus(() => i18n.t("taxi.busy"));
    if (mode !== "foot") return taxiStatus(() => i18n.t("taxi.getOutFirst", { key: doorKey() }));
    if (!tw) return taxiStatus(() => i18n.t("taxi.loading"));
    const t = new RoboTaxi(scene, world, (x, z) => groundY(x, z));
    if (!t.dispatch(tw.graph, tw, walker.position(), walker.position())) {
      t.dispose();
      return taxiStatus(() => i18n.t("taxi.noCar"));
    }
    taxi = t;
    social.note("robotaxi", env.now().getTime());
    const eta = Math.max(1, Math.round((t.route?.length ?? 400) / 8 / 60));
    taxiStatus(() => i18n.t("taxi.dispatched", { min: eta }));
    $("#taxi-cancel").hidden = false;
    toast(i18n.t("toast.taxiComing", { min: eta }), "#ffd23c");
  });
  $("#taxi-cancel").addEventListener("click", () => {
    if (!taxi || mode === "taxi") return;
    const tw = taxiWorld();
    if (tw) taxi.leave(tw);
    else {
      taxi.dispose();
      taxi = null;
    }
    $("#taxi-cancel").hidden = true;
    taxiStatus(() => i18n.t("taxi.cancelled"));
  });
  const boardTaxi = () => {
    const tw = taxiWorld();
    if (!taxi || !tw) return;
    const dest = taxiDests[Number($<HTMLSelectElement>("#taxi-dest").value)] ?? taxiDests[0];
    if (!dest) {
      toast(i18n.t("toast.taxiChooseDest"), "#ffd23c");
      return;
    }
    const at = frame.toLocal(dest.lat, dest.lon, frame.origin.h).setY(0);
    // No way there from where it waits: the passenger stays on the kerb, with no fare.
    const isRouted = taxi.board(tw, at, dest.name);
    if (!isRouted) {
      toast(i18n.t("toast.taxiNoRoute", { place: dest.name }), "#ff6b6b");
      log("taxi_no_route", { to: dest.name });
      return;
    }
    walker.leave();
    mode = "taxi";
    chase.snap();
    $("#taxi-cancel").hidden = true;
    // 道路交通法 第71条の3第2項: every passenger wears a seat belt.
    toast(i18n.t("toast.taxiBoarded", { place: dest.name }), "#ffd23c");
  };
  const leaveTaxi = () => {
    if (!taxi) return;
    const tw = taxiWorld();
    const fare = taxi.fare;
    // Out on the kerb side (the car's left, +X when facing +Z).
    const side = new Vector3(1.8, 0, 0).applyQuaternion(taxi.model.root.quaternion);
    const at = taxi.position.clone().add(side);
    at.y = groundY(at.x, at.z) ?? at.y - 0.8;
    walker.enter(at, taxi.model.root.rotation.y);
    mode = "foot";
    toast(
      i18n.t("toast.taxiFare", { fare: formatNumber(fare), km: (taxi.metres / 1000).toFixed(1) }),
      "#ffd23c",
    );
    log("taxi_ride", {
      fareYen: fare,
      distanceM: Math.round(taxi.metres),
      slowS: Math.round(taxi.slowSeconds),
    });
    if (tw) taxi.leave(tw);
    $("#taxi-meter").hidden = true;
  };
  const updateTaxi = (dt: number, now: number) => {
    const t = taxi;
    if (!t) return;
    const tw = taxiWorld();
    if (!tw) return;
    const geo = frame.toGeodetic(t.position);
    applyRoadSurface(t.car);
    const ground = {
      hasCollider: terrain.hasColliderAt(geo.lat, geo.lon),
      night: env.nightFactor > LAMPS_NIGHT || env.isRaining() || env.isSnowing(),
    };
    const done = t.update(dt, tw, ground);
    if (t.state === "coming" && !done && now - taxiStatusAt > 1000) {
      taxiStatusAt = now;
      const minutes = Math.max(1, Math.round(t.remaining / 6 / 60));
      const metres = Math.round(t.remaining / 10) * 10;
      taxiStatus(() => i18n.t("taxi.coming", { m: metres, min: minutes }));
    }
    if (t.state === "coming" && done) {
      t.state = "waiting";
      toast(i18n.t("toast.taxiArrived", { key: doorKey() }), "#ffd23c");
      taxiStatus(() => i18n.t("taxi.arrived", { key: doorKey() }));
    } else if (t.state === "riding") {
      $("#taxi-meter").hidden = false;
      $("#taxi-flag").textContent = i18n.t(done ? "taxi.flagPay" : "taxi.flagHired");
      $("#taxi-fare").textContent = formatNumber(t.fare);
      $("#taxi-trip").textContent = i18n.t("taxi.trip", {
        km: (t.metres / 1000).toFixed(2),
        place: t.destinationName,
      });
      if (done) {
        t.state = "arrived";
        taxiArrivedAt = now;
        toast(i18n.t("toast.taxiAtDest"), "#ffd23c");
      }
    } else if (t.state === "arrived" && now - taxiArrivedAt > 1800) {
      leaveTaxi();
    } else if (t.state === "leaving" && (done || t.position.distanceTo(focusPos()) > 220)) {
      t.dispose();
      taxi = null;
      $("#taxi-cancel").hidden = true;
    }
  };

  // ---------- 帰宅と一日の終わり ----------
  input.on("home", () => {
    if (!home) return toast(i18n.t("toast.noStartYet"));
    const g = frame.toGeodetic(vehicle.position());
    const m = missions.startHome(home, gameNow(), g.lat, g.lon);
    toast(i18n.t("toast.headingHome", { km: (m.startDistance / 1000).toFixed(1) }), "#ffe14d");
  });
  // ---------- 目的地 ----------
  const destDialog = $<HTMLDialogElement>("#dest");
  const destQuery = $<HTMLInputElement>("#dest-query");
  /**
   * Before typing: the well-known landmarks (destinations.json's featured: 東京駅, 国会議事堂 …),
   * then the 名所・夜景 spots nearby, nearest first. Until that file is in, the modelled landmarks.
   */
  const featuredPlaces = (from: { lat: number; lon: number }): WarpPlace[] => {
    const featured = destinations.filter((d) => d.featured).map(destinationPlace);
    const landmark = i18n.t("warp.kind.landmark");
    const modelled = landmarkPlaces(landmarkEntries, landmark);
    const spots = pois
      .filter((p) => p.category === "landmark" || p.category === "nightview")
      .map((p) => ({
        name: p.name,
        kind: categoryLabel(p.category, ""),
        lat: p.lat,
        lon: p.lon,
        ward: p.ward,
      }));
    const isLoaded = featured.length > 0;
    const first = isLoaded ? featured : modelled;
    return [...byDistance(first, from), ...byDistance(spots, from).slice(0, isLoaded ? 20 : 40)];
  };
  const chooseDestination = (p: WarpPlace) => {
    destDialog.close();
    const g = frame.toGeodetic(focusPos());
    const m = missions.startChosen(p, gameNow(), g.lat, g.lon);
    toast(i18n.t("toast.destSet", { name: p.name, km: (m.startDistance / 1000).toFixed(1) }), "#ffe14d");
    log("destination_set", { name: p.name, distanceKm: Math.round(m.startDistance / 100) / 10 });
  };
  const showDestinations = () => {
    const here = frame.toGeodetic(focusPos());
    const query = destQuery.value.trim();
    const shown = query ? searchPlaces(warpPlaces(), query, 40) : featuredPlaces(here);
    renderPlaceList($("#dest-results"), shown, chooseDestination, { separator: kindSeparator(), from: here });
    const isEmpty = shown.length === 0;
    $("#dest-list-title").textContent = !query
      ? i18n.t("dest.featured")
      : isEmpty
        ? i18n.t("dest.noResults")
        : i18n.t("dest.results", { n: shown.length });
    const current = missions.current?.target;
    const currentName = current?.category === "home" ? i18n.t("warp.home") : current?.name;
    $("#dest-current").hidden = !current;
    $("#dest-current").textContent = current ? i18n.t("dest.current", { name: currentName ?? "" }) : "";
    $("#dest-clear").hidden = !current;
    $("#dest-home").hidden = !home;
    const appointment = appointments[0];
    $("#dest-appointment").hidden = !appointment;
    if (appointment)
      $("#dest-appointment").textContent = i18n.t("dest.appointment", { place: appointment.place.name });
  };
  const openDestinations = () => {
    destQuery.value = "";
    showDestinations();
    destDialog.showModal();
    destQuery.focus();
  };
  destQuery.addEventListener("input", showDestinations);
  // Enter takes the first result; not while the IME is still composing the word.
  destQuery.addEventListener("keydown", (e) => {
    const isPickFirst = e.key === "Enter" && !e.isComposing;
    if (!isPickFirst) return;
    e.preventDefault();
    $("#dest-results").querySelector("button")?.click();
  });
  $("#dest-random").addEventListener("click", () => {
    destDialog.close();
    startRandomMission();
  });
  $("#dest-home").addEventListener("click", () => {
    destDialog.close();
    input.trigger("home");
  });
  $("#dest-appointment").addEventListener("click", () => {
    destDialog.close();
    nextAppointment();
  });
  $("#dest-clear").addEventListener("click", () => {
    destDialog.close();
    missions.clear();
    toast(i18n.t("toast.destCleared"));
  });
  let pendingSanction: ReturnType<typeof decideSanction> = { kind: "none" };
  // Notices that came by post today: they ask the driver to appear at the police station.
  let todayDelivered: ViolationRecord[] = [];
  /** Home was reached while the police were dealing with the car: the day ends after. */
  let dayEndDue = false;
  const endDay = () => {
    dayEndDue = false;
    const today = law.state.log.slice(todayFrom);
    const delivered = law.deliverNotices();
    todayDelivered = delivered;
    pendingSanction = decideSanction(law.state.points, prior);
    // 📮 the post: orbis and plate notices, and the 行政処分 notice when the points reach it.
    const mail: string[] = delivered.map((r) => {
      const how =
        r.by === "orbis"
          ? "dayEnd.byOrbis"
          : r.by === "orbisPortable"
            ? "dayEnd.byOrbisPortable"
            : r.by === "sns"
              ? "dayEnd.bySns"
              : "dayEnd.byPlate";
      const label = violationName(r.label);
      return i18n.t("dayEnd.mailNotice", { how: i18n.t(how), label, points: pointsCount(r.points) });
    });
    if (pendingSanction.kind !== "none") mail.push(i18n.t("dayEnd.mailSanction"));
    const mailBody = $("#day-mail-body");
    mailBody.replaceChildren(
      ...(mail.length ? mail : [i18n.t("dayEnd.noMail")]).map((t) => {
        const p = document.createElement("p");
        p.textContent = t;
        return p;
      }),
    );
    const caught = today.filter((r) => r.status === "caught");
    const uncaught = today.filter((r) => r.status === "uncaught");
    const counts = { n: today.length, caught: caught.length, uncaught: uncaught.length };
    const stats: Array<[string, string]> = [
      [i18n.t("dayEnd.distance"), i18n.t("dayEnd.km", { km: (todayMetres / 1000).toFixed(1) })],
      [i18n.t("dayEnd.violations"), i18n.t("dayEnd.violationCount", counts)],
      [i18n.t("dayEnd.fines"), formatYen(caught.reduce((a, r) => a + (r.fine ?? 0), 0))],
      [i18n.t("dayEnd.points"), i18n.t("dayEnd.pointsValue", { points: law.state.points, prior })],
    ];
    $("#day-stats").replaceChildren(
      ...stats.flatMap(([k, v]) => {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        return [dt, dd];
      }),
    );
    const sanctionEl = $("#day-sanction");
    sanctionEl.hidden = pendingSanction.kind === "none";
    const course = $<HTMLButtonElement>("#day-course");
    course.hidden = pendingSanction.kind !== "suspension";
    course.disabled = false;
    if (pendingSanction.kind === "suspension") {
      const s = pendingSanction;
      $("#day-sanction-body").textContent = i18n.t("dayEnd.suspension", {
        days: s.days,
        points: law.state.points,
        prior,
        short: s.shortened,
        min: s.days - s.shortened,
      });
    } else if (pendingSanction.kind === "revocation") {
      $("#day-sanction-body").textContent = i18n.t("dayEnd.revocation", {
        points: law.state.points,
        prior,
        years: pendingSanction.years,
      });
    }
    const tips = adviceFor(today);
    const adviceEl = $("#day-advice");
    adviceEl.replaceChildren(
      ...(tips.length ? tips : [i18n.t("dayEnd.clean")]).map((t) => {
        const li = document.createElement("li");
        li.textContent = t;
        return li;
      }),
    );
    // With the on-device AI on, an instructor sums the day up in its own words.
    if (brain.status === "ready" && today.length > 0) {
      const facts = today
        .map((r) => `${r.label}（${r.context?.place ?? ""}、${r.status === "caught" ? "検挙" : "未検挙"}）`)
        .join("、");
      const li = document.createElement("li");
      li.className = "ai-advice";
      li.textContent = i18n.t("dayEnd.thinking");
      adviceEl.prepend(li);
      void brain
        .reply(
          -77,
          // The facts stay Japanese (the records' words); the answer comes in the player's language.
          i18n.t("dayEnd.instructorPrompt"),
          `今日の違反: ${facts}`,
          (partial) => (li.textContent = `🧑‍🏫 ${partial}`),
        )
        .then((text) => {
          if (text) li.textContent = `🧑‍🏫 ${text}`;
          else li.remove();
        });
    }
    log("day_end", {
      distanceM: Math.round(todayMetres),
      violations: today.length,
      caught: caught.length,
      notices: delivered.length,
      points: law.state.points,
      sanction: pendingSanction.kind,
    });
    vehicle.setFrozen(true);
    $<HTMLDialogElement>("#day-end").showModal();
  };
  $("#day-course").addEventListener("click", () => {
    if (pendingSanction.kind !== "suspension") return;
    pendingSanction = {
      ...pendingSanction,
      days: pendingSanction.days - pendingSanction.shortened,
      shortened: 0,
    };
    $<HTMLButtonElement>("#day-course").disabled = true;
    $("#day-sanction-body").textContent = i18n.t("dayEnd.courseTaken", { days: pendingSanction.days });
  });
  $("#day-review").addEventListener("click", () => openReview());
  // ---------- 出頭（期限つき） ----------
  type Place = { name: string; lat: number; lon: number };
  type Appointment = {
    kind: "notice" | "sanction";
    place: Place;
    /** Game time (epoch ms) by which to appear. */
    deadline: number;
    records: ViolationRecord[];
    sanction: ReturnType<typeof decideSanction>;
    /** Notices not answered so far (the second one ends in an arrest). */
    strikes: number;
  };
  let appointments: Appointment[] = [];
  let policeData: {
    stations: Array<[number, number, string]>;
    centres: Array<[number, number, string]>;
  } | null = null;
  void fetch(`${import.meta.env.BASE_URL}data/police.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (policeData = d))
    .catch(() => undefined);
  const nearestOf = (list: Array<[number, number, string]>, lat: number, lon: number): Place | null => {
    let best: Place | null = null;
    let bestD = Infinity;
    for (const [plon, plat, name] of list) {
      const d = haversineMeters(lat, lon, plat, plon);
      if (d < bestD) {
        bestD = d;
        best = { name, lat: plat, lon: plon };
      }
    }
    return best;
  };
  /** 17:00 on the game's current day: the counter closes. */
  const closingTime = () => jstDateAt(17, env.now()).getTime();
  const deadlineText = (t: number) => {
    const d = new Date(t + 9 * 3600_000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:00`;
  };
  /** Go to the next appointment, if any, as the day's destination. */
  const nextAppointment = (): boolean => {
    const a = appointments[0];
    if (!a) return false;
    const g = frame.toGeodetic(vehicle.position());
    missions.startAppointment(a.place, gameNow(), g.lat, g.lon);
    const what = i18n.t(a.kind === "sanction" ? "toast.appointSanction" : "toast.appointNotice");
    toast(
      i18n.t("toast.appointment", { what, place: a.place.name, deadline: deadlineText(a.deadline) }),
      "#ffb347",
    );
    return true;
  };
  const officeDialog = $<HTMLDialogElement>("#office-dialog");
  const showOffice = (title: string, body: string, actions: Array<[string, () => void]>) => {
    $("#office-title").textContent = title;
    $("#office-body").textContent = body;
    $("#office-actions").replaceChildren(
      ...actions.map(([label, run]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.addEventListener("click", () => {
          officeDialog.close();
          run();
        });
        return b;
      }),
    );
    officeDialog.showModal();
  };
  /** The 処分 is carried out: the licence is handed in, points cleared, and it becomes 前歴. */
  const executeSanction = (sanction: ReturnType<typeof decideSanction>, withCourse: boolean) => {
    if (sanction.kind === "suspension") suspendedDays = sanction.days - (withCourse ? sanction.shortened : 0);
    else if (sanction.kind === "revocation") suspendedDays = DAYS_PER_YEAR * sanction.years;
    prior++;
    law.state.points = 0;
    law.state.suspended = suspendedDays > 0;
    log("sanction", { kind: sanction.kind, suspendedDays, course: withCourse, prior });
  };
  /** At the counter: the notice is dealt with, or the licence is handed in. */
  const appear = () => {
    const a = appointments.shift();
    if (!a) return;
    if (a.kind === "notice") {
      const isRed = a.records.some((r) => r.fine === null);
      const labels = listOf(a.records.map((r) => violationName(r.label)));
      showOffice(
        i18n.t("dialog.officeAppeared", { place: a.place.name }),
        isRed ? i18n.t("dialog.officeRed") : i18n.t("dialog.officeBlue", { labels }),
        [[i18n.t("dialog.ok"), () => nextAppointment()]],
      );
      return;
    }
    const s = a.sanction;
    const days = s.kind === "suspension" ? s.days : 0;
    const body =
      s.kind === "suspension"
        ? i18n.t("dialog.suspensionBody", { days, short: s.shortened })
        : i18n.t("dialog.revocationBody");
    const done = (withCourse: boolean) => {
      executeSanction(s, withCourse);
      // Out of the driver's seat: the car stays here.
      if (mode === "car") input.trigger("door");
      const isShortened = withCourse && s.kind === "suspension";
      const left = { days: daysText(suspendedDays) };
      toast(i18n.t(isShortened ? "toast.courseDone" : "toast.sanctionStarted", left), "#ff6b6b");
      nextAppointment();
    };
    showOffice(
      i18n.t("dialog.officeAppeared", { place: a.place.name }),
      body,
      s.kind === "suspension"
        ? [
            [i18n.t("dialog.takeCourse"), () => done(true)],
            [i18n.t("dialog.skipCourse"), () => done(false)],
          ]
        : [[i18n.t("dialog.ok"), () => done(false)]],
    );
  };
  /** Past 17:00 without appearing. */
  const checkDeadlines = () => {
    const a = appointments[0];
    if (!a || env.now().getTime() < a.deadline) return;
    if (a.kind === "sanction") {
      appointments.shift();
      executeSanction(a.sanction, false);
      notify("police", () => i18n.t("notify.sanctionExecuted"));
      if (mode === "car") input.trigger("door");
      return;
    }
    a.strikes++;
    if (a.strikes >= 2) {
      appointments.shift();
      showArrest(
        "notice",
        a.records.map((r) => r.label),
      );
      return;
    }
    a.deadline = closingTime() + 24 * 3600_000;
    toast(
      i18n.t("toast.missedNotice", { deadline: deadlineText(a.deadline), place: a.place.name }),
      "#ff6b6b",
    );
  };
  $("#day-next").addEventListener("click", () => {
    env.startNextDay(8);
    // The day's appointments, from the post: the 行政処分 at the licence centre and the
    // notices at the police station, both by 17:00 today.
    const g = home ?? frame.toGeodetic(vehicle.position());
    const deadline = closingTime();
    const delivered = todayDelivered;
    todayDelivered = [];
    const station = policeData ? nearestOf(policeData.stations, g.lat, g.lon) : null;
    const centre = policeData ? nearestOf(policeData.centres, g.lat, g.lon) : null;
    if (pendingSanction.kind !== "none" && centre)
      appointments.push({
        kind: "sanction",
        place: centre,
        deadline,
        records: [],
        sanction: pendingSanction,
        strikes: 0,
      });
    else if (pendingSanction.kind !== "none") executeSanction(pendingSanction, false);
    if (delivered.length && station)
      appointments.push({
        kind: "notice",
        place: station,
        deadline,
        records: delivered,
        sanction: { kind: "none" },
        strikes: 0,
      });
    pendingSanction = { kind: "none" };
    if (suspendedDays > 0) suspendedDays--;
    law.state.suspended = suspendedDays > 0;
    todayMetres = 0;
    todayFrom = law.state.log.length;
    $<HTMLDialogElement>("#day-end").close();
    vehicle.setFrozen(false);
    if (nextAppointment()) return;
    if (law.state.suspended) {
      toast(i18n.t("toast.suspendedToday", { days: daysText(suspendedDays) }), "#ff6b6b");
      return;
    }
    const pos = frame.toGeodetic(vehicle.position());
    const trip = missions.startTrip(pos.lat, pos.lon, gameNow());
    if (trip)
      toast(
        i18n.t("toast.todayTrip", { name: trip.target.name, km: (trip.startDistance / 1000).toFixed(1) }),
        "#ffe14d",
      );
  });
  // 違反の記録 is kept in this browser: every violation, saved as it happens and as it changes.
  let history: ViolationRecord[] = [];
  void loadViolations().then((saved) => (history = saved));
  const violationSync = new ViolationSync();
  setInterval(() => {
    const changed = violationSync.changed(law.state.log);
    if (changed.length === 0) return;
    const known = new Set([...history.map((r) => r.id), ...law.state.log.map((r) => r.id)]);
    // Timed until the transaction is done (IndexedDB copies each record, screen JPEG and replay included).
    void perf.span("violations.save", saveViolations(changed, known.size));
  }, SAVE_INTERVAL_MS);
  /** Play a saved violation: rebuild its traffic and people and run it through the replay. */
  const playClip = (r: ViolationRecord) => {
    const clip = r.replay;
    if (!clip) return;
    const pose = new ClipPose(clip, frame);
    const rec = new ReplayRecorder();
    const actors = clip.actors.map((a) => buildActor(a.desc));
    for (let i = 0; i < clip.count; i++) {
      const t = i * clip.step;
      const pos = new Vector3();
      const quat = new Quaternion();
      const speed = pose.car(t, pos, quat);
      const others = new Map<Object3D, Pose>();
      actors.forEach((o, k) => {
        const p = o && pose.actor(k, t);
        if (o && p) others.set(o, p);
      });
      rec.frames.push({
        t: clip.t0 + t,
        car: { x: pos.x, y: pos.y, z: pos.z, qx: quat.x, qy: quat.y, qz: quat.z, qw: quat.w, speed },
        others,
      });
    }
    startReplay(clip.t0, {
      rec,
      marks: [{ at: clip.at, label: r.label, why: replayWhy(r) }],
      moment: clip.moment,
    });
  };
  // Each violation keeps 5 s either side of it, cut from the recording once the after part is in.
  setInterval(() => {
    // The records' and the recording's times are the game's clock.
    const now = gameNow();
    for (const r of law.state.log) {
      const isReady = !r.replay && r.session === SESSION && now >= r.at + CLIP_AFTER_MS;
      if (!isReady) continue;
      const moment = { ms: env.now().getTime() - (now - r.at), raining: env.isRaining(), snow: env.snowMode };
      r.replay =
        perf.time("clip.cut", () => cutClip(recorder.frames, r.at, frame, { onFoot: false, moment })) ??
        undefined;
      if (r.replay)
        log("replay_clip_saved", { violationId: r.id ?? "", samples: r.replay.count }, violationSpan(r));
    }
  }, 1000);
  const openReview = () => {
    // Earlier sessions' records first (from this browser's history), then today's.
    const current = new Set(law.state.log.map((r) => r.id));
    const all = [...history.filter((r) => !current.has(r.id)), ...law.state.log];
    renderReview($("#violations-list"), all, (r) => {
      const isThisSession = r.session === undefined || r.session === SESSION;
      const isInBuffer = isThisSession && r.at >= recorder.start && r.at <= recorder.end;
      if (!isInBuffer) {
        // Older than the last 5 minutes, or from an earlier session: its saved clip.
        if (!r.replay) return false;
        $<HTMLDialogElement>("#violations").close();
        playClip(r);
        return true;
      }
      $<HTMLDialogElement>("#violations").close();
      startReplay(Math.max(recorder.start, r.at - REPLAY_LEAD_MS));
      return true;
    });
    const s = law.state;
    const earlier = all.length - s.log.length;
    const summary = { n: s.log.length, earlier, points: s.points, fines: formatNumber(s.fines) };
    i18n.bindText($("#violations-summary"), () =>
      i18n.t(earlier > 0 ? "dialog.reviewSummaryEarlier" : "dialog.reviewSummary", summary),
    );
    $<HTMLDialogElement>("#violations").showModal();
  };
  $("#review-open").addEventListener("click", openReview);
  $("#review-from-suspension").addEventListener("click", openReview);
  /** `labels`: the records' Japanese labels behind a notice-to-appear arrest. */
  const showArrest = (why: "hitAndRun" | "hitAndRunLater" | "notice", labels: readonly string[] = []) => {
    vehicle.setFrozen(true);
    const isNotice = why === "notice";
    // The stamp is drawn in the world's own Japanese, like a hanko: not translated (what it says
    // is written under it in the player's language).
    stamps.stamp(
      STAMP_WORDS.arrest,
      isNotice ? STAMP_WORDS.arrestSummons : STAMP_WORDS.hitAndRun,
      true,
      inPlayersWords(isNotice ? "stamp.reading.arrestSummons" : "stamp.reading.arrestHitAndRun"),
    );
    // Keys, not textContent: the elements carry data-i18n, which a switch would otherwise re-apply.
    i18n.setI18nText($("#suspended h1"), isNotice ? "arrest.title" : "arrest.titleHitAndRun");
    const tagline: i18n.MessageKey = isNotice
      ? "arrest.taglineNotice"
      : why === "hitAndRunLater"
        ? "arrest.taglineLater"
        : "arrest.taglineCaught";
    i18n.setI18nText($("#suspended .tagline"), tagline);
    const points = law.state.points;
    const lines: Array<() => string> = isNotice
      ? [
          () => i18n.t("arrest.noticeDetail", { detail: listOf(labels.map(violationName)) }),
          () => i18n.t("arrest.noticeSummons"),
          () => i18n.t("arrest.noticeAdvice"),
        ]
      : [
          () => i18n.t("arrest.hitAndRunDuty"),
          () => i18n.t("arrest.hitAndRunPenalty"),
          () => i18n.t("arrest.hitAndRunPoints", { points }),
          () => i18n.t("arrest.hitAndRunAdvice"),
        ];
    $("#suspended-log").replaceChildren(
      ...lines.map((render) => {
        const li = document.createElement("li");
        i18n.bindText(li, render);
        return li;
      }),
    );
    i18n.setI18nText($("#retrain"), "arrest.restart");
    $("#suspended").hidden = false;
  };
  $("#retrain").addEventListener("click", () => {
    law.reset();
    $("#suspended").hidden = true;
    vehicle.setFrozen(false);
    respawnHere("retrained");
    toast(i18n.t("toast.retrained"), "#7dff9a");
  });

  // Accident handling: penalty points via the traffic-law model plus a score deduction.
  const updateIncidentPanel = (now: number) => {
    const panel = $("#incident");
    panel.hidden = !emergency.active;
    if (!emergency.active) return;
    const part = (kind: "ambulance" | "police", key: i18n.MessageKey, number: string) => {
      const label = i18n.t(key);
      if (!emergency.isCalled(kind)) {
        // On the line already: the operator sends the vehicle once they know the place and what
        // happened (ai/dispatch.ts hasEnoughInfo) — said here, as the call alone sends nothing.
        const isOnThisLine = phone.calling === number;
        return i18n.t(isOnThisLine ? "incident.tellPlace" : "incident.unreported", { label, number });
      }
      const way = emergency.enRoute(kind);
      if (!way) return i18n.t("incident.arrived", { label });
      const distance =
        way.metres >= EN_ROUTE.kmFromM
          ? `${(way.metres / 1000).toFixed(1)} km`
          : `${Math.round(way.metres / EN_ROUTE.roundM) * EN_ROUTE.roundM} m`;
      const time =
        way.seconds >= EN_ROUTE.minutesFromS
          ? i18n.t("incident.minutes", { m: Math.round(way.seconds / 60) })
          : i18n.t("incident.seconds", { s: way.seconds });
      return i18n.t("incident.onTheWay", { label, distance, time });
    };
    const left = emergency.isCalled("ambulance")
      ? ""
      : i18n.t("incident.left", { s: emergency.secondsLeft(now) });
    $("#incident-status").textContent =
      `${part("ambulance", "incident.ambulance", "119")}${left}　${part("police", "incident.police", "110")}`;
  };

  /**
   * What the car hit, from the collider: traffic and anything moving, or a parked car (a car-sized
   * box), is a vehicle; a building's or landmark's walls a building; a thin post a pole (signal,
   * sign, orbis); the terrain and paving (trimeshes) the ground. Why from the shape: the colliders
   * come from many modules, and only the building and traffic ones keep a list of their own.
   */
  const hitKind = (handle: number): "vehicle" | "building" | "pole" | "ground" => {
    if (traffic.isAiCollider(handle)) return "vehicle";
    if (buildings.isCollider(handle)) return "building";
    const collider = world.getCollider(handle);
    if (!collider) return "ground";
    const isMoving = collider.parent() !== null && !collider.parent()?.isFixed();
    if (isMoving) return "vehicle";
    const shape = collider.shape;
    if (shape instanceof RAPIER.Cuboid) {
      const h = shape.halfExtents;
      const isCarSized = h.x > 0.6 && h.z > 1.5 && h.y < 1.6;
      if (isCarSized) return "vehicle";
      const isThin = Math.min(h.x, h.z) < POST_HALF_M;
      return isThin ? "pole" : "building";
    }
    const isPost = shape instanceof RAPIER.Cylinder || shape instanceof RAPIER.Capsule;
    return isPost ? "pole" : "ground";
  };
  /**
   * A stand-in blow on a body with a mass where massContacts kept no record (a touch closing under
   * 0.3 m/s), for the pad's rumble only: head-on, at the car's speed, with the same restitution.
   */
  // Why not for the logs: it is no measurement, and it grows with the car's own speed after the
  // steps, not with the blow; the accident line takes the velocities instead (accidentOther).
  const impactAgainstMass = (handle: number, kmh: number): Impact | null => {
    const body = massContacts.bodyOf(handle);
    if (!body) return null;
    const closing = kmh / 3.6;
    const carKg = vehicle.massKg;
    const e = restitution(closing, body.kind);
    const { dv1, dv2, energy } = centralImpact(carKg, body.mass, closing, e);
    return { closing, carSpeed: closing, dvCar: dv1, dvOther: dv2, energy, carKg, otherKg: body.mass };
  };
  /**
   * A number per vehicle for the logs (accident, autopilot_front_pick), by the key the drivers'
   * look knows it by. Why not the traffic car's own id: the look also holds parked cars, patrols
   * and the robotaxi, which have none.
   */
  const logRefs = new WeakMap<object, number>();
  let nextLogRef = 0;
  const logRefOf = (key: object): number => {
    const known = logRefs.get(key);
    if (known !== undefined) return known;
    nextLogRef++;
    logRefs.set(key, nextLogRef);
    return nextLogRef;
  };
  const logRefOrNull = (key: object | null): number | null => (key ? logRefOf(key) : null);
  /**
   * The ground velocity (m/s) of the player's car and of each patrol's and the robotaxi's chassis
   * before this frame's steps, by collider handle: Δv for the accident line where the mass contacts
   * kept no record (those bodies are dynamic, the physics resolves their blow itself).
   */
  // The entries are kept and overwritten frame after frame, stamped with the frame they were noted
  // in. Why not clear the map and make new entries each frame: it is read only at an accident, and a
  // stamp tells a car noted this frame from one gone since (a handle can be used again).
  const velocitiesBeforeSteps = new Map<number, { x: number; z: number; frame: number }>();
  let velocityFrame = 0;
  const noteVelocityOf = (car: Vehicle) => {
    const v = car.body.linvel();
    const entry = velocitiesBeforeSteps.get(car.chassis.handle);
    if (!entry) {
      velocitiesBeforeSteps.set(car.chassis.handle, { x: v.x, z: v.z, frame: velocityFrame });
      return;
    }
    entry.x = v.x;
    entry.z = v.z;
    entry.frame = velocityFrame;
  };
  const noteVelocitiesBeforeSteps = () => {
    velocityFrame++;
    noteVelocityOf(vehicle);
    if (taxi) noteVelocityOf(taxi.car);
    for (const u of patrols) noteVelocityOf(u.car);
  };
  /** The velocity noted before this frame's steps for a collider handle (null: none this frame). */
  const velocityBeforeSteps = (handle: number) => {
    const entry = velocitiesBeforeSteps.get(handle);
    const isThisFrame = entry !== undefined && entry.frame === velocityFrame;
    return isThisFrame ? entry : null;
  };
  /** The change of a dynamic car's ground velocity over this frame's steps (m/s; null: not noted). */
  const deltaVOver = (handle: number, body: RAPIER.RigidBody): number | null => {
    const before = velocityBeforeSteps(handle);
    if (!before) return null;
    const now = body.linvel();
    return Math.hypot(now.x - before.x, now.z - before.z);
  };
  type AccidentKind = "pedestrian" | "vehicle" | "building" | "pole";
  type AccidentOtherKind = LogFields<"accident">["otherKind"];
  /** What accidentOther found of the other party (Δv in m/s, speed in km/h). */
  type AccidentOther = {
    otherKind: AccidentOtherKind;
    otherRef?: number;
    carDvVelocities?: number;
    otherDvVelocities?: number;
    otherKmhBefore?: number;
    /** The person hurt was riding a bicycle (a roadway rider, or on a pavement one's saddle). */
    onBicycle?: true;
  };
  /**
   * Who the car hit, for the accident line: traffic, a parked car, the robotaxi, a patrol, a bus,
   * or else what hitKind says; its log ref; and where the mass contacts kept no record, Δv from the
   * velocities over the frame's steps (the other's only for a dynamic car: a kinematic body is moved
   * by its program, not by the blow).
   */
  const accidentOther = (handle: number, what: AccidentKind, record: Impact | null): AccidentOther => {
    const fromTraffic = traffic.keyOf(handle);
    const unit = patrols.find((u) => u.car.chassis.handle === handle);
    const isTaxi = taxi !== null && taxi.car.chassis.handle === handle;
    const otherBody = unit?.car.body ?? (isTaxi ? taxi?.car.body : undefined);
    const key = fromTraffic?.key ?? unit ?? (isTaxi ? taxi : null);
    // A 都営バス and a roadway bicycle are traffic cars (adopted): asked first, or they would be
    // counted as traffic. A bicycle here is one only nudged (a hurt rider is booked as a person, PR B2).
    const isBicycle =
      fromTraffic !== null && traffic.massOfObject(fromTraffic.key as Object3D)?.massClass === "bicycle";
    const otherKind: AccidentOtherKind = transit.isBusCollider(handle)
      ? "bus"
      : isBicycle
        ? "bicycle"
        : (fromTraffic?.source ?? (unit ? "patrol" : isTaxi ? "robotaxi" : what));
    const base: AccidentOther = { otherKind, ...(key && { otherRef: logRefOf(key) }) };
    if (record) return base;
    const carDv = deltaVOver(vehicle.chassis.handle, vehicle.body);
    const otherDv = otherBody ? deltaVOver(handle, otherBody) : null;
    const before = velocityBeforeSteps(handle);
    return {
      ...base,
      ...(carDv !== null && { carDvVelocities: carDv }),
      ...(otherDv !== null && { otherDvVelocities: otherDv }),
      ...(before && { otherKmhBefore: Math.hypot(before.x, before.z) * 3.6 }),
    };
  };
  const onAccident = (
    kind: AccidentKind,
    kmh: number,
    who: string,
    impact: Impact | null = null,
    other: AccidentOther = { otherKind: kind },
  ) => {
    social.note("crash", env.now().getTime());
    pursuitDirector.onCrash();
    if (autopilot) traceAutopilot("accident", autopilot.driver);
    if (autopilot) traceFrontPick("accident", autopilot.driver);
    const now = gameNow();
    lastCrashAt = now;
    const bookAccident = (v: Violation, cooldownMs: number, detail?: string) =>
      book(v, now, cooldownMs, detail, { incidentKmh: kmh });
    const careless = bookAccident(VIOLATIONS.safeDriving, ACCIDENT_COOLDOWN_MS);
    // A crash with the phone in hand is the 交通の危険 form of ながら運転 (6 points, no 反則金).
    if (phone.isInUse(now) && mode === "car")
      bookAccident(VIOLATIONS.phoneDanger, 30000, inJapanese("violationDetail.phoneCrash"));
    if (kind === "pedestrian") {
      // How badly they are hurt goes with the speed the blow gave them (Δv from both masses).
      const injury = bookAccident(injuryViolation(impact ? impact.dvOther * 3.6 : kmh), ACCIDENT_COOLDOWN_MS);
      // In a pursuit: 過失運転致傷 or 危険運転致傷 (自動車運転死傷処罰法), pursuitDirector.ts.
      pursuitDirector.onInjury(
        kmh,
        injury,
        [careless, injury].filter((r): r is ViolationRecord => r !== null),
      );
    }
    const penalty = kind === "pedestrian" ? 300 : 100;
    score = Math.max(0, score - penalty);
    const what = i18n.t(ACCIDENT_KEY[kind], { name: who });
    toast(i18n.t("toast.accident", { what, kmh: Math.round(kmh), penalty }), "#ff6b6b");
    log("accident", {
      kind,
      speedKmh: Math.round(kmh),
      otherKind: other.otherKind,
      ...(other.otherRef !== undefined && { otherRef: other.otherRef }),
      ...(impact && {
        otherDeltaVKmh: kmh1(impact.dvOther),
        carDeltaVKmh: kmh1(impact.dvCar),
        energyKj: Math.round(impact.energy / 100) / 10,
        otherMassKg: Math.round(impact.otherKg),
        deltaVFrom: "mass" as const,
      }),
      // Without a mass record (a wall, a dynamic car, a touch closing under 0.3 m/s): from the
      // velocities, so a blow on a patrol or the robotaxi has its Δv too.
      ...(!impact &&
        other.carDvVelocities !== undefined && {
          carDeltaVKmh: kmh1(other.carDvVelocities),
          ...(other.otherDvVelocities !== undefined && { otherDeltaVKmh: kmh1(other.otherDvVelocities) }),
          deltaVFrom: "velocities" as const,
        }),
      ...(other.otherKmhBefore !== undefined && {
        otherKmhBefore: Math.round(other.otherKmhBefore * 10) / 10,
      }),
      ...(other.onBicycle && { onBicycle: true as const }),
    });
  };

  const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
  /**
   * In-game clock: date, weekday and time, as the regulations see them, in Japanese whatever the
   * language: the records keep it (law.ts recordClock() shows it translated). The HUD's own is
   * renderClock().
   */
  const clockLabel = (clock: GameClock, date: { m: number; d: number }) => {
    const hh = String(Math.floor(clock.minutes / 60)).padStart(2, "0");
    const mm = String(Math.floor(clock.minutes % 60)).padStart(2, "0");
    return `${date.m}/${date.d}(${WEEKDAYS[clock.weekday]}${clock.holiday ? "・祝" : ""}) ${hh}:${mm}`;
  };

  let wasRaining: boolean | null = null;
  /** Where the HUD last put the player, heading radians clockwise from north (広域地図's car). */
  let hudHere: { lat: number; lon: number; heading: number } | null = null;
  const updateHud = (lat: number, lon: number, yaw: number, now: number) => {
    $("#ward").textContent = wardName;
    $("#town").textContent = townName || " ";
    renderClock($("#clock"), gameClockNow(), tokyoDate(env.now()));
    const obs = env.getObservation();
    const obsText = obs
      ? i18n.t("hud.weatherObs", {
          temp: obs.temp ?? "-",
          wind: obs.wind ?? "-",
          precip: obs.precip10m ?? "-",
          time: obs.time,
        })
      : i18n.t("hud.weatherLoading");
    const isRaining = env.isRaining();
    const weatherText =
      env.weather === "auto"
        ? i18n.t("hud.weatherAuto", { sky: i18n.t(isRaining ? "weather.label.rain" : "weather.label.clear") })
        : i18n.t("hud.weatherFixed", { sky: i18n.t(WEATHER_KEY[env.weather]) });
    $("#weather").textContent = env.weather === "real" ? obsText : weatherText;
    // おまかせ turned: said once, as the sky changes.
    const isTurned = env.weather === "auto" && wasRaining !== null && isRaining !== wasRaining;
    if (isTurned) toast(i18n.t(isRaining ? "toast.rainStart" : "toast.rainStop"), "#4dd2ff");
    wasRaining = isRaining;
    const nearestBus = transit.nearest(lat, lon);
    $("#transit").textContent =
      nearestBus && nearestBus.distance < 120 ? `🚌 ${nearestBus.bus.note.split(" ")[0]}` : transit.status;

    $("#score").textContent = formatNumber(score);
    const ahead =
      mode === "foot" ? null : control.ahead(vehicle.position(), headingVector(vehicle.quaternion()));
    const aheadM = ahead ? Math.round(ahead.dist) : 0;
    // 赤 with arrows reads as its own state: "赤" alone would tell the arrows' traffic to wait.
    const isRedAhead = ahead !== null && control.state(ahead.approach) === "red";
    const arrowWays =
      ahead && isRedAhead
        ? (["left", "through", "right"] as const).filter((m) =>
            letsDriverGo(control.permits(ahead.approach, m)),
          )
        : [];
    const isRightArrowOnly = arrowWays.length === 1 && arrowWays[0] === "right";
    const lightKey = !ahead
      ? LIGHT_KEY.red
      : isRightArrowOnly
        ? "hud.signal.redRightArrow"
        : arrowWays.length > 0
          ? "hud.signal.redArrows"
          : LIGHT_KEY[control.state(ahead.approach)];
    const aheadText = ahead
      ? ahead.approach.kind === "signal"
        ? i18n.t("hud.signalAhead", { light: i18n.t(lightKey), m: aheadM })
        : ahead.approach.kind === "rail"
          ? i18n.t("hud.railAhead", { m: aheadM })
          : i18n.t("hud.stopAhead", { m: aheadM })
      : currentOneway
        ? i18n.t("hud.oneWay")
        : "";
    const regAhead = $("#reg-ahead");
    regAhead.hidden = aheadText === "";
    regAhead.textContent = aheadText;
    regAhead.dataset.state =
      ahead?.approach.kind === "signal" ? control.state(ahead.approach) : (ahead?.approach.kind ?? "");
    $("#license-points").textContent = i18n.t("hud.licensePoints", { points: law.state.points });
    $("#license-fines").textContent = i18n.t("hud.licenseFines", { fines: formatNumber(law.state.fines) });

    const mission = missions.current;
    if (mission) {
      const d = haversineMeters(lat, lon, mission.target.lat, mission.target.lon);
      const cat = field.category(mission.target.category);
      // Home is named by the game (missions.ts: 「自宅」), the spots by the data.
      const isHome = mission.target.category === "home";
      $("#mission-name").textContent = isHome ? i18n.t("warp.home") : mission.target.name;
      const left = d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
      const clock = mission.isTrip
        ? i18n.t("hud.missionTrip")
        : i18n.t("hud.missionSeconds", { s: Math.max(0, Math.ceil(missions.remaining(now))) });
      const category = categoryLabel(mission.target.category, cat?.label ?? "");
      $("#mission-meta").textContent = i18n.t("hud.missionMeta", {
        category,
        ward: mission.target.ward,
        left,
        clock,
      });
    } else {
      $("#mission-name").textContent = QUALITY.isMobile
        ? i18n.t("hud.missionStartTouch")
        : i18n.t("hud.missionStartKey", { key: keyOf("mission") });
      $("#mission-meta").textContent = i18n.t("hud.nearbySpots", { n: field.visibleList().length });
    }

    // Heading clockwise from north; local yaw 0 faces +Z (= south).
    const heading = Math.PI - yaw;
    hudHere = { lat, lon, heading };
    minimap.draw({
      lat,
      lon,
      heading,
      northUp: prefsNow.minimapNorthUp,
      radius: 600,
      pois: field.visibleList(),
      target: mission?.target ?? null,
      buses: transit.positionsNear(lat, lon, 700),
      route: nav.route ? navGeo.points : undefined,
      incident: emergency.scene ? frame.toGeodetic(emergency.scene) : null,
      responders: (["ambulance", "police"] as const).flatMap((kind) => {
        const way = emergency.enRoute(kind);
        return way ? [{ kind, ...frame.toGeodetic(way.position) }] : [];
      }),
      taxi:
        taxi && (taxi.state === "coming" || taxi.state === "waiting")
          ? {
              ...frame.toGeodetic(taxi.position),
              heading: Math.PI - taxi.car.yaw(),
              route: taxi.state === "coming" ? taxi.routeAhead().map((p) => frame.toGeodetic(p)) : [],
            }
          : null,
    });
  };

  if (import.meta.env.DEV) {
    // Debug handle for local inspection only; stripped from production builds.
    /**
     * Staging the pursuit and its aftermath for checks in the dev build (window.__game.debug.pursuit):
     * a unit 30 m behind sees a red-light run and lights up; `flee` jumps the chase on as if the
     * driver had not stopped for that long (30 s: 緊急配備, 60 s: the helicopter and the 検問); `end`
     * finishes it a given way; `identify` brings the identification after a getaway forward.
     */
    const debugPursuit = {
      start: (kind: PatrolKind = "patrol", violation: keyof typeof VIOLATIONS = "signal") => {
        const tw = taxiWorld();
        if (!tw || !roadGraph || pursuitDirector.busy) return false;
        // 30 m behind the car, or further back if a unit (the last stop's, leaving) or a car is there.
        const back = headingVector(vehicle.quaternion());
        const spot = [30, 38, 46, 55]
          .map((d) => vehicle.position().addScaledVector(back, -d))
          .find((p) => isSpotClear(p, 5));
        if (!spot) return false;
        const unit = spawnPatrol(kind, vehicle.position());
        if (!unit) return false;
        unit.placeAt(spot, vehicle.yaw());
        unit.state = "cruising";
        const record = law.commit(VIOLATIONS[violation], gameNow(), 0, violationContext());
        if (!record) return false;
        police = unit;
        if (unit.witness(record) === "pursuit") startPursuit();
        return true;
      },
      /** Driving while suspended (to see a 第67条 stop): the licence suspended for `days`. */
      suspend: (days = 30) => {
        suspendedDays = days;
        law.state.suspended = true;
        return true;
      },
      flee: (seconds = 30) => pursuitDirector.debugAdvance(seconds),
      end: (how: Parameters<PursuitDirector["debugEnd"]>[0] = "gaveUp") => pursuitDirector.debugEnd(how),
      identify: () => pursuitDirector.debugIdentifyNow(),
      story: (kind: Parameters<PursuitDirector["debugStory"]>[0] = "arrest") =>
        pursuitDirector.debugStory(kind, law.state.log.slice(-4)),
      state: () => ({
        mode: pursuitDirector.chase
          ? "chase"
          : pursuitDirector.stop
            ? "stop"
            : pursuitDirector.story
              ? "story"
              : pursuitDirector.identify
                ? "identify"
                : null,
        heli: pursuitScene.heli.describe(
          pursuitDirector.chase?.lastSeen ?? null,
          groundY(pursuitScene.heli.root.position.x, pursuitScene.heli.root.position.z) ?? 0,
        ),
        heliToCar: Math.round(pursuitScene.heli.root.position.distanceTo(vehicle.position())),
        chase: pursuitDirector.chase
          ? {
              stage: pursuitDirector.chase.esc.stage,
              fleeing: pursuitDirector.chase.esc.fleeing,
              elapsed: Math.round(pursuitDirector.chase.esc.elapsed),
              units: pursuitDirector.chase.units.size,
              heli: pursuitScene.heli.state,
              checkpoint: pursuitScene.checkpoint.active,
            }
          : null,
        stop: pursuitDirector.stop
          ? {
              end: pursuitDirector.stop.end,
              disposal: pursuitDirector.stop.disposal,
              step: pursuitDirector.stop.steps[pursuitDirector.stop.at]?.id,
            }
          : null,
        story: pursuitDirector.story?.kind ?? null,
        identifyIn: pursuitDirector.identify ? Math.round(pursuitDirector.identify.left) : null,
        enforcing: enforcing(),
      }),
    };
    /**
     * Measuring the hitch of a violation (window.__game.debug.perf). `violation(kind, media, seconds)`
     * books one in the next frame with a bystander's post in that medium (photo or video: both are
     * shot), and reports the frames of the second before (`before`) and of `seconds` after it
     * (`after`: the longest gap and when, p50/p95, how many over 25 and 50 ms), each phase timed
     * meanwhile (perf.ts; `blocking` false is a wait on the GPU or the worker, not main-thread work)
     * and Chrome's long animation frames with their longest scripts. `spread(false)` puts the post,
     * the shot's renders, the developing and the screen grab back in the violation's frame, as
     * before (an A/B in one build); `spread(true)` spreads them again.
     */
    const debugPerf = {
      violation: async (
        kind: keyof typeof VIOLATIONS = "signal",
        media: "photo" | "video" = "video",
        seconds = 7,
      ) => {
        if (state !== "playing") return { error: "start a drive first (state is not playing)" };
        const before = frameStats(await watchFrames(1000));
        const t0 = performance.now();
        const watching = longFramesDuring(t0, watchFrames(seconds * 1000));
        // In a frame, as a violation is (after that frame's own update and render).
        const booked = await new Promise<ViolationRecord | null>((resolve) =>
          requestAnimationFrame(() => {
            forcedPost = media;
            try {
              resolve(book(VIOLATIONS[kind], gameNow(), 0));
            } finally {
              forcedPost = null;
            }
          }),
        );
        const { result, long } = await watching;
        const phases = perf.since(t0).map((p) => ({ ...p, ms: round(p.ms), at: round(p.at - t0) }));
        const totals: Record<string, { n: number; sum: number; max: number }> = {};
        for (const p of phases) {
          const t = (totals[p.phase] ??= { n: 0, sum: 0, max: 0 });
          t.n++;
          t.sum = round(t.sum + p.ms);
          t.max = Math.max(t.max, p.ms);
        }
        const post = social.posts.find((p) => p.record === booked) ?? null;
        return {
          booked: booked?.kind ?? null,
          spread: isSpread,
          // When it went up and when its photo came in: the phases post.publish and shot.develop (at + ms).
          post: post ? { media: post.media, hasPhoto: Boolean(post.photo) } : null,
          before,
          after: frameStats(result),
          totals,
          phases,
          long,
        };
      },
      spread: (on = true) => {
        isSpread = on;
        witnessShot.gate.isOpen = !on;
        darkroom.inline = !on;
        return on;
      },
      /** The phases timed in the last `ms` (perf.ts). */
      phases: (ms = 10000) => perf.since(performance.now() - ms),
    };
    // Background tabs pause rAF; `advance` lets automated checks drive frames explicitly.
    // MessageChannel yields to network/decoder tasks without hidden-tab timer throttling.
    const yieldTask = () =>
      new Promise<void>((r) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => r();
        ch.port2.postMessage(0);
      });
    const advance = async (seconds: number, keys: string[] = []) => {
      for (const code of keys) window.dispatchEvent(new KeyboardEvent("keydown", { code }));
      const frames = Math.round(seconds * 60);
      for (let i = 0; i < frames; i++) {
        step(performance.now());
        await yieldTask();
      }
      for (const code of keys) window.dispatchEvent(new KeyboardEvent("keyup", { code }));
    };
    // The multi-view review's camera and targets (scripts/qa/views.ts, knowledge/review-loop.md).
    // Imported here, in the dev block, so the production bundle never contains it.
    const { createViewHooks } = await import("./debug/viewHooks");
    const viewHooks = createViewHooks({
      scene,
      camera,
      frame: () => frame,
      groundEllipsoidal: (lat, lon) => drawnEllipsoidalAt(dem, lat, lon),
      ellipsoidal: (lat, lon, h) => dem.ellipsoidal(lat, lon, h),
      groundY,
      setDebugCamera: (fn) => (debugCamera = fn),
      carPosition: () => vehicle.position(),
      landmarks: landmarkEntries,
      signs,
      guide: guideSigns,
      deckSigns: expresswaySigns,
      control,
      env,
      baseUrl: import.meta.env.BASE_URL,
      onPlaced: (isPlaced) => {
        blur.level = isPlaced ? "off" : GRAPHICS.settings.motionBlur;
        isDebugCameraPlaced = isPlaced;
      },
      hiddenWhilePlaced: () => [ribbon.object],
      hideables: {
        traffic: () => traffic.objects(),
        pedestrians: () => pedestrians.list.map((p) => p.object),
        // Hidden through the poles' own switch: their update() sets the meshes' visible every frame.
        utilityPoles: () => {
          utilityPoles.suppress();
          return [];
        },
        signboards: () => {
          signboards.suppress();
          return [];
        },
        streetTrees: () => {
          streetTrees.suppress();
          return [];
        },
      },
      loadState: () => ({
        isRoadsLoading: roadsLoading,
        hasRoads: roadGraph !== null,
        buildingsProgress: buildings.loadProgress(),
        terrainComplete: terrain.isSquareComplete(),
        farPending: buildings.farPendingCount,
        farProgress: buildings.farLoadProgress(),
        // A view placed far from the last planting waits for its woods (woodsDue is false while planting).
        woodsPending: isWoodsPlanting || woodsDue(camera.position),
      }),
    });
    // Steady-speed drives over the expressway decks (src/debug/expresswayDrive.ts), ?expressway only.
    const { createExpresswayHooks } = await import("./debug/expresswayDrive");
    const expresswayHooks = expressway
      ? createExpresswayHooks({
          graph: () => roadGraph,
          vehicle,
          decks: expressway,
          setDrive: (fn) => (debugDrive = fn),
          snapCamera: () => chase.snap(),
          groundY,
          // A drive with an accident or a pursuit on does not count: an arrest freezes the car.
          blocker: () =>
            emergency.incident !== null
              ? "incident"
              : emergency.pursuit !== null
                ? "pursuit"
                : law.state.suspended
                  ? "license-suspended"
                  : null,
          autopilot: {
            start: (target) => {
              startAutopilot(target, true);
              return autopilot !== null;
            },
            driver: () => autopilot?.driver ?? null,
            input: () => autopilot?.input ?? null,
            violations: () => law.state.log,
            toLocal: (lat, lon) => {
              const v = frame.toLocal(lat, lon, frame.origin.h);
              return v.setY(0);
            },
          },
          traffic: () => traffic.expresswayStats(),
          toGeodetic: (p) => {
            const g = frame.toGeodetic(p);
            return { lat: Number(g.lat.toFixed(6)), lon: Number(g.lon.toFixed(6)) };
          },
          nearCars: () => {
            const p = vehicle.position();
            const yaw = vehicle.yaw();
            const out: Array<{ ahead: number; side: number; up: number; mps: number }> = [];
            traffic.forEachCar((o, mps) => {
              const dx = o.position.x - p.x;
              const dz = o.position.z - p.z;
              const isNear = Math.hypot(dx, dz) < 30;
              if (!isNear) return;
              const ahead = dx * Math.sin(yaw) + dz * Math.cos(yaw);
              const side = dx * Math.cos(yaw) - dz * Math.sin(yaw);
              const r = (v: number) => Math.round(v * 10) / 10;
              out.push({ ahead: r(ahead), side: r(side), up: r(o.position.y - p.y), mps: r(mps) });
            });
            return out;
          },
          placeTraffic: (xid, share, kmh) => {
            const seg = roadGraph?.segments.find((x) => x.line.xid === xid);
            if (!seg) return false;
            traffic.placeCar(seg, seg.length * share, kmh / 3.6);
            return true;
          },
        })
      : null;
    Object.assign(window, {
      __game: {
        get presentedFrames() {
          return presentedFrames;
        },
        scene,
        camera,
        renderer,
        renderInfo,
        composer,
        bloom,
        lensFlare,
        world,
        terrain,
        water,
        buildings,
        vehicle,
        // The light switch and beam (the review's state.headlamps sets them: scripts/qa/views.ts).
        controls,
        audio,
        dem,
        field,
        env,
        farLights,
        missions,
        transit,
        // The roadway riders (null under ?traffic=full or ?riders=off; scripts/qa/bicycles.ts).
        bicycles,
        advance,
        start: () => startButton.click(),
        // The autopilot cruising (or to `to`), as the A key does (scripts/qa/bicycles.ts).
        startAutopilot: (to?: Vector3) => startAutopilot(to, true),
        pedestrians,
        // What the street crowd's target is worked out from (updateCrowd; scripts/qa/crowd-hour.ts).
        getCrowd: () => ({
          town: crowdTown ? `${crowdTown.ward} ${crowdTown.town}` : null,
          density: crowdTown?.density ?? null,
          dayDensity: crowdTown?.dayDensity ?? null,
          crowdScale: QUALITY.crowdScale,
          raining: env.isRaining(),
        }),
        traffic,
        control,
        getRoadGraph: () => roadGraph,
        emergency,
        phone,
        law,
        walker,
        ribbon,
        getAutopilot: () => autopilot,
        pavements,
        getTaxi: () => taxi,
        getPolice: () => police,
        getPatrols: () => patrols,
        getMission: () => missions.current,
        kerbside,
        chainSpots,
        furniture,
        rooftops,
        streetLights,
        utilityPoles,
        // The railway viaducts and embankments (lastPlan / lastEmbankments: the QA's counts and probes).
        railViaducts,
        signboards,
        streetTrees,
        orbis,
        guideSigns,
        groundY,
        // Staging for the teaser and tests: the screens behind events that take long to set up.
        debug: {
          roads: {
            builder: roadBuilder,
            surface: roadSurface,
            rebuild: buildRoadNetwork,
            input: () => ({
              lines: roadLines,
              regs: roadRegs,
              origin: frame.origin,
              center: roadDataCenter,
              loading: roadsLoading,
            }),
            recenter: () => recenter(true),
            warp: warpTo,
          },
          // The loading screen in progress and what it waits for (scripts/qa/measure-arrival.mjs).
          arrival: () =>
            arriving && {
              kind: arriving.kind,
              to: arriving.label,
              lifted: arriving.lifted,
              clockMs: arriving.clockMs,
              gatesMs: { ...arriving.gatesMs },
              gates: arrivalGates(),
              pavingWanted,
              pavingLaid,
              pavingWaitedMs: Math.round(performance.now() - pavingWantedAt),
            },
          // Every building the feet rule read since the start (scripts/qa/building-feet.ts).
          buildingFeet: () => buildings.feetSurvey(),
          // 踏切 (levelCrossings.ts): hold every crossing in one phase of its cycle for a shot, or
          // null to let them run (levelCrossingCycle.ts forceCrossingPhase), and the placed ones.
          crossings: {
            force: (phase: CrossingPhase | null) => forceCrossingPhase(phase),
            placed: () =>
              control.levelCrossings.map((c) => ({
                id: c.id,
                kind: c.kind,
                signalled: c.signalled,
                tracks: c.tracks.length,
                stops: c.stops.length,
                state: control.crossingStateOf(c),
                at: frame.toGeodetic(c.centre),
              })),
          },
          openTicket,
          endDay,
          flashScreen,
          startPursuit,
          gameNow: () => env.now().getTime(),
          pursuit: debugPursuit,
          perf: debugPerf,
          // The sign face pools (layers in use, MB) and the lamps the faces return (G3).
          signFaces: debugSignFaces,
          // 標識の貫通のルール X1–X8 (src/world/signClash, scripts/qa/signClashes.ts) over the signs
          // standing now: the decks everywhere, the buildings within `radius` of the car (their
          // colliders stand within BUILDING_COLLIDER_RADIUS of it; a margin for the tiles' spheres).
          signClashes: (radius = BUILDING_COLLIDER_RADIUS - 60) =>
            signClashReport({
              parts: [
                ...signs.debugClashParts("plate"),
                ...guideSigns.debugClashParts(),
                ...(deckPlates?.debugClashParts("deck") ?? []),
                ...(expresswaySigns?.debugClashParts() ?? []),
                ...control.debugClashParts(),
                ...streetLights.debugClashParts(),
                ...utilityPoles.debugClashParts(),
                ...streetTrees.debugClashParts(vehicle.position()),
                ...kerbside.debugClashParts(),
              ],
              decks: roadGraph ? new DeckOverhead(roadGraph) : null,
              mouths: control.crosswalkMouths,
              streets: roadGraph ? { graph: roadGraph, kerb: control.kerb } : null,
              railSlabsAt: (x, z) => railViaducts.slabsAt(x, z),
              world,
              colliders: buildings.tileColliders(),
              frame,
              focus: vehicle.position(),
              radius,
            }),
          // The last 2,000 log lines: logs.query({ event: /^pursuit_/ }), logs.chain("vio-…"), logs.jsonl().
          logs: recentLogs,
          camera: viewHooks.camera,
          targets: viewHooks.targets,
          signals: viewHooks.signals,
          settled: viewHooks.settled,
          expressway: expresswayHooks,
        },
        getPursuit: () => pursuitDirector,
        social,
        witnessPhones,
        getHome: () => home,
        getMode: () => mode,
        nav,
        patrol,
        stamps,
        getApplied: () => roadApplied,
        getRegs: () => roadRegs,
        speedLimit,
        planRoute,
        isInForce,
        parkingPlace,
        getFrame: () => frame,
        getState: () => state,
        naviTv,
        mirrorCharms,
        setDebugCamera: (fn: typeof debugCamera) => (debugCamera = fn),
        expressway,
      },
    });
  }
  requestAnimationFrame(tick);
}

main().catch((error: unknown) => {
  captureFailure("fatal", error);
  setLoading(() => i18n.t("loading.failed", { error: String(error) }), 0);
});
