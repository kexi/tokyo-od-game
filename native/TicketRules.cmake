# 交通切符（src/game/ticketForm.ts）: the 14 rows of 反則行為の種別 with the kinds each ticks (TICKET_ROWS),
# the form's printed words and fill-in patterns (TICKET_TEXT), the made-up entries of the fields the game
# has no value for (TICKET_DEFAULTS) and the 法定速度 an unknown limit is read as (TICKET_STATUTORY_KMH);
# and from style.css's 切符 section the paper's, the print's and the ink's colours and the sizes the form
# is laid out with. Read at configure time like the other rules: lint-mac only configures, and clang-tidy
# needs the header to exist. Why ticketForm.ts keeps them as tables rather than in its HTML template: a
# regex over the template's markup would break on any change of a tag around the words.
read_rules(ticketTs game/ticketForm)
set(ticketCssPath "${ROOT}/src/style.css")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${ticketCssPath}")
file(READ "${ticketCssPath}" ticketCss)

# The body of `export const <name> = <open> … <close> as const;` in ticketForm.ts.
function(ticket_table out name open close)
    string(FIND "${ticketTs}" "export const ${name} = ${open}" at)
    if(at LESS 0)
        message(FATAL_ERROR "Cannot find ${name} in ticketForm.ts")
    endif()
    string(SUBSTRING "${ticketTs}" ${at} -1 block)
    string(FIND "${block}" "\n${close} as const;" end)
    if(end LESS 0)
        message(FATAL_ERROR "Cannot find the end of ${name} in ticketForm.ts")
    endif()
    # With the newline before the close kept, so the last entry ends as every other does.
    math(EXPR end "${end} + 1")
    string(SUBSTRING "${block}" 0 ${end} block)
    set(${out} "${block}" PARENT_SCOPE)
endfunction()
# A string field `key: "…"` of a row object (any spacing oxfmt gives it); empty when the row has none.
function(ticket_field out row key)
    string(REGEX MATCH "[ \n{]${key}:[ \n]*\"([^\"\\\\]*)\"" found "${row}")
    if(found)
        set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
    else()
        set(${out} "" PARENT_SCOPE)
    endif()
endfunction()
# A string of TICKET_TEXT or TICKET_DEFAULTS: `\n  key: "…",` with the value on the key's line or, folded by
# oxfmt, on the next.
function(ticket_string out block key what)
    string(REGEX MATCH "\n  ${key}:[ \n]+\"([^\"\\\\]*)\",\n" found "${block}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read ${what}.${key} from ticketForm.ts")
    endif()
    set(${out} "${CMAKE_MATCH_1}" PARENT_SCOPE)
endfunction()

set(ticketHeader "#pragma once\n#include <span>\n#include <string_view>\n\nnamespace tokyo::ticket {\n")

# TICKET_ROWS: one `{ … }` object a row (no braces nest inside one; comments lie between them).
ticket_table(ticket_rows TICKET_ROWS "[" "]")
string(REGEX MATCHALL "[{][^{}]*[}]" ticket_objects "${ticket_rows}")
list(LENGTH ticket_objects ticket_count)
if(NOT ticket_count EQUAL 14)
    message(FATAL_ERROR "TICKET_ROWS has ${ticket_count} rows, not the form's 14")
endif()
string(APPEND ticketHeader "// ticketForm.ts TICKET_ROWS: a row ticks the records of its kinds; the one with none (その他) the kinds\n")
string(APPEND ticketHeader "// no row lists. soleLabel names the row when every record it ticks is soleKind.\n")
string(APPEND ticketHeader "struct Row {\n    std::string_view id, code, label, article;\n    std::span<const std::string_view> kinds;\n")
string(APPEND ticketHeader "    std::string_view soleKind, soleLabel;\n};\n")
set(ticket_rowList "")
set(ticket_allKinds "")
set(ticket_ids "")
set(ticket_open 0)
set(i 0)
foreach(row IN LISTS ticket_objects)
    foreach(key id code label article soleKind soleLabel)
        ticket_field(${key} "${row}" ${key})
    endforeach()
    if(id STREQUAL "" OR code STREQUAL "" OR label STREQUAL "" OR article STREQUAL "")
        message(FATAL_ERROR "A row of TICKET_ROWS lacks its id, code, label or article: ${row}")
    endif()
    if(id IN_LIST ticket_ids)
        message(FATAL_ERROR "TICKET_ROWS has the row ${id} twice")
    endif()
    list(APPEND ticket_ids "${id}")
    string(REGEX MATCH "kinds:[ \n]*[[]([^]]*)[]]" found "${row}")
    if(NOT found)
        message(FATAL_ERROR "The row ${id} of TICKET_ROWS has no kinds")
    endif()
    string(REGEX MATCHALL "\"([A-Za-z0-9]+)\"" quoted "${CMAKE_MATCH_1}")
    set(kinds "")
    foreach(q IN LISTS quoted)
        string(REPLACE "\"" "" kind "${q}")
        if(kind IN_LIST ticket_allKinds)
            message(FATAL_ERROR "The kind ${kind} is in two rows of TICKET_ROWS")
        endif()
        list(APPEND ticket_allKinds "${kind}")
        string(APPEND kinds "\"${kind}\", ")
    endforeach()
    if(kinds STREQUAL "")
        math(EXPR ticket_open "${ticket_open} + 1")
        set(span "{}")
    else()
        string(APPEND ticketHeader "inline constexpr std::string_view row${i}Kinds[] = {${kinds}};\n")
        set(span "row${i}Kinds")
    endif()
    string(APPEND ticket_rowList "    {\"${id}\", \"${code}\", \"${label}\", \"${article}\", ${span}, \"${soleKind}\", \"${soleLabel}\"},\n")
    math(EXPR i "${i} + 1")
endforeach()
if(NOT ticket_open EQUAL 1)
    message(FATAL_ERROR "TICKET_ROWS must have one row with no kinds (その他), not ${ticket_open}")
endif()
string(APPEND ticketHeader "inline constexpr Row rows[] = {\n${ticket_rowList}};\n")

string(APPEND ticketHeader "// ticketForm.ts TICKET_TEXT: the form's printed words; {name} is filled in.\nnamespace text {\n")
ticket_table(ticket_text TICKET_TEXT "{" "}")
foreach(key formNumberBlue formNumberRed titleBlue titleRed subtitleBlue subtitleRed numberLabel number markBlue
        markRed badgeBlue badgeRed nameLabel birthLabel domicileLabel addressLabel occupationLabel
        licenseNumberLabel licenseTypeLabel licenseExpiryLabel vehicleTypeLabel plateLabel modelLabel clockLabel
        placeLabel clockAbout kindsHeading kindsNote checked unchecked speedMeasured speedPosted speedStatutory
        detailHeading columnName columnArticle columnPoints columnFineBlue columnFineRed points yen fineCriminal
        total totalCriminal statementTitle statementNote statementText signLabel fingerprint appearPlaceLabel
        appearDateLabel noticeDateLabel stationLabel officerLabel seal redTag redFormNumber redSlipTitle
        redWarning redPlaceLabel redDateLabel redDate redGuideLabel redGuide blueTag blueFormNumber
        blueSlipTitle amountLabel deadlineLabel agentLabel agent barcodeLabel barcode barcodeNumber
        instructionLabel instruction)
    ticket_string(value "${ticket_text}" ${key} TICKET_TEXT)
    string(APPEND ticketHeader "inline constexpr char ${key}[] = R\"t(${value})t\";\n")
endforeach()
string(APPEND ticketHeader "} // namespace text\n")

string(APPEND ticketHeader "// ticketForm.ts TICKET_DEFAULTS: the made-up entries of the fields the game has no value for.\nnamespace defaults {\n")
ticket_table(ticket_defaults TICKET_DEFAULTS "{" "}")
foreach(key place clock noticeDate driverDomicile driverName driverBirth driverAddress driverOccupation licenseNumber
        licenseType licenseExpiry vehicleType plateNumber vehicleModel officerStation officerRank officerName
        appearanceDate appearancePlaceBlue appearancePlaceRed paymentDeadline)
    ticket_string(value "${ticket_defaults}" ${key} TICKET_DEFAULTS)
    string(APPEND ticketHeader "inline constexpr char ${key}[] = R\"t(${value})t\";\n")
endforeach()
string(APPEND ticketHeader "} // namespace defaults\n")

string(REGEX MATCH "\nexport const TICKET_STATUTORY_KMH = ([0-9]+);" found "${ticketTs}")
if(NOT found)
    message(FATAL_ERROR "Cannot read TICKET_STATUTORY_KMH from ticketForm.ts")
endif()
string(APPEND ticketHeader "// ticketForm.ts TICKET_STATUTORY_KMH: the 法定速度 a speeding with no known limit is measured against.\n")
string(APPEND ticketHeader "inline constexpr int statutoryKmh = ${CMAKE_MATCH_1};\n")

# A rule block of style.css from `\n<selector> {` to its first closing brace.
function(ticket_rule out selector)
    string(FIND "${ticketCss}" "\n${selector} {" at)
    if(at LESS 0)
        message(FATAL_ERROR "Cannot find ${selector} in style.css")
    endif()
    string(SUBSTRING "${ticketCss}" ${at} -1 block)
    string(FIND "${block}" "}" close)
    string(SUBSTRING "${block}" 0 ${close} block)
    set(${out} "${block}" PARENT_SCOPE)
endfunction()
# A colour of a rule, `\n  <property>: … #rrggbb` (six digits, so neither a short nor an alpha colour passes).
function(ticket_colour name selector property)
    ticket_rule(block "${selector}")
    set(hex "[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]")
    string(REGEX MATCH "\n  ${property}: [^;\n]*#(${hex})[;) ]" found "${block}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${property} colour of ${selector} from style.css")
    endif()
    string(APPEND ticketHeader "inline constexpr unsigned ${name} = 0x${CMAKE_MATCH_1};\n")
    set(ticketHeader "${ticketHeader}" PARENT_SCOPE)
endfunction()
# A length of a rule in px or %: `\n  <property>: <n><unit>;`.
function(ticket_size name selector property unit)
    ticket_rule(block "${selector}")
    string(REGEX MATCH "\n  ${property}: ([0-9.]+)${unit};" found "${block}")
    if(NOT found)
        message(FATAL_ERROR "Cannot read the ${property} of ${selector} from style.css")
    endif()
    string(APPEND ticketHeader "inline constexpr float ${name} = float(${CMAKE_MATCH_1});\n")
    set(ticketHeader "${ticketHeader}" PARENT_SCOPE)
endfunction()

string(APPEND ticketHeader "// style.css's 切符 section: colours, then sizes in CSS px (the HUD's logical units) and widths in %.\nnamespace style {\n")
ticket_colour(note "#ticket-dialog #ticket-note" color)
ticket_colour(paperBlue ".ticket-blue" background)
ticket_colour(edgeBlue ".ticket-blue" border)
ticket_colour(printBlue ".ticket-blue" color)
ticket_colour(paperRed ".ticket-red" background)
ticket_colour(edgeRed ".ticket-red" border)
ticket_colour(printRed ".ticket-red" color)
ticket_colour(handBlue ".ticket-document .handwritten" color)
ticket_colour(handRed ".ticket-red .handwritten" color)
ticket_colour(badgeBlue ".badge-blue" background)
ticket_colour(badgeRed ".badge-red" background)
ticket_colour(checkedRed ".chk-item.item-checked" color)
ticket_colour(checkedBlue ".ticket-blue .chk-item.item-checked" color)
ticket_colour(seal ".officer-seal" border)
ticket_colour(fingerprint ".stamp-fingerprint" border)
ticket_colour(amountBlue ".slip-cell .slip-amount" color)
ticket_colour(amountRed ".ticket-red .slip-cell .slip-amount" color)
ticket_colour(warning ".slip-warn" color)
foreach(entry
        "formNumber;.t-form-no" "formSub;.t-form-sub" "numberLabel;.t-code-lbl" "number;.t-code-val"
        "badge;.t-badge" "title;.t-main-title" "cell;.t-cell" "label;.t-cell.lbl" "section;.t-section-hdr"
        "sectionNote;.hdr-sub-note" "check;.t-chk-grid" "checkCode;.chk-code" "checkBox;.chk-box"
        "checkArticle;.chk-art" "checkNote;.highlight-text" "detail;.t-detail-tbl" "detailHead;.t-detail-tbl th"
        "statementHead;.statement-hdr" "statementNote;.statement-note" "statementText;.statement-text"
        "signLabel;.sign-lbl" "sign;.sign-val" "fingerprintGuide;.fingerprint-guide" "officerRow;.officer-sub-row"
        "officerValue;.officer-val" "officerMeta;.officer-meta" "officerName;.officer-name" "sealText;.seal-inner"
        "perforation;.slip-perforation" "slipTag;.slip-tag" "slipFormNumber;.slip-form-no" "slipTitle;.slip-title"
        "slip;.slip-body" "slipLabel;.slip-cell .c-lbl" "amount;.slip-cell .slip-amount" "barcode;.dummy-barcode"
        "barcodeNumber;.barcode-num" "warningSize;.slip-warn" "slipText;.slip-desc-text")
    list(GET entry 0 name)
    list(GET entry 1 selector)
    ticket_size(${name}Px "${selector}" font-size px)
endforeach()
ticket_size(rowMinPx ".t-row" min-height px)
ticket_size(statementMinPx ".t-row-statement-officer" min-height px)
ticket_size(sealPx ".officer-seal" width px)
ticket_size(fingerprintWPx ".stamp-fingerprint" width px)
ticket_size(fingerprintHPx ".stamp-fingerprint" height px)
ticket_size(titleTrackingEm ".t-main-title" letter-spacing em)
foreach(entry "label;.col-lbl" "labelSmall;.col-lbl-sm" "name;.col-name" "birth;.col-birth" "address;.col-addr"
        "licenseNumber;.col-lic-no" "licenseType;.col-lic-type" "vehicleType;.col-veh-type" "plate;.col-veh-plate"
        "clock;.col-clock" "statement;.t-col-statement" "officer;.t-col-officer")
    list(GET entry 0 name)
    list(GET entry 1 selector)
    ticket_size(${name}Pc "${selector}" width %)
endforeach()
foreach(entry "columnName;.t-detail-tbl .th-name" "columnArticle;.t-detail-tbl .th-art"
        "columnPoints;.t-detail-tbl .th-pts" "columnFine;.t-detail-tbl .th-fine")
    list(GET entry 0 name)
    list(GET entry 1 selector)
    ticket_size(${name}Pc "${selector}" width %)
endforeach()
string(APPEND ticketHeader "} // namespace style\n")

string(APPEND ticketHeader "} // namespace tokyo::ticket\n")
file(WRITE "${CMAKE_BINARY_DIR}/TicketRules.in" "${ticketHeader}")
configure_file("${CMAKE_BINARY_DIR}/TicketRules.in" "${CMAKE_BINARY_DIR}/TicketRules.hpp" COPYONLY)
