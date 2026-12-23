#include "TicketForm.hpp"
#include "Licence.hpp"
#include "Stamp.hpp"
#include "TicketArt.hpp"
#include "TicketRules.hpp"
#include <algorithm>
#include <cmath>

namespace tokyo {
namespace st = ticket::style;
namespace tx = ticket::text;
namespace {
// Math.round: halves up, -2.5 to -2 as well.
int jsRound(float value) {
    return int(std::floor(value + .5f));
}
string yen(int amount) {
    return fill(tx::yen, {{"amount", grouped(amount)}});
}
// FNV-1a over the records' keys: a number of six digits that is the same for the same records.
int ticketSerial(std::span<const Ticket> records) {
    uint32_t hash = 2166136261u;
    for (const auto& t : records) {
        for (const char c : t.key) {
            hash ^= uint8_t(c);
            hash *= 16777619u;
        }
        hash ^= uint8_t('|');
        hash *= 16777619u;
    }
    return 100000 + int(hash % 900000u);
}
} // namespace
std::string_view rowCode(std::string_view kind) {
    std::string_view open;
    for (const auto& row : ticket::rows) {
        if (row.kinds.empty())
            open = row.code;
        for (const auto listed : row.kinds)
            if (listed == kind)
                return row.code;
    }
    return open;
}
bool ticketable(const Ticket& record) {
    const bool caught = record.status == Ticket::Status::Caught;
    const bool ownerOrder = record.by == Ticket::Detector::Parking && record.points == 0;
    return caught && !ownerOrder;
}
TicketSheet buildTicket(std::span<const Ticket> records) {
    TicketSheet sheet;
    if (records.empty())
        return sheet;
    sheet.red = std::any_of(records.begin(), records.end(), [](const Ticket& t) { return t.criminal; });
    int fines = 0;
    for (const auto& t : records) {
        sheet.totalPoints += t.points;
        fines += t.fine;
    }
    if (!sheet.red)
        sheet.totalFine = fines;
    const auto& first = records.front();
    sheet.clock = first.clock.empty() ? string(ticket::defaults::clock) : first.clock;
    sheet.place = first.place.empty() ? string(ticket::defaults::place) : first.place;
    // violationClock.split(" ")[0]: the whole clock when it has no space.
    sheet.noticeDate = sheet.clock.substr(0, sheet.clock.find(' '));
    sheet.appearancePlace =
        sheet.red ? ticket::defaults::appearancePlaceRed : ticket::defaults::appearancePlaceBlue;
    sheet.number = fill(tx::number, {{"mark", sheet.red ? tx::markRed : tx::markBlue},
                                     {"num", std::to_string(ticketSerial(records))}});
    // The first 速度超過's speed against its limit, or the 法定速度 when none is known (limit 0).
    string speedNote;
    const auto speeding = std::find_if(records.begin(), records.end(),
                                       [](const Ticket& t) { return lawKey(t.kind) == "speed"; });
    if (speeding != records.end()) {
        const bool posted = speeding->limit > 0;
        const int base = posted ? speeding->limit : ticket::statutoryKmh;
        const string limit = posted ? fill(tx::speedPosted, {{"limit", std::to_string(speeding->limit)}})
                                    : string(tx::speedStatutory);
        speedNote =
            fill(tx::speedMeasured, {{"kmh", std::to_string(jsRound(speeding->speedKmh))},
                                     {"limit", limit},
                                     {"over", std::to_string(jsRound(speeding->speedKmh - float(base)))}});
    }
    for (const auto& row : ticket::rows) {
        int matched = 0, sole = 0;
        for (const auto& t : records) {
            const auto kind = lawKey(t.kind);
            if (rowCode(kind) != row.code)
                continue;
            ++matched;
            sole += !row.soleKind.empty() && kind == row.soleKind;
        }
        const bool checked = matched > 0;
        const bool soleOnly = checked && sole == matched;
        TicketSheet::Row line{string(row.code), string(soleOnly ? row.soleLabel : row.label),
                              string(row.article), checked, ""};
        const bool speedRow = checked && row.id == "speed";
        if (speedRow)
            line.note = speedNote;
        sheet.rows.push_back(std::move(line));
    }
    for (const auto& t : records) {
        const bool described = !t.detail.empty();
        TicketSheet::Item item{t.name + (described ? "（" + t.detail + "）" : ""), t.article, t.points, {}};
        if (!t.criminal)
            item.fine = t.fine;
        sheet.items.push_back(std::move(item));
    }
    return sheet;
}

namespace {
// The form laid out in CSS px from the top of the paper. Drawn twice: without a canvas to learn the paper's
// height, then on one of that height. The colours, type sizes and column widths are style.css's
// (TicketRules.hpp); the paddings and rules between them are set here. Why not read those too: they are
// the gaps of a flex layout the Mac does not have, and reading each would not keep the two alike any
// better than the sizes they sit between.
struct Form {
    const TicketSheet& sheet;
    Canvas* paint;
    unsigned print, hand, checked, badge, amount;
    float y = 0;
    vector<float> parts;
    // Where the ruled table ends, learnt by the measuring pass: its ground (.t-grid-container's white at
    // 50 %) is laid before the rows are drawn over it.
    float gridBottom = 0;
    static constexpr float padX = st::documentPadXPx, padY = st::documentPadYPx, frame = st::edgePx;
    static constexpr float x0 = padX + frame, inner = ticketPaperWidth - 2 * x0;

    void text(const string& value, float x, float baseline, float size, unsigned colour,
              Font font = Font::Normal, Align align = Start, float maxWidth = 0, float opacity = 1,
              float tracking = 0) {
        if (paint)
            paint->text(value, x, baseline, size, colour, font, align, maxWidth, opacity, tracking);
    }
    void rect(Rect r, unsigned colour, float opacity) {
        if (paint)
            paint->rect(r, colour, opacity);
    }
    void border(Rect r, unsigned colour, float width, float opacity = 1) {
        if (paint)
            paint->border(r, colour, opacity, width);
    }
    void line(Point a, Point b, unsigned colour, float width, float opacity = 1) {
        if (paint)
            paint->line(a, b, colour, width, opacity);
    }
    // A dotted or dashed rule: `dash` long pieces `gap` apart.
    void dashes(float x, float yy, float length, float dash, float gap, unsigned colour, float width,
                float opacity) {
        if (!paint)
            return;
        vector<std::pair<Point, Point>> pieces;
        const int count = int(std::ceil(length / (dash + gap)));
        for (int i = 0; i < count; ++i) {
            const float at = x + float(i) * (dash + gap);
            pieces.push_back({{at, yy}, {std::min(at + dash, x + length), yy}});
        }
        paint->lines(pieces, colour, width, opacity);
    }
    // A baseline that centres a line of `size` in a box from `top` `height` high.
    static float middle(float top, float height, float size) { return top + height / 2 + size * .36f; }
    // `value` broken to `width` at `size`; one line at least, so an empty value keeps its row.
    static vector<string> wrap(const string& value, float width, float size, Font font) {
        auto lines = Canvas::breakLines(value, width, size, font);
        if (lines.empty())
            lines.emplace_back();
        return lines;
    }
    // The paper's head: 様式番号 and 副題, 告知番号, the 青切符 / 赤切符 badge and the title over a 2 px
    // rule.
    void head() {
        parts.push_back(0);
        const float top = padY + frame;
        text(sheet.red ? tx::formNumberRed : tx::formNumberBlue, x0, top + st::formNumberPx, st::formNumberPx,
             print, Font::Normal, Start, 0, .85f);
        text(sheet.red ? tx::subtitleRed : tx::subtitleBlue, x0, top + st::formNumberPx + 3 + st::formSubPx,
             st::formSubPx, print, Font::Strong);
        // Right to left: the badge, then the number's box beside it.
        const string badgeText = sheet.red ? tx::badgeRed : tx::badgeBlue;
        const float badgeW = Canvas::textWidth(badgeText, st::badgePx, Font::Strong) + 16;
        const Rect badgeBox{x0 + inner - badgeW, top + 2, badgeW, st::badgePx + 8};
        if (paint)
            paint->rect(badgeBox, badge, 1, 3);
        text(badgeText, badgeBox.midX(), middle(badgeBox.y, badgeBox.h, st::badgePx), st::badgePx, 0xffffff,
             Font::Strong, Middle);
        const float labelW = Canvas::textWidth(tx::numberLabel, st::numberLabelPx, Font::Strong);
        const float numberW = Canvas::textWidth(sheet.number, st::numberPx, Font::Hand);
        const Rect box{badgeBox.x - 8 - (labelW + numberW + 22), top, labelW + numberW + 22,
                       st::numberPx + 10};
        rect(box, 0xffffff, .5f);
        border(box, print, 1);
        text(tx::numberLabel, box.x + 8, middle(box.y, box.h, st::numberLabelPx), st::numberLabelPx, print,
             Font::Strong);
        text(sheet.number, box.x + 14 + labelW, middle(box.y, box.h, st::numberPx), st::numberPx, hand,
             Font::Hand);
        const float titleTop = top + std::max(box.h, st::formNumberPx + st::formSubPx + 6) + 8;
        const string title = sheet.red ? tx::titleRed : tx::titleBlue;
        // letter-spacing with text-indent of the same: the tracking after the last letter is balanced.
        const float tracking = st::titlePx * st::titleTrackingEm;
        text(title, x0 + inner / 2 + tracking / 2, titleTop + st::titlePx, st::titlePx, print, Font::Strong,
             Middle, 0, 1, tracking);
        y = titleTop + st::titlePx + 8;
        line({x0, y}, {x0 + inner, y}, print, 2);
        y += 9;
    }
    // A row of the ruled table: label cells (percent widths of the table) and handwritten values, the last
    // value taking the rest.
    struct Cell {
        string text;
        float percent = 0;
        bool label = false;
    };
    void ruled(std::initializer_list<Cell> cells, float left, float width) {
        const float height = st::rowMinPx;
        float x = left;
        const auto* last = std::prev(cells.end());
        for (const auto* c = cells.begin(); c != cells.end(); ++c) {
            const float cw = c == last ? left + width - x : width * c->percent / 100;
            const Rect r{x, y, cw, height};
            if (c->label) {
                rect(r, 0x000000, .06f);
                text(c->text, r.midX(), middle(r.y, r.h, st::labelPx), st::labelPx, print, Font::Strong,
                     Middle, r.w - 8);
            } else {
                rect(r, 0xffffff, .2f);
                text(c->text, r.x + 6, middle(r.y, r.h, st::cellPx), st::cellPx, hand, Font::Hand, Start,
                     r.w - 12);
            }
            if (c != last)
                line({x + cw, y}, {x + cw, y + height}, print, 1);
            x += cw;
        }
        y += height;
        line({left, y}, {left + width, y}, print, 1);
    }
    void section(const string& heading, const string& note, float left, float width) {
        const float height = st::sectionPx + 9;
        rect({left, y, width, height}, 0x000000, .09f);
        text(heading, left + 8, middle(y, height, st::sectionPx), st::sectionPx, print, Font::Strong);
        if (!note.empty())
            text(note, left + width - 8, middle(y, height, st::sectionNotePx), st::sectionNotePx, print,
                 Font::Normal, End, 0, .8f);
        y += height;
        line({left, y}, {left + width, y}, print, 1);
    }
    // 反則行為の種別: three columns, each row's code, box, name and article; the ticked ones bold in the
    // colour style.css gives them, the rest at 65 %.
    void kinds(float left, float width) {
        parts.push_back(y);
        section(tx::kindsHeading, tx::kindsNote, left, width);
        const float padIn = 8, gapX = 8, rowH = st::checkPx * 1.35f + 3;
        const float columnW = (width - 2 * padIn - 2 * gapX) / 3;
        const float top = y;
        const int count = int(sheet.rows.size());
        const int lines = (count + 2) / 3;
        // Where each line of three begins: a line with a speed beside its 速度超過 takes a second line for
        // it.
        vector<float> starts(size_t(lines) + 1, top + 5);
        for (int line = 0; line < lines; ++line) {
            bool noted = false;
            for (int i = line * 3; i < std::min(count, line * 3 + 3); ++i)
                noted = noted || !sheet.rows[size_t(i)].note.empty();
            starts[size_t(line) + 1] = starts[size_t(line)] + rowH * (noted ? 2 : 1);
        }
        const float bottom = starts.back() + 5;
        rect({left, top, width, bottom - top}, 0xffffff, .35f);
        for (int i = 0; i < count; ++i) {
            const auto& row = sheet.rows[size_t(i)];
            const float x = left + padIn + float(i % 3) * (columnW + gapX);
            const float base = starts[size_t(i / 3)] + rowH / 2 + st::checkPx * .36f;
            const float opacity = row.checked ? 1 : st::uncheckedOpacity;
            const unsigned colour = row.checked ? checked : print;
            float at = x;
            text(row.code, at, base, st::checkCodePx, colour, Font::Mono, Start, 0, opacity * .7f);
            at += Canvas::textWidth(row.code, st::checkCodePx, Font::Mono) + 4;
            // The box drawn, not set as ☑ / □: the Hiragino faces may not carry them, and a substitute face
            // would change the box's size from row to row.
            const float side = st::checkBoxPx * .78f;
            const Rect box{at, base - side * .9f, side, side};
            if (paint) {
                paint->border(box, colour, opacity, 1);
                if (row.checked) {
                    const Point a{box.x + side * .2f, box.y + side * .52f},
                        b{box.x + side * .42f, box.y + side * .76f},
                        c{box.x + side * .82f, box.y + side * .2f};
                    paint->line(a, b, colour, 1.6f, opacity);
                    paint->line(b, c, colour, 1.6f, opacity);
                }
            }
            at += side + 4;
            const float labelX = at;
            const Font font = row.checked ? Font::Strong : Font::Normal;
            text(row.label, at, base, st::checkPx, colour, font, Start, 0, opacity);
            at += Canvas::textWidth(row.label, st::checkPx, font) + 4;
            const string article = "(" + row.article + ")";
            text(article, at, base, st::checkArticlePx, colour, font, Start, 0, opacity * .85f);
            // The speed on a line of its own under the row's name. Why not beside it as the Web's nowrap
            // span: there it runs over the next column's code and box, and narrowed to the column it is
            // unreadable.
            const bool noted = !row.note.empty();
            if (noted)
                text("[" + row.note + "]", labelX, base + rowH, st::checkNotePx, hand, Font::Hand, Start,
                     x + columnW - labelX);
        }
        y = bottom;
        line({left, y}, {left + width, y}, print, 1);
    }
    // 現認・告知された具体的違反事実及び適用条文: one line a record and the total.
    void details(float left, float width) {
        parts.push_back(y);
        section(tx::detailHeading, "", left, width);
        const float widths[] = {st::columnNamePc, st::columnArticlePc, st::columnPointsPc, st::columnFinePc};
        float edges[5] = {left};
        for (int i = 0; i < 4; ++i)
            edges[i + 1] = edges[i] + width * widths[i] / 100;
        edges[4] = left + width;
        const auto verticals = [&](float from, float to) {
            for (int i = 1; i < 4; ++i)
                line({edges[i], from}, {edges[i], to}, print, 1);
        };
        // The header row.
        const float headH = st::detailHeadPx + 10;
        rect({left, y, width, headH}, 0x000000, .07f);
        const string columns[] = {tx::columnName, tx::columnArticle, tx::columnPoints,
                                  sheet.red ? tx::columnFineRed : tx::columnFineBlue};
        for (int i = 0; i < 4; ++i)
            text(columns[i], (edges[i] + edges[i + 1]) / 2, middle(y, headH, st::detailHeadPx),
                 st::detailHeadPx, print, Font::Strong, Middle, edges[i + 1] - edges[i] - 8);
        verticals(y, y + headH);
        y += headH;
        line({left, y}, {left + width, y}, print, 1);
        const float lineH = st::detailPx * 1.35f;
        for (const auto& item : sheet.items) {
            const auto names = wrap(item.name, edges[1] - edges[0] - 12, st::detailPx, Font::Hand);
            const auto articles = wrap(item.article, edges[2] - edges[1] - 12, st::detailPx, Font::Normal);
            const float rows = float(std::max(names.size(), articles.size()));
            const float height = rows * lineH + 8;
            rect({left, y, width, height}, 0xffffff, .35f);
            for (size_t i = 0; i < names.size(); ++i)
                text(names[i], edges[0] + 6, y + 4 + float(i) * lineH + st::detailPx, st::detailPx, hand,
                     Font::Hand);
            for (size_t i = 0; i < articles.size(); ++i)
                text(articles[i], edges[1] + 6, y + 4 + float(i) * lineH + st::detailPx, st::detailPx, print);
            const float base = y + 4 + st::detailPx;
            text(fill(tx::points, {{"points", std::to_string(item.points)}}), edges[3] - 6, base,
                 st::detailPx, hand, Font::Hand, End);
            text(item.fine ? yen(*item.fine) : string(tx::fineCriminal), edges[4] - 6, base, st::detailPx,
                 hand, Font::Hand, End, edges[4] - edges[3] - 12);
            verticals(y, y + height);
            y += height;
            line({left, y}, {left + width, y}, print, 1);
        }
        // tfoot: 合計 across the first two columns, then the points and the fine in bold.
        const float footH = lineH + 8;
        rect({left, y, width, footH}, 0x000000, .05f);
        const float base = middle(y, footH, st::detailPx);
        text(tx::total, edges[2] - 12, base, st::detailPx, print, Font::Strong, End);
        text(fill(tx::points, {{"points", std::to_string(sheet.totalPoints)}}), edges[3] - 6, base,
             st::detailPx, hand, Font::Strong, End);
        text(sheet.totalFine ? yen(*sheet.totalFine) : string(tx::totalCriminal), edges[4] - 6, base,
             st::detailPx, hand, Font::Strong, End, edges[4] - edges[3] - 12);
        line({edges[2], y}, {edges[2], y + footH}, print, 1);
        line({edges[3], y}, {edges[3], y + footH}, print, 1);
        y += footH;
        line({left, y}, {left + width, y}, print, 1);
    }
    // 供述書 on the left and the 出頭 and the officer with his 角印 on the right.
    void statement(float left, float width) {
        parts.push_back(y);
        const float top = y, height = std::max(st::statementMinPx, 104.f);
        const float leftW = width * st::statementPc / 100, rightX = left + leftW,
                    rightW = left + width - rightX;
        rect({left, top, leftW, height}, 0xffffff, .25f);
        rect({rightX, top, rightW, height}, 0xffffff, .3f);
        line({rightX, top}, {rightX, top + height}, print, 1);
        const float headH = st::statementHeadPx + 6;
        rect({left, top, leftW, headH}, 0x000000, .06f);
        text(tx::statementTitle, left + 6, middle(top, headH, st::statementHeadPx), st::statementHeadPx,
             print, Font::Strong);
        text(tx::statementNote, rightX - 6, middle(top, headH, st::statementNotePx), st::statementNotePx,
             print, Font::Normal, End, leftW * .62f, .85f);
        dashes(left, top + headH, leftW, 1.5f, 2, print, 1, 1);
        text(tx::statementText, left + 8, top + headH + 8 + st::statementTextPx, st::statementTextPx, print,
             Font::Normal, Start, leftW - 16, .9f);
        // The signature row along the bottom, a dashed rule above it.
        const float signTop = top + height - 40;
        dashes(left + 8, signTop, leftW - 16, 3, 3, 0x000000, 1, .2f);
        const float signBase = signTop + 24;
        text(tx::signLabel, left + 8, signBase, st::signLabelPx, print, Font::Strong);
        const float nameX = left + 14 + Canvas::textWidth(tx::signLabel, st::signLabelPx, Font::Strong);
        text(ticket::defaults::driverName, nameX, signBase, st::signPx, hand, Font::Hand, Start, leftW * .5f);
        // The 指印's oval, faintly inked from its middle (.stamp-fingerprint's radial-gradient).
        const Rect finger{rightX - 8 - st::fingerprintWPx, signTop + 5, st::fingerprintWPx,
                          st::fingerprintHPx};
        text(tx::fingerprint, finger.x - 4, signBase - 2, st::fingerprintGuidePx, print, Font::Normal, End, 0,
             .75f);
        if (paint) {
            paint->glow({finger.midX(), finger.midY()}, finger.w * .5f, st::fingerprint, .18f);
            const auto oval =
                CGPathCreateWithEllipseInRect(CGRectMake(finger.x, finger.y, finger.w, finger.h), nullptr);
            paint->strokePath(oval, st::fingerprint, 1);
            CGPathRelease(oval);
        }
        // The officer's column.
        const float x = rightX + 8, w = rightW - 16;
        float row = top + 4;
        const auto subRow = [&](const char* label, const string& value) {
            const float base = row + st::officerValuePx + 2;
            text(label, x, base, st::officerRowPx, print, Font::Strong);
            const float valueX = x + 4 + Canvas::textWidth(label, st::officerRowPx, Font::Strong);
            text(value, valueX, base, st::officerValuePx, hand, Font::Hand, Start, x + w - valueX);
            row += st::officerValuePx + 8;
            dashes(x, row - 2, w, 1.5f, 2, 0x000000, 1, .15f);
        };
        subRow(tx::appearPlaceLabel, sheet.appearancePlace);
        subRow(tx::appearDateLabel, ticket::defaults::appearanceDate);
        const float metaLine = st::officerMetaPx * 1.45f;
        float base = row + 6 + st::officerMetaPx;
        text(tx::noticeDateLabel, x, base, st::officerMetaPx, print);
        text(sheet.noticeDate,
             x + 4 + Canvas::textWidth(tx::noticeDateLabel, st::officerMetaPx, Font::Normal), base,
             st::officerMetaPx, hand, Font::Hand);
        base += metaLine;
        text(string(tx::stationLabel) + " " + ticket::defaults::officerStation, x, base, st::officerMetaPx,
             print);
        base += metaLine;
        const string officer = string(tx::officerLabel) + " " + ticket::defaults::officerRank + " ";
        text(officer, x, base, st::officerMetaPx, print);
        text(ticket::defaults::officerName, x + Canvas::textWidth(officer, st::officerMetaPx, Font::Normal),
             base, st::officerNamePx, hand, Font::Hand);
        // The 角印: the name over 之印 in 明朝, turned -4°, at 90 %.
        const float seal = st::sealPx;
        const Point centre{x + w - seal / 2 - 2, base - st::officerMetaPx - seal / 2 + 10};
        if (paint) {
            paint->save();
            paint->translate(centre.x, centre.z);
            paint->rotate(-4 * 3.14159265f / 180);
            const Rect r{-seal / 2, -seal / 2, seal, seal};
            paint->rect(r, st::seal, .04f * .9f, 4);
            paint->border({r.x + 1, r.y + 1, r.w - 2, r.h - 2}, st::seal, .9f, 2, 3);
            paint->text(ticket::defaults::officerName, 0, -2, st::sealTextPx, st::seal, Font::Seal, Middle,
                        seal - 6, .9f);
            paint->text(tx::seal, 0, st::sealTextPx - 1, st::sealTextPx, st::seal, Font::Seal, Middle,
                        seal - 6, .9f);
            paint->restore();
        }
        y = top + height;
    }
    // A cell of the slip's grid: its small label and what is written under it.
    float slipCell(float x, float top, float w, const string& label, const string& value, float size,
                   unsigned colour, Font font) {
        text(label, x, top + st::slipLabelPx, st::slipLabelPx, print, Font::Strong, Start, w, .8f);
        const auto lines = wrap(value, w, size, font);
        const float lineH = size * 1.35f;
        for (size_t i = 0; i < lines.size(); ++i)
            text(lines[i], x, top + st::slipLabelPx + 3 + size + float(i) * lineH, size, colour, font);
        return st::slipLabelPx + 3 + float(lines.size()) * lineH + 2;
    }
    // The perforation, then the 納付書 (青) or the 出頭通知票 (赤) below it.
    void slip() {
        y += 10;
        parts.push_back(y);
        dashes(x0, y + 4, inner, 3, 3, print, 1, .45f);
        y += st::perforationPx + 6;
        const string tag = sheet.red ? tx::redTag : tx::blueTag;
        const float tagW = Canvas::textWidth(tag, st::slipTagPx, Font::Strong) + 12;
        const float headH = st::slipTitlePx + 6;
        if (paint)
            paint->rect({x0, y + (headH - st::slipTagPx - 4) / 2, tagW, st::slipTagPx + 4}, badge, 1, 2);
        text(tag, x0 + tagW / 2, middle(y, headH, st::slipTagPx), st::slipTagPx, 0xffffff, Font::Strong,
             Middle);
        text(sheet.red ? tx::redFormNumber : tx::blueFormNumber, x0 + tagW + 6,
             middle(y, headH, st::slipFormNumberPx), st::slipFormNumberPx, print, Font::Normal, Start, 0,
             .8f);
        text(sheet.red ? tx::redSlipTitle : tx::blueSlipTitle, x0 + inner, middle(y, headH, st::slipTitlePx),
             st::slipTitlePx, print, Font::Strong, End);
        y += headH + 4;
        if (sheet.red) {
            const auto lines = wrap(tx::redWarning, inner, st::warningSizePx, Font::Strong);
            for (const auto& l : lines) {
                text(l, x0, y + st::warningSizePx, st::warningSizePx, st::warning, Font::Strong);
                y += st::warningSizePx * 1.35f;
            }
            y += 4;
        }
        const float gridTop = y, padIn = 8, gapX = 8, colW = (inner - 2 * padIn - gapX) / 2;
        const float leftX = x0 + padIn, rightX = leftX + colW + gapX;
        // Drawn after the cells are measured: the grid's ground goes under them, so they are laid out in a
        // first pass and the whole drawn in a second.
        const auto cells = [&](bool draw) {
            Canvas* kept = paint;
            if (!draw)
                paint = nullptr;
            float at = gridTop + 6;
            if (sheet.red) {
                const float a = slipCell(leftX, at, colW, tx::redPlaceLabel, sheet.appearancePlace,
                                         st::slipPx, hand, Font::Hand);
                const float b =
                    slipCell(rightX, at, colW, tx::redDateLabel, tx::redDate, st::slipPx, hand, Font::Hand);
                at += std::max(a, b) + 4;
                dashes(leftX, at, inner - 2 * padIn, 1.5f, 2, print, 1, 1);
                at += 4 + slipCell(leftX, at + 4, inner - 2 * padIn, tx::redGuideLabel, tx::redGuide,
                                   st::slipTextPx, print, Font::Normal);
            } else {
                const string total = yen(sheet.totalFine.value_or(0));
                const float a =
                    slipCell(leftX, at, colW - 6, tx::amountLabel, total, st::amountPx, amount, Font::Strong);
                line({leftX + colW, at - 6 + 2}, {leftX + colW, at + a}, print, 1);
                const float b = slipCell(rightX, at, colW, tx::deadlineLabel,
                                         ticket::defaults::paymentDeadline, st::slipPx, hand, Font::Hand);
                at += std::max(a, b) + 4;
                const float c =
                    slipCell(leftX, at, colW, tx::agentLabel, tx::agent, st::slipPx, print, Font::Normal);
                // The barcode: tx::barcode's bars and gaps as strokes (a monospace bar character
                // would be drawn by a substitute face), with the 納付記号 beside it.
                text(tx::barcodeLabel, rightX, at + st::slipLabelPx, st::slipLabelPx, print, Font::Strong,
                     Start, colW, .8f);
                const string bars = tx::barcode;
                const float barTop = at + st::slipLabelPx + 4, step = st::barcodePx * .32f;
                float bx = rightX;
                for (const char ch : bars) {
                    if (ch == '|')
                        line({bx, barTop}, {bx, barTop + st::barcodePx}, print, step * .6f, .85f);
                    bx += step;
                }
                text(tx::barcodeNumber, bx + 8, barTop + st::barcodePx * .75f, st::barcodeNumberPx, hand,
                     Font::Hand);
                const float d = st::slipLabelPx + 4 + st::barcodePx + 4;
                at += std::max(c, d) + 4;
                dashes(leftX, at, inner - 2 * padIn, 1.5f, 2, print, 1, 1);
                at += 4 + slipCell(leftX, at + 4, inner - 2 * padIn, tx::instructionLabel, tx::instruction,
                                   st::slipTextPx, print, Font::Normal);
            }
            paint = kept;
            return at + 6;
        };
        const float bottom = cells(false);
        rect({x0, gridTop, inner, bottom - gridTop}, 0xffffff, .55f);
        border({x0 + .5f, gridTop + .5f, inner - 1, bottom - gridTop - 1}, print, 1);
        cells(true);
        y = bottom;
    }
    void draw() {
        head();
        const float gridTop = y;
        const bool known = gridBottom > gridTop;
        if (known)
            rect({x0, gridTop, inner, gridBottom - gridTop}, 0xffffff, .5f);
        ruled({{tx::nameLabel, st::labelPc, true},
               {ticket::defaults::driverName, st::namePc},
               {tx::birthLabel, st::labelPc, true},
               {ticket::defaults::driverBirth, st::birthPc},
               {tx::domicileLabel, st::labelSmallPc, true},
               {ticket::defaults::driverDomicile, 0}},
              x0, inner);
        ruled({{tx::addressLabel, st::labelPc, true},
               {ticket::defaults::driverAddress, st::addressPc},
               {tx::occupationLabel, st::labelSmallPc, true},
               {ticket::defaults::driverOccupation, 0}},
              x0, inner);
        ruled({{tx::licenseNumberLabel, st::labelPc, true},
               {ticket::defaults::licenseNumber, st::licenseNumberPc},
               {tx::licenseTypeLabel, st::labelPc, true},
               {ticket::defaults::licenseType, st::licenseTypePc},
               {tx::licenseExpiryLabel, st::labelSmallPc, true},
               {ticket::defaults::licenseExpiry, 0}},
              x0, inner);
        ruled({{tx::vehicleTypeLabel, st::labelPc, true},
               {ticket::defaults::vehicleType, st::vehicleTypePc},
               {tx::plateLabel, st::labelPc, true},
               {ticket::defaults::plateNumber, st::platePc},
               {tx::modelLabel, st::labelSmallPc, true},
               {ticket::defaults::vehicleModel, 0}},
              x0, inner);
        ruled({{tx::clockLabel, st::labelPc, true},
               {fill(tx::clockAbout, {{"clock", sheet.clock}}), st::clockPc},
               {tx::placeLabel, st::labelPc, true},
               {sheet.place, 0}},
              x0, inner);
        kinds(x0, inner);
        details(x0, inner);
        statement(x0, inner);
        // The table's double frame (.t-grid-container's 2 px border round the rows' 1 px rules).
        border({x0 + 1, gridTop + 1, inner - 2, y - gridTop - 2}, print, 2);
        gridBottom = y;
        slip();
        y += padY + frame;
    }
};
struct Inks {
    unsigned print, hand, checked, badge, amount;
};
Inks inksOf(const TicketSheet& sheet) {
    if (sheet.red)
        return {st::printRed, st::handRed, st::checkedRed, st::badgeRed, st::amountRed};
    return {st::printBlue, st::handBlue, st::checkedBlue, st::badgeBlue, st::amountBlue};
}
Form measured(const TicketSheet& sheet) {
    const auto ink = inksOf(sheet);
    Form form{sheet, nullptr, ink.print, ink.hand, ink.checked, ink.badge, ink.amount, 0, {}, 0};
    form.draw();
    return form;
}
} // namespace
TicketLayout layTicket(const TicketSheet& sheet) {
    const auto form = measured(sheet);
    return {ticketPaperWidth, std::ceil(form.y), form.parts};
}
vector<float> ticketStops(const TicketLayout& layout, float window) {
    const float reach = std::max(0.f, layout.h - window);
    vector<float> wanted;
    wanted.reserve(layout.parts.size() + 1);
    for (const float part : layout.parts)
        wanted.push_back(std::clamp(part - 8, 0.f, reach));
    wanted.push_back(reach);
    // Why 48 units kept from one stop to the next: the line the window ended on is still seen at its top,
    // as a page key's scroll keeps some of the last page.
    const float stride = std::max(1.f, window - 48);
    vector<float> stops{0};
    for (const float at : wanted) {
        while (at - stops.back() > stride)
            stops.push_back(stops.back() + stride);
        const bool apart = at - stops.back() >= 1;
        if (apart)
            stops.push_back(at);
        else if (stops.size() > 1)
            stops.back() = at; // Less than a unit on: the same stop, moved so the last is the paper's foot.
    }
    return stops;
}
TicketPicture drawTicketPicture(const TicketSheet& sheet, float ratio) {
    const auto measure = measured(sheet);
    TicketPicture picture;
    picture.layout = {ticketPaperWidth, std::ceil(measure.y), measure.parts};
    const auto& size = picture.layout;
    const int pixelsW = std::max(1, int(std::ceil(size.w * ratio)));
    const int pixelsH = std::max(1, int(std::ceil(size.h * ratio)));
    Canvas paint(pixelsW, pixelsH, ratio, nullptr, 0);
    // The paper and its 2 px edge (.ticket-blue / .ticket-red), the corners rounded by 3 px, and the
    // highlight of its background-image's first radial-gradient.
    paint.rect({0, 0, size.w, size.h}, sheet.red ? st::paperRed : st::paperBlue, 1, 3);
    if (sheet.red)
        paint.glow({size.w * st::glowRedXPc / 100, size.h * st::glowRedYPc / 100},
                   size.w * st::glowRedRadiusPc / 100, 0xffffff, st::glowRedAlpha);
    else
        paint.glow({size.w * st::glowBlueXPc / 100, size.h * st::glowBlueYPc / 100},
                   size.w * st::glowBlueRadiusPc / 100, 0xffffff, st::glowBlueAlpha);
    paint.border({1, 1, size.w - 2, size.h - 2}, sheet.red ? st::edgeRed : st::edgeBlue, 1, 2, 3);
    const auto ink = inksOf(sheet);
    Form form{sheet,     &paint,     ink.print, ink.hand, ink.checked,
              ink.badge, ink.amount, 0,         {},       measure.gridBottom};
    form.draw();
    picture.image = std::shared_ptr<CGImage>(paint.snapshot(), CGImageRelease);
    return picture;
}
} // namespace tokyo
