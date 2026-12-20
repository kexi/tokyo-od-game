cmake_minimum_required(VERSION 3.24)
# What the street trees' drawing guarantees on a real Metal frame (seasons-capture.jsonl, the bundled
# map, a median row of いちょう in 丸の内 seen from above): on 25 January the fallen leaves
# are folded away, so the crowns show no green or yellow and let the sun through onto the road beside
# them; on 15 June the leaves take the day's green, and on 23 November the いちょう's yellow (the
# leaf cards' colour × tint in Drive.metal's prepare).
# Why the pixels at all: folded(), placed() in the shadow pass and the tint run only on the GPU, and
# check-renderers compares two renderers that share them. Why not in ctest: as with the bloom
# (CheckOptics.cmake), CI's paravirtual GPU draws another picture; just check-mac-seasons runs it.
# Each threshold sits about midway between the intact build and a build with that part broken
# (knowledge/mac-street-tree-seasons.md lists both).
if(NOT RESULTS OR NOT LOG)
    message(FATAL_ERROR "Give RESULTS (the responses of seasons-capture.jsonl) and LOG")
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
    # Each measure by its capture and id: r_<capture>_<measure>, g_…, b_…, luma_… (millionths).
    math(EXPR last "${count} - 1")
    foreach(i RANGE ${last})
        string(JSON mid GET "${row}" result measures ${i} id)
        foreach(channel r g b)
            if(channel STREQUAL "r")
                set(at 0)
            elseif(channel STREQUAL "g")
                set(at 1)
            else()
                set(at 2)
            endif()
            string(JSON value GET "${row}" result measures ${i} meanRgb ${at})
            micro(${channel}_${id}_${mid} "${value}")
        endforeach()
        string(JSON value GET "${row}" result measures ${i} meanLuma)
        micro(luma_${id}_${mid} "${value}")
    endforeach()
endforeach()
foreach(id row-0125 row-0615 row-1123)
    if(NOT DEFINED g_${id}_median OR NOT DEFINED luma_${id}_shade)
        message(FATAL_ERROR "Missing the measured capture ${id}")
    endif()
endforeach()

set(jan row-0125_median)
set(jun row-0615_median)
set(nov row-1123_median)
math(EXPR janBlueOverGreen "${b_${jan}} - ${g_${jan}}")
math(EXPR greenLost "${g_${jun}} - ${g_${jan}}")
math(EXPR junGreenOverRed "${g_${jun}} - ${r_${jun}}")
math(EXPR junGreenOverBlue "${g_${jun}} - ${b_${jun}}")
set(novLeast "${r_${nov}}")
if(g_${nov} LESS novLeast)
    set(novLeast "${g_${nov}}")
endif()
math(EXPR novYellow "${novLeast} - ${b_${nov}}")
math(EXPR sunThrough "${luma_row-0125_shade} - ${luma_row-0615_shade}")
message(STATUS "median row (millionths): 25 Jan rgb ${r_${jan}} ${g_${jan}} ${b_${jan}}, 15 Jun ${r_${jun}} "
               "${g_${jun}} ${b_${jun}}, 23 Nov ${r_${nov}} ${g_${nov}} ${b_${nov}}; road beside it 25 Jan "
               "${luma_row-0125_shade} against 15 Jun ${luma_row-0615_shade}")
# Intact: blue over green +18000, green lost 55000. With folded() always false: -131000 and -66000.
if(janBlueOverGreen LESS -50000 OR greenLost LESS 25000)
    message(FATAL_ERROR "On 25 January the いちょう's fallen leaves must fold away: blue over green "
                        "${janBlueOverGreen} (at least -50000), green lost since June ${greenLost} (at least 25000)")
endif()
# Intact: green over red 90000, over blue 60000. Without the tint: 29000 and -32000.
if(junGreenOverRed LESS 60000 OR junGreenOverBlue LESS 15000)
    message(FATAL_ERROR "On 15 June the leaves must be the day's green: green over red ${junGreenOverRed} "
                        "(at least 60000), over blue ${junGreenOverBlue} (at least 15000)")
endif()
# Intact: 154622. Without the tint: -60558.
if(novYellow LESS 50000)
    message(FATAL_ERROR "On 23 November the いちょう must be yellow: red and green over blue ${novYellow} (at least 50000)")
endif()
# Intact: 52000. With the shadow pass not folding (cast without placed()): 0.
if(sunThrough LESS 26000)
    message(FATAL_ERROR "On 25 January the bare いちょう must let the sun onto the road beside them: "
                        "${sunThrough} brighter than in June (at least 26000)")
endif()
