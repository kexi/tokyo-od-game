# 行政処分 (src/game/sanctions.ts SUSPENSION, SHORTENED and REVOCATION_YEARS): the days of suspension per
# 累積点数 and 前歴, the days a 停止処分者講習 takes off, and the years of a revocation. The 6 and 15 the
# HUD once wrote out are checked against src/game/traffic.ts SUSPENSION_POINTS and REVOCATION_POINTS.
read_rules(sanctionTs game/sanctions)
read_rules(sanctionLaw game/traffic)

set(sanctionHeader "#pragma once\n\nnamespace tokyo::sanction {\n")
string(FIND "${sanctionTs}" "export const SUSPENSION:" at)
if(at LESS 0)
    message(FATAL_ERROR "Cannot find SUSPENSION in src/game/sanctions.ts")
endif()
string(SUBSTRING "${sanctionTs}" ${at} -1 suspensionBody)
string(FIND "${suspensionBody}" "\n];" end)
if(end LESS 0)
    message(FATAL_ERROR "Cannot find the end of SUSPENSION in src/game/sanctions.ts")
endif()
string(SUBSTRING "${suspensionBody}" 0 ${end} suspensionBody)
# One tier per 前歴: `steps: [[6, 30], [9, 60], …], revoke: 15`. Only digits, brackets, commas and
# spaces may stand between `steps:` and `revoke:`, so a tier written any other way is not skipped
# silently: the count of `revoke: N` below must match.
string(REGEX MATCHALL "steps: [[][][0-9, \r\n]*,?[ \r\n]*revoke: [0-9]+" tiers "${suspensionBody}")
string(REGEX MATCHALL "revoke: [0-9]+" revokes "${suspensionBody}")
list(LENGTH tiers tierCount)
list(LENGTH revokes revokeCount)
if(tierCount EQUAL 0 OR NOT tierCount EQUAL revokeCount)
    message(FATAL_ERROR "Cannot read every tier of SUSPENSION in src/game/sanctions.ts (${tierCount} of ${revokeCount})")
endif()
set(stepCount -1)
set(tierRows "")
foreach(tier IN LISTS tiers)
    string(REGEX MATCHALL "[[]([0-9]+), ([0-9]+)[]]" pairs "${tier}")
    list(LENGTH pairs pairCount)
    # Every inner `[` must open a pair read above (the first is the steps' own), so one written another
    # way in every tier alike is not dropped unseen.
    # Counted as characters: a CMake list does not split at a `;` inside brackets.
    string(REGEX REPLACE "[^[]" "" opened "${tier}")
    string(LENGTH "${opened}" openedCount)
    math(EXPR openedCount "${openedCount} - 1")
    if(NOT pairCount EQUAL openedCount)
        message(FATAL_ERROR "Cannot read every step of a SUSPENSION tier in src/game/sanctions.ts (${pairCount} of ${openedCount})")
    endif()
    if(stepCount EQUAL -1)
        set(stepCount ${pairCount})
    elseif(NOT pairCount EQUAL stepCount)
        message(FATAL_ERROR "The tiers of SUSPENSION in src/game/sanctions.ts differ in their number of steps")
    endif()
    set(row "")
    foreach(pair IN LISTS pairs)
        string(REGEX MATCH "[[]([0-9]+), ([0-9]+)[]]" found "${pair}")
        string(APPEND row "{${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}}, ")
    endforeach()
    string(REGEX MATCH "revoke: ([0-9]+)" found "${tier}")
    string(APPEND tierRows "    {{${row}}, ${CMAKE_MATCH_1}},\n")
endforeach()
if(stepCount LESS 1)
    message(FATAL_ERROR "SUSPENSION in src/game/sanctions.ts has a tier without steps")
endif()
string(APPEND sanctionHeader
    "// sanctions.ts SUSPENSION: per 前歴 (the last tier for every 前歴 from its index on), the days of\n"
    "// suspension from each 累積点数 and the 累積点数 that revokes.\n"
    "struct Step {\n    int from, days;\n};\n"
    "inline constexpr int stepCount = ${stepCount};\n"
    "struct Tier {\n    Step steps[stepCount];\n    int revoke;\n};\n"
    "inline constexpr Tier tiers[] = {\n${tierRows}};\n")

string(REGEX MATCH "export const SHORTENED: Record<number, number> = [{]([0-9:, ]+)[}];" found "${sanctionTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SHORTENED from src/game/sanctions.ts")
endif()
set(shortenedBody "${CMAKE_MATCH_1}")
string(REGEX MATCHALL "[0-9]+: [0-9]+" shortenedPairs "${shortenedBody}")
string(REGEX REPLACE "[^:]" "" colons "${shortenedBody}")
list(LENGTH shortenedPairs shortenedCount)
string(LENGTH "${colons}" colonCount)
if(NOT shortenedCount EQUAL colonCount)
    message(FATAL_ERROR "Cannot read every entry of SHORTENED in src/game/sanctions.ts (${shortenedCount} of ${colonCount})")
endif()
set(shortenedRows "")
foreach(pair IN LISTS shortenedPairs)
    string(REGEX MATCH "([0-9]+): ([0-9]+)" found "${pair}")
    string(APPEND shortenedRows "{${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}}, ")
endforeach()
string(APPEND sanctionHeader
    "// sanctions.ts SHORTENED: the days a 停止処分者講習 takes off a suspension of `days` (none if unlisted).\n"
    "struct Shortened {\n    int days, off;\n};\n"
    "inline constexpr Shortened shortened[] = {${shortenedRows}};\n")

# REVOCATION_YEARS, the 欠格期間 by 前歴 (the last for every 前歴 past it, as decideSanction indexes it):
# read whole, every comma-separated number counted.
string(REGEX MATCH "\nconst REVOCATION_YEARS = [[]([0-9, ]+)[]];" found "${sanctionTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read REVOCATION_YEARS from src/game/sanctions.ts")
endif()
set(revocationBody "${CMAKE_MATCH_1}")
string(REGEX MATCHALL "[0-9]+" revocationYears "${revocationBody}")
string(REGEX REPLACE "[^,]" "" revocationCommas "${revocationBody}")
string(LENGTH "${revocationCommas}" revocationCommaCount)
list(LENGTH revocationYears revocationCount)
math(EXPR revocationExpected "${revocationCommaCount} + 1")
if(NOT revocationCount EQUAL revocationExpected)
    message(FATAL_ERROR "Cannot read every entry of REVOCATION_YEARS in src/game/sanctions.ts")
endif()
string(REPLACE ";" ", " revocationRow "${revocationYears}")
string(APPEND sanctionHeader
    "// sanctions.ts REVOCATION_YEARS: a revocation's 欠格期間 by 前歴, the last for every 前歴 past it.\n"
    "inline constexpr int revocationYears[] = {${revocationRow}};\n")

string(REGEX MATCH "export const DAYS_PER_YEAR = ([0-9]+);" found "${sanctionTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read DAYS_PER_YEAR from src/game/sanctions.ts")
endif()
string(APPEND sanctionHeader
    "// sanctions.ts DAYS_PER_YEAR: the days of suspension a year of 欠格期間 counts for.\n"
    "inline constexpr int daysPerYear = ${CMAKE_MATCH_1};\n")

foreach(pair "suspensionPoints;SUSPENSION_POINTS" "revocationPoints;REVOCATION_POINTS")
    list(GET pair 0 name)
    list(GET pair 1 key)
    string(REGEX MATCH "export const ${key} = ([0-9]+);" found "${sanctionLaw}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from src/game/traffic.ts")
    endif()
    string(APPEND sanctionHeader "inline constexpr int ${name} = ${CMAKE_MATCH_1};\n")
endforeach()
# How long the warning on getting in while suspended waits for the second press (main.ts).
set(sanctionMainPath "${ROOT}/src/main.ts")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${sanctionMainPath}")
file(READ "${sanctionMainPath}" sanctionMain)
string(REGEX MATCH "\nconst SUSPENDED_ASK_MS = ([0-9]+);" found "${sanctionMain}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SUSPENDED_ASK_MS from src/main.ts")
endif()
string(APPEND sanctionHeader "inline constexpr float suspendedAskS = ${CMAKE_MATCH_1} / 1000.f;\n")
string(APPEND sanctionHeader
    "// traffic.ts names the thresholds without 前歴 apart: they must be the first tier's.\n"
    "static_assert(tiers[0].steps[0].from == suspensionPoints, \"SUSPENSION_POINTS is not SUSPENSION's first step\");\n"
    "static_assert(tiers[0].revoke == revocationPoints, \"REVOCATION_POINTS is not SUSPENSION's first revoke\");\n"
    "} // namespace tokyo::sanction\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/SanctionRules.hpp" CONTENT "${sanctionHeader}" @ONLY)
