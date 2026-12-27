#!/bin/bash
# Pairs a TV that refuses OwnTone's own pairing. A box on this Mac asks for the code on the TV.
#   pair-tv.sh "TV name" KEYFILE    pair, and save the key
#   pair-tv.sh --check "TV name"    only look for OwnTone and the TV
#   pair-tv.sh --self-test          check the exchange without a TV
# Needs OwnTone running, and its built source in OWNTONE_SRC.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${OWNTONE_SRC:-"$HOME/owntone_data/src/owntone-server"}
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
B=$(brew --prefix)
cc -Wall -I"$SRC/src/pair_ap" -I"$B/include" -o "$TMP/tvpair" "$HERE/tvpair.c" "$SRC"/src/pair_ap/*.o -L"$B/lib" -lsodium -lgcrypt -lplist-2.0 || { echo "Build OwnTone in $SRC first."; exit 1; }
if [ "${1:-}" = --self-test ]; then
  "$TMP/tvpair" self 0 0123456789ABCDEF "$TMP/key" 0420 >/dev/null && [ "$(wc -c < "$TMP/key")" -eq 192 ] || { echo "FAILED: the right code"; exit 1; }
  "$TMP/tvpair" self 0 0123456789ABCDEF "$TMP/key2" 1111 >/dev/null && { echo "FAILED: a wrong code was accepted"; exit 1; }
  echo "ok: the right code pairs and a wrong one is refused"; exit 0
fi
look() { ( dns-sd "$@" & p=$!; sleep 2; kill $p ) 2>/dev/null; }
CHECK=; [ "${1:-}" = --check ] && { CHECK=1; shift; }
[ -n "${1:-}" ] && { [ -n "$CHECK" ] || [ -n "${2:-}" ]; } || { sed -n '2,6s/^# *//p' "$0"; exit 2; }
# The key only works with the id OwnTone gives the TV.
ID=$(look -B _dacp._tcp local | grep -o 'iTunes_Ctrl_[0-9A-F]*' | sort -u | sed 's/iTunes_Ctrl_//')
[ "${#ID}" = 16 ] || { echo "Expected one OwnTone on the network. Is it running?"; exit 1; }
WHERE=$(look -L "$1" _airplay._tcp local | sed -n 's/.*reached at \(.*\):\([0-9]*\) (.*/\1 \2/p' | head -1)
[ -n "$WHERE" ] || { echo "$1 is not on the network. Turn it on, and check its name."; exit 1; }
[ -z "$CHECK" ] || { echo "ok: found OwnTone and $1"; exit 0; }
HOST=${WHERE% *}
"$TMP/tvpair" "${HOST%.}" "${WHERE#* }" "$ID" "$2"
