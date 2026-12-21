cmake_minimum_required(VERSION 3.24)
# What the tide guarantees on a real Metal frame (tide-capture.jsonl, the saved tiles, 芝の古川 under
# the expressway seen along the channel from 7 m up): at +0.9 m the tidal water rises up the shore
# walls, so the rects astride the waterline (three along the right wall, one along the left) turn the
# water's blue; at -1.2 m the water drops and the same rects show the wet grey-green face of the wall.
# Why the pixels at all: the surface moves only in Drive.metal's tidal() with the tide in Uniforms
# sky.z (Render.cpp); inspect water (CheckTide.cmake) recomputes the same height on the CPU, and
# check-renderers compares two renderers that share both. Why blue minus red and not the luma: the
# wet wall and the water are about as bright (the luma moved 0.334 to 0.325 on the wall), but the
# water is blue and the wall is not. Why not in ctest or check-mac: the channel exists only in the
# saved tiles (.qa, not in the repository or on CI); just check-mac-tide runs it.
# The threshold sits about midway between the intact build and a build with the surface held still
# (knowledge/rivers-and-water.md lists both).
if(NOT RESULTS OR NOT LOG)
    message(FATAL_ERROR "Give RESULTS (the responses of tide-capture.jsonl) and LOG")
endif()
execute_process(COMMAND "${APP}" --check-schema response "${RESULTS}" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema log "${LOG}" COMMAND_ERROR_IS_FATAL ANY)
include("${CMAKE_CURRENT_LIST_DIR}/Micro.cmake")

set(measures right-near right-mid right-far left)
file(STRINGS "${RESULTS}" rows ENCODING UTF-8)
foreach(row IN LISTS rows)
    string(JSON ok GET "${row}" ok)
    string(JSON op GET "${row}" op)
    if(NOT ok)
        message(FATAL_ERROR "Failed ${op}: ${row}")
    endif()
    string(JSON id ERROR_VARIABLE noId GET "${row}" requestId)
    if(noId)
        continue()
    endif()
    if(op STREQUAL "inspect")
        # The channel must take the tide, or both captures show the same still water.
        string(JSON tidal ERROR_VARIABLE noWater GET "${row}" result water tidal)
        if(noWater OR NOT tidal GREATER 0)
            message(FATAL_ERROR "No tidal water near 芝の古川 on ${id}: are these the saved tiles? ${row}")
        endif()
        set(sawTidal ON)
        continue()
    endif()
    string(JSON count ERROR_VARIABLE noMeasures LENGTH "${row}" result measures)
    if(NOT op STREQUAL "capture" OR noMeasures)
        continue()
    endif()
    # Blue over red of each measure by its capture (millionths): blue_<capture>_<measure>.
    math(EXPR last "${count} - 1")
    foreach(i RANGE ${last})
        string(JSON mid GET "${row}" result measures ${i} id)
        string(JSON red GET "${row}" result measures ${i} meanRgb 0)
        string(JSON blue GET "${row}" result measures ${i} meanRgb 2)
        micro(red "${red}")
        micro(blue "${blue}")
        math(EXPR blue_${id}_${mid} "${blue} - ${red}")
    endforeach()
endforeach()
if(NOT sawTidal)
    message(FATAL_ERROR "Missing the inspection of the water at 芝の古川")
endif()
foreach(mid IN LISTS measures)
    if(NOT DEFINED blue_high_${mid} OR NOT DEFINED blue_low_${mid})
        message(FATAL_ERROR "Missing the measure ${mid} of the high or the low water")
    endif()
    math(EXPR rise "${blue_high_${mid}} - ${blue_low_${mid}}")
    message(STATUS "${mid}: blue over red ${blue_high_${mid}} at +0.9 m, ${blue_low_${mid}} at -1.2 m, rise ${rise}")
    # Intact: right-near 85680, right-mid 82582, right-far 70125, left 51318. With the surface held
    # still (tidal() adding nothing, or sky.z left 0): 0 on each.
    if(rise LESS 25000)
        message(FATAL_ERROR "At +0.9 m the water must climb the wall across ${mid}: blue over red rose "
                            "${rise} from -1.2 m (at least 25000)")
    endif()
endforeach()
