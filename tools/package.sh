#!/usr/bin/env bash
# Package Emberfall into a self-contained, ready-to-host zip.
# The game is fully static and vendors its own copy of three.js, so the zip
# runs anywhere that serves files over HTTP (itch.io, GitHub Pages, Netlify,
# a friend's local server). node_modules and git history are NOT included.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="emberfall-web.zip"
rm -f "$OUT"

# Everything the browser actually needs at runtime + the docs.
zip -r -q "$OUT" \
  index.html \
  src \
  vendor \
  docs/EMBERFALL_Manual.pdf \
  README.md \
  -x '*.DS_Store'

SIZE=$(du -h "$OUT" | cut -f1)
echo "Wrote $OUT ($SIZE) — unzip on any static host, or run locally with:"
echo "  python3 -m http.server 8742   →   http://127.0.0.1:8742"
