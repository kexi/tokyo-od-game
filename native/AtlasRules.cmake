# The flat 2D maps (スタート地点を地図で選ぶ・広域地図) keep the Web's map rules, marks and wording.
# Read them from the TypeScript the Web game runs, so the app carries no copy of a value or a sentence.
read_rules(tileMap game/tileMap)
read_rules(startMap game/startMap)
read_rules(wideMap game/wideMap)
read_rules(placeSearch game/warp)
read_rules(startPoint game/startPoint)
read_rules(playArea geo/playArea)
read_rules(mapConfig config)
read_rules(mapNames game/roadNames)
read_rules(mapScript main)
read_rules(words i18n/ja)
read_rules(ellipsoid geo/ellipsoid)

set(header "#pragma once\nnamespace tokyo::atlas {\n")
string(APPEND header "struct LatLonBox { double minLat, maxLat, minLon, maxLon; };\n"
    "struct Marker { float r; unsigned fill; };\n"
    "struct SpotStyle { unsigned color; float r; int minZoom; };\n"
    "struct Stroke { unsigned color; float width; };\n"
    "struct Shade { int r, g, b; float a; };\n"
    "struct StartLandmark { const char* name; const char* label; const char* ward; double lat, lon; };\n"
    "struct StartEntrance { const char* name; double lat, lon; };\n"
    "struct StartStation { const char* name; const char* ward; double lat, lon; };\n"
    "struct PlayRegion { const char* id; LatLonBox box; };\n"
    "struct Label { const char* id; const char* text; };\n"
    "struct Badge { float r; unsigned ring; float width; };\n"
    "struct CarMark { float r; unsigned fill; float fillAlpha; unsigned color; float width; };\n")

# Latitudes and longitudes are compared to 1e-5° (startPoint.ts isSamePoint): a float would lose that.
macro(real name source pattern)
    string(REGEX MATCH "${pattern}" found "${${source}}")
    if(NOT found OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${name} from ${source}")
    endif()
    string(APPEND header "inline constexpr double ${name} = ${CMAKE_MATCH_1};\n")
endmacro()
# CSS colours as Canvas takes them (0xRRGGBB); the Web writes white as #fff.
function(atlas_colour out text)
    string(REGEX MATCH "^#([0-9a-fA-F]+)$" found "${text}")
    string(LENGTH "${CMAKE_MATCH_1}" size)
    set(hex "${CMAKE_MATCH_1}")
    if(found AND size EQUAL 3)
        string(REGEX REPLACE "(.)(.)(.)" "\\1\\1\\2\\2\\3\\3" hex "${hex}")
    elseif(NOT found OR NOT size EQUAL 6)
        message(FATAL_ERROR "Cannot read the colour ${text}")
    endif()
    set(${out} "0x${hex}" PARENT_SCOPE)
endfunction()
# Every row of a table in the one form `row` reads, else a stop. Why not only count a looser match:
# a row folded over lines, a negative number or a key with a digit would drop out of the match unseen,
# and one matched in part (ferryTerminal read as erminal) would count as read. Cutting the rows out
# must leave only commas and white space, which catches both.
function(atlas_rows out block row what)
    string(REGEX MATCHALL "${row}" rows "${block}")
    string(REGEX REPLACE "${row}" "" rest "${block}")
    if(NOT rows OR NOT rest MATCHES "^[ \r\n,]*$")
        message(FATAL_ERROR "Cannot read every row of ${what}; not read: ${rest}")
    endif()
    set(${out} "${rows}" PARENT_SCOPE)
endfunction()
# A box as playArea.ts writes one (`const NAME: Box = { minLat: …, maxLat: …, minLon: …, maxLon: … };`),
# as the C++ initialiser {minLat, maxLat, minLon, maxLon}.
set(atlasNumber "([0-9]+[.]?[0-9]*)")
function(atlas_box out name source)
    string(REGEX MATCH
        "const ${name}(: Box)? = [{] minLat: ${atlasNumber}, maxLat: ${atlasNumber}, minLon: ${atlasNumber}, maxLon: ${atlasNumber} [}];"
        found "${${source}}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the box ${name} from ${source}")
    endif()
    set(${out} "{${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}, ${CMAKE_MATCH_4}, ${CMAKE_MATCH_5}}" PARENT_SCOPE)
endfunction()

foreach(key TILE MIN_ZOOM MAX_ZOOM SNAP_PX TAP_SLOP_PX TAP_MAX_MS TILE_CACHE KEY_PAN_PX PARENT_LEVELS SEARCH_LIMIT
        FOUND_ZOOM)
    extract(${key} tileMap "const ${key} = ([0-9]+);")
endforeach()
foreach(key WHEEL_MAX_STEP WHEEL_PER_PIXEL WHEEL_PER_LINE)
    real(${key} tileMap "const ${key} = ([0-9]+[.][0-9]+);")
endforeach()
decimal(OUTLINE_WIDTH tileMap "const OUTLINE_WIDTH = ([0-9]+[.][0-9]+);")
# Where the game can be played (playArea.ts PLAY_REGIONS): each region's box, found by the name its
# row gives. Why not name the regions here: a third region would then be left off the Mac unseen.
string(REGEX MATCH "export const PLAY_REGIONS[^=]*= [[]([^;]+)[]];" found "${playArea}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PLAY_REGIONS from playArea")
endif()
atlas_rows(regions "${CMAKE_MATCH_1}" "[{] id: \"[a-z0-9-]+\",[^{};]* box: [A-Z0-9_]+ [}]" "PLAY_REGIONS in playArea")
string(APPEND header "inline constexpr PlayRegion PLAY_REGIONS[] = {\n")
foreach(row IN LISTS regions)
    string(REGEX MATCH "^[{] id: \"([a-z0-9-]+)\",.* box: ([A-Z0-9_]+) [}]$" found "${row}")
    set(id "${CMAKE_MATCH_1}")
    atlas_box(box "${CMAKE_MATCH_2}" playArea)
    string(APPEND header "    {\"${id}\", ${box}},\n")
endforeach()
string(APPEND header "};\n")
# The map's pan limit is boxAround(lat, lon) over those boxes: only the two margins are read, and
# Atlas.hpp grows the boxes by them. Why not the box itself: cmake's math has no decimals.
string(REGEX MATCH "const PAN_BOX = boxAround[(]${atlasNumber}, ${atlasNumber}[)];" found "${tileMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PAN_BOX from tileMap as boxAround(latMargin, lonMargin)")
endif()
string(APPEND header "inline constexpr double PAN_LAT_MARGIN = ${CMAKE_MATCH_1};\n"
    "inline constexpr double PAN_LON_MARGIN = ${CMAKE_MATCH_2};\n")
foreach(key BACKGROUND OUTLINE_COLOR PIN_COLOR)
    string(REGEX MATCH "const ${key} = \"(#[0-9a-fA-F]+)\";" found "${tileMap}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from tileMap")
    endif()
    atlas_colour(colour "${CMAKE_MATCH_1}")
    string(APPEND header "inline constexpr unsigned ${key} = ${colour};\n")
endforeach()
string(REGEX MATCH "export const MARK_RING = [{] color: \"(#[0-9a-fA-F]+)\", width: ([0-9]+) [}] as const;" found
    "${tileMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read MARK_RING from tileMap")
endif()
set(ringWidth "${CMAKE_MATCH_2}")
atlas_colour(colour "${CMAKE_MATCH_1}")
string(APPEND header "inline constexpr Stroke MARK_RING{${colour}, ${ringWidth}};\n")
string(REGEX MATCH "const OUTSIDE_SHADE = \"rgba[(]([0-9]+), ([0-9]+), ([0-9]+), ([0-9]*[.][0-9]+)[)]\";" found
    "${tileMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read OUTSIDE_SHADE from tileMap")
endif()
string(APPEND header "inline constexpr Shade OUTSIDE_SHADE{${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}, ${CMAKE_MATCH_4}f};\n")

extract(START_ZOOM startMap "const START_ZOOM = ([0-9]+);")
string(REGEX MATCH "const MARKER_STYLE[^=]*= [{]([^;]+)[}];" found "${startMap}")
set(markers "${CMAKE_MATCH_1}")
set(markerKinds default landmark entrance station)
# A kind the Web adds would have no dot on the Mac: stop until it is drawn here too.
atlas_rows(rows "${markers}" "[a-z]+: [{] r: [0-9]+, fill: \"#[0-9a-fA-F]+\" [}]" "MARKER_STYLE in startMap")
list(LENGTH rows count)
list(LENGTH markerKinds known)
if(NOT count EQUAL known)
    message(FATAL_ERROR "MARKER_STYLE in startMap has ${count} kinds, the Mac draws ${known}: ${markerKinds}")
endif()
foreach(kind IN LISTS markerKinds)
    string(REGEX MATCH "${kind}: [{] r: ([0-9]+), fill: \"(#[0-9a-fA-F]+)\" [}]" found "${markers}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${kind} marker from startMap")
    endif()
    set(radius "${CMAKE_MATCH_1}")
    atlas_colour(colour "${CMAKE_MATCH_2}")
    string(TOUPPER "${kind}" upper)
    string(APPEND header "inline constexpr Marker MARKER_${upper}{${radius}, ${colour}};\n")
endforeach()

extract(OPEN_ZOOM wideMap "const OPEN_ZOOM = ([0-9]+);")
string(REGEX MATCH "export const WIDE_SPOT_STYLE = [{]([^;]+)[}] as const;" found "${wideMap}")
set(wideSpots "${CMAKE_MATCH_1}")
set(spotKinds landmark station entrance other)
atlas_rows(rows "${wideSpots}" "[a-z]+: [{] color: \"#[0-9a-fA-F]+\", r: [0-9]+, minZoom: [0-9]+ [}]"
    "WIDE_SPOT_STYLE in wideMap")
list(LENGTH rows count)
list(LENGTH spotKinds known)
if(NOT count EQUAL known)
    message(FATAL_ERROR "WIDE_SPOT_STYLE in wideMap has ${count} kinds, the Mac draws ${known}: ${spotKinds}")
endif()
foreach(kind IN LISTS spotKinds)
    string(REGEX MATCH "${kind}: [{] color: \"(#[0-9a-fA-F]+)\", r: ([0-9]+), minZoom: ([0-9]+) [}]" found
        "${wideSpots}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${kind} spot style from wideMap")
    endif()
    set(radius "${CMAKE_MATCH_2}")
    set(from "${CMAKE_MATCH_3}")
    atlas_colour(colour "${CMAKE_MATCH_1}")
    string(TOUPPER "${kind}" upper)
    string(APPEND header "inline constexpr SpotStyle WIDE_${upper}{${colour}, ${radius}, ${from}};\n")
endforeach()
foreach(key ROUTE_CASING ROUTE_LINE)
    string(REGEX MATCH "const ${key} = [{] color: \"(#[0-9a-fA-F]+)\", width: ([0-9]+) [}] as const;" found
        "${wideMap}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from wideMap")
    endif()
    set(width "${CMAKE_MATCH_2}")
    atlas_colour(colour "${CMAKE_MATCH_1}")
    string(APPEND header "inline constexpr Stroke ${key}{${colour}, ${width}};\n")
endforeach()
string(REGEX MATCH "const TARGET_BADGE = \"(#[0-9a-fA-F]+)\";" found "${wideMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read TARGET_BADGE from wideMap")
endif()
atlas_colour(colour "${CMAKE_MATCH_1}")
string(APPEND header "inline constexpr unsigned TARGET_BADGE = ${colour};\n")
string(REGEX MATCH "const HOME_BADGE = \"(#[0-9a-fA-F]+)\";" found "${wideMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read HOME_BADGE from wideMap")
endif()
atlas_colour(colour "${CMAKE_MATCH_1}")
string(APPEND header "inline constexpr unsigned HOME_BADGE = ${colour};\n")
string(REGEX MATCH "const BADGE = [{] r: ([0-9]+), ring: \"(#[0-9a-fA-F]+)\", width: ([0-9.]+) [}] as const;" found
    "${wideMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read BADGE from wideMap")
endif()
set(radius "${CMAKE_MATCH_1}")
set(width "${CMAKE_MATCH_3}")
atlas_colour(colour "${CMAKE_MATCH_2}")
string(APPEND header "inline constexpr Badge BADGE{${radius}, ${colour}, ${width}};\n")
string(REGEX MATCH "const SPOT_RING = [{] color: \"(#[0-9a-fA-F]+)\", width: ([0-9.]+) [}] as const;" found
    "${wideMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SPOT_RING from wideMap")
endif()
set(width "${CMAKE_MATCH_2}")
atlas_colour(colour "${CMAKE_MATCH_1}")
string(APPEND header "inline constexpr Stroke SPOT_RING{${colour}, ${width}f};\n")
string(REGEX MATCH
    "const CAR_MARK = [{] r: ([0-9]+), fill: \"(#[0-9a-fA-F]+)\", fillAlpha: ([0-9.]+), color: \"(#[0-9a-fA-F]+)\", width: ([0-9.]+) [}] as const;"
    found "${wideMap}")
if(NOT found)
    message(FATAL_ERROR "Cannot read CAR_MARK from wideMap")
endif()
set(radius "${CMAKE_MATCH_1}")
set(alpha "${CMAKE_MATCH_3}")
set(width "${CMAKE_MATCH_5}")
atlas_colour(fill "${CMAKE_MATCH_2}")
atlas_colour(colour "${CMAKE_MATCH_4}")
string(APPEND header "inline constexpr CarMark CAR_MARK{${radius}, ${fill}, ${alpha}f, ${colour}, ${width}};\n")
real(MEAN_EARTH_M ellipsoid "export const MEAN_EARTH_M = ([0-9]+[.]?[0-9]*);")
extract(NOT_PREFIX placeSearch "const NOT_PREFIX = ([0-9]+);")

# Only the tile address: the request itself (User-Agent, timeouts) is the app's own.
string(REGEX MATCH
    "std: [(]z: number, x: number, y: number[)] => .(https://[a-zA-Z0-9_./-]+/)[$][{]z[}]/[$][{]x[}]/[$][{]y[}]([.][a-z]+)."
    found "${mapConfig}")
if(NOT found)
    message(FATAL_ERROR "Cannot read GSI.std from config")
endif()
string(APPEND header "inline constexpr char GSI_STD_PREFIX[] = \"${CMAKE_MATCH_1}\";\n"
    "inline constexpr char GSI_STD_SUFFIX[] = \"${CMAKE_MATCH_2}\";\n")

# ja.ts's sentences, as the Web shows them in Japanese. A key is matched with both quotes, so
# start.picked never takes start.pickedNear's sentence; a long one continues on the next line. The
# comma after the closing quote is matched too: "a" + "b" would otherwise be read as "a".
function(atlas_text out key)
    string(REPLACE "." "[.]" pattern "${key}")
    string(REGEX MATCH "\"${pattern}\":[ \r\n]+\"([^\"]*)\"," found "${words}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from i18n/ja as one string")
    endif()
    set(text "${CMAKE_MATCH_1}")
    if(text MATCHES "[\\\\;]")
        message(FATAL_ERROR "${key} in i18n/ja has an escape or a semicolon the map texts cannot carry")
    endif()
    # The Web's leading emoji (🗺, 🏁) are not drawn by the HUD's Hiragino: drawn shapes stand in for
    # them. Why the 4-byte lead only: a sentence that starts with a word and a space (東京駅 丸の内) stays.
    string(HEX "${text}" hex)
    string(FIND "${text}" " " space)
    if(hex MATCHES "^f0" AND space GREATER 0 AND space LESS 8)
        math(EXPR space "${space} + 1")
        string(SUBSTRING "${text}" ${space} -1 text)
        string(HEX "${text}" hex)
    endif()
    # Any other emoji (no space after it, mid-sentence, or with the emoji form selector U+FE0F) would
    # draw as a blank box: stop rather than ship it. Matched on whole bytes, so a pair of hex digits
    # across two bytes never counts.
    if(hex MATCHES "^(..)*(f[0-4]|efb88f)")
        message(FATAL_ERROR "${key} in i18n/ja has an emoji the HUD font does not draw: ${text}")
    endif()
    set(${out} "${text}" PARENT_SCOPE)
endfunction()
string(REGEX MATCH "export const OPERATOR_KEY = \"([a-zA-Z.]+)\"" found "${mapNames}")
if(NOT found)
    message(FATAL_ERROR "Cannot read OPERATOR_KEY from roadNames")
endif()
atlas_text(operatorName "${CMAKE_MATCH_1}")
string(APPEND header "namespace text {\n")
set(keys start.default start.picked start.pickedNear toolbar.wideMap help.wideMap toast.warpInTaxi
    warp.toExpressway)
# Any key of the group, then a stop for one that is no C++ name: matching only the names that are
# would drop a key with a hyphen unseen.
foreach(group startMap wideMap warp[.]kind)
    string(REGEX MATCHALL "\"${group}[.][^\";]+\":" found "${words}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${group} texts from i18n/ja")
    endif()
    foreach(key IN LISTS found)
        string(REGEX REPLACE "^\"(.+)\":$" "\\1" key "${key}")
        if(NOT key MATCHES "^[a-zA-Z][a-zA-Z0-9_.]*$")
            message(FATAL_ERROR "The key ${key} in i18n/ja cannot be named in C++")
        endif()
        list(APPEND keys "${key}")
    endforeach()
endforeach()
foreach(key IN LISTS keys)
    atlas_text(text "${key}")
    string(REPLACE "{operator}" "${operatorName}" text "${text}")
    string(REPLACE "." "_" name "${key}")
    string(APPEND header "inline constexpr char ${name}[] = R\"t(${text})t\";\n")
endforeach()
string(APPEND header "}\n")

# destinations.json's kinds as the Web names them (main.ts DEST_KIND_KEY): a kind it has no key for
# keeps the data's own word there, so it has no row here either.
string(REGEX MATCH "const DEST_KIND_KEY[^=]*= [{]([^}]+)[}];" found "${mapScript}")
if(NOT found)
    message(FATAL_ERROR "Cannot read DEST_KIND_KEY from main")
endif()
atlas_rows(kinds "${CMAKE_MATCH_1}" "[a-z_]+: \"destKind[.][a-z_]+\"" "DEST_KIND_KEY in main")
string(APPEND header "inline constexpr Label destKinds[] = {\n")
foreach(row IN LISTS kinds)
    string(REGEX MATCH "^([a-z_]+): \"(destKind[.][a-z_]+)\"$" found "${row}")
    set(kind "${CMAKE_MATCH_1}")
    atlas_text(text "${CMAKE_MATCH_2}")
    string(APPEND header "    {\"${kind}\", R\"t(${text})t\"},\n")
endforeach()
string(APPEND header "};\n")

# The towers named in the language in force on the Web: Japanese here, resolved from their key.
string(REGEX MATCH "export const START_LANDMARKS[^=]*= [[]([^]]+)[]];" found "${startPoint}")
if(NOT found)
    message(FATAL_ERROR "Cannot read START_LANDMARKS from startPoint")
endif()
atlas_rows(towers "${CMAKE_MATCH_1}"
    "[{] name: \"[^\";]+\", key: \"[^\";]+\", ward: \"[^\";]+\", lat: [0-9.]+, lon: [0-9.]+ [}]"
    "START_LANDMARKS in startPoint")
string(APPEND header "inline constexpr StartLandmark START_LANDMARKS[] = {\n")
foreach(row IN LISTS towers)
    string(REGEX MATCH "name: \"([^\"]+)\", key: \"([^\"]+)\", ward: \"([^\"]+)\", lat: ([0-9.]+), lon: ([0-9.]+)" found
        "${row}")
    set(name "${CMAKE_MATCH_1}")
    set(ward "${CMAKE_MATCH_3}")
    set(lat "${CMAKE_MATCH_4}")
    set(lon "${CMAKE_MATCH_5}")
    atlas_text(label "${CMAKE_MATCH_2}")
    string(APPEND header "    {\"${name}\", R\"t(${label})t\", \"${ward}\", ${lat}, ${lon}},\n")
endforeach()
string(APPEND header "};\n")
string(REGEX MATCH "export const START_ENTRANCES[^=]*= [[]([^]]+)[]];" found "${startPoint}")
if(NOT found)
    message(FATAL_ERROR "Cannot read START_ENTRANCES from startPoint")
endif()
atlas_rows(entrances "${CMAKE_MATCH_1}" "[{] name: \"[^\";]+\", lat: [0-9.]+, lon: [0-9.]+ [}]"
    "START_ENTRANCES in startPoint")
string(APPEND header "inline constexpr StartEntrance START_ENTRANCES[] = {\n")
foreach(row IN LISTS entrances)
    string(REGEX MATCH "name: \"([^\"]+)\", lat: ([0-9.]+), lon: ([0-9.]+)" found "${row}")
    string(APPEND header "    {\"${CMAKE_MATCH_1}\", ${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}},\n")
endforeach()
string(APPEND header "};\n")
# The other regions' stations to start at (千葉駅), listed with pois.json's. A ward is written as
# playArea.ts's constant (CHIBA_CHUO_WARD) or as text; the constant is resolved here. The Web's
# `key` (its label's message key for the top-level entry) is skipped: the app labels it by name.
string(REGEX MATCH "export const START_STATIONS[^=]*= [[]([^]]+)[]];" found "${startPoint}")
if(NOT found)
    message(FATAL_ERROR "Cannot read START_STATIONS from startPoint")
endif()
atlas_rows(stations "${CMAKE_MATCH_1}"
    "[{] name: \"[^\";]+\",( key: \"[^\";]+\",)? ward: ([A-Z0-9_]+|\"[^\";]+\"), lat: [0-9.]+, lon: [0-9.]+ [}]"
    "START_STATIONS in startPoint")
string(APPEND header "inline constexpr StartStation START_STATIONS[] = {\n")
foreach(row IN LISTS stations)
    string(REGEX MATCH "name: \"([^\"]+)\",( key: \"[^\"]+\",)? ward: ([A-Z0-9_]+|\"[^\"]+\"), lat: ([0-9.]+), lon: ([0-9.]+)"
        found "${row}")
    set(name "${CMAKE_MATCH_1}")
    set(ward "${CMAKE_MATCH_3}")
    set(lat "${CMAKE_MATCH_4}")
    set(lon "${CMAKE_MATCH_5}")
    if(ward MATCHES "^\"(.+)\"$")
        set(ward "${CMAKE_MATCH_1}")
    else()
        string(REGEX MATCH "export const ${ward} = \"([^\";]+)\";" found "${playArea}")
        if(NOT found)
            message(FATAL_ERROR "Cannot read the ward ${ward} of START_STATIONS from playArea")
        endif()
        set(ward "${CMAKE_MATCH_1}")
    endif()
    string(APPEND header "    {\"${name}\", \"${ward}\", ${lat}, ${lon}},\n")
endforeach()
string(APPEND header "};\n}\n")
file(WRITE "${CMAKE_BINARY_DIR}/AtlasRules.in" "${header}")
configure_file("${CMAKE_BINARY_DIR}/AtlasRules.in" "${CMAKE_BINARY_DIR}/AtlasRules.hpp" COPYONLY)
