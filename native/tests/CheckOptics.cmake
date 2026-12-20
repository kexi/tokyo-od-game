cmake_minimum_required(VERSION 3.24)
# What the bloom guarantees on a real Metal frame (optics.jsonl): at night it brightens the picture a
# little and never darkens it, at 低 too; a braking car's tail lamps glow without washing its back red
# (the Mac's lamps are brighter than the Web's: Optics.cpp radianceScale); the cabin's instruments
# neither bloom nor are covered; by day with the sun out of the picture it changes next to nothing;
# the night's lights stay a small share of the picture; and the passes drawn follow the setting.
# The motion blur (the light setting, the default) at 60 km/h from the bonnet smears the picture's
# side and leaves the vanishing point as sharp as it was (its detail, not its mean luma: a smear keeps
# the mean), and the capture reports what it drew. Turning under 40 km/h with the strong blur, where
# only the sideways smear is drawn, the vanishing point loses detail (that smear has no falloff).
# The windshield's water in the rain from the driver's seat: drawn on the wet frames only (glassPasses),
# a glass made again (the setting off and on) never draws the old glass's field, so the same state
# captured four times measures the same; with IMAGE it adds detail to the glass and leaves the
# instruments as they were, and the motion blur over the wiper's film never sharpens it (the film's
# own softening stays).
# Given RESULTS and LOG it checks an existing run; otherwise it runs the scenario first (ctest).
# ctest checks only what does not hang on the GPU's picture: the schemas, the passes drawn and the
# chain's allocation, whether the blur and the glass were drawn, and whether four captures of one
# state agree with each other. IMAGE=ON (just check-mac-optics) adds the pixel checks. Why not the pixels in
# ctest: CI's runner (Apple Paravirtual device, direct renderer) draws no tail lamps, no plates and
# flat far buildings (knowledge/metal-desktop.md), so a picture measure there tests that GPU instead.
if(NOT RESULTS)
    set(dir "${CMAKE_CURRENT_BINARY_DIR}/optics-test")
    file(MAKE_DIRECTORY "${dir}")
    execute_process(COMMAND "${APP}" --script "${CMAKE_CURRENT_LIST_DIR}/optics.jsonl" --logs "${dir}/logs"
        OUTPUT_FILE "${dir}/results.jsonl" ERROR_FILE "${dir}/events.stderr" COMMAND_ERROR_IS_FATAL ANY)
    set(RESULTS "${dir}/results.jsonl")
    set(LOG "${dir}/logs/latest.jsonl")
endif()
execute_process(COMMAND "${APP}" --check-schema response "${RESULTS}" COMMAND_ERROR_IS_FATAL ANY)
execute_process(COMMAND "${APP}" --check-schema log "${LOG}" COMMAND_ERROR_IS_FATAL ANY)

# CMake's math is integer only: read a JSON number as millionths (truncated).
function(micro out value)
    if(NOT value MATCHES "^(-?)([0-9]+)([.]([0-9]+))?([eE]([-+]?[0-9]+))?$")
        message(FATAL_ERROR "Not a number: ${value}")
    endif()
    set(sign "${CMAKE_MATCH_1}")
    set(digits "${CMAKE_MATCH_2}${CMAKE_MATCH_4}")
    string(LENGTH "${CMAKE_MATCH_4}" decimals)
    set(exponent 0)
    if(NOT "${CMAKE_MATCH_6}" STREQUAL "")
        set(exponent "${CMAKE_MATCH_6}")
    endif()
    math(EXPR shift "6 - ${decimals} + ${exponent}")
    if(shift GREATER_EQUAL 0)
        string(REPEAT "0" ${shift} zeros)
        string(APPEND digits "${zeros}")
    else()
        string(LENGTH "${digits}" length)
        math(EXPR keep "${length} + ${shift}")
        if(keep LESS_EQUAL 0)
            set(digits "0")
        else()
            string(SUBSTRING "${digits}" 0 ${keep} digits)
        endif()
    endif()
    # Why not "^0+([0-9])" → "\\1": REGEX REPLACE tries "^" again after each match, so the zero after
    # the first digit went too (0.0204707 read as 2470).
    string(REGEX REPLACE "^0+" "" digits "${digits}")
    if(digits STREQUAL "")
        set(digits "0")
    endif()
    set(${out} "${sign}${digits}" PARENT_SCOPE)
endfunction()

file(STRINGS "${RESULTS}" rows ENCODING UTF-8)
foreach(row IN LISTS rows)
    string(JSON ok GET "${row}" ok)
    string(JSON op GET "${row}" op)
    if(NOT ok)
        message(FATAL_ERROR "Failed ${op}: ${row}")
    endif()
    if(NOT op STREQUAL "capture")
        continue()
    endif()
    string(JSON id GET "${row}" requestId)
    # Each measure by its id: luma_<capture>_<measure>, red_…, detail_…, share_… (share only with "above").
    string(JSON count LENGTH "${row}" result measures)
    math(EXPR last "${count} - 1")
    foreach(i RANGE ${last})
        string(JSON mid GET "${row}" result measures ${i} id)
        string(JSON value GET "${row}" result measures ${i} meanLuma)
        micro(luma_${id}_${mid} "${value}")
        string(JSON value GET "${row}" result measures ${i} meanRgb 0)
        micro(red_${id}_${mid} "${value}")
        string(JSON value GET "${row}" result measures ${i} detail)
        micro(detail_${id}_${mid} "${value}")
        string(JSON value ERROR_VARIABLE noShare GET "${row}" result measures ${i} shareAbove)
        if(NOT noShare)
            micro(share_${id}_${mid} "${value}")
        endif()
    endforeach()
    string(JSON passes_${id} GET "${row}" result render postPasses)
    string(JSON levels_${id} GET "${row}" state optics bloom levels)
    string(JSON blurred_${id} GET "${row}" result render optics blur active)
    string(JSON glass_${id} GET "${row}" result render glassPasses)
endforeach()
foreach(id night-high night-low night-off cabin-high cabin-off day-high day-off)
    if(NOT DEFINED luma_${id}_frame)
        message(FATAL_ERROR "Missing capture ${id}")
    endif()
endforeach()

foreach(id night-high night-low cabin-high day-high)
    math(EXPR expected "2 * ${levels_${id}}")
    if(NOT passes_${id} EQUAL expected)
        message(FATAL_ERROR "${id}: expected ${expected} post passes, drew ${passes_${id}}")
    endif()
endforeach()
foreach(id night-off cabin-off day-off)
    if(NOT passes_${id} EQUAL 1 OR NOT levels_${id} EQUAL 0)
        message(FATAL_ERROR "${id}: with the bloom off only the compose may run")
    endif()
endforeach()
foreach(id blur-on blur-off turn-on turn-off)
    if(NOT DEFINED detail_${id}_centre)
        message(FATAL_ERROR "Missing capture ${id}")
    endif()
endforeach()
if(NOT "${blurred_blur-on}" STREQUAL "ON" OR NOT "${blurred_blur-off}" STREQUAL "OFF")
    message(FATAL_ERROR "The capture must report the blur drawn at 60 km/h (${blurred_blur-on}) and not with it off (${blurred_blur-off})")
endif()
if(NOT "${blurred_turn-on}" STREQUAL "ON" OR NOT "${blurred_turn-off}" STREQUAL "OFF")
    message(FATAL_ERROR "The capture must report the blur drawn in the turn (${blurred_turn-on}) and not with it off (${blurred_turn-off})")
endif()
foreach(id glass-wet glass-dry glass-again-1 glass-again-2 glass-again-3 glass-again-4 film-blur film-sharp)
    if(NOT DEFINED glass_${id})
        message(FATAL_ERROR "Missing capture ${id}")
    endif()
endforeach()
foreach(id glass-wet glass-again-1 glass-again-2 glass-again-3 glass-again-4 film-blur film-sharp)
    if(NOT glass_${id} EQUAL 1)
        message(FATAL_ERROR "${id}: the wet glass from the driver's seat must be drawn, drew ${glass_${id}} passes")
    endif()
endforeach()
if(NOT glass_glass-dry EQUAL 0)
    message(FATAL_ERROR "glass-dry: with フロントガラスの雨粒 off the glass must not be drawn, drew ${glass_glass-dry} passes")
endif()
# Nothing steps between the four: whichever frame-in-flight slot draws it, the same glass looks the
# same. Checked in ctest too, unlike the other pixel measures: it compares four pictures of one state
# from the same GPU with each other, so what that GPU draws (CI's draws less) does not matter. Before the field versions were unique, the slot that had drawn glass-wet at the same version
# drew its field again (no film) in one of them.
foreach(n 2 3 4)
    foreach(mid fan frame)
        if(NOT detail_glass-again-${n}_${mid} EQUAL detail_glass-again-1_${mid} OR
           NOT luma_glass-again-${n}_${mid} EQUAL luma_glass-again-1_${mid})
            message(FATAL_ERROR "glass-again-${n}: the same state drew a different ${mid} (detail ${detail_glass-again-${n}_${mid}} "
                                "against ${detail_glass-again-1_${mid}} millionths): a slot kept another glass's field")
        endif()
    endforeach()
endforeach()
file(STRINGS "${LOG}" ready REGEX "\"event\":\"optics_ready\"")
if(NOT ready)
    message(FATAL_ERROR "The bloom chain was never allocated (optics_ready)")
endif()
if(NOT IMAGE)
    return()
endif()

math(EXPR nightGain "${luma_night-high_frame} - ${luma_night-off_frame}")
math(EXPR lowGain "${luma_night-low_frame} - ${luma_night-off_frame}")
math(EXPR dayGain "${luma_day-high_frame} - ${luma_day-off_frame}")
math(EXPR rearRed "${red_night-high_rear} - ${red_night-off_rear}")
math(EXPR dashChange "${luma_cabin-high_dash} - ${luma_cabin-off_dash}")
math(EXPR cabinGain "${luma_cabin-high_frame} - ${luma_cabin-off_frame}")
message(STATUS "night gain ${nightGain} (low ${lowGain}), day gain ${dayGain}, night share above the knee "
               "${share_night-off_frame}, braking car's back red +${rearRed} (lamps above the knee "
               "${share_night-off_rear}), cabin gain ${cabinGain}, instruments ${dashChange} (millionths)")
if(nightGain LESS 2000 OR nightGain GREATER 50000)
    message(FATAL_ERROR "The night's bloom must add 0.002–0.05 of mean luma, added ${nightGain} millionths")
endif()
if(lowGain LESS 1000 OR lowGain GREATER 50000)
    message(FATAL_ERROR "At 低 the night's bloom must add 0.001–0.05 of mean luma, added ${lowGain} millionths")
endif()
# The rectangle holds the back of the car in the follow view, stopped on the handbrake. 0.15 sits
# between the 0.23 measured when the scale let the Mac's lamps through whole and the 0.09 after.
if(share_night-off_rear LESS 20000)
    message(FATAL_ERROR "The braking car's tail lamps must be lit (2 % of its back above the knee), found ${share_night-off_rear} millionths")
endif()
if(rearRed LESS 20000 OR rearRed GREATER 150000)
    message(FATAL_ERROR "The tail lamps' glow must add 0.02–0.15 of red to the car's back, added ${rearRed} millionths")
endif()
if(dashChange LESS -500 OR dashChange GREATER 500 OR cabinGain LESS 500)
    message(FATAL_ERROR "In the cabin the street must bloom (${cabinGain}) and the instruments stay as they are (${dashChange}) (millionths)")
endif()
if(dayGain LESS -4000 OR dayGain GREATER 4000)
    message(FATAL_ERROR "By day without the sun the bloom must change mean luma by 0.004 at most, changed ${dayGain} millionths")
endif()
if(share_night-off_frame LESS 500 OR share_night-off_frame GREATER 60000)
    message(FATAL_ERROR "At night 0.05–6 % of the picture should reach the knee (display 0.73), found ${share_night-off_frame} millionths")
endif()
math(EXPR edgeSharp "${detail_blur-off_left} * 100")
math(EXPR edgeBlurred "${detail_blur-on_left} * 110")
math(EXPR centreKept "${detail_blur-on_centre} * 100")
math(EXPR centreFloor "${detail_blur-off_centre} * 97")
message(STATUS "blur: left side detail ${detail_blur-on_left} with, ${detail_blur-off_left} without; "
               "centre detail ${detail_blur-on_centre} with, ${detail_blur-off_centre} without (millionths)")
if(edgeSharp LESS edgeBlurred)
    message(FATAL_ERROR "Without the blur the picture's side must hold 1.1 times the detail, held ${detail_blur-off_left} against ${detail_blur-on_left} millionths")
endif()
if(centreKept LESS centreFloor)
    message(FATAL_ERROR "The blur must keep 97 % of the vanishing point's detail, kept ${detail_blur-on_centre} of ${detail_blur-off_centre} millionths")
endif()
math(EXPR turnSharp "${detail_turn-off_centre} * 100")
math(EXPR turnBlurred "${detail_turn-on_centre} * 115")
message(STATUS "turn: centre detail ${detail_turn-on_centre} with, ${detail_turn-off_centre} without (millionths)")
if(turnSharp LESS turnBlurred)
    message(FATAL_ERROR "Turning, the sideways smear must take the vanishing point's detail to 1/1.15 or less, kept ${detail_turn-on_centre} of ${detail_turn-off_centre} millionths")
endif()
# The same tick with the glass's water and without: the drops and fine droplets add detail to the
# glass (measured 0.030 against 0.025) and the cabin's instruments are untouched (no refraction leaks
# past the glass).
math(EXPR glassWet "${detail_glass-wet_glass} * 100")
math(EXPR glassDry "${detail_glass-dry_glass} * 110")
math(EXPR dashLuma "${luma_glass-wet_dash} - ${luma_glass-dry_dash}")
math(EXPR dashDetail "${detail_glass-wet_dash} - ${detail_glass-dry_dash}")
message(STATUS "glass: detail ${detail_glass-wet_glass} wet, ${detail_glass-dry_glass} without the water; instruments "
               "luma ${dashLuma}, detail ${dashDetail} apart (millionths)")
if(glassWet LESS glassDry)
    message(FATAL_ERROR "The water must add a tenth to the glass's detail, gave ${detail_glass-wet_glass} against ${detail_glass-dry_glass} millionths")
endif()
if(dashLuma LESS -50 OR dashLuma GREATER 50 OR dashDetail LESS -50 OR dashDetail GREATER 50)
    message(FATAL_ERROR "The windshield's water must leave the instruments as they are, moved luma ${dashLuma}, detail ${dashDetail} millionths")
endif()
# At 60 km/h in the rain with the wipers on LO, the same tick with the blur and without: the film over
# the swept fans keeps its own softening under the blur. Before, the blur's taps read level 0 and the
# left fan's detail rose from 0.019 to 0.031.
foreach(mid fan leftFan)
    math(EXPR filmBlurred "${detail_film-blur_${mid}} * 100")
    math(EXPR filmSharp "${detail_film-sharp_${mid}} * 103")
    message(STATUS "film ${mid}: detail ${detail_film-blur_${mid}} with the blur, ${detail_film-sharp_${mid}} without (millionths)")
    if(filmBlurred GREATER filmSharp)
        message(FATAL_ERROR "The blur must not sharpen the wiper's film (${mid}): ${detail_film-blur_${mid}} against ${detail_film-sharp_${mid}} millionths")
    endif()
endforeach()
