cmake_minimum_required(VERSION 3.24)
# What the pursuit guarantees through the API without a GPU. police-stop.jsonl: a patrol behind sees the
# seat belt, pursues, the driver signals and pulls over (the guide ticks the steps off), the patrol car's shot,
# the officer walking up in April's 地域 dress, the talk at the window with the moment's replay, the 青切符 taken
# (caught then, not before) and the farewell left unanswered; then a red run stopped again, an objection heard
# once and the farewell answered. police-flee.jsonl: a red run joins the
# case, the driver flees and gets away; the red run alone becomes criminal, the driver is named (a later
# visit: nothing caught), both records wait for the post and the day's end delivers them; then, after a
# reset, a flight long enough for stage 2 (緊急配備: the radio, the sirens, the backup the bundled roads
# have room for), got away and named again. police-chase.jsonl (stage 3, B6): a flight long enough for the
# helicopter and the 検問 (set up on the bundled roads ahead of the start, its officer in April's 交通整理), the
# helicopter on station 70 to 90 m up, the pursuit ended at the 検問, the stricter knock after the flight, the
# arrest at the window and the 検問 taken down when the stop is over. The logs say so in the order it happened, both streams follow their schemas, and a replay of each
# trace answers every request with the same state.
set(dir "${CMAKE_CURRENT_BINARY_DIR}/police-chase")
file(REMOVE_RECURSE "${dir}")
file(MAKE_DIRECTORY "${dir}")
foreach(run stop flee chase)
    execute_process(COMMAND "${APP}" --script "${CMAKE_CURRENT_LIST_DIR}/police-${run}.jsonl" --logs "${dir}/${run}-logs"
        OUTPUT_FILE "${dir}/${run}.jsonl" ERROR_FILE "${dir}/${run}.stderr" COMMAND_ERROR_IS_FATAL ANY)
    execute_process(COMMAND "${APP}" --check-schema response "${dir}/${run}.jsonl" COMMAND_ERROR_IS_FATAL ANY)
    execute_process(COMMAND "${APP}" --check-schema log "${dir}/${run}-logs/latest.jsonl" COMMAND_ERROR_IS_FATAL ANY)
endforeach()

# The events of a trace named in `names`, in the order they were logged, as "event" or "event:key=value".
function(events_of file out)
    file(STRINGS "${file}" rows ENCODING UTF-8)
    set(found "")
    foreach(row IN LISTS rows)
        string(JSON event GET "${row}" event)
        if(event MATCHES "^(patrol_pursuit|pursuit_[a-z_]+|stop_[a-z]+|violation_cited|violation_noticed)$")
            if(event STREQUAL "pursuit_end")
                string(JSON how GET "${row}" pursuitEnd)
                set(event "${event}:${how}")
            elseif(event MATCHES "^violation_(cited|noticed)$")
                string(JSON by GET "${row}" by)
                set(event "${event}:${by}")
                if(event MATCHES "^violation_cited")
                    string(JSON via GET "${row}" via)
                    set(event "${event}:${via}")
                endif()
            elseif(event STREQUAL "pursuit_stage")
                string(JSON stage GET "${row}" pursuitStage)
                set(event "${event}:${stage}")
            elseif(event STREQUAL "pursuit_identified")
                string(JSON later GET "${row}" laterKind)
                set(event "${event}:${later}")
            elseif(event STREQUAL "pursuit_criminal")
                string(JSON why GET "${row}" why)
                string(JSON ids GET "${row}" ticketIds)
                string(REGEX REPLACE "[ \n]" "" ids "${ids}")
                set(event "${event}:${why}:${ids}")
            endif()
            list(APPEND found "${event}")
        endif()
    endforeach()
    set(${out} "${found}" PARENT_SCOPE)
endfunction()

events_of("${dir}/stop-logs/latest.jsonl" stopEvents)
set(stopExpected pursuit_begin patrol_pursuit pursuit_end:pulledOver stop_begin violation_cited:patrol:spot stop_ticket stop_end
    pursuit_begin patrol_pursuit pursuit_end:pulledOver stop_begin violation_cited:patrol:spot stop_ticket stop_end)
if(NOT stopEvents STREQUAL stopExpected)
    message(FATAL_ERROR "police-stop.jsonl logged\n  ${stopEvents}\nnot\n  ${stopExpected}")
endif()

events_of("${dir}/flee-logs/latest.jsonl" fleeEvents)
set(fleeExpected pursuit_begin patrol_pursuit pursuit_fleeing pursuit_end:escaped pursuit_criminal:procedure.fled:[2]
    violation_noticed:patrol violation_noticed:patrol pursuit_identified:laterVisit
    violation_cited:patrol:post violation_cited:patrol:post
    pursuit_begin patrol_pursuit pursuit_fleeing pursuit_stage:2 pursuit_end:escaped
    pursuit_criminal:procedure.fled:[2] violation_noticed:patrol violation_noticed:patrol pursuit_identified:laterVisit)
if(NOT fleeEvents STREQUAL fleeExpected)
    message(FATAL_ERROR "police-flee.jsonl logged\n  ${fleeEvents}\nnot\n  ${fleeExpected}")
endif()
events_of("${dir}/chase-logs/latest.jsonl" chaseEvents)
set(chaseExpected pursuit_begin patrol_pursuit pursuit_fleeing pursuit_stage:2 pursuit_checkpoint pursuit_stage:3
    pursuit_end:checkpoint pursuit_criminal:procedure.fled:[1] stop_begin violation_cited:patrol:spot stop_ticket stop_end)
if(NOT chaseEvents STREQUAL chaseExpected)
    message(FATAL_ERROR "police-chase.jsonl logged\n  ${chaseEvents}\nnot\n  ${chaseExpected}")
endif()
# The 緊急配備's backup: as many as spawnPatrol found a clear spot with a route for on the bundled roads
# (0 is no failure: the bundled roads round the start may have no room), and the count the stage logged.
file(STRINGS "${dir}/flee-logs/latest.jsonl" fleeRows ENCODING UTF-8)
set(backupLogged "")
set(backupSpawned 0)
foreach(row IN LISTS fleeRows)
    string(JSON event GET "${row}" event)
    string(JSON span ERROR_VARIABLE noSpan GET "${row}" spanId)
    if(event STREQUAL "pursuit_stage")
        string(JSON backupLogged GET "${row}" backupUnits)
    elseif(event STREQUAL "police_spawn" AND span MATCHES "^pursuit-")
        math(EXPR backupSpawned "${backupSpawned} + 1")
    endif()
endforeach()
if(backupLogged STREQUAL "" OR NOT backupLogged EQUAL backupSpawned OR backupSpawned GREATER 2)
    message(FATAL_ERROR "The 緊急配備 logged backupUnits ${backupLogged}, ${backupSpawned} police_spawn under the pursuit")
endif()
message(STATUS "緊急配備 on the bundled roads: ${backupSpawned} backup units")

# Both traces replayed (the police op's spawn, witness, advance and end among the requests): the same state
# after every request.
foreach(run stop flee chase)
    execute_process(COMMAND "${APP}" --replay "${dir}/${run}-logs/latest.jsonl" --logs "${dir}/${run}-replay-logs"
        OUTPUT_FILE "${dir}/${run}-replay.jsonl" ERROR_FILE "${dir}/${run}-replay.stderr" COMMAND_ERROR_IS_FATAL ANY)
    execute_process(COMMAND "${APP}" --check-schema response "${dir}/${run}-replay.jsonl" COMMAND_ERROR_IS_FATAL ANY)
    file(STRINGS "${dir}/${run}.jsonl" original ENCODING UTF-8)
    file(STRINGS "${dir}/${run}-replay.jsonl" replayed ENCODING UTF-8)
    list(LENGTH original originalCount)
    list(LENGTH replayed replayedCount)
    if(NOT originalCount EQUAL replayedCount)
        message(FATAL_ERROR "The ${run} replay answered ${replayedCount} requests, the run ${originalCount}")
    endif()
    foreach(first second IN ZIP_LISTS original replayed)
        string(JSON id GET "${first}" requestId)
        string(JSON a GET "${first}" state)
        string(JSON b GET "${second}" state)
        string(JSON same EQUAL "${a}" "${b}")
        if(NOT same)
            message(FATAL_ERROR "The state changed replaying ${id} of police-${run}.jsonl")
        endif()
    endforeach()
endforeach()
