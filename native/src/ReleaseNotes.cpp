#include "ReleaseNotes.hpp"
#include <algorithm>
#include <array>
#include <fstream>
#include <optional>
#include <regex>
#include <sstream>

namespace tokyo::notes {
namespace {
using std::string;
using std::string_view;
using std::vector;

string_view trim(string_view s) {
    while (!s.empty() && (s.front() == ' ' || s.front() == '\t' || s.front() == '\r'))
        s.remove_prefix(1);
    while (!s.empty() && (s.back() == ' ' || s.back() == '\t' || s.back() == '\r'))
        s.remove_suffix(1);
    return s;
}
// The length in bytes of the UTF-8 character that starts with `lead`.
size_t charLength(unsigned char lead) {
    return lead < 0x80 ? 1 : lead >> 5 == 6 ? 2 : lead >> 4 == 14 ? 3 : lead >> 3 == 30 ? 4 : 1;
}
// Where a wrapped line may end after this character: a space or Japanese punctuation.
bool breakAfter(string_view c) {
    return c == " " || c == "、" || c == "。" || c == "・" || c == "）" || c == ")" || c == "," || c == "/";
}
// The text cut into lines of at most `width` em, at the last break in the line's final 16 em when there
// is one (so a word or 「…」 is not split), else where the width runs out.
vector<string> wrap(const string& text, float width) {
    vector<string> out;
    size_t start = 0, lastBreak = string::npos;
    float used = 0, atBreak = 0;
    for (size_t i = 0; i < text.size();) {
        const size_t n = std::min(charLength(static_cast<unsigned char>(text[i])), text.size() - i);
        const float em = n == 1 ? .55f : 1.f;
        if (used + em > width && i > start) {
            const bool soft = lastBreak != string::npos && used - atBreak < 16;
            const size_t end = soft ? lastBreak : i;
            out.emplace_back(trim(string_view(text).substr(start, end - start)));
            start = end;
            used = soft ? used - atBreak : 0;
            lastBreak = string::npos;
            while (start < text.size() && text[start] == ' ')
                start++;
            if (start > i) {
                i = start;
                continue;
            }
        }
        used += em;
        i += n;
        if (breakAfter(string_view(text).substr(i - n, n))) {
            lastBreak = i;
            atBreak = used;
        }
    }
    if (start < text.size())
        out.emplace_back(trim(string_view(text).substr(start)));
    return out;
}
std::optional<std::array<int, 3>> versionNumbers(string_view v) {
    std::array<int, 3> parts{};
    size_t at = 0;
    for (int i = 0; i < 3; i++) {
        const size_t dot = i < 2 ? v.find('.', at) : v.size();
        if (dot == string_view::npos || dot == at)
            return std::nullopt;
        int n = 0;
        for (const char c : v.substr(at, dot - at)) {
            if (c < '0' || c > '9')
                return std::nullopt;
            n = n * 10 + (c - '0');
        }
        parts[size_t(i)] = n;
        at = dot + 1;
    }
    return parts;
}
} // namespace

string plain(string_view line) {
    static const std::regex marks(R"(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))");
    const string text(line);
    string out;
    auto at = text.cbegin();
    for (std::sregex_iterator m(text.begin(), text.end(), marks), end; m != end; ++m) {
        out.append(at, (*m)[0].first);
        out += (*m)[1].matched ? (*m)[1].str() : (*m)[2].matched ? (*m)[2].str() : (*m)[3].str();
        at = (*m)[0].second;
    }
    out.append(at, text.cend());
    return out;
}

vector<Line> noteLines(string_view version, string_view source, float width, bool current) {
    vector<string> rows;
    std::istringstream in{string(source)};
    for (string row; std::getline(in, row);)
        rows.emplace_back(trim(row));
    if (rows.empty() || rows[0] != "---")
        return {};
    const auto close = std::find(rows.begin() + 1, rows.end(), "---");
    if (close == rows.end())
        return {};
    string date;
    static const std::regex day(R"(date:\s*(\d{4}-\d{2}-\d{2}))");
    for (auto r = rows.begin() + 1; r != close; ++r)
        if (std::smatch m; std::regex_match(*r, m, day))
            date = m[1].str();
    if (date.empty())
        return {};
    vector<Line> out = {{Kind::Version, "バージョン " + string(version) + "・" + date +
                                            (current ? "（今のバージョン）" : "")}};
    // The open paragraph or item, joined across its source lines before wrapping.
    string open;
    Kind openKind = Kind::Text;
    const auto flush = [&] {
        if (open.empty())
            return;
        const auto lines = wrap(plain(open), openKind == Kind::Item ? width - 1.5f : width);
        for (size_t i = 0; i < lines.size(); i++)
            out.push_back({openKind, lines[i], i > 0});
        open.clear();
    };
    for (auto r = close + 1; r != rows.end(); ++r) {
        const string& row = *r;
        if (row.empty()) {
            flush();
        } else if (row[0] == '#') {
            flush();
            const auto text = row.find_first_not_of('#');
            out.push_back({Kind::Heading, string(trim(string_view(row).substr(std::min(text, row.size()))))});
        } else if (row.size() > 2 && (row[0] == '-' || row[0] == '*') && row[1] == ' ') {
            flush();
            open = row.substr(2);
            openKind = Kind::Item;
        } else {
            if (open.empty())
                openKind = Kind::Text;
            open += open.empty() ? row : " " + row;
        }
    }
    flush();
    return out;
}

vector<Line> readNotes(const std::filesystem::path& dir, string_view current, float width) {
    struct Note {
        std::array<int, 3> number;
        string version;
        std::filesystem::path path;
    };
    vector<Note> found;
    std::error_code error;
    for (const auto& entry : std::filesystem::directory_iterator(dir, error)) {
        const string name = entry.path().filename().string();
        const string suffix = ".ja.md";
        if (name.size() <= suffix.size() || name.compare(name.size() - suffix.size(), suffix.size(), suffix))
            continue;
        const string version = name.substr(0, name.size() - suffix.size());
        if (const auto number = versionNumbers(version))
            found.push_back({*number, version, entry.path()});
    }
    std::sort(found.begin(), found.end(), [](const Note& a, const Note& b) { return a.number > b.number; });
    vector<Line> out;
    for (const auto& note : found) {
        std::ifstream file(note.path);
        std::stringstream text;
        text << file.rdbuf();
        auto lines = noteLines(note.version, text.str(), width, note.version == current);
        out.insert(out.end(), std::make_move_iterator(lines.begin()), std::make_move_iterator(lines.end()));
    }
    return out;
}
} // namespace tokyo::notes
