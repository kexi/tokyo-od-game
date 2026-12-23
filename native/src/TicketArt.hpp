#pragma once
#include "Canvas.hpp"
#include "TicketForm.hpp"

namespace tokyo {
// A ticket drawn once at its full length, then shown a window of it at a time as ↑ ↓ move it. Why a
// picture and not the form drawn each time: the HUD draws the screen again at 30 Hz, and the form is a
// few hundred pieces of text.
struct TicketPicture {
    std::shared_ptr<CGImage> image;
    TicketLayout layout;
};
// `sheet` on paper at `ratio` bitmap pixels a unit (logicalSize).
TicketPicture drawTicketPicture(const TicketSheet& sheet, float ratio);
} // namespace tokyo
