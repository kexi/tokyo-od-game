#include "BuildingRecords.hpp"
#include "FacadeRules.hpp"

namespace tokyo::district {
namespace {
using Span = std::span<const uint8_t>;
const Json& field(const Json& row, const char* key) {
    static const Json absent;
    const auto it = row.find(key);
    return it == row.end() ? absent : *it;
}
template <class Offset> Json labels(Span data, Span offsets, const Json& missing, size_t count) {
    const bool truncated = offsets.size() / sizeof(Offset) <= count;
    if (truncated)
        return {};
    Json column = Json::array();
    size_t first = readLE<Offset>(offsets, 0);
    for (size_t i = 1; i <= count; ++i) {
        const size_t next = readLE<Offset>(offsets, i * sizeof(Offset));
        const bool valid = next >= first && next <= data.size();
        if (!valid)
            return {};
        const auto bytes = data.subspan(first, next - first);
        string text(bytes.begin(), bytes.end());
        const bool absent = missing.is_string() && text == missing.get_ref<const string&>();
        if (absent)
            column.push_back(nullptr);
        else
            column.push_back(std::move(text));
        first = next;
    }
    return column;
}

template <class Value> Json floors(Span data, const Json& missing, size_t count) {
    if (count > data.size() / sizeof(Value))
        return {};
    Json column = Json::array();
    for (size_t i = 0; i < count; ++i) {
        const auto value = readLE<Value>(data, i * sizeof(Value));
        if (value == missing)
            column.push_back(nullptr);
        else
            column.push_back(value);
    }
    return column;
}

Json unpackColumn(const Glb& model, const Json& info, const Json& spec, size_t count, bool numeric) {
    const bool unsupported =
        !spec.is_object() || spec.value("array", false) || spec.value("normalized", false);
    if (unsupported)
        return {};
    const auto values = model.buffer(info.at("values"));
    const auto& missing = field(spec, "noData");
    if (numeric && field(spec, "type") == "SCALAR") {
        const auto& type = field(spec, "componentType");
        if (type == "INT8")
            return floors<int8_t>(values, missing, count);
        if (type == "UINT8")
            return floors<uint8_t>(values, missing, count);
        if (type == "INT16")
            return floors<int16_t>(values, missing, count);
        if (type == "UINT16")
            return floors<uint16_t>(values, missing, count);
        if (type == "INT32")
            return floors<int32_t>(values, missing, count);
        if (type == "UINT32")
            return floors<uint32_t>(values, missing, count);
    }
    if (!numeric && field(spec, "type") == "STRING") {
        const auto offsets = model.buffer(info.at("stringOffsets"));
        const auto type = info.value("stringOffsetType", "UINT32");
        if (type == "UINT8")
            return labels<uint8_t>(values, offsets, missing, count);
        if (type == "UINT16")
            return labels<uint16_t>(values, offsets, missing, count);
        if (type == "UINT32")
            return labels<uint32_t>(values, offsets, missing, count);
    }
    return {};
}
} // namespace

Json buildingColumns(const Glb& model, const Json& primitive) {
    const auto& features = field(field(primitive, "extensions"), "EXT_mesh_features");
    const auto& metadata = field(field(model.doc, "extensions"), "EXT_structural_metadata");
    const auto& tables = arrayOf(metadata, "propertyTables");
    const auto& attributes = field(primitive, "attributes");
    if (tables.empty() || !attributes.contains("_FEATURE_ID_0"))
        return {};
    const auto& classes = field(field(metadata, "schema"), "classes");
    for (const auto& ids : arrayOf(features, "featureIds")) {
        const auto& index = field(ids, "propertyTable");
        const bool usable = field(ids, "attribute") == 0 && index.is_number_unsigned() &&
                            index.get<uint64_t>() < tables.size();
        if (!usable)
            continue;
        const auto& table = tables[index.get<size_t>()];
        const auto& name = field(table, "class");
        const auto& rows = field(table, "count");
        // Do not expand an unbounded, corrupt declaration into a JSON array.
        const bool valid = name.is_string() && rows.is_number_unsigned() && rows.get<uint64_t>() <= 65536;
        if (!valid)
            return {};
        const auto& types = field(field(classes, name.get_ref<const string&>().c_str()), "properties");
        const auto& columns = field(table, "properties");
        Json result = Json::object();
        for (const char* key : {classKey, idKey, zoneKey, usageKey, storeysKey}) {
            const auto& info = field(columns, key);
            if (!info.is_object())
                continue;
            // A malformed optional column must not discard valid geometry or other fields.
            try {
                auto column = unpackColumn(model, info, field(types, key), rows.get<size_t>(),
                                           key == std::string_view(storeysKey));
                if (column.is_array())
                    result[key] = std::move(column);
            } catch (const Json::exception&) {
                continue;
            } catch (const std::runtime_error&) {
                continue;
            }
        }
        return result;
    }
    return {};
}
} // namespace tokyo::district
