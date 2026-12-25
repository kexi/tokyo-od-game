cmake_minimum_required(VERSION 3.24)
# What 事故対応 and ひき逃げ guarantee through the API without a GPU (hit-and-run.jsonl with its captures left
# out): someone struck leaves the road on screen; with 119 and 110 called the ambulance and the patrol car
# arrive, in that order, and the accident is over with no ひき逃げ; without 119 for 60 s a patrol car chases the
# driver, who is arrested there and then, and the arrest screen ends the day; one who drives 80 m off is chased
# and arrested where they stopped; the rules switched off end the chase with nothing left of it, and the car put
# elsewhere ends it with the ひき逃げ on the record, caught by nobody; one who ends the day without calling 119
# finds it in that day's post. The logs say so in the order it happened, each way in with the time it took to plan, both streams follow their schemas, and a replay answers
# every request with the same state.
set(dir "${CMAKE_CURRENT_BINARY_DIR}/hit-and-run")
file(REMOVE_RECURSE "${dir}")
file(MAKE_DIRECTORY "${dir}")
# The captures need Metal (just capture-mac-hit-and-run takes them): the same script without them.
file(STRINGS "${CMAKE_CURRENT_LIST_DIR}/hit-and-run.jsonl" requests ENCODING UTF-8)
set(script "")
foreach(request IN LISTS requests)
    string(JSON op GET "${request}" op)
    if(NOT op STREQUAL "capture")
        string(APPEND script "${request}\n")
    endif()
endforeach()
file(WRITE "${dir}/hit-and-run.jsonl" "${script}")
execute_process(COMMAND "${APP}" --script "${dir}/hit-and-run.jsonl" --logs "${dir}/logs"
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
    if(NOT event MATCHES "^(incident_[a-z]+|hit_and_run|hit_and_run_dropped|arrest_shown|day_end)$")
        continue()
    endif()
    if(event MATCHES "^incident_(called|arrived)$")
        string(JSON what GET "${row}" service)
        set(event "${event}:${what}")
    elseif(event MATCHES "^hit_and_run(_dropped)?$")
        string(JSON what GET "${row}" reason)
        set(event "${event}:${what}")
    elseif(event MATCHES "^(incident_arrested|arrest_shown)$")
        string(JSON what GET "${row}" later)
        set(event "${event}:${what}")
    endif()
    list(APPEND events "${event}")
endforeach()
# The bystander's ambulance may or may not arrive before the arrest closes the scene. The rules are switched
# off the step after the chase begins, so there it always comes after.
foreach(reason overdue left)
    string(REPLACE "hit_and_run:${reason};incident_arrived:ambulance" "hit_and_run:${reason}" events "${events}")
endforeach()
set(expected incident_begin incident_called:ambulance incident_called:police incident_arrived:ambulance
    incident_arrived:police incident_closed incident_begin incident_called:ambulance hit_and_run:overdue
    incident_arrested:OFF incident_closed arrest_shown:OFF day_end incident_begin incident_called:ambulance
    hit_and_run:left incident_arrested:OFF incident_closed incident_begin incident_called:ambulance
    hit_and_run:overdue hit_and_run_dropped:rules incident_arrived:ambulance incident_closed incident_begin
    incident_called:ambulance hit_and_run:overdue hit_and_run_dropped:warp incident_closed incident_begin
    hit_and_run:day day_end incident_closed)
if(NOT events STREQUAL expected)
    message(FATAL_ERROR "hit-and-run.jsonl logged\n  ${events}\nnot\n  ${expected}")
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
        message(FATAL_ERROR "The state changed replaying ${id} of hit-and-run.jsonl")
    endif()
endforeach()
