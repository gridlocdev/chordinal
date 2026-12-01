#include "editor.h"

#import <Cocoa/Cocoa.h>

using namespace Steinberg;

/** tells the editor when the user closes its window */
@interface ChordinalEditorDelegate : NSObject <NSWindowDelegate>
@property(nonatomic, copy) void (^onClose)(void);
@end

@implementation ChordinalEditorDelegate
- (void)windowWillClose:(NSNotification *)note {
  if (self.onClose) self.onClose();
}
@end

namespace host {

namespace {

/** the web code of a key Chordinal plays (the note keys, and Z and X for the octave), by its macOS key code */
std::string_view noteKeyCode(unsigned short keyCode) {
  switch (keyCode) {
  case 0: return "KeyA";
  case 13: return "KeyW";
  case 1: return "KeyS";
  case 14: return "KeyE";
  case 2: return "KeyD";
  case 3: return "KeyF";
  case 17: return "KeyT";
  case 5: return "KeyG";
  case 16: return "KeyY";
  case 4: return "KeyH";
  case 32: return "KeyU";
  case 38: return "KeyJ";
  case 40: return "KeyK";
  case 31: return "KeyO";
  case 37: return "KeyL";
  case 35: return "KeyP";
  case 41: return "Semicolon";
  case 39: return "Quote";
  case 6: return "KeyZ";
  case 7: return "KeyX";
  default: return {};
  }
}

} // namespace

/** what the plugin's view calls to resize its window */
class Frame final : public IPlugFrame {
public:
  explicit Frame(NSWindow *window) : window_(window) {}
  tresult PLUGIN_API resizeView(IPlugView *view, ViewRect *size) override {
    if (!view || !size) return kInvalidArgument;
    [window_ setContentSize:NSMakeSize(size->getWidth(), size->getHeight())];
    view->onSize(size);
    return kResultOk;
  }
  tresult PLUGIN_API queryInterface(const TUID iid, void **obj) override {
    QUERY_INTERFACE(iid, obj, FUnknown::iid, IPlugFrame)
    QUERY_INTERFACE(iid, obj, IPlugFrame::iid, IPlugFrame)
    *obj = nullptr;
    return kNoInterface;
  }
  uint32 PLUGIN_API addRef() override { return 1; }  // owned by Editor::Impl
  uint32 PLUGIN_API release() override { return 1; }

private:
  NSWindow *window_;
};

struct Editor::Impl {
  IPtr<IPlugView> view;
  NSWindow *window = nil;
  ChordinalEditorDelegate *delegate = nil;
  std::unique_ptr<Frame> frame;
  id keyMonitor = nil;
  bool attached = false;

  ~Impl() {
    if (keyMonitor) [NSEvent removeMonitor:keyMonitor];
    if (view && attached) view->removed();
    if (view) view->setFrame(nullptr);
    if (window) {
      window.delegate = nil;
      [window orderOut:nil];
    }
  }
};

Editor::Editor(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Editor::~Editor() = default;

std::expected<std::unique_ptr<Editor>, std::string> Editor::open(Plugin &plugin, const std::string &title,
                                                                 std::function<void()> closed, KeyFn key) {
  auto *controller = plugin.controller();
  if (!controller) return std::unexpected("the plugin has no window");
  auto impl = std::make_unique<Impl>();
  impl->view = owned(controller->createView(Vst::ViewType::kEditor));
  if (!impl->view || impl->view->isPlatformTypeSupported(kPlatformTypeNSView) != kResultTrue)
    return std::unexpected("the plugin has no window");
  ViewRect rect{};
  if (impl->view->getSize(&rect) != kResultOk || rect.getWidth() <= 0) rect = ViewRect(0, 0, 640, 480);

  NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable;
  if (impl->view->canResize() == kResultTrue) style |= NSWindowStyleMaskResizable;
  impl->window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, rect.getWidth(), rect.getHeight())
                                             styleMask:style
                                               backing:NSBackingStoreBuffered
                                                 defer:NO];
  impl->window.releasedWhenClosed = NO;
  impl->window.title = [NSString stringWithUTF8String:title.c_str()];
  impl->frame = std::make_unique<Frame>(impl->window);
  impl->view->setFrame(impl->frame.get());
  impl->delegate = [ChordinalEditorDelegate new];
  auto onClose = std::move(closed);
  impl->delegate.onClose = ^{
    if (onClose) onClose();
  };
  impl->window.delegate = impl->delegate;
  if (impl->view->attached((__bridge void *)impl->window.contentView, kPlatformTypeNSView) != kResultOk)
    return std::unexpected("the plugin's window wouldn't open");
  impl->attached = true;
  // the note keys play Chordinal, as they do in its own window, unless a text field of the plugin's has the focus
  NSWindow *window = impl->window;
  auto onKey = std::move(key);
  impl->keyMonitor = [NSEvent
      addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown | NSEventMaskKeyUp
                                   handler:^NSEvent *(NSEvent *e) {
                                     const auto mods = NSEventModifierFlagCommand | NSEventModifierFlagControl |
                                                       NSEventModifierFlagOption;
                                     if (e.window != window || (e.modifierFlags & mods) ||
                                         [window.firstResponder isKindOfClass:[NSText class]])
                                       return e;
                                     const auto code = noteKeyCode(e.keyCode);
                                     if (code.empty() || !onKey) return e;
                                     onKey(e.type == NSEventTypeKeyUp ? "up" : e.isARepeat ? "repeat" : "down", code);
                                     return nil;
                                   }];
  [impl->window center];
  [NSApp activateIgnoringOtherApps:YES];
  [impl->window makeKeyAndOrderFront:nil];
  return std::unique_ptr<Editor>(new Editor(std::move(impl)));
}

void Editor::raise() {
  [NSApp activateIgnoringOtherApps:YES];
  [impl_->window makeKeyAndOrderFront:nil];
}

} // namespace host
