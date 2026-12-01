// The plugin's own window, opened and closed on the main thread.
#pragma once

#include "plugin.h"

#include <expected>
#include <functional>
#include <memory>
#include <string>
#include <string_view>

namespace host {

class Editor {
public:
  /** a note key pressed or let go in the window: "down", "repeat" or "up", and the key's web code ("KeyA") */
  using KeyFn = std::function<void(std::string_view what, std::string_view code)>;

  /** opens the plugin's window titled `title`; `closed` runs when the user closes it, and `key` gets the note keys
   * typed in it (the letter keys Chordinal plays, and Z and X), which the plugin then doesn't */
  static std::expected<std::unique_ptr<Editor>, std::string> open(Plugin &plugin, const std::string &title,
                                                                  std::function<void()> closed, KeyFn key);
  ~Editor();
  Editor(const Editor &) = delete;
  Editor &operator=(const Editor &) = delete;
  void raise();

  struct Impl;

private:
  explicit Editor(std::unique_ptr<Impl> impl);
  std::unique_ptr<Impl> impl_;
};

} // namespace host
