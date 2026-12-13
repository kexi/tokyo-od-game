# Cover the packaged executable, including stream separation, schema validation and deterministic replay.
set(dir "${CMAKE_CURRENT_BINARY_DIR}/api-test")
file(MAKE_DIRECTORY "${dir}")
set(scenario "${CMAKE_CURRENT_LIST_DIR}/drive.jsonl")
function(check kind path)
    execute_process(COMMAND "${APP}" --check-schema "${kind}" "${path}" COMMAND_ERROR_IS_FATAL ANY)
endfunction()
check(request "${scenario}")
check(request "${CMAKE_CURRENT_LIST_DIR}/night.jsonl")
execute_process(COMMAND "${APP}" --script "${scenario}" --logs "${dir}/logs"
    OUTPUT_FILE "${dir}/results.jsonl" ERROR_FILE "${dir}/events.jsonl" COMMAND_ERROR_IS_FATAL ANY)
check(response "${dir}/results.jsonl")
check(log "${dir}/events.jsonl")
execute_process(COMMAND "${APP}" --replay "${dir}/logs/latest.jsonl" --logs "${dir}/logs"
    OUTPUT_FILE "${dir}/replay.jsonl" ERROR_FILE "${dir}/replay-log.jsonl" COMMAND_ERROR_IS_FATAL ANY)
check(response "${dir}/replay.jsonl")
check(log "${dir}/replay-log.jsonl")

file(STRINGS "${scenario}" requests ENCODING UTF-8)
file(STRINGS "${dir}/results.jsonl" original ENCODING UTF-8)
file(STRINGS "${dir}/replay.jsonl" replay ENCODING UTF-8)
foreach(request first second IN ZIP_LISTS requests original replay)
    string(JSON op GET "${request}" op)
    string(JSON result GET "${first}" op)
    if(op STREQUAL "inspect")
        string(JSON id GET "${first}" requestId)
        if(id STREQUAL "itinerary")
            string(JSON n LENGTH "${first}" result itinerary)
            string(JSON begin GET "${first}" result itinerary 0 aheadM)
            string(JSON end GET "${first}" result itinerary 3 aheadM)
            if(NOT n EQUAL 4 OR NOT begin EQUAL 0 OR end LESS 30)
                message(FATAL_ERROR "The inspection did not include both ends of the route")
            endif()
        endif()
    endif()
    string(JSON a GET "${first}" state)
    string(JSON b GET "${second}" state)
    string(JSON same EQUAL "${a}" "${b}")
    if(NOT same OR NOT op STREQUAL result)
        message(FATAL_ERROR "State or sequence changed replaying ${request}")
    endif()
endforeach()

# A rejected command must never affect the simulation. The next valid line must still succeed.
file(WRITE "${dir}/bad.jsonl" [=[{"op":"start"}
{"op":"step","ticks":200,"throttle":2}
{"op":"step","ticks":500,"ticks":300}
{"op":"capture","name":"../../escape"}
broken
{"op":"expect","path":"/screen","eq":"title"}
{"op":"expect","path":"/tick","eq":0}
]=])
execute_process(COMMAND "${APP}" --api --logs "${dir}/logs"
    INPUT_FILE "${dir}/bad.jsonl" OUTPUT_FILE "${dir}/rejected.jsonl"
    ERROR_FILE "${dir}/errors.jsonl" RESULT_VARIABLE status)
if(NOT status EQUAL 1)
    message(FATAL_ERROR "Invalid command did not fail the batch")
endif()
check(log "${dir}/errors.jsonl")
check(response "${dir}/rejected.jsonl")
file(STRINGS "${dir}/rejected.jsonl" answers ENCODING UTF-8)
set(expected ON OFF OFF OFF OFF OFF ON)
foreach(answer ok IN ZIP_LISTS answers expected)
    string(JSON actual GET "${answer}" ok)
    if(NOT actual STREQUAL ok)
        message(FATAL_ERROR "Unexpected response ${answer}")
    endif()
endforeach()
file(STRINGS "${dir}/events.jsonl" firstLine LIMIT_COUNT 1)
string(JSON missing REMOVE "${firstLine}" traceId)
string(REPLACE "\n" "" missing "${missing}")
file(WRITE "${dir}/invalid-log.jsonl" "${missing}\n${firstLine}\n")
execute_process(COMMAND "${APP}" --check-schema log "${dir}/invalid-log.jsonl" RESULT_VARIABLE status)
if(NOT status EQUAL 1)
    message(FATAL_ERROR "Log without traceId passed lint")
endif()
