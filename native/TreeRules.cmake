# The street trees' year and species: the Web's tables, read at build time (the app has no JS runtime).
# A table the expressions below cannot read in full stops the build and names the species or row:
# each table is read, what was read is taken out, and anything left but its separators is an error.
read_rules(treeSeason world/streetTreeSeason)
read_rules(treeKinds world/streetTreeKinds)
read_rules(treeAssumptions world/streetTreeAssumptions)
read_rules(treeSpec world/streetTreeSpec)
read_rules(treeDrawing world/streetTrees)
read_rules(treePlan world/streetTreePlan)
read_rules(roadKinds world/roadClass)
read_rules(credits game/credits)
set(header "#pragma once\n#include <cstdint>\n#include <span>\nnamespace tokyo::rules::trees {\n")
function(tree_capture out source pattern)
    string(REGEX MATCH "${pattern}" match "${${source}}")
    if(NOT match OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${out} from ${source} (${pattern})")
    endif()
    set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
endfunction()
# Names in a quoted list, in order, as C++ enumerators and their spellings.
function(tree_names out source pattern expected)
    string(REGEX MATCHALL "${pattern}" found "${source}")
    set(names "")
    foreach(item IN LISTS found)
        string(REGEX MATCH "\"([a-z]+)\"" quoted "${item}")
        list(APPEND names "${CMAKE_MATCH_1}")
    endforeach()
    list(LENGTH names count)
    if(NOT count EQUAL expected)
        message(FATAL_ERROR "Expected ${expected} names for ${out}, read ${count}: ${names}")
    endif()
    set(${out} "${names}" PARENT_SCOPE)
endfunction()

# LeafKind (13 ways through the year) and TREE_FORMS (6 crowns), in the Web's order.
tree_capture(leafBlock treeKinds "export type LeafKind =([^;]*);")
tree_names(leaves "${leafBlock}" "[|] \"[a-z]+\"" 13)
tree_capture(formBlock treeKinds "export const TREE_FORMS: readonly TreeForm\\[\\] = \\[([^]]+)\\]")
tree_names(forms "${formBlock}" "\"[a-z]+\"" 6)
list(JOIN leaves ", " leafEnum)
list(JOIN forms ", " formEnum)
string(REPLACE ", " "\", \"" leafQuoted "${leafEnum}")
string(REPLACE ", " "\", \"" formQuoted "${formEnum}")
string(APPEND header "enum class Leaf : std::int8_t { ${leafEnum} };\n"
    "inline constexpr const char* leafNames[] = {\"${leafQuoted}\"};\n"
    "enum class Form : std::int8_t { ${formEnum} };\n"
    "inline constexpr const char* formNames[] = {\"${formQuoted}\"};\n")

# TOKYO_PHENOLOGY: the 気象庁 normals the seasons are tied to, [month, day].
tree_capture(phenology treeSeason "export const TOKYO_PHENOLOGY = [{]([^}]*)[}]")
string(REGEX REPLACE "//[^\n]*" "" phenology "${phenology}")
set(dayPattern "[a-zA-Z]+: \\[[0-9]+, [0-9]+\\]")
string(REGEX MATCHALL "${dayPattern}" days "${phenology}")
# Why not count the names written ("name:") against the days read: a day written another way
# (a spread, a quoted name) is in neither count. Why strings, not a list: the rest keeps its "[".
string(REGEX REPLACE "${dayPattern}" "" rest "${phenology}")
string(REGEX REPLACE "[ \t\r\n,]+" "" leftover "${rest}")
list(LENGTH days dayCount)
if(NOT leftover STREQUAL "" OR dayCount EQUAL 0)
    message(FATAL_ERROR "Cannot read these days of TOKYO_PHENOLOGY in streetTreeSeason: ${leftover}")
endif()
string(APPEND header "struct Day { int month, day; };\nnamespace phenology {\n")
foreach(item IN LISTS days)
    string(REGEX MATCH "([a-zA-Z]+): \\[([0-9]+), ([0-9]+)\\]" parsed "${item}")
    set(phenology_${CMAKE_MATCH_1} "${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}")
    string(APPEND header "inline constexpr Day ${CMAKE_MATCH_1}{${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}};\n")
endforeach()
string(APPEND header "}\n")

tree_capture(monthStarts treeSeason "const MONTH_STARTS = \\[([0-9, ]+)\\];")
string(REGEX MATCHALL "[0-9]+" monthList "${monthStarts}")
list(LENGTH monthList months)
if(NOT months EQUAL 12)
    message(FATAL_ERROR "MONTH_STARTS must have 12 months, read ${months}")
endif()
tree_capture(year treeSeason "const YEAR = ([0-9]+);")
tree_capture(ownDays treeSeason "export const OWN_DAYS = ([0-9.]+);")
tree_capture(ownDaysStride treeSeason "export const OWN_DAYS_STRIDE = ([0-9.]+);")
string(APPEND header "inline constexpr int monthStarts[] = {${monthStarts}};\n"
    "inline constexpr int year = ${year};\n"
    "inline constexpr double ownDays = ${ownDays}, ownDaysStride = ${ownDaysStride};\n")

# SEASONS: keys in the order of the year, at(month, day, colour, leaves) or { on: P.day, colour, leaves }.
# Why not split the species on "}," after swapping the brackets: a { on: … } key ends the same way.
# Each species begins on its own line, indented once, so that line start is the separator.
tree_capture(seasons treeSeason "const SEASONS: [^=]*= [{]([^;]*)\n[}];")
string(REGEX REPLACE "//[^\n]*" "" seasons "${seasons}")
string(REPLACE "[" "{" seasons "${seasons}")
string(REPLACE "]" "}" seasons "${seasons}")
string(REGEX REPLACE "\n  ([a-z]+): " ";\\1=" seasons "${seasons}")
string(REGEX REPLACE "[ \t\r\n]+" "" seasons "${seasons}")
string(APPEND header "struct Key { int month, day; unsigned colours[3]; int count; double leaves; };\n")
set(colourPattern "(0x[0-9a-fA-F]+|[{][0-9a-fA-Fx,]+[}])")
set(atPattern "at[(][0-9]+,[0-9]+,${colourPattern},[0-9.]+[)]")
set(onPattern "[{]on:P[.][a-zA-Z]+,colour:${colourPattern},leaves:[0-9.]+,?[}]")
set(seasonNames "")
foreach(item IN LISTS seasons)
    if(item STREQUAL "")
        continue()
    endif()
    if(NOT item MATCHES "^([a-z]+)=(.*)$")
        message(FATAL_ERROR "Cannot read a species of SEASONS: ${item}")
    endif()
    set(name "${CMAKE_MATCH_1}")
    set(body "${CMAKE_MATCH_2}")
    if(NOT name IN_LIST leaves OR name IN_LIST seasonNames)
        message(FATAL_ERROR "SEASONS has an unknown or repeated LeafKind ${name}")
    endif()
    list(APPEND seasonNames "${name}")
    string(REGEX MATCHALL "${atPattern}|${onPattern}" keys "${body}")
    # Why not count "at(" and "on:" against the keys read: a key written another way (a helper such
    # as bare(…), a spread) is in neither count. A species glued to the one before is left over too.
    string(REGEX REPLACE "${atPattern}|${onPattern}" "" rest "${body}")
    list(LENGTH keys keyCount)
    if(NOT rest MATCHES "^[{],*[}],?$" OR keyCount LESS 2)
        message(FATAL_ERROR "Cannot read the keys of ${name} in SEASONS ([] shown as {}), left: ${rest}")
    endif()
    set(rows "")
    foreach(key IN LISTS keys)
        if(key MATCHES "^at[(]([0-9]+),([0-9]+),(.+),([0-9.]+)[)]$")
            set(on "${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}")
            set(colour "${CMAKE_MATCH_3}")
            set(share "${CMAKE_MATCH_4}")
        elseif(key MATCHES "^[{]on:P[.]([a-zA-Z]+),colour:(.+),leaves:([0-9.]+),?[}]$")
            set(day "${CMAKE_MATCH_1}")
            set(colour "${CMAKE_MATCH_2}")
            set(share "${CMAKE_MATCH_3}")
            if(NOT DEFINED phenology_${day})
                message(FATAL_ERROR "SEASONS ${name} names P.${day}, which TOKYO_PHENOLOGY lacks")
            endif()
            set(on "${phenology_${day}}")
        else()
            message(FATAL_ERROR "Cannot read the key ${key} of ${name} in SEASONS")
        endif()
        string(REGEX REPLACE "[{}]" "" colour "${colour}")
        string(REPLACE "," ";" colourList "${colour}")
        list(LENGTH colourList colours)
        if(colours LESS 1 OR colours GREATER 3)
            message(FATAL_ERROR "A key of ${name} in SEASONS has ${colours} colours; Key holds 1 to 3")
        endif()
        if(colours EQUAL 1)
            list(APPEND colourList 0 0)
        elseif(colours EQUAL 2)
            list(APPEND colourList 0)
        endif()
        list(JOIN colourList ", " colourRow)
        string(APPEND rows "{${on}, {${colourRow}}, ${colours}, ${share}}, ")
    endforeach()
    set(season_${name} "${rows}")
endforeach()
foreach(name IN LISTS leaves)
    if(NOT DEFINED season_${name})
        message(FATAL_ERROR "SEASONS has no year for the LeafKind ${name}")
    endif()
    string(APPEND header "inline constexpr Key ${name}Year[] = {${season_${name}}};\n")
endforeach()
list(TRANSFORM leaves APPEND "Year" OUTPUT_VARIABLE years)
list(JOIN years ", " yearList)
string(APPEND header "// In Leaf order.\ninline constexpr std::span<const Key> seasons[] = {${yearList}};\n")

# TABLE: the survey's species to a crown and a year, the first pattern that matches wins.
# A row is [/pattern/, "form", "leaf"] or [/pattern/, null], on one line or folded by oxfmt.
tree_capture(table treeKinds "const TABLE: [^=]*= \\[([^;]*)\n\\];")
string(REGEX REPLACE "//[^\n]*" "" table "${table}")
# Why swap the brackets: a cmake list does not split after an element holding an unclosed "[".
string(REPLACE "[" "{" table "${table}")
string(REPLACE "]" "}" table "${table}")
# Why each row by its own brackets, not by the "/," after a pattern: an escaped "\/" or a flag
# would cut a pattern short or drop its row and still be counted as read.
set(rowPattern "[{][ \t\r\n]*/([^/\n]+)/,[ \t\r\n]*(null|\"([a-z]+)\",[ \t\r\n]*\"([a-z]+)\"),?[ \t\r\n]*[}]")
string(REGEX MATCHALL "${rowPattern}" rows "${table}")
string(REGEX REPLACE "${rowPattern}" "" rest "${table}")
string(REGEX REPLACE "[ \t\r\n,]+" "" leftover "${rest}")
list(LENGTH rows rowCount)
if(NOT leftover STREQUAL "" OR rowCount EQUAL 0)
    string(REGEX REPLACE "[ \t\r\n]*,([ \t\r\n]*,)*[ \t\r\n]*" ", " rest "${rest}")
    message(FATAL_ERROR "Cannot read these rows of TABLE in streetTreeKinds ([] shown as {}): ${rest}")
endif()
string(APPEND header "// form and leaf -1: no model (palms, bamboo), left out.\n"
    "struct Species { const char* pattern; std::int8_t form, leaf; };\n"
    "inline constexpr Species species[] = {\n")
foreach(row IN LISTS rows)
    if(NOT row MATCHES "^${rowPattern}$")
        message(FATAL_ERROR "Cannot read the TABLE row ${row}")
    endif()
    set(pattern "${CMAKE_MATCH_1}")
    set(kind "${CMAKE_MATCH_2}")
    set(form "${CMAKE_MATCH_3}")
    set(leaf "${CMAKE_MATCH_4}")
    # Why only names, "|" and a closing "$": std::regex searches the UTF-8 bytes, where ".", "[…]",
    # "?" and the like take one byte of a character, not the whole of it as the Web's RegExp does.
    string(REGEX REPLACE "\\$($|[|])" "\\1" names "${pattern}")
    if(names MATCHES "[][\\.(){}*+?^$\"]")
        message(FATAL_ERROR "The TABLE row ${row} uses more of RegExp than names, | and a closing $")
    endif()
    if(kind STREQUAL "null")
        string(APPEND header "{R\"re(${pattern})re\", -1, -1},\n")
        continue()
    endif()
    if(NOT form IN_LIST forms OR NOT leaf IN_LIST leaves)
        message(FATAL_ERROR "The TABLE row ${row} names an unknown form or leaf")
    endif()
    string(APPEND header "{R\"re(${pattern})re\", std::int8_t(Form::${form}), std::int8_t(Leaf::${leaf})},\n")
endforeach()
string(APPEND header "};\n")
string(REGEX MATCH "const OTHER: TreeKind = [{] form: \"([a-z]+)\", leaf: \"([a-z]+)\" [}];" other "${treeKinds}")
if(NOT other OR NOT CMAKE_MATCH_1 IN_LIST forms OR NOT CMAKE_MATCH_2 IN_LIST leaves)
    message(FATAL_ERROR "Cannot read OTHER from streetTreeKinds")
endif()
string(APPEND header "// A species the table has no row for.\n"
    "inline constexpr Form otherForm = Form::${CMAKE_MATCH_1};\ninline constexpr Leaf otherLeaf = Leaf::${CMAKE_MATCH_2};\n")

# ADDED_SPECIES: the rows added where the survey has none, one species a street, by weight.
# Why up to "], verified:", not the first "]": a list carried on ("].concat(…)") would be dropped.
tree_capture(added treeAssumptions
    "export const ADDED_SPECIES: [^=]*= [{][ \t\r\n]+value: \\[([^]]*)\\],[ \t\r\n]+verified:")
string(REGEX REPLACE "//[^\n]*" "" added "${added}")
set(addedPattern "[{] species: \"([^\"]+)\", weight: ([0-9.]+), height: ([0-9.]+), spread: ([0-9.]+), girth: ([0-9.]+),? [}]")
string(REGEX MATCHALL "${addedPattern}" addedRows "${added}")
# Why not count "species:" against the rows read: a row written another way (a spread) is in neither.
string(REGEX REPLACE "${addedPattern}" "" rest "${added}")
string(REGEX REPLACE "[ \t\r\n,]+" "" leftover "${rest}")
list(LENGTH addedRows addedCount)
if(NOT leftover STREQUAL "" OR addedCount EQUAL 0)
    message(FATAL_ERROR "Cannot read these rows of ADDED_SPECIES in streetTreeAssumptions: ${leftover}")
endif()
string(APPEND header "struct Added { const char* species; double weight, height, spread, girth; };\n"
    "inline constexpr Added addedSpecies[] = {\n")
foreach(row IN LISTS addedRows)
    string(REGEX MATCH "${addedPattern}" parsed "${row}")
    string(APPEND header "{\"${CMAKE_MATCH_1}\", ${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}, ${CMAKE_MATCH_4}, ${CMAKE_MATCH_5}},\n")
endforeach()
string(APPEND header "};\n")

# An added row's street with no route of its own (addedRow): the neighbourhood's cell and the GSI kind,
# spelt as roadClass.ts's kindFromGsi spells rdCtg 0, 1 and the rest.
tree_capture(gridLon treePlan "export const ADDED_STREET_GRID = [{] lon: ([0-9.]+), lat: [0-9.]+ [}] as const;")
tree_capture(gridLat treePlan "export const ADDED_STREET_GRID = [{] lon: [0-9.]+, lat: ([0-9.]+) [}] as const;")
# Why check the Web's key word for word: the Mac writes the same text and hashes it, so a key the Web
# spells another way would silently plant other species than the Web's.
foreach(spelling "`\${line.kind}:\${Math.round(lon / ADDED_STREET_GRID.lon)},\${Math.round(lat / ADDED_STREET_GRID.lat)}`"
        "textSeed(`\${street}:species`)")
    string(FIND "${treePlan}" "${spelling}" at)
    if(at LESS 0)
        message(FATAL_ERROR "streetTreePlan's addedRow no longer keys a street as ${spelling}")
    endif()
endforeach()
tree_capture(gsiKinds roadKinds "export function kindFromGsi[^{]*[{]([^}]*)[}]")
if(NOT gsiKinds MATCHES "if [(]rdCtg === 0[)] return \"([a-z]+)\";[ \t\r\n]+if [(]rdCtg === 1[)] return \"([a-z]+)\";[ \t\r\n]+return \"([a-z]+)\";[ \t\r\n]*$")
    message(FATAL_ERROR "Cannot read the kinds of rdCtg 0, 1 and the rest from roadClass's kindFromGsi")
endif()
string(APPEND header "// An added row's neighbourhood (degrees) and the kinds' names, by GSI rdCtg 0, 1 and the rest.\n"
    "inline constexpr double streetGridLon = ${gridLon}, streetGridLat = ${gridLat};\n"
    "inline constexpr const char* roadKinds[] = {\"${CMAKE_MATCH_1}\", \"${CMAKE_MATCH_2}\", \"${CMAKE_MATCH_3}\"};\n")
# The Mac hashes the same key text as the Web's textSeed (Seasons.cpp): FNV-1a over the UTF-16 code
# units, folded once. Why check its body word for word: a changed hash would plant other species than
# the Web's without a value here to differ, and Tests.cpp's fixed seeds were worked out from this body.
foreach(spelling "let h = 0x811c9dc5;"
        "h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);"
        "return ((h ^ (h >>> 15)) >>> 0) / 4294967296;")
    string(FIND "${treePlan}" "${spelling}" at)
    if(at LESS 0)
        message(FATAL_ERROR "streetTreePlan's textSeed no longer reads ${spelling}; Seasons.cpp's textSeed copies it")
    endif()
endforeach()
# An added tree's size against its species' median; why check the use too: the name could stay while
# the formula drops it.
tree_capture(sizeLeast treePlan "export const ADDED_SIZE = [{] least: ([0-9.]+), range: [0-9.]+ [}] as const;")
tree_capture(sizeRange treePlan "export const ADDED_SIZE = [{] least: [0-9.]+, range: ([0-9.]+) [}] as const;")
string(FIND "${treePlan}" "const size = ADDED_SIZE.least + ADDED_SIZE.range * seed;" at)
if(at LESS 0)
    message(FATAL_ERROR "streetTreePlan no longer sizes an added tree as ADDED_SIZE.least + ADDED_SIZE.range * seed")
endif()
string(APPEND header "// An added tree's size against its species' median: least + range × a number in [0, 1).\n"
    "inline constexpr double addedSizeLeast = ${sizeLeast}, addedSizeRange = ${sizeRange};\n")

# TREE_SPEC: the size each crown's model is made to, in TREE_FORMS order; STRETCH: how far a model is
# stretched across against its height (treeScale), and the spread of a tree the survey gives none.
tree_capture(specBlock treeSpec "export const TREE_SPEC: Record<TreeForm, FormSpec> = [{]([^;]*)[}];")
string(REGEX REPLACE "//[^\n]*" "" specBlock "${specBlock}")
set(specPattern "([a-z]+): [{] height: ([0-9.]+), spread: ([0-9.]+), crownBase: ([0-9.]+), trunk: ([0-9.]+),? [}]")
string(REGEX MATCHALL "${specPattern}" specRows "${specBlock}")
string(REGEX REPLACE "${specPattern}" "" rest "${specBlock}")
string(REGEX REPLACE "[ \t\r\n,]+" "" leftover "${rest}")
if(NOT leftover STREQUAL "")
    message(FATAL_ERROR "Cannot read these rows of TREE_SPEC in streetTreeSpec: ${leftover}")
endif()
foreach(row IN LISTS specRows)
    string(REGEX MATCH "${specPattern}" parsed "${row}")
    set(spec_${CMAKE_MATCH_1} "{${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}, ${CMAKE_MATCH_4}, ${CMAKE_MATCH_5}}")
endforeach()
set(specList "")
foreach(form IN LISTS forms)
    if(NOT DEFINED spec_${form})
        message(FATAL_ERROR "TREE_SPEC in streetTreeSpec has no size for the form ${form}")
    endif()
    list(APPEND specList "${spec_${form}}")
endforeach()
list(LENGTH specRows specCount)
list(LENGTH forms formCount)
if(NOT specCount EQUAL formCount)
    message(FATAL_ERROR "TREE_SPEC has ${specCount} rows for ${formCount} forms")
endif()
list(JOIN specList ", " specList)
tree_capture(stretch treeAssumptions
    "export const STRETCH: [^=]*= [{][ \t\r\n]+value: [{] (least: [0-9.]+, most: [0-9.]+, spreadPerHeight: [0-9.]+) [}]")
string(REGEX MATCH "least: ([0-9.]+), most: ([0-9.]+), spreadPerHeight: ([0-9.]+)" parsed "${stretch}")
string(APPEND header "// m: ground to the crown's top, the crown's diameter, ground to the lowest leaves, the trunk's radius.\n"
    "struct FormSpec { double height, spread, crownBase, trunk; };\n"
    "// In Form order.\ninline constexpr FormSpec formSpecs[] = {${specList}};\n"
    "inline constexpr double stretchLeast = ${CMAKE_MATCH_1}, stretchMost = ${CMAKE_MATCH_2}, spreadPerHeight = ${CMAKE_MATCH_3};\n")

# A leaf card's light (LEAF_LIGHT in streetTrees.ts): least + shade × range, the colour × gain (linear).
tree_capture(leafLight treeDrawing "export const LEAF_LIGHT = [{] (least: [0-9.]+, range: [0-9.]+, gain: [0-9.]+) [}] as const;")
string(REGEX MATCH "least: ([0-9.]+), range: ([0-9.]+), gain: ([0-9.]+)" parsed "${leafLight}")
string(APPEND header "inline constexpr double leafLeast = ${CMAKE_MATCH_1}, leafRange = ${CMAKE_MATCH_2}, leafGain = ${CMAKE_MATCH_3};\n")

# The survey's credit as the Web's credits page gives it: credits.streetTrees.source in ja.ts (the
# 東京都's form, "…を加工して作成。" and "この著作物を改変…して利用しています。"), with the URL and licence
# credits.ts puts in it, a sentence a row of the Mac's credits.
atlas_text(treeSource credits.streetTrees.source)
tree_capture(treeUrl credits "const STREET_TREES_URL = \"([^\"]+)\";")
tree_capture(treeLicence credits
    "required[(]\"credits[.]streetTrees[.]source\", [(][)] => [(][{][^}]*license: link[(][A-Z_]+, \"([^\"]+)\"[)]")
string(REPLACE "{url}" "${treeUrl}" treeSource "${treeSource}")
string(REPLACE "{license}" "${treeLicence}" treeSource "${treeSource}")
# Why FIND, not a regex: cmake's regex reads bytes, and "[^。]" would refuse the kana that share its lead byte.
string(FIND "${treeSource}" "。" stop)
math(EXPR stop "${stop} + 3")
string(SUBSTRING "${treeSource}" 0 ${stop} treeCredit)
string(SUBSTRING "${treeSource}" ${stop} -1 treeUse)
string(FIND "${treeCredit}" "${treeUrl}" hasUrl)
string(FIND "${treeUse}" "利用しています。" usedAt)
if(NOT treeCredit MATCHES "^出典：" OR hasUrl LESS 0 OR usedAt LESS 0 OR treeSource MATCHES "[{}]")
    message(FATAL_ERROR "credits.streetTrees.source is not the 出典 and 改変 sentences read here: ${treeSource}")
endif()
string(APPEND header "inline constexpr char surveyCredit[] = \"${treeCredit}\";\n"
    "inline constexpr char surveyChanges[] = \"${treeUse}\";\n")

# The drawing's marks and shares (streetTrees.ts, streetTreeSpec.ts, BARK in streetTreeAssumptions.ts).
tree_capture(twigsUnder treeDrawing "const TWIGS_UNDER = ([0-9.]+);")
tree_capture(ownShadeStride treeDrawing "const OWN_SHADE_STRIDE = ([0-9.]+);")
string(REGEX MATCH "export const TREE_MARKS = [{] twig: (-?[0-9.]+), pit: (-?[0-9.]+), leafFrom: (-?[0-9.]+) [}]"
    marks "${treeSpec}")
if(NOT marks)
    message(FATAL_ERROR "Cannot read TREE_MARKS from streetTreeSpec")
endif()
string(APPEND header "inline constexpr double twigMark = ${CMAKE_MATCH_1}, pitMark = ${CMAKE_MATCH_2}, leafFrom = ${CMAKE_MATCH_3};\n")
tree_capture(barkSpread treeAssumptions "export const BARK: [^=]*= [{][ \t\r\n]+value: [{][^}]*spread: ([0-9.]+) [}]")
string(APPEND header "// The fine twigs are drawn while a tree has less than this share of its leaves.\n"
    "inline constexpr double twigsUnder = ${twigsUnder};\n"
    "// How much one tree's leaves and bark differ from the next, by its own number.\n"
    "inline constexpr double barkSpread = ${barkSpread}, ownShadeStride = ${ownShadeStride};\n}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/TreeRules.hpp" CONTENT "${header}" @ONLY)
