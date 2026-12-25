#include "Sound.hpp"
#include "Runtime.hpp"
#include "StampRules.hpp"
#include <AudioToolbox/AudioToolbox.h>
#include <atomic>

namespace tokyo {
namespace {
using namespace cocoa;
constexpr int samples = 768;
constexpr float rate = 48000;
constexpr float radian = 2 * pi / rate;
// AVSpeechUtteranceDefaultSpeechRate, the voice's own pace. Why the value and not the symbol: the framework
// is reached through the runtime (Runtime.hpp), which reads no C constants.
constexpr float defaultRate = .5f;
// The police sirens played: the nearest two (Game::sirens). Why not one voice per unit as the Web's emitters:
// a 緊急配備 brings three units at most, and behind the nearest two by the inverse law the third adds little
// but another oscillator and filter on the audio thread.
constexpr size_t sirenVoices = 2;
struct Mix {
    std::atomic<float> gain = 0, rpm = 0, speed = 0, rain = 0, horn = 0, skid = 0, traffic = 0, load = 0;
    std::atomic<int> blink = 0;
    // The 判子 that landed last (its number + 1) and whether it was severe; the thud's own gain.
    std::atomic<int> stamp = 0;
    std::atomic<bool> stampSevere = false;
    std::atomic<float> thudGain = 0;
    // Each siren voice's level (sirenGain × the volume), Doppler factor and pan (-1 left to 1 right).
    std::array<std::atomic<float>, sirenVoices> sirenGain{}, sirenPitch{}, sirenPan{};
    // Whose siren each voice plays (pursuit::SirenTone).
    std::array<std::atomic<pursuit::SirenTone>, sirenVoices> sirenTone{};
    // The helicopter's rotor, the same three (Game::rotor).
    std::atomic<float> rotorGain = 0, rotorPitch = 1, rotorPan = 0;
};
} // namespace
struct Sound::Impl {
    Mix mix;
    AudioQueueRef queue = nullptr;
    Owned speaker;
    float volume = 0, enginePhase = 0, hornPhase = 0, horn2 = 0, rpm = 0, tap = 0, trafficPhase = 0;
    std::array<float, 2> low{}, mid{};
    uint32_t rng = 8731;
    int blink = 0;
    // The audio thread's: the stamp it last thudded for, and the thud's time (s, negative when silent).
    int stamp = 0;
    float thudTime = -1;
    bool thudSevere = false;
    bool speaking = false;
    // The audio thread's siren voices and their eased levels (no click as one comes or goes).
    std::array<pursuit::SirenVoice, sirenVoices> sirens{pursuit::SirenVoice(rate), pursuit::SirenVoice(rate)};
    std::array<float, sirenVoices> sirenLevel{};
    pursuit::SirenVoice rotor{rate, true};
    float rotorLevel = 0;
    // The main thread's: the number of the last stamp handed to the audio thread.
    int thudded = -1;
    float noise() {
        rng = rng * 1664525 + 1013904223;
        return (float(rng >> 8) / 8388608.f) - 1;
    }
    void generate(float* buffer) {
        const float gain = mix.gain, engine = mix.rpm, tire = mix.speed, rain = mix.rain, horn = mix.horn,
                    skid = mix.skid;
        const float traffic = mix.traffic, load = mix.load;
        if (blink != mix.blink) {
            blink = mix.blink;
            tap = 1;
        }
        const float thudGain = mix.thudGain;
        if (stamp != mix.stamp) {
            stamp = mix.stamp;
            thudSevere = mix.stampSevere;
            thudTime = 0;
        }
        std::array<float, sirenVoices> sirenTarget{}, sirenPitch{}, sirenLeft{}, sirenRight{};
        for (size_t v = 0; v < sirenVoices; ++v) {
            sirenTarget[v] = mix.sirenGain[v];
            sirenPitch[v] = mix.sirenPitch[v];
            // A voice fading out keeps the tone it had: the main thread changes it only for one heard.
            sirens[v].sound(mix.sirenTone[v]);
            // An equal-power pan, as a PannerNode's sound straight to one side keeps its loudness.
            const float angle = (clamp(float(mix.sirenPan[v]), -1.f, 1.f) + 1) * pi / 4;
            sirenLeft[v] = std::cos(angle);
            sirenRight[v] = std::sin(angle);
        }
        const float rotorTarget = mix.rotorGain, rotorPitch = mix.rotorPitch;
        const float rotorAngle = (clamp(float(mix.rotorPan), -1.f, 1.f) + 1) * pi / 4;
        const float rotorLeft = std::cos(rotorAngle), rotorRight = std::sin(rotorAngle);
        for (int i = 0; i < samples; ++i) {
            volume += (gain - volume) * .003f;
            std::array<float, 2> siren{};
            rotorLevel += (rotorTarget - rotorLevel) * .003f;
            if (rotorLevel > 1e-5f) {
                const float thump = rotor.next(rotorPitch > 0 ? rotorPitch : 1.f) * rotorLevel;
                siren[0] += thump * rotorLeft;
                siren[1] += thump * rotorRight;
            }
            for (size_t v = 0; v < sirenVoices; ++v) {
                sirenLevel[v] += (sirenTarget[v] - sirenLevel[v]) * .003f;
                const bool audible = sirenLevel[v] > 1e-5f;
                const float tone = audible ? sirens[v].next(sirenPitch[v] > 0 ? sirenPitch[v] : 1.f) : 0.f;
                siren[0] += tone * sirenLevel[v] * sirenLeft[v];
                siren[1] += tone * sirenLevel[v] * sirenRight[v];
            }
            rpm += (engine - rpm) * .00055f;
            enginePhase += radian * rpm / 60;
            if (enginePhase > 2 * pi)
                enginePhase -= 2 * pi;
            hornPhase += radian * 410;
            horn2 += radian * 505;
            trafficPhase += radian * 86;
            if (hornPhase > 2 * pi)
                hornPhase -= 2 * pi;
            if (horn2 > 2 * pi)
                horn2 -= 2 * pi;
            if (trafficPhase > 2 * pi)
                trafficPhase -= 2 * pi;
            const float motor = (.45f * std::sin(enginePhase * 2) + .18f * std::sin(enginePhase * 4) +
                                 .10f * std::sin(enginePhase * 6) + .055f * std::sin(enginePhase * 7)) *
                                (.09f + load * .13f) * saturate(rpm / 700);
            const float signal = horn * .095f * (std::sin(hornPhase) + std::sin(horn2));
            const float tick = noise() * tap * .18f;
            tap *= .994f;
            float thud = 0;
            if (thudTime >= 0) {
                thud = stampThud(thudTime, thudSevere, noise()) * thudGain;
                thudTime += 1 / rate;
                if (thudTime >= stampRules::stopS)
                    thudTime = -1;
            }
            for (int j = 0; j < 2; ++j) {
                const float v = noise();
                low[j] += .025f * (v - low[j]);
                mid[j] += .38f * (v - mid[j]);
                const float road = low[j] * (tire * .56f + traffic * .14f) +
                                   mid[j] * (rain * .066f + skid * .11f) + v * rain * .012f;
                const float pass = std::sin(trafficPhase + low[j]) * .035f * traffic;
                const float drive = clamp((motor + road + signal + tick + pass) * volume, -.78f, .78f);
                // The thud apart from the drive's volume: that is 0 off the road (mix.gain), and the
                // 確認標章 and the 放置違反金 are stamped there.
                // The sirens apart from the drive's volume too: they carry the volume in their own level.
                buffer[2 * i + j] = clamp(drive + thud + siren[size_t(j)], -1.f, 1.f);
            }
        }
    }
    static void output(void* data, AudioQueueRef queue, AudioQueueBufferRef buffer) {
        auto& synth = *static_cast<Impl*>(data);
        synth.generate(static_cast<float*>(buffer->mAudioData));
        buffer->mAudioDataByteSize = buffer->mAudioDataBytesCapacity;
        AudioQueueEnqueueBuffer(queue, buffer, 0, nullptr);
    }
    Impl() {
        AudioStreamBasicDescription format{};
        format.mSampleRate = rate;
        format.mFormatID = kAudioFormatLinearPCM;
        format.mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked;
        format.mBytesPerPacket = sizeof(float) * 2;
        format.mFramesPerPacket = 1;
        format.mBytesPerFrame = sizeof(float) * 2;
        format.mChannelsPerFrame = 2;
        format.mBitsPerChannel = 32;
        OSStatus status = AudioQueueNewOutput(&format, output, this, nullptr, nullptr, 0, &queue);
        for (int i = 0; !status && i < 3; i++) {
            AudioQueueBufferRef ref = nullptr;
            status = AudioQueueAllocateBuffer(queue, 2 * samples * sizeof(float), &ref);
            if (!status)
                output(this, queue, ref);
        }
        if (!status)
            status = AudioQueueStart(queue, nullptr);
        if (status)
            log("sound_disabled", {{"status", int(status)}});
    }
    ~Impl() {
        if (queue) {
            AudioQueueStop(queue, true);
            AudioQueueDispose(queue, true);
        }
        if (speaker)
            send<BOOL>(speaker, "stopSpeakingAtBoundary:", long(0));
    }
    void update(Game& game, bool active) {
        const auto& d = game.driver;
        const bool listen = active && !game.prefs.muted && game.prefs.volume > 0;
        const bool sound = game.playing() && listen;
        const float speed = d.groundSpeed();
        mix.rpm = d.rpm();
        mix.load = std::max(game.keys.throttle, saturate(d.acceleration / 4));
        mix.speed = saturate(speed / 32);
        mix.horn = (game.keys.horn || game.pilotHornSounding()) && !game.walking;
        mix.blink = d.blinking;
        mix.skid = std::max(d.skid * saturate(speed / 9), game.keys.handbrake ? saturate(speed / 14) : 0.f);
        mix.gain = sound ? game.prefs.volume * .095f : 0;
        mix.rain = game.prefs.rain(game.environment.weather);
        // 音量's steps (0–10) as the Web's 0–1 volume. The Web's thud goes straight to the destination,
        // past its volume and mute: here muted is silent (knowledge/mac-stamp.md).
        mix.thudGain = listen ? float(game.prefs.volume) / 10 : 0.f;
        for (const auto& s : game.stamps) {
            const float since = game.menuTime - s.born - stampLand();
            // Only as it lands: a seal that landed while the sound was off is not thudded late.
            const bool landing = since >= 0 && since < stampRules::stopS && s.index > thudded;
            if (!landing)
                continue;
            thudded = s.index;
            mix.stampSevere = s.severe;
            mix.stamp = s.index + 1;
        }
        // The sirens while the road plays (Game::sirens, nearest first): silent paused, muted or off the
        // road.
        const auto heard = sound ? game.sirens() : vector<Police::Siren>{};
        for (size_t v = 0; v < sirenVoices; ++v) {
            const bool on = v < heard.size();
            if (on)
                mix.sirenTone[v] = heard[v].tone;
            mix.sirenGain[v] = on ? heard[v].gain * float(game.prefs.volume) / 10 : 0.f;
            mix.sirenPitch[v] = on ? heard[v].doppler : 1.f;
            mix.sirenPan[v] = on ? heard[v].pan : 0.f;
        }
        const auto rotor = sound ? game.rotor() : std::nullopt;
        mix.rotorGain = rotor ? rotor->gain * float(game.prefs.volume) / 10 : 0.f;
        mix.rotorPitch = rotor ? rotor->doppler : 1.f;
        mix.rotorPan = rotor ? rotor->pan : 0.f;
        float local = 0;
        for (const auto& car : game.traffic.cars) {
            const float range = distance(game.position(), car.pose.p);
            if (range < 32)
                local += saturate(car.speed / 13) * saturate(1 - range / 32);
        }
        mix.traffic = saturate(local);
        if (!listen || !game.prefs.speech) {
            if (speaker && speaking)
                send<BOOL>(speaker, "stopSpeakingAtBoundary:", long(0));
            speaking = false;
            game.speech.clear();
            return;
        }
        if (game.speech.empty() || !game.playing())
            return;
        if (!speaker)
            speaker.replace(send(type("AVSpeechSynthesizer"), "new"));
        const auto voice = send(type("AVSpeechSynthesisVoice"), "voiceWithLanguage:", cocoa::string("ja-JP"));
        // Every waiting line at once: the synthesizer speaks its utterances one after another itself.
        while (!game.speech.empty()) {
            const auto line = std::move(game.speech.front());
            game.speech.pop_front();
            // A loudspeaker out of earshot (volume 0) says nothing.
            const bool heard = line.volume > 0;
            const auto utterance = heard ? send(type("AVSpeechUtterance"),
                                                "speechUtteranceWithString:", cocoa::string(line.text))
                                         : nullptr;
            if (!speaker || !voice || !utterance)
                continue;
            send<void>(utterance, "setVoice:", voice);
            send<void>(utterance, "setVolume:", game.prefs.volume * .08f * line.volume);
            // The Web's rate and pitch are 1 for the voice's own; AVSpeechUtterance's rate is 0.5 there
            // (AVSpeechUtteranceDefaultSpeechRate), its pitchMultiplier 1.
            send<void>(utterance, "setRate:", defaultRate * line.rate);
            send<void>(utterance, "setPitchMultiplier:", line.pitch);
            send<void>(speaker, "speakUtterance:", utterance);
            speaking = true;
        }
    }
};
Sound::Sound() : impl(std::make_unique<Impl>()) {
}
Sound::~Sound() = default;
void Sound::update(Game& game, bool active) {
    impl->update(game, active);
}
} // namespace tokyo
