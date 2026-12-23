# 違反の記録 (src/game/violationStore.ts, drivingTips.ts and i18n/law.ts): how many records the history
# keeps, the weekdays a record's clock is written with, and the 運転のヒント per violation with the
# default one. Not traffic.ts's Detector and ViolationStatus: the ledger's Ticket::Status and Detector
# (Game.hpp, ③ B2) name them, and the review's status line is PursuitRules.cmake's review.* texts.
# After AtlasRules.cmake, whose atlas_text reads the tips' sentences from ja.ts. Each list read is
# counted against the source, so a value written another way stops the build instead of going missing.
read_rules(recordStore game/violationStore)
read_rules(recordTips game/drivingTips)
read_rules(recordLaw i18n/law)
read_rules(recordReview game/violationReview)

set(recordHeader "#pragma once\n\nnamespace tokyo::record {\n")

string(REGEX MATCH "\nconst KEEP = ([0-9]+);" found "${recordStore}")
if(NOT found)
    message(FATAL_ERROR "Cannot read KEEP from src/game/violationStore.ts")
endif()
string(APPEND recordHeader
    "// violationStore.ts KEEP: the oldest records go once there are more than this many.\n"
    "inline constexpr int keep = ${CMAKE_MATCH_1};\n")
string(REGEX MATCH "\nexport const SAVE_INTERVAL_MS = ([0-9]+);" found "${recordStore}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SAVE_INTERVAL_MS from src/game/violationStore.ts")
endif()
string(APPEND recordHeader
    "// violationStore.ts SAVE_INTERVAL_MS: how often main.ts writes the changed records.\n"
    "inline constexpr int saveIntervalMs = ${CMAKE_MATCH_1};\n")

# violationReview.ts: the screen kept with a record (SHOT_WIDTH × SHOT_HEIGHT px, JPEG at SHOT_QUALITY) and
# how long before the violation リプレイで見る starts (REPLAY_LEAD_MS).
string(APPEND recordHeader
    "// violationReview.ts: the screen kept with a record and リプレイで見る's lead before the violation.\n")
foreach(pair "SHOT_WIDTH;shotWidth;[0-9]+" "SHOT_HEIGHT;shotHeight;[0-9]+" "SHOT_QUALITY;shotQuality;[0-9]*[.]?[0-9]+"
        "REPLAY_LEAD_MS;replayLeadMs;[0-9]+")
    list(GET pair 0 tsName)
    list(GET pair 1 cName)
    list(GET pair 2 pattern)
    string(REGEX MATCH "\nexport const ${tsName} = (${pattern});" found "${recordReview}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${tsName} from src/game/violationReview.ts")
    endif()
    set(value "${CMAKE_MATCH_1}")
    if(tsName STREQUAL "SHOT_QUALITY")
        string(APPEND recordHeader "inline constexpr float ${cName} = float(${value});\n")
    else()
        string(APPEND recordHeader "inline constexpr int ${cName} = ${value};\n")
    endif()
endforeach()
# ja.ts review.replayGone names the Web's 5 minutes of recording; the Mac keeps less (Game::replayFrames),
# so its number and unit become {seconds} 秒 for Violations.cpp to fill. The rest of the sentence is ja.ts's.
atlas_text(replayGone "review.replayGone")
string(REGEX REPLACE "直近 [0-9]+ 分" "直近 {seconds} 秒" replayGoneSeconds "${replayGone}")
if(replayGoneSeconds STREQUAL replayGone)
    message(FATAL_ERROR "review.replayGone in src/i18n/ja.ts no longer reads 直近 N 分: ${replayGone}")
endif()
string(APPEND recordHeader
    "// ja.ts review.replayGone with the Mac's span of recording for its {seconds}.\n"
    "inline constexpr char replayGone[] = R\"w(${replayGoneSeconds})w\";\n")

# i18n/law.ts WEEKDAYS: the day of the week of a record's clock, Sunday first (one character each).
string(REGEX MATCH "\nconst WEEKDAYS = \"([^\"]+)\";" found "${recordLaw}")
if(NOT found)
    message(FATAL_ERROR "Cannot read WEEKDAYS from src/i18n/law.ts")
endif()
set(weekdayText "${CMAKE_MATCH_1}")
# CMake counts bytes: seven kanji are 21 bytes of UTF-8, each led by an E-byte.
string(HEX "${weekdayText}" weekdayHex)
string(LENGTH "${weekdayHex}" weekdayHexLength)
if(NOT weekdayHexLength EQUAL 42 OR NOT weekdayHex MATCHES "^(e.....)+$")
    message(FATAL_ERROR "WEEKDAYS in src/i18n/law.ts is not seven kanji: ${weekdayText}")
endif()
set(weekdayRows "")
foreach(i RANGE 0 6)
    math(EXPR from "${i} * 3")
    string(SUBSTRING "${weekdayText}" ${from} 3 day)
    string(APPEND weekdayRows "\"${day}\", ")
endforeach()
string(APPEND recordHeader "inline constexpr const char* weekdays[] = {${weekdayRows}};\n")

# drivingTips.ts TIPS: `kind: "tips.key",` per row, each key's sentence from ja.ts.
string(FIND "${recordTips}" "const TIPS: Record<string, MessageKey> = {" at)
if(at LESS 0)
    message(FATAL_ERROR "Cannot find TIPS in src/game/drivingTips.ts")
endif()
string(SUBSTRING "${recordTips}" ${at} -1 tipsBody)
string(FIND "${tipsBody}" "\n};" end)
if(end LESS 0)
    message(FATAL_ERROR "Cannot find the end of TIPS in src/game/drivingTips.ts")
endif()
string(SUBSTRING "${tipsBody}" 0 ${end} tipsBody)
string(REGEX MATCHALL "\n  [a-zA-Z0-9]+: \"tips[.][a-zA-Z0-9]+\"," tipRows "${tipsBody}")
string(REGEX MATCHALL "\n  [^\n]+" tipLines "${tipsBody}")
list(LENGTH tipRows tipCount)
list(LENGTH tipLines tipLineCount)
if(tipCount LESS 20 OR NOT tipCount EQUAL tipLineCount)
    message(FATAL_ERROR "Cannot read every row of TIPS in src/game/drivingTips.ts (${tipCount} of ${tipLineCount})")
endif()
set(tipTable "")
foreach(row IN LISTS tipRows)
    string(REGEX MATCH "([a-zA-Z0-9]+): \"(tips[.][a-zA-Z0-9]+)\"" found "${row}")
    set(kind "${CMAKE_MATCH_1}")
    atlas_text(text "${CMAKE_MATCH_2}")
    string(APPEND tipTable "    {\"${kind}\", R\"w(${text})w\"},\n")
endforeach()
# tipFor's last resort, as `?? "tips.default"`.
string(FIND "${recordTips}" "\"tips.default\"" defaultAt)
if(defaultAt LESS 0)
    message(FATAL_ERROR "Cannot find tips.default in src/game/drivingTips.ts")
endif()
atlas_text(tipDefault "tips.default")
string(APPEND recordHeader
    "// drivingTips.ts TIPS: the tip for each kind of violation (ja.ts tips.*), and tips.default for the rest.\n"
    "struct Tip {\n    const char *kind, *text;\n};\n"
    "inline constexpr Tip tips[] = {\n${tipTable}};\n"
    "inline constexpr char tipDefault[] = R\"w(${tipDefault})w\";\n"
    "} // namespace tokyo::record\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/RecordRules.hpp" CONTENT "${recordHeader}" @ONLY)
