#!/usr/bin/env bash
# Make the three flyer images again from their web versions:
#
#   public/flyers/render.sh
#
#   flyer-full.html     ->  4cd-pitch-flyer-full.jpg      8.5 x 11in, 300 dpi
#   flyer-quarter.html  ->  4cd-pitch-flyer-quarter.jpg   8.5 x 11in, 300 dpi
#   screen-slide.html   ->  4cd-pitch-screen-slide.png    3200 x 1800
#
# Needs Google Chrome, python3, ImageMagick (the "magick" command) and the internet, for
# the fonts. It starts its own local server and stops it when done, and uses a new, empty
# Chrome profile, never yours. Nothing is replaced unless all three images are right.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
[ -x "$CHROME" ] || { echo "Chrome not found at $CHROME (set CHROME=...)"; exit 1; }
command -v magick >/dev/null || { echo "ImageMagick not found (the magick command)"; exit 1; }
curl -sf -o /dev/null "https://fonts.googleapis.com/css2?family=Anton" \
  || { echo "The fonts can't be loaded. Check the internet connection."; exit 1; }

WORK="$(mktemp -d)"
PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')"
( cd "$HERE/.." && exec python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 ) &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -rf "$WORK"' EXIT
for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.1; done

shot() { # page, window size, scale, size of the picture
  "$CHROME" --headless --disable-gpu --hide-scrollbars --virtual-time-budget=8000 \
    --user-data-dir="$WORK/profile" --window-size="$2" --force-device-scale-factor="$3" \
    --screenshot="$WORK/$1.png" "http://127.0.0.1:$PORT/flyers/$1.html" >/dev/null 2>&1
  [ "$(magick identify -format '%wx%h' "$WORK/$1.png")" = "$4" ] || { echo "$1 has the wrong size"; exit 1; }
}
jpeg() { magick "$WORK/$1.png" -density 300 -units PixelsPerInch -sampling-factor 4:4:4 -quality 92 "$WORK/$1.jpg"; }

shot flyer-full 816,1056 3.125 2550x3300
shot flyer-quarter 816,1056 3.125 2550x3300
shot screen-slide 3200,1800 1 3200x1800
jpeg flyer-full
jpeg flyer-quarter

cp "$WORK/flyer-full.jpg" "$HERE/4cd-pitch-flyer-full.jpg"
cp "$WORK/flyer-quarter.jpg" "$HERE/4cd-pitch-flyer-quarter.jpg"
cp "$WORK/screen-slide.png" "$HERE/4cd-pitch-screen-slide.png"
echo "Made again: the two flyers (.jpg) and the screen slide (.png). Open all three and read them."
