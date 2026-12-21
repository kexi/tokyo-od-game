# 移動 to the expressway (ExpresswaySpots.cpp): where a named entrance, exit or route puts the car, and
# how an entrance ramp's chunks are chained. The values belong to the Web's warp (game/expresswayWarp.ts),
# its ramp chain (world/entranceRamp.ts) and its metres between two points (expressway/geo.ts). Read
# them once at configure time so the two editions cannot put the car in different places.
# Why a file of its own and not StreetRules.cmake: those rules plan the streets of every scene; these
# are read by the expressway's list alone, and several branches edit StreetRules.cmake at once.
read_rules(xwWarp game/expresswayWarp)
read_rules(xwRamp world/entranceRamp)
read_rules(xwGeo expressway/geo)
read_rules(xwHold game/deckHold)
read_rules(xwRoads world/expresswayRoads)
set(header "#pragma once\nnamespace tokyo::rules {\n")
# Every name must be found as `const NAME = <whole number>;` (exported or not). Why not a looser pattern
# that takes the first number after the name: a value written as an expression (`2 * 50`) would give
# its first factor without a word, and the Mac edition alone would put the car elsewhere.
foreach(key MAX_CHAIN_HOPS MERGE_TRAIL_M EXIT_LEAD_M OPEN_END_REACH_M APPROACH_M APPROACH_REACH_M
        MIN_APPROACH_M GROUND_END_REACH_M CONNECTOR_REACH_M FOOT_REACH_M MAX_BACK_HOPS STRAIGHT_ON_DEG END_CLEARANCE_M TURN_DEG
        LANE_WIDE_M)
    string(REGEX MATCH "\nexport const ${key} = ([0-9]+);|\nconst ${key} = ([0-9]+);" found "${xwWarp}")
    set(value "${CMAKE_MATCH_1}${CMAKE_MATCH_2}")
    if(NOT found OR value STREQUAL "")
        message(FATAL_ERROR "Cannot read ${key} from game/expresswayWarp.ts")
    endif()
    string(APPEND header "inline constexpr int XW_${key} = ${value};\n")
endforeach()
# How a ramp's ground end is joined to a street (expresswayRoads.ts joinExpressway, RampJoin.cpp).
foreach(key RAMP_REACH_M LEAD_M LEG_MAX_DEG VERTEX_CLEARANCE_M EXTENT_MARGIN_M HEADING_BASE_M)
    string(REGEX MATCH "\nexport const ${key} = ([0-9]+);|\nconst ${key} = ([0-9]+);" found "${xwRoads}")
    set(value "${CMAKE_MATCH_1}${CMAKE_MATCH_2}")
    if(NOT found OR value STREQUAL "")
        message(FATAL_ERROR "Cannot read ${key} from world/expresswayRoads.ts")
    endif()
    string(APPEND header "inline constexpr int XW_${key} = ${value};\n")
endforeach()
# The reach of rule (c) is the same number by the Web's own words. Why it is matched and not left out: were
# it given a value of its own there, this edition alone would keep the old reach.
string(REGEX MATCH "\nconst SITE_END_REACH_M = RAMP_REACH_M;" found "${xwRoads}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SITE_END_REACH_M from world/expresswayRoads.ts")
endif()
string(APPEND header "inline constexpr int XW_SITE_END_REACH_M = XW_RAMP_REACH_M;\n")
string(REGEX MATCH "\nconst SAMPLE_M = ([0-9]+[.][0-9]+);" found "${xwRoads}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SAMPLE_M from world/expresswayRoads.ts")
endif()
string(APPEND header "inline constexpr float XW_SAMPLE_M = ${CMAKE_MATCH_1}f;\n")
string(REGEX MATCH "\nexport const SEAM_REACH_M = ([0-9]+);" found "${xwRamp}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SEAM_REACH_M from world/entranceRamp.ts")
endif()
string(APPEND header "inline constexpr int XW_SEAM_REACH_M = ${CMAKE_MATCH_1};\n")
string(REGEX MATCH "\nconst R = ([0-9]+[.][0-9]+);" found "${xwGeo}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the sphere's radius R from expressway/geo.ts")
endif()
string(APPEND header "// The sphere of expressway/geo.ts haversine (m).\n"
    "inline constexpr double XW_EARTH_RADIUS_M = ${CMAKE_MATCH_1};\n")
# The accelerator past this lets a car put on a deck go (deckHold.ts, DeckHold.hpp).
string(REGEX MATCH "\nexport const PEDAL_RELEASE = ([0-9]+[.][0-9]+);" found "${xwHold}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PEDAL_RELEASE from game/deckHold.ts")
endif()
string(APPEND header "inline constexpr float XW_PEDAL_RELEASE = ${CMAKE_MATCH_1}f;\n")
# How far under the car R looks for the deck it puts the car back on (deckHold.ts, Game::replaceOnRoad).
string(REGEX MATCH "\nexport const DECK_REPLACE_REACH_M = ([0-9]+);" found "${xwHold}")
if(NOT found)
    message(FATAL_ERROR "Cannot read DECK_REPLACE_REACH_M from game/deckHold.ts")
endif()
string(APPEND header "inline constexpr int XW_DECK_REPLACE_REACH_M = ${CMAKE_MATCH_1};\n")
# The other names a spot is found by in 移動's search (expresswayWarp.ts EXPRESSWAY_AKA).
string(REGEX MATCH "\nexport const EXPRESSWAY_AKA = \"([^\";\\\\]+)\";" found "${xwWarp}")
if(NOT found)
    message(FATAL_ERROR "Cannot read EXPRESSWAY_AKA from game/expresswayWarp.ts")
endif()
string(APPEND header "inline constexpr char XW_AKA[] = R\"t(${CMAKE_MATCH_1})t\";\n}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/ExpresswayRules.hpp" CONTENT "${header}" @ONLY)
