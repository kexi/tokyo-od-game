# When it is dark enough for the lamps: the Web's night factor of the sun's elevation and its threshold.
read_rules(skyLight world/skyLight)
set(header "#pragma once\nnamespace tokyo::skylight {\n")
string(REGEX MATCH "nightFactorAt = [(]elevation: number[)]: number => smoothstep[(]-elevation, (-?[0-9.]+), (-?[0-9.]+)[)];"
    found "${skyLight}")
if(NOT found)
    message(FATAL_ERROR "Cannot read nightFactorAt from skyLight")
endif()
string(APPEND header "// nightFactorAt(elevation) = smoothstep(-elevation, nightFrom, nightTo), degrees.\n"
    "inline constexpr float nightFrom = float(${CMAKE_MATCH_1}), nightTo = float(${CMAKE_MATCH_2});\n")
string(REGEX MATCH "export const LAMPS_NIGHT = ([0-9.]+);" found "${skyLight}")
if(NOT found)
    message(FATAL_ERROR "Cannot read LAMPS_NIGHT from skyLight")
endif()
string(APPEND header "inline constexpr float lampsNight = float(${CMAKE_MATCH_1});\n}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/SkyRules.hpp" CONTENT "${header}" @ONLY)
