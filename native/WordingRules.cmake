# The Web's Japanese wording the Mac shows as it is (src/i18n/ja.ts): 1 日の終わり (#day-end), the 行政処分
# it tells and the warnings while the licence is suspended. After AtlasRules.cmake, whose atlas_text
# reads one sentence of ja.ts (a value folded onto the next line too, the leading emoji dropped).
# Each key becomes tokyo::words::<key with _ for .>; Licence.cpp fills its {name}s.
set(wordingHeader "#pragma once\n\nnamespace tokyo::words {\n")
set(wordingKeys
    dayEnd.title dayEnd.mailTitle dayEnd.record dayEnd.sanction dayEnd.next
    dayEnd.mailSanction dayEnd.noMail dayEnd.distance dayEnd.km dayEnd.violations dayEnd.violationCount
    dayEnd.fines dayEnd.points dayEnd.pointsValue dayEnd.suspension dayEnd.revocation dayEnd.courseTaken
    dialog.takeCourse toast.suspendedToday toast.suspendedWarn hud.days hud.dayOne unit.yen)
foreach(key IN LISTS wordingKeys)
    atlas_text(text "${key}")
    string(REPLACE "." "_" name "${key}")
    string(APPEND wordingHeader "inline constexpr char ${name}[] = R\"w(${text})w\";\n")
endforeach()
string(APPEND wordingHeader "} // namespace tokyo::words\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/Wording.hpp" CONTENT "${wordingHeader}" @ONLY)
