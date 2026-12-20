#include "FrameView.hpp"
#include "Projection.hpp"
#include <set>

namespace tokyo {
namespace {
F3 position(const City& city, const Json& point, float range) {
    const auto p = project(point.at("lon"), point.at("lat"));
    const bool local = distance(p, city.center) <= range;
    if (!local)
        throw std::invalid_argument("Point outside the loaded region. Warp closer before capturing.");
    const bool relative = point.value("ref", "ground") == "ground";
    const float h = point.value("h", 0.f);
    return xyz(p, relative ? city.ground(p) + h : h);
}
} // namespace
Json geodetic(F3 p) {
    const auto geo = unproject({p.x, p.z});
    return {{"lat", geo.lat}, {"lon", geo.lon}, {"h", float(p.y)}, {"ref", "tp"}};
}

Json frameView(Frame& frame, const City& city, int width, int height, const Json& request) {
    const bool custom = request.contains("view");
    if (custom) {
        const auto& view = request.at("view");
        const auto eye = position(city, view.at("eye"), 450);
        const auto target = position(city, view.at("lookAt"), 2500);
        const bool degenerate = simd_distance(eye, target) < .10f;
        if (degenerate)
            throw std::invalid_argument("eye and lookAt must be at least 0.1 m apart");
        frame.camera = {eye, target, view.value("fov", 50.f)};
        frame.sheltered = city.tunnelRoof({eye.x, eye.z}, eye.y).has_value();
        frame.showCar = view.value("showCar", false);
        frame.cockpit = false;
        // A view of its own is a photo from a standing camera: the Web stops the blur for photos.
        frame.blurOn = false;
        frame.headlights = frame.headlights && frame.showCar;
        frame.wipers = 0;
        frame.arrows.clear();
        frame.destination.reset();
        if (!frame.showCar)
            frame.car.lights = {};
    }
    const Projection lens(frame.camera, width, height);
    std::set<string> names;
    auto probes = Json::array();
    for (const auto& probe : arrayOf(request, "probes")) {
        const string id = probe.at("id");
        const bool unique = names.insert(id).second;
        if (!unique)
            throw std::invalid_argument("Duplicate probe id");
        const auto p = position(city, probe.at("point"), 2500);
        const auto sample = lens.image(p);
        // A point inside the projection may still be hidden behind a wall.
        const bool inFront = sample.depth >= Projection::nearM;
        Json hit = {
            {"id", id},      {"point", geodetic(p)}, {"depthM", sample.depth}, {"inFrame", sample.inFrame()},
            {"uv", nullptr}, {"pixel", nullptr}};
        if (inFront) {
            hit["uv"] = {float(sample.uv.x), float(sample.uv.y)};
            hit["pixel"] = {sample.uv.x * width, sample.uv.y * height};
        }
        probes.push_back(std::move(hit));
    }
    // Lean about the line of sight, signed like the body's roll: the camera's left side up. Read
    // from the squared basis rather than camera.up, which need not be square to the view.
    // A right axis with no height leaves only 0 or a half turn, and no camera here turns upside
    // down. Not left to atan2: Projection's fixed east axis for a camera a hair off plumb puts
    // top a hair south of the sight, and atan2 then read the same north-up picture as -180.
    // Rounded to 0.0001 degrees so that float noise on a pitched but level body reads as 0; in
    // double, so the JSON carries the rounded digits rather than a float's widened tail, and
    // adding zero turns the remaining -0 into 0.
    const bool upright = std::abs(lens.right.y) < 1e-6f;
    const double lean = upright ? 0 : std::atan2(double(-lens.right.y), double(lens.top.y)) / rad;
    const double rollDeg = std::round(lean * 1e4) / 1e4 + 0.;
    Json result = {{"eye", geodetic(frame.camera.eye)},
                   {"lookAt", geodetic(frame.camera.target)},
                   {"fov", frame.camera.fov},
                   {"showCar", frame.showCar},
                   {"custom", custom},
                   {"probes", std::move(probes)}};
    result["rollDeg"] = rollDeg;
    return result;
}
} // namespace tokyo
