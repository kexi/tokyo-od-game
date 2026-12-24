# 架空のチェーンの店先 (ChainSpots.cpp). Every size, reach and light of the plan belongs to the Web
# planner (chainSpotsPlan.ts) and its drawing (chainSpots.ts, chainGeometry.ts). Read them once at configure time, without
# a JavaScript runtime in the app, so the two editions cannot plan other fronts. The chains themselves
# (ids, kinds, colours and the sheet's cells) are read at run time from assets/chainspots/chains.json.
read_rules(chainPlan world/chainSpotsPlan)
read_rules(chainDraw world/chainSpots)
read_rules(chainSheet world/chainGeometry)
set(header "#pragma once\nnamespace tokyo::chain {\n")
set(number "-?[0-9]+[.]?[0-9]*")
# A value written `const NAME = 1.5;` (exported, typed or not).
macro(chain_number name source)
    string(REGEX MATCH "const ${name}(: [a-zA-Z]+)? = (${number});" found "${${source}}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${name} from ${source}")
    endif()
    string(APPEND header "inline constexpr float ${name} = float(${CMAKE_MATCH_2});\n")
endmacro()
# A colour written `const NAME = 0xrrggbb;`.
macro(chain_colour name)
    string(REGEX MATCH "const ${name} = (0x[0-9a-fA-F]+);" found "${chainPlan}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the colour ${name} from chainPlan")
    endif()
    string(APPEND header "inline constexpr unsigned ${name} = ${CMAKE_MATCH_1}u;\n")
endmacro()
# A list written `const NAME = [a, b, ...] as const;`: every entry a number.
macro(chain_list name source)
    string(REGEX MATCH "const ${name} = [[]([^]]*)[]] as const;" found "${${source}}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the list ${name} from ${source}")
    endif()
    set(body "${CMAKE_MATCH_1}")
    string(REGEX REPLACE "${number}" "" rest "${body}")
    string(REGEX REPLACE "[ \t\r\n,]" "" rest "${rest}")
    if(NOT rest STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from ${source}: '${rest}' is not a number")
    endif()
    string(REGEX MATCHALL "${number}" entries "${body}")
    list(TRANSFORM entries PREPEND "float(")
    list(TRANSFORM entries APPEND ")")
    list(JOIN entries ", " joined)
    string(APPEND header "inline constexpr float ${name}[] = {${joined}};\n")
endmacro()
# A table written `const NAME = { key: 1, other: [2, 3], ... } as const;`. Why not take what the pattern
# finds and leave the rest: an entry written as an expression or a name the pattern cuts would give its
# first number, and the Mac edition alone would plan with it. Whatever is left once the entries and
# their separators are taken out stops the build instead (PoleRules.cmake does the same).
macro(chain_table name source)
    string(REGEX MATCH "const ${name} = [{]([^}]*)[}] as const;" found "${${source}}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the table ${name} from ${source}")
    endif()
    set(body "${CMAKE_MATCH_1}")
    set(entry "[a-zA-Z]+: (${number}|[[][^]]*[]])")
    string(REGEX REPLACE "${entry}" "" rest "${body}")
    string(REGEX REPLACE "[ \t\r\n,]" "" rest "${rest}")
    if(NOT rest STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from ${source}: '${rest}' is not `name: number`")
    endif()
    string(REGEX MATCHALL "${entry}" fields "${body}")
    foreach(field IN LISTS fields)
        string(REGEX MATCH "([a-zA-Z]+): (.*)" found "${field}")
        set(key "${CMAKE_MATCH_1}")
        set(value "${CMAKE_MATCH_2}")
        if(value MATCHES "^[[]")
            string(REGEX MATCHALL "${number}" entries "${value}")
            list(TRANSFORM entries PREPEND "float(")
            list(TRANSFORM entries APPEND ")")
            list(JOIN entries ", " joined)
            string(APPEND header "inline constexpr float ${name}_${key}[] = {${joined}};\n")
        else()
            string(APPEND header "inline constexpr float ${name}_${key} = float(${value});\n")
        endif()
    endforeach()
endmacro()

foreach(key STREET_REACH FACE_CLEAR WALL_REACH END_IN SAME_PLANE FORECOURT FAR_FROM_KERB LOOK_DIRECTIONS
        PLANE_BACK PANEL_GLOW BAND_GLOW CANOPY_UNDER_GLOW STATION_WALL_REACH STEP_UP CANOPY_STEP WIDTH_PER_GAP)
    chain_number(${key} chainPlan)
endforeach()
foreach(key PALE GREY DARK ISLAND)
    chain_colour(${key})
endforeach()
foreach(key SIGN_SLIDE KERB_SLIDE FRONT_WIDTHS STATION_LOOK)
    chain_list(${key} chainPlan)
endforeach()
foreach(key BAND CANOPY SAME_STREET SEEN_FROM OPEN_TO STORE_PROBE GLASS KERB_INSET POLE_CHECK POLE_PARTS
        PAY_MACHINE LOT_EDGE STATION CANOPY_PARTS LUMA WHITE_ART STATION_TOP)
    chain_table(${key} chainPlan)
endforeach()
# The pole signs' sizes by kind: `kind: { pole: …, face: …, panel: … }` each.
string(REGEX MATCH "const POLE_SIZE = [{](([^{}]*[{][^}]*[}])+)[^}]*[}] as const;" found "${chainPlan}")
if(NOT found)
    message(FATAL_ERROR "Cannot read POLE_SIZE from chainPlan")
endif()
set(sizes "${CMAKE_MATCH_1}")
string(APPEND header "struct PoleSize {\n    float pole, face, panel;\n};\n")
foreach(kind park fuel conv)
    set(size "")
    foreach(field pole face panel)
        string(REGEX MATCH "${kind}: [{][^}]*${field}: (${number})" found "${sizes}")
        if(NOT found)
            message(FATAL_ERROR "No ${field} for the ${kind} pole sign in POLE_SIZE")
        endif()
        list(APPEND size "float(${CMAKE_MATCH_1})")
    endforeach()
    list(JOIN size ", " joined)
    string(APPEND header "inline constexpr PoleSize POLE_SIZE_${kind}{${joined}};\n")
endforeach()
# chainSpots.ts: how far the fronts are drawn on a PC, the poles' clearance, the art's light at night,
# the cells' inset on the sheet, and how its probe reads the streets (how far isRoad looks, how near the
# centreline a point is on it). Why not its FRONT_REACH: the Web asks the kerbside to look again within it
# of a front that came late; the Mac plans the fronts before the kerbside of the same City.
chain_table(DRAW_REACH chainDraw)
foreach(key FURNITURE_CLEAR NIGHT_LIGHT ROAD_REACH ON_CENTRELINE)
    chain_number(${key} chainDraw)
endforeach()
chain_number(UV_INSET chainSheet)
# The credit as the Web's credits page gives it (credits.ts): the heading with the ODbL notice the
# data ships with, then the extract's two sentences (where the places come from, with the Geofabrik
# link's address; that the names and the art are made up), a row each of the Mac's credits, which
# squeezes a longer row to the panel's width.
atlas_text(chainHeading credits.h.chainSpots)
atlas_text(chainExtract credits.chainSpots.extract)
read_rules(chainCredits game/credits)
string(REGEX MATCH "text[(]\"credits[.]chainSpots[.]extract\", [{][ \r\n]*geofabrik: link[(]\"([^\"]+)\""
    found "${chainCredits}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the chain spots' Geofabrik link from credits")
endif()
# The sentence names the extract round the placeholder ("Geofabrik の関東抽出（{geofabrik}）"): the
# address stands in it alone.
string(REPLACE "{geofabrik}" "${CMAKE_MATCH_1}" chainExtract "${chainExtract}")
# Why FIND, not a regex: cmake's regex reads bytes, and "[^。]" would refuse the kana that share its lead byte.
string(FIND "${chainExtract}" "。" stop)
math(EXPR stop "${stop} + 3")
string(SUBSTRING "${chainExtract}" 0 ${stop} chainSource)
string(SUBSTRING "${chainExtract}" ${stop} -1 chainFiction)
if(stop LESS 3 OR chainFiction STREQUAL "" OR chainExtract MATCHES "[{}]")
    message(FATAL_ERROR "credits.chainSpots.extract is not the two sentences read here: ${chainExtract}")
endif()
string(APPEND header "inline constexpr char credit[] = \"${chainHeading}　© OpenStreetMap contributors、ODbL 1.0（Resources/data/chainspots.LICENSE.txt）\";\n"
    "inline constexpr char creditSource[] = \"${chainSource}\";\n"
    "inline constexpr char creditFiction[] = \"${chainFiction}\";\n")
string(APPEND header "}\n")
file(WRITE "${CMAKE_BINARY_DIR}/ChainSpotRules.in" "${header}")
configure_file("${CMAKE_BINARY_DIR}/ChainSpotRules.in" "${CMAKE_BINARY_DIR}/ChainSpotRules.hpp" COPYONLY)
