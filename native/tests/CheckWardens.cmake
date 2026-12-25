cmake_minimum_required(VERSION 3.24)
# What the 駐車監視員 guarantee through the API without a GPU (wardens.jsonl with its captures left out): the
# pair comes into sight as they set out, stands by the car while they check it, puts the 確認標章 on it and walks
# off out of sight, by day and by night; the sticker is answered for before the car is driven after a 復帰, and
# as the driver next gets in after a 移動; a driver back before that sees them turn away with no sticker; put
# elsewhere, nobody is left. The logs say so in the order it happened, with the time each way took to lay, both
# streams follow their schemas, and a replay answers every request with the same state.
set(dir "${CMAKE_CURRENT_BINARY_DIR}/wardens")
file(REMOVE_RECURSE "${dir}")
file(MAKE_DIRECTORY "${dir}")
# The captures need Metal (just capture-mac-wardens takes them): the same script without them.
file(STRINGS "${CMAKE_CURRENT_LIST_DIR}/wardens.jsonl" requests ENCODING UTF-8)
set(script "")
foreach(request IN LISTS requests)
    string(JSON op GET "${request}" op)
    if(NOT op STREQUAL "capture")
        string(APPEND script "${request}\n")
    endif()
endforeach()
file(WRITE "${dir}/wardens.jsonl" "${script}")
execute_process(COMMAND "${APP}" --script "${dir}/wardens.jsonl" --logs "${dir}/logs"
    OUTPUT_FILE "${dir}/run.jsonl" ERROR_FILE "${dir}/run.stderr" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --replay "${dir}/logs/latest.jsonl" --logs "${dir}/replay-logs"
    OUTPUT_FILE "${dir}/replay.jsonl" ERROR_FILE "${dir}/replay.stderr" COMMAND_ERROR_IS_FATAL ANY)
foreach(stream run replay)
    execute_process(COMMAND "${APP}" --check-schema response "${dir}/${stream}.jsonl" COMMAND_ERROR_IS_FATAL ANY)
endforeach()
execute_process(COMMAND "${APP}" --check-schema log "${dir}/logs/latest.jsonl" COMMAND_ERROR_IS_FATAL ANY)

file(STRINGS "${dir}/logs/latest.jsonl" rows ENCODING UTF-8)
set(events "")
foreach(row IN LISTS rows)
    string(JSON event GET "${row}" event)
    if(event STREQUAL "parking_patrol")
        string(JSON what GET "${row}" patrolState)
        list(APPEND events "${what}")
    elseif(event STREQUAL "wardens_laid")
        string(JSON what GET "${row}" drawn)
        list(APPEND events "drawn:${what}")
    endif()
endforeach()
# By day the whole round; by night the same; called off during the check; the car put elsewhere.
set(expected approaching drawn:ON confirming leaving idle approaching drawn:ON confirming leaving
    approaching drawn:ON confirming leaving idle approaching drawn:ON confirming leaving)
if(NOT events STREQUAL expected)
    message(FATAL_ERROR "wardens.jsonl logged\n  ${events}\nnot\n  ${expected}")
endif()

file(STRINGS "${dir}/run.jsonl" original ENCODING UTF-8)
file(STRINGS "${dir}/replay.jsonl" replayed ENCODING UTF-8)
list(LENGTH original originalCount)
list(LENGTH replayed replayedCount)
if(NOT originalCount EQUAL replayedCount)
    message(FATAL_ERROR "The replay answered ${replayedCount} requests, the run ${originalCount}")
endif()
foreach(first second IN ZIP_LISTS original replayed)
    string(JSON id GET "${first}" requestId)
    string(JSON a GET "${first}" state)
    string(JSON b GET "${second}" state)
    string(JSON same EQUAL "${a}" "${b}")
    if(NOT same)
        message(FATAL_ERROR "The state changed replaying ${id} of wardens.jsonl")
    endif()
endforeach()
