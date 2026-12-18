#!/usr/bin/env bash
# Builds the tests' own plugins (plugins.cpp) into apps/vst-host/build/test/Chordinal Test.vst3. They are never
# installed. `just vst-test-plugins` runs it; `just vst-sdk` fetches the SDK first.
set -euo pipefail
cd "$(dirname "$0")/.."
SDK=vst3sdk
[ -d "$SDK/pluginterfaces" ] || { echo "The VST3 SDK isn't here: run just vst-sdk" >&2; exit 1; }
BUNDLE="build/test/Chordinal Test.vst3"
PROGRAM="$BUNDLE/Contents/MacOS/Chordinal Test"
if [ -f "$PROGRAM" ] && [ ! test/plugins.cpp -nt "$PROGRAM" ] && [ ! "$0" -nt "$PROGRAM" ]; then exit 0; fi
rm -rf "$BUNDLE"
mkdir -p "$(dirname "$PROGRAM")"
printf 'BNDL????' > "$BUNDLE/Contents/PkgInfo"
cat > "$BUNDLE/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>Chordinal Test</string>
  <key>CFBundleIdentifier</key><string>dev.gridloc.chordinal.test-plugins</string>
  <key>CFBundleName</key><string>Chordinal Test</string>
  <key>CFBundlePackageType</key><string>BNDL</string>
  <key>CFBundleVersion</key><string>1.0.0</string>
</dict></plist>
PLIST
clang++ -std=c++20 -arch "$(uname -m)" -mmacosx-version-min=15.4 -O2 -w -DRELEASE=1 -I"$SDK" -bundle \
  test/plugins.cpp \
  "$SDK"/pluginterfaces/base/{coreiids,funknown,ustring,conststringtable}.cpp \
  "$SDK"/base/source/{fobject,baseiids,fdebug,updatehandler,fstring,fbuffer}.cpp "$SDK"/base/thread/source/flock.cpp \
  "$SDK"/public.sdk/source/main/{macmain,pluginfactory,moduleinit}.cpp \
  "$SDK"/public.sdk/source/common/{commoniids,pluginview}.cpp \
  "$SDK"/public.sdk/source/vst/{vstsinglecomponenteffect,vstcomponentbase,vstbus,vstparameters,vstinitiids}.cpp \
  -framework Cocoa -framework CoreFoundation -o "$PROGRAM"
codesign --force --sign - "$BUNDLE" 2>/dev/null
echo "$BUNDLE"
