#!/bin/bash
# Builds and installs the AirPlay Spotify helper for this Mac user, and starts it and OwnTone at login.
# Safe to run again: it keeps the key, the settings and OwnTone's own files. Every speaker is left off.
set -euo pipefail
[ "$(uname)" = Darwin ] || { echo "This installer is for a Mac."; exit 1; }
[ "$(id -u)" != 0 ] || { echo "Run this without sudo."; exit 1; }
[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ] || { echo "This needs macOS 26 or newer."; exit 1; }
xcode-select -p >/dev/null 2>&1 || { echo "Install the Xcode Command Line Tools first: xcode-select --install"; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
OWNTONE=${OWNTONE_DIR:-"$HOME/owntone_data"}
SERVER="$OWNTONE/usr/sbin/owntone"; CONF="$OWNTONE/etc/owntone.conf"; PIPE="$OWNTONE/media/Spotify"
[ -x "$SERVER" ] && [ -f "$CONF" ] || { echo "OwnTone was not found in $OWNTONE. Set OWNTONE_DIR if it is elsewhere."; exit 1; }
APP="$HOME/Library/Application Support/AirPlaySpotifyHelper"
BUNDLE="$APP/AirPlay Spotify Helper.app"
AGENTS="$HOME/Library/LaunchAgents"
LABEL=com.robfrasca.airplay-spotify-helper; OTLABEL=com.robfrasca.owntone; NPLABEL=com.robfrasca.airplay-now-playing
ME="gui/$(id -u)"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

umask 077
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
echo "Building..."
bash "$HERE/build.sh" "$TMP/helper"
bash "$HERE/build.sh" "$TMP/nowplaying" "$HERE/nowplaying.swift"
"$TMP/helper" --self-test >/dev/null && "$TMP/nowplaying" --self-test >/dev/null || { echo "A self-test failed. Nothing was installed."; exit 1; }

mkdir -p "$APP" "$AGENTS" "$OWNTONE/media" "$OWNTONE/var/run"
for P in "$PIPE" "$PIPE.metadata"; do
  if [ -e "$P" ] && [ ! -p "$P" ]; then echo "$P exists and is not a pipe. Move it, then run this again."; exit 1; fi
  [ -p "$P" ] || mkfifo -m 600 "$P"
done
[ -s "$APP/key" ] || openssl rand -hex 32 > "$APP/key"

launchctl bootout "$ME/$LABEL" 2>/dev/null || true
launchctl bootout "$ME/$NPLABEL" 2>/dev/null || true
rm -f "$APP/nowplaying"; cp "$TMP/nowplaying" "$APP/nowplaying"
rm -rf "$BUNDLE"; mkdir -p "$BUNDLE/Contents/MacOS"
cp "$TMP/helper" "$BUNDLE/Contents/MacOS/helper"
cat > "$BUNDLE/Contents/Info.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$LABEL</string>
  <key>CFBundleName</key><string>AirPlay Spotify Helper</string>
  <key>CFBundleExecutable</key><string>helper</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>26.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAudioCaptureUsageDescription</key><string>Sends Spotify's sound, and no other app's, to your AirPlay speakers.</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>HelperFolder</key><string>$(xml "$APP")</string>
  <key>PipePath</key><string>$(xml "$PIPE")</string>
</dict></plist>
PL
codesign --force --sign - "$BUNDLE" 2>/dev/null

agent() { # label, log, program and arguments...
  local label=$1 log=$2; shift 2
  { cat <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array>$(for a in "$@"; do printf '<string>%s</string>' "$(xml "$a")"; done)</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "$log")</string>
  <key>StandardErrorPath</key><string>$(xml "$log")</string>
</dict></plist>
PL
  } > "$AGENTS/$label.plist"
  plutil -lint -s "$AGENTS/$label.plist"
}

# Turn every speaker off, then hand OwnTone over to its login item.
API=http://localhost:3689/api
curl -s -m 5 -o /dev/null -X PUT "$API/player/stop" || true
curl -s -m 5 -o /dev/null -X PUT -d '{"outputs":[]}' "$API/outputs/set" || true
launchctl bootout "$ME/$OTLABEL" 2>/dev/null || true
pkill -TERM -u "$(id -u)" -f "^$SERVER " || true
for _ in $(seq 1 40); do pgrep -u "$(id -u)" -f "^$SERVER " >/dev/null || break; sleep 0.5; done
if pgrep -u "$(id -u)" -f "^$SERVER " >/dev/null; then echo "OwnTone did not stop. Try again in a minute."; exit 1; fi
agent "$OTLABEL" /dev/null "$SERVER" -f -c "$CONF" -P "$OWNTONE/var/run/owntone.pid"
agent "$LABEL" "$APP/helper.log" "$BUNDLE/Contents/MacOS/helper"
agent "$NPLABEL" "$APP/nowplaying.log" "$APP/nowplaying" "$PIPE.metadata"
launchctl bootstrap "$ME" "$AGENTS/$OTLABEL.plist"
launchctl bootstrap "$ME" "$AGENTS/$NPLABEL.plist"
launchctl bootstrap "$ME" "$AGENTS/$LABEL.plist"

echo "Starting. If macOS asks, allow OwnTone to find devices on your local network."
ok=
for _ in $(seq 1 30); do
  if curl -s -m 2 "$API/config" | grep -q version && curl -s -m 2 -H @<(printf 'Authorization: Bearer %s' "$(cat "$APP/key")") http://127.0.0.1:8378/v1/state | grep -q speakersOn; then ok=1; break; fi
  sleep 1
done
[ -n "$ok" ] || { echo "Something did not start. See: $APP/helper.log and $OWNTONE/var/log/owntone.log"; exit 1; }
echo "Installed. Every speaker is off."
echo "The first time a speaker is on, macOS asks to let the helper record system audio. Choose Allow."
echo "For Dashledge: address http://127.0.0.1:8378/, key in $APP/key"
