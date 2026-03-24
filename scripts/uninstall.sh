#!/usr/bin/env bash
# Uninstall WindowBoard GNOME Shell extension.
# Usage: ./scripts/uninstall.sh

set -euo pipefail

UUID="windowboard@smmh.dev"
DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

gnome-extensions disable "$UUID" 2>/dev/null || true

if [ -L "$DEST_DIR" ]; then
    rm "$DEST_DIR"
    echo "Removed symlink: $DEST_DIR"
elif [ -d "$DEST_DIR" ]; then
    rm -r "$DEST_DIR"
    echo "Removed directory: $DEST_DIR"
else
    echo "Nothing to remove: $DEST_DIR does not exist"
fi

echo "Log out and back in to fully unload the extension."
