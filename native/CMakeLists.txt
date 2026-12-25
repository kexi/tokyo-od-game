cmake_minimum_required(VERSION 3.24)
# One version for both editions: the Web game's package.json (also the app's CFBundleShortVersionString).
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../package.json" package_json)
string(JSON package_version GET "${package_json}" version)
project(TokyoOpenDrive VERSION ${package_version} LANGUAGES CXX)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/../package.json")

if(NOT APPLE)
    message(FATAL_ERROR "Tokyo Open Drive requires macOS and a Metal GPU")
endif()

set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
set(ROOT "${CMAKE_CURRENT_SOURCE_DIR}/..")
set(CACHE_DIR "${CMAKE_BINARY_DIR}/.." CACHE PATH "Verified source downloads")
set(DRIVE_OUTPUT_DIR "${ROOT}/out" CACHE PATH "Directory for the application and its CLI link")
include(Dependencies.cmake)
include(EventList.cmake)
include(StreetRules.cmake)
include(OrbisRules.cmake)
include(ExpresswayRules.cmake)
include(EntranceRules.cmake)
include(EntranceBoardRules.cmake)
include(AtlasRules.cmake)
include(LoadingRules.cmake)
include(TideRules.cmake)
include(PhysicsRules.cmake)
include(CabinRules.cmake)
include(LawRules.cmake)
include(PursuitRules.cmake)
include(OpticsRules.cmake)
include(FarLightRules.cmake)
include(VolumeRules.cmake)
include(VolumeCredits.cmake)
include(GroundRules.cmake)
include(GraphicsRules.cmake)
include(ToolbarRules.cmake)
include(StampRules.cmake)
include(SanctionRules.cmake)
include(WordingRules.cmake)
include(TiltRules.cmake)
include(RecordRules.cmake)
include(TicketRules.cmake)
include(PhotoRules.cmake)

# Match the Web driver's length allowances (rounded for trucks) and actual model widths.
read_rules(driving game/autoTraffic)
read_rules(pilot game/autoDriver)
read_rules(vehicles game/vehicleModels)
read_rules(traffic world/traffic-ai)
read_rules(streetLife world/streetLifeAssumptions)
set(header "#pragma once\nnamespace tokyo::body {\n")
foreach(key OWN_HALF OWN_WIDTH_HALF OTHER_WIDTH_HALF IN_LANE LINED_UP TURN_LINED_UP)
    decimal(${key} driving "const ${key} = ([0-9]+[.][0-9]+);")
endforeach()
extract(TURN_CROSS_CLEAR driving "const TURN_CROSS_CLEAR = ([0-9]+);")
extract(ENTRY_LOOK_M traffic "const ENTRY_LOOK_M = ([0-9]+);")
string(REGEX MATCH "value: [{] widerBy: ([0-9.]+), paceMps: [0-9.]+, marginS: ([0-9.]+), reachM: ([0-9.]+) [}]" entry "${streetLife}")
if(NOT entry)
    message(FATAL_ERROR "Missing ROADWAY_ENTRY_YIELD in streetLifeAssumptions")
endif()
string(APPEND header "inline constexpr float widerBy = float(${CMAKE_MATCH_1}), entryMargin = float(${CMAKE_MATCH_2}), entryReach = float(${CMAKE_MATCH_3});\n")
decimal(YIELD_TIME pilot "const YIELD_TIME = ([0-9]+[.][0-9]+);")
foreach(key TURN_EXIT_M TURN_LOOK_M)
    extract(${key} pilot "const ${key} = ([0-9]+);")
endforeach()
# 第50条 (autoDriver.ts junctions): the junctions looked at, behind and ahead of the car; how far over
# the box's start counts as inside it; how slow a vehicle beyond is standing; the room past the box
# beyond the car's own length; how far short of the box it stops. The box's least half (autoTraffic.ts
# junctionsAhead).
foreach(key BOX_BEHIND_M BOX_AHEAD_M BOX_SLOW_MPS BOX_SHORT_M)
    extract(${key} pilot "export const ${key} = ([0-9]+);")
endforeach()
foreach(key BOX_INSIDE_M BOX_ROOM_M)
    decimal(${key} pilot "export const ${key} = ([0-9]+[.][0-9]+);")
endforeach()
extract(BOX_HALF_MIN_M driving "export const BOX_HALF_MIN_M = ([0-9]+);")
string(REGEX MATCH "value: [{] clearM: ([0-9]+), marginS: ([0-9.]+), reachM: ([0-9]+), cars: (true|false) [}]" turn "${traffic}")
if(NOT turn)
    message(FATAL_ERROR "Missing RIGHT_TURN_YIELD in traffic-ai")
endif()
string(APPEND header "inline constexpr float turnClear = float(${CMAKE_MATCH_1}), turnMargin = float(${CMAKE_MATCH_2});\n")
string(APPEND header "inline constexpr int turnReach = ${CMAKE_MATCH_3};\ninline constexpr bool yieldToCars = ${CMAKE_MATCH_4};\n")
foreach(model bus truck10t)
    string(REGEX MATCH "${model}: ([0-9.]+)," length "${driving}")
    if(NOT length)
        message(FATAL_ERROR "Missing ${model} length in autoTraffic")
    endif()
    string(APPEND header "inline constexpr float ${model}HalfLength = float(${CMAKE_MATCH_1});\n")
    decimal(${model}Width vehicles "${model}: [[][0-9.]+, ([0-9]+[.][0-9]+),")
endforeach()
string(APPEND header "}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/VehicleRules.hpp" CONTENT "${header}" @ONLY)

include(KerbsideRules.cmake)
include(FacadeRules.cmake)
include(PoleRules.cmake)
include(ChainSpotRules.cmake)
include(RooftopRules.cmake)
include(SignboardRules.cmake)
include(SkyRules.cmake)
include(TreeRules.cmake)

# The shader may also be compiled from the app bundle at runtime. Generate the
# CPU indices from that enum so adding a finish cannot shift instrument IDs.
set(shader "${CMAKE_CURRENT_SOURCE_DIR}/src/Drive.metal")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${shader}")
file(READ "${shader}" msl)
string(REGEX MATCH "enum Surface : uint[ \t\r\n]*[{]([^}]+)[}]" surface_enum "${msl}")
if(NOT surface_enum)
    message(FATAL_ERROR "Drive.metal must define the Surface material IDs")
endif()
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/Surface.hpp"
    CONTENT "#pragma once\n#include <cstdint>\nnamespace tokyo { enum Surface : std::uint32_t { ${CMAKE_MATCH_1} }; }\n" @ONLY)
# The wires' least drawn width and their coverage gain live in the shader, which the app also builds
# from its bundle at runtime: stop the build when either differs from the Web's wireMaterial.
foreach(pair "WIRE_PIXELS;dist[.]mul[(]pixelAtOneMetre[)][.]mul[(]([0-9.]+)[)]"
             "WIRE_GAIN;varying[(]radius[.]div[(]half[)][)][.]mul[(]([0-9.]+)[)]")
    list(GET pair 0 constant)
    list(GET pair 1 pattern)
    string(REGEX MATCH "${pattern}" found "${poleCode}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${constant} from utilityPoles")
    endif()
    set(web "${CMAKE_MATCH_1}")
    string(REGEX MATCH "constant float ${constant}=([0-9.]+);" found "${msl}")
    if(NOT found OR NOT CMAKE_MATCH_1 STREQUAL web)
        message(FATAL_ERROR "Drive.metal's ${constant} (${CMAKE_MATCH_1}) is not utilityPoles' ${web}")
    endif()
endforeach()

add_library(drive STATIC
    src/Atlas.cpp src/AtlasGame.cpp src/AtlasTiles.cpp src/AtlasPaint.cpp src/Vehicle.cpp src/Suspension.cpp src/Collision.cpp src/TrafficContacts.cpp src/TrafficSpacing.cpp
    src/Benchmark.cpp src/BuildingRecords.cpp src/Cabin.cpp src/CharmRig.cpp src/Tilt.cpp src/PadMotion.cpp src/RainGlass.cpp src/City.cpp src/Clock.cpp src/Closures.cpp src/Game.cpp src/Graphics.cpp src/Driving.cpp src/SignalLaw.cpp src/StreetLaw.cpp src/SectionLaw.cpp src/Overtake.cpp src/LanePlan.cpp src/ParkingLaw.cpp src/Wardens.cpp src/Facade.cpp src/FarLights.cpp src/FarGround.cpp src/FarSkyline.cpp src/Geometry.cpp src/Ground.cpp src/GuidePlan.cpp src/GuideArt.cpp src/AreaMap.cpp src/RoadPaint.cpp src/Kerbs.cpp src/Models.cpp src/Tiles.cpp src/Traffic.cpp src/TrafficControl.cpp src/WebRoads.cpp
    src/Navigation.cpp src/LaneClearance.cpp src/Expressway.cpp src/DeckCuts.cpp src/ExpresswayMesh.cpp src/ExpresswaySpots.cpp src/ExpresswayWarp.cpp src/Entrance.cpp src/EntranceBoards.cpp src/EntranceBoardArt.cpp src/RampJoin.cpp src/Crossings.cpp src/Footpaths.cpp src/Underpass.cpp src/UnderpassMesh.cpp src/StreetFit.cpp src/StreetBridges.cpp src/Structures.cpp src/Stream.cpp src/Fetch.cpp src/Images.cpp src/Assets.cpp src/Log.cpp src/Schemas.cpp src/Automation.cpp src/FrameView.cpp src/Commands.cpp src/Link.cpp src/LocalSocket.cpp src/Sky.cpp
    src/Render.cpp src/GpuDriven.cpp src/Optics.cpp src/Overlay.cpp src/Keys.cpp src/Toolbar.cpp src/LoadingScreen.cpp src/Sound.cpp src/Platform.cpp src/Kerbside.cpp src/Pavement.cpp src/SidewalkPlan.cpp src/StreetChains.cpp src/StreetPlan.cpp src/UtilityPoles.cpp src/PolePosters.cpp src/ChainSpots.cpp src/Rooftops.cpp src/Signboards.cpp src/Townscape.cpp src/Waterways.cpp src/RiverCrossings.cpp src/Seasons.cpp src/Tide.cpp src/ReleaseNotes.cpp src/Stamp.cpp src/Licence.cpp src/Violations.cpp src/Pursuit.cpp src/PursuitScene.cpp src/Emergency.cpp src/Police.cpp src/PoliceChase.cpp src/PoliceScene.cpp src/PoliceStop.cpp src/PoliceStory.cpp src/StoryArt.cpp src/TicketForm.cpp src/Orbis.cpp src/Photo.cpp src/PhotoDevelop.cpp)
target_compile_features(drive PUBLIC cxx_std_20)
target_compile_options(drive PRIVATE -Wall -Wextra -Wpedantic -Werror=return-type -Werror=dangling)
target_include_directories(drive PUBLIC src)
target_include_directories(drive SYSTEM PUBLIC "${CACHE_DIR}" "${draco_src}/src" "${CMAKE_BINARY_DIR}")
target_link_libraries(drive PUBLIC Apple::MetalCpp draco::draco nlohmann_json_schema_validator "-framework AppKit"
    "-framework CoreGraphics" "-framework CoreText" "-framework ImageIO"
    "-framework CoreML" "-framework AudioToolbox" "-framework AVFAudio" "-framework GameController" "-framework CoreFoundation" "-framework JavaScriptCore" objc curl z)
target_precompile_headers(drive PRIVATE <nlohmann/json.hpp>)

set_source_files_properties(src/Sky.cpp src/GpuDriven.cpp PROPERTIES COMPILE_OPTIONS "-fblocks")
add_executable(sky-model EXCLUDE_FROM_ALL tools/SkyModel.cpp)
target_include_directories(sky-model PRIVATE src)
target_compile_features(sky-model PRIVATE cxx_std_20)
execute_process(COMMAND /usr/bin/xcrun --find coremlcompiler
    RESULT_VARIABLE coreml_status OUTPUT_VARIABLE coremlcompiler OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(coreml_status EQUAL 0)
    add_custom_command(OUTPUT "${CMAKE_BINARY_DIR}/Sky.mlmodelc/coremldata.bin"
        COMMAND sky-model "${CMAKE_BINARY_DIR}/Sky.mlmodel"
        COMMAND "${coremlcompiler}" compile "${CMAKE_BINARY_DIR}/Sky.mlmodel" "${CMAKE_BINARY_DIR}"
        DEPENDS sky-model VERBATIM)
    add_custom_target(build-sky DEPENDS "${CMAKE_BINARY_DIR}/Sky.mlmodelc/coremldata.bin")
else()
    message(STATUS "coremlcompiler unavailable. Using CPU sky visibility.")
endif()

set(APP "Tokyo Open Drive")
add_executable(TokyoOpenDrive MACOSX_BUNDLE src/Main.cpp)
target_link_libraries(TokyoOpenDrive PRIVATE drive)
set_target_properties(TokyoOpenDrive PROPERTIES
    OUTPUT_NAME "${APP}"
    MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist.in"
    RUNTIME_OUTPUT_DIRECTORY "${DRIVE_OUTPUT_DIR}")

# Always refresh the app's resources, even when only a data tile or the Metal source changed.
set(bundle "$<TARGET_BUNDLE_DIR:TokyoOpenDrive>")
set(resources "${bundle}/Contents/Resources")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${ROOT}/src/world/pavements.ts" "${ROOT}/src/game/roadNames.ts")
# Keep endpoint IDs and the operator vocabulary in the same source of truth as the Web edition.
file(STRINGS "${ROOT}/src/world/pavements.ts" pavement_lines REGEX "_tran_mvt_lod2\"")
list(LENGTH pavement_lines ward_count)
if(NOT ward_count EQUAL 23)
    message(FATAL_ERROR "Expected 23 pavement sources")
endif()
file(WRITE "${CMAKE_BINARY_DIR}/pavements.txt" "")
foreach(line IN LISTS pavement_lines)
    string(REGEX MATCH "[a-zA-Z0-9_/-]+_tran_mvt_lod2" slug "${line}")
    file(APPEND "${CMAKE_BINARY_DIR}/pavements.txt" "${slug}\n")
endforeach()
file(READ "${ROOT}/src/game/roadNames.ts" road_names)
string(REGEX MATCH "OPERATOR_WORDS = \\[[^]]+\\]" words "${road_names}")
string(REGEX MATCHALL "\"[^\"]+\"" quoted "${words}")
if(NOT quoted)
    message(FATAL_ERROR "Missing operator vocabulary")
endif()
file(WRITE "${CMAKE_BINARY_DIR}/names.txt" "")
foreach(name IN LISTS quoted)
    string(REPLACE "\"" "" name "${name}")
    file(APPEND "${CMAKE_BINARY_DIR}/names.txt" "${name}\n")
endforeach()
if(TARGET build-sky)
    add_custom_target(install-sky
        COMMAND /usr/bin/rsync -a --delete "${CMAKE_BINARY_DIR}/Sky.mlmodelc/" "${resources}/Sky.mlmodelc/"
        DEPENDS build-sky TokyoOpenDrive VERBATIM)
endif()
set(icon "${CMAKE_BINARY_DIR}/Drive.icns")
add_custom_command(OUTPUT "${icon}"
    COMMAND "${CMAKE_COMMAND}" "-DINPUT=${ROOT}/public/icon-192.png" -P "${CMAKE_CURRENT_SOURCE_DIR}/Icon.cmake"
    DEPENDS "${ROOT}/public/icon-192.png" "${CMAKE_CURRENT_SOURCE_DIR}/Icon.cmake" VERBATIM)
add_custom_target(package-mac ALL
    COMMAND "${CMAKE_COMMAND}" -E make_directory "${resources}/licenses"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different
        "${ROOT}/LICENSE" "${icon}" "${ROOT}/public/icon-192.png" "${CMAKE_CURRENT_SOURCE_DIR}/src/Drive.metal" "${CMAKE_CURRENT_SOURCE_DIR}/src/Cull.metal"
        "${CMAKE_BINARY_DIR}/pavements.txt" "${CMAKE_BINARY_DIR}/names.txt"
        "${resources}"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${metal_src}/LICENSE.txt" "${resources}/licenses/Metal-cpp.txt"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${draco_src}/LICENSE" "${resources}/licenses/Draco.txt"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${schema_src}/LICENSE" "${resources}/licenses/JSON-Schema.txt"
    COMMAND /usr/bin/rsync -a --delete "${CMAKE_CURRENT_SOURCE_DIR}/schemas/" "${resources}/schemas/"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${CMAKE_BINARY_DIR}/benchmark.schema.json" "${resources}/schemas/"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${CACHE_DIR}/JSON-LICENSE.txt"
        "${CACHE_DIR}/EARCUT-LICENSE.txt" "${resources}/licenses"
    COMMAND /usr/bin/rsync -a --delete "${ROOT}/public/data/" "${resources}/data/"
    COMMAND /usr/bin/rsync -a --delete "${ROOT}/public/models/" "${resources}/models/"
    COMMAND /usr/bin/rsync -a --delete "${ROOT}/assets/" "${resources}/assets/"
    COMMAND /usr/bin/rsync -a --delete "${ROOT}/release-notes/" "${resources}/release-notes/"
    COMMAND "${CMAKE_COMMAND}" "-DOUT=${resources}/release.txt" "-DVERSION=${PROJECT_VERSION}"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/ReleaseInfo.cmake"
    COMMAND "${CMAKE_COMMAND}" "-DOUT=${resources}/build.txt" "-DVERSION=${PROJECT_VERSION}"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/BuildId.cmake"
    COMMAND "${CMAKE_COMMAND}" -E create_symlink "${APP}.app/Contents/MacOS/${APP}" "${DRIVE_OUTPUT_DIR}/drive"
    # The web's road computation (just build-web-roads writes both files), and the entitlement
    # JavaScriptCore compiles with (allow-jit): without it the script is interpreted, some ten times
    # slower, whether or not the runtime is hardened. A signature for distribution needs it too.
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${ROOT}/.cache/shared-roads/web-roads.js"
        "${ROOT}/.cache/shared-roads/web-roads.json" "${resources}"
    COMMAND /usr/bin/codesign --force --sign - --timestamp=none
        --entitlements "${CMAKE_CURRENT_SOURCE_DIR}/App.entitlements" "${bundle}"
    DEPENDS TokyoOpenDrive "${icon}" VERBATIM)

if(TARGET install-sky)
    add_dependencies(package-mac install-sky)
endif()

enable_testing()
add_executable(drive-tests EXCLUDE_FROM_ALL tests/Tests.cpp tests/Atlas.cpp tests/Physics.cpp tests/Collisions.cpp tests/PhysicsSweep.cpp tests/OfflineRoutes.cpp
    tests/Poles.cpp tests/ChainSpots.cpp tests/Rooftops.cpp tests/Signboards.cpp tests/Signals.cpp tests/PilotTrips.cpp tests/PortableLanes.cpp tests/ExpresswaySpots.cpp tests/ExpresswayWarp.cpp tests/Entrance.cpp tests/EntranceBoards.cpp tests/RampJoin.cpp tests/DeckCuts.cpp tests/RainGlass.cpp tests/Charm.cpp tests/Tilt.cpp tests/Arrival.cpp tests/Settings.cpp tests/Ground.cpp tests/Pursuit.cpp tests/HitAndRun.cpp tests/Wardens.cpp tests/PursuitScene.cpp tests/StoryArt.cpp tests/Orbis.cpp tests/WebStreets.cpp tests/StreetDemand.cpp tests/Photo.cpp)
target_link_libraries(drive-tests PRIVATE drive)
# As the app: a warning alone went by in the build log while a check read a temporary already gone.
target_compile_options(drive-tests PRIVATE -Werror=dangling)
# The Web's rooftop rules and plans the unit checks compare with (tests/fixtures/rooftops.json).
target_compile_definitions(drive-tests PRIVATE TOKYO_SOURCE_DIR="${ROOT}")
add_custom_command(TARGET drive-tests POST_BUILD
    COMMAND /usr/bin/codesign --force --sign - --timestamp=none
        --entitlements "${CMAKE_CURRENT_SOURCE_DIR}/App.entitlements" "$<TARGET_FILE:drive-tests>"
    VERBATIM)
# The memory the web's road computation takes, run after run (just measure-web-roads).
add_executable(web-roads EXCLUDE_FROM_ALL tools/WebRoads.cpp)
target_link_libraries(web-roads PRIVATE drive)
add_custom_command(TARGET web-roads POST_BUILD
    COMMAND /usr/bin/codesign --force --sign - --timestamp=none
        --entitlements "${CMAKE_CURRENT_SOURCE_DIR}/App.entitlements" "$<TARGET_FILE:web-roads>"
    VERBATIM)
# A developer's comparison of this app's streets with the web game's own computation, run in the system's
# JavaScriptCore (just compare-shared-roads).
add_executable(shared-roads EXCLUDE_FROM_ALL tools/SharedRoads.cpp)
target_link_libraries(shared-roads PRIVATE drive)
# JavaScriptCore compiles nothing in a process without this entitlement, as the app is signed today: the
# plain tool times the interpreter, the copy the JIT.
add_custom_command(TARGET shared-roads POST_BUILD
    COMMAND "${CMAKE_COMMAND}" -E copy "$<TARGET_FILE:shared-roads>" "${CMAKE_BINARY_DIR}/shared-roads-jit"
    COMMAND /usr/bin/codesign --force --sign - --timestamp=none
        --entitlements "${CMAKE_CURRENT_SOURCE_DIR}/App.entitlements" "${CMAKE_BINARY_DIR}/shared-roads-jit"
    VERBATIM)
add_test(NAME drive-tests COMMAND drive-tests "${resources}")
add_test(NAME build-id COMMAND "${CMAKE_COMMAND}" -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckBuildId.cmake")

# The far lights' rules stop the configure when the Web writes a value they cannot read whole.
add_test(NAME farlight-rules COMMAND "${CMAKE_COMMAND}" -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckFarLightRules.cmake")

# The hour's cars, people and bicycles: the configure stops on a table or a value it cannot read whole.
add_test(NAME volume-rules COMMAND "${CMAKE_COMMAND}" -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckVolumeRules.cmake")

add_test(NAME schema-lint COMMAND TokyoOpenDrive --check-schema)

add_test(NAME schema-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckApi.cmake")

# The police units through the API (police.jsonl): put, driving with the traffic off, kept by a reset,
# cleared, the same in two runs.
add_test(NAME police-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckPolice.cmake")
# The pursuit through the API (police-stop.jsonl, police-flee.jsonl, police-chase.jsonl): pulled over and
# ticketed, fled and got away, or caught at stage 3's 検問 under the helicopter; the logs in order, each
# trace replayed to the same states.
add_test(NAME police-chase-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckPoliceChase.cmake")
# The story through the API (police-story.jsonl without its captures): the five stories on their own, the
# later arrest ending the day, the ひき逃げ's arrest screen.
add_test(NAME police-story-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckPoliceStory.cmake")

add_test(NAME seasons-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    "-DSCRIPT=${CMAKE_CURRENT_SOURCE_DIR}/tests/seasons.jsonl" "-DDIR=${CMAKE_CURRENT_BINARY_DIR}/seasons-api"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckSeasons.cmake")

# The tide through the API without the JMA table: the mean water, a held tide and back, and the
# surface of the water near the start at each (tide.jsonl; none near offline, see just check-mac-tide).
add_test(NAME tide-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    "-DSCRIPT=${CMAKE_CURRENT_SOURCE_DIR}/tests/tide.jsonl" "-DDIR=${CMAKE_CURRENT_BINARY_DIR}/tide-api"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckTide.cmake")

# The bloom on real Metal frames: night and day, high and off (needs a GPU, like the API captures).
add_test(NAME optics-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckOptics.cmake")

# The far lights' plan on a real start (farlights.jsonl): lit at night and out by day, the hour's fill,
# and the slots the capture's scene laid (needs a GPU, like the API captures).
add_test(NAME farlights-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckFarLights.cmake")

add_test(NAME pilot-ginza COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/ginza.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/pilot-logs")
# 判子 through the API (offline, no GPU): the belt's violation stamps one seal, it is gone after its
# 3 s, and the counts the older scenarios read stay as they were (stamp.jsonl).
add_test(NAME api-stamp COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/stamp.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/api-stamp-logs")
# 行政処分 through the API (offline, no GPU): two 携帯電話 bring 6 points, 1 日の終わり shows the 30-day
# suspension, the course leaves 1 day, and 翌日へ carries it out (sanction.jsonl).
add_test(NAME api-sanction COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/sanction.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/api-sanction-logs")
# 違反の記録 through the API (offline, no GPU): two records (the belt, the phone) on the page from 走行記録,
# 運転のアドバイス on 1 日の終わり, the record over it keeping the modal, and the history the next day (review.jsonl).
add_test(NAME api-review COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/review.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/api-review-logs")
# オービス through the API (offline, no GPU): the fixed devices and 予告看板 the City plans round 第二京浜 and
# 駒沢通り, state.orbis's nearest device, inspect's list, none fixed round 東京駅, and the 可搬式 units of a
# configured day there, the same when the day comes back and others the next (orbis.jsonl, CheckOrbis.cmake).
add_test(NAME api-orbis COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckOrbis.cmake")
# 交通切符 through the API (offline, no GPU): the 携帯電話's 青切符 from 違反の記録's 切符を見る, its totals and
# row 06, ↓ through its parts, and 戻る back to the record (ticket.jsonl).
add_test(NAME api-ticket COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/ticket.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/api-ticket-logs")
add_test(NAME pilot-trace COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    "-DLOG=${CMAKE_CURRENT_BINARY_DIR}/pilot-logs/latest.jsonl"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckRoute.cmake")
set_tests_properties(pilot-trace PROPERTIES DEPENDS pilot-ginza)
# 事故対応 and ひき逃げ through the API (hit-and-run.jsonl without its captures): the calls and the rescue, then
# the deadline missed, the chase, the arrest and its screen.
add_test(NAME hit-and-run-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckHitAndRun.cmake")
# The car left where it may not be: the wardens' round through the API (wardens.jsonl without its captures).
add_test(NAME wardens-api COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckWardens.cmake")
# The same two trips with the patrols on (ginza-police.jsonl, police still enabled at each arrival): the
# pilot arrives both ways with no contact and no violation, and patrols did come by (MIN_POLICE_SPAWNS;
# the bundled roads' patrols rarely meet the pilot, the saved tiles' check-mac-police-routes does).
add_test(NAME pilot-ginza-police COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/ginza-police.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/pilot-police-logs")
add_test(NAME pilot-police-trace COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    "-DLOG=${CMAKE_CURRENT_BINARY_DIR}/pilot-police-logs/latest.jsonl" -DMIN_POLICE_SPAWNS=8
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckRoute.cmake")
set_tests_properties(pilot-police-trace PROPERTIES DEPENDS pilot-ginza-police)

# Without downloaded streets, the pilot must stop at a blocked road or a
# repeated approach, and from 東京駅 toward 西新宿 still drive itself after
# 900 s with 2,500 m or more behind it, unbooked and untouched.
add_test(NAME pilot-partial COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/partial-routes.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/pilot-partial-logs")

# 移動 to the expressway without tiles (offline, the shipped decks): the spots in the list, an exit's
# deck, the hold against the brake and its release, R back onto the deck, an entrance's ramp.
add_test(NAME expressway-warp COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/expressway-warp.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/expressway-warp-logs")

# What stands at the three bundled 都市高速 entrances (offline, no GPU): inspect's entranceAudit and the
# log against their schemas, the checks, boards and gate of each.
add_test(NAME entrance-marks COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    "-DSCRIPT=${CMAKE_CURRENT_SOURCE_DIR}/tests/entrance-marks.jsonl" "-DDIR=${CMAKE_CURRENT_BINARY_DIR}/entrance-marks"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckEntranceMarks.cmake")

# スタート地点を地図で選ぶ without tiles (offline): open, tap a dot and the sea, search, zoom limits, start.
add_test(NAME map-start COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/start-map.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/map-start-logs")

# The windshield's drops through the API (no GPU): wipers reach the simulation through the Game,
# configure's rainGlass dries the glass, and only the driver's seat steps it.
add_test(NAME cabin-rain COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/cabin-rain.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/cabin-rain-logs")

# ミラーの飾り through the API (no GPU): configure's charm, the bear swinging back as the car pulls
# away and forward as it brakes, and a reset hanging the charms afresh.
add_test(NAME cabin-charm COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/cabin-charm.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/cabin-charm-logs")

# ジャイロ操作 through the API (no GPU, no controller): off by default and then no turn of the wheel
# whatever the pad reads, a tilt steering once it is on, the stick over it, and a pad gone silent.
add_test(NAME gyro-steering COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/gyro-steering.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/gyro-steering-logs")

# 画質 through the API (no GPU): 高 by default at 1080p, a preset, a row on its own taking the preset it
# matches, the Mac's 1620p reading カスタム, and unknown rows or values refused whole.
add_test(NAME api-settings COMMAND "${CMAKE_COMMAND}" "-DAPP=$<TARGET_FILE:TokyoOpenDrive>"
    -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/CheckSettings.cmake")

# The aerial photo through the API (no GPU, no network): none at the start, a style switched by configure
# counting nothing until a picture is drawn, photo without a stream not failing, reset back to none.
add_test(NAME ground-api COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/ground.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/ground-api-logs")

# 広域地図 without tiles (offline): not from the title, the remembered zoom, a tower as the destination,
# the sea refused, ここへ移動 to 銀座 keeping the guidance, a police station found, ◎ back to the car.
add_test(NAME map-wide COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/wide-map.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/map-wide-logs")

# The toolbar through the API (offline, no GPU): drawn on the road, 天気's button with its keycap and a
# click on it stepping the weather, hidden from the driver's seat and with configure toolbar false.
add_test(NAME api-toolbar COMMAND TokyoOpenDrive --script "${CMAKE_CURRENT_SOURCE_DIR}/tests/toolbar.jsonl"
    --logs "${CMAKE_CURRENT_BINARY_DIR}/api-toolbar-logs")
