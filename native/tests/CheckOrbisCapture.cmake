cmake_minimum_required(VERSION 3.24)
# What the オービス's strobe window at rest guarantees on a real Metal frame (orbis-capture.jsonl, the bundled
# map, 3 m in front of the middle lane's unit of 第二京浜's gantry, the window at the centre of the frame): at
# night and by day it is the Web's dark red (LENS_REST 0x2a0909, shown untonemapped), red well over blue and
# not glowing. Why the pixels at all: the tint (Assets.cpp lightTint) is only right through lit()'s emission
# in Drive.metal and the exposure and film curve after it, which run on the GPU; tests/Orbis.cpp holds the
# tint's value alone. Why not in ctest: as with the bloom (CheckOptics.cmake), CI's paravirtual GPU draws
# another picture; just check-mac-orbis runs it. Each threshold sits about midway between the intact build
# and a broken one (knowledge/mac-orbis.md lists both).
if(NOT RESULTS OR NOT LOG)
    message(FATAL_ERROR "Give RESULTS (the responses of orbis-capture.jsonl) and LOG")
endif()
execute_process(COMMAND "${APP}" --check-schema response "${RESULTS}" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema log "${LOG}" COMMAND_ERROR_IS_FATAL ANY)
include("${CMAKE_CURRENT_LIST_DIR}/Micro.cmake")

file(STRINGS "${RESULTS}" rows ENCODING UTF-8)
foreach(row IN LISTS rows)
    string(JSON ok GET "${row}" ok)
    string(JSON op GET "${row}" op)
    if(NOT ok)
        message(FATAL_ERROR "Failed ${op}: ${row}")
    endif()
    string(JSON id ERROR_VARIABLE noId GET "${row}" requestId)
    string(JSON count ERROR_VARIABLE noMeasures LENGTH "${row}" result measures)
    if(NOT op STREQUAL "capture" OR noId OR noMeasures)
        continue()
    endif()
    # The window's rectangle of each capture: r_<capture>, g_…, b_…, luma_… (millionths).
    string(JSON red GET "${row}" result measures 0 meanRgb 0)
    string(JSON green GET "${row}" result measures 0 meanRgb 1)
    string(JSON blue GET "${row}" result measures 0 meanRgb 2)
    string(JSON luma GET "${row}" result measures 0 meanLuma)
    micro(r_${id} "${red}")
    micro(g_${id} "${green}")
    micro(b_${id} "${blue}")
    micro(luma_${id} "${luma}")
    # A second rectangle (the screen's corner of a burst): its luma as corner_<capture>.
    string(JSON corner ERROR_VARIABLE noCorner GET "${row}" result measures 1 meanLuma)
    if(NOT noCorner)
        micro(corner_${id} "${corner}")
    endif()
endforeach()
foreach(id lens-night lens-day white-night red-night white-day red-day burst-white-night burst-white-day)
    if(NOT DEFINED r_${id})
        message(FATAL_ERROR "Missing the measured capture ${id}")
    endif()
endforeach()
math(EXPR nightRed "${r_lens-night} - ${b_lens-night}")
math(EXPR dayRed "${r_lens-day} - ${b_lens-day}")
message(STATUS "strobe window (millionths): night rgb ${r_lens-night} ${g_lens-night} ${b_lens-night} luma "
               "${luma_lens-night}, day rgb ${r_lens-day} ${g_lens-day} ${b_lens-day} luma ${luma_lens-day}")
# Intact: red over blue 134800 at night, 80400 by day. With the tint over the Light's 3 of surroundings()
# (the review of 04-2): -14600 at night.
if(nightRed LESS 60000 OR dayRed LESS 40000)
    message(FATAL_ERROR "The strobe window must rest dark red: red over blue ${nightRed} at night (at least "
                        "60000), ${dayRed} by day (at least 40000)")
endif()
# Intact: 61300 at night. With LENS_REST itself as the tint (a signal lens's way): 175100, red 542000.
if(luma_lens-night GREATER 120000)
    message(FATAL_ERROR "The strobe window must not glow at rest: luma ${luma_lens-night} at night (at most 120000)")
endif()
# A flash staged on the same window (configure orbisFlash): white 4 ticks in (orbis.ts update's first fifth),
# then red with the rest mixed in by 20 (t 0.4), at night and by day. Intact: white rgb about 960000 at night,
# 906000 by day, each channel within 10000 of the others; red 939000 / 196000 / 116000 at night, 871000 /
# 131000 / 87000 by day. Broken ways it would show: the window left at rest (red 173000), or lit in the
# Web's hex without lightTint (a white past 1 that the film curve shows grey-pink).
foreach(when night day)
    math(EXPR spread "${r_white-${when}} - ${b_white-${when}}")
    if(r_white-${when} LESS 800000 OR g_white-${when} LESS 800000 OR b_white-${when} LESS 800000
       OR spread GREATER 50000 OR spread LESS -50000)
        message(FATAL_ERROR "The strobe must flash white (${when}): rgb ${r_white-${when}} ${g_white-${when}} "
                            "${b_white-${when}}, each at least 800000 and within 50000 of each other")
    endif()
    math(EXPR redOverBlue "${r_red-${when}} - ${b_red-${when}}")
    if(redOverBlue LESS 500000 OR r_red-${when} LESS 700000)
        message(FATAL_ERROR "The strobe must turn red (${when}): rgb ${r_red-${when}} ${g_red-${when}} "
                            "${b_red-${when}}, red at least 700000 and 500000 over blue")
    endif()
endforeach()
# The screen's burst over the game's view from 30 m before the gantry (hud true): white round its centre
# (50%, 30%) and nothing at the corner past its 80%. Intact at night: centre luma about 857000 (the scene's
# 300000 without it), the corner as without it (140000). With the CSS's last stop misread (the regex's
# tenth group, read as 0): the centre 320000 and the corner 640000, the burst inside out.
foreach(when night day)
    if(luma_burst-white-${when} LESS 700000 OR corner_burst-white-${when} GREATER 400000)
        message(FATAL_ERROR "The burst must be white at its centre and clear at the corner (${when}): centre "
                            "luma ${luma_burst-white-${when}} (at least 700000), corner ${corner_burst-white-${when}} "
                            "(at most 400000)")
    endif()
endforeach()
# The HUD's glow and burst as orbis_flash_drawn logs them for the bursts' captures: one glow at the window
# (Overlay orbisGlows) and the burst over the screen. The burst's pixels above cannot tell the glow's few
# metres of light from the burst's white, so a glow left undrawn would pass them; its count can't.
file(STRINGS "${LOG}" logRows ENCODING UTF-8 REGEX "\"event\":\"orbis_flash_drawn\"")
foreach(when night day)
    set(found OFF)
    foreach(row IN LISTS logRows)
        string(JSON request ERROR_VARIABLE noRequest GET "${row}" requestId)
        if(noRequest OR NOT request STREQUAL "burst-white-${when}")
            continue()
        endif()
        string(JSON glows GET "${row}" glows)
        string(JSON burst GET "${row}" burst)
        if(glows LESS 1 OR NOT burst)
            message(FATAL_ERROR "The burst's frame must draw the strobe's glow and the burst (${when}): glows "
                                "${glows}, burst ${burst} in orbis_flash_drawn")
        endif()
        set(found ON)
    endforeach()
    if(NOT found)
        message(FATAL_ERROR "No orbis_flash_drawn for the capture burst-white-${when}")
    endif()
endforeach()
