# 警察: the pursuit's stages and ends (game/pursuitEscalation.ts), what the law makes of it
# (game/pursuitLaw.ts), the roadside stop (game/trafficStop.ts), the patrol's sight (game/policePatrol.ts),
# the director's spacing (game/pursuitDirector.ts), the helicopter (game/pursuitScene.ts), the story
# panels (game/arrestStory.ts) and the 行政処分 table (game/sanctions.ts), with their sentences from
# i18n/ja.ts. After AtlasRules.cmake (atlas_text) and LawRules.cmake (law::Kind). Read at configure time
# like the other rules: lint-mac only configures, and clang-tidy needs the headers to exist.
read_rules(escalationTs game/pursuitEscalation)
read_rules(pursuitLawTs game/pursuitLaw)
read_rules(trafficStopTs game/trafficStop)
read_rules(patrolTs game/policePatrol)
read_rules(directorTs game/pursuitDirector)
read_rules(pursuitSceneTs game/pursuitScene)
read_rules(storyTs game/arrestStory)
read_rules(storyArtTs game/storyArt)
read_rules(tvRulesTs game/tvRules)
read_rules(sanctionsTs game/sanctions)

set(pursuitHeader "#pragma once\n#include \"LawRules.hpp\"\n#include \"PhysicsRules.hpp\"\n#include <string_view>\nnamespace tokyo::pursuit::rules {\n")
# `const KEY = 12;` (or 2.5, 6_000, 1e-6) of a source, as a C++ float.
function(pursuit_number source key)
    string(REGEX MATCH "const ${key} = (-?[0-9_]+([.][0-9]+)?(e-?[0-9]+)?);" found "${${source}}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${key} from ${source}")
    endif()
    string(REPLACE "_" "" value "${CMAKE_MATCH_1}")
    set(pursuitHeader "${pursuitHeader}inline constexpr float ${key} = float(${value});\n" PARENT_SCOPE)
endfunction()
# The body of `const NAME… = { … }` (or `[ … ]`) up to the first line that closes it, with the
# comments taken out. Why the closing line: one greedy regex ran on past the table into the next.
function(pursuit_block out source name open close)
    string(REGEX MATCH "const ${name}(: [^=]+)? = (new Set[(])?[${open}]" found "${${source}}")
    if(NOT found)
        message(FATAL_ERROR "Cannot find ${name} in ${source}")
    endif()
    string(FIND "${${source}}" "${found}" at)
    string(LENGTH "${found}" skip)
    math(EXPR at "${at} + ${skip}")
    string(SUBSTRING "${${source}}" ${at} -1 block)
    # The comments first: a `}` or `]` in one would end the block early.
    string(REGEX REPLACE "//[^\n]*" "" block "${block}")
    string(FIND "${block}" "${close}" end)
    if(end LESS 0)
        message(FATAL_ERROR "Cannot find the end of ${name} in ${source}")
    endif()
    string(SUBSTRING "${block}" 0 ${end} block)
    set(${out} "${block}" PARENT_SCOPE)
endfunction()
# Every `key: number` of an object as PREFIX_KEY floats; anything else left in it stops the build, so a
# key the Web adds (or writes another way) is never dropped unseen.
function(pursuit_object source name prefix)
    pursuit_block(block ${source} ${name} "{" "}")
    set(rest "${block}")
    string(REGEX MATCHALL "[a-zA-Z0-9]+: -?[0-9_]+([.][0-9]+)?" pairs "${block}")
    if(NOT pairs)
        message(FATAL_ERROR "Cannot read the keys of ${name} in ${source}")
    endif()
    foreach(pair IN LISTS pairs)
        string(REGEX MATCH "^([a-zA-Z0-9]+): (-?[0-9_]+([.][0-9]+)?)$" found "${pair}")
        string(REPLACE "_" "" value "${CMAKE_MATCH_2}")
        string(APPEND pursuitHeader "inline constexpr float ${prefix}_${CMAKE_MATCH_1} = float(${value});\n")
        string(REPLACE "${pair}" "" rest "${rest}")
    endforeach()
    if(NOT rest MATCHES "^[ \r\n,]*$")
        message(FATAL_ERROR "Cannot read all of ${name} in ${source}, left: ${rest}")
    endif()
    set(pursuitHeader "${pursuitHeader}" PARENT_SCOPE)
endfunction()
# A Set of ViolationKind as law::Kind (a kind LawRules.cmake did not read fails the compile).
function(pursuit_kinds source name)
    pursuit_block(block ${source} ${name} "[" "]")
    set(rest "${block}")
    string(REGEX MATCHALL "\"[a-zA-Z]+\"" names "${block}")
    if(NOT names)
        message(FATAL_ERROR "Cannot read the kinds of ${name} in ${source}")
    endif()
    set(kinds "")
    foreach(kind IN LISTS names)
        string(REPLACE "${kind}" "" rest "${rest}")
        string(REPLACE "\"" "" kind "${kind}")
        string(APPEND kinds "law::Kind::${kind}, ")
    endforeach()
    if(NOT rest MATCHES "^[ \r\n,]*$")
        message(FATAL_ERROR "Cannot read all of ${name} in ${source}, left: ${rest}")
    endif()
    set(pursuitHeader "${pursuitHeader}inline constexpr law::Kind ${name}[] = {${kinds}};\n" PARENT_SCOPE)
endfunction()
# A list of numbers `[a, b, c]` as a float array.
function(pursuit_numbers source name)
    pursuit_block(block ${source} ${name} "[" "]")
    if(NOT block MATCHES "^[ \r\n]*(-?[0-9.]+,[ \r\n]*)*-?[0-9.]+,?[ \r\n]*$")
        message(FATAL_ERROR "Cannot read ${name} in ${source} as a list of numbers: ${block}")
    endif()
    string(REGEX REPLACE "[ \r\n]+" "" block "${block}")
    string(REGEX REPLACE ",$" "" block "${block}")
    string(REPLACE "," ", " block "${block}")
    set(pursuitHeader "${pursuitHeader}inline constexpr float ${name}[] = {${block}};\n" PARENT_SCOPE)
endfunction()

# ---- pursuitEscalation.ts
foreach(key GRACE_S FLEE_KMH STILL_MOVING_KMH STILL_MOVING_GRACES PULL_AWAY_M STOP_GAP_M STOP_HOLD_S
        STOPPED_KMH LOST_M CRASH_RECENT_S BOXED_THROTTLE BOXED_RANGE_M)
    pursuit_number(escalationTs ${key})
endforeach()
pursuit_object(escalationTs STAGE_AT STAGE_AT)
pursuit_object(escalationTs ESCAPE_HOLD_S ESCAPE_HOLD_S)

# ---- pursuitLaw.ts
foreach(key DANGEROUS_SPEED_SPLIT_KMH DANGEROUS_OVER_LOW_KMH DANGEROUS_OVER_HIGH_KMH SERIOUS_DANGER_KMH
        RED_LINK_MS RECKLESS_SECONDS RECKLESS_OVER_KMH RECKLESS_KINDS)
    pursuit_number(pursuitLawTs ${key})
endforeach()
pursuit_object(pursuitLawTs RAM RAM)
pursuit_object(pursuitLawTs AT_OFFICER AT_OFFICER)
pursuit_kinds(pursuitLawTs DANGEROUS_KINDS)
pursuit_kinds(pursuitLawTs ARREST_KINDS)
pursuit_number(pursuitLawTs CONTACT_COOLDOWN_MS)

# ---- traffic.ts: 危険運転致傷 (dangerousInjuryViolation), its points by the injury's 付加点数 and the label
# and article it fills in (`危険運転致傷（${injury}）`, `…第2条第${item}号`), as the text around each slot.
read_rules(trafficLawTs game/traffic)
pursuit_block(dangerousRows trafficLawTs DANGEROUS_POINTS "{" "};")
string(REGEX MATCHALL "([0-9]+): [[]([0-9]+), \"([^\"]+)\"[]]" dangerousPairs "${dangerousRows}")
set(dangerousTable "")
set(rest "${dangerousRows}")
foreach(pair IN LISTS dangerousPairs)
    string(REGEX MATCH "^([0-9]+): [[]([0-9]+), \"([^\"]+)\"[]]$" found "${pair}")
    string(APPEND dangerousTable "    {${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}, \"${CMAKE_MATCH_3}\"},\n")
    string(REPLACE "${pair}" "" rest "${rest}")
endforeach()
if(NOT dangerousPairs OR NOT rest MATCHES "^[ \r\n,]*$")
    message(FATAL_ERROR "Cannot read all of DANGEROUS_POINTS in traffic.ts, left: ${rest}")
endif()
string(APPEND pursuitHeader "struct DangerousPoints {\n    int injury, points;\n    const char* label;\n};\n"
    "inline constexpr DangerousPoints DANGEROUS_POINTS[] = {\n${dangerousTable}};\n")
string(REGEX MATCH "DANGEROUS_POINTS[[]injuryPoints[]] [?][?] DANGEROUS_POINTS[[]([0-9]+)[]];[ \r\n]*return [{][ \r\n]*kind: \"dangerousInjury\",[ \r\n]*label: `([^`$]*)[$][{]injury[}]([^`$]*)`,[ \r\n]*article: `([^`$]*)[$][{]item[}]([^`$]*)`,"
    found "${trafficLawTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the label and article of dangerousInjuryViolation in traffic.ts")
endif()
string(APPEND pursuitHeader "inline constexpr int DANGEROUS_FALLBACK_INJURY = ${CMAKE_MATCH_1};\n"
    "inline constexpr char DANGEROUS_LABEL_BEFORE[] = \"${CMAKE_MATCH_2}\";\n"
    "inline constexpr char DANGEROUS_LABEL_AFTER[] = \"${CMAKE_MATCH_3}\";\n"
    "inline constexpr char DANGEROUS_ARTICLE_BEFORE[] = \"${CMAKE_MATCH_4}\";\n"
    "inline constexpr char DANGEROUS_ARTICLE_AFTER[] = \"${CMAKE_MATCH_5}\";\n")

# ---- spatialAudio.ts: the loudspeaker's fall-off (PLACE.loudspeaker) and the speech fallback's voice,
# which the Mac's AVSpeechUtterance speaks every officer's line with (main.ts officerSay).
read_rules(spatialAudioTs game/spatialAudio)
string(REGEX MATCH "\n  loudspeaker: [{] ref: ([0-9.]+), rolloff: ([0-9.]+), range: ([0-9.]+) [}]," found "${spatialAudioTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PLACE.loudspeaker from spatialAudio.ts")
endif()
string(APPEND pursuitHeader "inline constexpr float LOUDSPEAKER_ref = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float LOUDSPEAKER_rolloff = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float LOUDSPEAKER_range = float(${CMAKE_MATCH_3});\n")
pursuit_object(spatialAudioTs SPEECH_FALLBACK SPEECH_FALLBACK)
if(NOT spatialAudioTs MATCHES "inverseGain[(]d, place[.]ref, place[.]rolloff[)] [*] loss [*] SPEECH_FALLBACK[.]boost")
    message(FATAL_ERROR "loudnessAt in spatialAudio.ts no longer scales inverseGain by SPEECH_FALLBACK.boost")
endif()

# The siren (B5): its fall-off (PLACE.siren), its level (LEVEL.siren), the パトカー's pitch cycle
# (POLICE_SIREN) and the low-pass on its square wave (SIREN_CUTOFF_HZ.tone).
string(REGEX MATCH "\n  siren: [{] ref: ([0-9.]+), rolloff: ([0-9.]+), range: ([0-9.]+) [}]," found "${spatialAudioTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PLACE.siren from spatialAudio.ts")
endif()
string(APPEND pursuitHeader "inline constexpr float SIREN_ref = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float SIREN_rolloff = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float SIREN_range = float(${CMAKE_MATCH_3});\n")
string(REGEX MATCH "\nconst LEVEL = [{][ \r\n]+siren: ([0-9.]+)," found "${spatialAudioTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read LEVEL.siren from spatialAudio.ts")
endif()
string(APPEND pursuitHeader "inline constexpr float SIREN_LEVEL = float(${CMAKE_MATCH_1});\n")
pursuit_object(spatialAudioTs POLICE_SIREN POLICE_SIREN)
# The 救急車's two tones (AMBULANCE_SIREN), the high one first: what pursuit::ambulanceHz plays.
pursuit_object(spatialAudioTs AMBULANCE_SIREN AMBULANCE_SIREN)
if(NOT spatialAudioTs MATCHES "s[.]step % 2 [?] lowHz : highHz, t[)]")
    message(FATAL_ERROR "scheduleSiren in spatialAudio.ts no longer sounds the ambulance's high tone first")
endif()
pursuit_object(spatialAudioTs SIREN_CUTOFF_HZ SIREN_CUTOFF_HZ)
# The emitter is silent past its range (Emitter.update's isHeard) and follows inverseGain within it: what
# pursuit::sirenGain does.
if(NOT spatialAudioTs MATCHES "const isHeard = this[.]distance <= this[.]range;")
    message(FATAL_ERROR "Emitter.update in spatialAudio.ts no longer drops a source past its range")
endif()
# spatialMath.ts dopplerFactor: the speed of sound, the clamp and the two guards, as pursuit::doppler.
read_rules(spatialMathTs game/spatialMath)
foreach(key SPEED_OF_SOUND DOPPLER_MIN DOPPLER_MAX DOPPLER_ON_TOP_M DOPPLER_FLOOR)
    pursuit_number(spatialMathTs ${key})
endforeach()
if(NOT spatialMathTs MATCHES "[(]c [+] towardSource[)] / Math[.]max[(]c [*] DOPPLER_FLOOR, c - towardListener[)]")
    message(FATAL_ERROR "dopplerFactor in spatialMath.ts is no longer (c + v_l) / max(c * DOPPLER_FLOOR, c - v_s)")
endif()

# ---- trafficStop.ts
foreach(key PROMPT_S KERB_GAP_M SHOT_PATROL_S OFFICER_WALK_SPEED WALK_M WALK_SETTLE_S FAREWELL_S)
    pursuit_number(trafficStopTs ${key})
endforeach()
string(APPEND pursuitHeader "inline constexpr float SHOT_WALK_S = WALK_M / OFFICER_WALK_SPEED + WALK_SETTLE_S;\n")
if(NOT trafficStopTs MATCHES "const SHOT_WALK_S = WALK_M / OFFICER_WALK_SPEED [+] WALK_SETTLE_S;")
    message(FATAL_ERROR "SHOT_WALK_S in trafficStop.ts is no longer WALK_M / OFFICER_WALK_SPEED + WALK_SETTLE_S")
endif()

# ---- policePatrol.ts (with the units' coming and going main.ts updatePolice reads from it)
foreach(key UNMARKED_TAIL_MS SIGHT SIGHT_NEAR FIELD_DEG LOST STOPPED CALLOUT_EVERY MAX_PATROLS PATROL_FIRST_MS
        PATROL_EVERY_MS OFF_DUTY_M CRUISE_ARRIVED_M LEAVE_MS SPAWN_TRIES SPAWN_CLEAR_M)
    pursuit_number(patrolTs ${key})
endforeach()
# ---- emergency.ts (B9): the 119 deadline and how far leaves the scene, the called vehicles' speeds, how long
# their way in is and how it is walked, how long each stays, and the ひき逃げ chase's catch and end. With them
# motion.ts's jump and pedestrians.ts's fall of a person knocked down.
read_rules(emergencyTs game/emergency)
foreach(key REPORT_LIMIT_MS LEAVE_DISTANCE POLICE_SHORT_M RESCUE_AFTER_MS POLICE_DONE_MS CATCH_M CATCH_S
        CHASE_FROM_M IDENTIFIED_AFTER_MS RESPONDER_BLINK_MS)
    pursuit_number(emergencyTs ${key})
endforeach()
pursuit_object(emergencyTs SPEED RESPONDER_SPEED)
pursuit_object(emergencyTs APPROACH APPROACH)
pursuit_object(emergencyTs WAY_IN WAY_IN)
pursuit_object(emergencyTs EN_ROUTE EN_ROUTE)
read_rules(jumpTs game/motion)
pursuit_number(jumpTs JUMP_METRES)
read_rules(pedestriansTs world/pedestrians)
foreach(key FALL_S BIKE_ASIDE_M)
    pursuit_number(pedestriansTs ${key})
endforeach()

# The car's colour `const PATROL_PAINT = 0xf4f4f2;` as the unsigned rgb() takes.
string(REGEX MATCH "const PATROL_PAINT = (0x[0-9a-fA-F]+);" found "${patrolTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PATROL_PAINT from policePatrol.ts")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned PATROL_PAINT = ${CMAKE_MATCH_1}u;\n")
foreach(table PATROL_KIND_AT LINGER SPAWN CRUISE BIKE_BODY CHASE_REPLAN)
    pursuit_object(patrolTs ${table} ${table})
endforeach()
# patrolKind draws a パトカー under PATROL_KIND_AT.patrol, a 白バイ under .shirobai, else a 覆面: stop if
# the order the Mac's Police::kindFor follows changes.
if(NOT patrolTs MATCHES "r < PATROL_KIND_AT[.]patrol [?] \"patrol\" : r < PATROL_KIND_AT[.]shirobai [?] \"shirobai\" : \"unmarked\"")
    message(FATAL_ERROR "patrolKind in policePatrol.ts no longer draws patrol, shirobai, unmarked in that order")
endif()

# ---- The units' bodies: autoDriver.ts's crawl through a red as an emergency vehicle, vehicleModels.ts's
# beacon flash, masses.ts's specs and crews. The bodies: a 白バイ's is BIKE_BODY above; the cars keep
# the traffic's car body, as the Web's patrol cars keep the default physics car (policePatrol.ts).
read_rules(autoDriverTs game/autoDriver)
foreach(key EMERGENCY_CREEP_KMH BLOCKED_GIVE_UP)
    pursuit_number(autoDriverTs ${key})
endforeach()
read_rules(vehicleModelsTs game/vehicleModels)
pursuit_number(vehicleModelsTs BEACON_FLASH_MS)
read_rules(massesTs physics/masses)
foreach(unit patrol unmarked shirobai)
    # curbKg may be a sum (the 白バイ's 266 + 25 of luggage).
    string(REGEX MATCH "\n  ${unit}: [{][ \r\n]*curbKg: ([0-9]+)( [+] ([0-9]+))?,[ \r\n]*powerKw: ([0-9.]+),[ \r\n]*brake: [A-Z_]+,[ \r\n]*launchG: ([0-9.]+),[ \r\n]*cdA: ([0-9.]+),"
        found "${massesTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${unit}'s spec from masses.ts")
    endif()
    set(curb "${CMAKE_MATCH_1}")
    if(CMAKE_MATCH_3)
        set(curb "${CMAKE_MATCH_1} + ${CMAKE_MATCH_3}")
    endif()
    string(APPEND pursuitHeader "inline constexpr physics::Spec ${unit}_SPEC{float(${curb}), float(${CMAKE_MATCH_4}), "
        "float(${CMAKE_MATCH_5}), float(${CMAKE_MATCH_6})};\n")
endforeach()
# A man of 30–49 averaged, plus the duty belt and vest (OFFICER_KG) or the riding kit (RIDER_KG).
foreach(crew OFFICER_KG RIDER_KG)
    string(REGEX MATCH "const ${crew} = [(]([0-9.]+) [+] ([0-9.]+)[)] / 2 [+] ([0-9.]+);" found "${massesTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${crew} from masses.ts as (a + b) / 2 + kit")
    endif()
    string(APPEND pursuitHeader "inline constexpr float ${crew} = (float(${CMAKE_MATCH_1}) + float(${CMAKE_MATCH_2})) / 2 + float(${CMAKE_MATCH_3});\n")
endforeach()

# ---- pursuitDirector.ts
foreach(key RADIO_GAP_S SPOT_CLEAR_M FAREWELL_WAIT_S DEBUG_HOLD_S OTHERS_NEAR_M MEANS_WINDOW_MS HITS_WINDOW_MS
        SIGNALLED_WITHIN_MS)
    pursuit_number(directorTs ${key})
endforeach()
pursuit_object(directorTs IDENTIFY_S IDENTIFY_S)
# debugStory's stage (the news panel follows from it).
string(REGEX MATCH "debugStory[(][^)]*[)]: void [{][ \r\n]*this[.]storyFor[(]kind, records, ([0-9]+), " found "${directorTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read debugStory's stage from pursuitDirector.ts")
endif()
string(APPEND pursuitHeader "inline constexpr int DEBUG_STORY_STAGE = ${CMAKE_MATCH_1};\n")
# 緊急配備 (B5): the kinds called in (the first MANHUNT_UNITS of BACKUP_KINDS), the units answering on the
# radio and how long the radio stays up after the end.
foreach(key MANHUNT_UNITS HELI_SIGHT_MS)
    pursuit_number(directorTs ${key})
endforeach()
pursuit_object(directorTs CHECKPOINT_ROUTE CHECKPOINT_ROUTE)
pursuit_numbers(directorTs RADIO_ACK_UNITS)
pursuit_object(directorTs RADIO_CLEAR_MS RADIO_CLEAR_MS)
pursuit_block(backupKinds directorTs BACKUP_KINDS "[" "]")
string(REGEX MATCHALL "\"[a-z]+\"" backupNames "${backupKinds}")
set(rest "${backupKinds}")
foreach(kind IN LISTS backupNames)
    string(REPLACE "${kind}" "" rest "${rest}")
endforeach()
if(NOT backupNames OR NOT rest MATCHES "^[ \r\n,]*$")
    message(FATAL_ERROR "Cannot read all of BACKUP_KINDS in pursuitDirector.ts, left: ${rest}")
endif()
string(REPLACE ";" ", " backupNames "${backupNames}")
string(APPEND pursuitHeader "inline constexpr const char* BACKUP_KINDS[] = {${backupNames}};\n")
if(NOT directorTs MATCHES "for [(]const kind of BACKUP_KINDS[.]slice[(]0, MANHUNT_UNITS[)][)]")
    message(FATAL_ERROR "onStage in pursuitDirector.ts no longer calls in the first MANHUNT_UNITS of BACKUP_KINDS")
endif()
# lineParams: how many offences and crimes the stop's line names, how the Japanese joins them, and {list}
# with none (the Mac speaks the ja table only).
pursuit_object(directorTs STOP_LINE_MAX STOP_LINE_MAX)
string(REGEX MATCH "\n  ja: [{] offences: \"([^\"]+)\", charges: \"([^\"]+)\" [}],\n" found "${directorTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read STOP_LINE_JOIN.ja from pursuitDirector.ts")
endif()
string(APPEND pursuitHeader "inline constexpr char STOP_LINE_JOIN_offences[] = \"${CMAKE_MATCH_1}\";\n"
    "inline constexpr char STOP_LINE_JOIN_charges[] = \"${CMAKE_MATCH_2}\";\n")
string(REGEX MATCH "\nconst STOP_LINE_NONE = \"([^\"]+)\";" found "${directorTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read STOP_LINE_NONE from pursuitDirector.ts")
endif()
string(APPEND pursuitHeader "inline constexpr char STOP_LINE_NONE[] = \"${CMAKE_MATCH_1}\";\n")
# CHOICE_KEY: each answer's label is the message stop.choice.<id>, in pursuit::Choice's order (Pursuit.hpp),
# which Police::label follows as text::stop_choice_<id>. Why a check, not the table generated: the enum and
# the switch are the Mac's own, and the build stops here if the Web's pairs or order change.
pursuit_block(choiceKeys directorTs CHOICE_KEY "{" "}")
string(REGEX MATCHALL "[A-Za-z]+: \"[^\"]+\"" choicePairs "${choiceKeys}")
set(rest "${choiceKeys}")
set(choiceIds "")
foreach(pair IN LISTS choicePairs)
    string(REPLACE "${pair}" "" rest "${rest}")
    string(REGEX MATCH "^([A-Za-z]+): \"([^\"]+)\"$" found "${pair}")
    if(NOT CMAKE_MATCH_2 STREQUAL "stop.choice.${CMAKE_MATCH_1}")
        message(FATAL_ERROR "CHOICE_KEY in pursuitDirector.ts no longer labels ${CMAKE_MATCH_1} stop.choice.${CMAKE_MATCH_1}")
    endif()
    list(APPEND choiceIds "${CMAKE_MATCH_1}")
endforeach()
set(macChoices openWindow showLicence watch seen agree disagree understood next thanks)
if(NOT rest MATCHES "^[ \r\n,]*$" OR NOT choiceIds STREQUAL macChoices)
    message(FATAL_ERROR "CHOICE_KEY in pursuitDirector.ts is no longer ${macChoices} (read: ${choiceIds}, left: ${rest})")
endif()

# ---- main.ts stopSite: how far from the car the street a pull-over is judged on may lie.
read_rules(mainTs main)
pursuit_number(mainTs STOP_SITE_REACH_M)
pursuit_number(mainTs PURSUIT_NIGHT_FACTOR)
# main.ts lineOfSight, which the helicopter's sight of the car takes (pursuitDirector.ts host.sight).
pursuit_number(mainTs EYE_HEIGHT)
pursuit_object(mainTs SIGHT_LINE SIGHT_LINE)
# The API's story (main.ts debug.pursuit.story): the last records of the log it tells.
string(REGEX MATCH "pursuitDirector[.]debugStory[(]kind, law[.]state[.]log[.]slice[(]-([0-9]+)[)][)]" found "${mainTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read how many records main.ts gives debugStory")
endif()
string(APPEND pursuitHeader "inline constexpr int DEBUG_STORY_RECORDS = ${CMAKE_MATCH_1};\n")
# main.ts radioVoice's speechSynthesis line (the Mac speaks the radio with AVSpeechUtterance).
pursuit_object(mainTs RADIO_FALLBACK RADIO_FALLBACK)
if(NOT mainTs MATCHES "u[.]rate = RADIO_FALLBACK[.]rate;[ \r\n]+u[.]volume = RADIO_FALLBACK[.]volume;")
    message(FATAL_ERROR "radioVoice in main.ts no longer speaks with RADIO_FALLBACK")
endif()
pursuit_object(directorTs CHECKPOINT_AHEAD CHECKPOINT_AHEAD)
pursuit_numbers(directorTs BEHIND_M)
# DOOR: the officer's door in the patrol car's frame (x right, z forward, as three.js's Vector3).
# One group per number: cmake keeps CMAKE_MATCH_1 to CMAKE_MATCH_9 only.
set(number "(-?[0-9]+[.]?[0-9]*)")
string(REGEX MATCH "const DOOR = [{] car: new Vector3[(]${number}, ${number}, ${number}[)], bike: new Vector3[(]${number}, ${number}, ${number}[)] [}] as const;"
    found "${directorTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read DOOR from pursuitDirector.ts")
endif()
string(APPEND pursuitHeader "inline constexpr float DOOR_CAR[] = {${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}};\n"
    "inline constexpr float DOOR_BIKE[] = {${CMAKE_MATCH_4}, ${CMAKE_MATCH_5}, ${CMAKE_MATCH_6}};\n")
# The roadside stop's scene (B7): where the officer stands at the window, the farewell's cut and give-up, and
# what the pull-over guide counts as signalling and as stopped.
pursuit_object(directorTs WINDOW_AT WINDOW_AT)
foreach(key FAREWELL_SHOT_S FAREWELL_GIVE_UP_S GUIDE_SIGNALLING_MS GUIDE_STOPPED_KMH)
    pursuit_number(directorTs ${key})
endforeach()
if(NOT directorTs MATCHES "atKerb: site[.]kerbGap <= KERB_GAP_M,")
    message(FATAL_ERROR "updateGuide in pursuitDirector.ts no longer counts the car at the kerb within KERB_GAP_M")
endif()

# ---- pursuitScene.ts
pursuit_object(pursuitSceneTs HELI HELI)
foreach(key ROTOR_HZ SPOT_RADIUS STILL_HEADING_SQ RADIO_LINES TAIL_ROTOR_RATIO)
    pursuit_number(pursuitSceneTs ${key})
endforeach()
# 段階 3 (B6): how the helicopter comes and goes and its lamps, where the 検問's pieces stand and the zone it
# ends in, and the officer's wave of the light.
pursuit_object(pursuitSceneTs HELI_FLIGHT HELI_FLIGHT)
pursuit_object(pursuitSceneTs HELI_LAMPS HELI_LAMPS)
pursuit_object(pursuitSceneTs CHECKPOINT_LAYOUT CHECKPOINT_LAYOUT)
pursuit_object(pursuitSceneTs BATON_WAVE BATON_WAVE)
pursuit_object(pursuitSceneTs BATON_GRIP BATON_GRIP)
# The roadside stop (B7): the three shots' cameras in the player's car's frame, the officer at the window and
# when its walk counts as there.
foreach(shot SHOT_PATROL SHOT_WALK SHOT_WINDOW AT_WINDOW)
    pursuit_object(pursuitSceneTs ${shot} ${shot})
endforeach()
pursuit_number(pursuitSceneTs WALK_THERE_M)
# showDialogue: the first answer's button names Enter after its words.
string(REGEX MATCH "b[.]textContent = i === 0 [?] `[$][{]c[.]label[}]([^`$]+)` : c[.]label;" found "${pursuitSceneTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the first answer's Enter in showDialogue from pursuitScene.ts")
endif()
string(APPEND pursuitHeader "inline constexpr char PRIMARY_CHOICE_SUFFIX[] = \"${CMAKE_MATCH_1}\";\n")
# showGuide: the marks of a step done and not yet.
string(REGEX MATCH "li[.]textContent = `[$][{]s[.]done [?] \"([^\"]+)\" : \"([^\"]+)\"[}] " found "${pursuitSceneTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the guide's marks in showGuide from pursuitScene.ts")
endif()
string(APPEND pursuitHeader "inline constexpr char GUIDE_MARK_done[] = \"${CMAKE_MATCH_1}\";\n"
    "inline constexpr char GUIDE_MARK_open[] = \"${CMAKE_MATCH_2}\";\n")
if(NOT pursuitSceneTs MATCHES "this[.]walked [+] dt [*] OFFICER_WALK_SPEED")
    message(FATAL_ERROR "StopOfficer in pursuitScene.ts no longer walks at OFFICER_WALK_SPEED")
endif()
if(NOT pursuitSceneTs MATCHES "baton[.]rotation[.]set[(]Math[.]PI, 0, 0[)];")
    message(FATAL_ERROR "Checkpoint.place in pursuitScene.ts no longer turns the light half round about x in the hand")
endif()
# The 検問's board (signTexture): its picture's layout, its two colours and its words, top to bottom.
pursuit_object(pursuitSceneTs SIGN_ART SIGN_ART)
string(REGEX MATCH "const SIGN_INK = [{] ground: \"#([0-9a-f]+)\", red: \"#([0-9a-f]+)\" [}] as const;" found "${pursuitSceneTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SIGN_INK from pursuitScene.ts")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned SIGN_INK_ground = 0x${CMAKE_MATCH_1}u;\n"
    "inline constexpr unsigned SIGN_INK_red = 0x${CMAKE_MATCH_2}u;\n")
string(REGEX MATCH "const SIGN_WORDS = \"([^\"]+)\";" found "${pursuitSceneTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read SIGN_WORDS from pursuitScene.ts")
endif()
string(APPEND pursuitHeader "inline constexpr char SIGN_WORDS[] = \"${CMAKE_MATCH_1}\";\n")
# The rotor's tone (spatialAudio.ts ROTOR_TONE_HZ, low-passed at SIREN_CUTOFF_HZ.rotor).
pursuit_number(spatialAudioTs ROTOR_TONE_HZ)
if(NOT spatialAudioTs MATCHES "f[.]setValueAtTime[(]ROTOR_TONE_HZ, t[)];")
    message(FATAL_ERROR "scheduleSiren in spatialAudio.ts no longer plays the rotor at ROTOR_TONE_HZ")
endif()

# ---- officer.ts and human.ts: the 夏服's months (dressFor), the joints' pivots (human.ts PIVOTS: each relative
# to the joint it hangs from, the left side's; the right is mirrored in x) and how a person standing holds them.
read_rules(officerTs world/officer)
pursuit_object(officerTs SUMMER_MONTHS SUMMER_MONTHS)
# The parts a foot officer always shows (BASE_FOOT) and the one-skin bodies among the parts (BODIES), as
# OFFICER_ string arrays (the dresses' own parts are police.glb's extras, read with the model).
foreach(list BASE_FOOT BASE_RIDER BODIES)
    pursuit_block(block officerTs ${list} "[" "]")
    string(REGEX MATCHALL "\"[A-Za-z]+\"" names "${block}")
    set(rest "${block}")
    foreach(name IN LISTS names)
        string(REPLACE "${name}" "" rest "${rest}")
    endforeach()
    if(NOT names OR NOT rest MATCHES "^[ \r\n,]*$")
        message(FATAL_ERROR "Cannot read all of ${list} in officer.ts, left: ${rest}")
    endif()
    string(REPLACE ";" ", " names "${names}")
    string(APPEND pursuitHeader "inline constexpr std::string_view OFFICER_${list}[] = {${names}};\n")
endforeach()
read_rules(humanTs world/human)
foreach(joint shoulder elbow hip knee ankle)
    string(REGEX MATCH "\n  ${joint}: [[](-?[0-9.]+), (-?[0-9.]+), (-?[0-9.]+)[]]," found "${humanTs}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read PIVOTS.${joint} from human.ts")
    endif()
    string(APPEND pursuitHeader "inline constexpr float PIVOT_${joint}[] = {${CMAKE_MATCH_1}, ${CMAKE_MATCH_2}, ${CMAKE_MATCH_3}};\n")
endforeach()
pursuit_object(humanTs STANDING STANDING)
# ---- body.ts: how many joints a one-skin body bends at and which one each hangs from (JOINTS, PARENT), as
# BODY_ ints, and the two things PursuitScene.cpp bakes by: the joints' order (BodyPose's constructor) and the
# shader's turn of a vertex (the upper and own turns mixed by its share, normalised). Why stop the build on
# the shapes: the officer is baked once at load, and a body.ts that bends another way would draw a wrong
# body with every test still green.
read_rules(bodyTs world/body)
string(REGEX MATCH "\nconst JOINTS = ([0-9]+);" found "${bodyTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read JOINTS from body.ts")
endif()
set(bodyJoints ${CMAKE_MATCH_1})
string(REGEX MATCH "\nconst PARENT = [[]([-0-9, ]+)[]] as const;" found "${bodyTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read PARENT from body.ts")
endif()
string(REGEX MATCHALL "-?[0-9]+" parents "${CMAKE_MATCH_1}")
list(LENGTH parents parentCount)
if(NOT parentCount EQUAL bodyJoints)
    message(FATAL_ERROR "PARENT in body.ts has ${parentCount} joints, JOINTS says ${bodyJoints}")
endif()
string(REPLACE ";" ", " parents "${parents}")
string(APPEND pursuitHeader "inline constexpr int BODY_JOINTS = ${bodyJoints};\n"
    "inline constexpr int BODY_PARENT[] = {${parents}};\n")
if(NOT bodyTs MATCHES "this[.]joints = [[][.][.][.]arms,[ \r\n]*[.][.][.]forearms,[ \r\n]*[.][.][.]legs,[ \r\n]*[.][.][.]shins,[ \r\n]*[.][.][.]feet[]];")
    message(FATAL_ERROR "BodyPose in body.ts no longer orders the joints arms, forearms, legs, shins, feet")
endif()
if(NOT bodyTs MATCHES "const turn = normalize[(]mix[(]posed[.]element[(]row[)],[ \r\n]*posed[.]element[(]row[.]add[(]1[)][)],[ \r\n]*bend[.]y[)][)];")
    message(FATAL_ERROR "body.ts no longer turns a vertex by normalize(mix(upper, own, share))")
endif()
if(NOT bodyTs MATCHES "const bentPosition = turned[(]positionLocal[.]sub[(]posed[.]element[(]row[.]add[(]3[)][)][.]xyz[)],[ \r\n]*turn[)][.]add[(][ \r\n]*posed[.]element[(]row[.]add[(]2[)][)][.]xyz,?[ \r\n]*[)];")
    message(FATAL_ERROR "body.ts no longer bends a vertex about where its joint was modelled to where it is now")
endif()

# ---- arrestStory.ts
foreach(key PANEL_MS LONG_MS)
    pursuit_number(storyTs ${key})
endforeach()
# ---- storyArt.ts: the panels' canvas (B8). Its shapes and colours are code, not a table: StoryArt.cpp copies
# them with the function each came from.
foreach(key ART_W ART_H)
    pursuit_number(storyArtTs ${key})
endforeach()
# The news panel's channel mark is tv.mark of CHANNELS[0] (tvRules.ts), a fictional station.
string(REGEX MATCH "export const CHANNELS: readonly Channel[[][]] = [[][ \r\n]*[{] number: ([0-9]+)," found "${tvRulesTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the first of CHANNELS from tvRules.ts")
endif()
string(APPEND pursuitHeader "inline constexpr int NEWS_CHANNEL = ${CMAKE_MATCH_1};\n")

# ---- sanctions.ts: SUSPENSION per 前歴 (0, 1, 2, 3+), SHORTENED, REVOCATION_YEARS. `[` and `]` read as
# `{` and `}` first: an unclosed `[` in a cmake list element joins it with the next. The game decides the
# 行政処分 with Licence.cpp (SanctionRules.cmake); these rows stay for tests/Pursuit.cpp, which checks that
# decideSanction against a second reading of the same file.
string(FIND "${sanctionsTs}" "const SUSPENSION" at)
string(SUBSTRING "${sanctionsTs}" ${at} -1 suspension)
string(FIND "${suspension}" "\n];" end)
if(end LESS 0)
    message(FATAL_ERROR "Cannot find the end of SUSPENSION in sanctions.ts")
endif()
string(SUBSTRING "${suspension}" 0 ${end} suspension)
string(REGEX REPLACE "^[^=]*= [[]" "" suspension "${suspension}")
string(REGEX REPLACE "//[^\n]*" "" suspension "${suspension}")
string(REGEX REPLACE "[ \r\n]+" "" suspension "${suspension}")
string(REPLACE "[" "{" suspension "${suspension}")
string(REPLACE "]" "}" suspension "${suspension}")
string(REGEX MATCHALL "[{]steps:[{]([{][0-9]+,[0-9]+[}],?)+[}],revoke:[0-9]+,?[}]" tiers "${suspension}")
set(rest "${suspension}")
set(steps "")
set(revokes "")
set(stepCount "")
foreach(tier IN LISTS tiers)
    string(REPLACE "${tier}" "" rest "${rest}")
    string(REGEX MATCH "revoke:([0-9]+)" found "${tier}")
    string(APPEND revokes "${CMAKE_MATCH_1}, ")
    string(REGEX MATCHALL "[{][0-9]+,[0-9]+[}]" pairs "${tier}")
    list(LENGTH pairs count)
    if(stepCount STREQUAL "")
        set(stepCount ${count})
    elseif(NOT count EQUAL stepCount)
        message(FATAL_ERROR "SUSPENSION in sanctions.ts: a tier has ${count} steps, another ${stepCount}")
    endif()
    string(REPLACE ";" ", " pairs "${pairs}")
    string(APPEND steps "{${pairs}}, ")
endforeach()
list(LENGTH tiers tierCount)
if(tierCount LESS 1 OR NOT rest MATCHES "^,*$")
    message(FATAL_ERROR "Cannot read all of SUSPENSION in sanctions.ts, left: ${rest}")
endif()
string(APPEND pursuitHeader "struct SuspensionStep {\n    int from, days;\n};\n"
    "inline constexpr SuspensionStep SUSPENSION_STEPS[${tierCount}][${stepCount}] = {${steps}};\n"
    "inline constexpr int SUSPENSION_REVOKE[${tierCount}] = {${revokes}};\n")
pursuit_block(shortened sanctionsTs SHORTENED "{" "}")
set(rest "${shortened}")
string(REGEX MATCHALL "[0-9]+: [0-9]+" pairs "${shortened}")
set(rows "")
foreach(pair IN LISTS pairs)
    string(REPLACE "${pair}" "" rest "${rest}")
    string(REGEX REPLACE "([0-9]+): ([0-9]+)" "{\\1, \\2}, " row "${pair}")
    string(APPEND rows "${row}")
endforeach()
if(NOT pairs OR NOT rest MATCHES "^[ \r\n,]*$")
    message(FATAL_ERROR "Cannot read all of SHORTENED in sanctions.ts, left: ${rest}")
endif()
string(APPEND pursuitHeader "inline constexpr int SHORTENED[][2] = {${rows}};\n")
pursuit_block(years sanctionsTs REVOCATION_YEARS "[" "]")
if(NOT years MATCHES "^[0-9, ]+$")
    message(FATAL_ERROR "Cannot read REVOCATION_YEARS in sanctions.ts: ${years}")
endif()
string(APPEND pursuitHeader "inline constexpr int REVOCATION_YEARS[] = {${years}};\n")
if(NOT sanctionsTs MATCHES "SUSPENSION[[]Math[.]min[(]prior, SUSPENSION[.]length - 1[)][]]"
   OR NOT sanctionsTs MATCHES "REVOCATION_YEARS[[]Math[.]min[(]prior, REVOCATION_YEARS[.]length - 1[)][]]")
    message(FATAL_ERROR "decideSanction in sanctions.ts no longer takes the last row for a longer 前歴")
endif()
# ---- style.css: the pursuit chip (#pursuit-chip), its border's red and the blue it flashes to
# (@keyframes pursuit-flash at 50%), and the flash's period (steps(2): each colour half of it).
set(chipCssPath "${ROOT}/src/style.css")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${chipCssPath}")
file(READ "${chipCssPath}" chipCss)
string(REGEX MATCH "\n#pursuit-chip [{][^}]*border: [0-9]+px solid #([0-9a-fA-F]+);[^}]*animation: pursuit-flash ([0-9.]+)s steps[(]2[)] infinite;"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read the border and the flash of #pursuit-chip from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned CHIP_RED = 0x${CMAKE_MATCH_1}u;\n"
    "inline constexpr float CHIP_FLASH_S = float(${CMAKE_MATCH_2});\n")
string(REGEX MATCH "\n@keyframes pursuit-flash [{][ \r\n]*50% [{][ \r\n]*border-color: #([0-9a-fA-F]+);[ \r\n]*[}][ \r\n]*[}]"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read @keyframes pursuit-flash from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned CHIP_BLUE = 0x${CMAKE_MATCH_1}u;\n")
# The police radio's panel (#police-radio): its place from the bottom, its width, its type and the blue of
# its left border (its left is the Mac HUD's margin, Overlay.cpp radioPanel).
string(REGEX MATCH "\n#police-radio [{][ \r\n]*left: ([0-9]+)px;[ \r\n]*bottom: ([0-9]+)px;[ \r\n]*max-width: min[(]([0-9]+)px, [^;]+;[ \r\n]*font-size: ([0-9]+)px;[ \r\n]*border-left: ([0-9]+)px solid #([0-9a-fA-F]+);"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #police-radio from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float RADIO_PANEL_bottom = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float RADIO_PANEL_width = float(${CMAKE_MATCH_3});\n"
    "inline constexpr float RADIO_PANEL_fontSize = float(${CMAKE_MATCH_4});\n"
    "inline constexpr float RADIO_PANEL_border = float(${CMAKE_MATCH_5});\n"
    "inline constexpr unsigned RADIO_PANEL_blue = 0x${CMAKE_MATCH_6}u;\n")

# The pull-over guide (#stop-guide) and the conversation at the window (#stop-dialogue, B7): the guide's top
# and widest, its type and the green of a step done; the dialogue's bottom and width, and the borders of the
# kind and the stern tone.
string(REGEX MATCH "\n#stop-guide [{][ \r\n]*left: 50%;[ \r\n]*top: ([0-9]+)px;[ \r\n]*transform: translateX[(]-50%[)];[ \r\n]*max-width: min[(]([0-9]+)px, calc[(]100vw - ([0-9]+)px[)][)];[ \r\n]*font-size: ([0-9]+)px;"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-guide from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float GUIDE_PANEL_top = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float GUIDE_PANEL_width = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float GUIDE_PANEL_margin = float(${CMAKE_MATCH_3});\n"
    "inline constexpr float GUIDE_PANEL_fontSize = float(${CMAKE_MATCH_4});\n")
# Its box and the dialogue's are a .panel (the corner, and the padding above and beside); the guide's title
# the gap under it.
string(REGEX MATCH "\n[.]panel [{][^}]*border-radius: ([0-9]+)px;[ \r\n]*padding: ([0-9]+)px ([0-9]+)px;[ \r\n]*[}]"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .panel from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float PANEL_radius = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float PANEL_padY = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float PANEL_padX = float(${CMAKE_MATCH_3});\n")
string(REGEX MATCH "\n#stop-guide header [{][ \r\n]*font-weight: [0-9]+;[ \r\n]*margin-bottom: ([0-9]+)px;" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-guide header from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float GUIDE_HEADER_below = float(${CMAKE_MATCH_1});\n")
string(REGEX MATCH "\n#stop-guide li[.]done [{][ \r\n]*color: #([0-9a-fA-F]+);" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-guide li.done from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned GUIDE_DONE = 0x${CMAKE_MATCH_1}u;\n")
string(REGEX MATCH "\n#stop-dialogue [{][ \r\n]*left: 50%;[ \r\n]*bottom: ([0-9]+)px;[ \r\n]*transform: translateX[(]-50%[)];[ \r\n]*width: min[(]([0-9]+)px, calc[(]100vw - ([0-9]+)px[)][)];"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-dialogue from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float DIALOGUE_PANEL_bottom = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float DIALOGUE_PANEL_width = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float DIALOGUE_PANEL_margin = float(${CMAKE_MATCH_3});\n")
# Inside it: the speaker's type, the line's margins above and below and its line height, the moment's
# picture (.stop-shot: its width, corner and the gap under it) and the gap between the answers.
string(REGEX MATCH "\n#stop-dialogue [.]stop-speaker [{][^}]*font-size: ([0-9]+)px;" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-dialogue .stop-speaker from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float DIALOGUE_SPEAKER_fontSize = float(${CMAKE_MATCH_1});\n")
string(REGEX MATCH "\n#stop-dialogue [.]stop-line [{][ \r\n]*margin: ([0-9]+)px 0 ([0-9]+)px;[ \r\n]*line-height: ([0-9.]+);"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-dialogue .stop-line from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float DIALOGUE_LINE_above = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float DIALOGUE_LINE_below = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float DIALOGUE_LINE_height = float(${CMAKE_MATCH_3});\n")
# Why each declaration in its place, not [^}]* between them: max-width would be read as the width once it
# is in px.
string(REGEX MATCH "\n#stop-dialogue [.]stop-shot [{][ \r\n]*display: block;[ \r\n]*width: ([0-9]+)px;[ \r\n]*max-width: 100%;[ \r\n]*border-radius: ([0-9]+)px;[ \r\n]*margin-bottom: ([0-9]+)px;"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-dialogue .stop-shot from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float DIALOGUE_SHOT_width = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float DIALOGUE_SHOT_radius = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float DIALOGUE_SHOT_below = float(${CMAKE_MATCH_3});\n")
string(REGEX MATCH "\n#stop-dialogue [.]stop-choices [{][^}]*gap: ([0-9]+)px;" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #stop-dialogue .stop-choices from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float DIALOGUE_CHOICES_gap = float(${CMAKE_MATCH_1});\n")
# The story (#pursuit-story, B8): its padding and gaps and the ground over the scene; the canvas's corner and
# the height it leaves for the caption and the bar (width: min(100%, calc((100vh - Npx) * 16 / 9))); the
# caption's widest, type and line height; the gap between the bar's counter and buttons.
string(REGEX MATCH "\n#pursuit-story [{][^}]*gap: ([0-9]+)px;[ \r\n]*padding: ([0-9]+)px;[ \r\n]*background: rgba[(]([0-9]+), ([0-9]+), ([0-9]+), ([0-9.]+)[)];"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #pursuit-story from style.css")
endif()
math(EXPR storyGround "(${CMAKE_MATCH_3} << 16) | (${CMAKE_MATCH_4} << 8) | ${CMAKE_MATCH_5}" OUTPUT_FORMAT HEXADECIMAL)
string(APPEND pursuitHeader "inline constexpr float STORY_gap = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float STORY_padding = float(${CMAKE_MATCH_2});\n"
    "inline constexpr unsigned STORY_ground = ${storyGround}u;\n"
    "inline constexpr float STORY_groundAlpha = float(${CMAKE_MATCH_6});\n")
string(REGEX MATCH "\n#pursuit-story canvas [{][ \r\n]*width: min[(]100%, calc[(][(]100vh - ([0-9]+)px[)] [*] 16 / 9[)][)];[^}]*border-radius: ([0-9]+)px;"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #pursuit-story canvas from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float STORY_CANVAS_below = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float STORY_CANVAS_radius = float(${CMAKE_MATCH_2});\n")
string(REGEX MATCH "\n#pursuit-story [.]story-caption [{][ \r\n]*max-width: min[(]([0-9]+)px, 100%[)];[^}]*font-size: ([0-9]+)px;[ \r\n]*line-height: ([0-9.]+);"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #pursuit-story .story-caption from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float STORY_CAPTION_width = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float STORY_CAPTION_fontSize = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float STORY_CAPTION_lineHeight = float(${CMAKE_MATCH_3});\n")
string(REGEX MATCH "\n#pursuit-story [.]story-bar [{][^}]*gap: ([0-9]+)px;" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #pursuit-story .story-bar from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float STORY_BAR_gap = float(${CMAKE_MATCH_1});\n")
foreach(tone kind stern)
    string(REGEX MATCH "\n#stop-dialogue\\[data-tone=\"${tone}\"\\] [{][ \r\n]*border-color: #([0-9a-fA-F]+);" found "${chipCss}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${tone} tone of #stop-dialogue from style.css")
    endif()
    string(APPEND pursuitHeader "inline constexpr unsigned DIALOGUE_TONE_${tone} = 0x${CMAKE_MATCH_1}u;\n")
endforeach()

# The accident's card (#incident, B9): its top, widest, border and ground, the title's colour, the status
# line's gap and type, and the calls' row (.incident-calls: the gap over it and between its buttons).
string(REGEX MATCH "\n#incident [{][ \r\n]*top: ([0-9]+)px;[ \r\n]*left: 50%;[ \r\n]*transform: translateX[(]-50%[)];[ \r\n]*max-width: min[(]([0-9]+)px, calc[(]100vw - ([0-9]+)px[)][)];[ \r\n]*border: ([0-9]+)px solid #([0-9a-fA-F]+);[ \r\n]*background: rgba[(]([0-9]+), ([0-9]+), ([0-9]+), ([0-9.]+)[)];"
    found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #incident from style.css")
endif()
math(EXPR incidentGround "(${CMAKE_MATCH_6} << 16) | (${CMAKE_MATCH_7} << 8) | ${CMAKE_MATCH_8}" OUTPUT_FORMAT HEXADECIMAL)
string(APPEND pursuitHeader "inline constexpr float INCIDENT_top = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float INCIDENT_width = float(${CMAKE_MATCH_2});\n"
    "inline constexpr float INCIDENT_margin = float(${CMAKE_MATCH_3});\n"
    "inline constexpr float INCIDENT_border = float(${CMAKE_MATCH_4});\n"
    "inline constexpr unsigned INCIDENT_edge = 0x${CMAKE_MATCH_5}u;\n"
    "inline constexpr unsigned INCIDENT_ground = ${incidentGround}u;\n"
    "inline constexpr float INCIDENT_groundAlpha = float(${CMAKE_MATCH_9});\n")
string(REGEX MATCH "\n[.]incident-title [{][ \r\n]*font-weight: [0-9]+;[ \r\n]*color: #([0-9a-fA-F]+);" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .incident-title from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned INCIDENT_TITLE = 0x${CMAKE_MATCH_1}u;\n")
string(REGEX MATCH "\n#incident-status [{][ \r\n]*margin-top: ([0-9]+)px;[ \r\n]*font-size: ([0-9]+)px;" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read #incident-status from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float INCIDENT_STATUS_above = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float INCIDENT_STATUS_fontSize = float(${CMAKE_MATCH_2});\n")
string(REGEX MATCH "\n[.]incident-calls [{][ \r\n]*display: flex;[ \r\n]*gap: ([0-9]+)px;[ \r\n]*margin-top: ([0-9]+)px;" found "${chipCss}")
if(NOT found)
    message(FATAL_ERROR "Cannot read .incident-calls from style.css")
endif()
string(APPEND pursuitHeader "inline constexpr float INCIDENT_CALLS_gap = float(${CMAKE_MATCH_1});\n"
    "inline constexpr float INCIDENT_CALLS_above = float(${CMAKE_MATCH_2});\n")

# The accident on the map (minimap.ts): the scene's mark, the called vehicles' plates and their colours.
read_rules(minimapTs game/minimap)
pursuit_object(minimapTs INCIDENT_MARK INCIDENT_MARK)
pursuit_object(minimapTs RESPONDER_MARK RESPONDER_MARK)
pursuit_block(incidentColors minimapTs INCIDENT_COLORS "{" "}")
foreach(key scene plate ambulance police siren)
    if(NOT incidentColors MATCHES "[ \n]${key}: \"#([0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f])\"")
        message(FATAL_ERROR "Cannot read INCIDENT_COLORS.${key} from minimap.ts")
    endif()
    string(APPEND pursuitHeader "inline constexpr unsigned INCIDENT_COLOR_${key} = 0x${CMAKE_MATCH_1}u;\n")
endforeach()

# ---- 駐車監視員 as they are drawn (parkingPatrol.ts; when they come is LawRules.cmake's): where the pair
# stands, what they wear, the camera's flash and the 確認標章 on the car.
read_rules(parkingPatrolTs game/parkingPatrol)
pursuit_number(parkingPatrolTs KERB_OUT_M)
pursuit_object(parkingPatrolTs PAIR WARDEN)
pursuit_object(parkingPatrolTs FLASH WARDEN_FLASH)
pursuit_object(parkingPatrolTs STICKER STICKER)
pursuit_numbers(parkingPatrolTs PHOTO_TIMES)
pursuit_block(wardenLook parkingPatrolTs LOOK "{" "}")
foreach(key uniform trousers skinFirst skinSecond hair)
    if(NOT wardenLook MATCHES "[ \n]${key}: 0x([0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f])[,\r\n ]")
        message(FATAL_ERROR "Cannot read LOOK.${key} from parkingPatrol.ts")
    endif()
    string(APPEND pursuitHeader "inline constexpr unsigned WARDEN_${key} = 0x${CMAKE_MATCH_1}u;\n")
endforeach()
string(REGEX MATCH "const STICKER_COLOR = 0x([0-9a-f]+);" found "${parkingPatrolTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read STICKER_COLOR from parkingPatrol.ts")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned STICKER_COLOR = 0x${CMAKE_MATCH_1}u;\n")
# The plain figure (humanLook.ts PLAIN_LOOK), which a uniform's wearer is: its shoes, and its parts of
# human.glb by the names human.ts puts together (`Upper` and the top, `Lower` and the legs).
read_rules(humanLookTs world/humanLook)
pursuit_block(plainLook humanLookTs PLAIN_LOOK "{" "}")
if(NOT plainLook MATCHES "[ \n]shoes: 0x([0-9a-f]+),")
    message(FATAL_ERROR "Cannot read PLAIN_LOOK.shoes from humanLook.ts")
endif()
string(APPEND pursuitHeader "inline constexpr unsigned WARDEN_shoes = 0x${CMAKE_MATCH_1}u;\n")
foreach(key top legs head hair)
    if(NOT plainLook MATCHES "[ \n]${key}: \"([A-Za-z]*)\",")
        message(FATAL_ERROR "Cannot read PLAIN_LOOK.${key} from humanLook.ts")
    endif()
    set(plain_${key} "${CMAKE_MATCH_1}")
endforeach()
string(FIND "${humanTs}" "wearBody(template[`Upper\${look.top}`]" upperNamed)
string(FIND "${humanTs}" "wearBody(template[`Lower\${look.legs}`]" lowerNamed)
if(upperNamed LESS 0 OR lowerNamed LESS 0)
    message(FATAL_ERROR "human.ts no longer names the bodies Upper and Lower with the look's top and legs")
endif()
# Nothing here draws a skirt or a backpack, which the plain figure has none of.
if(NOT plainLook MATCHES "[ \n]skirt: false," OR NOT plainLook MATCHES "[ \n]backpack: false,")
    message(FATAL_ERROR "PLAIN_LOOK of humanLook.ts wears a skirt or a backpack, which the wardens do not draw")
endif()
string(APPEND pursuitHeader "inline constexpr std::string_view WARDEN_PARTS[] = {\"Upper${plain_top}\", \"Lower${plain_legs}\", \"${plain_head}\", \"${plain_hair}\"};\n")

string(APPEND pursuitHeader "}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/PursuitRules.hpp" CONTENT "${pursuitHeader}" @ONLY)

# ---- The sentences (i18n/ja.ts), one constant per key with "." as "_", and a Key for each so the pure
# functions can return which sentence (two keys may say the same thing).
set(policeKeys notify.uncaught notify.manhunt notify.heli notify.checkpoint notify.fledProcedure
    notify.article67 notify.identified notify.notReported toast.rammed toast.hitAndRun toast.ambulanceArrived
    toast.policeArrived toast.rescued toast.incidentClosed toast.enforcingBusy toast.warpBusy
    toast.autopilotOff hud.pursuit tv.mark
    ticket.intro ticket.noteRed ticket.noteBlue review.caught review.notice review.uncaught)
# Every key of the groups, then a stop for one that is no C++ name (AtlasRules.cmake's way).
foreach(group police[.] radio[.] stop[.] story[.] procedure[.] incident[.] violationDetail[.] notify[.]seenBy[.]
        notify[.]escaped[.] arrest[.] review[.]by[.])
    string(REGEX MATCHALL "\"${group}[^\";]+\":" found "${words}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${group} texts from i18n/ja")
    endif()
    foreach(key IN LISTS found)
        string(REGEX REPLACE "^\"(.+)\":$" "\\1" key "${key}")
        if(NOT key MATCHES "^[a-zA-Z][a-zA-Z0-9_.]*$")
            message(FATAL_ERROR "The key ${key} in i18n/ja cannot be named in C++")
        endif()
        # police.said wraps any line in an emoji the HUD font does not draw; the caller quotes instead.
        if(NOT key STREQUAL "police.said")
            list(APPEND policeKeys "${key}")
        endif()
    endforeach()
endforeach()
list(REMOVE_DUPLICATES policeKeys)
set(textHeader "#pragma once\n#include <string_view>\nnamespace tokyo::pursuit::text {\n")
set(keyNames "")
set(keyTexts "")
foreach(key IN LISTS policeKeys)
    atlas_text(sentence "${key}")
    # The accident's card sends the player to the スマホ to dial; the Mac's has no phone, and its card's
    # buttons (Enter the next one) make the calls.
    set(phone "")
    if(key STREQUAL "incident.unreported")
        set(phone "スマホで" "ボタンで")
    elseif(key STREQUAL "incident.text")
        set(phone "スマホ（{key}）で" "ボタン（{key}）で")
    endif()
    if(phone)
        list(GET phone 0 dialled)
        list(GET phone 1 pressed)
        string(FIND "${sentence}" "${dialled}" at)
        if(at LESS 0)
            message(FATAL_ERROR "${key} in i18n/ja no longer says ${dialled}")
        endif()
        string(REPLACE "${dialled}" "${pressed}" sentence "${sentence}")
    endif()
    string(REPLACE "." "_" name "${key}")
    string(APPEND textHeader "inline constexpr char ${name}[] = R\"t(${sentence})t\";\n")
    string(APPEND keyNames "    ${name},\n")
    string(APPEND keyTexts "    ${name},\n")
endforeach()
# toast.hitAndRunGod names ゴッドモード, which the Mac does not have yet (⑳): here it is 交通違反の判定 switched
# off that lets the driver go, so its name stands in the sentence.
atlas_text(waived "toast.hitAndRunGod")
string(FIND "${waived}" "ゴッドモード" at)
if(at LESS 0)
    message(FATAL_ERROR "toast.hitAndRunGod in i18n/ja no longer names ゴッドモード")
endif()
string(REPLACE "ゴッドモード" "交通違反の判定 OFF" waived "${waived}")
string(APPEND textHeader "inline constexpr char toast_hitAndRunWaived[] = R\"t(${waived})t\";\n")
string(APPEND textHeader "enum class Key {\n${keyNames}};\n"
    "inline constexpr std::string_view sentences[] = {\n${keyTexts}};\n"
    "constexpr std::string_view of(Key key) {\n    return sentences[static_cast<int>(key)];\n}\n}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/PoliceTexts.hpp" CONTENT "${textHeader}" @ONLY)
