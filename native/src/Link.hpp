#pragma once
#include "Core.hpp"
#include <string_view>

namespace tokyo {
// The app's URL scheme (Info.plist CFBundleURLTypes). Any web page can ask macOS to open
// one of these, so a link only ever picks a place, a destination, the time or the weather:
// nothing that writes files, starts the automation socket or reads the player's data.
constexpr std::string_view linkScheme = "tokyo-open-drive";
constexpr size_t linkMaxBytes = 2048;
struct Link {
    enum class Kind { Open, Start, Route };
    Kind kind = Kind::Open;
    std::optional<Geo> at; // lat/lon given in the link
    string query;          // place name to search for instead of at
    string name;           // label for a lat/lon place (optional)
    std::optional<int> moment, weather;
};
struct LinkResult {
    std::optional<Link> link;
    string error; // why the link was refused, for the log (never shown with the URL)
};
// tokyo-open-drive://start?lat=35.6717&lon=139.7650&name=銀座四丁目
// tokyo-open-drive://start?at=35.6717,139.7650 · tokyo-open-drive://start?q=銀座
// tokyo-open-drive://route?q=東京駅 (or lat/lon, at) · tokyo-open-drive://open
// tokyo-open-drive://?start=35.6717,139.7650 (the Web edition's share link, host swapped)
// time=morning|day|dusk|night|now and weather=clear|drizzle|rain|amedas go with any of them.
LinkResult parseLink(std::string_view url);
string percentDecode(std::string_view text);
} // namespace tokyo
