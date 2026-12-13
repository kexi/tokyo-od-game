#include "Models.hpp"
#include <draco/compression/decode.h>

namespace tokyo {
namespace {
using Span = std::span<const uint8_t>;
Span range(Span bytes, size_t start, size_t count) {
    if (start > bytes.size() || count > bytes.size() - start)
        throw std::runtime_error("GLB buffer range");
    return bytes.subspan(start, count);
}

class Accessor {
    Span bytes;
    int type = 0, componentSize = 0;
    size_t stride = 0;
    bool normalized = false;

  public:
    size_t count = 0;
    Accessor(const Glb& model, int index, int width) {
        if (index < 0)
            return;
        const auto& a = model.doc.at("accessors").at(index);
        const int viewId = a.at("bufferView");
        const auto& view = model.doc.at("bufferViews").at(viewId);
        count = a.at("count");
        type = a.at("componentType");
        normalized = a.value("normalized", false);
        switch (type) {
        case 5120:
        case 5121:
            componentSize = 1;
            break;
        case 5122:
        case 5123:
            componentSize = 2;
            break;
        case 5125:
        case 5126:
            componentSize = 4;
            break;
        default:
            throw std::runtime_error("Unknown glTF accessor type");
        }
        stride = view.value<size_t>("byteStride", componentSize * width);
        const auto data = model.buffer(viewId);
        const size_t offset = a.value("byteOffset", 0u);
        const size_t packed = componentSize * width;
        if (stride < packed || offset > data.size() || count > 6000000 ||
            (count > 0 && (count - 1) * stride + packed > data.size() - offset))
            throw std::runtime_error("Invalid GLB accessor stride or count");
        bytes = data.subspan(offset);
    }
    double read(size_t i, int c = 0) const {
        if (!count)
            return 0;
        if (i >= count)
            throw std::runtime_error("GLB attribute count mismatch");
        const auto off = i * stride + c * componentSize;
        switch (type) {
        case 5120:
            return readLE<int8_t>(bytes, off) / (normalized ? 127. : 1.);
        case 5121:
            return readLE<uint8_t>(bytes, off) / (normalized ? 255. : 1.);
        case 5122:
            return readLE<int16_t>(bytes, off) / (normalized ? 32767. : 1.);
        case 5123:
            return readLE<uint16_t>(bytes, off) / (normalized ? 65535. : 1.);
        case 5125:
            return readLE<uint32_t>(bytes, off);
        default:
            return readLE<float>(bytes, off);
        }
    }
    F3 vec(size_t i) const { return {float(read(i)), float(read(i, 1)), float(read(i, 2))}; }
};

Primitive compressed(const Glb& glb, const Json& ext) {
    const auto bytes = glb.buffer(ext.at("bufferView"));
    draco::DecoderBuffer buffer;
    buffer.Init(reinterpret_cast<const char*>(bytes.data()), bytes.size());
    draco::Decoder decoder;
    auto result = decoder.DecodeMeshFromBuffer(&buffer);
    if (!result.ok())
        throw std::runtime_error("Draco " + result.status().error_msg_string());
    const auto& mesh = *result.value();
    const auto& attrs = ext.at("attributes");
    auto get = [&](const char* name) -> const draco::PointAttribute* {
        return attrs.contains(name) ? mesh.GetAttributeByUniqueId(attrs.at(name)) : nullptr;
    };
    auto pos = get("POSITION"), norm = get("NORMAL"), uv = get("TEXCOORD_0");
    auto batch = get("_BATCHID");
    auto marks = get("TEXCOORD_1");
    if (!batch)
        batch = get("_FEATURE_ID_0");
    if (!pos || mesh.num_points() > 6000000 || mesh.num_faces() > 3000000)
        throw std::runtime_error("Invalid Draco mesh");
    Primitive decoded;
    decoded.vertices.resize(mesh.num_points());
    for (uint32_t i = 0; i < mesh.num_points(); ++i) {
        const draco::PointIndex p(i);
        auto& v = decoded.vertices[i];
        auto copy = [p](const draco::PointAttribute* attribute, int width, auto* dest) {
            if (!attribute)
                return;
            const bool ok = attribute->ConvertValue(attribute->mapped_index(p), int8_t(width), dest);
            if (!ok)
                throw std::runtime_error("Draco attribute mismatch");
        };
        float vec[3]{};
        copy(pos, 3, vec);
        v.pos = {vec[0], vec[1], vec[2]};
        if (norm) {
            copy(norm, 3, vec);
            v.normal = {vec[0], vec[1], vec[2]};
        }
        if (uv) {
            copy(uv, 2, vec);
            v.uv = {vec[0], vec[1]};
        }
        if (marks) {
            copy(marks, 2, vec);
            v.marks = {vec[0], vec[1]};
        }
        if (batch) {
            if (batch->num_components() != 1)
                throw std::runtime_error("Non-scalar feature index");
            std::array<uint32_t, 4> feature{};
            copy(batch, 1, feature.data());
            v.feature = feature.front();
        }
    }
    decoded.indices.reserve(mesh.num_faces() * 3);
    for (uint32_t i = 0; i < mesh.num_faces(); i++)
        for (auto p : mesh.face(draco::FaceIndex(i)))
            decoded.indices.push_back(p.value());
    return decoded;
}
} // namespace

Glb::Glb(Span bytes) {
    if (readLE<uint32_t>(bytes, 0) != 0x46546c67 || readLE<uint32_t>(bytes, 4) != 2 ||
        readLE<uint32_t>(bytes, 16) != 0x4e4f534a)
        throw std::runtime_error("Expected GLB 2");
    const auto size = readLE<uint32_t>(bytes, 8);
    bytes = range(bytes, 0, size);
    const size_t jsonSize = readLE<uint32_t>(bytes, 12);
    const auto source = range(bytes, 20, jsonSize);
    doc = Json::parse(source.begin(), source.end());
    const size_t next = 20 + jsonSize;
    if (readLE<uint32_t>(bytes, next + 4) != 0x004e4942)
        throw std::runtime_error("Missing GLB binary");
    binary = range(bytes, next + 8, readLE<uint32_t>(bytes, next));
}
Span Glb::buffer(int index) const {
    const auto& view = doc.at("bufferViews").at(index);
    return range(binary, view.value("byteOffset", 0u), view.at("byteLength").get<size_t>());
}
Primitive Glb::decode(const Json& primitive) const {
    Primitive mesh;
    constexpr auto dracoKey = "KHR_draco_mesh_compression";
    if (primitive.value("mode", 4) != 4)
        throw std::runtime_error("Only glTF triangles are supported");
    const bool hasDraco = primitive.contains("extensions") && primitive.at("extensions").contains(dracoKey);
    if (hasDraco)
        mesh = compressed(*this, primitive.at("extensions").at(dracoKey));
    else {
        const auto& a = primitive.at("attributes");
        Accessor pos(*this, a.at("POSITION"), 3), norm(*this, a.value("NORMAL", -1), 3),
            uv(*this, a.value("TEXCOORD_0", -1), 2),
            ids(*this, a.value("_BATCHID", a.value("_FEATURE_ID_0", -1)), 1);
        mesh.vertices.reserve(pos.count);
        for (size_t i = 0; i < pos.count; ++i) {
            const auto id = ids.read(i);
            if (!(id >= 0 && id < 10000000))
                throw std::runtime_error("Invalid feature index");
            mesh.vertices.push_back(
                {pos.vec(i), norm.vec(i), {float(uv.read(i)), float(uv.read(i, 1))}, uint32_t(id)});
        }
        Accessor indices(*this, primitive.value("indices", -1), 1);
        const size_t n = indices.count ? indices.count : pos.count;
        mesh.indices.reserve(n);
        for (size_t i = 0; i < n; i++) {
            const double v = indices.count ? indices.read(i) : i;
            if (!(v >= 0 && v < pos.count))
                throw std::runtime_error("glTF index out of bounds");
            mesh.indices.push_back(uint32_t(v));
        }
    }
    mesh.material = primitive.value("material", -1);
    if (mesh.indices.size() % 3 != 0)
        throw std::runtime_error("Partial glTF triangle");
    for (auto i : mesh.indices)
        if (i >= mesh.vertices.size())
            throw std::runtime_error("Invalid decoded triangle");
    for (const auto& vertex : mesh.vertices)
        if (!std::isfinite(simd_length_squared(vertex.pos)))
            throw std::runtime_error("Nonfinite glTF position");
    return mesh;
}
Mat Glb::matrix(const Json& node) const {
    Mat m = matrix_identity_float4x4;
    if (node.contains("matrix")) {
        const auto& a = node.at("matrix");
        for (int i = 0; i < 16; ++i)
            m.columns[i / 4][i % 4] = a.at(i).get<float>();
        return m;
    }
    auto vec = [&](const char* name, F3 fallback) -> F3 {
        const auto& a = arrayOf(node, name);
        if (a.size() != 3)
            return fallback;
        return {a[0].get<float>(), a[1].get<float>(), a[2].get<float>()};
    };
    const auto& q = arrayOf(node, "rotation");
    if (q.size() == 4)
        m = simd_matrix4x4(
            simd_quaternion(q[0].get<float>(), q[1].get<float>(), q[2].get<float>(), q[3].get<float>()));
    return simd_mul(translate(vec("translation", {})), simd_mul(m, scale(vec("scale", F3{1, 1, 1}))));
}
int Glb::find(const string& name) const {
    const auto& nodes = doc.at("nodes");
    for (size_t i = 0; i < nodes.size(); i++)
        if (nodes[i].value("name", "") == name)
            return int(i);
    throw std::runtime_error("Missing model node " + name);
}
} // namespace tokyo
