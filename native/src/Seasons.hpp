#pragma once
#include "Clock.hpp"
#include "TreeRules.hpp"
#include <string_view>

// The street trees through the year and by species, as the Web's streetTreeSeason.ts and
// streetTreeKinds.ts; their tables come from those files through TreeRules.cmake.
namespace tokyo::season {
using rules::trees::Form;
using rules::trees::Leaf;
// Days since 1 January (0 ...) of a year without 29 February, which counts as 1 March.
constexpr float dayOfYear(int month, int day) {
    return float(rules::trees::monthStarts[clamp(month, 1, 12) - 1] + day - 1);
}
constexpr float dayOfYear(Date date) {
    return dayOfYear(date.month, date.day);
}
// The leaves of a tree on a day: their colour in linear RGB (the Web's Color after setHex) and
// the share of the model's leaves it has, 0 bare ... 1 in full leaf.
struct Leaves {
    F3 colour;
    float share;
};
// `look` in [0, 1) is the tree's own number: its days a little before or after its kind's, and
// which of several colours it keeps.
Leaves leavesOn(Leaf kind, float day, float look);
// How much one tree's leaves (and bark) are lighter or darker than the next, by its own number, as
// the Web's `own` (streetTrees.ts): 1 ± BARK.spread.
float ownShade(float look);
struct TreeKind {
    Form form;
    Leaf leaf;
    bool operator==(const TreeKind&) const = default;
};
// No kind for what has no model (palms, bamboo). `known` is false where the table has no row of
// its own and the species takes the table's OTHER.
struct KindOf {
    std::optional<TreeKind> kind;
    bool known;
};
KindOf treeKindOf(std::string_view species);
// The species of a street the survey does not cover, drawn by weight with `draw` in [0, 1): its kind
// (none where it has no model) and the survey's median height and spread of it (m).
struct AddedRow {
    std::optional<TreeKind> kind;
    float height, spread;
};
AddedRow addedRow(double draw);
inline std::optional<TreeKind> addedKind(double draw) {
    return addedRow(draw).kind;
}
// How a crown's model (TREE_SPEC) is scaled to a tree's height and spread, as the Web's treeScale:
// up by the height, across by the spread, kept within STRETCH of up.
struct Scale {
    float across, up;
};
Scale treeScale(Form form, float height, float spread);
// The model of a crown at a level of detail, as the Web's treeNode: Cone0 near ... Cone2 far.
string treeNode(Form form, int level);
// The street an added row belongs to where it has no name: the Web's addedRow key for a street with
// no PLATEAU route, its GSI kind (City's guideClass 0, 1, else) and the neighbourhood's cell round
// the piece's middle, e.g. "local:17461,5466".
string addedStreet(Point middle, int guideClass);
// A number in [0, 1) for a text, as the Web's textSeed (streetTreePlan.ts): FNV-1a over its UTF-16
// code units, so that the same key gives the Web's number.
double textSeed(std::string_view utf8);
const char* nameOf(Leaf leaf);
F3 linearOf(unsigned hex);
// #rrggbb of a linear colour, as the Web's Color.getHexString.
string hexOf(F3 linear);
} // namespace tokyo::season
