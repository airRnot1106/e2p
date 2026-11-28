#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
for size in 48 128; do
  rsvg-convert -w "$size" -h "$size" assets/icon.svg -o "public/icon/$size.png"
done
rsvg-convert -w 32 -h 32 assets/icon-small.svg -o public/icon/32.png
rsvg-convert -w 16 -h 16 assets/icon-16.svg -o public/icon/16.png
