// The plugin's own window, opened and closed on the main thread.
#pragma once

#include "plugin.h"

#include <expected>
#include <functional>
#include <memory>
#include <string>

namespace host {

class Editor {
public:
  /** opens the plugin's window titled `title`; `closed` runs when the user closes it */
  static std::expected<std::unique_ptr<Editor>, std::string> open(Plugin &plugin, const std::string &title,
                                                                  std::function<void()> closed);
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
