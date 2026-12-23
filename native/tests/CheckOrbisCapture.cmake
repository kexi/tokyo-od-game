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
endforeach()
foreach(id lens-night lens-day)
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
