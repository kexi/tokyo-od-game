#pragma once
#include <filesystem>
#include <optional>
#include <stdexcept>

namespace tokyo {
struct Catalog;
struct City;
struct Assets;
struct Materials;
struct Game;
} // namespace tokyo

inline void require(bool condition, const char* what) {
    if (!condition)
        throw std::runtime_error(what);
}

void checkAtlas(const tokyo::Catalog& catalog);
void checkStartMap(const tokyo::Catalog& catalog, const tokyo::City& city);
void checkWideMap(const tokyo::Catalog& catalog, const tokyo::City& city);
void checkPhysics(const tokyo::Catalog& catalog);
void checkCollisions(const tokyo::Catalog& catalog, tokyo::City& city);
void checkSignals(const tokyo::Catalog& catalog);
tokyo::City straightRoad(float width = 12);
void measurePhysics(const tokyo::Catalog& catalog);
void measureOfflineRoutes(const tokyo::Catalog& catalog);
void checkRainGlass();
// 警察's pure rules: stages, the law, the stop, the story, sight and the helicopter, and the ledger of
// Game (Pursuit.cpp).
void checkPursuit(const tokyo::Catalog& catalog);
// 事故対応 and ひき逃げ (HitAndRun.cpp).
void checkHitAndRun(const tokyo::Catalog& catalog);
// The 駐車監視員 in the street (Wardens.cpp): their walk by the patrol's times and round what stands in the
// way, when they go, and their model.
void checkWardens(const tokyo::Catalog& catalog);
void checkWardenModels(const tokyo::Assets& assets);
// The ways laid for cars left all over the saved surveys of every departure (drive-tests --check-wardens).
void checkWardenWays(const tokyo::Catalog& catalog, const std::filesystem::path& tiles);
// The story panels' pictures (tests/StoryArt.cpp), called by checkPursuit.
void checkStoryArt();
// The roadside stop of `game` answered as a driver taking every first answer (Enter) would, the ticket
// taken and the moment's replay left at once; whether it is over within `seconds` of play.
bool answerStop(tokyo::Game& game, float seconds);
// 警察's stage 3: the helicopter, the 検問 and its officer (PursuitScene.cpp), and their models.
void checkStageThree(const tokyo::Catalog& catalog);
void checkStageThreeModels(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// オービス: placing police.json's devices and their 予告看板 on the roads, and the camera line (Orbis.cpp).
void checkOrbis(const tokyo::Catalog& catalog);
// The screenshot: its name, the darkroom that writes it and a violation's screen, what the player is told and
// the shutter's flash; a bystander's photo developed as the Web does (tests/fixtures/photoDevelop.json)
// (Photo.cpp).
void checkPhoto(const tokyo::Catalog& catalog);
// オービス stood: the parts' layout, the models Assets imports, and the feet a real City reserves and walls.
void checkOrbisModels(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// How many cars, people and bicycles the hour, the town and the rain ask for, the towns' densities they
// start from and the sources' credits (StreetDemand.cpp).
void checkStreetDemand(const tokyo::Catalog& catalog);
// 画質: presets, rows, the stored settings and the old quality (Settings.cpp).
void checkGraphics(const tokyo::Catalog& catalog);
// The toolbar and the key table it reads its keycaps from (Settings.cpp).
void checkToolbar(const tokyo::Catalog& catalog);
void checkArrival(const tokyo::Catalog& catalog, const tokyo::City& city);
// The aerial photo on the ground without the GPU: rules, window, mapping, pictures, state, fetch
// (Ground.cpp).
void checkGround(const tokyo::Catalog& catalog);
// The city's ground's top is Terrain, laid out as the paving was (Ground.cpp).
void checkGroundSurface(const tokyo::Catalog& catalog, const tokyo::Materials& materials);
void checkGlassWiring(const tokyo::Catalog& catalog);
void checkCharm(const tokyo::Catalog& catalog);
// ジャイロ操作: the filter, the settings and GCMotion's readings (Tilt.cpp).
void checkTilt(const tokyo::Catalog& catalog);
void checkCharmDrawing(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// Random autopilot trips on the recorded streets of every departure (drive-tests --check-pilot-trips).
// `firstTrip` of each departure on: the ones before are drawn and not driven. At `hour` (the rules in force
// then, such as the 路線バス等専用通行帯 of 7:00–9:30), 13:00 without one. `tripsFile`: the trips'
// ends, written where the file is not there and driven as written where it is, with a line for each drive
// (pilot_trip_result). The trips are drawn from the City's roads by number, so two builds of the streets
// (--no-web-roads) draw different ones, and a comparison needs the same.
void checkPilotTrips(const tokyo::Catalog& catalog, const std::filesystem::path& tiles, int tripsPerStart,
                     int firstTrip = 1, std::optional<float> hour = {},
                     const std::filesystem::path& tripsFile = {});
// Every 可搬式 unit of `days` game days on the saved surveys of every departure out of the lanes by
// LANE_CLEAR (drive-tests --check-portable-lanes, PortableLanes.cpp).
void checkPortableLanes(const tokyo::Catalog& catalog, const std::filesystem::path& tiles, int days);
// The web's streets kept off the pavements, in the native cuttings, and the pilot on its own
// level there (WebStreets.cpp).
void checkWebStreets(const tokyo::Catalog& catalog);
void checkPoles();
// The made-up chains' fronts, signs and canopies, their pages and a City's walls (ChainSpots.cpp).
void checkChainSpots(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// The 屋上の設備: the Web's rules and plans from tests/fixtures/rooftops.json, the roof read from a
// building, the decks they keep out of, the models and a City's Scene (Rooftops.cpp).
void checkRooftops(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// The 袖看板: the Web's rules and plans from tests/fixtures/signboards.json, the walls turned outwards, the
// decks, the shops, a City's plan, the faces' pages and the signs a Scene bakes (Signboards.cpp).
void checkSignboards(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
void checkPoleCity(const tokyo::Catalog& catalog);
// The expressway's named places and ramp chains from the shipped tiles (ExpresswaySpots.cpp).
void checkExpresswaySpots(const tokyo::Catalog& catalog);
// 移動 to the expressway: the deck hold, the landing on a chunk, R back onto a deck, the list
// (ExpresswayWarp.cpp).
void checkExpresswayWarp(const tokyo::Catalog& catalog);
// A ramp's foot joined to the street, and an entrance's car on that street (RampJoin.cpp).
void checkRampJoin(const tokyo::Catalog& catalog);
// The checks, boards and ETC gate at the entrances (Entrance.cpp).
void checkEntrance(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// The 103-A and 104 on the streets before the entrances (EntranceBoards.cpp).
void checkEntranceBoards(const tokyo::Catalog& catalog, const tokyo::Assets& assets);
// Buildings cut down below the raised decks (DeckCuts.cpp).
void checkDeckCuts(const tokyo::Catalog& catalog);

struct BendTrial {
    bool complete = false;
    int ticks = 0;
    float peakError = 0, peakSteerRate = 0;
    double totalError = 0;
};
BendTrial bendTrial(float radius, float speed, float arc, float rain);

struct MergeTrial {
    bool valid = false, overlap = false, cleared = false;
    float maxSpeedLoss = 0;
};
MergeTrial mergeTrial(const tokyo::City& city, int degrees, float lead, float speed, float difference,
                      float speedDifference, bool reversed);
tokyo::City slopingBend();
MergeTrial passingTrial(const tokyo::City& city, float leadA, float leadB, float speedA, float speedB,
                        bool reversed);

struct CrossingTrial {
    bool valid = false, overlap = false, crossed = false, cleared = false, retreated = false;
    float maxSpeedLoss = 0;
};
CrossingTrial crossingTrial(const tokyo::City& city, bool truck, float lead, float speed, float skew,
                            float walkingSpeed, float progress, int side, float radius);
