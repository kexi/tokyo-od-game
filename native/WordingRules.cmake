# The Web's Japanese wording the Mac shows as it is (src/i18n/ja.ts): 1 日の終わり (#day-end), the 行政処分
# it tells and the warnings while the licence is suspended. After AtlasRules.cmake, whose atlas_text
# reads one sentence of ja.ts (a value folded onto the next line too, the leading emoji dropped).
# 違反の記録 (#violations, violationReview.ts), 運転のアドバイス (#day-advice) and 交通切符 (#ticket-dialog) too.
# ナビの安全運転支援's 速度取締機 notice and its distance units (navNotices.ts, formatDistance) as well, and ミラーの飾り's row, note and first-time hint, which quote
# the law (#opt-charm, mirrorCharm.ts CHARM_TIP), and 設定 › コントローラー's ジャイロ操作
# (padSettings.ts), and the screenshot's toasts and its row of the key list. Each key becomes
# tokyo::words::<key with _ for .>; Licence.cpp and Violations.cpp fill their {name}s.
set(wordingHeader "#pragma once\n\nnamespace tokyo::words {\n")
set(wordingKeys
    dayEnd.title dayEnd.mailTitle dayEnd.record dayEnd.sanction dayEnd.next
    dayEnd.mailSanction dayEnd.noMail dayEnd.distance dayEnd.km dayEnd.violations dayEnd.violationCount
    dayEnd.fines dayEnd.points dayEnd.pointsValue dayEnd.suspension dayEnd.revocation dayEnd.courseTaken
    dialog.takeCourse toast.suspendedToday toast.suspendedWarn hud.days hud.dayOne unit.yen
    dayEnd.advice dayEnd.clean hud.reviewOpen review.title review.empty review.noShot review.articleLine
    review.when review.where review.speed review.what review.procedure review.kmh review.kmhSign
    review.kmhStatutory violation.points fine.criminal fine.amount dialog.reviewSummary dialog.reviewSummaryEarlier
    review.replay ticket.title ticket.accept ticket.noteBlue ticket.noteRed dayEnd.mailNotice dayEnd.byPlate hud.points hud.pointOne
    dayEnd.byOrbis dayEnd.byOrbisPortable notice.orbis notice.orbisSay unit.m unit.km
    settings.charm settings.charmNone settings.charmPlush settings.charmOmamori settings.charmBoth settings.charmNote
    toast.charmTip settings.pad pad.found pad.gyro pad.gyroRange pad.gyroInvert pad.gyroCentre pad.gyroNote
    pad.gyroAngle pad.gyroWaiting
    toast.screenshot toast.screenshotFailed help.screenshot)
foreach(key IN LISTS wordingKeys)
    atlas_text(text "${key}")
    string(REPLACE "." "_" name "${key}")
    string(APPEND wordingHeader "inline constexpr char ${name}[] = R\"w(${text})w\";\n")
endforeach()
# pad.none without what it says of browsers, which hide a controller until a button is pressed.
atlas_text(text pad.none)
string(REGEX REPLACE "（ブラウザ.*）" "" padNone "${text}")
if(padNone STREQUAL text)
    message(FATAL_ERROR "pad.none in i18n/ja no longer has the browser's （…） to leave out: ${text}")
endif()
string(APPEND wordingHeader "inline constexpr char pad_none[] = R\"w(${padNone})w\";\n")
string(APPEND wordingHeader "} // namespace tokyo::words\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/Wording.hpp" CONTENT "${wordingHeader}" @ONLY)
