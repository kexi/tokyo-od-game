#pragma once
#include "Apple.hpp"
#include <objc/message.h>
#include <objc/runtime.h>
#include <type_traits>

namespace tokyo::cocoa {
using Obj = void*;
inline Obj type(const char* name) {
    return objc_getClass(name);
}
inline SEL selector(const char* name) {
    return sel_registerName(name);
}
inline Obj string(const std::string& text) {
    return NS::String::string(text.c_str(), NS::UTF8StringEncoding);
}
template <class T = Obj, class... Args> T send(Obj receiver, const char* name, Args... args) {
#if defined(__x86_64__)
    if constexpr (std::is_class_v<T>) {
        if constexpr (sizeof(T) > 16) {
            T result{};
            using F = void (*)(T*, Obj, SEL, Args...);
            reinterpret_cast<F>(objc_msgSend_stret)(&result, receiver, selector(name), args...);
            return result;
        }
    }
#endif
    using F = T (*)(Obj, SEL, Args...);
    return reinterpret_cast<F>(objc_msgSend)(receiver, selector(name), args...);
}
inline void release(Obj value) {
    send<void>(value, "release");
}
class Owned {
    Obj ptr = nullptr;

  public:
    explicit Owned(Obj value = nullptr) : ptr(value) {}
    Owned(const Owned&) = delete;
    Owned& operator=(const Owned&) = delete;
    ~Owned() { release(ptr); }
    operator Obj() const { return ptr; }
    void replace(Obj value) {
        release(ptr);
        ptr = value;
    }
};
} // namespace tokyo::cocoa
