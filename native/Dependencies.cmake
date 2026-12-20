# A local build needs no package registry. Verify cached downloads too, before extracting sources.
file(MAKE_DIRECTORY "${CACHE_DIR}")
function(fetch_file name url digest)
    set(file "${CACHE_DIR}/${name}")
    if(NOT EXISTS "${file}")
        message(STATUS "Downloading ${name}")
        # A failed transfer leaves a partial or empty .part. Keep only a verified file in the cache:
        # an empty one used to stay there, and every later configure stopped on its checksum.
        file(DOWNLOAD "${url}" "${file}.part" TLS_VERIFY ON STATUS status)
        list(GET status 0 code)
        if(NOT code EQUAL 0)
            file(REMOVE "${file}.part")
            list(GET status 1 reason)
            message(FATAL_ERROR "Cannot download ${name} from ${url}: ${reason}")
        endif()
        file(SHA256 "${file}.part" fetched)
        if(NOT fetched STREQUAL digest)
            file(REMOVE "${file}.part")
            message(FATAL_ERROR "Checksum mismatch for ${name} from ${url}")
        endif()
        file(RENAME "${file}.part" "${file}")
    endif()
    file(SHA256 "${file}" actual)
    if(NOT actual STREQUAL digest)
        file(REMOVE "${file}")
        message(FATAL_ERROR "Checksum mismatch for ${file}. Removed it: configure again to download it.")
    endif()
endfunction()

function(source_archive name repo revision directory digest)
    fetch_file("${name}.tar.gz" "https://codeload.github.com/${repo}/tar.gz/${revision}" "${digest}")
    set(path "${CMAKE_BINARY_DIR}/deps/${directory}")
    if(NOT EXISTS "${path}/.extracted")
        file(ARCHIVE_EXTRACT INPUT "${CACHE_DIR}/${name}.tar.gz" DESTINATION "${CMAKE_BINARY_DIR}/deps")
        file(TOUCH "${path}/.extracted")
    endif()
    set(${name}_src "${path}" PARENT_SCOPE)
endfunction()

set(metal_version c595afef4a5dc388f4047cd0c69f9e7f9468d9ed) # macOS 26.4
source_archive(metal-cpp apple/metal-cpp ${metal_version} metal-cpp-${metal_version}
    2481ac2d5c288b342df5c84337b2ad85750066b76e1d7d4e022aa55113cce98a)
set(metal_src "${metal-cpp_src}")
# Apple publishes the C++ headers on https://developer.apple.com/metal/cpp/.
add_library(apple_metal_cpp INTERFACE)
add_library(Apple::MetalCpp ALIAS apple_metal_cpp)
target_include_directories(apple_metal_cpp SYSTEM INTERFACE "${metal_src}")
target_compile_definitions(apple_metal_cpp INTERFACE "TOKYO_METAL_CPP_REVISION=\"${metal_version}\"")
target_link_libraries(apple_metal_cpp INTERFACE "-framework Foundation" "-framework Metal" "-framework QuartzCore")
source_archive(draco google/draco refs/tags/1.5.7 draco-1.5.7
    bf6b105b79223eab2b86795363dfe5e5356050006a96521477973aba8f036fe1)
set(json_base "https://raw.githubusercontent.com/nlohmann/json/v3.12.0")
fetch_file(json.hpp "${json_base}/single_include/nlohmann/json.hpp"
    aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63)
fetch_file(JSON-LICENSE.txt "${json_base}/LICENSE.MIT"
    46a65cffd1ea955132d95a8dd921640714a8d6b537d2e4e482d31145ae95b603)
source_archive(schema pboettch/json-schema-validator refs/tags/2.3.0 json-schema-validator-2.3.0
    2c00b50023c7d557cdaa71c0777f5bcff996c4efd7a539e58beaa4219fa2a5e1)
file(MAKE_DIRECTORY "${CMAKE_BINARY_DIR}/nlohmann")
configure_file("${CACHE_DIR}/json.hpp" "${CMAKE_BINARY_DIR}/nlohmann/json.hpp" COPYONLY)
add_library(nlohmann_json INTERFACE)
add_library(nlohmann_json::nlohmann_json ALIAS nlohmann_json)
target_include_directories(nlohmann_json SYSTEM INTERFACE "${CMAKE_BINARY_DIR}")
add_library(nlohmann_json_schema_validator STATIC)
add_subdirectory("${schema_src}/src" validator EXCLUDE_FROM_ALL)
target_compile_features(nlohmann_json_schema_validator PRIVATE cxx_std_20)
set(earcut_base "https://raw.githubusercontent.com/mapbox/earcut.hpp/v2.2.4")
fetch_file(earcut.hpp "${earcut_base}/include/mapbox/earcut.hpp"
    3b838bc3f643d34ced850b6d53b19e2d9abdf6c2c067425b02868d131379b3cc)
fetch_file(EARCUT-LICENSE.txt "${earcut_base}/LICENSE"
    828f2aed51b6526881a236758ec9b08cd69928fbfc70346d9d44a0b3a3444fe1)

set(DRACO_GLTF_BITSTREAM ON CACHE BOOL "Only the glTF decoder features")
set(DRACO_TESTS OFF CACHE BOOL "")
set(BUILD_SHARED_LIBS OFF)
set(CMAKE_POLICY_DEFAULT_CMP0148 OLD)
add_subdirectory("${draco_src}" draco EXCLUDE_FROM_ALL)
