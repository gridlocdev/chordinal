#include "plugin.h"

#include "pluginterfaces/base/ustring.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"
#include "pluginterfaces/vst/vstspeaker.h"
#include "public.sdk/source/common/memorystream.h"
#include "public.sdk/source/vst/utility/stringconvert.h"

#include <algorithm>
#include <format>

namespace host {

using namespace Steinberg;

Vst::HostApplication &hostApplication() {
  static Vst::HostApplication app;
  return app;
}

/** what the plugin calls when its own window moves a parameter or loads a preset */
class ComponentHandler final : public Vst::IComponentHandler {
public:
  explicit ComponentHandler(Listener listener) : listener_(std::move(listener)) {}

  tresult PLUGIN_API beginEdit(Vst::ParamID) override { return kResultOk; }
  tresult PLUGIN_API endEdit(Vst::ParamID) override { return kResultOk; }
  tresult PLUGIN_API performEdit(Vst::ParamID id, Vst::ParamValue value) override {
    {
      const std::scoped_lock hold(lock_);
      pending_.push_back({id, 0, value});
    }
    if (listener_.edited) listener_.edited(id, value);
    return kResultOk;
  }
  tresult PLUGIN_API restartComponent(int32) override {
    if (listener_.dirty) listener_.dirty();
    return kResultOk;
  }

  /** the edits made since the last block, for the processor */
  std::vector<ParamPoint> take() {
    const std::scoped_lock hold(lock_);
    return std::exchange(pending_, {});
  }

  tresult PLUGIN_API queryInterface(const TUID iid, void **obj) override {
    QUERY_INTERFACE(iid, obj, FUnknown::iid, Vst::IComponentHandler)
    QUERY_INTERFACE(iid, obj, Vst::IComponentHandler::iid, Vst::IComponentHandler)
    *obj = nullptr;
    return kNoInterface;
  }
  uint32 PLUGIN_API addRef() override { return ++refs_; }
  uint32 PLUGIN_API release() override {
    const uint32 left = --refs_;
    if (left == 0) delete this;
    return left;
  }

private:
  ~ComponentHandler() = default;
  std::atomic<uint32> refs_{1};
  Listener listener_;
  std::mutex lock_;
  std::vector<ParamPoint> pending_;
};

namespace {

std::string lower(std::string s) {
  std::ranges::transform(s, s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return s;
}

std::expected<VST3::Hosting::ClassInfo, std::string> findClass(const VST3::Hosting::PluginFactory &factory,
                                                               const std::string &classId) {
  for (const auto &info : factory.classInfos()) {
    if (info.category() != kVstAudioEffectClass) continue;
    if (classId.empty() || lower(info.ID().toString()) == lower(classId)) return info;
  }
  return std::unexpected("the bundle has no such plugin");
}

bool activateStereo(Vst::IComponent &c, Vst::MediaType media, Vst::BusDirection dir, int32 &count) {
  count = c.getBusCount(media, dir);
  if (count > 0) c.activateBus(media, dir, 0, true);
  return count > 0;
}

/** a stream that reads from bytes the caller owns */
IPtr<MemoryStream> streamOf(std::span<const std::byte> bytes) {
  auto s = owned(new MemoryStream());
  int32 wrote = 0;
  s->write(const_cast<std::byte *>(bytes.data()), static_cast<int32>(bytes.size()), &wrote);
  s->seek(0, IBStream::kIBSeekSet, nullptr);
  return s;
}

std::vector<std::byte> bytesOf(MemoryStream &s) {
  const auto size = static_cast<std::size_t>(s.getSize());
  std::vector<std::byte> out(size);
  s.seek(0, IBStream::kIBSeekSet, nullptr);
  int32 read = 0;
  if (size > 0) s.read(out.data(), static_cast<int32>(size), &read);
  out.resize(static_cast<std::size_t>(std::max(read, 0)));
  return out;
}

} // namespace

std::expected<std::unique_ptr<Plugin>, std::string> Plugin::load(const std::string &bundle, const std::string &classId,
                                                                 double sampleRate, int32 maxBlock, Listener listener) {
  std::string error;
  auto module = VST3::Hosting::Module::create(bundle, error);
  if (!module) return std::unexpected(error.empty() ? "the bundle couldn't be loaded" : error);
  auto factory = module->getFactory();
  factory.setHostContext(&hostApplication());
  auto info = findClass(factory, classId);
  if (!info) return std::unexpected(info.error());

  std::unique_ptr<Plugin> p(new Plugin());
  p->module_ = module;
  p->name_ = info->name();
  p->vendor_ = info->vendor();
  p->version_ = info->version();
  p->subCategories_ = info->subCategoriesString();
  p->instrument_ = p->subCategories_.find("Instrument") != std::string::npos;
  p->sampleRate_ = sampleRate;
  p->maxBlock_ = maxBlock;
  Vst::PluginContextFactory::instance().setPluginContext(&hostApplication());
  p->provider_ = std::make_unique<Vst::PlugProvider>(factory, *info, true);
  if (!p->provider_->initialize()) return std::unexpected("the plugin wouldn't start");
  p->component_ = p->provider_->getComponentPtr();
  p->controller_ = p->provider_->getControllerPtr();
  p->processor_ = U::cast<Vst::IAudioProcessor>(p->component_);
  if (!p->component_ || !p->processor_) return std::unexpected("the plugin has no audio processor");
  p->handler_ = owned(new ComponentHandler(std::move(listener)));
  if (p->controller_) p->controller_->setComponentHandler(p->handler_);

  auto &c = *p->component_;
  int32 events = 0;
  activateStereo(c, Vst::kAudio, Vst::kOutput, p->outputs_);
  activateStereo(c, Vst::kAudio, Vst::kInput, p->inputs_);
  activateStereo(c, Vst::kEvent, Vst::kInput, events);
  if (p->outputs_ == 0) return std::unexpected("the plugin has no audio output");
  Vst::SpeakerArrangement stereo = Vst::SpeakerArr::kStereo;
  p->processor_->setBusArrangements(p->inputs_ > 0 ? &stereo : nullptr, p->inputs_ > 0 ? 1 : 0, &stereo, 1);

  Vst::ProcessSetup setup{Vst::kRealtime, Vst::kSample32, maxBlock, sampleRate};
  if (p->processor_->setupProcessing(setup) != kResultOk) return std::unexpected("the plugin refused the sample rate");
  if (c.setActive(true) != kResultOk) return std::unexpected("the plugin wouldn't switch on");
  // 0 samples: the buffers are ours (scratch vectors), so unprepare must not free them
  p->data_.prepare(c, 0, Vst::kSample32);
  p->events_.setMaxSize(1024);
  p->changes_.setMaxParameters(512);
  p->processor_->setProcessing(true);
  p->processing_ = true;
  p->scratchIn_.assign(2, std::vector<float>(static_cast<std::size_t>(maxBlock)));
  p->scratchOut_.assign(2, std::vector<float>(static_cast<std::size_t>(maxBlock)));
  return p;
}

Plugin::~Plugin() {
  if (processor_ && processing_) processor_->setProcessing(false);
  if (component_) component_->setActive(false);
  data_.unprepare();
  if (controller_) controller_->setComponentHandler(nullptr);
  provider_.reset();
}

std::string Plugin::describe() const {
  return std::format(R"({{"name":{},"vendor":{},"version":{},"subCategories":{},"instrument":{},"inputs":{},)"
                     R"("latency":{},"hasEditor":{}}})",
                     wire::jsonString(name_), wire::jsonString(vendor_), wire::jsonString(version_),
                     wire::jsonString(subCategories_), instrument_, inputs_ > 0, processor_->getLatencySamples(),
                     controller_ != nullptr);
}

std::string Plugin::params() const {
  std::string out = "[";
  if (controller_) {
    const int32 n = controller_->getParameterCount();
    for (int32 i = 0; i < n; ++i) {
      Vst::ParameterInfo info{};
      if (controller_->getParameterInfo(i, info) != kResultOk) continue;
      if ((info.flags & Vst::ParameterInfo::kIsHidden) != 0) continue;
      const auto title = Steinberg::Vst::StringConvert::convert(info.title);
      const auto units = Steinberg::Vst::StringConvert::convert(info.units);
      if (out.size() > 1) out += ',';
      out += std::format(R"({{"id":{},"title":{},"units":{},"default":{},"value":{},"steps":{},"automatable":{}}})",
                         info.id, wire::jsonString(title), wire::jsonString(units), info.defaultNormalizedValue,
                         controller_->getParamNormalized(info.id), info.stepCount,
                         (info.flags & Vst::ParameterInfo::kCanAutomate) != 0);
    }
  }
  return out + "]";
}

void Plugin::render(std::int64_t start, std::span<const NoteEvent> events, std::span<const ParamPoint> params,
                    std::span<const std::vector<float>> in, std::span<std::vector<float>> out) {
  const auto frames = static_cast<int32>(out.empty() ? 0 : out.front().size());
  for (int32 from = 0; from < frames; from += maxBlock_) {
    const int32 n = std::min(maxBlock_, frames - from);
    block(start + from, n, from, events, params, in, out);
  }
}

void Plugin::block(std::int64_t start, int32 frames, int32 from, std::span<const NoteEvent> events,
                   std::span<const ParamPoint> params, std::span<const std::vector<float>> in,
                   std::span<std::vector<float>> out) {
  const auto inBlock = [&](std::uint32_t offset) {
    return offset >= static_cast<std::uint32_t>(from) && offset < static_cast<std::uint32_t>(from + frames);
  };
  events_.clear();
  for (const auto &e : events) {
    if (!inBlock(e.offset)) continue;
    Vst::Event ev{};
    ev.sampleOffset = static_cast<int32>(e.offset) - from;
    if (e.on) {
      ev.type = Vst::Event::kNoteOnEvent;
      ev.noteOn = {e.channel, e.key, 0.f, e.velocity, 0, -1};
    } else {
      ev.type = Vst::Event::kNoteOffEvent;
      ev.noteOff = {e.channel, e.key, e.velocity, -1, 0.f};
    }
    events_.addEvent(ev);
  }
  changes_.clearQueue();
  const auto addPoint = [&](const ParamPoint &p, int32 offset) {
    int32 index = 0;
    if (auto *q = changes_.addParameterData(p.id, index)) q->addPoint(offset, p.value, index);
  };
  for (const auto &p : handler_->take()) addPoint(p, 0);
  for (const auto &p : params)
    if (inBlock(p.offset)) addPoint(p, static_cast<int32>(p.offset) - from);

  const auto at = static_cast<std::size_t>(from);
  const auto len = static_cast<std::size_t>(frames);
  for (std::size_t ch = 0; ch < 2; ++ch) {
    auto &si = scratchIn_.at(ch);
    if (ch < in.size()) std::ranges::copy(std::span(in[ch]).subspan(at, len), si.begin());
    else std::ranges::fill(si, 0.f);
    data_.setChannelBuffer(Vst::kOutput, 0, static_cast<int32>(ch), scratchOut_.at(ch).data());
    if (inputs_ > 0) data_.setChannelBuffer(Vst::kInput, 0, static_cast<int32>(ch), si.data());
  }
  context_.state = Vst::ProcessContext::kPlaying;
  context_.sampleRate = sampleRate_;
  context_.projectTimeSamples = start;
  data_.numSamples = frames;
  data_.inputEvents = &events_;
  data_.inputParameterChanges = &changes_;
  data_.processContext = &context_;
  processor_->process(data_);
  for (std::size_t ch = 0; ch < out.size() && ch < 2; ++ch)
    std::ranges::copy(std::span(scratchOut_.at(ch)).first(len), std::span(out[ch]).subspan(at, len).begin());
}

void Plugin::reset() {
  // switching processing off and on is how VST3 asks a plugin to drop its voices and tails
  processor_->setProcessing(false);
  component_->setActive(false);
  component_->setActive(true);
  processor_->setProcessing(true);
}

std::expected<std::pair<std::vector<std::byte>, std::vector<std::byte>>, std::string> Plugin::state() const {
  auto comp = owned(new MemoryStream());
  if (component_->getState(comp) != kResultOk) return std::unexpected("the plugin didn't give its state");
  std::vector<std::byte> ctrl;
  if (controller_) {
    auto s = owned(new MemoryStream());
    if (controller_->getState(s) == kResultOk) ctrl = bytesOf(*s);
  }
  return std::pair{bytesOf(*comp), std::move(ctrl)};
}

std::expected<void, std::string> Plugin::setState(std::span<const std::byte> component,
                                                  std::span<const std::byte> controller) {
  auto comp = streamOf(component);
  if (component_->setState(comp) != kResultOk) return std::unexpected("the plugin didn't take its saved state");
  if (controller_) {
    comp->seek(0, IBStream::kIBSeekSet, nullptr);
    controller_->setComponentState(comp);
    if (!controller.empty()) controller_->setState(streamOf(controller));
  }
  return {};
}

std::expected<std::string, std::string> scan(const std::string &bundle) {
  std::string error;
  auto module = VST3::Hosting::Module::create(bundle, error);
  if (!module) return std::unexpected(error.empty() ? "the bundle couldn't be loaded" : error);
  std::string out = "[";
  for (const auto &info : module->getFactory().classInfos()) {
    if (info.category() != kVstAudioEffectClass) continue;
    const auto sub = info.subCategoriesString();
    if (out.size() > 1) out += ',';
    out += std::format(R"({{"id":{},"name":{},"vendor":{},"version":{},"subCategories":{},"instrument":{}}})",
                       wire::jsonString(info.ID().toString()), wire::jsonString(info.name()),
                       wire::jsonString(info.vendor()), wire::jsonString(info.version()), wire::jsonString(sub),
                       sub.find("Instrument") != std::string::npos);
  }
  return out + "]";
}

} // namespace host
