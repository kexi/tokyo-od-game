# The aerial photo on the city's ground (src/world/terrain.ts loadImagery): the two styles' addresses, the
# photo's zoom by ring round the player, when a chunk's photo is fetched again, the grey under a tile that
# could not be had, the anisotropy, each 描画距離's most detailed zoom (device.ts VIEW) and the toast the
# switch shows. Comes after FarLightRules.cmake (${deviceTs}, the seamless photo's address and TERRAIN_ZOOM,
# kept in one place there) and AtlasRules.cmake (atlas_text).
read_rules(groundTerrain world/terrain)
read_rules(groundConfig config)
function(ground_capture out source pattern)
    string(REGEX MATCH "${pattern}" found "${${source}}")
    if(NOT found OR "${CMAKE_MATCH_1}" STREQUAL "")
        message(FATAL_ERROR "Cannot read ${out} from ${source} (${pattern})")
    endif()
    set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
    set(${out}_2 "${CMAKE_MATCH_2}" PARENT_SCOPE)
    set(${out}_3 "${CMAKE_MATCH_3}" PARENT_SCOPE)
endfunction()

# PLATEAU's orthophoto, as config.ts's PLATEAU_ORTHO writes it; [$][{] keeps cmake off the template's ${z}.
ground_capture(orthoPrefix groundConfig
    "export const PLATEAU_ORTHO = [(]z: number, x: number, y: number[)] =>[ \r\n]+`(https://[^`$]+)[$][{]z[}]/[$][{]x[}]/[$][{]y[}]([.][a-z]+)`;")
set(orthoSuffix "${orthoPrefix_2}")
ground_capture(ringZoom groundTerrain
    "export const IMAGERY_RING_ZOOM = [[]([0-9]+), ([0-9]+), ([0-9]+)[]] as const;")
ground_capture(keepSharper groundTerrain "export const IMAGERY_KEEP_SHARPER = ([0-9]+);")
ground_capture(backing groundTerrain "export const IMAGERY_BACKING = \"#([0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F])\";")
ground_capture(anisotropy groundTerrain "export const IMAGERY_ANISOTROPY = ([0-9]+);")
foreach(channel 0 1 2)
    math(EXPR at "${channel} * 2")
    string(SUBSTRING "${backing}" ${at} 2 hex)
    math(EXPR value "0x${hex}")
    list(APPEND backingRgb "${value}")
endforeach()
list(JOIN backingRgb ", " backingRgb)

# Each 描画距離's most detailed photo, in device.ts VIEW's order (低・中・高). Why all three though the Mac
# draws at 中 alone (FarLightRules.cmake): the zoom follows a setting, never a number the Mac picks.
string(FIND "${deviceTs}" "\nexport const VIEW: " viewAt)
if(viewAt LESS 0)
    message(FATAL_ERROR "Cannot find VIEW in device.ts")
endif()
string(SUBSTRING "${deviceTs}" ${viewAt} -1 groundView)
set(maxZooms "")
foreach(distance near medium far)
    ground_capture(view_${distance} groundView "\n  ${distance}: [{]([^{}]+)[}]")
    ground_capture(zoom_${distance} view_${distance} "maxImageryZoom: ([0-9]+),")
    list(APPEND maxZooms "${zoom_${distance}}")
endforeach()
list(JOIN maxZooms ", " maxZooms)

# The toast: toast.ground with each style's name for {name}.
atlas_text(groundToast toast.ground)
atlas_text(groundPhotoName toast.groundPhoto)
atlas_text(groundOrthoName toast.groundPlateau)
if(NOT groundToast MATCHES "{name}")
    message(FATAL_ERROR "toast.ground has no {name} to put the style's name in: ${groundToast}")
endif()
string(REPLACE "{name}" "${groundPhotoName}" groundPhotoToast "${groundToast}")
string(REPLACE "{name}" "${groundOrthoName}" groundOrthoToast "${groundToast}")

# The sources: PLATEAU's service the orthophoto comes from (credits.link.plateauService, as credits.plateau.fetch
# names it), and the line the play screen keeps in view (index.html #attribution up to its 出典・ライセンス
# button: the credit GSI asks for while its tiles are shown, and OpenStreetMap's), its tags and comments
# taken out.
atlas_text(groundService credits.link.plateauService)
set(groundIndexHtml "${ROOT}/index.html")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${groundIndexHtml}")
file(READ "${groundIndexHtml}" groundIndex)
set(creditOpen "<div id=\"attribution\">")
string(FIND "${groundIndex}" "${creditOpen}" creditAt)
if(creditAt LESS 0)
    message(FATAL_ERROR "Cannot find #attribution in index.html")
endif()
string(LENGTH "${creditOpen}" creditOpenLength)
math(EXPR creditAt "${creditAt} + ${creditOpenLength}")
string(SUBSTRING "${groundIndex}" ${creditAt} -1 groundCredit)
string(FIND "${groundCredit}" "<button" creditEnd)
if(creditEnd LESS 0)
    message(FATAL_ERROR "Cannot find the 出典・ライセンス button in index.html #attribution")
endif()
string(SUBSTRING "${groundCredit}" 0 ${creditEnd} groundCredit)
string(REGEX REPLACE "<!--[^>]*-->" "" groundCredit "${groundCredit}")
string(REGEX REPLACE "<[^>]*>" "" groundCredit "${groundCredit}")
string(REGEX REPLACE "[ \t\r\n]+" " " groundCredit "${groundCredit}")
string(REGEX REPLACE " *｜ *$" "" groundCredit "${groundCredit}")
string(STRIP "${groundCredit}" groundCredit)
if(NOT groundCredit MATCHES "^地理院タイル.*OpenStreetMap contributors$" OR groundCredit MATCHES "[\"\\;<>]")
    message(FATAL_ERROR "index.html #attribution does not read as the GSI and OpenStreetMap credit: ${groundCredit}")
endif()

file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/GroundRules.hpp" CONTENT "#pragma once
#include \"FarLightRules.hpp\"
namespace tokyo::rules::ground {
// A tile's address: prefix + z/x/y + suffix. GSI's seamless photo is the far ground's (config.ts GSI.photo).
inline constexpr const char *photoPrefix = far::PHOTO_URL, *photoSuffix = far::PHOTO_TYPE;
inline constexpr char orthoPrefix[] = \"${orthoPrefix}\", orthoSuffix[] = \"${orthoSuffix}\";
// One chunk is one tile of this zoom (config.ts TERRAIN_ZOOM).
inline constexpr int terrainZoom = far::TERRAIN_ZOOM;
// The photo's zoom past terrainZoom by ring: 0, 1, then 2 and beyond (terrain.ts IMAGERY_RING_ZOOM).
inline constexpr int ringZoom[3] = {${ringZoom}, ${ringZoom_2}, ${ringZoom_3}};
// How many levels sharper than its ring wants a photo may stay (IMAGERY_KEEP_SHARPER).
inline constexpr int keepSharper = ${keepSharper};
// sRGB of the ground under a tile that could not be had (IMAGERY_BACKING #${backing}).
inline constexpr unsigned char backing[3] = {${backingRgb}};
inline constexpr int anisotropy = ${anisotropy};
// The most detailed zoom at 描画距離 低・中・高 (device.ts VIEW maxImageryZoom).
inline constexpr int maxZoom[3] = {${maxZooms}};
// The switch's toast for each style (toast.ground, toast.groundPhoto / toast.groundPlateau).
inline constexpr char photoToast[] = \"${groundPhotoToast}\", orthoToast[] = \"${groundOrthoToast}\";
// The orthophoto's name (toast.groundPlateau) and PLATEAU's service it comes from, for the sources screen.
inline constexpr char orthoName[] = \"${groundOrthoName}\", service[] = \"${groundService}\";
// The sources the driving HUD keeps in view (index.html #attribution).
inline constexpr char hudCredit[] = \"${groundCredit}\";
}
" @ONLY)
