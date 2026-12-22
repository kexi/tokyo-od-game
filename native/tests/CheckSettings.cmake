cmake_minimum_required(VERSION 3.24)
# What configure graphics guarantees without a GPU: settings.jsonl's expectations hold (高 at 1080p by
# default with the shadows, bloom, drops and antialiasing on, 低 turning those off and asking for a
# restart for the antialiasing, a row on its own taking the preset it matches, bloom and rainGlass at
# configure's top level and the bloom action setting the 画質's rows, the Mac's 1620p reading カスタム, the
# 画質 screen opened from 設定 and the title, its preset and row cells stepping, 戻る returning to where it
# was opened, 車と歩行者の数 少 thinning a 普通 town at once to at most 28 cars and 48 people (47 and the
# second pavement of the last road) without a restart, and 多 spawning no more cars at once than 普通's 62
# (so changeCity's reset costs no more) and then topping up past that town's 普通 cars and people (62 and
# 92)), each change is logged once as graphics_changed, and both streams follow their schemas.
# settings-refused.jsonl: an unknown row, value or preset, or a graphicsItem index past the rows or left out,
# is refused with unknown_graphics, and a refused request changes nothing, not even its valid preset.
set(dir "${CMAKE_CURRENT_BINARY_DIR}/api-settings")
file(REMOVE_RECURSE "${dir}")
file(MAKE_DIRECTORY "${dir}")
execute_process(COMMAND "${APP}" --script "${CMAKE_CURRENT_LIST_DIR}/settings.jsonl" --logs "${dir}/logs"
    OUTPUT_FILE "${dir}/results.jsonl" ERROR_FILE "${dir}/events.stderr" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema response "${dir}/results.jsonl" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema log "${dir}/logs/latest.jsonl" COMMAND_ERROR_IS_FATAL ANY)
file(STRINGS "${dir}/logs/latest.jsonl" changes REGEX "\"event\":\"graphics_changed\"" ENCODING UTF-8)
list(LENGTH changes changeCount)
if(NOT changeCount EQUAL 12)
    message(FATAL_ERROR "Expected 12 graphics_changed events (nine configures, one of them by the old names bloom and rainGlass, the bloom action and the 画質 screen's preset and row), found ${changeCount}")
endif()

execute_process(COMMAND "${APP}" --script "${CMAKE_CURRENT_LIST_DIR}/settings-refused.jsonl" --logs "${dir}/refused-logs"
    OUTPUT_FILE "${dir}/refused.jsonl" ERROR_FILE "${dir}/refused.stderr" RESULT_VARIABLE status)
if(status EQUAL 0)
    message(FATAL_ERROR "settings-refused.jsonl should fail on its refused requests")
endif()
execute_process(COMMAND "${APP}" --check-schema response "${dir}/refused.jsonl" COMMAND_ERROR_IS_FATAL ANY)
file(STRINGS "${dir}/refused.jsonl" rows ENCODING UTF-8)
set(refused 0)
set(readUnchanged FALSE)
foreach(row IN LISTS rows)
    string(JSON id GET "${row}" requestId)
    string(JSON ok GET "${row}" ok)
    if(id MATCHES "^refused-")
        string(JSON code GET "${row}" error code)
        if(ok OR NOT code STREQUAL "unknown_graphics")
            message(FATAL_ERROR "${id} should be refused with unknown_graphics, got ok=${ok} ${code}")
        endif()
        math(EXPR refused "${refused} + 1")
    elseif(id STREQUAL "unchanged")
        string(JSON preset GET "${row}" state options graphics preset)
        string(JSON height GET "${row}" state options graphics target height)
        if(NOT preset STREQUAL "high" OR NOT height EQUAL 1080)
            message(FATAL_ERROR "Refused requests changed 画質 to ${preset} at ${height} lines")
        endif()
        set(readUnchanged TRUE)
    endif()
endforeach()
if(NOT readUnchanged)
    message(FATAL_ERROR "settings-refused.jsonl ended before its unchanged state")
endif()
if(NOT refused EQUAL 6)
    message(FATAL_ERROR "Expected 6 refused requests, read ${refused}")
endif()
file(STRINGS "${dir}/refused-logs/latest.jsonl" changes REGEX "\"event\":\"graphics_changed\"" ENCODING UTF-8)
if(changes)
    message(FATAL_ERROR "A refused request logged graphics_changed")
endif()
