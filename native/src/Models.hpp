#pragma once
#include "Core.hpp"
#include "Data.hpp"
#include <simd/simd.h>

namespace tokyo {
using F2 = simd_float2;
using F3 = simd_float3;
using F4 = simd_float4;
using Mat = simd_float4x4;
inline F3 xyz(Point p, float y = 0) {
    return {p.x, y, p.z};
}
inline F4 extend(F3 p, float w) {
    return {p.x, p.y, p.z, w};
}
inline F3 xyz(F4 p) {
    return p.xyz;
}
inline Mat translate(F3 p) {
    auto m = matrix_identity_float4x4;
    m.columns[3] = extend(p, 1);
    return m;
}
inline Mat scale(F3 s) {
    return simd_diagonal_matrix(extend(s, 1));
}
inline Mat rotate(float a, F3 axis) {
    return simd_matrix4x4(simd_quaternion(a, axis));
}
inline Mat yaw(float a) {
    return rotate(a, F3{0, 1, 0});
}
inline F3 transform(Mat m, F3 p) {
    return xyz(simd_mul(m, extend(p, 1)));
}
struct SourceVertex {
    F3 pos = {}, normal = {};
    F2 uv = {};
    uint32_t feature = 0;
    F2 marks = {};
};
struct Primitive {
    vector<SourceVertex> vertices;
    vector<uint32_t> indices;
    int material = -1;
};
class Glb {
  public:
    explicit Glb(std::span<const uint8_t> bytes);
    Json doc;
    std::span<const uint8_t> buffer(int index) const;
    Primitive decode(const Json& primitive) const;
    Mat matrix(const Json& node) const;
    int find(const string& name) const;

  private:
    std::span<const uint8_t> binary;
};
} // namespace tokyo
