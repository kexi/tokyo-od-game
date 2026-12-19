#include "Link.hpp"
#include <cstdlib>

namespace tokyo {
namespace {
constexpr size_t textMaxBytes = 120;
constexpr const char* moments[] = {"morning", "day", "dusk", "night", "now"};
constexpr const char* skies[] = {"clear", "drizzle", "rain", "amedas"};

char lowerAscii(char c) {
    return c >= 'A' && c <= 'Z' ? char(c - 'A' + 'a') : c;
}
bool sameAscii(std::string_view a, std::string_view b) {
    return a.size() == b.size() && std::equal(a.begin(), a.end(), b.begin(),
                                              [](char x, char y) { return lowerAscii(x) == lowerAscii(y); });
}
int hexDigit(char c) {
    if (c >= '0' && c <= '9')
        return c - '0';
    c = lowerAscii(c);
    return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}
// Shown on screen later, so only well-formed UTF-8 without control characters.
bool printableUtf8(std::string_view s) {
    for (size_t i = 0; i < s.size();) {
        const auto c = uint8_t(s[i]);
        if (c < 0x20 || c == 0x7f)
            return false;
        const int extra = c < 0x80 ? 0 : (c >> 5) == 6 ? 1 : (c >> 4) == 14 ? 2 : (c >> 3) == 30 ? 3 : -1;
        if (extra < 0 || i + size_t(extra) >= s.size() + (extra == 0 ? 1 : 0))
            return false;
        for (int k = 1; k <= extra; ++k)
            if ((uint8_t(s[i + k]) & 0xc0) != 0x80)
                return false;
        i += size_t(extra) + 1;
    }
    return true;
}
std::optional<double> number(std::string_view text) {
    const bool shaped =
        !text.empty() && text.size() < 32 &&
        std::all_of(
            text.begin(), text.end(),
            [](char c) { return (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '+'; });
    if (!shaped)
        return std::nullopt;
    const string copy(text);
    char* end = nullptr;
    const double value = std::strtod(copy.c_str(), &end);
    if (end != copy.c_str() + copy.size() || !std::isfinite(value))
        return std::nullopt;
    return value;
}
// Wide enough for every place the Web edition takes; the game checks the 23 wards itself.
bool plausible(Geo g) {
    return g.lat >= 35 && g.lat <= 36.5 && g.lon >= 138.5 && g.lon <= 141;
}
std::optional<Geo> pair(std::string_view text) {
    const auto comma = text.find(',');
    if (comma == std::string_view::npos)
        return std::nullopt;
    const auto lat = number(text.substr(0, comma)), lon = number(text.substr(comma + 1));
    if (!lat || !lon)
        return std::nullopt;
    return Geo{*lon, *lat};
}
template <size_t N> std::optional<int> pick(const char* const (&names)[N], std::string_view value) {
    for (size_t i = 0; i < N; ++i)
        if (value == names[i])
            return int(i);
    return std::nullopt;
}
LinkResult refuse(string why) {
    return {std::nullopt, std::move(why)};
}
} // namespace

string percentDecode(std::string_view text) {
    string out;
    out.reserve(text.size());
    for (size_t i = 0; i < text.size(); ++i) {
        if (text[i] == '+') {
            out += ' ';
            continue;
        }
        if (text[i] != '%') {
            out += text[i];
            continue;
        }
        const int hi = i + 2 < text.size() ? hexDigit(text[i + 1]) : -1;
        const int lo = hi >= 0 ? hexDigit(text[i + 2]) : -1;
        if (lo < 0)
            throw std::invalid_argument("bad_escape");
        out += char(hi * 16 + lo);
        i += 2;
    }
    return out;
}

LinkResult parseLink(std::string_view url) {
    if (url.size() > linkMaxBytes)
        return refuse("too_long");
    const auto colon = url.find(':');
    if (colon == std::string_view::npos || !sameAscii(url.substr(0, colon), linkScheme))
        return refuse("scheme");
    auto rest = url.substr(colon + 1);
    if (rest.starts_with("//"))
        rest.remove_prefix(2);
    if (const auto hash = rest.find('#'); hash != std::string_view::npos)
        rest = rest.substr(0, hash);
    std::string_view query;
    if (const auto mark = rest.find('?'); mark != std::string_view::npos) {
        query = rest.substr(mark + 1);
        rest = rest.substr(0, mark);
    }
    while (rest.ends_with('/'))
        rest.remove_suffix(1);
    Link link;
    const bool open = rest.empty() || sameAscii(rest, "open");
    if (sameAscii(rest, "start"))
        link.kind = Link::Kind::Start;
    else if (sameAscii(rest, "route"))
        link.kind = Link::Kind::Route;
    else if (!open)
        return refuse("action");

    std::optional<string> lat, lon, at, start, q, name, time, weather;
    try {
        while (!query.empty()) {
            const auto amp = query.find('&');
            const auto item = query.substr(0, amp);
            query = amp == std::string_view::npos ? std::string_view{} : query.substr(amp + 1);
            if (item.empty())
                continue;
            const auto eq = item.find('=');
            const string key = percentDecode(item.substr(0, eq));
            const string value = eq == std::string_view::npos ? string{} : percentDecode(item.substr(eq + 1));
            // The first of a repeated key wins, as URLSearchParams.get reads it on the Web.
            auto keep = [&](std::optional<string>& slot) {
                if (!slot)
                    slot = value;
            };
            if (key == "lat")
                keep(lat);
            else if (key == "lon" || key == "lng")
                keep(lon);
            else if (key == "at")
                keep(at);
            else if (key == "start")
                keep(start);
            else if (key == "q" || key == "query")
                keep(q);
            else if (key == "name")
                keep(name);
            else if (key == "time")
                keep(time);
            else if (key == "weather")
                keep(weather);
            // Other keys (seed=, a Web edition's display flags) are ignored, not refused.
        }
    } catch (const std::invalid_argument&) {
        return refuse("bad_escape");
    }

    if (start) {
        if (link.kind == Link::Kind::Route)
            return refuse("start_in_route");
        link.kind = Link::Kind::Start;
        if (at || lat || lon)
            return refuse("two_places");
        at = start;
    }
    if (lat || lon) {
        if (!lat || !lon || at)
            return refuse(at ? "two_places" : "half_position");
        at = *lat + "," + *lon;
    }
    if (at) {
        link.at = pair(*at);
        if (!link.at || !plausible(*link.at))
            return refuse("position");
    }
    if (q) {
        if (link.at)
            return refuse("two_places");
        if (q->empty() || q->size() > textMaxBytes || !printableUtf8(*q))
            return refuse("query");
        link.query = *q;
    }
    if (name) {
        if (name->size() > textMaxBytes || !printableUtf8(*name))
            return refuse("name");
        link.name = *name;
    }
    if (time && !(link.moment = pick(moments, *time)))
        return refuse("time");
    if (weather && !(link.weather = pick(skies, *weather)))
        return refuse("weather");

    const bool place = link.at || !link.query.empty();
    if (open && place)
        link.kind = Link::Kind::Start;
    if (link.kind != Link::Kind::Open && !place)
        return refuse("no_place");
    return {link, {}};
}
} // namespace tokyo
