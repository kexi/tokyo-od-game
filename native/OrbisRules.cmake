# オービス (Orbis.cpp): the matching distances, the thresholds and the camera line's tests belong to the Web's
# src/world/orbis.ts. Read them once at configure time, like the other rules (lint-mac only configures and
# clang-tidy needs the header), so the two editions cannot place or fire a device differently.
# After StreetRules.cmake (read_rules). Why a header of its own and not StreetRules.cmake's `header`: that
# variable is written out again by CMakeLists.txt (VehicleRules.hpp) and other items edit StreetRules.cmake.
read_rules(orbisTs world/orbis)
set(orbisHeader "#pragma once\nnamespace tokyo::orbis::rules {\n")
# `const KEY = 12;` (or 0.7, or exported) of orbis.ts, as a C++ float. Why only named values: a literal read out
# of an expression breaks without a word when the expression is rewritten, a renamed const stops the build.
function(orbis_number key)
    string(REGEX MATCH "\n(export )?const ${key} = (-?[0-9_]+([.][0-9]+)?);" found "${orbisTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/world/orbis.ts")
    endif()
    string(REPLACE "_" "" value "${CMAKE_MATCH_2}")
    set(orbisHeader "${orbisHeader}inline constexpr float ${key} = float(${value});\n" PARENT_SCOPE)
endfunction()
foreach(key MATCH SIGN_MATCH SPEED_OVER SPEED_OVER_EXPRESSWAY COOLDOWN_MS FLASH_MS ALIGNED_COS SIDE_LATERAL
        GANTRY_LANES POLE_OUT CLEAR_MARGIN SIGN_OUT SIGN_FOR_COS JUMP HEADING_DEG COVER_KERB COVER_FAR CHECK_REACH
        BEAM_PAST POST_INSET POST_END PORTAL_SPAN POLE_POST_OUT GANTRY_HEIGHT GANTRY_RADIUS POLE_POST_HEIGHT
        POLE_POST_RADIUS SIGN_HEIGHT SIGN_RADIUS FLASH_WHITE GLOW_FIXED GLOW_PORTABLE GLOW_FORWARD
        PHOTO_JOINS_MS PORTABLE_HEIGHT PORTABLE_RADIUS)
    orbis_number(${key})
endforeach()
# The strobe window's colours at rest, in its white burst and its red (`const LENS_REST = new Color(0x2a0909);`),
# as 0xRRGGBB.
foreach(key LENS_REST LENS_WHITE LENS_RED)
    string(REGEX MATCH "\nconst ${key} = new Color[(](0x[0-9a-fA-F]+)[)];" found "${orbisTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/world/orbis.ts")
    endif()
    string(APPEND orbisHeader "inline constexpr unsigned ${key} = ${CMAKE_MATCH_1}u;\n")
endforeach()
# The glow texture's stops (`const GLOW_STOPS = [[offset, r, g, b, alpha], …] as const;`), each as
# {offset, r, g, b, alpha} with r, g, b in 0–255. Every entry must be five numbers, so a stop written another
# way stops the build instead of dropping out.
string(REGEX MATCH "\nconst GLOW_STOPS = \\[([^;]*)\\] as const;" found "${orbisTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read GLOW_STOPS from src/world/orbis.ts")
endif()
set(glowStops "${CMAKE_MATCH_1}")
string(REGEX REPLACE "[ \t\r\n]" "" glowStops "${glowStops}")
string(REGEX REPLACE "\\[-?[0-9.]+,-?[0-9.]+,-?[0-9.]+,-?[0-9.]+,-?[0-9.]+\\]" "" rest "${glowStops}")
string(REPLACE "," "" rest "${rest}")
if(NOT rest STREQUAL "" OR glowStops STREQUAL "")
    message(FATAL_ERROR "Cannot read GLOW_STOPS: '${glowStops}' is not a list of [offset, r, g, b, alpha]")
endif()
string(REPLACE "[" "{" glowStops "${glowStops}")
string(REPLACE "]" "}" glowStops "${glowStops}")
string(APPEND orbisHeader "struct GlowStop {\n    float at, r, g, b, alpha;\n};\n"
    "inline constexpr GlowStop GLOW_STOPS[] = {${glowStops}};\n")
# The screen's red-white burst (style.css .orbis-flash and @keyframes orbis-flash): the gradient's centre in
# % of the screen, its stops (#rrggbb or rgba at a % of the radius to the farthest corner, CSS's default
# size), the animation's seconds and the opacity it fades from and to.
file(READ "${ROOT}/src/style.css" orbisCss)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${ROOT}/src/style.css")
string(REGEX MATCH "\n[.]orbis-flash {[^}]*}" flashRule "${orbisCss}")
# Two matches: CMake keeps no more than nine groups of one. The centre, the inner and the middle stop first.
string(REGEX MATCH
    "background: radial-gradient[(]circle at ([0-9.]+)% ([0-9.]+)%, #([0-9a-fA-F]+) ([0-9.]+)%, #([0-9a-fA-F]+) ([0-9.]+)%, "
    found "${flashRule}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .orbis-flash's radial-gradient from src/style.css")
endif()
# x, y, inner colour and %, middle colour and %, kept before the next match.
foreach(i RANGE 1 6)
    set(flash${i} "${CMAKE_MATCH_${i}}")
endforeach()
# The outer stop: rgba and %, the last of the gradient.
string(REGEX MATCH "%, rgba[(]([0-9]+), ([0-9]+), ([0-9]+), ([0-9.]+)[)] ([0-9.]+)%[)];" found "${flashRule}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .orbis-flash's outer stop from src/style.css")
endif()
foreach(i RANGE 1 5)
    math(EXPR at "${i} + 6")
    set(flash${at} "${CMAKE_MATCH_${i}}")
endforeach()
# #fff is #ffffff: CSS's three-digit form doubles each digit.
foreach(i 3 5)
    if(flash${i} MATCHES "^([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$")
        set(flash${i} "${CMAKE_MATCH_1}${CMAKE_MATCH_1}${CMAKE_MATCH_2}${CMAKE_MATCH_2}${CMAKE_MATCH_3}${CMAKE_MATCH_3}")
    endif()
    if(NOT flash${i} MATCHES "^[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]$")
        message(FATAL_ERROR ".orbis-flash's colour ${flash${i}} is neither #rgb nor #rrggbb")
    endif()
endforeach()
string(APPEND orbisHeader
    "inline constexpr float FLASH_CENTRE_X = float(${flash1}) / 100, FLASH_CENTRE_Y = float(${flash2}) / 100;\n"
    "struct ScreenStop {\n    float at;\n    unsigned colour;\n    float alpha;\n};\n"
    "inline constexpr ScreenStop SCREEN_STOPS[] = {{float(${flash4}) / 100, 0x${flash3}u, 1},\n"
    "    {float(${flash6}) / 100, 0x${flash5}u, 1},\n"
    "    {float(${flash11}) / 100, (${flash7}u << 16) | (${flash8}u << 8) | ${flash9}u, float(${flash10})}};\n")
string(REGEX MATCH "\n  animation: orbis-flash ([0-9.]+)s ease-out forwards;" found "${flashRule}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .orbis-flash's animation from src/style.css")
endif()
string(APPEND orbisHeader "inline constexpr float SCREEN_FLASH_S = float(${CMAKE_MATCH_1});\n")
string(REGEX MATCH "\n@keyframes orbis-flash {\n  from {\n    opacity: ([0-9.]+);\n  }\n  to {\n    opacity: ([0-9.]+);\n  }\n}"
    found "${orbisCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read @keyframes orbis-flash from src/style.css")
endif()
string(APPEND orbisHeader
    "inline constexpr float SCREEN_FLASH_FROM = float(${CMAKE_MATCH_1}), SCREEN_FLASH_TO = float(${CMAKE_MATCH_2});\n")
# What Drive.metal's lit() emits for a Light vertex of tint t, t² × LIGHT_EMISSION: the strobe window's tint is
# its colour put back through it (Assets.cpp lightTint). Mac only, but read out of the shader so that a new
# factor there moves the tint with it instead of turning the window another colour without a word.
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/src/Drive.metal" orbisShader)
string(REGEX MATCH "if[(]k==Light[)]emission=albedo[*]albedo[*]([0-9]+[.]?[0-9]*);" found "${orbisShader}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the Light emission (albedo*albedo*k) of Drive.metal's lit()")
endif()
string(APPEND orbisHeader "inline constexpr float LIGHT_EMISSION = float(${CMAKE_MATCH_1});\n")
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
# The 可搬式 units (src/world/portableOrbis.ts `export const PORTABLE = { … } as const;`): every `key: number,` of
# the block, as a double in tokyo::orbis::rules::portable. Why double and not the float of orbis_number: the
# cell sizes in degrees pick the cell (floor(lon / cellLon)), and a float of 0.0033 is another grid from the
# Web's. Each key the planner reads must be there, so one renamed in the TS stops the build.
read_rules(portableTs world/portableOrbis)
string(REGEX MATCH "\nexport const PORTABLE = {\n(.*)\n} as const;" found "${portableTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PORTABLE from src/world/portableOrbis.ts")
endif()
string(REGEX REPLACE "\n} as const;.*" "" portableBlock "${CMAKE_MATCH_1}")
string(APPEND orbisHeader "namespace portable {\n")
foreach(key cellLat cellLon chance schoolChance threshold clear kerbGap maxLimit schoolRadius edge minWidth maxWidth
        spare slowLimit posted30Factor slowFactor zoneFactor schoolFactor standClear centreLineWidth)
    string(REGEX MATCH "\n  ${key}: (-?[0-9_]+([.][0-9]+)?),\n" found "\n${portableBlock}\n")
    if(NOT found)
        message(FATAL_ERROR "Cannot read PORTABLE.${key} from src/world/portableOrbis.ts")
    endif()
    string(REPLACE "_" "" value "${CMAKE_MATCH_1}")
    string(APPEND orbisHeader "inline constexpr double ${key} = ${value};\n")
endforeach()
# The steps along the street (`export const PORTABLE_STEPS = [0, 6, -6, …] as const;`), each a number.
string(REGEX MATCH "\nexport const PORTABLE_STEPS = \\[([^]]*)\\] as const;" found "${portableTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PORTABLE_STEPS from src/world/portableOrbis.ts")
endif()
set(steps "${CMAKE_MATCH_1}")
string(REGEX REPLACE "[ \t\r\n]" "" steps "${steps}")
string(REGEX REPLACE "-?[0-9]+([.][0-9]+)?" "" rest "${steps}")
string(REPLACE "," "" rest "${rest}")
if(NOT rest STREQUAL "" OR steps STREQUAL "")
    message(FATAL_ERROR "Cannot read PORTABLE_STEPS: '${steps}' is not a list of numbers")
endif()
string(APPEND orbisHeader "inline constexpr double STEPS[] = {${steps}};\n")
# The places.json schools that make a school route (`export const SCHOOL_KIND = 0;`, `export const SCHOOL_WORD =
# "小学校";`) and a unit's origin before its cell's key (`export const PORTABLE_ORIGIN = "game:portable/";`).
string(REGEX MATCH "\nexport const SCHOOL_KIND = ([0-9]+);" found "${portableTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SCHOOL_KIND from src/world/portableOrbis.ts")
endif()
string(APPEND orbisHeader "inline constexpr int SCHOOL_KIND = ${CMAKE_MATCH_1};\n")
foreach(key SCHOOL_WORD PORTABLE_ORIGIN)
    string(REGEX MATCH "\nexport const ${key} = \"([^\"\\\\]+)\";" found "${portableTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/world/portableOrbis.ts")
    endif()
    string(APPEND orbisHeader "inline constexpr const char* ${key} = \"${CMAKE_MATCH_1}\";\n")
endforeach()
string(APPEND orbisHeader "} // namespace portable\n")
# 安全運転支援's 速度取締機 notice (src/game/navNotices.ts): how far ahead it is shown, its voice's nearest
# distance, how long before its key is said again and its rank, NoticeVoice's gaps, and how often the
# notices are collected (navGuide.ts NOTICES_EVERY). Each `const NAME = number;` as orbis_number reads it.
read_rules(noticesTs game/navNotices)
read_rules(navGuideTs game/navGuide)
string(APPEND orbisHeader "namespace notice {\n")
foreach(key ORBIS_RANGE ORBIS_VOICE_MIN ORBIS_REPEAT_MS ORBIS_PRIORITY NOTICE_GAP_MS NOTICE_AFTER_GUIDANCE_MS)
    string(REGEX MATCH "\nexport const ${key} = ([0-9_]+);" found "${noticesTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/game/navNotices.ts")
    endif()
    string(REPLACE "_" "" value "${CMAKE_MATCH_1}")
    string(APPEND orbisHeader "inline constexpr float ${key} = float(${value});\n")
endforeach()
string(REGEX MATCH "\nconst NOTICES_EVERY = ([0-9_]+);" found "${navGuideTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read NOTICES_EVERY from src/game/navGuide.ts")
endif()
string(APPEND orbisHeader "inline constexpr float NOTICES_EVERY = float(${CMAKE_MATCH_1});\n")
# When a turn call is due (navGuide.ts isGuidanceDue's lead), and where the street followed with nothing to
# guide stops: a continuation turning more than FOLLOW_MAX_TURN degrees (navAhead.ts roadAhead).
foreach(key GUIDANCE_LEAD_S GUIDANCE_LEAD_MIN)
    string(REGEX MATCH "\nexport const ${key} = ([0-9_]+);" found "${navGuideTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/game/navGuide.ts")
    endif()
    string(APPEND orbisHeader "inline constexpr float ${key} = float(${CMAKE_MATCH_1});\n")
endforeach()
read_rules(navAheadTs game/navAhead)
string(REGEX MATCH "\nconst FOLLOW_MAX_TURN = ([0-9_]+);" found "${navAheadTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read FOLLOW_MAX_TURN from src/game/navAhead.ts")
endif()
string(APPEND orbisHeader "inline constexpr float FOLLOW_MAX_TURN = float(${CMAKE_MATCH_1});\n")
# The band's look (style.css `#nav .nav-notice` and its orbis kind): its side padding, corner radius, line and
# letters, and the orbis kind's ground and ink as 0xRRGGBB.
string(REGEX MATCH
    "\n#nav [.]nav-notice {\n  padding: 0 ([0-9]+)px;\n  border-radius: ([0-9]+)px;\n  line-height: ([0-9]+)px;\n  font-size: ([0-9]+)px;\n"
    found "${orbisCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #nav .nav-notice's padding, border-radius, line-height and font-size from src/style.css")
endif()
string(APPEND orbisHeader "inline constexpr float BAND_PADDING = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float BAND_RADIUS = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float BAND_LINE = float(${CMAKE_MATCH_3});\n"
    "inline constexpr float BAND_FONT = float(${CMAKE_MATCH_4});\n")
string(REGEX MATCH
    "\n#nav [.]nav-notice\\[data-kind=\"orbis\"\\] {\n  background: #([0-9a-fA-F]+);\n  color: #([0-9a-fA-F]+);\n  font-weight: 700;\n}"
    found "${orbisCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #nav .nav-notice[data-kind=\"orbis\"] from src/style.css")
endif()
set(bandGround "${CMAKE_MATCH_1}")
set(bandInk "${CMAKE_MATCH_2}")
foreach(colour bandGround bandInk)
    string(LENGTH "${${colour}}" digits)
    if(NOT digits EQUAL 6)
        message(FATAL_ERROR "#nav .nav-notice[data-kind=\"orbis\"]'s colour ${${colour}} is not #rrggbb")
    endif()
endforeach()
string(APPEND orbisHeader "inline constexpr unsigned BAND_GROUND = 0x${bandGround}u, BAND_INK = 0x${bandInk}u;\n")
string(APPEND orbisHeader "} // namespace notice\n")
string(APPEND orbisHeader "} // namespace tokyo::orbis::rules\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/OrbisRules.hpp" CONTENT "${orbisHeader}" @ONLY)
# The Web's hash32 of the 可搬式 keys (tests/fixtures/portable-orbis.json, written by scripts/portableOrbisFixture.ts)
# as a table for drive-tests (tests/Orbis.cpp), so both builds are checked against one file.
set(portableFixture "${ROOT}/tests/fixtures/portable-orbis.json")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${portableFixture}")
file(READ "${portableFixture}" fixtureJson)
set(fixtureInc "// Generated by native/OrbisRules.cmake from tests/fixtures/portable-orbis.json.\n")
string(APPEND fixtureInc "struct FixtureHash {\n    const char* key;\n    unsigned hash;\n};\n"
    "struct FixtureCell {\n    const char* day;\n    int i, j;\n    unsigned hash, u, v, dir;\n    long long id;\n};\n"
    "inline constexpr FixtureHash fixtureHashes[] = {\n")
string(JSON count LENGTH "${fixtureJson}" hashes)
math(EXPR last "${count} - 1")
foreach(k RANGE ${last})
    string(JSON key GET "${fixtureJson}" hashes ${k} key)
    string(JSON hash GET "${fixtureJson}" hashes ${k} hash)
    string(APPEND fixtureInc "    {\"${key}\", ${hash}u},\n")
endforeach()
string(APPEND fixtureInc "};\ninline constexpr FixtureCell fixtureCells[] = {\n")
string(JSON count LENGTH "${fixtureJson}" cells)
math(EXPR last "${count} - 1")
foreach(k RANGE ${last})
    set(row "")
    foreach(field day i j hash u v dir id)
        string(JSON value GET "${fixtureJson}" cells ${k} ${field})
        set(${field} "${value}")
    endforeach()
    string(APPEND fixtureInc "    {\"${day}\", ${i}, ${j}, ${hash}u, ${u}u, ${v}u, ${dir}u, ${id}LL},\n")
endforeach()
string(APPEND fixtureInc "};\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/PortableFixture.inc" CONTENT "${fixtureInc}" @ONLY)
