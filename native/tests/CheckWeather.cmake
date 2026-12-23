cmake_minimum_required(VERSION 3.24)

# Reuse the trip assertions and time limits of the dry routes. Reset also
# restores the weather, so apply the same conditions before every departure.
function(drive_in_weather scenario weather EXPECTED)
    set(run ".qa/mac/weather/${scenario}-${weather}")
    file(STRINGS "${CMAKE_CURRENT_LIST_DIR}/${scenario}.jsonl" commands ENCODING UTF-8)
    set(script "")
    set(configure ON)
    foreach(row IN LISTS commands)
        string(JSON operation GET "${row}" op)
        if(operation STREQUAL "reset")
            set(configure ON)
        elseif(configure)
            string(APPEND script
                "{\"op\":\"configure\",\"weather\":\"${weather}\",\"traffic\":true,\"weekday\":1,\"time\":\"day\"}\n"
                "{\"op\":\"expect\",\"path\":\"/weather\",\"eq\":\"${weather}\"}\n")
            set(configure OFF)
        endif()
        string(APPEND script "${row}\n")
    endforeach()

    message(STATUS "${scenario} (${weather})")
    file(WRITE "${run}.in.jsonl" "${script}")
    execute_process(COMMAND "${APP}" --script "${run}.in.jsonl" --tiles "${TILES}" --logs "${run}"
                    OUTPUT_FILE "${run}.jsonl" COMMAND_ERROR_IS_FATAL ANY)
    execute_process(COMMAND "${APP}" --check-schema response "${run}.jsonl" COMMAND_ERROR_IS_FATAL ANY)
    set(LOG "${run}/latest.jsonl")
    include("${CMAKE_CURRENT_LIST_DIR}/CheckRoute.cmake")
endfunction()

foreach(weather IN ITEMS drizzle rain)
    drive_in_weather(ginza "${weather}" 2)
    # Nine with the run through 日本橋浜町's bus lane at 7:46, which the autopilot keeps out of (BUS_HELD).
    set(BUS_HELD ON)
    drive_in_weather(city-routes "${weather}" 9)
    unset(BUS_HELD)
endforeach()
