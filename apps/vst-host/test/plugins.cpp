// Two small plugins for the tests, so they need none that the user has installed: a synth that plays a square wave, and an
// effect that halves what it's given and hands it back late, saying so. Neither has a window.
#include "public.sdk/source/main/pluginfactory.h"
#include "public.sdk/source/vst/vstsinglecomponenteffect.h"
#include "pluginterfaces/base/ibstream.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"

#include <array>
#include <cmath>

using namespace Steinberg;
using namespace Steinberg::Vst;

namespace {

const FUID SYNTH(0x43686f72, 0x64696e61, 0x6c546573, 0x74537974);
const FUID EFFECT(0x43686f72, 0x64696e61, 0x6c546573, 0x74456666);
constexpr int32 LATE = 480;

/** what both share: one setting, kept as their state */
class Plugin : public SingleComponentEffect {
public:
  tresult PLUGIN_API initialize(FUnknown* context) override {
    const tresult result = SingleComponentEffect::initialize(context);
    if (result != kResultOk) return result;
    addAudioOutput(STR16("Out"), SpeakerArr::kStereo);
    parameters.addParameter(STR16("Level"), nullptr, 0, 1.0, ParameterInfo::kCanAutomate, 0);
    return kResultOk;
  }
  tresult PLUGIN_API getState(IBStream* state) override { return state->write(&level, sizeof level); }
  tresult PLUGIN_API setState(IBStream* state) override {
    const tresult result = state->read(&level, sizeof level);
    if (result == kResultOk) setParamNormalized(0, level);
    return result;
  }

protected:
  void readSettings(ProcessData& data) {
    if (!data.inputParameterChanges) return;
    for (int32 i = 0; i < data.inputParameterChanges->getParameterCount(); i++) {
      IParamValueQueue* queue = data.inputParameterChanges->getParameterData(i);
      int32 offset = 0;
      if (queue && queue->getParameterId() == 0) queue->getPoint(queue->getPointCount() - 1, offset, level);
    }
  }
  ParamValue level = 1.0;
};

class Synth final : public Plugin {
public:
  static FUnknown* create(void*) { return static_cast<IAudioProcessor*>(new Synth); }
  tresult PLUGIN_API initialize(FUnknown* context) override {
    const tresult result = Plugin::initialize(context);
    if (result == kResultOk) addEventInput(STR16("Notes"), 1);
    return result;
  }
  tresult PLUGIN_API process(ProcessData& data) override {
    readSettings(data);
    const int32 events = data.inputEvents ? data.inputEvents->getEventCount() : 0;
    int32 next = 0;
    for (int32 i = 0; i < data.numSamples; i++) {
      Event e{};
      while (next < events && data.inputEvents->getEvent(next, e) == kResultOk && e.sampleOffset <= i) {
        if (e.type == Event::kNoteOnEvent) {
          key = e.noteOn.pitch;
          phase = 0;
        } else if (e.type == Event::kNoteOffEvent && e.noteOff.pitch == key) key = -1;
        next++;
      }
      double out = 0;
      if (key >= 0) {
        out = 0.25 * level * (phase < 0.5 ? 1 : -1);
        phase += 440 * std::exp2((key - 69) / 12.0) / processSetup.sampleRate;
        phase -= std::floor(phase);
      }
      for (int32 c = 0; c < data.outputs[0].numChannels; c++)
        data.outputs[0].channelBuffers32[c][i] = static_cast<float>(out);
    }
    return kResultOk;
  }

private:
  int32 key = -1;
  double phase = 0;
};

class Effect final : public Plugin {
public:
  static FUnknown* create(void*) { return static_cast<IAudioProcessor*>(new Effect); }
  tresult PLUGIN_API initialize(FUnknown* context) override {
    const tresult result = Plugin::initialize(context);
    if (result == kResultOk) addAudioInput(STR16("In"), SpeakerArr::kStereo);
    return result;
  }
  uint32 PLUGIN_API getLatencySamples() override { return LATE; }
  tresult PLUGIN_API process(ProcessData& data) override {
    readSettings(data);
    if (!data.numInputs) return kResultOk;
    for (int32 i = 0; i < data.numSamples; i++) {
      for (int32 c = 0; c < 2 && c < data.outputs[0].numChannels; c++) {
        float& kept = late[c][at];
        data.outputs[0].channelBuffers32[c][i] = kept;
        kept = static_cast<float>(0.5 * level) * data.inputs[0].channelBuffers32[c][i];
      }
      at = (at + 1) % LATE;
    }
    return kResultOk;
  }

private:
  std::array<std::array<float, LATE>, 2> late{};
  size_t at = 0;
};

}  // namespace

BEGIN_FACTORY_DEF("Chordinal", "https://github.com/gridlocdev/chordinal", "")
DEF_CLASS2(INLINE_UID_FROM_FUID(SYNTH), PClassInfo::kManyInstances, kVstAudioEffectClass, "Test Synth", 0,
           PlugType::kInstrumentSynth, "1.0.0", kVstVersionString, Synth::create)
DEF_CLASS2(INLINE_UID_FROM_FUID(EFFECT), PClassInfo::kManyInstances, kVstAudioEffectClass, "Test Effect", 0,
           PlugType::kFx, "1.0.0", kVstVersionString, Effect::create)
END_FACTORY
