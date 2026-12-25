// 警察 (item ③): what follows a 赤切符, a 任意同行, an arrest or a getaway, told as panels
// (src/game/pursuitDirector.ts storyFor to endStory and debugStory). Which panels and the player that steps
// through them are Pursuit.cpp's (arrestStory.ts), their pictures StoryArt.cpp's, the panel Overlay.cpp's
// (knowledge/mac-police.md).
#include "Game.hpp"
#include <algorithm>

namespace tokyo {
namespace {
using namespace pursuit::rules;
namespace text = pursuit::text;
using pursuit::StoryKind;
} // namespace

const char* Police::name(StoryKind kind) {
    switch (kind) {
    case StoryKind::redSummons:
        return "redSummons";
    case StoryKind::voluntary:
        return "voluntary";
    case StoryKind::arrest:
        return "arrest";
    case StoryKind::laterVisit:
        return "laterVisit";
    case StoryKind::laterArrest:
        return "laterArrest";
    }
    return "redSummons";
}
std::optional<StoryKind> Police::storyNamed(const string& text) {
    using enum StoryKind;
    for (const auto kind : {redSummons, voluntary, arrest, laterVisit, laterArrest})
        if (text == name(kind))
            return kind;
    return std::nullopt;
}

void Police::storyFor(Game& game, StoryKind kind, const vector<int>& records, int stage, Then then,
                      const Trace* parent) {
    // The stop's camera and its officer go (setShot(null), officer.clear()); the stop itself waits for the
    // story's end.
    if (stop) {
        stop->shot = Shot::none;
        stop->officer.state = Officer::State::gone;
        stop->line.clear();
    }
    bool grave = false, hitAndRun = false;
    int pending = 0;
    pursuit::StoryWords words;
    for (const int id : records) {
        const auto* t = game.ticket(id);
        if (!t)
            continue;
        grave = grave || pursuit::isArrestKind(t->kind);
        hitAndRun = hitAndRun || t->kind == law::Kind::hitAndRun;
        // The points the case comes to: those counted, and the notices the post will bring.
        pending += t->status == Ticket::Status::Notice ? t->points : 0;
        if (!t->absorbedBy)
            words.charges.push_back(
                pursuit::text::fill(text::stop_offenceItem, {{"label", t->name}, {"article", t->article}}));
    }
    const int points = game.record.points + pending;
    pursuit::StoryFacts facts;
    facts.grave = grave;
    facts.stage = stage;
    facts.hitAndRun = hitAndRun;
    // Y's posts: the Mac has no Y yet (⑯ brings it, ③ wires it then), so no Y panel.
    facts.posted = false;
    facts.sanction = decideSanction(points, game.record.prior);
    words.place = game.address;
    words.stamp = pursuit::stampOf(facts.sanction, points);
    Story told;
    told.player = pursuit::StoryPlayer(pursuit::storyPanels(kind, facts));
    told.kind = kind;
    told.words = std::move(words);
    told.points = points;
    told.then = then;
    {
        const TraceSpan scope("story", {}, parent ? *parent : Trace::current());
        told.span = Trace::current();
        log("story_begin", {{"storyKind", name(kind)}, {"panels", told.player.panels.size()}});
    }
    story = std::move(told);
    // A story with no panel ends at once, as the Web's player is done from the start.
    if (story->player.done)
        endStory(game);
}

void Police::updateStory(Game& game, float dt) {
    const auto event = story->player.update(dt);
    if (event == pursuit::StoryEvent::done)
        endStory(game);
}

bool Police::storyNext(Game& game) {
    if (!story)
        return false;
    const auto event = story->player.next();
    if (event == pursuit::StoryEvent::done)
        endStory(game);
    return true;
}

bool Police::skip(Game& game) {
    if (!story)
        return false;
    story->player.skip();
    endStory(game);
    return true;
}

void Police::endStory(Game& game) {
    if (!story)
        return;
    const Then then = story->then;
    story.reset();
    const bool endsStop = then == Then::endStop || then == Then::endStopDayEnd || then == Then::endStopArrest;
    if (endsStop && stop)
        endStop(game);
    switch (then) {
    case Then::endStopDayEnd:
    case Then::dayEnd:
        game.endDay();
        break;
    case Then::endStopArrest:
    case Then::arrest:
        game.showArrest(false);
        break;
    case Then::arrestLater:
        game.showArrest(true);
        break;
    case Then::nothing:
    case Then::endStop:
        break;
    }
}

void Police::debugStory(Game& game, StoryKind kind) {
    const auto& all = game.tickets;
    const size_t from =
        all.size() > size_t(DEBUG_STORY_RECORDS) ? all.size() - size_t(DEBUG_STORY_RECORDS) : 0;
    vector<int> records;
    for (size_t i = from; i < all.size(); ++i)
        records.push_back(all[i].id);
    storyFor(game, kind, records, DEBUG_STORY_STAGE, Then::nothing, nullptr);
}

string Police::storyCaption() const {
    const auto* panel = story ? story->player.panel() : nullptr;
    return panel ? pursuit::storyCaption(*panel, story->words, story->points) : string{};
}
} // namespace tokyo
