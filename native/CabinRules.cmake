# The driver's seat shares the wiper timing, the rain rate, the windshield's size and wiper table and
# the wiper toast with the Web cockpit, read from the TypeScript sources at configure time.
read_rules(cockpitRules game/cockpit)
read_rules(weatherSpells world/weatherSpells)
read_rules(rainGlass game/rainGlass)
read_rules(japanese i18n/ja)
set(cabinHeader "#pragma once\n#include <array>\nnamespace tokyo::cabin {\n")
# StreetRules.cmake's decimal() reads only digits with a point: 8, 4 or 40 / 60 would not match.
macro(cabin_number name source pattern)
    string(REGEX MATCH "${pattern}" found "${${source}}")
    if(NOT found OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from ${source}")
    endif()
    string(APPEND cabinHeader "inline constexpr float ${name} = float(${CMAKE_MATCH_1});\n")
endmacro()
# float(a) / float(b): C++ would read 40 / 60 as integer division and wipe at 0 cycles a second.
macro(cabin_ratio name source pattern)
    string(REGEX MATCH "${pattern}" found "${${source}}")
    if(NOT found OR "${CMAKE_MATCH_1}" STREQUAL "" OR "${CMAKE_MATCH_2}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from ${source}")
    endif()
    string(APPEND cabinHeader "inline constexpr float ${name} = float(${CMAKE_MATCH_1}) / float(${CMAKE_MATCH_2});\n")
endmacro()
# No groups inside: CMake keeps only CMAKE_MATCH_1 to CMAKE_MATCH_9.
set(number "-?[0-9]+[.]?[0-9]*")
cabin_ratio(WIPER_LO cockpitRules "const WIPER_LO = ([0-9]+) / ([0-9]+);")
cabin_ratio(WIPER_HI cockpitRules "const WIPER_HI = ([0-9]+) / ([0-9]+);")
cabin_number(WIPER_REST cockpitRules "const WIPER_REST = ([0-9.]+);")
cabin_number(STEADY_RAIN_MM_H weatherSpells "export const STEADY_RAIN_MM_H = ([0-9.]+);")
cabin_number(GLASS_W rainGlass "export const GLASS_W = ([0-9.]+);")
cabin_number(GLASS_H rainGlass "export const GLASS_H = ([0-9.]+);")
# Right then left, the order of WIPER_BLADES in rainGlass.ts and of CabinLayout::blades.
string(APPEND cabinHeader "struct Blade {\n    float pivotU, pivotV, parkDeg, sweepDeg, rIn, rOut;\n};\n")
set(blades "")
set(rainBlades "")
foreach(arm WiperArm_R WiperArm_L)
    string(REGEX MATCH "${arm}: [{] pivotUv: [[](${number}), (${number})[]], parkDeg: (${number}), sweepDeg: (${number}), rIn: (${number}), rOut: (${number}) [}]" found "${rainGlass}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${arm} from WIPER_SPECS in rainGlass")
    endif()
    string(APPEND blades "    Blade{float(${CMAKE_MATCH_1}), float(${CMAKE_MATCH_2}), float(${CMAKE_MATCH_3}), float(${CMAKE_MATCH_4}), float(${CMAKE_MATCH_5}), float(${CMAKE_MATCH_6})},\n")
    string(APPEND rainBlades "    Blade{${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}, ${CMAKE_MATCH_4}, ${CMAKE_MATCH_5}, ${CMAKE_MATCH_6}},\n")
endforeach()
string(APPEND cabinHeader "inline constexpr std::array<Blade, 2> WIPER_BLADES{\n${blades}};\n")
# The wiper toast around its {mode} and the 間欠 label; OFF, LO and HI read the same in every language.
string(REGEX MATCH "\"toast[.]wipers\": \"([^\"{]*)[{]mode[}]([^\"]*)\"" found "${japanese}")
if(NOT found)
    message(FATAL_ERROR "Cannot read toast.wipers with its {mode} from i18n/ja")
endif()
string(APPEND cabinHeader "inline constexpr char wipersBefore[] = \"${CMAKE_MATCH_1}\";\n")
string(APPEND cabinHeader "inline constexpr char wipersAfter[] = \"${CMAKE_MATCH_2}\";\n")
string(REGEX MATCH "\"hud[.]wipersIntermittent\": \"([^\"]+)\"" found "${japanese}")
if(NOT found)
    message(FATAL_ERROR "Cannot read hud.wipersIntermittent from i18n/ja")
endif()
string(APPEND cabinHeader "inline constexpr char wipersIntermittent[] = \"${CMAKE_MATCH_1}\";\n")
# The settings row フロントガラスの雨粒, as the Web's 画質 menu names it.
string(REGEX MATCH "\"graphics[.]rainGlass\": \"([^\"]+)\"" found "${japanese}")
if(NOT found)
    message(FATAL_ERROR "Cannot read graphics.rainGlass from i18n/ja")
endif()
string(APPEND cabinHeader "inline constexpr char rainGlassLabel[] = \"${CMAKE_MATCH_1}\";\n")
string(APPEND cabinHeader "}\n")

# The drop simulation (RainSim, RainGlass.cpp) in double, as the Web runs it in Float64Arrays: the
# float macros above would round 1.0e-3 and 8e-5 and lose the 1e-12 volume balance its tests hold.
string(APPEND cabinHeader "namespace tokyo::rain {\n")
macro(rain_value type name)
    string(REGEX MATCH "const ${name} = ([-0-9.e]+);" found "${rainGlass}")
    if(NOT found OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from rainGlass")
    endif()
    string(APPEND cabinHeader "inline constexpr ${type} ${name} = ${type}(${CMAKE_MATCH_1});\n")
endmacro()
foreach(name GLASS_W GLASS_H SIN_RAKE COS_RAKE G RHO RHO_AIR GAMMA MU N_WATER CONTACT_DEG HYSTERESIS DRAG_CD
        AIR_FRACTION FLOW_SPREAD CONTACT_FRICTION INERTIA MAX_RUN FALL_SPEED D_SIM D_MAX SPLASH_SPEED PIN_SCALE
        WANDER TRAIL_MIN TRAIL_EVERY A_SPLIT EVAPORATION GRID MICRO_SCALE COARSEN COARSEN_RATE COARSEN_ROOM
        TRAIL_ROOM MICRO_DRY_TAU FILM_TAU FILM_DEPTH FILM_FULL_SHARE RESIDUAL DEPOSIT_KEEP DEPOSIT_A MP_SLOPE
        MP_EXPONENT MM_H_PER_M_S DRAW_SCALE MIN_DRAWN RUNNING_SPEED TAIL_SPEED TAIL_MAX DEPOSIT_SIZE_MIN
        DEPOSIT_SIZE_SPAN DEPOSIT_LEAD_DEG THRESHOLD_MIN THRESHOLD_SPAN SPLASH_STEP SPLASH_PIECES_MAX SPLASH_SPREAD
        SPLASH_SHARE_MIN AIR_BASE AIR_GAIN HOLD_BASE HOLD_GAIN WANDER_SCALE WANDER_OFFSET TRAIL_SHARE_MIN
        TRAIL_SHARE_SPAN TRAIL_BACK SPLIT_GAP COARSEN_KEEP FILM_CUTOFF TRACE_DIVISOR DRIED_A2 MICRO_CELL)
    rain_value(double ${name})
endforeach()
foreach(name FIELD_W FIELD_H DEPOSIT_BEADS MAX_DROPS EVICT_TRIES DEPOSIT_MIST COVER_STEPS COVER_RANGE)
    rain_value(int ${name})
endforeach()
rain_value(unsigned GLASS_SEED)
foreach(name STEP FIELD_STEP)
    string(REGEX MATCH "const ${name} = ([0-9]+) / ([0-9]+);" found "${rainGlass}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${name} from rainGlass")
    endif()
    string(APPEND cabinHeader "inline constexpr double ${name} = double(${CMAKE_MATCH_1}) / double(${CMAKE_MATCH_2});\n")
endforeach()
string(APPEND cabinHeader "struct Blade {\n    double pivotU, pivotV, parkDeg, sweepDeg, rIn, rOut;\n};\n")
string(APPEND cabinHeader "inline constexpr std::array<Blade, 2> WIPER_BLADES{\n${rainBlades}};\n")
# The drops' glass-space texture, the desktop size of RainGlass's render target.
string(REGEX MATCH "const DROP_TEXELS = [{] desktop: [[]([0-9]+), ([0-9]+)[]]" found "${rainGlass}")
if(NOT found)
    message(FATAL_ERROR "Cannot read DROP_TEXELS from rainGlass")
endif()
string(APPEND cabinHeader "inline constexpr int DROP_TEXELS_W = ${CMAKE_MATCH_1}, DROP_TEXELS_H = ${CMAKE_MATCH_2};\n")
# The glass shader's constants (Drive.metal), put before its source as #defines with the TypeScript's
# own literals. Why not numbers written into the MSL: the shader would keep its copy when the Web
# retunes. Why text rather than constexpr floats formatted at run time: the angle's sine is derived in
# the shader, so only the literals travel, and std::sin is not constexpr before C++26.
set(glassPrefix "")
foreach(name N_WATER CONTACT_DEG MICRO_CELL GLASS_W GLASS_H)
    string(REGEX MATCH "const ${name} = ([-0-9.e]+);" found "${rainGlass}")
    if(NOT found OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from rainGlass")
    endif()
    string(APPEND glassPrefix "#define ${name} ${CMAKE_MATCH_1}\\n")
endforeach()
string(APPEND cabinHeader "inline constexpr char glassShaderPrefix[] = \"${glassPrefix}\";\n")
string(APPEND cabinHeader "}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/CabinRules.hpp" CONTENT "${cabinHeader}" @ONLY)
