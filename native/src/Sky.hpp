#pragma once
#include "City.hpp"
#include "SkyFilter.hpp"

namespace tokyo::sky {
using Field = vector<float>;
Field heights(const City& city, const Catalog& catalog, Point center);
Field reference(const Field& map);
Bytes coverage(const City& city, const Catalog& catalog, Point center);
int test(const Catalog& catalog);
} // namespace tokyo::sky
