#!/usr/bin/env bash
# Installs Chordinal as a desktop app that runs this checkout: the page it was last built into (apps/web/dist) and
# soundfonts/, so a change to the page shows up the next time it opens. A change to the app itself (apps/desktop), or
# moving the checkout, needs this run again.
#
# On macOS: ~/Applications/Chordinal.app, which the Finder lists under Open With for MIDI files. On Linux: a launcher
# in ~/.local/share/applications that opens MIDI files.
#
# With --dev <folder> (macOS only), it writes a debug build into that folder instead, under its own bundle id: `just
# run-desktop` opens it, so the microphone prompt is for Chordinal and not for the terminal.
#
# If the installed app is running, it asks in a dialog whether to quit it, quits it as ⌘Q would (a project with
# unsaved changes asks about them first), installs, and opens it again. Cancel leaves it running and installs nothing.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
id=chordinal name='Chordinal' icon=apps/desktop/assets/icon
target="$root/apps/desktop/src-tauri/target"
tauri() { (cd "$root/apps/desktop" && pnpm exec tauri build --ci "$@"); }
folder="$HOME/Applications" bundle=$id
if [ "${1:-}" = --dev ]; then
    folder="${2:?--dev needs a folder}" bundle=$id.dev
    [ "$(uname)" = Darwin ] || { echo "--dev is for macOS" >&2; exit 1; }
fi

case "$(uname)" in
Darwin)
    dest="$folder/$name.app"
    # Anchored, so a shell command that merely mentions the path does not count.
    running() { pgrep -f "^$dest/Contents/MacOS/" >/dev/null; }
    restart=""
    # built first, so a build that fails leaves the app there as it was
    if [ "$bundle" = "$id" ]; then
        tauri --bundles app
        built="$target/release/bundle/macos/$name.app"
    else
        tauri --debug --bundles app --config "{\"identifier\":\"dev.gridloc.$bundle\"}"
        built="$target/debug/bundle/macos/$name.app"
    fi
    if [ "$bundle" = "$id" ] && running; then
        # Cancel (or Escape) makes osascript fail, and the install stops.
        if ! osascript >/dev/null 2>&1 <<APPLESCRIPT
display dialog "$name is running. Quit it, install the new version and open it again? A project with unsaved changes asks about them first." with title "Install $name" buttons {"Cancel", "Install and Restart"} default button "Install and Restart" cancel button "Cancel" with icon caution
APPLESCRIPT
        then
            echo "Not installed: $name is still running." >&2
            exit 1
        fi
        # A normal quit, the same as ⌘Q, so each window can ask about unsaved changes before it closes.
        osascript -e "tell application \"$dest\" to quit" >/dev/null
        for _ in $(seq 60); do running || break; sleep 0.5; done
        if running; then
            echo "$name didn't quit (a window may be asking something). Quit it, then run this again." >&2
            exit 1
        fi
        echo "Quit $name."
        restart=1
    fi
    mkdir -p "$folder"
    rm -rf "$dest"
    # ditto keeps the signature; moved, so the Finder doesn't list a second Chordinal in the build folder
    ditto "$built" "$dest"
    rm -rf "$built"
    # tell Launch Services now, so Open With lists it without waiting for a rescan
    /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$dest" 2>/dev/null || true
    echo "installed $dest"
    if [ -n "$restart" ]; then
        open "$dest"
        echo "Reopened $name."
    fi
    ;;
Linux)
    tauri --no-bundle
    dest="$HOME/.local/share/applications/$id.desktop"
    mkdir -p "$(dirname "$dest")"
    cat > "$dest" <<EOF
[Desktop Entry]
Type=Application
Name=$name
Exec="$target/release/$id" %f
Path=$root
Icon=$root/$icon/icon.png
Categories=AudioVideo;Audio;
MimeType=audio/midi;audio/x-midi;
EOF
    echo "installed $dest"
    ;;
*)
    echo "run the app with: just run-desktop" >&2
    exit 1
    ;;
esac
