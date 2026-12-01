// The helper's wire format: frames of { u32 type, u32 length, payload } on stdin and stdout, little-endian.
// Reading never goes past the payload: every read is checked and fails as a whole.
#pragma once

#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <expected>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace wire {

static_assert(std::endian::native == std::endian::little, "the wire format is little-endian");

enum class In : std::uint32_t {
  render = 1,     // u64 start, u32 frames, events, params, input audio  -> Out::audio
  getState = 2,   //                                                      -> Out::state
  setState = 3,   // u32 n, component bytes, u32 n, controller bytes     -> Out::ok
  params = 4,     //                                                      -> Out::params
  openEditor = 5, //                                                      -> Out::ok or Out::error
  closeEditor = 6,
  reset = 7, // all notes off: the transport stopped or jumped
  quit = 8,
};

enum class Out : std::uint32_t {
  ready = 100,  // JSON: what the plugin is
  audio = 101,  // u64 start, u32 frames, u32 channels, channels * frames f32
  state = 102,  // u32 n, component bytes, u32 n, controller bytes
  ok = 103,
  params = 104, // JSON: the parameters
  paramEdit = 110,    // u32 id, f64 value: moved in the plugin's own window
  dirty = 111,        // the plugin's state changed in a way the parameters don't show (a preset was loaded)
  editorClosed = 112, // the plugin's window was closed
  key = 113,          // utf-8 "down KeyA", "repeat KeyA" or "up KeyA": a note key pressed in the plugin's window
  error = 199,        // utf-8 text
};

struct Frame {
  std::uint32_t type{};
  std::vector<std::byte> payload;
};

/** reads values off a payload, front to back; a short payload is an error, never a read past its end */
class Reader {
public:
  explicit Reader(std::span<const std::byte> bytes) : rest_(bytes) {}

  template <typename T> std::optional<T> read() {
    static_assert(std::is_trivially_copyable_v<T>);
    if (rest_.size() < sizeof(T)) return std::nullopt;
    std::array<std::byte, sizeof(T)> raw{};
    std::ranges::copy(rest_.first<sizeof(T)>(), raw.begin());
    rest_ = rest_.subspan(sizeof(T));
    return std::bit_cast<T>(raw);
  }

  std::optional<std::span<const std::byte>> bytes(std::size_t n) {
    if (rest_.size() < n) return std::nullopt;
    auto out = rest_.first(n);
    rest_ = rest_.subspan(n);
    return out;
  }

  /** n floats into `into`, which must hold exactly n */
  bool floats(std::span<float> into) {
    for (float &f : into) {
      auto v = read<float>();
      if (!v) return false;
      f = *v;
    }
    return true;
  }

  [[nodiscard]] bool done() const { return rest_.empty(); }

private:
  std::span<const std::byte> rest_;
};

/** builds a payload */
class Writer {
public:
  template <typename T> Writer &put(const T &v) {
    static_assert(std::is_trivially_copyable_v<T>);
    auto raw = std::bit_cast<std::array<std::byte, sizeof(T)>>(v);
    bytes_.insert(bytes_.end(), raw.begin(), raw.end());
    return *this;
  }
  Writer &put(std::span<const std::byte> b) {
    bytes_.insert(bytes_.end(), b.begin(), b.end());
    return *this;
  }
  Writer &put(std::span<const float> fs) {
    bytes_.reserve(bytes_.size() + fs.size_bytes());
    for (float f : fs) put(f);
    return *this;
  }
  Writer &put(std::string_view s) { return put(std::as_bytes(std::span(s))); }
  [[nodiscard]] std::span<const std::byte> bytes() const { return bytes_; }

private:
  std::vector<std::byte> bytes_;
};

/** reads one whole frame from a stream; nullopt at the end of the stream or on a truncated frame */
std::optional<Frame> readFrame(std::FILE *in);

/** writes frames whole, from any thread */
class Sender {
public:
  explicit Sender(std::FILE *out) : out_(out) {}
  void send(Out type, std::span<const std::byte> payload);
  void send(Out type, const Writer &w) { send(type, w.bytes()); }
  void send(Out type, std::string_view text) { send(type, std::as_bytes(std::span(text))); }
  void send(Out type) { send(type, std::span<const std::byte>{}); }

private:
  std::mutex lock_;
  std::FILE *out_;
};

/** a JSON string literal for s, quotes included */
std::string jsonString(std::string_view s);

} // namespace wire
