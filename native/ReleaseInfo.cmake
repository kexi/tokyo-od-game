cmake_minimum_required(VERSION 3.24)
# The version line on the title screen and in the credits (Catalog::release), as the Web edition
# shows it (src/release.ts): the version, the commit and the commit's committer date in Japan time.
# main is released on every merge, so the merge commit's day is the day that build went out, and
# rebuilding the same commit keeps the same date.
execute_process(COMMAND git rev-parse --short HEAD WORKING_DIRECTORY "${CMAKE_CURRENT_LIST_DIR}"
    OUTPUT_VARIABLE commit OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
execute_process(COMMAND "${CMAKE_COMMAND}" -E env TZ=Asia/Tokyo
        git log -1 --date=format-local:%Y-%m-%d --format=%cd HEAD
    WORKING_DIRECTORY "${CMAKE_CURRENT_LIST_DIR}"
    OUTPUT_VARIABLE day OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(NOT commit)
    set(commit "archive")
endif()
file(WRITE "${OUT}" "${VERSION}\n${commit}\n${day}\n")
