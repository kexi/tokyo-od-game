#pragma once
#include "Game.hpp"
#include "TicketRules.hpp"
#include <span>

namespace tokyo {
// 交通切符 (src/game/ticketForm.ts renderTicketHtml): what one ticket says for the records it is made of,
// before it is drawn. A 赤切符 when any record is criminal (the Web's fine null), else a 青切符; the rows
// of 反則行為の種別, the records' lines and the totals. The rows, words and made-up entries are
// ticketForm.ts's (TicketRules.hpp).
struct TicketSheet {
    struct Row {
        string code, label, article;
        bool checked = false;
        // The speed written beside 速度超過 when it is ticked (renderTicketHtml's speedDetail), else empty.
        string note;
    };
    struct Item {
        // The record's name with its 内容 in brackets, as the form's v-name cell.
        string name, article;
        int points = 0;
        // None for a criminal record (非反則（裁判手続）).
        std::optional<int> fine;
    };
    bool red = false;
    // 告知番号 「第 青-NNNNNN 号」.
    string number;
    int totalPoints = 0;
    // None on a 赤切符, whose total reads 非反則（刑事手続）.
    std::optional<int> totalFine;
    vector<Row> rows;
    vector<Item> items;
    // 違反日時 and 違反場所 of the first record (the Web's defaults without one), 告知日 the clock before its
    // first space, and the 出頭指定先 for the colour.
    string clock, place, noticeDate, appearancePlace;
};
// The ticket for `records` (none: an empty sheet the caller does not show). Its number comes from the
// records' keys, where the Web draws it at random each time: the same records give the same number, so a
// picture of it can be compared from one run to the next.
TicketSheet buildTicket(std::span<const Ticket> records);
// The code of the row of 反則行為の種別 that ticks a record of kind `kind` (lawKey): the row listing it,
// else その他 (99).
std::string_view rowCode(std::string_view kind);
// Where the form's parts lie on its paper, in logical units (CSS px): its size, and where each of its 5
// parts begins: the head, 反則行為の種別, the records' lines, 供述書 and the officer, and the 納付書 or
// 出頭通知票. Apart from the picture (TicketArt.hpp) so the tests can read it without CoreGraphics.
struct TicketLayout {
    float w = 0, h = 0;
    vector<float> parts;
};
TicketLayout layTicket(const TicketSheet& sheet);
// The paper's width in logical units: the Web dialog's widest (#ticket-dialog's max-width) less its
// padding (TicketRules.hpp).
inline constexpr float ticketPaperWidth = ticket::style::dialogMaxPx - 2 * ticket::style::dialogPadXPx;
// The 交通切符 panel on the HUD (Overlay::ticketScreen), in logical units: its height, where the window onto
// the paper begins below the panel's top, and the room under the window (the note and 切符を受け取る when
// the ticket must be taken, else the hint). Why fixed and not the HUD's height: logicalSize keeps the HUD
// 860 high at least, so the panel is always this tall, and Game, which knows no HUD, steps the window by
// the same height.
inline constexpr float ticketPanelHeight = 820, ticketWindowTop = 84;
constexpr float ticketWindowHeight(bool mustAccept) {
    return ticketPanelHeight - ticketWindowTop - (mustAccept ? 148.f : 44.f);
}
// Where ↑ ↓ stop: how far down the paper the window `window` high is at each stop, from 0 to the paper's
// foot (Game::TicketView::stops). A stop 8 units above each part's start, as far as the window reaches,
// and more between two stops further apart than the window, so no line is passed over unseen. Why not
// the parts alone: a short form reaches its foot before the later parts, and they all came to the same
// place, so most presses moved nothing.
vector<float> ticketStops(const TicketLayout& layout, float window);
// Whether 違反の記録's card offers 切符を見る for the record: one someone caught, other than the
// 放置違反金, which is an order to the owner without points rather than a 反則行為 (traffic.ts
// chargeOwner) and has no ticket.
bool ticketable(const Ticket& record);
} // namespace tokyo
