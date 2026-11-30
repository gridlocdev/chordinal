#!/usr/bin/env bash
# Builds chordinal-vst-host into apps/vst-host/build/. `just vst-host` runs it; `just vst-sdk` fetches the SDK first.
# Usage: build.sh [release|debug]   (debug adds AddressSanitizer and UBSan and libc++'s extensive checks)
set -euo pipefail
cd "$(dirname "$0")"
MODE=${1:-release}
SDK=vst3sdk
[ -d "$SDK/pluginterfaces" ] || { echo "The VST3 SDK isn't here: run just vst-sdk" >&2; exit 1; }
OUT=build/$MODE
mkdir -p "$OUT/obj"

COMMON=(-std=c++23 -arch "$(uname -m)" -mmacosx-version-min=13.3 -I"$SDK" -DRELEASE=1)
if [ "$MODE" = debug ]; then
  COMMON+=(-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer
           -D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_DEBUG)
else
  COMMON+=(-O2 -D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST)
fi
# Our own code: every warning, raw buffer indexing and arithmetic refused, dangling references caught. The SDK's
# headers come in as system headers, so their warnings stay out of it.
OURS=(-Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wno-sign-conversion -Werror
      -Wunsafe-buffer-usage -Wdangling -Wreturn-stack-address -Wno-gnu-zero-variadic-macro-arguments
      --system-header-prefix=pluginterfaces/ --system-header-prefix=public.sdk/ --system-header-prefix=base/)
SDK_SOURCES=(
  pluginterfaces/base/coreiids.cpp pluginterfaces/base/funknown.cpp pluginterfaces/base/ustring.cpp
  pluginterfaces/base/conststringtable.cpp
  base/source/fobject.cpp base/source/baseiids.cpp base/source/fdebug.cpp base/source/updatehandler.cpp
  base/source/fstring.cpp base/source/fbuffer.cpp base/thread/source/flock.cpp
  public.sdk/source/common/memorystream.cpp public.sdk/source/common/commonstringconvert.cpp
  public.sdk/source/vst/utility/stringconvert.cpp public.sdk/source/vst/vstinitiids.cpp public.sdk/source/common/commoniids.cpp public.sdk/source/common/threadchecker_mac.mm
  public.sdk/source/vst/hosting/module.cpp public.sdk/source/vst/hosting/module_mac.mm
  public.sdk/source/vst/hosting/hostclasses.cpp public.sdk/source/vst/hosting/pluginterfacesupport.cpp
  public.sdk/source/vst/hosting/plugprovider.cpp public.sdk/source/vst/hosting/connectionproxy.cpp
  public.sdk/source/vst/hosting/eventlist.cpp public.sdk/source/vst/hosting/parameterchanges.cpp
  public.sdk/source/vst/hosting/processdata.cpp
)
OUR_SOURCES=(src/wire.cpp src/plugin.cpp src/editor.mm src/main.mm)

compile() { # source, then flags
  local src=$1; shift
  local obj="$OUT/obj/$(echo "$src" | tr / _).o"
  if [ ! -f "$obj" ] || [ "$src" -nt "$obj" ] || [ "$0" -nt "$obj" ] || [[ "$src" == src/* ]]; then
    local lang=(); [[ "$src" == *.mm ]] && lang=(-x objective-c++ -fobjc-arc)
    clang++ "${COMMON[@]}" ${lang[@]+"${lang[@]}"} "$@" -c "$src" -o "$obj"
  fi
  echo "$obj"
}
OBJS=()
for s in "${SDK_SOURCES[@]}"; do OBJS+=("$(compile "$SDK/$s" -w)"); done
for s in "${OUR_SOURCES[@]}"; do OBJS+=("$(compile "$s" "${OURS[@]}")"); done
clang++ "${COMMON[@]}" "${OBJS[@]}" -framework Cocoa -framework CoreFoundation -o "$OUT/chordinal-vst-host"
echo "$OUT/chordinal-vst-host"
