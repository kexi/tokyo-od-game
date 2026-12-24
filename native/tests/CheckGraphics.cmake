cmake_minimum_required(VERSION 3.24)
# What the 画質 rows wired to the renderer guarantee on a real GPU (graphics.jsonl, just check-mac-graphics):
# - 高 draws with 4× MSAA, the 2048 shadow map, the full bloom and the drops (what the Mac drew before the
#   rows were wired); 低 with none of them; 最高 with the 4096 map.
# - アンチエイリアス off waits for the next renderer: restartRequired until the next capture without a
#   window makes one with 1 sample, and the run logs metal_ready with samples 1.
# - The shadow map is made again on a renderer that has drawn (最高 → 高 → 1024 → off → 2048 by day) and
#   logged once per size change (shadow_map_ready); 高 drawn again after those changes is the same picture,
#   byte for byte, as 高 on a fresh renderer, so the remade map is the one the frame draws into and reads.
# - Without shadows the day's picture is brighter, without the bloom the night's darker (the bloom only
#   adds light), each against 高 with that row alone changed: 低 also changes the reflections and the
#   windows.
# - フロントガラスの雨粒 off lends the frame no drops and draws no glass pass in the rain from the seat.
# - On a rainy night 空の映り込み なし, 夜の窓 flat and lit and 雨の路面 なし and 簡易 each change the picture where
#   they act: the car without the city's cube, the windows' light, lit unlike both rooms and flat (the shop
#   fronts without their rooms), the road darkest dry, then 簡易 without the puddles, then full. 低 draws
#   the same cube as 高 where it draws, and 高 after なし and 低 is the same picture as before, byte for
#   byte: neither leaves 高's cube changed where nothing moved. Each capture reports its levels.
# - The cube holds the windows of the level it was drawn with: flat turned on while parked draws the same
#   picture, byte for byte, as flat after なし made the cube afresh (not 高's rooms in a flat street).
# - On Metal 4, where each face of the cube is one execution: the first frame that reflects after なし
#   draws the cube (six executions over なし's), and so does the first frame after 夜の窓 changes. Why
#   not the pictures alone: nothing moves while なし lasts, so the old cube would draw the same 高.
# - 空の映り込み なし lights the glass no brighter than 高's cube by more than a tenth on a clear day
#   (the shop fronts, the upper floors' glass, the whole frame from overhead): its studio is darker
#   level and downward, where the cube holds streets and walls, than the sky's horizon. Nor darker than
#   six tenths of 高 on the car (0.216 against 0.268 when measured): a studio gone black would pass the
#   upper bounds alone.
# - 夜の窓 lit and flat light the near shop fronts, where 高 draws the rooms, no more than a tenth brighter
#   than 高 there on a clear day and night, nor darker than seven tenths by day (the Web lowers a shop's
#   light by day, and 高 keeps its rooms unlowered) or nine tenths at night.
# - With SHELTER (studio-underpass.jsonl, on the saved map): in the underpass by day, なし lights the car
#   no brighter than 高, whose cube holds the underpass: the studio is cut there as the sky is (car
#   0.163 against 高's 0.176; 0.189 with the cut taken out, 0.238 with the sky's colour as before).
# - With REFLECT_HIGH, REFLECT_LOW and REFLECT_OFF (benchmark.json of the same drive at each 空の映り込み):
#   低 draws the cube, and on at most half the frames 高 does (the Metal 4 cube's six executions over なし's).
# - A replay draws with the 画質 of now, as the Web's (replay.ts records only the poses): opened on 高 it draws
#   高, and lowered to 低 while open the same recorded frames draw 低.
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
    foreach(field backend msaa shadowMap bloom rainGlass reflections windows wetRoads glassPasses icbExecutions)
        string(JSON ${field}_${id} GET "${row}" result render ${field})
    endforeach()
    string(JSON path GET "${row}" result path)
    file(SHA256 "${path}" hash_${id})
    string(JSON measures ERROR_VARIABLE unmeasured GET "${row}" result measures)
    if(NOT unmeasured)
        string(JSON value GET "${row}" result measures 0 meanLuma)
        micro(luma_${id} "${value}")
        # Each rectangle by its id as well: luma_<capture>_<rect>.
        string(JSON count LENGTH "${row}" result measures)
        math(EXPR last "${count} - 1")
        foreach(i RANGE ${last})
            string(JSON rect GET "${row}" result measures ${i} id)
            string(JSON value GET "${row}" result measures ${i} meanLuma)
            micro(luma_${id}_${rect} "${value}")
        endforeach()
    endif()
endforeach()
foreach(id day-high day-low day-ultra day-high-again day-1024 day-shadowless day-high-back night-high night-low
        night-bloomless rain-high no-reflection low-reflection flat-windows lit-windows dry simple-wet rain-high-again
        glass-on glass-off day-reflectionless overhead-high overhead-reflectionless flat-reflectionless flat-windows-fresh
        replay-high replay-low day-lit day-flat night-lit night-flat)
    if(NOT id IN_LIST captures)
        message(FATAL_ERROR "graphics.jsonl did not capture ${id}")
    endif()
endforeach()

# Each capture's renderer against the preset it was taken on: 高's surfaces (high, rooms, full) unless named.
function(expect_render id msaa shadowMap bloom rainGlass)
    set(surfaces "high rooms full")
    if(ARGC GREATER 5)
        set(surfaces "${ARGV5}")
    endif()
    set(read "${msaa_${id}} ${shadowMap_${id}} ${bloom_${id}} ${rainGlass_${id}} ${reflections_${id}} ${windows_${id}} ${wetRoads_${id}}")
    set(wanted "${msaa} ${shadowMap} ${bloom} ${rainGlass} ${surfaces}")
    if(NOT read STREQUAL wanted)
        message(FATAL_ERROR "${id} drew with msaa, shadowMap, bloom, rainGlass, reflections, windows, wetRoads = ${read}, not ${wanted}")
    endif()
endfunction()
expect_render(day-high 4 2048 high ON)
expect_render(day-low 1 0 off OFF "off flat simple")
expect_render(day-ultra 4 4096 high ON)
expect_render(day-high-again 4 2048 high ON)
expect_render(day-1024 4 1024 high ON)
expect_render(day-shadowless 4 0 high ON)
expect_render(day-high-back 4 2048 high ON)
expect_render(night-high 4 2048 high ON)
expect_render(day-lit 4 2048 high ON "high lit full")
expect_render(day-flat 4 2048 high ON "high flat full")
expect_render(night-lit 4 2048 high ON "high lit full")
expect_render(night-flat 4 2048 high ON "high flat full")
expect_render(night-low 1 0 off OFF "off flat simple")
expect_render(night-bloomless 4 2048 off ON)
expect_render(rain-high 4 2048 high ON)
expect_render(no-reflection 4 2048 high ON "off rooms full")
expect_render(low-reflection 4 2048 high ON "low rooms full")
expect_render(flat-windows 4 2048 high ON "high flat full")
expect_render(flat-reflectionless 4 2048 high ON "off flat full")
expect_render(flat-windows-fresh 4 2048 high ON "high flat full")
expect_render(lit-windows 4 2048 high ON "high lit full")
expect_render(dry 4 2048 high ON "high rooms off")
expect_render(simple-wet 4 2048 high ON "high rooms simple")
expect_render(rain-high-again 4 2048 high ON)
expect_render(glass-on 4 2048 high ON)
expect_render(glass-off 4 2048 high OFF)
expect_render(day-reflectionless 4 2048 high ON "off rooms full")
expect_render(overhead-high 4 2048 high ON)
expect_render(overhead-reflectionless 4 2048 high ON "off rooms full")
# A replay draws with the 画質 of now (replay.ts records only the poses): the frames recorded on 高, watched
# after lowering to 低, draw on 低.
expect_render(replay-high 4 2048 high ON)
expect_render(replay-low 1 0 off OFF "off flat simple")

foreach(id day-high-again day-high-back)
    if(NOT hash_${id} STREQUAL hash_day-high)
        message(FATAL_ERROR "${id} (高 after the shadow map was made again) differs from day-high on a fresh renderer")
    endif()
endforeach()
foreach(id day-ultra day-1024 day-shadowless)
    if(hash_${id} STREQUAL hash_day-high)
        message(FATAL_ERROR "${id} drew the same picture as 高: its 影 did not reach the frame")
    endif()
endforeach()
if(NOT luma_day-shadowless GREATER luma_day-high)
    message(FATAL_ERROR "The day without shadows (${luma_day-shadowless}) should be brighter than with them (${luma_day-high}) in millionths of luma")
endif()
if(NOT luma_night-high GREATER luma_night-bloomless)
    message(FATAL_ERROR "The night with the bloom (${luma_night-high}) should be brighter than without it (${luma_night-bloomless}) in millionths of luma")
endif()
foreach(id low-reflection rain-high-again)
    if(NOT hash_${id} STREQUAL hash_rain-high)
        message(FATAL_ERROR "${id} differs from rain-high: 低 should draw the same cube where it draws, and 高 after なし the cube again")
    endif()
endforeach()
foreach(id no-reflection flat-windows lit-windows dry simple-wet)
    if(hash_${id} STREQUAL hash_rain-high)
        message(FATAL_ERROR "${id} drew the same picture as 高 in the rain: its row did not reach the frame")
    endif()
endforeach()
if(luma_no-reflection_car EQUAL luma_rain-high_car)
    message(FATAL_ERROR "The car without the city's reflection (${luma_no-reflection_car}) reads as with it (${luma_rain-high_car})")
endif()
if(luma_flat-windows_windows EQUAL luma_rain-high_windows)
    message(FATAL_ERROR "The flat windows (${luma_flat-windows_windows}) read as the lit ones with rooms (${luma_rain-high_windows})")
endif()
if(NOT hash_flat-windows STREQUAL hash_flat-windows-fresh)
    message(FATAL_ERROR "夜の窓 flat turned on while parked (flat-windows) differs from flat with the cube drawn afresh (flat-windows-fresh): the cube kept the old level's windows")
endif()
# Each pair: a capture that must draw the cube, and the one before it with the same camera that drew none.
if(backend_rain-high STREQUAL "metal4")
    foreach(pair "low-reflection;no-reflection" "flat-windows;no-reflection" "flat-windows-fresh;flat-reflectionless")
        list(GET pair 0 drawn)
        list(GET pair 1 bare)
        math(EXPR cube "${icbExecutions_${drawn}} - ${icbExecutions_${bare}}")
        if(NOT cube EQUAL 6)
            message(FATAL_ERROR "${drawn} should draw the cube's six faces over ${bare}: ${icbExecutions_${drawn}} against ${icbExecutions_${bare}} executions")
        endif()
    endforeach()
endif()
if(hash_lit-windows STREQUAL hash_flat-windows)
    message(FATAL_ERROR "夜の窓 lit drew the same picture as flat: the panes' variety did not reach the frame")
endif()
if(NOT luma_rain-high_road GREATER luma_simple-wet_road OR NOT luma_simple-wet_road GREATER luma_dry_road)
    message(FATAL_ERROR "The road at night should be darkest dry (${luma_dry_road}), then wet without puddles (${luma_simple-wet_road}), then with them (${luma_rain-high_road}) in millionths of luma")
endif()
# なし's glass against 高's: at most 11/10 of it, in millionths of luma.
function(expect_studio_within off high what)
    math(EXPR offTen "10 * ${off}")
    math(EXPR highEleven "11 * ${high}")
    if(offTen GREATER highEleven)
        message(FATAL_ERROR "${what} without the city's reflection (${off}) is more than a tenth brighter than with it (${high}) in millionths of luma: the studio glares")
    endif()
endfunction()
foreach(rect leftShop rightShop upper)
    expect_studio_within("${luma_day-reflectionless_${rect}}" "${luma_day-high_${rect}}" "The clear day's ${rect}")
endforeach()
expect_studio_within("${luma_overhead-reflectionless}" "${luma_overhead-high}" "The clear day from overhead")
# 夜の窓 lit and flat light the near shop fronts without 高's rooms, at the room's mean and by day lowered
# as the Web lowers a shop's light (facade.ts SHOP_DAY_SHOWN): on a clear night within a tenth of 高's
# rooms either way (1.05 and 1.01 when measured; 1.31 and 1.23 at the far light's .45), by day no brighter
# than 高 by a tenth (0.77 and 0.74 measured, as 高 keeps its rooms unlowered; 1.19 and 1.17 before) and not
# below seven tenths of it: a shop front gone black reads 0.58 and 0.57 by day, 0.27 and 0.39 at night.
function(expect_shop_between id rect lowTenths highTenths)
    math(EXPR shopTen "10 * ${luma_${id}_${rect}}")
    string(REGEX REPLACE "-[a-z]+$" "-high" high "${id}")
    math(EXPR highLow "${lowTenths} * ${luma_${high}_${rect}}")
    math(EXPR highHigh "${highTenths} * ${luma_${high}_${rect}}")
    if(shopTen LESS highLow OR shopTen GREATER highHigh)
        message(FATAL_ERROR "${id}'s ${rect} (${luma_${id}_${rect}}) is not within ${lowTenths}/10 to ${highTenths}/10 of 高's rooms (${luma_${high}_${rect}}) in millionths of luma: the shop fronts without rooms glare or went dark")
    endif()
endfunction()
foreach(level lit flat)
    foreach(rect leftShop rightShop)
        expect_shop_between(day-${level} ${rect} 7 11)
        expect_shop_between(night-${level} ${rect} 9 11)
    endforeach()
endforeach()
math(EXPR carOffTen "10 * ${luma_day-reflectionless_car}")
math(EXPR carHighSix "6 * ${luma_day-high_car}")
if(carOffTen LESS carHighSix)
    message(FATAL_ERROR "The clear day's car without the city's reflection (${luma_day-reflectionless_car}) is darker than six tenths of 高's (${luma_day-high_car}) in millionths of luma: the studio went dark")
endif()
if(SHELTER)
    execute_process(COMMAND "${APP}" --check-schema response "${SHELTER}" COMMAND_ERROR_IS_FATAL ANY)
    file(STRINGS "${SHELTER}" shelterRows ENCODING UTF-8)
    foreach(row IN LISTS shelterRows)
        string(JSON ok GET "${row}" ok)
        string(JSON op GET "${row}" op)
        if(NOT ok)
            message(FATAL_ERROR "Failed ${op} in the underpass: ${row}")
        endif()
        if(NOT op STREQUAL "capture")
            continue()
        endif()
        string(JSON id GET "${row}" requestId)
        string(JSON value GET "${row}" result measures 0 meanLuma)
        micro(car_${id} "${value}")
    endforeach()
    if(NOT DEFINED car_underpass-high OR NOT DEFINED car_underpass-reflectionless)
        message(FATAL_ERROR "studio-underpass.jsonl did not capture underpass-high and underpass-reflectionless")
    endif()
    if(car_underpass-reflectionless GREATER car_underpass-high)
        message(FATAL_ERROR "In the underpass the car without the city's reflection (${car_underpass-reflectionless}) is brighter than with it (${car_underpass-high}) in millionths of luma: the studio is not cut under the roof")
    endif()
    message(STATUS "空の映り込み なし in the underpass: car ${car_underpass-reflectionless} against 高 ${car_underpass-high} (millionths)")
endif()
if(REFLECT_HIGH AND REFLECT_LOW AND REFLECT_OFF)
    foreach(level HIGH LOW OFF)
        file(READ "${REFLECT_${level}}" report)
        string(JSON value GET "${report}" metrics icbExecutions mean)
        micro(executions_${level} "${value}")
    endforeach()
    math(EXPR cubesHigh "${executions_HIGH} - ${executions_OFF}")
    math(EXPR cubesLow "${executions_LOW} - ${executions_OFF}")
    math(EXPR twiceLow "2 * ${cubesLow}")
    if(cubesLow LESS_EQUAL 0 OR twiceLow GREATER cubesHigh)
        message(FATAL_ERROR "空の映り込み 低 should still draw the cube, on at most half the frames 高 does: executions over なし ${cubesLow} and ${cubesHigh} (millionths per frame)")
    endif()
    message(STATUS "空の映り込み: cube executions per frame over なし 高 ${cubesHigh}, 低 ${cubesLow} (millionths)")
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
if(NOT sizes STREQUAL "4096;2048;1024;2048")
    message(FATAL_ERROR "Expected the shadow map made at 4096 for 最高, 2048 for 高, 1024 and 2048 again (off keeps the map), read ${sizes}")
endif()
message(STATUS "画質: 高 / 低 / 最高 drew with their MSAA, shadow map, bloom, drops and surfaces; shadow maps ${sizes}")
