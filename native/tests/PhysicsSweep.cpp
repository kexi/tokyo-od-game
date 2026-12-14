#include "Checks.hpp"
#include "Game.hpp"

using namespace tokyo;

BendTrial bendTrial(float radius, float speed, float arc, float rain) {
    Guidance guide;
    auto& route = guide.route;
    Point p{};
    route.append(p);
    float yaw = 0;
    const auto straight = [&](float length) {
        p += heading(yaw) * length;
        route.append(p);
    };
    const auto bend = [&](float angle) {
        const float r = std::copysign(radius, angle);
        const Point centre = p + left(heading(yaw)) * r;
        const float begin = yaw;
        const int samples = std::max(5, int(std::abs(angle * r) / .6f));
        for (int k = 1; k <= samples; ++k) {
            yaw = begin + angle * k / samples;
            p = centre - left(heading(yaw)) * r;
            route.append(p);
        }
    };
    straight(std::max(12.f, speed * 2));
    bend(arc);
    bend(-arc);
    straight(std::max(28.f, speed * 3));

    constexpr float dt = 1.f / Game::frequency;
    Driver car;
    car.speed = speed;
    BendTrial result;
    const int ticks = int(1.5f * route.length() / (speed * dt));
    for (int i = 0; i < ticks; ++i) {
        guide.along = route.project(car.car.p, guide.along - 3, guide.along + 12);
        const bool finished = guide.remaining() < 5;
        if (finished) {
            result.complete = true;
            break;
        }
        const float error = distance(car.car.p, route.sample(guide.along));
        result.peakError = std::max(result.peakError, error);
        result.totalError += error;
        const float previous = car.car.steer;
        car.follow(speed, car.steerTowards(guide), dt, rain);
        const float rate = std::abs(car.car.steer - previous) / dt;
        result.peakSteerRate = std::max(result.peakSteerRate, rate);
        ++result.ticks;
    }
    return result;
}
