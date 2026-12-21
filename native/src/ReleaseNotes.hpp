#pragma once
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

// リリースノート: the Web's 更新内容 (src/releaseNotes.ts, releaseNotesDialog.ts) from the same files,
// Resources/release-notes/<version>.ja.md (package-mac copies the repository's release-notes/). The Mac
// app is in Japanese, so it reads only the .ja notes. knowledge/release-version.md.
namespace tokyo::notes {
// What a line of the screen is: a version's title, a ### heading, a paragraph's or an item's text.
enum class Kind { Version, Heading, Text, Item };
struct Line {
    Kind kind = Kind::Text;
    std::string text;
    // A wrapped line after the first of its paragraph or item (drawn indented, without the bullet).
    bool continued = false;
};
// A line of Markdown as plain text: **strong** and `code` lose their marks, [text](url) keeps its text.
std::string plain(std::string_view line);
// The lines of one note's text (front matter and all), wrapped at `width` em (a full-width character is
// 1 em, ASCII half); empty when it has no front matter with `date: YYYY-MM-DD`.
std::vector<Line> noteLines(std::string_view version, std::string_view source, float width,
                            bool current = false);
// Every release-notes/<version>.ja.md under `dir`, newest version first (1.10.0 before 1.9.0), `current`
// marked as 今のバージョン; empty when the folder is missing.
std::vector<Line> readNotes(const std::filesystem::path& dir, std::string_view current, float width);
} // namespace tokyo::notes
