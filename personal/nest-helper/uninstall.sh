#!/bin/bash
# Unpairs the thermostat, stops the helper and removes its files.
set -uo pipefail
APP="$HOME/Library/Application Support/LightsNestHelper"
LABEL=com.robfrasca.lights-nest-helper
read -r -p "Unpair the thermostat and remove the helper? Type yes: " OK
[ "$OK" = yes ] || exit 0
[ -f "$APP/key" ] && curl -s -m 60 -X POST -H @<(printf 'Authorization: Bearer %s' "$(cat "$APP/key")") http://127.0.0.1:8377/v1/unpair >/dev/null
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$APP"
echo "Removed. If the thermostat still lists Dashledge under Linked Matter apps, remove it there."
