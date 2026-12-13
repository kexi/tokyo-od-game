#pragma once
#include <Foundation/Foundation.hpp>
#include <memory>

namespace tokyo {
// std::unique_ptr never calls its deleter on a moved-from pointer. An NS::SharedPtr
// can send release through a null C++ this pointer before the runtime sees the nil.
struct Release {
    template <class T> void operator()(T* object) const { object->release(); }
};
template <class T> using Ref = std::unique_ptr<T, Release>;
inline auto autoreleasePool() {
    return Ref<NS::AutoreleasePool>(NS::AutoreleasePool::alloc()->init());
}
} // namespace tokyo
