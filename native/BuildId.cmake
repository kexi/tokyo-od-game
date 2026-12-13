cmake_minimum_required(VERSION 3.24)
execute_process(COMMAND git rev-parse --short=12 HEAD WORKING_DIRECTORY "${CMAKE_CURRENT_LIST_DIR}"
    OUTPUT_VARIABLE head OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(NOT head)
    set(head "archive")
endif()
# Git alone misses uncommitted assets and rules generated from the web sources.
# Hash the installed resources after staging. Absolute paths would make the
# same inputs differ between worktrees, and build.txt would hash its old self.
get_filename_component(resources "${OUT}" DIRECTORY)
file(GLOB sources LIST_DIRECTORIES false RELATIVE "${CMAKE_CURRENT_LIST_DIR}"
    "${CMAKE_CURRENT_LIST_DIR}/src/*" "${CMAKE_CURRENT_LIST_DIR}/tools/*"
    "${CMAKE_CURRENT_LIST_DIR}/*.cmake" "${CMAKE_CURRENT_LIST_DIR}/CMakeLists.txt"
    "${CMAKE_CURRENT_LIST_DIR}/Info.plist.in")
file(GLOB generated RELATIVE "${CMAKE_BINARY_DIR}" "${CMAKE_BINARY_DIR}/*Rules.hpp"
    "${CMAKE_BINARY_DIR}/Surface.hpp" "${CMAKE_BINARY_DIR}/events.inc")
file(GLOB_RECURSE packaged RELATIVE "${resources}" "${resources}/*")
list(REMOVE_ITEM packaged "build.txt")
function(hash_tree group root)
    set(entries "")
    foreach(path IN LISTS ${group})
        file(SHA256 "${root}/${path}" hash)
        string(APPEND entries "${hash}  ${path}\n")
    endforeach()
    string(SHA256 tree "${entries}")
    set(fingerprint "${fingerprint}${tree}" PARENT_SCOPE)
endfunction()
set(fingerprint "")
hash_tree(sources "${CMAKE_CURRENT_LIST_DIR}")
hash_tree(generated "${CMAKE_BINARY_DIR}")
hash_tree(packaged "${resources}")
string(SHA256 digest "${fingerprint}")
string(SUBSTRING "${digest}" 0 16 short)
file(WRITE "${OUT}" "mac-${VERSION}+${head}.${short}\n")
