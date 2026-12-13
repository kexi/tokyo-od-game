#pragma once
#include "Data.hpp"
#include <memory>

namespace tokyo {
class Schemas {
    struct Impl;
    std::unique_ptr<Impl> impl;

  public:
    explicit Schemas(const fs::path& dir);
    ~Schemas();
    string error(const string& kind, const Json& row) const;
    int checkFile(const string& kind, const fs::path& path) const;
    void test() const;
};
} // namespace tokyo
