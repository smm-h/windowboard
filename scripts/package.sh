#!/usr/bin/env bash
# Build a zip package for extensions.gnome.org submission.
# Usage: ./scripts/package.sh

set -euo pipefail

SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
UUID="windowboard@smmh.dev"
OUT="$SRC_DIR/$UUID.zip"

# Compile schemas
glib-compile-schemas "$SRC_DIR/schemas/"

cd "$SRC_DIR"
rm -f "$OUT"
zip -r "$OUT" \
    metadata.json \
    extension.js \
    snapper.js \
    board.js \
    prefs.js \
    stylesheet.css \
    schemas/org.gnome.shell.extensions.windowboard.gschema.xml \
    schemas/gschemas.compiled \
    LICENSE

echo "Packaged: $OUT"
echo "Upload to https://extensions.gnome.org/upload/"
