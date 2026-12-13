#include "Game.hpp"

namespace tokyo {
namespace {
constexpr float wheelbase = 2.7f, playerMass = 1390 + 70, topSpeed = 110 / 3.6f;
float steeringLock(float speed) {
    return .55f / (1 + std::abs(speed) / 18);
}
float driveForce(float speed) {
    const float v = std::max(0.f, speed);
    const float grip = .45f * 9.81f * playerMass;
    const float power = 107000 * .85f / std::max(v, 10.f);
    const float drag = .5f * 1.2f * .65f * v * v;
    return std::max(0.f, std::min(grip, power) - drag) * saturate((topSpeed - v) / (topSpeed * .15f));
}
float slow(float speed, float amount) {
    return std::copysign(std::max(0.f, std::abs(speed) - amount), speed);
}
} // namespace
void Driver::follow(float targetSpeed, float turn, float dt, float rain) {
    Controls input;
    input.turn = turn;
    const float diff = targetSpeed - speed;
    if (diff > .02f)
        input.throttle = clamp(diff * .8f, .04f, .9f);
    if (diff < -.19f)
        input.brake = clamp(-diff * .67f, .07f, 1.f);
    input.handbrake = targetSpeed < .08f && speed < .2f;
    advance(input, dt, rain);
}
void Driver::advance(const Controls& input, float dt, float rain) {
    const float before = speed;
    const float grip = 1 - rain * .22f;
    const float brakePower = 8.f * grip;
    const bool reversing = input.brake > .1f && speed <= .01f && engine;
    brakeHeld = reversing ? brakeHeld + dt : 0;
    const bool braking =
        input.handbrake || (input.brake > 0 && speed > 0) || (input.throttle > 0 && speed < 0);
    if (braking) {
        const float weight = input.handbrake ? 1.5f : std::max(input.throttle, input.brake);
        speed = slow(speed, brakePower * weight * dt);
    } else if (input.throttle > 0 && engine) {
        speed += std::min(driveForce(speed) / playerMass, 4.6f * grip) * input.throttle * dt;
    } else if (reversing && (speed < -.1f || brakeHeld > .38f)) {
        speed = std::max(-6.f, speed - 2.5f * input.brake * dt);
    } else {
        speed = slow(speed, (.77f + std::abs(speed) * .12f) * dt);
    }
    acceleration = approach(acceleration, (speed - before) / dt, dt, 12);
    steering = approach(steering, input.turn, dt, 8);
    car.steer = steeringLock(speed) * steering;
    const float requested = speed * std::tan(car.steer) / wheelbase;
    const float maxYaw = 8.9f * grip / std::max(std::abs(speed), .1f);
    const float rate = clamp(requested, -maxYaw, maxYaw);
    car.p += heading(car.yaw + rate * dt * .5f) * (speed * dt);
    car.yaw = std::remainder(car.yaw + rate * dt, 2 * pi);
    car.roll = approach(car.roll, rate * speed * .007f, dt, 6);
    car.spin = std::remainder(car.spin + speed * dt / .36f, 2 * pi);
    if (indicator) {
        indicatorTurn -= rate * dt * indicator;
        if (indicatorTurn > .55f && std::abs(steering) < .08f)
            indicator = 0;
    }
}
void Driver::updateBody(const City& city, float dt) {
    const Point d = heading(car.yaw);
    const auto match = city.graph.locate(car.p, 22, {}, car.height, false, layer);
    const bool supported = match && match.gap <= city.graph.roads[match.step.edge].width * .5f + .4f;
    layer = supported ? city.graph.roads[match.step.edge].layer() : 0;
    const float ground =
        supported ? city.graph.roads[match.step.edge].height(car.p) : city.surfaceHeight(car.p);
    const float front = city.roadHeight(car.p + d * 1.35f, ground, layer),
                back = city.roadHeight(car.p - d * 1.35f, ground, layer);
    const float slope = clamp((front - back) / wheelbase, -.22f, .22f);
    const float target = ground + .062f;
    car.height = std::max(target - .08f, approach(car.height, target, dt, 29));
    car.pitch = approach(car.pitch, -std::atan(slope) - acceleration * .0036f, dt, 10);
}
float Driver::rpm() const {
    if (!engine)
        return 0;
    const float velocity = std::abs(speed);
    const float gear = velocity < 7 ? 1.f : velocity < 14 ? 1.88f : velocity < 22 ? 2.67f : 3.55f;
    return 780 + velocity * 427 / gear;
}
bool Driver::illuminated(float hour, float rain, bool tunnel) const {
    const bool dim = hour < 6.45f || hour > 17.15f || rain > .15f || tunnel;
    return lights == 1 || (lights == 0 && dim);
}
void Driver::updateLights(float seconds, float hour, float rain, bool onBrake, bool tunnel) {
    const bool active = illuminated(hour, rain, tunnel);
    blinking = std::fmod(seconds, .76f) < .38f && (hazards || indicator != 0);
    car.lights = F4{active ? (high ? 2.f : 1.f) : 0.f, onBrake ? 1.f : 0.f,
                    blinking ? (hazards ? 2.f : float(indicator)) : 0.f, speed < -.03f ? 2.f : 0.f};
}
Ticket speedTicket(int excess, bool deck) {
    if (excess <= 0)
        return {};
    const string label = "速度超過　+" + std::to_string(excess) + " km/h";
    if (excess < 15)
        return {label, 1, 9000};
    if (excess < 20)
        return {label, 1, 12000};
    if (excess < 25)
        return {label, 2, 15000};
    if (excess < 30)
        return {label, 3, 18000};
    if (deck && excess < 40)
        return {label, 3, excess < 35 ? 25000 : 35000};
    return {label, excess < 50 ? 6 : 12, 0};
}
void Game::book(const string& name, int points, int fine, float cooldown) {
    if (!prefs.rules || inTaxi())
        return;
    const auto key = name.starts_with("速度超過") ? "速度超過" : name;
    if (violations.contains(key) && seconds - violations.at(key) < cooldown)
        return;
    violations[key] = seconds;
    record.points += points;
    record.fines += fine;
    tickets.push_back({name, points, fine, seconds});
    say(name + "　" + std::to_string(points) + " 点" + (fine ? "　" + std::to_string(fine) + " 円" : ""),
        true, 5);
    log("violation", {{"kind", name},
                      {"at", seconds},
                      {"points", points},
                      {"fine", fine},
                      {"town", address},
                      {"kmh", std::abs(driver.speed) * 3.6f},
                      {"limit", limit},
                      {"pilot", automatic}});
}
void Game::checkRules(Point before, float dt) {
    if (!prefs.rules || walking || inTaxi())
        return;
    const auto& car = driver.car;
    const auto d = direction();
    const float kmh = std::abs(driver.speed) * 3.6f;
    const auto& graph = city->graph;
    const auto m = graph.locate(car.p, 21, d, car.height, false, driver.layer);
    if (!m)
        return;
    const auto& road = graph.roads[m.step.edge];
    const bool onRoad = m.gap <= road.width * .5f + .75f;
    if (!onRoad)
        return;
    auto persistent = [&](bool bad, float& timer, float threshold) {
        timer = bad ? timer + dt : 0.f;
        return timer >= threshold;
    };
    if (persistent(kmh >= road.limit + 1, overspeed, 3)) {
        const auto charge = speedTicket(int(kmh) - road.limit, road.deck);
        book(charge.name, charge.points, charge.fine, 20);
        overspeed = 0;
    }
    const auto alignment = dot(d, road.direction(m.step.sign));
    const bool moving = driver.speed > 1.5f;
    const auto& next = graph.nodes[road.endNode(m.step.sign)];
    const bool junction =
        (next.junction() && road.length() - m.along < next.radius + 3) ||
        (graph.nodes[road.endNode(-m.step.sign)].junction() && m.along < road.width * .5f + 3);
    if (persistent(!junction && moving && (alignment < -.8f || road.closed()), wrongWay, 1.55f))
        book("通行禁止違反", 2, 7000);
    if (persistent(!junction && moving && road.forward && road.backward && m.side < -1.15f &&
                       road.width >= 6 && alignment > .94f,
                   illegalLane, 2.2f))
        book("通行区分違反", 2, 9000);
    if (road.slow && kmh > 15 && moving)
        book("徐行場所違反", 2, 7000);
    if (!driver.belt && kmh > 7)
        book("シートベルト未着用", 1, 0, 60);
    if (road.noUturn && moving && std::abs(driver.steering) > .36f) {
        reverseTurn += driver.speed * std::tan(driver.car.steer) / wheelbase * dt;
        if (std::abs(reverseTurn) > 2.7f) {
            book("転回禁止違反", 2, 7000);
            reverseTurn = 0;
        }
    } else
        reverseTurn = 0;
    if (road.layer() != 0)
        return;
    const auto nose = d * 2.16f;
    graph.stopGrid.visit(car.p, 11, [&](int index) {
        const auto& stop = graph.stops[index];
        const auto now = car.p + nose - stop.line;
        if (dot(stop.dir, d) < .64f || !stop.covers(car.p + nose))
            return;
        const float s = dot(now, stop.dir);
        if (stop.mandatory && s >= -4.5f && s <= .35f && kmh < .36f)
            stops[index] = seconds;
        const bool crossed = s > 0 && dot(before + nose - stop.line, stop.dir) <= 0 && driver.speed > 0;
        if (!crossed)
            return;
        if (stop.signal >= 0 && graph.signals[stop.signal].lamp(stop.dir, seconds) == Lamp::Red)
            book("信号無視", 2, 9000, 5);
        if (stop.mandatory && (!stops.contains(index) || seconds - stops.at(index) > 12))
            book("一時不停止", 2, 7000, 5);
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
        return;
    }
    const auto& road = city->graph.roads[match.step.edge];
    form = road.form();
    deck = road.deck;
    underpass = road.underpass;
    streetBridge = road.raisedStreet() && match.gap <= road.deckSpan() * .5f;
    street = road.name;
    limit = match.gap < road.width * .5f + 1 ? road.limit : 0;
    posted = road.posted;
}
void Game::replan() {
    const auto p = position(), d = direction();
    Route route;
    if (mission) {
        route = city->graph.plan(p, d, mission->destination.p,
                                 walking ? city->surfaceHeight(p) : driver.car.height,
                                 walking ? 0 : driver.layer);
        if (automatic)
            city->prepareArrival(route, mission->destination.p);
    } else if (automatic)
        route = city->graph.follow(p, d, 720, driver.car.height, false, driver.layer);
    guide.install(*city, std::move(route));
    if (automatic || mission) {
        const auto& path = guide.route.path;
        const auto end = path.empty() ? p : path.back();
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
                              {"goalGapM", mission ? distance(end, mission->destination.p) : 0.f}});
    }
    routeTime = 2;
    navigate();
    if (automatic && guide.route.empty()) {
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
    if (nav.turn && nav.distance < 92 && seconds - lastSpoken > 10) {
        spoken = "およそ" + std::to_string(int(std::round(nav.distance / 10) * 10)) + "メートル先、" +
                 nav.text + "です。";
        lastSpoken = seconds;
    }
}
float Driver::steerTowards(const Guidance& guide) const {
    const float look = clamp(3.f + speed * .52f, 3.8f, 11.5f);
    const Point target = guide.route.sample(guide.along + look);
    const float bearing = angleDelta(car.yaw, yawOf(target - car.p));
    const float wheel =
        std::atan2(2 * wheelbase * std::sin(bearing), std::max(2.7f, distance(target, car.p)));
    const float lock = steeringLock(speed);
    return clamp(wheel / lock, -1.f, 1.f);
}
void Game::pilot(float dt) {
    if (guide.route.empty()) {
        automatic = false;
        return;
    }
    auto& car = driver.car;
    guide.along = guide.route.project(car.p, guide.along - 3, guide.along + 12);
    const float turn = driver.steerTowards(guide);
    const float desired = guide.speedFor(*city, seconds, driver.speed, 2.16f, dt);
    const float safe = traffic.safeSpeed(car, driver.speed, 2.16f, nullptr, &guide);
    const float speed = std::min({desired, safe, limit > 0 ? limit / 3.6f - .31f : 6.5f});
    driver.indicator = nav.distance < 30 ? nav.turn : 0;
    driver.follow(speed, turn, dt, prefs.rain(environment.weather));
}
void Game::movement(float dt) {
    if (walking) {
        walkYaw = std::remainder(walkYaw + keys.turn * dt * 2.35f, 2 * pi);
        const float stride = (keys.throttle - keys.brake) * dt * (keys.run ? 4.65f : 1.48f);
        const auto q = foot + heading(walkYaw) * stride;
        if (!city->nearCut(q, .29f) && !city->blocked(q, city->surfaceHeight(q), .29f)) {
            foot = q;
            walkPhase += stride * 5.1f;
        }
        return;
    }
    auto& car = driver.car;
    const Pose before = car;
    if (automatic && keys.manual() && !inTaxi()) {
        automatic = false;
        say("手動運転に切り替えました");
    }
    if (automatic)
        pilot(dt);
    else if (inTaxi())
        driver.advance({0, 0, 0, true}, dt, 0);
    else
        driver.advance(keys, dt, prefs.rain(environment.weather));
    if (squared(car.p - city->center) > 1100 * 1100 && !relocation) {
        car = before;
        driver.speed = 0;
        refresh = true;
        say("周辺の道路を読み込んでいます");
        return;
    }
    const float displacement = distance(car.p, before.p);
    if (displacement > .00001f) {
        const auto dir = direction();
        const bool obstacle = city->collision(car.p, dir, car.height);
        const auto hit = traffic.collision(car);
        if (obstacle || hit) {
            const bool pilotAtImpact = automatic;
            const float impact = std::abs(driver.speed);
            car = before;
            if (automatic && obstacle) {
                automatic = false;
                stuck = 0;
                say("障害物のため停車しました", true);
            }
            if (impact > 1.5f && seconds - lastImpact > 2) {
                lastImpact = seconds;
                const TraceSpan scope("impact");
                const bool person = hit && hit->person;
                Json row = {{"speed", impact},     {"person", person},      {"vehicle", hit && !person},
                            {"gameTime", seconds}, {"x", car.p.x},          {"z", car.p.z},
                            {"yaw", car.yaw},      {"pilot", pilotAtImpact}};
                if (hit)
                    row["participant"] = {{"id", hit->id},
                                          {"speed", hit->speed},
                                          {"x", hit->position.x},
                                          {"z", hit->position.z}};
                log("contact", std::move(row));
                if (prefs.rules && hit && impact > 2.2f && !inTaxi()) {
                    book("安全運転義務違反", 2, 9000);
                    if (person) {
                        book("人身事故", 3, 0);
                        accident = Call{false, false, 0, car.p};
                        automatic = false;
                        driver.hazards = true;
                        previous = Screen::Road;
                        setScreen(Screen::Report);
                    }
                } else
                    say("接触しました　後退または R で復帰", true);
            }
            driver.speed = 0;
            driver.acceleration = 0;
            return;
        }
        didMove = true;
        dayDistance += displacement;
        record.distance += displacement;
        taxiDistance += inTaxi() ? displacement : 0;
    }
    if (inTaxi() && driver.speed < 10 / 3.6f)
        taxiDistance += dt * 232 / 85;
    driver.updateBody(*city, dt);
    checkRules(before.p, dt);
}
void Game::tick(float dt) {
    seconds = float(double(++ticks) / frequency);
    noticeTime = std::max(0.f, noticeTime - dt);
    if (accident && accident->wait > 0) {
        accident->wait -= dt;
        if (accident->wait <= 0) {
            accident.reset();
            say("救護が完了しました");
            reset(position(), direction());
        }
    } else
        movement(dt);
    driver.updateLights(seconds, prefs.hour(), prefs.rain(environment.weather),
                        keys.brake > 0 || keys.handbrake || driver.acceleration < -1.55f ||
                            std::abs(driver.speed) < .01f,
                        form == RoadForm::Tunnel);
    if (driver.wipers || driver.wiperPhase > 0) {
        driver.wiperPhase += dt * (driver.wipers == 2 ? 1.38f : .81f);
        if (driver.wiperPhase >= 1)
            driver.wiperPhase = driver.wipers ? driver.wiperPhase - 1 : 0;
    }
    flowTime += dt;
    if (prefs.traffic && flowTime >= 1 / 30.f) {
        traffic.tick(*city, driver.car, driver.speed, seconds, flowTime, automatic ? &guide : nullptr);
        flowTime = 0;
    }
    if (parked || walking) {
        const Pose& leftCar = parked ? *parked : driver.car;
        if (distance(position(), leftCar.p) > 4 && prefs.rules && !penalty) {
            parkingTime += dt;
            if (parkingTime >= 18) {
                const auto m = city->graph.locate(leftCar.p, 15, heading(leftCar.yaw), leftCar.height, false);
                if (m) {
                    const auto& r = city->graph.roads[m.step.edge];
                    penalty = r.stopping ? 3 : r.parking ? 2 : 0;
                    if (penalty)
                        say("放置車両確認標章が貼られました", true);
                }
                parkingTime = 0;
            }
        }
    }
    const bool idle = driver.engine && !walking && !automatic && !inTaxi() && std::abs(driver.speed) < .06f;
    stationary = idle ? stationary + dt : 0;
    if (stationary >= 75) {
        say("停車中は E でエンジンを停止できます");
        stationary = 0;
    }
    viewYaw += angleDelta(viewYaw, driver.car.yaw) * (1 - std::exp(-dt * 7));
    turnReset -= dt;
    if (turnReset < 0 && std::abs(driver.speed) > 1) {
        orbit = approach(orbit, 0, dt, 2);
        tilt = approach(tilt, 0, dt, 2);
    }
    statusTime -= dt;
    routeTime -= dt;
    historyTime -= dt;
    if (statusTime <= 0) {
        statusTime = .155f;
        environmentUpdate();
        visit();
        navigate();
        if (mission) {
            const float gap = distance(position(), mission->destination.p);
            const bool atEnd = !guide.route.empty() && guide.remaining() < 2;
            const bool nearby = gap < 22 || (!mission->seconds && atEnd && gap < 180);
            const bool stopped = std::abs(driver.speed) < .01f;
            const bool done = nearby && (!automatic || (atEnd && stopped));
            if (done)
                arrive();
            else if (mission->seconds > 0 && leftTime() <= 0) {
                stopGuide();
                say("時間切れ　N で次のミッションへ", true);
            }
        }
        if ((mission || automatic) && routeTime <= 0) {
            const bool leftRoute =
                guide.route.empty() || distance(position(), guide.route.sample(guide.along)) > 11;
            const bool needsMore =
                guide.remaining() < 12 && (!mission || distance(position(), mission->destination.p) > 50);
            if (leftRoute || needsMore)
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
    if (historyTime <= 0) {
        historyTime = .1f;
        replay.push_back(frame());
        if (replay.size() > 240)
            replay.pop_front();
    }
}
void Game::update(float elapsed) {
    menuTime += elapsed;
    if (screen == Screen::Replay) {
        replayTime += elapsed;
        if (replayTime * 10 >= replay.size())
            replayTime = 0;
        return;
    }
    if (!playing() || relocation)
        return;
    constexpr float dt = 1.f / frequency;
    stepTime += clamp(elapsed, 0.f, .1f);
    while (stepTime >= dt && playing()) {
        tick(dt);
        stepTime -= dt;
    }
}
float Game::replayProgress() const {
    return replay.empty() ? 0 : replayTime * 10 / replay.size();
}
Frame Game::frame() const {
    if (screen == Screen::Replay && !replay.empty())
        return replay[std::min(replay.size() - 1, size_t(replayTime * 10))];
    Frame result;
    result.car = driver.car;
    result.clock = seconds;
    result.speed = driver.speed;
    result.hour = prefs.hour();
    result.dayOff = city->dayOff;
    result.rain = prefs.rain(environment.weather);
    result.wipers = driver.wipers;
    result.sweep = .5f - .5f * std::cos(driver.wiperPhase * 2 * pi);
    result.rpm = driver.rpm();
    result.indicator = driver.indicator;
    result.handbrake = keys.handbrake;
    result.fuel = 1.f - saturate(dayDistance / 520000.f);
    result.temperature = .49f * saturate(seconds / 240.f);
    const bool lights = driver.illuminated(result.hour, result.rain, form == RoadForm::Tunnel);
    result.headlights = lights;
    result.car.lights.x = lights ? (driver.high ? 2.f : 1.f) : 0.f;
    const auto p = position();
    const bool onStreet = walking && (city->roadGap(p) <= 0 || city->junctionGap(p) <= 0);
    const float y = walking ? city->walkingHeight(p, onStreet) : result.car.height;
    const bool title = screen == Screen::Title;
    const bool rear = keys.reverseView;
    const int mode = title ? 0 : camera;
    const float angle = (walking                  ? walkYaw
                         : mode == 1 || mode == 2 ? driver.car.yaw
                                                  : viewYaw) +
                        orbit + (rear ? pi : 0);
    const auto d = heading(angle);
    if (walking) {
        const float stride = std::sin(walkPhase) * .52f;
        result.walkers.push_back({foot, y, walkYaw, stride, 1, rgb(0x295a83)});
        result.camera = {xyz(p - d * (zoom * 4.3f), y + 2.15f + tilt * 3), xyz(p + d * 3, y + 1.35f), 55};
    } else if (mode == 1 && !inTaxi()) {
        result.cockpit = !rear;
        result.showCar = !rear;
        const auto point = p - left(direction()) * .37f - direction() * .07305f;
        const float eye = y + 1.21125f;
        result.camera = {xyz(point, eye), xyz(point + d * 16, eye - 1.55f - tilt * 6 - result.car.pitch * 14),
                         67};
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
    if (prefs.traffic)
        traffic.render(result);
    if (parked)
        result.traffic.push_back(*parked);
    if (accident && accident->wait > 0) {
        for (int side : {-1, 1}) {
            Pose emergency;
            emergency.model = side == 1 ? "ambulance" : "police_patrol";
            emergency.p = accident->location + direction() * (side * (9.f + accident->wait * 1.8f));
            emergency.yaw = driver.car.yaw + (side > 0 ? pi : 0);
            emergency.height = city->roadHeight(emergency.p, y);
            emergency.lights.x = 1;
            result.traffic.push_back(emergency);
        }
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
} // namespace tokyo
