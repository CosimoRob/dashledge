#!/bin/bash
# build.sh OUTPUT [SOURCE...]: compiles the helper, or the given files. Needs only the Xcode Command Line Tools.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT=$1; shift
[ $# -gt 0 ] || set -- "$HERE/dsp.swift" "$HERE/main.swift"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
EXTRA=()
# Some Command Line Tools updates leave an old duplicate module map that breaks every Swift build.
# Hide it for this build only; no system file changes.
DIR="$(xcode-select -p)/usr/include/swift"
if [ -f "$DIR/module.modulemap" ] && [ -f "$DIR/bridging.modulemap" ]; then
  : > "$TMP/empty.modulemap"
  printf '{"version":0,"case-sensitive":"false","roots":[{"type":"directory","name":"%s","contents":[{"type":"file","name":"module.modulemap","external-contents":"%s"}]}]}' "$DIR" "$TMP/empty.modulemap" > "$TMP/overlay.yaml"
  EXTRA=(-vfsoverlay "$TMP/overlay.yaml" -Xcc -ivfsoverlay -Xcc "$TMP/overlay.yaml")
fi
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos26.0" ${EXTRA[@]+"${EXTRA[@]}"} -module-cache-path "$TMP/cache" -o "$OUT" "$@"
