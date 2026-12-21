# The JMA tide table as src/world/tide.ts reads it: the datum, the spring high water, the yearly URL
# and the fixed-width text layout, plus the credit ja.ts gives it. ${tide} is read in StreetRules.cmake
# (TK_MEAN, beside the water's other levels); this file comes after AtlasRules.cmake for atlas_text.
function(tide_capture out pattern)
    string(REGEX MATCH "${pattern}" match "${tide}")
    if(NOT match OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${out} from world/tide (${pattern})")
    endif()
    set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
    set(${out}_2 "${CMAKE_MATCH_2}" PARENT_SCOPE)
endfunction()
tide_capture(tideDatum "export const TK_DATUM = (-?[0-9]+[.][0-9]+);")
# Why the number before "- TK_MEAN": TK_AMPLITUDE is an expression in tide.ts, so the Mac derives it
# from the same two figures instead of carrying the difference.
tide_capture(tideHigh "const TK_AMPLITUDE = ([0-9]+[.][0-9]+) - TK_MEAN;")
# [$][{] keeps cmake from expanding the template's ${year}.
tide_capture(tideUrl "const URL = [(]year: number[)] => `([^`]+)[$][{]year[}]([^`]+)`;")
set(tideSuffix "${tideUrl_2}")
tide_capture(tideMinLength "l[.]length >= ([0-9]+)")
tide_capture(tideMinDays "lines[.]length < ([0-9]+)[)] return null")
tide_capture(tideCentury "const year = ([0-9]+) [+] Number")
tide_capture(tideYearFrom "Number[(]lines[[]0[]][.]slice[(]([0-9]+), ([0-9]+)[)][)]")
set(tideYearTo "${tideYearFrom_2}")
tide_capture(tideHours "for [(]let h = 0; h < ([0-9]+); h[+][+][)]")
tide_capture(tideColumn "line[.]slice[(]h [*] ([0-9]+), h [*] [0-9]+ [+] [0-9]+[)][)] / ([0-9]+)")
set(tideCm "${tideColumn_2}")

# The credit as the Web's credits page writes it (credits.ts): credits.tide.source with the link's words
# for {tide}, and the page that link opens, then credits.tide.use (the tidal water rises and falls with
# the tide, 12d) on a line of its own, as the street trees' use follows their credit.
atlas_text(tideSource credits.tide.source)
atlas_text(tideUse credits.tide.use)
atlas_text(tideLink credits.link.jmaTide)
atlas_text(jmaResponsibility credits.jma.responsibility)
read_rules(tideCredits game/credits)
string(REGEX MATCH "tide: link[(]\"([^\"]+)\", w[(]\"credits[.]link[.]jmaTide\"[)][)]" found "${tideCredits}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the tide table's link from game/credits")
endif()
set(tidePage "${CMAKE_MATCH_1}")
string(REPLACE "{tide}" "${tideLink}" tideSource "${tideSource}")
if(NOT tideSource MATCHES "^出典：" OR tideSource MATCHES "[{}]")
    message(FATAL_ERROR "credits.tide.source is not the 出典 sentence read here: ${tideSource}")
endif()

file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/TideRules.hpp" CONTENT "#pragma once
namespace tokyo::tide {
// 潮位表基準面 of 東京 in T.P. m, and the spring high water of the predictions (TK_DATUM, TK_AMPLITUDE).
inline constexpr float DATUM = ${tideDatum}f, HIGH = ${tideHigh}f;
// One year's table: prefix + year + suffix.
inline constexpr char tablePrefix[] = \"${tideUrl}\", tableSuffix[] = \"${tideSuffix}\";
// A day's line: at least minLength bytes, hours columns of column bytes (cm above the datum), the
// year's last two digits in [yearFrom, yearTo) after century; at least minDays such lines.
inline constexpr int minLength = ${tideMinLength}, minDays = ${tideMinDays}, century = ${tideCentury};
inline constexpr int yearFrom = ${tideYearFrom}, yearTo = ${tideYearTo}, hours = ${tideHours}, column = ${tideColumn};
inline constexpr float cmPerMetre = ${tideCm}.f;
inline constexpr char credit[] = \"${tideSource}${jmaResponsibility}　${tidePage}\";
inline constexpr char use[] = \"${tideUse}\";
}
" @ONLY)
