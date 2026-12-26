#!/bin/bash
# Installs the Nest helper for this Mac user, starts it at login, and pairs the thermostat.
# Safe to run again: it keeps the key and any existing pairing.
set -euo pipefail
[ "$(uname)" = Darwin ] || { echo "This installer is for a Mac."; exit 1; }
[ "$(id -u)" != 0 ] || { echo "Run this without sudo."; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
APP="$HOME/Library/Application Support/LightsNestHelper"
LABEL=com.robfrasca.lights-nest-helper
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
URL=http://127.0.0.1:8377

NODE=$(command -v node || true)
if [ -z "$NODE" ] || ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  echo "This needs Node.js 22.13 or newer. Install the LTS version from https://nodejs.org, then run this again."
  exit 1
fi
NODE=$("$NODE" -p process.execPath)

umask 077
mkdir -p "$APP" "$HOME/Library/LaunchAgents"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
cp "$HERE/helper.mjs" "$HERE/package.json" "$HERE/package-lock.json" "$HERE/LICENSE" "$APP/"
echo "Downloading the Matter library..."
(cd "$APP" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
[ -s "$APP/key" ] || openssl rand -hex 32 > "$APP/key"

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$(xml "$NODE")</string><string>$(xml "$APP/helper.mjs")</string></array>
  <key>WorkingDirectory</key><string>$(xml "$APP")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>$(xml "$APP/helper.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$APP/helper.log")</string>
</dict></plist>
PL
launchctl bootstrap "gui/$(id -u)" "$PLIST"

ask() { curl -s -m 130 -H @<(printf 'Authorization: Bearer %s' "$(cat "$APP/key")") "$@"; }
echo "Starting. If macOS asks to let node find devices on your local network, choose Allow."
STATE=
for _ in $(seq 1 30); do STATE=$(ask "$URL/v1/thermostat" || true); case "$STATE" in *'"paired"'*) break;; esac; sleep 1; done
case "$STATE" in *'"paired"'*) ;; *) echo "The helper did not start. See: $APP/helper.log"; exit 1;; esac

while case "$STATE" in *'"paired":true'*) false;; *) true;; esac; do
  echo
  echo "In Google Home: your thermostat > Settings > Device information > Linked Matter apps & services."
  read -r -p "Pairing code (or press Return to skip): " CODE
  CODE=$(printf '%s' "$CODE" | tr -cd 'A-Za-z0-9:.-')
  [ -n "$CODE" ] || { echo "Skipped. Run this again when you have a code."; break; }
  echo "Pairing. This can take a minute..."
  STATE=$(printf '{"code":"%s"}' "$CODE" | ask -X POST -d @- "$URL/v1/pair" || true)
  case "$STATE" in *'"paired":true'*) echo "Paired.";; *) echo "Not paired: ${STATE:-no answer}";; esac
done

pbcopy < "$APP/key"
echo
echo "In Dashledge, add a Nest thermostat connection:"
echo "  Address: $URL/"
echo "  Helper key: copied to your clipboard. Paste it into Dashledge only."
