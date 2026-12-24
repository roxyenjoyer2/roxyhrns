#!/usr/bin/env bash
# Turns avatar/roxy.aseprite into avatar/frames.json. Run it after editing the sprite.
set -euo pipefail
here=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")
aseprite=${ASEPRITE:-$(command -v aseprite || compgen -G "$HOME/Applications/Aseprite*.AppImage" | tail -n 1 || true)}
if [ -z "$aseprite" ]; then
	echo "Aseprite not found. Set ASEPRITE to its path." >&2
	exit 1
fi
"$aseprite" -b "$here/roxy.aseprite" --script-param out="$here/frames.json" --script "$here/export.lua"
echo "Wrote $here/frames.json"
