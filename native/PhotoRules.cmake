# The screenshot (撮影, 0 / F12): the file's name (src/game/screenshot.ts screenshotFileName) and the shutter's
# flash (style.css .shutter-flash). Its toasts are in WordingRules.cmake. Read at configure time like the other
# rules: lint-mac only configures, and clang-tidy needs the header to exist.
read_rules(screenshotTs game/screenshot)
set(photoCssPath "${ROOT}/src/style.css")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${photoCssPath}")
file(READ "${photoCssPath}" photoCss)

set(photoHeader "#pragma once\n\nnamespace tokyo::photo {\n")
# The whole template: a day or a time written in another order is not the name photoFileName makes.
string(REGEX MATCH "return `([a-z-]+)[$][{]day[}]-[$][{]time[}]([.][a-z]+)`;" found "${screenshotTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the file name from screenshot.ts")
endif()
string(APPEND photoHeader "// screenshot.ts screenshotFileName: <prefix>YYYYMMDD-HHMMSS<suffix>.\n")
string(APPEND photoHeader "inline constexpr char filePrefix[] = \"${CMAKE_MATCH_1}\", fileSuffix[] = \"${CMAKE_MATCH_2}\";\n")

string(APPEND photoHeader "// style.css .shutter-flash: its colour, how long it fades (ease-out) and the opacity it starts at.\n")
string(REGEX MATCH "\n[.]shutter-flash [{][^}]*\n  background: #([0-9a-f])([0-9a-f])([0-9a-f]);\n  animation: shutter-flash ([0-9.]+)s ease-out forwards;" found "${photoCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .shutter-flash from style.css")
endif()
set(r "${CMAKE_MATCH_1}")
set(g "${CMAKE_MATCH_2}")
set(b "${CMAKE_MATCH_3}")
string(APPEND photoHeader "inline constexpr unsigned flashColour = 0x${r}${r}${g}${g}${b}${b};\n")
string(APPEND photoHeader "inline constexpr float flashSeconds = float(${CMAKE_MATCH_4});\n")
string(REGEX MATCH "\n@keyframes shutter-flash [{]\n  from [{]\n    opacity: ([0-9.]+);\n  [}]\n  to [{]\n    opacity: 0;\n  [}]\n[}]" found "${photoCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read @keyframes shutter-flash from style.css")
endif()
string(APPEND photoHeader "inline constexpr float flashFrom = float(${CMAKE_MATCH_1});\n")
string(APPEND photoHeader "} // namespace tokyo::photo\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/PhotoRules.hpp" CONTENT "${photoHeader}" @ONLY)
