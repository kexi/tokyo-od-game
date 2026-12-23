# オービス (Orbis.cpp): the matching distances, the thresholds and the camera line's tests belong to the Web's
# src/world/orbis.ts. Read them once at configure time, like the other rules (lint-mac only configures and
# clang-tidy needs the header), so the two editions cannot place or fire a device differently.
# After StreetRules.cmake (read_rules). Why a header of its own and not StreetRules.cmake's `header`: that
# variable is written out again by CMakeLists.txt (VehicleRules.hpp) and other items edit StreetRules.cmake.
read_rules(orbisTs world/orbis)
set(orbisHeader "#pragma once\nnamespace tokyo::orbis::rules {\n")
# `const KEY = 12;` (or 0.7) of orbis.ts, as a C++ float. Why only named values: a literal read out of an
# expression breaks without a word when the expression is rewritten, a renamed const stops the build.
function(orbis_number key)
    string(REGEX MATCH "\nconst ${key} = (-?[0-9_]+([.][0-9]+)?);" found "${orbisTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/world/orbis.ts")
    endif()
    string(REPLACE "_" "" value "${CMAKE_MATCH_1}")
    set(orbisHeader "${orbisHeader}inline constexpr float ${key} = float(${value});\n" PARENT_SCOPE)
endfunction()
foreach(key MATCH SIGN_MATCH SPEED_OVER SPEED_OVER_EXPRESSWAY COOLDOWN_MS FLASH_MS ALIGNED_COS SIDE_LATERAL
        GANTRY_LANES POLE_OUT CLEAR_MARGIN SIGN_OUT SIGN_FOR_COS JUMP HEADING_DEG COVER_KERB COVER_FAR CHECK_REACH
        BEAM_PAST POST_INSET POST_END PORTAL_SPAN POLE_POST_OUT GANTRY_HEIGHT GANTRY_RADIUS POLE_POST_HEIGHT
        POLE_POST_RADIUS SIGN_HEIGHT SIGN_RADIUS)
    orbis_number(${key})
endforeach()
# The strobe window's resting colour (`const LENS_REST = new Color(0x2a0909);`), as 0xRRGGBB.
string(REGEX MATCH "\nconst LENS_REST = new Color[(](0x[0-9a-fA-F]+)[)];" found "${orbisTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read LENS_REST from src/world/orbis.ts")
endif()
string(APPEND orbisHeader "inline constexpr unsigned LENS_REST = ${CMAKE_MATCH_1}u;\n")
# The along-distances clearSpot tries, in their order: every entry must be a whole or decimal number, so an
# entry written as an expression stops the build instead of dropping out.
string(REGEX MATCH "\nconst CLEAR_STEPS = \\[([^]]*)\\];" found "${orbisTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read CLEAR_STEPS from src/world/orbis.ts")
endif()
set(steps "${CMAKE_MATCH_1}")
string(REGEX REPLACE "[ \t\r\n]" "" steps "${steps}")
string(REGEX REPLACE "-?[0-9]+([.][0-9]+)?" "" rest "${steps}")
string(REPLACE "," "" rest "${rest}")
if(NOT rest STREQUAL "" OR steps STREQUAL "")
    message(FATAL_ERROR "Cannot read CLEAR_STEPS: '${steps}' is not a list of numbers")
endif()
string(REPLACE "," "), float(" steps "${steps}")
string(APPEND orbisHeader "inline constexpr float CLEAR_STEPS[] = {float(${steps})};\n")
# The OSM classes of the 都市高速 (orbisData.ts isExpresswayClass), which match only the expressway's decks.
read_rules(orbisDataTs world/orbisData)
string(REGEX MATCH "isExpresswayClass = [(]road: string[)]: boolean => road === \"([a-z_]+)\" [|][|] road === \"([a-z_]+)\";"
    found "${orbisDataTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read isExpresswayClass from src/world/orbisData.ts")
endif()
string(APPEND orbisHeader "inline constexpr const char* EXPRESSWAY_CLASSES[] = {\"${CMAKE_MATCH_1}\", \"${CMAKE_MATCH_2}\"};\n")
string(APPEND orbisHeader "} // namespace tokyo::orbis::rules\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/OrbisRules.hpp" CONTENT "${orbisHeader}" @ONLY)
