execute_process(COMMAND git rev-parse --short=12 HEAD WORKING_DIRECTORY "${CMAKE_CURRENT_LIST_DIR}"
    OUTPUT_VARIABLE head OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(NOT head)
    set(head "archive")
endif()
file(GLOB sources "${CMAKE_CURRENT_LIST_DIR}/src/*" "${CMAKE_CURRENT_LIST_DIR}/tools/*" "${CMAKE_CURRENT_LIST_DIR}/schemas/*"
    "${CMAKE_CURRENT_LIST_DIR}/*.cmake" "${CMAKE_CURRENT_LIST_DIR}/CMakeLists.txt"
    "${CMAKE_CURRENT_LIST_DIR}/Info.plist.in" "${CMAKE_BINARY_DIR}/StreetRules.hpp" "${CMAKE_CURRENT_LIST_DIR}/../src/game/roadNames.ts"
    "${CMAKE_CURRENT_LIST_DIR}/../src/world/pavements.ts")
set(fingerprint "")
foreach(source IN LISTS sources)
    file(SHA256 "${source}" hash)
    string(APPEND fingerprint "${hash}")
endforeach()
string(SHA256 digest "${fingerprint}")
string(SUBSTRING "${digest}" 0 16 short)
file(WRITE "${OUT}" "mac-${VERSION}+${head}.${short}\n")
