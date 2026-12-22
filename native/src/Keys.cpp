#include "Keys.hpp"

namespace tokyo {
namespace {
bool inLayout(const KeyBinding& key, bool ccd) {
    using enum KeyBinding::Layout;
    return key.layout == Both || (key.layout == Ccd) == ccd;
}
} // namespace
Action keyAction(int key, bool ccd, bool shifted) {
    for (const auto& binding : keyBindings) {
        const bool isKey = binding.code == key && inLayout(binding, ccd);
        if (!isKey)
            continue;
        const bool needsShift = binding.shift == KeyBinding::Shift::With;
        if (needsShift && !shifted)
            continue;
        return binding.action;
    }
    return Action::None;
}
std::string_view keyCap(Action action, bool ccd) {
    for (const auto& binding : keyBindings) {
        const bool runs = binding.action == action && inLayout(binding, ccd);
        if (runs)
            return binding.cap;
    }
    return {};
}
} // namespace tokyo
