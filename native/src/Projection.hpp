#pragma once
#include "Geometry.hpp"

namespace tokyo {
struct Projection {
    static constexpr float nearM = .082f;
    F3 eye, forward, right, top;
    float sx, sy;
    Projection(const Camera& camera, int width, int height)
        : eye(camera.eye), forward(simd_normalize(camera.target - camera.eye)) {
        const auto horizontal = simd_cross(forward, F3{0, 1, 0});
        // Directly above a crossing, face north at the top of the picture.
        right = simd_length_squared(horizontal) < 1e-10f ? F3{1, 0, 0} : simd_normalize(horizontal);
        top = simd_cross(right, forward);
        sy = 1 / std::tan(camera.fov * float(rad) * .5f);
        sx = sy / (float(width) / height);
    }
    struct ImagePoint {
        F2 uv;
        float depth;
        bool inFrame() const { return depth >= nearM && uv.x >= 0 && uv.y >= 0 && uv.x < 1 && uv.y < 1; }
    };
    ImagePoint image(F3 p) const {
        const auto d = p - eye;
        const auto z = simd_dot(d, forward);
        const bool clipped = z < nearM;
        if (clipped)
            return {{}, z};
        return {{.5f + .5f * sx * simd_dot(d, right) / z, .5f - .5f * sy * simd_dot(d, top) / z}, z};
    }
};
} // namespace tokyo
