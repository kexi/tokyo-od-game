#include "Atlas.hpp"
#include <CoreFoundation/CoreFoundation.h>
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdio>
#include <numbers>
#include <optional>
#include <string_view>
#include <unordered_set>
#include <utility>

namespace tokyo::atlas {
namespace {
constexpr double pi = std::numbers::pi;
// areas.json's integers are 1e-5°.
constexpr double Q = 1e5;
// JavaScript's Math.round: a half goes up, not away from zero.
double jsRound(double x) {
    return std::floor(x + .5);
}
// JavaScript's \s: what a query is split on and a folded name loses.
bool isSpace(char32_t c) {
    return (c >= 0x9 && c <= 0xd) || c == 0x20 || c == 0xa0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
           c == 0x2028 || c == 0x2029 || c == 0x202f || c == 0x205f || c == 0x3000 || c == 0xfeff;
}
// The code point of UTF-8 at text[i] and its length in bytes; a stray byte is one point of its own.
std::pair<char32_t, std::size_t> decode(std::string_view text, std::size_t i) {
    const auto lead = static_cast<unsigned char>(text[i]);
    std::size_t size = 1;
    if (lead >> 5 == 6)
        size = 2;
    else if (lead >> 4 == 14)
        size = 3;
    else if (lead >> 3 == 30)
        size = 4;
    if (i + size > text.size())
        size = 1;
    char32_t value = size == 1 ? lead : lead & (0x7f >> size);
    for (std::size_t k = 1; k < size; ++k)
        value = (value << 6) | (static_cast<unsigned char>(text[i + k]) & 0x3f);
    return {value, size};
}
std::string withoutSpaces(std::string_view text) {
    std::string out;
    out.reserve(text.size());
    for (std::size_t i = 0; i < text.size();) {
        const auto [c, size] = decode(text, i);
        if (!isSpace(c))
            out.append(text.substr(i, size));
        i += size;
    }
    return out;
}
// JavaScript's String.length: UTF-16 units, so a name ranks by the same length as on the Web.
int utf16Length(std::string_view text) {
    int units = 0;
    for (std::size_t i = 0; i < text.size();) {
        const auto [c, size] = decode(text, i);
        units += c >= 0x10000 ? 2 : 1;
        i += size;
    }
    return units;
}
std::uint64_t edgeKey(std::uint32_t a, std::uint32_t b) {
    return (std::uint64_t(std::min(a, b)) << 32) | std::max(a, b);
}
// Whether `a` comes before `b` as the Web's "x,y" text keys sort. That order puts the corners in
// its Map, and so decides where each ring starts and how a corner four edges meet at is left.
bool textBefore(Corner a, Corner b) {
    const auto text = [](Corner c, std::array<char, 32>& out) {
        auto* end = std::to_chars(out.data(), out.data() + out.size(), c.x).ptr;
        *end++ = ',';
        end = std::to_chars(end, out.data() + out.size(), c.y).ptr;
        return std::string_view(out.data(), std::size_t(end - out.data()));
    };
    std::array<char, 32> left{}, right{};
    return text(a, left) < text(b, right);
}
} // namespace

double worldX(double lon, double z) {
    return (lon + 180) / 360 * TILE * std::pow(2., z);
}
double worldY(double lat, double z) {
    const double s = std::sin(lat * pi / 180);
    return (.5 - std::log((1 + s) / (1 - s)) / (4 * pi)) * TILE * std::pow(2., z);
}
double lonAt(double x, double z) {
    return x / (TILE * std::pow(2., z)) * 360 - 180;
}
double latAt(double y, double z) {
    const double n = pi - 2 * pi * y / (TILE * std::pow(2., z));
    return 180 / pi * std::atan(std::sinh(n));
}

std::vector<TileDraw> tilesInView(const View& v) {
    const int z = int(std::min<double>(MAX_ZOOM, std::max(0., jsRound(v.zoom))));
    const double scale = std::pow(2., v.zoom - z);
    const double left = worldX(v.lon, z) - v.w / 2. / scale;
    const double top = worldY(v.lat, z) - v.h / 2. / scale;
    const double right = left + v.w / scale;
    const double bottom = top + v.h / scale;
    const int last = (1 << z) - 1;
    std::vector<TileDraw> out;
    for (int y = std::max(0, int(std::floor(top / TILE)));
         y <= std::min(last, int(std::floor(bottom / TILE))); ++y)
        for (int x = std::max(0, int(std::floor(left / TILE)));
             x <= std::min(last, int(std::floor(right / TILE))); ++x)
            out.push_back({z, x, y, float((x * TILE - left) * scale), float((y * TILE - top) * scale),
                           float(TILE * scale)});
    return out;
}

Pixel toScreen(const View& v, double lat, double lon) {
    return {v.w / 2. + worldX(lon, v.zoom) - worldX(v.lon, v.zoom),
            v.h / 2. + worldY(lat, v.zoom) - worldY(v.lat, v.zoom)};
}
LatLon fromScreen(const View& v, double x, double y) {
    return {latAt(worldY(v.lat, v.zoom) + y - v.h / 2., v.zoom),
            lonAt(worldX(v.lon, v.zoom) + x - v.w / 2., v.zoom)};
}
View zoomAround(const View& v, double x, double y, double dz) {
    const auto at = fromScreen(v, x, y);
    View out = v;
    out.zoom = std::min<double>(MAX_ZOOM, std::max<double>(MIN_ZOOM, v.zoom + dz));
    out.lat = latAt(worldY(at.lat, out.zoom) - (y - v.h / 2.), out.zoom);
    out.lon = lonAt(worldX(at.lon, out.zoom) - (x - v.w / 2.), out.zoom);
    return clampView(out);
}
View panBy(const View& v, double dx, double dy) {
    View out = v;
    out.lat = latAt(worldY(v.lat, v.zoom) - dy, v.zoom);
    out.lon = lonAt(worldX(v.lon, v.zoom) - dx, v.zoom);
    return clampView(out);
}
View clampView(View v) {
    v.lat = std::min(PAN_BOX.maxLat, std::max(PAN_BOX.minLat, v.lat));
    v.lon = std::min(PAN_BOX.maxLon, std::max(PAN_BOX.minLon, v.lon));
    return v;
}
TilePart parentPart(const TileDraw& tile, int up) {
    const double part = TILE / std::pow(2., up);
    const int x = tile.x >> up, y = tile.y >> up;
    return {tile.z - up, x, y, float((tile.x - (x << up)) * part), float((tile.y - (y << up)) * part),
            float(part)};
}
std::string tileUrl(int z, int x, int y) {
    return GSI_STD_PREFIX + std::to_string(z) + "/" + std::to_string(x) + "/" + std::to_string(y) +
           GSI_STD_SUFFIX;
}

std::uint32_t Outline::id(Corner c) {
    const auto key = (std::uint64_t(std::uint32_t(c.x)) << 32) | std::uint32_t(c.y);
    const auto [at, isNew] = ids.try_emplace(key, std::uint32_t(corners.size()));
    if (isNew)
        corners.push_back(c);
    return at->second;
}
void Outline::add(const IntRing& ring) {
    const std::size_t n = ring.size();
    for (std::size_t i = 0; i < n; ++i) {
        const Corner a = ring[i], b = ring[(i + 1) % n];
        if (a == b)
            continue;
        const auto key = edgeKey(id(a), id(b));
        if (count[key]++ == 0)
            edges.push_back(key);
    }
}
std::vector<IntRing> Outline::rings() const {
    // Edges an odd number of rings have: every corner then has an even number of them, so walking
    // unused edges from a corner comes back to it.
    std::unordered_map<std::uint32_t, std::vector<std::uint32_t>> next;
    std::vector<std::uint32_t> order;
    const auto link = [&](std::uint32_t from, std::uint32_t to) {
        auto& ends = next[from];
        if (ends.empty())
            order.push_back(from);
        ends.push_back(to);
    };
    for (const auto key : edges) {
        const bool isShared = count.at(key) % 2 == 0;
        if (isShared)
            continue;
        auto a = std::uint32_t(key >> 32), b = std::uint32_t(key);
        if (textBefore(corners[b], corners[a]))
            std::swap(a, b);
        link(a, b);
        link(b, a);
    }
    std::unordered_set<std::uint64_t> used;
    std::vector<IntRing> out;
    for (const auto start : order) {
        for (const auto first : next.at(start)) {
            if (used.contains(edgeKey(start, first)))
                continue;
            IntRing ring;
            std::uint32_t at = start;
            std::optional<std::uint32_t> to = first;
            while (to) {
                used.insert(edgeKey(at, *to));
                ring.push_back(corners[at]);
                at = *to;
                if (at == start)
                    break;
                to.reset();
                for (const auto end : next.at(at))
                    if (!used.contains(edgeKey(at, end))) {
                        to = end;
                        break;
                    }
            }
            if (ring.size() >= 3)
                out.push_back(std::move(ring));
        }
    }
    return out;
}
std::vector<IntRing> areaOutline(const std::vector<IntRing>& rings) {
    Outline outline;
    for (const auto& ring : rings)
        outline.add(ring);
    return outline.rings();
}
bool insideRings(const std::vector<IntRing>& rings, double x, double y) {
    bool inside = false;
    for (const auto& r : rings)
        for (std::size_t i = 0, j = r.size() - 1; i < r.size(); j = i++) {
            const double yi = r[i].y, yj = r[j].y;
            const bool crosses =
                (yi > y) != (yj > y) && x < (double(r[j].x) - r[i].x) * (y - yi) / (yj - yi) + r[i].x;
            if (crosses)
                inside = !inside;
        }
    return inside;
}
LatLon townPoint(const std::array<std::int32_t, 4>& box, const std::vector<IntRing>& rings) {
    const double cx = jsRound((double(box[0]) + box[2]) / 2), cy = jsRound((double(box[1]) + box[3]) / 2);
    const bool hasNoRing = rings.empty() || rings.front().empty();
    if (hasNoRing || insideRings(rings, cx, cy))
        return {cy / Q, cx / Q};
    double sx = 0, sy = 0;
    for (const auto c : rings.front()) {
        sx += c.x;
        sy += c.y;
    }
    const auto n = double(rings.front().size());
    return {sy / n / Q, sx / n / Q};
}

std::string fold(const std::string& text) {
    // NFKC leaves ASCII as it is: the CoreFoundation round trip is only for the rest.
    const bool isAscii =
        std::all_of(text.begin(), text.end(), [](char c) { return static_cast<unsigned char>(c) < 0x80; });
    if (isAscii) {
        std::string out;
        for (const char c : text)
            if (!isSpace(char32_t(c)))
                out.push_back(c >= 'A' && c <= 'Z' ? char(c - 'A' + 'a') : c);
        return out;
    }
    const auto source =
        CFStringCreateWithBytes(kCFAllocatorDefault, reinterpret_cast<const UInt8*>(text.data()),
                                CFIndex(text.size()), kCFStringEncodingUTF8, false);
    if (!source)
        return withoutSpaces(text);
    const auto folded = CFStringCreateMutableCopy(kCFAllocatorDefault, 0, source);
    CFRelease(source);
    CFStringNormalize(folded, kCFStringNormalizationFormKC);
    // Why not KC alone: CoreFoundation's KC turns a half-width voiced mark (ｶﾞ, ﾊﾟ) into the combining
    // one but leaves it beside the kana (カ + U+3099), where String.normalize("NFKC") gives ガ, so a
    // half-width query found nothing. Composing what KC decomposed is NFKC, and changes nothing else.
    CFStringNormalize(folded, kCFStringNormalizationFormC);
    // No locale: the canonical mapping, as JavaScript's toLowerCase.
    CFStringLowercase(folded, nullptr);
    const auto all = CFRangeMake(0, CFStringGetLength(folded));
    CFIndex size = 0;
    CFStringGetBytes(folded, all, kCFStringEncodingUTF8, 0, false, nullptr, 0, &size);
    std::string out(std::size_t(size), '\0');
    CFStringGetBytes(folded, all, kCFStringEncodingUTF8, 0, false, reinterpret_cast<UInt8*>(out.data()), size,
                     nullptr);
    CFRelease(folded);
    return withoutSpaces(out);
}

Finder::Finder(std::span<const Spot> spots) {
    folded.reserve(spots.size());
    for (const auto& s : spots) {
        Folded f;
        f.name = fold(s.name);
        f.length = utf16Length(f.name);
        f.hay = f.name + fold(s.ward) + fold(s.kind) + fold(s.aka);
        folded.push_back(std::move(f));
    }
}
std::vector<std::string> searchWords(const std::string& query) {
    // Split before folding, as the Web does: a full-width space (an IME's) parts words too.
    std::vector<std::string> words;
    std::string word;
    const auto keep = [&] {
        auto w = fold(word);
        if (!w.empty())
            words.push_back(std::move(w));
        word.clear();
    };
    for (std::size_t i = 0; i < query.size();) {
        const auto [c, size] = decode(query, i);
        if (isSpace(c))
            keep();
        else
            word.append(query, i, size);
        i += size;
    }
    keep();
    return words;
}
std::vector<int> Finder::find(const std::string& query, std::size_t limit) const {
    const auto words = searchWords(query);
    if (words.empty())
        return {};
    struct Scored {
        int index, score;
    };
    std::vector<Scored> scored;
    for (std::size_t i = 0; i < folded.size(); ++i) {
        const auto& f = folded[i];
        const bool isMatch = std::all_of(words.begin(), words.end(), [&](const std::string& w) {
            return f.hay.find(w) != std::string::npos;
        });
        if (!isMatch)
            continue;
        const bool isPrefix = f.name.starts_with(words.front());
        scored.push_back({int(i), (isPrefix ? 0 : NOT_PREFIX) + f.length});
    }
    // Array.prototype.sort is stable: equal scores keep the list's order.
    std::stable_sort(scored.begin(), scored.end(),
                     [](const Scored& a, const Scored& b) { return a.score < b.score; });
    std::vector<int> out;
    for (std::size_t i = 0; i < scored.size() && i < limit; ++i)
        out.push_back(scored[i].index);
    return out;
}
std::vector<int> searchPlaces(const std::vector<Spot>& spots, const std::string& query, std::size_t limit) {
    return Finder(spots).find(query, limit);
}

double haversineMeters(double lat1, double lon1, double lat2, double lon2) {
    constexpr double deg = pi / 180;
    const double dLat = (lat2 - lat1) * deg, dLon = (lon2 - lon1) * deg;
    const double a = std::pow(std::sin(dLat / 2), 2) +
                     std::cos(lat1 * deg) * std::cos(lat2 * deg) * std::pow(std::sin(dLon / 2), 2);
    return 2 * MEAN_EARTH_M * std::asin(std::min(1., std::sqrt(a)));
}
std::string distanceText(double metres) {
    const double tens = jsRound(metres / 10) * 10;
    std::array<char, 32> text{};
    if (tens < 1000)
        std::snprintf(text.data(), text.size(), "%.0f m", tens);
    else
        std::snprintf(text.data(), text.size(), "%.1f km", jsRound(metres / 100) / 10);
    return text.data();
}
std::string pointValue(double lat, double lon) {
    // Why not toFixed's exact rule: printf parts from it only at an exact binary tie (35.015625),
    // which no tapped place lands on.
    std::array<char, 64> text{};
    std::snprintf(text.data(), text.size(), "%.5f,%.5f", lat, lon);
    return text.data();
}
} // namespace tokyo::atlas
