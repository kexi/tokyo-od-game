#include "Seasons.hpp"
#include <cctype>
#include <cstdio>
#include <regex>

namespace tokyo::season {
namespace {
namespace trees = rules::trees;
using trees::Key;
double fraction(double v) {
    // As the Web's `v % 1`: the sign stays with v.
    return std::fmod(v, 1.0);
}
F3 colourOf(const Key& key, float look) {
    const int count = std::max(key.count, 1);
    const int index = ((int(std::floor(double(look) * count)) % count) + count) % count;
    return linearOf(key.colours[index]);
}
// Why std::regex over the UTF-8 bytes: TreeRules.cmake lets through names, "|" and a closing "$"
// only, and a UTF-8 sequence can only match at a character's start, as the Web's RegExp.test does.
const vector<std::regex>& patterns() {
    static const vector<std::regex> compiled = [] {
        vector<std::regex> out;
        for (const auto& row : trees::species)
            out.emplace_back(row.pattern, std::regex::ECMAScript | std::regex::optimize);
        return out;
    }();
    return compiled;
}
} // namespace

Leaves leavesOn(Leaf kind, float day, float look) {
    const auto keys = trees::seasons[size_t(kind)];
    const double year = trees::year;
    // Why not the same number for the colour (streetTreeSeason.ts): the early ones would all be
    // of one colour.
    const double own = (fraction(double(look) * trees::ownDaysStride) - .5) * 2 * trees::ownDays;
    const double now = std::fmod(std::fmod(double(day) + own, year) + year, year);
    const auto dayOf = [](const Key& key) { return double(dayOfYear(key.month, key.day)); };
    // The keys begin in spring: the last of them may lie after the new year. Why not std::fmod as
    // the Web's %: to - from + year lies in [0, 2 years), where taking a year off once is exact
    // (Sterbenz), and fmod was most of the time spent working out every tree's leaves for a new day.
    const auto since = [&](double from, double to) {
        const double v = to - from + year;
        return v >= year ? v - year : v;
    };
    size_t from = keys.size() - 1;
    for (size_t i = 0; i < keys.size(); ++i) {
        const double a = dayOf(keys[i]), b = dayOf(keys[(i + 1) % keys.size()]);
        const bool inside = since(a, now) < since(a, b);
        if (inside)
            from = i;
    }
    const auto& a = keys[from];
    const auto& b = keys[(from + 1) % keys.size()];
    const double between = since(dayOf(a), dayOf(b));
    const double span = between > 0 ? between : year;
    const double t = since(dayOf(a), now) / span;
    const auto first = colourOf(a, look), second = colourOf(b, look);
    return {first + (second - first) * float(t), float(a.leaves + (b.leaves - a.leaves) * t)};
}
float ownShade(float look) {
    return float(1 + (fraction(double(look) * trees::ownShadeStride) - .5) * 2 * trees::barkSpread);
}
KindOf treeKindOf(std::string_view species) {
    const auto& compiled = patterns();
    for (size_t i = 0; i < compiled.size(); ++i) {
        const bool matches = std::regex_search(species.begin(), species.end(), compiled[i]);
        if (!matches)
            continue;
        const auto& row = trees::species[i];
        const bool modelled = row.leaf >= 0 && row.form >= 0;
        if (!modelled)
            return {std::nullopt, true};
        return {TreeKind{Form(row.form), Leaf(row.leaf)}, true};
    }
    return {TreeKind{trees::otherForm, trees::otherLeaf}, false};
}
AddedRow addedRow(double draw) {
    static const auto kinds = [] {
        std::array<std::optional<TreeKind>, std::size(trees::addedSpecies)> out;
        for (size_t i = 0; i < out.size(); ++i)
            out[i] = treeKindOf(trees::addedSpecies[i].species).kind;
        return out;
    }();
    double total = 0;
    for (const auto& added : trees::addedSpecies)
        total += added.weight;
    double left = draw * total;
    size_t chosen = 0;
    for (size_t i = 0; i < kinds.size(); ++i) {
        left -= trees::addedSpecies[i].weight;
        if (left < 0) {
            chosen = i;
            break;
        }
    }
    const auto& row = trees::addedSpecies[chosen];
    return {kinds[chosen], float(row.height), float(row.spread)};
}
Scale treeScale(Form form, float height, float spread) {
    const auto& spec = trees::formSpecs[size_t(form)];
    const float up = height / float(spec.height);
    const float across = std::min(up * float(trees::stretchMost),
                                  std::max(up * float(trees::stretchLeast), spread / float(spec.spread)));
    return {across, up};
}
string treeNode(Form form, int level) {
    string name = trees::formNames[size_t(form)];
    name.front() = char(std::toupper(uint8_t(name.front())));
    return name + std::to_string(level);
}
string addedStreet(Point middle, int guideClass) {
    const auto [lon, lat] = unproject(middle);
    const size_t kind = guideClass == 0 || guideClass == 1 ? size_t(guideClass) : 2;
    // As Math.round: a half goes up. Why not std::round: it takes a negative half away from zero.
    const auto cell = [](double v, double width) { return (long long)std::floor(v / width + .5); };
    char text[64];
    std::snprintf(text, sizeof text, "%s:%lld,%lld", trees::roadKinds[kind], cell(lon, trees::streetGridLon),
                  cell(lat, trees::streetGridLat));
    return text;
}
double textSeed(std::string_view utf8) {
    uint32_t h = 0x811c9dc5u;
    const auto mix = [&](uint32_t unit) { h = (h ^ unit) * 0x01000193u; };
    for (size_t i = 0; i < utf8.size();) {
        const auto lead = uint8_t(utf8[i]);
        const int extra = lead < 0x80 ? 0 : lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3;
        uint32_t code = extra == 0 ? lead : lead & (0x3fu >> extra);
        for (int k = 1; k <= extra && i + size_t(k) < utf8.size(); ++k)
            code = (code << 6) | (uint8_t(utf8[i + size_t(k)]) & 0x3fu);
        i += size_t(extra) + 1;
        // Past the basic plane JS strings hold a surrogate pair, and charCodeAt reads its halves.
        const bool paired = code >= 0x10000;
        if (!paired) {
            mix(code);
            continue;
        }
        mix(0xd800 + ((code - 0x10000) >> 10));
        mix(0xdc00 + ((code - 0x10000) & 0x3ff));
    }
    return double(h ^ (h >> 15)) / 4294967296.0;
}
const char* nameOf(Leaf leaf) {
    return trees::leafNames[size_t(leaf)];
}
F3 linearOf(unsigned hex) {
    // Per byte, once: a new day colours every tree in the scene (TreeDresses), two keys apiece, and the
    // pow of each channel was most of its time.
    static const auto table = [] {
        std::array<float, 256> out{};
        for (size_t i = 0; i < out.size(); ++i) {
            const double v = double(i) / 255;
            out[i] = float(v <= .04045 ? v / 12.92 : std::pow((v + .055) / 1.055, 2.4));
        }
        return out;
    }();
    return {table[(hex >> 16) & 255], table[(hex >> 8) & 255], table[hex & 255]};
}
string hexOf(F3 linear) {
    const auto encode = [](float v) {
        const double display = v <= .0031308f ? v * 12.92 : 1.055 * std::pow(double(v), 1 / 2.4) - .055;
        return int(std::round(255 * std::clamp(display, 0.0, 1.0)));
    };
    char text[8];
    std::snprintf(text, sizeof text, "#%02x%02x%02x", encode(linear.x), encode(linear.y), encode(linear.z));
    return text;
}
} // namespace tokyo::season
