cmake_minimum_required(VERSION 3.24)
# What the story guarantees through the API without a GPU (police-story.jsonl with its captures left out):
# the five stories told on their own (police story) step panel by panel with accept and end with back,
# nothing following them; a grave case got away and named tells the later arrest and ends the day; a ひき逃げ
# caught at the roadside tells the arrest and shows the arrest screen, which takes 今日の運転を終える alone; an
# arrest while an earlier getaway's identification still waits ends the day, and 翌日へ leaves it.
# Both streams follow their schemas; story_begin is logged once a story, the five kinds among them.
set(dir "${CMAKE_CURRENT_BINARY_DIR}/police-story")
file(REMOVE_RECURSE "${dir}")
file(MAKE_DIRECTORY "${dir}")
# The captures need Metal (just capture-police-story takes them): the same script without them.
file(STRINGS "${CMAKE_CURRENT_LIST_DIR}/police-story.jsonl" requests ENCODING UTF-8)
set(script "")
foreach(request IN LISTS requests)
    string(JSON op GET "${request}" op)
    if(NOT op STREQUAL "capture")
        string(APPEND script "${request}\n")
    endif()
endforeach()
file(WRITE "${dir}/police-story.jsonl" "${script}")
execute_process(COMMAND "${APP}" --script "${dir}/police-story.jsonl" --logs "${dir}/logs"
    OUTPUT_FILE "${dir}/story.jsonl" ERROR_FILE "${dir}/story.stderr" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema response "${dir}/story.jsonl" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema log "${dir}/logs/latest.jsonl" COMMAND_ERROR_IS_FATAL ANY)

file(STRINGS "${dir}/logs/latest.jsonl" begun REGEX "\"event\":\"story_begin\"" ENCODING UTF-8)
set(kinds "")
foreach(row IN LISTS begun)
    string(JSON kind GET "${row}" storyKind)
    list(APPEND kinds "${kind}")
endforeach()
set(expected redSummons voluntary arrest laterVisit laterArrest arrest arrest)
if(NOT kinds STREQUAL expected)
    message(FATAL_ERROR "police-story.jsonl began the stories\n  ${kinds}\nnot\n  ${expected}")
endif()
file(STRINGS "${dir}/logs/latest.jsonl" shown REGEX "\"event\":\"arrest_shown\"" ENCODING UTF-8)
list(LENGTH shown shownCount)
if(NOT shownCount EQUAL 1)
    message(FATAL_ERROR "The arrest screen was shown ${shownCount} times, not once")
endif()
file(STRINGS "${dir}/logs/latest.jsonl" ended REGEX "\"event\":\"day_end\"" ENCODING UTF-8)
list(LENGTH ended endedCount)
if(NOT endedCount EQUAL 3)
    message(FATAL_ERROR "The later arrest, the arrest screen and the arrest end the day: day_end ${endedCount} times, not 3")
endif()
