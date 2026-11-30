#include "wire.h"

#include <format>

namespace wire {

namespace {

/** fills `into` from the stream, or says it couldn't */
// The only raw-buffer calls in the helper: stdio takes a pointer and a length, and both come from one span.
#pragma clang unsafe_buffer_usage begin
std::size_t readSome(std::FILE *in, std::span<std::byte> into) { return std::fread(into.data(), 1, into.size(), in); }
void writeAll(std::FILE *out, std::span<const std::byte> bytes) { std::fwrite(bytes.data(), 1, bytes.size(), out); }
#pragma clang unsafe_buffer_usage end

bool readExactly(std::FILE *in, std::span<std::byte> into) {
  while (!into.empty()) {
    const std::size_t got = readSome(in, into);
    if (got == 0) return false;
    into = into.subspan(got);
  }
  return true;
}

constexpr std::uint32_t kMaxPayload = 64u << 20; // a plugin's state can be large; anything bigger is a broken stream

} // namespace

std::optional<Frame> readFrame(std::FILE *in) {
  std::array<std::byte, 8> head{};
  if (!readExactly(in, head)) return std::nullopt;
  Reader r(head);
  const auto type = r.read<std::uint32_t>();
  const auto length = r.read<std::uint32_t>();
  if (!type || !length || *length > kMaxPayload) return std::nullopt;
  Frame f{*type, std::vector<std::byte>(*length)};
  if (!readExactly(in, f.payload)) return std::nullopt;
  return f;
}

void Sender::send(Out type, std::span<const std::byte> payload) {
  Writer head;
  head.put(static_cast<std::uint32_t>(type)).put(static_cast<std::uint32_t>(payload.size()));
  const std::scoped_lock hold(lock_);
  writeAll(out_, head.bytes());
  writeAll(out_, payload);
  std::fflush(out_);
}

std::string jsonString(std::string_view s) {
  std::string out = "\"";
  for (const char c : s) {
    switch (c) {
    case '"': out += "\\\""; break;
    case '\\': out += "\\\\"; break;
    case '\n': out += "\\n"; break;
    case '\r': out += "\\r"; break;
    case '\t': out += "\\t"; break;
    default:
      if (static_cast<unsigned char>(c) < 0x20) out += std::format("\\u{:04x}", static_cast<unsigned>(c));
      else out += c;
    }
  }
  return out + "\"";
}

} // namespace wire
