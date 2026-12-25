# The sources of the people and the traffic by the hour, as the Web's credits page gives them (ja.ts, with
# the names, addresses and licences credits.ts puts in): e-Stat's residents (areas.json `d`), 東京都's
# daytime people (`dd`), 国土交通省's census and 警視庁's bicycles (VolumeRules.cmake), which the terms ask
# for wherever the figures are shipped. After AtlasRules.cmake, whose atlas_text reads a sentence of ja.ts.
# Why only the last sentence of the `use` texts (the figures are the game's own work, not the offices'): the
# first says what the Mac does with them, true once the traffic and the crowd follow the hour.
read_rules(volumeCreditsTs game/credits)
function(volume_credit_part out pattern)
    string(REGEX MATCH "${pattern}" found "${volumeCreditsTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${out} from game/credits (${pattern})")
    endif()
    set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
endfunction()
# One source's rows. ${ARGN}: where its text breaks, each piece starting a new row. Why broken here: the
# credits page draws a row on one line and squeezes what is too long for it (Overlay.cpp credits), and
# these run to three times its width; tests/Tests.cpp measures them.
function(volume_credit_rows text)
    if(NOT text MATCHES "^出典：" OR text MATCHES "[{}\"\\\\]")
        message(FATAL_ERROR "Not the 出典 sentence read here: ${text}")
    endif()
    foreach(break ${ARGN})
        string(FIND "${text}" "${break}" at)
        if(at LESS 1)
            message(FATAL_ERROR "The credit no longer has \"${break}\" to start a row with: ${text}")
        endif()
        string(SUBSTRING "${text}" 0 ${at} row)
        string(SUBSTRING "${text}" ${at} -1 text)
        string(APPEND volumeCredits "    \"${row}\",\n")
    endforeach()
    set(volumeCredits "${volumeCredits}    \"${text}\",\n" PARENT_SCOPE)
endfunction()
# The last sentence of a `use` text.
function(volume_disclaimer out key)
    atlas_text(use "${key}")
    string(FIND "${use}" "数値はゲームが" at)
    if(at LESS 0 OR NOT use MATCHES "作成したものではありません。$")
        message(FATAL_ERROR "${key} in i18n/ja no longer ends with whose work the figures are: ${use}")
    endif()
    string(SUBSTRING "${use}" ${at} -1 use)
    set(${out} "${use}" PARENT_SCOPE)
endfunction()

set(volumeCredits "")
atlas_text(estat credits.estat.source)
atlas_text(estatName credits.link.estat)
atlas_text(estatTerms credits.link.terms)
volume_credit_part(estatUrl "estat: link[(]\"([^\"]+)\", w[(]\"credits[.]link[.]estat\"[)][)]")
string(REPLACE "{estat}" "${estatName}" estat "${estat}")
string(REPLACE "{terms}" "${estatTerms}" estat "${estat}")
volume_credit_rows("${estat}　${estatUrl}" "を加工して作成")

atlas_text(census credits.census.source)
atlas_text(censusName credits.link.census)
volume_disclaimer(censusOwn credits.census.use)
volume_credit_part(censusUrl "const CENSUS_URL = \"([^\"]+)\";")
string(REPLACE "{census}" "${censusName}" census "${census}")
string(REPLACE "{url}" "${censusUrl}" census "${census}")
volume_credit_rows("${census}${censusOwn}" "（${censusUrl}" "数値はゲームが")

foreach(source daytime mpdVolume)
    atlas_text(text credits.${source}.source)
    volume_disclaimer(own credits.${source}.use)
    volume_credit_part(licence "\"credits[.]${source}[.]source\", [(][)] => [(][{][^}]*license: link[(]CC_BY_DEED, \"([^\"]+)\"[)]")
    if(source STREQUAL "daytime")
        volume_credit_part(url "const DAYTIME_URL = \"([^\"]+)\";")
    else()
        volume_credit_part(url "const MPD_VOLUME_URL = \"([^\"]+)\";")
    endif()
    string(REPLACE "{url}" "${url}" text "${text}")
    string(REPLACE "{license}" "${licence}" text "${text}")
    volume_credit_rows("${text}${own}" "（${url}" "この著作物を改変" "数値はゲームが")
endforeach()
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/VolumeCredits.hpp" CONTENT "#pragma once
namespace tokyo::rules::volume {
inline constexpr const char* credits[] = {
${volumeCredits}};
}
" @ONLY)
