#include "SkyFilter.hpp"
#include <bit>
#include <cstdint>
#include <fstream>
#include <string>
#include <vector>

namespace {
using namespace tokyo::sky;
using std::string;
using std::vector;

// A build-only writer for the fields used in Apple's Model.proto, FeatureTypes.proto and
// NeuralNetwork.proto. No protobuf runtime, third-party weights or Python interpreter in the app.
struct Message {
    string bytes;
    void varint(uint64_t n) {
        while (n >= 128) {
            bytes.push_back(char((n & 127) | 128));
            n >>= 7;
        }
        bytes.push_back(char(n));
    }
    Message& number(unsigned field, uint64_t n) {
        varint(field << 3);
        varint(n);
        return *this;
    }
    Message& data(unsigned field, const string& s) {
        varint((field << 3) | 2);
        varint(s.size());
        bytes.append(s);
        return *this;
    }
    Message& child(unsigned field, const Message& value) { return data(field, value.bytes); }
};
Message feature(const string& name) {
    Message array;
    for (const auto n : {1, 1, side, side})
        array.number(1, n);
    array.number(2, 65568); // FLOAT32
    return Message{}.data(1, name).child(3, Message{}.child(5, array));
}
Message weights(const vector<float>& values) {
    static_assert(std::endian::native == std::endian::little && sizeof(float) == 4);
    return Message{}.data(
        1, string(reinterpret_cast<const char*>(values.data()), values.size() * sizeof(float)));
}
Message convolution(int in, int out, int kernel, const vector<float>& filter,
                    const vector<float>& bias = {}) {
    Message conv;
    conv.number(1, out).number(2, in).number(10, 1);
    for (int i = 0; i < 2; i++)
        conv.number(20, kernel).number(30, 1).number(40, 1);
    conv.child(51, {}).number(70, !bias.empty()).child(90, weights(filter));
    if (!bias.empty())
        conv.child(91, weights(bias));
    return conv;
}
Message layer(const string& name, const string& in, const string& out, int kind, const Message& params) {
    return Message{}.data(1, name).data(2, in).data(3, out).child(kind, params);
}
Message model() {
    const auto directions = taps();
    constexpr int size = radius * 2 + 1, area = size * size;
    const int count = int(directions.size()), channels = count * 2;
    vector<float> slopes(channels * area), bias(channels), average(channels);
    // clamp(x, 0, 1) = ReLU(x) - ReLU(x - 1). Keep the two terms adjacent in the reduction.
    for (int i = 0; i < channels; ++i) {
        const auto tap = directions[i / 2];
        slopes[i * area + area / 2] = -tap.scale;
        slopes[i * area + (tap.z + radius) * size + tap.x + radius] = tap.scale;
        bias[i] = -(i % 2);
        average[i] = (i % 2 ? -1.f : 1.f) / count;
    }
    Message net;
    net.number(5, 1); // EXACT_ARRAY_MAPPING, NCHW
    net.child(1,
              layer("Horizon slopes", "heights", "slope", 100, convolution(1, channels, size, slopes, bias)));
    net.child(1, layer("Positive slopes", "slope", "positive", 130, Message{}.child(10, {})));
    net.child(1, layer("Sky coverage", "positive", "coverage", 100, convolution(channels, 1, 1, average)));
    Message description;
    description.child(1, feature("heights")).child(10, feature("coverage"));
    return Message{}.number(1, 4).child(2, description).child(500, net);
}
} // namespace
int main(int argc, char** argv) {
    if (argc != 2)
        return 2;
    std::ofstream out(argv[1], std::ios::binary);
    out << model().bytes;
    return out.flush() ? 0 : 1;
}
