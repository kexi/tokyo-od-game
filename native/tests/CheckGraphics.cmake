cmake_minimum_required(VERSION 3.24)
# What the 画質 rows wired to the renderer guarantee on a real GPU (graphics.jsonl, just check-mac-graphics):
# - 高 draws with 4× MSAA, the 2048 shadow map, the full bloom and the drops (what the Mac drew before the
#   rows were wired); 低 with none of them; 最高 with the 4096 map.
# - アンチエイリアス off waits for the next renderer: restartRequired until the next capture without a
#   window makes one with 1 sample, and the run logs metal_ready with samples 1.
# - The shadow map is made again at 最高's size and logged once per size change (shadow_map_ready).
# - Without shadows the day's picture is brighter, without the bloom the night's darker (the bloom only
#   adds light).
# - フロントガラスの雨粒 off lends the frame no drops and draws no glass pass in the rain from the seat.
# Both streams follow their schemas.
# Why not in ctest: it captures, and CI's runner has no GPU that draws the Mac's picture
# (knowledge/metal-desktop.md).
if(NOT RESULTS OR NOT LOG)
    message(FATAL_ERROR "CheckGraphics.cmake needs RESULTS and LOG from a run of graphics.jsonl")
endif()
execute_process(COMMAND "${APP}" --check-schema response "${RESULTS}" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema log "${LOG}" COMMAND_ERROR_IS_FATAL ANY)

include("${CMAKE_CURRENT_LIST_DIR}/Micro.cmake")
file(STRINGS "${RESULTS}" rows ENCODING UTF-8)
set(captures "")
foreach(row IN LISTS rows)
    string(JSON ok GET "${row}" ok)
    string(JSON op GET "${row}" op)
    if(NOT ok)
        message(FATAL_ERROR "Failed ${op}: ${row}")
    endif()
    if(NOT op STREQUAL "capture")
        continue()
    endif()
    string(JSON id GET "${row}" requestId)
    list(APPEND captures "${id}")
    foreach(field msaa shadowMap bloom rainGlass glassPasses)
        string(JSON ${field}_${id} GET "${row}" result render ${field})
    endforeach()
    string(JSON measures ERROR_VARIABLE unmeasured GET "${row}" result measures)
    if(NOT unmeasured)
        string(JSON value GET "${row}" result measures 0 meanLuma)
        micro(luma_${id} "${value}")
    endif()
endforeach()
foreach(id day-high day-low day-ultra night-high night-low glass-on glass-off)
    if(NOT id IN_LIST captures)
        message(FATAL_ERROR "graphics.jsonl did not capture ${id}")
    endif()
endforeach()

# Each capture's renderer against the preset it was taken on.
function(expect_render id msaa shadowMap bloom rainGlass)
    set(read "${msaa_${id}} ${shadowMap_${id}} ${bloom_${id}} ${rainGlass_${id}}")
    set(wanted "${msaa} ${shadowMap} ${bloom} ${rainGlass}")
    if(NOT read STREQUAL wanted)
        message(FATAL_ERROR "${id} drew with msaa, shadowMap, bloom, rainGlass = ${read}, not ${wanted}")
    endif()
endfunction()
expect_render(day-high 4 2048 high ON)
expect_render(day-low 1 0 off OFF)
expect_render(day-ultra 4 4096 high ON)
expect_render(night-high 4 2048 high ON)
expect_render(night-low 1 0 off OFF)
expect_render(glass-on 4 2048 high ON)
expect_render(glass-off 4 2048 high OFF)

if(NOT luma_day-low GREATER luma_day-high)
    message(FATAL_ERROR "The day without shadows (${luma_day-low}) should be brighter than with them (${luma_day-high}) in millionths of luma")
endif()
if(NOT luma_night-high GREATER luma_night-low)
    message(FATAL_ERROR "The night with the bloom (${luma_night-high}) should be brighter than without it (${luma_night-low}) in millionths of luma")
endif()
if(NOT glassPasses_glass-on EQUAL 1 OR NOT glassPasses_glass-off EQUAL 0)
    message(FATAL_ERROR "The rainy seat should draw the glass with the drops on (${glassPasses_glass-on}) and not with them off (${glassPasses_glass-off})")
endif()

file(STRINGS "${LOG}" singles REGEX "\"event\":\"metal_ready\"[^\n]*\"samples\":1[,}]" ENCODING UTF-8)
if(NOT singles)
    message(FATAL_ERROR "No renderer was made with 1 sample after 低 turned アンチエイリアス off")
endif()
file(STRINGS "${LOG}" maps REGEX "\"event\":\"shadow_map_ready\"" ENCODING UTF-8)
set(sizes "")
foreach(line IN LISTS maps)
    string(JSON size GET "${line}" shadowMap)
    list(APPEND sizes "${size}")
endforeach()
if(NOT sizes STREQUAL "4096;2048")
    message(FATAL_ERROR "Expected the shadow map made at 4096 for 最高 and at 2048 back on 高, read ${sizes}")
endif()
message(STATUS "画質: 高 / 低 / 最高 drew with their MSAA, shadow map, bloom and drops; shadow maps ${sizes}")
