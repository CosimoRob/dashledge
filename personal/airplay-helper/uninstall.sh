#!/bin/bash
# Stops the helper and OwnTone, and removes the helper and its login items. OwnTone itself is kept.
set -uo pipefail
APP="$HOME/Library/Application Support/AirPlaySpotifyHelper"
OWNTONE=${OWNTONE_DIR:-"$HOME/owntone_data"}
read -r -p "Remove the AirPlay Spotify helper, and stop starting OwnTone at login? Type yes: " OK
[ "$OK" = yes ] || exit 0
curl -s -m 5 -o /dev/null -X PUT -d '{"outputs":[]}' http://localhost:3689/api/outputs/set
for L in com.robfrasca.airplay-spotify-helper com.robfrasca.airplay-now-playing com.robfrasca.owntone; do
  launchctl bootout "gui/$(id -u)/$L" 2>/dev/null
  rm -f "$HOME/Library/LaunchAgents/$L.plist"
done
for P in "$OWNTONE/media/Spotify" "$OWNTONE/media/Spotify.metadata"; do [ -p "$P" ] && rm -f "$P"; done
rm -rf "$APP"
tccutil reset AudioCapture com.robfrasca.airplay-spotify-helper >/dev/null 2>&1
echo "Removed. OwnTone and its settings are still in $OWNTONE."
