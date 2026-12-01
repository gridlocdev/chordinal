// chordinal-vst-host: runs one VST3 plugin for Chordinal, in its own process so a plugin that crashes takes only
// this process with it.
//
//   chordinal-vst-host scan <bundle.vst3>                                  prints the bundle's plugins as JSON
//   chordinal-vst-host serve <bundle.vst3> <class id> <sample rate> <max block>
//
// `serve` speaks the frames in wire.h on stdin and stdout: every request gets one reply, in order, and the notices
// (paramEdit, dirty, editorClosed, key) come between them. Rendering runs on the thread that reads stdin; the
// plugin's controller and its window run on the main thread, as VST3 asks.

#include "editor.h"
#include "plugin.h"
#include "wire.h"

#import <Cocoa/Cocoa.h>

#include <charconv>
#include <cstdio>
#include <print>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace {

using host::Editor;
using host::Plugin;
using wire::In;
using wire::Out;

std::unique_ptr<wire::Sender> sender;
std::unique_ptr<Plugin> plugin;
std::unique_ptr<Editor> editor;
std::string title;

template <typename T> std::optional<T> number(std::string_view s) {
  T v{};
  const auto [end, ec] = std::from_chars(s.begin(), s.end(), v);
  if (ec != std::errc{} || end != s.end()) return std::nullopt;
  return v;
}

/** runs `f` on the main thread and waits for it */
void onMain(void (^f)(void)) { dispatch_sync(dispatch_get_main_queue(), f); }

/** a render request: reads it, renders it and sends the audio back; false if the request was malformed */
bool render(wire::Reader &r) {
  const auto start = r.read<std::int64_t>();
  const auto frames = r.read<std::uint32_t>();
  const auto nEvents = r.read<std::uint32_t>();
  if (!start || !frames || !nEvents || *frames > (1u << 20)) return false;
  std::vector<host::NoteEvent> events;
  events.reserve(*nEvents);
  for (std::uint32_t i = 0; i < *nEvents; ++i) {
    const auto offset = r.read<std::uint32_t>();
    const auto kind = r.read<std::uint8_t>();
    const auto channel = r.read<std::uint8_t>();
    const auto key = r.read<std::uint8_t>();
    const auto pad = r.read<std::uint8_t>();
    const auto velocity = r.read<float>();
    if (!offset || !kind || !channel || !key || !pad || !velocity) return false;
    events.push_back({*offset, *kind != 0, *channel, *key, *velocity});
  }
  const auto nParams = r.read<std::uint32_t>();
  if (!nParams) return false;
  std::vector<host::ParamPoint> params;
  params.reserve(*nParams);
  for (std::uint32_t i = 0; i < *nParams; ++i) {
    const auto id = r.read<std::uint32_t>();
    const auto offset = r.read<std::uint32_t>();
    const auto value = r.read<double>();
    if (!id || !offset || !value) return false;
    params.push_back({*id, *offset, *value});
  }
  const auto inChannels = r.read<std::uint32_t>();
  if (!inChannels || *inChannels > 2) return false;
  std::vector<std::vector<float>> in(*inChannels, std::vector<float>(*frames));
  for (auto &ch : in)
    if (!r.floats(ch)) return false;
  std::vector<std::vector<float>> out(2, std::vector<float>(*frames));
  plugin->render(*start, events, params, in, out);
  wire::Writer w;
  w.put(*start).put(*frames).put(std::uint32_t{2});
  for (const auto &ch : out) w.put(std::span<const float>(ch));
  sender->send(Out::audio, w);
  return true;
}

void getState() {
  onMain(^{
    auto s = plugin->state();
    if (!s) return sender->send(Out::error, s.error());
    wire::Writer w;
    w.put(static_cast<std::uint32_t>(s->first.size())).put(std::span<const std::byte>(s->first));
    w.put(static_cast<std::uint32_t>(s->second.size())).put(std::span<const std::byte>(s->second));
    sender->send(Out::state, w);
  });
}

bool setState(wire::Reader &r) {
  const auto n1 = r.read<std::uint32_t>();
  const auto comp = n1 ? r.bytes(*n1) : std::nullopt;
  const auto n2 = comp ? r.read<std::uint32_t>() : std::nullopt;
  const auto ctrl = n2 ? r.bytes(*n2) : std::nullopt;
  if (!ctrl) return false;
  const std::vector<std::byte> a(comp->begin(), comp->end()), b(ctrl->begin(), ctrl->end());
  onMain(^{
    auto done = plugin->setState(a, b);
    if (done) sender->send(Out::ok);
    else sender->send(Out::error, done.error());
  });
  return true;
}

void openEditor() {
  onMain(^{
    if (editor) {
      editor->raise();
      return sender->send(Out::ok);
    }
    auto e = Editor::open(
        *plugin, title,
        [] {
          // the window is closing: let it finish, then let the view go
          dispatch_async(dispatch_get_main_queue(), ^{
            editor.reset();
            sender->send(Out::editorClosed);
          });
        },
        [](std::string_view what, std::string_view code) {
          sender->send(Out::key, std::string(what) + " " + std::string(code));
        });
    if (!e) return sender->send(Out::error, e.error());
    editor = std::move(*e);
    sender->send(Out::ok);
  });
}

/** reads stdin until it ends or says quit, then shuts the plugin down and exits */
void serve() {
  while (auto frame = wire::readFrame(stdin)) {
    wire::Reader r(frame->payload);
    bool ok = true;
    switch (static_cast<In>(frame->type)) {
    case In::render: ok = render(r); break;
    case In::getState: getState(); break;
    case In::setState: ok = setState(r); break;
    case In::params: onMain(^{ sender->send(Out::params, plugin->params()); }); break;
    case In::openEditor: openEditor(); break;
    case In::closeEditor: onMain(^{ editor.reset(); }); sender->send(Out::ok); break;
    case In::reset: plugin->reset(); sender->send(Out::ok); break;
    case In::quit: goto done;
    default: ok = false;
    }
    if (!ok) sender->send(Out::error, "malformed request");
  }
done:
  onMain(^{
    editor.reset();
    plugin.reset();
  });
  // the plugin is gone; leave without static destructors, which would race the main thread's run loop
  std::fflush(stdout);
  std::_Exit(0);
}

int scan(std::string_view bundle) {
  auto out = host::scan(std::string(bundle));
  if (!out) {
    std::println(stderr, "{}", out.error());
    return 1;
  }
  std::println("{}", *out);
  return 0;
}

int usage() {
  std::print(stderr, "usage: chordinal-vst-host scan <bundle.vst3>\n"
                     "       chordinal-vst-host serve <bundle.vst3> <class id> <sample rate> <max block>\n");
  return 2;
}

} // namespace

int main(int argc, char *argv[]) {
#pragma clang unsafe_buffer_usage begin // argv comes from the C runtime as a pointer and a count
  const std::vector<std::string_view> args(argv, argv + argc);
#pragma clang unsafe_buffer_usage end
  if (args.size() == 3 && args.at(1) == "scan") return scan(args.at(2));
  if (args.size() != 6 || args.at(1) != "serve") return usage();
  const auto rate = number<std::int32_t>(args.at(4));
  const auto block = number<std::int32_t>(args.at(5));
  if (!rate || !block || *rate < 8000 || *block < 16 || *block > 8192) return usage();

  sender = std::make_unique<wire::Sender>(stdout);
  @autoreleasepool {
    [NSApplication sharedApplication];
    // no Dock icon and no menu bar of its own: the window belongs to Chordinal
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    host::Listener listener{
        [](std::uint32_t id, double value) {
          wire::Writer w;
          w.put(id).put(value);
          sender->send(Out::paramEdit, w);
        },
        [] { sender->send(Out::dirty); },
    };
    auto loaded = Plugin::load(std::string(args.at(2)), std::string(args.at(3)), *rate, *block, listener);
    if (!loaded) {
      sender->send(Out::error, loaded.error());
      return 1;
    }
    plugin = std::move(*loaded);
    title = plugin->describe();
    sender->send(Out::ready, title);
    title = std::string(args.at(2)).substr(std::string(args.at(2)).find_last_of('/') + 1);
    std::thread(serve).detach();
    [NSApp run];
  }
  return 0;
}
