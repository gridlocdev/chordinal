// One VST3 plugin instance: loaded from its bundle, set up for stereo at the host's rate, and processed block by
// block. Everything but `render` runs on the main thread; `render` runs on the reader thread, one call at a time.
#pragma once

#include "wire.h"

#include "pluginterfaces/gui/iplugview.h"
#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivstcomponent.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "public.sdk/source/vst/hosting/eventlist.h"
#include "public.sdk/source/vst/hosting/hostclasses.h"
#include "public.sdk/source/vst/hosting/module.h"
#include "public.sdk/source/vst/hosting/parameterchanges.h"
#include "public.sdk/source/vst/hosting/plugprovider.h"
#include "public.sdk/source/vst/hosting/processdata.h"

#include <cstdint>
#include <expected>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace host {

using Steinberg::IPtr;
namespace Vst = Steinberg::Vst;

struct NoteEvent {
  std::uint32_t offset; // frames into the block
  bool on;
  std::uint8_t channel;
  std::uint8_t key;
  float velocity; // 0..1
};

struct ParamPoint {
  std::uint32_t id;
  std::uint32_t offset;
  double value; // normalized 0..1
};

/** what the plugin does when its own window changes something; called on the main thread */
struct Listener {
  std::function<void(std::uint32_t id, double value)> edited;
  std::function<void()> dirty;
};

class ComponentHandler;

class Plugin {
public:
  static std::expected<std::unique_ptr<Plugin>, std::string>
  load(const std::string &bundle, const std::string &classId, double sampleRate, std::int32_t maxBlock, Listener listener);
  ~Plugin();
  Plugin(const Plugin &) = delete;
  Plugin &operator=(const Plugin &) = delete;

  /** what it is, as JSON */
  [[nodiscard]] std::string describe() const;
  /** its parameters, as JSON */
  [[nodiscard]] std::string params() const;

  /** renders `frames` frames into `out` (2 channels, each `frames` long), from `in` for an effect */
  void render(std::int64_t start, std::span<const NoteEvent> events, std::span<const ParamPoint> params,
              std::span<const std::vector<float>> in, std::span<std::vector<float>> out);
  /** all notes off and the plugin's tails cleared */
  void reset();

  [[nodiscard]] std::expected<std::pair<std::vector<std::byte>, std::vector<std::byte>>, std::string> state() const;
  std::expected<void, std::string> setState(std::span<const std::byte> component, std::span<const std::byte> controller);

  [[nodiscard]] bool isInstrument() const { return instrument_; }
  [[nodiscard]] Vst::IEditController *controller() const { return controller_.get(); }

private:
  Plugin() = default;
  void block(std::int64_t start, std::int32_t frames, std::int32_t from, std::span<const NoteEvent> events,
             std::span<const ParamPoint> params, std::span<const std::vector<float>> in,
             std::span<std::vector<float>> out);

  VST3::Hosting::Module::Ptr module_;
  std::unique_ptr<Vst::PlugProvider> provider_;
  IPtr<Vst::IComponent> component_;
  IPtr<Vst::IAudioProcessor> processor_;
  IPtr<Vst::IEditController> controller_;
  IPtr<ComponentHandler> handler_;
  Vst::HostProcessData data_;
  Vst::EventList events_;
  Vst::ParameterChanges changes_;
  Vst::ProcessContext context_{};
  std::string name_, vendor_, version_, subCategories_;
  double sampleRate_ = 48000;
  std::int32_t maxBlock_ = 512;
  std::int32_t inputs_ = 0;
  std::int32_t outputs_ = 0;
  bool instrument_ = false;
  bool processing_ = false;
  std::vector<std::vector<float>> scratchIn_, scratchOut_;
};

/** the plugins in one .vst3 bundle, as JSON, or why it couldn't be read */
std::expected<std::string, std::string> scan(const std::string &bundle);

/** the host the plugins see (its name, its message and attribute classes) */
Vst::HostApplication &hostApplication();

} // namespace host
