#include "AccidentLaw.hpp"
#include "Game.hpp"
#include "Optics.hpp"
#include "OrbisRules.hpp"
#include "Powertrain.hpp"
#include "Pursuit.hpp"
#include "StampRules.hpp"
#include "Violations.hpp"
#include "Wording.hpp"
#include <algorithm>
#include <cstdio>
#include <utility>

namespace tokyo {
float Driver::rpm() const {
    if (!engine)
        return 0;
    const float velocity = std::abs(speed);
    const float gear = velocity < 7 ? 1.f : velocity < 14 ? 1.88f : velocity < 22 ? 2.67f : 3.55f;
    return 780 + velocity * 427 / gear;
}
bool Driver::illuminated(float hour, float rain, bool tunnel) const {
    const bool dim = lampsLit(hour, rain) || tunnel;
    return lights == 1 || (lights == 0 && dim);
}
void Driver::updateLights(float seconds, float hour, float rain, bool onBrake, bool tunnel) {
    const bool active = illuminated(hour, rain, tunnel);
    blinking = std::fmod(seconds, .76f) < .38f && (hazards || indicator != 0);
    car.lights = F4{active ? (high ? 2.f : 1.f) : 0.f, onBrake ? 1.f : 0.f,
                    blinking ? (hazards ? 2.f : float(indicator)) : 0.f, reversing ? 2.f : 0.f};
}
const law::Spec& lawSpec(law::Kind kind) {
    for (const auto& spec : law::table)
        if (spec.kind == kind)
            return spec;
    throw std::out_of_range("No violation in the law table");
}
Ticket charge(law::Kind kind, string detail) {
    const auto& spec = lawSpec(kind);
    Ticket ticket{spec.label, spec.points, std::max(spec.fine, 0)};
    ticket.kind = kind;
    ticket.article = spec.article;
    ticket.detail = std::move(detail);
    ticket.criminal = spec.fine < 0;
    return ticket;
}
// speedViolation (src/game/traffic.ts): on the expressway the 30–40 km/h band is still 反則行為.
Ticket speedTicket(int excess, bool expressway) {
    if (excess <= 0)
        return {};
    Ticket ticket{law::speedLabelBefore + std::to_string(excess) + law::speedLabelAfter};
    ticket.kind = law::Kind::speed;
    ticket.article = law::speedArticle;
    const bool band = expressway && excess >= law::expresswayBandFrom && excess < law::expresswayBandTo;
    if (band) {
        ticket.points = law::expresswayBandPoints;
        ticket.fine = excess < law::expresswayFineSplit ? law::expresswayFineLow : law::expresswayFineHigh;
        return ticket;
    }
    const int nonPenalty = expressway ? law::nonPenaltyFromExpressway : law::nonPenaltyFrom;
    const bool criminal = excess >= nonPenalty;
    if (!criminal)
        for (const auto& b : law::speedBands)
            if (excess < b.below) {
                ticket.points = b.points;
                ticket.fine = b.fine;
                return ticket;
            }
    ticket.points = excess < law::nonPenaltyTo ? law::nonPenaltyPoints : law::topSpeedPoints;
    ticket.criminal = true;
    return ticket;
}
// injuryViolation: the 付加点数 by how fast the person was struck.
Ticket injuryTicket(float victimKmh) {
    for (const auto& band : law::injuries)
        if (victimKmh >= float(band.fromKmh)) {
            Ticket ticket{string(law::injuryLabelBefore) + band.label + law::injuryLabelAfter, band.points};
            ticket.kind = law::Kind::injury;
            ticket.article = law::injuryArticle;
            ticket.criminal = true;
            return ticket;
        }
    return charge(law::Kind::injury);
}
string fineText(const Ticket& ticket) {
    if (ticket.criminal)
        return "罰金（刑事手続）";
    if (!ticket.fine)
        return "反則金なし";
    return std::to_string(ticket.fine) + " 円";
}
string lawKey(law::Kind kind) {
    return kind == law::Kind::speed ? "speed" : lawSpec(kind).id;
}
std::optional<law::Kind> lawKind(std::string_view key) {
    if (key == "speed")
        return law::Kind::speed;
    for (const auto& spec : law::table)
        if (key == spec.id)
            return spec.kind;
    return std::nullopt;
}
int64_t Game::recordTime() const {
    if (realClock)
        return std::chrono::duration_cast<std::chrono::milliseconds>(
                   std::chrono::system_clock::now().time_since_epoch())
            .count();
    // The game's minute and the seconds into the run: the same in a replay, and later for a later booking.
    return momentMs(moment()) + int64_t(std::llround(double(seconds) * 1000));
}
void Game::stamp(const string& main, const string& detail, bool severe) {
    const bool isViolation = main == stampRules::violationWord && !detail.empty();
    stamps.push_back(
        {isViolation ? detail : main, isViolation ? "" : detail, menuTime, stampCount++, severe});
}
const char* statusName(Ticket::Status status) {
    switch (status) {
    case Ticket::Status::Caught:
        return "caught";
    case Ticket::Status::Notice:
        return "notice";
    default:
        return "uncaught";
    }
}
const char* detectorName(Ticket::Detector by) {
    switch (by) {
    case Ticket::Detector::Spot:
        return "spot";
    case Ticket::Detector::Patrol:
        return "patrol";
    case Ticket::Detector::Accident:
        return "accident";
    case Ticket::Detector::Parking:
        return "parking";
    case Ticket::Detector::Orbis:
        return "orbis";
    case Ticket::Detector::OrbisPortable:
        return "orbisPortable";
    default:
        return "none";
    }
}
string statusText(const Ticket& ticket) {
    namespace text = pursuit::text;
    if (ticket.status == Ticket::Status::Notice)
        return text::review_notice;
    if (ticket.status != Ticket::Status::Caught)
        return text::review_uncaught;
    // violationReview.ts names the accident when nobody is recorded (v.by ?? "accident"). Spot has no
    // Web word: 現認 is what the Web's comment calls a ticket on the spot (traffic.ts Detector).
    const auto by = [&]() -> string {
        switch (ticket.by) {
        case Ticket::Detector::Spot:
            return "現認";
        case Ticket::Detector::Patrol:
            return text::review_by_patrol;
        case Ticket::Detector::Parking:
            return text::review_by_parking;
        case Ticket::Detector::Orbis:
            return text::review_by_orbis;
        case Ticket::Detector::OrbisPortable:
            return text::review_by_orbisPortable;
        default:
            return text::review_by_accident;
        }
    }();
    return text::fill(text::review_caught, {{"by", by}});
}
string ticketLine(const Ticket& ticket) {
    return ticket.name + "　" + std::to_string(ticket.points) + " 点" +
           (ticket.criminal ? "　" + fineText(ticket)
            : ticket.fine   ? "　" + fineText(ticket)
                            : "");
}
int Game::book(const Ticket& ticket, float cooldown, std::optional<float> incidentMps, Ticket::Detector by) {
    // Every violation is stamped as it happens, caught or not (main.ts book); the notice below stays as well.
    const int id = enter(ticket, cooldown, incidentMps, by);
    if (id)
        stamp(stampRules::violationWord, shortLabel(ticket.name));
    return id;
}
int Game::enter(const Ticket& ticket, float cooldown, std::optional<float> incidentMps, Ticket::Detector by) {
    const int id = commit(ticket, cooldown, incidentMps);
    if (!id)
        return 0;
    // main.ts book: with the police on the road a record counts once someone catches it, an accident's by
    // the accident; the rest are the units' to see (Police::booked). Why not for 放置駐車 (Parking): the
    // 監視員 caught it, and Web's chargeOwner and the 出頭 never go through the patrols.
    const bool watched = police.enabled && by != Ticket::Detector::Parking;
    if (watched) {
        police.booked(*this, id, by == Ticket::Detector::Accident);
        return id;
    }
    cite(id, by);
    say(ticketLine(ticket), true, 5);
    return id;
}
int Game::commit(const Ticket& ticket, float cooldown, std::optional<float> incidentMps) {
    // A passenger commits nothing by the ride, but leaving the scene in a taxi is ひき逃げ all the same.
    const bool passenger = inTaxi() && ticket.kind != law::Kind::hitAndRun;
    if (!prefs.rules || passenger || ticket.name.empty())
        return 0;
    const string key = lawKey(ticket.kind);
    if (violations.contains(key) && seconds - violations.at(key) < cooldown)
        return 0;
    violations[key] = seconds;
    // Resolving an impact may already have stopped or deflected the car.
    // Keep the speed at the event, even after the player drives away.
    const float kmh = incidentMps.value_or(driver.groundSpeed()) * 3.6f;
    auto booked = ticket;
    booked.seconds = seconds;
    booked.speedKmh = kmh;
    booked.id = ++ticketCount;
    booked.status = Ticket::Status::Uncaught;
    booked.by = Ticket::Detector::None;
    // traffic.ts commit and main.ts violationContext: the record's key, run, clock, place and limit. The
    // key's serial is the ledger's id: both count the run's records, as the Web's one recordCount.
    booked.savedAt = recordTime();
    booked.key = recordKey(booked.savedAt, booked.id);
    booked.session = Trace::id();
    booked.clock = recordClock(moment());
    booked.place = recordPlace(address, street);
    const Geo geo = unproject(position());
    booked.lat = geo.lat;
    booked.lon = geo.lon;
    // A speed ticket carries the limit of the road it was judged on. Why not the HUD's limit for it too:
    // that is looked up every 0.155 s, so just past a change of road it can still be the last road's.
    const bool judgedLimit = ticket.limit > 0;
    booked.limit = judgedLimit ? ticket.limit : limit;
    booked.limitPosted = judgedLimit ? ticket.limitPosted : limit > 0 && posted;
    tickets.push_back(booked);
    historyDirty = true;
    // main.ts pendingShots: the screen of the frame drawn next, which the desktop takes (Platform.cpp).
    const bool keepsShots = !shotFolder.empty();
    if (keepsShots)
        shotsDue.push_back(booked.key);
    Json row = {{"kind", ticket.name},
                {"law", key},
                {"at", seconds},
                {"points", ticket.points},
                {"fine", ticket.fine},
                {"town", address},
                {"kmh", kmh},
                {"limit", limit},
                {"pilot", automatic},
                {"ticketId", booked.id},
                {"ticketStatus", statusName(booked.status)}};
    if (!ticket.detail.empty())
        row["detail"] = ticket.detail;
    if (ticket.signal) {
        const auto& record = *ticket.signal;
        const auto value = [](const auto& v) { return v ? Json(*v) : Json(nullptr); };
        row["signal"] = {{"leftAgoS", value(record.leftAgoS)},
                         {"rightAgoS", value(record.rightAgoS)},
                         {"fromNodeM", value(record.fromNodeM)},
                         {"watchedS", value(record.watchedS)},
                         {"turnDegrees", value(record.turnDegrees)},
                         {"edge", record.edge},
                         {"laneFrom", value(record.laneFrom)},
                         {"laneTo", value(record.laneTo)},
                         {"sideM", record.sideM}};
    }
    log("violation", std::move(row));
    return booked.id;
}
Ticket* Game::findTicket(int id) {
    // The const lookup's record, which this Game owns and may change.
    return const_cast<Ticket*>(std::as_const(*this).ticket(id));
}
const Ticket* Game::ticket(int id) const {
    const auto it =
        std::find_if(tickets.begin(), tickets.end(), [id](const Ticket& t) { return t.id == id; });
    const bool found = id > 0 && it != tickets.end();
    return found ? &*it : nullptr;
}
void Game::cite(int id, Ticket::Detector by) {
    auto* entry = findTicket(id);
    const bool counted = !entry || entry->status == Ticket::Status::Caught;
    if (counted)
        return;
    entry->status = Ticket::Status::Caught;
    entry->by = by;
    // 違反の記録 keeps the ledger's state: the next save writes it (keepHistory).
    historyDirty = true;
    record.points += entry->points;
    record.fines += entry->fine;
    log("violation_cited", {{"ticketId", id},
                            {"kind", entry->name},
                            {"law", lawKey(entry->kind)},
                            {"by", detectorName(by)},
                            {"via", "spot"},
                            {"points", entry->points},
                            {"totalPoints", record.points}});
}
void Game::noticeTicket(int id, Ticket::Detector by) {
    auto* entry = findTicket(id);
    const bool open = entry && entry->status == Ticket::Status::Uncaught;
    if (!open)
        return;
    entry->status = Ticket::Status::Notice;
    entry->by = by;
    historyDirty = true;
    log("violation_noticed",
        {{"ticketId", id}, {"kind", entry->name}, {"law", lawKey(entry->kind)}, {"by", detectorName(by)}});
}
const orbis::Site* Game::orbisSite(std::int64_t id) const {
    for (const auto* list : {&city->orbis.fixed, &city->orbis.portable})
        for (const auto& site : *list)
            if (site.id == id)
                return &site;
    return nullptr;
}
void Game::flashOrbis(std::int64_t site, int lane) {
    // One flash a window: firing it again starts it over, as a second Sprite would cover the first.
    std::erase_if(orbisWatch.flashes,
                  [&](const OrbisWatch::Lit& f) { return f.site == site && f.lane == lane; });
    orbisWatch.flashes.push_back({site, lane, seconds});
    orbisWatch.screenAt = seconds;
}
std::optional<float> Game::orbisFlash(std::int64_t site, int lane) const {
    const auto it = std::ranges::find_if(
        orbisWatch.flashes, [&](const OrbisWatch::Lit& f) { return f.site == site && f.lane == lane; });
    if (it == orbisWatch.flashes.end())
        return std::nullopt;
    const float t = (seconds - it->at) / (orbis::rules::FLASH_MS / 1000);
    const bool isLit = t >= 0 && t < 1;
    return isLit ? std::optional(t) : std::nullopt;
}
void Game::checkOrbis(const Pose& before) {
    const bool suspended = record.suspendedDays > 0;
    if (!prefs.rules || walking || inTaxi() || suspended)
        return;
    const auto& car = driver.car;
    const float kmh = driver.groundSpeed() * 3.6f;
    for (const auto* list : {&city->orbis.fixed, &city->orbis.portable})
        for (const auto& site : *list) {
            // The Web's devices are all on its one plane; a deck's device must not take the street under it.
            const bool isOff =
                distance(site.line, car.p) > orbis::rules::CHECK_REACH || site.layer != driver.layer;
            if (isOff)
                continue;
            const auto lane = orbis::photographs(site, before.p, car.p, kmh);
            if (!lane)
                continue;
            const auto fired = orbisWatch.fired.find(site.id);
            const bool isCooling =
                fired != orbisWatch.fired.end() && seconds - fired->second < orbis::rules::COOLDOWN_MS / 1000;
            if (isCooling)
                continue;
            orbisWatch.fired[site.id] = seconds;
            flashOrbis(site.id, *lane);
            photograph(site, *lane, kmh);
        }
}
void Game::photograph(const orbis::Site& site, int lane, float kmh) {
    const auto began = std::chrono::steady_clock::now();
    namespace text = pursuit::text;
    const bool isPortable = site.kind == orbis::Kind::Portable;
    const auto by = isPortable ? Ticket::Detector::OrbisPortable : Ticket::Detector::Orbis;
    // speedViolation floors the excess, as the speed check does. Why the device's expressway flag where the
    // Web passes none: its threshold is 40 there, past the 30–40 band where the two differ.
    auto photo = speedTicket(int(std::floor(kmh - float(site.limit))), site.expressway);
    photo.limit = site.limit;
    photo.limitPosted = site.edge >= 0 && city->graph.roads[size_t(site.edge)].posted;
    photo.detail =
        text::fill(isPortable ? text::violationDetail_orbisPortable : text::violationDetail_orbis,
                   {{"kmh", std::to_string(std::lround(kmh))}, {"limit", std::to_string(site.limit)}});
    // The Web's commit(photo, now, 0) is refused while the speed check's own booking holds its cooldown, and
    // the photo then takes over that record if it is still uncaught (main.ts). Why look first rather than
    // commit and see: commit here measures each cooldown from the last booking of the kind, so with 0 it
    // never refuses, and a second record of the one run past would be booked. A record a photo booked itself
    // set no cooldown on the Web, so the next device books its own; one the photo took over still holds the
    // speed check's, so a second device within it books nothing (its open record is no longer uncaught).
    const auto last = std::ranges::find_if(tickets.rbegin(), tickets.rend(),
                                           [](const Ticket& t) { return t.kind == law::Kind::speed; });
    const bool isPhotoBooking = last != tickets.rend() && last->id == orbisWatch.committed;
    const bool isRefused =
        last != tickets.rend() && !isPhotoBooking && seconds - last->seconds < law::speedCooldownMs / 1000;
    int id = 0;
    if (isRefused) {
        const auto open = std::ranges::find_if(tickets.rbegin(), tickets.rend(), [&](const Ticket& t) {
            return t.kind == photo.kind && t.status == Ticket::Status::Uncaught &&
                   seconds - t.seconds < orbis::rules::PHOTO_JOINS_MS / 1000;
        });
        // Object.assign(open, photo, { context }): what it is and what it costs become the photo's, and so do
        // the clock, the place and the point of the context, as commit stamps them; its moment and key stay
        // (they are not of the photo). An uncaught record counts nothing yet, so the totals stay. Why not
        // keep the run-up's place: that is up to 20 s back down the road, not where the camera took it.
        if (open != tickets.rend()) {
            open->clock = recordClock(moment());
            open->place = recordPlace(address, street);
            const Geo geo = unproject(position());
            open->lat = geo.lat;
            open->lon = geo.lon;
            open->name = photo.name;
            open->points = photo.points;
            open->fine = photo.fine;
            open->criminal = photo.criminal;
            open->article = photo.article;
            open->detail = photo.detail;
            open->limit = photo.limit;
            open->limitPosted = photo.limitPosted;
            open->speedKmh = kmh;
            historyDirty = true;
            id = open->id;
        }
    } else {
        id = commit(photo, 0, kmh / 3.6f);
        // book() stamps the other violations; the photo is one on record too (main.ts).
        if (id) {
            orbisWatch.committed = id;
            stamp(stampRules::violationWord, shortLabel(photo.name));
        }
    }
    if (id)
        noticeTicket(id, by);
    ++orbisWatch.shots;
    orbisWatch.last = OrbisWatch::Shot{site.id, site.kind, lane, site.limit, kmh, seconds};
    const auto* booked = ticket(id);
    log("orbis_fired", {{"siteId", site.id},
                        {"kind", orbis::kindName(site.kind)},
                        {"lane", lane},
                        {"speedKmh", std::lround(kmh)},
                        {"limitKmh", site.limit},
                        {"violationId", booked ? Json(booked->key) : Json(nullptr)},
                        {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                           std::chrono::steady_clock::now() - began)
                                           .count()}});
}
bool Game::toCriminal(int id, const string& why) {
    auto* entry = findTicket(id);
    // A 反則金 to lose: not a points-only record (座席ベルト), nor one already criminal.
    const bool penalty = entry && entry->fine > 0 && !entry->criminal;
    if (!penalty)
        return false;
    if (entry->status == Ticket::Status::Caught)
        record.fines -= entry->fine;
    // The Web's fine: null, which the Mac's Ticket says as criminal with no fine.
    entry->fine = 0;
    entry->criminal = true;
    entry->procedure = why;
    historyDirty = true;
    return true;
}
void Game::absorb(std::span<const int> ids, int into) {
    // The Web passes the absorbing record itself and its caller stops on none (pursuitDirector.ts); an id
    // may be 0 (commit's "nothing recorded"), and taking the points off without an absorbedBy would lose
    // them.
    const bool known = ticket(into) != nullptr;
    if (!known)
        return;
    for (const int id : ids) {
        auto* entry = findTicket(id);
        const bool skipped = !entry || id == into || entry->absorbedBy != 0;
        if (skipped)
            continue;
        if (entry->status == Ticket::Status::Caught) {
            record.points -= entry->points;
            record.fines -= entry->fine;
        }
        entry->points = 0;
        // traffic.ts absorb leaves fine: null, which decideDisposal reads as criminal; so does criminal.
        entry->fine = 0;
        entry->criminal = true;
        entry->absorbedBy = into;
        historyDirty = true;
    }
}
int Game::uncaught() const {
    return int(std::count_if(tickets.begin(), tickets.end(),
                             [](const Ticket& t) { return t.status == Ticket::Status::Uncaught; }));
}
int Game::pendingPoints() const {
    int sum = 0;
    for (const auto& t : tickets)
        if (t.status == Ticket::Status::Notice)
            sum += t.points;
    return sum;
}
SignalRecord Game::signalRecord(const SignalSample& sample) const {
    SignalRecord record;
    const auto ago = [&](float seen) -> std::optional<float> {
        const bool never = seen <= neverSeen;
        if (never)
            return std::nullopt;
        return seconds - seen;
    };
    record.leftAgoS = ago(indicatorSeen[0]);
    record.rightAgoS = ago(indicatorSeen[1]);
    record.edge = sample.road.step.edge;
    record.sideM = sample.road.side;
    return record;
}
Match Game::lawLocate(Point p, Point d, std::optional<float> along) const {
    const auto& graph = city->graph;
    const auto m = graph.locate(p, lawLocateM, d, driver.car.height, false, driver.layer);
    // A street divided into two one-way carriageways: the autopilot in the right lane of its own (the
    // lane plan puts it there before a right turn) can be nearer the centre line of the other, which it
    // faces against, and was booked for 逆走 there (富久町 and 芝公園, measure-offline-routes: 4.2 m from
    // the other's centre line and 5.0 m from its own, and 2.9 m against 4.6 m). Where the road of its
    // route goes its way and the car lies in that road's lanes, that is the road under it. Why not
    // prefer any road going its way in Graph::locate: the surveyed carriageways overlap by metres, and a
    // driver who does go the wrong way down one, 3.5 m from its centre line, lay in the other's lanes too
    // (the Web's roadGraph.nearest takes the nearer centre line, and so does a driver here); a gap
    // between the two distances could not tell 2.0 m wrong-way from 1.7 m in its own lane. The autopilot
    // drives its route, so its route says which carriageway it is in.
    const bool piloted = m && automatic && !guide.route.empty();
    if (!piloted)
        return m;
    const auto& found = graph.roads[m.step.edge];
    const bool oneWay = (found.forward > 0) != (found.backward > 0);
    const bool against = oneWay && dot(d, found.direction(found.forward ? 1 : -1)) < -.5f;
    return against ? routeRoad(m, p, d, along) : m;
}
Match Game::routeRoad(const Match& m, Point p, Point d, std::optional<float> along) const {
    const auto& graph = city->graph;
    const auto& found = graph.roads[m.step.edge];
    const Step step = guide.route.stepAt(along.value_or(guide.along));
    // A route put in by hand has no steps to read the carriageway from: the nearest one stands.
    const bool hasStep = bool(step);
    if (!hasStep)
        return m;
    const auto& own = graph.roads[step.edge];
    const auto q = nearest(p, own.a, own.b);
    const float side = dot(p - q, left(own.direction(step.sign)));
    const int lane = laneOf(own, step.sign, side);
    const bool goesOurWay = own.lanes(step.sign) > 0 && dot(d, own.direction(step.sign)) > .5f;
    const bool inItsLanes = lane >= 0 && lane < own.lanes(step.sign);
    const bool onLevel = own.layer() == found.layer();
    const bool isOwn = goesOurWay && inItsLanes && onLevel;
    if (!isOwn)
        return m;
    return {step, q, distance(p, q), distance(q, own.start(step.sign)), side};
}
Match Game::lawRoad(Point p, Point d, std::optional<float> along) const {
    const auto& graph = city->graph;
    const auto m = lawLocate(p, d, along);
    const bool onRoad = m && m.gap <= graph.roads[m.step.edge].width * .5f + lawRoadMarginM;
    return onRoad ? m : Match{};
}
bool Game::checkSignals(const Match& m, float kmh, bool jumped) {
    const SignalSample sample{driver.car.p, direction(), m, kmh, seconds, jumped};
    const auto events = signalLaw.step(city->graph, sample);
    const bool turning = signalLaw.turning(city->graph, sample);
    // isTurnSignalOmitted: none of that side in the last SIGNAL_RECENT_MS, nor since the watch began
    // (for a lane change: now, which leaves isSignalOmitted).
    const auto omitted = [&](int side, float since) {
        if (!side)
            return false;
        const float seen = indicatorSeen[side < 0 ? 0 : 1];
        return seconds - seen > law::signalRecentS && seen < since;
    };
    for (const auto& turn : events.turns) {
        if (!omitted(turn.side, turn.since))
            continue;
        auto ticket = charge(law::Kind::signalOmission, turn.side < 0 ? "左折の合図なし" : "右折の合図なし");
        auto record = signalRecord(sample);
        record.fromNodeM = turn.fromNodeM;
        record.watchedS = seconds - turn.since;
        record.turnDegrees = turn.degrees;
        ticket.signal = record;
        book(ticket, law::signalCooldownS);
    }
    if (!events.lane)
        return turning;
    const auto& lane = *events.lane;
    const bool laneOmitted = omitted(lane.side, seconds);
    if (laneOmitted) {
        auto ticket = charge(law::Kind::signalOmission, "進路変更の合図なし");
        auto record = signalRecord(sample);
        record.laneFrom = lane.from;
        record.laneTo = lane.to;
        ticket.signal = record;
        book(ticket, law::signalCooldownS);
    }
    return turning;
}
void Game::checkSegments(const Match& m, bool turning, bool jumped) {
    const auto& graph = city->graph;
    const SegmentSample sample{m, direction(), driver.speed * 3.6f, seconds, turning, jumped, ruleClock()};
    const auto events = segmentLaw.step(graph, sample);
    if (events.uturn)
        book(charge(law::Kind::uturn), law::uturnCooldownMs / 1000);
    // 進路変更禁止 (第26条の2第3項): crossing the yellow lane line between two lanes.
    if (!events.laneChange)
        return;
    book(charge(law::Kind::laneChange), law::laneChangeCooldownMs / 1000);
}
void Game::forgetSignals() {
    signalLaw.reset();
    segmentLaw.reset();
    noCrossingLaw.reset();
    hornLaw.reset();
    overtakeLaw.reset();
    laneUseLaw.reset();
    busLaneLaw.reset();
    lawPrevious.reset();
    indicatorSeen = {neverSeen, neverSeen};
    moveOff = 0;
    signalledOff = false;
    pilotSignal = 0;
}
void Game::timeHorn(float dt) {
    // Why not in checkRules: on foot and while the police hold the car the tick never gets there, and
    // a horn let go meanwhile would leave its time to be added to the next tap.
    const bool judged = prefs.rules && !walking && !inTaxi();
    const bool sounding = judged && keys.horn;
    hornHeld = sounding ? hornHeld + dt : 0;
    // main.ts lastHornAt: whenever the horn sounds in the car, the autopilot's tap included. Why the
    // tap does not add to hornHeld: it is shorter than HORN_HELD_S, and the law asks for it.
    const bool inCar = !walking && !inTaxi();
    const bool heard = inCar && (keys.horn || pilotHorn > 0);
    if (heard)
        hornAt = seconds;
    pilotHorn = std::max(0.f, pilotHorn - dt);
}
void Game::checkHorn() {
    const bool sounded = hornHeld > law::hornHeldS;
    if (!sounded)
        return;
    // 警音器 (第54条第2項): only to prevent danger. Nobody close ahead means it was not needed.
    const auto p = driver.car.p, d = direction();
    bool danger = false;
    for (const auto& person : traffic.people)
        danger |= distance(person.pose.p, p) < law::hornPeopleM && dot(person.pose.p - p, d) > 0;
    for (const auto& other : traffic.cars)
        danger |= distance(other.pose.p, p) < law::hornVehiclesM;
    // 第54条第2項 ただし書: where 警笛鳴らせ asks for it (checkSections, horn.ts isRequired) it is the law's.
    const bool required = hornLaw.isRequired(seconds);
    if (!danger && !required)
        book(charge(law::Kind::hornMisuse, law::hornDetail), law::hornCooldownMs / 1000);
}
void Game::checkSections(const Match& m, bool jumped) {
    const auto& graph = city->graph;
    const SectionSample sample{m,       driver.car.p, direction(), driver.speed * 3.6f,
                               seconds, hornAt,       ruleClock(), jumped};
    if (noCrossingLaw.step(graph, sample))
        book(charge(law::Kind::noCrossing, law::noCrossingDetail), law::noCrossingCooldownMs / 1000);
    if (hornLaw.step(graph, sample))
        book(charge(law::Kind::hornRequired, law::hornRequiredDetail), law::hornRequiredCooldownMs / 1000);
}
void Game::checkOvertaking(const Match& m, bool jumped) {
    const OvertakeSample sample{m,       driver.car.p, direction(), driver.car.height,
                                seconds, ruleClock(),  jumped};
    const auto events = overtakeLaw.step(city->graph, sample, traffic.cars);
    if (events.overtake)
        book(charge(law::Kind::overtake, law::overtakeDetail), law::overtakeCooldownMs / 1000);
    if (events.centreLine)
        book(charge(law::Kind::centreLine, law::centreLineDetail), law::overtakeCooldownMs / 1000);
}
void Game::checkLaneUse(const Match& m) {
    // The route to the destination, by hand too (laneUse.ts reads the navigation's route, planned to the
    // current mission only); without one no turn is ahead to get ready for, as on the Web. Why not any route
    // in `guide`: the autopilot's way with no destination (Graph::follow) stays there when it is let go, and
    // navigate() no longer moves `along` on it, so a right turn near where it was let go would keep the
    // right lane 右折の準備 wherever the car went.
    const bool guided = mission && !guide.route.empty();
    const bool piloted = automatic && !guide.route.empty();
    const LaneUseSample sample{m,
                               direction(),
                               driver.speed * 3.6f,
                               seconds,
                               guided ? &guide.route : nullptr,
                               guide.along,
                               piloted ? &guide.route.busHeld : nullptr};
    if (laneUseLaw.step(city->graph, sample))
        book(charge(law::Kind::laneUse), law::laneUseCooldownMs / 1000);
}
const Route* Game::busLaneRoute() const {
    // The route to the destination, as checkLaneUse reads it (busLane.ts reads the navigation's route), and
    // the autopilot's way with no destination while it drives it: its plan moves back into the leftmost lane
    // LEFT_TURN_PREP_M before a left turn (Graph::follow's `busLanesAt`), 左折の準備 there. Why not that
    // way once let go: it stays until the next plan, and `along` no longer moves on it (checkLaneUse).
    const bool guided = (mission || automatic) && !guide.route.empty();
    return guided ? &guide.route : nullptr;
}
vector<BusSeen> Game::busesSeen() const {
    vector<BusSeen> buses;
    for (const auto& other : traffic.cars) {
        const bool isBus = other.pose.model == "bus";
        if (isBus)
            buses.push_back({other.pose.p, heading(other.pose.yaw)});
    }
    return buses;
}
void Game::checkBusLanes(const Match& m) {
    const BusLaneSample sample{m,       driver.car.p, direction(),    driver.speed * 3.6f,
                               seconds, ruleClock(),  busLaneRoute(), guide.along};
    const auto events = busLaneLaw.step(city->graph, sample, busesSeen());
    if (events.busLane)
        book(charge(law::Kind::busLane, law::busLaneDetail), law::busLaneCooldownMs / 1000);
    if (events.busPriority)
        book(charge(law::Kind::busPriority, law::busPriorityDetail), law::busPriorityCooldownMs / 1000);
}
bool Game::laneUseRightLaneAt(float along, const Route* judged) const {
    const bool guided = mission && !guide.route.empty();
    if (!guided)
        return false;
    const Route& route = judged ? *judged : guide.route;
    const Point p = route.sample(along), d = route.tangent(along);
    LaneUseLaw rule;
    rule.step(city->graph,
              {lawRoad(p, d, along), d, 0, seconds, &route, along, automatic ? &route.busHeld : nullptr});
    return rule.inRightLane();
}
void Game::pilotHornAhead() {
    // 警笛鳴らせ (第54条第1項): the Web's autoDriver gives no horn, and its rule lets the autopilot off
    // nothing, so a drive the pilot makes there would be booked. The pilot taps the horn as the car
    // comes within half of BEFORE_MS of a street under the sign that it has not entered yet, and again
    // if the last tap is older than that (a stop at a light short of it), so the entry finds one.
    const float lead = law::hornBeforeMs / 1000 * .5f;
    const bool moving = driver.speed > law::standingMps;
    const bool recent = seconds - hornAt <= lead;
    // With the rules off nothing is judged (checkRules), and no entry would ever stop the taps.
    if (!prefs.rules || !moving || recent || guide.route.empty())
        return;
    const auto& graph = city->graph;
    const auto at = ruleClock();
    const auto entered = hornLaw.enteredChain();
    const float reach = driver.speed * lead;
    const int metres = int(reach);
    for (int ahead = 0; ahead <= metres; ++ahead) {
        const float s = guide.along + float(ahead);
        if (s > guide.route.length())
            return;
        const auto step = guide.route.stepAt(s);
        if (!step)
            continue;
        const auto& road = graph.roads[size_t(step.edge)];
        const bool along = std::abs(dot(guide.route.tangent(s), road.direction())) > law::hornAlign;
        const bool place = along && road.inForce(rules::hornCode, at);
        const bool isEntered = entered && *entered == graph.chainOf(step.edge).chain;
        if (place && !isEntered) {
            pilotHorn = std::min(lead, law::hornHeldS * .5f);
            return;
        }
    }
}
void Game::checkParked() {
    const bool outside = walking || inTaxi();
    // Riding a taxi away from the car leaves it just as abandoned as walking off.
    const Driver& own = parked ? *parked : driver;
    if (!outside)
        leftCar = {};
    else if (!leftCar.judged) {
        // Where a taxi has taken the driver out of reach the survey no longer holds the whole street:
        // what was judged before still stands.
        const bool surveyed = distance(own.car.p, city->center) < City::radius;
        if (surveyed)
            leftCar.ban = parkingBan(*city, parkedRoad(city->graph, own.car, own.layer), ruleClock());
        leftCar.judged = true;
    }
    const bool away = outside && distance(position(), own.car.p) > law::leftCarM;
    const bool abandoned = away && leftCar.ban && !accident && !penalty && prefs.rules;
    const auto before = patrol.state();
    const auto event = patrol.step(abandoned, own.car.p, seconds);
    layWardensAhead();
    const bool onRound = wardens || patrol.state() != before;
    if (onRound)
        walkWardens(before);
    switch (event) {
    case ParkingPatrol::Event::None:
        return;
    case ParkingPatrol::Event::Aborted:
        say(law::parkingAbortedToast, false, 5);
        return;
    case ParkingPatrol::Event::Ticketed:
        penalty = leftCar.ban;
        // main.ts stamps the 確認標章 as the patrol puts it on the car, before the driver is back.
        stamp(stampRules::parkingTagWord,
              penalty == law::Kind::parkingNoStop ? stampRules::noStoppingWord : stampRules::noParkingWord);
        say(law::parkingTicketedToast, true, 6);
        return;
    }
}
void Game::layWardensAhead() {
    const bool isIdle = patrol.state() == ParkingPatrol::State::Idle;
    const bool isWaiting = isIdle && patrol.left(seconds);
    if (!isWaiting) {
        // With the driver back there is nobody to come; once they set out walkWardens has taken it.
        if (isIdle)
            layingWardens.reset();
        return;
    }
    if (!layingWardens) {
        const Driver& own = parked ? *parked : driver;
        layingWardens = std::make_unique<Wardens::Laying>(*city, own.car, own.layer);
    }
    layingWardens->go(Wardens::placesPerTick);
}
void Game::walkWardens(ParkingPatrol::State before) {
    using State = ParkingPatrol::State;
    const auto state = patrol.state();
    const bool turned = state != before;
    if (turned)
        log("parking_patrol",
            {{"patrolState", ParkingPatrol::name(state)}, {"leftS", patrol.left(seconds).value_or(0)}});
    const bool setsOut = turned && state == State::Approaching;
    if (setsOut) {
        const Driver& own = parked ? *parked : driver;
        const bool isLaid = layingWardens && layingWardens->isFor(own.car, own.layer);
        Wardens::Laid laid;
        auto pair = isLaid ? layingWardens->finish(laid) : Wardens::lay(*city, own.car, own.layer, laid);
        wardens = pair ? std::make_unique<Wardens>(std::move(*pair)) : nullptr;
        layingWardens.reset();
        log("wardens_laid", {{"drawn", bool(wardens)},
                             {"cameM", laid.cameM},
                             {"onM", laid.onM},
                             {"cells", laid.cells},
                             {"goes", laid.goes},
                             {"longestUs", laid.longestUs},
                             {"durationUs", laid.durationUs}});
    }
    if (state == State::Idle)
        wardens.reset();
    if (wardens)
        wardens->follow(patrol, seconds);
}
void Game::renderWardens(Frame& frame) const {
    using namespace pursuit::rules;
    if (tagShown()) {
        // main.ts `ticket`: on the car's own frame.
        const Mat body = (parked ? *parked : driver).car.body();
        const Mat stuck =
            simd_mul(translate(F3{STICKER_x, STICKER_y, STICKER_z}), rotate(STICKER_tilt, F3{1, 0, 0}));
        Prop sticker{"parkingSticker", simd_mul(body, stuck), unlit(STICKER_COLOR)};
        // From a taxi the car left behind is one of the traffic's (frame).
        sticker.onCar = !parked;
        frame.props.push_back(std::move(sticker));
    }
    if (!wardens)
        return;
    const auto figures = wardens->figures();
    for (size_t k = 0; k < figures.size(); ++k) {
        const auto& figure = figures[k];
        if (!figure)
            continue;
        const unsigned skin = k ? WARDEN_skinSecond : WARDEN_skinFirst;
        WalkerPose drawn{figure->p,     figure->height, figure->yaw,     0,
                         WARDEN_height, rgb(skin),      "officer-warden"};
        drawn.walk = figure->phase ? pursuit::walkPose(*figure->phase) : -1;
        frame.walkers.push_back(std::move(drawn));
    }
    const auto flash = wardens->flash();
    if (!flash)
        return;
    frame.props.push_back({"wardenFlash", translate(*flash)});
    // The one lamp a frame may add; the helicopter's searchlight keeps it. Its fourth is the kind of lamp, 1
    // a street lamp's. Why not the Web's white light of FLASH.reachM: a third kind would be asked of every
    // lamp at every pixel, for a light on for under 0.1 s of a check.
    if (!frame.spotlight)
        frame.spotlight = F4{flash->x, flash->y, flash->z, 1};
}
void Game::checkCabin() {
    checkHorn();
    // The speed along the car's forward axis, as main.ts reads vehicle.speedKmh(): negative in reverse,
    // so backing up books neither.
    const float kmh = driver.speed * 3.6f;
    // 無灯火 (第52条): at night with the headlights switched off (main.ts: env.nightFactor).
    // Why not the picture's daylight < 0.5: it turns dark about 0.2° of sun before the automatic
    // lamps (lampsLit, night > LAMPS_NIGHT) come on, and would book a player who left them on auto.
    // Nor whether the lamps are lit now (Driver::illuminated): main.ts asks the switch alone
    // (carControls.ts headlightsOn(true)), so on auto nobody is booked wherever LAMPS_NIGHT is put.
    const bool dark = daylightAt(prefs.hour()).night > law::noLightsNight;
    const bool switchedOff = driver.lights == Driver::lampsOff;
    const bool unlit = dark && kmh > law::noLightsKmh && !automatic && switchedOff;
    if (unlit)
        book(charge(law::Kind::noLights, law::noLightsDetail), law::noLightsCooldownMs / 1000);
    // 座席ベルト (第71条の3). Why here and not with the street rules below: off the carriageway (a car
    // park, a forecourt) the belt is judged too, as on the Web.
    const bool unbelted = kmh > law::seatBeltKmh && !driver.belt;
    if (unbelted)
        book(charge(law::Kind::seatBelt, law::seatBeltDetail), law::seatBeltCooldownMs / 1000);
}
void Game::checkPhone() {
    // 携帯電話 (第71条第5号の5): taking it out while the car moves. The Web also counts the 2 s after each
    // touch (phone.ts isInUse); here the page stops the world, so opening it is the only use there is.
    const bool atWheel = playing() && !walking && !inTaxi();
    const bool moving = std::abs(driver.speed) * 3.6f > law::phoneKmh;
    // main.ts leaves emergency.active out: the call for the injured is exempt (第71条第5号の5 ただし書).
    const bool calling = accident.has_value();
    // Why not under the pilot, though the Web books it there: this page is also the menu for the
    // destination, the missions and the taxi, and a drive the pilot makes stays free of violations
    // (knowledge/mac-cabin-law.md).
    const bool used = atWheel && moving && !calling && !automatic;
    if (used)
        book(charge(law::Kind::phone), law::phoneCooldownMs / 1000);
}
void Game::checkRules() {
    // main.ts isDriving leaves out a suspended licence: none of the street and cabin rules below are
    // judged then, while the phone and accidents (booked outside this) still are. Why not keep judging
    // them as a stricter Mac: every point booked while suspended decides a new 処分 at the day's end,
    // whose days replace (never add to) those still to serve (knowledge/mac-licence-sanctions.md).
    const bool suspended = record.suspendedDays > 0;
    if (!prefs.rules || walking || inTaxi() || suspended) {
        streetLaw.reset();
        // A lane or heading read before the checks stopped would be compared with one read after.
        segmentLaw.reset();
        // And no stop line is crossed by the way from there (main.ts: lawPrevPos null while not driving).
        lawPrevious.reset();
        noCrossingLaw.reset();
        overtakeLaw.reset();
        laneUseLaw.reset();
        busLaneLaw.reset();
        return;
    }
    // noteIndicators: with the autopilot on, the indicator it gives (main.ts reads autopilot.driver.signal);
    // by hand the lamps, where the hazard lamps flash both sides (carControls.ts lamps()).
    const int shown = automatic ? pilotSignal : driver.indicator;
    if (shown)
        indicatorSeen[shown < 0 ? 0 : 1] = seconds;
    const bool hazards = !automatic && driver.hazards;
    if (hazards)
        indicatorSeen = {seconds, seconds};
    const auto& car = driver.car;
    const auto previous = lawPrevious;
    const bool jumped = !previous || distance(*previous, car.p) >= law::jumpM;
    lawPrevious = car.p;
    const auto d = direction();
    const float kmh = driver.groundSpeed() * 3.6f;
    const auto& graph = city->graph;
    const auto m = lawLocate(car.p, d);
    const float reach = m ? graph.roads[m.step.edge].width * .5f + lawRoadMarginM : 0.f;
    const bool onRoad = m && m.gap <= reach;
    // Off the carriageway a turn is still judged and the lane held is dropped (main.ts: onRoad null).
    const auto lawMatch = lawRoad(car.p, d);
    // Before the cabin: the 警笛鳴らせ rule says where the horn is the law's, which checkHorn reads in
    // the same look (main.ts runs the rules before its 警音器 check).
    checkSections(lawMatch, jumped);
    checkOvertaking(lawMatch, jumped);
    checkLaneUse(lawMatch);
    checkBusLanes(lawMatch);
    checkCabin();
    const bool turning = checkSignals(lawMatch, kmh, jumped);
    checkSegments(lawMatch, turning, jumped);
    // The street rules on the road under the car's centre, at the speed along its forward axis (main.ts
    // passes vehicle.speedKmh(), negative when reversing, so backing the right way out of a one-way
    // street is no 逆走). Off the carriageway they look at no road, so every condition stops there
    // and starts afresh on the road again, as the Web rules do with road null.
    // A frontage street surveyed over the kerb lane of the avenue beside it: the autopilot in that lane lies
    // 2.5 m right of the frontage street's centre line and 9 m left of its own road's, and held 右側通行 for
    // 1.7 s of the 2 it is booked at (check-mac-trips 57 from the second departure). Its route says which
    // street it drives, as lawLocate has it for a divided one. Why not in lawLocate, for every rule: the
    // lanes are counted afresh where the road read changes, and that is not this rule's to change.
    const bool wrongSide = onRoad && automatic && !guide.route.empty() &&
                           graph.roads[m.step.edge].forward > 0 && graph.roads[m.step.edge].backward > 0 &&
                           leftOfCentreLine(graph.roads[m.step.edge], m) < law::keepLeftOverM;
    const auto under = wrongSide ? routeRoad(m, car.p, d) : m;
    const auto street = streetLaw.step(
        streetSample(graph, onRoad ? under : Match{}, car.p, d, driver.speed * 3.6f, seconds, ruleClock()));
    if (street.speed) {
        const auto& road = graph.roads[under.step.edge];
        auto ticket = speedTicket(int(std::floor(driver.speed * 3.6f - float(road.limit))), road.deck);
        ticket.limit = road.limit;
        ticket.limitPosted = road.posted;
        book(ticket, law::speedCooldownMs / 1000);
    }
    if (street.noEntry)
        book(charge(law::Kind::noEntry), law::onewayCooldownMs / 1000);
    if (street.closedRoad)
        book(charge(law::Kind::closedRoad), law::closedRoadCooldownMs / 1000);
    if (street.keepLeft)
        book(charge(law::Kind::keepLeft), law::keepLeftCooldownMs / 1000);
    if (street.slow)
        book(charge(law::Kind::slow), law::slowCooldownMs / 1000);
    checkStopLines(jumped ? std::nullopt : previous, m);
}
void Game::checkStopLines(std::optional<Point> before, const Match& m) {
    const auto& graph = city->graph;
    const auto p = driver.car.p;
    // Remembered wherever the car stands, before any line is looked at: the stop is made short of the
    // line, on whatever road the car is then located on.
    const bool standing = std::abs(driver.speed) * 3.6f < law::stoodKmh;
    if (standing)
        lastStood = Stood{p, seconds};
    // On a deck or in an underpass the lines above and below are another level's.
    const bool otherLevel = m && graph.roads[m.step.edge].layer() != 0;
    const bool judged = before && !otherLevel;
    if (!judged)
        return;
    const auto from = *before;
    // Of the car's movement, not of its nose (trafficControl.ts crossed): the nose over the line has
    // not passed the light, and a car backing over it has. The lines are found from their middles,
    // so the reach covers half the width of the widest approach.
    constexpr float halfWidest = 11;
    graph.stopGrid.visit(mix(from, p, .5f), halfWidest + distance(from, p) * .5f, [&](int index) {
        const auto& stop = graph.stops[index];
        const float previous = dot(from - stop.line, stop.dir), now = dot(p - stop.line, stop.dir);
        const bool passed = previous <= 0 && now > 0;
        if (!passed)
            return;
        const bool within = stop.covers(mix(from, p, -previous / (now - previous)), m.step);
        if (!within)
            return;
        // 黄 is not booked (plan.ts crossingVerdict): the car may have been too close to stop.
        const bool red = stop.signal >= 0 && graph.signals[stop.signal].lamp(stop.dir, seconds) == Lamp::Red;
        if (red)
            book(charge(law::Kind::signal), law::redLightCooldownMs / 1000);
        if (!stop.mandatory)
            return;
        const bool stood = lastStood && seconds - lastStood->at < law::stoodMs / 1000 &&
                           distance(lastStood->p, stop.line) < law::stoodM;
        if (!stood)
            book(charge(law::Kind::stopSign), law::stopSignCooldownMs / 1000);
    });
}
void Game::environmentUpdate() {
    const auto p = position();
    const auto location = catalog.town(p);
    address = location ? location->name : "東京都周辺";
    const auto match =
        city->graph.locate(p, 27, direction(), driver.car.height, false, walking ? 0 : driver.layer);
    if (!match) {
        limit = 0;
        street = "";
        form = RoadForm::Street;
        posted = deck = underpass = streetBridge = false;
        deckId.clear();
        return;
    }
    const auto& road = city->graph.roads[match.step.edge];
    form = road.form();
    deck = road.deck;
    const bool hasChunk = road.deck && road.chunk >= 0 && road.chunk < int(city->decks.chunks.size());
    deckId = hasChunk ? city->decks.chunks[size_t(road.chunk)].id : string();
    underpass = road.underpass;
    streetBridge = road.raisedStreet() && match.gap <= road.deckSpan() * .5f;
    street = road.name;
    limit = match.gap < road.width * .5f + 1 ? road.limit : 0;
    posted = road.posted;
}
bool Mission::reaches(Point p, bool atEnd) const {
    const bool allowWalk = atEnd && seconds == 0;
    return tokyo::distance(p, destination.p) < (allowWalk ? Route::approachRadius : Route::arrivalRadius);
}
bool Mission::repeats(const Approach& leg) {
    // A new survey renumbers the edges. Recognise a lap by the position,
    // direction and partial destination, ignoring reloads at a standstill.
    const bool finalLeg = reaches(leg.end, true);
    if (finalLeg) {
        approaches.clear();
        return false;
    }
    for (const auto& old : approaches) {
        const bool same = old.layer == leg.layer && dot(leg.heading, old.heading) > .96f &&
                          tokyo::distance(leg.from, old.from) < 12 &&
                          tokyo::distance(leg.end, old.end) < Route::arrivalRadius;
        if (same)
            return leg.odometer - old.odometer > Route::approachRadius;
    }
    const bool full = approaches.size() >= 24;
    if (full)
        approaches.erase(approaches.begin());
    approaches.push_back(leg);
    return false;
}
void Game::replan(bool survey) {
    const auto p = position(), d = direction();
    repeatedApproach = false;
    // The autopilot's lanes keep out of the bus lanes in force now (RouteLanes::busLanesAt), read at the
    // moment of this plan: the city is built again when the minute changes (configure hour), and a route
    // planned before keeps the lanes of its own moment until the next plan.
    if (automatic)
        guide.rulesAt = ruleClock();
    if (automatic)
        guide.planDrive(*city, driver.car, driver.layer,
                        mission ? std::optional(mission->goal()) : std::nullopt,
                        parked ? &parked->car : nullptr);
    else if (mission)
        guide.install(*city, city->graph.plan(p, d, mission->goal(),
                                              walking ? city->surfaceHeight(p) : driver.car.height,
                                              walking ? 0 : driver.layer, {}, RouteLanes{!walking}));
    else
        guide = {};
    if (automatic)
        guide.signals = previewSignals(city->graph, guide.route, signalLaw, guide.along);
    // 発進 (autoDriver.ts acceptRoute): a route set while standing arms SIGNAL_LEAD of 合図 to the right,
    // once per standstill; a re-plan while it runs keeps its count. Why not on a new survey too, as the
    // Web build does (a new road graph re-plans through acceptRoute): this build swaps its survey as the
    // car goes, so wherever the tiles change at a light or in a right-turn wait the same trip would
    // wait 3 s more (knowledge/metal-desktop.md).
    const bool arming = automatic && !survey;
    if (arming) {
        const bool standing = std::abs(driver.speed) < law::standingMps;
        if (!standing)
            moveOff = 0;
        else if (moveOff <= 0 && !signalledOff)
            moveOff = law::signalLeadS;
    }
    if (automatic || mission) {
        const auto& path = guide.route.path;
        const auto end = path.empty() ? p : path.back();
        repeatedApproach =
            automatic && mission && !path.empty() && mission->repeats({p, d, end, driver.layer, dayDistance});
        float busHeldM = 0;
        for (const auto& span : guide.route.busHeld)
            busHeldM += span.to - span.from;
        log("route_planned", {{"length", guide.route.length()},
                              {"steps", guide.route.steps.size()},
                              {"pilot", automatic},
                              {"stops", guide.lines.size()},
                              {"gameTime", seconds},
                              {"x", p.x},
                              {"z", p.z},
                              {"endX", end.x},
                              {"endZ", end.z},
                              {"laneGapM", path.empty() ? 0.f : distance(p, path.front())},
                              {"goalGapM", mission ? distance(end, mission->destination.p) : 0.f},
                              {"laneBlocked", guide.route.laneBlocked},
                              {"laneFallback", bool(guide.route.leftmostEnd)},
                              {"busHeldM", busHeldM}});
    }
    routeTime = 2;
    navigate();
    if (automatic && guide.route.empty() && driver.groundSpeed() < .01f) {
        automatic = false;
        say("経路が見つかりません。手動運転に戻ります", true);
    }
}
void Game::navigate() {
    nav = {};
    if (!mission && !automatic)
        return;
    const Point p = position();
    if (guide.route.empty()) {
        if (mission) {
            nav.text = "目的地の方向へ";
            nav.remaining = distance(p, mission->destination.p);
        }
        return;
    }
    const auto& r = guide.route;
    guide.along = r.project(p, guide.along - 16, guide.along + 42);
    const auto delta = mission ? distance(r.path.back(), mission->destination.p) : 0;
    nav.remaining = guide.remaining() + (delta > 55 ? delta : 0);
    nav.text = "道なりに直進";
    nav.distance = nav.remaining;
    for (int i = 3; i <= 300 && i < guide.remaining() - 1; i += 3) {
        const auto a = guide.direction(std::max(0, i - 6));
        const auto b = guide.direction(i + 5);
        const float turn = angleDelta(yawOf(a), yawOf(b));
        if (std::abs(turn) < .65f)
            continue;
        nav.turn = turn > 0 ? -1 : 1;
        nav.text = turn > 0 ? "左折" : "右折";
        nav.distance = float(i + 3);
        break;
    }
    if (nav.remaining < 40) {
        nav.text = "まもなく到着";
        nav.turn = 0;
        nav.distance = nav.remaining;
    }
    if (nav.turn && nav.distance < turnCallM && seconds - lastSpoken > turnCallGapS) {
        speak({"およそ" + std::to_string(int(std::round(nav.distance / 10) * 10)) + "メートル先、" +
                   nav.text + "です。",
               1, 1, 1, true});
        lastSpoken = seconds;
    }
}
const Notice* shownNotice(const vector<Notice>& notices) {
    const Notice* best = nullptr;
    for (const auto& n : notices) {
        const bool isBetter = !best || n.priority > best->priority ||
                              (n.priority == best->priority && n.distance < best->distance);
        if (isBetter)
            best = &n;
    }
    return best;
}
const Notice* NoticeVoice::pick(const vector<Notice>& notices, float now, float lastGuidanceAt,
                                bool guidanceDue) {
    namespace rules = orbis::rules::notice;
    std::erase_if(said, [&](const auto& entry) { return now - entry.second.first > entry.second.second; });
    const bool isBusy = guidanceDue || now - lastGuidanceAt < rules::NOTICE_AFTER_GUIDANCE_MS / 1000 ||
                        now - lastAt < rules::NOTICE_GAP_MS / 1000;
    if (isBusy)
        return nullptr;
    const Notice* best = nullptr;
    for (const auto& n : notices) {
        const bool isDue = !n.voice.empty() && !said.contains(n.key) && n.distance <= n.voiceWithin &&
                           n.distance >= n.voiceMin;
        if (!isDue)
            continue;
        const bool isBetter = !best || n.priority > best->priority ||
                              (n.priority == best->priority && n.distance < best->distance);
        if (isBetter)
            best = &n;
    }
    if (!best)
        return nullptr;
    said[best->key] = {now, best->repeatAfter};
    lastAt = now;
    return best;
}
std::optional<float> orbisAhead(const Route& route, float from, float reach, const orbis::Site& site) {
    if (route.empty())
        return std::nullopt;
    // The route's own lanes run beside the device's centreline point: through its line, a point of the route
    // lies within the kerb's offset of it. Why not the Web's segment and direction: a native Route is a
    // path of points with no Segment to name, and a route turning off before the device never comes near.
    const float s = route.project(site.line, from, from + reach + Route::tangentReach);
    const bool isThrough = distance(route.sample(s), site.line) <= site.kerb;
    const bool isAligned = dot(route.tangent(s), site.travel) >= orbis::rules::ALIGNED_COS;
    const float d = s - from;
    const bool isAhead = d > 0 && d <= reach;
    if (!isThrough || !isAligned || !isAhead)
        return std::nullopt;
    return d;
}
float followedReach(const Graph& graph, const Route& route) {
    const float straight = std::cos(orbis::rules::notice::FOLLOW_MAX_TURN * pi / 180);
    for (size_t i = 1; i < route.steps.size(); ++i) {
        const auto previous = route.steps[i - 1], next = route.steps[i];
        const auto& before = graph.roads[size_t(previous.edge)];
        const auto& after = graph.roads[size_t(next.edge)];
        // At a junction only: a street of the bundled graph bends over its short roads between two, where the
        // Web's Segment runs on whole.
        const bool atJunction = graph.nodes[size_t(before.endNode(previous.sign))].junction();
        const bool turns = dot(before.direction(previous.sign), after.direction(next.sign)) < straight;
        if (atJunction && turns)
            return route.project(next.sign > 0 ? after.a : after.b);
    }
    return route.length();
}
string noticeDistance(float metres) {
    const float tens = std::round(metres / 10) * 10;
    if (tens >= 1000) {
        char km[16];
        std::snprintf(km, sizeof km, "%.1f", double(metres) / 1000);
        return fill(words::unit_km, {{"n", km}});
    }
    return fill(words::unit_m, {{"n", std::to_string(int(std::max(10.f, tens)))}});
}
void Game::updateNotices() {
    namespace rules = orbis::rules::notice;
    if (seconds - noticesAt < rules::NOTICES_EVERY / 1000)
        return;
    noticesAt = seconds;
    const auto began = std::chrono::steady_clock::now();
    notices.list.clear();
    // navGuide.ts collect: none on foot. The taxi's driver has the navigation, not the passenger.
    const bool isAtWheel = !walking && !inTaxi();
    const Point p = position();
    // Only a device within ORBIS_RANGE in a straight line can be that far along a road: with none, no
    // street is followed (Graph::follow is a search of the graph and a trace of its lanes).
    vector<const orbis::Site*> near;
    if (isAtWheel)
        for (const auto& site : city->orbis.fixed) {
            const bool isNear = site.layer == driver.layer && distance(site.line, p) <= rules::ORBIS_RANGE;
            if (isNear)
                near.push_back(&site);
        }
    if (!near.empty()) {
        // The way ahead: the guidance's or the autopilot's route from the car, else the street followed as
        // navGuide.ts showIdle follows it (roadAhead) with nothing to guide.
        const bool isGuided = (mission || automatic) && !guide.route.empty();
        // The street followed begins where the car stands on it, give or take its lane: the spare covers that
        // and lets a device just inside ORBIS_RANGE still be reached.
        constexpr float spare = 20;
        Route followed;
        if (!isGuided)
            followed = city->graph.follow(p, direction(), rules::ORBIS_RANGE + spare, driver.car.height,
                                          false, driver.layer);
        const Route& route = isGuided ? guide.route : followed;
        const float from = isGuided ? guide.along : route.project(p, 0, spare);
        const float reach = isGuided
                                ? rules::ORBIS_RANGE
                                : std::min(rules::ORBIS_RANGE, followedReach(city->graph, followed) - from);
        for (const auto* site : near) {
            const auto d = orbisAhead(route, from, reach, *site);
            if (!d)
                continue;
            notices.list.push_back({"orbis",
                                    "orbis:" + std::to_string(site->id) + ":" + std::to_string(site->sign),
                                    fill(words::notice_orbis, {{"dist", noticeDistance(*d)}}),
                                    fill(words::notice_orbisSay, {{"limit", std::to_string(site->limit)}}),
                                    *d, rules::ORBIS_RANGE, rules::ORBIS_VOICE_MIN,
                                    rules::ORBIS_REPEAT_MS / 1000, int(rules::ORBIS_PRIORITY), site->id});
        }
    }
    const auto* shown = shownNotice(notices.list);
    const string key = shown ? shown->key : string();
    if (key != notices.shown && shown)
        log("nav_notice", {{"kind", shown->kind},
                           {"siteId", shown->siteId},
                           {"distanceM", int(std::lround(shown->distance))},
                           {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                              std::chrono::steady_clock::now() - began)
                                              .count()}});
    notices.shown = key;
    // navGuide.ts isGuidanceDue: a turn call within the distance the car covers in 5 s (40 m at least) of
    // where it is made. Why not the Web's 700/300/100 m calls: the Mac calls a turn inside turnCallM alone.
    const float lead = std::max(rules::GUIDANCE_LEAD_MIN, driver.groundSpeed() * rules::GUIDANCE_LEAD_S);
    const bool guidanceDue = nav.turn != 0 && nav.distance < turnCallM + lead;
    const auto* said = notices.voice.pick(notices.list, seconds, lastSpoken, guidanceDue);
    if (!said)
        return;
    speak({said->voice});
    log("nav_notice_said",
        {{"kind", said->kind}, {"siteId", said->siteId}, {"distanceM", int(std::lround(said->distance))}});
}
namespace {
// The front of the car from its centre, where the pilot measures stops from.
constexpr float pilotNose = 2.16f;
// How often the pilot looks ahead for walls (speedPastWalls).
constexpr int lookTicks = Game::frequency / 10;
// How far (m/s) under a speed the law reads the pilot aims, for the car overshooting the speed it is given.
constexpr float underLimit = .31f;
} // namespace
float Game::stopAhead() const {
    for (const auto& entry : guide.lines) {
        const float gap = entry.at - guide.along - pilotNose;
        const bool passed = gap < -.16f;
        if (!passed)
            return gap;
    }
    return std::numeric_limits<float>::infinity();
}
std::optional<float> Game::wallAhead(float target, float reach, bool squeeze) const {
    // The game's own tick. Why not every other one, though the probe drives up to four times a look: the
    // steering answers a longer step differently, and a probe a few cm off its car called poles clear
    // until 0.2 s before the car, back at full speed, ran into them.
    constexpr float step = 1.f / frequency, longest = 12;
    // The car is not driven quite as the probe (the speed asked for changes on the way), and grazed poles
    // by millimetres. Why not more: a wider one stopped it on streets it fits through.
    constexpr float room = .02f;
    constexpr VehicleBody roomy{playerBody.halfLength + room, playerBody.halfWidth + room};
    const float rain = prefs.rain(environment.weather);
    const auto& route = guide.route;
    Driver probe = driver;
    WallsNear walls(*city);
    float along = guide.along, gone = 0;
    for (float time = 0; gone < reach && time < longest; time += step) {
        const Pose from = probe.car;
        const float before = probe.groundSpeed();
        probe.follow(target, probe.steerTowards(guide, along), step, rain);
        along = route.project(probe.car.p, along - 1, along + 3);
        // The slope of the route's road from the car's own height. Why not the road's height itself:
        // beside a ramp (西新宿, 5 m) the route's road was not the one the car stood on, and the ramp's
        // wall lay below what the probe looked at.
        const auto on = route.stepAt(along);
        const bool mapped = bool(on);
        if (mapped) {
            const auto& road = city->graph.roads[on.edge];
            probe.car.height += road.height(probe.car.p) - road.height(from.p);
        }
        // Both sides of the tick, as the accident rules judge a pole.
        const bool counts = std::max(before, probe.groundSpeed()) * 3.6f >= law::accidentKmh;
        const auto& body = squeeze && !counts ? playerBody : roomy;
        const bool brushes = walls.meets(BodySweep(from, probe.car, body));
        if (brushes)
            return gone;
        gone += distance(from.p, probe.car.p);
        const bool halted = probe.groundSpeed() < .01f && target < .01f;
        if (halted)
            break;
    }
    return {};
}
// Guidance::checkBarriers clears the route for a car that keeps to it exactly. On streets hardly wider
// than the car, one rounding a corner runs wide of it and met the walls and poles there (17 of
// check-mac-trips' 400 trips), which the accident rules book. Slower it keeps closer to its route: the
// fastest of `brisk`, 2 m/s and `crawl` that clears them is taken. Only where even the crawl brushes a
// wall does it stop and hand over, as before a barrier. Why not a wider body in checkBarriers: it would
// close every street the car only just fits.
float Game::speedPastWalls(float request) const {
    // Far enough to stop, and the way until the next look.
    const float reach = driver.speed * driver.speed / (2 * 3.25f) + 1.5f;
    constexpr float past = 9, brisk = 3, crawl = 1.2f;
    // Up to the wall itself, so a gap the car just fits is still tried. Only at a crawl: a touch there is
    // under the speed the accident rules count. Why not the crawl with the room first: where it clears,
    // this does too, at the same speed.
    static_assert(crawl * 3.6f < law::accidentKmh);
    const auto creep = [&] { return wallAhead(std::min(request, crawl), reach, true) ? 0 : crawl; };
    // Asked for no more than the crawl, the first trial and the last would be the same drive twice.
    const bool crawling = request <= crawl;
    if (crawling)
        return creep();
    const bool clear = !wallAhead(request, reach);
    if (clear)
        return std::numeric_limits<float>::infinity();
    // Well above all of them, whichever is chosen is the same full brake until the next look, so none is
    // tried yet: from 50 km/h the trials crawled on for up to 12 s each, over 1 ms of one tick.
    Driver later = driver;
    constexpr float untilNextLook = float(lookTicks) / frequency;
    later.speed -= (physics::brakeCar + physics::gravity * std::abs(driver.grade)) * untilNextLook;
    const bool fullBrake = later.pedals(brisk, 0, prefs.rain(environment.weather)).brake >= 1;
    if (fullBrake)
        return brisk;
    for (const float slower : {brisk, 2.f}) {
        const bool clears = slower < request && !wallAhead(slower, std::max(reach, past));
        if (clears)
            return slower;
    }
    return creep();
}
float Game::frontGap() const {
    float gap = std::numeric_limits<float>::infinity();
    const auto& route = guide.route;
    if (route.empty())
        return gap;
    const auto& car = driver.car;
    for (const auto& other : traffic.cars) {
        const bool near =
            squared(other.pose.p - car.p) < 50 * 50 && std::abs(other.pose.height - car.height) < 2.25f;
        if (!near)
            continue;
        const float at = route.project(other.pose.p, guide.along, guide.along + 50);
        const bool ahead = at > guide.along && distance(other.pose.p, route.sample(at)) < body::IN_LANE;
        if (ahead)
            gap = std::min(gap, at - guide.along - playerBody.halfLength - other.dimensions().halfLength);
    }
    return gap;
}
// The autopilot's 合図 (autoDriver.ts): 発進 first, holding the car (`hold`) while it is given; then
// the route's spans, and a move across to the path where the car has drifted off it.
int Game::pilotIndicator(float dt, float request, bool& hold) {
    const bool standing = std::abs(driver.speed) < law::standingMps;
    const bool clear = stopAhead() > law::moveOffClearM && frontGap() > law::moveOffClearM;
    const bool movingOff = moveOff > 0 && request > law::movingMps && standing;
    if (movingOff && clear) {
        moveOff -= dt;
        if (moveOff <= 0)
            signalledOff = true;
        hold = true;
        return 1;
    }
    const bool movedOff = std::abs(driver.speed) > law::movingMps;
    if (movedOff || !clear)
        moveOff = 0;
    if (movedOff)
        signalledOff = false;
    // A lane line the car is about to cross on its own (still turning out of a junction close behind
    // another, it ran 1.5 m wide of the route across a line the route never crossed): the side the
    // check would count, from where the car will be in crossingLookS. Why not the route's spans
    // alone: they are the route's, and the check judges the car. Why so short: it only has to be on
    // when the check looks; the route's spans give the lead the rule asks for.
    constexpr float crossingLookS = .5f;
    const Point d = direction();
    const Point next = driver.car.p + d * (driver.groundSpeed() * crossingLookS);
    const SignalSample ahead{next, d, lawRoad(next, d), driver.groundSpeed() * 3.6f, seconds, false};
    const int crossing = signalLaw.crossing(city->graph, ahead);
    if (crossing)
        return crossing;
    // laneSignal's move across: on a road of two lanes or more each way, the path's side once the car
    // is more than MOVING_ACROSS_M off it.
    int drift = 0;
    const auto step = guide.route.stepAt(guide.along);
    const bool lanes = step && city->graph.roads[step.edge].lanes(step.sign) >= 2;
    if (lanes) {
        const float gap = dot(guide.route.sample(guide.along) - driver.car.p, left(guide.direction()));
        const bool across = std::abs(gap) > law::movingAcrossM;
        drift = across ? (gap > 0 ? -1 : 1) : 0;
    }
    return pilotSide(guide.signals, guide.along, drift);
}
// 追越し禁止 in force on the road under the car (第30条, JARTIC 53): no drawing level with a moving car it
// was right behind in its line (OvertakeLaw::passable), however it got beside it. The lane plan moves the
// autopilot across before a right turn, and on 平河町二丁目 (measure-offline-routes 0-5, b9) it moved from
// behind a car going 17 km/h into the next lane at 58 km/h and passed it there, and was booked. Kept
// behind it by its nose and that car's half length, at that car's speed along its way. Why not in the
// lane plan, waiting to move across: the plan is drawn before the traffic is known, and a car moving into
// the lane ahead of it later is the same pass. Why not the Web's way: its autopilot (autoDriver.ts) does
// not look at the rule either; this build's would be booked where the Web's is.
float Game::keepBehind() const {
    const auto passable = overtakeLaw.passable(seconds);
    const bool followsNone = passable.empty();
    if (followsNone)
        return std::numeric_limits<float>::infinity();
    const auto& car = driver.car;
    const Point facing = direction();
    const auto m = lawRoad(car.p, facing);
    const bool banned = m && city->graph.roads[m.step.edge].inForce(rules::noOvertakeCode, ruleClock());
    if (!banned)
        return std::numeric_limits<float>::infinity();
    float cap = std::numeric_limits<float>::infinity();
    for (const int id : passable) {
        const auto other = std::ranges::find(traffic.cars, id, &Traffic::Driver::id);
        if (other == traffic.cars.end())
            continue;
        // A car as far off to the side as the rule's beside (OvertakeLaw: drawn level within
        // overtakeBesideM) is not passed when drawn level, so it does not hold the car back.
        const float side = dot(other->pose.p - car.p, left(facing));
        const bool apart = std::abs(side) >= law::overtakeBesideM;
        if (apart)
            continue;
        const float along = dot(other->pose.p - car.p, facing);
        const float ahead = std::max(0.f, other->speed * dot(heading(other->pose.yaw), facing));
        const float gap = along - pilotNose - other->dimensions().halfLength;
        cap = std::min(cap, ahead + physics::stoppingSpeed(std::max(0.f, gap), 3.25f));
    }
    return cap;
}
// 路線バス等専用通行帯 (第20条の2第1項): where the rule counts the car in the leftmost lane
// (countedInBusLane), the autopilot keeps to BUS_LANE_MIN_KMH, which the rule does not count, until it is
// across in lane 1. The lane plan takes lane 1 there (RouteLanes::busLanesAt), but it starts the move where
// the car is: setting off from the kerb, the plan's slope leaves 16–17.5 m counted in the leftmost lane,
// 2.26 s with the way clear and over BUS_LANE_HELD_MS behind a car pulling away slowly (the b10 review: a car
// at 10 km/h 10 m ahead held it 4.5 s). Why not a plan that leaves the lane sooner: the slope is the move the
// lane-change checks allow, and a car ahead sets the speed whatever the plan. Why not hold back only once the
// time has nearly run: slowing from speed takes most of the 3 s itself. The Web's autopilot keeps to the
// leftmost lane and is booked there (knowledge/mac-bus-lane-law.md).
// 優先通行帯 (第20条の2第2項) the same way, to BUS_PRIORITY_MIN_KMH where that rule counts the car
// (countedInBusPriority: a bus behind in its line): from the kerb behind a car at 7 km/h with a bus 10–18 m
// behind, the pilot was held in the leftmost lane over MOVE_OUT_MS and booked (the b10 review's third look).
// Why not whenever the car is in the leftmost lane of a 24: the rule counts nothing without a bus behind,
// and crawling off every kerb of one would be slow for no rule. Why not moving out faster: the plan's slope
// and SIGNAL_LEAD fix how soon the car is across (checkBusPriorityMoveOut).
float Game::keepOutOfBusLane() const {
    const Point facing = direction();
    const auto m = lawRoad(driver.car.p, facing);
    const auto at = ruleClock();
    const Route* route = busLaneRoute();
    // Both read, not the first that holds: where the two rows cover the same way, BUS_LANE_MIN_KMH alone
    // still counts the car in the 優先通行帯 with a bus behind.
    float cap = std::numeric_limits<float>::infinity();
    const bool isCountedInLane =
        countedInBusLane(city->graph, m, driver.car.p, facing, at, route, guide.along);
    if (isCountedInLane)
        cap = std::min(cap, law::busLaneMinKmh / 3.6f - underLimit);
    const bool isCountedInPriority =
        countedInBusPriority(city->graph, m, driver.car.p, facing, at, route, guide.along, busesSeen());
    if (isCountedInPriority)
        cap = std::min(cap, law::busPriorityMinKmh / 3.6f - underLimit);
    return cap;
}
void Game::pilot(float dt) {
    // Every tick, not once as the pilot starts: the Web's 簡単操作 (carControls.ts autoOperate) keeps the
    // belt fastened the same way, so taking it off with the pilot on does not leave it off.
    driver.belt = true;
    // A tile can disappear at speed. Keep braking until control can be
    // handed back at rest, even if the next stretch is no longer mapped.
    const bool mapped = !guide.route.empty();
    const bool interrupted = !mapped || repeatedApproach;
    auto& car = driver.car;
    if (mapped)
        guide.along = guide.route.project(car.p, guide.along - 3, guide.along + 12);
    driver.routed = mapped ? guide.route.stepAt(guide.along).edge : -1;
    const float turn = driver.steerTowards(guide);
    guide.rulesAt = ruleClock();
    pilotHornAhead();
    const float braking = std::max(0.f, driver.speed - .8f);
    const float desired =
        mapped ? guide.speedFor(*city, seconds, driver.speed, pilotNose, dt, 1, true) : braking;
    const float safe = traffic.safeSpeed(car, driver.speed, pilotNose, nullptr, mapped ? &guide : nullptr);
    const float request = interrupted ? std::min(braking, desired) : desired;
    const float wanted = std::min(
        {request, safe, limit > 0 ? limit / 3.6f - underLimit : 6.5f, keepBehind(), keepOutOfBusLane()});
    const bool look = ticks % lookTicks == 0;
    if (look)
        wallSpeed = mapped ? speedPastWalls(wanted) : std::numeric_limits<float>::infinity();
    const float speed = std::min(wanted, wallSpeed);
    bool hold = false;
    const int signal = pilotIndicator(dt, speed, hold);
    driver.follow(hold ? 0.f : speed, turn, dt, prefs.rain(environment.weather));
    // Set after the move: Driver::advance cancels a lamp as the wheel comes back, and a new signal
    // starts its own count of the wheel's turn.
    const bool changed = signal != pilotSignal;
    if (changed)
        driver.indicatorTurn = 0;
    pilotSignal = signal;
    driver.indicator = signal;
    const bool atWall = wallSpeed <= 0 || (guide.blockedAt && *guide.blockedAt - guide.along < 1.6f);
    // A blocked light can take a whole cycle to clear. Wait through
    // several cycles, restarting the clock as soon as traffic can move.
    const bool stopped = driver.groundSpeed() < .01f;
    const bool waitingForTraffic = stopped && safe < .01f;
    trafficWaitTicks = waitingForTraffic ? trafficWaitTicks + 1 : 0;
    const bool gridlock = trafficWaitTicks >= 3 * Signal::longestCycle() * frequency;
    const bool handover = (interrupted || atWall || gridlock) && stopped;
    if (!handover)
        return;
    // A new survey that comes in the last metres plans no road on to the goal beside the car: it has brought
    // the car there, and gives it back as at any other goal.
    const bool isThere = !mapped && mission && mission->reaches(car.p, false);
    if (isThere) {
        arrive();
        return;
    }
    automatic = false;
    driver.halt();
    const auto reason = gridlock           ? "前方の渋滞が解消しないため自動運転を解除しました"
                        : repeatedApproach ? "同じ経路を繰り返すため停車しました"
                        : !mapped          ? "この先の経路が見つからないため停車しました"
                                           : "前方の障害物のため停車しました";
    say(reason, true);
}
void Game::reportContact(float own, Impact impact, Struck what, const std::optional<Traffic::Contact>& hit,
                         float victim) {
    const bool person = hit && hit->person;
    // The forward speed, as main.ts reads vehicle.speedKmh() after the step the blow fell in.
    const float after = std::abs(driver.speed);
    const bool judged =
        person ? isPersonAccident(own * 3.6f, victim * 3.6f) : isBlowAccident(what, after * 3.6f, own * 3.6f);
    // Suppress the repeated impulses of a scrape without masking a
    // subsequent incident of a different kind. Charges have their own timer.
    auto& last = person                   ? lastImpact.pedestrian
                 : hit                    ? lastImpact.vehicle
                 : what == Struck::Post   ? lastImpact.post
                 : what == Struck::Ground ? lastImpact.ground
                                          : lastImpact.wall;
    constexpr float scrapeS = 2;
    const bool begins = seconds - last.at > scrapeS;
    last.at = seconds;
    const bool slight = (person ? own : impact.closing) <= 1.5f;
    // The Web judges a contact once, as it begins, however slightly the two close: brushing a building
    // at 30 km/h is an accident. Why not every slight touch: each tick of a scrape is one here, and a
    // long scrape was booked again every ACCIDENT_COOLDOWN_MS. A person struck stops the car, so
    // theirs never repeats.
    const bool accidental = judged && (person || begins || !slight);
    const bool repeated = seconds - last.told <= scrapeS && !(person && accidental);
    const bool unremarkable = slight && !accidental;
    if (unremarkable || repeated)
        return;
    last.told = seconds;
    const TraceSpan scope("impact");
    const auto& car = driver.car;
    Json row = {{"speed", own},        {"person", person},   {"vehicle", hit && !person},
                {"gameTime", seconds}, {"x", car.p.x},       {"z", car.p.z},
                {"yaw", car.yaw},      {"pilot", automatic}, {"closingMps", impact.closing},
                {"accident", judged}};
    if (person)
        row["victimMps"] = victim;
    else {
        static constexpr const char* names[] = {"vehicle", "building", "post", "ground"};
        row["struck"] = names[size_t(what)];
        row["speedAfter"] = after;
    }
    const bool impulse = impact.impulse > 0;
    if (impulse)
        row["impulseNs"] = impact.impulse;
    if (hit) {
        row["participant"] = {
            {"id", hit->id}, {"speed", hit->speed}, {"x", hit->position.x}, {"z", hit->position.z}};
        if (!person)
            row["participant"]["massKg"] = hit->index ? traffic.cars[*hit->index].mass() : parked->mass();
    }
    log("contact", std::move(row));
    // main.ts onAccident tells the pursuit of every accident (a stop right after one is a crash stop).
    if (accidental)
        police.crashed(seconds);
    const bool ours = accidental && !inTaxi();
    // With the rules off nothing is booked (enter refuses it), but the one hurt still needs an ambulance:
    // main.ts starts the accident whatever ゴッドモード says.
    const bool isAccident = ours && (prefs.rules || person);
    if (!isAccident || !prefs.rules)
        say("接触しました　後退または R で復帰", true);
    if (!isAccident)
        return;
    constexpr float cooldown = law::accidentCooldownMs / 1000;
    const int careless = book(charge(law::Kind::safeDriving), cooldown, own, Ticket::Detector::Accident);
    if (!person)
        return;
    const int injury = book(injuryTicket(victim * 3.6f), cooldown, own, Ticket::Detector::Accident);
    // In a pursuit: 過失運転致傷 or 危険運転致傷 (pursuitDirector.ts onInjury), and no accident to report:
    // the police are there. The car stands where the blow stopped it (contacts halts it) and the chase ends
    // as the crash it is.
    if (police.chase) {
        traffic.knockDown(hit->id, false);
        vector<int> records;
        for (const int id : {careless, injury})
            if (id)
                records.push_back(id);
        police.injured(*this, own * 3.6f, injury, records);
        automatic = false;
        return;
    }
    startIncident(hit->id);
    automatic = false;
    driver.hazards = true;
}

void Game::contacts(const Pose& before) {
    auto& car = driver.car;
    const auto* unattended = parked ? &parked->car : nullptr;
    // Read once: a standing car pushed by the first blow does not move by itself in the second.
    const float entering = driver.groundSpeed();
    // Resolving a corner against one wall may put it against the next.
    for (int i = 0; i < 4; ++i) {
        const BodySweep sweep(before, car);
        const auto wall = sweep.walls(*city);
        const auto hit = traffic.firstContact(sweep, unattended);
        const bool clear = !wall && !hit;
        if (clear)
            return;
        const bool participant = hit && (!wall || hit->patch.fraction < wall->fraction);
        if (participant && hit->person) {
            // Pedestrians stop the car and lie where they were struck. They are
            // never projected away by the vehicle solver.
            const auto& person = traffic.people[*hit->index];
            const auto v = driver.velocity() + left(hit->patch.arm) * driver.yawRate;
            const auto relative = v - unit(person.end - person.start) * hit->speed;
            const auto closing = std::max(0.f, -dot(relative, hit->patch.normal));
            const bool cyclist = person.pose.model == "bicycle";
            const float kg = physics::adultKg + (cyclist ? physics::bicycleKg : 0);
            const float victim = struckSpeed(hit->patch, driver.bodyAtContact(), closing, kg);
            const float own = driver.groundSpeed();
            car = before;
            reportContact(own, {closing}, hit->patch.what, hit, victim);
            driver.halt();
            return;
        }
        const bool dynamic = participant && hit->index.has_value();
        // A police unit's car (main.ts collision drain): was it hit on purpose? Judged on the blow as it
        // begins, before collide changes either speed, once per CONTACT_COOLDOWN_MS a unit.
        const auto* struck = dynamic ? &traffic.cars[*hit->index] : nullptr;
        auto* officers = struck && struck->official && prefs.rules ? police.unit(struck->id) : nullptr;
        const bool fresh = officers && seconds >= officers->touchedUntil;
        if (fresh) {
            officers->touchedUntil = seconds + pursuit::rules::CONTACT_COOLDOWN_MS / 1000;
            const Point ahead = heading(car.yaw);
            const Point toUnit = unit(struck->pose.p - car.p);
            const auto angle = float(std::acos(clamp(dot(toUnit, ahead), -1.f, 1.f)) / rad);
            pursuit::UnitImpact impact;
            impact.playerKmh = entering * 3.6f;
            impact.unitKmh = struck->speed * 3.6f * dot(heading(struck->pose.yaw), ahead);
            impact.angleDeg = angle;
            impact.throttle = keys.throttle;
            police.unitHit(*this, struck->id, impact);
        }
        const auto& patch = participant ? hit->patch : *wall;
        const Impact impact = driver.collide(patch, dynamic ? &traffic.cars[*hit->index] : nullptr);
        reportContact(entering, impact, patch.what, participant ? hit : std::nullopt);
        const bool stopPilot = automatic && !dynamic;
        if (stopPilot) {
            automatic = false;
            driver.halt();
            say("障害物のため停車しました", true);
        }
    }
    // In a tight wedge an impulse at one corner can close the opposite
    // gap. Never accept unresolved travel when the iteration budget runs out.
    const BodySweep last(before, car);
    const bool blocked = last.walls(*city) || traffic.firstContact(last, unattended);
    if (blocked) {
        car = before;
        driver.halt();
    }
}

void Game::movement(float dt) {
    if (automatic && keys.manual() && !inTaxi() && !walking) {
        automatic = false;
        say("手動運転に切り替えました");
    }
    // Before the walk's return: getting out forgets the hold, as do the autopilot and a taxi.
    deckHold = stepDeckHold(deckHold, {keys.throttle, driver.engine, !walking && !inTaxi(), automatic});
    if (walking) {
        walkYaw = std::remainder(walkYaw + keys.turn * dt * 2.35f, 2 * pi);
        const float stride = (keys.throttle - keys.brake) * dt * (keys.run ? 4.65f : 1.48f);
        const bool standing = stride == 0;
        if (standing)
            return;
        const auto q = foot + heading(walkYaw) * stride;
        const auto y = footHeight(q);
        const bool clear =
            !BodySweep(driver.car, driver.car).crossesWalk(foot, q, y) && walkClear(foot, q, y);
        if (clear) {
            foot = q;
            walkPhase += stride * 5.1f;
        }
        return;
    }
    auto& car = driver.car;
    const Pose before = car;
    const auto previousRemainder = driver.positionRemainder;
    if (!automatic)
        driver.routed = -1;
    if (automatic)
        pilot(dt);
    else if (inTaxi())
        driver.advance({0, 0, 0, true}, dt, 0);
    else if (deckHold != DeckHold::None)
        // Held as the taxi's car is, on the handbrake with no pedal: neither rolling nor backing. Why not
        // the Web's kinematic body: the Mac's wheels already hold on a grade (Vehicle.cpp longitudinal);
        // what a held car must not do is take the brake at a standstill as reverse.
        driver.advance({0, 0, 0, true}, dt, prefs.rain(environment.weather));
    else
        driver.advance(keys, dt, prefs.rain(environment.weather));
    if (squared(car.p - city->center) > 1100 * 1100 && !relocation) {
        car = before;
        driver.halt();
        refresh = true;
        say("周辺の道路を読み込んでいます");
        return;
    }
    // Both ends of a sweep must include the suspension height for that
    // instant. Updating it afterwards can put the bumper inside another car.
    driver.updateBody(*city, dt);
    const bool moved = before.p != car.p || before.yaw != car.yaw;
    if (moved) {
        const Point predicted = car.p;
        contacts(before);
        const bool corrected = car.p != predicted;
        if (corrected)
            driver.refitWheels(*city);
    }
    const float displacement = length((car.p - before.p) + (driver.positionRemainder - previousRemainder));
    if (displacement > .00001f) {
        didMove = true;
        dayDistance += displacement;
        record.distance += displacement;
        taxiDistance += inTaxi() ? displacement : 0;
    }
    if (inTaxi() && driver.groundSpeed() < 10 / 3.6f)
        taxiDistance += dt * 232 / 85;
    checkRules();
    checkOrbis(before);
}
void Game::rainOnGlass() {
    if (!prefs.rainGlass()) {
        // Switched off: a fresh glass, so the drops are gone when switched on again. The Web only
        // stops stepping its one RainGlass (and keeps the old drops); the plan asked for a dry glass
        // (knowledge/metal-desktop.md). Here in the tick rather than in each place that sets the
        // preference (configure, the settings row, a restored save).
        if (glassStepped)
            glassRain = windshieldRain();
        glassStepped = false;
        return;
    }
    // Only from the driver's seat, as the Web: elsewhere the drops stay as they were. Why not every
    // view: the glass is drawn from the seat alone, and the Web pays nothing for it elsewhere. The
    // wipers here keep sweeping in every view, so the first step back in the seat wipes the band they
    // moved through meanwhile (the Web's blades stop with the glass).
    if (!driverSeat())
        return;
    // Stepped dry as well, so the blades' last angles stay current for the first wipe in rain.
    // The tick's 1/120 in double: the float dt would gain a step every 44 hours of play.
    const auto angles = bladeAngles(driver.wiperSwing());
    glassRain.step(1. / frequency,
                   {prefs.rainMmH(environment.weather), driver.speed, {angles[0], angles[1]}});
    glassStepped = true;
}
charm::ChassisSample Game::chassisAt(charm::D3 point) const {
    using charm::D3;
    const auto& car = driver.car;
    // The body's turn as Pose::body builds it: yaw, then pitch about the car's X, then roll about Z.
    const charm::DQ turned = simd_quaternion(double(car.yaw), D3{0, 1, 0});
    const charm::DQ pitched = simd_mul(turned, simd_quaternion(double(car.pitch), D3{1, 0, 0}));
    const charm::DQ rotation = simd_mul(pitched, simd_quaternion(double(car.roll), D3{0, 0, 1}));
    const D3 arm = simd_act(rotation, point);
    const D3 origin{car.p.x, double(car.height) + physics::rideHeight, car.p.z};
    // The velocity from the driving model, not from the change in position: Why not the position's
    // change: kilometres from the origin its float steps would read as an acceleration's noise
    // (the Web's charmRig.ts takes the chassis' own velocity for the same reason).
    const Point v = driver.velocity();
    const D3 spin = D3{0, driver.yawRate, 0} + simd_act(turned, D3{driver.pitchRate, 0, 0}) +
                    simd_act(pitched, D3{0, 0, driver.rollRate});
    return {origin + arm, D3{v.x, driver.verticalSpeed, v.z} + simd_cross(spin, arm), rotation, spin};
}
void Game::hangCharms() {
    const bool bare = prefs.charm == charm::none;
    if (bare) {
        charms.reset();
        return;
    }
    // Every other tick, the Web's 1/60 s physics step (two of the rig's own steps). Why not every tick:
    // MAX_ACCEL and the smoothing act on one sample's acceleration, so a stop within one tick (a crash)
    // would throw the charms half as hard as on the Web.
    constexpr int ticksPerSample = int(charm::SAMPLE_S * frequency + .5);
    const bool isBetweenSamples = ticks % ticksPerSample != 0;
    if (isBetweenSamples)
        return;
    // Only in the player's own car: in a taxi it stands parked, and the taxi has none of the player's.
    if (inTaxi())
        return;
    // A new choice is hung afresh: the new rig's first follow seats it.
    const bool chosenAgain = !charms || charms->choice() != prefs.charm;
    if (chosenAgain)
        charms = std::make_unique<charm::CharmRig>(charm::cabinOf(cabin), prefs.charm);
    charms->follow(chassisAt(charms->cabin().hang), charm::SAMPLE_S);
}
void Game::turnGateBars(float dt) {
    for (const auto& plan : city->entrances) {
        if (!plan.gate)
            continue;
        const auto here = [&](const Pose& car) { return entrance::isAtGate(*plan.gate, car.p, car.height); };
        // The player's car on foot and in a taxi too, unlike the Web (main.ts passes it only while it is
        // driven): it still stands there, and the bar would come down through it.
        const bool wanted =
            here(driver.car) || (parked && here(parked->car)) ||
            std::ranges::any_of(traffic.cars, [&](const Traffic::Driver& other) { return here(other.pose); });
        auto bar = std::ranges::find(gateBars, plan.run, &entrance::Bar::run);
        const bool resting = bar == gateBars.end();
        if (resting && !wanted)
            continue;
        if (resting) {
            bar = gateBars.insert(bar, {plan.run, 0});
            log("gate_bar", {{"run", plan.run}, {"open", true}});
        }
        bar->angle = entrance::turnBar(bar->angle, wanted, dt);
        if (bar->angle > 0)
            continue;
        gateBars.erase(bar);
        log("gate_bar", {{"run", plan.run}, {"open", false}});
    }
}
void Game::tick(float dt) {
    seconds = float(double(++ticks) / frequency);
    noticeTime = std::max(0.f, noticeTime - dt);
    timeHorn(dt);
    if (police.holdCar())
        // Stopped at the roadside for the police (pursuitDirector.ts holdCar): nothing the keys do moves it
        // until the stop is over. Why at once for a story that begins on the move (after an identification)
        // and not on the handbrake as the Web's: the panel covers the road, so the car would slide, unseen
        // and unsteered, into whatever is ahead (knowledge/mac-police.md).
        driver.halt();
    else
        movement(dt);
    hangCharms();
    hintCharm(dt);
    // A strobe done is let go (orbis.ts update), so the frame and the state list only those still lit.
    std::erase_if(orbisWatch.flashes,
                  [&](const OrbisWatch::Lit& f) { return seconds - f.at >= orbis::rules::FLASH_MS / 1000; });
    updateNotices();
    // The town loading under a car it stopped (movement): the car did not stop for the police.
    if (refresh)
        police.holdStop(Police::reloadHoldS);
    driver.updateLights(seconds, moment().hour, prefs.rain(environment.weather),
                        driver.braking || driver.groundSpeed() < .01f, form == RoadForm::Tunnel);
    driver.advanceWipers(dt);
    rainOnGlass();
    // The police units drive with the town's traffic off too (Traffic::tick's ambient): their cars are in
    // its pool, and only the town's cars and people wait for 車・歩行者.
    // A story told runs on the same step (Police::direct): it would otherwise hold the car for good with the
    // police off and no unit left (the API's story). So does an accident (updateIncident).
    const bool flows = prefs.traffic || police.enabled || traffic.hasOfficial() || police.story || accident;
    // Nothing flows, nothing to catch up: a car put down after a minute stood still would otherwise take
    // the whole minute as its first step (and jump, or count it as standing).
    flowTime = flows ? flowTime + dt : 0;
    if (flows && flowTime >= 1 / 30.f) {
        const auto user = trafficPlayer();
        police.update({*city, traffic, user, seconds});
        traffic.tick(*city, user, seconds, flowTime, automatic ? &guide : nullptr,
                     prefs.rain(environment.weather), prefs.traffic);
        // The pursuit on the same step as the units it reads: its stages count the traffic's seconds.
        police.direct(*this, flowTime);
        updateIncident(flowTime);
        flowTime = 0;
    }
    // By the tick, not the frame: a recorded run turns them the same whatever its frames.
    turnGateBars(dt);
    checkParked();
    const bool idle = driver.engine && !walking && !automatic && !inTaxi() && driver.groundSpeed() < .06f;
    stationary = idle ? stationary + dt : 0;
    if (stationary >= 75) {
        say("停車中は E でエンジンを停止できます");
        stationary = 0;
    }
    viewYaw += angleDelta(viewYaw, driver.car.yaw) * (1 - std::exp(-dt * 7));
    turnReset -= dt;
    if (turnReset < 0 && driver.groundSpeed() > 1) {
        orbit = approach(orbit, 0, dt, 2);
        tilt = approach(tilt, 0, dt, 2);
    }
    followView(dt);
    // As farLights.ts update: the streams stand still while the lights are out.
    const float farHour = moment().hour;
    const bool farLit = farLights().lit > 0;
    if (farLit)
        far::advance(farGone, farHour, dt);
    statusTime -= dt;
    routeTime -= dt;
    // Not once the police took the driver off the road on this tick (a story's end shows 逮捕 or the day's
    // end, a stop its ticket): what it does with a place reached would open 走行記録 over that page.
    const bool looks = statusTime <= 0 && playing();
    if (looks) {
        statusTime = .155f;
        environmentUpdate();
        visit();
        navigate();
        const bool atEnd = !guide.route.empty() && guide.remaining() < 2;
        if (mission) {
            const bool nearby = mission->reaches(position(), atEnd);
            const bool stopped = driver.groundSpeed() < .01f;
            const bool done = nearby && (!automatic || (atEnd && stopped));
            if (done)
                arrive();
            else if (mission->seconds > 0 && leftTime() <= 0) {
                stopGuide();
                say("時間切れ　N で次のミッションへ", true);
            }
        }
        const bool policeDone = dayEndDue && !police.enforcing();
        if (policeDone) {
            dayEndDue = false;
            previous = Screen::Road;
            setScreen(Screen::Record);
        }
        if ((mission || automatic) && routeTime <= 0) {
            const bool leftRoute =
                guide.route.empty() || distance(position(), guide.route.sample(guide.along)) > 11;
            // A destination off the network can leave no further road.
            // Replacing the last metres with an empty route while moving
            // hands the car back at speed before the pilot has braked.
            const bool ready = !automatic || driver.groundSpeed() < .01f;
            const bool extend = !mission || (ready && !mission->reaches(position(), atEnd));
            const bool needsMore = guide.remaining() < 12 && extend;
            // Past the turn after a wall the planned lanes met (Guidance::planDrive's fallback in the
            // leftmost lanes): the lanes are planned again, so a turn to the right further on is taken from
            // the right lane, not from the kerb lane across a yellow lane line. Why at or past where that
            // step begins, not while on it: a piece of a junction a few metres long is passed between two
            // looks at the route.
            const auto& route = guide.route;
            const auto fallbackEnd = std::find(route.source.begin(), route.source.end(), route.leftmostEnd);
            const bool hasFallback = automatic && route.leftmostEnd && fallbackEnd != route.source.end();
            const bool pastFallback =
                hasFallback && guide.along >= route.at[size_t(fallbackEnd - route.source.begin())];
            if (leftRoute || needsMore || pastFallback)
                replan();
        }
    }
    if (ticks % (5 * frequency) == 0) {
        const Point p = position();
        log("simulation", {{"tick", ticks},
                           {"gameTime", seconds},
                           {"speed", driver.speed},
                           {"distance", dayDistance},
                           {"x", p.x},
                           {"z", p.z},
                           {"yaw", driver.car.yaw},
                           {"pilot", automatic},
                           {"tickets", tickets.size()}});
    }
    // The roadside stop is not recorded: its 「そのときの映像を見る」 replays the moment it was stopped for,
    // which the stop's own frames would push out of the 24 s the recording keeps. The Mac's own (the Web
    // keeps 5 minutes and a clip per violation: Game::replayFrames).
    const bool recorded = !police.stop;
    if (recorded && --historyTicks <= 0) {
        historyTicks = frequency / replayHz;
        replay.push_back(frame());
        if (replay.size() > size_t(replayFrames))
            replay.pop_front();
    }
}
void Game::update(float elapsed) {
    menuTime += elapsed;
    // On menuTime, which runs on every screen: the phone pauses the game right after it books, and
    // `seconds` would hold its seal on the screen.
    std::erase_if(stamps, [this](const Stamp& s) { return menuTime - s.born >= stampGone(s.severe); });
    if (screen == Screen::Replay) {
        replayTime += elapsed;
        if (replayTime * replayHz >= float(replay.size()))
            replayTime = 0;
        return;
    }
    if (!playing() || relocation || covered())
        return;
    constexpr float dt = 1.f / frequency;
    // Frame times arrive as floats. Snap within float roundoff at a tick boundary,
    // otherwise 50 Hz can apply the next input to tick 120 instead of tick 121.
    pendingTicks += double(clamp(elapsed, 0.f, .1f)) * frequency;
    constexpr double tolerance = 1e-5;
    while (pendingTicks >= 1 - tolerance && playing()) {
        tick(dt);
        pendingTicks -= 1;
    }
    const bool discard = pendingTicks < tolerance || !playing();
    if (discard)
        pendingTicks = 0;
}
float Game::replayProgress() const {
    return replay.empty() ? 0 : replayTime * replayHz / float(replay.size());
}
float Game::viewAngle() const {
    const int mode = screen == Screen::Title ? 0 : camera;
    const float base = walking ? walkYaw : mode == 1 || mode == 2 ? driver.car.yaw : viewYaw;
    return base + orbit + (keys.reverseView ? pi : 0);
}
int Game::viewMode() const {
    const int mode = screen == Screen::Title ? 0 : camera;
    return mode | (keys.reverseView ? 8 : 0) | (walking ? 16 : 0) | (inTaxi() ? 32 : 0);
}
void Game::settleView() {
    lastViewMode = viewMode();
    lastViewAngle = viewAngle();
    viewSwing = 0;
}
// main.ts: the view's yaw rate from one step to the next, smoothed by MotionBlur.update. Every
// writer of the camera and the rear view (the menu, the API, the window's keys, the benchmarks)
// shows here as a change of viewMode, so a cut is caught without hooking each of them. The orbit is
// not in viewMode: the writers that set it at once (configure's yaw, resetView) call settleView,
// and the mouse's drag is a real turn.
// Why not the Web's way, any jump counted as a turn: the rear view is a jump of π, and the swing
// would smear the street sideways for half a second.
// Why no floor under dt as main.ts has (1e-3): the tick is fixed at 1/frequency, never 0.
void Game::followView(float dt) {
    const bool cut = viewMode() != lastViewMode;
    if (cut)
        settleView();
    const float angle = viewAngle();
    const float rate = angleDelta(lastViewAngle, angle) / dt;
    viewSwing = optics::followSwing(viewSwing, rate, dt);
    lastViewAngle = angle;
}
// How lit the far lights are under the 遠くの車の光 row of now, at an hour and a rain (farLights.ts update).
static float farLitAt(int mode, float hour, float rain) {
    const bool on = far::mode(mode).reach > 0;
    return on ? far::litAt(daylightAt(hour).night, isRaining(rain)) : 0.f;
}
far::FarFrame Game::farLights() const {
    const float hour = moment().hour;
    const float rain = prefs.rain(environment.weather);
    return {far::phaseOf(farGone),
            {far::streamAt(far::Street, hour).fill, far::streamAt(far::Expressway, hour).fill},
            farLitAt(prefs.farLights, hour, rain),
            far::mode(prefs.farLights).reach,
            position()};
}
Effects Game::effects() const {
    Effects result;
    result.bloom = prefs.bloom();
    result.shadowMap = shadowMapSize(prefs.graphics);
    result.reflections = surfaceLevel(prefs.graphics, "reflections");
    result.windows = surfaceLevel(prefs.graphics, "windows");
    result.wetRoads = surfaceLevel(prefs.graphics, "wetRoads");
    result.motionBlur = prefs.motionBlur;
    result.lensFlare = prefs.lensFlare;
    return result;
}
Frame Game::frame() const {
    if (screen == Screen::Replay && !replay.empty()) {
        // The poses as recorded, but still: the Web stops the blur in a replay. The 画質 rows are the
        // ones of now, as the Web's replay (replay.ts records only the poses) draws with
        // GRAPHICS.settings. Why not keep the recorded rows: lowering the 画質 to watch a replay
        // would draw it at the old cost, and a recording across a change would switch the shadow
        // map and the reflection cube half way through.
        Frame recorded = replay[std::min(replay.size() - 1, size_t(replayTime * replayHz))];
        recorded.blurOn = false;
        recorded.effects = effects();
        recorded.glass = prefs.rainGlass() ? &glassRain : nullptr;
        recorded.far.reach = far::mode(prefs.farLights).reach;
        recorded.far.lit = farLitAt(prefs.farLights, recorded.hour, recorded.rain);
        return recorded;
    }
    Frame result = view();
    if (prefs.traffic || traffic.hasOfficial() || accident)
        traffic.render(result);
    if (parked)
        result.traffic.push_back(parked->car);
    police.render(result, *this);
    if (wardens || tagShown())
        renderWardens(result);
    if (accident)
        for (const auto* vehicle : {&accident->ambulance, &accident->police})
            if (vehicle->shown())
                result.traffic.push_back(
                    Traffic::emergencyLit(vehicle->pose, result, pursuit::rules::RESPONDER_BLINK_MS));
    for (const auto& plan : city->entrances) {
        if (!plan.gate)
            continue;
        const auto bar = std::ranges::find(gateBars, plan.run, &entrance::Bar::run);
        result.gateBars.push_back(entrance::barPose(*plan.gate, bar == gateBars.end() ? 0.f : bar->angle));
    }
    if (mission) {
        result.destination = mission->destination.p;
        for (int i = 9; i <= 65 && i < guide.remaining(); i += 9) {
            const auto step = guide.route.stepAt(guide.along + i);
            if (!step)
                continue;
            const auto& road = city->graph.roads[step.edge];
            const auto point = guide.route.sample(guide.along + i);
            result.arrows.push_back(pose(point, road.height(point) + .12f, yawOf(guide.direction(i))));
        }
    }
    return result;
}
Frame Game::view() const {
    Frame result;
    result.car = driver.car;
    if (inTaxi())
        result.car.model = "taxiHi";
    result.clock = seconds;
    result.speed = driver.speed;
    const auto now = moment();
    result.hour = now.hour;
    result.day = season::dayOfYear(now.date);
    result.tide = tideNow();
    result.dayOff = city->dayOff;
    result.rain = prefs.rain(environment.weather);
    result.rainMmH = prefs.rainMmH(environment.weather);
    result.effects = effects();
    result.far = farLights();
    result.wipers = driver.wipers;
    result.sweep = driver.wiperSwing();
    result.glass = prefs.rainGlass() ? &glassRain : nullptr;
    if (charms && !inTaxi()) {
        const auto chains = charms->poses();
        result.charms.count = std::min(int(chains.size()), int(result.charms.chains.size()));
        for (int i = 0; i < result.charms.count; ++i)
            result.charms.chains[size_t(i)] = chains[size_t(i)];
    }
    result.rpm = driver.rpm();
    result.indicator = driver.indicator;
    result.handbrake = keys.handbrake;
    result.fuel = 1.f - saturate(dayDistance / 520000.f);
    result.temperature = .49f * saturate(seconds / 240.f);
    const bool lights = driver.illuminated(result.hour, result.rain, form == RoadForm::Tunnel);
    result.headlights = lights;
    result.car.lights.x = lights ? (driver.high ? 2.f : 1.f) : 0.f;
    const auto p = position();
    const float y = walking ? footHeight(p) : result.car.height;
    const bool title = screen == Screen::Title;
    const bool rear = keys.reverseView;
    const int mode = title ? 0 : camera;
    const auto d = heading(viewAngle());
    // A cut made since the last tick (the camera action, the rear view key) is not followView's yet:
    // the new view must not carry the old one's turn for that frame. Why not settle in each action:
    // every writer of the camera would need the hook, which followView's viewMode check exists to avoid.
    const bool cutSinceTick = viewMode() != lastViewMode;
    result.yawRate = cutSinceTick ? 0 : viewSwing;
    result.blurOn = playing() && !walking && !inTaxi();
    // The roadside stop's shots own the view (pursuitDirector.ts filming): the car seen from outside, the
    // cockpit off. Each shot is a cut, its camera still or backing off slowly: no turn to blur.
    const auto shot = police.shotCamera(*this);
    if (shot) {
        result.camera = *shot;
        result.showCar = true;
        result.cockpit = false;
        result.yawRate = 0;
    } else if (walking) {
        const float stride = std::sin(walkPhase) * .52f;
        result.walkers.push_back({foot, y, walkYaw, stride, 1, rgb(0x295a83)});
        result.camera = {xyz(p - d * (zoom * 4.3f), y + 2.15f + tilt * 3), xyz(p + d * 3, y + 1.35f), 55};
    } else if (driverSeat()) {
        result.cockpit = !rear;
        result.showCar = !rear;
        // The eye rides the cockpit model's own matrix (addCar), as the Web camera rides DriverEye.
        // Not a level eye nudged down by pitch: the dashboard then swam against the camera and a
        // roll never leaned the horizon.
        const Mat body = result.car.body();
        const F3 eye = transform(body, cabin.eye);
        const F3 seated = simd_normalize(F3{0, -(1.55f + tilt * 6) / 16, 1});
        const F3 look = xyz(simd_mul(simd_mul(body, yaw(orbit + (rear ? pi : 0))), extend(seated, 0)));
        result.camera = {eye, eye + look * 16, 67, xyz(body.columns[1])};
    } else if (mode == 2) {
        result.showCar = false;
        result.camera = {xyz(p + d * 1.15f, y + 1.24f), xyz(p + d * 19, y + .89f - tilt * 7), 62};
    } else if (mode == 3) {
        result.camera = {xyz(p - d * 8, y + 46 * zoom), xyz(p + d * 4, y), 50};
    } else {
        float range = zoom * (mode == 4 ? 13.5f : title ? 8.9f : 8.f) + std::abs(driver.speed) * .044f;
        const float elevation = mode == 4 ? 6.2f : title ? 2.02f : 3.18f;
        Point eyePoint = p - d * range;
        const Point focus = p + d * (title ? 6.5f : 7.8f);
        const float lift = (elevation + tilt * 4) * std::sqrt(zoom);
        for (int k = 4; k <= 20; ++k) {
            const float f = k / 20.f;
            if (!city->blocked(mix(p, eyePoint, f), y + lift * f, .35f))
                continue;
            eyePoint = mix(p, eyePoint, std::max(.24f, f - .09f));
            break;
        }
        float eyeY = y + std::max(.92f, lift);
        if (const auto roof = city->tunnelRoof(eyePoint, y + 1))
            eyeY = std::min(eyeY, *roof - .42f);
        result.camera = {xyz(eyePoint, eyeY), xyz(focus, y + (title ? 1.44f : 1.04f)),
                         title ? 48.f : 52.f + std::abs(driver.speed) * .21f};
    }
    const auto eye = result.camera.eye;
    result.sheltered = city->tunnelRoof({eye.x, eye.z}, eye.y).has_value();
    // In the frame, so a replay shows the strobes as they were (the windows are drawn from it, objectsFor).
    for (const auto& lit : orbisWatch.flashes)
        if (const auto t = orbisFlash(lit.site, lit.lane))
            result.flashes.push_back({lit.site, lit.lane, *t});
    return result;
}
} // namespace tokyo
